// 아이디어노트 화면 — 웹(GitHub Pages)과 확장앱(app.html·panel.html)이 함께 쓴다.

import { CATEGORIES, STATUSES, APP_VERSION, GOOGLE_CLIENT_ID, WEB_APP_URL } from './config.js';
import { isExt, kv, bus } from './env.js';
import { db, blobs } from './db.js';
import {
  createNote, normalize, normalizeTags, nowIso, newId, fromMarkdown, toMarkdown, fileName, snippet, storable,
  titleFromFileName, SCORE_KEYS, hasScores, totalScore, patentFilled, attachmentFile,
} from './note.js';
import { renderMarkdown } from './markdown.js';
import { syncNow, onSyncStatus, driveAccount, folderId, attachmentBlob, queueTrash } from './syncer.js';
import { getClientId, signOut, wasConnected, hasFreshToken, redirectUri, preloadAuth } from './auth.js';
import { renderDashboard } from './dashboard.js';
import { renderGraph } from './graph.js';
import { linkGraph, titleIndex, titleKey, renameLinks } from './links.js';
import { dateStr, addDays, addMonths, isDue, dueNotes, fmtReview, calendarUrl } from './review.js';
import { kiprisUrl, googlePatentsUrl, ideaBrief, briefHtml } from './explain.js';
import { kindOf, fmtSize, prepareImage, stamp, MAX_ATTACH } from './attach.js';
import { canDictate, startDictation, dictationError, canRecord, startRecording, audioExt, openSketch } from './media.js';
import { esc, relTime, fmtDateTime, toast, download, setupTooltips, ymd } from './ui.js';
import { makeZip } from './zip.js';
import { customCategories, mergeCategories, addCategory, removeCategory, applyCategoryColors } from './categories.js';

const $ = (s) => document.querySelector(s);
const el = {
  views: { dashboard: $('#view-dashboard'), notes: $('#view-notes'), graph: $('#view-graph') },
  tabs: document.querySelectorAll('.tabs a'),
  pill: $('#syncPill'), bell: $('#reviewBell'),
  q: $('#q'), chips: $('#catChips'), fStatus: $('#fStatus'), fTag: $('#fTag'), fSort: $('#fSort'),
  count: $('#listCount'), list: $('#list'),
  empty: $('#editorEmpty'), form: $('#editorForm'),
  title: $('#eTitle'), body: $('#eBody'), tags: $('#eTags'), source: $('#eSource'),
  cat: $('#eCategory'), status: $('#eStatus'), pin: $('#pinBtn'), del: $('#delBtn'), back: $('#backBtn'),
  saveState: $('#saveState'), preview: $('#ePreview'), modeBtns: document.querySelectorAll('.ed-tabs [data-mode]'),
  foot: $('#edFoot'), settings: $('#settings'),
  scores: $('#eScores'), review: $('#eReview'), calLink: $('#calLink'), reviewClear: $('#reviewClear'),
  dueBanner: $('#dueBanner'), dueText: $('#dueText'),
  patentBox: $('#patentBox'), pProblem: $('#pProblem'), pSolution: $('#pSolution'), pEffect: $('#pEffect'), pKeywords: $('#pKeywords'),
  kipris: $('#kiprisLink'), gp: $('#gpLink'),
  dictBtn: $('#dictBtn'), recBtn: $('#recBtn'), sketchBtn: $('#sketchBtn'), fileInput: $('#fileInput'),
  dictBar: $('#dictBar'), dictText: $('#dictText'), suggest: $('#linkSuggest'),
  attachBox: $('#attachBox'), attachList: $('#attachList'), attachCount: $('#attachCount'),
  linksBox: $('#linksBox'), linksList: $('#linksList'),
  viewer: $('#viewerDlg'), viewerName: $('#viewerName'), viewerBody: $('#viewerBody'),
  catAdd: $('#catAdd'), catAddInput: $('#catAddInput'),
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
  edScores: { patent: 0, market: 0, feasibility: 0 },
  patentOpenedFor: null,
  titleBefore: '',
  custom: [], // 직접 추가한 분류
};
let saveTimer = null;
let syncTimer = null;

// ---------- 데이터 ----------
const current = () => state.notes.find((n) => n.id === state.openId) || null;
const saved = () => state.notes.filter((n) => !n._new);
const appUrl = () => (isExt ? WEB_APP_URL : location.origin + location.pathname);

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

async function putNote(next) {
  delete next._new;
  await db.put(storable(next));
  replace(next);
}

const touch = (n, patch) => ({ ...n, ...patch, updated: nowIso(), dirty: true, rev: (n.rev || 0) + 1 });

function allCategories(extra) {
  return mergeCategories(state.custom, [...state.notes.map((n) => n.category), extra]);
}

async function loadCategories() {
  state.custom = await customCategories();
  applyCategoryColors(state.custom);
}

// ---------- 분류 추가(편집기 안에서) ----------
const NEW_CAT = '__new__';

function catOptions(selected) {
  return allCategories(selected).map((c) => `<option value="${esc(c)}"${c === selected ? ' selected' : ''}>${esc(c)}</option>`).join('') +
    `<option value="${NEW_CAT}">＋ 새 분류 추가…</option>`;
}

function showCatAdder(show) {
  el.catAdd.hidden = !show;
  el.cat.hidden = show;
  if (show) { el.catAddInput.value = ''; el.catAddInput.focus(); }
}

async function confirmCatAdder() {
  const name = await addCategory(el.catAddInput.value);
  showCatAdder(false);
  const n = current();
  if (!name) { if (n) el.cat.value = n.category; return; }
  await loadCategories();
  el.cat.innerHTML = catOptions(name);
  el.cat.value = name;
  await saveNow();
  renderFilters();
  scheduleSync();
  toast(`'${name}' 분류를 추가했습니다.`);
}

function countTags() {
  const m = new Map();
  for (const n of saved()) for (const t of n.tags) m.set(t, (m.get(t) || 0) + 1);
  return m;
}

// ---------- 목록 ----------
const SPECIAL = { '!review': '재검토할 것', '!unscored': '점수 미평가', '!patent': '특허 양식 작성됨' };

function filtered() {
  const { q, cat, status, tag, sort } = state.f;
  const today = dateStr();
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const okStatus = (n) => {
    if (!status) return true;
    if (status === '!review') return isDue(n, today);
    if (status === '!unscored') return !hasScores(n);
    if (status === '!patent') return patentFilled(n);
    return n.status === status;
  };
  const text = (n) => `${n.title}\n${n.body}\n${n.tags.join(' ')}\n${n.category}\n${n.patent.problem}\n${n.patent.solution}\n${n.patent.effect}\n${n.patent.keywords.join(' ')}`.toLowerCase();
  const arr = state.notes.filter((n) =>
    (!cat || n.category === cat) && okStatus(n) && (!tag || n.tags.includes(tag)) &&
    (!words.length || words.every((w) => text(n).includes(w))));
  const by = {
    updated: (a, b) => b.updated.localeCompare(a.updated),
    created: (a, b) => b.created.localeCompare(a.created),
    title: (a, b) => (a.title || '').localeCompare(b.title || '', 'ko'),
    score: (a, b) => totalScore(b) - totalScore(a) || b.updated.localeCompare(a.updated),
    review: (a, b) => (a.review || '9999').localeCompare(b.review || '9999') || b.updated.localeCompare(a.updated),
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
    STATUSES.map((s) => `<option value="${s}"${state.f.status === s ? ' selected' : ''}>${s}</option>`).join('') +
    '<option disabled>──────</option>' +
    Object.entries(SPECIAL).map(([v, t]) => `<option value="${v}"${state.f.status === v ? ' selected' : ''}>${t}</option>`).join('');
  const tags = countTags();
  if (state.f.tag && !tags.has(state.f.tag)) state.f.tag = '';
  el.fTag.innerHTML = '<option value="">모든 태그</option>' +
    [...tags].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([t, c]) => `<option value="${esc(t)}"${state.f.tag === t ? ' selected' : ''}>#${esc(t)} (${c})</option>`).join('');
  el.fSort.value = state.f.sort;
  if (el.q.value !== state.f.q) el.q.value = state.f.q;
}

const shortDate = (s) => { const [, m, d] = s.split('-'); return `${Number(m)}.${Number(d)}`; };

function renderList() {
  const arr = filtered();
  const total = saved().length;
  const shown = arr.filter((n) => !n._new).length;
  el.count.textContent = shown === total ? `${total}개` : `${shown}개 / 전체 ${total}개`;
  if (!arr.length) {
    el.list.innerHTML = `<li class="list-empty">${total ? '조건에 맞는 아이디어가 없어요.' : '아직 아이디어가 없어요.<br>＋ 새 아이디어로 시작해 보세요.'}</li>`;
    return;
  }
  const today = dateStr();
  const showDirty = state.connectedBefore;
  el.list.innerHTML = arr.map((n) => `
    <li><button type="button" class="item${n.id === state.openId ? ' on' : ''}" data-id="${esc(n.id)}">
      <span class="it-top">
        ${n.pinned ? '<span class="pin" title="고정">★</span>' : ''}
        <span class="it-title">${esc(n.title || (n._new ? '새 아이디어' : '제목 없음'))}</span>
        ${n.attachments.length ? `<span class="rv" title="첨부 ${n.attachments.length}개">📎${n.attachments.length}</span>` : ''}
        ${showDirty && n.dirty && !n._new ? '<span class="dirty" title="아직 드라이브에 안 올라감"></span>' : ''}
      </span>
      <span class="it-snip">${esc(snippet(n.body || n.patent.problem, 90)) || '&nbsp;'}</span>
      <span class="it-meta">
        <span class="cat" data-cat="${esc(n.category)}"><i></i>${esc(n.category)}</span>
        <span class="st" data-st="${esc(n.status)}">${esc(n.status)}</span>
        ${hasScores(n) ? `<span class="sc" title="특허성 ${n.scores.patent} · 시장성 ${n.scores.market} · 실현성 ${n.scores.feasibility}">점수 ${totalScore(n)}</span>` : ''}
        ${n.review ? `<span class="rv${isDue(n, today) ? ' due' : ''}" title="재검토 ${n.review}">재검토 ${shortDate(n.review)}</span>` : ''}
        ${n.tags.slice(0, 2).map((t) => `<span class="tag">#${esc(t)}</span>`).join('')}
        <span class="when">${n._new ? '' : relTime(n.updated)}</span>
      </span>
    </button></li>`).join('');
}

// ---------- 편집기: 기본 ----------
function setVal(input, v) {
  if (input.value === v) return;
  if (document.activeElement === input && 'selectionStart' in input && input.type !== 'date') {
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

function setMode(preview) {
  state.preview = preview;
  el.modeBtns.forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'preview') === preview));
  el.body.parentElement.hidden = preview;
  el.preview.hidden = !preview;
  if (preview) {
    el.preview.innerHTML = renderMarkdown(el.body.value) || '<p class="muted">내용이 없습니다.</p>';
    decoratePreview();
  }
  hideSuggest();
}

// 미리보기의 [[연결]]과 첨부 그림을 실제 아이디어·파일로 이어 준다.
function decoratePreview() {
  const n = current();
  const idx = titleIndex(saved());
  el.preview.querySelectorAll('a.wl').forEach((a) => {
    const t = idx.get(titleKey(a.dataset.wl));
    if (t) {
      a.href = `#/note/${encodeURIComponent(t.id)}`;
    } else {
      a.classList.add('missing');
      a.title = '아직 없는 아이디어 — 누르면 새로 만듭니다';
      a.addEventListener('click', (e) => { e.preventDefault(); newNote({ title: a.dataset.wl }); });
    }
  });
  el.preview.querySelectorAll('img.att-img').forEach(async (img) => {
    const att = n?.attachments.find((a) => a.file === img.dataset.att);
    if (!att) { img.replaceWith(Object.assign(document.createElement('span'), { className: 'muted small', textContent: `(첨부 없음: ${img.dataset.att})` })); return; }
    try { img.src = await objectUrl(att); } catch { img.alt = `${att.name} (열 수 없음)`; }
    img.style.cursor = 'zoom-in';
    img.addEventListener('click', () => openAttachment(att));
  });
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

// ---------- 편집기: 평가 점수 ----------
function renderScores() {
  el.scores.innerHTML = SCORE_KEYS.map(([k, label]) => {
    const v = state.edScores[k] || 0;
    return `<span class="score"><b>${label}</b><span class="dots" role="radiogroup" aria-label="${label}">${[1, 2, 3, 4, 5].map((i) =>
      `<button type="button" class="${i <= v ? 'on' : ''}" data-score="${k}" data-v="${i}" role="radio" aria-checked="${i === v}" aria-label="${label} ${i}점" title="${label} ${i}점${i === v ? ' (다시 누르면 지움)' : ''}"></button>`).join('')}</span>` +
      `<span class="val muted">${v ? `${v}점` : '—'}</span></span>`;
  }).join('');
}

// ---------- 편집기: 재검토 ----------
function renderReview(n) {
  const has = !!el.review.value;
  el.reviewClear.hidden = !has;
  el.calLink.hidden = !has;
  if (has) el.calLink.href = calendarUrl({ ...n, review: el.review.value }, appUrl());
  const due = has && isDue({ review: el.review.value });
  el.dueBanner.hidden = !due || n._new;
  if (due) el.dueText.textContent = `다시 볼 날입니다 · ${fmtReview(el.review.value)}`;
}

function setReview(action) {
  if (action === 'clear') el.review.value = '';
  else if (action === '7d') el.review.value = addDays(7);
  else if (action === '1m') el.review.value = addMonths(1);
  else if (action === '3m') el.review.value = addMonths(3);
  const n = current();
  if (n) renderReview(n);
  saveNow().then(updateBell);
}

// ---------- 편집기: 특허 양식 ----------
function keywordsForSearch() {
  const kw = normalizeTags(el.pKeywords.value);
  return kw.length ? kw : normalizeTags(el.tags.value);
}

function renderPatentLinks() {
  const kw = keywordsForSearch();
  for (const [a, url] of [[el.kipris, kiprisUrl(kw)], [el.gp, googlePatentsUrl(kw)]]) {
    if (url) { a.href = url; a.removeAttribute('aria-disabled'); a.title = `검색어: ${kw.join(', ')}`; }
    else { a.removeAttribute('href'); a.setAttribute('aria-disabled', 'true'); a.title = '검색 키워드(또는 태그)를 먼저 적어 주세요'; }
  }
}

function relatedNotes(n) {
  const g = linkGraph(saved());
  const ids = new Set([...(g.out.get(n.id) || []), ...(g.in.get(n.id) || [])]);
  return state.notes.filter((x) => ids.has(x.id));
}

async function exportBrief(kind) {
  const n = (await saveNow()) || current();
  if (!n) return;
  const md = ideaBrief(n, relatedNotes(n));
  const base = `아이디어설명서_${fileName(n).replace(/\.md$/, '')}`;
  if (kind === 'md') {
    download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${base}.md`);
  } else if (kind === 'copy') {
    try {
      await navigator.clipboard.writeText(md);
      toast('설명서를 복사했습니다. Claude 대화창에 붙여 넣고 "검토의견서 작성해줘"처럼 요청하면 됩니다.', 5000);
    } catch { download(new Blob([md], { type: 'text/markdown;charset=utf-8' }), `${base}.md`); }
  } else {
    const html = briefHtml(md, base);
    const w = window.open('', '_blank');
    if (w) { w.document.write(html); w.document.close(); w.focus(); setTimeout(() => w.print(), 300); }
    else { download(new Blob([html], { type: 'text/html;charset=utf-8' }), `${base}.html`); toast('인쇄용 파일을 내려받았습니다. 열어서 인쇄(PDF 저장)하세요.'); }
  }
}

// ---------- 편집기: 연결 ----------
function renderLinks(n) {
  if (n._new) { el.linksBox.hidden = true; return; }
  const g = linkGraph(saved());
  const byId = new Map(state.notes.map((x) => [x.id, x]));
  const outs = [...(g.out.get(n.id) || [])].map((id) => byId.get(id)).filter(Boolean);
  const ins = [...(g.in.get(n.id) || [])].map((id) => byId.get(id)).filter(Boolean);
  const missing = g.missing.get(n.id) || [];
  el.linksBox.hidden = !(outs.length || ins.length || missing.length);
  el.linksList.innerHTML = [
    ...outs.map((x) => `<a class="lk" href="#/note/${encodeURIComponent(x.id)}" title="이 아이디어에서 연결"><span class="dir">→</span>${esc(x.title || '제목 없음')}</a>`),
    ...ins.filter((x) => !outs.includes(x)).map((x) => `<a class="lk" href="#/note/${encodeURIComponent(x.id)}" title="이 아이디어를 가리킴"><span class="dir">←</span>${esc(x.title || '제목 없음')}</a>`),
    ...missing.map((t) => `<button type="button" class="lk missing" data-create="${esc(t)}" title="아직 없는 아이디어 — 누르면 새로 만듭니다">＋ ${esc(t)}</button>`),
  ].join('');
}

async function propagateRename(oldTitle, newTitle, selfId) {
  if (!titleKey(oldTitle) || titleKey(oldTitle) === titleKey(newTitle) || !newTitle.trim()) return;
  let count = 0;
  for (const m of saved()) {
    if (m.id === selfId) continue;
    const body = renameLinks(m.body, oldTitle, newTitle);
    if (body !== m.body) { await putNote(touch(m, { body })); count++; }
  }
  if (count) {
    toast(`다른 아이디어 ${count}곳의 [[${oldTitle.trim()}]]도 새 제목으로 바꿨습니다.`);
    renderList();
    scheduleSync();
  }
}

// [[ 입력 시 제목 고르기
const sug = { open: false, items: [], idx: 0, start: 0 };

function caretXY(ta, pos) {
  const cs = getComputedStyle(ta);
  const div = document.createElement('div');
  for (const p of ['boxSizing', 'width', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth',
    'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight',
    'letterSpacing', 'wordSpacing', 'tabSize', 'wordBreak', 'overflowWrap']) div.style[p] = cs[p];
  Object.assign(div.style, { position: 'absolute', visibility: 'hidden', whiteSpace: 'pre-wrap', top: '0', left: '-9999px' });
  div.textContent = ta.value.slice(0, pos);
  const span = document.createElement('span');
  span.textContent = '​';
  div.appendChild(span);
  document.body.appendChild(div);
  const lh = parseFloat(cs.lineHeight) || 24;
  const x = span.offsetLeft;
  const y = span.offsetTop + lh;
  div.remove();
  return { x: x - ta.scrollLeft, y: y - ta.scrollTop };
}

function hideSuggest() {
  sug.open = false;
  el.suggest.hidden = true;
}

function updateSuggest() {
  const ta = el.body;
  const pos = ta.selectionStart;
  if (pos !== ta.selectionEnd) return hideSuggest();
  const m = ta.value.slice(Math.max(0, pos - 60), pos).match(/\[\[([^[\]\n|]{0,40})$/);
  if (!m) return hideSuggest();
  const q = m[1].trim().toLowerCase();
  const cur = current();
  const items = saved()
    .filter((n) => n.id !== cur?.id && n.title.trim() && (!q || n.title.toLowerCase().includes(q)))
    .sort((a, b) => (a.title.toLowerCase().startsWith(q) ? 0 : 1) - (b.title.toLowerCase().startsWith(q) ? 0 : 1) || b.updated.localeCompare(a.updated))
    .slice(0, 8)
    .map((n) => ({ title: n.title.trim() }));
  if (q && !items.some((it) => it.title.toLowerCase() === q)) items.push({ title: m[1].trim(), isNew: true });
  if (!items.length) return hideSuggest();
  Object.assign(sug, { open: true, items, idx: 0, start: pos - m[1].length - 2 });
  el.suggest.innerHTML = items.map((it, i) =>
    `<li role="option" data-i="${i}" class="${i === 0 ? 'on' : ''}${it.isNew ? ' new' : ''}">${it.isNew ? `＋ 새 아이디어로 연결: ${esc(it.title)}` : esc(it.title)}</li>`).join('');
  const { x, y } = caretXY(ta, pos);
  el.suggest.style.left = `${Math.max(0, Math.min(x, ta.clientWidth - 240))}px`;
  el.suggest.style.top = `${Math.min(y + 4, ta.clientHeight - 20)}px`;
  el.suggest.hidden = false;
}

function pickSuggest(i) {
  const it = sug.items[i];
  if (!it) return;
  const ta = el.body;
  ta.setRangeText(`[[${it.title}]]`, sug.start, ta.selectionStart, 'end');
  hideSuggest();
  ta.focus();
  onInput({ target: ta });
}

// ---------- 편집기: 첨부 ----------
const urlCache = new Map();

async function objectUrl(att) {
  if (urlCache.has(att.id)) return urlCache.get(att.id);
  const blob = await attachmentBlob(att);
  const url = URL.createObjectURL(blob);
  urlCache.set(att.id, url);
  return url;
}

function renderAttachments(n) {
  const list = n.attachments || [];
  el.attachBox.hidden = !list.length;
  el.attachCount.textContent = list.length ? `${list.length}개` : '';
  el.attachList.innerHTML = list.map((a) => {
    const kind = kindOf(a.mime);
    const label = { image: '', pdf: 'PDF', audio: '♪ 음성', file: '파일' }[kind];
    const status = a.fileId ? '' : state.connectedBefore ? ' · 올릴 예정' : ' · 이 기기에만';
    return `<li class="att" data-att="${esc(a.id)}">
      <button type="button" class="att-thumb" data-act="open" title="${esc(a.name)} 열기">${kind === 'image' ? `<img alt="" data-thumb="${esc(a.id)}">` : label}</button>
      <div class="att-meta"><span class="att-name" title="${esc(a.name)}">${esc(a.name)}</span><span class="muted">${fmtSize(a.size)}${status}</span></div>
      <div class="att-acts">
        ${kind === 'image' ? '<button type="button" data-act="insert" title="본문에 그림으로 넣기">본문에</button>' : ''}
        <button type="button" data-act="open">열기</button>
        <button type="button" class="del" data-act="remove">삭제</button>
      </div>
    </li>`;
  }).join('');
  el.attachList.querySelectorAll('img[data-thumb]').forEach(async (img) => {
    const a = list.find((x) => x.id === img.dataset.thumb);
    try { img.src = await objectUrl(a); } catch { img.replaceWith(document.createTextNode('그림')); }
  });
}

async function addAttachment(blob, name, mime, noteId = state.openId) {
  if (noteId === state.openId) await saveNow();
  const n = state.notes.find((x) => x.id === noteId);
  if (!n) return null;
  const id = 'a' + newId().slice(1);
  const att = { id, name, file: attachmentFile(n.id, id, name), mime: mime || 'application/octet-stream', size: blob.size, fileId: null };
  await blobs.put({ id, blob, name, mime: att.mime });
  const next = touch(n, { attachments: [...n.attachments, att] });
  await putNote(next);
  if (noteId === state.openId) {
    renderAttachments(next);
    renderFoot(next);
    setSaveState(next);
  }
  renderList();
  scheduleSync();
  return att;
}

async function addFiles(files) {
  if (!current()) return;
  for (const f of files) {
    if (f.size > MAX_ATTACH) { toast(`${f.name}: 30MB보다 커서 첨부하지 않았습니다.`); continue; }
    const { blob, name } = f.type.startsWith('image/') ? await prepareImage(f, f.name) : { blob: f, name: f.name };
    await addAttachment(blob, name, blob.type || f.type);
  }
}

// 다른 아이디어가 같은 드라이브 파일을 쓰지 않을 때만 휴지통으로
function unsharedFileIds(atts, exceptNoteId) {
  const used = new Set();
  for (const m of saved()) if (m.id !== exceptNoteId) for (const a of m.attachments) if (a.fileId) used.add(a.fileId);
  return atts.map((a) => a.fileId).filter((id) => id && !used.has(id));
}

async function removeAttachment(attId) {
  const n = current();
  const att = n?.attachments.find((a) => a.id === attId);
  if (!att || !confirm(`첨부 '${att.name}'을(를) 지울까요?${att.fileId ? '\n드라이브의 파일은 휴지통으로 옮겨집니다.' : ''}`)) return;
  await saveNow();
  const fresh = current();
  const ref = new RegExp(`\\n?!\\[[^\\]]*\\]\\(${att.file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\)\\n?`, 'g');
  const next = touch(fresh, { attachments: fresh.attachments.filter((a) => a.id !== attId), body: fresh.body.replace(ref, '\n') });
  await queueTrash(unsharedFileIds([att], n.id));
  await blobs.remove(attId);
  if (urlCache.has(attId)) { URL.revokeObjectURL(urlCache.get(attId)); urlCache.delete(attId); }
  await putNote(next);
  fillEditor(next);
  renderList();
  scheduleSync();
}

function insertImageRef(att) {
  setMode(false);
  const ta = el.body;
  const editing = document.activeElement === ta;
  const pos = editing ? ta.selectionStart : ta.value.length;
  const end = editing ? ta.selectionEnd : ta.value.length;
  const before = ta.value.slice(0, pos);
  const text = `${before && !before.endsWith('\n') ? '\n' : ''}![${att.name.replace(/[[\]]/g, '')}](${att.file})\n`;
  ta.setRangeText(text, pos, end, 'end');
  onInput({ target: ta });
}

async function openAttachment(att) {
  let url;
  try { url = await objectUrl(att); } catch (e) { toast(e.message || '첨부를 열 수 없습니다.'); return; }
  const kind = kindOf(att.mime);
  el.viewerName.textContent = att.name;
  const links = `<p class="row" style="justify-content:center">
    <a class="btn sm" href="${url}" target="_blank" rel="noopener">새 창으로 열기</a>
    <a class="btn sm" href="${url}" download="${esc(att.name)}">내려받기</a>
    ${att.fileId ? `<a class="btn sm" href="https://drive.google.com/file/d/${encodeURIComponent(att.fileId)}/view" target="_blank" rel="noopener noreferrer">드라이브에서 열기 ↗</a>` : ''}</p>`;
  const body = kind === 'image' ? `<img src="${url}" alt="${esc(att.name)}">`
    : kind === 'audio' ? `<audio src="${url}" controls autoplay style="width:min(560px,100%)"></audio>`
      : kind === 'pdf' ? `<iframe src="${url}" title="${esc(att.name)}" style="width:100%;height:70vh;border:0;background:#fff"></iframe>`
        : '<p class="muted">미리보기가 없는 파일입니다.</p>';
  el.viewerBody.innerHTML = `<div style="width:100%;text-align:center">${body}${links}</div>`;
  el.viewer.showModal();
}

// ---------- 편집기: 받아쓰기·녹음·스케치 ----------
let stopDictation = null;
let recording = null;
let recTimer = null;

function insertAtCaret(ta, text) {
  const s = ta.selectionStart ?? ta.value.length;
  const before = ta.value.slice(0, s);
  const sep = before && !/\s$/.test(before) ? ' ' : '';
  ta.setRangeText(sep + text, s, ta.selectionEnd ?? s, 'end');
  onInput({ target: ta });
}

function toggleDictation() {
  if (stopDictation) { stopDictation(); return; }
  setMode(false);
  el.body.focus();
  el.dictBar.hidden = false;
  el.dictText.textContent = '듣는 중… 말씀하세요';
  el.dictBtn.classList.add('on');
  stopDictation = startDictation({
    onFinal: (t) => { if (t) insertAtCaret(el.body, t); },
    onInterim: (t) => { el.dictText.textContent = t ? `듣는 중… ${t}` : '듣는 중… 말씀하세요'; },
    onEnd: () => { stopDictation = null; el.dictBar.hidden = true; el.dictBtn.classList.remove('on'); },
    onError: (code) => { if (code !== 'aborted') toast(dictationError(code), 4500); },
  });
}

async function stopRecording() {
  if (!recording) return;
  const r = recording;
  recording = null;
  clearInterval(recTimer);
  el.recBtn.classList.remove('on');
  el.recBtn.querySelector('span').textContent = '녹음';
  const blob = await r.stop();
  if (blob.size) {
    await addAttachment(blob, `녹음_${stamp()}.${audioExt(blob.type)}`, blob.type, r.noteId);
    toast('녹음을 첨부했습니다.');
  }
}

async function toggleRecording() {
  if (recording) { await stopRecording(); return; }
  const n = current();
  if (!n) return;
  try {
    recording = await startRecording();
    recording.noteId = n.id;
  } catch {
    toast('마이크를 쓸 수 없습니다. 주소창의 마이크 권한을 확인해 주세요.', 4500);
    return;
  }
  el.recBtn.classList.add('on');
  recTimer = setInterval(() => {
    if (!recording) return;
    const s = Math.floor((Date.now() - recording.started) / 1000);
    el.recBtn.querySelector('span').textContent = `멈추기 ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    if (s >= 600) stopRecording(); // 10분까지
  }, 500);
}

async function doSketch() {
  const n = current();
  if (!n) return;
  const blob = await openSketch($('#sketchDlg'));
  if (!blob) return;
  const att = await addAttachment(blob, `스케치_${stamp()}.png`, 'image/png', n.id);
  if (att && state.openId === n.id) { insertImageRef(att); toast('스케치를 첨부하고 본문에 넣었습니다.'); }
}

// ---------- 편집기: 채우기·저장 ----------
function fillEditor(n) {
  setVal(el.title, n.title);
  setVal(el.body, n.body);
  if (document.activeElement !== el.tags) setVal(el.tags, n.tags.join(', '));
  setVal(el.source, n.source);
  if (document.activeElement !== el.catAddInput) showCatAdder(false);
  el.cat.innerHTML = catOptions(n.category);
  el.status.innerHTML = STATUSES.map((s) => `<option value="${s}"${s === n.status ? ' selected' : ''}>${s}</option>`).join('');
  el.status.dataset.st = n.status;
  setPin(n.pinned);
  state.edScores = { ...n.scores };
  renderScores();
  setVal(el.review, n.review);
  renderReview(n);
  setVal(el.pProblem, n.patent.problem);
  setVal(el.pSolution, n.patent.solution);
  setVal(el.pEffect, n.patent.effect);
  if (document.activeElement !== el.pKeywords) setVal(el.pKeywords, n.patent.keywords.join(', '));
  if (state.patentOpenedFor !== n.id) {
    state.patentOpenedFor = n.id;
    el.patentBox.open = n.category === '특허' || patentFilled(n);
  }
  renderPatentLinks();
  renderAttachments(n);
  renderLinks(n);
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

function readEditor(n) {
  return {
    ...n,
    title: el.title.value,
    body: el.body.value,
    tags: normalizeTags(el.tags.value),
    source: el.source.value.trim(),
    category: el.cat.value && el.cat.value !== NEW_CAT ? el.cat.value : n.category,
    status: el.status.value || n.status,
    pinned: el.pin.getAttribute('aria-pressed') === 'true',
    scores: { ...state.edScores },
    review: el.review.value || '',
    patent: {
      problem: el.pProblem.value, solution: el.pSolution.value, effect: el.pEffect.value,
      keywords: normalizeTags(el.pKeywords.value),
    },
  };
}

const sameNote = (a, b) =>
  ['title', 'body', 'source', 'category', 'status', 'pinned', 'review'].every((k) => a[k] === b[k]) &&
  a.tags.join('\u0001') === b.tags.join('\u0001') &&
  JSON.stringify(a.scores) === JSON.stringify(b.scores) &&
  JSON.stringify(a.patent) === JSON.stringify(b.patent);

async function saveNow() {
  clearTimeout(saveTimer);
  saveTimer = null;
  const n = current();
  const wasPending = state.pending;
  state.pending = false;
  if (!n || el.form.hidden) return null;
  const next = readEditor(n);
  if (sameNote(next, n)) { if (wasPending) setSaveState(n); return n; }
  const empty = !next.title.trim() && !next.body.trim() && !patentFilled(next) && !n.attachments.length;
  if (n._new && empty) { replace(next); setSaveState(next); return next; }
  const done = touch(next, {});
  await putNote(done);
  if (done.category !== n.category) kv.set('lastCategory', done.category);
  renderFilters();
  renderList();
  renderFoot(done);
  renderReview(done);
  setSaveState(done);
  if (state.preview) setMode(true);
  scheduleSync();
  return done;
}

function onInput(e) {
  state.pending = true;
  setSaveState();
  if (e.target === el.pKeywords || e.target === el.tags) renderPatentLinks();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const n = await saveNow();
    if (n && e.target === el.body) renderLinks(n);
  }, 700);
}

async function openNote(id) {
  if (state.openId !== id) {
    await saveNow();
    if (stopDictation) stopDictation();
    if (recording) await stopRecording();
    hideSuggest();
  }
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
      (n.fileId ? '\n드라이브의 파일(첨부 포함)은 드라이브 휴지통으로 옮겨집니다(30일 안에 복구 가능).' : '');
    if (!confirm(msg)) return;
  }
  clearTimeout(saveTimer);
  state.pending = false;
  if (!n._new) {
    await queueTrash(unsharedFileIds(n.attachments, n.id));
    for (const a of n.attachments) await blobs.remove(a.id);
    if (n.fileId) { await db.put(storable({ ...n, deleted: true, dirty: true })); scheduleSync(300); }
    else { await db.remove(n.id); if (n.attachments.some((a) => a.fileId)) scheduleSync(300); }
  }
  state.notes = state.notes.filter((x) => x.id !== n.id);
  state.openId = null;
  go('#/notes');
  renderFilters();
  renderList();
  renderEditor();
  updateBell();
  if (!n._new) toast('삭제했습니다.');
}

// ---------- 대시보드·연결 지도 ----------
function renderDash() {
  renderDashboard(el.views.dashboard, saved(), {
    categories: mergeCategories(state.custom),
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
      const next = touch(n, { status });
      await putNote(next);
      renderDash();
      if (state.openId === id) fillEditor(next);
      scheduleSync();
      toast(`'${n.title || '제목 없음'}' → ${status}`);
    },
  });
}

let graphCtl = null;
function renderGraphView() {
  graphCtl = renderGraph(
    { svg: $('#graphSvg'), info: $('#graphInfo'), empty: $('#graphEmpty'), legend: $('#graphLegend') },
    saved(),
    { showAll: $('#graphAll').checked, onOpen: (id) => go(`#/note/${encodeURIComponent(id)}`) },
  );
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
  if (h === '#/review') {
    state.f = { ...state.f, q: '', cat: '', tag: '', status: '!review', sort: 'review' };
    renderFilters();
    history.replaceState(null, '', '#/notes');
  }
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
  if (h.startsWith('#/notes') || h === '#/review') {
    showView('notes');
    renderList();
  } else if (h.startsWith('#/graph')) {
    showView('graph');
    renderGraphView();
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
    await loadCategories();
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
  if (state.view === 'graph') renderGraphView();
  renderPill();
  updateBell();
  if (el.settings.open) renderCategorySettings();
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

// ---------- 재검토 알림 ----------
function updateBell() {
  const due = dueNotes(saved());
  el.bell.hidden = !due.length;
  el.bell.querySelector('span').textContent = due.length;
  el.bell.title = `재검토할 아이디어 ${due.length}개`;
}

async function notifyReviews() {
  const today = dateStr();
  const due = dueNotes(saved(), today);
  if (!due.length || (await kv.get('reviewToastOn')) === today) return;
  await kv.set('reviewToastOn', today);
  toast(`오늘 다시 볼 아이디어가 ${due.length}개 있습니다. 오른쪽 위 종을 눌러 보세요.`, 6000);
  if (isExt || !('Notification' in window) || Notification.permission !== 'granted') return;
  const body = due.slice(0, 3).map((n) => n.title || '제목 없음').join(', ') + (due.length > 3 ? ` 외 ${due.length - 3}개` : '');
  const opts = { body, icon: 'icons/icon-192.png', tag: 'idea-note-review', data: { url: `${appUrl()}#/review` } };
  try {
    const reg = await navigator.serviceWorker?.getRegistration();
    if (reg) await reg.showNotification('아이디어노트 · 재검토', opts);
    else new Notification('아이디어노트 · 재검토', opts);
  } catch { /* 알림을 못 띄워도 화면 안내는 이미 했음 */ }
}

function renderNotifySettings() {
  const p = $('#sNotify');
  const b = $('#sNotifyBtn');
  if (isExt) { p.textContent = '확장앱은 브라우저가 켜져 있으면 하루 한 번 알림으로 알려 줍니다.'; b.hidden = true; return; }
  if (!('Notification' in window)) { p.textContent = '이 브라우저는 알림을 지원하지 않습니다. 앱을 열 때 화면 안에서 알려 줍니다.'; b.hidden = true; return; }
  const perm = Notification.permission;
  p.textContent = perm === 'granted' ? '브라우저 알림이 켜져 있습니다.'
    : perm === 'denied' ? '브라우저 알림이 차단되어 있습니다. 주소창 왼쪽의 사이트 설정에서 알림을 허용해 주세요.'
      : '브라우저 알림이 꺼져 있습니다. 켜 두면 앱을 열 때 알림으로도 알려 줍니다.';
  b.hidden = perm !== 'default';
}

// ---------- 설정 ----------
function renderCategorySettings() {
  $('#sCats').innerHTML =
    CATEGORIES.map((c) => `<span class="cat-chip fixed" title="기본 분류"><span class="cat" data-cat="${esc(c)}"><i></i>${esc(c)}</span></span>`).join('') +
    state.custom.map((c) => `<span class="cat-chip"><span class="cat" data-cat="${esc(c)}"><i></i>${esc(c)}</span><button type="button" data-remove-cat="${esc(c)}" aria-label="${esc(c)} 분류 지우기" title="분류 지우기">✕</button></span>`).join('');
}

async function addCategoryFromSettings() {
  const input = $('#sCatInput');
  const v = input.value;
  if (!v.trim()) { input.focus(); return; }
  const name = await addCategory(v);
  input.value = '';
  await loadCategories();
  renderCategorySettings();
  renderFilters();
  if (state.view === 'dashboard') renderDash();
  const n = current();
  if (n) el.cat.innerHTML = catOptions(n.category);
  scheduleSync();
  toast(`'${name}' 분류를 추가했습니다.`);
}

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
  renderNotifySettings();
  renderCategorySettings();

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
const exportFields = (n) => ({
  id: n.id, title: n.title, body: n.body, category: n.category, status: n.status, tags: n.tags,
  pinned: n.pinned, source: n.source, created: n.created, updated: n.updated,
  scores: n.scores, review: n.review, patent: n.patent, attachments: n.attachments,
});

function exportJson() {
  const notes = saved().map(exportFields);
  const data = { app: 'idea-note', version: APP_VERSION, exported: nowIso(), count: notes.length, categories: state.custom, notes };
  download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }), `아이디어노트_백업_${ymd()}.json`);
}

async function exportZip() {
  const notes = saved();
  if (!notes.length) { toast('내보낼 아이디어가 없습니다.'); return; }
  const files = notes.map((n) => ({ name: fileName(n), data: toMarkdown(n) }));
  let skipped = 0;
  for (const n of notes) {
    for (const a of n.attachments) {
      const rec = await blobs.get(a.id);
      if (rec) files.push({ name: a.file, data: new Uint8Array(await rec.blob.arrayBuffer()) });
      else skipped++;
    }
  }
  download(makeZip(files), `아이디어노트_${ymd()}.zip`);
  if (skipped) toast(`이 기기에 없는 첨부 ${skipped}개는 빼고 묶었습니다(드라이브에는 있음).`, 5000);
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
        if (Array.isArray(j.categories)) for (const c of j.categories) await addCategory(c);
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
          await db.put({ ...ex, ...exportFields(n), dirty: true, rev: (ex.rev || 0) + 1 });
          updated++;
        } else skipped++;
      } else {
        await db.put(storable({ ...n, fileId: null, remoteModified: null, dirty: true, deleted: false, rev: 1 }));
        added++;
      }
    }
  }
  await loadNotes();
  await loadCategories();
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
  for (const input of [el.title, el.body, el.tags, el.source, el.pProblem, el.pSolution, el.pEffect, el.pKeywords]) {
    input.addEventListener('input', onInput);
  }
  el.title.addEventListener('focus', () => { state.titleBefore = current()?.title || ''; });
  el.title.addEventListener('blur', async () => {
    const before = state.titleBefore;
    const n = await saveNow();
    if (n && before) propagateRename(before, n.title, n.id);
  });
  for (const [input, key] of [[el.tags, 'tags'], [el.pKeywords, 'keywords']]) {
    input.addEventListener('blur', async () => {
      const n = (await saveNow()) || current();
      if (n) setVal(input, (key === 'tags' ? n.tags : n.patent.keywords).join(', '));
    });
  }
  el.cat.addEventListener('change', async () => {
    if (el.cat.value === NEW_CAT) { showCatAdder(true); return; }
    const n = await saveNow();
    if (n && n.category === '특허') el.patentBox.open = true;
  });
  $('#catAddOk').addEventListener('click', confirmCatAdder);
  $('#catAddCancel').addEventListener('click', () => { showCatAdder(false); const n = current(); if (n) el.cat.value = n.category; });
  el.catAddInput.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Enter') { e.preventDefault(); confirmCatAdder(); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); $('#catAddCancel').click(); }
  });
  $('#sCatAdd').addEventListener('click', addCategoryFromSettings);
  $('#sCatInput').addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); addCategoryFromSettings(); } });
  $('#sCats').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-remove-cat]');
    if (!b) return;
    const name = b.dataset.removeCat;
    const used = saved().filter((n) => n.category === name).length;
    if (!confirm(`'${name}' 분류를 목록에서 지울까요?${used ? `\n이 분류로 적은 아이디어 ${used}개는 그대로 남고, 목록에도 계속 보입니다.` : ''}`)) return;
    await removeCategory(name);
    await loadCategories();
    renderCategorySettings();
    renderFilters();
    if (state.view === 'dashboard') renderDash();
    scheduleSync();
  });
  el.status.addEventListener('change', () => { el.status.dataset.st = el.status.value; saveNow(); });
  el.pin.addEventListener('click', () => { setPin(el.pin.getAttribute('aria-pressed') !== 'true'); saveNow(); });
  el.title.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); el.body.focus(); }
  });
  el.del.addEventListener('click', deleteCurrent);
  el.back.addEventListener('click', () => go('#/notes'));
  el.modeBtns.forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode === 'preview')));
  el.form.addEventListener('submit', (e) => e.preventDefault());

  // 평가
  el.scores.addEventListener('click', (e) => {
    const b = e.target.closest('[data-score]');
    if (!b) return;
    const k = b.dataset.score;
    const v = Number(b.dataset.v);
    state.edScores[k] = state.edScores[k] === v ? 0 : v;
    renderScores();
    saveNow();
  });
  // 재검토·설명서·없는 연결 만들기
  el.form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-review]');
    if (b) setReview(b.dataset.review);
    const br = e.target.closest('[data-brief]');
    if (br) exportBrief(br.dataset.brief);
    const cr = e.target.closest('[data-create]');
    if (cr) newNote({ title: cr.dataset.create });
  });
  el.review.addEventListener('change', () => { const n = current(); if (n) renderReview(n); saveNow().then(updateBell); });

  // 연결 자동 완성
  el.body.addEventListener('input', updateSuggest);
  el.body.addEventListener('click', updateSuggest);
  el.body.addEventListener('blur', () => setTimeout(hideSuggest, 150));
  el.body.addEventListener('keydown', (e) => {
    if (!sug.open || e.isComposing) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      sug.idx = (sug.idx + (e.key === 'ArrowDown' ? 1 : -1) + sug.items.length) % sug.items.length;
      el.suggest.querySelectorAll('li').forEach((li, i) => li.classList.toggle('on', i === sug.idx));
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      e.preventDefault();
      pickSuggest(sug.idx);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      hideSuggest();
    }
  });
  el.suggest.addEventListener('mousedown', (e) => {
    const li = e.target.closest('li[data-i]');
    if (li) { e.preventDefault(); pickSuggest(Number(li.dataset.i)); }
  });

  // 첨부·받아쓰기·녹음·스케치
  el.dictBtn.hidden = !canDictate;
  el.recBtn.hidden = !canRecord;
  el.dictBtn.addEventListener('click', toggleDictation);
  $('#dictStop').addEventListener('click', () => stopDictation && stopDictation());
  el.recBtn.addEventListener('click', toggleRecording);
  el.sketchBtn.addEventListener('click', doSketch);
  el.fileInput.addEventListener('change', async (e) => {
    const files = [...e.target.files];
    e.target.value = '';
    if (files.length) await addFiles(files);
  });
  el.attachList.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    const li = e.target.closest('[data-att]');
    if (!b || !li) return;
    const att = current()?.attachments.find((a) => a.id === li.dataset.att);
    if (!att) return;
    if (b.dataset.act === 'open') openAttachment(att);
    else if (b.dataset.act === 'insert') insertImageRef(att);
    else if (b.dataset.act === 'remove') removeAttachment(att.id);
  });
  // 끌어다 놓기·붙여넣기로 첨부
  el.form.addEventListener('dragover', (e) => { if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault(); });
  el.form.addEventListener('drop', (e) => {
    const files = [...(e.dataTransfer?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files);
  });
  el.body.addEventListener('paste', (e) => {
    const files = [...(e.clipboardData?.files || [])];
    if (!files.length) return;
    e.preventDefault();
    addFiles(files.map((f) => (f.name && f.name !== 'image.png' ? f : new File([f], `붙여넣은그림_${stamp()}.png`, { type: f.type }))));
  });
  el.viewer.addEventListener('close', () => { el.viewerBody.innerHTML = ''; });
  el.viewer.addEventListener('click', (e) => { if (e.target === el.viewer) el.viewer.close(); });

  // 연결 지도
  $('#graphAll').addEventListener('change', renderGraphView);
  $('#gZoomIn').addEventListener('click', () => graphCtl?.zoomIn());
  $('#gZoomOut').addEventListener('click', () => graphCtl?.zoomOut());
  $('#gFit').addEventListener('click', () => graphCtl?.fit());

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
  $('#sNotifyBtn').addEventListener('click', async () => {
    try { await Notification.requestPermission(); } catch { /* 무시 */ }
    renderNotifySettings();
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
    else if (e.key === 'Escape' && document.body.classList.contains('editing') && !sug.open &&
      !document.querySelector('dialog[open]') && matchMedia('(max-width: 760px)').matches) go('#/notes');
  });

  // 다른 탭·확장앱 백그라운드에서 바뀐 것 반영
  bus.on(async (msg) => {
    if (msg?.type === 'changed') { await loadNotes(); await loadCategories(); refreshAfterSync(); if (el.settings.open) renderCategorySettings(); }
    else if (msg?.type === 'status' && msg.status) {
      state.sync = msg.status;
      if (msg.status.state === 'ok') state.connectedBefore = true;
      renderPill();
    }
  });
  onSyncStatus((s) => { state.sync = s; renderPill(); });

  const maybeSync = () => { if (Date.now() - state.lastSyncTry > 60_000) runSync(false); };
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') { maybeSync(); updateBell(); notifyReviews(); }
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
  await loadCategories();
  await loadNotes();
  renderFilters();
  bindEvents();
  if (!isExt) { preloadAuth(); registerServiceWorker(); }
  const captured = await handleCapture();
  if (!captured) await route();
  updateBell();
  notifyReviews();
  if (state.connectedBefore) {
    runSync(false);
  } else {
    state.sync = { state: (await getClientId()) ? 'auth' : 'no-client' };
    renderPill();
  }
}

init();
