// 확장앱 백그라운드: 우클릭 메뉴로 저장, 15분마다 드라이브 동기화, 팝업 요청 처리

import { syncNow } from './js/syncer.js';
import { db } from './js/db.js';
import { createNote, storable } from './js/note.js';
import { kv, bus } from './js/env.js';

const MENUS = [
  { id: 'save-selection', title: '선택한 글을 아이디어로 저장', contexts: ['selection'] },
  { id: 'save-link', title: '이 링크를 아이디어로 저장', contexts: ['link'] },
  { id: 'save-page', title: '이 페이지를 아이디어로 저장', contexts: ['page'] },
];

function setup() {
  chrome.contextMenus.removeAll(() => {
    for (const m of MENUS) chrome.contextMenus.create(m);
  });
  chrome.alarms.create('sync', { periodInMinutes: 15 });
}

chrome.runtime.onInstalled.addListener(setup);
chrome.runtime.onStartup.addListener(() => { setup(); sync(); });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'sync') sync(); });

const STATUS_TEXT = {
  ok: '드라이브와 동기화됨',
  auth: '드라이브 연결 필요',
  'no-client': '설정 필요(OAuth 클라이언트 ID)',
  offline: '오프라인 — 연결되면 올림',
  error: '동기화 오류',
};

async function sync(interactive = false) {
  const r = await syncNow({ interactive });
  const connected = await kv.get('connected');
  const warn = connected && (r.state === 'auth' || r.state === 'error');
  if (warn) {
    await chrome.action.setBadgeBackgroundColor({ color: '#dc3c3d' });
    await chrome.action.setBadgeText({ text: '!' });
  } else if ((await chrome.action.getBadgeText({})) === '!') {
    await chrome.action.setBadgeText({ text: '' });
  }
  await chrome.action.setTitle({ title: `아이디어노트 — 빠른 메모\n${STATUS_TEXT[r.state] || ''}` });
  return r;
}

async function flash() {
  await chrome.action.setBadgeBackgroundColor({ color: '#0aac23' });
  await chrome.action.setBadgeText({ text: '✓' });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 2500);
}

const linkText = (s) => String(s || '').replace(/\[/g, '(').replace(/\]/g, ')').replace(/\s+/g, ' ').trim();
const linkUrl = (u) => String(u || '').replace(/\(/g, '%28').replace(/\)/g, '%29');
const mdLink = (title, url) => `[${linkText(title || url)}](${linkUrl(url)})`;

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const pageUrl = info.pageUrl || tab?.url || '';
  const pageTitle = tab?.title || pageUrl;
  let title = '';
  let body = '';
  let source = pageUrl;
  if (info.menuItemId === 'save-selection') {
    const sel = String(info.selectionText || '').trim();
    title = sel.split('\n')[0].slice(0, 60);
    body = `${sel.split('\n').map((l) => `> ${l}`).join('\n')}\n\n출처: ${mdLink(pageTitle, pageUrl)}`;
  } else if (info.menuItemId === 'save-link') {
    const url = info.linkUrl || '';
    let short = url;
    try { const u = new URL(url); short = u.hostname + u.pathname.replace(/\/$/, ''); } catch { /* 그대로 */ }
    title = String(info.selectionText || '').trim().slice(0, 60) || short.slice(0, 60);
    body = `링크: ${url}\n\n찾은 곳: ${mdLink(pageTitle, pageUrl)}`;
    source = url;
  } else {
    title = String(pageTitle).slice(0, 80);
    body = `출처: ${mdLink(pageTitle, pageUrl)}`;
  }
  const n = createNote({ title, body, source, category: (await kv.get('lastCategory')) || '기타' });
  await db.put(storable(n));
  bus.post({ type: 'changed' });
  await flash();
  sync();
});

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type === 'sync') { sync(false).then(reply, () => reply(null)); return true; }
  if (msg?.type === 'connect') { sync(true).then(reply, () => reply(null)); return true; }
  return false;
});
