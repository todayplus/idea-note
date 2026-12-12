// 동기화·파일 형식 점검 — 가짜 드라이브와 메모리 저장소로 실제 동기화 엔진을 돌려 본다.
//   node tests/sync.test.mjs
import assert from 'node:assert/strict';
import { createSyncEngine } from '../js/sync.js';
import { createNote, toMarkdown, fromMarkdown, fileName, normalize } from '../js/note.js';
import { renderMarkdown } from '../js/markdown.js';
import { extractLinks, linkGraph, renameLinks } from '../js/links.js';
import { addMonths, addDays, isDue, calendarUrl, fmtReview } from '../js/review.js';
import { kiprisUrl, ideaBrief } from '../js/explain.js';
import { attachmentFile, totalScore } from '../js/note.js';
import { createDrive, DriveError } from '../js/drive.js';

// ---------- 가짜 드라이브 ----------
function fakeDrive() {
  let clock = Date.parse('2026-12-01T00:00:00.000Z');
  const tick = () => new Date((clock += 1000)).toISOString();
  const files = new Map(); // id -> {id,name,parent,content,modifiedTime,trashed,appProperties,folder}
  let seq = 0;
  const api = {
    files, calls: [],
    async getMeta(id) {
      const f = files.get(id);
      if (!f) throw new DriveError(404, 'not found');
      return { id, name: f.name, trashed: !!f.trashed };
    },
    async findOrCreateFolder(name) {
      const found = [...files.values()].find((f) => f.folder && f.name === name && !f.trashed);
      if (found) return { id: found.id, name };
      const id = 'F' + ++seq;
      files.set(id, { id, name, folder: true, modifiedTime: tick() });
      return { id, name };
    },
    async listFolder(folderId) {
      return [...files.values()]
        .filter((f) => !f.folder && f.parent === folderId && !f.trashed && /\.md$/.test(f.name))
        .map((f) => ({ id: f.id, name: f.name, modifiedTime: f.modifiedTime, appProperties: f.appProperties }));
    },
    async download(id) { return files.get(id).content; },
    async findFile(parent, name) {
      const f = [...files.values()].find((x) => !x.folder && x.parent === parent && x.name === name && !x.trashed);
      return f ? { id: f.id, name: f.name, modifiedTime: f.modifiedTime } : null;
    },
    async create(parent, name, content, appProperties) {
      const id = 'f' + ++seq;
      const f = { id, name, parent, content, appProperties, modifiedTime: tick() };
      files.set(id, f);
      api.calls.push(['create', name]);
      return { id, name, modifiedTime: f.modifiedTime };
    },
    async update(id, name, content) {
      const f = files.get(id);
      if (!f || f.trashed) throw new DriveError(404, 'not found');
      Object.assign(f, { name, content, modifiedTime: tick() });
      api.calls.push(['update', name]);
      return { id, name, modifiedTime: f.modifiedTime };
    },
    async trash(id) {
      const f = files.get(id);
      if (!f) throw new DriveError(404, 'not found');
      f.trashed = true; f.modifiedTime = tick();
    },
    // PC에서 메모장으로 고친 것처럼(앱을 거치지 않음)
    pcEdit(id, fn) { const f = files.get(id); f.content = fn(f.content); f.modifiedTime = tick(); },
  };
  return api;
}

function memStore() {
  const m = new Map();
  const clone = (x) => (x ? structuredClone(x) : x);
  return {
    m,
    async all() { return [...m.values()].map(clone); },
    async get(id) { return clone(m.get(id)); },
    async put(n) { m.set(n.id, clone(n)); },
    async putMany(a) { for (const n of a) m.set(n.id, clone(n)); },
    async remove(id) { m.delete(id); },
  };
}
function memKv() { const m = new Map(); return { async get(k) { return m.get(k); }, async set(k, v) { m.set(k, v); } }; }

function device(drive) {
  const store = memStore();
  const kv = memKv();
  const engine = createSyncEngine({ store, drive, kv, folderName: '아이디어노트' });
  return { store, kv, sync: () => engine.run() };
}
async function edit(dev, id, patch) {
  const n = await dev.store.get(id);
  await dev.store.put({ ...n, ...patch, updated: new Date(Date.parse(n.updated) + 5000).toISOString(), dirty: true, rev: (n.rev || 0) + 1 });
}
const visible = async (dev) => (await dev.store.all()).filter((n) => !n.deleted);

let passed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('  ✓', name); }
  catch (e) { console.error('  ✗', name); throw e; }
}

console.log('파일 형식');
await test('.md 저장 후 다시 읽으면 같은 내용', async () => {
  const n = createNote({
    title: '제목: "따옴표" \\ 역슬래시', body: '# 본문\n\n- 목록\n\n끝 줄\n', category: '특허', status: '검토',
    tags: ['AI', '흡입 모듈'], pinned: true, source: 'https://example.com/a?b=1',
  });
  const p = fromMarkdown(toMarkdown(n));
  for (const k of ['id', 'title', 'body', 'category', 'status', 'source', 'created', 'updated']) assert.equal(p[k], n[k], k);
  assert.deepEqual(p.tags, n.tags);
  assert.equal(p.pinned, true);
});
await test('윈도우 줄바꿈·BOM·손으로 쓴 YAML도 읽는다', async () => {
  const t = '﻿---\r\ntitle: 손으로 쓴 제목\r\ntags: [특허, 앱]\r\nstatus: 진행\r\n---\r\n\r\n본문 한 줄\r\n';
  const p = normalize(fromMarkdown(t));
  assert.equal(p.title, '손으로 쓴 제목');
  assert.deepEqual(p.tags, ['특허', '앱']);
  assert.equal(p.status, '진행');
  assert.equal(p.body, '본문 한 줄');
});
await test('머리말 없는 .md는 첫 # 줄을 제목으로', async () => {
  const p = fromMarkdown('# 그냥 메모\n\n내용', 'fallback');
  assert.equal(p.title, '그냥 메모');
  assert.equal(p.body, '내용');
});
await test('파일 이름에서 윈도우 금지 문자 제거', async () => {
  const name = fileName({ id: 'nabcdef123456', title: 'A/B: C?* "D" <E>|.' });
  assert.equal(name, 'A B C D E_123456.md');
  assert.equal(fileName({ id: 'n1234567890', title: '' }), '제목 없음_567890.md');
});
await test('마크다운 미리보기는 HTML을 그대로 실행하지 않는다', async () => {
  const html = renderMarkdown('<img src=x onerror=alert(1)> **굵게** [링크](https://a.com) [나쁜](javascript:alert(1))\n- [x] 완료');
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
  assert.ok(html.includes('<strong>굵게</strong>'));
  assert.ok(html.includes('href="https://a.com"'));
  assert.ok(!html.includes('href="javascript'));
  assert.ok(html.includes('checked'));
});

console.log('동기화');
const drive = fakeDrive();
const A = device(drive);
const B = device(drive);
let idX;
await test('기기 A의 새 아이디어 3개가 드라이브에 파일로 올라간다', async () => {
  for (const t of ['첫째', '둘째', '셋째']) {
    const n = createNote({ title: t, body: t + ' 내용', category: '앱' });
    if (t === '첫째') idX = n.id;
    await A.store.put(n);
  }
  const s = await A.sync();
  assert.equal(s.pushed, 3);
  const files = await drive.listFolder(await A.kv.get('folderId'));
  assert.equal(files.length, 3);
  assert.ok(files.every((f) => /_[a-z0-9]{6}\.md$/.test(f.name)));
  assert.ok((await A.store.all()).every((n) => !n.dirty && n.fileId));
});
await test('기기 B가 처음 연결하면 3개를 모두 받는다', async () => {
  const s = await B.sync();
  assert.equal(s.pulled, 3);
  const b = await B.store.get(idX);
  assert.equal(b.title, '첫째');
  assert.equal(b.category, '앱');
});
await test('B에서 고친 내용이 A로 온다(제목이 바뀌면 파일 이름도 바뀜)', async () => {
  await edit(B, idX, { title: '첫째(수정)', status: '진행' });
  assert.equal((await B.sync()).pushed, 1);
  assert.equal((await A.sync()).pulled, 1);
  const a = await A.store.get(idX);
  assert.equal(a.title, '첫째(수정)');
  assert.equal(a.status, '진행');
  assert.ok([...drive.files.values()].some((f) => f.name.startsWith('첫째(수정)_')));
});
await test('변경이 없으면 아무것도 주고받지 않는다', async () => {
  const s = await A.sync();
  assert.deepEqual(s, { pulled: 0, pushed: 0, removed: 0, conflicts: 0, trashed: 0, settings: 0 });
});
await test('PC에서 메모장으로 고친 파일도 반영된다(수정 시각은 드라이브 기준)', async () => {
  const a = await A.store.get(idX);
  drive.pcEdit(a.fileId, (c) => c.replace('첫째 내용', '첫째 내용\nPC에서 추가한 줄'));
  assert.equal((await A.sync()).pulled, 1);
  const a2 = await A.store.get(idX);
  assert.ok(a2.body.includes('PC에서 추가한 줄'));
  assert.equal(a2.updated, drive.files.get(a.fileId).modifiedTime);
});
await test('양쪽에서 같은 아이디어를 고치면 충돌 사본이 생기고 둘 다 남는다', async () => {
  await B.sync();
  await edit(A, idX, { body: 'A가 쓴 내용' });
  await edit(B, idX, { body: 'B가 쓴 내용' });
  await B.sync();
  const s = await A.sync();
  assert.equal(s.conflicts, 1);
  const all = await visible(A);
  const orig = all.find((n) => n.id === idX);
  const copy = all.find((n) => n.title.endsWith('(충돌 사본)'));
  assert.equal(orig.body, 'B가 쓴 내용');
  assert.equal(copy.body, 'A가 쓴 내용');
  await B.sync();
  assert.equal((await visible(B)).length, 4);
});
await test('A에서 지우면 드라이브 휴지통으로 가고 B에서도 사라진다', async () => {
  const victim = (await visible(A)).find((n) => n.title === '둘째');
  await A.store.put({ ...victim, deleted: true, dirty: true });
  assert.equal((await A.sync()).removed, 1);
  assert.ok(drive.files.get(victim.fileId).trashed);
  assert.equal((await B.sync()).removed, 1);
  assert.equal(await B.store.get(victim.id), undefined);
});
await test('올리는 사이에 또 고치면 다음 동기화 때 다시 올린다', async () => {
  const n = (await visible(A)).find((x) => x.title === '셋째');
  const realUpdate = drive.update;
  drive.update = async (...args) => { await edit(A, n.id, { body: '올리는 중에 고침' }); return realUpdate(...args); };
  await edit(A, n.id, { body: '첫 수정' });
  await A.sync();
  drive.update = realUpdate;
  const after = await A.store.get(n.id);
  assert.equal(after.dirty, true, '아직 올릴 것이 남아 있어야 함');
  await A.sync();
  assert.ok(drive.files.get(after.fileId).content.includes('올리는 중에 고침'));
});
await test('기기에서 고치는 중에 드라이브에서 지워졌으면 새 파일로 다시 올린다', async () => {
  const n = (await visible(B)).find((x) => x.title === '셋째');
  await edit(B, n.id, { body: 'B의 미저장 수정' });
  drive.files.get(n.fileId).trashed = true;
  await B.sync();
  const after = await B.store.get(n.id);
  assert.ok(after.fileId && after.fileId !== n.fileId);
  assert.ok(drive.files.get(after.fileId).content.includes('B의 미저장 수정'));
});
await test('폴더를 통째로 지워도 기기 아이디어는 새 폴더로 다시 올라간다', async () => {
  const oldFolder = await A.kv.get('folderId');
  drive.files.get(oldFolder).trashed = true;
  const before = (await visible(A)).length;
  await A.sync();
  const newFolder = await A.kv.get('folderId');
  assert.notEqual(newFolder, oldFolder);
  assert.equal((await visible(A)).length, before);
  assert.equal((await drive.listFolder(newFolder)).length, before);
});
await test('같은 기기에서 동시에 불러도 한 번씩만 올린다', async () => {
  const C = device(drive);
  await C.store.put(createNote({ title: '동시 저장' }));
  await Promise.all([C.sync(), C.sync(), C.sync()]);
  assert.equal(drive.calls.filter(([op, name]) => op === 'create' && name.startsWith('동시 저장_')).length, 1);
});

console.log('드라이브 API 호출');
await test('업로드 요청이 multipart 형식이고 토큰이 붙는다', async () => {
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, init });
    return new Response(JSON.stringify({ id: 'x1', name: 'a.md', modifiedTime: '2026-12-12T00:00:00.000Z' }), { status: 200 });
  };
  const d = createDrive(async () => 'TOKEN', fakeFetch);
  await d.create('FOLDER', '가.md', '---\ntitle: "가"\n---\n\n본문\n', { noteId: 'n1' });
  const { url, init } = seen[0];
  assert.ok(url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart'));
  assert.equal(init.headers.Authorization, 'Bearer TOKEN');
  assert.match(init.headers['Content-Type'], /^multipart\/related; boundary=/);
  const meta = JSON.parse(init.body.split('\r\n\r\n')[1].split('\r\n')[0]);
  assert.deepEqual(meta, { name: '가.md', parents: ['FOLDER'], mimeType: 'text/markdown', appProperties: { noteId: 'n1' } });
});
await test('401이면 DriveError(401), 토큰이 없으면 요청하지 않는다', async () => {
  const d = createDrive(async () => 'T', async () => new Response('{"error":{"message":"Invalid Credentials"}}', { status: 401 }));
  await assert.rejects(d.listFolder('F'), (e) => e.status === 401);
  let called = false;
  const d2 = createDrive(async () => null, async () => { called = true; });
  await assert.rejects(d2.listFolder('F'), (e) => e.status === 401);
  assert.equal(called, false);
});

await test('첨부 올리기: 5MB 이하는 multipart 한 번, 큰 파일은 이어올리기(Location 주소로 PUT)', async () => {
  const seen = [];
  const fakeFetch = async (url, init) => {
    seen.push({ url, init });
    if (String(url).includes('uploadType=resumable')) return new Response('', { status: 200, headers: { Location: 'https://upload.example/session1' } });
    return new Response(JSON.stringify({ id: 'B1', name: 'x', modifiedTime: 't' }), { status: 200 });
  };
  const d = createDrive(async () => 'TOKEN', fakeFetch);
  const small = new Blob([new Uint8Array(10)], { type: 'image/png' });
  assert.equal((await d.uploadFile('P', 'a.png', small, 'image/png', { noteId: 'n' })).id, 'B1');
  const body = await seen[0].init.body.text();
  assert.ok(body.includes('"parents":["P"]') && body.includes('Content-Type: image/png'));
  const big = new Blob([new Uint8Array(6 * 1024 * 1024)], { type: 'application/pdf' });
  await d.uploadFile('P', 'b.pdf', big, 'application/pdf');
  assert.equal(seen[1].init.headers['X-Upload-Content-Length'], String(big.size));
  assert.equal(seen[2].url, 'https://upload.example/session1');
  assert.equal(seen[2].init.method, 'PUT');
  assert.equal(seen[2].init.body.size, big.size);
});

console.log('추가 기능(1.1)');
await test('점수·재검토일·특허 양식(여러 줄)·첨부가 .md에 저장되고 다시 읽힌다', async () => {
  const n = createNote({
    title: '흡입 모듈', body: '본문',
    scores: { patent: 4, market: 3, feasibility: 5 }, review: '2027-01-15',
    patent: { problem: '첫 줄\n\n  들여쓴 둘째 줄\n---', solution: '한 줄 구성', effect: '', keywords: ['항균', '흡입'] },
    attachments: [{ id: 'a1b2c3d4', name: '스케치.png', file: '첨부/x_y_스케치.png', mime: 'image/png', size: 1234, fileId: 'F9' }],
  });
  const md = toMarkdown(n);
  assert.ok(md.includes('patent_problem: |-\n  첫 줄\n\n    들여쓴 둘째 줄\n  ---'));
  const p = normalize(fromMarkdown(md));
  assert.deepEqual(p.scores, { patent: 4, market: 3, feasibility: 5 });
  assert.equal(p.review, '2027-01-15');
  assert.equal(p.patent.problem, '첫 줄\n\n  들여쓴 둘째 줄\n---');
  assert.equal(p.patent.solution, '한 줄 구성');
  assert.deepEqual(p.patent.keywords, ['항균', '흡입']);
  assert.equal(p.attachments[0].fileId, 'F9');
  assert.equal(p.body, '본문');
  assert.equal(totalScore(p), 12);
});
await test('추가 필드가 비어 있으면 .md에 적지 않는다', async () => {
  const md = toMarkdown(createNote({ title: 't' }));
  for (const k of ['scores:', 'review:', 'patent_', 'attachments:']) assert.ok(!md.includes(k), k);
});
await test('첨부 파일 이름은 윈도우에서 쓸 수 있게 바꾼다', async () => {
  assert.equal(attachmentFile('nabc123456', 'a00001234', '내 사진 (1)?.jpg'), '첨부/123456_1234_내_사진__1__.jpg');
});
await test('[[제목]] 연결: 추출, 별칭, 들어오는 연결, 없는 제목', async () => {
  assert.deepEqual(extractLinks('a [[흡입 모듈]] b [[필터|필터 교체]] [[흡입 모듈]]'), ['흡입 모듈', '필터']);
  const A = { id: 'A', title: '흡입 모듈', body: '[[필터]]와 [[없는 것]]', updated: '1' };
  const B = { id: 'B', title: '필터', body: '[[흡입  모듈]] 참고', updated: '1' };
  const g = linkGraph([A, B]);
  assert.deepEqual([...g.out.get('A')], ['B']);
  assert.deepEqual([...g.in.get('A')], ['B']);
  assert.deepEqual(g.missing.get('A'), ['없는 것']);
  assert.equal(g.edges.length, 2);
});
await test('제목을 바꾸면 [[옛 제목]]도 바뀐다(별칭 유지)', async () => {
  assert.equal(renameLinks('x [[필터]] y [[필터|교체]] [[필터링]]', '필터', '필터 카트리지'),
    'x [[필터 카트리지]] y [[필터 카트리지|교체]] [[필터링]]');
});
await test('재검토 날짜 계산과 캘린더 주소', async () => {
  assert.equal(addMonths(1, new Date(2027, 0, 31)), '2027-02-28');
  assert.equal(addDays(7, new Date(2026, 11, 28)), '2027-01-04');
  assert.ok(isDue({ review: '2026-12-12' }, '2026-12-12'));
  assert.ok(!isDue({ review: '2026-12-13' }, '2026-12-12'));
  assert.equal(fmtReview('2026-12-10', '2026-12-12'), '12. 10.(목) · 2일 지남');
  const u = new URL(calendarUrl({ id: 'n1', title: '필터', review: '2027-01-15' }, 'https://todayplus.github.io/idea-note/'));
  assert.equal(u.searchParams.get('dates'), '20270115/20270116');
  assert.ok(u.searchParams.get('details').includes('#/note/n1'));
});
await test('KIPRIS 검색식과 아이디어 설명서', async () => {
  const u = new URL(kiprisUrl(['항균 필터', '흡입']));
  assert.equal(u.searchParams.get('expression'), '항균*필터*흡입');
  assert.equal(u.searchParams.get('queryText'), '항균 필터 흡입');
  assert.equal(new URL(kiprisUrl(['(필터+마스크)', '흡입'])).searchParams.get('expression'), '(필터+마스크)*흡입');
  const md = ideaBrief(normalize({ id: 'n1', title: '흡입 모듈', body: '메모', patent: { problem: '과제', keywords: ['a'] }, scores: { patent: 4 } }), [{ title: '필터' }]);
  for (const t of ['# 아이디어 설명서 — 흡입 모듈', '## 2. 해결하려는 과제\n\n과제', '## 7. 관련 아이디어', '- 필터', '특허성 4']) assert.ok(md.includes(t), t);
});
await test('첨부는 아이디어보다 먼저 올라가고, .md에 드라이브 파일 ID가 적힌다', async () => {
  const drive2 = fakeDrive();
  const uploaded = [];
  const store = memStore();
  const kv = memKv();
  const attachments = {
    async upload(note) {
      const ids = {};
      for (const a of note.attachments) if (!a.fileId) { ids[a.id] = 'BIN-' + a.id; uploaded.push(a.id); }
      return ids;
    },
  };
  const engine = createSyncEngine({ store, drive: drive2, kv, folderName: '아이디어노트', attachments });
  const n = createNote({ title: '첨부 있음', attachments: [{ id: 'att1', name: 'a.png', mime: 'image/png', size: 1 }] });
  await store.put(n);
  await engine.run();
  assert.deepEqual(uploaded, ['att1']);
  const saved = await store.get(n.id);
  assert.equal(saved.attachments[0].fileId, 'BIN-att1');
  const file = [...drive2.files.values()].find((f) => f.name.startsWith('첨부 있음_'));
  assert.ok(file.content.includes('"fileId":"BIN-att1"'));
  await engine.run();
  assert.deepEqual(uploaded, ['att1'], '두 번 올리지 않음');
});
await test('지운 첨부 파일은 대기열에 있다가 드라이브 휴지통으로 간다', async () => {
  const drive2 = fakeDrive();
  const D = device(drive2);
  await D.store.put(createNote({ title: 'x' }));
  await D.sync();
  const f = await drive2.create(await D.kv.get('folderId'), 'pic.png', 'bin', {});
  await D.kv.set('trashQueue', [f.id, 'gone-already']);
  const s = await D.sync();
  assert.equal(s.trashed, 2);
  assert.ok(drive2.files.get(f.id).trashed);
  assert.deepEqual(await D.kv.get('trashQueue'), []);
});

await test('추가한 분류는 설정 파일로 다른 기기에 전해지고, 양쪽에서 추가하면 합쳐진다', async () => {
  const drive3 = fakeDrive();
  const P = device(drive3);
  const Q = device(drive3);
  await P.kv.set('settings', { categories: ['연구'], dirty: true, rev: 1 });
  await P.sync();
  const file = [...drive3.files.values()].find((f) => f.name === '_아이디어노트설정.json');
  assert.ok(file && JSON.parse(file.content).categories.includes('연구'));
  assert.equal((await P.kv.get('settings')).dirty, false);
  const sq = await Q.sync();
  assert.equal(sq.settings, 1);
  assert.deepEqual((await Q.kv.get('settings')).categories, ['연구']);
  // 양쪽에서 동시에 추가
  await P.kv.set('settings', { ...(await P.kv.get('settings')), categories: ['연구', '강의'], dirty: true, rev: 2 });
  await Q.kv.set('settings', { ...(await Q.kv.get('settings')), categories: ['연구', '투자'], dirty: true, rev: 2 });
  await P.sync();
  await Q.sync();
  await P.sync();
  assert.deepEqual([...(await Q.kv.get('settings')).categories].sort(), ['강의', '연구', '투자']);
  assert.deepEqual([...(await P.kv.get('settings')).categories].sort(), ['강의', '연구', '투자']);
  assert.equal((await P.sync()).settings, 0, '더 바뀐 것이 없으면 그대로');
});

console.log(`\n모두 통과: ${passed}개`);
