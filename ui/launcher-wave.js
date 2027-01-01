(() => {
  let canvas = null;
  let ctx = null;
  let rafId = null;
  let palette = null;
  let motes = [];
  let width = 0;
  let height = 0;
  let dpr = 1;
  let startTime = performance.now();
  const reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const probeCanvas = document.createElement("canvas");
  probeCanvas.width = 1;
  probeCanvas.height = 1;
  const probeCtx = probeCanvas.getContext("2d", { willReadFrequently: true });

  function parseColor(str, fallback = { r: 56, g: 189, b: 248 }) {
    if (!str || !probeCtx) return fallback;
    try {
      probeCtx.clearRect(0, 0, 1, 1);
      probeCtx.fillStyle = "#000000";
      probeCtx.fillStyle = str.trim();
      probeCtx.fillRect(0, 0, 1, 1);
      const d = probeCtx.getImageData(0, 0, 1, 1).data;
      return { r: d[0], g: d[1], b: d[2] };
    } catch {
      return fallback;
    }
  }

  function luminance(c) {
    return (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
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

  function computePalette() {
    const launcher = document.getElementById("launcher-screen");
    const bodyCs = getComputedStyle(document.body);
    const screenCs = launcher ? getComputedStyle(launcher) : bodyCs;

    const bgColor = parseColor(screenCs.backgroundColor || bodyCs.getPropertyValue("--bg"), { r: 9, g: 10, b: 13 });
    const accent = parseColor(bodyCs.getPropertyValue("--accent"), { r: 56, g: 189, b: 248 });
    const green = parseColor(bodyCs.getPropertyValue("--green"), { r: 74, g: 222, b: 128 });
    const isLight = luminance(bgColor) > 0.52;

    if (isLight) {
      const ink = { r: 18, g: 22, b: 28 };
      const secondary = mix(ink, accent, 0.42);
      return {
        isLight: true,
        primary: ink,
        secondary,
        glow: rgba(ink, 0.14),
        mainAlpha: 0.68,
        ribbonBaseAlpha: 0.24,
        moteAlphaScale: 0.55
      };
    }

    const isDefaultLauncher = document.body.classList.contains("launcher-theme-default");
    const themeName = (document.body.dataset.theme || "").toLowerCase();
    const isBlueish = isDefaultLauncher || themeName === "ambient" || themeName === "napster" || themeName === "";

    const primary = isBlueish
      ? { r: 96, g: 210, b: 255 }
      : mix(accent, { r: 220, g: 245, b: 255 }, 0.22);

    const secondary = isBlueish
      ? { r: 64, g: 224, b: 196 }
      : mix(green, accent, 0.45);

    return {
      isLight: false,
      primary,
      secondary,
      glow: rgba(primary, 0.55),
      mainAlpha: 0.88,
      ribbonBaseAlpha: 0.34,
      moteAlphaScale: 0.85
    };
  }

  function initMotes() {
    motes = [];
    const count = 42;
    for (let i = 0; i < count; i++) {
      // Cluster slightly more on the left and right flanks so they stay visible around the launcher card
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

  function isLauncherOpen() {
    const el = document.getElementById("launcher-screen");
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

    // Gentle organic frequency breathing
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
    if (!ctx || !palette || width === 0 || height === 0) return;
    const t = (now - startTime) * 0.001;
    ctx.clearRect(0, 0, width, height);

    const maxAmp = Math.min(height * 0.15, 118);
    const step = Math.max(4, Math.floor(width / 240));

    // Horizontal two-tone gradient
    const makeGrad = (alpha) => {
      const g = ctx.createLinearGradient(0, 0, width, 0);
      g.addColorStop(0.0, rgba(palette.primary, alpha * 0.35));
      g.addColorStop(0.22, rgba(palette.primary, alpha));
      g.addColorStop(0.50, rgba(palette.secondary, alpha * 0.92));
      g.addColorStop(0.78, rgba(palette.primary, alpha));
      g.addColorStop(1.0, rgba(palette.secondary, alpha * 0.35));
      return g;
    };

    // 1. Draw subtle wispy echo ribbons (back to front)
    const ribbonCount = 5;
    for (let s = ribbonCount; s >= 1; s--) {
      const alpha = palette.ribbonBaseAlpha * (1 - (s - 1) / (ribbonCount + 0.6));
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

    // 2. Draw primary bright signature wave
    ctx.save();
    ctx.beginPath();
    for (let x = 0; x <= width; x += step) {
      const y = waveY(x / width, t, 0, maxAmp);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = makeGrad(palette.mainAlpha);
    ctx.lineWidth = palette.isLight ? 2.1 : 2.4;
    ctx.shadowColor = palette.glow;
    ctx.shadowBlur = palette.isLight ? 8 : 16;
    ctx.stroke();
    ctx.restore();

    // 3. Draw floaty dusty circles (bokeh motes)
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
      const a = pulse * palette.moteAlphaScale;
      const c = m.useSecondary ? palette.secondary : palette.primary;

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
    if (!isLauncherOpen() || document.hidden) {
      rafId = null;
      return;
    }
    drawFrame(now);
    if (!reducedMotion) {
      rafId = requestAnimationFrame(loop);
    } else {
      rafId = null;
    }
  }

  function syncState() {
    if (!canvas) return;
    if (!isLauncherOpen()) {
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      return;
    }
    resize();
    palette = computePalette();
    if (!rafId) {
      if (reducedMotion) drawFrame(performance.now());
      else rafId = requestAnimationFrame(loop);
    }
  }

  function init() {
    const launcher = document.getElementById("launcher-screen");
    if (!launcher) return;
    if (document.getElementById("launcher-wave-canvas")) return;

    canvas = document.createElement("canvas");
    canvas.id = "launcher-wave-canvas";
    canvas.className = "launcher-wave-canvas";
    canvas.setAttribute("aria-hidden", "true");

    const bg = launcher.querySelector(".launcher-bg");
    if (bg && bg.nextSibling) launcher.insertBefore(canvas, bg.nextSibling);
    else launcher.prepend(canvas);

    ctx = canvas.getContext("2d");
    initMotes();

    window.addEventListener("resize", () => {
      if (isLauncherOpen()) {
        resize();
        if (reducedMotion) drawFrame(performance.now());
      }
    });
    document.addEventListener("visibilitychange", syncState);

    const obs = new MutationObserver(() => {
      palette = computePalette();
      syncState();
    });
    obs.observe(launcher, { attributes: true, attributeFilter: ["class", "style"] });
    obs.observe(document.body, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });

    syncState();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();