## v0.5.68 (2026-12-31)
- **Low Frequency Lyrics Visualizer (ui/low-frequency-viz.js):** Added the signature launcher sine-wave + bokeh motes animation to the Lyrics Stage with smooth, randomized cross-fades across FREQ's theme palettes and a quick toggle inside Stage Options.
## v0.5.67 (2026-12-31)
- **End-to-End Community QA Playback:** Now Playing shows **Needs Verification** / **Verified ✓**, verified tracks display a **✓** badge in discography & playlist track lists, and clicking a verified track in an album's discography serves the pinned ideo_id directly without searching YouTube.
## v0.5.66 (2026-12-31)
- **Community QA Auto-Badges (ui/qa.js):** Now Playing automatically reads erified_tracks (with a 24h local cache) to display **Verified ✓**, **Swap Needed** on mismatched uploads, and **Confirmed Album ✓** when every track in the active album/queue is verified.
- **Perf & CI Speed:** Guarded redundant get_artist_info invokes when already cached and added Swatinem/rust-cache@v2 to uild-windows.yml to speed up windows-latest releases.
## v0.5.65 (2026-12-31)
- **Audio Leveling & dBFS Telemetry:** Added a gentle Web Audio DynamicsCompressorNode to smooth inconsistent YouTube track volumes and an AnalyserNode that logs per-track RMS/Peak dBFS and sample rate ([FREQ Audio]).
- **Community QA (Verify Track & Confirmed Album):** Added a **Verify Track** button in Now Playing backed by Firestore (erified_tracks) to pin verified studio YouTube video IDs and detect when an entire album/queue is confirmed.
## v0.5.63 (2026-12-31)
- Added #[serde(other)] fallback on ThemeMode so unknown/future theme variants never reset profiles.
- Added rolling freq-profile.json.bak backups on save and corrupt-file quarantine + automatic .bak recovery on load.
- Added Firestore history slice sync (recent scrobbles, artist_counts, genre_counts, taste_seeds) with monotonic merge.
- Fixed Sync Now to pull and merge cloud data before pushing local changes.

## v0.5.61 (2026-12-31)
- **Release DevTools:** Enabled Tauri devtools and bound Ctrl+Shift+I / F12.
- **Version Sync:** Updated perf trace fallbacks to v0.5.61.

## v0.5.60 (2026-12-31)
- **150-Achievement System & 7-Card Hub:** Replaced the flat achievement grid with 7 compact category cards (A–G) and an on-demand overlay modal with live progress tracking.
- **Spoiler-Proof Secrets:** Locked Rare Easter Eggs now mask titles, descriptions, hints, and progress behind ? placeholders until unlocked.
- **Nameplate Perks & Flair Picker:** Added a passive-friendly perk ladder (3–55 achievements) unlocking nameplate badges, auto Favorite Genre flair, theme-adaptive profile rings, titles, and a live mini-equalizer.
- **Cloud Sync Upgrade:** Monotonically syncs achievement counters and equipped flair inside stats_and_achievements.
# FREQ Release Notes

All notable feature updates, visual improvements, and bug fixes for **FREQ**.

---

## [v0.5.55] - 2026-12-31

### FREQ CLOUD PROFILE SYNC, SAKURA CONTRAST POLISH & SPECTRUM LAUNCHER SWATCHES

- **FREQ Cloud Profile Sync (Firebase):** Added inline Email/Password authentication in **Settings -> Accounts & Imports** with 4-slice Firestore syncing (theme/settings, monotonic achievements & stats merge, library counts, and cross-device playback handoff) plus Realtime Database presence.
- **Launcher Theme Swatches:** Updated the launcher theme picker to crisp 16px solid spectrum-ordered circles.
- **Sakura Theme Polish:** Mirrored light-mode contrast rules across Sakura to fix readability in the File menu dropdown, Home genre pills, "Listen again" heading, Library artist names, and Transport bar.
- **Security / CSP:** Updated Tauri CSP to allow Firebase Auth, Firestore, and Realtime Database endpoints.

---

## [v0.5.40] - 2026-12-31

### 10-BAND WEB AUDIO EQ, LOCAL FILES LIBRARY & DISCOVERY SINGLEFLIGHT

- **10-Band Web Audio Equalizer:** Added BiquadFilter EQ chain with preamp and persistent presets.
- **Local Files Library:** Nested Local Files under Library with MP3/FLAC/WAV/M4A/OGG scanning, Range-seeking streamer, ID3v2/FLAC tag parsing, live EQ sync, and unified bottom transport bar display.
- **Discovery Singleflight & CI:** Added `singleflight.rs` 2-worker discovery gate and deduplication for Artist Orbit / Genre Iceberg, plus multi-OS cargo check and daily API canary workflows.

---
## [v0.5.39] - 2026-12-30

### ARTIST ORBIT NAVIGATION & MATCH RADIAL SPREAD, TOP-LEFT NAV & PAGE REFRESH, EXPLORE DROPDOWN & ICEBERG CLEANUP

- **Fixed Artist Orbit Selection, Colored Links & Multi-Hop Navigation:** Deferred SVG drag pointer-capture until dragging exceeds 5px and added delegated click/double-click hit handling so clicking any orbiting artist highlights them, draws the colored gradient link from the center, updates the Selected Satellite inspector, and supports double-clicking or clicking Re-center to hop further out.
- **Restored Corner Genre Compass Clicking & Live Match Percentages:** Clicking any of the four corner `"HEADING TOWARD [Genre]"` circles now highlights and jumps cleanly into artists heading toward that genre; the inspector now displays live **Match %** to the centered artist (plus match % back to your origin artist during multi-hop journeys).
- **Dynamic Match-Distance Positioning & Dashed Concentric Rings:** Restored the three subtle dashed concentric reference rings (**Inner Orbit**, **Scene Peers**, **Outer Bridges**) while letting artist bubbles float dynamically by match percentage—stronger matches sit closer to center and lower matches drift outward toward Outer Bridges.
- **Top-Left Navigation Bar & True Page-Specific Refresh:** Moved the **Back (`<`)**, **Forward (`>`)**, and **Refresh (`↻`)** controls to the left side of the top bar beside the FREQ logo, and rewired Refresh to reload only the currently open page (including cache-busted refreshes for Artist Orbit and Genre Iceberg) without reloading the entire application.
- **Explore Sidebar Dropdown Menu:** Turned the left-hand **Explore** sidebar button into an expandable dropdown—clicking **Explore** opens the Explore Feed while expanding the menu gives instant one-click access to **Artist Orbit** and **Genre Iceberg**.
- **Genre Iceberg Visual Polish & Synced App Updates:** Removed the ambient light/glow halos around the sea monster and sunken skeleton in the Genre Iceberg ocean scene, and integrated the latest v0.5.38 app icon and live update card improvements.

## [v0.5.35] - 2026-12-30

### SEARCH & PLAYBACK FIXES, INTERACTIVE ARTIST ORBIT ZOOM/PAN & 60 FPS GENRE ICEBERG OCEAN LIFE

- **Fixed Track Search & Play Top Tracks:** Resolved `"No genre-matched tracks returned."` errors when playing Artist Info top tracks, clicking artists from the top search bar, or launching artist mixes from Artist Orbit and Genre Iceberg by lifting the 2-track artist cap on direct artist/track queries, raising zero-quota search depth, and hardening balanced-JSON YouTube parsing.
- **Artist Discography Portraits & Empty State Fix:** Artist Discography pages for artists outside your saved playlists now populate artist portraits from cached Artist Info and verified discography covers, keep **Play Top Tracks** / **Shuffle** active, and hide the misleading `"No tracks found in this collection yet."` box.
- **Interactive Artist Orbit (Zoom, Pan & Outer Scene Clusters):** Added smooth scroll-wheel zoom, click-and-drag panning, a floating zoom HUD (`−`, `%`, `+`, `Reset`), and soft unlabeled ambient scene-peer cluster bubbles fanning out toward the four corner genres as you zoom out.
- **60 FPS Sea Monster & Living Genre Iceberg Ocean:** Rebuilt the Genre Iceberg renderer with offscreen static backdrop caching so the sea monster glides smoothly at 60 FPS and periodically hunts smaller deep-water fish; added counter-swimming reef fish, a gliding manta ray, extra jellyfish, and a bobbing surface boat with a fisherman (who periodically hooks deep iceberg artist names) and a music-playing boombox.
- **Abyssal Treasure Chest & Secret Achievement:** Added an interactive sunken treasure chest on the abyssal ocean floor that opens with golden light rays and floating golden music notes (`♫`), unlocking the hidden **Sunken Hoard** achievement.

## [v0.5.30] - 2026-12-30

### ILLUSTRATED 6-TIER GENRE ICEBERG, ARTIST ORBIT COMPASS, ALBUM ARTWORK & FULLSCREEN MODE

- **Illustrated 6-Tier Genre Iceberg (Discover Lab):** Seamless animated ocean illustration (sky, shimmering waterline, submerged glacier, pelagic marine life, abyssal anglerfish, periodic slithering sea monster, and seabed skeleton) spanning **Peak**, **Waterline**, **Below Surface**, **Deep Waters**, **Abyssal Depths**, and the new **Ocean Floor** tier for ultra-obscure purist-lore bands.
- **Bulletproof Ocean Floor Obscurity Filtering & Arbitrary Genre Search:** Strict global Last.fm listener ceilings, playcount minimums, genre-tag alignment checks, and adaptive deeper-page probing ensure popular bands never slip onto the Ocean Floor while filtering out dead one-play spam; supports searching any genre plus library-aware preset chips.
- **Artist Orbit Refinements:** Centered no-scroll layout, vertical clickable tier legend with smooth gradient path coloring (green → blue / purple / rose), live distance-from-origin tracking across multi-hop journeys, flat consistent origin node, directional corner genre compasses, and theme-wide contrast clarity.
- **Verified Artist Profile & Track Album Artwork:** Clicking any artist from the Genre Iceberg or Artist Orbit now populates hero artwork and individual top-track album covers using Apple Music, Deezer, and Cover Art Archive fallbacks whenever Wikipedia has no image.
- **App-Wide Fullscreen Mode & Brand Refresh:** Added a persistent **Fullscreen Application** toggle in Settings → Appearance (also via `File → Toggle Fullscreen` and `F11`), updated the FREQ application icon & in-app logo branding, and restored 30-minute GitHub update polling with a subtle clickable `(update available)` indicator beside the top-left logo.

## [v0.5.25] - 2026-12-30

### ARTIST ORBIT, GENRE ICEBERG, PLAYLIST CONTROLS & WINDOW VERSION SYNC

- **Artist Orbit (Discover Lab):** Interactive radial similarity map in Explore and Artist Info that plots Inner Orbit, Scene Peers, and Outer Bridges with one-click re-centering to explore adjacent scenes.
- **Genre Iceberg (Discover Lab):** Five-tier depth explorer (Surface to Abyssal) that samples Last.fm tag strata to surface cult staples and underground picks, with direct links into Artist Info and Artist Orbit.
- **Playlist-Only Add & Live Sync:** Adding a song to a playlist no longer forces it into Liked Music, and playlist track counts and open views refresh immediately on add.
- **Unlike Toggle & Right-Click Remove:** Clicking the thumbs-up button on a liked track now unlikes it on YouTube Music, and right-clicking a track in Now Playing or Discovery lets you remove it directly from any playlist it belongs to.
- **Window Title Version Sync:** Synced the application window title bar to match the active FREQ version.
## [v0.5.1] - 2026-12-29
### Last.fm Scrobbling, Lyrics Waterfall, Verified Track Scoring & Custom Scrub Bar Colors
- **Last.fm Scrobbling Integration:** Native desktop Last.fm authentication, live Now Playing updates, automatic 30-second scrobble submission, offline retry queue, and similar-artist graph integration.
- **Lyrics Fix & Lazy Multi-Provider Waterfall:** Fixed LRCLIB lookups with structured track/artist queries and proper error reporting, plus a zero-overhead on-demand fallback chain (LRCLIB -> Lastwave -> LyricsPlus).
- **Verified Track Scoring & Swap with Official Audio:** Blocked karaoke/cover/instrumental clones, prioritized `- Topic` and official artist channels weighted by YouTube play counts, and added one-click **Swap with Official Audio** to clean up saved playlists.
- **Custom Scrub Bar Colors & Listen Again Sync:** Added theme-matched default scrub bar colors with a live custom color picker and reset option in Settings -> Themes, plus instant in-place Listen Again active card sync with hover-only play buttons.
- **Smarter Suggested Mixes, No-Repeat Radio & Import Unmatched Summary:** Expanded Suggested Mixes to 10-15 tracks with a strict 2-version cap per base song, prevented duplicate track playback unless Repeat or a playlist is active, added an unmatched-tracks modal with verified artist profile links after imports, and added release notes with a direct **Update now?** prompt in Settings.

## [v0.5.0] - 2026-12-29
### Steady Home Timer, Strict Artist Top Tracks & Mouse 4/5 Navigation
- **Steady Home Rotation & Auto Now Playing:** Stabilized Home carousel timers without layout jumps and automatically opened Now Playing when launching strict verified Artist Top Tracks.
- **Back / Forward & Mouse 4/5 Navigation:** Added full browser-style Back/Forward view history wired to top-bar navigation buttons and hardware Mouse 4 / Mouse 5 thumb buttons.

## [v0.4.99] - 2026-12-29
### Lyrics Resync Loop Fix, Memory Stability & Smooth Home Carousels
- **Fixed Infinite Lyrics Duration Resync Loop:** Prevented repeated background lyrics re-fetches when stream durations differed slightly from catalog metadata.
- **Heap Stability & Carousel Polish:** Eliminated memory churn and flicker across Home recommendation carousels.

## [v0.4.98] - 2026-12-29
### OAuth Build Verification & Updater Hardening
- **Verified Embedded Google OAuth Sign-In:** Hardened CI secret validation and clean release compilation for seamless out-of-the-box Google account sign-in.

## [v0.4.95] - 2026-12-29
### Out-of-the-Box Google Sign-In
- **Embedded Release OAuth Credentials:** Baked Google OAuth desktop client credentials into official Windows release builds for immediate one-click YouTube Music sign-in.
## [v0.4.94] - 2026-12-28
### Offloaded Blocking Tauri Commands & Background Saves
- Moved search_dropdown, get_local_weather, and get_track_comments to async fn.
- Offloaded dismiss_release_notes disk save off SharedState lock.

## [v0.4.93] — 2026-12-28
### Removed Video Tab & Added Built-In Performance Trace
- **Removed Now Playing Video Tab:** FREQ is now strictly audio-first (Album Art + Lyrics), eliminating dual-audio layer sync and embedded video overhead.
- **Built-In Startup & Click Perf Trace:** Added an always-on cold-boot ring buffer (`Ctrl+Shift+D` or **Copy Perf Trace** in Settings/Help) capturing `longtask` stalls, `invoke()` round-trips, snapshot render costs, and click-to-paint latency.

## [v0.4.92] — 2026-12-28
### Instant UI Response for Track Switching
- **In-Place Now Playing & Discography DOM Updates:** Eliminated full-page `#main-view` tear-downs when clicking between album or queue tracks, preserving mounted album artwork and updating active row markers, action handlers, and metadata in-place.
- **Zero-Churn Discography Drawer Switching:** Reused active Discography album queues via `select_track` instead of re-uploading full track arrays or clearing cached video IDs.
- **Memoized Sidebar & Steady Transport Feedback:** Cached `#sidebar-playlists` DOM and achievement checks across playback snapshots, paused outgoing audio immediately on track click, and prevented Play/Pause icon snap-back during ID resolution.

## [v0.4.91] — 2026-12-28
### Deep Performance & Stability Audit, Prefetch Taming, Playback Race Fixes & SHA-256 Release Fix
* **Eliminated Background Prefetch Lag & Thread Storms (`api.rs`, `main.rs`, `app.js`):**
  * Replaced 8 concurrent background prefetch threads (which scraped up to 36 tracks at once with 12-second timeouts and flooded CPU/network/YouTube rate limits) with a single gentle worker capped to the 4 nearest tracks, a fast 5.2-second resolver timeout, in-flight deduplication, and a 5-minute negative cache so active playback always gets priority.
* **Fixed Transport Bar Link Clicks & Continuous DOM Thrashing (`app.js`):**
  * Stopped `renderTransport()` from rewriting `mini-art`, `mini-sub`, and `play-icon` HTML on every 250ms playback tick—preventing broken clicks on artist/album links and eliminating constant thumbnail re-layout while playing.
* **Fixed Broken Now Playing Track Switching & Stale Resolver Hijacks (`main.rs`, `app.js`):**
  * Fixed `renderNowPlaying()`'s in-place patch check (`"" === ""`) that left the old song stuck when clicking between unresolved discography album tracks.
  * Added a `SELECT_TRACK_GEN` generation guard in `select_track_internal` so slow background track resolves can never hijack playback after you've clicked another song.
* **Eliminated Full-Page DOM Rebuilds & Scroll Resets (`app.js`):**
  * Prevented playback/status/lyrics `state-updated` events from tearing down and rebuilding Library (50+ artist cards), Artist Discography, Settings, or Help pages, debounced Library playlist prefetch redraws, and coalesced live-theme canvas rescans via `requestAnimationFrame`.
* **Fixed Discography Playback, Artist Links & International Matching (`api.rs`, `app.js`):**
  * Fixed MusicBrainz tracklist lookups (`rel.mbid`), removed accidental `radio_mode` pollution when playing full albums, wired album-card hover Play buttons to full album queueing, fixed artist-link local playlist matching on YouTube Music and Spotify, enabled Unicode-safe matching for accented/international artists, and protected catalog-locked track durations on playback ticks.
* **Fixed Windows Release `SHA-256 mismatch for freq.exe` & Installer Version Sync (`build-windows.yml`, `installer/Cargo.toml`):**
  * Switched `SHA256SUMS.txt` generation in GitHub Actions to BOM-free UTF-8 so `freq.exe` checksum verification succeeds cleanly, and synchronized the Windows installer version to `v0.4.91`.

## [v0.4.90] — 2026-12-28
### Instant Track Switching, Prefetch Engine & Security Hardening
- **Instant Discography & Now Playing Track Swaps:** Added 4-worker parallel background pre-resolution when opening Discography album drawers and queues, paired with optimistic single-frame UI transitions and scroll-position preservation for near-instant random track jumping.
- **In-Memory Resolution Cache & Parallel Catalog Verification:** Added a 1,024-entry session cache for verified track video IDs and parallelized Apple Music + Deezer duration checks with fast 4.2s resolver timeouts.
- **Playlist Import Upgrade, Slimmer IPC & Hardening:** Migrated playlist imports to the Topic- and duration-verified resolver (removing ~95 lines of legacy unfiltered code), trimmed per-track lyric buffers from IPC state snapshots, debounced font-grid hover stylesheet loads, and hardened `.gitignore` secret exclusions.

## [v0.4.89] — 2026-12-28
### Startup Hotfix & Launcher Version Sync
- **Startup & Launcher Fix:** Resolved a JavaScript template syntax error in ui/app.js that prevented the Launcher Hub and UI controls from initializing in v0.4.88.
- **Unified Launcher & App Version Badges:** Synchronized the Platform Launcher Hub (#launcher-version), top-left app logo bar (#app-version), window title bar, and runtime version sync to v0.4.89.

## [v0.4.76] — 2026-12-28
### Artist Page Discography with Verified Artwork & Cleaner Artist Header
* **On-Demand Artist Discography (`api.rs`, `main.rs`, `app.js`, `styles.css`):**
  * Added an ephemeral **Discography** section directly beneath your saved playlist tracks on every artist page, aggregated from **MusicBrainz**, **Deezer**, **Apple Music**, and **Wikipedia** (fallback) and organized into **Albums**, **Singles & EPs**, and **Collaborations** with filter tabs.
  * Discography data loads only when an artist page is opened and is released from memory immediately when you navigate away—zero persistent disk or local storage bloat.
  * Clicking any release opens an inline tracklist drawer highlighting songs already in your library, with one-click track playback or **Play Release** without disrupting your current playback until you press Play.
* **Verified Release-Matched Album Artwork (`api.rs`, `app.js`, `styles.css`):**
  * Strict artist and normalized title matching across sources, allowlisted HTTPS artwork hosts, live image verification for Cover Art Archive lookups, blank-placeholder rejection, and a clean vinyl monogram fallback whenever verified artwork is unavailable.
* **Cleaner Artist Page Header (`app.js`):**
  * Removed redundant **"PLAYLIST ARTIST"** labels on artist pages so opening an artist from Library highlights their name cleanly.

## [v0.4.75] — 2026-12-28
### Single-Layer Audio Lock, Full-Frame Album Art, Tabbed Settings, Island Life Upgrades & Guide Contrast Overhaul
* **Strict Single-Layer Audio Routing & Default Official Track Playback (`app.js`, `styles.css`):**
  * Eliminated audio duplication between the background player and the YouTube video iframe—only one audio layer can ever play at a time, and pausing either layer keeps playback cleanly in sync.
  * Listening in Album Art or Lyrics mode always defaults to the official studio track stream; switching to Video defaults to Video Audio so audio stays matched to what you are watching.
* **Uncropped Full-Frame Now Playing Album Art (`app.js`, `styles.css`):**
  * Upgraded the Now Playing artwork frame to cleanly scale up or down any square or widescreen cover image (`object-fit: contain`) over a soft blurred ambient backdrop so album titles and artwork are never cropped off.
* **Tabbed & Searchable Settings + Experience Tip Controls (`app.js`, `styles.css`):**
  * Organized Settings into 5 clean top tabs (**Appearance**, **Playback & Audio**, **Accounts & Integrations**, **Discovery & Experience**, **System & Diagnostics**) with an instant live search bar across all settings.
  * Dialed back contextual tips into a sleek single-row bar and added a global **Show contextual tips** switch (plus a one-click **Turn off tips** button right on any tip) for both Beginner and Advanced Power User modes.
* **High-Contrast Guide & Tips Across All 12 Themes (`styles.css`):**
  * Audited and upgraded the contextual tip bar, Guide & Index of Terms checklist, walkthrough popups, spotlight bar, and experience cards across all 12 themes—especially adding deep frosted high-contrast surfaces on **Island Life** and **Winter Snow** and crisp theme-native surfaces on **Light**, **Apple Music**, **OLED**, **Studio Dark**, and all dark skins.
* **Launcher Roll-Up Reveal & Island Life Beachfront Details (`app.js`, `styles.css`, `island-life.js`):**
  * Added a 3-second scenic launcher reveal where the live background plays first before the Launcher Hub smoothly rolls up from the foreground (skippable anytime with Enter/Space).
  * Added a distant coastal Cessna 172 towing a **"FREQ IS #1"** banner across the Island Life sky, plus a beachfront monkey that picks up a driftwood stick, slowly scratches a quirky hand-drawn **"I ♥ FREQ"** into the sand, winds up, and hurls the stick off to the left into the ocean with a splash and drifting ripples.

## [v0.4.71] — 2026-12-27
### Stream to Discord Live Sync, Silent Local Bot Launcher & Rust Build Fixes
* **Stream to Discord in Socials & Now Playing (`app.js`, `styles.css`):**
  * Added a dedicated **Live Stream to Discord** control card at the top of the **Socials** Discord section, plus a compact quick-toggle beside Instagram in the **Now Playing** window (keeping the bottom player bar uncluttered).
  * Connects directly over `ws://127.0.0.1:47291` to your local `FREQ Bot` (`bot.py`), syncing play/track changes (`video_id`, `url`, `query`, `stream_url`), pause, resume, stop, and volume/mute adjustments in real time.
  * Automatically mutes local WebView audio while streaming to Discord to prevent double-audio echo and restores your previous local volume cleanly when toggled off.
* **Silent Windows Background Bot Launcher (`src-tauri/src/main.rs`):**
  * Automatically checks `127.0.0.1:47291` when streaming is enabled and, if `FREQ Bot` isn't already running, launches `C:\Users\IanPe\Desktop\FREQBot\bot.py` silently in the background (`CREATE_NO_WINDOW`) using Python 3.12 with the bot's working directory so `bot.env` loads cleanly.
  * Terminates any FREQ-spawned bot process cleanly on application exit (`RunEvent::Exit`).
* **Library Layout, Multi-Artist Playlist Collages & Playlist Editing (`api.rs`, `main.rs`, `app.js`, `styles.css`):**
  * Moved **Your Artists** above **Your Playlists** in both YouTube Music and Spotify Libraries so artists take top billing.
  * Replaced single-track inherited playlist artwork with balanced 2×2 (or 2-tile) multi-artist collage covers sampled across the playlist.
  * Added full playlist management: **Edit Playlist** mode inside any playlist to remove individual songs, rename, or delete the playlist entirely (with confirmation), plus quick delete buttons on Library playlist cards and the sidebar right-click menu.
* **Rust `E0502` Borrow Fixes (`src-tauri/src/main.rs`):**
  * Resolved three mutable/immutable borrow conflicts in `discord_bot_summon`, `discord_bot_play_selection`, and `discord_bot_control` so Windows release builds compile cleanly.

## [v0.4.70] — 2026-12-27
### Socials Hub, Guided Experience Levels, Beginner Walkthroughs & Deep Reliability Audit
* **Three-Tier Experience Preference (`installer/src/main.rs`, `storage.rs`, `main.rs`, `app.js`, `styles.css`):**
  * Choose between **Beginner** (light & guided), **Average User** (clean, tip-free default), and **Advanced Power User** (capability reminders) directly in the Windows Installer, Launcher Hub, or Settings—without ever risking system stability.
  * **Beginner Interactive Guide & Index of Terms:** Clickable glowing **Guide** banner with a searchable checklist of FREQ concepts. Clicking any action (`Open Launcher`, `Open Lyrics`, `View Stats`, `Tune Buffet`, `Open Library`, etc.) opens a frosted walkthrough explaining what's behind that screen, then navigates there and highlights key areas of interest with a pulsing soft glow. Once every term is learned, the checklist hides automatically and can be revisited anytime in Settings. Average and Power modes stay completely free of Beginner guide artifacts.
* **Socials Hub — Instagram Story Studio & FREQ Discord Bot (`main.rs`, `storage.rs`, `app.js`, `styles.css`):**
  * Added a dedicated **Socials** page under **Stats**, a one-click **Instagram** button on **Now Playing** with a frosted 9:16 Story preview modal, an Instagram-gradient connection indicator with nested in-app sign-in, and **FREQ Discord Bot** channel management.
* **Header Polish, Dead-Code Pruning & Memory/CPU Hardening (`app.js`, `styles.css`, `main.rs`, `api.rs`, `lyrics.rs`, `platform.rs`, `provider.rs`):**
  * Tucked the persistent version badge (`v0.4.70`) snugly beside the top-left **FREQ** logo across all app pages (leaving the Launcher Hub unchanged).
  * Audited and pruned dead legacy CSS selectors, unused Rust commands/helpers, and orphan listeners while preserving every curated Music Buffet discovery, genre-coherence, and `artists.txt` fallback path intact.
  * Verified 1-to-1 cleanup on all global keyboard listeners, minimized-window timer gating, lazy canvas/audio loading, and reduced-motion support for spotlight highlights.

## [v0.4.63] — 2026-12-27
### Launcher Hub Theme Sync & Island Life Visual Overhaul
* **Apply Active Theme to Launcher Hub (`storage.rs`, `main.rs`, `app.js`, `styles.css`):**
  * Selecting any theme in **Settings → Themes** (including **Island Life**, **Winter Snow**, and all standard themes) now styles both the **Platform Launcher Hub** and the main player UI.
  * Added a persistent **Apply active theme to Launcher Hub** toggle (enabled by default) with a one-click **Preview Launcher** button so you can switch back to the classic dark launcher anytime.
* **Island Life Graphical Upgrades (`island-life.js`):**
  * **Fuller Tropical Palm Trees:** Upgraded palm canopies with multi-layered front and back fronds, denser curved spear-shaped leaflets, glossy tapering ribs, ringed bark texture, and dappled sand shadows.
  * **Beach-Roaming Monkeys:** Monkeys no longer disappear at the base of the trunk — after climbing down, they stroll across the beach sand, discover and pick up **sand dollars** or corked **messages in a bottle**, hold them up proudly, carry them along the shore, and exit naturally behind coastal foliage.
  * **Richer Beachfront Foreground:** Added pearlescent sand dollars, translucent sea-green glass messages in a bottle with rolled parchment notes and sun glints, shaded starfish/scallops/conchs, smooth coastal pebbles, and swaying sea-oats dune grass tufts.
  * **Persistent Horizon Steamship:** Added a distant steamship cruising smoothly east and west along the ocean horizon with a crimson-banded smokestack, curling smoke/steam puffs, soft water wake shimmer, and glowing cabin portholes at golden hour and night.

## [v0.4.62] — 2026-12-27
### Self-Healing Google OAuth 401 Fix, Sleek Frosted Shelf Headers & Redesigned Connect Modal
* **Self-Healing Google OAuth `401 invalid_client` Fix (`storage.rs`, `api.rs`, `main.rs`):**
  * Automatically strips accidental quotes/whitespace from OAuth credentials, self-heals dead or revoked `401 invalid_client` / `invalid_grant` sessions by resetting stale tokens on disk (stopping repeated startup error toasts), and adds an optional local **Custom Google Desktop OAuth Client** section in Connect Music Platforms.
  * Updated `build-windows.yml` to use `defaults: run: shell: powershell` for Windows PowerShell compatibility on self-hosted runners.
* **Cleaner Home Shelf Titles & Consistent Frosted Glass (`app.js`, `styles.css`):**
  * Removed the chunky square avatar card around **Listen again** on Home for a sleek, compact horizontal title bar.
  * Applied matching frosted-glass backdrops across **Quick picks**, **Listen again**, **Explore Your Genres**, and shelf action buttons on Island Life so every title remains crisp over the living beach scene.
* **Redesigned Connect Music Platforms Modal (`app.js`, `styles.css`):**
  * Expanded the Connect dialog into a wider, balanced layout with concise scannable copy, a scrollable body, side-by-side **Ad-Free Audio Session** and **Spotify** cards (fixing the clipped Spotify section), and a pinned **OK** button that returns directly to Home.

## [v0.4.61] — 2026-12-27
### Island Life Lyrics Stage Fix & 5 Lightweight Performance Optimizations
* **Fixed Island Life Theme Lyrics Stage Overlap (`island-life.js`, `styles.css`, `app.js`):**
  * Fixed a stale weather helper reference in `island-life.js` that threw 1 second after startup and stopped the beach canvas loop, causing the canvas to clear transparent and the underlying UI to bleed through when clicking **Lyrics**.
  * Added an explicit `stage-open` guard and post-open canvas rescan so the Island Life beach scene renders cleanly behind Lyrics Stage with zero UI overlap.
* **5 Lightweight Memory & CPU Optimizations (`island-life.js`, `main.rs`, `player.rs`, `storage.rs`, `app.js`):**
  * **Background Visibility Pause:** `Island Life` now pauses its canvas animation loop while the window is minimized or occluded (`document.hidden`), matching `Winter Snow` for ~0% idle GPU/CPU usage.
  * **Slim WebView2 Process Flags:** Configured lightweight Chromium flags on both the main UI WebView2 window (`--renderer-process-limit=2`, extensions/sync/background networking disabled) and the dedicated audio engine (`--renderer-process-limit=1` with autoplay preserved).
  * **Lazy Audio Engine Spawn:** Deferred spawning the secondary `--engine` WebView2 process until first track playback or session login, slashing Launcher Hub & idle startup RAM by ~80–120 MB.
  * **Bounded History & Caches:** Added rolling caps to stored scrobbles (2,500 on disk, 600 recent over IPC alongside an accurate `total_scrobbles_count` for Achievements), LRU eviction for cached artist graphs (120 max), and an in-memory lyrics cache cap (60 tracks).
  * **Carousel Observer Cleanup:** Disconnected carousel `ResizeObserver` instances on every main-view re-render to prevent listener accumulation during long listening sessions.

## [v0.4.60] — 2026-12-27
### Genre-Verified Buffet Engine, Resilient YouTube OAuth & Living Launcher Hub
* **Resilient YouTube Sign-In & OAuth `401 invalid_client` Fix (`storage.rs`, `api.rs`, `main.rs`, `build.rs`):**
  * Added compile-time `option_env!` resolution for `FREQ_YT_CLIENT_ID` and `FREQ_YT_CLIENT_SECRET` (with `cargo:rerun-if-env-changed` triggers in `build.rs`) so official CI builds inject rotated OAuth credentials from GitHub Actions Secrets with zero secrets in source control.
  * Automatically adopts rotated OAuth `client_secret` values on startup and token refresh, persists refreshed tokens across library, playlist, and channel browsing, and falls back smoothly to the YouTube Music browser session window if OAuth is unavailable.
  * Updated the Connect dialog with clear, plain-English privacy & permission confirmation before Google's consent screen.
* **Recursive Genre-Verified Buffet & Explore Polish (`main.rs`, `app.js`, `styles.css`):**
  * Enforced strict recursive genre verification and cross-family conflict blocking across **Mixed for You**, **Fresh Releases**, and **Discovered for You**—stopping unrelated artists or artwork from bleeding into genre mixes or carrying mismatched genre tags.
  * Ranked **Mixed for You** strictly by your top played genres and taste seeds (instead of random hash order), and clicking any genre mix now opens a non-disruptive browsable tracklist with genre-locked sequential radio.
  * Reordered **Explore** so genuine discovery shelves lead at the top, removed `"Seeded by"` clutter under Community Playlists, and moved **Your YouTube Artists** further down—clicking a subscribed artist now opens an in-app **Channel** view with uploads, Artist Info, and an **Open on YouTube** button instead of interrupting playback.
* **Refined Launcher Hub & Living Winter Snow Finale (`index.html`, `styles.css`, `winter-snow.js`, `app.js`):**
  * Cleaned up the Launcher Hub header typography, centered the update bar (checking on initial load and manual click only), and tightened the four platform cards with natural, undulating snowdrifts.
  * Added a playful Launcher-only scene where the Snowman and Bunny team up to roll snowballs and sculpt **F R E Q** in snow, pause to groove to a boombox intermission, and blast the letters into swirling snow dust when the Snowman cranks the volume up.

## [v0.4.59] — 2026-12-27
### Security Hardening: Removed Plaintext OAuth Credentials from Source
* **OAuth Key Rotation & Environment-Variable Loading (`storage.rs`):**
  * Removed hardcoded plaintext YouTube OAuth `client_id` and `client_secret` defaults from `src-tauri/src/storage.rs`.
  * Credentials now fall back strictly to environment variables (`FREQ_YT_CLIENT_ID` / `FREQ_YT_CLIENT_SECRET`) or user-provided values stored locally on disk, ensuring zero secrets appear in source code or release archives.

## [v0.4.58] — 2026-12-27
### SHA-256 Release Verification, SECURITY.md & SignPath Foundation Readiness
* **Automatic SHA-256 Verification in the Desktop Updater:**
  * Added a streaming, zero-dependency FIPS 180-4 SHA-256 verifier directly into the FREQ updater (`updater.rs`).
  * Whenever a GitHub Release includes `SHA256SUMS.txt`, FREQ computes the SHA-256 hash of the downloaded binary on the fly, verifies it against the release's `SHA256SUMS.txt` manifest, and aborts/deletes the file if there is any mismatch.
  * Updated the Launcher Hub and Settings update status indicators to confirm SHA-256 verification when available.
* **Security Policy & Release Integrity (`SECURITY.md`):**
  * Added `SECURITY.md` with GitHub Private Vulnerability Reporting, PowerShell & `certutil` manual `SHA256SUMS.txt` verification instructions, automated CI build provenance, a SignPath-ready Code Signing Policy, and FREQ's privacy/local-first commitments.
* **Protected Repo Docs & Workflow in `sync-freq.ps1`:**
  * Updated `sync-freq.ps1` to pull `origin/main` first and preserve repository-maintained `README.md`, `LICENSE*`, `SECURITY.md`, `src-tauri/Cargo.lock`, and `.github/workflows/build-windows.yml` across future cloud syncs.

## [v0.4.57] — 2026-12-27
### Reliable Auto-Updater, Separated Installer vs. Launcher Hub & Single-Instance Guard
* **Fixed Self-Updater Overwriting `freq.exe` with `Setup.exe`:**
  * Updated the release updater to strictly target the standalone `freq.exe` app binary (never accidentally downloading `FREQ-Setup.exe` over `freq.exe`).
  * Added redirect-safe GitHub asset downloads (stripping auth headers on pre-signed CDN redirects), PE executable integrity validation (`MZ` header + size check), live streaming download progress, and a retry-hardened Windows swap helper with automatic `.bak` recovery if a file lock occurs.
* **Strict Separation Between Installer & Launcher Hub + Single-Instance Focus:**
  * Hardened `FREQ Setup` so it never terminates its own PID and strictly installs the separate `FREQ` Launcher & Desktop Music Player (`freq.exe`).
  * Added a Windows single-instance guard so clicking or double-clicking the desktop icon while FREQ is already open cleanly brings the existing FREQ window to the front instead of spawning duplicate instances.
* **Upgraded Launcher Hub Update Bar:**
  * Added a dedicated inline Update Bar right on the FREQ Launcher Hub with a **Check for Updates** button, version status, one-click **Update to vX.Y.Z** action, live download progress rail, and clear inline error recovery—plus **File → Open Launcher Hub** to return anytime.

## [v0.4.56] — 2026-12-27
### Unified Themes Settings Panel
* Renamed the primary Appearance panel in Settings to **Themes** and placed **Live Themes** (and opt-in **Regional Weather**) as its own clean subsection right underneath **Standard Themes** inside that single panel.

## [v0.4.55] — 2026-12-27
### On-Demand Live Themes Section, Resource Usage Notice & Lightweight Default
* **Lightweight Standard Theme by Default:**
  * Changed the default startup theme to **FREQ Dark** (`Ambient`) so live themes are never active on a fresh launch.
  * Live theme scripts (`winter-snow.js` and `island-life.js`) and their background canvases are now lazy-loaded on demand—consuming zero startup memory or CPU unless you explicitly activate a live theme.
* **Dedicated Live Themes Section & Resource Notice in Settings:**
  * Separated **Standard Themes** from a dedicated **Live Themes** section inside Settings (with **Island Life**, **Winter Snow**, and the opt-in **Regional Weather** selector grouped cleanly together).
  * Selecting a Live Theme now displays a quick confirmation notice explaining that continuous animated scenery may use slightly more CPU and graphics resources before enabling it.

## [v0.4.54] — 2026-12-27
### Decluttered Home Header: Sleek Now Playing Ticker & Rotating Mood Prompts
* **Clean Home Greeting Slot:**
  * Removed extra kicker text and verbose subheadings under the Home screen greeting (and cleaned up the trailing status footer on Home).
  * When music is playing, displays a sleek, minimal Now Playing line showing the artist and track title with a live hairline progress bar and smoothly rolling song timestamp underneath (clicking jumps straight to Lyrics).
  * When nothing is playing, gently rotates one conversational prompt at a time (*"What do we feel like today?"*, *"What kind of mood are we in?"*, *"Any particular artist you're looking for?"*, and more) that focuses the search bar when clicked.

## [v0.4.53] — 2026-12-27
### Genre-Coherent Discover Engine & Parsed Explore Buffet
* **Strict Genre-Coherent Sequential Playback:**
  * Added a canonical genre-family coherence engine across discovery, similar-artist graphs, and Vibe Radio auto-fill so picking a genre (like Hip-Hop / Rap) plays related artists in sequence and keeps feeding the same genre—never randomly jumping into Metal or unrelated genres.
  * Fixed stale radio mood context leaks when switching between mixes, and stopped search seed strings from mislabeling off-genre tracks during metadata inference.
  * Genre collections and Discover queues now carry an explicit genre radio lock so reaching the end of the list seamlessly queues more artists from that exact scene.
* **Parsed Buffet Delivery in Explore / Discover:**
  * Added a **Discover by Genre** filter bar at the top of **Explore** powered by your listening genres and taste profile.
  * Selecting a genre parses every Explore shelf—**Discovered Tracks**, **Your YouTube Artists**, **Fresh Releases**, **Genre Mixes**, **Similar Artists**, and **Community Playlists**—to show only matching items for that lane, complete with one-click **Play [Genre] Radio** sequential playback.

## [v0.4.52] — 2026-12-27
### Privacy-First Regional Weather Setting (Zero IP Geolocation)
* **Completely Removed IP-Based Location Lookups:**
  * Removed `ip-api.com` from the FREQ backend entirely so FREQ never resolves your IP address or exact city/coordinates.
* **Opt-In Regional Weather Selector in Settings:**
  * Added **Regional Weather (Live Themes)** inside **Settings → Theme & Appearance**, turned **Off** by default (zero weather requests until you choose a broad region).
  * Pick from 22 broad world regions (such as US Northeast, US West Coast, UK & Ireland, Western Europe, East Asia, etc.) to fetch general regional forecasts from Open-Meteo for both **Island Life** and **Winter Snow**.
  * Clicking the sky readout next to the search bar in either live theme now jumps straight to the Regional Weather dropdown in Settings.

## [v0.4.51] — 2026-12-27
### Island Life 90-Minute Day/Night Solar Cycle, Nighttime Wildlife Rest & Opt-In Local Weather
* **90-Minute Day & Night Beach Cycle (60 Min Sun + 30 Min Starry Night):**
  * Added a continuous solar cycle where the Sun rises out of the ocean horizon, arcs gracefully across the sky over a full 1-hour rotation with sunrise, midday, and golden-sunset lighting, and sets into the sea.
  * Keeps the Sun below the horizon for 30 minutes to reveal a calm nighttime beachfront—complete with twinkling stars, a glowing pearl Moon arcing across the sky, silver moonbeam ripples on deep navy water, cool moonlit sand, and warm amber cabin/anchor lanterns on the moored boats.
* **Peaceful Nighttime Wildlife Rest:**
  * During the 30-minute nighttime beach phase, daytime wildlife (seagulls, distant gulls, harbor seal, beach crab, baby sea turtle, and island monkey) smoothly depart to rest and stay away until dawn returns.
* **Privacy-First Local Weather Readout Next to Search:**
  * Upgraded the sky readout to the right of the search bar in **Island Life** so it can display your real local temperature and sky conditions alongside the current Sun/Moon phase.
  * **Explicit Opt-In Consent Required:** Because local weather uses an approximate IP-based lookup (`ip-api.com`) and `open-meteo.com`, Island Life never sends any weather/location request unless you click the readout and explicitly consent (and you can disable it again with one click anytime).

## [v0.4.50] — 2026-12-27
### Island Life Night-Comfortable Glass, Coconut Buoyancy Physics & Minimalist Fading Lyrics Stage
* **Night-Comfortable Translucent Dusk Sky-Blue UI:**
  * Replaced the overly bright light UI panels with a calmer, deeper coastal dusk sky-blue frame (`#183c5f → #0f263e`) and gently translucent, fading content cards (`rgba(12, 33, 56, 0.26–0.46)`) so you can use **Island Life** comfortably at night without switching to dark mode while letting the living ocean, sand, and palm trees shine right through.
* **Coconut Water Physics (Floating, Bobbing & Sinking):**
  * Coconuts that drop into the surf, get washed up by lapping waves, or get tossed into the bay by the island monkey now respond with real water buoyancy—bobbing with the swells, drifting gently along the current with waterline foam collars and ripples, or slowly submerging and sinking beneath the waves cleanly.
* **Minimalist Scenic Lyrics Stage with Lower-Edge Fade & Hidden Scrollbar:**
  * Stripped extra in-scene cards, panels, and buttons out of the **Island Life** Lyrics Stage so only the album artwork, track title, and synced lyrics float directly over the living beach (with top controls quietly faded at the edge until hovered).
  * Added a smooth downward gradient fade on the lyrics list so lower lines melt softly into the ocean horizon, and hid the native scrollbar while preserving full mouse-wheel and touch scrolling.

## [v0.4.49] — 2026-12-27
### Island Life Polish: Sky-Blue-to-White UI, Living Lyrics Beach, Diving Sea Turtle & Playful Island Monkey
* **Sky-Blue-Fading-to-White UI Palette:**
  * Updated the **Island Life** theme chrome, sidebar, transport bar, modals, and frosted content cards from dark seafoam green to a crisp, subtle sky-blue fading gently into white (`#c9e6ff → #eff8ff → #ffffff`) paired with high-contrast coastal navy text for effortless readability across every view.
* **Living Beach Scene on the Lyrics Stage Page:**
  * Extended the framed **Island Life** beachfront canvas directly behind the Lyrics Stage overlay (cleanly above the bottom transport bar) with frosted sky-blue-to-white hero and lyrics surfaces so you can watch the ocean, boats, palm trees, and wildlife while reading synced lyrics.
* **Fixed Baby Sea Turtle Ocean Dive:**
  * Fixed an animation fade bug where the baby sea turtle could keep swimming upward past the horizon into the sky—it now waddles into the shallows, swims briefly, and dives downward beneath the waves cleanly.
* **Coconuts on Both Palm Trees & Playful Island Monkey:**
  * Added coconut clusters to the right palm tree as well as the left, and introduced an animated **Island Monkey** that periodically climbs up a palm trunk and playfully tosses a coconut toward a seagull—strictly missing harmlessly into the turquoise ocean with a cheerful splash so no seagull is ever hit or hurt.

## [v0.4.48] — 2026-12-27
### Island Life Refinement: Framed Window View, High-Contrast Text & Sandcastle Critters
* **Strictly Framed Beachfront Viewport (Behind the UI):**
  * Confined the entire **Island Life** living beach scene strictly inside the main content viewport and pushed all palm trees, coconut trees, bushes, waves, and critters completely behind the interface—keeping the menu bar, sidebar, top bar, transport bar, and all buttons solid, grounded, and completely unobstructed.
  * Moved the palm trees inward and refined their proportions so they frame the beach naturally without touching menu controls.
* **Always-Readable Song & Artist Text Over Sky, Sea & Sand:**
  * Added sleek frosted sea-glass readability backings to media cards, section headers, Quick Picks, track rows, and spotlight panels so light song and artist titles remain crisp at every scroll position—even directly over bright golden sand or sunlit sky.
* **Beachfront Sandcastle + Crab & Baby Sea Turtle:**
  * Added a detailed beachfront sandcastle with a fluttering flag that periodically gets knocked over in a puff of sand by either a scuttling beach crab walking across the shore or a baby sea turtle hatchling waddling up the sand back into the ocean, before gently rebuilding itself.

## [v0.4.47] — 2026-12-27
### New Living Theme: Island Life (Beachfront Skin)
* **Island Life Live Theme (`Settings → Theme` & Stage Theme Switcher):**
  * Introduced FREQ's second living theme—a warm sunlit beachfront counterpart to **Winter Snow**.
  * **Sunlit Ocean & Golden Sand Backdrop:** Animated Caribbean-to-azure sky, drifting trade-wind clouds, glistening sunbeams on turquoise swells, and a curved golden sand shoreline with wet-sand tide memory, seashells, and starfish.
  * **Lapping Window-Frame Waves:** Soft translucent aquamarine waves and frothy seafoam gently lap around the bottom and lower frame edges of the app window.
  * **Palm Trees, Coconut Tree & Coastal Bushes:** Swaying palm trees and tropical hibiscus bushes frame the edges, with a coconut palm that periodically wiggles and drops coconuts onto the sand with a playful sand puff and bounce (plus click-to-drop interaction!).
  * **Moored Boats, Seagulls & Harbor Seal:** Three distinct boats tied to wooden pilings and a coastal buoy bob realistically in the bay while autonomous seagulls soar overhead and land directly on top of the boats, and a curious harbor seal periodically pops up out of the water to look around before diving back under.

## [v0.4.46] — 2026-12-27
### Streamlined Spotify Sign-In & Isolated Spotify Mode ("App Within an App")
* **Cleaner, Less Verbose Spotify Sign-In Dialog:**
  * Trimmed cluttered copy and added generous vertical spacing between short, readable sentences.
  * Preserved the mandatory Privacy Acknowledgement checkbox confirming FREQ never sees, collects, or stores your Spotify credentials.
* **Fully Isolated Spotify Space (Zero YouTube Music Leakage):**
  * Entering FREQ through Spotify now launches a dedicated Spotify environment styled in the **Spotify** skin without pulling any YouTube Music playlists, Liked Music, Quick Picks, Listen Again history, subscribed channels, comments, or search results.
  * **Spotify-Only Playlist Import:** Import playlists from a previous Spotify account via a public `open.spotify.com/playlist/...` link or a Spotify CSV export directly into your isolated Spotify library.
  * **Isolated Playback, Search, & Stats:** Browse, search, like, and play tracks strictly from your Spotify playlists, with Spotify Listening Hours & Stats separated completely from YouTube Music.

## [v0.4.45] — 2026-12-27
### Standard Spotify Email + 2FA Sign-In (No Developer Code) & Automatic Spotify Skin Default
* **Reactivated Spotify Button on the Startup Launcher:**
  * Removed the Spotify Developer Client ID requirement completely. Clicking **Spotify** on the Launcher now opens a standard consumer sign-in flow using your regular **Spotify email address** and Spotify's emailed **2FA verification code** directly on Spotify's official `accounts.spotify.com` page inside an isolated local WebView2 window.
  * **Privacy-First Design:** FREQ never sees, handles, or stores your Spotify email, password, or 2FA code, and requires explicit opt-in privacy consent before opening the local sign-in window.
  * Signing in automatically closes the login window and drops you into the full FREQ UI.
* **Automatic Spotify Skin Default for the Spotify Section:**
  * Selecting or signing into Spotify automatically switches FREQ to the **Spotify** skin (Dark Emerald `#000000` / `#181818` / `#1db954`) while preserving your preferred YouTube Music theme whenever you switch back.

## [v0.4.44] — 2026-12-27
### Fast Windows Cloud Build Pipeline (3–5× Faster GitHub Actions Builds)
* **Streamlined GitHub Actions Release Pipeline:**
  * Removed redundant Rust toolchain re-installation (`windows-latest` already ships with stable Rust pre-installed, saving ~21s per run).
  * Eliminated `tauri-cli` installation and slow legacy WiX MSI / NSIS installer generation (`cargo build --release` builds `freq.exe` directly via `tauri-build`, saving 2+ minutes per run while still shipping our custom Compact Dark Fluent `FREQ-v0.4.44-Setup.exe`).
  * Enabled parallel multi-core codegen (`codegen-units = 16`, `lto = false`) and `CARGO_INCREMENTAL = 0`, cutting incremental Rust compilation & linking time by 3–4×.
  * Expanded `swatinem/rust-cache` to cache both `src-tauri/target` and `installer/target`, switched portable ZIP compression to `Fastest`, and consolidated build steps to cut PowerShell startup overhead.
  * Updated `sync-freq.ps1` to match duplicate browser downloads (`freq-v*-cloud*.zip`) and poll live build progress every 2 seconds.

## [v0.4.43] — 2026-12-27
### Listening Hours Utility Analytics & Spotify Integration (In Development)
* **Listening Hours Analytics in Stats:**
  * Added a modern, utility-oriented **Listening Hours** breakdown module featuring an interactive segmented SVG donut chart with live center KPI readout, tabular figures, and synchronized hover highlighting.
  * Switch seamlessly between **Time of Day** (Morning, Afternoon, Evening, Late Night) and **By Genre** duration breakdowns, paired with an inline KPI strip (Peak Window, Active Day Avg, Top Genre) and a **24-Hour Listening Activity** bar chart.
  * Updated local play recording to store exact track duration (`duration_sec`) on each scrobble for accurate listening time totals across `24h`, `7 Days`, `30 Days`, and `All Time` windows.
* **Spotify Integration — In Development (Launcher Click-Through & OAuth 2.0 PKCE Login):**
  * Updated the Startup Platform Launcher so **Spotify** now displays an **In Development** badge and supports full click-through instead of being locked as Coming Soon.
  * Implemented real **Spotify OAuth 2.0 PKCE** desktop authentication (`http://127.0.0.1:43822/callback`) with cryptographic `S256` code challenge, single-use CSRF `state` verification, local-only token storage & refresh, and zero client secret required.
  * Added a dedicated **Spotify Integration** dialog (accessible from the Launcher, Settings, Connect Platforms, and Help → Account Information) with copyable Redirect URI, setup steps, profile & library count sync (playlists & saved tracks), and explicit opt-in consent for `user-read-email`.

## [v0.4.42] — 2026-12-27
### Welcoming Personalized Homepage, Fresh Empty Startup Sessions & Multi-Source Subgenre Parsing
* **Welcoming Homepage & Custom Display Name:**
  * Added an optional **"What should we call you?"** input to onboarding (and a dedicated **Profile & Display Name** editor in Settings, Home header, and Help → Account Information) so you choose what FREQ calls you. Stored strictly locally on your device and never transmitted.
  * Upgraded the **Home** page with a warm time-of-day greeting, contextual session prompt, and quick actions to update your display name or tune your genres.
* **Fresh, Empty Playback Toolbar on Every Reopen:**
  * FREQ no longer auto-loads a previous or default track into the bottom playback bar when reopened. Every new listening session starts clean with playback controls idle and disabled until you search for a song or click a track, mix, or playlist.
  * Added a welcoming empty state to **Now Playing** with quick jumps to Home or Search.
* **Real Subgenre Parsing for Home Genre Chips & Stats (Fixed "YouTube Music" Genre Bug):**
  * Eliminated hardcoded `"YouTube Music"` placeholder tags from track ingestion and stripped legacy placeholder tags from saved listening history on startup.
  * Added multi-source genre resolution combining fast subgenre/label inference (covering Hardstyle, Drum & Bass, Metalcore, Death Metal, Deathcore, Hip-Hop / Rap, Phonk, Dubstep, Techno, Trance, House, Synthwave, Indie Rock, and more) with **MusicBrainz** and **iTunes Search** metadata lookups.
  * Added automatic background genre backfilling for existing plays plus a manual **Re-scan Genres** button and clickable genre rows on the **Stats** page.

## [v0.4.41] — 2026-12-26
### Spotify-Style Dark Fluent Installer, Pure-Black Open Sans `F` Icon, Desktop Menu Bar, Full Hotkeys, Fixed Media Keys & Help Center
* **Pure-Black Rounded-Square Open Sans `F` Icon Everywhere:**
  * Restored and unified the brand mark across the Windows desktop app icon (`icon.ico` multi-res 16–256px + PNGs), installer badge, Startup Platform Launcher, and top application title bar using a pure black (`#000000`) rounded square with a crisp white **Open Sans Bold `F`**.
* **Spotify / Microsoft Store-Style Compact Dark Windows Installer (`FREQ-v0.4.41-Setup.exe`):**
  * Built a dedicated native Win32 dark Fluent installer (`freq/installer`) matching the sleek compact Microsoft Store / Spotify dark card (`#202020` card surface, `#191919` footer strip, rounded Windows 11 corners, pure-black `F` icon, live status text, `#35a1ff` progress bar, version/privacy badge, and `Cancel` / `Launch FREQ` action button), plus matching dark Fluent NSIS & WiX installer bitmaps.
* **Desktop Menu Bar (`File`, `Edit`, `Playback`, `Help`) & Complete Hotkey Support:**
  * **File:** New Playlist (`Ctrl+N`), New Playlist Folder (`Ctrl+Shift+N`), Preferences (`Ctrl+P`), Reload Application (`Ctrl+Shift+R`), Exit FREQ (`Alt+F4`).
  * **Edit:** Cut (`Ctrl+Y`), Copy (`Ctrl+C`), Paste (`Ctrl+V`), Delete (`Delete`), Select All (`Ctrl+A`), Search (`Ctrl+F`).
  * **Playback:** Play/Pause (`Space`), Previous (`Ctrl+Left`), Next (`Ctrl+Right`), Seek +10s (`Shift+Right`), Seek -10s (`Shift+Left`), Volume Up (`Ctrl+Up`), Volume Down (`Ctrl+Down`), Mute (`M`), Shuffle (`Ctrl+S`), Repeat (`Ctrl+R`).
  * **Playlist Folders:** Create folders (`Ctrl+Shift+N`) and organize sidebar playlists into collapsible folders via right-click context menu.
* **Fixed Keyboard Multimedia Keys:**
  * Repaired hardware Play/Pause, Previous, Next, Stop, and Mute keys across Windows low-level keyboard hook (`GetModuleHandleW(null)` + `GetAncestor` root-window foreground detection for WebView2), Windows SMTC / `navigator.mediaSession` action handlers inside the audio engine, and WebView DOM key listeners with 180ms backend deduplication.
* **New Help Center (Keyboard Commands, Connected Account Info & Privacy-First Issue Reporter):**
  * Added a dedicated **Help** page with a complete keyboard & multimedia shortcut reference, connected YouTube/Google Account Information (nickname, `@handle`, and **opt-in** Google email address masked by default with Reveal toggle), and a Troubleshooting & Bug Report composer targeting `IanPeterson.Edu@gmail.com` with live preview, sanitized diagnostic logs, clipboard copy, and explicit user-consent controls.

## [v0.4.40] — 2026-12-26
### Interactive 3D OAuth Confirmation Transition & Subwoofer Q Easter Egg
* **Grungy 3D Concrete Slam, Sinkhole Collapse & Power-Strip Blackout OAuth Page:**
  * Replaced the plain local `127.0.0.1/callback` confirmation screen with a dark, dimly lit 3D cinema scene locked to a side perspective (no OrbitControls overhead, lower RAM/CPU usage), strictly gated to appear **only after** Google OAuth token exchange confirms your YouTube Music account is connected.
  * High-resolution forged-steel **`F` `R` `E` `Q`** monoliths slam vertically onto weathered concrete, topple backward, and crack the ground rapidly as the recessed **`Q`** subwoofer pumps—buckling 24 interlocking 3D concrete slabs before the floor shears away into a dark sinkhole.
  * As **`Q`** plunges into the pit, its trailing power cord snaps taut over the crater rim, whipping its 3-prong plug up into the air to click cleanly into an industrial **power strip** at the edge of the hole with an electrical spark before cutting the entire scene to black and pausing GPU rendering.
  * Automatically disposes all WebGL geometries, PBR textures, offscreen canvases, AudioContext handles, and WebGL context (`WEBGL_lose_context`) on page close/unload so zero resources linger.

## [v0.4.39] — 2026-12-26
### Performance Overhaul & Custom Branded Windows EXE / MSI Installer
* **Custom Branded Windows Setup Installer (EXE & MSI):**
  * Replaced the plain default installer screens with bespoke **Winter Alpine FREQ** artwork across both the NSIS `.exe` setup wizard (`164×314` starry mountain/cabin/equalizer sidebar + `150×57` header badge) and the WiX `.msi` installer (`493×312` dialog + `493×58` banner).
  * Updated installer identity to **FREQ** (`FREQ_0.4.39_x64-setup.exe`, dedicated `FREQ` Start Menu folder, `FREQ Audio` publisher metadata, LZMA compression, and branded setup progress messages via Tauri v2 NSIS hooks) while preserving `freq.exe` compatibility for auto-updates.
* **Rust Backend & Network Performance Optimizations:**
  * Enabled LLVM release optimizations (`opt-level = 2`, thin LTO, single codegen unit) on the main `freq` crate instead of unoptimized `opt-level = 0`, delivering noticeably snappier execution and a leaner binary.
  * Introduced persistent connection-pooled HTTP/TLS clients (`OnceLock<ureq::Agent>`) across YouTube, LRCLIB, Wikipedia, MusicBrainz, ListenBrainz, and weather calls so sockets and TLS sessions are reused instead of re-handshaking on every request.
  * Parallelized startup library sync (`Playlists`, `Liked Music`, and `Subscribed Artists`) and MusicBrainz/Deezer artist graph lookups via `std::thread::scope` for ~3× faster startup sync.
  * Cached parsed release-note changelog sections in memory, released the state mutex before IPC snapshot broadcasts, and switched profile persistence to compact atomic temp-file writes (`freq-profile.json.tmp` → `freq-profile.json`).
* **Frontend & Winter Snow 60fps Optimizations:**
  * Pre-rendered the foreground bokeh snowflake radial gradient onto a reusable offscreen sprite canvas, eliminating thousands of per-frame gradient allocations at 60fps.
  * Cached carousel row measurements during ledge scans and relaxed idle layout rescans from 220ms to 900ms (preserving instant smooth tracking during scroll, resize, and carousel shifts).
  * Throttled live volume slider drags so audio responds instantly without hitting disk until release, stopped the audio WebView's 250ms sign-in poll once connected, and changed background update polling from 60 seconds to 30 minutes.

## [v0.4.38] — 2026-12-26
### Achievements, Nested Wikipedia Artist Info, Redesigned Home/Explore, 25-Font Switcher & Living Winter Snow Polish
* **Listening Achievements & Unlock Notifications:**
  * Added a persistent **Achievement System** with sleek unlock toast notifications for **25 songs**, **100 songs**, **1,000 songs**, and **5 created playlists**, alongside curated milestones like *First Spin*, *Vinyl Devotee (500)*, *Crate Digger*, *Scene Explorer*, *Genre Hopper*, *Heartfelt*, *Night Owl*, *Lyrics Lover*, and a hidden *Alpine Signal* easter egg—complete with live progress bars and badges on the **Stats** page.
* **Nested Artist Info ("More Info") Page (Wikipedia + MusicBrainz):**
  * Clicking an artist on the **Stats** page now opens a nested **About the Artist** view instead of immediately interrupting playback, keeping the left sidebar clean with a simple **← Back** return path.
  * Pulls real multi-paragraph artist biographies, portraits, origin, active years, and genres from **Wikipedia** and **MusicBrainz** (zero API keys, zero YouTube quota), paired with your personal FREQ listening stats, clickable related artists, and quick **Play Artist Mix** / **View Channel** actions.
  * Added **More Info** links right under the artist & track title in **Lyrics Stage**, inside **Now Playing**, on **Explore** artist/release cards, and on **Home** Quick Picks tiles.
* **Last-36-Hours Focused Home & Full Explore Discovery Hub:**
  * Streamlined **Home** to reflect your recent listening session (**Listen Again** and **Jump Back In · Quick Picks** prioritized around what you listened to within the **last 36 hours**, plus your playlists and subscribed channels).
  * Moved **Discovered for You**, **Mixed for You**, **Fresh Releases**, **More from [Artist]**, **Affiliated & Listener-Matched Artists**, **Community Playlists**, **Rotation & Staples**, and **Podcasts** into the redesigned **Explore** page, with compact centered 5-card spotlight grids showing each artist's genre and personalized listening context.
  * Moved **Sync Library Now** out of the sidebar into **Settings → YouTube Music Library & Account**.
* **Reorganized Settings, Refreshed Core Themes & 25-Font Universal Switcher:**
  * Reorganized **Settings** with alphabetized **A–Z theme swatch cards**, refreshed **FREQ Dark**, **FREQ Studio**, **FREQ OLED**, and **Studio Light** with distinct palettes and typefaces, and added a searchable **25-font Universal App Font** picker with live hover previews.
* **Snowy Platform Launcher & Tightened OAuth Permissions:**
  * Applied the living **Winter Snow** theme directly to the startup **Platform Launcher**.
  * Removed the overly broad `youtube.force-ssl` OAuth scope completely (public comments load with zero OAuth scope and zero quota) and added an optional **Read-Only Mode (`youtube.readonly`)** in Google sign-in.
* **Full-Screen Layout, Carousel Shelves, Theme Glow & Record-Label Artist Detection:**
  * **Theme-Matched Now Playing Glow:** Replaced the hardcoded red sidebar glow with per-theme accent glows—including a subtle light-gray glow in **Spotify**, crisp red in **Apple Music**, and icy frost-blue in **Winter Snow**.
  * **Letterbox-Free Artwork & Non-Clipping Carousel Arrows:** Cropped baked-in 4:3 YouTube black bars on album artwork, tightened square card proportions, and placed dedicated **‹ / ›** carousel arrows cleanly beside each shelf so they never clip album art or page edges.
  * **Personalized Home Genres & Browse-Before-Playing Pages:** Replaced generic Home mood chips with genres pulled from your actual listening history and onboarding taste selections, moved **Your Playlists** and **Subscribed Channels** into **Library**, and updated sidebar playlists and Home genre tags to open a full browsable tracklist page without interrupting what's currently playing until you press **Play**.
  * **Compact Quick Picks with Always-Visible Actions:** Rebuilt Home **Quick Picks** into a balanced desktop grid with **Like**, **Mix**, and **Info** anchored on an always-visible footer strip so long song and artist names stay unobstructed.
  * **Smart Record-Label Detection for Artist Info:** Automatically detects record-label and aggregator upload channels (such as *Sumerian Records*, *Nuclear Blast*, *Rise Records*, or *Epitaph*) and extracts the real performing artist from the track title (e.g., *Veil of Maya*), verifying them against Wikipedia & MusicBrainz so **More Info** always opens the artist instead of the label.
* **3D Living "Winter Snow ❄" & Header Polish:**
  * **Clean FREQ Wordmark, Aligned Hamburger & 20-Second Owl Jam Session:** Removed the boxed `F` badge next to `FREQ`, lowered the wordmark for full owl visibility, and lined up the hamburger button cleanly on the same baseline. When perched on `FREQ`, the snowy owl jams for **20 seconds**—lighting up and pulsing the logo while emitting floating musical notes (`♪`, `♫`, `♩`).
  * **Calm, Steady Winter Sky & Snowfall:** Decoupled mouse cursor movement from the clouds, alpine mountain backdrop, and falling snow direction.
  * **Clickable Cozy Cabin, Alpine Hikers & Snowman Icicle Gag:** Clicking the glowing mountain cabin summons the owl to fly the snow bunny deep into the background cabin (with extra firelight & chimney smoke) before returning safely; tiny mountain hikers periodically plant a summit flag, and falling icicles knock the snowman's hat off until he picks it back up.
  * **Soft Carousel Edge Fades, Natural Varied Artwork Snow & Lyrics Cast:** Added smooth alpha fades at the edges of carousel shelves so artwork never cuts off abruptly, gave each album cover its own varied natural snow depth that gently puffs when shifting the carousel, and brought **Lyrics** to life with a dancing **Mr. Snowman & Snow Woman** couple, **Mr. Rabbit** joined by **Mrs. Rabbit & three baby bunnies** emerging from a snow burrow to dance facing the screen with floating music notes, and a matching **Black Owl** (friendly white eyes) joining the **White Owl** (friendly sky-blue eyes) atop the album artwork.
  * **Lyrics Rename, Flip-Flop Home Navigation, Palette Swatches, Retro P2P Themes & New Achievements:** Renamed **Lyrics Stage** to **Lyrics**, turned the close `✕` button next to **Resync Lyrics** into a clear **Home** button, made the bottom-right transport pill flip between **Lyrics** and **Home** depending on where you are, and added live color-palette swatch cards inside **Lyrics Options**. Added classic **Napster**, **Kazaa**, and **LimeWire** themes (alphabetized A–Z), a hidden **Old-School Enjoyer** achievement for trying all three retro themes, and **The Last Genre Bender** achievement for exploring **100 unique genres**.

## [v0.4.37] — 2026-12-26
### Zero-Quota Music Graph Discovery, Playlist Editing, Minimalist Now Playing & 3D Living Winter Snow
* **Zero-Quota Music Graph Discovery Engine (MusicBrainz + ListenBrainz + Deezer):**
  * Whenever you play an artist, FREQ automatically builds a multi-source **Artist Scene Graph** combining **MusicBrainz** (exact sub-genres, band memberships, side projects & collaborators), **ListenBrainz** (real listener co-occurrence), and **Deezer** (related scene peers), then verifies every discovered artist resolves to real playable YouTube tracks and community playlists using **0 YouTube Data API daily search quota** (cached locally for 7 days).
  * **Quick Picks**, **Discovered for You**, **Mixed for You**, **Similar To**, **Community Playlists for You**, and **Vibe Radio** now dynamically adapt to the affiliated & listener-matched peers of the artist you're listening to—improving on YouTube Music's repetitive recommendations without ever burning daily API limits.
* **Right-Click Sidebar Playlist Rename:**
  * Right-click any playlist in the left sidebar to open a clean context menu and rename it on the spot—synced directly to your connected YouTube Music account and updated immediately across the sidebar and active playlist header.
* **Create a New Playlist from Thumbs-Up:**
  * Clicking the **Thumbs Up** button on the currently playing track now lets you name and create a brand-new YouTube playlist right inside the popup (with Private, Unlisted, or Public privacy) and immediately saves and likes the song into it.
* **Minimalist Now Playing Controls:**
  * Refined the **Like**, **Dislike**, **Playlist**, and **Similar Mix** controls in the Now Playing view into a sleek, compact action strip with crisp line icons, subtle hairline dividers, and active liked-state styling.
* **Balanced Quick Picks Grid:**
  * Redesigned the Home **Quick Picks** section into a compact, balanced 8-track responsive tile grid featuring hover play overlays, `Artist · Context` subtitles, right-aligned tabular durations, and hover-revealed **Like** and **Similar Mix** icon buttons that let you save or launch a mix without interrupting playback.
* **3D Living "Winter Snow ❄" Foundation:**
  * Moved the winter sky, traveling moon, and sculpted snow-capped mountains onto a dedicated background canvas behind the interface so peaks never clip through album artwork or cards—joined by the standing snowman, winter-bundled hopping bunny, snowy owl cloud poofs, corner-drifting ledge snow, search-bar icicles, and top-bar moon phase & local weather.

## [v0.4.36] — 2026-12-26
### Precision Lyrics Resync & Vibe-Locked Smart Radio
* **Precision Lyrics Sync & "Resync Lyrics" Button:**
  * Added a **Resync Lyrics** button right in the **Lyrics Stage** top bar (plus `-0.5s / 0.0s / +0.5s` timing offset controls in Stage Options) that re-syncs lyrics against LRCLIB and snaps the active highlight to your exact live playback position—without restarting or interrupting the song.
  * Automatically re-verifies LRCLIB with the track's **true YouTube duration** as soon as playback metadata loads, and runs a smooth real-time recursive clock sync loop while Lyrics Stage is open.
* **Vibe-Locked Smart Radio (Home & Search):**
  * Starting a song from **Home** or **Search** now launches a dedicated **Vibe Radio** station seeded by that song's artist, title, and your active search mood—instead of falling back to an unrelated saved playlist on Next.
  * Uses **zero-quota YouTube discovery** and automatically refills the queue as you approach the end so your current mood stays consistent indefinitely.

## [v0.4.35] — 2026-12-26
### 99.9% Uptime YouTube Search Optimization & Living Winter Snow Theme
* **99.9% Uptime Search & Quota Overhaul:**
  * Collapsed search bar requests from **3 YouTube search calls down to 1**, added an automatic **24-hour local search cache**, and built a seamless **zero-quota YouTube search fallback** so you never hit a `429 Rate Limit Exceeded` wall even if YouTube's daily search bucket runs out.
  * Switched Artist pages to use YouTube's uploads playlist (`channels.list` + `playlistItems.list`, **0 search calls**) and added a 12-hour freshness cache on Home discovery shelves so normal launches use **0 search calls**.
* **Living "Winter Snow ❄" Theme Upgrade:**
  * **Faster, Dynamic Snow & Album Art Drifts:** Livelier snowfall and sweeping wind gusts that pile directly on top of album artwork, search bar, active tabs, and the bottom playback bar.
  * **Hopping Snow Bunny & Winter Sky:** A cute animated cartoon snow bunny now occasionally hops across the snowbank above the playback bar (wiggling its ears and kicking up tiny snow puffs), joined by twinkling stars and occasional shooting stars.
  * **Real-Time Moon Phase & Local Weather:** Pulls your local weather automatically (no API key needed) and renders the **Moon in its exact current phase** in the top-right corner alongside a subtle local temperature & condition pill.

## [v0.4.34] — 2026-12-26
### Interactive "Winter Snow" Theme & Cleaner Import Playlist Naming
* **New "Winter Snow" Interactive Theme:** Select **Winter Snow** in **Settings → Themes & Stage Appearance** (or **Lyrics Stage → Options**) for a dreamy dark winter midnight palette with animated, lightweight snow pixels that drift on gentle wind gusts, pile up naturally on top of album artwork cards, your search bar, active tabs, and the bottom playback bar, and blow across drifts so snow never sits static.
* **Source-Based Imported Playlist Names:** Imported playlists now default cleanly to **Last.fm Import**, **Spotify Import**, **Apple Import**, or **CSV Import** (auto-detecting Last.fm/Spotify/Apple CSVs) instead of naming the playlist after the first imported artist.

## [v0.4.33] — 2026-12-26
### Smart Batched Discography Importer & Priority Artist/Genre Focus
* **Transparent YouTube Batching Alert:** When importing large libraries, FREQ clearly lets you know that YouTube enforces daily playlist limits (not FREQ), imports your first wave immediately, and **silently batches the remaining songs in the background over time**.
* **Start With Your Favorite Artist or Genre:** Click any of your detected top favorite artists—or type a preferred artist or genre—to move those songs straight to the front of the first import batch so what matters most to you lands in your playlist first.
* **Persistent Background Import Queue:** Remaining tracks are saved safely across app restarts and trickle into your YouTube playlist automatically, with live progress and **Run Next Batch Now** / **Cancel** controls in **Settings → Playlist Import & Transfer**.

## [v0.4.31] — 2026-12-26
### Compact Importer UI, New-Playlist Glow & Zero-Quota Track Matching
* **Viewport-Fitted Importer & Continue Button:** Redesigned the Playlist Importer window to fit comfortably inside the app viewport with a fixed header, smooth internal scrolling, and a dedicated **Continue to FREQ** confirmation button once your favorite artists are seeded or your playlist is created.
* **Subtle New-Playlist Glow:** Newly created playlists now appear in your sidebar and **Your Playlists** shelf with a soft, pulsing ambient glow until you open them—highlighting what's fresh without cluttered badges.
* **Zero-Quota YouTube Track Matching:** Upgraded playlist importing to match songs against your local library and YouTube's public search first—cutting YouTube Data API search quota usage to **zero** during imports so you don't burn through daily search limits.

## [v0.4.30] — 2026-12-26
### Launcher Fix & CSV Taste-Analyzer Playlist Importer
* **Fixed Onboarding Launcher Flow:** Resolved the bug where clicking a platform on the startup launcher stacked the cards into a single column and prevented entering the app. Clicking **YouTube Music** now cleanly advances to the **Import Your Playlists?** step and lets you continue straight into FREQ.
* **Multi-CSV Playlist Importer & Favorite Artist Analyzer:** Made **CSV Import** the primary import flow—upload one or multiple `.csv` exports (from Spotify/Exportify, Apple Music, or Last.fm) at once. FREQ aggregates play counts and playlist appearances across all files to rank your top favorite artists.
* **Seed Taste & Build Playlists Automatically:** Use your ranked favorite artists to instantly seed FREQ's Home recommendations and mixes, or save the imported playlist directly to your connected YouTube Google account. Accessible from onboarding, **Library**, and **Settings**.

## [v0.4.29] — 2026-12-26
### Free Playlist Importer (Spotify, Apple Music & Last.fm)
* **Onboarding Playlist Import Prompt:** New users are now asked right in the startup launcher whether they want to import existing playlists from **Spotify**, **Apple Music**, or **Last.fm** (with a one-click **Yes** or **No, Skip** choice).
* **Import Anytime from Settings:** Established users can launch the **Playlist Importer** anytime under **Settings → Playlist Import & Transfer**.
* **Direct YouTube Account Saving:** FREQ reads public Spotify/Apple Music playlist links, Last.fm profiles (Top Tracks, Loved, or Recent), or exported CSV/text tracklists, matches each song on YouTube, and creates the new playlist directly in your connected YouTube Google account—completely free.

## [v0.4.27] — 2026-12-26
### Branded Platform Launcher & New Geometric "F" App Icon
* **Branded Startup Launcher:** Redesigned the initial platform selection screen using the geometric **FREQ** wordmark, dark studio surfaces, crisp platform cards, and a cleaner footer toggle.
* **New Geometric "F" App Icon:** Replaced the old red play-button icon across the Windows taskbar, title bar, top header, and startup launcher with a clean geometric **F** monogram badge.

## [v0.4.26] — 2026-12-26
### New "FREQ Studio" Skin & Clean Geometric Wordmark
* **FREQ Studio Skin:** Added a brand-new **FREQ Studio** skin inspired by dark studio hardware—featuring deep matte charcoal surfaces, framed album cards, a crimson active-tab accent bar, and a centered playback bar with a bold crimson play button.
* **Clean Geometric FREQ Wordmark:** Styled the **FREQ** brand mark in crisp off-white geometric lettering with a clean, balanced **Q**.
* **Switch Skins in Settings & Stage Options:** Select **FREQ Studio** (or any of the 6 skins) from **Settings → Themes & Stage Appearance** or directly inside **Lyrics Stage → Options**.

## [v0.4.25] — 2026-12-26
### Keyboard Media Controls & Mute Button
* **Dedicated Media Key Support:** Your keyboard's **Play/Pause**, **Previous**, **Next**, and **Stop** buttons now control FREQ seamlessly—even when the app is minimized or in the background.
* **Keyboard Volume Knob & Mute:** When FREQ is your active window, turning your keyboard's volume knob or pressing **Volume Up / Down / Mute** adjusts FREQ's in-app volume directly (and switches back to normal Windows volume when you're in another app).
* **Clickable Mute Button:** Click the speaker icon next to the volume slider (or press **M**) to mute and unmute while remembering your previous volume level.

## [v0.4.23] — 2026-12-26
### Release Notes Polish & Modal Fix
* **Fixed "What's New" Close Controls:** Resolved an issue where clicking **Got It** or **✕** wouldn't close the update window. You can now dismiss it with the buttons, by clicking outside the card, or by pressing **Esc**.
* **Clearer Update Summaries:** Rewrote release notes to be concise and easy to scan—highlighting what changed for your listening experience without technical clutter.

## [v0.4.22] — 2026-12-26
### Reliable Volume Control & "What's New" Pop-Up
* **Consistent Volume Between Songs:** Fixed an issue where volume could jump back to 100% when switching tracks or mid-song. Your chosen volume level now stays locked from song to song.
* **What's New After Updates:** FREQ now shows a quick summary of new features and fixes the first time you launch after an update—even if you skipped a few versions. You can revisit it anytime in **Settings → View What's New**.

## [v0.4.18] — 2026-12-26
### Faster Update Notifications
* **Instant Update Alerts:** FREQ now alerts you wherever you are in the app as soon as a new version is ready to install.
* **Taskbar Notification:** Your Windows taskbar icon subtly highlights when a fresh update is waiting for you.

## [v0.4.17] — 2026-12-26
### Accurate Artist Artwork
* **Fixed Similar-Artist Covers:** Resolved an issue where unrelated album covers could appear on "Similar to" artist cards. Every recommended artist now shows matching artwork or a clean artist badge.

## [v0.4.16] — 2026-12-26
### Smarter Diagnostics
* **Easier-to-Read Logs:** Upgraded diagnostic logs with clear timestamps and session details so troubleshooting any issue is fast and straightforward.

## [v0.4.14] — 2026-12-26
### Home Screen Layout & Mix Variety
* **Promoted "Mixed for You":** Moved **Mixed for You** closer to the top of your Home screen, right under **Discovered for You**.
* **Fresh Artwork Across Shelves:** Removed repetitive covers under **More from** artist rows, cleaned up `- Topic` channel suffixes, and enabled one-click playback on **Community Playlists for You**.

## [v0.4.13] — 2026-12-26
### Smooth Auto-Advance & Volume Readout
* **In-Sync Auto-Advance:** Fixed an issue where the next song could start playing in the background without updating Now Playing or synced lyrics.
* **Live Volume Percentage:** Added a clear percentage indicator next to the volume slider and made dragging smooth and responsive on every screen.

## [v0.4.12] — 2026-12-26
### 5 Full-App Themes & Album Collages
* **5 Built-In Themes:** Switch between **FREQ Dark**, **FREQ OLED**, **Studio Light**, **Spotify Skin**, and **Apple Music Skin** in Settings or Lyrics Stage Options—complete with tailored layouts and accent colors.
* **2×2 Album-Art Collages:** Replaced blank placeholder tiles on lower Home shelves with crisp 2×2 album-art mosaics.

## [v0.4.10] — 2026-12-26
### Smarter Search, Balanced Now Playing & Comments
* **Album & Playlist Search:** Searching an artist plus an album name now surfaces matching **Albums & Playlists** right at the top so you can play the full tracklist in one click.
* **Balanced Now Playing Screen:** Aligned the Now Playing card, action buttons (**Like**, **Dislike**, **Add to Playlist**, **Similar Mix**), and **Up Next** queue cleanly at any window size.
* **YouTube Comments Support:** Added a one-click reconnect option to enable YouTube comments and automatic fallback to official music video comments when available.

## [v0.4.8 – v0.4.9] — 2026-12-26
### Personalized Discovery & Ranked Search
* **Smarter Recommendations:** FREQ now remembers your searches, taste seeds, and dislikes across sessions so your Home screen gets better over time.
* **Ranked Search Dropdown:** Live search results now show matching **Artists** and **Most Popular Songs** ranked by popularity.
* **Now Playing Glow & Comments:** Added a subtle sidebar glow when tracks change and a **Comments** feed on the Now Playing page.

## [v0.4.5 – v0.4.7] — 2026-12-26
### Platform Launcher, Auto-Updater & Queue Stability
* **Platform Launcher:** Added a clean startup launcher with a **"Remember my choice"** option.
* **One-Click Updates:** Added automatic update checks with a top-bar **Update and Relaunch** button.
* **Protected Playback Queue:** Background library syncs no longer interrupt or replace the song you're currently playing.

## [v0.4.0 – v0.4.4] — 2026-12-26
### Next-Generation FREQ Desktop App
* **Faster, Lighter Desktop Experience:** Rebuilt FREQ with a sleek modern interface, seamless background YouTube Music playback, synced **Lyrics Stage** with full playback controls, and **Fresh Releases** discovery.
