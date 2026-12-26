import { observerAnimeCards, crearAnimeCard, attachWheelScrollHorizontal, scrollFilaUnaTarjeta } from './utils.js';
import { IA_SECTION_HTML, attachIaGridWheelScroll, loadIaRecommendationsIntoGrid } from './ai-recommendations.js';

const TEXTOS_CARGA_SERVIDORES = [
  'revisa los horarios para ver los estrenos de la semana...',
  'consulta los populares para descubrir rankings...',
  'activa el modo cine para una vista más limpia...',
  'pide recomendaciones a la IA si no encuentras un título...',
  'los servidores marcado son los que mejor funcionan...',
  'instala AniZen para acceder más fácilmente...',
  'revisa las noticias de anime dentro del reproductor...'
];

function obtenerIndiceTextoCargaServidor(indiceAnterior = -1) {
  const totalTextos = TEXTOS_CARGA_SERVIDORES.length;
  let indice;
  do {
    indice = Math.floor(Math.random() * totalTextos);
  } while (totalTextos > 1 && indice === indiceAnterior);
  return indice;
}

function actualizarTextoCargaServidor(contenedorCarga, texto) {
  const elementoTexto = contenedorCarga?.querySelector('.carga-servidor-texto');
  if (!elementoTexto) return;
  const nuevoElemento = document.createElement('span');
  nuevoElemento.className = 'carga-servidor-texto';
  nuevoElemento.textContent = texto;
  elementoTexto.replaceWith(nuevoElemento);
}

// === UTILIDADES ===
function mostrarMensajeError(container, mensaje) {
  if (!container) return;
  container.classList.remove('sin-resultados');
  const loadingEl = container.querySelector('#init-loading-servidores-busqueda');
  container.innerHTML = `<span class="span-carga">${mensaje}</span>`;
  if (loadingEl) container.prepend(loadingEl);
}

function mostrarCargandoEnBusquedas(container) {
  if (!container) return;
  container.innerHTML = '<div class="init-loading-servidores"><span class="contador-busqueda-busquedas"></span></div>';
}

function obtenerContadorBusqueda() {
  return usaVistaIndex
    ? document.getElementById('contador-busqueda')
    : busquedasContainer?.querySelector('.contador-busqueda-busquedas') || null;
}

function agregarEventListenersBusqueda(card, anime) {
  card.addEventListener('click', () => guardarBusquedaReciente(anime));
  card.addEventListener('auxclick', (e) => {
    if (e.button === 1) guardarBusquedaReciente(anime);
  });
}

function setDisplay(element, value) {
  if (element) {
    element.style.display = value;
  }
}

function limpiarVistaAnimePage() {
  document.body.classList.remove('busqueda-activa');
  setDisplay(animeDetails, 'grid');
  if (busquedasContainer) {
    busquedasContainer.innerHTML = '';
    busquedasContainer.style.display = 'none';
    busquedasContainer.classList.remove('sin-resultados');
  }
  // Eliminar h2 de resultados si existe
  const tituloBusquedas = busquedasContainer?.querySelector('.titulo-busquedas');
  if (tituloBusquedas) tituloBusquedas.remove();
  limpiarSeccionIA();
  setDisplay(disqusThread, 'block');
  setDisplay(verAnime, 'flex');
}

function limpiarSeccionIA() {
  if (currentIaController) {
    currentIaController.abort();
    currentIaController = null;
  }
  document.querySelectorAll('#recomendaciones-ia-busqueda').forEach(el => el.remove());
}

function limpiarVistaIndexPage(loadingSpan, contadorSpan, seccionResultados, resultadosContainer) {
  if (loadingSpan) loadingSpan.style.display = 'none';
  if (contadorSpan) contadorSpan.textContent = '';
  if (seccionResultados) seccionResultados.classList.add('hidden');
  if (resultadosContainer) {
    // Limpiar todo excepto el loadingSpan
    const children = Array.from(resultadosContainer.children);
    children.forEach(child => {
      if (child.id !== 'init-loading-servidores-busqueda') {
        child.remove();
      }
    });
    resultadosContainer.classList.remove('sin-resultados');
    const headerBusqueda = document.getElementById('header-section-busqueda');
    if (headerBusqueda) headerBusqueda.style.display = '';
  }
  limpiarSeccionIA();
  document.body.classList.remove('busqueda-activa');
  handlesearchChange();
  // Restaura el icono dinámico a la sección que quedó visible tras limpiar.
  const seccionActiva = decodeURIComponent(window.location.search.split(/[?&]/)[1] || 'Ultimos-Episodios');
  window.dispatchEvent(new CustomEvent('iconoseccion', { detail: seccionActiva }));
}

// === VARIABLES ===
// SPA: anime/ver son secciones de index, la página se detecta por clases de <body>
const isAnimePage = () => document.body.classList.contains('pagina-anime');
const isVerPage = () => document.body.classList.contains('pagina-ver');
// Los resultados se pintan en la sección Busqueda-Resultados cuando esa vista
// existe en el DOM (index.html, incluidas las secciones SPA anime/ver). Las
// páginas standalone anime.html/ver.html no la tienen y usan el overlay
// #busquedas.
const usaVistaIndex = !!document.getElementById('resultados-busqueda');
const busquedasContainer = document.getElementById('busquedas');
const animeDetails = document.querySelector('.anime-details');
const verAnime = document.getElementById('main-ver');
const sidebar = document.querySelector('.sidebar');
const menuBtn = document.getElementById('menu-toggle');
const disqusThread = document.getElementById('disqus_thread');

// === SEARCH UI ===
const btnSearch = document.getElementById('btn-search');
const searchEl = document.querySelector('.search');
const esBusquedaPC = () => document.body.classList.contains('nav-pc') && window.innerWidth > 600;
// En PC el campo cerrado solo se oculta con opacity (así el foco funciona
// en el mismo frame); disabled lo saca del tab order. Además lo posiciona
// desde el botón: al cerrar se conserva el right para que se repliegue
// hacia él y no salte al borde derecho del header.
export const actualizarBusquedaPC = () => {
  const enPC = esBusquedaPC();
  const abierto = enPC && !!document.querySelector('header')?.classList.contains('search-active');
  const input = document.getElementById('busqueda');
  if (input) input.disabled = enPC && !abierto;
  if (!searchEl) return;
  if (!abierto || !btnSearch) {
    if (!enPC) searchEl.style.right = '';
    return;
  }
  const rect = btnSearch.getBoundingClientRect();
  searchEl.style.right = `${document.documentElement.clientWidth - rect.right}px`;
};
const cerrarBusqueda = () => {
  document.querySelector('header')?.classList.remove('search-active');
  const input = document.getElementById('busqueda');
  if (input) {
    input.value = '';
    input.dispatchEvent(new Event('input'));
  }
  actualizarBusquedaPC();
};
window.addEventListener('resize', actualizarBusquedaPC);
actualizarBusquedaPC();
if (btnSearch) {
  btnSearch.addEventListener('click', () => {
    const header = document.querySelector('header');
    if (header?.classList.contains('search-active')) {
      cerrarBusqueda();
      return;
    }
    header?.classList.add('search-active');
    actualizarBusquedaPC();
    document.getElementById('busqueda')?.focus();
    if (sidebar) sidebar.classList.remove('active');
    if (menuBtn) menuBtn.classList.remove('active');
  });
}

const btnCloseSearch = document.getElementById('btn-close-search');
if (btnCloseSearch) {
  btnCloseSearch.addEventListener('click', cerrarBusqueda);
}

// === BÚSQUEDAS RECIENTES ===
let busquedasCacheadas;
try {
  busquedasCacheadas = JSON.parse(localStorage.getItem('busquedas_recientes') || '[]');
} catch {
  busquedasCacheadas = [];
}

function persistirBusquedasRecientes() {
  localStorage.setItem('busquedas_recientes', JSON.stringify(busquedasCacheadas));
}

function guardarBusquedaReciente(anime) {
  const coverImage = anime.cover || anime.image || 'img/loading.png';
  let animeId = anime.id;
  if (!animeId && anime.url) {
    const urlParts = anime.url.replace(/\/$/, '').split('/');
    animeId = urlParts[urlParts.length - 1];
  }
  if (!animeId) {
    animeId = anime.title?.toLowerCase().replace(/\s+/g, '-');
  }
  
  const nuevaBusqueda = { 
    id: animeId, 
    title: anime.title || anime.name || '', 
    cover: coverImage,
    type: anime.type || ''
  };
  
  const filtrado = busquedasCacheadas.filter(b => b.id !== animeId);
  filtrado.unshift(nuevaBusqueda);
  
  if (filtrado.length > 5) filtrado.pop();
  
  busquedasCacheadas = filtrado;
  persistirBusquedasRecientes();
}

function eliminarBusquedaReciente(animeId, event) {
  event.preventDefault();
  event.stopPropagation();
  
  busquedasCacheadas = busquedasCacheadas.filter(b => b.id !== animeId);
  persistirBusquedasRecientes();
  
  renderizarBusquedasRecientes();
}

function eliminarTodasBusquedas(event) {
  event.preventDefault();
  event.stopPropagation();
  
  busquedasCacheadas = [];
  persistirBusquedasRecientes();
  
  renderizarBusquedasRecientes();
}

function posicionarBusquedasRecientes(dropdown = document.getElementById('busquedas-recientes-dropdown')) {
  if (!dropdown) return;
  dropdown.style.left = 'auto';

  // En PC el campo .search se mide desde #btn-search (quieto en el borde
  // derecho), que es el mismo borde que tiene el buscador expandido.
  if (esBusquedaPC() && btnSearch) {
    const rectBtn = btnSearch.getBoundingClientRect();
    dropdown.style.right = `${document.documentElement.clientWidth - rectBtn.right}px`;
    return;
  }

  const search = document.querySelector('.search') || document.getElementById('busqueda');
  if (!search) return;
  const rect = search.getBoundingClientRect();
  dropdown.style.right = `${document.documentElement.clientWidth - rect.right}px`;
}

function renderizarBusquedasRecientes() {
  const busquedas = busquedasCacheadas;
  const input = document.getElementById('busqueda');
  if (!input || busquedas.length === 0) {
    ocultarBusquedasRecientes();
    return;
  }
  
  let dropdown = document.getElementById('busquedas-recientes-dropdown');
  if (!dropdown) {
    dropdown = document.createElement('div');
    dropdown.id = 'busquedas-recientes-dropdown';
    dropdown.className = 'busquedas-recientes-dropdown';
    dropdown.addEventListener('mousedown', (e) => e.preventDefault());
    document.body.appendChild(dropdown);
    // Fuerza el estado oculto para que la transición de .show se vea
    void dropdown.offsetHeight;
  }

  posicionarBusquedasRecientes(dropdown);
  
  dropdown.innerHTML = `
    <div class="busquedas-titulo">
    <div>
      <svg width="16" height="16" viewBox="0 0 69 69" fill="none" xmlns="http://www.w3.org/2000/svg">
        <g clip-path="url(#clip0_36_2)">
          <path d="M32.8226 65.4026C32.8226 64.7294 33.0928 64.0837 33.5736 63.6077C34.0545 63.1316 34.7067 62.8642 35.3867 62.8642C41.8358 62.8643 48.0902 60.6763 53.1076 56.6649C58.1249 52.6535 61.6022 47.061 62.9598 40.8194C64.3175 34.5777 63.4735 28.0639 60.5686 22.3636C57.6637 16.6632 52.8733 12.1206 46.9958 9.49278C41.1182 6.86493 34.5085 6.31058 28.2682 7.92212C22.0279 9.53366 16.5339 13.2137 12.7018 18.3491C8.86966 23.4844 6.93093 29.7648 7.20866 36.1436C7.48639 42.5224 9.96381 48.6143 14.2281 53.4042V44.4789C14.2281 43.8057 14.4982 43.16 14.9791 42.684C15.4599 42.2079 16.1121 41.9405 16.7921 41.9405C17.4721 41.9405 18.1243 42.2079 18.6052 42.684C19.086 43.16 19.3562 43.8057 19.3562 44.4789V58.8399C19.3562 59.1735 19.2897 59.5039 19.1607 59.8121C19.0316 60.1203 18.8424 60.4002 18.604 60.636C18.3655 60.8718 18.0825 61.0587 17.771 61.186C17.4595 61.3134 17.1257 61.3788 16.7887 61.3783H2.28635C1.60632 61.3783 0.954142 61.1109 0.473287 60.6348C-0.00756833 60.1588 -0.27771 59.5131 -0.27771 58.8399C-0.27771 58.1666 -0.00756833 57.5209 0.473287 57.0449C0.954142 56.5688 1.60632 56.3014 2.28635 56.3014H9.97855C5.06314 50.5692 2.27249 43.3469 2.0686 35.8303C1.86471 28.3138 4.25981 20.9537 8.85738 14.9685C13.4549 8.98338 19.9793 4.73215 27.3502 2.91864C34.7211 1.10513 42.4965 1.83811 49.3893 4.99623C56.282 8.15434 61.8787 13.5482 65.2527 20.2848C68.6267 27.0214 69.5757 34.6968 67.9426 42.0402C66.3095 49.3836 62.1922 55.9546 56.2724 60.6654C50.3526 65.3762 42.9852 67.9443 35.3901 67.9445C35.0528 67.9449 34.7188 67.8795 34.4071 67.7519C34.0954 67.6243 33.8121 67.4371 33.5736 67.201C33.3351 66.9648 33.146 66.6845 33.0172 66.3759C32.8883 66.0673 32.8222 65.7365 32.8226 65.4026ZM42.6516 49.1091L33.5679 40.1229C33.0874 39.6457 32.817 38.9996 32.8158 38.3257V20.7257C32.8158 20.0525 33.0859 19.4068 33.5668 18.9307C34.0477 18.4547 34.6998 18.1872 35.3799 18.1872C36.0599 18.1872 36.7121 18.4547 37.1929 18.9307C37.6738 19.4068 37.9439 20.0525 37.9439 20.7257V37.2731L46.272 45.518C46.5168 45.7523 46.712 46.0325 46.8462 46.3422C46.9805 46.652 47.051 46.9851 47.0538 47.3222C47.0566 47.6593 46.9916 47.9935 46.8625 48.3054C46.7334 48.6173 46.5429 48.9006 46.3021 49.1389C46.0612 49.3771 45.7748 49.5654 45.4597 49.6929C45.1445 49.8204 44.8068 49.8845 44.4664 49.8814C44.1259 49.8783 43.7895 49.8081 43.4767 49.6749C43.164 49.5418 42.8811 49.3483 42.6447 49.1057L42.6516 49.1091Z" fill="currentColor"/>
        </g>
        <defs>
          <clipPath id="clip0_36_2">
            <rect width="68.89" height="68.89" fill="white"/>
          </clipPath>
        </defs>
      </svg>
     <h4>Búsquedas recientes</h4>
      </div>
      <button class="btn-borrar-todo" title="Borrar todo">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M3 6h18M19 6v14a2 2 0 01-2 2H7a2 2 0 01-2-2V6m3 0V4a2 2 0 012-2h4a2 2 0 012 2v2"/>
        </svg>
        Borrar todo
      </button>
    </div>
  `;
  
  const btnBorrarTodo = dropdown.querySelector('.btn-borrar-todo');
  if (btnBorrarTodo) {
    btnBorrarTodo.addEventListener('click', (e) => eliminarTodasBusquedas(e));
  }
  
  busquedas.forEach(anime => {
    const item = document.createElement('div');
    item.className = 'busqueda-item';
    item.innerHTML = `
      <a href="/anime?id=${anime.id}" class="busqueda-link">
        <img src="${anime.cover}" alt="${anime.title}">
        <div class="busqueda-info">
          <span class="busqueda-titulo">${anime.title}</span>
          ${anime.type ? `<span class="busqueda-type">${anime.type}</span>` : ''}
        </div>
      </a>
      <button class="btn-eliminar-busqueda" data-id="${anime.id}" title="Eliminar">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
          <path d="M18 6L6 18M6 6l12 12"/>
        </svg>
      </button>
    `;
    
    const btnEliminar = item.querySelector('.btn-eliminar-busqueda');
    btnEliminar.addEventListener('click', (e) => eliminarBusquedaReciente(anime.id, e));
    
    dropdown.appendChild(item);
  });
  
  // Agregar sección de tendencias
  const tendenciasSection = document.createElement('div');
  tendenciasSection.className = 'tendencias-section';
  tendenciasSection.innerHTML = `
    <div class="tendencias-titulo">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5">
        <path d="M23 6l-9.5 9.5-5-5L1 18"/>
        <path d="M17 6h6v6"/>
      </svg>
      <h4>Tendencias</h4>
    </div>
    <div class="tendencias-tags">
      <a href="/?DirectorioAV1&genre=isekai" class="tendencia-tag">isekai</a>
      <a href="/?DirectorioAV1&genre=fantasia" class="tendencia-tag">Fantasía</a>
      <a href="/?DirectorioAV1&genre=shounen" class="tendencia-tag">shonen</a>
      <a href="/?DirectorioAV1&genre=romance" class="tendencia-tag">romance</a>
      <a href="/?DirectorioAV1&genre=seinen" class="tendencia-tag">seinen</a>
      <a href="/?DirectorioAV1&minYear=2025&maxYear=2025" class="tendencia-tag">2025</a>
    </div>
  `;
  dropdown.appendChild(tendenciasSection);
  dropdown.classList.add('show');
}

function ocultarBusquedasRecientes() {
  document.getElementById('busquedas-recientes-dropdown')?.classList.remove('show');
}

window.addEventListener('resize', () => posicionarBusquedasRecientes());
// Como los otros popovers: se cierra al hacer scroll (pero no cuando
// el scroll es dentro del propio dropdown).
window.addEventListener('scroll', (e) => {
  const dropdown = document.getElementById('busquedas-recientes-dropdown');
  if (dropdown && e.target instanceof Element && dropdown.contains(e.target)) return;
  // En PC .search es overflow:hidden y su ancho anima 42px→313px: al
  // enfocar, el navegador lo desplaza para revelar el input y eso
  // dispara 'scroll' sin que el usuario haya hecho scroll real.
  if (e.target instanceof Element && e.target.closest('.search')) return;
  ocultarBusquedasRecientes();
}, { capture: true, passive: true });

// === RENDER SIN RESULTADOS ===
function renderSinResultados(container, searchTerm, searchId) {
  if (!container) return;
  limpiarSeccionIA();
  container.classList.add('sin-resultados');
  const loadingEl = container.querySelector('#init-loading-servidores-busqueda');
  const termino = (searchTerm || '').trim();
  const terminoVisible = termino.length > 40 ? termino.slice(0, 40).trimEnd() + '…' : termino;
  const terminoEscapado = terminoVisible
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  container.innerHTML = `
    <picture class="img-sin-resultados-wrap">
      <source srcset="/img/cat.avif" type="image/avif">
      <img src="/img/cat.webp" id="img-sin-resultados" alt="sin resultados">
    </picture>
    <div id="text-sin-resultados">
      <span id="span-sin-resultados">Sin coincidencias para <span class="termino-busqueda-sin-resultados">«${terminoEscapado || 'esa búsqueda'}»</span></span>
      <span id="span-sin-resultados2">No hay títulos que coincidan con ese término. Las sugerencias de abajo son parecidas, no resultados exactos.</span>
    </div>
    <div id="sugerencias-sin-resultados" style="display: none;">
      <h2>Títulos parecidos</h2>
      <div id="anime-grid-sin-resultados"><span class="span-carga">cargando...</span></div>
    </div>
  `;
  if (loadingEl) container.prepend(loadingEl);
  const scrollHorizontal = container.querySelector('#anime-grid-sin-resultados');
  attachWheelScrollHorizontal(scrollHorizontal);

  const iaSection = document.createElement('div');
  iaSection.innerHTML = IA_SECTION_HTML.trim();
  const iaBlock = iaSection.firstElementChild;
  container.insertAdjacentElement('afterend', iaBlock);

  const recortado = recortarTerminoParaSugerencias(searchTerm);
  const animeGrid = document.getElementById('anime-grid-sin-resultados');
  if (animeGrid && recortado.length >= 3) {
    // La sección nace oculta; se muestra solo si la búsqueda devuelve resultados.
    ocultarSugerenciasSinResultados();
    cargarSugerenciasSinResultados(recortado, animeGrid);
  } else {
    ocultarSugerenciasSinResultados();
  }
  cargarRecomendacionesIA(searchTerm, searchId);
}

async function cargarRecomendacionesIA(searchTerm, searchId) {
  if (currentIaController) currentIaController.abort();
  currentIaController = new AbortController();

  const grid = document.getElementById('anime-grid-ia-busqueda');
  if (!grid) return;

  attachIaGridWheelScroll(grid);

  // Mismo patrón que el resto de filas: botones que desplazan una tarjeta.
  const seccion = grid.closest('.recomendaciones-ia-busqueda');
  ['prev', 'next'].forEach(dir => {
    const btn = seccion?.querySelector(`.scroll-btn-${dir}`);
    if (btn) btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
  });

  await loadIaRecommendationsIntoGrid({
    searchTerm,
    grid,
    isStale: () => searchId !== undefined && searchId !== currentSearch,
    signal: currentIaController.signal,
    crearAnimeCard,
    observerAnimeCards
  });
}

function mostrarSugerenciasSinResultados() {
  const sugerenciasSection = document.getElementById('sugerencias-sin-resultados');
  if (sugerenciasSection) sugerenciasSection.style.display = '';
  const texto = document.getElementById('text-sin-resultados');
  if (texto) texto.style.removeProperty('grid-row');
}

function ocultarSugerenciasSinResultados() {
  const sugerenciasSection = document.getElementById('sugerencias-sin-resultados');
  if (sugerenciasSection) sugerenciasSection.style.display = 'none';
  const texto = document.getElementById('text-sin-resultados');
  if (texto) texto.style.setProperty('grid-row', 'span 2', 'important');
}

// Acorta el término para buscar sugerencias cuando no hay resultados exactos.
// Devuelve '' si el recorte partiría una palabra por la mitad (p.ej. "yaoi" -> "ya"),
// porque eso devuelve títulos sin relación.
function recortarTerminoParaSugerencias(searchTerm) {
  const porcentajeARecortar = Math.ceil(searchTerm.length * 0.4);
  let recortado = searchTerm.slice(0, -porcentajeARecortar).trim();
  // Si el recorte dejó una palabra a medias al final, quitarla para no
  // buscar fragmentos como "narut" que no devuelven resultados.
  const palabrasRecortadas = recortado.split(/\s+/).filter(Boolean);
  if (palabrasRecortadas.length > 1) {
    recortado = palabrasRecortadas.slice(0, -1).join(' ');
  }
  if (recortado.length < 3) return '';
  // Si justo después del recorte sigue una letra, cortamos a mitad de palabra.
  const siguienteChar = searchTerm[searchTerm.indexOf(recortado) + recortado.length];
  if (siguienteChar && /[a-záéíóúñü0-9]/i.test(siguienteChar)) return '';
  return recortado;
}

// === SUGERENCIAS ===
async function cargarSugerenciasSinResultados(id, container) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const response = await fetch(`https://backend-animeflv-lite.onrender.com/api/search?q=${encodeURIComponent(id)}`, { signal: controller.signal });
    if (!response.ok) throw new Error('Error al cargar sugerencias');
    const animeData = await response.json();
    const resultados = animeData || [];
    if (resultados.length === 0) {
      const recortado = recortarTerminoParaSugerencias(id);
      if (recortado.length >= 3 && container.isConnected) {
        return cargarSugerenciasSinResultados(recortado, container);
      }
      if (!container.isConnected) return;
      ocultarSugerenciasSinResultados();
      return;
    }
    if (!container.isConnected) return;
    container.innerHTML = '';
    const cards = [];
    resultados.forEach(anime => {
      const card = crearAnimeCard(anime);
      container.appendChild(card);
      cards.push(card);
    });
    observerAnimeCards(cards);
    mostrarSugerenciasSinResultados();
  } catch (error) {
    if (error.name !== 'AbortError') {
      console.error('Error al cargar sugerencias:', error);
    }
    if (!container.isConnected) return;
    ocultarSugerenciasSinResultados();
  } finally {
    clearTimeout(timeout);
  }
}

// === MOSTRAR RESULTADOS ===
function mostrarResultados(data, searchTerm, searchId) {
  const resultados = data.data || data || [];
  limpiarSeccionIA();

  if (usaVistaIndex) {
    const resultadosContainer = document.getElementById('resultados-busqueda');
    const seccionResultados = document.getElementById('Busqueda-Resultados');
    const busquedaH2 = document.getElementById('busqueda-h2');

    document.querySelectorAll('.content-section').forEach(sec => sec.classList.add('hidden'));

    if (!resultadosContainer) return;
    // Limpiar todo excepto el loadingSpan
    const children = Array.from(resultadosContainer.children);
    children.forEach(child => {
      if (child.id !== 'init-loading-servidores-busqueda') {
        child.remove();
      }
    });

    if (resultados.length > 0) {
      resultadosContainer.classList.remove('sin-resultados');
      seccionResultados?.classList.remove('hidden');
      window.dispatchEvent(new CustomEvent('iconoseccion', { detail: 'Busqueda-Resultados' }));
      const headerBusqueda = document.getElementById('header-section-busqueda');
      if (headerBusqueda) headerBusqueda.style.display = '';
      const cards = [];
      resultados.forEach(anime => {
        const card = crearAnimeCard(anime);
        agregarEventListenersBusqueda(card, anime);
        resultadosContainer.appendChild(card);
        cards.push(card);
      });
      if (busquedaH2) busquedaH2.textContent = 'Resultado: ' + resultados.length;
      observerAnimeCards(cards);
      const hayPocos = hayPocosCoincidencias(resultados, searchTerm);
      if (hayPocos) {
        mostrarSeccionIAAntesDe(resultadosContainer, searchTerm, searchId);
      } else {
        agregarBotonBuscarIA(resultadosContainer, searchTerm);
      }
    } else {
      seccionResultados?.classList.remove('hidden');
      // Sin resultados no hay header de sección: el icono dinámico se oculta
      // con .svg-dynamic-oculto (la sección tiene display:block !important).
      window.dispatchEvent(new CustomEvent('iconoseccion', { detail: 'Busqueda-Sin-Resultados' }));
      document.getElementById('content-section-svg-dynamic')?.classList.add('svg-dynamic-oculto');
      const headerBusqueda = document.getElementById('header-section-busqueda');
      if (headerBusqueda) headerBusqueda.style.display = 'none';
      renderSinResultados(resultadosContainer, searchTerm, searchId);
      if (busquedaH2) busquedaH2.textContent = 'No hay resultados';
    }
    return;
  }

  if (!busquedasContainer) return;
  busquedasContainer.innerHTML = '';
  busquedasContainer.style.display = 'grid';

  if (isAnimePage() || isVerPage()) {
    document.body.classList.add('busqueda-activa');
    setDisplay(animeDetails, 'none');
    setDisplay(disqusThread, 'none');
    setDisplay(verAnime, 'none');

    // Agregar h2 de resultados dinámicamente si no existe
    let tituloBusquedas = busquedasContainer.querySelector('.titulo-busquedas');
    if (!tituloBusquedas) {
      tituloBusquedas = document.createElement('h2');
      tituloBusquedas.className = 'titulo-busquedas';
      tituloBusquedas.textContent = 'Resultado: 0';
      busquedasContainer.insertBefore(tituloBusquedas, busquedasContainer.firstChild);
    }

    // Actualizar h2 con número de resultados
    tituloBusquedas.textContent = 'Resultado: ' + resultados.length;

    if (resultados.length === 0) {
      renderSinResultados(busquedasContainer, searchTerm, searchId);
      return;
    }

    busquedasContainer.classList.remove('sin-resultados');
    const cards = [];
    resultados.forEach(anime => {
      const card = crearAnimeCard(anime);
      agregarEventListenersBusqueda(card, anime);
      busquedasContainer.appendChild(card);
      cards.push(card);
    });
    observerAnimeCards(cards);
    const hayPocos = hayPocosCoincidencias(resultados, searchTerm);
    if (hayPocos) {
      mostrarSeccionIAAntesDe(busquedasContainer, searchTerm, searchId);
    } else {
      agregarBotonBuscarIA(busquedasContainer, searchTerm);
    }
  }
}

function palabrasBusqueda(searchTerm) {
  return [...new Set(searchTerm.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .split(/[^a-z0-9]+/)
    .filter(palabra => palabra.length >= 2))];
}

function hayPocosCoincidencias(resultados, searchTerm) {
  const MINIMO_COINCIDENCIAS_RELEVANTES = 3;
  const palabras = palabrasBusqueda(searchTerm);
  const mayorCoincidencia = Math.max(0, ...resultados.map(anime => {
    const palabrasTitulo = new Set(palabrasBusqueda(anime.title || anime.titulo || anime.name || ''));
    return palabras.filter(palabra => palabrasTitulo.has(palabra)).length;
  }));
  const consultaTienePalabrasSuficientes = palabras.length >= MINIMO_COINCIDENCIAS_RELEVANTES;
  const debeMostrarBoton = consultaTienePalabrasSuficientes && mayorCoincidencia < MINIMO_COINCIDENCIAS_RELEVANTES;

  // Si ningún título comparte al menos tres palabras del input, la coincidencia
  // es demasiado débil para considerarla una buena búsqueda.
  return debeMostrarBoton;
}

// Cuando la búsqueda es débil se muestran las recomendaciones de la IA
// directamente arriba de los resultados, sin pedir un clic extra.
function mostrarSeccionIAAntesDe(container, searchTerm, searchId) {
  if (!container || container.parentElement?.querySelector(':scope > #recomendaciones-ia-busqueda')) return;

  const iaSection = document.createElement('div');
  iaSection.innerHTML = IA_SECTION_HTML.trim();
  const iaBlock = iaSection.firstElementChild;
  iaBlock.classList.add('recomendaciones-ia-busqueda--superior');
  container.insertAdjacentElement('beforebegin', iaBlock);

  cargarRecomendacionesIA(searchTerm, searchId);
}

function agregarBotonBuscarIA(container, searchTerm) {
  if (!container || container.querySelector('.cta-busqueda-ia')) return;

  const cta = document.createElement('div');
  cta.className = 'cta-busqueda-ia';
  const boton = document.createElement('a');
  boton.className = 'btn-buscar-ia';
  boton.href = `/?Recomendaciones&q=${encodeURIComponent(searchTerm)}`;
  boton.innerHTML = '<span>Buscar recomendaciones con IA</span>';

  const mensaje = document.createElement('p');
  mensaje.className = 'cta-busqueda-ia-mensaje';
  mensaje.textContent = '¿No encontraste exactamente lo que buscabas? Cuéntale a la IA qué tipo de anime quieres ver.';
  cta.append(mensaje, boton);

  container.appendChild(cta);
}

// === REDIRECCIÓN ===
function ver(id) {
  // Dentro de index.html la ficha de anime es una sección SPA.
  if (window.__spaNav && document.getElementById('PaginaAnime')) {
    window.__spaNav(`/?anime=${encodeURIComponent(id)}`);
    return;
  }
  location.href = `/anime?id=${id}`;
}

// === BÚSQUEDA ===
const busquedaInput = document.getElementById('busqueda');
let busquedaTimer, busquedaCountdownInterval, busquedaTextosInterval, initialDelayTimer, ocultarRecientesTimer, currentSearch = 0, currentController = null, currentIaController = null, focusBlurTimer;

// El blur solo ocurre en móvil (para ocultar el teclado) y tras 3s sin
// escribir: cada evento 'input' lo resetea, así no se quita el foco
// mientras el usuario sigue tecleando. En PC no se quita nunca.
const esDispositivoTactil = window.matchMedia('(pointer: coarse)').matches;
function quitarFocusBusqueda() {
  if (!esDispositivoTactil) return;
  clearTimeout(focusBlurTimer);
  focusBlurTimer = setTimeout(() => {
    if (document.activeElement === busquedaInput) busquedaInput.blur();
  }, 3000);
}

function hayBusquedasRecientes() {
  return busquedasCacheadas.length > 0;
}

// Única fuente de verdad: el dropdown solo existe si el input está enfocado,
// vacío y hay búsquedas recientes guardadas.
function sincronizarBusquedasRecientes() {
  clearTimeout(ocultarRecientesTimer);
  const debeMostrar = busquedaInput
    && document.activeElement === busquedaInput
    && !busquedaInput.value.trim()
    && hayBusquedasRecientes();
  if (debeMostrar) renderizarBusquedasRecientes();
  else ocultarBusquedasRecientes();
}

if (busquedaInput) {
  busquedaInput.addEventListener('focus', sincronizarBusquedasRecientes);

  busquedaInput.addEventListener('blur', () => {
    ocultarRecientesTimer = setTimeout(sincronizarBusquedasRecientes, 200);
  });

  busquedaInput.addEventListener('input', () => {
    const valor = busquedaInput.value.trim();
    clearTimeout(focusBlurTimer);
    sincronizarBusquedasRecientes();
    
    currentSearch++;
    const searchId = currentSearch;
    clearTimeout(busquedaTimer);
    clearTimeout(initialDelayTimer);
    if (busquedaCountdownInterval) clearInterval(busquedaCountdownInterval);
    if (busquedaTextosInterval) clearInterval(busquedaTextosInterval);
    if (currentController) currentController.abort();
    if (currentIaController) {
      currentIaController.abort();
      currentIaController = null;
    }
    limpiarSeccionIA();

    const loadingSpan = document.getElementById('init-loading-servidores-busqueda');
    const contadorSpan = document.getElementById('contador-busqueda');
    const seccionResultados = document.getElementById('Busqueda-Resultados');
    const resultadosContainer = document.getElementById('resultados-busqueda');

    if (!valor || valor.length < 2) {
      if (usaVistaIndex) limpiarVistaIndexPage(loadingSpan, contadorSpan, seccionResultados, resultadosContainer);
      else limpiarVistaAnimePage();
      return;
    }

    if (usaVistaIndex) {
      // Si la búsqueda tapa el reproductor SPA se pausa el embed sin
      // destruirlo: el usuario puede seguir viéndolo al volver. No se
      // tocan las clases pagina-anime/pagina-ver: la búsqueda no cambia
      // de página, solo de sección. Sí se activa busqueda-activa, que en
      // anime/ver solo enciende el blur del fondo (::after).
      if (isVerPage()) window.__verPausarEmbed?.();
      if (isAnimePage() || isVerPage()) {
        document.body.classList.add('busqueda-activa');
      }
      document.querySelectorAll('.content-section').forEach(sec => {
        if (sec.id !== 'Busqueda-Resultados' && !sec.classList.contains('hidden')) sec.classList.add('hidden');
      });
      seccionResultados?.classList.remove('hidden');
      window.dispatchEvent(new CustomEvent('iconoseccion', { detail: 'Busqueda-Resultados' }));
      if (resultadosContainer) {
        // Limpiar todo excepto el loadingSpan
        const children = Array.from(resultadosContainer.children);
        children.forEach(child => {
          if (child.id !== 'init-loading-servidores-busqueda') {
            child.remove();
          }
        });
        resultadosContainer.classList.remove('sin-resultados');
      }
      limpiarSeccionIA();
    } else {
      if (busquedasContainer) {
        busquedasContainer.innerHTML = '';
        busquedasContainer.classList.remove('sin-resultados');
        busquedasContainer.style.display = 'grid';
        document.body.classList.add('busqueda-activa');
        setDisplay(animeDetails, 'none');
        setDisplay(disqusThread, 'none');
        setDisplay(verAnime, 'none');
        mostrarCargandoEnBusquedas(busquedasContainer);
      }
      limpiarSeccionIA();
    }

    busquedaTimer = setTimeout(() => {
      let countdown = 22;
      const contadorBusqueda = obtenerContadorBusqueda();

      if (searchId === currentSearch) {
        if (usaVistaIndex && loadingSpan) loadingSpan.style.display = 'block';
        if (contadorBusqueda) contadorBusqueda.textContent = 'cargando resultados...';
      }

initialDelayTimer = setTimeout(() => {
        if (searchId === currentSearch) {
          // Insertamos la estructura de la barra de carga en lugar del texto con los segundos
          if (contadorBusqueda) {
            contadorBusqueda.innerHTML = `
              <div class="carga-servidor-container">
                <span class="carga-servidor-texto"></span>
                <div class="carga-servidor-barra">
                  <div class="carga-servidor-progreso"></div>
                </div>
              </div>
            `;

            let indiceTextoActual = -1;
            const mostrarTextoAleatorio = () => {
              indiceTextoActual = obtenerIndiceTextoCargaServidor(indiceTextoActual);
              actualizarTextoCargaServidor(contadorBusqueda, TEXTOS_CARGA_SERVIDORES[indiceTextoActual]);
            };
            mostrarTextoAleatorio();
            busquedaTextosInterval = setInterval(mostrarTextoAleatorio, 4500);
          }
          
          busquedaCountdownInterval = setInterval(() => {
            countdown--;
            // Ya no actualizamos el contadorSpan aquí, solo esperamos a que llegue a 0
            if (countdown <= 0) {
              clearInterval(busquedaCountdownInterval);
              if (busquedaTextosInterval) clearInterval(busquedaTextosInterval);
              if (searchId === currentSearch) {
                if (usaVistaIndex) {
                  if (loadingSpan) loadingSpan.style.display = 'none';
                  seccionResultados?.classList.remove('hidden');
                  window.dispatchEvent(new CustomEvent('iconoseccion', { detail: 'Busqueda-Resultados' }));
                  mostrarMensajeError(resultadosContainer, 'El servidor tarda demasiado en responder.');
                } else if (busquedasContainer && busquedasContainer.querySelector('.contador-busqueda-busquedas')) {
                  mostrarMensajeError(busquedasContainer, 'El servidor tarda demasiado en responder.');
                }
                quitarFocusBusqueda();
              }
            }
          }, 1000);
        }
      }, 3000);

      currentController = new AbortController();
      fetch(`https://backend-animeflv-lite.onrender.com/api/search?q=${encodeURIComponent(valor)}`, { signal: currentController.signal })
        .then(res => {
          if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);
          return res.json();
        })
        .then(resData => {
          if (searchId !== currentSearch) return;
          clearTimeout(initialDelayTimer);
          clearInterval(busquedaCountdownInterval);
          if (busquedaTextosInterval) clearInterval(busquedaTextosInterval);
          if (usaVistaIndex && loadingSpan) loadingSpan.style.display = 'none';
          if (contadorSpan) contadorSpan.textContent = '';

          const resultados = resData || [];
          mostrarResultados(resultados, valor, searchId);
          quitarFocusBusqueda();
        })
        .catch(err => {
          if (err.name === 'AbortError') return;
          if (searchId !== currentSearch) return;
          clearTimeout(initialDelayTimer);
          clearInterval(busquedaCountdownInterval);
          if (busquedaTextosInterval) clearInterval(busquedaTextosInterval);
          if (contadorSpan) contadorSpan.textContent = '';
          console.error('Error al buscar anime:', err);
          if (usaVistaIndex) {
            if (loadingSpan) loadingSpan.style.display = 'none';
            seccionResultados?.classList.remove('hidden');
            window.dispatchEvent(new CustomEvent('iconoseccion', { detail: 'Busqueda-Resultados' }));
            mostrarMensajeError(resultadosContainer, 'Error de conexión.');
          } else if (busquedasContainer) {
            mostrarMensajeError(busquedasContainer, 'Error de conexión.');
          }
          quitarFocusBusqueda();
        });
    }, 500);
  });
}

// === CANCELAR BÚSQUEDA AL CAMBIAR DE SECCIÓN (SPA) ===
// En index.html las fichas anime/ver son secciones: al pasar de un anime a
// otro (o a cualquier sección) hay que cancelar la búsqueda activa o los
// resultados quedan tapando la ficha nueva. Se compara la URL porque
// 'seccionchange' también salta en recargas de la misma sección (login,
// handlesearchChange) y ahí no hay que tocar lo que el usuario escribe.
function restablecerBusqueda() {
  currentSearch++;
  clearTimeout(busquedaTimer);
  clearTimeout(initialDelayTimer);
  clearTimeout(ocultarRecientesTimer);
  clearTimeout(focusBlurTimer);
  if (busquedaCountdownInterval) { clearInterval(busquedaCountdownInterval); busquedaCountdownInterval = null; }
  if (busquedaTextosInterval) { clearInterval(busquedaTextosInterval); busquedaTextosInterval = null; }
  if (currentController) { currentController.abort(); currentController = null; }
  if (currentIaController) { currentIaController.abort(); currentIaController = null; }
  limpiarSeccionIA();
  ocultarBusquedasRecientes();
  document.body.classList.remove('busqueda-activa');
  document.querySelector('header')?.classList.remove('search-active');
  if (busquedaInput) busquedaInput.value = '';
  actualizarBusquedaPC();

  // Vista de anime/ver: restaura ficha, comentarios y reproductor.
  limpiarVistaAnimePage();

  // Vista de index: oculta la sección de resultados y vacía el contenedor.
  const seccionResultados = document.getElementById('Busqueda-Resultados');
  const resultadosContainer = document.getElementById('resultados-busqueda');
  const loadingSpan = document.getElementById('init-loading-servidores-busqueda');
  const contadorSpan = document.getElementById('contador-busqueda');
  if (loadingSpan) loadingSpan.style.display = 'none';
  if (contadorSpan) contadorSpan.textContent = '';
  const seccionActual = decodeURIComponent(window.location.search.split(/[?&]/)[1] || '');
  if (seccionResultados && seccionActual !== 'Busqueda-Resultados') {
    seccionResultados.classList.add('hidden');
  }
  if (resultadosContainer) {
    Array.from(resultadosContainer.children).forEach(child => {
      if (child.id !== 'init-loading-servidores-busqueda') child.remove();
    });
    resultadosContainer.classList.remove('sin-resultados');
  }
  const headerBusqueda = document.getElementById('header-section-busqueda');
  if (headerBusqueda) headerBusqueda.style.display = '';
}

let busquedaSeccionPrevia = null;
window.addEventListener('seccionchange', () => {
  const clave = window.location.search;
  if (clave === busquedaSeccionPrevia) return;
  busquedaSeccionPrevia = clave;
  restablecerBusqueda();
});
