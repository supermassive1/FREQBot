(() => {
  const STORAGE_KEY = "freq_low_frequency_viz_v1";
  const CYCLE_MS = 16000;
  const FADE_MS = 4200;

  const PALETTES = [
    { name: "Low Frequency", primary: { r: 96, g: 210, b: 255 }, secondary: { r: 64, g: 224, b: 196 } },
    { name: "Synthwave",     primary: { r: 236, g: 72, b: 153 }, secondary: { r: 56, g: 189, b: 248 } },
    { name: "Sakura",        primary: { r: 244, g: 114, b: 182 }, secondary: { r: 253, g: 186, b: 116 } },
    { name: "Nordic",        primary: { r: 125, g: 211, b: 252 }, secondary: { r: 148, g: 163, b: 184 } },
    { name: "Crimson",       primary: { r: 244, g: 63, b: 94 },  secondary: { r: 251, g: 146, b: 60 } },
    { name: "Forest",        primary: { r: 52, g: 211, b: 153 }, secondary: { r: 163, g: 230, b: 53 } },
    { name: "Sunset",        primary: { r: 251, g: 146, b: 60 }, secondary: { r: 192, g: 132, b: 252 } }
  ];

  let enabled = true;
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === "0" || saved === "false") enabled = false;
  } catch (_) {}

  let canvas = null;
  let ctx = null;
  let rafId = null;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let motes = [];
  let startTime = performance.now();
  let lastFrameMs = 0;
  let lastTrackKey = "";
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  let curIdx = Math.floor(Math.random() * PALETTES.length);
  let nextIdx = pickOtherIdx(curIdx);
  let fadeStartMs = performance.now();

  function pickOtherIdx(exclude) {
    if (PALETTES.length <= 1) return 0;
    let idx = exclude;
    while (idx === exclude) idx = Math.floor(Math.random() * PALETTES.length);
    return idx;
  }

  function jumpRandomPalette(now = performance.now()) {
    curIdx = pickOtherIdx(curIdx);
    nextIdx = pickOtherIdx(curIdx);
    fadeStartMs = now;
  }

  function mix(a, b, t) {
    return {
      r: Math.round(a.r + (b.r - a.r) * t),
      g: Math.round(a.g + (b.g - a.g) * t),
      b: Math.round(a.b + (b.b - a.b) * t)
    };
  }

  function rgba(c, a) {
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${a})`;
  }

  function getActiveColors(now) {
    const elapsed = now - fadeStartMs;
    if (elapsed >= CYCLE_MS) {
      curIdx = nextIdx;
      nextIdx = pickOtherIdx(curIdx);
      fadeStartMs = now;
      return PALETTES[curIdx];
    }
    const fadeBegin = CYCLE_MS - FADE_MS;
    if (elapsed <= fadeBegin) {
      return PALETTES[curIdx];
    }
    const rawT = Math.min(1, Math.max(0, (elapsed - fadeBegin) / FADE_MS));
    // Smoothstep ease for ambient cross-fade
    const t = rawT * rawT * (3 - 2 * rawT);
    return {
      primary: mix(PALETTES[curIdx].primary, PALETTES[nextIdx].primary, t),
      secondary: mix(PALETTES[curIdx].secondary, PALETTES[nextIdx].secondary, t)
    };
  }

  function injectStyles() {
    if (document.getElementById("freq-low-freq-styles")) return;
    const st = document.createElement("style");
    st.id = "freq-low-freq-styles";
    st.textContent = `
      .low-freq-viz-canvas {
        position: absolute;
        inset: 0;
        width: 100%;
        height: 100%;
        z-index: 1;
        pointer-events: none;
        display: block;
        opacity: 0;
        transition: opacity 0.65s ease;
      }
      #lyrics-stage.low-freq-active .low-freq-viz-canvas {
        opacity: 0.92;
      }
      #lyrics-stage.low-freq-active .stage-backdrop {
        opacity: 0.24;
        transition: opacity 0.65s ease;
      }
      body.stage-immersion .low-freq-viz-canvas {
        opacity: 0 !important;
      }
      .lf-opt-row {
        margin-top: 12px;
        padding-top: 12px;
        border-top: 1px solid rgba(255, 255, 255, 0.10);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
      }
      .lf-opt-meta {
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .lf-opt-title {
        font-size: 13px;
        font-weight: 600;
        color: inherit;
      }
      .lf-opt-sub {
        font-size: 11px;
        opacity: 0.68;
      }
      .lf-opt-toggle {
        padding: 5px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: rgba(255, 255, 255, 0.08);
        color: inherit;
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        transition: background 0.2s ease, border-color 0.2s ease;
      }
      .lf-opt-toggle.is-on {
        background: var(--accent, #38bdf8);
        border-color: transparent;
        color: #090a0d;
      }
    `;
    document.head.appendChild(st);
  }

  function initMotes() {
    motes = [];
    for (let i = 0; i < 42; i++) {
      const side = Math.random();
      const xFrac = side < 0.42
        ? 0.04 + Math.random() * 0.26
        : side < 0.84
          ? 0.70 + Math.random() * 0.26
          : 0.30 + Math.random() * 0.40;
      motes.push({
        xFrac,
        yOffset: (Math.random() - 0.5) * 260,
        r: 1.3 + Math.random() * 3.4,
        vx: (Math.random() - 0.5) * 0.00018,
        vy: -0.08 - Math.random() * 0.22,
        phase: Math.random() * Math.PI * 2,
        pulseSpeed: 0.6 + Math.random() * 1.1,
        useSecondary: Math.random() > 0.55
      });
    }
  }

  function isStageActive() {
    if (!enabled) return false;
    if (document.body.classList.contains("stage-immersion")) return false;
    const el = document.getElementById("lyrics-stage");
    if (!el || el.classList.contains("hidden")) return false;
    const cs = getComputedStyle(el);
    return cs.display !== "none" && cs.visibility !== "hidden" && el.getBoundingClientRect().width > 0;
  }

  function resize() {
    if (!canvas) return;
    const rect = canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = rect.width;
    height = rect.height;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function waveY(u, t, strandIdx, maxAmp) {
    const edgeFade = Math.pow(Math.sin(Math.PI * u), 1.35);
    const leftLobe = Math.exp(-Math.pow((u - 0.16) / 0.13, 2));
    const rightLobe = Math.exp(-Math.pow((u - 0.84) / 0.13, 2));
    const centerBridge = 0.36 * Math.exp(-Math.pow((u - 0.5) / 0.22, 2));
    const env = edgeFade * (0.22 + 0.98 * (leftLobe + rightLobe) + centerBridge);

    const f1 = 6.2 + Math.sin(t * 0.24) * 0.85;
    const f2 = 10.6 + Math.cos(t * 0.19) * 1.05;
    const f3 = 3.1 + Math.sin(t * 0.15) * 0.35;

    const phaseShift = strandIdx * 0.26;
    const ampScale = Math.max(0.28, 1 - strandIdx * 0.15);

    const signal =
      Math.sin(u * f1 * Math.PI * 2 - t * 1.05 + phaseShift) * 0.56 +
      Math.sin(u * f2 * Math.PI * 2 + t * 0.68 - phaseShift * 0.7) * 0.30 +
      Math.sin(u * f3 * Math.PI * 2 - t * 0.42 + phaseShift * 0.4) * 0.14;

    return height * 0.5 + signal * env * maxAmp * ampScale;
  }

  function drawFrame(now) {
    if (!ctx || width === 0 || height === 0) return;
    const t = (now - startTime) * 0.001;
    const pal = getActiveColors(now);
    const glow = rgba(pal.primary, 0.55);

    ctx.clearRect(0, 0, width, height);

    const maxAmp = Math.min(height * 0.15, 118);
    const step = Math.max(4, Math.floor(width / 240));

    const makeGrad = (alpha) => {
      const g = ctx.createLinearGradient(0, 0, width, 0);
      g.addColorStop(0.0, rgba(pal.primary, alpha * 0.35));
      g.addColorStop(0.22, rgba(pal.primary, alpha));
      g.addColorStop(0.50, rgba(pal.secondary, alpha * 0.92));
      g.addColorStop(0.78, rgba(pal.primary, alpha));
      g.addColorStop(1.0, rgba(pal.secondary, alpha * 0.35));
      return g;
    };

    // 1. 5 wispy echo ribbons
    const ribbonCount = 5;
    for (let s = ribbonCount; s >= 1; s--) {
      const alpha = 0.32 * (1 - (s - 1) / (ribbonCount + 0.6));
      ctx.beginPath();
      for (let x = 0; x <= width; x += step) {
        const y = waveY(x / width, t, s, maxAmp);
        if (x === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = makeGrad(alpha);
      ctx.lineWidth = Math.max(0.8, 1.35 - s * 0.12);
      ctx.shadowBlur = 0;
      ctx.stroke();
    }

    // 2. Primary signature sine wave
    ctx.save();
    ctx.beginPath();
    for (let x = 0; x <= width; x += step) {
      const y = waveY(x / width, t, 0, maxAmp);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = makeGrad(0.86);
    ctx.lineWidth = 2.4;
    ctx.shadowColor = glow;
    ctx.shadowBlur = 16;
    ctx.stroke();
    ctx.restore();

    // 3. Floaty bokeh motes
    for (const m of motes) {
      if (!reducedMotion) {
        m.xFrac += m.vx;
        m.yOffset += m.vy;
        if (m.yOffset < -170) m.yOffset = 170;
        if (m.xFrac < 0.02) m.xFrac = 0.98;
        if (m.xFrac > 0.98) m.xFrac = 0.02;
      }
      const x = m.xFrac * width;
      const y = height * 0.5 + m.yOffset + Math.sin(t * 0.7 + m.phase) * 8;
      const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * m.pulseSpeed + m.phase));
      const a = pulse * 0.78;
      const c = m.useSecondary ? pal.secondary : pal.primary;

      const rad = ctx.createRadialGradient(x, y, 0, x, y, m.r * 2.4);
      rad.addColorStop(0, rgba(c, Math.min(1, a)));
      rad.addColorStop(0.45, rgba(c, a * 0.42));
      rad.addColorStop(1, rgba(c, 0));

      ctx.beginPath();
      ctx.fillStyle = rad;
      ctx.arc(x, y, m.r * 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function loop(now) {
    if (!isStageActive() || document.hidden) {
      rafId = null;
      return;
    }
    if (now - lastFrameMs >= 16) {
      lastFrameMs = now;
      drawFrame(now);
    }
    if (!reducedMotion) {
      rafId = requestAnimationFrame(loop);
    } else {
      rafId = null;
    }
  }

  function syncState() {
    const stageEl = document.getElementById("lyrics-stage");
    if (stageEl) stageEl.classList.toggle("low-freq-active", enabled && !stageEl.classList.contains("hidden"));
    if (!canvas) return;
    if (!isStageActive()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      return;
    }
    resize();
    if (!rafId) {
      if (reducedMotion) drawFrame(performance.now());
      else rafId = requestAnimationFrame(loop);
    }
  }

  function setEnabled(val) {
    enabled = Boolean(val);
    try { localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0"); } catch (_) {}
    const btn = document.getElementById("lf-viz-toggle-btn");
    if (btn) {
      btn.classList.toggle("is-on", enabled);
      btn.textContent = enabled ? "On" : "Off";
    }
    if (enabled) jumpRandomPalette();
    syncState();
  }

  function ensureOptionsControl() {
    const drawer = document.getElementById("stage-drawer-options");
    if (!drawer || drawer.classList.contains("hidden") || !drawer.children.length) return;
    if (drawer.querySelector("#lf-viz-option")) return;

    const row = document.createElement("div");
    row.id = "lf-viz-option";
    row.className = "lf-opt-row";
    row.innerHTML = `
      <div class="lf-opt-meta">
        <span class="lf-opt-title">Low Frequency</span>
        <span class="lf-opt-sub">Ambient sine wave with auto-cycling palettes</span>
      </div>
      <button id="lf-viz-toggle-btn" type="button" class="lf-opt-toggle ${enabled ? "is-on" : ""}">${enabled ? "On" : "Off"}</button>
    `;
    row.querySelector("#lf-viz-toggle-btn")?.addEventListener("click", (e) => {
      e.stopPropagation();
      setEnabled(!enabled);
    });
    drawer.appendChild(row);
  }

  function checkTrackChange() {
    const title = document.getElementById("stage-title")?.textContent?.trim() || "";
    const sub = document.getElementById("stage-sub")?.textContent?.trim() || "";
    const key = `${title}|${sub}`;
    if (title && key !== lastTrackKey) {
      lastTrackKey = key;
      jumpRandomPalette();
    }
  }

  function init() {
    const stageEl = document.getElementById("lyrics-stage");
    if (!stageEl || document.getElementById("low-frequency-canvas")) return;

    injectStyles();
    canvas = document.createElement("canvas");
    canvas.id = "low-frequency-canvas";
    canvas.className = "low-freq-viz-canvas";
    canvas.setAttribute("aria-hidden", "true");

    const scrim = stageEl.querySelector(".stage-scrim");
    if (scrim && scrim.nextSibling) stageEl.insertBefore(canvas, scrim.nextSibling);
    else stageEl.prepend(canvas);

    ctx = canvas.getContext("2d");
    initMotes();

    window.addEventListener("resize", () => {
      if (isStageActive()) {
        resize();
        if (reducedMotion) drawFrame(performance.now());
      }
    });
    document.addEventListener("visibilitychange", syncState);

    const stageObs = new MutationObserver(() => {
      checkTrackChange();
      syncState();
    });
    stageObs.observe(stageEl, { attributes: true, attributeFilter: ["class", "style"] });
    stageObs.observe(document.body, { attributes: true, attributeFilter: ["class"] });

    const titleEl = document.getElementById("stage-title");
    if (titleEl) {
      new MutationObserver(checkTrackChange).observe(titleEl, { childList: true, characterData: true, subtree: true });
    }

    const drawer = document.getElementById("stage-drawer-options");
    if (drawer) {
      new MutationObserver(ensureOptionsControl).observe(drawer, {
        childList: true,
        attributes: true,
        attributeFilter: ["class"]
      });
      ensureOptionsControl();
    }

    syncState();
  }

  window.FreqLowFrequencyViz = { setEnabled, isEnabled: () => enabled, nextPalette: jumpRandomPalette };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();