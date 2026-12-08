
const CACHE_VERSION = 'v8.7.75';

const STATIC_CACHE = `anizenlite-static-${CACHE_VERSION}`;
const PAGE_CACHE = `anizenlite-pages-${CACHE_VERSION}`;
const OFFLINE_URL = '/offline.html';


// ─────────────────────────────────────────────
// RECURSOS ESTÁTICOS
// ─────────────────────────────────────────────

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/offline.html',
  '/directorioav1.html',
  '/directoriojk.html',
  '/horarios.html',
  '/recomendaciones.html',
  '/populares.html',
  '/lista.html',
  '/preferencias.html',
  '/contacto.html',

  '/manifest.json',

  '/styles/fonts.css',
  '/styles/style.css',
  '/styles/style_index.css',
  '/styles/style_anime.css',
  '/styles/style_ver.css',
  '/styles/amigos.css',
  '/styles/style_preferencias.css',
  '/styles/style_contacto.css',
  '/styles/style_populares.css',
  '/styles/style_lista.css',
  '/styles/style_recomendaciones.css',
  '/styles/style_directoriojk.css',
  '/styles/style_horarios.css',
  '/styles/style_directorioav1.css',
  '/styles/style_404.css',

  '/scripts/tema.js',
  '/scripts/theme-dots.js',
  '/scripts/utils.js',
  '/scripts/firebase-login.js',
  '/scripts/index.js',
  '/scripts/header.js',
  '/scripts/sidebar.js',
  '/scripts/anime.js',
  '/scripts/directorioav1.js',
  '/scripts/directoriojk.js',
  '/scripts/horarios.js',
  '/scripts/recomendaciones.js',
  '/scripts/populares.js',
  '/scripts/mal-api.js',
  '/scripts/lista.js',
  '/scripts/ver.js',
  '/scripts/amigos-api.js',
  '/scripts/amigos-popover.js',
  '/scripts/amigos.js',
  '/scripts/ai-recommendations.js',
  '/scripts/contacto.js',
  '/scripts/animaciones.js',
  '/scripts/progreso.js',
  '/scripts/estados.js',
  '/scripts/continuar-viendo.js',

  '/banners-slides.json',

  '/icons/icon3.png',
  '/icons/ogimagen.png',
  '/icons/icon.png',
  '/icons/icon2.png',

  '/img/loading.png',
  '/img/cat.png',
  '/icons/eye-solid.svg',
  '/icons/eye-slash-solid.svg',
  '/icons/arrows-counter-clockwise-bold.svg',
  '/icons/cerebro.svg',
  '/icons/pencil.svg',
  
];

// ─────────────────────────────────────────────
// INSTALACIÓN
// ─────────────────────────────────────────────

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(STATIC_CACHE);

      const failed = [];

      await Promise.all(
        STATIC_ASSETS.map(async (url) => {
          try {
            await cacheAsset(cache, url);
          } catch (error) {
            failed.push(url);
            console.warn('[SW] No se pudo precachear:', url, error);
          }
        })
      );

      if (failed.length) {
        console.warn(
          '[SW] Recursos no precacheados:',
          failed
        );
      }

      await self.skipWaiting();
    })()
  );
});

// cache.addAll() falla por completo si un solo recurso
// responde 404 o con redirección (p. ej. /index.html → /).
async function cacheAsset(cache, url) {
  const response = await fetch(url, { cache: 'reload' });

  if (!response.ok) {
    throw new Error(`${response.status} ${url}`);
  }

  const copy = new Response(await response.blob(), {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers
  });

  await cache.put(url, copy);
}

// ─────────────────────────────────────────────
// ACTIVACIÓN
// ─────────────────────────────────────────────

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => {
        return Promise.all(
          cacheNames.map((cacheName) => {
            if (
              cacheName !== STATIC_CACHE &&
              cacheName !== PAGE_CACHE
            ) {
              return caches.delete(cacheName);
            }

            return null;
          })
        );
      })
      .then(() => {
        return self.clients.claim();
      })
  );
});

// ─────────────────────────────────────────────
// FETCH
// ─────────────────────────────────────────────

self.addEventListener('fetch', (event) => {
  const request = event.request;

  // Solo GET
  if (request.method !== 'GET') {
    return;
  }

  const url = new URL(request.url);

  // Solo HTTP/HTTPS
  if (
    url.protocol !== 'http:' &&
    url.protocol !== 'https:'
  ) {
    return;
  }

  // ───────────────────────────────────────────
  // 1. VÍDEOS / MEDIA
  // ───────────────────────────────────────────
  //
  // No cachear vídeos.
  //
  // Esto evita llenar la caché con archivos grandes
  // y permite que Range Requests funcionen normalmente.

  if (
    request.destination === 'video' ||
    request.destination === 'audio' ||
    request.headers.has('range') ||
    /\.(mp4|mkv|webm|m3u8|ts)(\?|$)/i.test(url.pathname)
  ) {
    return;
  }

  // ───────────────────────────────────────────
  // 2. FIREBASE / APIs EXTERNAS
  // ───────────────────────────────────────────
  //
  // No interceptar APIs ni Firebase.
  //
  // La aplicación siempre obtiene los datos
  // directamente desde la red.
  //
  // EXCEPCIÓN: Cachear fuentes de Google Fonts

  if (
    url.hostname.includes('firebaseio.com') ||
    url.hostname.includes('firestore.googleapis.com')
  ) {
    return;
  }

  // Permitir cacheo de fuentes de Google Fonts
  if (
    url.hostname.includes('googleapis.com') ||
    url.hostname.includes('gstatic.com')
  ) {
    // Cachear cualquier solicitud de fuentes de Google
    event.respondWith(
      staleWhileRevalidate(request)
    );
    return;
  }

  // Requests cross-origin:
  // no almacenarlos en nuestra caché.
  if (url.origin !== self.location.origin) {
    return;
  }

  // ───────────────────────────────────────────
  // 3. NAVEGACIÓN / HTML
  // ───────────────────────────────────────────

  if (request.mode === 'navigate') {
    event.respondWith(
      networkFirstPage(request)
    );

    return;
  }

  // ───────────────────────────────────────────
  // 4. RECURSOS ESTÁTICOS
  // ───────────────────────────────────────────

  // Scripts y estilos van network-first: un JS/CSS viejo cacheado puede
  // romper la app (p. ej. asociaciones TMDB incorrectas). La caché queda
  // como respaldo offline.
  if (
    request.destination === 'script' ||
    request.destination === 'style'
  ) {
    event.respondWith(
      networkFirst(request)
    );

    return;
  }

  if (
    request.destination === 'image' ||
    request.destination === 'font' ||
    url.pathname === '/manifest.json'
  ) {
    event.respondWith(
      staleWhileRevalidate(request)
    );

    return;
  }

  // ───────────────────────────────────────────
  // 5. RESTO DE RECURSOS DEL MISMO DOMINIO
  // ───────────────────────────────────────────

  event.respondWith(
    networkFirst(request)
  );
});

// ─────────────────────────────────────────────
// NETWORK FIRST — PÁGINAS
// ─────────────────────────────────────────────

async function networkFirstPage(request) {
  try {
    const response = await fetch(request);

    if (
      response &&
      response.ok &&
      response.type === 'basic'
    ) {
      const cache = await caches.open(PAGE_CACHE);

      await cache.put(
        request,
        response.clone()
      );
    }

    return response;

  } catch (error) {
    const cachedResponse = await caches.match(request);

    if (cachedResponse) {
      return cachedResponse;
    }

    // Si no existe la página solicitada,
    // utilizar index.html como fallback.
    const offlineResponse = await caches.match(
      OFFLINE_URL
    );

    if (offlineResponse) {
      return offlineResponse;
    }

    return new Response(
      'Sin conexión',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8'
        }
      }
    );
  }
}

// ─────────────────────────────────────────────
// NETWORK FIRST — RECURSOS
// ─────────────────────────────────────────────

async function networkFirst(request) {
  try {
    const response = await fetch(request);

    if (
      response &&
      response.ok &&
      response.type === 'basic'
    ) {
      const cache = await caches.open(PAGE_CACHE);

      await cache.put(
        request,
        response.clone()
      );
    }

    return response;

  } catch (error) {
    const cachedResponse = await caches.match(request);

    if (cachedResponse) {
      return cachedResponse;
    }

    return new Response(
      'Recurso no disponible offline',
      {
        status: 503,
        headers: {
          'Content-Type': 'text/plain; charset=utf-8'
        }
      }
    );
  }
}

// ─────────────────────────────────────────────
// STALE WHILE REVALIDATE
// ─────────────────────────────────────────────
//
// Devuelve inmediatamente la versión cacheada
// mientras actualiza la caché en segundo plano.
//
// Ideal para CSS, JS e imágenes.

async function staleWhileRevalidate(request) {
  const cache = await caches.open(STATIC_CACHE);

  const cachedResponse = await cache.match(request);

  const networkFetch = fetch(request)
    .then((response) => {
      if (
        response &&
        response.ok &&
        response.type === 'basic'
      ) {
        cache.put(
          request,
          response.clone()
        );
      }

      return response;
    })
    .catch(() => null);

  if (cachedResponse) {
    return cachedResponse;
  }

  const networkResponse = await networkFetch;

  if (networkResponse) {
    return networkResponse;
  }

  // Placeholder para imágenes
  if (request.destination === 'image') {
    const loading = await caches.match(
      '/img/loading.png'
    );

    if (loading) {
      return loading;
    }
  }

  return new Response(
    'Recurso no disponible offline',
    {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8'
      }
    }
  );
}

// ─────────────────────────────────────────────
// BACKGROUND SYNC
// ─────────────────────────────────────────────

self.addEventListener('sync', (event) => {
  // Aquí puedes implementar posteriormente
  // sincronización de datos pendientes.
});

// ─────────────────────────────────────────────
// PUSH NOTIFICATIONS
// ─────────────────────────────────────────────

self.addEventListener('push', (event) => {
  let data = {
    title: 'AniZen',
    body: 'Nueva notificación',
    url: '/'
  };

  try {
    if (event.data) {
      const payload = event.data.json();

      data = {
        ...data,
        ...payload
      };
    }
  } catch {
    if (event.data) {
      data.body = event.data.text();
    }
  }

  const options = {
    body: data.body,
    icon: '/icons/icon3.png',
    badge: '/icons/icon3.png',

    vibrate: [100, 50, 100],

    data: {
      url: data.url,
      dateOfArrival: Date.now()
    }
  };

  event.waitUntil(
    self.registration.showNotification(
      data.title,
      options
    )
  );
});

// ─────────────────────────────────────────────
// CLICK EN NOTIFICACIÓN
// ─────────────────────────────────────────────

self.addEventListener(
  'notificationclick',
  (event) => {
    console.log(
      '[SW] Notificación clickeada'
    );

    event.notification.close();

    const targetUrl =
      event.notification.data?.url || '/';

    event.waitUntil(
      clients.matchAll({
        type: 'window',
        includeUncontrolled: true
      })
      .then((clientList) => {

        // Si la aplicación ya está abierta,
        // reutilizar la ventana.
        for (const client of clientList) {
          if (
            'focus' in client &&
            client.url.startsWith(
              self.location.origin
            )
          ) {
            return client.navigate(targetUrl)
              .then(() => client.focus());
          }
        }

        // Si no está abierta, crear ventana.
        if (clients.openWindow) {
          return clients.openWindow(
            targetUrl
          );
        }
      })
    );
  }
);

