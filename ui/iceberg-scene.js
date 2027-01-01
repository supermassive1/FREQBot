(() => {
  // ================= FREQ GENRE ICEBERG — ILLUSTRATED LIVING OCEAN SCENE =================
  // Hand-crafted painterly 60 FPS canvas illustration matching FREQ's Island Life art direction:
  //   - Cached static sky/ocean/seabed backdrop + paper grain for locked 60 FPS performance
  //   - Sunlit coastal-arctic sky, drifting clouds, gliding seagulls & surface boat fisherman
  //     with a vibing boombox and periodic artist-name fishing bites
  //   - Monumental faceted iceberg rising above a shimmering animated waterline
  //   - Balanced multi-depth sea life: dual fish schools, gliding manta ray, sea turtle,
  //     glowing jellyfish, lanternfish & deep prey, giant squid, abyssal anglerfish
  //   - Smooth 60 FPS mythic sea monster that periodically swims upward to hunt & consume prey
  //   - Interactive abyssal Ocean Floor treasure chest that opens with golden light, floating
  //     golden music notes, and unlocks the Sunken Hoard achievement

  let activeCanvas = null;
  let stageEl = null;
  let ctx = null;
  let bgCanvas = null;
  let resizeObserver = null;
  let rafId = null;
  let dpr = 1;
  let sw = 0;
  let sh = 0;
  let simTime = 0;
  let lastTs = 0;
  let reducedMotion = false;
  let paperGrain = null;

  let clouds = [];
  let gulls = [];
  let fishSchool = [];
  let reefFish = [];
  let jellyfish = [];
  let preyFish = [];
  let bubbles = [];
  let plankton = [];
  let notes = [];
  let burstEffects = [];
  let boomboxNotes = [];
  let treasureSparkles = [];
  let turtle = null;
  let manta = null;
  let squid = null;
  let angler = null;
  let monster = null;
  let fisherman = null;
  let treasure = null;
  let sceneArtists = [];
  let chestHovered = false;

  let onStageClick = null;
  let onStageMove = null;
  let onStageLeave = null;

  function clamp01(v) {
    return Math.max(0, Math.min(1, v));
  }

  function smoothstep(a, b, x) {
    const t = clamp01((x - a) / (b - a));
    return t * t * (3 - 2 * t);
  }

  function waveYAt(x, waterY, t) {
    return waterY + Math.sin(x * 0.014 + t * 1.35) * 2.5 + Math.cos(x * 0.031 - t * 0.9) * 1.15;
  }

  function ensurePaperGrain(c) {
    if (paperGrain !== null) return paperGrain;
    try {
      const tile = document.createElement("canvas");
      tile.width = 128;
      tile.height = 128;
      const tctx = tile.getContext("2d");
      if (!tctx) {
        paperGrain = false;
        return null;
      }
      let seed = 418923;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };
      for (let i = 0; i < 520; i++) {
        const x = rand() * 128;
        const y = rand() * 128;
        const a = 0.02 + rand() * 0.04;
        tctx.fillStyle = rand() > 0.35
          ? `rgba(255, 252, 245, ${a.toFixed(3)})`
          : `rgba(140, 185, 220, ${(a * 0.6).toFixed(3)})`;
        tctx.fillRect(x, y, 1, 1);
      }
      paperGrain = c.createPattern(tile, "repeat") || false;
      return paperGrain || null;
    } catch {
      paperGrain = false;
      return null;
    }
  }

  function rebuildStaticBackdrop() {
    if (sw <= 20 || sh <= 20) return;
    if (!bgCanvas) bgCanvas = document.createElement("canvas");
    bgCanvas.width = Math.round(sw * dpr);
    bgCanvas.height = Math.round(sh * dpr);
    const c = bgCanvas.getContext("2d");
    if (!c) return;

    const w = sw;
    const h = sh;
    const waterY = h * 0.22;

    c.save();
    c.scale(dpr, dpr);

    // 1. Warm luminous Island-Life sky transitioning to arctic horizon mist
    const skyGrad = c.createLinearGradient(0, 0, 0, waterY);
    skyGrad.addColorStop(0.0, "#3b88d4");
    skyGrad.addColorStop(0.45, "#6fb9ed");
    skyGrad.addColorStop(0.82, "#b5e2fa");
    skyGrad.addColorStop(1.0, "#ddf3ff");
    c.fillStyle = skyGrad;
    c.fillRect(0, 0, w, waterY + 2);

    // Soft warm sunlight bloom on upper-left sky
    const sunX = w * 0.16;
    const sunY = waterY * 0.30;
    const sunGlow = c.createRadialGradient(sunX, sunY, 6, sunX, sunY, w * 0.34);
    sunGlow.addColorStop(0.0, "rgba(255, 250, 228, 0.88)");
    sunGlow.addColorStop(0.18, "rgba(255, 244, 210, 0.36)");
    sunGlow.addColorStop(0.55, "rgba(195, 236, 255, 0.10)");
    sunGlow.addColorStop(1.0, "rgba(195, 236, 255, 0)");
    c.fillStyle = sunGlow;
    c.fillRect(0, 0, w, waterY);

    // Soft painted sun disc
    c.fillStyle = "rgba(255, 252, 238, 0.92)";
    c.beginPath();
    c.arc(sunX, sunY, Math.max(14, Math.min(24, w * 0.022)), 0, Math.PI * 2);
    c.fill();

    // 2. Seamless continuous ocean depth column (surface turquoise to abyssal floor)
    const oceanGrad = c.createLinearGradient(0, waterY, 0, h);
    oceanGrad.addColorStop(0.0, "#1da7cc");
    oceanGrad.addColorStop(0.11, "#117ea9");
    oceanGrad.addColorStop(0.28, "#0b5486");
    oceanGrad.addColorStop(0.50, "#07305c");
    oceanGrad.addColorStop(0.72, "#041936");
    oceanGrad.addColorStop(0.88, "#030c1c");
    oceanGrad.addColorStop(1.0, "#02050d");
    c.fillStyle = oceanGrad;
    c.fillRect(0, waterY, w, h - waterY);

    // 3. Static distant trench ridge & foreground abyssal seabed floor
    const floorBase = h * 0.945;
    c.fillStyle = "#040914";
    c.beginPath();
    c.moveTo(0, h);
    c.lineTo(0, floorBase - 14);
    c.quadraticCurveTo(w * 0.16, floorBase - 34, w * 0.34, floorBase - 10);
    c.quadraticCurveTo(w * 0.54, floorBase + 4, w * 0.74, floorBase - 24);
    c.quadraticCurveTo(w * 0.90, floorBase - 36, w, floorBase - 14);
    c.lineTo(w, h);
    c.closePath();
    c.fill();

    const sandGrad = c.createLinearGradient(0, floorBase - 6, 0, h);
    sandGrad.addColorStop(0, "#0b1628");
    sandGrad.addColorStop(1, "#040812");
    c.fillStyle = sandGrad;
    c.beginPath();
    c.moveTo(0, h);
    c.lineTo(0, floorBase + 6);
    c.bezierCurveTo(w * 0.25, floorBase - 8, w * 0.52, floorBase + 14, w * 0.78, floorBase - 4);
    c.quadraticCurveTo(w * 0.91, floorBase - 10, w, floorBase + 4);
    c.lineTo(w, h);
    c.closePath();
    c.fill();

    // Subtle weathered sunken anchor on bottom-left seabed
    c.save();
    c.translate(w * 0.12, floorBase + 8);
    c.rotate(-0.42);
    c.strokeStyle = "rgba(86, 118, 152, 0.45)";
    c.lineWidth = 3.2;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(0, -18);
    c.lineTo(0, 14);
    c.moveTo(-10, -10);
    c.lineTo(10, -10);
    c.moveTo(-15, 6);
    c.quadraticCurveTo(0, 20, 15, 6);
    c.stroke();
    c.beginPath();
    c.arc(0, -21, 3.6, 0, Math.PI * 2);
    c.stroke();
    c.restore();

    // Tactile cold-press watercolor grain pre-baked into the static backdrop
    const grain = ensurePaperGrain(c);
    if (grain) {
      c.save();
      c.globalAlpha = 0.52;
      c.fillStyle = grain;
      c.fillRect(0, 0, w, h * 0.65);
      c.restore();
    }

    c.restore();
  }

  function initEntities(opts = {}) {
    let seed = 90217;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    sceneArtists = Array.isArray(opts.artists)
      ? opts.artists.map((a) => String(a || "").trim()).filter(Boolean)
      : [];

    clouds = [
      { xFrac: 0.14, yFrac: 0.065, scale: 0.95, speed: 5.5, puffs: 4, alpha: 0.72 },
      { xFrac: 0.48, yFrac: 0.042, scale: 0.74, speed: 3.8, puffs: 3, alpha: 0.56 },
      { xFrac: 0.80, yFrac: 0.088, scale: 1.05, speed: 4.8, puffs: 4, alpha: 0.68 },
      { xFrac: 0.95, yFrac: 0.135, scale: 0.64, speed: 6.2, puffs: 3, alpha: 0.46 }
    ];

    gulls = [
      { xFrac: 0.24, yFrac: 0.095, dir: 1, speed: 14, scale: 0.92, phase: 0.4 },
      { xFrac: 0.31, yFrac: 0.072, dir: 1, speed: 11, scale: 0.72, phase: 2.1 },
      { xFrac: 0.74, yFrac: 0.115, dir: -1, speed: 13, scale: 0.84, phase: 4.0 }
    ];

    // Primary shallow sunlit fish school (29% - 37% depth)
    fishSchool = [];
    for (let i = 0; i < 12; i++) {
      const col = i % 4;
      const row = Math.floor(i / 4);
      fishSchool.push({
        ox: (col - 1.5) * 25 + (rand() - 0.5) * 14,
        oy: (row - 1) * 15 + (rand() - 0.5) * 9,
        size: 6.4 + rand() * 3.6,
        phase: rand() * Math.PI * 2,
        tint: i % 3
      });
    }

    // Counter-swimming smaller sunlit darting fish cluster (25.5% - 30% depth)
    reefFish = [];
    for (let i = 0; i < 7; i++) {
      reefFish.push({
        ox: (i - 3) * 19 + (rand() - 0.5) * 10,
        oy: ((i % 3) - 1) * 11 + (rand() - 0.5) * 6,
        size: 4.8 + rand() * 2.4,
        phase: rand() * Math.PI * 2,
        tint: i % 2
      });
    }

    // Translucent twilight jellyfish (44% - 62% depth)
    jellyfish = [
      { xFrac: 0.10, yFrac: 0.48, scale: 1.02, phase: 0.2, hue: "cyan" },
      { xFrac: 0.16, yFrac: 0.58, scale: 0.72, phase: 2.5, hue: "violet" },
      { xFrac: 0.86, yFrac: 0.53, scale: 0.90, phase: 4.3, hue: "cyan" },
      { xFrac: 0.78, yFrac: 0.62, scale: 0.68, phase: 1.1, hue: "violet" }
    ];

    // Mid-water sea turtle (41% - 47% depth)
    turtle = {
      xFrac: 0.82,
      yFrac: 0.43,
      dir: -1,
      speed: 11.5,
      scale: 0.95,
      phase: 1.1
    };

    // Graceful gliding manta ray in upper twilight (49% - 54% depth)
    manta = {
      xFrac: 0.20,
      yFrac: 0.515,
      dir: 1,
      speed: 14.5,
      scale: 0.96,
      phase: 0.7
    };

    // Deep-water prey fish & glowing lanternfish (58% - 79% depth) — adds ocean life AND hunted by the sea monster!
    preyFish = [
      { id: 0, x: 0.22, y: 0.64, baseY: 0.64, dir: 1, speed: 0.022, size: 9.2, phase: 0.4, kind: "lantern", alive: true, respawnTimer: 0 },
      { id: 1, x: 0.74, y: 0.72, baseY: 0.72, dir: -1, speed: 0.025, size: 10.2, phase: 1.9, kind: "perch", alive: true, respawnTimer: 0 },
      { id: 2, x: 0.36, y: 0.77, baseY: 0.77, dir: 1, speed: 0.019, size: 8.6, phase: 3.2, kind: "lantern", alive: true, respawnTimer: 0 },
      { id: 3, x: 0.64, y: 0.60, baseY: 0.60, dir: -1, speed: 0.027, size: 9.0, phase: 4.5, kind: "silver", alive: true, respawnTimer: 0 },
      { id: 4, x: 0.14, y: 0.74, baseY: 0.74, dir: 1, speed: 0.021, size: 8.2, phase: 5.4, kind: "lantern", alive: true, respawnTimer: 0 }
    ];

    // Shadowy deep-water giant squid (66% - 73% depth)
    squid = {
      xFrac: 0.84,
      yFrac: 0.685,
      dir: -1,
      speed: 7.8,
      scale: 1.0,
      phase: 0.8
    };

    // Spooky abyssal anglerfish cruising the trench (82% - 87% depth)
    angler = {
      xFrac: 0.17,
      yFrac: 0.845,
      dir: 1,
      speed: 6.4,
      scale: 1.06,
      phase: 0.3
    };

    // Stateful 60 FPS mythic sea monster with smooth hunting dives up to consume prey
    monster = {
      mode: "lurk",      // lurk | cruise | hunt_rise | hunt_strike | hunt_descend
      timer: 2.2,        // First sighting arrives swiftly
      appearanceCount: 0,
      dir: 1,
      x: -220,
      y: 0,
      vx: 0,
      vy: 0,
      baseYFrac: 0.90,
      jawOpen: 0,
      chompTimer: 0,
      targetPreyId: -1,
      trail: [],
      alpha: 0
    };

    // Surface boat fisherman with boombox & periodic unreelable artist-name bites
    fisherman = {
      xFrac: 0.785,
      phase: 0.6,
      state: "idle",     // idle | nibble | tug | snap
      timer: 6.5,
      hookedName: "",
      biteIdx: 0,
      noteTimer: 0.4,
      tugStrength: 0
    };

    // Abyssal Ocean Floor clickable treasure chest
    const alreadyOpen = Boolean(opts.treasureFound);
    treasure = {
      xFrac: 0.32,
      yOffset: 4,
      opened: alreadyOpen,
      openProgress: alreadyOpen ? 1 : 0,
      glintPhase: 0.8,
      pulseBoost: 0,
      hitBox: { x: 0, y: 0, w: 0, h: 0 }
    };

    burstEffects = [];
    boomboxNotes = [];
    treasureSparkles = [];

    // Rising underwater bubbles
    bubbles = [];
    for (let i = 0; i < 34; i++) {
      bubbles.push({
        xFrac: 0.05 + rand() * 0.90,
        yFrac: 0.24 + rand() * 0.68,
        r: 1.4 + rand() * 3.1,
        speed: 7.5 + rand() * 14,
        wobble: rand() * Math.PI * 2,
        alpha: 0.16 + rand() * 0.26
      });
    }

    // Bioluminescent plankton & drifting marine snow motes
    plankton = [];
    for (let i = 0; i < 44; i++) {
      plankton.push({
        xFrac: 0.04 + rand() * 0.92,
        yFrac: 0.38 + rand() * 0.58,
        r: 0.9 + rand() * 1.7,
        phase: rand() * Math.PI * 2,
        speed: 0.6 + rand() * 1.4,
        warm: rand() < 0.26
      });
    }

    // Subtle floating hand-drawn music notes across depth zones
    notes = [
      { xFrac: 0.20, yFrac: 0.145, kind: "double", scale: 0.92, phase: 0.3, zone: "sky" },
      { xFrac: 0.13, yFrac: 0.315, kind: "single", scale: 0.88, phase: 3.1, zone: "shallow" },
      { xFrac: 0.86, yFrac: 0.335, kind: "double", scale: 0.84, phase: 4.6, zone: "shallow" },
      { xFrac: 0.21, yFrac: 0.525, kind: "single", scale: 0.86, phase: 1.2, zone: "mid" },
      { xFrac: 0.79, yFrac: 0.610, kind: "double", scale: 0.80, phase: 5.0, zone: "mid" },
      { xFrac: 0.14, yFrac: 0.755, kind: "single", scale: 0.82, phase: 2.7, zone: "deep" },
      { xFrac: 0.70, yFrac: 0.895, kind: "double", scale: 0.90, phase: 0.8, zone: "abyss" }
    ];
  }

  function spawnChompBurst(x, y, color = "94, 234, 212") {
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + (Math.random() - 0.5) * 0.35;
      const spd = 22 + Math.random() * 46;
      burstEffects.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 10,
        r: 1.8 + Math.random() * 2.8,
        life: 0,
        maxLife: 0.75 + Math.random() * 0.45,
        color,
        isBubble: i % 2 === 0
      });
    }
  }

  function spawnTreasureBurst(x, y, count = 14) {
    for (let i = 0; i < count; i++) {
      const spread = (Math.random() - 0.5) * 1.4;
      treasureSparkles.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y - 8 - Math.random() * 10,
        vx: Math.sin(spread) * (16 + Math.random() * 34),
        vy: -(24 + Math.random() * 48),
        life: 0,
        maxLife: 1.4 + Math.random() * 1.2,
        isNote: i % 3 === 0,
        scale: 0.65 + Math.random() * 0.55,
        phase: Math.random() * Math.PI * 2
      });
    }
  }

  function drawSkyDynamic(c, w, h, t) {
    // Drifting painterly clouds
    for (const cl of clouds) {
      const cx = ((cl.xFrac * w + t * cl.speed) % (w + 220)) - 110;
      const cy = cl.yFrac * h;
      const s = cl.scale * Math.max(0.75, Math.min(1.15, w / 980));
      c.save();
      c.translate(cx, cy);
      c.scale(s, s);
      c.fillStyle = `rgba(246, 252, 255, ${(cl.alpha * 0.88).toFixed(3)})`;
      c.beginPath();
      c.arc(-34, 4, 18, 0, Math.PI * 2);
      c.arc(-10, -6, 25, 0, Math.PI * 2);
      c.arc(18, -2, 21, 0, Math.PI * 2);
      if (cl.puffs >= 4) c.arc(40, 6, 15, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // Gliding coastal seagulls above the peak
    for (const g of gulls) {
      const gx = ((g.xFrac * w + t * g.speed * g.dir + w * 4) % (w + 120)) - 60;
      const gy = g.yFrac * h + Math.sin(t * 1.4 + g.phase) * 5;
      const flap = Math.sin(t * 3.8 + g.phase) * 4.5;
      const s = g.scale * Math.max(0.78, Math.min(1.08, w / 960));
      c.save();
      c.translate(gx, gy);
      c.scale(g.dir * s, s);
      c.strokeStyle = "rgba(24, 54, 86, 0.72)";
      c.lineWidth = 1.9;
      c.lineCap = "round";
      c.beginPath();
      c.moveTo(-11, -1 + flap * 0.7);
      c.quadraticCurveTo(-5, -6 - flap * 0.5, 0, 0);
      c.quadraticCurveTo(5, -6 - flap * 0.5, 11, -1 + flap * 0.7);
      c.stroke();
      c.restore();
    }
  }

  function drawSunRays(c, w, h, waterY, t) {
    c.save();
    c.globalCompositeOperation = "screen";
    const rayCount = 5;
    for (let i = 0; i < rayCount; i++) {
      const rx = w * (0.14 + i * 0.17) + Math.sin(t * 0.35 + i * 1.3) * 14;
      const topW = 28 + (i % 3) * 16;
      const spread = 92 + (i % 2) * 50;
      const rayH = (h - waterY) * (0.34 + (i % 3) * 0.07);
      const pulse = 0.065 + 0.025 * Math.sin(t * 0.8 + i * 1.7);
      const rayGrad = c.createLinearGradient(rx, waterY, rx + spread * 0.5, waterY + rayH);
      rayGrad.addColorStop(0.0, `rgba(145, 240, 255, ${pulse.toFixed(3)})`);
      rayGrad.addColorStop(0.55, `rgba(56, 189, 248, ${(pulse * 0.40).toFixed(3)})`);
      rayGrad.addColorStop(1.0, "rgba(14, 116, 144, 0)");
      c.fillStyle = rayGrad;
      c.beginPath();
      c.moveTo(rx - topW * 0.5, waterY);
      c.lineTo(rx + topW * 0.5, waterY);
      c.lineTo(rx + spread, waterY + rayH);
      c.lineTo(rx + spread - topW * 2.1, waterY + rayH);
      c.closePath();
      c.fill();
    }
    c.restore();
  }

  function drawIceberg(c, w, h, waterY, t) {
    const cx = w * 0.50;
    const iceW = Math.min(w * 0.56, 540);
    const halfTop = iceW * 0.36;
    const halfSub = iceW * 0.54;
    const peakY = h * 0.055;
    const keelY = h * 0.815;
    const bob = Math.sin(t * 0.55) * 1.8;

    c.save();
    c.translate(0, bob);

    const subOutline = [
      [cx - halfTop * 0.94, waterY],
      [cx - halfSub * 0.82, waterY + (keelY - waterY) * 0.14],
      [cx - halfSub * 0.96, waterY + (keelY - waterY) * 0.34],
      [cx - halfSub * 0.78, waterY + (keelY - waterY) * 0.56],
      [cx - halfSub * 0.58, waterY + (keelY - waterY) * 0.74],
      [cx - halfSub * 0.28, waterY + (keelY - waterY) * 0.91],
      [cx - halfSub * 0.04, keelY],
      [cx + halfSub * 0.24, waterY + (keelY - waterY) * 0.87],
      [cx + halfSub * 0.48, waterY + (keelY - waterY) * 0.69],
      [cx + halfSub * 0.74, waterY + (keelY - waterY) * 0.52],
      [cx + halfSub * 0.90, waterY + (keelY - waterY) * 0.28],
      [cx + halfSub * 0.72, waterY + (keelY - waterY) * 0.12],
      [cx + halfTop * 0.92, waterY]
    ];

    const subGrad = c.createLinearGradient(cx - halfSub * 0.5, waterY, cx + halfSub * 0.4, keelY);
    subGrad.addColorStop(0.0, "#46cbe9");
    subGrad.addColorStop(0.24, "#1e8ec1");
    subGrad.addColorStop(0.52, "#115790");
    subGrad.addColorStop(0.78, "#0a3363");
    subGrad.addColorStop(1.0, "#051936");
    c.fillStyle = subGrad;
    c.beginPath();
    subOutline.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.closePath();
    c.fill();

    c.save();
    c.clip();

    const leftPlane = c.createLinearGradient(cx - halfSub, waterY, cx, keelY * 0.92);
    leftPlane.addColorStop(0, "rgba(165, 243, 252, 0.55)");
    leftPlane.addColorStop(0.38, "rgba(56, 189, 248, 0.30)");
    leftPlane.addColorStop(0.75, "rgba(14, 116, 178, 0.14)");
    leftPlane.addColorStop(1, "rgba(6, 36, 74, 0.04)");
    c.fillStyle = leftPlane;
    c.beginPath();
    c.moveTo(cx - halfTop * 0.94, waterY);
    c.lineTo(cx - halfSub * 0.96, waterY + (keelY - waterY) * 0.34);
    c.lineTo(cx - halfSub * 0.28, waterY + (keelY - waterY) * 0.91);
    c.lineTo(cx - halfSub * 0.05, waterY + (keelY - waterY) * 0.54);
    c.lineTo(cx - halfSub * 0.18, waterY + (keelY - waterY) * 0.22);
    c.lineTo(cx - halfTop * 0.08, waterY);
    c.closePath();
    c.fill();

    const ridgePlane = c.createLinearGradient(cx, waterY, cx + halfSub * 0.15, keelY);
    ridgePlane.addColorStop(0, "rgba(186, 244, 255, 0.38)");
    ridgePlane.addColorStop(0.42, "rgba(34, 168, 224, 0.24)");
    ridgePlane.addColorStop(1, "rgba(5, 25, 55, 0.08)");
    c.fillStyle = ridgePlane;
    c.beginPath();
    c.moveTo(cx - halfTop * 0.08, waterY);
    c.lineTo(cx - halfSub * 0.18, waterY + (keelY - waterY) * 0.22);
    c.lineTo(cx + halfSub * 0.06, waterY + (keelY - waterY) * 0.62);
    c.lineTo(cx - halfSub * 0.04, keelY);
    c.lineTo(cx + halfSub * 0.26, waterY + (keelY - waterY) * 0.72);
    c.lineTo(cx + halfSub * 0.30, waterY + (keelY - waterY) * 0.26);
    c.lineTo(cx + halfTop * 0.28, waterY);
    c.closePath();
    c.fill();

    const rightShade = c.createLinearGradient(cx + halfSub * 0.1, waterY, cx + halfSub, keelY);
    rightShade.addColorStop(0, "rgba(8, 56, 98, 0.34)");
    rightShade.addColorStop(0.55, "rgba(4, 26, 58, 0.56)");
    rightShade.addColorStop(1, "rgba(2, 10, 26, 0.78)");
    c.fillStyle = rightShade;
    c.beginPath();
    c.moveTo(cx + halfTop * 0.28, waterY);
    c.lineTo(cx + halfSub * 0.30, waterY + (keelY - waterY) * 0.26);
    c.lineTo(cx + halfSub * 0.06, waterY + (keelY - waterY) * 0.62);
    c.lineTo(cx - halfSub * 0.04, keelY);
    c.lineTo(cx + halfSub * 0.95, waterY + (keelY - waterY) * 0.52);
    c.lineTo(cx + halfTop * 0.95, waterY);
    c.closePath();
    c.fill();

    c.strokeStyle = "rgba(186, 246, 255, 0.22)";
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(cx - halfTop * 0.08, waterY);
    c.lineTo(cx - halfSub * 0.18, waterY + (keelY - waterY) * 0.22);
    c.lineTo(cx - halfSub * 0.05, waterY + (keelY - waterY) * 0.54);
    c.lineTo(cx - halfSub * 0.28, waterY + (keelY - waterY) * 0.91);
    c.moveTo(cx - halfSub * 0.18, waterY + (keelY - waterY) * 0.22);
    c.lineTo(cx - halfSub * 0.72, waterY + (keelY - waterY) * 0.38);
    c.moveTo(cx + halfTop * 0.28, waterY);
    c.lineTo(cx + halfSub * 0.30, waterY + (keelY - waterY) * 0.26);
    c.lineTo(cx + halfSub * 0.06, waterY + (keelY - waterY) * 0.62);
    c.lineTo(cx + halfSub * 0.48, waterY + (keelY - waterY) * 0.69);
    c.stroke();

    // Shimmering caustic light ribbons on upper submerged ice
    c.strokeStyle = "rgba(210, 250, 255, 0.20)";
    c.lineWidth = 2.0;
    for (let k = 0; k < 5; k++) {
      const cy = waterY + 26 + k * 24;
      const shift = Math.sin(t * 1.15 + k * 1.1) * 14;
      c.beginPath();
      c.moveTo(cx - halfSub * 0.62 + shift, cy);
      c.quadraticCurveTo(cx - halfSub * 0.15 + shift * 0.6, cy - 6, cx + halfSub * 0.22 - shift * 0.5, cy + 4);
      c.stroke();
    }

    c.restore();

    // Above-water snow & glacial peak
    const peakLeftX = cx - halfTop * 0.42;
    const peakLeftY = waterY - (waterY - peakY) * 0.66;
    const peakMainX = cx + halfTop * 0.04;
    const peakMainY = peakY;
    const peakRightShoulderX = cx + halfTop * 0.52;
    const peakRightShoulderY = waterY - (waterY - peakY) * 0.44;
    const saddleX = cx - halfTop * 0.16;
    const saddleY = waterY - (waterY - peakY) * 0.42;

    const topOutline = [
      [cx - halfTop * 0.94, waterY + 2],
      [cx - halfTop * 0.68, waterY - (waterY - peakY) * 0.36],
      [peakLeftX, peakLeftY],
      [saddleX, saddleY],
      [peakMainX, peakMainY],
      [cx + halfTop * 0.30, waterY - (waterY - peakY) * 0.58],
      [peakRightShoulderX, peakRightShoulderY],
      [cx + halfTop * 0.78, waterY - (waterY - peakY) * 0.22],
      [cx + halfTop * 0.92, waterY + 2]
    ];

    const snowBase = c.createLinearGradient(cx - halfTop, peakY, cx + halfTop, waterY);
    snowBase.addColorStop(0.0, "#ffffff");
    snowBase.addColorStop(0.55, "#e2f3ff");
    snowBase.addColorStop(1.0, "#a6d4f2");
    c.fillStyle = snowBase;
    c.beginPath();
    topOutline.forEach(([x, y], i) => (i === 0 ? c.moveTo(x, y) : c.lineTo(x, y)));
    c.closePath();
    c.fill();

    c.save();
    c.clip();
    c.fillStyle = "#ffffff";
    c.beginPath();
    c.moveTo(peakMainX, peakMainY);
    c.lineTo(saddleX, saddleY);
    c.lineTo(cx - halfTop * 0.26, waterY + 4);
    c.lineTo(cx + halfTop * 0.08, waterY + 4);
    c.lineTo(cx + halfTop * 0.02, waterY - (waterY - peakY) * 0.48);
    c.closePath();
    c.fill();

    c.fillStyle = "#f9fdff";
    c.beginPath();
    c.moveTo(peakLeftX, peakLeftY);
    c.lineTo(cx - halfTop * 0.94, waterY + 4);
    c.lineTo(cx - halfTop * 0.38, waterY + 4);
    c.lineTo(cx - halfTop * 0.40, waterY - (waterY - peakY) * 0.32);
    c.closePath();
    c.fill();

    const shadeRight = c.createLinearGradient(peakMainX, peakMainY, cx + halfTop * 0.85, waterY);
    shadeRight.addColorStop(0, "#b8dff7");
    shadeRight.addColorStop(0.55, "#83bee6");
    shadeRight.addColorStop(1, "#62a6d8");
    c.fillStyle = shadeRight;
    c.beginPath();
    c.moveTo(peakMainX, peakMainY);
    c.lineTo(cx + halfTop * 0.02, waterY - (waterY - peakY) * 0.48);
    c.lineTo(cx + halfTop * 0.08, waterY + 4);
    c.lineTo(cx + halfTop * 0.95, waterY + 4);
    c.lineTo(peakRightShoulderX, peakRightShoulderY);
    c.lineTo(cx + halfTop * 0.30, waterY - (waterY - peakY) * 0.58);
    c.closePath();
    c.fill();

    c.fillStyle = "rgba(125, 184, 224, 0.72)";
    c.beginPath();
    c.moveTo(peakLeftX, peakLeftY);
    c.lineTo(cx - halfTop * 0.40, waterY - (waterY - peakY) * 0.32);
    c.lineTo(cx - halfTop * 0.26, waterY + 4);
    c.lineTo(saddleX, saddleY);
    c.closePath();
    c.fill();

    const bounce = c.createLinearGradient(0, waterY - 26, 0, waterY + 2);
    bounce.addColorStop(0, "rgba(72, 206, 232, 0)");
    bounce.addColorStop(1, "rgba(56, 198, 228, 0.34)");
    c.fillStyle = bounce;
    c.fillRect(cx - halfTop, waterY - 26, halfTop * 2, 30);
    c.restore();

    c.strokeStyle = "rgba(255, 255, 255, 0.72)";
    c.lineWidth = 1.2;
    c.beginPath();
    c.moveTo(cx - halfTop * 0.92, waterY);
    c.lineTo(cx - halfTop * 0.68, waterY - (waterY - peakY) * 0.36);
    c.lineTo(peakLeftX, peakLeftY);
    c.moveTo(saddleX, saddleY);
    c.lineTo(peakMainX, peakMainY);
    c.stroke();
    c.restore();

    // Shimmering animated waterline collar
    c.save();
    const surfaceGrad = c.createLinearGradient(0, waterY - 5, 0, waterY + 14);
    surfaceGrad.addColorStop(0.0, "rgba(218, 250, 255, 0.75)");
    surfaceGrad.addColorStop(0.35, "rgba(78, 212, 238, 0.42)");
    surfaceGrad.addColorStop(1.0, "rgba(17, 126, 169, 0)");
    c.fillStyle = surfaceGrad;
    c.beginPath();
    c.moveTo(0, waterY + 14);
    for (let x = 0; x <= w; x += 24) {
      c.lineTo(x, waveYAt(x, waterY, t));
    }
    c.lineTo(w, waterY + 14);
    c.closePath();
    c.fill();

    c.strokeStyle = "rgba(235, 253, 255, 0.78)";
    c.lineWidth = 1.7;
    c.beginPath();
    for (let x = 0; x <= w; x += 20) {
      const wy = waveYAt(x, waterY, t);
      if (x === 0) c.moveTo(x, wy);
      else c.lineTo(x, wy);
    }
    c.stroke();

    c.fillStyle = "rgba(244, 253, 255, 0.65)";
    for (let i = -3; i <= 3; i++) {
      const fx = cx + i * (halfTop * 0.27) + Math.sin(t * 1.6 + i) * 4;
      const fy = waterY + 1.5 + Math.cos(t * 1.4 + i * 1.3) * 1.4;
      c.beginPath();
      c.ellipse(fx, fy, 13 + (i % 2) * 5, 2.2, 0, 0, Math.PI * 2);
      c.fill();
    }
    c.restore();
  }

  function pickHookedArtist() {
    if (sceneArtists.length) {
      // Pick from lower-to-mid tiers preferentially so it feels like hooking a deep cut!
      const start = Math.floor(sceneArtists.length * 0.35);
      const idx = (start + (fisherman.biteIdx * 3) % Math.max(1, sceneArtists.length - start)) % sceneArtists.length;
      fisherman.biteIdx += 1;
      const raw = sceneArtists[idx];
      return raw.length > 22 ? `${raw.slice(0, 21)}…` : raw;
    }
    const fallbacks = ["Deep Cut", "Hidden Gem", "Cult Classic", "Abyssal Track", "Rare Demo"];
    const picked = fallbacks[fisherman.biteIdx % fallbacks.length];
    fisherman.biteIdx += 1;
    return picked;
  }

  function updateFisherman(dt, w, h, waterY, t) {
    if (!fisherman) return;
    const boatX = w * fisherman.xFrac;
    const boatY = waveYAt(boatX, waterY, t) - 2;

    // Emit cute music notes from the boat's boombox on a steady upbeat rhythm
    fisherman.noteTimer -= dt;
    if (fisherman.noteTimer <= 0) {
      fisherman.noteTimer = 0.85 + Math.random() * 0.55;
      boomboxNotes.push({
        x: boatX + 18 + (Math.random() - 0.5) * 4,
        y: boatY - 14,
        vx: 7 + Math.random() * 9,
        vy: -(16 + Math.random() * 11),
        life: 0,
        maxLife: 2.1 + Math.random() * 0.6,
        double: Math.random() > 0.45,
        phase: Math.random() * Math.PI * 2
      });
    }
    for (let i = boomboxNotes.length - 1; i >= 0; i--) {
      const n = boomboxNotes[i];
      n.life += dt;
      n.x += (n.vx + Math.sin(t * 3 + n.phase) * 4) * dt;
      n.y += n.vy * dt;
      if (n.life >= n.maxLife) boomboxNotes.splice(i, 1);
    }

    // Fishing bite state machine: idle -> nibble -> tug (shows artist name!) -> snap (too heavy!)
    fisherman.timer -= dt;
    if (fisherman.state === "idle") {
      fisherman.tugStrength = Math.max(0, fisherman.tugStrength - dt * 3);
      if (fisherman.timer <= 0) {
        fisherman.state = "nibble";
        fisherman.timer = 1.3;
        fisherman.hookedName = pickHookedArtist();
      }
    } else if (fisherman.state === "nibble") {
      fisherman.tugStrength = 0.35 + 0.25 * Math.sin(t * 14);
      if (fisherman.timer <= 0) {
        fisherman.state = "tug";
        fisherman.timer = 3.8;
      }
    } else if (fisherman.state === "tug") {
      fisherman.tugStrength = 0.82 + 0.18 * Math.sin(t * 10);
      if (fisherman.timer <= 0) {
        fisherman.state = "snap";
        fisherman.timer = 1.8;
        spawnChompBurst(boatX - 58, waterY + 4, "224, 247, 255");
      }
    } else if (fisherman.state === "snap") {
      fisherman.tugStrength = Math.max(0, fisherman.tugStrength - dt * 4.5);
      if (fisherman.timer <= 0) {
        fisherman.state = "idle";
        fisherman.timer = 11.5 + Math.random() * 5.5;
        fisherman.hookedName = "";
      }
    }
  }

  function drawFishermanBoat(c, w, h, waterY, t) {
    if (!fisherman) return;
    const s = Math.max(0.76, Math.min(1.06, w / 960));
    const bx = w * fisherman.xFrac;
    const by = waveYAt(bx, waterY, t) - 1;
    const rock = Math.sin(t * 1.65 + fisherman.phase) * 0.055 + (fisherman.state === "tug" ? -0.065 : 0);
    const tug = fisherman.tugStrength;

    // 1. Fishing line & underwater hook (drawn first so it drops seamlessly into the water)
    const rodTipX = bx - 48 * s + tug * 4 * s;
    const rodTipY = by - 40 * s + tug * 15 * s;
    const bobberX = bx - 64 * s + (fisherman.state === "tug" ? Math.sin(t * 18) * 3.5 * s : Math.sin(t * 1.8) * 1.5 * s);
    const bobberDip = fisherman.state === "tug" ? 9 * s : fisherman.state === "nibble" ? Math.abs(Math.sin(t * 12)) * 5 * s : 0;
    const bobberY = waveYAt(bobberX, waterY, t) + bobberDip;
    const hookDepth = fisherman.state === "tug"
      ? waterY + (h - waterY) * 0.14 - Math.sin(t * 3.5) * 6 * s
      : waterY + (h - waterY) * 0.18;
    const hookX = bobberX - (fisherman.state === "tug" ? 8 * s : 2 * s);

    c.save();
    // Above-water line
    c.strokeStyle = fisherman.state === "tug" ? "rgba(255, 255, 255, 0.85)" : "rgba(226, 244, 255, 0.56)";
    c.lineWidth = fisherman.state === "tug" ? 1.35 : 1.05;
    c.beginPath();
    c.moveTo(rodTipX, rodTipY);
    if (fisherman.state === "tug") {
      c.lineTo(bobberX, bobberY);
    } else {
      c.quadraticCurveTo((rodTipX + bobberX) * 0.5 + 3 * s, (rodTipY + bobberY) * 0.5 + 8 * s, bobberX, bobberY);
    }
    c.stroke();

    // Underwater line fading softly downward
    if (fisherman.state !== "snap") {
      const underLineGrad = c.createLinearGradient(bobberX, bobberY, hookX, hookDepth);
      underLineGrad.addColorStop(0, "rgba(226, 248, 255, 0.65)");
      underLineGrad.addColorStop(1, "rgba(186, 230, 253, 0.25)");
      c.strokeStyle = underLineGrad;
      c.lineWidth = 1.05;
      c.beginPath();
      c.moveTo(bobberX, bobberY);
      c.quadraticCurveTo(bobberX - 4 * s, (bobberY + hookDepth) * 0.5, hookX, hookDepth);
      c.stroke();

      // Tiny metallic hook at end of line
      c.strokeStyle = "rgba(224, 242, 254, 0.72)";
      c.lineWidth = 1.4;
      c.beginPath();
      c.arc(hookX - 2.5 * s, hookDepth + 2 * s, 3.0 * s, 0, Math.PI * 1.15);
      c.stroke();
    }

    // Floating red-and-white bobber on the waterline
    c.fillStyle = "#ef4444";
    c.beginPath();
    c.arc(bobberX, bobberY - 1.5 * s, 3.4 * s, Math.PI, 0);
    c.fill();
    c.fillStyle = "#f8fafc";
    c.beginPath();
    c.arc(bobberX, bobberY - 1.5 * s, 3.4 * s, 0, Math.PI);
    c.fill();

    // Water splash rings around bobber during nibble / tug / snap
    if (fisherman.state !== "idle") {
      const ringR = (6 + ((t * 22) % 16)) * s;
      const ringA = clamp01(1 - (ringR - 6 * s) / (16 * s)) * 0.62;
      c.strokeStyle = `rgba(240, 253, 255, ${ringA.toFixed(3)})`;
      c.lineWidth = 1.3;
      c.beginPath();
      c.ellipse(bobberX, waveYAt(bobberX, waterY, t) + 1, ringR, ringR * 0.28, 0, 0, Math.PI * 2);
      c.stroke();
    }

    // Caught artist name tag bobbing underwater on the hook when tugging (then slipping away!)
    if ((fisherman.state === "tug" || fisherman.state === "snap") && fisherman.hookedName) {
      const isSnap = fisherman.state === "snap";
      const labelAlpha = isSnap ? clamp01(fisherman.timer / 1.4) : clamp01((3.8 - fisherman.timer) * 2.5) * 0.95;
      const tagX = hookX;
      const tagY = isSnap ? hookDepth + (1.8 - fisherman.timer) * 18 : hookDepth + 6 * s;
      const txt = isSnap ? "Too deep!" : fisherman.hookedName;
      c.save();
      c.globalAlpha = labelAlpha;
      c.font = `600 ${Math.round(11 * s)}px system-ui, -apple-system, sans-serif`;
      const tw = c.measureText(txt).width;
      const pw = tw + 16;
      const ph = 20 * s;
      c.fillStyle = isSnap ? "rgba(15, 23, 42, 0.72)" : "rgba(8, 28, 52, 0.80)";
      c.strokeStyle = isSnap ? "rgba(148, 163, 184, 0.45)" : "rgba(125, 211, 252, 0.62)";
      c.lineWidth = 1;
      const rx = tagX - pw * 0.5;
      const ry = tagY - ph * 0.5;
      c.beginPath();
      c.roundRect ? c.roundRect(rx, ry, pw, ph, 10) : c.rect(rx, ry, pw, ph);
      c.fill();
      c.stroke();
      c.fillStyle = isSnap ? "#cbd5e1" : "#e0f2fe";
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillText(txt, tagX, tagY + 0.5);
      c.restore();
    }
    c.restore();

    // 2. Boat hull, fisherman, rod, and boombox
    c.save();
    c.translate(bx, by);
    c.rotate(rock);
    c.scale(s, s);

    // Subtle water shadow beneath hull
    c.fillStyle = "rgba(8, 42, 68, 0.28)";
    c.beginPath();
    c.ellipse(0, 6, 36, 4.5, 0, 0, Math.PI * 2);
    c.fill();

    // Cozy fisherman leaning back when tugging a heavy artist catch
    const lean = fisherman.state === "tug" ? 0.26 + Math.sin(t * 11) * 0.05 : 0;
    c.save();
    c.translate(-6, -10);
    c.rotate(lean);
    // Raincoat / sweater torso
    c.fillStyle = "#e07a3d";
    c.beginPath();
    c.roundRect ? c.roundRect(-7, -14, 14, 16, 5) : c.fillRect(-7, -14, 14, 16);
    c.fill();
    // Arm reaching forward to hold fishing rod
    c.strokeStyle = "#d46c30";
    c.lineWidth = 4.2;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-3, -9);
    c.lineTo(-14, -6);
    c.stroke();
    // Head
    c.fillStyle = "#f4cfa8";
    c.beginPath();
    c.arc(0, -19, 5.2, 0, Math.PI * 2);
    c.fill();
    // Coastal fisherman beanie / brimmed hat
    c.fillStyle = "#1e3a5f";
    c.beginPath();
    c.arc(0, -21, 5.5, Math.PI, 0);
    c.fill();
    c.fillRect(-7.5, -21.5, 14, 2.2);
    c.restore();

    // Curved fishing rod (bends dramatically during a bite!)
    c.strokeStyle = "#475569";
    c.lineWidth = 1.9;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-18, -15);
    c.quadraticCurveTo(
      -34,
      -42 + tug * 4,
      -48 + tug * 4,
      -40 + tug * 15
    );
    c.stroke();

    // Little retro boombox sitting on the right bench of the boat, pulsing gently with the beat!
    const beat = 1 + 0.055 * Math.max(0, Math.sin(t * 7.2));
    c.save();
    c.translate(18, -10);
    c.scale(beat, beat);
    // Handle
    c.strokeStyle = "#334155";
    c.lineWidth = 1.5;
    c.beginPath();
    c.moveTo(-5, -5);
    c.lineTo(-5, -8.5);
    c.lineTo(5, -8.5);
    c.lineTo(5, -5);
    c.stroke();
    // Boombox chassis
    c.fillStyle = "#1e293b";
    c.beginPath();
    c.roundRect ? c.roundRect(-9, -5.5, 18, 10.5, 2.5) : c.rect(-9, -5.5, 18, 10.5);
    c.fill();
    c.strokeStyle = "rgba(148, 163, 184, 0.55)";
    c.lineWidth = 0.8;
    c.stroke();
    // Dual speaker cones
    c.fillStyle = "#38bdf8";
    c.beginPath();
    c.arc(-4.8, 0.2, 2.7, 0, Math.PI * 2);
    c.arc(4.8, 0.2, 2.7, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#0f172a";
    c.beginPath();
    c.arc(-4.8, 0.2, 1.1, 0, Math.PI * 2);
    c.arc(4.8, 0.2, 1.1, 0, Math.PI * 2);
    c.fill();
    // Tiny glowing tape deck window
    c.fillStyle = "#fbbf24";
    c.fillRect(-1.5, -2.5, 3, 2);
    c.restore();

    // Wooden skiff boat hull
    const hullGrad = c.createLinearGradient(0, -10, 0, 7);
    hullGrad.addColorStop(0, "#b86b3a");
    hullGrad.addColorStop(0.55, "#8f4c24");
    hullGrad.addColorStop(1, "#5c2e14");
    c.fillStyle = hullGrad;
    c.beginPath();
    c.moveTo(-34, -8);
    c.lineTo(34, -9);
    c.quadraticCurveTo(30, 5, 18, 6);
    c.lineTo(-22, 6);
    c.quadraticCurveTo(-31, 4, -34, -8);
    c.closePath();
    c.fill();
    // Painted cream gunwale trim stripe
    c.strokeStyle = "#f8fafc";
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(-33, -7);
    c.lineTo(33, -8);
    c.stroke();
    // Subtle wooden plank line
    c.strokeStyle = "rgba(44, 18, 6, 0.45)";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(-29, -1);
    c.lineTo(29, -1.5);
    c.stroke();
    c.restore();

    // 3. Floating musical notes rising from the boombox into the coastal sky
    for (const n of boomboxNotes) {
      const p = n.life / n.maxLife;
      const alpha = clamp01(p * 4) * clamp01((1 - p) * 2.2) * 0.85;
      c.save();
      c.translate(n.x, n.y);
      c.rotate(Math.sin(t * 2.4 + n.phase) * 0.16);
      c.scale(0.68 * s, 0.68 * s);
      c.fillStyle = `rgba(18, 52, 86, ${alpha.toFixed(3)})`;
      c.strokeStyle = `rgba(18, 52, 86, ${alpha.toFixed(3)})`;
      c.lineWidth = 1.8;
      c.lineCap = "round";
      if (!n.double) {
        c.beginPath();
        c.ellipse(-2, 5, 3.6, 2.6, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(1.2, 4);
        c.lineTo(1.2, -9);
        c.quadraticCurveTo(7.5, -7, 6.5, -1);
        c.stroke();
      } else {
        c.beginPath();
        c.ellipse(-5.5, 5.5, 3.4, 2.4, -0.35, 0, Math.PI * 2);
        c.ellipse(4.8, 3.8, 3.4, 2.4, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(-2.5, 4.5);
        c.lineTo(-2.5, -8.5);
        c.lineTo(7.6, -10.2);
        c.lineTo(7.6, 3);
        c.stroke();
      }
      c.restore();
    }
  }

  function drawFishSchools(c, w, h, t) {
    // Primary sunlit fish school moving right (29% - 37% depth)
    const leadX = ((w * 0.18 + t * 19) % (w + 260)) - 130;
    const leadY = h * 0.325 + Math.sin(t * 0.7) * 10;
    const colors = ["rgba(186, 244, 255, 0.78)", "rgba(125, 218, 244, 0.72)", "rgba(220, 250, 255, 0.70)"];

    for (const f of fishSchool) {
      const fx = leadX + f.ox + Math.sin(t * 2.2 + f.phase) * 3.5;
      const fy = leadY + f.oy + Math.cos(t * 1.9 + f.phase) * 3.0;
      const tailSwing = Math.sin(t * 6.5 + f.phase) * 2.4;
      const s = f.size;

      c.save();
      c.translate(fx, fy);
      c.fillStyle = colors[f.tint];
      c.beginPath();
      c.ellipse(0, 0, s, s * 0.44, 0, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.moveTo(-s * 0.8, 0);
      c.lineTo(-s * 1.45, -s * 0.42 + tailSwing * 0.35);
      c.lineTo(-s * 1.25, tailSwing * 0.2);
      c.lineTo(-s * 1.45, s * 0.42 + tailSwing * 0.35);
      c.closePath();
      c.fill();
      c.fillStyle = "rgba(8, 32, 56, 0.75)";
      c.beginPath();
      c.arc(s * 0.48, -s * 0.08, 1.05, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }

    // Secondary smaller reef fish darting left near the sunlit surface (26% - 30% depth)
    const span = w + 220;
    const raw2 = (w * 0.72 - t * 24) % span;
    const rLeadX = (raw2 < 0 ? raw2 + span : raw2) - 110;
    const rLeadY = h * 0.275 + Math.cos(t * 0.85) * 7;
    for (const f of reefFish) {
      const fx = rLeadX + f.ox + Math.cos(t * 2.6 + f.phase) * 2.8;
      const fy = rLeadY + f.oy + Math.sin(t * 2.1 + f.phase) * 2.5;
      const tailSwing = Math.sin(t * 7.8 + f.phase) * 1.9;
      const s = f.size;

      c.save();
      c.translate(fx, fy);
      c.scale(-1, 1);
      c.fillStyle = f.tint === 0 ? "rgba(165, 243, 252, 0.68)" : "rgba(254, 240, 138, 0.56)";
      c.beginPath();
      c.ellipse(0, 0, s, s * 0.46, 0, 0, Math.PI * 2);
      c.fill();
      c.beginPath();
      c.moveTo(-s * 0.82, 0);
      c.lineTo(-s * 1.42, -s * 0.42 + tailSwing * 0.35);
      c.lineTo(-s * 1.42, s * 0.42 + tailSwing * 0.35);
      c.closePath();
      c.fill();
      c.restore();
    }
  }

  function drawSeaTurtle(c, w, h, t) {
    if (!turtle) return;
    const span = w + 180;
    const raw = (turtle.xFrac * w + t * turtle.speed * turtle.dir) % span;
    const tx = (raw < 0 ? raw + span : raw) - 90;
    const ty = turtle.yFrac * h + Math.sin(t * 0.9 + turtle.phase) * 7;
    const stroke = Math.sin(t * 1.8 + turtle.phase);
    const s = turtle.scale * Math.max(0.82, Math.min(1.08, w / 960));

    c.save();
    c.translate(tx, ty);
    c.scale(turtle.dir * s, s);
    c.rotate(Math.sin(t * 0.9 + turtle.phase) * 0.06);

    c.fillStyle = "rgba(38, 128, 138, 0.62)";
    c.beginPath();
    c.ellipse(-18, 7 - stroke * 2, 8, 3.6, -0.45, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = "rgba(56, 168, 168, 0.74)";
    c.save();
    c.translate(4, 6);
    c.rotate(0.4 + stroke * 0.34);
    c.beginPath();
    c.ellipse(0, 7, 5.2, 13, 0.25, 0, Math.PI * 2);
    c.fill();
    c.restore();

    c.fillStyle = "rgba(74, 184, 178, 0.76)";
    c.beginPath();
    c.ellipse(22, 1, 7.5, 4.8, -0.1, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "rgba(6, 28, 46, 0.8)";
    c.beginPath();
    c.arc(25, -0.6, 1.2, 0, Math.PI * 2);
    c.fill();

    const shellGrad = c.createLinearGradient(-16, -12, 14, 10);
    shellGrad.addColorStop(0, "rgba(74, 180, 174, 0.82)");
    shellGrad.addColorStop(1, "rgba(22, 86, 106, 0.84)");
    c.fillStyle = shellGrad;
    c.beginPath();
    c.ellipse(0, 0, 19, 11.5, -0.05, 0, Math.PI * 2);
    c.fill();

    c.strokeStyle = "rgba(165, 240, 236, 0.35)";
    c.lineWidth = 1.1;
    c.beginPath();
    c.ellipse(-2, -2, 11, 6, -0.05, 0, Math.PI * 2);
    c.stroke();
    c.restore();
  }

  function drawMantaRay(c, w, h, t) {
    if (!manta) return;
    const span = w + 240;
    const raw = (manta.xFrac * w + t * manta.speed * manta.dir) % span;
    const mx = (raw < 0 ? raw + span : raw) - 120;
    const my = manta.yFrac * h + Math.sin(t * 0.75 + manta.phase) * 11;
    const flap = Math.sin(t * 2.1 + manta.phase);
    const s = manta.scale * Math.max(0.8, Math.min(1.06, w / 980));

    c.save();
    c.translate(mx, my);
    c.scale(manta.dir * s, s);
    c.rotate(flap * 0.045);

    // Long slender whip tail
    c.strokeStyle = "rgba(44, 108, 152, 0.56)";
    c.lineWidth = 1.6;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-16, 0);
    c.quadraticCurveTo(-36, flap * 4, -56, -flap * 3);
    c.stroke();

    // Sweeping diamond wings
    c.fillStyle = "rgba(38, 106, 154, 0.62)";
    c.beginPath();
    c.moveTo(22, 0);
    c.quadraticCurveTo(6, -10 - flap * 9, -8, -22 - flap * 10);
    c.quadraticCurveTo(-12, -8, -18, 0);
    c.quadraticCurveTo(-12, 8, -8, 22 + flap * 10);
    c.quadraticCurveTo(6, 10 + flap * 9, 22, 0);
    c.closePath();
    c.fill();

    // Subtle pale gill-belly highlight
    c.fillStyle = "rgba(147, 222, 248, 0.28)";
    c.beginPath();
    c.ellipse(4, 0, 12, 4.5, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawJellyfish(c, w, h, t) {
    for (const j of jellyfish) {
      const jx = j.xFrac * w + Math.sin(t * 0.45 + j.phase) * 10;
      const jy = j.yFrac * h + Math.sin(t * 0.85 + j.phase) * 12;
      const pulse = Math.sin(t * 1.9 + j.phase);
      const bellW = (14 + pulse * 1.8) * j.scale;
      const bellH = (11.5 - pulse * 1.2) * j.scale;
      const baseColor = j.hue === "violet" ? "192, 148, 255" : "116, 224, 255";

      c.save();
      c.translate(jx, jy);

      // Lightweight soft bioluminescent halo (two concentric translucent fills instead of heavy radialGradient)
      c.fillStyle = `rgba(${baseColor}, 0.08)`;
      c.beginPath();
      c.arc(0, 2, bellW * 1.95, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = `rgba(${baseColor}, 0.14)`;
      c.beginPath();
      c.arc(0, 1, bellW * 1.2, 0, Math.PI * 2);
      c.fill();

      c.strokeStyle = `rgba(${baseColor}, 0.42)`;
      c.lineWidth = 1.25;
      c.lineCap = "round";
      for (let k = -2; k <= 2; k++) {
        const tx = k * (bellW * 0.26);
        const len = (24 + (2 - Math.abs(k)) * 8) * j.scale;
        c.beginPath();
        c.moveTo(tx, bellH * 0.15);
        c.bezierCurveTo(
          tx + Math.sin(t * 2.1 + j.phase + k) * 5,
          len * 0.42,
          tx - Math.sin(t * 1.9 + j.phase + k) * 6,
          len * 0.78,
          tx + Math.sin(t * 1.6 + j.phase + k) * 4,
          len
        );
        c.stroke();
      }

      c.fillStyle = `rgba(${baseColor}, 0.48)`;
      c.beginPath();
      c.ellipse(0, 0, bellW, bellH, 0, Math.PI, 0, false);
      c.quadraticCurveTo(0, bellH * 0.32, -bellW, 0);
      c.closePath();
      c.fill();
      c.fillStyle = "rgba(235, 250, 255, 0.35)";
      c.beginPath();
      c.ellipse(0, -bellH * 0.28, bellW * 0.56, bellH * 0.36, 0, Math.PI, 0, false);
      c.fill();
      c.restore();
    }
  }

  function updateAndDrawPreyFish(c, w, h, dt, t) {
    for (const p of preyFish) {
      if (!p.alive) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.alive = true;
          p.dir = Math.random() > 0.5 ? 1 : -1;
          p.x = p.dir > 0 ? -0.06 : 1.06;
          p.y = p.baseY + (Math.random() - 0.5) * 0.04;
        }
        continue;
      }

      // If the sea monster is actively closing in, the little fish panics slightly!
      const isTarget = monster && monster.targetPreyId === p.id &&
        (monster.mode === "hunt_rise" || monster.mode === "hunt_strike");
      const speedMult = isTarget ? 1.45 : 1.0;
      p.x += p.dir * p.speed * speedMult * dt;
      if (p.x > 1.09) p.x = -0.09;
      if (p.x < -0.09) p.x = 1.09;

      const px = p.x * w;
      const py = p.y * h + Math.sin(t * 2.1 + p.phase) * 7;
      const tailWag = Math.sin(t * (isTarget ? 13 : 6.2) + p.phase) * 3.0;
      const sz = p.size;

      c.save();
      c.translate(px, py);
      c.scale(p.dir, 1);

      if (p.kind === "lantern") {
        // Subtle bioluminescent aqua halo around deep-sea lanternfish
        c.fillStyle = "rgba(103, 232, 249, 0.14)";
        c.beginPath();
        c.arc(0, 0, sz * 1.9, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "rgba(72, 165, 206, 0.78)";
      } else if (p.kind === "perch") {
        c.fillStyle = "rgba(108, 178, 224, 0.74)";
      } else {
        c.fillStyle = "rgba(165, 224, 248, 0.72)";
      }

      // Body
      c.beginPath();
      c.ellipse(0, 0, sz, sz * 0.48, 0, 0, Math.PI * 2);
      c.fill();
      // Forked tail
      c.beginPath();
      c.moveTo(-sz * 0.78, 0);
      c.lineTo(-sz * 1.5, -sz * 0.48 + tailWag * 0.35);
      c.lineTo(-sz * 1.24, tailWag * 0.2);
      c.lineTo(-sz * 1.5, sz * 0.48 + tailWag * 0.35);
      c.closePath();
      c.fill();
      // Tiny glowing flank photophores on lanternfish
      if (p.kind === "lantern") {
        c.fillStyle = "rgba(165, 243, 252, 0.9)";
        c.beginPath();
        c.arc(-sz * 0.2, sz * 0.14, 1.1, 0, Math.PI * 2);
        c.arc(sz * 0.15, sz * 0.16, 1.1, 0, Math.PI * 2);
        c.fill();
      }
      // Eye
      c.fillStyle = "rgba(8, 24, 44, 0.85)";
      c.beginPath();
      c.arc(sz * 0.48, -sz * 0.1, 1.25, 0, Math.PI * 2);
      c.fill();
      c.restore();
    }
  }

  function drawGiantSquid(c, w, h, t) {
    if (!squid) return;
    const span = w + 260;
    const raw = (squid.xFrac * w + t * squid.speed * squid.dir) % span;
    const sx = (raw < 0 ? raw + span : raw) - 130;
    const sy = squid.yFrac * h + Math.sin(t * 0.65 + squid.phase) * 8;
    const s = squid.scale * Math.max(0.8, Math.min(1.08, w / 980));

    c.save();
    c.translate(sx, sy);
    c.scale(squid.dir * s, s);
    c.rotate(Math.sin(t * 0.6 + squid.phase) * 0.05);

    c.strokeStyle = "rgba(44, 78, 128, 0.56)";
    c.lineCap = "round";
    for (let i = 0; i < 6; i++) {
      const yOff = (i - 2.5) * 3.2;
      const len = i === 1 || i === 4 ? 64 : 44;
      c.lineWidth = i === 1 || i === 4 ? 2.2 : 1.7;
      c.beginPath();
      c.moveTo(-16, yOff);
      c.bezierCurveTo(
        -16 - len * 0.38,
        yOff + Math.sin(t * 1.6 + i) * 7,
        -16 - len * 0.72,
        yOff - Math.cos(t * 1.4 + i) * 8,
        -16 - len,
        yOff + Math.sin(t * 1.2 + i * 1.4) * 6
      );
      c.stroke();
    }

    c.fillStyle = "rgba(44, 82, 134, 0.68)";
    c.beginPath();
    c.moveTo(-18, -7);
    c.quadraticCurveTo(10, -14, 42, 0);
    c.quadraticCurveTo(10, 14, -18, 7);
    c.closePath();
    c.fill();

    c.beginPath();
    c.moveTo(24, -7);
    c.lineTo(39, -15);
    c.lineTo(44, 0);
    c.lineTo(39, 15);
    c.lineTo(24, 7);
    c.closePath();
    c.fill();

    c.fillStyle = "rgba(253, 224, 155, 0.72)";
    c.beginPath();
    c.arc(-11, -1.5, 2.3, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "rgba(6, 12, 24, 0.9)";
    c.beginPath();
    c.arc(-11.4, -1.5, 1.1, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function drawAnglerfish(c, w, h, t) {
    if (!angler) return;
    const span = w + 220;
    const raw = (angler.xFrac * w + t * angler.speed * angler.dir) % span;
    const ax = (raw < 0 ? raw + span : raw) - 110;
    const ay = angler.yFrac * h + Math.sin(t * 0.95 + angler.phase) * 7;
    const s = angler.scale * Math.max(0.84, Math.min(1.12, w / 960));
    const lureGlowPulse = 0.78 + 0.22 * Math.sin(t * 2.7);
    const tailWag = Math.sin(t * 3.1) * 4;

    c.save();
    c.translate(ax, ay);
    c.scale(angler.dir * s, s);

    const lureX = 40;
    const lureY = -12 + Math.sin(t * 2.1) * 2.5;
    // Lightweight layered glow halo (fast at 60 FPS)
    c.fillStyle = `rgba(56, 224, 218, ${(0.12 * lureGlowPulse).toFixed(3)})`;
    c.beginPath();
    c.arc(lureX, lureY, 44, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = `rgba(153, 246, 228, ${(0.24 * lureGlowPulse).toFixed(3)})`;
    c.beginPath();
    c.arc(lureX, lureY, 21, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = "#111c30";
    c.beginPath();
    c.moveTo(-26, 0);
    c.lineTo(-42, -12 + tailWag * 0.5);
    c.lineTo(-37, tailWag * 0.3);
    c.lineTo(-42, 12 + tailWag * 0.5);
    c.closePath();
    c.fill();

    c.fillStyle = "#172940";
    c.beginPath();
    c.moveTo(-28, -2);
    c.bezierCurveTo(-22, -24, 14, -24, 26, -6);
    c.lineTo(15, 2);
    c.lineTo(29, 7);
    c.bezierCurveTo(22, 22, -14, 22, -28, 4);
    c.closePath();
    c.fill();

    c.fillStyle = "#182942";
    c.beginPath();
    c.ellipse(-4, 7, 7, 4, 0.35 + Math.sin(t * 4.2) * 0.25, 0, Math.PI * 2);
    c.fill();

    c.fillStyle = "#040811";
    c.beginPath();
    c.moveTo(11, 2);
    c.lineTo(27, -4);
    c.lineTo(28, 8);
    c.closePath();
    c.fill();

    c.strokeStyle = "rgba(215, 250, 248, 0.85)";
    c.lineWidth = 1.25;
    c.beginPath();
    c.moveTo(17, -1); c.lineTo(19, 4.5);
    c.moveTo(22, -3); c.lineTo(23.5, 3);
    c.moveTo(26, -4); c.lineTo(26.5, 1.5);
    c.moveTo(16, 6.5); c.lineTo(18.5, 1.5);
    c.moveTo(21, 7.5); c.lineTo(22.5, 2.5);
    c.moveTo(26, 8); c.lineTo(26.5, 3.2);
    c.stroke();

    c.fillStyle = "rgba(186, 240, 245, 0.85)";
    c.beginPath();
    c.arc(14, -7.5, 2.8, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#040812";
    c.beginPath();
    c.arc(14.7, -7.5, 1.3, 0, Math.PI * 2);
    c.fill();

    c.strokeStyle = "rgba(110, 175, 200, 0.72)";
    c.lineWidth = 1.6;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(12, -16);
    c.bezierCurveTo(22, -34, 38, -28, lureX, lureY);
    c.stroke();

    c.fillStyle = "#e6fffb";
    c.beginPath();
    c.arc(lureX, lureY, 4.2, 0, Math.PI * 2);
    c.fill();
    c.restore();
  }

  function updateAndDrawSeaMonster(c, w, h, dt, t) {
    if (!monster) return;
    const s = Math.max(0.76, Math.min(1.12, w / 940));
    const segCount = 24;
    const segSpacing = 13.5 * s;

    // 1. State machine for smooth 60 FPS gliding + periodic upward hunting strikes
    if (monster.mode === "lurk") {
      monster.timer -= dt;
      monster.alpha = Math.max(0, monster.alpha - dt * 1.5);
      if (monster.timer <= 0) {
        monster.appearanceCount += 1;
        monster.dir = monster.appearanceCount % 2 === 1 ? 1 : -1;
        monster.baseYFrac = monster.dir > 0 ? 0.892 : 0.908;
        const startX = monster.dir > 0 ? -90 * s : w + 90 * s;
        const startY = h * monster.baseYFrac;
        monster.x = startX;
        monster.y = startY;
        monster.vx = monster.dir * 86 * s;
        monster.vy = 0;
        monster.jawOpen = 0;
        monster.chompTimer = 0;
        monster.targetPreyId = -1;
        monster.trail = [];
        for (let i = 0; i <= segCount; i++) {
          monster.trail.push({ x: startX - monster.dir * i * segSpacing, y: startY });
        }
        // Hunt every second appearance (or 1st appearance on second cycle) if prey is available
        const wantHunt = monster.appearanceCount % 2 === 0;
        monster.mode = wantHunt ? "hunt_rise" : "cruise";
        if (wantHunt) {
          const candidates = preyFish.filter((p) => p.alive && p.x > 0.16 && p.x < 0.84);
          if (candidates.length) {
            const pick = candidates[Math.floor(Math.random() * candidates.length)];
            monster.targetPreyId = pick.id;
          } else {
            monster.mode = "cruise";
          }
        }
      }
      if (monster.alpha <= 0.01) return;
    } else {
      const baseSpeed = 92 * s;
      let targetVx = monster.dir * baseSpeed;
      let targetVy = Math.sin(t * 2.0) * 16 * s;

      if (monster.mode === "hunt_rise" || monster.mode === "hunt_strike") {
        const prey = preyFish.find((p) => p.id === monster.targetPreyId && p.alive);
        if (!prey) {
          monster.mode = "hunt_descend";
        } else {
          const tx = prey.x * w;
          const ty = prey.y * h + Math.sin(t * 2.1 + prey.phase) * 7;
          const dx = tx - monster.x;
          const dy = ty - monster.y;
          const dist = Math.hypot(dx, dy) || 1;
          const huntSpeed = (dist < 140 * s ? 172 : 138) * s;
          targetVx = (dx / dist) * huntSpeed;
          targetVy = (dy / dist) * huntSpeed;
          if (dist < 120 * s) {
            monster.mode = "hunt_strike";
            monster.jawOpen = Math.min(1, monster.jawOpen + dt * 5.5);
          } else {
            monster.jawOpen = Math.max(0.15, monster.jawOpen - dt * 2);
          }
          // Caught the prey!
          if (dist < 24 * s) {
            prey.alive = false;
            prey.respawnTimer = 11 + Math.random() * 5;
            monster.chompTimer = 0.45;
            monster.jawOpen = 0;
            monster.targetPreyId = -1;
            monster.mode = "hunt_descend";
            monster.dir = monster.vx >= 0 ? 1 : -1;
            spawnChompBurst(tx, ty, "94, 234, 212");
          }
        }
      } else if (monster.mode === "hunt_descend") {
        const floorY = h * monster.baseYFrac;
        const dy = floorY - monster.y;
        targetVx = monster.dir * 102 * s;
        targetVy = Math.max(-70 * s, Math.min(92 * s, dy * 1.15));
        monster.jawOpen = Math.max(0, monster.jawOpen - dt * 4);
        if (Math.abs(dy) < 22 * s) {
          monster.mode = "cruise";
        }
      } else {
        // Gentle abyssal cruise
        const floorY = h * monster.baseYFrac;
        targetVy = (floorY - monster.y) * 0.9 + Math.sin(t * 2.2) * 18 * s;
        monster.jawOpen = Math.max(0, monster.jawOpen - dt * 3);
      }

      if (monster.chompTimer > 0) {
        monster.chompTimer = Math.max(0, monster.chompTimer - dt);
      }

      // Silky critically-damped velocity steering -> guaranteed 60 FPS fluid motion
      const steer = Math.min(1, dt * 3.8);
      monster.vx += (targetVx - monster.vx) * steer;
      monster.vy += (targetVy - monster.vy) * steer;
      monster.x += monster.vx * dt;
      monster.y += monster.vy * dt;

      // Keep vertical bounds safely below the waterline
      monster.y = Math.max(h * 0.50, Math.min(h * 0.93, monster.y));

      // Follow-the-leader fixed-distance spine kinematics (zero jitter, organic serpentine bends!)
      if (!monster.trail.length) {
        for (let i = 0; i <= segCount; i++) {
          monster.trail.push({ x: monster.x - monster.dir * i * segSpacing, y: monster.y });
        }
      }
      monster.trail[0].x = monster.x;
      monster.trail[0].y = monster.y;
      for (let i = 1; i < monster.trail.length; i++) {
        const prev = monster.trail[i - 1];
        const curr = monster.trail[i];
        const dx = curr.x - prev.x;
        const dy = curr.y - prev.y;
        const d = Math.hypot(dx, dy) || 0.001;
        // Add subtle perpendicular swimming undulation traveling down the spine
        const nx = -dy / d;
        const ny = dx / d;
        const wave = Math.sin(t * 4.4 - i * 0.42) * (1.55 + (i / segCount) * 2.4) * s * dt * 14;
        curr.x = prev.x + (dx / d) * segSpacing + nx * wave * 0.14;
        curr.y = prev.y + (dy / d) * segSpacing + ny * wave * 0.14;
      }

      const offMargin = segCount * segSpacing + 140 * s;
      const exitedRight = monster.dir > 0 && monster.x > w + offMargin;
      const exitedLeft = monster.dir < 0 && monster.x < -offMargin;
      const distIn = monster.dir > 0 ? monster.x + 80 * s : w - monster.x + 80 * s;
      const distOut = monster.dir > 0 ? w + offMargin - monster.x : monster.x + offMargin;
      monster.alpha = 0.92 * clamp01(distIn / (140 * s)) * clamp01(distOut / (160 * s));

      if (exitedRight || exitedLeft) {
        monster.mode = "lurk";
        monster.timer = 11 + Math.random() * 6;
        monster.alpha = 0;
        return;
      }
    }

    if (monster.alpha <= 0.01 || monster.trail.length < 4) return;

    // 2. Render serpent with lightweight flat/layered fills (NO expensive per-frame radial gradients -> locked 60 FPS!)
    const pts = monster.trail;
    const radii = [];
    for (let i = 0; i < pts.length; i++) {
      const frac = i / segCount;
      const r =
        (i === 0
          ? 12.2
          : i < 4
            ? 11.4 + i * 1.15
            : 15.2 * Math.pow(Math.max(0.01, 1 - (frac - 0.12) / 0.92), 0.88)) * s;
      radii.push(Math.max(1.8 * s, r));
    }

    c.save();
    c.globalAlpha = monster.alpha;

    // Compute smooth contour normals
    const upper = [];
    const lower = [];
    for (let i = 0; i < pts.length; i++) {
      const curr = pts[i];
      const next = pts[Math.min(pts.length - 1, i + 1)];
      const prev = pts[Math.max(0, i - 1)];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      let nx = -dy / len;
      let ny = dx / len;
      if (ny > 0) {
        nx = -nx;
        ny = -ny;
      }
      const r = radii[i];
      upper.push({ x: curr.x + nx * r, y: curr.y + ny * r, nx, ny });
      lower.push({ x: curr.x - nx * r * 0.88, y: curr.y - ny * r * 0.88 });
    }

    // Translucent scalloped dorsal fin ridge
    c.fillStyle = "rgba(45, 212, 191, 0.34)";
    c.beginPath();
    for (let i = 1; i < pts.length - 1; i++) {
      const u = upper[i];
      const finH = (6 + Math.sin(i * 0.95) * 4.2) * (1 - (i / pts.length) * 0.65) * s;
      if (i === 1) c.moveTo(u.x, u.y);
      c.quadraticCurveTo(u.x + u.nx * finH, u.y + u.ny * finH, upper[i + 1].x, upper[i + 1].y);
    }
    for (let i = pts.length - 2; i >= 1; i--) {
      c.lineTo(pts[i].x, pts[i].y);
    }
    c.closePath();
    c.fill();

    // Tail fluke fin
    const tailTip = pts[pts.length - 1];
    const tailPrev = pts[pts.length - 3];
    const tailAng = Math.atan2(tailTip.y - tailPrev.y, tailTip.x - tailPrev.x);
    c.save();
    c.translate(tailTip.x, tailTip.y);
    c.rotate(tailAng);
    c.fillStyle = "rgba(45, 212, 191, 0.38)";
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(14 * s, -12 * s, 26 * s, -4 * s);
    c.quadraticCurveTo(14 * s, 0, 24 * s, 10 * s);
    c.quadraticCurveTo(10 * s, 9 * s, 0, 0);
    c.fill();
    c.restore();

    // Serpent body silhouette (clean two-tone shaded fill)
    c.fillStyle = "#0e3145";
    c.beginPath();
    c.moveTo(upper[0].x, upper[0].y);
    for (let i = 1; i < upper.length; i++) c.lineTo(upper[i].x, upper[i].y);
    for (let i = lower.length - 1; i >= 0; i--) c.lineTo(lower[i].x, lower[i].y);
    c.closePath();
    c.fill();

    // Dorsal sheen highlight stroke
    c.strokeStyle = "rgba(94, 234, 212, 0.28)";
    c.lineWidth = 1.6 * s;
    c.beginPath();
    for (let i = 1; i < upper.length - 2; i++) {
      if (i === 1) c.moveTo(upper[i].x, upper[i].y);
      else c.lineTo(upper[i].x, upper[i].y);
    }
    c.stroke();

    // Bioluminescent abyssal markings pulsing softly along the flanks
    for (let i = 2; i < pts.length - 3; i += 2) {
      const p = pts[i];
      const pulse = 0.34 + 0.42 * (0.5 + 0.5 * Math.sin(t * 3.1 - i * 0.55));
      c.fillStyle = `rgba(94, 234, 212, ${pulse.toFixed(3)})`;
      c.beginPath();
      c.arc(p.x, p.y - radii[i] * 0.12, Math.max(1.2, radii[i] * 0.17), 0, Math.PI * 2);
      c.fill();
    }

    // Sculpted dragon-serpent head with animated hunting jaw
    const head = pts[0];
    const neck = pts[2];
    const headAng = Math.atan2(head.y - neck.y, head.x - neck.x);
    const facingLeft = Math.cos(headAng) < 0;
    const jawAngle = monster.jawOpen * 0.42;

    c.save();
    c.translate(head.x, head.y);
    c.rotate(headAng);
    if (facingLeft) c.scale(1, -1);

    // Sensory whisker barbels
    c.strokeStyle = "rgba(94, 234, 212, 0.54)";
    c.lineWidth = 1.4 * s;
    c.lineCap = "round";
    const whiskWave = Math.sin(t * 4.5) * 4.5 * s;
    c.beginPath();
    c.moveTo(14 * s, 4 * s);
    c.quadraticCurveTo(2 * s, 14 * s + whiskWave, -18 * s, 16 * s - whiskWave * 0.6);
    c.moveTo(10 * s, 6 * s);
    c.quadraticCurveTo(-4 * s, 18 * s - whiskWave * 0.7, -24 * s, 20 * s + whiskWave * 0.4);
    c.stroke();

    // Swept dorsal head horns
    c.fillStyle = "#164e63";
    c.beginPath();
    c.moveTo(-4 * s, -9 * s);
    c.quadraticCurveTo(-18 * s, -22 * s, -26 * s, -15 * s);
    c.quadraticCurveTo(-14 * s, -11 * s, -8 * s, -4 * s);
    c.closePath();
    c.fill();

    // Animated lower jaw (opens wide when hunting prey!)
    c.save();
    c.translate(2 * s, 5 * s);
    c.rotate(jawAngle);
    c.fillStyle = "#0a2436";
    c.beginPath();
    c.moveTo(-12 * s, -1 * s);
    c.lineTo(15 * s, 1 * s);
    c.lineTo(12 * s, 6 * s);
    c.quadraticCurveTo(0, 8 * s, -12 * s, 4 * s);
    c.closePath();
    c.fill();
    c.restore();

    // Upper skull & tapered snout
    c.fillStyle = "#15465c";
    c.beginPath();
    c.moveTo(-12 * s, -10 * s);
    c.quadraticCurveTo(4 * s, -15 * s, 22 * s, -4 * s);
    c.quadraticCurveTo(26 * s, 0, 21 * s, 4 * s);
    c.lineTo(-10 * s, 5 * s);
    c.closePath();
    c.fill();

    // Gleaming fangs along upper jaw
    c.fillStyle = "rgba(218, 246, 255, 0.80)";
    for (let k = 0; k < 3; k++) {
      const tx = (10 + k * 3.6) * s;
      c.beginPath();
      c.moveTo(tx, 3.4 * s);
      c.lineTo(tx + 1.2 * s, (6.5 + monster.jawOpen * 1.5) * s);
      c.lineTo(tx + 2.4 * s, 3.4 * s);
      c.closePath();
      c.fill();
    }

    // Crisp deep-sea eye without surrounding light halo
    c.fillStyle = "#e0f2fe";
    c.beginPath();
    c.ellipse(6 * s, -4.5 * s, 3.2 * s, 2.0 * s, -0.15, 0, Math.PI * 2);
    c.fill();
    c.fillStyle = "#042f2e";
    c.beginPath();
    c.ellipse(6.5 * s, -4.5 * s, 0.9 * s, 1.9 * s, 0, 0, Math.PI * 2);
    c.fill();
    c.restore();

    c.restore();
  }

  function drawTreasureChestAndSkeleton(c, w, h, dt, t) {
    const floorBase = h * 0.945;
    const s = Math.max(0.84, Math.min(1.12, w / 960));

    // 1. CLICKABLE ABYSSAL TREASURE CHEST (Ocean Floor)
    if (treasure) {
      const cx = w * treasure.xFrac;
      const cy = floorBase + treasure.yOffset;
      treasure.hitBox = {
        x: cx - 34 * s,
        y: cy - 42 * s,
        w: 68 * s,
        h: 58 * s
      };

      const targetOpen = treasure.opened ? 1 : 0;
      treasure.openProgress += (targetOpen - treasure.openProgress) * Math.min(1, dt * 6.5);
      if (treasure.pulseBoost > 0) treasure.pulseBoost = Math.max(0, treasure.pulseBoost - dt * 1.4);

      // Gentle ambient golden sparkles while chest is open
      if (treasure.opened && Math.random() < dt * 3.8) {
        treasureSparkles.push({
          x: cx + (Math.random() - 0.5) * 26 * s,
          y: cy - 16 * s,
          vx: (Math.random() - 0.5) * 14,
          vy: -(18 + Math.random() * 22),
          life: 0,
          maxLife: 1.5 + Math.random() * 0.9,
          isNote: Math.random() < 0.28,
          scale: 0.55 + Math.random() * 0.4,
          phase: Math.random() * Math.PI * 2
        });
      }

      c.save();
      c.translate(cx, cy);
      c.scale(s, s);

      // Golden volumetric illumination beam when opened!
      if (treasure.openProgress > 0.02) {
        const op = treasure.openProgress;
        const glowPulse = 0.85 + 0.15 * Math.sin(t * 2.8) + treasure.pulseBoost * 0.35;
        c.save();
        c.globalCompositeOperation = "screen";
        const beamGrad = c.createLinearGradient(0, -10, 0, -125);
        beamGrad.addColorStop(0.0, `rgba(255, 226, 118, ${(0.52 * op * glowPulse).toFixed(3)})`);
        beamGrad.addColorStop(0.45, `rgba(250, 204, 21, ${(0.22 * op * glowPulse).toFixed(3)})`);
        beamGrad.addColorStop(1.0, "rgba(250, 204, 21, 0)");
        c.fillStyle = beamGrad;
        c.beginPath();
        c.moveTo(-18, -12);
        c.lineTo(18, -12);
        c.lineTo(54, -122);
        c.lineTo(-54, -122);
        c.closePath();
        c.fill();

        // Warm golden floor halo
        c.fillStyle = `rgba(250, 204, 21, ${(0.18 * op * glowPulse).toFixed(3)})`;
        c.beginPath();
        c.ellipse(0, -6, 46, 22, 0, 0, Math.PI * 2);
        c.fill();
        c.restore();
      } else {
        // Subtle mysterious hover / seam shimmer while closed so curious explorers spot it
        const seamShimmer = (chestHovered ? 0.32 : 0.10 + 0.08 * Math.max(0, Math.sin(t * 1.8 + treasure.glintPhase)));
        c.fillStyle = `rgba(250, 204, 21, ${seamShimmer.toFixed(3)})`;
        c.beginPath();
        c.ellipse(0, -8, 30, 16, 0, 0, Math.PI * 2);
        c.fill();
      }

      // Ground shadow under chest
      c.fillStyle = "rgba(0, 2, 8, 0.65)";
      c.beginPath();
      c.ellipse(0, 6, 26, 5.5, 0, 0, Math.PI * 2);
      c.fill();

      // Chest base box (weathered dark oak + brass straps)
      c.fillStyle = "#4a2a14";
      c.beginPath();
      c.roundRect ? c.roundRect(-21, -13, 42, 19, 3) : c.rect(-21, -13, 42, 19);
      c.fill();
      c.strokeStyle = "#291508";
      c.lineWidth = 1.2;
      c.stroke();

      // Vertical brass reinforcement straps
      c.fillStyle = "#c99732";
      c.fillRect(-15, -13, 4, 19);
      c.fillRect(11, -13, 4, 19);
      c.fillRect(-21, -13, 42, 2.5);

      // Glowing golden coin hoard peeking inside when open
      if (treasure.openProgress > 0.05) {
        c.fillStyle = "#fde047";
        c.beginPath();
        c.ellipse(0, -13, 17 * treasure.openProgress, 5.5 * treasure.openProgress, 0, Math.PI, 0);
        c.fill();
        c.fillStyle = "#fffbeb";
        c.beginPath();
        c.ellipse(-4, -14, 7 * treasure.openProgress, 2.4 * treasure.openProgress, 0, Math.PI, 0);
        c.fill();
      }

      // Hinged arched chest lid (flips open smoothly!)
      c.save();
      c.translate(0, -13);
      const lidLift = treasure.openProgress;
      c.translate(0, -lidLift * 5);
      c.scale(1, 1 - lidLift * 0.42);
      c.fillStyle = "#5c341a";
      c.beginPath();
      c.moveTo(-22, 0);
      c.quadraticCurveTo(-22, -13, 0, -13);
      c.quadraticCurveTo(22, -13, 22, 0);
      c.closePath();
      c.fill();
      c.strokeStyle = "#c99732";
      c.lineWidth = 2.2;
      c.stroke();
      // Lid straps
      c.strokeStyle = "#d4a53c";
      c.lineWidth = 3.2;
      c.beginPath();
      c.moveTo(-13, -11.5); c.lineTo(-13, 0);
      c.moveTo(13, -11.5); c.lineTo(13, 0);
      c.stroke();
      c.restore();

      // Golden front clasp / lock plate
      c.fillStyle = treasure.opened ? "#fde047" : (chestHovered ? "#facc15" : "#d9a73e");
      c.beginPath();
      c.roundRect ? c.roundRect(-4.2, -14.5, 8.4, 7.5, 2) : c.rect(-4.2, -14.5, 8.4, 7.5);
      c.fill();
      c.fillStyle = "#291508";
      c.beginPath();
      c.arc(0, -10.8, 1.35, 0, Math.PI * 2);
      c.fill();

      // Radiant floating golden music note hovering above the opened chest!
      if (treasure.openProgress > 0.12) {
        const noteOp = clamp01((treasure.openProgress - 0.12) / 0.88);
        const bobY = -44 - noteOp * 8 + Math.sin(t * 2.6) * 4.5;
        const tilt = Math.sin(t * 1.9) * 0.10;
        c.save();
        c.translate(0, bobY);
        c.rotate(tilt);
        c.globalAlpha = noteOp;
        // Soft golden halo behind the floating note
        c.fillStyle = "rgba(253, 224, 71, 0.24)";
        c.beginPath();
        c.arc(0, -2, 19, 0, Math.PI * 2);
        c.fill();
        c.fillStyle = "#fef08a";
        c.strokeStyle = "#fde047";
        c.lineWidth = 2.4;
        c.lineCap = "round";
        c.lineJoin = "round";
        c.beginPath();
        c.ellipse(-6.5, 6.5, 4.4, 3.1, -0.35, 0, Math.PI * 2);
        c.ellipse(6.0, 4.2, 4.4, 3.1, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(-2.8, 5.4);
        c.lineTo(-2.8, -10.5);
        c.lineTo(9.6, -12.8);
        c.lineTo(9.6, 3.2);
        c.stroke();
        c.lineWidth = 3.2;
        c.beginPath();
        c.moveTo(-2.8, -10.5);
        c.lineTo(9.6, -12.8);
        c.stroke();
        c.restore();
      }
      c.restore();
    }

    // 2. Illustrated Sunken Skeleton resting peacefully on bottom-right seabed
    c.save();
    const skX = w * 0.81;
    const skY = floorBase + 4;
    c.translate(skX, skY);
    c.scale(s, s);

    const boneFill = "rgba(198, 216, 228, 0.78)";
    const boneShade = "rgba(130, 158, 182, 0.66)";

    c.strokeStyle = boneShade;
    c.lineWidth = 2.6;
    c.lineCap = "round";
    c.beginPath();
    c.moveTo(-2, -10);
    c.quadraticCurveTo(10, -4, 24, 3);
    c.stroke();

    c.strokeStyle = boneFill;
    c.lineWidth = 2.0;
    for (let r = 0; r < 4; r++) {
      const rx = 2 + r * 5.2;
      const ry = -8 + r * 2.5;
      c.beginPath();
      c.arc(rx, ry + 5, 7.5 - r * 0.6, -Math.PI * 0.78, Math.PI * 0.12);
      c.stroke();
    }

    c.strokeStyle = boneFill;
    c.lineWidth = 2.4;
    c.beginPath();
    c.moveTo(-6, -2);
    c.lineTo(-22, 6);
    c.moveTo(24, 3);
    c.lineTo(40, 8);
    c.moveTo(26, 5);
    c.lineTo(36, 12);
    c.stroke();

    c.save();
    c.translate(-10, -14);
    c.rotate(-0.24);
    c.fillStyle = boneFill;
    c.beginPath();
    c.arc(0, 0, 9.2, 0, Math.PI * 2);
    c.fill();
    c.fillRect(-5.2, 4.5, 10.4, 5.2);
    c.fillStyle = "#081222";
    c.beginPath();
    c.arc(-3.2, 0.5, 2.3, 0, Math.PI * 2);
    c.arc(3.2, 0.5, 2.3, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(0, 2.6);
    c.lineTo(-1.3, 5.2);
    c.lineTo(1.3, 5.2);
    c.closePath();
    c.fill();
    c.strokeStyle = "#081222";
    c.lineWidth = 1;
    c.beginPath();
    c.moveTo(-2.5, 7.5); c.lineTo(-2.5, 9.8);
    c.moveTo(0, 7.5); c.lineTo(0, 9.8);
    c.moveTo(2.5, 7.5); c.lineTo(2.5, 9.8);
    c.stroke();
    c.restore();

    const bubY = -24 - ((t * 12) % 34);
    const bubAlpha = clamp01(1 - Math.abs(bubY + 41) / 22) * 0.45;
    c.strokeStyle = `rgba(175, 232, 255, ${bubAlpha.toFixed(3)})`;
    c.lineWidth = 1;
    c.beginPath();
    c.arc(-14 + Math.sin(t * 2) * 2.5, bubY, 2.2, 0, Math.PI * 2);
    c.stroke();

    c.restore();
  }

  function updateAndDrawParticles(c, w, h, waterY, dt, t) {
    // Rising underwater bubbles
    for (const b of bubbles) {
      const bx = b.xFrac * w + Math.sin(t * 1.4 + b.wobble) * 5;
      const travel = h - waterY - 24;
      const rawY = (b.yFrac * h - waterY - t * b.speed) % travel;
      const by = waterY + 12 + (rawY < 0 ? rawY + travel : rawY);
      const fade = clamp01((by - waterY) / 36) * clamp01((h - by) / 80);
      c.strokeStyle = `rgba(195, 242, 255, ${(b.alpha * fade).toFixed(3)})`;
      c.lineWidth = 1;
      c.beginPath();
      c.arc(bx, by, b.r, 0, Math.PI * 2);
      c.stroke();
    }

    // Bioluminescent plankton & marine snow
    for (const p of plankton) {
      const px = p.xFrac * w + Math.sin(t * 0.5 + p.phase) * 7;
      const py = p.yFrac * h + Math.cos(t * 0.4 + p.phase) * 5;
      const twinkle = 0.22 + 0.44 * (0.5 + 0.5 * Math.sin(t * p.speed + p.phase));
      c.fillStyle = p.warm
        ? `rgba(216, 180, 254, ${twinkle.toFixed(3)})`
        : `rgba(103, 232, 249, ${twinkle.toFixed(3)})`;
      c.beginPath();
      c.arc(px, py, p.r, 0, Math.PI * 2);
      c.fill();
    }

    // Monster chomp & fishing splash bursts
    for (let i = burstEffects.length - 1; i >= 0; i--) {
      const fx = burstEffects[i];
      fx.life += dt;
      fx.x += fx.vx * dt;
      fx.y += fx.vy * dt;
      fx.vx *= 0.94;
      fx.vy = fx.vy * 0.94 - 8 * dt;
      const alpha = clamp01(1 - fx.life / fx.maxLife) * 0.85;
      if (fx.isBubble) {
        c.strokeStyle = `rgba(${fx.color}, ${alpha.toFixed(3)})`;
        c.lineWidth = 1.2;
        c.beginPath();
        c.arc(fx.x, fx.y, fx.r, 0, Math.PI * 2);
        c.stroke();
      } else {
        c.fillStyle = `rgba(${fx.color}, ${alpha.toFixed(3)})`;
        c.beginPath();
        c.arc(fx.x, fx.y, fx.r * 0.8, 0, Math.PI * 2);
        c.fill();
      }
      if (fx.life >= fx.maxLife) burstEffects.splice(i, 1);
    }

    // Golden treasure sparkles & rising mini music notes
    for (let i = treasureSparkles.length - 1; i >= 0; i--) {
      const sp = treasureSparkles[i];
      sp.life += dt;
      sp.x += (sp.vx + Math.sin(t * 3 + sp.phase) * 6) * dt;
      sp.y += sp.vy * dt;
      const p = sp.life / sp.maxLife;
      const alpha = clamp01(p * 4) * clamp01((1 - p) * 1.8);
      if (sp.isNote) {
        c.save();
        c.translate(sp.x, sp.y);
        c.scale(sp.scale * 0.65, sp.scale * 0.65);
        c.fillStyle = `rgba(254, 240, 138, ${alpha.toFixed(3)})`;
        c.strokeStyle = `rgba(250, 204, 21, ${alpha.toFixed(3)})`;
        c.lineWidth = 2;
        c.beginPath();
        c.ellipse(-2, 5, 3.6, 2.5, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(1.2, 4);
        c.lineTo(1.2, -9);
        c.quadraticCurveTo(7.5, -7, 6.5, -1);
        c.stroke();
        c.restore();
      } else {
        c.fillStyle = `rgba(254, 240, 138, ${(alpha * 0.92).toFixed(3)})`;
        c.beginPath();
        c.arc(sp.x, sp.y, 1.9 * sp.scale, 0, Math.PI * 2);
        c.fill();
      }
      if (sp.life >= sp.maxLife) treasureSparkles.splice(i, 1);
    }

    // Thoughtfully placed hand-drawn vector musical notes across sky & ocean depths
    for (const n of notes) {
      const nx = n.xFrac * w + Math.sin(t * 0.7 + n.phase) * 6;
      const ny = n.yFrac * h + Math.cos(t * 0.9 + n.phase) * 5;
      const tilt = Math.sin(t * 0.8 + n.phase) * 0.14;
      const s = n.scale * Math.max(0.84, Math.min(1.08, w / 980));

      let color = "rgba(255, 255, 255, 0.52)";
      if (n.zone === "sky") color = "rgba(28, 88, 138, 0.40)";
      else if (n.zone === "shallow") color = "rgba(205, 250, 255, 0.48)";
      else if (n.zone === "mid") color = "rgba(155, 224, 255, 0.42)";
      else if (n.zone === "deep") color = "rgba(165, 198, 255, 0.36)";
      else if (n.zone === "abyss") color = "rgba(130, 244, 232, 0.50)";

      c.save();
      c.translate(nx, ny);
      c.rotate(tilt);
      c.scale(s, s);
      c.fillStyle = color;
      c.strokeStyle = color;
      c.lineWidth = 1.9;
      c.lineCap = "round";
      c.lineJoin = "round";

      if (n.kind === "single") {
        c.beginPath();
        c.ellipse(-2, 6, 4.2, 3.0, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(1.5, 5);
        c.lineTo(1.5, -10);
        c.quadraticCurveTo(8.5, -8, 7.5, -1.5);
        c.stroke();
      } else {
        c.beginPath();
        c.ellipse(-6.5, 6.5, 3.8, 2.7, -0.35, 0, Math.PI * 2);
        c.ellipse(5.5, 4.5, 3.8, 2.7, -0.35, 0, Math.PI * 2);
        c.fill();
        c.beginPath();
        c.moveTo(-3.2, 5.5);
        c.lineTo(-3.2, -9.5);
        c.lineTo(8.8, -11.5);
        c.lineTo(8.8, 3.5);
        c.stroke();
        c.lineWidth = 2.6;
        c.beginPath();
        c.moveTo(-3.2, -9.5);
        c.lineTo(8.8, -11.5);
        c.stroke();
      }
      c.restore();
    }
  }

  function pointInTreasure(clientX, clientY) {
    if (!activeCanvas || !treasure) return false;
    const rect = activeCanvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const hb = treasure.hitBox;
    return x >= hb.x && x <= hb.x + hb.w && y >= hb.y && y <= hb.y + hb.h;
  }

  function renderFrame(ts) {
    if (!activeCanvas || !ctx || !document.body.contains(activeCanvas)) {
      stop();
      return;
    }
    if (document.hidden) {
      lastTs = 0;
      if (!reducedMotion) rafId = requestAnimationFrame(renderFrame);
      return;
    }
    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - lastTs) / 1000));
    lastTs = ts;
    if (!reducedMotion) {
      simTime += dt;
    }

    const w = sw;
    const h = sh;
    if (w > 20 && h > 20) {
      const waterY = h * 0.22;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Blit pre-rendered static sky, ocean column, seabed & watercolor grain in <0.2ms
      if (bgCanvas) {
        ctx.drawImage(bgCanvas, 0, 0, w, h);
      }

      drawSkyDynamic(ctx, w, h, simTime);
      drawSunRays(ctx, w, h, waterY, simTime);
      drawIceberg(ctx, w, h, waterY, simTime);

      updateFisherman(dt, w, h, waterY, simTime);
      drawFishermanBoat(ctx, w, h, waterY, simTime);

      drawFishSchools(ctx, w, h, simTime);
      drawSeaTurtle(ctx, w, h, simTime);
      drawMantaRay(ctx, w, h, simTime);
      drawJellyfish(ctx, w, h, simTime);
      updateAndDrawPreyFish(ctx, w, h, dt, simTime);
      drawGiantSquid(ctx, w, h, simTime);
      drawAnglerfish(ctx, w, h, simTime);
      updateAndDrawSeaMonster(ctx, w, h, dt, simTime);
      drawTreasureChestAndSkeleton(ctx, w, h, dt, simTime);
      updateAndDrawParticles(ctx, w, h, waterY, dt, simTime);

      ctx.restore();
    }

    if (!reducedMotion) {
      rafId = requestAnimationFrame(renderFrame);
    }
  }

  function resizeCanvas() {
    if (!activeCanvas) return;
    const rect = activeCanvas.getBoundingClientRect();
    sw = Math.max(320, Math.round(rect.width));
    sh = Math.max(820, Math.round(rect.height));
    // Keep DPR balanced on tall iceberg scenes for locked 60 FPS even on 4K displays
    dpr = Math.min(sh > 1100 ? 1.5 : 2, window.devicePixelRatio || 1);
    activeCanvas.width = Math.round(sw * dpr);
    activeCanvas.height = Math.round(sh * dpr);
    rebuildStaticBackdrop();
    if (reducedMotion && ctx) {
      renderFrame(performance.now());
    }
  }

  function detachStageListeners() {
    if (stageEl) {
      if (onStageClick) stageEl.removeEventListener("click", onStageClick);
      if (onStageMove) stageEl.removeEventListener("mousemove", onStageMove);
      if (onStageLeave) stageEl.removeEventListener("mouseleave", onStageLeave);
      stageEl.style.cursor = "";
    }
    stageEl = null;
    onStageClick = null;
    onStageMove = null;
    onStageLeave = null;
    chestHovered = false;
  }

  function stop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (resizeObserver) {
      try { resizeObserver.disconnect(); } catch {}
      resizeObserver = null;
    }
    detachStageListeners();
    activeCanvas = null;
    ctx = null;
    lastTs = 0;
  }

  function mount(canvasEl, opts = {}) {
    stop();
    if (!canvasEl) return;
    activeCanvas = canvasEl;
    ctx = canvasEl.getContext("2d");
    if (!ctx) return;
    reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    initEntities(opts);
    resizeCanvas();

    stageEl = canvasEl.closest(".iceberg-stage") || canvasEl.parentElement;
    if (stageEl) {
      onStageMove = (ev) => {
        if (ev.target && typeof ev.target.closest === "function" && ev.target.closest("button, a")) {
          if (chestHovered) {
            chestHovered = false;
            stageEl.style.cursor = "";
          }
          return;
        }
        const over = pointInTreasure(ev.clientX, ev.clientY);
        if (over !== chestHovered) {
          chestHovered = over;
          stageEl.style.cursor = over ? "pointer" : "";
        }
      };
      onStageLeave = () => {
        chestHovered = false;
        if (stageEl) stageEl.style.cursor = "";
      };
      onStageClick = (ev) => {
        if (ev.target && typeof ev.target.closest === "function" && ev.target.closest("button, a")) {
          return;
        }
        if (pointInTreasure(ev.clientX, ev.clientY) && treasure) {
          const firstOpen = !treasure.opened;
          treasure.opened = true;
          treasure.pulseBoost = 1.0;
          const floorBase = sh * 0.945;
          spawnTreasureBurst(sw * treasure.xFrac, floorBase + treasure.yOffset, firstOpen ? 22 : 12);
          window.dispatchEvent(new CustomEvent("freq-iceberg-treasure-opened", { detail: { firstOpen } }));
        }
      };
      stageEl.addEventListener("mousemove", onStageMove);
      stageEl.addEventListener("mouseleave", onStageLeave);
      stageEl.addEventListener("click", onStageClick);
    }

    if (typeof ResizeObserver !== "undefined") {
      resizeObserver = new ResizeObserver(() => resizeCanvas());
      resizeObserver.observe(canvasEl);
    }
    lastTs = 0;
    rafId = requestAnimationFrame(renderFrame);
  }

  window.FreqIcebergScene = { mount, stop };
})();
