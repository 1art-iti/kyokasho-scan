// 撮影画面：映像の中のページを追いかけて枠を出し、手動または自動で撮る
import { h, add, fill, iconBtn, btn, segmented, toast, guard, explain } from './ui.js';
import * as store from './store.js';
import { desk } from './imaging.js';
import { kick, pause } from './pipeline.js';
import { go, choose, importPhotos } from './screens.js';
import { note } from './log.js';

export async function cameraScreen(root, chapterId) {
  const c = await store.getChapter(chapterId);
  if (!c || c.remoteOnly) return go(c ? `#/c/${chapterId}` : '#/');
  const s = { ...(await store.getSettings()) };
  root.classList.add('camera');
  let stream = null, alive = true, live = { quad: null, score: 0 }, shots = [], shooting = false, lock = null, audio = null, torch = false;
  const video = h('video', { playsinline: true, muted: true, autoplay: true }), over = h('canvas', { class: 'over' }), flash = h('div', { class: 'flash' });
  const msg = h('p', { class: 'cam-msg', role: 'status' }), thumb = h('button', { type: 'button', class: 'last', 'aria-label': '撮ったページを見る', onclick: () => go(`#/c/${chapterId}`) });
  const shutter = h('button', { type: 'button', class: 'shutter', 'aria-label': '撮影', onclick: guard(() => shoot()) });
  const autoBtn = iconBtn('auto', '自動撮影', () => setAuto(!s.autoShutter)), torchBtn = iconBtn('bolt', 'ライト', () => setTorch(!torch), { hidden: true });
  const undoBtn = iconBtn('undo', '直前の1枚を取り消す', undo, { disabled: true });
  const view = h('div', { class: 'finder' }, video, over, flash, msg);
  add(root, [
    h('header', { class: 'cam-top' }, iconBtn('close', '撮影を終わる', () => go(`#/c/${chapterId}`)), segmented('撮り方', [['1', '1ページ', 'one'], ['2', '見開き', 'two']], s.spread ? '2' : '1', async (v) => { s.spread = v === '2'; reset(); await store.setSettings({ spread: s.spread }); }), h('div', { class: 'bar-right' }, torchBtn, iconBtn('rotate', '写真の向きを変える', turn))),
    view, h('footer', { class: 'cam-bottom' }, thumb, undoBtn, shutter, h('div', { class: 'auto-wrap' }, autoBtn, h('small', null, '自動')), h('span'))]);

  const say = (t) => { if (msg.textContent !== t) msg.textContent = t; };
  // ---- カメラの開始と終了 ----
  async function start() {
    stop();
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('none'), { name: 'NotFoundError' });
      const got = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 4032 }, height: { ideal: 3024 }, frameRate: { ideal: 30, max: 30 } } });
      if (!alive) return got.getTracks().forEach((t) => t.stop());
      stream = got;
      video.srcObject = stream;
      await video.play().catch(() => {});
      const tr = stream.getVideoTracks()[0], cap = tr.getCapabilities?.() || {};
      torchBtn.hidden = !cap.torch;
      if (cap.focusMode?.includes?.('continuous')) tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      tr.addEventListener('ended', () => { if (alive && document.visibilityState === 'visible') setTimeout(() => alive && start(), 500); });
      const long = Math.max(video.videoWidth, video.videoHeight);
      if (long && long < 1900) toast('このカメラの映像は粗めです。文字が小さい本は、iPhoneの「カメラ」で撮って「写真を追加」から取り込むと、よりきれいです', { ms: 9000 });
      loop();
    } catch (e) { if (alive) problem(e); }
  }
  function stop() { stream?.getTracks().forEach((t) => t.stop()); stream = null; torch = false; }
  function problem(e) {
    note('camera', e);
    const t = e.name === 'NotAllowedError' ? ['カメラを使う許可がありません', 'iPhoneの「設定」→「アプリ」→「Safari」→「カメラ」で「許可」または「確認」を選んでから、もう一度試してください。'] : e.name === 'NotReadableError' ? ['カメラを使えませんでした', 'ほかのアプリがカメラを使っていないか確かめてください。'] : ['カメラが見つかりません', '撮った写真を取り込むことはできます。'];
    fill(view, h('div', { class: 'cam-none' }, h('h2', null, t[0]), h('p', null, t[1]), btn('写真を追加', async () => { const f = await choose('image/*', true); if (f.length) { go(`#/c/${chapterId}`); await importPhotos(chapterId, f); } }, { ic: 'image', kind: 'primary' }), btn('もう一度試す', () => { fill(view, video, over, flash, msg); start(); })));
    shutter.disabled = true;
  }
  async function setTorch(on) { await stream?.getVideoTracks()[0]?.applyConstraints({ advanced: [{ torch: on }] }); torch = on; torchBtn.classList.toggle('on', on); }
  async function turn() { s.camRot = (s.camRot + 90) % 360; await store.setSettings({ camRot: s.camRot }); reset(); toast(s.camRot ? `撮った写真を右に${s.camRot}度回して保存します` : '写真をそのままの向きで保存します'); }

  // ---- 自動撮影：ページが止まったら撮り、次のページにめくられるまで待つ ----
  let prev = null, still = 0, lastShot = null, movedSince = true, undone = false;
  function reset() { prev = null; still = 0; live = { quad: null, score: 0 }; paint(); }
  const diff = (a, b) => { let t = 0; for (let i = 0; i < a.length; i++) t += Math.min(40, Math.abs(a[i] - b[i])); return t / a.length; };
  function judge(r) {
    const d = prev ? diff(prev, r.sig) : 99;
    prev = r.sig;
    if (d > 7) { movedSince = true; undone = false; }
    still = d < 2.4 ? still + 1 : 0;
    const good = r.quad && r.score > 0.45;
    if (!s.autoShutter) return say(good ? (d < 4 ? 'きれいに撮れます' : '少し止めてください') : (s.spread ? '見開き全体を画面に入れてください' : 'ページ全体を画面に入れてください'));
    if (!good) return say('本全体を画面に入れてください');
    // 取り消した直後に同じページを勝手に撮り直さない。本が動くか、撮影ボタンが押されるまで待つ
    if (undone) return say('取り消しました。撮り直すときは撮影ボタンを押してください');
    if (!movedSince || (lastShot && diff(lastShot, r.sig) < 3)) return say('撮りました。次のページへめくってください');
    if (still < 4) return say('そのまま動かさないでください');
    shoot(r.sig).catch((e) => toast(explain(e), { kind: 'bad' }));
  }
  async function setAuto(on) { s.autoShutter = on; autoBtn.classList.toggle('on', on); movedSince = true; undone = false; lastShot = null; still = 0; await store.setSettings({ autoShutter: on }); if (on) { beep(0); toast('ページが止まると自動で撮ります。スマホを台などに固定すると楽です'); } }

  let looping = false;
  async function loop() {
    if (looping) return;
    looping = true;
    try {
      while (alive && stream) {
        const t0 = performance.now();
        if (document.visibilityState === 'visible' && video.videoWidth && !shooting) {
          try {
            const f = small();
            const r = await desk.call('live', { rgba: f.data.buffer, w: f.width, h: f.height, spread: s.spread }, [f.data.buffer]);
            if (!alive) break;
            live = r; paint(); if (!shooting) judge(r);
          } catch (e) { note('live', e); await wait(600); }
        }
        await wait(Math.max(40, 150 - (performance.now() - t0)));
      }
    } finally { looping = false; }
  }
  const mini = h('canvas'), mg = mini.getContext('2d', { willReadFrequently: true });
  function small() {
    const k = 400 / Math.max(video.videoWidth, video.videoHeight), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k), side = s.camRot % 180 !== 0;
    mini.width = side ? hh : w; mini.height = side ? w : hh;
    mg.translate(mini.width / 2, mini.height / 2); mg.rotate(s.camRot * Math.PI / 180); mg.drawImage(video, -w / 2, -hh / 2, w, hh);
    return mg.getImageData(0, 0, mini.width, mini.height);
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  function paint() {
    const vw = video.videoWidth, vh = video.videoHeight, r = view.getBoundingClientRect(), d = Math.min(3, devicePixelRatio || 1);
    if (!vw) return;
    if (over.width !== Math.round(r.width * d) || over.height !== Math.round(r.height * d)) { over.width = Math.round(r.width * d); over.height = Math.round(r.height * d); }
    const g = over.getContext('2d'), k = Math.min(over.width / vw, over.height / vh), ox = (over.width - vw * k) / 2, oy = (over.height - vh * k) / 2;
    g.clearRect(0, 0, over.width, over.height);
    if (!live.quad) return;
    // 向きを変えて解析した枠を、画面の向きに戻す
    const un = (p) => ({ 0: [p.x, p.y], 90: [p.y, 1 - p.x], 180: [1 - p.x, 1 - p.y], 270: [1 - p.y, p.x] })[s.camRot];
    const q = live.quad.map((p) => { const [x, y] = un(p); return [ox + x * vw * k, oy + y * vh * k]; });
    g.beginPath(); q.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); g.closePath();
    g.fillStyle = 'rgba(255,67,56,.14)'; g.fill();
    g.strokeStyle = live.score > 0.45 ? '#ff4338' : 'rgba(255,255,255,.7)'; g.lineWidth = 3 * d; g.lineJoin = 'round'; g.stroke();
    if (s.spread) { g.setLineDash([8 * d, 8 * d]); g.lineWidth = 1.5 * d; g.beginPath(); g.moveTo((q[0][0] + q[1][0]) / 2, (q[0][1] + q[1][1]) / 2); g.lineTo((q[2][0] + q[3][0]) / 2, (q[2][1] + q[3][1]) / 2); g.stroke(); g.setLineDash([]); }
  }

  async function grab() {
    const w = video.videoWidth, hh = video.videoHeight, side = s.camRot % 180 !== 0;
    const cv = h('canvas', { width: side ? hh : w, height: side ? w : hh }), g = cv.getContext('2d');
    g.translate(cv.width / 2, cv.height / 2); g.rotate(s.camRot * Math.PI / 180); g.drawImage(video, -w / 2, -hh / 2);
    const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.93));
    cv.width = cv.height = 0;
    if (!blob) throw new Error('撮影できませんでした。もう一度試してください');
    return blob;
  }
  async function shoot(sig = prev) {
    if (shooting || !video.videoWidth) return;
    shooting = true;
    try {
      flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
      const blob = await grab();
      shots.push(await store.addPhoto(chapterId, blob, { spread: s.spread }));
      lastShot = sig; movedSince = false; undone = false; still = 0;
      beep(880);
      const u = URL.createObjectURL(blob);
      const im = h('img', { src: u, alt: '' }); im.onload = () => URL.revokeObjectURL(u);
      fill(thumb, im, h('b', null, String(shots.length)));
      undoBtn.disabled = false;
      kick();
    } finally { shooting = false; }
  }
  async function undo() {
    const src = shots.pop();
    if (!src) return;
    const ids = (await store.listPages(chapterId)).filter((p) => p.srcId === src).map((p) => p.id);
    await store.deletePages(chapterId, ids);
    fill(thumb, shots.length ? h('b', null, String(shots.length)) : null);
    undoBtn.disabled = !shots.length;
    undone = true; lastShot = null;
    toast('直前の1枚を取り消しました');
  }
  function beep(f) {
    if (!s.sound) return;
    try {
      audio ??= new (window.AudioContext || window.webkitAudioContext)();
      audio.resume().catch(() => {});
      if (!f) return;
      const o = audio.createOscillator(), g = audio.createGain(), t = audio.currentTime;
      o.frequency.value = f; g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
      o.connect(g).connect(audio.destination); o.start(t); o.stop(t + 0.13);
    } catch { /* 音が出せなくても撮影は続ける */ }
  }
  const key = (e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.target.closest?.('button,input')) { e.preventDefault(); guard(() => shoot())(); } };
  const vis = () => { if (document.visibilityState === 'visible') { const t = stream?.getVideoTracks()[0]; if (!t || t.readyState !== 'live' || t.muted) start(); keepAwake(); } };
  async function keepAwake() { try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 使えない端末もある */ } }
  addEventListener('keydown', key);
  document.addEventListener('visibilitychange', vis);
  autoBtn.classList.toggle('on', s.autoShutter);
  pause(true); // 撮影中は文字の読み取りを休んで、動きを軽くする
  start();
  keepAwake();
  return () => {
    alive = false; stop(); video.srcObject = null;
    removeEventListener('keydown', key); document.removeEventListener('visibilitychange', vis);
    lock?.release?.().catch(() => {}); audio?.close?.().catch(() => {});
    pause(false);
  };
}
