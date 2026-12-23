// 写真の中から「本のページ」の四隅と、紙の反り（上端・下端の曲がり）を見つける。
// 外部の画像認識サービスは使わず、すべて端末の中で計算する。
import { homography, project, UNIT, isConvex, quadArea, dist } from './geometry.js';

/** RGBA → 1チャンネル。紙は白いので「RGBの最小値」を使うと、木の机などと区別しやすい */
export function toPaperness(rgba, w, h) {
  const g = new Float32Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) {
    const r = rgba[j], gr = rgba[j + 1], b = rgba[j + 2];
    const mn = r < gr ? (r < b ? r : b) : (gr < b ? gr : b);
    g[i] = 0.6 * mn + 0.4 * (0.3 * r + 0.59 * gr + 0.11 * b);
  }
  return g;
}

export function blur(src, w, h, r) {
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    const o = y * w;
    for (let k = -r; k <= r; k++) s += src[o + Math.min(w - 1, Math.max(0, k))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s / n;
      s += src[o + Math.min(w - 1, x + r + 1)] - src[o + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let k = -r; k <= r; k++) s += tmp[Math.min(h - 1, Math.max(0, k)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / n;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}

const TB = 180; // 角度の分割数（2度きざみ）
const DEG = Math.PI / 180;

/**
 * ページの四隅を探す。
 * @param g 明るさ（toPaperness の結果）  @param spread 見開き（2ページ）なら true
 * @returns {quad, score} 座標は 0〜1。score は確からしさ（0〜1）
 */
export function detectQuad(g, w, h, spread) {
  const b = blur(blur(g, w, h, 1), w, h, 1);
  const gx = new Float32Array(w * h), gy = new Float32Array(w * h), mag = new Float32Array(w * h);
  const hist = new Uint32Array(256);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const dx = (b[i + 1] - b[i - 1]) * 0.5 + (b[i + 1 - w] - b[i - 1 - w] + b[i + 1 + w] - b[i - 1 + w]) * 0.25;
      const dy = (b[i + w] - b[i - w]) * 0.5 + (b[i + w - 1] - b[i - w - 1] + b[i + w + 1] - b[i - w + 1]) * 0.25;
      gx[i] = dx; gy[i] = dy;
      const m = Math.sqrt(dx * dx + dy * dy);
      mag[i] = m;
      hist[Math.min(255, m * 2 | 0)]++;
    }
  }
  // 強い輪郭の目安（上位8%）
  let acc = 0, t = 255;
  const goal = w * h * 0.08;
  while (t > 0 && acc < goal) acc += hist[t--];
  const cap = Math.max(5, Math.min(26, t / 2));
  const thr = cap * 0.4;

  // 向きつきハフ変換：明るい側（紙の内側）を向いた法線で直線に投票する
  const cx = w / 2, cy = h / 2;
  const R = Math.ceil(Math.hypot(w, h) / 2) + 2, RB = 2 * R + 1;
  const votes = new Float32Array(TB * RB);
  const cos = new Float32Array(TB), sin = new Float32Array(TB);
  for (let k = 0; k < TB; k++) { cos[k] = Math.cos(k * 2 * DEG); sin[k] = Math.sin(k * 2 * DEG); }
  for (let y = 2; y < h - 2; y++) {
    for (let x = 2; x < w - 2; x++) {
      const i = y * w + x, m = mag[i];
      if (m < thr) continue;
      const wgt = Math.min(m, cap);
      let a = Math.atan2(gy[i], gx[i]) / (2 * DEG);
      if (a < 0) a += TB;
      const c0 = Math.round(a);
      for (let d = -3; d <= 3; d++) {
        const k = (c0 + d + TB) % TB;
        const rho = (x - cx) * cos[k] + (y - cy) * sin[k];
        votes[k * RB + Math.round(rho) + R] += wgt * (1 - Math.abs(d) * 0.18);
      }
    }
  }
  // 左・上・右・下の辺の候補を、それぞれ数本ずつ選ぶ
  const centers = [0, 45, 90, 135]; // 左(法線→右), 上(法線→下), 右(法線→左), 下(法線→上) を2度単位で
  const K = 7;
  const cand = centers.map((c, side) => {
    const list = [];
    const v = new Map();
    for (let d = -19; d <= 19; d++) {
      const k = (c + d + TB) % TB;
      v.set(k, votes.slice(k * RB, (k + 1) * RB));
    }
    for (let n = 0; n < K; n++) {
      let best = 0, bk = -1, br = 0;
      for (const [k, arr] of v) for (let r = 0; r < RB; r++) if (arr[r] > best) { best = arr[r]; bk = k; br = r; }
      if (bk < 0 || best < cap * Math.min(w, h) * 0.12) break;
      list.push(makeLine(cos[bk], sin[bk], br - R, side));
      for (const [k, arr] of v) {
        let dk = Math.abs(k - bk); dk = Math.min(dk, TB - dk);
        if (dk <= 4) for (let r = Math.max(0, br - 6); r <= Math.min(RB - 1, br + 6); r++) arr[r] = 0;
      }
    }
    // ページが画面からはみ出している場合に備えて、写真の端も弱い候補に入れる
    const e = [[1, 0, -cx + 1], [0, 1, -cy + 1], [-1, 0, -cx + 2], [0, -1, -cy + 2]][side];
    list.push({ ...makeLine(e[0], e[1], e[2], side), frame: true });
    return list;
  });

  // 直線に沿った「輪郭のはっきり度」を累積しておき、どの区間でもすぐ計算できるようにする
  function makeLine(nx, ny, rho, side) {
    const horizontal = side % 2 === 1;
    const len = horizontal ? w : h;
    const sum = new Float32Array(len + 1);
    for (let s = 0; s < len; s++) {
      const p = horizontal ? { x: s, y: cy + (rho - (s - cx) * nx) / ny } : { x: cx + (rho - (s - cy) * ny) / nx, y: s };
      let best = 0;
      for (let d = -3; d <= 3; d++) {
        const x = Math.round(p.x + nx * d), y = Math.round(p.y + ny * d);
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const i = y * w + x;
        const v = gx[i] * nx + gy[i] * ny;
        if (v > best) best = v;
      }
      sum[s + 1] = sum[s] + Math.min(1, best / (cap * 0.7));
    }
    return { nx, ny, rho, horizontal, sum, len };
  }
  const support = (l, a, b2) => {
    if (l.frame) return 0.3;
    let s = l.horizontal ? a.x : a.y, e = l.horizontal ? b2.x : b2.y;
    if (s > e) [s, e] = [e, s];
    const full = e - s;
    const i0 = Math.max(0, Math.min(l.len, Math.round(s))), i1 = Math.max(0, Math.min(l.len, Math.round(e)));
    return full < 4 ? 0 : (l.sum[i1] - l.sum[i0]) / full;
  };
  const meet = (p, q) => {
    const d = p.nx * q.ny - p.ny * q.nx;
    if (Math.abs(d) < 0.3) return null;
    return { x: cx + (p.rho * q.ny - q.rho * p.ny) / d, y: cy + (p.nx * q.rho - q.nx * p.rho) / d };
  };
  const inside = (p) => p && p.x > -w * 0.12 && p.x < w * 1.12 && p.y > -h * 0.12 && p.y < h * 1.12;

  let best = null;
  const [L, T, Rr, B] = cand;
  for (const l of L) for (const tp of T) {
    const tl = meet(l, tp);
    if (!inside(tl)) continue;
    for (const r of Rr) {
      const tr = meet(r, tp);
      if (!inside(tr) || tr.x - tl.x < w * 0.2) continue;
      const st = support(tp, tl, tr);
      if (st < 0.2) continue;
      for (const bt of B) {
        const br = meet(r, bt), bl = meet(l, bt);
        if (!inside(br) || !inside(bl)) continue;
        const q = [tl, tr, br, bl];
        if (!isConvex(q)) continue;
        const area = quadArea(q) / (w * h);
        if (area < 0.12) continue;
        const wt = dist(tl, tr), wb = dist(bl, br), hl = dist(tl, bl), hr = dist(tr, br);
        if (Math.min(wt, wb) / Math.max(wt, wb) < 0.55 || Math.min(hl, hr) / Math.max(hl, hr) < 0.55) continue;
        const s = [support(l, tl, bl), st, support(r, tr, br), support(bt, bl, br)];
        const mean = (s[0] + s[1] + s[2] + s[3]) / 4, min = Math.min(...s);
        const ratio = (hl + hr) / (wt + wb); // 縦 ÷ 横
        const shape = spread ? (ratio < 1.02 ? 1 : 0.75) : (ratio > 1.05 ? 1 : 0.85);
        const score = (0.7 * mean + 0.3 * min) * Math.pow(Math.min(area, 0.95), 0.4) * shape;
        if (!best || score > best.score) best = { q, score, mean, min };
      }
    }
  }
  if (!best || best.mean < 0.42) return { quad: null, score: 0 };
  const q = skipPageStack(refine(best.q, gx, gy, w, h), gx, gy, w, h, cap);
  return { quad: q.map((p) => ({ x: p.x / w, y: p.y / h })), score: Math.max(0, Math.min(1, (best.mean - 0.35) / 0.5)) };
}

/** 各辺を、近くのいちばん強い輪郭に合わせて引き直す */
function refine(q, gx, gy, w, h) {
  const lines = [];
  for (let i = 0; i < 4; i++) {
    const a = q[i], b = q[(i + 1) % 4], len = dist(a, b);
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len; // 内側向き
    const pts = [];
    for (let s = 0.06; s <= 0.94; s += 0.02) {
      const px = a.x + (b.x - a.x) * s, py = a.y + (b.y - a.y) * s;
      let bv = 0, bd = 0;
      for (let d = -5; d <= 5; d += 0.5) {
        const x = px + nx * d, y = py + ny * d;
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 1 || yi < 1 || xi >= w - 1 || yi >= h - 1) continue;
        const v = (gx[yi * w + xi] * nx + gy[yi * w + xi] * ny) * (1 - Math.abs(d) * 0.05);
        if (v > bv) { bv = v; bd = d; }
      }
      if (bv > 2) pts.push([s, bd, bv]);
    }
    let k = 0, c = 0;
    if (pts.length > 14) {
      let use = pts;
      for (let it = 0; it < 3; it++) {
        [k, c] = fitLine(use);
        const res = use.map((p) => Math.abs(p[1] - k * p[0] - c)).sort((m, n) => m - n);
        const lim = Math.max(0.8, res[res.length >> 1] * 2.2);
        const next = pts.filter((p) => Math.abs(p[1] - k * p[0] - c) <= lim);
        if (next.length < 10) break;
        use = next;
      }
    }
    lines.push([
      { x: a.x + nx * c, y: a.y + ny * c },
      { x: b.x + nx * (k + c), y: b.y + ny * (k + c) },
    ]);
  }
  const out = lines.map((l, i) => cross(lines[(i + 3) % 4], l));
  return out.every((p, i) => p && dist(p, q[i]) < Math.max(w, h) * 0.05) && isConvex(out) ? out : q;
}

/** 本の厚み（重なった紙の側面）が左右に写っているとき、いちばん上の紙の端まで内側に寄せる */
function skipPageStack(q, gx, gy, w, h, cap) {
  const out = q.map((p) => ({ ...p }));
  for (const [i, k] of [[1, 2], [3, 0]]) {
    const a = q[i], b = q[k], len = dist(a, b);
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const width = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
    const near = 4, far = Math.round(width * 0.05);
    let best = null;
    for (let d0 = near; d0 <= far; d0++) for (let d1 = Math.max(near, d0 - 5); d1 <= Math.min(far, d0 + 5); d1++) {
      let hit = 0, sum = 0, n = 0;
      for (let s = 0.06; s <= 0.94; s += 0.022) {
        const d = d0 + (d1 - d0) * s;
        const x = Math.round(a.x + (b.x - a.x) * s + nx * d), y = Math.round(a.y + (b.y - a.y) * s + ny * d);
        n++;
        if (x < 1 || y < 1 || x >= w - 1 || y >= h - 1) continue;
        const v = gx[y * w + x] * nx + gy[y * w + x] * ny;
        if (v > cap * 0.18) hit++;
        sum += Math.min(v, cap);
      }
      if (hit / n > 0.8 && (!best || sum > best.sum)) best = { sum, d0, d1 };
    }
    if (best) {
      out[i] = slideAlong(out[i], out[(i + 3) % 4 === k ? (i + 1) % 4 : (i + 3) % 4], best.d0);
      out[k] = slideAlong(out[k], out[(k + 1) % 4 === i ? (k + 3) % 4 : (k + 1) % 4], best.d1);
    }
  }
  return isConvex(out) ? out : q;
}
const slideAlong = (p, to, d) => { const l = dist(p, to) || 1; return { x: p.x + (to.x - p.x) * d / l, y: p.y + (to.y - p.y) * d / l }; };

function fitLine(pts) {
  let s = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y, wt] of pts) { s += wt; sx += wt * x; sy += wt * y; sxx += wt * x * x; sxy += wt * x * y; }
  const d = s * sxx - sx * sx;
  if (Math.abs(d) < 1e-9) return [0, sy / s];
  const k = (s * sxy - sx * sy) / d;
  return [k, (sy - k * sx) / s];
}

function cross([a, b], [c, d]) {
  const den = (a.x - b.x) * (c.y - d.y) - (a.y - b.y) * (c.x - d.x);
  if (Math.abs(den) < 1e-9) return null;
  const p = a.x * b.y - a.y * b.x, q = c.x * d.y - c.y * d.x;
  return { x: (p * (c.x - d.x) - (a.x - b.x) * q) / den, y: (p * (c.y - d.y) - (a.y - b.y) * q) / den };
}

/** 四角形の内側を、まっすぐな長方形に引き伸ばして取り出す（u,v は範囲指定） */
function rectify(g, w, h, quad, nu, nv, u0, u1, v0, v1) {
  const H = homography(UNIT, quad.map((p) => ({ x: p.x * w, y: p.y * h })));
  const out = new Float32Array(nu * nv);
  if (!H) return out.fill(0);
  for (let j = 0; j < nv; j++) {
    const v = v0 + (v1 - v0) * (j + 0.5) / nv;
    for (let i = 0; i < nu; i++) {
      const p = project(H, u0 + (u1 - u0) * (i + 0.5) / nu, v);
      const x = Math.max(0, Math.min(w - 1.001, p.x)), y = Math.max(0, Math.min(h - 1.001, p.y));
      const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, k = yi * w + xi;
      out[j * nu + i] = (g[k] * (1 - fx) + g[k + 1] * fx) * (1 - fy) + (g[k + w] * (1 - fx) + g[k + w + 1] * fx) * fy;
    }
  }
  return out;
}

/** 枠の中だけを見た「ページの見た目の要約」。スマホが揺れても変わらず、ページをめくると変わる */
export function pageLook(g, w, h, quad, spread) {
  const nu = spread ? 32 : 16, nv = 22, k = 3, r = rectify(g, w, h, quad, nu * k, nv * k, 0.03, 0.97, 0.03, 0.97), out = new Float32Array(nu * nv);
  for (let j = 0; j < nv * k; j++) for (let i = 0; i < nu * k; i++) out[(j / k | 0) * nu + (i / k | 0)] += r[j * nu * k + i];
  let mean = 0;
  for (const v of out) mean += v;
  mean = Math.max(1, mean / out.length);
  for (let i = 0; i < out.length; i++) out[i] = out[i] / mean * 100; // 明るさの自動調整に左右されないようにする
  return out;
}

const FW = 224, FH = 316;
/** ページの「指紋」：字の並びまで分かる細かさで、枠の中を取り出したもの */
export const pagePrint = (g, w, h, quad, spread) => ({ px: rectify(g, w, h, quad, spread ? FW * 2 : FW, FH, 0, 1, 0, 1), w: spread ? FW * 2 : FW });

/** 2つの指紋が同じページか。小さなます目ごとに少しずつずらして比べるので、枠のずれや、指の位置の違いには左右されない */
export function samePage(a, b) {
  if (!a || !b || a.w !== b.w) return false;
  const S = 36, R = 8, n = S * S, res = [];
  for (let y = R; y + S <= FH - R; y += S) for (let x = R; x + S <= a.w - R; x += S) {
    let sa = 0, saa = 0;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) { const v = a.px[(y + j) * a.w + x + i]; sa += v; saa += v * v; }
    const va = saa / n - (sa / n) ** 2;
    if (va < 60) continue; // 何も書かれていない所は比べない
    let best = -1;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
      let sb = 0, sbb = 0, sab = 0;
      for (let j = 0; j < S; j++) {
        const p = (y + j) * a.w + x, q = p + dy * a.w + dx;
        for (let i = 0; i < S; i++) { const v = b.px[q + i]; sb += v; sbb += v * v; sab += a.px[p + i] * v; }
      }
      const c = (sab / n - sa / n * sb / n) / Math.sqrt(va * Math.max(1, sbb / n - (sb / n) ** 2));
      if (c > best) best = c;
    }
    res.push(best);
  }
  return res.length >= 6 && res.sort((p, q) => p - q)[res.length >> 2] > 0.6;
}

/** 見開きの「のど」（中央の綴じ目）を探して、左右2ページの四角形に分ける */
export function splitSpread(g, w, h, quad) {
  const nu = 240, nv = 120, u0 = 0.36, u1 = 0.64;
  const r = rectify(g, w, h, quad, nu, nv, u0, u1, 0.03, 0.97);
  const band = (j0, j1) => {
    const prof = new Float32Array(nu);
    const col = [];
    for (let i = 0; i < nu; i++) {
      col.length = 0;
      for (let j = j0; j < j1; j++) col.push(r[j * nu + i]);
      col.sort((a, b) => a - b);
      prof[i] = col[Math.floor(col.length * 0.7)]; // 文字を避けて紙の明るさを見る
    }
    const sm = new Float32Array(nu);
    for (let i = 0; i < nu; i++) {
      let s = 0, n = 0;
      for (let k = -2; k <= 2; k++) if (i + k >= 0 && i + k < nu) { s += prof[i + k]; n++; }
      sm[i] = s / n;
    }
    let best = -1, bi = nu / 2;
    for (let i = 14; i < nu - 14; i++) {
      const u = u0 + (u1 - u0) * (i + 0.5) / nu;
      const l = Math.max(...sm.subarray(Math.max(0, i - 40), i - 4)), rr = Math.max(...sm.subarray(i + 5, Math.min(nu, i + 41)));
      const depth = (Math.min(l, rr) - sm[i]) / Math.max(30, Math.min(l, rr));
      const s = depth * (1 - Math.abs(u - 0.5) * 2.5);
      if (s > best) { best = s; bi = i; }
    }
    return { u: u0 + (u1 - u0) * (bi + 0.5) / nu, depth: best };
  };
  const whole = band(0, nv);
  let top = 0.5, bottom = 0.5, found = false;
  if (whole.depth > 0.05) {
    found = true;
    top = bottom = whole.u;
    const a = band(0, nv >> 1), b = band(nv >> 1, nv);
    if (a.depth > 0.05 && b.depth > 0.05 && Math.abs(a.u - b.u) < 0.04 && Math.abs((a.u + b.u) / 2 - whole.u) < 0.02) {
      const k = (b.u - a.u) / 0.47;
      top = a.u - k * 0.265; bottom = a.u + k * 0.735;
    }
  }
  const H = homography(UNIT, quad);
  const t = project(H, top, 0), bt = project(H, bottom, 1);
  return { quads: [[quad[0], t, bt, quad[3]], [t, quad[1], quad[2], bt]], found };
}

export const CURVE_N = 25;

/** 紙の反りを測る：上端と下端が直線からどれだけずれているか（ページの高さを1とした値） */
export function traceCurves(g, w, h, quad) {
  return { top: traceEdge(g, w, h, quad, true), bottom: traceEdge(g, w, h, quad, false) };
}

function traceEdge(g, w, h, quad, isTop) {
  const nu = 72, nv = 96, outM = 0.10, inM = 0.075;
  const v0 = isTop ? -outM : 1 - inM, v1 = isTop ? inM : 1 + outM;
  const r = blur(rectify(g, w, h, quad, nu, nv, 0.012, 0.988, v0, v1), nu, nv, 1);
  const sgn = isTop ? 1 : -1;
  const cost = new Float32Array(nu * nv), grad = new Float32Array(nu * nv);
  let mx = 0;
  for (let j = 2; j < nv - 2; j++) for (let i = 0; i < nu; i++) {
    const d = sgn * (r[(j + 2) * nu + i] - r[(j - 2) * nu + i]);
    grad[j * nu + i] = d > 0 ? d : 0;
    if (d > mx) mx = d;
  }
  const zero = { off: new Array(CURVE_N).fill(0), ok: false };
  if (mx < 10) return zero;
  const cap = Math.max(12, mx * 0.45);
  for (let j = 0; j < nv; j++) {
    const v = v0 + (v1 - v0) * (j + 0.5) / nv - (isTop ? 0 : 1);
    for (let i = 0; i < nu; i++) cost[j * nu + i] = 1 - Math.min(1, grad[j * nu + i] / cap) + Math.abs(v) * 2.2;
  }
  // なめらかにつながる道を動的計画法で探す
  const acc = new Float32Array(nu * nv), from = new Int8Array(nu * nv);
  for (let j = 0; j < nv; j++) acc[j * nu] = cost[j * nu];
  for (let i = 1; i < nu; i++) for (let j = 0; j < nv; j++) {
    let b = Infinity, bd = 0;
    for (let d = -3; d <= 3; d++) {
      const k = j + d;
      if (k < 0 || k >= nv) continue;
      const c = acc[k * nu + i - 1] + Math.abs(d) * 0.12;
      if (c < b) { b = c; bd = d; }
    }
    acc[j * nu + i] = b + cost[j * nu + i];
    from[j * nu + i] = bd;
  }
  let j = 0;
  for (let k = 1; k < nv; k++) if (acc[k * nu + nu - 1] < acc[j * nu + nu - 1]) j = k;
  const pts = [];
  let hit = 0;
  for (let i = nu - 1; i >= 0; i--) {
    const s = Math.min(1, grad[j * nu + i] / cap);
    if (s > 0.4) hit++;
    pts.push([0.012 + 0.976 * (i + 0.5) / nu, v0 + (v1 - v0) * (j + 0.5) / nv - (isTop ? 0 : 1), 0.02 + s]);
    j += from[j * nu + i];
  }
  if (hit / nu < 0.55) return zero;
  let use = pts, coef = null;
  for (let it = 0; it < 4; it++) {
    coef = fitPoly(use, 7);
    if (!coef) return zero;
    const res = pts.map((p) => Math.abs(p[1] - evalPoly(coef, p[0])));
    const med = [...res].sort((a, b) => a - b)[res.length >> 1];
    use = pts.filter((_, k) => res[k] <= Math.max(0.003, med * 2.5));
    if (use.length < 24) return zero;
  }
  const off = [];
  for (let i = 0; i < CURVE_N; i++) {
    const v = evalPoly(coef, i / (CURVE_N - 1));
    if (!Number.isFinite(v) || Math.abs(v) > 0.13) return zero;
    off.push(+v.toFixed(5));
  }
  return { off, ok: true };
}

const evalPoly = (c, x) => { let s = 0; for (let i = c.length - 1; i >= 0; i--) s = s * (x - 0.5) + c[i]; return s; };

function fitPoly(pts, deg) {
  const n = deg + 1;
  const a = Array.from({ length: n }, () => new Float64Array(n + 1));
  for (const [x0, y, wt] of pts) {
    const x = x0 - 0.5;
    const pw = [1];
    for (let i = 1; i <= 2 * deg; i++) pw.push(pw[i - 1] * x);
    for (let i = 0; i < n; i++) {
      for (let k = 0; k < n; k++) a[i][k] += wt * pw[i + k];
      a[i][n] += wt * y * pw[i];
    }
  }
  for (let i = 0; i < n; i++) a[i][i] += i > 2 ? 2e-6 : 1e-9; // 高次の項は控えめにして暴れを防ぐ
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    if (Math.abs(a[p][c]) < 1e-12) return null;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}
