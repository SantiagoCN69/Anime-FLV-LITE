// Store compartido del progreso de capítulos (caps-vistos).
//
// Fuente de verdad en memoria para la SPA: anime.js, ver.js e index.js
// leen y escriben a través de aquí, así ningún módulo trabaja con una
// copia vieja del estado. Las escrituras actualizan la memoria de forma
// optimista ANTES de ir a Firestore, con lo que la navegación anime -> ver
// ya ve el capítulo marcado sin esperar la confirmación del servidor.
//
// Además cada cambio se refleja en un "espejo" de localStorage
// (az:vistos:{uid}:{animeId}) que permite pintar al instante tras una
// recarga completa (anime.html -> ver.html) y conserva las operaciones
// que quedaron sin confirmar para reintentarlas en la próxima carga.

import { doc, getDoc, setDoc, deleteDoc, serverTimestamp, arrayUnion, runTransaction } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { auth, db } from "./firebase-login.js";

// stores: `${uid}|${animeId}` -> { uid, animeId, vistos:Set, estado, promesa }
//   estado: 'semilla' (hay espejo local, fetch en curso/reintentable),
//           'cargando', 'listo', 'error'
const stores = new Map();
// oyentes por animeId (un navegador = un usuario, no hace falta clavear por uid)
const oyentes = new Map();
// Escrituras en cola por anime para que toggles rápidos no se pisen
const colaEscrituras = new Map();
// Operaciones pendientes de confirmar por clave, por episodio
// (sobreviven a un unload si el setDoc no llegó a resolverse)
const pendientesMemoria = new Map();

const PREFIJO_ESPEJO = 'az:vistos:';
const EVENTO_CAMBIO = 'progreso-vistos-cambio';
// Una operación pendiente más vieja que esto se considera obsoleta y no
// se reintenta (el usuario pudo haber cambiado de opinión en otra sesión).
const TTL_PENDIENTE = 30 * 60 * 1000;

function clave(uid, animeId) {
  return `${uid}|${animeId}`;
}

function uidActual(userOverride) {
  const uid = userOverride || auth.currentUser?.uid || localStorage.getItem('userID');
  return uid && uid !== 'null' ? uid : null;
}

function leerEspejo(uid, animeId) {
  try {
    const datos = JSON.parse(localStorage.getItem(`${PREFIJO_ESPEJO}${uid}:${animeId}`) || 'null');
    if (!datos || !Array.isArray(datos.v)) return null;
    return datos;
  } catch {
    return null;
  }
}

function pendietesDeEspejo(espejo) {
  return Array.isArray(espejo?.pend) ? espejo.pend : [];
}

function escribirEspejo(entry) {
  try {
    const pend = pendientesMemoria.get(clave(entry.uid, entry.animeId));
    const pendArr = pend ? [...pend.entries()].map(([ep, p]) => ({ ep, visto: p.visto, ts: p.ts })) : [];
    localStorage.setItem(`${PREFIJO_ESPEJO}${entry.uid}:${entry.animeId}`, JSON.stringify({
      v: [...entry.vistos],
      t: Date.now(),
      pend: pendArr
    }));
    // La poda recorre todo localStorage: se hace solo en ~5% de las
    // escrituras para no pagar ese coste en cada toggle.
    if (Math.random() < 0.05) podarEspejos(entry.uid);
  } catch {
    // localStorage lleno o no disponible: la memoria sigue funcionando.
  }
}

// Los espejos se acumulan por anime visitado; se conservan los 30 más
// recientes por usuario para no crecer sin límite.
function podarEspejos(uid) {
  if (!uid) return;
  try {
    const prefijo = `${PREFIJO_ESPEJO}${uid}:`;
    const claves = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(prefijo)) {
        try {
          const d = JSON.parse(localStorage.getItem(k));
          claves.push({ k, t: Number(d?.t) || 0 });
        } catch {
          localStorage.removeItem(k);
        }
      }
    }
    if (claves.length <= 30) return;
    claves.sort((a, b) => b.t - a.t);
    claves.slice(30).forEach(({ k }) => localStorage.removeItem(k));
  } catch {
    // Sin acceso a storage: se omite la limpieza.
  }
}

// --- Progreso sin sesión ---
// Cuando no hay uid el progreso vive solo en localStorage, una clave por
// anime: `az:vistos-anon:{animeId}` -> {v:[...], t, titulo?, portada?}.
// No toca Firestore ni el espejo por usuario; si luego hay sesión, el
// flujo con uid sigue igual y estas marcas quedan como respaldo local.
const PREFIJO_ANON = 'az:vistos-anon:';

function leerVistosAnonimos(animeId) {
  try {
    const datos = JSON.parse(localStorage.getItem(`${PREFIJO_ANON}${animeId}`) || 'null');
    if (!datos || !Array.isArray(datos.v)) return { lista: [], crudo: null };
    return { lista: datos.v.map(String), crudo: datos };
  } catch {
    return { lista: [], crudo: null };
  }
}

// Todas las marcas anónimas del navegador (para "continuar viendo" de index).
export function listarVistosAnonimos() {
  const items = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const clave = localStorage.key(i);
      if (!clave || !clave.startsWith(PREFIJO_ANON)) continue;
      const animeId = clave.slice(PREFIJO_ANON.length);
      const { lista, crudo } = leerVistosAnonimos(animeId);
      if (!lista.length) continue;
      items.push({
        animeId,
        vistos: lista,
        titulo: crudo?.titulo || null,
        portada: crudo?.portada || null,
        t: Number(crudo?.t) || 0
      });
    }
  } catch {
    // Sin acceso a storage no hay marcas anónimas.
  }
  return items;
}

export function obtenerVistosAnonimos(animeId) {
  return leerVistosAnonimos(animeId).lista;
}

function escribirVistosAnonimos(animeId, vistos, meta = {}) {
  try {
    const previo = leerVistosAnonimos(animeId).crudo || {};
    localStorage.setItem(`${PREFIJO_ANON}${animeId}`, JSON.stringify({
      v: [...vistos],
      t: Date.now(),
      titulo: meta.titulo ?? previo.titulo,
      portada: meta.portada ?? previo.portada
    }));
  } catch {
    // localStorage lleno o no disponible.
  }
}

// Reemplazo completo de la lista (p. ej. limpieza de caps que ya no existen).
export function guardarVistosAnonimos(animeId, vistos, meta = {}) {
  const lista = [...new Set((vistos || []).map(String))];
  escribirVistosAnonimos(animeId, lista, meta);
  notificar({ animeId, vistos: new Set(lista) });
  return lista;
}

function notificar(entry) {
  // El evento global se emite siempre: el sidebar y otras páginas lo
  // escuchan aunque este módulo no tenga oyentes suscritos.
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(EVENTO_CAMBIO, { detail: { animeId: entry.animeId } }));
  }
  const fns = oyentes.get(entry.animeId);
  if (!fns) return;
  const lista = [...entry.vistos];
  fns.forEach(fn => {
    try { fn(lista); } catch (e) { console.error('[progreso] error en oyente', e); }
  });
}

function asegurarEntrada(uid, animeId) {
  const key = clave(uid, animeId);
  let entry = stores.get(key);
  if (!entry) {
    const espejo = leerEspejo(uid, animeId);
    entry = {
      uid,
      animeId,
      vistos: new Set((espejo?.v || []).map(String)),
      estado: espejo?.v ? 'semilla' : 'cargando',
      promesa: null
    };
    stores.set(key, entry);
    // Las operaciones pendientes del espejo pasan a memoria para que el
    // fetch las reconcilie si el write murió con la página anterior.
    const pend = pendietesDeEspejo(espejo);
    if (pend.length) {
      const mapa = new Map();
      pend.forEach(p => {
        if (p && p.ep != null && Date.now() - (Number(p.ts) || 0) < TTL_PENDIENTE) {
          mapa.set(String(p.ep), { visto: !!p.visto, ts: Number(p.ts) || Date.now() });
        }
      });
      if (mapa.size) pendientesMemoria.set(key, mapa);
    }
  }
  return entry;
}

async function cargarDesdeFirestore(entry) {
  const key = clave(entry.uid, entry.animeId);
  try {
    await auth.authStateReady();
    const ref = doc(db, 'usuarios', entry.uid, 'caps-vistos', entry.animeId);
    const snap = await getDoc(ref);
    const base = snap.exists() ? (snap.data().episodiosVistos || []).map(String) : [];

    entry.vistos = new Set(base);
    entry.estado = 'listo';
    entry.ultimoIntentoFallido = 0;

    // Reconciliar operaciones que quedaron pendientes (p. ej. la página
    // se cerró antes de que Firestore confirmara el setDoc).
    const pend = pendientesMemoria.get(key);
    const reintentos = [];
    if (pend) {
      const ahora = Date.now();
      for (const [ep, p] of pend) {
        if (ahora - p.ts > TTL_PENDIENTE) { pend.delete(ep); continue; }
        const falta = p.visto ? !entry.vistos.has(ep) : entry.vistos.has(ep);
        if (falta) {
          if (p.visto) entry.vistos.add(ep); else entry.vistos.delete(ep);
          reintentos.push({ ep, visto: p.visto });
        } else {
          pend.delete(ep);
        }
      }
      if (!pend.size) pendientesMemoria.delete(key);
    }

    escribirEspejo(entry);
    notificar(entry);

    // Reaplicar en Firestore lo que el servidor no tiene. Son writes
    // idempotentes (arrayUnion / transacción), así que repetir es seguro.
    reintentos.forEach(({ ep, visto }) => {
      fijarVisto(entry.animeId, ep, visto, { user: entry.uid })
        .catch(e => console.warn('[progreso] reintento de escritura falló', e));
    });

    return [...entry.vistos];
  } catch (error) {
    console.error('[progreso] Error al leer caps-vistos:', error);
    // Con semilla local se devuelve esa; sin ella se marca error para
    // que el próximo acceso reintente.
    entry.estado = entry.vistos.size ? 'semilla' : 'error';
    entry.ultimoIntentoFallido = Date.now();
    return null;
  }
}

function iniciarCarga(entry) {
  if (!entry.promesa) {
    entry.promesa = cargarDesdeFirestore(entry).finally(() => { entry.promesa = null; });
  }
  return entry.promesa;
}

// Tras un fallo no se reintenta más de una vez cada 30s: evita martillear
// Firestore cuando el dispositivo está offline y la UI pide el estado
// repetidamente (filtros, paginación, re-renders).
const BACKOFF_ERROR_MS = 30000;
function convieneReintentar(entry) {
  return !entry.ultimoIntentoFallido || Date.now() - entry.ultimoIntentoFallido > BACKOFF_ERROR_MS;
}

/**
 * Devuelve los capítulos vistos como array de strings.
 * - 'listo' en memoria: retorno inmediato, sin tocar Firestore.
 * - 'semilla': devuelve el espejo local al instante y reconcilia en
 *   segundo plano (los oyentes reciben el resultado real al llegar).
 * - Sin datos: una sola lectura de Firestore por usuario/anime/sesión.
 * Retorna null solo si no hay datos locales y la lectura falla.
 */
export async function obtenerVistos(animeId, userOverride) {
  const uid = uidActual(userOverride);
  if (!animeId) return [];
  // Sin sesión: el progreso anónimo vive en localStorage.
  if (!uid) return obtenerVistosAnonimos(animeId);
  const entry = asegurarEntrada(uid, animeId);

  if (entry.estado === 'listo') return [...entry.vistos];
  if (entry.estado === 'semilla') {
    // Devuelve el espejo al instante y reconcilia en background; el
    // reintento tras un fallo respeta el backoff para no spamear.
    if (convieneReintentar(entry)) iniciarCarga(entry);
    return [...entry.vistos];
  }
  if (entry.estado === 'error' && !convieneReintentar(entry)) return null;
  return iniciarCarga(entry);
}

/**
 * Fija el estado visto/no-visto de un capítulo.
 * Actualiza la caché compartida de forma optimista, persiste en
 * localStorage y luego confirma en Firestore. Si Firestore falla se
 * revierte la caché y la función rechaza (el llamador revierte su UI).
 *
 * opciones:
 *   user            uid alternativo (por defecto auth.currentUser/localStorage)
 *   titulo/portada  metadatos del doc caps-vistos
 *   extrasVistos    (nuevosVistos: string[]) => objeto extra para el setDoc
 *                   (p. ej. { esFinalizadoPorVistos }) — solo en alta
 */
export function fijarVisto(animeId, episodio, visto, opciones = {}) {
  const uid = uidActual(opciones.user);
  const ep = String(episodio);
  if (!animeId || !ep) return Promise.reject(new Error('fijarVisto: datos insuficientes'));

  // Sin sesión: escritura local simple, sin Firestore ni cola de escritura.
  if (!uid) {
    const set = new Set(leerVistosAnonimos(animeId).lista);
    if (visto) set.add(ep); else set.delete(ep);
    const nueva = [...set];
    escribirVistosAnonimos(animeId, nueva, opciones);
    notificar({ animeId, vistos: set });
    return Promise.resolve(nueva);
  }

  const key = clave(uid, animeId);
  // Serializa escrituras del mismo anime: dos toggles rápidos no pueden
  // leer/escribir el documento a la vez.
  const anterior = colaEscrituras.get(key) || Promise.resolve();
  const promesa = anterior.then(() => ejecutarFijado(uid, animeId, key, ep, visto, opciones));
  colaEscrituras.set(key, promesa.catch(() => {}));
  return promesa;
}

async function ejecutarFijado(uid, animeId, key, ep, visto, opciones) {
  const entry = asegurarEntrada(uid, animeId);
  // Si la entrada aún no está lista se espera la carga única; si la
  // lectura falla no hay base confiable y se aborta (UI revierte).
  if (entry.estado !== 'listo') {
    if (entry.estado === 'error' && !convieneReintentar(entry)) {
      throw new Error('Progreso no disponible (sin conexión)');
    }
    const resultado = await iniciarCarga(entry);
    if (resultado === null && entry.estado === 'error' && !entry.vistos.size) {
      throw new Error('No se pudo cargar el progreso del anime');
    }
  }

  const antes = new Set(entry.vistos);
  if (visto) entry.vistos.add(ep); else entry.vistos.delete(ep);
  const cambio = antes.size !== entry.vistos.size || [...antes].some(x => !entry.vistos.has(x));
  if (cambio) {
    escribirEspejo(entry);
    notificar(entry);
  }

  // Registrar operación pendiente: si la página muere antes de la
  // confirmación, la próxima carga la reintenta.
  let mapa = pendientesMemoria.get(key);
  if (!mapa) { mapa = new Map(); pendientesMemoria.set(key, mapa); }
  mapa.set(ep, { visto, ts: Date.now() });
  escribirEspejo(entry);

  const ref = doc(db, 'usuarios', uid, 'caps-vistos', animeId);
  try {
    if (visto) {
      const nuevos = [...entry.vistos];
      const extras = typeof opciones.extrasVistos === 'function'
        ? opciones.extrasVistos(nuevos)
        : {};
      await setDoc(ref, {
        // Firestore rechaza campos undefined: solo se incluyen si el
        // llamador los proveyó (anime.js no siempre tiene portada).
        ...(opciones.titulo !== undefined ? { titulo: opciones.titulo } : {}),
        ...(opciones.portada !== undefined ? { portada: opciones.portada } : {}),
        fechaAgregado: serverTimestamp(),
        episodiosVistos: arrayUnion(ep),
        ...extras
      }, { merge: true });
    } else {
      await runTransaction(db, async transaction => {
        const snap = await transaction.get(ref);
        if (!snap.exists()) return;

        const restantes = (snap.data().episodiosVistos || [])
          .map(String)
          .filter(numero => numero !== ep);

        if (restantes.length === 0) {
          transaction.delete(ref);
          return;
        }

        transaction.set(ref, {
          ...(opciones.titulo !== undefined ? { titulo: opciones.titulo } : {}),
          ...(opciones.portada !== undefined ? { portada: opciones.portada } : {}),
          fechaAgregado: serverTimestamp(),
          episodiosVistos: restantes,
          esFinalizadoPorVistos: false
        }, { merge: true });
      });
    }

    const mapaPend = pendientesMemoria.get(key);
    if (mapaPend) {
      mapaPend.delete(ep);
      if (!mapaPend.size) pendientesMemoria.delete(key);
    }
    escribirEspejo(entry);
    notificar(entry);
    return [...entry.vistos];
  } catch (error) {
    console.error('[progreso] fijarVisto falló:', error);
    // Revertir la caché al estado previo al intento.
    entry.vistos = antes;
    const mapaPend = pendientesMemoria.get(key);
    if (mapaPend) {
      mapaPend.delete(ep);
      if (!mapaPend.size) pendientesMemoria.delete(key);
    }
    escribirEspejo(entry);
    notificar(entry);
    throw error;
  }
}

/**
 * Borra todo el progreso de un anime (todos los caps vistos).
 * Devuelve el array de episodios que estaban vistos, para poder
 * restaurarlo con restaurarProgreso (botón "Deshacer" del menú).
 */
export async function limpiarProgreso(animeId, opciones = {}) {
  const uid = uidActual(opciones.user);
  if (!animeId) return Promise.reject(new Error('limpiarProgreso: falta animeId'));

  // Sin sesión: el progreso anónimo vive en localStorage.
  if (!uid) {
    const { lista } = leerVistosAnonimos(animeId);
    try { localStorage.removeItem(`${PREFIJO_ANON}${animeId}`); } catch { /* sin storage */ }
    notificar({ animeId, vistos: new Set() });
    return lista;
  }

  const key = clave(uid, animeId);
  const entry = asegurarEntrada(uid, animeId);

  // Si la entrada aún no está lista se espera la carga en curso (o se
  // dispara una): el borrado y la lista devuelta deben reflejar el
  // estado real, no solo el espejo local.
  if (entry.estado !== 'listo') {
    const carga = entry.promesa || iniciarCarga(entry);
    try { await carga; } catch { /* se sigue con lo que haya */ }
  }

  const anteriores = [...entry.vistos];
  entry.vistos = new Set();
  pendientesMemoria.delete(key);
  escribirEspejo(entry);
  notificar(entry);

  try {
    await deleteDoc(doc(db, 'usuarios', uid, 'caps-vistos', animeId));
    entry.estado = 'listo';
    return anteriores;
  } catch (error) {
    console.error('[progreso] limpiarProgreso falló:', error);
    // Revertir la memoria al estado previo al intento.
    entry.vistos = new Set(anteriores);
    escribirEspejo(entry);
    notificar(entry);
    throw error;
  }
}

/**
 * Restaura una lista completa de episodios vistos (deshacer de
 * limpiarProgreso). Se fusiona con lo que haya en memoria por si el
 * usuario marcó algo nuevo mientras el aviso estaba visible.
 */
export async function restaurarProgreso(animeId, vistos, opciones = {}) {
  const uid = uidActual(opciones.user);
  if (!animeId) return Promise.reject(new Error('restaurarProgreso: falta animeId'));

  const pedidos = [...new Set((vistos || []).map(String).filter(Boolean))];

  if (!uid) {
    if (!pedidos.length) {
      try { localStorage.removeItem(`${PREFIJO_ANON}${animeId}`); } catch { /* sin storage */ }
      notificar({ animeId, vistos: new Set() });
      return [];
    }
    escribirVistosAnonimos(animeId, pedidos, opciones);
    notificar({ animeId, vistos: new Set(pedidos) });
    return pedidos;
  }

  const key = clave(uid, animeId);
  const entry = asegurarEntrada(uid, animeId);
  if (entry.estado !== 'listo') {
    const carga = entry.promesa || iniciarCarga(entry);
    try { await carga; } catch { /* se sigue con lo que haya */ }
  }

  const antes = new Set(entry.vistos);
  const fusion = [...new Set([...pedidos, ...antes])];
  entry.vistos = new Set(fusion);
  pendientesMemoria.delete(key);
  escribirEspejo(entry);
  notificar(entry);

  const ref = doc(db, 'usuarios', uid, 'caps-vistos', animeId);
  try {
    await setDoc(ref, {
      ...(opciones.titulo !== undefined ? { titulo: opciones.titulo } : {}),
      ...(opciones.portada !== undefined ? { portada: opciones.portada } : {}),
      fechaAgregado: serverTimestamp(),
      episodiosVistos: fusion,
      esFinalizadoPorVistos: false
    }, { merge: true });
    entry.estado = 'listo';
    escribirEspejo(entry);
    return fusion;
  } catch (error) {
    console.error('[progreso] restaurarProgreso falló:', error);
    entry.vistos = antes;
    escribirEspejo(entry);
    notificar(entry);
    throw error;
  }
}

/**
 * Suscribe un callback a los cambios del progreso de un anime.
 * fn(vistos: string[]) se llama tras cada carga, escritura confirmada,
 * actualización optimista o reversión.
 */
export function suscribirVistos(animeId, fn) {
  if (!animeId || typeof fn !== 'function') return;
  let set = oyentes.get(animeId);
  if (!set) { set = new Set(); oyentes.set(animeId, set); }
  set.add(fn);
}

export function desuscribirVistos(animeId, fn) {
  const set = oyentes.get(animeId);
  if (!set) return;
  set.delete(fn);
  if (!set.size) oyentes.delete(animeId);
}
