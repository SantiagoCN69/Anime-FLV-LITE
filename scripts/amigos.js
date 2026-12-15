import {
  observarSesion,
  usuarioActual,
  asegurarPerfilPublico,
  buscarUsuarios,
  enviarSolicitudAMigo,
  listarSolicitudes,
  responderSolicitud,
  cancelarSolicitud,
  listarAmigos,
  eliminarAmigo,
  abrirConversacion,
  enviarMensaje,
  suscribirMensajes,
  cargarMensajesAnteriores,
  suscribirLeidoPorOtro,
  marcarMensajesLeidos,
  vaciarConversacion,
  idConversacion,
  activarNotificacionesPush
} from './amigos-api.js';
import { mostrarPildora, mostrarFondoHoja, ocultarFondoHoja } from './utils.js';
import {
  refrescarBadgeAmigos,
  suscribirNoLeidos,
  suscribirBandejaCompartida,
  suscribirEstadosCompartidos,
  sincronizarEstadosAmigos,
  activarFeedAmigos,
  soltarEstadosAmigos,
  formatearUltimoMensaje,
  htmlActividadAmigo,
  sincronizarChecksUltimo,
  establecerChatAbierto
} from './amigos-popover.js';

const $ = (sel) => document.querySelector(sel);

const els = {
  listaAmigos: $('#lista-amigos'),
  inputBuscar: $('#input-buscar-amigo'),
  resultadosBuscar: $('#resultados-buscar-amigo'),
  miCodigo: $('#mi-codigo'),
  badgeSolicitudes: $('#badge-solicitudes'),
  tabAmigos: $('#tab-amigos'),
  tabSolicitudes: $('#tab-solicitudes'),
  solicitudesRecibidas: $('#solicitudes-recibidas'),
  solicitudesEnviadas: $('#solicitudes-enviadas'),
  chatVacio: $('#chat-vacio'),
  chatActivo: $('#chat-activo'),
  chatAmigoFoto: $('#chat-amigo-foto'),
  chatAmigoNombre: $('#chat-amigo-nombre'),
  chatAmigoEstado: $('#chat-amigo-estado'),
  btnChatMenu: $('#btn-chat-menu'),
  chatMenu: $('#chat-menu'),
  btnVaciarChat: $('#btn-vaciar-chat'),
  btnEliminarAmigo: $('#btn-eliminar-amigo'),
  btnVolverAmigos: $('#btn-volver-amigos'),
  layoutAmigos: document.querySelector('.amigos-layout'),
  mensajes: $('#mensajes'),
  btnBajarMensajes: $('#btn-bajar-mensajes'),
  badgeNuevosMensajes: $('#badge-nuevos-mensajes'),
  formMensaje: $('#form-mensaje'),
  inputMensaje: $('#input-mensaje'),
  btnEnviarMensaje: $('#btn-enviar-mensaje'),
  btnPickerAnime: $('#btn-picker-anime'),
  pickerAnime: $('#picker-anime'),
  inputBuscarAnime: $('#input-buscar-anime-chat'),
  resultadosAnime: $('#resultados-anime-chat'),
  modalConfirmar: $('#modal-confirmar'),
  modalConfirmarTitulo: $('#modal-confirmar-titulo'),
  modalConfirmarTexto: $('#modal-confirmar-texto'),
  btnModalCancelar: $('#btn-modal-cancelar'),
  btnModalConfirmar: $('#btn-modal-confirmar')
};
let amigosCache = [];
// true cuando listarAmigos ya se resolvió al menos una vez: antes de
// eso, una lista vacía significa "cargando", no "sin amigos".
let amigosCargados = false;
let noLeidosMapa = new Map();
let bandejaMapa = new Map();
let estadosMapa = new Map();
let descartarNoLeidos = null;
let descartarBandeja = null;
let descartarEstados = null;
let amigoActivo = null;
let chatInicializado = false;
let chatLeidoPorOtro = false;
let idsMensajesVistos = new Set();
// Ids de mensajes propios cuya lectura el otro ya confirmó. Sobrevive a
// envíos nuevos: una ráfaga leída no vuelve a "Enviado" al mandar otra.
let idsMensajesLeidos = new Set();
let timerBusqueda = null;
let versionBusqueda = 0;
let timerBusquedaAnime = null;

function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function avatarHtml(foto) {
  const src = foto || 'icons/user.svg';
  return `<img src="${escaparHtml(src)}" alt="" loading="lazy" onerror="this.src='icons/user.svg'">`;
}

function avatarConEstadoHtml(foto, online) {
  return `
    <span class="amigo-avatar-wrap">
      ${avatarHtml(foto)}
      <span class="estado-punto${online ? ' online' : ''}" aria-hidden="true"></span>
    </span>`;
}

// ---------- Tabs ----------

function activarTab(tab) {
  document.querySelectorAll('.amigos-tab').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  els.tabAmigos.classList.toggle('hidden', tab !== 'amigos');
  els.tabSolicitudes.classList.toggle('hidden', tab !== 'solicitudes');
}

document.querySelectorAll('.amigos-tab').forEach(btn => {
  btn.addEventListener('click', () => {
    activarTab(btn.dataset.tab);
    if (btn.dataset.tab === 'solicitudes') cargarSolicitudes();
  });
});

const tabInicial = new URLSearchParams(location.search).get('tab');
if (tabInicial === 'solicitudes') activarTab('solicitudes');

// ---------- Perfil propio ----------

const CLAVE_CODIGO_AMIGO = 'azFriendCode';

function renderBotonCodigo(codigo) {
  els.miCodigo.innerHTML = `Tu código: <button type="button" id="btn-copiar-codigo" title="Toca para copiar">${escaparHtml(codigo)}</button>`;
  $('#btn-copiar-codigo')?.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(codigo);
      mostrarPildora('Código copiado', 'success');
    } catch {
      mostrarPildora('No se pudo copiar', 'error');
    }
  });
}

async function iniciarPerfil() {
  const codigoCache = localStorage.getItem(CLAVE_CODIGO_AMIGO);
  if (codigoCache) {
    renderBotonCodigo(codigoCache);
    return;
  }

  const perfil = await asegurarPerfilPublico();
  if (!perfil) return;

  if (perfil.codigo !== codigoCache) {
    localStorage.setItem(CLAVE_CODIGO_AMIGO, perfil.codigo);
    renderBotonCodigo(perfil.codigo);
  }
}

// ---------- Amigos ----------

function leerCacheAmigos(uid) {
  try {
    const data = JSON.parse(localStorage.getItem(`azAmigosCache:${uid}`));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function guardarCacheAmigos(uid, lista) {
  try {
    const minimo = lista.map(a => ({ uid: a.uid, nombre: a.nombre, foto: a.foto, codigo: a.codigo }));
    localStorage.setItem(`azAmigosCache:${uid}`, JSON.stringify(minimo));
  } catch {}
}

// Destino de chat recordado por código AZ-XXXXXX: permite abrir el chat
// de un deep link al instante aunque la lista de amigos cacheada ya no
// lo tenga. Se reconcilia contra la lista fresca al cargar, así que si
// la persona ya no es amiga el chat se cierra igual que antes.
function guardarDestinoChat(amigo) {
  try {
    const codigo = (amigo.codigo || '').toUpperCase();
    if (!codigo) return;
    const destino = { uid: amigo.uid, nombre: amigo.nombre, foto: amigo.foto, codigo };
    localStorage.setItem(`azChatDestino:${codigo}`, JSON.stringify(destino));
  } catch {}
}

function leerDestinoChat(codigo) {
  try {
    const data = JSON.parse(localStorage.getItem(`azChatDestino:${codigo}`));
    return data && data.uid ? data : null;
  } catch {
    return null;
  }
}

function ordenarAmigosPorReciente(lista) {
  return [...lista].sort((a, b) => {
    const tsA = bandejaMapa.get(a.uid)?.actualizado || 0;
    const tsB = bandejaMapa.get(b.uid)?.actualizado || 0;
    return tsB - tsA;
  });
}

function htmlSkeletonMensajes() {
  return [
    '<div class="sk-msg suyo" style="width:55%"></div>',
    '<div class="sk-msg mio" style="width:40%"></div>',
    '<div class="sk-msg suyo" style="width:65%"></div>',
    '<div class="sk-msg mio" style="width:45%"></div>'
  ].join('');
}

async function cargarAmigos() {
  const uid = usuarioActual()?.uid;
  const cache = uid ? leerCacheAmigos(uid) : [];
  if (cache.length) {
    amigosCache = cache;
    sincronizarEstadosAmigos(cache.map(a => a.uid));
    renderAmigos();
  }
  try {
    const lista = await listarAmigos();
    amigosCache = lista;
    amigosCargados = true;
    if (uid) guardarCacheAmigos(uid, lista);
    sincronizarEstadosAmigos(lista.map(a => a.uid));
  } catch (e) {
    console.error('Error cargando amigos:', e);
    amigosCargados = true;
    if (!cache.length) amigosCache = [];
  }
  renderAmigos();
}

function actualizarEstadoChatHeader() {
  if (!els.chatAmigoEstado) return;
  if (!amigoActivo) {
    els.chatAmigoEstado.textContent = '';
    return;
  }
  const estado = estadosMapa.get(amigoActivo.uid) || null;
  const online = Boolean(estado?.online);
  const actividad = htmlActividadAmigo(estado);
  els.chatAmigoEstado.innerHTML = online
    ? (actividad || 'En línea')
    : (actividad || 'Desconectado');
  els.chatAmigoEstado.classList.toggle('online', online);
}

function actualizarEstadosAmigos() {
  els.listaAmigos.querySelectorAll('.amigo-item[data-amigo-uid]').forEach(item => {
    const estado = estadosMapa.get(item.dataset.amigoUid) || null;
    item.querySelector('.estado-punto')?.classList.toggle('online', Boolean(estado?.online));
    const actividad = htmlActividadAmigo(estado, true);
    const info = item.querySelector('.amigo-info');
    let pie = info?.querySelector('.amigo-info-pie');
    if (actividad && info) {
      if (!pie) {
        pie = document.createElement('div');
        pie.className = 'amigo-info-pie';
        info.appendChild(pie);
      }
      pie.querySelector('.amigo-actividad')?.remove();
      pie.insertAdjacentHTML('beforeend', actividad);
    } else {
      pie?.querySelector('.amigo-actividad')?.remove();
    }
  });
  actualizarEstadoChatHeader();
}

function actualizarBadgesNoLeidos() {
  const uid = usuarioActual()?.uid;
  if (!uid) return;
  els.listaAmigos.querySelectorAll('.amigo-item[data-amigo-uid]').forEach(item => {
    const amigoUid = item.dataset.amigoUid;
    const convId = idConversacion(uid, amigoUid);
    const badge = item.querySelector('.badge-no-leidos');
    const n = noLeidosMapa.get(convId) || 0;
    if (n) {
      if (!badge) {
        const span = document.createElement('span');
        span.className = 'badge-no-leidos';
        item.appendChild(span);
      }
      const el = item.querySelector('.badge-no-leidos');
      el.textContent = n > 99 ? '99+' : String(n);
    } else {
      badge?.remove();
    }

    const info = item.querySelector('.amigo-info');
    const ultimo = formatearUltimoMensaje(bandejaMapa.get(amigoUid), uid);
    let pie = info?.querySelector('.amigo-info-pie');
    let sub = pie?.querySelector('.amigo-ultimo-msg');
    if (ultimo && info) {
      if (!pie) {
        pie = document.createElement('div');
        pie.className = 'amigo-info-pie';
        info.appendChild(pie);
      }
      if (!sub) {
        sub = document.createElement('span');
        sub.className = 'amigo-ultimo-msg';
        pie.insertBefore(sub, pie.querySelector('.amigo-actividad'));
      }
      sub.textContent = ultimo;
      sub.classList.toggle('sin-leer', n > 0);
    } else {
      sub?.remove();
      if (pie && !pie.querySelector('.amigo-actividad')) pie.remove();
    }
    sincronizarChecksUltimo(item, amigoUid, uid);
  });
}

function renderAmigos() {
  if (amigosCache.length === 0) {
    // Vacío real solo si listarAmigos ya respondió; si no, la primera
    // carga sigue en curso (la bandeja puede repintar antes).
    els.listaAmigos.innerHTML = amigosCargados
      ? '<p class="span-carga amigos-vacio">Aún no tienes amigos. Busca por nombre o código arriba para agregar.</p>'
      : '<p class="span-carga amigos-vacio">Cargando...</p>';
    return;
  }
  const uid = usuarioActual()?.uid;
  const ordenados = ordenarAmigosPorReciente(amigosCache);
  els.listaAmigos.innerHTML = '';

  ordenados.forEach(amigo => {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = 'amigo-item' + (amigoActivo?.uid === amigo.uid ? ' activo' : '');
    item.dataset.amigoUid = amigo.uid;
    const convId = uid ? idConversacion(uid, amigo.uid) : null;
    const n = convId ? (noLeidosMapa.get(convId) || 0) : 0;
    const entradaBandeja = bandejaMapa.get(amigo.uid);
    const ultimo = formatearUltimoMensaje(entradaBandeja, uid);
    const estado = estadosMapa.get(amigo.uid) || null;
    const online = Boolean(estado?.online);
    const actividad = htmlActividadAmigo(estado, true);

    item.innerHTML = `
      ${avatarConEstadoHtml(amigo.foto, online)}
      <div class="amigo-info">
        <span class="amigo-nombre">${escaparHtml(amigo.nombre)}</span>
        ${ultimo || actividad ? `<div class="amigo-info-pie">${ultimo ? `<span class="amigo-ultimo-msg${n ? ' sin-leer' : ''}">${escaparHtml(ultimo)}</span>` : ''}${actividad}</div>` : ''}
      </div>
      ${n ? `<span class="badge-no-leidos">${n > 99 ? '99+' : n}</span>` : ''}`;
    item.addEventListener('click', (e) => {
      if (e.target.closest('a')) return;
      abrirChat(amigo);
    });
    els.listaAmigos.appendChild(item);
    sincronizarChecksUltimo(item, amigo.uid, uid);
  });
}

// ---------- Búsqueda de usuarios ----------

const campoBuscar = (() => {
  if (!els.inputBuscar) return null;
  const wrap = document.createElement('div');
  wrap.className = 'amigos-buscador-campo';
  els.inputBuscar.parentNode.insertBefore(wrap, els.inputBuscar);
  wrap.appendChild(els.inputBuscar);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn-limpiar-busqueda hidden';
  btn.setAttribute('aria-label', 'Limpiar búsqueda');
  btn.textContent = '×';
  wrap.appendChild(btn);

  btn.addEventListener('click', () => {
    limpiarBusqueda();
    els.inputBuscar.focus();
  });

  return { wrap, btn };
})();

function limpiarBusqueda() {
  if (!els.inputBuscar) return;
  clearTimeout(timerBusqueda);
  els.inputBuscar.value = '';
  actualizarBotonLimpiar();
  els.resultadosBuscar.innerHTML = '';
  els.resultadosBuscar.classList.add('hidden');
  els.listaAmigos.classList.remove('hidden');
}

function actualizarBotonLimpiar() {
  if (!campoBuscar || !els.inputBuscar) return;
  const hayTexto = els.inputBuscar.value.length > 0;
  campoBuscar.btn.classList.toggle('hidden', !hayTexto);
  campoBuscar.wrap.classList.toggle('con-limpiar', hayTexto);
}

els.inputBuscar?.addEventListener('input', () => {
  clearTimeout(timerBusqueda);
  const version = ++versionBusqueda;
  actualizarBotonLimpiar();
  const texto = els.inputBuscar.value.trim();
  els.listaAmigos.classList.toggle('hidden', texto.length >= 3);
  if (texto.length < 3) {
    els.resultadosBuscar.innerHTML = '';
    els.resultadosBuscar.classList.add('hidden');
    return;
  }
  timerBusqueda = setTimeout(() => buscarYRenderizar(texto, version), 500);
});

async function buscarYRenderizar(texto, version) {
  try {
    const resultados = await buscarUsuarios(texto);
    if (version !== versionBusqueda || els.inputBuscar.value.trim() !== texto) return;
    renderResultadosBusqueda(resultados);
  } catch (e) {
    console.error('Error buscando usuarios:', e);
    els.resultadosBuscar.innerHTML = '<p class="span-carga amigos-vacio">Error al buscar.</p>';
    els.resultadosBuscar.classList.remove('hidden');
  }
}

function renderResultadosBusqueda(resultados) {
  els.resultadosBuscar.classList.remove('hidden');
  if (resultados.length === 0) {
    els.resultadosBuscar.innerHTML = '<p class="span-carga amigos-vacio">Sin usuarios encontrados.</p>';
    return;
  }
  els.resultadosBuscar.innerHTML = '';
  resultados.forEach(usuario => {
    const yaAmigo = amigosCache.some(a => a.uid === usuario.uid);
    const item = document.createElement('div');
    item.className = 'resultado-usuario';
    item.innerHTML = `
      ${avatarHtml(usuario.foto)}
      <div class="resultado-usuario-info">
        <strong>${escaparHtml(usuario.nombre)}</strong>
        <small>${escaparHtml(usuario.codigo || '')}</small>
      </div>`;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn-agregar-amigo';
    btn.textContent = yaAmigo ? 'Amigos' : 'Agregar';
    btn.disabled = yaAmigo;
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      try {
        const res = await enviarSolicitudAMigo(usuario.uid);
        mostrarPildora(res.mensaje, res.estado === 'error' ? 'error' : 'success');
        if (res.estado === 'aceptada' || res.estado === 'ya_amigos') cargarAmigos();
        // Recarga forzada: el caché de 30s de cargarSolicitudes() dejaría
        // "Enviadas" sin la solicitud recién creada al abrir la pestaña.
        if (res.estado !== 'error') cargarSolicitudes(true);
        else actualizarBadgeSolicitudes();
        if (res.estado !== 'error') limpiarBusqueda();
        btn.textContent = res.estado === 'error' ? 'Agregar' : 'Enviada';
        btn.disabled = res.estado !== 'error';
      } catch (e) {
        console.error(e);
        mostrarPildora('No se pudo enviar la solicitud', 'error');
        btn.disabled = false;
      }
    });
    item.appendChild(btn);
    els.resultadosBuscar.appendChild(item);
  });
}

// ---------- Solicitudes ----------

let solicitudesCache = null;
let solicitudesFirma = '';
let solicitudesTs = 0;
const SOLICITUDES_TTL = 30000;
let solicitudEnCurso = null;

function firmaSolicitudes(data) {
  const firma = (l) => (l || []).map(s => `${s.id}:${s.estado}:${s.otroNombre || ''}`).join('|');
  return `${firma(data?.recibidas)}#${firma(data?.enviadas)}`;
}

function pintarBadgeSolicitudes(n) {
  els.badgeSolicitudes.textContent = n > 0 ? n : '';
  els.badgeSolicitudes.classList.toggle('hidden', n === 0);
  refrescarBadgeAmigos(n);
}

function cargarSolicitudes(forzar = false) {
  if (solicitudEnCurso) {
    // Si hay una carga en vuelo y se pide forzar (p. ej. tras enviar una
    // solicitud), esperarla y recargar detrás: devolver la promesa en
    // curso podría traer datos anteriores a la escritura y quedar
    // cacheados como frescos durante 30s.
    if (forzar) return solicitudEnCurso.then(() => cargarSolicitudes(true));
    return solicitudEnCurso;
  }
  if (!forzar && solicitudesCache && Date.now() - solicitudesTs < SOLICITUDES_TTL) {
    pintarBadgeSolicitudes(solicitudesCache.recibidas.length);
    return Promise.resolve();
  }
  solicitudEnCurso = (async () => {
    try {
      const data = await listarSolicitudes();
      solicitudesCache = data;
      solicitudesTs = Date.now();
      const firma = firmaSolicitudes(data);
      if (firma !== solicitudesFirma) {
        solicitudesFirma = firma;
        renderSolicitudes(els.solicitudesRecibidas, data.recibidas, true);
        renderSolicitudes(els.solicitudesEnviadas, data.enviadas, false);
      }
      pintarBadgeSolicitudes((data.recibidas || []).length);
    } catch (e) {
      console.error('Error cargando solicitudes:', e);
      if (!solicitudesFirma) {
        els.solicitudesRecibidas.innerHTML = '<p class="amigos-vacio">Error al cargar.</p>';
        els.solicitudesEnviadas.innerHTML = '<p class="amigos-vacio">Error al cargar.</p>';
      }
    }
  })().finally(() => { solicitudEnCurso = null; });
  return solicitudEnCurso;
}

async function actualizarBadgeSolicitudes() {
  try {
    await cargarSolicitudes();
  } catch {}
}

function renderSolicitudes(contenedor, lista, sonRecibidas) {
  if (lista.length === 0) {
    contenedor.innerHTML = `<p class="amigos-vacio">${sonRecibidas ? 'No hay solicitudes.' : 'No enviaste solicitudes.'}</p>`;
    return;
  }
  contenedor.innerHTML = '';
  lista.forEach(s => {
    const item = document.createElement('div');
    item.className = 'solicitud-item';
    item.innerHTML = `
      ${avatarHtml(s.otroFoto)}
      <div class="solicitud-info">
        <strong>${escaparHtml(s.otroNombre)}</strong>
        <small>${s.creado?.toDate ? s.creado.toDate().toLocaleDateString('es') : ''}</small>
      </div>`;

    if (sonRecibidas) {
      const acciones = document.createElement('div');
      acciones.className = 'solicitud-acciones';
      const btnAceptar = document.createElement('button');
      btnAceptar.type = 'button';
      btnAceptar.className = 'btn-solicitud aceptar';
      btnAceptar.textContent = 'Aceptar';
      btnAceptar.addEventListener('click', async () => {
        btnAceptar.disabled = btnRechazar.disabled = true;
        try {
          await responderSolicitud(s.id, true);
          mostrarPildora('Solicitud aceptada', 'success');
          cargarSolicitudes(true);
          cargarAmigos();
        } catch (e) {
          console.error(e);
          mostrarPildora('No se pudo aceptar', 'error');
          btnAceptar.disabled = btnRechazar.disabled = false;
        }
      });
      const btnRechazar = document.createElement('button');
      btnRechazar.type = 'button';
      btnRechazar.className = 'btn-solicitud rechazar';
      btnRechazar.textContent = 'Rechazar';
      btnRechazar.addEventListener('click', async () => {
        btnAceptar.disabled = btnRechazar.disabled = true;
        try {
          await responderSolicitud(s.id, false);
          cargarSolicitudes(true);
        } catch (e) {
          console.error(e);
          mostrarPildora('No se pudo rechazar', 'error');
          btnAceptar.disabled = btnRechazar.disabled = false;
        }
      });
      acciones.append(btnAceptar, btnRechazar);
      item.appendChild(acciones);
    } else {
      const btnCancelar = document.createElement('button');
      btnCancelar.type = 'button';
      btnCancelar.className = 'btn-solicitud rechazar';
      btnCancelar.textContent = 'Cancelar';
      btnCancelar.addEventListener('click', async () => {
        btnCancelar.disabled = true;
        try {
          await cancelarSolicitud(s.id);
          cargarSolicitudes(true);
        } catch (e) {
          console.error(e);
          mostrarPildora('No se pudo cancelar', 'error');
          btnCancelar.disabled = false;
        }
      });
      item.appendChild(btnCancelar);
    }
    contenedor.appendChild(item);
  });
}

// ---------- Chat ----------

// Caché temporal de conversaciones: las últimas abiertas quedan
// suscritas (LRU) para que volver a un chat sea instantáneo sin
// re-descargar la ventana de mensajes ni repetir la consulta.
const MAX_CHATS_VIVOS = 3;
const chatsVivos = new Map();
let chatEntradaActiva = null;

// Persistencia ligera por conversación: la ventana de mensajes ya
// descargada se guarda en localStorage para pintar al instante tras
// recargar o cuando el chat sale del LRU, mientras la suscripción trae
// los datos frescos.
function leerCacheMensajes(convId) {
  try {
    const data = JSON.parse(localStorage.getItem(`azMsgs:${convId}`) || 'null');
    // Compatibilidad con la caché anterior, que era directamente el array.
    if (Array.isArray(data)) return { mensajes: data.slice(-50) };
    if (!data || !Array.isArray(data.mensajes)) return null;
    return { mensajes: data.mensajes.slice(-50) };
  } catch {
    return null;
  }
}

function guardarCacheMensajes(convId, msgs) {
  try {
    localStorage.setItem(`azMsgs:${convId}`, JSON.stringify({
      version: 2,
      actualizadoEn: Date.now(),
      mensajes: msgs.slice(-50)
    }));
  } catch {}
}

// Ids de mensajes propios ya leídos por el otro, persistidos por chat:
// sin esto, tras recargar todos los checks vuelven a "sin leer" porque
// el servidor solo guarda un contador por conversación.
function leerCacheLeidos(convId) {
  try {
    const data = JSON.parse(localStorage.getItem(`azLeidos:${convId}`) || 'null');
    return new Set(Array.isArray(data) ? data : []);
  } catch {
    return new Set();
  }
}

function guardarCacheLeidos(convId, set) {
  try {
    localStorage.setItem(`azLeidos:${convId}`, JSON.stringify([...set].slice(-300)));
  } catch {}
}

// Borrador del input por amigo (azBorrador:<uid>): sobrevive a recargas
// y a cambiar de chat, que es donde se perdía el texto a medio escribir.
// Se indexa por uid del amigo porque está disponible al instante en
// abrirChat, antes de que exista el convId.
function leerBorradorChat(amigoUid) {
  try {
    return localStorage.getItem(`azBorrador:${amigoUid}`) || '';
  } catch {
    return '';
  }
}

function guardarBorradorChat(amigoUid, texto) {
  try {
    if (texto) localStorage.setItem(`azBorrador:${amigoUid}`, texto);
    else localStorage.removeItem(`azBorrador:${amigoUid}`);
  } catch {}
}

function ultimoIdMensaje(mensajes) {
  return mensajes
    .map(mensaje => mensaje?.id)
    .filter(id => typeof id === 'string' && id)
    .sort()
    .at(-1) || null;
}

// Fusiona grupos de mensajes deduplicando por id y ordenando por fecha.
// `anteriores` (cargados con scroll infinito) y la ventana viva pueden
// solaparse en los bordes; el Map se queda con la última copia.
function fusionarMensajes(...grupos) {
  const mapa = new Map();
  for (const grupo of grupos) {
    for (const m of grupo || []) {
      if (m?.id) mapa.set(m.id, m);
    }
  }
  return [...mapa.values()].sort((a, b) => (a.creado || 0) - (b.creado || 0));
}

function mensajeMasAntiguo(mensajes) {
  return (mensajes || []).reduce((min, m) =>
    (!min || (m.creado || 0) < (min.creado || 0) ? m : min), null);
}

// ---------- Botón "bajar" + contador de nuevos ----------
// Los push IDs ordenan cronológicamente, así que un id mayor que la
// marca de agua es un mensaje que llegó después. El contador solo sube
// si el chat está abierto, no es propio y el usuario NO está al fondo.

function scrollCercaFondo() {
  const el = els.mensajes;
  if (!el) return true;
  return el.scrollHeight - el.scrollTop - el.clientHeight < 160;
}

function actualizarVisibilidadBtnBajar() {
  els.btnBajarMensajes?.classList.toggle('hidden', scrollCercaFondo());
}

function actualizarBadgeNuevos() {
  const n = chatEntradaActiva?.nuevosSinVer || 0;
  if (els.badgeNuevosMensajes) {
    els.badgeNuevosMensajes.textContent = n > 99 ? '99+' : String(n);
    els.badgeNuevosMensajes.classList.toggle('hidden', n <= 0);
  }
}

function procesarMensajesNuevos(entrada, msgs, convId) {
  const mioUid = usuarioActual()?.uid;
  // Primera emisión de la suscripción: solo fija la marca de agua, sin
  // contar el historial inicial como "nuevo".
  if (entrada.maxIdVisto === undefined) {
    entrada.maxIdVisto = ultimoIdMensaje(msgs) || null;
    return;
  }
  const maxPrevio = entrada.maxIdVisto || '';
  let maxNuevo = maxPrevio;
  let nuevos = 0;
  for (const m of msgs) {
    if (!m?.id || m.id <= maxPrevio) continue;
    if (m.id > maxNuevo) maxNuevo = m.id;
    if (mioUid && m.de && m.de !== mioUid) nuevos++;
  }
  if (maxNuevo !== maxPrevio) entrada.maxIdVisto = maxNuevo;
  if (!nuevos) return;
  if (amigoActivo?.convId === convId && !scrollCercaFondo()) {
    entrada.nuevosSinVer = (entrada.nuevosSinVer || 0) + nuevos;
    actualizarBadgeNuevos();
  }
}

function registrarChatVivo(convId, amigoUid) {
  const existente = chatsVivos.get(convId);
  if (existente) {
    chatsVivos.delete(convId);
    chatsVivos.set(convId, existente);
    return existente;
  }
  const cache = leerCacheMensajes(convId);
  const mensajesCache = cache?.mensajes?.length ? cache.mensajes : null;
  const entrada = {
    amigoUid,
    mensajes: mensajesCache,
    anteriores: [],
    cargandoAnteriores: false,
    sinMasAnteriores: false,
    ultimoIntentoAnteriores: 0,
    leido: false,
    vistos: null,
    leidos: null
  };
  let timerGuardar = null;
  entrada.unsubMensajes = suscribirMensajes(convId, msgs => {
    // Si la ventana viva queda vacía la conversación fue vaciada: los
    // `anteriores` en memoria apuntarían a mensajes borrados.
    if (msgs.length === 0) entrada.anteriores = [];
    const fusionados = fusionarMensajes(entrada.anteriores, msgs);
    entrada.mensajes = fusionados;
    if (timerGuardar) clearTimeout(timerGuardar);
    timerGuardar = setTimeout(() => guardarCacheMensajes(convId, msgs), 400);
    procesarMensajesNuevos(entrada, msgs, convId);
    if (amigoActivo?.convId === convId) renderMensajes(fusionados);
  }, {
    // La caché siempre se usa como semilla y cursor: el servidor devuelve
    // solo lo nuevo desde el último id conocido, sin importar su antigüedad.
    mensajesIniciales: mensajesCache || [],
    cursorId: mensajesCache ? ultimoIdMensaje(mensajesCache) : null
  });
  entrada.unsubLeido = suscribirLeidoPorOtro(amigoUid, leido => {
    entrada.leido = leido;
    if (leido) {
      // Confirmación del servidor: todos los mensajes propios actuales
      // quedan leídos para siempre (aunque luego se envíen más).
      const setLeidos = chatEntradaActiva === entrada
        ? idsMensajesLeidos
        : (entrada.leidos ||= new Set());
      const mio = usuarioActual()?.uid;
      for (const m of entrada.mensajes || []) {
        if (m.de === mio && m.id) setLeidos.add(m.id);
      }
      guardarCacheLeidos(convId, setLeidos);
    }
    if (amigoActivo?.convId === convId) {
      chatLeidoPorOtro = leido;
      // El estado es por mensaje: solo se reescribe el texto de cada
      // meta según su propio id, no un toggle global.
      els.mensajes.querySelectorAll('.mensaje-meta').forEach(meta => {
        const burbuja = meta.previousElementSibling;
        const id = burbuja?.dataset?.id;
        const visto = meta.querySelector('.visto-checks');
        if (!visto) return;
        const leidoMsg = leido || (id && idsMensajesLeidos.has(id));
        visto.classList.toggle('visto-leido', leidoMsg);
      });
    }
  });
  chatsVivos.set(convId, entrada);
  while (chatsVivos.size > MAX_CHATS_VIVOS) {
    const [idViejo, viejo] = chatsVivos.entries().next().value;
    viejo.unsubMensajes();
    viejo.unsubLeido();
    chatsVivos.delete(idViejo);
  }
  return entrada;
}

function cerrarTodosChatsVivos() {
  for (const e of chatsVivos.values()) {
    e.unsubMensajes();
    e.unsubLeido();
  }
  chatsVivos.clear();
}

// Clave en history.state que marca la entrada de historial que abrió un
// chat, con la URL previa (`desde`) para saber si "atrás" vuelve a la
// lista de amigos o a otra sección.
const CLAVE_ESTADO_CHAT = 'azChatAmigo';

// La sección de amigos se marca con el flag ?amigos; un chat abierto usa
// ?amigos=AZ-XXXXXX (o el formato antiguo ?amigo=<uid> si aún no se
// conoce el código). Nunca hay que dejar el chat sin identificador en
// la URL o una recarga perdería la conversación.
function urlSeccionAmigos(amigo = null) {
  const params = new URLSearchParams(location.search);
  params.delete('amigo');
  params.delete('amigos');
  const codigo = codigoAmigoDeValor(amigo?.codigo);
  if (codigo) {
    params.set('amigos', codigo);
  } else {
    params.set('amigos', '');
    if (amigo?.uid) params.set('amigo', amigo.uid);
  }
  const extras = [];
  for (const [k, v] of params) {
    extras.push(v === '' ? k : `${k}=${encodeURIComponent(v)}`);
  }
  return `?${extras.join('&')}`;
}

// Mismo breakpoint que el CSS: por debajo de 730px el chat ocupa toda la
// pantalla y necesita entrada propia en el historial; en PC lista y chat
// se ven a la vez, así que abrir/cerrar chat no debe crear entradas.
function esMovilChat() {
  return window.matchMedia('(max-width: 730px)').matches;
}

function codigoAmigoActivo() {
  const params = new URLSearchParams(location.search);
  return codigoAmigoDeValor(params.get('amigos'));
}

function codigoAmigoDeValor(valor) {
  const codigo = (valor || '').trim().toUpperCase();
  return /^AZ-[A-Z0-9]{6}$/.test(codigo) ? codigo : '';
}

function urlTieneAmigo(query) {
  const params = new URLSearchParams(query || '');
  return Boolean(params.get('amigo') || codigoAmigoDeValor(params.get('amigos')));
}

async function abrirChat(amigo) {
  cerrarMenuChat();
  // El input es compartido entre chats: guardar el borrador del chat
  // saliente y restaurar el del entrante, cada uno en su clave.
  if (amigoActivo && amigoActivo.uid !== amigo.uid && els.inputMensaje) {
    guardarBorradorChat(amigoActivo.uid, els.inputMensaje.value);
  }
  if (els.inputMensaje) {
    els.inputMensaje.value = leerBorradorChat(amigo.uid);
  }
  if (chatEntradaActiva) {
    chatEntradaActiva.vistos = idsMensajesVistos;
    chatEntradaActiva.leidos = idsMensajesLeidos;
    chatEntradaActiva = null;
  }
  amigoActivo = amigo;
  guardarDestinoChat(amigo);

  // La URL refleja el chat abierto con el código AZ-XXXXXX. En móvil el
  // chat es una vista aparte: venir de la lista crea una entrada nueva
  // para que "atrás" vuelva; cambiar de chat o deep link reemplaza.
  // En PC lista y chat conviven, así que solo se sincroniza la URL sin
  // ensuciar el historial.
  const paramsUrl = new URLSearchParams(location.search);
  // La URL usa el código AZ-XXXXXX que ya trae la lista; si por algún
  // motivo falta, cae al formato antiguo ?amigo=<uid> (sigue funcionando).
  const codigoEfectivo = codigoAmigoDeValor(amigo.codigo);
  const amigoUrl = codigoEfectivo ? { ...amigo, codigo: codigoEfectivo } : amigo;
  const destinoChat = urlSeccionAmigos(amigoUrl);
  const stateChat = { ...(history.state || {}), [CLAVE_ESTADO_CHAT]: amigo.uid };
  const yaEsEsteChat = paramsUrl.get('amigo') === amigo.uid
    || (codigoEfectivo && paramsUrl.get('amigos')?.toUpperCase() === codigoEfectivo.toUpperCase());
  if (!esMovilChat()) {
    if (location.search !== destinoChat || history.state?.[CLAVE_ESTADO_CHAT] !== amigo.uid) {
      history.replaceState(stateChat, '', destinoChat);
    }
  } else if (yaEsEsteChat) {
    if (history.state?.[CLAVE_ESTADO_CHAT] !== amigo.uid) {
      history.replaceState(stateChat, '', destinoChat);
    }
  } else if (paramsUrl.has('amigo') || codigoAmigoActivo()) {
    history.replaceState(stateChat, '', destinoChat);
  } else {
    stateChat.desde = location.search || '?amigos';
    history.pushState(stateChat, '', destinoChat);
  }
  els.layoutAmigos?.classList.add('chat-abierto');
  ajustarAlturaTeclado();
  renderAmigos();

  els.chatVacio.classList.add('hidden');
  els.chatActivo.classList.remove('hidden');
  els.chatAmigoFoto.src = amigo.foto || 'icons/user.svg';
  els.chatAmigoFoto.onerror = () => { els.chatAmigoFoto.src = 'icons/user.svg'; };
  els.chatAmigoNombre.textContent = amigo.nombre;
  actualizarEstadoChatHeader();

  // Foco inmediato en el input para escribir sin tocarlo, solo en
  // dispositivos con puntero preciso (teclado físico). En táctiles
  // enfocar abriría el teclado en pantalla sin que el usuario lo pida.
  if (window.matchMedia('(pointer: fine)').matches) {
    requestAnimationFrame(() => {
      els.inputMensaje?.focus({ preventScroll: true });
    });
  }

  chatInicializado = false;
  chatLeidoPorOtro = false;
  cerrarPickerAnime();

  try {
    const convId = await abrirConversacion(amigo.uid);
    amigoActivo.convId = convId;
    const entrada = registrarChatVivo(convId, amigo.uid);
    chatEntradaActiva = entrada;
    entrada.nuevosSinVer = 0;
    actualizarBadgeNuevos();
    establecerChatAbierto(convId);
    idsMensajesVistos = entrada.vistos || new Set();
    // Une lo confirmado en esta sesión con lo persistido de recargas
    // anteriores: así una ráfaga vieja leída no vuelve a "Enviado".
    idsMensajesLeidos = new Set([...(entrada.leidos || []), ...leerCacheLeidos(convId)]);
    chatLeidoPorOtro = entrada.leido || false;

    // Con caché se pinta al instante; la suscripción ya viva emite los
    // mensajes frescos encima (y marca como nuevos los que llegaron
    // mientras el chat estaba en segundo plano).
    if (entrada.mensajes) {
      renderMensajes(entrada.mensajes);
    } else {
      els.mensajes.innerHTML = htmlSkeletonMensajes();
      els.mensajes.scrollTop = els.mensajes.scrollHeight;
    }
  } catch (e) {
    console.error('Error abriendo conversación:', e);
    els.mensajes.innerHTML = '<p class="span-carga amigos-vacio">No se pudo abrir el chat.</p>';
  }
}

function cerrarChat(saliendo = false) {
  cerrarMenuChat();
  establecerChatAbierto(null);
  els.layoutAmigos?.classList.remove('chat-abierto');
  // La marca de carga directa (html.anime-directo) solo debe ocultar la
  // barra sin animar en el primer paint del deep link. Al volver a la
  // lista ya es una navegación normal: se retira para que las próximas
  // entradas/salidas del chat animen #indexpagination. Quitarla con el
  // chat abierto reiniciaría desaparecer2 con su keyframe visible.
  // Al salir de la sección (saliendo) se conserva: index.js la retira
  // solo al entrar a una sección normal, y anime/ver la necesitan para
  // no reanimar la barra que ya estaba oculta.
  if (!saliendo) document.documentElement.classList.remove('anime-directo');
  ajustarAlturaTeclado();
  // La suscripción queda viva en chatsVivos (LRU): volver al chat es
  // instantáneo y los mensajes nuevos actualizan el caché igual.
  if (chatEntradaActiva) {
    chatEntradaActiva.vistos = idsMensajesVistos;
    chatEntradaActiva.leidos = idsMensajesLeidos;
    chatEntradaActiva = null;
  }
  const uidCerrado = amigoActivo?.uid;
  amigoActivo = null;
  els.chatVacio.classList.remove('hidden');
  els.chatActivo.classList.add('hidden');

  // Si la URL todavía apunta a este chat (cierre por botón, no por
  // popstate), volver a ?amigos. En móvil, si la entrada la creamos
  // nosotros y veníamos de la lista, un history.back() deja el historial
  // limpio; en PC no se navega (lista y chat siempre están visibles) y
  // en deep links se reemplaza la entrada actual.
  if (uidCerrado) {
    const paramsUrl = new URLSearchParams(location.search);
    if (paramsUrl.get('amigo') === uidCerrado || codigoAmigoActivo()) {
      const state = history.state || {};
      const desdeSinAmigo = state.desde && !urlTieneAmigo(state.desde);
      if (esMovilChat() && state[CLAVE_ESTADO_CHAT] === uidCerrado && desdeSinAmigo) {
        history.back();
      } else {
        history.replaceState(null, '', urlSeccionAmigos(null));
      }
    }
  }

  actualizarEstadoChatHeader();
  renderAmigos();
}

// ---------- Menú ⋮ del chat ----------

function cerrarMenuChat() {
  els.chatMenu?.classList.add('hidden');
}

els.btnChatMenu?.addEventListener('click', (e) => {
  e.stopPropagation();
  els.chatMenu?.classList.toggle('hidden');
});

document.addEventListener('click', (e) => {
  if (!els.chatMenu || els.chatMenu.classList.contains('hidden')) return;
  if (!els.chatMenu.contains(e.target) && e.target !== els.btnChatMenu && !els.btnChatMenu?.contains(e.target)) {
    cerrarMenuChat();
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') cerrarMenuChat();
});

els.btnVolverAmigos?.addEventListener('click', cerrarChat);

// ---------- Modal de confirmación genérico ----------

let accionPendiente = null;

function abrirModalConfirmacion({ titulo, texto, textoConfirmar = 'Confirmar', onConfirm }) {
  els.modalConfirmarTitulo.textContent = titulo;
  els.modalConfirmarTexto.textContent = texto;
  els.btnModalConfirmar.textContent = textoConfirmar;
  accionPendiente = onConfirm;
  els.modalConfirmar.classList.remove('hidden');
}

function cerrarModalConfirmacion() {
  els.modalConfirmar?.classList.add('hidden');
  accionPendiente = null;
}

els.btnModalCancelar?.addEventListener('click', cerrarModalConfirmacion);
els.modalConfirmar?.querySelector('.modal-confirmar-fondo')?.addEventListener('click', cerrarModalConfirmacion);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !els.modalConfirmar?.classList.contains('hidden')) cerrarModalConfirmacion();
});

els.btnModalConfirmar?.addEventListener('click', async () => {
  const accion = accionPendiente;
  if (!accion) return;
  els.btnModalConfirmar.disabled = true;
  try {
    await accion();
    cerrarModalConfirmacion();
  } catch (e) {
    console.error('Error confirmando acción:', e);
    mostrarPildora('No se pudo completar la acción', 'error');
  } finally {
    els.btnModalConfirmar.disabled = false;
  }
});

els.btnVaciarChat?.addEventListener('click', () => {
  cerrarMenuChat();
  const amigo = amigoActivo;
  const convId = amigo?.convId;
  if (!convId) return;
  abrirModalConfirmacion({
    titulo: '¿Vaciar chat?',
    texto: `Se eliminarán todos los mensajes del chat con ${amigo.nombre}. Esta acción no se puede deshacer.`,
    textoConfirmar: 'Vaciar',
    onConfirm: async () => {
      await vaciarConversacion(convId);
      try {
        localStorage.removeItem(`azMsgs:${convId}`);
        localStorage.removeItem(`azLeidos:${convId}`);
      } catch {}
      if (amigoActivo?.convId === convId) {
        els.mensajes.innerHTML = '<p class="span-carga amigos-vacio">Chat vaciado.</p>';
      }
    }
  });
});

els.btnEliminarAmigo?.addEventListener('click', () => {
  cerrarMenuChat();
  const amigo = amigoActivo;
  if (!amigo) return;
  abrirModalConfirmacion({
    titulo: '¿Eliminar amigo?',
    texto: `Se eliminará a ${amigo.nombre} de tus amigos. El chat se conserva, pero ya no podrán escribirse mensajes nuevos.`,
    textoConfirmar: 'Eliminar',
    onConfirm: async () => {
      await eliminarAmigo(amigo.uid);
      cerrarChat();
      await cargarAmigos();
      mostrarPildora(`${amigo.nombre} eliminado de tus amigos`);
    }
  });
});

function formatoHora(ts) {
  const d = ts ? new Date(Number(ts)) : null;
  if (!d || Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function etiquetaDia(ts) {
  const d = ts ? new Date(Number(ts)) : null;
  if (!d || Number.isNaN(d.getTime())) return null;
  const hoy = new Date();
  const ayer = new Date();
  ayer.setDate(hoy.getDate() - 1);
  const mismoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (mismoDia(d, hoy)) return { clave: d.toDateString(), texto: 'Hoy' };
  if (mismoDia(d, ayer)) return { clave: d.toDateString(), texto: 'Ayer' };
  return {
    clave: d.toDateString(),
    texto: d.toLocaleDateString([], {
      day: 'numeric',
      month: 'short',
      ...(d.getFullYear() !== hoy.getFullYear() ? { year: 'numeric' } : {})
    })
  };
}

let scrollBloqueadoMensajes = false;
// true cuando el usuario acaba de enviar un mensaje: el próximo render
// baja al fondo aunque estuviera leyendo arriba (como WhatsApp).
let forzarScrollFondo = false;

// Un mensaje muestra hora/estado solo si cierra su ráfaga: el siguiente
// no es del mismo emisor o cayó en otro minuto (así una hilera larga
// muestra la hora de cada tramo, no solo la del final).
function mostrarMetaMensaje(mensajes, i) {
  const m = mensajes[i];
  const sig = mensajes[i + 1];
  if (sig && sig.de === m.de) {
    const t1 = Number(m.creado);
    const t2 = Number(sig.creado);
    if (Number.isFinite(t1) && Number.isFinite(t2)
        && Math.floor(t1 / 60000) === Math.floor(t2 / 60000)) {
      return false;
    }
  }
  return true;
}

const SVG_VISTO_LEIDO = '<svg viewBox="0 0 18 12" width="17" height="12" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1 6.5L4.5 10L11 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 6.5L10.5 10L17 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Hora + estado de lectura debajo de la burbuja, sin fondo.
// Devuelve null si no hay nada que mostrar.
function crearMetaMensaje(m, mioUid) {
  const hora = formatoHora(m.creado);
  const esMio = m.de === mioUid;
  if (!hora && !esMio) return null;
  const meta = document.createElement('div');
  meta.className = `mensaje-meta ${esMio ? 'mio' : 'suyo'}`;
  meta.innerHTML = hora ? `<span class="mensaje-hora">${escaparHtml(hora)}</span>` : '';
  if (esMio) {
    // Leído por mensaje: el flag global marca todo lo renderizado mientras
    // estuvo activo (y lo registra); los ids confirmados persisten aunque
    // luego se envíen mensajes nuevos.
    if (chatLeidoPorOtro && m.id) idsMensajesLeidos.add(m.id);
    const leido = chatLeidoPorOtro || (m.id ? idsMensajesLeidos.has(m.id) : false);
    const visto = document.createElement('span');
    visto.className = `visto-checks${leido ? ' visto-leido' : ''}`;
    visto.innerHTML = SVG_VISTO_LEIDO;
    meta.appendChild(visto);
  }
  return meta;
}

function crearBurbujaMensaje(m, mioUid) {
  const burbuja = document.createElement('div');
  const esMio = m.de === mioUid;
  burbuja.className = `mensaje ${esMio ? 'mio' : 'suyo'}`;
  if (m.id) burbuja.dataset.id = m.id;
  if (chatInicializado && !idsMensajesVistos.has(m.id)) {
    burbuja.classList.add('mensaje-nuevo');
  }
  if (m.id) idsMensajesVistos.add(m.id);

  if (m.anime) {
    const card = document.createElement('a');
    card.className = 'mensaje-anime';
    card.href = `/?anime=${encodeURIComponent(m.anime.id)}`;
    const generos = m.anime.generos?.length ? m.anime.generos : generosDeAnime(m.anime.id);
    const portada = m.anime.portada || portadaCdnAnime(m.anime.id);
    const titulo = m.anime.titulo || tituloDeAnime(m.anime.id) || m.anime.id;
    const metaLocal = metaAnimeLocal(m.anime.id);
    const score = m.anime.score ?? metaLocal?.score;
    const anio = m.anime.anio || metaLocal?.anio || '';
    const metaHtml = (score || anio) ? `
        <div class="mensaje-anime-meta">
          ${score ? `<span class="mensaje-anime-score">★ ${escaparHtml(String(score))}</span>` : ''}
          ${anio ? `<span class="mensaje-anime-anio">${escaparHtml(anio)}</span>` : ''}
        </div>` : '';
    card.innerHTML = `
      ${portada ? `<img src="${escaparHtml(portada)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
      <div class="mensaje-anime-cuerpo">
        <span class="mensaje-anime-titulo">${escaparHtml(titulo)}</span>
        ${metaHtml}
        ${generos.length ? `<span class="mensaje-generos">${generos.map(g => `<i>${escaparHtml(g)}</i>`).join('')}</span>` : ''}
      </div>`;
    burbuja.appendChild(card);
    if (m.anime.capitulo != null) {
      const verCap = document.createElement('a');
      verCap.className = 'mensaje-ver-cap';
      verCap.href = `/ver?id=${encodeURIComponent(m.anime.id)}&episode=${encodeURIComponent(m.anime.capitulo)}`;
      verCap.textContent = `Ver Ep ${m.anime.capitulo}`;
      burbuja.appendChild(verCap);
    }
  }
  if (m.texto) {
    const p = document.createElement('p');
    p.textContent = m.texto;
    burbuja.appendChild(p);
  }
  return burbuja;
}

function renderMensajes(mensajes) {
  const mioUid = usuarioActual()?.uid;
  const contenedor = els.mensajes;
  const scrollPrevio = contenedor.scrollTop;
  const forzarFondo = forzarScrollFondo;
  forzarScrollFondo = false;
  const cercaFondo = forzarFondo || scrollCercaFondo();
  // Al vaciar el contenedor el scroll salta al tope y dispara eventos de
  // scroll falsos que resetearían el badge y el botón de bajar.
  scrollBloqueadoMensajes = true;
  const liberarScroll = () => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => { scrollBloqueadoMensajes = false; });
    });
  };
  // Solo se marcan leídos cuando hay contador pendiente o mensajes
  // entrantes que aún no se habían visto; evita escribir noLeidos:0
  // en cada render (cada escritura re-dispara la bandeja completa).
  const hayNuevosEntrantes = mioUid
    ? mensajes.some(m => m.de !== mioUid && m.id && !idsMensajesVistos.has(m.id))
    : false;

  // Ancla de scroll: el primer mensaje visible y su offset respecto al
  // tope. Tras re-renderizar se restaura por id, así prepend (scroll
  // infinito), append (mensajes nuevos) y drop (ventana de 50) no mueven
  // lo que el usuario está viendo.
  const bordeSuperior = contenedor.getBoundingClientRect().top;
  let ancla = null;
  for (const el of contenedor.querySelectorAll('.mensaje')) {
    if (el.getBoundingClientRect().bottom > bordeSuperior) {
      ancla = el;
      break;
    }
  }
  const anclaId = ancla?.dataset.id || null;
  const anclaOffset = ancla ? ancla.getBoundingClientRect().top - bordeSuperior : 0;

  contenedor.innerHTML = '';
  let diaPrevio = null;
  for (let i = 0; i < mensajes.length; i++) {
    const m = mensajes[i];
    const dia = etiquetaDia(m.creado);
    if (dia && dia.clave !== diaPrevio) {
      diaPrevio = dia.clave;
      const sep = document.createElement('div');
      sep.className = 'chat-fecha-sep';
      sep.innerHTML = `<span class="chat-fecha">${escaparHtml(dia.texto)}</span>`;
      contenedor.appendChild(sep);
    }
    contenedor.appendChild(crearBurbujaMensaje(m, mioUid));
    if (mostrarMetaMensaje(mensajes, i)) {
      const meta = crearMetaMensaje(m, mioUid);
      if (meta) contenedor.appendChild(meta);
    }
  }

  requestAnimationFrame(() => {
    if (cercaFondo) {
      contenedor.scrollTop = contenedor.scrollHeight;
    } else if (anclaId) {
      const el = contenedor.querySelector(`.mensaje[data-id="${CSS.escape(anclaId)}"]`);
      contenedor.scrollTop = el
        ? contenedor.scrollTop + el.getBoundingClientRect().top - bordeSuperior - anclaOffset
        : scrollPrevio;
    } else {
      contenedor.scrollTop = scrollPrevio;
    }
    actualizarVisibilidadBtnBajar();
    liberarScroll();
  });
  chatInicializado = true;

  if (amigoActivo?.convId && mioUid && seccionAmigosVisible()) {
    const noLeidos = noLeidosMapa.get(amigoActivo.convId) || 0;
    if (noLeidos > 0 || hayNuevosEntrantes) {
      marcarMensajesLeidos(amigoActivo.convId, mensajes, mioUid, noLeidos > 0)
        .catch(e => console.error('Error marcando leídos:', e));
    }
  }
}

// ---------- Scroll infinito hacia arriba ----------
// Al llegar al tope de #mensajes se cargan los 50 mensajes anteriores a
// la ventana viva y se anteponen compensando el scroll (estilo WhatsApp).

async function cargarMensajesAnterioresChat(entrada) {
  const convId = amigoActivo?.convId;
  if (!convId || !entrada) return;
  if (entrada.cargandoAnteriores || entrada.sinMasAnteriores) return;
  if (Date.now() - entrada.ultimoIntentoAnteriores < 800) return;
  const actuales = entrada.mensajes || [];
  const primero = mensajeMasAntiguo(actuales);
  if (!primero?.id) {
    entrada.sinMasAnteriores = true;
    return;
  }
  entrada.ultimoIntentoAnteriores = Date.now();
  entrada.cargandoAnteriores = true;
  try {
    const nuevas = await cargarMensajesAnteriores(convId, primero.id);
    if (!nuevas.length) {
      entrada.sinMasAnteriores = true;
      return;
    }
    entrada.anteriores = fusionarMensajes(entrada.anteriores, nuevas);
    const fusionados = fusionarMensajes(entrada.anteriores, actuales);
    entrada.mensajes = fusionados;
    if (amigoActivo?.convId === convId) {
      renderMensajes(fusionados);
    }
  } catch (e) {
    console.error('Error cargando mensajes anteriores:', e);
  } finally {
    entrada.cargandoAnteriores = false;
  }
}

els.mensajes?.addEventListener('scroll', () => {
  if (scrollBloqueadoMensajes) return;
  actualizarVisibilidadBtnBajar();
  // Si el usuario sube a leer, el pin del teclado deja de aplicar:
  // si no, cada resize de visualViewport lo devolvería al fondo.
  if (fijarFondoConTeclado && !scrollCercaFondo()) {
    fijarFondoConTeclado = false;
  }
  if (chatEntradaActiva && scrollCercaFondo()) {
    chatEntradaActiva.nuevosSinVer = 0;
    actualizarBadgeNuevos();
  }
  if (!chatEntradaActiva || els.mensajes.scrollTop > 100) return;
  cargarMensajesAnterioresChat(chatEntradaActiva);
});

// Igual que el botón de enviar: sin preventDefault el primer toque solo
// cierra el teclado y el navegador descarta el click.
els.btnBajarMensajes?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
});

els.btnBajarMensajes?.addEventListener('click', () => {
  const entrada = chatEntradaActiva;
  if (entrada) entrada.nuevosSinVer = 0;
  actualizarBadgeNuevos();
  els.mensajes?.scrollTo({ top: els.mensajes.scrollHeight, behavior: 'smooth' });
});

// En móvil, tocar el botón de enviar le quita el foco al input y se cierra
// el teclado. Al prevenir el pointerdown el foco se mantiene y el click
// (y por tanto el submit) sigue funcionando con Enter o con el dedo.
els.btnEnviarMensaje?.addEventListener('pointerdown', (e) => {
  e.preventDefault();
});

els.btnEnviarMensaje?.addEventListener('click', () => {
  els.formMensaje?.requestSubmit();
});

// Anti-autofill de Chrome/Android: con readonly presente en el instante
// del foco, el navegador descarta la barra de credenciales/autocompletado.
// Se quita al primer foco para no molestar al usuario.
if (els.inputMensaje) {
  els.inputMensaje.setAttribute('readonly', '');
  els.inputMensaje.addEventListener('focus', function alEnfocar() {
    this.removeAttribute('readonly');
    this.removeEventListener('focus', alEnfocar);
  });
}

els.inputMensaje?.addEventListener('input', () => {
  if (amigoActivo?.uid) guardarBorradorChat(amigoActivo.uid, els.inputMensaje.value);
});

els.inputMensaje?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    els.formMensaje?.requestSubmit();
  }
});

els.formMensaje?.addEventListener('submit', async (e) => {
  e.preventDefault();
  if ('Notification' in window && Notification.permission === 'default') {
    activarNotificacionesPush().catch(() => {});
  }
  const texto = els.inputMensaje.value.trim();
  if (!texto || !amigoActivo?.convId) return;
  els.inputMensaje.value = '';
  guardarBorradorChat(amigoActivo.uid, '');
  els.inputMensaje.focus({ preventScroll: true });
  chatLeidoPorOtro = false;
  forzarScrollFondo = true;
  try {
    await enviarMensaje(amigoActivo.convId, { texto });
  } catch (err) {
    forzarScrollFondo = false;
    console.error('Error enviando mensaje:', err);
    mostrarPildora('No se pudo enviar el mensaje', 'error');
  }
});

// ---------- Teclado virtual en móvil ----------
// iOS Safari no redimensiona dvh al abrir el teclado; visualViewport sí
// refleja el área visible. Solo fijamos altura cuando el teclado tapa
// contenido de verdad (diferencia grande), si no mandaría el CSS/dvh.
const vvTeclado = window.visualViewport;
let tecladoEstabaAplicado = false;
let fijarFondoConTeclado = false;

function ajustarAlturaTeclado() {
  const layout = els.layoutAmigos;
  if (!layout || !vvTeclado) return;
  // Exigir un campo de texto enfocado: sin él la diferencia de altura
  // puede venir de la barra del navegador y no del teclado, y fijar
  // vv.height dejaría el layout tapado por la barra de gestos.
  const activo = document.activeElement;
  const hayInputEnfocado = activo === els.inputMensaje
    || activo === els.inputBuscarAnime
    || activo?.tagName === 'INPUT'
    || activo?.tagName === 'TEXTAREA';
  const tecladoVisible = hayInputEnfocado
    && window.innerHeight - vvTeclado.height > 120;
  const aplicar = tecladoVisible
    && window.matchMedia('(max-width: 600px)').matches
    && layout.classList.contains('chat-abierto');

  // Al abrirse el teclado el área de mensajes se encoge y el scrollTop
  // queda "más arriba" respecto al final. Si el usuario ya estaba al
  // fondo, lo mantenemos fijado durante todo el resize del teclado.
  const msgs = els.mensajes;
  if (aplicar && !tecladoEstabaAplicado && msgs) {
    fijarFondoConTeclado = scrollCercaFondo();
  }
  if (!aplicar) fijarFondoConTeclado = false;
  tecladoEstabaAplicado = aplicar;

  layout.style.height = aplicar ? `${vvTeclado.height}px` : '';
  if (aplicar && fijarFondoConTeclado && msgs) {
    requestAnimationFrame(() => {
      msgs.scrollTop = msgs.scrollHeight;
    });
  }
}

vvTeclado?.addEventListener('resize', ajustarAlturaTeclado);
vvTeclado?.addEventListener('scroll', ajustarAlturaTeclado);
// El foco puede cambiar antes de que visualViewport emita resize.
els.inputMensaje?.addEventListener('focus', ajustarAlturaTeclado);
els.inputMensaje?.addEventListener('blur', ajustarAlturaTeclado);
els.inputBuscarAnime?.addEventListener('focus', ajustarAlturaTeclado);
els.inputBuscarAnime?.addEventListener('blur', ajustarAlturaTeclado);

// ---------- Picker de anime en el chat ----------

function alternarPickerAnime() {
  const abriendo = els.pickerAnime.classList.contains('hidden');
  if (abriendo) {
    // La entrada la da la animación hoja-subir de .picker-anime, que se
    // reproduce sola al quitar .hidden; no hace falta forzar un frame.
    els.pickerAnime.classList.remove('hidden', 'hoja-salir');
    // Fondo tenue anclado al área del chat (el picker es absolute
    // dentro de .chat-activo, no un panel fijo del viewport).
    mostrarFondoHoja(cerrarPickerAnime, els.pickerAnime.closest('.chat-activo'));
    if (window.matchMedia('(min-width: 601px)').matches) {
      els.inputBuscarAnime?.focus({ preventScroll: true });
    }
    renderPickerRecientes('');
  } else {
    cerrarPickerAnime();
  }
}

// El botón + está abajo: al cerrarse el teclado el layout crece y el
// botón se mueve, así que el click se cancela (se dispara sobre el
// ancestro común de down/up, no sobre el botón; el ⋮ de arriba no se
// mueve y por eso sí funciona). pointerup/touchend sí llegan al botón
// por captura implícita aunque se haya movido, así que el toggle va ahí
// — se abre al soltar, igual que un click normal. El timestamp evita el
// doble toggle con el click que pueda llegar después; Enter/Espacio
// usan solo click.
let pickerToqueReciente = 0;
function alternarPickerDedup() {
  const ahora = Date.now();
  if (ahora - pickerToqueReciente < 500) return;
  pickerToqueReciente = ahora;
  alternarPickerAnime();
}
els.btnPickerAnime?.addEventListener('pointerup', (e) => {
  if (e.button !== 0) return;
  alternarPickerDedup();
});
els.btnPickerAnime?.addEventListener('touchend', alternarPickerDedup, { passive: true });
els.btnPickerAnime?.addEventListener('click', alternarPickerDedup);

// Al hacer scroll fuera del área del chat se cierra el picker. El
// contenedor .chat-activo agrupa picker + mensajes + input: cualquier
// scroll dentro de él (resultados del picker, mensajes, etc.) no debe
// tumbar ni el picker ni su fondo.
window.addEventListener('scroll', (e) => {
  const picker = els.pickerAnime;
  if (!picker || picker.classList.contains('hidden')) return;
  const zonaChat = picker.closest('.chat-activo');
  if (e.target instanceof Element && zonaChat?.contains(e.target)) return;
  cerrarPickerAnime();
}, { capture: true, passive: true });

function cerrarPickerAnime() {
  const picker = els.pickerAnime;
  // El fondo es compartido: solo se oculta si el picker estaba abierto;
  // si no, se quedarían sin overlay otros paneles .hoja.
  if (picker && !picker.classList.contains('hidden')) ocultarFondoHoja();
  // Cierre instantáneo, como el popover: sin animación de salida.
  picker?.classList.add('hidden');
  picker?.classList.remove('hoja-salir');
  if (els.inputBuscarAnime) els.inputBuscarAnime.value = '';
  if (els.resultadosAnime) els.resultadosAnime.innerHTML = '';
}

function obtenerAnimesRecientes() {
  const mapa = new Map();
  try {
    const cacheados = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key?.startsWith('anime_')) continue;
      try {
        const data = JSON.parse(localStorage.getItem(key));
        if (data && (data.titulo || data.title)) {
          cacheados.push({ id: key.slice(6), data, ts: data._cachedAt || 0 });
        }
      } catch {}
    }
    cacheados.sort((a, b) => b.ts - a.ts).slice(0, 8).forEach(({ id, data }) => {
      mapa.set(id, normalizarAnimePicker(id, data));
    });
  } catch {}

  try {
    const recientes = JSON.parse(localStorage.getItem('busquedas_recientes') || '[]');
    recientes.forEach(b => {
      const id = b.id || idDeAnime(b);
      if (id && !mapa.has(id)) {
        mapa.set(id, { id, titulo: b.title || b.titulo || '', portada: b.cover || '', caps: [], type: b.type || '' });
      }
    });
  } catch {}
  return [...mapa.values()];
}

function normalizarAnimePicker(id, data) {
  return {
    id,
    titulo: data.titulo || data.title || data.name || '',
    portada: data.portada || data.cover || data.image || '',
    caps: extraerCaps(data),
    generos: Array.isArray(data.generos) ? data.generos.slice(0, 3) : [],
    type: data.type || data.category || ''
  };
}

function portadaCdnAnime(id) {
  return id ? `https://cdn.jkdesa.com/assets/images/animes/image/${id}.jpg` : '';
}

function metaAnimeLocal(id) {
  try {
    const data = JSON.parse(localStorage.getItem(`anime_${id}`) || 'null');
    if (!data) return null;
    const anio = String(data.startDate || '').match(/(\d{4})/)?.[1] || '';
    return { score: data.score || null, anio };
  } catch {
    return null;
  }
}

function tituloDeAnime(id) {
  try {
    const data = JSON.parse(localStorage.getItem(`anime_${id}`) || 'null');
    return data?.titulo || data?.title || data?.name || '';
  } catch {
    return '';
  }
}

function generosDeAnime(id) {
  try {
    const data = JSON.parse(localStorage.getItem(`anime_${id}`) || 'null');
    return Array.isArray(data?.generos) ? data.generos.slice(0, 3) : [];
  } catch {
    return [];
  }
}

function extraerCaps(data) {
  const eps = Array.isArray(data?.episodios) ? data.episodios : [];
  return [...new Set(eps.map(e => Number(e?.number)).filter(n => Number.isFinite(n)))].sort((a, b) => a - b);
}

function capsDeAnime(id) {
  try {
    const data = JSON.parse(localStorage.getItem(`anime_${id}`) || 'null');
    return data ? extraerCaps(data) : [];
  } catch {
    return [];
  }
}

function renderPickerRecientes(filtro) {
  const texto = filtro.trim().toLowerCase();
  const lista = obtenerAnimesRecientes().filter(a => !texto || a.titulo.toLowerCase().includes(texto));
  renderTarjetasAnime(lista.slice(0, 10));
}

els.inputBuscarAnime?.addEventListener('input', () => {
  clearTimeout(timerBusquedaAnime);
  const texto = els.inputBuscarAnime.value.trim();
  if (texto.length < 2) {
    renderPickerRecientes(texto);
    return;
  }
  timerBusquedaAnime = setTimeout(() => buscarAnimeChat(texto), 350);
});

async function buscarAnimeChat(texto) {
  try {
    const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/search?q=${encodeURIComponent(texto)}`);
    if (!res.ok) throw new Error('Error de búsqueda');
    const data = await res.json();
    const resultados = data.data || data || [];
    if (els.inputBuscarAnime.value.trim() !== texto) return;
    renderTarjetasAnime(resultados.slice(0, 8).map(anime => {
      const id = idDeAnime(anime);
      return {
        id,
        titulo: anime.title || anime.name || '',
        portada: anime.cover || anime.image || '',
        caps: capsDeAnime(id),
        generos: generosDeAnime(id),
        type: anime.type || ''
      };
    }));
  } catch (e) {
    console.error('Error buscando anime:', e);
    els.resultadosAnime.innerHTML = '<p class="span-carga amigos-vacio">Error al buscar.</p>';
  }
}

function idDeAnime(anime) {
  if (anime.id) return String(anime.id);
  if (anime.url) {
    const partes = anime.url.replace(/\/$/, '').split('/');
    return partes[partes.length - 1];
  }
  return String(anime.title || anime.name || '').toLowerCase().replace(/\s+/g, '-');
}

async function enriquecerAnime(anime) {
  const meta = metaAnimeLocal(anime.id) || {};
  const out = {
    ...anime,
    generos: anime.generos?.length ? anime.generos : generosDeAnime(anime.id),
    score: anime.score ?? meta.score ?? null,
    anio: anime.anio || meta.anio || ''
  };
  const falta = !out.titulo || !out.portada || !out.generos?.length || out.score == null || !out.anio;
  if (!falta) return out;
  try {
    const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/anime?id=${encodeURIComponent(anime.id)}`);
    if (res.ok) {
      const data = await res.json();
      out.titulo = out.titulo || data.title || data.titulo || data.name || '';
      out.portada = out.portada || data.cover || data.portada || data.image || '';
      const gens = Array.isArray(data.genres) ? data.genres : (Array.isArray(data.generos) ? data.generos : []);
      if (!out.generos?.length && gens.length) out.generos = gens.slice(0, 3);
      if (out.score == null && data.score != null) out.score = data.score;
      if (!out.anio) out.anio = String(data.startDate || '').match(/(\d{4})/)?.[1] || '';
    }
  } catch {}
  return out;
}

// Mientras un anime/capítulo se está enviando (enriquecer + escribir en
// RTDB puede tardar), el resto del picker queda bloqueado para evitar
// envíos duplicados por doble click o taps repetidos.
let pickerEnviando = false;

function marcarPickerEnviando(card) {
  els.resultadosAnime?.classList.add('acp-bloqueado');
  els.resultadosAnime?.querySelectorAll('.acp-card').forEach(c => {
    c.classList.toggle('acp-deshabilitada', c !== card);
  });
  card?.classList.add('acp-enviando');
  if (els.inputBuscarAnime) els.inputBuscarAnime.disabled = true;
}

function desmarcarPickerEnviando() {
  pickerEnviando = false;
  els.resultadosAnime?.classList.remove('acp-bloqueado');
  els.resultadosAnime?.querySelectorAll('.acp-card').forEach(c => {
    c.classList.remove('acp-deshabilitada', 'acp-enviando');
  });
  if (els.inputBuscarAnime) els.inputBuscarAnime.disabled = false;
}

async function enviarAnimeChat(anime, capitulo = null, origen = null) {
  if (!amigoActivo?.convId || pickerEnviando) return;
  pickerEnviando = true;
  const card = origen?.closest?.('.acp-card') || null;
  marcarPickerEnviando(card);
  try {
    const completo = await enriquecerAnime(anime);
    const payload = { id: completo.id, titulo: completo.titulo, portada: completo.portada };
    if (completo.generos?.length) payload.generos = completo.generos;
    if (completo.score != null && completo.score !== '') payload.score = completo.score;
    if (completo.anio) payload.anio = completo.anio;
    if (capitulo != null && Number.isFinite(capitulo)) payload.capitulo = capitulo;
    chatLeidoPorOtro = false;
    forzarScrollFondo = true;
    await enviarMensaje(amigoActivo.convId, { anime: payload });
    cerrarPickerAnime();
  } finally {
    desmarcarPickerEnviando();
  }
}

function crearPanelCaps(anime) {
  const panel = document.createElement('div');
  panel.className = 'acp-caps hidden';

  if (anime.caps.length) {
    const grid = document.createElement('div');
    grid.className = 'acp-caps-grid';
    anime.caps.forEach(num => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'acp-cap-btn';
      btn.textContent = num;
      btn.addEventListener('click', async () => {
        try { await enviarAnimeChat(anime, num, btn); }
        catch (e) { console.error('Error enviando episodio:', e); mostrarPildora('No se pudo enviar', 'error'); }
      });
      grid.appendChild(btn);
    });
    panel.appendChild(grid);
  }

  const fila = document.createElement('div');
  fila.className = 'acp-cap-fila';
  fila.innerHTML = `<input type="text" inputmode="numeric" pattern="[0-9]*" placeholder="Nº de episodio" autocomplete="off">`;
  const btnIr = document.createElement('button');
  btnIr.type = 'button';
  btnIr.className = 'acp-cap-ir';
  btnIr.title = 'Enviar episodio';
  btnIr.setAttribute('aria-label', 'Enviar episodio');
  btnIr.innerHTML = '<svg viewBox="4.75 3.25 15.5 16.5" width="15" height="15" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M19.5 11.5L6.5 4C5.8 3.6 5.2 4.2 5.5 5L7.8 11.5L5.5 18C5.2 18.8 5.8 19.4 6.5 19L19.5 11.5ZM7.8 11.5H19.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  btnIr.addEventListener('click', async () => {
    const n = parseInt(fila.querySelector('input').value, 10);
    if (!Number.isFinite(n) || n < 0) return;
    try { await enviarAnimeChat(anime, n, btnIr); }
    catch (e) { console.error('Error enviando episodio:', e); mostrarPildora('No se pudo enviar', 'error'); }
  });
  fila.querySelector('input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); btnIr.click(); }
  });
  fila.appendChild(btnIr);
  panel.appendChild(fila);
  return panel;
}

function renderTarjetasAnime(lista) {
  if (lista.length === 0) {
    els.resultadosAnime.innerHTML = '<p class="span-carga amigos-vacio">Sin animes recientes.</p>';
    return;
  }
  els.resultadosAnime.innerHTML = '';
  lista.forEach(anime => {
    const card = document.createElement('div');
    card.className = 'acp-card';
    card.innerHTML = `
      ${anime.portada ? `<img class="acp-portada" src="${escaparHtml(anime.portada)}" alt="" loading="lazy" onerror="this.remove()">` : '<span class="acp-portada acp-sin-portada"></span>'}
      <div class="acp-cuerpo">
        <span class="acp-titulo">${escaparHtml(anime.titulo)}</span>
        ${anime.type ? `<span class="acp-tipo">${escaparHtml(anime.type)}</span>` : ''}
        <div class="acp-botones">
          <button type="button" class="acp-btn acp-enviar">Enviar</button>
          <button type="button" class="acp-btn acp-elegir">Elegir Ep</button>
        </div>
      </div>`;

    const btnEnviar = card.querySelector('.acp-enviar');
    btnEnviar.addEventListener('click', async () => {
      try { await enviarAnimeChat(anime, null, btnEnviar); }
      catch (e) { console.error('Error enviando anime:', e); mostrarPildora('No se pudo enviar el anime', 'error'); }
    });

    const btnElegir = card.querySelector('.acp-elegir');
    let panelCaps = null;
    btnElegir.addEventListener('click', () => {
      if (!panelCaps) {
        panelCaps = crearPanelCaps(anime);
        card.appendChild(panelCaps);
      }
      const abierto = !panelCaps.classList.contains('hidden');
      panelCaps.classList.toggle('hidden', abierto);
      btnElegir.classList.toggle('activo', !abierto);
      card.classList.toggle('caps-abierto', !abierto);
    });

    els.resultadosAnime.appendChild(card);
  });
}

document.addEventListener('click', (e) => {
  if (!els.pickerAnime || els.pickerAnime.classList.contains('hidden')) return;
  // El click del mismo gesto que abrió el picker (touchend/pointerup)
  // llega después del salto de layout del teclado y puede caer fuera:
  // no debe contar como "click fuera" ni cerrar/limpiar el picker.
  if (Date.now() - pickerToqueReciente < 400) return;
  if (!els.pickerAnime.contains(e.target) && !els.btnPickerAnime.contains(e.target)) {
    cerrarPickerAnime();
  }
});

// ---------- Arranque ----------

let amigosNavEnCurso = null;

function quitarParamUrl(clave) {
  const params = new URLSearchParams(location.search);
  params.delete(clave);
  // La sección se marca con el flag ?amigos (sin valor) o con el código
  // del chat abierto ?amigos=AZ-XXXXXX; nunca deben quedar ambos.
  if (!params.has('amigos')) params.set('amigos', '');
  const extras = [];
  for (const [k, v] of params) {
    if (k === 'amigo' && !v) continue;
    extras.push(v === '' ? k : `${k}=${encodeURIComponent(v)}`);
  }
  history.replaceState(history.state, '', `${location.pathname}?${extras.join('&')}`);
}

async function iniciarAmigos() {
  if (amigosNavEnCurso) return amigosNavEnCurso;
  amigosNavEnCurso = (async () => {
    activarFeedAmigos();

    // La caché local se hidrata ANTES de suscribir: los listeners
    // disparan su callback de forma síncrona y el primer renderAmigos
    // ya debe pintar los amigos cacheados, no "Cargando...".
    const uidLocal = usuarioActual()?.uid;
    const cacheLocal = uidLocal ? leerCacheAmigos(uidLocal) : [];
    if (cacheLocal.length) {
      amigosCache = cacheLocal;
      sincronizarEstadosAmigos(cacheLocal.map(a => a.uid));
    }

    // Listeners síncronos primero: se alimentan del caché de bandeja ya
    // hidratado por activarFeedAmigos y no deben esperar a las queries.
    if (!descartarNoLeidos) {
      descartarNoLeidos = suscribirNoLeidos(mapa => {
        noLeidosMapa = mapa;
        actualizarBadgesNoLeidos();
      });
    }

    if (!descartarBandeja) {
      descartarBandeja = suscribirBandejaCompartida(mapa => {
        bandejaMapa = mapa;
        renderAmigos();
      });
    }

    if (!descartarEstados) {
      descartarEstados = suscribirEstadosCompartidos(mapa => {
        estadosMapa = mapa;
        actualizarEstadosAmigos();
      });
    }

    // La caché local (hidratada arriba) permite abrir el chat de un
    // enlace directo o del popover al instante, sin esperar las queries
    // de Firestore; la lista fresca se reconcilia abajo.
    const buscarAmigoEnUrl = (lista) => {
      const uid = new URLSearchParams(location.search).get('amigo');
      const codigo = codigoAmigoDeValor(new URLSearchParams(location.search).get('amigos'));
      if (!uid && !codigo) return { hayChat: false, amigo: null };
      const amigo = uid
        ? lista.find(a => a.uid === uid)
        : lista.find(a => (a.codigo || '').toUpperCase() === codigo);
      return { hayChat: true, amigo: amigo || null };
    };

    // Pintado instantáneo con la caché local; si el amigo no está ahí,
    // se reintenta cuando cargue la lista fresca. Si la lista cacheada
    // no lo tiene, se usa el destino de chat recordado la última vez
    // que se abrió esa conversación.
    const temprano = buscarAmigoEnUrl(amigosCache);
    let amigoTemprano = temprano.amigo;
    if (temprano.hayChat && !amigoTemprano) {
      const codigoTemprano = codigoAmigoDeValor(new URLSearchParams(location.search).get('amigos'));
      amigoTemprano = codigoTemprano ? leerDestinoChat(codigoTemprano) : null;
    }
    if (temprano.hayChat && amigoTemprano && amigoActivo?.uid !== amigoTemprano.uid) {
      abrirChat(amigoTemprano);
    }

    await Promise.all([
      iniciarPerfil(),
      Promise.all([cargarAmigos(), actualizarBadgeSolicitudes()])
    ]);

    const params = new URLSearchParams(location.search);
    if (params.get('tab') === 'solicitudes') {
      activarTab('solicitudes');
      cargarSolicitudes();
      quitarParamUrl('tab');
    }

    // Releer la URL: abrirChat pudo reescribirla (?amigo=<uid> →
    // ?amigos=AZ-XXXXXX) y la lista fresca puede traer al amigo que la
    // caché local no tenía (o confirmar que ya no es amigo).
    const { hayChat: hayChatEnUrl, amigo } = buscarAmigoEnUrl(amigosCache);
    if (!hayChatEnUrl) {
      // Incondicional: la clase chat-abierto puede venir puesta del
      // script inline de index.html (deep link) aunque abrirChat
      // nunca corriera.
      cerrarChat();
    } else if (amigo && amigoActivo?.uid !== amigo.uid) {
      // El param se mantiene en la URL mientras el chat está abierto;
      // solo se reabre si el chat activo es otro (popstate/adelante).
      abrirChat(amigo);
    } else if (!amigo) {
      // Si se abrió de forma optimista desde la caché y la lista fresca
      // dice que ya no es amigo, se cierra; si nunca se abrió, solo aviso.
      cerrarChat();
      mostrarPildora('Ese amigo ya no está en tu lista', 'error');
      quitarParamUrl('amigo');
      quitarParamUrl('amigos');
    }
  })().finally(() => { amigosNavEnCurso = null; });
  return amigosNavEnCurso;
}

window.__amigosNav = () => {
  if (usuarioActual()) iniciarAmigos();
};

// La bandeja global sigue alimentando el badge del header, pero una página
// oculta no conserva ni el chat abierto ni sus callbacks de renderizado.
window.__amigosLeave = () => {
  clearTimeout(timerBusqueda);
  clearTimeout(timerBusquedaAnime);
  cerrarChat(true);
  descartarNoLeidos?.();
  descartarNoLeidos = null;
  descartarBandeja?.();
  descartarBandeja = null;
  descartarEstados?.();
  descartarEstados = null;
  soltarEstadosAmigos();
};

function seccionAmigosVisible() {
  const seccion = document.getElementById('PaginaAmigos');
  return !!seccion && !seccion.classList.contains('hidden');
}

observarSesion(async (user) => {
  if (!user) {
    descartarNoLeidos?.();
    descartarNoLeidos = null;
    descartarBandeja?.();
    descartarBandeja = null;
    descartarEstados?.();
    descartarEstados = null;
    cerrarTodosChatsVivos();
    chatEntradaActiva = null;
    idsMensajesVistos = new Set();
    idsMensajesLeidos = new Set();
    noLeidosMapa = new Map();
    bandejaMapa = new Map();
    estadosMapa = new Map();
    amigosCache = [];
    amigosCargados = false;
    if (!seccionAmigosVisible()) return;
    els.miCodigo.innerHTML = 'Tu código: <span class="amigos-codigo-placeholder">AZ-XXXXXX</span>';
    els.listaAmigos.innerHTML = '<p class="span-carga amigos-vacio">Inicia sesión para ver tus amigos.</p>';
    els.solicitudesRecibidas.innerHTML = '<p class="amigos-vacio">Inicia sesión para ver solicitudes.</p>';
    els.solicitudesEnviadas.innerHTML = '<p class="amigos-vacio">Inicia sesión para ver solicitudes.</p>';
    return;
  }
  if (seccionAmigosVisible()) iniciarAmigos();
});
