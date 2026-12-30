'use strict';
/* EUNIVers v2.2.6 설치 프로그램 (Electron 기반 자체 설치기)
 * - 같은 폴더의 payload.zip을 %LOCALAPPDATA%\Programs\EUNIVers 에 풀어 설치
 * - 바탕화면/시작메뉴 바로가기, 제거 프로그램 등록, 완료 후 실행
 * - 서명 없음: 처음 실행 시 Windows SmartScreen 경고가 뜰 수 있음
 */
const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const VERSION = '2.2.6';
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
  if (!fs.existsSync(payloadZip)) throw new Error('payload.zip 없음');
  send('setup:status', { text: '기존 실행 중인 앱 확인 중…', pct: 2 });
  /* 설치 폴더에서 실행 중인 EUNIVers만 종료 (설치기 자신은 캐시 폴더라 제외) */
  await ps(
    `Get-Process EUNIers -ErrorAction SilentlyContinue | ` +
    `Where-Object { $_.Path -and $_.Path.StartsWith(${q(destDir)}) } | ` +
    `Stop-Process -Force`);
  await new Promise(r => setTimeout(r, 800));

  send('setup:status', { text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)', pct: 5 });
  fs.mkdirSync(destDir, { recursive: true });
  /* 기존 프로그램 파일 정리 (사용자 설정은 %APPDATA%라 건드리지 않음) */
  for (const name of fs.readdirSync(destDir)) {
    fs.rmSync(path.join(destDir, name), { recursive: true, force: true });
  }
  const expected = 945 * 1024 * 1024;
  const timer = setInterval(() => {
    const pct = Math.min(92, 5 + Math.round(dirSize(destDir) / expected * 87));
    send('setup:status', { text: '파일 설치 중… (사진·음악 포함이라 조금 걸려요)', pct });
  }, 1500);
  const unzip = await ps(
    `Add-Type -AssemblyName System.IO.Compression.FileSystem; ` +
    `[System.IO.Compression.ZipFile]::ExtractToDirectory(${q(payloadZip)}, ${q(destDir)})`);
  clearInterval(timer);
  if (unzip.code !== 0) throw new Error('압축 해제 실패: ' + unzip.err.slice(0, 300));
  if (!fs.existsSync(path.join(destDir, 'EUNIers.exe'))) throw new Error('설치 확인 실패');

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
  send('setup:status', { text: '설치 완료 🌸', pct: 100, done: true });
  return { ok: true, destDir };
}

function createWindow() {
  win = new BrowserWindow({
    width: 560, height: 430, resizable: false, autoHideMenuBar: true,
    title: 'EUNIVers 설치 v' + VERSION,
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
      send('setup:status', { text: '설치 실패: ' + String(e && e.message || e), pct: 0, error: true });
      return { ok: false, error: String(e && e.message || e) };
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
