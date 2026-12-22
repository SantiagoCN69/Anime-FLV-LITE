import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-app.js";
import { getAuth, onAuthStateChanged, GoogleAuthProvider, signInWithPopup, signInWithCredential, signOut } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-auth.js";
import { getFirestore, doc, getDoc, setDoc, serverTimestamp, arrayUnion } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { firebaseConfig, googleOneTapClientId } from "./firebaseconfig.js";
import { mountThemeDots } from "./theme-dots.js";
import { asegurarPerfilPublico, eliminarTokenPushActual } from "./amigos-api.js";
import { mostrarPildora } from "./utils.js";

const app = getApps().length ? getApps()[0] : initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
const provider = new GoogleAuthProvider();

// Prompt de instalación PWA (Chrome/Edge/Android). Se guarda cuando el
// navegador lo dispara y se usa desde el botón "Instalar app" del modal.
let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  // Sin preventDefault: Chrome muestra su banner de instalación por
  // defecto, que convierte mejor que esperar a que el usuario abra el
  // modal y pulse "Instalar app". El evento igualmente queda guardado
  // para el botón propio del modal.
  deferredInstallPrompt = e;
});
window.addEventListener('appinstalled', () => {
  deferredInstallPrompt = null;
  document.querySelector('#install-app')?.remove();
  // Reintentar abrir la app automáticamente: en Android/Chrome la navegación
  // a una URL dentro del scope de la PWA instalada se abre en la ventana de
  // la app en vez de en una pestaña del navegador. En escritorio solo recarga
  // la página. El retardo da tiempo a que el sistema termine de registrar la
  // instalación antes de navegar.
  setTimeout(() => window.location.reload(), 800);
});

function esDispositivoIOS() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent)
    || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function appYaInstalada() {
  return window.matchMedia('(display-mode: standalone)').matches
    || navigator.standalone === true;
}

const cargarTemaDesdeFirestore = async () => {
  if (!auth.currentUser) return;

  // localStorage tiene prioridad: solo se consulta Firestore cuando no hay
  // tema guardado localmente, y una sola vez por sesión. sessionStorage
  // deduplica entre páginas; si la lectura falla se reintenta en la próxima.
  if (localStorage.getItem('theme') || sessionStorage.getItem('temaFS')) return;
  sessionStorage.setItem('temaFS', '1');

  try {
    const docRef = doc(db, 'usuarios', auth.currentUser.uid);
    const docSnap = await getDoc(docRef);

    if (docSnap.exists() && docSnap.data().theme) {
      const tema = docSnap.data().theme;
      localStorage.setItem('theme', tema);
      window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme: tema } }));
    }
  } catch (error) {
    sessionStorage.removeItem('temaFS');
    console.error('Error al cargar tema desde Firestore:', error);
  }
};

const PREFIJO_VISTOS_ANON = 'az:vistos-anon:';

// Pasa las marcas de capítulos hechas sin sesión (localStorage) a
// Firestore y borra la clave anónima. Es idempotente: las claves ya
// migradas no existen, así que reintentos y cargas posteriores son
// no-op. Si una escritura falla, esa clave queda para el próximo intento.
async function fusionarVistosAnonimos(uid) {
  const pendientes = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const clave = localStorage.key(i);
      if (clave && clave.startsWith(PREFIJO_VISTOS_ANON)) pendientes.push(clave);
    }
  } catch {
    return;
  }

  // Las claves cuya escritura falla quedan en localStorage para que el
  // próximo intento (el segundo disparo tras el reload o el siguiente
  // login) las reintente; solo se borran las migradas con éxito.
  const fallidas = new Set();
  await Promise.all(pendientes.map(async (clave) => {
    let datos = null;
    try {
      datos = JSON.parse(localStorage.getItem(clave) || 'null');
    } catch {
      return; // JSON corrupto: no hay nada útil que migrar, se borra abajo
    }
    const vistos = Array.isArray(datos?.v)
      ? [...new Set(datos.v.map(String))]
      : [];
    if (!vistos.length) return;

    try {
      const animeId = clave.slice(PREFIJO_VISTOS_ANON.length);
      const ref = doc(db, 'usuarios', uid, 'caps-vistos', animeId);
      // esFinalizadoPorVistos solo se escribe si falta: sin el campo la
      // consulta de "continuar viendo" (where == false) no devuelve el
      // documento, pero en docs que ya lo tienen no debe pisarse un true.
      const snap = await getDoc(ref);
      const tieneFlag = snap.exists() && snap.data().esFinalizadoPorVistos !== undefined;
      await setDoc(ref, {
        ...(datos.titulo ? { titulo: datos.titulo } : {}),
        ...(datos.portada ? { portada: datos.portada } : {}),
        fechaAgregado: serverTimestamp(),
        episodiosVistos: arrayUnion(...vistos),
        ...(!tieneFlag ? { esFinalizadoPorVistos: false } : {})
      }, { merge: true });
    } catch (e) {
      fallidas.add(clave);
      console.warn('[login] No se pudo migrar progreso anónimo de', clave, e);
    }
  }));

  // Con sesión las marcas anónimas ya no hacen falta: se barren las
  // migradas y las cachés "continuar viendo" del usuario sin sesión.
  // Las que fallaron (fallidas) se conservan para reintento.
  try {
    const clavesBorrar = [];
    for (let i = 0; i < localStorage.length; i++) {
      const clave = localStorage.key(i);
      if (!clave || fallidas.has(clave)) continue;
      if (clave.startsWith(PREFIJO_VISTOS_ANON)
          || clave === 'ultimosCapsVistosCache_null'
          || clave === 'estadoHistorialCache_null') {
        clavesBorrar.push(clave);
      }
    }
    clavesBorrar.forEach(clave => localStorage.removeItem(clave));
  } catch {
    // Sin acceso a storage no hay nada que limpiar.
  }

  // Avisar a index.js para que re-sincronice "continuar viendo" con lo migrado.
  window.dispatchEvent(new Event('progreso-vistos-cambio'));
}

// Función para actualizar UI
function updateUIForUser(user) {
  const btnLogin = document.getElementById('btn-login');
  if (!btnLogin) return;
  
  if (user) {
    btnLogin.innerHTML = `<img src="${user.photoURL || 'icons/user.svg'}" alt="Foto de perfil">`;
    btnLogin.classList.remove('nouser');
    document.body.classList.remove('no-user');
  } else {
    btnLogin.innerHTML = '';
    btnLogin.classList.add('nouser');
    document.body.classList.add('no-user');
  }
}

// Pasos comunes tras obtener un usuario de Google (popup o One Tap):
// crear doc en Firestore, reservar perfil público, caches locales y
// migrar el progreso anónimo.
async function prepararSesionGoogle(user) {
  const refUsuario = doc(db, 'usuarios', user.uid);
  const docSnap = await getDoc(refUsuario);

  if (!docSnap.exists()) {
    await setDoc(refUsuario, {
      nombre: user.displayName,
      email: user.email,
      creado: serverTimestamp()
    });
  }

  // Reserva transaccional de perfil/código; evita dos generadores de AZ.
  try {
    const perfilPublico = await asegurarPerfilPublico();
    if (perfilPublico?.codigo) localStorage.setItem('azFriendCode', perfilPublico.codigo);
  } catch (e) {
    console.warn('No se pudo guardar el perfil público:', e);
  }
  try {
    localStorage.setItem('cachedUserDisplayName', user.displayName || '');
    localStorage.setItem('cachedUserPhotoURL', user.photoURL || '');
    localStorage.setItem('userID', user.uid);
  } catch (e) {
    console.warn('No se pudo guardar en localStorage:', e);
  }

  // Migrar el progreso anónimo a Firestore antes del reload.
  await fusionarVistosAnonimos(user.uid);
}

async function loginConGoogle() {
  try {
    const result = await signInWithPopup(auth, provider);
    const user = result.user;

    await prepararSesionGoogle(user);

    // Sin reload: onAuthStateChanged(user) actualiza la UI y emite
    // authStateReady; la migración de progreso ya avisó con
    // progreso-vistos-cambio dentro de prepararSesionGoogle.
    updateUIForUser(user);
  } catch (error) {
    if (error.code !== 'auth/popup-closed-by-user') {
      console.error("Error en login:", error);
    }
  }
}

async function logoutConGoogle() {
  try {
    try {
      localStorage.removeItem('cachedUserDisplayName');
      localStorage.removeItem('cachedUserPhotoURL');
      localStorage.removeItem('userID');
    } catch (e) {
      console.warn('No se pudo limpiar localStorage:', e);
    }
    // Quitar el token FCM antes de signOut: las reglas de tokens/{uid}
    // exigen sesión, y sin esto el dispositivo seguiría recibiendo
    // avisos de la cuenta anterior.
    try { await eliminarTokenPushActual(); } catch {}
    try { window.google?.accounts?.id?.disableAutoSelect(); } catch {}
    await signOut(auth);
    // Sin reload: onAuthStateChanged(null) actualiza la UI y emite
    // authStateReady, que ya refresca listas, preferencias y el
    // "continuar viendo" de forma viva.
  } catch (error) {
    console.error('Error al cerrar sesión:', error);
  }
}

function crearmodal(user = false) {
  const loginButton = document.getElementById('btn-login');
  if (!loginButton) return;

  // Limpiar modal existente
  const modalExistente = document.querySelector('.logout-modal');
  if (modalExistente) modalExistente.remove();

  // Los ajustes de la aplicación viven en la sección Preferencias.
  const modal = document.createElement('div');
  modal.className = 'logout-modal';
  modal.innerHTML = `
    <button id="preferencias-btn">Preferencias</button>
    <button id="contacto-link">Contacto</button>
  `;
  
  if (user) {
    modal.innerHTML += `<button id='confirm-logout' class="modal-btn-b">Salir</button>`;
  } else {
    modal.innerHTML = `<button id='confirm-login' class="modal-btn-b">Iniciar sesión</button>` + modal.innerHTML;
  }

  // Botón "Instalar app" debajo del botón principal. Siempre visible
  // mientras la app no esté instalada. Si el navegador no tiene el prompt
  // listo, al pulsarlo se muestra la instrucción manual correspondiente.
  if (!appYaInstalada()) {
    const botonInstall = `<button id="install-app" type="button">Instalar app</button>`;
    const botonLogout = modal.querySelector('#confirm-logout');
    if (botonLogout) {
      botonLogout.insertAdjacentHTML('beforebegin', botonInstall);
    } else {
      modal.querySelector('#confirm-login')?.insertAdjacentHTML('afterend', botonInstall);
    }
  }

  modal.insertAdjacentHTML('beforeend', '<div class="theme-dots" id="theme-dots"></div>');

  document.body.appendChild(modal);

  const themeDots = modal.querySelector('#theme-dots');
  if (themeDots) {
    mountThemeDots(themeDots, {
      onSelect: (theme) => {
        if (auth && auth.currentUser) {
          setDoc(doc(db, 'usuarios', auth.currentUser.uid), {
            theme,
            lastUpdated: serverTimestamp()
          }, { merge: true }).catch(err => console.error("Error guardando tema:", err));
        }
      }
    });
  }

  const posicionarModal = () => {
    const rect = loginButton.getBoundingClientRect();
    modal.style.left = 'auto';
    modal.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  };

  posicionarModal();

  // Evitar que clics en el fondo del modal lo cierren por accidente
  modal.addEventListener('click', (e) => {
    e.stopPropagation();
  });
  
  // ==========================================
  // EVENTOS DEL MODAL
  // ==========================================
  // --- Botones Login / Logout ---
  const loginButtonModal = modal.querySelector('#confirm-login');
  if (loginButtonModal) {
    loginButtonModal.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await loginConGoogle();
    });
  }

  const logoutButton = modal.querySelector('#confirm-logout');
  if (logoutButton) {
    logoutButton.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      await logoutConGoogle();
    });
  }

  // --- Botón Instalar app (PWA) ---
  const installBtn = modal.querySelector('#install-app');
  if (installBtn) {
    installBtn.addEventListener('click', async (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        const { outcome } = await deferredInstallPrompt.userChoice.catch(() => ({}));
        deferredInstallPrompt = null;
        if (outcome === 'accepted') installBtn.remove();
      } else if (esDispositivoIOS()) {
        mostrarPildora('En Safari: botón Compartir → "Añadir a pantalla de inicio"');
      } else {
        mostrarPildora('Abre el menú del navegador y elige "Instalar app" o "Añadir a pantalla de inicio"');
      }
    });
  }

  // --- Botón Preferencias ---
  const preferenciasBtn = modal.querySelector('#preferencias-btn');
  if (preferenciasBtn) {
    preferenciasBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // La navegación es SPA (sin recarga): hay que cerrar el modal a
      // mano o quedaría abierto sobre la sección destino.
      modal.classList.remove('show');
      if (document.getElementById('Preferencias')) {
        history.pushState(null, '', '?Preferencias');
        window.dispatchEvent(new Event('searchchange'));
      } else {
        window.location.href = '/?Preferencias';
      }
    });
  }

  // --- Botón contacto ---
  const contactoBtn = modal.querySelector('#contacto-link');
  if (contactoBtn) {
    contactoBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      modal.classList.remove('show');
      if (document.getElementById('Contacto')) {
        history.pushState(null, '', '?Contacto');
        window.dispatchEvent(new Event('searchchange'));
      } else {
        window.location.href = '/?Contacto';
      }
    });
  }
}

let userCached = null;
let isFirstLoad = true;

const CLAVE_BADGE_SOLICITUDES = 'azBadgeSolicitudes';

function pintarBadgeSolicitudes(btnAmigos, n) {
  let badge = btnAmigos?.querySelector('.badge-amigos');
  if (!btnAmigos || n <= 0) {
    badge?.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'badge-amigos';
    btnAmigos.appendChild(badge);
  }
  if (badge.textContent !== String(n)) badge.textContent = n;
}

// El conteo de solicitudes pendientes ya no se consulta al cargar la
// página: el badge se pinta desde localStorage y se refresca cuando el
// usuario abre el popover/sección de amigos (refrescarBadgeAmigos).

// Pintado instantáneo desde caché, sin esperar a que Auth resuelva
// (mismo criterio que cachedUserDisplayName para el avatar).
try {
  if (localStorage.getItem('userID')) {
    pintarBadgeSolicitudes(
      document.getElementById('btn-amigos'),
      parseInt(localStorage.getItem(CLAVE_BADGE_SOLICITUDES) || '0', 10)
    );
  }
} catch {}

onAuthStateChanged(auth, (user) => {
  if (userCached?.uid === user?.uid && user !== null && !isFirstLoad) {
    return;
  }

  if (isFirstLoad) {
    isFirstLoad = false;
  }

  const usuarioPrevio = userCached;
  userCached = user;
  
  if (!user) {
    updateUIForUser(null);
    iniciarOneTap();
    try {
      localStorage.removeItem('cachedUserDisplayName');
      localStorage.removeItem('cachedUserPhotoURL');
      localStorage.removeItem('userID');
      // Permitir reintentar la carga del tema si otro usuario inicia sesión
      // en la misma pestaña (sessionStorage sobrevive a la navegación SPA).
      sessionStorage.removeItem('temaFS');
      localStorage.removeItem(CLAVE_BADGE_SOLICITUDES);
      pintarBadgeSolicitudes(document.getElementById('btn-amigos'), 0);
    } catch (e) {
      console.warn('No se pudo limpiar localStorage:', e);
    }
    // Solo si venía de una sesión (logout o expiración): reconstruir el
    // "continuar viendo" con las marcas anónimas en vez del historial
    // de Firestore del usuario que acaba de salir.
    if (usuarioPrevio) {
      window.dispatchEvent(new Event('progreso-vistos-cambio'));
    }
  } else {
    updateUIForUser(user);
    try {
      localStorage.setItem('cachedUserDisplayName', user.displayName || '');
      localStorage.setItem('cachedUserPhotoURL', user.photoURL || '');
      localStorage.setItem('userID', user.uid);
    } catch (e) {
      console.warn('No se pudo guardar en localStorage:', e);
    }
    // Sesión ya existente: por si quedó progreso anónimo sin migrar
    // (p. ej. la migración falló por falta de conexión al iniciar sesión).
    fusionarVistosAnonimos(user.uid).catch(() => {});
  }
  
  crearmodal(user);
  document.dispatchEvent(new CustomEvent('authStateReady', { detail: { user } }));
  
  cargarTemaDesdeFirestore();
});

const btnLogin = document.getElementById('btn-login');
if (btnLogin) {
  const handleClickOutside = (event) => {
    const modal = document.querySelector('.logout-modal');
    if (modal && !modal.contains(event.target) && !btnLogin.contains(event.target)) {
      modal.classList.remove('show');
      document.removeEventListener('click', handleClickOutside);
    }
  };

  btnLogin.addEventListener('click', (e) => {
    if (e.target.closest('.logout-modal')) {
      return; 
    }
    const modal = document.querySelector('.logout-modal');
    if (!modal) return;

    // Reposicionar ANTES de mostrar para evitar el salto horizontal
    const rect = btnLogin.getBoundingClientRect();
    modal.style.left = 'auto';
    modal.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;

    const isShowing = modal.classList.toggle('show');

    if (isShowing) {
      setTimeout(() => document.addEventListener('click', handleClickOutside), 0);
      
      window.addEventListener('scroll', () => {
        modal.classList.remove('show');
        document.removeEventListener('click', handleClickOutside);
      }, { once: true });
    } else {
      document.removeEventListener('click', handleClickOutside);
    }
  });
}

// ─────────────────────────────────────────────
// GOOGLE ONE TAP
// ─────────────────────────────────────────────
//
// Muestra la ventanita "Iniciar sesión con Google" al abrir la app
// cuando no hay sesión de Firebase. Con auto_select, si el navegador
// ya tiene una sola sesión de Google activa puede entrar directo sin
// mostrar nada. Google limita la frecuencia: si el usuario cierra el
// aviso, no vuelve a aparecer durante un tiempo (de ahí el "a veces").

let oneTapIntentado = false;
let gisInicializado = false;

// FedCM/One Tap no funciona dentro de WebViews nativos ni en Smart TVs:
// se omite GIS y queda solo el botón manual con signInWithPopup.
function esEntornoSinFedCM() {
  if (window.Capacitor) return true;
  const ua = navigator.userAgent || '';
  if (/Tizen|web0S|SmartTV|Smart-TV|Android TV|BRAVIA|Viera|NetCast|aftv|aftm|AFT[BM]/i.test(ua)) return true;
  if (/; wv\)/.test(ua)) return true;
  return /Android/i.test(ua) && !/Chrome|Firefox|SamsungBrowser|Edge|Opera/i.test(ua);
}

async function onOneTapCredential(response) {
  try {
    const credential = GoogleAuthProvider.credential(response.credential);
    const result = await signInWithCredential(auth, credential);
    await prepararSesionGoogle(result.user);
    // Sin reload: igual que loginConGoogle, el estado de auth se propaga
    // vía onAuthStateChanged → authStateReady.
  } catch (error) {
    console.warn('[OneTap] No se pudo iniciar sesión:', error);
  }
}

function iniciarOneTap() {
  if (oneTapIntentado) return;
  oneTapIntentado = true;

  if (esEntornoSinFedCM()) return;
  if (!googleOneTapClientId || !document.getElementById('btn-login')) return;

  const script = document.createElement('script');
  script.src = 'https://accounts.google.com/gsi/client';
  script.async = true;
  script.defer = true;
  script.onload = () => {
    if (gisInicializado) return;
    try {
      google.accounts.id.initialize({
        client_id: googleOneTapClientId,
        callback: onOneTapCredential,
        auto_select: true,
        use_fedcm_for_prompt: true,
        cancel_on_tap_outside: false,
        context: 'signin',
        itp_support: true
      });
      gisInicializado = true;
      google.accounts.id.prompt();
    } catch (error) {
      console.warn('[OneTap] Error al inicializar:', error);
    }
  };
  script.onerror = () => console.warn('[OneTap] No se pudo cargar el script de Google.');
  document.head.appendChild(script);
}

export { app, auth, db, fusionarVistosAnonimos, loginConGoogle, logoutConGoogle };
