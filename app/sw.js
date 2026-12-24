/* XSatsu Студия · service worker: Студия открывается без сети после первого визита.
 * Страница — «сначала сеть» (свежая версия, без сети — из кэша); скрипты, стили, шрифты, картинки шаблонов —
 * «из кэша, обновляя в фоне». API (/api/), вход через TSOY ID (/sso/) и манифест портала не кэшируются никогда. Новая версия — новое имя кэша. */
const CACHE = 'xsatsu-4.13.0';
// Сборка (tools/build.cjs) вписывает сюда свои файлы: имя с отпечатком содержимого, поэтому из кэша они отдаются без сверки.
// CORE нужен сразу, LAZY (PDF, шрифты, админка) докачивается в фоне: без него новая версия тоже встаёт.
const CORE = [], LAZY = [];
const SHELL = ['./', 'index.html', 'img/favicon-32.png', 'img/logo-160.webp', 'manifest.webmanifest'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll([...SHELL, ...CORE]).then(() => { Promise.all(LAZY.map(u => c.add(u).catch(() => {}))); })).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('xsatsu-') && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/') || url.pathname.includes('/sso/') || url.pathname.includes('/.well-known/')) return;
  if (req.mode === 'navigate') {
    // cache: 'no-cache' — страницу всегда сверяем с сервером, даже если хостинг разрешил браузеру её кэшировать.
    e.respondWith(fetch(new Request(req, {cache: 'no-cache'})).then(res => { const copy = res.clone(); caches.open(CACHE).then(c => c.put('index.html', copy)); return res; })
      .catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(req);
    if (hit && url.pathname.includes('/build/')) return hit;
    const net = fetch(req).then(res => { if (res.ok) c.put(req, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
