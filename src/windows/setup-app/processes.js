'use strict';
/* 설치 폴더에서 실행 중인 프로세스 선별 (순수 로직, 단위 테스트 대상)
 * - 실행 파일 경로가 설치 폴더 아래인 프로세스 (본체+자식)
 * - 명령줄에 설치 폴더 경로가 든 프로세스 (숨은 자식/도우미)
 * - 설치기 자기 자신과 그 조상 프로세스는 절대 죽이지 않는다.
 *   설치기가 설치 폴더 안에서 실행돼도 마찬가지다.
 */
function norm(p) {
  return String(p || '').replace(/\//g, '\\').toLowerCase();
}

function ancestorPids(processes, selfPid) {
  const byPid = new Map(processes.map(p => [p.pid, p]));
  const out = new Set();
  let cur = byPid.get(selfPid);
  while (cur && cur.ppid && !out.has(cur.ppid)) {
    out.add(cur.ppid);
    cur = byPid.get(cur.ppid);
  }
  return out;
}

function selectKillTargets(processes, destDir, selfPid) {
  const dest = norm(destDir).replace(/\\+$/, '') + '\\';
  const ancestors = ancestorPids(processes, selfPid);
  return processes.filter(p => {
    if (!p.pid || p.pid === selfPid || ancestors.has(p.pid)) return false;
    const exe = norm(p.exe);
    const cmd = norm(p.cmd);
    return exe.startsWith(dest) || cmd.includes(dest);
  });
}

module.exports = { selectKillTargets, ancestorPids };
