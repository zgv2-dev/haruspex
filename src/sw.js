// haruspex offline: the page itself comes from the network when there is one (so updates arrive) and from the cache
// when there isn't; hashed assets never change, so the cache answers them first. Map tiles seen once stay for offline
// replays, up to TILE_CAP of them. The opened logs never pass through here: they are read from disk in the page.
// the build swaps in its file list and a version made from it, so each deploy installs afresh and drops the old files
const FILES = __FILES__;
const SHELL = 'haruspex-shell-__VERSION__';
const TILES = 'haruspex-tiles-v1';
const TILE_CAP = 3000;

self.addEventListener('install', (e) => {
  // every file of the build, the viewer chunks and fonts included
  e.waitUntil(caches.open(SHELL).then((c) => c.addAll(['./', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png', ...FILES])));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== TILES).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

const trim = async () => {
  const c = await caches.open(TILES);
  const keys = await c.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - TILE_CAP))) await c.delete(k);
};

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === 'server.arcgisonline.com') {
    e.respondWith(
      caches.open(TILES).then(async (c) => {
        const hit = await c.match(req.url, { ignoreVary: true });
        if (hit) return hit;
        // asked for with CORS (the tile server allows it): an opaque copy would count as megabytes against the storage quota
        const res = await fetch(req.url, { mode: 'cors' }).catch(() => fetch(req));
        if (res.ok) c.put(req.url, res.clone()).then(trim);
        return res;
      }),
    );
    return;
  }
  if (url.origin !== location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((res) => (caches.open(SHELL).then((c) => c.put('./', res.clone())), res))
        .catch(() => caches.match('./', { ignoreVary: true })),
    );
    return;
  }
  e.respondWith(
    caches.match(req, { ignoreVary: true }).then(
      (hit) =>
        hit ??
        fetch(req).then((res) => {
          if (res.ok) caches.open(SHELL).then((c) => c.put(req, res.clone()));
          return res;
        }),
    ),
  );
});
