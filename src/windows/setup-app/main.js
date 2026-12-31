'use strict';
/* EUNIVers v2.2.7 설치 프로그램 (Electron 기반 자체 설치기)
 * - 화면은 Bining/MyAlbum(NSIS MUI 마법사)과 같은 결: 환영 → 설치 위치 →
 *   설치 중 → 완료, 이전/다음/취소 버튼. 색과 로고만 EUNIVers 것 유지
 * - 같은 폴더의 payload.zip을 %LOCALAPPDATA%\Programs\EUNIVers 에 풀어 설치
 * - 재설치 시 기존 폴더(resources 등)를 재귀 삭제·재시도하고, 막히면
 *   폴더를 옆으로 치워 설치를 계속한다 (cleanup.js)
 * - 바탕화면/시작메뉴 바로가기, 제거 프로그램 등록, 완료 후 실행
 * - 서명 없음: 처음 실행 시 Windows SmartScreen 경고가 뜰 수 있음
 */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const { prepareDestDir } = require('./cleanup');

const VERSION = '2.2.7';
const appDir = app.isPackaged ? path.dirname(app.getPath('exe')) : __dirname;
const payloadZip = path.join(appDir, 'payload.zip');
const destDir = path.join(process.env.LOCALAPPDATA || app.getPath('appData'),
  'Programs', 'EUNIVers');
let win = null;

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

/* 설치 폴더에서 실행 중인 프로세스 수 (본체+자식 프로세스 모두) */
async function runningCount() {
  const r = await ps(
    `@(Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ` +
    `Where-Object { $_.ExecutablePath -and ` +
    `$_.ExecutablePath.StartsWith(${q(destDir + path.sep)}, ` +
    `[System.StringComparison]::OrdinalIgnoreCase) }).Count`);
  const n = parseInt((r.out || '').trim(), 10);
  return Number.isFinite(n) ? n : 0;
}
/* 설치 폴더에서 실행 중인 앱을 종료하고 실제로 사라질 때까지 기다린다 */
async function killRunning() {
  await ps(
    `Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | ` +
    `Where-Object { $_.ExecutablePath -and ` +
    `$_.ExecutablePath.StartsWith(${q(destDir + path.sep)}, ` +
    `[System.StringComparison]::OrdinalIgnoreCase) } | ` +
    `ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`);
  for (let i = 0; i < 20; i++) {
    if ((await runningCount()) === 0) return;
    await sleep(500);
  }
}

function dirSize(dir) {
  let total = 0;
  try {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
    }
  } catch {}
  return total;
}

async function install() {
  if (!fs.existsSync(payloadZip)) {
    throw new Error('설치 파일을 찾지 못했어요. 설치 프로그램을 다시 받아 실행해 주세요.');
  }
  send('setup:status', { text: '기존 실행 중인 앱 확인 중…', pct: 2 });
  await killRunning();

  send('setup:status', { text: '기존 설치 파일 정리 중…', pct: 4 });
  await prepareDestDir(destDir, {
    killRunning,
    onError: e => console.error('[setup] cleanup:', e && e.message || e),
  });

  send('setup:status', { text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)', pct: 5 });
  const expected = 945 * 1024 * 1024;
  const timer = setInterval(() => {
    const pct = Math.min(92, 5 + Math.round(dirSize(destDir) / expected * 87));
    send('setup:status', { text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)', pct });
  }, 1500);
  const unzip = await ps(
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
    `[System.IO.Compression.ZipFile]::ExtractToDirectory(${q(payloadZip)}, ${q(destDir)})`);
  clearInterval(timer);
  if (unzip.code !== 0) {
    console.error('[setup] unzip:', unzip.err);
    throw new Error('파일을 푸는 중에 문제가 생겼어요. ' +
      '디스크 공간이 충분한지 확인하고 다시 시도해 주세요.');
  }
  if (!fs.existsSync(path.join(destDir, 'EUNIers.exe'))) {
    throw new Error('설치가 제대로 끝나지 않았어요. 다시 시도해 주세요.');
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
