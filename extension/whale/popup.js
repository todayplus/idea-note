// 확장앱 팝업: 빠른 메모 — 기기(확장앱 저장소)에 바로 저장하고, 백그라운드가 드라이브로 올린다.

import { customCategories, mergeCategories, addCategory } from './js/categories.js';
import { kv, bus } from './js/env.js';
import { db } from './js/db.js';
import { createNote, normalizeTags, storable } from './js/note.js';
import { relTime } from './js/ui.js';
import { getClientId } from './js/auth.js';
import { dueNotes } from './js/review.js';

const $ = (s) => document.querySelector(s);
let tab = null;
let draftTimer = null;

const linkText = (s) => String(s || '').replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
const linkUrl = (u) => String(u || '').replace(/\(/g, '%28').replace(/\)/g, '%29');

function msg(text, kind = '') {
  const m = $('#msg');
  m.textContent = text;
  m.className = `msg ${kind}`;
}

const CONN = {
  ok: ['ok', '드라이브 연결됨'],
  syncing: ['busy', '동기화 중…'],
  auth: ['warn', '드라이브 연결'],
  'no-client': ['warn', '설정 필요'],
  offline: ['warn', '오프라인'],
  error: ['err', '동기화 오류'],
};

async function renderConn(status) {
  const connected = await kv.get('connected');
  let key = status?.state || (connected ? 'ok' : 'auth');
  if (!connected && key !== 'no-client' && key !== 'syncing') key = 'auth';
  const [cls, text] = CONN[key] || CONN.auth;
  const b = $('#conn');
  b.className = `conn ${cls}`;
  b.querySelector('span').textContent = text;
  b.dataset.state = key;
  b.title = key === 'ok'
    ? `마지막 동기화 ${status?.at ? relTime(status.at) : '-'} · 누르면 지금 동기화`
    : key === 'no-client' ? 'OAuth 클라이언트 ID를 설정해야 합니다(전체 화면 → 설정)'
      : key === 'error' ? status?.message || '' : '누르면 구글 드라이브에 연결합니다';
}

async function renderRecent() {
  const all = (await db.all()).filter((n) => !n.deleted);
  const due = dueNotes(all);
  const row = $('#dueRow');
  row.hidden = !due.length;
  row.textContent = `🔔 오늘 다시 볼 아이디어 ${due.length}개 — 보기`;
  const list = all.sort((a, b) => b.updated.localeCompare(a.updated)).slice(0, 5);
  const ul = $('#recent');
  ul.replaceChildren();
  if (!list.length) {
    const li = document.createElement('li');
    li.className = 'none';
    li.textContent = '아직 없습니다.';
    ul.append(li);
    return;
  }
  for (const n of list) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    const t = document.createElement('span');
    t.className = 't';
    t.textContent = n.title || '제목 없음';
    const w = document.createElement('span');
    w.className = 'w';
    w.textContent = relTime(n.updated);
    b.append(t, w);
    b.addEventListener('click', () => openApp(`#/note/${encodeURIComponent(n.id)}`));
    li.append(b);
    ul.append(li);
  }
}

function openApp(hash = '') {
  chrome.tabs.create({ url: chrome.runtime.getURL('app.html') + hash });
  window.close();
}

function saveDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => {
    const sel = $('#category');
    const d = { title: $('#title').value, body: $('#body').value, tags: $('#tags').value, category: sel.value === NEW_CAT ? sel.dataset.prev : sel.value };
    if (d.title || d.body || d.tags) kv.set('popupDraft', d); else kv.remove('popupDraft');
  }, 250);
}

// ---------- 분류 ----------
const NEW_CAT = '__new__';

async function fillCategories(selected) {
  const sel = $('#category');
  const list = mergeCategories(await customCategories(), [selected]);
  sel.replaceChildren();
  for (const c of list) {
    const o = document.createElement('option');
    o.value = c;
    o.textContent = c;
    o.selected = c === selected;
    sel.append(o);
  }
  const add = document.createElement('option');
  add.value = NEW_CAT;
  add.textContent = '＋ 새 분류 추가…';
  sel.append(add);
  sel.dataset.prev = selected;
}

function showCatAdder(show) {
  $('#catAdd').hidden = !show;
  $('#category').hidden = show;
  if (show) { $('#catAddInput').value = ''; $('#catAddInput').focus(); }
}

async function confirmCatAdder() {
  const name = await addCategory($('#catAddInput').value);
  showCatAdder(false);
  const sel = $('#category');
  if (!name) { sel.value = sel.dataset.prev || '기타'; return; }
  await fillCategories(name);
  await kv.set('lastCategory', name);
  saveDraft();
  msg(`'${name}' 분류를 추가했습니다.`, 'ok');
  chrome.runtime.sendMessage({ type: 'sync' }).then(renderConn).catch(() => {});
}

async function save(e) {
  e.preventDefault();
  const raw = $('#body').value.replace(/\s+$/, '');
  let title = $('#title').value.trim();
  let body = raw.trim() ? raw : '';
  if (!title && !body) { msg('내용을 적어 주세요.', 'err'); $('#body').focus(); return; }
  if (!title) {
    const lines = body.replace(/^\s+/, '').split('\n');
    title = lines[0].trim().slice(0, 80);
    body = lines.slice(1).join('\n').replace(/^\n+/, '');
  }
  const attach = !$('#attachRow').hidden && $('#attach').checked && tab?.url;
  if (attach) body = [body, `출처: [${linkText(tab.title || tab.url)}](${linkUrl(tab.url)})`].filter(Boolean).join('\n\n');
  const n = createNote({
    title, body,
    category: $('#category').value === NEW_CAT ? ($('#category').dataset.prev || '기타') : $('#category').value,
    tags: normalizeTags($('#tags').value),
    source: attach ? tab.url : '',
  });
  await db.put(storable(n));
  await kv.set('lastCategory', n.category);
  await kv.remove('popupDraft');
  bus.post({ type: 'changed' });
  $('#title').value = '';
  $('#body').value = '';
  $('#tags').value = '';
  msg('저장했습니다 ✓', 'ok');
  renderRecent();
  $('#body').focus();
  chrome.runtime.sendMessage({ type: 'sync' }).then(renderConn).catch(() => {});
}

async function init() {
  const d = await kv.get('popupDraft');
  await fillCategories((d && d.category) || (await kv.get('lastCategory')) || '기타');
  if (d) {
    $('#title').value = d.title || '';
    $('#body').value = d.body || '';
    $('#tags').value = d.tags || '';
  }
  try { [tab] = await chrome.tabs.query({ active: true, currentWindow: true }); } catch { tab = null; }
  if (tab && /^https?:/i.test(tab.url || '')) {
    $('#attachRow').hidden = false;
    $('#pageTitle').textContent = tab.title || tab.url;
    $('#pageTitle').title = tab.url;
  }
  if (chrome.sidePanel?.open && tab) $('#panel').hidden = false;

  $('#f').addEventListener('submit', save);
  $('#f').addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); $('#f').requestSubmit(); }
  });
  $('#title').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $('#body').focus(); }
  });
  for (const id of ['title', 'body', 'tags']) $('#' + id).addEventListener('input', saveDraft);
  $('#category').addEventListener('change', (e) => {
    if (e.target.value === NEW_CAT) { showCatAdder(true); return; }
    e.target.dataset.prev = e.target.value;
    saveDraft();
  });
  $('#catAddOk').addEventListener('click', confirmCatAdder);
  $('#catAddCancel').addEventListener('click', () => { showCatAdder(false); $('#category').value = $('#category').dataset.prev || '기타'; });
  $('#catAddInput').addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); confirmCatAdder(); }
    else if (e.key === 'Escape') { e.preventDefault(); $('#catAddCancel').click(); }
  });
  $('#open').addEventListener('click', () => openApp());
  $('#dueRow').addEventListener('click', () => openApp('#/review'));
  $('#panel').addEventListener('click', () => {
    // 사용자 클릭 안에서 바로 열어야 한다(중간에 await 금지).
    chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {});
    window.close();
  });
  $('#conn').addEventListener('click', () => {
    const st = $('#conn').dataset.state;
    if (st === 'no-client') { openApp('#/settings'); return; }
    msg(st === 'ok' ? '동기화하는 중…' : '구글 로그인 창을 여는 중…');
    chrome.runtime.sendMessage({ type: st === 'ok' ? 'sync' : 'connect' })
      .then((r) => { renderConn(r); if (r?.state === 'ok') { msg('동기화했습니다 ✓', 'ok'); renderRecent(); } else if (r?.message) msg(r.message, 'err'); })
      .catch(() => {});
  });
  bus.on((m) => {
    if (m?.type === 'status') renderConn(m.status);
    if (m?.type === 'changed') { renderRecent(); if ($('#catAdd').hidden) fillCategories($('#category').dataset.prev || $('#category').value); }
  });

  renderConn((await kv.get('syncState')) || { state: (await getClientId()) ? 'auth' : 'no-client' });
  renderRecent();
  $('#body').focus();
  // 열 때마다 조용히 한 번 맞춰 본다(최근 목록 갱신)
  if (await kv.get('connected')) {
    chrome.runtime.sendMessage({ type: 'sync' }).then((r) => { renderConn(r); renderRecent(); }).catch(() => {});
  }
}

init();
