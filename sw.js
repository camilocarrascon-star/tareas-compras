// Subir este número cada vez que se publique una versión nueva (se ve en Más > Configuración).
const VERSION = 5;
const CACHE = 'compras-v' + VERSION;
const ASSETS = ['./', 'index.html', 'styles.css', 'schema.js', 'app.js', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-180.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(ASSETS.map(a => new Request(a, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// Con internet: pide siempre la versión más nueva al servidor (sin usar la copia del navegador).
// Sin internet o con señal muy lenta (4 segundos): usa la copia guardada, así la app sigue funcionando.
// Las llamadas a Google Apps Script (otro origen) no pasan por aquí.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  const red = Promise.race([
    fetch(req, { cache: 'no-cache' }),
    new Promise((_, rej) => setTimeout(() => rej(new Error('lento')), 4000))
  ]).then(res => {
    if (res && res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
    return res;
  });
  e.respondWith(
    red.catch(() => caches.match(req, { ignoreSearch: true })
      .then(hit => hit || (req.mode === 'navigate' ? caches.match('index.html') : Response.error())))
  );
});
