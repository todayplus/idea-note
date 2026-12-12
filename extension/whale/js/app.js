// 아이디어노트 화면 — 웹(GitHub Pages)과 확장앱(app.html·panel.html)이 함께 쓴다.

import { CATEGORIES, STATUSES, APP_VERSION, GOOGLE_CLIENT_ID } from './config.js';
import { isExt, kv, bus } from './env.js';
import { db } from './db.js';
import { createNote, normalize, normalizeTags, nowIso, newId, fromMarkdown, toMarkdown, fileName, snippet, storable, titleFromFileName } from './note.js';
import { renderMarkdown } from './markdown.js';
import { syncNow, onSyncStatus, driveAccount, folderId } from './syncer.js';
import { getClientId, signOut, wasConnected, hasFreshToken, redirectUri, preloadAuth } from './auth.js';
import { renderDashboard } from './dashboard.js';
import { esc, relTime, fmtDateTime, toast, download, setupTooltips, ymd } from './ui.js';
import { makeZip } from './zip.js';

const $ = (s) => document.querySelector(s);
const el = {
  views: { dashboard: $('#view-dashboard'), notes: $('#view-notes') },
  tabs: document.querySelectorAll('.tabs a'),
  pill: $('#syncPill'),
  q: $('#q'), chips: $('#catChips'), fStatus: $('#fStatus'), fTag: $('#fTag'), fSort: $('#fSort'),
  count: $('#listCount'), list: $('#list'),
  empty: $('#editorEmpty'), form: $('#editorForm'),
  title: $('#eTitle'), body: $('#eBody'), tags: $('#eTags'), source: $('#eSource'),
  cat: $('#eCategory'), status: $('#eStatus'), pin: $('#pinBtn'), del: $('#delBtn'), back: $('#backBtn'),
  saveState: $('#saveState'), preview: $('#ePreview'), modeBtns: document.querySelectorAll('.ed-tabs [data-mode]'),
  sourceLink: $('#sourceLink'), foot: $('#edFoot'),
  settings: $('#settings'),
};

const state = {
  notes: [],
  view: 'dashboard',
  openId: null,
  f: { q: '', cat: '', status: '', tag: '', sort: 'updated' },
  preview: false,
  pending: false, // 입력 중(아직 저장 전)
  sync: { state: 'idle' },
  connectedBefore: false,
  lastSyncTry: 0,
};
let saveTimer = null;
let syncTimer = null;

// ---------- 데이터 ----------
const current = () => state.notes.find((n) => n.id === state.openId) || null;
const saved = () => state.notes.filter((n) => !n._new);

async function loadNotes() {
  const all = (await db.all()).filter((n) => !n.deleted).map((n) => ({ ...normalize(n), fileId: n.fileId || null }));
  const draft = state.notes.find((n) => n._new && !all.some((a) => a.id === n.id));
  state.notes = draft ? [draft, ...all] : all;
}

function replace(next) {
  const i = state.notes.findIndex((n) => n.id === next.id);
  if (i >= 0) state.notes[i] = next;
  else state.notes.unshift(next);
}

function allCategories(extra) {
  const set = new Set(CATEGORIES);
  for (const n of state.notes) set.add(n.category);
  if (extra) set.add(extra);
  return [...set];
}

function countTags() {
  const m = new Map();
  for (const n of saved()) for (const t of n.tags) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

// ---------- 목록 ----------
function filtered() {
  const { q, cat, status, tag, sort } = state.f;
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const arr = state.notes.filter((n) =>
    (!cat || n.category === cat) &&
    (!status || n.status === status) &&
    (!tag || n.tags.includes(tag)) &&
    (!words.length || words.every((w) => `${n.title}\n${n.body}\n${n.tags.join(' ')}\n${n.category}`.toLowerCase().includes(w))));
  const by = {
    updated: (a, b) => b.updated.localeCompare(a.updated),
    created: (a, b) => b.created.localeCompare(a.created),
    title: (a, b) => (a.title || '').localeCompare(b.title || '', 'ko'),
  }[sort] || ((a, b) => b.updated.localeCompare(a.updated));
  return arr.sort((a, b) => (b._new ? 1 : 0) - (a._new ? 1 : 0) || (b.pinned - a.pinned) || by(a, b));
}

function renderFilters() {
  const cats = allCategories();
  if (state.f.cat && !cats.includes(state.f.cat)) state.f.cat = '';
  el.chips.innerHTML = ['', ...cats].map((c) => `
    <button type="button" class="chip${state.f.cat === c ? ' on' : ''}" data-cat-filter="${esc(c)}" aria-pressed="${state.f.cat === c}">
      ${c ? `<span class="cat" data-cat="${esc(c)}"><i></i>${esc(c)}</span>` : '전체'}
    </button>`).join('');
  el.fStatus.innerHTML = '<option value="">모든 상태</option>' +
    STATUSES.map((s) => `<option value="${s}"${state.f.status === s ? ' selected' : ''}>${s}</option>`).join('');
  const tags = countTags();
  if (state.f.tag && !tags.has(state.f.tag)) state.f.tag = '';
  el.fTag.innerHTML = '<option value="">모든 태그</option>' +
    [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([t, c]) => `<option value="${esc(t)}"${state.f.tag === t ? ' selected' : ''}>#${esc(t)} (${c})</option>`).join('');
  el.fSort.value = state.f.sort;
  if (el.q.value !== state.f.q) el.q.value = state.f.q;
}

function renderList() {
  const arr = filtered();
  const total = saved().length;
  const shown = arr.filter((n) => !n._new).length;
  el.count.textContent = shown === total ? `${total}개` : `${shown}개 / 전체 ${total}개`;
  if (!arr.length) {
    el.list.innerHTML = `<li class="list-empty">${total ? '조건에 맞는 아이디어가 없어요.' : '아직 아이디어가 없어요.<br>＋ 새 아이디어로 시작해 보세요.'}</li>`;
    return;
  }
  const showDirty = state.connectedBefore;
  el.list.innerHTML = arr.map((n) => `
    <li><button type="button" class="item${n.id === state.openId ? ' on' : ''}" data-id="${esc(n.id)}">
      <span class="it-top">
        ${n.pinned ? '<span class="pin" title="고정">★</span>' : ''}
        <span class="it-title">${esc(n.title || (n._new ? '새 아이디어' : '제목 없음'))}</span>
        ${showDirty && n.dirty && !n._new ? '<span class="dirty" title="아직 드라이브에 안 올라감"></span>' : ''}
      </span>
      <span class="it-snip">${esc(snippet(n.body, 90)) || '&nbsp;'}</span>
      <span class="it-meta">
        <span class="cat" data-cat="${esc(n.category)}"><i></i>${esc(n.category)}</span>
        <span class="st" data-st="${esc(n.status)}">${esc(n.status)}</span>
        ${n.tags.slice(0, 3).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}
        <span class="when">${n._new ? '' : relTime(n.updated)}</span>
      </span>
    </button></li>`).join('');
}

// ---------- 편집기 ----------
function setVal(input, v) {
  if (input.value === v) return;
  if (document.activeElement === input && 'selectionStart' in input) {
    const a = input.selectionStart;
    const b = input.selectionEnd;
    input.value = v;
    try { input.setSelectionRange(Math.min(a, v.length), Math.min(b, v.length)); } catch { /* 일부 입력 형식은 커서 없음 */ }
  } else {
    input.value = v;
  }
}

function setPin(on) {
  el.pin.setAttribute('aria-pressed', String(on));
  el.pin.textContent = on ? '★' : '☆';
  el.pin.title = on ? '고정 해제' : '맨 위에 고정';
}

function updateSourceLink() {
  const v = el.source.value.trim();
  const ok = /^https?:\/\/\S+$/i.test(v);
  el.sourceLink.hidden = !ok;
  if (ok) el.sourceLink.href = v;
}

function setMode(preview) {
  state.preview = preview;
  el.modeBtns.forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'preview') === preview));
  el.body.hidden = preview;
  el.preview.hidden = !preview;
  if (preview) el.preview.innerHTML = renderMarkdown(el.body.value) || '<p class="muted">내용이 없습니다.</p>';
}

function renderFoot(n) {
  if (n._new) { el.foot.textContent = ''; return; }
  const parts = [`작성 ${fmtDateTime(n.created)}`, `수정 ${fmtDateTime(n.updated)}`];
  if (state.connectedBefore) parts.push(n.fileId ? `파일 ${fileName(n)}` : '드라이브에 아직 없음');
  el.foot.textContent = parts.join(' · ');
}

function setSaveState(n = current()) {
  if (!n) return;
  let t = '';
  if (state.pending) t = '입력 중…';
  else if (n._new) t = '';
  else if (!state.connectedBefore) t = '기기에 저장됨';
  else if (!n.dirty) t = '드라이브에 저장됨';
  else if (state.sync.state === 'syncing') t = '올리는 중…';
  else t = '기기에 저장됨 · 올릴 예정';
  el.saveState.textContent = t;
}

function fillEditor(n) {
  setVal(el.title, n.title);
  setVal(el.body, n.body);
  if (document.activeElement !== el.tags) setVal(el.tags, n.tags.join(', '));
  setVal(el.source, n.source);
  el.cat.innerHTML = allCategories(n.category).map((c) => `<option value="${esc(c)}"${c === n.category ? ' selected' : ''}>${esc(c)}</option>`).join('');
  el.status.innerHTML = STATUSES.map((s) => `<option value="${s}"${s === n.status ? ' selected' : ''}>${s}</option>`).join('');
  el.status.dataset.st = n.status;
  setPin(n.pinned);
  updateSourceLink();
  setMode(state.preview);
  renderFoot(n);
  setSaveState(n);
}

function renderEditor() {
  const n = current();
  el.form.hidden = !n;
  el.empty.hidden = !!n;
  if (n) fillEditor(n);
}

async function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const n = current();
  const wasPending = state.pending;
  state.pending = false;
  if (!n || el.form.hidden) return;
  const next = {
    ...n,
    title: el.title.value,
    body: el.body.value,
    tags: normalizeTags(el.tags.value),
    source: el.source.value.trim(),
    category: el.cat.value || n.category,
    status: el.status.value || n.status,
    pinned: el.pin.getAttribute('aria-pressed') === 'true',
  };
  const same = ['title', 'body', 'source', 'category', 'status', 'pinned'].every((k) => next[k] === n[k]) &&
    next.tags.join('\u0001') === n.tags.join('\u0001');
  if (same) { if (wasPending) setSaveState(n); return; }
  if (n._new && !next.title.trim() && !next.body.trim()) { replace(next); setSaveState(next); return; }
  delete next._new;
  next.updated = nowIso();
  next.dirty = true;
  next.rev = (n.rev || 0) + 1;
  await db.put(storable(next));
  replace(next);
  kv.set('lastCategory', next.category);
  renderFilters();
  renderList();
  renderFoot(next);
  setSaveState(next);
  scheduleSync();
}

function onInput(e) {
  state.pending = true;
  setSaveState();
  if (e.target === el.source) updateSourceLink();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 700);
}

async function openNote(id) {
  if (state.openId !== id) await saveNow();
  state.notes = state.notes.filter((n) => !n._new || n.id === id);
  state.openId = state.notes.some((n) => n.id === id) ? id : null;
  renderEditor();
  renderList();
}

async function newNote(fields = {}, { persist = false } = {}) {
  await saveNow();
  const category = fields.category || state.f.cat || (await kv.get('lastCategory')) || '기타';
  const n = createNote({ ...fields, category });
  if (persist) await db.put(storable(n));
  else n._new = true;
  state.notes = [n, ...state.notes.filter((x) => !x._new)];
  go(`#/note/${encodeURIComponent(n.id)}`);
  if (persist) scheduleSync();
  setTimeout(() => (fields.title ? el.body : el.title).focus(), 50);
}

async function deleteCurrent() {
  const n = current();
  if (!n) return;
  if (!n._new) {
    const msg = `'${n.title || '제목 없음'}'을(를) 삭제할까요?` +
      (n.fileId ? '\n드라이브의 파일은 드라이브 휴지통으로 옮겨집니다(30일 안에 복구 가능).' : '');
    if (!confirm(msg)) return;
  }
  clearTimeout(saveTimer);
  state.pending = false;
  if (!n._new) {
    if (n.fileId) { await db.put(storable({ ...n, deleted: true, dirty: true })); scheduleSync(300); }
    else await db.remove(n.id);
  }
  state.notes = state.notes.filter((x) => x.id !== n.id);
  state.openId = null;
  go('#/notes');
  renderFilters();
  renderList();
  renderEditor();
  if (!n._new) toast('삭제했습니다.');
}

// ---------- 대시보드 ----------
function renderDash() {
  renderDashboard(el.views.dashboard, saved(), {
    onOpen: (id) => go(`#/note/${encodeURIComponent(id)}`),
    onNew: () => newNote(),
    onSettings: openSettings,
    onFilter: (f) => {
      state.f = { ...state.f, q: '', cat: '', status: '', tag: '', ...f };
      renderFilters();
      go('#/notes');
    },
    onSetStatus: async (id, status) => {
      const n = state.notes.find((x) => x.id === id);
      if (!n || n.status === status) return;
      const next = { ...n, status, updated: nowIso(), dirty: true, rev: (n.rev || 0) + 1 };
      await db.put(storable(next));
      replace(next);
      renderDash();
      if (state.openId === id) fillEditor(next);
      scheduleSync();
      toast(`'${n.title || '제목 없음'}' → ${status}`);
    },
  });
}

// ---------- 화면 이동 ----------
function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function showView(v) {
  state.view = v;
  for (const [k, sec] of Object.entries(el.views)) sec.hidden = k !== v;
  el.tabs.forEach((a) => {
    const on = a.dataset.view === v;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
}

async function route() {
  let h = location.hash || '';
  try { h = decodeURIComponent(h); } catch { /* 그대로 */ }
  if (h === '#/new') { await newNote(); return; }
  if (h === '#/settings') { history.replaceState(null, '', '#/dashboard'); showView('dashboard'); renderDash(); openSettings(); return; }
  const m = h.match(/^#\/note\/(.+)$/);
  if (m) {
    showView('notes');
    document.body.classList.add('editing');
    await openNote(m[1]);
    if (!state.openId) go('#/notes');
    return;
  }
  await saveNow();
  document.body.classList.remove('editing');
  const hadDraft = state.notes.some((n) => n._new);
  state.notes = state.notes.filter((n) => !n._new);
  if (hadDraft && !current()) { state.openId = null; renderEditor(); }
  if (h.startsWith('#/notes')) {
    showView('notes');
    renderList();
  } else {
    showView('dashboard');
    renderDash();
  }
}

// ---------- 동기화 ----------
function scheduleSync(delay = 2500) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(() => runSync(false), delay);
}

async function runSync(interactive = false) {
  clearTimeout(syncTimer);
  state.lastSyncTry = Date.now();
  await saveNow();
  const r = await syncNow({ interactive });
  if (r.state === 'ok') {
    state.connectedBefore = true;
    await loadNotes();
    refreshAfterSync();
  } else if (interactive && r.message && (r.state === 'auth' || r.state === 'error')) {
    toast(r.message, 5000);
  }
  return r;
}

function refreshAfterSync() {
  const n = current();
  if (state.openId && !n) {
    state.openId = null;
    renderEditor();
    if (location.hash.startsWith('#/note/')) go('#/notes');
  } else if (n) {
    if (state.pending) { renderFoot(n); setSaveState(n); } else fillEditor(n);
  }
  renderFilters();
  renderList();
  if (state.view === 'dashboard') renderDash();
  renderPill();
}

function renderPill() {
  const s = state.sync;
  const dirty = saved().filter((n) => n.dirty).length;
  const map = {
    syncing: ['busy', '동기화 중…', '구글 드라이브와 맞추는 중입니다.'],
    ok: ['ok', dirty ? `올릴 것 ${dirty}개` : '동기화됨', `마지막 동기화 ${fmtDateTime(s.at)} · 누르면 지금 동기화`],
    offline: ['warn', '오프라인', '인터넷이 연결되면 자동으로 올립니다. 아이디어는 기기에 저장되어 있습니다.'],
    auth: ['warn', state.connectedBefore ? '다시 연결' : '드라이브 연결',
      state.connectedBefore ? '구글 로그인이 만료되었습니다. 누르면 다시 연결합니다(웹은 1시간마다 한 번).' : '누르면 구글 드라이브에 연결합니다.'],
    'no-client': ['warn', '드라이브 설정', 'OAuth 클라이언트 ID를 먼저 설정해 주세요.'],
    error: ['err', '동기화 오류', s.message || '잠시 뒤 다시 시도합니다. 누르면 지금 다시 시도'],
    idle: ['idle', state.connectedBefore ? '연결 확인 중…' : '드라이브 연결', ''],
  };
  const [cls, text, title] = map[s.state] || map.idle;
  el.pill.className = `pill ${cls}`;
  el.pill.querySelector('span').textContent = text;
  el.pill.title = title;
  setSaveState();
}

// ---------- 설정 ----------
async function openSettings() {
  await renderSettings();
  if (!el.settings.open) el.settings.showModal();
}

async function renderSettings() {
  const cid = await getClientId();
  const own = (await kv.get('clientId')) || '';
  const input = $('#sClientId');
  if (document.activeElement !== input) input.value = own;
  input.placeholder = GOOGLE_CLIENT_ID ? `${GOOGLE_CLIENT_ID} (config.js 값 사용 중)` : 'xxxxxxxx.apps.googleusercontent.com';

  const connected = await wasConnected();
  const last = await kv.get('syncState');
  const sd = $('#sDrive');
  const lastTxt = last?.at && last.state === 'ok' ? ` · 마지막 동기화 ${fmtDateTime(last.at)}` : '';
  if (!cid) sd.textContent = 'OAuth 클라이언트 ID가 아직 없습니다. 아래 "구글 로그인 설정"을 먼저 해 주세요.';
  else if (!connected) sd.textContent = '연결 안 됨 — 아이디어는 이 기기에만 저장되어 있습니다.';
  else sd.textContent = `연결됨${lastTxt}`;
  if (connected && (await hasFreshToken())) {
    driveAccount().then((u) => { if (u?.emailAddress) sd.textContent = `${u.emailAddress} 계정에 연결됨${lastTxt}`; });
  }
  $('#sConnect').textContent = connected ? '다시 연결' : '드라이브 연결';
  $('#sConnect').disabled = !cid;
  $('#sSync').hidden = !connected;
  $('#sDisconnect').hidden = !connected;
  const fid = await folderId();
  const fa = $('#sFolder');
  fa.hidden = !fid || !connected;
  if (fid) fa.href = `https://drive.google.com/drive/folders/${encodeURIComponent(fid)}`;

  const value = isExt ? redirectUri() : location.origin;
  $('#sOAuthHint').innerHTML = (isExt
    ? `이 확장앱의 <b>승인된 리디렉션 URI</b>: <code>${esc(value)}</code>`
    : `이 웹앱의 <b>승인된 JavaScript 원본</b>: <code>${esc(value)}</code>`) +
    ` <button type="button" class="link" id="sCopy" data-copy="${esc(value)}">복사</button>` +
    '<br>구글 클라우드 콘솔의 OAuth 클라이언트(웹 애플리케이션)에 이 값을 등록해야 로그인됩니다. 자세한 순서는 저장소 README에 있습니다.';

  const theme = (await kv.get('theme')) || 'system';
  document.querySelectorAll('#sTheme [data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === theme));
  $('#sVersion').textContent = `아이디어노트 ${APP_VERSION} · ${isExt ? '확장앱' : '웹앱'} · 이 기기에 ${saved().length}개`;
}

function applyTheme(t) {
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
  else document.documentElement.removeAttribute('data-theme');
}

// ---------- 백업 ----------
function exportJson() {
  const notes = saved().map((n) => ({
    id: n.id, title: n.title, body: n.body, category: n.category, status: n.status, tags: n.tags,
    pinned: n.pinned, source: n.source, created: n.created, updated: n.updated,
  }));
  const data = { app: 'idea-note', version: APP_VERSION, exported: nowIso(), count: notes.length, notes };
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `아이디어노트_백업_${ymd()}.json`);
}

function exportZip() {
  const files = saved().map((n) => ({ name: fileName(n), data: toMarkdown(n) }));
  if (!files.length) return toast('내보낼 아이디어가 없습니다.');
  download(makeZip(files), `아이디어노트_${ymd()}.zip`);
}

async function importFiles(files) {
  let added = 0;
  let updated = 0;
  let skipped = 0;
  let failed = 0;
  for (const f of files) {
    let items = [];
    try {
      const text = await f.text();
      const t = text.trim();
      if (/\.json$/i.test(f.name) || t.startsWith('{') || t.startsWith('[')) {
        const j = JSON.parse(text);
        items = Array.isArray(j) ? j : Array.isArray(j.notes) ? j.notes : [];
      } else {
        items = [fromMarkdown(text, titleFromFileName(f.name))];
      }
    } catch {
      failed++;
      continue;
    }
    for (const it of items) {
      if (!it || typeof it !== 'object') { failed++; continue; }
      const n = normalize({ ...it });
      if (!n.id || typeof n.id !== 'string') n.id = newId();
      const ex = await db.get(n.id);
      if (ex && !ex.deleted) {
        if (Date.parse(n.updated) > Date.parse(ex.updated)) {
          const { id, title, body, category, status, tags, pinned, source, created } = n;
          await db.put({ ...ex, id, title, body, category, status, tags, pinned, source, created, updated: n.updated, dirty: true, rev: (ex.rev || 0) + 1 });
          updated++;
        } else skipped++;
      } else {
        await db.put(storable({ ...n, fileId: null, remoteModified: null, dirty: true, deleted: false, rev: 1 }));
        added++;
      }
    }
  }
  await loadNotes();
  refreshAfterSync();
  scheduleSync(500);
  toast(`가져오기: 새로 ${added}개 · 갱신 ${updated}개 · 건너뜀 ${skipped}개${failed ? ` · 읽지 못함 ${failed}개` : ''}`, 5000);
}

// ---------- 공유·확장앱에서 넘어온 내용 ----------
function decodeB64url(s) {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0)));
}

async function handleCapture() {
  let data = null;
  if (location.hash.startsWith('#capture=')) {
    try { data = JSON.parse(decodeB64url(location.hash.slice(9))); } catch { /* 무시 */ }
  }
  const sp = new URLSearchParams(location.search);
  if (!data && (sp.has('title') || sp.has('text') || sp.has('url'))) {
    data = { title: sp.get('title') || '', text: sp.get('text') || '', url: sp.get('url') || '' };
  }
  if (!data) return false;
  history.replaceState(null, '', location.pathname);
  let text = String(data.text || data.body || '').trim();
  let url = String(data.url || data.source || '').trim();
  if (!url && /^https?:\/\/\S+$/.test(text)) { url = text; text = ''; }
  const title = String(data.title || text.split('\n')[0] || url || '').trim().slice(0, 80);
  const body = [text && text !== title ? text : '', url ? `출처: ${url}` : ''].filter(Boolean).join('\n\n');
  await newNote({ title, body, source: url, category: data.category }, { persist: true });
  toast('받은 내용을 새 아이디어로 저장했습니다.');
  return true;
}

// ---------- 이벤트 ----------
function bindEvents() {
  window.addEventListener('hashchange', route);
  $('#newBtn').addEventListener('click', () => newNote());
  $('#settingsBtn').addEventListener('click', openSettings);
  el.pill.addEventListener('click', () => {
    if (state.sync.state === 'no-client') openSettings();
    else runSync(true);
  });
  el.empty.addEventListener('click', (e) => { if (e.target.closest('[data-act="new"]')) newNote(); });

  // 목록·필터
  el.list.addEventListener('click', (e) => {
    const b = e.target.closest('[data-id]');
    if (b) go(`#/note/${encodeURIComponent(b.dataset.id)}`);
  });
  el.chips.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat-filter]');
    if (!b) return;
    state.f.cat = b.dataset.catFilter;
    renderFilters();
    renderList();
  });
  let qTimer = null;
  el.q.addEventListener('input', () => {
    clearTimeout(qTimer);
    qTimer = setTimeout(() => { state.f.q = el.q.value; renderList(); }, 120);
  });
  el.fStatus.addEventListener('change', () => { state.f.status = el.fStatus.value; renderList(); });
  el.fTag.addEventListener('change', () => { state.f.tag = el.fTag.value; renderList(); });
  el.fSort.addEventListener('change', () => { state.f.sort = el.fSort.value; kv.set('sort', state.f.sort); renderList(); });

  // 편집기
  for (const input of [el.title, el.body, el.tags, el.source]) input.addEventListener('input', onInput);
  el.tags.addEventListener('blur', async () => {
    await saveNow();
    const n = current();
    if (n) setVal(el.tags, n.tags.join(', '));
  });
  el.cat.addEventListener('change', saveNow);
  el.status.addEventListener('change', () => { el.status.dataset.st = el.status.value; saveNow(); });
  el.pin.addEventListener('click', () => { setPin(el.pin.getAttribute('aria-pressed') !== 'true'); saveNow(); });
  el.title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); el.body.focus(); }
  });
  el.del.addEventListener('click', deleteCurrent);
  el.back.addEventListener('click', () => go('#/notes'));
  el.modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode === 'preview')));
  el.form.addEventListener('submit', (e) => e.preventDefault());

  // 설정
  el.settings.addEventListener('click', (e) => { if (e.target === el.settings) el.settings.close(); });
  $('#sConnect').addEventListener('click', async () => { await runSync(true); renderSettings(); });
  $('#sSync').addEventListener('click', async () => {
    const r = await runSync(true);
    if (r.state === 'ok') toast('동기화했습니다.');
    renderSettings();
  });
  $('#sDisconnect').addEventListener('click', async () => {
    if (!confirm('구글 드라이브 연결을 해제할까요?\n이 기기에 저장된 아이디어와 드라이브의 파일은 그대로 남습니다.')) return;
    await signOut();
    state.connectedBefore = false;
    state.sync = { state: 'auth' };
    renderPill();
    renderList();
    renderSettings();
    toast('연결을 해제했습니다.');
  });
  $('#sSaveClient').addEventListener('click', async () => {
    const v = $('#sClientId').value.trim();
    if (v && !/\.apps\.googleusercontent\.com$/.test(v)) { toast('클라이언트 ID는 ….apps.googleusercontent.com 으로 끝납니다.'); return; }
    if (v) await kv.set('clientId', v); else await kv.remove('clientId');
    preloadAuth();
    if (state.sync.state === 'no-client' && (await getClientId())) { state.sync = { state: 'auth' }; renderPill(); }
    toast(v ? '클라이언트 ID를 저장했습니다.' : 'config.js의 기본값을 씁니다.');
    renderSettings();
  });
  $('#sOAuthHint').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-copy]');
    if (!b) return;
    try { await navigator.clipboard.writeText(b.dataset.copy); toast('복사했습니다.'); } catch { toast('복사하지 못했습니다. 직접 선택해 복사해 주세요.'); }
  });
  $('#sExportJson').addEventListener('click', exportJson);
  $('#sExportZip').addEventListener('click', exportZip);
  $('#sImport').addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) await importFiles(files);
    renderSettings();
  });
  $('#sTheme').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-theme]');
    if (!b) return;
    await kv.set('theme', b.dataset.theme);
    applyTheme(b.dataset.theme);
    renderSettings();
  });

  // 단축키(한글 입력 상태에서도 되도록 e.code 사용)
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && e.code === 'KeyK') { e.preventDefault(); go('#/notes'); setTimeout(() => el.q.focus(), 0); }
    else if (e.altKey && !mod && e.code === 'KeyN') { e.preventDefault(); newNote(); }
    else if (mod && e.code === 'KeyS') { e.preventDefault(); saveNow(); }
    else if (e.key === 'Escape' && document.body.classList.contains('editing') && !el.settings.open &&
      matchMedia('(max-width: 760px)').matches) go('#/notes');
  });

  // 다른 탭·확장앱 백그라운드에서 바뀐 것 반영
  bus.on(async (msg) => {
    if (msg?.type === 'changed') { await loadNotes(); refreshAfterSync(); }
    else if (msg?.type === 'status' && msg.status) {
      state.sync = msg.status;
      if (msg.status.state === 'ok') state.connectedBefore = true;
      renderPill();
    }
  });
  onSyncStatus((s) => { state.sync = s; renderPill(); });

  const maybeSync = () => { if (Date.now() - state.lastSyncTry > 60_000) runSync(false); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') maybeSync();
    else saveNow();
  });
  window.addEventListener('online', () => runSync(false));
  window.addEventListener('pagehide', () => { saveNow(); });
  setInterval(() => { if (document.visibilityState === 'visible') runSync(false); }, 5 * 60_000);
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost') return;
  navigator.serviceWorker.register('sw.js').catch(() => { /* 오프라인 캐시 없이도 동작 */ });
}

async function init() {
  applyTheme((await kv.get('theme')) || 'system');
  if (isExt) document.documentElement.classList.add('ext');
  setupTooltips();
  state.connectedBefore = await wasConnected();
  state.f.sort = (await kv.get('sort')) || 'updated';
  await loadNotes();
  renderFilters();
  bindEvents();
  if (!isExt) { preloadAuth(); registerServiceWorker(); }
  const captured = await handleCapture();
  if (!captured) await route();
  if (state.connectedBefore) {
    runSync(false);
  } else {
    state.sync = { state: (await getClientId()) ? 'auth' : 'no-client' };
    renderPill();
  }
}

init();
