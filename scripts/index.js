import { db, auth } from './firebase-login.js';
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { observerAnimeCards, crearAnimeCard, scrollFilaUnaTarjeta, PLAY_ICON_SVG } from './utils.js';
import { buildFavoritesAnimePrompt, fetchIAResponse, parseAnimeNamesFromResponse, resolveAnimeByName } from './ai-recommendations.js';
import { fetchMALRanking, MAL_RANKING_TYPES, MAL_RANKING_LABELS } from './mal-api.js';
import { construirContinuarViendo, obtenerDatosAnimeFirestore } from './continuar-viendo.js';

// Registro del Service Worker para PWA
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js')
      .then((registration) => {
        
        // Verificar actualizaciones del service worker
        registration.addEventListener('updatefound', () => {
          const newWorker = registration.installing;
          newWorker.addEventListener('statechange', () => {
            if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
              // Aquí podrías mostrar una notificación al usuario
            }
          });
        });
      })
      .catch((error) => {
        console.error('Error al registrar el Service Worker:', error);
      });
  });
}

let userID = localStorage.getItem('userID') || "null";

// El login no recarga la página: al resolverse el estado de auth se actualiza
// el userID para que las listas y secciones lean las listas del usuario correcto.
document.addEventListener('authStateReady', () => {
  userID = localStorage.getItem('userID') || "null";
});

// Todas las siluetas viven en el mismo path para que MorphSVG pueda interpolarlas.
const iconosDeSeccion = {
  'Ultimos-Episodios': '',
 'Busqueda-Resultados': 'M62.001 32.5715C62.001 27.1214 60.3848 21.7936 57.357 17.2621C54.3291 12.7305 50.0257 9.19856 44.9904 7.11292C39.9551 5.02727 34.4144 4.48163 29.0691 5.54491C23.7237 6.60815 18.8138 9.2327 14.96 13.0865C11.1062 16.9402 8.48172 21.8501 7.41844 27.1955C6.35519 32.5409 6.90099 38.0816 8.98662 43.1166C11.0723 48.1519 14.6042 52.4556 19.1358 55.4835C23.6674 58.5113 28.995 60.1275 34.445 60.1275 M6.88898 32.5714H62.001 M34.445 60.1275C29.1266 60.1275 24.8004 47.7824 24.8004 32.5715C24.8004 17.3605 29.1266 5.01538 34.445 5.01538C39.7633 5.01538 44.0896 17.3605 44.0896 32.5715 M51.9957 59.7693C57.3223 59.7693 61.6403 55.4513 61.6403 50.1247C61.6403 44.7981 57.3223 40.4801 51.9957 40.4801C46.6691 40.4801 42.3511 44.7981 42.3511 50.1247C42.3511 55.4513 46.6691 59.7693 51.9957 59.7693Z M64.7561 62.8834L58.804 56.9589',
 'Busqueda-Sin-Resultados': '',
 'Contacto': 'M36.1768 17.1832L63.4709 5.94446L39.5886 63.9445L29.3533 40.0621M63.4709 5.94446L29.3533 40.0621M29.3533 40.0621L5.47095 29.8268L19.118 24.2074',
  'Lista': 'M13.93 2.32H51.07C54.17 2.32 55.71 3.87 55.71 6.96V62.68L32.5 46.43L9.29 62.68V6.96C9.29 3.87 10.83 2.32 13.93 2.32Z',
  'DirectorioJK': 'M11.196 14.616c0 4.93 7.142 10.716 21.432 10.716 14.291 0 21.432-5.848 21.432-10.781M11.196 32.477c0 4.93 7.142 10.716 21.432 10.716 14.291 0 21.432-5.847 21.432-10.78M11.196 13.566c0-4.644 8.931-9.792 21.432-9.667 12.501.125 21.432 5.547 21.432 10.191v36.773c0 4.644-8.931 10.192-21.432 10.192-12.501 0-21.432-6.073-21.432-10.717V13.566Z',
  'DirectorioAV1': 'M11.196 14.616c0 4.93 7.142 10.716 21.432 10.716 14.291 0 21.432-5.848 21.432-10.781M11.196 32.477c0 4.93 7.142 10.716 21.432 10.716 14.291 0 21.432-5.847 21.432-10.78M11.196 13.566c0-4.644 8.931-9.792 21.432-9.667 12.501.125 21.432 5.547 21.432 10.191v36.773c0 4.644-8.931 10.192-21.432 10.192-12.501 0-21.432-6.073-21.432-10.717V13.566Z',
  'Populares': 'M41.018 61.686c35.917-8.817 15.805-44.083-8.62-58.777-2.874 10.286-7.187 13.225-15.806 23.511C5.177 40.038 10.848 55.808 26.65 61.686c-2.395-2.939-8.573-9.111-4.313-17.633 1.47-2.939 4.408-5.878 2.941-11.755 2.874 1.469 8.816 2.939 10.284 10.285 2.394-2.939 4.881-9.11 2.581-16.163 17.993 13.224 10.644 26.449 2.875 35.266Z',
  'Recomendaciones': 'M28.523 44.492a10.247 10.247 0 0 0-4.125-4.125L6.789 35.826a1.644 1.644 0 0 1 0-2.761l17.61-4.544a10.25 10.25 0 0 0 4.125-4.122l4.541-17.61a1.645 1.645 0 0 1 2.764 0l4.537 17.61a10.25 10.25 0 0 0 4.125 4.125l17.61 4.538a1.644 1.644 0 0 1 0 2.767l-17.61 4.538a10.247 10.247 0 0 0-4.125 4.125l-4.541 17.61a1.645 1.645 0 0 1-2.764 0l-4.538-17.61ZM57.408 8.611v11.482M63.149 14.352H51.668M11.482 48.797v5.741M14.352 51.668H8.611',
  'Horarios': 'M20.916 12.25H47.584M20.916 12.25C11.229 12.25 7.584 15.9 7.584 25.584M20.916 12.25V8.25M20.916 12.25V16.25M47.584 12.25C57.264 12.25 60.916 15.9 60.916 25.584M47.584 12.25V8.25M47.584 12.25V16.25M60.916 25.584V46.917C60.916 56.58 57.264 60.25 47.584 60.25H20.916C11.229 60.25 7.584 56.58 7.584 46.917V25.584M60.916 25.584H7.584',
  'Preferencias': 'M5.77 27.79C7.25 28.72 8.2 30.3 8.2 32s-.95 3.28-2.43 4.21c-1 .63-1.65 1.13-2.11 1.73-1.01 1.32-1.46 3-1.24 4.65.17 1.23.9 2.5 2.36 5.02l.01.01c1.46 2.52 2.19 3.79 3.17 4.54 1.32 1.01 3 1.46 4.65 1.24.75-.1 1.51-.41 2.56-.96 1.54-.82 3.39-.85 4.9-.02 1.51.83 2.4 2.44 2.47 4.18.04 1.18.15 1.99.44 2.68.64 1.53 1.85 2.74 3.38 3.38 1.15.48 2.61.48 5.52.48s4.37 0 5.52-.48c1.53-.64 2.74-1.85 3.38-3.38.29-.69.4-1.5.44-2.68.07-1.74.96-3.35 2.47-4.18 1.51-.83 3.36-.8 4.9.02 1.05.55 1.81.86 2.56.96 1.65.22 3.33-.23 4.65-1.24.98-.75 1.71-2.02 3.17-4.54l.01-.01c1.46-2.52 2.19-3.79 2.36-5.02.22-1.65-.23-3.33-1.24-4.65-.46-.6-1.11-1.1-2.11-1.73-1.48-.93-2.43-2.51-2.43-4.21s.95-3.28 2.43-4.21c1-.63 1.65-1.13 2.11-1.73 1.01-1.32 1.46-3 1.24-4.65-.17-1.23-.9-2.5-2.36-5.02l-.01-.02-.1-.02c-.64-1.12-1.14-1.99-1.51-2.71M57.9 35.8c-1.48-.93-2.43-2.51-2.43-4.21s.95-3.28 2.43-4.21c1-.63 1.65-1.13 2.11-1.73 1.01-1.32 1.46-3 1.24-4.65-.17-1.23-.9-2.5-2.36-5.02-1.46-2.52-2.19-3.79-3.17-4.54-1.32-1.01-3-1.46-4.65-1.24-.75.1-1.51.41-2.56.96-1.54.82-3.39.85-4.9.02-1.51-.83-2.4-2.44-2.47-4.18-.04-1.18-.15-1.99-.44-2.68-.64-1.53-1.85-2.74-3.38-3.38-1.15-.48-2.61-.48-5.52-.48s-4.37 0-5.52.48c-1.53.64-2.74 1.85-3.38 3.38-.29.69-.4 1.5-.44 2.68-.07 1.74-.96 3.35-2.47 4.18-1.51.83-3.36.8-4.9-.02-1.05-.55-1.81-.86-2.56-.96-1.65-.22-3.33.23-4.65 1.24-.98.75-1.71 2.02-3.17 4.54l-.02.04c-.66 1.15-1.17 2.02-1.55 2.76M41.2 32c0 5.09-4.13 9.22-9.22 9.22-5.09 0-9.22-4.13-9.22-9.22 0-5.09 4.13-9.22 9.22-9.22 5.09 0 9.22 4.13 9.22 9.22Z'
};

let ultimoIconoAplicado = null;

function animarSVGCambio(nuevaSeccionId) {
  // Cualquier cambio de sección restaura el icono: la búsqueda sin
  // resultados lo oculta añadiendo .svg-dynamic-oculto a la sección.
  document.getElementById('content-section-svg-dynamic')?.classList.remove('svg-dynamic-oculto');
  if (document.body.classList.contains('animaciones-off')) return;
  // La búsqueda dispara el evento en cada tecla; si el icono ya es el de
  // esta sección no hay que reiniciar el morph (se vería como parpadeo).
  if (nuevaSeccionId === ultimoIconoAplicado) return;
  ultimoIconoAplicado = nuevaSeccionId;
  if (nuevaSeccionId === 'Ultimos-Episodios') {
    document.querySelector('.dynamic-header-icon').classList.add('hidden');
    return;
  } else {
    document.querySelector('.dynamic-header-icon').classList.remove('hidden');
  }
  const icono = document.querySelector('.dynamic-header-icon');
  const path = document.getElementById('dynamic-icon-path');
  const destino = iconosDeSeccion[nuevaSeccionId];
  if (!icono || !path) return;

  // El icono de Lista (bookmark) necesita 2px menos que el resto
  icono.classList.toggle('icono-lista', nuevaSeccionId === 'Lista');
  icono.hidden = !destino;
  if (!destino) return;

  if (window.gsap && window.MorphSVGPlugin) {
    gsap.registerPlugin(MorphSVGPlugin);
    gsap.to(path, {
      duration: 0.55,
      morphSVG: { shape: destino, map: 'size' },
      ease: 'power2.inOut',
      overwrite: true
    });
  } else {
    path.setAttribute('d', destino);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  const contadores = document.querySelectorAll('span.contador');
  contadores.forEach(contadorSpan => {
    let tiempoRestante = 100;
    contadorSpan.textContent = tiempoRestante + 's';
    const intervalo = setInterval(() => {
      tiempoRestante--;
      if (tiempoRestante >= 0) {
        contadorSpan.textContent = tiempoRestante + 's';
      } else {
        clearInterval(intervalo);
        contadorSpan.textContent = '';
      }
    }, 230);
  });
});

let ultimosCapsCargados = false;
let directorioAV1Cargado = false;
let directorioJkCargado = false;
let labCargado = false;
let listaCargada = false;
let popularesCargados = false;
let popularesPreviewCargado = false;
let horariosCargados = false;
let preferenciasCargadas = false;
let contactoCargado = false;
let heroSliderCargado = false;
let heroSliderControls = null;

// Flags para prevenir cargas simultáneas
const cargando = new Set();
// Constantes globales
const CDN_PORTADAS_ANIME = 'https://cdn.jkdesa.com/assets/images/animes/image';
const TIEMPO_MAXIMO_LECTURA_LISTA_MS = 12000;
const IMAGEN_PREDETERMINADA = 'img/loading.png';
const idsDeListasCargados = new Map();

function conTiempoMaximo(promesa, milisegundos, mensaje) {
  let temporizador;
  const limite = new Promise((_, rechazar) => {
    temporizador = setTimeout(() => rechazar(new Error(mensaje)), milisegundos);
  });

  return Promise.race([promesa, limite]).finally(() => clearTimeout(temporizador));
}

function generarTituloDesdeId(animeId) {
  if (!animeId) return 'Título desconocido';

  let slug = String(animeId);
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // Si falla la decodificación, se mantiene la cadena original
  }

  // Capitalización directa mediante Regex sin instanciar arrays intermedios
  const titulo = slug
    .replace(/[-_]+/g, ' ')
    .trim()
    .replace(/\b\w/g, caracter => caracter.toUpperCase());

  return titulo || 'Título desconocido';
}

function crearResumenAnimeDesdeId(animeId) {
  const idSeguro = encodeURIComponent(String(animeId));
  return {
    id: animeId,
    titulo: generarTituloDesdeId(animeId),
    portada: `${CDN_PORTADAS_ANIME}/${idSeguro}.jpg`,
    portadaGenerada: true
  };
}

function crearTarjetaDeLista(anime) {
  const card = crearAnimeCard(anime);
  const usaPortadaGenerada = anime?.portadaGenerada || anime?.portada?.startsWith(CDN_PORTADAS_ANIME);
  if (!card || !usaPortadaGenerada) return card;

  const imagen = card.querySelector('img.cover');
  if (!imagen) return card;

  imagen.onerror = async function () {
    // 1. Desvincular el evento actual para prevenir bucles de ejecución
    this.onerror = null;

    try {
      // 2. Consulta desduplicada mediante cache
      const datos = await obtenerDatosAnimeFirestore(anime.id);
      const portadaReal = datos?.portada || datos?.banner || datos?.cover;

      if (portadaReal) {
        // Asignar fallback seguro por si la URL recuperada de Firestore también falla al cargar
        this.onerror = () => {
          this.onerror = null;
          this.src = IMAGEN_PREDETERMINADA;
        };

        this.src = portadaReal;

        // if (datos?.titulo) {
        //   this.alt = datos.titulo;
        //   const tituloEl = card.querySelector('strong');
        //   if (tituloEl) tituloEl.textContent = datos.titulo;
        // }
        return;
      }
    } catch (error) {
      console.warn(`[Portada] Fallo al recuperar fallback de Firestore para ${anime.id}:`, error);
    }

    // 3. Fallback final si Firestore no tiene datos o la consulta falla
    this.src = IMAGEN_PREDETERMINADA;
  };

  return card;
}

// Scroll por ruta dentro de la SPA: al volver a una sección/página ya
// visitada se restaura la posición en vez de tirar al usuario arriba.
const scrollPorRuta = new Map();
let rutaVisibleActual = null;

// Una ruta SPA es "de ver" si su query trae el parámetro ?ver= (el
// reproductor). rutaVisibleActual puede venir como '?Lista' o '#Inicio'.
const rutaEsVer = (ruta) => {
  if (!ruta) return false;
  const query = ruta.includes('?') ? ruta.split('?')[1] : ruta.replace(/^#/, '');
  return new URLSearchParams(query).has('ver');
};

const CSS_POR_PAGINA = {
  PaginaAnime: 'css-pagina-anime',
  PaginaVer: 'css-pagina-ver',
  PaginaAmigos: 'css-pagina-amigos'
};

// En Inicio estas hojas permanecen desactivadas para que el navegador no las
// descargue. Al abrir una página esperamos a que su CSS esté disponible antes
// de hacer visible su HTML: evita un flash sin estilos en la primera visita.
function cargarCssPaginaAntesDeMostrar(id) {
  const cssId = CSS_POR_PAGINA[id];
  if (!cssId) return false;

  const css = document.getElementById(cssId);
  if (!css || !css.disabled) return false;

  if (css.dataset.cargando === 'true') return true;

  css.dataset.cargando = 'true';
  const reanudarNavegacion = () => {
    delete css.dataset.cargando;
    mostrarSeccionDesdesearch();
  };

  css.addEventListener('load', reanudarNavegacion, { once: true });
  css.addEventListener('error', () => {
    console.error(`No se pudo cargar ${css.href}`);
    reanudarNavegacion();
  }, { once: true });

  // Los listeners se registran antes de habilitar la hoja: si ya está en la
  // caché, no se puede perder el evento load entre ambas operaciones.
  css.disabled = false;

  return true;
}

// ===== Barra de acciones de la ficha (solo móvil <=700px) =====
// Dentro de la card (#PaginaAnime tiene transform + overflow) un hijo
// position:fixed se desplaza con el scroll del contenedor, no se queda
// pegado abajo. Solución: en móvil la barra se re-ancora a <body> (fixed
// real al viewport) y vuelve a .anime-container2 al salir de la ficha o
// al pasar a desktop. Los handlers usan getElementById, así que el
// reparenting no rompe nada.
function actualizarAnclajeBotonesEstado(seccionId) {
  const barra = document.getElementById('botones-estado');
  if (!barra) return;
  const anclarFuera = seccionId === 'PaginaAnime'
    && window.matchMedia('(max-width: 700px)').matches;

  if (anclarFuera) {
    if (barra.parentElement !== document.body) {
      document.body.appendChild(barra);
    }
    return;
  }
  // Restaurar dentro de .anime-container2, justo antes de la descripción
  // (su posición original en el markup).
  if (barra.parentElement === document.body) {
    const contenedor = document.querySelector('#PaginaAnime .anime-container2');
    const referencia = contenedor?.querySelector('.anime-description-container');
    if (contenedor) contenedor.insertBefore(barra, referencia);
  }
}
// Si el usuario redimensiona cruzando 700px estando en la ficha, el
// anclaje se reevalúa sin navegar.
const mediaFichaMovil = window.matchMedia('(max-width: 700px)');
const reevaluarAnclaje = () => actualizarAnclajeBotonesEstado(seccionVisibleActual);
if (mediaFichaMovil.addEventListener) {
  mediaFichaMovil.addEventListener('change', reevaluarAnclaje);
} else {
  mediaFichaMovil.addListener(reevaluarAnclaje);
}

export function mostrarSeccionDesdesearch() {
  const aplicarCambioSeccion = () => {
  // El anti-flash inline marcó <html> con spa-anime/spa-ver en la carga
  // directa; a partir de aquí el router gestiona la visibilidad con
  // .hidden, así que esas clases deben retirarse o todo quedaría oculto.
  document.documentElement.classList.remove('spa-anime', 'spa-ver', 'spa-amigos');

  // Guarda el scroll de la ruta que se está abandonando (scroll de window).
  if (rutaVisibleActual) {
    scrollPorRuta.set(rutaVisibleActual, window.scrollY);
  }

  let search = window.location.search;
  const paramsUrl = new URLSearchParams(search);

  // Rutas SPA: ?anime=<slug> muestra la ficha y ?ver=<slug>&episode=N el
  // reproductor, ambas como secciones de esta misma página.
  const slugAnimeSpa = paramsUrl.get('anime');
  const slugVerSpa = paramsUrl.get('ver');

  let id = search.split(/[?&]/)[1] || 'Ultimos-Episodios';
  id = decodeURIComponent(id);

  // Las antiguas secciones de listas ahora viven dentro de ?Lista&tab=...
  const listasLegacy = { 'Mis-Favoritos': 'favoritos', 'Viendo': 'viendo', 'Pendientes': 'pendiente', 'Completados': 'visto' };
  if (listasLegacy[id]) {
    history.replaceState(null, '', `?Lista&tab=${listasLegacy[id]}`);
    id = 'Lista';
  }

  if (slugAnimeSpa || slugVerSpa) {
    id = slugAnimeSpa ? 'PaginaAnime' : 'PaginaVer';
  }
  if (paramsUrl.has('amigos') || paramsUrl.has('PaginaAmigos')) {
    id = 'PaginaAmigos';
  }

  const seccion = document.getElementById(id);
  if (!seccion) {
    id = 'Ultimos-Episodios';
    history.replaceState(null, '', '?Ultimos-Episodios');
  };

  // No mostrar el contenido específico hasta que su hoja esté lista. En un
  // acceso directo el script temprano de index.html ya la habilitó antes de
  // pintar, por lo que esta ruta continúa sin espera.
  if (cargarCssPaginaAntesDeMostrar(id)) return;

  // La sección inicial puede venir visible desde el HTML. Aun así debemos
  // completar su inicialización (cargas, menú e icono) al arrancar.
  // Animar SVGs antes de cambiar de sección.
  animarSVGCambio(id);

  // El origen debe capturarse antes de ocultar PaginaVer y antes de restaurar
  // el scroll de la ruta destino. Así coincide exactamente con la posición
  // que el usuario está viendo, no con una posición posterior de la página.
  const saliendoDePaginaVer = seccionVisibleActual === 'PaginaVer' && id !== 'PaginaVer';
  const saliendoDePaginaAmigos = seccionVisibleActual === 'PaginaAmigos' && id !== 'PaginaAmigos';

  if (saliendoDePaginaVer) {
    window.__verLeave?.();
  }
  if (saliendoDePaginaAmigos) {
    window.__amigosLeave?.();
  }

  document.querySelectorAll(".content-section").forEach(sec => {
    sec.classList.toggle("hidden", sec.id !== id);
  });

  // Restaura el scroll guardado de esta ruta; primera visita => arriba.
  const rutaDestino = window.location.search || `#${id}`;
  const scrollDestino = scrollPorRuta.get(rutaDestino) ?? 0;
  window.scrollTo(0, scrollDestino);
  // Ruta de la que se viene: la usa el botón cerrar de la ficha de anime
  // (móvil) para volver atrás dentro de la SPA.
  window.__rutaPreviaSpa = rutaVisibleActual;
  // Al entrar al reproductor se recuerda la ruta que lo precedía: el
  // botón cerrar de la ficha la usa para saltarse la sección ver.
  if (id === 'PaginaVer' && rutaVisibleActual && !rutaEsVer(rutaVisibleActual)) {
    window.__rutaAntesDeVerSpa = rutaVisibleActual;
  }
  rutaVisibleActual = rutaDestino;

  document.querySelectorAll('.menu-item').forEach(item =>
    item.classList.toggle('active-menu-item', item.getAttribute('data-target') === id)
  );
  document.querySelectorAll('.header-nav-link').forEach(link => {
    const activo = link.dataset.section === id;
    link.classList.toggle('active', activo);
    if (activo) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });

  actualizarIndicadorActivo();
  actualizarIndicadorNav();
  actualizarIndicadorHeaderNav();

if (id === 'Ultimos-Episodios') {
  if (!heroSliderCargado) {
    cargarHeroSlider();
    heroSliderCargado = true;
  }
  // El preview de Populares se genera una sola vez por carga de página:
  // al volver de anime/ver o de otra sección conserva la selección.
  if (!popularesPreviewCargado) cargarPopularesPreview();
}

const sectionConfig = {
  'Lista': { flag: () => listaCargada, setFlag: () => { listaCargada = true; }, load: () => cargarFetch("Lista") },
  'Ultimos-Episodios': { flag: () => ultimosCapsCargados, setFlag: () => { ultimosCapsCargados = true; }, load: () => { cargarUltimosCapitulos(); cargarhistorial(); } },
  'DirectorioAV1': { flag: () => directorioAV1Cargado, setFlag: () => { directorioAV1Cargado = true; }, load: () => cargarFetch("DirectorioAV1") },
  'DirectorioJK': { flag: () => directorioJkCargado, setFlag: () => { directorioJkCargado = true; }, load: () => cargarFetch("DirectorioJK") },
  'Recomendaciones': { flag: () => labCargado, setFlag: () => { labCargado = true; }, load: () => cargarFetch("Recomendaciones") },
  'Preferencias': { flag: () => preferenciasCargadas, setFlag: () => { preferenciasCargadas = true; }, load: () => cargarFetch("Preferencias") },
  'Contacto': { flag: () => contactoCargado, setFlag: () => { contactoCargado = true; }, load: () => cargarFetch("Contacto") },
  'Populares': { flag: () => popularesCargados, setFlag: () => { popularesCargados = true; }, load: () => cargarFetch("Populares") },
  'Horarios': { flag: () => horariosCargados, setFlag: () => { horariosCargados = true; }, load: () => cargarFetch("Horarios") }
};

const config = sectionConfig[id];
if (config && !config.flag()) {
  config.load();
  config.setFlag();
}

  // Clases de página: los estilos de anime/ver se activan por body.
  const seccionPrevia = seccionVisibleActual;
  seccionVisibleActual = id;

  // Al volver de anime/ver/amigos a una sección normal se suprime la
  // transición de margin/opacity: si no, se ve animarse el margin-left
  // del contenido al restaurar sidebar-Colapsard. Hacia secciones de
  // página (anime/ver/amigos) sí se deja animar.
  const esSeccionDePagina = (s) => s === 'PaginaAnime' || s === 'PaginaVer' || s === 'PaginaAmigos';
  const suprimirTransicion = esSeccionDePagina(seccionPrevia) && !esSeccionDePagina(id);
  if (suprimirTransicion) {
    document.body.classList.add('sin-transicion');
    void document.body.offsetHeight;
  }

  document.body.classList.toggle('pagina-anime', id === 'PaginaAnime');
  document.body.classList.toggle('pagina-ver', id === 'PaginaVer');
  document.body.classList.toggle('pagina-amigos', id === 'PaginaAmigos');
  document.body.classList.toggle('pagina-index',
    id !== 'PaginaAnime' && id !== 'PaginaVer' && id !== 'PaginaAmigos');

  actualizarAnclajeBotonesEstado(id);

  // En anime/ver el sidebar es un drawer que nunca se colapsa. Si venía
  // compactada desde index, la clase se retira recién cuando termina de
  // salir por la izquierda (~0.3s): quitarla en el mismo frame cambiaba
  // ancho y margin del contenido a mitad de la transición.
  const esSeccionPagina = id === 'PaginaAnime' || id === 'PaginaVer' || id === 'PaginaAmigos';
  if (esSeccionPagina) {
    if (document.body.classList.contains('sidebar-Colapsard')) {
      setTimeout(() => {
        if (document.body.classList.contains('pagina-anime') ||
            document.body.classList.contains('pagina-ver') ||
            document.body.classList.contains('pagina-amigos')) {
          document.body.classList.remove('sidebar-Colapsard');
        }
      }, 350);
    }
  } else if (seccionPrevia === 'PaginaAnime' || seccionPrevia === 'PaginaVer' || seccionPrevia === 'PaginaAmigos') {
    const usaSidebar = document.body.classList.contains('nav-sidebar')
      || !document.body.classList.contains('nav-pc');
    document.body.classList.toggle(
      'sidebar-Colapsard',
      usaSidebar && localStorage.getItem('sidebarColapsard') === 'true'
    );
  }

  if (suprimirTransicion) {
    void document.body.offsetHeight;
    document.body.classList.remove('sin-transicion');
  }

  // Entrada SPA a un chat de amigos (?amigos=AZ-XXXXXX): abrir el panel
  // de chat antes del paint para que la barra no reaparezca un instante
  // (en anime/ver ya estaba oculta). Si el código no resuelve, la
  // reconciliación de amigos.js llama a cerrarChat() y vuelve la lista.
  if (id === 'PaginaAmigos') {
    const codigoChat = (new URLSearchParams(location.search).get('amigos') || '')
      .trim().toUpperCase();
    if (/^AZ-[A-Z0-9]{6}$/.test(codigoChat)) {
      document.querySelector('.amigos-layout')?.classList.add('chat-abierto');
    }
  }

  // Al salir del reproductor el mini-reproductor ya se activó antes de
  // ocultar la sección (ver llamada a __verLeave más arriba).

  // La píldora de feedback de anime/ver que ya estaba en pantalla no debe
  // quedar flotando sobre las secciones de index. Las que se originen
  // después de salir las bloquean los guards de anime.js/ver.js
  // (body.pagina-anime / pagina-ver).
  if ((seccionPrevia === 'PaginaAnime' || seccionPrevia === 'PaginaVer' || seccionPrevia === 'PaginaAmigos')
      && id !== seccionPrevia) {
    document.querySelector('.pildora')?.remove();
  }

  // Las secciones anime/ver sobreescriben document.title y los metadatos
  // SEO; al volver a una sección normal se restauran los de index o la
  // home quedaría canonicalizando a la última ficha visitada.
  if (seccionPrevia && (seccionPrevia === 'PaginaAnime' || seccionPrevia === 'PaginaVer')
      && id !== seccionPrevia) {
    document.title = TITULO_INDEX;
    if (id !== 'PaginaAnime' && id !== 'PaginaVer') {
      restaurarSEOIndex();
    }
  }

  // Arranque perezoso de las secciones anime/ver: sus módulos (~6k líneas
  // con Firebase) solo se importan la primera vez que se entra a la
  // sección; la promesa queda cacheada y window.__animeNav/__verNav los
  // registra al evaluarse. En anime.html/ver.html standalone los scripts
  // se cargan por <script> y estas funciones no aplican.
  if (id === 'PaginaAnime' && slugAnimeSpa) {
    cargarModuloPagina('anime', './anime.js')
      .then(() => window.__animeNav?.(slugAnimeSpa));
  } else if (id === 'PaginaVer') {
    cargarModuloPagina('ver', './ver.js')
      .then(() => window.__verNav?.());
  } else if (id === 'PaginaAmigos') {
    cargarModuloPagina('amigos', './amigos.js')
      .then(() => window.__amigosNav?.());
  }

  const currentSection = decodeURIComponent(window.location.search.split(/[?&]/)[1] || 'Ultimos-Episodios');
  if (typeof centrarElementoEnVista === 'function') {
    centrarElementoEnVista(currentSection);
  }
  cerrarSidebar();
  window.dispatchEvent(new Event('seccionchange'));

  // El "continuar viendo" ya se refresca en vivo vía el evento
  // progreso-vistos-cambio: no hace falta re-sincronizar al navegar.
  };

  // Sin view-transitions: el cambio de sección es inmediato.
  aplicarCambioSeccion();
}

// header.js no puede importar este módulo (se carga también en anime/ver),
// así que pide el cambio de icono con un evento en window.
window.addEventListener('iconoseccion', (e) => {
  if (e.detail) animarSVGCambio(e.detail);
});

// GSAP + MorphSVG solo animan el icono de sección (animarSVGCambio tiene
// fallback sin la librería): se descargan cuando el navegador está libre
// en vez de competir con el arranque. MorphSVG va después del onload de
// gsap porque los scripts dinámicos no garantizan orden de ejecución.
const cargarGSAPEnIdle = () => {
  const inyectar = (src, alCargar) => {
    const s = document.createElement('script');
    s.src = src;
    if (alCargar) s.onload = alCargar;
    document.head.appendChild(s);
  };
  inyectar('https://cdn.jsdelivr.net/npm/gsap@3.14.0/dist/gsap.min.js', () => {
    inyectar('https://cdn.jsdelivr.net/npm/gsap@3.14.0/dist/MorphSVGPlugin.min.js');
  });
};
if ('requestIdleCallback' in window) {
  requestIdleCallback(cargarGSAPEnIdle, { timeout: 5000 });
} else {
  setTimeout(cargarGSAPEnIdle, 3000);
}

window.addEventListener("DOMContentLoaded", () => {
  mostrarSeccionDesdesearch();
});
window.addEventListener("searchchange", () => {
  mostrarSeccionDesdesearch();
});
// Atrás/adelante del navegador dentro de la SPA.
window.addEventListener("popstate", () => {
  mostrarSeccionDesdesearch();
});

// El autoplay del hero solo gira con la sección de inicio visible y la
// pestaña activa; al salir de ella o pasar a segundo plano se pausa.
function actualizarAutoPlayHero() {
  const debeGirar = seccionVisibleActual === 'Ultimos-Episodios' && !document.hidden;
  heroSliderControls?.setAutoPlay?.(debeGirar);
}
window.addEventListener('seccionchange', actualizarAutoPlayHero);
document.addEventListener('visibilitychange', actualizarAutoPlayHero);

// El store de progreso (progreso.js) avisa cuando cambia caps-vistos:
// "continuar viendo" se reconstruye en vivo. Las ráfagas de marcas se
// acumulan — una sola reconstrucción ~1s después del último cambio.
// La carga inicial ya se hace en DOMContentLoaded.
let timeoutRefrescoVistosIndex = null;
window.addEventListener('progreso-vistos-cambio', () => {
  clearTimeout(timeoutRefrescoVistosIndex);
  timeoutRefrescoVistosIndex = setTimeout(() => {
    if (typeof cargarUltimosCapsVistos === 'function') cargarUltimosCapsVistos();
  }, 1000);
});

// Navegación SPA programática (la usa header.js para la búsqueda).
window.__spaNav = (url) => {
  history.pushState({}, '', url);
  mostrarSeccionDesdesearch();
};

// Importación perezosa y cacheada de los módulos de sección anime/ver.
// Si falla la carga se permite reintentar en la próxima navegación.
const modulosPaginaCargados = new Map();
function cargarModuloPagina(clave, ruta) {
  let promesa = modulosPaginaCargados.get(clave);
  if (!promesa) {
    promesa = import(ruta).catch(error => {
      modulosPaginaCargados.delete(clave);
      console.error(`No se pudo cargar ${ruta}:`, error);
      throw error;
    });
    modulosPaginaCargados.set(clave, promesa);
  }
  return promesa;
}

// Sección visible actual (para saber cuándo hay que destruir el reproductor).
let seccionVisibleActual = null;
const TITULO_INDEX = document.title;

// Snapshot de los metadatos SEO originales de index. anime.js/ver.js
// sobreescriben description, robots, OG, Twitter, canonical y el JSON-LD
// al cargar su contenido; al volver a una sección normal hay que
// restaurarlos. Se captura al evaluar el módulo, antes de cualquier
// import perezoso de esas secciones.
const SELECTORES_SEO = [
  'meta[name="description"]',
  'meta[name="robots"]',
  'meta[property^="og:"]',
  'meta[name^="twitter:"]',
  'link[rel="canonical"]',
  'script#seo-jsonld'
];
const SEO_HEAD_INDEX = SELECTORES_SEO.flatMap(sel =>
  [...document.head.querySelectorAll(sel)].map(el => el.outerHTML)
);
function restaurarSEOIndex() {
  SELECTORES_SEO.forEach(sel => {
    document.head.querySelectorAll(sel).forEach(el => el.remove());
  });
  document.head.insertAdjacentHTML('beforeend', SEO_HEAD_INDEX.join(''));
}

// Los enlaces a /anime?id=... y /ver?id=... se resuelven dentro de la SPA
// sin recargar la página: se reescriben a ?anime= / ?ver= y se navega por
// secciones. Los enlaces a / y /?Seccion (logo, footer, botón Inicio,
// tendencias) también se interceptan, salvo que lleven parámetros extra
// (p. ej. ?DirectorioAV1&genre=...), porque esos módulos leen la URL solo
// al arrancar y necesitan la recarga. Los targets _blank, los anchors #
// y las rutas externas no se interceptan.
document.addEventListener('click', (e) => {
  if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  const enlace = e.target.closest('a[href]');
  if (!enlace || enlace.target === '_blank') return;

  const hrefAttr = enlace.getAttribute('href') || '';
  if (!hrefAttr || hrefAttr.startsWith('#')) return;

  let url;
  try {
    url = new URL(enlace.href, location.href);
  } catch {
    return;
  }
  if (url.origin !== location.origin) return;

  const ruta = url.pathname.replace(/\/+$/, '');
  const esAnime = /\/anime(\.html)?$/.test(ruta);
  const esVer = /\/ver(\.html)?$/.test(ruta);
  const esAmigos = /\/amigos(\.html)?$/.test(ruta);
  const esIndex = ruta === '' || ruta === '/index.html' || ruta === '/index';
  if (!esAnime && !esVer && !esAmigos && !esIndex) return;

  if (esIndex) {
    const paramsIndex = url.searchParams;
    const esSeccionLimpia = !url.search
      || /^\?[A-Za-z0-9_-]+$/.test(url.search)
      || paramsIndex.has('anime') || paramsIndex.has('ver') || paramsIndex.has('amigos');
    if (!esSeccionLimpia) return;
    // Ya estamos en el inicio: el enlace del logo no debe re-navegar ni
    // restaurar un scroll guardado; solo sube la página.
    if (!url.search && seccionVisibleActual === 'Ultimos-Episodios') {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    e.preventDefault();
    history.pushState({}, '', url.pathname + url.search + url.hash);
    mostrarSeccionDesdesearch();
    return;
  }

  const params = url.searchParams;
  if (esAmigos) {
    e.preventDefault();
    const extras = [];
    const codigoChat = params.get('amigos');
    if (codigoChat) extras.push(`amigos=${encodeURIComponent(codigoChat)}`);
    for (const clave of ['amigo', 'tab']) {
      const valor = params.get(clave);
      if (valor) extras.push(`${clave}=${encodeURIComponent(valor)}`);
    }
    history.pushState({}, '', `/?${extras.length ? extras.join('&') : 'amigos'}`);
    mostrarSeccionDesdesearch();
    return;
  }

  const slug = params.get('id') || params.get('anime') || params.get('ver');
  if (!slug) return;

  e.preventDefault();
  if (esAnime) {
    history.pushState({}, '', `/?anime=${encodeURIComponent(slug)}`);
  } else {
    const q = new URLSearchParams({ ver: slug });
    const episodio = params.get('episode');
    const servers = params.get('servers');
    if (episodio) q.set('episode', episodio);
    if (servers) q.set('servers', servers);
    history.pushState({}, '', `/?${q.toString()}`);
  }
  mostrarSeccionDesdesearch();
});

// ===== Sidebar drawer en las secciones anime/ver =====
// Como en anime.html/ver.html: el sidebar vive oculto fuera de pantalla y
// solo aparece al acercar el ratón al borde izquierdo (desktop) o con el
// gesto táctil de swipe que ya existe en el DOMContentLoaded de abajo.
// No se puede colapsar: el botón #Colapsar-aside se oculta por CSS.
(function inicializarDrawerAnimeVer() {
  const sidebar = document.querySelector('.sidebar');
  if (!sidebar) return;

  const esSeccionDrawer = () =>
    document.body.classList.contains('pagina-anime') ||
    document.body.classList.contains('pagina-ver') ||
    document.body.classList.contains('pagina-amigos');

  let hoverTimer = null;
  const cancelarHover = () => {
    if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
  };

  window.addEventListener('mousemove', (e) => {
    if (!esSeccionDrawer() || window.innerWidth <= 600) { cancelarHover(); return; }
    if (e.clientX < 10 && !sidebar.classList.contains('active')) {
      if (!hoverTimer) {
        hoverTimer = setTimeout(() => {
          sidebar.classList.add('active');
          hoverTimer = null;
        }, 200);
      }
    } else {
      cancelarHover();
    }
  });

  document.addEventListener('mouseleave', cancelarHover);

  // Al salir del sidebar no se cierra al instante: se espera 1s por si el
  // mouse solo está cruzando hacia otro elemento; reingresar lo cancela.
  let cerrarSidebarTimer = null;
  sidebar.addEventListener('mouseenter', () => {
    clearTimeout(cerrarSidebarTimer);
    cerrarSidebarTimer = null;
  });
  sidebar.addEventListener('mouseleave', () => {
    if (!esSeccionDrawer()) return;
    clearTimeout(cerrarSidebarTimer);
    cerrarSidebarTimer = setTimeout(() => {
      cerrarSidebar();
      cerrarSidebarTimer = null;
    }, 300);
  });

  // Click fuera del sidebar lo cierra.
  document.addEventListener('click', (e) => {
    if (esSeccionDrawer() && sidebar.classList.contains('active')
        && !sidebar.contains(e.target)) {
      cerrarSidebar();
    }
  });

  // Hover sobre el título/logo del header: abre la sidebar al instante. Al
  // salir se espera un momento por si el mouse está cruzando hacia la
  // sidebar (hay un hueco entre el header y ella); :hover confirma al final.
  const titleEl = document.querySelector('.title');
  const titleSvg = titleEl?.querySelector('.gato-logo');
  let cerrarHoverTitle = null;
  if (titleEl) {
    titleSvg?.addEventListener('click', (e) => {
      e.preventDefault();
      if (!document.body.classList.contains('animaciones-off')) {
        titleSvg.classList.remove('vibrando');
        void titleSvg.getBoundingClientRect();
        titleSvg.classList.add('vibrando');
      }
    });
    titleEl.addEventListener('mouseenter', () => {
      if (esSeccionDrawer() && window.innerWidth > 600) {
        sidebar.classList.add('active');
      }
    });
    titleEl.addEventListener('mouseleave', () => {
      clearTimeout(cerrarHoverTitle);
      cerrarHoverTitle = setTimeout(() => {
        if (esSeccionDrawer() && !sidebar.matches(':hover')) {
          cerrarSidebar();
        }
      }, 300);
    });
  }
})();

function actualizarIndicadorActivo(targetItem = null) {
  const indicator = document.querySelector('.active-indicator');
  const activeItem = document.querySelector('.sidebar .menu-item.active-menu-item');
  const sidebarUl = document.querySelector('.sidebar ul');

  if (!indicator || !sidebarUl) return;

  // Si se proporciona un targetItem (hover), usar ese; si no, usar el activo
  const itemToUse = targetItem || activeItem;

  // Evalúa si no hay ítem activo o si no pertenece directamente a la lista principal
  const esDeListaPrincipal = itemToUse && itemToUse.parentElement === sidebarUl;

  // Solo aplicar el fallback si NO estamos en modo hover (targetItem es null)
  if (!itemToUse || !esDeListaPrincipal) {
    if (targetItem === null) {
      // Solo en modo no-hover: ocultar el indicador
      indicator.classList.remove('visible');
    }
    // En modo hover con elemento inválido: no hacer nada (dejar el indicador donde está)
    return;
  }

  // Si el ítem es válido
  const ulRect = sidebarUl.getBoundingClientRect();
  const itemRect = itemToUse.getBoundingClientRect();

  indicator.style.top = (itemRect.top - ulRect.top + 4) + 'px';
  indicator.style.height = (itemRect.height - 8) + 'px';
  indicator.style.left = '10px';
  indicator.classList.add('visible');
}

window.handlesearchChange = function () {
  // Delegar en el router central: también cubre ?anime= y ?ver=, que no
  // son ids de sección y dejaban todas las secciones ocultas.
  mostrarSeccionDesdesearch();
}

document.addEventListener('DOMContentLoaded', () => {
  Promise.all([
    cargarUltimosCapsVistos(),
  ])
  const sidebarItems = document.querySelectorAll('.menu-item');
  let hoverTimeout = null;

  sidebarItems.forEach(item => {
    item.addEventListener('click', (e) => {
      const targetId = e.currentTarget.getAttribute('data-target');
      if (!targetId) return;
      // pushState (no replaceState): si se reemplazara la entrada actual,
      // al salir de una ficha (?anime=/?ver=) el botón Atrás no podría
      // volver a ella. Se evita duplicar la entrada si ya estamos ahí.
      const seccionActual = decodeURIComponent(window.location.search.split(/[?&]/)[1] || 'Ultimos-Episodios');
      if (seccionActual !== targetId) {
        history.pushState(null, '', `?${targetId}`);
      }
      mostrarSeccionDesdesearch();
      // Centrar el elemento en la navegación con un pequeño delay
      if (typeof centrarElementoEnVista === 'function') {
        centrarElementoEnVista(targetId);
      }
    });

    // Evento hover - actualizar indicador al elemento en hover
    item.addEventListener('mouseenter', () => {
      if (hoverTimeout) {
        clearTimeout(hoverTimeout);
        hoverTimeout = null;
      }
      actualizarIndicadorActivo(item);
    });

    // Evento leave - volver al elemento activo con pequeño retraso
    item.addEventListener('mouseleave', () => {
      hoverTimeout = setTimeout(() => {
        actualizarIndicadorActivo(null);
        hoverTimeout = null;
      }, 100);
    });
  });
});

function crearElementoSiguienteCapitulo(itemData) {
  const btn = document.createElement('a');
 // ✅ CORRECTO
  btn.dataset.title = `ver ${itemData.titulo} EP ${itemData.siguienteCapitulo}`;
  btn.dataset.id = itemData.id;
  btn.dataset.vistos = itemData.vistosCount ?? Math.max((itemData.siguienteCapitulo || 1) - 1, 1);
  btn.dataset.total = itemData.totalCapitulos || '';
  btn.className = 'btn-siguiente-episodio';
  btn.href = `/?ver=${itemData.id}&episode=${itemData.siguienteCapitulo}`;
  
  const portada = document.createElement('img');
  portada.src = itemData.portada;
  portada.alt = itemData.titulo;
  portada.className = 'portada-anime';
  portada.onerror = () => {
    portada.src = '/icons/poster.png';
  };
  
  const contenedorTexto = document.createElement('div');
  contenedorTexto.className = 'contenedor-texto-episodio';

  const spanTitulo = document.createElement('span'); 
  spanTitulo.classList.add('texto-2-lineas');
  spanTitulo.textContent = itemData.titulo;

  const spanEpisodio = document.createElement('span');
  spanEpisodio.className = 'texto-episodio';
  spanEpisodio.textContent = `Ver Ep ${itemData.siguienteCapitulo}` + ' / ' + (itemData.totalCapitulos || 'X');

  contenedorTexto.appendChild(spanTitulo);
  contenedorTexto.appendChild(spanEpisodio);
  
  btn.appendChild(portada);
  btn.appendChild(contenedorTexto);
  
  return btn;
}

// Tarjeta de "Continuar viendo": creación y actualización en sitio
function crearTarjetaContinuarViendo(data) {
  const total = data.totalCapitulos || 12;
  // vistosCount solo lo traen las marcas anónimas (no son contiguas);
  // con usuario se estima por la posición del siguiente capítulo.
  const capsVistos = data.vistosCount ?? Math.max((data.siguienteCapitulo || 1) - 1, 1);

  const card = document.createElement('a');
  card.className = 'continue-card anime-card';
  card.href = `/?ver=${data.id}&episode=${data.siguienteCapitulo}`;
  card.dataset.id = data.id;
  card.dataset.episode = data.siguienteCapitulo;
  card.dataset.vistos = capsVistos;
  card.dataset.total = total;

  card.innerHTML = `
    <div class="card-thumbnail container-img">
      <img src="${data.portada}" alt="${data.titulo}" onerror="this.src='/icons/poster.png'">
      ${PLAY_ICON_SVG}
    </div>
    <div class="card-info">
      <div class="progress-track"><div class="progress-fill" style="width: ${Math.min((capsVistos/total)*100, 100)}%">
      <div class="progress-fill-background"></div>
      </div>
      </div>
      <strong>${data.titulo}</strong>
      <span class="card-meta">Ver ${data.siguienteCapitulo}/${total} Eps</span>
    </div>`;

  return card;
}

// Actualiza una tarjeta existente sin recrearla (evita parpadeos)
function actualizarTarjetaContinuarViendo(card, data) {
  const total = data.totalCapitulos || 12;
  const capsVistos = data.vistosCount ?? Math.max((data.siguienteCapitulo || 1) - 1, 1);

  card.href = `/?ver=${data.id}&episode=${data.siguienteCapitulo}`;
  card.dataset.episode = data.siguienteCapitulo;
  card.dataset.vistos = capsVistos;
  card.dataset.total = total;

  const img = card.querySelector('.container-img img');
  if (img && img.getAttribute('src') !== data.portada) {
    img.src = data.portada;
    img.alt = data.titulo;
  }

  const fill = card.querySelector('.progress-fill');
  if (fill) fill.style.width = `${Math.min((capsVistos / total) * 100, 100)}%`;

  const titulo = card.querySelector('.card-info strong');
  if (titulo) titulo.textContent = data.titulo;

  const meta = card.querySelector('.card-meta');
  if (meta) meta.textContent = `Ver ${data.siguienteCapitulo}/${total} Eps`;
}

async function cargarUltimosCapsVistos() {
  const sectionsidebar  = document.getElementById('continuar-viendo-sidebar')
  const ultimosCapsContainer = document.getElementById('ultimos-caps-viendo');
  if (!ultimosCapsContainer) return;

  const renderizarBotones = (datos) => {
    ultimosCapsContainer.innerHTML = '';
    if (!datos || datos.length === 0) {
      sectionsidebar.classList.add('cv-oculto');
      ultimosCapsContainer.innerHTML = '<p>No tienes capítulos siguientes disponibles.</p>';
      return;
    }
    sectionsidebar.classList.remove('cv-oculto');
    const fragment = document.createDocumentFragment();
    datos.forEach(itemData => {
      const btn = crearElementoSiguienteCapitulo(itemData);
      if (btn) fragment.appendChild(btn);
    });
    ultimosCapsContainer.appendChild(fragment);
  };

  const cacheKey = `ultimosCapsVistosCache_` + userID;

  // 1. Render instantáneo desde la caché mientras llegan los datos frescos
  try {
    const cachedDataString = localStorage.getItem(cacheKey);
    if (cachedDataString) {
      const cachedData = JSON.parse(cachedDataString);
      if (Array.isArray(cachedData)) {
        renderizarBotones(cachedData);
        inicializarContinuarViendo();
      }
    }
  } catch (e) {
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(`estadoHistorialCache_` + userID);
  }

  // 2. Datos frescos: la lógica vive en continuar-viendo.js, compartida
  // con el sidebar de anime/ver.
  try {
    const { datos } = await construirContinuarViendo();
    if (!datos.length && (!userID || userID === "null")) {
      sectionsidebar.classList.add('cv-oculto');
      ultimosCapsContainer.innerHTML = '<p>Inicia sesión para ver tu historial.</p>';
    } else {
      renderizarBotones(datos);
    }
    inicializarContinuarViendo();
  } catch (error) {
    console.error('❌ [cargarUltimosCapsVistos] Error crítico:', error);
    ultimosCapsContainer.innerHTML = '<p>Error al sincronizar tu historial de continuar viendo.</p>';
  }
}

// ----------------------------------------------------
// UTILS DE FLIP OPTIMIZADO
// ----------------------------------------------------
// Las tarjetas ya no usan animación de entrada ni FLIP: el render es
// inmediato para que el usuario vea el contenido lo antes posible.
function renderFlipOptimizado(container, renderCallback) {
  renderCallback();
}

// ----------------------------------------------------
// Modificación: Agregamos div.dataset.id
// ----------------------------------------------------

function leerCache(key) {
    try {
      const raw = localStorage.getItem(key);
      const data = JSON.parse(raw);
      if (Array.isArray(data)) return data;
      localStorage.removeItem(key);
    } catch (e) {
      console.error(`Error leyendo cache (${key}):`, e);
      localStorage.removeItem(key);
    }
    return null;
}

function verificarYLimpiarCacheBackground(cacheKey, datos, campoPortada = 'portada', onLimpiar = null, recargarPagina = false) {
  if (!datos || !Array.isArray(datos)) {
    return false;
  }

  const itemsConBackground = datos.filter(item =>
    item[campoPortada] === 'img/background.webp' ||
    item[campoPortada] === 'background.webp' ||
    item.estado === 'No disponible' ||
    item.estado === 'no disponible'
  );

  if (itemsConBackground.length > 0) {
    if (onLimpiar) {
      onLimpiar(itemsConBackground);
    } else {
      localStorage.removeItem(cacheKey);
    }

    if (recargarPagina) {
      location.reload();
    }
    
    return true;
  }
  return false;
}

function guardarCache(key, data) {
  try {
    if (!Array.isArray(data) || data.length === 0) {
      localStorage.removeItem(key);
      return;
    }

    localStorage.setItem(key, JSON.stringify(data));
  } catch (e) {
    console.error(`Error guardando cache (${key}):`, e);
    localStorage.removeItem(key);
  }
}

async function obtenerHistorialParaIA() {
  const claves = Object.keys(localStorage);
  const clavesAnime = claves.filter(clave => clave.startsWith('anime_'));
  const animesRecientes = [];

  for (const clave of clavesAnime) {
    try {
      const datos = JSON.parse(localStorage.getItem(clave));
      if (datos && datos._cachedAt && datos.titulo) {
        animesRecientes.push(datos.titulo);
      }
    } catch (e) {
      console.error('Error al procesar datos del localStorage:', e);
    }
  }

  return animesRecientes.slice(0, 5);
}

function tituloToKebabCase(titulo) {
  return titulo
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

function generarSlideHTML(a, i, usarBannerDinamico = false) {
  const isPE = a.type === 'Por estrenar';
  const syn = (a.synopsis || '').replace(/<[^>]*>/g, '').trim();
  const statusBadge = a.type ? (a.type === 'TV Anime' ? `<span class="hero-badge hero-badge--ongoing">TV Anime</span>` : a.type === 'Personalizado' ? `<span class="hero-badge hero-badge--personalizado">Personalizado</span>` : `<span class="hero-badge hero-badge--status">${a.type}</span>`) : '';

  const slideBadgesHtml = statusBadge ? `<div class="hero-slide__badges">${statusBadge}</div>` : '';

  const tituloCrudo = a.title || 'Sin título';
  const partesTitulo = tituloCrudo.trim().split(/\s+/);
  const ultimaPalabra = partesTitulo.pop() || '';
  const tituloHtml = partesTitulo.length
    ? `${partesTitulo.join(' ')} <span class="hero-slide__title-word">${ultimaPalabra}</span>`
    : `<span class="hero-slide__title-word">${ultimaPalabra}</span>`;
  
  const customBadgesList = a.badges || a.bages || [];
  const scoreNum = parseFloat(a.score);
  const ratingBadgeHtml = !Number.isNaN(scoreNum) && scoreNum > 0
    ? `<span class="hero-badge hero-badge--custom hero-rating"><svg class="hero-rating__star" viewBox="0 0 576 512" aria-hidden="true"><path d="M316.9 18C311.6 7 300.4 0 288.1 0s-23.4 7-28.8 18L195 150.3 51.4 171.5c-12 1.8-22 10.2-25.7 21.7s-.7 24.2 7.9 32.7L137.8 329 113.2 474.7c-2 12 3 24.2 12.9 31.3s23 8 33.8 2.3l128.3-68.5 128.3 68.5c10.8 5.7 23.9 4.9 33.8-2.3s14.9-19.3 12.9-31.3L438.5 329 542.7 225.9c8.6-8.5 11.7-21.2 7.9-32.7s-13.7-19.9-25.7-21.7L381.2 150.3 316.9 18z"/></svg>${Math.round(scoreNum * 10) / 10}</span>`
    : '';
  const customBadgesHtml = (ratingBadgeHtml || customBadgesList.length)
    ? `<div class="hero-slide__extra-badges">${ratingBadgeHtml}${customBadgesList.map(b => `<span class="hero-badge hero-badge--custom">${b}</span>`).join('')}</div>`
    : '';

  const bannerUrl = usarBannerDinamico 
    ? `https://cdn.jkdesa.com/assets/images/animes/image/${tituloToKebabCase(a.title)}.jpg`
    : (a.banner || '');

  return `
    <article class="hero-slide ${i === 0 ? 'active' : ''}" data-id="${a.id}" data-banner="${bannerUrl}">
      <div class="hero-slide__content">
        ${slideBadgesHtml}
        <h2 class="hero-slide__title">${tituloHtml}</h2>
        ${syn ? `<p class="hero-slide__synopsis">${syn}</p>` : ''}
        ${customBadgesHtml}
        <div class="hero-slide__actions ${isPE ? 'left-align' : ''}">
          <a href="/?ver=${a.id}&episode=1" class="hero-btn hero-btn--primary ${isPE ? 'hidden' : ''}">
            <span class="hero-btn__icon" aria-hidden="true"><svg viewBox="-3 0 28 28" version="1.1" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:sketch="http://www.bohemiancoding.com/sketch/ns" fill="#000000"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"><!-- Uploaded to: SVG Repo, www.svgrepo.com, Generator: SVG Repo Mixer Tools --> <title>play</title> <desc>Created with Sketch Beta.</desc> <defs> </defs> <g id="Page-1" stroke="none" stroke-width="1" fill="none" fill-rule="evenodd" sketch:type="MSPage"> <g id="Icon-Set-Filled" sketch:type="MSLayerGroup" transform="translate(-419.000000, -571.000000)" fill="#000000"> <path d="M440.415,583.554 L421.418,571.311 C420.291,570.704 419,570.767 419,572.946 L419,597.054 C419,599.046 420.385,599.36 421.418,598.689 L440.415,586.446 C441.197,585.647 441.197,584.353 440.415,583.554" id="play" sketch:type="MSShapeGroup"> </path> </g> </g> </g></svg></span> Ver Ahora
          </a>
          <a href="/?anime=${a.id}" class="hero-btn hero-btn--secondary">
            <span class="hero-btn__label">Más información</span>
            <span class="hero-btn__icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg"><g id="SVGRepo_bgCarrier" stroke-width="0"></g><g id="SVGRepo_tracerCarrier" stroke-linecap="round" stroke-linejoin="round"></g><g id="SVGRepo_iconCarrier"> <path d="M6 12H18M18 12L13 7M18 12L13 17" stroke="Currentcolor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"></path> </g></svg></span>
          </a>
        </div>
      </div>
    </article>`;
}

const SLIDES_PERSONALIZADOS_CACHE_KEY = 'slidesPersonalizadosCache';
const SLIDES_PERSONALIZADOS_TTL = 60 * 60 * 1000; // 1 hora

// Ping ligero al backend de IA para "despertar" el servicio (cold start en Render)
// sin consumir una llamada real a la API.
function wakeUpIAApi() {
  fetch('https://backend-ia-anime.onrender.com/', { method: 'GET', mode: 'no-cors', keepalive: true })
    .catch(() => {});
}

async function generarSlidesPersonalizados() {
  try {
    const cached = JSON.parse(localStorage.getItem(SLIDES_PERSONALIZADOS_CACHE_KEY));
    if (cached && cached.timestamp && (Date.now() - cached.timestamp) < SLIDES_PERSONALIZADOS_TTL && Array.isArray(cached.slides)) {
      return cached.slides;
    }
  } catch (e) {
    localStorage.removeItem(SLIDES_PERSONALIZADOS_CACHE_KEY);
  }

  const historial = await obtenerHistorialParaIA();
  
  if (historial.length === 0) return [];

  try {
    const prompt = buildFavoritesAnimePrompt(historial, [], 'Recomienda 2 animes similares según tu historial');
    const respuesta = await fetchIAResponse(prompt);
    const nombres = parseAnimeNamesFromResponse(respuesta).slice(0, 2);

    if (!nombres.length) return [];

    const resultados = await Promise.all(
      nombres.map(nombre => resolveAnimeByName(nombre))
    );

    const slidesPersonalizados = [];
    for (const anime of resultados) {
      if (!anime) continue;

      const syn = (anime.synopsis || '').replace(/<[^>]*>/g, '').trim();

      slidesPersonalizados.push({
        id: anime.id,
        title: anime.title,
        synopsis: syn,
        type: 'Personalizado',
        badges: ['Recomendado para ti', 'Según tu historial']
      });
    }

    if (slidesPersonalizados.length) {
      localStorage.setItem(SLIDES_PERSONALIZADOS_CACHE_KEY, JSON.stringify({
        timestamp: Date.now(),
        slides: slidesPersonalizados
      }));
    }

    return slidesPersonalizados;
  } catch (error) {
    console.error('[Hero Slider] Error al generar slides personalizados:', error);
    return [];
  }
}

// Las imágenes banner se aplican bajo demanda: los textos del slide se
// muestran de inmediato y cada fondo solo se descarga cuando el slide
// está a punto de activarse (evita saturar la conexión con todos los
// banners a la vez).
let heroBgFrente = 0;
let heroBgPendiente = '';
function aplicarFondoSlide(slide) {
  const url = slide?.dataset.banner || '';
  const capas = slide?.closest('.hero-slider')?.querySelectorAll('.hero-slider__bg');
  if (!capas || !capas.length) return;
  heroBgPendiente = url;
  const conCapas = () => {
    // Si se navegó a otro slide mientras cargaba, gana el último.
    if (url !== heroBgPendiente) return;
    if (capas.length === 1) {
      const capa = capas[0];
      capa.classList.add('visible');
      if (capa.dataset.url !== url) {
        capa.dataset.url = url;
        capa.style.backgroundImage = url ? `url('${url}')` : 'none';
      }
      return;
    }
    const actual = capas[heroBgFrente];
    if (actual.dataset.url === url) return;
    const entrante = capas[1 - heroBgFrente];
    entrante.dataset.url = url;
    entrante.style.backgroundImage = url ? `url('${url}')` : 'none';
    actual.classList.remove('visible');
    entrante.classList.add('visible');
    heroBgFrente = 1 - heroBgFrente;
  };
  // Esperar a que la imagen esté lista para que el fundido no se vea vacío.
  if (!url) return conCapas();
  const img = new Image();
  img.onload = img.onerror = conCapas;
  img.src = url;
}

function precargarBanner(slide) {
  const url = slide?.dataset.banner;
  if (url) new Image().src = url;
}

async function cargarHeroSlider() {
  const container = document.getElementById('hero-slider');
  if (!container) return;

  // Despierta el backend de IA mientras cargan los banners,
  // para que esté listo si hay que generar slides personalizados.
  wakeUpIAApi();

  try {
    const res = await fetch('/banners-slides.json');
    const animes = res.ok ? await res.json() : null;
    if (!animes || !animes.length) throw new Error("JSON vacío o no encontrado");

    // Mezcla aleatoria (Algoritmo Fisher-Yates)
    for (let i = animes.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [animes[i], animes[j]] = [animes[j], animes[i]];
    }

    // 1. Generación de slides en lote
    const slidesHTML = animes.map((a, i) => generarSlideHTML(a, i)).join('');

    // 2. Inyección única en el DOM
    container.classList.remove('hidden');
    container.innerHTML = `
      <div class="hero-slider__bg"></div>
      <div class="hero-slider__bg"></div>
      <div class="hero-slider__track">${slidesHTML}</div>
    `;

    const sliderControls = heroSliderControls = initHeroSliderControls(container, animes.length);
    actualizarAutoPlayHero();

    // El slide activo muestra sus textos al instante; solo se descarga su
    // imagen y se precarga la del siguiente en segundo plano.
    const slidesIniciales = Array.from(container.querySelectorAll('.hero-slide'));
    const indiceActivo = slidesIniciales.findIndex(s => s.classList.contains('active'));
    aplicarFondoSlide(slidesIniciales[indiceActivo === -1 ? 0 : indiceActivo]);
    // Precarga todos los banners en segundo plano para que ninguno
    // se demore al llegar su turno.
    const precargarResto = () => slidesIniciales.forEach(precargarBanner);
    if ('requestIdleCallback' in window) {
      requestIdleCallback(precargarResto);
    } else {
      setTimeout(precargarResto, 300);
    }

    // 3. Cargar slides personalizados en segundo plano
    generarSlidesPersonalizados().then(slidesPersonalizados => {
      if (!slidesPersonalizados.length) return;

      const track = container.querySelector('.hero-slider__track');
      if (!track) return;

      // Los recomendados se añaden inactivos. Si se crean con índice 0, cada
      // uno recibe la clase `active` y quedan varias capas animándose a la vez.
      const slidesPersonalizadosHTML = slidesPersonalizados
        .map(a => generarSlideHTML(a, -1, true))
        .join('');

      // Insertar después del slide activo actual
      const activeSlide = track.querySelector('.hero-slide.active');
      if (activeSlide) {
        activeSlide.insertAdjacentHTML('afterend', slidesPersonalizadosHTML);
      } else {
        track.insertAdjacentHTML('afterbegin', slidesPersonalizadosHTML);
      }

      if (sliderControls && sliderControls.updateLength) {
        sliderControls.updateLength();
      }
    }).catch(error => {
      console.error('[Hero Slider] Error al cargar slides personalizados:', error);
    });
  } catch (error) {
    console.error("[Hero Slider] Error detectado:", error);
    container.innerHTML = '<p class="span-carga">Error al cargar banners. Revisa la consola (F12).</p>';
  }
}

function initHeroSliderControls(container, len) {
  const track = container.querySelector('.hero-slider__track');
  if (!track) return;

  let curr = 0, autoId, startX = 0;

  const getSlides = () => Array.from(track.querySelectorAll('.hero-slide'));
  const getCurrentIndex = (slides) => {
    const activeIndex = slides.findIndex(slide => slide.classList.contains('active'));
    return activeIndex === -1 ? Math.min(curr, Math.max(slides.length - 1, 0)) : activeIndex;
  };

  const leavingTimers = new WeakMap();
  const markAsLeaving = (slide) => {
    const timer = leavingTimers.get(slide);
    if (timer) clearTimeout(timer);
    slide.classList.remove('leaving');
    slide.classList.add('leaving');
    leavingTimers.set(slide, setTimeout(() => slide.classList.remove('leaving'), 500));
  };

  // Indicadores de posición (dots) debajo del carrusel, con contador x/N.
  const dotsEl = document.createElement('div');
  dotsEl.className = 'hero-slider__dots';
  dotsEl.innerHTML = '<span class="hero-slider__count"></span><span class="hero-slider__dots-row"></span>';
  const countEl = dotsEl.querySelector('.hero-slider__count');
  const dotsRow = dotsEl.querySelector('.hero-slider__dots-row');
  container.appendChild(dotsEl);
  const renderDots = () => {
    const slides = getSlides();
    const activo = getCurrentIndex(slides);
    countEl.innerHTML = `<b>${activo + 1}</b><i>/${slides.length}</i>`;
    if (dotsRow.children.length !== slides.length) {
      dotsRow.innerHTML = slides.map((_, i) =>
        `<button type="button" class="hero-slider__dot${i === activo ? ' active' : ''}" data-i="${i}" aria-label="Ir a la diapositiva ${i + 1}"></button>`
      ).join('');
      return;
    }
    [...dotsRow.children].forEach((dot, i) =>
      dot.classList.toggle('active', i === activo)
    );
  };

  const goTo = (i) => {
    const slides = getSlides();
    if (slides.length < 2) return;

    const actual = getCurrentIndex(slides);
    const next = ((i % slides.length) + slides.length) % slides.length;
    if (actual === next) return;

    markAsLeaving(slides[actual]);
    slides[actual].classList.remove('active');
    slides[next].classList.add('active');
    curr = next;

    // Descargar el fondo del slide entrante y adelantar el del siguiente
    // para que el autoplay no muestre fondos vacíos.
    aplicarFondoSlide(slides[next]);
    precargarBanner(slides[(next + 1) % slides.length]);
    renderDots();
  };

  // El autoplay se puede suspender desde fuera (sección oculta, pestaña en
  // segundo plano) con setAutoPlay; play() respeta el flag para que un
  // mouseleave o un swipe no lo reactiven mientras está pausado.
  let autoPlayActivo = true;
  const play = () => {
    if (!autoPlayActivo) return;
    autoId = autoId || setInterval(() => goTo(curr + 1), 5500);
  };
  const stop = () => autoId = clearInterval(autoId);
  const reset = () => { stop(); play(); };
  const setAutoPlay = (activo) => {
    autoPlayActivo = activo;
    activo ? play() : stop();
  };

  // Delegación de eventos centralizada
  container.addEventListener('click', (e) => {
    const dot = e.target.closest('.hero-slider__dot');
    if (dot) {
      goTo(+dot.dataset.i);
      reset();
    }
  });

  // Control de hover y touch
  container.addEventListener('mouseenter', stop);
  container.addEventListener('mouseleave', play);

  track.addEventListener('touchstart', e => {
    startX = e.touches[0].clientX;
    stop();
  }, { passive: true });

  track.addEventListener('touchend', e => {
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 50) goTo(curr + (dx < 0 ? 1 : -1));
    reset();
  }, { passive: true });

  play();
  renderDots();

  return {
    updateLength: () => {
      const slides = getSlides();
      curr = getCurrentIndex(slides);
      renderDots();
    },
    goTo: (i) => goTo(i),
    setAutoPlay
  };
}

async function cargarUltimosCapitulos() {
    const container = document.getElementById('ultimos-episodios');
    const cacheKey = 'ultimosEpisodiosGeneralesCache';
    const docId = 'ultimosCapitulos'; 
  
    // ----------------------------------------------------
    // Modificación: Integrado renderFlipOptimizado
    // ----------------------------------------------------
    const render = (datos) => {
      document.querySelectorAll('.init-loading-servidores').forEach(el => el.style.display = 'none');
      
      renderFlipOptimizado(container, () => {
        container.innerHTML = '';

        if (!datos?.length) {
          container.innerHTML = '<p>No se encontraron últimos episodios.</p>';
          return;
        }

        const fragment = document.createDocumentFragment();
        const cards = [];
        datos.forEach(anime => {
          const card = crearAnimeCard({
            id: anime.id,
            portada: anime.image || anime.cover || anime['cover-lasted'] || '',
            titulo: anime.title || 'Sin título',
            episodio: anime.chapter?.toString() || anime.episode?.toString() || ''
          });
          if (card) {
            fragment.appendChild(card);
            cards.push(card);
          }
        });
        container.appendChild(fragment);

        observerAnimeCards(cards);
      });
    };
  
    let cached = leerCache(cacheKey);
    if (cached) {
      if (verificarYLimpiarCacheBackground(cacheKey, cached, 'cover', null, true)) {
        cached = null;
      } else {
        render(cached);
      }
    }
  
    const normalizar = obj => {
        if (obj === null || typeof obj !== 'object') return obj;
        if (Array.isArray(obj)) return obj.map(normalizar);
        
        return Object.keys(obj).sort().reduce((res, key) => ({
          ...res,
          [key]: normalizar(obj[key])
        }), {});
      };
    
    // undefined = todavía no se leyó; null = el documento no existe.
    let datosFirestorePrevios = undefined;
    try {
      const docRef = doc(db, 'ultimos-capitulos', docId);
      const docSnap = await getDoc(docRef);
      datosFirestorePrevios = docSnap.exists() ? docSnap.data() : null;
      if (datosFirestorePrevios) {
        const firestoreData = datosFirestorePrevios.items || [];
  
        if (JSON.stringify(normalizar(cached)) !== JSON.stringify(normalizar(firestoreData))) {
          render(firestoreData);
          guardarCache(cacheKey, firestoreData);
          cached = firestoreData;
        }
      }
    } catch (err) {
      console.error('Error al obtener datos de Firestore:', err);
    }
  
    try {
      const res = await fetch('https://backend-animeflv-lite.onrender.com/api/latest');
      const apiData = await res.json();
  
      if (!Array.isArray(apiData)) {
        throw new Error('Formato de respuesta inválido');
      }
  
      // La escritura en Firestore la hace el backend cada 5 minutos.
      // Aquí solo se renderiza lo que devuelve la API como respaldo.
      const datosCambiaron = JSON.stringify(normalizar(apiData)) !== JSON.stringify(normalizar(cached));
      
      if (datosCambiaron && apiData.length > 0) {
        render(apiData);
        guardarCache(cacheKey, apiData);
        cached = apiData;
      }
    } catch (err) {
      console.error('Error al obtener datos de la API:', err);
    }
}

export async function cargarhistorial() {

  const historialContainer = document.getElementById('historial');
  const historialheader = document.getElementById('header-section-historial');
  const sectionHistorial = document.getElementById('section-historial');

  if (!historialContainer) return;

  const claves = Object.keys(localStorage);
  const animesRecientes = [];
  const clavesAnime = claves.filter(clave => clave.startsWith('anime_'));

  for (const clave of clavesAnime) {

    try {

      const datos = JSON.parse(localStorage.getItem(clave));

      if (datos && datos._cachedAt) {

        // Si el anime no tiene portada, eliminarlo del localStorage
        if (!datos.portada || datos.portada.trim() === '') {
          localStorage.removeItem(clave);
          continue;
        }

        animesRecientes.push({
          id: clave.replace('anime_', ''),
          titulo: datos.titulo || 'Sin título',
          estado: datos.estado || 'Sin estado',
          type: datos.category || '',
          score: datos.score || '',
          portada: datos.portada,
          _cachedAt: datos._cachedAt
        });
      }

    } catch (e) {

      console.error('Error al procesar datos del localStorage:', e);

      // Si el dato está corrupto, también se puede eliminar
      localStorage.removeItem(clave);
    }
  }

  animesRecientes.sort((a, b) => b._cachedAt - a._cachedAt);

  const animesAMostrar = animesRecientes.slice(0, 11);

  // Solo renderiza si hay MÁS de 3 elementos (> 3)
  if (animesAMostrar.length > 4) {

    if (historialheader) historialheader.classList.remove('hidden');
    historialContainer.classList.remove('hidden');

    renderFlipOptimizado(historialContainer, () => {

      historialContainer.innerHTML = '';

      const fragment = document.createDocumentFragment();
      const cards = [];

      animesAMostrar.forEach(anime => {

        const card = crearAnimeCard(anime);

        if (card) {
          fragment.appendChild(card);
          cards.push(card);
        }

      });

      historialContainer.appendChild(fragment);
    });

    if (sectionHistorial) sectionHistorial.classList.remove('hidden');
    observerAnimeCards(historialContainer.querySelectorAll('.anime-card:not(.show)'));

  } else {

    // Oculta las secciones si hay 3 o menos elementos
    if (historialheader) historialheader.classList.add('hidden');
    historialContainer.classList.add('hidden');
    if (sectionHistorial) sectionHistorial.classList.add('hidden');

  }

  actualizarLayout();
}

function guardarCache2(key, data) {
  try {
    if (!data || !data.length) {
      localStorage.removeItem(key);
      return;
    }
    const dataToCache = data.slice(0, 10);
    localStorage.setItem(key, JSON.stringify(dataToCache));
  } catch (e) {
    console.error('Error al guardar en caché:', e);
  }
}

function agregarAnimesAlContenedor(animes, contenedor) {
  // ----------------------------------------------------
  // Modificación: Integrado renderFlipOptimizado aquí también
  // ----------------------------------------------------
  renderFlipOptimizado(contenedor, () => {
    const fragment = document.createDocumentFragment();
    const cards = [];
    animes.forEach(anime => {
        const card = crearTarjetaDeLista(anime);
        if (card) {
          fragment.appendChild(card);
          cards.push(card);
        }
    });
    contenedor.appendChild(fragment);
    observerAnimeCards(cards);
  });
}

function manejarBotonVerMas(container, DocRef, hayMas, limite, offset, numAnimes, idsCargados = null, orden = 'recientes') {
  const btnAnterior = container.querySelector('.ver-mas-btn');
  if (btnAnterior) {
    container.removeChild(btnAnterior);
  }

  if (hayMas) {
    const verMasBtn = document.createElement('button');
    verMasBtn.className = 'ver-mas-btn';
    verMasBtn.textContent = 'Ver más';
    verMasBtn.onclick = () => cargarDatos(
      container,
      DocRef,
      // Los IDs ya están en memoria: mostrar todos los restantes en un solo clic.
      idsCargados ? idsCargados.length : limite,
      offset + numAnimes,
      idsCargados,
      orden
    );
    container.appendChild(verMasBtn);
  }
}

const ORDENES_LISTA_VALIDOS = new Set(['recientes', 'nombre-az', 'nombre-za']);

// Invalida los ids cacheados de una lista (viendo/visto/pendiente/
// favoritos) para que la próxima cargarDatos haga UN getDoc fresco.
// La caché localStorage de tarjetas se conserva: pinta al instante y
// se corrige sola si los ids cambiaron.
export function invalidarIdsLista(containerId) {
  idsDeListasCargados.delete(containerId);
}

export async function cargarDatos(container, DocRef, limite = 10, offset = 0, idsCargados = null, orden = 'recientes') {
  if (!userID || userID === "null") {
    container.innerHTML = '<p class="span-carga">Inicia sesión para ver tu lista</p>';
    const h2 = document.querySelector('#' + container.id + 'h2');
    h2.dataset.text = 0;
    return;
  }
  
  // Prevenir cargas simultáneas del mismo contenedor
  const cargaKey = `${container.id}_${offset}`;
  if (cargando.has(cargaKey)) {
    return;
  }
  cargando.add(cargaKey);
  
  const btnAnterior = container.querySelector('.ver-mas-btn');
  if (btnAnterior) {
    btnAnterior.textContent = "cargando...";
    btnAnterior.disabled = true;
  }
  
  const h2 = document.querySelector('#' + container.id + 'h2');

  const cacheKey = `${container.id}Cache_${userID}`;
  const cachedData = leerCache(cacheKey);

  if (cachedData && offset === 0) {
    if (verificarYLimpiarCacheBackground(cacheKey, cachedData, 'portada', null, true)) {
    } else {
      // Reemplazamos el indicador inicial de carga; no lo dejamos mezclado
      // con las tarjetas de la caché.
      container.innerHTML = '';
      const fragment = document.createDocumentFragment();
      const cards = [];
      cachedData.forEach(anime => {
        const card = crearTarjetaDeLista(anime);
        if (card) {
          fragment.appendChild(card);
          cards.push(card);
        }
      });
      container.appendChild(fragment);
      observerAnimeCards(cards);
    }
  }

  try {
      let titulos = idsCargados || idsDeListasCargados.get(container.id);
      if (!titulos) {
        const Doc = await conTiempoMaximo(
          getDoc(DocRef),
          TIEMPO_MAXIMO_LECTURA_LISTA_MS,
          'La lista tardó demasiado en responder.'
        );
        titulos = Doc.exists()
          ? [...(Doc.data().animes || [])].filter(titulo => titulo != null).reverse()
          : [];
        idsDeListasCargados.set(container.id, titulos);
      }

      // El orden de la lista en Firestore es el de agregado (más reciente primero
      // tras el reverse). Los órdenes alternativos solo reordenan ese mismo array
      // en memoria: no generan lecturas adicionales.
      if (ORDENES_LISTA_VALIDOS.has(orden) && orden !== 'recientes') {
        const factor = orden === 'nombre-za' ? -1 : 1;
        titulos = [...titulos].sort((a, b) =>
          factor * generarTituloDesdeId(a).localeCompare(generarTituloDesdeId(b), 'es', { sensitivity: 'base', numeric: true })
        );
      }
      h2.dataset.text = titulos.length;
      h2.classList.add('cargado');

      if (titulos.length === 0) {
          container.innerHTML = '<p class="span-carga">No tienes animes en ' + container.id + '</p>';
          localStorage.removeItem(cacheKey);
          return;
      }

      // La lista se valida con una sola lectura, pero si sus primeras tarjetas
      // no cambiaron conservamos el DOM y la caché: no se vuelve a renderizar.
      if (offset === 0 && cachedData) {
        const idsActuales = titulos.slice(0, limite).toString();
        const idsEnCache = cachedData.map(anime => anime.id).slice(0, limite).toString();
        if (idsActuales === idsEnCache) {
          manejarBotonVerMas(
            container,
            DocRef,
            limite < titulos.length,
            limite,
            0,
            cachedData.length,
            titulos,
            orden
          );
          return;
        }
      }

      const animes = titulos
        .slice(offset, offset + limite)
        .map(crearResumenAnimeDesdeId);
      
// Actualizar caché si es primera página
      if (offset === 0) {
        const animesOrdenados = animes;
        guardarCache2(cacheKey, animesOrdenados);
        
        // 1. Creamos la función que reemplaza el contenido del contenedor
        const renderizarContenido = () => {
          container.innerHTML = '';
          const fragment = document.createDocumentFragment();
          const cards = [];
          animesOrdenados.forEach(anime => {
              const card = crearTarjetaDeLista(anime);
              if (card) {
                fragment.appendChild(card);
                cards.push(card);
              }
          });
          container.appendChild(fragment);
          observerAnimeCards(cards);
        };

        // 2. Verificamos si las animaciones están apagadas
        if (document.body.classList.contains('animaciones-off')) {
          renderizarContenido(); // Renderizado normal, sin animación (instantáneo)
        } else {
          // Renderizado con animación FLIP
          renderFlipOptimizado(container, renderizarContenido);
        }

        manejarBotonVerMas(container, DocRef, offset + limite < titulos.length, limite, offset, animesOrdenados.length, titulos, orden); 
        return;
      }
      
      agregarAnimesAlContenedor(animes, container);
      manejarBotonVerMas(container, DocRef, offset + limite < titulos.length, limite, offset, animes.length, titulos, orden);

  } catch (error) {
      console.error('Error al cargar favoritos:', error);
      // Si hay cache, no mostrar error offline
      if (!cachedData || cachedData.length === 0) {
      container.innerHTML = '<p class="span-carga">Error al cargar, no hay conexión</p>';
      }
  } finally {
    cargando.delete(cargaKey);
  }
}

function cargarFetch(direccion) {
  
  const main = document.getElementById(direccion);
  if (!main) return;

  const direccionMinus = direccion.toLowerCase();

  const cssHref = `/styles/style_${direccionMinus}.css`;

  // 1. Cargar el CSS primero y evitar duplicados en el <head>
  if (!document.querySelector(`link[href="${cssHref}"]`)) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = cssHref;
    document.head.appendChild(css);
  }

  // 2. Realizar el fetch del HTML usando directamente la dirección
  fetch(direccionMinus + '.html')
    .then(res => res.text())
    .then(html => {
      const temp = document.createElement('div');
      temp.innerHTML = html;

      const nuevoMain = temp.querySelector('main');
      if (nuevoMain) {
        main.innerHTML = nuevoMain.innerHTML;
      }

      // 3. Cargar el script correspondiente evitando duplicados
      const scriptId = `script-${direccionMinus}`;
      if (!document.getElementById(scriptId)) {
        const script = document.createElement('script');
        script.id = scriptId;
        script.src = `/scripts/${direccionMinus}.js`;
        script.type = 'module';
        document.body.appendChild(script);
      }
    })
    .catch(err => console.error('Error al cargar el recurso:', err));
}

// Preview de Populares en Inicio: pide directamente a la API de MAL un
// ranking al azar (tipo y página) y muestra una selección barajada.
// No usa caché: la API siempre está disponible. Si falla, la sección
// queda oculta.
const POPULARES_PREVIEW_CANTIDAD = 7;
const POPULARES_PREVIEW_MAX_PAGINA = 10;
let popularesPreviewCargando = false;

function barajarArray(arr) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function deduplicarAnimes(animes) {
  const vistos = new Set();
  return animes.filter(anime => {
    const id = anime?.id || anime?.title;
    if (!id || vistos.has(id)) return false;
    vistos.add(id);
    return true;
  });
}

export async function cargarPopularesPreview() {
  const section = document.getElementById('section-populares-preview');
  const container = document.getElementById('populares-preview');
  if (!section || !container || popularesPreviewCargando) return;

  popularesPreviewCargando = true;
  try {
    // Un ranking y una página al azar por visita: el subtítulo muestra cuál salió.
    const rankingType = MAL_RANKING_TYPES[Math.floor(Math.random() * MAL_RANKING_TYPES.length)];
    const pagina = 1 + Math.floor(Math.random() * POPULARES_PREVIEW_MAX_PAGINA);
    const malData = await fetchMALRanking({
      ranking_type: rankingType,
      limit: 20,
      offset: (pagina - 1) * 20
    });

    const seleccion = deduplicarAnimes(barajarArray(malData.animes || []))
      .slice(0, POPULARES_PREVIEW_CANTIDAD);
    if (!seleccion.length) {
      section.classList.add('hidden');
      container.innerHTML = '';
      return;
    }

    const subtitulo = document.getElementById('populares-preview-filtro');
    if (subtitulo) {
      subtitulo.textContent = `Selección de ${MAL_RANKING_LABELS[rankingType] || rankingType}`;
    }

    container.innerHTML = '';
    const cards = [];
    seleccion.forEach(anime => {
      const card = crearAnimeCard(anime);
      if (card) {
        container.appendChild(card);
        cards.push(card);
      }
    });
    observerAnimeCards(cards);

    // Mismo patrón que "Continuar Viendo": botones que desplazan la fila.
    const prev = section.querySelector('.scroll-btn-prev');
    const next = section.querySelector('.scroll-btn-next');
    const mostrarBotones = container.childElementCount > 0;
    if (prev) prev.hidden = !mostrarBotones;
    if (next) next.hidden = !mostrarBotones;
    if (prev) prev.onclick = () => scrollFilaUnaTarjeta(container, 'prev');
    if (next) next.onclick = () => scrollFilaUnaTarjeta(container, 'next');

    // El título y la tarjeta final navegan a la sección Populares completa.
    const irAPopulares = () => {
      history.pushState(null, '', '?Populares');
      mostrarSeccionDesdesearch();
      centrarElementoEnVista('Populares');
    };
    const verTodo = document.createElement('button');
    verTodo.type = 'button';
    verTodo.className = 'ver-todo-card';
    verTodo.innerHTML = `
      <span class="ver-todo-card-label">Ver todo</span>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
        <path d="M5 12h14M13 6l6 6-6 6"/>
      </svg>`;
    verTodo.onclick = irAPopulares;
    container.appendChild(verTodo);

    section.classList.remove('hidden');
    popularesPreviewCargado = true;
  } catch (error) {
    console.warn('[Populares] No se pudo cargar la selección aleatoria:', error);
    section.classList.add('hidden');
    container.innerHTML = '';
  } finally {
    popularesPreviewCargando = false;
  }
}

function centrarElementoEnVista(seccionId, smooth = true) {
  const contenedor = document.getElementById("indexpagination");
  const elemento = contenedor?.querySelector(`[data-target="${seccionId}"]`);
  if (!contenedor || !elemento) return;

  const { left: contLeft, width: contWidth } = contenedor.getBoundingClientRect();
  const { left: elLeft, width: elWidth } = elemento.getBoundingClientRect();
  const distanciaCentro = (elLeft - contLeft) - (contWidth / 2 - elWidth / 2);

  contenedor.scrollTo({
    left: contenedor.scrollLeft + distanciaCentro,
    behavior: smooth ? 'smooth' : 'auto'
  })
}
let ultimoBotonActivoNav = null;
let headerNavIndicadorListo = false;

function actualizarIndicadorHeaderNav() {
  const nav = document.querySelector('.header-nav');
  const indicator = nav?.querySelector('.header-nav-indicator');
  if (!nav || !indicator) return;

  const enlaceActivo = nav.querySelector('.header-nav-link.active');
  if (!enlaceActivo || !nav.getClientRects().length || getComputedStyle(nav).display === 'none') {
    indicator.style.opacity = '0';
    return;
  }

  const navRect = nav.getBoundingClientRect();
  const linkRect = enlaceActivo.getBoundingClientRect();
  if (!linkRect.width) {
    indicator.style.opacity = '0';
    return;
  }

  const rango = document.createRange();
  rango.selectNodeContents(enlaceActivo);
  const textoRect = rango.getBoundingClientRect();
  const centroX = (textoRect.width
    ? textoRect.left + textoRect.width / 2
    : linkRect.left + linkRect.width / 2) - navRect.left;

  if (!headerNavIndicadorListo) indicator.style.transition = 'none';
  indicator.style.transform = `translateX(${centroX}px) translateX(-50%)`;
  indicator.style.opacity = '1';
  if (!headerNavIndicadorListo) {
    void indicator.offsetWidth;
    indicator.style.transition = '';
    headerNavIndicadorListo = true;
  }
}

function actualizarIndicadorNav() {
  const nav = document.getElementById('indexpagination');
  const indicator = nav?.querySelector('.nav-indicator');
  if (!nav || !indicator) return;

  // Mientras se arrastra el dedo el indicador lo controla el gesto táctil.
  if (indicator.classList.contains('arrastrando')) return;

  const botonActivo = nav.querySelector('.menu-item.active-menu-item');
  if (!nav.classList.contains('floating') || !botonActivo || !nav.getClientRects().length) {
    indicator.style.opacity = '0';
    ultimoBotonActivoNav = null;
    return;
  }

  const extraAncho = 5;
  indicator.style.width = `${botonActivo.offsetWidth + extraAncho}px`;
  indicator.style.transform = `translateX(${botonActivo.offsetLeft - extraAncho / 2}px)`;
  indicator.style.opacity = '1';

  if (botonActivo !== ultimoBotonActivoNav) {
    ultimoBotonActivoNav = botonActivo;
    indicator.classList.remove('rebote');
    void indicator.offsetWidth;
    indicator.classList.add('rebote');
  }
}

function cerrarSidebar() {
  document.querySelector(".sidebar")?.classList.remove("active");
  document.body.style.overflow = "";
}

document.addEventListener("DOMContentLoaded", () => {
  const headerNav = document.querySelector('.header-nav');
  if (headerNav) {
    window.addEventListener('resize', actualizarIndicadorHeaderNav);
    document.fonts?.ready.then(actualizarIndicadorHeaderNav);
    actualizarIndicadorHeaderNav();
  }

  const navPagination = document.getElementById("indexpagination");
  if (navPagination) {
    navPagination.addEventListener('scroll', actualizarIndicadorNav, { passive: true });
    window.addEventListener('resize', actualizarIndicadorNav);
    new MutationObserver(actualizarIndicadorNav)
      .observe(navPagination, { attributes: true, attributeFilter: ['class'], subtree: true });
    actualizarIndicadorNav();

    // --- GESTO TÁCTIL EN LA PAGINACIÓN ---
    // Al arrastrar el dedo sobre la barra, el indicador la sigue; al soltar
    // sobre un botón se activa esa sección (equivale a su click).
    let navDrag = null;
    const navBotones = () => navPagination.querySelectorAll('.menu-item');

    navPagination.addEventListener('touchstart', (e) => {
      // Solo la píldora flotante tiene indicador que seguir; en top/bottom
      // la barra hace scroll horizontal nativo.
      if (!navPagination.classList.contains('floating')) return;
      const touch = e.touches[0];
      navDrag = { x: touch.clientX, y: touch.clientY, activo: false };
    }, { passive: true });

    navPagination.addEventListener('touchmove', (e) => {
      if (!navDrag) return;
      const touch = e.touches[0];
      const dx = touch.clientX - navDrag.x;
      const dy = Math.abs(touch.clientY - navDrag.y);

      if (!navDrag.activo) {
        // Intención horizontal: si el dedo baja o apenas se mueve, es scroll/tap normal.
        if (dy > Math.abs(dx) || Math.abs(dx) < 8) return;
        navDrag.activo = true;
      }

      const indicator = navPagination.querySelector('.nav-indicator');
      const botonActivo = navPagination.querySelector('.menu-item.active-menu-item');
      if (!indicator || !botonActivo || getComputedStyle(indicator).display === 'none') return;
      e.preventDefault();

      const ancho = botonActivo.offsetWidth + 5;
      const navRect = navPagination.getBoundingClientRect();
      const x = touch.clientX - navRect.left - navPagination.clientLeft + navPagination.scrollLeft;
      const botones = [...navBotones()];
      if (!botones.length) return;
      const minX = botones[0].offsetLeft - 2.5;
      const ultimo = botones[botones.length - 1];
      const maxX = ultimo.offsetLeft + ultimo.offsetWidth - 2.5 - ancho;
      const tx = Math.min(Math.max(x - ancho / 2, minX), Math.max(minX, maxX));

      indicator.classList.add('arrastrando');
      indicator.style.width = `${ancho}px`;
      indicator.style.transform = `translateX(${tx}px)`;
      indicator.style.opacity = '1';
    }, { passive: false });

    const terminarNavDrag = (e) => {
      if (!navDrag) return;
      const eraArrastre = navDrag.activo;
      navDrag = null;
      if (!eraArrastre) return;

      navPagination.querySelector('.nav-indicator')?.classList.remove('arrastrando');
      const touch = e.changedTouches[0];

      // Si el dedo se soltó fuera de la barra (arriba/abajo), se cancela:
      // no se activa ninguna sección.
      const navRect = navPagination.getBoundingClientRect();
      const tolerancia = 12;
      const dentro = touch.clientY >= navRect.top - tolerancia
        && touch.clientY <= navRect.bottom + tolerancia
        && touch.clientX >= navRect.left - tolerancia
        && touch.clientX <= navRect.right + tolerancia;
      if (!dentro) {
        actualizarIndicadorNav();
        return;
      }

      const boton = [...navBotones()].find(b => {
        const r = b.getBoundingClientRect();
        return touch.clientX >= r.left && touch.clientX <= r.right;
      });
      if (boton) boton.click();
      actualizarIndicadorNav();
    };
    navPagination.addEventListener('touchend', terminarNavDrag, { passive: true });
    navPagination.addEventListener('touchcancel', terminarNavDrag, { passive: true });
  }

  const sidebar = document.querySelector(".sidebar");
  const sections = document.querySelectorAll(".content-section");

  // --- UTILIDADES GLOBALES DRY ---
  const isMobile = () => window.innerWidth <= 600;
  const getCurrentSection = () => decodeURIComponent(window.location.search.split(/[?&]/)[1] || 'Ultimos-Episodios');
  
  // Lista unificada de excepciones (añadido '#indexpagination')
  const excepcionesSelector = [
    '.pagination', '#indexpagination', '.hero-slider', '#recomendaciones-favoritos',
    '#recomendaciones-personalizadas', '#sugerencias-sin-resultados',
    '#anime-grid-ia-busqueda', '#filtro-letras-av1', '#section-ultimos-caps-viendo',
    '#filtro-anos-av1', '#lista-nav', '#populares-preview',
    // Contenedores con scroll horizontal propios en las secciones anime/ver:
    // un swipe sobre ellos no debe abrir el drawer (igual que idsRestringidos
    // de sidebar.js en las páginas originales).
    '#capitulos', '#animes-relacionados', '#noticias_container', '#controles',
    '#dropdown-capitulos', '#drawer-preferencias',
    '#generos', '#anime-grid-sugerencias', '#anime-grid-sugerencias-ver', '#pildora-temporal', '#botones-estados-sp', '#mini-reproductor', '#mini-amigos',
    // Ficha de anime en card: el drawer de estados y el botón cerrar
    // no deben iniciar el swipe del sidebar.
    '#drawer-estados-movil', '#btn-cerrar-anime', '#botones-estado-movil', '#contenedor-barra-progreso',
    // Chat de amigos: deslizar mensajes no debe abrir el drawer.
    '#chat-activo', '#day-buttons'
  ].join(','); 
  
  const isException = (element) => element?.closest(excepcionesSelector) !== null;

  // ===== Cerrar ficha de anime (solo móvil) =====
  // El header nunca se muestra en la ficha (body.pagina-anime lo oculta
  // con translateY(-100%)); este botón flotante la cierra: vuelve a la
  // ruta anterior dentro de la SPA (saltándose la sección ver si se
  // venía de ella) o a Inicio si la ficha fue la entrada.
  const btnCerrarAnime = document.getElementById('btn-cerrar-anime');
  btnCerrarAnime?.addEventListener('click', () => {
    if (!document.body.classList.contains('pagina-anime')) return;
    const previa = window.__rutaPreviaSpa;
    if (rutaEsVer(previa)) {
      // Se llegó a la ficha desde el reproductor: se omite la sección
      // ver y se va a la ruta que la precedía (o a Inicio si el
      // reproductor fue la entrada).
      let destino = window.__rutaAntesDeVerSpa || '/?Ultimos-Episodios';
      // rutaVisibleActual puede guardarse como '#Seccion'; un pushState
      // con solo hash conservaría el ?anime= actual y no navegaría.
      if (destino.startsWith('#')) destino = `/?${destino.slice(1)}`;
      window.__spaNav?.(destino);
      return;
    }
    if (previa) {
      history.back();
    } else {
      window.__spaNav?.('/?Ultimos-Episodios');
    }
  });

  // Reutilizamos la función global en lugar de repetir código
  sections.forEach(section => section.addEventListener("click", cerrarSidebar));

  // --- GESTOS TÁCTILES UNIFICADOS ---
  // Un solo estado por toque: el modo (drawer del sidebar o navegación
  // entre secciones) se decide una vez en touchstart y nunca ambos.
  // El drawer solo se arma si el sidebar es visible de verdad
  // (display !== 'none'): en index móvil está display:none y antes el
  // gesto abría un drawer invisible que bloqueaba el scroll con
  // overflow:hidden y anulaba todos los swipes de sección.
  const seccionesPermitidas = ['Ultimos-Episodios', 'Lista', 'Preferencias', 'Contacto'];
  // En anime/ver/amigos el sidebar es el drawer lateral (como en las
  // páginas originales): el gesto aplica aunque la URL no sea una
  // sección index.
  const esSeccionDrawer = () =>
    document.body.classList.contains('pagina-anime') ||
    document.body.classList.contains('pagina-ver') ||
    document.body.classList.contains('pagina-amigos');
  const swipePermitido = (section) =>
    seccionesPermitidas.includes(section) || esSeccionDrawer();
  // offsetParent no sirve aquí: el drawer usa position:fixed y devuelve
  // null aunque esté visible. getComputedStyle sí distingue display:none.
  const sidebarVisible = () => getComputedStyle(sidebar).display !== 'none';

  const navigationMap = {
    'Ultimos-Episodios': { left: 'DirectorioAV1' },
    'DirectorioJK': { left: 'Recomendaciones', right: 'Ultimos-Episodios' },
    'DirectorioAV1': { left: 'Lista', right: 'Ultimos-Episodios' },
    'Lista': { left: 'Recomendaciones', right: 'DirectorioAV1' },
    'Recomendaciones': { left: 'Horarios', right: 'Lista' },
    'Populares': { left: 'Horarios', right: 'Recomendaciones' },
    'Horarios': { right: 'Recomendaciones', left: null }
  };

  let gesto = null;

  document.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) {
      // Multi-toque (p. ej. pellizco) cancela el gesto en curso: si el
      // drawer estaba a medio arrastrar hay que soltar su transform.
      if (gesto?.drawer && gesto.intent) {
        sidebar.style.transition = "";
        sidebar.style.transform = "";
      }
      gesto = null;
      return;
    }
    const touch = e.touches[0];
    const sectionId = getCurrentSection();
    const sectionEl = document.getElementById(sectionId);
    const isActive = sidebar.classList.contains("active");
    const enExcepcion = isException(document.elementFromPoint(touch.clientX, touch.clientY));

    // Drawer: solo con sidebar visible y sección permitida. Para abrir
    // hace falta móvil; para cerrar (ya activo) vale cualquier ancho.
    const drawer = !enExcepcion
      && sidebarVisible()
      && swipePermitido(sectionId)
      && (isActive || isMobile());

    // Nav entre secciones: el toque debe empezar dentro de la sección
    // visible y tener destino en el mapa. El drawer tiene prioridad
    // cuando ambos aplican (p. ej. sidebar abierto en desktop).
    const nav = !drawer
      && !enExcepcion
      && sectionEl
      && sectionEl.contains(e.target)
      && !!navigationMap[sectionEl.id];

    gesto = (drawer || nav) ? {
      startX: touch.clientX,
      startY: touch.clientY,
      section: sectionEl,
      isActive,
      width: sidebar.offsetWidth || 250,
      drawer,
      nav,
      intent: false,
      cancelado: false
    } : null;
  }, { passive: true });

  document.addEventListener("touchmove", (e) => {
    if (!gesto?.drawer || gesto.cancelado) return;

    const touch = e.touches[0];
    const deltaX = touch.clientX - gesto.startX;
    const deltaY = touch.clientY - gesto.startY;

    if (!gesto.intent) {
      // Scroll vertical o gesto mínimo: el touch ya no es del drawer.
      if (Math.abs(deltaY) > Math.abs(deltaX) && Math.abs(deltaY) > 5) {
        gesto.cancelado = true;
        return;
      }
      if (Math.abs(deltaX) > 5) {
        gesto.intent = true;
        sidebar.style.transition = "none";
      } else return;
    }

    const move = gesto.isActive ? Math.min(0, deltaX) : Math.max(0, deltaX);
    const percentage = Math.max(-100, Math.min(0,
      gesto.isActive ? (move / gesto.width) * 100 : -100 + (move / gesto.width) * 100));
    sidebar.style.transform = `translateX(${percentage}%)`;
  }, { passive: true });

  document.addEventListener("touchend", (e) => {
    if (!gesto || gesto.cancelado) { gesto = null; return; }
    const g = gesto;
    gesto = null;

    const touch = e.changedTouches[0];
    const deltaX = touch.clientX - g.startX;
    const deltaY = Math.abs(touch.clientY - g.startY);

    if (g.drawer) {
      if (!g.intent) return; // fue un toque, no un swipe
      sidebar.style.transition = "";
      sidebar.style.transform = "";

      if (!g.isActive && deltaX > 50) {
        sidebar.classList.add("active");
        document.body.style.overflow = "hidden";
      } else if (g.isActive && deltaX < -50) {
        cerrarSidebar();
      }
      return;
    }

    // Nav entre secciones: mismo umbral que antes. Si el sidebar estaba
    // abierto o el body bloqueado (modal/overflow), el swipe no navega.
    if (g.nav && Math.abs(deltaX) > 50 && deltaY < 35
        && !g.isActive && document.body.style.overflow !== "hidden") {
      const target = navigationMap[g.section.id]?.[deltaX < 0 ? 'left' : 'right'];
      if (target) {
        history.pushState(null, '', `?${target}`);
        mostrarSeccionDesdesearch();
      }
    }
  }, { passive: true });

  document.addEventListener("touchcancel", () => {
    if (gesto?.drawer && gesto.intent) {
      sidebar.style.transition = "";
      sidebar.style.transform = "";
    }
    gesto = null;
  });

  // --- PREVENCIÓN DE OVERSCROLL EN EL SIDEBAR ---
  let sbStartY = 0;
  sidebar.addEventListener("touchstart", e => sbStartY = e.touches[0].pageY, { passive: false });
  sidebar.addEventListener("touchmove", function(e) {
    const dy = sbStartY - e.touches[0].pageY;
    const atTop = this.scrollTop === 0;
    const atBottom = this.scrollTop + this.clientHeight >= this.scrollHeight;
    
    if ((atTop && dy < 0) || (atBottom && dy > 0)) e.preventDefault();
  }, { passive: false });
});

// =========================================
// 2. CONTINUAR VIENDO & SIDEBAR
// =========================================
function inicializarContinuarViendo() {
  const userID = localStorage.getItem('userID');
  const cachekey = "ultimosCapsVistosCache_" + userID;
  const container = document.getElementById('section-continuar-viendo');
  const grid = document.getElementById('section-ultimos-caps-viendo');
  const h2 = document.getElementById('continuarviendoh2');

  if (!container) {
    return;
  }

  let datos = JSON.parse(localStorage.getItem(cachekey)) || [];
  if (!Array.isArray(datos)) datos = [];

  if (verificarYLimpiarCacheBackground(cachekey, datos, 'portada', null, true)) {
    return;
  }

  if (h2) h2.dataset.text = datos.length;

  if (datos.length === 0) {
    container.classList.add('hidden');
    if (grid) {
      grid.innerHTML = '';
      grid.dataset.firma = '';
    }
    programarAjusteInicio();
    return;
  }

  if (container && grid) {
    container.classList.remove('hidden');

    // ----------------------------------------------------
    // Firma de los datos: si nada cambió (mismos animes,
    // episodios, títulos, portadas y orden) no tocamos el DOM.
    // ----------------------------------------------------
    const firma = datos.map(d =>
      `${d.id}|${d.siguienteCapitulo}|${d.totalCapitulos}|${d.vistosCount ?? ''}|${d.titulo}|${d.portada}`
    ).join(';');

    if (grid.dataset.firma === firma) {
      observerAnimeCards(grid.querySelectorAll('.anime-card:not(.show)'));
      return;
    }
    grid.dataset.firma = firma;

    const idsNuevos = new Set(datos.map(d => d.id));

    // ----------------------------------------------------
    // Render incremental dentro del FLIP: se reutilizan las
    // cards existentes (solo se actualizan sus datos), se
    // crean únicamente las nuevas y se eliminan las que ya
    // no están. Nada de innerHTML='' -> cero parpadeo.
    // ----------------------------------------------------
    renderFlipOptimizado(grid, () => {
      // 1. Indexar cards existentes y eliminar las que ya no están
      const existentes = new Map();
      Array.from(grid.children).forEach(card => {
        if (idsNuevos.has(card.dataset.id)) {
          existentes.set(card.dataset.id, card);
        } else {
          card.remove();
        }
      });

      // 2. Actualizar existentes / crear solo las nuevas
      const cardsNuevas = [];
      const cardsFinales = datos.map(data => {
        let card = existentes.get(data.id);
        if (card) {
          actualizarTarjetaContinuarViendo(card, data);
        } else {
          card = crearTarjetaContinuarViendo(data);
          cardsNuevas.push(card);
        }
        return card;
      });

      // 3. Reordenar moviendo nodos (no se destruyen ni recrean)
      cardsFinales.forEach((card, i) => {
        const ref = grid.children[i];
        if (ref !== card) grid.insertBefore(card, ref || null);
      });

      // 4. Observar solo las cards recién creadas
      if (cardsNuevas.length) observerAnimeCards(cardsNuevas);
    });

    // Inicializar botones scroll
    ['prev', 'next'].forEach(dir => {
      const btn = container.querySelector(`.scroll-btn-${dir}`);
      if (btn) {
        btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
      }
    });
    programarAjusteInicio();
  }
}

let ajusteInicioRaf = null;

function programarAjusteInicio() {
  if (ajusteInicioRaf) return;
  ajusteInicioRaf = requestAnimationFrame(() => {
    ajusteInicioRaf = null;
    actualizarDensidadInicio();
  });
}

function actualizarDensidadInicio() {
  const inicio = document.getElementById('inicio-secciones');
  const continuar = document.getElementById('section-continuar-viendo');
  const cvGrid = document.getElementById('section-ultimos-caps-viendo');
  const ultimos = document.getElementById('section-ultcaps');
  const historial = document.getElementById('section-historial');
  if (!inicio || !ultimos || !historial) return;

  const mostrarGrid = document.body.classList.contains('layout-horizontal');
  const sinContinuar = !continuar || continuar.classList.contains('hidden')
    || getComputedStyle(continuar).display === 'none';
  inicio.classList.toggle('sin-continuar', sinContinuar);

  // "Continuar viendo" pasa al 100% del ancho cuando sus tarjetas no caben
  // en la columna izquierda. La comparación usa el ancho de esa columna
  // (el de Últimos Episodios), no el ancho actual de la sección, para que la
  // decisión no oscile al expandirse.
  const continuarExpand = mostrarGrid && !sinContinuar && !!cvGrid
    && ultimos.offsetWidth > 0
    && cvGrid.scrollWidth > ultimos.offsetWidth + 1;
  inicio.classList.toggle('continuar-expand', continuarExpand);

  if (!mostrarGrid || historial.classList.contains('hidden')) {
    inicio.classList.remove('historial-compact');
    return;
  }

  const gap = Number.parseFloat(getComputedStyle(inicio).rowGap) || 0;
  // Expandida, la fila de Continuar ya no comparte columna con el historial:
  // este solo queda junto a Últimos (+ Populares si no es compact).
  const altoColumnaIzquierda = ultimos.offsetHeight
    + (!sinContinuar && !continuarExpand ? continuar.offsetHeight + gap : 0);
  inicio.classList.toggle('historial-compact', historial.offsetHeight <= altoColumnaIzquierda);
}

function actualizarLayout() {
  const ancho = window.innerWidth;
  const colapsada = document.body.classList.contains('sidebar-Colapsard')
    || document.body.classList.contains('nav-pc');

  // Más susceptible cuando no hay sidebar completa (1196px), menos cuando está visible (1346px)
  const activar = ((colapsada && ancho >= 1196) || (!colapsada && ancho >= 1346))
    && document.querySelectorAll('#historial .anime-card').length >= 4;
  document.body.classList.toggle('layout-horizontal', activar);
  programarAjusteInicio();
}

document.getElementById('Colapsar-aside')?.addEventListener('click', () => {
  document.body.classList.toggle('sidebar-Colapsard');
  localStorage.setItem('sidebarColapsard', document.body.classList.contains('sidebar-Colapsard'));
  actualizarLayout();
});

window.addEventListener('resize', actualizarLayout);
actualizarLayout(); // Se ejecuta al iniciar para aplicar el estado guardado en localStorage

const inicioSecciones = document.getElementById('inicio-secciones');
const seccionesInicioObservadas = [
  document.getElementById('section-continuar-viendo'),
  document.getElementById('section-ultcaps'),
  document.getElementById('section-historial')
].filter(Boolean);

if (inicioSecciones && seccionesInicioObservadas.length) {
  const observarInicio = new ResizeObserver(programarAjusteInicio);
  seccionesInicioObservadas.forEach(seccion => observarInicio.observe(seccion));
}

// =========================================
// 3. TOOLTIP ULTRA-OPTIMIZADO V2 (EXTENDIDO)
// =========================================
(() => {
  let tooltip, active, rafId, timer, obs;
  let isLarge = window.matchMedia('(min-width: 601px)').matches;
  let isColapsard = document.body.classList.contains('sidebar-Colapsard');

  // Selector unificado para elementos con tooltip en el sidebar
  const SELECTOR = '.menu-item, #ultimos-caps-viendo a';

  // Extrae el texto según el atributo presente
  const getTooltipText = (el) => {
    if (el.dataset.title) return el.dataset.title;
    if (el.dataset.target) return el.dataset.target.replace(/-/g, ' ');
    return null;
  };

  const hide = () => {
    tooltip?.classList.remove('show');
    active = null;
    if (rafId) cancelAnimationFrame(rafId);
  };

  const show = (el) => {
    if (!isLarge || !isColapsard || !el.closest('.sidebar')) return;

    const text = getTooltipText(el);
    if (!text) return;

    if (!tooltip) {
      tooltip = document.createElement('div');
      tooltip.className = 'custom-tooltip';
      tooltip.style.cssText = 'top:0; left:0; will-change: transform, opacity;';
      document.body.appendChild(tooltip);
    }

    tooltip.textContent = text;
    active = el;
    if (rafId) cancelAnimationFrame(rafId);

    rafId = requestAnimationFrame(() => {
      const rect = el.getBoundingClientRect();
      tooltip.style.transform = `translate3d(90px, ${rect.top + (rect.height - tooltip.offsetHeight) / 2}px, 0)`;
      tooltip.classList.add('show');
    });
  };

  window.matchMedia('(min-width: 601px)').addEventListener('change', e => {
    isLarge = e.matches;
    if (!isLarge) hide();
  });

  let lastScroll = 0;
  window.addEventListener('scroll', () => {
    if (performance.now() - lastScroll < 100) return;
    lastScroll = performance.now();
    hide();
    clearTimeout(timer);
    timer = setTimeout(() => active && show(active), 150);
  }, { passive: true, capture: true });

  document.addEventListener('mouseover', e => {
    const t = e.target.closest(SELECTOR);
    if (t && t !== active) show(t);
  }, { passive: true });

  document.addEventListener('mouseout', e => {
    // Evaluación agnóstica del elemento activo para evitar acoplamiento a una sola clase CSS
    if (active && (!e.relatedTarget || !active.contains(e.relatedTarget)) && active.contains(e.target)) {
      hide();
    }
  }, { passive: true });

  document.addEventListener('click', hide, { passive: true });

  obs = new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      isColapsard = document.body.classList.contains('sidebar-Colapsard');
      if (!isColapsard) hide();
    }, 50);
  });
  obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });

  const cleanup = () => { hide(); clearTimeout(timer); obs.disconnect(); };
  window.addEventListener('beforeunload', cleanup);
  window.addEventListener('pagehide', cleanup);
})();
