// 入口：画面の切り替えと、起動時の準備
import { h, toast, add, explain } from './ui.js';
import { bus, changed } from './store.js';
import * as drive from './drive.js';
import { syncNow, unsavedCount } from './sync.js';
import { kick } from './pipeline.js';
import { note } from './log.js';
import { library, bookScreen, chapterScreen, searchScreen, settingsScreen, go } from './screens.js';
import { cameraScreen } from './camera.js';
import { editorScreen } from './editor.js';
import { readerScreen } from './reader.js';

const app = document.getElementById('app');
const ID = /^[0-9a-f-]{36}$/;
const routes = {
  '': library, b: bookScreen, c: chapterScreen, cam: cameraScreen, e: editorScreen, r: readerScreen, search: searchScreen, settings: settingsScreen,
};
let leave = null, turn = 0;
const scrolls = new Map();
let current = '';

async function route() {
  const hash = location.hash || '#/';
  const [name, id, extra] = hash.slice(2).split('/');
  if (current) scrolls.set(current, scrollY);
  current = hash;
  const me = ++turn;
  document.querySelectorAll('dialog[open]').forEach((d) => d.close());
  leave?.(); leave = null;
  const screen = routes[name || ''];
  if (!screen || (['b', 'c', 'cam', 'e', 'r'].includes(name) && !ID.test(id || ''))) return go('#/');
  const root = h('div', { class: 'screen' });
  app.replaceChildren(root);
  try {
    const off = await screen(root, id, extra);
    if (me !== turn) { off?.(); return; }
    leave = off || null;
    if (name !== 'r') scrollTo(0, scrolls.get(hash) || 0);
  } catch (e) {
    note('screen', e);
    add(root, h('div', { class: 'empty' }, h('p', null, explain(e)), h('a', { class: 'btn', href: '#/' }, '本棚に戻る')));
  }
}

addEventListener('error', (e) => note('error', e.error || e.message));
addEventListener('unhandledrejection', (e) => { note('promise', e.reason); if (e.reason?.name === 'QuotaExceededError') toast(explain(e.reason), { kind: 'bad' }); });
bus.addEventListener('full', () => toast('端末の空き容量が足りません。設定の「空きを作る」を試してください', { kind: 'bad', action: '設定へ', onaction: () => go('#/settings') }));

async function boot() {
  if (window.top !== window.self) return; // ほかのサイトの中に埋め込まれたときは動かさない
  const back = drive.finishLogin();
  addEventListener('hashchange', route);
  await route();
  navigator.storage?.persist?.().catch(() => {});
  if (back && !back.ok) toast(back.message, { kind: 'bad', ms: 9000 });
  if (back?.ok) { toast('Google ドライブに接続しました', { kind: 'good' }); }
  if (drive.hasToken() && navigator.onLine) syncNow().then(async () => { if (back?.action === 'sync' && !(await unsavedCount())) toast('ドライブとそろいました', { kind: 'good' }); }).catch((e) => { if (back?.ok) toast(explain(e), { kind: 'bad' }); });
  kick();
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { kick(); changed('sync'); } });
  // Googleの画面が別の窓で開いた場合でも、接続できたらこちらの画面に反映する
  addEventListener('storage', (e) => { if (e.key === 'kyokasho.token') { changed('sync'); if (e.newValue && drive.hasToken()) syncNow().catch(() => {}); } });
  addEventListener('online', () => { if (drive.hasToken()) syncNow().catch(() => {}); });
  // オフラインでも開けるようにする
  if ('serviceWorker' in navigator && (location.hostname !== 'localhost' || localStorage.getItem('sw'))) {
    const reg = await navigator.serviceWorker.register('sw.js').catch((e) => note('sw', e));
    reg?.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) toast('新しい版があります', { action: '更新する', onaction: () => { navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true }); w.postMessage('activate'); } }); });
    });
  }
}
boot();
