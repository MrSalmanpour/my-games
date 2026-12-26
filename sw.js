const CACHE_VERSION = 'v6';
const APP_SHELL_CACHE = `salmanpour-shell-${CACHE_VERSION}`;
const DATA_CACHE = `salmanpour-data-${CACHE_VERSION}`;
const GAMES_CACHE = `salmanpour-games-${CACHE_VERSION}`;
const GITHUB_GAMES_API = 'https://api.github.com/repos/MrSalmanpour/my-games/contents/games';
const GITHUB_MESSAGES_API = 'https://api.github.com/repos/MrSalmanpour/my-games/contents/messages';
const GITHUB_PAGES_BASE = 'https://mrsalmanpour.github.io/my-games/';

const APP_SHELL_FILES = [
  './',
  './index.html',
  './manifest.json',
  './profile.png'
];

function isControlFileName(name) {
  const lower = String(name || '').toLowerCase();
  return (
    lower === 'message.json' ||
    lower === 'message.txt' ||
    lower === 'update.json' ||
    lower === 'force_update' ||
    lower === 'force_update.txt'
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE)
      .then((cache) => cache.addAll(APP_SHELL_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  const validCaches = new Set([APP_SHELL_CACHE, DATA_CACHE, GAMES_CACHE]);
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((key) => !validCaches.has(key))
          .map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

function withTimeParam(rawUrl) {
  const sep = rawUrl.includes('?') ? '&' : '?';
  return `${rawUrl}${sep}t=${Date.now()}`;
}

function stripTimeParam(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    parsed.searchParams.delete('t');
    return parsed.toString();
  } catch {
    return rawUrl;
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  const lowerPath = url.pathname.toLowerCase();

  // ۱. لیست بازی‌ها، پیام‌ها و دستور آپدیت اجباری -> Network-First کاملاً تازه (no-store)
  if (
    lowerPath.endsWith('/games.json') ||
    lowerPath.endsWith('/message.json') ||
    lowerPath.endsWith('/message.txt') ||
    lowerPath.endsWith('/update.json') ||
    /\/force_update(\.txt)?$/i.test(lowerPath) ||
    lowerPath.includes('/messages/') ||
    (url.hostname === 'api.github.com' &&
      (url.pathname.includes('/repos/MrSalmanpour/my-games/contents/games') ||
       url.pathname.includes('/repos/MrSalmanpour/my-games/contents/messages')))
  ) {
    event.respondWith(networkFirst(request, DATA_CACHE));
    return;
  }

  // ۲. فایل‌های داخل پوشه games/ و تمام منابع جانبی آن‌ها -> Cache-First
  if (url.pathname.includes('/games/')) {
    event.respondWith(cacheFirstGameAsset(request));
    return;
  }

  // ۳. هسته اصلی برنامه -> Stale-While-Revalidate
  if (url.origin === self.location.origin) {
    event.respondWith(staleWhileRevalidate(request, APP_SHELL_CACHE));
    return;
  }

  // ۴. فونت‌های خارجی (Vazirmatn) -> Stale-While-Revalidate
  if (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  ) {
    event.respondWith(staleWhileRevalidate(request, APP_SHELL_CACHE));
  }
});

// همگام‌سازی پس‌زمینه دوره‌ای و هنگام آنلاین شدن مجدد
self.addEventListener('periodicsync', (event) => {
  if (event.tag === 'check-new-games') {
    event.waitUntil(checkUpdatesInBackground(false));
  }
});

self.addEventListener('sync', (event) => {
  if (event.tag === 'check-new-games') {
    event.waitUntil(checkUpdatesInBackground(true));
  }
});

async function checkUpdatesInBackground(fromOnlineSync) {
  let notified = false;
  try {
    const dataCache = await caches.open(DATA_CACHE);

    // بررسی بازی‌های جدید
    const prevResp = await dataCache.match(GITHUB_GAMES_API, { ignoreSearch: true });
    const prevItems = prevResp ? await prevResp.clone().json().catch(() => []) : [];
    const prevNames = new Set(Array.isArray(prevItems) ? prevItems.map((i) => i.name) : []);

    const freshResp = await fetch(withTimeParam(GITHUB_GAMES_API), {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' }
    });
    if (freshResp.ok) {
      const freshItems = await freshResp.clone().json();
      await dataCache.put(GITHUB_GAMES_API, freshResp);

      const validFresh = Array.isArray(freshItems)
        ? freshItems.filter(
            (entry) =>
              !isControlFileName(entry.name) &&
              ((entry.type === 'file' && /\.(html?|htm)$/i.test(entry.name)) ||
               entry.type === 'dir')
          )
        : [];

      const newlyAdded = validFresh.filter((entry) => !prevNames.has(entry.name));
      if (newlyAdded.length > 0) {
        const gamesCache = await caches.open(GAMES_CACHE);
        await Promise.all(
          newlyAdded.map((entry) => {
            const relPath =
              entry.type === 'dir' ? `games/${entry.name}/index.html` : `games/${entry.name}`;
            return gamesCache.add(`${GITHUB_PAGES_BASE}${relPath}`).catch(() => null);
          })
        );

        if (self.registration && typeof self.registration.showNotification === 'function') {
          notified = true;
          await self.registration.showNotification(
            newlyAdded.length === 1 ? '🎉 بازی جدید اضافه شد!' : `🎁 ${newlyAdded.length} بازی جدید اضافه شد!`,
            {
              body: 'یک بازی آموزشی جدید از طرف آقای سلمان‌پور آماده است. برای بازی ضربه بزن!',
              icon: './profile.png',
              badge: './profile.png',
              dir: 'rtl',
              lang: 'fa',
              tag: 'new-game-alert'
            }
          );
        }
      }
    }

    // بررسی پیام‌های جدید در پوشه messages/
    const prevMsgResp = await dataCache.match(GITHUB_MESSAGES_API, { ignoreSearch: true });
    const prevMsgs = prevMsgResp ? await prevMsgResp.clone().json().catch(() => []) : [];
    const prevMsgShas = new Set(Array.isArray(prevMsgs) ? prevMsgs.map((m) => `${m.name}:${m.sha}`) : []);

    const freshMsgResp = await fetch(withTimeParam(GITHUB_MESSAGES_API), {
      cache: 'no-store',
      headers: { Accept: 'application/vnd.github+json' }
    }).catch(() => null);

    if (freshMsgResp && freshMsgResp.ok) {
      const freshMsgs = await freshMsgResp.clone().json();
      await dataCache.put(GITHUB_MESSAGES_API, freshMsgResp);
      const newMessages = Array.isArray(freshMsgs)
        ? freshMsgs.filter((m) => m.type === 'file' && !prevMsgShas.has(`${m.name}:${m.sha}`))
        : [];
      if (newMessages.length > 0 && self.registration && typeof self.registration.showNotification === 'function') {
        const hasForceUpdateFile = newMessages.some((m) =>
          /^(force_update(\.txt)?|update\.json)$/i.test(String(m.name || ''))
        );
        notified = true;
        if (hasForceUpdateFile) {
          await self.registration.showNotification('⬆️ نسخه جدید بازی‌سرا آماده شد!', {
            body: 'برای دریافت آخرین نسخه برنامه از شاد آقای سلمان‌پور، برنامه را باز کن.',
            icon: './profile.png',
            badge: './profile.png',
            dir: 'rtl',
            lang: 'fa',
            tag: 'force-update-alert'
          });
        } else {
          await self.registration.showNotification('📢 پیام جدید از آقای سلمان‌پور', {
            body: 'یک پیام یا اطلاعیه جدید برایت ارسال شده است. برای خواندن باز کن!',
            icon: './profile.png',
            badge: './profile.png',
            dir: 'rtl',
            lang: 'fa',
            tag: 'new-message-alert'
          });
        }
      }
    }

    if (fromOnlineSync && !notified && self.registration && typeof self.registration.showNotification === 'function') {
      await self.registration.showNotification('🌟 دوباره آنلاین شدی!', {
        body: 'بازی‌سرا بروزرسانی شد و بازی‌های آموزشی آماده هستند!',
        icon: './profile.png',
        badge: './profile.png',
        dir: 'rtl',
        lang: 'fa',
        tag: 'online-welcome'
      });
    }
  } catch (err) {
    console.warn('Background sync check failed:', err);
  }
}

async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cleanUrl = stripTimeParam(request.url);
  try {
    const networkResponse = await fetch(request, { cache: 'no-store' });
    if (networkResponse && networkResponse.ok) {
      await cache.put(cleanUrl, networkResponse.clone());
    }
    return networkResponse;
  } catch (error) {
    const cached =
      (await cache.match(cleanUrl, { ignoreSearch: true })) ||
      (await cache.match(request, { ignoreSearch: true }));
    if (cached) return cached;
    return new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
}

async function cacheFirstGameAsset(request) {
  const cache = await caches.open(GAMES_CACHE);
  const cached = await cache.match(request, { ignoreSearch: true });
  if (cached) {
    return cached;
  }

  try {
    const networkResponse = await fetch(request);
    if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
      await cache.put(request, networkResponse.clone());
    }
    return networkResponse;
  } catch (error) {
    if (request.destination === 'document' || request.headers.get('accept')?.includes('text/html')) {
      return new Response(
        `<!DOCTYPE html>
        <html lang="fa" dir="rtl">
        <head>
          <meta charset="UTF-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1.0" />
          <title>نیاز به اینترنت</title>
          <style>
            body { font-family: Tahoma, sans-serif; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; background: #f8fafc; color: #1e293b; text-align: center; padding: 24px; }
            .box { background: #fff; padding: 28px; border-radius: 24px; box-shadow: 0 12px 30px rgba(15,23,42,.08); max-width: 360px; }
            h1 { font-size: 20px; margin: 0 0 10px; color: #4f46e5; }
            p { font-size: 14px; line-height: 1.8; color: #64748b; margin: 0; }
          </style>
        </head>
        <body>
          <div class="box">
            <div style="font-size:48px;margin-bottom:8px;">📡</div>
            <h1>این بازی هنوز آفلاین نشده!</h1>
            <p>برای اولین بار که این بازی را باز می‌کنید باید به اینترنت متصل باشید تا برای دفعات بعدی بدون اینترنت ذخیره شود.</p>
          </div>
        </body>
        </html>`,
        {
          status: 503,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        }
      );
    }
    return Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);

  const networkPromise = fetch(request)
    .then((response) => {
      if (response && (response.ok || response.type === 'opaque')) {
        cache.put(request, response.clone());
      }
      return response;
    })
    .catch(() => null);

  return cached || (await networkPromise) || caches.match('./index.html');
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientsList) => {
      for (const client of clientsList) {
        if ('focus' in client) return client.focus();
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow('./index.html');
      }
    })
  );
});
