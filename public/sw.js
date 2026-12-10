/* 阳工配置台 Service Worker — 纯静态离线保障
 * 策略：
 *  - 导航与 /data/ 请求：网络优先，失败回退缓存（断网可回访已确认方案）
 *  - /assets/ 哈希产物与其他静态资源：缓存优先，后台回填
 *  - 安装时预缓存入口与清单，保证首次冷开后即可离线重载
 */
const CACHE_NAME = 'solar-console-cache-v1';
const CORE_URLS = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(CORE_URLS))
      .then(() => self.skipWaiting())
      .catch(() => undefined),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  );
});

function putCache(request, response) {
  if (!response || response.status !== 200) return;
  const copy = response.clone();
  caches.open(CACHE_NAME).then((cache) => cache.put(request, copy)).catch(() => undefined);
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // 数据文件与页面导航：网络优先，离线回退。
  if (url.pathname.startsWith('/data/') || request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then((response) => {
          putCache(request, response);
          return response;
        })
        .catch(async () => {
          const cached = await caches.match(request, { ignoreSearch: true });
          if (cached) return cached;
          if (request.mode === 'navigate') {
            return (
              (await caches.match('./index.html')) ||
              (await caches.match('./')) ||
              Response.error()
            );
          }
          return Response.error();
        }),
    );
    return;
  }

  // 哈希资源 / 图标 / 清单：缓存优先。
  event.respondWith(
    caches.match(request).then((cached) => {
      if (cached) return cached;
      return fetch(request)
        .then((response) => {
          putCache(request, response);
          return response;
        })
        .catch(() => Response.error());
    }),
  );
});
