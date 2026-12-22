// Caché compartida de datos-animes para evitar lecturas duplicadas de Firestore
// Usado por anime.js, ver.js y continuar-viendo.js

const cacheAnimes = new Map();
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos

// `episodios` puede llegar como array (formato viejo) o como mapa
// { ep_N: {...} } (formato nuevo que escribe el backend). Todo el
// frontend trabaja con array, así que se normaliza una sola vez al leer
// el documento. El orden es numérico; los no numéricos van al final.
export function normalizarEpisodios(episodios) {
  if (episodios === undefined || episodios === null) return episodios;
  if (Array.isArray(episodios)) return episodios;
  if (typeof episodios !== 'object') return [];
  const peso = n => {
    const v = Number(n);
    return Number.isFinite(v) ? v : Number.MAX_SAFE_INTEGER;
  };
  return Object.values(episodios)
    .filter(ep => ep && typeof ep === 'object' && ep.number !== undefined)
    .sort((a, b) => peso(a.number) - peso(b.number)
      || String(a.number).localeCompare(String(b.number)));
}

// Devuelve el documento con `episodios` siempre en formato array.
export function normalizarDatosAnime(datos) {
  if (!datos || typeof datos !== 'object') return datos;
  return { ...datos, episodios: normalizarEpisodios(datos.episodios) };
}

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
    datos: normalizarDatosAnime(datos),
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
