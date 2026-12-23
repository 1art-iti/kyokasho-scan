// 画像処理の担当（画面が固まらないように、裏側で動く）
import { toPaperness, detectQuad, splitSpread, traceCurves } from './detect.js';
import { warpPage, enhance } from './enhance.js';
import { FULL, validQuad } from './geometry.js';

const MAX_SRC = 4032;
let cache = { key: null, img: null };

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
  const img = { full: g.getImageData(0, 0, w, h), small: shrink(c, w, h, 512), mid: shrink(c, w, h, 1000) };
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
  return { g: toPaperness(g.getImageData(0, 0, tw, th).data, tw, th), w: tw, h: th };
}

const curvesOf = (m, quad) => {
  const c = traceCurves(m.g, m.w, m.h, quad);
  return c.top.ok || c.bottom.ok ? { top: c.top.off, bottom: c.bottom.off } : null;
};

function findPages(img, spread) {
  const d = detectQuad(img.small.g, img.small.w, img.small.h, spread);
  const outer = d.quad || FULL;
  if (!spread) return { quads: [outer], found: !!d.quad };
  return { quads: splitSpread(img.mid.g, img.mid.w, img.mid.h, outer).quads, found: !!d.quad };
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
  const info = enhance(page, o.mode || 'auto');
  return { ...(await encode(page, o.rot || 0, o.q)), quad, curves, useCurve: !!curves, mode: o.mode || 'auto', rot: o.rot || 0, color: info.color, sharp: info.sharp };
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
    const { quads, found } = findPages(img, spread);
    const out = [];
    for (const [side, q] of quads.entries()) out.push({ ...(await render(img, q, found ? curvesOf(img.mid, q) : null, o)), found, side });
    cache = { key: null, img: null };
    return out;
  },
  async detect({ blob, key, spread, side }) {
    const img = await load(blob, key);
    const { quads, found } = findPages(img, spread);
    return { quad: quads[Math.min(side || 0, quads.length - 1)], found };
  },
  async render({ blob, key, quad, useCurve, ...o }) {
    if (!validQuad(quad)) throw new Error('枠の形が正しくありません');
    const img = await load(blob, key);
    const r = await render(img, quad, useCurve ? curvesOf(img.mid, quad) : null, o);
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
  /** 撮影中の映像から、ページの枠と「動き」を調べる */
  live({ rgba, w, h, spread }) {
    const paper = toPaperness(new Uint8ClampedArray(rgba), w, h);
    const d = detectQuad(paper, w, h, spread);
    const sig = new Float32Array(32 * 32), n = new Uint16Array(32 * 32);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * 32 / h | 0) * 32 + (x * 32 / w | 0);
      sig[i] += paper[y * w + x]; n[i]++;
    }
    for (let i = 0; i < sig.length; i++) sig[i] /= n[i];
    return { ...d, sig };
  },
};

self.onmessage = async ({ data: { id, op, args } }) => {
  try { self.postMessage({ id, ok: true, result: await ops[op](args) }); } catch (e) { cache = { key: null, img: null }; self.postMessage({ id, ok: false, error: e?.message || String(e) }); }
};
