'use strict';
/* 은니버스(EUNIers) v2.2.6 — Windows 포터블/설치형(화면보호기 스타일) Electron 메인 프로세스
 * - v2.2.6: 실행 시 자동 업데이트 체크(배너) + 설치형·포터블 모두 앱 내부 다운로드 후 실행
 *   (릴리즈 페이지/브라우저로 나가지 않음. 포터블은 새 파일을 받아 실행하고 기존 앱 종료)
 *   포터블/설치형 구분은 asar 안 build-flavor.json {flavor:'portable'|'installer'}
 *
 * - 설치 불필요: 폴더 압축 해제 후 EUNIers.exe 실행
 * - 데이터(설정·캐시·로그)는 앱 폴더 안 data/ 에만 저장 → 폴더 통째로 이동·삭제하면 흔적 없음
 * - app:// 커스텀 프로토콜로 리소스를 안전하게 로드(file:// 차단, 외부 이탈 방지)
 * - v2.0.3: 실행 즉시 제목 표시줄·작업표시줄 없는 풀스크린(화면보호기 감상 모드)으로 시작
 *   · 제어: 마우스 이동·키보드·클릭 → 옵션 UI 노출(웹 로직), 옵션의 ✕닫기·⛶창 모드 버튼
 *   · ESC = 전체 화면 해제(창 모드 복귀), F11 = 전체 화면 ↔ 창 모드 전환
 *   · Alt+F4 / Alt+Tab / Windows 키는 OS 기본 동작 그대로 사용(키오스크 모드 아님)
 * - v2.0.3: app:// 스키마에 stream 특성 추가 → 내장 BGM(.opus)이 오디오 파이프라인으로
 *   정상 스트리밍됨 (기존 MEDIA_ERR_SRC_NOT_SUPPORTED로 온/오프가 무반응이던 원인 수정)
 * - v2.0.4: 설정 화면 최하단 "앱 정보" 아래 "제작자 문의" 카드 추가(렌더러 index.html)
 *   · 아이디/이메일/텔레그램 복사 + mailto·t.me 연동(시스템 기본 앱·브라우저로 열림)
 * - v2.0.6: Windows 위치 서비스(WinRT Geolocator) 직접 호출로 고정밀 위치 확보
 *   · v2.0.5 시도의 3대 버그 수정: PositionStatus 열거값 역전, AsTask 미로드, Wait(bool) 오용
 */
const { app, BrowserWindow, protocol, shell, session, powerSaveBlocker, ipcMain, net } = require('electron');
const path = require('path');
const fs = require('fs');

/* ---------- 포터블 데이터 격리: userData를 앱 폴더 data/로 ----------
   기본 userData(%APPDATA%/...) 대신 exe 옆 폴더를 써서 USB/폴더 이동 시 설정이 함께 간다. */
const isPackaged = app.isPackaged;
const appDir = isPackaged ? path.dirname(app.getPath('exe')) : __dirname;
/* v2.2.4: 포터블/설치형 구분 — build-flavor.json은 asar 루트(main.js 옆)에 빌드 때 심는다.
   설치형은 Program Files 등 쓰기 불가 위치에 깔릴 수 있어 userData를 기본 위치(%APPDATA%)로 두고,
   포터블만 기존처럼 exe 옆 data/에 격리한다. */
let BUILD_FLAVOR = 'portable';
try {
  const fj = JSON.parse(fs.readFileSync(path.join(__dirname, 'build-flavor.json'), 'utf8'));
  if (fj && fj.flavor === 'installer') BUILD_FLAVOR = 'installer';
} catch {}
if (BUILD_FLAVOR === 'portable') {
  const dataDir = path.join(appDir, 'data');
  for (const sub of ['Cache', 'Code Cache', 'GPUCache', 'Local Storage', 'Session Storage', 'Session', 'logs', 'Crashpad']) {
    fs.mkdirSync(path.join(dataDir, sub), { recursive: true });
  }
  app.setPath('userData', dataDir);
  app.setPath('sessionData', path.join(dataDir, 'Session'));
  app.setPath('logs', path.join(dataDir, 'logs'));
  app.setPath('crashDumps', path.join(dataDir, 'Crashpad'));
}

/* ---------- 보안 기본값 ---------- */
app.commandLine.appendSwitch('disable-features', 'MediaRouter');   // Chromecast 팝업 억제
/* v2.0.3: stream:true — 커스텀 프로토콜 응답을 스트리밍해야 <audio>/<video>가 재생된다.
   (stream 없으면 fetch/img는 되지만 미디어 엘리먼트는 SRC_NOT_SUPPORTED 오류로 실패) */
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

const APP_ROOT = __dirname;   /* 패키지: resources/app 안에 위치 */
/* v2.0.6: euni.netGet으로 대신 조회할 수 있는 외부 API 호스트(화이트리스트) — ip-api.com 추가 */
const NET_HOSTS = new Set(['ipwho.is', 'get.geojs.io', 'ipapi.co', 'ipinfo.io', 'ip-api.com',
  'api.bigdatacloud.net', 'api.open-meteo.com', 'geocoding-api.open-meteo.com', 'apis.data.go.kr', 'api.github.com']);
let win = null;
let psBlockerId = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800,
    minWidth: 360, minHeight: 240,
    backgroundColor: '#0b0b10',
    autoHideMenuBar: true,               // 메뉴바 숨김(Alt로 열림)
    title: '💖EUNIVerse⭐ v2.2.6',
    icon: path.join(APP_ROOT, 'app_icon.png'),   /* v2.0.4: APK 홈 아이콘(APK ic_launcher 432px→256px) — 작업표시줄·창 아이콘. UI의 hero_logo.png(1024×338 배너)는 그대로 */
    fullscreen: true,                    // v2.0.3: 실행 시 화면보호기 모드(제목표시줄·작업표시줄 없음)
    fullscreenable: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      devTools: false,                   // 최종 빌드: 개발자 도구 비활성
      preload: path.join(__dirname, 'preload.js'),
    },
    show: false,
  });

  win.once('ready-to-show', () => win.show());
  win.loadURL('app://./index.html');

  /* v2.0.3: 전체 화면 상태 변화를 렌더러(옵션 UI 아이콘)에 통보 */
  const sendFs = v => { if (win && !win.isDestroyed()) win.webContents.send('euni:fullscreen-changed', v); };
  win.on('enter-full-screen', () => sendFs(true));
  win.on('leave-full-screen', () => sendFs(false));

  /* 외부 링크(카페 등)는 시스템 브라우저로 */
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) { e.preventDefault(); shell.openExternal(url); }
  });

  /* 화면 꺼짐 방지: 앱이 실행 중이면 디스플레이 절전 차단 (디지털 프레임/화면보호기 용도) */
  if (!psBlockerId) psBlockerId = powerSaveBlocker.start('prevent-display-sleep');
}

/* ---------- v2.0.3: 렌더러(preload) IPC — 풀스크린 제어·앱 종료 ----------
   - 렌더러의 ESC/F11/옵션 버튼이 여기로 요청
   - 창 모드 전환 시 이전 크기(기본 1280×800)로 복귀, 닫기는 will-quit 정리 후 종료 */
function wireIpc() {
  ipcMain.handle('euni:is-fullscreen', () => !!(win && !win.isDestroyed() && win.isFullScreen()));
  ipcMain.handle('euni:toggle-fullscreen', () => {
    if (!win || win.isDestroyed()) return false;
    const next = !win.isFullScreen();
    win.setFullScreen(next);
    return next;
  });
  ipcMain.handle('euni:set-fullscreen', (_e, v) => {
    if (win && !win.isDestroyed()) win.setFullScreen(!!v);
    return !!(win && !win.isDestroyed() && win.isFullScreen());
  });
  ipcMain.handle('euni:exit-app', () => { app.quit(); return true; });
  /* v2.0.6: Windows OS 위치 서비스 조회(WinRT Geolocator) — 렌더러의 고정밀 위치 폴백 체인 1차 시도.
     반환 {status:'ok',lat,lon,accuracy,source:'windows'} | {status:'denied'|'unavailable'|'unsupported'} */
  ipcMain.handle('euni:win-locate', (_e, ms) => {
    if (process.platform !== 'win32') return Promise.resolve({ status: 'unsupported' });
    return winLocateViaPowerShell(ms);
  });
  /* v2.0.4: 렌더러의 외부 API 조회 대행(euni.netGet) — app:// 스킴 출처의 CORS·네트워크 제약을
     완전히 우회한다(Chromium net 스택이라 시스템 프록시·인증서 정책도 그대로 따름).
     위조·악용 방지를 위해 화이트리스트 호스트의 https GET만 허용한다. */
  ipcMain.handle('euni:net-get', async (_e, url, ms) => {
    try {
      const u = new URL(String(url));
      if (u.protocol !== 'https:' || !NET_HOSTS.has(u.hostname)) return { ok: false, status: 0, body: '' };
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), Math.min(Math.max(Number(ms) || 10000, 1000), 20000));
      try {
        const r = await net.fetch(u.href, { signal: ac.signal, headers: { accept: 'application/json' } });
        const body = await r.text();
        return { ok: r.ok, status: r.status, body: body.slice(0, 262144) };
      } finally { clearTimeout(t); }
    } catch { return { ok: false, status: 0, body: '' }; }
  });
  /* v2.2.4: 자동 업데이트 — GitHub 릴리즈 최신 조회(전용 IPC).
     netGet 본문 256KB 절단에 걸리지 않게 메인에서 파싱해 필요한 필드만 돌려준다. */
  ipcMain.handle('euni:get-flavor', () => BUILD_FLAVOR);
  ipcMain.handle('euni:update-check', async () => {
    try {
      const ac = new AbortController();
      const t = setTimeout(() => ac.abort(), 12000);
      try {
        const r = await net.fetch(
          'https://api.github.com/repos/ldw0403-netizen/Park-Eun-bin-Digital-Frame/releases/latest',
          { signal: ac.signal, headers: { accept: 'application/vnd.github+json', 'user-agent': 'EUNIVers' } });
        if (!r.ok) return { ok: false, status: r.status };
        const j = await r.json();
        return {
          ok: true,
          tag: j.tag_name || '',
          assets: (Array.isArray(j.assets) ? j.assets : []).map(a => ({
            name: a.name, url: a.browser_download_url, size: a.size,
          })),
        };
      } finally { clearTimeout(t); }
    } catch { return { ok: false, status: 0 }; }
  });
  /* v2.2.6: 자동 업데이트 내부 처리 — 설치형·포터블 모두 새 .exe를 앱 안에서 받아 실행한다.
     릴리즈 페이지/브라우저로 나가지 않는다. GitHub 릴리즈 자산 호스트만 허용하고,
     진행률은 euni:update-progress 이벤트로 렌더러 배너에 표시한다.
     - 설치형: 다운로드 폴더에 받은 Setup.exe 실행 (설치기가 기존 앱 종료 후 덮어씀)
     - 포터블: 실행 중인 자기 파일은 덮어쓸 수 없으므로 버전명 새 파일을
       다운로드 폴더의 EUNIVers-update 에 받고, 기존 앱 종료를 기다리는 도우미가
       새 파일을 실행한다. 구 파일은 그대로 남으니 사용자가 지우면 된다. */
  ipcMain.handle('euni:download-update', async (_e, url, name, expectedSize) => {
    let partPath = '';
    try {
      const u = new URL(String(url));
      const hostOk = u.hostname === 'github.com' || u.hostname.endsWith('.githubusercontent.com');
      const safeName = path.basename(String(name || 'EUNIVers_Setup.exe')).replace(/[^\w.\-]/g, '_');
      if (u.protocol !== 'https:' || !hostOk || !/\.exe$/i.test(safeName)) {
        return { ok: false, error: 'bad-url' };
      }
      const dir = path.join(app.getPath('downloads'), 'EUNIVers-update');
      fs.mkdirSync(dir, { recursive: true });
      const dest = path.join(dir, safeName);
      partPath = dest + '.part';
      try { fs.rmSync(partPath, { force: true }); } catch {}
      const r = await net.fetch(u.href, { headers: { 'user-agent': 'EUNIVers' } });
      if (!r.ok || !r.body) return { ok: false, error: 'http-' + r.status };
      const total = Number(r.headers.get('content-length')) || Number(expectedSize) || 0;
      let received = 0;
      const ws = fs.createWriteStream(partPath);
      const reader = r.body.getReader();
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          received += value.length;
          if (!ws.write(Buffer.from(value))) await new Promise(res => ws.once('drain', res));
          if (win && !win.isDestroyed()) {
            win.webContents.send('euni:update-progress', { received, total });
          }
        }
        await new Promise((res, rej) => { ws.end(res); ws.on('error', rej); });
      } catch (e) {
        try { ws.destroy(); } catch {}
        throw e;
      }
      const want = Number(expectedSize) || total;
      if (!received || (want > 0 && received !== want)) {
        try { fs.rmSync(partPath, { force: true }); } catch {}
        return { ok: false, error: 'size-mismatch' };
      }
      fs.renameSync(partPath, dest); partPath = '';
      if (BUILD_FLAVOR === 'installer') {
        const openErr = await shell.openPath(dest);
        return openErr ? { ok: false, error: openErr, path: dest } : { ok: true, path: dest };
      }
      /* 포터블: 기존 앱이 완전히 종료된 뒤 새 파일을 실행해야 단일 인스턴스 잠금과
         캐시 교체가 충돌하지 않는다. 경로는 환경변수로 넘겨 따옴표 문제를 없앤다. */
      const helper = require('child_process').spawn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command',
         'Wait-Process -Id ' + process.pid + ' -ErrorAction SilentlyContinue; '
         + 'Start-Process -FilePath $env:EUNI_UPDATE_EXE'],
        { detached: true, stdio: 'ignore', windowsHide: true,
          env: Object.assign({}, process.env, { EUNI_UPDATE_EXE: dest }) });
      if (!helper.pid) return { ok: false, error: 'helper-spawn', path: dest };
      helper.unref();
      setTimeout(() => app.quit(), 900);   /* 렌더러 토스트가 뜬 뒤 종료 → 도우미가 새 버전 실행 */
      return { ok: true, path: dest, restarting: true };
    } catch (e) {
      if (partPath) { try { fs.rmSync(partPath, { force: true }); } catch {} }
      return { ok: false, error: String(e && e.message || e) };
    }
  });
}

/* ---------- app:// 프로토콜 — 앱 리소스만 로드 허용 ----------
   v2.0.3: app.asar 패키징 대응 — net.fetch('file://…')는 asar 가상 경로를 읽지 못하므로
   fs(Electron asar 패치가 적용된)로 직접 읽어 Response로 돌려준다. */
app.whenReady().then(() => {
  protocol.handle('app', async (request) => {
    try {
      let rel = new URL(request.url).pathname;
      rel = decodeURIComponent(rel).replace(/^\/+/, '');
      const target = path.normalize(path.join(APP_ROOT, rel));
      if (!target.startsWith(APP_ROOT)) return new Response('forbidden', { status: 403 });
      if (!fs.existsSync(target) || !fs.statSync(target).isFile()) {
        return new Response('not found', { status: 404 });
      }
      const ext = path.extname(target).toLowerCase();
      const mime = {
        '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
        '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.ico': 'image/x-icon',
        '.opus': 'audio/ogg', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4',
        '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
        '.json': 'application/json', '.txt': 'text/plain; charset=utf-8',
      }[ext] || 'application/octet-stream';
      const data = await fs.promises.readFile(target);   // asar 내부 파일도 투명하게 읽힘
      return new Response(data, { headers: { 'content-type': mime } });
    } catch {
      return new Response('error', { status: 500 });
    }
  });
});

/* ---------- v2.0.6: Windows 위치 서비스(WinRT Geolocator) — 고정밀 위치 확보 ----------
   Chromium의 navigator.geolocation은 Windows에서 Google MLS API 키가 없으면 항상 실패한다.
   대신 OS 자체 위치 서비스(Windows 설정 → 개인 정보 및 보안 → 위치, Wi‑Fi/근처 네트워크 기반)를
   WinRT Windows.Devices.Geolocation.Geolocator로 직접 호출한다.

   v2.0.5 구현의 치명적 버그 3개를 수정했다(이것이 'GPS 못 끌어옴'의 원인):
   ① PositionStatus 열거값 오해 — 실제 WinRT: Ready=0, Initializing=1, NoData=2, Disabled=3,
      NotInitialized=4, NotAvailable=5. (v2.0.5는 0을 NotAvailable으로 잘못 봐 정상(Ready)마저 실패 처리)
   ② PowerShell 5.1(Windows 10/11 기본)은 WinRT 비동기 작업의 .AsTask() 확장 메서드가
      기본 로드되지 않는다 → System.Runtime.WindowsRuntime 어셈블리를 명시 로드하고
      제네릭 AsTask를 리플렉션으로 연결하는 헬퍼를 쓴다.
   ③ Task.Wait(ms)는 bool을 반환 — 작업 객체가 아니라는 점을 정확히 처리.

   출력 프로토콜(단일 라인, 정규식으로 안전 파싱):
   - 성공:  EUNILOC:OK:<lat>:<lon>:<acc>
   - 상태:  EUNILOC:DISABLED(3) / NOTINIT(4,위치 미켜짐·첫요청) / NODATA(2) / UNAVAILABLE(5) / TIMEOUT
   - PowerShell 자체 실패(스폰 에러): {status:'unsupported'} → 렌더러는 IP 폴백으로 진행 */
function winLocateViaPowerShell(ms) {
  return new Promise(resolve => {
    const timeoutMs = Math.min(Math.max(Number(ms) || 12000, 3000), 25000);
    let settled = false;
    let killT = null;
    const done = v => { if (!settled) { settled = true; if (killT) clearTimeout(killT); resolve(v); } };

    /* PowerShell 5.1 호환 WinRT 비동기 래퍼 — 제네릭 AsTask를 리플렉션으로 만든다.
       - JoinableTaskFactory 불필요, WindowsRuntimeSystemExtensions.AsTask<T>만 있으면 된다.
       - 문화권을 InvariantCulture로 고정해 한국어 등 로케일의 쉼표 소수점('37,5665')을 원천 차단.
       - 모든 출력은 단일 Write-Output 라인으로 제한해 stdout 노이즈 파싱 문제를 없앤다. */
    const ps = [
      "$ErrorActionPreference = 'Stop'",
      "[System.Threading.Thread]::CurrentThread.CurrentCulture = [System.Globalization.CultureInfo]::InvariantCulture",
      "$OutputEncoding = [System.Text.Encoding]::UTF8",
      "Add-Type -AssemblyName System.Runtime.WindowsRuntime | Out-Null",
      "$null = [Windows.Devices.Geolocation.Geolocator, Windows.Devices.Geolocation, ContentType = WindowsRuntime]",
      "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0]",
      "function Await($WinRtTask, $ResultType) {",
      "  $netTask = $asTaskGeneric.MakeGenericMethod($ResultType).Invoke($null, @($WinRtTask))",
      "  $netTask.Wait(-1) | Out-Null",
      "  $netTask.Result",
      "}",
      "$loc = New-Object Windows.Devices.Geolocation.Geolocator",
      "$status = [int]$loc.LocationStatus",                 // Ready=0 Initializing=1 NoData=2 Disabled=3 NotInitialized=4 NotAvailable=5
      "if ($status -eq 3) { Write-Output 'EUNILOC:DISABLED'; exit 0 }",
      "if ($status -eq 5 -or $status -eq 2) { Write-Output 'EUNILOC:UNAVAILABLE'; exit 0 }",
      "$pos = $null",
      "try { $pos = Await ($loc.GetGeopositionAsync()) ([Windows.Devices.Geolocation.Geoposition]) } catch { Write-Output 'EUNILOC:NODATA'; exit 0 }",
      "if ($null -eq $pos) { Write-Output 'EUNILOC:NODATA'; exit 0 }",
      "$c = $pos.Coordinate.Point.Position",
      "Write-Output ('EUNILOC:OK:' + [double]$c.Latitude + ':' + [double]$c.Longitude + ':' + [double]$pos.Coordinate.Accuracy)",
    ].join('\n');

    const child = require('child_process').spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '', err = '';
    child.stdout.on('data', d => { out += d.toString('utf8'); });
    child.stderr.on('data', d => { err += d.toString('utf8'); });
    child.on('error', () => done({ status: 'unsupported' }));       // powershell 자체가 없음(정책·미설치)
    child.on('close', () => {
      const s = out.trim();
      /* 성공: EUNILOC:OK:lat:lon:acc — InvariantCulture를 강제했지만 만약 쉼표가 새어 나오면 치환해 본다 */
      let m = /EUNILOC:OK:(-?[\d.,]+):(-?[\d.,]+):(-?[\d.,]+)/i.exec(s);
      if (m) {
        const lat = Number(m[1].replace(/,/g, '.')), lon = Number(m[2].replace(/,/g, '.')), acc = Number(m[3].replace(/,/g, '.'));
        if (Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
          done({ status: 'ok', lat, lon, accuracy: Number.isFinite(acc) ? acc : null, source: 'windows' });
        } else {
          done({ status: 'unavailable' });
        }
        return;
      }
      if (/EUNILOC:DISABLED/i.test(s)) { done({ status: 'denied' }); return; }          // 위치 서비스 꺼짐(시스템 설정)
      if (/EUNILOC:NOTINIT/i.test(s)) { done({ status: 'denied' }); return; }           // 앱 최초 요청(설정 UI 필요) — 거부로 간주해 IP 폴백
      if (/EUNILOC:NODATA|EUNILOC:UNAVAILABLE|EUNILOC:TIMEOUT/i.test(s)) { done({ status: 'unavailable' }); return; }
      /* 그 외: PowerShell 오류(권한·정책) — stderr에 접근 거부 흔적이 있으면 denied */
      if (/Access is denied|액세스가 거부|거부되었/i.test(err)) { done({ status: 'denied' }); return; }
      done({ status: 'unavailable' });
    });
    killT = setTimeout(() => { try { child.kill(); } catch {} done({ status: 'unavailable' }); }, timeoutMs);
  });
}

/* ---------- 단일 인스턴스 ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) { app.quit(); } else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

  app.whenReady().then(() => {
    /* 세션 보안 헤더 */
    session.defaultSession.webRequest.onHeadersReceived((details, cb) => {
      cb({ responseHeaders: Object.fromEntries(Object.entries(details.responseHeaders).map(
        ([k, v]) => [k, k.toLowerCase() === 'x-frame-options' ? ['SAMEORIGIN'] : v])) });
    });
    /* v2.0.4: 위치(geolocation) 등 권한 요청 명시 승인 — 권한 거부로 인한 불필요한 대기·
       실패 기록을 남기지 않는다(데스크톱 네트워크 위치 서비스 제약 자체는 그대로). */
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, cb) => cb(true));

    wireIpc();
    createWindow();

    /* v2.0.3: F11/ESC는 렌더러 keydown에서 IPC로 처리(전역 단축키 등록 제거 —
       시스템 전역 F11을 독점하지 않고, 포커스 없을 때의 이중 토글도 방지) */

    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });

  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('will-quit', () => {
    if (psBlockerId && powerSaveBlocker.isStarted(psBlockerId)) powerSaveBlocker.stop(psBlockerId);
  });
}
