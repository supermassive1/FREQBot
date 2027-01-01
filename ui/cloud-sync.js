(() => {
  if (!window.firebase || !window.FREQ_FIREBASE_CONFIG) return;

  const app = window.firebase.apps.length
    ? window.firebase.app()
    : window.firebase.initializeApp(window.FREQ_FIREBASE_CONFIG);

  const auth = window.firebase.auth(app);
  const db = window.firebase.firestore(app);
  const rtdb = window.firebase.database(app);

  const DEVICE_ID_KEY = "freq_device_id_v1";
  let deviceId = localStorage.getItem(DEVICE_ID_KEY);
  if (!deviceId) {
    deviceId = "dev_" + Math.random().toString(36).slice(2, 10) + "_" + Date.now().toString(36);
    localStorage.setItem(DEVICE_ID_KEY, deviceId);
  }

  let currentUser = null;
  let debounceTimers = {};
  let presenceRef = null;
  let connectedRef = null;
  let connectedHandler = null;
  let initialPullDone = false;

  function userDoc(slice) {
    if (!currentUser) return null;
    return db.collection("users").doc(currentUser.uid).collection("profile").doc(slice);
  }

  function debounceWrite(key, fn, ms = 1200) {
    clearTimeout(debounceTimers[key]);
    debounceTimers[key] = setTimeout(fn, ms);
  }

  // Monotonic merge for stats & achievements so offline devices never clobber progress
  function mergeStatsAndAchievements(localData = {}, cloudData = {}) {
    const mergedAchievements = { ...(cloudData.achievements || {}) };
    for (const [id, ts] of Object.entries(localData.achievements || {})) {
      if (!mergedAchievements[id] || ts < mergedAchievements[id]) {
        mergedAchievements[id] = ts;
      }
    }
    const mergedRetro = Array.from(new Set([
      ...(cloudData.retroThemesVisited || []),
      ...(localData.retroThemesVisited || [])
    ]));
    const devices = { ...(cloudData.devices || {}), ...(localData.devices || {}) };
    const mergedCounters = { ...(cloudData.counters || {}) };
    for (const [k, v] of Object.entries(localData.counters || {})) {
      if (Array.isArray(v)) {
        mergedCounters[k] = Array.from(new Set([...(Array.isArray(mergedCounters[k]) ? mergedCounters[k] : []), ...v]));
      } else if (typeof v === "number") {
        mergedCounters[k] = Math.max(Number(mergedCounters[k]) || 0, v);
      }
    }
    const equipped = localData.equipped || cloudData.equipped || null;
    return {
      achievements: mergedAchievements,
      retroThemesVisited: mergedRetro,
      counters: mergedCounters,
      ...(equipped ? { equipped } : {}),
      devices,
      updated_at: Date.now()
    };
  }

  async function pullAllSlices() {
    if (!currentUser) return null;
    try {
      const slices = ["settings", "stats_and_achievements", "library", "playback_handoff", "history"];
      const snaps = await Promise.all(slices.map((s) => userDoc(s).get()));
      const result = {};
      slices.forEach((s, idx) => {
        result[s] = snaps[idx].exists ? snaps[idx].data() : null;
      });
      initialPullDone = true;
      window.dispatchEvent(new CustomEvent("freq:cloud-profile-loaded", { detail: { uid: currentUser.uid, deviceId, slices: result } }));
      return result;
    } catch (err) {
      initialPullDone = true;
      console.warn("[FreqCloud] pullAllSlices failed:", err);
      return null;
    }
  }

  function syncSettings(patch) {
    if (!currentUser) return;
    debounceWrite("settings", () => {
      userDoc("settings")?.set({ ...patch, updated_at: Date.now(), deviceId }, { merge: true }).catch(() => {});
    }, 1000);
  }

  async function syncStats(localStats) {
    if (!currentUser) return;
    const ref = userDoc("stats_and_achievements");
    if (!ref) return;
    try {
      const snap = await ref.get();
      const merged = mergeStatsAndAchievements(localStats, snap.exists ? snap.data() : {});
      await ref.set(merged, { merge: true });
      return merged;
    } catch {
      return localStats;
    }
  }

  function syncHistory(historyPayload) {
    if (!currentUser) return;
    debounceWrite("history", () => {
      userDoc("history")?.set({ ...historyPayload, updated_at: Date.now(), deviceId }, { merge: true }).catch(() => {});
    }, 2000);
  }

  function syncLibrary(libraryPayload) {
    if (!currentUser) return;
    debounceWrite("library", () => {
      userDoc("library")?.set({ ...libraryPayload, updated_at: Date.now(), deviceId }, { merge: true }).catch(() => {});
    }, 1500);
  }

  function syncHandoff(handoff, immediate = false) {
    if (!currentUser) return;
    const write = () => {
      userDoc("playback_handoff")?.set({
        ...handoff,
        deviceId,
        updated_at: Date.now()
      }, { merge: true }).catch(() => {});
    };
    if (immediate) write();
    else debounceWrite("handoff", write, 2000);
  }

  function stopPresence() {
    if (connectedRef && connectedHandler) {
      try { connectedRef.off("value", connectedHandler); } catch {}
    }
    connectedRef = null;
    connectedHandler = null;
    presenceRef = null;
  }

  function startPresence(profileMeta = {}) {
    if (!currentUser) return;
    stopPresence();
    presenceRef = rtdb.ref(`presence/${currentUser.uid}`);
    connectedRef = rtdb.ref(".info/connected");
    connectedHandler = (snap) => {
      if (snap.val() !== true || !presenceRef || !currentUser) return;
      presenceRef.onDisconnect().set({
        online: false,
        lastSeen: window.firebase.database.ServerValue.TIMESTAMP,
        displayName: profileMeta.displayName || currentUser.displayName || "FREQ Listener"
      });
      presenceRef.set({
        online: true,
        deviceId,
        displayName: profileMeta.displayName || currentUser.displayName || "FREQ Listener",
        nowPlaying: profileMeta.nowPlaying || null,
        updatedAt: window.firebase.database.ServerValue.TIMESTAMP
      });
    };
    connectedRef.on("value", connectedHandler);
  }

  function updateNowPlayingPresence(trackMeta) {
    if (!presenceRef) return;
    presenceRef.update({
      online: true,
      nowPlaying: trackMeta || null,
      updatedAt: window.firebase.database.ServerValue.TIMESTAMP
    }).catch(() => {});
  }

  async function signInWithGoogle() {
    const provider = new window.firebase.auth.GoogleAuthProvider();
    return auth.signInWithPopup(provider);
  }

  async function signInWithEmail(email, password) {
    return auth.signInWithEmailAndPassword(email.trim(), password);
  }

  async function signUpWithEmail(email, password) {
    return auth.createUserWithEmailAndPassword(email.trim(), password);
  }

  async function signOut() {
    if (presenceRef) {
      await presenceRef.update({ online: false, lastSeen: window.firebase.database.ServerValue.TIMESTAMP }).catch(() => {});
    }
    stopPresence();
    initialPullDone = false;
    return auth.signOut();
  }

  auth.onAuthStateChanged(async (user) => {
    currentUser = user || null;
    if (!currentUser) {
      stopPresence();
      initialPullDone = false;
    } else {
      initialPullDone = false;
    }
    window.dispatchEvent(new CustomEvent("freq:cloud-auth", { detail: { user: currentUser, deviceId } }));
    if (currentUser) {
      startPresence();
      await pullAllSlices();
    }
  });

  function normalizeTrackKey(artist, title) {
    const clean = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    const a = clean(artist) || "unknown";
    const t = clean(title) || "unknown";
    return `${a}__${t}`.slice(0, 140);
  }

  async function verifyTrack({ videoId, artist, title, album }) {
    if (!currentUser) throw new Error("Sign in to FREQ Cloud to verify tracks.");
    if (!videoId) throw new Error("No YouTube video ID available for this track.");
    const key = normalizeTrackKey(artist, title);
    const ref = db.collection("verified_tracks").doc(key);
    await ref.set({
      videoId,
      artist: String(artist || ""),
      title: String(title || ""),
      album: String(album || ""),
      verifiedBy: window.firebase.firestore.FieldValue.arrayUnion(currentUser.uid),
      updated_at: Date.now()
    }, { merge: true });
    return { key, videoId };
  }

  async function getVerifiedTrack(artist, title) {
    const key = normalizeTrackKey(artist, title);
    const snap = await db.collection("verified_tracks").doc(key).get();
    return snap.exists ? snap.data() : null;
  }

  async function checkAlbumConfirmed(tracks) {
    const list = Array.isArray(tracks) ? tracks.filter((t) => t && (t.title || t.name)) : [];
    if (!list.length) return { confirmed: false, verifiedCount: 0, totalCount: 0 };
    const snaps = await Promise.all(
      list.map((t) => db.collection("verified_tracks").doc(normalizeTrackKey(t.artist, t.title || t.name)).get().catch(() => null))
    );
    const verifiedCount = snaps.filter((s) => s && s.exists).length;
    return { confirmed: verifiedCount === list.length, verifiedCount, totalCount: list.length };
  }

  window.FreqCloud = {
    auth,
    db,
    rtdb,
    deviceId,
    getUser: () => currentUser,
    isSignedIn: () => Boolean(currentUser),
    isInitialPullDone: () => initialPullDone,
    signInWithGoogle,
    signInWithEmail,
    signUpWithEmail,
    signOut,
    pullAllSlices,
    syncSettings,
    syncStats,
    syncLibrary,
    syncHistory,
    syncHandoff,
    updateNowPlayingPresence,
    normalizeTrackKey,
    verifyTrack,
    getVerifiedTrack,
    checkAlbumConfirmed
  };
})();