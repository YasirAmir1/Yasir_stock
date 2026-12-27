// Shared Web Push (VAPID) handlers loaded by both public/sw.js and Workbox production SW.
self.addEventListener('push', (event) => {
  let payload = {
    title: 'إشعار جديد - كالة تكريت',
    body: 'لديك إشعار جديد في التطبيق.',
    url: '/',
    tag: 'tikrit-notification',
    icon: '/logo.png',
    badge: '/favicon.png',
    timestamp: Date.now(),
  };

  if (event.data) {
    try {
      const parsed = event.data.json();
      if (parsed && typeof parsed === 'object') {
        payload = {
          title: typeof parsed.title === 'string' && parsed.title.trim() ? parsed.title.trim().slice(0, 120) : payload.title,
          body: typeof parsed.body === 'string' && parsed.body.trim() ? parsed.body.trim().slice(0, 500) : payload.body,
          url: typeof parsed.url === 'string' && parsed.url.startsWith('/') && !parsed.url.startsWith('//') ? parsed.url : '/',
          tag: typeof parsed.tag === 'string' && parsed.tag.trim() ? parsed.tag.trim().slice(0, 64) : `tikrit-${Date.now()}`,
          icon: '/logo.png',
          badge: '/favicon.png',
          timestamp: typeof parsed.timestamp === 'number' ? parsed.timestamp : Date.now(),
        };
      }
    } catch {
      try {
        const text = event.data.text();
        if (text && text.trim()) {
          payload.body = text.trim().slice(0, 500);
        }
      } catch {
        // fallback to default payload
      }
    }
  }

  const options = {
    body: payload.body,
    icon: payload.icon,
    badge: payload.badge,
    tag: payload.tag,
    renotify: true,
    vibrate: [200, 100, 200],
    dir: 'rtl',
    lang: 'ar',
    timestamp: payload.timestamp,
    data: {
      url: payload.url,
    },
  };

  event.waitUntil(self.registration.showNotification(payload.title, options));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const rawUrl = event.notification && event.notification.data && event.notification.data.url;
  const targetPath = typeof rawUrl === 'string' && rawUrl.startsWith('/') && !rawUrl.startsWith('//') ? rawUrl : '/';
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if (client.url && client.url.startsWith(self.location.origin) && 'focus' in client) {
          return client.focus().then((focused) => {
            if (focused && 'navigate' in focused && focused.url !== targetUrl && targetPath !== '/') {
              return focused.navigate(targetUrl);
            }
            return focused;
          });
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
