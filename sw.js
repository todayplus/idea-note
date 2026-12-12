// 오프라인 캐시 — 앱 화면 파일만 저장한다(구글 로그인·드라이브 요청은 건드리지 않음).
// VERSION은 extension/build.py가 js/config.js의 APP_VERSION에 맞춰 바꿔 준다.
const VERSION = '1.2.0';
const CACHE = `idea-note-${VERSION}`;
const ASSETS = [
  './',
  './index.html',
  './app.webmanifest',
  './css/style.css',
  './js/app.js',
  './js/attach.js',
  './js/auth.js',
  './js/categories.js',
  './js/config.js',
  './js/dashboard.js',
  './js/db.js',
  './js/drive.js',
  './js/env.js',
  './js/explain.js',
  './js/graph.js',
  './js/links.js',
  './js/markdown.js',
  './js/media.js',
  './js/note.js',
  './js/review.js',
  './js/sync.js',
  './js/syncer.js',
  './js/ui.js',
  './js/zip.js',
  './icons/icon-32.png',
  './icons/icon-48.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('idea-note-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.location).pathname)) return;

  // 화면(HTML)은 새 버전을 먼저, 안 되면 저장본
  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => { const copy = res.clone(); caches.open(CACHE).then((c) => c.put('./index.html', copy)); return res; })
        .catch(() => caches.match('./index.html')),
    );
    return;
  }
  // 나머지 파일은 저장본을 먼저 보여 주고 뒤에서 새로 받아 둔다.
  e.respondWith(
    caches.match(req).then((hit) => {
      const net = fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => hit);
      return hit || net;
    }),
  );
});

// 재검토 알림을 누르면 앱을 연다(이미 열려 있으면 그 창으로)
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = e.notification.data?.url || new URL('./#/review', self.location).href;
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const win = list.find((c) => c.url.startsWith(new URL('./', self.location).href));
      if (win) { win.navigate(url).catch(() => {}); return win.focus(); }
      return self.clients.openWindow(url);
    }),
  );
});
