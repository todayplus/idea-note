// 아이디어노트 설정 — 바꿀 일이 있는 값은 모두 여기에 모아 둔다.

// 앱 버전: 여기 한 곳만 바꾸고 `python3 extension/build.py`를 실행하면
// 확장앱 manifest와 웹앱 오프라인 캐시(sw.js) 버전이 함께 맞춰진다.
export const APP_VERSION = '1.2.0';

// Google Cloud 콘솔에서 만든 'OAuth 클라이언트 ID(웹 애플리케이션)'.
// 비워 두면 앱의 ⚙ 설정에서 입력할 수도 있다(그 브라우저에만 저장됨).
// 클라이언트 ID는 비밀번호가 아니라서 공개 저장소에 올려도 된다.
export const GOOGLE_CLIENT_ID = '663433717117-7paa49nft9qjs00t61rfasiglmh0dkv1.apps.googleusercontent.com';

// GitHub Pages 주소 (확장앱에서 '웹앱으로 열기'에 쓴다)
export const WEB_APP_URL = 'https://todayplus.github.io/idea-note/';

// 내 드라이브에 만들 폴더 이름 — 아이디어 1건 = .md 파일 1개
export const DRIVE_FOLDER_NAME = '아이디어노트';

// drive.file: 이 앱이 만든 파일에만 접근하는 권한(구글 분류상 '비민감')
export const SCOPE = 'https://www.googleapis.com/auth/drive.file';

// 기본 분류 — 앱의 ⚙ 설정이나 분류 목록의 '＋ 새 분류 추가'로 분류를 더 만들 수 있다.
export const CATEGORIES = ['특허', '앱', '사업', '생활', '기타'];
export const STATUSES = ['씨앗', '검토', '진행', '보류', '완료'];

// 이 기간 넘게 손대지 않은(완료 제외) 아이디어를 대시보드에서 '다시 볼 아이디어'로 보여 준다.
export const STALE_DAYS = 30;
