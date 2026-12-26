// Pliki aplikacji: najpierw sieć (świeża wersja), a bez zasięgu kopia z urządzenia.
const CACHE = 'mikser-v5';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'config.js', 'manifest.webmanifest',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'fonts/inter-400.woff', 'fonts/inter-600.woff', 'fonts/inter-800.woff'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE)
    .then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('mikser-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET' || new URL(r.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(r, { ignoreSearch: true })
      || (r.mode === 'navigate' ? await cache.match('./') : undefined);
    const net = fetch(r, { cache: 'no-cache' }).then(res => {
      if (res.ok) cache.put(r.url.split('?')[0], res.clone());
      return res;
    });
    if (!hit) return net;
    e.waitUntil(net.catch(() => {}));
    const slow = new Promise(ok => setTimeout(ok, 2500, hit));
    return Promise.race([net.then(res => res.ok ? res : hit).catch(() => hit), slow]);
  })());
});
