// 아이디어 연결: 본문의 [[제목]] 또는 [[제목|보이는 글]]

const LINK_RE = /\[\[([^[\]\n|]+)(?:\|([^[\]\n]+))?\]\]/g;

export const titleKey = (t) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

// 본문에 적힌 연결 대상 제목(중복 없이, 적힌 순서대로)
export function extractLinks(body) {
  const out = [];
  const seen = new Set();
  for (const m of String(body ?? '').matchAll(LINK_RE)) {
    const t = m[1].trim();
    const k = titleKey(t);
    if (t && !seen.has(k)) { seen.add(k); out.push(t); }
  }
  return out;
}

// 제목 → 아이디어. 같은 제목이 여럿이면 최근에 고친 것
export function titleIndex(notes) {
  const map = new Map();
  for (const n of notes) {
    const k = titleKey(n.title);
    if (!k) continue;
    const cur = map.get(k);
    if (!cur || n.updated > cur.updated) map.set(k, n);
  }
  return map;
}

// 연결 관계 전체: 나가는 연결, 들어오는 연결, 아직 없는 제목
export function linkGraph(notes) {
  const index = titleIndex(notes);
  const out = new Map();
  const inc = new Map();
  const missing = new Map();
  const edges = [];
  for (const n of notes) {
    out.set(n.id, new Set());
    if (!inc.has(n.id)) inc.set(n.id, new Set());
  }
  for (const n of notes) {
    for (const t of extractLinks(n.body)) {
      const target = index.get(titleKey(t));
      if (!target) {
        if (!missing.has(n.id)) missing.set(n.id, []);
        missing.get(n.id).push(t);
        continue;
      }
      if (target.id === n.id || out.get(n.id).has(target.id)) continue;
      out.get(n.id).add(target.id);
      if (!inc.has(target.id)) inc.set(target.id, new Set());
      inc.get(target.id).add(n.id);
      edges.push({ from: n.id, to: target.id });
    }
  }
  return { index, out, in: inc, missing, edges };
}

// 제목이 바뀌면 다른 아이디어의 [[옛 제목]]도 새 제목으로
export function renameLinks(body, oldTitle, newTitle) {
  const oldK = titleKey(oldTitle);
  const nt = String(newTitle ?? '').trim();
  if (!oldK || !nt || /[[\]|\n]/.test(nt)) return body;
  return String(body ?? '').replace(LINK_RE, (all, t, alias) =>
    titleKey(t) === oldK ? `[[${nt}${alias !== undefined ? `|${alias}` : ''}]]` : all);
}
