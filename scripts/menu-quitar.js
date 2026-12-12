// ============================================================================
// MENÚ CONTEXTUAL DE TARJETAS (.menu-quitar)
// ============================================================================
// Clic derecho (ratón/trackpad) o pulsación larga (táctil) sobre las
// tarjetas de "Continuar viendo" (grid del inicio y sidebar), de
// "Historial" y de las listas del usuario (Viendo/Visto/Pendiente/
// Favoritos) abre una hoja
// inferior (.hoja) con el título del anime y la acción correspondiente.
//
// - Continuar viendo: "Eliminar episodios vistos" borra todo el progreso
//   del anime (progreso.js), así deja de aparecer en la sección.
// - Historial: "Quitar del historial" borra la clave anime_<id> de
//   localStorage (la caché de visitas) y recarga la sección.
// - Listas: "Quitar de X" saca el anime de ese estado/favoritos
//   (estados.js), que es donde viven esas pestañas.
//
// Todas las acciones muestran un aviso "Quitado de …" con Deshacer que
// revierte la operación (restaurarProgreso / restaurar la clave /
// fijarEstado / fijarFavorito). Los eventos progreso-vistos-cambio y
// estados-listas-cambio que ya escuchan index.js y lista.js se encargan
// de repintar las secciones.

import { limpiarProgreso, restaurarProgreso } from './progreso.js';
import { fijarEstado, fijarFavorito } from './estados.js';
import { mostrarFondoHoja, ocultarFondoHoja } from './utils.js';
import { cargarhistorial } from './index.js';

const NOMBRES_LISTA = {
  viendo: 'Viendo',
  visto: 'Visto',
  pendiente: 'Pendiente',
  favoritos: 'Favoritos',
};

const TIEMPO_ANTI_REAPERTURA_MS = 800;
const UMBRAL_PULSACION_LARGA_MS = 550;
const UMBRAL_MOVIMIENTO_PX = 10;
const DURACION_TOAST_MS = 6000;

// Resuelve la tarjeta bajo el puntero y el contexto al que pertenece.
// Devuelve null si el objetivo no es una tarjeta gestionable.
function contextoDe(target) {
  const card = target.closest?.('.anime-card, .btn-siguiente-episodio');
  if (!card || !card.dataset.id) return null;
  if (card.classList.contains('carga') || card.classList.contains('sin-link')) return null;

  if (card.closest('#section-ultimos-caps-viendo') || card.closest('#ultimos-caps-viendo')) {
    return { tipo: 'continuar', card, id: card.dataset.id };
  }

  // Historial: las tarjetas salen de las claves anime_<id> de
  // localStorage (caché de visitas que escribe anime.js).
  if (card.closest('#historial')) {
    return { tipo: 'historial', card, id: card.dataset.id };
  }

  const panel = card.closest('.lista-panel');
  if (panel?.closest('#Lista')) {
    const nombre = NOMBRES_LISTA[panel.dataset.panel];
    if (nombre) return { tipo: 'lista', clave: panel.dataset.panel, nombre, card, id: card.dataset.id };
  }
  return null;
}

function tituloDe(card) {
  return card.querySelector('strong, .texto-2-lineas')?.textContent?.trim()
    || card.querySelector('img')?.alt?.trim()
    || 'Anime';
}

function portadaDe(card) {
  return card.querySelector('img')?.getAttribute('src') || undefined;
}

function subtituloVistos(card) {
  const vistos = card.dataset.vistos;
  const total = card.dataset.total;
  if (vistos == null || vistos === '' || !total) return '';
  return `${vistos}/${total} episodios vistos`;
}

// ---------- Hoja ----------

let hoja = null;
let tituloEl = null;
let subEl = null;
let accionEl = null;
let ctxActual = null;
// La pulsación larga táctil también dispara contextmenu en algunos
// navegadores: se usa para no reabrir la hoja sobre la misma tarjeta.
let ultimaApertura = { card: null, ts: 0 };

function construirMenu() {
  hoja = document.createElement('div');
  hoja.className = 'hoja hoja-asa hoja-abajo menu-quitar hidden';
  hoja.setAttribute('role', 'dialog');
  hoja.setAttribute('aria-label', 'Opciones del anime');
  // Misma estructura de clases que el popover de amigos: cabecera con
  // borde inferior y pie de botones neutros; solo el título y el botón
  // de acción llevan clase propia.
  hoja.innerHTML = `
    <div class="hoja-cabeza amigos-popover-cabeza">
      <strong class="menu-quitar-titulo"></strong>
    </div>
    <p class="menu-quitar-sub hidden"></p>
    <div class="menu-quitar-botones amigos-popover-pie">
      <button type="button">Cancelar</button>
      <button type="button" class="menu-quitar-accion"></button>
    </div>`;

  tituloEl = hoja.querySelector('.menu-quitar-titulo');
  subEl = hoja.querySelector('.menu-quitar-sub');
  accionEl = hoja.querySelector('.menu-quitar-accion');

  hoja.querySelector('.menu-quitar-botones button').addEventListener('click', cerrarMenu);
  accionEl.addEventListener('click', ejecutarAccion);

  document.body.appendChild(hoja);
}

function abrirMenu(ctx, x = 0, y = 0) {
  const ahora = Date.now();
  // Mismo destino que la última apertura: cubre el contextmenu que
  // disparan los navegadores tras la pulsación larga, aunque el dedo
  // haya permanecido más de TIEMPO_ANTI_REAPERTURA_MS.
  const yaAbiertaEnEsta = ctxActual?.card === ctx.card
    && hoja && !hoja.classList.contains('hidden');
  if (yaAbiertaEnEsta || (ultimaApertura.card === ctx.card && ahora - ultimaApertura.ts < TIEMPO_ANTI_REAPERTURA_MS)) {
    ultimaApertura = { card: ctx.card, ts: ahora };
    return;
  }
  ultimaApertura = { card: ctx.card, ts: ahora };

  if (!hoja) construirMenu();

  ctxActual = ctx;
  tituloEl.textContent = tituloDe(ctx.card);

  if (ctx.tipo === 'continuar') {
    const sub = subtituloVistos(ctx.card);
    subEl.textContent = sub;
    subEl.classList.toggle('hidden', !sub);
    accionEl.textContent = 'Eliminar episodios vistos';
  } else if (ctx.tipo === 'historial') {
    subEl.classList.add('hidden');
    accionEl.textContent = 'Quitar del historial';
  } else {
    subEl.classList.add('hidden');
    accionEl.textContent = `Quitar de ${ctx.nombre}`;
  }
  accionEl.disabled = false;

  // Fondo tenue compartido (.hoja-fondo): el clic fuera lo cierra.
  mostrarFondoHoja(cerrarMenu);
  // La entrada la da la animación de .menu-quitar (hoja-subir en móvil,
  // aparición junto a la tarjeta en PC), que se reproduce sola al pasar
  // de .hidden a visible.
  hoja.classList.remove('hidden', 'hoja-salir');

  if (window.matchMedia('(min-width: 721px)').matches) {
    // PC: menú contextual en la posición del puntero (como el menú
    // nativo). Si no cabe a la derecha/abajo del cursor se abre hacia
    // el otro lado; siempre con margen de pantalla.
    requestAnimationFrame(() => {
      if (!hoja || hoja.classList.contains('hidden')) return;
      const alto = hoja.offsetHeight;
      const ancho = hoja.offsetWidth;
      let left = x;
      let top = y;
      if (left + ancho > window.innerWidth - 12) left = x - ancho;
      if (top + alto > window.innerHeight - 12) top = y - alto;
      hoja.style.left = `${Math.max(12, left)}px`;
      hoja.style.top = `${Math.max(12, top)}px`;
    });
  } else {
    hoja.style.top = '';
    hoja.style.left = '';
  }
}

function cerrarMenu() {
  if (!hoja || hoja.classList.contains('hidden')) return;
  // El fondo es compartido: solo se oculta si esta hoja lo estaba
  // usando; si no, se quedarían sin overlay el popover o el picker.
  ocultarFondoHoja();
  // Cierre instantáneo, como el popover: sin animación de salida.
  hoja.classList.add('hidden');
  hoja.classList.remove('hoja-salir');
  ctxActual = null;
}

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cerrarMenu();
});

// Clic fuera de la hoja la cierra. En móvil el .hoja-fondo también lo
// hace; en PC (ventana flotante, sin overlay) este listener es el que
// permite cerrarla pulsando fuera, igual que el popover de amigos.
document.addEventListener('click', (e) => {
  if (!hoja || hoja.classList.contains('hidden')) return;
  if (!hoja.contains(e.target)) cerrarMenu();
});

// Como el popover de amigos: al hacer scroll la hoja se cierra para no
// quedar desanclada de la tarjeta/puntero.
window.addEventListener('scroll', cerrarMenu, { capture: true, passive: true });

// ---------- Acciones ----------

async function ejecutarAccion() {
  const ctx = ctxActual;
  if (!ctx) return;

  const { card, id } = ctx;
  const titulo = tituloDe(card);
  const portada = portadaDe(card);
  const textoAccion = accionEl.textContent;

  accionEl.disabled = true;
  accionEl.textContent = 'Un momento…';

  try {
    if (ctx.tipo === 'continuar') {
      // limpiarProgreso devuelve los episodios que había vistos: son
      // exactamente los que restaurarProgreso vuelve a escribir.
      const antes = await limpiarProgreso(id, { titulo, portada });
      cerrarMenu();
      mostrarToastQuitar('Quitado de Continuar viendo', () =>
        restaurarProgreso(id, antes, { titulo, portada }));
    } else if (ctx.tipo === 'historial') {
      // La clave se reconstruye desde el id de la tarjeta: es la misma
      // que escribió anime.js al visitar el anime (anime_<id>).
      const clave = `anime_${id}`;
      const respaldo = localStorage.getItem(clave);
      localStorage.removeItem(clave);
      cerrarMenu();
      mostrarToastQuitar('Quitado del historial', async () => {
        if (respaldo !== null) localStorage.setItem(clave, respaldo);
        await cargarhistorial();
      });
      cargarhistorial().catch((error) =>
        console.error('[menu-quitar] No se pudo recargar el historial:', error));
    } else {
      if (ctx.clave === 'favoritos') {
        await fijarFavorito(id, false);
      } else {
        await fijarEstado(id, null);
      }
      cerrarMenu();
      mostrarToastQuitar(`Quitado de ${ctx.nombre}`, () =>
        ctx.clave === 'favoritos' ? fijarFavorito(id, true) : fijarEstado(id, ctx.clave));
    }
  } catch (error) {
    console.error('[menu-quitar] No se pudo completar la acción:', error);
    accionEl.disabled = false;
    accionEl.textContent = textoAccion;
    mostrarToastQuitar('No se pudo completar la acción', null);
  }
}

// ---------- Aviso "Quitado de …" con Deshacer ----------

let toastEl = null;
let toastTimer = null;

function mostrarToastQuitar(texto, onDeshacer) {
  toastEl?.remove();
  clearTimeout(toastTimer);

  toastEl = document.createElement('div');
  toastEl.className = 'menu-quitar-toast';

  const span = document.createElement('span');
  span.textContent = texto;
  toastEl.appendChild(span);

  if (onDeshacer) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'menu-quitar-toast-deshacer';
    btn.textContent = 'Deshacer';
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        await onDeshacer();
      } catch (error) {
        console.error('[menu-quitar] No se pudo deshacer:', error);
      }
      toastEl?.remove();
      toastEl = null;
    });
    toastEl.appendChild(btn);
  }

  document.body.appendChild(toastEl);
  toastTimer = setTimeout(() => {
    toastEl?.remove();
    toastEl = null;
  }, DURACION_TOAST_MS);
}

// ---------- Disparadores ----------

// Clic derecho (ratón/trackpad): menú contextual nativo sustituido por la hoja.
document.addEventListener('contextmenu', (e) => {
  const ctx = contextoDe(e.target);
  if (!ctx) return;
  e.preventDefault();
  abrirMenu(ctx, e.clientX, e.clientY);
});

// Pulsación larga (táctil): misma hoja que el clic derecho.
let pulsacion = null;
let clickSuprimido = false;

document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') return;
  const ctx = contextoDe(e.target);
  if (!ctx) return;
  pulsacion = {
    ctx,
    x: e.clientX,
    y: e.clientY,
    timer: setTimeout(() => {
      const px = pulsacion.x;
      const py = pulsacion.y;
      pulsacion = null;
      // El pointerup que sigue genera un click sobre el <a> de la
      // tarjeta: se traga una vez en fase de captura para no navegar.
      clickSuprimido = true;
      abrirMenu(ctx, px, py);
    }, UMBRAL_PULSACION_LARGA_MS),
  };
}, { passive: true });

function cancelarPulsacion() {
  if (pulsacion) {
    clearTimeout(pulsacion.timer);
    pulsacion = null;
  }
}

document.addEventListener('pointerup', cancelarPulsacion, { passive: true });
document.addEventListener('pointercancel', cancelarPulsacion, { passive: true });
document.addEventListener('pointermove', (e) => {
  if (!pulsacion) return;
  if (
    Math.abs(e.clientX - pulsacion.x) > UMBRAL_MOVIMIENTO_PX ||
    Math.abs(e.clientY - pulsacion.y) > UMBRAL_MOVIMIENTO_PX
  ) {
    cancelarPulsacion();
  }
}, { passive: true });

// El click a suprimir es el del MISMO gesto de la pulsación larga: se
// produce tras el pointerup y antes de cualquier pointerdown nuevo. Si
// el navegador no lo dispara, el flag quedaría activo y se tragaría el
// siguiente toque real (p. ej. el tap en el overlay): por eso cualquier
// pointerdown nuevo lo invalida.
document.addEventListener('pointerdown', () => {
  clickSuprimido = false;
}, true);

document.addEventListener('click', (e) => {
  if (!clickSuprimido) return;
  clickSuprimido = false;
  e.preventDefault();
  e.stopPropagation();
}, true);
