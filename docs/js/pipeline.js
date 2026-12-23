// 裏で進む仕事の列：写真の加工 → 文字認識。アプリを閉じても、次に開いたとき続きから再開する。
import { tx } from './db.js';
import { getSettings, QUALITY, getBlob, getChapter, getBook, finishPage, failPage, saveLines, changed, bus } from './store.js';
import { batch } from './imaging.js';
import { recognize } from './ocr.js';
import { note } from './log.js';

export const work = { photos: 0, ocr: 0, paused: false, busy: false };
let running = false, again = false;

const nextNew = () => tx('pages', 'readonly', async (s) => (await s.pages.by('status', 'new')).sort((a, b) => a.addedAt - b.addedAt || a.order - b.order));
const nextOcr = () => tx('pages', 'readonly', async (s) => s.pages.by('ocr', 'none'));

export async function kick() {
  if (running) { again = true; return; }
  running = true;
  try {
    do {
      again = false;
      await photos();
      await ocr();
    } while (again);
  } catch (e) { note('pipeline', e); } finally {
    running = false;
    work.busy = false;
    changed('work');
  }
}

async function photos() {
  for (;;) {
    const list = await nextNew();
    if (work.photos !== list.length) { work.photos = list.length; changed('work'); }
    const p = list[0];
    if (!p) return;
    work.busy = true;
    try {
      const set = QUALITY[(await getSettings()).quality] || QUALITY.standard;
      const blob = await getBlob(`s:${p.srcId}`);
      if (!blob) throw new Error('元の写真が見つかりません');
      const book = await getBook((await getChapter(p.chapterId))?.bookId);
      const pages = await batch.call('process', { blob, spread: p.spread, ...set });
      await finishPage(p.id, pages, book?.binding);
    } catch (e) {
      note('process', e);
      if (e.name === 'QuotaExceededError') { bus.dispatchEvent(new CustomEvent('full')); return; }
      await failPage(p.id, e.message);
    }
  }
}

async function ocr() {
  if (!(await getSettings()).autoOcr) { work.ocr = 0; return; }
  for (;;) {
    if (again) return; // 新しい写真を優先
    if (work.paused) return;
    const list = await nextOcr();
    if (work.ocr !== list.length) { work.ocr = list.length; changed('work'); }
    const p = list[0];
    if (!p) return;
    work.busy = true;
    try {
      const blob = await getBlob(`o:${p.id}`);
      await saveLines(p.id, p.rev, await recognize(blob, p.w, p.h));
    } catch (e) {
      note('ocr', e);
      await saveLines(p.id, p.rev, null);
    }
  }
}
export function pause(on) { work.paused = on; if (!on) kick(); }
