;(function (global) {
  'use strict';

  const CONFIG = {
    POOL_CAP: 600,
    MAX_DT: 0.05,

    PERF_BUDGET_MS: 25,
    PERF_BUDGET_FRAMES: 10,
    PERF_DEGRADE: 0.5,

    CHIDORI_DURATION: 1.2,
    CHIDORI_FADE_IN: 0.08,
    CHIDORI_FADE_OUT: 0.2,
    CHIDORI_BOLTS_MIN: 2,
    CHIDORI_BOLTS_MAX: 4,
    CHIDORI_BOLT_DEPTH: 4,
    CHIDORI_BOLT_JITTER: 0.2,
    CHIDORI_BOLT_LEN_MIN: 90,
    CHIDORI_BOLT_LEN_MAX: 160,
    CHIDORI_GLOW_WIDTH: 6,
    CHIDORI_CORE_WIDTH: 1.5,
    CHIDORI_GLOW_COLOR: '#44aaff',
    CHIDORI_CORE_COLOR: '#ffffff',
    CHIDORI_SPARK_RATE: 30,
    CHIDORI_SPARK_LIFE: 0.5,
    CHIDORI_SPARK_HUE_LO: 200,
    CHIDORI_SPARK_HUE_HI: 220,

    RASENGAN_DURATION: 1.5,
    RASENGAN_BURST: 0.25,
    RASENGAN_RING_COUNT: 80,
    RASENGAN_RADIUS: 60,
    RASENGAN_OMEGA: 6,
    RASENGAN_TRAIL: 4,
    RASENGAN_PULSE_AMP: 0.05,
    RASENGAN_PULSE_FREQ: 8,
    RASENGAN_HUE: 190,
    RASENGAN_BURST_SPEED_MIN: 200,
    RASENGAN_BURST_SPEED_MAX: 400
  };

  // ---------- Particle pool ----------
  // Single shared pool, allocated once. Effects borrow particles via
  // spawnParticle and they auto-recycle when their life runs out.
  // Cap is the only memory ceiling; if we run out, spawn returns null
  // and the caller silently skips that particle (effects degrade gracefully
  // rather than throwing).
  const pool = new Array(CONFIG.POOL_CAP);
  const free = [];
  for (let i = 0; i < CONFIG.POOL_CAP; i++) {
    pool[i] = {
      active: false,
      x: 0, y: 0, vx: 0, vy: 0,
      life: 0, maxLife: 0,
      hue: 0, size: 1, drag: 0, kind: ''
    };
    free.push(pool[i]);
  }

  function spawnParticle(props) {
    const p = free.pop();
    if (!p) return null;
    p.active = true;
    p.x = props.x; p.y = props.y;
    p.vx = props.vx || 0; p.vy = props.vy || 0;
    p.maxLife = props.life;
    p.life = props.life;
    p.hue = props.hue != null ? props.hue : 0;
    p.size = props.size != null ? props.size : 2;
    p.drag = props.drag != null ? props.drag : 0;
    p.kind = props.kind || 'spark';
    return p;
  }

  function recycleParticle(p) {
    if (!p.active) return;
    p.active = false;
    free.push(p);
  }

  function updateParticles(dt) {
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) { recycleParticle(p); continue; }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.drag) {
        const k = Math.max(0, 1 - p.drag * dt);
        p.vx *= k; p.vy *= k;
      }
    }
  }

  function renderParticles(ctx) {
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (!p.active) continue;
      const a = p.life / p.maxLife;
      ctx.globalAlpha = a;
      ctx.fillStyle = 'hsl(' + p.hue + ', 100%, 60%)';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  // ---------- Canvas / DPR ----------
  // CSS sizing is what the user sees; the canvas backing store is sized
  // to clientWidth * devicePixelRatio so high-DPI screens don't render
  // a blurry upscale. setTransform applies the dpr scale once so all
  // effect code can draw in CSS pixel coordinates.
  let canvas = null;
  let ctx = null;
  let dpr = 1;

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    dpr = window.devicePixelRatio || 1;
    const w = canvas.clientWidth || canvas.width;
    const h = canvas.clientHeight || canvas.height;
    canvas.width = Math.max(1, Math.floor(w * dpr));
    canvas.height = Math.max(1, Math.floor(h * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  // ---------- Effect registry ----------
  // Each effect registers itself as { active, start, update, render }.
  // The lifecycle owner is the engine: trigger() flips active=true via
  // start(); the effect itself flips active=false when its timeline ends.
  const effects = {};

  function isPlaying() {
    for (const k in effects) {
      if (effects[k].active) return true;
    }
    return false;
  }

  // ---------- Adaptive perf guard ----------
  // If update() is consistently called more than ~25 ms apart (i.e. the
  // RAF loop is missing budget) for 10 frames in a row, halve the spark
  // spawn rate. Bolts/ring keep their full visual fidelity; sparks are
  // the cheapest thing to drop because they're cosmetic noise.
  let lastFrameMs = 0;
  let slowFrames = 0;
  let sparkRateScale = 1;

  function perfTick(now) {
    if (lastFrameMs) {
      const dur = now - lastFrameMs;
      if (dur > CONFIG.PERF_BUDGET_MS) slowFrames++;
      else slowFrames = 0;
      if (slowFrames >= CONFIG.PERF_BUDGET_FRAMES) {
        sparkRateScale *= CONFIG.PERF_DEGRADE;
        slowFrames = 0;
      }
    }
    lastFrameMs = now;
  }

  // ---------- Chidori (lightning blue) ----------
  // Recursive midpoint displacement: split each segment in half, push the
  // midpoint perpendicular to the segment by ± segLen * jitter, recurse.
  // Four levels gives 17 points per bolt — enough to look jagged without
  // sub-pixel noise.
  function midpointPath(x0, y0, x1, y1, depth, jitter) {
    let pts = [{ x: x0, y: y0 }, { x: x1, y: y1 }];
    for (let d = 0; d < depth; d++) {
      const next = [pts[0]];
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const mx = (a.x + b.x) * 0.5;
        const my = (a.y + b.y) * 0.5;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const segLen = Math.sqrt(dx * dx + dy * dy);
        if (segLen > 1e-3) {
          const nx = -dy / segLen;
          const ny = dx / segLen;
          const j = (Math.random() - 0.5) * segLen * jitter;
          next.push({ x: mx + nx * j, y: my + ny * j });
        } else {
          next.push({ x: mx, y: my });
        }
        next.push(b);
      }
      pts = next;
    }
    return pts;
  }

  const chidori = {
    active: false,
    anchor: { x: 0, y: 0 },
    age: 0,
    sparkAccum: 0,

    start(anchor) {
      chidori.active = true;
      chidori.anchor.x = anchor.x;
      chidori.anchor.y = anchor.y;
      chidori.age = 0;
      chidori.sparkAccum = 0;
    },

    update(dt) {
      chidori.age += dt;
      if (chidori.age >= CONFIG.CHIDORI_DURATION) {
        chidori.active = false;
        return;
      }
      // Spawn radial sparks at the configured rate, scaled by perf guard.
      chidori.sparkAccum += dt * CONFIG.CHIDORI_SPARK_RATE * sparkRateScale;
      while (chidori.sparkAccum >= 1) {
        chidori.sparkAccum -= 1;
        const angle = Math.random() * Math.PI * 2;
        const speed = 40 + Math.random() * 80;
        const hue = CONFIG.CHIDORI_SPARK_HUE_LO +
          Math.random() * (CONFIG.CHIDORI_SPARK_HUE_HI - CONFIG.CHIDORI_SPARK_HUE_LO);
        spawnParticle({
          x: chidori.anchor.x + Math.cos(angle) * 4,
          y: chidori.anchor.y + Math.sin(angle) * 4,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed,
          life: CONFIG.CHIDORI_SPARK_LIFE * (0.6 + Math.random() * 0.6),
          hue: hue,
          size: 1 + Math.random() * 1.5,
          drag: 1.5,
          kind: 'spark'
        });
      }
    },

    render(ctx) {
      const age = chidori.age;
      const dur = CONFIG.CHIDORI_DURATION;
      const fadeIn = Math.min(1, age / CONFIG.CHIDORI_FADE_IN);
      const fadeOut = age > (dur - CONFIG.CHIDORI_FADE_OUT)
        ? Math.max(0, (dur - age) / CONFIG.CHIDORI_FADE_OUT)
        : 1;
      const alpha = fadeIn * fadeOut;
      if (alpha <= 0) return;

      const range = CONFIG.CHIDORI_BOLTS_MAX - CONFIG.CHIDORI_BOLTS_MIN + 1;
      const bolts = CONFIG.CHIDORI_BOLTS_MIN + Math.floor(Math.random() * range);

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      const ax = chidori.anchor.x;
      const ay = chidori.anchor.y;
      const lenRange = CONFIG.CHIDORI_BOLT_LEN_MAX - CONFIG.CHIDORI_BOLT_LEN_MIN;

      for (let b = 0; b < bolts; b++) {
        const angle = Math.random() * Math.PI * 2;
        const len = CONFIG.CHIDORI_BOLT_LEN_MIN + Math.random() * lenRange;
        const x1 = ax + Math.cos(angle) * len;
        const y1 = ay + Math.sin(angle) * len;
        const path = midpointPath(
          ax, ay, x1, y1,
          CONFIG.CHIDORI_BOLT_DEPTH, CONFIG.CHIDORI_BOLT_JITTER
        );

        ctx.beginPath();
        ctx.moveTo(path[0].x, path[0].y);
        for (let i = 1; i < path.length; i++) ctx.lineTo(path[i].x, path[i].y);

        ctx.strokeStyle = CONFIG.CHIDORI_GLOW_COLOR;
        ctx.globalAlpha = 0.3 * alpha;
        ctx.lineWidth = CONFIG.CHIDORI_GLOW_WIDTH;
        ctx.stroke();

        ctx.strokeStyle = CONFIG.CHIDORI_CORE_COLOR;
        ctx.globalAlpha = 0.9 * alpha;
        ctx.lineWidth = CONFIG.CHIDORI_CORE_WIDTH;
        ctx.stroke();
      }
      ctx.restore();
    }
  };
  effects.chidori = chidori;

  // ---------- Rasengan (energy spiral) ----------
  // A ring of orbiters around the anchor, each leaving a short fading trail.
  // Bright radial-gradient core pulses subtly. When the timeline ends, the
  // ring "bursts": each orbiter's tangential velocity is converted to a
  // radial velocity and handed off to the shared particle pool, so the ring
  // explodes outward and decays through the pool's normal lifetime path.
  const rasengan = {
    active: false,
    anchor: { x: 0, y: 0 },
    age: 0,
    bursting: false,
    ring: [],

    start(anchor) {
      rasengan.active = true;
      rasengan.anchor.x = anchor.x;
      rasengan.anchor.y = anchor.y;
      rasengan.age = 0;
      rasengan.bursting = false;
      rasengan.ring.length = 0;
      const n = CONFIG.RASENGAN_RING_COUNT;
      for (let i = 0; i < n; i++) {
        rasengan.ring.push({
          angle: (i / n) * Math.PI * 2,
          radius: CONFIG.RASENGAN_RADIUS * (0.85 + Math.random() * 0.3),
          omega: CONFIG.RASENGAN_OMEGA * (0.9 + Math.random() * 0.2),
          trail: []
        });
      }
    },

    update(dt) {
      rasengan.age += dt;
      const main = CONFIG.RASENGAN_DURATION;
      const burst = CONFIG.RASENGAN_BURST;

      if (!rasengan.bursting && rasengan.age >= main) {
        rasengan.bursting = true;
        const ax = rasengan.anchor.x;
        const ay = rasengan.anchor.y;
        const speedRange = CONFIG.RASENGAN_BURST_SPEED_MAX - CONFIG.RASENGAN_BURST_SPEED_MIN;
        for (let i = 0; i < rasengan.ring.length; i++) {
          const r = rasengan.ring[i];
          const x = ax + Math.cos(r.angle) * r.radius;
          const y = ay + Math.sin(r.angle) * r.radius;
          const speed = CONFIG.RASENGAN_BURST_SPEED_MIN + Math.random() * speedRange;
          spawnParticle({
            x: x, y: y,
            vx: Math.cos(r.angle) * speed,
            vy: Math.sin(r.angle) * speed,
            life: burst,
            hue: CONFIG.RASENGAN_HUE,
            size: 2 + Math.random() * 2,
            drag: 1,
            kind: 'spark'
          });
        }
        rasengan.ring.length = 0;
      }

      if (rasengan.bursting) {
        if (rasengan.age >= main + burst) rasengan.active = false;
        return;
      }

      const ax = rasengan.anchor.x;
      const ay = rasengan.anchor.y;
      for (let i = 0; i < rasengan.ring.length; i++) {
        const r = rasengan.ring[i];
        r.trail.unshift({
          x: ax + Math.cos(r.angle) * r.radius,
          y: ay + Math.sin(r.angle) * r.radius
        });
        if (r.trail.length > CONFIG.RASENGAN_TRAIL) r.trail.length = CONFIG.RASENGAN_TRAIL;
        r.angle += r.omega * dt;
      }
    },

    render(ctx) {
      // After burst, the pool particles carry the visuals — nothing left
      // for the effect itself to draw.
      if (rasengan.bursting) return;

      const cx = rasengan.anchor.x;
      const cy = rasengan.anchor.y;
      const pulse = 1 + CONFIG.RASENGAN_PULSE_AMP *
        Math.sin(rasengan.age * CONFIG.RASENGAN_PULSE_FREQ);
      const r0 = CONFIG.RASENGAN_RADIUS * pulse;

      ctx.save();
      ctx.globalCompositeOperation = 'lighter';

      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, r0);
      grad.addColorStop(0, 'rgba(255,255,255,0.9)');
      grad.addColorStop(0.4, 'rgba(120,220,255,0.55)');
      grad.addColorStop(1, 'rgba(60,150,255,0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(cx, cy, r0, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineCap = 'round';
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'hsl(' + CONFIG.RASENGAN_HUE + ', 100%, 75%)';
      const trailMax = CONFIG.RASENGAN_TRAIL;
      for (let i = 0; i < rasengan.ring.length; i++) {
        const r = rasengan.ring[i];
        if (r.trail.length < 2) continue;
        for (let j = 0; j < r.trail.length - 1; j++) {
          const a = r.trail[j];
          const b = r.trail[j + 1];
          ctx.globalAlpha = (1 - j / trailMax) * 0.7;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 1;
      for (let i = 0; i < rasengan.ring.length; i++) {
        const r = rasengan.ring[i];
        if (!r.trail.length) continue;
        const h = r.trail[0];
        ctx.beginPath();
        ctx.arc(h.x, h.y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.restore();
    }
  };
  effects.rasengan = rasengan;

  // ---------- Public API ----------
  function init(c) {
    canvas = c;
    ctx = c.getContext('2d');
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
  }

  // Trigger lock: ignore new triggers while any effect is active.
  // Simpler than queueing and prevents the user from chaining effects
  // mid-animation, which would just look like overlap.
  function trigger(name, anchor) {
    if (isPlaying()) return false;
    const eff = effects[name];
    if (!eff || typeof eff.start !== 'function') return false;
    eff.start({ x: anchor.x, y: anchor.y });
    return true;
  }

  function update(dt) {
    if (!canvas) return;
    if (!(dt >= 0)) dt = 0;
    if (dt > CONFIG.MAX_DT) dt = CONFIG.MAX_DT;
    perfTick(typeof performance !== 'undefined' ? performance.now() : Date.now());
    for (const k in effects) {
      if (effects[k].active) effects[k].update(dt);
    }
    updateParticles(dt);
  }

  function render() {
    if (!ctx || !canvas) return;
    const w = canvas.clientWidth || canvas.width / dpr;
    const h = canvas.clientHeight || canvas.height / dpr;
    ctx.clearRect(0, 0, w, h);
    for (const k in effects) {
      if (effects[k].active) effects[k].render(ctx);
    }
    renderParticles(ctx);
  }

  global.effectsEngine = {
    CONFIG,
    init,
    trigger,
    update,
    render,
    isPlaying,
    _internals: {
      pool, effects,
      spawnParticle, recycleParticle,
      get sparkRateScale() { return sparkRateScale; }
    }
  };
})(typeof window !== 'undefined' ? window : globalThis);
