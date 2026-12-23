// ページの切り出し（台形・反り補正）と、影消し・くっきり補正。
import { homography, UNIT, dist } from './geometry.js';

/**
 * 写真からページを切り出して、まっすぐな長方形にする。
 * @param src {data,width,height} 元の写真（RGBA）
 * @param quad 四隅（0〜1）  @param curves 反り（なければ null）
 */
export function warpPage(src, quad, curves, maxLong) {
  const W = src.width, H = src.height, S = src.data;
  const q = quad.map((p) => ({ x: p.x * W, y: p.y * H }));
  let ow = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), oh = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const k = Math.min(1, maxLong / Math.max(ow, oh));
  ow = Math.max(16, Math.round(ow * k)); oh = Math.max(16, Math.round(oh * k));
  const out = new Uint8ClampedArray(ow * oh * 4);
  const M = homography(UNIT, q);
  if (!M) return { data: out.fill(255), width: ow, height: oh };
  const ss = k < 0.62 ? 2 : 1; // 大きく縮めるときは細かく拾って平均する
  const top = expand(curves?.top, ow * ss), bot = expand(curves?.bottom, ow * ss);
  const maxX = W - 1.001, maxY = H - 1.001, inv = 1 / (ss * ss);
  for (let y = 0; y < oh; y++) {
    for (let x = 0; x < ow; x++) {
      let r = 0, gg = 0, b = 0;
      for (let sy = 0; sy < ss; sy++) {
        const v0 = (y * ss + sy + 0.5) / (oh * ss);
        for (let sx = 0; sx < ss; sx++) {
          const ix = x * ss + sx, u = (ix + 0.5) / (ow * ss);
          const v = top[ix] + v0 * (1 + bot[ix] - top[ix]);
          const d = 1 / (M[6] * u + M[7] * v + M[8]);
          let px = (M[0] * u + M[1] * v + M[2]) * d - 0.5, py = (M[3] * u + M[4] * v + M[5]) * d - 0.5;
          px = px < 0 ? 0 : px > maxX ? maxX : px; py = py < 0 ? 0 : py > maxY ? maxY : py;
          const xi = px | 0, yi = py | 0, fx = px - xi, fy = py - yi;
          const a = (yi * W + xi) * 4, c = a + W * 4;
          const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
          r += S[a] * w00 + S[a + 4] * w10 + S[c] * w01 + S[c + 4] * w11;
          gg += S[a + 1] * w00 + S[a + 5] * w10 + S[c + 1] * w01 + S[c + 5] * w11;
          b += S[a + 2] * w00 + S[a + 6] * w10 + S[c + 2] * w01 + S[c + 6] * w11;
        }
      }
      const o = (y * ow + x) * 4;
      out[o] = r * inv; out[o + 1] = gg * inv; out[o + 2] = b * inv; out[o + 3] = 255;
    }
  }
  return { data: out, width: ow, height: oh };
}

function expand(off, n) {
  const out = new Float32Array(n);
  if (!off || off.length < 2) return out;
  const m = off.length - 1;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n * m, k = Math.min(m - 1, t | 0), f = t - k;
    // Catmull-Rom でなめらかにつなぐ
    const p0 = off[Math.max(0, k - 1)], p1 = off[k], p2 = off[k + 1], p3 = off[Math.min(m, k + 2)];
    out[i] = 0.5 * (2 * p1 + (p2 - p0) * f + (2 * p0 - 5 * p1 + 4 * p2 - p3) * f * f + (3 * p1 - p0 - 3 * p2 + p3) * f * f * f);
  }
  return out;
}

const percentile = (arr, p) => { const s = Float32Array.from(arr).sort(); return s[Math.min(s.length - 1, Math.floor(s.length * p))]; };

function slide(src, w, h, r, max) {
  const pick = max ? Math.max : Math.min;
  const t = new Float32Array(w * h), o = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = src[y * w + x];
    for (let k = -r; k <= r; k++) v = pick(v, src[y * w + Math.max(0, Math.min(w - 1, x + k))]);
    t[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = t[y * w + x];
    for (let k = -r; k <= r; k++) v = pick(v, t[Math.max(0, Math.min(h - 1, y + k)) * w + x]);
    o[y * w + x] = v;
  }
  return o;
}

/** 暗い部分（文字・図）を周りの明るさで埋める。端の影（のど側など）は影として残す */
function closing(src, w, h, r) {
  const W = w + 2 * r, H = h + 2 * r, pad = new Float32Array(W * H), out = new Float32Array(w * h);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    pad[y * W + x] = src[Math.max(0, Math.min(h - 1, y - r)) * w + Math.max(0, Math.min(w - 1, x - r))];
  }
  const c = slide(slide(pad, W, H, r, true), W, H, r, false);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[y * w + x] = c[(y + r) * W + x + r];
  return out;
}

function smooth(src, w, h, times) {
  let a = src;
  for (let n = 0; n < times; n++) {
    const b = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      let s = 0, c = 0;
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
        const xx = x + i, yy = y + j;
        if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
        const wt = (2 - Math.abs(i)) * (2 - Math.abs(j));
        s += a[yy * w + xx] * wt; c += wt;
      }
      b[y * w + x] = s / c;
    }
    a = b;
  }
  return a;
}

/**
 * 影や照明ムラを消して、紙を白くする。画像 img を直接書き換える。
 * mode: 'auto'（色があればカラー、なければ白黒） | 'color' | 'gray' | 'original'
 * @returns {color, sharp} color: カラーで仕上げたか / sharp: ピントの目安（大きいほどくっきり）
 */
export function enhance(img, mode) {
  const { data: d, width: w, height: h } = img;
  const B = Math.max(6, Math.round(Math.max(w, h) / 190));
  const gw = Math.ceil(w / B), gh = Math.ceil(h / B);
  // 1. 小さなマスごとに「紙の明るさ」と「紙の色」を測る
  const L = new Float32Array(gw * gh), cr = new Float32Array(gw * gh), cb = new Float32Array(gw * gh);
  for (let by = 0; by < gh; by++) for (let bx = 0; bx < gw; bx++) {
    const x0 = bx * B, y0 = by * B, x1 = Math.min(w, x0 + B), y1 = Math.min(h, y0 + B);
    let s = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * w + x) * 4; s += d[o] * 77 + d[o + 1] * 150 + d[o + 2] * 29; n++; }
    const m = s / n;
    let sl = 0, r = 0, g = 0, b = 0, c = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const o = (y * w + x) * 4, l = d[o] * 77 + d[o + 1] * 150 + d[o + 2] * 29;
      if (l >= m) { sl += l; r += d[o]; g += d[o + 1]; b += d[o + 2]; c++; }
    }
    const i = by * gw + bx;
    L[i] = sl / c / 256; cr[i] = r / Math.max(1, g); cb[i] = b / Math.max(1, g);
  }
  // ピントの目安：輪郭の急さ ÷ 文字の濃さ
  const sharp = sharpness(d, w, h);
  const p90 = percentile(L, 0.9);
  if (mode === 'original') return { color: true, sharp };

  // 2. 文字や図で暗くなったマスを周りの明るさで埋め、なめらかにする
  const R = 8;
  let bg = closing(L, gw, gh, R);
  const floor = p90 * 0.42; // 大きな写真が白く飛びすぎるのを防ぐ
  for (let i = 0; i < bg.length; i++) bg[i] = Math.max(bg[i], floor);
  bg = smooth(bg, gw, gh, 2);
  // 紙の色かぶり（黄色い照明など）は、明るいマスの中央値から求める
  const br = [], bb = [];
  for (let i = 0; i < L.length; i++) if (L[i] > bg[i] * 0.93 && L[i] > p90 * 0.5) { br.push(cr[i]); bb.push(cb[i]); }
  const clampT = (v) => Math.max(0.8, Math.min(1.25, v));
  const tr = br.length > 20 ? clampT(percentile(br, 0.5)) : 1, tb = bb.length > 20 ? clampT(percentile(bb, 0.5)) : 1;
  const tl = 0.3 * tr + 0.59 + 0.11 * tb;

  // 3. 色があるページかどうかを調べる
  let color = mode === 'color';
  if (mode === 'auto') {
    let n = 0, vivid = 0, tint = 0;
    const st = Math.max(1, Math.round(Math.sqrt(w * h / 400000)));
    const mx0 = Math.round(w * 0.045), my0 = Math.round(h * 0.035); // 端は机が写り込むことがあるので見ない
    for (let y = my0; y < h - my0; y += st) {
      const gy = Math.min(gh - 1, y / B | 0);
      for (let x = mx0; x < w - mx0; x += st) {
        const o = (y * w + x) * 4, k = 235 / bg[gy * gw + Math.min(gw - 1, x / B | 0)];
        const r = d[o] * k / tr, g = d[o + 1] * k, b = d[o + 2] * k / tb;
        const mx = Math.max(r, g, b), df = mx - Math.min(r, g, b);
        n++;
        if (mx > 70 && df > 62 && df / mx > 0.33) vivid++; // 赤字など
        else if (mx > 170 && df > 20) tint++; // 薄い色の囲みなど
      }
    }
    color = vivid / n > 0.0004 || tint / n > 0.035;
  }

  // 4. 影を割り算で消し、白は白く・黒は黒くする
  const lo = 0.07, hi = 0.93, gamma = color ? 1.08 : 1.25;
  const lut = new Uint8ClampedArray(1024);
  for (let i = 0; i < 1024; i++) lut[i] = Math.round(255 * Math.pow(Math.max(0, Math.min(1, (i / 800 - lo) / (hi - lo))), gamma));
  const row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    const fy = Math.max(0, Math.min(gh - 1.001, (y + 0.5) / B - 0.5)), y0 = fy | 0, ty = fy - y0, y1 = Math.min(gh - 1, y0 + 1);
    for (let x = 0; x < w; x++) {
      const fx = Math.max(0, Math.min(gw - 1.001, (x + 0.5) / B - 0.5)), x0 = fx | 0, tx = fx - x0, x1 = Math.min(gw - 1, x0 + 1);
      row[x] = 800 / ((bg[y0 * gw + x0] * (1 - tx) + bg[y0 * gw + x1] * tx) * (1 - ty) + (bg[y1 * gw + x0] * (1 - tx) + bg[y1 * gw + x1] * tx) * ty);
    }
    for (let x = 0; x < w; x++) {
      const o = (y * w + x) * 4, k = row[x];
      if (color) {
        const g0 = k * tl;
        const r = d[o] * g0 / tr, g = d[o + 1] * g0, b = d[o + 2] * g0 / tb;
        d[o] = lut[r > 1023 ? 1023 : r | 0]; d[o + 1] = lut[g > 1023 ? 1023 : g | 0]; d[o + 2] = lut[b > 1023 ? 1023 : b | 0];
      } else {
        const l = (d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11) * k;
        d[o] = d[o + 1] = d[o + 2] = lut[l > 1023 ? 1023 : l | 0];
      }
    }
  }
  cleanEdges(d, w, h);
  return { color, sharp };
}

/** ページの外側に細く残った机や影を白く塗る（端につながった暗い部分だけ、ごく浅く） */
function cleanEdges(d, w, h) {
  const depth = Math.round(Math.max(w, h) * 0.016);
  const run = (count, start, step, along) => {
    for (let i = 0; i < count; i++) {
      let o = start + i * along, k = 0;
      while (k < depth && d[o] + d[o + 1] + d[o + 2] < 690) { o += step; k++; }
      if (k === 0 || k >= depth) continue; // 端まで続く写真や図はそのまま残す
      for (let m = 0, p = start + i * along; m <= k; m++, p += step) d[p] = d[p + 1] = d[p + 2] = 255;
    }
  };
  run(w, 0, w * 4, 4);
  run(w, (h - 1) * w * 4, -w * 4, 4);
  run(h, 0, 4, w * 4);
  run(h, (w - 1) * 4, -4, w * 4);
}

function sharpness(d, w, h) {
  // 強い輪郭で「1画素の変化量 ÷ 5画素の変化量」を見る。ぼけるほど小さくなる
  const st = Math.max(1, Math.round(Math.sqrt(w * h / 600000)));
  const v = [];
  for (let y = 4; y < h - 4; y += st) for (let x = 4; x < w - 4; x += st) {
    const o = (y * w + x) * 4 + 1;
    const wide = Math.abs(d[o + 12] - d[o - 12]);
    if (wide > 50) v.push(Math.min(1, Math.max(Math.abs(d[o + 4] - d[o - 4]), Math.abs(d[o + 4] - d[o])) / wide));
  }
  return v.length < 200 ? 1 : +percentile(v, 0.8).toFixed(3);
}
