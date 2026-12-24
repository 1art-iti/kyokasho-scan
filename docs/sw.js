// 圏外でも開けるように、アプリの部品を端末に置いておく係。本や写真のデータはここでは扱わない。
const VERSION = '1.0.0-6';
const SHELL = `shell-${VERSION}`, OCR = 'ocr-tesseract-7.0.0';
const FILES = ['./', 'guide.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon-192.png', 'icons/apple-touch-icon.png',
  ...['main', 'config', 'db', 'store', 'ui', 'log', 'screens', 'camera', 'editor', 'reader', 'aisheet', 'ai', 'pdf', 'glyphless', 'ocr', 'pipeline', 'imaging', 'image-worker', 'detect', 'material', 'enhance', 'hand', 'steady', 'geometry', 'drive', 'sync'].map((n) => `js/${n}.js`)];

self.addEventListener('install', (e) => e.waitUntil(caches.open(SHELL).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' }))))));
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== SHELL && k !== OCR) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', (e) => { if (e.data === 'activate') self.skipWaiting(); });
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  // 文字認識の部品なども含めて、Google ドライブ以外の外部へは一切つながせない
  if (u.origin !== location.origin && !['https://www.googleapis.com', 'https://oauth2.googleapis.com'].includes(u.origin) && u.protocol.startsWith('http')) return e.respondWith(Response.error());
  if (e.request.method !== 'GET' || u.origin !== location.origin || !u.href.startsWith(self.registration.scope)) return; // Googleとの通信には手を出さない
  const vendor = u.pathname.includes('/vendor/');
  e.respondWith((async () => {
    const cache = await caches.open(vendor ? OCR : SHELL);
    const hit = await cache.match(e.request.mode === 'navigate' && !u.pathname.endsWith('.html') ? './' : e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request);
    if (vendor && r.ok) await cache.put(e.request, r.clone());
    return r;
  })());
});
