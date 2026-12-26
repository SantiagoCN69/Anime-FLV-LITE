const header = document.querySelector('header');
const sidebar = document.querySelector('.sidebar');
const indexpagination = document.querySelector('#indexpagination');
const scrollOffset = 30;

const handleScroll = () => {
  const shouldScroll = window.scrollY > scrollOffset && !document.body.classList.contains('animaciones-off');
  header?.classList.toggle('scrolled', shouldScroll);
  sidebar?.classList.toggle('scrolled', shouldScroll);
  indexpagination?.classList.toggle('scrolled', shouldScroll);
};

window.addEventListener('load', handleScroll);

let ticking = false;
window.addEventListener('scroll', () => {
  if (ticking) return;
  ticking = true;
  requestAnimationFrame(() => {
    handleScroll();
    ticking = false;
  });
}, { passive: true });

export function observerAnimeCards(target) {
  const marcar = (card) => {
    if (card instanceof Element) card.classList.add('show');
  };

  if (!target) {
    document.querySelectorAll('.anime-card:not(.show)').forEach(marcar);
    return;
  }

  if (target instanceof Element) {
    marcar(target);
    return;
  }

  target.forEach?.(marcar);
}

export function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function setMetaTag(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

// ---------- Helpers de amigos (compartidos por la página /amigos y el
// popover del header) ----------

export function avatarHtml(foto) {
  return `<img src="${escapeHtml(foto || 'icons/user.svg')}" alt="" loading="lazy" onerror="this.src='icons/user.svg'">`;
}

export function avatarConEstadoHtml(foto, online) {
  return `
    <span class="amigo-avatar-wrap">
      ${avatarHtml(foto)}
      <span class="estado-punto${online ? ' online' : ''}" aria-hidden="true"></span>
    </span>`;
}

export function claveCacheAmigos(uid) {
  return `azAmigosCache:${uid || 'anon'}`;
}

export function leerCacheAmigos(uid) {
  try {
    const data = JSON.parse(localStorage.getItem(claveCacheAmigos(uid)));
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export function guardarCacheAmigos(uid, lista) {
  try {
    const minimo = lista.map(a => ({ uid: a.uid, nombre: a.nombre, foto: a.foto, codigo: a.codigo }));
    localStorage.setItem(claveCacheAmigos(uid), JSON.stringify(minimo));
  } catch {}
}

// La bandeja llega por suscripción en cada archivo: se pasa como parámetro
// para que el helper sea puro y compartible.
export function ordenarAmigosPorReciente(lista, bandeja) {
  return [...lista].sort((a, b) => {
    const tsA = bandeja?.get(a.uid)?.actualizado || 0;
    const tsB = bandeja?.get(b.uid)?.actualizado || 0;
    return tsB - tsA;
  });
}

// ---------- Paginación y grids de listado ----------
// Compartidos por directorioav1, directoriojk y populares.

// Centra en el scroll el botón .active de una barra de paginación.
// Versión con getBoundingClientRect (robusta ante transforms/escala).
export function centrarBotonActivo(contenedor) {
  const activo = contenedor?.querySelector('.page-button.active, button.active');
  if (!activo) return;
  requestAnimationFrame(() => {
    const left =
      activo.getBoundingClientRect().left -
      contenedor.getBoundingClientRect().left +
      contenedor.scrollLeft -
      (contenedor.clientWidth - activo.offsetWidth) / 2;
    contenedor.scrollTo({ left, behavior: 'smooth' });
  });
}

// Flechas laterales (.pagination-wrapper > .scroll-btn) de una barra de
// paginación: se ocultan cuando no hay botones y hacen scroll de una
// tarjeta. El MutationObserver recalcula al repintar la paginación.
export function vincularBotonesPaginacion(paginacionEl) {
  const wrapper = paginacionEl?.closest('.pagination-wrapper');
  if (!paginacionEl || !wrapper) return;
  const actualizar = () => {
    const hayPaginas = !!paginacionEl.children.length;
    wrapper.querySelectorAll('.scroll-btn').forEach(btn => {
      btn.hidden = !hayPaginas;
    });
  };
  ['prev', 'next'].forEach(dir => {
    const btn = wrapper.querySelector(`.paginacion-scroll-${dir}`);
    if (btn) btn.onclick = () => scrollFilaUnaTarjeta(paginacionEl, dir);
  });
  new MutationObserver(actualizar).observe(paginacionEl, { childList: true });
  actualizar();
}

// Renderiza una grilla de anime-cards con estado vacío y reveal
// (observerAnimeCards). `opcionesCard` se reenvía a crearAnimeCard
// (p. ej. { variant: 'jk' }); `vacioHtml` permite variar el markup.
export function renderizarGridAnimes(contenedor, animes, { opcionesCard = {}, vacioHtml = null } = {}) {
  if (!contenedor) return;
  contenedor.innerHTML = '';
  if (!animes || animes.length === 0) {
    contenedor.innerHTML = vacioHtml || '<span class="span-carga">No se encontraron resultados</span>';
    return;
  }
  const cards = [];
  animes.forEach(anime => {
    const card = crearAnimeCard(anime, opcionesCard);
    if (card) {
      card.classList.add('card-entrar');
      contenedor.appendChild(card);
      cards.push(card);
    }
  });
  observerAnimeCards(cards);
}

function normalizarEstado(estado) {
  if (!estado) return null;
  const norm = estado.toLowerCase().trim();
  if (norm.includes('emisión') || norm.includes('emision') || norm.includes('currently') || norm.startsWith('en ')) {
    return { tipo: 'emision', icon: 'circle-blue.svg', texto: 'En emisión' };
  }
  if (norm.includes('estrenar') || norm.includes('proximamente') || norm.includes('próximamente') || norm.startsWith('por ')) {
    return { tipo: 'proximamente', icon: 'circle-yellow.svg', texto: 'Próximamente' };
  }
  return { tipo: 'finalizado', icon: 'circle.svg', texto: 'Finalizado' };
}

// Icono de play compartido por las tarjetas (badges y "Continuar viendo").
// Inline para heredar currentColor; el CSS decide tamaño/color/hover.
export const PLAY_ICON_SVG = `<svg class="play-icon" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor" aria-hidden="true"><path d="M16.6582 9.28638C18.098 10.1862 18.8178 10.6361 19.0647 11.2122C19.2803 11.7152 19.2803 12.2847 19.0647 12.7878C18.8178 13.3638 18.098 13.8137 16.6582 14.7136L9.896 18.94C8.29805 19.9387 7.49907 20.4381 6.83973 20.385C6.26501 20.3388 5.73818 20.0469 5.3944 19.584C5 19.053 5 18.1108 5 16.2264V7.77357C5 5.88919 5 4.94701 5.3944 4.41598C5.73818 3.9531 6.26501 3.66111 6.83973 3.6149C7.49907 3.5619 8.29805 4.06126 9.896 5.05998L16.6582 9.28638Z"/></svg>`;

export function crearAnimeCard(anime, opciones = {}) {
  const { episodioUrl = null, variant = 'default', onClick = null } = opciones;

  const rawTitle = anime.title || anime.titulo || anime.name || 'Título desconocido';
  const safeTitle = escapeHtml(rawTitle);

  let id = anime.id;
  if (!id && anime.url) id = anime.url.replace(/\/$/, '').split('/').pop();
  if (!id && anime.cover) id = anime.cover.replace(/\/$/, '').split('/').pop().replace(/\.[^/.]+$/, '');
  if (!id) id = rawTitle.toLowerCase().trim().replace(/[\s\W-]+/g, '-');

  const coverImage = escapeHtml(anime.cover || anime.image || anime.portada || anime.images?.webp?.image_url || '/img/loading.png');
  const rawRating = parseFloat((anime.score ?? anime.rating)?.toString().split(/\s+/)[0]);
  const type = anime.type;
  const episodio = anime.episodio || anime.last_episode;
  const estadoInfo = normalizarEstado(anime.estado || anime.status);
  const esProximamente = estadoInfo?.tipo === 'proximamente';

  const chapterHtml = (episodio && !esProximamente) ? `<span class="chapter">EP ${escapeHtml(episodio)}</span>` : '';
  // MAL manda el conteo de episodios como "type" ("12 EPS"): se muestra
  // con el estilo de capítulo, no como tipo de anime.
  const esConteoEps = typeof type === 'string' && /^(\d+|\?)\s*eps$/i.test(type.trim());
  const typeHtml = (type && type.toLowerCase() !== 'desconocido' && !(esProximamente && esConteoEps))
    ? (esConteoEps
      ? `<span class="chapter">${escapeHtml(type)}</span>`
      : `<span class="type">${escapeHtml(type)}</span>`)
    : '';

  let estadoHtml = '';
  if (estadoInfo) {
    estadoHtml = `<span class="estado"><img src="/icons/${estadoInfo.icon}" alt="">${estadoInfo.texto}</span>`;
  } else if (episodioUrl) {
    estadoHtml = `<span class="estado">Episodio ${escapeHtml(episodioUrl)}</span>`;
  }

  let ratingHtml = '';
  if (!esProximamente && !Number.isNaN(rawRating) && rawRating > 0) {
    const formattedRating = Math.round(rawRating * 10) / 10;
    const displayRating = anime.score ? `${formattedRating}/10` : `${formattedRating}`;
    ratingHtml = `<span class="rating"><img src="/icons/star.svg" alt="Calificación">${displayRating}</span>`;
  }

  // SVG inline (no <img>) para que herede currentColor y tome el color del tema.
  const playIconHtml = PLAY_ICON_SVG;
  const badgesHtml = (typeHtml || chapterHtml || estadoHtml || ratingHtml)
    ? `
    <div class="card-badges">
      ${typeHtml}
      ${chapterHtml}
      ${estadoHtml}
      ${ratingHtml}
      ${playIconHtml}
    </div>`
    : '';
  // Sin badges la fila se oculta y el play vuelve a flotar sobre la portada.
  const playEnPortadaHtml = badgesHtml ? '' : playIconHtml;

  let bodyHtml = `<strong>${safeTitle}</strong>${badgesHtml}`;
  if (variant === 'schedule') {
    const timeText = escapeHtml(anime.time_ago || 'Sin última hora de emisión');
    bodyHtml = `<div class="content" data-time_ago="${timeText}"><strong>${safeTitle}</strong></div>${badgesHtml}`;
  } else if (variant === 'jk') {
    const safeSynopsis = escapeHtml(anime.synopsis || '');
    bodyHtml = `<div class="content"><strong>${safeTitle}</strong><p class="card-synopsis">${safeSynopsis}</p>${badgesHtml}</div>`;
  }

  const card = document.createElement('a');
  card.className = `anime-card ${variant === 'schedule' ? 'anime-card-schedule' : ''} ${variant === 'jk' ? 'anime-card-jk' : ''}`.trim();
  card.dataset.id = String(id);
  if (anime.day) card.dataset.day = anime.day;

  if (!esProximamente) {
    card.href = episodioUrl ? `/?ver=${encodeURIComponent(id)}&episode=${encodeURIComponent(episodioUrl)}` : `/?anime=${encodeURIComponent(id)}`;
    card.setAttribute('aria-label', episodioUrl ? `Ver ${rawTitle} episodio ${episodioUrl}` : `Ver ${rawTitle}`);
  } else {
    card.classList.add('sin-link');
  }

  card.innerHTML = `
    <div class="container-img">
      <img src="${coverImage}" class="cover" alt="${safeTitle}" loading="lazy" decoding="async">
      ${playEnPortadaHtml}
    </div>
    ${bodyHtml}
  `;

  // Las tarjetas que ya apuntan a /ver (episodioUrl) se marcan para que el
  // play-icon conserve la animación de hover; el resto solo muestra el icono.
  if (episodioUrl) card.classList.add('ver-directo');

  // El icono de play es un atajo: clic directo al episodio 1 (o al episodio
  // de la tarjeta) sin pasar por la ficha del anime.
  const playIcon = card.querySelector('.play-icon');
  if (playIcon && !esProximamente) {
    playIcon.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ep = episodioUrl || 1;
      window.location.href = `/?ver=${encodeURIComponent(id)}&episode=${encodeURIComponent(ep)}`;
    });
  }

  card.addEventListener('click', (e) => {
    if (esProximamente) {
      e.preventDefault();
      return;
    }
    if (onClick) onClick(anime);
  });

  return card;
}

function scrollSnapPorTarjeta(container, dir, horizontal) {
  const cards = Array.from(container.children);
  if (!cards.length) return;

  const containerRect = container.getBoundingClientRect();
  const scrollActual = horizontal ? container.scrollLeft : container.scrollTop;
  const vista = horizontal ? container.clientWidth : container.clientHeight;
  const maxScroll = Math.max(0, (horizontal ? container.scrollWidth : container.scrollHeight) - vista);

  const posiciones = cards.map((card) => {
    const rect = card.getBoundingClientRect();
    const inicio = horizontal
      ? rect.left - containerRect.left + scrollActual
      : rect.top - containerRect.top + scrollActual;
    const tam = horizontal ? rect.width : rect.height;
    return { inicio: Math.round(inicio), fin: Math.round(inicio + tam) };
  });

  const irA = (pos) => container.scrollTo(
    horizontal ? { left: pos, behavior: 'smooth' } : { top: pos, behavior: 'smooth' }
  );

  if (dir === 'next') {
    const cortada = posiciones.find((p) => p.fin > scrollActual + vista + 1);
    if (cortada) {
      const destino = Math.min(cortada.inicio, maxScroll);
      if (destino > scrollActual + 1) irA(destino);
    }
    return;
  }

  if (scrollActual <= 0) return;

  // Retrocede ~una vista (simétrico a "next"): la última tarjeta que
  // empezaría antes del borde izquierdo menos el ancho visible.
  const objetivo = scrollActual - vista;
  const destinoPrev = [...posiciones]
    .reverse()
    .find((p) => p.inicio <= objetivo + 1);

  irA(destinoPrev ? Math.max(0, destinoPrev.inicio) : 0);
}

export function scrollFilaUnaTarjeta(container, dir) {
  scrollSnapPorTarjeta(container, dir, true);
}

export function scrollContenedorUnaTarjeta(container, dir) {
  const horizontal = getComputedStyle(container).flexDirection === 'row';
  scrollSnapPorTarjeta(container, dir, horizontal);
}

export function attachWheelScrollHorizontal(element, condicion = () => true) {
  if (!element) return;
  element.addEventListener('wheel', (evento) => {
    if (evento.deltaY === 0 || Math.abs(evento.deltaX) > Math.abs(evento.deltaY) || !condicion()) return;

    const maxScroll = element.scrollWidth - element.clientWidth;
    const puede = evento.deltaY > 0
      ? element.scrollLeft < maxScroll - 1
      : element.scrollLeft > 0;
    if (!puede) return;

    evento.preventDefault();
    element.scrollLeft += evento.deltaY;
  }, { passive: false });
}

let pillTimer = null;
let pillRemoveTimer = null;

export function mostrarPildora(mensaje, tipo = 'default', onClick = null, duracion = 3000) {
  clearTimeout(pillTimer);
  clearTimeout(pillRemoveTimer);
  document.querySelector('.pildora')?.remove();

  const pill = document.createElement('div');
  pill.id = 'pildora-temporal';
  pill.className = `pildora pildora-${tipo}`;
  pill.textContent = mensaje;

  if (onClick) {
    pill.classList.add('clicable');
    pill.onclick = () => {
      clearTimeout(pillTimer);
      clearTimeout(pillRemoveTimer);
      pill.remove();
      onClick();
    };
  }

  document.body.appendChild(pill);

  pillTimer = setTimeout(() => {
    pill.classList.add('saliendo');
    pillRemoveTimer = setTimeout(() => pill.remove(), 400);
  }, duracion);
}

// Fondo tenue compartido por las hojas (.hoja): popover de amigos,
// picker del chat y menú contextual de tarjetas. Es un solo elemento;
// cada panel lo muestra al abrirse (mostrando su callback de cierre) y
// lo oculta al cerrarse. Con `contenedor` se ancla dentro de ese
// elemento (position:absolute) en vez de fixed en body — lo usa el
// picker, que vive dentro de .chat-activo.
let fondoHojaEl = null;
let fondoHojaTimer = null;

export function mostrarFondoHoja(onCerrar, contenedor = null) {
  if (!fondoHojaEl) {
    fondoHojaEl = document.createElement('div');
    fondoHojaEl.className = 'hoja-fondo hidden';
    document.body.appendChild(fondoHojaEl);
  }
  const destino = contenedor || document.body;
  if (fondoHojaEl.parentElement !== destino) destino.appendChild(fondoHojaEl);
  fondoHojaEl.classList.toggle('hoja-fondo-anclada', !!contenedor);

  clearTimeout(fondoHojaTimer);
  fondoHojaEl.onclick = typeof onCerrar === 'function' ? onCerrar : null;
  fondoHojaEl.classList.remove('hidden');
  requestAnimationFrame(() => fondoHojaEl.classList.add('visible'));
}

export function ocultarFondoHoja() {
  if (!fondoHojaEl) return;
  fondoHojaEl.classList.remove('visible');
  fondoHojaEl.onclick = null;
  clearTimeout(fondoHojaTimer);
  fondoHojaTimer = setTimeout(() => fondoHojaEl.classList.add('hidden'), 260);
}

let pillSwipeStart = null;
document.addEventListener('pointerdown', (e) => {
  const pill = e.target.closest?.('.pildora');
  pillSwipeStart = pill ? { el: pill, x: e.clientX, y: e.clientY } : null;
});

document.addEventListener('pointerup', (e) => {
  if (!pillSwipeStart) return;
  const { el, x, y } = pillSwipeStart;
  pillSwipeStart = null;

  if (!el.isConnected) return;
  const dx = e.clientX - x;
  const dy = e.clientY - y;
  if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy)) return;

  clearTimeout(pillTimer);
  clearTimeout(pillRemoveTimer);
  el.style.setProperty('--desliz-x', dx > 0 ? '140px' : '-140px');
  el.style.setProperty('--desliz-y', '0px');
  el.classList.add('deslizando');
  pillRemoveTimer = setTimeout(() => el.remove(), 400);
});

document.addEventListener('pointercancel', () => { pillSwipeStart = null; });

// --- Estado de los carruseles con botones laterales (.scroll-carousel) ---
// La pista scrolleable es el primer hijo directo que no sea un .scroll-btn.
// Se marca el wrapper con .is-at-start / .is-at-end para ocultar el botón
// (y el degradado) del lado que ya no tiene recorrido.
function pistaDeCarrusel(wrapper) {
  return wrapper.querySelector(':scope > :not(.scroll-btn)');
}

export function actualizarEstadoScrollCarousel(wrapper) {
  const pista = pistaDeCarrusel(wrapper);
  if (!pista) return;

  const horizontal = getComputedStyle(pista).flexDirection === 'row';
  const pos = horizontal ? pista.scrollLeft : pista.scrollTop;
  const vista = horizontal ? pista.clientWidth : pista.clientHeight;
  const total = horizontal ? pista.scrollWidth : pista.scrollHeight;

  wrapper.classList.toggle('is-at-start', pos <= 1);
  wrapper.classList.toggle('is-at-end', pos + vista >= total - 1);
}

export function sincronizarScrollCarousels() {
  document.querySelectorAll('.scroll-carousel').forEach(actualizarEstadoScrollCarousel);
}

(() => {
  let raf = 0;
  const programarSincronizacion = () => {
    if (raf) return;
    raf = requestAnimationFrame(() => {
      raf = 0;
      sincronizarScrollCarousels();
    });
  };

  // scroll no burbujea: se escucha en fase de captura para detectar la
  // pista que se movió dentro de cada .scroll-carousel.
  document.addEventListener('scroll', (evento) => {
    const pista = evento.target;
    if (!(pista instanceof Element)) return;
    const wrapper = pista.closest('.scroll-carousel');
    if (wrapper && pista.parentElement === wrapper) {
      actualizarEstadoScrollCarousel(wrapper);
    }
  }, true);

  window.addEventListener('resize', programarSincronizacion);
  window.addEventListener('load', programarSincronizacion);

  // Las cards llegan por JS después del parseo: cada mutación reprograma
  // el cálculo de los extremos (agrupado por rAF).
  new MutationObserver(programarSincronizacion)
    .observe(document.documentElement, { childList: true, subtree: true });

  programarSincronizacion();
})();