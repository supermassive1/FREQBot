(function () {
  "use strict";

  // --- FREQ Performance & Startup Trace Ring Buffer (v0.5.64) ---
  const __freqPerf = (window.__freqPerf = {
    t0: performance.now(),
    events: [],
    maxEvents: 220,
    record(kind, label, ms = 0, extra = "") {
      const ev = { t: Math.round(performance.now() - this.t0), kind, label, ms: Math.round(ms * 10) / 10, extra: String(extra || "") };
      this.events.push(ev);
      if (this.events.length > this.maxEvents) this.events.shift();
    },
    report() {
      const longTasks = this.events.filter((e) => e.kind === "longtask");
      const snaps = this.events.filter((e) => e.kind === "snapshot");
      const invs = this.events.filter((e) => e.kind === "invoke").sort((a, b) => b.ms - a.ms).slice(0, 8);
      const clicks = this.events.filter((e) => e.kind === "click-paint").sort((a, b) => b.ms - a.ms).slice(0, 8);
      const lines = [
        `FREQ Perf Trace (v0.5.64) | uptime=${Math.round(performance.now() - this.t0)}ms | events=${this.events.length} | longTasks=${longTasks.length} | snapshots=${snaps.length}`,
        `DOM nodes=${document.getElementsByTagName("*").length} | activeTab=${typeof activeTab === "string" ? activeTab : "?"}`,
      ];
      if (invs.length) {
        lines.push("--- Slowest invoke() calls ---");
        for (const e of invs) lines.push(`  +${e.t}ms ${e.label}: ${e.ms}ms ${e.extra}`);
      }
      if (clicks.length) {
        lines.push("--- Slowest click-to-paint ---");
        for (const e of clicks) lines.push(`  +${e.t}ms ${e.label}: ${e.ms}ms ${e.extra}`);
      }
      if (longTasks.length) {
        lines.push("--- Long Tasks (>35ms) ---");
        for (const e of longTasks.slice(-10)) lines.push(`  +${e.t}ms ${e.label}: ${e.ms}ms ${e.extra}`);
      }
      lines.push("--- Recent Timeline (last 40) ---");
      for (const e of this.events.slice(-40)) {
        lines.push(`  +${String(e.t).padStart(6)}ms [${e.kind}] ${e.label}${e.ms ? ` (${e.ms}ms)` : ""}${e.extra ? ` | ${e.extra}` : ""}`);
      }
      return lines.join("\n");
    }
  });
  try {
    if (typeof PerformanceObserver !== "undefined") {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration >= 35) {
            __freqPerf.record("longtask", entry.name || "self", entry.duration, `tab=${typeof activeTab === "string" ? activeTab : "?"}`);
          }
        }
      });
      po.observe({ type: "longtask", buffered: true });
    }
  } catch (_e) {}
  document.addEventListener("click", (ev) => {
    const t0 = performance.now();
    const el = ev.target && ev.target.closest ? ev.target.closest("button, [data-idx], [data-disco-track-idx], [data-tab]") : null;
    const lbl = el ? (el.id || el.dataset.tab || el.className.split(" ")[0] || el.tagName) : "page";
    requestAnimationFrame(() => {
      const dt = performance.now() - t0;
      if (dt >= 16) __freqPerf.record("click-paint", lbl, dt, `tab=${typeof activeTab === "string" ? activeTab : "?"}`);
    });
  }, true);
  window.addEventListener("keydown", (ev) => {
    if (ev.ctrlKey && ev.shiftKey && ev.key.toLowerCase() === "d") {
      ev.preventDefault();
      const txt = __freqPerf.report();
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => showToast("Perf trace copied to clipboard! (Ctrl+V)", false)).catch(() => {});
      }
    }
  });
  async function copyPerfTraceToClipboard() {
    const txt = __freqPerf.report();
    try {
      await navigator.clipboard.writeText(txt);
      showToast("Perf trace copied to clipboard! Paste it here to inspect.", false);
    } catch (_e) {
      showToast("Could not access clipboard — check Settings.", true);
    }
  }
  const __rawInvoke = window.__TAURI__?.core?.invoke;
  const invoke = __rawInvoke ? async (cmd, args) => {
    const t0 = performance.now();
    try { return await __rawInvoke(cmd, args); }
    finally {
      const dt = performance.now() - t0;
      if (dt >= 8 || cmd === "get_state" || cmd === "bootstrap_profile" || cmd === "select_track" || cmd === "play_collection_tracks") {
        __freqPerf.record("invoke", cmd, dt);
      }
    }
  } : undefined;
  const listen = window.__TAURI__?.event?.listen;

  const MOODS = [
    "All", "Podcasts", "Energize", "Relax", "Workout",
    "Feel good", "Commute", "Sleep", "Romance", "Party", "Focus", "Sad"
  ];

  let state = null;
  let activeTab = "home";
  let selectedMood = "All";
  let statsInterval = "week";
  let statsHoursMode = "timeOfDay";
  let showSpotifyEmailPlain = false;
  let stageOpen = false;
  let stageDrawer = null; // "options" | "history" | "upnext" | null
  let stageImmersion = false;
  let stageImmersionCaption = true;
  let launcherOpen = false;
  let launcherResolved = false;
  let launcherStep = "platform";
  let launcherRevealTimer = null;
  let launcherStagingKeyHandler = null;
  let updateDismissed = false;
  let lastSeenTrackVid = "";
  let nowPlayingGlow = false;
  let isDraggingVolume = false;
  let releaseNotesShown = false;
  let importPreviewData = null;
  let importInFlight = false;
  let newlyCreatedPlaylistIds = new Set();
  let commentsCache = {};
  let searchTimer = null;
  let lastSearchResult = null;
  const STARTER_GENRES = [
    "Hardstyle", "Drum & Bass", "Metalcore", "Death Metal", "Deathcore",
    "Hip-Hop / Rap", "Synthwave", "Electronic", "Indie Rock", "Lo-Fi",
    "Techno", "Dubstep", "Pop", "R&B", "Rock", "Ambient"
  ];
  let lastActiveLyricIdx = -1;
  let toastTimer = null;
  let lastStageFrameMs = 0; // Hard 60 FPS cap (>= 16.6ms)
  let lastTickPerfMs = 0;
  let lyricSyncOffsetSec = 0.0;
  let lyricSyncTimer = null;
  let lastAutoLyricCheckMs = 0;
  let activeSearchContext = "";
  let fontFilterQuery = "";
  let fontCatalogInjected = false;
  const loadedFonts = new Set(["Plus Jakarta Sans", "Outfit", "Manrope", "DM Sans", "Open Sans"]);
  let helpSubTab = "shortcuts"; // "shortcuts" | "account" | "troubleshoot"
  let showAccountEmailPlain = false;
  let openMenuName = null;
  let collapsedFolderIds = new Set();
  let selectedFolderId = null;
  let cachedDiagnostics = null;
  const DEV_SUPPORT_EMAIL = "IanPeterson.Edu@gmail.com";
  let npMediaTab = "art"; // "art" | "lyrics" (Video tab removed for lean portable build)
  let npVideoMuted = false; // Video tab defaults to Video Audio (single layer)
  // Ephemeral on-demand discography memory for the currently open Artist page only (released immediately on exit)
  let artistDiscographyState = null;
  let artistDiscographyReqId = 0;
  let artistReleaseTracksReqId = 0;
  let npVideoAudioOwned = false;
  let npVideoLastNativePauseMs = 0;
  let npVideoEndedVid = "";
  let npVideoLastVid = "";
  let npVideoLastPlaying = null;
  let npVideoIframePlaying = false;
  let npVideoIframePos = null;
  let npVideoLastYtState = -1;
  let npVideoExpectedYtState = null;
  let npVideoIgnoreYtUntil = 0;
  let npVideoIgnoreSyncUntil = 0;
  let npVideoHandshakeDone = false;
  let npVideoMessageBound = false;
  let npVideoOverlayHideTimer = null;
  let npInlineLastLyricIdx = -1;

  // Nested Artist Info state (never added to sidebar!)
  let artistInfoName = "";
  let artistInfoReturn = { tab: "stats", reopenStage: false };
  const artistInfoCache = {};

  // Non-disruptive Collection Browse state (playlists, Liked Music, personalized genre mixes)
  let libraryShowAllPlaylistArtists = false;
  let libraryShowAllArtists = false;
  let collectionView = null; // { key, kind, id, title, kicker, subtitle, query, returnTab, tracks, loading, error }
  const collectionCache = {};
  const libraryPlaylistPrefetch = { inflight: new Set(), failed: new Set() };

  // Socials hub state (Instagram Story Studio + Discord FREQ Bot management)
  let socialStoryTrackKey = "current";
  let socialSelectedGuildId = "";
  let socialSelectedChannelId = "";
  let socialManualChannelName = "";
  let socialDiscordSourceKey = "current_track";
  let socialDiscordSetupOpen = false;
  let socialStoryBusy = false;
  let socialDiscordBusy = false;
  let socialCanvasRenderSeq = 0;
  let socialIgHandleTimer = null;
  let activeModalCleanup = null;

  // Local FREQ Discord Voice Bot WebSocket Streamer
  const DISCORD_WS_URL = "ws://127.0.0.1:47291";
  const discordStream = {
    enabled: false,
    status: "off", // "off" | "connecting" | "standby" | "live" | "error"
    inVoice: false,
    ws: null,
    reconnectTimer: null,
    statusTimer: null,
    volTimer: null,
    retryCount: 0,
    lastTrackSig: "",
    lastPlayState: null,
    lastSentVol: null,
    pendingVol: null,
    prevLocalVol: 0.75,
    botVol: 0.75,
    mutedPrevBotVol: 0.75,
    notifiedNeedJoin: false,
  };

  function clearDiscordStreamTimers() {
    if (discordStream.reconnectTimer) {
      clearTimeout(discordStream.reconnectTimer);
      discordStream.reconnectTimer = null;
    }
    if (discordStream.statusTimer) {
      clearTimeout(discordStream.statusTimer);
      discordStream.statusTimer = null;
    }
    if (discordStream.volTimer) {
      clearTimeout(discordStream.volTimer);
      discordStream.volTimer = null;
    }
  }

  function getDiscordStreamUiMeta() {
    const st = discordStream.enabled ? discordStream.status : "off";
    if (st === "connecting") {
      return {
        stateClass: "is-connecting",
        title: "Connecting to local FREQ Bot… Click to cancel",
        statusText: "Connecting to local FREQ Bot…",
        btnLabel: "Cancel Connection"
      };
    }
    if (st === "live") {
      return {
        stateClass: "is-live",
        title: "Streaming to Discord (local audio muted) · Click to stop",
        statusText: "Live in Discord voice · Local audio muted to prevent echo",
        btnLabel: "Stop Streaming"
      };
    }
    if (st === "standby") {
      return {
        stateClass: "is-standby",
        title: "FREQ Bot connected — run /join in Discord first · Click to stop",
        statusText: "Bot connected — run /join in a Discord voice channel",
        btnLabel: "Stop Streaming"
      };
    }
    if (st === "error") {
      return {
        stateClass: "is-error",
        title: "FREQ Bot unreachable on ws://127.0.0.1:47291 · Click to disconnect",
        statusText: "FREQ Bot unreachable on ws://127.0.0.1:47291 — check bot.py",
        btnLabel: "Disconnect"
      };
    }
    return {
      stateClass: "",
      title: "Stream to Discord (local FREQ Bot)",
      statusText: "Ready — stream your current playback directly to Discord",
      btnLabel: "Stream to Discord"
    };
  }

  function renderDiscordStreamButton() {
    const meta = getDiscordStreamUiMeta();
    const stateClasses = ["is-connecting", "is-standby", "is-live", "is-error"];

    const npBtn = $("np-stream-discord");
    if (npBtn) {
      npBtn.classList.remove(...stateClasses);
      if (meta.stateClass) npBtn.classList.add(meta.stateClass);
      npBtn.setAttribute("aria-pressed", discordStream.enabled ? "true" : "false");
      npBtn.title = meta.title;
    }

    const card = $("socials-discord-stream-card");
    if (card) {
      card.classList.remove(...stateClasses);
      if (meta.stateClass) card.classList.add(meta.stateClass);
    }
    const statusEl = $("socials-discord-stream-status");
    if (statusEl) statusEl.textContent = meta.statusText;
    const toggleBtn = $("socials-btn-discord-stream");
    if (toggleBtn) {
      toggleBtn.textContent = meta.btnLabel;
      toggleBtn.setAttribute("aria-pressed", discordStream.enabled ? "true" : "false");
      toggleBtn.classList.toggle("is-active", discordStream.enabled);
    }
  }

  function sendDiscordWs(payload) {
    const ws = discordStream.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(payload));
      return true;
    } catch {
      return false;
    }
  }

  function buildDiscordPlayPayload(track) {
    if (!track) return null;
    const disp = typeof formatTrackDisplay === "function" ? formatTrackDisplay(track) : { title: track.title, artist: track.artist };
    const title = String(disp.title || track.title || "").trim();
    const artist = String(disp.artist || track.artist || "").trim();
    const vid = String(track.video_id || "").trim();
    if (vid) {
      return { action: "play", video_id: vid, title: title || artist || vid };
    }
    const streamUrl = String(track.stream_url || "").trim();
    if (streamUrl) {
      return { action: "play", stream_url: streamUrl };
    }
    const url = String(track.url || "").trim();
    if (url && /^https?:\/\//i.test(url)) {
      return { action: "play", url };
    }
    const q = [artist, title].filter(Boolean).join(" - ").trim();
    if (q) {
      return { action: "play", query: q };
    }
    return null;
  }

  function discordTrackSignature(track) {
    if (!track) return "";
    return String(track.video_id || track.id || track.spotify_uri || `${track.artist || ""}::${track.title || ""}`).trim();
  }

  function sendDiscordVolumeNow(vol) {
    const clamped = Math.max(0, Math.min(2, Number(vol) || 0));
    const rounded = Math.round(clamped * 100) / 100;
    if (discordStream.lastSentVol === rounded) return;
    if (sendDiscordWs({ action: "volume", volume: rounded })) {
      discordStream.lastSentVol = rounded;
    }
  }

  function queueDiscordVolume(vol, immediate = false) {
    const clamped = Math.max(0, Math.min(1, Number(vol) || 0));
    discordStream.botVol = clamped;
    if (clamped > 0.005) discordStream.mutedPrevBotVol = clamped;
    if (!discordStream.enabled || !discordStream.ws || discordStream.ws.readyState !== WebSocket.OPEN) return;
    if (immediate) {
      if (discordStream.volTimer) {
        clearTimeout(discordStream.volTimer);
        discordStream.volTimer = null;
      }
      discordStream.pendingVol = null;
      sendDiscordVolumeNow(clamped);
      return;
    }
    discordStream.pendingVol = clamped;
    if (!discordStream.volTimer) {
      discordStream.volTimer = setTimeout(() => {
        discordStream.volTimer = null;
        if (discordStream.pendingVol === null) return;
        const v = discordStream.pendingVol;
        discordStream.pendingVol = null;
        sendDiscordVolumeNow(v);
      }, 80);
    }
  }

  function scheduleDiscordStatusPoll() {
    if (discordStream.statusTimer) {
      clearTimeout(discordStream.statusTimer);
      discordStream.statusTimer = null;
    }
    if (!discordStream.enabled || discordStream.inVoice) return;
    discordStream.statusTimer = setTimeout(() => {
      discordStream.statusTimer = null;
      if (!discordStream.enabled || discordStream.inVoice) return;
      if (!document.hidden) {
        sendDiscordWs({ action: "status" });
      }
      scheduleDiscordStatusPoll();
    }, 5000);
  }

  function syncDiscordStreamFromTransport(hasTrack, track, isPlayingNow) {
    if (!discordStream.enabled || !discordStream.ws || discordStream.ws.readyState !== WebSocket.OPEN) return;
    if (!discordStream.inVoice) return;

    if (!hasTrack || !track) {
      if (discordStream.lastTrackSig) {
        sendDiscordWs({ action: "stop" });
        discordStream.lastTrackSig = "";
        discordStream.lastPlayState = false;
      }
      return;
    }

    const sig = discordTrackSignature(track);
    if (sig !== discordStream.lastTrackSig) {
      if (isPlayingNow) {
        const payload = buildDiscordPlayPayload(track);
        if (payload && sendDiscordWs(payload)) {
          discordStream.lastTrackSig = sig;
          discordStream.lastPlayState = true;
        }
      } else {
        discordStream.lastTrackSig = "";
        discordStream.lastPlayState = false;
      }
      return;
    }

    if (discordStream.lastPlayState !== isPlayingNow) {
      if (isPlayingNow) {
        if (sendDiscordWs({ action: "resume" })) {
          discordStream.lastPlayState = true;
        }
      } else if (sendDiscordWs({ action: "pause" })) {
        discordStream.lastPlayState = false;
      }
    }
  }

  function handleDiscordWsMessage(rawData) {
    let msg = null;
    try {
      msg = JSON.parse(String(rawData || "{}"));
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;
    const st = String(msg.status || "").toLowerCase();

    if (st === "ok" && typeof msg.in_voice === "boolean") {
      const wasInVoice = discordStream.inVoice;
      discordStream.inVoice = msg.in_voice;
      discordStream.status = msg.in_voice ? "live" : "standby";
      renderDiscordStreamButton();
      if (msg.in_voice) {
        discordStream.notifiedNeedJoin = false;
        if (discordStream.statusTimer) {
          clearTimeout(discordStream.statusTimer);
          discordStream.statusTimer = null;
        }
        sendDiscordVolumeNow(discordStream.botVol);
        const t = currentTrack();
        const hasTrack = Boolean(t && (t.video_id || t.title));
        const playingNow = isSpotifyMode() ? spPlaying : (isNpVideoAudioActive() ? npVideoIframePlaying : !!state?.is_playing);
        if (!wasInVoice) {
          discordStream.lastTrackSig = "";
          discordStream.lastPlayState = null;
          showToast("Streaming to Discord (local audio muted).", false);
        }
        syncDiscordStreamFromTransport(hasTrack, t, playingNow);
      } else {
        if (!discordStream.notifiedNeedJoin) {
          discordStream.notifiedNeedJoin = true;
          showToast("FREQ Bot connected — run /join in Discord first.", false);
        }
        scheduleDiscordStatusPoll();
      }
      return;
    }

    if (st === "playing") {
      discordStream.inVoice = true;
      discordStream.status = "live";
      renderDiscordStreamButton();
      return;
    }

    if (st === "error") {
      const errText = String(msg.message || "FREQ Bot error").trim();
      if (/join/i.test(errText)) {
        discordStream.inVoice = false;
        discordStream.status = "standby";
        discordStream.lastTrackSig = "";
        discordStream.lastPlayState = null;
        renderDiscordStreamButton();
        scheduleDiscordStatusPoll();
      }
      showToast(errText, true);
    }
  }

  function connectDiscordStreamWs() {
    if (!discordStream.enabled) return;
    if (discordStream.ws) {
      try { discordStream.ws.close(); } catch {}
      discordStream.ws = null;
    }
    discordStream.status = "connecting";
    renderDiscordStreamButton();

    let ws;
    try {
      ws = new WebSocket(DISCORD_WS_URL);
    } catch {
      discordStream.status = "error";
      renderDiscordStreamButton();
      showToast("Could not open WebSocket to local FREQ Bot.", true);
      return;
    }
    discordStream.ws = ws;

    ws.onopen = () => {
      if (!discordStream.enabled || discordStream.ws !== ws) {
        try { ws.close(); } catch {}
        return;
      }
      discordStream.retryCount = 0;
      discordStream.lastSentVol = null;
      sendDiscordWs({ action: "status" });
    };

    ws.onmessage = (ev) => {
      if (!discordStream.enabled || discordStream.ws !== ws) return;
      handleDiscordWsMessage(ev.data);
    };

    ws.onerror = () => {
      // Handled cleanly in onclose so we never double-schedule retries.
    };

    ws.onclose = () => {
      if (discordStream.ws === ws) discordStream.ws = null;
      if (!discordStream.enabled) return;
      discordStream.inVoice = false;
      discordStream.lastTrackSig = "";
      discordStream.lastPlayState = null;
      if (discordStream.retryCount < 6) {
        discordStream.retryCount += 1;
        discordStream.status = "connecting";
        renderDiscordStreamButton();
        const delayMs = Math.min(3000, 900 + discordStream.retryCount * 350);
        discordStream.reconnectTimer = setTimeout(() => {
          discordStream.reconnectTimer = null;
          connectDiscordStreamWs();
        }, delayMs);
      } else {
        discordStream.status = "error";
        renderDiscordStreamButton();
        showToast("FREQ Bot did not respond on ws://127.0.0.1:47291. Check bot.py and try again.", true);
      }
    };
  }

  function disableDiscordStream({ silent = false } = {}) {
    if (!discordStream.enabled && !discordStream.ws) return;
    discordStream.enabled = false;
    discordStream.status = "off";
    discordStream.inVoice = false;
    discordStream.retryCount = 0;
    discordStream.lastTrackSig = "";
    discordStream.lastPlayState = null;
    discordStream.lastSentVol = null;
    discordStream.pendingVol = null;
    discordStream.notifiedNeedJoin = false;
    clearDiscordStreamTimers();

    const ws = discordStream.ws;
    discordStream.ws = null;
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ action: "stop" }));
        }
        ws.close();
      } catch {}
    }

    const restoreVol = Math.max(0.05, Math.min(1, Number(discordStream.prevLocalVol) || 0.75));
    if (state) state.volume = restoreVol;
    spSyncVolume(restoreVol);
    invoke?.("set_volume", { volume: restoreVol, persist: false }).catch(() => {});
    renderDiscordStreamButton();
    renderTransport();
    if (!silent) {
      showToast("Stopped streaming to Discord. Local audio restored.", false);
    }
  }

  async function toggleDiscordStream() {
    if (discordStream.enabled) {
      disableDiscordStream();
      return;
    }

    const curVol = Number(state?.volume ?? 0.75);
    discordStream.prevLocalVol = curVol > 0.005 ? curVol : 0.75;
    discordStream.botVol = discordStream.prevLocalVol;
    discordStream.mutedPrevBotVol = discordStream.prevLocalVol;
    discordStream.enabled = true;
    discordStream.status = "connecting";
    discordStream.inVoice = false;
    discordStream.retryCount = 0;
    discordStream.lastTrackSig = "";
    discordStream.lastPlayState = null;
    discordStream.lastSentVol = null;
    discordStream.notifiedNeedJoin = false;
    renderDiscordStreamButton();

    // Mute local WebView audio while streaming to Discord so there is no double-audio echo
    spSyncVolume(0);
    invoke?.("set_volume", { volume: 0, persist: false }).catch(() => {});
    renderTransport();

    // Silently launch local bot.py via Tauri if port 47291 is not already open
    try {
      const spawnRes = await invoke?.("ensure_local_discord_bot");
      if (spawnRes === "spawned") {
        showToast("Starting local FREQ Bot in background…", false);
      }
    } catch (err) {
      showToast(String(err || "Could not start local FREQ Bot; attempting direct WebSocket connect…"), true);
    }

    if (discordStream.enabled) {
      connectDiscordStreamWs();
    }
  }

  window.addEventListener("beforeunload", () => {
    if (discordStream.enabled || discordStream.ws) {
      clearDiscordStreamTimers();
      try {
        if (discordStream.ws && discordStream.ws.readyState === WebSocket.OPEN) {
          discordStream.ws.send(JSON.stringify({ action: "stop" }));
        }
        discordStream.ws?.close();
      } catch {}
      discordStream.ws = null;
    }
  });

  // Experience Preference (Beginner | Average | Power)
  const EXP_DISMISSED_STORAGE_KEY = "freq_dismissed_exp_tips_v1";
  const EXP_TIPS_DISABLED_STORAGE_KEY = "freq_exp_tips_disabled_v1";
  const GUIDE_LEARNED_STORAGE_KEY = "freq_learned_guide_terms_v1";
  let beginnerSettingsExpanded = false;
  let beginnerAppearanceExpanded = false;
  let settingsTab = "appearance"; // "appearance" | "typography" | "accounts" | "discovery" | "system"
  let settingsSearchQuery = "";
  const powerTipCursor = {};

  const GUIDE_TERMS_INDEX = [
    {
      id: "launcher_hub",
      term: "Launcher Hub",
      category: "Navigation",
      level: "Core",
      desc: "FREQ's starting screen where you pick between isolated YouTube Music and Spotify spaces and choose your Experience Preference.",
      behindSummary: "Behind the Launcher Hub, FREQ keeps your YouTube Music and Spotify spaces completely separate—each keeps its own library, playlists, listening history, and queue so nothing ever mixes together. You can also adjust your Experience Preference right from this screen.",
      tryLabel: "Open Launcher",
      tryAction: () => openLauncher({ immediate: true }),
      highlights: [
        {
          selector: "#launcher-grid",
          label: "Isolated Spaces",
          note: "Pick YouTube Music or Spotify to enter its dedicated workspace without cross-mixing libraries.",
        },
        {
          selector: "#launcher-experience",
          label: "Experience Preference",
          note: "Switch between Beginner, Average User, and Advanced Power User guidance anytime.",
        },
      ],
    },
    {
      id: "lyrics_stage",
      term: "Lyrics Stage & Resync",
      category: "Playback",
      level: "Core",
      desc: "Full-screen synchronized lyrics view. If lyrics ever drift slightly off beat, click Resync Lyrics inside the stage to re-anchor without restarting the track.",
      behindSummary: "Behind the Lyrics Stage, FREQ fetches time-synced lyrics and follows your playback position line by line. If an alternate upload starts a second earlier or later, Resync Lyrics nudges the timing right back onto the beat without interrupting your music.",
      tryLabel: "Open Lyrics",
      tryAction: () => {
        if (currentTrack()) openLyricsStage();
        else { activeTab = "nowplaying"; renderAll(); }
      },
      highlights: [
        {
          selector: "#stage-btn-resync, #btn-lyrics-stage",
          label: "Resync & Stage Toggle",
          note: "Re-anchor drifted lyrics mid-song, or launch the full-screen Lyrics Stage once a track is playing.",
        },
        {
          selector: "#stage-lyrics-list, .np-empty-state, #main-view",
          label: "Synced Lyrics View",
          note: "Beat-matched lyrics scroll automatically as your track plays.",
        },
        {
          selector: "#stage-btn-options, #btn-play",
          label: "Stage Options",
          note: "Customize lyric font size, glow, and ambient stage visuals right from the top bar.",
        },
      ],
    },
    {
      id: "scrobbling",
      term: "Local Scrobbling",
      category: "Stats",
      level: "Core",
      desc: "Automatic, private listening history saved strictly on your device to calculate your top songs, favorite genres, and listening hours with zero cloud tracking.",
      behindSummary: "Behind your Stats page, FREQ records each track you play locally on your computer—never uploaded to external trackers. From those local plays, it builds your listening-hour breakdown, favorite genres, and top artists across any timeframe.",
      tryLabel: "View Stats",
      tryAction: () => { activeTab = "stats"; renderAll(); },
      highlights: [
        {
          selector: "#main-view .shelf-header .chip-row",
          label: "Time Window",
          note: "Switch between 24h, 7 Days, 30 Days, or All Time to inspect recent or long-term habits.",
        },
        {
          selector: ".lh-panel",
          label: "Listening Hours",
          note: "Compare your listening hours by Time of Day or By Genre in one interactive ring chart.",
        },
        {
          selector: ".stats-grid",
          label: "Top Songs & Artists",
          note: "See your most-played tracks and artists ranked strictly from on-device scrobbles.",
        },
      ],
    },
    {
      id: "taste_seeds",
      term: "Music Buffet & Taste Seeds",
      category: "Discovery",
      level: "Core",
      desc: "Starter genres and favorite artists you pick so Home and Explore recommendations lock onto your taste right away.",
      behindSummary: "Behind Tune Buffet, FREQ uses the starter genres and favorite artists you choose to anchor your curated Music Buffet—so Home shelves and Explore stay tightly aligned to your taste instead of drifting into unrelated mainstream filler.",
      tryLabel: "Tune Buffet",
      tryAction: () => openTasteModal(),
      highlights: [
        {
          selector: "#taste-genre-chips",
          label: "Starter Genres",
          note: "Tap any styles you enjoy so FREQ shapes your Home mixes and genre tabs immediately.",
        },
        {
          selector: "#taste-custom-input",
          label: "Favorite Artists",
          note: "Type favorite bands or artists (comma-separated) to guide artist-neighborhood discovery.",
        },
        {
          selector: "#btn-save-taste",
          label: "Save & Personalize",
          note: "Applies your new taste seeds right away without touching your saved playlists.",
        },
      ],
    },
    {
      id: "playlist_artists",
      term: "Playlist Artists vs. Channels",
      category: "Library",
      level: "Core",
      desc: "Inside Library, FREQ separates actual musical artists parsed out of your playlists from general YouTube channels you subscribe to.",
      behindSummary: "Behind your Library page, FREQ scans the tracks inside your playlists to build a clean roster of real musical artists—keeping them separate from general YouTube channels so non-music subscriptions never clutter your music discovery.",
      tryLabel: "Open Library",
      tryAction: () => { activeTab = "library"; renderAll(); },
      highlights: [
        {
          selector: "#lib-shelf-playlists, #main-view .shelf",
          label: "Your Playlists",
          note: "All of your playlists and liked tracks in one place, ready to play or organize.",
        },
        {
          selector: "#lib-shelf-artists",
          label: "Playlist Artists",
          note: "Musical artists automatically extracted from the songs in your playlists.",
        },
        {
          selector: "#lib-shelf-channels",
          label: "Subscribed Channels",
          note: "General YouTube subscriptions kept neatly separate from your musical artists.",
        },
      ],
    },
    {
      id: "playlist_folders",
      term: "Playlist Folders",
      category: "Library",
      level: "Power",
      desc: "Collapsible sidebar folders for grouping playlists by mood or genre. Right-click any playlist to move it, or press Ctrl+Shift+N to create a folder.",
      behindSummary: "Behind Playlist Folders, FREQ lets you tuck long lists of playlists into tidy collapsible groups right in your sidebar. Your underlying YouTube Music or Spotify playlists stay untouched—folders simply keep your sidebar calm and scannable.",
      tryLabel: "New Folder",
      tryAction: () => {
        if (typeof openCreateFolderModal === "function") openCreateFolderModal();
      },
      highlights: [
        {
          selector: "#modal-card",
          label: "Create Folder",
          note: "Name a mood or genre folder here and choose a subtle color accent.",
        },
        {
          selector: "#sidebar-playlists",
          label: "Sidebar Playlists",
          note: "Right-click any playlist here to move it into or out of a folder anytime.",
        },
      ],
    },
    {
      id: "artist_reference",
      term: "Local Artist Reference (artists.txt)",
      category: "Discovery",
      level: "Power",
      desc: "A strictly deduplicated local text list of artists from your playlists used to cross-reference Last.fm and scene graphs for Explore suggestions and Community Playlists.",
      behindSummary: "Behind Local Artist Reference, FREQ maintains a clean, deduplicated artists.txt file on your computer built from your playlists. That file powers Last.fm and scene graph cross-referencing so Explore and Community Playlists stay faithful to your real library.",
      tryLabel: "Artist Sync",
      tryAction: () => {
        activeTab = "settings";
        settingsTab = "discovery";
        settingsSearchQuery = "";
        beginnerSettingsExpanded = true;
        renderAll();
        setTimeout(() => $("settings-artist-ref-panel")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      },
      highlights: [
        {
          selector: "#settings-artist-ref-panel",
          label: "Artist Reference Panel",
          note: "Shows how many unique artists are synced in your local artists.txt file.",
        },
        {
          selector: "#settings-resync-artist-ref",
          label: "Force Resync",
          note: "Refreshes Explore suggestions and Community Playlists from your latest artist list.",
        },
      ],
    },
    {
      id: "collab_cloud",
      term: "Collab Genre Cloud",
      category: "Discovery",
      level: "Power",
      desc: "When artists collaborate on tracks in your library, FREQ bridges both artists' related neighborhoods to widen discovery while staying coherent.",
      behindSummary: "Behind the Collab Genre Cloud on Explore, FREQ notices featured collaborators in your library and links both artists' sonic neighborhoods—widening your discovery pool while filtering out off-genre noise.",
      tryLabel: "Open Explore",
      tryAction: () => { activeTab = "explore"; renderAll(); },
      highlights: [
        {
          selector: ".explore-genre-strip",
          label: "Genre Filters",
          note: "Tap a genre slice to narrow recommendations down to one coherent vibe.",
        },
        {
          selector: ".explore-spotlight-grid",
          label: "Related Artists",
          note: "Artists discovered through your library and bridged collaboration neighborhoods.",
        },
      ],
    },
    {
      id: "zero_quota",
      term: "Zero-Quota Discovery",
      category: "Discovery",
      level: "Power",
      desc: "Lightweight lookups that pull fresh genre tracks and community playlists in the background without consuming your daily YouTube Data API quota.",
      behindSummary: "Behind Zero-Quota Discovery, FREQ combines lightweight public lookups with multi-source cross-checks so you can explore new genres and community playlists freely all day without running into YouTube API rate limits.",
      tryLabel: "Open Explore",
      tryAction: () => { activeTab = "explore"; renderAll(); },
      highlights: [
        {
          selector: ".explore-genre-strip",
          label: "Instant Genre Switching",
          note: "Flip between genres freely—refreshes run cleanly in the background with zero API quota drain.",
        },
        {
          selector: ".explore-spotlight-grid",
          label: "Curated Discovery Cards",
          note: "Click any card to jump straight into verified audio tracks and community playlists.",
        },
      ],
    },
    {
      id: "story_studio",
      term: "Instagram 9:16 Story Studio",
      category: "Socials",
      level: "Core",
      desc: "One-click 1080×1920 vertical story preview accessible right from Now Playing or Socials, complete with synced lyric captions and studio templates.",
      behindSummary: "Behind Instagram Story Studio, FREQ composes a crisp 1080×1920 vertical card with your current track's artwork, optional synced lyric highlight, and studio background—ready to preview and share in one click.",
      tryLabel: "Preview Story",
      tryAction: () => {
        if (currentTrack()) openInstagramQuickShareModal();
        else { activeTab = "socials"; renderAll(); }
      },
      highlights: [
        {
          selector: "#modal-card .ig-story-stage, #modal-card, .socials-grid .socials-card:first-child",
          label: "9:16 Story Preview",
          note: "See your track artwork, style template, and optional synced lyric line before posting.",
        },
        {
          selector: "#modal-card .socials-seg, .ig-conn-indicator",
          label: "Style & Instagram Status",
          note: "Pick a visual template or connect your Instagram account right inside FREQ.",
        },
      ],
    },
    {
      id: "freq_bot",
      term: "FREQ Discord Bot",
      category: "Socials",
      level: "Power",
      desc: "Connect your Discord account on the Socials page to pull FREQ Bot into a voice channel and play your active queue or playlists with friends.",
      behindSummary: "Behind the FREQ Discord Bot card on Socials, connecting your Discord account lets you invite FREQ Bot into your server's voice channel and send your active song or playlist straight to the room.",
      tryLabel: "Open Socials",
      tryAction: () => { activeTab = "socials"; renderAll(); },
      highlights: [
        {
          selector: ".socials-grid .socials-card:last-child",
          label: "FREQ Discord Bot",
          note: "Connect Discord, choose a server and voice channel, and summon FREQ Bot in one click.",
        },
        {
          selector: ".socials-grid .socials-card:first-child",
          label: "Instagram Quick Share",
          note: "Check your Instagram connection badge and launch the Story Studio anytime.",
        },
      ],
    },
    {
      id: "live_themes",
      term: "Live Themes & Regional Weather",
      category: "Appearance",
      level: "Power",
      desc: "Animated themes like Winter Snow and Island Life that only load when active, plus optional broad-region weather forecasts with no IP or GPS tracking.",
      behindSummary: "Behind Live Themes & Regional Weather in Settings, animated worlds like Winter Snow and Island Life only load their graphics when you turn them on—keeping memory light—and optional broad-region weather updates the sky without ever tracking your GPS or IP.",
      tryLabel: "Browse Themes",
      tryAction: () => {
        activeTab = "settings";
        settingsTab = "appearance";
        settingsSearchQuery = "";
        beginnerAppearanceExpanded = true;
        renderAll();
        setTimeout(() => $("settings-live-themes-section")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
      },
      highlights: [
        {
          selector: "#settings-live-themes-section",
          label: "Live Themes",
          note: "Try Winter Snow or Island Life—their animation scripts stay completely unloaded until activated.",
        },
        {
          selector: "#settings-weather-section",
          label: "Regional Weather",
          note: "Optionally pick a broad region so live skies match local conditions with zero location tracking.",
        },
      ],
    },
  ];

  let activeGuideSpotlightCleanup = null;

  function getLearnedGuideTerms() {
    const out = new Set();
    if (Array.isArray(state?.learned_guide_terms)) {
      for (const id of state.learned_guide_terms) {
        const clean = String(id || "").trim();
        if (clean) out.add(clean);
      }
    }
    try {
      const raw = window.localStorage?.getItem(GUIDE_LEARNED_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const id of parsed) {
            const clean = String(id || "").trim();
            if (clean) out.add(clean);
          }
        }
      }
    } catch {}
    return out;
  }

  function isBeginnerGuideCompleted(termSet) {
    const set = termSet || getLearnedGuideTerms();
    return GUIDE_TERMS_INDEX.every((t) => set.has(t.id));
  }

  function saveLearnedGuideTerms(termSet) {
    const arr = [...termSet].slice(0, 64);
    if (state) state.learned_guide_terms = arr;
    try {
      window.localStorage?.setItem(GUIDE_LEARNED_STORAGE_KEY, JSON.stringify(arr));
    } catch {}
    invoke?.("update_settings", { patch: { learned_guide_terms: arr } }).catch(() => {});
  }

  function clearGuideSpotlight() {
    if (typeof activeGuideSpotlightCleanup === "function") {
      const fn = activeGuideSpotlightCleanup;
      activeGuideSpotlightCleanup = null;
      try { fn(); } catch {}
    }
    document.querySelectorAll(".guide-spotlight-target").forEach((el) => {
      el.classList.remove("guide-spotlight-target");
      el.removeAttribute("data-guide-spot-label");
    });
    document.querySelectorAll(".guide-spotlight-bar").forEach((el) => el.remove());
  }

  function startGuideSpotlight(item) {
    clearGuideSpotlight();
    if (!item || getExperienceLevel() !== "Beginner") return;

    const specs = Array.isArray(item.highlights) ? item.highlights : [];
    const applied = [];

    const applyTargets = () => {
      for (const spec of specs) {
        if (!spec?.selector) continue;
        const selectors = spec.selector.split(",").map((s) => s.trim()).filter(Boolean);
        let found = null;
        for (const sel of selectors) {
          const candidate = document.querySelector(sel);
          if (candidate && candidate.offsetParent !== null) {
            found = candidate;
            break;
          }
        }
        if (!found) {
          for (const sel of selectors) {
            const candidate = document.querySelector(sel);
            if (candidate) {
              found = candidate;
              break;
            }
          }
        }
        if (found && !applied.includes(found)) {
          found.classList.add("guide-spotlight-target");
          if (spec.label) found.setAttribute("data-guide-spot-label", spec.label);
          applied.push(found);
        }
      }

      if (applied.length > 0) {
        try {
          applied[0].scrollIntoView({ behavior: "smooth", block: "center" });
        } catch {}
      }
    };

    const timer = setTimeout(() => {
      if (getExperienceLevel() !== "Beginner") return;
      applyTargets();

      const learnedSet = getLearnedGuideTerms();
      const alreadyLearned = learnedSet.has(item.id);

      const bar = document.createElement("div");
      bar.className = "guide-spotlight-bar";
      bar.setAttribute("role", "status");
      bar.innerHTML = `
        <div class="guide-spotlight-bar-copy">
          <span class="guide-spotlight-dot" aria-hidden="true"></span>
          <div class="guide-spotlight-bar-text">
            <strong>${esc(item.term)}</strong>
            <span>${applied.length ? `${applied.length} area${applied.length === 1 ? "" : "s"} of interest highlighted` : "Explore this screen at your own pace"}</span>
          </div>
        </div>
        <div class="guide-spotlight-bar-actions">
          ${!alreadyLearned ? `<button type="button" class="btn-primary guide-spot-btn" data-spot-act="learn">Mark as Learned</button>` : `<span class="guide-spot-learned-note">Learned</span>`}
          <button type="button" class="btn-secondary guide-spot-btn" data-spot-act="index">Back to Index</button>
          <button type="button" class="guide-spot-close" data-spot-act="done" aria-label="Clear highlights" title="Clear highlights">✕</button>
        </div>
      `;
      document.body.appendChild(bar);

      const onKey = (e) => {
        if (e.key === "Escape") clearGuideSpotlight();
      };
      document.addEventListener("keydown", onKey);

      bar.querySelector('[data-spot-act="learn"]')?.addEventListener("click", () => {
        const nextSet = getLearnedGuideTerms();
        nextSet.add(item.id);
        saveLearnedGuideTerms(nextSet);
        clearGuideSpotlight();
        mountExperienceTip();
        if (activeTab === "settings") renderMain();
        if (isBeginnerGuideCompleted(nextSet)) {
          showToast("All Beginner Guide terms learned! The checklist is now hidden—revisit anytime in Settings.", false);
        } else {
          showToast(`Marked "${item.term}" as learned.`, false);
        }
      });

      bar.querySelector('[data-spot-act="index"]')?.addEventListener("click", () => {
        clearGuideSpotlight();
        if (launcherOpen) {
          launcherOpen = false;
          document.body.classList.remove("launcher-open");
          $("launcher-screen")?.classList.add("hidden");
        }
        if (stageOpen) {
          stageOpen = false;
          document.body.classList.remove("stage-open");
          $("lyrics-stage")?.classList.add("hidden");
        }
        $("modal-taste")?.classList.add("hidden");
        openGuideGlossaryModal();
      });

      bar.querySelector('[data-spot-act="done"]')?.addEventListener("click", () => {
        clearGuideSpotlight();
      });

      activeGuideSpotlightCleanup = () => {
        clearTimeout(timer);
        document.removeEventListener("keydown", onKey);
        bar.remove();
      };
    }, 90);

    activeGuideSpotlightCleanup = () => {
      clearTimeout(timer);
    };
  }

  function openGuideFeatureExplainerModal(item) {
    if (!item || getExperienceLevel() !== "Beginner") return;
    clearGuideSpotlight();
    closeActiveModal();
    const backdrop = $("modal-backdrop");
    const card = $("modal-card");
    if (!backdrop || !card) return;

    const learnedSet = getLearnedGuideTerms();
    const isLearned = learnedSet.has(item.id);
    const highlights = Array.isArray(item.highlights) ? item.highlights : [];

    backdrop.classList.add("modal-backdrop--ig");
    card.classList.add("modal-card--guide", "modal-card--guide-explainer");
    card.style.maxWidth = "560px";

    card.innerHTML = `
      <div class="modal-header">
        <div>
          <div class="guide-modal-kicker">Beginner Walkthrough · ${esc(item.category)}</div>
          <h2 style="margin:2px 0 0 0">${esc(item.term)}</h2>
        </div>
        <button type="button" class="icon-btn" id="btn-close-explainer-modal" aria-label="Close explanation">✕</button>
      </div>
      <div class="modal-body guide-explainer-body">
        <div class="guide-explainer-section">
          <div class="guide-explainer-label">What's Behind This</div>
          <p class="guide-explainer-text">${esc(item.behindSummary || item.desc)}</p>
        </div>

        ${highlights.length ? `
          <div class="guide-explainer-section">
            <div class="guide-explainer-label">Highlighted When You Click Okay</div>
            <div class="guide-explainer-points">
              ${highlights.map((h, idx) => `
                <div class="guide-explainer-point">
                  <span class="guide-explainer-num">${idx + 1}</span>
                  <div class="guide-explainer-point-copy">
                    <strong>${esc(h.label)}</strong>
                    <span>${esc(h.note)}</span>
                  </div>
                </div>
              `).join("")}
            </div>
          </div>
        ` : ""}

        <div class="guide-modal-footer">
          <button type="button" id="btn-explainer-back" class="btn-secondary">← Back to Index</button>
          <div class="guide-explainer-footer-right">
            ${isLearned ? `<span class="guide-explainer-learned-tag">Already Learned</span>` : ""}
            <button type="button" id="btn-explainer-ok" class="btn-primary">Okay</button>
          </div>
        </div>
      </div>
    `;

    backdrop.classList.remove("hidden");

    const close = () => {
      activeModalCleanup = null;
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onEscKey);
      backdrop.classList.add("hidden");
      backdrop.classList.remove("modal-backdrop--ig");
      card.classList.remove("modal-card--guide", "modal-card--guide-explainer");
      card.style.maxWidth = "";
    };
    const onBackdropClick = (e) => {
      if (e.target === backdrop) close();
    };
    const onEscKey = (e) => {
      if (e.key === "Escape") close();
    };
    activeModalCleanup = close;
    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onEscKey);

    $("btn-close-explainer-modal")?.addEventListener("click", close);
    $("btn-explainer-back")?.addEventListener("click", () => {
      close();
      openGuideGlossaryModal();
    });
    $("btn-explainer-ok")?.addEventListener("click", () => {
      close();
      setTimeout(() => {
        if (typeof item.tryAction === "function") item.tryAction();
        startGuideSpotlight(item);
      }, 30);
    });
  }

  function openGuideGlossaryModal() {
    if (getExperienceLevel() !== "Beginner") return;
    clearGuideSpotlight();
    closeActiveModal();
    const backdrop = $("modal-backdrop");
    const card = $("modal-card");
    if (!backdrop || !card) return;

    let filterMode = "all"; // "all" | "todo" | "learned"
    let searchQuery = "";
    const learnedSet = getLearnedGuideTerms();

    backdrop.classList.add("modal-backdrop--ig");
    card.classList.add("modal-card--guide");
    card.style.maxWidth = "680px";

    const renderBody = () => {
      const total = GUIDE_TERMS_INDEX.length;
      const learnedCount = GUIDE_TERMS_INDEX.filter((t) => learnedSet.has(t.id)).length;
      const allDone = learnedCount === total && total > 0;
      const pct = total ? Math.round((learnedCount / total) * 100) : 0;
      const q = searchQuery.trim().toLowerCase();

      const filtered = GUIDE_TERMS_INDEX.filter((t) => {
        const isLearned = learnedSet.has(t.id);
        if (filterMode === "learned" && !isLearned) return false;
        if (filterMode === "todo" && isLearned) return false;
        if (q) {
          const hay = `${t.term} ${t.category} ${t.desc}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });

      const listEl = $("guide-term-list");
      const progressTextEl = $("guide-progress-text");
      const progressFillEl = $("guide-progress-fill");
      const resetBtn = $("btn-guide-reset");
      const doneBtn = $("btn-guide-done");
      const completeNoticeEl = $("guide-complete-notice");
      if (progressTextEl) {
        progressTextEl.textContent = `${learnedCount} of ${total} learned`;
      }
      if (progressFillEl) {
        progressFillEl.style.width = `${pct}%`;
      }
      if (resetBtn) {
        resetBtn.disabled = learnedCount === 0;
      }
      if (doneBtn) {
        doneBtn.textContent = allDone ? "Finish & Hide Guide" : "Done";
      }
      if (completeNoticeEl) {
        completeNoticeEl.classList.toggle("hidden", !allDone);
      }

      if (!listEl) return;
      if (!filtered.length) {
        listEl.innerHTML = `
          <div class="guide-empty-state">
            ${filterMode === "todo" && allDone
              ? "You've learned every term! Your Beginner checklist is now hidden and can be revisited anytime in Settings."
              : "No matching terms found. Try clearing your filter or search."}
          </div>
        `;
        return;
      }

      listEl.innerHTML = filtered.map((item) => {
        const checked = learnedSet.has(item.id);
        return `
          <div class="guide-term-row ${checked ? "is-learned" : ""}" data-term-row="${esc(item.id)}">
            <label class="guide-term-check-wrap" title="${checked ? "Mark as not yet learned" : "Mark as learned"}">
              <input type="checkbox" class="guide-term-check" data-term-check="${esc(item.id)}" ${checked ? "checked" : ""} />
              <span class="guide-term-box" aria-hidden="true"></span>
            </label>
            <div class="guide-term-main">
              <div class="guide-term-head">
                <span class="guide-term-name">${esc(item.term)}</span>
                <span class="guide-term-meta">${esc(item.category)} · ${checked ? "Learned" : esc(item.level)}</span>
              </div>
              <p class="guide-term-desc">${esc(item.desc)}</p>
            </div>
            ${item.tryLabel ? `
              <button type="button" class="btn-secondary guide-try-btn" data-term-try="${esc(item.id)}">
                ${esc(item.tryLabel)}
              </button>
            ` : ""}
          </div>
        `;
      }).join("");

      listEl.querySelectorAll("[data-term-check]").forEach((cb) => {
        cb.addEventListener("change", () => {
          const id = cb.dataset.termCheck;
          if (!id) return;
          const wasDone = isBeginnerGuideCompleted(learnedSet);
          if (cb.checked) learnedSet.add(id);
          else learnedSet.delete(id);
          saveLearnedGuideTerms(learnedSet);
          const nowDone = isBeginnerGuideCompleted(learnedSet);
          renderBody();
          mountExperienceTip();
          if (activeTab === "settings") renderMain();
          if (!wasDone && nowDone) {
            showToast("All Beginner Guide terms learned! The checklist is now hidden—revisit anytime in Settings.", false);
          }
        });
      });

      listEl.querySelectorAll("[data-term-try]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const id = btn.dataset.termTry;
          const item = GUIDE_TERMS_INDEX.find((x) => x.id === id);
          if (!item) return;
          openGuideFeatureExplainerModal(item);
        });
      });
    };

    card.innerHTML = `
      <div class="modal-header">
        <div>
          <div class="guide-modal-kicker">FREQ Beginner Guide</div>
          <h2 style="margin:2px 0 0 0">Index of Terms &amp; Learning Checklist</h2>
        </div>
        <button type="button" class="icon-btn" id="btn-close-guide-modal" aria-label="Close guide">✕</button>
      </div>
      <div class="modal-body guide-modal-body">
        <div class="guide-progress-wrap">
          <div class="guide-progress-row">
            <span class="guide-progress-label">Click any action for a quick walkthrough, or check off terms as you learn them</span>
            <span class="guide-progress-count" id="guide-progress-text">0 of ${GUIDE_TERMS_INDEX.length} learned</span>
          </div>
          <div class="guide-progress-track" aria-hidden="true">
            <div class="guide-progress-fill" id="guide-progress-fill" style="width:0%"></div>
          </div>
        </div>

        <div id="guide-complete-notice" class="guide-complete-notice hidden">
          Everything learned! Your Beginner Guide &amp; checklist will stay hidden from your workspace—you can revisit or reset it anytime in Settings.
        </div>

        <div class="guide-controls-row">
          <input
            type="search"
            id="guide-term-search"
            class="text-input guide-search-input"
            placeholder="Search terms (Lyrics, Scrobbling, artists.txt, Discord...)"
            autocomplete="off"
          />
          <div class="guide-filter-tabs" role="tablist" aria-label="Filter glossary terms">
            <button type="button" role="tab" aria-selected="true" class="guide-filter-tab active" data-guide-filter="all">All</button>
            <button type="button" role="tab" aria-selected="false" class="guide-filter-tab" data-guide-filter="todo">To Learn</button>
            <button type="button" role="tab" aria-selected="false" class="guide-filter-tab" data-guide-filter="learned">Learned</button>
          </div>
        </div>

        <div id="guide-term-list" class="guide-term-list"></div>

        <div class="guide-modal-footer">
          <button type="button" id="btn-guide-reset" class="btn-secondary">Reset Checklist</button>
          <button type="button" id="btn-guide-done" class="btn-primary">Done</button>
        </div>
      </div>
    `;

    backdrop.classList.remove("hidden");
    renderBody();

    const close = () => {
      activeModalCleanup = null;
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onEscKey);
      backdrop.classList.add("hidden");
      backdrop.classList.remove("modal-backdrop--ig");
      card.classList.remove("modal-card--guide");
      card.style.maxWidth = "";
    };
    const onBackdropClick = (e) => {
      if (e.target === backdrop) close();
    };
    const onEscKey = (e) => {
      if (e.key === "Escape") close();
    };
    activeModalCleanup = close;
    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onEscKey);

    $("btn-close-guide-modal")?.addEventListener("click", close);
    $("btn-guide-done")?.addEventListener("click", close);
    $("guide-term-search")?.addEventListener("input", (e) => {
      searchQuery = e.target.value || "";
      renderBody();
    });
    card.querySelectorAll("[data-guide-filter]").forEach((tab) => {
      tab.addEventListener("click", () => {
        filterMode = tab.dataset.guideFilter || "all";
        card.querySelectorAll("[data-guide-filter]").forEach((el) => {
          const active = el === tab;
          el.classList.toggle("active", active);
          el.setAttribute("aria-selected", active ? "true" : "false");
        });
        renderBody();
      });
    });
    $("btn-guide-reset")?.addEventListener("click", () => {
      learnedSet.clear();
      saveLearnedGuideTerms(learnedSet);
      renderBody();
      mountExperienceTip();
      if (activeTab === "settings") renderMain();
      showToast("Beginner Guide checklist reset.", false);
    });
  }

  const EXPERIENCE_OPTIONS = [
    {
      id: "Beginner",
      title: "Beginner",
      short: "Light & guided",
      desc: "Streamlined controls, fewer inputs, and helpful tips across FREQ.",
    },
    {
      id: "Average",
      title: "Average User",
      short: "Clean & familiar",
      desc: "Standard streaming layout with no tip banners — jump straight in.",
    },
    {
      id: "Power",
      title: "Advanced Power User",
      short: "Shortcuts & pro tips",
      desc: "Full controls plus reminders for shortcuts, discovery sync, and sharing tools.",
    },
  ];

  function getExperienceLevel() {
    const raw = String(state?.experience_level || "Average").trim().toLowerCase();
    if (raw === "beginner") return "Beginner";
    if (raw === "power" || raw === "advanced") return "Power";
    return "Average";
  }

  function getExperienceMeta(level = getExperienceLevel()) {
    return EXPERIENCE_OPTIONS.find((o) => o.id === level) || EXPERIENCE_OPTIONS[1];
  }

  function getDismissedTipIds() {
    try {
      const raw = window.localStorage?.getItem(EXP_DISMISSED_STORAGE_KEY);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      if (!Array.isArray(parsed)) return new Set();
      return new Set(parsed.slice(0, 64).map((x) => String(x)));
    } catch {
      return new Set();
    }
  }

  function areExperienceTipsDisabled() {
    try {
      return window.localStorage?.getItem(EXP_TIPS_DISABLED_STORAGE_KEY) === "1";
    } catch {
      return false;
    }
  }

  function setExperienceTipsDisabled(disabled) {
    try {
      if (disabled) {
        window.localStorage?.setItem(EXP_TIPS_DISABLED_STORAGE_KEY, "1");
      } else {
        window.localStorage?.removeItem(EXP_TIPS_DISABLED_STORAGE_KEY);
      }
    } catch {}
  }

  function dismissExperienceTip(tipId) {
    if (!tipId) return;
    const set = getDismissedTipIds();
    set.add(String(tipId));
    try {
      window.localStorage?.setItem(EXP_DISMISSED_STORAGE_KEY, JSON.stringify([...set].slice(-64)));
    } catch {}
  }

  function resetDismissedTips() {
    try {
      window.localStorage?.removeItem(EXP_DISMISSED_STORAGE_KEY);
    } catch {}
  }

  function setExperienceLevel(level, { showFeedback = true } = {}) {
    const clean = level === "Beginner" || level === "Power" ? level : "Average";
    if (state) {
      state.experience_level = clean;
      state.experience_onboarding_done = true;
    }
    if (clean !== "Beginner") {
      beginnerSettingsExpanded = false;
      beginnerAppearanceExpanded = false;
      clearGuideSpotlight();
    }
    document.body.dataset.experience = clean;
    invoke?.("update_settings", {
      patch: { experience_level: clean, experience_onboarding_done: true },
    }).catch(() => {});
    if (showFeedback) {
      const meta = getExperienceMeta(clean);
      showToast(`Experience preference set to ${meta.title} (${meta.short}).`, false);
    }
    if (launcherOpen) renderLauncherExperience();
    else renderMain();
  }

  function getExperienceTipsForTab(tab, level) {
    // Keep Settings clean and focused without extra tip banners
    if (tab === "settings") return [];

    if (level === "Beginner") {
      const map = {
        home: [{
          id: "beg-home",
          title: "Pick any song or search above to play",
          body: "Your playback bar stays anchored at the bottom while you browse.",
          actionLabel: "Search Music",
          action: () => { const inp = $("search-input"); inp?.focus(); inp?.select(); },
        }],
        explore: [{
          id: "beg-explore",
          title: "Tap a genre chip to focus discovery",
          body: "Filter artists, releases, and playlists to one vibe at a time.",
          actionLabel: "Back to Home",
          action: () => { activeTab = "home"; renderAll(); },
        }],
        library: [{
          id: "beg-library",
          title: "Artists & playlists synced from your account",
          body: "Click any artist to browse their tracks, or open a playlist to edit and play it.",
          actionLabel: state?.signed_in ? "Sync Library" : "Connect Account",
          action: () => {
            if (state?.signed_in) {
              invoke?.("bootstrap_profile");
              showToast("Syncing your library...", false);
            } else {
              openAccountModal();
            }
          },
        }],
        nowplaying: [{
          id: "beg-nowplaying",
          title: "Switch between Album Art, Video, or Lyrics",
          body: "Use the tabs above the player or open fullscreen Lyrics in the bottom-right corner.",
          actionLabel: currentTrack() ? "Open Lyrics" : "Browse Home",
          action: () => {
            if (currentTrack()) openLyricsStage();
            else { activeTab = "home"; renderAll(); }
          },
        }],
        stats: [{
          id: "beg-stats",
          title: "Listening stats stay private on your device",
          body: "Switch time windows above to compare Today, 7 Days, 30 Days, or All Time.",
          actionLabel: "View All Time",
          action: () => { statsInterval = "all"; renderMain(); },
        }],
        socials: [{
          id: "beg-socials",
          title: "Share a track or stream to Discord voice",
          body: "Create 9:16 Instagram story cards or connect FREQ Bot to listen with friends.",
          actionLabel: "Connect Instagram",
          action: () => openInstagramConnectModal(),
        }],
      };
      return map[tab] || [];
    }

    if (level === "Power") {
      const map = {
        home: [
          {
            id: "pwr-home-keys",
            title: "Keyboard shortcuts",
            body: "Ctrl+F search · Space play/pause · Shift+←/→ scrub 10s · Ctrl+S shuffle · M mute.",
            actionLabel: "All Shortcuts",
            action: () => { helpSubTab = "shortcuts"; activeTab = "help"; renderAll(); },
          },
          {
            id: "pwr-home-launcher",
            title: "Isolated YouTube Music & Spotify spaces",
            body: "Switch spaces anytime via File → Open Launcher Hub without mixing libraries.",
            actionLabel: "Open Launcher",
            action: () => openLauncher(),
          },
        ],
        explore: [
          {
            id: "pwr-explore-map",
            title: "Steer discovery with local artists.txt",
            body: "Resync your local Last.fm & scene artist graph in Settings if suggestions ever drift.",
            actionLabel: "Artist Sync",
            action: () => {
              activeTab = "settings";
              settingsTab = "discovery";
              settingsSearchQuery = "";
              renderAll();
              setTimeout(() => $("settings-artist-ref-panel")?.scrollIntoView({ behavior: "smooth", block: "center" }), 60);
            },
          },
          {
            id: "pwr-explore-refresh",
            title: "Zero-quota genre refreshes",
            body: "Pick any genre chip and click Refresh to pull a new batch without using API quota.",
            actionLabel: "Refresh Feed",
            action: () => $("btn-refresh")?.click(),
          },
        ],
        library: [
          {
            id: "pwr-library-folders",
            title: "Organize playlists into sidebar folders",
            body: "Right-click any sidebar playlist to move or rename, or press Ctrl+Shift+N for a new folder.",
            actionLabel: "New Folder",
            action: () => {
              if (typeof openCreateFolderModal === "function") openCreateFolderModal();
            },
          },
        ],
        nowplaying: [
          {
            id: "pwr-np-ig",
            title: "1080×1920 Instagram Story quick share",
            body: "Use the Instagram icon beside the track actions to export a story card with synced lyrics.",
            actionLabel: "Preview Story",
            action: () => openInstagramQuickShareModal(),
          },
        ],
        stats: [
          {
            id: "pwr-stats-themes",
            title: "Hidden retro skins & live themes",
            body: "Try classic skins or animated Live Themes in Settings to unlock listening milestones.",
            actionLabel: "Appearance",
            action: () => {
              activeTab = "settings";
              settingsTab = "appearance";
              settingsSearchQuery = "";
              renderAll();
            },
          },
        ],
        socials: [
          {
            id: "pwr-socials-discord",
            title: "Auto-sync playback with Discord voice",
            body: "Enable Sync Playback so track skips and playlists push straight to FREQ Bot.",
            actionLabel: "Focus Discord",
            action: () => {
              document.querySelector(".socials-discord-panel, .socials-panel--discord")?.scrollIntoView({ behavior: "smooth", block: "center" });
            },
          },
        ],
      };
      return map[tab] || [];
    }

    return [];
  }

  function mountExperienceTip() {
    const main = $("main-view");
    if (!main || !state) return;
    main.querySelectorAll(".exp-tip-bar").forEach((el) => el.remove());

    const level = getExperienceLevel();
    if (level === "Average") return;
    if (areExperienceTipsDisabled()) return;
    if (level === "Beginner" && isBeginnerGuideCompleted()) return;

    const allTips = getExperienceTipsForTab(activeTab, level);
    if (!allTips.length) return;

    const dismissed = getDismissedTipIds();
    const visibleTips = allTips.filter((t) => !dismissed.has(t.id));
    if (!visibleTips.length) return;

    const curIdx = (powerTipCursor[activeTab] || 0) % visibleTips.length;
    const tip = visibleTips[curIdx];
    const isPower = level === "Power";
    const learnedCount = !isPower ? GUIDE_TERMS_INDEX.filter((t) => getLearnedGuideTerms().has(t.id)).length : 0;
    const totalTerms = GUIDE_TERMS_INDEX.length;

    const bar = document.createElement("div");
    bar.className = `exp-tip-bar ${isPower ? "exp-tip-bar--power" : "exp-tip-bar--beginner"}`;
    bar.setAttribute("role", "note");
    bar.innerHTML = `
      <div class="exp-tip-copy">
        <div class="exp-tip-inline">
          ${isPower ? `
            <span class="exp-tip-label">Tip</span>
          ` : `
            <button type="button" class="exp-tip-guide-trigger" data-exp-action="guide" title="Open Beginner Guide &amp; Index of Terms">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/></svg>
              <span>Guide (${learnedCount}/${totalTerms})</span>
            </button>
          `}
          <span class="exp-tip-sep" aria-hidden="true">·</span>
          <strong class="exp-tip-title">${esc(tip.title)}:</strong>
          <span class="exp-tip-body">${esc(tip.body)}</span>
        </div>
      </div>
      <div class="exp-tip-actions">
        ${tip.actionLabel ? `<button type="button" class="btn-secondary exp-tip-action-btn" data-exp-action="primary">${esc(tip.actionLabel)}</button>` : ""}
        ${isPower && visibleTips.length > 1 ? `<button type="button" class="btn-secondary exp-tip-next-btn" data-exp-action="next" title="Show next tip">Next</button>` : ""}
        <button type="button" class="exp-tip-disable-btn" data-exp-action="disable-all" title="Disable contextual tips (re-enable anytime in Settings → Discovery &amp; Experience)">Turn off tips</button>
        <button type="button" class="exp-tip-dismiss" data-exp-action="dismiss" aria-label="Dismiss tip" title="Dismiss this tip">✕</button>
      </div>
    `;

    const shelfHeader = main.querySelector(":scope > .shelf-header");
    if (shelfHeader && shelfHeader.parentNode === main) {
      shelfHeader.insertAdjacentElement("afterend", bar);
    } else {
      main.insertAdjacentElement("afterbegin", bar);
    }

    if (!isPower) {
      bar.querySelector('[data-exp-action="guide"]')?.addEventListener("click", () => {
        openGuideGlossaryModal();
      });
    }
    bar.querySelector('[data-exp-action="primary"]')?.addEventListener("click", () => {
      if (typeof tip.action === "function") tip.action();
    });
    bar.querySelector('[data-exp-action="next"]')?.addEventListener("click", () => {
      powerTipCursor[activeTab] = (curIdx + 1) % visibleTips.length;
      mountExperienceTip();
    });
    bar.querySelector('[data-exp-action="disable-all"]')?.addEventListener("click", () => {
      setExperienceTipsDisabled(true);
      bar.remove();
      showToast("Contextual tips turned off. Re-enable anytime in Settings → Discovery & Experience.", false);
    });
    bar.querySelector('[data-exp-action="dismiss"]')?.addEventListener("click", () => {
      dismissExperienceTip(tip.id);
      bar.remove();
    });
  }

  function renderLauncherExperience() {
    const wrap = $("launcher-experience");
    if (!wrap || !state) return;
    if (launcherStep === "import") {
      wrap.classList.add("hidden");
      return;
    }
    wrap.classList.remove("hidden");
    const activeLevel = getExperienceLevel();
    const isFirstTime = state.experience_onboarding_done === false;

    wrap.innerHTML = `
      <div class="launcher-exp-head">
        <span class="launcher-exp-title">Experience Preference</span>
        <span class="launcher-exp-note">${isFirstTime ? "Pick how FREQ guides you · Change anytime" : "Tailors tips & layout · Change anytime in Settings"}</span>
      </div>
      <div class="launcher-exp-grid" role="radiogroup" aria-label="Choose your FREQ experience level">
        ${EXPERIENCE_OPTIONS.map((opt) => {
          const active = activeLevel === opt.id;
          return `
            <button
              type="button"
              role="radio"
              aria-checked="${active ? "true" : "false"}"
              class="launcher-exp-card ${active ? "active" : ""}"
              data-launcher-exp="${opt.id}"
            >
              <span class="launcher-exp-name">${esc(opt.title)}</span>
              <span class="launcher-exp-short">${esc(opt.short)}</span>
              <span class="launcher-exp-desc">${esc(opt.desc)}</span>
            </button>
          `;
        }).join("")}
      </div>
    `;

    wrap.querySelectorAll("[data-launcher-exp]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.dataset.launcherExp;
        if (!chosen) return;
        setExperienceLevel(chosen, { showFeedback: true });
      });
    });
  }

  function closeActiveModal() {
    if (typeof activeModalCleanup === "function") {
      const fn = activeModalCleanup;
      activeModalCleanup = null;
      try { fn(); } catch {}
      return;
    }
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    if (card) {
      card.classList.remove("modal-card--connect", "modal-card--ig", "modal-card--ig-auth", "modal-card--guide", "modal-card--guide-explainer");
      card.style.maxWidth = "";
    }
    if (backdrop) {
      backdrop.classList.remove("modal-backdrop--ig");
      backdrop.classList.add("hidden");
    }
  }

  function trimCacheObject(obj, maxEntries = 36) {
    if (!obj || typeof obj !== "object") return;
    const keys = Object.keys(obj);
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      delete obj[keys[i]];
    }
  }

  // Isolated Spotify Mode ("application within an application" — ZERO YouTube Music calls or data)
  let spQueue = [];
  let spIdx = 0;
  let spPlaying = false;
  let spPos = 0;
  let spDur = 0;
  let spQueueLabel = "";
  let spActivePlaylistId = null;
  let spShuffle = false;
  let spRepeatOne = false;
  let spAudio = null;
  let spSimTimer = null;
  let spScrobbledKey = "";
  let lastActivePlatform = "";

  function isSpotifyMode() {
    return state?.active_platform === "Spotify";
  }

  function spCurrentTrack() {
    if (!spQueue.length) return null;
    return spQueue[((spIdx % spQueue.length) + spQueue.length) % spQueue.length];
  }

  function spClearTimers() {
    if (spSimTimer) {
      clearInterval(spSimTimer);
      spSimTimer = null;
    }
  }

  function spStopPlayback() {
    spClearTimers();
    if (spAudio) {
      try {
        spAudio.pause();
        spAudio.src = "";
      } catch {}
    }
    spPlaying = false;
    spPos = 0;
    spDur = 0;
  }

  function spEnsureAudio() {
    if (spAudio) return spAudio;
    spAudio = new Audio();
    spAudio.preload = "auto";
    spAudio.addEventListener("loadedmetadata", () => {
      if (Number.isFinite(spAudio.duration) && spAudio.duration > 0) {
        spDur = spAudio.duration;
      }
      renderTransport();
    });
    spAudio.addEventListener("timeupdate", () => {
      if (!isSpotifyMode()) return;
      spPos = spAudio.currentTime || 0;
      if (Number.isFinite(spAudio.duration) && spAudio.duration > 0) {
        spDur = spAudio.duration;
      }
      renderTransport();
    });
    spAudio.addEventListener("ended", () => {
      if (!isSpotifyMode()) return;
      if (spRepeatOne) {
        spAudio.currentTime = 0;
        spAudio.play().catch(() => {});
      } else {
        spNext();
      }
    });
    spAudio.addEventListener("error", () => {
      if (!isSpotifyMode()) return;
      spStartSimulatedClock();
    });
    return spAudio;
  }

  function spStartSimulatedClock() {
    spClearTimers();
    const t = spCurrentTrack();
    if (!t) return;
    spDur = Math.max(30, Number(t.duration_sec) || 180);
    spPlaying = true;
    spSimTimer = setInterval(() => {
      if (!isSpotifyMode() || !spPlaying) return;
      spPos += 1;
      if (spPos >= spDur) {
        spPos = 0;
        if (!spRepeatOne) {
          spNext();
          return;
        }
      }
      renderTransport();
    }, 1000);
    renderTransport();
  }

  function buildSpotifyTrackPayload(track, fallbackId = "") {
    return {
      id: String(track.id || fallbackId || ""),
      spotify_uri: String(track.spotify_uri || ""),
      title: String(track.title || ""),
      artist: String(track.artist || ""),
      album: String(track.album || ""),
      genre: String(track.genre || ""),
      thumbnail_url: String(track.thumbnail_url || ""),
      duration_sec: Number(track.duration_sec) || 180,
      preview_url: String(track.preview_url || "")
    };
  }

  function spRecordPlayIfNeeded(track) {
    if (!track || !invoke) return;
    const key = `${track.id || track.title}::${track.artist}`;
    if (spScrobbledKey === key) return;
    spScrobbledKey = key;
    invoke("record_spotify_play", {
      track: buildSpotifyTrackPayload(track)
    }).catch(() => {});
  }

  function spLoadCurrentTrack(autoPlay = true) {
    spClearTimers();
    const t = spCurrentTrack();
    if (!t) {
      spStopPlayback();
      renderTransport();
      return;
    }
    spPos = 0;
    spDur = Math.max(1, Number(t.duration_sec) || 30);
    spRecordPlayIfNeeded(t);

    const previewUrl = String(t.preview_url || "").trim();
    if (previewUrl) {
      const a = spEnsureAudio();
      a.volume = Math.max(0, Math.min(1, Number(state?.volume ?? 0.75)));
      a.src = previewUrl;
      if (autoPlay) {
        spPlaying = true;
        a.play().catch(() => {
          spStartSimulatedClock();
        });
      } else {
        spPlaying = false;
      }
    } else {
      if (spAudio) {
        try { spAudio.pause(); spAudio.src = ""; } catch {}
      }
      if (autoPlay) {
        spStartSimulatedClock();
      } else {
        spPlaying = false;
      }
    }
    renderAll();
  }

  function spPlayQueue(tracks, startIdx = 0, label = "Spotify Playlist", playlistId = null, shuffle = false) {
    const clean = (Array.isArray(tracks) ? tracks : []).filter((t) => t && t.title);
    if (!clean.length) return;
    spQueue = clean.map((t) => ({ ...t }));
    spShuffle = !!shuffle;
    spIdx = Math.max(0, Math.min(clean.length - 1, Number(startIdx) || 0));
    spQueueLabel = label || "Spotify Playlist";
    spActivePlaylistId = playlistId || null;
    spScrobbledKey = "";
    spLoadCurrentTrack(true);
  }

  function spTogglePlay() {
    const t = spCurrentTrack();
    if (!t) return;
    const previewUrl = String(t.preview_url || "").trim();
    if (previewUrl && spAudio && spAudio.src) {
      if (spPlaying) {
        spAudio.pause();
        spPlaying = false;
      } else {
        spAudio.play().catch(() => spStartSimulatedClock());
        spPlaying = true;
      }
    } else {
      spPlaying = !spPlaying;
      if (spPlaying && !spSimTimer) spStartSimulatedClock();
      if (!spPlaying) spClearTimers();
    }
    renderTransport();
    if (activeTab === "nowplaying") renderNowPlaying();
  }

  function spNext() {
    if (!spQueue.length) return;
    if (spShuffle && spQueue.length > 1) {
      let nextIdx = Math.floor(Math.random() * spQueue.length);
      if (nextIdx === spIdx) nextIdx = (spIdx + 1) % spQueue.length;
      spIdx = nextIdx;
    } else {
      spIdx = (spIdx + 1) % spQueue.length;
    }
    spScrobbledKey = "";
    spLoadCurrentTrack(true);
  }

  function spPrev() {
    if (!spQueue.length) return;
    if (spPos > 4) {
      spSeek(0);
      return;
    }
    spIdx = (spIdx - 1 + spQueue.length) % spQueue.length;
    spScrobbledKey = "";
    spLoadCurrentTrack(true);
  }

  function spSeek(sec) {
    const t = spCurrentTrack();
    if (!t) return;
    const target = Math.max(0, Math.min(spDur || t.duration_sec || 30, Number(sec) || 0));
    spPos = target;
    if (spAudio && spAudio.src && Number.isFinite(spAudio.duration) && spAudio.duration > 0) {
      try { spAudio.currentTime = Math.min(spAudio.duration, target); } catch {}
    }
    renderTransport();
  }

  function spSyncVolume(vol) {
    if (spAudio) {
      spAudio.volume = Math.max(0, Math.min(1, Number(vol ?? 0.75)));
    }
  }

  function spAllLibraryTracks() {
    const out = [];
    const seen = new Set();
    const push = (t) => {
      if (!t || !t.title) return;
      const key = `${String(t.id || "")}::${String(t.title).toLowerCase()}::${String(t.artist || "").toLowerCase()}`;
      if (seen.has(key)) return;
      seen.add(key);
      out.push(t);
    };
    for (const t of (state?.spotify_liked_tracks || [])) push(t);
    for (const pl of (state?.spotify_playlists || [])) {
      for (const t of (pl.tracks || [])) push(t);
    }
    return out;
  }

  function spToggleLike(track) {
    if (!track || !invoke) return;
    invoke("toggle_spotify_like", {
      track: buildSpotifyTrackPayload(track, track.video_id)
    }).catch((e) => showToast(String(e), true));
  }

  function openSpotifyLikedView(returnTab = "library") {
    const tracks = Array.isArray(state?.spotify_liked_tracks) ? [...state.spotify_liked_tracks] : [];
    collectionView = {
      key: "sp_liked",
      kind: "sp_liked",
      id: "sp_liked",
      title: "Liked Songs",
      kicker: "SPOTIFY LIBRARY",
      subtitle: "Tracks you've liked inside your FREQ Spotify space",
      query: "",
      returnTab,
      tracks,
      loading: false,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;
  }

  function openSpotifyPlaylistView(playlistId, returnTab = "library") {
    const pl = (state?.spotify_playlists || []).find((p) => p.id === playlistId);
    if (!pl) return;
    collectionView = {
      key: `sp_pl:${pl.id}`,
      kind: "sp_playlist",
      id: pl.id,
      title: pl.title,
      kicker: "IMPORTED SPOTIFY PLAYLIST",
      subtitle: pl.source_url ? "Imported from Spotify playlist URL" : "Imported from Spotify CSV export",
      cover_url: pl.cover_url || "",
      query: "",
      returnTab,
      tracks: Array.isArray(pl.tracks) ? [...pl.tracks] : [],
      loading: false,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;
  }

  function openSpotifyGenreView(genreLabel, returnTab = "home") {
    const cleanLabel = String(genreLabel || "Genre").trim();
    const low = cleanLabel.toLowerCase();
    const matched = spAllLibraryTracks().filter((t) => String(t.genre || "").toLowerCase().includes(low));
    collectionView = {
      key: `sp_genre:${low}`,
      kind: "sp_genre",
      id: "",
      title: cleanLabel,
      kicker: "SPOTIFY GENRE",
      subtitle: "Tracks from your imported Spotify playlists matching this genre",
      query: "",
      returnTab,
      tracks: matched,
      loading: false,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;
  }

  function openSpotifyPlaylistImportModal(initialMode = "url") {
    let mode = initialMode === "csv" ? "csv" : "url";
    const card = $("modal-card");
    const renderModal = () => {
      card.style.maxWidth = "540px";
      card.innerHTML = `
        <div class="sp-modal-head" style="margin-bottom:14px">
          <div class="sp-modal-logo" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
              <path d="M5 9.5c4.5-1.5 10.5-1.2 14.5 1"/>
              <path d="M6.5 13.5c3.5-1.1 8.2-.9 11.5.8"/>
              <path d="M8 17.2c2.6-.7 6.1-.6 8.5.6"/>
            </svg>
          </div>
          <div style="flex:1;min-width:0">
            <h2 style="font-size:18px;margin:0">Import a Spotify Playlist</h2>
            <p style="font-size:12.5px;color:var(--text-muted);margin:4px 0 0;line-height:1.5">
              Bring a playlist from a previous Spotify account directly into your FREQ Spotify library.
            </p>
          </div>
        </div>

        <div class="chip-row" style="margin:0 0 14px">
          <button type="button" class="mood-chip ${mode === "url" ? "active" : ""}" data-sp-imp-tab="url">Spotify Playlist URL</button>
          <button type="button" class="mood-chip ${mode === "csv" ? "active" : ""}" data-sp-imp-tab="csv">Spotify CSV Export</button>
        </div>

        ${mode === "url" ? `
          <div class="modal-section">
            <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 12px;line-height:1.6">
              Paste a public playlist link from your previous Spotify account (e.g. <code>https://open.spotify.com/playlist/...</code>).
            </p>
            <div class="imp-field" style="margin-bottom:12px">
              <label for="sp-imp-url">Spotify Playlist Link</label>
              <input id="sp-imp-url" class="imp-input" type="text" placeholder="https://open.spotify.com/playlist/..." autocomplete="off" />
            </div>
            <div id="sp-imp-err" style="display:none;color:#f87171;font-size:12px;margin-bottom:10px"></div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" id="sp-imp-run-url" class="btn-spotify">Import Spotify Playlist</button>
            </div>
          </div>
        ` : `
          <div class="modal-section">
            <p style="font-size:12.5px;color:var(--text-muted);margin:0 0 12px;line-height:1.6">
              Upload a Spotify playlist CSV export (such as Exportify) or paste track lines below. Stored locally in your Spotify library.
            </p>
            <div class="imp-field" style="margin-bottom:10px">
              <label for="sp-imp-title">Playlist Name</label>
              <input id="sp-imp-title" class="imp-input" type="text" placeholder="e.g. Old Spotify Favorites" maxlength="100" />
            </div>
            <div class="imp-field" style="margin-bottom:10px">
              <label for="sp-imp-file">Choose CSV File</label>
              <input id="sp-imp-file" type="file" accept=".csv,.txt" style="font-size:12px;color:var(--text-muted)" />
            </div>
            <div class="imp-field" style="margin-bottom:12px">
              <label for="sp-imp-csv-text">Or Paste CSV / Track List</label>
              <textarea id="sp-imp-csv-text" class="imp-input" rows="5" placeholder="Track Name,Artist Name(s),Album Name&#10;Midnight City,M83,Hurry Up We're Dreaming" style="height:auto;padding:10px;resize:vertical;font-family:inherit"></textarea>
            </div>
            <div id="sp-imp-err" style="display:none;color:#f87171;font-size:12px;margin-bottom:10px"></div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <button type="button" id="sp-imp-run-csv" class="btn-spotify">Import CSV Playlist</button>
            </div>
          </div>
        `}

        <div style="display:flex;justify-content:flex-end;margin-top:14px">
          <button type="button" id="sp-imp-close" class="btn-secondary">Close</button>
        </div>
      `;

      $("modal-backdrop").classList.remove("hidden");
      card.querySelectorAll("[data-sp-imp-tab]").forEach((b) => {
        b.onclick = () => { mode = b.dataset.spImpTab; renderModal(); };
      });
      $("sp-imp-close").onclick = () => {
        card.style.maxWidth = "";
        $("modal-backdrop").classList.add("hidden");
      };

      const setErr = (msg) => {
        const el = $("sp-imp-err");
        if (!el) return;
        el.textContent = msg;
        el.style.display = msg ? "block" : "none";
      };

      $("sp-imp-file")?.addEventListener("change", (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const titleEl = $("sp-imp-title");
        if (titleEl && !titleEl.value.trim()) {
          titleEl.value = file.name.replace(/\.(csv|txt)$/i, "").replace(/[_-]+/g, " ").trim();
        }
        const reader = new FileReader();
        reader.onload = () => {
          const ta = $("sp-imp-csv-text");
          if (ta) ta.value = String(reader.result || "");
        };
        reader.readAsText(file);
      });

      $("sp-imp-run-url")?.addEventListener("click", async () => {
        const url = ($("sp-imp-url")?.value || "").trim();
        if (!url) { setErr("Paste a public Spotify playlist URL first."); return; }
        const btn = $("sp-imp-run-url");
        btn.disabled = true;
        btn.textContent = "Importing from Spotify...";
        setErr("");
        try {
          const pl = await invoke("import_spotify_playlist_from_url", { url });
          card.style.maxWidth = "";
          $("modal-backdrop").classList.add("hidden");
          if (pl?.id) {
            setTimeout(() => openSpotifyPlaylistView(pl.id, "home"), 120);
          }
        } catch (err) {
          setErr(String(err));
          btn.disabled = false;
          btn.textContent = "Import Spotify Playlist";
        }
      });

      $("sp-imp-run-csv")?.addEventListener("click", async () => {
        const title = ($("sp-imp-title")?.value || "").trim() || "Imported Spotify Playlist";
        const rawText = ($("sp-imp-csv-text")?.value || "").trim();
        if (!rawText) { setErr("Upload a CSV file or paste your Spotify tracks first."); return; }
        const btn = $("sp-imp-run-csv");
        btn.disabled = true;
        btn.textContent = "Importing CSV...";
        setErr("");
        try {
          const pl = await invoke("import_spotify_playlist_from_csv", { title, rawText });
          card.style.maxWidth = "";
          $("modal-backdrop").classList.add("hidden");
          if (pl?.id) {
            setTimeout(() => openSpotifyPlaylistView(pl.id, "home"), 120);
          }
        } catch (err) {
          setErr(String(err));
          btn.disabled = false;
          btn.textContent = "Import CSV Playlist";
        }
      });
    };
    renderModal();
  }

  // Achievement System state & catalog
  const ACH_STORAGE_KEY = "freq_unlocked_achievements_v1";
  let achievementsBootstrapped = false;
  let achievementToastQueue = [];
  let achievementToastActive = false;
  let achievementToastTimer = null;
  let localUnlockedAchievements = {};
  try {
    const savedAch = localStorage.getItem(ACH_STORAGE_KEY);
    if (savedAch) localUnlockedAchievements = JSON.parse(savedAch) || {};
  } catch {
    localUnlockedAchievements = {};
  }

  const RETRO_THEMES_STORAGE_KEY = "freq_retro_themes_visited_v1";
  const RETRO_THEME_IDS = ["Kazaa", "LimeWire", "Napster"];
  let visitedRetroThemes = [];
  try {
    const parsedRetro = JSON.parse(localStorage.getItem(RETRO_THEMES_STORAGE_KEY) || "[]");
    if (Array.isArray(parsedRetro)) {
      visitedRetroThemes = parsedRetro.filter((id) => RETRO_THEME_IDS.includes(id));
    }
  } catch {
    visitedRetroThemes = [];
  }

  function recordRetroThemeVisit(themeId, triggerEval = true) {
    if (!RETRO_THEME_IDS.includes(themeId)) return;
    if (!visitedRetroThemes.includes(themeId)) {
      visitedRetroThemes.push(themeId);
      try {
        localStorage.setItem(RETRO_THEMES_STORAGE_KEY, JSON.stringify(visitedRetroThemes));
      } catch {
        // Ignore storage errors
      }
      if (triggerEval && state) {
        evaluateAchievements(false);
      }
    }
  }

  const ACHIEVEMENTS_CATALOG = window.FreqAchCatalog?.ACHIEVEMENTS || [];

  function computeAchievementMetrics() {
    if (window.FreqAchievements?.computeMetrics) {
      return window.FreqAchievements.computeMetrics(
        state,
        visitedRetroThemes,
        getMergedUnlockedAchievements(),
        cleanArtist,
        isGarbageGenre
      );
    }
    return { totalPlays: 0, uniqueArtists: 0, uniqueGenres: 0, likedCount: 0, playlistCount: 0, nightPlays: 0, lyricsOpens: 0, cabinVisits: 0, abyssalTreasures: 0, retroThemesVisited: 0 };
  }

  function getMergedUnlockedAchievements() {
    return {
      ...localUnlockedAchievements,
      ...(state?.unlocked_achievements || {})
    };
  }

  function drainAchievementToastQueue() {
    if (achievementToastActive || !achievementToastQueue.length) return;
    const ach = achievementToastQueue.shift();
    const el = $("achievement-toast");
    if (!el || !ach) return;
    achievementToastActive = true;
    el.innerHTML = `
      <div class="ach-toast-badge" aria-hidden="true">${esc(ach.icon)}</div>
      <div class="ach-toast-body">
        <div class="ach-toast-kicker">ACHIEVEMENT UNLOCKED</div>
        <div class="ach-toast-title">${esc(ach.title)}</div>
        <div class="ach-toast-desc">${esc(ach.desc)}</div>
      </div>
    `;
    el.classList.remove("hidden");
    el.onclick = () => {
      el.classList.add("hidden");
      clearTimeout(achievementToastTimer);
      achievementToastActive = false;
      if (stageOpen) closeLyricsStage();
      activeTab = "stats";
      renderAll();
      setTimeout(() => $("stats-achievements-shelf")?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
      drainAchievementToastQueue();
    };
    clearTimeout(achievementToastTimer);
    achievementToastTimer = setTimeout(() => {
      el.classList.add("hidden");
      achievementToastActive = false;
      setTimeout(drainAchievementToastQueue, 260);
    }, 4600);
  }

  let lastAchEvalSig = "";
  function evaluateAchievements(silent = false) {
    if (!state) return;
    const achRev = window.FreqAchievements?.getRevision?.() || 0;
    const cloudFlag = window.FreqCloud?.isSignedIn?.() ? 1 : 0;
    const lfmFlag = (state.socials?.lastfm_connected || state.socials?.lastfm_username) ? 1 : 0;
    const achSig = `${silent ? 1 : 0}|${state.scrobbles?.length || 0}|${state.liked_tracks?.length || 0}|${state.playlists?.length || 0}|${state.subscribed_artists?.length || 0}|${state.spotify_playlists?.length || 0}|${state.spotify_liked_tracks?.length || 0}|${state.theme_mode || ""}|${state.lyrics_stage_opens || 0}|${state.cabin_visits_triggered || 0}|${state.abyssal_treasures_found || 0}|${Object.keys(state.unlocked_achievements || {}).length}|${Object.keys(localUnlockedAchievements || {}).length}|${achRev}|${cloudFlag}|${lfmFlag}|${state.current_idx || 0}|${state.is_playing ? 1 : 0}`;
    if (achSig === lastAchEvalSig) return;
    lastAchEvalSig = achSig;
    const metrics = computeAchievementMetrics();
    const merged = getMergedUnlockedAchievements();
    const nowSec = Math.floor(Date.now() / 1000);
    let changed = false;

    for (const ach of ACHIEVEMENTS_CATALOG) {
      if (merged[ach.id]) continue;
      const val = ach.measure(metrics);
      if (val >= ach.target) {
        merged[ach.id] = nowSec;
        localUnlockedAchievements[ach.id] = nowSec;
        if (!state.unlocked_achievements) state.unlocked_achievements = {};
        state.unlocked_achievements[ach.id] = nowSec;
        changed = true;
        if (invoke) {
          invoke("record_achievement_unlock", { id: ach.id, unlockedAt: nowSec }).catch(() => {});
        }
        if (!silent) {
          window.FreqAchievements?.recordUnlockBurst?.();
          achievementToastQueue.push(ach);
        }
      }
    }

    if (changed) {
      try {
        localStorage.setItem(ACH_STORAGE_KEY, JSON.stringify(localUnlockedAchievements));
      } catch {
        // Ignore storage quota errors
      }
      window.FreqAchievements?.renderNameplateFlair?.(merged, state);
    }
    if (!silent && achievementToastQueue.length) {
      drainAchievementToastQueue();
    }
  }

  // Alphabetized A-Z standard (lightweight static) theme catalog
  const STANDARD_THEMES = [
    { id: "AppleMusic", label: "Apple Music", mood: "Frosted Top Bar", swatches: ["#ffffff", "#f5f5f7", "#fa243c"] },
    { id: "Crimson", label: "Crimson", mood: "Obsidian & Ruby", swatches: ["#120a0d", "#1e1116", "#e11d48"] },
    { id: "Forest", label: "Forest", mood: "Deep Pine & Sage", swatches: ["#08120e", "#10211a", "#34d399"] },
    { id: "Ambient", label: "FREQ Dark", mood: "Midnight Sonar", swatches: ["#070b14", "#101829", "#38bdf8"] },
    { id: "Oled", label: "FREQ OLED", mood: "True-Black Hi-Fi", swatches: ["#000000", "#080b0a", "#10b981"] },
    { id: "FreqStudio", label: "FREQ Studio", mood: "Analog Console", swatches: ["#110f0d", "#1c1814", "#f59e0b"] },
    { id: "Kazaa", label: "Kazaa", mood: "2001 Indigo & Flame", swatches: ["#141026", "#221a42", "#f97316"] },
    { id: "LimeWire", label: "LimeWire", mood: "Citrus P2P Lime", swatches: ["#0b1610", "#13261b", "#84cc16"] },
    { id: "Napster", label: "Napster", mood: "1999 Steel Blue", swatches: ["#0a1526", "#132645", "#3b82f6"] },
    { id: "Nordic", label: "Nordic", mood: "Slate & Glacier Teal", swatches: ["#0f172a", "#1e293b", "#2dd4bf"] },
    { id: "Sakura", label: "Sakura", mood: "Soft Blush Light", swatches: ["#fdf2f8", "#ffffff", "#db2777"] },
    { id: "Spotify", label: "Spotify", mood: "Dark Emerald", swatches: ["#000000", "#181818", "#1db954"] },
    { id: "Light", label: "Studio Light", mood: "Editorial Paper", swatches: ["#f3efe6", "#fbf9f4", "#c2410c"] },
    { id: "Sunset", label: "Sunset", mood: "Espresso & Coral", swatches: ["#180e0c", "#271714", "#fb7185"] },
    { id: "Synthwave", label: "Synthwave", mood: "Midnight Violet & Neon", swatches: ["#12081f", "#1e1035", "#d946ef"] }
  ];

  // Live animated themes — never default, lazy-loaded only when explicitly activated by the user
  const LIVE_THEMES = [
    {
      id: "IslandLife",
      label: "Island Life 🌴",
      mood: "Living Beachfront · Day/Night Ocean Cycle",
      swatches: ["#163858", "#38bdf8", "#e0f2fe"],
      live: true,
      script: "island-life.js",
      globalKey: "FreqIslandLife",
      canvasId: "island-life-canvas",
      canvasClass: "island-life-canvas"
    },
    {
      id: "WinterSnow",
      label: "Winter Snow ❄",
      mood: "Living Alpine · Snowfall & Wildlife",
      swatches: ["#091426", "#162640", "#7dd3fc"],
      live: true,
      script: "winter-snow.js",
      globalKey: "FreqWinterSnow",
      canvasId: "winter-snow-canvas",
      canvasClass: "winter-snow-canvas"
    }
  ];

  const THEMES_CATALOG = [...STANDARD_THEMES, ...LIVE_THEMES];
  const liveThemeLoadPromises = new Map();

  function isLiveThemeId(themeId) {
    return LIVE_THEMES.some((t) => t.id === themeId);
  }

  function ensureLiveThemeEngine(themeMeta) {
    if (!themeMeta || !themeMeta.live) return Promise.resolve(null);
    if (window[themeMeta.globalKey]) {
      return Promise.resolve(window[themeMeta.globalKey]);
    }
    if (liveThemeLoadPromises.has(themeMeta.id)) {
      return liveThemeLoadPromises.get(themeMeta.id);
    }
    const p = new Promise((resolve) => {
      if (!$(themeMeta.canvasId)) {
        const cv = document.createElement("canvas");
        cv.id = themeMeta.canvasId;
        cv.className = themeMeta.canvasClass;
        cv.setAttribute("aria-hidden", "true");
        document.body.appendChild(cv);
      }
      const s = document.createElement("script");
      s.src = themeMeta.script;
      s.async = false;
      s.onload = () => resolve(window[themeMeta.globalKey] || null);
      s.onerror = () => {
        liveThemeLoadPromises.delete(themeMeta.id);
        resolve(null);
      };
      document.body.appendChild(s);
    });
    liveThemeLoadPromises.set(themeMeta.id, p);
    return p;
  }

  function shouldThemeLauncher() {
    return state ? state.apply_theme_to_launcher !== false : true;
  }

  function syncLauncherThemeClass() {
    document.body.classList.toggle("launcher-theme-default", Boolean(launcherOpen && !shouldThemeLauncher()));
  }

  function syncLiveThemesLazy(activeTheme, activeWeatherRegion) {
    const effectiveLiveTheme = (launcherOpen && !shouldThemeLauncher()) ? "__LauncherDefault__" : activeTheme;
    // Stop any previously loaded live engine that is not the active theme
    for (const lt of LIVE_THEMES) {
      if (lt.id !== effectiveLiveTheme && window[lt.globalKey]) {
        window[lt.globalKey].syncTheme?.(effectiveLiveTheme);
      }
    }
    const activeLive = LIVE_THEMES.find((t) => t.id === effectiveLiveTheme);
    if (!activeLive) return;
    ensureLiveThemeEngine(activeLive).then((engine) => {
      if (!engine) return;
      const curTheme = state?.theme_mode || "Ambient";
      const curEffective = (launcherOpen && !shouldThemeLauncher()) ? "__LauncherDefault__" : curTheme;
      if (curEffective !== activeLive.id) {
        engine.syncTheme?.(curEffective);
        return;
      }
      engine.syncTheme?.(curTheme);
      engine.syncWeatherRegion?.(state?.weather_region || activeWeatherRegion || "");
      engine.setImmersionMode?.(Boolean(stageOpen && stageImmersion));
      if (launcherOpen) {
        engine.onLauncherOpen?.();
      }
    });
  }

  function openLiveThemeConfirmModal(themeObj) {
    if (!themeObj) return;
    document.getElementById("modal-live-theme-confirm")?.remove();
    const wrap = document.createElement("div");
    wrap.id = "modal-live-theme-confirm";
    wrap.className = "modal-backdrop";
    wrap.setAttribute("role", "dialog");
    wrap.setAttribute("aria-modal", "true");
    wrap.setAttribute("aria-labelledby", "live-theme-modal-title");
    wrap.innerHTML = `
      <div class="modal-card live-theme-confirm-card">
        <div class="modal-head">
          <h3 id="live-theme-modal-title">Enable ${esc(themeObj.label)}?</h3>
          <button type="button" class="icon-btn" id="btn-live-theme-close" aria-label="Close">✕</button>
        </div>
        <div class="modal-body">
          <p class="modal-note" style="margin:0 0 14px;line-height:1.6">
            Live themes render continuous animated scenery in the background and <strong>may incur slightly more CPU and graphics resource usage</strong> than standard themes.
          </p>
          <p class="modal-note" style="margin:0 0 18px;font-size:12.5px;color:var(--text-muted)">
            Live theme assets are only loaded when you activate one, and you can switch back to a lightweight standard theme anytime in Settings.
          </p>
          <div class="modal-actions">
            <button type="button" class="btn-primary" id="btn-live-theme-enable">Enable ${esc(themeObj.label)}</button>
            <button type="button" class="btn-secondary" id="btn-live-theme-cancel">Cancel</button>
          </div>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);
    const close = () => {
      document.removeEventListener("keydown", onKey);
      wrap.remove();
    };
    const onKey = (ev) => {
      if (ev.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    wrap.addEventListener("click", (ev) => {
      if (ev.target === wrap) close();
    });
    wrap.querySelector("#btn-live-theme-close")?.addEventListener("click", close);
    wrap.querySelector("#btn-live-theme-cancel")?.addEventListener("click", close);
    wrap.querySelector("#btn-live-theme-enable")?.addEventListener("click", () => {
      close();
      invoke("update_settings", { patch: { theme_mode: themeObj.id } });
    });
    wrap.querySelector("#btn-live-theme-enable")?.focus();
  }

  // 25 popular desktop application fonts (Google Fonts, alphabetized A-Z)
  const DESKTOP_FONTS = [
    { name: "Archivo", category: "Sans", fallback: "sans-serif" },
    { name: "Barlow", category: "Sans", fallback: "sans-serif" },
    { name: "Bricolage Grotesque", category: "Display", fallback: "sans-serif" },
    { name: "DM Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Figtree", category: "Sans", fallback: "sans-serif" },
    { name: "Fira Sans", category: "Sans", fallback: "sans-serif" },
    { name: "IBM Plex Mono", category: "Mono", fallback: "monospace" },
    { name: "IBM Plex Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Inter", category: "Sans", fallback: "sans-serif" },
    { name: "JetBrains Mono", category: "Mono", fallback: "monospace" },
    { name: "Lato", category: "Sans", fallback: "sans-serif" },
    { name: "Lexend", category: "Sans", fallback: "sans-serif" },
    { name: "Lora", category: "Serif", fallback: "serif" },
    { name: "Manrope", category: "Sans", fallback: "sans-serif" },
    { name: "Montserrat", category: "Display", fallback: "sans-serif" },
    { name: "Nunito Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Open Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Outfit", category: "Display", fallback: "sans-serif" },
    { name: "Playfair Display", category: "Serif", fallback: "serif" },
    { name: "Plus Jakarta Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Poppins", category: "Display", fallback: "sans-serif" },
    { name: "Public Sans", category: "Sans", fallback: "sans-serif" },
    { name: "Roboto", category: "Sans", fallback: "sans-serif" },
    { name: "Sora", category: "Display", fallback: "sans-serif" },
    { name: "Work Sans", category: "Sans", fallback: "sans-serif" }
  ];

  function fontCssStack(fontName) {
    if (!fontName) return "";
    const meta = DESKTOP_FONTS.find((f) => f.name.toLowerCase() === fontName.toLowerCase());
    const fb = meta ? meta.fallback : "sans-serif";
    return `"${fontName}", ${fb}, system-ui`;
  }

  function ensureFontLoaded(fontName) {
    if (!fontName || loadedFonts.has(fontName)) return;
    loadedFonts.add(fontName);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(fontName).replace(/%20/g, "+")}:wght@400;500;600;700&display=swap`;
    document.head.appendChild(link);
  }

  function ensureFontCatalogLoaded() {
    if (fontCatalogInjected) return;
    fontCatalogInjected = true;
    const chunks = [DESKTOP_FONTS.slice(0, 13), DESKTOP_FONTS.slice(13)];
    chunks.forEach((chunk) => {
      const toLoad = chunk.filter((f) => !loadedFonts.has(f.name));
      if (!toLoad.length) return;
      toLoad.forEach((f) => loadedFonts.add(f.name));
      const params = toLoad
        .map((f) => `family=${encodeURIComponent(f.name).replace(/%20/g, "+")}:wght@400;600;700`)
        .join("&");
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?${params}&display=swap`;
      document.head.appendChild(link);
    });
  }

  function applyUniversalFont(fontName) {
    const clean = (fontName || "").trim();
    if (!clean || clean.toLowerCase() === "default") {
      document.documentElement.style.removeProperty("--user-font");
      return;
    }
    ensureFontLoaded(clean);
    document.documentElement.style.setProperty("--user-font", fontCssStack(clean));
  }

  const THEME_DEFAULT_SCRUB_COLORS = {
    Ambient: "#38bdf8",
    Oled: "#10b981",
    StudioDark: "#ff4e58",
    Light: "#c2410c",
    Spotify: "#1db954",
    AppleMusic: "#fa243c",
    FreqStudio: "#f59e0b",
    WinterSnow: "#7dd3fc",
    IslandLife: "#38bdf8",
    Kazaa: "#f97316",
    LimeWire: "#84cc16",
    Napster: "#3b82f6",
    Crimson: "#e11d48",
    Forest: "#34d399",
    Nordic: "#2dd4bf",
    Sakura: "#db2777",
    Sunset: "#fb7185",
    Synthwave: "#d946ef",
  };

  const SCRUB_PRESET_SWATCHES = [
    "#38bdf8",
    "#10b981",
    "#1db954",
    "#f59e0b",
    "#ff4e58",
    "#a855f7",
    "#ec4899",
    "#84cc16",
  ];

  function getThemeDefaultScrubHex(themeId) {
    return THEME_DEFAULT_SCRUB_COLORS[themeId] || "#38bdf8";
  }

  function applyCustomScrubColor(rawHex) {
    const clean = String(rawHex || "").trim();
    if (/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(clean)) {
      document.documentElement.style.setProperty("--custom-scrub-color", clean);
      document.body?.classList.add("has-custom-scrub");
    } else {
      document.documentElement.style.removeProperty("--custom-scrub-color");
      document.body?.classList.remove("has-custom-scrub");
    }
  }

  function makeTrackMatchSig(artist, title) {
    const a = String(artist || "").toLowerCase().replace(/- topic/g, "").replace(/[^a-z0-9]+/g, " ").trim();
    const t = String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    return t ? `${a}::${t}` : "";
  }

  function isTrackCurrentlyActive(candidate) {
    const cur = currentTrack();
    if (!cur || !candidate) return false;
    const curVid = String(cur.video_id || "").trim();
    const candVid = String(candidate.video_id || "").trim();
    if (curVid && candVid && curVid === candVid) return true;
    const curSig = makeTrackMatchSig(cur.artist, cur.title);
    const candSig = makeTrackMatchSig(candidate.artist, candidate.title);
    return Boolean(curSig && candSig && curSig === candSig);
  }

  function syncHomeActiveCardsInPlace() {
    if (activeTab !== "home" || !state?.home) return;
    const laList = state.home.listen_again || [];
    document.querySelectorAll("[data-play-la]").forEach((el) => {
      const idx = Number(el.dataset.playLa);
      const item = laList[idx];
      el.classList.toggle("active", Boolean(item && isTrackCurrentlyActive(item)));
    });
    const qpList = state.home.quick_picks || [];
    document.querySelectorAll("[data-play-qp]").forEach((el) => {
      const idx = Number(el.dataset.playQp);
      const item = qpList[idx];
      el.classList.toggle("active", Boolean(item && isTrackCurrentlyActive(item)));
    });
  }

  const $ = (id) => document.getElementById(id);

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function safeHttpUrl(raw) {
    const s = String(raw || "").trim();
    if (!s || s.length > 2048) return "";
    if (/[\u0000-\u001f\u007f\s"'<>`\\]/.test(s)) return "";
    return /^https:\/\//i.test(s) ? s : "";
  }

  function safeImageUrl(raw) {
    const s = String(raw || "").trim();
    if (!s || s.length > 4096) return "";
    if (/[\u0000-\u001f\u007f"'<>`\\]/.test(s)) return "";
    if (/^https:\/\//i.test(s) && !/\s/.test(s)) return s;
    if (/^data:image\/(?:png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(s)) return s;
    return "";
  }

  // CSP-safe delegated image error handler (replaces inline onerror attributes)
  document.addEventListener("error", (ev) => {
    const target = ev.target;
    if (target && target.tagName === "IMG") {
      target.style.display = "none";
    }
  }, true);

  function fmtTime(sec) {
    const total = Math.max(0, Math.floor(Number(sec) || 0));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${s < 10 ? "0" : ""}${s}`;
  }

  function cleanArtist(artist) {
    return String(artist || "")
      .replace(/\s*-\s*Topic$/i, "")
      .replace(/^Unofficial\s+/i, "")
      .trim();
  }

  function isGarbageGenre(raw) {
    const low = String(raw || "").trim().toLowerCase();
    if (!low || low.length < 2) return true;
    if (low.includes("youtube") || low.includes("spotify") || low.includes("apple music") || low.includes("amazon music")) return true;
    const blocked = new Set([
      "music", "all", "unknown", "unknown genre", "other", "general",
      "various", "various artists", "yt music", "liked music", "liked songs",
      "topic", "auto-generated", "audio", "official audio", "official video",
      "video", "song", "songs", "track", "tracks", "playlist", "mix"
    ]);
    return blocked.has(low);
  }

  function getPreferredUserName() {
    const custom = String(state?.display_name || "").trim();
    if (custom) return custom;
    const acct = String(state?.connected_account || "").trim();
    if (acct && !/^connected$/i.test(acct)) return acct;
    return "";
  }

  function getTimeOfDayGreeting() {
    const hr = new Date().getHours();
    if (hr >= 5 && hr < 12) return "Good morning";
    if (hr >= 12 && hr < 17) return "Good afternoon";
    if (hr >= 17 && hr < 22) return "Good evening";
    return "Good evening";
  }

  function openDisplayNameModal() {
    const current = String(state?.display_name || "").trim();
    const card = $("modal-card");
    if (!card) return;
    card.innerHTML = `
      <div class="modal-header">
        <h2>What should FREQ call you?</h2>
        <button class="icon-btn" id="btn-close-name-modal" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        <p class="modal-note">Choose a name or nickname you'd like FREQ to use when greeting you. Leave it blank to keep greetings generic.</p>
        <label class="field-label" for="input-display-name-modal">Display Name <span class="field-optional">(optional)</span></label>
        <input id="input-display-name-modal" class="text-input" maxlength="40" placeholder="Enter your name or nickname..." value="${esc(current)}" autocomplete="off" />
        <p class="field-hint">Stored locally on your device only — never uploaded or shared.</p>
        <div class="modal-actions" style="margin-top:16px">
          <button id="btn-save-display-name-modal" class="btn-primary">Save Name</button>
          ${current ? `<button id="btn-clear-display-name-modal" class="btn-secondary">Clear Name</button>` : ""}
          <button id="btn-cancel-display-name-modal" class="btn-secondary">Cancel</button>
        </div>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");
    const inp = $("input-display-name-modal");
    setTimeout(() => { inp?.focus(); inp?.select(); }, 30);

    const close = () => $("modal-backdrop").classList.add("hidden");
    const save = (val) => {
      const clean = String(val || "").trim().slice(0, 40);
      close();
      invoke?.("update_settings", { patch: { display_name: clean } });
      showToast(clean ? `FREQ will call you ${clean}.` : "Display name cleared.", false);
    };

    $("btn-close-name-modal")?.addEventListener("click", close);
    $("btn-cancel-display-name-modal")?.addEventListener("click", close);
    $("btn-save-display-name-modal")?.addEventListener("click", () => save(inp?.value || ""));
    $("btn-clear-display-name-modal")?.addEventListener("click", () => save(""));
    inp?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        save(inp.value);
      }
    });
  }

  function isRecordLabelChannel(raw) {
    const low = cleanArtist(raw).toLowerCase();
    if (!low || low === "youtube music" || low === "various artists") return true;
    const cues = [
      " records", " recordings", " record label", " music group", " entertainment",
      " worldwide", " distribution", " promotions", " music tv", " music channel",
      " official videos", " sessions", " archives", " records official", " music official", " label"
    ];
    if (cues.some((c) => low.includes(c))) return true;
    const labels = [
      "sumerian", "nuclear blast", "rise records", "fearless", "epitaph", "sharptone",
      "century media", "roadrunner", "metal blade", "napalm", "pure noise", "monstercat",
      "nocopyrightsounds", "trap nation", "proximity", "sub pop", "matador", "4ad",
      "warp records", "spinnin'", "spinnin", "armada music", "ultra music", "fueled by ramen",
      "spinefarm", "solid state", "prosthetic", "unique leader", "season of mist", "relapse",
      "willowtip", "unfd", "better noise", "equal vision", "victory records", "triple crown",
      "run for cover", "deathwish", "closed casket", "arising empire", "hopeless", "dreambound",
      "spaceuntravel", "kexp", "npr music", "audiotree", "colors", "triple j",
      "atlantic records", "interscope", "republic records", "def jam", "columbia records",
      "capitol records", "universal music", "sony music", "warner records", "warner music", "vevo",
      "asthmatic kitty", "jagjaguwar", "secretly canadian", "dead oceans", "domino recording",
      "xl recordings", "ninja tune", "bbc music", "bbc radio 1", "sydney opera house",
      "mahogany", "sofar sounds", "la blogothèque", "la blogotheque", "tiny desk", "paste magazine"
    ];
    return labels.some((l) => low === l || low.startsWith(`${l} `) || low.endsWith(` ${l}`));
  }

  function extractArtistFromTitle(rawTitle) {
    const title = String(rawTitle || "").trim();
    if (!title) return "";
    const quoted = title.match(/^([^"“”\-–—|]+?)(?:,\s*|\s+)["“]([^"“”]{2,})["”]/);
    if (quoted) {
      const candidate = quoted[1].trim();
      if (candidate.length >= 2 && candidate.length <= 58) return candidate;
    }
    const seps = [" - ", " – ", " — ", " | ", ": "];
    let left = "";
    for (const sep of seps) {
      const idx = title.indexOf(sep);
      if (idx > 0 && idx + sep.length < title.length) {
        left = title.slice(0, idx).trim();
        break;
      }
    }
    if (!left) return "";
    left = left
      .replace(/^\d{1,3}\.\s+/, "")
      .replace(/^["'\[\(]+|["'\]\)]+$/g, "")
      .replace(/\s+(?:feat\.?|ft\.?|featuring)\b.*$/i, "")
      .trim();
    if (left.length < 2 || left.length > 58) return "";
    if (/^(official|music video|lyric video|official audio|full album|live|audio|video|hd|4k|premiere)\b/i.test(left)) {
      return "";
    }
    const letters = left.replace(/[^A-Za-z]/g, "");
    if (letters.length > 4 && letters === letters.toUpperCase()) {
      const minor = new Set(["of", "the", "and", "in", "on", "at", "for", "to", "by", "a", "an", "with"]);
      left = left
        .split(/\s+/)
        .map((w, i) => {
          const l = w.toLowerCase();
          return i > 0 && minor.has(l) ? l : l.charAt(0).toUpperCase() + l.slice(1);
        })
        .join(" ");
    }
    return left;
  }

  function resolveTrackArtist(rawArtist, rawTitle) {
    const cleaned = cleanArtist(rawArtist);
    if (isRecordLabelChannel(cleaned) || /^unofficial\b/i.test(String(rawArtist || "").trim())) {
      const extracted = extractArtistFromTitle(rawTitle);
      if (extracted && extracted.toLowerCase() !== cleaned.toLowerCase()) {
        return { artist: extracted, label: cleaned };
      }
    }
    return { artist: cleaned, label: "" };
  }

  function isValidYouTubeVideoId(id) {
    return typeof id === "string" && /^[A-Za-z0-9_-]{11}$/.test(id.trim());
  }

  function formatTrackDisplay(t) {
    if (!t) return { title: "", artist: "", isLivePerformance: false, isYouTubeVideo: false };
    const rawTitle = String(t.title || "").trim();
    const rawArtist = String(t.artist || "").trim();
    const isSpotify = Boolean(t.is_spotify);
    const vid = String(t.video_id || t.id || "").trim();
    const isYouTubeVideo = !isSpotify && isValidYouTubeVideoId(vid);

    let { artist } = resolveTrackArtist(rawArtist, rawTitle);
    let title = rawTitle;

    // 1. Handle quoted YouTube formats: Artist, "Song Title" (Official Audio) or Artist "Song Title"
    const quotedMatch = title.match(/^([^"“”\-–—|]+?)(?:,\s*|\s+)["“]([^"“”]{2,})["”](.*)$/);
    if (quotedMatch) {
      const qArtist = quotedMatch[1].trim();
      const qSong = quotedMatch[2].trim();
      const qTail = quotedMatch[3].trim();
      if (!artist || artist.toLowerCase() === qArtist.toLowerCase() || isRecordLabelChannel(rawArtist) || /^unofficial\b/i.test(rawArtist)) {
        artist = qArtist;
      }
      title = qTail ? `${qSong} ${qTail}` : qSong;
    }

    // 2. Strip duplicate leading "Artist - " / "Artist – " / "Artist — " / "Artist: " / "Artist | " prefix
    if (artist) {
      const escArtist = artist.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const prefixRe = new RegExp(`^${escArtist}\\s*(?:[-–—:|]|,)\\s+`, "i");
      if (prefixRe.test(title)) {
        title = title.replace(prefixRe, "").trim();
      }
    } else {
      const extracted = extractArtistFromTitle(title);
      if (extracted) {
        artist = extracted;
        const escArtist = extracted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        title = title.replace(new RegExp(`^${escArtist}\\s*(?:[-–—:|]|,)\\s+`, "i"), "").trim();
      }
    }

    // Unwrap standalone quotes around song title
    title = title.replace(/^["“']([^"”']{2,})["”'](\s|$)/, "$1$2").trim();

    // 3. Normalize live video titles: remove "Live at/from/on/in/@ <venue>" clauses and append "(Live Performance)"
    let isLivePerformance = false;
    const markLive = () => {
      isLivePerformance = true;
      return "";
    };

    title = title.replace(
      /\s*[\(\[]\s*(?:(?:official\s+)?live\s+(?:at|from|on|in|@|session|sessions|performance|concert|version|acoustic|video|in\s+studio|at\s+the)\b[^\)\]]*|live(?:\s+\d{4})?|(?:npr\s+music\s+)?tiny\s+desk(?:\s+concert)?|bbc\s+radio\s+\d+\s+live\s+lounge|kexp\s+live[^\)\]]*|audiotree\s+live[^\)\]]*)\s*[\)\]]/gi,
      markLive
    );
    title = title.replace(
      /\s*(?:[-–—|/,]|\/\/)\s*(?:(?:official\s+)?live\s+(?:at|from|on|in|@|session|sessions|performance|concert|version|video)\b.*|live(?:\s+\d{4})?\s*$|(?:npr\s+music\s+)?tiny\s+desk(?:\s+concert)?.*|bbc\s+radio\s+\d+\s+live\s+lounge.*|kexp\s+live.*|audiotree\s+live.*)$/gi,
      markLive
    );
    title = title.replace(
      /\s+live\s+(?:at|from|on|in|@)\s+[^(\[]+$/gi,
      markLive
    );

    // 4. Remove noisy YouTube upload tags like (Official Video), [OFFICIAL VIDEO], (Official Audio), (AUDIO), etc.
    title = title.replace(
      /\s*[\(\[]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|lyrics|visualizer|visualiser|mv|hd|4k)|music\s*video|lyric\s*video|lyrics?|audio(?:\s*only)?|visualizer|visualiser|hd|4k|hq|full\s*(?:song|audio|video))\s*[\)\]]/gi,
      ""
    );
    title = title.replace(
      /\s*[-–—|]\s*(?:official\s*(?:music\s*)?(?:video|audio|lyric\s*video|lyrics|visualizer|visualiser|mv)|music\s*video|lyric\s*video|official\s*hd\s*video|audio(?:\s*only)?)\s*$/gi,
      ""
    );

    title = title
      .replace(/\s*[\(\[]\s*[\)\]]/g, "")
      .replace(/\s*[-–—|:]\s*$/g, "")
      .replace(/^["“']([^"”']+)["”']$/, "$1")
      .replace(/\s{2,}/g, " ")
      .trim();

    if (!title) title = rawTitle || "Untitled Track";

    if (isLivePerformance && !/\(Live Performance\)\s*$/i.test(title)) {
      title = `${title} (Live Performance)`;
    }

    return {
      title,
      artist: artist || cleanArtist(rawArtist) || (isSpotify ? "Spotify" : "YouTube Music"),
      isLivePerformance,
      isYouTubeVideo
    };
  }

  function isRealAlbumTitle(rawAlbum) {
    const a = String(rawAlbum || "").trim();
    if (!a) return false;
    return !(
      /^Suggested\s*[•·]/i.test(a) ||
      /^Channel\s*[•·]/i.test(a) ||
      /^Discover Radio/i.test(a) ||
      /^Radio\s*[•·]/i.test(a) ||
      /^YouTube Music$/i.test(a) ||
      /^Spotify$/i.test(a) ||
      /^Liked Music$/i.test(a) ||
      /official audio/i.test(a)
    );
  }

  function isNavigableArtistName(rawArtist) {
    const a = String(rawArtist || "").trim();
    if (!a) return false;
    return !/^(YouTube Music|YouTube|Spotify|Unknown Artist)$/i.test(a);
  }

  function primaryArtistForNav(rawArtist) {
    const clean = String(rawArtist || "").trim();
    if (!clean) return "";
    if (typeof splitPlaylistArtists === "function") {
      const parts = splitPlaylistArtists(clean);
      if (Array.isArray(parts) && parts.length && parts[0]) return String(parts[0]).trim();
    }
    return clean;
  }

  function normAlbumMatchKey(s) {
    return String(s || "")
      .toLowerCase()
      .replace(/\([^)]*(deluxe|remaster|expanded|anniversary|edition|bonus|explicit|clean|version)[^)]*\)/gi, " ")
      .replace(/\[[^\]]*(deluxe|remaster|expanded|anniversary|edition|bonus|explicit|clean|version)[^\]]*\]/gi, " ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function formatTrackSubHtml(t) {
    if (!t) return "";
    const disp = formatTrackDisplay(t);
    const artist = String(disp.artist || t.artist || "").trim();
    const rawAlbum = String(t.album || "").trim();
    const hasArtist = isNavigableArtistName(artist);
    const hasAlbum = isRealAlbumTitle(rawAlbum);

    const artistHtml = artist
      ? (hasArtist
          ? `<button type="button" class="freq-nav-link" data-nav-artist="${esc(artist)}" title="Open ${esc(artist)} discography">${esc(artist)}</button>`
          : esc(artist))
      : "";
    const albumHtml = hasAlbum
      ? (hasArtist
          ? `<button type="button" class="freq-nav-link" data-nav-artist="${esc(artist)}" data-nav-album="${esc(rawAlbum)}" title="Open ${esc(rawAlbum)} in ${esc(artist)} discography">${esc(rawAlbum)}</button>`
          : esc(rawAlbum))
      : "";

    if (artistHtml && albumHtml) return `${artistHtml} <span aria-hidden="true">&bull;</span> ${albumHtml}`;
    return artistHtml || albumHtml || esc(formatTrackSub(t));
  }

  function formatNpHeaderSubHtml(t, disp) {
    if (!t) return "";
    const artist = String((disp && disp.artist) || t.artist || "").trim();
    const rawAlbum = String(t.album || "").trim();
    const hasArtist = isNavigableArtistName(artist);
    const hasAlbum = isRealAlbumTitle(rawAlbum);

    const parts = [];
    if (rawAlbum) {
      parts.push(
        hasAlbum && hasArtist
          ? `<button type="button" class="freq-nav-link" data-nav-artist="${esc(artist)}" data-nav-album="${esc(rawAlbum)}" title="Open ${esc(rawAlbum)} in ${esc(artist)} discography">${esc(rawAlbum)}</button>`
          : esc(rawAlbum)
      );
    }
    if (artist) {
      parts.push(
        hasArtist
          ? `<button type="button" class="freq-nav-link" data-nav-artist="${esc(artist)}" title="Open ${esc(artist)} discography">${esc(artist)}</button>`
          : esc(artist)
      );
    }
    return parts.join(` <span aria-hidden="true">&middot;</span> `);
  }

  async function navigateToArtistDiscography(rawArtist, rawAlbum = "") {
    const artistName = primaryArtistForNav(rawArtist);
    if (!isNavigableArtistName(artistName)) return;
    const targetAlbum = isRealAlbumTitle(rawAlbum) ? String(rawAlbum).trim() : "";

    if (typeof stageOpen !== "undefined" && stageOpen && typeof closeLyricsStage === "function") {
      closeLyricsStage();
    }

    const isSp = typeof state !== "undefined" && state?.active_platform === "Spotify";
    const returnTab = activeTab && activeTab !== "collection" ? activeTab : "nowplaying";
    const artistKeyLower = artistName.toLowerCase();
    const colKey = `${isSp ? "sp_pl_artist" : "pl_artist"}:${artistKeyLower}`;

    // Gather any local playlist/liked tracks we already have for this artist so the header & cover look rich
    const matchedTracks = [];
    const matchedPlaylists = new Set();
    const seenTrackKeys = new Set();
    const collectFrom = (arr, plName = "") => {
      if (!Array.isArray(arr)) return;
      for (const tr of arr) {
        if (!tr) continue;
        const d = formatTrackDisplay(tr);
        const names = typeof splitPlaylistArtists === "function"
          ? splitPlaylistArtists(d.artist || tr.artist || "")
          : [d.artist || tr.artist || ""];
        if (names.some((n) => String(n || "").trim().toLowerCase() === artistKeyLower)) {
          const tk = tr.video_id || tr.id || `${tr.title || ""}::${tr.artist || ""}`;
          if (!seenTrackKeys.has(tk)) {
            seenTrackKeys.add(tk);
            matchedTracks.push(tr);
          }
          if (plName) matchedPlaylists.add(plName);
        }
      }
    };

    if (isSp) {
      (state?.spotify_playlists || []).forEach((pl) => collectFrom(pl?.tracks, pl?.title || pl?.name));
      collectFrom(state?.spotify_liked_tracks, "Liked Songs");
    } else {
      (state?.playlists || []).forEach((pl) => {
        const cached = pl?.id ? collectionCache[`pl:${pl.id}`] : null;
        collectFrom(Array.isArray(cached) ? cached : pl?.tracks, pl?.title || pl?.name);
      });
      collectFrom(state?.liked_tracks, "Liked Music");
      collectFrom(state?.tracks, "");
    }

    const cachedInfo = artistInfoCache[artistKeyLower]?.data || null;
    const cachedInfoArt =
      cachedInfo?.image_url ||
      (Array.isArray(cachedInfo?.top_track_items)
        ? cachedInfo.top_track_items.find((x) => x?.artwork_url)?.artwork_url
        : "") ||
      "";
    const subArt = (state?.subscribed_artists || []).find(
      (a) => cleanArtist(a?.name || "").toLowerCase() === artistKeyLower
    )?.thumbnail_url || "";
    const cur = typeof currentTrack === "function" ? currentTrack() : null;
    const curMatchesArtist = cur && cleanArtist(cur.artist || "").toLowerCase() === artistKeyLower;
    const thumb =
      cachedInfoArt ||
      subArt ||
      (matchedTracks.find((x) => x?.thumbnail_url)?.thumbnail_url) ||
      (curMatchesArtist ? cur?.thumbnail_url : "") ||
      "";
    const plArr = Array.from(matchedPlaylists);

    const alreadyOnSameArtist =
      activeTab === "collection" &&
      collectionView &&
      collectionView.key === colKey &&
      artistDiscographyState &&
      artistDiscographyState.artistKey === colKey &&
      !artistDiscographyState.loading &&
      artistDiscographyState.data;

    if (!alreadyOnSameArtist) {
      releaseArtistDiscographyMemory();
      collectionView = {
        key: colKey,
        kind: isSp ? "sp_playlist_artist" : "playlist_artist",
        id: "",
        title: artistName,
        kicker: "",
        subtitle: plArr.length ? `From ${plArr.slice(0, 3).join(", ")}` : "Artist Discography",
        cover_url: thumb,
        query: "",
        returnTab,
        tracks: matchedTracks,
        loading: false,
        error: null
      };
      activeTab = "collection";
      renderAll();
      const mv = $("main-view");
      if (mv) mv.scrollTop = 0;
      if (!thumb && invoke && !artistInfoCache[artistKeyLower]?.data) {
        invoke("get_artist_info", { artistName, trackTitle: null })
          .then((infoData) => {
            if (!infoData) return;
            const entry = { loading: false, data: infoData, error: null };
            artistInfoCache[artistKeyLower] = entry;
            const artUrl =
              infoData.image_url ||
              (Array.isArray(infoData.top_track_items)
                ? infoData.top_track_items.find((x) => x?.artwork_url)?.artwork_url
                : "") ||
              "";
            if (artUrl && activeTab === "collection" && collectionView?.key === colKey && !collectionView.cover_url) {
              collectionView.cover_url = artUrl;
              renderCollectionView();
            }
          })
          .catch(() => {});
      }
      await loadArtistDiscography(colKey, artistName);
    }

    if (targetAlbum && artistDiscographyState && artistDiscographyState.data) {
      const d = artistDiscographyState.data;
      const allReleases = [
        ...(Array.isArray(d.albums) ? d.albums : []),
        ...(Array.isArray(d.singles) ? d.singles : []),
        ...(Array.isArray(d.collaborations) ? d.collaborations : [])
      ];
      const exactLow = targetAlbum.toLowerCase();
      const normTarget = normAlbumMatchKey(targetAlbum);
      let match =
        allReleases.find((r) => String(r?.title || "").trim().toLowerCase() === exactLow) ||
        (normTarget && allReleases.find((r) => normAlbumMatchKey(r?.title) === normTarget)) ||
        (normTarget && allReleases.find((r) => {
          const nr = normAlbumMatchKey(r?.title);
          return nr && (nr.startsWith(normTarget) || normTarget.startsWith(nr));
        }));

      if (match) {
        artistDiscographyState.activeTab = "all";
        if (artistDiscographyState.expandedReleaseId !== match.id) {
          await toggleDiscographyRelease(match);
        } else {
          renderCollectionView();
        }
        requestAnimationFrame(() => {
          const drawer = document.querySelector(".disco-inline-drawer, .disco-drawer, [id='btn-disco-drawer-play']");
          if (drawer && typeof drawer.scrollIntoView === "function") {
            drawer.scrollIntoView({ behavior: "smooth", block: "center" });
          }
        });
        return;
      }
    }

    requestAnimationFrame(() => {
      const discoSec = document.querySelector(".disco-section, .disco-header");
      if (discoSec && typeof discoSec.scrollIntoView === "function") {
        discoSec.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  }

  document.addEventListener("click", (e) => {
    const navBtn = e.target && typeof e.target.closest === "function"
      ? e.target.closest("[data-nav-artist]")
      : null;
    if (!navBtn) return;
    e.preventDefault();
    e.stopPropagation();
    const artist = navBtn.getAttribute("data-nav-artist") || "";
    const album = navBtn.getAttribute("data-nav-album") || "";
    navigateToArtistDiscography(artist, album);
  });
  function formatTrackSub(t) {
    if (!t) return "";
    const { artist } = formatTrackDisplay(t);
    const rawAlbum = String(t.album || "").trim();
    const isSyntheticAlbum =
      !rawAlbum ||
      /^Suggested\s*•/i.test(rawAlbum) ||
      /^Channel\s*•/i.test(rawAlbum) ||
      /^YouTube Music/i.test(rawAlbum) ||
      /^Liked Music$/i.test(rawAlbum) ||
      /official audio/i.test(rawAlbum);
    if (isSyntheticAlbum) {
      return artist || "YouTube Music";
    }
    return artist ? `${artist} • ${rawAlbum}` : rawAlbum;
  }

  function currentTrack() {
    if (isSpotifyMode()) {
      const st = spCurrentTrack();
      if (!st) return null;
      return {
        video_id: st.id || st.spotify_uri || "",
        id: st.id || st.spotify_uri || "",
        spotify_uri: st.spotify_uri || "",
        title: st.title,
        artist: st.artist,
        album: st.album || "",
        genre: st.genre || "",
        thumbnail_url: st.thumbnail_url || "",
        duration_sec: st.duration_sec || 30,
        preview_url: st.preview_url || "",
        is_spotify: true
      };
    }
    if (!state || !state.tracks || state.tracks.length === 0) return null;
    return state.tracks[state.current_idx % state.tracks.length];
  }

  function showToast(msg, isError = false) {
    const el = $("toast");
    el.textContent = msg;
    el.className = "toast" + (isError ? " error" : "");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), isError ? 6000 : 3800);
  }

  function isYouTubeLetterboxThumb(url) {
    return /(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi\/[^/]+\/(?:hqdefault|sddefault|default)\.jpg/i.test(String(url || ""));
  }

  function artHtml(url, title, circular = false) {
    const cleanUrl = safeImageUrl(url);
    if (cleanUrl) {
      const cropCls = isYouTubeLetterboxThumb(cleanUrl) ? ' class="yt-letterbox-crop"' : "";
      return `<img src="${esc(cleanUrl)}"${cropCls} alt="${esc(title)}" loading="lazy" />`;
    }
    const initials = (title || "♪")
      .split(/\s+/)
      .map((w) => w[0] || "")
      .join("")
      .slice(0, 2)
      .toUpperCase();
    return `<div class="card-fallback">${circular ? esc(initials) : `<div style="font-size:10px;opacity:.65;margin-bottom:4px">FREQ MIX</div><div style="font-size:15px;font-weight:700">${esc(title)}</div>`}</div>`;
  }

  function getEnhancedNpArtCandidates(url, videoId = "") {
    const cleanUrl = safeImageUrl(url);
    const out = [];
    const pushUnique = (u) => {
      const s = safeImageUrl(u);
      if (s && !out.includes(s)) out.push(s);
    };
    const ytMatch = cleanUrl.match(/(?:i\d?\.ytimg\.com|img\.youtube\.com)\/vi\/([A-Za-z0-9_-]{11})\/([^/?#]+)/i);
    const vid = ytMatch ? ytMatch[1] : (isValidYouTubeVideoId(videoId) ? String(videoId).trim() : "");
    if (ytMatch && vid) {
      // Prefer crisp unletterboxed 16:9 HD thumbnail when available, with automatic fallback
      pushUnique(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
      pushUnique(`https://i.ytimg.com/vi/${vid}/sddefault.jpg`);
      pushUnique(cleanUrl);
    } else if (/^https:\/\/(?:lh\d+\.googleusercontent\.com|yt\d+\.ggpht\.com)\//i.test(cleanUrl)) {
      // Upscale small Google/YouTube Music square cover thumbnails cleanly to 600x600
      const upgraded = cleanUrl.replace(/=[ws]\d+(?:-h\d+)?[^/?#]*$/i, "=w600-h600-l90-rj");
      if (upgraded !== cleanUrl) pushUnique(upgraded);
      pushUnique(cleanUrl);
    } else if (cleanUrl) {
      pushUnique(cleanUrl);
    } else if (vid) {
      pushUnique(`https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`);
      pushUnique(`https://i.ytimg.com/vi/${vid}/hqdefault.jpg`);
    }
    return out;
  }

  function npArtHtml(track, title) {
    const candidates = getEnhancedNpArtCandidates(track?.thumbnail_url || "", track?.video_id || "");
    if (!candidates.length) {
      return `<div class="card-fallback"><div style="font-size:10px;opacity:.65;margin-bottom:4px">FREQ</div><div style="font-size:16px;font-weight:700">${esc(title || "Now Playing")}</div></div>`;
    }
    const primary = candidates[0];
    const fallbacks = candidates.slice(1);
    return `
      <img class="np-art-backdrop" id="np-art-backdrop-img" src="${esc(primary)}" alt="" aria-hidden="true" decoding="async" />
      <img class="np-art-img" id="np-art-main-img" src="${esc(primary)}" data-art-fallbacks="${esc(JSON.stringify(fallbacks))}" alt="${esc(title || "Album Art")}" decoding="async" />
    `;
  }

  function bindNpArtFraming() {
    const frame = document.querySelector(".np-art-frame");
    const img = $("np-art-main-img");
    const backdrop = $("np-art-backdrop-img");
    if (!frame || !img) return;

    let fallbacks = [];
    try {
      const parsed = JSON.parse(img.dataset.artFallbacks || "[]");
      if (Array.isArray(parsed)) fallbacks = parsed;
    } catch {}

    const tryNextFallback = () => {
      if (!fallbacks.length) return false;
      const nextUrl = fallbacks.shift();
      img.dataset.artFallbacks = JSON.stringify(fallbacks);
      img.src = nextUrl;
      if (backdrop) backdrop.src = nextUrl;
      return true;
    };

    const applyFraming = () => {
      const nw = img.naturalWidth || 0;
      const nh = img.naturalHeight || 0;
      if (!nw || !nh) return;
      const currentSrc = img.currentSrc || img.src || "";
      // YouTube returns a 120x90 gray placeholder when maxresdefault.jpg does not exist
      if (/\/maxresdefault\.jpg/i.test(currentSrc) && nw <= 120 && nh <= 90) {
        if (tryNextFallback()) return;
      }
      const ratio = nw / nh;
      frame.classList.remove("is-square", "is-wide", "is-contain", "is-yt-deletterbox");
      if (isYouTubeLetterboxThumb(currentSrc) && ratio >= 1.24 && ratio <= 1.44) {
        // 4:3 YouTube thumbnail with baked-in top/bottom black bars:
        // Fitting into a 16:9 frame with object-fit:cover removes ONLY the black bars (0% artwork cutoff).
        frame.classList.add("is-wide", "is-yt-deletterbox");
      } else if (ratio > 1.18) {
        // True widescreen / landscape artwork: showcase full image inside 16:9 frame with blurred ambient fill
        frame.classList.add("is-wide");
      } else if (ratio >= 0.85 && ratio <= 1.18) {
        // Classic square album cover: crisp full square showcase
        frame.classList.add("is-square");
      } else {
        // Portrait / unusual aspect ratio: contain with ambient backdrop so nothing is cut off
        frame.classList.add("is-contain");
      }
    };

    img.addEventListener("error", () => {
      tryNextFallback();
    });
    img.addEventListener("load", applyFraming);
    if (img.complete && img.naturalWidth > 0) {
      applyFraming();
    }
  }

  function renderCarouselRow(innerHtml, label = "items") {
    return `
      <div class="shelf-carousel">
        <button type="button" class="carousel-btn prev" data-carousel-dir="-1" aria-label="Previous ${esc(label)}" title="Previous">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
        </button>
        <div class="card-row">${innerHtml}</div>
        <button type="button" class="carousel-btn next" data-carousel-dir="1" aria-label="Next ${esc(label)}" title="Next">
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"></polyline></svg>
        </button>
      </div>
    `;
  }

  const activeCarouselObservers = [];
  function cleanupCarouselObservers() {
    while (activeCarouselObservers.length) {
      try {
        activeCarouselObservers.pop().disconnect();
      } catch {}
    }
  }

  function bindCarousels(root) {
    if (!root) return;
    root.querySelectorAll(".shelf-carousel").forEach((wrap) => {
      const row = wrap.querySelector(".card-row");
      const prevBtn = wrap.querySelector(".carousel-btn.prev");
      const nextBtn = wrap.querySelector(".carousel-btn.next");
      if (!row || !prevBtn || !nextBtn) return;

      const updateBtns = () => {
        const maxScroll = Math.max(0, row.scrollWidth - row.clientWidth);
        const hasOverflow = maxScroll > 4;
        const canLeft = hasOverflow && row.scrollLeft > 4;
        const canRight = hasOverflow && row.scrollLeft < maxScroll - 4;
        wrap.classList.toggle("no-overflow", !hasOverflow);
        row.classList.toggle("can-scroll-left", canLeft);
        row.classList.toggle("can-scroll-right", canRight);
        prevBtn.disabled = !canLeft;
        nextBtn.disabled = !canRight;
      };

      const stepScroll = (dir) => {
        const step = Math.max(360, Math.floor(row.clientWidth * 0.82));
        row.scrollBy({ left: dir * step, behavior: "smooth" });
        window.FreqWinterSnow?.disruptCarousel?.(row, dir);
      };

      prevBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        stepScroll(-1);
      });
      nextBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        stepScroll(1);
      });
      row.addEventListener("scroll", () => {
        updateBtns();
        window.FreqWinterSnow?.rescan?.();
      }, { passive: true });
      if (typeof ResizeObserver !== "undefined") {
        const ro = new ResizeObserver(updateBtns);
        ro.observe(row);
        activeCarouselObservers.push(ro);
      }
      requestAnimationFrame(updateBtns);
    });
  }

  const GITHUB_UPDATE_POLL_MS = 30 * 60 * 1000;
  let githubUpdatePollTimer = null;

  function renderBrandUpdateIndicator() {
    const indicator = $("brand-update-indicator");
    if (!indicator) return;
    const info = state?.update_info;
    const inProgress = !!state?.update_in_progress;

    if (inProgress) {
      const pct = Math.max(0, Math.min(100, Number(state?.update_progress_pct || 0)));
      indicator.textContent = `(updating ${pct}%)`;
      indicator.title = (state?.update_progress_msg || "").trim() || `Downloading FREQ v${info?.latest_version || ""}...`;
      indicator.classList.add("is-downloading");
      indicator.classList.remove("hidden");
      return;
    }

    indicator.classList.remove("is-downloading");
    if (info && info.available) {
      indicator.textContent = "(update available)";
      indicator.title = `FREQ v${info.latest_version} is available — click to update`;
      indicator.classList.remove("hidden");
    } else {
      indicator.classList.add("hidden");
    }
  }

  function openUpdateAvailableModal() {
    const info = state?.update_info;
    if (!info || !info.available) {
      invoke?.("check_for_updates", { manual: true }).catch(() => {});
      return;
    }
    const curVer = state?.version || info.current_version || "0.5.64";
    const latestVer = info.latest_version || curVer;
    const inProgress = !!state?.update_in_progress;
    const pct = Math.max(0, Math.min(100, Number(state?.update_progress_pct || 0)));
    const notes = (info.release_notes || "").trim();

    closeActiveModal();
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    if (!card || !backdrop) return;
    card.style.maxWidth = "560px";
    card.innerHTML = `
      <div class="modal-header">
        <div>
          <h2 style="margin:0">Update Available</h2>
          <div class="rn-header-meta">
            <span class="rn-badge">v${esc(curVer)} → v${esc(latestVer)}</span>
            <span style="font-size:12px;color:var(--text-muted)">${info.has_sha256sums ? "SHA-256 verified GitHub release" : "New GitHub release ready"}</span>
          </div>
        </div>
        <button type="button" class="icon-btn" id="upd-modal-close-x" aria-label="Close">✕</button>
      </div>
      <div class="modal-body">
        ${notes
          ? `<div class="rn-scroll" style="max-height:280px">${renderMarkdownBlockHtml(notes)}</div>`
          : `<p style="font-size:13px;color:var(--text-muted);margin:0 0 12px">FREQ v${esc(latestVer)} is ready to download and install from GitHub Releases.</p>`}
        <div class="modal-actions" style="margin-top:16px;justify-content:flex-end;gap:10px">
          <button type="button" class="btn-secondary" id="upd-modal-later">Later</button>
          <button type="button" class="btn-primary" id="upd-modal-install" ${inProgress ? "disabled" : ""}>${inProgress ? `Downloading (${pct}%)...` : `Update to v${esc(latestVer)} & Relaunch`}</button>
        </div>
      </div>
    `;
    backdrop.classList.remove("hidden");

    const onBackdropClick = (e) => {
      if (e.target === backdrop) closeActiveModal();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") closeActiveModal();
    };
    const cleanup = () => {
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKeyDown);
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
    };
    activeModalCleanup = cleanup;
    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onKeyDown);
    $("upd-modal-close-x")?.addEventListener("click", () => closeActiveModal());
    $("upd-modal-later")?.addEventListener("click", () => closeActiveModal());
    $("upd-modal-install")?.addEventListener("click", () => {
      closeActiveModal();
      invoke?.("install_update").catch((err) => {
        showToast(String(err || "Could not start update download."), true);
      });
    });
  }

  function renderUpdateBanner() {
    renderBrandUpdateIndicator();

    const banner = $("update-banner");
    const info = state?.update_info;
    const inProgress = !!state?.update_in_progress;
    const btn = $("btn-update-relaunch");
    const dismissBtn = $("btn-update-dismiss");

    // Show subtle "(update available)" next to the FREQ logo; only expand the full top banner during active download progress
    if (!banner || launcherOpen || !inProgress) {
      if (banner) banner.classList.add("hidden");
      return;
    }

    const pct = Math.max(0, Math.min(100, Number(state?.update_progress_pct || 0)));
    const msg = (state?.update_progress_msg || "").trim() || `Downloading FREQ v${info?.latest_version || ""}...`;
    $("update-banner-text").textContent = `${msg} (${pct}%)`;
    if (btn) {
      btn.disabled = true;
      btn.textContent = "Downloading...";
    }
    if (dismissBtn) dismissBtn.classList.add("hidden");
    banner.classList.remove("hidden");
  }

  function renderLauncherUpdateBar() {
    const bar = $("launcher-update-bar");
    if (!bar || !state) return;

    const info = state.update_info || null;
    const checking = !!state.update_checking;
    const inProgress = !!state.update_in_progress;
    const pct = Math.max(0, Math.min(100, Number(state.update_progress_pct || 0)));
    const progressMsg = (state.update_progress_msg || "").trim();
    const errMsg = (state.update_error || "").trim();
    const curVer = state.version || "0.4.94";
    const appVerEl = document.getElementById("app-version");
    if (appVerEl) appVerEl.textContent = "v" + curVer;
    const launcherVerEl = document.getElementById("launcher-version");
    if (launcherVerEl) launcherVerEl.textContent = "v" + curVer;
    if (document.title && /^FREQ\s+v0\.4\.\d+/i.test(document.title)) document.title = "FREQ v" + curVer;
    const hasUpdate = !!(info && info.available);

    bar.classList.toggle("has-update", hasUpdate && !inProgress && !errMsg);
    bar.classList.toggle("is-downloading", inProgress);
    bar.classList.toggle("has-error", !!errMsg && !inProgress && !checking);

    const refreshIcon = `<svg class="${checking ? "launcher-spin" : ""}" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
    const downloadIcon = `<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v12"/><polyline points="7 10 12 15 17 10"/><path d="M5 20h14"/></svg>`;

    if (inProgress) {
      const label = progressMsg || `Downloading FREQ v${info?.latest_version || ""}...`;
      bar.innerHTML = `
        <div class="launcher-update-row">
          <div class="launcher-update-meta">
            <span class="launcher-update-status-strong">${esc(label)}</span>
          </div>
          <span class="launcher-update-pct">${pct}%</span>
        </div>
        <div class="launcher-update-track" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}">
          <div class="launcher-update-fill" style="width:${Math.max(4, pct)}%"></div>
        </div>
      `;
      return;
    }

    let statusStrong = "Updates";
    let detailText = "Check for new releases";
    if (checking) {
      statusStrong = "Checking for updates...";
      detailText = "";
    } else if (errMsg) {
      statusStrong = "Update issue";
      detailText = errMsg;
    } else if (hasUpdate) {
      statusStrong = `v${info.latest_version} available`;
      detailText = info.has_sha256sums ? "SHA-256 verified" : "Ready to install";
    } else if (info) {
      statusStrong = "Up to date";
      detailText = "Latest release installed";
    }

    bar.innerHTML = `
      <div class="launcher-update-row">
        <div class="launcher-update-meta" title="${esc(detailText || statusStrong)}">
          <span class="launcher-update-status-strong">${esc(statusStrong)}</span>
          ${detailText ? `<span class="launcher-update-sep" aria-hidden="true">·</span><span class="launcher-update-detail">${esc(detailText)}</span>` : ""}
        </div>
        <div class="launcher-update-actions">
          ${hasUpdate ? `
            <button type="button" id="btn-launcher-install-update" class="launcher-update-btn primary" ${checking ? "disabled" : ""}>
              ${downloadIcon}
              <span>${errMsg ? `Retry v${esc(info.latest_version)}` : `Update to v${esc(info.latest_version)}`}</span>
            </button>
          ` : ""}
          <button type="button" id="btn-launcher-check-updates" class="launcher-update-btn" ${checking ? "disabled" : ""}>
            ${refreshIcon}
            <span>${checking ? "Checking..." : "Check for Updates"}</span>
          </button>
        </div>
      </div>
    `;

    $("btn-launcher-check-updates")?.addEventListener("click", () => {
      updateDismissed = false;
      invoke?.("check_for_updates", { manual: true }).catch((err) => {
        showToast(String(err || "Update check failed."), true);
      });
    });

    $("btn-launcher-install-update")?.addEventListener("click", () => {
      invoke?.("install_update").catch((err) => {
        showToast(String(err || "Could not start update download."), true);
      });
    });
  }

  function openTasteModal() {
    const selected = new Set((state?.taste_seeds || []).map((s) => s.toLowerCase()));
    const starterSet = new Set(STARTER_GENRES.map((g) => g.toLowerCase()));
    const nameInput = $("taste-display-name");
    if (nameInput) nameInput.value = (state?.display_name || "").trim();
    const customInput = $("taste-custom-input");
    if (customInput) {
      const customSeeds = (state?.taste_seeds || []).filter((s) => !starterSet.has(String(s).toLowerCase()));
      customInput.value = customSeeds.join(", ");
    }
    const chipsEl = $("taste-genre-chips");
    chipsEl.innerHTML = STARTER_GENRES.map((g) => `
      <button type="button" class="mood-chip ${selected.has(g.toLowerCase()) ? "active" : ""}" data-taste-chip="${esc(g)}">${esc(g)}</button>
    `).join("");
    chipsEl.querySelectorAll("[data-taste-chip]").forEach((btn) => {
      btn.onclick = () => btn.classList.toggle("active");
    });
    $("modal-taste").classList.remove("hidden");
  }

  function clearLauncherRevealStaging() {
    if (launcherRevealTimer) {
      clearTimeout(launcherRevealTimer);
      launcherRevealTimer = null;
    }
    if (launcherStagingKeyHandler) {
      window.removeEventListener("keydown", launcherStagingKeyHandler);
      launcherStagingKeyHandler = null;
    }
  }

  function revealLauncherContent() {
    clearLauncherRevealStaging();
    const screen = $("launcher-screen");
    if (!screen || !launcherOpen) return;
    screen.classList.remove("launcher-staging");
    screen.classList.add("launcher-revealed");
  }

  function openLauncher(opts = {}) {
    clearLauncherRevealStaging();
    launcherOpen = true;
    launcherStep = "platform";
    const grid = $("launcher-grid");
    if (grid) grid.style.gridTemplateColumns = "";
    document.body.classList.add("launcher-open");
    syncLauncherThemeClass();

    const screen = $("launcher-screen");
    const reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    const immediate = Boolean(opts && opts.immediate) || reducedMotion;

    if (screen) {
      if (immediate) {
        screen.classList.remove("launcher-staging");
        screen.classList.add("launcher-revealed");
      } else {
        screen.classList.remove("launcher-revealed");
        screen.classList.add("launcher-staging");
      }
      screen.classList.remove("hidden");
    }

    renderLauncher();
    renderUpdateBanner();
    syncLiveThemesLazy(state?.theme_mode || "Ambient", state?.weather_region || "");
    requestAnimationFrame(() => {
      window.FreqWinterSnow?.rescan();
      window.FreqIslandLife?.rescan();
      window.FreqIslandLife?.onLauncherOpen?.();
    });

    if (!immediate) {
      launcherRevealTimer = setTimeout(() => {
        revealLauncherContent();
      }, 3000);
      launcherStagingKeyHandler = (e) => {
        if (e.key === "Enter" || e.key === " ") {
          revealLauncherContent();
        }
      };
      window.addEventListener("keydown", launcherStagingKeyHandler);
    }
  }

  function closeLauncher() {
    clearLauncherRevealStaging();
    clearGuideSpotlight();
    setTimeout(() => {
      if (state?.release_notes?.should_prompt && !releaseNotesShown && $("modal-backdrop").classList.contains("hidden")) {
        openReleaseNotesModal(true);
      }
    }, 350);
    launcherOpen = false;
    launcherResolved = true;
    launcherStep = "platform";
    const grid = $("launcher-grid");
    if (grid) grid.style.gridTemplateColumns = "";
    document.body.classList.remove("launcher-open");
    syncLauncherThemeClass();
    const screen = $("launcher-screen");
    if (screen) {
      screen.classList.remove("launcher-staging", "launcher-revealed");
      screen.classList.add("hidden");
    }
    renderUpdateBanner();
    syncLiveThemesLazy(state?.theme_mode || "Ambient", state?.weather_region || "");
    requestAnimationFrame(() => {
      window.FreqWinterSnow?.rescan();
      window.FreqIslandLife?.rescan();
    });
  }

  function renderLauncherThemePicker() {
    const wrap = $("launcher-theme-picker");
    if (!wrap || !state) return;
    const activeTheme = state.theme_mode || document.body.dataset.theme || "Ambient";
    const activeObj = STANDARD_THEMES.find((t) => t.id === activeTheme) || LIVE_THEMES.find((t) => t.id === activeTheme);
    const activeLabel = activeObj ? activeObj.label : activeTheme;

    // Color-coordinated order: Lights -> Warm/Red -> Amber/Orange -> Greens (light->dark) -> Blues (light->dark) -> Violet
    const LAUNCHER_SPECTRUM = [
      { id: "AppleMusic", dot: "#f8fafc" }, // Crisp White
      { id: "Light",      dot: "#e6dcc8" }, // Editorial Paper
      { id: "Sakura",     dot: "#f9a8d4" }, // Soft Blush
      { id: "Sunset",     dot: "#fb7185" }, // Coral Rose
      { id: "Crimson",    dot: "#be123c" }, // Deep Ruby
      { id: "FreqStudio", dot: "#f59e0b" }, // Analog Amber
      { id: "Kazaa",      dot: "#ea580c" }, // Flame Orange
      { id: "LimeWire",   dot: "#a3e635" }, // Bright Lime
      { id: "Forest",     dot: "#34d399" }, // Sage Green
      { id: "Spotify",    dot: "#1db954" }, // Emerald Green
      { id: "Oled",       dot: "#047857" }, // Deep OLED Green
      { id: "Nordic",     dot: "#2dd4bf" }, // Glacier Teal
      { id: "Ambient",    dot: "#38bdf8" }, // Electric Cyan
      { id: "Napster",    dot: "#2563eb" }, // Steel Blue
      { id: "Synthwave",  dot: "#c026d3" }  // Neon Violet
    ];

    const ordered = LAUNCHER_SPECTRUM
      .map((entry) => {
        const meta = STANDARD_THEMES.find((t) => t.id === entry.id);
        return meta ? { ...meta, dot: entry.dot } : null;
      })
      .filter(Boolean);

    wrap.innerHTML = `
      <div class="launcher-theme-head">
        <span class="launcher-theme-label">Theme</span>
        <span class="launcher-theme-current">${esc(activeLabel)}</span>
      </div>
      <div class="launcher-theme-row" role="radiogroup" aria-label="Choose FREQ theme">
        ${ordered.map((t) => {
          const isCur = t.id === activeTheme;
          return `
            <button
              type="button"
              class="launcher-theme-dot ${isCur ? "active" : ""}"
              role="radio"
              aria-checked="${isCur ? "true" : "false"}"
              aria-label="${esc(t.label)} — ${esc(t.mood)}"
              title="${esc(t.label)} · ${esc(t.mood)}"
              data-launcher-theme="${esc(t.id)}"
              style="background:${t.dot};"
            ></button>
          `;
        }).join("")}
      </div>
    `;

    wrap.querySelectorAll("[data-launcher-theme]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const chosen = btn.dataset.launcherTheme;
        if (!chosen) return;
        document.body.dataset.theme = chosen;
        if (state) {
          state.theme_mode = chosen;
          state.apply_theme_to_launcher = true;
        }
        syncLauncherThemeClass();
        syncLiveThemesLazy(chosen, state?.weather_region || "");
        if (typeof applyScrubColor === "function") applyScrubColor();
        renderLauncherThemePicker();
        invoke("update_settings", { patch: { theme_mode: chosen, apply_theme_to_launcher: true } });
      });
    });
  }

  function renderLauncher() {
    if (!state) return;
    $("launcher-version").textContent = `v${state.version}`;
    const launcherSub = $("launcher-sub");
    if (launcherSub) {
      const prefName = getPreferredUserName();
      launcherSub.textContent = prefName
        ? `Welcome back, ${prefName}`
        : "Choose a platform";
    }
    const chk = $("chk-remember-platform");
    if (chk) chk.checked = !!state.remember_platform;
    renderLauncherUpdateBar();
    renderLauncherExperience();
    renderLauncherThemePicker();
    if (launcherStep === "import") {
      renderLauncherImportPrompt();
      return;
    }
    const gridReset = $("launcher-grid");
    if (gridReset) gridReset.style.gridTemplateColumns = "";

    const ytUser = getPreferredUserName();
    const platforms = [
      {
        id: "YouTubeMusic",
        name: "YouTube Music",
        stateLabel: state.signed_in ? "Ready" : "Active",
        stateClass: "live",
        detail: state.signed_in ? (ytUser || "Signed in") : "Sign in or browse",
        accent: "#ff0033",
        status: "active",
        icon: `<svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor"><polygon points="9,6 19,12 9,18"/></svg>`
      },
      {
        id: "Spotify",
        name: "Spotify",
        stateLabel: state.spotify_signed_in ? "Connected" : "Beta",
        stateClass: state.spotify_signed_in ? "live" : "dev",
        detail: state.spotify_signed_in ? (state.spotify_account || "Signed in") : "Email sign-in",
        accent: "#1db954",
        status: "active",
        icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M5 9.5c4.5-1.5 10.5-1.2 14.5 1"/><path d="M6.5 13.5c3.5-1.1 8.2-.9 11.5.8"/><path d="M8 17.2c2.6-.7 6.1-.6 8.5.6"/></svg>`
      },
      {
        id: "AppleMusic",
        name: "Apple Music",
        stateLabel: "Coming soon",
        stateClass: "soon",
        detail: "",
        accent: "#fa243c",
        status: "soon",
        icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M12 3v10.55A4 4 0 1 0 14 17V7h4V3h-6z"/></svg>`
      },
      {
        id: "AmazonMusic",
        name: "Amazon Music",
        stateLabel: "Coming soon",
        stateClass: "soon",
        detail: "",
        accent: "#00a8e1",
        status: "soon",
        icon: `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 16c4.5 3 11.5 3 16 0"/><path d="M17 14.5l3 1.5-1.5 3"/><path d="M9 12V7l6-1.5V11"/></svg>`
      }
    ];

    const grid = $("launcher-grid");
    grid.innerHTML = platforms.map((p) => {
      const cardCls = p.status === "active"
        ? "active-platform"
        : p.status === "dev"
          ? "in-dev-platform"
          : "coming-soon";
      const chevron = p.status !== "soon"
        ? `<span class="platform-arrow" aria-hidden="true"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg></span>`
        : "";
      return `
      <button class="platform-card ${cardCls}" style="--plat-accent:${p.accent}" data-launch-plat="${p.id}">
        <div class="platform-icon">${p.icon}</div>
        <div class="platform-body">
          <div class="platform-name">${esc(p.name)}</div>
          <div class="platform-desc">
            <span class="platform-state ${p.stateClass}">${esc(p.stateLabel)}</span>
            ${p.detail ? `<span class="platform-state-sep" aria-hidden="true">·</span><span>${esc(p.detail)}</span>` : ""}
          </div>
        </div>
        ${chevron}
      </button>
    `;
    }).join("");

    grid.querySelectorAll("[data-launch-plat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const pid = btn.dataset.launchPlat;
        const remember = !!$("chk-remember-platform")?.checked;
        if (pid === "YouTubeMusic") {
          invoke("set_active_platform", { platform: "YouTubeMusic" }).catch(() => {});
          if (!state.playlist_import_onboarding_done) {
            launcherStep = "import";
            invoke("update_settings", { patch: { remember_platform: remember } });
            renderLauncherImportPrompt();
            return;
          }
          invoke("update_settings", { patch: { remember_platform: remember } });
          closeLauncher();
          if (state.signed_in) {
            invoke("bootstrap_profile");
          } else {
            openAccountModal();
          }
        } else if (pid === "Spotify") {
          invoke("update_settings", { patch: { remember_platform: remember } });
          invoke("set_active_platform", { platform: "Spotify" }).catch(() => {});
          if (state.spotify_signed_in) {
            closeLauncher();
          } else {
            openSpotifyModal({ fromLauncher: true });
          }
        } else {
          showToast(`${pid.replace(/([A-Z])/g, " $1").trim()} integration is coming soon!`, false);
        }
      });
    });
  }

  function renderLauncherImportPrompt() {
    const grid = $("launcher-grid");
    if (!grid) return;
    $("launcher-experience")?.classList.add("hidden");
    grid.style.gridTemplateColumns = "1fr";
    grid.innerHTML = `
      <div class="launcher-import-step">
        <h2>Import Your Playlists?</h2>
        <p>Moving from another music app? FREQ can match your songs on YouTube and save your playlists directly to your connected YouTube Google account for free.</p>
        <div class="import-source-pills">
          <span class="import-source-pill"><span class="import-source-dot" style="background:#1db954"></span>Spotify</span>
          <span class="import-source-pill"><span class="import-source-dot" style="background:#fa243c"></span>Apple Music</span>
          <span class="import-source-pill"><span class="import-source-dot" style="background:#d51007"></span>Last.fm</span>
        </div>
        <div class="launcher-import-actions">
          <button id="btn-onboard-import-yes" class="btn-primary">Yes, Import Playlists</button>
          <button id="btn-onboard-import-no" class="btn-secondary">No, Skip for Now</button>
        </div>
      </div>
    `;
    $("btn-onboard-import-yes").onclick = () => {
      launcherStep = "platform";
      grid.style.gridTemplateColumns = "";
      closeLauncher();
      if (state.signed_in) {
        invoke("bootstrap_profile");
        openPlaylistImportModal("Csv");
      } else {
        openPlaylistImportModal("Csv");
        showToast("Tip: Connect your YouTube Google account in Settings when you're ready to save playlists to YouTube.", false);
      }
    };
    $("btn-onboard-import-no").onclick = () => {
      grid.style.gridTemplateColumns = "";
      invoke("dismiss_import_onboarding");
      closeLauncher();
      if (state.signed_in) {
        invoke("bootstrap_profile");
      } else {
        openAccountModal();
      }
    };
  }

  function renderTopAndSidebar() {
    if (!state) return;
    const activeTheme = state.theme_mode || "Ambient";
    document.body.dataset.theme = activeTheme;
    document.body.dataset.experience = getExperienceLevel();
    syncLauncherThemeClass();
    recordRetroThemeVisit(activeTheme, false);
    applyUniversalFont(state.ui_font || "");
    applyCustomScrubColor(state.custom_scrub_color || "");
    const activeWeatherRegion = state.weather_region || "";
    syncLiveThemesLazy(activeTheme, activeWeatherRegion);
    $("app-version").textContent = `v${state.version}`;
    const curT = currentTrack();
    const curVidNow = curT?.video_id || "";
    if (curVidNow && curVidNow !== lastSeenTrackVid) {
      if (lastSeenTrackVid !== "" && activeTab !== "nowplaying") {
        nowPlayingGlow = true;
      }
      lastSeenTrackVid = curVidNow;
    }
    if (activeTab === "nowplaying") {
      nowPlayingGlow = false;
    }
    document.body.classList.toggle("np-tab-active", activeTab === "nowplaying");
    const npNavBtn = document.querySelector('.nav-item[data-tab="nowplaying"]');
    if (npNavBtn) {
      npNavBtn.classList.toggle("np-glow", nowPlayingGlow && activeTab !== "nowplaying");
    }

    const spotifyMode = isSpotifyMode();
    if (lastActivePlatform && lastActivePlatform !== (state.active_platform || "YouTubeMusic")) {
      if (!spotifyMode) {
        spStopPlayback();
      }
      if (activeTab === "collection") {
        collectionView = null;
        activeTab = "home";
      }
    }
    lastActivePlatform = state.active_platform || "YouTubeMusic";

    const searchInp = $("search-input");
    if (searchInp) {
      searchInp.placeholder = spotifyMode
        ? "Search your Spotify playlists & tracks..."
        : "Search songs, albums, artists, podcasts";
    }

    const fullyConnected = spotifyMode
      ? !!state.spotify_signed_in
      : (state.signed_in && state.yt_session_connected);
    const dot = $("status-dot");
    const accBtn = $("btn-account");
    if (spotifyMode) {
      dot.className = "status-dot " + (state.spotify_signed_in ? "connected" : "");
      accBtn.className = "account-pill" + (state.spotify_signed_in ? "" : " disconnected");
      $("account-label").textContent = state.spotify_signed_in
        ? `Spotify · ${state.spotify_account || getPreferredUserName() || "Connected"}`
        : "Sign in to Spotify";
    } else {
      dot.className = "status-dot " + (fullyConnected ? "connected" : state.signed_in ? "partial" : "");
      accBtn.className = "account-pill" + (state.signed_in ? "" : " disconnected");
      $("account-label").textContent = fullyConnected
        ? (getPreferredUserName() || "Connected")
        : state.signed_in
          ? "Finish Setup"
          : "Connect Account";
    }
    window.FreqAchievements?.renderNameplateFlair?.(getMergedUnlockedAchievements(), state);

    const sidebarTab = activeTab === "artist-info"
      ? (artistInfoReturn.tab || "stats")
      : activeTab === "collection"
        ? (collectionView?.returnTab || "library")
        : activeTab;
    document.querySelectorAll(".nav-item").forEach((btn) => {
      if (btn.dataset.tab === "explore") {
        btn.classList.toggle("active", sidebarTab === "explore" && (isSpotifyMode() || exploreSubMode === "feed"));
      } else {
        btn.classList.toggle("active", btn.dataset.tab === sidebarTab);
      }
    });
    const exploreGroup = $("nav-explore-group");
    if (exploreGroup) {
      const spMode = isSpotifyMode();
      exploreGroup.classList.toggle("spotify-hidden-sub", spMode);
      if (!spMode && sidebarTab === "explore" && (exploreSubMode === "orbit" || exploreSubMode === "iceberg")) {
        exploreDropdownOpen = true;
      }
      exploreGroup.classList.toggle("is-open", !spMode && exploreDropdownOpen);
      const chevBtn = $("btn-explore-dropdown-toggle");
      if (chevBtn) chevBtn.setAttribute("aria-expanded", String(!spMode && exploreDropdownOpen));
      exploreGroup.querySelectorAll(".nav-subitem").forEach((subBtn) => {
        const isSubActive = !spMode && sidebarTab === "explore" && subBtn.dataset.exploreNav === exploreSubMode;
        subBtn.classList.toggle("active", isSubActive);
      });
    }

    const plWrap = $("sidebar-playlists");
    const currentOriginTab = (activeTab === "collection" && collectionView?.returnTab)
      ? collectionView.returnTab
      : (activeTab === "artist-info" ? (artistInfoReturn.tab || "home") : activeTab);
    const sbBrowseKey = activeTab === "collection" ? `${collectionView?.kind || ""}:${collectionView?.id || ""}` : "";
    const sbFoldersSig = (state.playlist_folders || []).map((f) => `${f.id}:${f.name}:${(f.playlist_ids || []).join(",")}`).join("|");
    const sbPlsSig = spotifyMode
      ? (state.spotify_playlists || []).map((p) => `${p.id}:${p.title}:${p.tracks?.length || 0}`).join("|")
      : (state.playlists || []).map((p) => `${p.id}:${p.title}:${p.item_count}`).join("|");
    const sbFullSig = `${spotifyMode ? "sp" : "yt"}|${currentOriginTab}|${sbBrowseKey}|${spotifyMode ? spActivePlaylistId : (state.selected_playlist_id || "")}|${spotifyMode ? (state.spotify_liked_tracks?.length || 0) : (state.liked_tracks?.length || 0)}|${selectedFolderId || ""}|${Array.from(collapsedFolderIds).sort().join(",")}|${Array.from(newlyCreatedPlaylistIds).sort().join(",")}|${sbFoldersSig}|${sbPlsSig}`;
    if (plWrap && plWrap.dataset.sbSig === sbFullSig) {
      return;
    }
    if (plWrap) {
      plWrap.dataset.sbSig = sbFullSig;
    }

    // ISOLATED SPOTIFY SIDEBAR — Zero YouTube playlists, folders, or YouTube Liked Music
    if (spotifyMode) {
      const spLiked = state.spotify_liked_tracks || [];
      const spPlaylists = state.spotify_playlists || [];
      const browsingSpLiked = activeTab === "collection" && collectionView?.kind === "sp_liked";
      let spHtml = `
        <button class="pl-row ${browsingSpLiked ? "active" : ""}" id="sb-sp-liked">
          <div class="pl-title">Liked Songs</div>
          <div class="pl-sub">Spotify • ${spLiked.length} ${spLiked.length === 1 ? "track" : "tracks"}</div>
        </button>
        <button class="pl-row" id="sb-sp-import" style="border:1px dashed rgba(29,185,84,0.38);margin-bottom:6px">
          <div class="pl-title" style="color:#4ade80">+ Import Spotify Playlist</div>
          <div class="pl-sub">From a previous Spotify account</div>
        </button>
      `;
      for (const pl of spPlaylists) {
        const isAct = (activeTab === "collection" && collectionView?.kind === "sp_playlist" && collectionView?.id === pl.id)
          || (activeTab !== "collection" && spActivePlaylistId === pl.id);
        const count = Array.isArray(pl.tracks) ? pl.tracks.length : 0;
        spHtml += `
          <button class="pl-row ${isAct ? "active" : ""}" data-sp-pl-id="${esc(pl.id)}" title="Click to browse this Spotify playlist">
            <div class="pl-title">${esc(pl.title)}</div>
            <div class="pl-sub">Spotify Playlist • ${count} ${count === 1 ? "track" : "tracks"}</div>
          </button>
        `;
      }
      if (!spPlaylists.length) {
        spHtml += `<div style="padding:8px 10px;font-size:11.5px;color:var(--text-muted);line-height:1.5">Import a playlist from your previous Spotify account to populate your sidebar.</div>`;
      }
      plWrap.innerHTML = spHtml;

      $("sb-sp-liked")?.addEventListener("click", () => openSpotifyLikedView(currentOriginTab || "library"));
      $("sb-sp-import")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
      plWrap.querySelectorAll("[data-sp-pl-id]").forEach((btn) => {
        btn.addEventListener("click", () => openSpotifyPlaylistView(btn.dataset.spPlId, currentOriginTab || "library"));
      });
      return;
    }

    // Sidebar playlists & playlist folders (YouTube Music mode)
    const browsingLiked = activeTab === "collection" && collectionView?.kind === "liked";
    const browsingSuggested = activeTab === "collection" && collectionView?.kind === "suggested";
    const folders = Array.isArray(state.playlist_folders) ? state.playlist_folders : [];
    const plById = new Map((state.playlists || []).map((p) => [p.id, p]));
    const assignedPlIds = new Set();
    for (const f of folders) {
      for (const pid of (f.playlist_ids || [])) {
        if (plById.has(pid)) assignedPlIds.add(pid);
      }
    }

    const renderPlBtn = (pl) => {
      const isBrowsing = activeTab === "collection" && collectionView?.kind === "playlist" && collectionView?.id === pl.id;
      const isAct = isBrowsing || (activeTab !== "collection" && state.selected_playlist_id === pl.id);
      const isFresh = newlyCreatedPlaylistIds.has(pl.id);
      return `
        <button class="pl-row ${isAct ? "active" : ""} ${isFresh ? "pl-new-glow" : ""}" data-pl-id="${esc(pl.id)}" data-pl-title="${esc(pl.title)}" title="Click to browse · Right-click to rename, organize, or play">
          <div class="pl-title">${esc(pl.title)}</div>
          <div class="pl-sub">Playlist • ${pl.item_count} items</div>
        </button>
      `;
    };

    let html = `
      <button class="pl-row ${browsingLiked ? "active" : ""}" id="sb-liked">
        <div class="pl-title">Liked Music</div>
        <div class="pl-sub">Auto playlist • ${state.liked_tracks.length} tracks</div>
      </button>
      <button class="pl-row ${browsingSuggested ? "active" : ""}" id="sb-suggested">
        <div class="pl-title">Suggested Mix</div>
        <div class="pl-sub">Auto playlist</div>
      </button>
    `;

    for (const folder of folders) {
      const isCollapsed = collapsedFolderIds.has(folder.id);
      const isSel = selectedFolderId === folder.id;
      const folderPls = (folder.playlist_ids || []).map((id) => plById.get(id)).filter(Boolean);
      html += `
        <div class="sb-folder-group">
          <div class="sb-folder-head ${isSel ? "active" : ""}" data-folder-toggle="${esc(folder.id)}" role="button" tabindex="0" title="Click to expand/collapse · Press Delete when selected to remove folder">
            <span class="sb-folder-left">
              <span style="opacity:.7;font-size:10px">${isCollapsed ? "▸" : "▾"}</span>
              <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>
              <span class="sb-folder-name">${esc(folder.name)}</span>
            </span>
            <button type="button" class="sb-folder-del" data-folder-del="${esc(folder.id)}" title="Delete folder (playlists remain in your library)" aria-label="Delete folder ${esc(folder.name)}">✕</button>
          </div>
          ${isCollapsed ? "" : `
            <div class="sb-folder-items">
              ${folderPls.length ? folderPls.map(renderPlBtn).join("") : `<div class="sb-folder-empty">Right-click a playlist to move it here</div>`}
            </div>
          `}
        </div>
      `;
    }

    for (const pl of state.playlists) {
      if (assignedPlIds.has(pl.id)) continue;
      html += renderPlBtn(pl);
    }
    plWrap.innerHTML = html;

    $("sb-liked")?.addEventListener("click", () => {
      openLikedView(currentOriginTab || "library");
    });
    $("sb-suggested")?.addEventListener("click", () => {
      const t = currentTrack();
      const seed = t?.artist ? resolveTrackArtist(t.artist, t.title).artist : ((state.taste_seeds && state.taste_seeds[0]) || "Synthwave");
      openGenreView(`Suggested (${seed})`, `${seed} official audio`, currentOriginTab || "library", "AUTO PLAYLIST", "suggested");
    });
    plWrap.querySelectorAll("[data-folder-toggle]").forEach((el) => {
      el.addEventListener("click", (e) => {
        if (e.target.closest("[data-folder-del]")) return;
        const fid = el.dataset.folderToggle;
        selectedFolderId = fid;
        if (collapsedFolderIds.has(fid)) collapsedFolderIds.delete(fid);
        else collapsedFolderIds.add(fid);
        renderTopAndSidebar();
      });
    });
    plWrap.querySelectorAll("[data-folder-del]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const fid = btn.dataset.folderDel;
        if (selectedFolderId === fid) selectedFolderId = null;
        invoke?.("delete_playlist_folder", { folderId: fid });
      });
    });
    plWrap.querySelectorAll("[data-pl-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        hidePlaylistContextMenu();
        selectedFolderId = null;
        if (newlyCreatedPlaylistIds.has(btn.dataset.plId)) {
          newlyCreatedPlaylistIds.delete(btn.dataset.plId);
        }
        openPlaylistView(btn.dataset.plId, btn.dataset.plTitle, currentOriginTab || "library");
      });
      btn.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        e.stopPropagation();
        openPlaylistContextMenu(e.clientX, e.clientY, btn.dataset.plId, btn.dataset.plTitle);
      });
    });
  }

  let lastTransportTrackSig = "";
  let lastTransportPlayingSig = null;

  function renderTransport() {
    if (!state) return;
    const spotifyMode = isSpotifyMode();
    const t = currentTrack();
    const hasTrack = Boolean(t && (t.video_id || t.title));
    const bar = $("transport-bar");
    if (bar) bar.classList.toggle("is-empty", !hasTrack);

    const disableIfEmpty = ["btn-prev", "btn-play", "btn-next", "btn-dislike", "btn-like"];
    for (const id of disableIfEmpty) {
      const el = $(id);
      if (el) el.disabled = !hasTrack;
    }
    const scrubEl = $("scrub-bar");
    if (scrubEl) scrubEl.setAttribute("tabindex", hasTrack ? "0" : "-1");
    const miniNp = $("mini-now-playing");
    if (miniNp) {
      miniNp.setAttribute("tabindex", hasTrack ? "0" : "-1");
      miniNp.title = hasTrack ? "Open Lyrics" : (spotifyMode ? "Import a Spotify playlist or pick a song to start listening" : "Search or pick a song to start listening");
    }

    const videoAudioActive = isNpVideoAudioActive();
    const posSec = spotifyMode
      ? spPos
      : (videoAudioActive && npVideoIframePos !== null ? npVideoIframePos : state.position_sec);
    const isPlayingNow = spotifyMode
      ? spPlaying
      : (videoAudioActive ? npVideoIframePlaying : state.is_playing);
    const shuffleOn = spotifyMode ? spShuffle : !!state.shuffle;
    const repeatOn = spotifyMode ? spRepeatOne : !!state.repeat_one;

    if (hasTrack) {
      const dur = Math.max(1, (spotifyMode ? (spDur || t.duration_sec) : t.duration_sec) || 1);
      const pct = Math.min(100, Math.max(0, (posSec / dur) * 100));
      $("scrub-fill").style.width = `${pct}%`;
      $("time-display").textContent = `${fmtTime(posSec)} / ${fmtTime(dur)}`;
      if (lastTransportPlayingSig !== isPlayingNow) {
        lastTransportPlayingSig = isPlayingNow;
        $("play-icon").innerHTML = isPlayingNow
          ? `<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>`
          : `<polygon points="7,5 19,12 7,19"/>`;
      }
      updateNpVideoOverlayState(isPlayingNow);
      const disp = formatTrackDisplay(t);
      const trackSig = `${spotifyMode ? "sp" : "yt"}|${t.id || ""}|${t.video_id || ""}|${disp.title}|${disp.artist}|${t.album || ""}|${t.thumbnail_url || ""}`;
      if (lastTransportTrackSig !== trackSig) {
        lastTransportTrackSig = trackSig;
        $("mini-art").innerHTML = artHtml(t.thumbnail_url, disp.title, false);
        $("mini-title").textContent = disp.title;
        $("mini-sub").innerHTML = formatTrackSubHtml(t);
      }
    } else {
      $("scrub-fill").style.width = "0%";
      $("time-display").textContent = "0:00 / 0:00";
      if (lastTransportPlayingSig !== false) {
        lastTransportPlayingSig = false;
        $("play-icon").innerHTML = `<polygon points="7,5 19,12 7,19"/>`;
      }
      const emptySig = spotifyMode ? "__empty_sp__" : "__empty_yt__";
      if (lastTransportTrackSig !== emptySig) {
        lastTransportTrackSig = emptySig;
        $("mini-art").innerHTML = "";
        $("mini-title").textContent = "";
        $("mini-sub").textContent = spotifyMode
          ? "Import a Spotify playlist or pick a song to start listening"
          : "Search or pick a song to start listening";
      }
      if (stageOpen) closeLyricsStage();
    }
    syncHomeWelcomeLive(hasTrack ? t : null, posSec, isPlayingNow, spotifyMode);
    syncDiscordStreamFromTransport(hasTrack, hasTrack ? t : null, isPlayingNow);
    renderDiscordStreamButton();

    const volVal = discordStream.enabled ? discordStream.botVol : (state.volume ?? 0.75);
    spSyncVolume(discordStream.enabled ? 0 : volVal);
    if (activeTab === "nowplaying" && npMediaTab === "video" && $("np-yt-iframe")) {
      syncNpVideoVolume(volVal);
    }
    if (!isDraggingVolume) {
      $("vol-slider").value = String(volVal);
    }
    const volPctEl = $("vol-pct");
    if (volPctEl) {
      volPctEl.textContent = `${Math.round(volVal * 100)}%`;
    }
    const muteBtn = $("btn-mute");
    const volIcon = $("vol-icon");
    if (muteBtn && volIcon) {
      const isMuted = volVal <= 0.005;
      muteBtn.classList.toggle("muted", isMuted);
      volIcon.innerHTML = isMuted
        ? `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>`
        : `<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>`;
    }
    $("btn-shuffle").classList.toggle("active", shuffleOn);
    $("btn-repeat").classList.toggle("active", repeatOn);
    const lyricsBtn = $("btn-lyrics-stage");
    if (lyricsBtn) {
      lyricsBtn.disabled = !hasTrack && !stageOpen;
      lyricsBtn.classList.toggle("active", stageOpen);
      if (stageOpen) {
        lyricsBtn.innerHTML = `<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h5v-6h4v6h5V9.5"/></svg><span>Home</span>`;
        lyricsBtn.title = "Return to Home";
        lyricsBtn.setAttribute("aria-label", "Return to Home");
      } else {
        lyricsBtn.textContent = "Lyrics";
        lyricsBtn.title = hasTrack ? "Open Lyrics" : "Play a track to open Lyrics";
        lyricsBtn.setAttribute("aria-label", "Open Lyrics");
      }
    }
  }

  let collectionEditMode = false;

  function buildPlaylistArtwork(tracks, fallbackCover = "") {
    const list = Array.isArray(tracks) ? tracks : [];
    const thumbs = [];
    const seenUrls = new Set();
    const seenArtists = new Set();

    const pushUrl = (url, artistKey) => {
      const u = String(url || "").trim();
      if (!u || seenUrls.has(u)) return false;
      if (artistKey && seenArtists.has(artistKey)) return false;
      seenUrls.add(u);
      if (artistKey) seenArtists.add(artistKey);
      thumbs.push(u);
      return true;
    };

    // Pass 1: sample evenly across the playlist so up to 4 distinct artists represent the whole playlist
    if (list.length > 0) {
      const step = list.length > 8 ? Math.max(1, Math.floor(list.length / 8)) : 1;
      for (let i = 0; i < list.length && thumbs.length < 4; i += step) {
        const t = list[i];
        const aKey = cleanArtist(t?.artist || "").toLowerCase();
        pushUrl(t?.thumbnail_url, aKey || `__idx_${i}`);
      }
      for (let i = 0; i < list.length && thumbs.length < 4; i++) {
        const t = list[i];
        const aKey = cleanArtist(t?.artist || "").toLowerCase();
        pushUrl(t?.thumbnail_url, aKey || `__idx2_${i}`);
      }
      // Pass 2: if fewer than 4 distinct-artist thumbs exist, fill with remaining unique artwork URLs
      for (let i = 0; i < list.length && thumbs.length < 4; i++) {
        pushUrl(list[i]?.thumbnail_url, "");
      }
    }

    if (thumbs.length >= 4) {
      return { collage: thumbs.slice(0, 4), thumb: thumbs[0] };
    }
    if (thumbs.length >= 2) {
      return { collage: thumbs.slice(0, 2), thumb: thumbs[0] };
    }
    if (thumbs.length === 1) {
      return { collage: null, thumb: thumbs[0] };
    }
    return { collage: null, thumb: String(fallbackCover || "").trim() };
  }

  function renderCard(item, opts = {}) {
    const circular = !!opts.circular;
    const active = !!opts.active;
    const badge = opts.badge ? `<span class="card-badge">${esc(opts.badge)}</span>` : "";
    const collageImg = (u) => {
      const cleanU = safeImageUrl(u);
      if (!cleanU) return "";
      const cropCls = isYouTubeLetterboxThumb(cleanU) ? ` class="yt-letterbox-crop"` : "";
      return `<img src="${esc(cleanU)}"${cropCls} alt="" loading="lazy" />`;
    };
    const collage = !circular && Array.isArray(item.collage) && item.collage.length >= 4
      ? `<div class="card-collage">${item.collage.slice(0, 4).map(collageImg).join("")}</div>`
      : !circular && Array.isArray(item.collage) && item.collage.length >= 2
        ? `<div class="card-collage split-2">${item.collage.slice(0, 2).map(collageImg).join("")}</div>`
        : null;
    const mixStrip = !circular && item.mixTag
      ? `<div class="card-mix-strip"><span class="card-mix-label">${esc(item.mixTag)}</span></div>`
      : "";
    const cardAction = opts.cardAction || "";
    return `
      <div class="media-card ${circular ? "circular" : ""} ${active ? "active" : ""}" ${opts.attrs || ""}>
        <div class="card-art-wrap">
          ${collage || artHtml(item.thumb, item.title, circular)}
          ${mixStrip}
          ${badge}
          ${cardAction}
          <div class="card-play-overlay">
            <div class="card-play-circle">
              <svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><polygon points="8,5 19,12 8,19"/></svg>
            </div>
          </div>
        </div>
        <div class="card-title">${esc(item.title)}</div>
        <div class="card-sub">${esc(item.sub)}</div>
      </div>
    `;
  }

  let exploreShowAllArtists = false;
  let exploreShowAllReleases = false;
  let exploreGenreFilter = "All";
  const exploreGenreTracksCache = {};
  const exploreGenreLoading = {};

  function genreFamilyForLabel(raw) {
    const g = String(raw || "").trim().toLowerCase();
    if (!g) return null;
    if (
      g.includes("podcast") || g.includes("audiobook") || g.includes("talk show") ||
      g.includes("episode") || g.includes("joe rogan") || g.includes("lex fridman") || g.includes("huberman")
    ) return "podcast";
    if (
      g.includes("hip-hop") || g.includes("hip hop") || g.includes("hiphop") ||
      /\brap\b/.test(g) || g.includes("trap") || g.includes("boom bap") ||
      g.includes("drill") || g.includes("phonk") || g.includes("grime") ||
      g.includes("kendrick") || g.includes("j. cole") || g.includes("j cole") ||
      g.includes("denzel curry") || g.includes("freddie gibbs") || g.includes("run the jewels") ||
      g.includes("pusha t") || g.includes("mf doom") || g.includes("joey bada") ||
      g.includes("vince staples") || g.includes("travis scott") || g.includes("metro boomin") ||
      g.includes("playboi carti") || g.includes("21 savage") || g.includes("outkast") ||
      g.includes("wu-tang") || g.includes("mobb deep") || g.includes("eminem") ||
      g.includes("drake") || g.includes("mac miller") || g.includes("tyler, the creator") ||
      g.includes("westside gunn") || g.includes("nas ") || g === "nas" || g === "jid" || g.includes("jid ")
    ) return "hiphop";
    if (
      g.includes("metal") || g.includes("deathcore") || g.includes("metalcore") ||
      g.includes("djent") || g.includes("grindcore") || g.includes("thrash") ||
      g.includes("post-hardcore") || g.includes("hardcore punk") || g.includes("sludge") ||
      g.includes("veil of maya") || g.includes("lorna shore") || g.includes("knocked loose") ||
      g.includes("spiritbox") || g.includes("architects") || g.includes("periphery") ||
      g.includes("meshuggah") || g.includes("gojira") || g.includes("cannibal corpse") ||
      g.includes("slipknot") || g.includes("deftones") || g.includes("bring me the horizon") ||
      g.includes("erra") || g.includes("polaris") || g.includes("invent animate") ||
      g.includes("whitechapel") || g.includes("slaughter to prevail") || g.includes("lamb of god") ||
      g.includes("killswitch") || g.includes("mastodon") || g.includes("opeth") || g.includes("august burns red")
    ) return "metal";
    if (
      g.includes("hardstyle") || g.includes("rawstyle") || g.includes("frenchcore") ||
      g.includes("uptempo") || g.includes("gabber") || g.includes("hardcore techno") ||
      g.includes("happy hardcore") || g.includes("hard trance") || g.includes("headhunterz") ||
      g.includes("sub zero project") || g.includes("dr. peacock") || g.includes("sefa") ||
      g.includes("wildstylez") || g.includes("brennan heart") || g.includes("da tweekaz") ||
      g.includes("angerfist") || g.includes("phuture noize") || g.includes("rebelion")
    ) return "electronic_hard";
    if (
      g.includes("drum & bass") || g.includes("drum and bass") || /\bdnb\b/.test(g) ||
      g.includes("d&b") || g.includes("jungle") || g.includes("neurofunk") ||
      g.includes("dubstep") || g.includes("riddim") || g.includes("bass music") ||
      g.includes("uk garage") || g.includes("breakbeat") || g.includes("pendulum") ||
      g.includes("chase & status") || g.includes("sub focus") || g.includes("dimension") ||
      g.includes("wilkinson") || g.includes("noisia") || g.includes("netsky") ||
      g.includes("hybrid minds") || g.includes("camo & krooked") || g.includes("skrillex") ||
      g.includes("subtronics") || g.includes("excision") || g.includes("illenium")
    ) return "electronic_bass";
    if (
      g.includes("synthwave") || g.includes("retrowave") || g.includes("darkwave") ||
      g.includes("vaporwave") || g.includes("outrun") || g.includes("cyber-noir") ||
      g.includes("dreamwave") || g.includes("synthpop") || g.includes("chillwave") ||
      g.includes("the midnight") || g.includes("fm-84") || g.includes("timecop1983") ||
      g.includes("gunship") || g.includes("perturbator") || g.includes("carpenter brut") ||
      g.includes("kavinsky") || g.includes("chromatics") || g.includes("nora vance") ||
      g.includes("sable coast") || g.includes("mireille")
    ) return "synthwave";
    if (
      g.includes("house") || g.includes("techno") || g.includes("trance") ||
      /\bedm\b/.test(g) || g.includes("electro") || g.includes("electronic") ||
      g.includes("deadmau5") || g.includes("eric prydz") || g.includes("fred again") ||
      g.includes("disclosure") || g.includes("four tet") || g.includes("bicep") ||
      g.includes("lane 8") || g.includes("daft punk") || g.includes("justice") ||
      g.includes("rufus du sol") || g.includes("charlotte de witte") || g.includes("anyma")
    ) return "electronic_club";
    if (
      g.includes("r&b") || g.includes("rnb") || g.includes("soul") || g.includes("funk") ||
      g.includes("motown") || g.includes("frank ocean") || /\bsza\b/.test(g) ||
      g.includes("the weeknd") || g.includes("brent faiyaz") || g.includes("daniel caesar") ||
      g.includes("steve lacy") || g.includes("anderson .paak") || g.includes("thundercat") ||
      g.includes("kaytranada") || g.includes("kali uchis") || g.includes("erykah badu")
    ) return "rnb_soul";
    if (
      g.includes("country") || g.includes("americana") || g.includes("bluegrass") ||
      g.includes("zach bryan") || g.includes("tyler childers") || g.includes("sturgill simpson") ||
      g.includes("chris stapleton") || g.includes("billy strings") || g.includes("johnny cash")
    ) return "country_folk";
    if (
      g.includes("jazz") || g.includes("classical") || g.includes("orchestral") ||
      g.includes("blues") || g.includes("bossa nova") || g.includes("miles davis") ||
      g.includes("john coltrane") || g.includes("kamasi washington") || g.includes("badbadnotgood") ||
      g.includes("robert glasper") || g.includes("yussef dayes")
    ) return "jazz_classical";
    if (
      g.includes("ambient") || g.includes("lo-fi") || g.includes("lofi") || g.includes("chill") ||
      g.includes("downtempo") || g.includes("neoclassical") || g.includes("instrumental") ||
      g.includes("acoustic") || g.includes("tycho") || g.includes("haldor") ||
      g.includes("olafur arnalds") || g.includes("ólafur arnalds") || g.includes("nils frahm") ||
      g.includes("boards of canada") || g.includes("bonobo") || g.includes("nujabes")
    ) return "chill_ambient";
    if (
      g.includes("indie") || g.includes("rock") || g.includes("shoegaze") ||
      g.includes("dream pop") || g.includes("punk") || g.includes("grunge") ||
      g.includes("alternative") || g.includes("folk") || g.includes("kairo") ||
      g.includes("linden park") || g.includes("beach house") || g.includes("tame impala") ||
      g.includes("arctic monkeys") || g.includes("radiohead") || g.includes("slowdive") ||
      g.includes("bon iver") || g.includes("fleet foxes") || g.includes("phoebe bridgers") ||
      g.includes("men i trust") || g.includes("khruangbin")
    ) return "rock_indie";
    if (
      g.includes("pop") || g.includes("k-pop") || g.includes("j-pop") ||
      g.includes("dua lipa") || g.includes("charli xcx") || g.includes("billie eilish") ||
      g.includes("taylor swift") || g.includes("magdalena bay") || g.includes("lorde") ||
      g.includes("chappell roan") || g.includes("olivia rodrigo")
    ) return "pop";
    return null;
  }

  function artistGenresFromHistory(artistName) {
    const target = cleanArtist(artistName || "").toLowerCase();
    if (!target) return [];
    const out = [];
    const seen = new Set();
    const pushG = (raw) => {
      const s = String(raw || "").trim();
      if (!s || /^youtube music$|^music$|^unknown$/i.test(s)) return;
      const k = s.toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        out.push(s);
      }
    };
    for (const s of (state?.scrobbles || [])) {
      if (cleanArtist(s?.artist || "").toLowerCase() === target && Array.isArray(s.genres)) {
        for (const g of s.genres) pushG(g);
      }
    }
    for (const a of (state?.subscribed_artists || [])) {
      if (cleanArtist(a?.name || "").toLowerCase() === target && a?.genre) pushG(a.genre);
    }
    for (const r of (state?.fresh_releases || [])) {
      if (cleanArtist(r?.artist || "").toLowerCase() === target && r?.genre) pushG(r.genre);
    }
    return out;
  }

  function resolveArtistGenresRecursive(artistName, maxDepth = 2) {
    const seed = cleanArtist(artistName || "").toLowerCase();
    if (!seed) return [];
    const direct = artistGenresFromHistory(artistName);
    if (direct.length) return direct;

    // Walk similar_to_shelves recursively up to maxDepth to inherit verified scene peer genres
    const simShelves = (state?.home && state.home.similar_to_shelves) || [];
    const visited = new Set([seed]);
    let frontier = new Set([seed]);
    const gathered = [];
    const seenG = new Set();
    for (let depth = 0; depth < maxDepth && frontier.size; depth++) {
      const next = new Set();
      for (const shelf of simShelves) {
        const headingClean = cleanArtist(String(shelf.heading || "").replace(/^similar to\s+/i, "")).toLowerCase();
        const items = shelf.items || [];
        const peerKeys = items.map((it) => cleanArtist(it.title || "").toLowerCase()).filter(Boolean);
        const shelfMatchesFrontier = (headingClean && frontier.has(headingClean)) || peerKeys.some((pk) => frontier.has(pk));
        if (!shelfMatchesFrontier) continue;

        const candidates = [headingClean, ...peerKeys].filter(Boolean);
        for (const cand of candidates) {
          if (visited.has(cand)) continue;
          visited.add(cand);
          next.add(cand);
          for (const g of artistGenresFromHistory(cand)) {
            const gk = g.toLowerCase();
            if (!seenG.has(gk)) {
              seenG.add(gk);
              gathered.push(g);
            }
          }
        }
      }
      frontier = next;
    }
    return gathered;
  }

  function genreTagMatchesStrictJS(tag, needleLow, activeFamily) {
    const g = String(tag || "").trim().toLowerCase();
    if (!g || !needleLow) return false;
    if (activeFamily) {
      const gf = genreFamilyForLabel(g);
      if (gf && gf !== activeFamily) return false;
    }
    if (g === needleLow) return true;
    if (` ${g} `.includes(` ${needleLow} `)) return true;
    const gTokens = g.split(/[^a-z0-9]+/).filter(Boolean);
    const tTokens = needleLow.split(/[^a-z0-9]+/).filter(Boolean);
    if (tTokens.length && gTokens.length >= tTokens.length) {
      for (let i = 0; i <= gTokens.length - tTokens.length; i++) {
        let allEq = true;
        for (let j = 0; j < tTokens.length; j++) {
          if (gTokens[i + j] !== tTokens[j]) { allEq = false; break; }
        }
        if (allEq) return true;
      }
    }
    return false;
  }

  function itemMatchesExploreGenre(metaParts, artistName, activeGenre, activeFamily) {
    if (!activeGenre || activeGenre === "All") return true;
    const rawNeedle = activeGenre.trim().toLowerCase().replace(/\s+(genre\s+mix|mix|radio|essentials)$/i, "");
    const parts = (metaParts || []).map((p) => String(p || "").trim()).filter(Boolean);
    const artistKnown = artistName ? resolveArtistGenresRecursive(artistName, 2) : [];

    // Hard family-conflict block: if we know the artist's real genres and they conflict with activeFamily
    // (e.g. a Hip-Hop artist when viewing Death Metal / Metalcore / Punk / Alternative), reject immediately!
    if (activeFamily && artistKnown.length) {
      const exactArtistMatch = artistKnown.some((g) => genreTagMatchesStrictJS(g, rawNeedle, activeFamily));
      if (!exactArtistMatch) {
        let hasTargetFam = false;
        let hasOtherFam = false;
        let primaryFam = null;
        for (const g of artistKnown) {
          const gf = genreFamilyForLabel(g);
          if (!gf) continue;
          if (!primaryFam) primaryFam = gf;
          if (gf === activeFamily) hasTargetFam = true;
          else hasOtherFam = true;
        }
        if (primaryFam && primaryFam !== activeFamily && (primaryFam === "hiphop" || primaryFam === "podcast" || activeFamily === "hiphop" || activeFamily === "podcast")) {
          return false;
        }
        if (hasOtherFam && !hasTargetFam) return false;
      }
    }

    const combined = [...artistKnown, ...parts];
    if (artistName) combined.push(artistName);

    // 1. Exact/subgenre strict match (blocks "Hardcore Hip Hop" from matching "Hardcore")
    if (combined.some((p) => genreTagMatchesStrictJS(p, rawNeedle, activeFamily))) {
      return true;
    }

    if (!activeFamily) {
      return combined.some((p) => p.toLowerCase().includes(rawNeedle));
    }

    // 2. Family match with conflict guard across all detected families
    const detected = new Set();
    for (const p of combined) {
      const fam = genreFamilyForLabel(p);
      if (fam) detected.add(fam);
    }
    if (!detected.has(activeFamily)) return false;
    // Block cross-family titles (e.g. a Hip-Hop track whose title mentions "Rock" or "Pop")
    if (activeFamily !== "hiphop" && detected.has("hiphop") && !artistKnown.some((g) => genreFamilyForLabel(g) === activeFamily)) {
      return false;
    }
    if (activeFamily !== "podcast" && detected.has("podcast")) {
      return false;
    }
    return true;
  }

  async function loadExploreGenreTracks(genreLabel, forceRefresh = false) {
    const clean = String(genreLabel || "").trim();
    if (!clean || clean === "All") return;
    const key = clean.toLowerCase();
    if (!forceRefresh && Array.isArray(exploreGenreTracksCache[key]) && exploreGenreTracksCache[key].length) {
      return;
    }
    if (exploreGenreLoading[key]) return;
    exploreGenreLoading[key] = true;
    if (activeTab === "explore" && exploreGenreFilter.toLowerCase() === key) {
      renderExplore();
    }
    try {
      const tracks = await invoke("browse_genre_tracks", {
        query: `${clean} music mix official audio`,
        genreLabel: clean
      });
      exploreGenreTracksCache[key] = Array.isArray(tracks) ? tracks : [];
    } catch (_) {
      exploreGenreTracksCache[key] = [];
    } finally {
      exploreGenreLoading[key] = false;
      if (activeTab === "explore" && exploreGenreFilter.toLowerCase() === key) {
        renderExplore();
      }
    }
  }

  function renderDynShelf(kicker, title, items, circular = false) {
    if (!items || !items.length) return "";
    const cardsHtml = items.map((c) => renderCard(
      { thumb: c.thumb_url, collage: c.collage_urls, mixTag: c.mix_tag, title: c.title, sub: c.subtitle },
      { circular, attrs: `data-q="${esc(c.query)}" data-label="${esc(c.label)}" data-kind="${esc(c.kind || "")}"` }
    )).join("");
    return `
      <section class="shelf">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">${esc(kicker)}</div>
            <h2 class="shelf-title sm">${esc(title)}</h2>
          </div>
        </div>
        ${renderCarouselRow(cardsHtml, title)}
      </section>
    `;
  }

  function resolveSpotlightContext(rawArtist, existingGenre, existingContext, matchedTaste = false) {
    const artist = cleanArtist(rawArtist);
    const artistLow = artist.toLowerCase();
    let genre = (existingGenre || "").trim();
    let context = (existingContext || "").trim();

    const scrobbles = state.scrobbles || [];
    const liked = state.liked_tracks || [];
    const simShelves = (state.home && state.home.similar_to_shelves) || [];

    if (!genre) {
      for (let i = scrobbles.length - 1; i >= 0; i--) {
        const s = scrobbles[i];
        if (cleanArtist(s.artist).toLowerCase() === artistLow && Array.isArray(s.genres) && s.genres.length) {
          genre = String(s.genres[0] || "").trim();
          if (genre) break;
        }
      }
    }

    if (!context) {
      for (const shelf of simShelves) {
        const match = (shelf.items || []).find((it) => cleanArtist(it.title).toLowerCase() === artistLow);
        if (match && match.subtitle) {
          context = match.subtitle;
          break;
        }
      }
    }

    if (!context && genre) {
      const peerScrobble = scrobbles.find((s) => {
        const other = cleanArtist(s.artist);
        return other && other.toLowerCase() !== artistLow &&
          Array.isArray(s.genres) && s.genres.some((g) => String(g).toLowerCase() === genre.toLowerCase());
      });
      if (peerScrobble) {
        context = `Similar to ${cleanArtist(peerScrobble.artist)} in your library`;
      }
    }

    if (!context) {
      const playedBefore = scrobbles.some((s) => cleanArtist(s.artist).toLowerCase() === artistLow);
      const inLiked = liked.some((t) => cleanArtist(t.artist).toLowerCase() === artistLow);
      if (playedBefore) {
        context = "Based on your listening past";
      } else if (inLiked) {
        context = "In your liked library";
      } else if (matchedTaste) {
        context = "Matches your listening profile";
      } else {
        const topSeedArtist = scrobbles[0] ? cleanArtist(scrobbles[0].artist) : "";
        context = topSeedArtist && topSeedArtist.toLowerCase() !== artistLow
          ? `Similar to ${topSeedArtist} in your library`
          : "Based on your listening past";
      }
    }

    if (!genre) {
      const recursiveGenres = resolveArtistGenresRecursive(rawArtist, 2);
      if (recursiveGenres.length) {
        genre = recursiveGenres[0];
      }
    }

    return { genre, context };
  }

  function renderArtistSpotCard(a) {
    const { genre, context } = resolveSpotlightContext(a.name, a.genre, a.context_note, false);
    return `
      <div class="explore-spot-card" data-ch-id="${esc(a.channel_id)}" data-ch-name="${esc(a.name)}" data-ch-thumb="${esc(a.thumbnail_url || "")}" data-ch-genre="${esc(genre || "")}" title="Open ${esc(a.name)} channel">
        <div class="explore-spot-art is-circle">
          ${artHtml(a.thumbnail_url, a.name, true)}
          <div class="explore-spot-play" aria-hidden="true">
            <div class="explore-spot-play-circle">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"></path><polyline points="12 5 19 12 12 19"></polyline></svg>
            </div>
          </div>
        </div>
        <div class="explore-spot-body">
          <div class="explore-spot-title">${esc(a.name)}</div>
          ${genre ? `<div class="explore-spot-genre">${esc(genre)}</div>` : ""}
          <div class="explore-spot-context">${esc(context)}</div>
          <button type="button" class="inline-more-info-link" data-artist-info="${esc(cleanArtist(a.name))}" title="View artist biography and stats">More info</button>
        </div>
      </div>
    `;
  }

  function renderReleaseSpotCard(r) {
    const { genre, context } = resolveSpotlightContext(r.artist, r.genre, r.context_note, !!r.matched_taste);
    const metaLine = r.release_date ? `${cleanArtist(r.artist)} · ${r.release_date}` : cleanArtist(r.artist);
    const genreLine = r.matched_taste && genre
      ? `${genre} · For You`
      : (genre || (r.matched_taste ? "For You" : ""));
    return `
      <div class="explore-spot-card" data-q="${esc(`${r.artist} ${r.release_name} official audio`)}" data-label="${esc(`${r.artist} — ${r.release_name}`)}">
        <div class="explore-spot-art">
          ${artHtml(r.thumbnail_url, r.release_name, false)}
          <div class="explore-spot-play" aria-hidden="true">
            <div class="explore-spot-play-circle">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="8,5 19,12 8,19"></polygon></svg>
            </div>
          </div>
        </div>
        <div class="explore-spot-body">
          <div class="explore-spot-title">${esc(r.release_name)}</div>
          <div class="explore-spot-sub">${esc(metaLine)}</div>
          ${genreLine ? `<div class="explore-spot-genre">${esc(genreLine)}</div>` : ""}
          <div class="explore-spot-context">${esc(context)}</div>
          <button type="button" class="inline-more-info-link" data-artist-info="${esc(cleanArtist(r.artist))}" title="View artist biography and stats">Artist info</button>
        </div>
      </div>
    `;
  }

  function getHomeGenreChips() {
    const out = [];
    const seen = new Set();
    const pushGenre = (raw) => {
      const clean = String(raw || "").trim();
      if (!clean || isGarbageGenre(clean)) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(clean);
    };

    // 1. Real genres from listening history (ranked by play count, garbage labels stripped)
    const counts = new Map();
    const labels = new Map();
    for (const s of (state?.scrobbles || [])) {
      const gs = Array.isArray(s?.genres) ? s.genres : [];
      for (const g of gs) {
        const clean = String(g || "").trim();
        if (!clean || isGarbageGenre(clean)) continue;
        const k = clean.toLowerCase();
        counts.set(k, (counts.get(k) || 0) + 1);
        if (!labels.has(k)) labels.set(k, clean);
      }
    }
    const topListened = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([k]) => labels.get(k));
    for (const g of topListened) pushGenre(g);

    // 2. Onboarding genres selected by the user
    for (const seed of (state?.taste_seeds || [])) {
      pushGenre(seed);
    }

    // 3. Supplement with library artist / release genres if sparse
    if (out.length < 6) {
      for (const a of (state?.subscribed_artists || [])) pushGenre(a?.genre);
      for (const r of (state?.fresh_releases || [])) pushGenre(r?.genre);
    }

    // 4. Diverse starter fallback when history hasn't been tagged yet
    if (out.length < 4) {
      for (const g of STARTER_GENRES.slice(0, 10)) pushGenre(g);
    }

    return out.slice(0, 12);
  }

  const HOME_IDLE_PROMPTS = [
    "What do we feel like today?",
    "What kind of mood are we in?",
    "Any particular artist you're looking for?",
    "What should kick off the session?",
    "Ready to discover something new?",
    "In the mood for a familiar favorite or a fresh mix?",
    "Which genre is calling your name right now?",
    "Where should we take the vibe today?"
  ];
  let homeIdlePromptIdx = Math.floor(Math.random() * HOME_IDLE_PROMPTS.length);
  let homeIdlePromptTimer = null;

  function ensureHomeIdlePromptRotation() {
    if (homeIdlePromptTimer) return;
    homeIdlePromptTimer = setInterval(() => {
      if (document.hidden) return;
      const slot = $("home-welcome-slot");
      const promptEl = $("home-idle-prompt-text");
      if (!slot || !promptEl || activeTab !== "home") return;
      const cur = currentTrack();
      if (cur && (cur.video_id || cur.title)) return;
      promptEl.classList.add("is-fading");
      setTimeout(() => {
        const el = $("home-idle-prompt-text");
        if (!el) return;
        homeIdlePromptIdx = (homeIdlePromptIdx + 1) % HOME_IDLE_PROMPTS.length;
        el.textContent = HOME_IDLE_PROMPTS[homeIdlePromptIdx];
        el.classList.remove("is-fading");
      }, 260);
    }, 8500);
  }

  function renderHomeWelcomeSlotHtml(track, spotifyMode) {
    const hasTrack = Boolean(track && (track.video_id || track.title));
    if (hasTrack) {
      const disp = formatTrackDisplay(track);
      const artistName = spotifyMode
        ? (track.artist || "Spotify")
        : (disp.artist || "YouTube Music");
      const posSec = spotifyMode ? spPos : (state?.position_sec || 0);
      const dur = Math.max(1, (spotifyMode ? (spDur || track.duration_sec) : track.duration_sec) || 1);
      const ratio = Math.min(1, Math.max(0, posSec / dur));
      const isPlayingNow = spotifyMode ? spPlaying : Boolean(state?.is_playing);
      const trackKey = spotifyMode ? (track.id || track.title) : (track.video_id || track.title);
      const curStr = fmtTime(posSec);
      return `
        <button type="button" class="home-np-strip ${isPlayingNow ? "is-playing" : "is-paused"}" id="home-np-strip" data-np-key="${esc(trackKey)}" title="Open Now Playing & Lyrics">
          <div class="home-np-primary">
            <span class="home-np-state" id="home-np-state">${isPlayingNow ? "Now playing" : "Paused"}</span>
            <span class="home-np-sep" aria-hidden="true">·</span>
            <span class="home-np-artist" id="home-np-artist">${esc(artistName)}</span>
            <span class="home-np-sep" aria-hidden="true">—</span>
            <span class="home-np-title" id="home-np-title">${esc(disp.title || "")}</span>
          </div>
          <div class="home-np-timeline">
            <div class="home-np-track" aria-hidden="true">
              <div class="home-np-fill" id="home-np-fill" style="transform:scaleX(${ratio.toFixed(4)})"></div>
            </div>
            <div class="home-np-clock" aria-live="off">
              <span class="home-np-time-viewport"><span class="home-np-time-cur" id="home-np-time-cur" data-last-sec="${esc(curStr)}">${esc(curStr)}</span></span>
              <span class="home-np-time-slash">/</span>
              <span class="home-np-time-dur" id="home-np-time-dur">${esc(fmtTime(dur))}</span>
            </div>
          </div>
        </button>
      `;
    }
    const promptText = HOME_IDLE_PROMPTS[homeIdlePromptIdx % HOME_IDLE_PROMPTS.length];
    return `
      <button type="button" class="home-idle-prompt" id="home-idle-prompt" title="Click to search for music">
        <span class="home-idle-prompt-text" id="home-idle-prompt-text">${esc(promptText)}</span>
      </button>
    `;
  }

  function bindHomeWelcomeSlotEvents(root) {
    if (!root) return;
    const npBtn = root.querySelector("#home-np-strip");
    if (npBtn) {
      npBtn.onclick = () => openLyricsStage();
    }
    const idleBtn = root.querySelector("#home-idle-prompt");
    if (idleBtn) {
      idleBtn.onclick = () => {
        const inp = $("search-input");
        if (inp) {
          inp.focus();
          inp.select();
        }
      };
    }
  }

  function syncHomeWelcomeLive(track, posSec, isPlayingNow, spotifyMode) {
    const slot = $("home-welcome-slot");
    if (!slot || activeTab !== "home") return;
    const hasTrack = Boolean(track && (track.video_id || track.title));
    const existingNp = $("home-np-strip");
    const trackKey = hasTrack ? String(spotifyMode ? (track.id || track.title) : (track.video_id || track.title)) : "";

    // If switching between idle <-> playing or track changed, swap slot markup cleanly
    if (hasTrack !== Boolean(existingNp) || (existingNp && existingNp.dataset.npKey !== trackKey)) {
      slot.innerHTML = renderHomeWelcomeSlotHtml(track, spotifyMode);
      bindHomeWelcomeSlotEvents(slot);
      return;
    }

    if (!hasTrack || !existingNp) return;

    existingNp.classList.toggle("is-playing", Boolean(isPlayingNow));
    existingNp.classList.toggle("is-paused", !isPlayingNow);

    const stateEl = $("home-np-state");
    if (stateEl) stateEl.textContent = isPlayingNow ? "Now playing" : "Paused";

    const dur = Math.max(1, (spotifyMode ? (spDur || track.duration_sec) : track.duration_sec) || 1);
    const ratio = Math.min(1, Math.max(0, (Number(posSec) || 0) / dur));
    const fillEl = $("home-np-fill");
    if (fillEl) fillEl.style.transform = `scaleX(${ratio.toFixed(4)})`;

    const durEl = $("home-np-time-dur");
    if (durEl) durEl.textContent = fmtTime(dur);

    const curEl = $("home-np-time-cur");
    if (curEl) {
      const nextStr = fmtTime(posSec);
      if (curEl.dataset.lastSec !== nextStr) {
        curEl.dataset.lastSec = nextStr;
        curEl.textContent = nextStr;
      }
    }
  }

  function renderSpotifyHome() {
    const main = $("main-view");
    const cur = currentTrack();
    const curId = cur?.id || "";
    const prefName = state.spotify_account || getPreferredUserName();
    const customNameSet = Boolean((state.display_name || "").trim());
    const greeting = getTimeOfDayGreeting();
    const welcomeHeading = prefName ? `${greeting}, ${prefName}` : greeting;
    const spPlaylists = state.spotify_playlists || [];
    const spLiked = state.spotify_liked_tracks || [];
    const allTracks = spAllLibraryTracks();
    const spScrobbles = (state.scrobbles || []).filter((s) => s.platform === "Spotify");

    // Derive genres strictly from Spotify playlists + Spotify scrobbles (zero YouTube!)
    const genreCounts = new Map();
    for (const s of spScrobbles) {
      for (const g of (s.genres || [])) {
        const clean = String(g || "").trim();
        if (clean && !isGarbageGenre(clean)) genreCounts.set(clean, (genreCounts.get(clean) || 0) + 2);
      }
    }
    for (const t of allTracks) {
      const clean = String(t.genre || "").trim();
      if (clean && !isGarbageGenre(clean)) genreCounts.set(clean, (genreCounts.get(clean) || 0) + 1);
    }
    const spGenres = [...genreCounts.entries()].sort((a, b) => b[1] - a[1]).map(([g]) => g).slice(0, 12);

    ensureHomeIdlePromptRotation();

    let html = `
      <section class="home-welcome" aria-label="Spotify Welcome">
        <div class="home-welcome-copy">
          <h1 class="home-welcome-title">${esc(welcomeHeading)}</h1>
          <div class="home-welcome-slot" id="home-welcome-slot">${renderHomeWelcomeSlotHtml(cur, true)}</div>
        </div>
        <div class="home-welcome-actions">
          <button type="button" class="btn-spotify" id="btn-sp-home-import" style="height:34px;padding:0 14px;font-size:12.5px">Import Spotify Playlist</button>
          <button type="button" class="home-action-btn" id="btn-home-edit-name">${customNameSet ? "Change name" : "Set your name"}</button>
          <button type="button" class="home-action-btn" id="btn-sp-home-switch">Switch Platform</button>
        </div>
      </section>
    `;

    if (spGenres.length) {
      html += `
        <section class="home-genre-strip" aria-label="Your Spotify Genres">
          <div class="home-genre-head">
            <span class="home-genre-label">Your Spotify Genres</span>
          </div>
          <div class="mood-bar home-genre-bar">
            ${spGenres.map((g) => `<button type="button" class="mood-chip" data-sp-genre="${esc(g)}">${esc(g)}</button>`).join("")}
          </div>
        </section>
      `;
    }

    if (spPlaylists.length) {
      const plCards = [
        renderCard(
          { thumb: spLiked[0]?.thumbnail_url || "", title: "Liked Songs", sub: `Spotify • ${spLiked.length} tracks` },
          { attrs: `data-sp-home-liked="1"` }
        ),
        ...spPlaylists.map((pl) => renderCard(
          {
            thumb: pl.cover_url || pl.tracks?.[0]?.thumbnail_url || "",
            title: pl.title,
            sub: `Spotify Playlist • ${(pl.tracks || []).length} tracks`
          },
          { active: spActivePlaylistId === pl.id, attrs: `data-sp-home-pl="${esc(pl.id)}"` }
        ))
      ].join("");

      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">FROM YOUR PREVIOUS SPOTIFY ACCOUNT</div>
              <h2 class="shelf-title">Your Spotify Playlists</h2>
            </div>
            <button class="more-btn" id="btn-sp-home-more-lib">Library</button>
          </div>
          ${renderCarouselRow(plCards, "Your Spotify Playlists")}
        </section>
      `;
    } else {
      html += `
        <section class="panel-box" style="margin-bottom:24px;padding:24px;display:flex;align-items:center;justify-content:space-between;gap:20px;flex-wrap:wrap;border-color:rgba(29,185,84,0.28)">
          <div style="max-width:560px">
            <div class="shelf-kicker" style="color:#4ade80">SPOTIFY-ONLY PLAYLIST IMPORT</div>
            <h2 style="font-size:20px;margin:4px 0 8px">Import a Playlist from a Previous Spotify Account</h2>
            <p style="font-size:13px;color:var(--text-muted);line-height:1.6;margin:0">
              No YouTube Music data is pulled into this view. Paste any public Spotify playlist link or upload a Spotify CSV export to bring your playlists here.
            </p>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap">
            <button type="button" class="btn-spotify" id="btn-sp-empty-import-url">Paste Spotify Playlist URL</button>
            <button type="button" class="btn-secondary" id="btn-sp-empty-import-csv">Import Spotify CSV</button>
          </div>
        </section>
      `;
    }

    if (spScrobbles.length) {
      const seenRecent = new Set();
      const recentItems = [];
      for (let i = spScrobbles.length - 1; i >= 0; i--) {
        const s = spScrobbles[i];
        const k = `${s.title}::${s.artist}`.toLowerCase();
        if (seenRecent.has(k)) continue;
        seenRecent.add(k);
        const match = allTracks.find((t) => t.title.toLowerCase() === s.title.toLowerCase() && t.artist.toLowerCase() === s.artist.toLowerCase());
        recentItems.push(match || {
          id: `sc-${i}`,
          spotify_uri: "",
          title: s.title,
          artist: s.artist,
          album: "",
          genre: s.genres?.[0] || "",
          thumbnail_url: s.thumbnail_url || "",
          duration_sec: s.duration_sec || 180,
          preview_url: ""
        });
        if (recentItems.length >= 12) break;
      }
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">RECENT SPOTIFY SESSION</div>
              <h2 class="shelf-title sm">Listen Again</h2>
            </div>
          </div>
          ${renderCarouselRow(
            recentItems.map((t, i) => renderCard(
              { thumb: t.thumbnail_url, title: t.title, sub: `Spotify • ${t.artist}` },
              { active: curId && t.id === curId, attrs: `data-sp-recent="${i}"` }
            )).join(""),
            "Listen Again"
          )}
        </section>
      `;
      main._spRecentItems = recentItems;
    }

    if (allTracks.length) {
      const likedIds = new Set(spLiked.map((t) => t.id || `${t.title}::${t.artist}`));
      const quickSlice = allTracks.slice(0, 12);
      main._spQuickTracks = quickSlice;
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">FROM YOUR IMPORTED SPOTIFY PLAYLISTS</div>
              <h2 class="shelf-title sm">Quick Picks</h2>
            </div>
            <button class="more-btn" id="btn-sp-home-explore">Explore</button>
          </div>
          <div class="quick-picks-grid">
            ${quickSlice.map((t, i) => {
              const isLiked = likedIds.has(t.id) || likedIds.has(`${t.title}::${t.artist}`);
              const subText = t.album && t.album !== t.title ? `${t.artist} · ${t.album}` : t.artist;
              const durText = t.duration_sec > 0 ? fmtTime(t.duration_sec) : "";
              return `
                <div class="qp-row ${curId && t.id === curId ? "active" : ""}" data-sp-qp="${i}">
                  <div class="qp-top">
                    <div class="qp-art">
                      ${artHtml(t.thumbnail_url, t.title, false)}
                      <div class="qp-play-overlay" aria-hidden="true">
                        <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"></polygon></svg>
                      </div>
                    </div>
                    <div class="qp-meta">
                      <div class="qp-title" title="${esc(t.title)}">${esc(t.title)}</div>
                      <div class="qp-sub" title="${esc(subText)}">${esc(subText)}</div>
                    </div>
                  </div>
                  <div class="qp-footer">
                    <div class="qp-actions">
                      <button type="button" class="qp-icon-btn ${isLiked ? "liked" : ""}" data-sp-like-qp="${i}">
                        <span>${isLiked ? "♥ Liked" : "♡ Like"}</span>
                      </button>
                      <button type="button" class="qp-icon-btn" data-artist-info="${esc(t.artist)}" data-artist-title="${esc(t.title)}">
                        <span>Info</span>
                      </button>
                    </div>
                    ${durText ? `<span class="qp-dur">${esc(durText)}</span>` : ""}
                  </div>
                </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }

    main.innerHTML = html;
    bindHomeWelcomeSlotEvents(main);

    $("btn-sp-home-import")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
    $("btn-sp-empty-import-url")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
    $("btn-sp-empty-import-csv")?.addEventListener("click", () => openSpotifyPlaylistImportModal("csv"));
    $("btn-home-edit-name")?.addEventListener("click", () => openDisplayNameModal());
    $("btn-sp-home-switch")?.addEventListener("click", () => openLauncher());
    $("btn-sp-home-more-lib")?.addEventListener("click", () => { activeTab = "library"; renderAll(); });
    $("btn-sp-home-explore")?.addEventListener("click", () => { activeTab = "explore"; renderAll(); });

    main.querySelectorAll("[data-sp-genre]").forEach((btn) => {
      btn.addEventListener("click", () => openSpotifyGenreView(btn.dataset.spGenre, "home"));
    });
    main.querySelector("[data-sp-home-liked]")?.addEventListener("click", () => openSpotifyLikedView("home"));
    main.querySelectorAll("[data-sp-home-pl]").forEach((el) => {
      el.addEventListener("click", () => openSpotifyPlaylistView(el.dataset.spHomePl, "home"));
    });
    main.querySelectorAll("[data-sp-recent]").forEach((el) => {
      el.addEventListener("click", () => {
        const list = main._spRecentItems || [];
        spPlayQueue(list, Number(el.dataset.spRecent), "Recently Played on Spotify", null, false);
      });
    });
    main.querySelectorAll("[data-sp-qp]").forEach((el) => {
      el.addEventListener("click", () => {
        const list = main._spQuickTracks || [];
        spPlayQueue(list, Number(el.dataset.spQp), "Spotify Quick Picks", null, false);
      });
    });
    main.querySelectorAll("[data-sp-like-qp]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = (main._spQuickTracks || [])[Number(btn.dataset.spLikeQp)];
        if (t) spToggleLike(t);
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "home", reopenStage: false }, el.dataset.artistTitle || "");
      });
    });
    bindCarousels(main);
  }

  function renderHome() {
    if (isSpotifyMode()) {
      renderSpotifyHome();
      return;
    }
    const main = $("main-view");
    const h = state.home;
    const cur = currentTrack();
    const curVid = cur?.video_id || "";
    const prefName = getPreferredUserName();
    const customNameSet = Boolean((state.display_name || "").trim());
    const acctName = (prefName || "YOUR LIBRARY").toUpperCase();
    const greeting = getTimeOfDayGreeting();
    const welcomeHeading = prefName ? `${greeting}, ${prefName}` : `${greeting}`;

    const nowSec = Math.floor(Date.now() / 1000);
    const recent36hScrobbles = (state.scrobbles || []).filter(
      (s) => s && typeof s.timestamp === "number" && (nowSec - s.timestamp) <= 36 * 3600
    );
    const hasRecent36h = recent36hScrobbles.length > 0;
    const sessionKicker = hasRecent36h ? `LAST 36 HOURS · ${acctName}` : `RECENT SESSION · ${acctName}`;
    const homeGenres = getHomeGenreChips();

    ensureHomeIdlePromptRotation();

    let html = `
      <section class="home-welcome" aria-label="Welcome">
        <div class="home-welcome-copy">
          <h1 class="home-welcome-title">${esc(welcomeHeading)}</h1>
          <div class="home-welcome-slot" id="home-welcome-slot">${renderHomeWelcomeSlotHtml(cur, false)}</div>
        </div>
        <div class="home-welcome-actions">
          <button type="button" class="home-action-btn" id="btn-home-edit-name">${customNameSet ? "Change name" : "Set your name"}</button>
          <button type="button" class="home-action-btn" id="btn-home-tune-genres">Tune genres</button>
        </div>
      </section>

      <section class="home-genre-strip" aria-label="Explore by genre">
        <div class="home-genre-head">
          <span class="home-genre-label">Explore Your Genres</span>
        </div>
        <div class="mood-bar home-genre-bar" role="navigation" aria-label="Your genres">
          ${homeGenres.map((g) => `<button type="button" class="mood-chip ${selectedMood === g ? "active" : ""}" data-genre-chip="${esc(g)}" title="Browse ${esc(g)} tracks without interrupting playback">${esc(g)}</button>`).join("")}
        </div>
      </section>

      <section class="shelf">
        <div class="shelf-header">
          <div class="shelf-header-title">
            <div class="shelf-kicker">${esc(sessionKicker)}</div>
            <h2 class="shelf-title">Listen again</h2>
          </div>
          <button class="more-btn" id="btn-home-more">Library</button>
        </div>
        ${renderCarouselRow(
          h.listen_again.map((t, i) => {
            const { artist: displayArtist } = resolveTrackArtist(t.artist, t.title);
            return renderCard(
              { thumb: t.thumbnail_url, title: t.title, sub: `Song • ${displayArtist}` },
              { active: isTrackCurrentlyActive(t), attrs: `data-play-la="${i}"` }
            );
          }).join(""),
          "Listen again"
        )}
      </section>
    `;

    // Quick Picks (Jump Back In — anchored to your last 36 hours listening session)
    if (h.quick_picks.length) {
      const likedIds = new Set((state.liked_tracks || []).map((lt) => lt.video_id).filter(Boolean));
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">${hasRecent36h ? "JUMP BACK IN · LAST 36 HOURS" : "JUMP BACK IN"}</div>
              <h2 class="shelf-title sm">Quick picks</h2>
            </div>
            <button class="more-btn" id="btn-home-explore-discover">Explore</button>
          </div>
          <div class="quick-picks-grid">
            ${h.quick_picks.map((t, i) => {
              const { artist: artistLabel } = resolveTrackArtist(t.artist, t.title);
              const ctxLabel = (t.album && t.album.trim() && t.album.trim().toLowerCase() !== t.title.trim().toLowerCase())
                ? t.album.trim()
                : "";
              const subText = ctxLabel ? `${artistLabel} · ${ctxLabel}` : artistLabel;
              const isLiked = Boolean(t.video_id && likedIds.has(t.video_id));
              const durText = t.duration_sec && t.duration_sec > 0 ? fmtTime(t.duration_sec) : "";
              return `
              <div class="qp-row ${curVid && t.video_id === curVid ? "active" : ""}" data-play-qp="${i}">
                <div class="qp-top">
                  <div class="qp-art">
                    ${artHtml(t.thumbnail_url, t.title, false)}
                    <div class="qp-play-overlay" aria-hidden="true">
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="6,4 20,12 6,20"></polygon></svg>
                    </div>
                  </div>
                  <div class="qp-meta">
                    <div class="qp-title" title="${esc(t.title)}">${esc(t.title)}</div>
                    <div class="qp-sub" title="${esc(subText)}">${esc(subText)}</div>
                  </div>
                </div>
                <div class="qp-footer">
                  <div class="qp-actions">
                    <button type="button" class="qp-icon-btn ${isLiked ? "liked" : ""}" data-like-qp="${i}" title="${isLiked ? "Liked" : "Like song"}" aria-label="Like ${esc(t.title)}">
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="${isLiked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"></path><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path></svg>
                      <span>${isLiked ? "Liked" : "Like"}</span>
                    </button>
                    <button type="button" class="qp-icon-btn" data-mix-qp="${i}" title="Start similar mix" aria-label="Similar mix for ${esc(t.title)}">
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="2"></circle><path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14"></path></svg>
                      <span>Mix</span>
                    </button>
                    <button type="button" class="qp-icon-btn" data-artist-info="${esc(t.artist || artistLabel)}" data-artist-title="${esc(t.title)}" title="More info about ${esc(artistLabel)}" aria-label="More info about ${esc(artistLabel)}">
                      <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                      <span>Info</span>
                    </button>
                  </div>
                  ${durText ? `<span class="qp-dur">${esc(durText)}</span>` : ""}
                </div>
              </div>
              `;
            }).join("")}
          </div>
        </section>
      `;
    }

    main.innerHTML = html;
    bindHomeWelcomeSlotEvents(main);

    // Wire Home Events (genre chips open a browsable genre page without interrupting playback)
    main.querySelectorAll("[data-genre-chip]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const g = btn.dataset.genreChip;
        selectedMood = g;
        openGenreView(g, `${g} music mix official audio`, "home", "YOUR GENRES", "genre");
      });
    });

    $("btn-home-edit-name")?.addEventListener("click", () => openDisplayNameModal());
    $("btn-home-tune-genres")?.addEventListener("click", () => openTasteModal());
    $("btn-home-more")?.addEventListener("click", () => { activeTab = "library"; renderAll(); });
    $("btn-home-explore-discover")?.addEventListener("click", () => { activeTab = "explore"; renderAll(); });

    main.querySelectorAll("[data-play-la]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.dataset.playLa);
        const track = h.listen_again[idx];
        if (!track) return;
        main.querySelectorAll("[data-play-la]").forEach((c) => c.classList.toggle("active", c === el));
        main.querySelectorAll("[data-play-qp]").forEach((r) => {
          const qpItem = h.quick_picks[Number(r.dataset.playQp)];
          r.classList.toggle("active", Boolean(qpItem && makeTrackMatchSig(qpItem.artist, qpItem.title) === makeTrackMatchSig(track.artist, track.title)));
        });
        invoke("play_or_inject_track", { track });
      });
    });
    main.querySelectorAll("[data-play-qp]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.dataset.playQp);
        const track = h.quick_picks[idx];
        if (!track) return;
        main.querySelectorAll("[data-play-qp]").forEach((r) => r.classList.toggle("active", r === el));
        main.querySelectorAll("[data-play-la]").forEach((c) => {
          const laItem = h.listen_again[Number(c.dataset.playLa)];
          c.classList.toggle("active", Boolean(laItem && makeTrackMatchSig(laItem.artist, laItem.title) === makeTrackMatchSig(track.artist, track.title)));
        });
        invoke("play_or_inject_track", { track });
      });
    });
    main.querySelectorAll("[data-like-qp]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const track = h.quick_picks[Number(btn.dataset.likeQp)];
        if (!track) return;
        const isAlreadyLiked = (state?.liked_tracks || []).some((x) => x.video_id && x.video_id === track.video_id);
        btn.classList.toggle("liked", !isAlreadyLiked);
        invoke("rate_track", { track, rating: isAlreadyLiked ? "none" : "like" });
      });
    });
    main.querySelectorAll("[data-mix-qp]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const track = h.quick_picks[Number(btn.dataset.mixQp)];
        if (!track) return;
        const { artist } = resolveTrackArtist(track.artist, track.title);
        invoke("search_and_play", {
          query: `${artist} ${track.title} similar songs mix`,
          label: `Similar to ${track.title}`
        });
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "home", reopenStage: false }, el.dataset.artistTitle || "");
      });
    });
    bindCarousels(main);
  }

  const PRESERVED_AMP_ARTISTS = new Set([
    "chase & status",
    "above & beyond",
    "simon & garfunkel",
    "florence + the machine",
    "florence & the machine",
    "mumford & sons",
    "hall & oates",
    "of monsters and men",
    "tegan and sara",
    "iron & wine",
    "belle and sebastian",
    "angus & julia stone",
    "kairo & the echoes",
    "coheed and cambria",
    "earth, wind & fire",
    "crosby, stills, nash & young",
    "the war on drugs",
    "portugal. the man",
    "tyler, the creator",
    "run the jewels",
    "nick cave & the bad seeds",
    "tom petty and the heartbreakers",
    "bruce springsteen & the e street band",
    "brooks & dunn",
    "sly & the family stone",
    "bob marley & the wailers",
    "echo & the bunnymen",
    "siouxsie and the banshees",
    "martha and the vandellas",
    "kool & the gang",
    "kc and the sunshine band",
    "tears for fears"
  ]);

  const IGNORED_LIBRARY_ARTISTS = new Set([
    "",
    "youtube music",
    "youtube",
    "spotify",
    "unknown",
    "unknown artist",
    "various",
    "various artists",
    "topic",
    "official"
  ]);

  function splitPlaylistArtists(rawName) {
    const base = cleanArtist(rawName || "").trim();
    if (!base) return [];
    const low = base.toLowerCase();
    if (IGNORED_LIBRARY_ARTISTS.has(low)) return [];
    if (PRESERVED_AMP_ARTISTS.has(low)) return [base];

    // Split collaboration strings ("Artist A & Artist B", "Artist A feat. Artist B", "Artist A, Artist B", "Artist A x Artist B")
    // while keeping band names like "X & The Y" intact.
    if (/\s+(?:&|and)\s+the\s+/i.test(base)) {
      return [base];
    }

    const parts = base
      .split(/\s+(?:feat\.?|ft\.?|featuring|with|×|x)\s+|\s*&\s*|,\s+/i)
      .map((p) => cleanArtist(p).replace(/^[\s\-–—]+|[\s\-–—]+$/g, "").trim())
      .filter((p) => p.length >= 2 && !IGNORED_LIBRARY_ARTISTS.has(p.toLowerCase()));

    return parts.length ? parts : [base];
  }

  function extractPlaylistArtists(sources, subscribedList = []) {
    const subMap = new Map();
    for (const sub of subscribedList || []) {
      const key = cleanArtist(sub?.name || "").toLowerCase();
      if (key && !subMap.has(key)) subMap.set(key, sub);
    }

    const byKey = new Map();
    for (const src of sources || []) {
      const sourceTitle = String(src?.sourceTitle || "Playlist").trim();
      const tracks = Array.isArray(src?.tracks) ? src.tracks : [];
      for (const t of tracks) {
        if (!t) continue;
        const disp = formatTrackDisplay(t);
        const names = splitPlaylistArtists(disp.artist || t.artist || "");
        const trackKey = t.video_id || t.id || `${t.title || ""}::${t.artist || ""}`;
        for (const name of names) {
          const key = name.toLowerCase();
          if (IGNORED_LIBRARY_ARTISTS.has(key)) continue;
          let entry = byKey.get(key);
          if (!entry) {
            const matchedSub = subMap.get(key) || null;
            entry = {
              name,
              key,
              thumbnail_url: matchedSub?.thumbnail_url || t.thumbnail_url || "",
              playlists: [],
              playlistSet: new Set(),
              tracks: [],
              trackKeys: new Set(),
              isSubscribed: Boolean(matchedSub),
              channel_id: matchedSub?.channel_id || ""
            };
            byKey.set(key, entry);
          }
          if (!entry.thumbnail_url && t.thumbnail_url) {
            entry.thumbnail_url = t.thumbnail_url;
          }
          if (sourceTitle && !entry.playlistSet.has(sourceTitle)) {
            entry.playlistSet.add(sourceTitle);
            entry.playlists.push(sourceTitle);
          }
          if (trackKey && !entry.trackKeys.has(trackKey)) {
            entry.trackKeys.add(trackKey);
            entry.tracks.push(t);
          }
        }
      }
    }

    const sortKey = (name) => name.replace(/^the\s+/i, "").toLowerCase();
    return Array.from(byKey.values()).sort((a, b) => sortKey(a.name).localeCompare(sortKey(b.name)));
  }

  let artistRefSyncTimer = null;
  let lastArtistRefSyncSig = "";

  function collectArtistReferencePayload(sources) {
    const artistMap = new Map();
    const pairMap = new Map();
    for (const src of sources || []) {
      const tracks = Array.isArray(src?.tracks) ? src.tracks : [];
      for (const t of tracks) {
        if (!t) continue;
        const disp = formatTrackDisplay(t);
        const names = splitPlaylistArtists(disp.artist || t.artist || "");
        const uniqueTrackArtists = [];
        const seenTrack = new Set();
        for (const name of names) {
          const key = name.toLowerCase();
          if (!key || IGNORED_LIBRARY_ARTISTS.has(key) || seenTrack.has(key)) continue;
          seenTrack.add(key);
          uniqueTrackArtists.push(name);
          if (!artistMap.has(key)) artistMap.set(key, name);
        }
        if (uniqueTrackArtists.length >= 2) {
          for (let i = 0; i < uniqueTrackArtists.length; i++) {
            for (let j = i + 1; j < uniqueTrackArtists.length; j++) {
              const a = uniqueTrackArtists[i];
              const b = uniqueTrackArtists[j];
              const ka = a.toLowerCase();
              const kb = b.toLowerCase();
              const pk = ka < kb ? `${ka}::${kb}` : `${kb}::${ka}`;
              if (!pairMap.has(pk)) pairMap.set(pk, [a, b]);
            }
          }
        }
      }
    }
    const sortKey = (name) => name.replace(/^the\s+/i, "").toLowerCase();
    const artists = Array.from(artistMap.values()).sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    const collabPairs = Array.from(pairMap.values());
    return { artists, collabPairs };
  }

  function queueArtistReferenceSync(sources, immediate = false) {
    const { artists, collabPairs } = collectArtistReferencePayload(sources);
    if (!artists.length) return;
    const sig = `${artists.map((a) => a.toLowerCase()).join("|")}##${collabPairs.map(([a, b]) => `${a.toLowerCase()}~${b.toLowerCase()}`).sort().join("|")}`;
    if (!immediate && sig === lastArtistRefSyncSig) return;
    lastArtistRefSyncSig = sig;
    if (artistRefSyncTimer) {
      clearTimeout(artistRefSyncTimer);
      artistRefSyncTimer = null;
    }
    const run = () => {
      invoke("sync_library_artists", { artists, collabPairs }).catch(() => {});
    };
    if (immediate) run();
    else artistRefSyncTimer = setTimeout(run, 420);
  }

  function gatherActiveLibrarySources() {
    if (isSpotifyMode()) {
      return [
        { sourceTitle: "Liked Songs", tracks: state?.spotify_liked_tracks || [] },
        ...(state?.spotify_playlists || []).map((pl) => ({ sourceTitle: pl.title, tracks: pl.tracks || [] }))
      ];
    }
    return [
      { sourceTitle: "Liked Music", tracks: state?.liked_tracks || [] },
      ...(state?.playlists || []).map((pl) => ({
        sourceTitle: pl.title,
        tracks: collectionCache[`pl:${pl.id}`] || []
      }))
    ];
  }

  let libraryPrefetchRenderTimer = null;
  function scheduleLibraryPrefetchRender() {
    if (libraryPrefetchRenderTimer) return;
    libraryPrefetchRenderTimer = setTimeout(() => {
      libraryPrefetchRenderTimer = null;
      if (activeTab === "library" && !isSpotifyMode()) {
        const mv = $("main-view");
        const prevScroll = mv ? mv.scrollTop : 0;
        renderLibrary();
        if (mv && prevScroll > 0) mv.scrollTop = prevScroll;
      }
    }, 420);
  }

  function prefetchLibraryPlaylists() {
    if (isSpotifyMode()) return;
    const playlists = (state?.playlists || []).slice(0, 12);
    const pending = playlists.filter((pl) => {
      if (!pl?.id) return false;
      const cacheKey = `pl:${pl.id}`;
      return !collectionCache[cacheKey] &&
        !libraryPlaylistPrefetch.inflight.has(pl.id) &&
        !libraryPlaylistPrefetch.failed.has(pl.id);
    });
    if (!pending.length) return;

    const batch = pending.slice(0, 3);
    for (const pl of batch) {
      libraryPlaylistPrefetch.inflight.add(pl.id);
      const cacheKey = `pl:${pl.id}`;
      invoke("browse_playlist_tracks", { playlistId: pl.id })
        .then((tracks) => {
          collectionCache[cacheKey] = Array.isArray(tracks) ? tracks : [];
        })
        .catch(() => {
          libraryPlaylistPrefetch.failed.add(pl.id);
        })
        .finally(() => {
          libraryPlaylistPrefetch.inflight.delete(pl.id);
          if (activeTab === "library" && !isSpotifyMode()) {
            scheduleLibraryPrefetchRender();
          }
          // Continue next small batch gently if more playlists remain
          if (libraryPlaylistPrefetch.inflight.size === 0) {
            prefetchLibraryPlaylists();
          }
        });
    }
  }

  function renderLibraryPlaylistArtistCard(artist, isSpotify = false) {
    const playlistPreview = artist.playlists.length > 2
      ? `${artist.playlists.slice(0, 2).join(" · ")} +${artist.playlists.length - 2}`
      : artist.playlists.join(" · ");
    const sourceLabel = artist.isSubscribed
      ? "Playlist Artist · Subscribed"
      : "Playlist Artist";
    return `
      <div class="explore-spot-card is-playlist-artist" data-pl-artist-key="${esc(artist.key)}" data-pl-artist-sp="${isSpotify ? "1" : "0"}" title="Browse ${esc(artist.name)} in your playlists">
        <div class="explore-spot-art is-circle is-playlist-ring">
          ${artHtml(artist.thumbnail_url, artist.name, true)}
          <div class="explore-spot-play" aria-hidden="true">
            <div class="explore-spot-play-circle">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="8,5 19,12 8,19"></polygon></svg>
            </div>
          </div>
        </div>
        <div class="explore-spot-body">
          <div class="explore-spot-title">${esc(artist.name)}</div>
          <div class="explore-spot-source is-playlist">${esc(sourceLabel)}</div>
          <div class="explore-spot-context">${esc(playlistPreview || "From your playlists")}</div>
          <button type="button" class="inline-more-info-link" data-artist-info="${esc(artist.name)}" title="View artist biography and stats">More info</button>
        </div>
      </div>
    `;
  }

  function renderLibraryChannelCard(ch, playlistArtistKeys) {
    const cleanKey = cleanArtist(ch.name || "").toLowerCase();
    const inPlaylists = playlistArtistKeys && playlistArtistKeys.has(cleanKey);
    const sourceLabel = inPlaylists
      ? "Subscribed Channel · In Playlists"
      : "Subscribed Channel";
    return `
      <div class="explore-spot-card is-subscribed-channel" data-ch-id="${esc(ch.channel_id)}" data-ch-name="${esc(ch.name)}" data-ch-thumb="${esc(ch.thumbnail_url || "")}" data-ch-genre="${esc(ch.genre || "")}" title="Open ${esc(ch.name)} YouTube channel">
        <div class="explore-spot-art is-circle is-channel-ring">
          ${artHtml(ch.thumbnail_url, ch.name, true)}
          <div class="explore-spot-play" aria-hidden="true">
            <div class="explore-spot-play-circle is-channel-btn">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"></path><polyline points="12 5 19 12 12 19"></polyline></svg>
            </div>
          </div>
        </div>
        <div class="explore-spot-body">
          <div class="explore-spot-title">${esc(ch.name)}</div>
          <div class="explore-spot-source is-channel">${esc(sourceLabel)}</div>
          <div class="explore-spot-context">YouTube subscription</div>
          <button type="button" class="inline-more-info-link" data-artist-info="${esc(cleanArtist(ch.name))}" title="View artist biography and stats">More info</button>
        </div>
      </div>
    `;
  }

  function releaseArtistDiscographyMemory() {
    if (!artistDiscographyState) return;
    artistDiscographyReqId += 1;
    artistReleaseTracksReqId += 1;
    artistDiscographyState = null;
  }

  async function loadArtistDiscography(artistKey, artistName) {
    const cleanName = String(artistName || "").trim();
    if (!cleanName || !invoke) return;
    const reqId = ++artistDiscographyReqId;
    artistReleaseTracksReqId += 1;
    artistDiscographyState = {
      artistKey,
      artistName: cleanName,
      loading: true,
      error: null,
      data: null,
      activeTab: "all",
      expandedReleaseId: null,
      expandedRelease: null,
      expandedTracksLoading: false,
      expandedTracks: null,
      expandedTracksError: null
    };
    if (activeTab === "collection" && collectionView?.key === artistKey) {
      renderCollectionView();
    }
    try {
      const data = await invoke("get_artist_discography", { artistName: cleanName });
      if (
        reqId !== artistDiscographyReqId ||
        activeTab !== "collection" ||
        !collectionView ||
        collectionView.key !== artistKey ||
        !artistDiscographyState
      ) {
        return;
      }
      artistDiscographyState.loading = false;
      artistDiscographyState.error = null;
      artistDiscographyState.data = data || {
        artist_name: cleanName,
        albums: [],
        singles: [],
        collaborations: [],
        sources_used: [],
        wikipedia_url: ""
      };
      if (collectionView && collectionView.key === artistKey && !collectionView.cover_url) {
        const allRels = [
          ...(Array.isArray(artistDiscographyState.data.albums) ? artistDiscographyState.data.albums : []),
          ...(Array.isArray(artistDiscographyState.data.singles) ? artistDiscographyState.data.singles : []),
          ...(Array.isArray(artistDiscographyState.data.collaborations) ? artistDiscographyState.data.collaborations : [])
        ];
        const firstVerifiedCover = allRels.find((r) => r?.artwork_verified && r?.cover_url)?.cover_url || "";
        if (firstVerifiedCover) {
          collectionView.cover_url = firstVerifiedCover;
        }
      }
      renderCollectionView();
    } catch (err) {
      if (
        reqId !== artistDiscographyReqId ||
        activeTab !== "collection" ||
        !collectionView ||
        collectionView.key !== artistKey ||
        !artistDiscographyState
      ) {
        return;
      }
      artistDiscographyState.loading = false;
      artistDiscographyState.error = String(err || "Could not load discography right now.");
      renderCollectionView();
    }
  }

  async function toggleDiscographyRelease(release) {
    if (!artistDiscographyState || !release || !invoke) return;
    if (artistDiscographyState.expandedReleaseId === release.id) {
      artistReleaseTracksReqId += 1;
      artistDiscographyState.expandedReleaseId = null;
      artistDiscographyState.expandedRelease = null;
      artistDiscographyState.expandedTracksLoading = false;
      artistDiscographyState.expandedTracks = null;
      artistDiscographyState.expandedTracksError = null;
      renderCollectionView();
      return;
    }
    const artistKey = artistDiscographyState.artistKey;
    const reqId = ++artistReleaseTracksReqId;
    artistDiscographyState.expandedReleaseId = release.id;
    artistDiscographyState.expandedRelease = release;
    artistDiscographyState.expandedTracksLoading = true;
    artistDiscographyState.expandedTracks = null;
    artistDiscographyState.expandedTracksError = null;
    renderCollectionView();
    try {
      const tracks = await invoke("get_release_tracks", {
        artistName: release.artist_credit || artistDiscographyState.artistName,
        releaseTitle: release.title || "",
        itunesCollectionId: Number(release.itunes_collection_id || 0) || null,
        deezerAlbumId: Number(release.deezer_album_id || 0) || null,
        mbReleaseGroupId: release.mb_release_group_id || null
      });
      if (
        reqId !== artistReleaseTracksReqId ||
        activeTab !== "collection" ||
        !collectionView ||
        collectionView.key !== artistKey ||
        !artistDiscographyState ||
        artistDiscographyState.expandedReleaseId !== release.id
      ) {
        return;
      }
      artistDiscographyState.expandedTracksLoading = false;
      artistDiscographyState.expandedTracks = Array.isArray(tracks) ? tracks : [];
      artistDiscographyState.expandedTracksError = null;
      if (artistDiscographyState.expandedTracks.length && invoke) {
        const pfArtist = release.artist_credit || artistDiscographyState.artistName || "";
        const pfAlbum = release.title || "";
        invoke("prefetch_album_tracks", {
          tracks: artistDiscographyState.expandedTracks.slice(0, 4).map((tr) => ({
            artist: String(tr.artist || pfArtist),
            title: String(tr.title || ""),
            album: String(pfAlbum),
            duration_sec: Math.max(0, Math.round(Number(tr.duration_sec) || 0))
          }))
        }).catch?.(() => {});
      }
      renderCollectionView();
    } catch (err) {
      if (
        reqId !== artistReleaseTracksReqId ||
        !artistDiscographyState ||
        artistDiscographyState.expandedReleaseId !== release.id
      ) {
        return;
      }
      artistDiscographyState.expandedTracksLoading = false;
      artistDiscographyState.expandedTracks = [];
      artistDiscographyState.expandedTracksError = String(err || "Could not load tracklist.");
      renderCollectionView();
    }
  }

  function discoArtFallbackHtml(title) {
    const ch = (String(title || "?").trim().charAt(0) || "?").toUpperCase();
    return `
      <div class="disco-art-fallback" aria-hidden="true">
        <div class="disco-vinyl-ring"></div>
        <span>${esc(ch)}</span>
      </div>
    `;
  }

  function renderDiscographyReleaseCard(rel, isExpanded) {
    const safeCover = rel.artwork_verified ? safeImageUrl(rel.cover_url) : "";
    const metaBits = [rel.release_year || "", rel.release_type || ""].filter(Boolean);
    if (rel.track_count > 1 && rel.category !== "collaboration") {
      metaBits.push(`${rel.track_count} tracks`);
    }
    const showCredit = rel.category === "collaboration" && rel.artist_credit;
    return `
      <div class="disco-card ${isExpanded ? "is-expanded" : ""}" data-disco-release-id="${esc(rel.id)}" role="button" tabindex="0" aria-expanded="${isExpanded ? "true" : "false"}" title="View tracklist for ${esc(rel.title)}">
        <div class="disco-art">
          ${safeCover
            ? `<img class="disco-art-img" src="${esc(safeCover)}" alt="${esc(rel.title)}" loading="lazy" data-disco-fallback-title="${esc(rel.title)}" />`
            : discoArtFallbackHtml(rel.title)
          }
          <button type="button" class="disco-art-play" data-disco-play-release="${esc(rel.id)}" aria-label="Play ${esc(rel.title)}" title="Play ${esc(rel.title)}">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><polygon points="8,5 19,12 8,19"></polygon></svg>
          </button>
        </div>
        <div class="disco-card-body">
          <div class="disco-card-title">${esc(rel.title)}</div>
          ${showCredit ? `<div class="disco-card-credit">${esc(rel.artist_credit)}</div>` : ""}
          <div class="disco-card-meta">${esc(metaBits.join(" · ") || rel.release_type || "Release")}</div>
        </div>
      </div>
    `;
  }

  function renderExpandedReleaseDrawer(ds, savedTitleSet, isSpCol) {
    const rel = ds?.expandedRelease;
    if (!rel) return "";
    const safeCover = rel.artwork_verified ? safeImageUrl(rel.cover_url) : "";
    const tracks = Array.isArray(ds.expandedTracks) ? ds.expandedTracks : [];
    const metaBits = [rel.artist_credit || ds.artistName, rel.release_type, rel.release_year].filter(Boolean);
    return `
      <div class="disco-drawer disco-focused-stage panel-box" id="disco-release-drawer">
        <div class="disco-stage-left">
          <div class="disco-stage-art">
            ${safeCover
              ? `<img class="disco-art-img" src="${esc(safeCover)}" alt="${esc(rel.title)}" data-disco-fallback-title="${esc(rel.title)}" />`
              : discoArtFallbackHtml(rel.title)
            }
          </div>
          <div class="disco-drawer-info">
            <div class="disco-drawer-kicker">${esc(rel.release_type || "Release")}${rel.release_year ? ` · ${esc(rel.release_year)}` : ""}</div>
            <h3 class="disco-drawer-title">${esc(rel.title)}</h3>
            <div class="disco-drawer-sub">${esc(metaBits.join(" · "))}</div>
          </div>
          <div class="disco-drawer-actions">
            <button type="button" class="${isSpCol ? "btn-spotify" : "btn-primary"} disco-drawer-play-btn" id="btn-disco-drawer-play">Play Release</button>
            <button type="button" class="btn-secondary disco-drawer-close-btn" id="btn-disco-drawer-close" aria-label="Close tracklist">Close</button>
          </div>
        </div>
        <div class="disco-drawer-body disco-stage-right">
          ${ds.expandedTracksLoading
            ? `<div class="disco-drawer-status">Loading verified tracklist for ${esc(rel.title)}…</div>`
            : ds.expandedTracksError
              ? `<div class="disco-drawer-status is-error">${esc(ds.expandedTracksError)}</div>`
              : !tracks.length
                ? `<div class="disco-drawer-status">Tracklist metadata wasn't available for this release — press <strong>Play Release</strong> above to search &amp; listen directly.</div>`
                : `<div class="disco-track-list">
                    ${tracks.map((tr, i) => {
                      const normTitle = String(tr.title || "").trim().toLowerCase();
                      const inLib = normTitle && savedTitleSet.has(normTitle);
                      return `
                        <div class="disco-track-row" data-disco-track-idx="${i}" role="button" tabindex="0">
                          <span class="disco-track-num">${tr.track_number || (i + 1)}</span>
                          <div class="disco-track-main">
                            <div class="disco-track-title">${esc(tr.title)}${inLib ? `<span class="disco-in-lib-tag">In library</span>` : ""}</div>
                            ${tr.artist && tr.artist.toLowerCase() !== ds.artistName.toLowerCase() ? `<div class="disco-track-artist">${esc(tr.artist)}</div>` : ""}
                          </div>
                          <span class="disco-track-dur">${tr.duration_sec > 0 ? fmtTime(tr.duration_sec) : ""}</span>
                        </div>
                      `;
                    }).join("")}
                  </div>`
          }
        </div>
      </div>
    `;
  }

  function renderArtistDiscographySection(cv, savedTracks, isSpCol) {
    const ds = artistDiscographyState && artistDiscographyState.artistKey === cv.key ? artistDiscographyState : null;
    if (!ds) return "";

    if (ds.loading) {
      return `
        <section class="disco-section panel-box" id="artist-discography-section">
          <div class="disco-header">
            <div>
              <h2 class="disco-heading">Discography</h2>
              <div class="disco-sub">Aggregating albums, singles &amp; collaborations with verified artwork…</div>
            </div>
          </div>
          <div class="disco-skeleton-grid" aria-hidden="true">
            ${Array.from({ length: 6 }).map(() => `
              <div class="disco-skeleton-card">
                <div class="disco-skeleton-art"></div>
                <div class="disco-skeleton-line"></div>
                <div class="disco-skeleton-line short"></div>
              </div>
            `).join("")}
          </div>
        </section>
      `;
    }

    if (ds.error) {
      return `
        <section class="disco-section panel-box" id="artist-discography-section">
          <div class="disco-header">
            <div>
              <h2 class="disco-heading">Discography</h2>
              <div class="disco-sub">${esc(ds.error)}</div>
            </div>
            <button type="button" class="btn-secondary" id="btn-disco-retry" style="height:32px;padding:0 12px;font-size:12px">Retry</button>
          </div>
        </section>
      `;
    }

    const data = ds.data || { albums: [], singles: [], collaborations: [], sources_used: [], wikipedia_url: "" };
    const albums = Array.isArray(data.albums) ? data.albums : [];
    const singles = Array.isArray(data.singles) ? data.singles : [];
    const collabs = Array.isArray(data.collaborations) ? data.collaborations : [];
    const totalCount = albums.length + singles.length + collabs.length;
    const sourcesText = (data.sources_used || []).length ? `Sources: ${data.sources_used.join(" · ")}` : "Verified metadata";

    const savedTitleSet = new Set(
      (savedTracks || []).map((t) => String(t.title || "").trim().toLowerCase()).filter(Boolean)
    );

    const tab = ds.activeTab || "all";
    const renderGroup = (label, list) => {
      const remaining = ds.expandedReleaseId
        ? list.filter((r) => r.id !== ds.expandedReleaseId)
        : list;
      if (!remaining.length) return "";
      return `
        <div class="disco-group">
          <div class="disco-group-head">
            <h3 class="disco-group-title">${esc(label)}</h3>
            <span class="disco-group-count">${remaining.length}</span>
          </div>
          <div class="disco-grid">
            ${remaining.map((rel) => renderDiscographyReleaseCard(rel, false)).join("")}
          </div>
        </div>
      `;
    };

    let contentHtml = "";
    if (!totalCount) {
      contentHtml = `<div class="disco-empty">No official discography releases were found for ${esc(cv.title)} across MusicBrainz, Deezer, Apple, or Wikipedia.</div>`;
    } else if (tab === "albums") {
      contentHtml = albums.length
        ? renderGroup("Albums", albums)
        : `<div class="disco-empty">No full-length albums found for ${esc(cv.title)}.</div>`;
    } else if (tab === "singles") {
      contentHtml = singles.length
        ? renderGroup("Singles & EPs", singles)
        : `<div class="disco-empty">No singles or EPs found for ${esc(cv.title)}.</div>`;
    } else if (tab === "collaborations") {
      contentHtml = collabs.length
        ? renderGroup("Collaborations", collabs)
        : `<div class="disco-empty">No collaborations or split releases found for ${esc(cv.title)}.</div>`;
    } else {
      contentHtml = [
        renderGroup("Albums", albums),
        renderGroup("Singles & EPs", singles),
        renderGroup("Collaborations", collabs)
      ].filter(Boolean).join("");
    }

    return `
      <section class="disco-section panel-box" id="artist-discography-section">
        <div class="disco-header">
          <div>
            <h2 class="disco-heading">Discography</h2>
            <div class="disco-sub">${esc(sourcesText)} · Click any release to inspect tracks</div>
          </div>
          <div class="disco-tabs" role="tablist" aria-label="Discography filter">
            <button type="button" class="disco-tab ${tab === "all" ? "active" : ""}" data-disco-tab="all" role="tab" aria-selected="${tab === "all" ? "true" : "false"}">All <span>${totalCount}</span></button>
            <button type="button" class="disco-tab ${tab === "albums" ? "active" : ""}" data-disco-tab="albums" role="tab" aria-selected="${tab === "albums" ? "true" : "false"}">Albums <span>${albums.length}</span></button>
            <button type="button" class="disco-tab ${tab === "singles" ? "active" : ""}" data-disco-tab="singles" role="tab" aria-selected="${tab === "singles" ? "true" : "false"}">Singles &amp; EPs <span>${singles.length}</span></button>
            <button type="button" class="disco-tab ${tab === "collaborations" ? "active" : ""}" data-disco-tab="collaborations" role="tab" aria-selected="${tab === "collaborations" ? "true" : "false"}">Collaborations <span>${collabs.length}</span></button>
          </div>
        </div>
        ${ds.expandedRelease ? renderExpandedReleaseDrawer(ds, savedTitleSet, isSpCol) : ""}
        ${contentHtml}
      </section>
    `;
  }

  function bindArtistDiscographyEvents(main, cv, isSpCol) {
    const ds = artistDiscographyState && artistDiscographyState.artistKey === cv.key ? artistDiscographyState : null;
    if (!ds) return;

    // CSP-safe artwork fallback if any remote cover image fails to load
    main.querySelectorAll(".disco-art-img").forEach((img) => {
      img.addEventListener("error", () => {
        const parent = img.parentElement;
        if (!parent) return;
        const title = img.dataset.discoFallbackTitle || "?";
        img.remove();
        const wrap = document.createElement("div");
        wrap.innerHTML = discoArtFallbackHtml(title);
        if (wrap.firstElementChild) {
          parent.insertBefore(wrap.firstElementChild, parent.firstChild);
        }
      });
    });

    $("btn-disco-retry")?.addEventListener("click", () => {
      loadArtistDiscography(cv.key, cv.title);
    });

    main.querySelectorAll("[data-disco-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        if (!artistDiscographyState) return;
        artistDiscographyState.activeTab = btn.dataset.discoTab || "all";
        renderCollectionView();
      });
    });

    const data = ds.data || { albums: [], singles: [], collaborations: [] };
    const releaseMap = new Map();
    for (const rel of [...(data.albums || []), ...(data.singles || []), ...(data.collaborations || [])]) {
      releaseMap.set(rel.id, rel);
    }

    const playDiscographyQuery = (artist, title, label, coverUrl = "") => {
      if (isSpCol) {
        spPlayQueue(
          [{
            id: `disco:${artist}:${title}`,
            title,
            artist,
            album: label || title,
            duration_sec: 210,
            thumbnail_url: coverUrl || ""
          }],
          0,
          label || title,
          null,
          false
        );
        return;
      }
      invoke?.("search_and_play", {
        query: `${artist} ${title} official audio`,
        label: label || `${artist} — ${title}`
      });
    };

    const playDiscoAlbumQueue = async (rel, tracks, startIdx = 0) => {
      if (!rel) return;
      let list = Array.isArray(tracks) ? tracks : [];
      const artistName = rel.artist_credit || cv.title || "";
      const label = `${artistName} · ${rel.title}`;
      const cover = rel.artwork_verified ? (rel.cover_url || "") : "";
      if (!list.length && invoke) {
        try {
          const fetched = await invoke("get_release_tracks", {
            artistName,
            releaseTitle: rel.title || "",
            itunesCollectionId: Number(rel.itunes_collection_id || 0) || null,
            deezerAlbumId: Number(rel.deezer_album_id || 0) || null,
            mbReleaseGroupId: rel.mbid || rel.mb_release_group_id || null
          });
          if (Array.isArray(fetched) && fetched.length) {
            list = fetched;
          }
        } catch (_e) {}
      }
      if (!list.length) {
        playDiscographyQuery(artistName, rel.title, label, cover);
        return;
      }
      if (isSpCol) {
        spPlayQueue(
          list.map((item, i) => ({
            id: `disco::${rel.id || rel.title}::${i}`,
            title: item.title,
            artist: item.artist || artistName,
            album: rel.title,
            duration_sec: Number(item.duration_sec) || 210,
            thumbnail_url: cover
          })),
          startIdx,
          label,
          null,
          false
        );
        return;
      }
      const discoPrefix = `disco::${rel.id || rel.title}::`;
      const clampedIdx = Math.max(0, Math.min(startIdx, list.length - 1));
      const syncDiscoRows = (activeIdx) => {
        main.querySelectorAll("[data-disco-track-idx]").forEach((r) => {
          const rIdx = Number(r.dataset.discoTrackIdx);
          const active = rIdx === activeIdx;
          r.classList.toggle("is-playing", active);
          const numEl = r.querySelector(".disco-track-num");
          if (numEl) numEl.innerHTML = active ? "&#9654;" : String(rIdx + 1);
        });
      };
      const sameDiscoQueueLoaded = Boolean(
        state &&
        Array.isArray(state.tracks) &&
        state.tracks.length === list.length &&
        state.tracks[0]?.id === `${discoPrefix}0`
      );
      if (sameDiscoQueueLoaded) {
        state.current_idx = clampedIdx;
        state.position_sec = 0;
        state.is_playing = true;
        renderTransport();
        syncDiscoRows(clampedIdx);
        invoke?.("select_track", { idx: clampedIdx });
        return;
      }
      const prevVidById = new Map(
        (state?.tracks || [])
          .filter((x) => x?.id && x?.video_id)
          .map((x) => [x.id, x.video_id])
      );
      const ytTracks = list.map((item, i) => {
        const rowId = `${discoPrefix}${i}`;
        return {
          id: rowId,
          video_id: prevVidById.get(rowId) || window.FreqQA?.getVerifiedVideoIdSync?.(item.artist || artistName, item.title) || "",
          title: item.title,
          artist: item.artist || artistName,
          album: rel.title,
          genre: "",
          thumbnail_url: cover,
          duration_sec: Math.max(0, Math.round(Number(item.duration_sec) || 0)),
          lyrics: []
        };
      });
      if (state) {
        state.tracks = ytTracks;
        state.current_idx = clampedIdx;
        state.position_sec = 0;
        state.is_playing = true;
        renderTransport();
      }
      syncDiscoRows(clampedIdx);
      invoke?.("play_collection_tracks", {
        tracks: ytTracks,
        startIdx: clampedIdx,
        label,
        playlistId: null,
        shuffle: false,
        radioContext: null
      });
    };

    main.querySelectorAll("[data-disco-play-release]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const rel = releaseMap.get(btn.dataset.discoPlayRelease);
        if (!rel) return;
        const preloaded = ds.expandedReleaseId === rel.id && Array.isArray(ds.expandedTracks) ? ds.expandedTracks : [];
        playDiscoAlbumQueue(rel, preloaded, 0);
      });
    });

    main.querySelectorAll("[data-disco-release-id]").forEach((card) => {
      const openRel = () => {
        const rel = releaseMap.get(card.dataset.discoReleaseId);
        if (rel) toggleDiscographyRelease(rel);
      };
      card.addEventListener("click", openRel);
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openRel();
        }
      });
    });

    $("btn-disco-drawer-close")?.addEventListener("click", () => {
      if (ds.expandedRelease) toggleDiscographyRelease(ds.expandedRelease);
    });

    $("btn-disco-drawer-play")?.addEventListener("click", () => {
      playDiscoAlbumQueue(ds.expandedRelease, ds.expandedTracks, 0);
    });

    main.querySelectorAll("[data-disco-track-idx]").forEach((row) => {
      const playRow = () => {
        const idx = Number(row.dataset.discoTrackIdx);
        const tracks = Array.isArray(ds.expandedTracks) ? ds.expandedTracks : [];
        if (!ds.expandedRelease || !tracks[idx]) return;
        playDiscoAlbumQueue(ds.expandedRelease, tracks, idx);
      };
      row.addEventListener("click", playRow);
      row.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          playRow();
        }
      });
    });
  }
  function openPlaylistArtistView(artist, returnTab = "library", isSpotify = false) {
    if (!artist) return;
    releaseArtistDiscographyMemory();
    const fromText = artist.playlists?.length ? `From ${artist.playlists.join(", ")}` : "From your playlists";
    const key = `${isSpotify ? "sp_pl_artist" : "pl_artist"}:${artist.key}`;
    collectionView = {
      key,
      kind: isSpotify ? "sp_playlist_artist" : "playlist_artist",
      id: artist.channel_id || "",
      title: artist.name,
      kicker: "",
      subtitle: fromText,
      cover_url: artist.thumbnail_url || "",
      query: "",
      returnTab,
      tracks: Array.isArray(artist.tracks) ? [...artist.tracks] : [],
      loading: false,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;
    loadArtistDiscography(key, artist.name);
  }

  function renderSpotifyLibrary() {
    const main = $("main-view");
    const q = ($("search-input").value || "").trim().toLowerCase();
    const spPlaylists = state.spotify_playlists || [];
    const spLiked = state.spotify_liked_tracks || [];

    const filteredPlaylists = spPlaylists.filter((pl) => !q || String(pl.title || "").toLowerCase().includes(q));
    const spSources = [
      { sourceTitle: "Liked Songs", tracks: spLiked },
      ...spPlaylists.map((pl) => ({ sourceTitle: pl.title, tracks: pl.tracks || [] }))
    ];
    queueArtistReferenceSync(spSources);
    const allPlaylistArtists = extractPlaylistArtists(spSources, [])
      .filter((a) => !q || a.name.toLowerCase().includes(q));

    const visiblePlaylistArtists = libraryShowAllPlaylistArtists ? allPlaylistArtists : allPlaylistArtists.slice(0, 50);
    const artistByKey = new Map(allPlaylistArtists.map((a) => [a.key, a]));

    const likedArt = buildPlaylistArtwork(spLiked);
    const plCards = [
      ...(!q || "liked songs".includes(q) ? [
        renderCard(
          { collage: likedArt.collage, thumb: likedArt.thumb, title: "Liked Songs", sub: `Spotify • ${spLiked.length} tracks` },
          { attrs: `data-sp-lib-liked="1"` }
        )
      ] : []),
      ...filteredPlaylists.map((pl) => {
        const art = buildPlaylistArtwork(pl.tracks || [], pl.cover_url || "");
        return renderCard(
          {
            collage: art.collage,
            thumb: art.thumb,
            title: pl.title,
            sub: `Spotify Playlist • ${(pl.tracks || []).length} tracks`
          },
          {
            active: spActivePlaylistId === pl.id,
            attrs: `data-sp-lib-pl="${esc(pl.id)}"`,
            cardAction: `<button type="button" class="card-corner-delete" data-sp-lib-pl-delete="${esc(pl.id)}" data-pl-title="${esc(pl.title)}" aria-label="Delete ${esc(pl.title)}" title="Delete playlist"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>`
          }
        );
      })
    ].join("");

    main.innerHTML = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker" style="color:#4ade80">SPOTIFY COLLECTION</div>
          <h1 class="shelf-title">Spotify Library</h1>
        </div>
        <button type="button" class="btn-spotify" id="btn-sp-lib-import" style="height:34px;padding:0 14px;font-size:12.5px">+ Import Spotify Playlist</button>
      </div>

      ${allPlaylistArtists.length ? `
        <section class="shelf" id="lib-shelf-artists">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">FROM YOUR PLAYLISTS</div>
              <h2 class="shelf-title sm">Your Artists</h2>
            </div>
            <div class="explore-header-actions">
              <span class="explore-count-meta">Showing ${visiblePlaylistArtists.length} of ${allPlaylistArtists.length}</span>
              ${allPlaylistArtists.length > 50 ? `<button type="button" class="more-btn" id="btn-lib-toggle-pl-artists">${libraryShowAllPlaylistArtists ? "Show top 50" : `Show all (${allPlaylistArtists.length})`}</button>` : ""}
            </div>
          </div>
          <div class="explore-spotlight-grid lib-artists-compact-grid">
            ${visiblePlaylistArtists.map((a) => renderLibraryPlaylistArtistCard(a, true)).join("")}
          </div>
        </section>
      ` : ""}

      <section class="shelf" id="lib-shelf-playlists">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">IMPORTED FROM PREVIOUS SPOTIFY ACCOUNT</div>
            <h2 class="shelf-title sm">Your Spotify Playlists</h2>
          </div>
          <span style="color:var(--text-muted);font-size:13px">${spPlaylists.length + 1} collections</span>
        </div>
        ${renderCarouselRow(plCards, "Your Spotify Playlists")}
      </section>
    `;

    $("btn-sp-lib-import")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
    main.querySelector("[data-sp-lib-liked]")?.addEventListener("click", () => openSpotifyLikedView("library"));
    main.querySelectorAll("[data-sp-lib-pl]").forEach((el) => {
      el.addEventListener("click", () => openSpotifyPlaylistView(el.dataset.spLibPl, "library"));
    });
    main.querySelectorAll("[data-sp-lib-pl-delete]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openDeletePlaylistModal(btn.dataset.spLibPlDelete, btn.dataset.plTitle || "Playlist", true);
      });
    });
    $("btn-lib-toggle-pl-artists")?.addEventListener("click", () => {
      libraryShowAllPlaylistArtists = !libraryShowAllPlaylistArtists;
      renderSpotifyLibrary();
    });
    main.querySelectorAll("[data-pl-artist-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const artist = artistByKey.get(el.dataset.plArtistKey);
        if (artist) openPlaylistArtistView(artist, "library", true);
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "library", reopenStage: false });
      });
    });
    bindCarousels(main);
  }

  function renderLibrary() {
    if (isSpotifyMode()) {
      renderSpotifyLibrary();
      return;
    }
    const main = $("main-view");
    const q = ($("search-input").value || "").trim().toLowerCase();
    const playlists = state.playlists || [];
    const allChannels = state.subscribed_artists || [];

    // Trigger lightweight background prefetch of uncached YouTube playlists so every playlist's artists & collage artwork load here
    prefetchLibraryPlaylists();
    const isScanningPlaylists = libraryPlaylistPrefetch.inflight.size > 0;

    // Parse & deduplicate artists from Liked Music + all cached YouTube playlists (not ranked by track count)
    const playlistSources = [
      { sourceTitle: "Liked Music", tracks: state.liked_tracks || [] },
      ...playlists.map((pl) => ({
        sourceTitle: pl.title,
        tracks: collectionCache[`pl:${pl.id}`] || []
      }))
    ];
    const allPlaylistArtists = extractPlaylistArtists(playlistSources, allChannels);
    queueArtistReferenceSync(playlistSources);
    const playlistArtistKeys = new Set(allPlaylistArtists.map((a) => a.key));

    const filteredPlaylists = playlists.filter((pl) => !q || String(pl.title || "").toLowerCase().includes(q));
    const filteredPlaylistArtists = allPlaylistArtists.filter((a) => !q || a.name.toLowerCase().includes(q));
    const filteredChannels = allChannels.filter((c) => !q || String(c.name || "").toLowerCase().includes(q));

    const visiblePlaylistArtists = libraryShowAllPlaylistArtists
      ? filteredPlaylistArtists
      : filteredPlaylistArtists.slice(0, 50);
    const visibleChannels = libraryShowAllArtists
      ? filteredChannels
      : filteredChannels.slice(0, 5);

    const playlistArtistByKey = new Map(allPlaylistArtists.map((a) => [a.key, a]));

    let html = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker">YOUR COLLECTION</div>
          <h1 class="shelf-title">Library</h1>
        </div>
      </div>
    `;

    // 1. Artists Parsed from Your Playlists (front and center above playlists)
    if (filteredPlaylistArtists.length || isScanningPlaylists) {
      html += `
        <section class="shelf" id="lib-shelf-artists">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">FROM YOUR PLAYLISTS</div>
              <h2 class="shelf-title sm">Your Artists</h2>
            </div>
            <div class="explore-header-actions">
              ${isScanningPlaylists
                ? `<span class="explore-count-meta">Scanning playlists… (${filteredPlaylistArtists.length} found)</span>`
                : `<span class="explore-count-meta">Showing ${visiblePlaylistArtists.length} of ${filteredPlaylistArtists.length}</span>`
              }
              ${filteredPlaylistArtists.length > 50 ? `<button type="button" class="more-btn" id="btn-lib-toggle-pl-artists">${libraryShowAllPlaylistArtists ? "Show top 50" : `Show all (${filteredPlaylistArtists.length})`}</button>` : ""}
            </div>
          </div>
          ${visiblePlaylistArtists.length
            ? `<div class="explore-spotlight-grid lib-artists-compact-grid">${visiblePlaylistArtists.map((a) => renderLibraryPlaylistArtistCard(a, false)).join("")}</div>`
            : `<div class="panel-box" style="padding:18px;color:var(--text-muted);font-size:13px">Scanning your YouTube playlists for artists…</div>`
          }
        </section>
      `;
    }

    // 2. YouTube Account Playlists (beneath Artists, with multi-artist collage covers & quick delete)
    const likedArt = buildPlaylistArtwork(state.liked_tracks || []);
    const plCards = [
      ...(!q || "liked music".includes(q) ? [
        renderCard(
          { collage: likedArt.collage, thumb: likedArt.thumb, title: "Liked Music", sub: `Auto playlist • ${(state.liked_tracks || []).length} tracks` },
          { attrs: `data-lib-liked="1"` }
        )
      ] : []),
      ...filteredPlaylists.map((pl) => {
        const cachedTracks = collectionCache[`pl:${pl.id}`] || [];
        const art = buildPlaylistArtwork(cachedTracks);
        return renderCard(
          { collage: art.collage, thumb: art.thumb, title: pl.title, sub: `Playlist • ${pl.item_count} tracks` },
          {
            active: state.selected_playlist_id === pl.id,
            attrs: `data-lib-pl-id="${esc(pl.id)}" data-lib-pl-title="${esc(pl.title)}"`,
            cardAction: `<button type="button" class="card-corner-delete" data-lib-pl-delete="${esc(pl.id)}" data-pl-title="${esc(pl.title)}" aria-label="Delete ${esc(pl.title)}" title="Delete playlist"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg></button>`
          }
        );
      })
    ].join("");

    html += `
      <section class="shelf" id="lib-shelf-playlists">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">FROM YOUR YOUTUBE ACCOUNT</div>
            <h2 class="shelf-title sm">Your Playlists</h2>
          </div>
          <span style="color:var(--text-muted);font-size:13px">${playlists.length + 1} collections</span>
        </div>
        ${plCards ? renderCarouselRow(plCards, "Your Playlists") : `<div class="panel-box" style="padding:18px;color:var(--text-muted);font-size:13px">No playlists match "${esc(q)}".</div>`}
      </section>
    `;

    // 3. Subscribed YouTube Channels (distinct from Playlist Artists)
    if (filteredChannels.length) {
      html += `
        <section class="shelf" id="lib-shelf-channels">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">YOUTUBE SUBSCRIPTIONS</div>
              <h2 class="shelf-title sm">Subscribed Channels</h2>
            </div>
            <div class="explore-header-actions">
              <span class="explore-count-meta">Showing ${visibleChannels.length} of ${filteredChannels.length}</span>
              ${filteredChannels.length > 5 ? `<button type="button" class="more-btn" id="btn-lib-toggle-artists">${libraryShowAllArtists ? "Show top 5" : `Show all (${filteredChannels.length})`}</button>` : ""}
            </div>
          </div>
          <div class="explore-spotlight-grid">
            ${visibleChannels.map((c) => renderLibraryChannelCard(c, playlistArtistKeys)).join("")}
          </div>
        </section>
      `;
    }

    main.innerHTML = html;

    main.querySelector("[data-lib-liked]")?.addEventListener("click", () => {
      openLikedView("library");
    });
    main.querySelectorAll("[data-lib-pl-id]").forEach((el) => {
      el.addEventListener("click", () => {
        openPlaylistView(el.dataset.libPlId, el.dataset.libPlTitle, "library");
      });
      el.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        openPlaylistContextMenu(e.clientX, e.clientY, el.dataset.libPlId, el.dataset.libPlTitle);
      });
    });
    main.querySelectorAll("[data-lib-pl-delete]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        openDeletePlaylistModal(btn.dataset.libPlDelete, btn.dataset.plTitle || "Playlist", false);
      });
    });
    $("btn-lib-toggle-pl-artists")?.addEventListener("click", () => {
      libraryShowAllPlaylistArtists = !libraryShowAllPlaylistArtists;
      renderLibrary();
    });
    $("btn-lib-toggle-artists")?.addEventListener("click", () => {
      libraryShowAllArtists = !libraryShowAllArtists;
      renderLibrary();
    });
    main.querySelectorAll("[data-pl-artist-key]").forEach((el) => {
      el.addEventListener("click", () => {
        const artist = playlistArtistByKey.get(el.dataset.plArtistKey);
        if (artist) openPlaylistArtistView(artist, "library", false);
      });
    });
    main.querySelectorAll("[data-ch-id]").forEach((el) => {
      el.addEventListener("click", () => {
        openChannelView(el.dataset.chId, el.dataset.chName, "library", {
          thumb: el.dataset.chThumb || "",
          genre: el.dataset.chGenre || ""
        });
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "library", reopenStage: false });
      });
    });
    bindCarousels(main);
  }

  // Non-disruptive Collection Browse Page (Playlists, Liked Music, Genre Mixes)
  function openLikedView(returnTab = "library") {
    const tracks = Array.isArray(state?.liked_tracks) ? [...state.liked_tracks] : [];
    collectionView = {
      key: "liked",
      kind: "liked",
      id: "",
      title: "Liked Music",
      kicker: "AUTO PLAYLIST",
      subtitle: "Songs you've liked on YouTube Music and FREQ",
      query: "",
      returnTab,
      tracks,
      loading: false,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;
  }

  function openPlaylistView(playlistId, playlistTitle, returnTab = "library", startEditing = false) {
    const pid = String(playlistId || "").trim();
    if (!pid) return;
    const title = String(playlistTitle || "Playlist").trim();
    const key = `pl:${pid}`;
    const cached = collectionCache[key];
    collectionEditMode = !!startEditing;
    collectionView = {
      key,
      kind: "playlist",
      id: pid,
      title,
      kicker: "YOUTUBE PLAYLIST",
      subtitle: "Browse or edit tracks without interrupting what's currently playing",
      query: "",
      returnTab,
      tracks: cached ? [...cached] : [],
      loading: !cached,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;

    if (!cached) {
      fetchCollectionTracks(key, async () => await invoke("browse_playlist_tracks", { playlistId: pid }));
    }
  }

  function openChannelView(channelId, channelName, returnTab = "explore", meta = {}) {
    const cid = String(channelId || "").trim();
    const cname = String(channelName || "YouTube Channel").trim();
    if (!cid) {
      openArtistInfo(cname, { tab: returnTab, reopenStage: false });
      return;
    }
    const matchedSub = (state?.subscribed_artists || []).find((a) => a.channel_id === cid);
    const thumb = meta.thumb || matchedSub?.thumbnail_url || "";
    const genre = meta.genre || matchedSub?.genre || "";
    const key = `ch:${cid}`;
    const cached = collectionCache[key];
    collectionView = {
      key,
      kind: "channel",
      id: cid,
      title: cname,
      kicker: genre ? `YOUTUBE CHANNEL · ${genre.toUpperCase()}` : "YOUTUBE CHANNEL",
      subtitle: "Channel uploads & releases — playback stays untouched until you press Play",
      cover_url: thumb,
      query: "",
      returnTab,
      tracks: cached ? [...cached] : [],
      loading: !cached,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;

    if (!cached) {
      fetchCollectionTracks(key, async () => await invoke("browse_channel_tracks", { channelId: cid, channelName: cname }));
    }
  }

  function openGenreView(genreLabel, query, returnTab = "home", kicker = "YOUR GENRES", kind = "genre", forceRefresh = false) {
    const cleanLabel = String(genreLabel || "Mix").trim();
    const q = String(query || `${cleanLabel} music mix official audio`).trim();
    const key = `genre:${cleanLabel.toLowerCase()}`;
    const cached = !forceRefresh ? collectionCache[key] : null;
    collectionView = {
      key,
      kind,
      id: "",
      title: cleanLabel,
      kicker,
      subtitle: "Personalized tracks based on your listening & taste preferences",
      query: q,
      returnTab,
      tracks: cached ? [...cached] : [],
      loading: !cached,
      error: null
    };
    activeTab = "collection";
    renderAll();
    const mv = $("main-view");
    if (mv) mv.scrollTop = 0;

    if (!cached) {
      fetchCollectionTracks(key, async () => await invoke("browse_genre_tracks", { query: q, genreLabel: cleanLabel }));
    }
  }

  async function fetchCollectionTracks(key, loader) {
    try {
      const tracks = await loader();
      const safe = Array.isArray(tracks) ? tracks : [];
      collectionCache[key] = safe;
      if (collectionView && collectionView.key === key) {
        collectionView.tracks = [...safe];
        collectionView.loading = false;
        collectionView.error = null;
        if (activeTab === "collection") renderCollectionView();
      }
    } catch (err) {
      if (collectionView && collectionView.key === key) {
        collectionView.loading = false;
        collectionView.error = String(err || "Could not load tracks.");
        if (activeTab === "collection") renderCollectionView();
      }
    }
  }

  function closeCollectionView() {
    collectionEditMode = false;
    releaseArtistDiscographyMemory();
    const target = collectionView?.returnTab || "home";
    activeTab = target;
    renderAll();
  }

  function renderCollectionView() {
    const main = $("main-view");
    if (!collectionView) {
      collectionEditMode = false;
      activeTab = "home";
      renderHome();
      return;
    }

    // Keep Liked Music / Spotify collections live-synced
    const isSpCol = collectionView.kind === "sp_playlist" || collectionView.kind === "sp_liked" || collectionView.kind === "sp_genre" || collectionView.kind === "sp_playlist_artist";
    if (collectionView.kind === "liked") {
      collectionView.tracks = Array.isArray(state?.liked_tracks) ? [...state.liked_tracks] : [];
    } else if (collectionView.kind === "playlist") {
      const matchedPl = (state?.playlists || []).find((p) => p.id === collectionView.id);
      if (matchedPl && matchedPl.title) collectionView.title = matchedPl.title;
    } else if (collectionView.kind === "sp_liked") {
      collectionView.tracks = Array.isArray(state?.spotify_liked_tracks) ? [...state.spotify_liked_tracks] : [];
    } else if (collectionView.kind === "sp_playlist") {
      const matchedSp = (state?.spotify_playlists || []).find((p) => p.id === collectionView.id);
      if (matchedSp) {
        collectionView.title = matchedSp.title;
        collectionView.tracks = Array.isArray(matchedSp.tracks) ? [...matchedSp.tracks] : [];
      }
    }

    const cv = collectionView;
    const isEditableYtPl = cv.kind === "playlist" && (state.playlists || []).some((p) => p.id === cv.id);
    const isEditableSpPl = cv.kind === "sp_playlist" && (state.spotify_playlists || []).some((p) => p.id === cv.id);
    const isEditablePl = isEditableYtPl || isEditableSpPl;
    if (!isEditablePl) collectionEditMode = false;

    const tracks = cv.tracks || [];
    const curVid = isSpCol ? (currentTrack()?.id || "") : (currentTrack()?.video_id || "");
    const likedIds = isSpCol
      ? new Set((state.spotify_liked_tracks || []).map((lt) => lt.id || `${lt.title}::${lt.artist}`))
      : new Set((state.liked_tracks || []).map((lt) => lt.video_id).filter(Boolean));
    const totalSec = tracks.reduce((sum, t) => sum + (Number(t.duration_sec) || 0), 0);
    const totalMins = Math.round(totalSec / 60);

    const backLabel = cv.returnTab === "home"
      ? "Back to Home"
      : cv.returnTab === "explore"
        ? "Back to Explore"
        : cv.returnTab === "library"
          ? "Back to Library"
          : "Back";

    // Build diverse multi-artist cover collage for playlists (never letting a single track dominate) or single cover for channels/artists
    const isChannelCover = cv.kind === "channel" || cv.kind === "playlist_artist" || cv.kind === "sp_playlist_artist";
    const isPlaylistKind = cv.kind === "playlist" || cv.kind === "sp_playlist" || cv.kind === "liked" || cv.kind === "sp_liked";
    let coverHtml;
    if (isChannelCover) {
      const firstThumb = cv.cover_url || tracks.find((t) => t.thumbnail_url)?.thumbnail_url || "";
      coverHtml = artHtml(firstThumb, cv.title, true);
    } else if (isPlaylistKind) {
      const art = buildPlaylistArtwork(tracks, cv.cover_url || "");
      if (art.collage && art.collage.length >= 4) {
        coverHtml = `<div class="collection-cover-mosaic">${art.collage.slice(0, 4).map((u) => {
          const cleanU = safeImageUrl(u);
          if (!cleanU) return "";
          const cropCls = isYouTubeLetterboxThumb(cleanU) ? ` class="yt-letterbox-crop"` : "";
          return `<img src="${esc(cleanU)}"${cropCls} alt="" loading="lazy" />`;
        }).join("")}</div>`;
      } else if (art.collage && art.collage.length >= 2) {
        coverHtml = `<div class="collection-cover-mosaic split-2">${art.collage.slice(0, 2).map((u) => {
          const cleanU = safeImageUrl(u);
          if (!cleanU) return "";
          const cropCls = isYouTubeLetterboxThumb(cleanU) ? ` class="yt-letterbox-crop"` : "";
          return `<img src="${esc(cleanU)}"${cropCls} alt="" loading="lazy" />`;
        }).join("")}</div>`;
      } else {
        coverHtml = artHtml(art.thumb || "", cv.title, false);
      }
    } else {
      const uniqueThumbs = [...new Set([cv.cover_url, ...tracks.map((t) => t.thumbnail_url)].map(safeImageUrl).filter(Boolean))].slice(0, 4);
      coverHtml = artHtml(uniqueThumbs[0] || "", cv.title, false);
      if (!cv.cover_url && uniqueThumbs.length >= 4) {
        coverHtml = `<div class="collection-cover-mosaic">${uniqueThumbs.map((u) => {
          const cropCls = isYouTubeLetterboxThumb(u) ? ` class="yt-letterbox-crop"` : "";
          return `<img src="${esc(u)}"${cropCls} alt="" loading="lazy" />`;
        }).join("")}</div>`;
      }
    }

    const isArtistPage = cv.kind === "playlist_artist" || cv.kind === "sp_playlist_artist";
    const discoDs = isArtistPage && artistDiscographyState && artistDiscographyState.artistKey === cv.key
      ? artistDiscographyState
      : null;
    const discoTotalReleases = discoDs?.data
      ? ((discoDs.data.albums?.length || 0) + (discoDs.data.singles?.length || 0) + (discoDs.data.collaborations?.length || 0))
      : 0;

    const metaParts = [];
    if (!cv.loading) {
      if (tracks.length > 0 || !isArtistPage) {
        metaParts.push(`${tracks.length} ${tracks.length === 1 ? "track" : "tracks"}`);
        if (totalMins > 0) metaParts.push(`${totalMins} min`);
      } else if (discoDs?.loading) {
        metaParts.push("Loading discography…");
      } else if (discoTotalReleases > 0) {
        metaParts.push(`${discoTotalReleases} ${discoTotalReleases === 1 ? "release" : "releases"}`);
      }
    }
    if (isArtistPage && cv.subtitle) {
      metaParts.push(cv.subtitle);
    }
    metaParts.push(isSpCol ? "Spotify space · playback stays untouched until you press Play" : "Browsing · playback stays untouched until you press Play");

    const navNote = cv.loading ? "Loading tracklist..." : (cv.kicker || "");
    const canPlayHero = !cv.loading && (tracks.length > 0 || isArtistPage);

    main.innerHTML = `
      <div class="collection-page ${collectionEditMode ? "is-editing-playlist" : ""}">
        <div class="artist-info-nav">
          <button type="button" class="artist-back-btn" id="btn-col-back">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            <span>${esc(backLabel)}</span>
          </button>
          ${navNote ? `<span class="artist-source-note">${esc(navNote)}</span>` : ""}
        </div>

        <div class="panel-box collection-hero">
          <div class="collection-cover ${isChannelCover ? "is-circle" : ""}">${coverHtml}</div>
          <div class="collection-hero-meta">
            ${cv.kicker ? `<div class="shelf-kicker">${esc(cv.kicker)}</div>` : ""}
            <h1 class="collection-hero-title">${esc(cv.title)}</h1>
            <div class="collection-hero-sub">${esc(metaParts.join(" · "))}</div>
            <div class="collection-hero-actions">
              <button type="button" class="${isSpCol ? "btn-spotify" : "btn-primary"}" id="btn-col-play" ${!canPlayHero ? "disabled" : ""}>${cv.kind === "channel" ? "Play Channel" : (isArtistPage && !tracks.length ? "Play Top Tracks" : "Play")}</button>
              <button type="button" class="btn-secondary" id="btn-col-shuffle" ${!canPlayHero ? "disabled" : ""}>Shuffle</button>
              ${cv.kind === "channel" || isArtistPage ? `<button type="button" class="btn-secondary" id="btn-col-artist-info">Artist Info</button>` : ""}
              ${(cv.kind === "channel" || cv.kind === "playlist_artist") && cv.id ? `<button type="button" class="btn-secondary" id="btn-col-open-yt">Open on YouTube ↗</button>` : ""}
              ${isEditablePl ? `<button type="button" class="btn-secondary ${collectionEditMode ? "is-edit-active" : ""}" id="btn-col-edit">${collectionEditMode ? "Done Editing" : "Edit Playlist"}</button>` : ""}
              ${isEditablePl ? `<button type="button" class="btn-secondary" id="btn-col-rename">Rename</button>` : ""}
              ${isEditablePl ? `<button type="button" class="btn-secondary btn-danger-subtle" id="btn-col-delete">Delete Playlist</button>` : ""}
              ${cv.kind === "genre" || cv.kind === "suggested" ? `<button type="button" class="btn-secondary" id="btn-col-refresh" ${cv.loading ? "disabled" : ""}>Refresh Mix</button>` : ""}
            </div>
          </div>
        </div>

        ${isEditablePl && collectionEditMode ? `
          <div class="collection-edit-banner">
            <span><strong>Editing playlist</strong> — click <strong>Remove</strong> on any song to take it out of <em>${esc(cv.title)}</em>, or rename / delete the playlist above.</span>
            <button type="button" class="btn-secondary" id="btn-col-edit-done" style="height:28px;padding:0 12px;font-size:12px">Done</button>
          </div>
        ` : ""}

        ${(!isArtistPage || tracks.length > 0 || cv.loading || cv.error) ? `
          <div class="panel-box" style="padding:14px">
            ${isArtistPage && tracks.length ? `<div class="artist-saved-tracks-head">In Your Playlists</div>` : ""}
            ${cv.loading
              ? `<div style="padding:28px 16px;text-align:center;color:var(--text-muted);font-size:13.5px">Loading tracks for ${esc(cv.title)}...</div>`
              : cv.error
                ? `<div style="padding:24px 16px;text-align:center;color:#f87171;font-size:13.5px">${esc(cv.error)}</div>`
                : !tracks.length
                  ? `<div style="padding:28px 16px;text-align:center;color:var(--text-muted);font-size:13.5px">No tracks found in this collection yet.</div>`
                  : `<div class="track-list">
                      ${tracks.map((t, i) => {
                        const { artist: displayArtist } = resolveTrackArtist(t.artist, t.title);
                        const trackKey = isSpCol ? (t.id || `${t.title}::${t.artist}`) : (t.video_id || "");
                        const isLiked = Boolean(trackKey && likedIds.has(trackKey));
                        const isCurrent = Boolean(curVid && trackKey === curVid);
                        return `
                          <div class="collection-track-row ${isCurrent ? "active" : ""}" data-col-play-idx="${i}">
                            <span class="collection-track-num">${i + 1}</span>
                            <div class="track-thumb">${artHtml(t.thumbnail_url, t.title, false)}</div>
                            <div class="track-info">
                              <div class="track-title">${esc(t.title)}</div>
                              <div class="track-sub">${esc(displayArtist)}${t.album && t.album !== t.title ? ` • ${esc(t.album)}` : ""}</div>
                            </div>
                            <div class="collection-track-actions">
                              <button type="button" class="qp-icon-btn ${isLiked ? "liked" : ""}" data-col-like="${i}" title="${isLiked ? "Liked" : "Like song"}">
                                <svg viewBox="0 0 24 24" width="13" height="13" fill="${isLiked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 9V5a3 3 0 0 0-3-3l-4 9v11h11.28a2 2 0 0 0 2-1.7l1.38-9a2 2 0 0 0-2-2.3H14z"></path><path d="M7 22H4a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2h3"></path></svg>
                              </button>
                              <button type="button" class="qp-icon-btn" data-col-info="${i}" title="More info about ${esc(displayArtist)}">
                                <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line></svg>
                              </button>
                              ${isEditablePl ? `
                                <button type="button" class="qp-icon-btn col-remove-track-btn ${collectionEditMode ? "is-edit-visible" : ""}" data-col-remove="${i}" aria-label="Remove ${esc(t.title)} from playlist" title="Remove from playlist">
                                  <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
                                  ${collectionEditMode ? `<span>Remove</span>` : ""}
                                </button>
                              ` : ""}
                            </div>
                            <div class="track-dur">${t.duration_sec > 0 ? fmtTime(t.duration_sec) : ""}</div>
                          </div>
                        `;
                      }).join("")}
                    </div>`
            }
          </div>
        ` : ""}

        ${isArtistPage ? renderArtistDiscographySection(cv, tracks, isSpCol) : ""}
      </div>
    `;

    const colRadioContext = (cv.kind === "genre" || cv.kind === "suggested") ? cv.title : null;

    $("btn-col-back")?.addEventListener("click", closeCollectionView);
    $("btn-col-play")?.addEventListener("click", () => {
      if (!tracks.length) {
        if (isArtistPage && cv.title) {
          invoke("search_and_play", { query: `${cv.title} official audio`, label: `Artist Mix: ${cv.title}` });
          activeTab = "nowplaying";
          renderAll();
        }
        return;
      }
      if (isSpCol) {
        spPlayQueue(tracks, 0, cv.title, cv.kind === "sp_playlist" ? cv.id : null, false);
        return;
      }
      invoke("play_collection_tracks", {
        tracks,
        startIdx: 0,
        label: cv.title,
        playlistId: cv.kind === "playlist" ? cv.id : null,
        shuffle: false,
        radioContext: colRadioContext
      });
    });
    $("btn-col-shuffle")?.addEventListener("click", () => {
      if (!tracks.length) {
        if (isArtistPage && cv.title) {
          invoke("search_and_play", { query: `${cv.title} top songs official audio`, label: `Artist Mix: ${cv.title}` });
          activeTab = "nowplaying";
          renderAll();
        }
        return;
      }
      const randIdx = Math.floor(Math.random() * tracks.length);
      if (isSpCol) {
        spPlayQueue(tracks, randIdx, cv.title, cv.kind === "sp_playlist" ? cv.id : null, true);
        return;
      }
      invoke("play_collection_tracks", {
        tracks,
        startIdx: randIdx,
        label: cv.title,
        playlistId: cv.kind === "playlist" ? cv.id : null,
        shuffle: true,
        radioContext: colRadioContext
      });
    });
    const toggleEdit = () => {
      collectionEditMode = !collectionEditMode;
      renderCollectionView();
    };
    $("btn-col-edit")?.addEventListener("click", toggleEdit);
    $("btn-col-edit-done")?.addEventListener("click", () => {
      collectionEditMode = false;
      renderCollectionView();
    });
    $("btn-col-rename")?.addEventListener("click", () => {
      openRenamePlaylistModal(cv.id, cv.title, isEditableSpPl);
    });
    $("btn-col-delete")?.addEventListener("click", () => {
      openDeletePlaylistModal(cv.id, cv.title, isEditableSpPl);
    });
    $("btn-col-refresh")?.addEventListener("click", () => {
      openGenreView(cv.title, cv.query, cv.returnTab, cv.kicker, cv.kind, true);
    });
    $("btn-col-artist-info")?.addEventListener("click", () => {
      openArtistInfo(cv.title, { tab: "collection", reopenStage: false });
    });
    $("btn-col-open-yt")?.addEventListener("click", () => {
      invoke("open_youtube_channel", { channelId: cv.id }).catch((e) => showToast(String(e), true));
    });

    main.querySelectorAll("[data-col-play-idx]").forEach((row) => {
      row.addEventListener("click", () => {
        if (collectionEditMode) return;
        const idx = Number(row.dataset.colPlayIdx);
        if (isSpCol) {
          spPlayQueue(tracks, idx, cv.title, cv.kind === "sp_playlist" ? cv.id : null, false);
          return;
        }
        invoke("play_collection_tracks", {
          tracks,
          startIdx: idx,
          label: cv.title,
          playlistId: cv.kind === "playlist" ? cv.id : null,
          shuffle: false,
          radioContext: colRadioContext
        });
      });
    });
    main.querySelectorAll("[data-col-like]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = tracks[Number(btn.dataset.colLike)];
        if (!t) return;
        if (isSpCol) {
          spToggleLike(t);
          return;
        }
        const isAlreadyLiked = (state?.liked_tracks || []).some((x) => x.video_id && x.video_id === t.video_id);
        btn.classList.toggle("liked", !isAlreadyLiked);
        invoke("rate_track", { track: t, rating: isAlreadyLiked ? "none" : "like" });
      });
    });
    main.querySelectorAll("[data-col-info]").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const t = tracks[Number(btn.dataset.colInfo)];
        if (!t) return;
        openArtistInfo(t.artist, { tab: "collection", reopenStage: false }, t.title || "");
      });
    });
    main.querySelectorAll("[data-col-remove]").forEach((btn) => {
      btn.addEventListener("click", async (e) => {
        e.stopPropagation();
        const idx = Number(btn.dataset.colRemove);
        const t = tracks[idx];
        if (!t) return;
        btn.disabled = true;

        // Optimistically remove from view & cache so collage artwork & count update immediately
        const prevTracks = [...tracks];
        const nextTracks = tracks.filter((_, i) => i !== idx);
        collectionView.tracks = nextTracks;
        if (cv.key) collectionCache[cv.key] = [...nextTracks];
        renderCollectionView();

        try {
          if (isEditableSpPl) {
            await invoke("remove_track_from_spotify_playlist", {
              playlistId: cv.id,
              trackId: t.id || "",
              trackTitle: t.title || "",
              trackArtist: t.artist || "",
              trackIndex: idx
            });
          } else {
            await invoke("remove_track_from_playlist", {
              playlistId: cv.id,
              playlistItemId: t.id || "",
              videoId: t.video_id || "",
              trackTitle: t.title || ""
            });
          }
        } catch (err) {
          // Restore on backend failure
          if (collectionView && collectionView.id === cv.id) {
            collectionView.tracks = prevTracks;
          }
          if (cv.key) collectionCache[cv.key] = prevTracks;
          renderCollectionView();
          showToast(String(err || "Could not remove song from playlist."), true);
        }
      });
    });

    if (isArtistPage) {
      bindArtistDiscographyEvents(main, cv, isSpCol);
    }
  }

  function renderSpotifyExplore() {
    const main = $("main-view");
    const allTracks = spAllLibraryTracks();
    const artistMap = new Map();
    const genreMap = new Map();
    for (const t of allTracks) {
      const a = String(t.artist || "").trim();
      if (a) {
        const prev = artistMap.get(a.toLowerCase()) || { name: a, count: 0, thumb: t.thumbnail_url || "", genre: t.genre || "" };
        prev.count += 1;
        if (!prev.thumb && t.thumbnail_url) prev.thumb = t.thumbnail_url;
        artistMap.set(a.toLowerCase(), prev);
      }
      const g = String(t.genre || "").trim();
      if (g && !isGarbageGenre(g)) {
        genreMap.set(g, (genreMap.get(g) || 0) + 1);
      }
    }
    const topArtists = [...artistMap.values()].sort((a, b) => b.count - a.count).slice(0, 12);
    const topGenres = [...genreMap.entries()].sort((a, b) => b[1] - a[1]);

    main.innerHTML = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker" style="color:#4ade80">SPOTIFY DISCOVERY</div>
          <h1 class="shelf-title">Explore Spotify</h1>
        </div>
        <button type="button" class="btn-spotify" id="btn-sp-exp-import" style="height:34px;padding:0 14px;font-size:12.5px">Import Spotify Playlist</button>
      </div>

      <section class="panel-box" style="margin-bottom:24px;padding:20px;border-color:rgba(29,185,84,0.25)">
        <div class="shelf-kicker" style="color:#4ade80">ISOLATED SPOTIFY MEDIA SOURCE</div>
        <h2 style="font-size:18px;margin:4px 0 8px">Bring Playlists From a Previous Spotify Account</h2>
        <p style="font-size:13px;color:var(--text-muted);line-height:1.6;margin:0 0 14px">
          Everything in this view comes strictly from your Spotify playlists. No YouTube Music channels, releases, or mixes are loaded here.
        </p>
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          <button type="button" class="btn-spotify" id="btn-sp-exp-url">Import by Spotify URL</button>
          <button type="button" class="btn-secondary" id="btn-sp-exp-csv">Import Spotify CSV</button>
        </div>
      </section>

      <section class="shelf">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">FROM YOUR SPOTIFY PLAYLISTS</div>
            <h2 class="shelf-title sm">Genres in Your Library</h2>
          </div>
        </div>
        ${topGenres.length ? `
          <div class="mood-bar" style="flex-wrap:wrap">
            ${topGenres.map(([g, c]) => `<button type="button" class="mood-chip" data-sp-exp-genre="${esc(g)}">${esc(g)} · ${c}</button>`).join("")}
          </div>
        ` : `<div class="explore-empty-note">Import a Spotify playlist to unlock genre filtering inside your Spotify space.</div>`}
      </section>

      <section class="shelf">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">ARTISTS IN YOUR SPOTIFY LIBRARY</div>
            <h2 class="shelf-title sm">Featured Artists</h2>
          </div>
        </div>
        ${topArtists.length ? `
          <div class="explore-spotlight-grid">
            ${topArtists.map((a, i) => `
              <div class="explore-spot-card" data-sp-exp-artist="${i}">
                <div class="explore-spot-art is-circle">
                  ${artHtml(a.thumb, a.name, true)}
                  <div class="explore-spot-play" aria-hidden="true">
                    <div class="explore-spot-play-circle">
                      <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><polygon points="8,5 19,12 8,19"></polygon></svg>
                    </div>
                  </div>
                </div>
                <div class="explore-spot-body">
                  <div class="explore-spot-title">${esc(a.name)}</div>
                  ${a.genre ? `<div class="explore-spot-genre">${esc(a.genre)}</div>` : ""}
                  <div class="explore-spot-context">${a.count} ${a.count === 1 ? "track" : "tracks"} in your Spotify playlists</div>
                  <button type="button" class="inline-more-info-link" data-artist-info="${esc(a.name)}">Artist info</button>
                </div>
              </div>
            `).join("")}
          </div>
        ` : `<div class="explore-empty-note">Import a Spotify playlist to browse artists here.</div>`}
      </section>
    `;

    $("btn-sp-exp-import")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
    $("btn-sp-exp-url")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
    $("btn-sp-exp-csv")?.addEventListener("click", () => openSpotifyPlaylistImportModal("csv"));
    main.querySelectorAll("[data-sp-exp-genre]").forEach((btn) => {
      btn.addEventListener("click", () => openSpotifyGenreView(btn.dataset.spExpGenre, "explore"));
    });
    main.querySelectorAll("[data-sp-exp-artist]").forEach((card) => {
      card.addEventListener("click", () => {
        const artistObj = topArtists[Number(card.dataset.spExpArtist)];
        if (!artistObj) return;
        const tracks = allTracks.filter((t) => String(t.artist || "").toLowerCase() === artistObj.name.toLowerCase());
        if (tracks.length) spPlayQueue(tracks, 0, artistObj.name, null, false);
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "explore", reopenStage: false });
      });
    });
  }

  // --- v0.5.2: Artist Orbit & Genre Iceberg ---
  let exploreSubMode = "feed"; // "feed" | "orbit" | "iceberg"
  const orbitState = {
    query: "",
    loading: false,
    error: "",
    data: null,
    selected: null,
    origin: "",
    originGenre: "",
    trail: [],
    activeRing: null,
    activeQuadrant: null,
    zoom: 1,
    panX: 0,
    panY: 0
  };
  const icebergState = { query: "", loading: false, error: "", data: null };
  const ICEBERG_QUICK_GENRES = [
    "indie folk", "synthwave", "shoegaze", "post-punk", "metal",
    "indie rock", "ambient", "drum and bass", "vaporwave", "jazz", "lo-fi"
  ];

  function normalizeIcebergGenreTag(raw) {
    let s = String(raw || "").trim().toLowerCase();
    if (!s || s.length < 2 || s.length > 36) return "";
    s = s.replace(/\s+/g, " ");
    const map = {
      "hip-hop / rap": "hip-hop",
      "hip hop / rap": "hip-hop",
      "hip hop": "hip-hop",
      "hiphop": "hip-hop",
      "drum & bass": "drum and bass",
      "drum n bass": "drum and bass",
      "dnb": "drum and bass",
      "d&b": "drum and bass",
      "r&b / soul": "r&b",
      "lofi": "lo-fi",
      "lo fi": "lo-fi",
      "death core": "deathcore",
      "grind core": "grindcore",
      "metal core": "metalcore",
      "post rock": "post-rock",
      "post punk": "post-punk"
    };
    if (map[s]) s = map[s];
    if (s.includes(" / ")) s = s.split(" / ")[0].trim();
    const ignored = new Set(["all", "music", "unknown", "other", "podcasts", "podcast", "various", "favorites", "favourites", "seen live"]);
    if (ignored.has(s)) return "";
    return s;
  }

  function getIcebergQuickGenres() {
    const counts = new Map();
    const bump = (raw, weight) => {
      const tag = normalizeIcebergGenreTag(raw);
      if (!tag) return;
      counts.set(tag, (counts.get(tag) || 0) + weight);
    };

    if (state) {
      for (const s of state.scrobbles || []) {
        if (Array.isArray(s?.genres)) {
          for (const g of s.genres) bump(g, 2.5);
        } else if (s?.genre) {
          bump(s.genre, 2.5);
        }
      }
      for (const t of state.liked_tracks || []) bump(t?.genre, 2.0);
      for (const t of state.tracks || []) bump(t?.genre, 1.0);
      for (const t of state.spotify_liked_tracks || []) bump(t?.genre, 2.0);
      for (const a of state.subscribed_artists || []) bump(a?.genre, 1.8);
      for (const g of state.home?.top_genres || []) bump(g, 2.2);
      for (const seed of state.taste_seeds || []) bump(seed, 1.8);
    }

    const libraryTop = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([genre]) => ({ genre, fromLibrary: true }));

    const seen = new Set(libraryTop.map((x) => x.genre));
    const combined = [...libraryTop];
    for (const fallback of ICEBERG_QUICK_GENRES) {
      if (combined.length >= 11) break;
      if (!seen.has(fallback)) {
        seen.add(fallback);
        combined.push({ genre: fallback, fromLibrary: false });
      }
    }
    return combined;
  }

  function renderDiscoverModeTabs() {
    return `
      <div class="discover-mode-tabs" role="tablist" aria-label="Discover mode">
        <button type="button" class="discover-mode-btn ${exploreSubMode === "feed" ? "active" : ""}" data-explore-submode="feed">Feed</button>
        <button type="button" class="discover-mode-btn ${exploreSubMode === "orbit" ? "active" : ""}" data-explore-submode="orbit">Artist Orbit</button>
        <button type="button" class="discover-mode-btn ${exploreSubMode === "iceberg" ? "active" : ""}" data-explore-submode="iceberg">Genre Iceberg</button>
      </div>
    `;
  }

  let exploreDropdownOpen = false;

  async function loadArtistOrbit(artistName, opts = {}) {
    const clean = cleanArtist(artistName || "").trim();
    if (!clean) return;
    const keepOrigin = Boolean(opts.fromRecenter && orbitState.origin);
    if (keepOrigin) {
      const existingIdx = orbitState.trail.findIndex((n) => n.toLowerCase() === clean.toLowerCase());
      if (existingIdx >= 0) {
        orbitState.trail = orbitState.trail.slice(0, existingIdx + 1);
      } else {
        orbitState.trail = [...orbitState.trail, clean];
      }
    } else if (!opts.preserveTrail) {
      orbitState.origin = clean;
      orbitState.originGenre = "";
      orbitState.trail = [clean];
    }

    orbitState.query = clean;
    orbitState.loading = true;
    orbitState.error = "";
    orbitState.selected = null;
    orbitState.activeRing = null;
    orbitState.activeQuadrant = null;
    orbitState.zoom = 1;
    orbitState.panX = 0;
    orbitState.panY = 0;
    if (activeTab === "explore" && exploreSubMode === "orbit") renderExplore();
    try {
      const res = await invoke("get_artist_orbit", {
        artistName: clean,
        originArtist: orbitState.origin || clean,
        forceRefresh: Boolean(opts.forceRefresh)
      });
      orbitState.data = res;
      if (res?.center && orbitState.trail.length) {
        orbitState.trail[orbitState.trail.length - 1] = res.center;
        if (orbitState.trail.length === 1) {
          orbitState.origin = res.center;
        }
      }
      if (res?.origin_genre) {
        orbitState.originGenre = res.origin_genre;
      } else if (!orbitState.originGenre && res?.center_tags?.length) {
        orbitState.originGenre = res.center_tags[0];
      }
      orbitState.selected = res?.nodes?.[0] || null;
    } catch (e) {
      orbitState.error = String(e || "Failed to load Artist Orbit.");
      orbitState.data = null;
    } finally {
      orbitState.loading = false;
      if (activeTab === "explore" && exploreSubMode === "orbit") renderExplore();
    }
  }

  function openArtistOrbit(artistName) {
    const seed = cleanArtist(artistName || currentTrack()?.artist || "").trim();
    activeTab = "explore";
    exploreSubMode = "orbit";
    exploreDropdownOpen = true;
    renderAll();
    if (seed && (!orbitState.data || orbitState.data.center.toLowerCase() !== seed.toLowerCase())) {
      loadArtistOrbit(seed, { fromRecenter: false });
    }
  }

  async function loadGenreIceberg(genreName, opts = {}) {
    const clean = String(genreName || "").trim();
    if (!clean) return;
    icebergState.query = clean;
    icebergState.loading = true;
    icebergState.error = "";
    if (activeTab === "explore" && exploreSubMode === "iceberg") renderExplore();
    try {
      const res = await invoke("get_genre_iceberg", {
        genreName: clean,
        forceRefresh: Boolean(opts.forceRefresh)
      });
      icebergState.data = res;
    } catch (e) {
      icebergState.error = String(e || "Failed to load Genre Iceberg.");
      icebergState.data = null;
    } finally {
      icebergState.loading = false;
      if (activeTab === "explore" && exploreSubMode === "iceberg") renderExplore();
    }
  }

  const ORBIT_CORNER_META = [
    { q: 0, dir: "NW", arrow: "↖", cx: 70, cy: 68, angleDeg: -135 },
    { q: 1, dir: "NE", arrow: "↗", cx: 610, cy: 68, angleDeg: -45 },
    { q: 2, dir: "SW", arrow: "↙", cx: 70, cy: 422, angleDeg: 135 },
    { q: 3, dir: "SE", arrow: "↘", cx: 610, cy: 422, angleDeg: 45 }
  ];

  function wrapOrbitCornerLabel(text) {
    const clean = String(text || "").trim();
    if (!clean) return ["Indie"];
    if (clean.length <= 12) return [clean];
    const words = clean.split(/\s+/);
    if (words.length === 1) {
      return [clean.slice(0, 12), clean.slice(12, 23)];
    }
    let bestSplit = 1;
    let bestDiff = Infinity;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" ");
      const b = words.slice(i).join(" ");
      const diff = Math.abs(a.length - b.length);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestSplit = i;
      }
    }
    const line1 = words.slice(0, bestSplit).join(" ");
    const line2 = words.slice(bestSplit).join(" ");
    return [
      line1.length > 14 ? `${line1.slice(0, 13)}…` : line1,
      line2.length > 14 ? `${line2.slice(0, 13)}…` : line2
    ];
  }

  const ORBIT_RING_RADII = { 1: 104, 2: 152, 3: 200 };

  function computeOrbitPositions(nodes, cx, cy) {
    const rMin = 56;
    const rMax = 204;
    // Quadrant angular spans (NW, NE, SW, SE) padded cleanly away from cardinal axes
    const PAD = 0.16;
    const Q_BOUNDS = [
      [-Math.PI + PAD, -Math.PI / 2 - PAD], // 0: NW
      [-Math.PI / 2 + PAD, -PAD],           // 1: NE
      [Math.PI / 2 + PAD, Math.PI - PAD],   // 2: SW
      [PAD, Math.PI / 2 - PAD]              // 3: SE
    ];

    const sims = nodes.map((n) => Math.max(0.04, Math.min(1.0, Number(n.similarity || 0))));
    const maxSim = sims.length ? Math.max(...sims) : 1.0;
    const minSim = sims.length ? Math.min(...sims) : 0.1;
    const simSpan = Math.max(0.18, maxSim - minSim);

    const buckets = [[], [], [], []];
    nodes.forEach((node, idx) => {
      const q = Number.isInteger(node.quadrant) && node.quadrant >= 0 && node.quadrant <= 3
        ? node.quadrant
        : idx % 4;
      buckets[q].push({ ...node, quadrant: q });
    });

    const items = [];
    for (let q = 0; q < 4; q++) {
      const [aMin, aMax] = Q_BOUNDS[q];
      const bucket = buckets[q].sort((a, b) => (Number(b.similarity) || 0) - (Number(a.similarity) || 0));
      const n = bucket.length;
      // Interleave angular slots across the quadrant wedge so inner/outer peers fan out evenly
      const seenSlots = new Set();
      const spreadSlots = [];
      const stride = n <= 2 ? 1 : (n % 2 === 0 ? Math.max(1, n / 2 - 1) : Math.floor(n / 2));
      for (let k = 0; k < n; k++) {
        let s = (k * stride + Math.floor(n / 2)) % n;
        while (seenSlots.has(s)) s = (s + 1) % n;
        seenSlots.add(s);
        spreadSlots.push(s);
      }

      bucket.forEach((node, idx) => {
        const sim = Math.max(0.04, Math.min(1.0, Number(node.similarity || 0)));
        // Continuous radial distance: higher match % sits closer to center, lower match % moves outward toward Outer Bridges
        const absDist = 1 - sim;
        const relDist = (maxSim - sim) / simSpan;
        const effDist = Math.max(0, Math.min(1, 0.72 * absDist + 0.28 * relDist));
        const radius = rMin + effDist * (rMax - rMin);
        const computedRing = radius <= ORBIT_RING_RADII[1]
          ? 1
          : radius <= ORBIT_RING_RADII[2]
            ? 2
            : 3;
        const slot = spreadSlots[idx] ?? idx;
        const t = n <= 1 ? 0.5 : slot / (n - 1);
        const angle = aMin + t * (aMax - aMin);
        items.push({
          ...node,
          ring: computedRing,
          radius,
          angle,
          aMin,
          aMax,
          x: cx + Math.cos(angle) * radius,
          y: cy + Math.sin(angle) * radius
        });
      });
    }

    // Angular-only relaxation clamped within each node's quadrant: prevents label overlaps while keeping exact match-% radius
    const minSepX = 76;
    const minSepY = 24;
    for (let iter = 0; iter < 30; iter++) {
      for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
          const a = items[i];
          const b = items[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          if (Math.abs(dx) < minSepX && Math.abs(dy) < minSepY) {
            let diff = a.angle - b.angle;
            while (diff > Math.PI) diff -= 2 * Math.PI;
            while (diff < -Math.PI) diff += 2 * Math.PI;
            const pushDir = diff >= 0 ? 1 : -1;
            const step = 0.045;
            a.angle = Math.max(a.aMin, Math.min(a.aMax, a.angle + pushDir * step));
            b.angle = Math.max(b.aMin, Math.min(b.aMax, b.angle - pushDir * step));
            a.x = cx + Math.cos(a.angle) * a.radius;
            a.y = cy + Math.sin(a.angle) * a.radius;
            b.x = cx + Math.cos(b.angle) * b.radius;
            b.y = cy + Math.sin(b.angle) * b.radius;
          }
        }
      }
    }

    return items.map((item) => ({
      ...item,
      x: Math.round(item.x * 10) / 10,
      y: Math.round(item.y * 10) / 10
    }));
  }

  function orbitRingPalette(ring) {
    if (ring === 1) {
      return { label: "Inner Orbit", singular: "Inner Orbit", mid: "#22d3ee", end: "#38bdf8", cls: "r1" };
    }
    if (ring === 2) {
      return { label: "Scene Peers", singular: "Scene Peer", mid: "#6366f1", end: "#a855f7", cls: "r2" };
    }
    return { label: "Outer Bridges", singular: "Outer Bridge", mid: "#c084fc", end: "#f472b6", cls: "r3" };
  }

  function renderArtistOrbitView(main) {
    main.classList.add("is-orbit-view");
    const curArtist = cleanArtist(currentTrack()?.artist || "");
    const seedChips = [
      "Ben Howard",
      ...(curArtist ? [curArtist] : []),
      ...(state.subscribed_artists || []).slice(0, 6).map((a) => cleanArtist(a.name)).filter(Boolean)
    ].filter((v, i, a) => a.findIndex((x) => x.toLowerCase() === v.toLowerCase()) === i).slice(0, 6);

    const d = orbitState.data;
    const activeRing = orbitState.activeRing;
    const activeQuadrant = orbitState.activeQuadrant;
    const originName = orbitState.origin || d?.origin || d?.center || "";
    const originGenre = orbitState.originGenre || d?.origin_genre || d?.center_tags?.[0] || "";
    const trail = orbitState.trail.length ? orbitState.trail : (d?.center ? [d.center] : []);
    const centerHops = Math.max(0, trail.length - 1);
    const cornerGenres = (Array.isArray(d?.corner_genres) && d.corner_genres.length >= 4)
      ? d.corner_genres.slice(0, 4)
      : ["Dream Folk", "Chamber Folk", "Americana", "Alt-Rock"];

    const cx = 340, cy = 245;
    const positioned = (d && Array.isArray(d.nodes) && d.nodes.length)
      ? computeOrbitPositions(d.nodes, cx, cy)
      : [];

    const ringCounts = { 1: 0, 2: 0, 3: 0 };
    for (const n of positioned) {
      const rk = n.ring === 1 ? 1 : n.ring === 2 ? 2 : 3;
      ringCounts[rk] += 1;
    }

    const selRaw = orbitState.selected;
    const selPositioned = selRaw
      ? (positioned.find((p) => p.name.toLowerCase() === String(selRaw.name || "").toLowerCase()) || positioned[0] || null)
      : (positioned[0] || null);
    const sel = selPositioned || selRaw;
    if (selPositioned && orbitState.selected?.name !== selPositioned.name) {
      orbitState.selected = selPositioned;
    }

    let svgHtml = "";
    if (d && positioned.length) {
      const selQuad = selPositioned ? selPositioned.quadrant : (Number.isInteger(sel?.quadrant) ? sel.quadrant : null);

      const defsHtml = `
        <defs>
          <radialGradient id="orbit-plane-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#22c55e" stop-opacity="0.11" />
            <stop offset="46%" stop-color="#38bdf8" stop-opacity="0.04" />
            <stop offset="100%" stop-color="#0f172a" stop-opacity="0" />
          </radialGradient>
          ${positioned.map((n, idx) => {
            const pal = orbitRingPalette(n.ring);
            return `
              <linearGradient id="orbit-grad-${idx}" gradientUnits="userSpaceOnUse" x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}">
                <stop offset="0%" stop-color="#22c55e" />
                <stop offset="56%" stop-color="${pal.mid}" />
                <stop offset="100%" stop-color="${pal.end}" />
              </linearGradient>
            `;
          }).join("")}
        </defs>
      `;

      const ringsGuideHtml = [1, 2, 3].map((rNum) => {
        const isRingActive = activeRing === rNum || (!activeRing && sel?.ring === rNum);
        const isRingDim = activeRing !== null && activeRing !== rNum;
        return `<circle cx="${cx}" cy="${cy}" r="${ORBIT_RING_RADII[rNum]}" class="orbit-ring-guide ring-${rNum} ${isRingActive ? "active" : ""} ${isRingDim ? "dimmed" : ""}" />`;
      }).join("");

      const cornersHtml = ORBIT_CORNER_META.map((cm) => {
        const genreLabel = cornerGenres[cm.q] || "Indie";
        const lines = wrapOrbitCornerLabel(genreLabel);
        const isCornerSelected = activeQuadrant === cm.q;
        const isTargetOfSel = selQuad === cm.q;
        const isCornerDimmed = activeQuadrant !== null && activeQuadrant !== cm.q;
        const isDiverging = Boolean(originGenre && genreLabel.toLowerCase() !== originGenre.toLowerCase());
        const cornerR = 60;
        const rad = (cm.angleDeg * Math.PI) / 180;
        const arrowAnchorX = cm.cx + Math.cos(rad) * 37;
        const arrowAnchorY = cm.cy + Math.sin(rad) * 37;
        const isTop = cm.q === 0 || cm.q === 1;
        const kickerY = isTop ? cm.cy - 6 : cm.cy - 18;
        const titleBaseY = isTop ? cm.cy + 10 : cm.cy - 2;

        return `
          <g
            class="orbit-corner ${isCornerSelected ? "selected" : ""} ${isTargetOfSel ? "active-target" : ""} ${isCornerDimmed ? "dimmed" : ""} ${isDiverging && centerHops > 0 ? "diverging" : ""}"
            data-orbit-corner="${cm.q}"
            tabindex="0"
            role="button"
            aria-label="Heading toward ${esc(genreLabel)} (${cm.dir})"
            aria-pressed="${isCornerSelected ? "true" : "false"}"
          >
            <circle cx="${cm.cx}" cy="${cm.cy}" r="${cornerR + 4}" class="orbit-corner-halo" />
            <circle cx="${cm.cx}" cy="${cm.cy}" r="${cornerR}" class="orbit-corner-circle" />
            <g class="orbit-corner-arrow-glyph" transform="translate(${arrowAnchorX.toFixed(1)}, ${arrowAnchorY.toFixed(1)}) rotate(${cm.angleDeg})">
              <line x1="-10" y1="0" x2="7" y2="0" />
              <polyline points="2,-4.8 8,0 2,4.8" />
            </g>
            <text x="${cm.cx}" y="${kickerY}" text-anchor="middle" class="orbit-corner-kicker">HEADING TOWARD</text>
            <text x="${cm.cx}" y="${titleBaseY}" text-anchor="middle" class="orbit-corner-genre">
              ${lines.map((ln, li) => `<tspan x="${cm.cx}" dy="${li === 0 ? 0 : 13.5}">${esc(ln)}</tspan>`).join("")}
            </text>
          </g>
        `;
      }).join("");

      const buildAmbientSceneClusters = (seedName) => {
        let h = 2166136261;
        const s = String(seedName || "freq");
        for (let i = 0; i < s.length; i++) {
          h ^= s.charCodeAt(i);
          h = Math.imul(h, 16777619) >>> 0;
        }
        const rand = () => {
          h = (Math.imul(h, 1664525) + 1013904223) >>> 0;
          return h / 4294967296;
        };
        const quadAngles = [
          [-Math.PI + 0.10, -Math.PI / 2 - 0.10],
          [-Math.PI / 2 + 0.10, -0.10],
          [Math.PI / 2 + 0.10, Math.PI - 0.10],
          [0.10, Math.PI / 2 - 0.10]
        ];
        const quadColors = [
          ["#38bdf8", "#818cf8", "#c084fc"],
          ["#22d3ee", "#a855f7", "#f472b6"],
          ["#34d399", "#38bdf8", "#a78bfa"],
          ["#60a5fa", "#c084fc", "#fb7185"]
        ];
        const dots = [];
        const links = [];
        for (let q = 0; q < 4; q++) {
          const [aMin, aMax] = quadAngles[q];
          const pal = quadColors[q];
          const podConfigs = [
            { dist: 248, count: 6, spread: 40, color: pal[0] },
            { dist: 318, count: 8, spread: 54, color: pal[1] },
            { dist: 392, count: 7, spread: 64, color: pal[2] },
            { dist: 458, count: 6, spread: 72, color: pal[1] }
          ];
          for (let p = 0; p < podConfigs.length; p++) {
            const cfg = podConfigs[p];
            const podAngle = aMin + ((p + 0.55 + (rand() - 0.5) * 0.45) / podConfigs.length) * (aMax - aMin);
            const podX = cx + Math.cos(podAngle) * (cfg.dist + (rand() - 0.5) * 26);
            const podY = cy + Math.sin(podAngle) * (cfg.dist * 0.84 + (rand() - 0.5) * 24);
            const podDots = [];
            for (let k = 0; k < cfg.count; k++) {
              const localAng = rand() * Math.PI * 2;
              const localR = 8 + rand() * cfg.spread;
              const dx = Math.round((podX + Math.cos(localAng) * localR) * 10) / 10;
              const dy = Math.round((podY + Math.sin(localAng) * localR * 0.82) * 10) / 10;
              const r = Math.round((2.6 + rand() * 3.8) * 10) / 10;
              const item = { x: dx, y: dy, r, color: cfg.color, q, alpha: (0.36 + rand() * 0.44).toFixed(2) };
              dots.push(item);
              podDots.push(item);
            }
            for (let k = 1; k < podDots.length; k++) {
              const a = podDots[k];
              const b = podDots[Math.max(0, k - 1 - (k % 2))];
              links.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, color: cfg.color, q });
            }
          }
        }
        return { dots, links };
      };

      const ambientClusters = buildAmbientSceneClusters(d.center);
      const baseW = 680, baseH = 490;
      const curZoom = Math.max(0.46, Math.min(2.4, Number(orbitState.zoom) || 1));
      const vbW = baseW / curZoom;
      const vbH = baseH / curZoom;
      const vbX = (baseW - vbW) / 2 - (Number(orbitState.panX) || 0);
      const vbY = (baseH - vbH) / 2 - (Number(orbitState.panY) || 0);
      const ambientOpacity = Math.max(0.14, Math.min(0.92, 0.14 + Math.max(0, 1.04 - curZoom) * 1.42));

      const hasFilter = activeRing !== null || activeQuadrant !== null;

      svgHtml = `
        <svg id="orbit-svg" class="orbit-svg" viewBox="${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}" preserveAspectRatio="xMidYMid meet" role="img" aria-label="Artist orbit map for ${esc(d.center)}">
          ${defsHtml}
          <circle cx="${cx}" cy="${cy}" r="224" fill="url(#orbit-plane-glow)" />
          <g id="orbit-ambient-clusters" class="orbit-ambient-clusters" style="opacity:${ambientOpacity.toFixed(2)}">
            ${ambientClusters.links.map((lk) => {
              const isDim = activeQuadrant !== null && activeQuadrant !== lk.q;
              return `<line x1="${lk.x1}" y1="${lk.y1}" x2="${lk.x2}" y2="${lk.y2}" stroke="${lk.color}" stroke-opacity="${isDim ? "0.06" : "0.18"}" stroke-width="1" />`;
            }).join("")}
            ${ambientClusters.dots.map((dt) => {
              const isDim = activeQuadrant !== null && activeQuadrant !== dt.q;
              return `<circle cx="${dt.x}" cy="${dt.y}" r="${dt.r}" fill="${dt.color}" fill-opacity="${isDim ? "0.14" : dt.alpha}" />`;
            }).join("")}
          </g>
          <g class="orbit-rings-layer" pointer-events="none">${ringsGuideHtml}</g>
          ${cornersHtml}
          ${positioned.map((n, idx) => {
            const isSel = sel?.name?.toLowerCase() === n.name.toLowerCase();
            const isRingMatch = activeRing === n.ring;
            const isQuadMatch = activeQuadrant === n.quadrant;
            const isActiveLink = isSel || isRingMatch || isQuadMatch;
            const isDimmed = Boolean(hasFilter && !isRingMatch && !isQuadMatch && !isSel);
            return `
              <line
                x1="${cx}" y1="${cy}" x2="${n.x}" y2="${n.y}"
                class="orbit-link ring-${n.ring} ${isActiveLink ? "active" : ""} ${isSel ? "selected" : ""} ${isDimmed ? "dimmed" : ""}"
                ${isActiveLink ? `stroke="url(#orbit-grad-${idx})"` : ""}
                pointer-events="none"
              />
            `;
          }).join("")}
          ${positioned.map((n) => {
            const label = n.name.length > 18 ? `${n.name.slice(0, 17)}…` : n.name;
            const isSel = sel?.name?.toLowerCase() === n.name.toLowerCase();
            const isRingMatch = activeRing === n.ring;
            const isQuadMatch = activeQuadrant === n.quadrant;
            const isHighlighted = isRingMatch || isQuadMatch;
            const isDimmed = Boolean(hasFilter && !isHighlighted && !isSel);
            const nodeR = n.ring === 1 ? 10 : n.ring === 2 ? 8.5 : 7.2;
            return `
              <g
                class="orbit-node ring-${n.ring} ${isSel ? "selected" : ""} ${isHighlighted ? "highlighted" : ""} ${isDimmed ? "dimmed" : ""}"
                data-orbit-select="${esc(n.name)}"
                tabindex="0"
                role="button"
                aria-label="${esc(n.name)}"
              >
                <circle cx="${n.x}" cy="${n.y}" r="${nodeR + 9}" fill="transparent" />
                ${isSel ? `<circle cx="${n.x}" cy="${n.y}" r="${nodeR + 5.5}" class="orbit-node-halo" />` : ""}
                <circle cx="${n.x}" cy="${n.y}" r="${nodeR}" class="orbit-node-dot" />
                <text x="${n.x}" y="${n.y + nodeR + 13}" text-anchor="middle">${esc(label)}</text>
              </g>
            `;
          }).join("")}
          <g class="orbit-center-node" pointer-events="none">
            <circle cx="${cx}" cy="${cy}" r="18" class="orbit-center-core" />
            <text x="${cx}" y="${cy + 4}" text-anchor="middle">${esc(d.center.length > 18 ? `${d.center.slice(0, 17)}…` : d.center)}</text>
          </g>
        </svg>
      `;
    }

    // Compute selected satellite distance from origin & match % to centered artist AND origin artist
    let selHopsFromOrigin = centerHops + 1;
    let selCenterMatchPct = 0;
    let selOriginMatchPct = 0;
    let selDirectionMeta = null;
    let selDirectionGenre = "";
    if (sel) {
      const selIdxInTrail = trail.findIndex((t) => t.toLowerCase() === sel.name.toLowerCase());
      if (originName && sel.name.toLowerCase() === originName.toLowerCase()) {
        selHopsFromOrigin = 0;
      } else if (selIdxInTrail >= 0) {
        selHopsFromOrigin = selIdxInTrail;
      } else {
        selHopsFromOrigin = centerHops + 1;
      }
      const rawCenterSim = Number(sel.similarity);
      selCenterMatchPct = Number.isFinite(rawCenterSim)
        ? Math.round(Math.max(0, Math.min(1, rawCenterSim)) * 100)
        : 0;
      const rawOriginSim = typeof sel.origin_similarity === "number" && Number.isFinite(sel.origin_similarity)
        ? sel.origin_similarity
        : (Number.isFinite(rawCenterSim) ? rawCenterSim : 0);
      selOriginMatchPct = Math.round(Math.max(0, Math.min(1, rawOriginSim)) * 100);
      const qIdx = Number.isInteger(sel.quadrant) && sel.quadrant >= 0 && sel.quadrant <= 3 ? sel.quadrant : 0;
      selDirectionMeta = ORBIT_CORNER_META[qIdx];
      selDirectionGenre = sel.genre || cornerGenres[qIdx] || "";
    }

    const selPalette = sel ? orbitRingPalette(sel.ring) : null;
    const activeCornerLabel = activeQuadrant !== null ? cornerGenres[activeQuadrant] : "";
    const isHoppedFromOrigin = Boolean(originName && d?.center && originName.toLowerCase() !== d.center.toLowerCase());

    main.innerHTML = `
      <div class="orbit-workspace">
        <div class="orbit-topbar">
          <div class="orbit-title-group">
            <div class="shelf-kicker">DISCOVER LAB</div>
            <h1 class="shelf-title">Artist Orbit</h1>
          </div>
          <form class="orbit-inline-search" id="orbit-search-form">
            <input type="text" id="orbit-search-input" class="discover-lab-input" placeholder="Map any artist's orbit (e.g. Ben Howard, The Midnight, Deftones)..." value="${esc(orbitState.query || curArtist)}" />
            <button type="submit" class="more-btn">Map Orbit</button>
          </form>
          ${renderDiscoverModeTabs()}
        </div>

        ${seedChips.length ? `
          <div class="discover-seed-row orbit-seeds-compact">
            <span class="discover-seed-label">Quick seeds:</span>
            ${seedChips.map((s) => `<button type="button" class="discover-seed-chip ${originName.toLowerCase() === s.toLowerCase() ? "active" : ""}" data-orbit-seed="${esc(s)}">${esc(s)}</button>`).join("")}
          </div>
        ` : ""}

        ${orbitState.loading ? `<div class="panel-box discover-lab-status">Mapping listener &amp; tag orbits for <strong>${esc(orbitState.query)}</strong>...</div>` : ""}
        ${orbitState.error ? `<div class="panel-box discover-lab-status error">${esc(orbitState.error)}</div>` : ""}

        ${d && !orbitState.loading ? `
          <div class="orbit-layout">
            <aside class="panel-box orbit-tier-rail" aria-label="Orbit tier filters">
              <div class="shelf-kicker">ORBIT TIERS</div>
              <div class="orbit-tier-list">
                <button type="button" class="orbit-tier-btn tier-r1 ${activeRing === 1 ? "active" : ""}" data-orbit-ring="1" aria-pressed="${activeRing === 1 ? "true" : "false"}">
                  <div class="orbit-tier-head">
                    <span class="orbit-tier-title">Inner Orbit</span>
                    <span class="orbit-tier-count">${ringCounts[1]}</span>
                  </div>
                  <div class="orbit-tier-desc">Closest sonic matches</div>
                  <div class="orbit-tier-grad grad-r1" aria-hidden="true"></div>
                </button>
                <button type="button" class="orbit-tier-btn tier-r2 ${activeRing === 2 ? "active" : ""}" data-orbit-ring="2" aria-pressed="${activeRing === 2 ? "true" : "false"}">
                  <div class="orbit-tier-head">
                    <span class="orbit-tier-title">Scene Peers</span>
                    <span class="orbit-tier-count">${ringCounts[2]}</span>
                  </div>
                  <div class="orbit-tier-desc">Shared listener circles</div>
                  <div class="orbit-tier-grad grad-r2" aria-hidden="true"></div>
                </button>
                <button type="button" class="orbit-tier-btn tier-r3 ${activeRing === 3 ? "active" : ""}" data-orbit-ring="3" aria-pressed="${activeRing === 3 ? "true" : "false"}">
                  <div class="orbit-tier-head">
                    <span class="orbit-tier-title">Outer Bridges</span>
                    <span class="orbit-tier-count">${ringCounts[3]}</span>
                  </div>
                  <div class="orbit-tier-desc">Edge &amp; cross-scene leaps</div>
                  <div class="orbit-tier-grad grad-r3" aria-hidden="true"></div>
                </button>
              </div>
              <div class="orbit-tier-hint">
                ${activeRing
                  ? `Highlighting ${orbitRingPalette(activeRing).label} · click again to clear`
                  : (activeCornerLabel
                    ? `Heading toward ${esc(activeCornerLabel)} · click corner to clear`
                    : "Click a tier, artist bubble, or corner genre to highlight")}
              </div>
              ${d.center_tags?.length ? `
                <div class="orbit-rail-tags">
                  <div class="orbit-rail-tags-label">Scene tags</div>
                  <div class="orbit-rail-tags-text">${d.center_tags.map((t) => esc(t)).join(" · ")}</div>
                </div>
              ` : ""}
            </aside>

            <div class="panel-box orbit-canvas-wrap" id="orbit-canvas-wrap">
              ${svgHtml}
              <div class="orbit-zoom-hud" aria-label="Orbit map zoom and navigation controls">
                <span class="orbit-zoom-hint">Scroll to zoom · Drag to pan</span>
                <div class="orbit-zoom-btns">
                  <button type="button" class="orbit-zoom-btn" id="btn-orbit-zoom-out" title="Zoom out to explore outer scene clusters" aria-label="Zoom out">−</button>
                  <span class="orbit-zoom-readout" id="orbit-zoom-readout">${Math.round((Number(orbitState.zoom) || 1) * 100)}%</span>
                  <button type="button" class="orbit-zoom-btn" id="btn-orbit-zoom-in" title="Zoom in" aria-label="Zoom in">+</button>
                  <button type="button" class="orbit-zoom-btn orbit-zoom-reset" id="btn-orbit-zoom-reset" title="Reset zoom and position">Reset</button>
                </div>
              </div>
            </div>

            <aside class="panel-box orbit-inspector">
              <div class="orbit-origin-block">
                <div class="orbit-origin-head">
                  <span class="shelf-kicker">DISTANCE FROM ORIGIN</span>
                  ${centerHops > 0 ? `<button type="button" class="orbit-origin-reset" data-orbit-seed="${esc(originName)}" title="Jump back to origin artist">Reset</button>` : ""}
                </div>
                <div class="orbit-origin-stat">
                  <span class="orbit-origin-hops">${centerHops === 0 ? "Origin" : `${centerHops} ${centerHops === 1 ? "hop" : "hops"}`}</span>
                  <span class="orbit-origin-from">from <strong>${esc(originName)}</strong></span>
                </div>
                ${trail.length > 1 ? `
                  <div class="orbit-trail" aria-label="Exploration path">
                    ${trail.map((step, i) => `
                      ${i > 0 ? `<span class="orbit-trail-arrow" aria-hidden="true">→</span>` : ""}
                      <button type="button" class="orbit-trail-step ${i === trail.length - 1 ? "current" : ""}" data-orbit-jump="${esc(step)}">${esc(step)}</button>
                    `).join("")}
                  </div>
                ` : `<div class="orbit-trail-empty">Re-center on any satellite to chart your path outward.</div>`}
              </div>

              <div class="orbit-inspector-divider"></div>

              <div class="orbit-selected-block">
                <div class="shelf-kicker">SELECTED SATELLITE</div>
                ${sel ? `
                  <h2 class="orbit-sel-name">${esc(sel.name)}</h2>
                  <div class="orbit-sel-tier-line">
                    <span class="orbit-sel-tier-dot ${selPalette.cls}" aria-hidden="true"></span>
                    <span>${selPalette.singular}</span>
                    <span aria-hidden="true">·</span>
                    <span>${selHopsFromOrigin === 0 ? "Origin artist" : `${selHopsFromOrigin} ${selHopsFromOrigin === 1 ? "hop" : "hops"} from origin`}</span>
                  </div>
                  ${selDirectionGenre && selDirectionMeta ? `
                    <div class="orbit-sel-direction">
                      <span class="orbit-sel-dir-arrow" aria-hidden="true">${selDirectionMeta.arrow}</span>
                      <span>Heading toward <strong>${esc(selDirectionGenre)}</strong></span>
                    </div>
                  ` : ""}

                  <div class="orbit-match-meter">
                    <div class="orbit-match-row">
                      <span class="orbit-match-label">Match to ${esc(d.center)}</span>
                      <strong class="orbit-match-val">${selCenterMatchPct}%</strong>
                    </div>
                    <div class="orbit-match-track">
                      <div class="orbit-match-fill ${selPalette.cls}" style="width:${Math.max(4, selCenterMatchPct)}%"></div>
                    </div>
                  </div>
                  ${isHoppedFromOrigin ? `
                    <div class="orbit-match-meter orbit-match-meter-origin">
                      <div class="orbit-match-row">
                        <span class="orbit-match-label">Match to ${esc(originName)} (origin)</span>
                        <strong class="orbit-match-val">${selOriginMatchPct}%</strong>
                      </div>
                      <div class="orbit-match-track">
                        <div class="orbit-match-fill r2" style="width:${Math.max(4, selOriginMatchPct)}%"></div>
                      </div>
                    </div>
                  ` : ""}

                  <div class="orbit-sel-actions">
                    <button type="button" class="more-btn orbit-recenter-btn" data-orbit-recenter="${esc(sel.name)}">Re-center Orbit</button>
                    <button type="button" class="more-btn orbit-info-btn" data-orbit-artist-info="${esc(sel.name)}">Artist Info</button>
                  </div>
                ` : `<p class="muted">Click any orbiting artist node to inspect or re-center.</p>`}
              </div>
            </aside>
          </div>
        ` : (!orbitState.loading && !orbitState.error ? `<div class="panel-box discover-lab-status">Enter an artist above or pick a quick seed to map their sonic orbit.</div>` : "")}
      </div>
    `;

    const form = $("orbit-search-form");
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const val = $("orbit-search-input")?.value?.trim();
        if (val) loadArtistOrbit(val, { fromRecenter: false });
      };
    }
    main.querySelectorAll("[data-orbit-seed]").forEach((btn) => {
      btn.addEventListener("click", () => loadArtistOrbit(btn.dataset.orbitSeed, { fromRecenter: false }));
    });
    main.querySelectorAll("[data-orbit-recenter]").forEach((btn) => {
      btn.addEventListener("click", () => loadArtistOrbit(btn.dataset.orbitRecenter, { fromRecenter: true }));
    });
    main.querySelectorAll("[data-orbit-jump]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const target = btn.dataset.orbitJump;
        if (target && d?.center && target.toLowerCase() !== d.center.toLowerCase()) {
          loadArtistOrbit(target, { fromRecenter: true });
        }
      });
    });
    main.querySelectorAll("[data-orbit-ring]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const rNum = Number(btn.dataset.orbitRing);
        orbitState.activeQuadrant = null;
        orbitState.activeRing = orbitState.activeRing === rNum ? null : rNum;
        if (orbitState.activeRing && positioned.length) {
          if (!sel || sel.ring !== orbitState.activeRing) {
            const firstInRing = positioned.find((n) => n.ring === orbitState.activeRing);
            if (firstInRing) orbitState.selected = firstInRing;
          }
        }
        renderArtistOrbitView(main);
      });
    });
    const toggleCornerByQuad = (qNum) => {
      orbitState.activeRing = null;
      orbitState.activeQuadrant = orbitState.activeQuadrant === qNum ? null : qNum;
      if (orbitState.activeQuadrant !== null && positioned.length) {
        const inQuad = positioned.find((n) => n.quadrant === orbitState.activeQuadrant);
        if (inQuad) orbitState.selected = inQuad;
      }
      renderArtistOrbitView(main);
    };
    const selectNodeByName = (name) => {
      if (!name) return;
      const found = positioned.find((n) => n.name.toLowerCase() === name.toLowerCase())
        || (orbitState.data?.nodes || []).find((n) => n.name.toLowerCase() === name.toLowerCase());
      if (found) {
        orbitState.selected = found;
        if (orbitState.activeRing && found.ring !== orbitState.activeRing) {
          orbitState.activeRing = null;
        }
        if (orbitState.activeQuadrant !== null && found.quadrant !== orbitState.activeQuadrant) {
          orbitState.activeQuadrant = null;
        }
        renderArtistOrbitView(main);
      }
    };
    main.querySelectorAll("[data-orbit-corner]").forEach((el) => {
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          toggleCornerByQuad(Number(el.dataset.orbitCorner));
        }
      });
    });
    main.querySelectorAll("[data-orbit-select]").forEach((el) => {
      el.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          selectNodeByName(el.dataset.orbitSelect);
        }
      });
    });
    main.querySelectorAll("[data-orbit-artist-info]").forEach((btn) => {
      btn.addEventListener("click", () => openArtistInfo(btn.dataset.orbitArtistInfo, { tab: "explore", reopenStage: false }));
    });

    // Interactive smooth zoom, drag-pan, AND reliable delegated click/dblclick on Artist Orbit SVG
    const orbitWrap = $("orbit-canvas-wrap");
    const orbitSvg = $("orbit-svg");
    if (orbitWrap && orbitSvg) {
      const BASE_W = 680;
      const BASE_H = 490;
      const MIN_ZOOM = 0.46;
      const MAX_ZOOM = 2.4;
      const ambientGroup = $("orbit-ambient-clusters");
      const zoomReadout = $("orbit-zoom-readout");

      const applyOrbitCamera = () => {
        orbitState.zoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(orbitState.zoom) || 1));
        const maxPanX = 340 / Math.min(1, orbitState.zoom);
        const maxPanY = 260 / Math.min(1, orbitState.zoom);
        orbitState.panX = Math.max(-maxPanX, Math.min(maxPanX, Number(orbitState.panX) || 0));
        orbitState.panY = Math.max(-maxPanY, Math.min(maxPanY, Number(orbitState.panY) || 0));
        const vbW = BASE_W / orbitState.zoom;
        const vbH = BASE_H / orbitState.zoom;
        const vbX = (BASE_W - vbW) / 2 - orbitState.panX;
        const vbY = (BASE_H - vbH) / 2 - orbitState.panY;
        orbitSvg.setAttribute("viewBox", `${vbX.toFixed(1)} ${vbY.toFixed(1)} ${vbW.toFixed(1)} ${vbH.toFixed(1)}`);
        if (zoomReadout) zoomReadout.textContent = `${Math.round(orbitState.zoom * 100)}%`;
        if (ambientGroup) {
          const op = Math.max(0.14, Math.min(0.92, 0.14 + Math.max(0, 1.04 - orbitState.zoom) * 1.42));
          ambientGroup.style.opacity = op.toFixed(2);
        }
      };

      const zoomByFactor = (factor, clientX = null, clientY = null) => {
        const oldZoom = orbitState.zoom || 1;
        const nextZoom = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, oldZoom * factor));
        if (Math.abs(nextZoom - oldZoom) < 0.001) return;
        if (clientX !== null && clientY !== null) {
          const rect = orbitSvg.getBoundingClientRect();
          if (rect.width > 0 && rect.height > 0) {
            const relX = (clientX - rect.left) / rect.width - 0.5;
            const relY = (clientY - rect.top) / rect.height - 0.5;
            const oldW = BASE_W / oldZoom;
            const oldH = BASE_H / oldZoom;
            const newW = BASE_W / nextZoom;
            const newH = BASE_H / nextZoom;
            orbitState.panX -= relX * (oldW - newW);
            orbitState.panY -= relY * (oldH - newH);
          }
        }
        orbitState.zoom = nextZoom;
        applyOrbitCamera();
      };

      orbitWrap.addEventListener("wheel", (ev) => {
        ev.preventDefault();
        const factor = ev.deltaY < 0 ? 1.14 : 1 / 1.14;
        zoomByFactor(factor, ev.clientX, ev.clientY);
      }, { passive: false });

      let isPanning = false;
      let panMoved = false;
      let capturedPointerId = null;
      let lastDragEndMs = 0;
      let startX = 0;
      let startY = 0;
      let startPanX = 0;
      let startPanY = 0;

      orbitSvg.addEventListener("pointerdown", (ev) => {
        if (ev.button !== 0) return;
        isPanning = true;
        panMoved = false;
        capturedPointerId = null;
        startX = ev.clientX;
        startY = ev.clientY;
        startPanX = orbitState.panX || 0;
        startPanY = orbitState.panY || 0;
      });

      orbitSvg.addEventListener("pointermove", (ev) => {
        if (!isPanning) return;
        const dxPx = ev.clientX - startX;
        const dyPx = ev.clientY - startY;
        if (!panMoved && Math.hypot(dxPx, dyPx) > 5) {
          panMoved = true;
          orbitWrap.classList.add("is-panning");
          // Only capture pointer AFTER an intentional drag begins so clicks on child nodes/corners are never hijacked!
          try {
            orbitSvg.setPointerCapture(ev.pointerId);
            capturedPointerId = ev.pointerId;
          } catch {}
        }
        if (!panMoved) return;
        const rect = orbitSvg.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          const vbW = BASE_W / (orbitState.zoom || 1);
          const vbH = BASE_H / (orbitState.zoom || 1);
          const scale = Math.max(vbW / rect.width, vbH / rect.height);
          orbitState.panX = startPanX + dxPx * scale;
          orbitState.panY = startPanY + dyPx * scale;
          applyOrbitCamera();
        }
      });

      const endPan = (ev) => {
        if (!isPanning) return;
        isPanning = false;
        orbitWrap.classList.remove("is-panning");
        if (panMoved) {
          lastDragEndMs = Date.now();
          panMoved = false;
        }
        if (capturedPointerId !== null) {
          try { orbitSvg.releasePointerCapture(capturedPointerId); } catch {}
          capturedPointerId = null;
        }
      };
      orbitSvg.addEventListener("pointerup", endPan);
      orbitSvg.addEventListener("pointercancel", endPan);

      // Single delegated click handler guarantees artist nodes and corner genre circles always respond cleanly
      orbitSvg.addEventListener("click", (ev) => {
        if (Date.now() - lastDragEndMs < 110) {
          ev.preventDefault();
          return;
        }
        const nodeEl = ev.target?.closest?.("[data-orbit-select]");
        if (nodeEl) {
          selectNodeByName(nodeEl.dataset.orbitSelect);
          return;
        }
        const cornerEl = ev.target?.closest?.("[data-orbit-corner]");
        if (cornerEl) {
          toggleCornerByQuad(Number(cornerEl.dataset.orbitCorner));
        }
      });

      orbitSvg.addEventListener("dblclick", (ev) => {
        if (Date.now() - lastDragEndMs < 110) return;
        const nodeEl = ev.target?.closest?.("[data-orbit-select]");
        if (nodeEl) {
          const name = nodeEl.dataset.orbitSelect;
          if (name) loadArtistOrbit(name, { fromRecenter: true });
        }
      });

      $("btn-orbit-zoom-in")?.addEventListener("click", () => zoomByFactor(1.22));
      $("btn-orbit-zoom-out")?.addEventListener("click", () => zoomByFactor(1 / 1.22));
      $("btn-orbit-zoom-reset")?.addEventListener("click", () => {
        orbitState.zoom = 1;
        orbitState.panX = 0;
        orbitState.panY = 0;
        applyOrbitCamera();
      });
    }
  }

  function renderGenreIcebergView(main) {
    main.classList.remove("is-orbit-view");
    if (window.FreqIcebergScene) window.FreqIcebergScene.stop();
    const d = icebergState.data;
    const depthCues = {
      1: { title: "Peak", desc: "Mainstream radio & genre icons" },
      2: { title: "Waterline", desc: "Well-known A-list staples" },
      3: { title: "Below Surface", desc: "Lesser-known scene favorites" },
      4: { title: "Deep Waters", desc: "Underground & niche picks" },
      5: { title: "Abyssal Depths", desc: "Cult followings & deep cuts" },
      6: { title: "Ocean Floor", desc: "Deepest obscure cuts & purist lore" }
    };

    const quickGenres = getIcebergQuickGenres();
    const hasLibraryGenres = quickGenres.some((g) => g.fromLibrary);

    main.innerHTML = `
      <div class="iceberg-workspace">
        <div class="orbit-topbar">
          <div class="orbit-title-group">
            <div class="shelf-kicker">DISCOVER LAB</div>
            <h1 class="shelf-title">Genre Iceberg</h1>
          </div>
          <form class="orbit-inline-search" id="iceberg-search-form">
            <input type="text" id="iceberg-search-input" class="discover-lab-input" placeholder="Search any genre (e.g. grindcore, deathcore, indie folk, shoegaze)..." value="${esc(icebergState.query)}" />
            <button type="submit" class="more-btn">Dive</button>
          </form>
          ${renderDiscoverModeTabs()}
        </div>

        <div class="discover-seed-row orbit-seeds-compact">
          <span class="discover-seed-label">${hasLibraryGenres ? "Library & Presets:" : "Presets:"}</span>
          ${quickGenres.map((item) => `<button type="button" class="discover-seed-chip ${item.fromLibrary ? "is-library" : ""} ${icebergState.query.toLowerCase() === item.genre ? "active" : ""}" data-iceberg-genre="${esc(item.genre)}" title="${item.fromLibrary ? "From your library" : "Genre preset"}">${esc(item.genre)}</button>`).join("")}
        </div>

        ${icebergState.loading ? `<div class="panel-box discover-lab-status">Scanning Last.fm depth strata for <strong>${esc(icebergState.query)}</strong>...</div>` : ""}
        ${icebergState.error ? `<div class="panel-box discover-lab-status error">${esc(icebergState.error)}</div>` : ""}

        ${d && !icebergState.loading ? `
          <div class="iceberg-stage" aria-label="Genre iceberg illustration for ${esc(d.genre)}">
            <canvas id="iceberg-scene-canvas" class="iceberg-scene-canvas" aria-hidden="true"></canvas>
            <div class="iceberg-overlay">
              ${d.tiers.map((tier) => {
                const cue = depthCues[tier.tier] || { title: tier.label, desc: tier.subtitle };
                return `
                  <section class="iceberg-band band-${tier.tier}" aria-label="${esc(cue.title)} — ${esc(cue.desc)}">
                    <div class="iceberg-depth-cue">
                      <span class="iceberg-depth-title">${esc(cue.title)}</span>
                      <span class="iceberg-depth-desc">${esc(tier.subtitle || cue.desc)}</span>
                    </div>
                    <div class="iceberg-float-field">
                      ${tier.artists.map((a, idx) => `
                        <div class="iceberg-float-item stagger-${idx % 4}">
                          <button type="button" class="iceberg-float-name" data-iceberg-info="${esc(a.name)}" title="Open ${esc(a.name)} artist profile">${esc(a.name)}</button>
                          <button type="button" class="iceberg-float-orbit" data-iceberg-orbit="${esc(a.name)}" title="Open ${esc(a.name)} in Artist Orbit">Orbit</button>
                        </div>
                      `).join("")}
                    </div>
                  </section>
                `;
              }).join("")}
            </div>
          </div>
        ` : ""}
      </div>
    `;

    const form = $("iceberg-search-form");
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const val = $("iceberg-search-input")?.value?.trim();
        if (val) loadGenreIceberg(val);
      };
    }
    main.querySelectorAll("[data-iceberg-genre]").forEach((btn) => {
      btn.addEventListener("click", () => loadGenreIceberg(btn.dataset.icebergGenre));
    });
    main.querySelectorAll("[data-iceberg-info]").forEach((btn) => {
      btn.addEventListener("click", () => openArtistInfo(btn.dataset.icebergInfo, { tab: "explore", reopenStage: false }));
    });
    main.querySelectorAll("[data-iceberg-orbit]").forEach((btn) => {
      btn.addEventListener("click", () => openArtistOrbit(btn.dataset.icebergOrbit));
    });

    const canvasEl = $("iceberg-scene-canvas");
    if (canvasEl && window.FreqIcebergScene) {
      const stageArtists = (d?.tiers || [])
        .flatMap((t) => (t.artists || []).map((a) => a?.name).filter(Boolean));
      const treasureAlreadyFound = Boolean(
        (Number(state?.abyssal_treasures_found) || 0) > 0 ||
        getMergedUnlockedAchievements()?.abyssal_treasure
      );
      window.FreqIcebergScene.mount(canvasEl, {
        artists: stageArtists,
        treasureFound: treasureAlreadyFound
      });
    }
  }

  function openExploreSubmode(nextMode) {
    if (!nextMode) return;
    clearGuideSpotlight();
    activeTab = "explore";
    exploreSubMode = nextMode;
    if (nextMode === "orbit" || nextMode === "iceberg") {
      exploreDropdownOpen = true;
    }
    if (exploreSubMode === "orbit" && !orbitState.data && !orbitState.loading) {
      const seed = cleanArtist(currentTrack()?.artist || state.subscribed_artists?.[0]?.name || "Ben Howard");
      if (seed) loadArtistOrbit(seed);
    }
    if (exploreSubMode === "iceberg" && !icebergState.data && !icebergState.loading) {
      const defaultGenre = icebergState.query || getIcebergQuickGenres()[0]?.genre || "indie folk";
      loadGenreIceberg(defaultGenre);
    }
    renderAll();
  }

  document.addEventListener("click", (ev) => {
    const modeBtn = ev.target?.closest?.("[data-explore-submode]");
    if (modeBtn) {
      const nextMode = modeBtn.dataset.exploreSubmode;
      if (nextMode && nextMode !== exploreSubMode) {
        openExploreSubmode(nextMode);
      }
      return;
    }
    const orbitBtn = ev.target?.closest?.("[data-open-artist-orbit]");
    if (orbitBtn) {
      openArtistOrbit(orbitBtn.dataset.openArtistOrbit);
    }
  });

  function renderExplore() {
    if (isSpotifyMode()) {
      $("main-view")?.classList.remove("is-orbit-view");
      renderSpotifyExplore();
      return;
    }
    const main = $("main-view");
    if (exploreSubMode === "orbit") {
      renderArtistOrbitView(main);
      return;
    }
    main.classList.remove("is-orbit-view");
    if (exploreSubMode === "iceberg") {
      renderGenreIcebergView(main);
      return;
    }
    const h = state.home || {};
    const cur = currentTrack();
    const curVid = cur?.video_id || "";

    const genreChips = ["All", ...getHomeGenreChips()];
    if (exploreGenreFilter !== "All" && !genreChips.some((g) => g.toLowerCase() === exploreGenreFilter.toLowerCase())) {
      genreChips.splice(1, 0, exploreGenreFilter);
    }
    const isFiltered = exploreGenreFilter !== "All";
    const activeFamily = isFiltered ? genreFamilyForLabel(exploreGenreFilter) : null;
    const genreKey = exploreGenreFilter.toLowerCase();
    const isGenreLoading = Boolean(isFiltered && exploreGenreLoading[genreKey]);

    if (isFiltered && !Array.isArray(exploreGenreTracksCache[genreKey]) && !exploreGenreLoading[genreKey]) {
      setTimeout(() => loadExploreGenreTracks(exploreGenreFilter, false), 0);
    }

    const rawArtists = state.subscribed_artists || [];
    const allArtists = isFiltered
      ? rawArtists.filter((a) => itemMatchesExploreGenre([a.genre, a.context_note], a.name, exploreGenreFilter, activeFamily))
      : rawArtists;
    const visibleArtists = exploreShowAllArtists ? allArtists : allArtists.slice(0, 5);

    const rawReleases = state.fresh_releases || [];
    const allReleases = isFiltered
      ? rawReleases.filter((r) => itemMatchesExploreGenre([r.genre, r.release_name, r.context_note], r.artist, exploreGenreFilter, activeFamily))
      : rawReleases;
    const visibleReleases = exploreShowAllReleases ? allReleases : allReleases.slice(0, 5);

    // Build Discovered for You track buffet (strictly deduplicated by video_id + title/artist)
    let discTracks = [];
    {
      const seenVids = new Set();
      const seenTrackSig = new Set();
      const pushUnique = (t) => {
        if (!t) return;
        const vid = String(t.video_id || "").trim().toLowerCase();
        const sig = `${String(t.title || "").trim().toLowerCase()}::${cleanArtist(t.artist || "").toLowerCase()}`;
        if ((vid && seenVids.has(vid)) || seenTrackSig.has(sig)) return;
        if (vid) seenVids.add(vid);
        seenTrackSig.add(sig);
        discTracks.push(t);
      };
      if (isFiltered) {
        for (const t of (exploreGenreTracksCache[genreKey] || [])) {
          if (itemMatchesExploreGenre([t.genre, t.title, t.album], t.artist, exploreGenreFilter, activeFamily)) {
            pushUnique(t);
          }
        }
        for (const t of (h.discovered_for_you || [])) {
          if (itemMatchesExploreGenre([t.genre, t.title, t.album], t.artist, exploreGenreFilter, activeFamily)) {
            pushUnique(t);
          }
        }
      } else {
        for (const t of (h.discovered_for_you || [])) {
          pushUnique(t);
        }
      }
    }

    const filterDynItems = (items) => {
      if (!Array.isArray(items)) return [];
      if (!isFiltered) return items;
      return items.filter((c) => itemMatchesExploreGenre([c.title, c.subtitle, c.query, c.label, c.mix_tag], c.title, exploreGenreFilter, activeFamily));
    };

    const filteredMixed = filterDynItems(h.mixed_for_you);
    const filteredRecentShelves = (h.recent_artist_shelves || [])
      .map((grp) => {
        if (!isFiltered) return grp;
        const headingMatches = itemMatchesExploreGenre([grp.kicker, grp.heading], "", exploreGenreFilter, activeFamily);
        const items = headingMatches ? (grp.items || []) : filterDynItems(grp.items);
        return items.length ? { ...grp, items } : null;
      })
      .filter(Boolean);

    // Strictly deduplicate suggested artists across every Similar-to shelf
    const seenSimilarCardKeys = new Set();
    const filteredSimilarShelves = (h.similar_to_shelves || [])
      .map((grp) => {
        const baseItems = !isFiltered
          ? (grp.items || [])
          : (itemMatchesExploreGenre([grp.kicker, grp.heading], "", exploreGenreFilter, activeFamily)
              ? (grp.items || [])
              : filterDynItems(grp.items));
        const deduped = baseItems.filter((c) => {
          const k = cleanArtist(c?.title || "").toLowerCase();
          if (!k || seenSimilarCardKeys.has(k)) return false;
          seenSimilarCardKeys.add(k);
          return true;
        });
        return deduped.length ? { ...grp, items: deduped } : null;
      })
      .filter(Boolean);

    // Strictly deduplicate Community Playlists by id + normalized (title, channel)
    const seenCommunityIds = new Set();
    const seenCommunitySigs = new Set();
    const filteredCommunityLive = (h.community_playlists_live || []).filter((pl) => {
      if (!pl) return false;
      if (isFiltered && !itemMatchesExploreGenre([pl.title, pl.channel, pl.seed_label], "", exploreGenreFilter, activeFamily)) {
        return false;
      }
      const pid = String(pl.id || "").trim();
      const sig = `${String(pl.title || "").trim().toLowerCase()}::${String(pl.channel || "").trim().toLowerCase()}`;
      if ((pid && seenCommunityIds.has(pid)) || seenCommunitySigs.has(sig)) return false;
      if (pid) seenCommunityIds.add(pid);
      seenCommunitySigs.add(sig);
      return true;
    });
    const filteredCurated = filterDynItems(h.curated_and_community);
    const filteredDaily = filterDynItems(h.daily_and_essentials);
    const showPodcasts = !isFiltered || activeFamily === "podcast";

    let html = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker">DISCOVER &amp; CURATED</div>
          <h1 class="shelf-title">Explore</h1>
        </div>
        <div class="explore-header-actions">
          ${renderDiscoverModeTabs()}
          <button class="more-btn" id="btn-exp-refresh">Refresh Feed</button>
        </div>
      </div>

      <div class="explore-genre-strip" role="tablist" aria-label="Discover by genre">
        ${genreChips.map((g) => `
          <button type="button" class="mood-chip ${g.toLowerCase() === genreKey ? "active" : ""}" data-exp-genre="${esc(g)}">${esc(g)}</button>
        `).join("")}
      </div>
    `;

    if (isFiltered) {
      html += `
        <div class="explore-genre-banner">
          <div class="explore-genre-banner-copy">
            <div class="explore-genre-banner-title">Discover Lane: ${esc(exploreGenreFilter)}</div>
            <div class="explore-genre-banner-sub">Buffet shelves &amp; sequential radio are locked strictly to ${esc(exploreGenreFilter)} — unrelated genres are filtered out.</div>
          </div>
          <div class="explore-genre-banner-actions">
            <button type="button" class="btn-primary" id="btn-exp-play-genre" ${isGenreLoading || !discTracks.length ? "disabled" : ""}>Play ${esc(exploreGenreFilter)} Radio</button>
            <button type="button" class="btn-secondary" id="btn-exp-refresh-genre" ${isGenreLoading ? "disabled" : ""}>Refresh Mix</button>
            <button type="button" class="more-btn" id="btn-exp-clear-genre">All Genres</button>
          </div>
        </div>
      `;
    }

    // When a genre lane is active, surface the genre-locked Discovered for You songs right at the top
    const renderDiscoveredSection = () => {
      if (isFiltered) {
        return `
          <section class="shelf">
            <div class="shelf-header">
              <div>
                <div class="shelf-kicker">${esc(exploreGenreFilter.toUpperCase())} • SEQUENTIAL DISCOVERY</div>
                <h2 class="shelf-title sm">Discovered ${esc(exploreGenreFilter)} Tracks</h2>
              </div>
              <div class="explore-header-actions">
                ${discTracks.length ? `<span class="explore-count-meta">${discTracks.length} related tracks · plays in sequence</span>` : ""}
              </div>
            </div>
            ${isGenreLoading && !discTracks.length
              ? `<div class="explore-empty-note">Curating related ${esc(exploreGenreFilter)} tracks and similar artists...</div>`
              : discTracks.length
                ? renderCarouselRow(
                    discTracks.map((t, i) => {
                      const { artist: displayArtist } = resolveTrackArtist(t.artist, t.title);
                      return renderCard(
                        { thumb: t.thumbnail_url, title: t.title, sub: `${exploreGenreFilter} • ${displayArtist}` },
                        { active: curVid && t.video_id === curVid, attrs: `data-play-disc="${i}"` }
                      );
                    }).join(""),
                    `Discovered ${exploreGenreFilter}`
                  )
                : `<div class="explore-empty-note">No related ${esc(exploreGenreFilter)} tracks loaded yet. Click Refresh Mix to pull more artists in this genre.</div>`}
          </section>
        `;
      }
      if (!discTracks.length) return "";
      return `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">SIMILAR TO YOUR RECENT LISTENING</div>
              <h2 class="shelf-title sm">Discovered for You</h2>
            </div>
          </div>
          ${renderCarouselRow(
            discTracks.map((t, i) => {
              const { artist: displayArtist } = resolveTrackArtist(t.artist, t.title);
              return renderCard(
                { thumb: t.thumbnail_url, title: t.title, sub: `${t.genre ? `${t.genre} • ` : "Song • "}${displayArtist}` },
                { active: curVid && t.video_id === curVid, attrs: `data-play-disc="${i}"` }
              );
            }).join(""),
            "Discovered for You"
          )}
        </section>
      `;
    };

    // Lead Explore with genuine discovery shelves first
    html += renderDiscoveredSection();

    if (!isFiltered || visibleReleases.length) {
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">POWERED BY LISTENBRAINZ${isFiltered ? ` · ${esc(exploreGenreFilter.toUpperCase())}` : ""}</div>
              <h2 class="shelf-title sm">Fresh Releases</h2>
            </div>
            <div class="explore-header-actions">
              ${allReleases.length ? `<span class="explore-count-meta">Showing ${visibleReleases.length} of ${allReleases.length}</span>` : ""}
              ${allReleases.length > 5 ? `<button class="more-btn" id="btn-exp-toggle-releases">${exploreShowAllReleases ? "Show top 5" : `Show all (${allReleases.length})`}</button>` : ""}
            </div>
          </div>
          ${visibleReleases.length
            ? `<div class="explore-spotlight-grid">${visibleReleases.map((r) => renderReleaseSpotCard(r)).join("")}</div>`
            : `<div class="explore-empty-note">Click Refresh Feed to load ListenBrainz Fresh Releases matched to your library.</div>`}
        </section>
      `;
    }

    // Genre Mixes (artwork strictly matched to each mix's verified genre artists)
    html += renderDynShelf("GENRE MIXES", isFiltered ? `${exploreGenreFilter} Mixes` : "Mixed for You", filteredMixed, false);

    // Affiliated & Listener-Matched Artists (true artist discovery)
    for (const grp of filteredSimilarShelves) {
      html += renderDynShelf(grp.kicker, grp.heading, grp.items, true);
    }

    // Live Community Playlists for You
    if (filteredCommunityLive.length) {
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">CURATED FROM YOUTUBE COMMUNITY</div>
              <h2 class="shelf-title sm">Community Playlists for You</h2>
            </div>
          </div>
          ${renderCarouselRow(
            filteredCommunityLive.map((pl) => renderCard(
              { thumb: pl.thumbnail_url, title: pl.title, sub: pl.channel || "Community Playlist" },
              { attrs: `data-open-pl="${esc(pl.id)}" data-open-pl-title="${esc(pl.title)}"` }
            )).join(""),
            "Community Playlists"
          )}
        </section>
      `;
    }

    // Featured & Trending Community Playlists
    html += renderDynShelf("CURATORS & LISTENER PICKS", "Featured & Trending Community Playlists", filteredCurated, false);

    // More from Current / Recent Artists
    for (const grp of filteredRecentShelves) {
      html += renderDynShelf(grp.kicker, grp.heading, grp.items, grp.circular);
    }

    // Your YouTube Artists (subscribed channels — tucked lower down & opens their Channel page on click)
    if (!isFiltered || visibleArtists.length) {
      html += `
        <section class="shelf">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker">SUBSCRIBED CHANNELS${isFiltered ? ` · ${esc(exploreGenreFilter.toUpperCase())}` : ""}</div>
              <h2 class="shelf-title sm">Your YouTube Artists</h2>
            </div>
            <div class="explore-header-actions">
              ${allArtists.length ? `<span class="explore-count-meta">Showing ${visibleArtists.length} of ${allArtists.length}</span>` : ""}
              ${allArtists.length > 5 ? `<button class="more-btn" id="btn-exp-toggle-artists">${exploreShowAllArtists ? "Show top 5" : `Show all (${allArtists.length})`}</button>` : ""}
            </div>
          </div>
          ${visibleArtists.length
            ? `<div class="explore-spotlight-grid">${visibleArtists.map((a) => renderArtistSpotCard(a)).join("")}</div>`
            : `<div class="explore-empty-note">Connect your account and click Refresh Feed to load your subscribed YouTube artists.</div>`}
        </section>
      `;
    }

    // Rotation & Staples
    html += renderDynShelf("ROTATION & STAPLES", "Daily Discover & All Time Essentials", filteredDaily, false);

    // Podcasts (only on All or Podcast filter)
    if (showPodcasts) {
      html += renderDynShelf("SHOWS & EPISODES", "Podcasts", h.podcasts_shelf, false);
    }

    main.innerHTML = html;

    $("btn-exp-refresh")?.addEventListener("click", () => invoke("bootstrap_profile"));
    $("btn-exp-toggle-artists")?.addEventListener("click", () => {
      exploreShowAllArtists = !exploreShowAllArtists;
      renderExplore();
    });
    $("btn-exp-toggle-releases")?.addEventListener("click", () => {
      exploreShowAllReleases = !exploreShowAllReleases;
      renderExplore();
    });
    main.querySelectorAll("[data-exp-genre]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const picked = btn.dataset.expGenre || "All";
        if (picked === exploreGenreFilter) return;
        exploreGenreFilter = picked;
        exploreShowAllArtists = false;
        exploreShowAllReleases = false;
        renderExplore();
        if (picked !== "All") {
          loadExploreGenreTracks(picked, false);
        }
      });
    });
    $("btn-exp-clear-genre")?.addEventListener("click", () => {
      exploreGenreFilter = "All";
      renderExplore();
    });
    $("btn-exp-refresh-genre")?.addEventListener("click", () => {
      if (isFiltered) loadExploreGenreTracks(exploreGenreFilter, true);
    });
    $("btn-exp-play-genre")?.addEventListener("click", () => {
      if (!discTracks.length) return;
      invoke("play_collection_tracks", {
        tracks: discTracks,
        startIdx: 0,
        label: `${exploreGenreFilter} Discover`,
        playlistId: null,
        shuffle: false,
        radioContext: exploreGenreFilter
      });
    });
    main.querySelectorAll("[data-play-disc]").forEach((el) => {
      el.addEventListener("click", () => {
        const idx = Number(el.dataset.playDisc);
        const track = discTracks[idx];
        if (!track) return;
        if (isFiltered) {
          // Sequential genre-locked playback: plays related tracks in order and auto-fills strictly within this genre
          invoke("play_collection_tracks", {
            tracks: discTracks,
            startIdx: idx,
            label: `${exploreGenreFilter} Discover`,
            playlistId: null,
            shuffle: false,
            radioContext: exploreGenreFilter
          });
        } else {
          const ctx = track.genre || "";
          invoke("play_or_inject_track", { track, contextQuery: ctx || null });
        }
      });
    });
    main.querySelectorAll("[data-ch-id]").forEach((el) => {
      el.addEventListener("click", () => {
        openChannelView(el.dataset.chId, el.dataset.chName, "explore", {
          thumb: el.dataset.chThumb || "",
          genre: el.dataset.chGenre || ""
        });
      });
    });
    main.querySelectorAll("[data-open-pl]").forEach((el) => {
      el.addEventListener("click", () => {
        openPlaylistView(el.dataset.openPl, el.dataset.openPlTitle || "Community Playlist", "explore");
      });
    });
    main.querySelectorAll("[data-q]").forEach((el) => {
      el.addEventListener("click", () => {
        let q = el.dataset.q || "";
        let lbl = el.dataset.label || q;
        const kind = el.dataset.kind || "";
        if (kind === "genre_mix") {
          const cleanGenre = lbl.replace(/\s+(genre\s+mix|mix)$/i, "").trim() || lbl;
          openGenreView(cleanGenre, q, "explore", "GENRE MIX", "genre");
          return;
        }
        if (isFiltered && !q.toLowerCase().includes(genreKey)) {
          q = `${q} ${exploreGenreFilter}`.trim();
        }
        invoke("search_and_play", { query: q, label: lbl });
      });
    });
    main.querySelectorAll("[data-artist-info]").forEach((el) => {
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        openArtistInfo(el.dataset.artistInfo, { tab: "explore", reopenStage: false });
      });
    });
    bindCarousels(main);
  }

  async function ensureCommentsLoaded(vid) {
    if (!vid || commentsCache[vid]) return;
    commentsCache[vid] = { loading: true, error: null, needsReauth: false, sourceNote: "", items: [] };
    if (activeTab === "nowplaying") renderNowPlaying();
    try {
      const res = await invoke("get_track_comments", { videoId: vid });
      commentsCache[vid] = {
        loading: false,
        error: res?.error || null,
        needsReauth: !!res?.needs_reauth,
        sourceNote: res?.source_note || "",
        items: res?.comments || []
      };
    } catch (err) {
      commentsCache[vid] = { loading: false, error: String(err), needsReauth: false, sourceNote: "", items: [] };
    }
    if (activeTab === "nowplaying") renderNowPlaying();
  }

  function isNpVideoAudioActive() { return false; }

  function sendNpVideoCommand(func, args = []) {
    const iframe = $("np-yt-iframe");
    if (!iframe || !iframe.contentWindow) return;
    if (func === "playVideo" || func === "pauseVideo") {
      npVideoExpectedYtState = func === "playVideo" ? 1 : 2;
      npVideoIgnoreYtUntil = performance.now() + 1800;
    } else if (func === "seekTo") {
      npVideoIgnoreYtUntil = Math.max(npVideoIgnoreYtUntil, performance.now() + 900);
    }
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: "command", func, args }),
        "https://www.youtube.com"
      );
    } catch {}
  }

  function syncNpVideoVolume(volOverride = null) {
    const iframe = $("np-yt-iframe");
    if (!iframe || !iframe.contentWindow) return;
    const rawVol = volOverride !== null ? Number(volOverride) : Number(state?.volume ?? 0.75);
    const vol = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol)) : 0.75;
    if (npVideoMuted || discordStream.enabled || vol <= 0.005) {
      sendNpVideoCommand("mute");
      sendNpVideoCommand("setVolume", [0]);
    } else {
      sendNpVideoCommand("unMute");
      sendNpVideoCommand("setVolume", [Math.round(vol * 100)]);
    }
  }

  function acquireNpVideoAudioOwnership() { npVideoAudioOwned = false; }

  function releaseNpVideoAudioOwnership() { npVideoAudioOwned = false; }

  function enforceSingleAudioLayer() {}

  function sendNpVideoListeningHandshake() {
    const iframe = $("np-yt-iframe");
    if (!iframe || !iframe.contentWindow) return;
    try {
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: "listening", id: 1, channel: "widget" }),
        "https://www.youtube.com"
      );
      iframe.contentWindow.postMessage(
        JSON.stringify({ event: "command", func: "addEventListener", args: ["onStateChange"] }),
        "https://www.youtube.com"
      );
    } catch {}
  }

  function handleNpVideoMessage(ev) {
    if (ev.origin !== "https://www.youtube.com" && ev.origin !== "https://www.youtube-nocookie.com") return;
    const iframe = $("np-yt-iframe");
    if (!iframe || !iframe.contentWindow || ev.source !== iframe.contentWindow) return;
    let data = ev.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        return;
      }
    }
    if (!data || typeof data !== "object") return;
    const firstHandshake = !npVideoHandshakeDone;
    npVideoHandshakeDone = true;

    // On initial handshake / ready, enforce volume + single-layer mute/unmute state
    if (data.event === "initialDelivery" || data.event === "onReady" || firstHandshake) {
      syncNpVideoVolume();
      if (data.event === "initialDelivery" || data.event === "onReady") {
        if (isNpVideoAudioActive()) {
          enforceSingleAudioLayer();
          if (npVideoIframePlaying) {
            sendNpVideoCommand("playVideo");
          } else {
            sendNpVideoCommand("pauseVideo");
          }
        }
        return;
      }
    }

    let ytState = null;
    if (data.event === "onStateChange" && typeof data.info === "number") {
      ytState = data.info;
    } else if (data.event === "infoDelivery" && data.info && typeof data.info === "object") {
      if (typeof data.info.currentTime === "number" && Number.isFinite(data.info.currentTime)) {
        npVideoIframePos = Math.max(0, data.info.currentTime);
        if (isNpVideoAudioActive()) {
          renderTransport();
        }
      }
      if (typeof data.info.playerState === "number") {
        ytState = data.info.playerState;
      }
    }

    // Only care about settled Playing (1), Paused (2), or Ended (0) states — ignore Unstarted (-1) and Buffering (3)
    if (ytState !== 1 && ytState !== 2 && ytState !== 0) return;

    const now = performance.now();
    // While waiting for a toolbar-originated playVideo/pauseVideo command to settle, ignore stale heartbeats
    if (now < npVideoIgnoreYtUntil) {
      if (ytState === npVideoExpectedYtState) {
        npVideoLastYtState = ytState;
        npVideoIframePlaying = ytState === 1;
        npVideoExpectedYtState = null;
        npVideoIgnoreYtUntil = Math.min(npVideoIgnoreYtUntil, now + 450);
      }
      return;
    }

    // Strictly deduplicate: only act on genuine state transitions (e.g., 2 -> 1 or 1 -> 2)
    if (ytState === npVideoLastYtState) return;
    npVideoLastYtState = ytState;

    const ytPlaying = ytState === 1;
    npVideoIframePlaying = ytPlaying;

    if (isNpVideoAudioActive()) {
      enforceSingleAudioLayer();
      renderTransport();
      if (ytState === 0) {
        const curVid = currentTrack()?.video_id || "";
        if (curVid && npVideoEndedVid !== curVid) {
          npVideoEndedVid = curVid;
          npVideoIframePlaying = true;
          npVideoIframePos = 0;
          invoke?.("next_track");
        }
      }
      return;
    }

    // Video Muted / Official Track mode: use idempotent set_playback_playing (never toggle_play_pause)
    if ((ytState === 1 || ytState === 2) && state) {
      sendNpVideoCommand("mute");
      if (ytPlaying !== Boolean(state.is_playing)) {
        npVideoIgnoreSyncUntil = now + 1800;
        npVideoLastPlaying = ytPlaying;
        state.is_playing = ytPlaying;
        renderTransport();
        invoke?.("set_playback_playing", { playing: ytPlaying, seekSec: null }).catch?.(() => {});
      }
    }
  }

  function bindNpVideoBridge(initiallyPlaying) {
    if (!npVideoMessageBound) {
      window.addEventListener("message", handleNpVideoMessage);
      npVideoMessageBound = true;
    }
    const iframe = $("np-yt-iframe");
    if (!iframe) return;
    npVideoHandshakeDone = false;
    const playInit = Boolean(initiallyPlaying);
    npVideoLastYtState = playInit ? 1 : 2;
    npVideoExpectedYtState = playInit ? 1 : null;
    npVideoIgnoreYtUntil = playInit ? performance.now() + 2000 : 0;
    const kick = () => {
      if ($("np-yt-iframe") !== iframe) return;
      sendNpVideoListeningHandshake();
      syncNpVideoVolume();
    };
    iframe.addEventListener("load", () => {
      kick();
      setTimeout(() => { if (!npVideoHandshakeDone) kick(); else syncNpVideoVolume(); }, 400);
      setTimeout(() => { if (!npVideoHandshakeDone) kick(); else syncNpVideoVolume(); }, 1200);
    });
    setTimeout(() => { if (!npVideoHandshakeDone) kick(); }, 500);
  }

  function updateNpVideoOverlayState(playing) {
    const overlay = $("np-video-overlay");
    const btn = $("np-video-center-toggle");
    if (!overlay || !btn) return;
    const isPlay = Boolean(playing);
    overlay.classList.toggle("is-paused", !isPlay);
    btn.setAttribute("aria-label", isPlay ? "Pause video" : "Play video");
    const iconSvg = btn.querySelector("svg");
    if (iconSvg) {
      iconSvg.innerHTML = isPlay
        ? `<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>`
        : `<polygon points="8,5 20,12 8,19"/>`;
    }
    if (isPlay && overlay.classList.contains("is-visible") && !npVideoOverlayHideTimer) {
      npVideoOverlayHideTimer = setTimeout(() => {
        npVideoOverlayHideTimer = null;
        overlay.classList.remove("is-visible");
      }, 320);
    }
  }

  function bindNpVideoOverlay() {
    const overlay = $("np-video-overlay");
    const slot = $("np-video-slot");
    const fsBtn = $("np-video-fs-btn");
    if (!overlay) return;
    const hideNow = () => {
      if (npVideoOverlayHideTimer) {
        clearTimeout(npVideoOverlayHideTimer);
        npVideoOverlayHideTimer = null;
      }
      overlay.classList.remove("is-visible");
    };
    const showBriefly = (ms = 850) => {
      overlay.classList.add("is-visible");
      if (npVideoOverlayHideTimer) clearTimeout(npVideoOverlayHideTimer);
      npVideoOverlayHideTimer = setTimeout(() => {
        npVideoOverlayHideTimer = null;
        overlay.classList.remove("is-visible");
      }, ms);
    };
    const toggleFullscreen = () => {
      if (!slot) return;
      if (document.fullscreenElement === slot) {
        document.exitFullscreen?.().catch?.(() => {});
      } else {
        slot.requestFullscreen?.().catch?.(() => {});
      }
    };
    overlay.addEventListener("pointermove", () => showBriefly(850));
    overlay.addEventListener("pointerleave", hideNow);
    overlay.addEventListener("mouseleave", hideNow);
    overlay.addEventListener("click", (e) => {
      if (e.target.closest("#np-video-fs-btn")) return;
      toggleNpAwarePlayPause();
      const nowPlaying = isNpVideoAudioActive() ? npVideoIframePlaying : Boolean(state?.is_playing);
      if (nowPlaying) {
        showBriefly(220);
      } else {
        hideNow();
      }
    });
    overlay.addEventListener("dblclick", (e) => {
      if (e.target.closest("#np-video-fs-btn")) return;
      toggleFullscreen();
    });
    fsBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      toggleFullscreen();
    });
  }

  function toggleNpAwarePlayPause() {
    if (!currentTrack()) return;
    if (isSpotifyMode()) {
      spTogglePlay();
      return;
    }
    if (isNpVideoAudioActive()) {
      npVideoIframePlaying = !npVideoIframePlaying;
      npVideoLastYtState = npVideoIframePlaying ? 1 : 2;
      // Guarantee native engine stays paused while Video Audio owns playback
      if (state?.is_playing) {
        state.is_playing = false;
        invoke?.("set_video_audio_mode", { active: true, resumeNative: false, seekSec: null }).catch?.(() => {});
      }
      syncNpVideoVolume();
      sendNpVideoCommand(npVideoIframePlaying ? "playVideo" : "pauseVideo");
      renderTransport();
      return;
    }
    if (activeTab === "nowplaying" && npMediaTab === "video" && $("np-yt-iframe")) {
      const nextPlaying = !Boolean(state?.is_playing);
      npVideoIgnoreSyncUntil = performance.now() + 1800;
      npVideoLastPlaying = nextPlaying;
      npVideoIframePlaying = nextPlaying;
      npVideoLastYtState = nextPlaying ? 1 : 2;
      if (state) state.is_playing = nextPlaying;
      renderTransport();
      sendNpVideoCommand("mute");
      sendNpVideoCommand(nextPlaying ? "playVideo" : "pauseVideo");
      invoke?.("set_playback_playing", { playing: nextPlaying, seekSec: null }).catch?.(() => {});
      return;
    }
    invoke?.("toggle_play_pause");
  }

  function syncNpVideoPlaybackState() {
    if (activeTab !== "nowplaying" || npMediaTab !== "video" || !state) return;
    if (!npVideoMuted && !discordStream.enabled) {
      // Video Audio mode owns playback — ensure native engine is silenced
      enforceSingleAudioLayer();
      return;
    }
    sendNpVideoCommand("mute");
    if (performance.now() < npVideoIgnoreSyncUntil) return;
    const playing = Boolean(state.is_playing);
    if (npVideoLastPlaying === playing) return;
    npVideoLastPlaying = playing;
    npVideoIframePlaying = playing;
    npVideoLastYtState = playing ? 1 : 2;
    sendNpVideoCommand(playing ? "playVideo" : "pauseVideo");
  }

  function buildNpInlineLyricsMarkup() {
    const lines = state?.lyrics?.lines || [];
    if (!lines.length) {
      return `
        <div class="np-inline-lyrics-empty">
          <p>${esc(state?.lyrics?.status || "No lyrics loaded for this track yet.")}</p>
          <button type="button" class="np-mini-btn np-chip-btn" id="np-inline-reload-lyrics">Reload Lyrics</button>
        </div>
      `;
    }
    return lines.map(([ts, text], i) => `
      <div class="np-lyric-line" data-np-lyr-idx="${i}" data-ts="${ts}">${esc(text)}</div>
    `).join("");
  }

  function bindNpInlineLyricsEvents(container) {
    if (!container) return;
    container.querySelector("#np-inline-reload-lyrics")?.addEventListener("click", () => {
      invoke?.("reload_lyrics");
    });
    container.querySelectorAll(".np-lyric-line").forEach((el) => {
      el.addEventListener("click", () => {
        if (state?.lyrics?.is_synced) {
          invoke?.("seek_to", { sec: Number(el.dataset.ts) });
        }
      });
    });
  }

  function updateNpInlineLyrics(forceScroll = false) {
    if (activeTab !== "nowplaying" || npMediaTab !== "lyrics" || !state?.lyrics?.lines?.length) return;
    const listEl = $("np-inline-lyrics-list");
    if (!listEl) return;
    const effectivePos = getInterpolatedPosSec();
    const lines = state.lyrics.lines;
    let activeIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (effectivePos >= lines[i][0]) activeIdx = i;
    }
    if (!forceScroll && activeIdx === npInlineLastLyricIdx) return;
    npInlineLastLyricIdx = activeIdx;

    const nodes = listEl.querySelectorAll(".np-lyric-line");
    nodes.forEach((node, i) => {
      node.classList.toggle("active", i === activeIdx);
      node.classList.toggle("past", i < activeIdx);
    });
    const activeNode = nodes[activeIdx];
    if (activeNode) {
      const targetTop = Math.max(
        0,
        activeNode.offsetTop - listEl.clientHeight / 2 + activeNode.clientHeight / 2
      );
      listEl.scrollTo({ top: targetTop, behavior: forceScroll ? "auto" : "smooth" });
    }
  }

  function renderNpCommentsBodyHtml(vid, cState) {
    if (!vid) return `<p style="color:var(--text-muted);font-size:13px">Play a track to load YouTube comments.</p>`;
    if (cState?.loading) return `<p style="color:var(--text-muted);font-size:13px">Loading top YouTube comments...</p>`;
    if (cState?.needsReauth) {
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:14px;flex-wrap:wrap">
          <p style="color:var(--text-muted);font-size:13px">${esc(cState.error)}</p>
          <button class="btn-primary" id="np-reauth-comments" style="font-size:12.5px;padding:8px 14px">Reconnect Google Account</button>
        </div>
      `;
    }
    if (cState?.error) return `<p style="color:var(--text-muted);font-size:13px">${esc(cState.error)}</p>`;
    if (cState?.items && cState.items.length) {
      return `
        <div class="comments-list">
          ${cState.items.map((c) => `
            <div class="comment-item">
              <div class="comment-avatar">
                ${safeImageUrl(c.author_avatar) ? `<img src="${esc(safeImageUrl(c.author_avatar))}" alt="" loading="lazy" />` : esc((c.author || "Y").slice(0, 1).toUpperCase())}
              </div>
              <div class="comment-body">
                <div class="comment-head">
                  <span class="comment-author">${esc(c.author)}</span>
                  <span class="comment-date">${esc(c.published_at)}</span>
                  ${c.like_count ? `<span class="comment-likes">• 👍 ${c.like_count}</span>` : ""}
                </div>
                <div class="comment-text">${esc(c.text)}</div>
              </div>
            </div>
          `).join("")}
        </div>
      `;
    }
    return `<p style="color:var(--text-muted);font-size:13px">No comments found for this track.</p>`;
  }

  function renderNowPlaying() {
    const main = $("main-view");
    const spotifyMode = isSpotifyMode();
    const t = currentTrack();
    if (!t || (!t.video_id && !t.title)) {
      const prefName = spotifyMode ? (state.spotify_account || getPreferredUserName()) : getPreferredUserName();
      main.innerHTML = `
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">${spotifyMode ? "SPOTIFY SESSION" : "FRESH SESSION"}</div>
            <h1 class="shelf-title">Now Playing</h1>
          </div>
        </div>
        <div class="panel-box np-empty-state">
          <div class="np-empty-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18V5l12-2v13"></path><circle cx="6" cy="18" r="3"></circle><circle cx="18" cy="16" r="3"></circle></svg>
          </div>
          <h2 class="np-empty-title">${prefName ? `Nothing queued yet, ${esc(prefName)}` : "Nothing playing yet"}</h2>
          <p class="np-empty-desc">${spotifyMode
            ? "Import a playlist from a previous Spotify account or pick a track from your Spotify library to start listening."
            : "FREQ starts every session clean without auto-loading old tracks. Search for a song or pick one from Home or your Library to start listening."}</p>
          <div class="np-empty-actions">
            ${spotifyMode
              ? `<button type="button" class="btn-spotify" id="btn-np-sp-import">Import Spotify Playlist</button>`
              : `<button type="button" class="btn-primary" id="btn-np-empty-home">Browse Home</button>`}
            <button type="button" class="btn-secondary" id="btn-np-empty-search">${spotifyMode ? "Search Spotify Library" : "Search Music"}</button>
          </div>
        </div>
      `;
      $("btn-np-sp-import")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
      $("btn-np-empty-home")?.addEventListener("click", () => { activeTab = "home"; renderAll(); });
      $("btn-np-empty-search")?.addEventListener("click", () => {
        const inp = $("search-input");
        inp?.focus();
        inp?.select();
      });
      return;
    }

    const disp = formatTrackDisplay(t);

    // ISOLATED SPOTIFY NOW PLAYING — Zero YouTube comments or YouTube embeds
    if (spotifyMode) {
      if (npMediaTab === "video") npMediaTab = "art";
      const len = spQueue.length;
      const upNext = [];
      for (let i = 1; i < Math.min(len, 24); i++) {
        const idx = (spIdx + i) % len;
        upNext.push({ idx, t: spQueue[idx] });
      }
      const isLiked = (state.spotify_liked_tracks || []).some((x) => (x.id && x.id === t.id) || (x.title === t.title && x.artist === t.artist));
      main.innerHTML = `
        <div class="np-shell" data-np-platform="sp" data-np-vid="${esc(t.id || t.title)}" data-np-mode="${esc(npMediaTab)}">
          <div class="shelf-header">
            <div>
              <div class="shelf-kicker" style="color:#4ade80">SPOTIFY NOW PLAYING</div>
              <h1 class="shelf-title">Now Playing</h1>
            </div>
          </div>
          <div class="np-grid">
            <div class="panel-box np-hero-card">
              <div class="np-mode-bar">
                <div class="np-mode-tabs" role="tablist" aria-label="Now Playing view">
                  <button type="button" role="tab" aria-selected="${npMediaTab === "art"}" class="np-mode-tab ${npMediaTab === "art" ? "active" : ""}" data-np-tab="art">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                    <span>Album Art</span>
                  </button>
                  <button type="button" role="tab" aria-selected="${npMediaTab === "lyrics"}" class="np-mode-tab ${npMediaTab === "lyrics" ? "active" : ""}" data-np-tab="lyrics">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                    <span>Lyrics</span>
                  </button>
                </div>
                ${npMediaTab === "lyrics" ? `
                  <div class="np-mode-utils">
                    <button type="button" class="np-util-btn" id="np-open-fullscreen-lyrics" title="Open Fullscreen Lyrics">Fullscreen</button>
                  </div>
                ` : ""}
              </div>

              <div class="np-media-viewport ${npMediaTab === "lyrics" ? "is-lyrics" : "is-art"}">
                ${npMediaTab === "lyrics" ? `
                  <div class="np-inline-lyrics" id="np-inline-lyrics-list">${buildNpInlineLyricsMarkup()}</div>
                ` : `
                  <div class="np-art-frame is-square" data-art-sig="${esc(t?.thumbnail_url || t?.video_id || disp.title || "")}">
                    ${npArtHtml(t, disp.title)}
                  </div>
                `}
              </div>

              <div class="np-hero-footer">
                <div class="np-footer-meta">
                  <h2 class="np-track-title">${esc(disp.title)}</h2>
                  <p class="np-track-sub">${formatTrackSubHtml(t)}</p>
                </div>
                <div class="np-actions-bar" role="group" aria-label="Spotify track actions">
                  <button class="np-mini-btn np-chip-btn ${isLiked ? "is-active" : ""}" id="np-sp-like" title="Like song in Spotify Library">
                    <span>${isLiked ? "♥ Liked" : "♡ Like"}</span>
                  </button>
                  <button class="np-mini-btn np-chip-btn" id="np-artist-info" title="View artist biography and stats">
                    <span>More Info</span>
                  </button>
                  <button type="button" class="np-mini-btn np-chip-btn np-ig-btn" id="np-share-instagram" aria-label="Share to Instagram Story" title="Share to Instagram Story">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
                  </button>
                  <button type="button" class="np-mini-btn np-chip-btn np-dc-btn ${getDiscordStreamUiMeta().stateClass}" id="np-stream-discord" aria-label="Stream to Discord" aria-pressed="${discordStream.enabled ? "true" : "false"}" title="${esc(getDiscordStreamUiMeta().title)}">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.48 0c-.16-.39-.41-.87-.62-1.25a.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.89 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-2a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .08.03 19.83 19.83 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z"/></svg>
                    <span class="discord-stream-dot" aria-hidden="true"></span>
                  </button>
                </div>
              </div>
            </div>

            <div class="panel-box np-queue-card">
              <div class="np-queue-header">
                <h3>Up Next · ${esc(spQueueLabel || "Spotify Queue")}</h3>
                <span class="np-queue-count">${upNext.length} queued</span>
              </div>
              <div class="track-list np-queue-list">
                ${upNext.length ? upNext.map(({ idx, t: item }) => {
                  const itemDisp = formatTrackDisplay(item);
                  return `
                  <div class="track-row" data-sp-np-idx="${idx}">
                    <div class="track-thumb">${artHtml(item.thumbnail_url, itemDisp.title, false)}</div>
                    <div class="track-info">
                      <div class="track-title">${esc(itemDisp.title)}</div>
                      <div class="track-sub">${esc(itemDisp.artist)}</div>
                    </div>
                  </div>
                `;
                }).join("") : `<p style="color:var(--text-muted);font-size:13px">End of Spotify playlist queue.</p>`}
              </div>
            </div>
          </div>
        </div>
      `;
      main.querySelectorAll("[data-np-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          npMediaTab = btn.dataset.npTab;
          npInlineLastLyricIdx = -1;
          renderNowPlaying();
        });
      });
      $("np-open-fullscreen-lyrics")?.addEventListener("click", () => openLyricsStage());
      $("np-sp-like")?.addEventListener("click", () => spToggleLike(spCurrentTrack()));
      $("np-artist-info")?.addEventListener("click", () => { const cur = currentTrack() || t; const cd = formatTrackDisplay(cur); openArtistInfo(cd.artist || cur.artist || cur.title, { tab: "nowplaying", reopenStage: false }, cur.title || ""); });
      $("np-share-instagram")?.addEventListener("click", () => openInstagramQuickShareModal(currentTrack() || t));
      $("np-stream-discord")?.addEventListener("click", () => toggleDiscordStream());
      if (npMediaTab === "art") {
        bindNpArtFraming();
      }
      if (npMediaTab === "lyrics") {
        bindNpInlineLyricsEvents($("np-inline-lyrics-list"));
        updateNpInlineLyrics(true);
      }
      main.querySelectorAll("[data-sp-np-idx]").forEach((row) => {
        row.addEventListener("click", () => {
          spIdx = Number(row.dataset.spNpIdx);
          spScrobbledKey = "";
          spLoadCurrentTrack(true);
        });
      });
      return;
    }

    const vid = t?.video_id || "";
    const hasEmbeddableVideo = isValidYouTubeVideoId(vid);
    if (vid && state.signed_in && !commentsCache[vid]) {
      ensureCommentsLoaded(vid);
    }
    const cState = vid ? commentsCache[vid] : null;
    const len = state.tracks.length;
    const upNext = [];
    for (let i = 1; i < Math.min(len, 24); i++) {
      const idx = (state.current_idx + i) % len;
      upNext.push({ idx, t: state.tracks[idx] });
    }
    const isLiked = !!(vid && state.liked_tracks && state.liked_tracks.some((x) => x.video_id === vid));

    // Patch Now Playing in-place across same-queue track clicks & background video_id resolutions
    const npQueueSig = `${len}:${state.tracks[0]?.id || ""}:${state.tracks[len - 1]?.id || ""}`;
    const npTrackKey = `${t?.id || ""}|${t?.title || ""}|${state.current_idx}|${len}`;
    const existingShell = main.querySelector(".np-shell");
    const sameVideoEmbed = npMediaTab !== "video" || (existingShell?.dataset.npVid === vid && existingShell?.dataset.npTrackKey === npTrackKey);
    const canPatchInPlace =
      existingShell &&
      existingShell.dataset.npPlatform === "yt" &&
      existingShell.dataset.npMode === npMediaTab &&
      len > 0 &&
      len <= 60 &&
      existingShell.dataset.npQueueSig === npQueueSig &&
      sameVideoEmbed;

    if (canPatchInPlace) {
      const trackOrVidChanged = existingShell.dataset.npTrackKey !== npTrackKey || existingShell.dataset.npVid !== vid;
      existingShell.dataset.npTrackKey = npTrackKey;
      existingShell.dataset.npVid = vid;

      if (trackOrVidChanged) {
        const hdrSub = existingShell.querySelector(".shelf-header .disco-sub");
        if (hdrSub && t) hdrSub.innerHTML = formatNpHeaderSubHtml(t, disp);
        const titleEl = existingShell.querySelector(".np-track-title");
        if (titleEl) titleEl.textContent = disp.title || "No Track Selected";
        const subEl = existingShell.querySelector(".np-track-sub");
        if (subEl) subEl.innerHTML = t ? formatTrackSubHtml(t) : "";

        if (npMediaTab === "art" && t) {
          const artFrame = existingShell.querySelector(".np-art-frame");
          if (artFrame) {
            const nextArtSig = t.thumbnail_url || t.video_id || disp.title || "";
            if (artFrame.dataset.artSig !== nextArtSig) {
              artFrame.dataset.artSig = nextArtSig;
              artFrame.innerHTML = npArtHtml(t, disp.title);
              bindNpArtFraming();
            }
          }
        }

        existingShell.querySelectorAll(".np-track-row[data-idx]").forEach((r) => {
          const rIdx = Number(r.dataset.idx);
          const isAct = rIdx === state.current_idx;
          r.classList.toggle("is-playing", isAct);
          const numEl = r.querySelector(".disco-track-num");
          if (numEl) numEl.innerHTML = isAct ? "&#9654;" : String(rIdx + 1);
        });
      }

      const reloadCommentsBtn = $("np-reload-comments");
      if (reloadCommentsBtn) {
        reloadCommentsBtn.style.display = vid ? "" : "none";
      }

      const likeBtn = $("np-like");
      if (likeBtn) {
        likeBtn.classList.toggle("is-active", isLiked);
        const svg = likeBtn.querySelector("svg");
        if (svg) svg.setAttribute("fill", isLiked ? "currentColor" : "none");
      }
      const commentsNote = $("np-comments-note");
      if (commentsNote) {
        commentsNote.textContent = cState?.sourceNote ? `• ${cState.sourceNote}` : "";
      }
      const commentsBody = $("np-comments-body");
      if (commentsBody) {
        const nextCommentsHtml = renderNpCommentsBodyHtml(vid, cState);
        if (commentsBody.dataset.sig !== `${cState?.loading ? 1 : 0}:${cState?.items?.length || 0}:${cState?.error || ""}`) {
          commentsBody.dataset.sig = `${cState?.loading ? 1 : 0}:${cState?.items?.length || 0}:${cState?.error || ""}`;
          commentsBody.innerHTML = nextCommentsHtml;
          $("np-reauth-comments")?.addEventListener("click", () => {
            commentsCache = {};
            invoke("start_google_signin");
          });
        }
      }
      if (npMediaTab === "lyrics") {
        const lyrBox = $("np-inline-lyrics-list");
        const lyrSig = `${state?.lyrics?.lines?.length || 0}:${state?.lyrics?.status || ""}`;
        if (lyrBox && lyrBox.dataset.lyrSig !== lyrSig) {
          lyrBox.dataset.lyrSig = lyrSig;
          lyrBox.innerHTML = buildNpInlineLyricsMarkup();
          bindNpInlineLyricsEvents(lyrBox);
          npInlineLastLyricIdx = -1;
        }
        updateNpInlineLyrics(false);
      }
      if (false) {
        syncNpVideoPlaybackState();
      }
      return;
    }

    if (vid !== npVideoLastVid) {
      npVideoEndedVid = "";
      npVideoLastVid = vid;
    }

    const startSec = Math.max(0, Math.floor(Number(state.position_sec) || 0));
    const useVideoAudio = false;
    const shouldVideoAutoplay = useVideoAudio
      ? (npVideoAudioOwned ? Boolean(npVideoIframePlaying) : Boolean(state.is_playing))
      : Boolean(state.is_playing);

    if (useVideoAudio) {
      acquireNpVideoAudioOwnership(shouldVideoAutoplay, startSec);
    } else if (npVideoAudioOwned) {
      releaseNpVideoAudioOwnership({ resumeNative: !discordStream.enabled });
    }

    const originParam = /^https?:$/i.test(window.location.protocol)
      ? `&origin=${encodeURIComponent(window.location.origin)}`
      : "";
    const iframeMuted = npVideoMuted || discordStream.enabled || (Number(state.volume ?? 0.75) <= 0.005);
    const embedSrc = hasEmbeddableVideo
      ? `https://www.youtube.com/embed/${encodeURIComponent(vid)}?autoplay=${shouldVideoAutoplay ? 1 : 0}&mute=${iframeMuted ? 1 : 0}&start=${startSec}&controls=0&rel=0&modestbranding=1&iv_load_policy=3&fs=0&disablekb=1&playsinline=1&enablejsapi=1&widgetid=1${originParam}`
      : "";
    npVideoLastPlaying = useVideoAudio ? false : Boolean(state.is_playing);
    npVideoIframePlaying = shouldVideoAutoplay;
    npVideoIframePos = startSec;
    npInlineLastLyricIdx = -1;

    main.innerHTML = `
      <div class="np-shell" data-np-platform="yt" data-np-vid="${esc(vid)}" data-np-track-key="${esc(npTrackKey)}" data-np-queue-sig="${esc(npQueueSig)}" data-np-mode="${esc(npMediaTab)}">
        <div class="shelf-header">
          <div>
            <div class="shelf-kicker">NOW PLAYING</div>
            <h1 class="shelf-title">Now Playing</h1>
            ${t ? `<div class="disco-sub" style="margin-top:2px">${formatNpHeaderSubHtml(t, disp)}</div>` : ""}
          </div>
        </div>
        <div class="np-grid">
          <div class="panel-box np-hero-card">
            <div class="np-mode-bar">
              <div class="np-mode-tabs" role="tablist" aria-label="Now Playing view">
                <button type="button" role="tab" aria-selected="${npMediaTab === "art"}" class="np-mode-tab ${npMediaTab === "art" ? "active" : ""}" data-np-tab="art">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>
                  <span>Album Art</span>
                </button>
                <button type="button" role="tab" aria-selected="${npMediaTab === "lyrics"}" class="np-mode-tab ${npMediaTab === "lyrics" ? "active" : ""}" data-np-tab="lyrics">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
                  <span>Lyrics</span>
                </button>
              </div>
              <div class="np-mode-utils">
                ${npMediaTab === "video" && hasEmbeddableVideo ? `
                  <button type="button" class="np-util-btn ${!npVideoMuted ? "is-active" : ""}" id="np-video-audio-toggle" title="${!npVideoMuted ? "Video Audio is active (single layer). Click to switch to Official Track audio." : "Official Track audio is active (video muted). Click to switch to Video Audio."}">
                    ${npVideoMuted ? "Official Track" : "Video Audio"}
                  </button>
                  <button type="button" class="np-util-btn" id="np-video-sync" title="Sync video timestamp to current track position">Sync</button>
                ` : ""}
                ${npMediaTab === "lyrics" ? `
                  <button type="button" class="np-util-btn" id="np-open-fullscreen-lyrics" title="Open Fullscreen Lyrics">Fullscreen</button>
                ` : ""}
              </div>
            </div>

            <div class="np-media-viewport ${npMediaTab === "video" ? "is-video" : npMediaTab === "lyrics" ? "is-lyrics" : "is-art"}">
              ${npMediaTab === "video" ? `
                <div class="np-video-frame" id="np-video-slot">
                  ${hasEmbeddableVideo ? `
                    <iframe
                      id="np-yt-iframe"
                      class="np-yt-iframe"
                      src="${esc(embedSrc)}"
                      title="${esc(disp.title)}"
                      allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                      referrerpolicy="strict-origin-when-cross-origin"
                      allowfullscreen
                    ></iframe>
                    <div class="np-video-overlay ${shouldVideoAutoplay ? "" : "is-paused"}" id="np-video-overlay" aria-label="Video playback controls">
                      <button type="button" class="np-video-center-btn" id="np-video-center-toggle" aria-label="${shouldVideoAutoplay ? "Pause video" : "Play video"}">
                        <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true">
                          ${shouldVideoAutoplay
                            ? `<rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/>`
                            : `<polygon points="8,5 20,12 8,19"/>`}
                        </svg>
                      </button>
                      <button type="button" class="np-video-fs-btn" id="np-video-fs-btn" title="Fullscreen video" aria-label="Toggle fullscreen">
                        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                          <polyline points="15 3 21 3 21 9"></polyline>
                          <polyline points="9 21 3 21 3 15"></polyline>
                          <line x1="21" y1="3" x2="14" y2="10"></line>
                          <line x1="3" y1="21" x2="10" y2="14"></line>
                        </svg>
                      </button>
                    </div>
                  ` : `
                    <div class="np-video-unavailable">
                      <p>No YouTube video stream is linked to this track.</p>
                      <button type="button" class="np-mini-btn np-chip-btn" id="np-video-back-art">Show Album Art</button>
                    </div>
                  `}
                </div>
              ` : npMediaTab === "lyrics" ? `
                <div class="np-inline-lyrics" id="np-inline-lyrics-list" data-lyr-sig="${esc(`${state?.lyrics?.lines?.length || 0}:${state?.lyrics?.status || ""}`)}">
                  ${buildNpInlineLyricsMarkup()}
                </div>
              ` : `
                <div class="np-art-frame is-square" data-art-sig="${esc(t?.thumbnail_url || t?.video_id || disp.title || "")}">
                  ${t ? npArtHtml(t, disp.title) : ""}
                </div>
              `}
            </div>

            <div class="np-hero-footer">
              <div class="np-footer-meta">
                <h2 class="np-track-title">${esc(disp.title || "No Track Selected")}</h2>
                <p class="np-track-sub">${t ? formatTrackSubHtml(t) : ""}</p>
              </div>
              ${t ? `
                <div class="np-actions-bar" role="group" aria-label="Track actions">
                  <div class="np-rate-group">
                    <button class="np-mini-btn ${isLiked ? "is-active" : ""}" id="np-like" title="Like track">
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="${isLiked ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M7 10v12"></path>
                        <path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"></path>
                      </svg>
                      <span>Like</span>
                    </button>
                    <span class="np-divider" aria-hidden="true"></span>
                    <button class="np-mini-btn" id="np-dislike" title="Dislike track">
                      <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                        <path d="M17 14V2"></path>
                        <path d="M9 18.12 10 14H4.17a2 2 0 0 1-1.92-2.56l2.33-8A2 2 0 0 1 6.5 2H20a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-2.76a2 2 0 0 0-1.79 1.11L12 22a3.13 3.13 0 0 1-3-3.88Z"></path>
                      </svg>
                      <span>Dislike</span>
                    </button>
                  </div>
                  <button class="np-mini-btn np-chip-btn" id="np-add-pl" title="Save to or create a playlist">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M11 12H3"></path>
                      <path d="M16 6H3"></path>
                      <path d="M16 18H3"></path>
                      <path d="M18 9v6"></path>
                      <path d="M21 12h-6"></path>
                    </svg>
                    <span>Playlist</span>
                  </button>
                  <button class="np-mini-btn np-chip-btn" id="np-similar" title="Play similar mix">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M4.9 19.1C1 15.2 1 8.8 4.9 4.9"></path>
                      <path d="M7.8 16.2c-2.3-2.3-2.3-6.1 0-8.5"></path>
                      <circle cx="12" cy="12" r="2"></circle>
                      <path d="M16.2 7.8c2.3 2.3 2.3 6.1 0 8.5"></path>
                      <path d="M19.1 4.9C23 8.8 23 15.1 19.1 19"></path>
                    </svg>
                    <span>Similar Mix</span>
                  </button>
                  <button class="np-mini-btn np-chip-btn" id="np-swap-official" title="Replace cover, karaoke, or mismatched audio with verified official studio audio (also updates your active playlist)">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <polyline points="16 3 21 3 21 8"></polyline>
                      <line x1="4" y1="20" x2="21" y2="3"></line>
                      <polyline points="21 16 21 21 16 21"></polyline>
                      <line x1="15" y1="15" x2="21" y2="21"></line>
                      <line x1="4" y1="4" x2="9" y2="9"></line>
                    </svg>
                    <span>Swap Official</span>
                  </button>
                  <button class="np-mini-btn np-chip-btn" id="np-verify-track" title="Confirm this is a clean studio-quality version of this track (community QA)">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path>
                      <polyline points="22 4 12 14.01 9 11.01"></polyline>
                    </svg>
                    <span>Needs Verification</span>
                  </button>
                  <button class="np-mini-btn np-chip-btn" id="np-artist-info" title="View artist biography and stats">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                      <circle cx="12" cy="12" r="10"></circle>
                      <line x1="12" y1="16" x2="12" y2="12"></line>
                      <line x1="12" y1="8" x2="12.01" y2="8"></line>
                    </svg>
                    <span>More Info</span>
                  </button>
                  <button type="button" class="np-mini-btn np-chip-btn np-ig-btn" id="np-share-instagram" aria-label="Share to Instagram Story" title="Share to Instagram Story">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
                  </button>
                  <button type="button" class="np-mini-btn np-chip-btn np-dc-btn ${getDiscordStreamUiMeta().stateClass}" id="np-stream-discord" aria-label="Stream to Discord" aria-pressed="${discordStream.enabled ? "true" : "false"}" title="${esc(getDiscordStreamUiMeta().title)}">
                    <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true"><path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.45.87-.61 1.25a18.27 18.27 0 0 0-5.48 0c-.16-.39-.41-.87-.62-1.25a.08.08 0 0 0-.08-.04 19.74 19.74 0 0 0-4.89 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.06 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .08-.03c.46-.63.87-1.3 1.23-2a.08.08 0 0 0-.04-.11 13.1 13.1 0 0 1-1.87-.89.08.08 0 0 1-.01-.13c.13-.09.25-.19.37-.29a.07.07 0 0 1 .08-.01c3.93 1.79 8.18 1.79 12.06 0a.07.07 0 0 1 .08.01c.12.1.25.2.37.29a.08.08 0 0 1-.01.13c-.6.35-1.22.65-1.87.89a.08.08 0 0 0-.04.11c.36.7.77 1.37 1.22 2a.08.08 0 0 0 .08.03 19.83 19.83 0 0 0 6-3.03.08.08 0 0 0 .03-.06c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.95 2.42-2.16 2.42Z"/></svg>
                    <span class="discord-stream-dot" aria-hidden="true"></span>
                  </button>
                </div>
              ` : ""}
            </div>
          </div>

          <div class="panel-box np-queue-card">
            <div class="np-queue-header">
              <div style="min-width:0">
                <div class="disco-drawer-kicker" style="margin-bottom:2px">${t?.album ? "ALBUM TRACKLIST" : "PLAYBACK QUEUE"}</div>
                <h3 style="margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${(t && isRealAlbumTitle(t.album) && isNavigableArtistName(disp.artist || t.artist)) ? `<button type="button" class="freq-nav-link" data-nav-artist="${esc(disp.artist || t.artist)}" data-nav-album="${esc(t.album)}" title="Open ${esc(t.album)} in ${esc(disp.artist || t.artist)} discography">${esc(t.album)}</button>` : esc(t?.album || "Up Next")}</h3>
              </div>
              <span class="np-queue-count">${len} ${len === 1 ? "track" : "tracks"}</span>
            </div>
            <div class="disco-track-list np-queue-list">
              ${len ? (() => {
                const winStart = len > 60 ? Math.max(0, state.current_idx - 10) : 0;
                const winEnd = Math.min(len, winStart + 60);
                const rows = [];
                for (let idx = winStart; idx < winEnd; idx++) {
                  const item = state.tracks[idx];
                  const itemDisp = formatTrackDisplay(item);
                  const isCur = idx === state.current_idx;
                  const showArtist = itemDisp.artist && itemDisp.artist.toLowerCase() !== (disp.artist || "").toLowerCase();
                  rows.push(`
                    <div class="disco-track-row np-track-row ${isCur ? "is-playing" : ""}" data-idx="${idx}" role="button" tabindex="0">
                      <span class="disco-track-num">${isCur ? "&#9654;" : (idx + 1)}</span>
                      <div class="disco-track-main">
                        <div class="disco-track-title">${esc(itemDisp.title)}</div>
                        ${showArtist ? `<div class="disco-track-artist">${esc(itemDisp.artist)}</div>` : ""}
                      </div>
                      <span class="disco-track-dur">${item.duration_sec > 0 ? fmtTime(item.duration_sec) : ""}</span>
                    </div>
                  `);
                }
                return rows.join("");
              })() : `<p style="color:var(--text-muted);font-size:13px">Queue is empty.</p>`}
            </div>
          </div>
        </div>

        <div class="panel-box" style="margin-top:20px">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:14px;gap:12px;flex-wrap:wrap">
            <div>
              <div class="shelf-kicker">YOUTUBE COMMUNITY</div>
              <h3 style="margin-top:2px">Comments <span id="np-comments-note" style="font-size:12px;font-weight:500;color:var(--text-muted);margin-left:8px">${cState?.sourceNote ? `• ${esc(cState.sourceNote)}` : ""}</span></h3>
            </div>
            <button class="btn-secondary" id="np-reload-comments" style="font-size:12px;padding:6px 12px;${vid ? "" : "display:none"}">Refresh Comments</button>
          </div>
          <div id="np-comments-body" data-sig="${esc(`${cState?.loading ? 1 : 0}:${cState?.items?.length || 0}:${cState?.error || ""}`)}">
            ${renderNpCommentsBodyHtml(vid, cState)}
          </div>
        </div>
      </div>
    `;

    main.querySelectorAll("[data-np-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nextTab = btn.dataset.npTab;
        if (nextTab === npMediaTab) return;
        if (npMediaTab === "video" && nextTab !== "video") {
          // Leaving Video -> stop video and seamlessly hand back to Official Track audio
          releaseNpVideoAudioOwnership({ resumeNative: true });
        } else if (nextTab === "video") {
          // Entering Video -> always default to Video Audio (single layer)
          npVideoMuted = false;
        }
        npMediaTab = (nextTab === "lyrics") ? "lyrics" : "art";
        npInlineLastLyricIdx = -1;
        renderNowPlaying();
        renderTransport();
      });
    });
    if (npMediaTab === "art") {
      bindNpArtFraming();
    }
    if (false) {
      bindNpVideoBridge(shouldVideoAutoplay);
      bindNpVideoOverlay();
    }
    $("np-open-fullscreen-lyrics")?.addEventListener("click", () => openLyricsStage());
    $("np-swap-official")?.addEventListener("click", async () => {
      const btn = $("np-swap-official");
      if (!btn || btn.disabled) return;
      const span = btn.querySelector("span");
      const origText = span ? span.textContent : "Swap Official";
      btn.disabled = true;
      if (span) span.textContent = "Swapping...";
      try {
        await invoke("swap_with_official_audio", {});
      } catch (err) {
        showToast(String(err || "Could not find an alternate official audio stream."), true);
      } finally {
        btn.disabled = false;
        if (span) span.textContent = origText;
      }
    });
    $("np-verify-track")?.addEventListener("click", async () => {
      const btn = $("np-verify-track");
      if (!btn || btn.disabled) return;
      if (!window.FreqCloud?.isSignedIn?.()) {
        showToast("Sign in to FREQ Cloud to verify tracks.", true);
        return;
      }
      const tr = state?.current_track || state?.tracks?.[state?.current_index];
      const videoId = tr?.video_id || tr?.id || "";
      if (!videoId) {
        showToast("No active YouTube track to verify.", true);
        return;
      }
      const span = btn.querySelector("span");
      btn.disabled = true;
      if (span) span.textContent = "Verifying...";
      try {
        await window.FreqCloud.verifyTrack({
          videoId,
          artist: tr.artist || tr.channel || "",
          title: tr.title || tr.name || "",
          album: tr.album || ""
        });
        btn.classList.add("is-active");
        if (span) span.textContent = "Verified ✓";
        window.FreqQA?.rememberVerified?.(tr.artist || tr.channel || "", tr.title || tr.name || "", videoId);
        const albumCheck = await window.FreqCloud.checkAlbumConfirmed(state?.tracks || []);
        if (albumCheck.confirmed && albumCheck.totalCount > 1) {
          showToast(`Album Confirmed! All ${albumCheck.totalCount} tracks verified.`);
        } else {
          showToast(`Track verified (${albumCheck.verifiedCount}/${albumCheck.totalCount || 1} in queue).`);
        }
        window.FreqQA?.syncNowPlaying?.(tr, state?.tracks || []);
      } catch (err) {
        showToast(String(err?.message || err || "Could not verify track."), true);
        if (span) span.textContent = "Verify Track";
      } finally {
        btn.disabled = false;
      }
    });
    window.FreqQA?.syncNowPlaying?.(state?.current_track || state?.tracks?.[state?.current_index], state?.tracks || []);
    $("np-video-back-art")?.addEventListener("click", () => {
      releaseNpVideoAudioOwnership({ resumeNative: true });
      npMediaTab = "art";
      renderNowPlaying();
      renderTransport();
    });
    $("np-video-audio-toggle")?.addEventListener("click", () => {
      const wantVideoAudio = npVideoMuted;
      npVideoMuted = !wantVideoAudio;
      const btn = $("np-video-audio-toggle");
      if (btn) {
        btn.classList.toggle("is-active", !npVideoMuted);
        btn.textContent = npVideoMuted ? "Official Track" : "Video Audio";
        btn.title = !npVideoMuted
          ? "Video Audio is active (single layer). Click to switch to Official Track audio."
          : "Official Track audio is active (video muted). Click to switch to Video Audio.";
      }
      if (!npVideoMuted) {
        // Switch exclusively to YouTube Video Audio (pause native engine atomically)
        const curPos = Number.isFinite(npVideoIframePos) ? npVideoIframePos : getInterpolatedPosSec();
        const shouldPlay = Boolean(state?.is_playing || npVideoIframePlaying);
        acquireNpVideoAudioOwnership(shouldPlay, curPos);
        npVideoLastYtState = shouldPlay ? 1 : 2;
        syncNpVideoVolume();
        sendNpVideoCommand(shouldPlay ? "playVideo" : "pauseVideo");
        renderTransport();
      } else {
        // Switch exclusively to Official Track audio (mute iframe first, then resume native atomically)
        const wasPlaying = Boolean(npVideoIframePlaying);
        const curPos = Number.isFinite(npVideoIframePos) ? npVideoIframePos : getInterpolatedPosSec();
        sendNpVideoCommand("mute");
        npVideoAudioOwned = false;
        npVideoIgnoreSyncUntil = performance.now() + 1800;
        npVideoLastPlaying = wasPlaying;
        if (state) {
          state.is_playing = wasPlaying;
          state.position_sec = curPos;
        }
        invoke?.("set_video_audio_mode", {
          active: false,
          resumeNative: wasPlaying,
          seekSec: curPos,
        }).catch?.(() => {});
        sendNpVideoCommand(wasPlaying ? "playVideo" : "pauseVideo");
        renderTransport();
      }
    });
    $("np-video-sync")?.addEventListener("click", () => {
      const targetSec = Math.max(0, Math.floor(getInterpolatedPosSec()));
      const isNowPlaying = isNpVideoAudioActive() ? npVideoIframePlaying : Boolean(state?.is_playing);
      sendNpVideoCommand("seekTo", [targetSec, true]);
      sendNpVideoCommand(isNowPlaying ? "playVideo" : "pauseVideo");
      showToast(`Video synced to ${fmtTime(targetSec)}.`, false);
    });
    if (npMediaTab === "lyrics") {
      bindNpInlineLyricsEvents($("np-inline-lyrics-list"));
      updateNpInlineLyrics(true);
    }

    $("np-like")?.addEventListener("click", () => {
      const cur = currentTrack();
      const isAlreadyLiked = cur?.video_id && (state?.liked_tracks || []).some((x) => x.video_id === cur.video_id);
      invoke("rate_current_track", { rating: isAlreadyLiked ? "none" : "like" });
    });
    $("np-dislike")?.addEventListener("click", () => invoke("rate_current_track", { rating: "dislike" }));
    $("np-add-pl")?.addEventListener("click", () => openPlaylistModal());
    $("np-similar")?.addEventListener("click", () => {
      if (t) {
        const queryArtist = disp.artist || t.title;
        invoke("search_and_play", { query: `${queryArtist} similar bands official audio`, label: `Similar to ${queryArtist}` });
      }
    });
    $("np-artist-info")?.addEventListener("click", () => {
      if (t) {
        { const cur = currentTrack() || t; const cd = formatTrackDisplay(cur); openArtistInfo(cd.artist || cur.artist || cur.title, { tab: "nowplaying", reopenStage: false }, cur.title || ""); };
      }
    });
    $("np-share-instagram")?.addEventListener("click", () => {
      { const cur = currentTrack(); if (cur) openInstagramQuickShareModal(cur); }
    });
    $("np-stream-discord")?.addEventListener("click", () => {
      toggleDiscordStream();
    });
    $("np-reauth-comments")?.addEventListener("click", () => {
      commentsCache = {};
      invoke("start_google_signin");
    });
    $("np-reload-comments")?.addEventListener("click", () => {
      { const curVid = currentTrack()?.video_id || ""; if (curVid) { delete commentsCache[curVid]; ensureCommentsLoaded(curVid); } }
    });
    main.querySelectorAll("[data-idx]").forEach((row) => {
      row.addEventListener("click", () => {
        if (isNpVideoAudioActive()) {
          npVideoIframePlaying = true;
          npVideoIframePos = 0;
        }
        const nextIdx = Number(row.dataset.idx);
        if (!Number.isFinite(nextIdx)) return;
        if (state && Array.isArray(state.tracks) && state.tracks[nextIdx] && nextIdx !== state.current_idx) {
          const prevQueueScroll = main.querySelector(".np-queue-list")?.scrollTop || 0;
          state.current_idx = nextIdx;
          state.position_sec = 0;
          if (!isNpVideoAudioActive()) {
            state.is_playing = true;
          }
          renderTransport();
          if (npMediaTab !== "video" || state.tracks[nextIdx].video_id) {
            renderNowPlaying();
            const restoredQueue = main.querySelector(".np-queue-list");
            if (restoredQueue && prevQueueScroll > 0) restoredQueue.scrollTop = prevQueueScroll;
          } else {
            main.querySelectorAll(".np-track-row[data-idx]").forEach((r) => {
              const rIdx = Number(r.dataset.idx);
              const isAct = rIdx === nextIdx;
              r.classList.toggle("is-playing", isAct);
              const numEl = r.querySelector(".disco-track-num");
              if (numEl) numEl.innerHTML = isAct ? "&#9654;" : String(rIdx + 1);
            });
          }
        }
        invoke("select_track", { idx: nextIdx });
      });
    });
  }

  function openArtistInfo(name, returnCtx = null, trackTitle = "") {
    const { artist: resolved } = resolveTrackArtist(name || "", trackTitle || "");
    const clean = resolved || cleanArtist(name || "");
    if (!clean) return;
    if (returnCtx) {
      artistInfoReturn = {
        tab: returnCtx.tab && returnCtx.tab !== "artist-info" ? returnCtx.tab : "stats",
        reopenStage: !!returnCtx.reopenStage
      };
    } else if (activeTab !== "artist-info") {
      artistInfoReturn = { tab: activeTab, reopenStage: false };
    }
    artistInfoName = clean;
    if (stageOpen) {
      closeLyricsStage();
    }
    activeTab = "artist-info";
    renderAll();
    ensureArtistInfoLoaded(name || clean, trackTitle || "", clean);
  }

  function closeArtistInfo() {
    const ret = artistInfoReturn || { tab: "stats", reopenStage: false };
    activeTab = ret.tab && ret.tab !== "artist-info" ? ret.tab : "stats";
    renderAll();
    if (ret.reopenStage) {
      openLyricsStage();
    }
  }

  async function ensureArtistInfoLoaded(rawName, trackTitle = "", displayKeyName = "") {
    const targetName = displayKeyName || cleanArtist(rawName || "");
    const key = targetName.toLowerCase();
    if (artistInfoCache[key] && !artistInfoCache[key].error) return;
    artistInfoCache[key] = { loading: true, data: null, error: null };
    if (activeTab === "artist-info" && artistInfoName.toLowerCase() === key) {
      renderArtistInfo();
    }
    try {
      const data = await invoke("get_artist_info", {
        artistName: rawName || targetName,
        trackTitle: trackTitle || null
      });
      const resolvedKey = (data?.name || targetName).toLowerCase();
      const entry = { loading: false, data: data || null, error: null };
      artistInfoCache[key] = entry;
      if (resolvedKey && resolvedKey !== key) {
        artistInfoCache[resolvedKey] = entry;
        if (activeTab === "artist-info" && artistInfoName.toLowerCase() === key) {
          artistInfoName = data.name;
        }
      }
    } catch (err) {
      artistInfoCache[key] = { loading: false, data: null, error: String(err) };
    }
    if (activeTab === "artist-info" && (artistInfoName.toLowerCase() === key || artistInfoCache[artistInfoName.toLowerCase()])) {
      renderArtistInfo();
    }
  }

  function renderArtistInfo() {
    const main = $("main-view");
    const name = artistInfoName || cleanArtist(currentTrack()?.artist || "");
    if (!name) {
      closeArtistInfo();
      return;
    }
    const key = name.toLowerCase();
    const entry = artistInfoCache[key];
    const info = entry?.data;
    const isLoading = !entry || entry.loading;

    // Gather personal listening stats for this artist from local scrobbles
    const artistScrobbles = (state.scrobbles || []).filter(
      (s) => cleanArtist(s.artist || "").toLowerCase() === key
    );
    const trackCounts = new Map();
    for (const s of artistScrobbles) {
      const tk = (s.title || "").trim();
      if (!tk) continue;
      const cur = trackCounts.get(tk.toLowerCase()) || {
        title: tk,
        thumb: s.thumbnail_url || "",
        count: 0,
        lastTs: 0
      };
      cur.count += 1;
      cur.lastTs = Math.max(cur.lastTs, s.timestamp || 0);
      if (!cur.thumb && s.thumbnail_url) cur.thumb = s.thumbnail_url;
      trackCounts.set(tk.toLowerCase(), cur);
    }
    const topArtistTracks = [...trackCounts.values()].sort((a, b) => b.count - a.count).slice(0, 6);

    const remoteTopTrackItems = Array.isArray(info?.top_track_items)
      ? info.top_track_items
          .filter((item) => item && String(item.title || "").trim())
          .map((item) => ({
            title: String(item.title || "").trim(),
            album: String(item.album || "").trim(),
            thumb: String(item.artwork_url || "").trim()
          }))
      : [];
    const firstRemoteTrackArt = remoteTopTrackItems.find((item) => item.thumb)?.thumb || "";

    // Fallback portrait from Wikipedia, iTunes/Deezer/CoverArtArchive, subscribed artists, tracks, or scrobbles
    const localThumb =
      info?.image_url ||
      firstRemoteTrackArt ||
      (state.subscribed_artists || []).find((a) => cleanArtist(a.name).toLowerCase() === key)?.thumbnail_url ||
      (state.tracks || []).find((t) => cleanArtist(t.artist).toLowerCase() === key)?.thumbnail_url ||
      topArtistTracks[0]?.thumb ||
      "";

    const backLabel = artistInfoReturn.reopenStage
      ? "Back to Lyrics"
      : artistInfoReturn.tab === "stats"
        ? "Back to Stats"
        : artistInfoReturn.tab === "explore"
          ? "Back to Explore"
          : artistInfoReturn.tab === "nowplaying"
            ? "Back to Now Playing"
            : "Back";

    const bioParagraphs = (info?.full_extract || info?.summary || "")
      .split(/\n+/)
      .map((p) => p.trim())
      .filter(Boolean)
      .slice(0, 5);

    const genres = info?.genres || [];
    const peers = [...new Set([...(info?.affiliated_artists || []), ...(info?.related_artists || [])])].slice(0, 12);

    const resolvedArtistName = info?.name || name;
    const remoteTopTracks = Array.isArray(info?.top_tracks) ? info.top_tracks.filter(Boolean) : [];
    const seenTrackLower = new Set(topArtistTracks.map((t) => t.title.toLowerCase()));
    const remoteMapped = [];
    for (const item of remoteTopTrackItems) {
      const k = item.title.toLowerCase();
      if (seenTrackLower.has(k)) continue;
      seenTrackLower.add(k);
      remoteMapped.push({
        title: item.title,
        thumb: item.thumb || localThumb,
        sub: item.album || "Popular track"
      });
    }
    for (const title of remoteTopTracks) {
      const tStr = String(title || "").trim();
      const k = tStr.toLowerCase();
      if (!tStr || seenTrackLower.has(k)) continue;
      seenTrackLower.add(k);
      remoteMapped.push({
        title: tStr,
        thumb: localThumb,
        sub: "Popular track"
      });
    }
    const combinedTopTracks = [
      ...topArtistTracks.map((tr) => ({
        title: tr.title,
        thumb: tr.thumb || localThumb,
        sub: `${tr.count} ${tr.count === 1 ? "play" : "plays"} in your library`
      })),
      ...remoteMapped
    ].slice(0, 8);

    main.innerHTML = `
      <div class="artist-info-page">
        <div class="artist-info-nav">
          <button type="button" class="artist-back-btn" id="btn-artist-back">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"></polyline></svg>
            <span>${esc(backLabel)}</span>
          </button>
          <div style="display:flex;align-items:center;gap:10px;">
            <button type="button" class="more-btn" data-open-artist-orbit="${esc(resolvedArtistName)}">Artist Orbit</button>
            <span class="artist-source-note">${isLoading ? "Looking up Wikipedia & MusicBrainz..." : `Source: ${esc(info?.source_label || "FREQ Library")}`}</span>
          </div>
        </div>

        <div class="panel-box artist-info-hero">
          <div class="artist-info-portrait">
            ${artHtml(localThumb, resolvedArtistName, false)}
          </div>
          <div class="artist-info-meta">
            <div class="shelf-kicker">ABOUT THE ARTIST${info?.official_verified ? ` · <span class="artist-verified-meta">VERIFIED ARTIST</span>` : ""}</div>
            <h1 class="artist-info-name">${esc(resolvedArtistName)}</h1>
            ${info?.disambiguation ? `<div class="artist-info-tagline">${esc(info.disambiguation)}</div>` : ""}
            ${info?.uploaded_by_label ? `<div class="artist-label-notice">Uploaded via <strong>${esc(info.uploaded_by_label)}</strong> · Showing artist profile for <strong>${esc(resolvedArtistName)}</strong></div>` : ""}
            <div class="artist-facts-row">
              ${info?.artist_type ? `<span>Type: <strong>${esc(info.artist_type)}</strong></span>` : ""}
              ${info?.country ? `<span>Origin: <strong>${esc(info.country)}</strong></span>` : ""}
              ${info?.active_years ? `<span>Active: <strong>${esc(info.active_years)}</strong></span>` : ""}
              <span>Your Plays: <strong>${artistScrobbles.length}</strong></span>
            </div>
            ${genres.length ? `<div class="artist-genre-line">${esc(genres.slice(0, 5).join(" · "))}</div>` : ""}
            <div class="artist-info-actions">
              <button type="button" class="btn-primary" id="btn-ai-play">Play Top Tracks</button>
              <button type="button" class="btn-secondary" id="btn-ai-discography">Discography</button>
              <button type="button" class="btn-secondary" id="btn-ai-radio">Start Vibe Radio</button>
              ${safeHttpUrl(info?.wikipedia_url) ? `<a class="btn-secondary" href="${esc(safeHttpUrl(info.wikipedia_url))}" target="_blank" rel="noopener noreferrer">Wikipedia ↗</a>` : ""}
            </div>
          </div>
        </div>

        <div class="artist-info-grid">
          <div class="panel-box">
            <div class="shelf-kicker">BIOGRAPHY</div>
            <h3 style="margin-top:2px">Background &amp; Overview</h3>
            ${isLoading
              ? `<p style="color:var(--text-muted);margin-top:12px;font-size:13.5px">Fetching artist biography from Wikipedia &amp; MusicBrainz...</p>`
              : bioParagraphs.length
                ? `<div class="artist-bio-paragraphs">${bioParagraphs.map((p) => `<p>${esc(p)}</p>`).join("")}</div>`
                : `<p style="color:var(--text-muted);margin-top:12px;font-size:13.5px">No Wikipedia biography was found for "${esc(resolvedArtistName)}" yet. You can still browse their tracks, open their full discography, or launch a Vibe Radio station above.</p>`}
            ${peers.length ? `
              <div style="margin-top:22px;padding-top:16px;border-top:1px solid var(--border)">
                <div class="shelf-kicker">SCENE &amp; AFFILIATED PEERS</div>
                <h3 style="margin-top:2px">Related Artists</h3>
                <div class="artist-peers-list">
                  ${peers.map((p) => `<button type="button" class="artist-peer-btn" data-peer-artist="${esc(p)}">${esc(p)}</button>`).join("")}
                </div>
              </div>
            ` : ""}
          </div>

          <div class="panel-box">
            <div class="artist-tracks-head">
              <div>
                <div class="shelf-kicker">TOP TRACKS</div>
                <h3 style="margin-top:2px">Essential Listening</h3>
              </div>
              <button type="button" class="more-btn" id="btn-ai-discography-inline">Full Discography →</button>
            </div>
            ${artistScrobbles.length > 0 ? `
              <div class="artist-stat-metrics">
                <div class="artist-stat-box">
                  <div class="artist-stat-val">${artistScrobbles.length}</div>
                  <div class="artist-stat-lbl">Your Plays</div>
                </div>
                <div class="artist-stat-box">
                  <div class="artist-stat-val">${trackCounts.size}</div>
                  <div class="artist-stat-lbl">Songs Played</div>
                </div>
              </div>
            ` : ""}
            ${combinedTopTracks.length ? `
              <div class="track-list">
                ${combinedTopTracks.map((tr) => `
                  <div class="track-row" data-ai-track-q="${esc(`${resolvedArtistName} ${tr.title} official audio`)}" data-ai-track-lbl="${esc(`${resolvedArtistName} — ${tr.title}`)}">
                    <div class="track-thumb">${artHtml(tr.thumb || localThumb, tr.title, false)}</div>
                    <div class="track-info">
                      <div class="track-title">${esc(tr.title)}</div>
                      <div class="track-sub">${esc(tr.sub)}</div>
                    </div>
                  </div>
                `).join("")}
              </div>
            ` : (isLoading
              ? `<p style="color:var(--text-muted);font-size:13px;margin-top:10px">Loading top tracks for ${esc(resolvedArtistName)}...</p>`
              : `<p style="color:var(--text-muted);font-size:13px;margin-top:10px">Click <strong>Full Discography</strong> above to explore albums and tracklists for ${esc(resolvedArtistName)}.</p>`)}
          </div>
        </div>
      </div>
    `;

    $("btn-artist-back")?.addEventListener("click", () => closeArtistInfo());
    $("btn-ai-play")?.addEventListener("click", () => {
      invoke("search_and_play", { query: `${resolvedArtistName} official audio`, label: `Artist Mix: ${resolvedArtistName}` });
      activeTab = "nowplaying";
      renderAll();
    });
    const openDisco = () => navigateToArtistDiscography(resolvedArtistName);
    $("btn-ai-discography")?.addEventListener("click", openDisco);
    $("btn-ai-discography-inline")?.addEventListener("click", openDisco);
    $("btn-ai-radio")?.addEventListener("click", () => {
      invoke("search_and_play", { query: `${resolvedArtistName} similar artists official audio`, label: `Vibe Radio: ${resolvedArtistName}` });
    });
    main.querySelectorAll("[data-peer-artist]").forEach((btn) => {
      btn.addEventListener("click", () => openArtistInfo(btn.dataset.peerArtist));
    });
    main.querySelectorAll("[data-ai-track-q]").forEach((row) => {
      row.addEventListener("click", () => {
        invoke("search_and_play", { query: row.dataset.aiTrackQ, label: row.dataset.aiTrackLbl });
      });
    });
  }

  function formatListeningHoursShort(sec) {
    const totalSec = Math.max(0, Math.round(sec || 0));
    if (totalSec < 60) return `${totalSec}s`;
    const mins = totalSec / 60;
    if (mins < 60) return `${Math.round(mins)}m`;
    const hrs = mins / 60;
    return hrs >= 100 ? `${Math.round(hrs)}h` : `${hrs.toFixed(1)}h`;
  }

  function formatListeningHoursHero(sec) {
    const totalSec = Math.max(0, Math.round(sec || 0));
    if (totalSec === 0) return { num: "0.0", unit: "hrs" };
    const mins = totalSec / 60;
    if (mins < 60) return { num: String(Math.round(mins)), unit: "min" };
    const hrs = mins / 60;
    return { num: hrs >= 100 ? String(Math.round(hrs)) : hrs.toFixed(1), unit: "hrs" };
  }

  function renderStats() {
    const main = $("main-view");
    const spotifyMode = isSpotifyMode();
    const now = Math.floor(Date.now() / 1000);
    const windows = { day: 86400, week: 7 * 86400, month: 30 * 86400, all: 0 };
    const windowLabels = { day: "Last 24 Hours", week: "Last 7 Days", month: "Last 30 Days", all: "All Time" };
    const cutoff = windows[statsInterval] ? now - windows[statsInterval] : 0;
    const filtered = (state.scrobbles || []).filter((s) => {
      if (s.timestamp < cutoff) return false;
      return spotifyMode ? s.platform === "Spotify" : s.platform !== "Spotify";
    });

    const songMap = new Map();
    const artistMap = new Map();
    const genreMap = new Map();
    const genreSecMap = new Map();
    const hourlySec = new Array(24).fill(0);
    const hourlyPlays = new Array(24).fill(0);
    const daySet = new Set();

    const todBuckets = [
      { id: "morning", label: "Morning", hint: "5:00 AM – 12:00 PM", sec: 0, plays: 0, color: "#38bdf8" },
      { id: "afternoon", label: "Afternoon", hint: "12:00 PM – 5:00 PM", sec: 0, plays: 0, color: "#f59e0b" },
      { id: "evening", label: "Evening", hint: "5:00 PM – 10:00 PM", sec: 0, plays: 0, color: "#ff3b5c" },
      { id: "latenight", label: "Late Night", hint: "10:00 PM – 5:00 AM", sec: 0, plays: 0, color: "#a855f7" },
    ];

    let totalListenedSec = 0;

    for (const s of filtered) {
      const dur = (Number(s.duration_sec) >= 20 && Number(s.duration_sec) <= 7200) ? Number(s.duration_sec) : 210;
      totalListenedSec += dur;

      const dt = new Date((s.timestamp || now) * 1000);
      const hr = dt.getHours();
      hourlySec[hr] += dur;
      hourlyPlays[hr] += 1;
      daySet.add(`${dt.getFullYear()}-${dt.getMonth()}-${dt.getDate()}`);

      if (hr >= 5 && hr < 12) {
        todBuckets[0].sec += dur; todBuckets[0].plays += 1;
      } else if (hr >= 12 && hr < 17) {
        todBuckets[1].sec += dur; todBuckets[1].plays += 1;
      } else if (hr >= 17 && hr < 22) {
        todBuckets[2].sec += dur; todBuckets[2].plays += 1;
      } else {
        todBuckets[3].sec += dur; todBuckets[3].plays += 1;
      }

      const sk = `${s.title}|||${s.artist}`;
      const se = songMap.get(sk) || { title: s.title, artist: s.artist, thumb: s.thumbnail_url, count: 0 };
      se.count++;
      songMap.set(sk, se);
      if (s.artist) artistMap.set(s.artist, (artistMap.get(s.artist) || 0) + 1);

      const cleanGenres = (s.genres || [])
        .map((g) => String(g || "").trim())
        .filter((g) => g && !isGarbageGenre(g));
      for (const clean of cleanGenres) {
        const k = clean.toLowerCase();
        const prev = genreMap.get(k) || { label: clean, count: 0 };
        prev.count++;
        genreMap.set(k, prev);
      }
      const primaryGenre = cleanGenres[0] || "Unclassified";
      const pk = primaryGenre.toLowerCase();
      const prevGSec = genreSecMap.get(pk) || { label: primaryGenre, sec: 0, plays: 0 };
      prevGSec.sec += dur;
      prevGSec.plays += 1;
      genreSecMap.set(pk, prevGSec);
    }

    const topSongs = [...songMap.values()].sort((a, b) => b.count - a.count).slice(0, 10);
    const topArtists = [...artistMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
    const topGenres = [...genreMap.values()].sort((a, b) => b.count - a.count).slice(0, 10);

    // Build Listening Hours donut segments based on statsHoursMode ("timeOfDay" | "genre")
    const GENRE_PALETTE = ["#ff3b5c", "#38bdf8", "#a855f7", "#10b981", "#f59e0b", "#64748b"];
    let rawSegments = [];
    if (statsHoursMode === "genre") {
      const sortedG = [...genreSecMap.values()].sort((a, b) => b.sec - a.sec);
      const top5 = sortedG.slice(0, 5);
      const rest = sortedG.slice(5);
      rawSegments = top5.map((g, i) => ({
        id: `genre-${i}`,
        label: g.label,
        hint: `${g.plays} ${g.plays === 1 ? "play" : "plays"}`,
        sec: g.sec,
        plays: g.plays,
        color: GENRE_PALETTE[i % GENRE_PALETTE.length],
        genreClick: g.label !== "Unclassified" ? g.label : ""
      }));
      if (rest.length > 0) {
        const otherSec = rest.reduce((acc, r) => acc + r.sec, 0);
        const otherPlays = rest.reduce((acc, r) => acc + r.plays, 0);
        rawSegments.push({
          id: "genre-other",
          label: `Other (${rest.length})`,
          hint: `${otherPlays} ${otherPlays === 1 ? "play" : "plays"}`,
          sec: otherSec,
          plays: otherPlays,
          color: GENRE_PALETTE[5],
          genreClick: ""
        });
      }
    } else {
      rawSegments = todBuckets.filter((b) => b.sec > 0);
    }

    const activeSegments = rawSegments.map((seg) => ({
      ...seg,
      pct: totalListenedSec > 0 ? Math.round((seg.sec / totalListenedSec) * 100) : 0
    }));

    // SVG Ring math (radius 86 -> circumference 540.354)
    const RING_R = 86;
    const RING_C = 2 * Math.PI * RING_R;
    const GAP_PX = activeSegments.length > 1 ? 3.5 : 0;
    let runningOffset = 0;
    const svgArcs = activeSegments.map((seg) => {
      const frac = totalListenedSec > 0 ? seg.sec / totalListenedSec : 0;
      const rawLen = frac * RING_C;
      const dashLen = Math.max(2, rawLen - GAP_PX);
      const offset = -runningOffset;
      runningOffset += rawLen;
      return { ...seg, dashLen, offset };
    });

    const heroTotal = formatListeningHoursHero(totalListenedSec);
    const avgTrackSec = filtered.length > 0 ? Math.round(totalListenedSec / filtered.length) : 0;
    const peakTod = [...todBuckets].sort((a, b) => b.sec - a.sec)[0];
    const activeDays = Math.max(1, daySet.size);
    const avgPerDaySec = totalListenedSec / activeDays;
    const maxHourSec = Math.max(1, ...hourlySec);
    const formatHourLabel = (h) => {
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${h12}:00 ${h < 12 ? "AM" : "PM"}`;
    };

    const achMetrics = computeAchievementMetrics();
    const unlockedMap = getMergedUnlockedAchievements();
    const unlockedCount = ACHIEVEMENTS_CATALOG.filter((a) => !!unlockedMap[a.id]).length;

    main.innerHTML = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker" ${spotifyMode ? 'style="color:#4ade80"' : ""}>${spotifyMode ? "SPOTIFY LISTENING ANALYTICS" : "LISTENING ANALYTICS"}</div>
          <h1 class="shelf-title">${spotifyMode ? "Spotify Stats" : "Stats"}</h1>
        </div>
        <div class="chip-row">
          ${[["day","24h"],["week","7 Days"],["month","30 Days"],["all","All Time"]].map(([k, lbl]) =>
            `<button class="mood-chip ${statsInterval === k ? "active" : ""}" data-int="${k}">${lbl}</button>`
          ).join("")}
        </div>
      </div>
      <p style="color:var(--text-muted);margin-bottom:18px;font-variant-numeric:tabular-nums">${filtered.length} plays • ${formatListeningHoursShort(totalListenedSec)} listened • ${songMap.size} unique songs • ${artistMap.size} artists</p>

      <section class="lh-panel" aria-label="Listening Hours Breakdown">
        <div class="lh-header">
          <div>
            <div class="shelf-kicker">LISTENING HOURS</div>
            <div class="lh-title-row">
              <h2 class="lh-title">Time Breakdown</h2>
              <span class="lh-scope-note">${esc(windowLabels[statsInterval] || "All Time")}</span>
            </div>
          </div>
          <div class="lh-mode-switch" role="tablist" aria-label="Breakdown Dimension">
            <button type="button" class="lh-mode-btn ${statsHoursMode === "timeOfDay" ? "active" : ""}" data-lh-mode="timeOfDay" role="tab" aria-selected="${statsHoursMode === "timeOfDay"}">Time of Day</button>
            <button type="button" class="lh-mode-btn ${statsHoursMode === "genre" ? "active" : ""}" data-lh-mode="genre" role="tab" aria-selected="${statsHoursMode === "genre"}">By Genre</button>
          </div>
        </div>

        ${filtered.length > 0 ? `
          <div class="lh-body">
            <div class="lh-donut-stage" id="lh-donut-stage">
              <svg class="lh-donut-svg" viewBox="0 0 224 224" role="img" aria-label="Listening hours ring chart">
                <circle class="lh-donut-track" cx="112" cy="112" r="${RING_R}" />
                ${svgArcs.map((arc) => `
                  <circle
                    class="lh-donut-arc"
                    cx="112" cy="112" r="${RING_R}"
                    stroke="${arc.color}"
                    stroke-dasharray="${arc.dashLen.toFixed(2)} ${(RING_C - arc.dashLen).toFixed(2)}"
                    stroke-dashoffset="${arc.offset.toFixed(2)}"
                    data-lh-seg="${esc(arc.id)}"
                    data-lh-label="${esc(arc.label)}"
                    data-lh-val="${esc(formatListeningHoursShort(arc.sec))}"
                    data-lh-sub="${esc(`${arc.pct}% · ${arc.plays} ${arc.plays === 1 ? "play" : "plays"}`)}"
                    data-lh-genre="${esc(arc.genreClick || "")}"
                  />
                `).join("")}
              </svg>
              <div class="lh-donut-center" id="lh-donut-center"
                data-default-kicker="Total Listened"
                data-default-val="${esc(`${heroTotal.num} ${heroTotal.unit}`)}"
                data-default-sub="${esc(`${filtered.length} plays · ${fmtTime(avgTrackSec)} avg`)}">
                <div class="lh-center-kicker" id="lh-center-kicker">Total Listened</div>
                <div class="lh-center-value" id="lh-center-value">${esc(heroTotal.num)} <span style="font-size:15px;font-weight:600;color:var(--text-muted)">${esc(heroTotal.unit)}</span></div>
                <div class="lh-center-sub" id="lh-center-sub">${filtered.length} plays · ${fmtTime(avgTrackSec)} avg</div>
              </div>
            </div>

            <div class="lh-right-col">
              <div class="lh-kpi-strip">
                <div class="lh-kpi-cell">
                  <div class="lh-kpi-label">Peak Window</div>
                  <div class="lh-kpi-val">${esc(peakTod && peakTod.sec > 0 ? peakTod.label : "—")}</div>
                </div>
                <div class="lh-kpi-cell">
                  <div class="lh-kpi-label">Active Day Avg</div>
                  <div class="lh-kpi-val">${esc(formatListeningHoursShort(avgPerDaySec))} / day</div>
                </div>
                <div class="lh-kpi-cell">
                  <div class="lh-kpi-label">Top Genre</div>
                  <div class="lh-kpi-val">${esc(topGenres[0]?.label || "Scanning...")}</div>
                </div>
              </div>

              <div class="lh-breakdown-list">
                ${activeSegments.map((seg) => `
                  <div class="lh-row" style="--seg-color:${seg.color}"
                    data-lh-row="${esc(seg.id)}"
                    data-lh-label="${esc(seg.label)}"
                    data-lh-val="${esc(formatListeningHoursShort(seg.sec))}"
                    data-lh-sub="${esc(`${seg.pct}% · ${seg.plays} ${seg.plays === 1 ? "play" : "plays"}`)}"
                    data-lh-genre="${esc(seg.genreClick || "")}"
                    title="${seg.genreClick ? `Click to browse ${esc(seg.genreClick)}` : `${esc(seg.label)} — ${esc(formatListeningHoursShort(seg.sec))}`}">
                    <div class="lh-row-swatch"></div>
                    <div class="lh-row-label-wrap">
                      <span class="lh-row-label">${esc(seg.label)}</span>
                      <span class="lh-row-hint">${esc(seg.hint)}</span>
                    </div>
                    <div class="lh-row-bar-track">
                      <div class="lh-row-bar-fill" style="width:${Math.max(4, seg.pct)}%"></div>
                    </div>
                    <div class="lh-row-hrs">${esc(formatListeningHoursShort(seg.sec))}</div>
                    <div class="lh-row-pct">${seg.pct}%</div>
                  </div>
                `).join("")}
              </div>
            </div>
          </div>

          <div class="lh-hourly-block">
            <div class="lh-hourly-head">
              <span>24-Hour Listening Activity</span>
              <span>${daySet.size} active ${daySet.size === 1 ? "day" : "days"}</span>
            </div>
            <div class="lh-hourly-bars">
              ${hourlySec.map((sec, hr) => {
                const hPct = sec > 0 ? Math.max(10, Math.round((sec / maxHourSec) * 100)) : 5;
                const tip = sec > 0
                  ? `${formatHourLabel(hr)} · ${formatListeningHoursShort(sec)} (${hourlyPlays[hr]} ${hourlyPlays[hr] === 1 ? "play" : "plays"})`
                  : `${formatHourLabel(hr)} · No plays`;
                return `<div class="lh-hour-col" title="${esc(tip)}"><div class="lh-hour-bar ${sec > 0 ? "has-data" : ""}" style="height:${hPct}%"></div></div>`;
              }).join("")}
            </div>
            <div class="lh-hourly-axis">
              <span>12 AM</span><span>6 AM</span><span>12 PM</span><span>6 PM</span><span>11 PM</span>
            </div>
          </div>
        ` : `
          <div class="lh-empty">
            <div class="lh-empty-ring" aria-hidden="true"></div>
            <div>
              <div style="font-size:14px;font-weight:700;color:var(--text);margin-bottom:4px">No listening hours recorded in this window</div>
              <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:10px">Play any song for 30+ seconds to build your time-of-day and genre duration breakdown.</div>
              <button type="button" id="lh-empty-home-btn" class="btn-secondary" style="height:30px;font-size:12px">Explore Home</button>
            </div>
          </div>
        `}
      </section>

      <div class="stats-grid">
        <div class="panel-box">
          <h3 style="margin-bottom:10px">Top Songs</h3>
          <div class="track-list">
            ${topSongs.map((s) => `
              <div class="track-row" data-q="${esc(`${s.artist} ${s.title} official audio`)}" data-label="${esc(`${s.artist} — ${s.title}`)}">
                <div class="track-thumb">${artHtml(s.thumb, s.title, false)}</div>
                <div class="track-info">
                  <div class="track-title">${esc(s.title)}</div>
                  <div class="track-sub">${esc(s.artist)} • ${s.count} plays</div>
                </div>
              </div>
            `).join("") || `<p style="color:var(--text-muted)">Listen for 30+ seconds to record plays.</p>`}
          </div>
        </div>
        <div class="panel-box">
          <h3 style="margin-bottom:10px">Top Artists</h3>
          <div class="track-list">
            ${topArtists.map(([a, c]) => `
              <div class="track-row stats-artist-row" data-stats-artist="${esc(cleanArtist(a))}" title="View artist info for ${esc(cleanArtist(a))}">
                <div class="track-info">
                  <div class="track-title">${esc(cleanArtist(a))}</div>
                  <div class="track-sub">${c} ${c === 1 ? "play" : "plays"}</div>
                </div>
                <span class="stats-artist-cta">Artist Info →</span>
              </div>
            `).join("") || `<p style="color:var(--text-muted)">No artist data yet.</p>`}
          </div>
        </div>
        <div class="panel-box">
          <div class="stats-card-head">
            <h3>Top Genres</h3>
            ${spotifyMode ? "" : `<button type="button" id="btn-rescan-genres" class="stats-rescan-btn" title="Look up accurate subgenres for your listening history via MusicBrainz &amp; iTunes">Re-scan Genres</button>`}
          </div>
          <div class="track-list">
            ${topGenres.map(({ label: g, count: c }) => `
              <div class="track-row stats-artist-row" data-stats-genre="${esc(g)}" title="Explore ${esc(g)}">
                <div class="track-info">
                  <div class="track-title">${esc(g)}</div>
                  <div class="track-sub">${c} ${c === 1 ? "play" : "plays"}</div>
                </div>
                <span class="stats-artist-cta">Browse →</span>
              </div>
            `).join("") || `<p style="color:var(--text-muted)">No parsed genre data yet. Click Re-scan Genres to analyze your plays.</p>`}
          </div>
        </div>
      </div>

      <section class="panel-box achievements-section" id="stats-achievements-shelf">
        ${window.FreqAchievements?.renderHubHtml ? window.FreqAchievements.renderHubHtml(unlockedMap, achMetrics) : ""}
      </section>
    `;
    main.querySelectorAll("[data-int]").forEach((btn) => {
      btn.addEventListener("click", () => { statsInterval = btn.dataset.int; renderStats(); });
    });
    main.querySelectorAll("[data-lh-mode]").forEach((btn) => {
      btn.addEventListener("click", () => { statsHoursMode = btn.dataset.lhMode; renderStats(); });
    });
    $("lh-empty-home-btn")?.addEventListener("click", () => setTab("home"));
    window.FreqAchievements?.bindHubEvents?.($("stats-achievements-shelf"), getMergedUnlockedAchievements, computeAchievementMetrics, () => state);

    // Interactive Donut + Breakdown hover synchronization
    const donutStage = $("lh-donut-stage");
    const centerEl = $("lh-donut-center");
    const centerKicker = $("lh-center-kicker");
    const centerVal = $("lh-center-value");
    const centerSub = $("lh-center-sub");
    const resetDonutFocus = () => {
      if (!donutStage || !centerEl) return;
      donutStage.classList.remove("has-active");
      main.querySelectorAll(".lh-donut-arc.is-active, .lh-row.is-active").forEach((n) => n.classList.remove("is-active"));
      if (centerKicker) centerKicker.textContent = centerEl.dataset.defaultKicker || "Total Listened";
      if (centerVal) {
        centerVal.innerHTML = `${esc(heroTotal.num)} <span style="font-size:15px;font-weight:600;color:var(--text-muted)">${esc(heroTotal.unit)}</span>`;
      }
      if (centerSub) centerSub.textContent = centerEl.dataset.defaultSub || "";
    };
    const focusDonutSegment = (segId, label, val, sub) => {
      if (!donutStage) return;
      donutStage.classList.add("has-active");
      main.querySelectorAll(".lh-donut-arc").forEach((n) => n.classList.toggle("is-active", n.dataset.lhSeg === segId));
      main.querySelectorAll(".lh-row").forEach((n) => n.classList.toggle("is-active", n.dataset.lhRow === segId));
      if (centerKicker) centerKicker.textContent = label || "Segment";
      if (centerVal) centerVal.textContent = val || "0m";
      if (centerSub) centerSub.textContent = sub || "";
    };
    main.querySelectorAll("[data-lh-seg]").forEach((arc) => {
      arc.addEventListener("mouseenter", () => focusDonutSegment(arc.dataset.lhSeg, arc.dataset.lhLabel, arc.dataset.lhVal, arc.dataset.lhSub));
      arc.addEventListener("mouseleave", resetDonutFocus);
      arc.addEventListener("click", () => {
        if (!arc.dataset.lhGenre) return;
        if (spotifyMode) openSpotifyGenreView(arc.dataset.lhGenre, "stats");
        else openGenreView(arc.dataset.lhGenre, `${arc.dataset.lhGenre} music mix official audio`, "stats", "LISTENING HOURS", "genre");
      });
    });
    main.querySelectorAll("[data-lh-row]").forEach((row) => {
      row.addEventListener("mouseenter", () => focusDonutSegment(row.dataset.lhRow, row.dataset.lhLabel, row.dataset.lhVal, row.dataset.lhSub));
      row.addEventListener("mouseleave", resetDonutFocus);
      row.addEventListener("click", () => {
        if (!row.dataset.lhGenre) return;
        if (spotifyMode) openSpotifyGenreView(row.dataset.lhGenre, "stats");
        else openGenreView(row.dataset.lhGenre, `${row.dataset.lhGenre} music mix official audio`, "stats", "LISTENING HOURS", "genre");
      });
    });

    main.querySelectorAll("[data-q]").forEach((el) => {
      el.addEventListener("click", () => {
        if (spotifyMode) {
          const label = el.dataset.label || "";
          const parts = label.split(" — ");
          const artistQ = (parts[0] || "").toLowerCase();
          const titleQ = (parts[1] || "").toLowerCase();
          const all = spAllLibraryTracks();
          const match = all.find((t) => t.title.toLowerCase() === titleQ && (!artistQ || t.artist.toLowerCase() === artistQ));
          if (match) spPlayQueue([match], 0, match.title, null, false);
          else showToast("Import the Spotify playlist containing this song to play it here.", false);
          return;
        }
        invoke("search_and_play", { query: el.dataset.q, label: el.dataset.label });
      });
    });
    main.querySelectorAll("[data-stats-artist]").forEach((el) => {
      el.addEventListener("click", () => openArtistInfo(el.dataset.statsArtist, { tab: "stats", reopenStage: false }));
    });
    main.querySelectorAll("[data-stats-genre]").forEach((el) => {
      el.addEventListener("click", () => {
        const g = el.dataset.statsGenre;
        if (!g) return;
        if (spotifyMode) openSpotifyGenreView(g, "stats");
        else openGenreView(g, `${g} music mix official audio`, "stats", "TOP GENRES", "genre");
      });
    });
    $("btn-rescan-genres")?.addEventListener("click", async () => {
      const btn = $("btn-rescan-genres");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Scanning...";
      }
      try {
        await invoke?.("rescan_scrobble_genres");
        showToast("Re-scanning your listening history for accurate genres...", false);
      } catch (err) {
        showToast(String(err), true);
      } finally {
        setTimeout(() => {
          if (btn) {
            btn.disabled = false;
            btn.textContent = "Re-scan Genres";
          }
        }, 2500);
      }
    });
  }

  function renderSettings() {
    ensureFontCatalogLoaded();
    const main = $("main-view");
    const activeTheme = state.theme_mode || "Ambient";
    const activeThemeObj = THEMES_CATALOG.find((t) => t.id === activeTheme) || THEMES_CATALOG[1];
    const activeFont = (state.ui_font || "").trim();
    const curT = currentTrack();
    const sampleTitle = curT?.title || "Midnight Telemetry";
    const sampleArtist = curT?.artist || "Sable Coast";
    const curExp = getExperienceLevel();
    const curExpMeta = getExperienceMeta(curExp);
    const tipsDisabled = areExperienceTipsDisabled();
    const hasDismissedTips = getDismissedTipIds().size > 0;
    const isBeginner = curExp === "Beginner";

    const SETTINGS_TABS = [
      { id: "appearance", label: "Appearance" },
      { id: "typography", label: "Typography & Lyrics" },
      { id: "accounts", label: "Accounts & Imports" },
      { id: "discovery", label: "Discovery & Experience" },
      { id: "system", label: "System & Updates" },
    ];
    if (!SETTINGS_TABS.some((t) => t.id === settingsTab)) {
      settingsTab = "appearance";
    }

    const renderFontButtons = (query) => {
      const q = (query || "").trim().toLowerCase();
      const filtered = q
        ? DESKTOP_FONTS.filter((f) => f.name.toLowerCase().includes(q) || f.category.toLowerCase().includes(q))
        : DESKTOP_FONTS;
      if (!filtered.length) {
        return `<div style="grid-column:1/-1;padding:16px;text-align:center;font-size:12.5px;color:var(--text-muted)">No matching fonts in the 25-font collection.</div>`;
      }
      return filtered.map((f) => {
        const isSelected = activeFont.toLowerCase() === f.name.toLowerCase();
        return `
          <button
            class="font-option-btn ${isSelected ? "active" : ""}"
            data-font-choice="${esc(f.name)}"
            style="font-family:${esc(fontCssStack(f.name))}"
            title="Preview and apply ${esc(f.name)} across FREQ"
          >
            <span class="font-option-name">${esc(f.name)}</span>
            <span class="font-option-cat">${esc(f.category)}</span>
          </button>
        `;
      }).join("");
    };

    const WEATHER_REGIONS = [
      ["", "Off (No weather lookup)"],
      ["us_northeast", "US Northeast"],
      ["us_southeast", "US Southeast"],
      ["us_midwest", "US Midwest"],
      ["us_south", "US South Central"],
      ["us_mountain", "US Mountain West"],
      ["us_southwest", "US Southwest"],
      ["us_pacific_nw", "US Pacific Northwest"],
      ["us_west_coast", "US West Coast"],
      ["us_alaska", "Alaska"],
      ["us_hawaii", "Hawaii & Pacific"],
      ["ca_east", "Canada — East"],
      ["ca_west", "Canada — West"],
      ["caribbean", "Caribbean"],
      ["uk_ireland", "UK & Ireland"],
      ["eu_west", "Western Europe"],
      ["eu_central", "Central Europe"],
      ["eu_north", "Northern Europe"],
      ["eu_south", "Southern Europe"],
      ["asia_east", "East Asia"],
      ["asia_se", "Southeast Asia"],
      ["au_nz", "Australia & New Zealand"],
      ["south_america", "South America"],
    ];

    const buildSettingsSections = () => {
      const ref = state.artist_reference || {};
      const localFallback = collectArtistReferencePayload(gatherActiveLibrarySources());
      const artistCount = Number(ref.artist_count || localFallback.artists.length || 0);
      const collabCount = Number(ref.collab_pair_count || localFallback.collabPairs.length || 0);
      const mappedCount = Number(ref.mapped_artist_count || 0);
      const isSyncingRef = Boolean(ref.syncing);
      const refPath = String(ref.file_path || "artists.txt");
      const lastSyncTxt = ref.last_synced_at
        ? `Last resynced ${new Date(ref.last_synced_at * 1000).toLocaleString()}`
        : "Auto-syncs in the background from your playlists";

      const sections = [
        {
          id: "themes",
          tab: "appearance",
          tabLabel: "Appearance",
          keywords: "themes appearance skin dark light ambient winter snow island life retro kazaa limewire napster spotify apple music live animated color",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Themes</h3>
                <span class="settings-section-meta">${esc(activeThemeObj.label)}</span>
              </div>

              <div class="settings-sublabel">
                <span>Standard Themes (A–Z)</span>
                <span class="settings-subnote">${STANDARD_THEMES.length} lightweight static themes</span>
              </div>
              <div class="theme-swatch-grid">
                ${STANDARD_THEMES.map((m) => `
                  <button class="theme-swatch-card ${activeTheme === m.id ? "active" : ""}" data-set-theme="${m.id}">
                    <div class="theme-swatch-bar" aria-hidden="true">
                      <span class="theme-swatch-chip" style="background:${m.swatches[0]}"></span>
                      <span class="theme-swatch-chip" style="background:${m.swatches[1]}"></span>
                      <span class="theme-swatch-chip accent" style="background:${m.swatches[2]}"></span>
                    </div>
                    <span class="theme-swatch-name">${m.label}</span>
                    <span class="theme-swatch-mood">${m.mood}</span>
                  </button>
                `).join("")}
              </div>

              <div class="settings-divider"></div>

              <div id="settings-live-themes-section">
                <div class="settings-sublabel">
                  <span>Live Themes</span>
                  <span class="settings-subnote">Animated scenery · Loaded only when selected</span>
                </div>
                <div class="live-theme-grid">
                  ${LIVE_THEMES.map((m) => `
                    <button class="theme-swatch-card live-theme-card ${activeTheme === m.id ? "active" : ""}" data-set-theme="${m.id}">
                      <div class="theme-swatch-bar" aria-hidden="true">
                        <span class="theme-swatch-chip" style="background:${m.swatches[0]}"></span>
                        <span class="theme-swatch-chip" style="background:${m.swatches[1]}"></span>
                        <span class="theme-swatch-chip accent" style="background:${m.swatches[2]}"></span>
                      </div>
                      <span class="theme-swatch-name">${m.label}</span>
                      <span class="theme-swatch-mood">${m.mood}</span>
                    </button>
                  `).join("")}
                </div>
                ${isLiveThemeId(activeTheme) ? `
                  <div style="margin-top:12px">
                    <button type="button" class="btn-secondary" id="btn-live-return-standard" style="height:32px;font-size:12px">Switch Back to FREQ Dark</button>
                  </div>
                ` : ""}
              </div>

              <div class="settings-divider"></div>

              <div id="settings-scrub-color-section">
                <div class="settings-sublabel">
                  <span>Scrub Bar Color</span>
                  <span class="settings-subnote">${(state.custom_scrub_color || "").trim() ? `Custom (${esc(state.custom_scrub_color)})` : `${esc(activeThemeObj.label)} Default (${esc(getThemeDefaultScrubHex(activeTheme))})`}</span>
                </div>
                <div class="scrub-color-studio">
                  <div class="scrub-color-left">
                    <input
                      type="color"
                      id="settings-scrub-color-picker"
                      class="scrub-color-input"
                      aria-label="Custom scrub bar color"
                      value="${esc((state.custom_scrub_color || "").trim() || getThemeDefaultScrubHex(activeTheme))}"
                    />
                    <div class="scrub-swatch-row" role="group" aria-label="Quick scrub bar color swatches">
                      ${SCRUB_PRESET_SWATCHES.map((hex) => `
                        <button
                          type="button"
                          class="scrub-preset-dot ${(state.custom_scrub_color || "").toLowerCase() === hex.toLowerCase() ? "is-active" : ""}"
                          data-scrub-swatch="${hex}"
                          style="background:${hex}"
                          title="Set scrub bar to ${hex}"
                          aria-label="Set scrub bar to ${hex}"
                        ></button>
                      `).join("")}
                    </div>
                    <span class="scrub-color-code" id="settings-scrub-color-label">
                      ${(state.custom_scrub_color || "").trim() ? esc(state.custom_scrub_color) : "Theme Default"}
                    </span>
                  </div>
                  <button
                    type="button"
                    id="settings-scrub-color-reset"
                    class="btn-secondary"
                    style="height:30px;font-size:12px;white-space:nowrap"
                    ${!(state.custom_scrub_color || "").trim() ? "disabled" : ""}
                  >Reset to Theme Default</button>
                </div>
              </div>
            </div>
          `,
        },
        {
          id: "launcher-weather",
          tab: "appearance",
          tabLabel: "Appearance",
          keywords: "fullscreen window borderless title bar desktop display f11 launcher hub theme preview regional weather sky open-meteo forecast winter snow island life location privacy",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Window, Launcher &amp; Live Sky</h3>
                <span class="settings-section-meta">Display chrome, startup styling &amp; optional weather</span>
              </div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="settings-fullscreen-mode">Fullscreen Application Mode</label>
                  <span class="settings-toggle-sub">Hide the Windows desktop title bar and expand FREQ edge-to-edge, inheriting ${esc(activeThemeObj.label)} (press F11 anytime to toggle).</span>
                </div>
                <div class="settings-toggle-right">
                  <button type="button" class="btn-secondary" id="settings-fullscreen-btn" style="height:30px;font-size:12px;white-space:nowrap">${state.fullscreen_mode ? "Exit Fullscreen" : "Enter Fullscreen"}</button>
                  <label class="settings-switch" aria-label="Fullscreen Application Mode">
                    <input type="checkbox" id="settings-fullscreen-mode" ${state.fullscreen_mode ? "checked" : ""} />
                    <span class="settings-switch-track"></span>
                  </label>
                </div>
              </div>

              <div class="settings-divider"></div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="settings-apply-theme-launcher">Apply active theme to Launcher Hub</label>
                  <span class="settings-toggle-sub">Match the Platform Launcher to ${esc(activeThemeObj.label)}, or turn off for classic dark.</span>
                </div>
                <div class="settings-toggle-right">
                  <button type="button" class="btn-secondary" id="settings-preview-launcher-theme" style="height:30px;font-size:12px;white-space:nowrap">Preview</button>
                  <label class="settings-switch" aria-label="Apply active theme to Launcher Hub">
                    <input type="checkbox" id="settings-apply-theme-launcher" ${state.apply_theme_to_launcher !== false ? "checked" : ""} />
                    <span class="settings-switch-track"></span>
                  </label>
                </div>
              </div>

              ${(!isBeginner || beginnerAppearanceExpanded) ? `
                <div class="settings-divider"></div>
                <div id="settings-weather-section">
                  <div class="settings-sublabel">
                    <span>Regional Weather (Live Themes)</span>
                    <span class="settings-subnote">Privacy-first · No IP or exact location lookup</span>
                  </div>
                  <div class="settings-weather-row">
                    <select id="settings-weather-region" class="imp-input settings-weather-select" aria-label="Regional Weather">
                      ${WEATHER_REGIONS.map(([val, label]) =>
                        `<option value="${val}" ${(state.weather_region || "") === val ? "selected" : ""}>${esc(label)}</option>`
                      ).join("")}
                    </select>
                    <span class="settings-weather-hint">
                      Broad regional forecast for <strong>Island Life</strong> &amp; <strong>Winter Snow</strong> via Open-Meteo.
                    </span>
                  </div>
                </div>
              ` : `
                <div class="exp-beginner-disclosure" style="margin-top:14px">
                  <span>Regional Weather options are tucked away in Beginner mode.</span>
                  <button type="button" id="settings-toggle-beginner-appearance" class="btn-secondary" style="height:30px;font-size:12px;white-space:nowrap">Show Weather</button>
                </div>
              `}
            </div>
          `,
        },
        {
          id: "fonts",
          tab: "typography",
          tabLabel: "Typography & Lyrics",
          keywords: "font typography typeface google fonts studio sans serif display mono text preview universal app font",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Universal App Font</h3>
                <span class="settings-section-meta">${activeFont ? esc(activeFont) : "Theme Default"}</span>
              </div>
              <p class="settings-desc">Hover any font to preview it live across titles and timestamps; click to apply everywhere.</p>
              <div class="font-studio-layout">
                <div class="font-preview-stage" id="font-preview-stage" style="${activeFont ? `font-family:${esc(fontCssStack(activeFont))}` : ""}">
                  <div>
                    <div class="font-preview-kicker">
                      <span id="font-preview-name">${activeFont ? esc(activeFont) : `${esc(activeThemeObj.label)} Default`}</span>
                      <span id="font-preview-badge">${activeFont ? "Applied" : "Theme Default"}</span>
                    </div>
                    <div class="font-preview-sample-title">${esc(sampleTitle)}</div>
                    <div class="font-preview-sample-sub">${esc(sampleArtist)} · Quick Picks &amp; Live Lyrics</div>
                    <div class="font-preview-sample-row">
                      <span>Aa Bb Cc · The quick brown fox jumps over 0123456789</span>
                      <span class="font-preview-sample-num">3:42</span>
                    </div>
                  </div>
                  <div class="font-preview-controls">
                    <button id="settings-font-default" class="btn-secondary" style="height:32px;font-size:12px" ${!activeFont ? "disabled" : ""}>Use Theme Default</button>
                    <span style="font-size:11.5px;color:var(--text-muted)">25 desktop fonts</span>
                  </div>
                </div>

                <div class="font-picker-col">
                  <input
                    type="text"
                    id="settings-font-filter"
                    class="font-filter-input"
                    placeholder="Filter fonts by name or style (Sans, Serif, Display, Mono)..."
                    value="${esc(fontFilterQuery)}"
                    autocomplete="off"
                  />
                  <div class="font-list-grid" id="settings-font-list">
                    ${renderFontButtons(fontFilterQuery)}
                  </div>
                </div>
              </div>
            </div>
          `,
        },
        {
          id: "lyrics",
          tab: "typography",
          tabLabel: "Typography & Lyrics",
          keywords: "lyrics stage backdrop blur pulse minimal font size glow text scale fullscreen",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Lyrics Stage</h3>
                <span class="settings-section-meta">${esc(state.stage_effect || "Blur")} · ${Math.round(state.lyric_font_size)}px</span>
              </div>
              <p class="settings-desc">Customize the fullscreen Lyrics stage backdrop, text scale, and active line highlight.</p>
              <div class="settings-stage-grid">
                <div class="chip-row" style="margin:0">
                  ${["Blur", "Pulse", "Minimal"].map((e) =>
                    `<button class="mood-chip ${state.stage_effect === e ? "active" : ""}" data-set-effect="${e}">${e}</button>`
                  ).join("")}
                </div>
                <div class="settings-slider-wrap">
                  <div class="settings-slider-label">
                    <span>Lyric Font Size</span>
                    <strong id="lbl-fs">${Math.round(state.lyric_font_size)}px</strong>
                  </div>
                  <input type="range" id="rng-fs" min="18" max="42" step="1" value="${state.lyric_font_size}" style="width:100%" />
                </div>
              </div>
              <div class="settings-divider" style="margin:16px 0"></div>
              <div class="settings-toggle-row">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="chk-glow">Subtle Lyric Glow</label>
                  <span class="settings-toggle-sub">Softly illuminates the active synced lyric line.</span>
                </div>
                <label class="settings-switch" aria-label="Subtle Lyric Glow">
                  <input type="checkbox" id="chk-glow" ${state.lyric_glow ? "checked" : ""} />
                  <span class="settings-switch-track"></span>
                </label>
              </div>
            </div>
          `,
        },
        {
          id: "profile",
          tab: "accounts",
          tabLabel: "Accounts & Imports",
          keywords: "profile display name nickname greeting local device user",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Profile &amp; Display Name</h3>
                <span class="settings-section-meta">Local device only</span>
              </div>
              <p class="settings-desc">Name shown on the Home screen and menus—stored strictly on your device.</p>
              <div class="settings-inline-form">
                <input id="settings-display-name" class="text-input" maxlength="40" placeholder="Enter your preferred name or nickname..." value="${esc(state.display_name || "")}" autocomplete="off" />
                <button type="button" id="settings-save-display-name" class="btn-primary">Save</button>
                ${(state.display_name || "").trim() ? `<button type="button" id="settings-clear-display-name" class="btn-secondary">Clear</button>` : ""}
              </div>
            </div>
          `,
        },
        {
          id: "lastfm-scrobbling",
          tab: "accounts",
          tabLabel: "Accounts & Imports",
          keywords: "last.fm lastfm scrobble scrobbling now playing listening history account connect",
          html: (() => {
            const soc = state.socials || {};
            const lfmConnected = Boolean(soc.lastfm_connected);
            const lfmUser = soc.lastfm_username || "";
            const lfmEnabled = soc.lastfm_scrobbling_enabled !== false;
            const lfmPendingAuth = Boolean(soc.lastfm_pending_auth);
            const lfmHasCreds = Boolean(soc.lastfm_has_credentials);
            const lfmQueued = Number(soc.lastfm_pending_scrobbles_count || 0);
            return `
              <div class="panel-box" id="settings-lastfm-panel">
                <div class="settings-section-head">
                  <h3>Last.fm Scrobbling</h3>
                  <span class="lastfm-pill-badge ${lfmConnected ? "is-live" : ""}">
                    ${lfmConnected ? `Connected · @${esc(lfmUser)}` : (lfmPendingAuth ? "Awaiting Browser Approval" : "Not Connected")}
                  </span>
                </div>
                <p class="settings-desc">
                  Automatically updates your live Now Playing status on Last.fm when a song starts and scrobbles tracks after 30 seconds of playback${lfmQueued > 0 ? ` (${lfmQueued} queued offline for retry)` : ""}.
                </p>

                ${lfmConnected ? `
                  <div class="settings-toggle-row" style="margin-bottom:14px">
                    <div class="settings-toggle-copy">
                      <label class="settings-toggle-title" for="settings-lastfm-enable">Enable Live Scrobbling &amp; Now Playing</label>
                      <span class="settings-toggle-sub">Scrobbling to <strong>@${esc(lfmUser)}</strong> with automatic offline retry queueing.</span>
                    </div>
                    <label class="settings-switch" aria-label="Enable Last.fm Scrobbling">
                      <input type="checkbox" id="settings-lastfm-enable" ${lfmEnabled ? "checked" : ""} />
                      <span class="settings-switch-track"></span>
                    </label>
                  </div>
                  <div class="settings-actions">
                    <button type="button" id="settings-lastfm-disconnect" class="btn-secondary">Disconnect Last.fm</button>
                  </div>
                ` : `
                  ${!lfmHasCreds ? `
                    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:8px;margin-bottom:12px">
                      <input id="settings-lastfm-key" class="text-input" placeholder="Last.fm API Key" autocomplete="off" />
                      <input id="settings-lastfm-secret" type="password" class="text-input" placeholder="Last.fm Shared Secret" autocomplete="off" />
                    </div>
                  ` : ""}
                  <div class="settings-actions">
                    <button type="button" id="settings-lastfm-connect" class="btn-primary">
                      ${lfmPendingAuth ? "Re-open Last.fm Auth Page" : "Connect Last.fm"}
                    </button>
                    ${lfmPendingAuth ? `
                      <button type="button" id="settings-lastfm-complete" class="btn-primary">Complete Connection</button>
                    ` : ""}
                  </div>
                `}
              </div>
            `;
          })(),
        },
        ...(isSpotifyMode()
          ? [
              {
                id: "spotify-session",
                tab: "accounts",
                tabLabel: "Accounts & Imports",
                keywords: "spotify session account login sign in connected 2fa",
                html: `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>Spotify Session</h3>
                      <span class="platform-badge ${state.spotify_signed_in ? "live" : "dev"}">${state.spotify_signed_in ? "Connected" : "In Development"}</span>
                    </div>
                    <p class="settings-desc">
                      ${state.spotify_signed_in
                        ? `Signed in as ${esc(state.spotify_account || "Spotify Account")} in an isolated Spotify space.`
                        : "Sign in with Spotify email & 2FA—credentials never pass through FREQ."}
                    </p>
                    <div class="settings-actions">
                      <button id="settings-open-spotify" class="${state.spotify_signed_in ? "btn-secondary" : "btn-spotify"}">${state.spotify_signed_in ? "Manage Spotify Account" : "Sign in with Spotify"}</button>
                    </div>
                  </div>
                `,
              },
              {
                id: "spotify-import",
                tab: "accounts",
                tabLabel: "Accounts & Imports",
                keywords: "import spotify playlists url csv transfer export",
                html: `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>Import Spotify Playlists</h3>
                    </div>
                    <p class="settings-desc">Bring playlists into your Spotify space from a public playlist URL or CSV export.</p>
                    <div class="settings-actions">
                      <button id="settings-sp-import-url" class="btn-spotify">Spotify Playlist URL</button>
                      <button id="settings-sp-import-csv" class="btn-secondary">Import Spotify CSV</button>
                    </div>
                  </div>
                `,
              },
            ]
          : [
              {
                id: "yt-account",
                tab: "accounts",
                tabLabel: "Accounts & Imports",
                keywords: "youtube music google account library sync playlists liked tracks sign in",
                html: `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>YouTube Music Library &amp; Account</h3>
                      <span class="settings-section-meta">${state.signed_in ? "Connected" : "Signed out"}</span>
                    </div>
                    <p class="settings-desc">Auto-syncs on startup; run a manual sync anytime after editing playlists elsewhere.</p>
                    <div class="settings-actions">
                      <button id="settings-sync-library" class="btn-primary">${state.signed_in ? "Sync Library Now" : "Sign In to Sync Library"}</button>
                      <button id="settings-open-account" class="btn-secondary">Manage Google Account</button>
                    </div>
                  </div>
                `,
              },
              {
                id: "spotify-integration",
                tab: "accounts",
                tabLabel: "Accounts & Imports",
                keywords: "spotify integration account sign in skin isolated space",
                html: `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>Spotify Integration</h3>
                      <span class="platform-badge ${state.spotify_signed_in ? "live" : "dev"}">${state.spotify_signed_in ? "Connected" : "In Development"}</span>
                    </div>
                    <p class="settings-desc">
                      ${state.spotify_signed_in
                        ? `Signed in as ${esc(state.spotify_account || "Spotify Account")} in its own isolated Spotify space.`
                        : "Connect Spotify to browse in an isolated space with the Spotify skin."}
                    </p>
                    <div class="settings-actions">
                      <button id="settings-open-spotify" class="${state.spotify_signed_in ? "btn-secondary" : "btn-spotify"}">${state.spotify_signed_in ? "Manage Spotify Account" : "Sign in with Spotify"}</button>
                    </div>
                  </div>
                `,
              },
              {
                id: "playlist-import",
                tab: "accounts",
                tabLabel: "Accounts & Imports",
                keywords: "playlist import transfer csv spotify url apple music lastfm last.fm batch queue migrate",
                html: (!isBeginner || beginnerSettingsExpanded) ? `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>Playlist Import &amp; Transfer</h3>
                    </div>
                    <p class="settings-desc">Import playlists from CSV, Spotify, Apple Music, or Last.fm directly into YouTube Music.</p>
                    <div class="settings-actions">
                      <button id="settings-import-csv" class="btn-primary">Import CSV &amp; Analyze Taste</button>
                      <button id="settings-import-spotify" class="btn-secondary">Spotify URL</button>
                      <button id="settings-import-apple" class="btn-secondary">Apple Music URL</button>
                      <button id="settings-import-lastfm" class="btn-secondary">Last.fm Profile</button>
                    </div>
                    ${(state.pending_import_batches || []).length ? `
                      <div class="batch-queue-box">
                        <div style="font-size:12.5px;font-weight:600;margin-bottom:6px">Silent Background Batch Queue</div>
                        ${state.pending_import_batches.map((b) => `
                          <div style="font-size:12px;color:var(--text-muted);margin-bottom:4px">
                            • <strong style="color:var(--text)">${esc(b.playlist_title)}</strong>: ${b.completed_tracks} / ${b.total_tracks} added (${b.remaining_tracks.length} remaining${b.priority_focus ? ` • Started with ${esc(b.priority_focus)}` : ""})
                          </div>
                        `).join("")}
                        <div style="display:flex;gap:8px;margin-top:8px;flex-wrap:wrap">
                          <button id="settings-run-batch-now" class="btn-secondary" style="height:30px;font-size:12px">Run Next Batch Now</button>
                          <button id="settings-clear-batches" class="btn-secondary" style="height:30px;font-size:12px">Cancel Queue</button>
                        </div>
                      </div>
                    ` : ""}
                  </div>
                ` : `
                  <div class="panel-box">
                    <div class="settings-section-head">
                      <h3>Playlist Import &amp; Transfer</h3>
                      <span class="settings-section-meta">Hidden in Beginner mode</span>
                    </div>
                    <div class="exp-beginner-disclosure" style="margin-top:0">
                      <span>CSV, Spotify, Apple Music, and Last.fm importers are tucked away.</span>
                      <button type="button" class="btn-secondary" data-reveal-beginner-tools="1" style="height:30px;font-size:12px;white-space:nowrap">Show Import Tools</button>
                    </div>
                  </div>
                `,
              },
            ]),
        {
          id: "experience",
          tab: "discovery",
          tabLabel: "Discovery & Experience",
          keywords: "experience preference beginner average power user tips banners guide glossary disable turn off hints",
          html: `
            <div class="panel-box" id="settings-experience-panel">
              <div class="settings-section-head">
                <h3>Experience Preference</h3>
                <span class="settings-section-meta">${esc(curExpMeta.title)}</span>
              </div>
              <p class="settings-desc">Choose how much guidance and customization FREQ surfaces—switch anytime.</p>
              <div class="exp-settings-grid" role="radiogroup" aria-label="Experience preference">
                ${EXPERIENCE_OPTIONS.map((opt) => {
                  const active = curExp === opt.id;
                  return `
                    <button
                      type="button"
                      role="radio"
                      aria-checked="${active ? "true" : "false"}"
                      class="exp-settings-card ${active ? "active" : ""}"
                      data-settings-exp="${opt.id}"
                    >
                      <div class="exp-settings-card-head">
                        <span class="exp-settings-card-title">${esc(opt.title)}</span>
                        <span class="exp-settings-card-short">${esc(opt.short)}</span>
                      </div>
                      <span class="exp-settings-card-desc">${esc(opt.desc)}</span>
                    </button>
                  `;
                }).join("")}
              </div>

              <div class="settings-divider" style="margin:16px 0"></div>

              <div class="settings-toggle-row">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="settings-exp-tips-toggle">Show contextual tips</label>
                  <span class="settings-toggle-sub">
                    ${curExp === "Average"
                      ? "Average User mode stays tip-free. This switch applies when using Beginner or Advanced Power User."
                      : tipsDisabled
                        ? `Tips are turned off while keeping your ${esc(curExpMeta.title)} layout.`
                        : `Subtle one-line tips for ${esc(curExpMeta.title)} mode. Turn off anytime here or directly on a tip.`}
                  </span>
                </div>
                <label class="settings-switch" aria-label="Show contextual tips">
                  <input type="checkbox" id="settings-exp-tips-toggle" ${!tipsDisabled && curExp !== "Average" ? "checked" : ""} ${curExp === "Average" ? "disabled" : ""} />
                  <span class="settings-switch-track"></span>
                </label>
              </div>

              ${(() => {
                const actions = [];
                if (isBeginner) {
                  const guideDone = isBeginnerGuideCompleted();
                  const learnedCount = GUIDE_TERMS_INDEX.filter((t) => getLearnedGuideTerms().has(t.id)).length;
                  actions.push(
                    `<button type="button" id="settings-open-guide-glossary" class="btn-secondary">${guideDone ? "Revisit Guide &amp; Terms" : `Guide &amp; Terms (${learnedCount}/${GUIDE_TERMS_INDEX.length})`}</button>`
                  );
                }
                if (curExp !== "Average" && !tipsDisabled && hasDismissedTips && !(isBeginner && isBeginnerGuideCompleted())) {
                  actions.push(`<button type="button" id="settings-reset-exp-tips" class="btn-secondary">Restore Dismissed Tips</button>`);
                }
                if (isBeginner) {
                  actions.push(`<button type="button" id="settings-toggle-beginner-tools" class="btn-secondary">${beginnerSettingsExpanded ? "Hide Advanced Tools" : "Show Advanced Tools"}</button>`);
                }
                return actions.length ? `<div class="settings-actions" style="margin-top:12px">${actions.join("")}</div>` : "";
              })()}
            </div>
          `,
        },
        {
          id: "startup",
          tab: "discovery",
          tabLabel: "Discovery & Experience",
          keywords: "startup platform launcher remember choice music buffet taste seeds discovery shelves",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Startup &amp; Discovery</h3>
              </div>
              <div class="settings-toggle-row" style="margin-bottom:14px">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="settings-remember-plat">Remember platform choice on startup</label>
                  <span class="settings-toggle-sub">Skip the Platform Launcher and open straight into your last space.</span>
                </div>
                <label class="settings-switch" aria-label="Remember platform choice on startup">
                  <input type="checkbox" id="settings-remember-plat" ${state.remember_platform ? "checked" : ""} />
                  <span class="settings-switch-track"></span>
                </label>
              </div>
              <div class="settings-actions">
                <button id="settings-open-launcher" class="btn-secondary">Open Platform Launcher</button>
                <button id="settings-tune-buffet" class="btn-secondary">Tune My Music Buffet</button>
              </div>
            </div>
          `,
        },
        {
          id: "artist-ref",
          tab: "discovery",
          tabLabel: "Discovery & Experience",
          keywords: "artist reference discovery sync last.fm lastfm scene collab cloud artists.txt community playlists suggestions",
          html: (!isBeginner || beginnerSettingsExpanded) ? `
            <div class="panel-box" id="settings-artist-ref-panel">
              <div class="settings-section-head">
                <h3>Artist Reference &amp; Discovery Sync</h3>
                <span class="settings-section-meta">Last.fm &amp; Collab Cloud</span>
              </div>
              <p class="settings-desc">Deduplicated local playlist artist list used to keep Explore suggestions and Community Playlists aligned.</p>
              <div class="artist-ref-stats">
                <div class="artist-ref-stat">
                  <span class="artist-ref-stat-val">${artistCount}</span>
                  <span class="artist-ref-stat-lbl">Tracked Artists</span>
                </div>
                <div class="artist-ref-stat">
                  <span class="artist-ref-stat-val">${collabCount}</span>
                  <span class="artist-ref-stat-lbl">Collab Bridges</span>
                </div>
                <div class="artist-ref-stat">
                  <span class="artist-ref-stat-val">${mappedCount}</span>
                  <span class="artist-ref-stat-lbl">Mapped Profiles</span>
                </div>
              </div>
              <div class="artist-ref-meta-row">
                <span class="artist-ref-path" title="${esc(refPath)}">${esc(refPath)}</span>
                <span class="artist-ref-sync-note">${esc(isSyncingRef ? (ref.sync_progress || "Resyncing via Last.fm & scene cloud...") : lastSyncTxt)}</span>
              </div>
              <div class="settings-actions">
                <button id="settings-resync-artist-ref" class="btn-primary" ${isSyncingRef ? "disabled" : ""}>
                  ${isSyncingRef ? "Resyncing Artist Map..." : "Resync Suggestions &amp; Playlists"}
                </button>
                <button id="settings-open-artist-ref" class="btn-secondary">Open artists.txt</button>
              </div>
            </div>
          ` : `
            <div class="panel-box" id="settings-artist-ref-panel">
              <div class="settings-section-head">
                <h3>Artist Reference &amp; Discovery Sync</h3>
                <span class="settings-section-meta">Hidden in Beginner mode</span>
              </div>
              <div class="exp-beginner-disclosure" style="margin-top:0">
                <span>Local artists.txt &amp; Last.fm discovery sync tools are tucked away in Beginner mode.</span>
                <button type="button" class="btn-secondary" data-reveal-beginner-tools="1" style="height:30px;font-size:12px;white-space:nowrap">Show Discovery Sync</button>
              </div>
            </div>
          `,
        },
        {
          id: "updates",
          tab: "system",
          tabLabel: "System & Updates",
          keywords: "updates version changelog release notes github relaunch download check",
          html: `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Updates</h3>
                <span class="settings-section-meta" style="font-variant-numeric:tabular-nums">v${esc(state.version)}</span>
              </div>
              <p class="settings-desc">
                ${state.update_in_progress
                  ? esc(`${state.update_progress_msg || "Downloading update..."} (${state.update_progress_pct || 0}%)`)
                  : state.update_error
                    ? esc(`Last update error: ${state.update_error}`)
                    : esc(state.update_info?.status_note || "Checks GitHub releases automatically for new FREQ builds.")}
              </p>
              ${state.update_info?.available ? `
                <div class="settings-update-prompt-box">
                  <div class="settings-update-prompt-head">
                    <span class="settings-update-prompt-title">FREQ v${esc(state.update_info.latest_version)} is available — Update now?</span>
                    <span class="rn-badge">v${esc(state.version)} → v${esc(state.update_info.latest_version)}</span>
                  </div>
                  ${(state.update_info.release_notes || "").trim() ? `
                    <div class="settings-update-notes-scroll">
                      ${renderMarkdownBlockHtml(state.update_info.release_notes)}
                    </div>
                  ` : ""}
                  <div class="settings-actions" style="margin-top:6px">
                    <button type="button" id="settings-prompt-update-now" class="btn-primary" ${state.update_in_progress ? "disabled" : ""}>
                      ${state.update_in_progress ? `Downloading (${state.update_progress_pct || 0}%)...` : `Update now to v${esc(state.update_info.latest_version)} &amp; Relaunch`}
                    </button>
                  </div>
                </div>
              ` : ""}
              <div class="settings-actions">
                <button id="settings-check-updates" class="btn-secondary" ${state.update_checking || state.update_in_progress ? "disabled" : ""}>
                  ${state.update_checking ? "Checking..." : "Check for Updates"}
                </button>
                <button id="settings-view-changelog" class="btn-secondary">View What's New</button>
                ${state.update_info?.available && !state.update_info?.release_notes ? `<button id="settings-install-update" class="btn-primary" ${state.update_in_progress ? "disabled" : ""}>${state.update_in_progress ? `Downloading (${state.update_progress_pct || 0}%)...` : `Update to v${esc(state.update_info.latest_version)} &amp; Relaunch`}</button>` : ""}
              </div>
            </div>
          `,
        },
        {
          id: "diagnostics",
          tab: "system",
          tabLabel: "System & Updates",
          keywords: "diagnostics debug logging logs folder troubleshoot verbose engine",
          html: (!isBeginner || beginnerSettingsExpanded) ? `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Diagnostics &amp; Logs</h3>
              </div>
              <div class="settings-toggle-row" style="margin-bottom:14px">
                <div class="settings-toggle-copy">
                  <label class="settings-toggle-title" for="settings-log-toggle">Verbose Debug Logging</label>
                  <span class="settings-toggle-sub">Write detailed player and engine diagnostics to your local logs folder.</span>
                </div>
                <label class="settings-switch" aria-label="Verbose Debug Logging">
                  <input type="checkbox" id="settings-log-toggle" ${state.debug_logging ? "checked" : ""} />
                  <span class="settings-switch-track"></span>
                </label>
              </div>
              <div class="settings-actions">
                <button id="settings-open-logs" class="btn-secondary">Open Logs Folder</button>
                <button id="settings-copy-trace" class="btn-secondary">Copy Perf Trace</button>
              </div>
            </div>
          ` : `
            <div class="panel-box">
              <div class="settings-section-head">
                <h3>Diagnostics &amp; Logs</h3>
                <span class="settings-section-meta">Hidden in Beginner mode</span>
              </div>
              <div class="exp-beginner-disclosure" style="margin-top:0">
                <span>Verbose logging and local log tools are tucked away in Beginner mode.</span>
                <button type="button" class="btn-secondary" data-reveal-beginner-tools="1" style="height:30px;font-size:12px;white-space:nowrap">Show Diagnostics</button>
              </div>
            </div>
          `,
        },
      ];

      return sections;
    };

    const renderPanelsMarkup = () => {
      const sections = buildSettingsSections();
      const q = (settingsSearchQuery || "").trim().toLowerCase();
      if (q) {
        const tokens = q.split(/\s+/).filter(Boolean);
        const matches = sections.filter((s) => {
          const hay = `${s.tabLabel} ${s.keywords}`.toLowerCase();
          return tokens.every((tok) => hay.includes(tok));
        });
        if (!matches.length) {
          return `
            <div class="panel-box settings-search-empty">
              <p>No settings match <strong>"${esc(settingsSearchQuery.trim())}"</strong>.</p>
              <button type="button" id="settings-clear-search-empty" class="btn-secondary">Clear Search</button>
            </div>
          `;
        }
        return `
          <div class="settings-search-status">
            Showing ${matches.length} matching ${matches.length === 1 ? "section" : "sections"} across Settings
          </div>
          <div class="settings-panel-stack">
            ${matches.map((s) => `
              <div class="settings-search-match">
                <div class="settings-search-cat">${esc(s.tabLabel)}</div>
                ${s.html}
              </div>
            `).join("")}
          </div>
        `;
      }

      const activeSections = sections.filter((s) => s.tab === settingsTab);
      return `<div class="settings-panel-stack">${activeSections.map((s) => s.html).join("")}</div>`;
    };

    const bindSettingsPanelEvents = (host) => {
      if (!host) return;

      const applyThemeImmediate = (chosen) => {
        if (!chosen) return;
        document.body.dataset.theme = chosen;
        if (state) state.theme_mode = chosen;
        syncLauncherThemeClass();
        syncLiveThemesLazy(chosen, state?.weather_region || "");
        host.querySelectorAll("[data-set-theme]").forEach((btn) => {
          const isCur = btn.dataset.setTheme === chosen;
          btn.classList.toggle("active", isCur);
          btn.classList.toggle("is-active", isCur);
          btn.setAttribute("aria-pressed", isCur ? "true" : "false");
        });
        invoke("update_settings", { patch: { theme_mode: chosen } });
      };

      host.querySelectorAll("[data-set-theme]").forEach((b) => {
        b.addEventListener("click", () => {
          const chosen = b.dataset.setTheme;
          if (!chosen) return;
          const liveObj = LIVE_THEMES.find((t) => t.id === chosen);
          if (liveObj) {
            if ((state?.theme_mode || activeTheme) === chosen) return;
            openLiveThemeConfirmModal(liveObj);
            return;
          }
          recordRetroThemeVisit(chosen, true);
          applyThemeImmediate(chosen);
        });
      });

      $("btn-live-return-standard")?.addEventListener("click", () => {
        applyThemeImmediate("Ambient");
      });

      const commitScrubColor = (hexVal, showMsg = false) => {
        const clean = String(hexVal || "").trim();
        if (state) state.custom_scrub_color = clean;
        applyCustomScrubColor(clean);
        const lbl = $("settings-scrub-color-label");
        if (lbl) lbl.textContent = clean || "Theme Default";
        const rst = $("settings-scrub-color-reset");
        if (rst) rst.disabled = !clean;
        const pick = $("settings-scrub-color-picker");
        if (pick && !clean) pick.value = getThemeDefaultScrubHex(state?.theme_mode || activeTheme);
        if (pick && clean) pick.value = clean;
        host.querySelectorAll("[data-scrub-swatch]").forEach((dot) => {
          dot.classList.toggle("is-active", Boolean(clean && dot.dataset.scrubSwatch?.toLowerCase() === clean.toLowerCase()));
        });
        invoke("update_settings", { patch: { custom_scrub_color: clean || "default" } });
        if (showMsg) {
          showToast(clean ? `Scrub bar color set to ${clean}.` : `Scrub bar reset to ${activeThemeObj.label} default.`, false);
        }
      };

      $("settings-scrub-color-picker")?.addEventListener("input", (e) => {
        const val = String(e.target.value || "").trim();
        applyCustomScrubColor(val);
        const lbl = $("settings-scrub-color-label");
        if (lbl) lbl.textContent = val;
      });
      $("settings-scrub-color-picker")?.addEventListener("change", (e) => {
        commitScrubColor(e.target.value, true);
      });
      host.querySelectorAll("[data-scrub-swatch]").forEach((dot) => {
        dot.addEventListener("click", () => {
          commitScrubColor(dot.dataset.scrubSwatch || "", true);
        });
      });
      $("settings-scrub-color-reset")?.addEventListener("click", () => {
        commitScrubColor("", true);
      });

      $("settings-fullscreen-mode")?.addEventListener("change", (e) => {
        toggleAppFullscreen(!!e.target.checked);
      });

      $("settings-fullscreen-btn")?.addEventListener("click", () => {
        toggleAppFullscreen(!state?.fullscreen_mode);
      });

      $("settings-apply-theme-launcher")?.addEventListener("change", (e) => {
        const enabled = !!e.target.checked;
        invoke("update_settings", { patch: { apply_theme_to_launcher: enabled } });
        showToast(
          enabled
            ? `Launcher Hub now uses ${activeThemeObj.label}.`
            : "Launcher Hub set to classic dark mode.",
          false
        );
      });

      $("settings-preview-launcher-theme")?.addEventListener("click", () => {
        openLauncher();
      });

      $("settings-weather-region")?.addEventListener("change", (e) => {
        const sel = e.target;
        const val = String(sel.value || "");
        const label = sel.options?.[sel.selectedIndex]?.text || "";
        invoke("update_settings", { patch: { weather_region: val } });
        showToast(val ? `Regional weather set to ${label}.` : "Regional weather turned off.", false);
      });

      // Universal 25-Font Live Previewer
      const previewStage = $("font-preview-stage");
      const previewName = $("font-preview-name");
      const previewBadge = $("font-preview-badge");
      let fontHoverTimer = null;
      const updateFontPreview = (fontName, isPreviewOnly) => {
        if (!previewStage) return;
        if (fontHoverTimer) {
          clearTimeout(fontHoverTimer);
          fontHoverTimer = null;
        }
        if (!fontName) {
          previewStage.style.fontFamily = "";
          if (previewName) previewName.textContent = `${activeThemeObj.label} Default`;
          if (previewBadge) previewBadge.textContent = "Theme Default";
          return;
        }
        if (previewName) previewName.textContent = fontName;
        if (previewBadge) {
          previewBadge.textContent = !isPreviewOnly || activeFont.toLowerCase() === fontName.toLowerCase()
            ? "Applied"
            : "Live Preview";
        }
        if (!isPreviewOnly || loadedFonts.has(fontName)) {
          ensureFontLoaded(fontName);
          previewStage.style.fontFamily = fontCssStack(fontName);
        } else {
          fontHoverTimer = setTimeout(() => {
            ensureFontLoaded(fontName);
            previewStage.style.fontFamily = fontCssStack(fontName);
          }, 110);
        }
      };

      const bindFontButtons = () => {
        const listEl = $("settings-font-list");
        if (!listEl) return;
        listEl.querySelectorAll("[data-font-choice]").forEach((btn) => {
          const fname = btn.dataset.fontChoice;
          btn.addEventListener("mouseenter", () => updateFontPreview(fname, true));
          btn.addEventListener("focus", () => updateFontPreview(fname, true));
          btn.addEventListener("click", () => {
            applyUniversalFont(fname);
            invoke("update_settings", { patch: { ui_font: fname } });
            showToast(`Font set to ${fname}`, false);
          });
        });
        listEl.onmouseleave = () => updateFontPreview(activeFont, false);
      };
      bindFontButtons();

      $("settings-font-filter")?.addEventListener("input", (e) => {
        fontFilterQuery = e.target.value || "";
        const listEl = $("settings-font-list");
        if (listEl) {
          listEl.innerHTML = renderFontButtons(fontFilterQuery);
          bindFontButtons();
        }
      });

      $("settings-font-default")?.addEventListener("click", () => {
        applyUniversalFont("");
        invoke("update_settings", { patch: { ui_font: "" } });
        showToast("Using theme default font", false);
      });

      // Lyrics Stage controls
      host.querySelectorAll("[data-set-effect]").forEach((b) => {
        b.addEventListener("click", () => invoke("update_settings", { patch: { stage_effect: b.dataset.setEffect } }));
      });
      $("chk-glow")?.addEventListener("change", (e) => invoke("update_settings", { patch: { lyric_glow: e.target.checked } }));
      $("rng-fs")?.addEventListener("input", (e) => {
        const lbl = $("lbl-fs");
        if (lbl) lbl.textContent = `${e.target.value}px`;
        invoke("update_settings", { patch: { lyric_font_size: Number(e.target.value) } });
      });

      // Profile Display Name
      const saveSettingsName = (val) => {
        const clean = String(val || "").trim().slice(0, 40);
        invoke("update_settings", { patch: { display_name: clean } });
        showToast(clean ? `FREQ will call you ${clean}.` : "Display name cleared.", false);
      };
      $("settings-save-display-name")?.addEventListener("click", () => {
        saveSettingsName($("settings-display-name")?.value || "");
      });
      $("settings-clear-display-name")?.addEventListener("click", () => {
        saveSettingsName("");
      });
      $("settings-display-name")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          saveSettingsName(e.target.value);
        }
      });

      // Accounts, Imports, Startup, Updates & Diagnostics
      $("settings-sync-library")?.addEventListener("click", () => {
        if (state?.signed_in) {
          invoke("bootstrap_profile");
          showToast("Syncing your YouTube Music library...", false);
        } else {
          openAccountModal();
        }
      });
      $("settings-open-account")?.addEventListener("click", () => openAccountModal());
      $("settings-open-spotify")?.addEventListener("click", () => openSpotifyModal({ fromLauncher: false }));
      $("settings-sp-import-url")?.addEventListener("click", () => openSpotifyPlaylistImportModal("url"));
      $("settings-sp-import-csv")?.addEventListener("click", () => openSpotifyPlaylistImportModal("csv"));
      $("settings-import-csv")?.addEventListener("click", () => openPlaylistImportModal("Csv"));
      $("settings-import-spotify")?.addEventListener("click", () => openPlaylistImportModal("Spotify"));
      $("settings-import-apple")?.addEventListener("click", () => openPlaylistImportModal("AppleMusic"));
      $("settings-import-lastfm")?.addEventListener("click", () => openPlaylistImportModal("LastFm"));
      $("settings-run-batch-now")?.addEventListener("click", () => invoke("run_pending_batches_now"));
      $("settings-clear-batches")?.addEventListener("click", () => invoke("clear_pending_batches"));
      $("settings-log-toggle")?.addEventListener("change", (e) => {
        invoke("update_settings", { patch: { debug_logging: !!e.target.checked } });
      });
      $("settings-copy-trace")?.addEventListener("click", () => copyPerfTraceToClipboard());
      $("settings-open-logs")?.addEventListener("click", () => {
        invoke("open_logs_folder");
      });
      $("settings-remember-plat")?.addEventListener("change", (e) => {
        invoke("update_settings", { patch: { remember_platform: e.target.checked } });
      });
      $("settings-open-launcher")?.addEventListener("click", () => {
        openLauncher();
      });
      $("settings-tune-buffet")?.addEventListener("click", () => {
        openTasteModal();
      });
      $("settings-resync-artist-ref")?.addEventListener("click", async () => {
        try {
          const { artists, collabPairs } = collectArtistReferencePayload(gatherActiveLibrarySources());
          if (artists.length) {
            await invoke("sync_library_artists", { artists, collabPairs });
          }
          await invoke("resync_artist_reference", { forceClear: true });
          showToast("Resyncing suggested artists & Community Playlists from artists.txt...", false);
        } catch (err) {
          showToast(String(err || "Could not resync artist reference."), true);
        }
      });
      $("settings-open-artist-ref")?.addEventListener("click", () => {
        invoke("open_artist_reference_file").catch((err) => {
          showToast(String(err || "Could not open artists.txt"), true);
        });
      });

      // Experience Preference & Tips controls
      host.querySelectorAll("[data-settings-exp]").forEach((btn) => {
        btn.addEventListener("click", () => {
          const chosen = btn.dataset.settingsExp;
          if (!chosen) return;
          setExperienceLevel(chosen, { showFeedback: true });
        });
      });
      $("settings-exp-tips-toggle")?.addEventListener("change", (e) => {
        const showTips = !!e.target.checked;
        setExperienceTipsDisabled(!showTips);
        showToast(
          showTips
            ? "Contextual tips enabled for your current experience mode."
            : "Contextual tips turned off across FREQ.",
          false
        );
        renderSettings();
      });
      $("settings-open-guide-glossary")?.addEventListener("click", () => {
        openGuideGlossaryModal();
      });
      $("settings-reset-exp-tips")?.addEventListener("click", () => {
        resetDismissedTips();
        setExperienceTipsDisabled(false);
        showToast("All tips restored for your current experience mode.", false);
        renderSettings();
      });
      $("settings-toggle-beginner-tools")?.addEventListener("click", () => {
        beginnerSettingsExpanded = !beginnerSettingsExpanded;
        renderSettings();
      });
      host.querySelectorAll("[data-reveal-beginner-tools]").forEach((btn) => {
        btn.addEventListener("click", () => {
          beginnerSettingsExpanded = true;
          renderSettings();
        });
      });
      $("settings-toggle-beginner-appearance")?.addEventListener("click", () => {
        beginnerAppearanceExpanded = true;
        renderSettings();
      });

      $("settings-lastfm-connect")?.addEventListener("click", async () => {
        const btn = $("settings-lastfm-connect");
        if (btn) btn.disabled = true;
        try {
          const apiKey = $("settings-lastfm-key")?.value?.trim() || null;
          const apiSecret = $("settings-lastfm-secret")?.value?.trim() || null;
          await invoke("start_lastfm_auth", { apiKey, apiSecret });
        } catch (err) {
          showToast(String(err || "Could not start Last.fm authentication."), true);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
      $("settings-lastfm-complete")?.addEventListener("click", async () => {
        const btn = $("settings-lastfm-complete");
        if (btn) btn.disabled = true;
        try {
          await invoke("complete_lastfm_auth");
        } catch (err) {
          showToast(String(err || "Could not complete Last.fm session. Make sure you clicked Allow in your browser."), true);
        } finally {
          if (btn) btn.disabled = false;
        }
      });
      $("settings-lastfm-disconnect")?.addEventListener("click", () => {
        invoke("disconnect_lastfm").catch((err) => showToast(String(err), true));
      });
      $("settings-lastfm-enable")?.addEventListener("change", (e) => {
        const en = !!e.target.checked;
        invoke("update_lastfm_settings", { scrobblingEnabled: en, apiKey: null, apiSecret: null })
          .then(() => showToast(en ? "Last.fm scrobbling enabled." : "Last.fm scrobbling paused.", false))
          .catch((err) => showToast(String(err), true));
      });

      $("settings-view-changelog")?.addEventListener("click", () => openReleaseNotesModal(false));
      $("settings-check-updates")?.addEventListener("click", () => {
        updateDismissed = false;
        invoke("check_for_updates", { manual: true });
      });
      $("settings-install-update")?.addEventListener("click", () => {
        invoke("install_update");
      });
      $("settings-prompt-update-now")?.addEventListener("click", () => {
        invoke("install_update");
      });
      $("settings-clear-search-empty")?.addEventListener("click", () => {
        settingsSearchQuery = "";
        renderSettings();
        $("settings-search-input")?.focus();
      });
    };

    main.innerHTML = `
      <div class="settings-page">
        <div class="settings-header-row">
          <div>
            <div class="shelf-kicker">PREFERENCES &amp; APPEARANCE</div>
            <h1 class="shelf-title">Settings</h1>
          </div>
          <div class="settings-search-wrap">
            <svg class="settings-search-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8"></circle>
              <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              type="text"
              id="settings-search-input"
              class="settings-search-input"
              placeholder="Search settings..."
              value="${esc(settingsSearchQuery)}"
              autocomplete="off"
              aria-label="Search settings"
            />
            <button
              type="button"
              id="settings-search-clear"
              class="settings-search-clear ${settingsSearchQuery.trim() ? "" : "hidden"}"
              aria-label="Clear settings search"
              title="Clear search"
            >✕</button>
          </div>
        </div>

        <div class="settings-tab-bar" role="tablist" aria-label="Settings categories">
          ${SETTINGS_TABS.map((t) => {
            const isActive = !settingsSearchQuery.trim() && settingsTab === t.id;
            return `
              <button
                type="button"
                role="tab"
                aria-selected="${isActive ? "true" : "false"}"
                class="settings-tab-btn ${isActive ? "active" : ""}"
                data-settings-tab="${t.id}"
              >${esc(t.label)}</button>
            `;
          }).join("")}
        </div>

        <div id="settings-panels-host">
          ${renderPanelsMarkup()}
        </div>
      </div>
    `;

    const panelsHost = $("settings-panels-host");
    const searchInput = $("settings-search-input");
    const searchClearBtn = $("settings-search-clear");

    const syncTabBarActive = () => {
      const searching = Boolean((settingsSearchQuery || "").trim());
      main.querySelectorAll("[data-settings-tab]").forEach((btn) => {
        const isActive = !searching && btn.dataset.settingsTab === settingsTab;
        btn.classList.toggle("active", isActive);
        btn.setAttribute("aria-selected", isActive ? "true" : "false");
      });
      if (searchClearBtn) {
        searchClearBtn.classList.toggle("hidden", !searching);
      }
    };

    const refreshPanelsInPlace = () => {
      if (!panelsHost) return;
      panelsHost.innerHTML = renderPanelsMarkup();
      bindSettingsPanelEvents(panelsHost);
      syncTabBarActive();
    };

    main.querySelectorAll("[data-settings-tab]").forEach((btn) => {
      btn.addEventListener("click", () => {
        settingsTab = btn.dataset.settingsTab || "appearance";
        if (settingsSearchQuery) {
          settingsSearchQuery = "";
          if (searchInput) searchInput.value = "";
        }
        refreshPanelsInPlace();
      });
    });

    searchInput?.addEventListener("input", (e) => {
      settingsSearchQuery = e.target.value || "";
      refreshPanelsInPlace();
    });

    searchInput?.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && settingsSearchQuery) {
        e.preventDefault();
        settingsSearchQuery = "";
        searchInput.value = "";
        refreshPanelsInPlace();
      }
    });

    searchClearBtn?.addEventListener("click", () => {
      settingsSearchQuery = "";
      if (searchInput) {
        searchInput.value = "";
        searchInput.focus();
      }
      refreshPanelsInPlace();
    });

    bindSettingsPanelEvents(panelsHost);
  }

  function updateImmersionCaptionText(lineText) {
    const capEl = $("stage-immersion-lyric");
    if (!capEl) return;
    const clean = String(lineText || "").trim();
    const show = Boolean(stageOpen && stageImmersion && stageImmersionCaption && clean);
    capEl.textContent = clean;
    capEl.classList.toggle("hidden", !show);
  }

  function syncStageImmersionUi() {
    const stageEl = $("lyrics-stage");
    const barEl = $("stage-immersion-bar");
    const btnEl = $("stage-btn-immersion");
    const capBtn = $("immersion-btn-caption");
    const isLive = isLiveThemeId(state?.theme_mode || "");

    if (stageEl) stageEl.classList.toggle("immersion-mode", Boolean(stageOpen && stageImmersion));
    document.body.classList.toggle("stage-immersion", Boolean(stageOpen && stageImmersion));
    if (btnEl) {
      btnEl.classList.toggle("active", Boolean(stageImmersion));
      btnEl.classList.toggle("live-featured", isLive);
    }
    if (barEl) {
      barEl.classList.toggle("hidden", !(stageOpen && stageImmersion));
    }
    if (capBtn) {
      capBtn.classList.toggle("active", Boolean(stageImmersionCaption));
    }

    if (stageOpen && stageImmersion && stageImmersionCaption) {
      const lines = state?.lyrics?.lines || [];
      const idx = lastActiveLyricIdx >= 0 && lastActiveLyricIdx < lines.length ? lastActiveLyricIdx : 0;
      const activeText = lines[idx]?.[1] || currentTrack()?.title || "";
      updateImmersionCaptionText(activeText);
    } else {
      updateImmersionCaptionText("");
    }
  }

  function setStageImmersion(enabled) {
    const next = Boolean(enabled && stageOpen);
    if (next && !isLiveThemeId(state?.theme_mode || "")) {
      showToast("Immersion Mode shines brightest with a Live Theme (Island Life or Winter Snow).", false);
    }
    stageImmersion = next;
    if (stageImmersion) {
      stageDrawer = null;
      renderStageDrawers();
    }
    syncStageImmersionUi();
    window.FreqIslandLife?.rescan?.();
    window.FreqWinterSnow?.rescan?.();
    requestAnimationFrame(() => {
      window.FreqIslandLife?.rescan?.();
    });
  }

  function openLyricsStage(opts = {}) {
    if (!currentTrack()) return;
    // Opening Fullscreen Lyrics leaves Video view -> hand audio cleanly back to Official Track
    if (npVideoAudioOwned) {
      releaseNpVideoAudioOwnership({ resumeNative: true });
    }
    stageOpen = true;
    stageImmersion = Boolean(opts && opts.immersion);
    document.body.classList.add("stage-open");
    $("lyrics-stage").classList.remove("hidden");
    renderLyricsStage();
    syncStageImmersionUi();
    renderTransport();
    window.FreqWinterSnow?.rescan?.();
    window.FreqIslandLife?.rescan?.();
    requestAnimationFrame(() => {
      window.FreqIslandLife?.rescan?.();
    });
    if (invoke) {
      invoke("record_ui_milestone", { kind: "lyrics_stage" }).catch(() => {});
    }
  }

  function closeLyricsStage() {
    clearGuideSpotlight();
    stageOpen = false;
    stageImmersion = false;
    stageDrawer = null;
    document.body.classList.remove("stage-open", "stage-immersion");
    $("lyrics-stage").classList.remove("immersion-mode");
    $("lyrics-stage").classList.add("hidden");
    syncStageImmersionUi();
    renderTransport();
    window.FreqWinterSnow?.rescan?.();
    window.FreqIslandLife?.rescan?.();
    requestAnimationFrame(() => {
      window.FreqIslandLife?.rescan?.();
    });
  }

  function renderLyricsStage() {
    if (!stageOpen || !state) { stopRecursiveLyricSync(); return; }
    startRecursiveLyricSync();
    const t = currentTrack();
    if (!t) return;

    const bg = $("stage-backdrop");
    const safeBackdropUrl = safeImageUrl(t.thumbnail_url);
    if (state.stage_effect === "Minimal" || !safeBackdropUrl || /[()]/.test(safeBackdropUrl)) {
      bg.style.backgroundImage = "none";
    } else {
      bg.style.backgroundImage = `url("${safeBackdropUrl}")`;
    }
    const stageDisp = formatTrackDisplay(t);
    $("stage-art").innerHTML = artHtml(t.thumbnail_url, stageDisp.title, false);
    $("stage-title").textContent = stageDisp.title;
    $("stage-sub").innerHTML = formatTrackSubHtml(t);
    const stageMoreBtn = $("stage-more-info");
    if (stageMoreBtn) {
      stageMoreBtn.textContent = "More Info";
      stageMoreBtn.onclick = () => openArtistInfo(
        stageDisp.artist || t.artist || t.title,
        { tab: activeTab === "artist-info" ? artistInfoReturn.tab : activeTab, reopenStage: true },
        t.title || ""
      );
    }

    const lines = state.lyrics?.lines || [];
    const listEl = $("stage-lyrics-list");
    if (!lines.length) {
      listEl.innerHTML = `
        <div style="margin-top:40px;color:rgba(255,255,255,.65);font-size:16px">${esc(state.lyrics?.status || "No lyrics loaded.")}</div>
        <button class="pill-btn" id="btn-reload-lyr" style="margin-top:14px">Reload Lyrics</button>
      `;
      $("btn-reload-lyr")?.addEventListener("click", () => invoke("reload_lyrics"));
    } else {
      const fs = state.lyric_font_size || 26;
      listEl.innerHTML = lines.map(([ts, text], i) =>
        `<div class="lyric-line" data-lyr-idx="${i}" data-ts="${ts}" style="font-size:${fs}px">${esc(text)}</div>`
      ).join("");
      listEl.querySelectorAll(".lyric-line").forEach((el) => {
        el.addEventListener("click", () => {
          if (state.lyrics?.is_synced) invoke("seek_to", { sec: Number(el.dataset.ts) });
        });
      });
      updateActiveLyric(true);
    }

    // HUD Previous / Center / Next
    const queueSrc = isSpotifyMode() ? spQueue : state.tracks;
    const activeIdx = isSpotifyMode() ? spIdx : state.current_idx;
    const len = queueSrc.length;
    const prevIdx = len > 0 ? (activeIdx === 0 ? len - 1 : activeIdx - 1) : 0;
    const nextIdx = len > 0 ? (activeIdx + 1) % len : 0;
    const pt = len > 1 ? queueSrc[prevIdx] : null;
    const nt = len > 1 ? queueSrc[nextIdx] : null;
    const ptDisp = pt ? formatTrackDisplay(pt) : null;
    const ntDisp = nt ? formatTrackDisplay(nt) : null;

    $("stage-prev-card").innerHTML = pt ? `
      <div class="qp-art" style="width:38px;height:38px">${artHtml(pt.thumbnail_url, ptDisp.title, false)}</div>
      <div style="min-width:0">
        <div style="font-size:9px;color:var(--text-muted)">PREVIOUS</div>
        <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ptDisp.title)}</div>
      </div>
    ` : "";
    $("stage-prev-card").onclick = () => isSpotifyMode() ? spPrev() : invoke("prev_track");

    $("stage-next-card").innerHTML = nt ? `
      <div style="min-width:0;text-align:right">
        <div style="font-size:9px;color:var(--text-muted)">NEXT</div>
        <div style="font-size:12px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ntDisp.title)}</div>
      </div>
      <div class="qp-art" style="width:38px;height:38px">${artHtml(nt.thumbnail_url, ntDisp.title, false)}</div>
    ` : "";
    $("stage-next-card").onclick = () => isSpotifyMode() ? spNext() : invoke("next_track");

    renderStageDrawers();
    syncStageImmersionUi();
  }

  function getInterpolatedPosSec() {
    if (!state) return 0;
    if (isSpotifyMode()) return Math.max(0, spPos + lyricSyncOffsetSec);
    let pos = Number(state.position_sec) || 0;
    if (state.is_playing && lastTickPerfMs > 0) {
      const elapsed = Math.min(2.0, Math.max(0, (performance.now() - lastTickPerfMs) / 1000));
      pos += elapsed;
    }
    return Math.max(0, pos + lyricSyncOffsetSec);
  }

  function startRecursiveLyricSync() {
    if (lyricSyncTimer) return;
    const loop = () => {
      if (!stageOpen) {
        lyricSyncTimer = null;
        return;
      }
      if (state?.is_playing) {
        updateActiveLyric(false);
        const now = performance.now();
        if (
          (!state.lyrics?.lines?.length || !state.lyrics?.is_synced) &&
          now - lastAutoLyricCheckMs > 30000
        ) {
          lastAutoLyricCheckMs = now;
          invoke("resync_lyrics").catch(() => {});
        }
      }
      lyricSyncTimer = setTimeout(loop, 110);
    };
    lyricSyncTimer = setTimeout(loop, 110);
  }

  function stopRecursiveLyricSync() {
    if (lyricSyncTimer) {
      clearTimeout(lyricSyncTimer);
      lyricSyncTimer = null;
    }
  }

  function updateActiveLyric(forceScroll = false) {
    if (!stageOpen || !state?.lyrics?.lines?.length) return;
    const nowMs = performance.now();
    if (!forceScroll && nowMs - lastStageFrameMs < 16.6) return; // Hard 60 FPS cap
    lastStageFrameMs = nowMs;

    const effectivePos = getInterpolatedPosSec();
    const lines = state.lyrics.lines;
    let activeIdx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (effectivePos >= lines[i][0]) activeIdx = i;
    }
    if (!forceScroll && activeIdx === lastActiveLyricIdx) return;
    lastActiveLyricIdx = activeIdx;

    const listEl = $("stage-lyrics-list");
    const nodes = listEl.querySelectorAll(".lyric-line");
    nodes.forEach((node, i) => {
      node.classList.toggle("active", i === activeIdx);
      node.classList.toggle("glow", i === activeIdx && !!state.lyric_glow);
      node.classList.toggle("past", i < activeIdx);
    });
    const activeNode = nodes[activeIdx];
    if (activeNode) {
      const targetTop = Math.max(
        0,
        activeNode.offsetTop - listEl.clientHeight / 2 + activeNode.clientHeight / 2
      );
      listEl.scrollTo({ top: targetTop, behavior: forceScroll ? "auto" : "smooth" });
    }
    if (stageImmersion && stageImmersionCaption) {
      updateImmersionCaptionText(lines[activeIdx]?.[1] || "");
    }
  }

  function renderStageDrawers() {
    $("stage-drawer-options").classList.toggle("hidden", stageDrawer !== "options");
    $("stage-drawer-history").classList.toggle("hidden", stageDrawer !== "history");
    $("stage-drawer-upnext").classList.toggle("hidden", stageDrawer !== "upnext");

    if (stageDrawer === "options") {
      $("stage-drawer-options").innerHTML = `
        <h4 style="margin-bottom:10px">Lyrics Options</h4>
        <div style="margin-bottom:14px">
          <div style="display:flex;align-items:baseline;justify-content:space-between;margin-bottom:7px">
            <span style="font-size:12px;color:var(--text-muted);font-weight:600">Color Palette &amp; Theme</span>
            <span style="font-size:10.5px;color:var(--text-muted)">A–Z</span>
          </div>
          <div class="stage-theme-grid">
            ${THEMES_CATALOG.map((m) => `
              <button class="stage-theme-card ${state.theme_mode === m.id ? "active" : ""}" data-st-theme="${m.id}" title="${esc(m.label)} — ${esc(m.mood)}">
                <span class="stage-theme-swatches" aria-hidden="true">
                  <span class="stage-theme-dot" style="background:${m.swatches[0]}"></span>
                  <span class="stage-theme-dot" style="background:${m.swatches[1]}"></span>
                  <span class="stage-theme-dot accent" style="background:${m.swatches[2]}"></span>
                </span>
                <span class="stage-theme-name">${esc(m.label)}</span>
              </button>
            `).join("")}
          </div>
        </div>
        <div style="margin-bottom:10px">
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">Backdrop</div>
          <div class="chip-row">
            ${["Blur", "Pulse", "Minimal"].map((e) => `<button class="pill-btn ${state.stage_effect === e ? "active" : ""}" data-st-eff="${e}">${e}</button>`).join("")}
          </div>
        </div>
        <label style="display:flex;gap:8px;align-items:center;margin:10px 0;cursor:pointer">
          <input type="checkbox" id="st-glow" ${state.lyric_glow ? "checked" : ""} /> Subtle Lyric Glow
        </label>
        <div style="margin-bottom:10px">
          <div style="font-size:12px;color:var(--text-muted)">Text Size (${Math.round(state.lyric_font_size)}px)</div>
          <input type="range" id="st-fs" min="18" max="42" value="${state.lyric_font_size}" style="width:100%" />
        </div>
        <div>
          <div style="font-size:12px;color:var(--text-muted);margin-bottom:6px">Lyric Timing Offset (${lyricSyncOffsetSec >= 0 ? "+" : ""}${lyricSyncOffsetSec.toFixed(1)}s)</div>
          <div class="chip-row">
            <button class="pill-btn" id="st-off-minus">-0.5s</button>
            <button class="pill-btn" id="st-off-reset">0.0s</button>
            <button class="pill-btn" id="st-off-plus">+0.5s</button>
          </div>
        </div>
      `;
      $("stage-drawer-options").querySelectorAll("[data-st-theme]").forEach((b) => {
        b.onclick = () => {
          const chosen = b.dataset.stTheme;
          recordRetroThemeVisit(chosen, true);
          invoke("update_settings", { patch: { theme_mode: chosen } });
        };
      });
      $("stage-drawer-options").querySelectorAll("[data-st-eff]").forEach((b) => {
        b.onclick = () => invoke("update_settings", { patch: { stage_effect: b.dataset.stEff } });
      });
      $("st-glow").onchange = (e) => invoke("update_settings", { patch: { lyric_glow: e.target.checked } });
      $("st-fs").oninput = (e) => invoke("update_settings", { patch: { lyric_font_size: Number(e.target.value) } });
      $("st-off-minus").onclick = () => { lyricSyncOffsetSec = Math.round((lyricSyncOffsetSec - 0.5) * 10) / 10; updateActiveLyric(true); renderStageDrawers(); };
      $("st-off-reset").onclick = () => { lyricSyncOffsetSec = 0; updateActiveLyric(true); renderStageDrawers(); };
      $("st-off-plus").onclick = () => { lyricSyncOffsetSec = Math.round((lyricSyncOffsetSec + 0.5) * 10) / 10; updateActiveLyric(true); renderStageDrawers(); };
    } else if (stageDrawer === "history") {
      const recent = [...state.scrobbles].reverse().slice(0, 20);
      $("stage-drawer-history").innerHTML = `
        <h4 style="margin-bottom:10px">Listening History</h4>
        ${recent.map((s, i) => `
          <div class="drawer-row" data-hist-idx="${i}">
            <div class="qp-art" style="width:34px;height:34px">${artHtml(s.thumbnail_url, s.title, false)}</div>
            <div style="min-width:0">
              <div style="font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(s.title)}</div>
              <div style="font-size:11px;color:var(--text-muted)">${esc(s.artist)}</div>
            </div>
          </div>
        `).join("") || `<p style="color:var(--text-muted);font-size:12px">No listening history yet.</p>`}
      `;
      $("stage-drawer-history").querySelectorAll("[data-hist-idx]").forEach((row) => {
        row.onclick = () => {
          const s = recent[Number(row.dataset.histIdx)];
          if (s) {
            stageDrawer = null;
            invoke("play_or_inject_track", {
              track: {
                id: s.video_id || s.title,
                video_id: s.video_id || "",
                title: s.title,
                artist: s.artist,
                album: s.album || "",
                genre: (s.genres && s.genres[0]) || "YouTube Music",
                thumbnail_url: s.thumbnail_url || "",
                duration_sec: 210,
                lyrics: []
              }
            });
          }
        };
      });
    } else if (stageDrawer === "upnext") {
      const len = state.tracks.length;
      const items = [];
      for (let i = 1; i <= Math.min(len - 1, 10); i++) {
        items.push({ offset: i, idx: (state.current_idx + i) % len, t: state.tracks[(state.current_idx + i) % len] });
      }
      $("stage-drawer-upnext").innerHTML = `
        <h4 style="margin-bottom:10px">Up Next (Next 10)</h4>
        ${items.map(({ offset, idx, t }) => `
          <div class="drawer-row" data-up-idx="${idx}">
            <div class="qp-art" style="width:34px;height:34px">${artHtml(t.thumbnail_url, t.title, false)}</div>
            <div style="min-width:0">
              <div style="font-size:12.5px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${offset}. ${esc(t.title)}</div>
              <div style="font-size:11px;color:var(--text-muted)">${esc(t.artist)}</div>
            </div>
          </div>
        `).join("") || `<p style="color:var(--text-muted);font-size:12px">No upcoming tracks.</p>`}
      `;
      $("stage-drawer-upnext").querySelectorAll("[data-up-idx]").forEach((row) => {
        row.onclick = () => {
          stageDrawer = null;
          invoke("select_track", { idx: Number(row.dataset.upIdx) });
        };
      });
    }
  }

  function formatMarkdownInline(text) {
    let s = esc(text);
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    return s;
  }

  function renderMarkdownBlockHtml(rawMd) {
    const lines = String(rawMd || "").split(/\r?\n/);
    let html = "";
    let inList = false;
    for (const raw of lines) {
      const line = raw.trim();
      if (!line || line === "---") continue;
      if (line.startsWith("## ")) {
        if (inList) { html += "</ul>"; inList = false; }
        html += `<div style="font-weight:700;font-size:13px;margin:4px 0 6px;color:var(--text)">${esc(line.slice(3))}</div>`;
      } else if (line.startsWith("### ")) {
        if (inList) { html += "</ul>"; inList = false; }
        html += `<div style="font-weight:600;font-size:12.5px;margin:6px 0 4px;color:var(--accent)">${esc(line.slice(4))}</div>`;
      } else if (line.startsWith("- ") || line.startsWith("* ")) {
        if (!inList) { html += "<ul>"; inList = true; }
        html += `<li>${formatMarkdownInline(line.slice(2))}</li>`;
      } else {
        if (inList) { html += "</ul>"; inList = false; }
        html += `<p style="margin:4px 0;color:var(--text-muted)">${formatMarkdownInline(line)}</p>`;
      }
    }
    if (inList) html += "</ul>";
    return html;
  }

  function openReleaseNotesModal(markSeenOnClose = true) {
    const rn = state?.release_notes || {};
    const curVer = rn.current_version || state?.version || "0.5.64";
    const sections = (Array.isArray(rn.sections) && rn.sections.length)
      ? rn.sections
      : [
          {
            version: curVer,
            header: `[v${curVer}] — Latest Release`,
            lines: [
              "### Artist Orbit Navigation & Match Radial Spread, Top-Left Nav & Page Refresh, Explore Dropdown & Iceberg Cleanup",
              "- **Fixed Artist Orbit Clicking, Colored Links & Genre Compass:** Clicking orbiting artists highlights them, draws colored gradient paths, updates match %, and supports hopping further out; clicking corner genre circles jumps directly toward that genre.",
              "- **Dynamic Match-Distance Positioning & Dashed Concentric Rings:** Restored three subtle dashed reference rings while positioning artist bubbles dynamically by match percentage.",
              "- **Top-Left Nav & Page-Specific Refresh:** Moved Back, Forward, and Refresh beside the FREQ logo and scoped Refresh to reload only the active page.",
              "- **Explore Sidebar Dropdown & Iceberg Polish:** Turned Explore into a dropdown revealing Artist Orbit and Genre Iceberg, and removed light/glow halos around the sea monster and skeleton.",
            ],
          },
        ];
    releaseNotesShown = true;

    const upgradeLabel = rn.previous_version && rn.previous_version !== curVer
      ? `Updated from v${rn.previous_version} → v${curVer}`
      : `FREQ v${curVer}`;

    const sectionsHtml = sections.map((sec) => {
      let bodyHtml = "";
      let inList = false;
      for (const rawLine of (sec.lines || [])) {
        if (rawLine.startsWith("### ")) {
          if (inList) { bodyHtml += "</ul>"; inList = false; }
          bodyHtml += `<div class="rn-subhead">${esc(rawLine.slice(4))}</div>`;
        } else if (rawLine.startsWith("* ") || rawLine.startsWith("- ")) {
          if (!inList) { bodyHtml += `<ul class="rn-list">`; inList = true; }
          bodyHtml += `<li>${formatMarkdownInline(rawLine.slice(2))}</li>`;
        } else {
          if (inList) { bodyHtml += "</ul>"; inList = false; }
          bodyHtml += `<p style="font-size:13px;color:var(--text-muted);margin:4px 0">${formatMarkdownInline(rawLine)}</p>`;
        }
      }
      if (inList) bodyHtml += "</ul>";
      return `
        <div class="rn-section">
          <div class="rn-section-title">${esc(sec.header)}</div>
          ${bodyHtml}
        </div>
      `;
    }).join("");

    closeActiveModal();
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    if (!card || !backdrop) return;
    card.style.maxWidth = "640px";
    card.innerHTML = `
      <div class="modal-header">
        <div>
          <h2 style="margin:0">What's New in FREQ</h2>
          <div class="rn-header-meta">
            <span class="rn-badge">${esc(upgradeLabel)}</span>
            <span style="font-size:12px;color:var(--text-muted)">Here's what's new and improved in this update</span>
          </div>
        </div>
        <button class="icon-btn" id="rn-close-x" aria-label="Close">✕</button>
      </div>
      <div class="rn-scroll">${sectionsHtml}</div>
      <div class="modal-actions" style="margin-top:16px;justify-content:flex-end">
        <button class="btn-primary" id="rn-got-it">Got It</button>
      </div>
    `;
    backdrop.classList.remove("hidden");

    const onBackdropClick = (e) => {
      if (e.target === backdrop) closeActiveModal();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") closeActiveModal();
    };
    const cleanup = () => {
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKeyDown);
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
      if (markSeenOnClose && rn.should_prompt && invoke) {
        Promise.resolve(invoke("dismiss_release_notes")).catch(() => {});
      }
    };
    activeModalCleanup = cleanup;
    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onKeyDown);
    $("rn-close-x").onclick = closeActiveModal;
    $("rn-got-it").onclick = closeActiveModal;
  }

  function openUnmatchedImportModal(playlistTitle, unmatchedTracks, matchedCount = 0) {
    const items = Array.isArray(unmatchedTracks) ? unmatchedTracks : [];
    if (!items.length) return;

    closeActiveModal();
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    if (!card || !backdrop) return;
    card.style.maxWidth = "620px";

    const rowsHtml = items.map((item, idx) => {
      const title = item.title || "Untitled Track";
      const rawArtist = item.artist || "Unknown Artist";
      const verArtist = (item.verified_artist || rawArtist || "").trim();
      const canOpenArtist = Boolean(verArtist && verArtist.toLowerCase() !== "unknown artist");
      return `
        <div class="unmatched-import-row">
          <div class="unmatched-import-meta">
            <div class="unmatched-import-title" title="${esc(title)}">${idx + 1}. ${esc(title)}</div>
            <div class="unmatched-import-sub" title="${esc(rawArtist)}">${esc(rawArtist)}</div>
          </div>
          ${canOpenArtist ? `
            <button
              type="button"
              class="unmatched-artist-link"
              data-unmatched-artist="${esc(verArtist)}"
              data-unmatched-title="${esc(title)}"
              title="Open ${esc(verArtist)}'s verified artist profile &amp; discography"
            >View ${esc(verArtist)} →</button>
          ` : ""}
        </div>
      `;
    }).join("");

    card.innerHTML = `
      <div class="modal-header">
        <div>
          <h2 style="margin:0">Unmatched Songs from Import</h2>
          <div class="rn-header-meta">
            <span class="rn-badge">${esc(playlistTitle || "Imported Playlist")}</span>
            <span style="font-size:12px;color:var(--text-muted)">
              ${matchedCount > 0 ? `${matchedCount} matched · ` : ""}${items.length} ${items.length === 1 ? "song" : "songs"} could not be verified automatically
            </span>
          </div>
        </div>
        <button class="icon-btn" id="unm-close-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:12.5px;color:var(--text-muted);margin:6px 0 10px;line-height:1.5">
        FREQ skipped unverified uploads so cover or karaoke clones weren't added to your playlist. Click any artist below to jump straight to their verified discography profile:
      </p>
      <div class="unmatched-import-list">${rowsHtml}</div>
      <div class="modal-actions" style="justify-content:flex-end">
        <button type="button" class="btn-primary" id="unm-done-btn">Done</button>
      </div>
    `;
    backdrop.classList.remove("hidden");

    const onBackdropClick = (e) => {
      if (e.target === backdrop) closeActiveModal();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") closeActiveModal();
    };
    activeModalCleanup = () => {
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKeyDown);
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
    };
    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onKeyDown);
    $("unm-close-x").onclick = closeActiveModal;
    $("unm-done-btn").onclick = closeActiveModal;

    card.querySelectorAll("[data-unmatched-artist]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const artistName = btn.dataset.unmatchedArtist || "";
        const trackTitle = btn.dataset.unmatchedTitle || "";
        closeActiveModal();
        if (typeof closeLauncher === "function") closeLauncher();
        if (artistName) {
          openArtistInfo(artistName, { tab: activeTab || "library", reopenStage: false }, trackTitle);
        }
      });
    });
  }

  function openPlaylistImportModal(initialSource = "Csv") {
    let activeSource = initialSource || "Csv";
    importPreviewData = null;
    let loadedFileNames = [];
    let tasteSeeded = false;
    let playlistSaved = false;
    let batchSize = 50;
    let priorityFocus = "";

    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    card.style.maxWidth = "680px";

    const closeImp = () => {
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
    };

    const getPrioritizedTracks = (tracks) => {
      const tokens = priorityFocus
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean);
      if (!tokens.length) return { ordered: tracks, priorityCount: 0 };
      const pref = [];
      const rest = [];
      for (const t of tracks) {
        const a = (t.artist || "").toLowerCase();
        const g = (t.genre || "").toLowerCase();
        const ti = (t.title || "").toLowerCase();
        if (tokens.some((tok) => a.includes(tok) || g.includes(tok) || ti.includes(tok))) {
          pref.push(t);
        } else {
          rest.push(t);
        }
      }
      return { ordered: [...pref, ...rest], priorityCount: pref.length };
    };

    const renderModalBody = () => {
      const isCsv = activeSource === "Csv";
      const isSpotify = activeSource === "Spotify";
      const isApple = activeSource === "AppleMusic";
      const isLastfm = activeSource === "LastFm";

      const placeholder = isSpotify
        ? "https://open.spotify.com/playlist/..."
        : isApple
          ? "https://music.apple.com/us/playlist/..."
          : "Last.fm username or https://www.last.fm/user/...";
      const fieldLabel = isSpotify
        ? "Public Spotify Playlist URL"
        : isApple
          ? "Public Apple Music Playlist URL"
          : "Last.fm Username or Profile URL";

      const rawTracks = importPreviewData?.tracks || [];
      const totalParsed = rawTracks.length;
      const { ordered, priorityCount } = getPrioritizedTracks(rawTracks);
      const firstWaveCount = Math.min(totalParsed, batchSize);
      const deferredCount = Math.max(0, totalParsed - firstWaveCount);
      const isLargeLibrary = deferredCount > 0;

      const selectedTokens = new Set(
        priorityFocus.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean)
      );

      const batchAlertHtml = isLargeLibrary ? `
        <div class="imp-batch-alert">
          <strong>Large Discography Detected — Smart Background Batching Enabled</strong>
          Due to <u>YouTube's daily playlist limits</u> (not a FREQ restriction), we'll import your top <strong>${firstWaveCount} songs right now</strong> and <strong>silently batch the remaining ${deferredCount} songs in the background over time</strong>—no action required. Pick a favorite artist or genre below to make sure what matters most to you lands in Batch 1 first.
        </div>
      ` : "";

      const topArtistsHtml = importPreviewData?.top_artists?.length ? `
        <div style="margin:8px 0 10px">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <strong style="font-size:12.5px">Start With Your Favorite Artist or Genre (click to prioritize)</strong>
            <button id="imp-btn-seed-taste" class="${tasteSeeded ? "btn-primary" : "btn-secondary"}" style="height:28px;padding:0 11px;font-size:11.5px" ${tasteSeeded ? "disabled" : ""}>
              ${tasteSeeded ? "✓ Taste Seeded" : "Seed My Taste & Build Home Mixes"}
            </button>
          </div>
          <div class="imp-artist-chips">
            ${importPreviewData.top_artists.map((a) => {
              const isSel = selectedTokens.has(a.artist.toLowerCase());
              return `<button type="button" class="imp-artist-chip clickable ${isSel ? "selected" : ""}" data-prio-artist="${esc(a.artist)}">${esc(a.artist)} <span>${a.score > a.appearances ? `${a.score} plays` : `${a.appearances}×`}</span></button>`;
            }).join("")}
          </div>
          <div class="imp-field" style="margin-bottom:6px">
            <label for="imp-prio-input">Priority Artist or Genre Focus (optional — comma-separated)</label>
            <input id="imp-prio-input" class="imp-input" type="text" value="${esc(priorityFocus)}" placeholder="e.g. The Midnight, Structures, Synthwave, Metalcore..." />
          </div>
        </div>
      ` : "";

      const previewHtml = importPreviewData ? `
        <div style="margin-top:8px;padding-top:10px;border-top:1px solid var(--border)">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px;gap:8px;flex-wrap:wrap">
            <strong style="font-size:12.5px">${esc(importPreviewData.note)}</strong>
            <span style="font-size:11.5px;color:var(--text-muted)">
              Batch 1: ${firstWaveCount} tracks${deferredCount > 0 ? ` • +${deferredCount} silent` : ""}${priorityCount > 0 ? ` • ${priorityCount} prioritized` : ""}
            </span>
          </div>
          ${batchAlertHtml}
          ${topArtistsHtml}
          <div class="imp-preview-list" style="max-height:145px">
            ${ordered.slice(0, Math.min(ordered.length, 60)).map((t, i) => `
              <div class="imp-preview-row ${i < priorityCount ? "prioritized" : ""}">
                <span>${i + 1}. <strong>${esc(t.title)}</strong></span>
                <span style="color:var(--text-muted)">${esc(t.artist)}${t.play_count > 1 ? ` • ${t.play_count}×` : ""}</span>
              </div>
            `).join("")}
          </div>
          <div style="display:grid;grid-template-columns:1fr 125px 110px;gap:8px">
            <div class="imp-field" style="margin-bottom:0">
              <label for="imp-pl-title">New YouTube Playlist Name</label>
              <input id="imp-pl-title" class="imp-input" type="text" value="${esc(importPreviewData.suggested_title)}" />
            </div>
            <div class="imp-field" style="margin-bottom:0">
              <label for="imp-pl-limit">Batch 1 Size</label>
              <select id="imp-pl-limit" class="imp-select">
                <option value="25" ${batchSize === 25 ? "selected" : ""}>25 now</option>
                <option value="50" ${batchSize === 50 ? "selected" : ""}>50 now</option>
                <option value="100" ${batchSize === 100 ? "selected" : ""}>100 now</option>
              </select>
            </div>
            <div class="imp-field" style="margin-bottom:0">
              <label for="imp-pl-privacy">Visibility</label>
              <select id="imp-pl-privacy" class="imp-select">
                <option value="private" selected>Private</option>
                <option value="unlisted">Unlisted</option>
                <option value="public">Public</option>
              </select>
            </div>
          </div>
          <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-muted);margin-top:8px;cursor:pointer">
            <input type="checkbox" id="imp-chk-seed" checked />
            <span>Also use these top artists to personalize my FREQ Home mixes</span>
          </label>
        </div>
      ` : "";

      const readyToContinue = tasteSeeded || playlistSaved;

      card.innerHTML = `
        <div class="modal-header" style="flex-shrink:0">
          <div>
            <h2 style="margin:0;font-size:18px">Import Playlists &amp; Analyze Taste</h2>
            <p style="font-size:12px;color:var(--text-muted);margin-top:3px">Upload CSV exports to rank favorite artists, prioritize what imports first, and save playlists to YouTube.</p>
          </div>
          <button class="icon-btn" id="imp-close-x" aria-label="Close">✕</button>
        </div>

        <div class="imp-scroll-body">
          <div class="imp-tabs" style="margin:4px 0 10px">
            <button class="imp-tab ${isCsv ? "active" : ""}" data-imp-src="Csv">CSV Import</button>
            <button class="imp-tab ${isSpotify ? "active" : ""}" data-imp-src="Spotify">Spotify URL</button>
            <button class="imp-tab ${isApple ? "active" : ""}" data-imp-src="AppleMusic">Apple Music URL</button>
            <button class="imp-tab ${isLastfm ? "active" : ""}" data-imp-src="LastFm">Last.fm Profile</button>
          </div>

          ${isCsv ? `
            <div class="imp-dropzone compact">
              <strong style="font-size:13px">Select One or Multiple .CSV Files</strong>
              <p>Exportify (Spotify), Apple Music CSV, Last.fm scrobble CSV, or plain "Artist - Song" lists.</p>
              <input id="imp-file" type="file" accept=".csv,.txt" multiple style="font-size:12px;color:var(--text)" />
              ${loadedFileNames.length ? `<div style="font-size:11.5px;color:var(--accent);margin-top:6px">Loaded: ${esc(loadedFileNames.join(", "))}</div>` : ""}
            </div>
            ${!importPreviewData ? `
              <div class="imp-field" style="margin-bottom:6px">
                <label for="imp-raw">Or paste CSV / "Artist - Song" lines directly</label>
                <textarea id="imp-raw" class="imp-textarea" style="min-height:58px" placeholder="Track Name,Artist Name(s),Play Count&#10;Days of Thunder,The Midnight,42"></textarea>
              </div>
            ` : ""}
          ` : `
            <div class="imp-field">
              <label for="imp-input">${fieldLabel}</label>
              <input id="imp-input" class="imp-input" type="text" placeholder="${placeholder}" />
            </div>
            ${isLastfm ? `
              <div class="imp-field">
                <label for="imp-lfm-mode">Last.fm Track Source</label>
                <select id="imp-lfm-mode" class="imp-select">
                  <option value="top_overall">Top Tracks (All Time)</option>
                  <option value="top_12month">Top Tracks (Last 12 Months)</option>
                  <option value="top_1month">Top Tracks (Last 30 Days)</option>
                  <option value="top_7day">Top Tracks (Last 7 Days)</option>
                  <option value="loved">Loved Tracks</option>
                  <option value="recent">Recent Tracks</option>
                </select>
              </div>
            ` : `
              <div class="imp-field">
                <label for="imp-raw">Optional: Upload a .csv/.txt file instead</label>
                <input id="imp-file" type="file" accept=".csv,.txt" multiple style="font-size:12px;color:var(--text-muted)" />
              </div>
            `}
          `}

          <div id="imp-status-box" class="imp-progress-wrap ${importInFlight || playlistSaved ? "" : "hidden"}">
            <div id="imp-status-msg" style="font-size:12px;font-weight:600">${playlistSaved ? "Batch 1 saved to your YouTube account!" : "Preparing import..."}</div>
            <div class="imp-progress-bar"><div id="imp-progress-fill" class="imp-progress-fill" style="width:${playlistSaved ? "100%" : "0%"}"></div></div>
            <div id="imp-status-sub" style="font-size:11.5px;color:var(--text-muted)"></div>
          </div>

          ${previewHtml}
        </div>

        <div class="imp-footer">
          <div class="imp-footer-left">
            ${!importPreviewData ? `<button id="imp-btn-preview" class="btn-secondary">${isCsv ? "Analyze CSV" : "Load &amp; Preview"}</button>` : ""}
            ${importPreviewData ? `<button id="imp-btn-create" class="${readyToContinue ? "btn-secondary" : "btn-primary"}" ${importInFlight ? "disabled" : ""}>${playlistSaved ? "Create Another Playlist" : (isLargeLibrary ? `Start Batch 1 (${firstWaveCount}) & Queue Rest` : "Create Playlist on YouTube")}</button>` : ""}
          </div>
          <div class="imp-footer-right">
            <button id="imp-btn-continue" class="${readyToContinue ? "btn-primary" : "btn-secondary"}">${readyToContinue ? "Continue to FREQ →" : "Close"}</button>
          </div>
        </div>
      `;

      $("imp-close-x").onclick = closeImp;
      $("imp-btn-continue").onclick = closeImp;

      card.querySelectorAll("[data-imp-src]").forEach((btn) => {
        btn.onclick = () => {
          activeSource = btn.dataset.impSrc;
          importPreviewData = null;
          loadedFileNames = [];
          tasteSeeded = false;
          playlistSaved = false;
          priorityFocus = "";
          renderModalBody();
        };
      });

      card.querySelectorAll("[data-prio-artist]").forEach((btn) => {
        btn.onclick = () => {
          const name = btn.dataset.prioArtist;
          const parts = priorityFocus.split(",").map((s) => s.trim()).filter(Boolean);
          const idx = parts.findIndex((p) => p.toLowerCase() === name.toLowerCase());
          if (idx >= 0) {
            parts.splice(idx, 1);
          } else {
            parts.push(name);
          }
          priorityFocus = parts.join(", ");
          renderModalBody();
        };
      });

      const prioInput = $("imp-prio-input");
      if (prioInput) {
        prioInput.addEventListener("change", () => {
          priorityFocus = prioInput.value.trim();
          renderModalBody();
        });
      }

      const limitSel = $("imp-pl-limit");
      if (limitSel) {
        limitSel.onchange = () => {
          batchSize = Number(limitSel.value) || 50;
          renderModalBody();
        };
      }

      const runPreview = async (rawOverride = null) => {
        const inputVal = $("imp-input")?.value?.trim() || "";
        const modeVal = $("imp-lfm-mode")?.value || "top_overall";
        const rawVal = rawOverride !== null ? rawOverride : ($("imp-raw")?.value || "");
        if (!inputVal && !rawVal.trim()) {
          showToast(isCsv ? "Select one or more .csv files or paste track data first." : "Enter a playlist URL, Last.fm username, or upload a CSV first.", true);
          return;
        }
        const previewBtn = $("imp-btn-preview");
        if (previewBtn) {
          previewBtn.disabled = true;
          previewBtn.textContent = "Analyzing...";
        }
        try {
          importPreviewData = await invoke("preview_playlist_import", {
            source: activeSource,
            input: inputVal,
            mode: modeVal,
            rawText: rawVal
          });
          tasteSeeded = false;
          playlistSaved = false;
          priorityFocus = "";
          renderModalBody();
        } catch (err) {
          showToast(String(err), true);
          if (previewBtn) {
            previewBtn.disabled = false;
            previewBtn.textContent = isCsv ? "Analyze CSV" : "Load & Preview";
          }
        }
      };

      const fileInput = $("imp-file");
      if (fileInput) {
        fileInput.onchange = async (e) => {
          const files = Array.from(e.target.files || []);
          if (!files.length) return;
          loadedFileNames = files.map((f) => f.name);
          const chunks = [];
          for (const f of files) {
            chunks.push(`--- FILE: ${f.name} ---\n${await f.text()}`);
          }
          const combined = chunks.join("\n");
          const ta = $("imp-raw");
          if (ta) ta.value = combined;
          await runPreview(combined);
        };
      }

      const prevBtn = $("imp-btn-preview");
      if (prevBtn) prevBtn.onclick = () => runPreview();

      const seedBtn = $("imp-btn-seed-taste");
      if (seedBtn && importPreviewData?.top_artists?.length) {
        seedBtn.onclick = async () => {
          seedBtn.disabled = true;
          seedBtn.textContent = "Seeding Taste...";
          try {
            await invoke("apply_imported_taste", { topArtists: importPreviewData.top_artists });
            tasteSeeded = true;
            renderModalBody();
          } catch (err) {
            showToast(String(err), true);
            seedBtn.disabled = false;
            seedBtn.textContent = "Seed My Taste & Build Home Mixes";
          }
        };
      }

      const createBtn = $("imp-btn-create");
      if (createBtn && importPreviewData) {
        createBtn.onclick = async () => {
          if (!state?.signed_in) {
            showToast("Connect your YouTube Google account first to save playlists.", true);
            openAccountModal();
            return;
          }
          const livePrio = $("imp-prio-input")?.value?.trim() ?? priorityFocus;
          priorityFocus = livePrio;
          const plTitle = $("imp-pl-title")?.value?.trim() || importPreviewData.suggested_title;
          const plPrivacy = $("imp-pl-privacy")?.value || "private";
          const alsoSeed = !!$("imp-chk-seed")?.checked;
          if (alsoSeed && !tasteSeeded && importPreviewData.top_artists?.length) {
            tasteSeeded = true;
            Promise.resolve(invoke("apply_imported_taste", { topArtists: importPreviewData.top_artists })).catch(() => {});
          }
          importInFlight = true;
          createBtn.disabled = true;
          const box = $("imp-status-box");
          if (box) box.classList.remove("hidden");
          try {
            await invoke("execute_playlist_import", {
              playlistTitle: plTitle,
              privacy: plPrivacy,
              tracks: importPreviewData.tracks,
              priorityFocus: priorityFocus,
              batchSize: batchSize
            });
          } catch (err) {
            importInFlight = false;
            createBtn.disabled = false;
            showToast(String(err), true);
          }
        };
      }
    };

    backdrop.classList.remove("hidden");
    renderModalBody();
  }

  function openAccountModal() {
    const card = $("modal-card");
    card.style.maxWidth = "";
    card.classList.add("modal-card--connect");
    const oauthReady = state.yt_oauth_configured !== false;
    const showAdvOpen = !oauthReady;
    card.innerHTML = `
      <div class="modal-connect-head">
        <div>
          <h2>Connect Music Platforms</h2>
          <p class="modal-connect-sub">Sign-in is optional — FREQ plays music without an account. Connect to sync your library.</p>
        </div>
        <button type="button" id="m-close-x" class="modal-connect-x" aria-label="Close">✕</button>
      </div>

      <div class="modal-scroll-body">
        <div class="modal-section">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px">
            <strong>1. YouTube Music Library (Google OAuth)</strong>
            <span style="color:${state.signed_in ? "var(--green)" : "var(--text-muted)"};font-weight:600;font-size:12px">${state.signed_in ? "Connected" : "Optional"}</span>
          </div>

          <div class="connect-privacy-bar">
            <strong>Privacy first:</strong> Playlists &amp; likes only — stored locally on this PC. FREQ never reads contacts, comments, or uploads.
            <span style="opacity:0.85"> (Google labels playlist write access as &ldquo;Manage YouTube&rdquo;.)</span>
          </div>

          ${!oauthReady
            ? `<p style="font-size:12px;color:var(--text-muted);margin:0 0 10px">No Google OAuth client is bundled in this build. Use browser sign-in below or add your Desktop OAuth Client ID &amp; Secret under Advanced.</p>`
            : `<div class="connect-mode-row">
                <label class="connect-mode-opt">
                  <input type="radio" name="m-oauth-mode" id="m-oauth-rw" value="rw" checked />
                  <span><strong>Read &amp; Edit Playlists</strong><small>Sync library, create playlists, and like songs</small></span>
                </label>
                <label class="connect-mode-opt">
                  <input type="radio" name="m-oauth-mode" id="m-oauth-readonly" value="ro" />
                  <span><strong>Read-Only Library</strong><small>View &amp; play playlists only (no writes)</small></span>
                </label>
              </div>
              <label style="display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-muted);margin-bottom:10px;cursor:pointer">
                <input type="checkbox" id="m-oauth-email" ${state.email_scope_consented ? "checked" : ""} />
                <span><strong style="color:var(--text)">Include email address (Optional)</strong> — local Account Info display only.</span>
              </label>`}

          <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
            <button type="button" id="m-oauth" class="btn-primary">${!oauthReady
              ? "Sign in via YouTube Music Browser"
              : (state.signed_in ? "Reconnect Google" : "Continue to Google Sign-In")}</button>
            ${state.signed_in ? `<button type="button" id="m-signout" class="btn-secondary">Sign Out</button>` : ""}
          </div>

          <details class="connect-adv-details" ${showAdvOpen ? "open" : ""}>
            <summary>Advanced: Custom Google Desktop OAuth Client ${state.yt_oauth_embedded ? "(Build credentials active)" : "(Not embedded in build)"}</summary>
            <div class="connect-adv-grid">
              <input type="text" id="m-oauth-cid" placeholder="Google OAuth Client ID (.apps.googleusercontent.com)" autocomplete="off" />
              <input type="password" id="m-oauth-csec" placeholder="Google OAuth Client Secret" autocomplete="off" />
            </div>
            <div style="display:flex;gap:8px;align-items:center;margin-top:8px">
              <button type="button" id="m-save-oauth-creds" class="btn-secondary" style="height:30px;font-size:12px">Save Local OAuth Credentials</button>
              <span style="font-size:11px;color:var(--text-muted)">Stored locally on this PC only. Leave blank &amp; save to reset.</span>
            </div>
          </details>
        </div>

        <div class="connect-grid-2">
          <div class="modal-section">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                <strong>2. Ad-Free Audio Session</strong>
                <span style="color:${state.yt_session_connected ? "var(--green)" : "#fbbf24"};font-weight:600;font-size:11.5px">${state.yt_session_connected ? "Active" : "One-time"}</span>
              </div>
              <p style="font-size:12px;color:var(--text-muted);margin:0;line-height:1.45">Sign in once so YouTube Premium streams ad-free; hides automatically.</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" id="m-sess" class="btn-primary">${state.yt_session_connected ? "Re-open Login" : "Sign In"}</button>
              <button type="button" id="m-sess-done" class="btn-secondary">Mark Connected</button>
            </div>
          </div>

          <div class="modal-section">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px">
                <strong>3. Spotify Account</strong>
                <span class="platform-badge ${state.spotify_signed_in ? "live" : "dev"}">${state.spotify_signed_in ? "Connected" : "In Dev"}</span>
              </div>
              <p style="font-size:12px;color:var(--text-muted);margin:0;line-height:1.45">${state.spotify_signed_in
                ? `Signed in as ${esc(state.spotify_account || "Spotify Account")} in an isolated local session.`
                : "Sign in with your Spotify email &amp; 2FA in an isolated local view."}</p>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" id="m-open-spotify" class="btn-spotify">${state.spotify_signed_in ? "Manage Spotify" : "Sign in with Spotify"}</button>
            </div>
          </div>
        </div>
      </div>

      <div class="modal-connect-footer">
        <span style="font-size:11.5px;color:var(--text-muted)">All tokens stay strictly on your device.</span>
        <button type="button" id="m-close" class="btn-primary">OK</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");

    const closeToHome = () => {
      card.classList.remove("modal-card--connect");
      $("modal-backdrop").classList.add("hidden");
      invoke("update_settings", { patch: { onboarding_dismissed: true } });
      activeTab = "home";
      renderAll();
    };

    $("m-oauth").onclick = () => {
      const readOnly = !!$("m-oauth-readonly")?.checked;
      const includeEmail = !!$("m-oauth-email")?.checked;
      invoke("start_google_signin", { readOnly, includeEmail });
    };
    $("m-save-oauth-creds")?.addEventListener("click", async () => {
      const clientId = ($("m-oauth-cid")?.value || "").trim();
      const clientSecret = ($("m-oauth-csec")?.value || "").trim();
      await invoke("save_youtube_oauth_credentials", { clientId, clientSecret });
      openAccountModal();
    });
    $("m-signout")?.addEventListener("click", () => invoke("sign_out_google"));
    $("m-sess").onclick = () => invoke("open_session_login");
    $("m-sess-done").onclick = () => invoke("close_session_login");
    $("m-open-spotify")?.addEventListener("click", () => {
      card.classList.remove("modal-card--connect");
      openSpotifyModal({ fromLauncher: false });
    });
    $("m-close-x").onclick = closeToHome;
    $("m-close").onclick = closeToHome;
  }

  function openSpotifyModal(opts = {}) {
    const fromLauncher = !!opts.fromLauncher;
    const waitingForLogin = !!opts.waitingForLogin;
    const card = $("modal-card");
    card.classList.remove("modal-card--connect");
    const spSignedIn = !!state?.spotify_signed_in;
    const spConsentChecked = !!(opts.consented ?? state?.spotify_consent_accepted);

    card.style.maxWidth = "480px";
    card.innerHTML = `
      <div class="sp-modal-head" style="margin-bottom:18px">
        <div class="sp-modal-logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round">
            <path d="M5 9.5c4.5-1.5 10.5-1.2 14.5 1"/>
            <path d="M6.5 13.5c3.5-1.1 8.2-.9 11.5.8"/>
            <path d="M8 17.2c2.6-.7 6.1-.6 8.5.6"/>
          </svg>
        </div>
        <div style="flex:1;min-width:0">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <h2 style="font-size:19px;margin:0">Sign in to Spotify</h2>
            <span class="platform-badge ${spSignedIn ? "live" : "dev"}">${spSignedIn ? "Connected" : "In Development"}</span>
          </div>
          <p style="font-size:12.5px;color:var(--text-muted);margin:5px 0 0">Use your normal Spotify email and 2FA code.</p>
        </div>
      </div>

      ${spSignedIn ? `
        <div class="modal-section" style="padding:18px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:14px">
            <strong>Connected Session</strong>
            <span style="color:var(--green);font-weight:600;font-size:12px">Spotify Skin Active</span>
          </div>

          <div class="sp-acct-grid" style="margin-bottom:16px">
            <div class="sp-acct-tile">
              <div class="sp-acct-k">Account</div>
              <div class="sp-acct-v">${esc(state.spotify_account || "Spotify Account")}</div>
            </div>
            <div class="sp-acct-tile">
              <div class="sp-acct-k">Imported Playlists</div>
              <div class="sp-acct-v">${(state.spotify_playlists || []).length}</div>
            </div>
          </div>

          <p style="font-size:13px;color:var(--text-muted);margin:0 0 18px;line-height:1.65">
            Your Spotify space stays separate from YouTube Music, and your session remains strictly on this device.
          </p>

          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button type="button" id="sp-continue-app" class="btn-spotify">Open Spotify View</button>
            <button type="button" id="sp-switch-yt" class="btn-secondary">Switch to YouTube Music</button>
            <button type="button" id="sp-signout" class="btn-secondary">Sign Out</button>
          </div>
        </div>
      ` : `
        <div class="modal-section" style="padding:18px">
          <p style="font-size:13px;color:var(--text);margin:0 0 14px;line-height:1.65">
            You will sign in directly on Spotify's official login page using your email and 2FA code.
          </p>

          <p style="font-size:13px;color:var(--text-muted);margin:0 0 18px;line-height:1.65">
            FREQ opens an isolated Spotify view with the Spotify skin — nothing is pulled from YouTube Music.
          </p>

          <div class="sp-dev-banner" style="margin-bottom:18px;padding:12px 14px;line-height:1.65">
            <strong>Zero data collection.</strong> FREQ never sees, takes, or stores your email, password, or 2FA code.
          </div>

          <label style="display:flex;align-items:flex-start;gap:10px;font-size:12.5px;color:var(--text);margin-bottom:20px;cursor:pointer;line-height:1.6">
            <input type="checkbox" id="sp-session-consent" style="margin-top:3px" ${spConsentChecked ? "checked" : ""} />
            <span><strong>Privacy Acknowledgement (Required):</strong> I understand that FREQ does not collect or store my Spotify login information, and my session stays strictly on this PC.</span>
          </label>

          ${waitingForLogin ? `
            <div style="padding:12px 14px;border-radius:10px;border:1px solid rgba(29,185,84,0.35);background:rgba(29,185,84,0.08);margin-bottom:16px;font-size:12.5px;line-height:1.6">
              <strong style="color:#4ade80;display:block;margin-bottom:4px">Waiting for Spotify sign-in...</strong>
              <span style="color:var(--text-muted)">Finish entering your email and 2FA code in the Spotify window.</span>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button type="button" id="sp-finish-manual" class="btn-spotify">I've Signed In — Continue</button>
              <button type="button" id="sp-open-login" class="btn-secondary">Re-open Window</button>
            </div>
          ` : `
            <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
              <button type="button" id="sp-open-login" class="btn-spotify" ${spConsentChecked ? "" : "disabled"}>Sign in with Spotify</button>
              ${fromLauncher ? `<button type="button" id="sp-enter-anyway" class="btn-secondary">Enter Without Signing In</button>` : ""}
            </div>
          `}
        </div>
      `}

      <div style="display:flex;justify-content:flex-end;margin-top:16px">
        <button type="button" id="sp-modal-close" class="btn-secondary">Close</button>
      </div>
    `;

    $("modal-backdrop").classList.remove("hidden");

    const consentEl = $("sp-session-consent");
    const loginBtn = $("sp-open-login");
    consentEl?.addEventListener("change", () => {
      if (loginBtn) loginBtn.disabled = !consentEl.checked;
    });

    const launchLoginWindow = async () => {
      const consented = spSignedIn || !!$("sp-session-consent")?.checked;
      if (!consented) {
        showToast("Please check the Privacy Acknowledgement first.", true);
        return;
      }
      try {
        await invoke("open_spotify_login", { consented: true });
        openSpotifyModal({ fromLauncher, waitingForLogin: true, consented: true });
      } catch (err) {
        showToast(String(err), true);
      }
    };

    $("sp-open-login")?.addEventListener("click", launchLoginWindow);

    $("sp-finish-manual")?.addEventListener("click", async () => {
      try {
        await invoke("complete_spotify_login_manual");
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("sp-switch-yt")?.addEventListener("click", async () => {
      spStopPlayback();
      await invoke("set_active_platform", { platform: "YouTubeMusic" }).catch(() => {});
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
      activeTab = "home";
      renderAll();
    });

    $("sp-signout")?.addEventListener("click", async () => {
      spStopPlayback();
      await invoke("sign_out_spotify").catch((e) => showToast(String(e), true));
      setTimeout(() => openSpotifyModal({ fromLauncher }), 180);
    });

    const enterFreqSpotify = () => {
      invoke("set_active_platform", { platform: "Spotify" }).catch(() => {});
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
      closeLauncher();
      activeTab = "home";
      renderAll();
    };
    $("sp-continue-app")?.addEventListener("click", enterFreqSpotify);
    $("sp-enter-anyway")?.addEventListener("click", enterFreqSpotify);
    $("sp-modal-close")?.addEventListener("click", () => {
      if (waitingForLogin) {
        invoke("close_spotify_login").catch(() => {});
      }
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    });
  }

  function hidePlaylistContextMenu() {
    const menu = $("playlist-context-menu");
    if (menu) menu.classList.add("hidden");
  }

  function openPlaylistContextMenu(clientX, clientY, playlistId, playlistTitle) {
    const menu = $("playlist-context-menu");
    if (!menu) return;
    const folders = Array.isArray(state?.playlist_folders) ? state.playlist_folders : [];
    const currentFolder = folders.find((f) => (f.playlist_ids || []).includes(playlistId));
    const folderItemsHtml = folders.length
      ? `<div class="mb-sep"></div>` +
        folders.map((f) => `
          <button type="button" class="ctx-menu-item" data-ctx-move-folder="${esc(f.id)}">
            <span>${currentFolder?.id === f.id ? "✓ " : "↳ "}Move to ${esc(f.name)}</span>
          </button>
        `).join("") +
        (currentFolder ? `<button type="button" class="ctx-menu-item" data-ctx-move-folder=""><span>Remove from Folder</span></button>` : "")
      : "";
    menu.innerHTML = `
      <div class="ctx-menu-header">${esc(playlistTitle)}</div>
      <button type="button" class="ctx-menu-item" id="ctx-pl-edit">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>
        <span>Edit Playlist</span>
      </button>
      <button type="button" class="ctx-menu-item" id="ctx-pl-rename">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>
        <span>Rename Playlist</span>
      </button>
      <button type="button" class="ctx-menu-item" id="ctx-pl-play">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>
        <span>Play Playlist</span>
      </button>
      ${folderItemsHtml}
      <div class="mb-sep"></div>
      <button type="button" class="ctx-menu-item is-danger" id="ctx-pl-delete">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/></svg>
        <span>Delete Playlist</span>
      </button>
    `;
    menu.classList.remove("hidden");
    const menuW = 220;
    const menuH = 195 + folders.length * 36;
    const x = Math.min(window.innerWidth - menuW - 10, Math.max(8, clientX));
    const y = Math.min(window.innerHeight - menuH - 10, Math.max(8, clientY));
    menu.style.left = `${x}px`;
    menu.style.top = `${y}px`;

    $("ctx-pl-edit").onclick = () => {
      hidePlaylistContextMenu();
      openPlaylistView(playlistId, playlistTitle, activeTab === "collection" ? (collectionView?.returnTab || "library") : activeTab, true);
    };
    $("ctx-pl-rename").onclick = () => {
      hidePlaylistContextMenu();
      openRenamePlaylistModal(playlistId, playlistTitle, false);
    };
    $("ctx-pl-play").onclick = () => {
      hidePlaylistContextMenu();
      invoke("load_playlist_tracks", { playlistId, playlistTitle });
      activeTab = "library";
      renderAll();
    };
    $("ctx-pl-delete").onclick = () => {
      hidePlaylistContextMenu();
      openDeletePlaylistModal(playlistId, playlistTitle, false);
    };
    menu.querySelectorAll("[data-ctx-move-folder]").forEach((btn) => {
      btn.onclick = () => {
        hidePlaylistContextMenu();
        const targetFid = btn.dataset.ctxMoveFolder || null;
        invoke?.("assign_playlist_to_folder", { playlistId, folderId: targetFid });
      };
    });
  }

  function openRenamePlaylistModal(playlistId, currentTitle, isSpotify = false) {
    const card = $("modal-card");
    card.style.maxWidth = "440px";
    card.innerHTML = `
      <div class="modal-header" style="margin-bottom:10px">
        <h2 style="font-size:18px;margin:0">Rename Playlist</h2>
        <button class="icon-btn" id="m-ren-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">${isSpotify ? "Rename this imported Spotify playlist in FREQ." : "Update this playlist's name directly on your connected YouTube Music account."}</p>
      <div class="imp-field" style="margin-bottom:14px">
        <label for="m-ren-input">Playlist Name</label>
        <input id="m-ren-input" class="imp-input" type="text" value="${esc(currentTitle)}" maxlength="150" placeholder="Enter playlist name..." />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button id="m-ren-cancel" class="btn-secondary">Cancel</button>
        <button id="m-ren-save" class="btn-primary">Save Name</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");
    const input = $("m-ren-input");
    setTimeout(() => {
      input?.focus();
      input?.select();
    }, 30);

    const closeModal = () => {
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    };
    const submitRename = async () => {
      const nextName = (input?.value || "").trim();
      if (!nextName) {
        showToast("Playlist name cannot be empty.", true);
        input?.focus();
        return;
      }
      if (nextName === currentTitle.trim()) {
        closeModal();
        return;
      }
      const btn = $("m-ren-save");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Saving...";
      }
      try {
        await invoke(isSpotify ? "rename_spotify_playlist" : "rename_playlist", { playlistId, newTitle: nextName });
        closeModal();
      } catch (err) {
        showToast(String(err), true);
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Save Name";
        }
      }
    };

    $("m-ren-x").onclick = closeModal;
    $("m-ren-cancel").onclick = closeModal;
    $("m-ren-save").onclick = submitRename;
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitRename();
      } else if (e.key === "Escape") {
        e.preventDefault();
        closeModal();
      }
    });
  }

  function openDeletePlaylistModal(playlistId, playlistTitle, isSpotify = false) {
    const pid = String(playlistId || "").trim();
    if (!pid) return;
    const title = String(playlistTitle || "Playlist").trim();
    const card = $("modal-card");
    card.style.maxWidth = "440px";
    card.innerHTML = `
      <div class="modal-header" style="margin-bottom:10px">
        <h2 style="font-size:18px;margin:0">Delete Playlist</h2>
        <button class="icon-btn" id="m-del-pl-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:13px;color:var(--text-muted);line-height:1.5;margin-bottom:16px">
        Are you sure you want to delete <strong style="color:var(--text)">${esc(title)}</strong>?
        ${isSpotify
          ? "This removes the imported playlist from your FREQ Spotify library."
          : "This permanently deletes the playlist from your connected YouTube Music account and FREQ."}
      </p>
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button id="m-del-pl-cancel" class="btn-secondary">Cancel</button>
        <button id="m-del-pl-confirm" class="btn-danger-solid">Delete Playlist</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");

    const closeModal = () => {
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    };

    const confirmDelete = async () => {
      const btn = $("m-del-pl-confirm");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Deleting...";
      }
      try {
        await invoke(isSpotify ? "delete_spotify_playlist" : "delete_playlist", { playlistId: pid });
        delete collectionCache[`pl:${pid}`];
        closeModal();
        if (activeTab === "collection" && collectionView?.id === pid) {
          closeCollectionView();
        } else if (activeTab === "library") {
          renderLibrary();
        }
      } catch (err) {
        showToast(String(err || "Could not delete playlist."), true);
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Delete Playlist";
        }
      }
    };

    $("m-del-pl-x").onclick = closeModal;
    $("m-del-pl-cancel").onclick = closeModal;
    $("m-del-pl-confirm").onclick = confirmDelete;
    setTimeout(() => $("m-del-pl-cancel")?.focus(), 20);
  }

  function openPlaylistModal() {
    const t = currentTrack();
    if (!t) return;
    const card = $("modal-card");
    card.style.maxWidth = "500px";
    card.innerHTML = `
      <div class="modal-header" style="margin-bottom:4px">
        <h2 style="font-size:18px;margin:0">Save to YouTube Music</h2>
        <button class="icon-btn" id="m-pl-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:13px;color:var(--text-muted);margin-bottom:12px">${esc(cleanArtist(t.artist))} — ${esc(t.title)}</p>
      <button id="m-like-only" class="btn-primary" style="width:100%;margin-bottom:12px">Like Song Only (Liked Music)</button>

      <div class="pl-create-box">
        <div class="pl-create-label">+ Create New Playlist</div>
        <div class="pl-create-row">
          <input id="m-new-pl-name" class="imp-input" type="text" maxlength="150" placeholder="Name your new playlist..." />
          <select id="m-new-pl-privacy" class="imp-select" style="width:104px;flex-shrink:0" aria-label="Playlist visibility">
            <option value="private" selected>Private</option>
            <option value="unlisted">Unlisted</option>
            <option value="public">Public</option>
          </select>
        </div>
        <button id="m-new-pl-btn" class="btn-secondary" style="width:100%;margin-top:8px">Create Playlist &amp; Add Song</button>
      </div>

      <div class="pl-existing-label">Or add to an existing playlist</div>
      <div style="max-height:200px;overflow-y:auto;display:flex;flex-direction:column;gap:6px">
        ${state.playlists.map((pl) => `
          <button class="btn-secondary" style="text-align:left;width:100%" data-add-pl="${esc(pl.id)}" data-add-title="${esc(pl.title)}">
            ${esc(pl.title)} (${pl.item_count} tracks)
          </button>
        `).join("") || `<p style="color:var(--text-muted);font-size:12px">No playlists loaded yet.</p>`}
      </div>
      <div style="display:flex;justify-content:flex-end;margin-top:14px">
        <button id="m-pl-close" class="btn-secondary">Cancel</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");

    const closeModal = () => {
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    };

    $("m-like-only").onclick = () => {
      invoke("rate_current_track", { rating: "like" });
      closeModal();
    };

    const newPlInput = $("m-new-pl-name");
    const submitNewPlaylist = async () => {
      const title = (newPlInput?.value || "").trim();
      if (!title) {
        showToast("Enter a name for your new playlist.", true);
        newPlInput?.focus();
        return;
      }
      const privacy = $("m-new-pl-privacy")?.value || "private";
      const btn = $("m-new-pl-btn");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Creating...";
      }
      try {
        await invoke("create_playlist_with_current_track", {
          playlistTitle: title,
          privacy
        });
        closeModal();
      } catch (err) {
        showToast(String(err), true);
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Create Playlist & Add Song";
        }
      }
    };

    $("m-new-pl-btn").onclick = submitNewPlaylist;
    newPlInput?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        submitNewPlaylist();
      }
    });

    card.querySelectorAll("[data-add-pl]").forEach((btn) => {
      btn.onclick = () => {
        const pid = btn.dataset.addPl;
        if (pid) {
          delete collectionCache[`pl:${pid}`];
          delete collectionCache[`playlist:${pid}`];
        }
        invoke("add_current_to_playlist", { playlistId: pid, playlistTitle: btn.dataset.addTitle });
        closeModal();
      };
    });
    $("m-pl-x").onclick = closeModal;
    $("m-pl-close").onclick = closeModal;
  }

  function maskEmailForPrivacy(email) {
    const e = String(email || "").trim();
    const at = e.indexOf("@");
    if (at <= 1) return e ? "***" : "";
    return `${e.slice(0, 2)}${"*".repeat(Math.min(6, Math.max(2, at - 2)))}${e.slice(at)}`;
  }

  function openCreatePlaylistModal() {
    const t = currentTrack();
    const card = $("modal-card");
    card.style.maxWidth = "460px";
    card.innerHTML = `
      <div class="modal-header" style="margin-bottom:10px">
        <h2 style="font-size:18px;margin:0">New Playlist</h2>
        <button class="icon-btn" id="m-np-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Create a new playlist directly on your connected YouTube Music account (Ctrl+N).</p>
      <div class="imp-field" style="margin-bottom:10px">
        <label for="m-np-name">Playlist Name</label>
        <input id="m-np-name" class="imp-input" type="text" maxlength="150" placeholder="e.g., Late Night Instrumentals" />
      </div>
      <div class="imp-field" style="margin-bottom:10px">
        <label for="m-np-privacy">Visibility</label>
        <select id="m-np-privacy" class="imp-input">
          <option value="private">Private</option>
          <option value="unlisted">Unlisted</option>
          <option value="public">Public</option>
        </select>
      </div>
      ${t && t.video_id ? `
        <label style="display:flex;align-items:center;gap:8px;font-size:12.5px;margin-bottom:14px;cursor:pointer">
          <input type="checkbox" id="m-np-addcur" />
          <span>Add currently playing song (${esc(t.title)})</span>
        </label>
      ` : ""}
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button id="m-np-cancel" class="btn-secondary">Cancel</button>
        <button id="m-np-save" class="btn-primary">Create Playlist</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");
    const input = $("m-np-name");
    setTimeout(() => input?.focus(), 30);

    const closeModal = () => {
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    };
    const submit = async () => {
      const title = (input?.value || "").trim();
      if (!title) {
        showToast("Enter a playlist name.", true);
        input?.focus();
        return;
      }
      const privacy = $("m-np-privacy")?.value || "private";
      const includeCurrent = !!$("m-np-addcur")?.checked;
      const btn = $("m-np-save");
      if (btn) { btn.disabled = true; btn.textContent = "Creating..."; }
      try {
        await invoke?.("create_playlist_empty", { playlistTitle: title, privacy, includeCurrent });
        closeModal();
      } catch (err) {
        showToast(String(err), true);
        if (btn) { btn.disabled = false; btn.textContent = "Create Playlist"; }
      }
    };
    $("m-np-save").onclick = submit;
    $("m-np-cancel").onclick = closeModal;
    $("m-np-x").onclick = closeModal;
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
    });
  }

  function openCreateFolderModal() {
    const card = $("modal-card");
    card.style.maxWidth = "440px";
    card.innerHTML = `
      <div class="modal-header" style="margin-bottom:10px">
        <h2 style="font-size:18px;margin:0">New Playlist Folder</h2>
        <button class="icon-btn" id="m-nf-x" aria-label="Close">✕</button>
      </div>
      <p style="font-size:12.5px;color:var(--text-muted);margin-bottom:12px">Organize your sidebar playlists into custom folders (Ctrl+Shift+N). Right-click any playlist to move it into a folder.</p>
      <div class="imp-field" style="margin-bottom:14px">
        <label for="m-nf-name">Folder Name</label>
        <input id="m-nf-name" class="imp-input" type="text" maxlength="80" placeholder="e.g., Focus, Workout, Road Trips" />
      </div>
      <div style="display:flex;justify-content:flex-end;gap:8px">
        <button id="m-nf-cancel" class="btn-secondary">Cancel</button>
        <button id="m-nf-save" class="btn-primary">Create Folder</button>
      </div>
    `;
    $("modal-backdrop").classList.remove("hidden");
    const input = $("m-nf-name");
    setTimeout(() => input?.focus(), 30);

    const closeModal = () => {
      card.style.maxWidth = "";
      $("modal-backdrop").classList.add("hidden");
    };
    const submit = async () => {
      const name = (input?.value || "").trim();
      if (!name) {
        showToast("Enter a folder name.", true);
        input?.focus();
        return;
      }
      try {
        await invoke?.("create_playlist_folder", { name });
        closeModal();
      } catch (err) {
        showToast(String(err), true);
      }
    };
    $("m-nf-save").onclick = submit;
    $("m-nf-cancel").onclick = closeModal;
    $("m-nf-x").onclick = closeModal;
    input?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") { e.preventDefault(); submit(); }
    });
  }

  function renderHelp() {
    const main = $("main-view");
    const acctName = state.signed_in ? (state.connected_account || "Connected YouTube Account") : "Not signed in";
    const acctHandle = state.account_handle || "";
    const rawEmail = state.connected_email || "";
    const emailDisplay = !rawEmail
      ? (state.signed_in ? "Not shared (consent not enabled)" : "Not signed in")
      : (showAccountEmailPlain ? rawEmail : maskEmailForPrivacy(rawEmail));

    main.innerHTML = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker">COMMAND REFERENCE &amp; SUPPORT</div>
          <h1 class="shelf-title">Help &amp; Troubleshooting</h1>
        </div>
      </div>

      <div class="help-page">
        <div class="help-tabs" role="tablist">
          <button type="button" class="help-tab-btn ${helpSubTab === "shortcuts" ? "active" : ""}" data-help-tab="shortcuts">Keyboard Commands</button>
          <button type="button" class="help-tab-btn ${helpSubTab === "account" ? "active" : ""}" data-help-tab="account">Account Information</button>
          <button type="button" class="help-tab-btn ${helpSubTab === "troubleshoot" ? "active" : ""}" data-help-tab="troubleshoot">Troubleshooting &amp; Report Issue</button>
        </div>

        ${helpSubTab === "shortcuts" ? `
          <div class="panel-box">
            <div class="settings-section-head">
              <h3>Keyboard &amp; Multimedia Shortcuts</h3>
              <span class="settings-section-meta">All shortcuts work across FREQ</span>
            </div>
            <div class="shortcut-grid">
              <div class="shortcut-card">
                <h4>File &amp; Application</h4>
                <div class="shortcut-row"><span>New Playlist</span><kbd class="shortcut-kbd">Ctrl + N</kbd></div>
                <div class="shortcut-row"><span>New Playlist Folder</span><kbd class="shortcut-kbd">Ctrl + Shift + N</kbd></div>
                <div class="shortcut-row"><span>Open Preferences / Settings</span><kbd class="shortcut-kbd">Ctrl + P</kbd></div>
                <div class="shortcut-row"><span>Reset / Reload Application</span><kbd class="shortcut-kbd">Ctrl + Shift + R</kbd></div>
                <div class="shortcut-row"><span>Close FREQ</span><kbd class="shortcut-kbd">Alt + F4</kbd></div>
              </div>

              <div class="shortcut-card">
                <h4>Edit &amp; Search</h4>
                <div class="shortcut-row"><span>Search Library &amp; YouTube</span><kbd class="shortcut-kbd">Ctrl + F</kbd></div>
                <div class="shortcut-row"><span>Cut</span><kbd class="shortcut-kbd">Ctrl + Y</kbd></div>
                <div class="shortcut-row"><span>Copy (Selection or Track)</span><kbd class="shortcut-kbd">Ctrl + C</kbd></div>
                <div class="shortcut-row"><span>Paste</span><kbd class="shortcut-kbd">Ctrl + V</kbd></div>
                <div class="shortcut-row"><span>Delete</span><kbd class="shortcut-kbd">Delete</kbd></div>
                <div class="shortcut-row"><span>Select All</span><kbd class="shortcut-kbd">Ctrl + A</kbd></div>
              </div>

              <div class="shortcut-card">
                <h4>Playback &amp; Seeking</h4>
                <div class="shortcut-row"><span>Play / Pause</span><kbd class="shortcut-kbd">Space</kbd></div>
                <div class="shortcut-row"><span>Previous Track</span><kbd class="shortcut-kbd">Ctrl + ←</kbd></div>
                <div class="shortcut-row"><span>Next Track</span><kbd class="shortcut-kbd">Ctrl + →</kbd></div>
                <div class="shortcut-row"><span>Seek Forward 10 Seconds</span><kbd class="shortcut-kbd">Shift + →</kbd></div>
                <div class="shortcut-row"><span>Seek Backward 10 Seconds</span><kbd class="shortcut-kbd">Shift + ←</kbd></div>
                <div class="shortcut-row"><span>Toggle Shuffle</span><kbd class="shortcut-kbd">Ctrl + S</kbd></div>
                <div class="shortcut-row"><span>Toggle Repeat</span><kbd class="shortcut-kbd">Ctrl + R</kbd></div>
              </div>

              <div class="shortcut-card">
                <h4>Volume &amp; Hardware Multimedia Keys</h4>
                <div class="shortcut-row"><span>Volume Up (+5%)</span><kbd class="shortcut-kbd">Ctrl + ↑</kbd></div>
                <div class="shortcut-row"><span>Volume Down (-5%)</span><kbd class="shortcut-kbd">Ctrl + ↓</kbd></div>
                <div class="shortcut-row"><span>Mute / Unmute</span><kbd class="shortcut-kbd">M</kbd></div>
                <div class="shortcut-row"><span>Keyboard Play / Pause Key</span><kbd class="shortcut-kbd">Media Play/Pause</kbd></div>
                <div class="shortcut-row"><span>Keyboard Previous / Next Keys</span><kbd class="shortcut-kbd">Media Prev / Next</kbd></div>
                <div class="shortcut-row"><span>Keyboard Mute &amp; Volume Keys</span><kbd class="shortcut-kbd">Vol Mute / Up / Down</kbd></div>
              </div>
            </div>
          </div>
        ` : ""}

        ${helpSubTab === "account" ? `
          <div class="panel-box">
            <div class="settings-section-head">
              <h3>Connected YouTube / Google Account</h3>
              <span class="settings-section-meta">Stored locally on your device only</span>
            </div>
            <div class="privacy-notice-box">
              <strong>Privacy First:</strong> FREQ stores your account profile strictly in your local app data folder and never uploads it to third-party servers. Your Google email address is only requested if you explicitly opt in during sign-in.
            </div>
            <div class="acct-info-grid">
              <div class="acct-field">
                <div class="acct-field-label">Preferred Name (FREQ)</div>
                <div class="acct-field-val" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <span>${(state.display_name || "").trim() ? esc(state.display_name.trim()) : "Not set (using default)"}</span>
                  <button type="button" id="help-edit-display-name" class="btn-secondary" style="padding:4px 8px;font-size:11px">Edit</button>
                </div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Account Nickname</div>
                <div class="acct-field-val">${esc(acctName)}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">YouTube Handle</div>
                <div class="acct-field-val">${acctHandle ? esc(acctHandle) : (state.signed_in ? "Not set on channel" : "—")}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Google Email Address</div>
                <div class="acct-field-val" style="display:flex;align-items:center;justify-content:space-between;gap:8px">
                  <span>${esc(emailDisplay)}</span>
                  ${rawEmail ? `<button type="button" id="help-toggle-email" class="btn-secondary" style="padding:4px 8px;font-size:11px">${showAccountEmailPlain ? "Hide" : "Reveal"}</button>` : ""}
                </div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Library &amp; Audio Session</div>
                <div class="acct-field-val">${state.signed_in ? "Library Synced" : "Disconnected"} · ${state.yt_session_connected ? "Ad-Free Active" : "Audio Session Pending"}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">FREQ Version</div>
                <div class="acct-field-val">v${esc(state.version || "0.4.94")}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Synced Playlists &amp; Folders</div>
                <div class="acct-field-val">${(state.playlists || []).length} playlists · ${(state.playlist_folders || []).length} folders</div>
              </div>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
              <button type="button" id="help-manage-account" class="btn-primary">Manage / Reconnect Account</button>
              ${state.signed_in && !rawEmail ? `<button type="button" id="help-consent-email" class="btn-secondary">Opt In &amp; Sync Email Address</button>` : ""}
            </div>
          </div>

          <div class="panel-box" style="margin-top:14px">
            <div class="settings-section-head">
              <h3>Connected Spotify Account</h3>
              <span class="platform-badge ${state.spotify_signed_in ? "live" : "dev"}">${state.spotify_signed_in ? "Connected" : "In Development"}</span>
            </div>
            <div class="acct-info-grid">
              <div class="acct-field">
                <div class="acct-field-label">Spotify Display Name</div>
                <div class="acct-field-val">${state.spotify_signed_in ? esc(state.spotify_account || "Spotify Account") : "Not connected"}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Session Mode</div>
                <div class="acct-field-val">${state.spotify_signed_in ? "Local WebView2 Session (Email + 2FA)" : "Not signed in"}</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Spotify Section Skin</div>
                <div class="acct-field-val">Spotify (Dark Emerald Default)</div>
              </div>
              <div class="acct-field">
                <div class="acct-field-label">Credentials Stored</div>
                <div class="acct-field-val">None (authenticated directly on accounts.spotify.com)</div>
              </div>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:16px">
              <button type="button" id="help-manage-spotify" class="btn-spotify">${state.spotify_signed_in ? "Manage Spotify Account" : "Sign in with Spotify"}</button>
            </div>
          </div>
        ` : ""}

        ${helpSubTab === "troubleshoot" ? `
          <div class="panel-box">
            <div class="settings-section-head">
              <h3>Quick Troubleshooting Tools</h3>
              <span class="settings-section-meta">Local diagnostics &amp; recovery</span>
            </div>
            <div style="display:flex;gap:10px;flex-wrap:wrap">
              <button type="button" id="help-reload-app" class="btn-primary">Reload Application (Ctrl+Shift+R)</button>
              <button type="button" id="help-open-logs" class="btn-secondary">Open Logs Folder</button>
              <button type="button" id="help-copy-trace" class="btn-secondary">Copy Perf Trace</button>
              <button type="button" id="help-toggle-debug" class="btn-secondary">${state.debug_logging ? "Disable Debug Logging" : "Enable Debug Logging"}</button>
              <button type="button" id="help-check-updates" class="btn-secondary">Check for Updates</button>
            </div>
          </div>

          <div class="panel-box">
            <div class="settings-section-head">
              <h3>Report a Bug or Issue</h3>
              <span class="settings-section-meta">Opens your email client to ${esc(DEV_SUPPORT_EMAIL)}</span>
            </div>
            <div class="privacy-notice-box" style="margin-bottom:12px">
              <strong>Your Consent Matters:</strong> Nothing is ever sent automatically in the background. Review the exact message below, choose what optional context to share, and send it from your own email app.
            </div>
            <div class="imp-field" style="margin-bottom:10px">
              <label for="issue-category">Issue Area</label>
              <select id="issue-category" class="imp-input">
                <option value="Playback / Audio">Playback / Audio</option>
                <option value="Multimedia Keys / Hotkeys">Multimedia Keys / Hotkeys</option>
                <option value="Account / Sign-In">Account / Sign-In</option>
                <option value="Visuals / Themes / Lyrics">Visuals / Themes / Lyrics</option>
                <option value="Installer / Updates">Installer / Updates</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div class="imp-field" style="margin-bottom:10px">
              <label for="issue-summary">Short Summary</label>
              <input id="issue-summary" class="imp-input" type="text" placeholder="Briefly describe what happened..." />
            </div>
            <div class="imp-field" style="margin-bottom:12px">
              <label for="issue-details">Steps to Reproduce / Details</label>
              <textarea id="issue-details" class="issue-textarea" placeholder="What were you doing when the issue occurred?"></textarea>
            </div>

            <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-bottom:8px;cursor:pointer">
              <input type="checkbox" id="issue-inc-diag" checked style="margin-top:2px" />
              <span>Include basic technical diagnostics (FREQ version, OS, active theme)</span>
            </label>
            <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-bottom:8px;cursor:pointer">
              <input type="checkbox" id="issue-inc-logs" style="margin-top:2px" />
              <span>Include sanitized recent log excerpt (tokens, emails, and user folder paths automatically stripped)</span>
            </label>
            <label style="display:flex;align-items:flex-start;gap:8px;font-size:12.5px;margin-bottom:12px;cursor:pointer">
              <input type="checkbox" id="issue-inc-acct" style="margin-top:2px" />
              <span><strong>Consent:</strong> Include my account nickname${rawEmail ? " &amp; email" : ""} so the developer can follow up (optional — off by default)</span>
            </label>

            <div style="font-size:11.5px;color:var(--text-muted);font-weight:600;margin-bottom:4px">Exact Email Draft Preview</div>
            <pre id="issue-preview" class="issue-preview"></pre>

            <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:14px">
              <button type="button" id="issue-send-email" class="btn-primary">Compose Bug Report Email</button>
              <button type="button" id="issue-copy-text" class="btn-secondary">Copy Report to Clipboard</button>
            </div>
          </div>
        ` : ""}
      </div>
    `;

    main.querySelectorAll("[data-help-tab]").forEach((btn) => {
      btn.onclick = () => {
        helpSubTab = btn.dataset.helpTab;
        renderHelp();
      };
    });

    $("help-edit-display-name")?.addEventListener("click", () => openDisplayNameModal());
    $("help-toggle-email")?.addEventListener("click", () => {
      showAccountEmailPlain = !showAccountEmailPlain;
      renderHelp();
    });
    $("help-manage-account")?.addEventListener("click", () => openAccountModal());
    $("help-manage-spotify")?.addEventListener("click", () => openSpotifyModal({ fromLauncher: false }));
    $("help-consent-email")?.addEventListener("click", () => {
      invoke?.("start_google_signin", { readOnly: false, includeEmail: true });
    });

    $("help-reload-app")?.addEventListener("click", () => window.location.reload());
    $("help-copy-trace")?.addEventListener("click", () => copyPerfTraceToClipboard());
    $("help-open-logs")?.addEventListener("click", () => invoke?.("open_logs_folder"));
    $("help-toggle-debug")?.addEventListener("click", () => {
      invoke?.("update_settings", { patch: { debug_logging: !state.debug_logging } });
    });
    $("help-check-updates")?.addEventListener("click", () => invoke?.("check_for_updates", { manual: true }));

    if (helpSubTab === "troubleshoot") {
      const buildDraft = () => {
        const cat = $("issue-category")?.value || "Other";
        const sum = ($("issue-summary")?.value || "").trim() || "Bug Report";
        const det = ($("issue-details")?.value || "").trim() || "(Describe the issue here)";
        const incDiag = !!$("issue-inc-diag")?.checked;
        const incLogs = !!$("issue-inc-logs")?.checked;
        const incAcct = !!$("issue-inc-acct")?.checked;

        const lines = [
          `FREQ Issue Report — ${cat}`,
          `Summary: ${sum}`,
          "",
          "Details:",
          det,
        ];
        if (incDiag) {
          const d = cachedDiagnostics || {
            version: state.version || "0.4.94",
            os: navigator.platform || "Windows",
            arch: "x64",
            theme: state.theme_mode || "Ambient",
            signed_in: !!state.signed_in,
            yt_session_connected: !!state.yt_session_connected,
          };
          lines.push(
            "",
            "--- Technical Diagnostics ---",
            `FREQ Version: v${d.version}`,
            `OS / Platform: ${d.os}${d.arch ? ` (${d.arch})` : ""}`,
            `Theme: ${d.theme}`,
            `Library Connected: ${d.signed_in ? "Yes" : "No"} | Audio Session: ${d.yt_session_connected ? "Yes" : "No"}`
          );
        }
        if (incAcct) {
          lines.push(
            "",
            "--- Account Info (User Consented) ---",
            `Account Nickname: ${state.connected_account || "Not signed in"}`,
            ...(state.account_handle ? [`YouTube Handle: ${state.account_handle}`] : []),
            ...(state.connected_email ? [`Contact Email: ${state.connected_email}`] : [])
          );
        }
        if (incLogs && cachedDiagnostics?.recent_logs) {
          lines.push(
            "",
            "--- Sanitized Recent Log Excerpt ---",
            cachedDiagnostics.recent_logs.slice(-1400)
          );
        }
        return {
          subject: `[FREQ v${state.version || "0.4.94"}] ${cat}: ${sum}`,
          body: lines.join("\n"),
        };
      };

      const refreshPreview = () => {
        const prev = $("issue-preview");
        if (!prev) return;
        const draft = buildDraft();
        prev.textContent = `To: ${DEV_SUPPORT_EMAIL}\nSubject: ${draft.subject}\n\n${draft.body}`;
      };

      if (invoke && !cachedDiagnostics) {
        invoke("get_diagnostics_bundle")
          .then((b) => { cachedDiagnostics = b; refreshPreview(); })
          .catch(() => refreshPreview());
      } else {
        refreshPreview();
      }

      ["issue-category", "issue-summary", "issue-details", "issue-inc-diag", "issue-inc-logs", "issue-inc-acct"].forEach((id) => {
        $(id)?.addEventListener("input", refreshPreview);
        $(id)?.addEventListener("change", refreshPreview);
      });

      $("issue-send-email")?.addEventListener("click", async () => {
        const draft = buildDraft();
        const mailto = `mailto:${DEV_SUPPORT_EMAIL}?subject=${encodeURIComponent(draft.subject)}&body=${encodeURIComponent(draft.body)}`;
        try {
          if (invoke) {
            await invoke("open_mailto_report", { mailtoUrl: mailto });
          } else {
            window.location.href = mailto;
          }
          showToast("Opened issue report in your email client.", false);
        } catch (err) {
          showToast("Could not open email client — click 'Copy Report to Clipboard' instead.", true);
        }
      });

      $("issue-copy-text")?.addEventListener("click", async () => {
        const draft = buildDraft();
        const full = `To: ${DEV_SUPPORT_EMAIL}\nSubject: ${draft.subject}\n\n${draft.body}`;
        try {
          await navigator.clipboard.writeText(full);
          showToast("Bug report copied to clipboard.", false);
        } catch {
          showToast("Select and copy the preview box manually.", true);
        }
      });
    }
  }

  /* ================= SOCIALS HUB (INSTAGRAM STORIES & DISCORD FREQ BOT) ================= */

  function getSocialsState() {
    const s = state?.socials || {};
    return {
      instagram_connected: !!s.instagram_connected,
      instagram_app_id: s.instagram_app_id || "",
      instagram_redirect_uri: s.instagram_redirect_uri || "http://127.0.0.1:43826/callback",
      instagram_user_id: s.instagram_user_id || "",
      instagram_handle: s.instagram_handle || "",
      instagram_display_name: s.instagram_display_name || "",
      instagram_avatar_url: s.instagram_avatar_url || "",
      instagram_connection_mode: s.instagram_connection_mode || "",
      instagram_story_style: s.instagram_story_style || "studio",
      instagram_include_lyric: s.instagram_include_lyric !== false,
      instagram_shares_count: Number(s.instagram_shares_count || 0),
      stories_dir: s.stories_dir || "",
      discord_connected: !!s.discord_connected,
      discord_client_id: s.discord_client_id || "",
      discord_redirect_uri: s.discord_redirect_uri || "http://127.0.0.1:43824/callback",
      discord_user_id: s.discord_user_id || "",
      discord_username: s.discord_username || "",
      discord_global_name: s.discord_global_name || "",
      discord_avatar_url: s.discord_avatar_url || "",
      discord_has_bot_token: !!s.discord_has_bot_token,
      discord_bot_bridge_url: s.discord_bot_bridge_url || "",
      discord_guilds: Array.isArray(s.discord_guilds) ? s.discord_guilds : [],
      discord_active_guild_id: s.discord_active_guild_id || "",
      discord_active_channel_id: s.discord_active_channel_id || "",
      discord_active_channel_name: s.discord_active_channel_name || "",
      discord_bot_in_voice: !!s.discord_bot_in_voice,
      discord_bot_paused: !!s.discord_bot_paused,
      discord_sync_playback: !!s.discord_sync_playback,
      discord_rich_presence: s.discord_rich_presence !== false,
      discord_bot_queue: Array.isArray(s.discord_bot_queue) ? s.discord_bot_queue : []
    };
  }

  function socialTrackLink(track) {
    if (!track) return "https://music.youtube.com";
    if (track.url && /^https?:\/\//i.test(track.url)) return track.url;
    if (track.spotify_uri && String(track.spotify_uri).startsWith("spotify:track:")) {
      const id = String(track.spotify_uri).split(":").pop();
      return `https://open.spotify.com/track/${id}`;
    }
    const vid = String(track.video_id || "").trim();
    if (vid && !vid.startsWith("demo-") && !vid.startsWith("rap-") && !vid.startsWith("met-") && !vid.startsWith("hs-") && !vid.startsWith("dnb-")) {
      return `https://music.youtube.com/watch?v=${encodeURIComponent(vid)}`;
    }
    const q = encodeURIComponent(`${track.artist || ""} ${track.title || ""}`.trim());
    return `https://music.youtube.com/search?q=${q}`;
  }

  function collectSocialStoryCandidates() {
    const out = [];
    const seen = new Set();
    const pushCandidate = (key, badge, raw) => {
      if (!raw || !raw.title) return;
      const title = String(raw.title || "").trim();
      const artist = String(raw.artist || "").trim() || "Unknown Artist";
      const sig = `${title.toLowerCase()}::${artist.toLowerCase()}`;
      if (key !== "current" && seen.has(sig)) return;
      seen.add(sig);
      out.push({
        key,
        badge,
        track: {
          video_id: raw.video_id || raw.id || "",
          spotify_uri: raw.spotify_uri || "",
          title,
          artist,
          album: String(raw.album || "").trim(),
          genre: String(raw.genre || (Array.isArray(raw.genres) ? raw.genres[0] : "") || "").trim(),
          duration_sec: Number(raw.duration_sec || 0),
          thumbnail_url: String(raw.thumbnail_url || "").trim(),
          url: raw.url || ""
        }
      });
    };

    const cur = currentTrack();
    if (cur) pushCandidate("current", "Now Playing", cur);

    const queueList = isSpotifyMode() ? spQueue : (state?.tracks || []);
    queueList.slice(0, 12).forEach((t, i) => pushCandidate(`queue:${i}`, "Queue", t));

    const likedList = isSpotifyMode() ? (state?.spotify_liked_tracks || []) : (state?.liked_tracks || []);
    likedList.slice(0, 12).forEach((t, i) => pushCandidate(`liked:${i}`, "Liked", t));

    const scrobbles = Array.isArray(state?.scrobbles) ? state.scrobbles : [];
    scrobbles.slice(0, 10).forEach((s, i) => pushCandidate(`recent:${i}`, "Recent", s));

    if (!out.length) {
      pushCandidate("fallback", "FREQ", {
        title: "Start a track to preview",
        artist: "FREQ Studio Player",
        album: "YouTube Music & Spotify",
        genre: "Hi-Fi Desktop Audio",
        duration_sec: 214,
        thumbnail_url: ""
      });
    }
    return out;
  }

  function resolveStoryLyricLine(track) {
    const cur = currentTrack();
    const isSameAsCurrent = cur && track &&
      String(cur.title || "").toLowerCase() === String(track.title || "").toLowerCase();
    const lines = Array.isArray(state?.lyrics?.lines) ? state.lyrics.lines : [];
    if (isSameAsCurrent && lines.length) {
      const pos = Number(isSpotifyMode() ? spPos : (state?.position_sec || 0));
      let activeLine = "";
      for (let i = 0; i < lines.length; i++) {
        const ln = lines[i];
        const tSec = Number(ln.time_sec ?? ln.time ?? 0);
        if (tSec <= pos + 0.4 && String(ln.text || "").trim()) {
          activeLine = String(ln.text).trim();
        }
      }
      if (activeLine) return activeLine;
      const firstNonEmpty = lines.find((l) => String(l.text || "").trim().length > 6);
      if (firstNonEmpty) return String(firstNonEmpty.text).trim();
    }
    if (lines.length) {
      const pick = lines.find((l) => String(l.text || "").trim().length > 10);
      if (pick) return String(pick.text).trim();
    }
    return "";
  }

  function socialHashPalette(seed) {
    const palettes = [
      ["#0e1b33", "#1e3a5f", "#38bdf8"],
      ["#24112b", "#581c87", "#e879f9"],
      ["#1d111a", "#6b1d3a", "#fb7185"],
      ["#0c2428", "#155e75", "#22d3ee"],
      ["#1f170f", "#78350f", "#f59e0b"],
      ["#111c19", "#14532d", "#4ade80"]
    ];
    let h = 2166136261;
    const s = String(seed || "FREQ");
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return palettes[Math.abs(h) % palettes.length];
  }

  function loadCorsSafeImage(url) {
    return new Promise((resolve) => {
      if (!url || !String(url).trim()) {
        resolve(null);
        return;
      }
      const img = new Image();
      if (!String(url).startsWith("data:")) {
        img.crossOrigin = "anonymous";
      }
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        img.onload = null;
        img.onerror = null;
        if (!val) {
          try { img.src = ""; } catch {}
        }
        resolve(val);
      };
      const timer = setTimeout(() => done(null), 2600);
      img.onload = () => done(img);
      img.onerror = () => done(null);
      img.src = url;
    });
  }

  function canvasRoundRect(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.arcTo(x + w, y, x + w, y + h, rad);
    ctx.arcTo(x + w, y + h, x, y + h, rad);
    ctx.arcTo(x, y + h, x, y, rad);
    ctx.arcTo(x, y, x + w, y, rad);
    ctx.closePath();
  }

  function wrapCanvasLines(ctx, text, maxWidth, maxLines) {
    const words = String(text || "").trim().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const lines = [];
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
        if (lines.length >= maxLines - 1) break;
      }
    }
    if (lines.length < maxLines) lines.push(current);
    if (lines.length === maxLines && words.length > 1) {
      let last = lines[maxLines - 1];
      while (ctx.measureText(last + "…").width > maxWidth && last.length > 3) {
        last = last.slice(0, -1);
      }
      const joined = lines.join(" ");
      if (joined.length < String(text || "").trim().length) {
        lines[maxLines - 1] = last.replace(/[.,;:\s]+$/, "") + "…";
      }
    }
    return lines;
  }

  async function drawInstagramStoryCanvas(canvas, opts) {
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const W = canvas.width;
    const H = canvas.height;
    const S = W / 1080; // Scale factor so 540x960 preview and 1080x1920 export match pixel-for-pixel
    const track = opts.track || { title: "Untitled", artist: "Unknown Artist", album: "", genre: "" };
    const style = opts.style || "studio";
    const handle = String(opts.handle || "").trim().replace(/^@+/, "");
    const lyric = opts.includeLyric ? String(opts.lyric || "").trim() : "";
    const [c1, c2, accent] = socialHashPalette(`${track.artist}::${track.title}`);
    const artImg = await loadCorsSafeImage(track.thumbnail_url);

    ctx.save();
    ctx.clearRect(0, 0, W, H);

    // 1. Background per style
    if (style === "minimal") {
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, "#090a0e");
      bg.addColorStop(0.55, "#11131a");
      bg.addColorStop(1, "#07080b");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const glow = ctx.createRadialGradient(W * 0.5, H * 0.36, 40 * S, W * 0.5, H * 0.36, 620 * S);
      glow.addColorStop(0, `${accent}36`);
      glow.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = glow;
      ctx.fillRect(0, 0, W, H);

      // Subtle architectural vinyl grooves
      ctx.strokeStyle = "rgba(255,255,255,0.06)";
      ctx.lineWidth = 2 * S;
      [340, 410, 480].forEach((r) => {
        ctx.beginPath();
        ctx.arc(W * 0.5, H * 0.38, r * S, 0, Math.PI * 2);
        ctx.stroke();
      });
    } else if (style === "lyrics") {
      const bg = ctx.createLinearGradient(0, 0, 0, H);
      bg.addColorStop(0, c1);
      bg.addColorStop(0.5, "#0d0f17");
      bg.addColorStop(1, "#06070b");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      const radial = ctx.createRadialGradient(W * 0.78, H * 0.22, 20 * S, W * 0.78, H * 0.22, 700 * S);
      radial.addColorStop(0, `${accent}44`);
      radial.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = radial;
      ctx.fillRect(0, 0, W, H);
    } else {
      // Studio Blur
      const bg = ctx.createLinearGradient(0, 0, W, H);
      bg.addColorStop(0, c1);
      bg.addColorStop(0.55, c2);
      bg.addColorStop(1, "#090b10");
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, W, H);

      if (artImg) {
        ctx.save();
        ctx.filter = `blur(${Math.round(52 * S)}px) saturate(1.35) brightness(0.62)`;
        const scale = Math.max(W / artImg.width, H / artImg.height) * 1.15;
        const dw = artImg.width * scale;
        const dh = artImg.height * scale;
        ctx.drawImage(artImg, (W - dw) / 2, (H - dh) / 2, dw, dh);
        ctx.restore();
      }
      const scrim = ctx.createLinearGradient(0, 0, 0, H);
      scrim.addColorStop(0, "rgba(8,10,16,0.34)");
      scrim.addColorStop(0.5, "rgba(8,10,16,0.44)");
      scrim.addColorStop(1, "rgba(6,8,12,0.88)");
      ctx.fillStyle = scrim;
      ctx.fillRect(0, 0, W, H);
    }

    // Subtle hairline border inset
    ctx.strokeStyle = "rgba(255,255,255,0.09)";
    ctx.lineWidth = 2 * S;
    canvasRoundRect(ctx, 44 * S, 44 * S, W - 88 * S, H - 88 * S, 36 * S);
    ctx.stroke();

    // Top studio header
    ctx.fillStyle = "rgba(255,255,255,0.68)";
    ctx.font = `700 ${Math.round(24 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.textBaseline = "middle";
    ctx.fillText("NOW PLAYING", 92 * S, 118 * S);

    ctx.textAlign = "right";
    ctx.fillStyle = accent;
    ctx.font = `800 ${Math.round(28 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText("FREQ", W - 92 * S, 118 * S);
    ctx.textAlign = "left";

    // Helper to draw album art square
    const drawArtSquare = (x, y, size, radius) => {
      ctx.save();
      ctx.shadowColor = "rgba(0,0,0,0.52)";
      ctx.shadowBlur = 48 * S;
      ctx.shadowOffsetY = 22 * S;
      canvasRoundRect(ctx, x, y, size, size, radius);
      ctx.fillStyle = c2;
      ctx.fill();
      ctx.restore();

      ctx.save();
      canvasRoundRect(ctx, x, y, size, size, radius);
      ctx.clip();
      if (artImg) {
        const scale = Math.max(size / artImg.width, size / artImg.height);
        const dw = artImg.width * scale;
        const dh = artImg.height * scale;
        ctx.drawImage(artImg, x + (size - dw) / 2, y + (size - dh) / 2, dw, dh);
      } else {
        const ag = ctx.createLinearGradient(x, y, x + size, y + size);
        ag.addColorStop(0, c1);
        ag.addColorStop(1, c2);
        ctx.fillStyle = ag;
        ctx.fillRect(x, y, size, size);

        const rg = ctx.createRadialGradient(x + size * 0.72, y + size * 0.28, 10 * S, x + size * 0.5, y + size * 0.5, size * 0.65);
        rg.addColorStop(0, `${accent}70`);
        rg.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = rg;
        ctx.fillRect(x, y, size, size);

        ctx.strokeStyle = "rgba(255,255,255,0.2)";
        ctx.lineWidth = 3 * S;
        ctx.beginPath();
        ctx.arc(x + size / 2, y + size / 2, size * 0.31, 0, Math.PI * 2);
        ctx.stroke();

        const initials = String(track.artist || track.title || "FQ")
          .split(/\s+/)
          .map((w) => w[0] || "")
          .join("")
          .slice(0, 2)
          .toUpperCase();
        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.font = `800 ${Math.round(size * 0.22)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(initials, x + size / 2, y + size / 2);
        ctx.textAlign = "left";
      }
      ctx.restore();

      ctx.strokeStyle = "rgba(255,255,255,0.16)";
      ctx.lineWidth = 2 * S;
      canvasRoundRect(ctx, x, y, size, size, radius);
      ctx.stroke();
    };

    if (style === "lyrics") {
      // Compact track header + prominent lyric typography
      drawArtSquare(92 * S, 210 * S, 210 * S, 26 * S);

      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${Math.round(44 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const titleLines = wrapCanvasLines(ctx, track.title, W - 430 * S, 2);
      titleLines.forEach((ln, idx) => {
        ctx.fillText(ln, 336 * S, (268 + idx * 54) * S);
      });

      ctx.fillStyle = "rgba(255,255,255,0.74)";
      ctx.font = `600 ${Math.round(32 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText(wrapCanvasLines(ctx, track.artist, W - 430 * S, 1)[0] || track.artist, 336 * S, (386) * S);

      // Quote mark accent
      ctx.fillStyle = accent;
      ctx.font = `800 ${Math.round(120 * S)}px Georgia, serif`;
      ctx.fillText("“", 84 * S, 620 * S);

      const quoteText = lyric || `${track.title} — ${track.artist}`;
      ctx.fillStyle = "#f8fafc";
      ctx.font = `700 ${Math.round(64 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const qLines = wrapCanvasLines(ctx, quoteText, W - 184 * S, 6);
      qLines.forEach((ln, idx) => {
        ctx.fillText(ln, 92 * S, (710 + idx * 84) * S);
      });

      // Subtle waveform accent bar
      const waveY = 1490 * S;
      ctx.fillStyle = "rgba(255,255,255,0.16)";
      canvasRoundRect(ctx, 92 * S, waveY, W - 184 * S, 8 * S, 4 * S);
      ctx.fill();
      ctx.fillStyle = accent;
      canvasRoundRect(ctx, 92 * S, waveY, (W - 184 * S) * 0.42, 8 * S, 4 * S);
      ctx.fill();
    } else {
      // Studio Blur & Vinyl Minimal
      const artSize = style === "minimal" ? 680 * S : 740 * S;
      const artX = (W - artSize) / 2;
      const artY = style === "minimal" ? 260 * S : 230 * S;
      drawArtSquare(artX, artY, artSize, 34 * S);

      const metaY = artY + artSize + 88 * S;
      ctx.fillStyle = "#ffffff";
      ctx.font = `800 ${Math.round(56 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      const titleLines = wrapCanvasLines(ctx, track.title, W - 184 * S, 2);
      titleLines.forEach((ln, idx) => {
        ctx.fillText(ln, 92 * S, metaY + idx * 68 * S);
      });

      const artistY = metaY + titleLines.length * 68 * S + 18 * S;
      ctx.fillStyle = "rgba(255,255,255,0.78)";
      ctx.font = `600 ${Math.round(38 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText(wrapCanvasLines(ctx, track.artist, W - 184 * S, 1)[0] || track.artist, 92 * S, artistY);

      const subParts = [track.album, track.genre].filter(Boolean);
      if (subParts.length) {
        ctx.fillStyle = "rgba(255,255,255,0.52)";
        ctx.font = `500 ${Math.round(28 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        ctx.fillText(wrapCanvasLines(ctx, subParts.join(" • "), W - 184 * S, 1)[0], 92 * S, artistY + 52 * S);
      }

      if (lyric) {
        const boxY = artistY + 114 * S;
        const boxH = 176 * S;
        canvasRoundRect(ctx, 92 * S, boxY, W - 184 * S, boxH, 24 * S);
        ctx.fillStyle = "rgba(255,255,255,0.07)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.12)";
        ctx.lineWidth = 2 * S;
        ctx.stroke();

        ctx.fillStyle = "rgba(255,255,255,0.92)";
        ctx.font = `600 ${Math.round(32 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
        const lLines = wrapCanvasLines(ctx, `“${lyric}”`, W - 252 * S, 2);
        lLines.forEach((ln, idx) => {
          ctx.fillText(ln, 126 * S, boxY + (68 + idx * 46) * S);
        });
      } else {
        // Minimal playback bar
        const barY = artistY + 130 * S;
        ctx.fillStyle = "rgba(255,255,255,0.16)";
        canvasRoundRect(ctx, 92 * S, barY, W - 184 * S, 8 * S, 4 * S);
        ctx.fill();
        ctx.fillStyle = accent;
        canvasRoundRect(ctx, 92 * S, barY, (W - 184 * S) * 0.38, 8 * S, 4 * S);
        ctx.fill();
      }
    }

    // Bottom footer bar
    const footY = H - 128 * S;
    ctx.strokeStyle = "rgba(255,255,255,0.12)";
    ctx.lineWidth = 2 * S;
    ctx.beginPath();
    ctx.moveTo(92 * S, footY - 46 * S);
    ctx.lineTo(W - 92 * S, footY - 46 * S);
    ctx.stroke();

    ctx.fillStyle = "rgba(255,255,255,0.64)";
    ctx.font = `600 ${Math.round(26 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
    ctx.fillText("Listening on FREQ", 92 * S, footY);

    if (handle) {
      ctx.textAlign = "right";
      ctx.fillStyle = "#ffffff";
      ctx.font = `700 ${Math.round(28 * S)}px "Plus Jakarta Sans", system-ui, sans-serif`;
      ctx.fillText(`@${handle}`, W - 92 * S, footY);
      ctx.textAlign = "left";
    }

    ctx.restore();
  }

  async function buildInstagramStoryExport(opts) {
    const offscreen = document.createElement("canvas");
    offscreen.width = 1080;
    offscreen.height = 1920;
    try {
      await drawInstagramStoryCanvas(offscreen, opts);
      const dataUrl = offscreen.toDataURL("image/png");
      const base64 = dataUrl.replace(/^data:image\/png;base64,/, "");
      const blob = await new Promise((resolve) => offscreen.toBlob(resolve, "image/png"));
      const safeTitle = String(opts.track?.title || "freq-story")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 42);
      const filename = `freq-story-${safeTitle || "now-playing"}.png`;
      return { dataUrl, base64, blob, filename };
    } finally {
      // Immediately release the ~8.3 MB 1080x1920 RGBA GPU/RAM backing buffer
      offscreen.width = 0;
      offscreen.height = 0;
    }
  }

  function openInstagramQuickShareModal(rawTrack) {
    const t = rawTrack || currentTrack();
    if (!t) {
      showToast("Play a track first to share an Instagram Story.", true);
      return;
    }
    const disp = typeof formatTrackDisplay === "function" ? formatTrackDisplay(t) : { title: t.title, artist: t.artist };
    const storyTrack = {
      video_id: t.video_id || t.id || "",
      spotify_uri: t.spotify_uri || "",
      title: String(disp.title || t.title || "Untitled").trim(),
      artist: String(disp.artist || t.artist || "Unknown Artist").trim(),
      album: String(t.album || "").trim(),
      genre: String(t.genre || "").trim(),
      duration_sec: Number(t.duration_sec || 0),
      thumbnail_url: String(t.thumbnail_url || "").trim(),
      url: t.url || ""
    };

    const socials = getSocialsState();
    let modalStyle = socials.instagram_story_style || "studio";
    let modalHandle = socials.instagram_handle || "";
    let modalIncludeLyric = !!socials.instagram_include_lyric;
    let posting = false;
    const storyLyric = resolveStoryLyricLine(storyTrack);

    closeActiveModal();
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    card.classList.remove("modal-card--connect", "modal-card--ig-auth");
    card.classList.add("modal-card--ig");
    card.style.maxWidth = "580px";
    backdrop.classList.add("modal-backdrop--ig");

    card.innerHTML = `
      <div class="modal-header ig-modal-head">
        <div class="socials-platform-id">
          <span class="socials-icon socials-icon-ig" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
          </span>
          <div>
            <h2 style="margin:0;font-size:17px">Share to Instagram Story</h2>
            <p class="socials-card-sub" style="margin-top:2px">${esc(storyTrack.title)} • ${esc(storyTrack.artist)}</p>
          </div>
        </div>
        <button type="button" class="icon-btn" id="ig-modal-close" aria-label="Close">✕</button>
      </div>

      <div class="ig-modal-body">
        <div class="ig-modal-preview">
          <div class="ig-story-frame ig-story-frame--modal">
            <canvas id="ig-modal-canvas" width="540" height="960" aria-label="Instagram Story preview"></canvas>
          </div>
        </div>

        <div class="ig-modal-side">
          <div class="socials-field">
            <label>Story Style</label>
            <div class="socials-seg" role="tablist" aria-label="Instagram Story style">
              <button type="button" class="socials-seg-btn ${modalStyle === "studio" ? "active" : ""}" data-ig-modal-style="studio">Studio</button>
              <button type="button" class="socials-seg-btn ${modalStyle === "minimal" ? "active" : ""}" data-ig-modal-style="minimal">Minimal</button>
              <button type="button" class="socials-seg-btn ${modalStyle === "lyrics" ? "active" : ""}" data-ig-modal-style="lyrics">Lyrics</button>
            </div>
          </div>

          <div class="socials-field">
            <label for="ig-modal-handle">Instagram Handle</label>
            <input id="ig-modal-handle" class="text-input" type="text" maxlength="32" placeholder="@yourhandle" value="${esc(modalHandle ? `@${modalHandle}` : "")}" />
          </div>

          <label class="socials-check-row">
            <input id="ig-modal-lyric" type="checkbox" ${modalIncludeLyric ? "checked" : ""} />
            <span>Include synced lyric line</span>
          </label>

          <p class="socials-footnote">
            Exports a crisp 1080×1920 Story card, copies it to your clipboard, saves it locally, and opens Instagram ready to post.
          </p>
        </div>
      </div>

      <div class="modal-actions ig-modal-footer">
        <button type="button" class="btn-secondary" id="ig-modal-copy">Copy Image</button>
        <div class="ig-modal-footer-right">
          <button type="button" class="btn-secondary" id="ig-modal-cancel">Cancel</button>
          <button type="button" class="btn-instagram ig-modal-post-btn" id="ig-modal-post">Post to Story</button>
        </div>
      </div>
    `;

    backdrop.classList.remove("hidden");

    const canvas = $("ig-modal-canvas");
    const redraw = () => {
      drawInstagramStoryCanvas(canvas, {
        track: storyTrack,
        style: modalStyle,
        handle: modalHandle,
        includeLyric: modalIncludeLyric,
        lyric: storyLyric
      });
    };
    redraw();

    let handleTimer = null;
    const onBackdropClick = (e) => {
      if (e.target === backdrop) closeActiveModal();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") closeActiveModal();
    };
    const closeModal = () => {
      closeActiveModal();
    };
    activeModalCleanup = () => {
      clearTimeout(handleTimer);
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKeyDown);
      backdrop.classList.remove("modal-backdrop--ig");
      card.classList.remove("modal-card--ig");
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
    };

    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onKeyDown);
    $("ig-modal-close").onclick = closeModal;
    $("ig-modal-cancel").onclick = closeModal;

    card.querySelectorAll("[data-ig-modal-style]").forEach((btn) => {
      btn.addEventListener("click", () => {
        modalStyle = btn.dataset.igModalStyle || "studio";
        card.querySelectorAll("[data-ig-modal-style]").forEach((b) => {
          b.classList.toggle("active", b === btn);
        });
        if (state?.socials) state.socials.instagram_story_style = modalStyle;
        redraw();
        invoke?.("update_social_preferences", { patch: { instagram_story_style: modalStyle } }).catch(() => {});
      });
    });

    $("ig-modal-handle")?.addEventListener("input", (e) => {
      modalHandle = String(e.target.value || "").trim().replace(/^@+/, "").slice(0, 32);
      if (state?.socials) state.socials.instagram_handle = modalHandle;
      redraw();
      clearTimeout(handleTimer);
      handleTimer = setTimeout(() => {
        invoke?.("update_social_preferences", { patch: { instagram_handle: modalHandle } }).catch(() => {});
      }, 450);
    });

    $("ig-modal-lyric")?.addEventListener("change", (e) => {
      modalIncludeLyric = !!e.target.checked;
      if (state?.socials) state.socials.instagram_include_lyric = modalIncludeLyric;
      redraw();
      invoke?.("update_social_preferences", { patch: { instagram_include_lyric: modalIncludeLyric } }).catch(() => {});
    });

    $("ig-modal-copy")?.addEventListener("click", async () => {
      try {
        const exp = await buildInstagramStoryExport({
          track: storyTrack,
          style: modalStyle,
          handle: modalHandle,
          includeLyric: modalIncludeLyric,
          lyric: storyLyric
        });
        if (exp.blob && navigator.clipboard && typeof ClipboardItem !== "undefined") {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": exp.blob })]);
          showToast("1080×1920 Story card copied to clipboard.", false);
        } else {
          await invoke?.("save_instagram_story_card", { filename: exp.filename, pngBase64: exp.base64, openInstagram: false });
          showToast("Saved Story PNG to your Stories folder.", false);
        }
      } catch (err) {
        showToast(`Could not copy Story image: ${String(err)}`, true);
      }
    });

    $("ig-modal-post")?.addEventListener("click", async () => {
      if (posting) return;
      posting = true;
      const postBtn = $("ig-modal-post");
      if (postBtn) {
        postBtn.disabled = true;
        postBtn.textContent = "Posting...";
      }
      try {
        const exp = await buildInstagramStoryExport({
          track: storyTrack,
          style: modalStyle,
          handle: modalHandle,
          includeLyric: modalIncludeLyric,
          lyric: storyLyric
        });
        const link = socialTrackLink(storyTrack);
        const shareText = `Listening to ${storyTrack.title} by ${storyTrack.artist} on FREQ — ${link}`;

        if (exp.blob && navigator.canShare && typeof File !== "undefined") {
          const file = new File([exp.blob], exp.filename, { type: "image/png" });
          if (navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({ files: [file], title: `${storyTrack.title} — FREQ`, text: shareText });
              await invoke?.("save_instagram_story_card", { filename: exp.filename, pngBase64: exp.base64, openInstagram: false });
              closeModal();
              showToast("Shared Story card via system share sheet.", false);
              return;
            } catch (err) {
              if (err && err.name === "AbortError") {
                posting = false;
                if (postBtn) { postBtn.disabled = false; postBtn.textContent = "Post to Story"; }
                return;
              }
            }
          }
        }

        let copiedImg = false;
        if (exp.blob && navigator.clipboard && typeof ClipboardItem !== "undefined") {
          try {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": exp.blob })]);
            copiedImg = true;
          } catch {}
        }
        if (invoke) {
          await invoke("save_instagram_story_card", {
            filename: exp.filename,
            pngBase64: exp.base64,
            openInstagram: true
          });
        }
        closeModal();
        showToast(
          copiedImg
            ? "Story card copied & saved (1080×1920) — opening Instagram!"
            : "Story card saved (1080×1920) — opening Instagram!",
          false
        );
      } catch (err) {
        posting = false;
        if (postBtn) { postBtn.disabled = false; postBtn.textContent = "Post to Story"; }
        showToast(`Could not post Story: ${String(err)}`, true);
      }
    });
  }

  function openInstagramConnectModal(initialMode = "quick") {
    const socials = getSocialsState();
    let authTab = initialMode === "oauth" ? "oauth" : "quick";
    let busy = false;

    closeActiveModal();
    const card = $("modal-card");
    const backdrop = $("modal-backdrop");
    card.classList.remove("modal-card--connect", "modal-card--ig");
    card.classList.add("modal-card--ig-auth");
    card.style.maxWidth = "460px";
    backdrop.classList.add("modal-backdrop--ig");

    const onBackdropClick = (e) => {
      if (e.target === backdrop) closeActiveModal();
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") closeActiveModal();
    };
    const closeModal = () => {
      closeActiveModal();
    };
    activeModalCleanup = () => {
      backdrop.removeEventListener("click", onBackdropClick);
      document.removeEventListener("keydown", onKeyDown);
      backdrop.classList.remove("modal-backdrop--ig");
      card.classList.remove("modal-card--ig-auth");
      card.style.maxWidth = "";
      backdrop.classList.add("hidden");
    };

    backdrop.addEventListener("click", onBackdropClick);
    document.addEventListener("keydown", onKeyDown);

    const renderModalBody = () => {
      const s = getSocialsState();
      const handleLabel = s.instagram_handle ? `@${s.instagram_handle}` : "@yourhandle";
      const dispName = s.instagram_display_name || s.instagram_handle || "Instagram Account";
      const initials = dispName.replace(/^@/, "").slice(0, 2).toUpperCase() || "IG";

      if (s.instagram_connected) {
        card.innerHTML = `
          <div class="ig-auth-ribbon" aria-hidden="true"></div>
          <div class="modal-header ig-modal-head" style="margin-top:4px">
            <div class="socials-platform-id">
              <span class="socials-icon socials-icon-ig" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
              </span>
              <div>
                <h2 style="margin:0;font-size:17px">Instagram Connected</h2>
                <p class="socials-card-sub" style="margin-top:2px">${s.instagram_connection_mode === "oauth" ? "Authorized via Instagram OAuth2" : "Linked locally inside FREQ"}</p>
              </div>
            </div>
            <button type="button" class="icon-btn" id="ig-auth-close" aria-label="Close">✕</button>
          </div>

          <div class="ig-auth-connected-card">
            <div class="ig-avatar-ring">
              <div class="ig-avatar-inner">
                ${safeImageUrl(s.instagram_avatar_url)
                  ? `<img src="${esc(safeImageUrl(s.instagram_avatar_url))}" alt="${esc(dispName)}" />`
                  : `<span>${esc(initials)}</span>`}
              </div>
            </div>
            <div class="ig-auth-connected-meta">
              <div class="ig-auth-connected-name">${esc(dispName)}</div>
              <div class="ig-auth-connected-handle">${esc(handleLabel)}</div>
              <div class="ig-auth-connected-sub">${s.instagram_shares_count} ${s.instagram_shares_count === 1 ? "Story" : "Stories"} shared from FREQ</div>
            </div>
            <span class="ig-conn-status-tag">Connected</span>
          </div>

          <div class="socials-field" style="margin-top:14px">
            <label for="ig-auth-edit-handle">Story Watermark Handle</label>
            <div class="ig-auth-inline-edit">
              <input id="ig-auth-edit-handle" class="text-input" type="text" maxlength="30" value="${esc(s.instagram_handle ? `@${s.instagram_handle}` : "")}" placeholder="@yourhandle" />
              <button type="button" id="ig-auth-save-handle" class="btn-secondary">Update</button>
            </div>
          </div>

          <div class="modal-actions ig-modal-footer">
            <button type="button" class="btn-secondary ig-auth-disconnect-btn" id="ig-auth-disconnect">Disconnect</button>
            <button type="button" class="btn-instagram ig-modal-post-btn" id="ig-auth-done">Done</button>
          </div>
        `;

        $("ig-auth-close").onclick = closeModal;
        $("ig-auth-done").onclick = closeModal;
        $("ig-auth-save-handle")?.addEventListener("click", async () => {
          const val = String($("ig-auth-edit-handle")?.value || "").trim().replace(/^@+/, "");
          if (!val) {
            showToast("Enter a valid Instagram @username.", true);
            return;
          }
          try {
            await invoke?.("connect_instagram_profile", { handle: val, displayName: s.instagram_display_name || val });
            renderModalBody();
            if (activeTab === "socials") renderSocials();
          } catch (err) {
            showToast(String(err), true);
          }
        });
        $("ig-auth-disconnect")?.addEventListener("click", async () => {
          try {
            await invoke?.("disconnect_instagram");
            closeModal();
            if (activeTab === "socials") renderSocials();
          } catch (err) {
            showToast(String(err), true);
          }
        });
        return;
      }

      card.innerHTML = `
        <div class="ig-auth-ribbon" aria-hidden="true"></div>
        <div class="modal-header ig-modal-head" style="margin-top:4px">
          <div class="socials-platform-id">
            <span class="socials-icon socials-icon-ig" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
            </span>
            <div>
              <h2 style="margin:0;font-size:17px">Connect Instagram</h2>
              <p class="socials-card-sub" style="margin-top:2px">Link your Instagram profile right inside FREQ</p>
            </div>
          </div>
          <button type="button" class="icon-btn" id="ig-auth-close" aria-label="Close">✕</button>
        </div>

        <div class="socials-seg ig-auth-tabs" role="tablist" aria-label="Instagram login method">
          <button type="button" class="socials-seg-btn ${authTab === "quick" ? "active" : ""}" data-ig-auth-tab="quick">Instagram Profile</button>
          <button type="button" class="socials-seg-btn ${authTab === "oauth" ? "active" : ""}" data-ig-auth-tab="oauth">Meta OAuth2 App</button>
        </div>

        ${authTab === "quick" ? `
          <div class="ig-auth-form">
            <p class="socials-footnote" style="margin:0">
              Sign in with your Instagram handle to activate the connected indicator, stamp your @handle on every 9:16 Story card, and enable one-click Story posting from Now Playing.
            </p>
            <div class="socials-field">
              <label for="ig-login-handle">Instagram Username</label>
              <input id="ig-login-handle" class="text-input" type="text" maxlength="30" placeholder="@yourhandle" value="${esc(s.instagram_handle ? `@${s.instagram_handle}` : (state?.account_handle || ""))}" autocomplete="username" />
            </div>
            <div class="socials-field">
              <label for="ig-login-name">Display Name (optional)</label>
              <input id="ig-login-name" class="text-input" type="text" maxlength="48" placeholder="${esc(state?.display_name || "Your name")}" value="${esc(s.instagram_display_name || state?.display_name || "")}" />
            </div>
            <div class="ig-auth-actions">
              <button type="button" id="btn-ig-auth-submit" class="btn-instagram" ${busy ? "disabled" : ""}>
                ${busy ? "Connecting..." : "Log in to Instagram"}
              </button>
            </div>
          </div>
        ` : `
          <div class="ig-auth-form">
            <p class="socials-footnote" style="margin:0">
              Use your Meta Developer App credentials for official Instagram OAuth2 authorization on desktop. FREQ never asks for or stores your Instagram password.
            </p>
            <div class="socials-field">
              <label for="ig-oauth-app-id">Instagram / Meta App ID</label>
              <input id="ig-oauth-app-id" class="text-input" type="text" placeholder="e.g., 123456789012345" value="${esc(s.instagram_app_id)}" />
            </div>
            <div class="socials-field">
              <label for="ig-oauth-app-secret">Instagram App Secret</label>
              <input id="ig-oauth-app-secret" class="text-input" type="password" placeholder="Paste App Secret from Meta Developer Portal" autocomplete="off" />
            </div>
            <div class="socials-field">
              <label>OAuth Redirect URI</label>
              <div class="sp-uri-box">
                <span>${esc(s.instagram_redirect_uri)}</span>
                <button type="button" id="btn-ig-copy-uri" class="btn-secondary" style="height:26px;padding:0 10px;font-size:11.5px">Copy</button>
              </div>
            </div>
            <div class="ig-auth-actions">
              <button type="button" id="btn-ig-oauth-submit" class="btn-instagram" ${busy ? "disabled" : ""}>
                ${busy ? "Authorizing..." : "Authorize with Instagram"}
              </button>
            </div>
          </div>
        `}

        <div class="modal-actions ig-modal-footer" style="justify-content:flex-end">
          <button type="button" class="btn-secondary" id="ig-auth-cancel">Cancel</button>
        </div>
      `;

      $("ig-auth-close").onclick = closeModal;
      $("ig-auth-cancel").onclick = closeModal;

      card.querySelectorAll("[data-ig-auth-tab]").forEach((btn) => {
        btn.addEventListener("click", () => {
          authTab = btn.dataset.igAuthTab === "oauth" ? "oauth" : "quick";
          renderModalBody();
        });
      });

      $("btn-ig-copy-uri")?.addEventListener("click", async () => {
        try {
          await navigator.clipboard.writeText(s.instagram_redirect_uri);
          showToast("Copied Instagram OAuth Redirect URI.", false);
        } catch {
          showToast(s.instagram_redirect_uri, false);
        }
      });

      const submitQuick = async () => {
        if (busy) return;
        const handleVal = String($("ig-login-handle")?.value || "").trim().replace(/^@+/, "");
        const nameVal = String($("ig-login-name")?.value || "").trim();
        if (!handleVal) {
          showToast("Enter your Instagram @username to continue.", true);
          $("ig-login-handle")?.focus();
          return;
        }
        busy = true;
        renderModalBody();
        try {
          await invoke?.("connect_instagram_profile", { handle: handleVal, displayName: nameVal });
          closeModal();
          if (activeTab === "socials") renderSocials();
        } catch (err) {
          busy = false;
          showToast(String(err), true);
          renderModalBody();
        }
      };

      $("btn-ig-auth-submit")?.addEventListener("click", submitQuick);
      $("ig-login-handle")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") { e.preventDefault(); submitQuick(); }
      });

      $("btn-ig-oauth-submit")?.addEventListener("click", async () => {
        if (busy) return;
        const appId = String($("ig-oauth-app-id")?.value || "").trim();
        const appSecret = String($("ig-oauth-app-secret")?.value || "").trim();
        busy = true;
        renderModalBody();
        try {
          await invoke?.("start_instagram_signin", { appId, appSecret });
          closeModal();
          if (activeTab === "socials") renderSocials();
        } catch (err) {
          busy = false;
          showToast(String(err), true);
          renderModalBody();
        }
      });
    };

    renderModalBody();
    backdrop.classList.remove("hidden");
    setTimeout(() => {
      if (!socials.instagram_connected) {
        $("ig-login-handle")?.focus();
      }
    }, 30);
  }

  function toDiscordQueuedTrack(raw) {
    if (!raw) return null;
    const vid = String(raw.video_id || raw.id || "").trim();
    const title = String(raw.title || "").trim();
    const artist = String(raw.artist || "").trim() || "Unknown Artist";
    if (!title) return null;
    return {
      video_id: vid,
      title,
      artist,
      duration_sec: Math.round(Number(raw.duration_sec || 0)),
      thumbnail_url: String(raw.thumbnail_url || "").trim(),
      url: socialTrackLink(raw)
    };
  }

  async function resolveDiscordPlaythroughSelection(sourceKey) {
    if (sourceKey === "current_track") {
      const cur = currentTrack();
      if (!cur) throw new Error("Nothing is currently playing. Start a track or pick a playlist below.");
      return {
        label: `${cur.title} — ${cur.artist}`,
        tracks: [toDiscordQueuedTrack(cur)].filter(Boolean)
      };
    }
    if (sourceKey === "current_queue") {
      const list = isSpotifyMode() ? spQueue : (state?.tracks || []);
      if (!list.length) throw new Error("Your active queue is empty. Play a song or pick a playlist.");
      return {
        label: "Current Queue",
        tracks: list.slice(0, 30).map(toDiscordQueuedTrack).filter(Boolean)
      };
    }
    if (sourceKey === "liked_music") {
      const list = isSpotifyMode() ? (state?.spotify_liked_tracks || []) : (state?.liked_tracks || []);
      if (!list.length) throw new Error("No liked tracks loaded yet.");
      return {
        label: "Liked Music",
        tracks: list.slice(0, 30).map(toDiscordQueuedTrack).filter(Boolean)
      };
    }
    if (sourceKey.startsWith("playlist:")) {
      const pid = sourceKey.slice("playlist:".length);
      if (isSpotifyMode()) {
        const pl = (state?.spotify_playlists || []).find((p) => p.id === pid);
        const list = Array.isArray(pl?.tracks) ? pl.tracks : [];
        if (!list.length) throw new Error("That Spotify playlist has no tracks loaded yet.");
        return {
          label: pl?.title || "Spotify Playlist",
          tracks: list.slice(0, 30).map(toDiscordQueuedTrack).filter(Boolean)
        };
      }
      const pl = (state?.playlists || []).find((p) => p.id === pid);
      const cacheKey = `playlist:${pid}`;
      let list = collectionCache[cacheKey]?.tracks;
      if (!Array.isArray(list) || !list.length) {
        if (invoke) {
          const fetched = await invoke("browse_playlist_tracks", { playlistId: pid });
          if (Array.isArray(fetched) && fetched.length) {
            list = fetched;
            collectionCache[cacheKey] = { tracks: fetched, ts: Date.now() };
            trimCacheObject(collectionCache, 36);
          }
        }
      }
      if (!Array.isArray(list) || !list.length) {
        throw new Error(`Could not load tracks for "${pl?.title || "playlist"}".`);
      }
      return {
        label: pl?.title || "Playlist",
        tracks: list.slice(0, 30).map(toDiscordQueuedTrack).filter(Boolean)
      };
    }
    throw new Error("Select a track or playlist to play through the FREQ Bot.");
  }

  function renderSocials() {
    const main = $("main-view");
    const socials = getSocialsState();
    const candidates = collectSocialStoryCandidates();

    if (!candidates.some((c) => c.key === socialStoryTrackKey)) {
      socialStoryTrackKey = candidates[0].key;
    }
    const chosenCandidate = candidates.find((c) => c.key === socialStoryTrackKey) || candidates[0];
    const storyTrack = chosenCandidate.track;
    const storyLyric = resolveStoryLyricLine(storyTrack);
    const storyStyle = socials.instagram_story_style || "studio";
    const includeLyric = !!socials.instagram_include_lyric;

    // Resolve Discord active guild & voice channel selection
    const guilds = socials.discord_guilds;
    if (socials.discord_connected) {
      if (!socialSelectedGuildId || !guilds.some((g) => g.id === socialSelectedGuildId)) {
        socialSelectedGuildId = socials.discord_active_guild_id || guilds[0]?.id || "";
      }
    }
    const activeGuild = guilds.find((g) => g.id === socialSelectedGuildId) || guilds[0] || null;
    const voiceChannels = Array.isArray(activeGuild?.voice_channels) ? activeGuild.voice_channels : [];
    if (voiceChannels.length) {
      if (!socialSelectedChannelId || !voiceChannels.some((c) => c.id === socialSelectedChannelId)) {
        socialSelectedChannelId =
          (socials.discord_active_channel_id && voiceChannels.some((c) => c.id === socials.discord_active_channel_id)
            ? socials.discord_active_channel_id
            : voiceChannels[0].id);
      }
    } else if (!socialSelectedChannelId && socials.discord_active_channel_id) {
      socialSelectedChannelId = socials.discord_active_channel_id;
    }

    const cur = currentTrack();
    const queueCount = isSpotifyMode() ? spQueue.length : (state?.tracks?.length || 0);
    const likedCount = isSpotifyMode() ? (state?.spotify_liked_tracks?.length || 0) : (state?.liked_tracks?.length || 0);
    const playlists = isSpotifyMode() ? (state?.spotify_playlists || []) : (state?.playlists || []);

    const discordDisplayName = socials.discord_global_name || socials.discord_username || "Discord Account";
    const discordInitials = discordDisplayName.slice(0, 2).toUpperCase();
    const slashCommand = cur
      ? `/freq play ${socialTrackLink(cur)}`
      : "/freq join";

    main.innerHTML = `
      <div class="shelf-header">
        <div>
          <div class="shelf-kicker">SHARE &amp; COMMUNITY</div>
          <h1 class="shelf-title">Socials</h1>
        </div>
        <div class="socials-header-note">Friends, Discord &amp; Instagram</div>
      </div>

      <div class="socials-grid">
        <!-- LEFT: INSTAGRAM STORY STUDIO -->
        <section class="panel-box socials-card" aria-label="Instagram Story Sharing">
          <div class="socials-card-head">
            <div class="socials-platform-id">
              <span class="socials-icon socials-icon-ig" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="2" width="20" height="20" rx="5"/><path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z"/><line x1="17.5" y1="6.5" x2="17.51" y2="6.5"/></svg>
              </span>
              <div>
                <h3>Instagram Story</h3>
                <p class="socials-card-sub">One-click 9:16 Story card export${socials.instagram_shares_count > 0 ? ` • ${socials.instagram_shares_count} shared` : ""}</p>
              </div>
            </div>
            <button type="button" id="btn-ig-connection" class="ig-conn-indicator ${socials.instagram_connected ? "is-connected" : "is-disconnected"}" title="${socials.instagram_connected ? "Manage connected Instagram account" : "Click to log in to Instagram"}">
              <span class="ig-conn-dot" aria-hidden="true"></span>
              <span class="ig-conn-label">${socials.instagram_connected ? `Connected${socials.instagram_handle ? ` • @${esc(socials.instagram_handle)}` : ""}` : "Connect Instagram"}</span>
            </button>
          </div>

          ${!socials.instagram_connected ? `
            <div class="ig-compact-note">
              <div>
                <h4>Story Studio Ready</h4>
                <p>Connect your Instagram account to customize and export 9:16 track cards with synced lyrics.</p>
              </div>
            </div>
          ` : ""}
          <div class="ig-studio-layout"${socials.instagram_connected ? "" : ' style="display:none"'}>
            <div class="ig-story-stage">
              <div class="ig-story-frame">
                <canvas id="ig-story-canvas" width="540" height="960" aria-label="Instagram Story preview"></canvas>
              </div>
            </div>

            <div class="ig-story-controls">
              <div class="socials-field">
                <label for="ig-track-select">Track to Share</label>
                <select id="ig-track-select" class="select-input">
                  ${candidates.map((c) => `
                    <option value="${esc(c.key)}" ${c.key === socialStoryTrackKey ? "selected" : ""}>
                      [${esc(c.badge)}] ${esc(c.track.title)} — ${esc(c.track.artist)}
                    </option>
                  `).join("")}
                </select>
              </div>

              <div class="socials-field">
                <label>Card Style</label>
                <div class="socials-seg" role="tablist" aria-label="Instagram Story card style">
                  <button type="button" class="socials-seg-btn ${storyStyle === "studio" ? "active" : ""}" data-ig-style="studio">Studio Blur</button>
                  <button type="button" class="socials-seg-btn ${storyStyle === "minimal" ? "active" : ""}" data-ig-style="minimal">Vinyl Minimal</button>
                  <button type="button" class="socials-seg-btn ${storyStyle === "lyrics" ? "active" : ""}" data-ig-style="lyrics">Midnight Lyrics</button>
                </div>
              </div>

              <div class="socials-field">
                <label for="ig-handle-input">Instagram Handle (optional watermark)</label>
                <input id="ig-handle-input" class="text-input" type="text" maxlength="32" placeholder="@yourhandle" value="${esc(socials.instagram_handle ? `@${socials.instagram_handle}` : "")}" />
              </div>

              <label class="socials-check-row">
                <input id="ig-include-lyric" type="checkbox" ${includeLyric ? "checked" : ""} />
                <span>Include synced lyric quote on card</span>
              </label>

              <div class="ig-primary-actions">
                <button type="button" id="btn-ig-share-story" class="btn-instagram" ${socialStoryBusy ? "disabled" : ""}>
                  ${socialStoryBusy ? "Preparing Story..." : "Share to Instagram Story"}
                </button>
              </div>

              <div class="ig-secondary-actions">
                <button type="button" id="btn-ig-copy-img" class="btn-secondary">Copy Image</button>
                <button type="button" id="btn-ig-save-png" class="btn-secondary">Save 1080×1920</button>
                <button type="button" id="btn-ig-copy-link" class="btn-secondary">Copy Link</button>
                <button type="button" id="btn-ig-open-folder" class="btn-secondary">Stories Folder</button>
              </div>

              <p class="socials-footnote">
                One click generates a crisp 1080×1920 PNG, copies it to your clipboard, saves it to your local Stories folder, and opens Instagram ready to drop into your Story with a Link Sticker.
              </p>
            </div>
          </div>
        </section>

        <!-- RIGHT: DISCORD ACCOUNT & FREQ BOT PLAYTHROUGH -->
        <section class="panel-box socials-card" aria-label="Discord Account and FREQ Bot">
          <div class="socials-card-head">
            <div class="socials-platform-id">
              <span class="socials-icon socials-icon-dc" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M20.317 4.37a19.79 19.79 0 0 0-4.885-1.515.074.074 0 0 0-.079.037c-.21.375-.444.864-.608 1.25a18.27 18.27 0 0 0-5.487 0 12.64 12.64 0 0 0-.617-1.25.077.077 0 0 0-.079-.037A19.736 19.736 0 0 0 3.677 4.37a.07.07 0 0 0-.032.027C.533 9.046-.32 13.58.099 18.057a.082.082 0 0 0 .031.057 19.9 19.9 0 0 0 5.993 3.03.078.078 0 0 0 .084-.028c.462-.63.874-1.295 1.226-1.994a.076.076 0 0 0-.041-.106 13.107 13.107 0 0 1-1.872-.892.077.077 0 0 1-.008-.128 10.2 10.2 0 0 0 .372-.292.074.074 0 0 1 .077-.01c3.928 1.793 8.18 1.793 12.062 0a.074.074 0 0 1 .078.01c.12.098.246.198.373.292a.077.077 0 0 1-.006.127 12.299 12.299 0 0 1-1.873.892.077.077 0 0 0-.041.107c.36.698.772 1.362 1.225 1.993a.076.076 0 0 0 .084.028 19.839 19.839 0 0 0 6.002-3.03.077.077 0 0 0 .032-.054c.5-5.177-.838-9.674-3.549-13.66a.061.061 0 0 0-.031-.028zM8.02 15.33c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.956-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.956 2.418-2.157 2.418zm7.975 0c-1.183 0-2.157-1.085-2.157-2.419 0-1.333.955-2.419 2.157-2.419 1.21 0 2.176 1.096 2.157 2.42 0 1.333-.946 2.418-2.157 2.418z"/></svg>
              </span>
              <div>
                <h3>Discord &amp; FREQ Bot</h3>
                <p class="socials-card-sub">${socials.discord_connected ? (socials.discord_bot_in_voice ? `Active in #${esc(socials.discord_active_channel_name || "Voice")}` : "Connected — ready to summon FREQ Bot") : "Stream your listening session to Discord"}</p>
              </div>
            </div>
            ${socials.discord_connected ? `
              <button type="button" id="btn-dc-toggle-setup" class="btn-secondary">${socialDiscordSetupOpen ? "Hide Bot Setup" : "Bot Setup"}</button>
            ` : ""}
          </div>

          ${(() => {
            const dsMeta = getDiscordStreamUiMeta();
            return `
              <div id="socials-discord-stream-card" class="dc-live-stream-card ${dsMeta.stateClass}">
                <div class="dc-live-stream-meta">
                  <div class="dc-live-stream-title-row">
                    <span class="dc-live-stream-dot" id="socials-discord-stream-dot" aria-hidden="true"></span>
                    <h4>Live Stream to Discord</h4>
                  </div>
                  <p id="socials-discord-stream-status" class="dc-live-stream-sub">${esc(dsMeta.statusText)}</p>
                </div>
                <button type="button" id="socials-btn-discord-stream" class="btn-discord dc-live-stream-toggle ${discordStream.enabled ? "is-active" : ""}" aria-pressed="${discordStream.enabled ? "true" : "false"}">
                  ${esc(dsMeta.btnLabel)}
                </button>
              </div>
            `;
          })()}

          ${!socials.discord_connected ? "" : `
            <div class="dc-account-bar">
              <div class="dc-account-meta">
                <div class="dc-avatar">
                  ${safeImageUrl(socials.discord_avatar_url)
                    ? `<img src="${esc(safeImageUrl(socials.discord_avatar_url))}" alt="${esc(discordDisplayName)}" />`
                    : `<span>${esc(discordInitials)}</span>`}
                </div>
                <div>
                  <div class="dc-account-name">${esc(discordDisplayName)}</div>
                  <div class="dc-account-handle">@${esc(socials.discord_username || "discord")} • ${guilds.length} server${guilds.length === 1 ? "" : "s"}</div>
                </div>
              </div>
              <button type="button" id="btn-dc-disconnect" class="btn-secondary">Disconnect</button>
            </div>

            ${socialDiscordSetupOpen ? `
              <div class="dc-setup-drawer">
                <div class="socials-field">
                  <label for="dc-bridge-url">FREQ Bot Voice Bridge URL (optional live audio relay)</label>
                  <input id="dc-bridge-url" class="text-input" type="url" placeholder="http://127.0.0.1:43825" value="${esc(socials.discord_bot_bridge_url)}" />
                </div>
                <div class="socials-field">
                  <label for="dc-bot-token">Discord Bot Token ${socials.discord_has_bot_token ? "(saved locally — enter new to replace)" : "(optional — lists server voice channels)"}</label>
                  <input id="dc-bot-token" class="text-input" type="password" placeholder="${socials.discord_has_bot_token ? "••••••••••••••••" : "Paste FREQ Bot token from Developer Portal"}" autocomplete="off" />
                </div>
                <div class="settings-actions">
                  <button type="button" id="btn-dc-save-bot-cfg" class="btn-primary">Save Bot Settings</button>
                </div>
              </div>
            ` : ""}

            <div class="dc-section">
              <div class="dc-section-head">
                <h4>1. Summon FREQ Bot to Voice Channel</h4>
                <div class="dc-inline-actions">
                  <button type="button" id="btn-dc-invite-bot" class="btn-secondary">Invite FREQ Bot</button>
                  <button type="button" id="btn-dc-refresh-ch" class="btn-secondary">Refresh Channels</button>
                </div>
              </div>

              <div class="dc-selector-grid">
                <div class="socials-field">
                  <label for="dc-guild-select">Discord Server</label>
                  <select id="dc-guild-select" class="select-input">
                    ${guilds.length
                      ? guilds.map((g) => `<option value="${esc(g.id)}" ${g.id === socialSelectedGuildId ? "selected" : ""}>${esc(g.name)}${g.bot_present ? " (FREQ Bot ready)" : ""}</option>`).join("")
                      : `<option value="">No servers found</option>`}
                  </select>
                </div>

                <div class="socials-field">
                  <label for="dc-channel-select">Voice Channel</label>
                  ${voiceChannels.length ? `
                    <select id="dc-channel-select" class="select-input">
                      ${voiceChannels.map((ch) => `<option value="${esc(ch.id)}" data-ch-name="${esc(ch.name)}" ${ch.id === socialSelectedChannelId ? "selected" : ""}>${ch.kind === "stage" ? "Stage • " : "Voice • "}${esc(ch.name)}</option>`).join("")}
                    </select>
                  ` : `
                    <input id="dc-channel-manual" class="text-input" type="text" placeholder="Enter voice channel name or ID (e.g., Lounge)" value="${esc(socialManualChannelName || socials.discord_active_channel_name)}" />
                  `}
                </div>
              </div>

              <div class="dc-summon-row">
                <button type="button" id="btn-dc-summon" class="btn-discord" ${!activeGuild ? "disabled" : ""}>
                  ${socials.discord_bot_in_voice ? `Move FREQ Bot to Channel` : `Pull FREQ Bot into Channel`}
                </button>
                ${socials.discord_bot_in_voice ? `
                  <button type="button" id="btn-dc-leave" class="btn-secondary">Leave Voice</button>
                ` : ""}
              </div>
            </div>

            <div class="dc-section">
              <div class="dc-section-head">
                <h4>2. Play Playlist or Track in Discord</h4>
              </div>

              <div class="dc-play-row">
                <select id="dc-source-select" class="select-input">
                  <optgroup label="Live Playback">
                    <option value="current_track" ${socialDiscordSourceKey === "current_track" ? "selected" : ""}>Current Track${cur ? `: ${esc(cur.title)}` : " (none playing)"}</option>
                    <option value="current_queue" ${socialDiscordSourceKey === "current_queue" ? "selected" : ""}>Current Queue (${queueCount} tracks)</option>
                    <option value="liked_music" ${socialDiscordSourceKey === "liked_music" ? "selected" : ""}>Liked Music (${likedCount} tracks)</option>
                  </optgroup>
                  ${playlists.length ? `
                    <optgroup label="Your Playlists">
                      ${playlists.map((pl) => `
                        <option value="playlist:${esc(pl.id)}" ${socialDiscordSourceKey === `playlist:${pl.id}` ? "selected" : ""}>
                          Playlist: ${esc(pl.title)}${pl.item_count ? ` (${pl.item_count})` : ""}
                        </option>
                      `).join("")}
                    </optgroup>
                  ` : ""}
                </select>
                <button type="button" id="btn-dc-play-source" class="btn-primary" ${socialDiscordBusy ? "disabled" : ""}>
                  ${socialDiscordBusy ? "Sending..." : "Play in Channel"}
                </button>
              </div>

              <div class="dc-cmd-box">
                <span class="dc-cmd-text" title="${esc(slashCommand)}">${esc(slashCommand)}</span>
                <button type="button" id="btn-dc-copy-cmd" class="btn-secondary" style="height:26px;padding:0 10px;font-size:11.5px">Copy /freq</button>
              </div>
            </div>

            ${(socials.discord_bot_in_voice || socials.discord_bot_queue.length > 0) ? `
              <div class="dc-queue-panel">
                <div class="dc-queue-head">
                  <div>
                    <div class="dc-queue-title">
                      ${socials.discord_bot_in_voice ? `FREQ Bot in #${esc(socials.discord_active_channel_name || "Voice")}` : "FREQ Bot Queue"}
                    </div>
                    <div class="dc-queue-sub">
                      ${socials.discord_bot_queue.length
                        ? `${socials.discord_bot_paused ? "Paused" : "Playing"} • ${socials.discord_bot_queue.length} track${socials.discord_bot_queue.length === 1 ? "" : "s"} queued`
                        : "Connected in voice — choose a track or playlist above"}
                    </div>
                  </div>
                  <div class="dc-bot-controls">
                    <button type="button" class="btn-secondary" data-dc-ctl="pause_resume">${socials.discord_bot_paused ? "Resume" : "Pause"}</button>
                    <button type="button" class="btn-secondary" data-dc-ctl="skip" ${socials.discord_bot_queue.length === 0 ? "disabled" : ""}>Skip</button>
                    <button type="button" class="btn-secondary" data-dc-ctl="clear" ${socials.discord_bot_queue.length === 0 ? "disabled" : ""}>Clear</button>
                  </div>
                </div>

                ${socials.discord_bot_queue.length ? `
                  <div class="dc-queue-list">
                    ${socials.discord_bot_queue.slice(0, 6).map((qt, idx) => `
                      <div class="dc-queue-row ${idx === 0 ? "is-now" : ""}">
                        <span class="dc-queue-idx">${idx === 0 ? "NOW" : idx + 1}</span>
                        <div class="dc-queue-meta">
                          <div class="dc-queue-track">${esc(qt.title)}</div>
                          <div class="dc-queue-artist">${esc(qt.artist)}</div>
                        </div>
                        <span class="dc-queue-dur">${qt.duration_sec ? fmtTime(qt.duration_sec) : ""}</span>
                      </div>
                    `).join("")}
                    ${socials.discord_bot_queue.length > 6 ? `<div class="dc-queue-more">+ ${socials.discord_bot_queue.length - 6} more tracks queued</div>` : ""}
                  </div>
                ` : ""}
              </div>
            ` : ""}

            <div class="dc-toggles">
              <label class="socials-check-row">
                <input id="dc-sync-playback" type="checkbox" ${socials.discord_sync_playback ? "checked" : ""} />
                <span>Mirror FREQ playback changes to the FREQ Bot</span>
              </label>
              <label class="socials-check-row">
                <input id="dc-rich-presence" type="checkbox" ${socials.discord_rich_presence ? "checked" : ""} />
                <span>Show current FREQ track on Discord Rich Presence</span>
              </label>
            </div>
          `}
        </section>
      </div>
    `;

    // Render live Instagram Story canvas preview
    const seq = ++socialCanvasRenderSeq;
    const previewCanvas = $("ig-story-canvas");
    const renderPreviewCanvas = () => {
      if (seq !== socialCanvasRenderSeq) return;
      const handleNow = String($("ig-handle-input")?.value || socials.instagram_handle || "").trim();
      const incLyricNow = $("ig-include-lyric") ? !!$("ig-include-lyric").checked : includeLyric;
      drawInstagramStoryCanvas(previewCanvas, {
        track: storyTrack,
        style: storyStyle,
        handle: handleNow,
        includeLyric: incLyricNow,
        lyric: storyLyric
      });
    };
    renderPreviewCanvas();

    // Wire Instagram Story studio controls
    $("btn-ig-connection")?.addEventListener("click", () => {
      openInstagramConnectModal("quick");
    });

    $("ig-track-select")?.addEventListener("change", (e) => {
      socialStoryTrackKey = e.target.value;
      renderSocials();
    });

    main.querySelectorAll("[data-ig-style]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const nextStyle = btn.dataset.igStyle;
        if (!nextStyle) return;
        if (state?.socials) state.socials.instagram_story_style = nextStyle;
        renderSocials();
        try {
          await invoke?.("update_social_preferences", { patch: { instagram_story_style: nextStyle } });
        } catch {}
      });
    });

    clearTimeout(socialIgHandleTimer);
    $("ig-handle-input")?.addEventListener("input", (e) => {
      const clean = String(e.target.value || "").trim().replace(/^@+/, "").slice(0, 32);
      if (state?.socials) state.socials.instagram_handle = clean;
      renderPreviewCanvas();
      clearTimeout(socialIgHandleTimer);
      socialIgHandleTimer = setTimeout(() => {
        invoke?.("update_social_preferences", { patch: { instagram_handle: clean } }).catch(() => {});
      }, 450);
    });

    $("ig-include-lyric")?.addEventListener("change", (e) => {
      const val = !!e.target.checked;
      if (state?.socials) state.socials.instagram_include_lyric = val;
      renderPreviewCanvas();
      invoke?.("update_social_preferences", { patch: { instagram_include_lyric: val } }).catch(() => {});
    });

    const getCurrentStoryOpts = () => ({
      track: storyTrack,
      style: storyStyle,
      handle: String($("ig-handle-input")?.value || socials.instagram_handle || "").trim(),
      includeLyric: $("ig-include-lyric") ? !!$("ig-include-lyric").checked : includeLyric,
      lyric: storyLyric
    });

    $("btn-ig-share-story")?.addEventListener("click", async () => {
      if (socialStoryBusy) return;
      socialStoryBusy = true;
      renderSocials();
      try {
        const exp = await buildInstagramStoryExport(getCurrentStoryOpts());
        const link = socialTrackLink(storyTrack);
        const shareText = `Listening to ${storyTrack.title} by ${storyTrack.artist} on FREQ — ${link}`;

        // Try native OS / mobile share sheet with image file first
        if (exp.blob && navigator.canShare && typeof File !== "undefined") {
          const file = new File([exp.blob], exp.filename, { type: "image/png" });
          if (navigator.canShare({ files: [file] })) {
            try {
              await navigator.share({ files: [file], title: `${storyTrack.title} — FREQ`, text: shareText });
              await invoke?.("save_instagram_story_card", { filename: exp.filename, pngBase64: exp.base64, openInstagram: false });
              showToast("Shared Story card via system share sheet.", false);
              return;
            } catch (err) {
              if (err && err.name === "AbortError") return;
            }
          }
        }

        // Desktop one-click flow: copy image to clipboard + save 1080x1920 PNG + launch Instagram
        let copiedImage = false;
        if (exp.blob && navigator.clipboard && typeof ClipboardItem !== "undefined") {
          try {
            await navigator.clipboard.write([new ClipboardItem({ "image/png": exp.blob })]);
            copiedImage = true;
          } catch {}
        }
        if (invoke) {
          await invoke("save_instagram_story_card", {
            filename: exp.filename,
            pngBase64: exp.base64,
            openInstagram: true
          });
        }
        showToast(
          copiedImage
            ? "Story card copied & saved (1080×1920) — opening Instagram!"
            : "Story card saved (1080×1920) — opening Instagram!",
          false
        );
      } catch (err) {
        showToast(`Could not prepare Instagram Story: ${String(err)}`, true);
      } finally {
        socialStoryBusy = false;
        if (activeTab === "socials") renderSocials();
      }
    });

    $("btn-ig-copy-img")?.addEventListener("click", async () => {
      try {
        const exp = await buildInstagramStoryExport(getCurrentStoryOpts());
        if (exp.blob && navigator.clipboard && typeof ClipboardItem !== "undefined") {
          await navigator.clipboard.write([new ClipboardItem({ "image/png": exp.blob })]);
          showToast("1080×1920 Story card copied to clipboard.", false);
        } else {
          await invoke?.("save_instagram_story_card", { filename: exp.filename, pngBase64: exp.base64, openInstagram: false });
          showToast("Clipboard image blocked here — saved Story PNG instead.", false);
        }
      } catch (err) {
        showToast(`Could not copy Story image: ${String(err)}`, true);
      }
    });

    $("btn-ig-save-png")?.addEventListener("click", async () => {
      try {
        const exp = await buildInstagramStoryExport(getCurrentStoryOpts());
        if (invoke) {
          await invoke("save_instagram_story_card", { filename: exp.filename, pngBase64: exp.base64, openInstagram: false });
          showToast(`Saved ${exp.filename} to your Stories folder.`, false);
        } else {
          const a = document.createElement("a");
          a.href = exp.dataUrl;
          a.download = exp.filename;
          a.click();
          showToast(`Downloaded ${exp.filename}.`, false);
        }
      } catch (err) {
        showToast(`Could not save Story PNG: ${String(err)}`, true);
      }
    });

    $("btn-ig-copy-link")?.addEventListener("click", async () => {
      const link = socialTrackLink(storyTrack);
      try {
        await navigator.clipboard.writeText(link);
        showToast("Track link copied for your Instagram Link Sticker.", false);
      } catch {
        showToast(link, false);
      }
    });

    $("btn-ig-open-folder")?.addEventListener("click", async () => {
      try {
        await invoke?.("open_instagram_stories_folder");
      } catch (err) {
        showToast(String(err), true);
      }
    });

    // Wire Discord Account & FREQ Bot controls
    $("socials-btn-discord-stream")?.addEventListener("click", () => {
      toggleDiscordStream();
    });

    $("btn-dc-copy-uri")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(socials.discord_redirect_uri);
        showToast("Copied Discord OAuth2 Redirect URI.", false);
      } catch {
        showToast(socials.discord_redirect_uri, false);
      }
    });

    $("btn-dc-connect")?.addEventListener("click", async () => {
      const cid = String($("dc-client-id")?.value || "").trim();
      const secret = String($("dc-client-secret")?.value || "").trim();
      socialDiscordBusy = true;
      renderSocials();
      try {
        await invoke?.("start_discord_signin", { clientId: cid, clientSecret: secret });
      } catch (err) {
        showToast(String(err), true);
      } finally {
        socialDiscordBusy = false;
        if (activeTab === "socials") renderSocials();
      }
    });

    $("btn-dc-toggle-setup")?.addEventListener("click", () => {
      socialDiscordSetupOpen = !socialDiscordSetupOpen;
      renderSocials();
    });

    $("btn-dc-disconnect")?.addEventListener("click", async () => {
      try {
        await invoke?.("disconnect_discord");
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("btn-dc-save-bot-cfg")?.addEventListener("click", async () => {
      const bridgeUrl = String($("dc-bridge-url")?.value || "").trim();
      const botToken = String($("dc-bot-token")?.value || "").trim();
      const patch = { discord_bot_bridge_url: bridgeUrl };
      if (botToken) patch.discord_bot_token = botToken;
      try {
        await invoke?.("update_social_preferences", { patch });
        socialDiscordSetupOpen = false;
        showToast("Saved FREQ Bot settings.", false);
        renderSocials();
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("dc-guild-select")?.addEventListener("change", async (e) => {
      socialSelectedGuildId = e.target.value;
      socialSelectedChannelId = "";
      renderSocials();
      if (socialSelectedGuildId) {
        invoke?.("refresh_discord_voice_channels", { guildId: socialSelectedGuildId }).catch(() => {});
      }
    });

    $("dc-channel-select")?.addEventListener("change", (e) => {
      socialSelectedChannelId = e.target.value;
    });

    $("dc-channel-manual")?.addEventListener("input", (e) => {
      socialManualChannelName = String(e.target.value || "");
    });

    $("btn-dc-invite-bot")?.addEventListener("click", async () => {
      try {
        await invoke?.("invite_discord_bot", { guildId: socialSelectedGuildId || null });
        showToast("Opened FREQ Bot invite in your browser.", false);
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("btn-dc-refresh-ch")?.addEventListener("click", async () => {
      if (!socialSelectedGuildId) return;
      try {
        await invoke?.("refresh_discord_voice_channels", { guildId: socialSelectedGuildId });
        showToast("Refreshed server voice channels.", false);
      } catch (err) {
        showToast(String(err), true);
      }
    });

    const summonBotToSelectedChannel = async () => {
      if (!socialSelectedGuildId) {
        throw new Error("Choose a Discord server first.");
      }
      let chId = socialSelectedChannelId;
      let chName = "";
      const sel = $("dc-channel-select");
      if (sel) {
        chId = sel.value;
        chName = sel.options[sel.selectedIndex]?.dataset?.chName || sel.options[sel.selectedIndex]?.textContent || "Voice";
      } else {
        const manual = String($("dc-channel-manual")?.value || socialManualChannelName || "").trim();
        if (!manual) throw new Error("Enter a Discord voice channel name or ID first.");
        chId = manual;
        chName = manual;
      }
      await invoke?.("discord_bot_summon", {
        guildId: socialSelectedGuildId,
        channelId: chId,
        channelName: chName.replace(/^(Voice|Stage)\s*•\s*/i, "")
      });
    };

    $("btn-dc-summon")?.addEventListener("click", async () => {
      try {
        await summonBotToSelectedChannel();
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("btn-dc-leave")?.addEventListener("click", async () => {
      try {
        await invoke?.("discord_bot_control", { action: "leave" });
      } catch (err) {
        showToast(String(err), true);
      }
    });

    $("dc-source-select")?.addEventListener("change", (e) => {
      socialDiscordSourceKey = e.target.value;
    });

    $("btn-dc-play-source")?.addEventListener("click", async () => {
      if (socialDiscordBusy) return;
      socialDiscordBusy = true;
      renderSocials();
      try {
        if (!socials.discord_bot_in_voice && socialSelectedGuildId) {
          await summonBotToSelectedChannel();
        }
        const resolved = await resolveDiscordPlaythroughSelection(socialDiscordSourceKey);
        await invoke?.("discord_bot_play_selection", {
          tracks: resolved.tracks,
          label: resolved.label
        });
      } catch (err) {
        showToast(String(err), true);
      } finally {
        socialDiscordBusy = false;
        if (activeTab === "socials") renderSocials();
      }
    });

    $("btn-dc-copy-cmd")?.addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(slashCommand);
        showToast("Copied Discord /freq command to clipboard.", false);
      } catch {
        showToast(slashCommand, false);
      }
    });

    main.querySelectorAll("[data-dc-ctl]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        const action = btn.dataset.dcCtl;
        if (!action) return;
        try {
          await invoke?.("discord_bot_control", { action });
        } catch (err) {
          showToast(String(err), true);
        }
      });
    });

    $("dc-sync-playback")?.addEventListener("change", (e) => {
      invoke?.("update_social_preferences", { patch: { discord_sync_playback: !!e.target.checked } }).catch(() => {});
    });

    $("dc-rich-presence")?.addEventListener("change", (e) => {
      invoke?.("update_social_preferences", { patch: { discord_rich_presence: !!e.target.checked } }).catch(() => {});
    });
  }

  const navHistory = [];
  let navHistoryIdx = -1;
  let isApplyingNavHistory = false;

  function captureNavEntry() {
    return {
      tab: activeTab,
      artistInfoName: activeTab === "artist-info" ? String(artistInfoName || "") : "",
      collectionView: activeTab === "collection" && collectionView ? { ...collectionView } : null,
      exploreGenreFilter: activeTab === "explore" ? String(exploreGenreFilter || "") : "",
      exploreSubMode: activeTab === "explore" ? String(exploreSubMode || "feed") : "feed",
      helpSubTab: activeTab === "help" ? String(helpSubTab || "") : "",
    };
  }

  function navEntryKey(e) {
    if (!e) return "";
    if (e.tab === "artist-info") return `artist-info:${(e.artistInfoName || "").toLowerCase()}`;
    if (e.tab === "collection") {
      const cv = e.collectionView || {};
      return `collection:${cv.kind || ""}:${cv.id || ""}:${cv.title || ""}`;
    }
    if (e.tab === "explore") return `explore:${(e.exploreSubMode || "feed")}:${(e.exploreGenreFilter || "").toLowerCase()}`;
    if (e.tab === "help") return `help:${e.helpSubTab || ""}`;
    return String(e.tab || "home");
  }

  function updateNavHistoryButtons() {
    const backBtn = $("btn-nav-back");
    const fwdBtn = $("btn-nav-forward");
    if (backBtn) backBtn.disabled = navHistoryIdx <= 0;
    if (fwdBtn) fwdBtn.disabled = navHistoryIdx < 0 || navHistoryIdx >= navHistory.length - 1;
  }

  function recordNavHistory() {
    if (isApplyingNavHistory) {
      updateNavHistoryButtons();
      return;
    }
    const entry = captureNavEntry();
    const key = navEntryKey(entry);
    if (navHistoryIdx < 0 || !navHistory.length) {
      navHistory.push(entry);
      navHistoryIdx = 0;
    } else if (navEntryKey(navHistory[navHistoryIdx]) !== key) {
      navHistory.splice(navHistoryIdx + 1);
      navHistory.push(entry);
      if (navHistory.length > 80) {
        navHistory.shift();
      }
      navHistoryIdx = navHistory.length - 1;
    } else {
      navHistory[navHistoryIdx] = entry;
    }
    updateNavHistoryButtons();
  }

  function navigateHistory(delta) {
    const targetIdx = navHistoryIdx + delta;
    if (targetIdx < 0 || targetIdx >= navHistory.length) return false;
    navHistoryIdx = targetIdx;
    const entry = navHistory[navHistoryIdx];
    isApplyingNavHistory = true;
    try {
      clearGuideSpotlight();
      if (stageOpen) closeLyricsStage();
      activeTab = entry.tab || "home";
      if (activeTab === "artist-info") {
        artistInfoName = entry.artistInfoName || "";
        if (artistInfoName) {
          ensureArtistInfoLoaded(artistInfoName, "", artistInfoName);
        }
      } else if (activeTab === "collection") {
        collectionView = entry.collectionView ? { ...entry.collectionView } : null;
        if (!collectionView) activeTab = "home";
      } else if (activeTab === "explore") {
        exploreGenreFilter = entry.exploreGenreFilter || "";
        exploreSubMode = entry.exploreSubMode || "feed";
      } else if (activeTab === "help" && entry.helpSubTab) {
        helpSubTab = entry.helpSubTab;
      }
      renderAll();
    } finally {
      isApplyingNavHistory = false;
      updateNavHistoryButtons();
    }
    return true;
  }

  function renderMain() {
    if (!state) return;
    recordNavHistory();
    cleanupCarouselObservers();
    // Leaving Now Playing immediately hands audio back to Official Track so Video never plays hidden
    if (activeTab !== "nowplaying" && npVideoAudioOwned) {
      releaseNpVideoAudioOwnership({ resumeNative: true });
    }
    // Leaving an Artist page immediately releases ephemeral discography & tracklist memory
    if (
      activeTab !== "collection" ||
      !collectionView ||
      (collectionView.kind !== "playlist_artist" && collectionView.kind !== "sp_playlist_artist")
    ) {
      releaseArtistDiscographyMemory();
    }
    $("main-view")?.classList.toggle(
      "is-orbit-view",
      activeTab === "explore" && !isSpotifyMode() && exploreSubMode === "orbit"
    );
    if (activeTab === "home") renderHome();
    else if (activeTab === "library") renderLibrary();
    else if (activeTab === "collection") renderCollectionView();
    else if (activeTab === "explore") renderExplore();
    else if (activeTab === "nowplaying") renderNowPlaying();
    else if (activeTab === "stats") renderStats();
    else if (activeTab === "socials") renderSocials();
    else if (activeTab === "artist-info") renderArtistInfo();
    else if (activeTab === "settings") renderSettings();
    else if (activeTab === "help") renderHelp();
    mountExperienceTip();
  }

  let liveThemeRescanRaf = 0;
  function scheduleLiveThemeRescan() {
    if (liveThemeRescanRaf) return;
    liveThemeRescanRaf = requestAnimationFrame(() => {
      liveThemeRescanRaf = 0;
      window.FreqWinterSnow?.rescan();
      window.FreqIslandLife?.rescan();
    });
  }

  function applyFullscreenUiState() {
    document.body.classList.toggle("app-fullscreen", !!state?.fullscreen_mode);
  }

  function toggleAppFullscreen(nextEnabled) {
    const enabled = Boolean(nextEnabled);
    if (state) state.fullscreen_mode = enabled;
    applyFullscreenUiState();
    invoke?.("update_settings", { patch: { fullscreen_mode: enabled } });
    showToast(
      enabled
        ? "Fullscreen mode enabled (press F11 anytime to exit)."
        : "Exited fullscreen mode.",
      false
    );
    if (activeTab === "settings") renderSettings();
  }

  function renderAll(opts = {}) {
    if (state) {
      evaluateAchievements(!achievementsBootstrapped);
      achievementsBootstrapped = true;
    }
    applyFullscreenUiState();
    renderUpdateBanner();
    renderTopAndSidebar();
    renderTransport();
    if (!opts.skipMain) {
      renderMain();
    }
    if (stageOpen) renderLyricsStage();
    if (launcherOpen) renderLauncher();
    if (!opts.skipMain) {
      scheduleLiveThemeRescan();
    }
  }

  async function init() {
    // Wire static controls
    $("btn-hamburger").onclick = () => {
      $("sidebar").classList.toggle("collapsed");
      requestAnimationFrame(() => {
        window.FreqIslandLife?.rescan();
      });
      setTimeout(() => {
        window.FreqIslandLife?.rescan();
      }, 240);
    };
    $("btn-brand-home").onclick = () => { clearGuideSpotlight(); activeTab = "home"; renderAll(); };
    $("btn-nav-back")?.addEventListener("click", () => navigateHistory(-1));
    $("btn-nav-forward")?.addEventListener("click", () => navigateHistory(1));
    window.addEventListener("mousedown", (e) => {
      if (e.button === 3 || e.button === 4) e.preventDefault();
    }, true);
    window.addEventListener("mouseup", (e) => {
      if (e.button === 3) {
        e.preventDefault();
        navigateHistory(-1);
      } else if (e.button === 4) {
        e.preventDefault();
        navigateHistory(1);
      }
    }, true);
    window.addEventListener("keydown", (e) => {
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        if (e.key === "ArrowLeft") {
          e.preventDefault();
          navigateHistory(-1);
        } else if (e.key === "ArrowRight") {
          e.preventDefault();
          navigateHistory(1);
        }
      }
    });
    updateNavHistoryButtons();
    async function refreshCurrentPage() {
      const btn = $("btn-refresh");
      btn?.classList.add("spinning");
      try {
        if (activeTab === "explore" && !isSpotifyMode()) {
          if (exploreSubMode === "orbit") {
            const target = orbitState.data?.center || orbitState.query || cleanArtist(currentTrack()?.artist || "Ben Howard");
            await loadArtistOrbit(target, { preserveTrail: true, forceRefresh: true });
            showToast(`Refreshed Artist Orbit for ${target}.`, false);
            return;
          }
          if (exploreSubMode === "iceberg") {
            const targetGenre = icebergState.data?.genre || icebergState.query || getIcebergQuickGenres()[0]?.genre || "indie folk";
            await loadGenreIceberg(targetGenre, { forceRefresh: true });
            showToast(`Refreshed Genre Iceberg for ${targetGenre}.`, false);
            return;
          }
          if (exploreGenreFilter && exploreGenreFilter !== "All") {
            const gKey = exploreGenreFilter.toLowerCase();
            delete exploreGenreTracksCache[gKey];
            await loadExploreGenreTracks(exploreGenreFilter, true);
          } else {
            renderExplore();
          }
          showToast("Refreshed Explore feed.", false);
          return;
        }
        if (activeTab === "artist-info" && artistInfoName) {
          const key = artistInfoName.toLowerCase();
          delete artistInfoCache[key];
          await ensureArtistInfoLoaded(artistInfoName, "", artistInfoName);
          renderArtistInfo();
          showToast(`Refreshed ${artistInfoName}.`, false);
          return;
        }
        if (activeTab === "collection" && collectionView) {
          const cv = collectionView;
          if (cv.kind === "playlist_artist" || cv.kind === "sp_playlist_artist") {
            const aName = cleanArtist(cv.title || "");
            if (aName) {
              delete artistDiscographyCache[aName.toLowerCase()];
              delete artistInfoCache[aName.toLowerCase()];
              loadArtistDiscography(aName);
            }
            renderCollectionView();
            showToast(`Refreshed ${cv.title} discography.`, false);
            return;
          }
          if (cv.kind === "playlist" && cv.id && !isSpotifyMode()) {
            await openPlaylistCollection(cv.id, cv.title, { returnTab: cv.returnTab || "library" });
            showToast(`Refreshed ${cv.title}.`, false);
            return;
          }
          renderCollectionView();
          showToast(`Refreshed ${cv.title || "collection"}.`, false);
          return;
        }
        if (activeTab === "nowplaying") {
          if (!isSpotifyMode() && currentTrack()) {
            await invoke("resync_lyrics").catch(() => {});
          }
          renderNowPlaying();
          showToast("Refreshed Now Playing.", false);
          return;
        }
        if (activeTab === "stats") {
          renderStats();
          showToast("Refreshed Stats.", false);
          return;
        }
        if (activeTab === "socials") {
          renderSocials();
          showToast("Refreshed Socials.", false);
          return;
        }
        if (activeTab === "settings") {
          renderSettings();
          showToast("Refreshed Settings.", false);
          return;
        }
        if (activeTab === "help") {
          renderHelp();
          showToast("Refreshed Help.", false);
          return;
        }
        // Home or Library
        if (isSpotifyMode()) {
          renderMain();
          showToast(`Refreshed ${activeTab === "library" ? "Library" : "Home"}.`, false);
        } else {
          await invoke("bootstrap_profile");
          showToast(`Refreshed ${activeTab === "library" ? "Library" : "Home"}.`, false);
        }
      } catch (e) {
        showToast(String(e || "Could not refresh page."), true);
      } finally {
        setTimeout(() => btn?.classList.remove("spinning"), 550);
      }
    }
    $("btn-refresh").onclick = () => {
      refreshCurrentPage();
    };
    $("btn-account").onclick = () => {
      if (state?.active_platform === "Spotify") {
        openSpotifyModal({ fromLauncher: false });
      } else {
        openAccountModal();
      }
    };

    $("btn-save-taste").onclick = () => {
      const chosen = [];
      $("taste-genre-chips").querySelectorAll(".mood-chip.active").forEach((b) => chosen.push(b.dataset.tasteChip));
      const custom = ($("taste-custom-input").value || "").split(",").map((s) => s.trim()).filter(Boolean);
      const seeds = [...new Set([...chosen, ...custom])];
      const displayName = String($("taste-display-name")?.value || "").trim().slice(0, 40);
      $("modal-taste").classList.add("hidden");
      clearGuideSpotlight();
      invoke("save_taste_seeds", { seeds, displayName });
      showToast(displayName ? `Welcome, ${displayName}! Personalizing FREQ...` : "Personalizing your music buffet...", false);
    };
    document.querySelectorAll('[data-close-modal="modal-taste"]').forEach((btn) => {
      btn.addEventListener("click", () => clearGuideSpotlight());
    });

    function hideSearchDropdown() {
      $("search-dropdown").classList.add("hidden");
    }

    function renderSearchDropdown(res, loading = false) {
      const dd = $("search-dropdown");
      if (loading) {
        dd.innerHTML = `<div class="sd-empty">Searching YouTube Music...</div>`;
        dd.classList.remove("hidden");
        return;
      }
      const hasPlaylists = res && res.playlists && res.playlists.length > 0;
      const hasArtists = res && res.artists && res.artists.length > 0;
      const hasTracks = res && res.tracks && res.tracks.length > 0;
      if (!res || (!hasPlaylists && !hasArtists && !hasTracks)) {
        dd.innerHTML = `<div class="sd-empty">No results found.</div>`;
        dd.classList.remove("hidden");
        return;
      }
      lastSearchResult = res;

      const renderPlaylistsSection = () => {
        if (!hasPlaylists) return "";
        return `
          <div class="sd-section-label">Albums &amp; Playlists</div>
          ${res.playlists.map((pl, i) => `
            <button type="button" class="sd-row" data-sd-playlist="${i}">
              <div class="sd-thumb">${artHtml(pl.thumbnail_url, pl.title, false)}</div>
              <div class="sd-meta">
                <div class="sd-title">${esc(pl.title)}</div>
                <div class="sd-sub">${esc(pl.channel)} • Click to load full tracklist</div>
              </div>
              <span class="sd-badge ${pl.is_album_match ? "album" : ""}">${pl.is_album_match ? "Album" : "Playlist"}</span>
            </button>
          `).join("")}
        `;
      };

      const renderArtistsSection = () => {
        if (!hasArtists) return "";
        return `
          <div class="sd-section-label">Artists</div>
          ${res.artists.map((a, i) => `
            <button type="button" class="sd-row" data-sd-artist="${i}">
              <div class="sd-thumb round">${artHtml(a.thumbnail_url, a.name, true)}</div>
              <div class="sd-meta">
                <div class="sd-title">${esc(a.name)}</div>
                <div class="sd-sub">Artist • Click to play top mix</div>
              </div>
            </button>
          `).join("")}
        `;
      };

      const renderTracksSection = () => {
        if (!hasTracks) return "";
        return `
          <div class="sd-section-label">Most Popular Songs</div>
          ${res.tracks.map((item, i) => `
            <button type="button" class="sd-row" data-sd-track="${i}">
              <div class="sd-thumb">${artHtml(item.track.thumbnail_url, item.track.title, false)}</div>
              <div class="sd-meta">
                <div class="sd-title">${esc(item.track.title)}</div>
                <div class="sd-sub">${esc(cleanArtist(item.track.artist))}</div>
              </div>
              ${item.view_label ? `<span class="sd-badge">${esc(item.view_label)}</span>` : ""}
            </button>
          `).join("")}
        `;
      };

      let html = res.album_intent
        ? renderPlaylistsSection() + renderTracksSection() + renderArtistsSection()
        : renderArtistsSection() + renderPlaylistsSection() + renderTracksSection();

      dd.innerHTML = html;
      dd.classList.remove("hidden");

      dd.querySelectorAll("[data-sd-playlist]").forEach((btn) => {
        btn.onclick = () => {
          const pl = lastSearchResult.playlists[Number(btn.dataset.sdPlaylist)];
          if (pl) {
            hideSearchDropdown();
            invoke("load_playlist_tracks", { playlistId: pl.playlist_id, playlistTitle: pl.title });
            activeTab = "nowplaying";
            renderAll();
          }
        };
      });
      dd.querySelectorAll("[data-sd-artist]").forEach((btn) => {
        btn.onclick = () => {
          const a = lastSearchResult.artists[Number(btn.dataset.sdArtist)];
          if (a) {
            hideSearchDropdown();
            invoke("search_and_play", { query: `${a.name} official audio`, label: `Artist: ${a.name}` });
            activeTab = "nowplaying";
            renderAll();
          }
        };
      });
      dd.querySelectorAll("[data-sd-track]").forEach((btn) => {
        btn.onclick = () => {
          const item = lastSearchResult.tracks[Number(btn.dataset.sdTrack)];
          if (item) {
            hideSearchDropdown();
            invoke("play_or_inject_track", { track: item.track, contextQuery: activeSearchContext || $("search-input")?.value?.trim() || "" });
          }
        };
      });
    }

    async function runSearchDropdown(q) {
      if (!q || q.length < 2) {
        hideSearchDropdown();
        return;
      }
      // ISOLATED SPOTIFY SEARCH — Searches ONLY imported Spotify playlists & tracks (ZERO YouTube calls!)
      if (isSpotifyMode()) {
        const low = q.toLowerCase();
        const dd = $("search-dropdown");
        const matchedPlaylists = (state?.spotify_playlists || []).filter((pl) =>
          String(pl.title || "").toLowerCase().includes(low)
        );
        const matchedTracks = spAllLibraryTracks().filter((t) =>
          String(t.title || "").toLowerCase().includes(low) ||
          String(t.artist || "").toLowerCase().includes(low) ||
          String(t.album || "").toLowerCase().includes(low)
        ).slice(0, 14);

        if (!matchedPlaylists.length && !matchedTracks.length) {
          dd.innerHTML = `<div class="sd-empty">No matching songs in your Spotify library yet. Import a Spotify playlist to add tracks.</div>`;
          dd.classList.remove("hidden");
          return;
        }
        let spHtml = "";
        if (matchedPlaylists.length) {
          spHtml += `<div class="sd-section-label">Your Spotify Playlists</div>`;
          spHtml += matchedPlaylists.map((pl) => `
            <button type="button" class="sd-row" data-sd-sp-pl="${esc(pl.id)}">
              <div class="sd-thumb">${artHtml(pl.cover_url || pl.tracks?.[0]?.thumbnail_url || "", pl.title, false)}</div>
              <div class="sd-meta">
                <div class="sd-title">${esc(pl.title)}</div>
                <div class="sd-sub">Spotify Playlist • ${(pl.tracks || []).length} tracks</div>
              </div>
              <span class="sd-badge">Spotify</span>
            </button>
          `).join("");
        }
        if (matchedTracks.length) {
          spHtml += `<div class="sd-section-label">Tracks in Your Spotify Library</div>`;
          spHtml += matchedTracks.map((t, i) => `
            <button type="button" class="sd-row" data-sd-sp-track="${i}">
              <div class="sd-thumb">${artHtml(t.thumbnail_url, t.title, false)}</div>
              <div class="sd-meta">
                <div class="sd-title">${esc(t.title)}</div>
                <div class="sd-sub">${esc(t.artist)}${t.album ? ` • ${esc(t.album)}` : ""}</div>
              </div>
              ${t.duration_sec > 0 ? `<span class="sd-badge">${fmtTime(t.duration_sec)}</span>` : ""}
            </button>
          `).join("");
        }
        dd.innerHTML = spHtml;
        dd.classList.remove("hidden");
        dd.querySelectorAll("[data-sd-sp-pl]").forEach((btn) => {
          btn.onclick = () => {
            hideSearchDropdown();
            openSpotifyPlaylistView(btn.dataset.sdSpPl, activeTab === "collection" ? "library" : activeTab);
          };
        });
        dd.querySelectorAll("[data-sd-sp-track]").forEach((btn) => {
          btn.onclick = () => {
            const idx = Number(btn.dataset.sdSpTrack);
            hideSearchDropdown();
            spPlayQueue(matchedTracks, idx, `Spotify Search: ${q}`, null, false);
          };
        });
        return;
      }

      if (!state?.signed_in) {
        showToast("Sign in to YouTube Music to search.", true);
        return;
      }
      renderSearchDropdown(null, true);
      try {
        const res = await invoke("search_dropdown", { query: q });
        renderSearchDropdown(res, false);
      } catch (err) {
        $("search-dropdown").innerHTML = `<div class="sd-empty">${esc(String(err))}</div>`;
      }
    }

    $("search-input").addEventListener("input", (e) => {
      const q = e.target.value.trim();
      if (searchTimer) clearTimeout(searchTimer);
      if (q.length < 2) {
        hideSearchDropdown();
        return;
      }
      searchTimer = setTimeout(() => runSearchDropdown(q), 380);
    });

    $("search-form").onsubmit = (e) => {
      e.preventDefault();
      if (searchTimer) clearTimeout(searchTimer);
      const q = $("search-input").value.trim();
      if (!q) return;
      runSearchDropdown(q);
    };

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".search-wrap")) {
        hideSearchDropdown();
      }
    });

    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.onclick = () => {
        clearGuideSpotlight();
        const nextTab = btn.dataset.tab;
        if (nextTab === "explore") {
          activeTab = "explore";
          exploreSubMode = "feed";
          if (!isSpotifyMode()) exploreDropdownOpen = true;
          renderAll();
          return;
        }
        activeTab = nextTab;
        renderAll();
      };
    });
    $("btn-explore-dropdown-toggle")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (isSpotifyMode()) return;
      exploreDropdownOpen = !exploreDropdownOpen;
      renderTopAndSidebar();
    });
    document.querySelectorAll("[data-explore-nav]").forEach((subBtn) => {
      subBtn.addEventListener("click", () => {
        const sub = subBtn.dataset.exploreNav;
        if (sub) openExploreSubmode(sub);
      });
    });

    $("btn-prev").onclick = () => {
      if (!currentTrack()) return;
      if ((state?.position_sec || 0) >= 4) {
        window.FreqAchievements?.bump?.("replaysTriggered");
      }
      if (isSpotifyMode()) spPrev();
      else {
        if (isNpVideoAudioActive()) {
          npVideoIframePlaying = true;
          npVideoIframePos = 0;
        }
        invoke("prev_track");
      }
    };
    $("btn-play").onclick = () => {
      toggleNpAwarePlayPause();
    };
    $("btn-next").onclick = () => {
      if (!currentTrack()) return;
      if (state?.is_playing && (state?.position_sec || 0) > 0 && (state?.position_sec || 0) < 25) {
        window.FreqAchievements?.noteQuickSkip?.();
      }
      if (isSpotifyMode()) spNext();
      else {
        if (isNpVideoAudioActive()) {
          npVideoIframePlaying = true;
          npVideoIframePos = 0;
        }
        invoke("next_track");
      }
    };
    $("btn-dislike").onclick = () => {
      if (!currentTrack()) return;
      if (state?.is_playing && (state?.position_sec || 0) > 0 && (state?.position_sec || 0) < 25) {
        window.FreqAchievements?.noteQuickSkip?.();
      }
      if (isSpotifyMode()) { spNext(); return; }
      invoke("rate_current_track", { rating: "dislike" });
      if (isNpVideoAudioActive()) {
        npVideoIframePlaying = true;
        npVideoIframePos = 0;
      }
      invoke("next_track");
    };
    $("btn-like").onclick = () => {
      const cur = currentTrack();
      if (!cur) return;
      if (isSpotifyMode()) { spToggleLike(spCurrentTrack()); return; }
      const isAlreadyLiked = cur.video_id && (state?.liked_tracks || []).some((x) => x.video_id === cur.video_id);
      invoke("rate_current_track", { rating: isAlreadyLiked ? "none" : "like" });
    };

    // Right-click track rows in Now Playing / Discovery to remove from matching playlists
    document.addEventListener("contextmenu", (ev) => {
      if (isSpotifyMode()) return;
      const row = ev.target?.closest?.(".np-track-row[data-idx], .qp-row[data-qp], .explore-track-row[data-video-id]");
      if (!row) return;
      let track = null;
      if (row.classList.contains("np-track-row")) {
        track = (state?.tracks || [])[Number(row.dataset.idx)];
      } else if (row.dataset.videoId) {
        track = { video_id: row.dataset.videoId, title: row.dataset.title || "Track" };
      }
      const vid = track?.video_id?.trim();
      if (!vid) return;

      const matches = [];
      for (const pl of (state?.playlists || [])) {
        const cached = collectionCache[`pl:${pl.id}`] || collectionCache[`playlist:${pl.id}`]?.tracks || [];
        const hit = Array.isArray(cached) ? cached.find((x) => x?.video_id === vid) : null;
        if (hit) matches.push({ pl, item: hit });
      }
      if (!matches.length) return;

      ev.preventDefault();
      ev.stopPropagation();
      const menu = $("playlist-context-menu");
      if (!menu) return;
      menu.innerHTML = matches.map((m, i) => `
        <button type="button" class="ctx-menu-item danger" data-ctx-rm-pl="${i}">
          Remove from "${esc(m.pl.title)}"
        </button>
      `).join("");
      menu.style.left = `${Math.min(ev.clientX, window.innerWidth - 240)}px`;
      menu.style.top = `${Math.min(ev.clientY, window.innerHeight - (matches.length * 40 + 20))}px`;
      menu.classList.remove("hidden");

      menu.querySelectorAll("[data-ctx-rm-pl]").forEach((btn) => {
        btn.onclick = async () => {
          const m = matches[Number(btn.dataset.ctxRmPl)];
          hidePlaylistContextMenu();
          if (!m) return;
          try {
            await invoke("remove_track_from_playlist", {
              playlistId: m.pl.id,
              playlistItemId: m.item?.id || "",
              videoId: vid,
              trackTitle: track.title || m.item?.title || ""
            });
            delete collectionCache[`pl:${m.pl.id}`];
            delete collectionCache[`playlist:${m.pl.id}`];
          } catch (err) {
            showToast(String(err), true);
          }
        };
      });
    });
    $("btn-shuffle").onclick = () => {
      if (isSpotifyMode()) { spShuffle = !spShuffle; renderTransport(); return; }
      invoke("toggle_shuffle");
    };
    $("btn-repeat").onclick = () => {
      if (isSpotifyMode()) { spRepeatOne = !spRepeatOne; renderTransport(); return; }
      invoke("toggle_repeat");
    };
    $("btn-lyrics-stage").onclick = () => {
      if (stageOpen) {
        activeTab = "home";
        closeLyricsStage();
        renderAll();
      } else if (currentTrack()) {
        openLyricsStage();
      }
    };
    $("mini-now-playing").onclick = () => { if (currentTrack()) openLyricsStage(); };


    $("btn-mute")?.addEventListener("click", () => {
      if (discordStream.enabled) {
        const nextVol = discordStream.botVol > 0.005 ? 0 : (discordStream.mutedPrevBotVol || 0.75);
        queueDiscordVolume(nextVol, true);
        renderTransport();
        return;
      }
      invoke("toggle_mute");
    });
    const volSlider = $("vol-slider");
    let volThrottleTimer = null;
    let pendingVolVal = null;
    const flushLiveVolume = () => {
      volThrottleTimer = null;
      if (pendingVolVal === null) return;
      const v = pendingVolVal;
      pendingVolVal = null;
      if (discordStream.enabled) {
        queueDiscordVolume(v, false);
        return;
      }
      spSyncVolume(v);
      syncNpVideoVolume(v);
      invoke("set_volume", { volume: v, persist: false });
    };
    const commitFinalVolume = () => {
      isDraggingVolume = false;
      if (volThrottleTimer) {
        clearTimeout(volThrottleTimer);
        volThrottleTimer = null;
      }
      pendingVolVal = null;
      const val = Number(volSlider.value);
      if (discordStream.enabled) {
        queueDiscordVolume(val, true);
        renderTransport();
        return;
      }
      if (state) state.volume = val;
      spSyncVolume(val);
      syncNpVideoVolume(val);
      invoke("set_volume", { volume: val, persist: true });
    };
    volSlider.addEventListener("pointerdown", () => { isDraggingVolume = true; });
    volSlider.addEventListener("pointerup", commitFinalVolume);
    volSlider.addEventListener("change", commitFinalVolume);
    volSlider.oninput = (e) => {
      const val = Number(e.target.value);
      const pctEl = $("vol-pct");
      if (pctEl) pctEl.textContent = `${Math.round(val * 100)}%`;
      if (discordStream.enabled) {
        queueDiscordVolume(val, false);
        return;
      }
      if (state) state.volume = val;
      spSyncVolume(val);
      syncNpVideoVolume(val);
      pendingVolVal = val;
      if (!volThrottleTimer) {
        volThrottleTimer = setTimeout(flushLiveVolume, 36);
      }
    };

    $("scrub-bar").onclick = (e) => {
      const t = currentTrack();
      if (!t) return;
      const rect = $("scrub-bar").getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
      if (isSpotifyMode()) {
        spSeek(ratio * Math.max(1, spDur || t.duration_sec));
        return;
      }
      const targetSec = ratio * Math.max(1, t.duration_sec);
      if (activeTab === "nowplaying" && npMediaTab === "video" && $("np-yt-iframe")) {
        sendNpVideoCommand("seekTo", [targetSec, true]);
        if (isNpVideoAudioActive()) {
          npVideoIframePos = targetSec;
          renderTransport();
          return;
        }
      }
      invoke("seek_to", { sec: targetSec });
    };

    // Lyrics controls
    $("stage-btn-close").onclick = () => {
      activeTab = "home";
      closeLyricsStage();
      renderAll();
    };
    $("stage-btn-options").onclick = () => { stageDrawer = stageDrawer === "options" ? null : "options"; renderStageDrawers(); };
    $("stage-btn-resync").onclick = async () => {
      const btn = $("stage-btn-resync");
      if (btn) {
        btn.disabled = true;
        btn.textContent = "Syncing...";
      }
      try {
        await invoke("resync_lyrics");
        lastTickPerfMs = performance.now();
        lastActiveLyricIdx = -1;
        updateActiveLyric(true);
        showToast("Lyrics resynced to current playback position.", false);
      } catch (e) {
        showToast(String(e), true);
      } finally {
        if (btn) {
          btn.disabled = false;
          btn.textContent = "Resync Lyrics";
        }
      }
    };
    $("stage-btn-immersion")?.addEventListener("click", () => {
      setStageImmersion(!stageImmersion);
    });
    $("immersion-btn-exit")?.addEventListener("click", () => {
      setStageImmersion(false);
    });
    $("immersion-btn-home")?.addEventListener("click", () => {
      closeLyricsStage();
      activeTab = "home";
      renderAll();
    });
    $("immersion-btn-caption")?.addEventListener("click", () => {
      stageImmersionCaption = !stageImmersionCaption;
      syncStageImmersionUi();
    });
    $("stage-btn-history").onclick = () => { stageDrawer = stageDrawer === "history" ? null : "history"; renderStageDrawers(); };
    $("stage-btn-upnext").onclick = () => { stageDrawer = stageDrawer === "upnext" ? null : "upnext"; renderStageDrawers(); };

    function closeAllMenus() {
      openMenuName = null;
      document.querySelectorAll("#app-menubar .mb-group").forEach((g) => {
        g.classList.remove("open");
        g.querySelector(".mb-trigger")?.setAttribute("aria-expanded", "false");
        g.querySelector(".mb-dropdown")?.classList.add("hidden");
      });
    }

    function openMenu(name) {
      closeAllMenus();
      const g = document.querySelector(`#app-menubar .mb-group[data-menu="${name}"]`);
      if (!g) return;
      openMenuName = name;
      g.classList.add("open");
      g.querySelector(".mb-trigger")?.setAttribute("aria-expanded", "true");
      g.querySelector(".mb-dropdown")?.classList.remove("hidden");
    }

    function performCut() {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        const s = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        if (end > s) {
          const text = el.value.slice(s, end);
          navigator.clipboard?.writeText(text).catch(() => {});
          el.setRangeText("", s, end, "end");
          el.dispatchEvent(new Event("input", { bubbles: true }));
          return;
        }
      }
      try { document.execCommand("cut"); } catch {}
    }

    function performCopy() {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        const s = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        if (end > s) {
          navigator.clipboard?.writeText(el.value.slice(s, end)).catch(() => {});
          showToast("Copied to clipboard.", false);
          return;
        }
      }
      const sel = window.getSelection()?.toString()?.trim();
      if (sel) {
        navigator.clipboard?.writeText(sel).catch(() => {});
        showToast("Copied selection.", false);
        return;
      }
      const t = currentTrack();
      if (t) {
        const { artist } = resolveTrackArtist(t.artist, t.title);
        navigator.clipboard?.writeText(`${artist} — ${t.title}`).catch(() => {});
        showToast(`Copied "${artist} — ${t.title}"`, false);
      }
    }

    async function performPaste() {
      let target = document.activeElement;
      if (!target || (target.tagName !== "INPUT" && target.tagName !== "TEXTAREA")) {
        target = $("search-input");
        target?.focus();
      }
      if (!target) return;
      try {
        const txt = await navigator.clipboard.readText();
        if (!txt) return;
        const s = target.selectionStart ?? target.value.length;
        const end = target.selectionEnd ?? target.value.length;
        target.setRangeText(txt, s, end, "end");
        target.dispatchEvent(new Event("input", { bubbles: true }));
      } catch {
        try { document.execCommand("paste"); } catch {}
      }
    }

    function performDelete() {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        const s = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        if (end > s) {
          el.setRangeText("", s, end, "end");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (s < el.value.length) {
          el.setRangeText("", s, s + 1, "end");
          el.dispatchEvent(new Event("input", { bubbles: true }));
        }
        return;
      }
      if (selectedFolderId) {
        const fid = selectedFolderId;
        selectedFolderId = null;
        invoke?.("delete_playlist_folder", { folderId: fid });
      }
    }

    function performSelectAll() {
      const el = document.activeElement;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA")) {
        el.select();
        return;
      }
      const mainEl = $("main-view");
      if (mainEl && window.getSelection) {
        const range = document.createRange();
        range.selectNodeContents(mainEl);
        const sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
      }
    }

    function openHelpSection(sub) {
      helpSubTab = sub;
      if (stageOpen) closeLyricsStage();
      activeTab = "help";
      renderAll();
    }

    function runAppCommand(cmd) {
      closeAllMenus();
      switch (cmd) {
        case "new-playlist":
          if (isSpotifyMode()) openSpotifyPlaylistImportModal("url");
          else openCreatePlaylistModal();
          break;
        case "new-folder":
          if (isSpotifyMode()) openSpotifyPlaylistImportModal("csv");
          else openCreateFolderModal();
          break;
        case "open-launcher":
          if (stageOpen) closeLyricsStage();
          openLauncher();
          break;
        case "preferences":
          if (stageOpen) closeLyricsStage();
          activeTab = "settings";
          renderAll();
          break;
        case "toggle-fullscreen": toggleAppFullscreen(!state?.fullscreen_mode); break;
        case "reload-app": window.location.reload(); break;
        case "exit-app": invoke?.("close_app"); break;
        case "edit-cut": performCut(); break;
        case "edit-copy": performCopy(); break;
        case "edit-paste": performPaste(); break;
        case "edit-delete": performDelete(); break;
        case "edit-select-all": performSelectAll(); break;
        case "edit-search": {
          const inp = $("search-input");
          inp?.focus();
          inp?.select();
          break;
        }
        case "pb-play-pause": if (currentTrack()) { toggleNpAwarePlayPause(); } break;
        case "pb-prev": if (currentTrack()) { if (isSpotifyMode()) spPrev(); else { if (isNpVideoAudioActive()) { npVideoIframePlaying = true; npVideoIframePos = 0; } invoke?.("dispatch_media_key", { action: "prev" }); } } break;
        case "pb-next": if (currentTrack()) { if (isSpotifyMode()) spNext(); else { if (isNpVideoAudioActive()) { npVideoIframePlaying = true; npVideoIframePos = 0; } invoke?.("dispatch_media_key", { action: "next" }); } } break;
        case "pb-seek-fwd": if (currentTrack()) { if (isSpotifyMode()) spSeek(spPos + 10); else if (isNpVideoAudioActive()) { const nextPos = Math.max(0, (npVideoIframePos || 0) + 10); npVideoIframePos = nextPos; sendNpVideoCommand("seekTo", [nextPos, true]); renderTransport(); } else invoke?.("seek_relative", { deltaSec: 10 }); } break;
        case "pb-seek-back": if (currentTrack()) { if (isSpotifyMode()) spSeek(spPos - 10); else if (isNpVideoAudioActive()) { const nextPos = Math.max(0, (npVideoIframePos || 0) - 10); npVideoIframePos = nextPos; sendNpVideoCommand("seekTo", [nextPos, true]); renderTransport(); } else invoke?.("seek_relative", { deltaSec: -10 }); } break;
        case "pb-vol-up": invoke?.("adjust_volume", { delta: 0.05 }); break;
        case "pb-vol-down": invoke?.("adjust_volume", { delta: -0.05 }); break;
        case "pb-mute": invoke?.("dispatch_media_key", { action: "mute" }); break;
        case "pb-shuffle": if (isSpotifyMode()) { spShuffle = !spShuffle; renderTransport(); } else invoke?.("toggle_shuffle"); break;
        case "pb-repeat": if (isSpotifyMode()) { spRepeatOne = !spRepeatOne; renderTransport(); } else invoke?.("toggle_repeat"); break;
        case "help-shortcuts": openHelpSection("shortcuts"); break;
        case "help-account": openHelpSection("account"); break;
        case "help-troubleshoot": openHelpSection("troubleshoot"); break;
        case "help-updates": invoke?.("check_for_updates", { manual: true }); break;
        case "help-changelog": openReleaseNotesModal(false); break;
      }
    }

    document.querySelectorAll("#app-menubar .mb-group").forEach((group) => {
      const name = group.dataset.menu;
      const trig = group.querySelector(".mb-trigger");
      trig?.addEventListener("click", (e) => {
        e.stopPropagation();
        if (openMenuName === name) closeAllMenus();
        else openMenu(name);
      });
      trig?.addEventListener("mouseenter", () => {
        if (openMenuName && openMenuName !== name) openMenu(name);
      });
    });
    document.querySelectorAll("#app-menubar .mb-item").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        runAppCommand(btn.dataset.cmd);
      });
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest("#playlist-context-menu")) {
        hidePlaylistContextMenu();
      }
      if (!e.target.closest("#app-menubar")) {
        closeAllMenus();
      }
    });
    window.addEventListener("blur", () => { hidePlaylistContextMenu(); closeAllMenus(); });
    window.addEventListener("resize", () => { hidePlaylistContextMenu(); closeAllMenus(); });
    document.addEventListener("fullscreenchange", () => {
      if (!state) return;
      const inDocFs = !!document.fullscreenElement;
      if (!inDocFs && state.fullscreen_mode && !window.__TAURI_INTERNALS__) {
        state.fullscreen_mode = false;
        applyFullscreenUiState();
        if (activeTab === "settings") renderSettings();
      }
    });

    // Complete Desktop Hotkey & Multimedia Key Engine
    window.addEventListener("keydown", (e) => {
      const isInput = e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable;
      const ctrl = e.ctrlKey || e.metaKey;
      const k = (e.key || "").toLowerCase();

      if (e.key === "F11") {
        e.preventDefault();
        toggleAppFullscreen(!state?.fullscreen_mode);
        return;
      }

      // 1. Hardware multimedia keys (fallback/complement to Windows hook & SMTC; Rust dedups within 180ms)
      if (e.key === "MediaPlayPause") { e.preventDefault(); if (currentTrack()) { if (isNpVideoAudioActive()) toggleNpAwarePlayPause(); else invoke?.("dispatch_media_key", { action: "play_pause" }); } return; }
      if (e.key === "MediaTrackNext") { e.preventDefault(); if (currentTrack()) { if (isNpVideoAudioActive()) { npVideoIframePlaying = true; npVideoIframePos = 0; } invoke?.("dispatch_media_key", { action: "next" }); } return; }
      if (e.key === "MediaTrackPrevious") { e.preventDefault(); if (currentTrack()) { if (isNpVideoAudioActive()) { npVideoIframePlaying = true; npVideoIframePos = 0; } invoke?.("dispatch_media_key", { action: "prev" }); } return; }
      if (e.key === "MediaStop") { e.preventDefault(); if (currentTrack()) { if (isNpVideoAudioActive()) { npVideoIframePlaying = false; npVideoLastYtState = 2; sendNpVideoCommand("pauseVideo"); renderTransport(); } else invoke?.("dispatch_media_key", { action: "stop" }); } return; }
      if (e.key === "AudioVolumeMute") { e.preventDefault(); invoke?.("dispatch_media_key", { action: "mute" }); return; }
      if (e.key === "AudioVolumeUp") { e.preventDefault(); invoke?.("dispatch_media_key", { action: "vol_up" }); return; }
      if (e.key === "AudioVolumeDown") { e.preventDefault(); invoke?.("dispatch_media_key", { action: "vol_down" }); return; }

      // 2. Window & File commands (work everywhere)
      if (e.altKey && e.key === "F4") {
        e.preventDefault();
        runAppCommand("exit-app");
        return;
      }
      if (ctrl && e.shiftKey && k === "r") {
        e.preventDefault();
        runAppCommand("reload-app");
        return;
      }
      if (ctrl && e.shiftKey && k === "n") {
        e.preventDefault();
        runAppCommand("new-folder");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "n") {
        e.preventDefault();
        runAppCommand("new-playlist");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "p") {
        e.preventDefault();
        runAppCommand("preferences");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "f") {
        e.preventDefault();
        runAppCommand("edit-search");
        return;
      }

      // 3. Edit shortcuts (Ctrl+Y = Cut per user spec, Ctrl+C, Ctrl+V, Ctrl+A, Delete)
      if (ctrl && !e.shiftKey && !e.altKey && k === "y") {
        e.preventDefault();
        performCut();
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "c" && !isInput) {
        const sel = window.getSelection()?.toString()?.trim();
        if (!sel) {
          e.preventDefault();
          performCopy();
          return;
        }
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "v" && !isInput) {
        e.preventDefault();
        performPaste();
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "a" && !isInput) {
        e.preventDefault();
        performSelectAll();
        return;
      }
      if (e.key === "Delete" && !isInput) {
        if (selectedFolderId) {
          e.preventDefault();
          performDelete();
          return;
        }
      }

      // 4. Playback & Volume shortcuts (Ctrl+Arrows, Ctrl+S, Ctrl+R, Shift+Arrows)
      if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        runAppCommand("pb-prev");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        runAppCommand("pb-next");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowUp") {
        e.preventDefault();
        runAppCommand("pb-vol-up");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && e.key === "ArrowDown") {
        e.preventDefault();
        runAppCommand("pb-vol-down");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "s") {
        e.preventDefault();
        runAppCommand("pb-shuffle");
        return;
      }
      if (ctrl && !e.shiftKey && !e.altKey && k === "r") {
        e.preventDefault();
        runAppCommand("pb-repeat");
        return;
      }

      if (isInput) return;

      // 5. Seek forward / backward 10 seconds (Shift+Right / Shift+Left)
      if (e.shiftKey && !ctrl && !e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        runAppCommand("pb-seek-fwd");
        return;
      }
      if (e.shiftKey && !ctrl && !e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        runAppCommand("pb-seek-back");
        return;
      }

      if (e.code === "Space") { e.preventDefault(); toggleNpAwarePlayPause(); }
      else if (k === "m" && !ctrl && !e.altKey) { e.preventDefault(); invoke?.("dispatch_media_key", { action: "mute" }); }
      else if (e.key === "/") { e.preventDefault(); $("search-input")?.focus(); }
      else if (e.key === "Escape") {
        closeAllMenus();
        hidePlaylistContextMenu();
        if (!$("modal-backdrop").classList.contains("hidden")) { closeActiveModal(); }
        else if (stageOpen && stageImmersion) { setStageImmersion(false); }
        else if (stageOpen) closeLyricsStage();
        else if (activeTab === "artist-info") closeArtistInfo();
        else if (activeTab === "collection") closeCollectionView();
      }
    });

    // Track Winter Snow mountain cabin secret interaction for the Alpine Signal achievement
    window.addEventListener("freq-cabin-clicked", () => {
      if (invoke) {
        invoke("record_ui_milestone", { kind: "cabin_visit" }).catch(() => {});
      }
    });

    // Secret abyssal treasure chest discovery in the Genre Iceberg ocean floor
    window.addEventListener("freq-iceberg-treasure-opened", () => {
      if (state) {
        state.abyssal_treasures_found = (Number(state.abyssal_treasures_found) || 0) + 1;
        evaluateAchievements(false);
      }
      if (invoke) {
        invoke("record_ui_milestone", { kind: "abyssal_treasure" }).catch(() => {});
      }
    });

    // Jump directly to Regional Weather selector in Settings when user clicks the top-bar sky readout
    window.addEventListener("freq-open-weather-settings", () => {
      if (stageOpen) closeLyricsStage();
      activeTab = "settings";
      settingsTab = "appearance";
      settingsSearchQuery = "";
      beginnerAppearanceExpanded = true;
      renderTopAndSidebar();
      renderMain();
      requestAnimationFrame(() => {
        const sel = $("settings-weather-region");
        if (sel) {
          sel.scrollIntoView({ behavior: "smooth", block: "center" });
          sel.focus({ preventScroll: true });
        }
      });
    });

    // Tauri events
    if (listen) {
      await listen("state-updated", (ev) => {
        const prev = state;
        const next = ev.payload;
        state = next;
        window.__freqLastState = next;

        // Lightweight O(1) playback, queue & Discord bot milestone hooks + local audio handoff
        if (next) {
          if (next.is_playing && !prev?.is_playing) {
            window.dispatchEvent(new CustomEvent("freq:remote-playback-started"));
          }
          const prevVid = prev?.tracks?.[prev?.current_idx]?.video_id || "";
          const nextVid = next?.tracks?.[next?.current_idx]?.video_id || "";
          if (nextVid && nextVid !== prevVid && next.is_playing) {
            window.FreqAchievements?.noteTrackPlayed?.(Boolean(next.shuffle));
          }
          const prevQLen = prev?.tracks?.length || 0;
          const nextQLen = next?.tracks?.length || 0;
          if (prevQLen > 0 && nextQLen !== prevQLen) {
            window.FreqAchievements?.bump?.("queueActions");
          }
          if (next.socials?.discord_bot_in_voice && !prev?.socials?.discord_bot_in_voice) {
            window.FreqAchievements?.setFlag?.("botConnected");
          }
          const prevBotQ = prev?.socials?.discord_bot_queue?.length || 0;
          const nextBotQ = next?.socials?.discord_bot_queue?.length || 0;
          if (nextBotQ > prevBotQ) {
            window.FreqAchievements?.bump?.("botTracksQueued", nextBotQ - prevBotQ);
            const hr = new Date().getHours();
            if (hr >= 0 && hr < 5) {
              window.FreqAchievements?.setFlag?.("botLateNight");
            }
          }
        }

        // Avoid tearing down heavy browsing pages (Library, Artist Discography, Settings, etc.)
        // on playback-only or background lyrics/status snapshots — eliminates scroll reset & DOM lag.
        let skipMain = false;
        if (prev && next) {
          const plSig = (s) => (s?.playlists || []).map((p) => `${p.id}:${p.item_count || 0}`).join("|");
          const playlistsChanged = plSig(prev) !== plSig(next);
          if (playlistsChanged) {
            const prevCounts = new Map((prev.playlists || []).map((p) => [p.id, p.item_count || 0]));
            for (const p of (next.playlists || [])) {
              if (prevCounts.get(p.id) !== (p.item_count || 0)) {
                delete collectionCache[`pl:${p.id}`];
                delete collectionCache[`playlist:${p.id}`];
                if (activeTab === "collection" && collectionView?.kind === "playlist" && collectionView?.id === p.id) {
                  fetchCollectionTracks(collectionView.key, async () => await invoke("browse_playlist_tracks", { playlistId: p.id }));
                }
              }
            }
          }
          const coreUnchanged =
            prev.active_platform === next.active_platform &&
            prev.signed_in === next.signed_in &&
            prev.theme_mode === next.theme_mode &&
            prev.ui_font === next.ui_font &&
            prev.experience_level === next.experience_level &&
            prev.experience_tips_enabled === next.experience_tips_enabled &&
            !playlistsChanged &&
            (prev.liked_tracks?.length || 0) === (next.liked_tracks?.length || 0) &&
            (prev.spotify_playlists?.length || 0) === (next.spotify_playlists?.length || 0) &&
            (prev.spotify_liked_tracks?.length || 0) === (next.spotify_liked_tracks?.length || 0) &&
            (prev.subscribed_artists?.length || 0) === (next.subscribed_artists?.length || 0) &&
            (prev.scrobbles?.length || 0) === (next.scrobbles?.length || 0) &&
            !!prev.update_checking === !!next.update_checking &&
            !!prev.update_in_progress === !!next.update_in_progress &&
            (prev.update_error || "") === (next.update_error || "") &&
            !!prev.update_info?.available === !!next.update_info?.available &&
            (prev.update_info?.latest_version || "") === (next.update_info?.latest_version || "") &&
            (prev.update_info?.status_note || "") === (next.update_info?.status_note || "");

          if (
            coreUnchanged &&
            (activeTab === "library" ||
              activeTab === "collection" ||
              activeTab === "settings" ||
              activeTab === "help" ||
              activeTab === "artist-info")
          ) {
            skipMain = true;
            // Keep active-row highlight synced in-place when browsing an artist/playlist/discography page
            if (activeTab === "collection") {
              const cur = currentTrack();
              const curId = cur?.id || "";
              const curVid = cur?.video_id || "";
              document.querySelectorAll(".collection-track-row").forEach((r) => {
                const match = Boolean((curVid && r.dataset.vid === curVid) || (curId && r.dataset.trackId === curId));
                r.classList.toggle("active", match);
              });
              if (artistDiscographyState?.expandedRelease) {
                const rel = artistDiscographyState.expandedRelease;
                const discoPrefix = `disco::${rel.id || rel.title}::`;
                document.querySelectorAll("[data-disco-track-idx]").forEach((r) => {
                  const rIdx = Number(r.dataset.discoTrackIdx);
                  const isAct = curId === `${discoPrefix}${rIdx}`;
                  r.classList.toggle("is-playing", isAct);
                  const numEl = r.querySelector(".disco-track-num");
                  if (numEl) numEl.innerHTML = isAct ? "&#9654;" : String(rIdx + 1);
                });
              }
            }
          } else if (coreUnchanged && activeTab === "nowplaying" && document.querySelector(".np-shell")) {
            skipMain = true;
            renderNowPlaying();
          } else if (
            coreUnchanged &&
            activeTab === "home" &&
            document.querySelector(".shelf-carousel") &&
            (prev.home_shelves?.length || 0) === (next.home_shelves?.length || 0) &&
            (prev.recent_tracks?.length || 0) === (next.recent_tracks?.length || 0) &&
            (prev.taste_seeds?.length || 0) === (next.taste_seeds?.length || 0)
          ) {
            skipMain = true;
            syncHomeActiveCardsInPlace();
          }
        }

        const __snT0 = performance.now();
        renderAll({ skipMain });
        __freqPerf.record("snapshot", skipMain ? "skipMain" : activeTab, performance.now() - __snT0, `tracks=${next?.tracks?.length || 0}`);
        enforceSingleAudioLayer();
      });
      await listen("video-audio-control", (ev) => {
        const action = String(ev.payload || "");
        if (!isNpVideoAudioActive()) return;
        if (action === "toggle") {
          toggleNpAwarePlayPause();
        } else if (action === "pause") {
          npVideoIframePlaying = false;
          npVideoLastYtState = 2;
          sendNpVideoCommand("pauseVideo");
          renderTransport();
        } else if (action === "restart") {
          npVideoIframePos = 0;
          npVideoIframePlaying = true;
          npVideoLastYtState = 1;
          sendNpVideoCommand("seekTo", [0, true]);
          sendNpVideoCommand("playVideo");
          renderTransport();
        }
      });
      await listen("spotify-login-complete", () => {
        $("modal-card")?.classList.remove("modal-card--connect");
        $("modal-backdrop")?.classList.add("hidden");
        closeLauncher();
      });
      await listen("playlist-created", (ev) => {
        if (ev.payload?.id) {
          newlyCreatedPlaylistIds.add(ev.payload.id);
          renderTopAndSidebar();
        }
      });
      await listen("playback-tick", (ev) => {
        if (!state) return;
        const now = performance.now();
        const tickPlaying = typeof ev.payload?.playing === "boolean"
          ? ev.payload.playing
          : typeof ev.payload?.is_playing === "boolean"
            ? ev.payload.is_playing
            : state.is_playing;
        if (isNpVideoAudioActive()) {
          // Single audio layer guard: ignore native ticks & re-silence if native engine somehow woke up
          if (tickPlaying) {
            state.is_playing = true;
            enforceSingleAudioLayer();
          }
          return;
        }
        if (now >= npVideoIgnoreSyncUntil) {
          state.is_playing = tickPlaying;
        }
        state.position_sec = ev.payload.position_sec;
        lastTickPerfMs = now;
        const t = currentTrack();
        if (t && ev.payload.duration_sec > 1) {
          const isCatalogLocked = String(t.id || "").startsWith("disco::");
          const realDur = Math.round(ev.payload.duration_sec);
          if (!t.duration_sec || (!isCatalogLocked && Math.abs(realDur - t.duration_sec) <= 8)) {
            t.duration_sec = realDur;
          }
        }
        renderTransport();
        if (stageOpen) updateActiveLyric(false);
        if (activeTab === "nowplaying" && npMediaTab === "lyrics") updateNpInlineLyrics(false);
        if (activeTab === "nowplaying" && npMediaTab === "video") syncNpVideoPlaybackState();
      });
      await listen("toast", (ev) => showToast(ev.payload.message, ev.payload.is_error));
      await listen("update-progress", (ev) => {
        if (!state || !ev?.payload) return;
        const p = ev.payload;
        state.update_in_progress = !!p.in_progress;
        state.update_progress_pct = Number(p.pct || 0);
        state.update_progress_msg = String(p.message || "");
        if (typeof p.error === "string") state.update_error = p.error;
        renderLauncherUpdateBar();
        renderUpdateBanner();
        if (activeTab === "settings") renderSettings();
      });
      await listen("import-progress", (ev) => {
        const p = ev.payload;
        const box = $("imp-status-box");
        const msg = $("imp-status-msg");
        const fill = $("imp-progress-fill");
        const sub = $("imp-status-sub");
        if (box) box.classList.remove("hidden");
        if (msg) msg.textContent = p.error ? `Error: ${p.error}` : p.message;
        const pct = p.total > 0 ? Math.min(100, Math.round((p.current / p.total) * 100)) : (p.done ? 100 : 10);
        if (fill) fill.style.width = `${pct}%`;
        if (sub) sub.textContent = `Added: ${p.matched} • Unmatched: ${p.failed}${p.queued_remaining > 0 ? ` • Silent Queue: ${p.queued_remaining} remaining` : ""}`;
        if (p.done) {
          importInFlight = false;
          const btn = $("imp-btn-create");
          if (btn) btn.disabled = false;
          if (p.playlist_id && !p.error) {
            newlyCreatedPlaylistIds.add(p.playlist_id);
            const cont = $("imp-btn-continue");
            if (cont) {
              cont.className = "btn-primary";
              cont.textContent = "Continue to FREQ →";
            }
            renderAll();
          }
          if (Array.isArray(p.unmatched_tracks) && p.unmatched_tracks.length > 0) {
            const launcherOpen = !$("launcher-screen")?.classList.contains("hidden");
            if (launcherOpen && sub) {
              let viewBtn = $("imp-view-unmatched-btn");
              if (!viewBtn) {
                viewBtn = document.createElement("button");
                viewBtn.type = "button";
                viewBtn.id = "imp-view-unmatched-btn";
                viewBtn.className = "btn-secondary";
                viewBtn.style.cssText = "margin-top:8px;height:30px;font-size:12px";
                sub.insertAdjacentElement("afterend", viewBtn);
              }
              viewBtn.textContent = `View Unmatched Songs (${p.unmatched_tracks.length})`;
              viewBtn.onclick = () => openUnmatchedImportModal(p.playlist_title, p.unmatched_tracks, p.matched || 0);
            } else {
              setTimeout(() => {
                openUnmatchedImportModal(p.playlist_title, p.unmatched_tracks, p.matched || 0);
              }, 240);
            }
          }
        }
      });
    }

    $("btn-update-relaunch").onclick = () => {
      invoke?.("install_update").catch((err) => {
        showToast(String(err || "Could not start update download."), true);
      });
    };
    $("btn-update-dismiss").onclick = () => {
      updateDismissed = true;
      renderUpdateBanner();
    };
    $("brand-update-indicator")?.addEventListener("click", (ev) => {
      ev.stopPropagation();
      openUpdateAvailableModal();
    });

    if (invoke) {
      state = await invoke("get_state");
      renderAll();

      // Show Platform Launcher on startup unless user chose "Remember my choice"
      if (!state.remember_platform && !launcherResolved) {
        openLauncher();
      } else if (isSpotifyMode()) {
        // Isolated Spotify startup — NEVER call YouTube bootstrap_profile or Google OAuth modal!
        if (!state.spotify_signed_in) {
          openSpotifyModal({ fromLauncher: false });
        }
      } else if (state.signed_in) {
        invoke("bootstrap_profile");
        if (!state.taste_onboarding_done && (!state.scrobbles || state.scrobbles.length === 0) && (!state.taste_seeds || state.taste_seeds.length === 0)) {
          setTimeout(() => openTasteModal(), 900);
        }
      } else if (!state.onboarding_dismissed) {
        openAccountModal();
      }

      // Show "What's New" Release Notes pop-up automatically when updated to a new version
      if (state.release_notes?.should_prompt && !releaseNotesShown && (state.remember_platform || launcherResolved)) {
        setTimeout(() => {
          if ($("modal-backdrop").classList.contains("hidden")) {
            openReleaseNotesModal(true);
          }
        }, 650);
      }

      // Poll GitHub Releases on startup and every 30 minutes for newer FREQ builds
      const runSilentUpdateCheck = () => {
        if (!invoke || state?.update_checking || state?.update_in_progress) return;
        Promise.resolve(invoke("check_for_updates", { manual: false })).catch(() => {});
      };
      setTimeout(runSilentUpdateCheck, 2500);
      if (githubUpdatePollTimer) {
        clearInterval(githubUpdatePollTimer);
      }
      githubUpdatePollTimer = setInterval(runSilentUpdateCheck, GITHUB_UPDATE_POLL_MS);

      // Optional preview query params to jump straight into Lyrics Immersion Mode or Discover Lab submodes
      try {
        const qp = new URLSearchParams(window.location.search);
        const tabParam = qp.get("tab");
        const subParam = qp.get("submode");
        const artistParam = qp.get("artist");
        if (qp.get("immersion") === "1") {
          setTimeout(() => {
            if (!currentTrack() && state?.tracks?.length) {
              invoke("select_track", { idx: 0 }).catch(() => {});
            }
            if (launcherOpen) closeLauncher();
            openLyricsStage({ immersion: true });
          }, 260);
        } else if (tabParam === "explore" && (subParam === "orbit" || subParam === "iceberg")) {
          setTimeout(() => {
            if (launcherOpen) closeLauncher();
            activeTab = "explore";
            exploreSubMode = subParam;
            renderAll();
            if (subParam === "orbit") {
              loadArtistOrbit(artistParam || "Ben Howard", { fromRecenter: false });
            } else if (subParam === "iceberg") {
              const initialGenre = qp.get("genre") || getIcebergQuickGenres()[0]?.genre || "indie folk";
              loadGenreIceberg(initialGenre);
            }
          }, 120);
        }
      } catch {}
    }
  }

  init();

  // =========================================================================
  // FREQ Cloud Profile Sync & Realtime Presence Bridge (Firestore + RTDB)
  // =========================================================================
  function initFreqCloudBridge() {
    if (window.__freqCloudBridgeReady) return;
    window.__freqCloudBridgeReady = true;

    let lastSettingsSig = "";
    let lastAchSig = "";
    let lastLibSig = "";
    let lastPresenceSig = "";
    let lastHandoffWriteMs = 0;
    let handoffBannerShownFor = "";

    function fmtSec(sec) {
      const s = Math.max(0, Math.floor(Number(sec) || 0));
      const m = Math.floor(s / 60);
      const r = s % 60;
      return `${m}:${r < 10 ? "0" : ""}${r}`;
    }

    function showHandoffBanner(handoff) {
      if (!handoff || !handoff.video_id || !handoff.title) return;
      const sig = `${handoff.video_id}|${handoff.updated_at || 0}`;
      if (handoffBannerShownFor === sig) return;
      handoffBannerShownFor = sig;

      const existing = document.getElementById("freq-handoff-pill");
      if (existing) existing.remove();

      const pill = document.createElement("div");
      pill.id = "freq-handoff-pill";
      pill.className = "freq-handoff-pill";
      pill.innerHTML = `
        <div class="freq-handoff-meta">
          <span class="freq-handoff-kicker">RESUME FROM ANOTHER DEVICE</span>
          <span class="freq-handoff-title">${esc(handoff.title)}</span>
          <span class="freq-handoff-sub">${esc(handoff.artist || "Unknown Artist")} · ${fmtSec(handoff.position_sec || 0)}</span>
        </div>
        <div class="freq-handoff-actions">
          <button type="button" class="btn-primary" id="btn-handoff-resume">Resume</button>
          <button type="button" class="btn-secondary" id="btn-handoff-dismiss">Dismiss</button>
        </div>
      `;
      document.body.appendChild(pill);

      pill.querySelector("#btn-handoff-dismiss")?.addEventListener("click", () => pill.remove());
      pill.querySelector("#btn-handoff-resume")?.addEventListener("click", async () => {
        pill.remove();
        if (!invoke) return;
        try {
          await invoke("play_or_inject_track", {
            track: {
              id: handoff.video_id || `handoff-${Date.now()}`,
              video_id: handoff.video_id,
              title: handoff.title || "Track",
              artist: handoff.artist || "",
              album: handoff.album || "",
              genre: handoff.genre || "",
              thumbnail_url: handoff.thumbnail || handoff.thumbnail_url || "",
              duration_sec: Math.max(0, Math.floor(Number(handoff.duration_sec) || 0)),
              lyrics: []
            }
          });
          if (handoff.position_sec > 3) {
            setTimeout(() => {
              invoke("seek_to", { sec: Math.floor(handoff.position_sec) }).catch(() => {});
            }, 1400);
          }
        } catch (e) {
          console.warn("[FreqCloud] Handoff resume failed:", e);
        }
      });
    }

    function renderCloudCardIntoSettings() {
      const main = $("main-view");
      if (!main) return;
      if (document.getElementById("freq-cloud-profile-card")) return;

      const headings = main.querySelectorAll("h1, h2, h3, h4, .panel-title, .settings-card-title, strong, div");
      let profileCard = null;
      for (const el of headings) {
        if (el.children.length === 0 && (el.textContent || "").trim() === "Profile & Display Name") {
          profileCard = el.closest(".panel-box, .settings-card, section, div[class*='card']") || el.parentElement;
          break;
        }
      }
      if (!profileCard || !profileCard.parentNode) return;

      const fc = window.FreqCloud;
      const user = fc?.getUser?.() || null;

      const card = document.createElement("div");
      card.id = "freq-cloud-profile-card";
      card.className = "panel-box freq-cloud-card";
      card.innerHTML = `
        <div class="freq-cloud-head">
          <div>
            <div class="freq-cloud-kicker">CROSS-DEVICE SYNC · FIREBASE</div>
            <h3 class="freq-cloud-title">FREQ Cloud Profile</h3>
            <p class="freq-cloud-desc">
              Sync your theme, achievements, stats, library, and playback handoff across devices — plus live Friends &amp; Lobby presence.
            </p>
          </div>
          ${user ? `
            <div class="freq-cloud-actions">
              <button type="button" class="btn-secondary" id="btn-cloud-sync-now">Sync Now</button>
              <button type="button" class="btn-secondary" id="btn-cloud-signout">Sign Out</button>
            </div>
          ` : ``}
        </div>
        ${!user ? `
          <div class="freq-cloud-form" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:12px;">
            <input type="email" id="cloud-auth-email" placeholder="Email address" autocomplete="email" style="flex:1 1 160px;min-width:0;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);" />
            <input type="password" id="cloud-auth-pass" placeholder="Password (6+ chars)" autocomplete="current-password" style="flex:1 1 140px;min-width:0;padding:7px 10px;border-radius:8px;border:1px solid var(--border);background:var(--surface);color:var(--text);" />
            <div style="display:flex;gap:8px;flex-shrink:0;">
              <button type="button" class="btn-primary" id="btn-cloud-signin">Sign In</button>
              <button type="button" class="btn-secondary" id="btn-cloud-signup">Create Account</button>
            </div>
          </div>
        ` : ``}
        <div class="freq-cloud-status" id="freq-cloud-status-line">
          ${user
            ? `<span class="freq-cloud-dot is-online"></span> Connected as <strong>${esc(user.email || user.displayName || user.uid)}</strong> · Device <code>${esc((fc.deviceId || "").slice(0, 12))}</code>`
            : `<span class="freq-cloud-dot"></span> Local-only mode · Sign in or create an account to enable cloud sync`}
        </div>
      `;

      profileCard.parentNode.insertBefore(card, profileCard);

      async function handleEmailAuth(mode) {
        const email = card.querySelector("#cloud-auth-email")?.value?.trim() || "";
        const pass  = card.querySelector("#cloud-auth-pass")?.value || "";
        const statusEl = card.querySelector("#freq-cloud-status-line");
        if (!email || pass.length < 6) {
          if (statusEl) statusEl.textContent = "Enter a valid email and a password of at least 6 characters.";
          return;
        }
        if (statusEl) statusEl.textContent = mode === "signup" ? "Creating cloud profile…" : "Signing in…";
        try {
          if (mode === "signup") await window.FreqCloud?.signUpWithEmail(email, pass);
          else await window.FreqCloud?.signInWithEmail(email, pass);
        } catch (err) {
          if (statusEl) statusEl.textContent = `Auth failed: ${err?.message || err}`;
        }
      }

      card.querySelector("#btn-cloud-signin")?.addEventListener("click", () => handleEmailAuth("signin"));
      card.querySelector("#btn-cloud-signup")?.addEventListener("click", () => handleEmailAuth("signup"));
      card.querySelector("#cloud-auth-pass")?.addEventListener("keydown", (e) => {
        if (e.key === "Enter") handleEmailAuth("signin");
      });

      card.querySelector("#btn-cloud-signout")?.addEventListener("click", async () => {
        await window.FreqCloud?.signOut();
      });

      card.querySelector("#btn-cloud-sync-now")?.addEventListener("click", async () => {
        const statusEl = card.querySelector("#freq-cloud-status-line");
        if (statusEl) statusEl.textContent = "Syncing profile slices…";
        await window.FreqCloud?.pullAllSlices();
        await pushAllLocalSlices(true);
        if (statusEl) statusEl.innerHTML = `<span class="freq-cloud-dot is-online"></span> Synced just now`;
      });
    }

    function refreshCloudCard() {
      const existing = document.getElementById("freq-cloud-profile-card");
      if (existing) existing.remove();
      renderCloudCardIntoSettings();
    }

    async function pushAllLocalSlices(force = false) {
      const fc = window.FreqCloud;
      if (!fc || !fc.getUser() || !state) return;
      if (!force && fc.isInitialPullDone && !fc.isInitialPullDone()) return;

      // 1. Settings slice
      const setPayload = {
        theme_mode: state.theme_mode || "Ambient",
        apply_theme_to_launcher: Boolean(state.apply_theme_to_launcher),
        scrub_color: state.scrub_color || "",
        experience_level: typeof getExperienceLevel === "function" ? getExperienceLevel() : ""
      };
      const sSig = JSON.stringify(setPayload);
      if (force || sSig !== lastSettingsSig) {
        lastSettingsSig = sSig;
        fc.syncSettings(setPayload);
      }

      // 2. Stats & Achievements slice (monotonic merge)
      const mergedAch = typeof getMergedUnlockedAchievements === "function"
        ? getMergedUnlockedAchievements()
        : { ...(state.unlocked_achievements || {}) };
      const aSig = `${Object.keys(mergedAch).length}|${state.scrobbles?.length || 0}`;
      if (force || aSig !== lastAchSig) {
        lastAchSig = aSig;
        fc.syncStats({
          achievements: mergedAch,
          retroThemesVisited: typeof visitedRetroThemes !== "undefined" ? visitedRetroThemes : [],
          counters: window.FreqAchievements?.getCounters?.() || {},
          equipped: window.FreqAchievements?.getEquipped?.() || null,
          devices: {
            [fc.deviceId]: {
              scrobbles: state.scrobbles?.length || 0,
              updated_at: Date.now()
            }
          }
        });
      }

      // 3. Library slice (portable IDs/counts only, no local file paths)
      const lSig = `${state.liked_tracks?.length || 0}|${state.playlists?.length || 0}|${state.subscribed_artists?.length || 0}`;
      if (force || lSig !== lastLibSig) {
        lastLibSig = lSig;
        fc.syncLibrary({
          liked_count: state.liked_tracks?.length || 0,
          playlist_count: state.playlists?.length || 0,
          subscribed_artist_count: state.subscribed_artists?.length || 0
        });
      }

      // 3b. History slice (recent scrobbles + counts + taste seeds; never overwrite cloud with empty local)
      const localScrobbles = Array.isArray(state.scrobbles) ? state.scrobbles.slice(-500) : [];
      const localArtists = state.artist_counts || {};
      const localGenres = state.genre_counts || {};
      const localSeeds = Array.isArray(state.taste_seeds) ? state.taste_seeds : [];
      const hasHistory = localScrobbles.length > 0 || Object.keys(localArtists).length > 0 || localSeeds.length > 0;
      const hSig = `${localScrobbles.length}|${Object.keys(localArtists).length}|${localSeeds.length}`;
      if (hasHistory && (force || hSig !== window.__lastHistorySig)) {
        window.__lastHistorySig = hSig;
        fc.syncHistory?.({
          scrobbles: localScrobbles,
          artist_counts: localArtists,
          genre_counts: localGenres,
          taste_seeds: localSeeds
        });
      }

      // 4. Playback handoff + Live Presence
      const t = typeof currentTrack === "function" ? currentTrack() : null;
      const isPlaying = Boolean(state.is_playing);
      const posSec = Math.floor(Number(state.position_sec || state.current_time || 0));
      const pSig = `${t?.video_id || ""}|${isPlaying ? 1 : 0}`;

      if (force || pSig !== lastPresenceSig) {
        lastPresenceSig = pSig;
        fc.updateNowPlayingPresence(t && t.video_id ? {
          video_id: t.video_id,
          title: t.title || "",
          artist: t.artist || "",
          thumbnail: t.thumbnail || "",
          playing: isPlaying
        } : null);

        if (t && t.video_id) {
          lastHandoffWriteMs = Date.now();
          fc.syncHandoff({
            video_id: t.video_id,
            title: t.title || "",
            artist: t.artist || "",
            album: t.album || "",
            thumbnail: t.thumbnail || "",
            duration_sec: t.duration_sec || 0,
            position_sec: posSec,
            playing: isPlaying
          }, !isPlaying);
        }
      } else if (t && t.video_id && isPlaying && (Date.now() - lastHandoffWriteMs) > 25000) {
        lastHandoffWriteMs = Date.now();
        fc.syncHandoff({
          video_id: t.video_id,
          title: t.title || "",
          artist: t.artist || "",
          thumbnail: t.thumbnail || "",
          duration_sec: t.duration_sec || 0,
          position_sec: posSec,
          playing: true
        }, false);
      }
    }

    // Apply cloud profile slices when loaded
    window.addEventListener("freq:cloud-profile-loaded", (ev) => {
      const { slices, deviceId } = ev.detail || {};
      if (!slices || !state) return;

      // Apply cloud theme if set
      if (slices.settings?.theme_mode && slices.settings.theme_mode !== state.theme_mode) {
        const nextTheme = slices.settings.theme_mode;
        document.body.dataset.theme = nextTheme;
        state.theme_mode = nextTheme;
        if (typeof syncLauncherThemeClass === "function") syncLauncherThemeClass();
        if (typeof applyScrubColor === "function") applyScrubColor();
        invoke?.("update_settings", { patch: { theme_mode: nextTheme } }).catch(() => {});
      }

      // Monotonically merge cloud achievements into local state
      window.FreqAchievements?.mergeRemoteCounters?.(slices.stats_and_achievements?.counters || {});
      window.FreqAchievements?.mergeRemoteEquipped?.(slices.stats_and_achievements?.equipped || null);
      const remoteDevices = slices.stats_and_achievements?.devices || {};
      const devCount = Object.keys(remoteDevices).length;
      if (devCount > 0) {
        window.FreqAchievements?.setMax?.("cloudDeviceCount", devCount);
      }
      const cloudAch = slices.stats_and_achievements?.achievements || {};
      if (!state.unlocked_achievements) state.unlocked_achievements = {};
      for (const [id, ts] of Object.entries(cloudAch)) {
        if (!state.unlocked_achievements[id]) {
          state.unlocked_achievements[id] = ts;
          if (typeof localUnlockedAchievements !== "undefined") {
            localUnlockedAchievements[id] = ts;
          }
          invoke?.("record_achievement_unlock", { id, unlockedAt: ts }).catch(() => {});
        }
      }
      evaluateAchievements(true);

      // Offer playback handoff if another device played more recently (within 24h)
      const h = slices.playback_handoff;
      const ageMs = h?.updated_at ? (Date.now() - h.updated_at) : Infinity;
      if (h && h.deviceId && h.deviceId !== deviceId && ageMs < 86400000) {
        showHandoffBanner(h);
      }

      // Merge cloud listening history into local state + disk
      const ch = slices.history;
      if (ch && (Array.isArray(ch.scrobbles) || ch.artist_counts || ch.genre_counts || Array.isArray(ch.taste_seeds))) {
        const remoteScrobbles = Array.isArray(ch.scrobbles) ? ch.scrobbles : [];
        const remoteArtists = ch.artist_counts || {};
        const remoteGenres = ch.genre_counts || {};
        const remoteSeeds = Array.isArray(ch.taste_seeds) ? ch.taste_seeds : [];
        if (!Array.isArray(state.scrobbles)) state.scrobbles = [];
        const seen = new Set(state.scrobbles.map(s => `${s.timestamp}|${(s.title||"").toLowerCase()}|${(s.artist||"").toLowerCase()}`));
        for (const sc of remoteScrobbles) {
          const k = `${sc.timestamp}|${(sc.title||"").toLowerCase()}|${(sc.artist||"").toLowerCase()}`;
          if (!seen.has(k)) { seen.add(k); state.scrobbles.push(sc); }
        }
        state.artist_counts = state.artist_counts || {};
        for (const [k, v] of Object.entries(remoteArtists)) {
          state.artist_counts[k] = Math.max(Number(state.artist_counts[k]) || 0, Number(v) || 0);
        }
        state.genre_counts = state.genre_counts || {};
        for (const [k, v] of Object.entries(remoteGenres)) {
          state.genre_counts[k] = Math.max(Number(state.genre_counts[k]) || 0, Number(v) || 0);
        }
        state.taste_seeds = Array.from(new Set([...(state.taste_seeds || []), ...remoteSeeds]));
        invoke?.("merge_cloud_history", {
          scrobbles: remoteScrobbles,
          artistCounts: remoteArtists,
          genreCounts: remoteGenres,
          tasteSeeds: remoteSeeds
        }).catch(() => {});
      }

      // Push any local-only progress back up
      pushAllLocalSlices(true);
    });

    window.addEventListener("freq:ach-state-dirty", () => pushAllLocalSlices(true));
    window.addEventListener("freq:cloud-auth", () => {
      refreshCloudCard();
    });

    // Observe #main-view so the Cloud Profile card appears whenever Settings -> Accounts opens
    const mainEl = $("main-view");
    if (mainEl && typeof MutationObserver !== "undefined") {
      const obs = new MutationObserver(() => renderCloudCardIntoSettings());
      obs.observe(mainEl, { childList: true, subtree: true });
      renderCloudCardIntoSettings();
    }

    // Periodic lightweight watcher for state/playback changes
    setInterval(() => {
      pushAllLocalSlices(false);
    }, 5000);
  }

  setTimeout(initFreqCloudBridge, 600);
})();

window.addEventListener('keydown',(e)=>{if((e.ctrlKey&&e.shiftKey&&(e.key==='I'||e.key==='i'))||e.key==='F12'){e.preventDefault();window.__TAURI__?.core?.invoke?.('toggle_devtools')?.catch?.(()=>{});}});