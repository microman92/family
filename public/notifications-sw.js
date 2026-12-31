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
