// Gymealth hors ligne : l'appli (une seule page) est gardée pour s'ouvrir sans réseau.
// La page : d'abord le réseau (pour avoir la dernière version), sinon la copie gardée.
// version.txt passe toujours par le réseau ; les autres sites (Supabase) ne sont pas touchés.
const CACHE = 'gymealth-v1';
const BASE = new URL('./', self.location).pathname;
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll([BASE, BASE + 'manifest.webmanifest', BASE + 'icon-192.png', BASE + 'icon-180.png']).catch(() => {}))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((L) => Promise.all(L.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== self.location.origin || u.pathname.endsWith('version.txt') || u.pathname.endsWith('transfert.dat')) return;
  const page = r.mode === 'navigate' || u.pathname === BASE || u.pathname.endsWith('index.html');
  if (page) {
    e.respondWith((async () => {
      try {
        const net = await Promise.race([fetch(r, { cache: 'no-store' }), new Promise((_, ko) => setTimeout(() => ko(new Error('lent')), 6000))]);
        if (net.ok) { const c = await caches.open(CACHE); c.put(BASE, net.clone()); }
        return net;
      } catch { return (await caches.match(BASE)) || (await caches.match(r, { ignoreSearch: true })) || Response.error(); }
    })());
    return;
  }
  e.respondWith(caches.match(r, { ignoreSearch: true }).then((m) => m || fetch(r).then((net) => { if (net.ok) caches.open(CACHE).then((c) => c.put(r, net.clone())); return net; })));
});

// Notifications envoyées par le serveur (fonction gymealth-push).
self.addEventListener('push', (e) => {
  let d = {}; try { d = e.data ? e.data.json() : {}; } catch { d = { titre: 'Gymealth', texte: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titre || 'Gymealth', { body: d.texte || '', icon: BASE + 'icon-192.png', badge: BASE + 'icon-192.png', data: { url: d.url ? (d.url.startsWith('#') ? BASE + d.url : d.url) : BASE }, tag: d.tag || undefined }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close(); const url = (e.notification.data && e.notification.data.url) || BASE;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((L) => { for (const c of L) if ('focus' in c) return c.focus().then((w) => (url.includes('#') && w && 'navigate' in w ? w.navigate(url).catch(() => w) : w)); return self.clients.openWindow(url); }));
});
