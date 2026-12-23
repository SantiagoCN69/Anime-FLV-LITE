const TMDB_API_KEY = "2e33599c8f4125cdb44029031486d35f";
// Diagnóstico bajo demanda: añade ?diag=1 a la URL (en la SPA vale
// /?ver=<slug>&diag=1) para ver los logs de Vidrift también en producción.
// La marca queda en localStorage para sobrevivir a las navegaciones internas
// de la SPA, que pueden reescribir el querystring.
const CLAVE_DIAGNOSTICO = "anizen:diag";
try {
  const paramsDiag = new URLSearchParams(location.search);
  if (paramsDiag.has("diag") || paramsDiag.has("debug")) {
    localStorage.setItem(CLAVE_DIAGNOSTICO, "1");
  }
} catch {
  // localStorage puede no estar disponible; el modo queda solo por URL.
}
const MODO_DIAGNOSTICO_REPRODUCTOR = (() => {
  try {
    if (localStorage.getItem(CLAVE_DIAGNOSTICO) === "1") return true;
  } catch {}
  return ["diag", "debug"].some(clave => new URLSearchParams(location.search).has(clave));
})();
const esDesarrollo = ["localhost", "127.0.0.1"].includes(location.hostname) || location.protocol === "file:";
const debugLog = (esDesarrollo || MODO_DIAGNOSTICO_REPRODUCTOR) ? console.log.bind(console) : () => {};

// Petición TMDB compartida: construye la URL, registra la llamada en
// desarrollo y devuelve el JSON. Lanza error si la API responde !ok.
async function consultarTMDB(ruta, parametros) {
  const url = new URL(`https://api.themoviedb.org/3/${ruta}`);
  url.searchParams.set("api_key", TMDB_API_KEY);
  url.searchParams.set("language", "en-US");
  for (const [clave, valor] of Object.entries(parametros)) {
    url.searchParams.set(clave, valor);
  }

  debugLog(`[Vidrift] Petición TMDB ${ruta}`, url.toString());
  const respuesta = await fetch(url, {
    headers: { accept: "application/json" }
  });

  if (!respuesta.ok) {
    throw new Error(`Error TMDB ${ruta}: ${respuesta.status}`);
  }

  const datos = await respuesta.json();
  debugLog(`[Vidrift] Respuesta TMDB ${ruta}`, datos.results ?? datos);
  return datos;
}

// Búsqueda en series/anime (endpoint /search/tv).
async function buscarAnimeTMDB(titulo) {
  const datos = await consultarTMDB("search/tv", { query: titulo });
  return (datos.results || []).map(anime => ({
    id: anime.id,
    titulo: anime.name,
    tituloOriginal: anime.original_name,
    fecha: anime.first_air_date,
    popularidad: anime.popularity,
    mediaType: "tv"
  }));
}

// Respaldo global: /search/multi cubre series y películas. Solo interesan
// esos dos tipos; se descartan personas y colecciones.
async function buscarTMDBGlobal(titulo) {
  const datos = await consultarTMDB("search/multi", { query: titulo });
  return (datos.results || [])
    .filter(item => item.media_type === "tv" || item.media_type === "movie")
    .map(item => ({
      id: item.id,
      titulo: item.title || item.name,
      tituloOriginal: item.original_title || item.original_name,
      fecha: item.release_date || item.first_air_date,
      popularidad: item.popularity,
      mediaType: item.media_type
    }));
}

function quitarSufijoTemporada(titulo) {
  return String(titulo || "")
    .replace(/(?:\s|-)\d+(?:st|nd|rd|th)[\s-]+season\b.*$/i, "")
    .replace(/(?:\s|-)(?:season|temporada)[\s-]*\d+\b.*$/i, "")
    .replace(/(?:\s|-)(?:second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|primera|segunda|tercera|cuarta|quinta|sexta|séptima|septima|octava|novena|décima|decima)[\s-]+(?:season|temporada)\b.*$/i, "")
    .replace(/(?:\s|-)dai[\s-]+\d+[\s-]+ki\b.*$/i, "")
    .replace(/(?:\s|-)r\d+\b.*$/i, "")
    .replace(/[\s-]+(?:season|temporada)[\s-]*(?:i{1,3}|iv|vi{0,3}|ix|x)\b.*$/i, "")
    .replace(/[\s-]+(?:i{1,3}|iv|vi{0,3}|ix|x)[\s-]*$/i, "")
    .replace(/[\s-]+$/, "")
    .trim();
}

function normalizarNombre(nombre) {
  return String(nombre || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // Eliminar acentos
    .replace(/[^a-z0-9]/g, "") // Solo letras y números
    .trim();
}

// --- Similitud de título para elegir el resultado TMDB correcto ---
// La búsqueda de TMDB devuelve series relacionadas (Dragon Ball, Dragon
// Ball Z, Dragon Ball Super...). Verificar solo que la temporada exista
// no basta: varias cumplen. Estas funciones puntúan cada candidato contra
// el título real del anime para que un resultado exacto gane a un
// spin-off o secuela con más palabras. Nunca descartan resultados: si
// nada coincide se conserva el orden por popularidad de antes.
function conjuntosTokensTituloAnime(candidatos) {
  const lista = candidatos || [tituloAnime, animeId?.replaceAll("-", " ")];
  return lista
    .map(candidato => new Set(tokensTituloComparable(candidato)))
    .filter(conjunto => conjunto.size > 0);
}

function puntuacionEntreTokens(animeTokens, resultadoTokens) {
  if (!animeTokens.size || !resultadoTokens.size) return 0;

  let interseccion = 0;
  for (const token of animeTokens) {
    if (resultadoTokens.has(token)) interseccion++;
  }
  if (!interseccion) return 0;

  const iguales = animeTokens.size === resultadoTokens.size
    && [...animeTokens].every(token => resultadoTokens.has(token));
  const contiene = [...animeTokens].every(t => resultadoTokens.has(t))
    || [...resultadoTokens].every(t => animeTokens.has(t));
  if (iguales) return 4;
  if (contiene) return 3;
  // Solapamiento parcial: solo puntúa si cubre la mitad del título más
  // corto ("Attack on Titan" vs "Attack on Titan Final Season").
  const menor = Math.min(animeTokens.size, resultadoTokens.size);
  return interseccion / menor >= 0.5 ? 2 : 1;
}

function puntuacionTituloAnime(resultado, candidatos) {
  const tokensAnime = conjuntosTokensTituloAnime(candidatos);
  if (!tokensAnime.length) return 0;
  const variantes = [resultado.titulo, resultado.tituloOriginal]
    .map(titulo => new Set(tokensTituloComparable(titulo)));
  let mejor = 0;
  for (const conjuntoAnime of tokensAnime) {
    for (const conjuntoResultado of variantes) {
      mejor = Math.max(mejor, puntuacionEntreTokens(conjuntoAnime, conjuntoResultado));
    }
  }
  return mejor;
}

// Puntuación de título para un tmdbId ya asociado (caché o Firestore):
// consulta /tv/{id} o /movie/{id} y compara el nombre real en TMDB con el
// anime actual. Devuelve -1 cuando no se puede verificar (error de red o
// respuesta inválida) para que el caller conserve la asociación en vez de
// castigar un fallo temporal. Los resultados se memorizan por sesión.
const cachePuntuacionTituloTmdb = new Map();

async function puntuacionTituloAsociacionTmdb(tmdbId, mediaType) {
  const clave = `${mediaType === "movie" ? "movie" : "tv"}:${tmdbId}`;
  if (!cachePuntuacionTituloTmdb.has(clave)) {
    cachePuntuacionTituloTmdb.set(clave, (async () => {
      try {
        const ruta = mediaType === "movie" ? `movie/${tmdbId}` : `tv/${tmdbId}`;
        const datos = await consultarTMDB(ruta, {});
        // Se compara solo contra el slug de la URL: `tituloAnime` puede
        // venir del propio documento de Firestore y estar igualmente
        // equivocado (p. ej. "Dragon Ball Z" guardado para "dragon-ball").
        return puntuacionTituloAnime({
          titulo: datos?.name || datos?.title || "",
          tituloOriginal: datos?.original_name || datos?.original_title || ""
        }, [animeId?.replaceAll("-", " ")]);
      } catch {
        return -1;
      }
    })());
  }
  return cachePuntuacionTituloTmdb.get(clave);
}

// Prueba primero /search/tv con el título y su variante sin temporada; si
// ninguna devuelve nada, repite con /search/multi (series + películas).
// Las consultas de cada etapa van en paralelo y una petición fallida no
// arrastra a las demás.
async function buscarAnimeTMDBConRespaldo(titulo) {
  const tituloBase = quitarSufijoTemporada(titulo);
  const consultas = [...new Set([titulo, tituloBase].filter(Boolean))];
  const tolerante = fn => consulta => fn(consulta).catch(() => []);

  const series = await Promise.all(
    consultas.map(tolerante(async consulta => {
      const resultados = await buscarAnimeTMDB(consulta);
      debugLog("[Vidrift] Consulta TMDB", { consulta, resultados });
      return resultados;
    }))
  );
  const resultadoTv = series.find(resultados => resultados.length);
  if (resultadoTv) return resultadoTv;

  const globales = await Promise.all(
    consultas.map(tolerante(async consulta => {
      const resultados = await buscarTMDBGlobal(consulta);
      debugLog("[Vidrift] Consulta TMDB global", { consulta, resultados });
      return resultados;
    }))
  );

  return globales.find(resultados => resultados.length) || [];
}

function detectarTemporadaDesdeAnimeId(id) {
  const slug = String(id || "").toLowerCase();
  const ordinales = {
    first: 1, primera: 1, primer: 1,
    second: 2, segunda: 2, segundo: 2,
    third: 3, tercera: 3, tercero: 3,
    fourth: 4, cuarta: 4, cuarto: 4,
    fifth: 5, quinta: 5, quinto: 5,
    sixth: 6, sexta: 6, sexto: 6,
    seventh: 7, septima: 7, séptima: 7,
    eighth: 8, octava: 8, octavo: 8,
    ninth: 9, novena: 9, noveno: 9,
    tenth: 10, decima: 10, décima: 10
  };
  const romanos = {
    i: 1, ii: 2, iii: 3, iv: 4, v: 5,
    vi: 6, vii: 7, viii: 8, ix: 9, x: 10
  };
  const patrones = [
    /(?:^|-)(\d+)(?:st|nd|rd|th)-(?:season|temporada)(?:-|$)/,
    /(?:^|-)(?:season|temporada)-(\d+)(?:-|$)/,
    /(?:^|-)(\d+)-(?:season|temporada)(?:-|$)/,
    /(?:^|-)(?:s|t)-(\d+)(?:-|$)/,
    /(?:^|-)(?:s|t)(\d+)(?:-|$)/,
    /(?:^|-)(?:season|temporada)(\d+)(?:-|$)/,
    /(?:^|-)dai-(\d+)-ki(?:-|$)/,
    /-r(\d+)(?:-|$)/,
    /(?:^|-)r(\d+)(?:-|$)/
  ];

  for (const patron of patrones) {
    const coincidencia = slug.match(patron);
    const temporada = Number(coincidencia?.[1]);
    if (Number.isInteger(temporada) && temporada > 0) return temporada;
  }

  const marcadorOrdinal = slug.match(/(?:^|-)(first|primera|primer|second|segunda|segundo|third|tercera|tercero|fourth|cuarta|cuarto|fifth|quinta|quinto|sixth|sexta|sexto|seventh|septima|séptima|eighth|octava|octavo|ninth|novena|noveno|tenth|decima|décima)-(?:season|temporada)(?:-|$)/)
    || slug.match(/(?:^|-)(?:season|temporada)-(first|primera|primer|second|segunda|segundo|third|tercera|tercero|fourth|cuarta|cuarto|fifth|quinta|quinto|sixth|sexta|sexto|seventh|septima|séptima|eighth|octava|octavo|ninth|novena|noveno|tenth|decima|décima)(?:-|$)/);
  if (marcadorOrdinal) return ordinales[marcadorOrdinal[1]];

  const marcadorRomano = slug.match(/(?:^|-)(?:season|temporada)-(i|ii|iii|iv|v|vi|vii|viii|ix|x)(?:-|$)/)
    || slug.match(/(?:^|-)(i|ii|iii|iv|v|vi|vii|viii|ix|x)-(?:season|temporada)(?:-|$)/)
    || slug.match(/(?:^|-)(i|ii|iii|iv|v|vi|vii|viii|ix|x)$/);
  if (marcadorRomano) return romanos[marcadorRomano[1]];

  return 1;
}

const cacheVerificacionTemporada = new Map();

async function verificarTemporadaTMDB(tmdbId, temporada) {
  const clave = `${tmdbId}:${temporada}`;
  if (cacheVerificacionTemporada.has(clave)) {
    return cacheVerificacionTemporada.get(clave);
  }

  const url = new URL(`https://api.themoviedb.org/3/tv/${tmdbId}/season/${temporada}`);
  url.searchParams.set("api_key", TMDB_API_KEY);
  url.searchParams.set("language", "en-US");

  try {
    const respuesta = await fetch(url, { headers: { accept: "application/json" } });
    if (!respuesta.ok) {
      cacheVerificacionTemporada.set(clave, false);
      return false;
    }

    const datos = await respuesta.json();
    const existe = Number(datos.season_number) === temporada;
    cacheVerificacionTemporada.set(clave, existe);
    return existe;
  } catch {
    return false;
  }
}

async function resolverTemporadaVidrift(tmdbId, temporadaGuardada) {
  const temporadaDetectada = await resolverTemporadaEfectivaSlug();
  const temporadaManual = Number(temporadaGuardada);
  const temporadaGuardadaValida = Number.isInteger(temporadaManual) && temporadaManual > 0;
  const tieneSufijoTemporada = temporadaDetectada !== 1;

  if (temporadaGuardadaValida && (!tieneSufijoTemporada || temporadaManual === temporadaDetectada)) {
    debugLog("[Vidrift] Temporada recuperada de Firestore", { animeId, tmdbId, temporada: temporadaManual });
    return temporadaManual;
  }

  debugLog("[Vidrift] Temporada detectada desde el slug", { animeId, tmdbId, temporada: temporadaDetectada });

  const existe = await verificarTemporadaTMDB(tmdbId, temporadaDetectada);
  if (!existe) {
    // La web puede repartir en varias temporadas lo que TMDB/Vidrift une en
    // una sola (Jujutsu Kaisen: 3 temporadas aquí, 1 de 59 caps en TMDB).
    // Si la temporada del slug no existe en TMDB, se reproduce desde la
    // temporada 1 sumando los capítulos de las temporadas anteriores.
    if (temporadaDetectada > 1) {
      const offset = await resolverOffsetTemporadaMultiTmdb();
      if (offset !== null) {
        debugLog("[Vidrift] Temporada ausente en TMDB; se usa la temporada base con offset", {
          animeId, tmdbId, temporada: temporadaDetectada, offset
        });
        return 1;
      }
    }
    debugLog("[Vidrift] La temporada detectada no existe en TMDB", { animeId, tmdbId, temporada: temporadaDetectada });
    return temporadaGuardadaValida ? temporadaManual : null;
  }

  debugLog("[Vidrift] Temporada confirmada por TMDB", { animeId, tmdbId, temporada: temporadaDetectada });
  return temporadaDetectada;
}

// --- Temporadas repartidas en la web pero unificadas en TMDB/Vidrift ---
// Algunas series están divididas en varias temporadas en la página pero
// TMDB/Vidrift las trata como una sola (Jujutsu Kaisen: 3 temporadas aquí,
// 1 temporada de 59 caps en TMDB). Cuando la temporada del slug no existe
// en TMDB se reproduce desde la temporada 1 sumando los capítulos de las
// temporadas anteriores: la temporada N, capítulo E local pasa a ser el
// capítulo E + (caps de las temporadas 1..N-1) dentro de la temporada TMDB.

// Capítulos extra que hay que sumar al número de episodio local para
// obtener el episodio real dentro de la temporada unificada de TMDB.
let episodioOffsetTemporadaVidrift = 0;
let promesaOffsetTemporada = null;
const cacheAnimeApi = new Map();

async function consultarAnimeApi(slug) {
  const clave = String(slug || "");
  if (cacheAnimeApi.has(clave)) return cacheAnimeApi.get(clave);

  const promesa = (async () => {
    try {
      const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/anime?id=${encodeURIComponent(clave)}`);
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    }
  })();
  cacheAnimeApi.set(clave, promesa);
  return promesa;
}

const PALABRAS_ORDINAL_TEMPORADA = "first|primera|primer|second|segunda|segundo|third|tercera|tercero|fourth|cuarta|cuarto|fifth|quinta|quinto|sixth|sexta|sexto|seventh|septima|séptima|eighth|octava|octavo|ninth|novena|noveno|tenth|decima|décima";

// Quita el marcador de temporada del final del slug para obtener el anime
// base ("jujutsu-kaisen-2nd-season" -> "jujutsu-kaisen").
function obtenerSlugBaseDeTemporada(id) {
  const slug = String(id || "");
  const patrones = [
    /-\d+(?:st|nd|rd|th)-(?:season|temporada)$/i,
    /-(?:season|temporada)-\d+$/i,
    /-\d+-(?:season|temporada)$/i,
    /-(?:s|t)-\d+$/i,
    /-(?:s|t)\d+$/i,
    /-(?:season|temporada)\d+$/i,
    /-dai-\d+-ki$/i,
    /-r\d+$/i,
    new RegExp(`-(?:${PALABRAS_ORDINAL_TEMPORADA})-(?:season|temporada)$`, "i"),
    new RegExp(`-(?:season|temporada)-(?:${PALABRAS_ORDINAL_TEMPORADA})$`, "i"),
    /-(?:i|ii|iii|iv|v|vi|vii|viii|ix|x)$/i
  ];

  for (const patron of patrones) {
    const base = slug.replace(patron, "");
    if (base && base !== slug) return base;
  }
  return slug;
}

const ORDENES_TEMPORADA_POR_NUMERO = {
  1: ["first", "primera", "primer"],
  2: ["second", "segunda", "segundo"],
  3: ["third", "tercera", "tercero"],
  4: ["fourth", "cuarta", "cuarto"],
  5: ["fifth", "quinta", "quinto"],
  6: ["sixth", "sexta", "sexto"],
  7: ["seventh", "septima", "séptima"],
  8: ["eighth", "octava", "octavo"],
  9: ["ninth", "novena", "noveno"],
  10: ["tenth", "decima", "décima"]
};

function sufijoOrdinalNumero(numero) {
  if (numero === 1) return "1st";
  if (numero === 2) return "2nd";
  if (numero === 3) return "3rd";
  return `${numero}th`;
}

// Genera los slugs candidatos para una temporada intermedia a partir del
// slug base, cubriendo las convenciones más usadas (2nd-season, season-2,
// segunda-temporada, etc.). Se prueban en orden hasta que la API responda.
function generarCandidatosSlugTemporada(slugBase, temporada) {
  const candidatos = [
    `${slugBase}-${sufijoOrdinalNumero(temporada)}-season`,
    `${slugBase}-season-${temporada}`,
    `${slugBase}-${temporada}-season`,
    `${slugBase}-${temporada}-temporada`,
    `${slugBase}-temporada-${temporada}`,
    `${slugBase}-season${temporada}`,
    `${slugBase}-t${temporada}`,
    `${slugBase}-s${temporada}`
  ];

  for (const palabra of ORDENES_TEMPORADA_POR_NUMERO[temporada] || []) {
    candidatos.push(
      `${slugBase}-${palabra}-season`,
      `${slugBase}-season-${palabra}`,
      `${slugBase}-${palabra}-temporada`,
      `${slugBase}-temporada-${palabra}`
    );
  }

  return [...new Set(candidatos)].filter(slug => slug && slug !== slugBase);
}

// Dos slugs pertenecen a la misma serie si comparten el slug base o uno es
// prefijo del otro. Esto evita mezclar spin-offs o series sin relación que
// aparezcan en el campo relations de la API.
function mismaSerieSlugs(slugA, slugB) {
  const baseA = obtenerSlugBaseDeTemporada(slugA);
  const baseB = obtenerSlugBaseDeTemporada(slugB);
  const esPrefijo = (x, y) => x === y || x.startsWith(`${y}-`) || y.startsWith(`${x}-`);
  return esPrefijo(slugA, slugB) || esPrefijo(baseA, baseB) || esPrefijo(slugA, baseB) || esPrefijo(baseA, slugB);
}

// Solo las entradas de TV cuentan como temporadas: las películas, OVAs y
// especiales quedan fuera aunque compartan la misma serie.
function esTemporadaTvAnime(data) {
  const categoria = String(data?.category || "").toLowerCase();
  if (!categoria) return true;
  return !/(pel[ií]cula|movie|film|ova|ona|especial|special|short|recap|recuento)/.test(categoria);
}

let promesaCadenaTemporadas = null;

// Recorre el campo relations de la API (BFS acotado) y devuelve las
// temporadas de TV de la serie ordenadas por startDate. A diferencia del
// marcador del slug, esto también reconoce temporadas con nombre propio
// (p. ej. "jujutsu-kaisen-shimetsu-kaiyuu-zenpen" = temporada 3).
async function obtenerCadenaTemporadasTv() {
  if (!promesaCadenaTemporadas) {
    promesaCadenaTemporadas = (async () => {
      const visitados = new Set();
      const cola = [animeId];
      const encontrados = new Map();

      while (cola.length && visitados.size < 20) {
        const slug = cola.shift();
        if (visitados.has(slug)) continue;
        visitados.add(slug);

        const datos = await consultarAnimeApi(slug);
        if (!datos) continue;

        const episodios = Array.isArray(datos.episodes) ? datos.episodes.length : 0;
        encontrados.set(slug, {
          slug,
          episodios,
          startDate: datos.startDate || "",
          esTv: esTemporadaTvAnime(datos)
        });

        for (const rel of datos.relations || []) {
          const relSlug = typeof rel?.slug === "string" ? rel.slug : "";
          if (relSlug && !visitados.has(relSlug) && mismaSerieSlugs(animeId, relSlug)) {
            cola.push(relSlug);
          }
        }
      }

      return [...encontrados.values()]
        .filter(nodo => nodo.esTv && nodo.episodios > 0)
        .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)) || a.slug.localeCompare(b.slug));
    })();
  }
  return promesaCadenaTemporadas;
}

let promesaTemporadaEfectiva = null;

// Número de temporada real dentro de la serie: el marcador del slug si lo
// tiene; si no, la posición en la cadena de relations de la API (una
// temporada con nombre propio también cuenta). Devuelve 1 cuando el slug
// es la primera temporada o una serie suelta.
async function resolverTemporadaEfectivaSlug() {
  const detectada = detectarTemporadaDesdeAnimeId(animeId);
  if (detectada > 1) return detectada;
  if (!promesaTemporadaEfectiva) {
    promesaTemporadaEfectiva = (async () => {
      const datos = await consultarAnimeApi(animeId);
      const relaciones = Array.isArray(datos?.relations) ? datos.relations : [];
      if (!relaciones.length) return detectada;

      const nodos = await obtenerCadenaTemporadasTv();
      const posicion = nodos.findIndex(nodo => nodo.slug === animeId);
      // La posición solo cuenta como temporada si la serie usa marcadores
      // reales: sin ellos, un spin-off con subtítulo propio
      // ("dragon-ball-super-beerus") no es una temporada de la serie base.
      const hayMarcadoresTemporada = nodos.some(nodo =>
        nodo.slug !== animeId && obtenerSlugBaseDeTemporada(nodo.slug) !== nodo.slug
      );
      return posicion > 0 && hayMarcadoresTemporada ? posicion + 1 : detectada;
    })();
  }
  return promesaTemporadaEfectiva;
}

// Suma los capítulos de las temporadas 1..N-1 del slug actual usando solo
// la API del backend. Devuelve null si no se puede determinar (así el
// caller conserva el fallo anterior en vez de reproducir un episodio
// equivocado).
async function resolverOffsetTemporadaMultiTmdb() {
  const temporada = await resolverTemporadaEfectivaSlug();
  if (temporada <= 1) {
    episodioOffsetTemporadaVidrift = 0;
    return 0;
  }
  if (!promesaOffsetTemporada) {
    promesaOffsetTemporada = (async () => {
      // Camino principal: la cadena de relations ordena las temporadas
      // reales de la serie, incluidas las que no tienen marcador en el
      // slug. El offset es la suma de capítulos de las temporadas
      // anteriores a la actual.
      const nodos = await obtenerCadenaTemporadasTv();
      const posicion = nodos.findIndex(nodo => nodo.slug === animeId);
      if (posicion > 0) {
        const total = nodos.slice(0, posicion).reduce((acc, nodo) => acc + nodo.episodios, 0);
        episodioOffsetTemporadaVidrift = total;
        debugLog("[Vidrift] Temporada unificada en TMDB (cadena de relations)", {
          animeId, temporada, offset: total
        });
        return total;
      }

      // Respaldo: marcador de temporada en el slug + slugs candidatos.
      const slugBase = obtenerSlugBaseDeTemporada(animeId);
      let total = 0;

      // Temporada 1: el anime base sin sufijo de temporada.
      const datosBase = await consultarAnimeApi(slugBase);
      const capsBase = Array.isArray(datosBase?.episodes) ? datosBase.episodes.length : 0;
      if (!capsBase) {
        debugLog("[Vidrift] Sin episodios para la temporada base", { animeId, slugBase });
        return null;
      }
      total += capsBase;

      // Temporadas intermedias: 2..temporada-1. Se prueban los slugs
      // candidatos generados a partir del slug base hasta que la API
      // devuelva una temporada con episodios.
      for (let k = 2; k < temporada; k++) {
        let caps = 0;
        for (const candidato of generarCandidatosSlugTemporada(slugBase, k)) {
          const datos = await consultarAnimeApi(candidato);
          caps = Array.isArray(datos?.episodes) ? datos.episodes.length : 0;
          if (caps) break;
        }

        if (!caps) {
          debugLog("[Vidrift] No se pudo resolver la temporada intermedia", {
            animeId, slugBase, temporada: k
          });
          return null;
        }
        total += caps;
      }

      episodioOffsetTemporadaVidrift = total;
      debugLog("[Vidrift] Temporada unificada en TMDB", { animeId, temporada, offset: total });
      return total;
    })();
  }
  return promesaOffsetTemporada;
}

async function seleccionarResultadoTMDBParaVidrift(resultados) {
  debugLog("[Vidrift] Seleccionando resultado TMDB", { animeId, resultadosCount: resultados.length });
  const temporadaDetectada = await resolverTemporadaEfectivaSlug();

  // Las verificaciones son independientes: en paralelo el camino "frío"
  // (sin caché TMDB) tarda una sola llamada a TMDB en vez de una por resultado.
  // Las películas no tienen temporadas: se aceptan directamente.
  const intentarConTemporada = async (temporada) => {
    const comprobaciones = await Promise.all(resultados.map(async resultado => {
      const esPelicula = resultado.mediaType === "movie";
      const existe = esPelicula || await verificarTemporadaTMDB(resultado.id, temporada);
      debugLog("[Vidrift] Comprobando resultado TMDB para la temporada", {
        tmdbId: resultado.id,
        titulo: resultado.titulo,
        tituloOriginal: resultado.tituloOriginal,
        temporada,
        existe
      });
      return existe
        ? { ...resultado, tmdbId: resultado.id, tmdbSeason: esPelicula ? 1 : temporada }
        : null;
    }));
    const resultadosValidos = comprobaciones.filter(Boolean);

    if (resultadosValidos.length === 0) return null;

    // Puntuar cada resultado contra el título del anime antes de elegir:
    // sin esto, "Dragon Ball" podía resolver a "Dragon Ball Z" porque
    // ambas tienen temporada 1 y el orden de TMDB favorece a la más
    // popular, no a la que coincide con lo que el usuario pidió.
    for (const resultado of resultadosValidos) {
      resultado.puntuacionTitulo = puntuacionTituloAnime(resultado);
    }
    debugLog("[Vidrift] Candidatos TMDB con puntuación de título", {
      animeId,
      tituloAnime,
      temporada,
      candidatos: resultadosValidos.map(r => ({
        tmdbId: r.id,
        titulo: r.titulo,
        tituloOriginal: r.tituloOriginal,
        popularidad: r.popularidad,
        puntuacion: r.puntuacionTitulo
      }))
    });

    // Agrupar por nombre normalizado
    const gruposPorNombre = new Map();
    for (const resultado of resultadosValidos) {
      const nombreNormalizado = normalizarNombre(resultado.titulo);
      if (!gruposPorNombre.has(nombreNormalizado)) {
        gruposPorNombre.set(nombreNormalizado, []);
      }
      gruposPorNombre.get(nombreNormalizado).push(resultado);
    }

    // Si hay grupos con múltiples resultados del mismo nombre, elegir el más popular de cada grupo
    const mejoresDeCadaGrupo = [];
    for (const [nombre, grupo] of gruposPorNombre) {
      if (grupo.length > 1) {
        // Ordenar por popularidad descendente y tomar el primero
        grupo.sort((a, b) => (b.popularidad || 0) - (a.popularidad || 0));
        debugLog("[Vidrift] Múltiples resultados con mismo nombre, eligiendo el más popular", {
          nombre,
          cantidad: grupo.length,
          seleccionado: grupo[0]
        });
      }
      mejoresDeCadaGrupo.push(grupo[0]);
    }

    // Entre los mejores de cada grupo gana el de mayor coincidencia de
    // título; la popularidad solo desempata. Si todos tienen puntuación 0
    // (título de la web muy distinto al de TMDB) se comporta como antes.
    mejoresDeCadaGrupo.sort((a, b) =>
      (b.puntuacionTitulo || 0) - (a.puntuacionTitulo || 0)
      || (b.popularidad || 0) - (a.popularidad || 0)
    );
    debugLog("[Vidrift] Resultado TMDB elegido", {
      animeId,
      tituloAnime,
      temporada,
      elegido: {
        tmdbId: mejoresDeCadaGrupo[0].tmdbId,
        titulo: mejoresDeCadaGrupo[0].titulo,
        puntuacion: mejoresDeCadaGrupo[0].puntuacionTitulo
      },
      totalCandidatos: mejoresDeCadaGrupo.length
    });
    return { tmdbId: mejoresDeCadaGrupo[0].tmdbId, tmdbSeason: mejoresDeCadaGrupo[0].tmdbSeason, resultado: mejoresDeCadaGrupo[0] };
  };

  let seleccion = await intentarConTemporada(temporadaDetectada);

  // Serie repartida en varias temporadas en la web pero unificada en TMDB:
  // si ningún resultado contiene la temporada del slug, se reintenta con
  // la temporada 1 y los capítulos se reproducen con el offset acumulado.
  if (!seleccion && temporadaDetectada > 1) {
    const offset = await resolverOffsetTemporadaMultiTmdb();
    if (offset !== null) {
      seleccion = await intentarConTemporada(1);
      if (seleccion) {
        debugLog("[Vidrift] Temporada no existe en TMDB; se usa la temporada base con offset", {
          animeId,
          temporada: temporadaDetectada,
          offset
        });
      }
    }
  }

  return seleccion;
}

// En la SPA la URL es /?ver=<slug>&episode=N; en ver.html standalone es
// /ver?id=<slug>&episode=N. Ambas formas están soportadas.
let params = new URLSearchParams(location.search);
let animeId = params.get("id") || params.get("ver");
let episodeNumber = params.get("episode");
let serversParam = params.get("servers"); // "sub" o "dob"

// Algunos proveedores pueden forzar una navegación del documento superior. El
// navegador limpia la consola en ese caso, así que conservamos el último salto
// durante unos segundos y lo restauramos tras la recarga para diagnosticarlo.
const CLAVE_ULTIMO_SALTO_SERVIDOR = "anizen:ultimo-salto-servidor";
try {
  const saltoPendiente = sessionStorage.getItem(CLAVE_ULTIMO_SALTO_SERVIDOR);
  if (saltoPendiente) {
    sessionStorage.removeItem(CLAVE_ULTIMO_SALTO_SERVIDOR);
  }
} catch {
  // sessionStorage puede no estar disponible en navegadores con privacidad estricta.
}

function registrarCambioAutomaticoServidor(detalles) {
  try {
    sessionStorage.setItem(CLAVE_ULTIMO_SALTO_SERVIDOR, JSON.stringify({
      ...detalles,
      fecha: new Date().toISOString()
    }));
    setTimeout(() => sessionStorage.removeItem(CLAVE_ULTIMO_SALTO_SERVIDOR), 15000);
  } catch {
    // No se puede persistir
  }
}

function cancelarFallbackDeCarga() {
  if (loadingTimeout) clearTimeout(loadingTimeout);
  loadingTimeout = null;
}

function programarFallbackDeCarga(reproduccionId, demora, motivo) {
  cancelarFallbackDeCarga();
  loadingTimeout = setTimeout(() => {
    if (reproduccionId === reproduccionActualId) {
      intentarSiguienteServidor(reproduccionId, motivo);
    }
  }, demora);
}

function mostrarEstadoDeServidores(mensaje, limpiarControles = false) {
  videoContenedorGlobal.innerHTML = `<p class='span-carga'>${mensaje}</p>`;
  if (limpiarControles) document.getElementById("controles").innerHTML = "";
}

function ejecutarEnSegundoPlano(promesa, contexto) {
  Promise.resolve(promesa).catch(error => debugLog(`${contexto}:`, error));
}
// En la SPA convive con la sección de detalle: los IDs "-ver" tienen prioridad.
const btnVolverAnime = document.getElementById("btn-volver-anime-ver") || document.getElementById("btn-volver-anime");
if (btnVolverAnime && animeId) {
  btnVolverAnime.href = `/anime?id=${encodeURIComponent(animeId)}`;
}

// Leer preferencia de servidores de localStorage
const serversPreference = localStorage.getItem("serverPreference");

if (animeId) {
  document.title = "AniZen - " + animeId.replaceAll("-", " ") + " - " + (episodeNumber || "");
}

const btnSiguiente = document.getElementById("btn-siguiente-episodio");
const btnAnterior = document.getElementById("btn-anterior-episodio");
const btnSelectorCapitulo = document.getElementById("btn-selector-episodio");
const dropdownCapitulos = document.getElementById("dropdown-capitulos");
const textoAnterior = document.getElementById("texto-anterior");
const textoSiguiente = document.getElementById("texto-siguiente");
const textoSelectorEpisodio = document.getElementById("texto-selector-episodio");
const videoContenedorGlobal = document.getElementById("video");


let miniReproductor = null;
let miniReproductorPausado = false;
let animacionesActivas = [];
let handlerClickMini = null;
let timeoutClickMini = null;

// Al soltar el puntero sin arrastrar se expande el reproductor en
// pointerup; el click que sigue puede caer sobre la noticia/tarjeta que
// queda bajo el dedo una vez restaurada la vista. Se suprime ese único click.
function suprimirProximoClickMini() {
  if (handlerClickMini) {
    document.removeEventListener("click", handlerClickMini, true);
    clearTimeout(timeoutClickMini);
  }
  handlerClickMini = (e) => {
    e.preventDefault();
    e.stopPropagation();
    document.removeEventListener("click", handlerClickMini, true);
    handlerClickMini = null;
    clearTimeout(timeoutClickMini);
  };
  document.addEventListener("click", handlerClickMini, true);
  timeoutClickMini = setTimeout(() => {
    if (handlerClickMini) {
      document.removeEventListener("click", handlerClickMini, true);
      handlerClickMini = null;
    }
  }, 500);
}

const mqMovil = window.matchMedia("(max-width: 600px)");
const mqSinMovimiento = window.matchMedia("(prefers-reduced-motion: reduce)");
const EASING_SUAVE = "cubic-bezier(.22, .8, .25, 1)";

const ICONOS = {
  play: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.4v13.2c0 .8.9 1.3 1.6.8l10-6.6a1 1 0 0 0 0-1.7l-10-6.6A1 1 0 0 0 8 5.4Z" fill="currentColor"/></svg>`,
  pausa: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5.5A1.5 1.5 0 0 1 8.5 4h1A1.5 1.5 0 0 1 11 5.5v13A1.5 1.5 0 0 1 9.5 20h-1A1.5 1.5 0 0 1 7 18.5v-13Zm6 0A1.5 1.5 0 0 1 14.5 4h1A1.5 1.5 0 0 1 17 5.5v13a1.5 1.5 0 0 1-1.5 1.5h-1a1.5 1.5 0 0 1-1.5-1.5v-13Z" fill="currentColor"/></svg>`,
  expandir: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 4h5v5M9 20H4v-5M20 4l-6 6M4 20l6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`,
  cerrar: `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>`
};

function cancelarAnimacionMini() {
  animacionesActivas.forEach((a) => a.cancel());
  animacionesActivas = [];
}

// ---------- Posición del mini reproductor ----------
// Solo hay 4 posiciones: las esquinas. Se guarda el nombre de la esquina
// (no coordenadas) para que al redimensionar se recalcule sola con los
// márgenes y safe-areas actuales. --mini-x/--mini-y son la distancia a
// los bordes derecho/inferior; tarjeta y video derivan de las mismas
// vars, así que moverlas traslada todo el conjunto sin cálculos extra.

const CLAVE_POS_MINI = "azMiniPos";
const MINI_BORDE = 8;
const MINI_BORDE_BOTTOM = 9;
// El header fijo mide 70px: las posiciones superiores (y el arrastre)
// nunca deben meter la tarjeta debajo de él.
const MINI_HEADER_H = 70;
const ESQUINAS_MINI = new Set(["tl", "tr", "bl", "br"]);
let posMini = null;

try {
  const guardada = JSON.parse(localStorage.getItem(CLAVE_POS_MINI) || "null");
  if (guardada && ESQUINAS_MINI.has(guardada.esquina)) {
    posMini = { esquina: guardada.esquina };
  }
} catch {}

function limitesPosicionMini() {
  const el = miniReproductor;
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  const w = el?.offsetWidth || Math.min(510, vw - 40);
  const h = el?.offsetHeight || 108;
  return {
    xMin: MINI_BORDE, xMax: vw - w - MINI_BORDE,
    yMin: MINI_BORDE_BOTTOM, yMax: vh - h - MINI_HEADER_H - MINI_BORDE
  };
}

// Esquina -> offsets --mini-x (desde la derecha) / --mini-y (desde abajo).
function offsetsEsquina(esquina) {
  const lim = limitesPosicionMini();
  return {
    x: (esquina[1] === "l") ? lim.xMax : lim.xMin,
    y: (esquina[0] === "t") ? lim.yMax : lim.yMin
  };
}

function aplicarPosicionMini() {
  if (!posMini?.esquina || !miniReproductor) return;
  const { x, y } = offsetsEsquina(posMini.esquina);
  const estilo = document.documentElement.style;
  // En móvil el ancho ocupa casi toda la pantalla: el horizontal se
  // fuerza al centro para que la tarjeta nunca quede descuadrada.
  // Se mide contra innerWidth (ancho real de pantalla): clientWidth
  // descuenta el scrollbar (~7px por scrollbar-gutter) y eso corría la
  // tarjeta a la izquierda.
  const xMovil = miniReproductor.offsetWidth
    ? (window.innerWidth - miniReproductor.offsetWidth) / 2
    : (window.innerWidth - 24) / 2;
  estilo.setProperty("--mini-x", `${mqMovil.matches ? xMovil : x}px`);
  estilo.setProperty("--mini-y", `${y}px`);
  // --mini-shift-y solo existe para despejar la paginación inferior en
  // móvil; en una esquina superior subiría la tarjeta bajo el header.
  estilo.setProperty("--mini-shift-factor", posMini.esquina[0] === "b" ? "1" : "0");
}

function esquinaDesdeCentro(cx, cy) {
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  return (cy < vh / 2 ? "t" : "b") + (cx < vw / 2 ? "l" : "r");
}

function detectarEsquina() {
  const el = miniReproductor;
  if (!el) return "br";
  return esquinaDesdeCentro(
    el.offsetLeft + el.offsetWidth / 2,
    el.offsetTop + el.offsetHeight / 2
  );
}

function guardarPosicionMini() {
  if (!posMini?.esquina) return;
  try { localStorage.setItem(CLAVE_POS_MINI, JSON.stringify(posMini)); } catch {}
}

window.addEventListener("resize", aplicarPosicionMini);

function animarTransicionVideo(modo) {
  const video = videoContenedorGlobal;
  if (!video || mqSinMovimiento.matches) return;

  cancelarAnimacionMini();
  const esMinimizar = modo === "minimizar";
  const movil = mqMovil.matches;

  // El translate apunta hacia la esquina activa del mini (4 variantes:
  // tl/tr/bl/br). Al minimizar el video VIAJA hacia la esquina (el
  // offset inicial queda del lado contrario, como si saliera del
  // reproductor grande); al expandirse viene DESDE la esquina hacia el
  // reproductor, manteniendo la continuidad entre ambos estados.
  // En móvil el horizontal está bloqueado (la tarjeta va centrada).
  const esquina = posMini?.esquina || "br";
  const signo = esMinimizar ? -1 : 1;
  const distX = movil ? 0 : (esquina[1] === "r" ? 14 : -14) * signo;
  const distY = (esquina[0] === "b" ? 10 : -10) * signo;
  const offsetInicial = `translate3d(${distX}px, ${distY}px, 0)`;

  const opciones = { duration: 160, easing: EASING_SUAVE };

  animacionesActivas = [
    video.animate(
      [{ transform: offsetInicial }, { transform: "translate3d(0, 0, 0)" }],
      { ...opciones, composite: "add" }
    ),
    video.animate([{ opacity: esMinimizar ? 0 : 0.35 }, { opacity: 1 }], opciones)
  ];
}

function cerrarMiniReproductorConDesliz(direccion, inicioX = 0) {
  const video = videoContenedorGlobal?.classList.contains("video--mini") ? videoContenedorGlobal : null;
  const objetivos = [miniReproductor, video].filter(Boolean);

  if (mqSinMovimiento.matches || !objetivos.length) {
    document.documentElement.style.removeProperty("--drag-x");
    cerrarMiniReproductor();
    return;
  }

  cancelarAnimacionMini();
  const ancho = miniReproductor?.offsetWidth || video?.offsetWidth || 400;
  const desplazamiento = `${direccion < 0 ? -(ancho + 40) : ancho + 40}px`;
  const opciones = { duration: 160, easing: "cubic-bezier(.4, 0, 1, 1)", fill: "forwards" };

  animacionesActivas = objetivos.flatMap((el) => {
    el.style.setProperty("transition", "none", "important");
    return [
      el.animate(
        [
          { transform: `translate3d(${inicioX}px, 0, 0)` },
          { transform: `translate3d(${desplazamiento}, 0, 0)` }
        ],
        { ...opciones, composite: "add" }
      ),
      el.animate([{ opacity: 1 }, { opacity: 0 }], opciones)
    ];
  });

  Promise.allSettled(animacionesActivas.map((a) => a.finished)).then(() => {
    cancelarAnimacionMini();
    objetivos.forEach((el) => el.style.removeProperty("transition"));
    document.documentElement.style.removeProperty("--drag-x");
    cerrarMiniReproductor();
  });
}

function actualizarBotonMiniReproductor(pausado) {
  const boton = miniReproductor?.querySelector(".mini-reproductor__play");
  if (!boton) return;
  const etiqueta = pausado ? "Reproducir" : "Pausar";
  boton.innerHTML = pausado ? ICONOS.play : ICONOS.pausa;
  boton.setAttribute("aria-label", etiqueta);
  boton.title = etiqueta;
  boton.setAttribute("aria-pressed", String(pausado));
}

function actualizarControlesMiniReproductor() {
  const botonPlay = miniReproductor?.querySelector(".mini-reproductor__play");
  if (!botonPlay) return;
  botonPlay.hidden = !videoContenedorGlobal?.querySelector('video, iframe[src*="vidrift.net"]');
}

function alternarReproduccionMini() {
  const videoDirecto = videoContenedorGlobal?.querySelector("video");
  // Para el iframe de Vidrift se prefiere el estado real reportado por
  // postMessage; la bandera local solo es el respaldo si aún no llegó.
  const estabaPausado = videoDirecto
    ? videoDirecto.paused
    : (vidriftPausado ?? miniReproductorPausado);
  miniReproductorPausado = !estabaPausado;

  if (videoDirecto) {
    if (miniReproductorPausado) {
      videoDirecto.pause();
    } else {
      videoDirecto.play().catch(() => {
        miniReproductorPausado = true;
        actualizarBotonMiniReproductor(true);
      });
    }
  } else if (ventanaVidriftActiva) {
    vidriftPausado = miniReproductorPausado;
    ventanaVidriftActiva.postMessage(
      { type: miniReproductorPausado ? "vidrift:pause" : "vidrift:play" },
      ORIGEN_VIDRIFT
    );
  }

  actualizarBotonMiniReproductor(miniReproductorPausado);
}

function navegarSpa(destino) {
  if (typeof window.__spaNav === "function") window.__spaNav(destino);
  else window.location.href = destino;
}

function volverAlReproductorDesdeMini() {
  const parametros = new URLSearchParams({ ver: animeId, episode: String(episodioActualIndex || 1) });
  if (modoDoblado) parametros.set("servers", "dob");
  navegarSpa(`/?${parametros}`);
}

function vincularGestosMini(contenedor) {
  let arrastre = null;

  const setTransicionArrastre = (activa) => {
    [contenedor, videoContenedorGlobal].forEach((el) => {
      if (!el) return;
      if (activa) el.style.setProperty("transition", "none", "important");
      else el.style.removeProperty("transition");
    });
  };

  const iniciarArrastre = (e) => {
    // El video solo es arrastrable cuando está en modo mini; en
    // reproductor normal sus controles deben recibir los eventos.
    if (e.currentTarget === videoContenedorGlobal
        && !videoContenedorGlobal.classList.contains("video--mini")) return;
    if (e.target.closest("button") || (e.pointerType === "mouse" && e.button !== 0)) return;
    const objetivo = e.currentTarget;
    objetivo.setPointerCapture(e.pointerId);
    // Primero se congela la transición de snap y se fuerza reflow: si se
    // midiera antes, una animación de esquina en curso haría saltar el
    // elemento al quitarla y el arrastre quedaría desfasado.
    setTransicionArrastre(true);
    void contenedor.offsetWidth;
    // offsetTop/Left ignoran el transform (--mini-shift-y), así que la
    // base del arrastre es la posición de layout real.
    const vw = document.documentElement.clientWidth;
    const vh = window.innerHeight;
    arrastre = {
      id: e.pointerId, x: e.clientX, y: e.clientY, dx: 0, movido: false,
      miniX: vw - (contenedor.offsetLeft + contenedor.offsetWidth),
      miniY: vh - (contenedor.offsetTop + contenedor.offsetHeight)
    };
  };

  const moverArrastre = (e) => {
    if (!arrastre || e.pointerId !== arrastre.id) return;
    const dx = e.clientX - arrastre.x;
    const dy = e.clientY - arrastre.y;
    if (!arrastre.movido && Math.hypot(dx, dy) > 4) arrastre.movido = true;
    if (!arrastre.movido) return;

    const soloVertical = mqMovil.matches;
    if (soloVertical && Math.abs(dx) > Math.abs(dy)) {
      // En móvil no hay desplazamiento horizontal: solo arriba/abajo.
      return;
    }

    const lim = limitesPosicionMini();
    const limitar = (v, min, max) => Math.min(Math.max(v, min), Math.max(min, max));
    arrastre.pos = {
      x: soloVertical ? arrastre.miniX : limitar(arrastre.miniX - dx, lim.xMin, lim.xMax),
      y: limitar(arrastre.miniY - dy, lim.yMin, lim.yMax)
    };
    const estilo = document.documentElement.style;
    estilo.setProperty("--mini-x", `${arrastre.pos.x}px`);
    estilo.setProperty("--mini-y", `${arrastre.pos.y}px`);
    // Mismo criterio que detectarEsquina: en la mitad superior el shift
    // de paginación se anula para no meter la tarjeta bajo el header.
    estilo.setProperty("--mini-shift-factor",
      e.clientY < window.innerHeight / 2 ? "0" : "1");

    // Muestras recientes para detectar el "empuje": si el dedo se
    // suelta con velocidad, el mini vuela a la esquina de ese lado
    // sin necesidad de llegar arrastrando.
    (arrastre.muestras ??= []).push({ x: e.clientX, y: e.clientY, t: e.timeStamp });
    while (arrastre.muestras.length > 1
        && e.timeStamp - arrastre.muestras[0].t > 120) {
      arrastre.muestras.shift();
    }
  };

  // Devuelve la esquina destino de un flick, o null si la velocidad
  // no alcanza. El eje dominante decide; el otro conserva su lado.
  const esquinaPorFlick = (inicio) => {
    const m = inicio.muestras;
    if (!m || m.length < 2) return null;
    const primero = m[0];
    const ultimo = m[m.length - 1];
    const dt = ultimo.t - primero.t;
    if (dt < 30) return null;
    const vx = (ultimo.x - primero.x) / dt;
    const vy = (ultimo.y - primero.y) / dt;
    const VELOCIDAD_FLICK = 0.45; // px/ms ≈ 450 px/s
    // En móvil el eje X está bloqueado: solo cuenta el empuje vertical.
    const soloVertical = mqMovil.matches;
    if ((!soloVertical && Math.hypot(vx, vy) < VELOCIDAD_FLICK)
        || (soloVertical && Math.abs(vy) < VELOCIDAD_FLICK)) return null;
    const actual = posMini?.esquina || detectarEsquina();
    let v = actual[0], h = actual[1];
    // Cada eje con empuje suficiente elige su lado, así un flick en
    // diagonal llega a la esquina correspondiente (p. ej. de arriba a
    // la derecha hacia abajo a la izquierda). Un eje apenas movido
    // conserva el lado actual.
    const UMBRAL_EJE = VELOCIDAD_FLICK * 0.7;
    if (!soloVertical && Math.abs(vx) >= UMBRAL_EJE && Math.abs(vx) >= Math.abs(vy) * 0.5) {
      h = vx > 0 ? "r" : "l";
    }
    if (Math.abs(vy) >= UMBRAL_EJE
        && (soloVertical || Math.abs(vy) >= Math.abs(vx) * 0.5)) {
      v = vy > 0 ? "b" : "t";
    }
    return v + h;
  };

  const finalizarPuntero = (e) => {
    if (!arrastre || e.pointerId !== arrastre.id) return;
    const inicio = arrastre;
    arrastre = null;

    if (e.type === "pointercancel") {
      setTransicionArrastre(false);
      void contenedor.offsetWidth;
      document.documentElement.style.removeProperty("--drag-x");
      return;
    }

    const dx = e.clientX - inicio.x;
    const dy = e.clientY - inicio.y;
    const swipeCerrar = mqMovil.matches
      && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.4;

    if (swipeCerrar) {
      document.documentElement.style.removeProperty("--drag-x");
      cerrarMiniReproductorConDesliz(dx, inicio.dx);
      return;
    }

    setTransicionArrastre(false);
    void contenedor.offsetWidth;
    document.documentElement.style.removeProperty("--drag-x");

    if (inicio.movido) {
      // Snap a la esquina: si hubo "empuje" (flick) va a la esquina
      // de esa dirección; si no, a la más cercana a donde quedó.
      posMini = { esquina: esquinaPorFlick(inicio) || detectarEsquina() };
      aplicarPosicionMini();
      guardarPosicionMini();
    } else {
      suprimirProximoClickMini();
      volverAlReproductorDesdeMini();
    }
  };

  // La tarjeta y el video forman una sola superficie arrastrable:
  // los listeners van en ambos para que el empuje responda desde
  // cualquier punto del mini reproductor.
  [contenedor, videoContenedorGlobal].forEach((el) => {
    if (!el) return;
    el.addEventListener("pointerdown", iniciarArrastre);
    el.addEventListener("pointermove", moverArrastre);
    el.addEventListener("pointerup", finalizarPuntero);
    el.addEventListener("pointercancel", finalizarPuntero);
  });
}

function crearMiniReproductor() {
  if (miniReproductor) return miniReproductor;

  const contenedor = document.createElement("aside");
  contenedor.id = "mini-reproductor";
  contenedor.hidden = true;
  contenedor.setAttribute("aria-label", "Reproductor en curso");
  contenedor.innerHTML = `
    <div class="mini-reproductor__info">
      <strong class="mini-reproductor__titulo"></strong>
      <span class="mini-reproductor__episodio"></span>
    </div>
    <div class="mini-reproductor__acciones">
      <button type="button" class="mini-reproductor__play" aria-label="Pausar" title="Pausar" aria-pressed="false">${ICONOS.pausa}</button>
      <button type="button" class="mini-reproductor__volver" aria-label="Abrir reproductor" title="Abrir reproductor">${ICONOS.expandir}</button>
      <button type="button" class="mini-reproductor__cerrar" aria-label="Cerrar reproductor" title="Cerrar reproductor">${ICONOS.cerrar}</button>
    </div>
  `;

  contenedor.querySelector(".mini-reproductor__play").addEventListener("click", alternarReproduccionMini);
  contenedor.querySelector(".mini-reproductor__volver").addEventListener("click", volverAlReproductorDesdeMini);
  contenedor.querySelector(".mini-reproductor__cerrar").addEventListener("click", cerrarMiniReproductor);

  vincularGestosMini(contenedor);
  document.body.appendChild(contenedor);
  miniReproductor = contenedor;
  return contenedor;
}

(() => {
  let toque = null;
  let disparado = false;

  // Paneles desplegables con scroll propio sobre el reproductor: lista de
  // capítulos, servers y drawer de opciones. Cuando uno está abierto y
  // desplazado, el pull-down debe esperar a que llegue a su cima en vez
  // de disparar el "volver" (o de secuestrar el scroll nativo del panel).
  const PANELES_SCROLL_VER = "#dropdown-capitulos, #controles.lista-servidores, .drawer-preferencias";

  const estaArriba = () => {
    const paginaVer = document.getElementById("PaginaVer");
    const mainVer = document.getElementById("main-ver");
    if (window.scrollY > 2
        || (paginaVer && paginaVer.scrollTop > 2)
        || (mainVer && mainVer.scrollTop > 2)) return false;
    for (const panel of document.querySelectorAll(PANELES_SCROLL_VER)) {
      // Los paneles cerrados quedan con opacity 0 / pointer-events none:
      // su scrollTop residual no debe bloquear el gesto.
      if (getComputedStyle(panel).pointerEvents === "none") continue;
      if (panel.scrollTop > 2) return false;
    }
    return true;
  };

  const dispararAtras = () => {
    disparado = true;
    if (history.length > 1) history.back();
    else navegarSpa(`/?anime=${encodeURIComponent(animeId)}`);
  };

  document.addEventListener("touchstart", (e) => {
    disparado = false;
    if (!document.body.classList.contains("pagina-ver") || !estaArriba()) {
      toque = null;
      return;
    }
    const seccion = e.target.closest("#main-ver > section:first-child");
    // Los paneles (capítulos, servers, opciones) son superficie propia:
    // un swipe que nace dentro de ellos nunca es "volver", aunque el
    // panel esté arriba o no tenga scroll.
    const dentroDePanel = e.target.closest(PANELES_SCROLL_VER);
    toque = seccion && !dentroDePanel && e.touches.length === 1
      ? { x: e.touches[0].clientX, y: e.touches[0].clientY }
      : null;
  }, { passive: true, capture: true });

  document.addEventListener("touchmove", (e) => {
    if (!toque || disparado) return;
    if (!estaArriba()) {
      toque = null;
      return;
    }
    const punto = e.touches[0];
    if (!punto) return;

    const dx = punto.clientX - toque.x;
    const dy = punto.clientY - toque.y;

    if (dy > 14 && Math.abs(dy) > Math.abs(dx) * 1.4) {
      if (e.cancelable) e.preventDefault();
      if (dy > 95) dispararAtras();
    }
  }, { passive: false, capture: true });

  document.addEventListener("touchend", (e) => {
    if (toque && !disparado && estaArriba() && e.changedTouches[0]) {
      const dx = e.changedTouches[0].clientX - toque.x;
      const dy = e.changedTouches[0].clientY - toque.y;
      if (dy > 95 && Math.abs(dy) > Math.abs(dx) * 1.4) dispararAtras();
    }
    toque = null;
  }, { passive: true, capture: true });

  document.addEventListener("touchcancel", () => { toque = null; }, { passive: true });
})();

function restaurarMiniReproductor() {
  if (!videoContenedorGlobal || !miniReproductor) return;

  const estabaEnMini = videoContenedorGlobal.classList.contains("video--mini");
  const puedeAnimar = estabaEnMini && document.body.classList.contains("pagina-ver");

  cancelarAnimacionMini();
  document.getElementById("PaginaVer")?.classList.remove("mini-reproductor-activo");
  document.documentElement.style.removeProperty("--drag-x");
  miniReproductorPausado = false;
  videoContenedorGlobal.classList.remove("video--mini");
  miniReproductor.hidden = true;

  // Sin FLIP: el video ya está en su sitio final; solo un translate
  // corto + fade (unos px) para que la salida del mini no sea brusca.
  if (puedeAnimar) animarTransicionVideo("expandir");
}

function cerrarMiniReproductor() {
  reproduccionActualId++;
  ventanaVidriftActiva = null;
  vidriftPausado = null;
  cambioEpisodioVidriftEnCurso = false;
  saltoOutroVidriftEnCurso = false;
  if (videoContenedorGlobal) videoContenedorGlobal.innerHTML = "";
  episodioCargadoIndex = null;
  actividadVerClave = null;
  limpiarActividadVer();
  restaurarMiniReproductor();
}

function minimizarReproductor() {
  const video = videoContenedorGlobal;
  if (!video?.querySelector("iframe, video")) return false;

  if (pantallaCompletaSimulada) quitarPantallaCompletaSimulada();
  const contenedor = crearMiniReproductor();

  const rectAntes = video.getBoundingClientRect();

  // Primera vez sin posición guardada: se fija en una esquina inferior
  // (las del arrastre son 4, pero el reproductor siempre está arriba en
  // la página, así que elegir por su centro vertical casi siempre daba
  // una esquina superior y el mini aparecía subido). Solo el lado
  // horizontal se deduce de dónde está el reproductor.
  if (!posMini?.esquina) {
    const cx = rectAntes.left + rectAntes.width / 2;
    posMini = {
      esquina: "b" + (cx < document.documentElement.clientWidth / 2 ? "l" : "r")
    };
    guardarPosicionMini();
  }

  document.getElementById("PaginaVer")?.classList.add("mini-reproductor-activo");
  video.classList.add("video--mini");

  // Estado inicial del botón: para <video> se lee paused real; para el
  // iframe de Vidrift se usa lo último reportado y se pide un estado
  // fresco (la respuesta llega por el listener de mensajes y actualiza
  // el botón si hace falta).
  const videoEl = video.querySelector("video");
  miniReproductorPausado = videoEl ? videoEl.paused : (vidriftPausado ?? false);
  actualizarBotonMiniReproductor(miniReproductorPausado);
  actualizarControlesMiniReproductor();
  if (!videoEl && ventanaVidriftActiva) {
    ventanaVidriftActiva.postMessage({ type: "vidrift:get-state" }, ORIGEN_VIDRIFT);
  }

  contenedor.querySelector(".mini-reproductor__titulo").textContent =
    tituloAnime || btnVolverAnime?.textContent || "Reproduciendo";
  contenedor.querySelector(".mini-reproductor__episodio").textContent =
    `Episodio ${episodioActualIndex || episodeNumber || 1}`;

  // Posición de esquina ANTES de mostrar la tarjeta: el primer frame ya
  // sale en su esquina guardada, sin un deslizamiento visible desde la
  // posición por defecto (bottom-right). Con la tarjeta oculta las
  // métricas usan el fallback de limitesPosicionMini; se repite abajo
  // con el ancho real una vez visible.
  aplicarPosicionMini();
  contenedor.hidden = false;
  // El video ya aparece en su esquina final: en vez del "encogido"
  // grande→mini (FLIP con escala) solo hace un translate corto + fade.
  // Las transiciones de posición se pausan para que el WAAPI sea el
  // único movimiento visible.
  const sinTransicionPos = (el) => {
    if (el) el.style.setProperty("transition", "none", "important");
  };
  sinTransicionPos(contenedor);
  sinTransicionPos(video);
  aplicarPosicionMini();
  [contenedor, video].forEach((el) => el?.style.removeProperty("transition"));
  animarTransicionVideo("minimizar");
  return true;
}

// Variable global para capítulos vistos (compartida con refrescarUIEstadoCapitulo)
// Es un espejo del store compartido progreso.js: la fuente de verdad vive
// allí para que anime.js, ver.js e index.js nunca trabajen con copias
// distintas del mismo documento de Firestore.
let capitulosVistosGlobales = [];

// Lee el progreso una sola vez por anime/sesión a través del store. Si el
// estado ya está en memoria —p. ej. se acaba de marcar en la ficha del
// anime— devuelve al instante sin ir a Firestore.
async function asegurarCapitulosVistos(user) {
  const lista = await obtenerVistos(animeId, user);
  if (lista) capitulosVistosGlobales = lista.map(String);
  return capitulosVistosGlobales;
}

// Suscripción al store: cualquier cambio de caps-vistos de este anime
// (hecho aquí o en la ficha del anime) actualiza la copia local y la UI.
let fnVistosSuscripcion = null;
let animeSuscritoProgreso = null;

function asegurarSuscripcionProgreso() {
  if (animeSuscritoProgreso === animeId) return;
  if (fnVistosSuscripcion) desuscribirVistos(animeSuscritoProgreso, fnVistosSuscripcion);
  animeSuscritoProgreso = animeId;
  const animeSuscrito = animeId;
  fnVistosSuscripcion = (vistos) => {
    if (animeSuscrito !== animeId) return;
    capitulosVistosGlobales = vistos.map(String);
    // Marcar el dropdown como obsoleto: se regenera con el estado nuevo
    // la próxima vez que se pida, sin reconstruirlo en cada toggle.
    dropdownGenerado = false;
    actualizarEstadoActivoDropdown();
    refrescarUIEstadoCapitulo();
  };
  suscribirVistos(animeId, fnVistosSuscripcion);
}

// Cache del dropdown generado para evitar regeneraciones innecesarias
let dropdownGenerado = false;

let episodios = [];
// false mientras la lista de episodios no haya llegado de Firestore/API: en
// ese caso cargarVideoDesdeEpisodio puede arrancar Vidrift con un episodio
// mínimo { number } en vez de esperar o consultar la API de episodios.
let episodiosCargados = false;
// true cuando cargarEpisodios() terminó (con o sin episodios). Sirve para
// no ocultar la barra de navegación durante la carga inicial: sin esto la
// barra se esconde y reaparece en cada visita (parpadeo).
let episodiosCargaTerminada = false;
let tituloAnime = (animeId || "").replaceAll("-", " ");
let portadaAnime = '';
let episodioActualIndex = Number.parseInt(episodeNumber, 10);
// Algunas series incluyen el episodio 0 (especial, prólogo, etc.).
if (!Number.isInteger(episodioActualIndex) || episodioActualIndex < 0) {
  episodioActualIndex = 1;
}
let embeds = [];
let bloquearAnuncios = localStorage.getItem("bloquearAnuncios") !== "false";
// Esta preferencia se lee al abrir el reproductor. Vidrift recibe los
// parámetros correspondientes al crear el iframe.
let modoMaratonActivo = localStorage.getItem("modoMaraton") === "true";
// Prioridad: parámetro URL > preferencia localStorage > default (sub)
let preferenciaDoblado = serversParam === "dob" || (serversParam === null && serversPreference === "dob");
// Puede cambiar temporalmente si un episodio solo tiene enlaces en el otro
// idioma; no usarlo como preferencia del usuario dentro de Vidrift.
let modoDoblado = preferenciaDoblado;
let servidorActualIndex = 0;
let loadingTimeout = null;
// Identifica la carga activa para que un timeout/error tardío de un servidor
// anterior no cambie el servidor que el usuario ya seleccionó.
let reproduccionActualId = 0;
let limpiarPreferenciaSubtitulos = null;
// Remueve el listener vidrift:wont-play/progress de la reproducción activa;
// se limpia junto a limpiarPreferenciaSubtitulos al cambiar de servidor.
let limpiarVigilanteFallosVidrift = null;
let ventanaVidriftActiva = null;
// Estado real de pausa del embed de Vidrift (null = desconocido). El botón
// play/pausa del mini lo usa porque en cross-origin no se puede leer
// `paused` del iframe; se alimenta de vidrift:paused/unpaused/state.
let vidriftPausado = null;
let cambioEpisodioVidriftEnCurso = false;
let saltoOutroVidriftEnCurso = false;
let cacheTmdbVidrift = null;
let promesaTmdbVidrift = null;
// documentoAnimeCache ahora usa el caché compartido de cache-animes.js

const CACHE_TTL = 5 * 60 * 1000;
const serverCache = new Map();
let firestoreEnPausaPorCuota = false;

// --- Caché persistida de la asociación TMDB de Vidrift ---
// La resolución (Firestore/TMDB/relations de la API) solo hace falta una
// vez por anime: el resultado se guarda en localStorage y las siguientes
// visitas o cambios de capítulo lo usan sin volver a preguntar a la API.
// `confiable` marca que viene de esta caché: como animeId y la temporada
// efectiva son fijos por página, se puede usar sin revalidar la temporada.
let CLAVE_CACHE_VIDRIFT = animeId ? `vidrift:tmdb:${animeId}` : null;
const CACHE_VIDRIFT_TTL = 7 * 24 * 60 * 60 * 1000;

function persistirCacheTmdbVidrift() {
  if (!CLAVE_CACHE_VIDRIFT || !cacheTmdbVidrift?.tmdbId) return;
  try {
    localStorage.setItem(CLAVE_CACHE_VIDRIFT, JSON.stringify({
      tmdbId: cacheTmdbVidrift.tmdbId,
      tmdbSeason: cacheTmdbVidrift.tmdbSeason,
      mediaType: cacheTmdbVidrift.mediaType,
      temporadaEfectiva: cacheTmdbVidrift.temporadaEfectiva,
      offsetEpisodio: cacheTmdbVidrift.offsetEpisodio,
      tipoVerificado: cacheTmdbVidrift.tipoVerificado === true,
      tituloVerificado: cacheTmdbVidrift.tituloVerificado === true,
      guardadoEn: Date.now()
    }));
  } catch {
    // localStorage puede no estar disponible; la caché en memoria sigue.
  }
}

function cargarCacheTmdbVidriftPersistida() {
  if (!CLAVE_CACHE_VIDRIFT) return;
  try {
    const datos = JSON.parse(localStorage.getItem(CLAVE_CACHE_VIDRIFT) || "null");
    if (!datos?.tmdbId || !datos.tmdbSeason) return;
    if (Date.now() - (Number(datos.guardadoEn) || 0) > CACHE_VIDRIFT_TTL) {
      localStorage.removeItem(CLAVE_CACHE_VIDRIFT);
      return;
    }
    cacheTmdbVidrift = {
      animeId,
      tmdbId: datos.tmdbId,
      tmdbSeason: Number(datos.tmdbSeason) || 1,
      mediaType: datos.mediaType === "movie" ? "movie" : "tv",
      temporadaEfectiva: datos.temporadaEfectiva ?? null,
      offsetEpisodio: Number(datos.offsetEpisodio) || 0,
      tipoVerificado: datos.tipoVerificado === true,
      tituloVerificado: datos.tituloVerificado === true,
      confiable: true
    };
    episodioOffsetTemporadaVidrift = cacheTmdbVidrift.offsetEpisodio;
    // debugLog("[Vidrift] Asociación TMDB restaurada desde caché local", {
    //   animeId,
    //   tmdbId: cacheTmdbVidrift.tmdbId,
    //   temporada: cacheTmdbVidrift.tmdbSeason,
    //   offset: cacheTmdbVidrift.offsetEpisodio
    // });
  } catch {
    // JSON corrupto o storage no disponible: se resuelve por la vía normal.
  }
}

cargarCacheTmdbVidriftPersistida();
let avisoCuotaMostrado = false;

function esErrorDeCuotaFirestore(error) {
  return error?.code === "resource-exhausted" || error?.code === "quota-exceeded";
}

function activarModoApiDirecta(error) {
  if (!esErrorDeCuotaFirestore(error)) return false;

  firestoreEnPausaPorCuota = true;
  if (!avisoCuotaMostrado) {

    avisoCuotaMostrado = true;
  }
  return true;
}

const btnBloquear = document.getElementById("btn-bloquear-anuncios");

// Función helper simple para obtener el número de capítulo
function getNumeroCapitulo(episodio, index) {
  if (episodio && typeof episodio === 'object' && 'number' in episodio) {
    // Convertir a número para evitar problemas de comparación string vs number
    return parseInt(episodio.number, 10);
  }
  // Para arrays simples: detectar si el primer capítulo es 0
  if (episodios.length > 0 && episodios[0] === 0) {
    return index;
  }
  return index + 1;
}

// Posición del episodio dentro de la lista. La navegación (siguiente,
// anterior y maratón) usa la posición y no `number ± 1`, así tolera
// especiales y saltos de numeración (ej. 12 -> 14 sin 13).
function obtenerPosicionEpisodio(numeroEpisodio) {
  const buscado = String(numeroEpisodio);
  let pos = episodios.findIndex(ep => String(ep.number) === buscado);
  if (pos === -1) {
    const num = parseInt(numeroEpisodio, 10);
    pos = episodios.findIndex((ep, idx) => getNumeroCapitulo(ep, idx) === num);
  }
  return pos;
}

// Funciones globales para el selector de capítulos
function generarDropdownCapitulos() {
  if (!dropdownCapitulos || !episodios || episodios.length === 0) return;
  
  if (dropdownGenerado) {
    actualizarEstadoActivoDropdown();
    return;
  }
  
  dropdownCapitulos.innerHTML = "";
  
  const titulo = document.createElement("div");
  titulo.className = "dropdown-titulo";
  const textoTitulo = document.createElement("span");
  textoTitulo.textContent = "Seleccionar episodio";
  const contador = document.createElement("span");
  contador.id = "contador-dropdown";
  contador.className = "dropdown-contador";
  titulo.append(textoTitulo, contador);
  dropdownCapitulos.appendChild(titulo);
  
  const grid = document.createElement("div");
  grid.className = "dropdown-grid";
  
  const capitulosVistosSet = new Set(capitulosVistosGlobales);
  
  grid.addEventListener("click", (e) => {
    if (e.target.tagName === "BUTTON") {
      const numCapitulo = parseInt(e.target.dataset.episode, 10);
      seleccionarCapitulo(numCapitulo);
    }
  });
  
  const fragment = document.createDocumentFragment();
  
  episodios.forEach((episodio, index) => {
    const btn = document.createElement("button");
    const numCapitulo = getNumeroCapitulo(episodio, index);
    btn.textContent = numCapitulo;
    btn.dataset.episode = numCapitulo;
    
    if (numCapitulo === episodioActualIndex) {
      btn.classList.add("activo");
    }
    
    if (capitulosVistosSet.has(String(numCapitulo))) {
      btn.classList.add("visto");
    }
    
    fragment.appendChild(btn);
  });
  
  grid.appendChild(fragment);
  dropdownCapitulos.appendChild(grid);
  dropdownGenerado = true;
}

// Función optimizada para actualizar solo el estado activo sin regenerar todo
function actualizarEstadoActivoDropdown() {
  const grid = dropdownCapitulos.querySelector('.dropdown-grid');
  if (!grid) return;
  
  const capitulosVistosSet = new Set(capitulosVistosGlobales);
  const botones = grid.querySelectorAll('button');
  
  botones.forEach(btn => {
    const numCapitulo = parseInt(btn.dataset.episode);
    btn.classList.toggle('activo', numCapitulo === episodioActualIndex);
    btn.classList.toggle('visto', capitulosVistosSet.has(String(numCapitulo)));
  });
}

function seleccionarCapitulo(numCapitulo) {
  if (numCapitulo === episodioActualIndex) return;
  
  // Actualizar estado
  episodioActualIndex = numCapitulo;
  publicarActividadVerActual();

  // Actualizar URL sin recargar la página (incluyendo el modo actual)
  const newUrl = new URL(window.location);
  newUrl.searchParams.set("episode", numCapitulo);
  newUrl.searchParams.set("servers", modoDoblado ? "dob" : "sub");
  window.history.pushState({}, "", newUrl);
  
  // Cerrar dropdown inmediatamente
  if (dropdownCapitulos) {
    dropdownCapitulos.classList.add("oculto");
  }
  if (btnSelectorCapitulo) {
    btnSelectorCapitulo.classList.remove("open");
  }
  
  sincronizarUINavegacion();
  
  // Cargar el nuevo episodio (async, no bloquea UI)
  cargarVideoDesdeEpisodio(numCapitulo);
  
  // Refrescar estado de visto (async, no bloquea UI)
  refrescarUIEstadoCapitulo();
}

function actualizarNumeroCapitulo() {
  aplicarSEOVer();
  const btnCapElement = document.getElementById("btn-cap");
  if (btnCapElement) {
    btnCapElement.textContent = `Episodio ${episodioActualIndex}`;
  }
  actualizarTextoBotonesNavegacion();
}

function actualizarTextoBotonesNavegacion() {
  const tieneEpisodios = Array.isArray(episodios) && episodios.length > 0;
  // Mientras la lista no haya terminado de cargar no se tocan los
  // textos: episodios=[] es "cargando", no "sin capítulos".
  if (!tieneEpisodios && !episodiosCargaTerminada) return;

  // Sin episodios no hay navegación: textos limpios y dropdown
  // cerrado. El estado desactivado de los botones lo maneja
  // actualizarEstadoBotones().
  if (!tieneEpisodios) {
    if (dropdownCapitulos) {
      dropdownCapitulos.classList.add("oculto");
      btnSelectorCapitulo?.classList.remove("open");
    }
    if (textoAnterior) textoAnterior.textContent = "";
    if (textoSiguiente) textoSiguiente.textContent = "";
    if (textoSelectorEpisodio) textoSelectorEpisodio.textContent = "Episodios";
    return;
  }

  // Misma posición que usa la navegación (botones y maratón): buscar por
  // `number - 1` asumía numeración correlativa y mostraba capítulos
  // equivocados en series con especiales o huecos en la numeración.
  const currentIndex = obtenerPosicionEpisodio(episodioActualIndex);

  // El texto del botón solo se muestra cuando existe el episodio
  // vecino; si no, queda vacío y el botón se ve desactivado.
  const hayAnterior = currentIndex > 0;
  const haySiguiente = currentIndex >= 0 && currentIndex < episodios.length - 1;

  if (textoAnterior && btnAnterior) {
    if (hayAnterior) {
      const epAnterior = episodios[currentIndex - 1];
      const numAnterior = getNumeroCapitulo(epAnterior, currentIndex - 1);
      textoAnterior.textContent = `EP ${numAnterior}`;
    } else {
      textoAnterior.textContent = "";
    }
  }

  if (textoSiguiente && btnSiguiente) {
    if (haySiguiente) {
      const epSiguiente = episodios[currentIndex + 1];
      const numSiguiente = getNumeroCapitulo(epSiguiente, currentIndex + 1);
      textoSiguiente.textContent = `EP ${numSiguiente}`;
    } else {
      textoSiguiente.textContent = "";
    }
  }

  if (textoSelectorEpisodio) {
    textoSelectorEpisodio.textContent = "Episodios";
  }

  // Contador "actual/total" junto al título del dropdown (si ya fue
  // generado; se genera la primera vez que se abre el selector).
  const contadorDropdown = document.getElementById("contador-dropdown");
  if (contadorDropdown) {
    const numActual = currentIndex >= 0 ? currentIndex + 1 : episodioActualIndex;
    contadorDropdown.textContent = `${numActual}/${episodios.length}`;
  }
}

// Unifica las cuatro actualizaciones de UI que se repetían tras cambiar
// de capítulo (selector, botones y dropdown).
function sincronizarUINavegacion() {
  requestAnimationFrame(() => {
    actualizarNumeroCapitulo();
    actualizarEstadoBotones();
    generarDropdownCapitulos();
    actualizarTextoBotonesNavegacion();
  });
}

// Funcionalidad del selector de capítulos
if (btnSelectorCapitulo && dropdownCapitulos) {
  // Toggle del dropdown
  btnSelectorCapitulo.addEventListener("click", (e) => {
    e.stopPropagation();
    // Cerrar otros dropdowns
    setServidoresDesplegados(false);
    setPreferenciasDesplegadas(false);
    // El dropdown se genera una sola vez: al abrirlo se repintan las clases
    // "visto"/"activo" desde capitulosVistosGlobales, que ya está en memoria.
    actualizarEstadoActivoDropdown();
    dropdownCapitulos.classList.toggle("oculto");
    btnSelectorCapitulo.classList.toggle("open");
  });
}


if (btnBloquear) {
  actualizarEstadoSwitch(btnBloquear, bloquearAnuncios);
}

btnBloquear?.addEventListener("click", () => {
  bloquearAnuncios = !bloquearAnuncios;
  localStorage.setItem("bloquearAnuncios", String(bloquearAnuncios));
  actualizarEstadoSwitch(btnBloquear, bloquearAnuncios);
  const servidorActivoBtn = document.querySelector("#controles .servidor-activo");
  if (embeds.length && servidorActivoBtn) {
    const botonesServidor = Array.from(document.querySelectorAll("#controles button"));
    const indiceServidorActivo = botonesServidor.indexOf(servidorActivoBtn);
    if (indiceServidorActivo !== -1) {
      mostrarVideo(embeds[indiceServidorActivo], servidorActivoBtn);
    }
  }
});
// Variable global para controlar el idioma

// Los controles de opciones son switches: .activo pinta el estado y
// aria-checked lo expone a lectores de pantalla.
function actualizarEstadoSwitch(btn, activo) {
  if (!btn) return;
  btn.classList.toggle("activo", activo);
  btn.setAttribute("aria-checked", String(activo));
}

// Evento para el botón de cambio de servidores
const btnCambioServers = document.getElementById("btn-cambio-servers");
if (btnCambioServers) {
  // La etiqueta es fija ("Doblado"): el switch ya indica el estado.
  // Si el botón arranca deshabilitado (aún no se sabe si hay doblado),
  // el switch no se pinta activo hasta que se confirme.
  actualizarEstadoSwitch(btnCambioServers, modoDoblado && !btnCambioServers.disabled);
  
  btnCambioServers.addEventListener("click", function() {
    modoDoblado = !modoDoblado;
    preferenciaDoblado = modoDoblado;
    actualizarEstadoSwitch(this, modoDoblado);
    
    // Guardar preferencia en localStorage
    localStorage.setItem("serverPreference", modoDoblado ? "dob" : "sub");
    
    // Actualizar URL con el nuevo modo
    const newUrl = new URL(window.location);
    newUrl.searchParams.set("servers", modoDoblado ? "dob" : "sub");
    window.history.pushState({}, "", newUrl);
    
    // Al cambiar de modo, recargamos la vista del episodio actual (usará caché, así que es instantáneo)
    if (typeof episodioActualIndex !== 'undefined' && episodioActualIndex !== null) {
      cargarVideoDesdeEpisodio(episodioActualIndex);
    }
  });
}

// Botón de modo maratón: misma preferencia que el toggle de preferencias.
// Solo recarga el episodio cuando Vidrift es el servidor activo, porque
// autoskip/autonext se envían como parámetros al crear su iframe.
const btnModoMaraton = document.getElementById("btn-modo-maraton");
if (btnModoMaraton) {
  actualizarEstadoSwitch(btnModoMaraton, modoMaratonActivo);

  btnModoMaraton.addEventListener("click", function() {
    modoMaratonActivo = !modoMaratonActivo;
    localStorage.setItem("modoMaraton", String(modoMaratonActivo));
    actualizarEstadoSwitch(this, modoMaratonActivo);

    const servidorActivo = embeds[servidorActualIndex];
    if (servidorActivo?.vidrift) {
      cargarVideoDesdeEpisodio(episodioActualIndex);
    }
  });
}

// Modo cine: mismo interruptor que en Preferencias, ahora dentro del drawer.
const btnModoCine = document.getElementById("btn-modo-cine");
if (btnModoCine) {
  // body.cine se restaura en iniciarVer desde esta misma preferencia.
  actualizarEstadoSwitch(btnModoCine, localStorage.getItem("cineActivo") === "true");

  btnModoCine.addEventListener("click", function() {
    establecerModoCine(!document.body.classList.contains("cine"));
  });
}

// Lista desplegable de servidores: #btn-toggle-servidores pliega/despliega
// #controles, que ahora vive bajo los controles del episodio.
const btnToggleServidores = document.getElementById("btn-toggle-servidores");
const listaServidoresEl = document.getElementById("controles");

function setServidoresDesplegados(desplegado) {
  if (!listaServidoresEl || !btnToggleServidores) return;
  listaServidoresEl.classList.toggle("oculto", !desplegado);
  btnToggleServidores.setAttribute("aria-expanded", String(desplegado));
}

btnToggleServidores?.addEventListener("click", () => {
  // Cerrar otros dropdowns
  if (dropdownCapitulos) {
    dropdownCapitulos.classList.add("oculto");
    btnSelectorCapitulo?.classList.remove("open");
  }
  setPreferenciasDesplegadas(false);
  setServidoresDesplegados(Boolean(listaServidoresEl?.classList.contains("oculto")));
});

// Drawer de preferencias: #btn-toggle-preferencias pliega/despliega
// #drawer-preferencias con los switches de Doblado, Maratón y AdBlock.
const btnTogglePreferencias = document.getElementById("btn-toggle-preferencias");
const drawerPreferenciasEl = document.getElementById("drawer-preferencias");

function setPreferenciasDesplegadas(desplegado) {
  if (!drawerPreferenciasEl || !btnTogglePreferencias) return;
  drawerPreferenciasEl.classList.toggle("oculto", !desplegado);
  btnTogglePreferencias.setAttribute("aria-expanded", String(desplegado));
}

btnTogglePreferencias?.addEventListener("click", () => {
  // Cerrar otros dropdowns
  if (dropdownCapitulos) {
    dropdownCapitulos.classList.add("oculto");
    btnSelectorCapitulo?.classList.remove("open");
  }
  setServidoresDesplegados(false);
  setPreferenciasDesplegadas(Boolean(drawerPreferenciasEl?.classList.contains("oculto")));
});

// Cerrar los menús al hacer clic fuera, igual que el dropdown de capítulos.
document.addEventListener("click", (e) => {
  if (!btnToggleServidores?.contains(e.target) && !listaServidoresEl?.contains(e.target)) {
    setServidoresDesplegados(false);
  }
  if (!btnTogglePreferencias?.contains(e.target) && !drawerPreferenciasEl?.contains(e.target)) {
    setPreferenciasDesplegadas(false);
  }
  if (!btnSelectorCapitulo?.contains(e.target) && !dropdownCapitulos?.contains(e.target)) {
    dropdownCapitulos.classList.add("oculto");
    btnSelectorCapitulo?.classList.remove("open");
  }
});

function actualizarEstadoBotonDoblado(servidores) {
  const btn = document.getElementById("btn-cambio-servers");
  if (!btn) return;

  // Lista vacía = render provisional solo-Vidrift: no hay datos
  // reales de servidores y no debe revertir la preferencia sub/dob.
  if (!servidores?.length) {
    // Mientras tanto, si el botón está deshabilitado el switch no debe
    // mostrar el estado activo (p. ej. preferencia "dob" aún sin confirmar).
    if (btn.disabled) actualizarEstadoSwitch(btn, false);
    return;
  }

  const tienedoblado = servidores.some(s => 
    (s.name || "").toLowerCase().includes("(lat)")
  );

  if (!tienedoblado) {
    btn.disabled = true;
    // Sin doblado el switch queda apagado aunque la preferencia diga "dob":
    // un toggle activo sobre un botón deshabilitado sería contradictorio.
    actualizarEstadoSwitch(btn, false);
    if (modoDoblado) {
      modoDoblado = false;
      const newUrl = new URL(window.location);
      newUrl.searchParams.set("servers", "sub");
      window.history.replaceState({}, "", newUrl);
      // No guardar en localStorage en cambio automático
    }
  } else {
    btn.disabled = false;
    btn.style.opacity = "1";
    btn.style.cursor = "pointer";
    actualizarEstadoSwitch(btn, modoDoblado);
  }
}

import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { db, auth } from "./firebase-login.js";
import { mostrarPildora as mostrarPildoraUtil, crearAnimeCard, observerAnimeCards, scrollFilaUnaTarjeta, scrollContenedorUnaTarjeta, attachWheelScrollHorizontal } from "./utils.js";
import { loadIaRecommendationsIntoGrid, buildFavoritesAnimePrompt, pintarSkeletonsSugerencias, attachSugerenciasInfiniteScroll } from "./ai-recommendations.js";
import { obtenerVistos, fijarVisto, suscribirVistos, desuscribirVistos } from "./progreso.js";
import { abrirPopoverAmigos } from "./amigos-popover.js";
import { publicarActividadVer, limpiarActividadVer } from "./amigos-api.js";
import { obtenerDatosAnimeCache, guardarDatosAnimeCache, invalidarDatosAnimeCache, normalizarDatosAnime } from "./cache-animes.js";

// En la SPA el reproductor es una sección de index: las píldoras de
// acciones async ("Actualizando...", capítulo visto, etc.) que terminan
// después de salir no deben aparecer sobre index. En ver.html standalone
// body siempre tiene la clase pagina-ver.
function mostrarPildora(...args) {
  if (!document.body.classList.contains('pagina-ver')) return;
  mostrarPildoraUtil(...args);
}

// ===== SEO (meta description, canonical, OG, Twitter, JSON-LD) =====
// La página canónica indexable es ver.html; en la SPA (?ver=) estos
// metadatos apuntan a la misma URL para unificar señales.
const SEO_SITE_URL = 'https://ani.zenlite.workers.dev';

const setMetaTag = (attr, key, content) => {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
};

const tituloFormateadoVer = () => {
  const base = (tituloAnime || animeId || '').replaceAll('-', ' ').trim();
  if (!base) return 'Anime';
  return base.charAt(0).toUpperCase() + base.slice(1);
};

function aplicarSEOVer() {
  const titulo = tituloFormateadoVer();
  const ep = Number.isInteger(episodioActualIndex) && episodioActualIndex > 0 ? episodioActualIndex : null;
  const descripcion = ep
    ? `Mira ${titulo} episodio ${ep} online gratis en HD, sin anuncios ni registro, en AniZen.`
    : `Mira ${titulo} online gratis en HD, sin anuncios ni registro, en AniZen.`;
  const descripcionCorta = descripcion.length > 160 ? `${descripcion.slice(0, 157)}...` : descripcion;
  const urlCanonica = `${SEO_SITE_URL}/ver?id=${encodeURIComponent(animeId || '')}${ep ? `&episode=${ep}` : ''}`;
  const urlAnime = `${SEO_SITE_URL}/anime?id=${encodeURIComponent(animeId || '')}`;
  const imagen = portadaAnime || `${SEO_SITE_URL}/icons/ogimagen.png`;

  document.title = `AniZen - ${titulo}${ep ? ` - Episodio ${ep}` : ''} | Anime Online Gratis HD`;

  setMetaTag('name', 'description', descripcionCorta);
  setMetaTag('name', 'robots', 'index, follow');

  setMetaTag('property', 'og:type', 'video.tv_show');
  setMetaTag('property', 'og:url', urlCanonica);
  setMetaTag('property', 'og:title', `${titulo}${ep ? ` - Episodio ${ep}` : ''} | AniZen`);
  setMetaTag('property', 'og:description', descripcionCorta);
  setMetaTag('property', 'og:image', imagen);
  setMetaTag('property', 'og:site_name', 'AniZen');
  setMetaTag('property', 'og:locale', 'es_ES');

  setMetaTag('name', 'twitter:card', 'summary_large_image');
  setMetaTag('name', 'twitter:url', urlCanonica);
  setMetaTag('name', 'twitter:title', `${titulo}${ep ? ` - Episodio ${ep}` : ''} | AniZen`);
  setMetaTag('name', 'twitter:description', descripcionCorta);
  setMetaTag('name', 'twitter:image', imagen);

  let canonical = document.querySelector('link[rel="canonical"]');
  if (!canonical) {
    canonical = document.createElement('link');
    canonical.rel = 'canonical';
    document.head.appendChild(canonical);
  }
  canonical.href = urlCanonica;

  let ld = document.getElementById('seo-jsonld');
  if (!ld) {
    ld = document.createElement('script');
    ld.type = 'application/ld+json';
    ld.id = 'seo-jsonld';
    document.head.appendChild(ld);
  }
  ld.textContent = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'TVEpisode',
    name: `${titulo}${ep ? ` - Episodio ${ep}` : ''}`,
    url: urlCanonica,
    image: imagen,
    description: descripcionCorta,
    inLanguage: 'es',
    partOfSeries: { '@type': 'TVSeries', name: titulo, url: urlAnime },
    ...(ep ? { episodeNumber: ep } : {})
  });
}

const btnCap = document.getElementById("btn-cap");
if (animeId) {
  if (btnVolverAnime) btnVolverAnime.textContent = tituloAnime;
  if (btnCap) btnCap.textContent = `Episodio ${episodioActualIndex}`;
  actualizarNumeroCapitulo();
}

const btnEstadoCapitulo = document.getElementById("btn-estado-episodio");
const textoEstado = document.getElementById("texto-estado-episodio");
let toggleInProgress = false;

async function refrescarUIEstadoCapitulo() {
  const user = localStorage.getItem("userID");
  // Sin sesión, asegurarCapitulosVistos lee el progreso anónimo local.

  let capitulosVistos;
  try {
    capitulosVistos = await asegurarCapitulosVistos(user);
  } catch (error) {
    debugLog("No se pudo leer el progreso de capítulos.", error);
    return;
  }

  // Marcar visto no necesita la lista de episodios: basta el índice actual.
  // Exigirla aquí hacía fallar el guardado cuando Vidrift arrancaba antes
  // de que cargarEpisodios() terminara (o si la lista nunca llegaba).
  if (!Number.isFinite(episodioActualIndex) || episodioActualIndex < 0) {
    debugLog("Índice de episodio inválido.");
    return;
  }

  const episodioId = String(episodioActualIndex);
  const estaVisto = capitulosVistos.includes(episodioId);

  if (!btnEstadoCapitulo || !textoEstado) {
    debugLog("No se encontraron elementos de UI para el estado del capítulo.");
    return;
  }
  estaVisto ? btnEstadoCapitulo.classList.add("visto") : btnEstadoCapitulo.classList.remove("visto");
}

async function toggleYGuardarEstadoCapitulo() {
  if (toggleInProgress) {
    debugLog("Operación de capítulo en progreso; clic ignorado.");
    return;
  }
  const user = localStorage.getItem("userID");
  // Sin sesión el guardado va al progreso anónimo de localStorage.
  if (user) mostrarPildora("Actualizando...", "default");
  toggleInProgress = true;
  // Se captura antes del primer await: el salto automático de capítulo puede
  // ejecutar este guardado en paralelo con cargarVideoDesdeEpisodio, que
  // cambia episodioActualIndex. Sin la captura se marcaría el capítulo nuevo.
  const indiceCapitulo = episodioActualIndex;

  try {
    // Igual que en refrescarUIEstadoCapitulo: la lista de episodios no es
    // requisito para guardar el visto; solo se usa para detectar finalizado.
    if (!Number.isFinite(indiceCapitulo) || indiceCapitulo < 0) {
      debugLog("Índice de episodio inválido.");
      return;
    }

    const episodioId = String(indiceCapitulo);
    const titulo = btnVolverAnime?.textContent || tituloAnime;

    // Estado actual desde el store compartido (memoria o espejo local:
    // normalmente no implica lectura a Firestore).
    const episodiosVistos = await asegurarCapitulosVistos(user);
    const estaVistoActualmente = episodiosVistos.includes(episodioId);
    const nuevoEstadoVisto = !estaVistoActualmente;

    const statusElement = document.getElementById('statuscargado');
    const estadoTexto = statusElement ? statusElement.textContent : '';
    const esFinalizadoPorEstado = (estadoTexto === 'Finalizado' || estadoTexto === 'Concluido');
    // Puede ser 0 si la lista aún no cargó: extrasVistos ya exige > 0.
    const totalEpisodios = episodios?.length || 0;

    try {
      // El store hace la escritura atómica (arrayUnion al marcar,
      // transacción al quitar) y actualiza la caché compartida de forma
      // optimista: anime.js e index.js ven el cambio sin re-leer.
      await fijarVisto(animeId, episodioId, nuevoEstadoVisto, {
        user,
        titulo,
        portada: portadaAnime,
        extrasVistos: (nuevos) => ({
          esFinalizadoPorVistos: nuevoEstadoVisto
            && esFinalizadoPorEstado
            && nuevos.length >= totalEpisodios
            && totalEpisodios > 0
        })
      });

      capitulosVistosGlobales = (await obtenerVistos(animeId, user))?.map(String) || capitulosVistosGlobales;
      dropdownGenerado = false;
      generarDropdownCapitulos();

      mostrarPildora(
        `Episodio ${indiceCapitulo} ${nuevoEstadoVisto ? "Visto" : "Quitado de vistos"}`,
        nuevoEstadoVisto ? "visto" : "eliminado"
      );
    } catch (error) {
      console.error("[ver] Error al guardar estado del capítulo:", error);
      // El store ya revirtió su caché y notificó; refrescar la UI la
      // devuelve al estado real de Firestore.
      await refrescarUIEstadoCapitulo();
    }
  } catch (errorExterno) {
    console.error("[ver] toggle error externo:", errorExterno);
  } finally {
    toggleInProgress = false;
  }
}
// A diferencia del botón, este flujo nunca desmarca un capítulo ya visto.
async function marcarCapituloActualComoVisto() {
  if (toggleInProgress || btnEstadoCapitulo?.classList.contains("visto")) return;

  await toggleYGuardarEstadoCapitulo();
}

// Esperar a que el estado de autenticación esté listo. Sin sesión también
// se refresca: el progreso anónimo vive en localStorage.
document.addEventListener("authStateReady", async (event) => {
  if (!animeId) return;
  try {
    await refrescarUIEstadoCapitulo();
  } catch (error) {
    debugLog("Error al refrescar el estado del capítulo tras authStateReady:", error);
  }
});

btnEstadoCapitulo?.addEventListener("click", async () => {
  if (toggleInProgress) {
    debugLog("Clic ignorado: operación en progreso.");
    return;
  }
  try {
//carga instatanea segun la clase actual 
    const isVisto = btnEstadoCapitulo.classList.contains('visto');
    if (isVisto) {
      btnEstadoCapitulo.classList.remove('visto');
      btnEstadoCapitulo.classList.add('no-visto');
    } else {
      btnEstadoCapitulo.classList.remove('no-visto');
      btnEstadoCapitulo.classList.add('visto');
    }

    await toggleYGuardarEstadoCapitulo();
    await refrescarUIEstadoCapitulo();
  } catch (error) {

  }
});

// Funcionalidad del botón de compartir
const btnShare = document.getElementById("share");
if (btnShare) {
  btnShare.addEventListener("click", async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: document.title,
          text: `Mira ${animeId} - Episodio ${episodioActualIndex}`,
          url: window.location.href
        });
      } else {
        // Fallback para navegadores que no soportan Web Share API
        navigator.clipboard.writeText(window.location.href).then(() => {
          const originalText = btnShare.innerHTML;
          btnShare.innerHTML = '<img src="icons/check-alt.svg" alt="Copiado">';
          setTimeout(() => {
            btnShare.innerHTML = originalText;
          }, 2000);
        });
      }
    } catch (error) {

    }
  });
}

// Botón para enviar el anime actual a un amigo (popover del header)
const btnEnviarAmigo = document.getElementById("enviar-amigo");
if (btnEnviarAmigo && animeId) {
  btnEnviarAmigo.addEventListener("click", () => {
    abrirPopoverAmigos();
  });
}


function escaparHTML(texto) {
  return String(texto ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function urlNoticiaSegura(url) {
  const valor = String(url || "").trim();
  const protocolo = valor.slice(0, valor.indexOf(":") + 1).toLowerCase();
  if (protocolo === "javascript:" || protocolo === "data:") return "";
  return valor;
}

function crearNoticiaHTML(noticia) {
  const tarjeta = document.createElement('a');
  tarjeta.className = 'tarjeta-noticia';
  
  const enlace = urlNoticiaSegura(noticia.enlace || noticia.slug || '');
  tarjeta.href = enlace || '#';
  if (enlace) {
    tarjeta.target = '_blank';
    tarjeta.rel = 'noopener noreferrer';
  }
  
  const imagenSrc = urlNoticiaSegura(noticia.imagenUrl || noticia.image || '');
  const titulo = escaparHTML(noticia.titulo || noticia.title || 'Sin título');
  const fechaOriginal = noticia.fechaAutor || noticia.date || '';
  const fechaFiltrada = fechaOriginal.includes(' por ') 
    ? fechaOriginal.split(' por ')[0] 
    : fechaOriginal;
  
  tarjeta.innerHTML = `
    <img src="${escaparHTML(imagenSrc)}" 
        alt="${titulo}" 
        class="noticia-imagen"
        loading="lazy"
        decoding="async"
        onerror="this.style.display='none'">
    <span class="noticia-titulo">${titulo}</span>
    <p class="noticia-fecha">${escaparHTML(fechaFiltrada || 'Sin fecha')}</p>
  `;

  return tarjeta;
}

function extraerListaNoticias(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== "object") return [];
  if (Array.isArray(payload.noticias)) return payload.noticias;
  if (Array.isArray(payload.data)) return payload.data;
  if (Array.isArray(payload.items)) return payload.items;
  return [];
}

async function manejarNoticias() {
  const contenedorNoticias = document.getElementById('noticias_container');

  if (!contenedorNoticias) return;

  const renderizarNoticias = (noticias) => {
    contenedorNoticias.innerHTML = '';
    noticias.forEach((noticia) => {
      const tarjeta = crearNoticiaHTML(noticia);
      contenedorNoticias.appendChild(tarjeta);
    });
  };

  const cargarDesdeFirestore = async () => {
    try {
      const noticiasRef = doc(db, "noticias", "noticias");
      const docSnap = await getDoc(noticiasRef);

      if (docSnap.exists()) {
        const noticiasFirestore = extraerListaNoticias(docSnap.data()?.noticias);
        if (noticiasFirestore.length) {
          renderizarNoticias(noticiasFirestore);
        }
      }
    } catch (error) {

    }
  };

  const fetchNoticiasAPI = async () => {
    const respuesta = await fetch("https://backend-noticias-anime.onrender.com/api/noticias");
    const payloadAPI = await respuesta.json().catch(() => null);

    if (!respuesta.ok) {
      throw new Error(`API noticias ${respuesta.status}`);
    }

    const noticiasAPI = extraerListaNoticias(payloadAPI);
    if (!noticiasAPI.length) {
      throw new Error('API noticias vacía');
    }

    return noticiasAPI;
  };

  // La API envuelta para que nunca rechace la carrera
  const apiPromise = fetchNoticiasAPI()
    .then((noticias) => ({ noticias }))
    .catch(() => ({ noticias: null }));

  // 1 segundo de espera: si la API responde antes, Firestore no se toca
  const timeoutPromise = new Promise((resolve) =>
    setTimeout(() => resolve({ timeout: true }), 1000)
  );

  const primerResultado = await Promise.race([apiPromise, timeoutPromise]);

  if (!primerResultado.timeout && primerResultado.noticias) {
    // API rápida: render directo, sin leer ni escribir Firestore
    renderizarNoticias(primerResultado.noticias);
  } else {
    // API lenta o fallida: mostrar caché de Firestore mientras tanto
    await cargarDesdeFirestore();

    // Cuando la API responda, actualizar render y Firestore
    const resultadoFinal = await apiPromise;
    if (resultadoFinal.noticias) {
      // La escritura en Firestore la hace el backend cada 5 minutos.
      renderizarNoticias(resultadoFinal.noticias);
    }
  }

  // En pantallas pequeñas la lista es horizontal y la rueda la mueve;
  // en escritorio es vertical y el scroll nativo ya funciona.
  attachWheelScrollHorizontal(contenedorNoticias, () => window.innerWidth <= 1100);

  // Botones de scroll: el eje lo decide el layout (fila <=1100px, columna arriba).
  const noticiasCarousel = contenedorNoticias.closest('.scroll-carousel');
  ['prev', 'next'].forEach(dir => {
    const btn = noticiasCarousel?.querySelector(`.scroll-btn-${dir}`);
    if (btn) btn.onclick = () => scrollContenedorUnaTarjeta(contenedorNoticias, dir);
  });
}

// manejarNoticias() se invoca desde iniciarVer() (una sola vez por sesión).
function filtrarServidores(servidores, solodoblado = false) {
  if (!servidores) return [];
  return servidores.filter(servidor => {
    // Buscamos en 'name' (el de la API original)
    const nombreOriginal = (servidor.name || "").toLowerCase();
    const tieneLat = nombreOriginal.includes('(lat)');
    
    return solodoblado ? tieneLat : !tieneLat;
  });
}

function mapearServidoresApi(servidoresApi) {
  return servidoresApi.map((servidor) => ({
    name: servidor.name || "", // 🔥 NUEVO: Conservamos el nombre original para saber si tiene (Lat)
    type: servidor.type || "", // 🔥 NUEVO: Conservamos el tipo (player, download)
    url: typeof servidor === "string" ? servidor : servidor.url
  }));
}

function reordenarServidores(servidores) {
  if (!servidores || servidores.length === 0) return servidores;

  const zillaPriority = [];
  const jkanimePriority = [];
  const priority = [];
  const other = [];
  const mediafire = [];
  const mp4uploadList = [];

  servidores.forEach(srv => {
    if (!srv?.url) {
      other.push(srv);
      return;
    }

    const url = srv.url.toLowerCase();

    // Zilla-Networks ya no se filtra: el player funciona y tiene la
    // máxima prioridad, por encima de jkanime/jkplayer. La ruta /play/
    // se reescribe a /m3u8/ para obtener el stream directo.
    if (url.includes('zilla-networks.com')) {
      const urlM3u8 = srv.url.replace('/play/', '/m3u8/');
      zillaPriority.push({ ...srv, nombreVisible: "HLS", url: urlM3u8, preferido: true });
    }
    // jkanime/jkplayer con ?e= (/umv?e=, /um?e=, etc.) tiene prioridad máxima.
    else if ((url.includes('jkanime.net') || url.includes('jkplayer')) &&
             url.includes('?e=')) {
      jkanimePriority.push({ ...srv, preferido: true });
    }
    else if (url.includes('yourupload.com/embed/')) {
      priority.push({ ...srv, preferido: true });
    }
    else if (url.includes('mega.nz/')) {
      priority.push({ ...srv, preferido: true });
    }
    else if (url.includes('mdy48tn97.com')) {
      priority.push({ ...srv, preferido: true });
    }
    else if (url.includes('mixdrop.top/e/')) {
      priority.push({ ...srv, preferido: true });
    }
    else if (url.includes('mp4upload.com')) {
      mp4uploadList.push({ ...srv, preferido: true, mp4upload: true });
    }
    else if (url.includes('mediafire.com')) {
      mediafire.push({ ...srv, name: "Descargar" });
    }
    else {
      other.push(srv);
    }
  });

  return [...zillaPriority, ...jkanimePriority, ...priority, ...mp4uploadList, ...other, ...mediafire];
}

// Caché para servidores de episodios desde la API
const cacheServidoresApi = new Map();

async function obtenerServidoresDesdeApi(episodio, idAnime = animeId) {
  const cacheKey = `${idAnime}:${episodio.number}`;
  if (cacheServidoresApi.has(cacheKey)) {
    return cacheServidoresApi.get(cacheKey);
  }

  const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/episode?animeid=${idAnime}&cap=${episodio.number}`);
  if (!res.ok) {
    debugLog(`La API respondió ${res.status} para el capítulo ${episodio.number}.`);
    return null; // Retornar null en lugar de lanzar error
  }

  const data = await res.json();

  if (!data.servidores?.length) {
    cacheServidoresApi.set(cacheKey, []);
    return [];
  }

  const servidoresMapeados = mapearServidoresApi(data.servidores);
  cacheServidoresApi.set(cacheKey, servidoresMapeados);
  return servidoresMapeados;
}

// Las escrituras en datos-animes las hace el backend (la API es la fuente
// de verdad). Estos endpoints requieren sesión; sin usuario se omite la
// persistencia y los datos siguen funcionando vía API/caché.
const ANIME_API_BASE = 'https://backend-animeflv-lite.onrender.com';

async function postAnimeApi(ruta, cuerpo) {
  const user = auth.currentUser;
  if (!user) return { ok: false, status: 0 };
  try {
    const token = await user.getIdToken();
    const res = await fetch(`${ANIME_API_BASE}${ruta}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(cuerpo)
    });
    return { ok: res.ok, status: res.status, data: await res.json().catch(() => null) };
  } catch (error) {
    return { ok: false, status: 0 };
  }
}

async function guardarServidoresEnFirestore(ep, servidores, idAnime = animeId) {
  if (firestoreEnPausaPorCuota) return false;

  // No guardar si los servidores ya existen en el documento cacheado
  const datosCache = idAnime === animeId ? obtenerDatosAnimeCache(animeId) : null;
  if (datosCache?.episodios) {
    const episodioGuardado = datosCache.episodios.find(e => String(e.number) === String(ep.number));
    const servidoresGuardados = episodioGuardado?.servidores || [];
    const yaTieneServidores = servidoresGuardados.length > 0 &&
      servidores.some(s => servidoresGuardados.some(g => sonElMismoServidor(s, g)));
    if (yaTieneServidores) {
      debugLog("[Vidrift] Servidores ya existen en Firestore, omitiendo escritura", {
        animeId: idAnime,
        episode: ep.number
      });
      return true;
    }
  }

  // idAnime explícito: si la llamada quedó en vuelo durante una navegación
  // SPA, animeId global ya apunta a otro anime y escribiríamos los servidores
  // de este episodio en el documento equivocado.
  const resultado = await postAnimeApi('/api/anime/servidores', {
    animeId: idAnime,
    number: ep.number,
    servidores
  });

  // Refrescar la caché local del documento con lo que quedó guardado, solo
  // si esta escritura sigue siendo del anime visible.
  const episodiosNuevos = resultado.data?.episodios;
  if (resultado.ok && Array.isArray(episodiosNuevos) && idAnime === animeId) {
    const cacheActual = obtenerDatosAnimeCache(animeId);
    if (cacheActual) {
      guardarDatosAnimeCache(animeId, { ...cacheActual, episodios: episodiosNuevos });
    }
  }
  return resultado.ok;
}

// El formato viejo guardaba el nombre en `nombre`; el actual usa `name`.
// Se normaliza al leer y al escribir para que Firestore se limpie solo.
function normalizarServidor(servidor) {
  if (servidor?.name === undefined && servidor?.nombre !== undefined) {
    const { nombre, ...resto } = servidor;
    return { ...resto, name: nombre };
  }
  return servidor;
}

function obtenerServidoresValidosDeFirestore(animeDatos, episodio) {
  // 🔥 CAMBIO: Buscar por number en lugar de url (ya que url puede estar vacío)
  const episodioGuardado = animeDatos?.episodios?.find(e => String(e.number) === String(episodio.number));
  const servidores = episodioGuardado?.servidores;

  if (!servidores?.length) return [];

  return servidores.map(normalizarServidor);
}

function guardarServidoresEnCache(episodio, servidores, idAnime = animeId) {
  const servidoresOrdenados = reordenarServidores(servidores);
  const cacheKey = `servers_${idAnime}_${episodio.number}`;
  serverCache.set(cacheKey, { data: servidoresOrdenados, time: Date.now() });
  return servidoresOrdenados;
}

function obtenerSiguienteEpisodio(index) {
  const pos = obtenerPosicionEpisodio(index);
  return pos === -1 ? undefined : episodios[pos + 1];
}

async function precargarSiguienteEpisodio(index, datosFirestore = undefined) {
  const siguiente = obtenerSiguienteEpisodio(index);
  if (!siguiente) return;

  const cacheKey = `servers_${animeId}_${siguiente.number}`;
  const cached = serverCache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    siguiente.servidores = cached.data;
    return;
  }

  // La primera lectura ya trae todos los episodios del anime. Reutilizarla evita
  // una petición adicional y deja listo el siguiente capítulo de inmediato.
  const servidoresFirestore = obtenerServidoresValidosDeFirestore(datosFirestore, siguiente);
  if (servidoresFirestore.length) {
    siguiente.servidores = guardarServidoresEnCache(siguiente, servidoresFirestore);
    return;
  }

  // Si Firestore no tiene servidores válidos, conservar la precarga actual desde API.
  const servidores = await sincronizarServidoresConApi(siguiente, datosFirestore);
  if (servidores?.length) {
    siguiente.servidores = servidores;
  }
}

async function sincronizarServidoresConApi(ep, datosFirestore = undefined) {
  // Congelar el anime: esta función encadena varios awaits (Firestore, API) y
  // si el usuario navega a otro anime a mitad, animeId global cambia. Todas
  // las lecturas/escrituras deben seguir apuntando al anime de origen.
  const targetId = animeId;

  // Si no recibimos la lectura inicial, reutilizar la caché del documento
  // y solo consultar Firestore cuando todavía no se haya leído.
  if (!firestoreEnPausaPorCuota) try {
    if (!datosFirestore) {
      datosFirestore = obtenerDatosAnimeCache(animeId);
    }
    if (!datosFirestore) {
      datosFirestore = await obtenerDatosAnimeParaServidores();
    }

    const servidoresFirestore = obtenerServidoresValidosDeFirestore(datosFirestore, ep);
    if (servidoresFirestore.length) {
      return guardarServidoresEnCache(ep, servidoresFirestore, targetId);
    }
  } catch (error) {
    if (!activarModoApiDirecta(error)) {

    }
  }

  // Firestore no tenía servidores válidos: usar el respaldo actual de la API.
  try {
    const servidoresApi = await obtenerServidoresDesdeApi(ep, targetId);
    if (!servidoresApi?.length) {
      return [];
    }

    await guardarServidoresEnFirestore(ep, servidoresApi, targetId);
    return guardarServidoresEnCache(ep, servidoresApi, targetId);
  } catch (error) {

    throw error;
  }
}

async function cargarEpisodios() {
  // Misma guarda que en anime.js: si el usuario navega a otro anime mientras
  // esta carga está en vuelo, no debemos pisar `episodios`, el fondo, el
  // dropdown ni escribir en el documento Firestore del anime nuevo.
  const targetId = animeId;
  const obsoleto = () => targetId !== animeId;

  if (!firestoreEnPausaPorCuota) try {
    // Reutiliza la promesa/caché compartida: la carga temprana de Vidrift
    // pide el mismo documento, así solo se hace una lectura de Firestore.
    const data = await obtenerDatosAnimeParaServidores();
    if (obsoleto()) return [];

    if (data && Object.keys(data).length) {
      tituloAnime = data.titulo || data.title || tituloAnime;
      debugLog("[Vidrift] Título del anime desde Firestore", {
        animeId, slugComoTitulo: animeId?.replaceAll("-", " "), tituloAnime
      });
      portadaAnime = data.portada || data.cover || '';
      publicarActividadVerActual();
      episodios = data.episodios || [];
      episodiosCargados = true;
      aplicarFondoAnime(data);
      if (episodios.length) {
        // Generar dropdown después de cargar episodios
        if (typeof generarDropdownCapitulos === 'function') {
          generarDropdownCapitulos();
        }
        // Actualizar texto de botones de navegación
        actualizarTextoBotonesNavegacion();
        if (episodioCargadoIndex !== episodioActualIndex) {
          await cargarVideoDesdeEpisodio(episodioActualIndex);
        }
        return episodios;
      }
    }
    throw new Error("No hay episodios en Firestore");
  } catch (err) {
    if (!activarModoApiDirecta(err)) {
      debugLog("Error al cargar desde Firestore; se intentará la API.", err);
    }
  }

  try {
    const data = await consultarAnimeApi(animeId);
    if (!data) throw new Error(`API anime no devolvió datos`);
    if (obsoleto()) return [];

    tituloAnime = data.title || tituloAnime;
    debugLog("[Vidrift] Título del anime desde API", {
      animeId, slugComoTitulo: animeId?.replaceAll("-", " "), tituloAnime
    });
    publicarActividadVerActual();
    if (!portadaAnime) portadaAnime = data.cover || data.portada || '';

    // Snapshot local: el callback de la transacción tiene awaits y el global
    // `episodios` puede haber sido reemplazado por otro anime a mitad.
    const episodiosApiNuevos = (data.episodes || []).map(ep => ({ number: ep.number }));
    episodios = episodiosApiNuevos;
    episodiosCargados = true;

    if (!episodios.length) {
      throw new Error("La API no devolvió episodios");
    }

    // Este fallback solo corre cuando el doc de Firestore no tenía
    // episodios (anime nuevo o doc ausente, p. ej. entrada directa por
    // ?ver= sin pasar por la página de anime): avisar al backend para que
    // cree/sincronice datos-animes. Si el doc existía, anime.js ya se
    // encargó de la comparación.
    fetch('https://backend-animeflv-lite.onrender.com/api/anime/guardar', {
      method: 'POST',
      keepalive: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: targetId })
    }).catch(() => {});

    const animeData = {
      cover: data.cover || '',
      banner: data.banner || ''
    };

    aplicarFondoAnime(animeData);

    if (!firestoreEnPausaPorCuota) {
      try {
        // Reutilizar los datos ya leídos por obtenerDatosAnimeParaServidores()
        // para evitar una segunda lectura de Firestore.
        const datosDocumentoPrevio = obtenerDatosAnimeCache(animeId) || await obtenerDatosAnimeParaServidores();
        const episodiosGuardados = datosDocumentoPrevio?.episodios || [];
        const esManual = datosDocumentoPrevio?.manual === true;
        const guardadosPorNumero = new Map(episodiosGuardados.map(ep => [String(ep.number), ep]));
        const episodiosFusionados = episodiosApiNuevos.map(ep => {
          const guardado = guardadosPorNumero.get(String(ep.number));
          if (!guardado) return ep;
          guardadosPorNumero.delete(String(ep.number));
          return {
            ...guardado,
            ...ep,
            ...(Array.isArray(guardado.servidores) && guardado.servidores.length > 0
              ? { servidores: guardado.servidores }
              : {})
          };
        });

        // Solo se conservan capítulos que la API no devolvió si el anime es
        // manual o ese capítulo tiene servidores añadidos a mano; un
        // capítulo fantasma no debe persistir en Firestore ni en /ver.
        const extras = [...guardadosPorNumero.values()].filter(ep =>
          esManual || (Array.isArray(ep.servidores) && ep.servidores.length > 0)
        );
        const episodiosFinais = [...episodiosFusionados, ...extras];

        // Refrescar la caché con lo fusionado para que las funciones
        // siguientes no tengan que volver a leer el documento.
        // Si ya navegamos a otro anime, no tocar globals ni la caché.
        if (!obsoleto() && episodiosFinais) {
          episodios = episodiosFinais;
          recordarDocumentoAnime({
            ...(datosDocumentoPrevio || {}),
            episodios: episodiosFinais,
            titulo: data.title || targetId,
            cover: data.cover || '',
            banner: data.banner || ''
          });
        }
      } catch (error) {
        if (!activarModoApiDirecta(error)) {

        }
      }
    }

    if (obsoleto()) return episodiosApiNuevos;

    // Generar dropdown después de cargar episodios
    if (typeof generarDropdownCapitulos === 'function') {
      generarDropdownCapitulos();
    }
    // Actualizar texto de botones de navegación
    actualizarTextoBotonesNavegacion();
    if (episodioCargadoIndex !== episodioActualIndex) {
      await cargarVideoDesdeEpisodio(episodioActualIndex);
    }
    return episodios;
  } catch (err) {
    throw err;
  }
}

let sugerenciasController = null;
let ultimoIdSugerencias = null;

// Sugerencias generadas por IA a partir del anime actual.
// La sección siempre es visible: el HTML ya trae skeletons de carga.
async function cargarSugerenciasIA() {
  const section = document.getElementById('sugerencias-ver') || document.getElementById('sugerencias');
  const grid = document.getElementById('anime-grid-sugerencias-ver') || document.getElementById('anime-grid-sugerencias');
  if (!section || !grid || !animeId) return;

  if (ultimoIdSugerencias === animeId) {
    console.log('[Lazy] Sugerencias ya cargadas para', animeId, '- skip');
    return;
  }
  ultimoIdSugerencias = animeId;
  console.log('[Lazy] Cargando sugerencias IA de', animeId);
  // Id capturado: animeId es mutable y cambia al navegar, así que los
  // guards isStale deben compararse contra este valor fijo.
  const idSugerencias = animeId;

  if (sugerenciasController) sugerenciasController.abort();
  sugerenciasController = new AbortController();
  const signal = sugerenciasController.signal;

  // Mismo patrón que "Continuar Viendo": botones que desplazan la fila.
  // La rueda no se captura: el scroll vertical sigue moviendo la página.
  ['prev', 'next'].forEach(dir => {
    const btn = section.querySelector(`.scroll-btn-${dir}`);
    if (btn) btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
  });

  const tituloActual = tituloAnime || animeId.replaceAll('-', ' ');
  const prompt = buildFavoritesAnimePrompt([tituloActual], [tituloActual], '', 15);

  // Skeletons de carga en lugar de las tarjetas del anime anterior;
  // loadIaRecommendationsIntoGrid las reemplaza al llegar la respuesta.
  pintarSkeletonsSugerencias(grid, 15);

  await loadIaRecommendationsIntoGrid({
    prompt,
    grid,
    isStale: () => ultimoIdSugerencias !== idSugerencias,
    signal,
    crearAnimeCard,
    observerAnimeCards,
    max: 15,
    // Misma clave que usa la ficha de anime: con el mismo id las
    // sugerencias salen de la caché compartida sin otra llamada.
    cacheKey: idSugerencias
  });

  // Al llegar al borde derecho de la fila se piden 10 más (con skeletons
  // .carga) excluyendo los títulos que ya están visibles.
  attachSugerenciasInfiniteScroll({
    grid,
    favoritos: [tituloActual],
    crearAnimeCard,
    observerAnimeCards,
    isStale: () => ultimoIdSugerencias !== idSugerencias,
    getSignal: () => signal,
    cantidadMas: 10
  });
}
// cargarSugerenciasIA() se invoca desde iniciarVer() por cada anime.

// Noticias y sugerencias IA son secciones al fondo de la página: cargarlas
// al entrar a /ver gastaba llamadas a la API aunque el usuario nunca
// bajara del reproductor. Se difieren con IntersectionObserver y solo se
// piden cuando la sección se acerca al viewport (200px de margen).
// Un observer por margen: rootMargin es por observer, no por target.
const observersLazyVer = new Map();
const callbacksLazyVer = new Map();

function alAcercarSeccionVer(el, callback, margen = 200) {
  if (!el) {
    console.log('[Lazy] Sección no encontrada, callback omitido');
    return;
  }
  callbacksLazyVer.set(el, callback);
  if (typeof IntersectionObserver === 'undefined') {
    console.log('[Lazy] Sin IntersectionObserver, cargando ya');
    callback();
    return;
  }
  if (!observersLazyVer.has(margen)) {
    observersLazyVer.set(margen, new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          console.log('[Lazy] Sección visible, disparando callback');
          callbacksLazyVer.get(entry.target)?.();
        }
      }
    }, { rootMargin: `${margen}px 0px` }));
  }
  observersLazyVer.get(margen).observe(el);
  console.log('[Lazy] Observando sección:', el.id || el.className);

  // Si la sección ya está a la vista al navegar (otro anime con el scroll
  // quieto), el observer no vuelve a disparar: cargar de inmediato. El
  // check va en rAF porque medir síncrono corre con el layout aún sin
  // terminar (imágenes cargando) y marca como visible lo que luego baja
  // del fold. height > 0 evita falsos positivos con display:none.
  requestAnimationFrame(() => {
    const rect = el.getBoundingClientRect();
    if (rect.height > 0 &&
        rect.top < window.innerHeight + margen &&
        rect.bottom > -margen) {
      console.log('[Lazy] Sección ya visible, cargando directo');
      callback();
    } else {
      console.log('[Lazy] Sección fuera de vista, esperando scroll');
    }
  });
}

function programarCargasVer() {
  const contenedorNoticias = document.getElementById('noticias_container');
  alAcercarSeccionVer(contenedorNoticias?.closest('section') || contenedorNoticias, () => {
    if (noticiasVerCargadas) {
      console.log('[Lazy] Noticias ya cargadas, skip');
      return;
    }
    noticiasVerCargadas = true;
    console.log('[Lazy] Cargando noticias...');
    manejarNoticias();
  });

  // Sugerencias con margen mínimo: solo cargan cuando ya casi se ven.
  alAcercarSeccionVer(
    document.getElementById('sugerencias-ver') || document.getElementById('sugerencias'),
    () => {
      console.log('[Lazy] Disparando sugerencias IA para', animeId);
      cargarSugerenciasIA();
    },
    50
  );
}

function aplicarFondoAnime(anime) {
  const bannerUrl = anime.banner;
  const portadaUrl = anime.portada || anime.cover;

  // Si el usuario navegó a otro anime antes de que la imagen terminara de
  // cargar, no pisar el fondo con el banner/portada del anime anterior.
  const targetId = animeId;
  const esVigente = () => targetId === animeId;

  // Función auxiliar para no repetir código al inyectar el CSS
  const aplicarEstilos = (url) => {
    if (url && esVigente()) {
      document.body.style.setProperty('--background-image', `url('${url}')`);
      document.body.classList.add('fondo-animado');
    }
  };

  // Si por alguna razón el banner viene vacío o nulo de origen, aplicamos portada directamente
  if (!bannerUrl) {
    aplicarEstilos(portadaUrl);
    return;
  }

  // Creamos una imagen en memoria para comprobar si el link es accesible
  const img = new Image();

  img.onload = () => {
    // El link es válido y la imagen cargó correctamente
    aplicarEstilos(bannerUrl);
  };

  img.onerror = () => {
    // El link está roto, la imagen no existe o tiene bloqueos de CORS
    debugLog(`Error al cargar el banner ${bannerUrl}; se usa la portada como respaldo.`);
    aplicarEstilos(portadaUrl);
  };

  // Al asignar el src, el navegador intenta descargarla y dispara onload u onerror
  img.src = bannerUrl;
}

// Firestore puede tener el anime, pero no todos sus capítulos (por ejemplo,
// después de limitar las escrituras para proteger la cuota). En ese caso no
// debemos terminar en un 404 local: recuperamos el listado actual desde la API
// y conservamos los servidores que ya estaban disponibles en memoria.
async function recuperarEpisodioFaltanteDesdeApi(numeroEpisodio) {
  // Congelar animeId: esta función reescribe el global `episodios` y el fondo;
  // si la navegación SPA cambió de anime mientras esperaba la API, no debe
  // pisar la lista del anime nuevo.
  const targetId = animeId;
  const obsoleto = () => targetId !== animeId;

  try {
    const data = await consultarAnimeApi(targetId);
    if (!data) {
      throw new Error(`API anime no devolvió datos`);
    }
    if (obsoleto()) return null;

    const episodiosApi = (data.episodes || []).map(ep => ({ number: ep.number }));
    const episodioSolicitado = episodiosApi.find(ep => String(ep.number) === String(numeroEpisodio));

    if (!episodioSolicitado) return null;

    const episodiosLocales = new Map(episodios.map(ep => [String(ep.number), ep]));
    const hayEpisodioNuevo = episodiosApi.some(ep => !episodiosLocales.has(String(ep.number)));
    episodios = episodiosApi.map(ep => {
      const episodioLocal = episodiosLocales.get(String(ep.number));
      return episodioLocal
        ? { ...ep, ...episodioLocal }
        : ep;
    });
    episodiosCargados = true;

    if (hayEpisodioNuevo) {
      // El capítulo nuevo puede haber llegado a Firestore con sus servidores;
      // soltar la caché para que la siguiente lectura no use datos viejos.
      invalidarDatosAnimeCache(animeId);
    }

    if (!portadaAnime) portadaAnime = data.cover || data.portada || '';
    aplicarFondoAnime({ cover: data.cover || '', banner: data.banner || '' });
    dropdownGenerado = false;
    generarDropdownCapitulos();
    actualizarTextoBotonesNavegacion();
    return episodioSolicitado;
  } catch (error) {

    return null;
  }
}

// La carga temprana de Vidrift y la de servidores pueden pedir el documento
// al mismo tiempo: una sola promesa por animeId evita dos lecturas de
// Firestore. Un Map (no una promesa única) porque durante la navegación SPA
// pueden coexistir lecturas del anime saliente y del entrante.
const promesasDatosAnime = new Map();

async function obtenerDatosAnimeParaServidores() {
  if (firestoreEnPausaPorCuota) return null;
  const targetId = animeId;
  const cache = obtenerDatosAnimeCache(targetId);
  if (cache) return cache;

  if (!promesasDatosAnime.has(targetId)) {
    promesasDatosAnime.set(targetId, (async () => {
      try {
        const animeDatosSnap = await getDoc(doc(db, "datos-animes", targetId));
        const datos = normalizarDatosAnime(animeDatosSnap.data() || {});
        guardarDatosAnimeCache(targetId, datos);
        if (targetId === animeId) recordarDocumentoAnime(datos);
        return datos;
      } catch (error) {
        activarModoApiDirecta(error);
        return null;
      } finally {
        promesasDatosAnime.delete(targetId);
      }
    })());
  }
  return promesasDatosAnime.get(targetId);
}

function sonElMismoServidor(a, b) {
  return (a.url && a.url === b.url)
    || (a.code && a.code === b.code)
    || (a.name === b.name && a.url === b.url);
}

function combinarServidores(guardados, recibidos) {
  return [...guardados, ...recibidos.filter(nuevo =>
    !guardados.some(existente => sonElMismoServidor(existente, nuevo))
  )];
}

function aplicarServidoresDeApi(ep, servidores, mantenerReproduccion) {
  ep.servidores = guardarServidoresEnCache(ep, servidores);
  renderizarServidores(ep.servidores, { mantenerReproduccion });
  // Se persiste la lista cruda: ep.servidores ya pasó por reordenarServidores
  // y lleva campos de presentación (nombreVisible, preferido) y la URL
  // reescrita a /m3u8/ que el backend no espera.
  ejecutarEnSegundoPlano(
    guardarServidoresEnFirestore(ep, servidores),
    "No se pudieron guardar los servidores obtenidos de la API"
  );
}

// Solo la carga más reciente puede pintar servidores. `cargaEpisodio` guarda
// la que está en curso para no recrear el iframe si se pide dos veces seguidas
// el mismo episodio (carga temprana de Vidrift + cargarEpisodios()).
let cargaEpisodioId = 0;
let cargaEpisodio = null; // { indice, promesa }
// Último episodio cargado con éxito: evita que cargarEpisodios() dispare
// una segunda carga del episodio que la carga temprana ya resolvió.
let episodioCargadoIndex = null;

function cargarVideoDesdeEpisodio(index) {
  // ep.number puede llegar como string desde la API/Firestore: sin esta
  // conversión "12" + offset produce "124" en la URL de Vidrift.
  const indice = Number(index);
  if (!Number.isFinite(indice)) return Promise.resolve();
  if (cargaEpisodio?.indice === indice) return cargaEpisodio.promesa;
  const carga = { indice, promesa: null };
  cargaEpisodio = carga;
  carga.promesa = cargarVideoDesdeEpisodioInterno(indice, ++cargaEpisodioId)
    .finally(() => { if (cargaEpisodio === carga) cargaEpisodio = null; });
  return carga.promesa;
}

async function cargarVideoDesdeEpisodioInterno(index, cargaId) {
  // Si el usuario navegó a otro anime (o pidió otro episodio que ya invalidó
  // esta carga) mientras había awaits pendientes, no seguir mutando la UI.
  const targetId = animeId;
  const obsoleto = () => targetId !== animeId || cargaId !== cargaEpisodioId;

  const t0Carga = performance.now();
  const controles = document.getElementById("controles");
  controles.innerHTML = "<span id='cargando-servidores'></span>";
  // La lista arranca plegada: se despliega para mostrar la carga y los
  // servidores del episodio.
  setServidoresDesplegados(false);
  btnCap.textContent = `Episodio ${index}`;

  const tEp = performance.now();
  let ep = episodios.find(ep => String(ep.number) === String(index));
  if (!ep && !episodiosCargados) {
    // La lista de episodios todavía no llegó, pero Vidrift solo necesita el
    // número: arrancamos en paralelo con un episodio mínimo.
    ep = { number: index };
  }
  if (!ep) {
    debugLog(tSalto(), "episodio", index, "no está en la lista, consultando API...");
    ep = await recuperarEpisodioFaltanteDesdeApi(index);
    debugLog(tSalto(), "recuperarEpisodioFaltanteDesdeApi tardó", Math.round(performance.now() - tEp), "ms");
    if (obsoleto()) return;
  }
  if (!ep) {
    // No reemplazar el reproductor ni los controles con una pantalla 404.
    // La ausencia puede ser momentánea mientras se actualiza la API.
    controles.innerHTML = "";
    debugLog("[Reproducción] El episodio no está disponible en la lista actual.", {
      animeId,
      episodio: index
    });
    return;
  }

  episodioActualIndex = index;
  publicarActividadVerActual();
  // En la SPA la URL usa ?ver=; en ver.html standalone usa ?id=.
  const paramAnime = new URLSearchParams(window.location.search).has("ver") ? "ver" : "id";
  history.replaceState(
    {},
    "",
    `${window.location.pathname}?${paramAnime}=${animeId}&episode=${ep.number}&servers=${modoDoblado ? "dob" : "sub"}`
  );

  // Los botones anterior/siguiente y el dropdown reflejan el nuevo episodio
  // de inmediato: la carga de servidores (Firestore/API) puede tardar o
  // fallar y no debe dejar la navegacion con los numeros del episodio viejo.
  sincronizarUINavegacion();

  // Vidrift solo necesita tmdbId + temporada + episodio: no depende de la
  // lista de servidores. Se renderiza de inmediato y el cache, Firestore o
  // la API solo agregan el resto de botones después, sin recargar el iframe.
  renderizarServidores([]);

  // Vidrift ya está reproduciendo: el episodio cuenta como cargado aunque la
  // API de servidores falle después, así cargarEpisodios() no lo recarga.
  episodioCargadoIndex = index;

  const cacheKey = `servers_${animeId}_${ep.number}`;
  const cached = serverCache.get(cacheKey);
  if (cached && Date.now() - cached.time < CACHE_TTL) {
    debugLog(tSalto(), "servers en cache para cap", ep.number);
    renderizarServidores(cached.data, { mantenerReproduccion: true });
    ejecutarEnSegundoPlano(precargarSiguienteEpisodio(index), "No se pudo precargar el siguiente episodio");
    return;
  }
  // debugLog(tSalto(), "cache de servers MISS para cap", ep.number, "edad:", cached ? `${Math.round((Date.now() - cached.time) / 1000)}s` : "nunca");

  let datosFirestore = await obtenerDatosAnimeParaServidores();
  if (obsoleto()) return;
  debugLog(tSalto(), "datos Firestore listos", Math.round(performance.now() - t0Carga), "ms");
  const servidoresFirestore = obtenerServidoresValidosDeFirestore(datosFirestore, ep);
  ejecutarEnSegundoPlano(
    precargarSiguienteEpisodio(index, datosFirestore),
    "No se pudo precargar el siguiente episodio"
  );

  if (servidoresFirestore.length) {
    ep.servidores = guardarServidoresEnCache(ep, servidoresFirestore);
    renderizarServidores(ep.servidores, { mantenerReproduccion: true });
    debugLog(tSalto(), "servidores Firestore renderizados", servidoresFirestore.length);
  } else {
    debugLog(tSalto(), "sin servidores en Firestore, la API solo agregará botones");
  }

  try {
    const tApi = performance.now();
    const servidoresApi = await obtenerServidoresDesdeApi(ep, targetId);
    if (obsoleto()) return;
    debugLog(tSalto(), "API servidores respondió en", Math.round(performance.now() - tApi), "ms");
    if (servidoresApi === null) {
      return ep;
    }

    const servidoresCombinados = combinarServidores(servidoresFirestore, servidoresApi);
    if (servidoresCombinados.length > servidoresFirestore.length) {
      aplicarServidoresDeApi(ep, servidoresCombinados, true);
    }
  } catch (error) {
    debugLog("Error al cargar servidores de la API; Vidrift sigue reproduciendo.", error);
  } finally {
    actualizarEstadoBotones();
  }

  return ep;
}

let animacionInicialCompletada = false;

// Tooltip de los badges de servidor: hover en escritorio, mantén presionado en táctil.
const BADGE_TIPS = {
  hd: "Vidrift: servidor prioritario. Carga rápida, múltiple y estable permitiendo modo maratón.",
  fast: "Servidor recomendado: sin anuncios y con buena calidad.",
  ad: "Puede mostrar una imagen de anuncio al cargar el video.",
  ads: "Requiere desactivar el bloqueador de anuncios (Adblock / uBlock) para funcionar.",
};
let serverTipEl = null;
let serverTipTimer = null;

function posicionarTipServidor(badge) {
  const rect = badge.getBoundingClientRect();
  const below = rect.top < 48;
  serverTipEl.classList.toggle("below", below);
  serverTipEl.style.left = `${rect.left + rect.width / 2}px`;
  serverTipEl.style.width = "120px";
  serverTipEl.style.top = below ? `${rect.bottom + 6}px` : `${rect.top - 6}px`;
}

function mostrarTipServidor(badge) {
  const texto = BADGE_TIPS[badge.dataset.tip];
  if (!texto) return;
  if (!serverTipEl) {
    serverTipEl = document.createElement("div");
    serverTipEl.className = "server-tip";
    document.body.appendChild(serverTipEl);
  }
  serverTipEl.textContent = texto;
  posicionarTipServidor(badge);
  serverTipEl.classList.add("show");
}

function ocultarTipServidor() {
  clearTimeout(serverTipTimer);
  serverTipEl?.classList.remove("show");
}

function renderizarServidores(todosLosServidores, opciones = {}) {
  const servidorAnterior = embeds[servidorActualIndex];
  const mantenerReproduccion = Boolean(opciones.mantenerReproduccion && reproduccionActualId);

  let servidores = filtrarServidores(todosLosServidores, modoDoblado);

  if (!servidores?.length) {
    const modoAlternativo = !modoDoblado;
    const servidoresAlternativos = filtrarServidores(todosLosServidores, modoAlternativo);

    if (servidoresAlternativos.length) {
      modoDoblado = modoAlternativo;
      servidores = servidoresAlternativos;

      const newUrl = new URL(window.location);
      newUrl.searchParams.set("servers", modoDoblado ? "dob" : "sub");
      window.history.replaceState({}, "", newUrl);

      const btn = document.getElementById("btn-cambio-servers");
      if (btn) {
        actualizarEstadoSwitch(btn, modoDoblado);
      }
    }
  }

  const vidriftServer = {
    name: "Vidrift",
    type: "player",
    url: "",
    vidrift: true
  };
  servidores = [vidriftServer, ...servidores];

  embeds = [...servidores];

  const controles = document.getElementById("controles");
  controles.innerHTML = "";
  controles.classList.remove("cargado-otros", "cargado");

  let cantidadBotones = 0;

  embeds.forEach((srv, i) => {
    if ((srv.url?.toLowerCase?.() || "").includes("mediafire.com")) return;

    const btn = document.createElement("button");
    btn.dataset.serverIndex = i;

    const nombre = document.createElement("span");
    nombre.className = "server-name";
    nombre.textContent = nombreVisibleServidor(srv, i);
    btn.appendChild(nombre);

    const badge = document.createElement("span");
    badge.className = "server-badge";
    if (srv.vidrift) {
      badge.classList.add("hd");
    } else if (srv.mp4upload) {
      badge.classList.add("ad");
      badge.textContent = "AD";
    } else if (srv.preferido) {
      badge.classList.add("fast");
      badge.textContent = "HD";
    } else {
      badge.classList.add("ads");
      badge.textContent = "ADS";
    }
    badge.dataset.tip = srv.vidrift ? "hd" : srv.mp4upload ? "ad" : srv.preferido ? "fast" : "ads";
    badge.addEventListener("mouseenter", () => mostrarTipServidor(badge));
    badge.addEventListener("mouseleave", ocultarTipServidor);
    badge.addEventListener("touchstart", () => {
      serverTipTimer = setTimeout(() => {
        mostrarTipServidor(badge);
        // Si el tooltip llegó a mostrarse, soltar el dedo no debe cambiar de servidor.
        badge.closest("button")?.addEventListener("click", (e) => {
          e.preventDefault();
          e.stopPropagation();
        }, { once: true, capture: true });
      }, 350);
    }, { passive: true });
    ["touchend", "touchcancel", "touchmove"].forEach(ev =>
      badge.addEventListener(ev, ocultarTipServidor, { passive: true })
    );
    btn.appendChild(badge);

    btn.onclick = () => {
      mostrarVideo(srv, btn);
      // El menú se cierra al elegir servidor.
      setServidoresDesplegados(false);
    };
    controles.appendChild(btn);
    cantidadBotones++;
  });

  const servidorDescarga = servidores.find(srv => (srv.url?.toLowerCase?.() || "").includes("mediafire.com"));
  const btnDescargar = document.getElementById("descargar");
  const botonesContainer = document.querySelector(".buttons-container");
  if (btnDescargar && botonesContainer) {
    if (servidorDescarga) {
      btnDescargar.href = servidorDescarga.url;
      btnDescargar.hidden = false;
      botonesContainer.classList.add("con-descarga");
    } else {
      btnDescargar.hidden = true;
      btnDescargar.removeAttribute("href");
      botonesContainer.classList.remove("con-descarga");
    }
  }

  if (cantidadBotones > 0) {
    controles.classList.add("cargado");

    const firstPlayable = embeds.find(s => !s.url?.toLowerCase?.().includes("mediafire.com"));
    let indexInEmbeds = embeds.indexOf(firstPlayable || embeds[0]);

    if (mantenerReproduccion) {
      if (servidorAnterior?.vidrift) {
        indexInEmbeds = embeds.findIndex(servidor => servidor.vidrift);
      } else if (servidorAnterior?.url) {
        indexInEmbeds = embeds.findIndex(servidor => servidor.url === servidorAnterior.url);
      }
      if (indexInEmbeds < 0) indexInEmbeds = servidorActualIndex;
    }

    servidorActualIndex = indexInEmbeds;
    const buttonToSelect = controles.querySelector(`button[data-server-index="${indexInEmbeds}"]`) || controles.querySelector("button");

    if (mantenerReproduccion) {
      buttonToSelect?.classList.add("servidor-activo");
    } else {
      mostrarVideo(embeds[indexInEmbeds], buttonToSelect);
    }
  } else {
    videoContenedorGlobal.innerHTML = "No se encontraron botones de servidor.";
  }

  if (cantidadBotones > 1) {
    embeds.forEach((srv, i) => {
      const btn = controles.querySelector(`button[data-server-index="${i}"]`);
      if (!btn) return;
      if (srv.vidrift) {
        btn.classList.add("prefer", "vidrift");
      } else if (srv.preferido) {
        btn.classList.add("prefer");
      }
    });

    if (!animacionInicialCompletada && controles.querySelector(".servidor-activo")) {
      void controles.offsetHeight;
      animacionInicialCompletada = true;
    }
    controles.classList.add("cargado-otros");
  }

  actualizarEstadoBotonDoblado(todosLosServidores);
}

const controles = document.getElementById("controles");

function nombreServidorDesdeUrl(url, fallback) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, "").split(".")[0];
    return host ? host.charAt(0).toUpperCase() + host.slice(1) : fallback;
  } catch {
    return fallback;
  }
}

function nombreBaseServidor(srv) {
  return srv?.nombreVisible
    || nombreServidorDesdeUrl(srv?.url, "")
    || String(srv?.name || "").split(" ")[0];
}

function nombreVisibleServidor(srv, indice) {
  const base = nombreBaseServidor(srv);
  if (!base) return `Servidor ${indice + 1}`;

  // Si el mismo nombre aparece varias veces en embeds, se numera por orden:
  // el primero queda igual y los siguientes llevan " 2", " 3", etc.
  const lista = Array.isArray(embeds) ? embeds : [];
  const baseNormalizada = base.toLowerCase();
  let apariciones = 0;
  for (let i = 0; i < lista.length; i++) {
    const otro = nombreBaseServidor(lista[i]);
    if (otro.toLowerCase() === baseNormalizada) {
      apariciones++;
      if (i === indice) break;
    }
  }
  return apariciones > 1 ? `${base} ${apariciones}` : base;
}

async function esEnlaceValidoMega(fileId) {
  debugLog("Verificando si el enlace de Mega es válido.", fileId);
  try {
    const response = await fetch('https://g.api.mega.co.nz/cs', {
      method: 'POST',
      body: JSON.stringify([{ a: 'g', p: fileId }])
    });

    const data = await response.json();

    // Si Mega responde con un entero negativo (ej. -9), el archivo no existe
    if (Array.isArray(data) && typeof data[0] === 'number' && data[0] < 0) {
      return false;
    }

    return true;
  } catch (e) {
    return false;
  }
}

// La caché solo es válida para la temporada efectiva del slug actual: un
// slug sin marcador puede ser una temporada posterior de la serie (p. ej.
// "shimetsu-kaiyuu-zenpen") y un tmdbSeason=1 cacheado no debe reproducir
// el episodio 1 de la temporada unificada sin el offset correspondiente.
function cacheTmdbEsValida(temporadaEfectiva) {
  return cacheTmdbVidrift?.animeId === animeId
    && Boolean(cacheTmdbVidrift?.tmdbId)
    && cacheTmdbVidrift.temporadaEfectiva === temporadaEfectiva;
}

function guardarCacheTmdbVidrift(
  tmdbId,
  tmdbSeason,
  mediaType,
  temporadaEfectiva = null,
  offsetEpisodio = 0,
  tipoVerificado = true,
  persistir = true,
  tituloVerificado = false
) {
  cacheTmdbVidrift = {
    animeId,
    tmdbId,
    tmdbSeason: Number(tmdbSeason) > 0 ? Number(tmdbSeason) : detectarTemporadaDesdeAnimeId(animeId),
    mediaType: mediaType === "movie" ? "movie" : "tv",
    temporadaEfectiva,
    offsetEpisodio,
    tipoVerificado,
    tituloVerificado,
    confiable: true
  };
  if (persistir) persistirCacheTmdbVidrift();
}

function recordarDocumentoAnime(datos) {
  if (!datos) return;
  guardarDatosAnimeCache(animeId, datos);
  // La portada también alimenta el poster del embed de Vidrift; se toma del
  // documento en cuanto llega, antes de que termine cargarEpisodios().
  if (!portadaAnime) {
    portadaAnime = datos.portada || datos.cover || '';
  }
}

// Algunos enlaces llegan con el ID numérico de TMDB directamente en `id`
// (por ejemplo, /ver?id=671&episode=1). Buscar el texto "671" como título
// nunca encuentra una coincidencia útil; Vidrift puede usar ese ID de forma
// directa incluso si Firestore y la API del catálogo no están disponibles.
function obtenerTmdbIdDirectoDesdeAnimeId() {
  const id = String(animeId || "").trim();
  return /^\d+$/.test(id) && Number(id) > 0 ? Number(id) : null;
}

// La asociación ya guardada por el catálogo contiene todo lo necesario para
// construir la URL del embed. Se usa antes de las validaciones de temporada,
// que son útiles para casos especiales pero no deberían retrasar el primer
// byte de Vidrift en los títulos normales.
async function obtenerAsociacionTmdbInicial() {
  // La caché local ya contiene el offset calculado: no hay que tocar la red
  // para una visita repetida del mismo anime.
  if (cacheTmdbVidrift?.animeId === animeId && cacheTmdbVidrift?.tmdbId && cacheTmdbVidrift.confiable) {
    episodioOffsetTemporadaVidrift = cacheTmdbVidrift.offsetEpisodio || 0;
    debugLog("[Vidrift] Ruta rápida: asociación desde caché local", {
      animeId, tituloAnime, tmdbId: cacheTmdbVidrift.tmdbId,
      temporada: cacheTmdbVidrift.tmdbSeason, mediaType: cacheTmdbVidrift.mediaType
    });
    return cacheTmdbVidrift;
  }

  const animeDatos = obtenerDatosAnimeCache(animeId) || await obtenerDatosAnimeParaServidores();
  const tmdbId = Number(animeDatos?.tmdbId);
  if (!Number.isInteger(tmdbId) || tmdbId <= 0) {
    debugLog("[Vidrift] Ruta rápida: Firestore no tiene tmdbId; se resolverá por TMDB", {
      animeId, tituloAnime
    });
    return null;
  }
  debugLog("[Vidrift] Ruta rápida: asociación desde Firestore", {
    animeId,
    tituloAnime,
    tituloGuardado: animeDatos?.titulo || animeDatos?.title || null,
    tmdbId,
    tmdbSeason: animeDatos?.tmdbSeason,
    tmdbMediaType: animeDatos?.tmdbMediaType
  });

  const mediaType = animeDatos.tmdbMediaType === "movie" ? "movie" : "tv";
  if (mediaType === "movie") {
    return { tmdbId, tmdbSeason: 1, mediaType };
  }

  const tmdbSeason = Number(animeDatos.tmdbSeason);
  if (!Number.isInteger(tmdbSeason) || tmdbSeason <= 0) return null;

  // Una temporada que el catálogo y el slug identifican igual no necesita
  // esperar la validación completa. Los casos que TMDB unifica (offset) se
  // dejan al flujo avanzado para no arrancar con un capítulo incorrecto.
  const temporadaDelSlug = detectarTemporadaDesdeAnimeId(animeId);
  if (temporadaDelSlug > 1 && tmdbSeason === 1) return null;

  return { tmdbId, tmdbSeason, mediaType };
}

// Un ID numérico puede apuntar a una serie o a una película. Se consultan
// ambos recursos concretos, no el buscador de títulos. Si TMDB no responde,
// se conserva TV como intento de última instancia para que Vidrift siga
// mostrando su propio estado en vez de sustituir el iframe.
async function resolverTipoDirectoParaVidrift(tmdbId) {
  const existe = ruta => consultarTMDB(ruta, {}).then(() => true).catch(() => false);
  const [esTv, esPelicula] = await Promise.all([
    existe(`tv/${tmdbId}`),
    existe(`movie/${tmdbId}`)
  ]);

  if (esTv) return { mediaType: "tv", verificado: true };
  if (esPelicula) return { mediaType: "movie", verificado: true };
  return { mediaType: "tv", verificado: false };
}

// Los espacios de IDs de película y serie en TMDB son independientes: el
// mismo número puede existir en ambos (p. ej. 671 = una serie y Harry
// Potter). Por eso no basta con que /movie/{id} exista: el título tiene
// que coincidir con el del anime. Si no, el "match" es solo un ID
// compartido y un fallo temporal de Vidrift cambiaría la serie por una
// película ajena.
function tokensTituloComparable(titulo) {
  return String(quitarSufijoTemporada(titulo) || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/\b(?:19|20)\d{2}\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .split(/\s+/)
    .filter(palabra => palabra
      && !/^(?:the|a|an|el|la|los|las|un|una|movie|pelicula|film|ova|ona|temporada|season|capitulo|episode)$/.test(palabra));
}

function titulosCoinciden(a, b) {
  const tokensA = new Set(tokensTituloComparable(a));
  const tokensB = new Set(tokensTituloComparable(b));
  if (!tokensA.size || !tokensB.size) return false;
  if (tokensA.size !== tokensB.size) return false;
  for (const token of tokensA) {
    if (!tokensB.has(token)) return false;
  }
  return true;
}

// Devuelve los datos de /movie/{id} solo si su título se corresponde con
// el anime que se está reproduciendo; null en cualquier otro caso.
async function obtenerPeliculaTmdbCoincidente(tmdbId) {
  try {
    const pelicula = await consultarTMDB(`movie/${tmdbId}`, {});
    const tituloPelicula = pelicula?.title || pelicula?.original_title || "";
    const candidatos = [tituloAnime, animeId?.replaceAll("-", " ")];
    const coincide = candidatos.some(candidato => titulosCoinciden(candidato, tituloPelicula));
    debugLog("[Vidrift] Verificación de película alternativa", {
      animeId, tmdbId, tituloPelicula, coincide
    });
    return coincide ? pelicula : null;
  } catch {
    return null;
  }
}

async function resolverDatosTmdbVidrift() {
  if (promesaTmdbVidrift) return promesaTmdbVidrift;

  promesaTmdbVidrift = (async () => {
    const tmdbIdDirecto = obtenerTmdbIdDirectoDesdeAnimeId();
    if (tmdbIdDirecto) {
      // Las cachés previas no tenían `tipoVerificado`; se recalculan una vez
      // para poder corregir el caso en que el ID numérico sea una película.
      if (
        cacheTmdbVidrift?.animeId === animeId
        && Number(cacheTmdbVidrift.tmdbId) === tmdbIdDirecto
        && cacheTmdbVidrift.tipoVerificado
      ) {
        episodioOffsetTemporadaVidrift = 0;
        return cacheTmdbVidrift;
      }

      const { mediaType, verificado } = await resolverTipoDirectoParaVidrift(tmdbIdDirecto);
      episodioOffsetTemporadaVidrift = 0;
      guardarCacheTmdbVidrift(tmdbIdDirecto, 1, mediaType, 1, 0, verificado);
      debugLog("[Vidrift] Usando el ID numérico de la URL directamente.", {
        animeId,
        tmdbId: tmdbIdDirecto,
        mediaType,
        verificado,
        temporada: 1,
        episodio: episodioActualIndex
      });
      return cacheTmdbVidrift;
    }

    let temporadaEfectivaPromesa = null;
    const obtenerTemporadaEfectiva = () => {
      temporadaEfectivaPromesa ??= resolverTemporadaEfectivaSlug();
      return temporadaEfectivaPromesa;
    };

    // Búsqueda TMDB + selección por similitud de título (ver
    // seleccionarResultadoTMDBParaVidrift). Devuelve la selección o un
    // objeto { error }.
    const buscarAsociacionTmdb = async () => {
      debugLog("[Vidrift] Buscando el anime en TMDB.", tituloAnime);
      const resultados = await buscarAnimeTMDBConRespaldo(tituloAnime);
      debugLog("[Vidrift] Resultados de búsqueda TMDB", { animeId, tituloAnime, resultados });

      if (!resultados?.length) {
        debugLog("[Vidrift] No se encontraron resultados en TMDB.");
        return { error: "TMDB no encontró resultados para el anime" };
      }

      const seleccion = await seleccionarResultadoTMDBParaVidrift(resultados);
      if (!seleccion) {
        debugLog("[Vidrift] Ningún resultado de TMDB contiene la temporada solicitada.", {
          animeId,
          temporada: await obtenerTemporadaEfectiva()
        });
        return { error: "TMDB no devolvió una coincidencia con la temporada solicitada" };
      }
      debugLog("[Vidrift] Resultado TMDB seleccionado", {
        animeId,
        titulo: seleccion.resultado?.titulo,
        puntuacion: seleccion.resultado?.puntuacionTitulo,
        tmdbId: seleccion.tmdbId,
        temporada: seleccion.tmdbSeason
      });
      return seleccion;
    };

    const guardarAsociacionTmdb = async (seleccion) => {
      const temporadaEfectiva = await obtenerTemporadaEfectiva();
      guardarCacheTmdbVidrift(
        seleccion.tmdbId,
        seleccion.tmdbSeason,
        seleccion.resultado?.mediaType,
        temporadaEfectiva,
        episodioOffsetTemporadaVidrift,
        true,
        true,
        true
      );

      // No guardar si la asociación ya existe en el documento cacheado
      const datosCache = obtenerDatosAnimeCache(animeId);
      if (datosCache?.tmdbId === seleccion.tmdbId &&
          datosCache?.tmdbSeason === seleccion.tmdbSeason &&
          datosCache?.tmdbMediaType === seleccion.resultado?.mediaType) {
        debugLog("[Vidrift] Asociación TMDB ya existe en Firestore, omitiendo escritura", {
          animeId,
          tmdbId: seleccion.tmdbId,
          tmdbSeason: seleccion.tmdbSeason
        });
        return cacheTmdbVidrift;
      }

      ejecutarEnSegundoPlano(
        postAnimeApi('/api/anime/tmdb', {
          id: animeId,
          tmdbId: seleccion.tmdbId,
          tmdbSeason: seleccion.tmdbSeason,
          tmdbMediaType: seleccion.resultado?.mediaType || "tv"
        }),
        "No se pudo guardar la asociación TMDB en Firestore"
      );
      return cacheTmdbVidrift;
    };

    // Una asociación guardada (caché o Firestore) solo se reemplaza cuando
    // la búsqueda TMDB encuentra un título estrictamente mejor. Así se
    // corrigen entradas antiguas erróneas ("dragon-ball" -> "Dragon Ball
    // Z") sin romper fichas cuyo nombre difiere del de TMDB: en ese caso
    // la búsqueda tampoco encuentra nada mejor y se conserva la guardada.
    const mejorarAsociacionSiConviene = async (guardada) => {
      // Los IDs numéricos de la URL ya se resolvieron arriba y los slugs
      // numéricos no tienen título comparable.
      if (/^\d+$/.test(String(animeId || ""))) return null;

      const puntuacionGuardada = await puntuacionTituloAsociacionTmdb(guardada.tmdbId, guardada.mediaType);
      debugLog("[Vidrift] Puntuación de título de la asociación guardada", {
        animeId,
        tituloAnime,
        slugComoTitulo: animeId?.replaceAll("-", " "),
        tmdbId: guardada.tmdbId,
        mediaType: guardada.mediaType,
        puntuacion: puntuacionGuardada
      });
      // -1 = no se pudo verificar (error de red): se conserva.
      // 4 = coincidencia exacta de título: no hay nada mejor posible.
      if (puntuacionGuardada === -1 || puntuacionGuardada === 4) return null;

      const seleccion = await buscarAsociacionTmdb();
      const puntuacionBusqueda = seleccion && !seleccion.error
        ? (seleccion.resultado?.puntuacionTitulo || 0)
        : -1;
      debugLog("[Vidrift] Comparación título guardado vs búsqueda TMDB", {
        animeId,
        puntuacionGuardada,
        puntuacionBusqueda
      });
      return puntuacionBusqueda > puntuacionGuardada ? seleccion : null;
    };

    // Caché ya resuelta (memoria o localStorage): animeId y temporada
    // efectiva son fijos por página, así que no hace falta volver a
    // consultar Firestore/TMDB ni la cadena de relations de la API.
    // Esto evita que cambiar de capítulo dispare otra resolución lenta.
    // Excepción: entradas antiguas sin `tituloVerificado` se comprueban
    // una vez contra TMDB por si se guardaron con el título equivocado.
    if (cacheTmdbVidrift?.animeId === animeId && cacheTmdbVidrift?.tmdbId && cacheTmdbVidrift.confiable) {
      if (cacheTmdbVidrift.tituloVerificado !== true) {
        const reemplazo = await mejorarAsociacionSiConviene({
          tmdbId: cacheTmdbVidrift.tmdbId,
          mediaType: cacheTmdbVidrift.mediaType
        });
        if (reemplazo) {
          debugLog("[Vidrift] La búsqueda TMDB encontró un título mejor; se reemplaza la asociación cacheada.", {
            animeId,
            anterior: { tmdbId: cacheTmdbVidrift.tmdbId, temporada: cacheTmdbVidrift.tmdbSeason },
            nuevo: { tmdbId: reemplazo.tmdbId, temporada: reemplazo.tmdbSeason }
          });
          return await guardarAsociacionTmdb(reemplazo);
        }
        cacheTmdbVidrift.tituloVerificado = true;
        persistirCacheTmdbVidrift();
      }
      episodioOffsetTemporadaVidrift = cacheTmdbVidrift.offsetEpisodio || 0;
      debugLog("[Vidrift] Asociación TMDB resuelta desde caché (memoria/localStorage)", {
        animeId,
        tituloAnime,
        tmdbId: cacheTmdbVidrift.tmdbId,
        temporada: cacheTmdbVidrift.tmdbSeason,
        mediaType: cacheTmdbVidrift.mediaType,
        offset: cacheTmdbVidrift.offsetEpisodio
      });
      return cacheTmdbVidrift;
    }

    const temporadaEfectiva = await obtenerTemporadaEfectiva();
    if (cacheTmdbEsValida(temporadaEfectiva)) {
      // El offset forma parte de la temporada unificada: restaurarlo para
      // que el episodio de Vidrift sea el correcto aunque venga de caché.
      episodioOffsetTemporadaVidrift = cacheTmdbVidrift.offsetEpisodio || 0;
      return cacheTmdbVidrift;
    }

    // La carga inicial puede haber pedido el mismo documento para crear el
    // iframe. Reutilizarlo aquí evita la carrera en la que la marca de
    // "consultado" hacía que la validación acabara buscando de nuevo en TMDB.
    const animeDatos = obtenerDatosAnimeCache(animeId) || await obtenerDatosAnimeParaServidores();
    if (animeDatos?.tmdbId) {
      const esPelicula = animeDatos.tmdbMediaType === "movie";
      debugLog("[Vidrift] ID de TMDB encontrado en Firestore", {
        animeId,
        tituloAnime,
        slugComoTitulo: animeId?.replaceAll("-", " "),
        tituloGuardado: animeDatos.titulo || animeDatos.title || null,
        tmdbId: animeDatos.tmdbId,
        tmdbSeason: animeDatos.tmdbSeason,
        tmdbMediaType: animeDatos.tmdbMediaType
      });

      // Misma verificación que con la caché: si el tmdbId guardado no es
      // una coincidencia exacta de título, solo se cambia cuando la
      // búsqueda TMDB ofrece un candidato estrictamente mejor.
      const reemplazo = await mejorarAsociacionSiConviene({
        tmdbId: Number(animeDatos.tmdbId),
        mediaType: esPelicula ? "movie" : "tv"
      });
      if (reemplazo) {
        debugLog("[Vidrift] Firestore tenía una asociación débil; se usa la mejor de TMDB.", {
          animeId,
          anterior: { tmdbId: animeDatos.tmdbId, temporada: animeDatos.tmdbSeason },
          nuevo: { tmdbId: reemplazo.tmdbId, temporada: reemplazo.tmdbSeason }
        });
        return await guardarAsociacionTmdb(reemplazo);
      }

      const tmdbSeason = esPelicula ? 1 : await resolverTemporadaVidrift(animeDatos.tmdbId, animeDatos.tmdbSeason);
      if (!tmdbSeason) return null;
      guardarCacheTmdbVidrift(animeDatos.tmdbId, tmdbSeason, animeDatos.tmdbMediaType, temporadaEfectiva, episodioOffsetTemporadaVidrift, true, true, true);
      if (!esPelicula && Number(animeDatos.tmdbSeason) !== tmdbSeason) {
        // No guardar si la temporada ya está actualizada en el cache
        if (obtenerDatosAnimeCache(animeId)?.tmdbSeason !== tmdbSeason) {
          ejecutarEnSegundoPlano(
            postAnimeApi('/api/anime/tmdb', { id: animeId, tmdbSeason }),
            "No se pudo actualizar la temporada TMDB en Firestore"
          );
        }
      }
      debugLog("[Vidrift] ID recuperado de Firestore", {
        animeId,
        tmdbId: animeDatos.tmdbId,
        temporada: tmdbSeason,
        episodio: episodioActualIndex
      });
      return cacheTmdbVidrift;
    }
    if (animeDatos) {
      debugLog("El documento de Firestore no tiene tmdbId.");
    }

    const seleccion = await buscarAsociacionTmdb();
    if (!seleccion || seleccion.error) {
      return seleccion;
    }

    return await guardarAsociacionTmdb(seleccion);
  })()
    .catch(error => {
      debugLog("No se pudo cargar Vidrift; se probará el siguiente servidor.", error);
      return { error: "Error al consultar Firestore o TMDB para Vidrift" };
    })
    .finally(() => {
      promesaTmdbVidrift = null;
    });

  return promesaTmdbVidrift;
}

// Con fs=parent el fullscreen vive en #video, que no se destruye al cambiar
// de reproductor: el navegador mantiene el estado y no hay nada que capturar
// ni restaurar entre capítulos.
function elementoEnPantallaCompleta() {
  return document.fullscreenElement || document.webkitFullscreenElement || null;
}

function solicitarPantallaCompleta(elemento) {
  const metodo = elemento?.requestFullscreen || elemento?.webkitRequestFullscreen;
  if (!metodo) throw new Error("requestFullscreen no está disponible");
  return metodo.call(elemento);
}

function salirDePantallaCompleta() {
  if (document.exitFullscreen) return document.exitFullscreen();
  return document.webkitExitFullscreen?.();
}

function soportaPantallaCompletaContenedor() {
  const videoDiv = videoContenedorGlobal;
  return !!(videoDiv?.requestFullscreen || videoDiv?.webkitRequestFullscreen);
}

// Navegadores sin Fullscreen API en elementos (iPhone Safari) no pueden poner
// #video en fullscreen real: se simula con position:fixed vía la clase
// video-fs-simulado. Nunca se usa como fallback de un requestFullscreen
// rechazado: eso dejaba el contenedor sin borde sin estar en pantalla.
let pantallaCompletaSimulada = false;

function aplicarPantallaCompletaSimulada() {
  pantallaCompletaSimulada = true;
  document.documentElement.classList.add("video-fs-simulado", "video-pantalla-completa");
}

function quitarPantallaCompletaSimulada() {
  pantallaCompletaSimulada = false;
  document.documentElement.classList.remove("video-fs-simulado");
  manejarCambioPantallaCompleta();
}

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && pantallaCompletaSimulada) {
    quitarPantallaCompletaSimulada();
  }
});

function esDispositivoMovil() {
  return window.matchMedia("(pointer: coarse)").matches;
}

const manejarCambioPantallaCompleta = () => {
  const elemento = elementoEnPantallaCompleta();
  const videoDiv = videoContenedorGlobal;
  // Marca <html> mientras #video (o su contenido) ocupa la pantalla para que
  // el CSS quite el gutter del scrollbar y el borde del reproductor.
  const enPantallaVideo = pantallaCompletaSimulada || (!!elemento && videoDiv && (elemento === videoDiv || videoDiv.contains(elemento)));
  document.documentElement.classList.toggle("video-pantalla-completa", enPantallaVideo);
  // En móvil se bloquea la orientación en horizontal mientras dure la
  // pantalla completa; al salir se libera.
  if (enPantallaVideo && esDispositivoMovil()) {
    try {
      screen.orientation?.lock?.("landscape")?.catch(() => {});
    } catch {
      // Pantallas sin Screen Orientation API: se queda en vertical.
    }
  } else {
    screen.orientation?.unlock?.();
  }
  enviarEstadoFullscreenVidrift();
};

["fullscreenchange", "webkitfullscreenchange", "mozfullscreenchange", "MSFullscreenChange"]
  .forEach(evento => document.addEventListener(evento, manejarCambioPantallaCompleta));

// Con fs=parent Vidrift delega el fullscreen a la página: el objetivo es
// #video, que no se destruye al cambiar de episodio, así el salto automático
// de capítulo conserva la pantalla completa sin necesitar un nuevo gesto.
function enviarEstadoFullscreenVidrift() {
  if (!ventanaVidriftActiva) return;
  const videoDiv = videoContenedorGlobal;
  const elemento = elementoEnPantallaCompleta();
  const on = pantallaCompletaSimulada || (!!elemento && videoDiv.contains(elemento));
  ventanaVidriftActiva.postMessage(
    { type: "vidrift:fullscreen-state", on },
    ORIGEN_VIDRIFT
  );
}

async function manejarFullscreenVidrift(solicitar) {
  const videoDiv = videoContenedorGlobal;
  if (solicitar) {
    if (elementoEnPantallaCompleta() || pantallaCompletaSimulada) return;
    if (soportaPantallaCompletaContenedor()) {
      try {
        await solicitarPantallaCompleta(videoDiv);
      } catch (error) {
        // Si el anuncio de Vidrift consumió el gesto, el navegador rechaza
        // requestFullscreen: se avisa al player del estado real y el
        // siguiente clic vuelve a intentarlo.
        debugLog("[Vidrift] requestFullscreen rechazado", error?.message || error);
      }
      enviarEstadoFullscreenVidrift();
      return;
    }
    // Sin Fullscreen API en elementos (iPhone): fullscreen simulado con
    // CSS fijo sobre #video.
    aplicarPantallaCompletaSimulada();
    enviarEstadoFullscreenVidrift();
    return;
  }
  if (pantallaCompletaSimulada) {
    quitarPantallaCompletaSimulada();
    enviarEstadoFullscreenVidrift();
    return;
  }
  const elemento = elementoEnPantallaCompleta();
  if (elemento && videoDiv.contains(elemento)) {
    try {
      await salirDePantallaCompleta();
    } catch {
      // El usuario ya pudo haber salido con Esc; no hay nada que hacer.
    }
  }
  enviarEstadoFullscreenVidrift();
}

function esFuenteVideoDirecta(url) {
  return /\.(?:mp4|m3u8)(?:\?|$)/i.test(url);
}

// Vidrift marca cada fuente interna como "failed" cuando no tiene nada que
// reproducir. Si todas quedan en ese estado el embed muestra "This one won't
// play right now" y ninguna guarda de carga lo detecta: el iframe ya cargó
// bien y el timeout de 12 s se canceló en su evento load.
function vidriftAgotoSusFuentes(data) {
  const servidores = data?.servers;
  return Array.isArray(servidores)
    && servidores.length > 0
    && servidores.every(servidor => servidor?.state === "failed");
}

function crearVideoDirecto(url, reproduccionId) {
  const video = document.createElement("video");
  video.src = url;
  video.controls = true;
  video.autoplay = true;
  video.width = "100%";
  video.height = "100%";
  video.style.maxHeight = "80vh";
  video.onerror = () => {
    if (reproduccionId === reproduccionActualId) {
      intentarSiguienteServidor(reproduccionId, "El archivo de vídeo no se pudo reproducir");
    }
  };

  return video;
}

function crearIframeServidor(url, reproduccionId) {
  const iframe = document.createElement("iframe");
  iframe.src = url;
  iframe.width = "100%";
  iframe.height = "100%";
  iframe.style.border = "none";
  iframe.allow = "fullscreen";
  iframe.scrolling = "no";
  if (bloquearAnuncios) iframe.sandbox = "allow-scripts allow-same-origin allow-forms allow-presentation";

  iframe.onerror = () => {
    if (reproduccionId === reproduccionActualId) {
      intentarSiguienteServidor(reproduccionId, "El iframe del servidor produjo un error");
    }
  };
  iframe.onload = () => {
    if (reproduccionId === reproduccionActualId) {
      cancelarFallbackDeCarga();
    }
  };
  programarFallbackDeCarga(reproduccionId, 10000, "El servidor externo tardó demasiado en cargar");
  return iframe;
}

function cargarIframeServidor(url, videoDiv, reproduccionId) {
  const iframe = crearIframeServidor(url, reproduccionId);
  const insertar = () => {
    if (reproduccionId === reproduccionActualId) videoDiv.appendChild(iframe);
  };
  const fileId = url.match(/mega\.nz\/embed\/([a-zA-Z0-9_-]+)/)?.[1];
  if (!fileId) return insertar();

  esEnlaceValidoMega(fileId)
    .then(valido => valido ? insertar() : intentarSiguienteServidor(reproduccionId, "El enlace de Mega no está disponible"))
    .catch(insertar);
}

async function mostrarVideo(link, botonSeleccionado) {
  const url = typeof link === "string" ? link : link.url;
  const esVidrift = link.vidrift === true;
  const reproduccionId = ++reproduccionActualId;
  ventanaVidriftActiva = null;
  vidriftPausado = null;
  limpiarPreferenciaSubtitulos?.();
  limpiarPreferenciaSubtitulos = null;
  limpiarVigilanteFallosVidrift?.();
  limpiarVigilanteFallosVidrift = null;

  const botones = document.querySelectorAll("#controles button");
  botones.forEach(btn => btn.classList.remove("servidor-activo"));

  if (botonSeleccionado) {
    botonSeleccionado.classList.add("servidor-activo");
    servidorActualIndex = Number(botonSeleccionado.dataset.serverIndex);
  }

  const nombreServidorActivoEl = document.getElementById("servidor-activo-nombre");
  if (nombreServidorActivoEl) {
    nombreServidorActivoEl.textContent = botonSeleccionado
      ? nombreVisibleServidor(embeds[servidorActualIndex] || link, servidorActualIndex)
      : "";
  }

  const videoDiv = videoContenedorGlobal;
  videoDiv.innerHTML = "";

  cancelarFallbackDeCarga();

  // Caso especial para Vidrift
  if (esVidrift) {
    // Firestore o TMDB también pueden quedar esperando: no bloquees los demás
    // servidores si el ID no llega en un tiempo razonable.
    programarFallbackDeCarga(reproduccionId, 12000, "Tiempo de espera al obtener el ID de Vidrift");

    // Obtener brandColor dinámico desde la variable CSS --btn
    const computedStyle = getComputedStyle(document.body);
    const btnColor = computedStyle.getPropertyValue('--btn').trim();
    // Convertir el color hexadecimal a formato sin # para Vidrift
    const brandColor = btnColor.startsWith('#') ? btnColor.slice(1) : btnColor || "7c5cff";

    // Logo de marca según el tema activo (mismo criterio que tema.js)
    const temaActivo = localStorage.getItem('theme') || window.AniZenThemes?.DEFAULT_THEME || 'sakura';
    const brandLogo = `https://ani.zenlite.workers.dev/icons/temas/outline-${temaActivo}.png`;
    const posterTema = `https://ani.zenlite.workers.dev/img/fondo-carga.png`;

    // Función para cargar el iframe con el ID de TMDB
    const cargarIframeConTMDB = (tmdbId, tmdbSeason, mediaType) => {
      // La portada llega por Firestore mientras se resuelve el TMDB: se lee
      // aquí (ya con el documento disponible) y si no hay se usa el fondo
      // de carga genérico.
      const datosCache = obtenerDatosAnimeCache(animeId);
      const posterVidrift = portadaAnime
        || datosCache?.portada
        || datosCache?.cover
        || datosCache?.banner
        || posterTema;
      if (reproduccionId !== reproduccionActualId) return;
      // debugLog(tSalto(), "TMDB resuelto, creando iframe Vidrift ep", episodioActualIndex);
      cancelarFallbackDeCarga();
      debugLog("Cargando Vidrift con el ID de TMDB.", tmdbId);

      // Construir URL con todos los parámetros de branding.
      // Vidrift tiene formas distintas para serie y película:
      // /tv/{tmdbId}/{temporada}/{episodio} y /movie/{tmdbId}.
      const esPelicula = mediaType === "movie";
      // Cuando la temporada del slug no existe en TMDB se reproduce desde la
      // temporada 1 unificada: el capítulo local se desplaza por los caps de
      // las temporadas anteriores (episodioOffsetTemporadaVidrift).
      const offsetEpisodioTemporada = esPelicula ? 0 : Number(episodioOffsetTemporadaVidrift) || 0;
      const episodioVidrift = Number(episodioActualIndex) + offsetEpisodioTemporada;
      const baseUrl = esPelicula
        ? `https://embed.vidrift.net/embed/movie/${tmdbId}`
        : `https://embed.vidrift.net/embed/tv/${tmdbId}/${tmdbSeason}/${episodioVidrift}`;

      const params = new URLSearchParams({
        brand: "Anizen",
        brandColor: brandColor,
        brandLogo,
        poster: posterVidrift,
        watermark: "1",
        showTitle: "1",
        // hide: "episodes",
        // URLSearchParams codifica los espacios; no pasar el valor ya codificado.
        font: "IBM%20Plex%20Sans",
        // Intento ligero inicial; el listener posterior lo corrige si el
        // proveedor interno de Vidrift no respeta este parámetro.
        sub: "es",
        download: "1",
        autoskip: modoMaratonActivo ? "1" : "0",
        autonext: modoMaratonActivo ? "1" : "0"
      });
      // Con fs=parent el botón de fullscreen del player avisa por
      // postMessage y la página pone en fullscreen #video, que sobrevive
      // al reemplazo del iframe: el salto automático de capítulo no sale
      // de pantalla completa (requestFullscreen sin gesto sería rechazado).
      // fs=parent se envía siempre: donde hay Fullscreen API el fullscreen es
      // real sobre #video; en iPhone el padre lo simula con CSS fijo.
      params.set("fs", "parent");
      const vidriftUrl = `${baseUrl}?${params.toString()}`;
      debugLog("[Vidrift] Iframe creado", {
        animeId,
        tituloAnime,
        episodio: episodioActualIndex,
        offsetEpisodio: offsetEpisodioTemporada,
        episodioVidrift,
        url: vidriftUrl
      });

      const iframe = document.createElement("iframe");
      iframe.src = vidriftUrl;
      iframe.width = "100%";
      iframe.height = "100%";
      iframe.frameBorder = "0";
      iframe.allow = "autoplay; fullscreen";
      iframe.style.border = "0";
      // Con AdBlock activo el iframe va en sandbox: bloquea la navegación
      // del top, popups/popunders y modales, que es por donde Vidrift
      // inyecta anuncios. Se conservan scripts y same-origin (postMessage,
      // localStorage y la reproducción los necesitan) y presentation para
      // el fullscreen delegado con fs=parent; se omite allow-forms y
      // allow-popups para endurecerlo.
      if (bloquearAnuncios) {
        iframe.sandbox = "allow-scripts allow-same-origin allow-presentation";
      }

      // `sub=es` intenta preseleccionarlo al cargar. Cuando algún proveedor
      // interno no lo respeta, se corrige al recibir las pistas reales.
      const preferirAudioEspanol = preferenciaDoblado;
      const preferirSubtitulosEspanol = true;
      const inicioCargaFuentesVidrift = Date.now();
      let firmaEstadoVidrift = null;
      let sondeosEstadoSinCambio = 0;
      let vidriftEstaReproduciendo = false;
      let avisoWontPlayVidrift = false;
      let estadoVidriftActual = null;
      let subtituloEspanolPendiente = null;
      let intentosSubtituloEspanol = 0;
      let timeoutSubtituloEspanol = null;
      let audioEspanolPendiente = null;
      let intentosAudioEspanol = 0;
      let timeoutAudioEspanol = null;
      let audioComprobado = !preferirAudioEspanol;
      let subtitulosComprobados = false;
      let recibirEstadoVidrift;
      let intervaloEstadoVidrift = null;
      let intentosInfoSiguiente = 0;
      let avisoSubEspanolAgotado = false;
      let avisoAudioEspanolAgotado = false;
      const servidoresVidriftProbados = new Set();
      let servidorVidriftOriginal = null;
      let servidorSinSubtituloEspanol = null;
      let confirmacionesSinSubtituloEspanol = 0;
      const servidoresVidriftAudioProbados = new Set();
      let servidorVidriftAudioOriginal = null;
      let servidorSinAudioEspanol = null;
      let confirmacionesSinAudioEspanol = 0;

      const enviarInformacionSiguienteAVidrift = () => {
        // Mismo criterio que los botones de navegación: el siguiente es el
        // vecino en la lista, no el primer número mayor (hay series con
        // especiales o huecos en la numeración).
        const posActual = obtenerPosicionEpisodio(episodioActualIndex);
        const siguiente = posActual === -1
          ? episodios.find(({ number }) => Number(number) > Number(episodioActualIndex))
          : episodios[posActual + 1];

        // La lista de capítulos y el iframe se cargan en paralelo. Esperar un
        // instante evita ocultar el botón "Siguiente episodio" por error.
        if (!siguiente && episodios.length === 0 && intentosInfoSiguiente++ < 8) {
          setTimeout(enviarInformacionSiguienteAVidrift, 500);
          return;
        }

        const next = !esPelicula && siguiente
          ? { season: tmdbSeason, episode: Number(siguiente.number) + offsetEpisodioTemporada }
          : null;
        iframe.contentWindow?.postMessage(
          { type: "vidrift:nextup-info", next },
          ORIGEN_VIDRIFT
        );
        debugLog("[Vidrift] Información de siguiente capítulo enviada.", {
          siguiente: next,
          modoMaratonActivo
        });
      };

      const limpiarListenerVidrift = () => {
        clearTimeout(timeoutSubtituloEspanol);
        clearTimeout(timeoutAudioEspanol);
        clearInterval(intervaloEstadoVidrift);
        window.removeEventListener("message", recibirEstadoVidrift);
      };

      const solicitarEstadoVidrift = () => {
        iframe.contentWindow?.postMessage(
          { type: "vidrift:get-state" },
          "https://embed.vidrift.net"
        );
      };

      const normalizarIdioma = (texto) => String(texto || "")
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase();
      const esEspanol = (pista = {}) => {
        const valoresIdioma = [
          pista.value, pista.code, pista.lang, pista.language, pista.locale,
          pista.srclang, pista.languageCode, pista.isoCode,
          pista.language?.code, pista.language?.name
        ].filter(valor => typeof valor === "string" || typeof valor === "number");
        const codigo = valoresIdioma.join(" ").toLowerCase();
        const descripcion = normalizarIdioma([
          pista.label, pista.name, pista.title, pista.language,
          pista.lang, pista.locale, pista.code, pista.displayName,
          pista.languageName, pista.trackName, pista.srclang,
          pista.language?.name
        ].filter(Boolean).join(" "));
        return /(?:^|[-_])(?:es|esp|spa)(?:[-_]|$)/i.test(codigo)
          || /\b(?:espanol|spanish|castellano|castilian|latam|latino(?:americano)?)\b/.test(descripcion);
      };

      const seleccionarSubtituloEspanol = (subtitulo) => {
        if (!subtitulo?.value || estadoVidriftActual?.subtitle === subtitulo.value) {
          subtitulosComprobados = true;
          return;
        }
        subtituloEspanolPendiente = subtitulo.value;
        iframe.contentWindow.postMessage(
          { type: "vidrift:set", subtitle: subtitulo.value },
          ORIGEN_VIDRIFT
        );
        clearTimeout(timeoutSubtituloEspanol);
        timeoutSubtituloEspanol = setTimeout(() => {
          if (reproduccionId !== reproduccionActualId || subtituloEspanolPendiente !== subtitulo.value) return;
          if (intentosSubtituloEspanol++ < 2) seleccionarSubtituloEspanol(subtitulo);
          else subtituloEspanolPendiente = null;
        }, 1200);
      };

      // El doblado puede llegar como pista de audio del servidor actual o
      // como otra "source" (las etiquetas de Vidrift son "Servidor · Idioma").
      // Se confirma por el estado real, igual que el subtítulo.
      // Píldora compartida: avisa que Vidrift no tiene la pista en español
      // y ofrece saltar al siguiente servidor externo si el usuario quiere.
      const avisarSinEspanolVidrift = (mensaje, motivo) => {
        const siguienteIndicePagina = embeds.findIndex((servidor, indice) =>
          indice > servidorActualIndex && !servidor.url?.includes("mediafire.com")
        );
        const nombreSiguiente = siguienteIndicePagina === -1
          ? null
          : nombreVisibleServidor(embeds[siguienteIndicePagina], siguienteIndicePagina);
        mostrarPildora(
          nombreSiguiente ? `${mensaje} Cambia a ${nombreSiguiente}.` : mensaje,
          "default",
          () => intentarSiguienteServidor(reproduccionId, motivo, false), 6000
        );
      };

      const seleccionarAudioEspanol = (campo, valor) => {
        const pendiente = `${campo}:${valor}`;
        if (!valor || audioEspanolPendiente === pendiente) return;
        audioEspanolPendiente = pendiente;
        iframe.contentWindow.postMessage(
          { type: "vidrift:set", [campo]: valor },
          ORIGEN_VIDRIFT
        );
        clearTimeout(timeoutAudioEspanol);
        timeoutAudioEspanol = setTimeout(() => {
          if (reproduccionId !== reproduccionActualId || audioEspanolPendiente !== pendiente) return;
          if (intentosAudioEspanol++ < 2) seleccionarAudioEspanol(campo, valor);
          else audioEspanolPendiente = null;
        }, 1200);
      };

      recibirEstadoVidrift = (event) => {
        if (event.origin !== ORIGEN_VIDRIFT || event.source !== iframe.contentWindow) return;
        if (event.data?.type === "vidrift:command-error") {
          if (event.data.field === "subtitle") {
            subtituloEspanolPendiente = null;
            clearTimeout(timeoutSubtituloEspanol);
          } else if (event.data.field === "audio" || event.data.field === "source") {
            audioEspanolPendiente = null;
            clearTimeout(timeoutAudioEspanol);
          }
          return;
        }
        if (event.data?.type !== "vidrift:state") return;

        estadoVidriftActual = event.data;
        const audioEspanol = event.data.audios?.find(esEspanol);
        const fuenteEspanol = event.data.sources?.find(esEspanol);
        const subtituloEspanol = event.data.subtitles?.find(esEspanol);
        // Las primeras respuestas pueden llegar antes que las pistas. Solo
        // consideramos "sin español" tras varias respuestas iguales, una vez
        // que el vídeo ya tiene duración o empezó a reproducirse.
        const pistasSubtitulosDisponibles = Array.isArray(event.data.subtitles);
        const servidorActual = event.data.server || null;
        const videoCargado = vidriftEstaReproduciendo || Number(event.data.duration) > 0;
        if (pistasSubtitulosDisponibles && servidorActual && videoCargado && !subtituloEspanol) {
          if (servidorActual === servidorSinSubtituloEspanol) {
            confirmacionesSinSubtituloEspanol++;
          } else {
            servidorSinSubtituloEspanol = servidorActual;
            confirmacionesSinSubtituloEspanol = 1;
          }
        } else {
          servidorSinSubtituloEspanol = null;
          confirmacionesSinSubtituloEspanol = 0;
        }

        if (
          preferirSubtitulosEspanol
          && confirmacionesSinSubtituloEspanol >= 3
          && !subtituloEspanol
        ) {
          servidorVidriftOriginal ??= servidorActual;
          if (servidorActual) servidoresVidriftProbados.add(servidorActual);
          const siguienteServidor = event.data.servers?.find((servidor) =>
            servidor.value && servidor.value !== servidorActual
              && (!servidor.state || servidor.state === "ready")
              && !servidoresVidriftProbados.has(servidor.value)
          );
          if (siguienteServidor) {
            confirmacionesSinSubtituloEspanol = 0;
            servidorSinSubtituloEspanol = null;
            servidoresVidriftProbados.add(siguienteServidor.value);
            iframe.contentWindow.postMessage({ type: "vidrift:set", server: siguienteServidor.value }, ORIGEN_VIDRIFT);
          } else if (!avisoSubEspanolAgotado && Array.isArray(event.data.servers) && event.data.servers.length > 0) {
            avisoSubEspanolAgotado = true;
            avisarSinEspanolVidrift("Server sin subtítulos en español.", "Vidrift sin subtítulos en español");
            if (servidorActual && servidorActual !== servidorVidriftOriginal) {
              iframe.contentWindow.postMessage({ type: "vidrift:set", server: servidorVidriftOriginal }, ORIGEN_VIDRIFT);
            }
          }
        }

        if (preferirAudioEspanol) {
          // Primero se intenta la pista de audio del servidor actual; si no
          // existe, se busca una fuente cuya etiqueta indique español
          // ("Servidor · Español"). Solo se da por comprobado cuando el
          // estado confirma el valor pedido o cuando las listas ya llegaron
          // completas sin ninguna opción en español.
          if (audioEspanol) {
            if (event.data.audio === audioEspanol.value) {
              audioEspanolPendiente = null;
              clearTimeout(timeoutAudioEspanol);
              audioComprobado = true;
            } else if (audioEspanolPendiente !== `audio:${audioEspanol.value}`) {
              intentosAudioEspanol = 0;
              seleccionarAudioEspanol("audio", audioEspanol.value);
            }
          } else if (fuenteEspanol) {
            if (event.data.source === fuenteEspanol.value) {
              audioEspanolPendiente = null;
              clearTimeout(timeoutAudioEspanol);
              audioComprobado = true;
            } else if (audioEspanolPendiente !== `source:${fuenteEspanol.value}`) {
              intentosAudioEspanol = 0;
              seleccionarAudioEspanol("source", fuenteEspanol.value);
            }
          } else if (Array.isArray(event.data.audios) && Array.isArray(event.data.sources)) {
            // Listas resueltas y sin español en este servidor: el doblado
            // puede vivir en otro servidor interno de Vidrift (cada uno
            // trae su propio audio). Se confirma varias veces antes de
            // cambiar para no reaccionar a estados a medio cargar.
            if (servidorActual && videoCargado) {
              if (servidorActual === servidorSinAudioEspanol) {
                confirmacionesSinAudioEspanol++;
              } else {
                servidorSinAudioEspanol = servidorActual;
                confirmacionesSinAudioEspanol = 1;
              }
            }
            if (confirmacionesSinAudioEspanol >= 3) {
              servidorVidriftAudioOriginal ??= servidorActual;
              if (servidorActual) servidoresVidriftAudioProbados.add(servidorActual);
              const siguienteServidor = event.data.servers?.find((servidor) =>
                servidor.value && servidor.value !== servidorActual
                  && (!servidor.state || servidor.state === "ready")
                  && !servidoresVidriftAudioProbados.has(servidor.value)
              );
              if (siguienteServidor) {
                debugLog("[Vidrift] Sin audio en español; probando servidor interno", siguienteServidor);
                confirmacionesSinAudioEspanol = 0;
                servidorSinAudioEspanol = null;
                servidoresVidriftAudioProbados.add(siguienteServidor.value);
                iframe.contentWindow.postMessage({ type: "vidrift:set", server: siguienteServidor.value }, ORIGEN_VIDRIFT);
              } else {
                // Vidrift no tiene doblado en ningún servidor interno: se
                // restaura el original y se conserva su audio. Nunca se
                // salta a un servidor externo por esto.
                debugLog("[Vidrift] Ningún servidor interno tiene audio en español; se conserva el audio actual");
                if (servidorActual && servidorActual !== servidorVidriftAudioOriginal) {
                  iframe.contentWindow.postMessage({ type: "vidrift:set", server: servidorVidriftAudioOriginal }, ORIGEN_VIDRIFT);
                }
                // Sin español en ningún servidor: se deja la primera pista
                // de audio disponible, sea del idioma que sea.
                if (!audioEspanolPendiente) {
                  const primeraAudio = event.data.audios?.[0];
                  const primeraFuente = event.data.sources?.[0];
                  if (primeraAudio?.value && event.data.audio !== primeraAudio.value) {
                    seleccionarAudioEspanol("audio", primeraAudio.value);
                  } else if (!primeraAudio?.value && primeraFuente?.value && event.data.source !== primeraFuente.value) {
                    seleccionarAudioEspanol("source", primeraFuente.value);
                  }
                }
                if (!avisoAudioEspanolAgotado) {
                  avisoAudioEspanolAgotado = true;
                  avisarSinEspanolVidrift("Vidrift sin audio en español.", "Vidrift sin audio en español");
                }
                audioComprobado = true;
              }
            }
          }
        }
        if (preferirSubtitulosEspanol && subtituloEspanol) {
          if (event.data.subtitle === subtituloEspanol.value) {
            subtituloEspanolPendiente = null;
            clearTimeout(timeoutSubtituloEspanol);
            subtitulosComprobados = true;
          } else if (subtituloEspanolPendiente !== subtituloEspanol.value) {
            intentosSubtituloEspanol = 0;
            seleccionarSubtituloEspanol(subtituloEspanol);
          }
        }
        subtitulosComprobados ||= pistasSubtitulosDisponibles
          && event.data.subtitle === subtituloEspanol?.value;
        if (audioComprobado && subtitulosComprobados) {
          limpiarListenerVidrift();
          if (limpiarPreferenciaSubtitulos === limpiarListenerVidrift) limpiarPreferenciaSubtitulos = null;
        }
      };
      window.addEventListener("message", recibirEstadoVidrift);
      limpiarPreferenciaSubtitulos = limpiarListenerVidrift;

      // Vigilancia de fallos internos de Vidrift, independiente del listener
      // de idiomas: aunque este se limpie al resolver pistas o a los 30 s,
      // este sondeo sigue pidiendo vidrift:state para detectar que todas las
      // fuentes del embed fallaron y pasar al siguiente servidor de la página.
      // Se limpia solo cuando esta reproducción deja de ser la activa.
      const sondeoEstadoFallosVidrift = setInterval(() => {
        if (reproduccionId !== reproduccionActualId) {
          clearInterval(sondeoEstadoFallosVidrift);
          window.removeEventListener("message", vigilarFallosVidrift);
          return;
        }
        solicitarEstadoVidrift();
      }, 8000);
      // Flujo común de agotamiento: lo disparan el sondeo de vidrift:state
      // (con sus guardas de estabilidad) y la señal oficial vidrift:wont-play
      // una vez confirmada. IDs compartidos entre serie y película en TMDB:
      // si /tv/ no tiene fuentes pero /movie/ existe con el mismo título,
      // se reintenta como película antes de saltar al siguiente servidor
      // externo. La corrección queda solo en memoria: una caída temporal de
      // Vidrift no debe quedar fijada en la caché persistida como película.
      const manejarAgotamientoVidrift = () => {
        if (reproduccionId !== reproduccionActualId) return;
        clearInterval(sondeoEstadoFallosVidrift);
        window.removeEventListener("message", vigilarFallosVidrift);

        if (!esPelicula) {
          obtenerPeliculaTmdbCoincidente(tmdbId).then(peliculaAlternativa => {
            if (reproduccionId !== reproduccionActualId) return;
            if (!peliculaAlternativa) {
              intentarSiguienteServidor(reproduccionId, "Vidrift agotó todas sus fuentes para este título");
              return;
            }
            guardarCacheTmdbVidrift(
              tmdbId,
              tmdbSeason,
              "movie",
              cacheTmdbVidrift?.temporadaEfectiva ?? null,
              0,
              true,
              false,
              true
            );
            debugLog("[Vidrift] /tv/ agotó sus fuentes; se reintenta como película.", { animeId, tmdbId });
            cargarIframeConTMDB(tmdbId, 1, "movie");
          });
          return;
        }

        intentarSiguienteServidor(reproduccionId, "Vidrift agotó todas sus fuentes para este título");
      };

      // vidrift:wont-play es la señal oficial del player (documentación del
      // embed): se envía una vez cuando todas las fuentes fallaron y la
      // pantalla "This one won't play right now" está visible. En la
      // práctica puede llegar de forma transitoria mientras el failover
      // interno sigue trabajando, así que no salta por sí sola: solo marca
      // la señal y la confirmación la dan las mismas guardas del sondeo.
      const vigilarFallosVidrift = (event) => {
        if (
          event.origin !== "https://embed.vidrift.net" ||
          event.source !== iframe.contentWindow
        ) return;

        // vidrift:progress llega cada ~5 s solo cuando hay reproducción
        // real: una vez visto, el embed está vivo aunque el estado se
        // repita (pausa, buffering largo, etc.).
        if (event.data?.type === "vidrift:progress") {
          vidriftEstaReproduciendo = true;
          return;
        }

        const datosMensaje = event.data;
        if (datosMensaje?.type === "vidrift:wont-play") {
          if (!avisoWontPlayVidrift) {
            avisoWontPlayVidrift = true;
            debugLog("[Vidrift] El player avisó vidrift:wont-play", {
              animeId,
              tituloAnime,
              reason: datosMensaje.reason ?? null
            });
          }
          return;
        }
        if (datosMensaje?.type !== "vidrift:state") return;

        // Vidrift marca todos como "failed" de forma transitoria entre
        // rondas de reintento y a veces aparca el último en "ready" aunque
        // nada reproduce (pantalla "won't play"). Por eso ambas señales
        // exigen las mismas guardas: nunca hubo vidrift:progress, ningún
        // servidor tiene duración, el estado se estabilizó varios sondeos
        // y ya pasó el tiempo mínimo de carga.
        const servidoresVidrift = datosMensaje.servers;
        const todosDefinitivos = Array.isArray(servidoresVidrift)
          && servidoresVidrift.length > 0
          && servidoresVidrift.every(s => s.state === "failed" || s.state === "ready");
        const firma = JSON.stringify([
          datosMensaje.server,
          servidoresVidrift?.map(s => s.state) ?? null,
          datosMensaje.duration
        ]);
        if (firma !== firmaEstadoVidrift) {
          debugLog("[Vidrift] Estado reportado por el embed", {
            animeId,
            tituloAnime,
            server: datosMensaje.server,
            duration: datosMensaje.duration,
            title: datosMensaje.title ?? datosMensaje.name ?? null,
            season: datosMensaje.season ?? datosMensaje.seasonNumber ?? null,
            episode: datosMensaje.episode ?? datosMensaje.episodeNumber ?? null,
            subtitles: datosMensaje.subtitles?.length ?? null,
            servers: servidoresVidrift?.map(s => ({ name: s.name, state: s.state }))
          });
        }
        if (firma === firmaEstadoVidrift) {
          sondeosEstadoSinCambio++;
        } else {
          firmaEstadoVidrift = firma;
          sondeosEstadoSinCambio = 0;
        }
        const senalFallos = avisoWontPlayVidrift
          || vidriftAgotoSusFuentes(datosMensaje)
          || (todosDefinitivos && servidoresVidrift.some(s => s.state === "failed"));
        const agotadas = senalFallos
          && !vidriftEstaReproduciendo
          && !(Number(datosMensaje.duration) > 0)
          && sondeosEstadoSinCambio >= 2
          && Date.now() - inicioCargaFuentesVidrift >= 20000;
        if (!agotadas) return;

        manejarAgotamientoVidrift();
      };

      // El listener sobrevive a la limpieza de pistas/30 s, pero se retira
      // al cambiar de servidor o episodio vía limpiarVigilanteFallosVidrift.
      limpiarVigilanteFallosVidrift?.();
      limpiarVigilanteFallosVidrift = () => {
        clearInterval(sondeoEstadoFallosVidrift);
        window.removeEventListener("message", vigilarFallosVidrift);
      };
      window.addEventListener("message", vigilarFallosVidrift);

      setTimeout(() => {
        if (reproduccionId === reproduccionActualId) {
          limpiarListenerVidrift();
          if (limpiarPreferenciaSubtitulos === limpiarListenerVidrift) limpiarPreferenciaSubtitulos = null;
        }
      }, 30000);

      iframe.addEventListener("error", () => {
        if (reproduccionId === reproduccionActualId) intentarSiguienteServidor(reproduccionId, "El iframe de Vidrift produjo un error");
      });
      programarFallbackDeCarga(reproduccionId, 12000, "Vidrift tardó demasiado en cargar");
      const tIframe = performance.now();
      iframe.addEventListener("load", () => {
        if (reproduccionId !== reproduccionActualId) return;

        cancelarFallbackDeCarga();
        enviarEstadoFullscreenVidrift();
        solicitarEstadoVidrift();
        enviarInformacionSiguienteAVidrift();
        // Las pistas pueden aparecer unos segundos después de cargar o de
        // cambiar de servidor interno.
        intervaloEstadoVidrift = setInterval(solicitarEstadoVidrift, 1500);
      });

      if (reproduccionId !== reproduccionActualId) return;
      videoDiv.innerHTML = "";
      videoDiv.appendChild(iframe);
      ventanaVidriftActiva = iframe.contentWindow;
    };

    const tTmdb = performance.now();
    const asociacionInicial = await obtenerAsociacionTmdbInicial();
    if (reproduccionId !== reproduccionActualId) return;

    if (asociacionInicial?.tmdbId) {
      // La ruta rápida confía en la asociación guardada sin verificarla. La
      // validación en segundo plano puede corregir tmdbId, temporada, offset
      // o tipo (p. ej. temporadas unificadas en TMDB): si el resultado
      // difiere de lo que ya está reproduciendo el iframe, se recarga una
      // sola vez con los datos verificados.
      const uso = {
        tmdbId: Number(asociacionInicial.tmdbId),
        tmdbSeason: Number(asociacionInicial.tmdbSeason) || 1,
        esPelicula: asociacionInicial.mediaType === "movie",
        offset: Number(episodioOffsetTemporadaVidrift) || 0
      };
      cargarIframeConTMDB(uso.tmdbId, uso.tmdbSeason, uso.esPelicula ? "movie" : "tv");
      ejecutarEnSegundoPlano(
        (async () => {
          const validada = await resolverDatosTmdbVidrift();
          if (reproduccionId !== reproduccionActualId || !validada?.tmdbId) return;
          const offsetValidado = Number(episodioOffsetTemporadaVidrift) || 0;
          const difiere =
            Number(validada.tmdbId) !== uso.tmdbId
            || (validada.mediaType === "movie") !== uso.esPelicula
            || (!uso.esPelicula && Number(validada.tmdbSeason) !== uso.tmdbSeason)
            || (!uso.esPelicula && offsetValidado !== uso.offset);
          if (!difiere) return;
          debugLog("[Vidrift] La validación corrigió la asociación inicial; se recarga el iframe.", {
            animeId,
            usado: uso,
            validado: {
              tmdbId: validada.tmdbId,
              tmdbSeason: validada.tmdbSeason,
              mediaType: validada.mediaType,
              offset: offsetValidado
            }
          });
          cargarIframeConTMDB(validada.tmdbId, validada.tmdbSeason, validada.mediaType);
        })(),
        "No se pudo validar la asociación TMDB de Vidrift"
      );
      return;
    }

    const asociacion = await resolverDatosTmdbVidrift();
    // debugLog(tSalto(), "resolverDatosTmdbVidrift tardó", Math.round(performance.now() - tTmdb), "ms");
    if (reproduccionId !== reproduccionActualId) return;

    if (!asociacion?.tmdbId) {
      const motivo = asociacion?.error
        || (asociacion === null ? "La temporada guardada no existe en TMDB" : "Error al consultar Firestore o TMDB para Vidrift");
      intentarSiguienteServidor(reproduccionId, motivo);
      return;
    }

    cargarIframeConTMDB(asociacion.tmdbId, asociacion.tmdbSeason, asociacion.mediaType);
    return;
  }

  if (esFuenteVideoDirecta(url)) {
    videoDiv.appendChild(crearVideoDirecto(url, reproduccionId));
    return;
  }

  cargarIframeServidor(url, videoDiv, reproduccionId);
}

function intentarSiguienteServidor(reproduccionId = reproduccionActualId, motivo = "El servidor actual falló o no respondió", mostrarAviso = true) {
  if (reproduccionId !== reproduccionActualId) return;

  const siguienteIndice = embeds.findIndex((servidor, indice) =>
    indice > servidorActualIndex && !servidor.url?.includes("mediafire.com")
  );

  if (siguienteIndice === -1) {
    limpiarPreferenciaSubtitulos?.();
    limpiarPreferenciaSubtitulos = null;
    limpiarVigilanteFallosVidrift?.();
    limpiarVigilanteFallosVidrift = null;

    // El propio iframe de Vidrift ya muestra su estado cuando todas sus
    // fuentes internas fallan. Si no hay un servidor externo al cual saltar,
    // conservarlo evita taparlo con el mensaje genérico de la página.
    const esAgotamientoInternoDeVidrift = motivo === "Vidrift agotó todas sus fuentes para este título"
      && embeds[servidorActualIndex]?.vidrift === true;
    if (esAgotamientoInternoDeVidrift) {
      debugLog("[Reproducción] Vidrift agotó sus fuentes y no hay respaldo externo; se conserva el iframe.", {
        animeId,
        episodio: episodioActualIndex
      });
      return;
    }

    console.error("[Reproducción] No hay más servidores disponibles.", {
      animeId,
      episodio: episodioActualIndex,
      servidorActual: embeds[servidorActualIndex]?.nombre || embeds[servidorActualIndex]?.name || "desconocido",
      motivo
    });
    mostrarEstadoDeServidores("No hay más servidores disponibles para este episodio.");
    return;
  }

  const siguienteServidor = embeds[siguienteIndice];
  const siguienteBoton = document.querySelector(`#controles button[data-server-index="${siguienteIndice}"]`);
  if (!siguienteBoton) return;

  // Esto se conserva también en producción: un salto automático debe ser
  // trazable sin habilitar el registro detallado de Vidrift.
  registrarCambioAutomaticoServidor({
    animeId,
    episodio: episodioActualIndex,
    desde: nombreVisibleServidor(embeds[servidorActualIndex], servidorActualIndex),
    hacia: nombreVisibleServidor(siguienteServidor, siguienteIndice),
    motivo
  });

  // El motivo también se muestra en pantalla: Live Server y algunos iframes
  // pueden limpiar la consola mientras se reemplaza el reproductor. Cuando el
  // salto lo inicia el propio aviso (p. ej. la píldora de subtítulos), el
  // mensaje sería redundante y se omite.
  if (mostrarAviso) {
    mostrarPildora(
      `${motivo}. Cambiando a ${nombreVisibleServidor(siguienteServidor, siguienteIndice)}.`,
      "default"
    );
  }

  mostrarVideo(siguienteServidor, siguienteBoton);
}
function actualizarEstadoBotones() {
  // Si no hay episodios cargados, mantener botones desactivados
  if (!episodios || episodios.length === 0) {
    btnAnterior.disabled = true;
    btnAnterior.classList.add('desactivado');
    btnSiguiente.disabled = true;
    btnSiguiente.classList.add('desactivado');
    if (btnSelectorCapitulo) {
      btnSelectorCapitulo.disabled = true;
      btnSelectorCapitulo.classList.add('desactivado');
    }
    return;
  }

  const pos = obtenerPosicionEpisodio(episodioActualIndex);
  if (pos !== -1) {
    const esPrimerEpisodio = pos === 0;
    btnAnterior.disabled = esPrimerEpisodio;
    btnAnterior.classList.toggle('desactivado', esPrimerEpisodio);

    const esUltimoEpisodio = pos === episodios.length - 1;
    btnSiguiente.disabled = esUltimoEpisodio;
    btnSiguiente.classList.toggle('desactivado', esUltimoEpisodio);
  } else {
    // Episodio fuera de la lista (ej. 404 o carga a medio camino):
    // conservar la comparación numérica como antes.
    const primerNumero = getNumeroCapitulo(episodios[0], 0);
    const esPrimerEpisodio = episodioActualIndex <= primerNumero;
    btnAnterior.disabled = esPrimerEpisodio;
    btnAnterior.classList.toggle('desactivado', esPrimerEpisodio);

    const ultimoEpisodio = episodios[episodios.length - 1];
    const ultimoNumero = getNumeroCapitulo(ultimoEpisodio, episodios.length - 1);
    const esUltimoEpisodio = episodioActualIndex >= ultimoNumero;
    btnSiguiente.disabled = esUltimoEpisodio;
    btnSiguiente.classList.toggle('desactivado', esUltimoEpisodio);
  }
  
  // Activar el selector de capítulos cuando hay episodios
  if (btnSelectorCapitulo) {
    btnSelectorCapitulo.disabled = false;
    btnSelectorCapitulo.classList.remove('desactivado');
  }
}

// Diagnóstico temporal del salto de capítulo: midiendo cada etapa para
// localizar la demora entre el aviso de fin de episodio y el nuevo capítulo.
const tSalto = () => `[SALTO-CAP +${Math.round(performance.now())}ms]`;

async function irAlSiguienteCapitulo() {
  const pos = obtenerPosicionEpisodio(episodioActualIndex);
  const siguiente = pos === -1 ? undefined : episodios[pos + 1];
  if (siguiente) {
    const inicio = performance.now();
    debugLog(tSalto(), "inicio salto a cap", siguiente.number);
    // El guardado de "visto" (getDoc + setDoc en Firestore) va en paralelo con
    // la carga del siguiente capítulo: esperarlo en serie añadía segundos al
    // salto automático de fin de episodio.
    const guardadoVisto = marcarCapituloActualComoVisto()
      .then(() => debugLog(tSalto(), "visto guardado", Math.round(performance.now() - inicio), "ms"))
      .catch(e => console.warn("[Vidrift] error guardando visto", e));
    await cargarVideoDesdeEpisodio(siguiente.number);
    debugLog(tSalto(), "cargarVideoDesdeEpisodio listo", Math.round(performance.now() - inicio), "ms");
    await guardadoVisto;
    refrescarUIEstadoCapitulo();
    sincronizarUINavegacion();
    debugLog(tSalto(), "salto completo", Math.round(performance.now() - inicio), "ms");
    return true;
  }
  return false;
}

// Configurar navegación de botones
btnSiguiente.addEventListener("click", async (e) => {
  e.preventDefault();
  await irAlSiguienteCapitulo();
});

btnAnterior.addEventListener("click", async (e) => {
  e.preventDefault();
  const pos = obtenerPosicionEpisodio(episodioActualIndex);
  const anterior = pos > 0 ? episodios[pos - 1] : undefined;
  if (anterior) {
    // const marcarVistoBtn = document.getElementById("btn-estado-episodio");
    // if (marcarVistoBtn && marcarVistoBtn.classList.contains('visto') && !toggleInProgress) {
    //   await toggleYGuardarEstadoCapitulo();
    // }
    await cargarVideoDesdeEpisodio(anterior.number);
    refrescarUIEstadoCapitulo();
    sincronizarUINavegacion();
  }
});


// ===== Navegación SPA (sección PaginaVer dentro de index.html) =====
// En ver.html standalone el módulo arranca solo con ?id=; en index.html el
// router llama a window.__verNav() y este módulo lee location.search.
let animeVerActual = null;
let noticiasVerCargadas = false;
let actividadVerClave = null;

function publicarActividadVerActual() {
  if (!animeId) return;
  const cap = Number.isFinite(Number(episodioActualIndex)) ? Number(episodioActualIndex) : null;
  const clave = `${animeId}|${tituloAnime}|${cap}`;
  if (clave === actividadVerClave) return;
  actividadVerClave = clave;
  publicarActividadVer({ animeId, titulo: tituloAnime, capitulo: cap });
}

function reiniciarEstadoVer() {
  // Limpiar el fondo del anime/episodio anterior: --background-image
  // pinta el ::before del body y quedaría la imagen vieja hasta que la
  // nueva cargue. Se quita fondo-animado para reiniciar la animación.
  document.body.style.setProperty('--background-image', 'none');
  document.body.classList.remove('fondo-animado');

  episodios = [];
  episodiosCargados = false;
  episodiosCargaTerminada = false;
  embeds = [];
  servidorActualIndex = 0;
  cancelarFallbackDeCarga();
  limpiarPreferenciaSubtitulos?.();
  limpiarPreferenciaSubtitulos = null;
  limpiarVigilanteFallosVidrift?.();
  limpiarVigilanteFallosVidrift = null;
  ventanaVidriftActiva = null;
  vidriftPausado = null;
  cambioEpisodioVidriftEnCurso = false;
  saltoOutroVidriftEnCurso = false;
  cacheTmdbVidrift = null;
  promesaTmdbVidrift = null;
  invalidarDatosAnimeCache(animeId);
  episodioOffsetTemporadaVidrift = 0;
  promesaOffsetTemporada = null;
  promesaCadenaTemporadas = null;
  promesaTemporadaEfectiva = null;
  cacheAnimeApi.clear();
  serverCache.clear();
  capitulosVistosGlobales = [];
  dropdownGenerado = false;
  episodioCargadoIndex = null;
  cargaEpisodio = null;
  cargaEpisodioId++;
  promesasDatosAnime.clear();
  ultimoIdSugerencias = null;
  sugerenciasController?.abort();
  sugerenciasController = null;
  const gridSugerencias = document.getElementById('anime-grid-sugerencias-ver')
    || document.getElementById('anime-grid-sugerencias');
  if (gridSugerencias) pintarSkeletonsSugerencias(gridSugerencias, 15);
  // Invalidar cualquier carga/reproducción en curso del anime anterior.
  reproduccionActualId++;
}

async function iniciarVer() {
  // Si se vuelve desde otra sección, devuelve el mismo nodo #video a su
  // posición original antes de que la vista vuelva a ser visible.
  restaurarMiniReproductor();
  params = new URLSearchParams(location.search);
  const nuevoId = params.get("id") || params.get("ver");
  if (!nuevoId) return;

  episodeNumber = params.get("episode");
  serversParam = params.get("servers");

  // Mismo anime, otro episodio/servidor (popstate o enlace directo):
  // se actualiza la reproducción sin reiniciar toda la vista.
  if (animeVerActual === nuevoId) {
    animeId = nuevoId;
    asegurarSuscripcionProgreso();
    const epNum = Number.parseInt(episodeNumber, 10);
    const nuevoEpisodio = Number.isInteger(epNum) && epNum >= 0 ? epNum : 1;
    const serversCambio = serversParam !== null
      && ((serversParam === "dob") !== modoDoblado);

    if (serversCambio) {
      preferenciaDoblado = serversParam === "dob";
      modoDoblado = preferenciaDoblado;
      actualizarEstadoSwitch(btnCambioServers, modoDoblado && !btnCambioServers?.disabled);
    }

    const reproductorVacio = !videoContenedorGlobal
      || !videoContenedorGlobal.querySelector("iframe, video");
    if (nuevoEpisodio !== episodioActualIndex || serversCambio || reproductorVacio) {
      episodioActualIndex = nuevoEpisodio;
      tituloAnime = animeId.replaceAll("-", " ");
      actualizarNumeroCapitulo();
      sincronizarUINavegacion();
      cargarVideoDesdeEpisodio(episodioActualIndex);
      refrescarUIEstadoCapitulo();
    }
    publicarActividadVerActual();
    return;
  }

  // Anime nuevo (o primera visita): reset completo y arranque.
  animeId = nuevoId;
  animeVerActual = animeId;
  asegurarSuscripcionProgreso();
  reiniciarEstadoVer();

  tituloAnime = animeId.replaceAll("-", " ");
  portadaAnime = '';
  const epNum = Number.parseInt(episodeNumber, 10);
  episodioActualIndex = Number.isInteger(epNum) && epNum >= 0 ? epNum : 1;
  publicarActividadVerActual();
  preferenciaDoblado = serversParam === "dob" || (serversParam === null && serversPreference === "dob");
  modoDoblado = preferenciaDoblado;
  CLAVE_CACHE_VIDRIFT = `vidrift:tmdb:${animeId}`;

  if (btnVolverAnime) {
    btnVolverAnime.href = `/anime?id=${encodeURIComponent(animeId)}`;
    btnVolverAnime.textContent = tituloAnime;
  }
  if (btnCap) {
    btnCap.textContent = `Episodio ${episodioActualIndex}`;
  }
  document.title = "AniZen - " + animeId.replaceAll("-", " ") + " - " + (episodeNumber || "");
  // El modo cine es una preferencia persistente: se restaura al volver.
  establecerModoCine(localStorage.getItem("cineActivo") === "true");

  const videoDiv = videoContenedorGlobal;
  if (videoDiv) videoDiv.innerHTML = "";
  if (dropdownCapitulos) {
    dropdownCapitulos.innerHTML = "";
    dropdownCapitulos.classList.add("oculto");
  }

  cargarCacheTmdbVidriftPersistida();

  // Noticias y sugerencias IA se cargan al acercarse al viewport, no al entrar.
  programarCargasVer();

  // Vidrift solo necesita el número de episodio de la URL: se arranca de
  // inmediato, en paralelo con la carga de episodios, sin esperar a Firestore.
  // Si la lista tarda, cargarVideoDesdeEpisodio usa un episodio mínimo.
  ejecutarEnSegundoPlano(
    cargarVideoDesdeEpisodio(episodioActualIndex),
    "No se pudo iniciar la carga temprana del episodio"
  );

  cargarEpisodios()
    .then(() => {
      // Si ya se navegó a otro anime, esta carga quedó obsoleta.
      if (animeVerActual !== nuevoId) return;
      episodiosCargaTerminada = true;
      // Refresca SEO con el título/portada reales ya cargados.
      aplicarSEOVer();
      actualizarEstadoBotones();
      // Generar dropdown después de cargar episodios inicialmente
      if (typeof generarDropdownCapitulos === 'function') {
        generarDropdownCapitulos();
      }
      actualizarTextoBotonesNavegacion();
    })
    .catch(error => {
      if (animeVerActual !== nuevoId) return;
      episodiosCargaTerminada = true;
      console.error("Error al cargar episodios inicialmente:", error);
      // Si la lista nunca llega, la navegación queda desactivada con
      // textos limpios en vez de mostrar capítulos equivocados.
      actualizarTextoBotonesNavegacion();
    });
}

window.__verNav = iniciarVer;

// Al salir de la sección PaginaVer se conserva el iframe en una tarjeta fija.
// Así sigue reproduciendo aunque su sección original quede oculta. Solo el
// botón de cerrar (o un cambio a otro anime) destruye el embed.
function salirDeVerSPA() {
  if (pantallaCompletaSimulada) quitarPantallaCompletaSimulada();
  // Si el video sigue reproduciéndose en el mini-reproductor el usuario
  // continúa "viendo" el anime: la actividad no debe limpiarse aquí,
  // solo cuando el embed se destruye (cerrarMiniReproductor) o al salir
  // de la página. Si no hay nada reproduciendo, sí se limpia.
  const sigueEnMini = minimizarReproductor();
  document.body.classList.remove("cine");
  document.documentElement.classList.remove("video-pantalla-completa", "video-fs-simulado");
  if (!sigueEnMini) {
    actividadVerClave = null;
    limpiarActividadVer();
  }
}
window.__verLeave = salirDeVerSPA;

// En ver.html standalone no hay router SPA: limpiar al cerrar/recargar.
window.addEventListener("pagehide", () => {
  actividadVerClave = null;
  limpiarActividadVer();
});

// Pausa el embed sin destruirlo (p. ej. cuando la búsqueda tapa la
// sección en la SPA): el reproductor queda donde estaba y se reanuda
// manualmente al volver. Vidrift tiene comando oficial por postMessage;
// para el resto de iframes se simula la barra espaciadora, que es el
// atajo de play/pause más habitual. En cross-origin el evento sintético
// puede no llegar: se intenta igual y no pasa nada si falla.
window.__verPausarEmbed = () => {
  const videoDiv = videoContenedorGlobal;
  if (!videoDiv) return;
  videoDiv.querySelectorAll("iframe").forEach((iframe) => {
    try {
      iframe.contentWindow?.dispatchEvent(
        new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true })
      );
    } catch {
      // Cross-origin: el iframe no acepta eventos sintéticos.
    }
  });
  ventanaVidriftActiva?.postMessage({ type: "vidrift:pause" }, ORIGEN_VIDRIFT);
};

// En ver.html standalone el módulo arranca solo con ?id=; en index.html el
// router invoca window.__verNav al mostrar la sección PaginaVer.
const esPaginaVerStandalone = /\/ver(?:\.html)?\/?$/.test(location.pathname);
if (esPaginaVerStandalone) iniciarVer();

function establecerModoCine(activo) {
  document.body.classList.toggle("cine", activo);
  localStorage.setItem("cineActivo", String(activo));
  // Sincroniza el switch del drawer: el modo también se apaga con el
  // primer clic (fase de captura) fuera del propio botón.
  const btn = document.getElementById("btn-modo-cine");
  if (btn) actualizarEstadoSwitch(btn, activo);
}

const ORIGEN_VIDRIFT = "https://embed.vidrift.net";

// Cuando Vidrift cambia de episodio por dentro (su lista de episodios o
// el autoplay interno) el iframe no se recrea: hay que reenviar
// vidrift:nextup-info con el nuevo "siguiente" o la tarjeta Up Next y el
// botón Next del player quedan apuntando al episodio viejo.
function enviarNextupVidrift() {
  if (!ventanaVidriftActiva || cacheTmdbVidrift?.mediaType === "movie") return;
  const tmdbSeason = Number(cacheTmdbVidrift?.tmdbSeason) || 1;
  const offset = Number(episodioOffsetTemporadaVidrift) || 0;
  const pos = obtenerPosicionEpisodio(episodioActualIndex);
  const siguiente = pos === -1
    ? episodios.find(({ number }) => Number(number) > Number(episodioActualIndex))
    : episodios[pos + 1];
  const next = siguiente
    ? { season: tmdbSeason, episode: Number(siguiente.number) + offset }
    : null;
  ventanaVidriftActiva.postMessage(
    { type: "vidrift:nextup-info", next },
    ORIGEN_VIDRIFT
  );
}

// Listener para detectar cambios de episodio en el iframe de Vidrift
window.addEventListener('message', async (event) => {
  // Verificar que el mensaje viene de Vidrift
  if (event.origin !== 'https://embed.vidrift.net' && event.origin !== 'https://vidrift.net') {
    return;
  }

  // Solo responder al iframe actualmente visible. Evita que un iframe que
  // acaba de reemplazarse altere la URL o el progreso.
  if (event.source !== ventanaVidriftActiva) return;

  // Con fs=parent el botón de fullscreen del player llega como mensaje.
  // Debe responderse dentro del handler para que el clic del usuario dentro
  // del iframe siga contando como gesto de requestFullscreen.
  if (event.data?.type === "vidrift:fullscreen") {
    manejarFullscreenVidrift(event.data.on === true);
    return;
  }

  // Estado real de pausa: el botón play/pausa del mini-reproductor lo usa
  // para decidir el comando, así pausar desde los controles del iframe se
  // refleja sin tener que pulsar el botón dos veces.
  const tipoMensajeVidrift = event.data?.type;
  let pausaVidriftNueva = null;
  if (tipoMensajeVidrift === "vidrift:paused"
      || (tipoMensajeVidrift === "vidrift:state" && event.data.paused === true)) {
    pausaVidriftNueva = true;
  } else if (tipoMensajeVidrift === "vidrift:unpaused" || tipoMensajeVidrift === "vidrift:play"
      || (tipoMensajeVidrift === "vidrift:state" && event.data.paused === false)) {
    pausaVidriftNueva = false;
  }
  if (pausaVidriftNueva !== null) {
    vidriftPausado = pausaVidriftNueva;
    if (miniReproductor && !videoContenedorGlobal?.querySelector("video")) {
      miniReproductorPausado = pausaVidriftNueva;
      actualizarBotonMiniReproductor(pausaVidriftNueva);
    }
  }

  // debugLog(tSalto(), "evento Vidrift recibido:", event.data?.type, event.data?.episode ?? "");

  // Vidrift emite este evento al comenzar créditos o el ending. En modo
  // maratón saltamos de inmediato, sin esperar los cinco segundos de la
  // tarjeta "Siguiente episodio".
  if (event.data?.type === "vidrift:nextup" && modoMaratonActivo) {
    if (saltoOutroVidriftEnCurso) return;
    saltoOutroVidriftEnCurso = true;
    try {
      const avanzo = await irAlSiguienteCapitulo();
      debugLog("[Vidrift] Outro omitido por modo maratón.", { avanzo });
    } finally {
      saltoOutroVidriftEnCurso = false;
    }
    return;
  }

  // Algunos embeds piden al padre continuar con el siguiente capítulo en
  // vez de navegar internamente. Usamos el mismo flujo que el botón externo
  // para guardar el visto, mantener la URL y crear el nuevo iframe.
  if (event.data?.type === "vidrift:nextup-play") {
    const avanzo = await irAlSiguienteCapitulo();
    debugLog("[Vidrift] Solicitud de siguiente capítulo atendida.", { avanzo });
    return;
  }

  // Un capítulo marcado como no emitido no podrá reproducirse en Vidrift.
  if (event.data?.type === "vidrift:unreleased") {
    console.warn("[Vidrift] El capítulo aún no está emitido; se probará el siguiente servidor.", {
      animeId,
      episodio: episodioActualIndex
    });
    intentarSiguienteServidor(reproduccionActualId, "Vidrift indicó que el capítulo no está emitido");
    return;
  }

  // "vidrift:episode" es el evento oficial. Se conserva episodeChange por
  // compatibilidad con embeds anteriores.
  const esCambioDeEpisodio = ["vidrift:episode", "episodeChange"].includes(event.data?.type);
  const nuevoEpisodio = esCambioDeEpisodio ? event.data.episode : null;

  const numeroEpisodio = Number(nuevoEpisodio);
  // Vidrift numera dentro de la temporada unificada de TMDB; si la web
  // reparte la serie en varias temporadas hay que restar el offset para
  // obtener el capítulo local de esta página.
  const episodioLocalVidrift = numeroEpisodio - episodioOffsetTemporadaVidrift;
  // Si Vidrift avanza más allá del final de la temporada local (el siguiente
  // capítulo global pertenece a otra temporada de la web), el número local
  // no existe en la lista y el evento se ignora.
  const episodioLocalExiste = !episodiosCargados || !episodios.length
    || episodios.some((ep, idx) => String(getNumeroCapitulo(ep, idx)) === String(episodioLocalVidrift));
  if (
    Number.isInteger(episodioLocalVidrift) &&
    episodioLocalVidrift > 0 &&
    episodioLocalVidrift !== episodioActualIndex &&
    episodioLocalExiste &&
    !cambioEpisodioVidriftEnCurso
  ) {
    cambioEpisodioVidriftEnCurso = true;
    debugLog("[Vidrift] Cambio interno de capítulo detectado.", numeroEpisodio, "-> local", episodioLocalVidrift);

    try {
      // Se hace antes de actualizar el índice, igual que al usar el botón
      // externo de capítulo siguiente.
      await marcarCapituloActualComoVisto();

      // Actualizar el episodio actual
      episodioActualIndex = episodioLocalVidrift;

      // Actualizar URL
      const newUrl = new URL(window.location);
      newUrl.searchParams.set("episode", episodioLocalVidrift);
      newUrl.searchParams.set("servers", modoDoblado ? "dob" : "sub");
      window.history.pushState({}, "", newUrl);

      sincronizarUINavegacion();
      publicarActividadVerActual();
      enviarNextupVidrift();

      // Refrescar estado de visto.
      await refrescarUIEstadoCapitulo();
    } finally {
      cambioEpisodioVidriftEnCurso = false;
    }
  }
});


// No usar DOMContentLoaded: en la SPA ver.js se importa después de que el
// evento ya disparó y los switches del drawer quedarían sin listener. Como
// módulo, este código corre con el DOM ya parseado.

// En fase de captura: el primer clic con el modo cine activo solo lo
// cierra y no llega al elemento pulsado (botones, enlaces, etc.).
document.addEventListener('click', (e) => {
  if (!document.body.classList.contains('cine')) return;
  establecerModoCine(false);
  e.preventDefault();
  e.stopPropagation();
}, true);
