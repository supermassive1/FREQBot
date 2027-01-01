(function () {
  const CACHE_KEY = "freq_verified_qa_v1";
  const TTL_MS = 24 * 60 * 60 * 1000;
  let memCache = {};

  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const now = Date.now();
      for (const [k, v] of Object.entries(parsed || {})) {
        if (v && (now - (v.ts || 0)) < TTL_MS) memCache[k] = v;
      }
    }
  } catch (_) {}

  function persistCache() {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(memCache)); } catch (_) {}
  }

  function injectStyles() {
    if (document.getElementById("freq-qa-styles")) return;
    const st = document.createElement("style");
    st.id = "freq-qa-styles";
    st.textContent = `
      .freq-verified-badge {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        margin-left: 6px;
        width: 15px;
        height: 15px;
        border-radius: 50%;
        background: rgba(52, 211, 153, 0.16);
        color: #34d399;
        font-size: 10px;
        font-weight: 700;
        line-height: 1;
        vertical-align: middle;
        flex-shrink: 0;
      }
    `;
    document.head.appendChild(st);
  }

  function getVerifiedVideoIdSync(artist, title) {
    const fc = window.FreqCloud;
    if (!fc?.normalizeTrackKey) return "";
    const key = fc.normalizeTrackKey(artist, title);
    const hit = memCache[key];
    if (hit && (Date.now() - hit.ts) < TTL_MS && hit.data?.videoId) {
      return hit.data.videoId;
    }
    return "";
  }

  async function getCachedVerified(artist, title) {
    const fc = window.FreqCloud;
    if (!fc?.getVerifiedTrack || !fc?.normalizeTrackKey) return null;
    const key = fc.normalizeTrackKey(artist, title);
    const hit = memCache[key];
    if (hit && (Date.now() - hit.ts) < TTL_MS) return hit.data;
    try {
      const data = await fc.getVerifiedTrack(artist, title);
      memCache[key] = { data: data || null, ts: Date.now() };
      persistCache();
      return data || null;
    } catch (_) {
      return null;
    }
  }

  function rememberVerified(artist, title, videoId) {
    const fc = window.FreqCloud;
    if (!fc?.normalizeTrackKey) return;
    const key = fc.normalizeTrackKey(artist, title);
    memCache[key] = { data: { videoId, artist, title, updated_at: Date.now() }, ts: Date.now() };
    persistCache();
    scheduleDecorate();
  }

  function attachRowBadge(titleEl) {
    if (!titleEl || titleEl.querySelector(".freq-verified-badge")) return;
    const b = document.createElement("span");
    b.className = "freq-verified-badge";
    b.title = "Community-verified studio audio";
    b.textContent = "✓";
    titleEl.appendChild(b);
  }

  async function decorateTrackLists() {
    injectStyles();
    if (!window.FreqCloud?.normalizeTrackKey) return;

    // 1. Discography track rows (also pre-warms cache for instant verified playback)
    const discoRows = document.querySelectorAll(".disco-track-row:not([data-qa-checked])");
    if (discoRows.length) {
      const headerArtist = document.querySelector(".shelf-title, .artist-hero-title, .disco-artist-name")?.textContent?.trim() || "";
      for (const row of discoRows) {
        row.setAttribute("data-qa-checked", "1");
        const titleEl = row.querySelector(".disco-track-title");
        const artistEl = row.querySelector(".disco-track-artist");
        const rawTitle = titleEl?.childNodes?.[0]?.textContent?.trim() || titleEl?.textContent?.replace(/In library/i, "").trim() || "";
        const artist = artistEl?.textContent?.trim() || headerArtist;
        if (!rawTitle) continue;
        getCachedVerified(artist, rawTitle).then((rec) => {
          if (rec && rec.videoId) attachRowBadge(titleEl);
        });
      }
    }

    // 2. Collection / Playlist track rows
    const colRows = document.querySelectorAll(".collection-track-row:not([data-qa-checked])");
    for (const row of colRows) {
      row.setAttribute("data-qa-checked", "1");
      const titleEl = row.querySelector(".track-title");
      const subEl = row.querySelector(".track-sub");
      const title = titleEl?.textContent?.trim() || "";
      const artist = (subEl?.textContent || "").split("•")[0].trim();
      if (!title) continue;
      getCachedVerified(artist, title).then((rec) => {
        if (rec && rec.videoId) attachRowBadge(titleEl);
      });
    }
  }

  let decTimer = null;
  function scheduleDecorate() {
    if (decTimer) clearTimeout(decTimer);
    decTimer = setTimeout(() => {
      document.querySelectorAll("[data-qa-checked]").forEach((el) => el.removeAttribute("data-qa-checked"));
      decorateTrackLists();
    }, 140);
  }

  let syncSeq = 0;
  async function syncNowPlaying(track, queueTracks) {
    const seq = ++syncSeq;
    const btn = document.getElementById("np-verify-track");
    if (!btn || !track) return;

    const artist = track.artist || track.channel || "";
    const title = track.title || track.name || "";
    const vid = track.video_id || track.id || "";
    const span = btn.querySelector("span");

    if (title) {
      const rec = await getCachedVerified(artist, title);
      if (seq !== syncSeq) return;
      if (rec && rec.videoId && rec.videoId === vid) {
        btn.classList.add("is-active");
        if (span) span.textContent = "Verified ✓";
        btn.title = "Community-verified studio audio";
      } else {
        btn.classList.remove("is-active");
        if (span) span.textContent = "Needs Verification";
        btn.title = "Click to verify this is a clean studio-quality version of this track";
      }
    }

    const list = Array.isArray(queueTracks) ? queueTracks.filter((t) => t && (t.title || t.name)) : [];
    const existingBadge = document.getElementById("np-album-confirmed");
    if (list.length > 1 && list.length <= 40) {
      const results = await Promise.all(
        list.map((t) => getCachedVerified(t.artist || t.channel || "", t.title || t.name || ""))
      );
      if (seq !== syncSeq) return;
      const allVerified = results.every((x) => x && x.videoId);
      if (allVerified) {
        if (!existingBadge && btn.parentElement) {
          const badge = document.createElement("span");
          badge.id = "np-album-confirmed";
          badge.className = "np-mini-btn np-chip-btn is-active";
          badge.style.pointerEvents = "none";
          badge.title = `All ${list.length} tracks in this album/queue are community-verified.`;
          badge.textContent = "Confirmed Album ✓";
          btn.insertAdjacentElement("afterend", badge);
        }
      } else if (existingBadge) {
        existingBadge.remove();
      }
    } else if (existingBadge) {
      existingBadge.remove();
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    injectStyles();
    const target = document.getElementById("main-view") || document.body;
    const obs = new MutationObserver(() => {
      if (decTimer) clearTimeout(decTimer);
      decTimer = setTimeout(decorateTrackLists, 140);
    });
    obs.observe(target, { childList: true, subtree: true });
    decorateTrackLists();
  });

  window.FreqQA = {
    syncNowPlaying,
    getCachedVerified,
    getVerifiedVideoIdSync,
    rememberVerified,
    decorateTrackLists
  };
})();