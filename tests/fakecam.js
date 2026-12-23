// テスト用：カメラの代わりに「ページをめくっていく映像」を流す
import { photo } from './synth.js';
export async function fakeCamera(seeds, { W = 2400, H = 1800, hold = 3200, flip = 900, shake = 1.2 } = {}) {
  const shots = [];
  for (const seed of seeds) { shots.push(photo({ seed: 7, W, H, noise: 3 }).canvas); const p = photo({ seed, W, H, noise: 3 }); shots[shots.length - 1] = p.canvas; await new Promise((r) => setTimeout(r)); }
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const g = c.getContext('2d'), t0 = performance.now();
  const state = { index: 0 };
  const tick = () => {
    const t = performance.now() - t0, cyc = hold + flip, i = Math.min(shots.length - 1, Math.floor(t / cyc)), f = t - i * cyc;
    state.index = i;
    g.drawImage(shots[i], (Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake);
    if (f > hold && i < shots.length - 1) { const k = (f - hold) / flip; g.fillStyle = '#c9a184'; g.fillRect(W * (1 - k), H * 0.2, W * 0.35, H * 0.8); g.fillStyle = '#eee'; g.fillRect(W * (0.9 - k), H * 0.1, W * 0.12, H * 0.8); }
    state.timer = setTimeout(tick, 33);
  };
  tick();
  navigator.mediaDevices.getUserMedia = async () => c.captureStream(30);
  return state;
}
