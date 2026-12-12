// 재검토 알림: 아이디어마다 '다시 볼 날'(YYYY-MM-DD)을 정해 두고, 그날이 되면 알려 준다.

const pad = (n) => String(n).padStart(2, '0');

export function dateStr(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseDate(s) {
  const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export function addDays(n, from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + n);
  return dateStr(d);
}

export function addMonths(n, from = new Date()) {
  const d = new Date(from.getFullYear(), from.getMonth() + n, from.getDate());
  if (d.getDate() !== from.getDate()) d.setDate(0); // 1월 31일 + 1달 → 2월 말
  return dateStr(d);
}

export const isDue = (n, today = dateStr()) => !!n.review && n.review <= today;

export function dueNotes(notes, today = dateStr()) {
  return notes.filter((n) => isDue(n, today)).sort((a, b) => a.review.localeCompare(b.review));
}

export function upcomingNotes(notes, today = dateStr()) {
  return notes.filter((n) => n.review && n.review > today).sort((a, b) => a.review.localeCompare(b.review));
}

const WD = ['일', '월', '화', '수', '목', '금', '토'];
export function fmtReview(s, today = dateStr()) {
  const d = parseDate(s);
  if (!d) return '';
  const t = parseDate(today);
  const diff = Math.round((d - t) / 86400000);
  const base = `${d.getFullYear() === t.getFullYear() ? '' : `${d.getFullYear()}. `}${d.getMonth() + 1}. ${d.getDate()}.(${WD[d.getDay()]})`;
  if (diff === 0) return `${base} · 오늘`;
  if (diff === 1) return `${base} · 내일`;
  if (diff > 0) return `${base} · ${diff}일 남음`;
  return `${base} · ${-diff}일 지남`;
}

// 구글 캘린더 '일정 만들기' 화면 주소(하루 종일 일정). 저장은 사용자가 캘린더 화면에서 한다.
export function calendarUrl(note, appUrl) {
  const d = parseDate(note.review);
  if (!d) return '';
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
  const ymd = (x) => `${x.getFullYear()}${pad(x.getMonth() + 1)}${pad(x.getDate())}`;
  const p = new URLSearchParams({
    action: 'TEMPLATE',
    text: `아이디어 재검토: ${note.title || '제목 없음'}`,
    dates: `${ymd(d)}/${ymd(next)}`,
    details: `아이디어노트에서 열기: ${appUrl}#/note/${encodeURIComponent(note.id)}`,
  });
  return `https://calendar.google.com/calendar/render?${p}`;
}
