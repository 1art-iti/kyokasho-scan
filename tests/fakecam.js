// テスト用：カメラの代わりに「ページをめくっていく映像」を流す。amp は手持ちの揺れ（shake.js の HOLD）、hands は本を押さえる手
import { photo } from './synth.js';
import { pose } from './shake.js';
export async function fakeCamera(nos, { W = 2000, H = 1500, hold = 5000, flip = 800, amp = 0.0003, hands = null, desk = 'wood', spread = true, again = false } = {}) {
  const shots = [];
  for (const [i, no] of nos.entries()) { shots.push(photo({ seed: 7 + (hands ? i % 3 : 0), no, mix: true, W, H, noise: 3, hands: hands && hands[i % hands.length], desk, spread }).canvas); await new Promise((r) => setTimeout(r)); }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d', { alpha: false }), state = { index: 0, frames: 0, t0: performance.now() };
  const put = (cv, p) => { g.setTransform(1, 0, 0, 1, W / 2 + p[0] * W, H / 2 + p[1] * W); g.rotate(p[2]); g.drawImage(cv, -W * 0.53, -H * 0.53, W * 1.06, H * 1.06); };
  const tick = () => {
    const t = performance.now() - state.t0, cyc = hold + flip, i = Math.min(shots.length - 1, Math.floor(t / cyc)), f = t - i * cyc, p = pose(t / 1000, amp);
    state.index = i; state.frames++;
    put(shots[i], p);
    if (f > hold && i < shots.length - 1) { // めくる：右のページが左へ倒れていき、手も一緒に動く
      const k = (f - hold) / flip, x = W * (0.5 + 0.42 * Math.cos(Math.PI * k));
      g.save(); g.beginPath(); g.rect(x - W * 0.53 - W / 2 + W * 0.5, -H, W * 2, H * 2); g.clip(); g.drawImage(shots[i + 1], -W * 0.53, -H * 0.53, W * 1.06, H * 1.06); g.restore();
      g.setTransform(1, 0, 0, 1, 0, 0);
      g.fillStyle = '#e9e6dc'; g.beginPath(); g.moveTo(W / 2, H * 0.12); g.lineTo(x, H * (0.12 - 0.08 * Math.sin(Math.PI * k))); g.lineTo(x, H * (0.9 + 0.06 * Math.sin(Math.PI * k))); g.lineTo(W / 2, H * 0.9); g.fill();
      g.fillStyle = '#d9a583'; g.beginPath(); g.ellipse(x, H * 0.8, W * 0.05, H * 0.2, 0.5, 0, 7); g.fill();
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    state.timer = setTimeout(tick, 33);
  };
  tick();
  navigator.mediaDevices.getUserMedia = async () => { state.t0 = performance.now(); return c.captureStream(30); };
  return state;
}
