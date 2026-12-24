// テスト用：手持ちで撮っている映像をまねる。揺れは「ゆっくりした漂い＋手のふるえ」（映像の横幅を1とした量）
import { toPaperness, detectQuad, pageLook, pagePrint } from '../docs/js/detect.js';
import { halfMaterials } from '../docs/js/material.js';
export const HOLD = { 台: 0.0003, 両手: 0.004, 片手: 0.009, 大揺れ: 0.02 };
export function pose(t, amp, seed = 0) { return [amp * (Math.sin(t * 3.1 + seed) + 0.4 * Math.sin(t * 13 + seed * 2)), amp * (Math.cos(t * 2.6 + seed) + 0.4 * Math.sin(t * 15 + 1)), amp * 0.8 * Math.sin(t * 2.2 + seed)]; }
function shot(cv, [dx, dy, rot], long) {
  const h = Math.round(long * cv.height / cv.width), c = new OffscreenCanvas(long, h), g = c.getContext('2d', { willReadFrequently: true });
  g.translate(long / 2 + dx * long, h / 2 + dy * long); g.rotate(rot); g.imageSmoothingQuality = 'high'; g.drawImage(cv, -long * 0.52, -h * 0.52, long * 1.04, h * 1.04);
  const d = g.getImageData(0, 0, long, h).data;
  return { p: toPaperness(d, long, h), h, d };
}
export function frame(cv, at, spread) {
  const { p, h, d: px } = shot(cv, at, 400), d = detectQuad(p, 400, h, spread, halfMaterials(px, 400, h));
  return { ...d, look: d.quad ? pageLook(p, 400, h, d.quad, spread) : null };
}
export function printOf(cv, at, spread) {
  const s = shot(cv, at, 512), m = shot(cv, at, 1000), d = detectQuad(s.p, 512, s.h, spread, halfMaterials(s.d, 512, s.h));
  return d.quad && pagePrint(m.p, 1000, m.h, d.quad, spread);
}
