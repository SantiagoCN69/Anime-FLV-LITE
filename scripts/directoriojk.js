import { mostrarSeccionDesdesearch } from './index.js';
import { observerAnimeCards, crearAnimeCard, scrollFilaUnaTarjeta, attachWheelScrollHorizontal } from './utils.js';

let paginaActual = 1;
let totalPaginas = 1;
const CACHE_KEY = "cache-directoriojk";

const filtros = {
  filtro: "", orden: "", genero: "", letra: "", demografia: "", categoria: "",
  tipo: "", estado: "", fecha: "", temporada: "", orden_dir: ""
};

const $ = id => document.getElementById(id);

const filtroMenus = [
  ["btn-filtro", "filtro", "filtro"],
  ["btn-filtro-genero", "filtro-genero", "genero"],
  ["btn-filtro-letra", "filtro-letra", "letra"],
  ["btn-filtro-demografia", "filtro-demografia", "demografia"],
  ["btn-filtro-categoria", "filtro-categoria", "categoria"],
  ["btn-filtro-tipo", "filtro-tipo", "tipo"],
  ["btn-filtro-estado", "filtro-estado", "estado"],
  ["btn-filtro-ano", "filtro-ano", "fecha"],
  ["btn-filtro-temporada", "filtro-temporada", "temporada"],
  ["btn-filtro-orden", "filtro-orden", "orden"]
];

const filtroKeys = filtroMenus.map(([_, __, key]) => key);

$('btn-fuente-directorio-JK')?.addEventListener('click', () => {
   history.replaceState(null, '', `?DirectorioAV1`);
   mostrarSeccionDesdesearch();
});

const actualizarBoton = (idBtn, texto) => {
  const span = $(idBtn)?.querySelector("span");
  if (span) span.textContent = texto;
};

const contarFiltrosActivos = () => Object.values(filtros).filter(v => v).length;

const limpiarTextoOpcion = texto => texto.replace(/\s+/g, " ").trim();

const getBtnTextoPorValor = (menuId, valor) => {
  const opcion = Array.from($(menuId)?.querySelectorAll(".btn-filtro-opcion") || [])
    .find(btn => (btn.id || "") === valor);

  return opcion ? limpiarTextoOpcion(opcion.textContent) : null;
};

const sincronizarBotonesConFiltros = () => {
  filtroMenus.forEach(([btnId, menuId, filtroKey]) => {
    const texto = getBtnTextoPorValor(menuId, filtros[filtroKey]);
    if (texto) {
      actualizarBoton(btnId, texto);
    } else {
      // Usar primera opción del menú cuando el filtro está vacío
      const primeraOpcion = $(menuId)?.querySelector(".btn-filtro-opcion");
      if (primeraOpcion) {
        actualizarBoton(btnId, limpiarTextoOpcion(primeraOpcion.textContent));
      }
    }
  });
};

const getPaginaUrl = () => {
  const params = new URLSearchParams(window.location.search);
  const page = Number(params.get("p") || 1);
  return Number.isFinite(page) && page > 0 ? page : 1;
};

const urlTieneFiltros = () => {
  const params = new URLSearchParams(window.location.search);
  return filtroKeys.some(key => params.has(key) && params.get(key));
};

const cargarFiltrosDesdeUrl = () => {
  const params = new URLSearchParams(window.location.search);

  filtroKeys.forEach(key => {
    filtros[key] = params.get(key) || "";
  });

  sincronizarBotonesConFiltros();
  actualizarContador();
};

const actualizarUrlFiltros = (pagina = paginaActual, reemplazar = false) => {
  const params = new URLSearchParams();
  const pathname = window.location.pathname;
  const estaEnIndex = pathname.endsWith("index.html") || pathname === "/" || pathname === "";

  Object.entries(filtros).forEach(([key, value]) => {
    if (value) params.set(key, value);
  });

  if (pagina > 1) params.set("p", pagina);

  const query = params.toString();
  const nuevaUrl = estaEnIndex
    ? (query ? `?DirectorioJK&${query}` : "?DirectorioJK")
    : (query ? `?${query}` : "?DirectorioJK");
  const metodo = reemplazar ? "replaceState" : "pushState";

  if (window.location.search !== nuevaUrl) {
    history[metodo]({}, "", nuevaUrl);
  }
};

const actualizarContador = () => {
  actualizarHeaderGenero();
  const btn = $('btn-filtrar');
  if (!btn) return;
  const total = contarFiltrosActivos();
  btn.textContent = total > 0 ? `FILTRAR (${total})` : "FILTRAR";
};

// Refleja el género activo en el encabezado: cambia "Directorio de JKAnime"
// por el nombre del género y el icono (svg-header + icono dinámico morph)
// por su emoji (último token del botón).
const actualizarHeaderGenero = () => {
  const titulo = document.querySelector('#DirectorioJK .section-title');
  const svg = document.querySelector('#DirectorioJK .svg-header');
  const iconoDynamico = document.querySelector('.dynamic-header-icon');
  const emojiEl = $('header-directorio-emoji-jk');
  if (!titulo || !svg || !emojiEl) return;

  const opcion = filtros.genero
    ? document.querySelector(`#filtro-genero .btn-filtro-opcion#${CSS.escape(filtros.genero)}`)
    : null;

  const tokens = opcion ? opcion.textContent.trim().split(/\s+/) : [];
  const ultimo = tokens[tokens.length - 1] || '';
  const tieneEmoji = tokens.length > 1 && !/[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/.test(ultimo);
  const mostrarEmoji = !!(opcion && tieneEmoji);

  iconoDynamico?.classList.toggle('hidden', mostrarEmoji);
  svg.classList.toggle('hidden', mostrarEmoji);
  emojiEl.classList.toggle('hidden', !mostrarEmoji);
  emojiEl.textContent = mostrarEmoji ? ultimo : '';

  if (!mostrarEmoji) {
    titulo.textContent = 'Directorio de JKAnime';
    return;
  }
  titulo.textContent = tokens.slice(0, -1).join(' ');
};

// Al volver a la sección, index.js vuelve a mostrar el icono dinámico;
// hay que reaplicar el emoji del género si sigue seleccionado.
const sectionDirectorioJK = document.getElementById('DirectorioJK');
if (sectionDirectorioJK) {
  new MutationObserver(() => {
    if (!sectionDirectorioJK.classList.contains('hidden')) actualizarHeaderGenero();
  }).observe(sectionDirectorioJK, { attributes: true, attributeFilter: ['class'] });
}

const toggleMenu = (btnId, menuId) => {
  const btn = $(btnId);
  const menu = $(menuId);
  if (!btn || !menu) return;

  btn.addEventListener("click", () => menu.classList.toggle("active"));
  document.addEventListener("click", e => {
    if (!menu.contains(e.target) && !btn.contains(e.target)) {
      menu.classList.remove("active");
    }
  });
};

const bindOpciones = (menuId, filtroKey, btnId) => {
  $(menuId)?.querySelectorAll(".btn-filtro-opcion").forEach(btn => {
    btn.addEventListener("click", () => {
      filtros[filtroKey] = btn.id || "";
      actualizarBoton(btnId, btn.textContent.trim());
      $(menuId).classList.remove("active");
      paginaActual = 1;
      actualizarContador();
      actualizarUrlFiltros(1, true);
    });
  });
};

const aplicarFiltros = async (pagina = 1, usarCache = false) => {
  paginaActual = pagina;
  actualizarUrlFiltros(pagina, usarCache);

  const cleanFilters = Object.fromEntries(
    Object.entries(filtros).filter(([_, v]) => v)
  );

  const params = new URLSearchParams({
    source: "jkanime",
    ...cleanFilters,
    p: paginaActual
  }).toString();

  if (usarCache) {

    let cache = null;

    try {
      const raw = localStorage.getItem(CACHE_KEY);

      if (raw) {
        cache = JSON.parse(raw);

        totalPaginas = Number(cache.PaginasTotales || 1);

        renderAnime(cache.animes);
        renderPagination();
        actualizarPaginaUI();
        actualizarFiltrosSeleccionados();
      }
    } catch (e) {
      console.error("Error leyendo cache", e);
    }

    try {

      const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/browse?${params}`);
      const data = await res.json();

      if (cache && JSON.stringify(cache) === JSON.stringify(data)) {
        return;
      }

      totalPaginas = Number(data.PaginasTotales || 1);

      renderAnime(data.animes);
      renderPagination();
      actualizarPaginaUI();
      actualizarFiltrosSeleccionados();

      localStorage.setItem(CACHE_KEY, JSON.stringify(data));

      window.scrollTo({ top: 0, behavior: 'smooth' });
      document.querySelector('#filtrosjk').classList.remove('mobile-active');
    } catch (err) {
      console.error(err);
    }

    return;
  }

  try {
    const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/browse?source=jkanime&${params}`);
    const data = await res.json();

    totalPaginas = Number(data.PaginasTotales || 1);

    renderAnime(data.animes);
    renderPagination();
    actualizarPaginaUI();
    actualizarFiltrosSeleccionados();
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.querySelector('#filtrosjk').classList.remove('mobile-active');
  } catch (err) {
    console.error("Error al obtener datos:", err);
  }
};

const initFiltros = () => {
  filtroMenus.forEach(([btnId, menuId, filtroKey]) => {
    toggleMenu(btnId, menuId);
    bindOpciones(menuId, filtroKey, btnId);
  });

  $('btn-filtrar')?.addEventListener("click", () => aplicarFiltros(1));
  $('btn-aleatorio')?.addEventListener("click", () => {
    const randomPage = Math.floor(Math.random() * totalPaginas) + 1;
    aplicarFiltros(randomPage);
  });
  actualizarContador();
  cargarFiltrosDesdeUrl();
  const paginaInicial = getPaginaUrl();
  
  // Petición inicial al cargar la página
  aplicarFiltros(paginaInicial, !urlTieneFiltros() && paginaInicial === 1); 
};

const actualizarPaginaUI = () => {
  const span = $('Num-pag');
  if (span) span.textContent = `Página: ${paginaActual} / ${totalPaginas}`;
};

const renderPagination = () => {
  const c = $('pagination-directorio');
  if (!c) return;
  c.innerHTML = "";

  for (let i = 1; i <= totalPaginas; i++) {
    const btn = document.createElement("button");
    btn.textContent = i;
    btn.className = "page-button";

    if (i === paginaActual) {
      btn.classList.add("active");
    }

    btn.onclick = () => {
      paginaActual = i;
      aplicarFiltros(i);
      renderPagination(); 
    };

    c.appendChild(btn);
  }

requestAnimationFrame(() => {
  const active = c.querySelector(".page-button.active");
  if (!active) return;

  const left =
    active.getBoundingClientRect().left -
    c.getBoundingClientRect().left +
    c.scrollLeft -
    (c.clientWidth - active.offsetWidth) / 2;

  c.scrollTo({
    left,
    behavior: "smooth"
  });
});
};

const renderAnime = (animes) => {
  const c = $('contenedor-animes');
  if (!c) return;
  c.innerHTML = "";
  
  if (!animes || animes.length === 0) {
    c.innerHTML = "<p class='span-carga'>No se encontraron resultados.</p>";
    return;
  }

  const cards = [];
  animes.forEach(a => {
    const card = crearAnimeCard(a, { variant: 'jk' });
    c.appendChild(card);
    cards.push(card);
  });

  observerAnimeCards(cards);
};

const actualizarFiltrosSeleccionados = () => {
  const c = $('filtrosseleccionados');
  if (!c) return;
  
  const filtrosActivos = Object.entries(filtros).filter(([key, v]) => v && key !== 'genero');
  
  if (filtrosActivos.length === 0) {
    c.textContent = "";
    return;
  }
  
  c.innerHTML = "";
  
  filtrosActivos.forEach(([key, value]) => {
    const tag = document.createElement("span");
    tag.className = "filtro-activo";
    tag.textContent = `${key}: ${value}`;
    
    const btnClose = document.createElement("button");
    btnClose.textContent = "×";
    btnClose.onclick = () => {
      filtros[key] = "";
      sincronizarBotonesConFiltros();
      actualizarFiltrosSeleccionados();
      actualizarContador();
      actualizarUrlFiltros(1, true);
      aplicarFiltros(1);
    };
    
    tag.appendChild(btnClose);
    c.appendChild(tag);
  });
};

const setLayout = type => {
  const c = $('contenedor-animes');
  if (!c) return;
  c.classList.remove("layout1", "layout2", "layout3");
  c.classList.add(type);

  localStorage.setItem('layout-activo', type);

  ['layout1', 'layout2', 'layout3'].forEach(id => {
    const btn = $(id);
    if (btn) {
      btn.classList.remove("active");
      if (id === type) btn.classList.add("active");
    }
  });


};

['layout1', 'layout2', 'layout3'].forEach(id => {
  const btn = $(id);
  if (btn) btn.onclick = () => setLayout(id);
});

const savedLayout = localStorage.getItem('layout-activo') || 'layout1';
setLayout(savedLayout);

// Inicializamos todo inmediatamente en lugar de esperar al DOMContentLoaded
initFiltros();

document.querySelector('#btnfiltrosjk').addEventListener('click', function() {
    document.querySelector('#filtrosjk').classList.toggle('mobile-active');
});

// Flechas de la paginación: mismo patrón que los botones de "Continuar Viendo"
const paginacionEl = $('pagination-directorio');
const paginacionWrapper = paginacionEl?.closest('.pagination-wrapper');
const actualizarBotonesPaginacion = () => {
  const hayPaginas = !!paginacionEl?.children.length;
  paginacionWrapper?.querySelectorAll('.scroll-btn').forEach(btn => {
    btn.hidden = !hayPaginas;
  });
};
['prev', 'next'].forEach(dir => {
  const btn = paginacionWrapper?.querySelector(`.paginacion-scroll-${dir}`);
  if (btn && paginacionEl) btn.onclick = () => scrollFilaUnaTarjeta(paginacionEl, dir);
});
if (paginacionEl) new MutationObserver(actualizarBotonesPaginacion).observe(paginacionEl, { childList: true });
actualizarBotonesPaginacion();
attachWheelScrollHorizontal(paginacionEl);