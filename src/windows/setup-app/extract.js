'use strict';
/* payload.zip을 파일 단위로 덮어쓰며 푼다 (재설치 대비)
 * - 기존 설치 폴더를 통째로 지우거나 이름 바꾸지 않는다.
 * - 각 파일은 임시 파일(.euni-new)에 한 번만 풀고, 교체(swap)만 여러 번
 *   재시도한다. 핵심 파일(app.asar 714MB 등)은 푼 직후 백신 검사가
 *   파일을 잡아 이름변경이 잠깐 막힐 수 있는데, 예전 코드는 실패할 때마다
 *   714MB를 처음부터 다시 풀며 재시도 횟수를 소모했다.
 * - 교체 실패는 파일명+오류 코드와 함께 모아 반환한다. 핵심 파일 실패 시
 *   중단 여부는 호출자(main)가 정한다(새 폴더 폴백).
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');

const sleep = ms => new Promise(r => setTimeout(r, ms));
const CORE = new Set(['EUNIers.exe', 'resources/app.asar']);

function readEntries(zipPath, f) {
  const fd = f.openSync(zipPath, 'r');
  try {
    const size = f.fstatSync(fd).size;
    const tailLen = Math.min(size, 65557);
    const tail = Buffer.alloc(tailLen);
    f.readSync(fd, tail, 0, tailLen, size - tailLen);
    let eocd = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('bad zip: no end of central directory');
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    const cd = Buffer.alloc(cdSize);
    f.readSync(fd, cd, 0, cdSize, cdOff);
    const entries = [];
    let o = 0;
    for (let n = 0; n < count; n++) {
      if (cd.readUInt32LE(o) !== 0x02014b50) throw new Error('bad zip: central directory');
      const method = cd.readUInt16LE(o + 10);
      const compSize = cd.readUInt32LE(o + 20);
      const sizeU = cd.readUInt32LE(o + 24);
      const nameLen = cd.readUInt16LE(o + 28);
      const extraLen = cd.readUInt16LE(o + 30);
      const commentLen = cd.readUInt16LE(o + 32);
      const localOff = cd.readUInt32LE(o + 42);
      const name = cd.toString('utf8', o + 46, o + 46 + nameLen);
      entries.push({ name, method, compSize, size: sizeU, localOff });
      o += 46 + nameLen + extraLen + commentLen;
    }
    for (const e of entries) {
      const lh = Buffer.alloc(30);
      f.readSync(fd, lh, 0, 30, e.localOff);
      if (lh.readUInt32LE(0) !== 0x04034b50) throw new Error('bad zip: local header ' + e.name);
      e.dataOff = e.localOff + 30 + lh.readUInt16LE(26) + lh.readUInt16LE(28);
    }
    return entries;
  } finally { f.closeSync(fd); }
}

async function extractOne(zipPath, entry, tmpPath, f) {
  const src = f.createReadStream(zipPath,
    { start: entry.dataOff, end: entry.dataOff + entry.compSize - 1 });
  const dst = f.createWriteStream(tmpPath);
  if (entry.method === 0) await pipeline(src, dst);
  else if (entry.method === 8) await pipeline(src, zlib.createInflateRaw(), dst);
  else throw new Error('unsupported zip method ' + entry.method + ' ' + entry.name);
}

function errInfo(e) {
  return { code: (e && e.code) || 'UNKNOWN', message: String((e && e.message) || e) };
}

/* tmpPath를 target 자리로 교체 한 번 시도. {ok, error} 반환 */
function swapOnce(tmpPath, target, f) {
  let lastErr = null;
  try { f.chmodSync(target, 0o666); } catch {}
  try { f.rmSync(target, { force: true }); } catch (e) { lastErr = e; }
  try { f.renameSync(tmpPath, target); return { ok: true }; }
  catch (e) { lastErr = e; }
  /* 삭제가 막힌 기존 파일을 옆으로 치우고 교체 (실행 중 exe도 이름변경 가능) */
  const aside = target + '.old-' + Date.now();
  try {
    f.renameSync(target, aside);
    f.renameSync(tmpPath, target);
    try { f.rmSync(aside, { force: true }); } catch {}
    return { ok: true };
  } catch (e) { return { ok: false, error: errInfo(e || lastErr) }; }
}

/* 교체만 백오프 재시도 (백신 검사 등 일시 잠금 대비). 다시 풀지 않는다 */
async function swapIn(tmpPath, target, f, deps) {
  const delays = deps.swapDelays || [0, 500, 1000, 2000, 3000, 5000];
  let res = { ok: false, error: { code: 'UNKNOWN', message: '' } };
  for (let i = 0; i < delays.length; i++) {
    if (delays[i]) await (deps.sleep || sleep)(delays[i]);
    res = swapOnce(tmpPath, target, f);
    if (res.ok) return res;
    if (deps.onError) deps.onError(new Error(
      `swap fail ${target} try${i + 1} ${res.error.code}: ${res.error.message}`));
    if (i === 1 && deps.killRunning) { try { await deps.killRunning(); } catch {} }
  }
  return res;
}

async function extractPayload(zipPath, destDir, deps = {}) {
  const f = deps.fs || fs;
  const entries = readEntries(zipPath, f)
    .filter(e => e.name && !e.name.endsWith('/'));
  const total = entries.reduce((s, e) => s + e.size, 0) || 1;
  f.mkdirSync(destDir, { recursive: true });
  let done = 0;
  const failed = [];
  for (const entry of entries) {
    const rel = entry.name.replace(/\\/g, '/');
    const target = path.join(destDir, ...rel.split('/'));
    if (!target.startsWith(destDir + path.sep)) continue;
    f.mkdirSync(path.dirname(target), { recursive: true });
    const tmpPath = target + '.euni-new';
    let failure = null;
    try {
      await extractOne(zipPath, entry, tmpPath, f);
      const res = await swapIn(tmpPath, target, f, deps);
      if (!res.ok) failure = res.error;
    } catch (e) {
      failure = errInfo(e);
      if (deps.onError) deps.onError(e);
    }
    if (failure) {
      failed.push({ rel, code: failure.code, message: failure.message });
      try { f.rmSync(tmpPath, { force: true }); } catch {}
    }
    done += entry.size;
    if (deps.onProgress) deps.onProgress(done / total, rel);
  }
  const coreFailed = failed.filter(x => CORE.has(x.rel));
  return { entries: entries.length, failed, coreFailed };
}

/* 핵심 파일 교체 가능 여부 사전 점검: 이름변경 왕복이 되는지 본다.
 * 안 되면 호출자가 새 폴더로 바로 폴백해 900MB를 헛풀지 않는다. */
function probeCoreWritable(destDir, deps = {}) {
  const f = deps.fs || fs;
  for (const rel of CORE) {
    const target = path.join(destDir, ...rel.split('/'));
    if (!f.existsSync(target)) continue;
    const probe = target + '.euni-probe';
    try {
      try { f.chmodSync(target, 0o666); } catch {}
      f.renameSync(target, probe);
      f.renameSync(probe, target);
    } catch (e) {
      /* 왕복 실패: 치워진 상태면 되돌리기 시도 */
      try { if (!f.existsSync(target) && f.existsSync(probe)) f.renameSync(probe, target); } catch {}
      return { ok: false, rel, ...errInfo(e) };
    }
  }
  return { ok: true };
}

module.exports = { extractPayload, readEntries, swapOnce, probeCoreWritable, CORE };
