// 화면·백그라운드에서 쓰는 동기화 진입점 — 로그인, 드라이브, 기기 저장소, 동기화 엔진을 묶는다.

import { DRIVE_FOLDER_NAME } from './config.js';
import { kv, bus } from './env.js';
import { db, blobs } from './db.js';
import { createDrive } from './drive.js';
import { getToken, invalidate, getClientId } from './auth.js';
import { createSyncEngine } from './sync.js';

const drive = createDrive(() => getToken());
// 여러 탭·팝업·백그라운드가 동시에 올리지 않도록 잠금
const lock = (fn) => (globalThis.navigator?.locks ? navigator.locks.request('idea-note-sync', fn) : fn());

// 첨부 파일: 기기에 보관해 둔 원본을 드라이브 '아이디어노트/첨부' 폴더로 올린다.
const ATTACH_FOLDER = '첨부';
async function attachFolder(rootId) {
  const c = await kv.get('attachFolder');
  let id = c && c.root === rootId ? c.id : null;
  if (id) {
    try {
      if ((await drive.getMeta(id, 'id,trashed')).trashed) id = null;
    } catch (e) {
      if (e.status !== 404) throw e;
      id = null;
    }
  }
  if (!id) {
    id = (await drive.findOrCreateFolder(ATTACH_FOLDER, rootId)).id;
    await kv.set('attachFolder', { root: rootId, id });
  }
  return id;
}

const attachments = {
  async upload(note, rootId) {
    const ids = {};
    const pending = (note.attachments || []).filter((a) => !a.fileId);
    if (!pending.length) return ids;
    const folder = await attachFolder(rootId);
    for (const a of pending) {
      const rec = await blobs.get(a.id);
      if (!rec) continue; // 원본이 이 기기에 없음(다른 기기에서 올려야 함)
      const name = (a.file || '').replace(/^첨부\//, '') || a.name;
      const res = await drive.uploadFile(folder, name, rec.blob, a.mime, { noteId: note.id, attachmentId: a.id });
      ids[a.id] = res.id;
    }
    return ids;
  },
};

const engine = createSyncEngine({ store: db, drive, kv, folderName: DRIVE_FOLDER_NAME, attachments, lock });

// 첨부 파일 내용: 기기에 있으면 바로, 없으면 드라이브에서 받아 기기에 보관(25MB 이하)
export async function attachmentBlob(a) {
  const rec = await blobs.get(a.id);
  if (rec) return rec.blob;
  if (!a.fileId) throw new Error('이 첨부는 다른 기기에서 아직 올리지 않았습니다');
  const token = await getToken();
  if (!token) throw new Error('드라이브에 연결해야 첨부를 열 수 있습니다');
  const blob = await drive.downloadBlob(a.fileId);
  if (blob.size <= 25 * 1024 * 1024) await blobs.put({ id: a.id, blob, name: a.name, mime: a.mime });
  return blob;
}

// 드라이브에서 지울 첨부 파일(다음 동기화 때 휴지통으로)
export async function queueTrash(fileIds) {
  const ids = fileIds.filter(Boolean);
  if (!ids.length) return;
  const q = (await kv.get('trashQueue')) || [];
  await kv.set('trashQueue', [...new Set([...q, ...ids])]);
}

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
    if (stats.pulled || stats.pushed || stats.removed || stats.conflicts || stats.settings) bus.post({ type: 'changed' });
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
