// 撮影画面：映像の中のページを追いかけて枠を出し、手動または自動で撮る
import { h, add, fill, iconBtn, btn, segmented, toast, guard, explain } from './ui.js';
import * as store from './store.js';
import { desk } from './imaging.js';
import { kick, pause } from './pipeline.js';
import { go, choose, importPhotos } from './screens.js';
import { note } from './log.js';
import { Steady } from './steady.js';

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

  // ---- 自動撮影：ページが落ち着いたら撮り、次のページにめくられるまで待つ ----
  const steady = new Steady();
  let undone = false, waitFrom = 0;
  function reset() { steady.reset(); live = { quad: null, score: 0 }; paint(); }
  async function judge(r) {
    const now = performance.now(), state = steady.push(r, now);
    if (!s.autoShutter) return say(state === 'lost' ? (s.spread ? '見開き全体を画面に入れてください' : 'ページ全体を画面に入れてください') : steady.speed < 1.2 ? 'きれいに撮れます' : '少し止めてください');
    if (state !== 'moving' && state !== 'ready') waitFrom = 0;
    if (state === 'lost') return say('本全体を画面に入れてください');
    if (undone && state !== 'ready') return say('取り消しました。撮り直すときは撮影ボタンを押してください');
    if (state === 'done') return say('撮りました。次のページへめくってください');
    if (state === 'moving') { waitFrom ||= now; return say(now - waitFrom > 5000 ? '揺れが大きいようです。撮影ボタンでも撮れます' : 'そのまま動かさないでください'); }
    waitFrom = 0;
    try { await shoot(true); } catch (e) { steady.took(performance.now() + 2000); toast(explain(e), { kind: 'bad' }); }
  }
  async function setAuto(on) { s.autoShutter = on; autoBtn.classList.toggle('on', on); undone = false; steady.forget(); desk.call('forget').catch(() => {}); await store.setSettings({ autoShutter: on }); if (on) { beep(0); toast('ページが落ち着くと自動で撮ります。片手で本を押さえたままでも撮れます', { ms: 5000 }); } }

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
            live = r; paint(); if (!shooting) await judge(r);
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

  function snap(long = Infinity) {
    const k = Math.min(1, long / Math.max(video.videoWidth, video.videoHeight)), w = Math.round(video.videoWidth * k), hh = Math.round(video.videoHeight * k), side = s.camRot % 180 !== 0;
    const cv = h('canvas', { width: side ? hh : w, height: side ? w : hh }), g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.translate(cv.width / 2, cv.height / 2); g.rotate(s.camRot * Math.PI / 180); g.drawImage(video, -w / 2, -hh / 2, w, hh);
    return cv;
  }
  /** いま写したページを、直前に撮ったページと見比べる。keep なら、これを「直前に撮ったページ」として覚える */
  async function compare(cv, keep) {
    const k = Math.min(1, 1000 / Math.max(cv.width, cv.height)), c = h('canvas', { width: Math.round(cv.width * k), height: Math.round(cv.height * k) }), g = c.getContext('2d', { willReadFrequently: true });
    g.imageSmoothingQuality = 'high';
    g.drawImage(cv, 0, 0, c.width, c.height);
    const f = g.getImageData(0, 0, c.width, c.height);
    c.width = c.height = 0;
    return desk.call('print', { rgba: f.data.buffer, w: f.width, h: f.height, spread: s.spread, keep }, [f.data.buffer]);
  }
  async function shoot(auto = false) {
    if (shooting || !video.videoWidth) return;
    shooting = true;
    let cv = null;
    try {
      const light = auto && steady.shot && !steady.shot.turned; // めくられた様子がないときは、小さい画像で軽く確かめるだけにする
      cv = snap(light ? 1000 : Infinity);
      if (auto) {
        const r = await compare(cv, false);
        if (!alive || !s.autoShutter) return;
        if (!r.found) return steady.reset();
        if (r.same) return steady.took(performance.now()); // まだめくられていない
        if (light) return steady.turned(); // 別のページだった。次に落ち着いた瞬間に撮る
      }
      flash.classList.remove('go'); void flash.offsetWidth; flash.classList.add('go');
      const blob = await new Promise((r) => cv.toBlob(r, 'image/jpeg', 0.93));
      if (!blob) throw new Error('撮影できませんでした。もう一度試してください');
      shots.push(await store.addPhoto(chapterId, blob, { spread: s.spread }));
      undone = false;
      beep(880);
      await compare(cv, true).catch((e) => note('print', e));
      steady.took(performance.now());
      const u = URL.createObjectURL(blob);
      const im = h('img', { src: u, alt: '' }); im.onload = () => URL.revokeObjectURL(u);
      fill(thumb, im, h('b', null, String(shots.length)));
      undoBtn.disabled = false;
      kick();
    } finally { shooting = false; if (cv) cv.width = cv.height = 0; }
  }
  async function undo() {
    const src = shots.pop();
    if (!src) return;
    const ids = (await store.listPages(chapterId)).filter((p) => p.srcId === src).map((p) => p.id);
    await store.deletePages(chapterId, ids);
    fill(thumb, shots.length ? h('b', null, String(shots.length)) : null);
    undoBtn.disabled = !shots.length;
    undone = true; // 同じページを勝手に撮り直さない。めくられるか、撮影ボタンが押されるまで待つ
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
