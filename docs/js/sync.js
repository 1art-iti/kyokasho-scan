// 本棚と Google ドライブをそろえる。
//   ・章ごとに1つのPDF：「教科書スキャン／本の名前／01_章の名前.pdf」
//   ・端末の中身が変わったら上書き保存（ドライブ側に以前の版が残る）
//   ・勝手に消さない。両方で変更されたときは、必ず利用者に選んでもらう
import { tx, kvGet, kvSet } from './db.js';
import * as drive from './drive.js';
import { bus, changed, listBooks, listChapters, listPages, getBlob, getBook, getChapter, getSettings, newChapter, fillChapter } from './store.js';
import { buildPdf, readOwnPdf } from './pdf.js';
import { batch } from './imaging.js';
import { work } from './pipeline.js';
import { note } from './log.js';

export const sync = { state: 'idle', text: '', progress: 0, chapterId: null, at: 0 };
const ROOT = '教科書スキャン';
const clean = (s) => s.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim().slice(0, 80) || '無題';
export const fileName = (c, n) => `${String(n).padStart(2, '0')}_${clean(c.title)}.pdf`;
const set = (patch) => { Object.assign(sync, patch); changed('sync'); };

export const needsSave = (c) => c.dirty && c.pageCount > 0 && !c.conflict;
export async function unsavedCount() { return (await listChapters()).filter(needsSave).length; }

export async function chapterPdf(chapter, book, { withMeta = true } = {}) {
  const pages = (await listPages(chapter.id)).filter((p) => p.status === 'ready');
  const list = [];
  for (const [i, p] of pages.entries()) list.push({ blob: await getBlob(`o:${p.id}`), lines: p.lines, meta: { no: chapter.startNo > 0 ? chapter.startNo + i : 0, color: p.color } });
  return buildPdf({
    title: `${book.title} ${chapter.title}`, startNo: chapter.startNo, pages: list,
    outline: [{ title: chapter.title, index: 0 }],
    meta: withMeta ? { bookId: book.id, bookTitle: book.title, chapterId: chapter.id, chapterTitle: chapter.title, startNo: chapter.startNo } : null,
  });
}

let running = null, timer = 0;
/** 変更があったら少し待って自動保存する */
export async function autoSave() {
  clearTimeout(timer);
  const s = await getSettings();
  if (!s.autoSave || !(await drive.clientId()) || !drive.hasToken() || !navigator.onLine) return;
  timer = setTimeout(async () => {
    if (work.photos || work.ocr || work.paused) return autoSave(); // 加工と文字認識が終わってから、まとめて1回で送る
    const list = await listChapters();
    if (list.some((c) => needsSave(c) || (c.metaDirty && c.drive))) syncNow().catch(() => {});
  }, 7000);
}
bus.addEventListener('change', (e) => { if (e.detail.has('data') || e.detail.has('ocr')) autoSave(); });

export function syncNow(only = null) {
  running ??= (async () => {
    try {
      set({ state: 'running', text: 'ドライブを確認しています', progress: 0 });
      await run(only);
      set({ state: 'idle', text: '', chapterId: null, at: Date.now() });
      await kvSet('syncedAt', sync.at);
    } catch (e) {
      note('sync', e);
      set({ state: e.name === 'NeedLogin' ? 'login' : e.name === 'Offline' ? 'offline' : 'error', text: e.message, chapterId: null });
      throw e;
    } finally { running = null; }
  })();
  return running;
}

const saveBook = (id, patch) => tx('books', 'readwrite', async (s) => { const b = await s.books.get(id); if (b) await s.books.put({ ...b, ...patch }); });
const saveChapter = (id, patch) => tx('chapters', 'readwrite', async (s) => { const c = await s.chapters.get(id); if (c) await s.chapters.put({ ...c, ...patch }); });
// ファイル名に使えない記号は置き換えて保存しているので、それだけの違いなら端末側の題名を残す
const keepTitle = (mine, info) => (clean(mine.title) === info.title ? { ...info, title: mine.title } : info);
const seen = (f) => ({ fileId: f.id, sha256: f.sha256Checksum || '', size: Number(f.size) || 0, at: f.modifiedTime });

async function run(only) {
  const files = await drive.listFiles();
  const kind = (k) => files.filter((f) => f.appProperties?.k === k);
  const newest = (list) => list.sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1))[0];

  // 1. ドライブにある本・章を、この端末の一覧に取り込む（中身は開くときに取り寄せる）
  const books = new Map((await listBooks()).map((b) => [b.id, b]));
  const folderOf = new Map();
  for (const f of kind('book')) {
    const id = f.appProperties.id;
    if (!id) continue;
    folderOf.set(id, folderOf.has(id) ? newest([f, folderOf.get(id)]) : f);
  }
  for (const [id, f] of folderOf) {
    const b = books.get(id), p = f.appProperties;
    const info = { title: String(f.name).slice(0, 100), color: Math.abs(Number(p.color) || 0) % 8, binding: p.bind === 'rtl' ? 'rtl' : 'ltr' };
    if (!b) await tx('books', 'readwrite', (s) => s.books.put({ id, ...info, createdAt: Date.now(), touchedAt: Date.parse(f.modifiedTime) || Date.now(), driveFolderId: f.id, metaDirty: false }));
    else if (!b.metaDirty) await saveBook(id, { ...keepTitle(b, info), driveFolderId: f.id });
    else await saveBook(id, { driveFolderId: f.id });
  }
  const remote = new Map();
  for (const f of kind('chapter')) {
    const id = f.appProperties.id;
    if (id) remote.set(id, remote.has(id) ? newest([f, remote.get(id)]) : f);
  }
  const locals = new Map((await listChapters()).map((c) => [c.id, c]));
  for (const [id, f] of remote) {
    const p = f.appProperties, c = locals.get(id);
    const info = { title: String(f.name).replace(/^\d+_/, '').replace(/\.pdf$/i, '').slice(0, 100), order: Number(p.ord) || 1, startNo: Number(p.st) || 0, pageCount: Number(p.n) || 0 };
    if (!c) {
      if (folderOf.has(p.book) || books.has(p.book)) await tx('chapters', 'readwrite', (s) => s.chapters.put({ ...newChapter(p.book, info.title, info.order, info), id, remoteOnly: true, drive: seen(f) }));
    } else if (c.remoteOnly) {
      await saveChapter(id, { ...(c.metaDirty ? {} : keepTitle(c, info)), drive: seen(f) });
    } else if (!c.drive) {
      // この端末にもドライブにもあるのに記録がない（保存直後に閉じた場合など）
      await saveChapter(id, c.dirty ? { conflict: true, driveNew: seen(f) } : { drive: seen(f) });
    } else if ((f.sha256Checksum || '') !== c.drive.sha256) {
      await saveChapter(id, c.dirty ? { conflict: true, driveNew: seen(f) } : { remoteNewer: true, driveNew: seen(f) });
    } else if (!c.dirty && !c.metaDirty) {
      await saveChapter(id, { title: keepTitle(c, info).title, order: info.order, missing: false, remoteNewer: false, conflict: false });
    }
  }
  // 2. ドライブ側で消された章（本当に無いかを1件ずつ確かめる）
  for (const c of locals.values()) {
    if (!c.drive || remote.has(c.id)) continue;
    const f = await drive.fileInfo(c.drive.fileId);
    if (f && !f.trashed) continue;
    if (c.remoteOnly) await tx('chapters', 'readwrite', (s) => s.chapters.del(c.id));
    else await saveChapter(c.id, { missing: true });
  }
  changed();

  // 3. 本の名前・章の順番の変更を反映する
  for (const b of await listBooks()) {
    if (!b.metaDirty || !b.driveFolderId) continue;
    await drive.updateMeta(b.driveFolderId, clean(b.title), { color: String(b.color), bind: b.binding });
    await saveBook(b.id, { metaDirty: false });
  }
  const targets = [];
  for (const b of await listBooks()) for (const [i, c] of (await listChapters(b.id)).entries()) {
    if (only && c.id !== only) continue;
    if (needsSave(c) && !c.remoteOnly && !c.missing) targets.push([b.id, c.id, i + 1]);
    else if (c.metaDirty && c.drive && !c.missing && !c.dirty) {
      const f = await drive.updateMeta(c.drive.fileId, fileName(c, i + 1), { ord: String(c.order), st: String(c.startNo) });
      await saveChapter(c.id, { metaDirty: false, drive: { ...c.drive, at: f.modifiedTime } });
    }
  }
  // 4. 変わった章を送る
  for (const [k, [bookId, id, n]] of targets.entries()) {
    const label = targets.length > 1 ? `（${k + 1}/${targets.length}）` : '';
    set({ text: `保存しています${label}`, progress: 0, chapterId: id });
    const c = await getChapter(id);
    if (!c) continue;
    const pages = await listPages(id);
    if (pages.some((p) => p.status === 'new')) continue; // 加工の途中。終わったら自動でまた呼ばれる
    if (!pages.some((p) => p.status === 'ready')) continue;
    const folder = await bookFolder(await getBook(bookId), kind('root'));
    const blob = await chapterPdf(c, await getBook(bookId));
    const f = await drive.upload({
      fileId: c.drive?.fileId, name: fileName(c, n), parent: folder, blob,
      props: { k: 'chapter', id, book: bookId, ord: String(c.order), n: String(pages.length), st: String(c.startNo) },
      onProgress: (v) => set({ progress: v }),
    });
    await tx('chapters', 'readwrite', async (s) => {
      const now = await s.chapters.get(id);
      if (now) await s.chapters.put({ ...now, drive: seen(f), dirty: now.updatedAt !== c.updatedAt, metaDirty: false, conflict: false, remoteNewer: false });
    });
    changed('saved');
  }
}

async function bookFolder(book, roots) {
  if (book.driveFolderId) {
    const f = await drive.fileInfo(book.driveFolderId);
    if (f && !f.trashed) return f.id;
  }
  let root = roots[0]?.id || await kvGet('driveRoot');
  if (root && !roots.length) { const f = await drive.fileInfo(root); if (!f || f.trashed) root = null; }
  root ||= (await drive.createFolder(ROOT, null, { k: 'root' })).id;
  await kvSet('driveRoot', root);
  const f = await drive.createFolder(clean(book.title), root, { k: 'book', id: book.id, color: String(book.color), bind: book.binding });
  await saveBook(book.id, { driveFolderId: f.id, metaDirty: false });
  return f.id;
}

/** ドライブにある章を、この端末に取り寄せる（圏外でも読めるようになる） */
export async function fetchChapter(id, onProgress) {
  const c = await getChapter(id), d = c.driveNew || c.drive;
  const file = await drive.download(d.fileId, onProgress);
  if (d.sha256 && await drive.sha256(file) !== d.sha256) {
    // 取り寄せている間に更新された可能性があるので、最新の情報で確かめ直す
    const f = await drive.fileInfo(d.fileId);
    if (!f || f.sha256Checksum !== await drive.sha256(file)) throw new Error('ファイルを正しく受け取れませんでした。もう一度試してください');
    Object.assign(d, seen(f));
  }
  await importPdf(id, file, { drive: d, driveNew: null });
}
export async function importPdf(chapterId, file, patch = {}) {
  const pdf = await readOwnPdf(file);
  if (!pdf) throw new Error('このPDFは、このアプリで作ったものではないか、ほかのソフトで変更されています');
  const thumbs = [];
  for (const p of pdf.pages) thumbs.push(await batch.call('thumb', { blob: p.blob }));
  await fillChapter(chapterId, pdf.pages, thumbs, { ...(pdf.startNo !== null ? { startNo: pdf.startNo } : {}), ...patch });
}

/** 両方で変更されていた章を、どちらにそろえるか決める */
export async function resolveConflict(id, keep) {
  const c = await getChapter(id);
  if (keep === 'drive') return fetchChapter(id);
  await saveChapter(id, { conflict: false, remoteNewer: false, dirty: true, drive: c.driveNew || c.drive, driveNew: null });
  changed();
}
export async function saveAgain(id) { await saveChapter(id, { missing: false, drive: null, dirty: true }); changed(); }
export async function trashRemote(files) { for (const id of files.filter(Boolean)) await drive.trash(id).catch((e) => { if (e.status !== 404) throw e; }); }
