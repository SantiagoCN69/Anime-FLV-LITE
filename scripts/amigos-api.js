import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged, updateProfile } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-auth.js";
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  limit,
  serverTimestamp,
  runTransaction,
  getCountFromServer
} from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import {
  getDatabase,
  ref,
  onValue,
  onChildAdded,
  onChildRemoved,
  onDisconnect,
  push,
  set,
  remove,
  update,
  increment as rtIncrement,
  serverTimestamp as rtServerTimestamp,
  query as rtQuery,
  orderByKey,
  startAt,
  endBefore,
  limitToLast,
  get as rtGet
} from "https://www.gstatic.com/firebasejs/11.8.0/firebase-database.js";
import { firebaseConfig, fcmVapidKey } from "./firebaseconfig.js";

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app);
export const dbRt = getDatabase(app);

const ALFABETO_CODIGO = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const solicitudIdPorAmigo = new Map();

let presenciaUid = null;
let desuscribirConexion = null;
let conexionPresenciaRef = null;
let timerLatidoPresencia = null;
let timerLimpiezaPresencia = null;
let presenciaConectada = false;

// Latido de presencia: cada pestaña refresca el ts de su conexión cada
// 180s. Los lectores descartan conexiones sin latido en 5 min, así un
// onDisconnect perdido (token expirado, red caída) no deja al usuario
// "en línea" para siempre. Una pestaña activa además borra periódicamente
// los nodos de conexión ya muertos.
// La presencia vive en presencia/<uid> (fuera de estado/<uid>) para que
// cada latido no despierte a los listeners de actividad/ultimaVez.
const PRESENCIA_LATIDO_MS = 180000;
const PRESENCIA_STALE_MS = 300000;
const PRESENCIA_LIMPIEZA_MS = PRESENCIA_STALE_MS;

function conexionesVivas(conexiones) {
  if (!conexiones || typeof conexiones !== 'object') return [];
  const limite = Date.now() - PRESENCIA_STALE_MS;
  return Object.values(conexiones).filter(c => c && (Number(c.ts) || 0) > limite);
}

function activarPresencia(uid) {
  if (presenciaUid === uid && conexionPresenciaRef) return;
  desactivarPresencia();
  presenciaUid = uid;

  // Una entrada por pestaña/conexión: cerrar una no tumba la presencia
  // de las demás. Cada cliente lee el nodo completo y deduce "en línea"
  // mientras quede al menos una conexión registrada.
  conexionPresenciaRef = push(ref(dbRt, `presencia/${uid}`));
  const conectadoRef = ref(dbRt, '.info/connected');

  desuscribirConexion = onValue(conectadoRef, async (snap) => {
    presenciaConectada = Boolean(snap.val()) && presenciaUid === uid;
    if (!snap.val() || presenciaUid !== uid || !conexionPresenciaRef) return;
    const refConexion = conexionPresenciaRef;
    try {
      await onDisconnect(refConexion).remove();
      // Si la pestaña muere sin pasar por desactivarPresencia (crash,
      // cierre del navegador), ultimaVez igual queda registrada.
      await onDisconnect(ref(dbRt)).update({
        [`estado/${uid}/ultimaVez`]: rtServerTimestamp()
      });
      await set(refConexion, { ts: rtServerTimestamp() });
      if (timerLatidoPresencia) clearInterval(timerLatidoPresencia);
      timerLatidoPresencia = setInterval(() => {
        if (presenciaConectada && presenciaUid === uid && conexionPresenciaRef === refConexion) {
          set(refConexion, { ts: rtServerTimestamp() }).catch(() => {});
        }
      }, PRESENCIA_LATIDO_MS);
      if (timerLimpiezaPresencia) clearInterval(timerLimpiezaPresencia);
      timerLimpiezaPresencia = setInterval(() => {
        if (!presenciaConectada || presenciaUid !== uid) return;
        rtGet(ref(dbRt, `presencia/${uid}`)).then(snap => {
          const limite = Date.now() - PRESENCIA_STALE_MS;
          const updates = {};
          Object.entries(snap.val() || {}).forEach(([id, c]) => {
            if (c && (Number(c.ts) || 0) <= limite) {
              updates[`presencia/${uid}/${id}`] = null;
            }
          });
          if (Object.keys(updates).length) update(ref(dbRt), updates).catch(() => {});
        }).catch(() => {});
      }, PRESENCIA_LIMPIEZA_MS);
    } catch {}
  });

  // Limpia el campo heredado del esquema anterior (online/ultimaVez en
  // la raíz y conexiones dentro de estado/); el nuevo esquema deriva
  // "en línea" de presencia/<uid> y guarda actividad/ultimaVez en estado/.
  update(ref(dbRt, `estado/${uid}`), { online: null }).catch(() => {});
  remove(ref(dbRt, `estado/${uid}/conexiones`)).catch(() => {});
}

function desactivarPresencia() {
  if (desuscribirConexion) {
    desuscribirConexion();
    desuscribirConexion = null;
  }
  if (timerLatidoPresencia) {
    clearInterval(timerLatidoPresencia);
    timerLatidoPresencia = null;
  }
  if (timerLimpiezaPresencia) {
    clearInterval(timerLimpiezaPresencia);
    timerLimpiezaPresencia = null;
  }
  presenciaConectada = false;
  const uid = presenciaUid;
  const refConexion = conexionPresenciaRef;
  conexionPresenciaRef = null;
  presenciaUid = null;

  if (!uid) return;

  // La actividad "viendo" solo se borra cuando esta era la última
  // conexión/pestaña del usuario: si quedan otras abiertas, su estado
  // sigue siendo válido. Si la lectura falla se conserva por seguridad.
  (async () => {
    let quedanOtras = true;
    try {
      if (refConexion) await remove(refConexion);
      const snap = await rtGet(ref(dbRt, `presencia/${uid}`));
      quedanOtras = conexionesVivas(snap.val()).length > 0;
    } catch {}
    update(ref(dbRt, `estado/${uid}`), {
      ultimaVez: rtServerTimestamp(),
      ...(quedanOtras ? {} : { actividad: null })
    }).catch(() => {});
  })();
}

onAuthStateChanged(auth, (user) => {
  if (user) activarPresencia(user.uid);
  else desactivarPresencia();
});

export function observarSesion(callback) {
  return onAuthStateChanged(auth, callback);
}

export function usuarioActual() {
  return auth.currentUser;
}

const VAPID_KEY = fcmVapidKey;
const ENDPOINT_PUSH = 'https://backend-animeflv-lite.onrender.com/api/notificar';

// Envía una notificación push real vía el backend (él lee tokens/<uid>
// y manda FCM). El payload replica el de enviarMensaje; los campos de
// anime/convId son opcionales según el tipo de aviso.
function pedirNotificacionPush(payload) {
  const user = auth.currentUser;
  if (!user) return;
  user.getIdToken().then((idToken) => {
    fetch(ENDPOINT_PUSH, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${idToken}`
      },
      body: JSON.stringify(payload)
    }).catch(() => {});
  }).catch(() => {});
}
// El token FCM es estable entre sesiones: reescribirlo en cada arranque
// gastaba una escritura RTDB redundante. Se refresca como máximo 1 vez
// al día por dispositivo para que el ts no quede viejo.
const TOKEN_PUSH_REFRESH_MS = 24 * 60 * 60 * 1000;
const CLAVE_TOKEN_PUSH_TS = 'azFcmTokenTs';

export async function activarNotificacionesPush() {
  const user = auth.currentUser;
  if (!user || !('Notification' in window)) return false;

  // firebase-messaging pesa ~50KB: se importa solo cuando realmente se
  // van a activar notificaciones, no en cada carga de la web.
  const { getMessaging, getToken, isSupported } = await import(
    "https://www.gstatic.com/firebasejs/11.8.0/firebase-messaging.js"
  );
  if (!(await isSupported())) return false;

  const permiso = Notification.permission === 'granted'
    ? 'granted'
    : await Notification.requestPermission();
  if (permiso !== 'granted') return false;

  // FCM vive dentro de /sw.js (único service worker del sitio, scope /).
  // Registrar otro SW en la misma raíz desplazaría a sw.js y dispararía
  // el controllerchange → location.reload() de index.js.
  await navigator.serviceWorker.register('/sw.js');
  const reg = await navigator.serviceWorker.ready;
  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey: VAPID_KEY,
    serviceWorkerRegistration: reg
  });

  if (token) {
    const tokenPrevio = localStorage.getItem('azFcmToken');
    const tsPrevio = Number(localStorage.getItem(CLAVE_TOKEN_PUSH_TS) || 0);
    if (tokenPrevio !== token || Date.now() - tsPrevio > TOKEN_PUSH_REFRESH_MS) {
      await set(ref(dbRt, `tokens/${user.uid}/${token}`), {
        ts: rtServerTimestamp()
      });
      localStorage.setItem('azFcmToken', token);
      localStorage.setItem(CLAVE_TOKEN_PUSH_TS, String(Date.now()));
    }
    return true;
  }
  return false;
}

export async function eliminarTokenPushActual() {
  const user = auth.currentUser;
  const token = localStorage.getItem('azFcmToken');
  if (user && token) {
    await remove(ref(dbRt, `tokens/${user.uid}/${token}`)).catch(() => {});
  }
  localStorage.removeItem('azFcmToken');
  localStorage.removeItem(CLAVE_TOKEN_PUSH_TS);
}

function generarCodigoAmigo() {
  let codigo = '';
  for (let i = 0; i < 6; i++) {
    codigo += ALFABETO_CODIGO[Math.floor(Math.random() * ALFABETO_CODIGO.length)];
  }
  return `AZ-${codigo}`;
}

function normalizarNombre(nombre) {
  return (nombre || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export async function asegurarPerfilPublico() {
  const user = auth.currentUser;
  if (!user) return null;

  const refDoc = doc(db, 'usuariosPublicos', user.uid);
  // El código se reserva en un documento propio dentro de la misma
  // transacción: no puede haber dos perfiles con el mismo AZ-XXXXXX.
  for (let intento = 0; intento < 12; intento++) {
    const resultado = await runTransaction(db, async (transaction) => {
      const perfilSnap = await transaction.get(refDoc);
      const datos = perfilSnap.exists() ? perfilSnap.data() : {};
      const codigo = datos.codigo || generarCodigoAmigo();
      const codigoRef = doc(db, 'codigosAmigo', codigo);
      const codigoSnap = await transaction.get(codigoRef);

      if (codigoSnap.exists() && codigoSnap.data().uid !== user.uid) return null;

      const nombre = user.displayName || datos.nombre || 'Usuario';
      const foto = user.photoURL || datos.foto || '';
      const perfil = {
        nombre,
        foto,
        codigo,
        nombreKey: normalizarNombre(nombre),
        actualizado: serverTimestamp()
      };

      if (!codigoSnap.exists()) {
        transaction.set(codigoRef, { uid: user.uid, creado: serverTimestamp() });
      }
      if (!perfilSnap.exists()
          || datos.nombre !== nombre
          || datos.foto !== foto
          || datos.codigo !== codigo
          || datos.nombreKey !== perfil.nombreKey) {
        transaction.set(refDoc, perfil, { merge: true });
      }
      return { uid: user.uid, nombre, foto, codigo, nombreKey: perfil.nombreKey };
    });
    if (resultado) return resultado;
  }
  throw new Error('No se pudo reservar un código de amigo único.');
}

export async function cambiarNombrePublico(nombre) {
  const user = auth.currentUser;
  const limpio = (nombre || '').trim().replace(/\s+/g, ' ');
  if (!user) throw new Error('No hay sesión activa.');
  if (!limpio) throw new Error('El nombre no puede estar vacío.');
  if (limpio.length > 40) throw new Error('El nombre es demasiado largo.');

  await updateProfile(user, { displayName: limpio });
  await asegurarPerfilPublico();

  await setDoc(doc(db, 'usuariosPublicos', user.uid), {
    nombre: limpio,
    nombreKey: normalizarNombre(limpio),
    actualizado: serverTimestamp()
  }, { merge: true });

  try {
    await setDoc(doc(db, 'usuarios', user.uid), {
      nombre: limpio,
      lastUpdated: serverTimestamp()
    }, { merge: true });
  } catch {}

  try { localStorage.setItem('cachedUserDisplayName', limpio); } catch {}

  // Las solicitudes guardan el nombre como snapshot inmutable (las reglas
  // de Firestore impiden cambiarlo), así que el nombre nuevo se propaga
  // por bandeja/*/deNombre (RTDB) y listarAmigos() lo refresca desde
  // usuariosPublicos en cada carga.
  try {
    const col = collection(db, 'solicitudes');
    const [comoDe, comoPara] = await Promise.all([
      getDocs(query(col, where('de', '==', user.uid), where('estado', '==', 'aceptada'))),
      getDocs(query(col, where('para', '==', user.uid), where('estado', '==', 'aceptada')))
    ]);
    const amigosUids = new Set();
    comoDe.docs.forEach(d => amigosUids.add(d.data().para));
    comoPara.docs.forEach(d => amigosUids.add(d.data().de));

    if (amigosUids.size) {
      const cambiosBandeja = {};
      amigosUids.forEach(amigoUid => {
        cambiosBandeja[`bandeja/${amigoUid}/${user.uid}/deNombre`] = limpio;
      });
      await update(ref(dbRt), cambiosBandeja);
    }
    invalidarCacheAmigos();
  } catch (e) {
    console.warn('No se pudo propagar el nuevo nombre a amigos:', e);
  }

  return limpio;
}

export async function obtenerPerfilPublico(uid) {
  const snap = await getDoc(doc(db, 'usuariosPublicos', uid));
  return snap.exists() ? { uid, ...snap.data() } : null;
}

// Resuelve un código de amigo (AZ-XXXXXX) a su uid. Lo usan los enlaces
// de invitación ?invita=AZ-XXXXXX, que son más cortos y legibles que el
// uid de Firebase. Devuelve null si el código no existe.
export async function resolverUidPorCodigoAmigo(codigo) {
  const limpio = (codigo || '').trim().toUpperCase();
  if (!/^AZ-[A-Z0-9]{6}$/.test(limpio)) return null;
  const snap = await getDoc(doc(db, 'codigosAmigo', limpio));
  return snap.exists() ? snap.data().uid : null;
}

export async function buscarUsuarios(texto) {
  const user = auth.currentUser;
  if (!user) return [];

  const limpio = (texto || '').trim();
  if (limpio.length < 2) return [];

  const resultados = new Map();
  if (/^az-[a-z0-9]{6}$/i.test(limpio)) {
    const codigoSnap = await getDoc(doc(db, 'codigosAmigo', limpio.toUpperCase()));
    if (codigoSnap.exists()) {
      const uid = codigoSnap.data().uid;
      const perfil = await obtenerPerfilPublico(uid);
      if (perfil) resultados.set(uid, perfil);
    }
  } else {
    const prefijo = normalizarNombre(limpio);
    const coleccionUsuarios = collection(db, 'usuariosPublicos');
    const porNombre = await getDocs(
      query(
        coleccionUsuarios,
        where('nombreKey', '>=', prefijo),
        where('nombreKey', '<=', prefijo + '\uf8ff'),
        limit(10)
      )
    );
    porNombre.forEach(d => resultados.set(d.id, { uid: d.id, ...d.data() }));
  }

  resultados.delete(user.uid);
  return [...resultados.values()];
}

function idSolicitud(uidA, uidB) {
  return [uidA, uidB].sort().map(encodeURIComponent).join('--');
}

export async function enviarSolicitudAMigo(paraUid) {
  const user = auth.currentUser;
  if (!user) return { estado: 'error', mensaje: 'Inicia sesión para agregar amigos.' };
  if (paraUid === user.uid) return { estado: 'error', mensaje: 'No puedes agregarte a ti mismo.' };

  const perfil = await asegurarPerfilPublico();
  const perfilOtro = await obtenerPerfilPublico(paraUid);
  const refSolicitud = doc(db, 'solicitudes', idSolicitud(user.uid, paraUid));
  const resultado = await runTransaction(db, async (transaction) => {
    const snap = await transaction.get(refSolicitud);
    if (snap.exists()) {
      const existente = snap.data();
      if (existente.estado === 'aceptada') {
        return { estado: 'ya_amigos', mensaje: 'Ya son amigos.' };
      }
      if (existente.estado === 'pendiente' && existente.de === paraUid) {
        transaction.update(refSolicitud, { estado: 'aceptada', actualizado: serverTimestamp() });
        return { estado: 'aceptada', mensaje: 'Solicitud aceptada: ahora son amigos.' };
      }
      if (existente.estado === 'pendiente') {
        return { estado: 'enviada', mensaje: 'Ya enviaste una solicitud pendiente.' };
      }
      if (existente.estado === 'rechazada' && existente.de === user.uid) {
        transaction.update(refSolicitud, { estado: 'pendiente', actualizado: serverTimestamp() });
        return { estado: 'enviada', mensaje: 'Solicitud enviada.' };
      }
    }
    transaction.set(refSolicitud, {
      de: user.uid,
      para: paraUid,
      estado: 'pendiente',
      deNombre: perfil?.nombre || user.displayName || 'Usuario',
      deFoto: perfil?.foto || user.photoURL || '',
      paraNombre: perfilOtro?.nombre || 'Usuario',
      paraFoto: perfilOtro?.foto || '',
      creado: serverTimestamp(),
      actualizado: serverTimestamp()
    });
    return { estado: 'enviada', mensaje: 'Solicitud enviada.', nueva: true };
  });
  if (resultado?.estado === 'aceptada') {
    invalidarCacheAmigos();
    // El otro había enviado la solicitud y acaba de aceptarse: avisarle.
    pedirNotificacionPush({
      paraUid,
      remitenteNombre: perfil?.nombre || user.displayName || 'Usuario de AniZen',
      remitenteFoto: perfil?.foto || user.photoURL || '/icons/icon3.png',
      cuerpo: 'Aceptó tu solicitud de amistad',
      url: '/?amigos'
    });
  }
  // Push real solo cuando la solicitud es nueva: los reenvíos (ya
  // pendiente o rechazada→pendiente) no deben spamear notificaciones.
  if (resultado?.nueva) {
    pedirNotificacionPush({
      paraUid,
      remitenteNombre: perfil?.nombre || user.displayName || 'Usuario de AniZen',
      remitenteFoto: perfil?.foto || user.photoURL || '/icons/icon3.png',
      cuerpo: 'Te envió una solicitud de amistad',
      url: '/?amigos&tab=solicitudes'
    });
  }
  return resultado;
}

export async function listarSolicitudes() {
  const user = auth.currentUser;
  if (!user) return { recibidas: [], enviadas: [] };

  const col = collection(db, 'solicitudes');
  const [recibidasSnap, enviadasSnap] = await Promise.all([
    getDocs(query(col, where('para', '==', user.uid), where('estado', '==', 'pendiente'))),
    getDocs(query(col, where('de', '==', user.uid), where('estado', '==', 'pendiente')))
  ]);

  const enriquecer = (snap, soyReceptor) => snap.docs.map(d => {
    const s = { id: d.id, ...d.data() };
    const otroUid = soyReceptor ? s.de : s.para;
    return {
      ...s,
      otroUid,
      otroNombre: (soyReceptor ? s.deNombre : s.paraNombre) || 'Usuario',
      otroFoto: (soyReceptor ? s.deFoto : s.paraFoto) || ''
    };
  });

  return {
    recibidas: enriquecer(recibidasSnap, true),
    enviadas: enriquecer(enviadasSnap, false)
  };
}

export async function contarSolicitudesPendientes() {
  const user = auth.currentUser;
  if (!user) return 0;
  const snap = await getCountFromServer(query(
    collection(db, 'solicitudes'),
    where('para', '==', user.uid),
    where('estado', '==', 'pendiente')
  ));
  return snap.data().count;
}

export async function responderSolicitud(id, aceptar) {
  await updateDoc(doc(db, 'solicitudes', id), {
    estado: aceptar ? 'aceptada' : 'rechazada',
    actualizado: serverTimestamp()
  });
  if (aceptar) invalidarCacheAmigos();
}

export async function cancelarSolicitud(id) {
  await deleteDoc(doc(db, 'solicitudes', id));
}

export async function eliminarAmigo(amigoUid) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sin sesión');
  const solicitudId = solicitudIdPorAmigo.get(amigoUid) || idSolicitud(user.uid, amigoUid);
  await deleteDoc(doc(db, 'solicitudes', solicitudId));
  solicitudIdPorAmigo.delete(amigoUid);
  invalidarCacheAmigos();
  // El chat se conserva pero los no-leídos del ex-amigo no deben seguir
  // contando en el badge; las reglas permiten escribir ambas direcciones.
  update(ref(dbRt), {
    [`bandeja/${user.uid}/${amigoUid}/noLeidos`]: 0,
    [`bandeja/${amigoUid}/${user.uid}/noLeidos`]: 0
  }).catch(() => {});
}

// La lista de amigos se consulta en cada apertura del popover y de la
// sección ?amigos; con TTL + dedup de llamadas en curso se evita releer
// toda la colección de solicitudes en cada visita.
const AMIGOS_TTL = 60000;
let amigosCacheData = null;
let amigosCacheTs = 0;
let amigosEnCurso = null;

export function invalidarCacheAmigos() {
  amigosCacheData = null;
  amigosCacheTs = 0;
}

export async function listarAmigos() {
  const user = auth.currentUser;
  if (!user) return [];
  if (amigosCacheData && Date.now() - amigosCacheTs < AMIGOS_TTL) return amigosCacheData;
  if (amigosEnCurso) return amigosEnCurso;

  amigosEnCurso = (async () => {
    const col = collection(db, 'solicitudes');
    const [comoDe, comoPara] = await Promise.all([
      getDocs(query(col, where('de', '==', user.uid), where('estado', '==', 'aceptada'))),
      getDocs(query(col, where('para', '==', user.uid), where('estado', '==', 'aceptada')))
    ]);

    const amigos = new Map();
    [...comoDe.docs, ...comoPara.docs].forEach(d => {
      const s = d.data();
      const otroUid = s.de === user.uid ? s.para : s.de;
      if (amigos.has(otroUid)) return;
      solicitudIdPorAmigo.set(otroUid, d.id);
      amigos.set(otroUid, {
        uid: otroUid,
        nombre: (s.de === user.uid ? s.paraNombre : s.deNombre) || 'Usuario',
        foto: (s.de === user.uid ? s.paraFoto : s.deFoto) || ''
      });
    });

    // Las solicitudes guardan nombre/foto como snapshot del momento del
    // envío; si el otro usuario cambió su nombre después, el perfil
    // público tiene el valor actual y lo pisamos aquí. Para no pagar un
    // getDoc por amigo en cada refresco, el perfil se cachea en
    // localStorage 24h por uid (los nombres cambian muy raramente).
    const CLAVE_PERFIL = 'azPerfilAmigo';
    const PERFIL_TTL = 24 * 60 * 60 * 1000;
    const leerPerfilCache = (uid) => {
      try {
        const d = JSON.parse(localStorage.getItem(`${CLAVE_PERFIL}:${uid}`) || 'null');
        return d && Date.now() - (d.ts || 0) < PERFIL_TTL ? d : null;
      } catch { return null; }
    };
    await Promise.all([...amigos.values()].map(async (a) => {
      const cacheado = leerPerfilCache(a.uid);
      if (cacheado) {
        if (cacheado.nombre) a.nombre = cacheado.nombre;
        if (cacheado.foto) a.foto = cacheado.foto;
      }
      // Las entradas viejas de la caché no tienen codigo: en ese caso se
      // refetchea el perfil una vez para completarlo y poder generar las
      // URLs ?amigos=AZ-XXXXXX.
      if (cacheado?.codigo) {
        a.codigo = cacheado.codigo;
        return;
      }
      try {
        const perfil = await obtenerPerfilPublico(a.uid);
        if (perfil) {
          if (perfil.nombre) a.nombre = perfil.nombre;
          if (perfil.foto) a.foto = perfil.foto;
          if (perfil.codigo) a.codigo = perfil.codigo;
          localStorage.setItem(`${CLAVE_PERFIL}:${a.uid}`, JSON.stringify({
            nombre: perfil.nombre, foto: perfil.foto, codigo: perfil.codigo, ts: Date.now()
          }));
        }
      } catch {}
    }));

    amigosCacheData = [...amigos.values()];
    amigosCacheTs = Date.now();
    return amigosCacheData;
  })().finally(() => { amigosEnCurso = null; });

  return amigosEnCurso;
}

export function idConversacion(uidA, uidB) {
  return JSON.stringify([uidA, uidB].sort());
}

// URL del chat con un amigo: usa su código AZ-XXXXXX cuando existe
// (?amigos=AZ-XXXXXX) y cae al formato antiguo ?amigo=<uid> si no.
export function rutaChatAmigo(amigo) {
  const codigo = (amigo?.codigo || '').trim().toUpperCase();
  if (/^AZ-[A-Z0-9]{6}$/.test(codigo)) return `/?amigos=${codigo}`;
  return `/?amigos&amigo=${encodeURIComponent(amigo?.uid || '')}`;
}

function participantesConversacion(convId) {
  try {
    const ids = JSON.parse(convId);
    return Array.isArray(ids) && ids.length === 2 && ids.every(id => typeof id === 'string')
      ? ids
      : [];
  } catch {
    return [];
  }
}

function rutaMensajes(convId) {
  const [uidA, uidB] = participantesConversacion(convId);
  return uidA && uidB ? `mensajes/${uidA}/${uidB}` : null;
}

export async function abrirConversacion(amigoUid) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sin sesión');
  return idConversacion(user.uid, amigoUid);
}

// Anti-spam: un envío idéntico (mismo texto/anime/capítulo) dentro de la
// ventana se considera doble click o reintento y devuelve el resultado
// anterior sin escribir un segundo nodo en RTDB.
const VENTANA_ANTISPAM_MS = 2000;
const ultimosEnvios = new Map();

export async function enviarMensaje(convId, { texto = '', anime = null } = {}) {
  const user = auth.currentUser;
  if (!user) throw new Error('Sin sesión');

  const mensaje = {
    de: user.uid,
    creado: Date.now()
  };
  if (texto.trim()) mensaje.texto = texto.trim();
  if (anime) {
    mensaje.anime = {
      id: anime.id,
      titulo: anime.titulo || anime.title || '',
      portada: anime.portada || anime.cover || anime.image || ''
    };
    if (anime.capitulo != null && Number.isFinite(Number(anime.capitulo))) {
      mensaje.anime.capitulo = Number(anime.capitulo);
    }
    if (Array.isArray(anime.generos) && anime.generos.length) {
      mensaje.anime.generos = anime.generos.slice(0, 3);
    }
    if (anime.score != null && anime.score !== '') mensaje.anime.score = anime.score;
    if (anime.anio) mensaje.anime.anio = String(anime.anio);
  }
  if (!mensaje.texto && !mensaje.anime) return null;

  const firma = `${convId}|${mensaje.texto || ''}|${mensaje.anime?.id || ''}|${mensaje.anime?.capitulo ?? ''}`;
  const previo = ultimosEnvios.get(firma);
  if (previo && Date.now() - previo.ts < VENTANA_ANTISPAM_MS) return previo.resultado;

  const ruta = rutaMensajes(convId);
  const otroUid = participantesConversacion(convId).find(id => id !== user.uid);
  if (!ruta || !otroUid) throw new Error('Conversación inválida');
  const nuevoMsgRef = push(ref(dbRt, ruta));
  {
    const textoPreview = mensaje.texto ? mensaje.texto.slice(0, 140) : '';
    const animePreview = mensaje.anime
      ? {
          id: mensaje.anime.id,
          titulo: mensaje.anime.titulo,
          portada: mensaje.anime.portada,
          ...(mensaje.anime.capitulo != null ? { capitulo: mensaje.anime.capitulo } : {}),
          ...(mensaje.anime.generos?.length ? { generos: mensaje.anime.generos } : {}),
          ...(mensaje.anime.score != null && mensaje.anime.score !== '' ? { score: mensaje.anime.score } : {}),
          ...(mensaje.anime.anio ? { anio: mensaje.anime.anio } : {})
        }
      : null;
    const preview = textoPreview || (animePreview
      ? `🎬 ${animePreview.titulo || animePreview.id || 'Anime'}${animePreview.capitulo != null ? ` · Cap ${animePreview.capitulo}` : ''}`
      : '');

    await update(ref(dbRt), {
      [`${ruta}/${nuevoMsgRef.key}`]: mensaje,
      [`bandeja/${otroUid}/${user.uid}/deNombre`]: user.displayName || 'Usuario',
      [`bandeja/${otroUid}/${user.uid}/deFoto`]: user.photoURL || '',
      [`bandeja/${otroUid}/${user.uid}/ultimoDe`]: user.uid,
      [`bandeja/${otroUid}/${user.uid}/texto`]: textoPreview,
      [`bandeja/${otroUid}/${user.uid}/anime`]: animePreview,
      [`bandeja/${otroUid}/${user.uid}/preview`]: preview,
      [`bandeja/${otroUid}/${user.uid}/noLeidos`]: rtIncrement(1),
      [`bandeja/${otroUid}/${user.uid}/actualizado`]: rtServerTimestamp(),
      [`bandeja/${user.uid}/${otroUid}/ultimoDe`]: user.uid,
      [`bandeja/${user.uid}/${otroUid}/texto`]: textoPreview,
      [`bandeja/${user.uid}/${otroUid}/anime`]: animePreview,
      [`bandeja/${user.uid}/${otroUid}/preview`]: preview,
      [`bandeja/${user.uid}/${otroUid}/actualizado`]: rtServerTimestamp()
    });

    user.getIdToken().then(async (idToken) => {
      // La URL abre el chat del destinatario con el remitente: el código
      // que va en ?amigos= es el del propio usuario que envía.
      let codigoPropio = '';
      try { codigoPropio = localStorage.getItem('azFriendCode') || ''; } catch {}
      if (!codigoPropio) {
        codigoPropio = (await obtenerPerfilPublico(user.uid).catch(() => null))?.codigo || '';
      }
      fetch(ENDPOINT_PUSH, {
        method: 'POST',
        keepalive: true,
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${idToken}`
        },
        body: JSON.stringify({
          paraUid: otroUid,
          remitenteNombre: user.displayName || 'Usuario de AniZen',
          remitenteFoto: user.photoURL || '/icons/icon3.png',
          cuerpo: textoPreview
            ? textoPreview
            : mensaje.anime?.capitulo != null
              ? `Te compartió el episodio ${mensaje.anime.capitulo} de ${mensaje.anime.titulo || 'un anime'}`
              : mensaje.anime?.titulo
                ? `Te recomendó ${mensaje.anime.titulo}`
                : 'Te envió un mensaje',
          convId,
          url: rutaChatAmigo({ uid: user.uid, codigo: codigoPropio }),
          animeId: mensaje.anime?.id || '',
          animeTitulo: mensaje.anime?.titulo || '',
          animeCapitulo: mensaje.anime?.capitulo ?? '',
          animePortada: mensaje.anime?.portada || ''
        })
      }).catch(() => {});
    }).catch(() => {});
  }

  const resultado = { id: nuevoMsgRef.key, ...mensaje };
  ultimosEnvios.set(firma, { ts: Date.now(), resultado });
  if (ultimosEnvios.size > 100) {
    const corte = Date.now() - VENTANA_ANTISPAM_MS;
    for (const [k, v] of ultimosEnvios) {
      if (v.ts < corte) ultimosEnvios.delete(k);
    }
  }
  return resultado;
}

export async function marcarMensajesLeidos(convId, mensajes, uid, forzarReset = false) {
  const pendientes = mensajes.filter(m => m.de !== uid);
  if (!pendientes.length && !forzarReset) return;
  const otroUid = participantesConversacion(convId).find(id => id !== uid);
  if (!otroUid) return;
  await update(ref(dbRt, `bandeja/${uid}/${otroUid}`), { noLeidos: 0 });
}

export async function vaciarConversacion(convId) {
  const [uidA, uidB] = participantesConversacion(convId);
  const ruta = rutaMensajes(convId);
  const borrados = [];
  if (ruta) borrados.push(remove(ref(dbRt, ruta)));
  if (uidA && uidB) {
    borrados.push(remove(ref(dbRt, `bandeja/${uidA}/${uidB}`)));
    borrados.push(remove(ref(dbRt, `bandeja/${uidB}/${uidA}`)));
  }
  await Promise.all(borrados);
  return 0;
}

export function suscribirMensajes(convId, cb, opciones = {}) {
  const ruta = rutaMensajes(convId);
  if (!ruta) return () => {};

  const semilla = Array.isArray(opciones.mensajesIniciales)
    ? opciones.mensajesIniciales
    : [];
  const cursorId = typeof opciones.cursorId === 'string' && opciones.cursorId
    ? opciones.cursorId
    : null;

  // Con caché reciente se consulta desde el último push ID conocido. Los
  // push IDs son únicos y cronológicos, por lo que el servidor devuelve ese
  // último mensaje (se deduplica) y solo los que llegaron después. Sin cursor
  // se conserva la sincronización completa de la ventana de 50 mensajes.
  const consulta = cursorId
    ? rtQuery(ref(dbRt, ruta), orderByKey(), startAt(cursorId), limitToLast(50))
    : rtQuery(ref(dbRt, ruta), limitToLast(50));
  const mensajes = new Map();
  semilla.forEach(mensaje => {
    if (mensaje?.id) mensajes.set(mensaje.id, mensaje);
  });
  let timerEmit = null;
  let recibioMensajeServidor = false;

  const emitir = () => {
    timerEmit = null;
    const arr = [...mensajes.values()]
      .sort((a, b) => (a.creado || 0) - (b.creado || 0))
      .slice(-50);
    cb(arr);
  };
  const programarEmit = () => {
    if (timerEmit) return;
    timerEmit = setTimeout(emitir, 60);
  };

  const descartarAdded = onChildAdded(consulta, snap => {
    recibioMensajeServidor = true;
    mensajes.set(snap.key, { id: snap.key, ...snap.val() });
    programarEmit();
  });
  const descartarRemoved = onChildRemoved(consulta, snap => {
    if (mensajes.delete(snap.key)) programarEmit();
  });

  // Conversación vacía: onChildAdded no dispara sin hijos, así que un get()
  // confirma el vacío real. También invalida una semilla local si el otro
  // participante vació la conversación mientras esta pestaña estaba cerrada.
  rtGet(consulta).then(snap => {
    if (!snap.exists() || snap.size === 0) {
      if (!recibioMensajeServidor) mensajes.clear();
      emitir();
    }
  }).catch(() => {});

  return () => {
    if (timerEmit) clearTimeout(timerEmit);
    descartarAdded();
    descartarRemoved();
  };
}

// Carga una página de mensajes anteriores a `antesDeId` (scroll hacia
// arriba estilo WhatsApp). Los push IDs son cronológicos, así que
// endBefore + limitToLast devuelve los 50 anteriores más cercanos.
export async function cargarMensajesAnteriores(convId, antesDeId, limite = 50) {
  const ruta = rutaMensajes(convId);
  if (!ruta || !antesDeId) return [];
  const consulta = rtQuery(
    ref(dbRt, ruta),
    orderByKey(),
    endBefore(antesDeId),
    limitToLast(limite)
  );
  const snap = await rtGet(consulta);
  const mensajes = [];
  snap.forEach(hijo => {
    mensajes.push({ id: hijo.key, ...hijo.val() });
  });
  return mensajes.sort((a, b) => (a.creado || 0) - (b.creado || 0));
}

function parsearBandeja(data, uid) {
  if (!data) return [];
  return Object.entries(data)
    .map(([otroUid, v]) => ({
      otroUid,
      convId: idConversacion(uid, otroUid),
      ...v
    }))
    .sort((a, b) => (b.actualizado || 0) - (a.actualizado || 0));
}

export function suscribirBandeja(cb) {
  const user = auth.currentUser;
  if (!user) return () => {};
  return onValue(ref(dbRt, `bandeja/${user.uid}`), snap => {
    cb(parsearBandeja(snap.val(), user.uid));
  }, error => {
    console.error('[Amigos][RTDB:bandeja cruda] No se pudo leer bandeja', {
      uid: user.uid,
      code: error?.code,
      message: error?.message,
      error
    });
  });
}

export function suscribirLeidoPorOtro(otroUid, cb) {
  const user = auth.currentUser;
  if (!user || !otroUid) return () => {};
  return onValue(ref(dbRt, `bandeja/${otroUid}/${user.uid}/noLeidos`), snap => {
    cb((snap.val() || 0) === 0);
  }, error => {
    console.warn('[Amigos] No se pudo leer el estado de leído del chat', {
      code: error?.code,
      message: error?.message
    });
  });
}

export function suscribirEstado(uid, cb) {
  if (!uid) return () => {};
  // Dos listeners: estado/<uid> (actividad, ultimaVez) y presencia/<uid>
  // (conexiones por pestaña). Están separados para que cada latido de
  // presencia no despierte a quien solo quiere la actividad.
  let snapEstado = null;
  let snapPresencia = null;
  // Firma de lo último emitido: los latidos de presencia actualizan ts
  // (y por tanto ultimaVez) cada 180s sin que la UI muestre nada nuevo
  // mientras el amigo siga en línea. Solo se re-emite si cambia online,
  // la actividad "viendo" o —ya desconectado— la ultimaVez visible.
  let ultimaFirma = null;
  const emitir = () => {
    if (!snapEstado || !snapPresencia) return;
    const data = snapEstado.val() || {};
    const pres = snapPresencia.val() || {};
    if (!snapEstado.exists() && !snapPresencia.exists()) {
      if (ultimaFirma !== 'vacio') {
        ultimaFirma = 'vacio';
        cb(null);
      }
      return;
    }
    // Esquema por conexión: online = queda al menos una pestaña activa.
    // Las conexiones sin latido reciente (onDisconnect perdido) no
    // cuentan. Fallback: conexiones legacy dentro de estado/ y el campo
    // online/ultimaVez de la raíz del esquema anterior.
    const conexiones = Object.keys(pres).length ? pres : (data.conexiones || null);
    const { conexiones: _c1, online: onlineLegacy, ...resto } = data;
    let online = Boolean(onlineLegacy);
    let ultimaVez = resto.ultimaVez || null;
    if (conexiones && typeof conexiones === 'object') {
      const activas = conexionesVivas(conexiones);
      online = activas.length > 0;
      if (online) {
        const ts = activas.reduce((max, c) => Math.max(max, Number(c?.ts) || 0), 0);
        if (ts) ultimaVez = ts;
      }
    }
    const act = resto.actividad;
    const firma = `${online ? 1 : 0}|${act ? JSON.stringify(act) : ''}|${online ? '' : ultimaVez || ''}`;
    if (firma === ultimaFirma) return;
    ultimaFirma = firma;
    cb({ ...resto, online, ultimaVez });
  };
  const unsubEstado = onValue(ref(dbRt, `estado/${uid}`), snap => {
    snapEstado = snap;
    emitir();
  });
  const unsubPresencia = onValue(ref(dbRt, `presencia/${uid}`), snap => {
    snapPresencia = snap;
    emitir();
  });
  return () => {
    unsubEstado();
    unsubPresencia();
  };
}

export async function publicarActividadVer({ animeId, titulo, capitulo }) {
  const user = auth.currentUser;
  if (!user || !animeId) return;
  try {
    await update(ref(dbRt, `estado/${user.uid}`), { actividad: {
      tipo: 'viendo',
      animeId: String(animeId),
      titulo: titulo || '',
      capitulo: Number.isFinite(Number(capitulo)) ? Number(capitulo) : null,
      ts: rtServerTimestamp()
    }});
  } catch {}
}

export async function limpiarActividadVer() {
  const user = auth.currentUser;
  if (!user) return;
  try {
    await update(ref(dbRt, `estado/${user.uid}`), { actividad: null });
  } catch {}
}
