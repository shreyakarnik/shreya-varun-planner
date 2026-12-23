/* Shows notifications. It never stores or changes any planner data. */
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('push', e => { let d = {}; try { d = e.data.json() } catch {}
  e.waitUntil(self.registration.showNotification(d.title || 'Varun & Shreya', { body: d.body || 'There\u2019s a new message in the planner.', icon: 'img/app-192.png', tag: d.id || 'planner' })) });
self.addEventListener('notificationclick', e => { e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(l => { const w = l.find(c => c.url.startsWith(self.registration.scope)); return w ? w.focus() : self.clients.openWindow(self.registration.scope) })) });
