const CACHE_NAME = 'salmanpour-games-v1';
const CORE_ASSETS = [
  './',
  './index.html',
  './manifest.json',
  './profile.png'
];

// ۱. کش کردن پوسته اصلی برنامه در اولین بازدید
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(CORE_ASSETS))
  );
  self.skipWaiting();
});

// ۲. پاک کردن کش‌های قدیمی در صورت آپدیت نسخه
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

// ۳. مدیریت هوشمند درخواست‌ها
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method !== 'GET') return;

  // استراتژی Network-First برای لیست بازی‌ها (games.json)
  if (url.pathname.endsWith('games.json')) {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const resClone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
          return res;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // استراتژی Cache-First برای بازی‌ها و تمام فایل‌هایشان (HTML، صدا، عکس، فونت)
  event.respondWith(
    caches.match(req).then((cachedRes) => {
      if (cachedRes) return cachedRes;

      return fetch(req).then((networkRes) => {
        if (!networkRes || networkRes.status !== 200) {
          return networkRes;
        }
        const resClone = networkRes.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(req, resClone));
        return networkRes;
      }).catch(() => cachedRes);
    })
  );
});