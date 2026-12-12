// 화면·백그라운드에서 쓰는 동기화 진입점 — 로그인, 드라이브, 기기 저장소, 동기화 엔진을 묶는다.

import { DRIVE_FOLDER_NAME } from './config.js';
import { kv, bus } from './env.js';
import { db } from './db.js';
import { createDrive } from './drive.js';
import { getToken, invalidate, getClientId } from './auth.js';
import { createSyncEngine } from './sync.js';

const drive = createDrive(() => getToken());
// 여러 탭·팝업·백그라운드가 동시에 올리지 않도록 잠금
const lock = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('idea-note-sync', fn) : fn());
const engine = createSyncEngine({ store: db, drive, kv, folderName: DRIVE_FOLDER_NAME, lock });

const listeners = new Set();
let last = { state: 'idle' };

export function onSyncStatus(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function lastStatus() {
  return last;
}

function report(s) {
  last = { state: s.state, stats: s.stats || null, message: s.error?.message || '', at: new Date().toISOString() };
  for (const fn of listeners) { try { fn(last); } catch { /* 화면 오류는 무시 */ } }
  bus.post({ type: 'status', status: last });
  if (s.state !== 'syncing') kv.set('syncState', last);
  return last;
}

/**
 * 지금 동기화. 결과 state: ok | auth(연결 필요) | no-client(클라이언트 ID 없음) | offline | error
 * interactive=true면 필요할 때 구글 로그인 창을 연다(웹은 클릭 처리 안에서만).
 */
export async function syncNow({ interactive = false } = {}) {
  if (globalThis.navigator && navigator.onLine === false) return report({ state: 'offline' });
  let token = null;
  try {
    token = await getToken({ interactive });
  } catch (e) {
    return report({ state: e.code === 'no-client-id' ? 'no-client' : 'auth', error: e });
  }
  if (!token) return report({ state: (await getClientId()) ? 'auth' : 'no-client' });
  report({ state: 'syncing' });
  try {
    const stats = await engine.run();
    if (stats.pulled || stats.pushed || stats.removed || stats.conflicts) bus.post({ type: 'changed' });
    return report({ state: 'ok', stats });
  } catch (e) {
    if (e.status === 401) { await invalidate(); return report({ state: 'auth', error: e }); }
    if (e.status === 0) return report({ state: 'offline', error: e });
    return report({ state: 'error', error: e });
  }
}

export async function driveAccount() {
  try { return (await drive.about()).user || null; } catch { return null; }
}

export async function folderId() {
  return kv.get('folderId');
}
