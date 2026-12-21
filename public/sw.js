self.addEventListener('push', (ev) => {
  let data = {};
  try { data = ev.data ? ev.data.json() : {}; } catch { data = {}; }
  const titulo = data.title || 'Vagnora ERP';
  ev.waitUntil(self.registration.showNotification(titulo, {
    body: data.body || 'Tenés una notificación nueva.',
    icon: '/favicon.svg',
    tag: data.tag || 'vagnora-notificacion',
    data: { url: data.url || '/' },
  }));
});

self.addEventListener('notificationclick', (ev) => {
  ev.notification.close();
  const destino = (ev.notification.data && ev.notification.data.url) || '/';
  ev.waitUntil((async () => {
    const clientes = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const cliente of clientes) {
      if ('focus' in cliente) {
        await cliente.focus();
        if ('navigate' in cliente) await cliente.navigate(destino);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(destino);
  })());
});
