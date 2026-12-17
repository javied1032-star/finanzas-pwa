// Cambia VERSION en cada publicación para que los teléfonos reciban la nueva versión.
const VERSION = 'misfinanzas-v2.1.0';
const ASSETS = [
  './', './index.html', './styles.css', './app.js', './db.js', './config.js', './manifest.json',
  './icon-192.png', './icon-512.png', './icon-512-maskable.png',
  './vendor/chart.umd.js', './vendor/lucide.min.js', './vendor/supabase.js'
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k)))
  ).then(() => self.clients.claim()));
});

// Archivos de la app: primero la red (para recibir cambios) y, sin conexión, la copia guardada.
// Fuentes de Google: primero la copia. Supabase y lo demás: directo a la red, sin guardar.
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin) {
    e.respondWith(
      // cache:'no-cache' pregunta al servidor si hay versión nueva (GitHub Pages guarda 10 min en caché)
      fetch(req, { cache: 'no-cache' }).then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
        return res;
      }).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('./index.html')))
    );
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(url.hostname)) {
    e.respondWith(caches.match(req).then(r => r || fetch(req).then(res => {
      const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); return res;
    })));
  }
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then(list => {
    for (const c of list) if ('focus' in c) return c.focus();
    return self.clients.openWindow('./');
  }));
});
