// 写真の各点を「紙・机など・肌」に見分ける。紙の色を基準にするので、照明の色や明るさには左右されにくい。
// 白い机のように色で区別できないときは known が 0 に近くなり、枠さがしは輪郭だけを手がかりにする。

export const PAPER = 0, OTHER = 1, SKIN = 2;

/** 縦横それぞれの最大値（最小値）を、半径 r の範囲でとる */
function spread1(src, w, h, r, max) {
  const pick = max ? Math.max : Math.min, t = new Uint8Array(w * h), o = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0, k = y * w; x < w; x++, k++) { let v = src[k]; for (let d = 1; d <= r; d++) v = pick(v, src[x >= d ? k - d : k - x], src[x + d < w ? k + d : k - x + w - 1]); t[k] = v; }
  for (let y = 0; y < h; y++) for (let x = 0, k = y * w; x < w; x++, k++) { let v = t[k]; for (let d = 1; d <= r; d++) v = pick(v, t[y >= d ? k - d * w : x], t[y + d < h ? k + d * w : (h - 1) * w + x]); o[k] = v; }
  return o;
}

/** @returns {k: 種類, gap: 指のすき間をつなぐ前の種類, w, h, known: 机が紙と見分けられる度合い 0〜1} */
export function materials(rgba, w, h) {
  const n = w * h, r = Math.max(2, Math.round(Math.max(w, h) / 130));
  // 文字を消した画像（暗い細い線を、まわりの色で埋める）
  const [R, G, B] = [0, 1, 2].map((c) => { const p = new Uint8Array(n); for (let i = 0; i < n; i++) p[i] = rgba[i * 4 + c]; return spread1(spread1(p, w, h, r, true), w, h, r, false); });
  const lum = (i) => 0.3 * R[i] + 0.59 * G[i] + 0.11 * B[i];
  // 紙の色：写真の中ほどの、明るい所でいちばん多い色
  const mid = [];
  for (let y = h * 0.2 | 0; y < h * 0.8; y += 2) for (let x = w * 0.2 | 0; x < w * 0.8; x += 2) mid.push(y * w + x);
  const lv = mid.map(lum).sort((a, b) => a - b), floor = lv[lv.length * 0.45 | 0], hist = new Map();
  const c1 = (i) => Math.log((R[i] + 4) / (G[i] + 4)), c2 = (i) => Math.log((B[i] + 4) / (G[i] + 4));
  for (const i of mid) if (lum(i) >= floor) { const a = Math.round(c1(i) / 0.04), b = Math.round(c2(i) / 0.05); for (const [d, e, q] of [[0, 0, 2], [1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1]]) { const k = (a + d + 50) * 200 + b + e + 100; hist.set(k, (hist.get(k) || 0) + q); } }
  let top = 0, at = 0;
  for (const [k, v] of hist) if (v > top) { top = v; at = k; }
  const p1 = ((at / 200 | 0) - 50) * 0.04, p2 = (at % 200 - 100) * 0.05;
  const pl = mid.filter((i) => Math.abs(c1(i) - p1) < 0.06 && Math.abs(c2(i) - p2) < 0.08).map(lum).sort((a, b) => a - b), paper = pl[pl.length * 0.6 | 0] || 200;
  const raw = new Uint8Array(n), m = Math.max(2, Math.round(Math.min(w, h) * 0.03)), onRim = (x, y) => x < m || y < m || x >= w - m || y >= h - m;
  for (let i = 0; i < n; i++) {
    const l = lum(i);
    if (l < paper * 0.42) { raw[i] = OTHER; continue; }
    const a = c1(i) - p1, b = c2(i) - p2;
    if (a < 0.085 && a > -0.16 && b > -0.17 && b < 0.2) continue;
    // 肌：紙に比べて赤く、黄色みは木の机ほど強くない
    raw[i] = a > 0.06 && a < 0.75 && b < 0.08 && b > -0.75 && (1 - Math.exp(-a)) / (1 - Math.exp(b - a)) > 0.44 ? SKIN : OTHER;
  }
  // 写真の外側から続いている所だけを机や手とみなす（ページの中の色刷りは紙のまま）
  let k = flood(raw, w, h);
  if (rimShare(k, w, h, m) < 0.15) k = greyDesk(raw, lum, paper, w, h, onRim) || k;
  // 机の色（写真の縁でいちばん多い、紙でない色）と違う肌色だけを、手とみなす
  const edge = new Map();
  let ring = 0, other = 0, best = 0, dk = null;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (onRim(x, y)) {
    const i = y * w + x;
    ring++;
    if (!k[i]) continue;
    other++;
    const key = Math.round(c1(i) / 0.08) * 100 + Math.round(c2(i) / 0.1), e = edge.get(key) || [0, 0, 0];
    e[0]++; e[1] += c1(i); e[2] += c2(i); edge.set(key, e);
    if (e[0] > best) { best = e[0]; dk = e; }
  }
  if (dk && best > ring * 0.12) { const d1 = dk[1] / dk[0], d2 = dk[2] / dk[0]; for (let i = 0; i < n; i++) if (k[i] === SKIN && Math.hypot(c1(i) - d1, c2(i) - d2) < 0.1) k[i] = OTHER; }
  const gap = k.slice(); // 指のすき間に見えている机も分かるように、つなぐ前のものも残す
  mendHand(k, w, h, Math.max(2, Math.round(Math.max(w, h) / 100)));
  strayPaper(k, w, h);
  return { k, gap, w, h, known: Math.max(0, Math.min(1, (other / ring - 0.08) / 0.2)) };
}

/** 撮影中は速さが大事なので、縦横半分の大きさで見分ける */
export function halfMaterials(d, w, h) {
  const W = w >> 1, H = h >> 1, o = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const a = (y * 2 * w + x * 2) * 4, b = a + w * 4, t = (y * W + x) * 4; for (let c = 0; c < 3; c++) o[t + c] = (d[a + c] + d[a + 4 + c] + d[b + c] + d[b + 4 + c]) / 4; }
  return materials(o, W, H);
}

/** 写真の縁から、紙でない所だけをたどって塗りつぶす */
function flood(raw, w, h) {
  const n = w * h, k = new Uint8Array(n), q = [], go = (i) => { if (raw[i] && !k[i]) { k[i] = raw[i]; q.push(i); } };
  for (let x = 0; x < w; x++) { go(x); go((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { go(y * w); go(y * w + w - 1); }
  while (q.length) { const i = q.pop(), x = i % w; if (x > 0) go(i - 1); if (x < w - 1) go(i + 1); if (i >= w) go(i - w); if (i < n - w) go(i + w); }
  return k;
}
function rimShare(k, w, h, m) {
  let a = 0, s = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (x < m || y < m || x >= w - m || y >= h - m) { a++; if (k[y * w + x]) s++; }
  return s / a;
}

/** 灰色の机のように、色みは紙と同じで暗いだけのとき。境目がくっきりしている場合だけ使う（なだらかなら、ただの影） */
function greyDesk(raw, lum, paper, w, h, onRim) {
  const rim = [];
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) if (onRim(x, y)) rim.push(lum(y * w + x));
  const dark = rim.filter((v) => v < paper * 0.84).sort((a, b) => a - b);
  const desk = dark[dark.length * 0.6 | 0];
  if (dark.length < rim.length * 0.6 || desk > paper * 0.695) return null; // これより明るいと、白い机にできた影と区別できない
  const lim = (desk + paper) / 2, r2 = raw.map((v, i) => v || (lum(i) < lim ? OTHER : PAPER)), k = flood(r2, w, h);
  let sharp = 0, all = 0;
  for (let y = 4; y < h - 4; y++) for (let x = 4; x < w - 4; x++) {
    const i = y * w + x;
    if (k[i] !== OTHER) continue;
    for (const d of [1, -1, w, -w]) if (k[i + d] === PAPER) { all++; if (lum(i + d * 4) - lum(i - d * 3) > paper * 0.07) sharp++; }
  }
  return all && sharp > all * 0.75 ? k : null;
}

/** 指どうしのすき間や、影で色が変わった所を、手の一部としてつなぐ */
function mendHand(k, w, h, r) {
  const hand = new Uint8Array(k.length);
  let any = 0;
  for (let i = 0; i < k.length; i++) if (k[i] === SKIN) { hand[i] = 1; any++; }
  if (!any) return;
  const open = spread1(spread1(hand, w, h, 1, false), w, h, 1, true), full = spread1(spread1(open, w, h, r * 2, true), w, h, r, false); // 小さな点は捨て、すき間を埋める
  for (let i = 0; i < k.length; i++) if (k[i]) k[i] = full[i] ? SKIN : OTHER;
}

/** ページとつながっていない小さな白い所（爪や、机の光った所）は、紙とみなさない */
function strayPaper(k, w, h) {
  const n = k.length, id = new Int32Array(n), parts = [null];
  for (let s = 0; s < n; s++) {
    if (k[s] || id[s]) continue;
    const list = [s], me = parts.length;
    let skin = 0;
    id[s] = me;
    for (let c = 0; c < list.length; c++) {
      const i = list[c], x = i % w;
      for (const t of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w < n ? i + w : -1]) { if (t < 0) continue; if (k[t]) skin += k[t] === SKIN ? 1 : -1; else if (!id[t]) { id[t] = me; list.push(t); } }
    }
    parts.push({ size: list.length, to: skin > 0 ? SKIN : OTHER });
  }
  const big = Math.max(...parts.map((p) => p?.size || 0)) * 0.12;
  for (let i = 0; i < n; i++) if (!k[i] && parts[id[i]].size < big) k[i] = parts[id[i]].to;
}
