// 読む画面：横にめくる・拡大・赤シート・検索語の強調・文字のコピー
import { h, add, fill, iconBtn, blobUrl, sheet, btn, copyText, toast } from './ui.js';
import * as store from './store.js';
import { go } from './screens.js';
import { openAi } from './aisheet.js';

export async function readerScreen(root, id, start) {
  const c = await store.getChapter(id), book = c && await store.getBook(c.bookId);
  const pages = c && !c.remoteOnly ? (await store.listPages(id)).filter((p) => p.status === 'ready') : [];
  if (!pages.length) return go(c ? `#/c/${id}` : '#/');
  let cur = Math.max(0, Math.min(pages.length - 1, Number(start) || 0));
  const q = (sessionStorage.getItem('q') || '').normalize('NFKC').toLowerCase().replace(/\s+/g, '');
  root.classList.add('reader');

  const slides = pages.map((p, i) => {
    const img = h('img', { alt: `${store.pageNo(c, i)}ページ`, draggable: false, width: p.w, height: p.h });
    const holder = h('div', { class: 'leaf', style: { '--r': String(p.w / p.h) } }, img);
    if (q && p.lines) for (const l of p.lines) if (l.t.normalize('NFKC').toLowerCase().replace(/\s+/g, '').includes(q)) {
      holder.append(h('i', { class: 'mark', style: { left: `${l.x * 100}%`, top: `${l.y * 100}%`, width: `${l.w * 100}%`, height: `${l.h * 100}%` } }));
    }
    return h('section', { class: 'slide', 'data-i': String(i) }, holder);
  });
  const strip = h('div', { class: 'strip', dir: book.binding === 'rtl' ? 'rtl' : 'ltr', tabindex: 0, 'aria-label': 'ページ' }, slides);
  const range = h('input', { type: 'range', min: 0, max: pages.length - 1, value: cur, 'aria-label': 'ページを移動', dir: book.binding === 'rtl' ? 'rtl' : 'ltr' });
  const label = h('output');
  const cover = h('div', { class: 'red', hidden: true }, h('button', { type: 'button', class: 'grip', 'aria-label': '赤シートを動かす' }));
  const redBtn = iconBtn('sheet', '赤シート（赤い文字を隠す）', () => { cover.hidden = !cover.hidden; redBtn.classList.toggle('on', !cover.hidden); });
  const top = h('header', { class: 'bar' }, iconBtn('back', '戻る', () => go(`#/c/${id}`)), h('h1', null, c.title),
    h('div', { class: 'bar-right' }, redBtn, iconBtn('text', 'このページの文字', showText), iconBtn('spark', 'このページをAIに渡す', () => openAi({ bookId: book.id, chapterId: id, pageIds: [pages[cur].id] }))));
  const bottom = h('footer', { class: 'rbar' }, range, label);
  add(root, [strip, cover, top, bottom]);

  const showImg = async (i) => {
    for (const [k, s] of slides.entries()) {
      const im = s.querySelector('img');
      if (Math.abs(k - i) <= 2) { if (!im.getAttribute('src')) blobUrl(`o:${pages[k].id}`, pages[k].rev).then((u) => u && Math.abs(k - cur) <= 3 && (im.src = u)); } else if (im.getAttribute('src')) im.removeAttribute('src');
    }
  };
  let saveT = 0;
  const setCur = (i) => {
    cur = i; range.value = i;
    label.textContent = `${c.startNo > 0 ? 'p.' : ''}${store.pageNo(c, i)}　${i + 1} / ${pages.length}`;
    showImg(i);
    clearTimeout(saveT);
    saveT = setTimeout(() => { store.updateChapter(id, { lastRead: i }); if (root.isConnected) history.replaceState(null, '', `#/r/${id}/${i}`); }, 500);
  };
  const jump = (i, smooth) => { resetZoom(); slides[Math.max(0, Math.min(pages.length - 1, i))].scrollIntoView({ behavior: smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches ? 'smooth' : 'instant', inline: 'center', block: 'nearest' }); };
  const io = new IntersectionObserver((es) => { for (const e of es) if (e.intersectionRatio > 0.55 && zoom === 1) setCur(Number(e.target.dataset.i)); }, { root: strip, threshold: [0.56] });
  slides.forEach((s) => io.observe(s));
  range.addEventListener('input', () => jump(Number(range.value), false));

  // ---- 拡大 ----
  let zoom = 1, px = 0, py = 0;
  const pts = new Map();
  let base = null, tapAt = 0, tapPos = null, moved = false;
  const leaf = () => slides[cur].firstChild;
  const paint = () => {
    const l = leaf(), r = strip.getBoundingClientRect(), w = l.offsetWidth * zoom, hh = l.offsetHeight * zoom;
    const mx = Math.max(0, (w - r.width) / 2 + 8), my = Math.max(0, (hh - r.height) / 2 + 60);
    px = Math.max(-mx, Math.min(mx, px)); py = zoom === 1 ? 0 : Math.max(-my, Math.min(my, py));
    l.style.transform = zoom === 1 ? '' : `translate(${px}px, ${py}px) scale(${zoom})`;
    strip.classList.toggle('zoomed', zoom > 1);
  };
  function resetZoom() { if (zoom !== 1) { zoom = 1; px = py = 0; paint(); } }
  const zoomAt = (z, x, y) => {
    const r = strip.getBoundingClientRect(), cx = x - r.left - r.width / 2, cy = y - r.top - r.height / 2;
    z = Math.max(1, Math.min(6, z));
    px = cx - (cx - px) * z / zoom; py = cy - (cy - py) * z / zoom; zoom = z;
    if (zoom < 1.03) { zoom = 1; px = py = 0; }
    paint();
  };
  strip.addEventListener('pointerdown', (e) => {
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = false;
    if (zoom > 1 || pts.size > 1) strip.setPointerCapture?.(e.pointerId);
    if (pts.size === 2) { const [a, b] = [...pts.values()]; base = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
  });
  strip.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    if (Math.hypot(dx, dy) > 6) moved = true;
    if (pts.size === 2 && base) {
      p.x = e.clientX; p.y = e.clientY;
      const [a, b] = [...pts.values()], x = (a.x + b.x) / 2, y = (a.y + b.y) / 2;
      px += x - base.x; py += y - base.y; base.x = x; base.y = y;
      zoomAt(base.z * Math.hypot(a.x - b.x, a.y - b.y) / base.d, x, y);
      moved = true;
    } else if (zoom > 1) { px += dx; py += dy; p.x = e.clientX; p.y = e.clientY; paint(); }
  });
  const up = (e) => {
    if (!pts.delete(e.pointerId)) return;
    base = null;
    if (e.type === 'pointercancel' || moved) return;
    const now = Date.now();
    if (now - tapAt < 320 && tapPos && Math.hypot(tapPos.x - e.clientX, tapPos.y - e.clientY) < 30) { tapAt = 0; clearTimeout(hideT); zoom > 1 ? resetZoom() : zoomAt(2.4, e.clientX, e.clientY); return; }
    tapAt = now; tapPos = { x: e.clientX, y: e.clientY };
    hideT = setTimeout(() => root.classList.toggle('bare'), 330);
  };
  let hideT = 0;
  strip.addEventListener('pointerup', up);
  strip.addEventListener('pointercancel', up);
  strip.addEventListener('wheel', (e) => {
    if (e.ctrlKey) { e.preventDefault(); zoomAt(zoom * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY); } else if (zoom > 1) { e.preventDefault(); px -= e.deltaX; py -= e.deltaY; paint(); } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) { e.preventDefault(); wheel(e.deltaY); }
  }, { passive: false });
  let wheelAt = 0;
  const wheel = (d) => { if (Date.now() - wheelAt > 260 && Math.abs(d) > 8) { wheelAt = Date.now(); jump(cur + Math.sign(d), true); } };
  const key = (e) => {
    if (!root.isConnected) return removeEventListener('keydown', key);
    if (document.querySelector('dialog[open]') || e.target === range) return;
    const f = book.binding === 'rtl' ? -1 : 1;
    const act = { ArrowRight: () => jump(cur + f, true), ArrowLeft: () => jump(cur - f, true), PageDown: () => jump(cur + 1, true), PageUp: () => jump(cur - 1, true), ' ': () => jump(cur + 1, true), Home: () => jump(0), End: () => jump(pages.length - 1), '+': () => zoomAt(zoom * 1.3, innerWidth / 2, innerHeight / 2), '-': () => zoomAt(zoom / 1.3, innerWidth / 2, innerHeight / 2), Escape: () => (zoom > 1 ? resetZoom() : go(`#/c/${id}`)) }[e.key];
    if (act) { e.preventDefault(); act(); }
  };
  addEventListener('keydown', key);
  addEventListener('resize', function rs() { if (!root.isConnected) return removeEventListener('resize', rs); jump(cur, false); });

  // ---- 赤シート ----
  const grip = cover.firstChild;
  const place = (y) => cover.style.setProperty('top', `${Math.max(60, Math.min(innerHeight - 90, y))}px`);
  place(innerHeight * 0.35);
  grip.addEventListener('pointerdown', (e) => { grip.setPointerCapture(e.pointerId); const off = e.clientY - cover.getBoundingClientRect().top; grip.onpointermove = (m) => place(m.clientY - off); grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null; }; });
  grip.addEventListener('keydown', (e) => { const d = { ArrowDown: 24, ArrowUp: -24 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); place(cover.getBoundingClientRect().top + d); } });

  async function showText() {
    const p = await store.getPage(pages[cur].id), t = (p?.lines || []).map((l) => l.t).join('\n');
    await sheet(`${store.pageNo(c, cur)}ページの文字`, () => (t ? [h('p', { class: 'sub' }, '自動認識なので、誤りがあります。'), h('div', { class: 'ocrtext' }, t), h('div', { class: 'row end' }, btn('すべてコピー', async () => { await copyText(t); toast('コピーしました'); }, { ic: 'copy', kind: 'primary' }))] : h('p', null, p?.ocr === 'none' ? 'まだ読み取っていません。順番に処理しているので、少し待ってください。' : 'このページから読み取れた文字はありません。')), { wide: true });
  }
  setCur(cur);
  requestAnimationFrame(() => { jump(cur, false); strip.focus({ preventScroll: true }); });
  return () => { io.disconnect(); removeEventListener('keydown', key); };
}
