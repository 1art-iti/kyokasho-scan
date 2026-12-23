// 本・章・ページの操作。画面からは必ずここを通して変更する。
import { tx, get, all, kvGet, kvSet } from './db.js';

export const bus = new EventTarget();
let pending = null;
const kinds = new Set();
export function changed(kind = 'data') {
  kinds.add(kind);
  pending ??= setTimeout(() => {
    const detail = new Set(kinds);
    pending = null; kinds.clear();
    bus.dispatchEvent(new CustomEvent('change', { detail }));
  }, 60);
}
export const uid = () => crypto.randomUUID();
const ALL = ['books', 'chapters', 'pages', 'blobs'];

// ---- 設定 ----
export const DEFAULTS = { quality: 'standard', autoOcr: true, autoSave: true, keepSource: true, spread: true, autoShutter: false, camRot: 0, sound: true, aiTarget: 'claude', clientId: '' };
export const QUALITY = { light: { maxLong: 1700, q: 0.7 }, standard: { maxLong: 2200, q: 0.78 }, high: { maxLong: 3000, q: 0.85 } };
let settings = null;
export async function getSettings() { settings ??= { ...DEFAULTS, ...(await kvGet('settings') || {}) }; return settings; }
export async function setSettings(patch) { settings = { ...(await getSettings()), ...patch }; await kvSet('settings', settings); changed('settings'); }

// ---- 読み出し ----
const byOrder = (a, b) => a.order - b.order || (a.id < b.id ? -1 : 1);
export const getBook = (id) => get('books', id);
export const getChapter = (id) => get('chapters', id);
export const getPage = (id) => get('pages', id);
export const listBooks = async () => (await all('books')).sort((a, b) => b.touchedAt - a.touchedAt);
export const listChapters = async (bookId) => (await tx('chapters', 'readonly', (s) => (bookId ? s.chapters.by('book', bookId) : s.chapters.all()))).sort(byOrder);
export const listPages = async (chapterId) => (await tx('pages', 'readonly', (s) => s.pages.by('chapter', chapterId))).sort(byOrder);
export const allPages = () => all('pages');
export const getBlob = (key) => get('blobs', key);
export const pageNo = (chapter, index) => (chapter.startNo > 0 ? chapter.startNo + index : index + 1);

// ---- 変更 ----
/** 章の中身が変わった印をつける（ドライブへ保存し直す対象になる） */
async function touch(s, chapterId) {
  const c = await s.chapters.get(chapterId);
  if (!c) return null;
  c.updatedAt = Date.now(); c.dirty = true;
  c.pageCount = await s.pages.count('chapter', chapterId);
  await s.chapters.put(c);
  const b = await s.books.get(c.bookId);
  if (b) { b.touchedAt = Date.now(); await s.books.put(b); }
  return c;
}

export async function addBook({ title, color, binding }) {
  const b = { id: uid(), title: title.trim().slice(0, 100), color, binding, createdAt: Date.now(), touchedAt: Date.now(), driveFolderId: null, metaDirty: true };
  await tx('books', 'readwrite', (s) => s.books.put(b));
  changed();
  return b;
}
export async function updateBook(id, patch) {
  await tx('books', 'readwrite', async (s) => {
    const b = await s.books.get(id);
    if (b) await s.books.put({ ...b, ...patch, metaDirty: true });
  });
  changed();
}

export function newChapter(bookId, title, order, extra = {}) {
  return { id: uid(), bookId, title: title.trim().slice(0, 100), order, startNo: 0, pageCount: 0, createdAt: Date.now(), updatedAt: Date.now(), dirty: false, metaDirty: false, remoteOnly: false, drive: null, lastRead: 0, ...extra };
}
export async function addChapter(bookId, title, startNo = 0) {
  const c = await tx(['chapters', 'books'], 'readwrite', async (s) => {
    const list = await s.chapters.by('book', bookId);
    const n = newChapter(bookId, title, Math.max(0, ...list.map((x) => x.order)) + 1, { startNo });
    await s.chapters.put(n);
    return n;
  });
  changed();
  return c;
}
export async function updateChapter(id, patch) {
  await tx('chapters', 'readwrite', async (s) => {
    const c = await s.chapters.get(id);
    if (!c) return;
    const n = { ...c, ...patch };
    // 開始ページ番号はPDFの中に入るので保存し直す。題名はファイル名だけ変えればよい
    if ('startNo' in patch && patch.startNo !== c.startNo) {
      if (!c.remoteOnly && c.pageCount) { n.dirty = true; n.updatedAt = Date.now(); } else n.metaDirty = true;
    }
    if ('title' in patch && patch.title !== c.title) n.metaDirty = true;
    await s.chapters.put(n);
  });
  changed('lastRead' in patch ? 'read' : 'data');
}
export async function moveChapter(id, delta) {
  await tx(['chapters'], 'readwrite', async (s) => {
    const me = await s.chapters.get(id);
    const list = (await s.chapters.by('book', me.bookId)).sort(byOrder);
    const i = list.findIndex((c) => c.id === id), j = i + delta;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    for (const [k, c] of list.entries()) if (c.order !== k + 1) { c.order = k + 1; c.metaDirty = true; await s.chapters.put(c); }
  });
  changed();
}

/** 撮った写真を保存する。加工は後から裏で行うので、撮影はどんどん進められる */
export async function addPhoto(chapterId, blob, { spread }) {
  const srcId = uid();
  await tx(ALL, 'readwrite', async (s) => {
    if (!(await s.chapters.get(chapterId))) throw new Error('章が見つかりません');
    const pages = await s.pages.by('chapter', chapterId);
    await s.blobs.put(blob, `s:${srcId}`);
    await s.pages.put({ id: uid(), chapterId, order: Math.max(0, ...pages.map((p) => p.order)) + 1, srcId, spread: !!spread, status: 'new', addedAt: Date.now() });
    await touch(s, chapterId);
  });
  changed();
  return srcId;
}

/** 加工が終わったページを保存する（見開きなら1枚の写真が2ページになる） */
export async function finishPage(pageId, results, binding) {
  await tx(ALL, 'readwrite', async (s) => {
    const p = await s.pages.get(pageId);
    if (!p) return; // 加工中に消された
    const list = results.length > 1 && binding === 'rtl' ? [...results].reverse() : results;
    for (const [i, r] of list.entries()) {
      const id = i ? uid() : pageId;
      const { blob, thumb, ...info } = r;
      await s.blobs.put(blob, `o:${id}`);
      await s.blobs.put(thumb, `t:${id}`);
      await s.pages.put({ ...p, ...info, id, order: p.order + i * 0.5, status: 'ready', ocr: 'none', lines: null, rev: Date.now() + i });
    }
    await touch(s, p.chapterId);
  });
  changed();
}
export async function failPage(pageId, message) {
  await tx('pages', 'readwrite', async (s) => {
    const p = await s.pages.get(pageId);
    if (p) await s.pages.put({ ...p, status: 'error', error: message });
  });
  changed();
}
export async function saveLines(pageId, rev, lines) {
  await tx(ALL, 'readwrite', async (s) => {
    const p = await s.pages.get(pageId);
    if (!p || p.rev !== rev) return; // 認識中にページが編集された
    await s.pages.put({ ...p, lines, ocr: lines ? 'done' : 'failed' });
    if (lines?.length) await touch(s, p.chapterId);
  });
  changed('ocr');
}
export async function replaceRender(pageId, { blob, thumb, ...info }) {
  await tx(ALL, 'readwrite', async (s) => {
    const p = await s.pages.get(pageId);
    if (!p) return;
    await s.blobs.put(blob, `o:${pageId}`);
    await s.blobs.put(thumb, `t:${pageId}`);
    await s.pages.put({ ...p, ...info, status: 'ready', ocr: 'none', lines: null, rev: Date.now() });
    await touch(s, p.chapterId);
  });
  changed();
}
/** 1枚の写真を「見開き」または「1ページ」として加工し直す */
export async function reprocessSource(pageId, spread) {
  await tx(ALL, 'readwrite', async (s) => {
    const p = await s.pages.get(pageId);
    if (!p?.srcId) return;
    const sib = (await s.pages.by('src', p.srcId)).filter((x) => x.chapterId === p.chapterId).sort(byOrder);
    for (const x of sib) { await s.blobs.del(`o:${x.id}`); await s.blobs.del(`t:${x.id}`); if (x.id !== sib[0].id) await s.pages.del(x.id); }
    const f = sib[0];
    await s.pages.put({ id: f.id, chapterId: f.chapterId, order: f.order, srcId: f.srcId, spread, status: 'new', addedAt: f.addedAt });
    await touch(s, p.chapterId);
  });
  changed();
}
export const retryPage = async (id) => { await tx('pages', 'readwrite', async (s) => { const p = await s.pages.get(id); if (p) await s.pages.put({ ...p, status: 'new' }); }); changed(); };

async function dropPages(s, pages) {
  const gone = new Set(pages.map((p) => p.id)), src = new Set(pages.map((p) => p.srcId).filter(Boolean));
  for (const p of pages) { await s.pages.del(p.id); await s.blobs.del(`o:${p.id}`); await s.blobs.del(`t:${p.id}`); }
  for (const id of src) if (!(await s.pages.by('src', id)).some((p) => !gone.has(p.id))) await s.blobs.del(`s:${id}`);
}
/** 消したページは「元に戻す」ために返す */
export async function deletePages(chapterId, ids) {
  const saved = await tx(ALL, 'readwrite', async (s) => {
    const list = (await s.pages.by('chapter', chapterId)).filter((p) => ids.includes(p.id));
    const keep = [];
    for (const p of list) keep.push({ page: p, o: await s.blobs.get(`o:${p.id}`), t: await s.blobs.get(`t:${p.id}`), src: p.srcId ? await s.blobs.get(`s:${p.srcId}`) : null });
    await dropPages(s, list);
    await touch(s, chapterId);
    return keep;
  });
  changed();
  return saved;
}
export async function restorePages(saved) {
  await tx(ALL, 'readwrite', async (s) => {
    for (const { page, o, t, src } of saved) {
      await s.pages.put(page);
      if (o) await s.blobs.put(o, `o:${page.id}`);
      if (t) await s.blobs.put(t, `t:${page.id}`);
      if (src) await s.blobs.put(src, `s:${page.srcId}`);
    }
    for (const c of new Set(saved.map((x) => x.page.chapterId))) await touch(s, c);
  });
  changed();
}
/** 選んだページを、別のページの前（beforeId、null なら最後）へ動かす。別の章へも動かせる */
export async function movePages(ids, toChapterId, beforeId = null) {
  await tx(ALL, 'readwrite', async (s) => {
    const moving = [];
    for (const id of ids) { const p = await s.pages.get(id); if (p) moving.push(p); }
    const from = new Set(moving.map((p) => p.chapterId));
    moving.sort(byOrder);
    const rest = (await s.pages.by('chapter', toChapterId)).filter((p) => !ids.includes(p.id)).sort(byOrder);
    const at = beforeId ? rest.findIndex((p) => p.id === beforeId) : rest.length;
    rest.splice(at < 0 ? rest.length : at, 0, ...moving);
    for (const [i, p] of rest.entries()) await s.pages.put({ ...p, chapterId: toChapterId, order: i + 1 });
    for (const c of new Set([...from, toChapterId])) await touch(s, c);
  });
  changed();
}
/** このページから後ろを、新しい章に分ける */
export async function splitChapter(chapterId, pageId, title) {
  const n = await tx(ALL, 'readwrite', async (s) => {
    const c = await s.chapters.get(chapterId);
    const pages = (await s.pages.by('chapter', chapterId)).sort(byOrder);
    const i = pages.findIndex((p) => p.id === pageId);
    if (i <= 0) throw new Error('最初のページからは分けられません');
    for (const x of await s.chapters.by('book', c.bookId)) if (x.order > c.order) await s.chapters.put({ ...x, order: x.order + 1, metaDirty: true });
    const nc = newChapter(c.bookId, title, c.order + 1, { startNo: c.startNo > 0 ? c.startNo + i : 0 });
    await s.chapters.put(nc);
    for (const [k, p] of pages.slice(i).entries()) await s.pages.put({ ...p, chapterId: nc.id, order: k + 1 });
    await touch(s, chapterId);
    await touch(s, nc.id);
    return nc;
  });
  changed();
  return n;
}

/** 章をこの端末から消す。keepRemote=true なら、ドライブにある章として一覧に残す */
export async function deleteChapter(id, keepRemote) {
  await tx(ALL, 'readwrite', async (s) => {
    const c = await s.chapters.get(id);
    if (!c) return;
    await dropPages(s, await s.pages.by('chapter', id));
    if (keepRemote && c.drive) await s.chapters.put({ ...c, dirty: false, remoteOnly: true });
    else await s.chapters.del(id);
  });
  changed();
}
export async function deleteBook(id) {
  await tx(ALL, 'readwrite', async (s) => {
    for (const c of await s.chapters.by('book', id)) { await dropPages(s, await s.pages.by('chapter', c.id)); await s.chapters.del(c.id); }
    await s.books.del(id);
  });
  changed();
}

/** PDFから読み戻したページで、章の中身を置き換える */
export async function fillChapter(chapterId, pages, thumbs, patch = {}) {
  await tx(ALL, 'readwrite', async (s) => {
    const c = await s.chapters.get(chapterId);
    await dropPages(s, await s.pages.by('chapter', chapterId));
    for (const [i, p] of pages.entries()) {
      const id = uid();
      await s.blobs.put(p.blob, `o:${id}`);
      await s.blobs.put(thumbs[i], `t:${id}`);
      await s.pages.put({ id, chapterId, order: i + 1, srcId: null, status: 'ready', w: p.w, h: p.h, color: p.color, lines: p.lines, ocr: p.lines ? 'done' : 'skip', rev: Date.now() + i, addedAt: Date.now() });
    }
    await s.chapters.put({ ...c, pageCount: pages.length, remoteOnly: false, dirty: false, remoteNewer: false, conflict: false, ...patch });
  });
  changed();
}

/** 加工前の写真を消して空きを作る（きれいにした後のページは残る） */
export async function dropSources(filter) {
  let n = 0;
  await tx(ALL, 'readwrite', async (s) => {
    for (const p of await s.pages.all()) {
      if (!p.srcId || p.status !== 'ready' || !filter(p)) continue;
      const sib = await s.pages.by('src', p.srcId);
      if (sib.some((x) => x.status !== 'ready' || !filter(x))) continue;
      await s.blobs.del(`s:${p.srcId}`);
      for (const x of sib) await s.pages.put({ ...x, srcId: null });
      n++;
    }
  });
  changed();
  return n;
}
