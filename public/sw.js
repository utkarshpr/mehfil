// Mehfil service worker: caches the app shell and static assets. API calls are never cached
// (they carry private guest and admin data), so offline use shows the shell, not stale data.
const VERSION = 'mehfil-v2';
const SHELL = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png'];
self.addEventListener('install', (event) => { event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (event) => { event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (event) => {
  const { request } = event; const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((res) => { const copy = res.clone(); caches.open(VERSION).then((c) => c.put('/', copy)); return res; }).catch(() => caches.match('/')));
    return;
  }
  event.respondWith(caches.match(request).then((hit) => hit || fetch(request).then((res) => { if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(request, copy)); } return res; })));
});

// ---- Web Push: live updates and RSVP alerts, even when Mehfil is closed ----
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const visible = windows.some((c) => c.visibilityState === 'visible');
    windows.forEach((c) => c.postMessage({ type: 'mehfil-push', title: data.title, body: data.body, url: data.url }));
    // Always show a notification (required by Safari/iOS). If the app is open it plays its own chime, so stay silent here.
    await self.registration.showNotification(data.title || 'Mehfil', {
      body: data.body || '', icon: '/icon-192.png', badge: '/icon-192.png', image: data.image, tag: data.tag || 'mehfil',
      renotify: true, silent: visible, vibrate: [200, 100, 200, 100, 300], timestamp: Date.now(), data: { url: data.url || '/' },
    });
  })());
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async (list) => {
    const same = list.find((c) => c.url === target && 'focus' in c); if (same) return same.focus();
    const any = list.find((c) => c.url.startsWith(self.location.origin) && 'navigate' in c);
    if (any) { const moved = await any.navigate(target); return moved && moved.focus(); }
    return self.clients.openWindow(target);
  }));
});
