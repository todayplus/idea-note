// 첨부 파일 준비: 큰 사진 줄이기, 종류 구분, 크기 표시

export const MAX_ATTACH = 30 * 1024 * 1024;

export function kindOf(mime = '') {
  if (mime.startsWith('image/')) return 'image';
  if (mime === 'application/pdf') return 'pdf';
  if (mime.startsWith('audio/')) return 'audio';
  return 'file';
}

export function fmtSize(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

// 휴대폰 사진처럼 큰 그림은 긴 변 2000px JPEG로 줄인다(스케치 같은 작은 PNG는 그대로).
export async function prepareImage(blob, name) {
  if (!/^image\/(jpeg|png|webp)$/i.test(blob.type) || blob.size < 1.5 * 1024 * 1024) return { blob, name };
  let bmp;
  try { bmp = await createImageBitmap(blob); } catch { return { blob, name }; }
  const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close?.();
  const out = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
  if (!out || out.size >= blob.size) return { blob, name };
  return { blob: out, name: name.replace(/\.(png|webp|jpe?g)$/i, '') + '.jpg' };
}

export function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}
