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
  o.scores = normalizeScores(o.scores);
  o.review = /^\d{4}-\d{2}-\d{2}$/.test(String(o.review || '')) ? o.review : '';
  o.patent = normalizePatent(o.patent);
  o.attachments = normalizeAttachments(o.attachments);
  return o;
}

// ---------- 추가 필드: 점수·특허 양식·첨부 ----------

export const SCORE_KEYS = [
  ['patent', '특허성'],
  ['market', '시장성'],
  ['feasibility', '실현성'],
];

export function normalizeScores(v) {
  const o = v && typeof v === 'object' ? v : {};
  const out = {};
  for (const [k] of SCORE_KEYS) {
    const n = Math.round(Number(o[k]) || 0);
    out[k] = Math.max(0, Math.min(5, n));
  }
  return out;
}

export const hasScores = (n) => SCORE_KEYS.every(([k]) => n.scores?.[k] > 0);
export const totalScore = (n) => SCORE_KEYS.reduce((s, [k]) => s + (n.scores?.[k] || 0), 0);

export function normalizePatent(v) {
  const o = v && typeof v === 'object' ? v : {};
  const str = (x) => (typeof x === 'string' ? x : '');
  return { problem: str(o.problem), solution: str(o.solution), effect: str(o.effect), keywords: normalizeTags(o.keywords) };
}

export const patentFilled = (n) => !!(n.patent && (n.patent.problem || n.patent.solution || n.patent.effect || n.patent.keywords.length));

export function normalizeAttachments(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const a of v) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id) continue;
    out.push({
      id: a.id,
      name: String(a.name || '첨부'),
      file: String(a.file || ''),
      mime: String(a.mime || 'application/octet-stream'),
      size: Math.max(0, Number(a.size) || 0),
      fileId: typeof a.fileId === 'string' && a.fileId ? a.fileId : null,
    });
  }
  return out;
}

// 첨부 파일 이름(드라이브·PC의 '아이디어노트/첨부' 폴더): 아이디어ID끝6_첨부ID끝4_원래이름
export function attachmentFile(noteId, attId, name) {
  const safe = String(name || '첨부')
    .replace(/[<>:"/\\|?*()[\]\u0000-\u001f]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^[._]+/, '')
    .slice(-80) || '첨부';
  return `첨부/${String(noteId).slice(-6)}_${String(attId).slice(-4)}_${safe}`;
}

export function createNote(fields = {}) {
  const t = nowIso();
  return normalize({
    id: newId(), title: '', body: '', category: '기타', status: STATUSES[0], tags: [], pinned: false, source: '',
    created: t, updated: t, fileId: null, remoteModified: null, dirty: true, deleted: false, rev: 1,
    scores: {}, review: '', patent: {}, attachments: [],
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
  ];
  if (SCORE_KEYS.some(([k]) => n.scores?.[k] > 0)) lines.push(`scores: ${JSON.stringify(normalizeScores(n.scores))}`);
  if (n.review) lines.push(`review: ${n.review}`);
  const p = n.patent || {};
  if (p.problem) lines.push(...block('patent_problem', p.problem));
  if (p.solution) lines.push(...block('patent_solution', p.solution));
  if (p.effect) lines.push(...block('patent_effect', p.effect));
  if (p.keywords && p.keywords.length) lines.push(`patent_keywords: ${JSON.stringify(p.keywords)}`);
  if (n.attachments && n.attachments.length) lines.push(`attachments: ${JSON.stringify(n.attachments)}`);
  lines.push('---', '');
  return lines.join('\n') + (n.body || '') + '\n';
}

// 여러 줄 글은 YAML 블록(|-)으로 써서 PC에서도 읽기 쉽게
function block(key, text) {
  const t = String(text).replace(/\r\n?/g, '\n');
  if (!t.includes('\n')) return [`${key}: ${q(t)}`];
  return [`${key}: |-`, ...t.split('\n').map((l) => (l ? `  ${l}` : ''))];
}

function parseValue(v) {
  if (v === '' || v === '~' || v === 'null') return '';
  if (v === 'true') return true;
  if (v === 'false') return false;
  if (v.startsWith('"') || v.startsWith('[') || v.startsWith('{')) {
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
    const lines = m[1].split('\n');
    for (let i = 0; i < lines.length; i++) {
      const mm = lines[i].match(/^([A-Za-z_][\w-]*)\s*:\s?(.*)$/);
      if (!mm) continue;
      const raw = mm[2].trim();
      if (/^[|>][+-]?$/.test(raw)) {
        // YAML 블록 문자열: 들여쓴 줄(또는 빈 줄)을 모은다
        const buf = [];
        while (i + 1 < lines.length && (lines[i + 1] === '' || /^[ \t]/.test(lines[i + 1]))) buf.push(lines[++i]);
        while (buf.length && !buf[buf.length - 1].trim()) buf.pop();
        const ind = Math.min(...buf.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length), 99);
        const out = buf.map((l) => l.slice(Math.min(ind, l.length)));
        meta[mm[1]] = raw[0] === '>' ? out.join('\n').replace(/([^\n])\n(?!\n)/g, '$1 ') : out.join('\n');
      } else {
        meta[mm[1]] = parseValue(raw);
      }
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
  if (meta.scores && typeof meta.scores === 'object') out.scores = normalizeScores(meta.scores);
  if (typeof meta.review === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(meta.review)) out.review = meta.review;
  if (['patent_problem', 'patent_solution', 'patent_effect', 'patent_keywords'].some((k) => meta[k] !== undefined)) {
    out.patent = normalizePatent({
      problem: meta.patent_problem, solution: meta.patent_solution, effect: meta.patent_effect, keywords: meta.patent_keywords,
    });
  }
  if (Array.isArray(meta.attachments)) out.attachments = normalizeAttachments(meta.attachments);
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
    .replace(/\[\[([^[\]|\n]+)(?:\|([^[\]\n]+))?\]\]/g, (_, t, a) => a || t)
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
