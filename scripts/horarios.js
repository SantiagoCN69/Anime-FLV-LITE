import { observerAnimeCards } from './utils.js';

let scheduleData = [];
let currentDay = '';
let eventsBound = false;

const API_URL = 'https://backend-animeflv-lite.onrender.com/api/schedule';
const CACHE_KEY = 'cache-horarios';
const DIAS_SEMANA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const DOM = {
  buttons: document.getElementById('day-buttons'),
  search: document.getElementById('search-input'),
  clear: document.getElementById('search-clear'),
  grid: document.getElementById('anime-grid'),
  summary: document.getElementById('schedule-summary'),
  selectedDay: document.getElementById('selected-day'),
  visibleCount: document.getElementById('visible-count')
};

const getTodayName = () => DIAS_SEMANA[new Date().getDay()];

const escapeHtml = (value = '') => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;');

const getAnimeId = (anime, titleText) => {
  if (anime.id) return anime.id;
  if (anime.url) return anime.url.replace(/\/$/, '').split('/').pop();
  if (anime.cover) {
    return anime.cover.replace(/\/$/, '').split('/').pop().replace(/\.[^/.]+$/, '');
  }
  return titleText.toLowerCase().trim().replace(/[\s\W-]+/g, '-');
};

// Función auxiliar para convertir "Hace X minutos/horas" o número de episodio a un peso comparable
const parseTimeWeight = (timeAgo = '', episode = '') => {
  const text = timeAgo.toLowerCase();
  let weight = 0;

  if (text.includes('minuto')) {
    const match = text.match(/\d+/);
    weight = match ? parseInt(match[0], 10) : 1;
  } else if (text.includes('hora')) {
    const match = text.match(/\d+/);
    weight = (match ? parseInt(match[0], 10) : 1) * 60;
  } else if (text.includes('día') || text.includes('ayer')) {
    const match = text.match(/\d+/);
    weight = (match ? parseInt(match[0], 10) : 1) * 1440;
  } else {
    weight = 999999; // Los más antiguos o sin tiempo definido van al final
  }

  return weight;
};

// Función para ordenar los animes: del más reciente al más antiguo
const ordenarAnimesRecientes = (animes) => {
  return animes.sort((a, b) => {
    const weightA = parseTimeWeight(a.time_ago, a.last_episode);
    const weightB = parseTimeWeight(b.time_ago, b.last_episode);
    
    // Menor peso de tiempo transcurrido (hace menos tiempo) significa que salió más reciente -> va arriba
    if (weightA !== weightB) {
      return weightA - weightB;
    }
    
    // Criterio de respaldo: si tienen el mismo tiempo, ordenar por número de episodio descendente (EP más alto arriba)
    const epA = parseInt(a.last_episode, 10) || 0;
    const epB = parseInt(b.last_episode, 10) || 0;
    return epB - epA;
  });
};

const crearHorarioCard = (anime) => {
  const titleText = anime.title || 'Título desconocido';
  const cover = anime.cover || 'img/loading.png';
  const id = getAnimeId(anime, titleText);
  const timeAgo = anime.time_ago || '';
  const type = anime.type || '';
  const episode = anime.last_episode || '';
  const esPendiente = /ayer|d[ií]a|semana|mes/i.test(timeAgo);

  const card = document.createElement('a');
  card.className = 'anime-card anime-card-schedule';
  card.href = `/anime?id=${encodeURIComponent(id)}`;
  card.id = `anime-${id}`;
  card.dataset.id = id;
  card.dataset.title = titleText.toLowerCase();

  card.innerHTML = `
    <div class="container-img">
      <img src="${escapeHtml(cover)}" class="cover" alt="${escapeHtml(titleText)}" loading="lazy" decoding="async">
    </div>
    <div class="schedule-info">
      <div class="schedule-top">
        <strong>${escapeHtml(titleText)}</strong>
        ${type ? `<span class="schedule-status">${escapeHtml(type)}</span>` : ''}
      </div>
      <div class="schedule-meta">
        <div class="schedule-ep-group">
          ${episode ? `<span class="schedule-ep">EP ${escapeHtml(episode)}</span>` : ''}
          ${esPendiente ? '<span class="badge-pendiente">Pendiente</span>' : ''}
        </div>
        ${timeAgo ? `<span class="schedule-time">${escapeHtml(timeAgo)}</span>` : ''}
      </div>
    </div>
  `;

  return card;
};

const updateScheduleHeader = () => {
  if (DOM.summary) {
    const total = scheduleData.reduce((acc, d) => acc + d.animes.length, 0);
    const dias = scheduleData.length;
    DOM.summary.textContent = `${total} ${total === 1 ? 'estreno' : 'estrenos'} programados en ${dias} ${dias === 1 ? 'día' : 'días'}.`;
  }
  if (DOM.selectedDay && !DOM.selectedDay.dataset.searching) {
    DOM.selectedDay.textContent = currentDay || '—';
  }
};

const renderButtons = () => {
  if (!DOM.buttons) return;
  DOM.buttons.innerHTML = '';
  const hoy = getTodayName();

  scheduleData.forEach(item => {
    const isToday = item.day.toLowerCase() === hoy.toLowerCase();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn-day ${item.day === currentDay ? 'active' : ''}`;
    btn.dataset.day = item.day;
    btn.setAttribute('aria-pressed', item.day === currentDay ? 'true' : 'false');

    const dayText = document.createElement('span');
    dayText.className = 'day-name';
    dayText.textContent = item.day;

    const countBadge = document.createElement('span');
    countBadge.className = 'anime-count';
    countBadge.textContent = `${item.animes.length} animes`;

    const meta = document.createElement('span');
    meta.className = 'day-meta';
    meta.appendChild(countBadge);

    if (isToday) {
      const hoyBadge = document.createElement('span');
      hoyBadge.className = 'day-hoy';
      hoyBadge.textContent = 'HOY';
      meta.appendChild(hoyBadge);
    }

    btn.appendChild(dayText);
    btn.appendChild(meta);

    btn.addEventListener('click', () => {
      currentDay = item.day;
      if (DOM.search) DOM.search.value = '';
      applyFilter();
      btn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    });

    DOM.buttons.appendChild(btn);
  });

  updateScheduleHeader();

  // Scroll al botón activo en el contenedor con scroll
  const activeBtn = DOM.buttons.querySelector('.btn-day.active');
  if (activeBtn) {
    activeBtn.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  }
};

const renderInitialGrid = () => {
  if (!DOM.grid) return;
  DOM.grid.innerHTML = '';

  const fragment = document.createDocumentFragment();
  const query = DOM.search ? DOM.search.value.trim().toLowerCase() : '';
  const cards = [];

  scheduleData.forEach(d => {
    d.animes.forEach(a => {
      const card = crearHorarioCard(a);
      card.dataset.day = d.day;

      const isVisible = query === ''
        ? d.day === currentDay
        : (card.dataset.title || '').includes(query);

      if (!isVisible) {
        card.style.display = 'none';
      } else {
        cards.push(card);
      }

      fragment.appendChild(card);
    });
  });

  const noResults = document.createElement('p');
  noResults.id = 'no-results-message';
  noResults.className = 'schedule-empty';
  noResults.setAttribute('role', 'status');
  noResults.setAttribute('aria-live', 'polite');
  noResults.hidden = true;
  noResults.textContent = 'No se encontraron resultados con ese nombre.';
  fragment.appendChild(noResults);

  DOM.grid.appendChild(fragment);

  if (typeof observerAnimeCards === 'function') {
    observerAnimeCards(cards);
  }
};

const applyFilter = (filterText = '') => {
  const query = filterText.trim().toLowerCase();
  const cards = DOM.grid.querySelectorAll('.anime-card');
  const noResultsMessage = document.getElementById('no-results-message');
  let visibleCount = 0;
  const visibleCards = [];

  cards.forEach(card => {
    const visible = query === ''
      ? card.dataset.day === currentDay
      : (card.dataset.title || '').includes(query);

    card.style.display = visible ? '' : 'none';
    if (visible) {
      visibleCount++;
      visibleCards.push(card);
    }
  });

  // Observar solo las tarjetas visibles
  if (typeof observerAnimeCards === 'function') {
    observerAnimeCards(visibleCards);
  }

  document.querySelectorAll('.btn-day').forEach(b => {
    const active = query === '' && b.dataset.day === currentDay;
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });

  if (noResultsMessage) {
    noResultsMessage.hidden = visibleCount !== 0;
    noResultsMessage.textContent = query
      ? 'No se encontraron resultados con ese nombre.'
      : 'No hay estrenos programados para este día.';
  }

  if (DOM.clear) {
    DOM.clear.hidden = !query;
  }

  if (DOM.visibleCount) {
    DOM.visibleCount.textContent = query
      ? `${visibleCount} ${visibleCount === 1 ? 'resultado' : 'resultados'}`
      : `${visibleCount} ${visibleCount === 1 ? 'título' : 'títulos'}`;
  }

  if (DOM.selectedDay) {
    DOM.selectedDay.dataset.searching = query ? 'true' : '';
    DOM.selectedDay.textContent = query
      ? `Resultados para “${filterText.trim()}”`
      : (currentDay || '—');
  }
};

const processData = (data, isInitial = false) => {
  // Ordenar los animes de cada día para que los más recientes salgan primero
  scheduleData = data.map(item => ({
    ...item,
    animes: ordenarAnimesRecientes([...item.animes])
  }));

  if (scheduleData.length > 0) {
    if (!currentDay) {
      const hoy = getTodayName();
      const existeHoy = scheduleData.some(d => d.day.toLowerCase() === hoy.toLowerCase());
      currentDay = existeHoy 
        ? scheduleData.find(d => d.day.toLowerCase() === hoy.toLowerCase()).day 
        : scheduleData[0].day;
    }
    
    renderButtons();
    renderInitialGrid();

    if (!eventsBound && DOM.search) {
      DOM.search.addEventListener('input', (e) => {
        applyFilter(e.target.value);
        if (DOM.clear) DOM.clear.hidden = e.target.value.trim() === '';
      });
      if (DOM.clear) {
        DOM.clear.addEventListener('click', () => {
          DOM.search.value = '';
          DOM.clear.hidden = true;
          applyFilter('');
          DOM.search.focus();
        });
      }
      eventsBound = true;
    }

    applyFilter(DOM.search ? DOM.search.value : '');
  }
};

const init = async () => {
  const cachedString = localStorage.getItem(CACHE_KEY);

  if (cachedString) {
    try {
      const parsedCache = JSON.parse(cachedString);
      processData(parsedCache, true);
    } catch (e) {
      console.error("Error leyendo la caché, limpiando...", e);
      localStorage.removeItem(CACHE_KEY);
    }
  }

  try {
    const response = await fetch(API_URL);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);

    const rawData = await response.json();
    const cleanData = rawData.filter(d => d.day !== "Buscar anime" && d.animes && d.animes.length > 0);
    const apiString = JSON.stringify(cleanData);

    if (apiString !== cachedString) {
      localStorage.setItem(CACHE_KEY, apiString);
      processData(cleanData, !cachedString);
    }
  } catch (error) {
    console.error("Error de conexión al cargar la API de horarios:", error);
    if (!scheduleData.length && DOM.grid) {
      DOM.grid.innerHTML = '<p class="schedule-empty" role="alert">No se pudo cargar la programación. Revisa tu conexión e inténtalo de nuevo.</p>';
      if (DOM.summary) DOM.summary.textContent = 'No se pudo cargar la programación.';
    }
  }
};

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init);
} else {
  init();
}