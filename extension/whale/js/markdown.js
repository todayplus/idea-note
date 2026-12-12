// 아주 작은 마크다운 렌더러(외부 라이브러리 없이 — 확장앱 보안 규칙 때문)
// 지원: # 제목, **굵게**, *기울임*, ~~취소선~~, `코드`, ``` 코드 블록, > 인용, - 목록, 1. 목록,
//       - [ ] 할 일, [링크](https://…), 맨 주소 자동 링크, --- 구분선, [[다른 아이디어]], ![그림](첨부/파일)
// 입력은 먼저 이스케이프하므로 HTML·스크립트는 글자 그대로 보인다.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ESC[c]);

function inline(raw) {
  const keep = [];
  const hold = (html) => `\u0000${keep.push(html) - 1}\u0000`;
  let s = String(raw);
  s = s.replace(/`([^`]+)`/g, (_, c) => hold(`<code>${esc(c)}</code>`));
  // 다른 아이디어 연결 [[제목]] / [[제목|보이는 글]] — 실제 주소는 화면에서 채운다
  s = s.replace(/\[\[([^[\]\n|]+)(?:\|([^[\]\n]+))?\]\]/g, (_, t, alias) =>
    hold(`<a class="wl" href="#" data-wl="${esc(t.trim())}">${esc((alias || t).trim())}</a>`));
  // 첨부 그림 ![설명](첨부/파일이름) — 그림은 화면에서 채운다
  s = s.replace(/!\[([^\]]*)\]\((첨부\/[^\s)]+)\)/g, (_, alt, f) =>
    hold(`<img class="att-img" data-att="${esc(f)}" alt="${esc(alt)}">`));
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, t, u) =>
    hold(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>`));
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g, (_, pre, u) =>
    pre + hold(`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer">${esc(u)}</a>`));
  s = esc(s);
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  s = s.replace(/(^|[^*])\*([^*\s][^*]*?)\*(?!\*)/g, '$1<em>$2</em>');
  s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
  return s.replace(/\u0000(\d+)\u0000/g, (_, i) => keep[Number(i)]);
}

export function renderMarkdown(src) {
  const lines = String(src ?? '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let list = null;
  let para = [];
  const closeList = () => { if (list) { html += `</${list}>`; list = null; } };
  const flush = () => { if (para.length) { html += `<p>${para.map(inline).join('<br>')}</p>`; para = []; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (/^\s*```/.test(line)) {
      flush(); closeList();
      const buf = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) buf.push(lines[i++]);
      i++;
      html += `<pre><code>${esc(buf.join('\n'))}</code></pre>`;
      continue;
    }
    if (!line.trim()) { flush(); closeList(); i++; continue; }
    if ((m = line.match(/^(#{1,6})\s+(.*)$/))) {
      flush(); closeList();
      const l = m[1].length;
      html += `<h${l}>${inline(m[2])}</h${l}>`;
      i++; continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { flush(); closeList(); html += '<hr>'; i++; continue; }
    if (/^>\s?/.test(line)) {
      flush(); closeList();
      const buf = [];
      while (i < lines.length && (m = lines[i].match(/^>\s?(.*)$/))) { buf.push(m[1]); i++; }
      html += `<blockquote>${renderMarkdown(buf.join('\n'))}</blockquote>`;
      continue;
    }
    if ((m = line.match(/^\s*[-*+]\s+(.*)$/))) {
      flush();
      if (list !== 'ul') { closeList(); html += '<ul>'; list = 'ul'; }
      const t = m[1].match(/^\[( |x|X)\]\s+(.*)$/);
      html += t
        ? `<li class="task"><input type="checkbox" disabled${t[1] === ' ' ? '' : ' checked'}> ${inline(t[2])}</li>`
        : `<li>${inline(m[1])}</li>`;
      i++; continue;
    }
    if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      flush();
      if (list !== 'ol') { closeList(); html += '<ol>'; list = 'ol'; }
      html += `<li>${inline(m[1])}</li>`;
      i++; continue;
    }
    closeList();
    para.push(line);
    i++;
  }
  flush(); closeList();
  return html;
}
