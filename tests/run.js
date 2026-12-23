// テスト用：アプリ本体と同じ手順（image-worker.js の process）を、途中の値も見られる形で動かす
import * as D from '../docs/js/detect.js';
import * as E from '../docs/js/enhance.js';
import { findHand } from '../docs/js/hand.js';
export const small = (cv, long) => { const k = long / Math.max(cv.width, cv.height), w = Math.round(cv.width * k), h = Math.round(cv.height * k); const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; return { g: D.toPaperness(d, w, h), w, h, rgba: d }; };
export async function process(cv, spread, mode = 'auto') {
  const s = small(cv, 512), m = small(cv, 1000), det = D.detectQuad(s.g, s.w, s.h, spread);
  if (!det.quad) return { det, pages: [] };
  const quads = spread ? D.splitSpread(m.g, m.w, m.h, det.quad).quads : [det.quad], full = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
  return { det, pages: quads.map((quad, side) => { const c = D.traceCurves(m.g, m.w, m.h, quad), cs = { top: c.top.off, bottom: c.bottom.off }, img = E.warpPage(full, quad, cs, 1500), t0 = performance.now(), hand = findHand(m, quad, cs, spread ? (side ? 'left' : 'right') : null), ms = performance.now() - t0, i = E.enhance(img, mode, hand); return { quad, img, hand, cs, info: { 指: i.finger, ms: Math.round(ms), 反り: (c.top.ok ? '上' : '-') + (c.bottom.ok ? '下' : '-'), 色: i.color ? 'カラー' : '白黒' } }; }) };
}
