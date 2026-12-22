/* RoamTab 静态资源离线缓存：API 永不缓存，数据由本地快照兜底 */
const CACHE = 'roamtab-static-v1';
const SCOPE = self.registration.scope;
const CORE = [
  './', './index.html', './manifest.webmanifest',
  './logo.svg', './favicon.ico', './favicon-32.png', './logo-192.png',
].map((p) => new URL(p, SCOPE).href);

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(CORE.map((url) => cache.add(url).catch(() => {})));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // 接口与上传图标始终走网络：避免把陈旧数据/鉴权响应写进缓存
  if (url.pathname.includes('/api/') || url.pathname.includes('/api-icons/')) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req);
        if (res.ok) {
          const cache = await caches.open(CACHE);
          void cache.put(new URL('./index.html', SCOPE).href, res.clone());
        }
        return res;
      } catch {
        const cache = await caches.open(CACHE);
        return (await cache.match(new URL('./index.html', SCOPE).href)) ||
          (await cache.match(new URL('./', SCOPE).href)) ||
          new Response('离线且无缓存', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      }
    })());
    return;
  }

  // 带内容哈希的构建产物与 public 静态资源：cache-first
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok && res.type === 'basic') void cache.put(req, res.clone());
      return res;
    } catch (err) {
      throw err;
    }
  })());
});
