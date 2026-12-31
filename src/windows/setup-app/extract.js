'use strict';
/* payload.zip을 파일 단위로 덮어쓰며 푼다 (재설치 대비)
 * - 기존 설치 폴더를 통째로 지우거나 이름 바꾸지 않는다. 지워지지 않는
 *   잔여 파일(잠긴 파일, 탐색기/백신이 잡은 핸들 등)이 있어도 설치를 막지 않는다.
 * - 각 파일은 임시 파일(.euni-new)에 먼저 풀고, 기존 파일을 지운 뒤 교체한다.
 *   기존 파일 삭제가 막히면 옆으로 이름 바꿔 치우고 교체한다(실행 중 exe도
 *   Windows에서는 이름 변경이 된다). 그래도 막힌 파일만 모아 재시도한다.
 * - 핵심 파일(EUNIers.exe, resources/app.asar 등)이 끝내 교체되지 않을 때만 실패.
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
    /* 로컬 헤더 길이만큼 데이터 시작 위치 계산 */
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

/* tmpPath를 target 자리로 교체. 성공 true, 잠겨서 못 바꾸면 false */
function swapIn(tmpPath, target, f, onError) {
  try { f.rmSync(target, { force: true }); } catch (e) { onError && onError(e); }
  try { f.renameSync(tmpPath, target); return true; }
  catch (e) { onError && onError(e); }
  /* 삭제가 막힌 기존 파일을 옆으로 치우고 다시 교체 (폴더 이름변경 아님) */
  const aside = target + '.old-' + Date.now();
  try {
    f.renameSync(target, aside);
    f.renameSync(tmpPath, target);
    try { f.rmSync(aside, { force: true }); } catch (e) { onError && onError(e); }
    return true;
  } catch (e) { onError && onError(e); return false; }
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
    if (!target.startsWith(destDir + path.sep)) continue; /* 경로 이탈 방지 */
    f.mkdirSync(path.dirname(target), { recursive: true });
    const tmpPath = target + '.euni-new';
    let ok = false;
    for (let attempt = 0; attempt < 3 && !ok; attempt++) {
      try {
        await extractOne(zipPath, entry, tmpPath, f);
        ok = swapIn(tmpPath, target, f, deps.onError);
      } catch (e) { deps.onError && deps.onError(e); ok = false; }
      if (!ok) {
        try { f.rmSync(tmpPath, { force: true }); } catch {}
        if (deps.killRunning) await deps.killRunning();
        await (deps.sleep || sleep)(deps.delayMs != null ? deps.delayMs : 600);
      }
    }
    if (!ok) failed.push(rel);
    done += entry.size;
    if (deps.onProgress) deps.onProgress(done / total, rel);
  }
  const coreFailed = failed.filter(n => CORE.has(n));
  if (coreFailed.length) {
    throw new Error('기존 설치 파일을 교체하지 못했어요. ' +
      'EUNIVers가 실행 중이면 완전히 닫은 뒤 다시 시도해 주세요.');
  }
  return { entries: entries.length, failed };
}

module.exports = { extractPayload, readEntries, swapIn };
