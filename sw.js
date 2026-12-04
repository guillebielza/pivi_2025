// sw.js — Hace que Pivi se pueda instalar como app y abra aunque no haya conexión.
// Las páginas y los datos: primero internet (así los cambios llegan al momento)
// y, si no hay conexión o tarda, la copia guardada en el móvil. Los archivos
// con versión (theme.css?v=7…) y las letras de Google no cambian: salen de la
// copia al momento, así la app no se queda en blanco al abrirla con poca cobertura.
// Los puntos NO pasan por aquí: la sincronización con Supabase va directa a la red.
// También enseña los 🔔 avisos (push) que manda la función pivi-push de Supabase.
// Cambia el número de versión cuando añadas o quites archivos de la lista.
const CACHE = 'pivi-v12';
const FONTS = 'pivi-fonts-v1'; // letras de Google (se conservan entre versiones)
const FONT_HOSTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];
const FILES = [
  './', './index.html', './retos.html', './premios.html', './recuerdos.html',
  './quiz.html', './wordle.html', './memory.html', './missing.html',
  './simon.html', './reflejos.html', './atrapa.html', './muro.html', './vuelo.html', './cita.html',
  './theme.css', './styles.css', './retos.css', './quiz.css', './wordle.css',
  './memory.css', './missing.css', './simon.css', './reflejos.css', './atrapa.css', './muro.css', './vuelo.css', './cita.css',
  './pivi-core.js', './cloud-config.js', './pivi-config.js', './pivi-dev.js',
  './pivi-ledger.js', './cloud-sync.js', './points-policy.js', './app.js', './retos.js', './recuerdos.js', './recuerdos.css', './pivi-premios.js', './premios.js', './premios.css', './pivi-gestor.js', './pivi-avisos.js',
  './quiz.js', './wordle.js', './memory.js', './missing.js',
  './simon.js', './reflejos.js', './atrapa.js', './muro.js', './vuelo.js', './cita.js',
  './recompensas.json', './preguntas.json', './words-es5.txt', './words-sol5.txt',
  './manifest.webmanifest', './icon.svg', './icon-192.png', './icon-512.png', './apple-touch-icon.png'
];

self.addEventListener('install', e => {
  // uno a uno: si falta algún archivo, el resto se guarda igual
  e.waitUntil(caches.open(CACHE).then(c => Promise.all(
    FILES.map(f => c.add(new Request(f, { cache: 'reload' })).catch(() => {}))
  )));
  self.skipWaiting();
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys =>
    Promise.all(keys.filter(k => k !== CACHE && k !== FONTS).map(k => caches.delete(k)))));
  self.clients.claim();
});

// Con cobertura muy mala la red puede tardar muchísimo sin llegar a fallar:
// si en NET_WAIT_MS no ha respondido y hay copia guardada, se usa la copia
// (la descarga sigue por detrás y actualiza la copia para la próxima vez).
const NET_WAIT_MS = 3500;
const NAV_WAIT_MS = 1500; // las páginas: antes la copia que un rato en blanco

function fromCache(req) {
  return caches.match(req, { ignoreSearch: true })
    .then(hit => hit || (req.mode === 'navigate' ? caches.match('./index.html') : undefined));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // Letras de Google: no cambian → de la copia al momento (y también sin conexión)
  if (FONT_HOSTS.includes(url.origin)) {
    e.respondWith(caches.open(FONTS).then(c => c.match(req).then(hit => hit || fetch(req).then(r => {
      if (r.ok || r.type === 'opaque') c.put(req, r.clone());
      return r;
    }))));
    return;
  }
  if (url.origin !== location.origin) return; // Supabase…: directo a la red

  // Con versión en la dirección (?v=N): esa versión ya no cambia nunca
  if (url.searchParams.has('v')) {
    e.respondWith(caches.match(req).then(hit => hit || networkFirst(e, req, NET_WAIT_MS)));
    return;
  }
  e.respondWith(networkFirst(e, req, req.mode === 'navigate' ? NAV_WAIT_MS : NET_WAIT_MS));
});

function networkFirst(e, req, wait) {
  const network = fetch(req).then(r => {
    if (r.ok) {
      const copy = r.clone();
      caches.open(CACHE).then(c => c.put(req, copy));
    }
    return r;
  });
  try { e.waitUntil(network.catch(() => {})); } catch (_) { /* ya respondido */ }

  return new Promise(resolve => {
    let done = false;
    const finish = r => { if (!done && r) { done = true; resolve(r); } };
    const timer = setTimeout(() => { fromCache(req).then(finish); }, wait);
    network
      .then(r => { clearTimeout(timer); finish(r); })
      .catch(() => {
        clearTimeout(timer);
        fromCache(req).then(hit => { if (hit) finish(hit); else finish(Response.error()); });
      });
  });
}

/* ---------- 🔔 Avisos (los manda supabase/functions/pivi-push) ----------
   Llegan cifrados como {t: título, b: texto, tag, url}. Con el mismo
   tag, el aviso nuevo sustituye al anterior (y vuelve a sonar). */
self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { b: e.data ? e.data.text() : '' }; }
  const tag = d.tag ? String(d.tag) : undefined;
  e.waitUntil(self.registration.showNotification(d.t || 'Pivi', {
    body: d.b || '',
    tag,
    renotify: !!tag,
    icon: './icon-192.png',
    lang: 'es',
    data: { url: d.url || './' }
  }));
});

// Tocar el aviso: abre Pivi en la página que toca (o reaprovecha la ventana abierta)
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL((e.notification.data && e.notification.data.url) || './', self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => c.url.startsWith(self.registration.scope));
    if (w) return w.focus().then(c => (c && c.navigate ? c.navigate(url) : c)).catch(() => self.clients.openWindow(url));
    return self.clients.openWindow(url);
  }));
});
