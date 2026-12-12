// 특허 아이디어 양식: KIPRIS·구글 특허 검색 바로가기, 아이디어 설명서 만들기

import { SCORE_KEYS } from './note.js';

const words = (keywords) => keywords.map((k) => String(k).trim()).filter(Boolean);

// KIPRIS 전체검색 — 키워드를 모두 포함(*)하는 검색식. 키워드 안에 +, *, " 가 있으면 그대로 쓴다.
export function kiprisUrl(keywords) {
  const ws = words(keywords);
  if (!ws.length) return '';
  const expr = ws.map((w) => (/[+*"()]/.test(w) ? w : w.replace(/\s+/g, '*'))).join('*');
  const text = ws.join(' ');
  const p = new URLSearchParams({
    searchKind: 'totalSearch', queryTextTop: text, queryText: text, expression: expr,
    searchInTrans: 'N', searchInComplate: 'N', indtechSearchFlag: 'N',
  });
  return `https://www.kipris.or.kr/khome/search/searchResult.do?${p}`;
}

export function googlePatentsUrl(keywords) {
  const ws = words(keywords);
  if (!ws.length) return '';
  return `https://patents.google.com/?q=${encodeURIComponent(ws.map((w) => `(${w})`).join(' '))}`;
}

const fmt = (iso) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
};
const section = (title, text) => `## ${title}\n\n${String(text || '').trim() || '(작성 전)'}\n`;

/**
 * 아이디어 설명서(마크다운). 검토의견서·선행기술조사의 입력 자료로 넘기기 좋게 항목을 고정한다.
 * related: [{title}] 이 아이디어와 연결된 아이디어
 */
export function ideaBrief(n, related = []) {
  const p = n.patent || {};
  const scored = SCORE_KEYS.filter(([k]) => n.scores?.[k] > 0);
  const lines = [
    `# 아이디어 설명서 — ${n.title || '제목 없음'}`,
    '',
    `- 분류: ${n.category} · 상태: ${n.status}`,
    `- 작성: ${fmt(n.created)} · 수정: ${fmt(n.updated)}`,
  ];
  if (n.tags?.length) lines.push(`- 태그: ${n.tags.map((t) => `#${t}`).join(' ')}`);
  if (scored.length) lines.push(`- 자체 평가(5점 만점): ${scored.map(([k, label]) => `${label} ${n.scores[k]}`).join(' · ')}`);
  if (n.review) lines.push(`- 재검토 예정일: ${n.review}`);
  lines.push(
    '',
    section('1. 발명의 명칭(가제)', n.title),
    section('2. 해결하려는 과제', p.problem),
    section('3. 핵심 구성', p.solution),
    section('4. 기대 효과', p.effect),
    section('5. 검색 키워드', (p.keywords || []).join(', ')),
    section('6. 상세 설명·메모', n.body),
  );
  if (related.length) lines.push(section('7. 관련 아이디어', related.map((r) => `- ${r.title || '제목 없음'}`).join('\n')));
  if (n.attachments?.length) {
    lines.push(section(`${related.length ? 8 : 7}. 첨부`, n.attachments.map((a) => `- ${a.name}${a.file ? ` (${a.file})` : ''}`).join('\n')));
  }
  if (n.source) lines.push(`출처: ${n.source}`, '');
  return lines.join('\n');
}

// 인쇄용(→ PDF 저장) HTML
export function briefHtml(md, title) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const body = md.split('\n').map((l) => {
    if (l.startsWith('# ')) return `<h1>${esc(l.slice(2))}</h1>`;
    if (l.startsWith('## ')) return `<h2>${esc(l.slice(3))}</h2>`;
    if (l.startsWith('- ')) return `<li>${esc(l.slice(2))}</li>`;
    return l.trim() ? `<p>${esc(l)}</p>` : '';
  }).join('\n');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>body{font:14px/1.7 "Malgun Gothic","Apple SD Gothic Neo",system-ui,sans-serif;max-width:760px;margin:32px auto;padding:0 24px;color:#191919}
h1{font-size:22px;border-bottom:2px solid #191919;padding-bottom:8px}h2{font-size:16px;margin:22px 0 6px;color:#1b64be}
li{margin-left:18px}p{margin:4px 0;white-space:pre-wrap}@media print{body{margin:0}}</style></head><body>${body}</body></html>`;
}
