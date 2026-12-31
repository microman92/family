// No record titles, amounts, user identifiers or cached authenticated responses.
self.addEventListener('push', (event) => {
  const message = event.data?.json() ?? {};
  event.waitUntil(
    self.registration.showNotification('Family Space', {
      body: 'У вас новое уведомление. Откройте приложение для просмотра.',
      tag: message.id,
      icon: '/icon.svg',
      data: { personal: message.personal === true },
    }),
  );
});
self.addEventListener('notificationclick', (event) => {
  const scope = event.notification.data?.personal ? 'private' : 'family';
  event.notification.close();
  event.waitUntil(self.clients.openWindow('/notifications?scope=' + scope));
});

const cacheName = 'family-static-v1';
const assets = [
  '/family-180.png',
  '/family-192.png',
  '/family-512.png',
  '/family-maskable.png',
  '/offline.html',
  '/manifest.webmanifest',
];
self.addEventListener('install', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(cacheName);
      await cache.addAll(
        assets.map((path) => new Request(path, { credentials: 'omit', cache: 'reload' })),
      );
      await self.skipWaiting();
    })(),
  ),
);
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((k) => k.startsWith('family-static-') && k !== cacheName)
          .map((k) => caches.delete(k)),
      );
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || request.method !== 'GET') return;
  if (!url.search && assets.includes(url.pathname)) {
    event.respondWith(
      caches
        .open(cacheName)
        .then(async (cache) => (await cache.match(url.pathname)) || fetch(request)),
    );
  } else if (request.mode === 'navigate' && !url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(
        async () =>
          (await (await caches.open(cacheName)).match('/offline.html')) || Response.error(),
      ),
    );
  }
});
