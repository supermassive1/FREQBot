(() => {
  const STORAGE_KEY = "freq_eq_state_v1";
  const BAND_LABELS = ["32", "64", "125", "250", "500", "1K", "2K", "4K", "8K", "16K"];
  const PRESETS = {
    flat:       { label: "Flat",          preamp: 0,    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    bass:       { label: "Bass Boost",    preamp: -1.5, bands: [5.5, 4.5, 3.0, 1.5, 0, 0, 0, 0.5, 1.0, 1.0] },
    rock:       { label: "Rock / Metal",  preamp: -1.0, bands: [3.5, 2.5, 1.0, -1.0, -1.5, 0.5, 2.5, 3.5, 3.0, 2.5] },
    synthwave:  { label: "Synthwave",     preamp: -1.0, bands: [4.0, 3.0, 1.5, -0.5, -1.0, 1.0, 2.5, 3.5, 4.0, 3.0] },
    vocal:      { label: "Vocal Clarity", preamp: -0.5, bands: [-2.0, -1.5, -0.5, 1.0, 2.5, 3.5, 3.0, 1.5, 0.5, 0] },
    acoustic:   { label: "Acoustic",      preamp: -0.5, bands: [2.0, 1.5, 1.0, 0.5, 1.5, 1.5, 2.0, 2.5, 2.0, 1.0] },
    electronic: { label: "Electronic",    preamp: -1.5, bands: [5.0, 4.0, 1.5, -1.0, -1.5, 0.5, 2.0, 3.5, 4.0, 4.5] },
    latenight:  { label: "Late Night",    preamp: -2.0, bands: [2.5, 2.0, 1.0, 0.5, 0, -0.5, -1.0, -1.5, -2.0, -2.5] },
    custom:     { label: "Custom",        preamp: 0,    bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }
  };

  function getInvoke() {
    return window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke || null;
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed.bands) && parsed.bands.length === 10) {
          return {
            enabled: !!parsed.enabled,
            preset: typeof parsed.preset === "string" && PRESETS[parsed.preset] ? parsed.preset : "custom",
            preamp: Number.isFinite(Number(parsed.preamp)) ? Number(parsed.preamp) : 0,
            bands: parsed.bands.map((v) => Math.max(-12, Math.min(12, Number(v) || 0)))
          };
        }
      }
    } catch {}
    return { enabled: false, preset: "flat", preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  }

  let eqState = loadState();
  let sendTimer = null;

  function saveState() {
    try { window.dispatchEvent(new CustomEvent('freq-eq-changed', { detail: eqState })); } catch {}
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(eqState)); } catch {}
  }

  function updateButtonBadge() {
    const btn = document.getElementById("btn-eq-modal");
    if (!btn) return;
    btn.classList.toggle("is-eq-active", !!eqState.enabled);
    btn.title = eqState.enabled
      ? `10-Band Equalizer (ON — ${PRESETS[eqState.preset]?.label || "Custom"})`
      : "10-Band Equalizer (OFF)";
  }

  function pushToBackend(immediate = false) {
    const fire = () => {
      const inv = getInvoke();
      if (!inv) return;
      inv("set_eq", {
        enabled: !!eqState.enabled,
        preamp: Number(eqState.preamp) || 0,
        bands: eqState.bands.map((v) => Number(v) || 0)
      }).catch(() => {});
    };
    if (sendTimer) clearTimeout(sendTimer);
    if (immediate) fire();
    else sendTimer = setTimeout(fire, 30);
  }

  function formatDb(v) {
    const n = Number(v) || 0;
    return (n > 0 ? "+" : "") + n.toFixed(1) + " dB";
  }

  function buildModal() {
    if (document.getElementById("freq-eq-overlay")) return;
    const overlay = document.createElement("div");
    overlay.id = "freq-eq-overlay";
    overlay.className = "freq-eq-overlay hidden";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-label", "10-Band Equalizer");

    const presetOpts = Object.entries(PRESETS)
      .map(([k, p]) => `<option value="${k}">${p.label}</option>`)
      .join("");

    const slidersHtml = BAND_LABELS.map((lbl, idx) => `
      <div class="freq-eq-band">
        <span class="freq-eq-val" id="freq-eq-val-${idx}">0.0 dB</span>
        <div class="freq-eq-slider-slot">
          <input type="range" class="freq-eq-vslider" id="freq-eq-band-${idx}" data-band="${idx}" min="-12" max="12" step="0.5" value="0" aria-label="${lbl} Hz" />
        </div>
        <span class="freq-eq-hz">${lbl}</span>
      </div>
    `).join("");

    overlay.innerHTML = `
      <div class="freq-eq-modal">
        <div class="freq-eq-header">
          <div class="freq-eq-title-wrap">
            <h3>10-Band Equalizer</h3>
            <span class="freq-eq-sub">Real-time Web Audio shaping</span>
          </div>
          <div class="freq-eq-header-controls">
            <label class="freq-eq-switch">
              <input type="checkbox" id="freq-eq-enabled" />
              <span class="freq-eq-switch-track"></span>
              <span class="freq-eq-switch-lbl" id="freq-eq-status-lbl">OFF</span>
            </label>
            <button type="button" class="freq-eq-close" id="freq-eq-close" aria-label="Close Equalizer">&times;</button>
          </div>
        </div>

        <div class="freq-eq-toolbar">
          <div class="freq-eq-preset-wrap">
            <label for="freq-eq-preset">Preset</label>
            <select id="freq-eq-preset">${presetOpts}</select>
          </div>
          <div class="freq-eq-preamp-wrap">
            <label for="freq-eq-preamp">Preamp <span id="freq-eq-preamp-val">0.0 dB</span></label>
            <input type="range" id="freq-eq-preamp" min="-12" max="12" step="0.5" value="0" />
          </div>
          <button type="button" class="freq-eq-reset-btn" id="freq-eq-reset">Reset</button>
        </div>

        <div class="freq-eq-bands" id="freq-eq-bands-wrap">
          ${slidersHtml}
        </div>
      </div>
    `;

    document.body.appendChild(overlay);

    const closeModal = () => overlay.classList.add("hidden");
    overlay.addEventListener("click", (e) => { if (e.target === overlay) closeModal(); });
    document.getElementById("freq-eq-close").addEventListener("click", closeModal);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !overlay.classList.contains("hidden")) closeModal();
    });

    document.getElementById("freq-eq-enabled").addEventListener("change", (e) => {
      eqState.enabled = !!e.target.checked;
      syncModalUI();
      saveState();
      updateButtonBadge();
      pushToBackend(true);
    });

    document.getElementById("freq-eq-preset").addEventListener("change", (e) => {
      const key = e.target.value;
      if (PRESETS[key] && key !== "custom") {
        eqState.preset = key;
        eqState.preamp = PRESETS[key].preamp;
        eqState.bands = [...PRESETS[key].bands];
        eqState.enabled = true;
      } else {
        eqState.preset = "custom";
      }
      syncModalUI();
      saveState();
      updateButtonBadge();
      pushToBackend(true);
    });

    document.getElementById("freq-eq-preamp").addEventListener("input", (e) => {
      eqState.preamp = Number(e.target.value) || 0;
      eqState.preset = "custom";
      if (!eqState.enabled) eqState.enabled = true;
      syncModalUI();
      saveState();
      updateButtonBadge();
      pushToBackend(false);
    });

    document.getElementById("freq-eq-reset").addEventListener("click", () => {
      eqState.preset = "flat";
      eqState.preamp = 0;
      eqState.bands = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      syncModalUI();
      saveState();
      updateButtonBadge();
      pushToBackend(true);
    });

    overlay.querySelectorAll(".freq-eq-vslider").forEach((inp) => {
      inp.addEventListener("input", (e) => {
        const idx = Number(e.target.dataset.band);
        eqState.bands[idx] = Number(e.target.value) || 0;
        eqState.preset = "custom";
        if (!eqState.enabled) eqState.enabled = true;
        syncModalUI();
        saveState();
        updateButtonBadge();
        pushToBackend(false);
      });
    });
  }

  function syncModalUI() {
    const en = document.getElementById("freq-eq-enabled");
    if (!en) return;
    en.checked = !!eqState.enabled;
    document.getElementById("freq-eq-status-lbl").textContent = eqState.enabled ? "ON" : "OFF";
    document.getElementById("freq-eq-preset").value = eqState.preset;
    document.getElementById("freq-eq-preamp").value = eqState.preamp;
    document.getElementById("freq-eq-preamp-val").textContent = formatDb(eqState.preamp);
    document.getElementById("freq-eq-bands-wrap").classList.toggle("is-bypassed", !eqState.enabled);
    eqState.bands.forEach((val, idx) => {
      const sl = document.getElementById(`freq-eq-band-${idx}`);
      const vl = document.getElementById(`freq-eq-val-${idx}`);
      if (sl) sl.value = val;
      if (vl) vl.textContent = formatDb(val);
    });
  }

  function init() {
    buildModal();
    syncModalUI();
    updateButtonBadge();

    const btn = document.getElementById("btn-eq-modal");
    if (btn) {
      btn.addEventListener("click", () => {
        syncModalUI();
        document.getElementById("freq-eq-overlay")?.classList.toggle("hidden");
      });
    }

    // Re-push saved EQ state shortly after startup if enabled
    if (eqState.enabled) {
      setTimeout(() => pushToBackend(true), 2500);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();