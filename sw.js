// Offline support. Online: always take the newest files (bypassing the browser's HTTP cache),
// so the page and its scripts never come from different versions. Offline: use the saved copy.
const CACHE = 'xanthine-v6';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'model.js', 'people.js', 'worker.js',
  'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];
self.addEventListener('install', e => e.waitUntil(
  caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(ks => Promise.all(ks.filter(k => k.startsWith('xanthine-') && k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    try {
      const r = await Promise.race([fetch(e.request, { cache: 'no-cache' }),
        new Promise((_, no) => setTimeout(() => no(new Error('slow')), 4000))]);
      if (r.ok) { cache.put(e.request, r.clone()); return r; }
      throw new Error('bad response');
    } catch (err) {
      const saved = await cache.match(e.request, { ignoreSearch: true });
      if (saved) return saved;
      throw err;
    }
  }));
});
