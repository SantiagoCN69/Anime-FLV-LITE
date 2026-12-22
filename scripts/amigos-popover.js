import {
  usuarioActual,
  observarSesion,
  listarAmigos,
  abrirConversacion,
  enviarMensaje,
  contarSolicitudesPendientes,
  suscribirBandeja,
  suscribirEstado,
  suscribirLeidoPorOtro,
  idConversacion,
  activarNotificacionesPush,
  obtenerPerfilPublico,
  asegurarPerfilPublico,
  resolverUidPorCodigoAmigo,
  enviarSolicitudAMigo,
  rutaChatAmigo
} from './amigos-api.js';
import { mostrarPildora, mostrarFondoHoja, ocultarFondoHoja } from './utils.js';
import { loginConGoogle } from './firebase-login.js';

const $ = (sel) => document.querySelector(sel);

let popover = null;
let amigosCache = [];
// true cuando listarAmigos ya se resolvió al menos una vez: antes de
// eso, una lista vacía significa "cargando", no "sin amigos".
let amigosCargados = false;
// Firebase confirma la sesión en el primer callback de observarSesion;
// hasta entonces usuarioActual() puede ser null aunque haya sesión.
let sesionResuelta = false;
let noLeidosMapa = new Map();
let bandejaMapa = new Map();
let estadosMapa = new Map();
const desuscribirEstados = new Map();
// Por amigo: si la otra persona ya leyó mi último mensaje (su noLeidos
// sobre mí es 0). Lo usa el check "visto/no visto" de la lista de chats.
const leidosMapa = new Map();
const desuscribirLeidos = new Map();

let desuscribirBandeja = null;
let bandejaInicializada = false;
const estadoPrevioBandeja = new Map();
// Conversación abierta en la UI: sus noLeidos no deben contarse en el
// badge del header ni en la lista, porque el usuario ya los está viendo.
let convIdChatAbierto = null;

export function establecerChatAbierto(convId) {
  convIdChatAbierto = convId || null;
}

function noLeidosVisible(convId, valor) {
  return convId === convIdChatAbierto ? 0 : valor;
}
let solicitudesPend = (() => {
  try { return parseInt(localStorage.getItem('azBadgeSolicitudes') || '0', 10) || 0; }
  catch { return 0; }
})();
let solicitudesPendTs = 0;
let solicitudesPendEnCurso = null;
const SOLICITUDES_PEND_TTL = 30000;

const oyentesNoLeidos = new Set();
const oyentesBandeja = new Set();
const oyentesEstados = new Set();

function claveCacheBandeja(uid) {
  return `azBandejaCache:${uid}`;
}

function leerCacheBandeja(uid) {
  try {
    const cache = JSON.parse(localStorage.getItem(claveCacheBandeja(uid)) || '[]');
    if (!Array.isArray(cache)) return [];
    return cache.filter(item => item && typeof item.otroUid === 'string');
  } catch {
    return [];
  }
}

function guardarCacheBandeja(uid, lista) {
  try {
    // Solo se guarda el resumen que ya muestra la lista: no el historial.
    const resumen = lista.map(({ otroUid, convId, ...item }) => ({
      otroUid,
      ...item
    }));
    localStorage.setItem(claveCacheBandeja(uid), JSON.stringify(resumen));
  } catch {}
}

function hidratarBandejaCache(uid) {
  const cache = leerCacheBandeja(uid);
  if (!cache.length) return;

  const noLeidos = new Map();
  const bandeja = new Map();
  cache.forEach(item => {
    bandeja.set(item.otroUid, item);
    const convId = idConversacion(uid, item.otroUid);
    noLeidos.set(convId, noLeidosVisible(convId, Number(item.noLeidos) || 0));
  });
  noLeidosMapa = noLeidos;
  bandejaMapa = bandeja;
  notificarNoLeidos();
}

export function suscribirNoLeidos(cb) {
  oyentesNoLeidos.add(cb);
  cb(noLeidosMapa);
  return () => oyentesNoLeidos.delete(cb);
}

export function suscribirBandejaCompartida(cb) {
  oyentesBandeja.add(cb);
  cb(bandejaMapa);
  return () => oyentesBandeja.delete(cb);
}

export function suscribirEstadosCompartidos(cb) {
  oyentesEstados.add(cb);
  cb(estadosMapa);
  return () => oyentesEstados.delete(cb);
}

export function sincronizarEstadosAmigos(uids) {
  if (!usuarioActual()) return;
  const activos = new Set(uids.filter(Boolean));

  for (const [uid, unsub] of desuscribirEstados) {
    if (!activos.has(uid)) {
      unsub();
      desuscribirEstados.delete(uid);
      estadosMapa.delete(uid);
    }
  }

  activos.forEach(uid => {
    if (desuscribirEstados.has(uid)) return;
    const unsub = suscribirEstado(uid, (estado) => {
      estadosMapa.set(uid, estado);
      pintarEstadosPopover();
      oyentesEstados.forEach(cb => cb(estadosMapa));
    });
    desuscribirEstados.set(uid, unsub);
  });

  for (const [uid, unsub] of desuscribirLeidos) {
    if (!activos.has(uid)) {
      unsub();
      desuscribirLeidos.delete(uid);
      leidosMapa.delete(uid);
    }
  }

  activos.forEach(uid => {
    if (desuscribirLeidos.has(uid)) return;
    const unsub = suscribirLeidoPorOtro(uid, leido => {
      if (leidosMapa.get(uid) === leido) return;
      leidosMapa.set(uid, leido);
      notificarNoLeidos();
      pintarBadgesNoLeidos();
    });
    desuscribirLeidos.set(uid, unsub);
  });
}

function limpiarEstados() {
  for (const unsub of desuscribirEstados.values()) unsub();
  desuscribirEstados.clear();
  estadosMapa.clear();
  for (const unsub of desuscribirLeidos.values()) unsub();
  desuscribirLeidos.clear();
  leidosMapa.clear();
  oyentesEstados.forEach(cb => cb(estadosMapa));
}

// Libera los listeners estado/{uid} por amigo cuando la UI de amigos no
// está visible; se re-sincronizan solos al volver (activarFeedAmigos,
// renderContenido, cargarAmigos).
export function soltarEstadosAmigos() {
  limpiarEstados();
}

function notificarNoLeidos() {
  oyentesNoLeidos.forEach(cb => cb(noLeidosMapa));
  oyentesBandeja.forEach(cb => cb(bandejaMapa));
}

export function formatearUltimoMensaje(item, miUid) {
  if (!item) return '';
  const prefijo = item.ultimoDe === miUid ? 'Tú: ' : '';
  const texto = [item.texto, item.preview, item.ultimoMensaje, item.mensaje, item.lastMessage]
    .find(valor => typeof valor === 'string' && valor.trim());
  if (texto) return `${prefijo}${texto.trim()}`;

  const anime = item.anime || item.ultimoAnime;
  if (anime) {
    const cap = anime.capitulo != null ? ` · Ep ${anime.capitulo}` : '';
    const titulo = anime.titulo || leerAnimeCacheLocal(anime.id)?.titulo || anime.id || '';
    return `${prefijo}🎬 ${titulo}${cap}`;
  }
  return '';
}

const SVG_CHECK_NO_VISTO = '<svg viewBox="0 0 18 12" width="16" height="11" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1 6.5L4.5 10L11 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 6.5L10.5 10L17 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
const SVG_CHECK_VISTO = '<svg viewBox="0 0 18 12" width="16" height="11" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1 6.5L4.5 10L11 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><path d="M7 6.5L10.5 10L17 2.5" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';

// Check "visto/no visto" a la izquierda del último mensaje cuando el
// último mensaje de la conversación es mío. Lo usan tanto la lista de
// amigos (?amigos) como el popover del header.
export function sincronizarChecksUltimo(item, amigoUid, miUid) {
  const pie = item.querySelector('.amigo-info-pie');
  const sub = pie?.querySelector('.amigo-ultimo-msg');
  let checks = pie?.querySelector('.ultimo-checks');
  const esMio = bandejaMapa.get(amigoUid)?.ultimoDe === miUid;
  if (!pie || !sub || !esMio) {
    checks?.remove();
    return;
  }
  if (!checks) {
    checks = document.createElement('span');
    checks.className = 'ultimo-checks';
    pie.insertBefore(checks, sub);
  }
  const leido = leidosMapa.get(amigoUid) === true;
  checks.classList.toggle('leido', leido);
  checks.innerHTML = leido ? SVG_CHECK_VISTO : SVG_CHECK_NO_VISTO;
}

function haceTiempo(ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || !t) return '';
  const diff = Date.now() - t;
  if (diff < 0) return '';
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'ahora';
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d} d`;
  const sem = Math.floor(d / 7);
  if (sem < 5) return `${sem} sem`;
  const mes = Math.floor(d / 30);
  if (mes < 12) return `${mes} mes`;
  return `${Math.floor(mes / 12)} a`;
}

function textoUltimaVez(ts) {
  const t = Number(ts);
  if (!Number.isFinite(t) || !t) return '';
  const d = new Date(t);
  if (Number.isNaN(d.getTime())) return '';
  const ahora = new Date();
  const ayer = new Date(ahora);
  ayer.setDate(ahora.getDate() - 1);
  const mismoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const hora = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (mismoDia(d, ahora)) return `hoy a las ${hora}`;
  if (mismoDia(d, ayer)) return `ayer a las ${hora}`;
  const hace = haceTiempo(t);
  return hace ? `hace ${hace}` : '';
}

export function textoEstadoAmigo(estado, corto = false) {
  if (!estado) return '';
  const act = estado.actividad;
  if (estado.online && act?.tipo === 'viendo' && act.titulo) {
    return `Viendo ${act.titulo}${act.capitulo != null ? ` · Ep ${act.capitulo}` : ''}`;
  }
  if (!estado.online && estado.ultimaVez) {
    if (corto) {
      const hace = haceTiempo(estado.ultimaVez);
      return hace ? (hace === 'ahora' ? hace : `hace ${hace}`) : '';
    }
    const ultima = textoUltimaVez(estado.ultimaVez);
    return ultima ? `Última vez ${ultima}` : '';
  }
  return '';
}

// Igual que textoEstadoAmigo pero devuelve HTML: si el amigo está
// "viendo" algo, el texto es un enlace a /ver?id=...&episode=... (la SPA
// de index intercepta esos enlaces y navega sin recargar).
export function htmlActividadAmigo(estado, corto = false) {
  const texto = textoEstadoAmigo(estado, corto);
  if (!texto) return '';
  const act = estado?.actividad;
  const viendo = estado?.online && act?.tipo === 'viendo' && act.animeId;
  const href = viendo
    ? `/ver?id=${encodeURIComponent(act.animeId)}${act.capitulo != null ? `&episode=${encodeURIComponent(act.capitulo)}` : ''}`
    : '';
  if (!href) {
    return `<span class="amigo-actividad">${escaparHtml(texto)}</span>`;
  }
  const meta = leerAnimeCacheLocal(act.animeId);
  const portada = meta?.portada || `https://cdn.jkdesa.com/assets/images/animes/image/${encodeURIComponent(act.animeId)}.jpg`;
  return `<a class="amigo-actividad viendo" href="${href}"
    data-preview-portada="${escaparHtml(portada)}"
    data-preview-titulo="${escaparHtml(act.titulo || '')}"
    data-preview-cap="${act.capitulo ?? ''}">${ICONO_PLAY_ACTIVIDAD}${escaparHtml(texto)}</a>`;
}

const ICONO_PLAY_ACTIVIDAD = '<svg class="actividad-play" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>';

function ordenarAmigosPorReciente(lista) {
  return [...lista].sort((a, b) => {
    const tsA = bandejaMapa.get(a.uid)?.actualizado || 0;
    const tsB = bandejaMapa.get(b.uid)?.actualizado || 0;
    return tsB - tsA;
  });
}

let animeContexto = null;
let animeCargando = null;
let swipeTimeoutGlobal = null;
// Envíos en curso desde el popover, por uid de amigo: los repintados de
// la lista (cada update de bandeja) no deben permitir un segundo envío.
const enviosPopoverEnCurso = new Set();

function escaparHtml(texto) {
  return String(texto ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function detectarAnimeEnUrl() {
  const params = new URLSearchParams(location.search);
  const id = params.get('id') || params.get('ver') || params.get('anime');
  if (!id) return null;
  // Ojo: Number(null) === 0, así que el parámetro ausente debe ser NaN
  // antes de validar; si no, capitulo queda en 0 y todo lo que mira
  // `capitulo != null` (botón "Enviar Ep", "· Ep 0", episode=0) falla.
  const epParam = params.get('episode');
  const ep = epParam ? Number(epParam) : NaN;
  return {
    id,
    params,
    esVer: params.has('ver') || location.pathname.includes('ver'),
    capitulo: Number.isFinite(ep) && ep >= 0 ? ep : null
  };
}

function leerAnimeCacheLocal(id) {
  try {
    const data = JSON.parse(localStorage.getItem(`anime_${id}`) || 'null');
    if (!data) return null;
    return {
      titulo: data.titulo || data.title || data.name || '',
      portada: data.portada || data.cover || data.image || '',
      generos: Array.isArray(data.generos) ? data.generos.slice(0, 3) : [],
      score: data.score || null,
      anio: String(data.startDate || '').match(/(\d{4})/)?.[1] || ''
    };
  } catch {
    return null;
  }
}

async function obtenerAnimeContextual() {
  const ctx = detectarAnimeEnUrl();
  if (!ctx) return null;
  if (animeContexto?.id === ctx.id && animeContexto?.capitulo === ctx.capitulo
    && animeContexto.esVer === ctx.esVer && animeContexto._resuelto) return animeContexto;
  if (animeCargando?.id === ctx.id && animeCargando?.capitulo === ctx.capitulo) return animeCargando.promise;

  const promise = (async () => {
    const slugBonito = ctx.id.replaceAll('-', ' ');
    const enCache = leerAnimeCacheLocal(ctx.id);
    let titulo = enCache?.titulo || '';
    let portada = enCache?.portada || '';
    let generos = enCache?.generos || [];
    let score = enCache?.score ?? null;
    let anio = enCache?.anio || '';

    if (!ctx.esVer) {
      const domTitulo = document.getElementById('titulo')?.textContent?.trim() || '';
      if (domTitulo && !/^cargando/i.test(domTitulo)) titulo = titulo || domTitulo;
      const domPortada = document.getElementById('portada')?.getAttribute('src') || '';
      if (domPortada && !domPortada.includes('loading')) portada = portada || domPortada;
    }

    if (!titulo || !portada || !generos.length || score == null || !anio) {
      try {
        const res = await fetch(`https://backend-animeflv-lite.onrender.com/api/anime?id=${encodeURIComponent(ctx.id)}`);
        if (res.ok) {
          const data = await res.json();
          titulo = titulo || data.titulo || data.title || '';
          portada = portada || data.portada || data.cover || data.image || '';
          const generosApi = Array.isArray(data.generos) ? data.generos : (Array.isArray(data.genres) ? data.genres : []);
          if (!generos.length && generosApi.length) {
            generos = generosApi.slice(0, 3);
          }
          if (score == null && data.score != null) score = data.score;
          if (!anio) anio = String(data.startDate || '').match(/(\d{4})/)?.[1] || '';
        }
      } catch {}
    }

    const anime = {
      id: ctx.id,
      titulo: titulo || slugBonito.charAt(0).toUpperCase() + slugBonito.slice(1),
      portada: portada || '',
      generos,
      score,
      anio,
      esVer: ctx.esVer,
      capitulo: ctx.capitulo,
      _resuelto: true
    };
    animeContexto = anime;
    return anime;
  })();

  animeCargando = { id: ctx.id, capitulo: ctx.capitulo, promise };
  try {
    return await promise;
  } finally {
    animeCargando = null;
  }
}

async function textoCompartir() {
  const params = new URLSearchParams(location.search);
  const ep = params.get('episode');
  return `Mira ${animeContexto?.titulo || document.title} en AniZen${ep ? ` - Episodio ${ep}` : ''}:\n${await urlConInvitacion()}`;
}

// Enlace compartible: lleva ?invita=<codigo AZ-XXXXXX> (o el uid si aún
// no hay código) para que quien lo abra (con sesión) vea el modal de
// "te invitó" y pueda agregar al remitente. Se limpia la URL: ?amigo=
// <uid> es el chat privado (no sirve para quien no es amigo) y los
// params de invitación consumidos tampoco. Los params sin valor se
// emiten sin '=' para que quede ?amigos&invita=…
const CLAVE_CODIGO_AMIGO = 'azFriendCode';

async function urlConInvitacion() {
  const url = new URL(location.href);
  const user = usuarioActual();
  const params = new URLSearchParams();
  for (const [k, v] of url.searchParams) {
    if (k === 'amigo' || k === 'amigos' || k === 'invita' || k === 'invitaNombre' || k === 'invitaFoto') continue;
    params.append(k, v);
  }
  if (user) {
    // El código de amigo se cachea en localStorage al abrir la sección
    // de amigos; si no está, se asegura el perfil (una vez) y se usa.
    let codigo = '';
    try { codigo = localStorage.getItem(CLAVE_CODIGO_AMIGO) || ''; } catch {}
    if (!codigo) {
      try {
        codigo = (await asegurarPerfilPublico())?.codigo || '';
        if (codigo) localStorage.setItem(CLAVE_CODIGO_AMIGO, codigo);
      } catch {}
    }
    params.set('invita', codigo || user.uid);
  }
  const qs = [...params]
    .map(([k, v]) => (v === '' ? k : `${k}=${encodeURIComponent(v)}`))
    .join('&');
  return `${url.origin}${url.pathname}${qs ? `?${qs}` : ''}${url.hash}`;
}

// ---------- Notificación flotante bajo #btn-amigos ----------

let notifEl = null;
let notifTimer = null;
let notifCerrarTimer = null;

function popoverAbierto() {
  return !!popover && popover.classList.contains('show');
}

function chatConAmigoAbierto(otroUid) {
  const seccion = document.getElementById('PaginaAmigos');
  if (!seccion || seccion.classList.contains('hidden')) return false;
  const chatActivo = document.getElementById('chat-activo');
  if (!chatActivo || chatActivo.classList.contains('hidden')) return false;
  const itemActivo = document.querySelector('#lista-amigos .amigo-item.activo');
  return itemActivo?.dataset.amigoUid === otroUid;
}

function resolverRemitente(miUid, item) {
  let amigo = amigosCache.find(a => a.uid === item.otroUid);
  if (!amigo) {
    const cache = leerCacheAmigos(miUid);
    if (cache.length) {
      amigosCache = cache;
      amigo = cache.find(a => a.uid === item.otroUid);
    }
  }
  return {
    uid: item.otroUid,
    nombre: amigo?.nombre || item.deNombre || 'Nuevo mensaje',
    foto: amigo?.foto || item.deFoto || 'icons/user.svg',
    codigo: amigo?.codigo || ''
  };
}

function posicionarNotificacion() {
  if (!notifEl) return;
  const btn = $('#btn-amigos');
  if (!btn) return;
  const rect = btn.getBoundingClientRect();
  notifEl.style.top = `${rect.bottom + 10}px`;
  if (window.innerWidth > 600) {
    notifEl.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
    notifEl.style.left = 'auto';
  } else {
    notifEl.style.left = '12px';
    notifEl.style.right = '12px';
  }
}

function cerrarNotificacion() {
  if (!notifEl) return;
  clearTimeout(notifTimer);
  clearTimeout(notifCerrarTimer);
  const actual = notifEl;
  notifEl = null;
  actual.classList.remove('visible');
  notifCerrarTimer = setTimeout(() => actual.remove(), 240);
}

function iniciarTimerNotificacion() {
  clearTimeout(notifTimer);
  notifTimer = setTimeout(cerrarNotificacion, 5500);
}

function mostrarNotificacionMensaje(miUid, item) {
  if (popoverAbierto() || chatConAmigoAbierto(item.otroUid)) return;

  const remitente = resolverRemitente(miUid, item);
  const anime = item.anime;
  const texto = item.texto || (anime ? 'Te envió un anime' : 'Te envió un mensaje');
  const animeLocal = anime ? leerAnimeCacheLocal(anime.id) : null;
  const generosNotif = anime
    ? (Array.isArray(anime.generos) && anime.generos.length ? anime.generos : (animeLocal?.generos || []))
    : [];
  const portadaNotif = anime?.portada || (anime?.id ? `https://cdn.jkdesa.com/assets/images/animes/image/${anime.id}.jpg` : '');
  const tituloNotif = anime?.titulo || animeLocal?.titulo || anime?.id || '';
  const scoreNotif = anime?.score ?? animeLocal?.score;
  const anioNotif = anime?.anio || animeLocal?.anio || '';
  const metaNotif = (scoreNotif || anioNotif) ? `
          <div class="amigos-notif-meta">
            ${scoreNotif ? `<span class="amigos-notif-score">★ ${escaparHtml(String(scoreNotif))}</span>` : ''}
            ${anioNotif ? `<span class="amigos-notif-anio">${escaparHtml(anioNotif)}</span>` : ''}
          </div>` : '';
  const hrefAnimeNotif = anime
    ? (anime.capitulo != null
        ? `/?ver=${encodeURIComponent(anime.id)}&episode=${encodeURIComponent(anime.capitulo)}`
        : `/?anime=${encodeURIComponent(anime.id)}`)
    : '';

  if (notifEl) {
    clearTimeout(notifTimer);
    clearTimeout(notifCerrarTimer);
    notifEl.remove();
    notifEl = null;
  }

  const card = document.createElement('div');
  card.className = 'amigos-notif';
  card.setAttribute('role', 'status');
  card.innerHTML = `
    <div class="amigos-notif-top">
      ${avatarHtml(remitente.foto)}
      <div class="amigos-notif-info">
        <div class="amigos-notif-fila">
          <strong>${escaparHtml(remitente.nombre)}</strong>
          <span>ahora</span>
        </div>
        <p>${escaparHtml(texto)}</p>
      </div>
    </div>
    ${anime ? `
      <a class="amigos-notif-anime" href="${hrefAnimeNotif}">
        ${portadaNotif ? `<img src="${escaparHtml(portadaNotif)}" alt="" loading="lazy">` : '<span class="amigos-notif-sin-portada"></span>'}
        <div class="amigos-notif-anime-info">
          <strong>${escaparHtml(tituloNotif)}</strong>
          ${anime.capitulo != null ? `<small>EP ${escaparHtml(anime.capitulo)}</small>` : ''}
          ${metaNotif}
          ${generosNotif.length ? `<span class="amigos-notif-generos">${generosNotif.map(g => `<i>${escaparHtml(g)}</i>`).join('')}</span>` : ''}
        </div>
      </a>` : ''}
    <div class="amigos-notif-acciones">
      <button type="button" class="amigos-notif-responder">Responder</button>
      <button type="button" class="amigos-notif-cerrar">Cerrar</button>
    </div>`;

  const abrirChatDesdeNotif = () => {
    cerrarNotificacion();
    const destino = rutaChatAmigo(remitente);
    if (window.__spaNav) window.__spaNav(destino);
    else location.href = destino;
  };

  card.querySelector('.amigos-notif-anime')?.addEventListener('click', (e) => {
    e.stopPropagation();
    cerrarNotificacion();
  });

  const imgAnimeNotif = card.querySelector('.amigos-notif-anime img');
  imgAnimeNotif?.addEventListener('error', () => {
    imgAnimeNotif.outerHTML = '<span class="amigos-notif-sin-portada"></span>';
  });

  card.querySelector('.amigos-notif-responder').addEventListener('click', (e) => {
    e.stopPropagation();
    abrirChatDesdeNotif();
  });

  card.querySelector('.amigos-notif-cerrar').addEventListener('click', (e) => {
    e.stopPropagation();
    cerrarNotificacion();
  });

  card.addEventListener('click', abrirChatDesdeNotif);
  card.addEventListener('mouseenter', () => clearTimeout(notifTimer));
  card.addEventListener('mouseleave', iniciarTimerNotificacion);

  notifEl = card;
  document.body.appendChild(card);
  posicionarNotificacion();
  requestAnimationFrame(() => card.classList.add('visible'));
  iniciarTimerNotificacion();
}

// ---------- Construcción del popover ----------

function construirPopover() {
  popover = document.createElement('div');
  popover.id = 'amigos-popover';
  popover.className = 'amigos-popover hoja hoja-asa hoja-abajo';
  popover.innerHTML = `
    <div class="amigos-popover-cabeza hoja-cabeza">
      <a href="/?amigos" title="Ver amigos" aria-label="Ver amigos">Tus amigos</a>
      <a href="/?amigos" class="amigos-popover-ver" title="Ver amigos" aria-label="Ver amigos"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M6 12H18M18 12L13 7M18 12L13 17" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>
    </div>
    <div class="amigos-popover-cuerpo" id="amigos-popover-cuerpo"></div>
    <div class="amigos-popover-pie" id="amigos-popover-pie">
      <button type="button" id="amigos-popover-copiar">Copiar enlace</button>
      <button type="button" id="amigos-popover-whatsapp">WhatsApp</button>
    </div>`;
  document.body.appendChild(popover);


  const esMovil = () => window.matchMedia('(max-width: 720px) and (pointer: coarse)').matches;
  const UMBRAL_SWIPE = 90;
  let swipeY = 0, swipeX = 0, swipeDelta = 0;
  let swipeActivo = false, swipeDireccion = null, puedeBajar = false, puedeSubir = false;

  const estadoScroll = (target) => {
    let enTope = popover.scrollTop <= 0;
    let enFondo = popover.scrollTop + popover.clientHeight >= popover.scrollHeight - 2;
    let el = target;
    while (el && el !== popover) {
      if (el.scrollHeight > el.clientHeight) {
        if (el.scrollTop > 0) enTope = false;
        if (el.scrollTop + el.clientHeight < el.scrollHeight - 2) enFondo = false;
      }
      el = el.parentElement;
    }
    return { enTope, enFondo };
  };

  popover.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch' || !esMovil()) return;
    const { enTope, enFondo } = estadoScroll(e.target);
    puedeBajar = enTope;
    puedeSubir = enFondo;
    if (!puedeBajar && !puedeSubir) return;
    swipeY = e.clientY;
    swipeX = e.clientX;
    swipeDelta = 0;
    swipeActivo = false;
    swipeDireccion = null;
    popover.style.transition = 'none';
  }, { passive: true });

  popover.addEventListener('pointermove', (e) => {
    if ((!puedeBajar && !puedeSubir) || e.pointerType !== 'touch') return;
    const diffY = e.clientY - swipeY;
    const diffX = e.clientX - swipeX;

    if (!swipeActivo) {
      if (Math.abs(diffY) <= 8 || Math.abs(diffY) < Math.abs(diffX) * 1.3) return;
      if (diffY > 0 && puedeBajar) {
        swipeDireccion = 'abajo';
        swipeActivo = true;
      } else if (diffY < 0 && puedeSubir) {
        swipeDireccion = 'arriba';
        swipeActivo = true;
      } else {
        puedeBajar = false;
        puedeSubir = false;
        return;
      }
    }

    if (e.cancelable) e.preventDefault();
    if (swipeDireccion === 'abajo') {
      swipeDelta = Math.max(0, diffY);
      popover.style.transform = `translate3d(0, ${swipeDelta}px, 0)`;
    } else {
      swipeDelta = Math.min(0, diffY);
      const desplazamiento = Math.max(-45, swipeDelta * 0.35);
      popover.style.transform = `translate3d(0, ${desplazamiento}px, 0)`;
    }
  }, { passive: false });

  swipeTimeoutGlobal = null;
  const finalizarSwipe = () => {
    if (swipeTimeoutGlobal) { clearTimeout(swipeTimeoutGlobal); swipeTimeoutGlobal = null; }
    const direccion = swipeDireccion;
    const delta = swipeDelta;
    const estabaActivo = swipeActivo;

    swipeActivo = false;
    swipeDireccion = null;
    puedeBajar = false;
    puedeSubir = false;

    if (!estabaActivo) {
      popover.style.transition = '';
      popover.style.transform = '';
      return;
    }

    popover.style.transition = 'transform 0.25s cubic-bezier(0.22, 1, 0.36, 1)';

    if (direccion === 'abajo' && delta >= UMBRAL_SWIPE) {
      popover.style.transform = 'translate3d(0, 100%, 0)';
      swipeTimeoutGlobal = setTimeout(() => {
        swipeTimeoutGlobal = null;
        ocultarFondoHoja();
        popover.classList.remove('show');
        popover.style.transition = '';
        popover.style.transform = '';
      }, 260);
    } else if (direccion === 'arriba' && Math.abs(delta) >= UMBRAL_SWIPE) {
      ocultarFondoHoja();
      popover.classList.remove('show');
      popover.style.transition = '';
      popover.style.transform = '';
      if (window.__spaNav) window.__spaNav('/?amigos');
      else location.href = '/?amigos';
    } else {
      popover.style.transform = 'translate3d(0, 0, 0)';
      swipeTimeoutGlobal = setTimeout(() => {
        swipeTimeoutGlobal = null;
        popover.style.transition = '';
        popover.style.transform = '';
      }, 260);
    }
  };
  popover.addEventListener('pointerup', finalizarSwipe);
  popover.addEventListener('pointercancel', finalizarSwipe);

  popover.addEventListener('touchmove', (e) => {
    if (swipeActivo && e.cancelable) e.preventDefault();
  }, { passive: false });

  popover.querySelector('#amigos-popover-copiar').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(await urlConInvitacion());
      mostrarPildora('Enlace copiado', 'success');
    } catch {
      mostrarPildora('No se pudo copiar', 'error');
    }
  });

  popover.querySelector('#amigos-popover-whatsapp').addEventListener('click', async () => {
    animeContexto = await obtenerAnimeContextual();
    const enlace = await urlConInvitacion();
    const texto = animeContexto
      ? `¡Mira ${animeContexto.titulo} en AniZen!\n${enlace}`
      : await textoCompartir();
    window.open(`https://wa.me/?text=${encodeURIComponent(texto)}`, '_blank', 'noopener');
  });
}

function posicionarPopover() {
  const btn = $('#btn-amigos');
  if (!btn) return;
  // En móvil el popover es hoja inferior (hoja-abajo): las posiciones
  // inline del dropdown no aplican y se limpian para que mande el CSS.
  if (window.matchMedia('(max-width: 720px)').matches) {
    popover.style.top = '';
    popover.style.right = '';
    popover.style.left = '';
    popover.style.bottom = '';
    return;
  }
  const rect = btn.getBoundingClientRect();
  popover.style.right = `${Math.max(8, window.innerWidth - rect.right)}px`;
  popover.style.left = 'auto';
  popover.style.bottom = 'auto';
}

function cerrarPopover() {
  if (!popoverAbierto()) return;
  // El fondo es compartido: solo se oculta si el popover lo estaba
  // usando; si no, se quedarían sin overlay otros paneles .hoja.
  ocultarFondoHoja();
  popover.classList.remove('show');
}

function avatarHtml(foto) {
  return `<img src="${escaparHtml(foto || 'icons/user.svg')}" alt="" loading="lazy" onerror="this.src='icons/user.svg'">`;
}

function avatarConEstadoHtml(foto, online) {
  return `
    <span class="amigo-avatar-wrap">
      ${avatarHtml(foto)}
      <span class="estado-punto${online ? ' online' : ''}" aria-hidden="true"></span>
    </span>`;
}

function pintarBadgeHeader() {
  const btnAmigos = $('#btn-amigos');
  if (!btnAmigos) return;
  if (!usuarioActual()) {
    btnAmigos.querySelector('.badge-amigos')?.remove();
    return;
  }
  const noLeidos = [...noLeidosMapa.values()].reduce((a, b) => a + b, 0);
  const total = solicitudesPend + noLeidos;
  let badge = btnAmigos.querySelector('.badge-amigos');
  if (total <= 0) {
    badge?.remove();
    return;
  }
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'badge-amigos';
    btnAmigos.appendChild(badge);
  }
  const texto = total > 99 ? '99+' : String(total);
  if (badge.textContent !== texto) badge.textContent = texto;
}

export async function refrescarBadgeAmigos(pendientesConocidos = null) {
  if (!usuarioActual()) {
    solicitudesPend = 0;
    pintarBadgeHeader();
    return 0;
  }
  if (Number.isFinite(pendientesConocidos)) {
    solicitudesPend = pendientesConocidos;
    solicitudesPendTs = Date.now();
    pintarBadgeHeader();
    return solicitudesPend;
  }
  if (solicitudesPendEnCurso) return solicitudesPendEnCurso;
  if (Date.now() - solicitudesPendTs < SOLICITUDES_PEND_TTL) {
    pintarBadgeHeader();
    return solicitudesPend;
  }
  solicitudesPendEnCurso = (async () => {
    try {
      solicitudesPend = await contarSolicitudesPendientes();
      solicitudesPendTs = Date.now();
      try { localStorage.setItem('azBadgeSolicitudes', String(solicitudesPend)); } catch {}
    } catch (e) {
      console.warn('No se pudo cargar el badge de solicitudes:', e);
    }
    pintarBadgeHeader();
    return solicitudesPend;
  })().finally(() => { solicitudesPendEnCurso = null; });
  return solicitudesPendEnCurso;
}

// ---------- Caché de amigos ----------

function claveCacheAmigos(uid) {
  return `azAmigosCache:${uid || 'anon'}`;
}

function leerCacheAmigos(uid) {
  try {
    const data = JSON.parse(localStorage.getItem(claveCacheAmigos(uid)));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function guardarCacheAmigos(uid, lista) {
  try {
    const minimo = lista.map(a => ({ uid: a.uid, nombre: a.nombre, foto: a.foto, codigo: a.codigo }));
    localStorage.setItem(claveCacheAmigos(uid), JSON.stringify(minimo));
  } catch {}
}

// La barra vive dentro de #amigos-popover-cuerpo, pero pintarContenido
// reemplaza ese innerHTML y la eliminaría: el flag decide si se
// re-agrega tras cada pintado, así el pulso no parpadea a mitad de carga.
let barraCargaVisible = false;

function pintarBarraCarga() {
  const cuerpo = $('#amigos-popover-cuerpo');
  if (!cuerpo) return;
  cuerpo.querySelector('.amigos-loading-bar')?.remove();
  if (!barraCargaVisible) return;
  const barra = document.createElement('span');
  barra.className = 'amigos-loading-bar';
  cuerpo.appendChild(barra);
}

function mostrarBarraCarga() {
  barraCargaVisible = true;
  pintarBarraCarga();
}

function ocultarBarraCarga() {
  barraCargaVisible = false;
  pintarBarraCarga();
}

function pintarContenido(pendientes) {
  const cuerpo = $('#amigos-popover-cuerpo');

  if (amigosCache.length === 0 && pendientes === 0) {
    // Vacío real solo si listarAmigos ya respondió; si no, la primera
    // carga aún está en curso (p. ej. la bandeja repinta antes).
    cuerpo.innerHTML = amigosCargados
      ? `<p class="amigos-popover-vacio">Aún no tienes amigos<br><a class="amigos-popover-link" href="/?amigos"><u>Toca aquí para buscar amigos</u></a> y enviarles animes.</p>`
      : '<span class="span-carga amigos-popover-login">Cargando...</span>';
    pintarBarraCarga();
    return;
  }

  const hayAnime = !!animeContexto;
  const esCapitulo = animeContexto?.capitulo != null;
  const textoEnviar = esCapitulo ? 'Enviar Ep' : 'Enviar anime';
  const textoEnviado = esCapitulo ? 'Episodio' : 'Anime';
  const uid = usuarioActual()?.uid;
  const ordenados = ordenarAmigosPorReciente(amigosCache);
  cuerpo.innerHTML = `<div class="amigos-popover-lista"></div>`;

  const lista = cuerpo.querySelector('.amigos-popover-lista');
  ordenados.forEach(amigo => {
    const item = document.createElement('div');
    item.className = 'amigo-item amigos-popover-amigo';
    item.dataset.amigoUid = amigo.uid;
    const convId = uid ? idConversacion(uid, amigo.uid) : null;
    const n = convId ? (noLeidosMapa.get(convId) || 0) : 0;
    const ultimo = formatearUltimoMensaje(bandejaMapa.get(amigo.uid), uid);
    const estado = estadosMapa.get(amigo.uid) || null;
    const online = Boolean(estado?.online);
    const actividad = htmlActividadAmigo(estado, true);

    item.innerHTML = `
      ${avatarConEstadoHtml(amigo.foto, online)}
      <div class="amigo-info">
        <span class="amigo-nombre">${escaparHtml(amigo.nombre)}</span>
        ${ultimo || actividad ? `<div class="amigo-info-pie">${ultimo ? `<span class="amigo-ultimo-msg${n ? ' sin-leer' : ''}">${escaparHtml(ultimo)}</span>` : ''}${actividad}</div>` : ''}
      </div>
      ${n ? `<span class="badge-no-leidos">${n > 99 ? '99+' : n}</span>` : ''}
      ${hayAnime ? `<button type="button" class="amigos-popover-enviar">${textoEnviar}</button>` : ''}`;

    const entrarAlChat = () => {
      const destino = rutaChatAmigo(amigo);
      if (window.__spaNav) window.__spaNav(destino);
      else location.href = destino;
    };

    item.addEventListener('click', (e) => {
      if (e.target.closest('.amigos-popover-enviar, a')) return;
      entrarAlChat();
    });

    const btn = item.querySelector('.amigos-popover-enviar');
    if (btn && enviosPopoverEnCurso.has(amigo.uid)) btn.disabled = true;
    btn?.addEventListener('click', async (e) => {
      e.stopPropagation();
      if (enviosPopoverEnCurso.has(amigo.uid)) return;
      enviosPopoverEnCurso.add(amigo.uid);
      btn.disabled = true;
      try {
        const convId = await abrirConversacion(amigo.uid);
        let animeEnviar = animeContexto;
        try { animeEnviar = await obtenerAnimeContextual() || animeContexto; } catch {}
        await enviarMensaje(convId, { anime: animeEnviar });
        mostrarPildora(`${textoEnviado} enviado a ${amigo.nombre}`, 'success');
        btn.textContent = 'Enviado';
        setTimeout(cerrarPopover, 600);
      } catch (err) {
        console.error('Error enviando a amigo:', err);
        mostrarPildora('No se pudo enviar', 'error');
        btn.disabled = false;
        btn.textContent = textoEnviar;
      } finally {
        enviosPopoverEnCurso.delete(amigo.uid);
      }
    });
    lista.appendChild(item);
    sincronizarChecksUltimo(item, amigo.uid, uid);
  });

  if (pendientes > 0) {
    const itemSol = document.createElement('div');
    itemSol.className = 'amigo-item amigo-item-solicitud';
    itemSol.innerHTML = `
      <span class="amigo-avatar-add" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M20 18L14 18M17 15V21M4 21C4 17.134 7.13401 14 11 14C11.695 14 12.3663 14.1013 13 14.2899M15 7C15 9.20914 13.2091 11 11 11C8.79086 11 7 9.20914 7 7C7 4.79086 8.79086 3 11 3C13.2091 3 15 4.79086 15 7Z" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span>
      <span class="amigo-nombre">${pendientes} solicitud${pendientes > 1 ? 'es' : ''} pendiente${pendientes > 1 ? 's' : ''}</span>
      <a class="amigos-popover-enviar amigos-popover-ver-sol" href="/?amigos&tab=solicitudes">Ver <svg viewBox="0 0 24 24" width="14" height="14" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M6 12H18M18 12L13 7M18 12L13 17" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></a>`;
    lista.appendChild(itemSol);
  }
  pintarBarraCarga();
}

function pintarEstadosPopover() {
  document.querySelectorAll('.amigos-popover-amigo[data-amigo-uid]').forEach(item => {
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
}

function pintarBadgesNoLeidos() {
  const uid = usuarioActual()?.uid;
  if (!uid) return;
  document.querySelectorAll('.amigos-popover-amigo[data-amigo-uid]').forEach(item => {
    const amigoUid = item.dataset.amigoUid;
    const convId = idConversacion(uid, amigoUid);
    const n = noLeidosMapa.get(convId) || 0;
    const badge = item.querySelector('.badge-no-leidos');
    if (n) {
      if (!badge) {
        const span = document.createElement('span');
        span.className = 'badge-no-leidos';
        const btn = item.querySelector('.amigos-popover-enviar');
        if (btn) item.insertBefore(span, btn);
        else item.appendChild(span);
      }
      item.querySelector('.badge-no-leidos').textContent = n > 99 ? '99+' : String(n);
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

function procesarBandeja(lista) {
  const uid = usuarioActual()?.uid;
  if (!uid) return;

  const nuevoMapa = new Map();
  const nuevaBandeja = new Map();
  const activos = new Set();
  let itemNuevo = null;

  lista.forEach(item => {
    activos.add(item.otroUid);
    const actual = item.noLeidos || 0;
    const tsActual = item.actualizado || 0;
    const previo = estadoPrevioBandeja.get(item.otroUid) || { noLeidos: 0, ts: 0 };

    nuevoMapa.set(item.convId, noLeidosVisible(item.convId, actual));
    nuevaBandeja.set(item.otroUid, item);

    if (bandejaInicializada && actual > 0 && (actual > previo.noLeidos || tsActual > previo.ts)) {
      if (!itemNuevo || tsActual > (itemNuevo.actualizado || 0)) {
        itemNuevo = item;
      }
    }

    estadoPrevioBandeja.set(item.otroUid, { noLeidos: actual, ts: tsActual });
  });

  for (const k of estadoPrevioBandeja.keys()) {
    if (!activos.has(k)) estadoPrevioBandeja.delete(k);
  }

  noLeidosMapa = nuevoMapa;
  bandejaMapa = nuevaBandeja;
  guardarCacheBandeja(uid, lista);
  bandejaInicializada = true;

  if (popoverAbierto()) {
    pintarContenido(solicitudesPend);
  } else {
    pintarBadgesNoLeidos();
  }
  pintarBadgeHeader();
  notificarNoLeidos();

  if (itemNuevo) {
    mostrarNotificacionMensaje(uid, itemNuevo);
  }
}

function asegurarSuscripcionNoLeidos() {
  if (desuscribirBandeja || !usuarioActual()) return;
  bandejaInicializada = false;
  estadoPrevioBandeja.clear();

  desuscribirBandeja = suscribirBandeja(procesarBandeja);
}

// Asegura el feed completo de amigos cuando la UI lo necesita (popover
// abierto o sección ?amigos): bandeja RTDB (ya suele estar activa desde
// el login para notificaciones) + listeners de estado por amigo.
export function activarFeedAmigos() {
  const user = usuarioActual();
  if (!user) return;
  if (!desuscribirBandeja) hidratarBandejaCache(user.uid);
  asegurarSuscripcionNoLeidos();
  const cache = leerCacheAmigos(user.uid);
  if (cache.length) sincronizarEstadosAmigos(cache.map(a => a.uid));
}

observarSesion(user => {
  sesionResuelta = true;
  if (user) {
    hidratarBandejaCache(user.uid);
    // La bandeja queda suscrita siempre: es el canal mínimo para que
    // lleguen mensajes/notificaciones en tiempo real aunque el usuario
    // nunca abra el popover. Solo descarga cuando hay cambios.
    asegurarSuscripcionNoLeidos();
    // Contador de solicitudes: una agregación barata, TTL 30s.
    refrescarBadgeAmigos();
    if ('Notification' in window && Notification.permission === 'granted') {
      activarNotificacionesPush().catch(() => {});
    }
    procesarInvitacion();
  } else {
    desuscribirBandeja?.();
    desuscribirBandeja = null;
    limpiarEstados();
    bandejaInicializada = false;
    estadoPrevioBandeja.clear();
    noLeidosMapa = new Map();
    bandejaMapa = new Map();
    amigosCache = [];
    amigosCargados = false;
    solicitudesPend = 0;
    cerrarNotificacion();
    pintarBadgeHeader();
    procesarInvitacion();
  }
  // Si el popover se abrió antes de que Firebase restaurara la sesión
  // (mostraba "Inicia sesión" o "Cargando"), se repinta con el estado
  // real: la lista sale al instante desde la caché local.
  if (popoverAbierto()) renderContenido();
});

async function renderContenido() {
  const cuerpo = $('#amigos-popover-cuerpo');
  mostrarBarraCarga();
  activarFeedAmigos();

  if (!usuarioActual()) {
    if (!sesionResuelta) {
      // Firebase aún no confirma la sesión (recarga reciente): no
      // mostrar "Inicia sesión" a quien sí está logueado. La barra de
      // carga sigue visible; al resolver la sesión se repinta solo.
      cuerpo.innerHTML = '<span class="span-carga amigos-popover-login">Cargando...</span>';
      pintarBarraCarga();
      return;
    }
    cuerpo.innerHTML = `
      <span class="span-carga amigos-popover-login"><span class="amigos-popover-login-sesion">Inicia sesión</span><span class="amigos-popover-login-resto"> para ver tus amigos y chatear</span></span>`;
    cuerpo.querySelector('.amigos-popover-login')?.addEventListener('click', () => {
      cerrarPopover();
      loginConGoogle();
    });
    ocultarBarraCarga();
    return;
  }

  const uid = usuarioActual().uid;
  const ctx = detectarAnimeEnUrl();
  if (!ctx) {
    animeContexto = null;
  } else if (animeContexto?.id !== ctx.id || animeContexto?.capitulo !== ctx.capitulo
    || animeContexto?.esVer !== ctx.esVer) {
    const enCache = leerAnimeCacheLocal(ctx.id);
    const slugBonito = ctx.id.replaceAll('-', ' ');
    animeContexto = {
      id: ctx.id,
      titulo: enCache?.titulo || slugBonito.charAt(0).toUpperCase() + slugBonito.slice(1),
      portada: enCache?.portada || '',
      generos: enCache?.generos || [],
      esVer: ctx.esVer,
      capitulo: ctx.capitulo
    };
  }

  const cache = leerCacheAmigos(uid);
  if (!cache.length) {
    cuerpo.innerHTML = '<span class="span-carga amigos-popover-login">Cargando...</span>';
  }

  const pAmigos = listarAmigos();
  const pPendientes = refrescarBadgeAmigos();
  const pAnime = obtenerAnimeContextual();

  try {
    if (cache.length) {
      amigosCache = cache;
      sincronizarEstadosAmigos(cache.map(a => a.uid));
      // Pinta al instante con el contador cacheado; el count real de
      // solicitudes (getCountFromServer) puede tardar en redes lentas
      // y no debe bloquear la lista.
      pintarContenido(solicitudesPend);
      pPendientes.then(p => pintarContenido(p)).catch(() => {});
    }

    try {
      amigosCache = await pAmigos;
      amigosCargados = true;
      guardarCacheAmigos(uid, amigosCache);
      sincronizarEstadosAmigos(amigosCache.map(a => a.uid));
    } catch (e) {
      console.error('Error cargando amigos:', e);
      amigosCargados = true;
      if (!cache.length) {
        cuerpo.innerHTML = '<p class="amigos-popover-vacio">No se pudieron cargar tus amigos.</p>';
        return;
      }
    }

    pintarContenido(await pPendientes.catch(() => solicitudesPend));
    animeContexto = await pAnime;
  } finally {
    ocultarBarraCarga();
  }
}

export function abrirPopoverAmigos() {
  cerrarNotificacion();
  if (!popover) construirPopover();
  if (swipeTimeoutGlobal) { clearTimeout(swipeTimeoutGlobal); swipeTimeoutGlobal = null; }
  popover.style.transition = '';
  popover.style.transform = '';
  popover.classList.add('show');
  mostrarFondoHoja(cerrarPopover);
  posicionarPopover();
  renderContenido();
  if (usuarioActual() && 'Notification' in window && Notification.permission === 'default') {
    activarNotificacionesPush().catch(() => {});
  }
}

export function alternarPopoverAmigos() {
  if (!popover) construirPopover();
  const abierto = popoverAbierto();
  if (abierto) {
    cerrarPopover();
  } else {
    abrirPopoverAmigos();
  }
}

// ---------- Invitación por enlace (?invita=<uid>) ----------
//
// Quien comparte un enlace (WhatsApp / copiar) lleva su uid en ?invita=.
// Si la URL trae el parámetro el modal aparece siempre, las veces que
// haga falta. sessionStorage solo sirve de puente para el flujo
// "iniciar sesión y añadir" (el login recarga la página).

const CLAVE_INVITACION_SS = 'azInvitaPendiente';
const CLAVE_INVITACION_NOMBRE_SS = 'azInvitaNombre';
const CLAVE_INVITACION_FOTO_SS = 'azInvitaFoto';
const CLAVE_INVITACION_AUTO_SS = 'azInvitaAutoAgregar';
const invitacionesVistas = new Set();
let invitacionEnCurso = null;
let modalInvitacion = null;
let invitacionPagina = null;

// Captura al evaluar el módulo: el router SPA puede reescribir la URL
// (p. ej. ?invita=uid solo → ?Ultimos-Episodios) antes de que Auth
// resuelva. Vive solo en memoria: una recarga limpia vuelve a empezar
// sin invitación, como debe ser.
try {
  // index.js (carga antes) puede reescribir la URL con replaceState antes de
  // que este módulo se evalúe; la entrada de navegación conserva la URL
  // original que el usuario abrió.
  const urlOriginal = performance.getEntriesByType('navigation')[0]?.name || location.href;
  const paramsIniciales = new URLSearchParams(new URL(urlOriginal).search);
  const invitaInicial = paramsIniciales.get('invita');
  if (invitaInicial) {
    invitacionPagina = {
      uid: invitaInicial,
      nombre: (paramsIniciales.get('invitaNombre') || '').slice(0, 40),
      foto: (paramsIniciales.get('invitaFoto') || '').slice(0, 900)
    };
  }
} catch {}

function uidInvitacion() {
  const deUrl = new URLSearchParams(location.search).get('invita');
  if (deUrl) return deUrl;
  if (invitacionPagina?.uid) return invitacionPagina.uid;
  // El stash de sessionStorage solo cuenta con sesión: es el puente del
  // login, no una forma de repetir el modal en cada visita.
  if (usuarioActual()) {
    try { return sessionStorage.getItem(CLAVE_INVITACION_SS) || null; } catch {}
  }
  return null;
}

function nombreInvitacion() {
  if (invitacionPagina?.nombre) return invitacionPagina.nombre;
  try { return sessionStorage.getItem(CLAVE_INVITACION_NOMBRE_SS) || ''; } catch { return ''; }
}

function fotoInvitacion() {
  if (invitacionPagina?.foto) return invitacionPagina.foto;
  try { return sessionStorage.getItem(CLAVE_INVITACION_FOTO_SS) || ''; } catch { return ''; }
}

function limpiarParametroInvita() {
  const params = new URLSearchParams(location.search);
  if (!params.has('invita') && !params.has('invitaNombre') && !params.has('invitaFoto')) return;
  params.delete('invita');
  params.delete('invitaNombre');
  params.delete('invitaFoto');
  const qs = params.toString();
  history.replaceState(null, '', `${location.pathname}${qs ? `?${qs}` : ''}${location.hash}`);
}

function olvidarInvitacion() {
  try {
    sessionStorage.removeItem(CLAVE_INVITACION_SS);
    sessionStorage.removeItem(CLAVE_INVITACION_NOMBRE_SS);
    sessionStorage.removeItem(CLAVE_INVITACION_FOTO_SS);
    sessionStorage.removeItem(CLAVE_INVITACION_AUTO_SS);
  } catch {}
}

function cerrarModalInvitacion() {
  modalInvitacion?.remove();
  modalInvitacion = null;
  document.removeEventListener('keydown', alPulsarEscapeInvitacion);
}

function alPulsarEscapeInvitacion(e) {
  if (e.key === 'Escape') cerrarModalInvitacion();
}

function hrefAnimeInvitacion(anime) {
  return anime.esVer
    ? `/?ver=${encodeURIComponent(anime.id)}${anime.capitulo != null ? `&episode=${anime.capitulo}` : ''}`
    : `/?anime=${encodeURIComponent(anime.id)}`;
}

function mostrarModalInvitacion(uidRemitente, perfil, anime, logueado) {
  cerrarModalInvitacion();

  const nombre = perfil?.nombre || nombreInvitacion() || 'Un usuario de AniZen';
  const foto = perfil?.foto || fotoInvitacion() || '';
  const modal = document.createElement('div');
  modal.className = 'invita-modal';
  modal.dataset.uid = uidRemitente;
  modal.innerHTML = `
    <div class="invita-fondo"></div>
    <div class="invita-caja" role="dialog" aria-modal="true">
      <button type="button" class="invita-cerrar" aria-label="Cerrar">×</button>
      <div class="invita-cabeza">
        ${avatarHtml(foto)}
        <div class="invita-cabeza-info">
          <strong>${escaparHtml(nombre)}</strong>
          <span>te ha invitado a AniZen</span>
        </div>
      </div>
      ${anime ? `
      <a class="invita-anime" href="${hrefAnimeInvitacion(anime)}">
        ${anime.portada ? `<img src="${escaparHtml(anime.portada)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <div class="invita-anime-info">
          <strong>${escaparHtml(anime.titulo)}</strong>
          ${anime.capitulo != null ? `<small>EP ${escaparHtml(anime.capitulo)}</small>` : ''}
        </div>
      </a>` : ''}
      <p>${anime
        ? `${escaparHtml(nombre)} te ha sugerido este anime. ${logueado ? 'Añádel@ como amigo para compartir episodios, recomendaciones y chatear.' : 'Inicia sesión y añádel@ para compartir episodios, recomendaciones y chatear.'}`
        : `${escaparHtml(nombre)} quiere agregarte como amigo para que compartan animes, episodios y recomendaciones.`}</p>
      <div class="invita-botones">
        <button type="button" class="invita-ignorar">Ignorar</button>
        <button type="button" class="invita-agregar">${logueado ? 'Agregar' : 'Iniciar sesión y añadir'}</button>
      </div>
    </div>`;

  const cerrar = () => cerrarModalInvitacion();
  modal.querySelector('.invita-fondo').addEventListener('click', cerrar);
  modal.querySelector('.invita-cerrar').addEventListener('click', cerrar);
  modal.querySelector('.invita-ignorar').addEventListener('click', cerrar);
  modal.querySelector('.invita-anime')?.addEventListener('click', cerrar);

  const btnAgregar = modal.querySelector('.invita-agregar');
  btnAgregar.addEventListener('click', async () => {
    if (!logueado) {
      // El uid queda en sessionStorage: tras el login (reload) el modal
      // reaparece con el botón "Agregar". La marca auto-agregar hace que
      // la solicitud se envíe sola sin volver a mostrar el modal.
      try { sessionStorage.setItem(CLAVE_INVITACION_AUTO_SS, '1'); } catch {}
      modalInvitacion = null;
      modal.remove();
      document.removeEventListener('keydown', alPulsarEscapeInvitacion);
      loginConGoogle();
      return;
    }
    btnAgregar.disabled = true;
    modal.querySelector('.invita-ignorar').disabled = true;
    try {
      const resultado = await enviarSolicitudAMigo(uidRemitente);
      olvidarInvitacion();
      cerrar();
      mostrarPildora(resultado?.mensaje || 'Solicitud enviada', 'success');
      refrescarBadgeAmigos();
    } catch (e) {
      console.error('[Invita] No se pudo enviar la solicitud:', e);
      mostrarPildora('No se pudo agregar', 'error');
      btnAgregar.disabled = false;
      modal.querySelector('.invita-ignorar').disabled = false;
    }
  });

  document.body.appendChild(modal);
  modalInvitacion = modal;
  document.addEventListener('keydown', alPulsarEscapeInvitacion);
}

async function procesarInvitacion() {
  const user = usuarioActual();
  let uidRemitente = uidInvitacion();

  if (!uidRemitente) return;

  // El enlace puede llevar el código de amigo (AZ-XXXXXX) en vez del
  // uid: se resuelve aquí, una sola vez, y todo lo demás trabaja con uid.
  if (/^az-/i.test(uidRemitente)) {
    uidRemitente = await resolverUidPorCodigoAmigo(uidRemitente).catch(() => null);
    if (!uidRemitente) {
      limpiarParametroInvita();
      olvidarInvitacion();
      mostrarPildora('El enlace de invitación no es válido', 'error');
      return;
    }
  }

  if (user && uidRemitente === user.uid) {
    limpiarParametroInvita();
    olvidarInvitacion();
    mostrarPildora('Este enlace de invitación es tuyo');
    return;
  }
  // Si el usuario pulsó "Iniciar sesión y añadir", la solicitud se envía
  // sola tras el login, sin volver a mostrar el modal. Va antes del chequeo
  // de vistas: onAuthStateChanged puede disparar antes del reload del
  // login y debe consumirse la marca aquí.
  if (user) {
    let autoAgregar = false;
    try {
      autoAgregar = sessionStorage.getItem(CLAVE_INVITACION_AUTO_SS) === '1';
      if (autoAgregar) sessionStorage.removeItem(CLAVE_INVITACION_AUTO_SS);
    } catch {}
    if (autoAgregar) {
      try {
        const resultado = await enviarSolicitudAMigo(uidRemitente);
        olvidarInvitacion();
        mostrarPildora(resultado?.mensaje || 'Solicitud enviada', 'success');
        refrescarBadgeAmigos();
      } catch (e) {
        console.error('[Invita] No se pudo enviar la solicitud:', e);
        mostrarPildora('No se pudo agregar', 'error');
      }
      return;
    }
  }

  if (invitacionesVistas.has(uidRemitente)) {
    limpiarParametroInvita();
    return;
  }
  invitacionesVistas.add(uidRemitente);
  const paramsPrevios = new URLSearchParams(location.search);
  const nombreUrl = paramsPrevios.get('invitaNombre');
  const fotoUrl = paramsPrevios.get('invitaFoto');
  limpiarParametroInvita();
  // Sin sesión el uid/nombre/foto quedan en sessionStorage para retomarlos
  // tras el login (que recarga la página). Es el único uso del stash:
  // con sesión no se guarda nada y recargar sin el enlace no repite el modal.
  if (!user) {
    try {
      sessionStorage.setItem(CLAVE_INVITACION_SS, uidRemitente);
      const nom = invitacionPagina?.nombre || nombreUrl;
      const fot = invitacionPagina?.foto || fotoUrl;
      if (nom) sessionStorage.setItem(CLAVE_INVITACION_NOMBRE_SS, nom);
      if (fot) sessionStorage.setItem(CLAVE_INVITACION_FOTO_SS, fot);
      // Si se llega aquí sin sesión es que el login anterior no se
      // completó: cualquier marca auto-agregar vieja ya no aplica.
      try { sessionStorage.removeItem(CLAVE_INVITACION_AUTO_SS); } catch {}
    } catch {}
  }

  if (invitacionEnCurso) return invitacionEnCurso;
  invitacionEnCurso = (async () => {
    try {
      const [perfil, anime] = await Promise.all([
        obtenerPerfilPublico(uidRemitente).catch(() => null),
        detectarAnimeEnUrl() ? obtenerAnimeContextual().catch(() => null) : Promise.resolve(null)
      ]);
      mostrarModalInvitacion(uidRemitente, perfil, anime, Boolean(user));
      // Con sesión el stash del login ya cumplió su función: se consume
      // para que una recarga limpia no vuelva a mostrar el modal.
      if (user) olvidarInvitacion();
    } catch (e) {
      console.warn('[Invita] No se pudo procesar la invitación:', e);
      invitacionesVistas.delete(uidRemitente);
    } finally {
      invitacionEnCurso = null;
    }
  })();
  return invitacionEnCurso;
}

// El service worker avisa por postMessage cuando se toca una notificación
// con la app ya abierta, para abrir el chat sin recargar la página.
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    const data = event.data || {};
    if (data.tipo === 'ABRIR_CHAT' && typeof data.url === 'string') {
      if (window.__spaNav) window.__spaNav(data.url);
      else location.href = data.url;
    }
  });
}

// --- Preview flotante del anime que un amigo está viendo ---
// Tarjeta fija al body (los contenedores tienen overflow y la recortarían).
// Delegada por documento: funciona en el popover y en la lista del chat.
let previewActividadEl = null;
let previewActividadTimer = null;
let previewActividadAncla = null;

function obtenerPreviewActividad() {
  if (!previewActividadEl) {
    previewActividadEl = document.createElement('a');
    previewActividadEl.className = 'actividad-preview';
    previewActividadEl.href = '#';
    previewActividadEl.innerHTML = `
      <div class="ap-cover"><img alt="" loading="lazy" decoding="async"></div>
      <div class="ap-info">
        <strong class="ap-titulo"></strong>
        <span class="ap-cap"></span>
      </div>`;
    document.body.appendChild(previewActividadEl);
    previewActividadEl.addEventListener('pointerenter', () => clearTimeout(previewActividadTimer));
    previewActividadEl.addEventListener('pointerleave', () => {
      if (puedeHacerHover) ocultarPreviewActividad();
    });
  }
  return previewActividadEl;
}

function mostrarPreviewActividad(ancla) {
  const card = obtenerPreviewActividad();
  clearTimeout(previewActividadTimer);
  card.href = ancla.href;
  card.querySelector('img').src = ancla.dataset.previewPortada || '';
  card.querySelector('.ap-titulo').textContent = ancla.dataset.previewTitulo || '';
  const cap = ancla.dataset.previewCap;
  card.querySelector('.ap-cap').textContent = cap !== '' && cap != null ? `Ep ${cap}` : '';
  card.classList.add('visible');

  const rect = ancla.getBoundingClientRect();
  const w = card.offsetWidth;
  const h = card.offsetHeight;
  let left = rect.left + rect.width / 2 - w / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
  // Preferir arriba del texto; si no cabe, debajo.
  let top = rect.top - h - 8;
  if (top < 8) top = rect.bottom + 8;
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
  previewActividadAncla = ancla;
}

function ocultarPreviewActividad() {
  clearTimeout(previewActividadTimer);
  previewActividadTimer = setTimeout(() => {
    previewActividadEl?.classList.remove('visible');
    previewActividadAncla = null;
  }, 120);
}

// Solo dispositivos con hover real (mouse/trackpad): en táctil el tap
// navegaría directo y un preview aparecer/desaparecer sería un flash.
const puedeHacerHover = window.matchMedia('(hover: hover) and (pointer: fine)').matches;
document.addEventListener('pointerover', (e) => {
  if (!puedeHacerHover) return;
  const ancla = e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]');
  if (!ancla) return;
  if (ancla === previewActividadAncla && previewActividadEl?.classList.contains('visible')) return;
  previewActividadTimer = setTimeout(() => mostrarPreviewActividad(ancla), 250);
});

document.addEventListener('pointerout', (e) => {
  if (!puedeHacerHover) return;
  const ancla = e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]');
  if (ancla && !ancla.contains(e.relatedTarget)) ocultarPreviewActividad();
});

document.addEventListener('focusin', (e) => {
  if (!puedeHacerHover) return;
  const ancla = e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]');
  if (ancla) mostrarPreviewActividad(ancla);
});

document.addEventListener('focusout', (e) => {
  if (!puedeHacerHover) return;
  if (e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]')) ocultarPreviewActividad();
});

// Long-press en móvil muestra el preview y lo mantiene; el click que
// sigue al soltar el dedo no debe navegar ni cerrarlo.
let pressTimer = null;
let pressStartX = 0;
let pressStartY = 0;
let suppressClickTrasLongPress = false;

document.addEventListener('touchstart', (e) => {
  const ancla = e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]');
  clearTimeout(pressTimer);
  if (!ancla) return;
  pressStartX = e.touches[0].clientX;
  pressStartY = e.touches[0].clientY;
  pressTimer = setTimeout(() => {
    suppressClickTrasLongPress = true;
    mostrarPreviewActividad(ancla);
  }, 450);
}, { passive: true });

['touchend', 'touchcancel'].forEach(ev => {
  document.addEventListener(ev, () => clearTimeout(pressTimer), { passive: true });
});
// Solo cancela el long-press si el dedo se mueve de verdad (>10px);
// el jitter natural del pulgar no debe impedir que salga el preview.
document.addEventListener('touchmove', (e) => {
  if (!pressTimer) return;
  const dx = e.touches[0].clientX - pressStartX;
  const dy = e.touches[0].clientY - pressStartY;
  if (dx * dx + dy * dy > 100) clearTimeout(pressTimer);
}, { passive: true });

// Android dispara contextmenu en el long-press: bloquea el menú nativo
// y muestra el preview (iOS no emite contextmenu, lo cubre el timer).
document.addEventListener('contextmenu', (e) => {
  const ancla = e.target.closest?.('.amigo-actividad.viendo[data-preview-portada]');
  if (!ancla) return;
  e.preventDefault();
  suppressClickTrasLongPress = true;
  mostrarPreviewActividad(ancla);
});

// Click en captura: si viene del long-press se traga (el preview queda);
// cualquier otro tap fuera de la tarjeta la cierra.
document.addEventListener('click', (e) => {
  if (suppressClickTrasLongPress) {
    suppressClickTrasLongPress = false;
    e.preventDefault();
    e.stopPropagation();
    return;
  }
  ocultarPreviewActividad();
}, true);

window.addEventListener('scroll', ocultarPreviewActividad, { capture: true, passive: true });
window.addEventListener('resize', ocultarPreviewActividad);

function init() {
  const btn = $('#btn-amigos');
  if (!btn) return;

  btn.addEventListener('click', (e) => {
    e.preventDefault();
    alternarPopoverAmigos();
  });

  // Se cierra con cualquier click (dentro o fuera del popover): los
  // enlaces internos navegan por SPA sin recargar, así que sin esto el
  // popover quedaba abierto sobre la página destino. La única excepción
  // es el propio botón, que alterna abrir/cerrar en su propio listener.
  document.addEventListener('click', (e) => {
    if (!popoverAbierto()) return;
    if (e.target === btn || btn.contains(e.target)) return;
    cerrarPopover();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      cerrarPopover();
      cerrarNotificacion();
    }
  });

  window.addEventListener('scroll', (e) => {
    if (!popoverAbierto()) return;
    if (e.target instanceof Element && popover.contains(e.target)) return;
    cerrarPopover();
  }, { capture: true, passive: true });

  window.addEventListener('seccionchange', cerrarPopover);

  window.addEventListener('resize', () => {
    if (popoverAbierto()) posicionarPopover();
    posicionarNotificacion();
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}
