// Service worker: o app abre sem internet e mostra os últimos horários baixados.
const VERSION = 'v2';
const SHELL = `shell-${VERSION}`;
const DATA = 'data-v1';
const TILES = 'tiles-v1';
const ASSETS = ['./', 'index.html', 'styles.css', 'app.js', 'planner.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css', 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => ![SHELL, DATA, TILES].includes(k)).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET') return;
  // Dados: rede primeiro (horários sempre atuais), cópia salva se estiver sem internet
  if (url.origin === location.origin && url.pathname.includes('/data/')) {
    e.respondWith(
      fetch(e.request)
        .then((r) => {
          if (r.ok) { const copy = r.clone(); caches.open(DATA).then((c) => c.put(e.request, copy)); }
          return r;
        })
        .catch(() => caches.match(e.request)),
    );
    return;
  }
  // Mapas: cache com limite simples
  if (url.hostname.endsWith('tile.openstreetmap.org')) {
    e.respondWith(
      caches.open(TILES).then(async (c) => {
        const hit = await c.match(e.request);
        if (hit) return hit;
        const r = await fetch(e.request);
        if (r.ok) {
          c.put(e.request, r.clone());
          c.keys().then((k) => { if (k.length > 600) k.slice(0, 100).forEach((x) => c.delete(x)); });
        }
        return r;
      }),
    );
    return;
  }
  // App: cache primeiro, atualiza em segundo plano
  if (url.origin === location.origin || url.hostname === 'unpkg.com') {
    e.respondWith(
      caches.match(e.request).then((hit) => {
        const net = fetch(e.request).then((r) => {
          if (r.ok) caches.open(SHELL).then((c) => c.put(e.request, r.clone()));
          return r;
        }).catch(() => hit);
        return hit || net;
      }),
    );
  }
});
