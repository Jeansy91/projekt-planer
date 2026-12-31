// Appended to the generated sw.js by vite.config.js
self.addEventListener('push', (event) => {
  let payload = null;
  try {
    payload = event.data?.json();
  } catch {
    // Every push has to show a notification, also an unreadable one
  }
  const text = (value, fallback) => (typeof value === 'string' && value ? value : fallback);
  event.waitUntil(self.registration.showNotification(text(payload?.title, 'Projekt-Planer'), {
    body: text(payload?.body, ''),
    icon: '/favicon.png',
    // A new reminder replaces the previous one
    tag: 'projekt-planer-reminders',
    renotify: true,
    data: { url: text(payload?.url, '/') },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const home = new URL('/', self.location.origin);
  let target = home;
  try {
    target = new URL(event.notification.data?.url ?? '/', self.location.origin);
  } catch {
    // Not a URL
  }
  const { href } = target.origin === self.location.origin ? target : home;
  // Other windows are not navigated away, they may hold unsaved changes
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      const open = windows.find((client) => client.url === href);
      return open ? open.focus() : self.clients.openWindow(href);
    })
  );
});
