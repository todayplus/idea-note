// 실행 환경 — 웹(GitHub Pages) 또는 확장앱(크롬·웨일: 팝업, 앱 화면, 백그라운드)

export const isExt = !!(globalThis.chrome && chrome.runtime && chrome.runtime.id);

// todayplus.github.io 출처는 다른 앱들과 localStorage를 함께 쓰므로 접두어를 붙인다.
const PREFIX = 'idea-note:';

// 작은 설정값 저장소. 확장앱은 chrome.storage.local(팝업·앱·백그라운드가 함께 씀)을 쓴다.
export const kv = {
  async get(key) {
    if (isExt) return (await chrome.storage.local.get(key))[key];
    try {
      const v = localStorage.getItem(PREFIX + key);
      return v == null ? undefined : JSON.parse(v);
    } catch {
      return undefined;
    }
  },
  async set(key, value) {
    if (isExt) return chrome.storage.local.set({ [key]: value });
    try { localStorage.setItem(PREFIX + key, JSON.stringify(value)); } catch { /* 저장 공간 없음 */ }
  },
  async remove(key) {
    if (isExt) return chrome.storage.local.remove(key);
    try { localStorage.removeItem(PREFIX + key); } catch { /* 무시 */ }
  },
};

// 같은 출처의 다른 탭·팝업·백그라운드에 '바뀌었다'를 알린다(자기 자신에게는 오지 않음).
const channel = 'BroadcastChannel' in globalThis ? new BroadcastChannel('idea-note') : null;
export const bus = {
  post(msg) { try { channel && channel.postMessage(msg); } catch { /* 무시 */ } },
  on(fn) { channel && channel.addEventListener('message', (e) => fn(e.data)); },
};
