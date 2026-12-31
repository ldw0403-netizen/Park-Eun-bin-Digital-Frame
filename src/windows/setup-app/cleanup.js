'use strict';
/* 설치 전 준비: 폴더를 비우지 않는다.
 * 예전 방식(폴더 통째 재귀 삭제 → 실패 시 폴더 이름변경)은 실행 중이 아니어도
 * 탐색기/백신/검색 인덱서가 잡은 핸들 하나 때문에 삭제와 이름변경이 둘 다
 * 막혀 설치가 중단됐다. 이제 설치는 extract.js가 파일 단위로 덮어쓰므로,
 * 여기서는 폴더 생성과 옛 잔여물(.old-*, .euni-new) 정리 시도만 하고
 * 정리 실패는 절대 설치를 막지 않는다.
 */
const fs = require('fs');
const path = require('path');

function entriesOf(dir, f) {
  try { return f.readdirSync(dir); } catch { return []; }
}

function sweepOld(dir, f, onError, depth) {
  for (const name of entriesOf(dir, f)) {
    const p = path.join(dir, name);
    let st;
    try { st = f.statSync(p); } catch { continue; }
    if (st.isDirectory()) {
      if (depth < 2) sweepOld(p, f, onError, depth + 1);
    } else if (name.includes('.old-') || name.endsWith('.euni-new')) {
      try { f.rmSync(p, { force: true }); } catch (e) { onError && onError(e); }
    }
  }
}

async function prepareDestDir(destDir, deps = {}) {
  const f = deps.fs || fs;
  f.mkdirSync(destDir, { recursive: true });
  /* 예전 버전이 치워 둔 폴더(EUNIVers.old-*)와 파일 잔여물 정리 시도 (실패 무시) */
  const parent = path.dirname(destDir);
  const base = path.basename(destDir);
  for (const name of entriesOf(parent, f)) {
    if (name.startsWith(base + '.old-')) {
      try { f.rmSync(path.join(parent, name), { recursive: true, force: true }); }
      catch (e) { deps.onError && deps.onError(e); }
    }
  }
  sweepOld(destDir, f, deps.onError, 0);
  return { renamedOld: null };
}

module.exports = { prepareDestDir };
