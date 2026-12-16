import { doc, getDoc, setDoc, serverTimestamp } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { auth, db, loginConGoogle, logoutConGoogle } from "./firebase-login.js";
import { cambiarNombrePublico } from "./amigos-api.js";
import { mostrarPildora } from "./utils.js";
import { mountThemeDots } from "./theme-dots.js";

const THEME_CONFIG = {
  themes: ['nocturno', 'sakura', 'anizen', 'ambar'],
  defaultTheme: 'anizen'
};

const temaValido = (tema) => THEME_CONFIG.themes.includes(tema) ? tema : THEME_CONFIG.defaultTheme;

let userCached = null;

const aplicarTema = (tema) => {
  const next = temaValido(tema);
  localStorage.setItem('theme', next);
  window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme: next } }));
};

const actualizarBtnSidebar = () => {
  const btn = document.getElementById('btn-sidebar-toggle');
  if (!btn) return;
  const Colapsard = document.body.classList.contains('sidebar-Colapsard');
  btn.textContent = Colapsard ? 'Mostrar' : 'Ocultar';
};

const guardarCacheUsuario = (user) => {
  try {
    localStorage.setItem('cachedUserDisplayName', user.displayName || '');
    localStorage.setItem('cachedUserPhotoURL', user.photoURL || '');
    localStorage.setItem('userID', user.uid);
  } catch (e) {
    console.warn('[Preferencias] Error guardando usuario:', e);
  }
};

const updateUIForUser = (user) => {
  const btnAuth = document.getElementById('btn-auth');
  const userInfo = document.getElementById('user-info');
  if (!btnAuth) {
    console.warn('[Preferencias] #btn-auth no encontrado');
    return;
  }

  if (user) {
    const primerNombre = (user.displayName || localStorage.getItem('cachedUserDisplayName') || '').split(' ')[0] || 'Usuario';
    if (userInfo) {
      const h3 = userInfo.querySelector('h3');
      const p = userInfo.querySelector('p');
      if (h3) h3.textContent = primerNombre;
      if (p) p.textContent = user.email || 'Sesión activa';
    }
    btnAuth.textContent = 'Cerrar sesión';
    const pNombre = document.getElementById('nombre-publico-actual');
    if (pNombre) pNombre.textContent = user.displayName || '—';
  } else {
    if (userInfo) {
      const h3 = userInfo.querySelector('h3');
      const p = userInfo.querySelector('p');
      if (h3) h3.textContent = 'Estado de sesión';
      if (p) p.textContent = 'Invitado';
    }
    btnAuth.textContent = 'Iniciar sesión';
    const pNombre = document.getElementById('nombre-publico-actual');
    if (pNombre) pNombre.textContent = 'Inicia sesión para cambiarlo';
  }
};

const exportarDatos = async (btnElement) => {
  if (!auth.currentUser) {
    document.getElementById('btn-auth').click();
    return;
  }

  const originalText = btnElement.textContent;
  btnElement.textContent = 'Exportando...';
  btnElement.disabled = true;

  try {
    const userId = auth.currentUser.uid;
    const userRef = doc(db, 'usuarios', userId);

    const serializarValor = (value) => {
      if (value && typeof value.toDate === 'function') {
        return value.toDate().toISOString();
      }
      return value;
    };

    const getAnimesDeDoc = async (docRef) => {
      try {
        const snap = await getDoc(docRef);
        if (!snap.exists()) return [];
        return snap.data().animes || [];
      } catch (error) {
        console.warn('[Preferencias] error leyendo', docRef.path, error);
        return [];
      }
    };

    const [perfilSnap, pendiente, viendo, visto, favoritos] = await Promise.all([
      getDoc(userRef),
      getAnimesDeDoc(doc(db, 'usuarios', userId, 'estados', 'pendiente')),
      getAnimesDeDoc(doc(db, 'usuarios', userId, 'estados', 'viendo')),
      getAnimesDeDoc(doc(db, 'usuarios', userId, 'estados', 'visto')),
      getAnimesDeDoc(doc(db, 'usuarios', userId, 'favoritos', 'lista'))
    ]);

    const perfil = perfilSnap.exists() ? perfilSnap.data() : {};

    const userData = {
      usuario: {
        uid: userId,
        email: perfil.email || auth.currentUser.email,
        displayName: perfil.nombre || auth.currentUser.displayName,
        photoURL: auth.currentUser.photoURL,
        theme: perfil.theme || localStorage.getItem('theme') || null,
        creado: serializarValor(perfil.creado) || null,
        lastUpdated: serializarValor(perfil.lastUpdated) || null
      },
      animes: {
        pendiente,
        viendo,
        visto,
        favoritos
      },
      fechaExportacion: new Date().toISOString()
    };

    const blob = new Blob([JSON.stringify(userData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `anime-data-${userId.slice(0, 8)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    btnElement.textContent = '¡Listo!';
  } catch (error) {
    console.error('[Preferencias] Error al exportar datos:', error);
    btnElement.textContent = 'Error';
  } finally {
    setTimeout(() => {
      btnElement.textContent = originalText;
      btnElement.disabled = false;
    }, 2000);
  }
};

function initPreferencias() {
  if (window.__preferenciasInit) {
    return;
  }
  window.__preferenciasInit = true;

  const cachedName = localStorage.getItem('cachedUserDisplayName');
  if (cachedName) {
    updateUIForUser({
      displayName: cachedName,
      email: 'Sesión activa'
    });
  }

  const themeDots = document.getElementById('theme-dots');
  if (themeDots) {
    mountThemeDots(themeDots, {
      onSelect: (theme) => {
        if (auth.currentUser) {
          setDoc(doc(db, 'usuarios', auth.currentUser.uid), {
            theme,
            lastUpdated: serverTimestamp()
          }, { merge: true }).catch(err => console.error('[Preferencias] Error guardando tema:', err));
        }
      }
    });
  }

  const selectNavMode = document.getElementById('select-nav-mode');
  if (selectNavMode) {
    const aplicarNavMode = (modo) => {
      const esSidebar = modo === 'sidebar';
      localStorage.setItem('navMode', esSidebar ? 'sidebar' : 'pc');
      document.body.classList.toggle('nav-pc', !esSidebar);
      document.body.classList.toggle('nav-sidebar', esSidebar);
      if (esSidebar) {
        document.body.classList.toggle('sidebar-Colapsard', localStorage.getItem('sidebarColapsard') === 'true');
      } else {
        document.body.classList.remove('sidebar-Colapsard');
      }
      actualizarBtnSidebar();
      window.dispatchEvent(new Event('resize'));
    };

    const modoActual = localStorage.getItem('navMode') === 'sidebar' ? 'sidebar' : 'pc';
    selectNavMode.value = modoActual;
    aplicarNavMode(modoActual);
    selectNavMode.addEventListener('change', (e) => aplicarNavMode(e.target.value));
  }

  const btnSidebarToggle = document.getElementById('btn-sidebar-toggle');
  if (btnSidebarToggle) {
    actualizarBtnSidebar();
    btnSidebarToggle.addEventListener('click', (e) => {
      e.preventDefault();
      document.body.classList.toggle('sidebar-Colapsard');
      const newState = document.body.classList.contains('sidebar-Colapsard');
      localStorage.setItem('sidebarColapsard', newState);
      actualizarBtnSidebar();
    });
  } else {
    console.warn('[Preferencias] #btn-sidebar-toggle no encontrado');
  }

  const aplicarAnimaciones = (activas) => {
    document.body.classList.toggle('animaciones-off', !activas);
    localStorage.setItem('animaciones', String(activas));
    window.dispatchEvent(new CustomEvent('estadoAnimacionesCambiado', {
      detail: { activas }
    }));
  };

  const toggleAnimaciones = document.getElementById('toggle-animaciones');
  const avisoAhorroBateria = document.getElementById('ahorro-bateria-aviso');
  if (toggleAnimaciones) {
    const animacionesOn = localStorage.getItem('animaciones') !== 'false';
    const ahorroBateriaActivo = localStorage.getItem('ahorroBateriaActivo') === 'true';

    const actualizarEstadoAhorroBateria = (activo) => {
      // El interruptor refleja el estado efectivo: aunque la preferencia manual
      // esté activa, el ahorro temporalmente mantiene las animaciones apagadas.
      toggleAnimaciones.checked = activo
        ? false
        : localStorage.getItem('animaciones') !== 'false';

      const animacionesEfectivas = !activo && localStorage.getItem('animaciones') !== 'false';
      document.body.classList.toggle('animaciones-off', !animacionesEfectivas);
      window.dispatchEvent(new CustomEvent('estadoAnimacionesCambiado', {
        detail: { activas: animacionesEfectivas }
      }));
      if (avisoAhorroBateria) avisoAhorroBateria.style.display = activo ? 'block' : 'none';
    };

    actualizarEstadoAhorroBateria(ahorroBateriaActivo);

    // El aviso informa del estado, pero el control manual siempre debe poder usarse.
    if (ahorroBateriaActivo) {
      // No llamamos a aplicarAnimaciones aquí: esa función actualizaría la
      // preferencia manual y volvería a encender los efectos por accidente.
      document.body.classList.add('animaciones-off');
      if (avisoAhorroBateria) avisoAhorroBateria.style.display = 'block';
    } else {
      aplicarAnimaciones(animacionesOn);
    }

    window.addEventListener('estadoAhorroBateria', (event) => {
      actualizarEstadoAhorroBateria(event.detail.activo);
    });

    toggleAnimaciones.addEventListener('change', () => {
      // Solo anulamos el ahorro automático si está actuando en este momento
      // por batería baja. Si solo está configurado, se conserva habilitado.
      const ahorroBateriaEstaActuando = localStorage.getItem('ahorroBateriaActivo') === 'true';
      if (toggleAnimaciones.checked && ahorroBateriaEstaActuando) {
        localStorage.setItem('ahorroBateriaAuto', 'false');
        localStorage.setItem('ahorroBateriaActivo', 'false');
        if (toggleAhorroBateria) toggleAhorroBateria.checked = false;
        if (avisoAhorroBateria) avisoAhorroBateria.style.display = 'none';
      }
      aplicarAnimaciones(toggleAnimaciones.checked);
      // location.reload();
    });
  }

  const toggleAhorroBateria = document.getElementById('toggle-ahorro-bateria');
  if (toggleAhorroBateria) {
    const ahorroBateriaOn = localStorage.getItem('ahorroBateriaAuto') !== 'false';
    toggleAhorroBateria.checked = ahorroBateriaOn;
    localStorage.setItem('ahorroBateriaAuto', String(ahorroBateriaOn));
    toggleAhorroBateria.addEventListener('change', () => {
      localStorage.setItem('ahorroBateriaAuto', String(toggleAhorroBateria.checked));

      // Solicita al detector de batería una evaluación inmediata, en lugar de
      // esperar un cambio de nivel/carga o una recarga de la página.
      window.dispatchEvent(new CustomEvent('configuracionAhorroBateriaCambiada'));

      // Respaldo para esta pantalla si el detector global todavía no terminó
      // de cargarse: sincroniza los controles con el estado actual de batería.
      if (navigator.getBattery) {
        navigator.getBattery().then((battery) => {
          const activo = toggleAhorroBateria.checked && battery.level <= 0.20 && !battery.charging;
          localStorage.setItem('ahorroBateriaActivo', String(activo));
          window.dispatchEvent(new CustomEvent('estadoAhorroBateria', {
            detail: { activo }
          }));
        }).catch(() => {});
      }
    });
  }

  const selectCV = document.getElementById('select-cv');
  if (selectCV) {
    const currentCV = localStorage.getItem('continuar_viendo_pos') || 'cv-main';
    selectCV.value = currentCV;
    document.body.classList.remove('cv-main', 'cv-sidebar', 'cv-ambas');
    document.body.classList.add(currentCV);
    selectCV.addEventListener('change', (e) => {
      const nextCV = e.target.value;
      localStorage.setItem('continuar_viendo_pos', nextCV);
      document.body.classList.remove('cv-main', 'cv-sidebar', 'cv-ambas');
      document.body.classList.add(nextCV);
    });
  }

  const selectNav = document.getElementById('select-nav');
  if (selectNav) {
    const currentNav = localStorage.getItem('indexpaginationPosition') || 'floating';
    selectNav.value = currentNav;
    selectNav.addEventListener('change', (e) => {
      const nextNav = e.target.value;
      localStorage.setItem('indexpaginationPosition', nextNav);
      const indexpagination = document.getElementById('indexpagination');
      if (indexpagination) {
        indexpagination.classList.remove('top', 'bottom', 'floating', 'fixed');
        indexpagination.classList.add(nextNav);
      }
    });
  }

  const toggleAdblock = document.getElementById('toggle-adblock');
  if (toggleAdblock) {
    const adblockOn = localStorage.getItem('bloquearAnuncios') !== 'false';
    toggleAdblock.checked = adblockOn;
    toggleAdblock.addEventListener('change', () => {
      localStorage.setItem('bloquearAnuncios', String(toggleAdblock.checked));
    });
  }

  const toggleCine = document.getElementById('toggle-cine');
  if (toggleCine) {
    toggleCine.checked = localStorage.getItem('cineActivo') === 'true';
    toggleCine.addEventListener('change', () => {
      localStorage.setItem('cineActivo', String(toggleCine.checked));
    });
  }

  const toggleBorderCard = document.getElementById('toggle-border-card');
  if (toggleBorderCard) {
    const guardado = localStorage.getItem('borderCard');
    const redondeadasOff = guardado === '0' || guardado === '0';
    toggleBorderCard.checked = !redondeadasOff;
    toggleBorderCard.addEventListener('change', () => {
      const valor = toggleBorderCard.checked ? '12px' : '0';
      localStorage.setItem('borderCard', valor);
      // 'initial' deja la variable sin valor: border-radius y los
      // calc(var(--border-card) + Npx) resuelven a 0 sin sumar píxeles.
      document.documentElement.style.setProperty(
        '--border-card', toggleBorderCard.checked ? '12px' : 'initial'
      );
      window.dispatchEvent(new CustomEvent('borderCardCambiado'));
    });
  }

  const toggleModoMaraton = document.getElementById('toggle-modo-maraton');
  if (toggleModoMaraton) {
    toggleModoMaraton.checked = localStorage.getItem('modoMaraton') === 'true';
    toggleModoMaraton.addEventListener('change', () => {
      localStorage.setItem('modoMaraton', String(toggleModoMaraton.checked));
    });
  }

  // Toda la fila de una opción binaria activa su interruptor. El input es
  // 0x0 e invisible, así que sin esto el slider no togglearía nada.
  document.querySelectorAll('.setting-row-toggle').forEach((fila) => {
    const input = fila.querySelector('.toggle-switch input[type="checkbox"]');
    if (!input) return;
    fila.addEventListener('click', (e) => {
      if (e.target.closest('a, button, select, input')) return;
      input.click();
    });
  });

  const selectServers = document.getElementById('select-servers');
  if (selectServers) {
    const currentServer = localStorage.getItem('serverPreference') || 'sub';
    selectServers.value = currentServer === 'dob' ? 'dob' : 'sub';
    selectServers.addEventListener('change', (e) => {
      localStorage.setItem('serverPreference', e.target.value);
    });
  }

  const btnExport = document.getElementById('btn-export-data');
  if (btnExport) {
    btnExport.addEventListener('click', (e) => {
      e.preventDefault();
      exportarDatos(btnExport);
    });
  }

  const btnClearCache = document.getElementById('btn-clear-cache');
  if (btnClearCache) {
    btnClearCache.addEventListener('click', async (e) => {
      e.preventDefault();
      const originalText = btnClearCache.textContent;
      btnClearCache.textContent = 'Limpiando...';
      btnClearCache.disabled = true;

      try {
        localStorage.clear();
        sessionStorage.clear();
        if ('caches' in window) {
          const cacheNames = await caches.keys();
          await Promise.all(cacheNames.map(name => caches.delete(name)));
        }
        btnClearCache.textContent = '¡Listo!';
        setTimeout(() => window.location.reload(), 1000);
      } catch (error) {
        console.error('[Preferencias] Error limpiando caché:', error);
        btnClearCache.textContent = 'Error';
        setTimeout(() => {
          btnClearCache.textContent = originalText;
          btnClearCache.disabled = false;
        }, 2000);
      }
    });
  }

  const btnAuth = document.getElementById('btn-auth');
  if (btnAuth) {
    btnAuth.addEventListener('click', (e) => {
      e.preventDefault();
      const loggedIn = !!(auth.currentUser || userCached);
      if (loggedIn) {
        logoutConGoogle();
      } else {
        loginConGoogle();
      }
    });
  }

  const modalNombre = document.getElementById('modal-cambiar-nombre');
  const btnCambiarNombre = document.getElementById('btn-cambiar-nombre');
  if (modalNombre && btnCambiarNombre) {
    const inputNombre = modalNombre.querySelector('#input-nombre-publico');
    const btnNombreCancelar = modalNombre.querySelector('#btn-nombre-cancelar');
    const btnNombreConfirmar = modalNombre.querySelector('#btn-nombre-confirmar');
    const cerrarModalNombre = () => modalNombre.classList.add('hidden');

    btnCambiarNombre.addEventListener('click', (e) => {
      e.preventDefault();
      if (!(auth.currentUser || userCached)) {
        document.getElementById('btn-auth')?.click();
        return;
      }
      inputNombre.value = auth.currentUser?.displayName
        || localStorage.getItem('cachedUserDisplayName')
        || '';
      modalNombre.classList.remove('hidden');
      requestAnimationFrame(() => inputNombre.focus());
    });

    btnNombreCancelar.addEventListener('click', cerrarModalNombre);
    modalNombre.querySelector('.nombre-modal-fondo').addEventListener('click', cerrarModalNombre);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !modalNombre.classList.contains('hidden')) cerrarModalNombre();
    });
    inputNombre.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') btnNombreConfirmar.click();
    });

    btnNombreConfirmar.addEventListener('click', async () => {
      const nombre = inputNombre.value.trim();
      if (!nombre) {
        mostrarPildora('Escribe un nombre', 'error');
        return;
      }
      btnNombreConfirmar.disabled = true;
      try {
        await cambiarNombrePublico(nombre);
        cerrarModalNombre();
        updateUIForUser(auth.currentUser);
        mostrarPildora('Nombre actualizado', 'success');
      } catch (error) {
        console.error('[Preferencias] Error cambiando nombre:', error);
        mostrarPildora(error?.message || 'No se pudo cambiar el nombre', 'error');
      } finally {
        btnNombreConfirmar.disabled = false;
      }
    });
  }
}

initPreferencias();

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
      aplicarTema(docSnap.data().theme);
    }
  } catch (error) {
    sessionStorage.removeItem('temaFS');
    console.error('[Preferencias] Error al cargar tema desde Firestore:', error);
  }
};

auth.onAuthStateChanged((user) => {
  userCached = user;
  if (!user) {
    updateUIForUser(null);
  } else {
    updateUIForUser(user);
    guardarCacheUsuario(user);
    cargarTemaDesdeFirestore();
  }
});
