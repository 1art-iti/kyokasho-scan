// 画像処理の担当（画面が固まらないように、裏側で動く）
import { toPaperness, detectQuad, findBook, curvesOf, pageLook, pagePrint, samePage } from './detect.js';
import { materials, halfMaterials } from './material.js';
import { warpPage, enhance } from './enhance.js';
import { findHand } from './hand.js';
import { FULL, validQuad } from './geometry.js';

const MAX_SRC = 4032;
let cache = { key: null, img: null };
let lastPrint = null;

function canvas(w, h) {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  return [c, g];
}

async function decode(blob) {
  try { return await createImageBitmap(blob); } catch { throw new Error('この画像は開けませんでした。JPEGかPNGで試してください'); }
}

async function load(blob, key) {
  if (key && cache.key === key) return cache.img;
  const bmp = await decode(blob);
  const k = Math.min(1, MAX_SRC / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * k), h = Math.round(bmp.height * k);
  const [c, g] = canvas(w, h);
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  const small = shrink(c, w, h, 512), img = { full: g.getImageData(0, 0, w, h), small, mid: shrink(c, w, h, 1000), mat: materials(small.rgba, small.w, small.h) };
  c.width = c.height = 1;
  cache = { key, img };
  return img;
}

function shrink(src, w, h, long) {
  let cur = src, cw = w, ch = h;
  const k = Math.min(1, long / Math.max(w, h)), tw = Math.max(8, Math.round(w * k)), th = Math.max(8, Math.round(h * k));
  while (cw > tw * 2) { const [c, g] = canvas(cw >> 1, ch >> 1); g.drawImage(cur, 0, 0, cw >> 1, ch >> 1); cur = c; cw >>= 1; ch >>= 1; }
  const [, g] = canvas(tw, th);
  g.drawImage(cur, 0, 0, tw, th);
  const rgba = g.getImageData(0, 0, tw, th).data;
  return { rgba, g: toPaperness(rgba, tw, th), w: tw, h: th };
}

const innerOf = (spread, side) => (spread ? (side ? 'left' : 'right') : null); // 見開きの左ページは右側が綴じ目

/** ページごとの枠と反り。本が見つからなければ、写真全体を1つの枠にする */
function findPages(img, spread) {
  const d = findBook(img.small, img.mid, spread, img.mat);
  if (d.quad) return { pages: d.pages, found: true };
  const half = (a, b) => ({ quad: [{ x: a, y: 0 }, { x: b, y: 0 }, { x: b, y: 1 }, { x: a, y: 1 }], curves: null });
  return { pages: spread ? [half(0, 0.5), half(0.5, 1)] : [{ quad: FULL, curves: null }], found: false };
}

async function encode(img, rot, quality) {
  let [c, g] = canvas(img.width, img.height);
  g.putImageData(new ImageData(img.data, img.width, img.height), 0, 0);
  if (rot) c = turn(c, rot);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality });
  return { blob, thumb: await thumbOf(c), w: c.width, h: c.height };
}
function turn(src, rot) {
  const side = rot % 180 !== 0;
  const [c, g] = canvas(side ? src.height : src.width, side ? src.width : src.height);
  g.translate(c.width / 2, c.height / 2);
  g.rotate(rot * Math.PI / 180);
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}
async function thumbOf(c) {
  const k = Math.min(1, 420 / Math.max(c.width, c.height));
  const [t, g] = canvas(Math.max(1, Math.round(c.width * k)), Math.max(1, Math.round(c.height * k)));
  let cur = c, cw = c.width, ch = c.height;
  while (cw > t.width * 2) { const [n, ng] = canvas(cw >> 1, ch >> 1); ng.drawImage(cur, 0, 0, cw >> 1, ch >> 1); cur = n; cw >>= 1; ch >>= 1; }
  g.drawImage(cur, 0, 0, t.width, t.height);
  return t.convertToBlob({ type: 'image/jpeg', quality: 0.72 });
}

async function render(img, quad, curves, o) {
  const page = warpPage(img.full, quad, curves, o.maxLong);
  const mode = o.mode || 'auto', wipe = o.wipe !== false; // wipe：写り込んだ指を消す
  const info = enhance(page, mode, wipe && mode !== 'original' ? findHand(img.mid, quad, curves, o.inner, img.mat) : null);
  return { ...(await encode(page, o.rot || 0, o.q)), quad, curves, useCurve: !!curves, mode, wipe, rot: o.rot || 0, color: info.color, sharp: info.sharp, finger: info.finger };
}

const ops = {
  /** 取り込む写真から撮影場所などの情報を取り除き、向きをそろえて保存用にする */
  async sanitize({ blob, rot }) {
    const bmp = await decode(blob);
    const k = Math.min(1, MAX_SRC / Math.max(bmp.width, bmp.height));
    let [c, g] = canvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    if (rot) c = turn(c, rot);
    return { blob: await c.convertToBlob({ type: 'image/jpeg', quality: 0.92 }), w: c.width, h: c.height };
  },
  async process({ blob, spread, ...o }) {
    const img = await load(blob, null);
    const { pages, found } = findPages(img, spread);
    const out = [];
    for (const [side, p] of pages.entries()) out.push({ ...(await render(img, p.quad, p.curves, { ...o, inner: innerOf(spread, side) })), found, side });
    cache = { key: null, img: null };
    return out;
  },
  async detect({ blob, key, spread, side }) {
    const img = await load(blob, key);
    const { pages, found } = findPages(img, spread);
    return { quad: pages[Math.min(side || 0, pages.length - 1)].quad, found };
  },
  async render({ blob, key, quad, useCurve, spread, side, ...o }) {
    if (!validQuad(quad)) throw new Error('枠の形が正しくありません');
    const img = await load(blob, key);
    const r = await render(img, quad, useCurve ? curvesOf(img.mid, quad, img.mat) : null, { ...o, inner: innerOf(spread, side) });
    return { ...r, useCurve: !!useCurve };
  },
  /** 元の写真がないページを回すとき */
  async rotate({ blob, rot, q }) {
    const bmp = await decode(blob);
    const [c, g] = canvas(bmp.width, bmp.height);
    g.drawImage(bmp, 0, 0);
    bmp.close();
    const t = turn(c, rot);
    return { blob: await t.convertToBlob({ type: 'image/jpeg', quality: q }), thumb: await thumbOf(t), w: t.width, h: t.height };
  },
  async thumb({ blob }) {
    const bmp = await decode(blob);
    const [c, g] = canvas(bmp.width, bmp.height);
    g.drawImage(bmp, 0, 0);
    bmp.close();
    return thumbOf(c);
  },
  /** 撮影中の映像から、ページの枠と、枠の中の見た目の要約を調べる */
  live({ rgba, w, h, spread }) {
    const px = new Uint8ClampedArray(rgba), paper = toPaperness(px, w, h), d = detectQuad(paper, w, h, spread, halfMaterials(px, w, h));
    return { ...d, look: d.quad ? pageLook(paper, w, h, d.quad, spread) : null };
  },
  /** 直前に撮ったページと同じかを確かめる。keep なら、これを「直前に撮ったページ」として覚える */
  print({ rgba, w, h, spread, keep }) {
    const [c, g] = canvas(w, h);
    g.putImageData(new ImageData(new Uint8ClampedArray(rgba), w, h), 0, 0);
    const s = shrink(c, w, h, 512), d = detectQuad(s.g, s.w, s.h, spread, halfMaterials(s.rgba, s.w, s.h));
    const now = d.quad && pagePrint(toPaperness(new Uint8ClampedArray(rgba), w, h), w, h, d.quad, spread), same = samePage(lastPrint, now);
    if (keep) lastPrint = now;
    return { same, found: !!d.quad };
  },
  forget() { lastPrint = null; },
};

self.onmessage = async ({ data: { id, op, args } }) => {
  try { self.postMessage({ id, ok: true, result: await ops[op](args) }); } catch (e) { cache = { key: null, img: null }; self.postMessage({ id, ok: false, error: e?.message || String(e) }); }
};
