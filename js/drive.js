// 구글 드라이브 REST API(v3) — 이 앱이 쓰는 것만 얇게 감쌌다.

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const FIELDS = 'id,name,modifiedTime,trashed,appProperties';

export class DriveError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const qs = (s) => String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");

function multipart(meta, content, mime = 'text/markdown') {
  const b = 'idea' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  const body =
    `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
    `--${b}\r\nContent-Type: ${mime}; charset=UTF-8\r\n\r\n${content}\r\n` +
    `--${b}--`;
  return { body, type: `multipart/related; boundary=${b}` };
}

/**
 * @param {() => Promise<string|null>} getToken  유효한 액세스 토큰을 돌려주는 함수
 * @param {typeof fetch} [fetchImpl]
 */
export function createDrive(getToken, fetchImpl = (...a) => globalThis.fetch(...a)) {
  async function call(url, init = {}, tries = 3) {
    const token = await getToken();
    if (!token) throw new DriveError(401, '구글 드라이브 연결이 필요합니다');
    let res;
    try {
      res = await fetchImpl(url, { ...init, headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` } });
    } catch {
      throw new DriveError(0, '네트워크에 연결할 수 없습니다');
    }
    if (res.ok) return res;
    let msg = '';
    try { msg = (await res.json()).error?.message || ''; } catch { /* 본문 없음 */ }
    const rate = res.status === 429 || (res.status === 403 && /rate limit/i.test(msg));
    if ((rate || res.status >= 500) && tries > 1) {
      await sleep((4 - tries) * 1500 + 500);
      return call(url, init, tries - 1);
    }
    throw new DriveError(res.status, msg || `드라이브 오류 (${res.status})`);
  }

  return {
    async about() {
      return (await call(`${API}/about?fields=user(emailAddress,displayName)`)).json();
    },

    async getMeta(id, fields = 'id,name,trashed') {
      return (await call(`${API}/files/${encodeURIComponent(id)}?fields=${fields}`)).json();
    },

    // 이름이 같은 폴더가 있으면(이 앱이 만든 것만 보임) 가장 오래된 것을 쓰고, 없으면 만든다.
    async findOrCreateFolder(name, parentId = null) {
      const p = new URLSearchParams({
        q: `name='${qs(name)}' and mimeType='${FOLDER_MIME}' and trashed=false${parentId ? ` and '${qs(parentId)}' in parents` : ''}`,
        fields: 'files(id,name,createdTime)',
        orderBy: 'createdTime',
        spaces: 'drive',
      });
      const j = await (await call(`${API}/files?${p}`)).json();
      if (j.files && j.files.length) return j.files[0];
      const res = await call(`${API}/files?fields=id,name`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify(parentId ? { name, mimeType: FOLDER_MIME, parents: [parentId] } : { name, mimeType: FOLDER_MIME }),
      });
      return res.json();
    },

    // 첨부 파일(사진·PDF·녹음) 올리기: 5MB 이하는 한 번에, 큰 파일은 이어올리기 방식
    async uploadFile(parentId, name, blob, mime, appProperties = {}) {
      const meta = { name, parents: [parentId], mimeType: mime, appProperties };
      if (blob.size <= 5 * 1024 * 1024) {
        const b = 'idea' + Math.random().toString(36).slice(2) + Date.now().toString(36);
        const body = new Blob([
          `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n--${b}\r\nContent-Type: ${mime}\r\n\r\n`,
          blob,
          `\r\n--${b}--`,
        ]);
        const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
          method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body,
        });
        return res.json();
      }
      const init = await call(`${UPLOAD}?uploadType=resumable&fields=${FIELDS}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Type': mime,
          'X-Upload-Content-Length': String(blob.size),
        },
        body: JSON.stringify(meta),
      });
      const loc = init.headers.get('Location');
      if (!loc) throw new DriveError(0, '큰 파일을 올리지 못했습니다');
      const res = await call(loc, { method: 'PUT', headers: { 'Content-Type': mime }, body: blob });
      return res.json();
    },

    async downloadBlob(id) {
      return (await call(`${API}/files/${encodeURIComponent(id)}?alt=media`)).blob();
    },

    // 폴더 안 .md 파일 목록(내용 없이 이름·수정 시각만)
    async listFolder(folderId) {
      const out = [];
      let pageToken = '';
      do {
        const p = new URLSearchParams({
          q: `'${qs(folderId)}' in parents and trashed=false`,
          fields: `nextPageToken,files(${FIELDS})`,
          pageSize: '1000',
          spaces: 'drive',
        });
        if (pageToken) p.set('pageToken', pageToken);
        const j = await (await call(`${API}/files?${p}`)).json();
        out.push(...(j.files || []));
        pageToken = j.nextPageToken || '';
      } while (pageToken);
      return out.filter((f) => /\.md$/i.test(f.name));
    },

    async download(id) {
      return (await call(`${API}/files/${encodeURIComponent(id)}?alt=media`)).text();
    },

    // 폴더 안에서 이름으로 파일 하나 찾기(설정 파일용)
    async findFile(folderId, name) {
      const p = new URLSearchParams({
        q: `'${qs(folderId)}' in parents and name='${qs(name)}' and trashed=false`,
        fields: `files(${FIELDS})`,
        orderBy: 'modifiedTime desc',
        spaces: 'drive',
      });
      const j = await (await call(`${API}/files?${p}`)).json();
      return (j.files && j.files[0]) || null;
    },

    async create(folderId, name, content, appProperties = {}, mime = 'text/markdown') {
      const { body, type } = multipart({ name, parents: [folderId], mimeType: mime, appProperties }, content, mime);
      const res = await call(`${UPLOAD}?uploadType=multipart&fields=${FIELDS}`, {
        method: 'POST', headers: { 'Content-Type': type }, body,
      });
      return res.json();
    },

    async update(id, name, content, mime = 'text/markdown') {
      const { body, type } = multipart({ name }, content, mime);
      const res = await call(`${UPLOAD}/${encodeURIComponent(id)}?uploadType=multipart&fields=${FIELDS}`, {
        method: 'PATCH', headers: { 'Content-Type': type }, body,
      });
      return res.json();
    },

    // 완전 삭제가 아니라 드라이브 휴지통으로(30일 안에 복구 가능)
    async trash(id) {
      await call(`${API}/files/${encodeURIComponent(id)}?fields=id`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json; charset=UTF-8' },
        body: JSON.stringify({ trashed: true }),
      });
    },
  };
}
