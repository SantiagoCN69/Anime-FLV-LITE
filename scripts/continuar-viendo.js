// ============================================================================
// CONTINUAR VIENDO (datos compartidos)
// ============================================================================
// Fuente única de datos para las secciones "continuar viendo" del index y
// del sidebar de anime/ver. index.js y sidebar.js solo se encargan de
// pintar; aquí se resuelve el progreso (Firestore con sesión, marcas
// anónimas az:vistos-anon:* sin sesión) y se mantienen las cachés
// ultimosCapsVistosCache_{uid} / estadoHistorialCache_{uid}.

import { db } from './firebase-login.js';
import { collection, doc, getDoc, getDocs, limit, query, startAfter, where } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { listarVistosAnonimos } from './progreso.js';

const MAX_VALIDOS = 10;
const BATCH_SIZE = 20;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos de TTL para datos de animes

// Cache de promesas para desduplicar peticiones a Firestore y evitar lecturas repetidas
const cacheAnimesFirestore = new Map();
// Una misma carga puede ser solicitada por el inicio y el sidebar al mismo
// tiempo. Compartir la promesa evita duplicar la consulta de caps-vistos.
const cargasContinuarEnCurso = new Map();

export function obtenerDatosAnimeFirestore(animeId) {
  const cachedEntry = cacheAnimesFirestore.get(animeId);

  // OPTIMIZACIÓN: Verificar si el cache aún es válido (TTL)
  if (cachedEntry) {
    const edad = Date.now() - cachedEntry.timestamp;
    if (edad < CACHE_TTL_MS) {
      return cachedEntry.promise;
    } else {
      // Cache expirado, eliminar
      cacheAnimesFirestore.delete(animeId);
    }
  }

  const promesaLectura = getDoc(doc(db, 'datos-animes', animeId))
    .then(snap => snap.exists() ? snap.data() : null)
    .catch(error => {
      // Un error de red no debe bloquear futuros intentos de esta portada.
      cacheAnimesFirestore.delete(animeId);
      console.warn(`[Firestore] Error al consultar datos de ${animeId}:`, error);
      return null;
    });

  // Guardar con timestamp para TTL
  cacheAnimesFirestore.set(animeId, {
    promise: promesaLectura,
    timestamp: Date.now()
  });

  return promesaLectura;
}

// OPTIMIZACIÓN: Limpieza periódica del cache para evitar crecimiento indefinido
setInterval(() => {
  const ahora = Date.now();
  for (const [animeId, entry] of cacheAnimesFirestore.entries()) {
    if (ahora - entry.timestamp > CACHE_TTL_MS) {
      cacheAnimesFirestore.delete(animeId);
    }
  }
}, CACHE_TTL_MS);

function leerCacheJSON(clave) {
  try {
    const datos = JSON.parse(localStorage.getItem(clave) || 'null');
    return Array.isArray(datos) ? datos : [];
  } catch {
    return [];
  }
}

// Devuelve { datos, state } y deja las cachés actualizadas. `datos` es la
// lista que pintan index/sidebar; `state` es el estado interno que usa la
// rama con sesión para saltarse fetches de animes que no cambiaron.
export function construirContinuarViendo() {
  const userID = localStorage.getItem('userID') || 'null';
  const enCurso = cargasContinuarEnCurso.get(userID);
  if (enCurso) return enCurso;

  const carga = construirContinuarViendoParaUsuario(userID)
    .finally(() => cargasContinuarEnCurso.delete(userID));
  cargasContinuarEnCurso.set(userID, carga);
  return carga;
}

async function construirContinuarViendoParaUsuario(userID) {
  const cacheKey = `ultimosCapsVistosCache_${userID}`;
  const cacheStateKey = `estadoHistorialCache_${userID}`;

  let cachedData = [];
  let cachedState = [];

  try {
    const cachedDataString = localStorage.getItem(cacheKey);
    const cachedStateString = localStorage.getItem(cacheStateKey);
    if (cachedDataString) cachedData = JSON.parse(cachedDataString);
    if (cachedStateString) cachedState = JSON.parse(cachedStateString);
  } catch (e) {
    localStorage.removeItem(cacheKey);
    localStorage.removeItem(cacheStateKey);
  }

  // Sin sesión: el progreso anónimo vive en localStorage (az:vistos-anon:*).
  // Se resuelve con los mismos datos públicos de datos-animes y comparte
  // las mismas claves de caché, así el resto del flujo no cambia.
  if (userID === 'null') {
    const marcas = [...listarVistosAnonimos()].sort((a, b) => (b.t || 0) - (a.t || 0));
    if (!marcas.length) {
      // Sin marcas anónimas la caché _null puede tener datos viejos
      // (p. ej. tras migrar al iniciar sesión): se limpia para no
      // resucitar el "continuar viendo" de la sesión anónima.
      localStorage.removeItem(cacheKey);
      localStorage.removeItem(cacheStateKey);
      return { datos: [], state: [] };
    }

    const datos = await Promise.all(marcas.map(async (m) => {
      const animeDetails = await obtenerDatosAnimeFirestore(m.animeId);
      if (!animeDetails) return null;

      const episodios = Array.isArray(animeDetails.episodios)
        ? animeDetails.episodios
        : Object.values(animeDetails.episodios || {});
      const vistosSet = new Set(m.vistos);
      // El siguiente capítulo es el primero no visto en el orden de la lista.
      const siguiente = episodios.find(ep => !vistosSet.has(String(ep.number)));
      if (!siguiente) return null; // anime completado: no hay "siguiente"

      return {
        id: m.animeId,
        portada: animeDetails.portada || m.portada,
        titulo: animeDetails.titulo || m.titulo || m.animeId,
        siguienteCapitulo: Number(siguiente.number),
        totalCapitulos: episodios.length,
        vistosCount: episodios.filter(ep => vistosSet.has(String(ep.number))).length
      };
    }));

    const datosFinales = datos.filter(Boolean).slice(0, MAX_VALIDOS);
    localStorage.setItem(cacheKey, JSON.stringify(datosFinales));
    localStorage.setItem(cacheStateKey, JSON.stringify([]));
    return { datos: datosFinales, state: [] };
  }

  // --- Rama con sesión: caps-vistos en Firestore ---
  const ref = collection(db, "usuarios", userID, "caps-vistos");
  let allDocs = [];
  let lastDoc = null;
  let hasMore = true;

  // Filtrar en Firestore por esFinalizadoPorVistos == false: todos los
  // caminos de escritura (anime.js, ver.js, migración, mantenimiento)
  // garantizan que el campo existe, así solo se leen los docs válidos.
  // El orden por fechaAgregado se resuelve en cliente (sin orderBy no hace
  // falta índice compuesto).
  while (hasMore && allDocs.length < BATCH_SIZE * 2) {
    let q = query(ref, where('esFinalizadoPorVistos', '==', false), limit(BATCH_SIZE));
    if (lastDoc) {
      q = query(q, startAfter(lastDoc));
    }

    const snap = await getDocs(q);

    if (snap.empty) {
      hasMore = false;
      break;
    }

    allDocs = [...allDocs, ...snap.docs];
    lastDoc = snap.docs[snap.docs.length - 1];

    if (allDocs.length >= BATCH_SIZE * 2) {
      hasMore = false;
    }
  }

  // Si el usuario no tiene historial en Firebase
  if (allDocs.length === 0) {
    localStorage.setItem(cacheKey, JSON.stringify([]));
    localStorage.setItem(cacheStateKey, JSON.stringify([]));
    return { datos: [], state: [] };
  }

  const currentState = [];
  allDocs.forEach(docSnap => {
    const data = docSnap.data();
    const vistos = [...new Set((data.episodiosVistos || []).map(String).filter(Boolean))];
    // Red de seguridad: la query ya filtra == false, pero un doc con el
    // flag en true nunca debe colarse en "continuar viendo".
    if (vistos.length > 0 && data.esFinalizadoPorVistos !== true) {
      let fechaMilisegundos = 0;
      if (data.fechaAgregado && typeof data.fechaAgregado.toMillis === 'function') {
         fechaMilisegundos = data.fechaAgregado.toMillis();
      } else if (data.fechaAgregado) {
         fechaMilisegundos = new Date(data.fechaAgregado).getTime();
      }

      const item = {
        id: docSnap.id,
        vistos,
        // El cache debe invalidarse incluso si se marca un capítulo menor que
        // el ya visto; con solo Math.max el siguiente capítulo quedaba viejo.
        vistosKey: [...vistos].sort((a, b) => Number(a) - Number(b) || a.localeCompare(b)).join('|'),
        fechaAgregado: fechaMilisegundos
      };
      currentState.push(item);
    }
  });

  // La query no ordena (evita índice compuesto): se ordena en cliente por
  // fechaAgregado descendente. Se conserva el orden defensivo para snapshots
  // con timestamps aún pendientes (serverTimestamp sin resolver = 0).
  currentState.sort((a, b) => {
    const fechaA = a.fechaAgregado ? a.fechaAgregado.toDate?.() || a.fechaAgregado : 0;
    const fechaB = b.fechaAgregado ? b.fechaAgregado.toDate?.() || b.fechaAgregado : 0;
    return fechaB - fechaA;
  });

  // Validamos si TODO está exactamente igual (ahorra ejecución)
  if (cachedData.length > 0 && JSON.stringify(currentState) === JSON.stringify(cachedState)) {
    return { datos: cachedData, state: cachedState };
  }

  // --- OPTIMIZACIÓN: Solo pedir a Firebase los animes que cambiaron ---
  const promesasFetch = [];
  const indicesFetch = [];
  const freshData = new Array(currentState.length).fill(null);

  currentState.forEach((cap, index) => {
    const estadoAnterior = cachedState.find(c =>
      c.id === cap.id
      && c.vistosKey === cap.vistosKey
      && c.fechaAgregado === cap.fechaAgregado
    );

    if (estadoAnterior && Array.isArray(cachedData)) {
      const datosCacheados = cachedData.find(d => d.id === cap.id);
      if (datosCacheados) {
        freshData[index] = datosCacheados;
        return;
      }
    }

    indicesFetch.push(index);
    // OPTIMIZACIÓN: Usar obtenerDatosAnimeFirestore con TTL en lugar de getDoc directo
    promesasFetch.push(obtenerDatosAnimeFirestore(cap.id));
  });

  // Ejecutamos las llamadas a Firebase SOLAMENTE para los que faltan
  if (promesasFetch.length > 0) {
    const animeDocsData = await Promise.all(promesasFetch);

    animeDocsData.forEach((animeDetails, i) => {
      if (animeDetails) {
        const originalIndex = indicesFetch[i];
        const cap = currentState[originalIndex];

        const episodios = Array.isArray(animeDetails.episodios) ? animeDetails.episodios : Object.values(animeDetails.episodios || {});
        // El siguiente capítulo es el primero que sigue pendiente en el orden
        // real de la serie. Así no se saltan capítulos si se vieron fuera de
        // orden o existen especiales/huecos en la numeración.
        const vistosSet = new Set(cap.vistos);
        const siguienteEpisodio = episodios.find(ep => !vistosSet.has(String(ep.number)));

        if (siguienteEpisodio) {
          freshData[originalIndex] = {
            id: cap.id,
            portada: animeDetails.portada,
            titulo: animeDetails.titulo,
            siguienteCapitulo: Number(siguienteEpisodio.number),
            totalCapitulos: episodios.length,
            vistosCount: episodios.filter(ep => vistosSet.has(String(ep.number))).length
          };
        }
      }
    });
  }

  // Limpiamos cualquier anime nulo (por si ya no hay más capítulos para ver de ese anime)
  const datosFinales = freshData.filter(Boolean);

  // Limitar a MAX_VALIDOS y mantener solo el estado correspondiente
  const datosFinalesLimitados = datosFinales.slice(0, MAX_VALIDOS);
  const idsFinales = new Set(datosFinalesLimitados.map(d => d.id));
  const currentStateLimitado = currentState.filter(c => idsFinales.has(c.id));

  // Actualización de cachés
  localStorage.setItem(cacheKey, JSON.stringify(datosFinalesLimitados));
  localStorage.setItem(cacheStateKey, JSON.stringify(currentStateLimitado));

  return { datos: datosFinalesLimitados, state: currentStateLimitado };
}
