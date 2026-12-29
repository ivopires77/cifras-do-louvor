// Service worker: deixa o app funcionando offline (ex.: igreja sem internet).
const CACHE = 'cifras-v42';
const ASSETS = ['./', './index.html', './styles.css', './app.js', './cloud.js', './faceid.js', './config.js', './verses.js', './icon.svg', './apple-touch-icon.png', './manifest.webmanifest'];
const CDN = 'https://cdn.jsdelivr.net/';

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(ASSETS.map(u => new Request(u, { cache: 'reload' })))));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const old = (await caches.keys()).filter(k => k !== CACHE);
    await Promise.all(old.map(k => caches.delete(k)));
    await self.clients.claim();
    // até a v11 a página não sabia se recarregar sozinha: recarrega por ela
    if (old.some(k => Number(k.replace('cifras-v', '')) < 12)) {
      for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {}); // sem await: a página espera esta ativação
    }
  })());
});

// mostra a versão em cache na hora e atualiza em segundo plano
self.addEventListener('fetch', e => {
  // só arquivos do app e a biblioteca do Supabase no CDN; nunca as chamadas ao banco
  if (e.request.method !== 'GET') return;
  if (!e.request.url.startsWith(self.location.origin) && !e.request.url.startsWith(CDN)) return;
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(e.request, { ignoreSearch: true });
    const own = e.request.url.startsWith(self.location.origin);
    const network = (own ? fetch(e.request.url, { cache: 'no-cache' }) : fetch(e.request)).then(res => {
      if (res.ok) cache.put(e.request, res.clone());
      return res;
    }).catch(() => cached);
    return cached || network;
  }));
});

// avisos no celular (ex.: "você ministra domingo")
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (err) { d = { body: e.data && e.data.text() }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Cifras do Louvor', {
    body: d.body || '', icon: 'icon.svg', badge: 'icon.svg', data: { url: d.url || './#/' }, tag: d.tag,
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './#/', self.registration.scope).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const w = wins[0];
    if (w) { await w.focus(); return w.navigate(url).catch(() => {}); }
    return self.clients.openWindow(url);
  })());
});
