import { collection, doc, getDoc, getDocs, setDoc, deleteDoc } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";

import { auth, db } from "./firebase-login.js";
import { obtenerDatosAnimeCache, guardarDatosAnimeCache, normalizarDatosAnime } from "./cache-animes.js";
import { observerAnimeCards, mostrarPildora as mostrarPildoraUtil, crearAnimeCard, scrollFilaUnaTarjeta, attachWheelScrollHorizontal } from "./utils.js";
import { loadIaRecommendationsIntoGrid, buildFavoritesAnimePrompt, pintarSkeletonsSugerencias, attachSugerenciasInfiniteScroll } from "./ai-recommendations.js";
import { obtenerVistos, fijarVisto, suscribirVistos, desuscribirVistos, guardarVistosAnonimos } from "./progreso.js";
import { asegurarEstados, fijarEstado, fijarFavorito } from "./estados.js";
import { actualizarBusquedaPC } from "./header.js";

const paramsUrl = new URLSearchParams(location.search);
let id = paramsUrl.get("id") || paramsUrl.get("anime");
let animeActual = null; // Guardar referencia al anime actual para invertir orden
let ordenInvertido = false; // Estado del orden de capítulos
let overlayCompletadosActivo = false; // Evitar overlay duplicado al invertir
let filtroActual = 'todos'; // Estado del filtro: 'todos', 'vistos', 'no-vistos'
let paginaActual = 0; // Página actual (0-indexed)
let episodiosFiltrados = []; // Episodios después de aplicar filtro y orden
let vistosCache = []; // Cache de episodios vistos para evitar llamadas repetidas
let vistosCargados = false; // true cuando vistosCache refleja el estado real de Firestore
let primeraCarga = true; // Bandera para mostrar overlay solo en la primera carga
let episodiosApiConfirmados = false; // true cuando la API ya respondió: la lista de episodios está al día
let skipScrollAlPrimerNoVisto = false; // Para evitar scroll cuando viene de búsqueda/paginación manual
let sugerenciasController = null; // AbortController de la sección Sugerencias
let ultimoIdSugerencias = null; // Slug del anime para el que ya se pidieron sugerencias

const titulo = (id || "").replaceAll("-", " ").toLowerCase();
const tituloFormateado = titulo ? titulo.charAt(0).toUpperCase() + titulo.slice(1) : "";
if (tituloFormateado) document.title = "AniZen - " + tituloFormateado;

const userID = localStorage.getItem("userID");

const getCacheKey = id => `anime_${id}`;

const cargarDatosDesdeCache = id => {
  try {
    const data = localStorage.getItem(getCacheKey(id));
    if (!data) return null;
    return JSON.parse(data);
  } catch {
    return null;
  }
};

const actualizarCache = (id, anime) => {
  // setItem puede lanzar QuotaExceededError si localStorage está lleno:
  // sin este try la excepción cortaba cargarAnime antes de consultar la API.
  try {
    const existingData = localStorage.getItem(getCacheKey(id));
    const existingAnime = existingData ? JSON.parse(existingData) : null;

    const fechaActualizacion = existingAnime?._cachedAt || Date.now();
    const toCache = { ...anime, _cachedAt: fechaActualizacion };
    localStorage.setItem(getCacheKey(id), JSON.stringify(toCache));
  } catch (e) {
    console.warn('No se pudo actualizar la caché del anime:', e);
  }

  // Podar a 20 entradas. Las claves se listan sin parsear (barato); el
  // JSON.parse de cada anime_* —que incluye su array de episodios— solo se
  // hace cuando realmente hay más de 20, no en cada guardado.
  try {
    const claves = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key?.startsWith('anime_')) claves.push(key);
    }
    if (claves.length <= 20) return;

    const animes = [];
    for (const key of claves) {
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (data && data._cachedAt) {
          animes.push({ id: key, fecha: data._cachedAt });
        }
      } catch (e) {
        console.error(`Error al procesar anime ${key}:`, e);
        localStorage.removeItem(key);
      }
    }

    const animesOrdenados = animes.sort((a, b) => b.fecha - a.fecha);
    const animesAEliminar = animesOrdenados.slice(20);

    animesAEliminar.forEach(anime => {
      localStorage.removeItem(anime.id);
    });
  } catch (e) {
    console.error('Error al eliminar animes viejos:', e);
  }
};

// DOM references
const tituloEl = document.getElementById("titulo");
const statusEl = document.getElementById("status");
const portadaEl = document.getElementById("portada");
const descripcionEl = document.getElementById("descripcion");
const generoContainer = document.querySelector(".genero");
const capContenedor = document.getElementById("capitulos");
const filtroCapitulo = document.getElementById("filtro-episodio");
const ratingEl = document.getElementById("rating");
const initLoadingCap = document.getElementById("init-loading-cap");
const info1El = document.getElementById("info1");

function quitarTildesYEspacios(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ /g, '-')
    .toLowerCase();
}

const renderGeneros = (container, generos) => {
  container.innerHTML = '';
  if (generos && generos.length) {
    const generosUnicos = [
      ...new Map(
        generos.map(g => [
          quitarTildesYEspacios(g).toLowerCase(),
          g
        ])
      ).values()
    ];

    generosUnicos.slice(0, 5).forEach(g => {
      const a = document.createElement('a');
      const span = document.createElement('span');
      span.className = 'genre-texto';
      span.textContent = g;
      a.appendChild(span);
      a.className = 'genre-link';
      const generoUrl = g.toLowerCase() === 'aventuras' ? 'aventura' : g;
      a.href = `/?DirectorioAV1&genre=${quitarTildesYEspacios(generoUrl)}`;


      container.appendChild(a);
      a.classList.add('cargado');
    });
  } else {
    container.textContent = '';
  }
};

// Renderizar relacionados
let capituloToggleInProgress = false;
let estadoToggleInProgress = false;

// Función auxiliar para convertir el slug en un título legible
// Ej: "kabushikigaisha-magi-lumiere" -> "Kabushikigaisha Magi Lumiere"
const formatTitleFromSlug = (slug) => {
  if (!slug) return 'Sin título';
  return slug
    .split('-')
    .map(word => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
};

const SITE_URL = 'https://ani.zenlite.workers.dev';

const setMetaTag = (attr, key, content) => {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
};

const actualizarMetadatosSEO = anime => {
  const tituloFormateado = formatTitleFromSlug(anime.titulo);
  const descripcionBase = anime.descripcion || `Mira ${tituloFormateado} online gratis en HD, sin anuncios ni registro, en AniZen.`;
  const descripcion = descripcionBase.length > 160 ? `${descripcionBase.slice(0, 157)}...` : descripcionBase;
  const urlCanonica = `${SITE_URL}/anime?id=${encodeURIComponent(anime.titulo || id || '')}`;
  const { cdnUrl, fallbackUrl } = getPortadaUrl(anime);
  const imagen = cdnUrl || fallbackUrl || `${SITE_URL}/icons/ogimagen.png`;
  const numEpisodios = Array.isArray(anime.episodios) ? anime.episodios.length : 0;

  document.title = `AniZen - ${tituloFormateado} | Anime Online Gratis HD`;

  setMetaTag('name', 'description', descripcion);
  setMetaTag('name', 'robots', 'index, follow');

  setMetaTag('property', 'og:type', 'website');
  setMetaTag('property', 'og:url', urlCanonica);
  setMetaTag('property', 'og:title', `${tituloFormateado} - Ver Anime Online Gratis | AniZen`);
  setMetaTag('property', 'og:description', descripcion);
  setMetaTag('property', 'og:image', imagen);
  setMetaTag('property', 'og:site_name', 'AniZen');
  setMetaTag('property', 'og:locale', 'es_ES');

  setMetaTag('name', 'twitter:card', 'summary_large_image');
  setMetaTag('name', 'twitter:url', urlCanonica);
  setMetaTag('name', 'twitter:title', `${tituloFormateado} - Ver Anime Online Gratis | AniZen`);
  setMetaTag('name', 'twitter:description', descripcion);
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
    '@type': 'TVSeries',
    name: tituloFormateado,
    url: urlCanonica,
    image: imagen,
    description: descripcion,
    inLanguage: 'es',
    ...(anime.generos?.length ? { genre: anime.generos.slice(0, 5) } : {}),
    ...(numEpisodios ? { numberOfEpisodes: numEpisodios } : {}),
    ...(anime.score ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: anime.score, bestRating: 10 } } : {})
  });
};

const animeDetailsGridEl = document.querySelector('.anime-details');
const seccionRelacionadosEl = document.getElementById('relacionados');

// La fila container4 del grid siempre existe en grid-template-areas;
// sin esta clase su gap queda aunque #relacionados este oculto.
function actualizarGridAnimeDetails() {
  if (!animeDetailsGridEl || !seccionRelacionadosEl) return;
  const visible = getComputedStyle(seccionRelacionadosEl).display !== 'none';
  animeDetailsGridEl.classList.toggle('sin-relacionados', !visible);
}
actualizarGridAnimeDetails();

function renderRelacionados(anime) {
  const relacionadosContainer = document.getElementById('animes-relacionados');
  const relacionadosSection = document.getElementById('relacionados');
  const initLoading = document.getElementById('init-loading-relacionados');

  // Soporte por si tu objeto usa la propiedad 'relacionados' o 'relations'
  const listaRelaciones = anime?.relacionados || anime?.relations;

  if (!relacionadosContainer || !listaRelaciones?.length) {
    if (relacionadosSection) relacionadosSection.style.display = 'none';
    actualizarGridAnimeDetails();
    return;
  }

  if (relacionadosSection) relacionadosSection.style.display = 'flex';
  actualizarGridAnimeDetails();
  if (initLoading) initLoading.style.display = 'block';
  relacionadosContainer.innerHTML = '';

  const getRelationText = (type) => {
    const types = {
      1: 'Precuela', 2: 'Secuela', 3: 'Ambientación Alternativa', 4: 'Versión alternativa',
      5: 'Historia paralela', 6: 'Resumen', 7: 'Historia completa', 8: 'Historia principal', 10: 'Otro'
    };
    return types[type] || `Tipo ${type}`; 
  };

  try {
    const animesProcesados = [];
    const idsAgregados = new Set();

    listaRelaciones.forEach(relacionado => {
      // Evitamos procesar duplicados
      if (!relacionado.id || idsAgregados.has(relacionado.id)) return;
      idsAgregados.add(relacionado.id);

      // Extraemos el año
      let yearStr = 'Desconocido';
      let rawYear = 9999;
      if (relacionado.startDate) {
        const dateMatch = String(relacionado.startDate).match(/(\d{4})/);
        if (dateMatch) {
          yearStr = dateMatch[1];
          rawYear = parseInt(yearStr, 10);
        }
      }

      animesProcesados.push({
        id: relacionado.id,
        slug: relacionado.slug,
        title: formatTitleFromSlug(relacionado.slug),
        relation: getRelationText(relacionado.type),
        coverImage: `https://cdn.animeav1.com/covers/${relacionado.id}.jpg`,
        yearStr,
        rawYear
      });
    });

    // Ordenamos cronológicamente
    animesProcesados.sort((a, b) => a.rawYear - b.rawYear);

    if (animesProcesados.length > 0) {
      const fragment = document.createDocumentFragment();
      const timelineContainer = document.createElement('div');
      timelineContainer.className = 'timeline-container';

      animesProcesados.forEach((item, index) => {
        const node = document.createElement('div');
        node.className = 'timeline-node';
        

        const lineaHtml = (index < animesProcesados.length - 1) ? '<div class="timeline-line"></div>' : '';
        
        node.innerHTML = `
          <div class="timeline-head">
            <span class="timeline-year">${item.yearStr}</span>
            ${lineaHtml}
          </div>
          <a href="/anime?id=${item.slug}" class="timeline-card-link" id="anime-${item.id}">
            <div class="timeline-card-horizontal">
              <img src="${item.coverImage}" alt="${item.title}" class="timeline-cover" onerror="this.src='img/loading.png'">
              <div class="timeline-info">
                <h4 class="timeline-title">${item.title}</h4>
                <span class="timeline-relation">${item.relation}</span>
              </div>
            </div>
          </a>
        `;
        
        timelineContainer.appendChild(node);
      });

      fragment.appendChild(timelineContainer);
      relacionadosContainer.appendChild(fragment);

// CÓDIGO CORREGIDO
      attachWheelScrollHorizontal(timelineContainer);

      if (typeof observerAnimeCards === 'function') {
        observerAnimeCards(relacionadosContainer.querySelectorAll('.anime-card:not(.show)'));
      }
    } else {
      if (relacionadosSection) relacionadosSection.style.display = 'none';
      actualizarGridAnimeDetails();
    }

  } catch (error) {
    if (relacionadosSection) relacionadosSection.style.display = 'none';
    actualizarGridAnimeDetails();
    console.error('Error al renderizar animes relacionados:', error);
  } finally {
    if (initLoading) initLoading.style.display = 'none';
  }
}

// Sugerencias generadas por IA a partir del anime actual.
// La sección siempre es visible: el HTML ya trae skeletons de carga.
async function cargarSugerenciasIA(anime) {
  const section = document.getElementById('sugerencias');
  const grid = document.getElementById('anime-grid-sugerencias');
  if (!section || !grid) return;

  const slugActual = anime.titulo || id;
  if (!slugActual || ultimoIdSugerencias === slugActual) {
    console.log('[Lazy] Sugerencias ya cargadas para', slugActual, '- skip');
    return;
  }
  ultimoIdSugerencias = slugActual;
  console.log('[Lazy] Cargando sugerencias IA de', slugActual);

  if (sugerenciasController) sugerenciasController.abort();
  sugerenciasController = new AbortController();
  const signal = sugerenciasController.signal;

  // Mismo patrón que "Continuar Viendo": botones que desplazan la fila.
  // La rueda no se captura: el scroll vertical sigue moviendo la página.
  ['prev', 'next'].forEach(dir => {
    const btn = section.querySelector(`.scroll-btn-${dir}`);
    if (btn) btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
  });

  const tituloActual = formatTitleFromSlug(slugActual);
  const prompt = buildFavoritesAnimePrompt([tituloActual], [tituloActual], '', 15);

  // En lugar de quedar las tarjetas del anime anterior (o vacío), se
  // muestran skeletons de carga; loadIaRecommendationsIntoGrid las
  // reemplaza al llegar la respuesta (o con el mensaje de error).
  pintarSkeletonsSugerencias(grid, 15);

  await loadIaRecommendationsIntoGrid({
    prompt,
    grid,
    isStale: () => ultimoIdSugerencias !== slugActual,
    signal,
    crearAnimeCard,
    observerAnimeCards,
    max: 15,
    // Misma clave que usa la sección de ver: si se navega anime → ver del
    // mismo id, las sugerencias se comparten sin repetir la llamada.
    cacheKey: id || slugActual
  });

  // Al llegar al borde derecho de la fila se piden 10 más (con skeletons
  // .carga) excluyendo los títulos que ya están visibles.
  attachSugerenciasInfiniteScroll({
    grid,
    favoritos: [tituloActual],
    crearAnimeCard,
    observerAnimeCards,
    isStale: () => ultimoIdSugerencias !== slugActual,
    getSignal: () => signal,
    cantidadMas: 10
  });
}

// Las sugerencias están al final de la ficha: pedirlas en cada render
// gastaba una llamada a la API de IA aunque el usuario nunca llegara a
// verlas. Se difieren con IntersectionObserver (50px de margen: solo
// cargan cuando ya casi se ven) y el disparo usa animeActual para tomar
// siempre la versión más reciente.
let observerSugerenciasAnime = null;
const MARGEN_SUGERENCIAS = 50;

function programarSugerenciasIA() {
  const section = document.getElementById('sugerencias');
  const disparar = () => {
    if (!animeActual) return;
    console.log('[Lazy] Disparando sugerencias IA para', animeActual.titulo || id);
    cargarSugerenciasIA(animeActual);
  };
  if (!section || typeof IntersectionObserver === 'undefined') {
    console.log('[Lazy] Sin sección u observer, cargando ya');
    disparar();
    return;
  }
  if (!observerSugerenciasAnime) {
    observerSugerenciasAnime = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          console.log('[Lazy] #sugerencias visible, disparando');
          disparar();
        }
      }
    }, { rootMargin: `${MARGEN_SUGERENCIAS}px 0px` });
    observerSugerenciasAnime.observe(section);
    console.log('[Lazy] Observando #sugerencias');
  }
  // Si la sección ya está a la vista al renderizar (p. ej. re-render con
  // datos de Firestore/API sin moverse), el observer no redispara. El
  // check va en rAF: medir síncrono aquí corre con las imágenes aún sin
  // cargar y el layout "comprimido" marca como visible algo que luego
  // baja del fold. height > 0 evita falsos positivos con display:none.
  requestAnimationFrame(() => {
    const rect = section.getBoundingClientRect();
    if (rect.height > 0 &&
        rect.top < window.innerHeight + MARGEN_SUGERENCIAS &&
        rect.bottom > -MARGEN_SUGERENCIAS) {
      console.log('[Lazy] #sugerencias ya visible, cargando directo');
      disparar();
    } else {
      console.log('[Lazy] #sugerencias fuera de vista, esperando scroll');
    }
  });
}

const BANNER_PESO_MIN_BYTES = 7 * 1024;
const BANNER_PESO_PROXIES = [
  'https://anizenlite.netlify.app/.netlify/functions/banner-peso',
];

// Peso del banner ya consultado, por URL: aplicarFondoAnime corre en cada
// renderAnime (caché, Firestore y API) y sin esto cada render esperaba una
// función de Netlify antes de pintar el fondo. Solo se cachean resultados
// positivos: un fallo transitorio de los proxies no debe vetar el banner
// para siempre.
const pesoBannerCache = new Map();

async function obtenerPesoBanner(url) {
  if (!url) return null;
  if (pesoBannerCache.has(url)) return pesoBannerCache.get(url);

  const consulta = (async () => {
    const q = `?url=${encodeURIComponent(url)}`;

    for (const base of BANNER_PESO_PROXIES) {
      try {
        const res = await fetch(`${base}${q}`);
        if (!res.ok) continue;
        const { bytes } = await res.json();
        if (typeof bytes === 'number' && bytes > 0) return bytes;
      } catch {
        /* Pasa al siguiente proxy si este falla */
      }
    }
    return null;
  })();

  // El Map guarda la promesa: llamadas concurrentes comparten la misma
  // consulta en vez de duplicarla.
  pesoBannerCache.set(url, consulta);
  const peso = await consulta;
  if (peso === null) pesoBannerCache.delete(url);
  return peso;
}

async function esBannerValido(url) {
  const peso = await obtenerPesoBanner(url);
  return typeof peso === 'number' && peso >= BANNER_PESO_MIN_BYTES;
}

// Función helper para obtener la URL del fondo con CDN + fallback
function getFondoUrl(anime) {
  let animeId = anime.id;

  if (!animeId && anime.url) {
    animeId = anime.url.replace(/\/+$/, '').split('/').pop();
  } else if (!animeId && (anime.titulo || anime.title)) {
    animeId = quitarTildesYEspacios(anime.titulo || anime.title);
  }

  const cdnUrl = animeId ? `https://cdn.jkdesa.com/assets/images/animes/image/${animeId}.jpg` : null;
  const fallbackUrl = anime.portada || anime.image || anime.cover || '';

  return { cdnUrl, fallbackUrl };
}

async function aplicarFondoAnime(anime) {
  const { cdnUrl, fallbackUrl } = getFondoUrl(anime);
  const banner = anime.banner;
  const manual = anime.manual;

  // Si el usuario navegó a otro anime (o renderAnime() ya muestra una versión
  // más nueva de este mismo anime) mientras se validaba el banner, no debemos
  // pisar el fondo con datos viejos.
  const esVigente = () => animeActual === anime;

  const imagenUrl = manual ? banner : (banner && await esBannerValido(banner) ? banner : (cdnUrl || fallbackUrl));
  if (!esVigente()) return;

  document.body.style.setProperty('--background-image', imagenUrl ? `url(${imagenUrl})` : 'none');
  document.body.classList.add('fondo-animado');

  const urlParaVerificar = manual ? banner : (banner ? banner : cdnUrl);
  const urlDeRespaldo = manual ? (cdnUrl || fallbackUrl) : (banner ? (cdnUrl || fallbackUrl) : fallbackUrl);

  if (urlParaVerificar && urlDeRespaldo && urlParaVerificar !== urlDeRespaldo) {
    const imgCheck = new Image();
    imgCheck.src = urlParaVerificar;
    imgCheck.onerror = () => {
      if (!esVigente()) return;
      document.body.style.setProperty('--background-image', `url(${urlDeRespaldo})`);
    };
  }
}
function setAnimeDescripcion(descripcionEl, texto) {
  const descripcionCargando = document.getElementById('descripcion-cargando');
  if (descripcionCargando) descripcionCargando.style.display = 'none';
  if (!descripcionEl) return;

  const contenedor = descripcionEl.parentElement;
  if (!contenedor) return;

  // 1. Asignar texto e inicializar
  descripcionEl.textContent = texto;

  // Limpiar botón y eventos previos si se reutiliza el nodo
  const btnPrevio = contenedor.querySelector('.btn-toggle-desc');
  if (btnPrevio) btnPrevio.remove();

  contenedor.classList.add('Colapsard');
  contenedor.classList.remove('expanded');

  // 2. Medir desbordamiento tras el renderizado del DOM
  requestAnimationFrame(() => {
    const tieneDesbordamiento = descripcionEl.scrollHeight > descripcionEl.clientHeight;

    if (tieneDesbordamiento) {
      // Crear el botón
      const btn = document.createElement('button');
      btn.className = 'btn-toggle-desc';
      btn.textContent = 'Ver más';
      contenedor.appendChild(btn);

      btn.onclick = (e) => {
        e.stopPropagation(); // Evita accionar tarjetas o enlaces externos

        const estaColapsado = contenedor.classList.toggle('Colapsard');
        contenedor.classList.toggle('expanded');

        btn.textContent = estaColapsado ? 'Ver más' : 'Ver menos';
      };
    }
  });
}

// Función helper para obtener la URL de la portada
function getPortadaUrl(anime) {
  // Extrae el ID si viene de anime.url, anime.id o el título
  let animeId = anime.id;

  if (!animeId && anime.url) {
    animeId = anime.url.replace(/\/+$/, '').split('/').pop();
  } else if (!animeId && (anime.titulo || anime.title)) {
    animeId = quitarTildesYEspacios(anime.titulo || anime.title);
  }

  const cdnUrl = animeId ? `https://cdn.jkdesa.com/assets/images/animes/image/${animeId}.jpg` : null;
  const fallbackUrl = anime.portada || anime.image || anime.cover || '';

  return { cdnUrl, fallbackUrl };
}

// Aplicar al elemento <img>
function setAnimePortada(portadaEl, anime) {
  const { cdnUrl, fallbackUrl } = getPortadaUrl(anime);

  // Manejador de error para activar el fallback si el CDN devuelve 404
  portadaEl.onerror = function() {
    if (this.src !== fallbackUrl && fallbackUrl) {
      this.src = fallbackUrl;
    }
  };

  portadaEl.src = cdnUrl || fallbackUrl;
}

const renderAnime = anime => {
  // Se asigna al inicio (y no al final) para que las guardas de obsolescencia
  // de aplicarFondoAnime/crearBotonesEpisodios funcionen también en la rama
  // "Por estrenar", que retorna antes de llegar al final de la función.
  animeActual = anime;

  // Build info1 content dynamically
  const infoParts = [];
  // Transformar categoría según condiciones
  let categoriaTransformada = anime.category;
  if (anime.category) {
    const categoriaLower = anime.category.toLowerCase();
    if (categoriaLower === 'ova') {
      categoriaTransformada = 'ova';
    } else if (categoriaLower === 'ona') {
      categoriaTransformada = 'onas';
    } else if (categoriaLower === 'tv anime') {
      categoriaTransformada = 'tv-anime';
    } else if (categoriaLower === 'película') {
      categoriaTransformada = 'pelicula';
    }
    else if (categoriaLower === 'especial') {
      categoriaTransformada = 'especial';
    }
  }
//tranformas estado 
let estadoTransformado = anime.estado;
if (anime.estado) {
  const estadoLower = anime.estado.toLowerCase();
  if (estadoLower === 'en emisión' || estadoLower === 'en emision') {
    estadoTransformado = 'emision';
  } else if (estadoLower === 'finalizado') {
    estadoTransformado = 'finalizado';
  } else if (estadoLower === "por estrenar") {
    estadoTransformado = "proximamente";
  }
}
  //Add rating
  if (anime.score && parseFloat(String(anime.score).split(/\s+/)[0]) > 0) {
    infoParts.push(`<a href="/?Populares" class="span-text-anime1" id="scorecargado">${anime.score}</a>`);
  }
  // Add category
  if (categoriaTransformada && !categoriaTransformada.includes('Desconocido')) {
    infoParts.push(`<a href="/?DirectorioAV1&category=${categoriaTransformada}" class="span-text-anime1" id="categoriacargado">${anime.category}</a>`);
  }
  
  // Add year
  if (anime.startDate) {
    const yearMatch = String(anime.startDate).match(/(\d{4})/);
    const year = yearMatch ? yearMatch[1] : anime.startDate;
    infoParts.push(`<a href="/?DirectorioAV1&minYear=${year}&maxYear=${year}" class="span-text-anime1" id="anocargado">${year}</a>`);
  }
  
  // Add status with icon
  if (anime.estado) {
    infoParts.push(`<a href="/?DirectorioAV1&status=${estadoTransformado}" class="span-text-anime1 ${anime.estado.toLowerCase()}" id="statuscargado">${anime.estado}</a>`);
  }
  
  // Join with spaces
  info1El.innerHTML = infoParts.join(' ');

  tituloEl.textContent = formatTitleFromSlug(anime.titulo);
  tituloEl.onclick = () => (navigator.clipboard.writeText(anime.titulo), mostrarPildora("alerta texto"));
  
  const r = document.createRange();
  r.selectNodeContents(tituloEl);
  if (r.getClientRects().length >= 2) {
    tituloEl.style.setProperty("align-items", "start", "important");
  }
  
  document.getElementById("covercarga").classList.add("cargado");
  
  setAnimePortada(portadaEl, anime);
  portadaEl.classList.add("cargo")
  document.querySelector('.anime-container1').style.setProperty('--anime-portada', `url(${anime.portada})`);
  aplicarFondoAnime(anime);
  setAnimeDescripcion(descripcionEl, anime.descripcion);
  renderGeneros(generoContainer, anime.generos);
  
  // Mark all status buttons as loaded (they're already active from HTML)
  document.querySelectorAll('.btn-estado').forEach(btn => {
    btn.classList.add('cargado');
  });
  
  programarSugerenciasIA();
  
  const container = document.querySelector("#capitulos");

  if (anime.estado === "Por estrenar") {
    if (container) {
      container.style.minHeight = "unset";
      container.innerHTML = "<span id='anime-proximo-estrenar'>Próximamente en estreno. Los capítulos aún no están disponibles.</span>";
    }
    // Si no hay episodios, retornar. Si hay episodios (caso de actualización), continuar
    if (!anime.episodios || anime.episodios.length === 0) {
      const ctaText = document.querySelector('.cta__text strong');
      const ctaSmall = document.querySelector('.cta__text small');
      const contenedor = document.getElementById('contenedor-barra-progreso');
      if (ctaText) ctaText.textContent = 'Próximamente';
      if (ctaSmall) ctaSmall.textContent = '';
      if (contenedor) contenedor.href = '#';
      return;
    }
  }

  // Si el anime ya no está en "Por estrenar" o tiene episodios, limpiar el mensaje
  const mensajeProximoEstrenar = document.getElementById('anime-proximo-estrenar');
  if (mensajeProximoEstrenar) {
    mensajeProximoEstrenar.remove();
  }

  actualizarMetadatosSEO(anime);
  crearBotonesEpisodios(anime);
  renderRelacionados(anime);
};

const getAnchoColumna = () => {
  const li = capContenedor.querySelector('li');
  if (!li) return 0;
  const anchoLi = li.getBoundingClientRect().width;
  const gap = 16;
  return anchoLi + gap;
};

const debounce = (fn, delay = 200) => {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
};
const createEpisodeButton = (ep, vistos = new Set(), internalId) => {
  const li = document.createElement('li');
  const btn = document.createElement('a');
  // /ver?id= funciona en ambos contextos: en la SPA el router de
  // index.js lo intercepta y en anime.html standalone es ruta real.
  btn.href = `/ver?id=${id}&episode=${ep.number}`;
  btn.setAttribute('aria-label', `Ep ${ep.number}`);
  const visto = vistos.has(ep.number.toString());
  btn.className = `episode-btn ${visto ? 'ep-visto' : 'ep-no-visto'}`;
  btn.dataset.capitulo = String(ep.number);
  
  if (internalId) {
    const thumbWrap = document.createElement('div');
    thumbWrap.className = 'episode-thumb-wrap';

    const img = document.createElement('img');
    img.className = 'episode-thumb';
    img.src = `https://cdn.animeav1.com/screenshots/${internalId}/${ep.number}.jpg`;
    img.loading = 'lazy';
    img.alt = `Episodio ${ep.number}`;

    img.onerror = () => {
      btn.classList.add('no-thumb');
    };

    thumbWrap.appendChild(img);
    btn.appendChild(thumbWrap);
  }
  else {
    btn.classList.add('no-thumb');
  }
  
  const textSpan = document.createElement('span');
  textSpan.className = 'episode-text';
  textSpan.textContent = `Episodio ${
  ep.number !== undefined && ep.number !== null ? 
  ep.number : 
  (ep.title || 'desconocido')
}`;
  const playIcon = document.createElement('div');
  playIcon.className = "play-icon play-icon-anime";
  playIcon.alt = "ver";
  const icon = document.createElement('button');
  icon.className = 'icon-eye';
  icon.alt = 'visto';

  btn.appendChild(textSpan);
  btn.appendChild(playIcon);
  btn.appendChild(icon);
  li.appendChild(btn);

  btn.addEventListener('click', async () => {
    if (btn.classList.contains("ep-no-visto")) {
      await manejarEstadoEpisodio(btn, icon, ep);
    }
  });

  icon.addEventListener('click', e => {
    e.stopPropagation();
    e.preventDefault();
    manejarEstadoEpisodio(btn, icon, ep);
  });

  return li;
};

function obtenerInfoEstadoAnime() {
  const estado = (animeActual?.estado || document.getElementById('statuscargado')?.textContent || '').toLowerCase();
  return {
    estado,
    esFinalizado: estado.includes('finaliz') || estado.includes('conclu') || estado.includes('completed'),
    enEmision: estado.includes('emisi')
  };
}

function mostrarOverlayCapitulosCompletados() {
  // En la SPA la ficha es una sección de index: si el usuario ya salió, la
  // carga de episodios que la originó no debe celebrar en otra sección.
  // En anime.html standalone body siempre tiene la clase.
  if (!document.body.classList.contains('pagina-anime')) return false;
  // Evita duplicados usando el flag global
  if (overlayCompletadosActivo) return false;
  if (document.querySelector(".caps-completados-card")) return false;

  overlayCompletadosActivo = true;

  // Si el anime sigue en emisión no se "completa": se muestra variante "Al día"
  const { esFinalizado, enEmision } = obtenerInfoEstadoAnime();
  const alDia = enEmision && !esFinalizado;

  const overlay = document.createElement("div");
  overlay.className = "caps-completados-card";
  overlay.innerHTML = `
      <div class="caps-completados-icono">${alDia ? '✨' : '🏆'}</div>
      <div>
        <h3>${alDia ? '¡Al día!' : '¡Felicidades!'}</h3>
        <p>${alDia
          ? 'Has visto todos los capítulos disponibles. ¡Estás al día!'
          : 'Has visto todos los episodios disponibles.'}</p>
      </div>
  `;

  // La tarjeta y las píldoras son sistemas distintos: sin esto una pildora
  // (ej. "Episodio X Visto") puede seguir visible y solaparse con la tarjeta.
  document.querySelector('.pildora')?.remove();

  // Va en document.body (no en capContenedor): es position:fixed y así sobrevive
  // a los re-renders de crearBotonesEpisodios que limpian capContenedor.innerHTML
  document.body.appendChild(overlay);

  // Forzar el recálculo de estilos con el estado inicial (opacity 0) antes de
  // activar .show. Sin este reflow, si appendChild y el rAF caen en el mismo
  // frame el navegador aplica .show en el primer pintado y la transición no
  // llega a ejecutarse: la tarjeta aparece de golpe.
  void overlay.offsetWidth;
  requestAnimationFrame(() => overlay.classList.add("show"));

  setTimeout(() => {
    overlay.classList.remove("show");
    // transitionend tampoco se dispara con .animaciones-off (transition: none),
    // así que la eliminación va por tiempo: 450ms = duración de la transición.
    setTimeout(() => {
      overlay.remove();
      overlayCompletadosActivo = false;
    }, 500);
  }, 3000);

  return true;
}

// Celebración "Al día"/"Felicidades": se llama una sola vez desde cargarAnime
// cuando la API ya confirmó la lista de episodios. Con datos de caché o
// Firestore podría faltar el capítulo recién estrenado.
async function celebrarCapitulosCompletados(anime, targetId) {
  if (!primeraCarga || filtroActual !== 'todos') return;
  const episodios = Array.isArray(anime?.episodios) ? anime.episodios : [];
  if (!episodios.length) return;

  const vistos = (vistosCargados ? vistosCache : await obtenerCapitulosVistos(targetId)) || [];
  if (targetId !== id) return; // el usuario navegó a otro anime mientras tanto

  const vistosSet = new Set(vistos.map(String));
  if (episodios.every(ep => vistosSet.has(String(ep.number))) &&
      mostrarOverlayCapitulosCompletados()) {
    primeraCarga = false;
  }
}

// ==========================================
// 1. FUNCIONES AUXILIARES GLOBALES
// ==========================================

// ==========================================
// 2. FUNCIÓN PRINCIPAL OPTIMIZADA
// ==========================================
async function crearBotonesEpisodios(anime, resetPagina = true) {
    if (!anime) return;

    // Misma guarda que en cargarAnime: si el usuario navega a otro anime o
    // renderAnime() dispara una versión más nueva de este mismo anime mientras
    // hay awaits pendientes, esta llamada queda obsoleta y no debe tocar el
    // DOM, vistosCache ni Firestore con datos viejos.
    const targetId = id;
    const esObsoleto = () => targetId !== id || animeActual !== anime;

    overlayCompletadosActivo = false; // Reset flag al limpiar contenedor

    // Limpiar paginación al inicio para evitar saltos visuales
    const paginationContainer = document.getElementById('pagination-container');
    if (paginationContainer) {
        paginationContainer.style.display = 'none';
    }

    let episodios = Array.isArray(anime.episodios) ? anime.episodios : [];

    if (episodios.length === 0) {
        capContenedor.innerHTML = '<span class="span-carga">No hay capitulos disponibles</span>';
        if (initLoadingCap) initLoadingCap.style.display = 'none';
        capContenedor.classList.add("cargado");
        const ctaText = document.querySelector('.cta__text strong');
        const ctaSmall = document.querySelector('.cta__text small');
        const contenedor = document.getElementById('contenedor-barra-progreso');
        if (ctaText) ctaText.textContent = 'Sin capítulos';
        if (ctaSmall) ctaSmall.textContent = '';
        if (contenedor) contenedor.href = '#';
        return;
    }

    // Obtener episodios vistos (usar cache si está disponible)
    // Normalizar a string: Firestore puede tener números guardados y las
    // comparaciones de abajo usan ep.number.toString().
    // null = error de lectura: no marcar la caché como cargada para que la
    // próxima renderización reintente en lugar de usar una lista vacía falsa.
    const vistosObtenidos = vistosCache.length > 0 ? vistosCache : await obtenerCapitulosVistos(targetId);
    if (esObsoleto()) return;
    if (vistosObtenidos !== null) vistosCargados = true;
    let vistos = (vistosObtenidos || []).map(String);

    // Validar y limpiar episodios si es necesario
    // ep.number puede venir como número (ej. cap 0) y vistos guarda strings:
    // normalizar ambos lados a string para que "0" no se borre por error de tipo.
    const numerosValidos = new Set(episodios.map(ep => String(ep.number)));
    const vistosFiltrados = vistos.filter(num => numerosValidos.has(String(num)));

    if (vistos.length !== vistosFiltrados.length) {
        await actualizarCapitulosVistos(targetId, vistosFiltrados);
        if (esObsoleto()) return;
        vistos = vistosFiltrados;
        vistosCache = vistos; // Actualizar cache
    } else if (vistosCache.length === 0) {
        // Si es la primera carga, guardar en cache
        vistosCache = vistos;
    }

    // Set para las búsquedas de vistos: con series largas, includes() sobre
    // el array en cada filtro/episodio son O(N*M) comparaciones de strings.
    const vistosSet = new Set(vistos);

    // Aplicar filtro
    let episodiosFiltradosTemp = [...episodios];
    if (filtroActual === 'vistos') {
        episodiosFiltradosTemp = episodiosFiltradosTemp.filter(ep => vistosSet.has(ep.number.toString()));
    } else if (filtroActual === 'no-vistos') {
        episodiosFiltradosTemp = episodiosFiltradosTemp.filter(ep => !vistosSet.has(ep.number.toString()));
    }

    // Aplicar orden (crear copia invertida para no modificar el array original)
    if (ordenInvertido) {
        episodiosFiltradosTemp = [...episodiosFiltradosTemp].reverse();
    }

    // Guardar episodios filtrados globalmente
    episodiosFiltrados = episodiosFiltradosTemp;

    // CTA "Ver ahora" / "Continuar viendo": lleva al primer episodio no visto
    actualizarBotonVerAhora(episodios, vistos);

    // Mostrar mensaje si no hay resultados después del filtro
    if (episodiosFiltrados.length === 0 && episodios.length > 0) {
        capContenedor.innerHTML = ''; // Limpiar primero para parar cualquier animación

        let mensaje = '';
        if (filtroActual === 'vistos') {
            mensaje = 'No hay episodios vistos aún';
        } else if (filtroActual === 'no-vistos') {
            mensaje = '¡Ya has visto todos los episodios!';
        } else {
            mensaje = 'No hay episodios disponibles';
        }

        // Usar requestAnimationFrame para asegurar que el renderizado sea inmediato
        requestAnimationFrame(() => {
            if (esObsoleto()) return;
            capContenedor.innerHTML = `<span class="span-carga">${mensaje}</span>`;
            if (initLoadingCap) initLoadingCap.style.display = 'none';
            capContenedor.classList.add("cargado");

            // Ocultar paginación
            const paginationContainer = document.getElementById('pagination-container');
            if (paginationContainer) {
                paginationContainer.style.display = 'none';
            }
        });
        return;
    }

    // Resetear página si se solicita
    if (resetPagina) {
        paginaActual = 0;
    }
    capContenedor.innerHTML = '';
    // Paginación: 10 episodios por página
    const itemsPerPage = 10;

    // Ir directo a la página del primer no visto ANTES de pintar: antes se
    // renderizaba la página 0 y scrollAlPrimerNoVisto volvía a llamar a esta
    // función para repintar la página correcta (doble render completo).
    // skipScrollAlPrimerNoVisto lo activan la paginación, la búsqueda y los
    // cambios de progreso hechos desde fuera de esta página.
    if (skipScrollAlPrimerNoVisto) {
        skipScrollAlPrimerNoVisto = false;
    } else {
        const indicePrimerNoVisto = episodiosFiltrados.findIndex(ep => !vistosSet.has(ep.number.toString()));
        if (indicePrimerNoVisto >= 0) {
            paginaActual = Math.floor(indicePrimerNoVisto / itemsPerPage);
        }
    }

    const totalPaginas = Math.ceil(episodiosFiltrados.length / itemsPerPage);

    // Obtener episodios de la página actual
    const startIndex = paginaActual * itemsPerPage;
    const endIndex = Math.min(startIndex + itemsPerPage, episodiosFiltrados.length);
    const episodiosAMostrar = episodiosFiltrados.slice(startIndex, endIndex);

    // Renderizado en bloque con DocumentFragment
    const fragment = document.createDocumentFragment();
    episodiosAMostrar.forEach(ep => fragment.appendChild(createEpisodeButton(ep, vistosSet, anime.internalId)));
    capContenedor.appendChild(fragment);

    if (initLoadingCap) initLoadingCap.style.display = 'none';

    capContenedor.classList.add("cargado");
    capContenedor.style.setProperty("--caps", episodios.length);

    // Activar botón de invertir después de renderizar los capítulos
    const btnInvertirCaps = document.getElementById('btn-invertir-caps');
    if (btnInvertirCaps) {
        btnInvertirCaps.disabled = false;
    }

    // El contenedor usa CSS para limitar la altura (max-height en CSS)

    // Crear paginación si hay más de una página
    if (totalPaginas > 1) {
        crearPaginacion(episodiosFiltrados.length, itemsPerPage);
    } else {
        const paginationContainer = document.getElementById('pagination-container');
        if (paginationContainer) {
            paginationContainer.style.display = 'none';
        }
    }
}

// ==========================================
// 3. FUNCIÓN DE PAGINACIÓN
// ==========================================
function crearPaginacion(totalEpisodios, itemsPerPage) {
    const paginationContainer = document.getElementById('pagination-container');
    const paginationInfo = document.getElementById('pagination-info');
    const paginationText = document.getElementById('pagination-text');
    const paginationOptions = document.getElementById('pagination-options');
    const btnPagination = document.getElementById('btn-pagination');

    if (!paginationContainer) return;

    // Mostrar el contenedor de paginación
    paginationContainer.style.display = 'flex';

    // Calcular el rango actual basado en la página
    const startIndex = paginaActual * itemsPerPage;
    const endIndex = Math.min((paginaActual + 1) * itemsPerPage, totalEpisodios);

    // Obtener los episodios de la página actual para mostrar sus números reales
    const episodiosEnPagina = episodiosFiltrados.slice(startIndex, endIndex);
    const capInicio = episodiosEnPagina.length > 0 ? episodiosEnPagina[0].number : 0;
    const capFin = episodiosEnPagina.length > 0 ? episodiosEnPagina[episodiosEnPagina.length - 1].number : 0;

    // Actualizar el texto de información con números de capítulo reales
    paginationInfo.textContent = `Mostrando episodios ${capInicio}-${capFin} de ${totalEpisodios}`;

    // Actualizar el texto del botón con números de capítulo reales
    paginationText.textContent = `caps ${capInicio}-${capFin}`;

    // Generar opciones de paginación
    paginationOptions.innerHTML = '';
    const totalPaginas = Math.ceil(totalEpisodios / itemsPerPage);

    for (let i = 0; i < totalPaginas; i++) {
        const pagStartIndex = i * itemsPerPage;
        const pagEndIndex = Math.min((i + 1) * itemsPerPage, totalEpisodios);
        const episodiosPagina = episodiosFiltrados.slice(pagStartIndex, pagEndIndex);

        const pagCapInicio = episodiosPagina.length > 0 ? episodiosPagina[0].number : 0;
        const pagCapFin = episodiosPagina.length > 0 ? episodiosPagina[episodiosPagina.length - 1].number : 0;

        const option = document.createElement('button');
        option.className = 'pagination-option';
        option.textContent = `caps ${pagCapInicio}-${pagCapFin}`;
        option.dataset.pagina = i;

        if (i === paginaActual) {
            option.classList.add('active');
        }

        option.addEventListener('click', () => {
            // Actualizar la página actual
            paginaActual = i;

            // Evitar scroll al primer no visto cuando se cambia de página manualmente
            skipScrollAlPrimerNoVisto = true;

            // Cerrar el dropdown
            btnPagination.classList.remove('open');
            paginationOptions.classList.remove('open');

            // Regenerar los episodios con la nueva página (sin resetear)
            if (animeActual) {
                crearBotonesEpisodios(animeActual, false);
            }
        });

        paginationOptions.appendChild(option);
    }

    // Manejar el toggle del dropdown
    btnPagination.onclick = (e) => {
        e.stopPropagation();
        btnPagination.classList.toggle('open');
        paginationOptions.classList.toggle('open');
    };

    // Cerrar el dropdown al hacer clic fuera. El listener se registra una
    // sola vez: crearPaginacion se llama en cada cambio de filtro/página y
    // sin esta guarda se acumularían listeners en document.
    if (btnPagination && paginationOptions && !crearPaginacion._listenerCierre) {
      crearPaginacion._listenerCierre = true;
      document.addEventListener('click', (e) => {
        if (!btnPagination.contains(e.target) && !paginationOptions.contains(e.target)) {
          btnPagination.classList.remove('open');
          paginationOptions.classList.remove('open');
        }
      });
    }
}

// ==========================================
// 4. CONFIGURACIÓN DE BOTONES FUERA DE LA FUNCIÓN
// ==========================================
let invertirDebounceTimer = null;

function setupInvertirButton() {
    const btnInvertirCaps = document.getElementById('btn-invertir-caps');
    if (btnInvertirCaps) {
        // Clonar para limpiar listeners viejos
        const newBtn = btnInvertirCaps.cloneNode(true);
        btnInvertirCaps.parentNode.replaceChild(newBtn, btnInvertirCaps);

        newBtn.addEventListener('click', () => {
            if (invertirDebounceTimer) return; // Ignorar clicks durante debounce

            if (animeActual) {
                ordenInvertido = !ordenInvertido;
                crearBotonesEpisodios(animeActual, true); // true = resetear página

                // Debounce de 300ms para evitar spam
                invertirDebounceTimer = setTimeout(() => {
                    invertirDebounceTimer = null;
                }, 400);
            }
        });
    }
}

// Inicializar al evaluar el módulo: en la SPA anime.js se importa después
// de DOMContentLoaded y los listeners nunca se registrarían. Como módulo,
// este código corre con el DOM ya parseado.
setupInvertirButton();
setupFiltroBotones();

function setupFiltroBotones() {
    const botonesFiltro = document.querySelectorAll('.btn-filtro-cap');
    botonesFiltro.forEach(boton => {
        boton.addEventListener('click', () => {
            // Remover clase active de todos
            botonesFiltro.forEach(b => b.classList.remove('active'));
            // Agregar clase active al clickeado
            boton.classList.add('active');

            // Actualizar filtro
            filtroActual = boton.dataset.filtro;

            // Regenerar episodios con el nuevo filtro
            if (animeActual) {
                crearBotonesEpisodios(animeActual, true);
            }
        });
    });
}
// 1. Limpieza de capítulos (Corregido con setDoc + merge para evitar caídas si no existe el doc)
async function actualizarCapitulosVistos(animeId, episodiosLimpios) {
  try {
    const userId = auth.currentUser?.uid || localStorage.getItem("userID");
    if (!userId || userId === "null") {
      // Sin sesión la limpieza se guarda en el progreso anónimo local.
      guardarVistosAnonimos(animeId, episodiosLimpios.map(String));
      return;
    }

    const ref = doc(db, 'usuarios', userId, 'caps-vistos', animeId);
    
    // setDoc con merge es más seguro que updateDoc aquí
    await setDoc(ref, {
      episodiosVistos: episodiosLimpios
    }, { merge: true });
  } catch (error) {
    console.error("Error al limpiar los capítulos en Firestore:", error);
  }
}

// 2. Filtro de búsqueda con paginación (debounce de 500ms para evitar spam mientras escribe)
filtroCapitulo.addEventListener('input', debounce(() => {
  const filtro = filtroCapitulo.value.trim().toLowerCase();

  if (!filtro || !animeActual) return;

  // Priorizar el número exacto: al invertir la lista, "1023" no debe ganar a "23".
  let epIndex = episodiosFiltrados.findIndex(
    ep => ep.number.toString().toLowerCase() === filtro
  );

  // Si no existe un número exacto, conservar la búsqueda parcial por número o título.
  if (epIndex === -1) {
    epIndex = episodiosFiltrados.findIndex(ep =>
      ep.number.toString().includes(filtro) ||
      (ep.title && ep.title.toLowerCase().includes(filtro))
    );
  }

  if (epIndex >= 0) {
    // Calcular en qué página está el episodio
    const itemsPerPage = 10;
    const paginaObjetivo = Math.floor(epIndex / itemsPerPage);

    // Si estamos en una página diferente, cambiar a la página objetivo
    if (paginaObjetivo !== paginaActual) {
      paginaActual = paginaObjetivo;
      skipScrollAlPrimerNoVisto = true; // Evitar scroll al primer no visto después de búsqueda
      crearBotonesEpisodios(animeActual, false);
    }
  }
}, 500));

// 3. Manejador de clicks (Optimistic UI - Impecable)
async function manejarEstadoEpisodio(btn, icon, ep) {
  if (btn.dataset.loading === "true") return; 

  const animeId = id; 
  const tituloAnime = tituloEl.textContent;
  const marcandoComoVisto = !btn.classList.contains('ep-visto');
  
  // Marcar este botón como ocupado
  btn.dataset.loading = "true";

  // UI Optimista
  btn.classList.toggle('ep-visto', marcandoComoVisto);
  btn.classList.toggle('ep-no-visto', !marcandoComoVisto);
  icon.src = marcandoComoVisto ? '/icons/eye.svg' : '/icons/eye-slash.svg';

  try {
    await toggleCapituloVisto(animeId, tituloAnime, ep.number, marcandoComoVisto);
  } catch (e) {
    console.error('Error al cambiar estado, revirtiendo UI:', e);
    // Reversión local si falla
    btn.classList.toggle('ep-visto', !marcandoComoVisto);
    btn.classList.toggle('ep-no-visto', marcandoComoVisto);
    icon.src = !marcandoComoVisto ? '/icons/eye.svg' : '/icons/eye-slash.svg';
  } finally {
    // Liberar el botón pase lo que pase (éxito o error)
    delete btn.dataset.loading;
  }
}

// 4. Guardado en Firestore (delegado al store compartido progreso.js)
// El store actualiza la caché compartida de forma optimista antes de
// escribir, así la sección ver ya ve el capítulo marcado al navegar.
async function toggleCapituloVisto(animeId, titulo, episodio, esVisto) {
  capituloToggleInProgress = true;

  try {
    // extrasVistos: el store lo invoca solo en el alta con la lista nueva
    // completa; aquí se calcula esFinalizadoPorVistos igual que antes.
    const nuevos = await fijarVisto(animeId, episodio, esVisto, {
      titulo,
      portada: animeActual?.portada,
      extrasVistos: (lista) => {
        const statusElement = document.getElementById('statuscargado');
        const estadoTexto = statusElement ? statusElement.textContent : '';
        const esFinalizadoPorEstado = estadoTexto === 'Finalizado' || estadoTexto === 'Concluido';
        const totalFiltrados = episodiosFiltrados.length;
        const numsFiltrados = new Set(episodiosFiltrados.map(ef => String(ef.number)));
        const vistosFiltrados = lista.filter(ep => numsFiltrados.has(String(ep))).length;
        return {
          esFinalizadoPorVistos: esFinalizadoPorEstado && vistosFiltrados >= totalFiltrados && totalFiltrados > 0
        };
      }
    });

    // La memoria del store ya refleja el estado confirmado por Firestore.
    vistosCache = nuevos.map(String);
    vistosCargados = true;

    // Lógicas de UI post-confirmación
    actualizarBotonVerAhora(animeActual?.episodios || [], vistosCache);

    // Si el capítulo marcado completa el anime, se muestra la tarjeta de
    // felicitación en lugar de la píldora "Episodio X Visto". Se comprueba
    // contra la lista real de episodios: los botones del DOM solo incluyen
    // la página visible, así que contarlos daría falsos positivos.
    const episodiosAnime = Array.isArray(animeActual?.episodios) ? animeActual.episodios : [];
    const vistosSet = new Set(vistosCache);
    const todosVistos = episodiosAnime.length > 0 &&
      episodiosAnime.every(ep => vistosSet.has(String(ep.number)));
    const overlayMostrado = esVisto && todosVistos && mostrarOverlayCapitulosCompletados();

    if (!overlayMostrado) {
      mostrarPildora("capvisto", esVisto, null, episodio);
    }

  } catch (error) {
    console.error("Error guardando en Firestore:", error);
    throw error;
  } finally {
    capituloToggleInProgress = false;
  }
}

// ==========================================
// 4b. SINCRONIZACIÓN VÍA STORE COMPARTIDO
// ==========================================
// progreso.js mantiene el estado real de caps-vistos para toda la SPA.
// Esta suscripción repinta los botones cuando el estado cambia desde
// fuera de esta página (p. ej. toggles hechos en la sección ver) sin
// volver a leer Firestore.
let fnVistosSuscripcion = null;
let animeSuscritoVistos = null;

function aplicarVistosEnMemoria(vistos) {
  vistosCache = [...vistos];
  vistosCargados = true;
}

// Actualiza las clases de los botones ya renderizados (la página visible
// tiene máx. 10) y el CTA "Ver ahora". Si hay filtro activo se regenera
// la lista porque la membresía de 'vistos'/'no-vistos' cambió.
function refrescarBotonesVistos() {
  if (!animeActual || !capContenedor) return;
  const vistosSet = new Set(vistosCache);
  capContenedor.querySelectorAll('.episode-btn').forEach(btn => {
    const num = btn.dataset.capitulo;
    if (num == null) return;
    btn.classList.toggle('ep-visto', vistosSet.has(num));
    btn.classList.toggle('ep-no-visto', !vistosSet.has(num));
  });
  actualizarBotonVerAhora(animeActual.episodios || [], vistosCache);
  if (filtroActual !== 'todos') {
    // La membresía del filtro puede cambiar: regenerar sin que el scroll
    // al primer no visto salte de página mientras el usuario hace clicks.
    skipScrollAlPrimerNoVisto = true;
    crearBotonesEpisodios(animeActual, false);
  }
}

function asegurarSuscripcionVistos() {
  if (animeSuscritoVistos === id) return;
  if (fnVistosSuscripcion) desuscribirVistos(animeSuscritoVistos, fnVistosSuscripcion);
  animeSuscritoVistos = id;
  fnVistosSuscripcion = (vistos) => {
    if (animeSuscritoVistos !== id || !document.body.classList.contains('pagina-anime')) return;
    aplicarVistosEnMemoria(vistos);
    refrescarBotonesVistos();
  };
  suscribirVistos(id, fnVistosSuscripcion);
}

// 5. Carga inicial: delega en el store compartido (progreso.js). Si el
// estado ya está en memoria —p. ej. se acaba de ver/modificar en la
// sección ver— devuelve al instante sin ir a Firestore.
async function obtenerCapitulosVistos(animeId) {
  try {
    await auth.authStateReady();

    // Sin sesión, obtenerVistos lee el progreso anónimo de localStorage.
    // null = error sin semilla local: el llamador no marca la caché como
    // cargada y la próxima renderización reintenta.
    return await obtenerVistos(animeId);
  } catch (error) {
    console.error("Error al obtener capítulos vistos:", error);
    return null;
  }
}
// Función optimizada para comparar datos según la nueva estructura del backend
function compararDatos(a, b) {
  // Validación rápida de nulos/undefined
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') {
    return a === b;
  }

  // Función de comparación rápida de strings: null, undefined y '' se
  // consideran equivalentes para no generar escrituras fantasma en
  // Firestore por diferencias de tipo (null vs undefined, number vs string).
  const strEqual = (str1, str2) => {
    const norm = v => (v === null || v === undefined) ? '' : String(v).trim();
    return norm(str1) === norm(str2);
  };

  // Comparación de campos básicos (actualizados según nuevo backend)
  const camposBasicos = [
    ['titulo', strEqual],
    ['portada', strEqual],
    ['banner', strEqual],
    ['descripcion', strEqual],
    ['estado', strEqual],
    ['category', strEqual],
    ['startDate', strEqual],
    ['internalId', strEqual],
    ['id', strEqual], // Nuevo campo obligatorio
    ['score', strEqual]
  ];

  if (camposBasicos.some(([campo, comparar]) => 
    !comparar(a[campo], b[campo]))
  ) {
    return false;
  }

  // Comparación de arrays de géneros (undefined y [] se tratan igual)
  const generosA = a.generos || [];
  const generosB = b.generos || [];
  if (generosA.length !== generosB.length || !generosA.every((g, i) => strEqual(g, generosB[i]))) {
    return false;
  }

  // Función para comparar arrays de objetos con claves específicas
  const compararArrays = (arrA, arrB, keys) => {
    if (arrA?.length !== arrB?.length) return false;
    
    const normalizar = (obj) => 
      keys.map(k => String(obj?.[k] || '').trim().toLowerCase());
    
    const aSorted = [...arrA].sort((x, y) => 
      normalizar(x).join('|').localeCompare(normalizar(y).join('|'))
    );
    
    const bSorted = [...arrB].sort((x, y) => 
      normalizar(x).join('|').localeCompare(normalizar(y).join('|'))
    );
    
    return aSorted.every((item, i) => 
      normalizar(item).join('|') === normalizar(bSorted[i]).join('|')
    );
  };

  // Comparar episodios y relacionados
  return (
    compararArrays(a.episodios || [], b.episodios || [], ['number']) &&
    compararArrays(a.relacionados || [], b.relacionados || [], ['slug', 'type', 'startDate', 'id'])
  );
}

// Función simplificada para normalizar datos de la API (sin sources[0].data)
function normalizarDatosAPI(data) {
  if (!data) {
    return null;
  }

  // Ya no tenemos el formato con sources[0].data - formato directo simplificado
  return {
    id: data.id || '', // Nuevo campo obligatorio
    titulo: data.title || '',
    internalId: data.internalId || '',
    portada: data.cover || '',
    banner: data.banner || '',
    descripcion: data.synopsis || '',
    generos: data.genres || [],
    estado: data.status || null,
    category: data.category || null,
    startDate: data.startDate || null,
    episodios: (data.episodes || []).map(ep => ({ number: ep.number })),
    relacionados: (data.relations || [])
      .filter(ep => ep && ep.slug)
      .map(ep => ({ slug: ep.slug, type: ep.type, startDate: ep.startDate, id: ep.id })) || [],
    // Campos adicionales según función
    type: data.type || null, // Para search
    chapter: data.chapter || null, // Para getLatestEpisodes
    url: data.url || null, // Para search
    score: data.score || null
  };
}

// Firestore puede contener servidores agregados manualmente. Los arrays no se
// fusionan con `setDoc(..., { merge: true })`, así que se deben unir por capítulo
// antes de guardar una respuesta nueva de la API.
function fusionarEpisodiosConGuardados(episodiosApi = [], episodiosGuardados = [], esManual = false) {
  const guardadosPorNumero = new Map(
    episodiosGuardados.map(episodio => [String(episodio.number), episodio])
  );

  const fusionados = episodiosApi.map(episodioApi => {
    const guardado = guardadosPorNumero.get(String(episodioApi.number));
    if (!guardado) return episodioApi;

    guardadosPorNumero.delete(String(episodioApi.number));
    return {
      ...guardado,
      ...episodioApi,
      ...(Array.isArray(guardado.servidores) && guardado.servidores.length > 0
        ? { servidores: guardado.servidores }
        : {})
    };
  });

  // Solo se conservan los capítulos que ya no vienen en la API si el anime es
  // manual o si ese capítulo tiene servidores añadidos a mano. Un capítulo
  // fantasma (corregido o eliminado por la fuente) no debe sobrevivir para
  // siempre en Firestore, la caché y la UI.
  const extrasManuales = [...guardadosPorNumero.values()].filter(ep =>
    esManual || (Array.isArray(ep.servidores) && ep.servidores.length > 0)
  );

  return [...fusionados, ...extrasManuales];
}

// Combina la respuesta fresca de la API con lo que ya existe en Firestore:
// la API gana en los campos que devuelve, pero se conservan los campos que
// solo existen en Firestore (p. ej. `manual`, banners o datos personalizados)
// y los servidores manuales dentro de cada episodio.
function fusionarDatosApiConFirestore(animeApi, datosGuardados = null) {
  const guardados = datosGuardados || {};
  return {
    ...animeApi,
    ...Object.fromEntries(
      Object.entries(guardados).filter(
        ([clave]) => !(clave in animeApi) && clave !== 'fechaGuardado'
      )
    ),
    episodios: fusionarEpisodiosConGuardados(
      animeApi.episodios || [],
      guardados.episodios || [],
      guardados.manual === true
    )
  };
}

async function cargarAnime(idauxiliar) {
  if (idauxiliar) {
    id = idauxiliar;
  }
  if (!id) {
    const letras = "abcdefghijklmnopqrstuvwxyz";
    const letraRandom = letras[Math.floor(Math.random() * letras.length)];
    return cargarAnime(letraRandom);
  }

  // Congelar el id objetivo: si el usuario navega a otro anime mientras hay
  // awaits pendientes, `id` global cambia y no debemos escribir en caché o
  // Firestore ni renderizar datos del anime anterior bajo la clave nueva.
  const targetId = id;
  const esObsoleto = () => targetId !== id;
  episodiosApiConfirmados = false;

  // La API y Firestore son independientes: se lanzan a la vez para no
  // encadenar sus latencias. Sin headers Cache-Control/Pragma: al ir a otro
  // dominio disparan un preflight OPTIONS extra (cache:'no-cache' ya cubre
  // la semántica sin tocarlos).
  const apiPromise = fetch(`https://backend-animeflv-lite.onrender.com/api/anime?id=${encodeURIComponent(targetId)}`, {
    cache: 'no-cache'
  }).catch(() => null);

  // 1. Cargar desde caché (si existe)
  let cached = cargarDatosDesdeCache(targetId);
  if (cached) {
    renderAnime(cached);
  }

  // 2. Cargar desde Firestore siempre (optimización: usar caché compartida)
  let firestoreData = obtenerDatosAnimeCache(targetId);
  if (!firestoreData) {
    try {
      const docSnap = await getDoc(doc(db, 'datos-animes', targetId));
      if (esObsoleto()) return;

      if (docSnap.exists()) {
        firestoreData = normalizarDatosAnime(docSnap.data());
        guardarDatosAnimeCache(targetId, firestoreData);
      }
    } catch (err) {
      if (esObsoleto()) return;
      // Manejar error 429 (Too Many Requests) y otros errores de Firestore
      if (err.code === 'resource-exhausted' || err.code === 429) {
        console.warn('Firestore rate limit alcanzado, usando caché o API:', err);
      } else {
        console.error('Error al cargar desde Firestore:', err);
      }
    }
  }

  if (firestoreData && !compararDatos(cached, firestoreData)) {
    actualizarCache(targetId, firestoreData);
    cached = firestoreData;
    renderAnime(firestoreData);
  }

  // 3. Cargar desde API externa y actualizar todo
  try {
    const res = await apiPromise;
    if (esObsoleto()) return;
    if (!res) throw new Error('API sin respuesta');

    const data = await res.json();
    if (esObsoleto()) return;

    // La API ya contestó: a partir de aquí la lista de episodios se considera
    // confirmada (incluye el caso 404/manual, donde Firestore es la fuente).
    episodiosApiConfirmados = true;

    if (!data || res.status === 404 || data.message === 'Anime no encontrado en ninguna fuente') {
      console.warn('[Anime] Anime no encontrado; revisando su estado guardado:', targetId);
      localStorage.removeItem(getCacheKey(targetId));

      if (firestoreData && firestoreData.manual === true) {
        renderAnime(firestoreData);
        // La API ya respondió (404): para un anime manual Firestore es la fuente.
        celebrarCapitulosCompletados(firestoreData, targetId);
        return;
      }

      // Esperar la carga que ya marca el estado y desmarcarlo por el mismo
      // camino que usa el clic manual en el botón activo.
      await cargaEstadoInicial;
      if (esObsoleto()) return;

      const botonEstadoActivo = document.querySelector(
        '#btn-viendo.active, #btn-pendiente.active, #btn-visto.active'
      );
      console.info('[Anime] Botón de estado activo detectado:', botonEstadoActivo?.id || 'ninguno');

      if (botonEstadoActivo && localStorage.getItem('userID')) {
        console.info('[Anime] Retirando el anime mediante el flujo normal:', botonEstadoActivo.id);
        await manejarEstadoSeleccionado(botonEstadoActivo);
      } else {
        console.info('[Anime] No se retiró ningún estado: no hay botón activo o sesión.');
      }
      mostrarResultadosBusqueda(targetId);
      return;
    }

    const anime = normalizarDatosAPI(data);

    if (!anime || !anime.id || !anime.titulo) {
      if (firestoreData && firestoreData.manual === true) {
        renderAnime(firestoreData);
        celebrarCapitulosCompletados(firestoreData, targetId);
      } else {
        mostrarResultadosBusqueda(targetId);
      }
      return;
    }

    // Fusionar con lo guardado para conservar campos manuales (manual,
    // servidores por episodio, etc.) también en el render y en la caché.
    const animeConDatosGuardados = fusionarDatosApiConFirestore(anime, firestoreData);

    // El frontend ya tiene ambos lados (doc de Firestore + respuesta de la
    // API): si el doc no refleja lo que la API devuelve, se avisa al backend
    // para que re-consulte la fuente y actualice datos-animes. Si está igual,
    // no se gasta ni una operación de Firestore en el servidor.
    const docNecesitaSync = !firestoreData || !compararDatos(firestoreData, animeConDatosGuardados);
    if (docNecesitaSync) {
      fetch('https://backend-animeflv-lite.onrender.com/api/anime/guardar', {
        method: 'POST',
        keepalive: true,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: targetId })
      }).catch(() => {});
    }

    const hayCambios = !compararDatos(cached, animeConDatosGuardados) || !compararDatos(firestoreData, animeConDatosGuardados);
    if (hayCambios) {
      // La escritura en Firestore la hace el backend vía /api/anime/guardar.
      actualizarCache(targetId, animeConDatosGuardados);
      renderAnime(animeConDatosGuardados);
    } else if (animeActual && vistosCargados) {
      // Sin re-render: el CTA pudo quedar con el texto neutral previo a la
      // confirmación de la API; actualizarlo ahora que ya está verificado.
      actualizarBotonVerAhora(animeActual.episodios || [], vistosCache);
    }

    // "Al día"/"Completado" solo se celebra cuando la API ya confirmó los
    // episodios: con caché/Firestore podría faltar el recién estrenado.
    // Si los datos no cambiaron no hubo re-render, pero la celebración
    // igual aplica porque la lista ya está verificada.
    celebrarCapitulosCompletados(animeConDatosGuardados, targetId);
  }
  catch (err) {
    if (esObsoleto()) return;
    console.error('Error carga anime:', err)
    if (firestoreData && firestoreData.manual === true) {
      renderAnime(firestoreData);
    }
  }
};

function mostrarResultadosBusqueda(termino) {
  const inputBusqueda = document.getElementById('busqueda');
  if (!inputBusqueda || !termino) return;

  document.querySelector('header')?.classList.add('search-active');
  actualizarBusquedaPC();
  inputBusqueda.value = termino;
  inputBusqueda.dispatchEvent(new Event('input'));
}

// Toggle búsqueda de capítulos
const btnSearchCapitulo = document.getElementById('btn-search-episodio');
const btnCloseSearchCapitulo = document.getElementById('btn-close-search-episodio');

if (btnSearchCapitulo) {
  btnSearchCapitulo.addEventListener('click', function () {
    document.querySelector('.header-caps').classList.add('search-active');
    document.getElementById('filtro-episodio').focus();
  });
}

if (btnCloseSearchCapitulo) {
  btnCloseSearchCapitulo.addEventListener('click', function () {
    document.querySelector('.header-caps').classList.remove('search-active');
    document.getElementById('filtro-episodio').value = "";
  });
}



const btnFav = document.getElementById('btn-fav');

if (id) actualizarEstadoFavorito()

function actualizarEstadoFavorito() {
  obtenerFavoritosAnime()
    .then(favoritos => {
      const esFavorito = favoritos.includes(id);
      btnFav.classList.toggle("favorito", esFavorito);
      document.querySelector('#drawer-estados-movil [data-accion="favorito"]')
        ?.classList.toggle("activo", esFavorito);
    })
    .catch(error => {
      console.error("Error al obtener favoritos:", error);
    });
}

async function alternarFavorito() {
  if (!auth.currentUser) {
    mostrarPildora('no-user');
    return;
  }

  const titulo = document.getElementById("titulo").textContent;

  // Deshabilitamos para evitar spam de clics
  btnFav.disabled = true;

  // Guardar estado anterior de la UI
  const eraActivo = btnFav.classList.contains("favorito");

  try {
    // --- RESPUESTA VISUAL INSTANTÁNEA ---
    if (eraActivo) {
      btnFav.classList.remove("favorito");
      btnFav.classList.add("desaparecer");
      setTimeout(() => btnFav.classList.remove("desaparecer"), 500);
    } else {
      btnFav.classList.add("favorito");
      btnFav.classList.add("aparecer");
      setTimeout(() => btnFav.classList.remove("aparecer"), 500);
    }

    // --- PROCESO INTERNO EN BASE DE DATOS ---
    const res = await toggleFavoritoAnime(titulo, !eraActivo);

    // --- ESTADO FINAL ---
    actualizarEstadoFavorito();

  } catch (err) {
    console.error("❌ Error al cambiar favorito:", err);
    // Revertir UI en caso de error
    if (eraActivo) {
      btnFav.classList.add("favorito");
    } else {
      btnFav.classList.remove("favorito");
    }
    actualizarEstadoFavorito();
  } finally {
    btnFav.disabled = false;
  }
}

btnFav.addEventListener("click", alternarFavorito);

async function toggleFavoritoAnime(titulo, agregar) {
  const user = localStorage.getItem("userID");
  if (!user) {
    throw "Usuario no autenticado";
  }

  await fijarFavorito(id, agregar);

  mostrarPildora("fav", agregar, titulo);
  return {
    esFavorito: agregar,
    mensaje: agregar ? "Anime agregado a favoritos" : "Anime eliminado de favoritos"
  };
}

async function obtenerFavoritosAnime() {
  const mapa = await asegurarEstados();
  return mapa ? mapa.favoritos : [];
}

// Mientras el CTA está "en vuelo" (click -> marcar episodio -> navegar),
// actualizarBotonVerAhora no debe re-apuntar el href: el router de la SPA
// lo lee después del handler del click y navegaría al SIGUIENTE episodio
// en vez del que el usuario eligió.
let ctaEnVuelo = false;

function actualizarBotonVerAhora(episodios, vistos = []) {
  const contenedor = document.getElementById('contenedor-barra-progreso');
  const ctaText = document.querySelector('.cta__text strong');
  const ctaSmall = document.querySelector('.cta__text small');
  const ctaFill = document.querySelector('.cta__fill');
  if (!contenedor || !ctaText || !ctaSmall || !ctaFill || !episodios?.length) return;

  const listaVistos = new Set((Array.isArray(vistos) ? vistos : []).map(String));
  const epObjetivo = episodios.find(ep => !listaVistos.has(ep.number.toString())) || episodios[0];
  const totalEpisodios = episodios.length;
  const cantidadVistos = episodios.filter(ep => listaVistos.has(ep.number.toString())).length;
  const progreso = totalEpisodios > 0 ? (cantidadVistos / totalEpisodios) * 100 : 0;
  const todosVistos = totalEpisodios > 0 && cantidadVistos === totalEpisodios;
  const { esFinalizado } = obtenerInfoEstadoAnime();

  // Cuando ya no hay progreso pendiente ("Ver de nuevo" / "Al día") no se marca como cargo
  contenedor.classList.toggle('cargo-progreso', cantidadVistos > 0 && !todosVistos);

  if (!todosVistos) {
    ctaText.textContent = cantidadVistos > 0 ? 'Continuar' : 'Ver ahora';
    ctaSmall.textContent = cantidadVistos > 0 ? `Episodio ${epObjetivo.number} / ${totalEpisodios}` : ``;
  } else if (esFinalizado) {
    ctaText.textContent = 'Ver de nuevo';
    ctaSmall.textContent = 'Completado';
  } else {
    // Anime en emisión (u otro estado): no se puede "completar", solo estar al día.
    // "Al día" solo se afirma cuando la API ya confirmó que no hay episodios nuevos.
    ctaText.textContent = 'Ver de nuevo';
    ctaSmall.textContent = episodiosApiConfirmados
      ? `Al día · ${cantidadVistos}/${totalEpisodios} Ep`
      : `${cantidadVistos}/${totalEpisodios} Ep`;
  }

  ctaFill.style.setProperty('--progress', progreso.toFixed(1));
  if (!ctaEnVuelo) {
    contenedor.href = `/ver?id=${id}&episode=${epObjetivo.number}`;
    // El click marca este episodio como visto, igual que un botón de capítulo.
    contenedor.dataset.episodioObjetivo = String(epObjetivo.number);
  }
}

// "Ver ahora" / "Continuar viendo": además de navegar, marca como visto el
// episodio al que apunta (solo si aún no lo está). No se espera la escritura:
// la navegación a /ver no debe esperar a Firestore.
document.getElementById('contenedor-barra-progreso')?.addEventListener('click', (e) => {
  const contenedor = e.currentTarget;
  // Solo marca cuando el CTA apunta a un episodio real (no a '#' de
  // "Próximamente"/"Sin capítulos").
  if (!contenedor.href.includes('/ver?')) return;
  const episodioObjetivo = contenedor.dataset.episodioObjetivo;
  if (!episodioObjetivo) return;
  if (vistosCache.includes(String(episodioObjetivo))) return;

  // Marcar dispara (vía suscripción de vistos) actualizarBotonVerAhora, que
  // re-apuntaría el CTA al SIGUIENTE no visto antes de que el router lea
  // este href. El flag lo impide tanto si el marcado es síncrono (sin
  // sesión) como si llega en microtask (con sesión).
  ctaEnVuelo = true;
  toggleCapituloVisto(id, tituloEl?.textContent || '', Number(episodioObjetivo), true)
    .catch(error => console.error("Error marcando episodio desde el CTA:", error));
  // La notificación optimista del store (sync sin sesión, microtask con
  // sesión) siempre corre antes de este timeout; al liberarlo se
  // resincroniza el CTA con el siguiente no visto para futuros clicks.
  setTimeout(() => {
    ctaEnVuelo = false;
    if (animeActual) actualizarBotonVerAhora(animeActual.episodios || [], vistosCache);
  }, 0);
});

const btnViendo = document.getElementById('btn-viendo');
const btnPendiente = document.getElementById('btn-pendiente');
const btnVisto = document.getElementById('btn-visto');

const ESTADOS = {
  viendo: {
    color: '#22cee9',
    texto: 'VIENDO',
  },
  pendiente: {
    color: '#ffc107',
    texto: 'PENDIENTE',
  },
  visto: {
    color: '#00c853',
    texto: 'VISTO',
  }
};

let activeBtn, timeout;

const buttons = [btnViendo, btnPendiente, btnVisto, btnFav].filter(Boolean);

const setHover = btn => {
  clearTimeout(timeout);
  if (activeBtn && activeBtn !== btn) activeBtn.classList.remove("touch-hover");
  activeBtn = btn;
  btn?.classList.add("touch-hover");
};

const clearHover = () => {
  timeout = setTimeout(() => {
    activeBtn?.classList.remove("touch-hover");
    activeBtn = null;
  }, 2000);
};

buttons.forEach(btn => {
  btn.addEventListener("touchstart", () => setHover(btn), { passive: true });

  btn.addEventListener("touchmove", e => {
    setHover(document.elementFromPoint(
      e.touches[0].clientX,
      e.touches[0].clientY
    )?.closest("button"));
  }, { passive: true });

  btn.addEventListener("touchend", clearHover, { passive: true });
  btn.addEventListener("touchcancel", clearHover, { passive: true });
});
let cargaEstadoInicial = null;

// Devuelve {viendo: [...], pendiente: [...], visto: [...]} desde el store
// compartido (estados.js): memoria -> espejo -> una sola tanda de getDoc.
async function obtenerEstadosAnimes() {
  const mapa = await asegurarEstados();
  if (!mapa) return null;
  return {
    viendo: mapa.viendo,
    pendiente: mapa.pendiente,
    visto: mapa.visto,
  };
}

async function obtenerEstadosConAnime(idObjetivo = id) {
  const mapa = await obtenerEstadosAnimes();
  if (!mapa) return [];
  return Object.keys(mapa).filter(estado => mapa[estado].includes(idObjetivo));
}

async function actualizarEstadoFirebase(estado) {
  if (estadoToggleInProgress) {
    console.warn('actualizarEstadoFirebase: Operación en progreso, ignorando.');
    return;
  }

  estadoToggleInProgress = true;
  // Congelar el id: si el usuario navega a otro anime mientras se leían los
  // estados, el cambio debe aplicarse al anime sobre el que se hizo clic.
  const targetId = id;

  try {
    const user = localStorage.getItem("userID");
    if (!user) return;

    const estadosActuales = await obtenerEstadosConAnime(targetId);
    const estadoLower = estado ? estado.toLowerCase() : null;

    const yaTieneEstado = estadoLower &&
      estadosActuales.length === 1 && estadosActuales[0] === estadoLower;
    if (yaTieneEstado) {
      mostrarPildora(`ya-${estadoLower}`, true, document.getElementById('titulo')?.textContent || '');
      return;
    }

    // El store actualiza memoria+espejo de forma optimista y escribe en
    // Firestore en segundo plano; el evento refresca la sección Lista.
    await fijarEstado(targetId, estadoLower);

    mostrarPildora(estadoLower, true, document.getElementById('titulo')?.textContent || '');
  } catch (error) {
    console.error("Error al actualizar estado en Firebase:", error);
    throw error;
  } finally {
    estadoToggleInProgress = false;
  }
}

async function manejarEstadoSeleccionado(btnSeleccionado) {
  if (estadoToggleInProgress) {
    console.warn('manejarEstadoSeleccionado: Operación en progreso, ignorando clic.');
    return;
  }

  // data-estado lo usan los items del drawer móvil; los botones desktop
  // se identifican por su id (btn-viendo → viendo).
  const estadoId = btnSeleccionado.dataset?.estado || btnSeleccionado.id.replace('btn-', '');
  const estado = ESTADOS[estadoId];
  const user = localStorage.getItem("userID");

  if (!user) {
    mostrarPildora('no-user');
    return;
  }

  // El estado actual se lee del store (fuente única), no de la clase del
  // botón: así el mismo flujo sirve para los botones desktop (.active)
  // y los items del drawer móvil (.activo).
  const estadoActual = await obtenerEstadoActual();
  const esEstadoActual = estadoActual && estadoActual.toLowerCase() === estadoId;

  if (esEstadoActual) {
    // Desactivar estado - UI INSTANTÁNEA
    btnSeleccionado.classList.remove('active', 'activo');

    try {
      // El store no escribe si el anime no está en ese estado (diff vacío).
      await fijarEstado(id, null);

      mostrarPildora(estadoId, false, document.getElementById('titulo')?.textContent || '');
      await refrescarEstadoBotones();
    } catch (error) {
      console.error('Error al eliminar el estado:', error);
      // Revertir UI en caso de error
      await refrescarEstadoBotones();
    }
    return;
  }

  // Activar nuevo estado - UI INSTANTÁNEA
  const esItemDrawer = btnSeleccionado.classList.contains('estado-item');
  [btnViendo, btnPendiente, btnVisto].forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('#drawer-estados-movil .estado-item')
    .forEach(item => item.classList.remove('activo'));
  btnSeleccionado.classList.add(esItemDrawer ? 'activo' : 'active');
  mostrarPildora('actualizando', true, document.getElementById('titulo')?.textContent || '');

  try {
    await actualizarEstadoFirebase(estadoId.toUpperCase());
    await refrescarEstadoBotones();
  } catch (error) {
    console.error('Error al cambiar estado:', error);
    // Revertir UI en caso de error
    await refrescarEstadoBotones();
  }
}

async function refrescarEstadoBotones() {
  const user = localStorage.getItem("userID");
  const btnGuardar = document.getElementById('btn-guardar-movil');
  // Limpiar siempre: tras un logout sin recarga los botones no deben
  // quedar marcados con un estado que ya no pertenece a la sesión.
  [btnViendo, btnPendiente, btnVisto].forEach(btn => btn.classList.remove('active'));
  document.querySelectorAll('#drawer-estados-movil .estado-item')
    .forEach(item => item.classList.remove('activo'));
  if (btnGuardar) {
    btnGuardar.dataset.estado = '';
    btnGuardar.innerHTML = iconoGuardarDefecto;
  }
  if (!user) return;

  try {
    const estadoActual = await obtenerEstadoActual();
    const clave = estadoActual ? estadoActual.toLowerCase() : null;

    if (clave) {
      const btn = document.getElementById(`btn-${clave}`);
      if (btn) btn.classList.add('active');
      const item = document.querySelector(`#drawer-estados-movil [data-estado="${clave}"]`);
      if (item) item.classList.add('activo');
      // El botón Guardar refleja el estado actual: mismo icono del item.
      if (btnGuardar && item) {
        btnGuardar.dataset.estado = clave;
        const svg = item.querySelector('svg');
        if (svg) {
          btnGuardar.innerHTML = '';
          btnGuardar.appendChild(svg.cloneNode(true));
        }
      }
    }
  } catch (error) {
    console.error('Error al refrescar estado de botones:', error);
  }
}

async function obtenerEstadoActual() {
  const estados = await obtenerEstadosConAnime();
  return estados.length > 0 ? estados[0].toUpperCase() : null;
}

// Login/logout sin recarga de página: repintar el anime con la identidad
// nueva. Los stores de progreso/estados resuelven el uid en cada llamada,
// así que basta con volver a leer; sin sesión devuelven las marcas
// anónimas de localStorage.
document.addEventListener('authStateReady', () => {
  if (!id || !document.body.classList.contains('pagina-anime')) return;
  obtenerCapitulosVistos(id).then(lista => {
    if (lista) {
      aplicarVistosEnMemoria(lista.map(String));
      refrescarBotonesVistos();
    }
  });
  refrescarEstadoBotones();
  actualizarEstadoFavorito();
});

// Escrituras al store compartido (ver.js auto-"viendo", otra pestaña,
// lista.js): repintar la ficha si el cambio afecta al anime visible.
window.addEventListener('estados-listas-cambio', () => {
  if (!document.body.classList.contains('pagina-anime')) return;
  refrescarEstadoBotones();
  actualizarEstadoFavorito();
});

if (id) {
  cargaEstadoInicial = obtenerEstadoActual();
  // refrescarEstadoBotones pinta desktop (.active), drawer móvil
  // (.activo) y el botón Guardar con una sola fuente de verdad.
  cargaEstadoInicial.then(() => refrescarEstadoBotones());
}

btnViendo.addEventListener('click', () => manejarEstadoSeleccionado(btnViendo));
btnPendiente.addEventListener('click', () => manejarEstadoSeleccionado(btnPendiente));
btnVisto.addEventListener('click', () => manejarEstadoSeleccionado(btnVisto));

// ===== UI móvil: Guardar rápido + drawer de estados =====
// Solo visible en <=700px (style_anime.css); en desktop los 4 botones
// .btn-estado de #botones-estados-sp siguen siendo la vía principal.
const btnGuardarMovil = document.getElementById('btn-guardar-movil');
const btnToggleEstados = document.getElementById('btn-toggle-estados-movil');
const drawerEstados = document.getElementById('drawer-estados-movil');
const iconoGuardarDefecto = btnGuardarMovil ? btnGuardarMovil.innerHTML : '';

function abrirDrawerEstados() {
  if (!drawerEstados || !btnToggleEstados) return;
  drawerEstados.classList.remove('oculto');
  btnToggleEstados.setAttribute('aria-expanded', 'true');
}

function cerrarDrawerEstados() {
  if (!drawerEstados || !btnToggleEstados) return;
  drawerEstados.classList.add('oculto');
  btnToggleEstados.setAttribute('aria-expanded', 'false');
}

btnToggleEstados?.addEventListener('click', () => {
  const abierto = drawerEstados.classList.contains('oculto');
  if (abierto) abrirDrawerEstados(); else cerrarDrawerEstados();
});

drawerEstados?.querySelectorAll('.estado-item').forEach(item => {
  item.addEventListener('click', async () => {
    cerrarDrawerEstados();
    if (item.dataset.accion === 'favorito') {
      await alternarFavorito();
      return;
    }
    await manejarEstadoSeleccionado(item);
  });
});

// Cierre como el drawer de servidores de ver: click fuera, Escape y
// scroll (captura para ver el scroll interno de la card).
document.addEventListener('click', (e) => {
  if (!drawerEstados || drawerEstados.classList.contains('oculto')) return;
  if (!drawerEstados.contains(e.target) && !btnToggleEstados?.contains(e.target)) {
    cerrarDrawerEstados();
  }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cerrarDrawerEstados();
});
window.addEventListener('scroll', cerrarDrawerEstados, { capture: true, passive: true });
// Al salir de la ficha el drawer no debe reaparecer abierto en la
// próxima visita.
window.addEventListener('seccionchange', cerrarDrawerEstados);

// Toque rápido en Guardar: sin estado → Pendiente; en Pendiente → quita;
// con otro estado → abre el drawer para cambiarlo.
btnGuardarMovil?.addEventListener('click', async () => {
  if (estadoToggleInProgress) return;
  if (!localStorage.getItem('userID')) {
    mostrarPildora('no-user');
    return;
  }
  const estadoActual = await obtenerEstadoActual();
  const clave = estadoActual ? estadoActual.toLowerCase() : null;

  if (clave === 'pendiente') {
    const item = drawerEstados?.querySelector('[data-estado="pendiente"]');
    if (item) await manejarEstadoSeleccionado(item);
    return;
  }
  if (clave) {
    abrirDrawerEstados();
    return;
  }

  estadoToggleInProgress = true;
  try {
    await fijarEstado(id, 'pendiente');
    mostrarPildora('pendiente', true, document.getElementById('titulo')?.textContent || '');
    await refrescarEstadoBotones();
  } catch (error) {
    console.error('Error al guardar en pendientes:', error);
    await refrescarEstadoBotones();
  } finally {
    estadoToggleInProgress = false;
  }
});

const scrollContainer = document.querySelector('#animes-relacionados');

attachWheelScrollHorizontal(scrollContainer);

//modal portada
const modal = document.createElement('div');
modal.id = 'modalImagen';
modal.className = 'hidden';
modal.innerHTML = `
  <div class="modal-portada">
    <img src="" alt="Vista Ampliada">
    <div class="modal-acciones">
      <!-- Botón Descargar (solo icono) -->
      <button id="btn-descargar-imagen" type="button" title="Descargar portada" aria-label="Descargar portada">
        <svg viewBox="0 0 24 24" width="18" height="18" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path opacity="0.5" d="M3 15C3 17.8284 3 19.2426 3.87868 20.1213C4.75736 21 6.17157 21 9 21H15C17.8284 21 19.2426 21 20.1213 20.1213C21 19.2426 21 17.8284 21 15" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path>
          <path d="M12 3V16M12 16L16 11.625M12 16L8 11.625" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"></path>
        </svg>
      </button>
    </div>
  </div>`;
document.body.appendChild(modal);

// ---- SELECCIÓN DE ELEMENTOS ----
const btnDescargarImagen = modal.querySelector('#btn-descargar-imagen');
const modalImg = modal.querySelector('img');

// ---- FUNCIONES AUXILIARES ----
// Extraer la obtención del título crudo para que ambos botones lo usen
const obtenerTituloAnime = () => {
  const tituloEl = document.getElementById('titulo');
  return tituloEl ? tituloEl.textContent.trim() : 'Este increíble anime';
};

// Sanitización exclusiva para el nombre de archivo a descargar
const obtenerNombreSanitizado = (tituloCrudo) => {
  return tituloCrudo
    .normalize("NFD").replace(/[\u0300-\u036f]/g, "") // Elimina acentos
    .replace(/\s+/g, '_')                             // Espacios por guiones bajos
    .replace(/[^\w.-]+/g, '');                        // Solo caracteres válidos para archivos
};

// ---- EVENTO: DESCARGAR ----
btnDescargarImagen.addEventListener('click', async (e) => {
  e.stopPropagation();
  
  const src = modalImg.src;
  if (!src) return;

  btnDescargarImagen.disabled = true;

  try {
    const response = await fetch(src, { mode: "cors" });
    if (!response.ok) throw new Error(`Error HTTP: ${response.status}`);
    
    const blob = await response.blob();
    const mimeType = blob.type;
    const extension = mimeType.split('/')[1] || 'jpg'; 

    const tituloCrudo = obtenerTituloAnime();
    const nombreAnime = obtenerNombreSanitizado(tituloCrudo);
    const url = URL.createObjectURL(blob);

    const link = document.createElement('a');
    link.href = url;
    link.download = `portada-${nombreAnime}.${extension}`;
    
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  } catch (err) {
    console.error('Error en la descarga:', err);
    alert('No se pudo descargar la imagen.');
  } finally {
    btnDescargarImagen.disabled = false;
  }
});
portadaEl.addEventListener('click', () => {
  modalImg.src = portadaEl.src;
  modal.classList.remove('hidden');
  modal.classList.add('active');
});

// Cerrar al hacer clic en la imagen del modal
modal.addEventListener('click', () => {
  modal.classList.remove('active');
});
// En móvil la ficha es una card con scroll interno: el scroll no burbujea
// a window, hay que escuchar en captura para que el modal también se cierre.
window.addEventListener('scroll', () => {
  modal.classList.remove('active');
}, { capture: true, passive: true });

// Formateador local: traduce las opciones de esta página a la firma única
// de utils.js mostrarPildora(mensaje, tipo, onClick).
function mostrarPildora(opcion, estado = true, anime = null, cap = null) {
  // Igual que la tarjeta de completados: acciones async (favorito, estado,
  // capítulo visto) que terminan después de salir de la ficha no deben
  // mostrar su píldora sobre index. En anime.html standalone la clase
  // siempre está presente.
  if (!document.body.classList.contains('pagina-anime')) return;
  const accion = estado ? "Agregado a" : "Eliminado de";

  const opciones = {
    fav: { clase: "pildora-fav", texto: `${anime} ${accion} favoritos` },
    pendiente: { clase: "pildora-pendiente", texto: `${anime} ${accion} pendientes` },
    visto: { clase: "pildora-visto", texto: `${anime} ${accion} vistos` },
    viendo: { clase: "pildora-viendo", texto: `${anime} ${accion} viendo` },
    "ya-viendo": { clase: "pildora-viendo", texto: `${anime} ya está en viendo` },
    "ya-pendiente": { clase: "pildora-pendiente", texto: `${anime} ya está en pendientes` },
    "ya-visto": { clase: "pildora-visto", texto: `${anime} ya está en vistos` },
    capvisto: { clase: "pildora-visto", texto: `Episodio ${cap} ${estado ? "Visto" : "Quitado de vistos"}` },
    actualizando: { clase: "pildora-default", texto: `Actualizando ${anime}...` },
    "no-user": { clase: "pildora-no-user", texto: "Inicia sesión para guardar tu progreso" },
    "alerta texto": { clase: "pildora-default", texto: "Título copiado al portapapeles" }
  };

  const config = opciones[opcion];
  let mensaje, tipo;

  if (config) {
    mensaje = config.texto;
    tipo = (estado ? config.clase : "pildora-eliminado").replace("pildora-", "");
  } else {
    mensaje = estado ? "Acción realizada" : "Acción revertida";
    tipo = estado ? "default" : "eliminado";
  }

  const onClick = opcion === "no-user"
    ? () => document.getElementById("confirm-login")?.click()
    : null;

  // Píldoras y tarjeta de completados son excluyentes: al salir una píldora
  // se retira la tarjeta si sigue visible (y se libera el flag para que una
  // nueva celebración pueda aparecer sin esperar al timeout de la anterior).
  const tarjetaCompletados = document.querySelector('.caps-completados-card');
  if (tarjetaCompletados) {
    tarjetaCompletados.remove();
    overlayCompletadosActivo = false;
  }

  mostrarPildoraUtil(mensaje, tipo, onClick);
}


// Función para actualizar campo esFinalizadoPorVistos por lotes desde Firestore
async function actualizarFinalizadoPorLotes() {
  try {
    const userId = auth.currentUser?.uid || localStorage.getItem("userID");
    if (!userId) {
      return;
    }

    const ref = collection(db, "usuarios", userId, "caps-vistos");
    const snap = await getDocs(ref);

    if (snap.empty) {
      return;
    }

    let actualizados = 0;
    const batchSize = 10; // Procesar en lotes de 10
    const docs = snap.docs;

    for (let i = 0; i < docs.length; i += batchSize) {
      const batch = docs.slice(i, i + batchSize);
      const promesas = [];

      for (const docSnap of batch) {
        const data = docSnap.data();
        const animeId = docSnap.id;
        promesas.push(
          (async () => {
            try {
              const animeDoc = await getDoc(doc(db, 'datos-animes', animeId));
              if (animeDoc.exists()) {
                const animeData = animeDoc.data();
                const estado = (animeData.estado || animeData.status || '').toLowerCase();
                const esFinalizadoPorEstado = estado === 'finalizado' || estado === 'completed';

                // Verificar si se vieron todos los capítulos
                const episodiosVistos = (data.episodiosVistos || []).length;
                const totalEpisodios = Array.isArray(animeData.episodios) ? animeData.episodios.length : Object.keys(animeData.episodios || {}).length;
                const vistosTodosLosCaps = totalEpisodios > 0 && episodiosVistos >= totalEpisodios;
                const esFinalizadoPorVistos = esFinalizadoPorEstado && vistosTodosLosCaps;

                // No reescribir el documento si el valor ya es el correcto:
                // el mantenimiento corre una vez pero igual paga N escrituras.
                if (data.esFinalizadoPorVistos !== esFinalizadoPorVistos) {
                  await setDoc(docSnap.ref, {
                    esFinalizadoPorVistos: esFinalizadoPorVistos
                  }, { merge: true });
                  actualizados++;
                }
              }
            } catch (e) {
              console.error(`Error actualizando ${animeId}:`, e);
            }
          })()
        );
      }

      await Promise.all(promesas);
    }

  } catch (error) {
    console.error("Error al actualizar finalizado por lotes:", error);
  }
}


// Función de limpieza: elimina documentos con episodiosVistos vacíos
async function limpiarDocumentosVacios() {
  try {
    const userId = auth.currentUser?.uid || localStorage.getItem("userID");
    if (!userId) {
      return;
    }

    const ref = collection(db, "usuarios", userId, "caps-vistos");
    const snap = await getDocs(ref);

    if (snap.empty) {
      return;
    }

    const promesasEliminacion = [];

    snap.docs.forEach(docSnap => {
      const data = docSnap.data();
      const episodiosVistos = data.episodiosVistos || [];

      if (!Array.isArray(episodiosVistos) || episodiosVistos.length === 0) {
        promesasEliminacion.push(deleteDoc(docSnap.ref));
      }
    });

    if (promesasEliminacion.length > 0) {
      await Promise.all(promesasEliminacion);
    }

  } catch (error) {
    console.error("Error al limpiar documentos vacíos:", error);
  }
}
// ejecutar 1 vez
async function ejecutarMantenimientoUnaVez() {
  // v2: re-ejecuta una vez para reparar docs caps-vistos migrados sin
  // esFinalizadoPorVistos (quedaban invisibles para "continuar viendo").
  const cacheKey = "mantenimiento_bd_completado_v2";
  const yaEjecutado = localStorage.getItem(cacheKey);

  if (yaEjecutado === "true") {
    // Si ya está en true, no hacemos nada
  } else {
    const userId = auth.currentUser?.uid || localStorage.getItem("userID");
    if (!userId) {
      return;
    }

    // Si no existe o es falso, ejecutamos el proceso
    try {
      // Ejecutamos tus funciones esperando a que terminen
      await limpiarDocumentosVacios();
      await actualizarFinalizadoPorLotes();

      // Guardamos en el localStorage para no volver a hacerlo
      localStorage.setItem(cacheKey, "true");

    } catch (error) {
      console.error("Error ejecutando el mantenimiento:", error);
    }
  }
}
// ejecutarMantenimientoUnaVez(); // Desactivado temporalmente para reducir uso de Firestore
// Resetear flag por si ya estaba marcado en localStorage
try { localStorage.removeItem("mantenimiento_bd_completado_v2"); } catch {}

// ===== Navegación SPA (sección PaginaAnime dentro de index.html) =====
// En anime.html standalone el módulo arranca solo con ?id=; en index.html
// el router llama a window.__animeNav(slug) al activar la sección.
let slugAnimeSPA = null;

function resetearVistaAnime() {
  tituloEl.style.removeProperty('align-items');
  tituloEl.innerHTML = '<span id="titulocargando">Cargando...</span>';
  info1El.innerHTML = `
    <p class="span-text-anime1" id="scorecargando"></p>
    <p class="span-text-anime1" id="categoriacargando"></p>
    <p class="span-text-anime1" id="anocargando"></p>
    <p class="span-text-anime1" id="statuscargando"></p>`;
  if (generoContainer) {
    generoContainer.innerHTML = `
      <span class="genre-link genre-link-cargando genre-link-width-1" aria-hidden="true"></span>
      <span class="genre-link genre-link-cargando genre-link-width-2" aria-hidden="true"></span>
      <span class="genre-link genre-link-cargando genre-link-width-3" aria-hidden="true"></span>`;
  }
  if (capContenedor) {
    capContenedor.style.removeProperty('min-height');
    capContenedor.style.removeProperty('--caps');
    capContenedor.innerHTML = '<li><span id="init-loading-cap" class="span-carga">Cargando episodios...</span></li>';
  }
  if (descripcionEl) descripcionEl.textContent = '';
  const descripcionCargando = document.getElementById('descripcion-cargando');
  if (descripcionCargando) {
    descripcionCargando.textContent = '';
    descripcionCargando.style.display = '';
  }
  if (portadaEl) {
    portadaEl.src = 'img/loading.png';
    portadaEl.classList.remove('cargo');
  }
  document.getElementById('covercarga')?.classList.remove('cargado');
  document.querySelector('.anime-container1')?.style.removeProperty('--anime-portada');
  animeDetailsGridEl?.classList.remove('sin-relacionados');
  const relacionadosContainer = document.getElementById('animes-relacionados');
  if (relacionadosContainer) relacionadosContainer.innerHTML = '';
  const relacionadosSection = document.getElementById('relacionados');
  if (relacionadosSection) relacionadosSection.style.display = 'none';
  const initLoadingRelacionados = document.getElementById('init-loading-relacionados');
  if (initLoadingRelacionados) initLoadingRelacionados.style.display = '';
  const gridSugerencias = document.getElementById('anime-grid-sugerencias');
  if (gridSugerencias) pintarSkeletonsSugerencias(gridSugerencias, 15);
  const cta = document.getElementById('contenedor-barra-progreso');
  if (cta) {
    cta.href = '#';
    const fill = cta.querySelector('.cta__fill');
    if (fill) fill.style.setProperty('--progress', 0);
    const strong = cta.querySelector('.cta__text strong');
    const small = cta.querySelector('.cta__text small');
    if (strong) strong.textContent = 'Ver ahora';
    if (small) small.textContent = '';
  }
  document.querySelectorAll('.btn-estado').forEach(btn => {
    btn.classList.remove('cargado', 'active', 'favorito');
  });
  if (filtroCapitulo) filtroCapitulo.value = '';
  document.querySelectorAll('.btn-filtro-cap').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.filtro === 'todos');
  });
}

async function iniciarAnimeSPA(nuevoId) {
  // URLSearchParams ya devuelve el valor decodificado; se intenta decodificar
  // por si el router pasó la forma cruda, sin romper con '%' literal.
  if (nuevoId) {
    try { id = decodeURIComponent(nuevoId); } catch { id = nuevoId; }
  }
  if (!id) return;
  // Si ya está cargado este anime no hace falta repetir la carga: el DOM
  // conserva su estado al salir y volver de la sección. Eso sí, el store
  // compartido puede tener vistos más nuevos que el DOM (cambiados en la
  // sección ver): se repinta desde memoria sin ir a Firestore.
  if (slugAnimeSPA === id) {
    obtenerCapitulosVistos(id).then(lista => {
      if (lista) {
        aplicarVistosEnMemoria(lista.map(String));
        refrescarBotonesVistos();
      }
    });
    // El estado pudo cambiar fuera de la ficha (ver.js marca "viendo" al
    // reproducir, otra pestaña, etc.): repintar desde el store.
    refrescarEstadoBotones();
    actualizarEstadoFavorito();
    return;
  }
  slugAnimeSPA = id;
  asegurarSuscripcionVistos();

  // Limpiar el fondo del anime anterior: --background-image pinta el
  // ::before del body y persistiría la portada vieja hasta que la nueva
  // termine de cargar. Se quita fondo-animado para que la animación zoom
  // se reinicie cuando aplicarFondoAnime() vuelva a añadirla.
  document.body.style.setProperty('--background-image', 'none');
  document.body.classList.remove('fondo-animado');

  animeActual = null;
  ordenInvertido = false;
  overlayCompletadosActivo = false;
  filtroActual = 'todos';
  paginaActual = 0;
  episodiosFiltrados = [];
  vistosCache = [];
  vistosCargados = false;
  primeraCarga = true;
  skipScrollAlPrimerNoVisto = false;
  ultimoIdSugerencias = null;
  if (sugerenciasController) {
    sugerenciasController.abort();
    sugerenciasController = null;
  }

  resetearVistaAnime();

  const tituloLocal = id.replaceAll("-", " ").toLowerCase();
  const tituloFmt = tituloLocal.charAt(0).toUpperCase() + tituloLocal.slice(1);
  document.title = "AniZen - " + tituloFmt;

  const navId = id;
  cargaEstadoInicial = obtenerEstadoActual();
  cargaEstadoInicial.then(() => {
    // Si el usuario ya navegó a otro anime, este estado pertenece al anterior.
    if (slugAnimeSPA !== navId) return;
    // Pinta desktop (.active), drawer móvil (.activo) y botón Guardar.
    refrescarEstadoBotones();
  });
  actualizarEstadoFavorito();

  await cargarAnime();
}

window.__animeNav = iniciarAnimeSPA;

// En anime.html standalone el módulo arranca solo con ?id=; en index.html
// el router invoca window.__animeNav al mostrar la sección PaginaAnime.
const esPaginaAnimeStandalone = /\/anime(?:\.html)?\/?$/.test(location.pathname);
if (esPaginaAnimeStandalone) iniciarAnimeSPA();
