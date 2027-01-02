// Importaciones de Firebase y otras dependencias
import { onAuthStateChanged } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-auth.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/11.8.0/firebase-firestore.js";
import { auth, db } from "./firebase-login.js";
import { observerAnimeCards, crearAnimeCard, attachWheelScrollHorizontal, scrollFilaUnaTarjeta } from "./utils.js";
import { fetchIAResponse, parseAnimeNamesFromResponse, resolveAnimeByName, buildCustomSearchAnimePrompt, buildFavoritesAnimePrompt } from "./ai-recommendations.js";

let userid = null;
const busquedaUrl = new URLSearchParams(window.location.search).get('q')?.trim();

(async () => {
    // Cargar caché inicial
    const cache = obtenerCacheAnimes();
    if (cache) {
        const contenedor = document.getElementById('recomendaciones-favoritos');
        if (contenedor) {
            const fragment = document.createDocumentFragment();
            const cards = [];
            cache.animes.forEach(anime => {
                const card = crearAnimeCard(anime);
                fragment.appendChild(card);
                cards.push(card);
            });
            contenedor.innerHTML = '';
            contenedor.appendChild(fragment);
            observerAnimeCards(cards);
        }
    }

    // Manejo de estado de autenticación
    onAuthStateChanged(auth, (user) => {
        const botonGenerar = document.getElementById("generar-nuevas");
        if (user) {
            userid = user.uid;
            obtenerFavoritosUsuario();
            if (botonGenerar) {
                botonGenerar.disabled = false;
                botonGenerar.style.opacity = '1';
            }
        } else {
            userid = null;
            if (botonGenerar) {
                botonGenerar.disabled = true;
                botonGenerar.style.opacity = '0.5';
                botonGenerar.style.cursor = 'not-allowed';
                const texto = document.getElementById("textbtngenerarfav");
                texto.textContent = "Inicia sesión para generar";
            }
        }
    });

    // Generar una búsqueda inicial. Si la URL trae ?q=, se prioriza esa búsqueda.
    setTimeout(() => {
        const btnGenerarPersonalizadas = document.getElementById("generar-personalizadas");
        if (btnGenerarPersonalizadas && !busquedaUrl) {
            btnGenerarPersonalizadas.click();
        }
    }, 500);
})()

// Funciones para manejar el caché de animes
function guardarCacheAnimes(animes) {
    limpiarCacheAnimes();
    
    const cache = JSON.stringify({
        animes: animes.slice(0, 5),
        timestamp: Date.now()
    });
    localStorage.setItem('cache_animes', cache);
    
    const contenedor = document.getElementById('recomendaciones-favoritos');
    if (contenedor) {
        const fragment = document.createDocumentFragment();
        const cards = [];
        animes.slice(0, 5).forEach(anime => {
            const card = crearAnimeCard(anime);
            fragment.appendChild(card);
            cards.push(card);
        });
        contenedor.innerHTML = '';
        contenedor.appendChild(fragment);
        observerAnimeCards(cards);
    }
}

function obtenerCacheAnimes() {
    try {
        const cache = localStorage.getItem('cache_animes');
        return cache ? JSON.parse(cache) : null;
    } catch (error) {
        console.warn('La caché de recomendaciones no es válida y será descartada.', error);
        limpiarCacheAnimes();
        return null;
    }
}

function limpiarCacheAnimes() {
    localStorage.removeItem('cache_animes');
}

// Función para obtener los favoritos del usuario
async function obtenerFavoritosUsuario() {
    try {
        if (!userid) return [];

        const favoritosRef = doc(db, `usuarios/${userid}/favoritos/lista`);
        const favoritosDoc = await getDoc(favoritosRef);
        if (!favoritosDoc.exists() || !favoritosDoc.data().animes || favoritosDoc.data().animes.length === 0) {
            return [];
        }

        const titulosFavoritos = favoritosDoc.data().animes;
        
        if (!titulosFavoritos || titulosFavoritos.length === 0) {
            return [];
        }

        const favoritosMezclados = titulosFavoritos
            .map(titulo => ({
                titulo,
                sort: Math.random()
            }))
            .sort((a, b) => a.sort - b.sort)
            .map(({ titulo }) => ({
                titulo,
                id: titulo.toLowerCase().replace(/\s+/g, '-')
            }))
            .slice(0, 5);

        return favoritosMezclados;
    } catch (error) {
        console.error('Error al obtener favoritos:', error);
        return [];
    }
}

async function obtenerAnimesVistos() {
    try {
        if (!userid) return [];

        const estadosRef = doc(db, `usuarios/${userid}/estados/visto`);
        const estadosDoc = await getDoc(estadosRef);
        
        if (!estadosDoc.exists() || !Array.isArray(estadosDoc.data().animes)) {
            return [];
        }

        // Los ids ya son slugs kebab-case (formato que usa el prompt de la IA),
        // no hace falta resolver cada anime en datos-animes.
        return estadosDoc.data().animes;
        
    } catch (error) {
        console.error('Error al obtener animes vistos:', error);
        return [];
    }
}

// Estado "Generando...": limpia el contenedor, pinta 5 tarjetas de carga
// y arranca el contador. Devuelve el elemento del botón y un stop() para
// el intervalo, que debe llamarse siempre al terminar (éxito o error).
function iniciarEstadoGenerando({ contenedorId, textoBtnId, contadorId }) {
    const texto = document.getElementById(textoBtnId);
    texto.innerHTML = `Generando... <span id="${contadorId}">99s</span>`;

    const contador = document.getElementById(contadorId);
    const contenedor = document.getElementById(contenedorId);
    if (contenedor) {
        contenedor.innerHTML = '';
        for (let i = 0; i < 5; i++) {
            const cardCarga = document.createElement('div');
            cardCarga.className = 'anime-card show carga generando Recomendaciones-card';
            cardCarga.innerHTML = `
                <div class="container-img"></div>
                <strong></strong>
            `;
            contenedor.appendChild(cardCarga);
        }
    }

    let count = 99;
    const interval = setInterval(() => {
      count--;
      if (contador) contador.textContent = count + 's';

      if (count <= 0) {
        clearInterval(interval);
        if (typeof initLoading !== "undefined") initLoading.remove();
      }
    }, 220);

    return { texto, detener: () => clearInterval(interval) };
}

// Evento Generar Nuevas (Con el input extra añadido)
const btnGenerarNuevas = document.getElementById("generar-nuevas");
if (btnGenerarNuevas) {
    btnGenerarNuevas.addEventListener("click", async () => {
        const inputFiltro = document.getElementById("filtro-extra");
        const filtroExtra = inputFiltro ? inputFiltro.value.trim() : "";

        const { texto, detener } = iniciarEstadoGenerando({
            contenedorId: 'recomendaciones-favoritos',
            textoBtnId: 'textbtngenerarfav',
            contadorId: 'contador1'
        });

        const [favoritos, vistos] = await Promise.all([
            obtenerFavoritosUsuario(),
            obtenerAnimesVistos()
        ]);
        const cacheActual = obtenerCacheAnimes();

        if (favoritos.length === 0) {
            texto.textContent = "No hay favoritos";
            detener();
            return;
        }

        const nombresFavoritos = favoritos.map(f => f.titulo || f.id);
        const animesCache = cacheActual?.animes || [];
        const nombresCache = animesCache.map(a => a.title || a.id);
        const nombresVistos = vistos;

        const titulosAExcluir = [...new Set([...nombresCache, ...nombresVistos])];

        // Construir el prompt usando la función especializada
        const prompt = buildFavoritesAnimePrompt(nombresFavoritos, titulosAExcluir, filtroExtra);

        // Esperamos a que la IA responda para luego limpiar
        await enviarPrompt(prompt, "favoritos");

        // Limpiar el contador y el input de especificaciones extra
        detener();
        if (inputFiltro) {
            inputFiltro.value = "";
        }
    });
}


// Agregar evento para detectar Enter en el input de búsqueda personalizada
const inputBusqueda = document.getElementById("busqueda-personalizada");
if(inputBusqueda) {
    inputBusqueda.addEventListener("keypress", function(event) {
        if (event.key === "Enter") {
            event.preventDefault();
            document.getElementById("generar-personalizadas").click();
        }
    });
}

// Generar personalizadas
const btnGenerarPersonalizadas = document.getElementById("generar-personalizadas");
if (btnGenerarPersonalizadas) {
    btnGenerarPersonalizadas.addEventListener("click", async () => {
        const { texto, detener } = iniciarEstadoGenerando({
            contenedorId: 'recomendaciones-personalizadas',
            textoBtnId: 'textbtngenerarpersonalizada',
            contadorId: 'contador2'
        });

        const busquedaPersonalizada = document.getElementById("busqueda-personalizada")?.value?.trim() || "";
        const cacheActual = obtenerCacheAnimes();

        if (busquedaPersonalizada.length === 0) {
            texto.textContent = "No hay busqueda personalizada";
            detener();
            return;
        }

        const animesCache2 = cacheActual?.animes || [];
        const nombresCache2 = animesCache2.map(a => a.title || a.id);

        const prompt = buildCustomSearchAnimePrompt(busquedaPersonalizada, nombresCache2);
        await enviarPrompt(prompt, "personalizadas");
        detener();
    });
}

// Si la URL trae ?q=..., usarla como búsqueda inicial. No se dispara la búsqueda
// aleatoria del arranque, así se evita una doble carga y dos llamadas a la IA.
if (busquedaUrl && btnGenerarPersonalizadas) {
    const input = document.getElementById("busqueda-personalizada");
    if (input) input.value = busquedaUrl;
    btnGenerarPersonalizadas.click();
}

async function enviarPrompt(prompt, seccion) {
    const seccionesValidas = ["favoritos", "personalizadas"];
    if (!seccionesValidas.includes(seccion)) {
        console.error('Sección no válida:', seccion);
        return;
    }

    try {
        const respuesta = await fetchIAResponse(prompt);
        window.ultimaRespuesta = respuesta;
        await mostrarRelacionadosDesdeRespuesta(respuesta, seccion);
    } catch (error) {
        console.error('Error al enviar prompt:', error);
    }
}

async function mostrarRelacionadosDesdeRespuesta(respuesta, seccion) {
    const config = {
        favoritos: {
            contenedorId: 'recomendaciones-favoritos',
            sectionId: 'relacionados',
            textoBtnId: 'textbtngenerarfav',
            guardarEnCache: true
        },
        personalizadas: {
            contenedorId: 'recomendaciones-personalizadas',
            sectionId: 'personalizadas',
            textoBtnId: 'textbtngenerarpersonalizada',
            guardarEnCache: false
        }
    };

    const { contenedorId, sectionId, textoBtnId, guardarEnCache } = config[seccion] || {};
    if (!contenedorId) return;

    const nombres = parseAnimeNamesFromResponse(respuesta);

    const contenedor = document.getElementById(contenedorId);
    const section = document.getElementById(sectionId);

    if (!contenedor || !nombres.length) {
        if (section) section.style.display = 'none';
        return;
    }

    if (section) section.style.display = 'flex';

    const fragment = document.createDocumentFragment();
    const animesEncontrados = [];
    const cards = [];
    const idsRenderizados = new Set();

    for (const nombre of nombres) {
        const anime = await resolveAnimeByName(nombre);
        if (!anime || idsRenderizados.has(anime.id)) continue;
        idsRenderizados.add(anime.id);

        if (guardarEnCache) {
            // El guardado en datos-animes lo hace el backend al responder
            // /api/anime; aquí solo queda la caché local.
            animesEncontrados.push({
                id: anime.id,
                title: anime.title,
                cover: anime.cover || anime.portada || anime.banner || anime.image,
                score: anime.score,
                type: anime.type
            });
        }

        // Ya no le pasamos el boolean de "isLink" porque ahora siempre son links
        const card = crearAnimeCard(anime);
        fragment.appendChild(card);
        cards.push(card);
    }
    
    if (guardarEnCache && animesEncontrados.length > 0) {
        guardarCacheAnimes(animesEncontrados);
    }

    contenedor.innerHTML = '';
    contenedor.appendChild(fragment);
    observerAnimeCards(cards);
    const textoBtn = document.getElementById(textoBtnId);
    if (textoBtn) textoBtn.textContent = "Regenerar";
}

/*text random en input */
const textos = [
    "animes cortos de terror psicológico que dejen tensión real",
    "historias de romance dramático con final triste",
    "comedia absurda sin sentido para desconectar",
    "anime ecchi fuerte o romance adulto explícito",
    "tramas de bucles temporales con giro inesperado",
    "drama de preparatoria con culpa, pérdidas o rupturas",
    "fantasía clásica de reinos, espadas y magia",
    "anime de acción con coreografías fluidas y poco relleno",
    "cortos tranquilos de mascotas o animales adorables",
    "batallas shonen largas con power-ups y rivalidades",
    "romance con fantasmas, espíritus o poderes ocultos",
    "tragedia cruda donde los personajes no se salvan",
    "anime de bandas rock o indie con buena música",
    "ciencia ficción o drama existencial sobre identidad y sentido",
    "misterio bien armado con pistas desde el inicio",
    "slice of life lento para ver de noche o con café",
    "acción histórica de samuráis y duelos realistas",
    "sci-fi duro con viajes espaciales o futuros crudos",
    "espionaje, sigilo y ninjas con planes inteligentes",
    "anime con dirección artística muy cuidada y fondos detallados",
    "historias donde el antagonista tiene motivaciones comprensibles",
    "deportes competitivos con entrenamiento y partidos cerrados",
    "mechas con peso mecánico y combates tácticos",
    "isekai con reglas originales, lejos del cliché genérico",
    "thriller mental con paranoia, engaños y tensión constante",
    "viaje grupal con amistad duradera y conflictos reales",
    "terror visceral, sangre explícita y supervivencia",
    "cyberpunk de corporaciones, implantes y calles lluviosas",
    "fantasía steampunk con trenes, engranajes y vapor",
    "supervivencia tras el colapso con recursos escasos",
    "sociedad de superhumanos con peleas estratégicas",
    "personajes atrapados o compitiendo dentro de un MMO",
    "anime gastronómico donde cocinar mueve la trama",
    "música pop, audiciones y presión detrás del escenario",
    "investigación criminal con casos cerrados y deducción",
    "brotes zombi centrados en grupos humanos y moral",
    "vampiros, caza nocturna y facciones ocultas",
    "magia prohibida, pactos y costo de usar hechizos",
    "romcom tranquila para ver sin sufrir",
    "drama familiar sobre silencios, herencias o reconciliación",
    "conflictos bélicos con logística, cadenas de mando y bajas",
    "aventuras marítimas, islas, tripulaciones y motines",
    "exploración espacial, colonias y primer contacto",
    "animes centrados en torneos y brackets eliminatorios",
    "protagonista que renace conservando recuerdos de otra vida",
    "mundos con ventanas de estado, clases y farmeo",
    "combate cuerpo a cuerpo, dojos y estilos marciales",
    "horror cósmico con entidades incomprensibles y locura",
    "e-sports, torneos gamer y equipos profesionales",
    "club de misterio en secundaria resolviendo rumores",
    "fantasía oscura con política sucia y tono adulto"
];

const contenedorSugerencias = document.getElementById('lista-sugerencias');
if (contenedorSugerencias) {
    const mezclados = [...textos].sort(() => Math.random() - 0.5).slice(0, 5);
    mezclados.forEach(texto => {
        const span = document.createElement('span');
        span.className = 'sugerencia-aleatoria';
        span.textContent = texto;
        span.addEventListener('click', () => {
            document.getElementById('busqueda-personalizada').value = texto;
            document.getElementById('generar-personalizadas').click();
        });
        contenedorSugerencias.appendChild(span);
    });
}

// Toggle para mostrar/ocultar sugerencias
const btnToggleSugerencias = document.getElementById('toggle-sugerencias');
if (btnToggleSugerencias) {
    btnToggleSugerencias.addEventListener('click', () => {
        const listaSugerencias = document.getElementById('lista-sugerencias');
        if (listaSugerencias) {
            const isHidden = listaSugerencias.style.display === 'none';
            listaSugerencias.style.display = isHidden ? 'flex' : 'none';
            btnToggleSugerencias.textContent = isHidden ? 'Ocultar sugerencias' : 'Ver más sugerencias';
        }
    });
}

const random = Math.floor(Math.random() * textos.length);
const inputPersonalizado = document.getElementById("busqueda-personalizada");
if(inputPersonalizado && !busquedaUrl) {
    inputPersonalizado.value = textos[random];
}

const btnRandom = document.getElementById("text-random");
if (btnRandom) {
    btnRandom.addEventListener("click", () => {
        const random = Math.floor(Math.random() * textos.length);
        document.getElementById("busqueda-personalizada").value = textos[random];
        document.getElementById("generar-personalizadas").click();
    });
}

// Scroll horizontal: solo se captura la rueda si la fila aún puede
// desplazarse en esa dirección; en los bordes scrollea la página.
const contenedores = document.querySelectorAll(".grid-animes.Recomendaciones");
contenedores.forEach((contenedor) => attachWheelScrollHorizontal(contenedor));

// Mismo patrón que index/anime: botones del header que desplazan la fila.
document.querySelectorAll('section.personalizadas, section.favoritos').forEach(section => {
    const grid = section.querySelector('.grid-animes.Recomendaciones');
    if (!grid) return;
    ['prev', 'next'].forEach(dir => {
        const btn = section.querySelector(`.scroll-btn-${dir}`);
        if (btn) btn.onclick = () => scrollFilaUnaTarjeta(grid, dir);
    });
});
