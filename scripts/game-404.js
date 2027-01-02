(() => {
    const canvas = document.getElementById('game');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 480;
    let H = 300, floor = H - 28, gap = 125;
    const pipeWidth = 56, spacing = 195, speed = 2.65;
    const gravity = 0.46, jump = -6.3, radius = 13;
    const bird = { x: 96, y: 130, velocity: 0, angle: 0 };
    const status = document.getElementById('gameStatus');
    const bestLabel = document.getElementById('bestScore');
    let pipes = [], score = 0, state = 'ready', lastTime = 0;
    let accumulator = 0, elapsed = 0, diedAt = 0, distance = 0;
    let best = 0;
    try { best = Math.max(0, Number(localStorage.getItem('anizen404best')) || 0); } catch {}
    bestLabel.textContent = `Récord: ${best}`;

    const sprite = new Image();
    function loadSprite() {
        let theme = 'anizen';
        try { theme = localStorage.getItem('theme') || theme; } catch {}
        if (!['anizen', 'nocturno', 'sakura', 'ambar'].includes(theme)) theme = 'anizen';
        sprite.src = `/icons/temas/relleno-${theme}.png`;
    }
    loadSprite();
    addEventListener('storage', e => { if (e.key === 'theme') loadSprite(); });
    addEventListener('themeChanged', loadSprite);

    function addPipe(x) {
        const minTop = 28, maxTop = floor - gap - 28;
        const previous = pipes[pipes.length - 1];
        let top;
        if (!previous) {
            top = minTop + Math.random() * (maxTop - minTop);
        } else {
            // Alternar alturas con frecuencia, limitando el salto entre huecos.
            const low = Math.max(minTop, previous.top - 65);
            const high = Math.min(maxTop, previous.top + 65);
            if (Math.random() < 0.75) {
                if (previous.top < (minTop + maxTop) / 2) {
                    const start = Math.min(high, Math.max(low, previous.top + 30));
                    top = start + Math.random() * (high - start);
                } else {
                    const end = Math.max(low, Math.min(high, previous.top - 30));
                    top = low + Math.random() * (end - low);
                }
            } else {
                top = low + Math.random() * (high - low);
            }
        }
        pipes.push({ x, top, scored: false });
    }

    function activate() {
        if (state === 'dead') {
            if (performance.now() - diedAt < 450) return;
            state = 'ready';
        }
        if (state === 'ready') {
            bird.y = H * 0.48 + 15;
            bird.angle = 0;
            score = 0;
            pipes = [];
            distance = 0;
            accumulator = 0;
            lastTime = 0;
            addPipe(W + 12);
            state = 'playing';
            status.textContent = 'Juego iniciado.';
        }
        bird.velocity = jump;
    }

    canvas.addEventListener('pointerdown', e => {
        if (e.button !== 0) return;
        e.preventDefault();
        canvas.focus({ preventScroll: true });
        activate();
    });
    addEventListener('keydown', e => {
        if (e.code === 'Enter' && e.target === canvas) {
            e.preventDefault();
            if (!e.repeat) activate();
            return;
        }
        if (e.code !== 'Space' && e.code !== 'ArrowUp') return;
        if (e.target !== canvas && e.target !== document.body) return;
        e.preventDefault();
        if (!e.repeat) activate();
    });

    function touchesRect(left, top, width, height) {
        const x = Math.max(left, Math.min(bird.x, left + width));
        const y = Math.max(top, Math.min(bird.y, top + height));
        return (bird.x - x) ** 2 + (bird.y - y) ** 2 < radius ** 2;
    }

    function die() {
        state = 'dead';
        diedAt = performance.now();
        if (score > best) {
            best = score;
            bestLabel.textContent = `Récord: ${best}`;
            try { localStorage.setItem('anizen404best', String(best)); } catch {}
        }
        status.textContent = `Fin del juego. Puntos: ${score}. Pulsa para reintentar.`;
    }

    function step() {
        elapsed++;
        if (state === 'ready') {
            bird.y = H * 0.48 + 15 + Math.sin(elapsed * 0.055) * 6;
            return;
        }
        if (state === 'dead') {
            bird.velocity += gravity;
            bird.y = Math.min(floor - radius, bird.y + bird.velocity);
            bird.angle = Math.min(Math.PI / 2, bird.angle + 0.07);
            return;
        }
        bird.velocity = Math.min(9, bird.velocity + gravity);
        bird.y += bird.velocity;
        bird.angle = Math.max(-0.42, Math.min(1.25, bird.velocity * 0.105));
        distance += speed;
        if (distance >= spacing) {
            distance -= spacing;
            addPipe(W + 12);
        }
        for (const p of pipes) {
            p.x -= speed;
            if (!p.scored && p.x + pipeWidth + 3 < bird.x - radius) {
                p.scored = true;
                score++;
            }
        }
        pipes = pipes.filter(p => p.x > -pipeWidth - 4);
        const hit = pipes.some(p =>
            touchesRect(p.x, 0, pipeWidth, p.top) ||
            touchesRect(p.x - 3, p.top - 16, pipeWidth + 6, 16) ||
            touchesRect(p.x, p.top + gap, pipeWidth, floor - p.top - gap) ||
            touchesRect(p.x - 3, p.top + gap, pipeWidth + 6, 16)
        );
        if (bird.y - radius <= 0 || bird.y + radius >= floor || hit) die();
    }

    function paintPipe(p, colors) {
        const { x, top } = p;
        function section(y, height, lipY) {
            const gradient = ctx.createLinearGradient(x, 0, x + pipeWidth, 0);
            gradient.addColorStop(0, colors.edge);
            gradient.addColorStop(0.14, colors.accent);
            gradient.addColorStop(0.35, colors.light);
            gradient.addColorStop(0.72, colors.accent);
            gradient.addColorStop(1, colors.edge);
            ctx.fillStyle = gradient;
            ctx.fillRect(x, y, pipeWidth, height);
            ctx.strokeStyle = colors.edge;
            ctx.lineWidth = 2;
            ctx.strokeRect(x + 1, y, pipeWidth - 2, height);
            ctx.fillRect(x - 3, lipY, pipeWidth + 6, 16);
            ctx.strokeRect(x - 2, lipY + 1, pipeWidth + 4, 14);
            ctx.fillStyle = 'rgba(255,255,255,.28)';
            ctx.fillRect(x + 5, lipY + 3, 7, 2);
        }
        section(0, top, top - 16);
        section(top + gap, floor - top - gap, top + gap);
    }

    function draw() {
        const style = getComputedStyle(document.documentElement);
        const accent = style.getPropertyValue('--btn').trim() || '#a970ff';
        const text = style.getPropertyValue('--t1').trim() || '#f2eef6';
        const base = style.getPropertyValue('--b').trim() || '#0e0b14';
        const panel = style.getPropertyValue('--p').trim() || '#1a1622';
        ctx.fillStyle = base;
        ctx.fillRect(0, 0, W, H);
        const sky = ctx.createLinearGradient(0, 0, 0, floor);
        sky.addColorStop(0, panel);
        sky.addColorStop(1, base);
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, W, floor);
        ctx.fillStyle = accent;
        ctx.globalAlpha = 0.16;
        for (let i = 0; i < 38; i++) {
            ctx.fillRect((i * 79 + 19) % W, (i * 43 + 11) % (floor - 16), 2, 2);
        }
        ctx.globalAlpha = 1;
        const colors = { accent, edge: '#302047', light: '#d8b6ff' };
        for (const p of pipes) paintPipe(p, colors);
        ctx.fillStyle = panel;
        ctx.fillRect(0, floor, W, H - floor);
        ctx.fillStyle = accent;
        ctx.fillRect(0, floor, W, 3);
        ctx.globalAlpha = 0.35;
        for (let x = -(distance % 20); x < W; x += 20) {
            ctx.fillRect(x, floor + 10, 10, 3);
        }
        ctx.globalAlpha = 1;
        ctx.save();
        ctx.translate(bird.x, bird.y);
        ctx.rotate(bird.angle);
        if (sprite.complete && sprite.naturalWidth) {
            ctx.drawImage(sprite, -19, -19, 38, 38);
        } else {
            ctx.fillStyle = accent;
            ctx.beginPath();
            ctx.arc(0, 0, 16, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = text;
            ctx.beginPath();
            ctx.arc(5, -4, 3, 0, Math.PI * 2);
            ctx.fill();
        }
        ctx.restore();
        ctx.textAlign = 'center';
        ctx.fillStyle = text;
        ctx.font = '700 27px system-ui, sans-serif';
        if (state === 'playing') ctx.fillText(String(score), W / 2, 36);
        else {
            ctx.fillStyle = base;
            ctx.beginPath();
            ctx.roundRect(W / 2 - 116, 45, 232, 66, 10);
            ctx.fill();
            ctx.fillStyle = text;
            ctx.fillText(state === 'ready' ? 'Flappy AniZen' : 'Fin del juego', W / 2, 73);
            ctx.font = '500 14px system-ui, sans-serif';
            ctx.fillText(state === 'ready' ? 'Toca para empezar' : `Puntos: ${score} · Reintentar`, W / 2, 96);
        }
    }

    function tick(time) {
        if (!document.hidden) {
            if (lastTime) accumulator += Math.min(time - lastTime, 50);
            while (accumulator >= 1000 / 60) {
                step();
                accumulator -= 1000 / 60;
            }
            draw();
            lastTime = time;
        } else {
            lastTime = 0;
            accumulator = 0;
        }
        requestAnimationFrame(tick);
    }
    document.addEventListener('visibilitychange', () => {
        lastTime = 0;
        accumulator = 0;
    });

    function resizeGame() {
        const rect = canvas.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const nextHeight = Math.max(220, Math.round(W * rect.height / rect.width));
        const scale = Math.min(window.devicePixelRatio || 1, 2);
        if (H === nextHeight && canvas.width === Math.round(W * scale)) return;
        const oldFloor = floor, oldGap = gap;
        H = nextHeight;
        floor = H - 28;
        gap = Math.min(190, Math.max(85, Math.round(125 * H / 300)));
        bird.y = Math.max(radius, Math.min(floor - radius, bird.y * floor / oldFloor));
        for (const pipe of pipes) {
            const fraction = (pipe.top - 28) / Math.max(1, oldFloor - oldGap - 56);
            pipe.top = 28 + Math.max(0, Math.min(1, fraction)) * Math.max(0, floor - gap - 56);
        }
        canvas.width = Math.round(W * scale);
        canvas.height = Math.round(H * scale);
        ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    }
    resizeGame();
    if ('ResizeObserver' in window) {
        new ResizeObserver(resizeGame).observe(canvas);
    } else {
        addEventListener('resize', resizeGame);
    }
    requestAnimationFrame(tick);
})();
