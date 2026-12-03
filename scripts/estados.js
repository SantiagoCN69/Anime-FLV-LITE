// Store compartido de estados de anime (viendo/pendiente/visto) y favoritos.
//
// Mismo patrón que progreso.js: una sola fuente de verdad en memoria para
// toda la SPA. anime.js lee/escribe por aquí y lista.js se entera por el
// evento 'estados-listas-cambio', así la sección Lista ya no queda con
// datos viejos al volver de una ficha ni hace lecturas constantes:
//
// - La primera lectura por sesión trae los 4 documentos en un solo
//   Promise.all; el resto de la sesión todo sale de memoria.
// - Espejo en localStorage (az:estados:{uid}) para pintar al instante
//   tras una recarga completa y sembrar la memoria antes del fetch.
// - Las escrituras son optimistas (memoria + espejo antes de Firestore),
//   serializadas por usuario y con rollback si el servidor falla.
// - Solo se escribe en los documentos donde la membresía cambió:
//   arrayUnion/arrayRemove con merge, nunca el array completo.

import { doc, getDoc, setDoc, arrayUnion, arrayRemove } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { auth, db } from "./firebase-login.js";

const CLAVES_ESTADO = ['viendo', 'pendiente', 'visto'];
const EVENTO_CAMBIO = 'estados-listas-cambio';
const PREFIJO_ESPEJO = 'az:estados:';
// Tras un error de lectura se reintenta como pronto pasados 30 s.
const TIEMPO_REINTENTO_ERROR = 30000;

// uid -> { mapa, estado, promesa, ultimoError }
//   mapa: {viendo:[], pendiente:[], visto:[], favoritos:[]}
//   estado: 'semilla' (espejo local, fetch en curso), 'cargando', 'listo', 'error'
const tiendas = new Map();
// Escrituras en cola por usuario para que toggles rápidos no se pisen
const colas = new Map();

function uidActual(userOverride) {
  const uid = userOverride || auth.currentUser?.uid || localStorage.getItem('userID');
  return uid && uid !== 'null' ? uid : null;
}

function normalizarMapa(datos) {
  const mapa = { viendo: [], pendiente: [], visto: [], favoritos: [] };
  for (const clave of [...CLAVES_ESTADO, 'favoritos']) {
    const lista = datos?.[clave];
    mapa[clave] = Array.isArray(lista) ? lista.filter(a => a != null) : [];
  }
  return mapa;
}

function leerEspejo(uid) {
  try {
    const datos = JSON.parse(localStorage.getItem(`${PREFIJO_ESPEJO}${uid}`) || 'null');
    return datos ? normalizarMapa(datos) : null;
  } catch {
    return null;
  }
}

function escribirEspejo(uid, mapa) {
  try {
    localStorage.setItem(`${PREFIJO_ESPEJO}${uid}`, JSON.stringify(mapa));
  } catch {
    // Sin localStorage (modo privado) la memoria sigue funcionando.
  }
}

function despachar(uid, tipo) {
  window.dispatchEvent(new CustomEvent(EVENTO_CAMBIO, { detail: { uid, tipo } }));
}

function obtenerTienda(uid) {
  let tienda = tiendas.get(uid);
  if (!tienda) {
    tienda = { mapa: null, estado: 'vacio', promesa: null, ultimoError: 0 };
    tiendas.set(uid, tienda);
  }
  return tienda;
}

async function fetchTienda(uid, tienda) {
  const [viendo, pendiente, visto, favoritos] = await Promise.all([
    getDoc(doc(db, 'usuarios', uid, 'estados', 'viendo')),
    getDoc(doc(db, 'usuarios', uid, 'estados', 'pendiente')),
    getDoc(doc(db, 'usuarios', uid, 'estados', 'visto')),
    getDoc(doc(db, 'usuarios', uid, 'favoritos', 'lista')),
  ]);

  const extraer = snap => (snap.exists() && Array.isArray(snap.data().animes)
    ? snap.data().animes.filter(a => a != null)
    : []);

  tienda.mapa = {
    viendo: extraer(viendo),
    pendiente: extraer(pendiente),
    visto: extraer(visto),
    favoritos: extraer(favoritos),
  };
  tienda.estado = 'listo';
  escribirEspejo(uid, tienda.mapa);
  despachar(uid, 'sincronizado');
  return tienda.mapa;
}

// Devuelve el mapa {viendo,pendiente,visto,favoritos} del usuario.
// Memoria -> espejo localStorage -> Firestore (una sola tanda de 4 getDoc).
export async function asegurarEstados(userOverride) {
  const uid = uidActual(userOverride);
  if (!uid) return null;

  const tienda = obtenerTienda(uid);
  if (tienda.estado === 'listo' || tienda.estado === 'semilla') return tienda.mapa;
  if (tienda.promesa) return tienda.promesa;

  // Error reciente: no martillear Firestore, el espejo ya dio lo que pudo.
  if (tienda.estado === 'error' && Date.now() - tienda.ultimoError < TIEMPO_REINTENTO_ERROR) {
    const espejo = leerEspejo(uid);
    if (espejo) {
      tienda.mapa = espejo;
      tienda.estado = 'semilla';
      return espejo;
    }
    throw new Error('estados: lectura reciente fallida, reintento en 30 s');
  }

  const espejo = leerEspejo(uid);
  if (espejo) {
    // Pintamos con el espejo al instante y refrescamos en segundo plano.
    tienda.mapa = espejo;
    tienda.estado = 'semilla';
    tienda.promesa = fetchTienda(uid, tienda)
      .catch(error => {
        tienda.estado = 'error';
        tienda.ultimoError = Date.now();
        console.error('[estados] Error leyendo listas:', error);
        throw error;
      })
      .finally(() => { tienda.promesa = null; });
    // El llamador recibe el espejo; el fetch corrige en background.
    tienda.promesa.catch(() => {});
    return espejo;
  }

  tienda.estado = 'cargando';
  tienda.promesa = fetchTienda(uid, tienda)
    .catch(error => {
      tienda.estado = 'error';
      tienda.ultimoError = Date.now();
      throw error;
    })
    .finally(() => { tienda.promesa = null; });
  return tienda.promesa;
}

// Lectura síncrona para UI que ya sabe que el store está cargado.
// Devuelve {estado, favorito} o null si aún no hay datos.
export function obtenerEstadoDe(animeId, userOverride) {
  const uid = uidActual(userOverride);
  const tienda = uid && tiendas.get(uid);
  if (!tienda?.mapa) return null;
  return {
    estado: CLAVES_ESTADO.find(k => tienda.mapa[k].includes(animeId)) || null,
    favorito: tienda.mapa.favoritos.includes(animeId),
  };
}

// Aplica la membresía deseada sobre el mapa (usado para optimista y rollback).
function aplicarMembresiaEstado(mapa, animeId, estado) {
  const destino = estado && CLAVES_ESTADO.includes(estado) ? estado : null;
  for (const clave of CLAVES_ESTADO) {
    const tenia = mapa[clave].includes(animeId);
    const quiere = clave === destino;
    if (tenia === quiere) continue;
    mapa[clave] = quiere
      ? [...mapa[clave], animeId]
      : mapa[clave].filter(a => a !== animeId);
  }
}

function encolar(uid, tarea) {
  const anterior = colas.get(uid) || Promise.resolve();
  const siguiente = anterior.then(tarea, tarea);
  colas.set(uid, siguiente.catch(() => {}));
  return siguiente;
}

// Cambia el estado del anime (viendo|pendiente|visto) o lo quita (null).
// Optimista: memoria + espejo + evento antes de ir a Firestore.
export async function fijarEstado(animeId, estado, userOverride) {
  const uid = uidActual(userOverride);
  if (!uid) throw new Error('Sin usuario autenticado');

  const tienda = obtenerTienda(uid);
  const mapa = await asegurarEstados(uid);
  if (!mapa) throw new Error('Sin datos de estados');

  // Snapshot de la membresía previa solo de este anime (para rollback
  // sin pisar cambios posteriores de otras operaciones).
  const previo = Object.fromEntries(
    CLAVES_ESTADO.map(k => [k, mapa[k].includes(animeId)])
  );

  aplicarMembresiaEstado(mapa, animeId, estado);
  escribirEspejo(uid, mapa);
  despachar(uid, 'estado');

  await encolar(uid, async () => {
    try {
      const writes = [];
      for (const clave of CLAVES_ESTADO) {
        const tenia = previo[clave];
        const tiene = tienda.mapa[clave].includes(animeId);
        if (tenia === tiene) continue;
        const ref = doc(db, 'usuarios', uid, 'estados', clave);
        writes.push(setDoc(ref, {
          animes: tiene ? arrayUnion(animeId) : arrayRemove(animeId)
        }, { merge: true }));
      }
      await Promise.all(writes);
    } catch (error) {
      // Rollback solo del delta de esta operación sobre el estado actual.
      for (const clave of CLAVES_ESTADO) {
        const debe = previo[clave];
        const tiene = tienda.mapa[clave].includes(animeId);
        if (debe === tiene) continue;
        tienda.mapa[clave] = debe
          ? [...tienda.mapa[clave], animeId]
          : tienda.mapa[clave].filter(a => a !== animeId);
      }
      escribirEspejo(uid, tienda.mapa);
      despachar(uid, 'estado');
      throw error;
    }
  });

  return tienda.mapa;
}

// Añade/quita el anime de favoritos (doc favoritos/lista).
export async function fijarFavorito(animeId, agregar, userOverride) {
  const uid = uidActual(userOverride);
  if (!uid) throw new Error('Sin usuario autenticado');

  const tienda = obtenerTienda(uid);
  const mapa = await asegurarEstados(uid);
  if (!mapa) throw new Error('Sin datos de favoritos');

  const tenia = mapa.favoritos.includes(animeId);
  if (tenia === !!agregar) return tienda.mapa; // ya está como se pide

  mapa.favoritos = agregar
    ? [...mapa.favoritos, animeId]
    : mapa.favoritos.filter(a => a !== animeId);
  escribirEspejo(uid, mapa);
  despachar(uid, 'favorito');

  await encolar(uid, async () => {
    try {
      const ref = doc(db, 'usuarios', uid, 'favoritos', 'lista');
      await setDoc(ref, {
        animes: agregar ? arrayUnion(animeId) : arrayRemove(animeId)
      }, { merge: true });
    } catch (error) {
      tienda.mapa.favoritos = agregar
        ? tienda.mapa.favoritos.filter(a => a !== animeId)
        : [...tienda.mapa.favoritos, animeId];
      escribirEspejo(uid, tienda.mapa);
      despachar(uid, 'favorito');
      throw error;
    }
  });

  return tienda.mapa;
}
