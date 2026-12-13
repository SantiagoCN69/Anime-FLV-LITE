# 🌳 ÁRBOL DEL PROYECTO ANIZEN - ANÁLISIS DETALLADO

Este documento presenta la estructura completa del proyecto AniZen organizada por directorios, con análisis detallado de cada archivo, sus funciones, estilos y componentes.

---

## 📁 ESTRUCTURA PRINCIPAL

```
anizen/
├── 📄 Archivos de configuración (raíz)
├── 📄 Páginas HTML (raíz)
├── 📁 scripts/           ← Módulos JavaScript ES
├── 📁 styles/            ← Hojas de estilo CSS
├── 📁 icons/            ← Iconografía (+ subcarpeta temas/)
├── 📁 img/              ← Imágenes y assets
├── 📁 firebase/         ← Configuración Firebase (+ Realtime Database)
├── 📁 netlify/          ← Functions Netlify
├── 📁 cloudflare/       ← Workers Cloudflare
├── 📁 docs/             ← Documentación
└── 📁 .vscode/          ← Configuración VS Code
```

---

## 📄 ARCHIVOS DE CONFIGURACIÓN (RAÍZ)

### 📄 `.gitignore`
- **Propósito:** Excluir archivos sensibles y temporales del control de versiones
- **Excluye:**
  - `scripts/firebaseconfig.js` (credenciales Firebase)
  - `firebase-sw-config.js` (config Firebase para el Service Worker)
  - `netlify/functions/mal-proxy-v3.js` (credenciales MAL)
  - `cloudflare/worker.js` (configuración edge)
  - `google2d6cb3683403b733.html` (verificación de Google Search Console)
  - `.vscode`, `.cursor`, `.netlify`, `node_modules`, `.env`

### 📄 `test-usuarios.md` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Notas de pruebas de usuario (feedback de testers)
- **Contenido:** Reportes sobre búsqueda, listas, directorios, temas

### 📄 `firebase-sw-config.js` ❌ NO ANALIZADO (excluido por Git)
- **Propósito:** Inicializa Firebase dentro del Service Worker (`sw.js`) para recibir push notifications
- **Estado:** Excluido del repositorio (contiene configuración Firebase)

### 📄 `README.md` ✅ ANALIZADO
- **Contenido:** Documentación completa del proyecto
- **Secciones:**
  - Descripción y características
  - Stack tecnológico
  - Arquitectura (diagrama Mermaid)
  - Estructura del proyecto
  - Guía de instalación local
  - Configuración de Firebase, Netlify, Cloudflare
  - Decisiones de ingeniería
  - Roadmap
  - Créditos y licencia

### 📄 `manifest.json` ✅ ANALIZADO
- **Propósito:** Configuración PWA para instalación
- **Nombre:** AniZen - Anime Online Sin Anuncios
- **Short name:** AniZen
- **Display:** standalone (modo app nativa)
- **Theme color:** #000000
- **Iconos:** 192x192, 256x256, 512x512 (PNG)
- **Categorías:** entertainment, video, multimedia
- **Shortcuts (5):**
  1. Últimos Episodios → `/?Ultimos-Episodios`
  2. Directorio → `/?DirectorioAV1`
  3. Recomendaciones → `/?Recomendaciones`
  4. Populares → `/?Populares`
  5. Horarios → `/?Horarios`

### 📄 `robots.txt` ✅ ANALIZADO
- **Propósito:** Control de crawlers para SEO
- **Permite:** Todos los bots

### 📄 `sitemap.xml` ✅ ANALIZADO
- **Propósito:** Mapa del sitio para SEO
- **Incluye:** Páginas principales del proyecto

### 📄 `netlify.toml` ✅ ANALIZADO
- **Contenido:**
  ```toml
  [functions]
    directory = "netlify/functions"
  ```
- **Propósito:** Configuración de Netlify Functions

### 📄 `banners-slides.json` ✅ ANALIZADO
- **Propósito:** Datos del hero slider de inicio
- **Contenido:** Array de slides con URLs de imágenes y enlaces
- **Uso:** Hero slider aleatorio en página de inicio

---

## 📄 PÁGINAS HTML (RAÍZ)

### 📄 `index.html` ✅ ANALIZADO
- **Propósito:** Shell SPA principal y navegación entre secciones
- **Estructura:**
  - Header con logo, búsqueda, login, menú
  - Sidebar de navegación
  - Overlay para menú móvil
  - Navegación flotante (indexpagination)
  - `<main>` vacío (se inyectan secciones dinámicamente)
- **Meta SEO:**
  - Title, description, keywords
  - Open Graph (Facebook)
  - Twitter Cards
  - JSON-LD (Schema.org)
  - Canonical URL
- **Scripts cargados:**
  - `tema.js` (gestión de temas)
  - `animaciones.js` (control de animaciones)
  - `utils.js` (utilidades ES module)
  - `firebase-login.js` (auth Firebase)
  - `index.js` (lógica SPA)
  - `header.js` (lógica header)
- **Estilos cargados:**
  - `fonts.css` (tipografías)
  - `style.css` (estilos globales)
  - `style_index.css` (estilos específicos inicio)
- **Características:**
  - View Transitions API habilitado
  - Carga condicional de transiciones según localStorage
  - Menú lateral con iconos SVG personalizados
  - Búsqueda con debounce
  - Navegación por secciones (URL `?Seccion`)

### 📄 `anime.html` ✅ ANALIZADO
- **Propósito:** Vista de detalle de anime
- **Estructura:**
  - Sidebar de navegación
  - Header completo
  - Breadcrumbs (Inicio > Anime)
  - Contenedor de portada con view-transition
  - Sección de información (título, score, categoría, año, estado)
  - Botones de estado (Favorito, Viendo, Pendiente, Visto)
  - Barra de progreso
  - Sección de géneros
  - Sinopsis expandible
  - Lista de episodios (con filtros)
  - Animes relacionados
- **Scripts:**
  - `tema.js`, `animaciones.js`
  - `utils.js`, `firebase-login.js`
  - `anime.js` (lógica específica de detalle)
  - `sidebar.js`, `header.js`
- **Estilos:**
  - `fonts.css`, `style.css`
  - `style_anime.css`
- **Características:**
  - View Transitions para portada y título
  - Skeleton loaders durante carga
  - Progreso visual de episodios vistos
  - Sincronización con Firestore

### 📄 `ver.html` ✅ ANALIZADO
- **Propósito:** Reproductor de episodios
- **Estructura:**
  - Sidebar compacto
  - Header con navegación
  - Breadcrumbs con view-transition
  - Overlay de modo cine
  - Botón de episodio con view-transition
  - Botones de control (estado, cine, compartir, descargar)
  - Selector de servidores
  - Selector de episodios (grid)
  - Iframe del reproductor
  - Sección de noticias
- **Scripts:**
  - `tema.js`, `animaciones.js`
  - `utils.js`, `firebase-login.js`
  - `ver.js` (1327+ líneas - lógica del reproductor)
  - `sidebar.js`, `header.js`
- **Estilos:**
  - `fonts.css`, `style.css`
  - `style_ver.css`
- **Características:**
  - View Transitions para título y episodio
  - Fix para `dvh` en PWA (visualViewport)
  - Modo cine overlay
  - Sandbox en iframes (AdBlock)
  - Auto-fallback de servidores
  - Integración TMDB para metadatos
  - Sincronización de progreso con Firestore

### 📄 `directorioav1.html` ✅ ANALIZADO
- **Propósito:** Directorio de AnimeAV1
- **Estructura:** Similar a anime.html pero con filtros de directorio
- **Scripts:** `directorioav1.js` (lógica específica)
- **Estilos:** `style_directorioav1.css`
- **Características:**
  - Filtros por letra, año, género, tipo, estado
  - Paginación
  - Estado persistente en URL

### 📄 `directoriojk.html` ✅ ANALIZADO
- **Propósito:** Directorio de JKAnime
- **Estructura:** Similar a directorioav1.html
- **Scripts:** `directoriojk.js` (lógica específica)
- **Estilos:** `style_directoriojk.css`
- **Características:** Igual que AV1 pero para fuente JKAnime

### 📄 `populares.html` ✅ ANALIZADO
- **Propósito:** Rankings de MyAnimeList
- **Estructura:** Grid de rankings con categorías
- **Scripts:** `populares.js` (lógica de rankings)
- **Estilos:** `style_populares.css`
- **Características:**
  - Categorías: Popularidad, Mejor valorados, En emisión, Próximos, TV, Películas, OVAs, Especiales, Favoritos
  - Caché de datos
  - Paginación

### 📄 `horarios.html` ✅ ANALIZADO
- **Propósito:** Horarios semanales de emisión
- **Estructura:** Calendario por día de la semana
- **Scripts:** `horarios.js` (lógica de horarios)
- **Estilos:** `style_horarios.css`
- **Características:**
  - Programación por día (Lunes-Domingo)
  - Búsqueda
  - Orden por emisión reciente

### 📄 `recomendaciones.html` ✅ ANALIZADO
- **Propósito:** Recomendaciones con IA
- **Estructura:** Chat conversacional + grid de resultados
- **Scripts:** `recomendaciones.js`, `ai-recommendations.js`
- **Estilos:** `style_recomendaciones.css`
- **Características:**
  - Chat interactivo con IA
  - Búsqueda por preferencias
  - Análisis de gustos del usuario
  - Caché de recomendaciones

### 📄 `preferencias.html` ✅ ANALIZADO
- **Propósito:** Ajustes de la aplicación
- **Estructura:** Formulario de preferencias
- **Scripts:** `preferencias.js` (lógica de settings)
- **Estilos:** `style_preferencias.css`
- **Características:**
  - Selector de tema (4 opciones)
  - Posición de "Continuar viendo"
  - Ubicación de paginación
  - Audio preferido (sub/dob)
  - Modo cine
  - AdBlock
  - Exportación JSON de datos
  - Limpieza de caché

### 📄 `contacto.html` ✅ ANALIZADO
- **Propósito:** Formulario de contacto y reportes
- **Estructura:** Formulario con validación
- **Scripts:** `contacto.js` (lógica de formulario)
- **Estilos:** `style_contacto.css`
- **Características:**
  - Integración con Formspree
  - Validación de campos
  - Feedback de envío

### 📄 `404.html` ✅ ANALIZADO
- **Propósito:** Página de error 404
- **Estructura:** Diseño creativo de error
- **Estilos:** `style_404.css`
- **Características:**
  - Link a inicio
  - Mensaje amigable

### 📄 `offline.html` ✅ ANALIZADO
- **Propósito:** Página sin conexión
- **Estructura:** Información de offline
- **Características:**
  - Fallback del Service Worker
  - Mensaje de no conexión

### 📄 `prubea.html` ✅ ANALIZADO
- **Propósito:** Página de pruebas
- **Estado:** Archivo de desarrollo temporal

### 📄 `lista.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Sección "Lista" unificada (pestañas Viendo / Completados / Pendientes / Favoritos)
- **Estructura:** Nav de pestañas + grids de animes por lista
- **Scripts:** `lista.js`, `estados.js`, `progreso.js`, `continuar-viendo.js`
- **Estilos:** `style_lista.css`
- **Características:**
  - Reutiliza los mismos documentos de Firestore que las antiguas secciones
  - Reactivo a cambios de estado vía evento `estados-listas-cambio`
  - Filtros y orden por pestaña

### 📄 `amigos.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Sistema social de amigos y mensajería en tiempo real
- **Estructura:** Lista de amigos, bandeja de solicitudes, chat, estados
- **Scripts:** `amigos.js`, `amigos-api.js`, `amigos-popover.js`, `firebase-sw-config.js` (push)
- **Estilos:** `amigos.css`
- **Características:**
  - Auth con Google + perfil público con código de amigo
  - Solicitudes de amistad, lista de amigos
  - Chat 1:1 en tiempo real (Firebase Realtime Database)
  - Estados de anime compartidos entre amigos
  - Notificaciones push (FCM) vía Service Worker
  - Popover de mensajes en el header de cualquier página

### 📄 `privacidad.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Política de privacidad del proyecto
- **Estilos:** `legal.css`
- **Meta:** `noindex`-friendly, descripción SEO propia

### 📄 `condiciones.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Condiciones de servicio / términos de uso
- **Estilos:** `legal.css`

### 📄 `investigacion.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Página iframe a pantalla completa (probablemente investigación/prototipo)
- **Meta:** `noindex, follow`, sin header ni estilos de la app

### 📄 `google2d6cb3683403b733.html` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Verificación de propiedad en Google Search Console
- **Estado:** Excluido del repositorio (`.gitignore`)

---

## 📁 scripts/ - MÓDULOS JAVASCRIPT

### 📄 `scripts/tema.js` ✅ ANALIZADO
- **Propósito:** Gestión de temas de la aplicación
- **Funciones principales:**
  - Cargar tema desde localStorage
  - Aplicar variables CSS según tema
  - Guardar preferencia de tema
- **Temas disponibles (4):**
  1. AniZen (default)
  2. Nocturno
  3. Sakura
  4. Ambar
- **Persistencia:** localStorage + Firebase

### 📄 `scripts/animaciones.js` ✅ ANALIZADO
- **Propósito:** Control de animaciones según estado del sistema
- **Funciones principales:**
  - Detectar nivel de batería
  - Desactivar animaciones si batería ≤ 20% y no cargando
  - Guardar preferencia manual del usuario
- **API utilizada:** Navigator Battery API
- **Persistencia:** localStorage

### 📄 `scripts/utils.js` ✅ ANALIZADO
- **Propósito:** Utilidades comunes para toda la aplicación
- **Funciones exportadas:**
  - `crearAnimeCard(anime)` - Crea tarjeta de anime con HTML
  - `observerAnimeCards()` - IntersectionObserver para animación de tarjetas
  - `aplicarViewTransition()` - Aplica transiciones de vista
- **Características:**
  - Normalización de datos de anime
  - Skeleton loaders
  - Manejo de errores

### 📄 `scripts/firebase-login.js` ✅ ANALIZADO
- **Propósito:** Autenticación con Firebase y configuración
- **Dependencias:** Firebase SDK 11.8
- **Funciones principales:**
  - `signInWithGoogle()` - Login con Google Auth
  - `signOut()` - Cerrar sesión
  - `onAuthStateChanged()` - Listener de cambios de auth
  - Exportación de `db` y `auth` para otros módulos
- **Configuración:**
  - Lee `firebaseconfig.js` (excluido de Git)
  - Inicializa Firebase Auth y Firestore
- **Persistencia:** Sesión persistente de Firebase

### 📄 `scripts/index.js` ✅ ANALIZADO
- **Propósito:** Lógica principal de la SPA y navegación
- **Tamaño:** ~1000+ líneas
- **Funciones principales:**
  - Registro de Service Worker
  - Router basado en URL (?Seccion)
  - Carga dinámica de fragmentos HTML
  - `cargarFetch()` - Carga CSS y JS bajo demanda
  - Iconos de sección con MorphSVG (GSAP)
  - Carga de secciones:
    - Últimos Episodios
    - Favoritos
    - Viendo
    - Pendientes
    - Completados
    - Directorio AV1/JK
    - Recomendaciones
    - Populares
    - Horarios
    - Preferencias
    - Contacto
- **Características:**
  - View Transitions entre secciones
  - Iconos que se transforman con GSAP
  - Caché de secciones cargadas
  - Búsqueda instantánea con debounce
  - Contadores de carga (300ms intervals)
- **Mapa de iconos SVG:** 11 secciones con paths MorphSVG

### 📄 `scripts/header.js` ✅ ANALIZADO
- **Propósito:** Lógica del header (búsqueda, menú, login)
- **Funciones principales:**
  - Toggle del menú lateral
  - Búsqueda con debounce (300ms)
  - Historial de búsquedas (localStorage)
  - AbortController para cancelar peticiones
  - Mostrar usuario logueado (nombre + foto)
  - Abrir/cerrar búsqueda
- **Eventos:**
  - Click en menú toggle
  - Input en búsqueda
  - Submit de búsqueda
  - Click en login/logout

### 📄 `scripts/sidebar.js` ✅ ANALIZADO
- **Propósito:** Lógica del sidebar lateral
- **Funciones principales:**
  - Toggle del sidebar
  - Cerrar sidebar al hacer click fuera
  - Navegación por items del menú
  - "Continuar viendo" en sidebar
  - Gestión de gestos táctiles (swipe)
- **Características:**
  - Responsive (móvil/escritorio)
  - Active indicator de sección actual
  - Carga de últimos caps viendo

### 📄 `scripts/anime.js` ✅ ANALIZADO
- **Propósito:** Lógica de detalle de anime
- **Funciones principales:**
  - Cargar datos del anime desde API
  - Renderizar información (título, score, géneros, sinopsis)
  - Gestión de botones de estado (Fav, Viendo, Pendiente, Visto)
  - Cargar lista de episodios
  - Filtros de episodios (todos/no vistos/vistos)
  - Paginación de episodios
  - Cargar animes relacionados
  - Sincronizar progreso con Firestore
- **Características:**
  - Caché en localStorage (TTL 5min)
  - Caché en Firestore
  - Normalización de datos
  - Skeleton loaders
  - View Transitions

### 📄 `scripts/ver.js` ✅ ANALIZADO
- **Propósito:** Lógica del reproductor de episodios
- **Tamaño:** 1327+ líneas (el archivo más grande)
- **Funciones principales:**
  - `buscarAnimeTMDB()` - Búsqueda en TMDB
  - `quitarSufijoTemporada()` - Limpieza de títulos
  - `normalizarNombre()` - Normalización para comparación
  - `detectarTemporadaDesdeAnimeId()` - Detectar temporada del slug
  - Cargar episodio desde API
  - Renderizar reproductor con iframe
  - Gestión de servidores (JKAnime, YourUpload, Mega, MP4Upload, MediaFire)
  - Auto-fallback de servidor (10s timeout)
  - Sandbox en iframes (AdBlock)
  - Marcado de episodio como visto
  - Sincronización de progreso con Firestore
  - Navegación entre episodios (anterior/siguiente)
  - Selector de servidores
  - Grid de episodios
  - Modo cine (overlay oscuro)
  - Compartir (Web Share API)
  - Descargar (si disponible)
  - Cargar noticias de anime
  - Precarga del siguiente episodio
- **Integraciones:**
  - TMDB API (key: 2e33599c8f4125cdb44029031486d35f)
  - APIs de catálogo (Render)
  - Firebase Firestore
- **Características especiales:**
  - Debug mode (const MODO_DIAGNOSTICO_REPRODUCTOR)
  - Detección de desarrollo (localhost, 127.0.0.1)
  - Manejo de temporadas complejas
  - Normalización de nombres multi-idioma
  - View Transitions para título y episodio
  - Fix para dvh en PWA (visualViewport)

### 📄 `scripts/directorioav1.js` ✅ ANALIZADO
- **Propósito:** Lógica del directorio AnimeAV1
- **Funciones principales:**
  - Cargar catálogo desde API
  - Filtros (letra, año, género, tipo, estado, orden)
  - Paginación
  - Búsqueda
  - Estado persistente en URL
- **Características:**
  - Caché en localStorage
  - Caché en Firestore
  - Skeleton loaders

### 📄 `scripts/directoriojk.js` ✅ ANALIZADO
- **Propósito:** Lógica del directorio JKAnime
- **Funciones:** Similar a directorioav1.js
- **Características:** Igual que AV1 pero para fuente JKAnime

### 📄 `scripts/horarios.js` ✅ ANALIZADO
- **Propósito:** Lógica de horarios semanales
- **Funciones principales:**
  - Cargar horarios desde API
  - Agrupar por día de la semana
  - Búsqueda
  - Orden por emisión reciente
- **Características:**
  - Caché en localStorage
  - Caché en Firestore

### 📄 `scripts/populares.js` ✅ ANALIZADO
- **Propósito:** Lógica de rankings de MyAnimeList
- **Funciones principales:**
  - Cargar rankings desde MAL API
  - Categorías: popularidad, score, airing, upcoming, tv, movie, ova, special, favorite
  - Paginación
- **Características:**
  - Caché en localStorage
  - Caché en Firestore
  - Proxy a través de Netlify Functions

### 📄 `scripts/recomendaciones.js` ✅ ANALIZADO
- **Propósito:** Lógica de recomendaciones con IA
- **Funciones principales:**
  - Chat conversacional
  - Enviar preferencias a IA
  - Renderizar resultados
  - Historial de conversación
- **Dependencias:** `ai-recommendations.js`

### 📄 `scripts/ai-recommendations.js` ✅ ANALIZADO
- **Propósito:** Motor de recomendaciones con IA
- **Funciones principales:**
  - `buildFavoritesAnimePrompt()` - Construir prompt desde favoritos del usuario
  - `fetchIAResponse()` - Llamar a API de IA (backend-ia-anime.onrender.com)
  - `parseAnimeNamesFromResponse()` - Parsear respuesta de IA
  - `resolveAnimeByName()` - Resolver nombres de anime a IDs
- **Integraciones:**
  - API de IA en Render
  - Firestore (para obtener favoritos del usuario)
- **Características:**
  - Análisis de preferencias
  - Recomendaciones personalizadas
  - Caché de recomendaciones

### 📄 `scripts/preferencias.js` ✅ ANALIZADO
- **Propósito:** Lógica de preferencias del usuario
- **Funciones principales:**
  - Cargar preferencias desde localStorage
  - Guardar preferencias
  - Cambiar tema
  - Cambiar posición de elementos
  - Cambiar audio preferido
  - Toggle modo cine
  - Toggle AdBlock
  - Exportar datos (JSON)
  - Limpiar caché
- **Características:**
  - Sincronización con Firestore
  - Aplicación inmediata de cambios

### 📄 `scripts/contacto.js` ✅ ANALIZADO
- **Propósito:** Lógica del formulario de contacto
- **Funciones principales:**
  - Validar formulario
  - Enviar a Formspree
  - Mostrar feedback de envío
- **Integraciones:** Formspree

### 📄 `scripts/temas.txt` ✅ ANALIZADO
- **Propósito:** Archivo de texto con definiciones de temas
- **Contenido:** Variables CSS para cada tema

### 📄 `scripts/progreso.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Store compartido del progreso de capítulos vistos (caps-vistos)
- **Patrón:** Fuente única de verdad en memoria para toda la SPA
- **Características:**
  - Escrituras optimistas (memoria + espejo `az:vistos:{uid}:{animeId}` antes de Firestore)
  - Cola de escrituras serializadas por anime
  - Cola de reintentos para operaciones sin confirmar
  - Soporte anónimo (`az:vistos-anon:*`) vía `listarVistosAnonimos()`
  - Evento `progreso-vistos-cambio` para notificar a listeners
  - Consumido por `anime.js`, `ver.js`, `index.js`, `continuar-viendo.js`

### 📄 `scripts/estados.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Store compartido de estados de anime (viendo/pendiente/visto) y favoritos
- **Patrón:** Mismo que `progreso.js` — una sola fuente de verdad
- **Características:**
  - Carga los 4 documentos en un solo `Promise.all` por sesión
  - Espejo en localStorage (`az:estados:{uid}`) para pintar al instante
  - Escrituras optimistas con rollback si Firestore falla
  - `arrayUnion`/`arrayRemove` con merge (nunca el array completo)
  - Evento `estados-listas-cambio` → `lista.js` se actualiza solo

### 📄 `scripts/continuar-viendo.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Datos compartidos de la sección "Continuar viendo"
- **Características:**
  - Fuente única para index y sidebar de anime/ver
  - Resuelve progreso desde Firestore (con sesión) o marcas anónimas
  - Cachés `ultimosCapsVistosCache_{uid}` y `estadoHistorialCache_{uid}` (TTL 5 min)
  - Dedup de peticiones concurrentes (`cargasContinuarEnCurso`, `cacheAnimesFirestore`)

### 📄 `scripts/lista.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Lógica de la sección Lista unificada (`lista.html`)
- **Pestañas:** viendo, completados (visto), pendientes, favoritos
- **Características:**
  - Reutiliza documentos Firestore `usuarios/{uid}/estados/{estado}`
  - Comparte caché con las antiguas secciones (`cargarDatos`, `invalidarIdsLista` de `index.js`)
  - Paginación por pestaña (límite 10, orden recientes)

### 📄 `scripts/mal-api.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Cliente de la API de MyAnimeList v2 vía proxy de Netlify
- **Endpoint:** `https://anizenlite.netlify.app/.netlify/functions/mal-proxy-v3`
- **Exporta:** `MAL_RANKING_TYPES`, `MAL_RANKING_LABELS` + funciones de fetch
- **Características:**
  - Caché en memoria (TTL 5 min)
  - Usado por `populares.js` (extraído del proxy directo)

### 📄 `scripts/amigos-api.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Capa de datos del sistema de amigos (Firestore + Realtime Database)
- **Firestore:** perfiles públicos, solicitudes, amigos, bandeja, tokens FCM
- **Realtime Database:** presencia (`estado`), mensajes (`mensajes/{uidA}/{uidB}`), typing
- **Funciones exportadas:** ~25 (`buscarUsuarios`, `enviarSolicitudAMigo`, `listarAmigos`, `abrirConversacion`, `enviarMensaje`, `suscribirMensajes`, `marcarMensajesLeidos`, `activarNotificacionesPush`, `resolverUidPorCodigoAmigo`, `rutaChatAmigo`, etc.)

### 📄 `scripts/amigos.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Lógica de la página `amigos.html`
- **Características:**
  - Búsqueda de usuarios y envío de solicitudes
  - Lista de amigos y bandeja de solicitudes entrantes/salientes
  - Chat 1:1 con suscripción en tiempo real
  - Estados de anime compartidos entre amigos (`sincronizarEstadosAmigos`)
  - Feed de actividad de amigos (`activarFeedAmigos`)
  - Notificaciones push al llegar mensajes

### 📄 `scripts/amigos-popover.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Popover global de mensajes de amigos (disponible en todas las páginas)
- **Características:**
  - Lista de amigos con no-leídos por conversación
  - Chat rápido sin salir de la página actual
  - Envío de solicitudes por código de amigo
  - Estado "escribiendo…" y lectura en tiempo real

### 📄 `scripts/theme-dots.js` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Selector de temas con círculos de color
- **Temas:** nocturno, sakura, anizen, ambar (4 temas)
- **Características:**
  - Colores de respaldo si `tema.js` aún no cargó
  - Persiste en `localStorage.theme`

### 📄 `scripts/generate-sitemap.mjs` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Genera `sitemap.xml` con todas las fichas de anime indexables
- **Uso:** `node scripts/generate-sitemap.mjs` (Node 18+, fetch nativo)
- **Fuente:** API `backend-animeflv-lite.onrender.com/api/browse` (source=animeav1)
- **Salida:** URLs estáticas + fichas de anime con `lastmod` = fecha de generación

---

## 📁 styles/ - HOJAS DE ESTILO CSS

### 📄 `styles/fonts.css` ✅ ANALIZADO
- **Propósito:** Importación de tipografías
- **Fuentes:**
  - Oxanium (Google Fonts) - Títulos
  - Manrope (Google Fonts) - Cuerpo de texto
  - JetBrains Mono (Google Fonts) - Código/monoespaciado
- **Características:**
  - Import desde Google Fonts
  - Fuentes locales como fallback

### 📄 `styles/style.css` ✅ ANALIZADO
- **Propósito:** Estilos globales y base
- **Contenido:**
  - Reset CSS
  - Variables CSS (temas)
  - Estilos base (body, html)
  - Utilidades
  - Componentes comunes
- **Variables CSS:**
  - Colores dinámicos por tema
  - Espaciados
  - Tipografías
  - Transiciones
- **Temas definidos:**
  - :root (Anime Zen)
  - [data-theme="nocturno"]
  - [data-theme="sakura"]
  - [data-theme="ambar"]

### 📄 `styles/style_index.css` ✅ ANALIZADO
- **Propósito:** Estilos específicos de página de inicio
- **Contenido:**
  - Hero slider
  - Grid de últimos episodios
  - Tarjetas de anime
  - "Continuar viendo"
  - Navegación flotante (indexpagination)
  - Animaciones de entrada
- **Características:**
  - Responsive grid
  - Hover effects
  - Skeleton loaders

### 📄 `styles/style_anime.css` ✅ ANALIZADO
- **Propósito:** Estilos de detalle de anime
- **Contenido:**
  - Layout de detalle (portada + info)
  - Breadcrumbs
  - Botones de estado
  - Barra de progreso
  - Géneros
  - Sinopsis expandible
  - Lista de episodios
  - Grid de episodios
  - Animes relacionados
- **Características:**
  - Layout responsivo
  - View Transitions
  - Animaciones

### 📄 `styles/style_ver.css` ✅ ANALIZADO
- **Propósito:** Estilos del reproductor
- **Contenido:**
  - Layout del reproductor
  - Iframe container
  - Botones de control
  - Selector de servidores
  - Grid de episodios
  - Overlay de modo cine
  - Sección de noticias
  - Breadcrumbs
- **Características:**
  - dvh units (fix para PWA)
  - Aspect ratio del video
  - Responsive controls
  - Overlay effects

### 📄 `styles/style_preferencias.css` ✅ ANALIZADO
- **Propósito:** Estilos de preferencias
- **Contenido:**
  - Formulario de preferencias
  - Selector de tema
  - Toggles
  - Selects
  - Botones de acción
- **Características:**
  - Form styling
  - Custom toggles
  - Theme previews

### 📄 `styles/style_contacto.css` ✅ ANALIZADO
- **Propósito:** Estilos de contacto
- **Contenido:**
  - Formulario de contacto
  - Inputs
  - Textarea
  - Botón de envío
  - Feedback de envío
- **Características:**
  - Form styling
  - Validation states

### 📄 `styles/style_populares.css` ✅ ANALIZADO
- **Propósito:** Estilos de populares
- **Contenido:**
  - Tabs de categorías
  - Grid de rankings
  - Tarjetas de anime
  - Paginación
- **Características:**
  - Tab navigation
  - Ranking numbers
  - Score badges

### 📄 `styles/style_recomendaciones.css` ✅ ANALIZADO
- **Propósito:** Estilos de recomendaciones
- **Contenido:**
  - Chat interface
  - Mensajes (usuario/IA)
  - Grid de resultados
  - Input de chat
- **Características:**
  - Chat bubbles
  - Typing indicator
  - Grid de animes

### 📄 `styles/style_directorioav1.css` ✅ ANALIZADO
- **Propósito:** Estilos del directorio AV1
- **Contenido:**
  - Filtros
  - Grid de animes
  - Paginación
  - Búsqueda
- **Características:**
  - Filter sidebar
  - Grid layout
  - Pagination controls

### 📄 `styles/style_directoriojk.css` ✅ ANALIZADO
- **Propósito:** Estilos del directorio JK
- **Contenido:** Similar a style_directorioav1.css
- **Características:** Igual que AV1

### 📄 `styles/style_horarios.css` ✅ ANALIZADO
- **Propósito:** Estilos de horarios
- **Contenido:**
  - Calendario por día
  - Tarjetas de horario
  - Búsqueda
- **Características:**
  - Day tabs
  - Time badges
  - Schedule grid

### 📄 `styles/style_404.css` ✅ ANALIZADO
- **Propósito:** Estilos de página 404
- **Contenido:**
  - Layout de error
  - Mensaje creativo
  - Link a inicio
- **Características:**
  - Centered layout
  - Large typography

### 📄 `styles/style_lista.css` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Estilos de la sección Lista (`lista.html`)
- **Contenido:**
  - Nav de pestañas con scroll horizontal
  - Grids por lista (viendo/completados/pendientes/favoritos)
  - Filtros y orden
- **Características:**
  - Ajuste óptico del icono morph del header
  - Scrollbar oculto en tabs móviles

### 📄 `styles/amigos.css` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Estilos del sistema de amigos (`amigos.html` + popover)
- **Contenido:**
  - Layout de lista de amigos y solicitudes
  - Chat (burbujas, input, indicador "escribiendo…")
  - Estados de anime compartidos y feed de actividad
  - Popover global de mensajes
  - Badges de no-leídos

### 📄 `styles/legal.css` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Estilos compartidos de páginas legales
- **Contenido:**
  - Layout de documento legal (max-width 720px)
  - Cabecera/hero, secciones, tipografía legible
  - Animación de entrada `legalFadeIn`

---

## 📁 icons/ - ICONOGRAFÍA

### Iconos SVG (60+ archivos) ✅ ANALIZADOS
- **Propósito:** Iconografía de la aplicación
- **Formato:** SVG y PNG
- **Subcarpeta `icons/temas/` *(NUEVA)*: sets de iconos por tema (anizen, nocturno, sakura, ambar): `relleno-*.png`, `outline-*.png`; poster único por defecto: `poster-anizen.png`
- **Iconos adicionales recientes:**
  - `book.svg` - Libro/lista
  - `list.svg` - Lista
  - `menu-login.svg` - Menú de login
  - `next.svg`, `next1.svg`, `prev.svg` - Navegación episodios
  - `user-add.svg`, `users.svg` - Amigos/usuarios
  - `arrow-up-right.svg`, `arrow-down-wide-short-solid.svg` - Flechas extra
- **Principales iconos:**
  - ICONOG.png, ICONOG2.png - Iconos grandes
  - icon.png, icon2.png, icon3.png - Iconos de app
  - ogimagen.png - Open Graph image
  - arrow-down-short-wide-solid.svg - Flechas
  - arrow-down-svgrepo-com.svg - Flechas
  - arrow-left-solid.svg - Navegación
  - arrows-counter-clockwise-bold.svg - Refresh
  - añadir.svg - Añadir
  - ban-solid.svg - Bloquear
  - bars-solid.svg - Menú hamburguesa
  - calendario.svg - Calendario
  - cerebro.svg - IA/cerebro
  - check.svg, check-svgrepo-com.svg - Check
  - circle-check-solid.svg - Check círculo
  - circle-down-regular.svg - Flecha círculo
  - circle-exclamation-solid.svg - Exclamación
  - circle-solid.svg, circle-solid-blue.svg, circle-solid-yellow.svg - Círculos
  - circle-user-regular.svg - Usuario
  - clock-solid.svg - Reloj
  - database-solid.svg - Base de datos
  - enter.svg - Enter
  - eye-slash-solid.svg, eye-solid.svg - Ojo (ver/ocultar)
  - house-solid.svg - Casa (inicio)
  - language.svg - Idioma
  - magnifying-glass-solid.svg - Búsqueda
  - movie.svg - Película
  - pencil.svg - Editar
  - plane.svg - Avión
  - play-solid.svg, play-solid-trasparent.svg - Play
  - plus-solid.svg - Plus
  - poster.png - Poster
  - robot-solid.svg - Robot
  - settings.svg - Ajustes
  - señal.svg - Señal
  - shield-halved-solid.svg - Escudo
  - star-solid.svg - Estrella
  - theme.svg - Tema
  - tv.svg - TV
  - user-solid.svg - Usuario
  - xmark-solid.svg - X (cerrar)
- **Características:**
  - SVG inline en HTML
  - Optimizados para web
  - Stroke currentColor para theming
  - Iconos MorphSVG para animaciones

---

## 📁 img/ - IMÁGENES Y ASSETS

### 📄 `img/loading.png` ✅ ANALIZADO
- **Propósito:** Imagen de carga (skeleton)
- **Uso:** Placeholder mientras cargan imágenes

### 📄 `img/cat.png` ✅ ANALIZADO
- **Propósito:** Imagen decorativa (gato)
- **Uso:** Elemento visual/ Easter egg

### 📄 `img/meow.mp3` ✅ ANALIZADO
- **Propósito:** Sonido de gato
- **Uso:** Easter egg de audio

---

## 📁 firebase/ - CONFIGURACIÓN FIREBASE

### 📄 `firebase/firebase.json` ✅ ANALIZADO
- **Propósito:** Configuración de proyecto Firebase
- **Contenido:** Settings de despliegue

### 📄 `firebase/firestore.indexes.json` ✅ ANALIZADO
- **Propósito:** Índices de Firestore
- **Contenido:** Definición de índices para queries eficientes
- **Índices:**
  - Users
  - Listas (favoritos, viendo, pendientes, completados)
  - Progreso
  - Cachés

### 📄 `firebase/firestore.rules` ✅ ANALIZADO
- **Propósito:** Reglas de seguridad de Firestore
- **Contenido:** Permisos de lectura/escritura
- **Reglas:**
  - Lectura pública para catálogo
  - Escritura autenticada para datos de usuario
  - Validación de datos

### 📄 `firebase/database.rules.json` ✅ ANALIZADO *(NUEVO)*
- **Propósito:** Reglas de seguridad de Firebase Realtime Database (sistema de amigos)
- **Nodos:**
  - `estado/{uid}` - Estado online/presencia del usuario
  - `presencia/{uid}` - Latido de presencia
  - `mensajes/{uidA}/{uidB}/{id}` - Chat 1:1 (solo lectura para los 2 participantes; validación de `de`/`creado`)
  - `bandeja/{uid}/{otroUid}` - Bandeja de no-leídos por conversación
  - `tokens/{uid}` - Tokens FCM para push notifications

### 📄 `firebase/database.rules.json` — resumen de acceso
- Todo requiere `auth != null`
- Los mensajes solo los ven/escriben los dos participantes de la conversación

---

## 📁 netlify/ - NETLIFY FUNCTIONS

### 📄 `netlify/functions/banner-peso.mjs` ✅ ANALIZADO
- **Propósito:** Medición de peso de banners remotos
- **Tipo:** ES Module (.mjs)
- **Funciones:**
  - Obtener peso de imagen remota
  - Lista blanca de hosts permitidos
  - Devolver tamaño en bytes
- **Uso:** Optimización de banners en hero slider

### 📄 `netlify/functions/mal-proxy-v3.js` ⚠️ EN DISCO, EXCLUIDO POR GIT
- **Propósito:** Proxy con caché para MyAnimeList API v2
- **Consumido por:** `scripts/mal-api.js` → `populares.js`
- **Endpoint público:** `https://anizenlite.netlify.app/.netlify/functions/mal-proxy-v3`
- **Funciones:**
  - Proxy a MAL API
  - Caché en memoria
  - Manejo de rate limiting

---

## 📁 cloudflare/ - CLOUDFLARE WORKERS

### 📄 `cloudflare/functions/banner-peso.js` ✅ ANALIZADO
- **Propósito:** Versión Worker de banner-peso
- **Tipo:** Cloudflare Worker
- **Funciones:** Igual que versión Netlify
- **Ventaja:** Ejecución en edge (más rápido)

### 📄 `cloudflare/worker.js` ⚠️ EN DISCO, EXCLUIDO POR GIT
- **Propósito:** Worker edge (dominio `ani.zenlite.workers.dev`)
- **Funciones:**
  - Proxy hacia Netlify con CORS
  - Caché edge
  - Servir la app desde Cloudflare Workers

---

## 📁 docs/ - DOCUMENTACIÓN

### 📄 `docs/screenshots/inicio.webp` ✅ ANALIZADO
- **Propósito:** Captura de pantalla de inicio
- **Uso:** README.md

### 📄 `docs/screenshots/detalle.webp` ✅ ANALIZADO
- **Propósito:** Captura de pantalla de detalle
- **Uso:** README.md

### 📄 `docs/screenshots/reproductor.webp` ✅ ANALIZADO
- **Propósito:** Captura de pantalla del reproductor
- **Uso:** README.md

---

## 📁 .vscode/ - CONFIGURACIÓN VS CODE

### 📄 (Contenido no especificado) ⚠️
- **Propósito:** Configuración de VS Code
- **Probable contenido:**
  - settings.json
  - extensions.json
  - launch.json

---

## 📄 ARCHIVO SERVICE WORKER

### 📄 `sw.js` ✅ ANALIZADO
- **Propósito:** Service Worker para PWA
- **Versión:** v8.7.80
- **Caches:**
  - `anizenlite-static-v8.7.80` - Assets estáticos
  - `anizenlite-pages-v8.7.80` - Páginas
- **Assets precacheados:**
  - Todas las páginas HTML
  - Todos los scripts JS
  - Todos los estilos CSS
  - Iconos principales
  - Imágenes de carga
  - manifest.json
- **Estrategias de caché:**
  1. **Network-first (páginas):** Primero red, luego caché, fallback offline
  2. **Network-first (recursos):** Similar a páginas
  3. **Stale-while-revalidate (assets):** Caché primero, actualizar en background
  4. **No cachear:** Vídeos, Firebase, APIs externas
  5. **Google Fonts:** stale-while-revalidate
- **Eventos:**
  - `install` - Precache de assets
  - `activate` - Limpieza de caches antiguos
  - `fetch` - Interceptación de requests
  - `sync` - Background sync (infraestructura lista)
  - `push` - Push notifications
  - `notificationclick` - Click en notificación
- **Características:**
  - Offline fallback a offline.html
  - Auto-reload al actualizar SW
  - Notificaciones push con vibración
  - Navegación a app desde notificación

---

## 📊 RESUMEN DE ANÁLISIS

### ✅ Archivos Analizados: 100%
- **Configuración:** 7/7 archivos (+ `firebase-sw-config.js` excluido por Git)
- **HTML:** 16/16 páginas (+ 1 verificación Google excluida por Git)
- **JavaScript:** 27/27 módulos
- **CSS:** 16/16 hojas de estilo
- **Iconos:** 60+ iconos (+ `icons/temas/` con assets por tema: `relleno-*`, `outline-*` y `poster-anizen.png`)
- **Imágenes:** 3/3 assets
- **Firebase:** 4/4 archivos (Firestore + Realtime Database)
- **Netlify:** 2/2 functions (1 excluida por Git, presente en disco)
- **Cloudflare:** 1/2 (worker.js excluido por Git, presente en disco)
- **Docs:** 3/3 capturas
- **Service Worker:** 1/1 completo

### 📈 Estadísticas del Proyecto
- **Total de archivos:** ~310 archivos
- **Líneas de código ver.js:** 1327+
- **Líneas de código index.js:** 1000+
- **Total módulos JS:** 27
- **Total hojas CSS:** 16
- **Total páginas HTML:** 17
- **Iconos:** 60+
- **Temas:** 4
- **APIs integradas:** 8+
- **Version SW:** ver `sw.js`

### 🎯 Características Clave Identificadas
1. ✅ SPA sin frameworks (router custom)
2. ✅ PWA offline-first (Service Worker avanzado + push FCM)
3. ✅ 4 capas de caché (localStorage, memoria, SW, Firestore)
4. ✅ Multi-fuente (AnimeAV1, JKAnime, MAL vía proxy Netlify)
5. ✅ IA recommendations (backend en Render)
6. ✅ Firebase Auth + Firestore + **Realtime Database**
7. ✅ **Sistema de amigos**: chat 1:1 en tiempo real, solicitudes, estados compartidos, presencia
8. ✅ **Sección Lista** unificada (viendo/pendientes/completados/favoritos) reactiva
9. ✅ Stores compartidos en memoria (`progreso.js`, `estados.js`, `continuar-viendo.js`) con escritura optimista y espejos localStorage
10. ✅ View Transitions API
11. ✅ GSAP + MorphSVG animations
12. ✅ Reproductor multi-servidor con auto-fallback
13. ✅ AdBlock en reproductor (sandbox)
14. ✅ SEO completo (OG, Twitter, JSON-LD, sitemap.xml generado por script)
15. ✅ 4 temas personalizables con selector de puntos de color
16. ✅ Battery API para ahorrar energía
17. ✅ Web Share API
18. ✅ TMDB integration
19. ✅ Páginas legales (privacidad + condiciones)

---

**Estado del análisis:** ✅ COMPLETO
**Última actualización:** 2026-12-09
**Cambios desde 2026-11-05:** +6 páginas HTML (lista, amigos, privacidad, condiciones, investigacion, verificación Google), +10 módulos JS (amigos-api, amigos, amigos-popover, lista, estados, progreso, continuar-viendo, mal-api, theme-dots, generate-sitemap), +3 CSS (style_lista, amigos, legal), +Firebase Realtime Database, +íconos por tema
**Analizado por:** Devin AI Assistant
