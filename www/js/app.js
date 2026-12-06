(() => {
'use strict';

/* ================= Util ================= */
const $ = s => document.querySelector(s);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const even = n => Math.max(2, Math.round(n / 2) * 2);
const vibrate = ms => { try { navigator.vibrate && navigator.vibrate(ms); } catch (_) {} };
const fmtZoom = z => (Math.round(z * 10) / 10).toString().replace('.', ',');
const toBlob = (cv, type = 'image/jpeg', q = 0.92) => new Promise(r => cv.toBlob(r, type, q));
const pad = n => String(n).padStart(2, '0');

const app = $('#app'), video = $('#video'), vf = $('#viewfinder'), controls = $('#controls');
const probe = $('#probe'), toastEl = $('#toast');

const LIVE_FPS = 20, PRE_MS = 1500, POST_MS = 1500, LIVE_EDGE = 640;
const PRE_N = Math.ceil(PRE_MS / 1000 * LIVE_FPS) + 2;
const MODES = ['video', 'photo', 'square'];
const liveSupported = typeof MediaRecorder !== 'undefined' && !!HTMLCanvasElement.prototype.captureStream;

const state = {
  mode: 'photo', facing: 'environment', isFront: false,
  live: true, flash: false, timer: 0, grid: false, sound: true,
  zoom: 1, hwZoom: null, torch: false, torchOn: false, ev: null, evVal: null,
  stream: null, track: null, ar: 3 / 4,
  recording: false, counting: false, cancel: false, busy: false,
  galleryOpen: false, denied: false, latest: null
};

/* ================= Pengaturan ================= */
const SKEY = 'kamera-live:settings';
try { Object.assign(state, JSON.parse(localStorage.getItem(SKEY)) || {}); } catch (_) {}
const saveSettings = () => {
  try { localStorage.setItem(SKEY, JSON.stringify({ live: state.live, flash: state.flash, timer: state.timer, grid: state.grid, sound: state.sound })); } catch (_) {}
};

let toastT = 0;
function toast(msg, ms = 1800) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => toastEl.classList.remove('show'), ms);
}

/* ================= Suara ================= */
let actx = null;
document.addEventListener('pointerdown', () => {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch (_) {}
}, { passive: true });

function click(delay, gain) {
  if (!actx) return;
  const t = actx.currentTime + delay, len = 0.06;
  const buf = actx.createBuffer(1, Math.floor(actx.sampleRate * len), actx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 3);
  const src = actx.createBufferSource(); src.buffer = buf;
  const f = actx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 2300; f.Q.value = 0.9;
  const g = actx.createGain(); g.gain.value = gain;
  src.connect(f); f.connect(g); g.connect(actx.destination); src.start(t);
}
const shutterSound = () => { if (state.sound) { try { click(0, 1); click(0.075, 0.6); } catch (_) {} } };
function beep(freq = 880, dur = 0.07) {
  if (!state.sound || !actx) return;
  const o = actx.createOscillator(), g = actx.createGain();
  o.frequency.value = freq; g.gain.value = 0.08;
  o.connect(g); g.connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur);
}

/* ================= Layout ================= */
const safe = side => parseFloat(getComputedStyle(probe)['padding' + side]) || 0;
let ring = [];

function layout() {
  const W = app.clientWidth, H = app.clientHeight;
  const topH = safe('Top') + 52;
  const availH = Math.max(120, H - topH - controls.offsetHeight);
  let x, y, w, h;
  if (state.mode === 'video') {
    const ar = clamp(W / H, 0.45, 0.8);
    if (W / H > ar) { h = H; w = H * ar; } else { w = W; h = W / ar; }
    x = (W - w) / 2; y = (H - h) / 2;
  } else if (state.mode === 'square') {
    w = h = Math.min(W, availH);
    x = (W - w) / 2; y = topH + (availH - h) / 2;
  } else {
    h = Math.min(availH, W * 4 / 3); w = h * 3 / 4;
    x = (W - w) / 2; y = topH;
  }
  Object.assign(vf.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: h + 'px' });
  const ar = w / h;
  if (Math.abs(ar - state.ar) > 0.01) ring.length = 0;
  state.ar = ar;
}

function updateModes() {
  const track = $('#modesTrack'), btn = track.querySelector('.active');
  const cw = $('#modes').clientWidth;
  track.style.transform = `translateX(${cw / 2 - (btn.offsetLeft + btn.offsetWidth / 2)}px)`;
}

/* ================= Kamera ================= */
function showPerm(err) {
  const t = $('#permTitle'), p = $('#permText');
  let title = 'Kamera belum aktif', text = 'Tidak bisa membuka kamera.';
  const name = err && err.name;
  if (err === 'insecure') {
    title = 'Butuh koneksi aman';
    text = 'Kamera hanya jalan lewat HTTPS atau localhost. Buka lewat alamat Vercel kamu, atau jalankan server lokal.';
  } else if (name === 'NotAllowedError' || name === 'SecurityError') {
    state.denied = true;
    title = 'Akses kamera ditolak';
    text = 'Izinkan kamera untuk situs ini di pengaturan browser, lalu tekan Coba lagi.';
  } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
    title = 'Kamera tidak ditemukan';
    text = 'Perangkat ini tidak punya kamera yang bisa dipakai.';
  } else if (name === 'NotReadableError') {
    title = 'Kamera sedang dipakai';
    text = 'Tutup aplikasi lain yang memakai kamera, lalu coba lagi.';
  } else if (err && err.message) {
    text = err.message;
  }
  t.textContent = title; p.textContent = text;
  $('#permission').classList.add('show');
}
const hidePerm = () => $('#permission').classList.remove('show');

function stopCamera() {
  if (state.stream) state.stream.getTracks().forEach(t => t.stop());
  state.stream = null; state.track = null;
  video.srcObject = null;
  ring.length = 0;
}

async function startCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { showPerm('insecure'); return false; }
  stopCamera();
  const portrait = innerHeight >= innerWidth;
  const tries = [
    { video: { facingMode: { ideal: state.facing }, width: { ideal: portrait ? 1440 : 1920 }, height: { ideal: portrait ? 1920 : 1440 } }, audio: false },
    { video: { facingMode: state.facing }, audio: false },
    { video: true, audio: false }
  ];
  let err = null, stream = null;
  for (const c of tries) {
    try { stream = await navigator.mediaDevices.getUserMedia(c); break; }
    catch (e) { err = e; if (e.name === 'NotAllowedError' || e.name === 'SecurityError') break; }
  }
  if (!stream) { showPerm(err); return false; }
  state.denied = false; hidePerm();
  state.stream = stream;
  state.track = stream.getVideoTracks()[0];
  video.srcObject = stream;
  try { await video.play(); } catch (_) {}

  const s = state.track.getSettings ? state.track.getSettings() : {};
  state.isFront = s.facingMode ? s.facingMode === 'user' : state.facing === 'user';
  /* Preview kamera depan seperti cermin (kepala kanan = tampil kanan). Hasil foto/video juga dibalik agar sama dengan preview. */
  vf.style.setProperty('--mx', state.isFront ? -1 : 1);
  const caps = state.track.getCapabilities ? state.track.getCapabilities() : {};
  state.hwZoom = caps.zoom ? { min: caps.zoom.min, max: caps.zoom.max } : null;
  state.torch = !!caps.torch; state.torchOn = false;
  state.ev = caps.exposureCompensation || null; state.evVal = null;
  buildZoom();
  state.zoom = 1; setZoom(1);
  updateTopUI();
  return true;
}

function applyAdv(extra) {
  if (!state.track) return Promise.resolve();
  const o = Object.assign({}, extra);
  if (state.hwZoom && !('zoom' in o)) o.zoom = state.zoom;
  if (state.torch && !('torch' in o)) o.torch = state.torchOn;
  if (state.ev && state.evVal != null && !('exposureCompensation' in o)) o.exposureCompensation = state.evVal;
  return state.track.applyConstraints({ advanced: [o] }).catch(() => {});
}
const setTorch = on => { if (!state.torch) return Promise.resolve(); state.torchOn = on; return applyAdv({ torch: on }); };

/* ================= Zoom ================= */
const zoomEl = $('#zoom');
function buildZoom() {
  const max = state.hwZoom ? state.hwZoom.max : 8;
  const min = state.hwZoom ? state.hwZoom.min : 1;
  const stops = [];
  if (min <= 0.6) stops.push(0.5);
  stops.push(1);
  if (max >= 2) stops.push(2);
  if (max >= 3) stops.push(3);
  zoomEl.innerHTML = '';
  stops.forEach(z => {
    const b = document.createElement('button');
    b.dataset.z = z; b.setAttribute('aria-label', 'Zoom ' + z + ' kali');
    b.onclick = () => animateZoom(z);
    zoomEl.append(b);
  });
}
const clampZoom = z => {
  const min = state.hwZoom ? Math.max(state.hwZoom.min, 0.5) : 1;
  const max = state.hwZoom ? Math.min(state.hwZoom.max, 10) : 8;
  return clamp(z, min, max);
};
let zoomRaf = 0;
function setZoom(z) {
  state.zoom = clampZoom(z);
  if (state.hwZoom) {
    vf.style.setProperty('--z', 1);
    if (!zoomRaf) zoomRaf = requestAnimationFrame(() => { zoomRaf = 0; applyAdv({ zoom: state.zoom }); });
  } else {
    vf.style.setProperty('--z', state.zoom);
  }
  updateZoomUI();
}
const digitalZoom = () => state.hwZoom ? 1 : Math.max(1, state.zoom);
function updateZoomUI() {
  const btns = [...zoomEl.children];
  if (!btns.length) return;
  let active = btns[0];
  btns.forEach(b => { if (+b.dataset.z <= state.zoom + 0.04) active = b; });
  btns.forEach(b => {
    const on = b === active;
    b.classList.toggle('active', on);
    b.textContent = on ? fmtZoom(state.zoom) + '×' : fmtZoom(+b.dataset.z);
  });
}
let zoomAnim = 0;
function animateZoom(to) {
  cancelAnimationFrame(zoomAnim);
  to = clampZoom(to);
  const from = state.zoom, t0 = performance.now(), dur = 280;
  const step = now => {
    const k = clamp((now - t0) / dur, 0, 1), e = 1 - Math.pow(1 - k, 3);
    setZoom(from + (to - from) * e);
    if (k < 1) zoomAnim = requestAnimationFrame(step);
  };
  zoomAnim = requestAnimationFrame(step);
  vibrate(6);
}

/* ================= Gambar dari video ================= */
function cropRect(ta) {
  const vw = video.videoWidth, vh = video.videoHeight;
  let sw, sh;
  if (vw / vh > ta) { sh = vh; sw = vh * ta; } else { sw = vw; sh = vw / ta; }
  const z = digitalZoom(); sw /= z; sh /= z;
  return { sx: (vw - sw) / 2, sy: (vh - sh) / 2, sw, sh };
}
function drawCropped(ctx, dw, dh) {
  const r = cropRect(dw / dh);
  ctx.save();
  if (state.isFront) { ctx.translate(dw, 0); ctx.scale(-1, 1); }
  ctx.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, dw, dh);
  ctx.restore();
}
function drawStill() {
  const r = cropRect(state.ar);
  let w = Math.round(r.sw), h = Math.round(r.sh);
  const m = Math.max(w, h);
  if (m > 4096) { const k = 4096 / m; w = Math.round(w * k); h = Math.round(h * k); }
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const c2 = cv.getContext('2d');
  if (state.isFront) { c2.translate(w, 0); c2.scale(-1, 1); }
  c2.drawImage(video, r.sx, r.sy, r.sw, r.sh, 0, 0, w, h);
  return cv;
}
function pickMime() {
  if (typeof MediaRecorder === 'undefined') return '';
  return ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4;codecs=avc1', 'video/mp4',
    'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
    .find(t => MediaRecorder.isTypeSupported(t)) || '';
}

/* ================= Live Photo: buffer + encode ================= */
let pending = null;
function liveFrameSize() {
  const ar = state.ar;
  return ar >= 1 ? [even(LIVE_EDGE), even(LIVE_EDGE / ar)] : [even(LIVE_EDGE * ar), even(LIVE_EDGE)];
}
function canBuffer() {
  return state.live && liveSupported && state.mode !== 'video' && !state.galleryOpen && !state.recording &&
    !document.hidden && video.readyState >= 2 && video.videoWidth > 0;
}
function tick() {
  const now = performance.now();
  if (pending && now - pending.t0 >= POST_MS + 100) { const p = pending; pending = null; finishLive(p); }
  if (!canBuffer()) return;
  const [w, h] = liveFrameSize();
  if (pending) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    drawCropped(c.getContext('2d'), w, h);
    pending.post.push({ c, t: now });
    return;
  }
  let slot;
  if (ring.length >= PRE_N) slot = ring.shift();
  else slot = { c: document.createElement('canvas'), t: 0 };
  if (slot.c.width !== w || slot.c.height !== h) { slot.c.width = w; slot.c.height = h; }
  drawCropped(slot.c.getContext('2d'), w, h);
  slot.t = now;
  ring.push(slot);
}
setInterval(tick, 1000 / LIVE_FPS);

async function encodeClip(frames) {
  const mime = pickMime();
  const W = frames[0].c.width, H = frames[0].c.height;
  const out = document.createElement('canvas'); out.width = W; out.height = H;
  const ctx = out.getContext('2d');
  ctx.drawImage(frames[0].c, 0, 0, W, H);
  const stream = out.captureStream(30);
  const rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 3000000 } : {});
  const chunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
  const stopped = new Promise(r => { rec.onstop = r; });
  rec.start();
  const t0 = frames[0].t, endT = frames[frames.length - 1].t - t0, start = performance.now();
  let i = 0;
  await new Promise(resolve => {
    const step = () => {
      const el = performance.now() - start;
      while (i < frames.length - 1 && frames[i + 1].t - t0 <= el) i++;
      ctx.drawImage(frames[i].c, 0, 0, W, H);
      if (el >= endT + 60) return resolve();
      setTimeout(step, 16);
    };
    step();
  });
  await sleep(80);
  rec.stop();
  await stopped;
  stream.getTracks().forEach(t => t.stop());
  const type = rec.mimeType || mime || 'video/webm';
  return { blob: new Blob(chunks, { type }), mime: type };
}

const liveBadge = $('#liveBadge');
async function finishLive(p) {
  liveBadge.classList.remove('capturing');
  endFlash();
  const still = await p.stillP;
  const frames = p.pre.concat(p.post);
  let clip = null;
  if (frames.length >= 4) {
    setThumbBusy(true);
    try { clip = await encodeClip(frames); } catch (e) { console.error('Live encode gagal', e); }
  }
  frames.forEach(f => { f.c.width = 0; f.c.height = 0; });
  await saveItem({
    type: clip && clip.blob.size ? 'live' : 'photo', created: p.created,
    still: still.blob, w: still.w, h: still.h,
    clip: clip ? clip.blob : null, clipMime: clip ? clip.mime : null
  });
  setThumbBusy(false);
}

/* ================= Flash ================= */
const screenFlash = $('#screenFlash');
async function startFlash() {
  if (!state.flash) return;
  if (state.torch && !state.isFront) { await setTorch(true); await sleep(380); }
  else { screenFlash.classList.add('on'); await sleep(280); }
}
function endFlash() {
  screenFlash.classList.remove('on');
  if (state.torchOn) setTorch(false);
}

/* ================= Ambil foto ================= */
const blinkEl = $('#blink');
async function capture() {
  if (!video.videoWidth) { toast('Kamera belum siap'); return; }
  const doLive = state.live && liveSupported && state.mode !== 'video';
  await startFlash();
  shutterSound(); vibrate(14);
  blinkEl.classList.remove('go'); void blinkEl.offsetWidth; blinkEl.classList.add('go');

  const cv = drawStill();
  const stillP = toBlob(cv).then(blob => ({ blob, w: cv.width, h: cv.height }));
  const created = Date.now();
  if (doLive) {
    pending = { pre: ring.splice(0), post: [], t0: performance.now(), stillP, created };
    liveBadge.classList.add('capturing');
  } else {
    const still = await stillP;
    endFlash();
    await saveItem({ type: 'photo', created, still: still.blob, w: still.w, h: still.h, clip: null });
  }
}

/* ================= Rekam video ================= */
let rec = null, recChunks = [], rcv = null, rctx = null, recRaf = 0, recStart = 0, recTimer = 0, recMic = null, posterP = null, recMime = '';
async function startRecording() {
  if (state.recording || !video.videoWidth) return;
  const ar = state.ar;
  const base = 1280;
  const w = ar >= 1 ? even(base) : even(base * ar), h = ar >= 1 ? even(base / ar) : even(base);
  rcv = document.createElement('canvas'); rcv.width = w; rcv.height = h;
  rctx = rcv.getContext('2d');
  drawCropped(rctx, w, h);
  const stream = rcv.captureStream(30);
  recMic = null;
  try {
    recMic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    recMic.getAudioTracks().forEach(t => stream.addTrack(t));
  } catch (_) { toast('Merekam tanpa suara (mikrofon tidak diizinkan)', 2600); }
  recMime = pickMime();
  try {
    rec = new MediaRecorder(stream, recMime ? { mimeType: recMime, videoBitsPerSecond: 6000000 } : {});
  } catch (e) { toast('Browser ini tidak mendukung rekam video'); return; }
  recChunks = [];
  rec.ondataavailable = e => { if (e.data && e.data.size) recChunks.push(e.data); };
  rec.onstop = onRecStop;
  if (state.flash && state.torch) setTorch(true);
  state.recording = true;
  app.classList.add('recording');
  $('#shutter').setAttribute('aria-label', 'Berhenti merekam');
  ring.length = 0;
  const loop = () => { if (!state.recording) return; drawCropped(rctx, w, h); recRaf = requestAnimationFrame(loop); };
  loop();
  rec.start(1000);
  recStart = performance.now();
  posterP = null;
  setTimeout(() => { if (state.recording && !posterP) posterP = toBlob(rcv, 'image/jpeg', 0.85); }, 400);
  const upd = () => { const s = Math.floor((performance.now() - recStart) / 1000); $('#recTime').textContent = pad(Math.floor(s / 60)) + ':' + pad(s % 60); };
  upd(); recTimer = setInterval(upd, 250);
  vibrate(20);
}
function stopRecording() {
  if (!state.recording) return;
  state.recording = false;
  cancelAnimationFrame(recRaf); clearInterval(recTimer);
  if (!posterP) posterP = toBlob(rcv, 'image/jpeg', 0.85);
  try { rec.stop(); } catch (_) {}
  app.classList.remove('recording');
  $('#shutter').setAttribute('aria-label', 'Mulai merekam');
  if (state.torchOn) setTorch(false);
  vibrate(20);
}
async function onRecStop() {
  const duration = (performance.now() - recStart) / 1000;
  if (recMic) recMic.getTracks().forEach(t => t.stop());
  const type = rec.mimeType || recMime || 'video/webm';
  const blob = new Blob(recChunks, { type });
  const still = await posterP;
  await saveItem({ type: 'video', created: Date.now(), still, w: rcv.width, h: rcv.height, clip: blob, clipMime: type, duration });
}

/* ================= Simpan & thumbnail ================= */
const thumbEl = $('#thumb');
let thumbUrl = null;
function setThumb(item) {
  if (thumbUrl) URL.revokeObjectURL(thumbUrl);
  thumbUrl = item ? URL.createObjectURL(item.still) : null;
  thumbEl.style.backgroundImage = thumbUrl ? `url(${thumbUrl})` : 'none';
}
const setThumbBusy = on => thumbEl.classList.toggle('busy', on);
async function saveItem(item) {
  try {
    await CamDB.add(item);
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  } catch (e) {
    console.error(e); toast('Gagal menyimpan. Penyimpanan penuh?', 2800); return;
  }
  state.latest = item;
  setThumb(item);
  if (isNative()) saveToGallery(item).then(ok => ok && toast('Masuk galeri HP', 1200));
  thumbEl.classList.remove('pop'); void thumbEl.offsetWidth; thumbEl.classList.add('pop');
}

/* ================= Shutter & timer ================= */
const cdEl = $('#countdown');
function countdown(n) {
  return new Promise(res => {
    state.counting = true; state.cancel = false;
    let i = n;
    const step = () => {
      if (state.cancel) { cdEl.classList.remove('show'); state.counting = false; return res(false); }
      if (i === 0) { cdEl.classList.remove('show'); state.counting = false; return res(true); }
      cdEl.textContent = i;
      cdEl.classList.remove('show'); void cdEl.offsetWidth; cdEl.classList.add('show');
      beep(i <= 1 ? 1175 : 880); i--;
      setTimeout(step, 1000);
    };
    step();
  });
}
async function onShutter() {
  if (state.counting) { state.cancel = true; return; }
  if (state.mode === 'video') {
    if (state.recording) return stopRecording();
    if (state.busy) return;
    state.busy = true;
    try {
      const ok = state.timer > 0 ? await countdown(state.timer) : true;
      if (ok) await startRecording();
    } finally { state.busy = false; }
    return;
  }
  if (state.busy || pending) return;
  state.busy = true;
  try {
    const ok = state.timer > 0 ? await countdown(state.timer) : true;
    if (ok) await capture();
  } catch (e) { console.error(e); toast('Gagal mengambil foto'); }
  finally { state.busy = false; }
}

/* ================= Mode ================= */
function switchMode(name) {
  if (state.recording || state.mode === name || state.counting) return;
  state.mode = name;
  app.dataset.mode = name;
  document.querySelectorAll('#modesTrack button').forEach(b => b.classList.toggle('active', b.dataset.mode === name));
  $('#shutter').setAttribute('aria-label', name === 'video' ? 'Mulai merekam' : 'Ambil foto');
  ring.length = 0;
  layout(); updateModes();
  vibrate(8);
}

/* ================= UI atas ================= */
function updateTopUI() {
  $('#btnFlash').classList.toggle('on', state.flash);
  $('#btnLive').classList.toggle('on', state.live && liveSupported);
  app.dataset.live = state.live && liveSupported ? 'on' : 'off';
  $('#gridLines').classList.toggle('show', state.grid);
  $('#optTimerVal').textContent = state.timer ? state.timer + ' dtk' : 'Mati';
  $('#optTimer').classList.toggle('on', state.timer > 0);
  $('#optGridVal').textContent = state.grid ? 'Nyala' : 'Mati';
  $('#optGrid').classList.toggle('on', state.grid);
  $('#optSoundVal').textContent = state.sound ? 'Nyala' : 'Mati';
  $('#optSound').classList.toggle('on', state.sound);
}
const optionsEl = $('#options'), moreBtn = $('#btnMore');
const toggleOptions = open => {
  const o = open === undefined ? !optionsEl.classList.contains('open') : open;
  optionsEl.classList.toggle('open', o);
  moreBtn.setAttribute('aria-expanded', o);
};

$('#btnFlash').onclick = () => {
  if (!state.torch && !state.isFront) return toast('Flash tidak tersedia di kamera ini');
  state.flash = !state.flash;
  if (state.flash && state.isFront) toast('Flash layar aktif');
  saveSettings(); updateTopUI();
};
$('#btnLive').onclick = () => {
  if (!liveSupported) return toast('Browser ini belum mendukung Live Photo');
  state.live = !state.live; ring.length = 0;
  saveSettings(); updateTopUI();
  toast(state.live ? 'Live Photo aktif' : 'Live Photo mati', 1200);
};
moreBtn.onclick = () => toggleOptions();
$('#optTimer').onclick = () => { state.timer = state.timer === 0 ? 3 : state.timer === 3 ? 10 : 0; saveSettings(); updateTopUI(); };
$('#optGrid').onclick = () => { state.grid = !state.grid; saveSettings(); updateTopUI(); };
$('#optSound').onclick = () => { state.sound = !state.sound; saveSettings(); updateTopUI(); };
$('#shutter').onclick = onShutter;
document.querySelectorAll('#modesTrack button').forEach(b => b.onclick = () => switchMode(b.dataset.mode));

$('#flip').onclick = async () => {
  if (state.recording || state.counting) return;
  const prev = state.facing;
  state.facing = prev === 'user' ? 'environment' : 'user';
  $('#flip').classList.toggle('spin');
  vf.classList.add('flipping'); vibrate(10);
  const ok = await startCamera();
  if (!ok || !state.stream) { state.facing = prev; await startCamera(); toast('Kamera lain tidak tersedia'); }
  await sleep(120);
  vf.classList.remove('flipping');
};

$('#permRetry').onclick = () => startCamera();

document.addEventListener('keydown', e => {
  if (state.galleryOpen) {
    if (viewerOpen) { if (e.key === 'ArrowLeft') navViewer(1); if (e.key === 'ArrowRight') navViewer(-1); if (e.key === 'Escape') closeViewer(); }
    else if (e.key === 'Escape') closeGallery();
    return;
  }
  if (e.key === ' ' || e.key === 'Enter') { if (document.activeElement && document.activeElement.tagName === 'BUTTON') return; e.preventDefault(); onShutter(); }
});

/* ================= Gestur viewfinder ================= */
const focusEl = $('#focus');
let focusT = 0, focusActive = false;
const ptrs = new Map();
let g = null;
const pDist = () => { const p = [...ptrs.values()]; return Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1; };

function focusAt(cx, cy) {
  const r = vf.getBoundingClientRect();
  const x = clamp(cx - r.left, 40, r.width - 40), y = clamp(cy - r.top, 40, r.height - 40);
  focusEl.style.left = x + 'px'; focusEl.style.top = y + 'px';
  focusEl.classList.toggle('has-ev', !!state.ev);
  focusEl.style.setProperty('--ev', state.ev && state.evVal != null ? (state.evVal - state.ev.min) / (state.ev.max - state.ev.min) : 0.5);
  focusEl.classList.remove('show', 'fade'); void focusEl.offsetWidth; focusEl.classList.add('show');
  focusActive = true;
  clearTimeout(focusT);
  focusT = setTimeout(() => { focusEl.classList.add('fade'); focusActive = false; }, 2400);
  applyAdv({ focusMode: 'single-shot', pointsOfInterest: [{ x: x / r.width, y: y / r.height }] });
  toggleOptions(false);
  vibrate(6);
}
function adjustEv(dy) {
  if (!state.ev) return;
  const { min, max } = state.ev, range = max - min;
  const v = clamp(g.ev0 - dy / 220 * range, min, max);
  state.evVal = v;
  focusEl.style.setProperty('--ev', (v - min) / range);
  applyAdv({ exposureCompensation: v });
  clearTimeout(focusT);
  focusT = setTimeout(() => { focusEl.classList.add('fade'); focusActive = false; }, 2000);
}

vf.addEventListener('pointerdown', e => {
  try { vf.setPointerCapture(e.pointerId); } catch (_) {}
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (ptrs.size === 1) g = { t: performance.now(), x0: e.clientX, y0: e.clientY, moved: false, pinch: false, ev: false, ev0: state.evVal != null ? state.evVal : 0 };
  else if (ptrs.size === 2 && g) { g.pinch = true; g.d0 = pDist(); g.z0 = state.zoom; cancelAnimationFrame(zoomAnim); }
});
vf.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId) || !g) return;
  ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (g.pinch && ptrs.size >= 2) { g.moved = true; setZoom(g.z0 * pDist() / g.d0); return; }
  const dx = e.clientX - g.x0, dy = e.clientY - g.y0;
  if (!g.moved && Math.hypot(dx, dy) > 10) g.moved = true;
  if (g.moved && !g.pinch && focusActive && state.ev && (g.ev || Math.abs(dy) > Math.abs(dx) * 1.5)) { g.ev = true; adjustEv(dy); }
});
const endPtr = (e, cancelled) => {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (ptrs.size > 0 || !g) return;
  const dx = e.clientX - g.x0, dy = e.clientY - g.y0, dt = performance.now() - g.t;
  if (!cancelled && !g.pinch && !g.ev) {
    if (!g.moved && dt < 450) focusAt(e.clientX, e.clientY);
    else if (Math.abs(dx) > 70 && Math.abs(dy) < 60) {
      const i = MODES.indexOf(state.mode);
      switchMode(MODES[clamp(i + (dx < 0 ? 1 : -1), 0, MODES.length - 1)]);
    }
  }
  g = null;
};
vf.addEventListener('pointerup', e => endPtr(e, false));
vf.addEventListener('pointercancel', e => endPtr(e, true));

/* ================= Galeri ================= */
const gallery = $('#gallery'), gGrid = $('#gGrid');
let items = [], gUrls = [];
const dur = s => Math.floor(s / 60) + ':' + pad(Math.round(s % 60));
const LIVE_SVG = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="6"/><circle cx="12" cy="12" r="9.6" stroke-dasharray="1.7 2.3"/></svg>';

async function openGallery() {
  state.galleryOpen = true; ring.length = 0;
  gallery.classList.add('open');
  await renderGallery();
}
function closeGallery() {
  state.galleryOpen = false;
  gallery.classList.remove('open');
  setTimeout(() => { if (!state.galleryOpen) { gUrls.forEach(URL.revokeObjectURL); gUrls = []; gGrid.innerHTML = ''; } }, 450);
}
async function renderGallery() {
  items = await CamDB.all();
  gUrls.forEach(URL.revokeObjectURL); gUrls = [];
  gGrid.innerHTML = '';
  items.forEach((it, i) => {
    const url = URL.createObjectURL(it.still); gUrls.push(url);
    const cell = document.createElement('div'); cell.className = 'g-cell';
    const img = new Image(); img.src = url; img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    cell.append(img);
    if (it.type === 'live') cell.insertAdjacentHTML('beforeend', `<span class="g-tag l">${LIVE_SVG}</span>`);
    if (it.type === 'video') cell.insertAdjacentHTML('beforeend', `<span class="g-tag r">${dur(it.duration || 0)}</span>`);
    cell.onclick = () => openViewer(i);
    gGrid.append(cell);
  });
  $('#gEmpty').style.display = items.length ? 'none' : 'flex';
  const nPhoto = items.filter(i => i.type !== 'video').length, nVid = items.length - nPhoto;
  $('#gCount').textContent = items.length ? [nPhoto && nPhoto + ' foto', nVid && nVid + ' video'].filter(Boolean).join(', ') : '';
}
thumbEl.onclick = openGallery;
$('#gDone').onclick = closeGallery;

/* ================= Penampil ================= */
const viewer = $('#viewer'), vStage = $('#vStage'), vLive = $('#vLive');
let viewerOpen = false, vIndex = 0, vUrls = [], liveVid = null, holdT = 0, vg = null;

function openViewer(i) { vIndex = i; viewerOpen = true; viewer.classList.add('open'); renderViewer(); }
function closeViewer() {
  viewerOpen = false; viewer.classList.remove('open');
  setTimeout(() => { if (!viewerOpen) { clearViewer(); } }, 450);
}
function clearViewer() { vUrls.forEach(URL.revokeObjectURL); vUrls = []; vStage.innerHTML = ''; liveVid = null; }
function navViewer(d) {
  const n = vIndex + d;
  if (n < 0 || n >= items.length) return;
  vIndex = n; renderViewer();
}
function renderViewer() {
  clearViewer();
  const it = items[vIndex];
  if (!it) return closeViewer();
  const sUrl = URL.createObjectURL(it.still); vUrls.push(sUrl);
  if (it.type === 'video') {
    const v = document.createElement('video');
    const cUrl = URL.createObjectURL(it.clip); vUrls.push(cUrl);
    v.src = cUrl; v.poster = sUrl; v.controls = true; v.playsInline = true;
    vStage.append(v);
  } else {
    const img = new Image(); img.src = sUrl; img.draggable = false; img.alt = '';
    vStage.append(img);
    if (it.type === 'live' && it.clip) {
      const cUrl = URL.createObjectURL(it.clip); vUrls.push(cUrl);
      liveVid = document.createElement('video');
      liveVid.src = cUrl; liveVid.muted = true; liveVid.playsInline = true; liveVid.preload = 'auto';
      liveVid.className = 'live-layer';
      liveVid.onended = stopLive;
      vStage.append(liveVid);
    }
  }
  const d = new Date(it.created);
  $('#vDate').textContent = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  $('#vTime').textContent = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }).replace(':', '.');
  vLive.classList.toggle('show', !!liveVid);
  vLive.classList.remove('playing');
  if (liveVid) setTimeout(() => { if (liveVid) playLive(); }, 350);
}
function playLive() {
  if (!liveVid) return;
  try { liveVid.currentTime = 0; } catch (_) {}
  liveVid.classList.add('show'); vLive.classList.add('playing');
  const p = liveVid.play(); if (p && p.catch) p.catch(() => stopLive());
}
function stopLive() {
  if (!liveVid) return;
  liveVid.pause(); liveVid.classList.remove('show'); vLive.classList.remove('playing');
}
vLive.onclick = () => (liveVid && liveVid.classList.contains('show')) ? stopLive() : playLive();

vStage.addEventListener('pointerdown', e => {
  if (e.target.tagName === 'VIDEO' && e.target.controls) return;
  vg = { x0: e.clientX, y0: e.clientY, moved: false };
  clearTimeout(holdT);
  holdT = setTimeout(() => { if (vg && !vg.moved) { vg.held = true; playLive(); } }, 260);
});
vStage.addEventListener('pointermove', e => {
  if (!vg) return;
  if (Math.hypot(e.clientX - vg.x0, e.clientY - vg.y0) > 12) { vg.moved = true; clearTimeout(holdT); }
});
const endV = e => {
  clearTimeout(holdT);
  if (!vg) return;
  const dx = e.clientX - vg.x0, dy = e.clientY - vg.y0;
  if (vg.held) stopLive();
  else if (Math.abs(dx) > 60 && Math.abs(dy) < 70) navViewer(dx < 0 ? 1 : -1);
  vg = null;
};
vStage.addEventListener('pointerup', endV);
vStage.addEventListener('pointercancel', () => { clearTimeout(holdT); if (vg && vg.held) stopLive(); vg = null; });
$('#vBack').onclick = () => { closeViewer(); renderGallery(); };

/* Aksi: unduh, bagikan, hapus */
const stamp = t => { const d = new Date(t); return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`; };
const extOf = m => (m || '').includes('mp4') ? 'mp4' : 'webm';
/* Motion Photo: satu file JPG berisi foto + klip MP4 (dibaca Google Photos / galeri Samsung sebagai Live) */
async function buildMotionPhoto(stillBlob, clipBlob) {
  const jpg = new Uint8Array(await stillBlob.arrayBuffer());
  if (jpg[0] !== 0xFF || jpg[1] !== 0xD8) throw new Error('bukan jpeg');
  const xmp = '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>' +
    '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">' +
    '<rdf:Description rdf:about="" xmlns:GCamera="http://ns.google.com/photos/1.0/camera/" ' +
    'xmlns:Container="http://ns.google.com/photos/1.0/container/" xmlns:Item="http://ns.google.com/photos/1.0/container/item/" ' +
    'GCamera:MotionPhoto="1" GCamera:MotionPhotoVersion="1" GCamera:MotionPhotoPresentationTimestampUs="1500000">' +
    '<Container:Directory><rdf:Seq>' +
    '<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="image/jpeg" Item:Semantic="Primary" Item:Length="0" Item:Padding="0"/></rdf:li>' +
    '<rdf:li rdf:parseType="Resource"><Container:Item Item:Mime="video/mp4" Item:Semantic="MotionPhoto" Item:Length="' + clipBlob.size + '" Item:Padding="0"/></rdf:li>' +
    '</rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>';
  const head = new TextEncoder().encode('http://ns.adobe.com/xap/1.0/\0' + xmp);
  const len = head.length + 2;
  const seg = new Uint8Array(4 + head.length);
  seg[0] = 0xFF; seg[1] = 0xE1; seg[2] = len >> 8; seg[3] = len & 255; seg.set(head, 4);
  return new Blob([jpg.subarray(0, 2), seg, jpg.subarray(2), clipBlob], { type: 'image/jpeg' });
}
async function filesFor(it) {
  const base = (it.type === 'video' ? 'VID_' : 'IMG_') + stamp(it.created);
  if (it.type === 'video') return [new File([it.clip], `${base}.${extOf(it.clipMime)}`, { type: it.clipMime })];
  if (it.type === 'live' && it.clip) {
    if (extOf(it.clipMime) === 'mp4') {
      try {
        const mp = await buildMotionPhoto(it.still, it.clip);
        return [new File([mp], `MVIMG_${stamp(it.created)}.jpg`, { type: 'image/jpeg' })];
      } catch (e) { console.error('Motion Photo gagal', e); }
    }
    return [new File([it.still], `${base}.jpg`, { type: 'image/jpeg' }),
      new File([it.clip], `${base}_LIVE.${extOf(it.clipMime)}`, { type: it.clipMime })];
  }
  return [new File([it.still], `${base}.jpg`, { type: 'image/jpeg' })];
}

/* Simpan ke galeri HP (aplikasi native via Capacitor) */
const isNative = () => !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform());
const fileToB64 = f => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(',')[1]); r.onerror = rej; r.readAsDataURL(f); });
async function saveToGallery(it) {
  if (!isNative()) return false;
  const P = window.Capacitor.Plugins || {};
  if (!P.Filesystem || !P.Media) return false;
  try {
    for (const f of await filesFor(it)) {
      const w = await P.Filesystem.writeFile({ path: f.name, data: await fileToB64(f), directory: 'CACHE' });
      if (f.type.startsWith('video')) await P.Media.saveVideo({ path: w.uri });
      else await P.Media.savePhoto({ path: w.uri });
      P.Filesystem.deleteFile({ path: f.name, directory: 'CACHE' }).catch(() => {});
    }
    return true;
  } catch (e) { console.error('Simpan galeri gagal', e); toast('Gagal menyimpan ke galeri HP'); return false; }
}
async function download(files) {
  for (const f of files) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(f); a.download = f.name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    await sleep(450);
  }
}
$('#vDownload').onclick = async () => {
  const it = items[vIndex]; if (!it) return;
  if (await saveToGallery(it)) return toast('Tersimpan di galeri HP');
  await download(await filesFor(it));
  toast('Tersimpan');
};
$('#vShare').onclick = async () => {
  const it = items[vIndex]; if (!it) return;
  const files = await filesFor(it);
  try {
    if (navigator.canShare && navigator.canShare({ files })) await navigator.share({ files });
    else { await download(files); toast('Berbagi tidak didukung, file diunduh'); }
  } catch (e) { if (e.name !== 'AbortError') toast('Gagal membagikan'); }
};
const sheet = $('#sheet');
$('#vDelete').onclick = () => sheet.classList.add('open');
$('#sheetNo').onclick = () => sheet.classList.remove('open');
sheet.addEventListener('pointerdown', e => { if (e.target === sheet) sheet.classList.remove('open'); });
$('#sheetOk').onclick = async () => {
  sheet.classList.remove('open');
  const it = items[vIndex]; if (!it) return;
  await CamDB.del(it.id);
  items.splice(vIndex, 1);
  if (state.latest && state.latest.id === it.id) { const all = await CamDB.all(); state.latest = all[0] || null; setThumb(state.latest); }
  if (!items.length) { closeViewer(); await renderGallery(); return; }
  vIndex = Math.min(vIndex, items.length - 1);
  renderViewer();
  toast('Dihapus', 1200);
};

/* ================= Siklus hidup ================= */
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { if (state.recording) stopRecording(); stopCamera(); }
  else if (!state.stream && !state.denied) startCamera();
});
window.addEventListener('pagehide', stopCamera);
let rsT = 0;
window.addEventListener('resize', () => { clearTimeout(rsT); rsT = setTimeout(() => { layout(); updateModes(); }, 60); });

/* ================= Mulai ================= */
(async function init() {
  app.dataset.mode = state.mode;
  updateTopUI();
  layout(); updateModes();
  requestAnimationFrame(() => { layout(); updateModes(); });
  try { const all = await CamDB.all(); state.latest = all[0] || null; setThumb(state.latest); } catch (_) {}
  await startCamera();
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();

})();
