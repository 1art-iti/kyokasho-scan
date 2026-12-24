// テスト用：アプリ本体と同じ手順（image-worker.js の process）を、途中の値も見られる形で動かす
import * as D from '../docs/js/detect.js';
import * as E from '../docs/js/enhance.js';
import { findHand } from '../docs/js/hand.js';
import { materials } from '../docs/js/material.js';
import { homography, project, UNIT } from '../docs/js/geometry.js';
export const small = (cv, long) => { const k = long / Math.max(cv.width, cv.height), w = Math.round(cv.width * k), h = Math.round(cv.height * k); const c = new OffscreenCanvas(w, h), g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(cv, 0, 0, w, h); const d = g.getImageData(0, 0, w, h).data; return { g: D.toPaperness(d, w, h), w, h, rgba: d }; };
/** 見つけた下の辺が、本当の下の辺から何%ずれているか（ページの高さを100とした最大値） */
export function bottomError(ph, pages) {
  let worst = 0;
  pages.forEach(({ quad, cs }, side) => { const M = homography(UNIT, quad), high = Math.hypot(quad[0].x - quad[3].x, quad[0].y - quad[3].y), t = Array.from({ length: 101 }, (_, i) => ph.spot(pages.length > 1 ? side : 1, i / 100, 1)); cs.bottom.forEach((b, i) => { const p = project(M, i / 24, 1 + b), n = t.reduce((a, q) => (Math.abs(q.x - p.x) < Math.abs(a.x - p.x) ? q : a)); worst = Math.max(worst, Math.abs(n.y - p.y) / high * 100); }); });
  return +worst.toFixed(1);
}
export async function process(cv, spread, mode = 'auto') {
  const s = small(cv, 512), m = small(cv, 1000), mat = materials(s.rgba, s.w, s.h), det = D.findBook(s, m, spread, mat);
  if (!det.quad) return { det, pages: [] };
  const full = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
  return { det, pages: det.pages.map(({ quad }, side) => { const c = D.traceCurves(m.g, m.w, m.h, quad, mat), cs = { top: c.top.off, bottom: c.bottom.off }, img = E.warpPage(full, quad, cs, 1500), t0 = performance.now(), hand = findHand(m, quad, cs, spread ? (side ? 'left' : 'right') : null, mat), ms = performance.now() - t0, i = E.enhance(img, mode, hand); return { quad, img, hand, cs, info: { 指: i.finger, ms: Math.round(ms), 反り: (c.top.ok ? '上' : '-') + (c.bottom.ok ? '下' : '-'), 色: i.color ? 'カラー' : '白黒' } }; }) };
}
