(() => {
    const themes = {
        nocturno: {
            p: '#16171A',
            b: '#0B0C0E',
            t1: '#F1F2F4',
            t2: '#989CA6',
            br: 'rgba(241, 242, 244, 0.10)',
            btn: '#5B8CFF',
            btn2: '#9D6BFF',
            bgt: '241, 242, 244',
            bgti: '11, 12, 14'
        },

        sakura: {
            p: '#171516',
            b: '#0D0B0C',
            t1: '#F3F1F2',
            t2: '#A39A9E',
            br: 'rgba(243, 241, 242, 0.10)',
            btn: '#B54A6F',
            btn2: '#D470B0',
            bgt: '243, 241, 242',
            bgti: '13, 11, 12'
        },

        anizen: {
            p: '#151418',
            b: '#0B0A0D',
            t1: '#F2F1F4',
            t2: '#9E9AA6',
            br: 'rgba(242, 241, 244, 0.10)',
            btn: '#a970ff',
            btn2: '#7C9AFF',
            bgt: '242, 241, 244',
            bgti: '11, 10, 13'
        },

        ambar: {
            p: '#141718',
            b: '#0C0E0F',
            t1: '#F1F0EC',
            t2: '#A39E98',
            br: 'rgba(241, 240, 236, 0.10)',
            btn: '#EF6254',
            btn2: '#4DC9A8',
            bgt: '241, 240, 236',
            bgti: '12, 14, 15'
        }
    };

    const DEFAULT_THEME = 'anizen';

    const applyTheme = t => {
        const clave = themes[t] ? t : DEFAULT_THEME;
        const theme = themes[clave];
        if (!theme) return;

        for (const [k, v] of Object.entries(theme)) {
            if (v !== undefined && v !== null) {
                document.documentElement.style.setProperty(`--${k}`, v);
            }
        }

        const urlIcono = `https://ani.zenlite.workers.dev/icons/temas/relleno-${clave}.png?v=${Date.now()}`;
        document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]').forEach(icono => {
            const nuevo = icono.cloneNode();
            nuevo.href = urlIcono;
            icono.replaceWith(nuevo);
        });

        const manifiesto = document.querySelector('link[rel="manifest"]');
        if (manifiesto && manifiesto.dataset.theme !== clave) {
            manifiesto.href = `/manifests/manifest-${clave}.json?v=2`;
            manifiesto.dataset.theme = clave;
        }

        let metaThemeColor = document.querySelector('meta[name="theme-color"]');
        if (!metaThemeColor) {
            metaThemeColor = document.createElement('meta');
            metaThemeColor.name = 'theme-color';
            document.head.appendChild(metaThemeColor);
        }
        metaThemeColor.content = theme.b || '#000000';
    };

    applyTheme(localStorage.getItem('theme') || DEFAULT_THEME);

    // Esquinas redondeadas de las tarjetas: preferencia visual independiente
    // del tema. Apagado = 'initial': la variable queda sin valor útil y los
    // border-radius que la usan (incluidos los calc(+1px/+2px)) resuelven a 0.
    const aplicarBorderCard = () => {
        const guardado = localStorage.getItem('borderCard');
        const valor = guardado === '0' || guardado === '0px' ? 'initial' : '12px';
        document.documentElement.style.setProperty('--border-card', valor);
    };

    aplicarBorderCard();
    addEventListener('storage', e => e.key === 'borderCard' && aplicarBorderCard());
    addEventListener('borderCardCambiado', aplicarBorderCard);

    addEventListener('storage', e => e.key === 'theme' && applyTheme(e.newValue || DEFAULT_THEME));
    addEventListener('themeChanged', e => applyTheme(e.detail?.theme || DEFAULT_THEME));

    window.AniZenThemes = { themes, applyTheme, DEFAULT_THEME };
})();
