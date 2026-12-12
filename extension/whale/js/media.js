// 음성 받아쓰기, 녹음, 스케치

// ---------- 받아쓰기(말 → 글자) ----------
const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
export const canDictate = !!SR;

/** 받아쓰기 시작. 돌려주는 함수를 부르면 멈춘다. */
export function startDictation({ onFinal, onInterim, onEnd, onError }) {
  const r = new SR();
  r.lang = 'ko-KR';
  r.continuous = true;
  r.interimResults = true;
  r.onresult = (e) => {
    let interim = '';
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const res = e.results[i];
      if (res.isFinal) onFinal(res[0].transcript.trim());
      else interim += res[0].transcript;
    }
    onInterim(interim);
  };
  r.onerror = (e) => onError?.(e.error);
  r.onend = () => onEnd?.();
  r.start();
  return () => { try { r.stop(); } catch { /* 이미 멈춤 */ } };
}

export function dictationError(code) {
  return {
    'not-allowed': '마이크 사용이 허용되지 않았습니다. 주소창의 마이크 권한을 확인해 주세요.',
    'service-not-allowed': '이 브라우저에서는 받아쓰기를 쓸 수 없습니다.',
    'no-speech': '말소리가 들리지 않아 멈췄습니다.',
    'audio-capture': '마이크를 찾지 못했습니다.',
    network: '받아쓰기는 인터넷 연결이 필요합니다.',
  }[code] || '받아쓰기를 멈췄습니다.';
}

// ---------- 녹음(음성 파일로 첨부) ----------
export const canRecord = !!(globalThis.navigator?.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

export async function startRecording() {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const type = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const rec = new MediaRecorder(stream, type ? { mimeType: type } : {});
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };
  rec.start(1000);
  const started = Date.now();
  return {
    started,
    stop: () => new Promise((resolve) => {
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const mime = (rec.mimeType || type || 'audio/webm').split(';')[0];
        resolve(new Blob(chunks, { type: mime }));
      };
      rec.stop();
    }),
  };
}

export const audioExt = (mime) => ({ 'audio/mp4': 'm4a', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3' }[mime] || 'webm');

// ---------- 스케치 ----------
const W = 1600;
const H = 1000;

/** 스케치 창을 열고, '첨부로 저장'을 누르면 PNG Blob을, 취소하면 null을 돌려준다. */
export function openSketch(dlg) {
  const canvas = dlg.querySelector('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = W;
  canvas.height = H;
  const strokes = [];
  let pen = { color: '#191919', size: 4, erase: false };
  let cur = null;

  const paintBg = () => { ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H); };
  const drawStroke = (s) => {
    ctx.strokeStyle = s.erase ? '#ffffff' : s.color;
    ctx.lineWidth = s.erase ? s.size * 6 : s.size;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const p = s.pts;
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    if (p.length === 1) ctx.lineTo(p[0][0] + 0.01, p[0][1]);
    for (let i = 1; i < p.length - 1; i++) {
      const mx = (p[i][0] + p[i + 1][0]) / 2;
      const my = (p[i][1] + p[i + 1][1]) / 2;
      ctx.quadraticCurveTo(p[i][0], p[i][1], mx, my);
    }
    if (p.length > 1) ctx.lineTo(p[p.length - 1][0], p[p.length - 1][1]);
    ctx.stroke();
  };
  const redraw = () => { paintBg(); strokes.forEach(drawStroke); };
  const pos = (e) => {
    const r = canvas.getBoundingClientRect();
    return [((e.clientX - r.left) / r.width) * W, ((e.clientY - r.top) / r.height) * H];
  };

  const down = (e) => {
    e.preventDefault();
    canvas.setPointerCapture(e.pointerId);
    cur = { ...pen, pts: [pos(e)] };
    strokes.push(cur);
    redraw();
  };
  const move = (e) => {
    if (!cur) return;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of evs) cur.pts.push(pos(ev));
    redraw();
  };
  const up = () => { cur = null; };

  const bar = dlg.querySelector('.sk-bar');
  const onBar = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.color) { pen = { ...pen, color: b.dataset.color, erase: false }; }
    else if (b.dataset.size) { pen = { ...pen, size: Number(b.dataset.size) }; }
    else if (b.dataset.tool === 'erase') { pen = { ...pen, erase: !pen.erase }; }
    else if (b.dataset.tool === 'undo') { strokes.pop(); redraw(); }
    else if (b.dataset.tool === 'clear') { if (strokes.length && confirm('그린 것을 모두 지울까요?')) { strokes.length = 0; redraw(); } }
    else return;
    bar.querySelectorAll('[data-color]').forEach((x) => x.classList.toggle('on', !pen.erase && x.dataset.color === pen.color));
    bar.querySelectorAll('[data-size]').forEach((x) => x.classList.toggle('on', Number(x.dataset.size) === pen.size));
    bar.querySelector('[data-tool="erase"]').classList.toggle('on', pen.erase);
  };

  paintBg();
  bar.querySelectorAll('[data-color]').forEach((x, i) => x.classList.toggle('on', i === 0));
  bar.querySelectorAll('[data-size]').forEach((x) => x.classList.toggle('on', Number(x.dataset.size) === pen.size));
  bar.querySelector('[data-tool="erase"]').classList.remove('on');
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  bar.addEventListener('click', onBar);

  return new Promise((resolve) => {
    const finish = (result) => {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      bar.removeEventListener('click', onBar);
      dlg.removeEventListener('close', onClose);
      if (dlg.open) dlg.close();
      resolve(result);
    };
    const onClose = () => finish(null);
    dlg.addEventListener('close', onClose);
    dlg.querySelector('[data-tool="cancel"]').onclick = () => finish(null);
    dlg.querySelector('[data-tool="save"]').onclick = () => {
      if (!strokes.length) { finish(null); return; }
      canvas.toBlob((b) => finish(b), 'image/png');
    };
    dlg.showModal();
  });
}
