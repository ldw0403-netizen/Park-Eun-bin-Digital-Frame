'use strict';
/* 기존 설치 폴더 정리 (재설치/덮어쓰기 대비)
 * - 실행 중인 앱 종료를 기다린 뒤, 비어 있지 않은 폴더(resources 등)도
 *   재귀 삭제를 여러 번 재시도한다 (파일 잠금·백신 검사로 인한 ENOTEMPTY 방지)
 * - 그래도 못 지우면 폴더 이름을 바꿔 옆으로 치우고 새 폴더에 설치한다.
 *   치워 둔 옛 폴더는 뒤에서 천천히 지우며, 실패해도 설치는 계속된다.
 */
const fs = require('fs');
const path = require('path');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function entriesOf(dir, f) {
  try { return f.readdirSync(dir); } catch { return []; }
}

/* destDir 안의 모든 항목을 재귀 삭제. 전부 지워졌으면 true */
async function clearDir(destDir, deps) {
  const f = deps.fs || fs;
  const attempts = deps.attempts || 8;
  for (let i = 0; i < attempts; i++) {
    const names = entriesOf(destDir, f);
    if (names.length === 0) return true;
    for (const name of names) {
      try {
        f.rmSync(path.join(destDir, name),
          { recursive: true, force: true, maxRetries: 5, retryDelay: 400 });
      } catch (e) { deps.onError && deps.onError(e); }
    }
    if (entriesOf(destDir, f).length === 0) return true;
    if (deps.killRunning) await deps.killRunning(); /* 잠근 프로세스 다시 종료 */
    await (deps.sleep || sleep)(deps.delayMs != null ? deps.delayMs : 700);
  }
  return entriesOf(destDir, f).length === 0;
}

/* 설치 전 destDir를 비운다. 반환: { renamedOld: string|null } */
async function prepareDestDir(destDir, deps = {}) {
  const f = deps.fs || fs;
  /* 예전에 치워 둔 옛 폴더(.old-*)가 남아 있으면 먼저 정리 시도 */
  const parent = path.dirname(destDir);
  const base = path.basename(destDir);
  for (const name of entriesOf(parent, f)) {
    if (name.startsWith(base + '.old-')) {
      try { f.rmSync(path.join(parent, name), { recursive: true, force: true }); }
      catch (e) { deps.onError && deps.onError(e); }
    }
  }
  f.mkdirSync(destDir, { recursive: true });
  if (entriesOf(destDir, f).length === 0) return { renamedOld: null };

  if (await clearDir(destDir, deps)) return { renamedOld: null };

  /* 삭제가 계속 막히면 폴더째 옆으로 치우고 새로 만든다 */
  const oldDir = destDir + '.old-' + Date.now();
  try {
    f.renameSync(destDir, oldDir);
  } catch (e) {
    deps.onError && deps.onError(e);
    throw new Error('기존 설치 파일을 정리하지 못했어요. ' +
      'EUNIVers가 실행 중이면 완전히 닫은 뒤 다시 시도해 주세요.');
  }
  f.mkdirSync(destDir, { recursive: true });
  /* 치워 둔 폴더는 뒤에서 재시도하며 삭제 (설치를 막지 않음) */
  (async () => {
    for (let i = 0; i < 20; i++) {
      try {
        f.rmSync(oldDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 500 });
        if (!f.existsSync(oldDir)) return;
      } catch (e) { deps.onError && deps.onError(e); }
      await (deps.sleep || sleep)(3000);
    }
  })();
  return { renamedOld: oldDir };
}

module.exports = { prepareDestDir, clearDir };
