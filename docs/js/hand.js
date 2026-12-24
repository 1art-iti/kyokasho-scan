// 本を押さえている指を見つける。写真の外側からページの中まで「肌の色が途切れずに続いている所」だけを指とみなすので、
// ページに印刷された肌色の絵や、端に刷られた色の帯（ツメ見出し）は消さない。
import { homography, project, UNIT } from './geometry.js';
import { OTHER, SKIN } from './material.js';

const PW = 200, PH = 280, MX = 18, MY = 24; // ページの中を 200×280 に区切り、まわりに約9%の余白をつけて調べる
const W = PW + 2 * MX, H = PH + 2 * MY, N = W * H;

/**
 * @param m {rgba,w,h} 縮小した写真  @param quad 四隅（0〜1）  @param curves 反り  @param inner 綴じ目のある側 'left' | 'right' | null
 * @param mat 紙・机・手の見分け（materials の結果）。指の影になった所や、浅くかかった指先も見つけられる
 * @returns {mask, w, h} ページ座標のマス目（1=指）。指がなければ null
 */
export function findHand(m, quad, curves, inner = null, mat = null) {
  const M = homography(UNIT, quad.map((p) => ({ x: p.x * m.w, y: p.y * m.h })));
  if (!M) return null;
  const R = new Float32Array(N), G = new Float32Array(N), B = new Float32Array(N), seen = new Uint8Array(N), kind = new Uint8Array(N);
  const off = (c, u) => { if (!c) return 0; const t = Math.max(0, Math.min(1, u)) * (c.length - 1), k = Math.min(c.length - 2, t | 0); return c[k] + (c[k + 1] - c[k]) * (t - k); };
  for (let i = 0; i < W; i++) {
    const u = (i - MX + 0.5) / PW, t = off(curves?.top, u), b = off(curves?.bottom, u);
    for (let j = 0; j < H; j++) {
      const p = project(M, u, t + (j - MY + 0.5) / PH * (1 + b - t)), o = j * W + i;
      if (!(p.x >= 0 && p.y >= 0 && p.x < m.w - 1 && p.y < m.h - 1)) continue;
      const x = p.x | 0, y = p.y | 0, fx = p.x - x, fy = p.y - y, a = (y * m.w + x) * 4, c = a + m.w * 4, d = m.rgba;
      const mix = (k) => (d[a + k] * (1 - fx) + d[a + 4 + k] * fx) * (1 - fy) + (d[c + k] * (1 - fx) + d[c + 4 + k] * fx) * fy;
      R[o] = mix(0); G[o] = mix(1); B[o] = mix(2); seen[o] = 1;
      if (mat) kind[o] = mat.k[Math.min(mat.h - 1, p.y * mat.h / m.h | 0) * mat.w + Math.min(mat.w - 1, p.x * mat.w / m.w | 0)];
    }
  }
  // 紙の色を基準にして、照明の色かぶりを打ち消す
  const inPage = (i, j) => i >= MX && i < MX + PW && j >= MY && j < MY + PH;
  const lum = [];
  for (let j = MY; j < MY + PH; j += 2) for (let i = MX; i < MX + PW; i += 2) { const o = j * W + i; if (seen[o]) lum.push([G[o], R[o] / Math.max(1, G[o]), B[o] / Math.max(1, G[o])]); }
  if (lum.length < 500) return null;
  lum.sort((a, b) => a[0] - b[0]);
  const paper = lum[lum.length * 0.8 | 0][0], bright = lum.slice(lum.length * 0.55 | 0), med = (k) => bright.map((v) => v[k]).sort((a, b) => a - b)[bright.length >> 1];
  const clamp = (v) => Math.max(0.7, Math.min(1.45, v)), tr = clamp(med(1)), tb = clamp(med(2));
  const skin = new Uint8Array(N);
  for (let o = 0; o < N; o++) {
    if (!seen[o]) continue;
    if (kind[o] === SKIN) skin[o] = 1;
    const r = R[o] /= tr, g = G[o], b = B[o] /= tb, df = r - b;
    if (r < paper * 0.13 || g > r || df < r * 0.13 || df > r * 0.78) continue;
    const hue = (r - g) / df;
    if (hue > 0.4 && hue < 1.2) skin[o] = 1;
  }
  // 外側の縁から、色がなめらかに続く所だけをたどってページの中へ入る
  // far：ページから十分離れた外側から続いている / edge：ページが写真の端で切れていて、外側が見えない
  const far = [], edge = [];
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const o = j * W + i;
    if (!skin[o]) continue;
    if (inPage(i, j)) { if (!(seen[o - 1] && seen[o + 1] && seen[o - W] && seen[o + W])) edge.push(o); continue; }
    if (j >= MY && j < MY + PH && ((i < MX && inner === 'left') || (i >= MX + PW && inner === 'right'))) continue; // 綴じ目の向こうは隣のページなので、入り口にしない
    const border = i < 2 || j < 2 || i >= W - 2 || j >= H - 2, cut = !border && !(seen[o - 1] && seen[o + 1] && seen[o - W] && seen[o + W]);
    if (border || cut) (Math.max(MX - i, i - MX - PW + 1, MY - j, j - MY - PH + 1) >= 6 ? far : edge).push(o);
  }
  const step = (a, b) => Math.max(Math.abs(R[a] - R[b]), Math.abs(G[a] - G[b]), Math.abs(B[a] - B[b])) < 5 + Math.max(R[a], R[b]) * 0.045;
  const flood = (start) => {
    const got = new Uint8Array(N), q = [...start];
    for (const o of q) got[o] = 1;
    const go = (a, b) => { if (skin[b] && !got[b] && ((kind[a] === SKIN && kind[b] === SKIN) || step(a, b))) { got[b] = 1; q.push(b); } };
    while (q.length) {
      const o = q.pop(), i = o % W, j = o / W | 0;
      if (i > 0) go(o, o - 1);
      if (i < W - 1) go(o, o + 1);
      if (j > 0) go(o, o - W);
      if (j < H - 1) go(o, o + W);
    }
    // 写真からはみ出した所は、指がいちばん近い辺のほうへ、そのまま続いているとみなす
    for (let d = Math.min(PW, PH) >> 1; d >= 0; d--) for (let j = d; j < PH - d; j++) for (let i = d; i < PW - d; i += (j === d || j === PH - 1 - d) ? 1 : Math.max(1, PW - 1 - 2 * d)) {
      const o = (j + MY) * W + i + MX;
      if (!seen[o] && got[o + (i === d ? 1 : i === PW - 1 - d ? -1 : j === d ? W : -W)]) got[o] = 1;
    }
    return got;
  };
  const near = new Uint8Array(PW * PH), mask = new Uint8Array(PW * PH);
  const cut = (all) => { const m = new Uint8Array(PW * PH); for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) m[j * PW + i] = all[(j + MY) * W + i + MX]; return m; };
  near.set(cut(skin));
  const hand = cut(kind.map((v) => (v === SKIN ? 1 : 0))), gap = cut(kind.map((v, i) => (v === OTHER || skin[i] ? 1 : 0)));
  for (const [start, strict] of [[far, false], [edge, true]]) {
    if (!start.length) continue;
    // ページの中だけを取り出し、爪や指の縁（色や明るさが急に変わる所）を足す
    let m = cut(flood(start));
    if (!m.includes(1)) continue;
    for (let k = 0; k < 16; k++) m = grow(m, near);
    for (let k = 0; k < 7; k++) m = grow(m, gap); // 指のすき間に見えている机も、いっしょに消す
    m = shrinkOnce(shrinkOnce(shrinkOnce(grow(grow(grow(m))))));
    fillHoles(m);
    for (const { list } of parts(m, 1)) if (likeFinger(list, inner, strict, hand)) for (const k of list) mask[k] = 1;
  }
  // 指とつながった「紙でない所」や、すぐ隣に並んだ指が残っていれば、ひとまとまりごと消す（ページに刷られた大きな絵や帯は、指より広いので残る）
  if (mat && mask.includes(1)) {
    let around = mask, wide = null;
    for (let k = 0; k < 30; k++) { around = grow(around); if (k === 9) wide = around; }
    [around, wide] = [wide, around]; // around：すぐ隣 / wide：指1〜2本ぶん離れた所まで
    // 1回目は「紙でない所」、2回目は肌色に見える所（爪や、明るく光った指の腹）も合わせて調べる
    for (const [all, most, some] of [[kind.map((v) => (v ? 1 : 0)), 0.12, 0.4], [kind.map((v, i) => (v || skin[i] ? 1 : 0)), 0.06, 0.15]]) for (const { list, edge } of parts(cut(all), 1)) {
      const n = (m) => list.reduce((s, k) => s + m[k], 0);
      if (list.length < PW * PH * most && (n(mask) > list.length * 0.15 || (edge && ((n(hand) > list.length * some && n(around) > list.length * 0.1) || (n(hand) > list.length * 0.7 && n(wide) > list.length * 0.5))))) for (const k of list) mask[k] = 1;
    }
    fillHoles(mask);
  }
  const out = grow(grow(mask)), n = out.reduce((a, b) => a + b, 0);
  return n < 60 || n > PW * PH * 0.45 ? null : { mask: out, w: PW, h: PH };
}

/** 机が細く写り込んだ筋や、印刷された四角い帯を除く */
function likeFinger(list, inner, strict, hand) {
  if (list.length < 40) return false;
  // どの辺から、どれだけ奥まで入っているか
  const sides = [[(i) => i, 0, inner !== 'left'], [(i) => PW - 1 - i, 0, inner !== 'right'], [(i, j) => j, 1, true], [(i, j) => PH - 1 - j, 1, true]].filter((s) => s[2]);
  let best = null;
  for (const [deep, along] of sides) {
    const row = new Map();
    for (const k of list) { const i = k % PW, j = k / PW | 0, d = deep(i, j); row.set(d, (row.get(d) || 0) + 1); if (d === 0) row.touch = (row.touch || 0) + 1; }
    if (row.touch && (!best || row.touch > best.touch)) best = { touch: row.touch, row, depth: Math.max(...row.keys()) + 1, along };
  }
  if (!best) return false;
  if (best.depth < 7 && list.reduce((n, k) => n + hand[k], 0) > list.length * 0.4) return true; // 色で手とわかっているなら、何本か並んだ浅い指先でもよい
  if (best.depth < 7) return best.depth >= 3 && best.touch <= 30; // 浅いときは、指1本ぶんの幅まで
  if (!strict) return true;
  const at = (f) => best.row.get(Math.min(best.depth - 1, Math.round(best.depth * f))) || 0;
  return best.depth >= 10 && best.touch < 70 && at(0.92) < at(0.5) * 0.8; // 指先は丸く細くなる。印刷の帯や写真は角ばっている
}

function grow(m, only) {
  const o = m.slice();
  for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) {
    const k = j * PW + i;
    if (m[k] || (only && !only[k])) continue;
    if ((i > 0 && m[k - 1]) || (i < PW - 1 && m[k + 1]) || (j > 0 && m[k - PW]) || (j < PH - 1 && m[k + PW])) o[k] = 1;
  }
  return o;
}
function shrinkOnce(m) {
  const o = m.slice();
  for (let j = 0; j < PH; j++) for (let i = 0; i < PW; i++) {
    const k = j * PW + i;
    if ((i > 0 && !m[k - 1]) || (i < PW - 1 && !m[k + 1]) || (j > 0 && !m[k - PW]) || (j < PH - 1 && !m[k + PW])) o[k] = 0;
  }
  return o;
}
/** 四方を囲まれた穴（爪の光った所など）を埋める。大きな穴は、輪にした指の中のページかもしれないので残す */
function fillHoles(m) { for (const part of parts(m, 0)) if (!part.edge && part.list.length < 500) for (const k of part.list) m[k] = 1; }
function* parts(m, v) {
  const done = new Uint8Array(PW * PH);
  for (let s = 0; s < done.length; s++) {
    if (done[s] || m[s] !== v) continue;
    const list = [s];
    let edge = false;
    done[s] = 1;
    for (let c = 0; c < list.length; c++) {
      const k = list[c], i = k % PW, j = k / PW | 0;
      if (i === 0 || j === 0 || i === PW - 1 || j === PH - 1) edge = true;
      for (const [x, y] of [[i - 1, j], [i + 1, j], [i, j - 1], [i, j + 1]]) { const t = y * PW + x; if (x >= 0 && y >= 0 && x < PW && y < PH && !done[t] && m[t] === v) { done[t] = 1; list.push(t); } }
    }
    yield { list, edge };
  }
}
