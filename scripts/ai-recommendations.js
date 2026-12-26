import { attachWheelScrollHorizontal, scrollFilaUnaTarjeta, crearAnimeCard, observerAnimeCards } from './utils.js';

const IA_CHAT_URL = 'https://backend-ia-anime.onrender.com/api/chat';
const SEARCH_URL = 'https://backend-animeflv-lite.onrender.com/api/search';

export const IA_SECTION_HTML = `
<div id="recomendaciones-ia-busqueda" class="recomendaciones-ia-busqueda">
  <div class="sugerencias-header">
    <h2>Recomendaciones de la IA</h2>
  </div>
  <div class="scroll-carousel">
    <div id="anime-grid-ia-busqueda">
      <div class="anime-card carga"><div class="container-img"></div><strong></strong></div>
      <div class="anime-card carga"><div class="container-img"></div><strong></strong></div>
      <div class="anime-card carga"><div class="container-img"></div><strong></strong></div>
      <div class="anime-card carga"><div class="container-img"></div><strong></strong></div>
      <div class="anime-card carga"><div class="container-img"></div><strong></strong></div>
    </div>
    <button type="button" class="scroll-btn-prev scroll-btn" aria-label="Anterior">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M15 18l-6-6 6-6"/>
      </svg>
    </button>
    <button type="button" class="scroll-btn-next scroll-btn" aria-label="Siguiente">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
        <path d="M9 18l6-6-6-6"/>
      </svg>
    </button>
  </div>
</div>`;

export function buildSimilarAnimePrompt(searchTerm) {
  return `Recomendador de anime. "${searchTerm}" puede ser un título de anime o un género/tema (p. ej. "yaoi", "isekai").

Devuelve exactamente 5 títulos de animes romaji oficiales, similares en género, tono y público (o afines al criterio si no es un título; si es título, el primero debe ser ese anime corregido).

Reglas: solo los 5 nombres en kebab-case (minúsculas, guiones), separados por comas, sin espacios, explicaciones ni saltos de línea. Nunca en español ni inglés.`;
}

// Un título válido no contiene puntuación de frase. Se admiten palabras
// separadas por espacios o guiones (la IA a veces ignora el formato kebab).
const PATRON_PUNTUACION_PROSA = /[.!?;:"'¿¡()]/;
const PATRON_TITULO = /^[a-z0-9]+(?:[- ][a-z0-9]+)*$/;
const MINIMO_TITULOS_VALIDOS = 3;

export function parseAnimeNamesFromResponse(text, max = 5) {
  const crudos = String(text || '')
    .split(/[\n,]+/)
    .map(t => t
      .trim()
      .toLowerCase()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '')
      .trim()
    )
    .filter(Boolean);

  const validos = crudos.filter(t =>
    PATRON_TITULO.test(t) && !PATRON_PUNTUACION_PROSA.test(t)
  );

  if (validos.length < MINIMO_TITULOS_VALIDOS) {
    console.warn('[AI] La IA no devolvió una lista válida de títulos.', {
      crudos,
      respuestaCruda: String(text || '').slice(0, 500)
    });
    return [];
  }

  // Se conserva el formato con espacios que espera el buscador del backend.
  return validos.slice(0, max).map(t => t.replace(/-/g, ' '));
}

export async function fetchIAResponse(prompt, signal) {
  const response = await fetch(IA_CHAT_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ message: prompt }),
    signal
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = await response.json();
  return data.response || '';
}

export async function resolveAnimeByName(nombre, signal) {
  try {
    const query = encodeURIComponent(nombre);
    const response = await fetch(
      `${SEARCH_URL}?q=${query}`,
      { signal }
    );

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const data = await response.json();
    const animes = Array.isArray(data) ? data : (data.data || []);

    if (!animes.length) return null;

    const nombreLower = nombre.toLowerCase();

    const elegido =
      animes.find(a => String(a.title || a.titulo || a.name || '').toLowerCase() === nombreLower) ||
      animes
        .filter(a => String(a.title || a.titulo || a.name || '').toLowerCase().includes(nombreLower))
        .sort((a, b) => String(a.title || '').length - String(b.title || '').length)[0] ||
      animes[0];

    return elegido;
  } catch (error) {
    if (error.name === 'AbortError') {
      throw error;
    }

    console.warn(`[AI] Error resolving "${nombre}"`, error);
    return null;
  }
}

export async function fetchRecommendationsFromIA(searchTerm, signal) {
  return fetchRecommendationsFromPrompt(buildSimilarAnimePrompt(searchTerm), signal);
}

export async function fetchRecommendationsFromPrompt(prompt, signal, max = 5) {
  // El modelo a veces devuelve vacío o menos de 3 títulos válidos
  // (razonamiento que consume los tokens o listas incompletas):
  // se reintenta una vez antes de rendirse.
  let nombres = parseAnimeNamesFromResponse(await fetchIAResponse(prompt, signal), max);
  if (!nombres.length && !signal?.aborted) {
    nombres = parseAnimeNamesFromResponse(await fetchIAResponse(prompt, signal), max);
  }

  if (!nombres.length) return [];

  const resultados = await Promise.all(
    nombres.map(async nombre => {
      try {
        return await resolveAnimeByName(nombre, signal);
      } catch (error) {
        if (error.name === 'AbortError') throw error;

        console.warn(`[AI] Failed to resolve "${nombre}"`, error);
        return null;
      }
    })
  );

  const idsVistos = new Set();
  const animes = [];

  for (let i = 0; i < resultados.length; i++) {
    const anime = resultados[i];
    if (!anime || idsVistos.has(anime.id)) continue;

    idsVistos.add(anime.id);
    // El nombre que la IA generó queda disponible para excluirlo de
    // lotes posteriores sin depender del título ya traducido.
    if (nombres[i]) anime.__nombreIa = nombres[i];
    animes.push(anime);
  }

  return animes;
}

export function attachIaGridWheelScroll(grid) {
  attachWheelScrollHorizontal(grid);
}

// Caché de sugerencias por anime (slug): la ficha (?anime=) y el
// reproductor (?ver=) del mismo anime comparten los resultados y no
// repiten la llamada a la IA ni las resoluciones por nombre.
const CACHE_SUGERENCIAS = new Map();
const CACHE_SUGERENCIAS_MAX = 30;

export async function fetchSugerenciasAnime(cacheKey, prompt, max = 7) {
  let promesa = CACHE_SUGERENCIAS.get(cacheKey);
  if (!promesa) {
    // Sin signal del caller: la promesa es compartida y no debe morir si
    // una de las dos secciones aborta su render mientras la otra espera.
    promesa = fetchRecommendationsFromPrompt(prompt, undefined, max);
    CACHE_SUGERENCIAS.set(cacheKey, promesa);
    promesa.catch(() => {
      if (CACHE_SUGERENCIAS.get(cacheKey) === promesa) {
        CACHE_SUGERENCIAS.delete(cacheKey);
      }
    });
    if (CACHE_SUGERENCIAS.size > CACHE_SUGERENCIAS_MAX) {
      CACHE_SUGERENCIAS.delete(CACHE_SUGERENCIAS.keys().next().value);
    }
  }
  return promesa;
}

// Contenedor visual de cada grid: la sección de sugerencias de anime/ver
// o el bloque .recomendaciones-ia-busqueda de la búsqueda. Si la carga
// falla se oculta entero: un bloque roto queda peor que no mostrarlo.
function contenedorDeGrid(grid) {
  return grid?.closest('section, .recomendaciones-ia-busqueda') || null;
}

export async function loadIaRecommendationsIntoGrid({
  searchTerm,
  prompt,
  grid,
  isStale,
  signal,
  crearAnimeCard,
  observerAnimeCards,
  max = 5,
  cacheKey = null
}) {
  if (!grid) return;

  const contenedor = contenedorDeGrid(grid);
  if (contenedor) contenedor.style.display = '';

  try {
    const promptFinal = prompt || buildSimilarAnimePrompt(searchTerm);
    const animes = cacheKey
      ? await fetchSugerenciasAnime(cacheKey, promptFinal, max)
      : await fetchRecommendationsFromPrompt(promptFinal, signal, max);

    if (isStale?.()) return;

    // Nombres con los que la IA resolvió esta tanda: el scroll infinito
    // los usa para pedir exclusiones en el siguiente prompt.
    grid.__nombresSugeridos = animes.map(a =>
      a.__nombreIa || a.title || a.titulo || a.name || ''
    );

    if (!animes.length) {
      grid.innerHTML = '';
      if (contenedor) contenedor.style.display = 'none';
      return;
    }

    // Crossfade skeleton → tarjetas: el grid se desvanece 140ms y las
    // cards nuevas entran con .card-entrar, en vez del salto seco de
    // innerHTML.
    grid.style.transition = 'opacity .14s ease';
    grid.style.opacity = '0';
    setTimeout(() => {
      if (isStale?.()) { grid.style.opacity = '1'; return; }
      grid.innerHTML = '';
      const fragment = document.createDocumentFragment();
      for (const anime of animes) {
        const card = crearAnimeCard(anime);
        card.classList.add('card-entrar');
        fragment.appendChild(card);
      }
      grid.appendChild(fragment);
      grid.style.opacity = '1';
      observerAnimeCards?.();
    }, 140);
  } catch (error) {
    if (error.name === 'AbortError' || isStale?.()) return;

    console.warn('[AI] Error al cargar recomendaciones:', error);
    if (contenedor) contenedor.style.display = 'none';
  }
}

export function buildFavoritesAnimePrompt(favoritos, excluidos = [], filtroExtra = '', cantidad = 5) {
  const listaFavoritos = favoritos.join(', ');
  const listaExcluidos = excluidos.length ? excluidos.join(', ') : 'Ninguno';
  const instruccionExtra = filtroExtra ? `\n* Considera esta especificación clave: ${filtroExtra}.` : '';

  return `Recomendador de anime. Basándote en los favoritos: ${listaFavoritos}, genera ${cantidad} títulos de animes similares en género, tono o temática.

Reglas:
* NUNCA incluyas animes de esta lista: ${listaExcluidos}.${instruccionExtra}
* Solo títulos oficiales en romaji japonés, nunca en español ni inglés.
* Formato kebab-case (minúsculas, guiones en vez de espacios).
* Responde solo los ${cantidad} nombres separados por comas, sin explicaciones ni saltos de línea.`;
}

export function buildCustomSearchAnimePrompt(descripcion, excluidos = []) {
  const listaExcluidos = excluidos.length ? excluidos.join(', ') : 'Ninguno';

  return `Buscador de anime. Encuentra 5 animes que coincidan con: "${descripcion}".

Reglas:
* NUNCA incluyas animes de esta lista: ${listaExcluidos}.
* Solo títulos oficiales en romaji japonés, nunca en español ni inglés.
* Formato kebab-case (minúsculas, guiones en vez de espacios).
* Responde solo los 5 nombres separados por comas, sin explicaciones ni saltos de línea.`;
}
// Skeleton de carga para las filas de sugerencias IA: mismas clases que el
// estado "Generando..." de Recomendaciones (.anime-card.carga.generando).
// Se pintan al pedir sugerencias de un anime nuevo y loadIaRecommendationsIntoGrid
// las reemplaza con las tarjetas reales (o con el mensaje de error).
export function pintarSkeletonsSugerencias(grid, cantidad = 15) {
  if (!grid) return;
  grid.innerHTML = '';
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < cantidad; i++) {
    const card = document.createElement('div');
    card.className = 'anime-card show carga generando';
    card.innerHTML = '<div class="container-img"></div><strong></strong>';
    fragment.appendChild(card);
  }
  grid.appendChild(fragment);
}

// Skeletons de carga al final de la fila mientras llega la siguiente
// tanda del scroll infinito (misma clase .carga.generando que el estado
// "Generando..." de Recomendaciones).
function pintarSkeletonsCargaFinal(grid, cantidad) {
  const fragment = document.createDocumentFragment();
  const skeletons = [];
  for (let i = 0; i < cantidad; i++) {
    const card = document.createElement('div');
    card.className = 'anime-card show carga generando';
    card.innerHTML = '<div class="container-img"></div><strong></strong>';
    fragment.appendChild(card);
    skeletons.push(card);
  }
  grid.appendChild(fragment);
  return skeletons;
}

async function cargarMasSugerencias(grid, est) {
  est.cargando = true;
  const skeletons = pintarSkeletonsCargaFinal(grid, est.cantidadMas);
  try {
    // El prompt excluye lo que ya está en la fila, pero solo los
    // últimos `maxExcluidos` títulos para no inflar el prompt: la IA
    // rara vez repite a esa distancia y el resto queda deduplicado
    // por data-id al pintar. El tope debe cubrir al menos la carga
    // inicial (15) + varias tandas, si no los títulos viejos vuelven
    // a salir y el dedup deja la fila casi vacía.
    const excluidos = [...new Set(
      [...(grid.__nombresSugeridos || []), ...est.excluidos].filter(Boolean)
    )].slice(-est.maxExcluidos);
    const prompt = buildFavoritesAnimePrompt(est.favoritos, excluidos, '', est.cantidadMas);
    const animes = await fetchRecommendationsFromPrompt(prompt, est.getSignal(), est.cantidadMas);

    if (est.isStale()) {
      skeletons.forEach(card => card.remove());
      return;
    }

    if (!animes.length) {
      skeletons.forEach(card => card.remove());
      est.agotado = true;
      return;
    }

    const ids = new Set(
      [...grid.querySelectorAll('.anime-card[data-id]')].map(card => card.dataset.id)
    );
    const agregadas = [];
    const nombresNuevos = [];

    for (const anime of animes) {
      const clave = String(anime.id);
      if (ids.has(clave)) continue;
      ids.add(clave);

      const nombre = anime.__nombreIa || anime.title || anime.titulo || anime.name || '';
      if (nombre) {
        est.excluidos.add(nombre);
        nombresNuevos.push(nombre);
      }
      const cardNueva = est.crearAnimeCard(anime);
      cardNueva.classList.add('card-entrar');
      agregadas.push(cardNueva);
    }

    // Las nuevas ocupan el lugar exacto de los skeletons: se insertan
    // antes del primero y recién después se quitan los placeholders.
    // Así no depende de que los skeletons sigan siendo los últimos hijos
    // y la fila no "salta" al reemplazarlos.
    const referencia = skeletons.find(card => card.isConnected) || null;
    if (referencia) {
      agregadas.forEach(card => grid.insertBefore(card, referencia));
    } else {
      agregadas.forEach(card => grid.appendChild(card));
    }
    skeletons.forEach(card => card.remove());

    grid.__nombresSugeridos = [...(grid.__nombresSugeridos || []), ...nombresNuevos];
    est.observerAnimeCards?.();

    if (!agregadas.length) est.agotado = true;
  } catch (error) {
    skeletons.forEach(card => card.remove());
    if (error.name === 'AbortError' || est.isStale()) return;

    console.warn('[AI] Error al cargar más sugerencias:', error);
    est.agotado = true;
  } finally {
    est.cargando = false;
  }

  // Si tras agregar la tanda sigue habiendo poco margen por delante del
  // scroll, se encadena la siguiente de inmediato: así la fila siempre
  // mantiene un buffer de tarjetas cargadas y el usuario no llega al
  // borde antes de que llegue la nueva remesa.
  if (!est.agotado && !est.isStale() && !grid.querySelector('.anime-card.carga')) {
    const restante = grid.scrollWidth - (grid.scrollLeft + grid.clientWidth);
    if (restante < umbralCarga(grid, est)) {
      cargarMasSugerencias(grid, est);
    }
  }
}

// Umbral de disparo del scroll infinito. Si no se pasa uno explícito se
// calcula a partir del ancho de una tarjeta (~4 tarjetas de margen), para
// que la siguiente tanda llegue antes de que el usuario vea el borde.
function umbralCarga(grid, est) {
  if (est.umbral > 0) return est.umbral;
  const tarjeta = grid.querySelector('.anime-card:not(.carga)');
  const ancho = tarjeta ? tarjeta.getBoundingClientRect().width : 0;
  return Math.max(360, ancho * 4);
}

// Scroll infinito de la fila de sugerencias: al llegar al borde derecho
// se piden `cantidadMas` animes más (por defecto 5) mientras se muestran
// skeletons con clase .carga. El listener es único por grid —el nodo
// sobrevive a la navegación SPA— y cada llamada solo reemplaza el estado
// que consulta, así el anime nuevo no acumula listeners ni exclusiones.
export function attachSugerenciasInfiniteScroll({
  grid,
  favoritos = [],
  crearAnimeCard,
  observerAnimeCards,
  isStale = () => false,
  getSignal = () => undefined,
  cantidadMas = 5,
  umbral = 0,
  maxExcluidos = 120
}) {
  if (!grid) return;

  grid.__sugInfEstado = {
    favoritos, crearAnimeCard, observerAnimeCards, isStale, getSignal,
    cantidadMas, umbral, maxExcluidos,
    cargando: false,
    agotado: false,
    excluidos: new Set()
  };

  if (grid.__sugInfEscuchando) return;
  grid.__sugInfEscuchando = true;

  grid.addEventListener('scroll', () => {
    const est = grid.__sugInfEstado;
    if (!est || est.cargando || est.agotado || est.isStale()) return;
    // Mientras la primera tanda sigue en skeletons no se pide nada más.
    if (grid.querySelector('.anime-card.carga')) return;
    if (grid.scrollLeft + grid.clientWidth < grid.scrollWidth - umbralCarga(grid, est)) return;
    cargarMasSugerencias(grid, est);
  }, { passive: true });
}

// Núcleo compartido de las sugerencias IA de la ficha (/anime) y del
// reproductor (/ver): mismos skeletons, fetch con caché por id y scroll
// infinito. Cada página conserva su propio guard de "ya cargado" y su
// AbortController; aquí solo va el flujo de pintado.
export async function cargarSugerenciasIaEnSeccion({
  section,
  grid,
  tituloActual,
  signal,
  isStale = () => false,
  cacheKey,
  cantidad = 15,
  cantidadMas = 10
}) {
  if (!section || !grid || !tituloActual) return;

  // Mismo patrón que "Continuar Viendo": botones que desplazan la fila.
  // La rueda no se captura: el scroll vertical sigue moviendo la página.
  ['prev', 'next'].forEach(dir => {
    const btn = section.querySelector(`.scroll-btn-${dir}`);
    if (btn) btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
  });

  const prompt = buildFavoritesAnimePrompt([tituloActual], [tituloActual], '', cantidad);

  // En lugar de quedar las tarjetas del anime anterior (o vacío), se
  // muestran skeletons de carga; loadIaRecommendationsIntoGrid las
  // reemplaza al llegar la respuesta (o con el mensaje de error).
  pintarSkeletonsSugerencias(grid, cantidad);

  await loadIaRecommendationsIntoGrid({
    prompt,
    grid,
    isStale,
    signal,
    crearAnimeCard,
    observerAnimeCards,
    max: cantidad,
    cacheKey
  });

  // Al llegar al borde derecho de la fila se piden más animes (con
  // skeletons .carga) excluyendo los títulos que ya están visibles.
  attachSugerenciasInfiniteScroll({
    grid,
    favoritos: [tituloActual],
    crearAnimeCard,
    observerAnimeCards,
    isStale,
    getSignal: () => signal,
    cantidadMas
  });
}
