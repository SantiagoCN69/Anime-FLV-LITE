// Genera sitemap.xml con todas las fichas de anime indexables.
// Uso: node scripts/generate-sitemap.mjs
// Requiere Node 18+ (fetch nativo). Regenerar periódicamente.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const SITE = 'https://ani.zenlite.workers.dev';
const API = 'https://backend-animeflv-lite.onrender.com/api/browse';
// Mismo orden que usa el directorio (catálogo estable).
const PARAMS_API = 'source=animeav1&order=default';
// Cuántas páginas recorrer. 0 = todas. Para solo las recientes:
// 20 páginas ≈ 400 animes (las primeras 20 del catálogo).
const MAX_PAGINAS = 0;
const SALIDA = join(dirname(fileURLToPath(import.meta.url)), '..', 'sitemap.xml');

// URLs estáticas que ya estaban en el sitemap.
const ESTATICAS = [
  { loc: '/', priority: '1.0', changefreq: 'daily' },
  { loc: '/index.html', priority: '1.0', changefreq: 'daily' },
  { loc: '/directorioav1.html', priority: '0.8', changefreq: 'weekly' },
  { loc: '/directoriojk.html', priority: '0.8', changefreq: 'weekly' },
  { loc: '/horarios.html', priority: '0.8', changefreq: 'weekly' },
  { loc: '/populares.html', priority: '0.8', changefreq: 'weekly' },
];

const hoy = new Date().toISOString().slice(0, 10);
const slugs = new Set();

let pagina = 1;
let paginasTotales = 1;

while (pagina <= paginasTotales && (MAX_PAGINAS === 0 || pagina <= MAX_PAGINAS)) {
  const res = await fetch(`${API}?${PARAMS_API}&page=${pagina}`);
  if (!res.ok) throw new Error(`Página ${pagina}: HTTP ${res.status}`);
  const data = await res.json();

  paginasTotales = Number(data.PaginasTotales || 1);
  const animes = Array.isArray(data.animes) ? data.animes : [];

  for (const anime of animes) {
    // El slug del sitio es el último segmento de la URL de origen,
    // igual que hace crearAnimeCard() en utils.js.
    let slug = '';
    if (anime.url) slug = anime.url.replace(/\/$/, '').split('/').pop();
    if (!slug && anime.cover) slug = anime.cover.replace(/\/$/, '').split('/').pop().replace(/\.[^/.]+$/, '');
    if (!slug && (anime.title || anime.titulo)) {
      slug = String(anime.title || anime.titulo).toLowerCase().trim().replace(/[\s\W-]+/g, '-');
    }
    if (slug) slugs.add(slug);
  }

  console.log(`Página ${pagina}/${paginasTotales} (${animes.length} animes)`);
  pagina++;
}

const urls = [
  ...ESTATICAS.map(u => ({ loc: u.loc, priority: u.priority, changefreq: u.changefreq })),
  ...[...slugs].sort().map(slug => ({
    loc: `/anime?id=${encodeURIComponent(slug)}`,
    priority: '0.7',
    changefreq: 'weekly',
  })),
];

const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${SITE}${u.loc}</loc>
    <lastmod>${hoy}</lastmod>
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>
`;

writeFileSync(SALIDA, xml, 'utf8');
console.log(`\n${urls.length} URLs escritas en ${SALIDA} (${slugs.size} fichas de anime)`);
