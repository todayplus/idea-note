// 아이디어 한 건의 모양과 .md 파일 변환
//
// 드라이브(그리고 PC)에는 아래처럼 저장된다. 메모장·옵시디언에서 열어 고쳐도 된다.
//
//   ---
//   id: nmfx3k2a9q1z
//   title: "제목"
//   category: 특허
//   status: 씨앗
//   tags: ["태그1", "태그2"]
//   pinned: false
//   source: "https://..."
//   created: 2026-12-12T01:02:03.000Z
//   updated: 2026-12-12T01:02:03.000Z
//   ---
//
//   본문(마크다운)

import { STATUSES } from './config.js';

export function nowIso() {
  return new Date().toISOString();
}

export function newId() {
  const rnd = Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => (b % 36).toString(36)).join('');
  return 'n' + Date.now().toString(36) + rnd;
}

const validIso = (v) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : '');

export function normalizeTags(v) {
  const arr = Array.isArray(v) ? v : String(v ?? '').split(/[,，]/);
  const out = [];
  for (const t of arr) {
    const s = String(t ?? '').trim().replace(/^#+/, '').trim();
    if (s && !out.includes(s)) out.push(s);
  }
  return out;
}

// 빠진 값은 기본값으로 채우고, 이상한 값은 바로잡는다.
export function normalize(n) {
  const o = { ...n };
  o.title = typeof o.title === 'string' ? o.title : String(o.title ?? '');
  o.body = typeof o.body === 'string' ? o.body : String(o.body ?? '');
  o.category = typeof o.category === 'string' && o.category.trim() ? o.category.trim() : '기타';
  o.status = STATUSES.includes(o.status) ? o.status : STATUSES[0];
  o.tags = normalizeTags(o.tags);
  o.pinned = o.pinned === true || o.pinned === 'true';
  o.source = typeof o.source === 'string' ? o.source.trim() : '';
  o.created = validIso(o.created) || validIso(o.updated) || nowIso();
  o.updated = validIso(o.updated) || o.created;
  return o;
}

export function createNote(fields = {}) {
  const t = nowIso();
  return normalize({
    id: newId(), title: '', body: '', category: '기타', status: STATUSES[0], tags: [], pinned: false, source: '',
    created: t, updated: t, fileId: null, remoteModified: null, dirty: true, deleted: false, rev: 1,
    ...fields,
  });
}

// ---------- .md 파일 ----------

const q = (s) => JSON.stringify(String(s ?? ''));

export function toMarkdown(n) {
  const lines = [
    '---',
    `id: ${n.id}`,
    `title: ${q(n.title)}`,
    `category: ${q(n.category)}`,
    `status: ${n.status}`,
    `tags: ${JSON.stringify(n.tags || [])}`,
    `pinned: ${n.pinned ? 'true' : 'false'}`,
    `source: ${q(n.source)}`,
    `created: ${n.created}`,
    `updated: ${n.updated}`,
    '---',
    '',
  ];
  return lines.join('\n') + (n.body || '') + '\n';
}

function parseValue(v) {
  if (v === '' || v === '~' || v === 'null') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v.startsWith('"') || v.startsWith('[')) {
    try { return JSON.parse(v); } catch { /* 아래에서 느슨하게 읽음 */ }
  }
  if (v.startsWith('[') && v.endsWith(']')) {
    return v.slice(1, -1).split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean);
  }
  if (v.length > 1 && v.startsWith("'") && v.endsWith("'")) return v.slice(1, -1).replace(/''/g, "'");
  if (v.length > 1 && v.startsWith('"') && v.endsWith('"')) return v.slice(1, -1);
  return v;
}

// .md 글 → 아이디어 필드(파일에 없는 값은 넣지 않는다)
export function fromMarkdown(text, fallbackTitle = '') {
  const s = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const meta = {};
  let body = s;
  const m = s.match(/^---\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  if (m) {
    body = s.slice(m[0].length);
    for (const line of m[1].split('\n')) {
      const mm = line.match(/^([A-Za-z_][\w-]*)\s*:\s?(.*)$/);
      if (mm) meta[mm[1]] = parseValue(mm[2].trim());
    }
    body = body.replace(/^\n/, '');
  }
  body = body.replace(/\n$/, '');

  const out = { body };
  if (typeof meta.id === 'string' && /^[\w-]{4,64}$/.test(meta.id)) out.id = meta.id;
  let title = typeof meta.title === 'string' ? meta.title : '';
  if (!title && !m) {
    // 머리말 없는 .md: 첫 줄 '# 제목'을 제목으로
    const h = body.match(/^#\s+(.+)\n?/);
    if (h) { title = h[1].trim(); out.body = body.slice(h[0].length).replace(/^\n/, ''); }
  }
  out.title = title || fallbackTitle;
  for (const k of ['category', 'status', 'source', 'created', 'updated']) {
    if (typeof meta[k] === 'string' && meta[k]) out[k] = meta[k];
  }
  if (meta.tags !== undefined) out.tags = normalizeTags(meta.tags);
  if (meta.pinned !== undefined) out.pinned = meta.pinned === true;
  return out;
}

// 파일 이름: 제목_아이디어ID끝6자리.md (윈도우에서 못 쓰는 글자는 바꾼다)
export function fileName(n) {
  let t = String(n.title || '')
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '');
  if ([...t].length > 50) t = [...t].slice(0, 50).join('').trim();
  return `${t || '제목 없음'}_${String(n.id).slice(-6)}.md`;
}

export function titleFromFileName(name) {
  return String(name || '').replace(/\.(md|txt)$/i, '').replace(/_[a-z0-9]{6}$/, '').trim();
}

// 목록에 보일 본문 요약
export function snippet(body, len = 120) {
  const s = String(body || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^[#>\-*+\s]+|\[[ xX]\]\s*/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return [...s].length > len ? [...s].slice(0, len).join('') + '…' : s;
}

// 저장할 때 화면 전용 표시(_new 등)를 뺀다.
export function storable(n) {
  const o = { ...n };
  for (const k of Object.keys(o)) if (k.startsWith('_')) delete o[k];
  return o;
}
