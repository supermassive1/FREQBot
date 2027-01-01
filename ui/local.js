(() => {
  const FOLDERS_KEY = "freq_local_folders_v1";
  const EQ_STORAGE_KEY = "freq_eq_state_v1";
  const FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

  function getInvoke() {
    return window.__TAURI__?.core?.invoke || window.__TAURI_INTERNALS__?.invoke || null;
  }

  let folders = [];
  let tracks = [];
  let filteredTracks = [];
  let searchTerm = "";
  let activeTrack = null;
  let scanning = false;

  // Dedicated HTML5 audio + Web Audio EQ graph for local tracks
  const audio = new Audio();
  audio.crossOrigin = "anonymous";
  audio.preload = "metadata";
  let eqGraph = null;

  function loadFolders() {
    try {
      const raw = localStorage.getItem(FOLDERS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string" && x.trim());
      }
    } catch {}
    return [];
  }

  function saveFolders() {
    try { localStorage.setItem(FOLDERS_KEY, JSON.stringify(folders)); } catch {}
  }

  function readEqState() {
    try {
      const raw = localStorage.getItem(EQ_STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch {}
    return { enabled: false, preamp: 0, bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
  }

  function applyLocalEq(cfg) {
    try {
      if (!cfg) cfg = readEqState();
      if (!eqGraph) {
        if (!cfg.enabled) return;
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        const src = ctx.createMediaElementSource(audio);
        const preamp = ctx.createGain();
        const filters = FREQS.map((f, idx) => {
          const b = ctx.createBiquadFilter();
          b.type = idx === 0 ? "lowshelf" : (idx === FREQS.length - 1 ? "highshelf" : "peaking");
          b.frequency.value = f;
          b.Q.value = 1.4;
          b.gain.value = 0;
          return b;
        });
        src.connect(preamp);
        let last = preamp;
        for (const f of filters) { last.connect(f); last = f; }
        last.connect(ctx.destination);
        eqGraph = { ctx, preamp, filters };
      }
      if (eqGraph.ctx.state === "suspended") eqGraph.ctx.resume().catch(() => {});
      const now = eqGraph.ctx.currentTime;
      const preGain = cfg.enabled ? Math.pow(10, (Number(cfg.preamp) || 0) / 20) : 1.0;
      eqGraph.preamp.gain.setTargetAtTime(preGain, now, 0.015);
      for (let i = 0; i < eqGraph.filters.length; i++) {
        const db = cfg.enabled ? (Number(cfg.bands?.[i]) || 0) : 0;
        eqGraph.filters[i].gain.setTargetAtTime(db, now, 0.015);
      }
    } catch {}
  }

  function fmtTime(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const s = Math.floor(sec);
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  }

  function fmtSize(bytes) {
    if (!bytes) return "";
    const mb = bytes / (1024 * 1024);
    return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  function esc(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function syncVolumeFromTransport() {
    const sl = document.getElementById("vol-slider");
    if (sl) {
      const v = Number(sl.value);
      if (Number.isFinite(v)) audio.volume = Math.max(0, Math.min(1, v));
    }
  }

  async function scanAllFolders() {
    const inv = getInvoke();
    if (!inv || scanning) return;
    scanning = true;
    renderView();
    try {
      const res = await inv("scan_local_folders", { folders });
      tracks = Array.isArray(res?.tracks) ? res.tracks : [];
      applyFilter();
    } catch (err) {
      console.error("Local scan failed:", err);
    } finally {
      scanning = false;
      renderView();
    }
  }

  function applyFilter() {
    const q = searchTerm.trim().toLowerCase();
    if (!q) {
      filteredTracks = tracks;
    } else {
      filteredTracks = tracks.filter((t) =>
        (t.title || "").toLowerCase().includes(q) ||
        (t.artist || "").toLowerCase().includes(q) ||
        (t.album || "").toLowerCase().includes(q)
      );
    }
  }

  function getActiveFilteredIndex() {
    if (!activeTrack) return -1;
    return filteredTracks.findIndex((t) => t.id === activeTrack.id || t.stream_url === activeTrack.stream_url);
  }

  function playTrackByIndex(idx) {
    if (idx < 0 || idx >= filteredTracks.length) return;
    const t = filteredTracks[idx];
    activeTrack = t;
    const inv = getInvoke();
    if (inv) inv("pause_remote_player").catch(() => {});
    syncVolumeFromTransport();
    audio.src = t.stream_url;
    audio.play().then(() => applyLocalEq()).catch(() => {});
    window.FreqAchievements?.noteTrackPlayed?.(false);
    renderView();
    updateDeck();
  }

  function togglePlayPause() {
    if (!audio.src || !activeTrack) {
      if (filteredTracks.length > 0) playTrackByIndex(0);
      return;
    }
    if (audio.paused) {
      const inv = getInvoke();
      if (inv) inv("pause_remote_player").catch(() => {});
      audio.play().then(() => applyLocalEq()).catch(() => {});
    } else {
      audio.pause();
    }
    updateDeck();
  }

  // Sync active local track metadata & play/pause state to the bottom transport bar
  function syncBottomTransport(t, isPaused) {
    if (!t) return;
    try {
      const bar = document.getElementById("transport-bar");
      if (bar) bar.classList.remove("is-empty");
      const titleEl = document.getElementById("mini-title") || document.querySelector(".now-title, .player-title, #player-title, #np-title");
      const artistEl = document.getElementById("mini-sub") || document.querySelector(".now-artist, .player-artist, #player-artist, #np-artist");
      if (titleEl) titleEl.textContent = t.title;
      if (artistEl) artistEl.textContent = `${t.artist} • Local (${t.ext})`;
      const timeEl = document.getElementById("time-display") || document.querySelector(".time-display, .player-time, #player-time");
      if (timeEl && Number.isFinite(audio.duration) && audio.duration > 0) {
        timeEl.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
      }
      const scrubFill = document.getElementById("scrub-fill");
      if (scrubFill && Number.isFinite(audio.duration) && audio.duration > 0) {
        scrubFill.style.width = `${Math.min(100, Math.max(0, (audio.currentTime / audio.duration) * 100))}%`;
      }
      const playBtn = document.getElementById("btn-play") || document.querySelector("#btn-play-pause, .play-btn, .transport-play");
      if (playBtn) {
        playBtn.disabled = false;
        playBtn.setAttribute("data-local-active", isPaused ? "paused" : "playing");
      }
      const playIcon = document.getElementById("play-icon");
      if (playIcon) {
        playIcon.innerHTML = isPaused
          ? `<polygon points="7,5 19,12 7,19"/>`
          : `<rect x="6" y="5" width="4" height="14"/><rect x="14" y="5" width="4" height="14"/>`;
      }
    } catch {}
  }

  function updateDeck() {
    const deck = document.getElementById("local-deck");
    const t = activeTrack;
    if (deck) {
      if (!t) {
        deck.classList.add("hidden");
        return;
      }
      deck.classList.remove("hidden");
      const titleEl = document.getElementById("local-deck-title");
      const metaEl = document.getElementById("local-deck-meta");
      const playBtn = document.getElementById("local-deck-play");
      const scrub = document.getElementById("local-deck-scrub");
      const timeEl = document.getElementById("local-deck-time");
      if (titleEl) titleEl.textContent = t.title;
      if (metaEl) metaEl.textContent = `${t.artist} • ${t.album} (${t.ext})`;
      if (playBtn) playBtn.textContent = audio.paused ? "▶ Play" : "❚❚ Pause";
      if (scrub && Number.isFinite(audio.duration) && audio.duration > 0) {
        scrub.max = String(Math.floor(audio.duration));
        scrub.value = String(Math.floor(audio.currentTime || 0));
      }
      if (timeEl) timeEl.textContent = `${fmtTime(audio.currentTime)} / ${fmtTime(audio.duration)}`;
    }
    if (t) syncBottomTransport(t, audio.paused);
  }

  function renderView() {
    const root = document.getElementById("local-files-view");
    if (!root) return;

    const folderChips = folders.length
      ? folders.map((f, i) => `
          <span class="local-folder-chip" title="${esc(f)}">
            <span class="local-folder-path">${esc(f)}</span>
            <button type="button" class="local-folder-rm" data-rm-folder="${i}" title="Remove folder">&times;</button>
          </span>
        `).join("")
      : `<span class="local-empty-hint">No folders added yet. Click <strong>+ Add Folder</strong> or <strong>Scan Music Folder</strong> to index local MP3, FLAC, WAV, M4A, and OGG files.</span>`;

    const rows = filteredTracks.length
      ? filteredTracks.map((t, idx) => {
          const active = Boolean(activeTrack && (activeTrack.id === t.id || activeTrack.stream_url === t.stream_url));
          return `
            <div class="local-track-row ${active ? "is-playing" : ""}" data-local-idx="${idx}">
              <span class="local-col-num">${active ? (audio.paused ? "❚❚" : "▶") : idx + 1}</span>
              <div class="local-col-title">
                <div class="local-t-name">${esc(t.title)}</div>
                <div class="local-t-artist">${esc(t.artist)}</div>
              </div>
              <span class="local-col-album">${esc(t.album)}</span>
              <span class="local-col-fmt">${esc(t.ext)}</span>
              <span class="local-col-size">${fmtSize(t.size_bytes)}</span>
            </div>
          `;
        }).join("")
      : `<div class="local-empty-state">${scanning ? "Scanning local folders..." : (folders.length ? "No supported audio files matched your filter." : "Your local library is ready.")}</div>`;

    root.innerHTML = `
      <div class="local-wrap">
        <div class="local-header">
          <div>
            <h2>Local Files</h2>
            <p class="local-sub">${tracks.length} local tracks indexed • 10-Band EQ &amp; lossless FLAC/WAV ready</p>
          </div>
          <div class="local-actions">
            <button type="button" class="local-btn primary" id="btn-local-add-folder">+ Add Folder</button>
            <button type="button" class="local-btn" id="btn-local-default-music">Scan Music Folder</button>
            <button type="button" class="local-btn" id="btn-local-rescan" ${scanning ? "disabled" : ""}>${scanning ? "Scanning..." : "Rescan"}</button>
          </div>
        </div>

        <div class="local-folders-bar">${folderChips}</div>

        <div id="local-deck" class="local-deck ${activeTrack ? "" : "hidden"}">
          <div class="local-deck-info">
            <div id="local-deck-title" class="local-deck-title"></div>
            <div id="local-deck-meta" class="local-deck-meta"></div>
          </div>
          <div class="local-deck-controls">
            <button type="button" class="local-btn" id="local-deck-prev">⏮</button>
            <button type="button" class="local-btn primary" id="local-deck-play">${audio.paused ? "▶ Play" : "❚❚ Pause"}</button>
            <button type="button" class="local-btn" id="local-deck-next">⏭</button>
          </div>
          <div class="local-deck-seek">
            <input type="range" id="local-deck-scrub" min="0" max="100" value="0" />
            <span id="local-deck-time" class="local-deck-time">0:00 / 0:00</span>
          </div>
        </div>

        <div class="local-search-row">
          <input type="search" id="local-search-input" class="local-search-input" placeholder="Filter local tracks by title, artist, or album..." value="${esc(searchTerm)}" />
        </div>

        <div class="local-track-list">${rows}</div>
      </div>
    `;

    // Wire buttons
    document.getElementById("btn-local-add-folder")?.addEventListener("click", async () => {
      const inv = getInvoke();
      if (!inv) return;
      try {
        const picked = await inv("pick_local_music_folder");
        if (picked && !folders.includes(picked)) {
          folders.push(picked);
          saveFolders();
          await scanAllFolders();
        }
      } catch (e) { console.error(e); }
    });

    document.getElementById("btn-local-default-music")?.addEventListener("click", async () => {
      const inv = getInvoke();
      if (!inv) return;
      const dir = await inv("get_default_music_dir").catch(() => null);
      if (dir && !folders.includes(dir)) {
        folders.push(dir);
        saveFolders();
      }
      if (folders.length) await scanAllFolders();
    });

    document.getElementById("btn-local-rescan")?.addEventListener("click", () => scanAllFolders());

    root.querySelectorAll("[data-rm-folder]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const i = Number(btn.dataset.rmFolder);
        folders.splice(i, 1);
        saveFolders();
        scanAllFolders();
      });
    });

    const searchInp = document.getElementById("local-search-input");
    if (searchInp) {
      searchInp.addEventListener("input", (e) => {
        searchTerm = e.target.value;
        applyFilter();
        renderView();
        const nextInp = document.getElementById("local-search-input");
        if (nextInp) {
          nextInp.focus();
          nextInp.setSelectionRange(searchTerm.length, searchTerm.length);
        }
      });
    }

    root.querySelectorAll(".local-track-row").forEach((row) => {
      row.addEventListener("click", () => playTrackByIndex(Number(row.dataset.localIdx)));
    });

    document.getElementById("local-deck-play")?.addEventListener("click", togglePlayPause);
    document.getElementById("local-deck-prev")?.addEventListener("click", () => {
      const idx = getActiveFilteredIndex();
      if (idx > 0) playTrackByIndex(idx - 1);
      else if (audio.currentTime > 3) { audio.currentTime = 0; window.FreqAchievements?.bump?.("replaysTriggered"); }
    });
    document.getElementById("local-deck-next")?.addEventListener("click", () => {
      const idx = getActiveFilteredIndex();
      if (idx >= 0 && idx + 1 < filteredTracks.length) playTrackByIndex(idx + 1);
    });
    document.getElementById("local-deck-scrub")?.addEventListener("input", (e) => {
      const v = Number(e.target.value);
      if (Number.isFinite(v)) audio.currentTime = v;
    });

    updateDeck();
  }

  function setLibraryMenuOpen(open) {
    const grp = document.getElementById("nav-library-group");
    const tog = document.getElementById("btn-library-dropdown-toggle");
    if (grp) grp.classList.toggle("is-open", !!open);
    if (tog) tog.setAttribute("aria-expanded", open ? "true" : "false");
  }

  function showLocalView() {
    const main = document.getElementById("main-view");
    const local = document.getElementById("local-files-view");
    if (main) main.classList.add("hidden");
    if (local) local.classList.remove("hidden");
    document.querySelectorAll(".nav-item, .nav-subitem").forEach((el) => el.classList.remove("active"));
    setLibraryMenuOpen(true);
    document.getElementById("btn-nav-local")?.classList.add("active");
    renderView();
    if (folders.length && tracks.length === 0 && !scanning) scanAllFolders();
  }

  function hideLocalView() {
    const main = document.getElementById("main-view");
    const local = document.getElementById("local-files-view");
    if (local) local.classList.add("hidden");
    if (main) main.classList.remove("hidden");
    document.getElementById("btn-nav-local")?.classList.remove("active");
  }

  function init() {
    folders = loadFolders();

    const navBtn = document.getElementById("btn-nav-local");
    if (navBtn) navBtn.addEventListener("click", showLocalView);

    const dropBtn = document.getElementById("btn-library-dropdown-toggle");
    if (dropBtn) {
      dropBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const grp = document.getElementById("nav-library-group");
        setLibraryMenuOpen(!grp?.classList.contains("is-open"));
      });
    }

    // Clicking any standard app.js nav tab or Explore subitem hides Local Files cleanly
    document.querySelectorAll(".nav-item[data-tab], .nav-subitem:not(#btn-nav-local)").forEach((btn) => {
      btn.addEventListener("click", hideLocalView);
    });

    // Keep volume, EQ & bottom play button in sync
    document.getElementById("vol-slider")?.addEventListener("input", syncVolumeFromTransport);
    window.addEventListener("freq-eq-changed", (e) => applyLocalEq(e.detail));

    document.getElementById("btn-play")?.addEventListener("click", (e) => {
      const localActive = Boolean(activeTrack && audio.src && document.getElementById("btn-play")?.hasAttribute("data-local-active"));
      if (localActive && (!audio.paused || !window.__freqLastState?.is_playing)) {
        e.stopImmediatePropagation();
        togglePlayPause();
      }
    }, true);

    window.addEventListener("freq:remote-playback-started", () => {
      if (!audio.paused) {
        audio.pause();
        document.getElementById("btn-play")?.removeAttribute("data-local-active");
        updateDeck();
      }
    });

    audio.addEventListener("timeupdate", updateDeck);
    audio.addEventListener("loadedmetadata", updateDeck);
    audio.addEventListener("play", updateDeck);
    audio.addEventListener("pause", updateDeck);
    audio.addEventListener("ended", () => {
      const idx = getActiveFilteredIndex();
      if (idx >= 0 && idx + 1 < filteredTracks.length) playTrackByIndex(idx + 1);
      else updateDeck();
    });
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();