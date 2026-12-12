// 동기화 엔진 — 기기 저장소(IndexedDB) ⇄ 구글 드라이브 폴더
//
// 원칙
//  1. 기기에 먼저 저장(dirty=true) → 연결되면 올린다. 인터넷이 없어도 잃어버리지 않는다.
//  2. 드라이브에서 바뀐 파일(PC에서 고친 것 포함)은 수정 시각을 비교해 내려받는다.
//  3. 같은 아이디어를 양쪽에서 고쳤으면 내 쪽을 '(충돌 사본)'으로 따로 남기고 드라이브 쪽을 원본에 반영한다.
//  4. 드라이브에서 지운 파일은 기기에서도 지운다. 단, 기기에서 아직 안 올린 수정이 있으면 새 파일로 다시 올린다.
//  5. 폴더가 통째로 사라지면 기기의 아이디어를 새 폴더에 모두 다시 올린다(지우지 않는다).
//
//  6. 첨부 파일은 아이디어를 올리기 직전에 먼저 올려, .md에 드라이브 파일 ID가 함께 적히게 한다.
//  7. 지운 첨부·아이디어의 첨부 파일은 'trashQueue'에 모아 두었다가 드라이브 휴지통으로 옮긴다.
//  8. 사용자가 추가한 분류 같은 설정은 '_아이디어노트설정.json' 한 파일로 맞춘다. 양쪽에서 바꿨으면 분류를 합친다.
//
// store: { all, get, put, putMany, remove }   drive: js/drive.js   kv: { get, set }
// attachments: { upload(note, folderId) → { 첨부ID: 드라이브파일ID } } (선택)

import { fromMarkdown, toMarkdown, fileName, newId, normalize, titleFromFileName } from './note.js';

const newer = (a, b) => !b || Date.parse(a) > Date.parse(b);
export const SETTINGS_FILE = '_아이디어노트설정.json';

function parseSettings(text) {
  try {
    const j = JSON.parse(text);
    return { categories: Array.isArray(j.categories) ? j.categories.filter((c) => typeof c === 'string' && c.trim()) : [] };
  } catch {
    return { categories: [] };
  }
}

async function pool(items, size, fn) {
  let i = 0;
  const workers = Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length) { const it = items[i++]; await fn(it); }
  });
  await Promise.all(workers);
}

// 드라이브 파일 → 아이디어. base가 있으면 기존 아이디어를 갱신한다.
export function noteFromRemote(text, r, base) {
  const p = fromMarkdown(text, titleFromFileName(r.name));
  const n = normalize({
    ...p,
    id: base ? base.id : p.id || r.appProperties?.noteId || newId(),
    created: p.created || base?.created || r.modifiedTime,
  });
  if (base) {
    // 다른 기기의 앱이 고쳤으면 파일 속 updated가 바뀌어 있고, PC 메모장으로 고쳤으면 그대로다.
    n.updated = p.updated && n.updated !== base.updated ? n.updated : r.modifiedTime;
    n.rev = base.rev || 0;
  } else {
    n.updated = p.updated ? n.updated : r.modifiedTime;
    n.rev = 0;
  }
  n.fileId = r.id;
  n.remoteModified = r.modifiedTime;
  n.dirty = false;
  n.deleted = false;
  return n;
}

export function createSyncEngine({ store, drive, kv, folderName, attachments = null, lock = (fn) => fn() }) {
  async function ensureFolder() {
    const known = await kv.get('folderId');
    if (known) {
      try {
        const m = await drive.getMeta(known, 'id,trashed');
        if (!m.trashed) return { id: known, reset: false };
      } catch (e) {
        if (e.status !== 404) throw e;
      }
    }
    const f = await drive.findOrCreateFolder(folderName);
    await kv.set('folderId', f.id);
    return { id: f.id, reset: !!known && known !== f.id };
  }

  const withIds = (list, ids) => (list || []).map((a) => (ids[a.id] && !a.fileId ? { ...a, fileId: ids[a.id] } : a));

  async function push(n, folderId) {
    let ids = {};
    if (attachments && (n.attachments || []).some((a) => !a.fileId)) {
      ids = await attachments.upload(n, folderId);
      n = { ...n, attachments: withIds(n.attachments, ids) };
    }
    const content = toMarkdown(n);
    const name = fileName(n);
    let res = null;
    if (n.fileId) {
      try { res = await drive.update(n.fileId, name, content); } catch (e) { if (e.status !== 404) throw e; }
    }
    if (!res) res = await drive.create(folderId, name, content, { noteId: n.id });
    const cur = await store.get(n.id);
    if (!cur) return;
    // 올리는 사이에 또 고쳤으면(rev가 바뀜) 다음 동기화에서 다시 올린다.
    const changedMeanwhile = (cur.rev || 0) !== (n.rev || 0);
    await store.put({
      ...cur, fileId: res.id, remoteModified: res.modifiedTime, dirty: changedMeanwhile,
      attachments: withIds(cur.attachments, ids),
    });
  }

  // 설정 파일(추가한 분류) 맞추기 — 바뀐 것이 있으면 true
  async function syncSettings(folderId) {
    const local = (await kv.get('settings')) || null;
    const remote = await drive.findFile(folderId, SETTINGS_FILE);
    let base = local || { categories: [], rev: 0 };
    let pulled = false;
    if (remote && (!local || newer(remote.modifiedTime, local.remoteModified))) {
      const r = parseSettings(await drive.download(remote.id));
      if (local && local.dirty) {
        // 양쪽에서 바뀜: 분류를 합친다(이 기기 순서를 앞에)
        base = { ...local, categories: [...new Set([...local.categories, ...r.categories])] };
      } else {
        await kv.set('settings', { ...(local || {}), categories: r.categories, fileId: remote.id, remoteModified: remote.modifiedTime, dirty: false, rev: local?.rev || 0 });
        return true;
      }
      pulled = true;
    }
    if (!base.dirty && !pulled) return false;
    const content = JSON.stringify({ app: 'idea-note', categories: base.categories }, null, 2) + '\n';
    let res = null;
    if (remote) {
      try { res = await drive.update(remote.id, SETTINGS_FILE, content, 'application/json'); } catch (e) { if (e.status !== 404) throw e; }
    }
    if (!res) res = await drive.create(folderId, SETTINGS_FILE, content, {}, 'application/json');
    const cur = (await kv.get('settings')) || base;
    const changedMeanwhile = (cur.rev || 0) !== (local?.rev || 0);
    await kv.set('settings', {
      ...cur,
      categories: changedMeanwhile ? [...new Set([...cur.categories, ...base.categories])] : base.categories,
      fileId: res.id, remoteModified: res.modifiedTime, dirty: changedMeanwhile,
    });
    return pulled;
  }

  async function flushTrash() {
    const queue = (await kv.get('trashQueue')) || [];
    if (!queue.length) return 0;
    const left = [];
    for (const id of queue) {
      try { await drive.trash(id); } catch (e) { if (e.status !== 404) left.push(id); }
    }
    await kv.set('trashQueue', left);
    return queue.length - left.length;
  }

  async function once() {
    const stats = { pulled: 0, pushed: 0, removed: 0, conflicts: 0, trashed: 0, settings: 0 };
    const folder = await ensureFolder();

    if (folder.reset) {
      const all = await store.all();
      for (const n of all) if (n.fileId) { n.fileId = null; n.remoteModified = null; n.dirty = true; }
      await store.putMany(all);
    }

    const remote = await drive.listFolder(folder.id);
    const remoteById = new Map(remote.map((r) => [r.id, r]));
    let local = await store.all();
    const byFile = new Map(local.filter((n) => n.fileId).map((n) => [n.fileId, n]));

    // 1) 드라이브 → 기기: 새 파일, 바뀐 파일
    const jobs = [];
    for (const r of remote) {
      const n = byFile.get(r.id);
      if (!n) jobs.push({ r, base: null });
      else if (!n.dirty && !n.deleted && newer(r.modifiedTime, n.remoteModified)) jobs.push({ r, base: n });
    }
    await pool(jobs, 4, async ({ r, base }) => {
      const text = await drive.download(r.id);
      if (base) {
        const cur = await store.get(base.id);
        if (!cur || cur.dirty || cur.deleted) return; // 그 사이 기기에서 고침 → 아래 올리기 단계에서 처리
        await store.put(noteFromRemote(text, r, cur));
        stats.pulled++;
        return;
      }
      const n = noteFromRemote(text, r, null);
      const same = await store.get(n.id);
      if (same) {
        if (!same.fileId) {
          // 아직 안 올린 같은 아이디어(백업 가져오기 등) → 이 파일에 이어서 올린다.
          await store.put({ ...same, fileId: r.id, remoteModified: r.modifiedTime, dirty: true });
          return;
        }
        if (same.fileId !== r.id) n.id = newId(); // 파일을 복사해 생긴 같은 ID → 다른 아이디어로
      }
      await store.put(n);
      stats.pulled++;
    });

    // 2) 드라이브에서 지워진 파일
    for (const n of local) {
      if (!n.fileId || remoteById.has(n.fileId)) continue;
      const cur = await store.get(n.id);
      if (!cur || cur.fileId !== n.fileId) continue;
      if (cur.dirty && !cur.deleted) {
        await store.put({ ...cur, fileId: null, remoteModified: null });
      } else {
        await store.remove(cur.id);
        stats.removed++;
      }
    }

    // 3) 기기 → 드라이브: 지운 첨부, 삭제, 새로 쓰기, 고친 것
    stats.trashed = await flushTrash();
    local = await store.all();
    for (const n of local) {
      if (n.deleted) {
        if (n.fileId) {
          try { await drive.trash(n.fileId); } catch (e) { if (e.status !== 404) throw e; }
        }
        await store.remove(n.id);
        stats.removed++;
        continue;
      }
      if (!n.dirty) continue;
      const r = n.fileId ? remoteById.get(n.fileId) : null;
      if (r && newer(r.modifiedTime, n.remoteModified)) {
        // 양쪽에서 고침: 내 쪽은 사본으로 남기고, 원본은 드라이브 내용으로
        const copy = normalize({
          ...n, id: newId(), title: `${n.title || '제목 없음'} (충돌 사본)`, attachments: n.attachments,
          fileId: null, remoteModified: null, dirty: true, deleted: false, rev: 1,
        });
        await store.put(copy);
        await push(copy, folder.id);
        const text = await drive.download(r.id);
        await store.put(noteFromRemote(text, r, n));
        stats.conflicts++;
        continue;
      }
      await push(n, folder.id);
      stats.pushed++;
    }
    stats.settings = (await syncSettings(folder.id)) ? 1 : 0;
    return stats;
  }

  // 같은 화면 안에서 겹쳐 부르면 한 번 더 돌도록 모아 준다.
  let running = null;
  let again = false;
  function run() {
    if (running) { again = true; return running; }
    running = (async () => {
      const total = { pulled: 0, pushed: 0, removed: 0, conflicts: 0, trashed: 0, settings: 0 };
      try {
        do {
          again = false;
          const s = await lock(once);
          for (const k of Object.keys(total)) total[k] += s[k];
        } while (again);
        return total;
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return { run };
}
