'use strict';
/* EUNIVers v2.2.7 설치 프로그램 (Electron 기반 자체 설치기)
 * - 화면은 Bining/MyAlbum(NSIS MUI 마법사)과 같은 결: 환영 → 설치 위치 →
 *   설치 중 → 완료, 이전/다음/취소 버튼. 색과 로고만 EUNIVers 것 유지
 * - 같은 폴더의 payload.zip을 %LOCALAPPDATA%\Programs\EUNIVers 에 풀어 설치
 * - 재설치 시 폴더를 지우지 않고 파일 단위로 덮어쓴다 (extract.js).
 *   지워지지 않는 잔여 파일이 있어도 설치를 막지 않는다
 * - 바탕화면/시작메뉴 바로가기, 제거 프로그램 등록, 완료 후 실행
 * - 서명 없음: 처음 실행 시 Windows SmartScreen 경고가 뜰 수 있음
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { prepareDestDir } = require('./cleanup');
const { extractPayload, probeCoreWritable } = require('./extract');
const { selectKillTargets } = require('./processes');

const VERSION = '2.2.7';
const appDir = app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname;
const payloadZip = path.join(appDir, 'payload.zip');
const programsDir = path.join(process.env.LOCALAPPDATA || app.getPath('appData'),
  'Programs');
const defaultDestDir = path.join(programsDir, 'EUNIVers');
let destDir = defaultDestDir;   /* 실제 설치 폴더 (폴백 시 바뀜) */
let win = null;

/* 설치 로그: 실패 시 어떤 파일이 어떤 오류로 막혔는지 남긴다 */
const logPath = path.join(process.env.LOCALAPPDATA || app.getPath('appData'),
  'EUNIVers_setup.log');
function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  try { fs.appendFileSync(logPath, line, 'utf8'); } catch {}
  console.log('[setup]', msg);
}

function send(channel, data) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
}
function run(cmd, args) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d.toString(); });
    child.stderr.on('data', d => { err += d.toString(); });
    child.on('error', e => resolve({ code: -1, out, err: String(e) }));
    child.on('close', code => resolve({ code, out, err }));
  });
}
function ps(script) {
  return run('powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script]);
}
const q = s => "'" + String(s).replace(/'/g, "''") + "'";
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 전체 프로세스 목록 (pid/부모/실행경로/명령줄) */
async function listProcesses() {
  const r = await ps(
    `Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ` +
    `Select-Object @{n='pid';e={$_.ProcessId}},@{n='ppid';e={$_.ParentProcessId}},` +
    `@{n='exe';e={$_.ExecutablePath}},@{n='cmd';e={$_.CommandLine}} | ` +
    `ConvertTo-Json -Compress`);
  try {
    const parsed = JSON.parse(r.out || '[]');
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch { return []; }
}
/* 설치 폴더에서 실행 중인 앱(본체+숨은 자식)을 종료하고 사라질 때까지 대기.
 * 설치기 자신과 조상 프로세스는 죽이지 않는다. */
async function killRunning(dir) {
  const targetDir = dir || destDir;
  for (let round = 0; round < 3; round++) {
    const procs = await listProcesses();
    const targets = selectKillTargets(procs, targetDir, process.pid);
    if (!targets.length) return;
    log(`실행 중 프로세스 종료: ${targets.map(t => `${t.pid} ${t.exe || t.cmd || ''}`).join(' | ')}`);
    for (const t of targets) {
      await run('taskkill.exe', ['/PID', String(t.pid), '/T', '/F']);
    }
    for (let i = 0; i < 10; i++) {
      await sleep(500);
      const left = selectKillTargets(await listProcesses(), targetDir, process.pid);
      if (!left.length) return;
    }
  }
  log('경고: 설치 폴더 프로세스가 아직 남아 있음');
}

/* 이전 설치 폴더(레지스트리)가 있으면 그곳을 우선 설치 대상으로 */
async function previousInstallDir() {
  const r = await run('reg.exe',
    ['query', 'HKCU\\Software\\EUNIVers', '/v', 'InstallDir']);
  const m = /InstallDir\s+REG_SZ\s+(.+)/.exec(r.out || '');
  if (!m) return null;
  const dir = m[1].trim();
  if (dir.toLowerCase().startsWith(programsDir.toLowerCase() + path.sep) &&
      fs.existsSync(dir)) return dir;
  return null;
}

async function tryInstallTo(dir) {
  log(`설치 시도: ${dir}`);
  await killRunning(dir);
  await prepareDestDir(dir, { onError: e => log('cleanup: ' + (e.message || e)) });
  const probe = probeCoreWritable(dir);
  if (!probe.ok) {
    log(`핵심 파일 교체 불가 사전점검: ${probe.rel} ${probe.code} ${probe.message}`);
    return { ok: false, coreFailed: [probe] };
  }
  const result = await extractPayload(payloadZip, dir, {
    killRunning: () => killRunning(dir),
    onError: e => log('extract: ' + (e.message || e)),
    onProgress: frac => send('setup:status', {
      text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)',
      pct: Math.min(92, 5 + Math.round(frac * 87)),
    }),
  });
  for (const f of result.failed) log(`교체 실패: ${f.rel} ${f.code} ${f.message}`);
  if (result.coreFailed.length) return { ok: false, coreFailed: result.coreFailed };
  if (!fs.existsSync(path.join(dir, 'EUNIers.exe'))) {
    return { ok: false, coreFailed: [{ rel: 'EUNIers.exe', code: 'MISSING', message: '설치 후 실행 파일 없음' }] };
  }
  return { ok: true };
}

async function install() {
  if (!fs.existsSync(payloadZip)) {
    throw new Error('설치 파일을 찾지 못했어요. 설치 프로그램을 다시 받아 실행해 주세요.');
  }
  log(`=== EUNIVers v${VERSION} 설치 시작 (setup exe: ${app.getPath('exe')}) ===`);
  send('setup:status', { text: '기존 실행 중인 앱 확인 중…', pct: 2 });
  const prev = await previousInstallDir();
  const candidates = [];
  for (const d of [prev, defaultDestDir,
                   path.join(programsDir, 'EUNIVers_new'),
                   path.join(programsDir, 'EUNIVers-' + Date.now())]) {
    if (d && !candidates.includes(d)) candidates.push(d);
  }
  let lastFail = null;
  for (const dir of candidates) {
    send('setup:status', { text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)', pct: 5 });
    const r = await tryInstallTo(dir);
    if (r.ok) { destDir = dir; lastFail = null; break; }
    lastFail = r.coreFailed;
    log(`폴더 폴백: ${dir} 실패 (${lastFail.map(f => f.rel + ' ' + f.code).join(', ')})`);
    send('setup:status', { text: '기존 폴더가 잠겨 있어 새 폴더에 설치 중…', pct: 5 });
  }
  if (lastFail) {
    const detail = lastFail.map(f => `${f.rel} (${f.code})`).join(', ');
    throw new Error(`기존 설치 파일을 교체하지 못했어요: ${detail}. ` +
      `설치 로그: ${logPath}`);
  }
  if (destDir !== defaultDestDir) {
    log(`새 폴더에 설치 완료: ${destDir} (옛 폴더 정리는 뒤에서 시도)`);
    prepareDestDir(defaultDestDir, { onError: () => {} }).catch(() => {});
  }

  send('setup:status', { text: '바로가기와 제거 정보 등록 중…', pct: 95 });
  const exe = path.join(destDir, 'EUNIers.exe');
  const desktop = app.getPath('desktop');
  const startMenu = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows',
    'Start Menu', 'Programs', 'EUNIVers');
  fs.mkdirSync(startMenu, { recursive: true });
  const uninstallCmd = path.join(destDir, 'Uninstall EUNIVers.cmd');
  fs.writeFileSync(uninstallCmd, [
    '@echo off',
    'chcp 65001 >nul',
    'echo EUNIVers를 제거합니다...',
    'taskkill /IM EUNIers.exe /F >nul 2>&1',
    `reg delete "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EUNIVers" /f >nul 2>&1`,
    `reg delete "HKCU\\Software\\EUNIVers" /f >nul 2>&1`,
    `del "${path.join(desktop, 'EUNIVers.lnk')}" >nul 2>&1`,
    `rmdir /s /q "${startMenu}" >nul 2>&1`,
    'cd /d %TEMP%',
    `start /b cmd /c "timeout /t 2 /nobreak >nul & rmdir /s /q ""${destDir}"""`,
    'echo 제거 완료',
    'pause',
  ].join('\r\n'), 'utf8');
  await ps(
    `$ws = New-Object -ComObject WScript.Shell; ` +
    `foreach ($p in @(${q(path.join(desktop, 'EUNIVers.lnk'))}, ` +
    `${q(path.join(startMenu, 'EUNIVers.lnk'))})) { ` +
    `$s = $ws.CreateShortcut($p); $s.TargetPath = ${q(exe)}; ` +
    `$s.WorkingDirectory = ${q(destDir)}; ` +
    `$s.IconLocation = ${q(path.join(destDir, 'app_icon.ico'))}; $s.Save() }; ` +
    `$s = $ws.CreateShortcut(${q(path.join(startMenu, 'EUNIVers 제거.lnk'))}); ` +
    `$s.TargetPath = ${q(uninstallCmd)}; $s.Save()`);
  const regKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\EUNIVers';
  const regs = [
    ['DisplayName', 'EUNIVers'], ['DisplayVersion', VERSION],
    ['DisplayIcon', path.join(destDir, 'app_icon.ico')], ['InstallLocation', destDir],
    ['UninstallString', '"' + uninstallCmd + '"'],
    ['Publisher', '기쁜날의왈츠'],
  ];
  for (const [name, value] of regs) {
    await run('reg.exe', ['add', regKey, '/v', name, '/t', 'REG_SZ', '/d', value, '/f']);
  }
  await run('reg.exe', ['add', regKey, '/v', 'EstimatedSize', '/t', 'REG_DWORD',
    '/d', '921600', '/f']);
  await run('reg.exe', ['add', 'HKCU\\Software\\EUNIVers', '/v', 'InstallDir',
    '/t', 'REG_SZ', '/d', destDir, '/f']);
  log(`설치 완료: ${destDir}`);
  send('setup:status', { text: '설치 완료', pct: 100, done: true });
  return { ok: true, destDir };
}

function createWindow() {
  win = new BrowserWindow({
    width: 660, height: 500, useContentSize: true,
    resizable: false, maximizable: false, autoHideMenuBar: true,
    title: 'EUNIVers 설치',
    icon: path.join(__dirname, 'app_icon.png'),
    webPreferences: {
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      preload: path.join(__dirname, 'preload.js'),
    },
  });
  win.loadFile(path.join(__dirname, 'index.html'));
}

app.whenReady().then(() => {
  ipcMain.handle('setup:info', () => ({ version: VERSION, destDir }));
  ipcMain.handle('setup:install', async () => {
    try { return await install(); }
    catch (e) {
      console.error('[setup] install failed:', e);
      const msg = (e && /[가-힣]/.test(e.message)) ? e.message
        : '설치 중에 문제가 생겼어요. EUNIVers가 실행 중이면 닫고 다시 시도해 주세요.';
      send('setup:status', { text: msg, pct: 0, error: true });
      return { ok: false, error: msg };
    }
  });
  ipcMain.handle('setup:launch', async () => {
    const exe = path.join(destDir, 'EUNIers.exe');
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: destDir });
    child.unref();
    setTimeout(() => app.quit(), 600);
    return true;
  });
  ipcMain.handle('setup:quit', () => { app.quit(); return true; });
  createWindow();
});
app.on('window-all-closed', () => app.quit());
