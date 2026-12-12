// 연결 지도: [[제목]] 연결을 그래프로 — 끌어서 옮기고, 휠·버튼으로 확대, 누르면 아이디어 열기

import { linkGraph } from './links.js';
import { esc } from './ui.js';

const NS = 'http://www.w3.org/2000/svg';
const CX = 500;
const CY = 350;

function layout(nodes, edges) {
  const n = nodes.length;
  const k = Math.max(60, Math.min(110, Math.sqrt((1000 * 700) / Math.max(n, 1)) * 0.45));
  const cutoff = k * 4;
  nodes.forEach((nd, i) => {
    const r = 26 * Math.sqrt(i + 0.5);
    const a = i * 2.39996;
    nd.x = CX + r * Math.cos(a);
    nd.y = CY + r * Math.sin(a);
  });
  const idx = new Map(nodes.map((nd, i) => [nd.id, i]));
  const E = edges.map((e) => [idx.get(e.from), idx.get(e.to)]);
  let t = k * 1.5;
  const iters = n > 250 ? 140 : 280;
  const dx = new Float64Array(n);
  const dy = new Float64Array(n);
  for (let it = 0; it < iters; it++) {
    dx.fill(0);
    dy.fill(0);
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let vx = nodes[i].x - nodes[j].x;
        let vy = nodes[i].y - nodes[j].y;
        let d2 = vx * vx + vy * vy;
        if (d2 < 0.01) { vx = Math.sin(i * 12.9898 + j) ; vy = Math.cos(i * 78.233 + j); d2 = vx * vx + vy * vy; }
        const d = Math.sqrt(d2);
        if (d > cutoff) continue; // 멀리 떨어진 덩어리끼리는 밀지 않아 화면 가운데로 모인다
        const f = (k * k) / d;
        const fx = (vx / d) * f;
        const fy = (vy / d) * f;
        dx[i] += fx; dy[i] += fy; dx[j] -= fx; dy[j] -= fy;
      }
    }
    for (const [a, b] of E) {
      const vx = nodes[a].x - nodes[b].x;
      const vy = nodes[a].y - nodes[b].y;
      const d = Math.max(0.01, Math.hypot(vx, vy));
      const f = (d * d) / k;
      const fx = (vx / d) * f;
      const fy = (vy / d) * f;
      dx[a] -= fx; dy[a] -= fy; dx[b] += fx; dy[b] += fy;
    }
    for (let i = 0; i < n; i++) {
      dx[i] += (CX - nodes[i].x) * 0.05;
      dy[i] += (CY - nodes[i].y) * 0.05;
      const len = Math.hypot(dx[i], dy[i]);
      if (len > 0) {
        const m = Math.min(len, t);
        nodes[i].x += (dx[i] / len) * m;
        nodes[i].y += (dy[i] / len) * m;
      }
    }
    t = Math.max(1, t * 0.975);
  }
}

const el = (name, attrs = {}) => {
  const e = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  return e;
};

/**
 * parts: { svg, info, empty, legend }  opts: { showAll, onOpen }
 */
export function renderGraph(parts, notes, { showAll = false, onOpen }) {
  const { svg, info, empty, legend } = parts;
  const g = linkGraph(notes);
  const deg = (id) => (g.out.get(id)?.size || 0) + (g.in.get(id)?.size || 0);
  const nodes = notes
    .filter((n) => showAll || deg(n.id) > 0)
    .map((n) => ({ id: n.id, title: n.title || '제목 없음', cat: n.category, deg: deg(n.id) }));
  const ids = new Set(nodes.map((n) => n.id));
  const edges = g.edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  svg.replaceChildren();
  info.textContent = `아이디어 ${nodes.length}개 · 연결 ${edges.length}개`;
  empty.hidden = nodes.length > 0;
  svg.style.display = nodes.length ? '' : 'none';
  const cats = [...new Set(nodes.map((n) => n.cat))];
  legend.innerHTML = cats.map((c) => `<span class="cat" data-cat="${esc(c)}"><i></i>${esc(c)}</span>`).join('');
  if (!nodes.length) return;

  layout(nodes, edges);
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const radius = (n) => 6 + Math.min(10, Math.sqrt(n.deg) * 2.6);
  const showLabel = (n) => nodes.length <= 60 || n.deg >= 2;

  const defs = el('defs');
  const marker = el('marker', { id: 'gArrow', viewBox: '0 0 10 10', refX: '9', refY: '5', markerWidth: '7', markerHeight: '7', orient: 'auto-start-reverse' });
  marker.append(el('path', { d: 'M0 0L10 5L0 10z', class: 'g-arrow' }));
  defs.append(marker);
  const gEdges = el('g', { class: 'g-edges' });
  const gNodes = el('g', { class: 'g-nodes' });
  svg.append(defs, gEdges, gNodes);

  let u = 1; // 지도 좌표 1px이 화면에서 몇 px인지의 역수 — 점·글자를 화면 기준 크기로 유지
  const lines = edges.map((e) => {
    const line = el('line', { class: 'g-edge', 'marker-end': 'url(#gArrow)' });
    line.dataset.from = e.from;
    line.dataset.to = e.to;
    gEdges.append(line);
    return line;
  });
  const place = (line) => {
    const a = byId.get(line.dataset.from);
    const b = byId.get(line.dataset.to);
    const d = Math.max(0.01, Math.hypot(b.x - a.x, b.y - a.y));
    const ra = (radius(a) + 1) * u;
    const rb = (radius(b) + 4) * u;
    line.setAttribute('x1', a.x + ((b.x - a.x) / d) * ra);
    line.setAttribute('y1', a.y + ((b.y - a.y) / d) * ra);
    line.setAttribute('x2', b.x - ((b.x - a.x) / d) * rb);
    line.setAttribute('y2', b.y - ((b.y - a.y) / d) * rb);
  };
  lines.forEach(place);

  const groups = new Map();
  for (const n of nodes) {
    const grp = el('g', { class: 'g-node', tabindex: '0', role: 'button', 'aria-label': `${n.title} 열기` });
    grp.dataset.id = n.id;
    const c = el('circle', { r: radius(n), 'data-cat': n.cat });
    const label = el('text', { x: radius(n) + 5, y: 4, class: showLabel(n) ? 'g-label' : 'g-label g-hidden' });
    label.textContent = [...n.title].length > 18 ? [...n.title].slice(0, 18).join('') + '…' : n.title;
    const tip = el('title');
    tip.textContent = `${n.title} · ${n.cat} · 연결 ${n.deg}개`;
    grp.append(c, label, tip);
    gNodes.append(grp);
    groups.set(n.id, grp);
  }

  // 보기 영역(확대·이동)
  const xs = nodes.map((n) => n.x);
  const ys = nodes.map((n) => n.y);
  const pad = 60;
  const fit = {
    x: Math.min(...xs) - pad, y: Math.min(...ys) - pad,
    w: Math.max(...xs) - Math.min(...xs) + pad * 2 + 120, h: Math.max(...ys) - Math.min(...ys) + pad * 2,
  };
  fit.w = Math.max(fit.w, 360);
  fit.h = Math.max(fit.h, 260);
  let vb = { ...fit };
  const placeNode = (n) => groups.get(n.id).setAttribute('transform', `translate(${n.x},${n.y}) scale(${u})`);
  const applyVb = () => {
    svg.setAttribute('viewBox', `${vb.x} ${vb.y} ${vb.w} ${vb.h}`);
    const r = svg.getBoundingClientRect();
    u = r.width && r.height ? Math.max(vb.w / r.width, vb.h / r.height) : 1;
    svg.style.setProperty('--u', u);
    nodes.forEach(placeNode);
    lines.forEach(place);
  };
  // 글자가 화면에서 일정한 크기가 되도록, 보기 영역을 화면 비율에 맞춰 넓힌다
  const rect = svg.getBoundingClientRect();
  if (rect.width && rect.height) {
    const minW = Math.max(fit.w, (rect.width / 1.6));
    const minH = Math.max(fit.h, (rect.height / 1.6));
    fit.x -= (minW - fit.w) / 2; fit.w = minW;
    fit.y -= (minH - fit.h) / 2; fit.h = minH;
  }
  vb = { ...fit };
  applyVb();
  if (!svg._resizeBound) {
    svg._resizeBound = true;
    window.addEventListener('resize', () => svg._applyVb && svg._applyVb());
  }
  svg._applyVb = applyVb;
  const toSvg = (e) => {
    const r = svg.getBoundingClientRect();
    const s = Math.max(vb.w / r.width, vb.h / r.height);
    const ox = vb.x - (r.width * s - vb.w) / 2;
    const oy = vb.y - (r.height * s - vb.h) / 2;
    return { x: ox + (e.clientX - r.left) * s, y: oy + (e.clientY - r.top) * s, s };
  };
  const zoom = (f, at) => {
    const cx = at ? at.x : vb.x + vb.w / 2;
    const cy = at ? at.y : vb.y + vb.h / 2;
    vb = { x: cx - (cx - vb.x) * f, y: cy - (cy - vb.y) * f, w: vb.w * f, h: vb.h * f };
    applyVb();
  };

  // 강조: 이웃만 또렷하게
  const neighbors = (id) => new Set([id, ...(g.out.get(id) || []), ...(g.in.get(id) || [])]);
  const highlight = (id) => {
    if (!id) { svg.classList.remove('focus'); groups.forEach((x) => x.classList.remove('on')); lines.forEach((l) => l.classList.remove('on')); return; }
    const nb = neighbors(id);
    svg.classList.add('focus');
    groups.forEach((x, k) => x.classList.toggle('on', nb.has(k)));
    lines.forEach((l) => l.classList.toggle('on', l.dataset.from === id || l.dataset.to === id));
  };

  let drag = null;
  svg.onpointerdown = (e) => {
    const grp = e.target.closest?.('.g-node');
    const p = toSvg(e);
    svg.setPointerCapture(e.pointerId);
    drag = grp
      ? { node: byId.get(grp.dataset.id), grp, start: p, moved: false }
      : { pan: true, start: p, cx: e.clientX, cy: e.clientY, vb0: { ...vb }, moved: false };
  };
  svg.onpointermove = (e) => {
    if (!drag) {
      const grp = e.target.closest?.('.g-node');
      highlight(grp ? grp.dataset.id : null);
      return;
    }
    const p = toSvg(e);
    if (Math.hypot(p.x - drag.start.x, p.y - drag.start.y) > 3 * p.s) drag.moved = true;
    if (drag.pan) {
      vb = { ...drag.vb0, x: drag.vb0.x - (e.clientX - drag.cx) * p.s, y: drag.vb0.y - (e.clientY - drag.cy) * p.s };
      applyVb();
    } else if (drag.moved) {
      drag.node.x = p.x;
      drag.node.y = p.y;
      placeNode(drag.node);
      lines.forEach((l) => { if (l.dataset.from === drag.node.id || l.dataset.to === drag.node.id) place(l); });
    }
  };
  svg.onpointerup = () => {
    if (drag && drag.node && !drag.moved) onOpen(drag.node.id);
    drag = null;
  };
  svg.onpointerleave = () => { if (!drag) highlight(null); };
  svg.onwheel = (e) => { e.preventDefault(); zoom(e.deltaY > 0 ? 1.15 : 1 / 1.15, toSvg(e)); };
  svg.onkeydown = (e) => {
    const grp = e.target.closest?.('.g-node');
    if (grp && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); onOpen(grp.dataset.id); }
  };
  svg.onfocusin = (e) => { const grp = e.target.closest?.('.g-node'); if (grp) highlight(grp.dataset.id); };

  return {
    zoomIn: () => zoom(1 / 1.25),
    zoomOut: () => zoom(1.25),
    fit: () => { vb = { ...fit }; applyVb(); },
  };
}
