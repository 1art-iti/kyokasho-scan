// テスト用：アプリ本体の撮影画面に模擬カメラの映像を流し、「どのページを・いつ・何回撮ったか」を記録する
import * as S from '../docs/js/store.js';
import { fakeCamera } from './fakecam.js';
export { S };
export const T = { shots: [], msgs: [], cam: null, book: null, chapter: null };
export async function start(nos, opt = {}, set = {}) {
  clearInterval(T.watch); clearTimeout(T.cam?.timer);
  location.hash = '#/';
  await new Promise((r) => setTimeout(r, 400));
  await S.setSettings({ autoShutter: true, autoOcr: false, sound: false, spread: opt.spread !== false, ...set });
  for (const b of await S.listBooks()) if (b.title === '試験') await S.deleteBook(b.id);
  T.book = (await S.addBook({ title: '試験' })).id; T.chapter = (await S.addChapter(T.book, '章')).id;
  T.shots = []; T.msgs = [];
  T.cam = await fakeCamera(nos, opt);
  let n = 0;
  location.hash = `#/cam/${T.chapter}`;
  const at = () => +((performance.now() - T.cam.t0) / 1000).toFixed(1);
  T.watch = setInterval(async () => {
    const m = document.querySelector('.cam-msg')?.textContent;
    if (m && T.msgs.at(-1)?.[1] !== m) T.msgs.push([at(), m]);
    const k = new Set((await S.listPages(T.chapter)).map((p) => p.srcId)).size;
    if (k > n) { n = k; T.shots.push(`${T.cam.index + 1}番目の本を${at()}秒`); }
  }, 100);
}
export const until = (sec) => new Promise((r) => setTimeout(r, Math.max(0, sec * 1000 - (performance.now() - T.cam.t0))));
export const report = () => ({ 撮影: T.shots, 表示: T.msgs.map((m) => m.join(' ')), 毎秒: Math.round(T.cam.frames / ((performance.now() - T.cam.t0) / 1000)) });
