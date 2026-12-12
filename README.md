# 아이디어노트 (idea-note)

떠오른 아이디어를 바로 적고, **내 구글 드라이브에 .md 파일로 저장**하고, **대시보드**로 관리하는 웹앱입니다.
같은 코드로 **크롬·네이버 웨일 확장앱**도 만들어지고, **데스크톱용 Google Drive**를 깔면 PC 폴더에서도 그대로 열립니다.

- 웹앱: https://todayplus.github.io/idea-note/
- 확장앱 내려받기: `extension/dist/idea-note-chrome.zip`, `extension/dist/idea-note-whale.zip`

## 1차 기본 기능

| 구분 | 내용 |
|---|---|
| 기록 | 제목·본문(마크다운)·태그·출처 링크, 분류(특허/앱/사업/생활/기타), 상태(씨앗→검토→진행→보류→완료), 맨 위 고정, 자동 저장 |
| 목록 | 검색(제목·본문·태그), 분류·상태·태그 필터, 정렬(수정·작성·제목), 미리보기 |
| 대시보드 | 요약 숫자, 상태별 보드(카드를 끌어 상태 변경), 주별 새 아이디어(12주), 분류·태그 분포, 30일 넘게 손대지 않은 아이디어, 최근 수정 |
| 저장·동기화 | 기기에 먼저 저장(오프라인 가능) → 구글 드라이브 `아이디어노트` 폴더에 아이디어 1건 = .md 1개, PC에서 고친 내용도 반영 |
| 확장앱 | 팝업 빠른 메모(현재 페이지 링크 첨부), 우클릭으로 선택한 글·링크·페이지 저장, 단축키 `Alt+Shift+M`, 전체 화면, 크롬 옆 패널 |
| 기타 | PWA(설치·오프라인), 휴대폰 '공유하기'로 받기, JSON·마크다운 zip 백업, 가져오기, 밝게/어둡게 |

## 처음 한 번만 하는 설정

### 1. GitHub에 올리고 Pages 켜기
1. 이 폴더 전체를 `todayplus/idea-note` 저장소에 올립니다.
2. 저장소 **Settings → Pages → Branch: `main` / `(root)`** 로 저장하면 몇 분 뒤 `https://todayplus.github.io/idea-note/` 에서 열립니다.

### 2. 구글 로그인(OAuth) 준비 — Google Cloud 콘솔
1. https://console.cloud.google.com 에서 새 프로젝트를 만듭니다(예: `idea-note`).
2. **API 및 서비스 → 라이브러리**에서 **Google Drive API**를 **사용 설정**합니다.
3. **OAuth 동의 화면(Google 인증 플랫폼)**
   - 앱 이름 `아이디어노트`, 사용자 유형 **외부**, 지원 이메일 입력
   - 데이터 액세스(범위)에 `https://www.googleapis.com/auth/drive.file` 추가
   - 대상(테스트 사용자)에 **본인 Gmail**을 추가합니다. 게시 상태를 '테스트'로 두면 본인 계정만 쓰고 별도 심사가 없습니다.
4. **사용자 인증 정보(클라이언트) → OAuth 클라이언트 ID 만들기 → 유형: 웹 애플리케이션**
   - 승인된 JavaScript 원본: `https://todayplus.github.io`
   - 승인된 리디렉션 URI: `https://gbckklpejlkapcppoobijiiocdfdkpap.chromiumapp.org/` (확장앱용 — 크롬·웨일 같은 주소)
   - 내 PC에서 시험할 때는 원본에 `http://localhost:8000`도 추가
5. 만들어진 **클라이언트 ID**(`….apps.googleusercontent.com`)를 `js/config.js`의 `GOOGLE_CLIENT_ID`에 넣고,
   `python3 extension/build.py`를 실행한 뒤 커밋합니다.
   (급하면 앱의 ⚙ 설정 → '구글 로그인 설정'에 붙여 넣어도 됩니다. 그 브라우저에만 저장됩니다.)

> 클라이언트 ID는 비밀번호가 아니라서 공개 저장소에 올려도 됩니다. 권한은 `drive.file`(앱이 만든 파일만)이라 내 드라이브의 다른 파일에는 손대지 않습니다.

### 3. 드라이브 연결
웹앱 오른쪽 위 **드라이브 연결**을 누르고 구글 계정으로 로그인한 뒤, 드라이브 권한 체크박스를 선택합니다.
내 드라이브에 `아이디어노트` 폴더가 생기고 아이디어가 하나씩 .md 파일로 올라갑니다.

### 4. PC 연동
PC에 [데스크톱용 Google Drive](https://www.google.com/drive/download/)를 설치하면 탐색기에서 `내 드라이브\아이디어노트`(보통 G: 드라이브)가 보입니다.
메모장·옵시디언으로 고쳐 저장하면 앱에도 반영됩니다.
**새 아이디어는 앱·확장앱에서 만들어 주세요.** PC에서 새로 만든 파일은 `drive.file` 권한 밖이라 앱에 보이지 않습니다.

### 5. 확장앱 설치(크롬·웨일)
1. `extension/dist/idea-note-chrome.zip`(웨일은 `idea-note-whale.zip`)을 내려받아 압축을 풉니다.
2. 크롬 `chrome://extensions` / 웨일 `whale://extensions` → **개발자 모드** 켜기 → **압축해제된 확장 프로그램을 로드** → `manifest.json`이 바로 들어 있는 폴더를 고릅니다.
3. 주소창 옆 퍼즐 아이콘에서 아이디어노트를 고정합니다. 단축키는 `Alt+Shift+M`(바꾸려면 `chrome://extensions/shortcuts`).
4. 팝업의 **드라이브 연결**을 한 번 누르면 이후에는 15분마다, 그리고 저장할 때마다 조용히 동기화합니다.

확장앱 ID는 `manifest.json`의 `key`로 고정해 두어서 크롬·웨일 모두 `gbckklpejlkapcppoobijiiocdfdkpap`입니다.
웹 스토어에 올릴 때는 `key`를 빼고 올리고, 스토어가 준 새 ID의 리디렉션 URI(`https://새ID.chromiumapp.org/`)를 OAuth 클라이언트에 추가합니다.

## 저장 형식

```
---
id: nmfx3k2a9q1z
title: "항균 흡입 모듈 필터 교체 알림 구조"
category: "특허"
status: 검토
tags: ["필터","IoT"]
pinned: false
source: ""
created: 2026-12-12T01:02:03.000Z
updated: 2026-12-12T01:02:03.000Z
---

본문(마크다운)
```

파일 이름은 `제목_아이디어ID끝6자리.md`이고, 제목을 바꾸면 파일 이름도 따라 바뀝니다.

## 동기화 규칙
- 먼저 기기(브라우저 저장소)에 저장하고, 연결되어 있으면 몇 초 뒤 드라이브로 올립니다. 인터넷이 없을 때 적은 것도 연결되면 올라갑니다.
- 같은 아이디어를 두 곳에서 동시에 고치면 내 쪽 내용을 **'(충돌 사본)'** 으로 따로 남기고, 원본에는 드라이브 쪽 내용을 반영합니다(어느 쪽도 사라지지 않음).
- 앱에서 지우면 드라이브 파일은 **드라이브 휴지통**으로 갑니다(30일 안에 복구 가능). 드라이브·PC에서 지운 파일은 앱에서도 사라집니다.
- 웹앱은 구글 정책상 로그인 토큰이 1시간이라, 오래 켜 두면 오른쪽 위가 **다시 연결**로 바뀝니다. 한 번 누르면 창이 잠깐 떴다 닫히며 이어집니다. 확장앱은 자동으로 갱신합니다.

## 폴더 구조

```
index.html            웹앱 화면(확장앱 app.html·panel.html도 이 파일로 만듦)
css/style.css
js/
  config.js           ← 버전, 클라이언트 ID, 폴더 이름, 분류·상태 목록
  app.js              화면 로직      dashboard.js  대시보드
  note.js             .md 변환       markdown.js   미리보기
  db.js               기기 저장소    drive.js      드라이브 API
  auth.js             구글 로그인    sync.js       동기화 엔진   syncer.js  연결부
  ui.js, zip.js
sw.js, app.webmanifest  PWA(오프라인·설치·공유 받기)
icons/
extension/
  shared/             팝업·백그라운드(확장앱 전용 파일)
  build.py            확장앱 만들기
  chrome/, whale/     압축해제 로드용(빌드 결과)
  dist/               zip(버전 이름 + 고정 이름)
tests/sync.test.mjs   동기화·파일 형식 점검
```

## 고친 뒤 할 일
1. 버전은 `js/config.js`의 `APP_VERSION` 한 곳만 올립니다.
2. `python3 extension/build.py` → 확장앱 폴더·zip과 `sw.js` 캐시 버전이 함께 맞춰집니다.
3. 버전 이름 zip과 고정 이름 zip을 **둘 다** 커밋합니다(홈페이지 링크는 고정 이름).
4. 동기화 쪽을 고쳤다면 `node tests/sync.test.mjs`로 점검합니다.

## 다음 단계 후보
- 아이디어 점수(특허성·시장성·실현성) → 대시보드 우선순위 2×2 표
- 특허 아이디어 양식(해결 과제·핵심 구성·효과·키워드) + KIPRIS 검색 바로가기 + 아이디어 설명서 내보내기
- 아이디어 연결(`[[제목]]`)과 관계 그래프
- 재검토 알림(구글 캘린더 연동), 첨부(스케치·사진·PDF), 휴대폰 음성 메모
