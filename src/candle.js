/**
 * Canvas renderer for the candle, layered flame, glow, wax drips and smoke.
 *
 * The scene owns its requestAnimationFrame loop and runs it only while the
 * candle is running or paused, plus briefly while smoke particles finish
 * rising after an extinguish. It redraws on resize and on visibility change.
 */

const TAU = Math.PI * 2;

const DRIPS = [
  { u: 0.13, len: 0.1, width: 0.046, start: 0.1 },
  { u: 0.27, len: 0.055, width: 0.032, start: 0.4 },
  { u: 0.44, len: 0.17, width: 0.052, start: 0.0 },
  { u: 0.6, len: 0.08, width: 0.038, start: 0.5 },
  { u: 0.77, len: 0.13, width: 0.046, start: 0.2 },
  { u: 0.89, len: 0.06, width: 0.034, start: 0.65 },
];

const LIT_STATES = new Set(['idle', 'running', 'paused']);
const VALID_STATES = new Set(['idle', 'running', 'paused', 'completed', 'abandoned']);

let warnedNoCanvas = false;

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function roundedRectPath(ctx, x, y, width, height, radii) {
  const [tl, tr, br, bl] = Array.isArray(radii) ? radii : [radii, radii, radii, radii];
  const limit = Math.min(width, height) / 2;
  const r = (value) => clamp(value, 0, limit);

  ctx.beginPath();
  ctx.moveTo(x + r(tl), y);
  ctx.lineTo(x + width - r(tr), y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r(tr));
  ctx.lineTo(x + width, y + height - r(br));
  ctx.quadraticCurveTo(x + width, y + height, x + width - r(br), y + height);
  ctx.lineTo(x + r(bl), y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r(bl));
  ctx.lineTo(x, y + r(tl));
  ctx.quadraticCurveTo(x, y, x + r(tl), y);
  ctx.closePath();
}

function flamePath(ctx, x, y, height, width, lean = 0) {
  const tipX = x + lean;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.bezierCurveTo(
    x - width * 0.62,
    y - height * 0.16,
    x - width * 0.5,
    y - height * 0.62,
    tipX,
    y - height,
  );
  ctx.bezierCurveTo(
    x + width * 0.5,
    y - height * 0.62,
    x + width * 0.62,
    y - height * 0.16,
    x,
    y,
  );
  ctx.closePath();
}

function dripPath(ctx, x, y, length, width) {
  ctx.beginPath();
  ctx.moveTo(x - width * 0.5, y);
  ctx.bezierCurveTo(
    x - width * 0.85,
    y + length * 0.35,
    x - width * 0.95,
    y + length * 0.78,
    x - width * 0.5,
    y + length,
  );
  ctx.quadraticCurveTo(x, y + length + width * 0.75, x + width * 0.5, y + length);
  ctx.bezierCurveTo(
    x + width * 0.95,
    y + length * 0.78,
    x + width * 0.85,
    y + length * 0.35,
    x + width * 0.5,
    y,
  );
  ctx.closePath();
}

/**
 * @param {HTMLCanvasElement} canvas
 * @param {object} [options]
 * @param {() => number} [options.getProgress] 0 = full candle, 1 = burned down.
 * @param {boolean} [options.reducedMotion]
 */
export function createCandleScene(canvas, options = {}) {
  const mediaQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    // Canvas is a nicety; the timer and controls must keep working without it.
    if (!warnedNoCanvas) {
      warnedNoCanvas = true;
      console.warn(
        'Candlelight: Canvas 2D is not available; the candle will not be drawn.',
      );
    }

    let fallbackState = 'idle';
    return {
      get state() {
        return fallbackState;
      },
      get reducedMotion() {
        return typeof options.reducedMotion === 'boolean'
          ? options.reducedMotion
          : Boolean(mediaQuery && mediaQuery.matches);
      },
      setState(nextState) {
        if (VALID_STATES.has(nextState)) fallbackState = nextState;
      },
      extinguish() {},
      refresh() {},
      resize() {},
      destroy() {},
    };
  }

  const getProgress =
    typeof options.getProgress === 'function' ? options.getProgress : () => 0;

  let reduced =
    typeof options.reducedMotion === 'boolean'
      ? options.reducedMotion
      : Boolean(mediaQuery && mediaQuery.matches);

  let mode = 'idle';
  let width = 0;
  let height = 0;
  let dpr = 1;
  let raf = 0;
  let lastFrameTime = 0;
  let destroyed = false;
  const smoke = [];

  function litAmount() {
    if (mode === 'running') return 1;
    if (mode === 'paused') return 0.5;
    if (mode === 'idle') return 0.32;
    return 0;
  }

  function flicker(now) {
    if (reduced) {
      return { dx: 0, stretch: 1, wide: 0, lean: 0 };
    }

    const speed = mode === 'paused' ? 0.35 : 1;
    const amplitude = mode === 'paused' ? 0.35 : mode === 'idle' ? 0.55 : 1;
    const t = (now / 1000) * speed;

    return {
      dx:
        (Math.sin(t * 3.1) * 1.15 +
          Math.sin(t * 7.7 + 1.3) * 0.55 +
          Math.sin(t * 13.9 + 0.6) * 0.22) *
        amplitude,
      stretch:
        1 +
        (Math.sin(t * 4.4 + 0.8) * 0.035 + Math.sin(t * 9.3 + 2.1) * 0.018) *
          amplitude,
      wide:
        (Math.sin(t * 5.7 + 2.2) * 0.05 + Math.sin(t * 11.1 + 1.1) * 0.02) *
        amplitude,
      lean: Math.sin(t * 2.3 + 1.7) * 0.9 * amplitude,
    };
  }

  function geometry() {
    const shelfY = height - Math.max(18, height * 0.1);
    const cx = width / 2;
    const baseW = clamp(width * 0.23, 42, 96);
    const scale = clamp(baseW / 80, 0.65, 1.15);

    // Reserve room above the wax for the tallest flame: the candle is still at
    // full height at progress 0, where the running flame is largest, and the
    // flicker stretch can add ~5%. The glow is kept inside this headroom too.
    const wickReach = 6 * scale;
    const flameAllowance = 68 * scale * 0.9 * 1.06;
    const topMargin = Math.max(
      14,
      height * 0.075,
      wickReach + flameAllowance + 6,
    );
    const maxH = Math.max(70, shelfY - topMargin);
    const progress = clamp(Number(getProgress()) || 0, 0, 1);

    // Keep a stub tall enough that a wax body of at least 2 px survives the rim
    // (rimRy bottoms out at 1.5), so the spent candle never disappears even on
    // a short canvas where maxH sits on its 70 px floor.
    const stub = Math.min(6, Math.max(4, maxH * 0.02));
    const candleH = stub + (maxH - stub) * (1 - progress);
    const topY = shelfY - candleH;
    // Rim thickness: proportional on a normal candle, but never below 1.5 px so
    // the stub keeps a visible top edge; the 4 px stub floor leaves >= 2.5 px of
    // body below it.
    const rimRy = Math.max(1.5, Math.min(baseW * 0.09, candleH * 0.35));
    const rimY = topY + rimRy;

    return {
      w: width,
      h: height,
      shelfY,
      cx,
      baseW,
      topY,
      candleH,
      rimRy,
      rimY,
      scale,
      progress,
      // Tallest flame (and glow rise) that still clears the canvas top by at
      // least 6 CSS px, even on short canvases where maxH hits its 70 px floor.
      headroom: Math.max(0, topY - wickReach - 6),
    };
  }

  function drawShelf(g) {
    const lit = litAmount();

    // A soft pool of darkness on the tabletop, with no hard rectangle edges.
    const ground = ctx.createRadialGradient(
      g.cx,
      g.shelfY + 14,
      0,
      g.cx,
      g.shelfY + 14,
      g.baseW * 2.9,
    );
    ground.addColorStop(0, 'rgba(4,2,1,0.42)');
    ground.addColorStop(0.55, 'rgba(4,2,1,0.17)');
    ground.addColorStop(1, 'rgba(4,2,1,0)');
    ctx.fillStyle = ground;
    ctx.beginPath();
    ctx.ellipse(
      g.cx,
      g.shelfY + 14,
      g.baseW * 2.9,
      Math.max(12, (g.h - g.shelfY) * 1.15),
      0,
      0,
      TAU,
    );
    ctx.fill();

    // A single warm edge that fades out at both ends.
    const edge = ctx.createLinearGradient(
      g.w * 0.07,
      0,
      g.w * 0.93,
      0,
    );
    edge.addColorStop(0, 'rgba(255,190,120,0)');
    edge.addColorStop(0.5, `rgba(255,190,120,${0.05 + 0.055 * lit})`);
    edge.addColorStop(1, 'rgba(255,190,120,0)');
    ctx.fillStyle = edge;
    ctx.fillRect(g.w * 0.07, g.shelfY, g.w * 0.86, 1);

    // Soft contact shadow under the wax.
    const shadow = ctx.createRadialGradient(
      g.cx,
      g.shelfY + 2,
      0,
      g.cx,
      g.shelfY + 2,
      g.baseW * 1.55,
    );
    shadow.addColorStop(0, 'rgba(0,0,0,0.48)');
    shadow.addColorStop(0.55, 'rgba(0,0,0,0.18)');
    shadow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = shadow;
    ctx.beginPath();
    ctx.ellipse(g.cx, g.shelfY + 3, g.baseW * 1.55, g.baseW * 0.26, 0, 0, TAU);
    ctx.fill();
  }

  function drawPool(g) {
    const lit = litAmount();
    if (lit <= 0) return;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const pool = ctx.createRadialGradient(
      g.cx,
      g.shelfY + 4,
      0,
      g.cx,
      g.shelfY + 4,
      g.baseW * 3,
    );
    pool.addColorStop(0, `rgba(255,196,120,${0.19 * lit})`);
    pool.addColorStop(0.38, `rgba(255,146,62,${0.085 * lit})`);
    pool.addColorStop(1, 'rgba(255,110,30,0)');
    ctx.fillStyle = pool;
    ctx.beginPath();
    ctx.ellipse(g.cx, g.shelfY + 4, g.baseW * 3, g.baseW * 0.78, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  function drawDrips(g, x) {
    if (g.candleH < 24) return;

    for (const drip of DRIPS) {
      const sx = x + g.baseW * drip.u;
      const sy = g.rimY + g.rimRy * drip.start;
      const length = Math.min(
        g.candleH * drip.len,
        g.candleH * 0.34,
        g.shelfY - sy - 2,
      );
      if (length < 2) continue;

      const dripWidth = Math.max(2.4, g.baseW * drip.width);
      dripPath(ctx, sx, sy, length, dripWidth);

      const wax = ctx.createLinearGradient(0, sy, 0, sy + length);
      wax.addColorStop(0, 'rgba(246,234,210,0.96)');
      wax.addColorStop(0.68, 'rgba(226,207,171,0.94)');
      wax.addColorStop(1, 'rgba(190,162,118,0.92)');
      ctx.fillStyle = wax;
      ctx.fill();

      ctx.strokeStyle = 'rgba(255,250,236,0.16)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }
  }

  function drawWick(g) {
    const wickX = g.cx + g.scale * 1.6;
    const wickTop = g.topY - 6 * g.scale;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(g.cx, g.rimY);
    ctx.quadraticCurveTo(g.cx + 1.4 * g.scale, g.rimY - 5, wickX, wickTop);
    ctx.strokeStyle = '#2a1c12';
    ctx.lineWidth = Math.max(1.5, g.baseW * 0.03);
    ctx.lineCap = 'round';
    ctx.stroke();

    if (LIT_STATES.has(mode)) {
      ctx.beginPath();
      ctx.arc(wickX, wickTop, Math.max(1.3, g.scale * 1.5), 0, TAU);
      ctx.fillStyle = '#ffd49a';
      ctx.shadowColor = 'rgba(255,160,70,0.9)';
      ctx.shadowBlur = 8;
      ctx.fill();
    }
    ctx.restore();
  }

  function drawCandle(g) {
    if (g.candleH < 1) return;

    const x = g.cx - g.baseW / 2;
    const bodyTop = g.rimY;
    const bodyH = Math.max(0, g.shelfY - bodyTop);
    if (bodyH < 1) return;

    // A little melted wax flare where the candle meets the shelf.
    ctx.beginPath();
    ctx.ellipse(
      g.cx,
      g.shelfY - 0.5,
      g.baseW * 0.72,
      Math.max(2, g.baseW * 0.06),
      0,
      0,
      TAU,
    );
    ctx.fillStyle = 'rgba(232,216,184,0.16)';
    ctx.fill();

    roundedRectPath(ctx, x, bodyTop, g.baseW, bodyH, [3, 3, 3, 3]);
    const wax = ctx.createLinearGradient(x, 0, x + g.baseW, 0);
    wax.addColorStop(0, '#ac8e62');
    wax.addColorStop(0.14, '#d8c399');
    wax.addColorStop(0.34, '#f0e2c4');
    wax.addColorStop(0.52, '#e8d8b8');
    wax.addColorStop(0.78, '#cbb287');
    wax.addColorStop(1, '#9f8159');
    ctx.fillStyle = wax;
    ctx.fill();

    ctx.save();
    ctx.clip();
    const sheen = ctx.createLinearGradient(x, 0, x + g.baseW, 0);
    sheen.addColorStop(0, 'rgba(255,250,235,0.05)');
    sheen.addColorStop(0.3, 'rgba(255,250,235,0.22)');
    sheen.addColorStop(0.42, 'rgba(255,250,235,0.02)');
    sheen.addColorStop(0.72, 'rgba(90,60,30,0)');
    sheen.addColorStop(1, 'rgba(60,38,18,0.22)');
    ctx.fillStyle = sheen;
    ctx.fillRect(x, bodyTop, g.baseW, bodyH);

    if (LIT_STATES.has(mode)) {
      const reflection = ctx.createLinearGradient(0, g.topY, 0, g.topY + 86);
      reflection.addColorStop(0, `rgba(255,184,96,${0.2 * litAmount()})`);
      reflection.addColorStop(1, 'rgba(255,150,60,0)');
      ctx.fillStyle = reflection;
      ctx.fillRect(x, g.topY, g.baseW, Math.min(86, bodyH));
    }
    ctx.restore();

    // Top rim.
    ctx.beginPath();
    ctx.ellipse(g.cx, g.rimY, g.baseW / 2, g.rimRy, 0, 0, TAU);
    const rim = ctx.createLinearGradient(
      x,
      g.rimY - g.rimRy,
      x + g.baseW,
      g.rimY + g.rimRy,
    );
    rim.addColorStop(0, '#f7ecd4');
    rim.addColorStop(0.5, '#e9d9b8');
    rim.addColorStop(1, '#c6ab7f');
    ctx.fillStyle = rim;
    ctx.fill();

    // Melted inner pool.
    ctx.beginPath();
    ctx.ellipse(g.cx, g.rimY, g.baseW * 0.36, g.rimRy * 0.55, 0, 0, TAU);
    const pool = ctx.createRadialGradient(
      g.cx,
      g.rimY,
      0,
      g.cx,
      g.rimY,
      g.baseW * 0.36,
    );
    pool.addColorStop(0, '#b2956b');
    pool.addColorStop(0.55, '#d3bd96');
    pool.addColorStop(1, '#e5d4b0');
    ctx.fillStyle = pool;
    ctx.fill();

    ctx.beginPath();
    ctx.arc(g.cx, g.rimY, Math.max(2, g.rimRy * 0.8), 0, TAU);
    ctx.fillStyle = 'rgba(78,54,32,0.28)';
    ctx.fill();

    drawDrips(g, x);
    drawWick(g);
  }

  function drawFlame(g, now) {
    if (!LIT_STATES.has(mode)) return;

    const lit = litAmount();
    const f = flicker(now);
    const flameScale = mode === 'idle' ? 0.38 : mode === 'paused' ? 0.55 : 1;
    const growth = mode === 'running' ? 0.9 + 0.16 * g.progress : 1;
    // Never grow taller than the headroom geometry() reserved above the wick.
    const flameH = Math.min(
      68 * g.scale * flameScale * growth * f.stretch,
      g.headroom,
    );
    if (flameH < 4) return;
    const flameW = flameH * 0.52 * (1 + f.wide);
    const baseX = g.cx + g.scale * 1.6 + f.dx;
    const baseY = g.topY - 6 * g.scale;

    // Outer glow. Drawn as an ellipse whose top fades to zero just inside the
    // canvas edge, so the halo is never sliced by a hard horizontal line. The
    // horizontal stretch is capped to the nearest side edge (3 px margin) so a
    // narrow canvas never clips the halo into a vertical hard edge.
    const glowCenterY = baseY - flameH * 0.45;
    const glowRadiusY = Math.min(
      flameH * 1.6,
      Math.max(0, glowCenterY - 3),
    );
    if (glowRadiusY > 1) {
      const edgeRoom = Math.max(0, Math.min(baseX, g.w - baseX) - 3);
      const glowScaleX = Math.min(1.9, edgeRoom / glowRadiusY);
      if (glowScaleX > 0.01) {
        ctx.save();
        ctx.globalCompositeOperation = 'lighter';
        ctx.translate(baseX, glowCenterY);
        ctx.scale(glowScaleX, 1);
        const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, glowRadiusY);
        glow.addColorStop(0, `rgba(255,178,88,${0.2 * lit})`);
        glow.addColorStop(0.36, `rgba(255,126,44,${0.09 * lit})`);
        glow.addColorStop(1, 'rgba(255,104,24,0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(0, 0, glowRadiusY, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }

    // Small emitter glow at the wick.
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const emitter = ctx.createRadialGradient(baseX, baseY, 0, baseX, baseY, flameW * 1.1);
    emitter.addColorStop(0, `rgba(255,244,200,${0.55 * lit})`);
    emitter.addColorStop(1, 'rgba(255,196,110,0)');
    ctx.fillStyle = emitter;
    ctx.beginPath();
    ctx.arc(baseX, baseY, flameW * 1.1, 0, TAU);
    ctx.fill();
    ctx.restore();

    // Outer flame.
    flamePath(ctx, baseX, baseY, flameH, flameW, f.lean);
    const outer = ctx.createLinearGradient(0, baseY - flameH, 0, baseY);
    outer.addColorStop(0, 'rgba(255,107,26,0)');
    outer.addColorStop(0.28, 'rgba(255,107,26,0.4)');
    outer.addColorStop(0.68, 'rgba(255,132,34,0.88)');
    outer.addColorStop(1, 'rgba(255,158,58,0.95)');
    ctx.fillStyle = outer;
    ctx.fill();

    // Mid flame.
    flamePath(
      ctx,
      baseX,
      baseY - flameH * 0.01,
      flameH * 0.72,
      flameW * 0.64,
      f.lean * 0.7,
    );
    const mid = ctx.createLinearGradient(
      0,
      baseY - flameH * 0.72,
      0,
      baseY,
    );
    mid.addColorStop(0, 'rgba(255,179,71,0)');
    mid.addColorStop(0.34, 'rgba(255,179,71,0.62)');
    mid.addColorStop(0.82, 'rgba(255,190,86,0.94)');
    mid.addColorStop(1, 'rgba(255,214,130,0.98)');
    ctx.fillStyle = mid;
    ctx.fill();

    // Core.
    flamePath(
      ctx,
      baseX,
      baseY - flameH * 0.02,
      flameH * 0.4,
      flameW * 0.36,
      f.lean * 0.4,
    );
    const core = ctx.createRadialGradient(
      baseX,
      baseY - flameH * 0.12,
      0,
      baseX,
      baseY - flameH * 0.14,
      flameH * 0.36,
    );
    core.addColorStop(0, '#fffdf0');
    core.addColorStop(0.5, '#fff4c2');
    core.addColorStop(1, 'rgba(255,232,160,0)');
    ctx.fillStyle = core;
    ctx.fill();
  }

  function spawnSmoke(g) {
    if (reduced) return;
    const originX = g.cx + g.scale * 1.6;
    const originY = g.topY - 10 * g.scale;

    for (let i = 0; i < 16; i += 1) {
      smoke.push({
        x: originX + (Math.random() - 0.5) * 5,
        y: originY + Math.random() * 4,
        vx: (Math.random() - 0.5) * 12,
        vy: -24 - Math.random() * 32,
        age: 0,
        ttl: 1.1 + Math.random() * 1.6,
        size: 4 + Math.random() * 8,
        seed: Math.random() * TAU,
      });
    }
  }

  function updateSmoke(dt) {
    for (let i = smoke.length - 1; i >= 0; i -= 1) {
      const particle = smoke[i];
      particle.age += dt;
      if (particle.age >= particle.ttl) {
        smoke.splice(i, 1);
        continue;
      }
      particle.x += (particle.vx + Math.sin(particle.age * 3 + particle.seed) * 9) * dt;
      particle.y += particle.vy * dt;
      particle.vy *= Math.max(0, 1 - dt * 0.9);
    }
  }

  function drawSmoke() {
    for (const particle of smoke) {
      const life = clamp(particle.age / particle.ttl, 0, 1);
      const alpha = Math.sin(Math.PI * life) * 0.22;
      if (alpha <= 0.002) continue;

      const radius = particle.size * (0.55 + life * 1.7);
      const wisp = ctx.createRadialGradient(
        particle.x,
        particle.y,
        0,
        particle.x,
        particle.y,
        radius,
      );
      wisp.addColorStop(0, `rgba(206,196,180,${alpha})`);
      wisp.addColorStop(0.6, `rgba(176,166,152,${alpha * 0.55})`);
      wisp.addColorStop(1, 'rgba(150,142,130,0)');
      ctx.fillStyle = wisp;
      ctx.beginPath();
      ctx.arc(particle.x, particle.y, radius, 0, TAU);
      ctx.fill();
    }
  }

  function draw(now) {
    if (destroyed || width < 1 || height < 1) return;
    ctx.clearRect(0, 0, width, height);

    const g = geometry();
    drawShelf(g);
    drawPool(g);
    drawCandle(g);
    drawFlame(g, now);
    drawSmoke();
  }

  function stopLoop() {
    if (raf) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
  }

  function ensureLoop() {
    if (destroyed || raf) return;
    lastFrameTime = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function frame(now) {
    raf = 0;
    if (destroyed) return;

    const dt = clamp((now - lastFrameTime) / 1000, 0, 0.064);
    lastFrameTime = now;

    updateSmoke(dt);
    draw(now);

    const shouldContinue =
      mode === 'running' || mode === 'paused' || (!reduced && smoke.length > 0);

    if (shouldContinue) {
      raf = requestAnimationFrame(frame);
    }
  }

  function resize() {
    if (destroyed) return;

    const nextWidth = Math.max(1, canvas.clientWidth);
    const nextHeight = Math.max(1, canvas.clientHeight);
    const nextDpr = window.devicePixelRatio || 1;
    const backingWidth = Math.round(nextWidth * nextDpr);
    const backingHeight = Math.round(nextHeight * nextDpr);

    if (
      canvas.width !== backingWidth ||
      canvas.height !== backingHeight ||
      width !== nextWidth ||
      height !== nextHeight ||
      dpr !== nextDpr
    ) {
      canvas.width = backingWidth;
      canvas.height = backingHeight;
      width = nextWidth;
      height = nextHeight;
      dpr = nextDpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    draw(performance.now());
  }

  function setState(nextState) {
    if (!VALID_STATES.has(nextState)) return;

    mode = nextState;

    if (mode === 'idle') {
      smoke.length = 0;
    }

    if (mode === 'running' || mode === 'paused') {
      ensureLoop();
    } else {
      draw(performance.now());
      if (!reduced && smoke.length > 0) {
        ensureLoop();
      } else {
        stopLoop();
      }
    }
  }

  function extinguish() {
    if (destroyed) return;
    if (reduced) {
      smoke.length = 0;
      draw(performance.now());
      return;
    }
    const g = geometry();
    spawnSmoke(g);
    ensureLoop();
  }

  function refresh() {
    draw(performance.now());
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') return;
    resize();
    if (mode === 'running' || mode === 'paused') {
      lastFrameTime = performance.now();
      ensureLoop();
    }
  }

  function onMotionChange(event) {
    reduced = event.matches;
    if (reduced) {
      smoke.length = 0;
    } else if (mode === 'running' || mode === 'paused') {
      ensureLoop();
    }
    draw(performance.now());
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    stopLoop();
    smoke.length = 0;

    if (resizeObserver) resizeObserver.disconnect();
    window.removeEventListener('resize', resize);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    if (mediaQuery) {
      if (typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', onMotionChange);
      } else if (typeof mediaQuery.removeListener === 'function') {
        mediaQuery.removeListener(onMotionChange);
      }
    }

    ctx.clearRect(0, 0, width, height);
  }

  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(() => resize()) : null;
  if (resizeObserver) resizeObserver.observe(canvas);

  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', onVisibilityChange);
  if (mediaQuery) {
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onMotionChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(onMotionChange);
    }
  }

  resize();

  return {
    get state() {
      return mode;
    },
    get reducedMotion() {
      return reduced;
    },
    setState,
    extinguish,
    refresh,
    resize,
    destroy,
  };
}
