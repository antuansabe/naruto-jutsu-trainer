;(function (global) {
  'use strict';

  const CONFIG = {
    POOL_CAP: 600,
    MAX_DT: 0.05,

    PERF_BUDGET_MS: 25,
    PERF_BUDGET_FRAMES: 10,
    PERF_DEGRADE: 0.5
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
