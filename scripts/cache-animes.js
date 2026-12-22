// Caché compartida de datos-animes para evitar lecturas duplicadas de Firestore
// Usado por anime.js, ver.js y continuar-viendo.js

const cacheAnimes = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos

export function obtenerDatosAnimeCache(animeId) {
  if (!animeId) return null;
  const entry = cacheAnimes.get(animeId);
  if (!entry) return null;

  const edad = Date.now() - entry.timestamp;
  if (edad > CACHE_TTL_MS) {
    cacheAnimes.delete(animeId);
    return null;
  }
  return entry.datos;
}

export function guardarDatosAnimeCache(animeId, datos) {
  if (!animeId || !datos) return;
  cacheAnimes.set(animeId, {
    datos,
    timestamp: Date.now()
  });
}

export function invalidarDatosAnimeCache(animeId) {
  if (animeId) cacheAnimes.delete(animeId);
}

export function limpiarCacheCompleta() {
  cacheAnimes.clear();
}

// Limpieza periódica de entradas expiradas
setInterval(() => {
  const ahora = Date.now();
  for (const [animeId, entry] of cacheAnimes.entries()) {
    if (ahora - entry.timestamp > CACHE_TTL_MS) {
      cacheAnimes.delete(animeId);
    }
  }
}, CACHE_TTL_MS);
