// Service worker: deixa o app funcionando offline (ex.: igreja sem internet).
const CACHE = 'cifras-v11';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './cloud.js', './config.js', './verses.js', './icon.svg', './manifest.webmanifest'];
const CDN = 'https://cdn.jsdelivr.net/';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});

// mostra a versão em cache na hora e atualiza em segundo plano
self.addEventListener('fetch', e => {
  // só arquivos do app e a biblioteca do Supabase no CDN; nunca as chamadas ao banco
  if (e.request.method !== 'GET') return;
  if (!e.request.url.startsWith(self.location.origin) && !e.request.url.startsWith(CDN)) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const network = fetch(e.request).then(res => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});
