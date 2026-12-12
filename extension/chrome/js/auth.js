// 구글 로그인(드라이브 권한) — 웹과 확장앱이 방식이 다르다.
//  · 웹(GitHub Pages): Google Identity Services 토큰 창. 브라우저가 팝업을 막지 않도록 '클릭 안에서만' 연다.
//  · 확장앱(크롬·웨일): chrome.identity.launchWebAuthFlow. 한 번 허용하면 이후에는 창 없이 조용히 토큰을 갱신한다.
// 토큰은 1시간짜리이고, 웹은 탭 세션(sessionStorage), 확장앱은 메모리 저장소(storage.session)에만 둔다.

import { GOOGLE_CLIENT_ID, SCOPE } from './config.js';
import { isExt, kv } from './env.js';

export class AuthError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

export async function getClientId() {
  return ((await kv.get('clientId')) || GOOGLE_CLIENT_ID || '').trim();
}

// ---------- 토큰 보관 ----------
let mem = null;
const fresh = (o) => !!(o && o.t && Date.now() < o.exp - 60_000);
const TOKEN_KEY = 'idea-note:tok';

async function loadSaved() {
  if (fresh(mem)) return mem;
  if (isExt) mem = (await chrome.storage.session.get('tok')).tok || null;
  else {
    try { mem = JSON.parse(sessionStorage.getItem(TOKEN_KEY) || 'null'); } catch { mem = null; }
  }
  return mem;
}

async function saveToken(o) {
  mem = o;
  if (isExt) {
    if (o) await chrome.storage.session.set({ tok: o });
    else await chrome.storage.session.remove('tok');
  } else {
    try {
      if (o) sessionStorage.setItem(TOKEN_KEY, JSON.stringify(o));
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch { /* 무시 */ }
  }
}

async function remember(token, expiresIn) {
  await saveToken({ t: token, exp: Date.now() + (Number(expiresIn) || 3600) * 1000 });
  await kv.set('connected', true);
  return token;
}

/**
 * 드라이브용 액세스 토큰.
 * interactive=false: 저장된 토큰(확장앱은 조용한 갱신까지)만 — 없으면 null
 * interactive=true : 필요하면 구글 로그인 창을 연다(웹은 반드시 클릭 처리 안에서 불러야 함)
 */
export async function getToken({ interactive = false } = {}) {
  const s = await loadSaved();
  if (fresh(s)) return s.t;
  if (isExt) return extAuth(interactive);
  if (!interactive) return null;
  return webAuth();
}

export async function hasFreshToken() {
  return fresh(await loadSaved());
}

export async function wasConnected() {
  return !!(await kv.get('connected'));
}

// 401을 받았을 때: 저장된 토큰만 버린다(다음에 다시 받음)
export async function invalidate() {
  await saveToken(null);
}

export async function signOut() {
  const s = await loadSaved();
  await saveToken(null);
  await kv.set('connected', false);
  if (s && s.t) {
    try {
      await fetch('https://oauth2.googleapis.com/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'token=' + encodeURIComponent(s.t),
      });
    } catch { /* 네트워크 없음 — 토큰은 1시간 뒤 저절로 만료 */ }
  }
}

// 확장앱의 OAuth 리디렉션 URI(구글 클라우드 콘솔에 등록해야 함)
export function redirectUri() {
  return isExt && chrome.identity ? chrome.identity.getRedirectURL() : '';
}

// ---------- 웹: Google Identity Services ----------
let gisLoading = null;
let tokenClient = null;
let tokenClientId = '';
let pending = null;

function loadGis() {
  if (globalThis.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisLoading) {
    gisLoading = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisLoading = null; reject(new AuthError('gis-load', '구글 로그인 스크립트를 불러오지 못했습니다')); };
      document.head.appendChild(s);
    });
  }
  return gisLoading;
}

// 클릭 순간에 바로 창을 열 수 있도록 미리 불러 둔다.
export async function preloadAuth() {
  if (isExt) return;
  if (await getClientId()) loadGis().catch(() => {});
}

async function webAuth() {
  const clientId = await getClientId();
  if (!clientId) throw new AuthError('no-client-id', 'OAuth 클라이언트 ID가 설정되지 않았습니다');
  await loadGis();
  const oauth2 = globalThis.google.accounts.oauth2;
  if (!tokenClient || tokenClientId !== clientId) {
    tokenClient = oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => pending && pending.ok(r),
      error_callback: (e) => pending && pending.fail(e),
    });
    tokenClientId = clientId;
  }
  return new Promise((resolve, reject) => {
    pending = {
      ok: async (r) => {
        pending = null;
        if (r.error) return reject(new AuthError(r.error, '구글 로그인이 취소되었거나 실패했습니다'));
        if (!oauth2.hasGrantedAllScopes(r, SCOPE)) {
          return reject(new AuthError('scope', '드라이브 권한 체크박스를 선택해야 저장할 수 있습니다'));
        }
        resolve(await remember(r.access_token, r.expires_in));
      },
      fail: (e) => {
        pending = null;
        const popup = e && (e.type === 'popup_failed_to_open' || e.type === 'popup_closed');
        reject(new AuthError(e?.type || 'popup', popup ? '로그인 창이 닫혔거나 차단되었습니다' : '구글 로그인에 실패했습니다'));
      },
    };
    tokenClient.requestAccessToken({ prompt: '' });
  });
}

// ---------- 확장앱: chrome.identity ----------
let extSilent = null;

async function extAuth(interactive) {
  if (!interactive) {
    if (!(await wasConnected())) return null;
    if (!extSilent) extSilent = extFlow(false).finally(() => { extSilent = null; });
    return extSilent;
  }
  return extFlow(true);
}

async function extFlow(interactive) {
  const clientId = await getClientId();
  if (!clientId) {
    if (interactive) throw new AuthError('no-client-id', 'OAuth 클라이언트 ID가 설정되지 않았습니다');
    return null;
  }
  if (!chrome.identity?.launchWebAuthFlow) {
    if (interactive) throw new AuthError('unsupported', '이 브라우저는 확장앱 구글 로그인을 지원하지 않습니다');
    return null;
  }
  const p = new URLSearchParams({
    client_id: clientId,
    response_type: 'token',
    redirect_uri: chrome.identity.getRedirectURL(),
    scope: SCOPE,
    include_granted_scopes: 'true',
  });
  if (!interactive) p.set('prompt', 'none');
  let url;
  try {
    url = await chrome.identity.launchWebAuthFlow({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + p, interactive });
  } catch (e) {
    if (interactive) throw new AuthError('auth-failed', e?.message || '구글 로그인에 실패했습니다');
    return null;
  }
  const h = new URLSearchParams(new URL(url).hash.slice(1));
  const token = h.get('access_token');
  if (!token) {
    if (interactive) throw new AuthError(h.get('error') || 'no-token', '구글 로그인이 취소되었거나 실패했습니다');
    return null;
  }
  if (!(h.get('scope') || '').split(/\s+/).includes(SCOPE)) {
    if (interactive) throw new AuthError('scope', '드라이브 권한 체크박스를 선택해야 저장할 수 있습니다');
    return null;
  }
  return remember(token, h.get('expires_in'));
}
