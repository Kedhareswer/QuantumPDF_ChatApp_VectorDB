// QuantumPDF service worker: opens the app without a connection.
// Change the version when the caching rules below change.
const VERSION = 'v0.2.0';
const CACHE_NAME = `quantumpdf-${VERSION}`;
const RUNTIME_CACHE = `runtime-${VERSION}`;

const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/offline.html',
  '/icon-192.png',
  '/icon-512.png',
  '/favicon-32x32.png',
  '/favicon-16x16.png'
];

// Only files whose name changes with their content may be served from the cache first.
const CACHE_FIRST_ROUTES = [
  /^\/_next\/static\/.*\.(js|css|wasm|woff2?|ttf|svg)$/,
  /\/icon-.*\.png$/,
  /\/apple-touch-icon\.png$/
];

self.addEventListener('install', (event) => {
  // One by one: a missing file then costs only itself, where addAll would reject the whole install.
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(PRECACHE_URLS.map((url) =>
        cache.add(new Request(url, { cache: 'no-cache' })).catch((error) => console.warn('Not cached for offline use:', url, error))
      )))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    const old = names.filter((name) => /^(quantumpdf|runtime)-/.test(name) && name !== CACHE_NAME && name !== RUNTIME_CACHE);
    await Promise.all(old.map((name) => caches.delete(name)));
    await self.clients.claim();
    // v0.1.0 served the saved page first. After a deploy its scripts are gone and the tab stays blank,
    // so the tab in view is opened once more. Later versions ask the network first and don't need this.
    if (old.includes('quantumpdf-v0.1.0')) {
      const tabs = await self.clients.matchAll({ type: 'window' });
      // Not awaited: the page is only fetched once this activation has finished.
      for (const tab of tabs) if (tab.visibilityState === 'visible') tab.navigate(tab.url).catch(() => {});
    }
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  event.respondWith(CACHE_FIRST_ROUTES.some((route) => route.test(url.pathname)) ? cacheFirst(event) : networkFirst(event));
});

const offline = () => new Response('Offline', { status: 503, statusText: 'Service Unavailable' });

/** Keep a copy without holding up the answer. */
function keep(event, name, response) {
  if (response.status !== 200) return;
  const copy = response.clone();
  event.waitUntil(caches.open(name).then((cache) => cache.put(event.request, copy)).catch(() => {}));
}

async function cacheFirst(event) {
  const cached = await caches.match(event.request);
  if (cached) return cached;
  try {
    const response = await fetch(event.request);
    keep(event, CACHE_NAME, response);
    return response;
  } catch {
    return offline();
  }
}

/** Pages too: a saved page may point at scripts that a later deploy removed. */
async function networkFirst(event) {
  try {
    const response = await fetch(event.request);
    keep(event, RUNTIME_CACHE, response);
    return response;
  } catch {
    const runtime = await caches.open(RUNTIME_CACHE);
    const cached = (await runtime.match(event.request)) || (await caches.match(event.request));
    if (cached) return cached;
    return (event.request.mode === 'navigate' && (await caches.match('/offline.html'))) || offline();
  }
}
