// FREQ Achievements Engine: Metrics, Counters, 7-Card Hub, Spoiler-Proof Overlay & Nameplate Perks
(function () {
  "use strict";

  const COUNTERS_KEY = "freq_ach_counters_v2";
  const EQUIPPED_KEY = "freq_ach_equipped_v1";

  const DEFAULT_EQUIPPED = {
    badge: "signal",
    genreFlair: "auto",
    ring: "accent",
    title: "",
    liveEq: true
  };

  function safeParse(raw, fallback) {
    try { return raw ? JSON.parse(raw) : fallback; } catch { return fallback; }
  }

  let counters = safeParse(localStorage.getItem(COUNTERS_KEY), {});
  if (!counters || typeof counters !== "object") counters = {};
  let equipped = { ...DEFAULT_EQUIPPED, ...(safeParse(localStorage.getItem(EQUIPPED_KEY), {}) || {}) };

  let sessionPlays = 0;
  let noSkipStreak = 0;
  let recentThemeTimes = [];
  let recentUnlockTimes = [];
  let versionClickCount = 0;
  let lastOverlayCat = null;
  let counterRev = 0;

  function saveCounters() {
    counterRev += 1;
    try { localStorage.setItem(COUNTERS_KEY, JSON.stringify(counters)); } catch {}
  }

  function saveEquipped(triggerCloud = true) {
    counterRev += 1;
    try { localStorage.setItem(EQUIPPED_KEY, JSON.stringify(equipped)); } catch {}
    renderNameplateFlair();
    if (triggerCloud) {
      window.dispatchEvent(new CustomEvent("freq:ach-state-dirty"));
    }
  }

  function bump(key, delta = 1) {
    counters[key] = (Number(counters[key]) || 0) + delta;
    saveCounters();
    return counters[key];
  }

  function setMax(key, val) {
    const num = Number(val) || 0;
    if (num > (Number(counters[key]) || 0)) {
      counters[key] = num;
      saveCounters();
    }
    return Number(counters[key]) || 0;
  }

  function addUnique(key, val) {
    if (!val) return 0;
    const arr = Array.isArray(counters[key]) ? counters[key] : [];
    if (!arr.includes(val)) {
      arr.push(val);
      counters[key] = arr;
      saveCounters();
    }
    return arr.length;
  }

  function setFlag(key) {
    if (!counters[key]) {
      counters[key] = 1;
      saveCounters();
    }
  }

  function getCounters() { return { ...counters }; }
  function getEquipped() { return { ...equipped }; }
  function getRevision() { return counterRev; }

  function mergeRemoteCounters(remote = {}) {
    if (!remote || typeof remote !== "object") return;
    let changed = false;
    for (const [k, v] of Object.entries(remote)) {
      if (Array.isArray(v)) {
        const merged = Array.from(new Set([...(Array.isArray(counters[k]) ? counters[k] : []), ...v]));
        if (merged.length !== (Array.isArray(counters[k]) ? counters[k].length : 0)) {
          counters[k] = merged;
          changed = true;
        }
      } else if (typeof v === "number") {
        const cur = Number(counters[k]) || 0;
        if (v > cur) {
          counters[k] = v;
          changed = true;
        }
      }
    }
    if (changed) saveCounters();
  }

  function mergeRemoteEquipped(remote) {
    if (!remote || typeof remote !== "object") return;
    equipped = { ...DEFAULT_EQUIPPED, ...equipped, ...remote };
    saveEquipped(false);
  }

  function escHtml(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function formatDurationMMSS(sec) {
    const s = Math.round(Number(sec) || 0);
    if (s <= 0) return "";
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${r < 10 ? "0" : ""}${r}`;
  }

  function isPalindromeDur(sec) {
    const str = formatDurationMMSS(sec).replace(":", "");
    if (str.length < 3) return false;
    return str === str.split("").reverse().join("");
  }

  function computeTopGenre(state) {
    const counts = {};
    for (const s of (state?.scrobbles || [])) {
      for (const g of (s?.genres || [])) {
        const clean = String(g || "").trim();
        if (!clean || clean.length > 28) continue;
        const k = clean.toLowerCase();
        if (k === "music" || k === "unknown") continue;
        counts[clean] = (counts[clean] || 0) + 1;
      }
    }
    let best = "";
    let bestN = 0;
    for (const [g, n] of Object.entries(counts)) {
      if (n > bestN) { bestN = n; best = g; }
    }
    return best;
  }

  function computeMetrics(state, visitedRetroThemes, unlockedMap, cleanArtistFn, isGarbageGenreFn) {
    const scrobbles = state?.scrobbles || [];
    const artistCounts = {};
    const artistTracks = {};
    const albumTracks = {};
    const trackCounts = {};
    const genreSet = new Set();
    const dayCounts = {};
    const daySec = {};
    const dayGenres = {};
    const lunchDaysSet = new Set();
    const distinctHoursSet = new Set();
    const distinctWeekdaysSet = new Set();
    const dateSet = new Set();

    let totalSec = 0;
    let nightPlays = 0;
    let earlyPlays = 0;
    let hour3Plays = 0;
    let mondayMorningPlays = 0;
    let fridayEveningPlays = 0;
    let weekendPlays = 0;
    let jan1Plays = 0;
    let dec31Plays = 0;
    let oct31Plays = 0;
    let dec21Plays = 0;
    let jun21Plays = 0;
    let tracksOver10m = 0;
    let tracksOver20m = 0;
    let tracksUnder60s = 0;
    let freqTitlePlays = 0;
    let midnightTrackNight = 0;
    let leetTimePlays = 0;
    let palindromeDurs = 0;
    let dur404Plays = 0;
    let zeroHourPlays = 0;

    let maxConsecutiveSame = 0;
    let curConsecutive = 0;
    let prevTrackKey = "";

    for (const s of scrobbles) {
      const artistRaw = s?.artist || "";
      const artistKey = (typeof cleanArtistFn === "function" ? cleanArtistFn(artistRaw) : artistRaw).trim().toLowerCase();
      const titleRaw = String(s?.title || "").trim();
      const titleLower = titleRaw.toLowerCase();
      const trackKey = `${artistKey}::${titleLower}`;

      if (artistKey) {
        artistCounts[artistKey] = (artistCounts[artistKey] || 0) + 1;
        if (!artistTracks[artistKey]) artistTracks[artistKey] = new Set();
        if (titleLower) artistTracks[artistKey].add(titleLower);
      }
      if (titleLower) {
        trackCounts[trackKey] = (trackCounts[trackKey] || 0) + 1;
        if (trackKey === prevTrackKey) {
          curConsecutive += 1;
        } else {
          curConsecutive = 1;
          prevTrackKey = trackKey;
        }
        if (curConsecutive > maxConsecutiveSame) maxConsecutiveSame = curConsecutive;
      }
      if (s?.album) {
        const ak = String(s.album).trim().toLowerCase();
        if (ak) {
          if (!albumTracks[ak]) albumTracks[ak] = new Set();
          if (titleLower) albumTracks[ak].add(titleLower);
        }
      }

      const dur = Number(s?.duration_sec || s?.duration || 210);
      totalSec += dur > 0 ? dur : 210;
      if (dur >= 600) tracksOver10m += 1;
      if (dur >= 1200) tracksOver20m += 1;
      if (dur > 0 && dur < 60) tracksUnder60s += 1;
      if (Math.round(dur) === 244) dur404Plays += 1;
      if (isPalindromeDur(dur)) palindromeDurs += 1;

      if (/\b(frequency|freq|hertz)\b/i.test(titleRaw)) freqTitlePlays += 1;

      const sGenres = s?.genres || [];
      const dayGenreBucket = [];
      for (const g of sGenres) {
        if (g && g.trim() && !(typeof isGarbageGenreFn === "function" && isGarbageGenreFn(g))) {
          const gl = g.trim().toLowerCase();
          genreSet.add(gl);
          dayGenreBucket.push(gl);
        }
      }

      if (s?.timestamp) {
        const d = new Date(s.timestamp * 1000);
        const hr = d.getHours();
        const mn = d.getMinutes();
        const dow = d.getDay();
        const mo = d.getMonth() + 1;
        const dom = d.getDate();
        const dayKey = `${d.getFullYear()}-${String(mo).padStart(2, "0")}-${String(dom).padStart(2, "0")}`;

        dateSet.add(dayKey);
        distinctHoursSet.add(hr);
        distinctWeekdaysSet.add(dow);
        dayCounts[dayKey] = (dayCounts[dayKey] || 0) + 1;
        daySec[dayKey] = (daySec[dayKey] || 0) + (dur > 0 ? dur : 210);
        if (!dayGenres[dayKey]) dayGenres[dayKey] = new Set();
        for (const gl of dayGenreBucket) dayGenres[dayKey].add(gl);

        if (hr >= 0 && hr < 4) nightPlays += 1;
        if (hr >= 5 && hr < 7) earlyPlays += 1;
        if (hr === 3) hour3Plays += 1;
        if (hr === 12 && dow >= 1 && dow <= 5) lunchDaysSet.add(dayKey);
        if (dow === 1 && hr < 9) mondayMorningPlays += 1;
        if (dow === 5 && hr >= 17) fridayEveningPlays += 1;
        if (dow === 0 || dow === 6) weekendPlays += 1;
        if (mo === 1 && dom === 1) jan1Plays += 1;
        if (mo === 12 && dom === 31) dec31Plays += 1;
        if (mo === 10 && dom === 31) oct31Plays += 1;
        if (mo === 12 && dom === 21) dec21Plays += 1;
        if (mo === 6 && dom === 21) jun21Plays += 1;
        if (hr === 13 && mn === 37) leetTimePlays += 1;
        if (hr === 0 && mn === 0) zeroHourPlays += 1;
        if ((hr >= 0 && hr < 4) && (/the midnight/i.test(artistRaw) || /\bmidnight\b/i.test(titleRaw))) {
          midnightTrackNight += 1;
        }
      }
    }

    // Best listening streak
    const sortedDays = Array.from(dateSet).sort();
    let bestStreak = 0;
    let curStreak = 0;
    let prevDayMs = null;
    for (const dk of sortedDays) {
      const ms = Date.parse(dk + "T00:00:00Z");
      if (prevDayMs !== null && Math.round((ms - prevDayMs) / 86400000) === 1) {
        curStreak += 1;
      } else {
        curStreak = 1;
      }
      if (curStreak > bestStreak) bestStreak = curStreak;
      prevDayMs = ms;
    }

    const maxDayPlays = Object.values(dayCounts).reduce((a, b) => Math.max(a, b), 0);
    const maxDayHours = Math.floor(Object.values(daySec).reduce((a, b) => Math.max(a, b), 0) / 3600);
    const maxDayGenres = Object.values(dayGenres).reduce((a, s) => Math.max(a, s.size), 0);
    const topArtistPlays = Object.values(artistCounts).reduce((a, b) => Math.max(a, b), 0);
    const oneTrackArtists = Object.values(artistCounts).filter((n) => n === 1).length;
    const maxTracksPerArtist = Object.values(artistTracks).reduce((a, s) => Math.max(a, s.size), 0);
    const maxTracksPerAlbum = Object.values(albumTracks).reduce((a, s) => Math.max(a, s.size), 0);
    const topTrackPlays = Object.values(trackCounts).reduce((a, b) => Math.max(a, b), 0);

    // Live theme + current track contextual Easter eggs
    const theme = String(state?.theme_mode || document.body?.dataset?.theme || "");
    const now = new Date();
    const nowHr = now.getHours();
    const nowMo = now.getMonth() + 1;
    if (theme) addUnique("themesUsed", theme);
    if (theme === "WinterSnow") setFlag("winterSnowUsed");
    if (theme === "Sunset" && nowHr >= 18 && nowHr < 20 && state?.is_playing) setFlag("goldenHourSunset");
    if (theme === "Sakura" && (nowMo === 3 || nowMo === 4)) setFlag("sakuraSpring");
    if ((theme === "Nordic" || theme === "WinterSnow") && (nowMo === 12 || nowMo === 1 || nowMo === 2)) setFlag("midwinterTheme");
    if (theme === "Synthwave" && nowHr >= 0 && nowHr < 4) setFlag("synthwaveMidnight");

    const curTrack =
      (Array.isArray(state?.tracks) && Number.isInteger(state?.current_idx) ? state.tracks[state.current_idx] : null) ||
      state?.current_track ||
      (Array.isArray(state?.queue) ? state.queue[state.queue_index] : null);
    if (curTrack && state?.is_playing) {
      const ctTitle = String(curTrack.title || "");
      const ctGenres = [
        ...(Array.isArray(curTrack.genres) ? curTrack.genres : []),
        curTrack.genre || ""
      ].join(" ").toLowerCase();
      if (theme === "Sakura" && /\b(bloom|petal|spring|sakura)\b/i.test(ctTitle)) setFlag("sakuraTitleMatch");
      if (theme === "Crimson" && /metal/i.test(ctGenres)) setFlag("crimsonMetal");
      if (theme === "Forest" && /(ambient|folk|acoustic)/i.test(ctGenres)) setFlag("forestChill");
      if ((theme === "Nordic" || theme === "WinterSnow") && /\b(winter|snow|ice|frost)\b/i.test(ctTitle)) setFlag("nordicTitleMatch");
    }

    const unlockedOtherCount = Object.keys(unlockedMap || {}).filter((id) => id !== "completionist_100").length;
    const cloudSignedIn = (window.FreqCloud?.isSignedIn?.() || Boolean(window.FreqCloud?.getUser?.())) ? 1 : (Number(counters.cloudSignedIn) || 0);
    if (cloudSignedIn) setFlag("cloudSignedIn");

    const createdCount = Number(state?.playlists_created_count) || 0;
    const ytPlaylists = (state?.playlists || []).length;
    const totalPlays = Math.max(scrobbles.length, Number(state?.total_scrobbles_count) || 0);
    const totalHours = Math.floor(Math.max(totalSec, totalPlays * 180) / 3600);
    const flairEquipped = (equipped.badge && equipped.badge !== "none") || equipped.title ? 1 : 0;

    return {
      totalPlays,
      totalHours,
      bestStreak,
      maxDayHours,
      maxDayPlays,
      topArtistPlays,
      uniqueArtists: Object.keys(artistCounts).length,
      uniqueGenres: genreSet.size,
      orbitOpens: Number(counters.orbitOpens) || 0,
      orbitHops: Number(counters.orbitHops) || 0,
      icebergOpens: Number(counters.icebergOpens) || 0,
      icebergClicks: Number(counters.icebergClicks) || 0,
      maxDayGenres,
      sessionPlays: Math.max(sessionPlays, Number(counters.maxSessionPlays) || 0),
      oneTrackArtists,
      maxTracksPerArtist,
      uniqueTracks: Object.keys(trackCounts).length,
      playlistCount: Math.max(createdCount, ytPlaylists),
      likedCount: (state?.liked_tracks || []).length,
      lyricsOpens: Number(state?.lyrics_stage_opens) || 0,
      themesUsedCount: Array.isArray(counters.themesUsed) ? counters.themesUsed.length : 1,
      winterSnowUsed: Number(counters.winterSnowUsed) || 0,
      cloudSignedIn,
      cloudDeviceCount: Math.max(1, Number(counters.cloudDeviceCount) || 1),
      spotifyImported: ((state?.spotify_playlists?.length || 0) + (state?.spotify_liked_tracks?.length || 0)) > 0 ? 1 : (Number(counters.spotifyImported) || 0),
      lastfmConnected: (state?.socials?.lastfm_connected || state?.socials?.lastfm_username || state?.lastfm_username) ? 1 : (Number(counters.lastfmConnected) || 0),
      subscribedArtists: (state?.subscribed_artists || []).length,
      eqOpens: Number(counters.eqOpens) || 0,
      localOpens: Number(counters.localOpens) || 0,
      queueActions: Number(counters.queueActions) || 0,
      keyShortcuts: Number(counters.keyShortcuts) || 0,
      searchCount: Number(counters.searchCount) || 0,
      viewsVisitedCount: Array.isArray(counters.viewsVisited) ? counters.viewsVisited.length : 1,
      socialOpens: Number(counters.socialOpens) || 0,
      friendsCount: Number(counters.friendsCount) || 0,
      lobbiesHosted: Number(counters.lobbiesHosted) || 0,
      lobbiesJoined: Number(counters.lobbiesJoined) || 0,
      lobbiesTotal: (Number(counters.lobbiesHosted) || 0) + (Number(counters.lobbiesJoined) || 0),
      socialMessages: Number(counters.socialMessages) || 0,
      tracksShared: Number(counters.tracksShared) || 0,
      botConnected: (state?.socials?.discord_bot_in_voice || state?.socials?.discord_has_bot_token) ? 1 : (Number(counters.botConnected) || 0),
      botTracksQueued: Math.max(Number(counters.botTracksQueued) || 0, Array.isArray(state?.socials?.discord_bot_queue) ? state.socials.discord_bot_queue.length : 0),
      botLateNight: Number(counters.botLateNight) || 0,
      flairEquipped,
      genreFlairEnabled: equipped.genreFlair && equipped.genreFlair !== "off" ? 1 : 0,
      profileComplete: (cloudSignedIn && (Number(counters.socialOpens) || 0) > 0 && flairEquipped) ? 1 : 0,
      nightPlays,
      earlyPlays,
      hour3Plays,
      lunchDays: lunchDaysSet.size,
      mondayMorningPlays,
      fridayEveningPlays,
      weekendPlays,
      jan1Plays,
      dec31Plays,
      oct31Plays,
      dec21Plays,
      jun21Plays,
      goldenHourSunset: Number(counters.goldenHourSunset) || 0,
      sakuraSpring: Number(counters.sakuraSpring) || 0,
      midwinterTheme: Number(counters.midwinterTheme) || 0,
      distinctHours: distinctHoursSet.size,
      distinctWeekdays: distinctWeekdaysSet.size,
      maxConsecutiveSame,
      topTrackPlays,
      quickSkips: Number(counters.quickSkips) || 0,
      noSkipStreak: Math.max(noSkipStreak, Number(counters.bestNoSkipStreak) || 0),
      tracksOver10m,
      tracksOver20m,
      tracksUnder60s,
      maxVolumeHit: Number(counters.maxVolumeHit) || 0,
      whisperVolumeHit: Number(counters.whisperVolumeHit) || 0,
      replaysTriggered: Number(counters.replaysTriggered) || 0,
      shufflePlays: Number(counters.shufflePlays) || 0,
      repeatToggles: Number(counters.repeatToggles) || 0,
      maxTracksPerAlbum,
      cabinVisits: Number(state?.cabin_visits_triggered) || 0,
      retroThemesVisited: Array.isArray(visitedRetroThemes) ? visitedRetroThemes.length : 0,
      abyssalTreasures: Number(state?.abyssal_treasures_found) || 0,
      freqTitlePlays,
      synthwaveMidnight: Number(counters.synthwaveMidnight) || 0,
      midnightTrackNight,
      sakuraTitleMatch: Number(counters.sakuraTitleMatch) || 0,
      crimsonMetal: Number(counters.crimsonMetal) || 0,
      forestChill: Number(counters.forestChill) || 0,
      nordicTitleMatch: Number(counters.nordicTitleMatch) || 0,
      discoFever: Number(counters.discoFever) || 0,
      leetTimePlays,
      palindromeDurs,
      dur404Plays,
      zeroHourPlays,
      versionClicks: Math.max(versionClickCount, Number(counters.versionClicks) || 0),
      searchedFreq: Number(counters.searchedFreq) || 0,
      mutedWhilePlaying: Number(counters.mutedWhilePlaying) || 0,
      overclockedBurst: Number(counters.overclockedBurst) || 0,
      unlockedOtherCount
    };
  }

  function recordUnlockBurst() {
    const now = Date.now();
    recentUnlockTimes = recentUnlockTimes.filter((t) => now - t <= 60000);
    recentUnlockTimes.push(now);
    if (recentUnlockTimes.length >= 3) {
      setFlag("overclockedBurst");
    }
  }

  // Render the 7-Card Hub + Next Perk Progress Bar inside #stats-achievements-shelf
  function renderHubHtml(unlockedMap, metrics) {
    const catList = window.FreqAchCatalog?.CATEGORIES || [];
    const allAch = window.FreqAchCatalog?.ACHIEVEMENTS || [];
    const perks = window.FreqAchCatalog?.PERK_REWARDS || [];
    const totalUnlocked = allAch.filter((a) => !!unlockedMap[a.id]).length;
    const nextPerk = perks.find((p) => totalUnlocked < p.threshold);

    const perkBanner = nextPerk
      ? `<div class="ach-perk-bar">
           <div class="ach-perk-bar-top">
             <span class="ach-perk-next">Next Perk: <strong>${escHtml(nextPerk.title)}</strong> — ${escHtml(nextPerk.desc)}</span>
             <span class="ach-perk-count">${totalUnlocked} / ${nextPerk.threshold}</span>
           </div>
           <div class="ach-progress-track"><div class="ach-progress-fill" style="width:${Math.min(100, Math.round((totalUnlocked / nextPerk.threshold) * 100))}%"></div></div>
         </div>`
      : `<div class="ach-perk-bar complete">
           <div class="ach-perk-bar-top">
             <span class="ach-perk-next">★ All Nameplate Perks Unlocked!</span>
             <span class="ach-perk-count">${totalUnlocked} / ${allAch.length}</span>
           </div>
         </div>`;

    const cardsHtml = catList.map((cat) => {
      const items = allAch.filter((a) => a.cat === cat.id);
      const done = items.filter((a) => !!unlockedMap[a.id]).length;
      const pct = items.length ? Math.round((done / items.length) * 100) : 0;
      return `
        <button type="button" class="ach-hub-card ${done === items.length && items.length ? "is-complete" : ""}" data-ach-cat="${escHtml(cat.id)}">
          <div class="ach-hub-top">
            <span class="ach-hub-icon" aria-hidden="true">${escHtml(cat.icon)}</span>
            <span class="ach-hub-ratio">${done} / ${items.length}</span>
          </div>
          <div class="ach-hub-title">${escHtml(cat.title)}</div>
          <div class="ach-hub-sub">${escHtml(cat.subtitle)}</div>
          <div class="ach-progress-track" style="margin-top:8px">
            <div class="ach-progress-fill" style="width:${pct}%"></div>
          </div>
        </button>
      `;
    }).join("");

    return `
      <div class="ach-header-row">
        <div>
          <div class="shelf-kicker">MILESTONES, SECRETS &amp; PERKS</div>
          <h2 class="shelf-title sm" style="margin-top:2px">Achievements</h2>
        </div>
        <div class="ach-header-actions">
          <span class="ach-summary-meta">${totalUnlocked} of ${allAch.length} unlocked</span>
          <button type="button" id="btn-open-flair-picker" class="pill-btn ach-flair-btn">Customize Flair</button>
        </div>
      </div>
      ${perkBanner}
      <div class="ach-hub-grid">${cardsHtml}</div>
    `;
  }

  function openCategoryOverlay(catId, unlockedMap, metrics) {
    const backdrop = document.getElementById("ach-overlay-backdrop");
    const panel = document.getElementById("ach-overlay-card");
    if (!backdrop || !panel) return;

    const cat = (window.FreqAchCatalog?.CATEGORIES || []).find((c) => c.id === catId);
    const items = (window.FreqAchCatalog?.ACHIEVEMENTS || []).filter((a) => a.cat === catId);
    if (!cat) return;
    lastOverlayCat = catId;

    const done = items.filter((a) => !!unlockedMap[a.id]).length;

    // Sort: unlocked first, then by completion % descending (secrets stay unsorted/masked when locked)
    const sorted = [...items].sort((a, b) => {
      const ua = !!unlockedMap[a.id] ? 1 : 0;
      const ub = !!unlockedMap[b.id] ? 1 : 0;
      if (ua !== ub) return ub - ua;
      if (a.secret && !ua) return 0;
      const pa = Math.min(1, a.measure(metrics) / Math.max(1, a.target));
      const pb = Math.min(1, b.measure(metrics) / Math.max(1, b.target));
      return pb - pa;
    });

    const rowsHtml = sorted.map((ach) => {
      const unlockedTs = unlockedMap[ach.id];
      const isUnlocked = !!unlockedTs;

      // Strictly spoiler-proof for locked secret achievements: no title, no desc, no hint, no progress, no tooltips
      if (ach.secret && !isUnlocked) {
        return `
          <div class="ach-card locked is-secret-locked">
            <div class="ach-icon" aria-hidden="true">?</div>
            <div class="ach-card-body">
              <div class="ach-card-top">
                <div class="ach-card-title">???</div>
                <span class="ach-status-tag">?</span>
              </div>
              <div class="ach-card-desc">?</div>
            </div>
          </div>
        `;
      }

      const currentVal = Math.min(ach.target, ach.measure(metrics));
      const pct = Math.min(100, Math.round((currentVal / Math.max(1, ach.target)) * 100));
      const statusText = isUnlocked
        ? `✓ ${new Date(unlockedTs * 1000).toLocaleDateString(undefined, { month: "short", day: "numeric" })}`
        : `${pct}%`;

      return `
        <div class="ach-card ${isUnlocked ? "unlocked" : "locked"}">
          <div class="ach-icon" aria-hidden="true">${escHtml(ach.icon)}</div>
          <div class="ach-card-body">
            <div class="ach-card-top">
              <div class="ach-card-title">${escHtml(ach.title)}</div>
              <span class="ach-status-tag">${escHtml(statusText)}</span>
            </div>
            <div class="ach-card-desc">${escHtml(ach.desc)}</div>
            <div class="ach-progress-row">
              <div class="ach-progress-track">
                <div class="ach-progress-fill" style="width:${isUnlocked ? 100 : pct}%"></div>
              </div>
              <span class="ach-progress-label">${isUnlocked ? ach.target : currentVal}/${ach.target}</span>
            </div>
          </div>
        </div>
      `;
    }).join("");

    panel.innerHTML = `
      <div class="modal-header ach-overlay-header">
        <div>
          <div class="shelf-kicker">CATEGORY ${escHtml(cat.code)} · ${done} / ${items.length} UNLOCKED</div>
          <h3 class="ach-overlay-title">${escHtml(cat.icon)} ${escHtml(cat.title)}</h3>
        </div>
        <button type="button" class="icon-btn" id="ach-overlay-close" aria-label="Close">✕</button>
      </div>
      <div class="ach-overlay-scroll">
        <div class="ach-grid">${rowsHtml}</div>
      </div>
    `;

    backdrop.classList.remove("hidden");
    document.getElementById("ach-overlay-close")?.addEventListener("click", closeOverlay);
  }

  function openFlairPicker(unlockedMap, state) {
    const backdrop = document.getElementById("ach-overlay-backdrop");
    const panel = document.getElementById("ach-overlay-card");
    if (!backdrop || !panel) return;

    const allAch = window.FreqAchCatalog?.ACHIEVEMENTS || [];
    const totalUnlocked = allAch.filter((a) => !!unlockedMap[a.id]).length;
    const badges = window.FreqAchCatalog?.BADGE_PACK || [];
    const titles = window.FreqAchCatalog?.PROFILE_TITLES || [];
    const perks = window.FreqAchCatalog?.PERK_REWARDS || [];
    const topGenre = computeTopGenre(state) || "Your Top Genre";

    const canGenre = totalUnlocked >= 10;
    const canRing = totalUnlocked >= 30;
    const canTitle = totalUnlocked >= 40;
    const canLiveEq = totalUnlocked >= 55;

    panel.innerHTML = `
      <div class="modal-header ach-overlay-header">
        <div>
          <div class="shelf-kicker">NAMEPLATE PERKS · ${totalUnlocked} ACHIEVEMENTS UNLOCKED</div>
          <h3 class="ach-overlay-title">Customize Flair</h3>
        </div>
        <button type="button" class="icon-btn" id="ach-overlay-close" aria-label="Close">✕</button>
      </div>
      <div class="ach-overlay-scroll ach-flair-picker">
        <div class="ach-flair-group">
          <div class="ach-flair-label">Nameplate Badge</div>
          <div class="ach-flair-options">
            ${badges.map((b) => {
              const locked = totalUnlocked < b.minUnlocked;
              const active = equipped.badge === b.id;
              return `<button type="button" class="ach-flair-chip ${active ? "is-active" : ""} ${locked ? "is-locked" : ""}" data-pick-badge="${escHtml(b.id)}" ${locked ? "disabled" : ""}>
                ${b.svg ? `<span class="ach-chip-svg">${b.svg}</span>` : ""}
                <span>${escHtml(b.label)}${locked ? ` (${b.minUnlocked})` : ""}</span>
              </button>`;
            }).join("")}
          </div>
        </div>

        <div class="ach-flair-group">
          <div class="ach-flair-label">Favorite Genre Flair ${canGenre ? "" : "(Unlocks at 10)"}</div>
          <div class="ach-flair-options">
            <button type="button" class="ach-flair-chip ${equipped.genreFlair === "auto" ? "is-active" : ""}" data-pick-genre="auto" ${canGenre ? "" : "disabled"}>Auto (${escHtml(topGenre)})</button>
            <button type="button" class="ach-flair-chip ${equipped.genreFlair === "off" ? "is-active" : ""}" data-pick-genre="off" ${canGenre ? "" : "disabled"}>Hidden</button>
          </div>
        </div>

        <div class="ach-flair-group">
          <div class="ach-flair-label">Profile Accent Ring ${canRing ? "" : "(Unlocks at 30)"}</div>
          <div class="ach-flair-options">
            <button type="button" class="ach-flair-chip ${equipped.ring === "accent" ? "is-active" : ""}" data-pick-ring="accent" ${canRing ? "" : "disabled"}>Theme Accent</button>
            <button type="button" class="ach-flair-chip ${equipped.ring === "off" ? "is-active" : ""}" data-pick-ring="off" ${canRing ? "" : "disabled"}>Off</button>
          </div>
        </div>

        <div class="ach-flair-group">
          <div class="ach-flair-label">Profile Title ${canTitle ? "" : "(Unlocks at 40)"}</div>
          <div class="ach-flair-options">
            ${titles.map((t) => `<button type="button" class="ach-flair-chip ${equipped.title === t ? "is-active" : ""}" data-pick-title="${escHtml(t)}" ${canTitle ? "" : "disabled"}>${escHtml(t || "None")}</button>`).join("")}
          </div>
        </div>

        <div class="ach-flair-group">
          <div class="ach-flair-label">Live Mini-Equalizer ${canLiveEq ? "" : "(Unlocks at 55)"}</div>
          <div class="ach-flair-options">
            <button type="button" class="ach-flair-chip ${equipped.liveEq ? "is-active" : ""}" data-pick-eq="1" ${canLiveEq ? "" : "disabled"}>Enabled while playing</button>
            <button type="button" class="ach-flair-chip ${!equipped.liveEq ? "is-active" : ""}" data-pick-eq="0" ${canLiveEq ? "" : "disabled"}>Off</button>
          </div>
        </div>

        <div class="ach-flair-group">
          <div class="ach-flair-label">Perk Ladder</div>
          <div class="ach-perk-ladder">
            ${perks.map((p) => {
              const ok = totalUnlocked >= p.threshold;
              return `<div class="ach-ladder-row ${ok ? "is-unlocked" : ""}">
                <span class="ach-ladder-num">${p.threshold}</span>
                <div><strong>${escHtml(p.title)}</strong> — ${escHtml(p.desc)}</div>
                <span>${ok ? "✓" : "Locked"}</span>
              </div>`;
            }).join("")}
          </div>
        </div>
      </div>
    `;

    backdrop.classList.remove("hidden");
    document.getElementById("ach-overlay-close")?.addEventListener("click", closeOverlay);

    panel.querySelectorAll("[data-pick-badge]").forEach((btn) => {
      btn.addEventListener("click", () => { equipped.badge = btn.dataset.pickBadge; saveEquipped(true); openFlairPicker(unlockedMap, state); });
    });
    panel.querySelectorAll("[data-pick-genre]").forEach((btn) => {
      btn.addEventListener("click", () => { equipped.genreFlair = btn.dataset.pickGenre; saveEquipped(true); openFlairPicker(unlockedMap, state); });
    });
    panel.querySelectorAll("[data-pick-ring]").forEach((btn) => {
      btn.addEventListener("click", () => { equipped.ring = btn.dataset.pickRing; saveEquipped(true); openFlairPicker(unlockedMap, state); });
    });
    panel.querySelectorAll("[data-pick-title]").forEach((btn) => {
      btn.addEventListener("click", () => { equipped.title = btn.dataset.pickTitle; saveEquipped(true); openFlairPicker(unlockedMap, state); });
    });
    panel.querySelectorAll("[data-pick-eq]").forEach((btn) => {
      btn.addEventListener("click", () => { equipped.liveEq = btn.dataset.pickEq === "1"; saveEquipped(true); openFlairPicker(unlockedMap, state); });
    });
  }

  function closeOverlay() {
    const backdrop = document.getElementById("ach-overlay-backdrop");
    const panel = document.getElementById("ach-overlay-card");
    if (backdrop) backdrop.classList.add("hidden");
    if (panel) panel.innerHTML = "";
    lastOverlayCat = null;
  }

  function bindHubEvents(container, getUnlockedFn, getMetricsFn, getStateFn) {
    if (!container) return;
    container.querySelectorAll("[data-ach-cat]").forEach((btn) => {
      btn.addEventListener("click", () => {
        openCategoryOverlay(btn.dataset.achCat, getUnlockedFn(), getMetricsFn());
      });
    });
    container.querySelector("#btn-open-flair-picker")?.addEventListener("click", () => {
      openFlairPicker(getUnlockedFn(), getStateFn());
    });
  }

  // Inject subtle earned badge, genre pill, accent ring & live mini-EQ onto #btn-account
  function renderNameplateFlair(unlockedMap, state) {
    const btn = document.getElementById("btn-account");
    if (!btn) return;
    const allAch = window.FreqAchCatalog?.ACHIEVEMENTS || [];
    const uMap = unlockedMap || window.__freqLastUnlockedMap || {};
    const st = state || window.__freqLastState || null;
    if (unlockedMap) window.__freqLastUnlockedMap = unlockedMap;
    if (state) window.__freqLastState = state;

    const totalUnlocked = allAch.filter((a) => !!uMap[a.id]).length;
    btn.classList.toggle("has-perk-ring", totalUnlocked >= 30 && equipped.ring === "accent");

    let slot = document.getElementById("account-perk-flair");
    if (!slot) {
      slot = document.createElement("span");
      slot.id = "account-perk-flair";
      slot.className = "account-perk-flair";
      btn.appendChild(slot);
    }

    const parts = [];
    if (totalUnlocked >= 3 && equipped.badge && equipped.badge !== "none") {
      const b = (window.FreqAchCatalog?.BADGE_PACK || []).find((x) => x.id === equipped.badge);
      if (b && totalUnlocked >= b.minUnlocked && b.svg) {
        parts.push(`<span class="perk-badge-icon" title="${escHtml(b.label)}">${b.svg}</span>`);
      }
    }
    if (totalUnlocked >= 10 && equipped.genreFlair === "auto") {
      const topG = computeTopGenre(st);
      if (topG) {
        parts.push(`<span class="perk-genre-pill">${escHtml(topG)}</span>`);
      }
    }
    if (totalUnlocked >= 55 && equipped.liveEq && st?.is_playing) {
      parts.push(`<span class="perk-live-eq" aria-hidden="true"><i></i><i></i><i></i></span>`);
    }
    slot.innerHTML = parts.join("");
  }

  // Passive, zero-bloat DOM listeners for app-driving interactions & Easter eggs
  function initPassiveTrackers() {
    // Backdrop click / Escape closes overlay
    document.addEventListener("click", (e) => {
      const bd = document.getElementById("ach-overlay-backdrop");
      if (bd && !bd.classList.contains("hidden") && e.target === bd) closeOverlay();

      const t = e.target;
      if (!t || !t.closest) return;

      // Nav tabs & sub-views
      const navTab = t.closest("[data-tab]");
      if (navTab?.dataset?.tab) {
        addUnique("viewsVisited", navTab.dataset.tab);
        if (navTab.dataset.tab === "socials" || navTab.dataset.tab === "friends") bump("socialOpens");
        if (navTab.dataset.tab === "local") bump("localOpens");
      } else if (t.closest("#btn-nav-local")) {
        addUnique("viewsVisited", "local");
        bump("localOpens");
      }
      const exploreNav = t.closest("[data-explore-nav]");
      if (exploreNav?.dataset?.exploreNav) {
        const v = exploreNav.dataset.exploreNav;
        addUnique("viewsVisited", v);
        if (v === "orbit") bump("orbitOpens");
        if (v === "iceberg") bump("icebergOpens");
      }
      if (t.closest("#btn-eq-modal")) bump("eqOpens");
      if (t.closest(".orbit-node, [data-orbit-artist]")) bump("orbitHops");
      if (t.closest(".iceberg-tag, .iceberg-chip, [data-iceberg-genre]")) bump("icebergClicks");
      if (t.closest("#btn-repeat, [data-action='repeat']")) bump("repeatToggles");
      if (t.closest("#btn-mute, [data-action='mute']")) {
        if (!window.__freqLastState || window.__freqLastState.is_playing) {
          setFlag("mutedWhilePlaying");
        }
      }

      // Version click Easter egg (Who Made This?)
      const verEl = t.closest("[id*='version'], .app-version, .about-version");
      if (verEl) {
        versionClickCount += 1;
        bump("versionClicks");
      }
    }, true);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeOverlay();
      const tag = (e.target?.tagName || "").toLowerCase();
      if (tag !== "input" && tag !== "textarea") {
        if ([" ", "ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "m", "M", "k", "K"].includes(e.key)) {
          bump("keyShortcuts");
        }
      } else if (e.key === "Enter" && (e.target?.type === "search" || e.target?.id?.includes("search"))) {
        bump("searchCount");
        if (/^\s*freq\s*$/i.test(e.target?.value || "")) setFlag("searchedFreq");
      }
    });

    // Watch theme changes for Spectrum & Disco Fever (5 themes in 10s)
    if (document.body) {
      let lastTheme = document.body.dataset.theme || "";
      const obs = new MutationObserver(() => {
        const cur = document.body.dataset.theme || "";
        if (cur && cur !== lastTheme) {
          lastTheme = cur;
          addUnique("themesUsed", cur);
          const now = Date.now();
          recentThemeTimes = recentThemeTimes.filter((x) => now - x <= 10000);
          recentThemeTimes.push(now);
          if (recentThemeTimes.length >= 5) setFlag("discoFever");
        }
      });
      obs.observe(document.body, { attributes: true, attributeFilter: ["data-theme"] });
    }

    // Watch volume slider for Volume to 11 & Whisper Mode
    document.addEventListener("input", (e) => {
      const el = e.target;
      if (el && el.type === "range" && /vol/i.test(el.id || el.className || "")) {
        const v = Number(el.value);
        const max = Number(el.max || 100);
        const pct = max > 0 ? (v / max) * 100 : v;
        if (pct >= 99) setFlag("maxVolumeHit");
        if (pct > 0 && pct <= 10) setFlag("whisperVolumeHit");
      }
    }, true);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initPassiveTrackers);
  } else {
    initPassiveTrackers();
  }

  window.FreqAchievements = {
    computeMetrics,
    renderHubHtml,
    bindHubEvents,
    openCategoryOverlay,
    openFlairPicker,
    closeOverlay,
    renderNameplateFlair,
    recordUnlockBurst,
    getCounters,
    getEquipped,
    getRevision,
    mergeRemoteCounters,
    mergeRemoteEquipped,
    bump,
    setMax,
    setFlag,
    addUnique,
    noteTrackPlayed: (isShuffle) => {
      sessionPlays += 1;
      noSkipStreak += 1;
      if (sessionPlays > (Number(counters.maxSessionPlays) || 0)) { counters.maxSessionPlays = sessionPlays; saveCounters(); }
      if (noSkipStreak > (Number(counters.bestNoSkipStreak) || 0)) { counters.bestNoSkipStreak = noSkipStreak; saveCounters(); }
      if (isShuffle) bump("shufflePlays");
    },
    noteQuickSkip: () => {
      noSkipStreak = 0;
      bump("quickSkips");
    }
  };
})();