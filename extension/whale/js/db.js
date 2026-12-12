// 기기 안 저장소(IndexedDB) — 인터넷이 없어도 먼저 여기에 저장하고, 연결되면 드라이브로 올린다.

const NAME = 'idea-note';
const VERSION = 1;
let opening = null;

function open() {
  if (!opening) {
    opening = new Promise((resolve, reject) => {
      const r = indexedDB.open(NAME, VERSION);
      r.onupgradeneeded = () => {
        const d = r.result;
        if (!d.objectStoreNames.contains('notes')) d.createObjectStore('notes', { keyPath: 'id' });
      };
      r.onsuccess = () => {
        const d = r.result;
        d.onversionchange = () => { d.close(); opening = null; };
        resolve(d);
      };
      r.onerror = () => { opening = null; reject(r.error); };
    });
  }
  return opening;
}

const ask = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
const done = (tx) => new Promise((resolve, reject) => {
  tx.oncomplete = () => resolve();
  tx.onerror = () => reject(tx.error);
  tx.onabort = () => reject(tx.error);
});

export const db = {
  async all() {
    const d = await open();
    return ask(d.transaction('notes').objectStore('notes').getAll());
  },
  async get(id) {
    const d = await open();
    return ask(d.transaction('notes').objectStore('notes').get(id));
  },
  async put(note) {
    const d = await open();
    const tx = d.transaction('notes', 'readwrite');
    tx.objectStore('notes').put(note);
    return done(tx);
  },
  async putMany(notes) {
    const d = await open();
    const tx = d.transaction('notes', 'readwrite');
    const s = tx.objectStore('notes');
    for (const n of notes) s.put(n);
    return done(tx);
  },
  async remove(id) {
    const d = await open();
    const tx = d.transaction('notes', 'readwrite');
    tx.objectStore('notes').delete(id);
    return done(tx);
  },
};
