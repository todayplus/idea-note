// 대시보드: 요약 숫자, 상태별 보드(끌어서 상태 바꾸기), 주별 추이, 분류·태그 분포, 다시 볼 아이디어, 최근 수정

import { CATEGORIES, STATUSES, STALE_DAYS } from './config.js';
import { esc, relTime, daysSince } from './ui.js';
import { hasScores, totalScore } from './note.js';
import { dateStr, dueNotes, upcomingNotes, fmtReview } from './review.js';

const OPEN_STATUSES = STATUSES.filter((s) => s !== '완료' && s !== '보류');
const PER_COLUMN = 6;
const DAY = 86400000;

function weekStart(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); // 월요일 시작
  return x;
}

function niceMax(v) {
  if (v <= 4) return 4;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

const byUpdatedDesc = (a, b) => (b.pinned - a.pinned) || b.updated.localeCompare(a.updated);
const catTag = (c) => `<span class="cat" data-cat="${esc(c)}"><i></i>${esc(c)}</span>`;

function welcome() {
  return `
  <div class="dash">
    <section class="card welcome">
      <h1>아이디어를 한곳에</h1>
      <p>떠오른 생각을 적어 두면 구글 드라이브에 하나씩 .md 파일로 저장되고, PC와 크롬·웨일 확장앱에서도 함께 봅니다.</p>
      <ol class="steps">
        <li><b>적기</b> <span>인터넷이 없어도 기기에 먼저 저장됩니다.</span> <button type="button" class="btn primary" data-act="new">＋ 첫 아이디어 적기</button></li>
        <li><b>드라이브 연결</b> <span>구글 계정을 연결하면 내 드라이브 '아이디어노트' 폴더에 저장됩니다.</span> <button type="button" class="btn" data-act="settings">설정 열기</button></li>
        <li><b>PC·확장앱</b> <span>데스크톱용 Google Drive를 깔면 PC 폴더에서도 보이고, 확장앱으로 어디서나 바로 적을 수 있습니다.</span></li>
      </ol>
    </section>
  </div>`;
}

function tile(label, value, sub = '') {
  return `<div class="tile"><div class="tl">${label}</div><div class="tv">${value}</div><div class="ts">${sub}</div></div>`;
}

function board(notes, now) {
  const col = (st) => {
    const items = notes.filter((n) => n.status === st).sort(byUpdatedDesc);
    const cards = items.slice(0, PER_COLUMN).map((n) => `
      <div class="kcard" draggable="true" data-id="${esc(n.id)}" tabindex="0" role="button" aria-label="${esc(n.title || '제목 없음')} 열기">
        <div class="kt">${n.pinned ? '<span class="pin" aria-label="고정">★</span>' : ''}${esc(n.title || '제목 없음')}</div>
        <div class="km">${catTag(n.category)}<span>${relTime(n.updated, now)}</span></div>
      </div>`).join('');
    const more = items.length > PER_COLUMN
      ? `<button type="button" class="kmore" data-filter-status="${esc(st)}">+${items.length - PER_COLUMN}개 더 보기</button>` : '';
    return `
      <div class="kcol" data-status="${esc(st)}">
        <div class="khead"><i class="sdot" data-st="${esc(st)}"></i><b>${esc(st)}</b><span class="kcount">${items.length}</span></div>
        <div class="kbody">${cards || '<p class="kempty">여기로 끌어 놓기</p>'}${more}</div>
      </div>`;
  };
  return `<div class="board">${STATUSES.map(col).join('')}</div>`;
}

function weeklyChart(notes) {
  const start = weekStart(new Date());
  const weeks = [];
  for (let i = 11; i >= 0; i--) {
    const s = new Date(start);
    s.setDate(s.getDate() - 7 * i);
    const e = new Date(s);
    e.setDate(e.getDate() + 7);
    const count = notes.filter((n) => { const t = Date.parse(n.created); return t >= s.getTime() && t < e.getTime(); }).length;
    weeks.push({ s, count, label: i === 0 ? '이번 주' : `${s.getMonth() + 1}/${s.getDate()}` });
  }
  const max = niceMax(Math.max(...weeks.map((w) => w.count)));
  const ticks = max % 2 === 0 ? [0, max / 2, max] : [0, max];
  const total = weeks.reduce((a, w) => a + w.count, 0);
  const aria = weeks.map((w) => `${w.label} ${w.count}개`).join(', ');
  return `
    <div class="vchart" role="img" aria-label="최근 12주 새 아이디어: ${esc(aria)}">
      <div class="plot">
        ${ticks.map((t) => `<div class="gl${t === 0 ? ' base' : ''}" style="bottom:${(t / max) * 100}%"><span>${t}</span></div>`).join('')}
        <div class="cols">
          ${weeks.map((w) => `
            <div class="col" tabindex="0" data-tip="${esc(w.label === '이번 주' ? '이번 주' : w.label + ' 주')} · ${w.count}개">
              <div class="bar${w.count ? '' : ' zero'}" style="height:${(w.count / max) * 100}%"></div>
            </div>`).join('')}
        </div>
      </div>
      <div class="xl">${weeks.map((w, i) => `<span>${i % 2 === 1 ? esc(w.label) : ''}</span>`).join('')}</div>
    </div>
    <details class="tbl">
      <summary>표로 보기 <span class="muted">· 12주 합계 ${total}개</span></summary>
      <table><thead><tr><th>주 시작</th><th>새 아이디어</th></tr></thead>
      <tbody>${weeks.map((w) => `<tr><td>${w.s.getFullYear()}. ${w.s.getMonth() + 1}. ${w.s.getDate()}.${w.label === '이번 주' ? ' (이번 주)' : ''}</td><td>${w.count}</td></tr>`).join('')}</tbody></table>
    </details>`;
}

function hbars(rows, kind) {
  if (!rows.length) return '<p class="muted small empty">아직 없습니다.</p>';
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return `<ul class="hbars">${rows.map(([name, v]) => `
    <li><button type="button" class="hrow" data-filter-${kind}="${esc(name)}" data-tip="${esc(kind === 'tag' ? '#' + name : name)} · ${v}개 — 눌러서 목록 보기">
      <span class="hl">${kind === 'cat' ? catTag(name) : `<span class="tag">#${esc(name)}</span>`}</span>
      <span class="ht"><span class="hb"${kind === 'cat' ? ` data-cat="${esc(name)}"` : ''} style="width:${v ? Math.max(1.5, (v / max) * 100) : 0}%"></span></span>
      <span class="hv">${v}</span>
    </button></li>`).join('')}</ul>`;
}

// 우선순위 2×2: 세로 = 가치(특허성·시장성 평균), 가로 = 실현성. 3점 이상이면 '높음'
const QUADS = [
  { key: 'big', title: '크게 준비', desc: '가치는 높지만 실현이 어려움 — 단계를 나눠 준비', test: (v, f) => v >= 3 && f < 3 },
  { key: 'go', title: '바로 추진', desc: '가치도 높고 실현도 쉬움', test: (v, f) => v >= 3 && f >= 3 },
  { key: 'later', title: '보류 후보', desc: '가치·실현성 모두 낮음', test: (v, f) => v < 3 && f < 3 },
  { key: 'quick', title: '가볍게 시도', desc: '가치는 낮지만 쉽게 해 볼 수 있음', test: (v, f) => v < 3 && f >= 3 },
];

function matrix(notes) {
  const scored = notes.filter(hasScores);
  const unscored = notes.length - scored.length;
  const more = unscored
    ? `<p class="unscored">점수를 매기지 않은 아이디어 ${unscored}개 · <button type="button" data-filter-status="!unscored">목록 보기</button></p>` : '';
  if (!scored.length) {
    return `<p class="muted small empty">아이디어 편집 화면의 <b>평가</b>에서 특허성·시장성·실현성을 1~5점으로 매기면, 여기에서 네 칸으로 나눠 우선순위를 보여 줍니다.</p>${more}`;
  }
  const cell = (q) => {
    const items = scored
      .filter((n) => q.test((n.scores.patent + n.scores.market) / 2, n.scores.feasibility))
      .sort((a, b) => totalScore(b) - totalScore(a) || b.updated.localeCompare(a.updated));
    return `<div class="quad ${q.key}">
      <div class="qh"><b>${q.title}</b><span class="qn">${items.length}개</span></div>
      <p class="qd">${q.desc}</p>
      <ul class="qlist">${items.slice(0, 5).map((n) => `
        <li><button type="button" data-id="${esc(n.id)}" data-tip="특허성 ${n.scores.patent} · 시장성 ${n.scores.market} · 실현성 ${n.scores.feasibility}">
          <span class="qt">${esc(n.title || '제목 없음')}</span><span class="qs">${n.scores.patent}·${n.scores.market}·${n.scores.feasibility}</span>
        </button></li>`).join('')}</ul>
      ${items.length > 5 ? `<p class="qmore">+${items.length - 5}개 더</p>` : ''}
    </div>`;
  };
  return `<div class="matrix-wrap">
      <div class="axis-y">가치(특허성·시장성 평균) →</div>
      <div class="matrix">${QUADS.map(cell).join('')}</div>
      <div class="axis-x">실현성 →</div>
    </div>
    <p class="muted small">숫자는 특허성·시장성·실현성 점수입니다. 칸 안에서는 합계가 높은 순입니다.</p>${more}`;
}

function miniList(arr, empty, now, showAge = false) {
  if (!arr.length) return `<p class="muted small empty">${empty}</p>`;
  return `<ul class="mini">${arr.slice(0, 6).map((n) => `
    <li><button type="button" data-id="${esc(n.id)}">
      <span class="mt">${esc(n.title || '제목 없음')}</span>
      <span class="mm">${catTag(n.category)}<span>${esc(n.status)}</span><span${n._due ? ' class="due-tag"' : ''}>${n._due ? `재검토 ${fmtReview(n.review)}` : showAge ? `${daysSince(n.updated, now)}일째 그대로` : relTime(n.updated, now)}</span></span>
    </button></li>`).join('')}</ul>`;
}

export function renderDashboard(root, notes, h) {
  const now = Date.now();
  if (!notes.length) {
    root.innerHTML = welcome();
  } else {
    const ws = weekStart(new Date()).getTime();
    const thisWeek = notes.filter((n) => Date.parse(n.created) >= ws).length;
    const lastWeek = notes.filter((n) => { const t = Date.parse(n.created); return t >= ws - 7 * DAY && t < ws; }).length;
    const diff = thisWeek - lastWeek;
    const doing = notes.filter((n) => n.status === '진행').length;
    const done = notes.filter((n) => n.status === '완료').length;
    const today = dateStr();
    const due = dueNotes(notes, today);
    const upcoming = upcomingNotes(notes, today);
    const dueIds = new Set(due.map((n) => n.id));
    const stale = notes
      .filter((n) => !dueIds.has(n.id) && OPEN_STATUSES.includes(n.status) && daysSince(n.updated, now) >= STALE_DAYS)
      .sort((a, b) => a.updated.localeCompare(b.updated));
    const revisit = [...due.map((n) => ({ ...n, _due: true })), ...stale];
    const recent = [...notes].sort((a, b) => b.updated.localeCompare(a.updated));

    const baseCats = h.categories || CATEGORIES;
    const catCount = new Map(baseCats.map((c) => [c, 0]));
    const tagCount = new Map();
    for (const n of notes) {
      catCount.set(n.category, (catCount.get(n.category) || 0) + 1);
      for (const t of n.tags) tagCount.set(t, (tagCount.get(t) || 0) + 1);
    }
    const cats = [...catCount].filter(([c, v]) => baseCats.includes(c) || v > 0);
    const tags = [...tagCount].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko')).slice(0, 8);

    root.innerHTML = `
    <div class="dash">
      <div class="tiles">
        ${tile('전체 아이디어', notes.length, `완료 ${done}개`)}
        ${tile('이번 주 새 아이디어', thisWeek, diff === 0 ? '지난주와 같음' : `지난주보다 ${Math.abs(diff)}개 ${diff > 0 ? '많음' : '적음'}`)}
        ${tile('진행 중', doing, `검토 ${notes.filter((n) => n.status === '검토').length}개 · 보류 ${notes.filter((n) => n.status === '보류').length}개`)}
        ${tile('재검토할 아이디어', due.length, `예정 ${upcoming.length}개 · ${STALE_DAYS}일 넘게 그대로 ${stale.length}개`)}
      </div>

      <section class="card">
        <header class="card-head"><h2>상태별 보드</h2><p class="muted small">카드를 다른 칸으로 끌어 놓으면 상태가 바뀝니다</p></header>
        ${board(notes, now)}
      </section>

      <section class="card">
        <header class="card-head"><h2>우선순위 2×2</h2><p class="muted small">점수를 매긴 아이디어를 가치와 실현성으로 나눴습니다</p></header>
        ${matrix(notes)}
      </section>

      <div class="grid2">
        <section class="card">
          <header class="card-head"><h2>주별 새 아이디어</h2><p class="muted small">최근 12주 · 작성일 기준</p></header>
          ${weeklyChart(notes)}
        </section>
        <section class="card">
          <header class="card-head"><h2>분류별 아이디어</h2><p class="muted small">막대를 누르면 그 분류만 봅니다</p></header>
          ${hbars(cats, 'cat')}
        </section>
      </div>

      <div class="grid3">
        <section class="card">
          <header class="card-head"><h2>많이 쓴 태그</h2></header>
          ${hbars(tags, 'tag')}
        </section>
        <section class="card">
          <header class="card-head"><h2>다시 볼 아이디어</h2><p class="muted small">재검토 날짜가 됐거나, 완료·보류 전인데 ${STALE_DAYS}일 넘게 손대지 않은 것</p></header>
          ${miniList(revisit, '지금 다시 볼 아이디어가 없습니다.', now, true)}
          ${due.length ? `<p class="unscored"><button type="button" data-filter-status="!review">재검토할 것만 목록으로 보기</button></p>` : ''}
        </section>
        <section class="card">
          <header class="card-head"><h2>최근 수정</h2></header>
          ${miniList(recent, '아직 없습니다.', now)}
        </section>
      </div>
    </div>`;
  }

  // 이벤트(다시 그릴 때마다 덮어쓰므로 중복되지 않음)
  root.onclick = (e) => {
    const t = e.target.closest('[data-id],[data-act],[data-filter-status],[data-filter-cat],[data-filter-tag]');
    if (!t || !root.contains(t)) return;
    if (t.dataset.act === 'new') h.onNew();
    else if (t.dataset.act === 'settings') h.onSettings();
    else if (t.dataset.id) h.onOpen(t.dataset.id);
    else if (t.dataset.filterStatus) h.onFilter({ status: t.dataset.filterStatus });
    else if (t.dataset.filterCat) h.onFilter({ cat: t.dataset.filterCat });
    else if (t.dataset.filterTag) h.onFilter({ tag: t.dataset.filterTag });
  };
  root.onkeydown = (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('.kcard')) {
      e.preventDefault();
      h.onOpen(e.target.dataset.id);
    }
  };
  const clear = () => root.querySelectorAll('.dragging,.over').forEach((x) => x.classList.remove('dragging', 'over'));
  root.ondragstart = (e) => {
    const c = e.target.closest?.('.kcard');
    if (!c) return;
    e.dataTransfer.setData('text/plain', c.dataset.id);
    e.dataTransfer.effectAllowed = 'move';
    c.classList.add('dragging');
  };
  root.ondragend = clear;
  root.ondragover = (e) => {
    const col = e.target.closest?.('.kcol');
    if (!col) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    root.querySelectorAll('.kcol.over').forEach((x) => x !== col && x.classList.remove('over'));
    col.classList.add('over');
  };
  root.ondrop = (e) => {
    const col = e.target.closest?.('.kcol');
    if (!col) return;
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    clear();
    if (id) h.onSetStatus(id, col.dataset.status);
  };
}
