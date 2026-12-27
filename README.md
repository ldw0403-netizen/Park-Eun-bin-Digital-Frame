# EUNIVers (은니버스) — Park Eun Bin Digital Frame

A minimalist, multi-device responsive digital frame & fan app dedicated to Park Eun-bin.

박은빈 배우의 사진과 음악을 담은 전자앨범(디지털 액자) 팬 앱입니다.
사진 슬라이드쇼를 배경으로 시계·날씨·스케줄·공지·채팅이 한 화면에서 돌아갑니다.

![메인화면](메인화면.jpg)
![노티스](노티스.jpg)

## 주요 기능

- **사진 페이드 슬라이드쇼** — 내장 사진 4,461장이 부드럽게 전환되며 재생됩니다. 전환 간격 조절 가능
- **BGM 플레이어** — 내장 음악 170곡, 순차/랜덤/반복 재생, 기기 음악·URL·Firebase 곡 추가 가능
- **사진 추가** — 기기 사진 선택은 물론, 폴더를 통째로 골라 한 번에 추가할 수 있습니다
- **스케줄 달력** — 구글 스프레드시트와 연동되어 일정이 자동으로 반영됩니다 (Bining 앱과 공통 연동)
- **공지사항** — 구글 스프레드시트 연동 공지 탭
- **실시간 채팅** — Firebase 기반 팬 채팅
- **날씨 · 시계** — 현재 위치 기반 날씨와 디지털 시계
- **GIF/MP4 미디어 탭**, 다국어(한국어/영어/중국어/일본어), 화면 자동 꺼짐 방지(Wake Lock)

## 플랫폼

- **Android** — APK 설치 (Capacitor 기반)
- **Windows** — 포터블 EXE, 설치 없이 실행 (Electron 기반, 화면보호기 스타일 전체화면)

## 다운로드

최신 빌드는 토렌트다이아 사이트와 이 GitHub 레포를 통해 배포됩니다.
내장 사진·음악 용량 때문에 APK/EXE 파일 자체는 레포에 포함하지 않으며, 이 레포에는 앱 소스가 들어 있습니다.

## 소스 구조

```
src/
  www/
    index-android.html   # Android(Capacitor) 본체 — 단일 파일 웹앱
    index-windows.html   # Windows(Electron) 본체 — 단일 파일 웹앱
  electron/
    main.js              # Electron 메인 프로세스
    preload.js           # contextBridge (window.euni)
    package.json
  android/
    capacitor.config.json
    capacitor.plugins.json
```

내장 사진(photos/)과 음악(music/) 에셋은 용량 문제로 레포에 포함하지 않았습니다.

## 버전 이력

- **v2.2.2** (2026-12-26) — 설정에 "폴더로 추가" 추가: 폴더를 통째로 골라 사진 일괄 추가
- **v2.2.1** (2026-12-26) — 스케줄을 공통 스프레드시트("은빈이 스케쥴")와 연동, Bining 앱과 일정 공유
- **v2.2.0** (2026-12-25) — 내장 음악 170곡으로 확장 (기존 12곡 + 158곡, opus 80kbps), 사진 중복·타인 사진 정리
- **v2.1.0** (2026-12-25) — 내장 사진을 4,543장으로 교체 (1280px WebP)
- **v2.0.6** (2026-11-29) — 페이드 레이아웃 조정, Windows 포터블 EXE 제작

## 제작

- 제작자: 기쁜날의왈츠
- 문의는 앱 내 설정의 "제작자 문의" 카드를 이용해 주세요.

본 앱은 팬이 만든 비공식 팬 앱입니다. 사진·음악의 권리는 각 권리자에게 있습니다.
