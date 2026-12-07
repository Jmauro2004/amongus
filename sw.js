// Service worker: instalación como app + notificaciones push en segundo plano
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', () => {}); // todo va a la red (el juego necesita estar online)

self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data.json(); } catch (err) { d = { title: 'Impostor en la casa', body: e.data && e.data.text() }; }
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (list.some((c) => c.visibilityState === 'visible')) return; // la app ya está en pantalla y muestra su alerta
    await self.registration.showNotification(d.title || 'Impostor en la casa', {
      body: d.body || '', tag: d.tag || 'juego', renotify: true,
      requireInteraction: !!d.urgent, vibrate: [600, 200, 600, 200, 1000],
      icon: '/icon-192.png', badge: '/icon-192.png',
    });
  })());
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const list = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const c of list) { if ('focus' in c) return c.focus(); }
    return self.clients.openWindow('/');
  })());
});
