// 写真の中から「本のページ」の四隅と、紙の反り（上端・下端の曲がり）を見つける。
// 外部の画像認識サービスは使わず、すべて端末の中で計算する。
import { homography, project, UNIT, isConvex, quadArea, dist } from './geometry.js';
import { PAPER, OTHER, SKIN } from './material.js';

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
 * @param mat 紙・机・手の見分け（materials の結果）。なければ輪郭だけで探す
 * @returns {quad, score} 座標は 0〜1。score は確からしさ（0〜1）
 */
export function detectQuad(g, w, h, spread, mat = null) {
  const known = mat?.known ?? 0;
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
    if (known > 0.3) for (const [nx, ny, rho] of rimLines(mat, w, h, side)) list.push(makeLine(nx, ny, rho, side));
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
  // 辺の内側に机が入っていないか、外側に紙が残っていないかを調べる。手で隠れている所は数えない
  const near = Math.min(w, h), at = (x, y) => (x < 0 || y < 0 || x >= w || y >= h ? -1 : mat.k[(y * mat.h / h | 0) * mat.w + (x * mat.w / w | 0)]);
  const support = (l, a, b2) => {
    const edge = edgeOf(l, a, b2);
    if (known < 0.05) return edge;
    let good = 0, bad = 0, leak = 0, n = 0;
    for (let i = 0; i < 12; i++) {
      const s = 0.05 + 0.9 * i / 11, x = a.x + (b2.x - a.x) * s, y = a.y + (b2.y - a.y) * s;
      const i1 = at(x + l.nx * near * 0.025, y + l.ny * near * 0.025), i2 = at(x + l.nx * near * 0.06, y + l.ny * near * 0.06), o1 = at(x - l.nx * near * 0.025, y - l.ny * near * 0.025), o2 = at(x - l.nx * near * 0.06, y - l.ny * near * 0.06);
      if (i1 === SKIN || i2 === SKIN || (o1 === SKIN && i1 === PAPER)) continue;
      n++;
      if (i1 === OTHER || i1 < 0) bad += i2 === OTHER || i2 < 0 ? 1 : 0.4;
      else if (o1 === PAPER) leak += o2 === PAPER ? 1 : 0.4;
      else good += o1 < 0 ? 0.55 : 1;
    }
    if (n < 3) return edge;
    if (!spread && !l.horizontal) return edge - known * 0.7 * bad / n; // 1ページだけ撮るときは、綴じ目の向こうに隣のページの紙が見えていてよい
    return edge + known * (Math.max(0, 0.9 * good / n - edge) - 0.7 * bad / n - leak / n); // 紙を切り落とすほうを、より強く避ける
  };
  const edgeOf = (l, a, b2) => {
    if (l.frame) return 0.3;
    let s = l.horizontal ? a.x : a.y, e = l.horizontal ? b2.x : b2.y;
    if (s > e) [s, e] = [e, s];
    const full = e - s;
    const i0 = Math.max(0, Math.min(l.len, Math.round(s))), i1 = Math.max(0, Math.min(l.len, Math.round(e)));
    return full < 4 ? 0 : (l.sum[i1] - l.sum[i0]) / full;
  };
  // 辺が角を通りこして、まだはっきり続いているか（続いていれば、その角は本文の行などで、本当の角ではない）
  const goesOn = (l, a, b2) => {
    const s = l.horizontal ? a.x : a.y, e = l.horizontal ? b2.x : b2.y, len = Math.abs(e - s), d = Math.sign(e - s);
    let i0 = Math.round(e + d * len * 0.025), i1 = Math.round(e + d * len * 0.16);
    if (i0 > i1) [i0, i1] = [i1, i0];
    i0 = Math.max(2, i0); i1 = Math.min(l.len - 2, i1);
    const n = i1 - i0;
    if (n < 4 || l.frame) return 0;
    const own = edgeOf(l, a, b2), on = (l.sum[i1] - l.sum[i0]) / n; // 薄い辺どうしでも比べられるように、その辺自身の濃さとの比で見る
    return own < 0.12 ? 0 : Math.max(0, Math.min(1, (on / own - 0.45) / 0.4)) * Math.min(1, n / (len * 0.05));
  };
  // 線の外側に、まだ文字の行が並んでいる割合。机が紙と見分けにくいときの手がかり
  const ink = known < 0.9 ? inkMap(g, w, h) : null;
  const textOut = (a, b2, c, d) => { // a,b2：調べる辺の両端  c,d：向かいの辺の両端（aの先がc）
    if (!ink) return 0;
    let hit = 0;
    for (let i = 0; i < 9; i++) for (const t of [0.035, 0.06, 0.085]) {
      const s = 0.1 + 0.1 * i, x = a.x + (b2.x - a.x) * s, y = a.y + (b2.y - a.y) * s, ox = c.x + (d.x - c.x) * s, oy = c.y + (d.y - c.y) * s;
      if (ink(x + (x - ox) * t, y + (y - oy) * t) > 0.07) hit++;
    }
    return (1 - known) * Math.max(0, hit / 27 - 0.15);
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
        s[1] -= 0.6 * Math.min(goesOn(l, bl, tl), goesOn(r, br, tr)) + 1.2 * textOut(tl, tr, bl, br);
        s[3] -= 0.6 * Math.min(goesOn(l, tl, bl), goesOn(r, tr, br)) + 1.2 * textOut(bl, br, tl, tr);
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

/** 細くて暗い点（文字）の密度を、どこでもすぐ調べられるようにする */
function inkMap(g, w, h) {
  const R = 3, t = new Float32Array(w * h), c = new Float32Array(w * h), I = new Float32Array((w + 1) * (h + 1));
  const pass = (src, dst, step, len, max) => { for (let i = 0; i < src.length; i++) { const p = step === 1 ? i % w : i / w | 0; let v = src[i]; for (let d = -R; d <= R; d++) if (p + d >= 0 && p + d < len) { const e = src[i + d * step]; if (max ? e > v : e < v) v = e; } dst[i] = v; } };
  pass(g, t, 1, w, true); pass(t, c, w, h, true); pass(c, t, 1, w, false); pass(t, c, w, h, false);
  for (let y = 0; y < h; y++) { let s = 0; for (let x = 0; x < w; x++) { const i = y * w + x; if (c[i] - g[i] > Math.max(12, c[i] * 0.13)) s++; I[(y + 1) * (w + 1) + x + 1] = I[y * (w + 1) + x + 1] + s; } }
  const r = Math.max(3, Math.round(Math.min(w, h) * 0.018));
  return (x, y) => {
    const x0 = Math.round(x) - r, y0 = Math.round(y) - r, x1 = x0 + 2 * r + 1, y1 = y0 + 2 * r + 1;
    return x0 < 0 || y0 < 0 || x1 > w || y1 > h ? 0 : (I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0]) / ((x1 - x0) * (y1 - y0));
  };
}

/** 紙と机の境目に、ゆがみや手に左右されにくい直線を当てはめて、辺の候補を2本まで出す */
function rimLines(mat, w, h, side) {
  const { k } = mat, W = mat.w, H = mat.h, flat = side % 2 === 1, len = flat ? W : H, deep = flat ? H : W, pts = [];
  const at = (s, d) => { const e = side < 2 ? d : deep - 1 - d; return k[flat ? e * W + s : s * W + e]; };
  for (let i = 1; i < 72; i++) {
    const s = i * len / 72 | 0;
    for (let d = 0, run = 0; d < deep * 0.75; d++) {
      run = at(s, d) === PAPER ? run + 1 : 0;
      if (run >= 6) { if (d - 6 < 0 || at(s, d - 6) !== SKIN) pts.push([s / len, (d - 5) / deep, 1]); break; }
    }
  }
  const out = [];
  let rest = pts;
  for (let n = 0; n < 2 && rest.length >= 12; n++) {
    let best = null;
    const step = Math.max(1, rest.length / 14 | 0);
    for (let i = 0; i < rest.length; i += step) for (let j = i + step * 2; j < rest.length; j += step) {
      const m = (rest[j][1] - rest[i][1]) / (rest[j][0] - rest[i][0]), c = rest[i][1] - m * rest[i][0];
      if (Math.abs(m) > 0.7) continue;
      let v = 0;
      for (const p of rest) { const e = p[1] - m * p[0] - c; v += Math.abs(e) < 0.012 ? 1 : e < -0.02 ? -0.6 : 0; }
      if (!best || v > best.v) best = { v, m, c };
    }
    if (!best || best.v < 8) break;
    const inl = rest.filter((p) => Math.abs(p[1] - best.m * p[0] - best.c) < 0.015), [m, c] = fitLine(inl);
    // 直線 d = m*s + c を、内側向きの法線の形に直す
    const p = (s) => { const d = (m * s + c) * (flat ? h : w), e = side < 2 ? d : (flat ? h : w) - 1 - d; return flat ? [s * w, e] : [e, s * h]; };
    const [x0, y0] = p(0), [x1, y1] = p(1), L = Math.hypot(x1 - x0, y1 - y0);
    let nx = -(y1 - y0) / L, ny = (x1 - x0) / L;
    if ([nx, ny, -nx, -ny][side] < 0) { nx = -nx; ny = -ny; }
    out.push([nx, ny, (x0 - w / 2) * nx + (y0 - h / 2) * ny]);
    rest = rest.filter((q) => !inl.includes(q));
  }
  return out;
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

/** 見開きの「のど」（中央の綴じ目）を探して、左右2ページの四角形に分ける。綴じ目は斜めに写っていてもよい */
export function splitSpread(g, w, h, quad) {
  const nu = 260, nv = 120, u0 = 0.3, u1 = 0.7, BN = 12, bn = nv / BN;
  const r = rectify(g, w, h, quad, nu, nv, u0, u1, 0.03, 0.97), dark = [];
  const col = [], prof = new Float32Array(nu), sm = new Float32Array(nu), ink = new Float32Array(nu);
  for (let b = 0; b < BN; b++) {
    for (let i = 0; i < nu; i++) {
      col.length = 0;
      for (let j = b * bn; j < (b + 1) * bn; j++) col.push(r[j * nu + i]);
      col.sort((x, y) => x - y);
      prof[i] = col[col.length * 0.75 | 0]; // 文字を避けて紙の明るさを見る
      ink[i] = (prof[i] - col[1]) / Math.max(30, prof[i]); // 文字があると、暗い点が混ざる
    }
    for (let i = 0; i < nu; i++) { let s = 0, n = 0; for (let k = -1; k <= 1; k++) if (i + k >= 0 && i + k < nu) { s += prof[i + k]; n++; } sm[i] = s / n; }
    // まわりの紙と比べて、どれだけ暗いか
    const d = new Float32Array(nu);
    for (let i = 8; i < nu - 8; i++) {
      let l = 0, q = 0;
      for (let k = Math.max(0, i - 36); k <= i - 4; k++) if (sm[k] > l) l = sm[k];
      for (let k = i + 4; k <= Math.min(nu - 1, i + 36); k++) if (sm[k] > q) q = sm[k];
      const broad = Math.max(0, Math.min(0.4, (Math.min(l, q) - sm[i]) / Math.max(30, Math.min(l, q)))), a = Math.max(sm[i - 3], sm[i - 5], sm[i - 7]), c = Math.max(sm[i + 3], sm[i + 5], sm[i + 7]);
      const sharp = Math.max(0, Math.min(0.4, (Math.min(a, c) - sm[i]) / Math.max(30, Math.min(a, c)))); // 綴じ目は、なだらかな影の中の細い線
      d[i] = broad * 0.6 + sharp * 1.2 - Math.max(0, Math.min(0.5, Math.max(ink[i - 1], ink[i], ink[i + 1]) - 0.12)) * 0.5;
    }
    dark.push(d);
  }
  // 上端と下端の位置を少しずつ変えて、いちばん暗い所が続く直線を選ぶ
  let best = { s: 0, a: nu / 2, b: nu / 2 };
  const edge = nu * 0.34;
  for (let a = 8; a < nu - 8; a += 1) for (let b = Math.max(8, Math.ceil(a - edge)); b < Math.min(nu - 8, a + edge); b += 1) {
    let s = 0;
    for (let k = 0; k < BN; k++) s += dark[k][Math.round(a + (b - a) * (k + 0.5) / BN)];
    s = s / BN * (1 - Math.abs((a + b) / 2 / nu - 0.5) * 0.9) * (1 - Math.abs(a - b) / nu * 0.5);
    if (s > best.s) best = { s, a, b };
  }
  const found = best.s > 0.03, u = (i) => u0 + (u1 - u0) * (i + 0.5) / nu;
  let top = 0.5, bottom = 0.5;
  if (found) { const k = (u(best.b) - u(best.a)) / 0.94; top = u(best.a) - k * 0.03; bottom = u(best.b) + k * 0.03; }
  const H = homography(UNIT, quad);
  const t = project(H, top, 0), bt = project(H, bottom, 1);
  return { quads: [[quad[0], t, bt, quad[3]], [t, quad[1], quad[2], bt]], found };
}

export const CURVE_N = 25;

/** 紙の反りを測る：上端と下端が直線からどれだけずれているか（ページの高さを1とした値）。wide なら枠から離れた所まで探す */
export function traceCurves(g, w, h, quad, mat = null, wide = false) {
  return { top: traceEdge(g, w, h, quad, true, mat, wide), bottom: traceEdge(g, w, h, quad, false, mat, wide) };
}

/** 1ページぶんの枠を、実際に見えている上下の辺に合わせて引き直す */
export function seatPage(g, w, h, quad, mat) {
  if (!mat) return quad;
  let q = quad;
  for (let it = 0; it < 2; it++) {
    const c = traceCurves(g, w, h, q, mat, true), M = homography(UNIT, q);
    if (!M || !(c.top.ok || c.bottom.ok)) return q;
    const e = CURVE_N - 1, next = [project(M, 0, c.top.off[0]), project(M, 1, c.top.off[e]), project(M, 1, 1 + c.bottom.off[e]), project(M, 0, 1 + c.bottom.off[0])];
    if (!isConvex(next)) return q;
    const move = Math.max(...next.map((p, i) => dist(p, q[i])));
    q = next;
    if (move < 0.004) break;
  }
  return q;
}

function traceEdge(g, w, h, quad, isTop, mat, wide) {
  const known = mat && mat.known >= 0.5 ? mat.known : 0, far = wide;
  const nu = 72, outM = far ? 0.16 : 0.10, inM = far ? 0.24 : 0.075, nv = Math.round((outM + inM) / 0.00182), dv = (outM + inM) / nv;
  const v0 = isTop ? -outM : 1 - inM, v1 = isTop ? inM : 1 + outM;
  const r = blur(rectify(g, w, h, quad, nu, nv, 0.012, 0.988, v0, v1), nu, nv, 1);
  const sgn = isTop ? 1 : -1;
  const cost = new Float32Array(nu * nv), grad = new Float32Array(nu * nv), hide = new Uint8Array(nu * nv);
  let mx = 0;
  for (let j = 2; j < nv - 2; j++) for (let i = 0; i < nu; i++) {
    const d = sgn * (r[(j + 2) * nu + i] - r[(j - 2) * nu + i]);
    grad[j * nu + i] = d > 0 ? d : 0;
    if (d > mx) mx = d;
  }
  const zero = { off: new Array(CURVE_N).fill(0), ok: false };
  if (mx < 10) return zero;
  const cap = Math.max(12, mx * 0.45), base = isTop ? 0 : 1, rim = new Float32Array(nu).fill(NaN), hint = new Float32Array(nu).fill(0.012); // rim：その列で、ページの中から途切れずに見えている紙のいちばん外側
  for (let j = 0; j < nv; j++) {
    const v = v0 + (v1 - v0) * (j + 0.5) / nv - base;
    for (let i = 0; i < nu; i++) cost[j * nu + i] = 1 - Math.min(1, grad[j * nu + i] / cap) + Math.abs(v) * (far ? (known ? 0.5 : 1.4) : 2.2);
  }
  if (known) {
    // 紙・机・手の見分けを使う。外側に紙が残る線、内側に机が入る線は選ばない。手で隠れた所は、どこを通ってもよい
    const M = homography(UNIT, quad.map((p) => ({ x: p.x * mat.w, y: p.y * mat.h }))), kind = new Int8Array(nv), gap = new Int8Array(nv), OUT = 3, nb = Math.max(2, Math.round(0.012 / dv));
    for (let i = 0; i < nu; i++) {
      const u = 0.012 + 0.976 * (i + 0.5) / nu;
      for (let n = 0; n < nv; n++) { const j = isTop ? n : nv - 1 - n, p = project(M, u, v0 + (v1 - v0) * (j + 0.5) / nv); const at = p.x < 0.5 || p.y < 0.5 || p.x > mat.w - 1.5 || p.y > mat.h - 1.5 ? -1 : (p.y | 0) * mat.w + (p.x | 0); kind[n] = at < 0 ? OUT : mat.k[at]; gap[n] = at < 0 ? OUT : mat.gap[at]; } // n は外側から数える
      let paper = 0, bad = 0, last = -1, rimOut = 0;
      while (rimOut < nv - 1 && kind[rimOut] === OUT) rimOut++;
      const spare = rimOut && kind[rimOut] === PAPER ? 0.003 : 0.016; // 紙が写真の端まで続いているなら、端まで残す
      for (let n = nv - 1; n >= 0 && (last < 0 ? n > nv - 1 - nb * 3 : last - n < nb); n--) if (kind[n] === PAPER) last = n;
      if (last >= 0) rim[i] = v0 + (v1 - v0) * ((isTop ? last : nv - 1 - last) + 0.5) / nv - base;
      if (last > nb * 2 && gap[last - nb] === OTHER && gap[last - nb * 2] === OTHER) hint[i] = 0.25; // 指のすき間に机が見えているなら、そこが紙のふち
      for (let n = 0; n < nv; n++) if (kind[n] === OTHER || kind[n] === OUT) bad++;
      for (let n = 0; n < nv; n++) {
        const o = (isTop ? n : nv - 1 - n) * nu + i, out = kind[Math.max(0, n - nb)], inn = kind[Math.min(nv - 1, n + nb)];
        if (kind[n] === OTHER || kind[n] === OUT) bad--;
        if (out === SKIN || inn === SKIN || kind[n] === SKIN) { hide[o] = 1; cost[o] = 0.55; } // 手のふちは、紙のふちではない
        else if (out === OUT && inn === PAPER) cost[o] = Math.min(cost[o], 0.25); // 写真の端で切れている
        cost[o] += known * (Math.min(2.5, Math.max(0, paper * dv - spare) / 0.012) + Math.min(2.5, Math.max(0, bad * dv - 0.005) / 0.012)); // 下に重なった紙の束が少し見えているのは許す
        if (kind[n] === PAPER) paper++;
      }
    }
  }
  // なめらかにつながる道を動的計画法で探す
  const acc = new Float32Array(nu * nv), from = new Int8Array(nu * nv), R = far ? 5 : 3;
  for (let j = 0; j < nv; j++) acc[j * nu] = cost[j * nu];
  for (let i = 1; i < nu; i++) for (let j = 0; j < nv; j++) {
    let b = Infinity, bd = 0;
    for (let d = -R; d <= R; d++) {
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
  let hit = 0, seen = 0;
  for (let i = nu - 1; i >= 0; i--) {
    const o = j * nu + i, s = hide[o] ? 0 : cost[o] < 0.5 ? 1 : Math.min(1, grad[o] / cap);
    if (!hide[o]) { seen++; if (s > 0.4) hit++; }
    pts.push([0.012 + 0.976 * (i + 0.5) / nu, v0 + (v1 - v0) * (j + 0.5) / nv - base, hide[o] ? 0 : 0.02 + s]);
    j += from[o];
  }
  const lim = far ? 0.26 : 0.13;
  if (known && seen < nu * 0.93) return (seen < 6 || hit / seen >= 0.5) && bridge(pts.reverse(), rim, hint, isTop, lim) || zero;
  if (hit / seen < (far ? 0.8 : 0.55)) return zero;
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
    if (!Number.isFinite(v) || Math.abs(v) > lim) return zero;
    off.push(+v.toFixed(5));
  }
  return { off, ok: true };
}

/** 手で隠れた所がある辺を、見えている所からなめらかにつなぐ（端が隠れていれば、そのままの傾きで延ばす） */
function bridge(pts, rim, hint, isTop, lim) {
  // 隠れた列は、指のすぐ上に見えている紙の位置を弱い手がかりにする。紙が見えている所より内側には、線を引かない
  const n = pts.length, out = isTop ? -1 : 1;
  // 指の向こうに少しだけ残っている所が、残りから延ばした線より内側に引っこんでいたら、指や影のふちなので使わない
  for (const dir of [1, -1]) {
    const e = dir > 0 ? 0 : n - 1, run = [];
    let i = e;
    while (i >= 0 && i < n && pts[i][2]) { run.push(i); i += dir; }
    if (!run.length || run.length > 9 || i < 0 || i >= n) continue;
    const rest = pts.map((p, k) => (run.includes(k) ? [p[0], p[1], 0] : p)), near = rest.filter((p) => p[2]).slice(...(dir > 0 ? [0, 24] : [-24]));
    if (near.length < 12) continue;
    const [k, c] = fitLine(near), gap = run.map((r) => (k * pts[r][0] + c - pts[r][1]) * out).sort((a, b) => a - b)[run.length >> 1];
    if (gap > 0.02) { pts = rest; for (const r of run) rim[r] = NaN; }
  }
  const hidden = pts.map((p, i) => !p[2] && Number.isFinite(rim[i]));
  pts = pts.map((p, i) => (hidden[i] ? [p[0], rim[i], hint[i]] : p));
  const wt = pts.map((p) => p[2]);
  let y = null;
  for (let it = 0; it < 6; it++) {
    // 重みつきの誤差 + 曲がり具合の2乗 を最小にする（5本の対角線だけの連立方程式）
    const A = Array.from({ length: n }, () => new Float64Array(5)), b = new Float64Array(n), L = 40;
    for (let i = 0; i < n; i++) { A[i][2] += wt[i] + 1e-7; b[i] = wt[i] * pts[i][1]; }
    for (let i = 1; i < n - 1; i++) for (const [p, c] of [[i - 1, 1], [i, -2], [i + 1, 1]]) for (const [q, d] of [[i - 1, 1], [i, -2], [i + 1, 1]]) A[p][q - p + 2] += L * c * d;
    for (let i = 0; i < n; i++) for (let k = 1; k <= 2 && i + k < n; k++) { const f = A[i + k][2 - k] / A[i][2]; for (let c = 0; c + 2 < 5; c++) if (2 - k + c < 5) A[i + k][2 - k + c] -= f * A[i][2 + c]; b[i + k] -= f * b[i]; }
    y = new Float64Array(n);
    for (let i = n - 1; i >= 0; i--) y[i] = (b[i] - (i + 1 < n ? A[i][3] * y[i + 1] : 0) - (i + 2 < n ? A[i][4] * y[i + 2] : 0)) / A[i][2];
    const res = pts.map((p, i) => (p[1] - y[i]) * out), sure = res.filter((_, i) => pts[i][2] > 0.02 && !hidden[i]).map(Math.abs).sort((a, c) => a - c), t = Math.max(0.003, (sure[sure.length >> 1] || 0) * 2);
    // 内側へ引っこんだ点は、見分けそこねた指かもしれないので軽くする
    for (let i = 0; i < n; i++) wt[i] = hidden[i] ? (res[i] > 0.002 ? 0.4 : hint[i] / (1 + (res[i] / 0.03) ** 4)) : pts[i][2] / (1 + (res[i] / (res[i] < 0 ? t : t * 3)) ** 4);
  }
  const off = [];
  for (let i = 0; i < CURVE_N; i++) {
    const t = Math.max(-1, Math.min(n, (i / (CURVE_N - 1) - 0.012) / 0.976 * n - 0.5)), k = Math.max(0, Math.min(n - 2, Math.floor(t))), v = y[k] + (y[k + 1] - y[k]) * (t - k);
    if (!Number.isFinite(v) || Math.abs(v) > lim) return null;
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

/**
 * 写真から本を見つけて、ページごとの枠と反りを決める。
 * @param s 小さい写真（枠さがし用）  @param m 中くらいの写真（細かい位置合わせ用）  @param mat s から求めた materials
 */
export function findBook(s, m, spread, mat) {
  const d = detectQuad(s.g, s.w, s.h, spread, mat);
  if (!d.quad) return { quad: null, score: 0, pages: [] };
  const quads = spread ? splitSpread(m.g, m.w, m.h, d.quad).quads : [d.quad];
  return { ...d, pages: quads.map((q) => { const quad = seatPage(m.g, m.w, m.h, q, mat); return { quad, curves: curvesOf(m, quad, mat) }; }) };
}
export function curvesOf(m, quad, mat) {
  const c = traceCurves(m.g, m.w, m.h, quad, mat);
  return c.top.ok || c.bottom.ok ? { top: c.top.off, bottom: c.bottom.off } : null;
}
