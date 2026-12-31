'use strict';
/* 은니버스(EUNIers) v2.2.7 — preload(컨텍스트 브리지)
 *
 * - sandbox: true + contextIsolation: true 환경에서 렌더러에 최소 API만 노출
 * - 노출 범위: 풀스크린 상태 조회·전환, 앱 종료, 외부 API 대행 조회, Windows OS 위치 조회
 *   (파일/Node API는 일절 노출하지 않음)
 * - 이 브리지(window.euni)가 있으면 렌더러는 "Windows 포터블(Electron)"로 판별해
 *   ESC/F11/✕닫기·⛶창 모드 버튼을 활성화한다 (웹·Android 빌드에는 영향 없음)
 */
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('euni', {
  platform: process.platform,                 /* 'win32' — 렌더러에서 플랫폼 표시용 */
  /* v2.0.4: 외부 API 조회 대행(IP 위치·역지오코딩·날씨) — 메인 프로세스의 Chromium net 스택으로
     CORS·차단 변수 없이 조회한다. 반환: {ok, status, body(JSON 텍스트)} */
  netGet: (url, ms) => ipcRenderer.invoke('euni:net-get', String(url), Number(ms) || 10000),
  /* v2.0.6: Windows OS 위치 서비스(WinRT Geolocator) 조회 — 고정밀 위치 폴백 체인의 1차 시도.
     반환: {status:'ok', lat, lon, accuracy, source:'windows'} | {status:'denied'|'unavailable'|'unsupported'} */
  winLocate: (ms) => ipcRenderer.invoke('euni:win-locate', Number(ms) || 12000),
  isFullscreen: () => ipcRenderer.invoke('euni:is-fullscreen'),
  toggleFullscreen: () => ipcRenderer.invoke('euni:toggle-fullscreen'),
  setFullscreen: (v) => ipcRenderer.invoke('euni:set-fullscreen', !!v),
  exitApp: () => ipcRenderer.invoke('euni:exit-app'),
  onFullscreenChanged: (cb) => {
    ipcRenderer.on('euni:fullscreen-changed', (_e, v) => { try { cb(!!v); } catch {} });
  },
  /* v2.2.7: 자동 업데이트 — 빌드 종류(portable/installer), 최신 릴리즈 조회,
     설치형·포터블 모두 앱 내부 다운로드+실행(진행률은 onUpdateProgress) */
  getFlavor: () => ipcRenderer.invoke('euni:get-flavor'),
  updateCheck: () => ipcRenderer.invoke('euni:update-check'),
  downloadUpdate: (url, name, size) => ipcRenderer.invoke('euni:download-update', String(url), String(name || ''), Number(size) || 0),
  onUpdateProgress: (cb) => {
    ipcRenderer.on('euni:update-progress', (_e, v) => { try { cb(v); } catch {} });
  },
});
