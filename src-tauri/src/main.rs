#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod api;
mod lastfm;
mod logger;
mod lyrics;
mod importer;
mod media_keys;
mod platform;
mod player;
mod provider;
mod local_files;
mod singleflight;
mod storage;
mod updater;

use api::{
    add_video_to_youtube_playlist, clean_artist_name, create_youtube_playlist,
    delete_youtube_playlist, ensure_valid_access_token, extract_artist_from_title,
    fetch_artist_graph_zero_quota, fetch_artist_info, fetch_channel_tracks,
    fetch_community_playlists, fetch_liked_music, fetch_listenbrainz_fresh_releases,
    fetch_playlist_tracks, fetch_video_comments_with_fallback, infer_genres_from_metadata,
    is_record_label_channel, remove_youtube_playlist_item, rename_youtube_playlist,
    resolve_track_genres, search_music_ranked, ArtistInfo, SearchDropdownResult,
    TrackCommentsResponse, fetch_subscribed_artists, fetch_suggested_music,
    fetch_suggested_music_ex, fetch_user_playlists,
    now_unix_secs, open_folder_in_file_manager, open_mailto_url, rate_youtube_video,
    resolve_track_artist, fetch_local_weather, resolve_weather_region,
    curated_peers_for_family, filter_tracks_for_genre_coherence, genre_family_for_label,
    search_tracks_zero_quota, track_coherence_score,
    fetch_vibe_radio_tracks, fetch_vibe_radio_tracks_with_peers, run_oauth_loopback_flow,
    fetch_spotify_profile_and_counts, refresh_spotify_access_token, run_spotify_oauth_pkce_flow,
    SPOTIFY_LOOPBACK_REDIRECT_URI,
    decode_base64_standard, dispatch_discord_bot_bridge, fetch_discord_guild_voice_channels,
    open_discord_bot_invite_url, open_instagram_web, run_discord_oauth_pkce_flow,
    run_instagram_oauth_flow, DISCORD_LOOPBACK_REDIRECT_URI, INSTAGRAM_LOOPBACK_REDIRECT_URI,
    search_music_ranked_zero_quota, split_artist_collaborators, upgrade_artwork_url, FreshRelease,
    LocalWeather, SubscribedArtist, YouTubePlaylistSummary,
    ArtistDiscography, DiscographyTrack, fetch_artist_discography, fetch_release_tracks,
};
use api::{canonical_base_song_title, deduplicate_and_cap_base_songs, resolve_video_id_for_swap};
use lyrics::fetch_lyrics_waterfall;
use platform::Platform;
use player::{PlayerEvent, YouTubePlayerBridge};
use provider::ProviderSummary;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use storage::{
    CachedArtistGraph, DiscordGuildSummary, DiscordQueuedTrack, ExperienceLevel,
    PendingPlaylistBatch, PendingPlaylistTrack, PlaylistFolder, CachedCommunityPlaylist,
    FreqProfileStore, ScrobbleEntry, SpotifyImportedPlaylist, SpotifyTrackItem, StageEffect,
    ThemeMode, TrackItem, UiSkin,
};
use tauri::{AppHandle, Emitter, Manager, State, UserAttentionType};

#[derive(Clone, Serialize)]
pub struct DynamicHomeCard {
    pub kicker: String,
    pub title: String,
    pub kind: String,
    pub query: String,
    pub label: String,
    pub thumb_url: String,
    pub subtitle: String,
    pub collage_urls: Vec<String>,
    pub mix_tag: String,
}

#[derive(Clone, Serialize)]
pub struct DynamicHomeGroup {
    pub heading: String,
    pub kicker: String,
    pub circular: bool,
    pub items: Vec<DynamicHomeCard>,
}

#[derive(Clone, Serialize)]
pub struct DynamicHomeData {
    pub listen_again: Vec<TrackItem>,
    pub quick_picks: Vec<TrackItem>,
    pub discovered_for_you: Vec<TrackItem>,
    pub community_playlists_live: Vec<CachedCommunityPlaylist>,
    pub recent_artist_shelves: Vec<DynamicHomeGroup>,
    pub mixed_for_you: Vec<DynamicHomeCard>,
    pub similar_to_shelves: Vec<DynamicHomeGroup>,
    pub daily_and_essentials: Vec<DynamicHomeCard>,
    pub curated_and_community: Vec<DynamicHomeCard>,
    pub podcasts_shelf: Vec<DynamicHomeCard>,
}

#[derive(Clone, Serialize)]
pub struct LyricsPayload {
    pub cache_key: String,
    pub is_synced: bool,
    pub lines: Vec<(f32, String)>,
    pub status: String,
}

#[derive(Clone, Serialize)]
pub struct ToastPayload {
    pub message: String,
    pub is_error: bool,
}

const EMBEDDED_CHANGELOG: &str = include_str!("../../CHANGELOG.md");

#[derive(Clone, Serialize)]
pub struct ReleaseNoteSection {
    pub version: String,
    pub header: String,
    pub lines: Vec<String>,
}

#[derive(Clone, Serialize)]
pub struct ReleaseNotesPayload {
    pub previous_version: String,
    pub current_version: String,
    pub should_prompt: bool,
    pub sections: Vec<ReleaseNoteSection>,
}

fn parse_semver_tuple(raw: &str) -> Option<(u32, u32, u32)> {
    let cleaned = raw.trim().trim_start_matches(['v', 'V']);
    let first_part = cleaned.split(|c: char| c.is_whitespace() || c == '–' || c == '-' || c == ']').next()?;
    let mut nums = first_part.split('.').filter_map(|p| p.parse::<u32>().ok());
    let major = nums.next()?;
    let minor = nums.next().unwrap_or(0);
    let patch = nums.next().unwrap_or(0);
    Some((major, minor, patch))
}

fn parse_changelog_sections(md: &str) -> Vec<ReleaseNoteSection> {
    let mut sections: Vec<ReleaseNoteSection> = Vec::new();
    let mut cur_ver = String::new();
    let mut cur_header = String::new();
    let mut cur_lines: Vec<String> = Vec::new();

    for line in md.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("## [") {
            if !cur_ver.is_empty() {
                sections.push(ReleaseNoteSection {
                    version: cur_ver.clone(),
                    header: cur_header.clone(),
                    lines: cur_lines.clone(),
                });
            }
            cur_lines.clear();
            cur_header = trimmed.trim_start_matches("## ").to_string();
            cur_ver = trimmed
                .strip_prefix("## [")
                .and_then(|rest| rest.split(']').next())
                .unwrap_or("")
                .trim()
                .trim_start_matches(['v', 'V'])
                .to_string();
            continue;
        }
        if !cur_ver.is_empty() && !trimmed.is_empty() && trimmed != "---" {
            cur_lines.push(trimmed.to_string());
        }
    }
    if !cur_ver.is_empty() {
        sections.push(ReleaseNoteSection {
            version: cur_ver,
            header: cur_header,
            lines: cur_lines,
        });
    }
    sections
}

fn cached_changelog_sections() -> &'static [ReleaseNoteSection] {
    static SECTIONS: std::sync::OnceLock<Vec<ReleaseNoteSection>> = std::sync::OnceLock::new();
    SECTIONS.get_or_init(|| parse_changelog_sections(EMBEDDED_CHANGELOG))
}

fn build_release_notes_payload(last_seen: &str, current: &str) -> ReleaseNotesPayload {
    let all_sections = cached_changelog_sections();
    let prev_trimmed = last_seen.trim().trim_start_matches(['v', 'V']);
    let cur_trimmed = current.trim().trim_start_matches(['v', 'V']);
    let should_prompt = prev_trimmed != cur_trimmed;

    let mut chosen: Vec<ReleaseNoteSection> = Vec::new();
    if let Some(prev_tuple) = parse_semver_tuple(prev_trimmed) {
        let cur_tuple = parse_semver_tuple(cur_trimmed);
        for sec in all_sections {
            if let Some(st) = parse_semver_tuple(&sec.version) {
                let newer_than_prev = st > prev_tuple;
                let not_future = cur_tuple.map(|ct| st <= ct).unwrap_or(true);
                if newer_than_prev && not_future {
                    chosen.push(sec.clone());
                }
            }
        }
    }
    if chosen.is_empty() {
        chosen = all_sections.iter().take(3).cloned().collect();
    }

    ReleaseNotesPayload {
        previous_version: prev_trimmed.to_string(),
        current_version: cur_trimmed.to_string(),
        should_prompt,
        sections: chosen,
    }
}

#[derive(Clone, Serialize, Default)]
pub struct ArtistReferenceStatus {
    pub file_path: String,
    pub artist_count: usize,
    pub collab_pair_count: usize,
    pub mapped_artist_count: usize,
    pub syncing: bool,
    pub sync_progress: String,
    pub last_synced_at: u64,
}

#[derive(Clone, Serialize, Default)]
pub struct SocialsSnapshot {
    pub instagram_connected: bool,
    pub instagram_app_id: String,
    pub instagram_redirect_uri: String,
    pub instagram_user_id: String,
    pub instagram_handle: String,
    pub instagram_display_name: String,
    pub instagram_avatar_url: String,
    pub instagram_connection_mode: String,
    pub instagram_story_style: String,
    pub instagram_include_lyric: bool,
    pub instagram_shares_count: u32,
    pub stories_dir: String,
    pub discord_connected: bool,
    pub discord_client_id: String,
    pub discord_redirect_uri: String,
    pub discord_user_id: String,
    pub discord_username: String,
    pub discord_global_name: String,
    pub discord_avatar_url: String,
    pub discord_has_bot_token: bool,
    pub discord_bot_bridge_url: String,
    pub discord_guilds: Vec<DiscordGuildSummary>,
    pub discord_active_guild_id: String,
    pub discord_active_channel_id: String,
    pub discord_active_channel_name: String,
    pub discord_bot_in_voice: bool,
    pub discord_bot_paused: bool,
    pub discord_sync_playback: bool,
    pub discord_rich_presence: bool,
    pub discord_bot_queue: Vec<DiscordQueuedTrack>,
    pub lastfm_connected: bool,
    pub lastfm_username: String,
    pub lastfm_scrobbling_enabled: bool,
    pub lastfm_has_credentials: bool,
    pub lastfm_embedded_credentials: bool,
    pub lastfm_pending_auth: bool,
    pub lastfm_pending_scrobbles_count: usize,
}

#[derive(Clone, Serialize)]
pub struct AppSnapshot {
    pub version: String,
    pub active_platform: Platform,
    pub signed_in: bool,
    pub yt_session_connected: bool,
    pub yt_oauth_configured: bool,
    pub yt_oauth_embedded: bool,
    pub connected_account: String,
    pub display_name: String,
    pub account_handle: String,
    pub connected_email: String,
    pub email_scope_consented: bool,
    pub spotify_signed_in: bool,
    pub spotify_session_connected: bool,
    pub spotify_consent_accepted: bool,
    pub spotify_account: String,
    pub spotify_user_id: String,
    pub spotify_product: String,
    pub spotify_email: String,
    pub spotify_email_consented: bool,
    pub spotify_client_id: String,
    pub spotify_playlists_count: usize,
    pub spotify_saved_tracks_count: usize,
    pub spotify_playlists: Vec<SpotifyImportedPlaylist>,
    pub spotify_liked_tracks: Vec<SpotifyTrackItem>,
    pub spotify_redirect_uri: String,
    pub onboarding_dismissed: bool,
    pub status: String,
    pub tracks: Vec<TrackItem>,
    pub playlists: Vec<YouTubePlaylistSummary>,
    pub playlist_folders: Vec<PlaylistFolder>,
    pub liked_tracks: Vec<TrackItem>,
    pub subscribed_artists: Vec<SubscribedArtist>,
    pub fresh_releases: Vec<FreshRelease>,
    pub selected_playlist_id: Option<String>,
    pub current_idx: usize,
    pub is_playing: bool,
    pub position_sec: f32,
    pub shuffle: bool,
    pub repeat_one: bool,
    pub volume: f32,
    pub theme_mode: ThemeMode,
    pub stage_effect: StageEffect,
    pub ui_skin: UiSkin,
    pub lyric_glow: bool,
    pub lyric_font_size: f32,
    pub ui_font: String,
    pub weather_region: String,
    pub show_stage_playback_bar: bool,
    pub show_stage_queue_history: bool,
    pub debug_logging: bool,
    pub remember_platform: bool,
    pub apply_theme_to_launcher: bool,
    pub fullscreen_mode: bool,
    pub experience_level: ExperienceLevel,
    pub experience_onboarding_done: bool,
    pub learned_guide_terms: Vec<String>,
    pub custom_scrub_color: String,
    pub has_github_token: bool,
    pub taste_seeds: Vec<String>,
    pub taste_onboarding_done: bool,
    pub playlist_import_onboarding_done: bool,
    pub pending_import_batches: Vec<PendingPlaylistBatch>,
    pub radio_label: String,
    pub recent_searches: Vec<String>,
    pub update_info: Option<updater::UpdateInfo>,
    pub update_checking: bool,
    pub update_in_progress: bool,
    pub update_progress_pct: u8,
    pub update_progress_msg: String,
    pub update_error: String,
    pub release_notes: ReleaseNotesPayload,
    pub scrobbles: Vec<ScrobbleEntry>,
    pub total_scrobbles_count: usize,
    pub unlocked_achievements: HashMap<String, u64>,
    pub playlists_created_count: u32,
    pub lyrics_stage_opens: u32,
    pub cabin_visits_triggered: u32,
    pub abyssal_treasures_found: u32,
    pub providers: Vec<ProviderSummary>,
    pub home: DynamicHomeData,
    pub lyrics: LyricsPayload,
    pub artist_reference: ArtistReferenceStatus,
    pub socials: SocialsSnapshot,
}

#[derive(Deserialize)]
pub struct SettingsPatch {
    pub theme_mode: Option<ThemeMode>,
    pub stage_effect: Option<StageEffect>,
    pub ui_skin: Option<UiSkin>,
    pub lyric_glow: Option<bool>,
    pub lyric_font_size: Option<f32>,
    pub ui_font: Option<String>,
    pub weather_region: Option<String>,
    pub display_name: Option<String>,
    pub show_stage_playback_bar: Option<bool>,
    pub show_stage_queue_history: Option<bool>,
    pub onboarding_dismissed: Option<bool>,
    pub debug_logging: Option<bool>,
    pub remember_platform: Option<bool>,
    pub apply_theme_to_launcher: Option<bool>,
    pub fullscreen_mode: Option<bool>,
    pub experience_level: Option<ExperienceLevel>,
    pub experience_onboarding_done: Option<bool>,
    pub learned_guide_terms: Option<Vec<String>>,
    pub custom_scrub_color: Option<String>,
    pub github_token: Option<String>,
}

struct BackendState {
    store: FreqProfileStore,
    player: YouTubePlayerBridge,
    active_platform: Platform,
    tracks: Vec<TrackItem>,
    playlists: Vec<YouTubePlaylistSummary>,
    liked_tracks: Vec<TrackItem>,
    playlist_tracks: Vec<TrackItem>,
    discovered_tracks: Vec<TrackItem>,
    user_selected_track: bool,
    subscribed_artists: Vec<SubscribedArtist>,
    fresh_releases: Vec<FreshRelease>,
    selected_playlist_id: Option<String>,
    current_idx: usize,
    is_playing: bool,
    video_audio_active: bool,
    loaded_native_video_id: String,
    position_sec: f32,
    listened_sec: f32,
    scrobbled_this_track: bool,
    shuffle: bool,
    repeat_one: bool,
    pre_mute_volume: f32,
    status: String,
    lyrics_cache: HashMap<String, (bool, String, Vec<(f32, String)>)>,
    played_session_track_sigs: HashSet<String>,
    lyrics_is_synced: bool,
    lyrics_status: String,
    lyrics_fetched_key: String,
    lyrics_fetched_duration: u32,
    radio_mode: bool,
    radio_seed_label: String,
    radio_mood_context: String,
    radio_fetching: bool,
    update_info: Option<updater::UpdateInfo>,
    update_checking: bool,
    update_in_progress: bool,
    update_progress_pct: u8,
    update_progress_msg: String,
    update_error: String,
    search_cache: HashMap<String, (u64, SearchDropdownResult)>,
    weather_cache: Option<(String, u64, LocalWeather)>,
    graph_fetching_artists: HashSet<String>,
    last_media_action: HashMap<String, Instant>,
    artist_ref_syncing: bool,
    artist_ref_sync_progress: String,
    artist_ref_bg_running: bool,
}

type SharedState = Arc<Mutex<BackendState>>;

impl BackendState {
    fn is_signed_in(&self) -> bool {
        !self.store.yt_auth.access_token.is_empty() || !self.store.yt_auth.refresh_token.is_empty()
    }

    fn is_spotify_signed_in(&self) -> bool {
        self.store.spotify_auth.session_connected
            || !self.store.spotify_auth.access_token.is_empty()
            || !self.store.spotify_auth.refresh_token.is_empty()
    }

    fn current_track(&self) -> TrackItem {
        if self.tracks.is_empty() {
            return TrackItem {
                id: String::new(),
                video_id: String::new(),
                title: String::new(),
                artist: String::new(),
                album: String::new(),
                genre: String::new(),
                thumbnail_url: String::new(),
                duration_sec: 0,
                lyrics: Vec::new(),
            };
        }
        self.tracks[self.current_idx % self.tracks.len()].clone()
    }

    fn current_lyrics_key(&self) -> String {
        let t = self.current_track();
        if !t.video_id.trim().is_empty() {
            t.video_id.trim().to_string()
        } else {
            format!("{}::{}", t.artist.trim(), t.title.trim())
        }
    }

    fn diverse_home_tracks(&self, max_per_artist: usize, limit: usize) -> Vec<TrackItem> {
        let mut out: Vec<TrackItem> = Vec::new();
        let mut seen_ids: HashSet<String> = HashSet::new();
        let mut artist_counts: HashMap<String, usize> = HashMap::new();
        let cutoff_36h = now_unix_secs().saturating_sub(36 * 3600);

        // 1. Prioritize tracks actually listened to within the last 36 hours
        for s in self.store.scrobbles.iter().rev().take(120) {
            if out.len() >= limit {
                break;
            }
            if s.timestamp < cutoff_36h {
                continue;
            }
            let key = if !s.video_id.trim().is_empty() {
                s.video_id.trim().to_lowercase()
            } else {
                format!("{}::{}", s.title.to_lowercase(), s.artist.to_lowercase())
            };
            if !seen_ids.insert(key) {
                continue;
            }
            let a_key = s.artist.trim().to_lowercase();
            let c = artist_counts.entry(a_key).or_insert(0);
            if *c >= max_per_artist {
                continue;
            }
            *c += 1;
            out.push(TrackItem {
                id: s.video_id.clone(),
                video_id: s.video_id.clone(),
                title: s.title.clone(),
                artist: s.artist.clone(),
                album: s.album.clone(),
                genre: s.genres.first().cloned().unwrap_or_default(),
                thumbnail_url: upgrade_artwork_url(&s.thumbnail_url, &s.video_id),
                duration_sec: 210,
                lyrics: Vec::new(),
            });
        }

        // If the user has an active last-36h listening session (>= 3 tracks), keep Listen Again authentic to it
        if out.len() >= 3 {
            return out;
        }

        // 2. Fallback for fresh sessions without 36h history yet
        for t in &self.liked_tracks {
            if out.len() >= limit {
                break;
            }
            let key = if !t.video_id.trim().is_empty() {
                t.video_id.trim().to_lowercase()
            } else {
                format!("{}::{}", t.title.to_lowercase(), t.artist.to_lowercase())
            };
            if !seen_ids.insert(key) {
                continue;
            }
            let a_key = t.artist.trim().to_lowercase();
            let c = artist_counts.entry(a_key).or_insert(0);
            if *c >= max_per_artist {
                continue;
            }
            *c += 1;
            let mut tc = t.clone();
            tc.thumbnail_url = upgrade_artwork_url(&tc.thumbnail_url, &tc.video_id);
            out.push(tc);
        }

        if out.len() < limit {
            for t in &self.tracks {
                if out.len() >= limit {
                    break;
                }
                let key = if !t.video_id.trim().is_empty() {
                    t.video_id.trim().to_lowercase()
                } else {
                    format!("{}::{}", t.title.to_lowercase(), t.artist.to_lowercase())
                };
                if !seen_ids.insert(key) {
                    continue;
                }
                let mut tc = t.clone();
                tc.thumbnail_url = upgrade_artwork_url(&tc.thumbnail_url, &tc.video_id);
                out.push(tc);
            }
        }
        out
    }

    fn artist_thumb_lookup(&self, artist: &str) -> String {
        let low = artist.trim().to_lowercase();
        if low.is_empty() {
            return String::new();
        }
        // 1. Match subscribed channels for this specific artist
        for a in &self.subscribed_artists {
            let an = a.name.trim().to_lowercase();
            if !an.is_empty() && (an == low || an.contains(&low) || low.contains(&an)) && !a.thumbnail_url.trim().is_empty() {
                return upgrade_artwork_url(&a.thumbnail_url, "");
            }
        }
        // 2. Match tracks in active queue, liked music, playlist tracks, or discovered tracks
        for t in self.tracks
            .iter()
            .chain(self.liked_tracks.iter())
            .chain(self.playlist_tracks.iter())
            .chain(self.discovered_tracks.iter())
        {
            let ta = clean_artist_name(&t.artist).to_lowercase();
            if !ta.is_empty() && (ta == low || ta.contains(&low) || low.contains(&ta)) {
                let u = upgrade_artwork_url(&t.thumbnail_url, &t.video_id);
                if !u.is_empty() {
                    return u;
                }
            }
        }
        // 3. Match scrobbles for THIS specific artist only (never grab an unrelated artist's cover)
        for s in self.store.scrobbles.iter().rev() {
            let sa = clean_artist_name(&s.artist).to_lowercase();
            if !sa.is_empty() && (sa == low || sa.contains(&low) || low.contains(&sa)) {
                let u = upgrade_artwork_url(&s.thumbnail_url, &s.video_id);
                if !u.is_empty() {
                    return u;
                }
            }
        }
        String::new()
    }

    fn similar_artists_for_style(seed_artist: &str, genres: &[String]) -> Vec<&'static str> {
        let a_low = seed_artist.to_lowercase();
        let g_joined = genres.join(" ").to_lowercase();
        if a_low.contains("midnight") || a_low.contains("fm-84") || a_low.contains("gunship") || g_joined.contains("synth") {
            return vec!["FM-84", "GUNSHIP", "Timecop1983", "Kavinsky", "Kalax", "Perturbator"];
        }
        if a_low.contains("emmure") || a_low.contains("structures") || a_low.contains("acacia strain") || g_joined.contains("metal") || g_joined.contains("core") {
            return vec!["After the Burial", "Whitechapel", "Veil of Maya", "Kublai Khan TX", "Counterparts", "Fit For An Autopsy"];
        }
        if a_low.contains("pharoe") || a_low.contains("outkast") || a_low.contains("ludacris") || a_low.contains("jay-z") || g_joined.contains("hip") || g_joined.contains("rap") {
            return vec!["MF DOOM", "Black Thought", "Freddie Gibbs", "JID", "Mos Def", "Gang Starr"];
        }
        if a_low.contains("magdalena bay") || g_joined.contains("indie") || g_joined.contains("pop") {
            return vec!["Caroline Polachek", "Beach House", "Chairlift", "Japanese Breakfast", "Men I Trust", "Clairo"];
        }
        vec!["Tycho", "Bonobo", "Tame Impala", "Khruangbin", "Kaytranada", "Four Tet"]
    }

    fn artist_reference_status(&self) -> ArtistReferenceStatus {
        let file_path = FreqProfileStore::artist_list_path()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| "artists.txt".to_string());
        let mapped_artist_count = self
            .store
            .artist_graphs
            .values()
            .filter(|g| !g.related_artists.is_empty() || !g.affiliated_artists.is_empty())
            .count();
        ArtistReferenceStatus {
            file_path,
            artist_count: self.store.library_artists.len(),
            collab_pair_count: self.store.collab_pair_count(),
            mapped_artist_count,
            syncing: self.artist_ref_syncing,
            sync_progress: self.artist_ref_sync_progress.clone(),
            last_synced_at: self.store.artist_reference_last_synced,
        }
    }

    fn display_name_for_canonical_key(&self, key: &str) -> String {
        if let Some(found) = self
            .store
            .library_artists
            .iter()
            .find(|a| FreqProfileStore::artist_canonical_key(a) == key)
        {
            return found.clone();
        }
        if let Some(g) = self.store.artist_graphs.get(key) {
            if !g.artist.trim().is_empty() {
                return g.artist.clone();
            }
        }
        // Title-case fallback for canonical key
        key.split_whitespace()
            .map(|w| {
                let mut chars = w.chars();
                match chars.next() {
                    Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                    None => String::new(),
                }
            })
            .collect::<Vec<_>>()
            .join(" ")
    }

    /// Returns artists who have collaborated with `seed_artist` in the user's playlists/library,
    /// sorted by collaboration frequency descending.
    fn collaborators_for(&self, seed_artist: &str) -> Vec<(String, u32)> {
        let key = FreqProfileStore::artist_canonical_key(seed_artist);
        if key.is_empty() {
            return Vec::new();
        }
        let Some(mates) = self.store.artist_collaborations.get(&key) else {
            return Vec::new();
        };
        let mut ranked: Vec<(String, u32)> = mates
            .iter()
            .filter(|(k, c)| *k != &key && **c > 0)
            .map(|(k, c)| (self.display_name_for_canonical_key(k), *c))
            .collect();
        ranked.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        ranked
    }

    /// Parses individual artists & collaboration pairs from tracks into the deduplicated
    /// local artist reference list and bidirectional collaboration graph.
    fn ingest_tracks_for_artist_ref(&mut self, tracks: &[TrackItem]) -> bool {
        let mut artists_buf: Vec<String> = Vec::new();
        let mut collab_changed = false;
        for t in tracks {
            let parts = split_artist_collaborators(&t.artist);
            if parts.is_empty() {
                continue;
            }
            for p in &parts {
                artists_buf.push(p.clone());
            }
            if parts.len() >= 2 {
                for i in 0..parts.len() {
                    for j in (i + 1)..parts.len() {
                        if self.store.record_artist_collaboration(&parts[i], &parts[j]) {
                            collab_changed = true;
                        }
                    }
                }
            }
        }
        let list_changed = self.store.merge_library_artists(&artists_buf);
        if list_changed {
            let _ = self.store.write_artist_reference_file();
        }
        list_changed || collab_changed
    }

    fn active_artist_graph(&self) -> Option<&CachedArtistGraph> {
        let key = clean_artist_name(&self.current_track().artist).to_lowercase();
        if key.is_empty() {
            return None;
        }
        self.store.artist_graphs.get(&key)
    }

    /// Returns strictly deduplicated peer artists for `seed_artist`:
    /// `(artist_name, is_affiliated, via_collaborator_opt)`.
    /// When `seed_artist` has collaborated with other artists in the user's library,
    /// expands the genre cloud to weave in associated artists from BOTH collaborators'
    /// Last.fm / ListenBrainz / Deezer graphs with zero duplicates.
    fn graph_peers_for(&self, seed_artist: &str) -> Vec<(String, bool, Option<String>)> {
        let seed_key = FreqProfileStore::artist_canonical_key(seed_artist);
        if seed_key.is_empty() {
            return Vec::new();
        }

        let mut seen: HashSet<String> = HashSet::new();
        seen.insert(seed_key.clone());

        let mut primary_peers: Vec<(String, bool, Option<String>)> = Vec::new();
        if let Some(graph) = self.store.artist_graphs.get(&seed_key) {
            let aff_set: HashSet<String> = graph
                .affiliated_artists
                .iter()
                .map(|a| FreqProfileStore::artist_canonical_key(a))
                .filter(|k| !k.is_empty())
                .collect();
            for a in &graph.related_artists {
                let ak = FreqProfileStore::artist_canonical_key(a);
                if !ak.is_empty() && seen.insert(ak.clone()) {
                    primary_peers.push((
                        FreqProfileStore::normalize_artist_ref_name(a),
                        aff_set.contains(&ak),
                        None,
                    ));
                }
            }
            for a in &graph.affiliated_artists {
                let ak = FreqProfileStore::artist_canonical_key(a);
                if !ak.is_empty() && seen.insert(ak) {
                    primary_peers.push((
                        FreqProfileStore::normalize_artist_ref_name(a),
                        true,
                        None,
                    ));
                }
            }
        }

        // Collaboration Genre Cloud Expansion:
        // If `seed_artist` collaborated with artists in the user's playlists, draw in
        // associated artists from those collaborators' graphs too, prioritizing artists
        // that bridge multiple collaborators or heavy collaboration pairs.
        let collabs = self.collaborators_for(seed_artist);
        let mut collab_scores: HashMap<String, (String, i32, bool, String)> = HashMap::new();
        for (collab_name, collab_weight) in collabs.iter().take(4) {
            let ck = FreqProfileStore::artist_canonical_key(collab_name);
            if ck.is_empty() || ck == seed_key {
                continue;
            }
            // Don't recommend the collaborator itself as a "new" bridged peer if already known,
            // instead pull the collaborator's own associated artists to widen the genre cloud.
            seen.insert(ck.clone());
            if let Some(cgraph) = self.store.artist_graphs.get(&ck) {
                let weight_bonus = (*collab_weight as i32).min(5) * 4;
                for (idx, peer) in cgraph.related_artists.iter().take(10).enumerate() {
                    let pk = FreqProfileStore::artist_canonical_key(peer);
                    if pk.is_empty() || seen.contains(&pk) {
                        continue;
                    }
                    let pts = (14 - (idx as i32).min(10)) + weight_bonus;
                    let entry = collab_scores.entry(pk).or_insert_with(|| {
                        (
                            FreqProfileStore::normalize_artist_ref_name(peer),
                            0,
                            false,
                            collab_name.clone(),
                        )
                    });
                    entry.1 += pts;
                }
                for (idx, peer) in cgraph.affiliated_artists.iter().take(6).enumerate() {
                    let pk = FreqProfileStore::artist_canonical_key(peer);
                    if pk.is_empty() || seen.contains(&pk) {
                        continue;
                    }
                    let pts = (12 - (idx as i32).min(8)) + weight_bonus;
                    let entry = collab_scores.entry(pk).or_insert_with(|| {
                        (
                            FreqProfileStore::normalize_artist_ref_name(peer),
                            0,
                            true,
                            collab_name.clone(),
                        )
                    });
                    entry.1 += pts;
                    entry.2 = true;
                }
            }
        }

        let mut collab_peers: Vec<(String, i32, bool, String)> = collab_scores.into_values().collect();
        collab_peers.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

        // Interleave primary scene peers with collaboration genre-cloud picks for a diverse yet curated shelf
        let mut out: Vec<(String, bool, Option<String>)> = Vec::new();
        let mut p_iter = primary_peers.into_iter();
        let mut c_iter = collab_peers.into_iter();
        while out.len() < 12 {
            let mut pushed = false;
            for _ in 0..2 {
                if let Some(item) = p_iter.next() {
                    out.push(item);
                    pushed = true;
                    if out.len() >= 12 {
                        break;
                    }
                }
            }
            if out.len() < 12 {
                if let Some((cname, _score, is_aff, via)) = c_iter.next() {
                    let ck = FreqProfileStore::artist_canonical_key(&cname);
                    if !ck.is_empty() && seen.insert(ck) {
                        out.push((cname, is_aff, Some(via)));
                        pushed = true;
                    }
                }
            }
            if !pushed {
                break;
            }
        }
        out
    }

    fn build_quick_picks_buffet(&self, exclude_keys: &HashSet<String>, limit: usize) -> Vec<TrackItem> {
        let mut out: Vec<TrackItem> = Vec::new();
        let mut seen: HashSet<String> = exclude_keys.clone();
        for d in &self.store.disliked_video_ids {
            seen.insert(d.trim().to_lowercase());
        }
        let mut artists: HashSet<String> = HashSet::new();

        fn try_push_unique(
            out: &mut Vec<TrackItem>,
            seen: &mut HashSet<String>,
            artists: &mut HashSet<String>,
            t: &TrackItem,
        ) -> bool {
            let k = if !t.video_id.trim().is_empty() {
                t.video_id.trim().to_lowercase()
            } else {
                format!("{}::{}", t.title.to_lowercase(), t.artist.to_lowercase())
            };
            let a = t.artist.trim().to_lowercase();
            if seen.contains(&k) || (!a.is_empty() && artists.contains(&a)) {
                return false;
            }
            seen.insert(k);
            if !a.is_empty() {
                artists.insert(a);
            }
            let mut tc = t.clone();
            tc.thumbnail_url = upgrade_artwork_url(&tc.thumbnail_url, &tc.video_id);
            out.push(tc);
            true
        }

        // Prioritize verified peer & affiliated artist tracks for the currently playing artist!
        if let Some(graph) = self.active_artist_graph() {
            for gt in graph.youtube_verified_tracks.iter().take(4) {
                if out.len() >= limit {
                    break;
                }
                try_push_unique(&mut out, &mut seen, &mut artists, gt);
            }
        }

        let mut favorites: Vec<&TrackItem> = Vec::new();
        for t in self.playlist_tracks.iter().chain(self.liked_tracks.iter()) {
            favorites.push(t);
        }
        let max_len = self.discovered_tracks.len().max(favorites.len());
        for i in 0..max_len {
            if out.len() >= limit {
                break;
            }
            if let Some(dt) = self.discovered_tracks.get(i) {
                try_push_unique(&mut out, &mut seen, &mut artists, dt);
            }
            if out.len() >= limit {
                break;
            }
            if let Some(ft) = favorites.get(i) {
                try_push_unique(&mut out, &mut seen, &mut artists, ft);
            }
        }
        if out.len() < limit {
            for t in self.tracks.iter().chain(self.liked_tracks.iter()) {
                if out.len() >= limit {
                    break;
                }
                try_push_unique(&mut out, &mut seen, &mut artists, t);
            }
        }
        out
    }

    fn collect_artwork_pool(&self) -> Vec<String> {
        let mut pool: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        fn push_art(pool: &mut Vec<String>, seen: &mut HashSet<String>, raw: &str, vid: &str) {
            let u = upgrade_artwork_url(raw, vid);
            let trimmed = u.trim();
            if !trimmed.is_empty() && seen.insert(trimmed.to_string()) {
                pool.push(trimmed.to_string());
            }
        }

        for t in &self.discovered_tracks {
            push_art(&mut pool, &mut seen, &t.thumbnail_url, &t.video_id);
        }
        for t in &self.playlist_tracks {
            push_art(&mut pool, &mut seen, &t.thumbnail_url, &t.video_id);
        }
        for t in &self.liked_tracks {
            push_art(&mut pool, &mut seen, &t.thumbnail_url, &t.video_id);
        }
        for s in self.store.scrobbles.iter().rev().take(40) {
            push_art(&mut pool, &mut seen, &s.thumbnail_url, &s.video_id);
        }
        for a in &self.subscribed_artists {
            let u = a.thumbnail_url.trim();
            if !u.is_empty() && seen.insert(u.to_string()) {
                pool.push(u.to_string());
            }
        }
        for cp in &self.store.cached_buffet.community_playlists {
            let u = cp.thumbnail_url.trim();
            if !u.is_empty() && seen.insert(u.to_string()) {
                pool.push(u.to_string());
            }
        }
        pool
    }

    fn normalize_genre_label(raw: &str) -> String {
        let mut s = raw.trim().to_lowercase();
        for suffix in [" genre mix", " mix", " radio", " essentials"] {
            if let Some(stripped) = s.strip_suffix(suffix) {
                s = stripped.trim().to_string();
            }
        }
        s
    }

    fn genre_tag_matches_strict(tag: &str, target_low: &str, target_family: Option<&str>) -> bool {
        let g_low = tag.trim().to_lowercase();
        if g_low.is_empty() || target_low.is_empty() {
            return false;
        }
        // Prevent cross-family collisions like "hardcore hip hop" matching "hardcore"
        if let Some(tf) = target_family {
            if let Some(gf) = genre_family_for_label(&g_low) {
                if gf != tf {
                    return false;
                }
            }
        }
        if g_low == target_low {
            return true;
        }
        let padded_g = format!(" {g_low} ");
        let padded_t = format!(" {target_low} ");
        if padded_g.contains(&padded_t) {
            return true;
        }
        // Handle punctuation-separated subgenre variants like "post-punk" vs "punk" or "death-metal"
        let tokens_g: Vec<&str> = g_low
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .collect();
        let tokens_t: Vec<&str> = target_low
            .split(|c: char| !c.is_alphanumeric())
            .filter(|w| !w.is_empty())
            .collect();
        if !tokens_t.is_empty() && tokens_g.len() >= tokens_t.len() {
            for win in tokens_g.windows(tokens_t.len()) {
                if win == tokens_t.as_slice() {
                    return true;
                }
            }
        }
        false
    }

    fn artist_known_genres(&self, artist_raw: &str) -> Vec<String> {
        let clean = clean_artist_name(artist_raw);
        let key = clean.to_lowercase();
        if key.is_empty() {
            return Vec::new();
        }
        let mut out: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();
        let mut push_g = |g: &str| {
            let gt = g.trim();
            if gt.is_empty()
                || gt.eq_ignore_ascii_case("YouTube Music")
                || gt.eq_ignore_ascii_case("Music")
                || gt.eq_ignore_ascii_case("Unknown")
            {
                return;
            }
            if seen.insert(gt.to_lowercase()) {
                out.push(gt.to_string());
            }
        };

        if let Some(graph) = self.store.artist_graphs.get(&key) {
            for g in &graph.genres {
                push_g(g);
            }
        }
        for s in self.store.scrobbles.iter().rev().take(250) {
            if clean_artist_name(&s.artist).eq_ignore_ascii_case(&clean) {
                for g in &s.genres {
                    push_g(g);
                }
            }
        }
        for a in &self.subscribed_artists {
            if clean_artist_name(&a.name).eq_ignore_ascii_case(&clean) {
                push_g(&a.genre);
            }
        }
        for t in self
            .discovered_tracks
            .iter()
            .chain(self.playlist_tracks.iter())
            .chain(self.liked_tracks.iter())
        {
            if clean_artist_name(&t.artist).eq_ignore_ascii_case(&clean) {
                push_g(&t.genre);
            }
        }
        out
    }

    fn artist_has_conflicting_family(
        genres: &[String],
        target_low: &str,
        target_family: Option<&str>,
    ) -> bool {
        let Some(tf) = target_family else {
            return false;
        };
        if genres
            .iter()
            .any(|g| Self::genre_tag_matches_strict(g, target_low, Some(tf)))
        {
            return false;
        }
        let mut has_target_fam = false;
        let mut has_other_fam = false;
        let mut primary_fam: Option<&str> = None;
        for g in genres {
            if let Some(gf) = genre_family_for_label(g) {
                if primary_fam.is_none() {
                    primary_fam = Some(gf);
                }
                if gf == tf {
                    has_target_fam = true;
                } else {
                    has_other_fam = true;
                }
            }
        }
        // Strictly block primary hip-hop/podcast/pop artists from metal/rock mixes (and vice versa)
        if let Some(pf) = primary_fam {
            if pf != tf && (pf == "hiphop" || pf == "podcast" || tf == "hiphop" || tf == "podcast") {
                return true;
            }
        }
        has_other_fam && !has_target_fam
    }

    fn expand_genre_artists_recursive(
        &self,
        target_low: &str,
        target_family: Option<&str>,
        frontier: &HashSet<String>,
        visited: &mut HashSet<String>,
        depth: usize,
        max_depth: usize,
    ) {
        if depth >= max_depth || frontier.is_empty() {
            return;
        }
        let mut next_frontier: HashSet<String> = HashSet::new();
        for artist_key in frontier {
            // Forward links from this artist's cached MusicBrainz/ListenBrainz graph
            if let Some(graph) = self.store.artist_graphs.get(artist_key) {
                let graph_conflict = Self::artist_has_conflicting_family(
                    &graph.genres,
                    target_low,
                    target_family,
                );
                if !graph_conflict {
                    for peer in graph
                        .affiliated_artists
                        .iter()
                        .chain(graph.related_artists.iter())
                    {
                        let p_clean = clean_artist_name(peer);
                        let p_key = p_clean.to_lowercase();
                        if p_key.is_empty() || visited.contains(&p_key) {
                            continue;
                        }
                        let p_genres = self.artist_known_genres(&p_clean);
                        if !Self::artist_has_conflicting_family(
                            &p_genres,
                            target_low,
                            target_family,
                        ) {
                            visited.insert(p_key.clone());
                            next_frontier.insert(p_key);
                        }
                    }
                }
            }
            // Reverse links: other cached graphs pointing to this verified artist
            for (g_key, graph) in &self.store.artist_graphs {
                if visited.contains(g_key) {
                    continue;
                }
                let links_to_artist = graph
                    .affiliated_artists
                    .iter()
                    .chain(graph.related_artists.iter())
                    .any(|p| clean_artist_name(p).to_lowercase() == *artist_key);
                if !links_to_artist {
                    continue;
                }
                if !Self::artist_has_conflicting_family(
                    &graph.genres,
                    target_low,
                    target_family,
                ) {
                    visited.insert(g_key.clone());
                    next_frontier.insert(g_key.clone());
                }
            }
        }
        self.expand_genre_artists_recursive(
            target_low,
            target_family,
            &next_frontier,
            visited,
            depth + 1,
            max_depth,
        );
    }

    /// Strictly collects artwork ONLY from artists verified to belong to `genre_label`
    /// (Tier 3 exact/subgenre -> Tier 2 recursive MusicBrainz/ListenBrainz scene peers ->
    /// Tier 1 same genre family with zero cross-genre bleed). Never falls back to unrelated genres.
    fn collect_genre_artwork_pool(&self, genre_label: &str) -> Vec<String> {
        let target_low = Self::normalize_genre_label(genre_label);
        if target_low.is_empty() {
            return Vec::new();
        }
        let target_family = genre_family_for_label(&target_low);

        // Step 1: Seed exact/subgenre-verified artists across scrobbles, artist graphs & library
        let mut direct_artists: HashSet<String> = HashSet::new();
        for (g_key, graph) in &self.store.artist_graphs {
            if graph
                .genres
                .iter()
                .any(|g| Self::genre_tag_matches_strict(g, &target_low, target_family))
            {
                direct_artists.insert(g_key.clone());
            }
        }
        for s in self.store.scrobbles.iter().rev().take(250) {
            let a_clean = clean_artist_name(&s.artist);
            let a_key = a_clean.to_lowercase();
            if a_key.is_empty() {
                continue;
            }
            if s.genres
                .iter()
                .any(|g| Self::genre_tag_matches_strict(g, &target_low, target_family))
            {
                direct_artists.insert(a_key);
            }
        }
        for a in &self.subscribed_artists {
            let a_clean = clean_artist_name(&a.name);
            let a_key = a_clean.to_lowercase();
            if !a_key.is_empty()
                && Self::genre_tag_matches_strict(&a.genre, &target_low, target_family)
            {
                direct_artists.insert(a_key);
            }
        }

        // Step 2: Recursively expand verified scene peers through cached artist graphs (depth 2)
        let mut recursive_peers = direct_artists.clone();
        self.expand_genre_artists_recursive(
            &target_low,
            target_family,
            &direct_artists,
            &mut recursive_peers,
            0,
            2,
        );

        // Step 3: Score every artwork candidate strictly by artist genre match tier
        let mut tier3: Vec<(String, String)> = Vec::new(); // Direct exact/subgenre match
        let mut tier2: Vec<(String, String)> = Vec::new(); // Recursive scene peer
        let mut tier1: Vec<(String, String)> = Vec::new(); // Same genre family (no conflict)

        let classify_and_push = |artist_raw: &str,
                                 explicit_genres: &[String],
                                 raw_url: &str,
                                 vid: &str,
                                 tier3: &mut Vec<(String, String)>,
                                 tier2: &mut Vec<(String, String)>,
                                 tier1: &mut Vec<(String, String)>| {
            let url = if vid.is_empty() {
                raw_url.trim().to_string()
            } else {
                upgrade_artwork_url(raw_url, vid)
            };
            if url.trim().is_empty() {
                return;
            }
            let a_clean = clean_artist_name(artist_raw);
            let a_key = a_clean.to_lowercase();
            if a_key.is_empty() {
                return;
            }

            let mut combined = self.artist_known_genres(&a_clean);
            for eg in explicit_genres {
                let t = eg.trim();
                if !t.is_empty() && !combined.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                    combined.push(t.to_string());
                }
            }

            if Self::artist_has_conflicting_family(&combined, &target_low, target_family) {
                return;
            }

            let is_direct = direct_artists.contains(&a_key)
                || combined
                    .iter()
                    .any(|g| Self::genre_tag_matches_strict(g, &target_low, target_family));
            if is_direct {
                tier3.push((a_key, url));
                return;
            }

            if recursive_peers.contains(&a_key) {
                tier2.push((a_key, url));
                return;
            }

            if let Some(tf) = target_family {
                let same_family = combined
                    .iter()
                    .any(|g| genre_family_for_label(g) == Some(tf));
                if same_family {
                    tier1.push((a_key, url));
                }
            }
        };

        for s in self.store.scrobbles.iter().rev().take(250) {
            classify_and_push(
                &s.artist,
                &s.genres,
                &s.thumbnail_url,
                &s.video_id,
                &mut tier3,
                &mut tier2,
                &mut tier1,
            );
        }
        for graph in self.store.artist_graphs.values() {
            for t in &graph.youtube_verified_tracks {
                let explicit = if t.genre.trim().is_empty() {
                    graph.genres.clone()
                } else {
                    vec![t.genre.clone()]
                };
                classify_and_push(
                    &t.artist,
                    &explicit,
                    &t.thumbnail_url,
                    &t.video_id,
                    &mut tier3,
                    &mut tier2,
                    &mut tier1,
                );
            }
        }
        for t in self
            .discovered_tracks
            .iter()
            .chain(self.playlist_tracks.iter())
            .chain(self.liked_tracks.iter())
        {
            let explicit = if t.genre.trim().is_empty() {
                Vec::new()
            } else {
                vec![t.genre.clone()]
            };
            classify_and_push(
                &t.artist,
                &explicit,
                &t.thumbnail_url,
                &t.video_id,
                &mut tier3,
                &mut tier2,
                &mut tier1,
            );
        }
        for a in &self.subscribed_artists {
            let explicit = if a.genre.trim().is_empty() {
                Vec::new()
            } else {
                vec![a.genre.clone()]
            };
            classify_and_push(
                &a.name,
                &explicit,
                &a.thumbnail_url,
                "",
                &mut tier3,
                &mut tier2,
                &mut tier1,
            );
        }

        // Step 4: Prioritize distinct artists first across Tier 3 -> Tier 2 -> Tier 1
        let mut out: Vec<String> = Vec::new();
        let mut seen_urls: HashSet<String> = HashSet::new();
        let mut seen_artists: HashSet<String> = HashSet::new();

        // Pass A: 1 unique artwork per distinct verified artist
        for bucket in [&tier3, &tier2, &tier1] {
            for (artist_key, url) in bucket {
                if seen_artists.contains(artist_key) || seen_urls.contains(url) {
                    continue;
                }
                seen_artists.insert(artist_key.clone());
                seen_urls.insert(url.clone());
                out.push(url.clone());
                if out.len() >= 12 {
                    return out;
                }
            }
        }
        // Pass B: If fewer than 4 distinct artists exist in this genre, fill remaining collage slots
        // ONLY with additional distinct album/track artworks from those same verified artists.
        if out.len() < 4 {
            for bucket in [&tier3, &tier2, &tier1] {
                for (_artist_key, url) in bucket {
                    if seen_urls.insert(url.clone()) {
                        out.push(url.clone());
                        if out.len() >= 4 {
                            return out;
                        }
                    }
                }
            }
        }
        out
    }

    fn collect_artist_artwork_pool(&self, artist_raw: &str) -> Vec<String> {
        let clean = clean_artist_name(artist_raw);
        let key = clean.to_lowercase();
        if key.is_empty() {
            return Vec::new();
        }
        let mut allowed_artists: HashSet<String> = HashSet::new();
        allowed_artists.insert(key.clone());
        let seed_genres = self.artist_known_genres(&clean);
        let seed_family = seed_genres
            .iter()
            .find_map(|g| genre_family_for_label(g));
        if let Some(graph) = self.store.artist_graphs.get(&key) {
            for peer in graph
                .affiliated_artists
                .iter()
                .chain(graph.related_artists.iter())
            {
                let p_clean = clean_artist_name(peer);
                let p_key = p_clean.to_lowercase();
                if p_key.is_empty() {
                    continue;
                }
                let p_genres = self.artist_known_genres(&p_clean);
                if !Self::artist_has_conflicting_family(&p_genres, "", seed_family) {
                    allowed_artists.insert(p_key);
                }
            }
        }

        let mut primary_urls: Vec<String> = Vec::new();
        let mut peer_urls: Vec<String> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        let mut push_if_allowed = |a_raw: &str, raw_url: &str, vid: &str| {
            let a_key = clean_artist_name(a_raw).to_lowercase();
            if !allowed_artists.contains(&a_key) {
                return;
            }
            let u = if vid.is_empty() {
                raw_url.trim().to_string()
            } else {
                upgrade_artwork_url(raw_url, vid)
            };
            if u.trim().is_empty() || !seen.insert(u.clone()) {
                return;
            }
            if a_key == key {
                primary_urls.push(u);
            } else {
                peer_urls.push(u);
            }
        };

        for s in self.store.scrobbles.iter().rev().take(200) {
            push_if_allowed(&s.artist, &s.thumbnail_url, &s.video_id);
        }
        if let Some(graph) = self.store.artist_graphs.get(&key) {
            for t in &graph.youtube_verified_tracks {
                push_if_allowed(&t.artist, &t.thumbnail_url, &t.video_id);
            }
        }
        for t in self
            .discovered_tracks
            .iter()
            .chain(self.playlist_tracks.iter())
            .chain(self.liked_tracks.iter())
        {
            push_if_allowed(&t.artist, &t.thumbnail_url, &t.video_id);
        }
        for a in &self.subscribed_artists {
            push_if_allowed(&a.name, &a.thumbnail_url, "");
        }

        primary_urls.extend(peer_urls);
        primary_urls
    }

    fn apply_verified_art_to_card(card: &mut DynamicHomeCard, pool: &[String], offset: usize) {
        card.collage_urls.clear();
        if pool.is_empty() {
            card.thumb_url.clear();
            return;
        }
        let base = offset % pool.len();
        card.thumb_url = pool[base].clone();
        if pool.len() >= 4 {
            let mut quad = Vec::with_capacity(4);
            for k in 0..4 {
                quad.push(pool[(base + k) % pool.len()].clone());
            }
            card.collage_urls = quad;
        } else if pool.len() >= 2 {
            card.collage_urls = vec![pool[0].clone(), pool[1].clone()];
        }
    }

    fn hydrate_genre_mix_cards(&self, cards: &mut [DynamicHomeCard], default_tag: &str) {
        for (i, card) in cards.iter_mut().enumerate() {
            if card.mix_tag.is_empty() && !default_tag.is_empty() {
                card.mix_tag = format!("{default_tag} {:02}", i + 1);
            }
            let genre_pool = self.collect_genre_artwork_pool(&card.title);
            Self::apply_verified_art_to_card(card, &genre_pool, 0);
        }
    }

    fn hydrate_home_cards(&self, cards: &mut [DynamicHomeCard], pool: &[String], offset: usize, default_tag: &str) {
        for (i, card) in cards.iter_mut().enumerate() {
            if card.mix_tag.is_empty() && !default_tag.is_empty() {
                card.mix_tag = format!("{default_tag} {:02}", i + 1);
            }
            if pool.is_empty() {
                continue;
            }
            let base = (offset + i * 3) % pool.len();
            let had_art = !card.thumb_url.trim().is_empty() || !card.collage_urls.is_empty();
            if !had_art {
                card.thumb_url = pool[base].clone();
                if pool.len() >= 4 {
                    let mut quad = Vec::with_capacity(4);
                    for k in 0..4 {
                        quad.push(pool[(base + k) % pool.len()].clone());
                    }
                    card.collage_urls = quad;
                }
            }
        }
    }

    fn build_dynamic_home(&self) -> DynamicHomeData {
        let listen_again = self.diverse_home_tracks(2, 16);
        let mut la_top_keys: HashSet<String> = HashSet::new();
        for t in listen_again.iter().take(6) {
            if !t.video_id.trim().is_empty() {
                la_top_keys.insert(t.video_id.trim().to_lowercase());
            } else {
                la_top_keys.insert(format!("{}::{}", t.title.to_lowercase(), t.artist.to_lowercase()));
            }
        }
        let quick_picks = self.build_quick_picks_buffet(&la_top_keys, 8);
        let mut discovered_for_you: Vec<TrackItem> = Vec::new();
        let mut seen_disc_home: HashSet<String> = HashSet::new();
        let enrich_disc_track = |mut tr: TrackItem| -> TrackItem {
            if tr.genre.trim().is_empty() {
                let known = self.artist_known_genres(&tr.artist);
                if let Some(first_g) = known.first() {
                    tr.genre = first_g.clone();
                }
            }
            tr
        };
        if let Some(graph) = self.active_artist_graph() {
            let graph_target_low = graph
                .genres
                .first()
                .map(|g| Self::normalize_genre_label(g))
                .unwrap_or_default();
            let graph_family = graph
                .genres
                .iter()
                .find_map(|g| genre_family_for_label(g));
            for gt in &graph.youtube_verified_tracks {
                let k = gt.video_id.trim().to_lowercase();
                if k.is_empty() || !seen_disc_home.insert(k) {
                    continue;
                }
                let mut tr = enrich_disc_track(gt.clone());
                let mut combined = self.artist_known_genres(&tr.artist);
                if !tr.genre.trim().is_empty()
                    && !combined.iter().any(|x| x.eq_ignore_ascii_case(tr.genre.trim()))
                {
                    combined.push(tr.genre.trim().to_string());
                }
                if Self::artist_has_conflicting_family(&combined, &graph_target_low, graph_family) {
                    continue;
                }
                if tr.genre.trim().is_empty() {
                    if let Some(g) = graph.genres.first() {
                        tr.genre = g.clone();
                    }
                }
                discovered_for_you.push(tr);
            }
        }
        for dt in &self.discovered_tracks {
            if discovered_for_you.len() >= 16 {
                break;
            }
            let k = dt.video_id.trim().to_lowercase();
            if k.is_empty() || seen_disc_home.insert(k) {
                discovered_for_you.push(enrich_disc_track(dt.clone()));
            }
        }

        let now = now_unix_secs();
        let two_days_ago = now.saturating_sub(2 * 86_400);
        let cur = self.current_track();

        let mut recent_artist_counts: HashMap<String, (usize, String, Vec<String>)> = HashMap::new();
        for s in self.store.scrobbles.iter().rev().take(80) {
            let name = s.artist.trim();
            if name.is_empty() || name.eq_ignore_ascii_case("YouTube Music") {
                continue;
            }
            let weight = if s.timestamp >= two_days_ago { 3 } else { 1 };
            let art = upgrade_artwork_url(&s.thumbnail_url, &s.video_id);
            let entry = recent_artist_counts
                .entry(name.to_string())
                .or_insert((0, art.clone(), s.genres.clone()));
            entry.0 += weight;
            if entry.1.is_empty() && !art.is_empty() {
                entry.1 = art;
            }
            for g in &s.genres {
                if !g.trim().is_empty() && !entry.2.contains(g) {
                    entry.2.push(g.clone());
                }
            }
        }
        for lt in self.liked_tracks.iter().take(25) {
            let name = lt.artist.trim();
            if name.is_empty() || name.eq_ignore_ascii_case("YouTube Music") {
                continue;
            }
            let art = upgrade_artwork_url(&lt.thumbnail_url, &lt.video_id);
            let entry = recent_artist_counts
                .entry(name.to_string())
                .or_insert((0, art.clone(), Vec::new()));
            entry.0 += 2;
            if entry.1.is_empty() && !art.is_empty() {
                entry.1 = art;
            }
        }
        for sub in self.subscribed_artists.iter().take(12) {
            let name = sub.name.trim();
            if name.is_empty() {
                continue;
            }
            let entry = recent_artist_counts
                .entry(name.to_string())
                .or_insert((0, sub.thumbnail_url.clone(), Vec::new()));
            entry.0 += 1;
            if entry.1.is_empty() && !sub.thumbnail_url.is_empty() {
                entry.1 = sub.thumbnail_url.clone();
            }
        }

        let mut ranked_artists: Vec<(String, usize, String, Vec<String>)> = recent_artist_counts
            .into_iter()
            .map(|(k, (w, u, gs))| (k, w, u, gs))
            .collect();
        ranked_artists.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

        let mut recent_artist_shelves: Vec<DynamicHomeGroup> = Vec::new();
        for (artist_name, _w, art_thumb, _gs) in ranked_artists.iter().take(3) {
            let clean_name = clean_artist_name(artist_name);
            let display_name = if clean_name.is_empty() {
                artist_name.clone()
            } else {
                clean_name
            };
            let thumb = if art_thumb.is_empty() {
                self.artist_thumb_lookup(&display_name)
            } else {
                art_thumb.clone()
            };
            let items = vec![
                DynamicHomeCard {
                    kicker: "RECENTLY PLAYED".to_string(),
                    title: format!("{display_name} — Full Mix"),
                    kind: "artist_mix".to_string(),
                    query: format!("{display_name} full album official audio"),
                    label: format!("{display_name} Mix"),
                    thumb_url: thumb.clone(),
                    subtitle: format!("Because you listened to {display_name}"),
                    collage_urls: Vec::new(),
                    mix_tag: "Full Mix".to_string(),
                },
                DynamicHomeCard {
                    kicker: "ALBUMS".to_string(),
                    title: format!("{display_name} Studio Albums"),
                    kind: "album".to_string(),
                    query: format!("{display_name} album official audio"),
                    label: format!("{display_name} Albums"),
                    thumb_url: String::new(),
                    subtitle: "Studio & essential albums".to_string(),
                    collage_urls: Vec::new(),
                    mix_tag: "Studio Albums".to_string(),
                },
                DynamicHomeCard {
                    kicker: "LIVE & SESSIONS".to_string(),
                    title: format!("{display_name} Live & Rare Cuts"),
                    kind: "artist_mix".to_string(),
                    query: format!("{display_name} live session audio"),
                    label: format!("{display_name} Live"),
                    thumb_url: String::new(),
                    subtitle: "Live performances & rare cuts".to_string(),
                    collage_urls: Vec::new(),
                    mix_tag: "Live & Rare".to_string(),
                },
                DynamicHomeCard {
                    kicker: "DEEP CUTS".to_string(),
                    title: format!("{display_name} Essentials"),
                    kind: "essentials".to_string(),
                    query: format!("{display_name} best songs mix"),
                    label: format!("{display_name} Essentials"),
                    thumb_url: String::new(),
                    subtitle: "Top tracks & deep cuts".to_string(),
                    collage_urls: Vec::new(),
                    mix_tag: "Essentials".to_string(),
                },
            ];
            recent_artist_shelves.push(DynamicHomeGroup {
                heading: format!("More from {display_name}"),
                kicker: "BASED ON YOUR RECENT LISTENING".to_string(),
                circular: false,
                items,
            });
        }

        let mut genre_counts: HashMap<String, usize> = HashMap::new();
        for s in self.store.scrobbles.iter().rev().take(120) {
            for g in &s.genres {
                let gt = g.trim();
                if !gt.is_empty()
                    && !gt.eq_ignore_ascii_case("YouTube Music")
                    && !gt.eq_ignore_ascii_case("Music")
                    && !gt.eq_ignore_ascii_case("Unknown")
                {
                    *genre_counts.entry(gt.to_string()).or_insert(0) += 1;
                }
            }
        }
        let mut ranked_genre_counts: Vec<(String, usize)> = genre_counts.into_iter().collect();
        ranked_genre_counts.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));
        let mut top_genres: Vec<String> = ranked_genre_counts.into_iter().map(|(g, _)| g).collect();
        for seed_g in &self.store.taste_seeds {
            let clean_seed = seed_g.trim();
            if !clean_seed.is_empty()
                && !top_genres.iter().any(|x| x.eq_ignore_ascii_case(clean_seed))
            {
                top_genres.push(clean_seed.to_string());
            }
        }
        for fallback_g in ["Metalcore", "Synthwave", "Hip-Hop", "Electronic", "Indie Rock", "Alternative"] {
            if !top_genres.iter().any(|x| x.eq_ignore_ascii_case(fallback_g)) {
                top_genres.push(fallback_g.to_string());
            }
        }
        let mut mixed_for_you: Vec<DynamicHomeCard> = Vec::new();
        let mut used_mix_genres: HashSet<String> = HashSet::new();
        // Lead Mixed for You with the currently playing artist's real MusicBrainz sub-genres & peer scene
        if let Some(graph) = self.active_artist_graph() {
            let peer_preview: Vec<String> = graph.related_artists.iter().take(2).cloned().collect();
            for g in graph.genres.iter().take(3) {
                let key = g.to_lowercase();
                if !used_mix_genres.insert(key) {
                    continue;
                }
                let subtitle = if !peer_preview.is_empty() {
                    format!("Inspired by {}, {}", graph.artist, peer_preview.join(" & "))
                } else {
                    format!("Deep {g} scene mix around {}", graph.artist)
                };
                let query = if let Some(first_peer) = peer_preview.first() {
                    format!("{} {} {} mix official audio", graph.artist, first_peer, g)
                } else {
                    format!("{} {} mix official audio", graph.artist, g)
                };
                mixed_for_you.push(DynamicHomeCard {
                    kicker: "SCENE MIX".to_string(),
                    title: format!("{g} Mix"),
                    kind: "genre_mix".to_string(),
                    query,
                    label: format!("{g} Mix"),
                    thumb_url: String::new(),
                    subtitle,
                    collage_urls: Vec::new(),
                    mix_tag: String::new(),
                });
            }
        }
        for g in top_genres {
            if mixed_for_you.len() >= 6 {
                break;
            }
            if !used_mix_genres.insert(g.to_lowercase()) {
                continue;
            }
            mixed_for_you.push(DynamicHomeCard {
                kicker: "MIXED FOR YOU".to_string(),
                title: format!("{g} Mix"),
                kind: "genre_mix".to_string(),
                query: format!("{g} music mix official audio"),
                label: format!("{g} Mix"),
                thumb_url: String::new(),
                subtitle: format!("Full {g} genre mix & essentials"),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            });
        }

        let mut similar_to_shelves: Vec<DynamicHomeGroup> = Vec::new();
        let mut similar_seeds: Vec<(String, Vec<String>)> = Vec::new();
        let cur_clean = clean_artist_name(cur.artist.trim());
        if !cur_clean.is_empty() && !cur_clean.eq_ignore_ascii_case("YouTube Music") {
            similar_seeds.push((cur_clean, Vec::new()));
        }
        for (seed_artist, _w, _thumb, seed_genres) in ranked_artists.iter().take(3) {
            let clean_seed = clean_artist_name(seed_artist);
            let display_seed = if clean_seed.is_empty() {
                seed_artist.clone()
            } else {
                clean_seed
            };
            if !similar_seeds
                .iter()
                .any(|(existing, _)| existing.eq_ignore_ascii_case(&display_seed))
            {
                similar_seeds.push((display_seed, seed_genres.clone()));
            }
            if similar_seeds.len() >= 2 {
                break;
            }
        }
        if similar_seeds.is_empty() {
            similar_seeds.push(("The Midnight".to_string(), Vec::new()));
        }

        let mut seen_similar_global: HashSet<String> = HashSet::new();
        for (display_seed, seed_genres) in similar_seeds.into_iter().take(2) {
            let seed_key = FreqProfileStore::artist_canonical_key(&display_seed);
            if !seed_key.is_empty() {
                seen_similar_global.insert(seed_key);
            }
            let graph_peers: Vec<(String, bool, Option<String>)> = self
                .graph_peers_for(&display_seed)
                .into_iter()
                .filter(|(sim_name, _, _)| {
                    let k = FreqProfileStore::artist_canonical_key(sim_name);
                    !k.is_empty() && seen_similar_global.insert(k)
                })
                .collect();
            let has_collab_cloud = graph_peers.iter().any(|(_, _, via)| via.is_some());
            let (kicker_label, items): (String, Vec<DynamicHomeCard>) = if !graph_peers.is_empty() {
                let cards = graph_peers
                    .into_iter()
                    .take(8)
                    .map(|(sim_name, is_aff, via_collab)| {
                        let (card_kicker, card_sub) = if let Some(collab_partner) = via_collab {
                            (
                                "COLLAB GENRE CLOUD".to_string(),
                                format!("Bridged via {display_seed} × {collab_partner}"),
                            )
                        } else if is_aff {
                            (
                                "AFFILIATED ARTIST".to_string(),
                                format!("Affiliated with {display_seed}"),
                            )
                        } else {
                            (
                                "SCENE PEER".to_string(),
                                format!("Listeners also play with {display_seed}"),
                            )
                        };
                        DynamicHomeCard {
                            kicker: card_kicker,
                            title: sim_name.clone(),
                            kind: "similar".to_string(),
                            query: format!("{sim_name} official audio mix"),
                            label: format!("Similar to {display_seed}: {sim_name}"),
                            thumb_url: self.artist_thumb_lookup(&sim_name),
                            subtitle: card_sub,
                            collage_urls: Vec::new(),
                            mix_tag: String::new(),
                        }
                    })
                    .collect();
                (
                    if has_collab_cloud {
                        "SCENE & COLLABORATION GENRE CLOUD".to_string()
                    } else {
                        "SCENE & LISTENER-MATCHED ARTISTS".to_string()
                    },
                    cards,
                )
            } else {
                let sims = Self::similar_artists_for_style(&display_seed, &seed_genres);
                let cards = sims
                    .into_iter()
                    .filter(|sim_name| {
                        let k = FreqProfileStore::artist_canonical_key(sim_name);
                        !k.is_empty() && seen_similar_global.insert(k)
                    })
                    .map(|sim_name| DynamicHomeCard {
                        kicker: "SIMILAR STYLING".to_string(),
                        title: sim_name.to_string(),
                        kind: "similar".to_string(),
                        query: format!("{sim_name} official audio mix"),
                        label: format!("Similar to {display_seed}: {sim_name}"),
                        thumb_url: self.artist_thumb_lookup(sim_name),
                        subtitle: format!("Shares style with {display_seed}"),
                        collage_urls: Vec::new(),
                        mix_tag: String::new(),
                    })
                    .collect();
                ("MATCHING GENRE TAGS & STYLINGS".to_string(), cards)
            };

            if !items.is_empty() {
                similar_to_shelves.push(DynamicHomeGroup {
                    heading: format!("Similar to {display_seed}"),
                    kicker: kicker_label,
                    circular: true,
                    items,
                });
            }
        }

        let seed_a = ranked_artists.first().map(|x| x.0.as_str()).unwrap_or("Indie Electronic");
        let seed_b = ranked_artists.get(1).map(|x| x.0.as_str()).unwrap_or("Synthwave");
        let seed_c = ranked_artists.get(2).map(|x| x.0.as_str()).unwrap_or("Alternative Rock");
        let seed_d = ranked_artists.get(3).map(|x| x.0.as_str()).unwrap_or("Classic Hip Hop");

        let mut daily_and_essentials = vec![
            DynamicHomeCard {
                kicker: "DAILY DISCOVER".to_string(),
                title: "Daily Discover".to_string(),
                kind: "daily_discover".to_string(),
                query: format!("{seed_b} similar artists discovery mix"),
                label: "Daily Discover".to_string(),
                thumb_url: String::new(),
                subtitle: "Fresh picks outside your usual rotation".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "ALL TIME ESSENTIALS".to_string(),
                title: format!("Essentials • {seed_d}"),
                kind: "essentials".to_string(),
                query: format!("{seed_d} greatest hits essentials"),
                label: format!("All Time Essentials ({seed_d})"),
                thumb_url: String::new(),
                subtitle: "Signature tracks & era staples".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "DAILY DISCOVER".to_string(),
                title: "Hidden Gems & B-Sides".to_string(),
                kind: "daily_discover".to_string(),
                query: format!("{seed_c} b-sides rare tracks"),
                label: "Hidden Gems & B-Sides".to_string(),
                thumb_url: String::new(),
                subtitle: "Under-the-radar tracks to explore".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "ALL TIME ESSENTIALS".to_string(),
                title: "Classic Anthems".to_string(),
                kind: "essentials".to_string(),
                query: "classic music anthems mix audio".to_string(),
                label: "Classic Anthems".to_string(),
                thumb_url: String::new(),
                subtitle: "Timeless staples across eras".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
        ];

        let mut curated_and_community = vec![
            DynamicHomeCard {
                kicker: "YOUTUBE CURATORS".to_string(),
                title: format!("YouTube Music Mix • {seed_a}"),
                kind: "curator".to_string(),
                query: format!("{seed_a} youtube music mix official"),
                label: format!("YouTube Music Mix ({seed_a})"),
                thumb_url: String::new(),
                subtitle: "Curated by YouTube Music".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "TRENDING COMMUNITY".to_string(),
                title: format!("Community Mix • {seed_b}"),
                kind: "community".to_string(),
                query: format!("{seed_b} community playlist mix"),
                label: format!("Trending Community ({seed_b})"),
                thumb_url: String::new(),
                subtitle: "Popular listener-built playlists".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "COMMUNITY PLAYLISTS".to_string(),
                title: "Late Night & Underground Cuts".to_string(),
                kind: "community".to_string(),
                query: "underground electronic synthwave chill mix".to_string(),
                label: "Late Night & Underground Cuts".to_string(),
                thumb_url: String::new(),
                subtitle: "Community curation & remixes".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "YOUTUBE CURATORS".to_string(),
                title: format!("Live Sessions • {seed_c}"),
                kind: "curator".to_string(),
                query: format!("{seed_c} live session acoustic"),
                label: format!("Live Sessions ({seed_c})"),
                thumb_url: String::new(),
                subtitle: "Curated live & remix highlights".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
        ];

        let mut podcasts_shelf = vec![
            DynamicHomeCard {
                kicker: "PODCASTS".to_string(),
                title: "Music & Culture Podcasts".to_string(),
                kind: "podcast".to_string(),
                query: "music interview podcast episode".to_string(),
                label: "Music & Culture Podcasts".to_string(),
                thumb_url: String::new(),
                subtitle: "Artist conversations & stories".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "PODCASTS".to_string(),
                title: "Deep Dive & Commentary".to_string(),
                kind: "podcast".to_string(),
                query: "album breakdown podcast episode".to_string(),
                label: "Deep Dive & Commentary".to_string(),
                thumb_url: String::new(),
                subtitle: "Behind-the-scenes episodes".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "PODCASTS".to_string(),
                title: "Comedy & Longform".to_string(),
                kind: "podcast".to_string(),
                query: "comedy podcast full episode".to_string(),
                label: "Comedy & Longform".to_string(),
                thumb_url: String::new(),
                subtitle: "Episodes for commutes & downtime".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
            DynamicHomeCard {
                kicker: "PODCASTS".to_string(),
                title: "Tech & Creative Talk".to_string(),
                kind: "podcast".to_string(),
                query: "creative podcast full episode".to_string(),
                label: "Tech & Creative Talk".to_string(),
                thumb_url: String::new(),
                subtitle: "In-depth builder & creator talks".to_string(),
                collage_urls: Vec::new(),
                mix_tag: String::new(),
            },
        ];

        let art_pool = self.collect_artwork_pool();
        // Strictly hydrate every genre mix ONLY with artists verified to belong to that genre!
        self.hydrate_genre_mix_cards(&mut mixed_for_you, "My Mix");

        // Hydrate "More from <Artist>" cards strictly with that artist & verified scene peers
        for grp in recent_artist_shelves.iter_mut() {
            let artist_heading = grp
                .heading
                .strip_prefix("More from ")
                .unwrap_or(&grp.heading)
                .trim()
                .to_string();
            let artist_pool = self.collect_artist_artwork_pool(&artist_heading);
            if grp.items.len() > 1 && !artist_pool.is_empty() {
                for (ci, card) in grp.items[1..].iter_mut().enumerate() {
                    Self::apply_verified_art_to_card(card, &artist_pool, ci + 1);
                }
            }
        }
        let _ = &similar_to_shelves;

        // Hydrate artist-seeded Daily/Curated cards with their own artist/genre pool first
        for (idx, seed_name) in [(0usize, seed_b), (1usize, seed_d), (2usize, seed_c)] {
            if let Some(card) = daily_and_essentials.get_mut(idx) {
                let seed_pool = self.collect_artist_artwork_pool(seed_name);
                if !seed_pool.is_empty() {
                    Self::apply_verified_art_to_card(card, &seed_pool, 0);
                }
            }
        }
        self.hydrate_home_cards(&mut daily_and_essentials, &art_pool, 2, "FREQ Mix");

        for (idx, seed_name) in [(0usize, seed_a), (1usize, seed_b), (3usize, seed_c)] {
            if let Some(card) = curated_and_community.get_mut(idx) {
                let seed_pool = self.collect_artist_artwork_pool(seed_name);
                if !seed_pool.is_empty() {
                    Self::apply_verified_art_to_card(card, &seed_pool, 0);
                }
            }
        }
        if let Some(underground) = curated_and_community.get_mut(2) {
            let synth_pool = self.collect_genre_artwork_pool("synthwave");
            Self::apply_verified_art_to_card(underground, &synth_pool, 0);
            if underground.mix_tag.is_empty() {
                underground.mix_tag = "Community 03".to_string();
            }
        }
        for (i, card) in curated_and_community.iter_mut().enumerate() {
            if card.mix_tag.is_empty() {
                card.mix_tag = format!("Community {:02}", i + 1);
            }
        }

        // Podcasts shelf: strictly podcast artwork only (never slap music/rap covers on podcasts)
        let podcast_pool = self.collect_genre_artwork_pool("podcast");
        for (i, card) in podcasts_shelf.iter_mut().enumerate() {
            if card.mix_tag.is_empty() {
                card.mix_tag = format!("Podcast {:02}", i + 1);
            }
            Self::apply_verified_art_to_card(card, &podcast_pool, i);
        }

        let mut community_playlists_live: Vec<CachedCommunityPlaylist> = Vec::new();
        let mut seen_cpl: HashSet<String> = HashSet::new();
        let mut seen_cpl_sig: HashSet<String> = HashSet::new();
        let mut push_unique_cpl = |cp: &CachedCommunityPlaylist| {
            let pid = cp.id.trim().to_string();
            let sig = format!(
                "{}::{}",
                cp.title.trim().to_lowercase(),
                cp.channel.trim().to_lowercase()
            );
            if !pid.is_empty() && seen_cpl.insert(pid) && seen_cpl_sig.insert(sig) {
                community_playlists_live.push(cp.clone());
            }
        };
        if let Some(graph) = self.active_artist_graph() {
            for cp in &graph.community_playlists {
                push_unique_cpl(cp);
            }
            // Pull community playlists from collaborating artists' clouds too (deduplicated)
            for (collab_name, _) in self.collaborators_for(&graph.artist).into_iter().take(3) {
                let ck = FreqProfileStore::artist_canonical_key(&collab_name);
                if let Some(cgraph) = self.store.artist_graphs.get(&ck) {
                    for cp in cgraph.community_playlists.iter().take(2) {
                        push_unique_cpl(cp);
                    }
                }
            }
        }
        for cp in &self.store.cached_buffet.community_playlists {
            push_unique_cpl(cp);
        }
        community_playlists_live.truncate(12);

        DynamicHomeData {
            listen_again,
            quick_picks,
            discovered_for_you,
            community_playlists_live,
            recent_artist_shelves,
            mixed_for_you,
            similar_to_shelves,
            daily_and_essentials,
            curated_and_community,
            podcasts_shelf,
        }
    }

    fn enrich_artist_context(&self, raw_artist: &str, matched_taste: bool) -> (String, String) {
        let clean = clean_artist_name(raw_artist);
        let key = clean.to_lowercase();
        if key.is_empty() {
            return (String::new(), "Based on your listening past".to_string());
        }

        let mut genre = String::new();
        let mut context = String::new();

        // 1. Direct MusicBrainz / ListenBrainz / Deezer artist graph cache
        if let Some(graph) = self.store.artist_graphs.get(&key) {
            if let Some(g) = graph.genres.iter().find(|x| !x.trim().is_empty()) {
                genre = g.trim().to_string();
            }
            if let Some(peer) = graph.affiliated_artists.first().or_else(|| graph.related_artists.first()) {
                let peer_clean = clean_artist_name(peer);
                if !peer_clean.is_empty() && !peer_clean.eq_ignore_ascii_case(&clean) {
                    context = format!("Similar to {peer_clean} in your scene");
                }
            }
        }

        // 2. Check if another artist in the user's cached graphs links to this artist
        if context.is_empty() {
            for graph in self.store.artist_graphs.values() {
                let g_artist = clean_artist_name(&graph.artist);
                if g_artist.is_empty() || g_artist.eq_ignore_ascii_case(&clean) {
                    continue;
                }
                let is_aff = graph
                    .affiliated_artists
                    .iter()
                    .any(|a| clean_artist_name(a).eq_ignore_ascii_case(&clean));
                let is_rel = graph
                    .related_artists
                    .iter()
                    .any(|a| clean_artist_name(a).eq_ignore_ascii_case(&clean));
                if is_aff || is_rel {
                    if genre.is_empty() {
                        if let Some(g) = graph.genres.iter().find(|x| !x.trim().is_empty()) {
                            genre = g.trim().to_string();
                        }
                    }
                    context = if is_aff {
                        format!("Affiliated with {g_artist} in your library")
                    } else {
                        format!("Similar to {g_artist} in your library")
                    };
                    break;
                }
            }
        }

        // 3. Real listening history (scrobbles)
        let mut play_count: usize = 0;
        for s in self.store.scrobbles.iter().rev().take(200) {
            if clean_artist_name(&s.artist).eq_ignore_ascii_case(&clean) {
                play_count += 1;
                if genre.is_empty() {
                    if let Some(g) = s.genres.iter().find(|x| {
                        let gt = x.trim();
                        !gt.is_empty()
                            && !gt.eq_ignore_ascii_case("YouTube Music")
                            && !gt.eq_ignore_ascii_case("Music")
                            && !gt.eq_ignore_ascii_case("Unknown")
                    }) {
                        genre = g.trim().to_string();
                    }
                }
            }
        }

        // 4. Shared genre with another artist in the user's library
        if context.is_empty() && !genre.is_empty() {
            for s in self.store.scrobbles.iter().rev().take(120) {
                let other = clean_artist_name(&s.artist);
                if other.is_empty()
                    || other.eq_ignore_ascii_case(&clean)
                    || other.eq_ignore_ascii_case("YouTube Music")
                {
                    continue;
                }
                if s.genres.iter().any(|g| g.eq_ignore_ascii_case(&genre)) {
                    context = format!("Similar to {other} in your library");
                    break;
                }
            }
        }

        // 5. Fallback context from play history, liked tracks, or taste seeds
        if context.is_empty() {
            let in_liked = self
                .liked_tracks
                .iter()
                .any(|t| clean_artist_name(&t.artist).eq_ignore_ascii_case(&clean));
            if play_count >= 2 {
                context = "Based on your listening past".to_string();
            } else if in_liked {
                context = "In your liked library".to_string();
            } else if matched_taste {
                context = "Matches your listening profile".to_string();
            } else {
                context = "From your YouTube Music taste".to_string();
            }
        }

        if genre.is_empty() {
            if let Some(seed) = self.store.taste_seeds.first() {
                genre = seed.trim().to_string();
            }
        }

        (genre, context)
    }

    fn snapshot(&self) -> AppSnapshot {
        let cur = self.current_track();
        let lyrics_payload = LyricsPayload {
            cache_key: self.current_lyrics_key(),
            is_synced: self.lyrics_is_synced,
            lines: cur.lyrics,
            status: self.lyrics_status.clone(),
        };
        let enriched_subscribed: Vec<SubscribedArtist> = self
            .subscribed_artists
            .iter()
            .map(|a| {
                let mut item = a.clone();
                let (g, ctx) = self.enrich_artist_context(&item.name, false);
                if item.genre.is_empty() {
                    item.genre = g;
                }
                if item.context_note.is_empty() {
                    item.context_note = ctx;
                }
                item
            })
            .collect();
        let enriched_fresh: Vec<FreshRelease> = self
            .fresh_releases
            .iter()
            .map(|r| {
                let mut item = r.clone();
                let (g, ctx) = self.enrich_artist_context(&item.artist, item.matched_taste);
                let known_genres = self.artist_known_genres(&item.artist);
                if item.genre.trim().is_empty() {
                    if let Some(first_known) = known_genres.first() {
                        item.genre = first_known.clone();
                    } else {
                        item.genre = g;
                    }
                } else if !known_genres.is_empty() {
                    // Guard against mismatched genre labels on Fresh Releases by verifying against known artist genres
                    let item_fam = genre_family_for_label(&item.genre);
                    let item_low = Self::normalize_genre_label(&item.genre);
                    if Self::artist_has_conflicting_family(&known_genres, &item_low, item_fam) {
                        item.genre = known_genres[0].clone();
                    }
                }
                if item.context_note.is_empty() {
                    item.context_note = ctx;
                }
                item
            })
            .collect();
        AppSnapshot {
            version: env!("CARGO_PKG_VERSION").to_string(),
            active_platform: self.active_platform,
            signed_in: self.is_signed_in(),
            yt_session_connected: self.store.yt_auth.yt_session_connected,
            yt_oauth_configured: !self.store.yt_auth.client_id.trim().is_empty()
                || !storage::default_yt_client_id().is_empty(),
            yt_oauth_embedded: storage::has_embedded_yt_oauth(),
            connected_account: self.store.yt_auth.connected_account.clone(),
            display_name: self.store.display_name.clone(),
            account_handle: self.store.yt_auth.account_handle.clone(),
            connected_email: self.store.yt_auth.connected_email.clone(),
            email_scope_consented: self.store.yt_auth.email_scope_consented,
            spotify_signed_in: self.is_spotify_signed_in(),
            spotify_session_connected: self.store.spotify_auth.session_connected,
            spotify_consent_accepted: self.store.spotify_auth.session_consent_accepted,
            spotify_account: self.store.spotify_auth.connected_account.clone(),
            spotify_user_id: self.store.spotify_auth.spotify_user_id.clone(),
            spotify_product: self.store.spotify_auth.product.clone(),
            spotify_email: self.store.spotify_auth.connected_email.clone(),
            spotify_email_consented: self.store.spotify_auth.email_scope_consented,
            spotify_client_id: self.store.spotify_auth.client_id.clone(),
            spotify_playlists_count: self.store.spotify_playlists.len().max(self.store.spotify_auth.playlists_count),
            spotify_saved_tracks_count: self.store.spotify_liked_tracks.len().max(self.store.spotify_auth.saved_tracks_count),
            spotify_playlists: self.store.spotify_playlists.clone(),
            spotify_liked_tracks: self.store.spotify_liked_tracks.clone(),
            spotify_redirect_uri: SPOTIFY_LOOPBACK_REDIRECT_URI.to_string(),
            onboarding_dismissed: self.store.onboarding_dismissed,
            status: self.status.clone(),
            tracks: self.tracks.iter().map(|t| { let mut c = t.clone(); c.lyrics.clear(); c }).collect(),
            playlists: self.playlists.clone(),
            playlist_folders: self.store.playlist_folders.clone(),
            liked_tracks: self.liked_tracks.iter().map(|t| { let mut c = t.clone(); c.lyrics.clear(); c }).collect(),
            subscribed_artists: enriched_subscribed,
            fresh_releases: enriched_fresh,
            selected_playlist_id: self.selected_playlist_id.clone(),
            current_idx: self.current_idx,
            is_playing: self.is_playing,
            position_sec: self.position_sec,
            shuffle: self.shuffle,
            repeat_one: self.repeat_one,
            volume: self.store.volume,
            theme_mode: self.store.theme_mode,
            stage_effect: self.store.stage_effect,
            ui_skin: self.store.ui_skin,
            lyric_glow: self.store.lyric_glow,
            lyric_font_size: self.store.lyric_font_size,
            ui_font: self.store.ui_font.clone(),
            weather_region: self.store.weather_region.clone(),
            show_stage_playback_bar: self.store.show_stage_playback_bar,
            show_stage_queue_history: self.store.show_stage_queue_history,
            debug_logging: self.store.debug_logging,
            remember_platform: self.store.remember_platform,
            apply_theme_to_launcher: self.store.apply_theme_to_launcher,
            fullscreen_mode: self.store.fullscreen_mode,
            experience_level: self.store.experience_level,
            experience_onboarding_done: self.store.experience_onboarding_done,
            learned_guide_terms: self.store.learned_guide_terms.clone(),
            custom_scrub_color: self.store.custom_scrub_color.clone(),
            has_github_token: !self.store.github_token.trim().is_empty(),
            taste_seeds: self.store.taste_seeds.clone(),
            taste_onboarding_done: self.store.taste_onboarding_done,
            playlist_import_onboarding_done: self.store.playlist_import_onboarding_done,
            pending_import_batches: self.store.pending_import_batches.clone(),
            radio_label: if self.radio_mode { self.radio_seed_label.clone() } else { String::new() },
            recent_searches: self.store.search_history.iter().rev().take(10).map(|s| s.query.clone()).collect(),
            update_info: self.update_info.clone(),
            update_checking: self.update_checking,
            update_in_progress: self.update_in_progress,
            update_progress_pct: self.update_progress_pct,
            update_progress_msg: self.update_progress_msg.clone(),
            update_error: self.update_error.clone(),
            release_notes: build_release_notes_payload(
                &self.store.last_seen_version,
                env!("CARGO_PKG_VERSION"),
            ),
            scrobbles: {
                const MAX_IPC_SCROBBLES: usize = 600;
                let total = self.store.scrobbles.len();
                let start = total.saturating_sub(MAX_IPC_SCROBBLES);
                self.store.scrobbles[start..].to_vec()
            },
            total_scrobbles_count: self.store.scrobbles.len(),
            unlocked_achievements: self.store.unlocked_achievements.clone(),
            playlists_created_count: self.store.playlists_created_count,
            lyrics_stage_opens: self.store.lyrics_stage_opens,
            cabin_visits_triggered: self.store.cabin_visits_triggered,
            abyssal_treasures_found: self.store.abyssal_treasures_found,
            providers: provider::catalog_providers(),
            home: self.build_dynamic_home(),
            lyrics: lyrics_payload,
            artist_reference: self.artist_reference_status(),
            socials: self.socials_snapshot(),
        }
    }
}

fn emit_snapshot(app: &AppHandle, state: &SharedState) {
    let snap = match state.lock() {
        Ok(guard) => guard.snapshot(),
        Err(_) => return,
    };
    let _ = app.emit("state-updated", snap);
}

fn emit_toast(app: &AppHandle, message: String, is_error: bool) {
    let _ = app.emit("toast", ToastPayload { message, is_error });
}

static LYRICS_FETCH_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn trigger_lyrics_fetch(app: AppHandle, state: SharedState, force: bool) {
    let my_lyrics_gen = LYRICS_FETCH_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let (key, artist, title, video_id, duration_sec) = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let key = guard.current_lyrics_key();
        if key.is_empty() {
            return;
        }
        if !force {
            if let Some((is_synced, provider, cached)) = guard.lyrics_cache.get(&key).cloned() {
                if !guard.tracks.is_empty() {
                    let idx = guard.current_idx % guard.tracks.len();
                    guard.tracks[idx].lyrics = cached;
                }
                guard.lyrics_is_synced = is_synced;
                guard.lyrics_status = if is_synced {
                    format!("Synced Lyrics ({provider})")
                } else {
                    format!("Plain Lyrics ({provider})")
                };
                let snap = guard.snapshot();
                drop(guard);
                let _ = app.emit("state-updated", snap);
                return;
            }
        } else {
            guard.lyrics_cache.remove(&key);
        }
        guard.lyrics_status = "Searching for synced lyrics...".to_string();
        let t = guard.current_track();
        let effective_dur = if guard.lyrics_fetched_key == key && guard.lyrics_fetched_duration > 0 {
            guard.lyrics_fetched_duration
        } else {
            t.duration_sec
        };
        guard.lyrics_fetched_key = key.clone();
        guard.lyrics_fetched_duration = effective_dur;
        (key, t.artist, t.title, t.video_id, effective_dur)
    };

    thread::spawn(move || {
        let res = fetch_lyrics_waterfall(
            &artist,
            &title,
            &video_id,
            duration_sec,
            Some((&LYRICS_FETCH_GEN, my_lyrics_gen)),
        );
        if LYRICS_FETCH_GEN.load(std::sync::atomic::Ordering::SeqCst) != my_lyrics_gen {
            return;
        }
        if let Ok(mut guard) = state.lock() {
            match res {
                Ok((is_synced, provider, lines)) => {
                    if guard.lyrics_cache.len() >= 150 {
                        if let Some(any_key) = guard.lyrics_cache.keys().next().cloned() {
                            guard.lyrics_cache.remove(&any_key);
                        }
                    }
                    let prov_str = provider.to_string();
                    guard
                        .lyrics_cache
                        .insert(key.clone(), (is_synced, prov_str.clone(), lines.clone()));
                    if guard.current_lyrics_key() == key && !guard.tracks.is_empty() {
                        let idx = guard.current_idx % guard.tracks.len();
                        guard.tracks[idx].lyrics = lines;
                        guard.lyrics_is_synced = is_synced;
                        guard.lyrics_status = if is_synced {
                            format!("Synced Lyrics ({prov_str})")
                        } else {
                            format!("Plain Lyrics ({prov_str})")
                        };
                    }
                }
                Err(err) => {
                    if guard.current_lyrics_key() == key {
                        guard.lyrics_is_synced = false;
                        guard.lyrics_status = err;
                    }
                }
            }
        }
        emit_snapshot(&app, &state);
    });
}

static SELECT_TRACK_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn select_track_internal(app: AppHandle, state: SharedState, idx: usize) {
    let my_select_gen = SELECT_TRACK_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    // Cancel any open discography drawer prefetch so active playback gets 100% network priority
    DISCO_PREFETCH_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);

    let need_resolve = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if idx >= guard.tracks.len() {
            return;
        }
        guard.current_idx = idx;
        guard.user_selected_track = true;
        guard.position_sec = 0.0;
        guard.listened_sec = 0.0;
        guard.scrobbled_this_track = false;
        for item in guard.tracks.iter_mut() {
            if item.video_id.trim().len() != 11 {
                if let Some((cv, ct)) = api::peek_cached_video_id(&item.artist, &item.title, &item.album) {
                    item.video_id = cv;
                    if item.thumbnail_url.trim().is_empty() && !ct.is_empty() {
                        item.thumbnail_url = ct;
                    }
                }
            }
        }
        let t = guard.tracks[idx].clone();
        {
            let sig_vid = t.video_id.trim();
            if sig_vid.len() == 11 {
                guard.played_session_track_sigs.insert(format!("vid::{sig_vid}"));
            }
            let base_t = canonical_base_song_title(&t.title);
            let clean_a = clean_artist_name(&t.artist).to_lowercase();
            if !base_t.is_empty() {
                guard.played_session_track_sigs.insert(format!("sig::{clean_a}::{base_t}"));
            }
        }
        logger::log_event("QUEUE", &format!("select_track idx={idx}: '{} — {}' video_id='{}'", t.artist, t.title, t.video_id));
        let vid_trimmed = t.video_id.trim();
        let valid_yt_id = vid_trimmed.len() == 11
            && vid_trimmed.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
        if !valid_yt_id {
            guard.player.pause();
            guard.is_playing = !guard.video_audio_active && guard.is_signed_in();
            guard.status = format!("Resolving YouTube ID for '{} — {}'...", t.artist, t.title);
            Some((t.id, t.artist, t.title, t.album, t.duration_sec, guard.store.yt_auth.clone(), guard.is_signed_in()))
        } else if guard.video_audio_active {
            // Single audio layer: YouTube Video Audio owns playback; keep native engine silent
            guard.is_playing = false;
            guard.player.pause();
            guard.status = format!("Video Audio: {} — {}", t.artist, t.title);
            None
        } else {
            guard.is_playing = true;
            let vol = guard.store.volume;
            guard.loaded_native_video_id = t.video_id.clone();
            guard.player.load_video(&t.video_id, vol);
            guard.status = format!("Streaming: {} — {}", t.artist, t.title);
            None
        }
    };

    emit_snapshot(&app, &state);
    spawn_queue_video_prefetch(state.clone(), idx);
    trigger_lyrics_fetch(app.clone(), state.clone(), false);
    trigger_artist_graph_fetch(app.clone(), state.clone());
    spawn_lastfm_now_playing(state.clone());

    let radio_refill = {
        if let Ok(guard) = state.lock() {
            if guard.radio_mode
                && !guard.radio_fetching
                && !guard.tracks.is_empty()
                && guard.current_idx + 2 >= guard.tracks.len()
            {
                let cur = guard.current_track();
                Some((
                    clean_artist_name(&cur.artist),
                    cur.title.clone(),
                    guard.radio_mood_context.clone(),
                ))
            } else {
                None
            }
        } else {
            None
        }
    };
    if let Some((ra, rt, rm)) = radio_refill {
        spawn_vibe_radio_fill(app.clone(), state.clone(), ra, rt, rm);
    }

    if let Some((target_id, artist, title, album, expected_dur, mut auth, signed_in)) = need_resolve {
        if !signed_in {
            emit_toast(&app, "Connect your Google account to stream YouTube Music tracks.".to_string(), true);
            return;
        }
        thread::spawn(move || {
            let tok_opt = ensure_valid_access_token(&mut auth).ok();
            let res = api::resolve_video_id_for_track(
                tok_opt.as_deref(),
                &artist,
                &title,
                &album,
                expected_dur,
            );
            match res {
                Ok((video_id, thumb)) => {
                    let is_still_current =
                        SELECT_TRACK_GEN.load(std::sync::atomic::Ordering::SeqCst) == my_select_gen;
                    let mut should_emit = false;
                    if let Ok(mut guard) = state.lock() {
                        // Always backfill the resolved video_id onto the matching track if still in queue
                        for item in guard.tracks.iter_mut() {
                            if item.id == target_id && item.video_id.trim().len() != 11 {
                                item.video_id = video_id.clone();
                                if item.thumbnail_url.trim().is_empty() && !thumb.is_empty() {
                                    item.thumbnail_url = thumb.clone();
                                }
                            }
                        }
                        // Only load and start playback if the user hasn't already clicked another track
                        if is_still_current
                            && idx < guard.tracks.len()
                            && guard.tracks[idx].id == target_id
                        {
                            guard.current_idx = idx;
                            if guard.video_audio_active {
                                guard.is_playing = false;
                                guard.player.pause();
                                guard.status = format!("Video Audio: {artist} — {title}");
                            } else {
                                guard.is_playing = true;
                                let vol = guard.store.volume;
                                guard.loaded_native_video_id = video_id.clone();
                                guard.player.load_video(&video_id, vol);
                                guard.status = format!("Streaming: {artist} — {title}");
                            }
                            should_emit = true;
                        }
                    }
                    if should_emit {
                        emit_snapshot(&app, &state);
                    }
                }
                Err(err) => {
                    if SELECT_TRACK_GEN.load(std::sync::atomic::Ordering::SeqCst) == my_select_gen {
                        emit_toast(&app, err, true);
                    }
                }
            }
        });
    }
}

#[tauri::command]
fn get_state(state: State<'_, SharedState>) -> Result<AppSnapshot, String> {
    let guard = state.lock().map_err(|e| e.to_string())?;
    Ok(guard.snapshot())
}

#[tauri::command]
fn bootstrap_profile(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let (mut auth, signed_in, recent_history_artists) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let signed = guard.is_signed_in();
        if signed {
            guard.status = "Syncing your YouTube Music profile...".to_string();
        }
        let mut recent: Vec<String> = Vec::new();
        for s in guard.store.scrobbles.iter().rev().take(30) {
            let a = s.artist.trim();
            if !a.is_empty() && !a.eq_ignore_ascii_case("YouTube Music") && !recent.iter().any(|x| x.eq_ignore_ascii_case(a)) {
                recent.push(a.to_string());
            }
            if recent.len() >= 4 {
                break;
            }
        }
        (guard.store.yt_auth.clone(), signed, recent)
    };
    if !signed_in {
        return Ok(());
    }
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    thread::spawn(move || {
        let token = match ensure_valid_access_token(&mut auth) {
            Ok(t) => {
                if let Ok(mut guard) = shared.lock() {
                    guard.store.yt_auth.access_token = auth.access_token.clone();
                    guard.store.yt_auth.expires_at_unix = auth.expires_at_unix;
                    if !auth.client_secret.trim().is_empty() {
                        guard.store.yt_auth.client_secret = auth.client_secret.clone();
                    }
                    let _ = guard.store.save();
                }
                t
            }
            Err(err) => {
                // Persist self-healed cleared tokens/creds when 401 invalid_client or invalid_grant occurs
                if auth.refresh_token.is_empty() {
                    if let Ok(mut guard) = shared.lock() {
                        guard.store.yt_auth = auth;
                        guard.playlists.clear();
                        guard.selected_playlist_id = None;
                        guard.status = "Google OAuth session reset — sign in again to sync playlists.".to_string();
                        let _ = guard.store.save();
                    }
                    emit_snapshot(&app, &shared);
                }
                emit_toast(&app, err, true);
                return;
            }
        };
        let (playlists_res, liked_tracks, artists) = thread::scope(|s| {
            let t_pl = s.spawn(|| fetch_user_playlists(&token));
            let t_liked = s.spawn(|| fetch_liked_music(&token).unwrap_or_default());
            let t_sub = s.spawn(|| fetch_subscribed_artists(&token).unwrap_or_default());
            (
                t_pl.join().unwrap_or_else(|_| Err("Playlist fetch thread panicked".to_string())),
                t_liked.join().unwrap_or_default(),
                t_sub.join().unwrap_or_default(),
            )
        });
        let playlists = match playlists_res {
            Ok(list) => list,
            Err(err) => {
                eprintln!("[FREQ] fetch_user_playlists failed: {err}");
                Vec::new()
            }
        };

        // Pull tracks from up to 4 user playlists to feed the Home buffet
        let mut playlist_tracks: Vec<TrackItem> = Vec::new();
        let mut first_pl_tracks: Vec<TrackItem> = Vec::new();
        let mut first_pl_title = String::new();
        for pl in playlists.iter().take(4) {
            if let Ok(items) = fetch_playlist_tracks(&token, &pl.id) {
                if first_pl_tracks.is_empty() && !items.is_empty() {
                    first_pl_tracks = items.clone();
                    first_pl_title = pl.title.clone();
                }
                playlist_tracks.extend(items.into_iter().take(8));
            }
        }

        // Build discovery seeds from recent searches + recent listening history + taste seeds
        let mut discovery_seeds: Vec<String> = Vec::new();
        if let Ok(guard) = shared.lock() {
            for sh in guard.store.search_history.iter().rev().take(2) {
                if !discovery_seeds.iter().any(|x| x.eq_ignore_ascii_case(&sh.query)) {
                    discovery_seeds.push(sh.query.clone());
                }
            }
            for ts in &guard.store.taste_seeds {
                if !discovery_seeds.iter().any(|x| x.eq_ignore_ascii_case(ts)) {
                    discovery_seeds.push(ts.clone());
                }
            }
        }
        for r in recent_history_artists {
            if !discovery_seeds.iter().any(|x| x.eq_ignore_ascii_case(&r)) {
                discovery_seeds.push(r);
            }
        }
        if discovery_seeds.len() < 2 {
            for t in liked_tracks.iter().chain(playlist_tracks.iter()) {
                let a = t.artist.trim();
                if !a.is_empty() && !a.eq_ignore_ascii_case("YouTube Music") && !discovery_seeds.iter().any(|x| x.eq_ignore_ascii_case(a)) {
                    discovery_seeds.push(a.to_string());
                }
                if discovery_seeds.len() >= 2 {
                    break;
                }
            }
        }

        // Reuse cached discovery shelves if < 12 hours old (saves 100% of launch search.list calls!)
        let (cached_disc, cached_cp, buffet_fresh) = {
            if let Ok(guard) = shared.lock() {
                let age = now_unix_secs().saturating_sub(guard.store.cached_buffet.updated_at);
                let fresh = age < 12 * 3600 && !guard.store.cached_buffet.discovered_tracks.is_empty();
                (
                    guard.store.cached_buffet.discovered_tracks.clone(),
                    guard.store.cached_buffet.community_playlists.clone(),
                    fresh,
                )
            } else {
                (Vec::new(), Vec::new(), false)
            }
        };

        let mut discovered_tracks: Vec<TrackItem> = if buffet_fresh { cached_disc } else { Vec::new() };
        let mut seen_disc: HashSet<String> = discovered_tracks
            .iter()
            .map(|t| t.video_id.trim().to_lowercase())
            .collect();
        let mut community_playlists: Vec<CachedCommunityPlaylist> = if buffet_fresh { cached_cp } else { Vec::new() };
        let mut seen_cp: HashSet<String> = community_playlists
            .iter()
            .map(|p| p.id.clone())
            .collect();

        // Zero-quota Music Graph discovery (MusicBrainz + ListenBrainz + Deezer + public YouTube verification)
        // Uses ZERO YouTube Data API search.list quota units!
        for seed in discovery_seeds.iter().take(if buffet_fresh { 0 } else { 2 }) {
            let graph = fetch_artist_graph_zero_quota(seed);
            if !graph.artist.is_empty() {
                for cp in &graph.community_playlists {
                    if seen_cp.insert(cp.id.clone()) {
                        community_playlists.push(cp.clone());
                    }
                }
                for tr in &graph.youtube_verified_tracks {
                    let k = tr.video_id.trim().to_lowercase();
                    if !k.is_empty() && seen_disc.insert(k) {
                        discovered_tracks.push(tr.clone());
                    }
                }
                if let Ok(mut guard) = shared.lock() {
                    let key = graph.artist.to_lowercase();
                    guard.store.artist_graphs.insert(key, graph);
                }
            }
            if discovered_tracks.len() < 8 {
                if let Ok(pls) = fetch_community_playlists(&token, &format!("{seed} music playlist mix"), seed) {
                    for cp in pls.into_iter().take(2) {
                        if seen_cp.insert(cp.id.clone()) {
                            community_playlists.push(cp);
                        }
                    }
                }
                if let Ok(items) = fetch_suggested_music(&token, &format!("{seed} similar artists mix official audio")) {
                    for it in items {
                        let k = it.video_id.trim().to_lowercase();
                        if !k.is_empty() && seen_disc.insert(k) {
                            discovered_tracks.push(it);
                        }
                    }
                }
            }
        }

        let _ = (&first_pl_tracks, &first_pl_title);

        let mut seed_artists: Vec<String> = artists.iter().map(|a| a.name.clone()).collect();
        for t in &liked_tracks {
            seed_artists.push(t.artist.clone());
        }
        let fresh_releases = fetch_listenbrainz_fresh_releases(&seed_artists).unwrap_or_default();

        if let Ok(mut guard) = shared.lock() {
            let liked_count = liked_tracks.len();
            let pl_count = playlists.len();
            guard.playlists = playlists;
            guard.liked_tracks = liked_tracks;
            guard.playlist_tracks = playlist_tracks;
            let combined_tracks: Vec<TrackItem> = guard
                .liked_tracks
                .iter()
                .chain(guard.playlist_tracks.iter())
                .cloned()
                .collect();
            guard.ingest_tracks_for_artist_ref(&combined_tracks);
            if !discovered_tracks.is_empty() {
                guard.discovered_tracks = discovered_tracks.clone();
                guard.store.cached_buffet.discovered_tracks = discovered_tracks;
                guard.store.cached_buffet.updated_at = now_unix_secs();
            }
            if !community_playlists.is_empty() {
                guard.store.cached_buffet.community_playlists = community_playlists;
                guard.store.cached_buffet.updated_at = now_unix_secs();
            }
            let _ = guard.store.save();
            guard.subscribed_artists = artists;
            if !fresh_releases.is_empty() {
                guard.fresh_releases = fresh_releases;
            }
            // Fresh session policy: never auto-load a track into the active playback toolbar on startup.
            // Keep Home/Library/Playlists hydrated while the player bar remains idle until the user picks a song.
            guard.status = format!("Synced {pl_count} playlists & {liked_count} liked tracks. Pick any track to start.");
        }
        emit_snapshot(&app, &shared);
        emit_toast(&app, "Home & Library refreshed.".to_string(), false);
    });
    Ok(())
}

#[tauri::command]
fn start_google_signin(
    app: AppHandle,
    state: State<'_, SharedState>,
    read_only: Option<bool>,
    include_email: Option<bool>,
) -> Result<(), String> {
    let ro = read_only.unwrap_or(false);
    let inc_email = include_email.unwrap_or(false);
    let (client_id, client_secret) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        // Always prefer the active build/env OAuth credentials as a matched pair over saved creds.
        let default_cid = storage::default_yt_client_id();
        let default_csec = storage::default_yt_client_secret();
        let saved_cid = guard.store.yt_auth.client_id.trim().to_string();
        let saved_csec = guard.store.yt_auth.client_secret.trim().to_string();
        let (cid, csec) = if !saved_cid.is_empty() && !saved_csec.is_empty() && default_cid.is_empty() {
            (saved_cid, saved_csec)
        } else if !default_cid.is_empty() && !default_csec.is_empty() {
            (default_cid, default_csec)
        } else if !saved_cid.is_empty() {
            (saved_cid, saved_csec)
        } else {
            (default_cid, default_csec)
        };

        // Option C automatic fallback when no OAuth Client ID is present in this build/env
        if cid.is_empty() {
            let vol = guard.store.volume;
            guard.player.open_session_login(vol);
            guard.status =
                "Opening YouTube Music browser session sign-in (Google OAuth not configured)..."
                    .to_string();
            logger::log_event(
                "AUTH",
                "Google OAuth client_id is not configured; falling back to YouTube Music browser session sign-in.",
            );
            drop(guard);
            emit_snapshot(&app, &state);
            emit_toast(
                &app,
                "Opening YouTube Music browser sign-in (direct session mode).".to_string(),
                false,
            );
            return Ok(());
        }

        guard.status = if ro {
            "Opening browser for Google sign-in (Read-Only mode)...".to_string()
        } else {
            "Opening browser for Google / YouTube Music sign-in...".to_string()
        };
        (cid, csec)
    };
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    let used_cid = client_id.clone();
    let used_csec = client_secret.clone();
    thread::spawn(move || match run_oauth_loopback_flow(client_id, client_secret, ro, inc_email) {
        Ok((access_token, refresh_token, expires_in, account_label, account_handle, account_email)) => {
            if let Ok(mut guard) = shared.lock() {
                guard.store.yt_auth.client_id = used_cid;
                guard.store.yt_auth.client_secret = used_csec;
                guard.store.yt_auth.access_token = access_token;
                if !refresh_token.is_empty() {
                    guard.store.yt_auth.refresh_token = refresh_token;
                }
                guard.store.yt_auth.expires_at_unix = now_unix_secs() + expires_in;
                guard.store.yt_auth.connected_account = account_label.clone();
                guard.store.yt_auth.account_handle = account_handle;
                guard.store.yt_auth.email_scope_consented = inc_email;
                if inc_email {
                    guard.store.yt_auth.connected_email = account_email;
                } else {
                    guard.store.yt_auth.connected_email.clear();
                }
                let _ = guard.store.save();
                guard.status = format!("Connected Google Library ({account_label})");
            }
            emit_snapshot(&app, &shared);
            emit_toast(&app, format!("Signed in as {account_label}"), false);
        }
        Err(err) => {
            logger::log_event(
                "AUTH",
                &format!(
                    "Google OAuth failed ({err}); automatically falling back to YouTube Music browser session sign-in."
                ),
            );
            if let Ok(mut guard) = shared.lock() {
                let vol = guard.store.volume;
                guard.player.open_session_login(vol);
                guard.status =
                    "Google OAuth unavailable — switched to YouTube Music browser session sign-in."
                        .to_string();
            }
            emit_snapshot(&app, &shared);
            emit_toast(
                &app,
                "Google OAuth failed — opening YouTube Music browser sign-in instead.".to_string(),
                false,
            );
        }
    });
    Ok(())
}

#[tauri::command]
fn save_youtube_oauth_credentials(
    app: AppHandle,
    state: State<'_, SharedState>,
    client_id: String,
    client_secret: String,
) -> Result<(), String> {
    let clean_cid = client_id
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_string();
    let clean_csec = client_secret
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_string();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if clean_cid.is_empty() && clean_csec.is_empty() {
            guard.store.yt_auth.client_id = storage::default_yt_client_id();
            guard.store.yt_auth.client_secret = storage::default_yt_client_secret();
        } else {
            guard.store.yt_auth.client_id = clean_cid;
            guard.store.yt_auth.client_secret = clean_csec;
        }
        guard.store.yt_auth.access_token.clear();
        guard.store.yt_auth.refresh_token.clear();
        guard.store.yt_auth.expires_at_unix = 0;
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, "Saved local YouTube OAuth credentials.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn sign_out_google(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let token_to_revoke: String;
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        token_to_revoke = if !guard.store.yt_auth.refresh_token.trim().is_empty() {
            guard.store.yt_auth.refresh_token.clone()
        } else {
            guard.store.yt_auth.access_token.clone()
        };
        let default_cid = storage::default_yt_client_id();
        let default_csec = storage::default_yt_client_secret();
        if !default_cid.is_empty() && !default_csec.is_empty() {
            guard.store.yt_auth.client_id = default_cid;
            guard.store.yt_auth.client_secret = default_csec;
        }
        guard.store.yt_auth.access_token.clear();
        guard.store.yt_auth.refresh_token.clear();
        guard.store.yt_auth.expires_at_unix = 0;
        guard.store.yt_auth.connected_account.clear();
        guard.store.yt_auth.account_handle.clear();
        guard.store.yt_auth.connected_email.clear();
        guard.store.yt_auth.email_scope_consented = false;
        guard.store.yt_auth.yt_session_connected = false;
        guard.playlists.clear();
        guard.selected_playlist_id = None;
        let _ = guard.store.save();
        guard.status = "Signed out of YouTube Music.".to_string();
    }
    if !token_to_revoke.trim().is_empty() {
        thread::spawn(move || {
            api::revoke_google_token(&token_to_revoke);
        });
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn start_spotify_signin(
    app: AppHandle,
    state: State<'_, SharedState>,
    client_id: String,
    include_email: Option<bool>,
) -> Result<(), String> {
    let inc_email = include_email.unwrap_or(false);
    let clean_cid = client_id.trim().to_string();
    if clean_cid.len() < 16 {
        return Err(
            "Enter your Spotify Developer App Client ID first (see setup steps in the dialog)."
                .to_string(),
        );
    }
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_auth.client_id = clean_cid.clone();
        let _ = guard.store.save();
        guard.status = "Opening browser for Spotify OAuth PKCE sign-in...".to_string();
    }
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    thread::spawn(move || match run_spotify_oauth_pkce_flow(clean_cid, inc_email) {
        Ok(auth) => {
            let label = auth.summary.display_name.clone();
            if let Ok(mut guard) = shared.lock() {
                guard.store.spotify_auth.access_token = auth.access_token;
                if !auth.refresh_token.is_empty() {
                    guard.store.spotify_auth.refresh_token = auth.refresh_token;
                }
                guard.store.spotify_auth.expires_at_unix = now_unix_secs() + auth.expires_in;
                guard.store.spotify_auth.connected_account = auth.summary.display_name.clone();
                guard.store.spotify_auth.spotify_user_id = auth.summary.user_id.clone();
                guard.store.spotify_auth.product = auth.summary.product.clone();
                guard.store.spotify_auth.playlists_count = auth.summary.playlists_count;
                guard.store.spotify_auth.saved_tracks_count = auth.summary.saved_tracks_count;
                guard.store.spotify_auth.email_scope_consented = inc_email;
                if inc_email {
                    guard.store.spotify_auth.connected_email = auth.summary.email;
                } else {
                    guard.store.spotify_auth.connected_email.clear();
                }
                guard.active_platform = Platform::Spotify;
                let _ = guard.store.save();
                guard.status = format!("Connected Spotify ({label}) — integration in development.");
            }
            emit_snapshot(&app, &shared);
            emit_toast(&app, format!("Connected Spotify as {label}"), false);
        }
        Err(err) => {
            if let Ok(mut guard) = shared.lock() {
                guard.status = format!("Spotify sign-in incomplete: {err}");
            }
            emit_snapshot(&app, &shared);
            emit_toast(&app, format!("Spotify sign-in failed: {err}"), true);
        }
    });
    Ok(())
}

#[tauri::command]
fn sync_spotify_library(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let (client_id, access_token, refresh_token, expires_at, inc_email) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if !guard.is_spotify_signed_in() {
            return Err("Connect your Spotify account first.".to_string());
        }
        guard.status = "Refreshing Spotify profile & library counts...".to_string();
        (
            guard.store.spotify_auth.client_id.clone(),
            guard.store.spotify_auth.access_token.clone(),
            guard.store.spotify_auth.refresh_token.clone(),
            guard.store.spotify_auth.expires_at_unix,
            guard.store.spotify_auth.email_scope_consented,
        )
    };
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    thread::spawn(move || {
        let now = now_unix_secs();
        let mut active_token = access_token;
        let mut updated_tokens: Option<(String, String, u64)> = None;

        if (active_token.is_empty() || now + 60 >= expires_at) && !refresh_token.is_empty() {
            match refresh_spotify_access_token(&client_id, &refresh_token) {
                Ok((new_at, new_rt, exp)) => {
                    active_token = new_at.clone();
                    updated_tokens = Some((new_at, new_rt, exp));
                }
                Err(err) => {
                    emit_toast(&app, format!("Spotify refresh failed: {err}"), true);
                    return;
                }
            }
        }

        match fetch_spotify_profile_and_counts(&active_token) {
            Ok(summary) => {
                if let Ok(mut guard) = shared.lock() {
                    if let Some((at, rt, exp)) = updated_tokens {
                        guard.store.spotify_auth.access_token = at;
                        guard.store.spotify_auth.refresh_token = rt;
                        guard.store.spotify_auth.expires_at_unix = now_unix_secs() + exp;
                    }
                    guard.store.spotify_auth.connected_account = summary.display_name.clone();
                    guard.store.spotify_auth.spotify_user_id = summary.user_id.clone();
                    guard.store.spotify_auth.product = summary.product.clone();
                    guard.store.spotify_auth.playlists_count = summary.playlists_count;
                    guard.store.spotify_auth.saved_tracks_count = summary.saved_tracks_count;
                    if inc_email {
                        guard.store.spotify_auth.connected_email = summary.email.clone();
                    }
                    let _ = guard.store.save();
                    guard.status = format!(
                        "Spotify synced: {} playlists · {} saved tracks",
                        summary.playlists_count, summary.saved_tracks_count
                    );
                }
                emit_snapshot(&app, &shared);
                emit_toast(
                    &app,
                    format!(
                        "Spotify synced ({} playlists, {} liked tracks)",
                        summary.playlists_count, summary.saved_tracks_count
                    ),
                    false,
                );
            }
            Err(err) => {
                emit_toast(&app, format!("Spotify sync failed: {err}"), true);
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn open_spotify_login(
    app: AppHandle,
    state: State<'_, SharedState>,
    consented: bool,
) -> Result<(), String> {
    if !consented {
        return Err("Please review and accept the privacy consent before signing into Spotify.".to_string());
    }
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_auth.session_consent_accepted = true;
        if guard.store.theme_mode != ThemeMode::Spotify {
            guard.store.last_youtube_theme = Some(guard.store.theme_mode);
        }
        guard.active_platform = Platform::Spotify;
        guard.store.default_platform = Some(Platform::Spotify);
        guard.store.theme_mode = ThemeMode::Spotify;
        let _ = guard.store.save();
        guard.player.open_spotify_login();
        guard.status = "Enter your Spotify email & 2FA code in the Spotify sign-in window...".to_string();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn complete_spotify_login_manual(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_auth.session_connected = true;
        guard.store.spotify_auth.session_consent_accepted = true;
        if guard.store.spotify_auth.connected_account.trim().is_empty() {
            let fallback = if !guard.store.display_name.trim().is_empty() {
                guard.store.display_name.trim().to_string()
            } else {
                "Spotify Account".to_string()
            };
            guard.store.spotify_auth.connected_account = fallback;
        }
        if guard.store.theme_mode != ThemeMode::Spotify {
            guard.store.last_youtube_theme = Some(guard.store.theme_mode);
        }
        guard.active_platform = Platform::Spotify;
        guard.store.default_platform = Some(Platform::Spotify);
        guard.store.theme_mode = ThemeMode::Spotify;
        let _ = guard.store.save();
        guard.player.close_spotify_login();
        guard.status = "Signed in to Spotify — FREQ Spotify skin active.".to_string();
    }
    emit_snapshot(&app, &state);
    let _ = app.emit("spotify-login-complete", true);
    emit_toast(&app, "Signed in to Spotify!".to_string(), false);
    Ok(())
}

#[tauri::command]
fn close_spotify_login(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.player.close_spotify_login();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn sign_out_spotify(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_auth.session_connected = false;
        guard.store.spotify_auth.session_consent_accepted = false;
        guard.store.spotify_auth.access_token.clear();
        guard.store.spotify_auth.refresh_token.clear();
        guard.store.spotify_auth.expires_at_unix = 0;
        guard.store.spotify_auth.connected_account.clear();
        guard.store.spotify_auth.spotify_user_id.clear();
        guard.store.spotify_auth.connected_email.clear();
        guard.store.spotify_auth.email_scope_consented = false;
        guard.store.spotify_auth.product.clear();
        guard.store.spotify_auth.playlists_count = 0;
        guard.store.spotify_auth.saved_tracks_count = 0;
        guard.player.sign_out_spotify_session();
        if guard.active_platform == Platform::Spotify {
            guard.active_platform = Platform::YouTubeMusic;
            if guard.store.theme_mode == ThemeMode::Spotify {
                if let Some(prev_theme) = guard.store.last_youtube_theme {
                    guard.store.theme_mode = prev_theme;
                }
            }
        }
        let _ = guard.store.save();
        guard.status = "Signed out of Spotify.".to_string();
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, "Signed out of Spotify".to_string(), false);
    Ok(())
}

#[tauri::command]
fn set_active_platform(
    app: AppHandle,
    state: State<'_, SharedState>,
    platform: String,
) -> Result<(), String> {
    let target = match platform.trim() {
        "Spotify" => Platform::Spotify,
        _ => Platform::YouTubeMusic,
    };
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let switching = guard.active_platform != target;
        if target == Platform::Spotify {
            if guard.store.theme_mode != ThemeMode::Spotify {
                guard.store.last_youtube_theme = Some(guard.store.theme_mode);
            }
            guard.store.theme_mode = ThemeMode::Spotify;
        } else if guard.store.theme_mode == ThemeMode::Spotify {
            if let Some(prev_theme) = guard.store.last_youtube_theme {
                guard.store.theme_mode = prev_theme;
            }
        }
        if switching {
            guard.player.pause();
            guard.is_playing = false;
            guard.position_sec = 0.0;
            guard.tracks.clear();
            guard.selected_playlist_id = None;
        }
        guard.active_platform = target;
        guard.store.default_platform = Some(target);
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
async fn import_spotify_playlist_from_url(
    app: AppHandle,
    state: State<'_, SharedState>,
    url: String,
) -> Result<SpotifyImportedPlaylist, String> {
    let clean_url = url.trim().to_string();
    if clean_url.is_empty() {
        return Err("Paste a Spotify playlist URL first.".to_string());
    }
    let pl = tauri::async_runtime::spawn_blocking(move || {
        importer::fetch_spotify_playlist_native(&clean_url)
    })
    .await
    .map_err(|e| format!("Spotify import task failed: {e}"))??;

    let pl_out = pl.clone();
    let title = pl.title.clone();
    let count = pl.tracks.len();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_playlists.retain(|p| p.id != pl.id);
        guard.store.spotify_playlists.insert(0, pl);
        let _ = guard.store.save();
        guard.status = format!("Imported Spotify playlist \"{title}\" ({count} tracks).");
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, format!("Imported \"{title}\" ({count} tracks)"), false);
    Ok(pl_out)
}

#[tauri::command]
fn import_spotify_playlist_from_csv(
    app: AppHandle,
    state: State<'_, SharedState>,
    title: String,
    raw_text: String,
) -> Result<SpotifyImportedPlaylist, String> {
    let pl = importer::parse_spotify_csv_native(&title, &raw_text)?;
    let pl_out = pl.clone();
    let pl_title = pl.title.clone();
    let count = pl.tracks.len();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_playlists.insert(0, pl);
        let _ = guard.store.save();
        guard.status = format!("Imported Spotify playlist \"{pl_title}\" ({count} tracks).");
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, format!("Imported \"{pl_title}\" ({count} tracks)"), false);
    Ok(pl_out)
}

#[tauri::command]
fn delete_spotify_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.spotify_playlists.retain(|p| p.id != playlist_id);
        let _ = guard.store.save();
        guard.status = "Removed imported Spotify playlist.".to_string();
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, "Playlist removed".to_string(), false);
    Ok(())
}

#[tauri::command]
fn rename_spotify_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
    new_title: String,
) -> Result<(), String> {
    let clean = new_title.trim().to_string();
    if clean.is_empty() {
        return Err("Playlist name cannot be empty.".to_string());
    }
    let mut found = false;
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        for pl in &mut guard.store.spotify_playlists {
            if pl.id == playlist_id {
                pl.title = clean.clone();
                found = true;
            }
        }
        if found {
            let _ = guard.store.save();
            guard.status = format!("Renamed playlist to '{clean}'.");
        }
    }
    if !found {
        return Err("Spotify playlist not found.".to_string());
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, format!("Renamed playlist to '{clean}'."), false);
    Ok(())
}

#[tauri::command]
fn remove_track_from_spotify_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
    track_id: Option<String>,
    track_title: Option<String>,
    track_artist: Option<String>,
    track_index: Option<usize>,
) -> Result<(), String> {
    let tid = track_id.unwrap_or_default().trim().to_string();
    let ttitle = track_title.unwrap_or_default().trim().to_string();
    let tartist = track_artist.unwrap_or_default().trim().to_string();
    let mut removed_title = String::new();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(pl) = guard.store.spotify_playlists.iter_mut().find(|p| p.id == playlist_id) {
            let pos = if let Some(idx) = track_index.filter(|&i| i < pl.tracks.len()) {
                let candidate = &pl.tracks[idx];
                let id_ok = tid.is_empty() || candidate.id == tid;
                let title_ok = ttitle.is_empty() || candidate.title.eq_ignore_ascii_case(&ttitle);
                if id_ok && title_ok {
                    Some(idx)
                } else {
                    pl.tracks.iter().position(|t| {
                        (!tid.is_empty() && t.id == tid)
                            || (!ttitle.is_empty()
                                && t.title.eq_ignore_ascii_case(&ttitle)
                                && (tartist.is_empty() || t.artist.eq_ignore_ascii_case(&tartist)))
                    })
                }
            } else {
                pl.tracks.iter().position(|t| {
                    (!tid.is_empty() && t.id == tid)
                        || (!ttitle.is_empty()
                            && t.title.eq_ignore_ascii_case(&ttitle)
                            && (tartist.is_empty() || t.artist.eq_ignore_ascii_case(&tartist)))
                })
            };

            if let Some(i) = pos {
                let removed = pl.tracks.remove(i);
                removed_title = removed.title.clone();
                if !removed.thumbnail_url.is_empty() && pl.cover_url == removed.thumbnail_url {
                    pl.cover_url = pl
                        .tracks
                        .iter()
                        .find(|t| !t.thumbnail_url.trim().is_empty())
                        .map(|t| t.thumbnail_url.clone())
                        .unwrap_or_default();
                }
            }
        }
        if !removed_title.is_empty() {
            let _ = guard.store.save();
            guard.status = format!("Removed '{removed_title}' from playlist.");
        }
    }
    if removed_title.is_empty() {
        return Err("Track not found in playlist.".to_string());
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, format!("Removed '{removed_title}' from playlist."), false);
    Ok(())
}

#[tauri::command]
fn toggle_spotify_like(
    app: AppHandle,
    state: State<'_, SharedState>,
    track: SpotifyTrackItem,
) -> Result<bool, String> {
    let added;
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(pos) = guard
            .store
            .spotify_liked_tracks
            .iter()
            .position(|t| t.id == track.id || (t.title.eq_ignore_ascii_case(&track.title) && t.artist.eq_ignore_ascii_case(&track.artist)))
        {
            guard.store.spotify_liked_tracks.remove(pos);
            added = false;
        } else {
            guard.store.spotify_liked_tracks.insert(0, track);
            added = true;
        }
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    emit_toast(
        &app,
        if added { "Saved to Spotify Liked Songs".to_string() } else { "Removed from Liked Songs".to_string() },
        false,
    );
    Ok(added)
}

#[tauri::command]
fn record_spotify_play(
    app: AppHandle,
    state: State<'_, SharedState>,
    track: SpotifyTrackItem,
) -> Result<(), String> {
    let genres = if !track.genre.trim().is_empty() {
        vec![track.genre.clone()]
    } else {
        infer_genres_from_metadata(&track.artist, &track.title, &track.album)
    };
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let _ = guard.store.record_play(
            Platform::Spotify,
            track.title.clone(),
            track.artist.clone(),
            track.album.clone(),
            genres,
            track.id.clone(),
            track.thumbnail_url.clone(),
            track.duration_sec,
        );
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn open_session_login(state: State<'_, SharedState>) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let vol = guard.store.volume;
    guard.player.open_session_login(vol);
    Ok(())
}

#[tauri::command]
fn close_session_login(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.yt_auth.yt_session_connected = true;
        let _ = guard.store.save();
        guard.player.close_session_login();
        guard.status = "Audio session saved. FREQ engine is now headless.".to_string();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn select_track(app: AppHandle, state: State<'_, SharedState>, idx: usize) -> Result<(), String> {
    select_track_internal(app, state.inner().clone(), idx);
    Ok(())
}

fn trigger_artist_graph_fetch(app: AppHandle, state: SharedState) {
    let target_artist = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let clean = clean_artist_name(&guard.current_track().artist);
        let key = clean.to_lowercase();
        if key.is_empty() || key == "youtube music" || guard.graph_fetching_artists.contains(&key) {
            return;
        }
        let now = now_unix_secs();
        if let Some(existing) = guard.store.artist_graphs.get(&key) {
            let age = now.saturating_sub(existing.updated_at);
            if age < 7 * 86_400 && (!existing.related_artists.is_empty() || !existing.youtube_verified_tracks.is_empty()) {
                return;
            }
        }
        guard.graph_fetching_artists.insert(key);
        clean
    };

    let _ = thread::Builder::new()
        .name("artist-graph-discovery".to_string())
        .spawn(move || {
            let key = target_artist.to_lowercase();
            let graph = fetch_artist_graph_zero_quota(&target_artist);
            let mut updated = false;
            if let Ok(mut guard) = state.lock() {
                guard.graph_fetching_artists.remove(&key);
                if !graph.related_artists.is_empty() || !graph.youtube_verified_tracks.is_empty() || !graph.genres.is_empty() {
                    // Promote verified peer tracks into discovered_tracks (deduplicated)
                    if !graph.youtube_verified_tracks.is_empty() {
                        let mut merged: Vec<TrackItem> = Vec::new();
                        let mut seen: HashSet<String> = HashSet::new();
                        for tr in &graph.youtube_verified_tracks {
                            let vk = tr.video_id.trim().to_lowercase();
                            if !vk.is_empty() && seen.insert(vk) {
                                merged.push(tr.clone());
                            }
                        }
                        for existing in &guard.discovered_tracks {
                            if merged.len() >= 28 {
                                break;
                            }
                            let vk = existing.video_id.trim().to_lowercase();
                            if vk.is_empty() || seen.insert(vk) {
                                merged.push(existing.clone());
                            }
                        }
                        guard.discovered_tracks = merged.clone();
                        guard.store.cached_buffet.discovered_tracks = merged;
                    }

                    // Promote zero-quota community playlists into buffet cache
                    if !graph.community_playlists.is_empty() {
                        let mut merged_cp: Vec<CachedCommunityPlaylist> = Vec::new();
                        let mut seen_cp: HashSet<String> = HashSet::new();
                        for cp in &graph.community_playlists {
                            if seen_cp.insert(cp.id.clone()) {
                                merged_cp.push(cp.clone());
                            }
                        }
                        for existing in &guard.store.cached_buffet.community_playlists {
                            if merged_cp.len() >= 12 {
                                break;
                            }
                            if seen_cp.insert(existing.id.clone()) {
                                merged_cp.push(existing.clone());
                            }
                        }
                        guard.store.cached_buffet.community_playlists = merged_cp;
                    }

                    // Enrich recent generic scrobbles for this artist with real MusicBrainz sub-genres
                    if !graph.genres.is_empty() {
                        for sc in guard.store.scrobbles.iter_mut().rev().take(24) {
                            if clean_artist_name(&sc.artist).eq_ignore_ascii_case(&target_artist) {
                                let generic_only = sc.genres.is_empty()
                                    || sc.genres.iter().all(|g| {
                                        g.eq_ignore_ascii_case("YouTube Music")
                                            || g.eq_ignore_ascii_case("Music")
                                            || g.eq_ignore_ascii_case("Unknown")
                                    });
                                if generic_only {
                                    sc.genres = graph.genres.iter().take(3).cloned().collect();
                                }
                            }
                        }
                    }

                    // Keep artist graph cache compact (max 240 most recent artists)
                    guard.store.artist_graphs.insert(key, graph);
                    if guard.store.artist_graphs.len() > 240 {
                        let mut entries: Vec<(String, u64)> = guard
                            .store
                            .artist_graphs
                            .iter()
                            .map(|(k, v)| (k.clone(), v.updated_at))
                            .collect();
                        entries.sort_by_key(|(_, ts)| *ts);
                        let excess = guard.store.artist_graphs.len().saturating_sub(240);
                        for (old_k, _) in entries.into_iter().take(excess) {
                            guard.store.artist_graphs.remove(&old_k);
                        }
                    }
                    let _ = guard.store.save();
                    updated = true;
                }
            }
            if updated {
                emit_snapshot(&app, &state);
            }
        });
}

fn spawn_vibe_radio_fill(app: AppHandle, state: SharedState, seed_artist: String, seed_title: String, mood_context: String) {
    let (exclude_ids, peer_artists, effective_mood, cached_genre_tracks, suppressed_set): (
        HashSet<String>,
        Vec<String>,
        String,
        Vec<TrackItem>,
        HashSet<String>,
    ) = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.radio_fetching {
            return;
        }
        guard.radio_fetching = true;

        let mut ids: HashSet<String> = guard
            .tracks
            .iter()
            .map(|t| t.video_id.trim().to_string())
            .filter(|v| !v.is_empty())
            .collect();
        for d in &guard.store.disliked_video_ids {
            let trimmed = d.trim();
            if !trimmed.is_empty() {
                ids.insert(trimmed.to_string());
            }
        }
        let suppressed: HashSet<String> = guard
            .store
            .suppressed_artists
            .iter()
            .map(|a| clean_artist_name(a).to_lowercase())
            .filter(|a| !a.is_empty())
            .collect();

        // Resolve the active genre lock (explicit mood_context wins; otherwise infer from seed artist graph or metadata)
        let resolved_mood = if !mood_context.trim().is_empty() {
            mood_context.trim().to_string()
        } else {
            let seed_key = clean_artist_name(&seed_artist).to_lowercase();
            guard
                .store
                .artist_graphs
                .get(&seed_key)
                .and_then(|g| g.genres.iter().find(|x| !x.trim().is_empty()).cloned())
                .or_else(|| {
                    infer_genres_from_metadata(&seed_artist, &seed_title, "")
                        .into_iter()
                        .next()
                })
                .unwrap_or_default()
        };
        let target_family = genre_family_for_label(&resolved_mood).unwrap_or("");
        let allow_podcast = target_family == "podcast";

        // Filter peer artists so cross-genre collaborators never leak into a locked genre discovery radio
        let mut peers: Vec<String> = guard
            .graph_peers_for(&seed_artist)
            .into_iter()
            .map(|(name, _, _)| name)
            .filter(|peer| {
                let pkey = clean_artist_name(peer).to_lowercase();
                if suppressed.contains(&pkey) {
                    return false;
                }
                if target_family.is_empty() {
                    return true;
                }
                if let Some(pg) = guard.store.artist_graphs.get(&pkey) {
                    let fams: Vec<&str> = pg
                        .genres
                        .iter()
                        .filter_map(|g| genre_family_for_label(g))
                        .collect();
                    if !fams.is_empty() {
                        return fams.contains(&target_family);
                    }
                }
                let inferred_fams: Vec<&str> = infer_genres_from_metadata(peer, "", "")
                    .into_iter()
                    .filter_map(|g| genre_family_for_label(&g))
                    .collect();
                inferred_fams.is_empty() || inferred_fams.contains(&target_family)
            })
            .take(6)
            .collect();

        // Supplement with curated genre peers if the artist graph has few peers in this genre
        if !target_family.is_empty() && peers.len() < 4 {
            let curated = curated_peers_for_family(target_family);
            if !curated.is_empty() {
                let offset = (now_unix_secs() as usize / 60) % curated.len();
                for step in 0..curated.len() {
                    if peers.len() >= 6 {
                        break;
                    }
                    let cand = curated[(offset + step) % curated.len()];
                    if !cand.eq_ignore_ascii_case(&seed_artist)
                        && !peers.iter().any(|p| p.eq_ignore_ascii_case(cand))
                        && !suppressed.contains(&cand.to_lowercase())
                    {
                        peers.push(cand.to_string());
                    }
                }
            }
        }

        // Gather already-verified local buffet/graph tracks strictly matching target_family
        let mut local_matches: Vec<TrackItem> = Vec::new();
        if !target_family.is_empty() {
            let mut local_seen = ids.clone();
            for dt in &guard.discovered_tracks {
                let vid = dt.video_id.trim().to_string();
                if vid.len() != 11 || !local_seen.insert(vid) {
                    continue;
                }
                let akey = clean_artist_name(&dt.artist).to_lowercase();
                if suppressed.contains(&akey) {
                    continue;
                }
                let known_g = guard.store.artist_graphs.get(&akey).map(|g| g.genres.as_slice());
                if let Some(score) = track_coherence_score(dt, target_family, known_g, allow_podcast) {
                    if score >= 100 {
                        let mut c = dt.clone();
                        if c.genre.trim().is_empty() {
                            c.genre = resolved_mood.clone();
                        }
                        local_matches.push(c);
                        if local_matches.len() >= 4 {
                            break;
                        }
                    }
                }
            }
        }

        (ids, peers, resolved_mood, local_matches, suppressed)
    };

    let _ = thread::Builder::new()
        .name("vibe-radio-fill".to_string())
        .spawn(move || {
            let mut combined: Vec<TrackItem> = cached_genre_tracks;
            let mut exclude_after_local = exclude_ids;
            for tr in &combined {
                exclude_after_local.insert(tr.video_id.trim().to_string());
            }

            let need = 14usize.saturating_sub(combined.len());
            if need > 0 {
                let fetched = if !peer_artists.is_empty() {
                    fetch_vibe_radio_tracks_with_peers(
                        &seed_artist,
                        &seed_title,
                        &effective_mood,
                        &peer_artists,
                        &exclude_after_local,
                        need,
                    )
                } else {
                    fetch_vibe_radio_tracks(
                        &seed_artist,
                        &seed_title,
                        &effective_mood,
                        &exclude_after_local,
                        need,
                    )
                };
                combined.extend(fetched);
            }

            let mut appended = 0usize;
            if let Ok(mut guard) = state.lock() {
                guard.radio_fetching = false;
                if guard.radio_mode && !combined.is_empty() {
                    let locked_ctx = if !guard.radio_mood_context.trim().is_empty() {
                        guard.radio_mood_context.clone()
                    } else {
                        effective_mood.clone()
                    };
                    let filtered = filter_tracks_for_genre_coherence(
                        combined,
                        &locked_ctx,
                        Some(&guard.store.artist_graphs),
                        2,
                    );
                    let mut existing: HashSet<String> = guard
                        .tracks
                        .iter()
                        .map(|t| t.video_id.trim().to_string())
                        .collect();
                    let mut existing_sigs: HashSet<String> = guard.played_session_track_sigs.clone();
                    for qt in &guard.tracks {
                        let qa = clean_artist_name(&qt.artist).to_lowercase();
                        let qb = canonical_base_song_title(&qt.title);
                        if !qb.is_empty() {
                            existing_sigs.insert(format!("sig::{qa}::{qb}"));
                        }
                    }
                    for d in &guard.store.disliked_video_ids {
                        existing.insert(d.trim().to_string());
                    }
                    for tr in filtered {
                        let akey = clean_artist_name(&tr.artist).to_lowercase();
                        if suppressed_set.contains(&akey) {
                            continue;
                        }
                        let vid = tr.video_id.trim().to_string();
                        if existing.contains(&vid) || guard.played_session_track_sigs.contains(&format!("vid::{vid}")) {
                            continue;
                        }
                        let btit = canonical_base_song_title(&tr.title);
                        let sig = format!("sig::{akey}::{btit}");
                        if !btit.is_empty() && !existing_sigs.insert(sig) {
                            continue;
                        }
                        if existing.insert(vid) {
                            guard.tracks.push(tr);
                            appended += 1;
                        }
                    }
                }
            }
            if appended > 0 {
                emit_snapshot(&app, &state);
            }
        });
}

#[tauri::command]
fn play_or_inject_track(
    app: AppHandle,
    state: State<'_, SharedState>,
    track: TrackItem,
    context_query: Option<String>,
) -> Result<(), String> {
    let raw_mood_ctx = context_query.unwrap_or_default().trim().to_string();
    let seed_artist = clean_artist_name(&track.artist);
    let seed_title = track.title.trim().to_string();

    if track.video_id.trim().is_empty() {
        let label = format!("{} — {}", track.artist, track.title);
        {
            let mut guard = state.lock().map_err(|e| e.to_string())?;
            guard.tracks = vec![track];
            guard.selected_playlist_id = None;
            guard.radio_mode = true;
            guard.radio_fetching = false;
            guard.radio_seed_label = format!("Radio • {label}");
            guard.radio_mood_context = raw_mood_ctx;
            guard.status = format!("Verifying official audio for '{label}'...");
        }
        select_track_internal(app, state.inner().clone(), 0);
        return Ok(());
    }

    let mood_ctx = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        if !raw_mood_ctx.is_empty() {
            raw_mood_ctx
        } else if genre_family_for_label(&track.genre).is_some() {
            track.genre.trim().to_string()
        } else {
            let akey = seed_artist.to_lowercase();
            guard
                .store
                .artist_graphs
                .get(&akey)
                .and_then(|g| g.genres.iter().find(|x| genre_family_for_label(x).is_some()).cloned())
                .or_else(|| {
                    infer_genres_from_metadata(&seed_artist, &seed_title, "")
                        .into_iter()
                        .next()
                })
                .unwrap_or_default()
        }
    };

    let radio_label = if !mood_ctx.is_empty() {
        format!("Discover Radio • {mood_ctx}")
    } else if !seed_artist.is_empty() && !seed_artist.eq_ignore_ascii_case("YouTube Music") {
        format!("Vibe Radio • {seed_artist}")
    } else {
        format!("Vibe Radio • {seed_title}")
    };

    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.selected_playlist_id = None;
        guard.tracks = vec![track];
        guard.current_idx = 0;
        guard.radio_mode = true;
        guard.radio_seed_label = radio_label;
        guard.radio_mood_context = mood_ctx.clone();
        guard.radio_fetching = false;
    }

    select_track_internal(app.clone(), state.inner().clone(), 0);
    spawn_vibe_radio_fill(app, state.inner().clone(), seed_artist, seed_title, mood_ctx);
    Ok(())
}

#[tauri::command]
fn set_video_audio_mode(
    app: AppHandle,
    state: State<'_, SharedState>,
    active: bool,
    resume_native: Option<bool>,
    seek_sec: Option<f32>,
) -> Result<(), String> {
    let need_select = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.video_audio_active = active;
        if active {
            // Video iframe is the sole audio layer — unconditionally pause the native engine
            guard.is_playing = false;
            guard.player.pause();
            if let Some(sec) = seek_sec {
                if sec.is_finite() && sec >= 0.0 {
                    guard.position_sec = sec;
                }
            }
            let track = guard.current_track();
            if !track.title.is_empty() {
                guard.status = format!("Video Audio: {} — {}", track.artist, track.title);
            }
            None
        } else if resume_native.unwrap_or(false) && !guard.tracks.is_empty() {
            // Returning to official native track audio
            let track = guard.current_track();
            let vid = track.video_id.trim().to_string();
            let vol = guard.store.volume;
            let seek_clamped = seek_sec
                .filter(|s| s.is_finite() && *s >= 0.0)
                .map(|s| s.max(0.0));
            if !vid.is_empty() {
                if guard.loaded_native_video_id != vid {
                    guard.loaded_native_video_id = vid.clone();
                    guard.player.load_video(&vid, vol);
                    if let Some(s) = seek_clamped {
                        guard.position_sec = s;
                        if s > 1.0 {
                            guard.player.seek_to(s);
                        }
                    }
                } else {
                    if let Some(s) = seek_clamped {
                        guard.position_sec = s;
                        guard.player.seek_to(s);
                    }
                    guard.player.play();
                }
                guard.is_playing = true;
                guard.status = format!("Playing: {} — {}", track.artist, track.title);
                None
            } else {
                guard.is_playing = false;
                Some(guard.current_idx)
            }
        } else {
            guard.is_playing = false;
            guard.player.pause();
            if let Some(sec) = seek_sec {
                if sec.is_finite() && sec >= 0.0 {
                    guard.position_sec = sec;
                }
            }
            guard.status = "Paused".to_string();
            None
        }
    };
    if let Some(idx) = need_select {
        select_track_internal(app, state.inner().clone(), idx);
    } else {
        emit_snapshot(&app, &state);
    }
    Ok(())
}

#[tauri::command]
fn set_playback_playing(
    app: AppHandle,
    state: State<'_, SharedState>,
    playing: bool,
    seek_sec: Option<f32>,
) -> Result<(), String> {
    let need_select = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(());
        }
        if !playing || guard.video_audio_active {
            guard.is_playing = false;
            guard.player.pause();
            if let Some(sec) = seek_sec {
                if sec.is_finite() && sec >= 0.0 {
                    guard.position_sec = sec;
                }
            }
            if !guard.video_audio_active {
                guard.status = "Paused".to_string();
            }
            None
        } else {
            let track = guard.current_track();
            let vid = track.video_id.trim().to_string();
            let vol = guard.store.volume;
            if !vid.is_empty() {
                if guard.loaded_native_video_id != vid {
                    guard.loaded_native_video_id = vid.clone();
                    guard.player.load_video(&vid, vol);
                } else {
                    guard.player.play();
                }
                if let Some(sec) = seek_sec {
                    if sec.is_finite() && sec >= 0.0 {
                        guard.position_sec = sec;
                        guard.player.seek_to(sec);
                    }
                }
                guard.is_playing = true;
                guard.status = format!("Playing: {} — {}", track.artist, track.title);
                None
            } else {
                guard.is_playing = false;
                Some(guard.current_idx)
            }
        }
    };
    if let Some(idx) = need_select {
        select_track_internal(app, state.inner().clone(), idx);
    } else {
        emit_snapshot(&app, &state);
    }
    Ok(())
}

#[tauri::command]
fn toggle_play_pause(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let (need_select, route_video) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(());
        }
        if guard.video_audio_active {
            guard.is_playing = false;
            guard.player.pause();
            (None, true)
        } else {
            let track = guard.current_track();
            guard.is_playing = !guard.is_playing;
            if guard.is_playing {
                if !track.video_id.trim().is_empty() {
                    if guard.loaded_native_video_id != track.video_id {
                        let vol = guard.store.volume;
                        guard.loaded_native_video_id = track.video_id.clone();
                        guard.player.load_video(&track.video_id, vol);
                    } else {
                        guard.player.play();
                    }
                    guard.status = format!("Playing: {} — {}", track.artist, track.title);
                    (None, false)
                } else {
                    guard.is_playing = false;
                    (Some(guard.current_idx), false)
                }
            } else {
                guard.player.pause();
                guard.status = "Paused".to_string();
                (None, false)
            }
        }
    };
    if route_video {
        let _ = app.emit("video-audio-control", "toggle");
    } else if let Some(idx) = need_select {
        select_track_internal(app, state.inner().clone(), idx);
    } else {
        emit_snapshot(&app, &state);
    }
    Ok(())
}

#[tauri::command]
fn next_track(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let (next_idx, route_video_restart) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(());
        }
        if guard.repeat_one {
            guard.position_sec = 0.0;
            guard.listened_sec = 0.0;
            guard.scrobbled_this_track = false;
            if guard.video_audio_active {
                guard.is_playing = false;
                guard.player.pause();
                (None, true)
            } else {
                guard.is_playing = true;
                guard.player.seek_to(0.0);
                guard.player.play();
                (None, false)
            }
        } else {
            (guard.pick_next_non_duplicate_idx(false), false)
        }
    };
    if route_video_restart {
        let _ = app.emit("video-audio-control", "restart");
        emit_snapshot(&app, &state);
    } else if let Some(idx) = next_idx {
        select_track_internal(app, state.inner().clone(), idx);
    } else {
        emit_snapshot(&app, &state);
    }
    Ok(())
}

#[tauri::command]
fn prev_track(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let prev_idx = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(());
        }
        if guard.current_idx == 0 {
            guard.tracks.len() - 1
        } else {
            guard.current_idx - 1
        }
    };
    select_track_internal(app, state.inner().clone(), prev_idx);
    Ok(())
}

#[tauri::command]
fn seek_to(app: AppHandle, state: State<'_, SharedState>, sec: f32) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(());
        }
        guard.position_sec = sec.max(0.0);
        guard.player.seek_to(sec.max(0.0));
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn set_volume(state: State<'_, SharedState>, volume: f32, persist: Option<bool>) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let vol = volume.clamp(0.0, 1.0);
    guard.store.volume = vol;
    if vol > 0.01 {
        guard.pre_mute_volume = vol;
    }
    guard.player.set_volume(vol);
    if persist.unwrap_or(true) {
        let _ = guard.store.save();
    }
    Ok(())
}

#[tauri::command]
fn set_eq(
    state: State<'_, SharedState>,
    enabled: bool,
    preamp: f32,
    bands: Vec<f32>,
) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    guard.player.set_eq(enabled, preamp, bands);
    Ok(())
}

#[tauri::command]
fn get_default_music_dir() -> Option<String> {
    local_files::default_music_dir()
}

#[tauri::command]
async fn pick_local_music_folder() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(local_files::pick_folder_dialog)
        .await
        .map_err(|e| format!("Folder picker worker failed: {e}"))?
}

#[tauri::command]
async fn scan_local_folders(folders: Vec<String>) -> Result<local_files::LocalScanResult, String> {
    tauri::async_runtime::spawn_blocking(move || local_files::scan_folders(&folders))
        .await
        .map_err(|e| format!("Local scan worker failed: {e}"))
}

#[tauri::command]
fn pause_remote_player(state: State<'_, SharedState>) -> Result<(), String> {
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    guard.is_playing = false;
    guard.player.pause();
    Ok(())
}

fn toggle_play_pause_internal(app: AppHandle, state: SharedState) {
    let (need_select, route_video) = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.tracks.is_empty() {
            return;
        }
        if guard.video_audio_active {
            guard.is_playing = false;
            guard.player.pause();
            (None, true)
        } else {
            let track = guard.current_track();
            guard.is_playing = !guard.is_playing;
            if guard.is_playing {
                if !track.video_id.trim().is_empty() {
                    if guard.loaded_native_video_id != track.video_id {
                        let vol = guard.store.volume;
                        guard.loaded_native_video_id = track.video_id.clone();
                        guard.player.load_video(&track.video_id, vol);
                    } else {
                        guard.player.play();
                    }
                    guard.status = format!("Playing: {} — {}", track.artist, track.title);
                    (None, false)
                } else {
                    guard.is_playing = false;
                    (Some(guard.current_idx), false)
                }
            } else {
                guard.player.pause();
                guard.status = "Paused".to_string();
                (None, false)
            }
        }
    };
    if route_video {
        let _ = app.emit("video-audio-control", "toggle");
    } else if let Some(idx) = need_select {
        select_track_internal(app, state, idx);
    } else {
        emit_snapshot(&app, &state);
    }
}

fn pause_playback_internal(app: AppHandle, state: SharedState) {
    let mut route_video = false;
    if let Ok(mut guard) = state.lock() {
        if guard.tracks.is_empty() {
            return;
        }
        route_video = guard.video_audio_active;
        guard.is_playing = false;
        guard.player.pause();
        guard.status = "Paused".to_string();
    }
    if route_video {
        let _ = app.emit("video-audio-control", "pause");
    }
    emit_snapshot(&app, &state);
}

fn next_track_internal(app: AppHandle, state: SharedState) {
    let (next_idx, route_video_restart) = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.tracks.is_empty() {
            return;
        }
        if guard.repeat_one {
            guard.position_sec = 0.0;
            guard.listened_sec = 0.0;
            guard.scrobbled_this_track = false;
            if guard.video_audio_active {
                guard.is_playing = false;
                guard.player.pause();
                (None, true)
            } else {
                guard.is_playing = true;
                guard.player.seek_to(0.0);
                guard.player.play();
                (None, false)
            }
        } else {
            (guard.pick_next_non_duplicate_idx(false), false)
        }
    };
    if route_video_restart {
        let _ = app.emit("video-audio-control", "restart");
        emit_snapshot(&app, &state);
    } else if let Some(idx) = next_idx {
        select_track_internal(app, state, idx);
    } else {
        emit_snapshot(&app, &state);
    }
}

fn prev_track_internal(app: AppHandle, state: SharedState) {
    let prev_idx = {
        let guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if guard.tracks.is_empty() {
            return;
        }
        if guard.current_idx == 0 {
            guard.tracks.len() - 1
        } else {
            guard.current_idx - 1
        }
    };
    select_track_internal(app, state, prev_idx);
}

fn adjust_volume_internal(app: AppHandle, state: SharedState, delta: f32) {
    if let Ok(mut guard) = state.lock() {
        let next = ((guard.store.volume + delta) * 100.0).round() / 100.0;
        let clamped = next.clamp(0.0, 1.0);
        guard.store.volume = clamped;
        if clamped > 0.01 {
            guard.pre_mute_volume = clamped;
        }
        guard.player.set_volume(clamped);
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
}

fn toggle_mute_internal(app: AppHandle, state: SharedState) {
    if let Ok(mut guard) = state.lock() {
        let next = if guard.store.volume > 0.005 {
            guard.pre_mute_volume = guard.store.volume;
            0.0
        } else {
            if guard.pre_mute_volume > 0.01 {
                guard.pre_mute_volume
            } else {
                0.75
            }
        };
        guard.store.volume = next;
        guard.player.set_volume(next);
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
}

fn seek_relative_internal(app: AppHandle, state: SharedState, delta_sec: f32) {
    if let Ok(mut guard) = state.lock() {
        if guard.tracks.is_empty() {
            return;
        }
        let dur = guard.current_track().duration_sec as f32;
        let max_pos = if dur > 1.0 { (dur - 1.0).max(0.0) } else { 36000.0 };
        let next = (guard.position_sec + delta_sec).clamp(0.0, max_pos);
        guard.position_sec = next;
        guard.player.seek_to(next);
    }
    emit_snapshot(&app, &state);
}

fn should_fire_media_action(state: &SharedState, key: &str, cooldown_ms: u64) -> bool {
    if let Ok(mut guard) = state.lock() {
        let now = Instant::now();
        if let Some(prev) = guard.last_media_action.get(key) {
            if now.duration_since(*prev) < Duration::from_millis(cooldown_ms) {
                return false;
            }
        }
        guard.last_media_action.insert(key.to_string(), now);
        true
    } else {
        true
    }
}

fn dispatch_media_action_internal(app: AppHandle, state: SharedState, action: &str) {
    match action {
        "play_pause" => {
            if should_fire_media_action(&state, "play_pause", 180) {
                toggle_play_pause_internal(app, state);
            }
        }
        "stop" => {
            if should_fire_media_action(&state, "stop", 180) {
                pause_playback_internal(app, state);
            }
        }
        "next" => {
            if should_fire_media_action(&state, "next", 200) {
                next_track_internal(app, state);
            }
        }
        "prev" => {
            if should_fire_media_action(&state, "prev", 200) {
                prev_track_internal(app, state);
            }
        }
        "vol_up" => {
            if should_fire_media_action(&state, "vol_up", 60) {
                adjust_volume_internal(app, state, 0.05);
            }
        }
        "vol_down" => {
            if should_fire_media_action(&state, "vol_down", 60) {
                adjust_volume_internal(app, state, -0.05);
            }
        }
        "mute" => {
            if should_fire_media_action(&state, "mute", 180) {
                toggle_mute_internal(app, state);
            }
        }
        "seek_fwd" => {
            if should_fire_media_action(&state, "seek_fwd", 120) {
                seek_relative_internal(app, state, 10.0);
            }
        }
        "seek_back"
            if should_fire_media_action(&state, "seek_back", 120) => {
                seek_relative_internal(app, state, -10.0);
            }
        _ => {}
    }
}

#[tauri::command]
fn dismiss_import_onboarding(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.playlist_import_onboarding_done = true;
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn apply_imported_taste(
    app: AppHandle,
    state: State<'_, SharedState>,
    top_artists: Vec<importer::ArtistWeight>,
) -> Result<(), String> {
    if top_artists.is_empty() {
        return Err("No favorite artists detected to seed.".to_string());
    }
    let count = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let mut existing_lower: HashSet<String> = guard
            .store
            .taste_seeds
            .iter()
            .map(|s| s.trim().to_lowercase())
            .collect();
        let mut added = 0usize;
        for aw in top_artists.iter().take(10) {
            let clean = aw.artist.trim();
            if clean.is_empty() {
                continue;
            }
            let entry = guard
                .store
                .artist_counts
                .entry(clean.to_string())
                .or_insert(0);
            *entry = entry.saturating_add(aw.score.max(1));
            if existing_lower.insert(clean.to_lowercase()) {
                guard.store.taste_seeds.push(clean.to_string());
                added += 1;
            }
        }
        guard.store.taste_onboarding_done = true;
        guard.store.playlist_import_onboarding_done = true;
        let _ = guard.store.save();
        added.max(top_artists.len().min(10))
    };
    emit_toast(
        &app,
        format!("Seeded your top {count} favorite artists — building personalized mixes on Home!"),
        false,
    );
    emit_snapshot(&app, &state);
    bootstrap_profile(app, state)
}

#[tauri::command]
fn preview_playlist_import(
    source: String,
    input: String,
    mode: String,
    raw_text: String,
) -> Result<importer::ImportPreview, String> {
    importer::preview_import(&source, &input, &mode, &raw_text)
}

#[tauri::command]
fn execute_playlist_import(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_title: String,
    privacy: String,
    tracks: Vec<importer::ImportedTrack>,
    priority_focus: String,
    batch_size: usize,
) -> Result<(), String> {
    if tracks.is_empty() {
        return Err("No tracks to import.".to_string());
    }
    let shared = state.inner().clone();
    let app_bg = app.clone();
    let title_clean = if playlist_title.trim().is_empty() {
        "FREQ Imported Playlist".to_string()
    } else {
        playlist_title.trim().to_string()
    };
    let focus_clean = priority_focus.trim().to_string();
    let wave_limit = batch_size.clamp(15, 100);

    let _ = thread::Builder::new()
        .name("playlist-importer".to_string())
        .spawn(move || {
            let emit_prog = |ev: importer::ImportProgressEvent| {
                let _ = app_bg.emit("import-progress", ev);
            };

            let ordered = importer::prioritize_tracks(tracks, &focus_clean);
            let total_all = ordered.len();
            let first_wave_len = total_all.min(wave_limit);
            let first_wave: Vec<importer::ImportedTrack> = ordered[..first_wave_len].to_vec();
            let mut deferred: Vec<PendingPlaylistTrack> = ordered[first_wave_len..]
                .iter()
                .map(|t| PendingPlaylistTrack {
                    artist: t.artist.clone(),
                    title: t.title.clone(),
                })
                .collect();

            let token = {
                let mut guard = match shared.lock() {
                    Ok(g) => g,
                    Err(_) => return,
                };
                match api::ensure_valid_access_token(&mut guard.store.yt_auth) {
                    Ok(t) => {
                        let _ = guard.store.save();
                        t
                    }
                    Err(e) => {
                        emit_prog(importer::ImportProgressEvent {
                            phase: "error".to_string(),
                            current: 0,
                            total: first_wave.len(),
                            matched: 0,
                            failed: 0,
                            queued_remaining: deferred.len(),
                            message: "Please connect your YouTube Google account first.".to_string(),
                            playlist_title: title_clean.clone(),
                            playlist_id: String::new(),
                            done: true,
                            error: Some(e),
                            unmatched_tracks: Vec::new(),
                        });
                        return;
                    }
                }
            };

            let local_vid_map: HashMap<String, String> = {
                let mut map = HashMap::new();
                if let Ok(guard) = shared.lock() {
                    for t in guard
                        .liked_tracks
                        .iter()
                        .chain(guard.playlist_tracks.iter())
                        .chain(guard.tracks.iter())
                    {
                        if !t.video_id.trim().is_empty() {
                            let k = format!(
                                "{}::{}",
                                t.artist.trim().to_lowercase(),
                                t.title.trim().to_lowercase()
                            );
                            map.entry(k).or_insert_with(|| t.video_id.trim().to_string());
                        }
                    }
                    for s in &guard.store.scrobbles {
                        if !s.video_id.trim().is_empty() {
                            let k = format!(
                                "{}::{}",
                                s.artist.trim().to_lowercase(),
                                s.title.trim().to_lowercase()
                            );
                            map.entry(k).or_insert_with(|| s.video_id.trim().to_string());
                        }
                    }
                }
                map
            };

            let wave_total = first_wave.len();
            let mut matched_pairs: Vec<(String, importer::ImportedTrack)> = Vec::new();
            let mut unmatched_items: Vec<importer::UnmatchedImportItem> = Vec::new();
            let mut seen_ids: HashSet<String> = HashSet::new();
            let mut failed = 0usize;
            let mut api_fallback_used = 0usize;

            for (idx, tr) in first_wave.iter().enumerate() {
                let label = if tr.artist.is_empty() {
                    tr.title.clone()
                } else {
                    format!("{} — {}", tr.artist, tr.title)
                };
                emit_prog(importer::ImportProgressEvent {
                    phase: "matching".to_string(),
                    current: idx + 1,
                    total: wave_total,
                    matched: matched_pairs.len(),
                    failed,
                    queued_remaining: deferred.len(),
                    message: format!("Matching batch 1 ({}/{wave_total}): {label}", idx + 1),
                    playlist_title: title_clean.clone(),
                    playlist_id: String::new(),
                    done: false,
                    error: None,
                    unmatched_tracks: Vec::new(),
                });

                let local_key = format!(
                    "{}::{}",
                    tr.artist.trim().to_lowercase(),
                    tr.title.trim().to_lowercase()
                );
                let resolved_vid = if let Some(vid) = local_vid_map.get(&local_key) {
                    Some(vid.clone())
                } else if let Ok((vid, _)) = api::resolve_video_id_for_track(None, &tr.artist, &tr.title, "", 0) {
                    Some(vid)
                } else if api_fallback_used < 10 {
                    api_fallback_used += 1;
                    api::resolve_video_id_for_track(Some(&token), &tr.artist, &tr.title, "", 0)
                        .ok()
                        .map(|(v, _)| v)
                        .filter(|v| !v.is_empty())
                } else {
                    None
                };

                if let Some(vid) = resolved_vid {
                    if seen_ids.insert(vid.clone()) {
                        matched_pairs.push((vid, tr.clone()));
                    }
                } else {
                    failed += 1;
                    let cleaned = clean_artist_name(&tr.artist);
                    let primary = split_artist_collaborators(&cleaned)
                        .into_iter()
                        .next()
                        .unwrap_or_else(|| cleaned.clone());
                    unmatched_items.push(importer::UnmatchedImportItem {
                        artist: tr.artist.clone(),
                        title: tr.title.clone(),
                        verified_artist: if primary.trim().is_empty() {
                            tr.artist.trim().to_string()
                        } else {
                            primary
                        },
                    });
                }
                thread::sleep(Duration::from_millis(60));
            }

            if matched_pairs.is_empty() {
                emit_prog(importer::ImportProgressEvent {
                    phase: "error".to_string(),
                    current: wave_total,
                    total: wave_total,
                    matched: 0,
                    failed,
                    queued_remaining: deferred.len(),
                    message: "Could not match any tracks in this batch on YouTube.".to_string(),
                    playlist_title: title_clean.clone(),
                    playlist_id: String::new(),
                    done: true,
                    error: Some("No matching YouTube videos found.".to_string()),
                    unmatched_tracks: unmatched_items.clone(),
                });
                return;
            }

            emit_prog(importer::ImportProgressEvent {
                phase: "creating".to_string(),
                current: 0,
                total: matched_pairs.len(),
                matched: matched_pairs.len(),
                failed,
                queued_remaining: deferred.len(),
                message: format!("Creating YouTube playlist \"{title_clean}\"..."),
                playlist_title: title_clean.clone(),
                playlist_id: String::new(),
                done: false,
                error: None,
                unmatched_tracks: Vec::new(),
            });

            let playlist_id = match api::create_youtube_playlist(
                &token,
                &title_clean,
                "Imported with FREQ Desktop Music Player",
                &privacy,
            ) {
                Ok(id) => id,
                Err(e) => {
                    emit_prog(importer::ImportProgressEvent {
                        phase: "error".to_string(),
                        current: 0,
                        total: matched_pairs.len(),
                        matched: matched_pairs.len(),
                        failed,
                        queued_remaining: deferred.len(),
                        message: "YouTube daily playlist limit reached — try again after midnight PT.".to_string(),
                        playlist_title: title_clean.clone(),
                        playlist_id: String::new(),
                        done: true,
                        error: Some(e),
                        unmatched_tracks: unmatched_items.clone(),
                    });
                    return;
                }
            };

            let mut added = 0usize;
            let mut hit_quota = false;
            let mut leftover_from_wave: Vec<PendingPlaylistTrack> = Vec::new();

            for (idx, (vid, tr)) in matched_pairs.iter().enumerate() {
                if hit_quota {
                    leftover_from_wave.push(PendingPlaylistTrack {
                        artist: tr.artist.clone(),
                        title: tr.title.clone(),
                    });
                    continue;
                }
                emit_prog(importer::ImportProgressEvent {
                    phase: "saving".to_string(),
                    current: idx + 1,
                    total: matched_pairs.len(),
                    matched: added,
                    failed,
                    queued_remaining: deferred.len(),
                    message: format!("Adding track {}/{} to YouTube playlist...", idx + 1, matched_pairs.len()),
                    playlist_title: title_clean.clone(),
                    playlist_id: playlist_id.clone(),
                    done: false,
                    error: None,
                    unmatched_tracks: Vec::new(),
                });
                match api::add_video_to_youtube_playlist(&token, &playlist_id, vid) {
                    Ok(()) => {
                        added += 1;
                    }
                    Err(e) => {
                        let low = e.to_lowercase();
                        if low.contains("quota") || low.contains("403") || low.contains("limit") {
                            hit_quota = true;
                            leftover_from_wave.push(PendingPlaylistTrack {
                                artist: tr.artist.clone(),
                                title: tr.title.clone(),
                            });
                        } else {
                            failed += 1;
                        }
                    }
                }
                thread::sleep(Duration::from_millis(110));
            }

            if !leftover_from_wave.is_empty() {
                leftover_from_wave.extend(deferred);
                deferred = leftover_from_wave;
            }

            let queued_remaining = deferred.len();
            if queued_remaining > 0 {
                let backoff_secs = if hit_quota { 6 * 3600 } else { 3600 };
                let batch = PendingPlaylistBatch {
                    playlist_id: playlist_id.clone(),
                    playlist_title: title_clean.clone(),
                    priority_focus: focus_clean.clone(),
                    remaining_tracks: deferred,
                    total_tracks: total_all,
                    completed_tracks: added,
                    next_run_after_unix: now_unix_secs().saturating_add(backoff_secs),
                };
                if let Ok(mut guard) = shared.lock() {
                    guard.store.pending_import_batches.push(batch);
                    let _ = guard.store.save();
                }
            }

            if let Ok(new_playlists) = api::fetch_user_playlists(&token) {
                if let Ok(mut guard) = shared.lock() {
                    guard.playlists = new_playlists;
                    guard.store.playlist_import_onboarding_done = true;
                    let _ = guard.store.save();
                }
            } else if let Ok(mut guard) = shared.lock() {
                guard.store.playlist_import_onboarding_done = true;
                let _ = guard.store.save();
            }

            emit_snapshot(&app_bg, &shared);

            let done_msg = if queued_remaining > 0 {
                format!(
                    "Batch 1 saved ({added} tracks) to \"{title_clean}\"! Remaining {queued_remaining} tracks will batch silently in the background over time."
                )
            } else {
                format!("Done! Saved {added} tracks to \"{title_clean}\" on your YouTube account.")
            };

            emit_toast(&app_bg, done_msg.clone(), false);
            emit_prog(importer::ImportProgressEvent {
                phase: "done".to_string(),
                current: added,
                total: matched_pairs.len(),
                matched: added,
                failed,
                queued_remaining,
                message: done_msg,
                playlist_title: title_clean,
                playlist_id,
                done: true,
                error: None,
                unmatched_tracks: unmatched_items,
            });
        });

    Ok(())
}

fn process_pending_batch_wave(app: &AppHandle, shared: &SharedState, force_now: bool) -> usize {
    let now = now_unix_secs();
    let candidate = {
        let guard = match shared.lock() {
            Ok(g) => g,
            Err(_) => return 0,
        };
        guard
            .store
            .pending_import_batches
            .iter()
            .position(|b| !b.remaining_tracks.is_empty() && (force_now || now >= b.next_run_after_unix))
            .map(|idx| (idx, guard.store.pending_import_batches[idx].clone()))
    };

    let (batch_idx, mut batch) = match candidate {
        Some(c) => c,
        None => return 0,
    };

    let token = {
        let mut guard = match shared.lock() {
            Ok(g) => g,
            Err(_) => return 0,
        };
        match api::ensure_valid_access_token(&mut guard.store.yt_auth) {
            Ok(t) => {
                let _ = guard.store.save();
                t
            }
            Err(_) => return 0,
        }
    };

    let take_n = batch.remaining_tracks.len().min(25);
    let wave: Vec<PendingPlaylistTrack> = batch.remaining_tracks.drain(..take_n).collect();
    let mut added = 0usize;
    let mut hit_quota = false;
    let mut put_back: Vec<PendingPlaylistTrack> = Vec::new();

    for tr in wave {
        if hit_quota {
            put_back.push(tr);
            continue;
        }
        if let Ok((vid, _)) = api::resolve_video_id_for_track(None, &tr.artist, &tr.title, "", 0) {
            match api::add_video_to_youtube_playlist(&token, &batch.playlist_id, &vid) {
                Ok(()) => {
                    added += 1;
                    batch.completed_tracks += 1;
                }
                Err(e) => {
                    let low = e.to_lowercase();
                    if low.contains("quota") || low.contains("403") || low.contains("limit") {
                        hit_quota = true;
                        put_back.push(tr);
                    }
                }
            }
        }
        thread::sleep(Duration::from_millis(120));
    }

    if !put_back.is_empty() {
        put_back.extend(batch.remaining_tracks);
        batch.remaining_tracks = put_back;
    }

    let finished_title = if batch.remaining_tracks.is_empty() {
        Some(batch.playlist_title.clone())
    } else {
        batch.next_run_after_unix = now_unix_secs().saturating_add(if hit_quota { 6 * 3600 } else { 3600 });
        None
    };

    if let Ok(mut guard) = shared.lock() {
        if batch_idx < guard.store.pending_import_batches.len() {
            if finished_title.is_some() {
                guard.store.pending_import_batches.remove(batch_idx);
            } else {
                guard.store.pending_import_batches[batch_idx] = batch;
            }
            let _ = guard.store.save();
        }
    }

    if let Ok(new_playlists) = api::fetch_user_playlists(&token) {
        if let Ok(mut guard) = shared.lock() {
            guard.playlists = new_playlists;
        }
    }
    emit_snapshot(app, shared);

    if let Some(title) = finished_title {
        emit_toast(
            app,
            format!("Finished silent background import for \"{title}\"!"),
            false,
        );
    } else if force_now && added > 0 {
        emit_toast(
            app,
            format!("Added {added} more tracks from your background import queue."),
            false,
        );
    }
    added
}

#[tauri::command]
fn run_pending_batches_now(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let shared = state.inner().clone();
    let app_bg = app.clone();
    let _ = thread::Builder::new()
        .name("batch-import-manual".to_string())
        .spawn(move || {
            let added = process_pending_batch_wave(&app_bg, &shared, true);
            if added == 0 {
                emit_toast(
                    &app_bg,
                    "Background queue checked (YouTube quota may be cooling down — will retry automatically).".to_string(),
                    false,
                );
            }
        });
    Ok(())
}

#[tauri::command]
fn clear_pending_batches(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.pending_import_batches.clear();
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, "Cleared pending background import queue.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn toggle_mute(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    toggle_mute_internal(app, state.inner().clone());
    Ok(())
}

#[tauri::command]
fn toggle_shuffle(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.shuffle = !guard.shuffle;
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn toggle_repeat(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.repeat_one = !guard.repeat_one;
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn search_and_play(app: AppHandle, state: State<'_, SharedState>, query: String, label: String) -> Result<(), String> {
    let (mut auth, signed_in, graphs_snapshot) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.status = format!("Finding playable stream for '{label}'...");
        (
            guard.store.yt_auth.clone(),
            guard.is_signed_in(),
            guard.store.artist_graphs.clone(),
        )
    };
    if !signed_in {
        emit_toast(&app, "Connect your Google account first to stream from YouTube Music.".to_string(), true);
        return Ok(());
    }
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    thread::spawn(move || {
        let locked_context = if genre_family_for_label(&label).is_some() {
            label.trim().to_string()
        } else if genre_family_for_label(&query).is_some() {
            query.trim().to_string()
        } else {
            infer_genres_from_metadata(&label, &query, "")
                .into_iter()
                .next()
                .unwrap_or_default()
        };
        let is_podcast = genre_family_for_label(&locked_context) == Some("podcast");

        let strict_artist = label
            .strip_prefix("Artist Mix:")
            .or_else(|| label.strip_prefix("Artist:"))
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let is_artist_or_track = strict_artist.is_some()
            || label.contains(" — ")
            || label.contains(" · ")
            || locked_context.is_empty();

        let token_opt = ensure_valid_access_token(&mut auth).ok();
        let res = fetch_suggested_music_ex(token_opt.as_deref(), &query, is_artist_or_track);

        match res {
            Ok(raw_tracks) => {
                let raw_tracks = if let Some(ref target_artist) = strict_artist {
                    let norm = |s: &str| -> String {
                        s.to_lowercase()
                            .chars()
                            .map(|c| if c.is_alphanumeric() { c } else { ' ' })
                            .collect::<String>()
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                    };
                    let target_norm = norm(target_artist);
                    let artist_matches = |cand: &str| -> bool {
                        let cn = norm(cand);
                        if cn.is_empty() || target_norm.is_empty() {
                            return false;
                        }
                        if cn == target_norm {
                            return true;
                        }
                        let padded_c = format!(" {cn} ");
                        let padded_t = format!(" {target_norm} ");
                        padded_c.contains(&padded_t)
                    };
                    let verified: Vec<_> = raw_tracks
                        .iter()
                        .filter(|t| {
                            let cleaned = clean_artist_name(&t.artist);
                            let eff = if is_record_label_channel(&cleaned) {
                                extract_artist_from_title(&t.title).unwrap_or(cleaned)
                            } else {
                                cleaned
                            };
                            artist_matches(&eff)
                        })
                        .cloned()
                        .collect();
                    if !verified.is_empty() {
                        verified
                    } else {
                        // Secondary fallback: label-uploaded videos formatted as "<Artist> - <Title>"
                        let title_prefix: Vec<_> = raw_tracks
                            .iter()
                            .filter(|t| {
                                extract_artist_from_title(&t.title)
                                    .map(|a| artist_matches(&a))
                                    .unwrap_or(false)
                            })
                            .cloned()
                            .collect();
                        if !title_prefix.is_empty() { title_prefix } else { raw_tracks }
                    }
                } else {
                    raw_tracks
                };
                let coherent = if !locked_context.is_empty() && !is_podcast && !is_artist_or_track {
                    let f = filter_tracks_for_genre_coherence(
                        raw_tracks.clone(),
                        &locked_context,
                        Some(&graphs_snapshot),
                        2,
                    );
                    if f.is_empty() { raw_tracks } else { f }
                } else {
                    raw_tracks
                };
                if let Ok(mut guard) = shared.lock() {
                    guard.selected_playlist_id = None;
                    guard.tracks = coherent;
                    guard.radio_fetching = false;
                    if is_podcast {
                        guard.radio_mode = false;
                        guard.radio_seed_label.clear();
                        guard.radio_mood_context.clear();
                    } else {
                        guard.radio_mode = true;
                        guard.radio_seed_label = format!("Discover Radio • {label}");
                        guard.radio_mood_context = locked_context;
                    }
                    guard.status = format!("Loaded '{label}'");
                }
                select_track_internal(app, shared, 0);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
fn load_playlist_tracks(app: AppHandle, state: State<'_, SharedState>, playlist_id: String, playlist_title: String) -> Result<(), String> {
    let mut auth = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.selected_playlist_id = Some(playlist_id.clone());
                    guard.radio_mode = false;
                    guard.radio_seed_label.clear();
        guard.status = format!("Loading playlist '{playlist_title}'...");
        guard.store.yt_auth.clone()
    };
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    thread::spawn(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| fetch_playlist_tracks(&token, &playlist_id));
        match res {
            Ok(tracks) => {
                if let Ok(mut guard) = shared.lock() {
                    guard.tracks = tracks;
                    guard.status = format!("Loaded playlist '{playlist_title}'");
                }
                select_track_internal(app, shared, 0);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
fn rate_current_track(app: AppHandle, state: State<'_, SharedState>, rating: String) -> Result<(), String> {
    let (track, mut auth, signed_in) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let t = guard.current_track();
        if !t.video_id.trim().is_empty() {
            if rating.eq_ignore_ascii_case("like") {
                if !guard.liked_tracks.iter().any(|x| x.video_id == t.video_id) {
                    guard.liked_tracks.insert(0, t.clone());
                }
            } else if rating.eq_ignore_ascii_case("none") {
                guard.liked_tracks.retain(|x| x.video_id != t.video_id);
            } else if rating.eq_ignore_ascii_case("dislike") {
                guard.liked_tracks.retain(|x| x.video_id != t.video_id);
                guard.store.record_dislike(&t.video_id, &t.artist);
                let _ = guard.store.save();
            }
        }
        (t, guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    emit_snapshot(&app, &state);
    if !signed_in || track.video_id.trim().is_empty() {
        return Ok(());
    }
    thread::spawn(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| rate_youtube_video(&token, &track.video_id, &rating));
        match res {
            Ok(()) => {
                let verb = if rating.eq_ignore_ascii_case("like") {
                    "Liked"
                } else if rating.eq_ignore_ascii_case("none") {
                    "Unliked"
                } else {
                    "Disliked"
                };
                emit_toast(&app, format!("{verb} '{}' on YouTube Music.", track.title), false);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
fn rate_track(app: AppHandle, state: State<'_, SharedState>, track: TrackItem, rating: String) -> Result<(), String> {
    let (mut auth, signed_in) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if !track.video_id.trim().is_empty() {
            if rating.eq_ignore_ascii_case("like") {
                if !guard.liked_tracks.iter().any(|t| t.video_id == track.video_id) {
                    guard.liked_tracks.insert(0, track.clone());
                }
            } else if rating.eq_ignore_ascii_case("none") {
                guard.liked_tracks.retain(|t| t.video_id != track.video_id);
            } else if rating.eq_ignore_ascii_case("dislike") {
                guard.liked_tracks.retain(|t| t.video_id != track.video_id);
                guard.store.record_dislike(&track.video_id, &track.artist);
                let _ = guard.store.save();
            }
        }
        (guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    emit_snapshot(&app, &state);
    if !signed_in || track.video_id.trim().is_empty() {
        let verb = if rating.eq_ignore_ascii_case("like") {
            "Liked"
        } else if rating.eq_ignore_ascii_case("none") {
            "Unliked"
        } else {
            "Disliked"
        };
        emit_toast(&app, format!("{verb} '{}'.", track.title), false);
        return Ok(());
    }
    thread::spawn(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| rate_youtube_video(&token, &track.video_id, &rating));
        match res {
            Ok(()) => {
                let verb = if rating.eq_ignore_ascii_case("like") {
                    "Liked"
                } else if rating.eq_ignore_ascii_case("none") {
                    "Unliked"
                } else {
                    "Disliked"
                };
                emit_toast(&app, format!("{verb} '{}' on YouTube Music.", track.title), false);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
fn add_current_to_playlist(app: AppHandle, state: State<'_, SharedState>, playlist_id: String, playlist_title: String) -> Result<(), String> {
    let (track, mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (guard.current_track(), guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    if !signed_in || track.video_id.trim().is_empty() {
        emit_toast(&app, "Track video ID is not resolved yet.".to_string(), true);
        return Ok(());
    }
    let shared = state.inner().clone();
    thread::spawn(move || {
        let res = ensure_valid_access_token(&mut auth).and_then(|token| {
            add_video_to_youtube_playlist(&token, &playlist_id, &track.video_id)?;
            Ok(())
        });
        match res {
            Ok(()) => {
                if let Ok(mut guard) = shared.lock() {
                    for pl in &mut guard.playlists {
                        if pl.id == playlist_id {
                            pl.item_count = pl.item_count.saturating_add(1);
                        }
                    }
                }
                emit_snapshot(&app, &shared);
                emit_toast(&app, format!("Added '{}' to '{}'.", track.title, playlist_title), false);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
fn rename_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
    new_title: String,
) -> Result<(), String> {
    let clean_title = new_title.trim().to_string();
    if clean_title.is_empty() {
        return Err("Playlist name cannot be empty.".to_string());
    }
    let (mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    if !signed_in {
        emit_toast(&app, "Connect your Google account to rename playlists.".to_string(), true);
        return Ok(());
    }
    let shared = state.inner().clone();
    thread::spawn(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| rename_youtube_playlist(&token, &playlist_id, &clean_title));
        match res {
            Ok(updated_title) => {
                if let Ok(mut guard) = shared.lock() {
                    for pl in &mut guard.playlists {
                        if pl.id == playlist_id {
                            pl.title = updated_title.clone();
                        }
                    }
                }
                emit_snapshot(&app, &shared);
                emit_toast(&app, format!("Renamed playlist to '{updated_title}'."), false);
            }
            Err(err) => emit_toast(&app, err, true),
        }
    });
    Ok(())
}

#[tauri::command]
async fn delete_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
) -> Result<(), String> {
    let pid = playlist_id.trim().to_string();
    if pid.is_empty() {
        return Err("Missing playlist ID.".to_string());
    }
    let (mut auth, signed_in, deleted_title) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        let title = guard
            .playlists
            .iter()
            .find(|p| p.id == pid)
            .map(|p| p.title.clone())
            .unwrap_or_else(|| "Playlist".to_string());
        (guard.store.yt_auth.clone(), guard.is_signed_in(), title)
    };
    if !signed_in {
        return Err("Connect your Google account to delete YouTube playlists.".to_string());
    }
    let prev_tok = auth.access_token.clone();
    let prev_exp = auth.expires_at_unix;
    let pid_for_api = pid.clone();
    let (res, updated_auth) = tauri::async_runtime::spawn_blocking(move || {
        let r = ensure_valid_access_token(&mut auth)
            .and_then(|token| delete_youtube_playlist(&token, &pid_for_api));
        (r, auth)
    })
    .await
    .map_err(|e| format!("Could not delete playlist: {e}"))?;

    if updated_auth.access_token != prev_tok || updated_auth.expires_at_unix != prev_exp {
        if let Ok(mut guard) = state.lock() {
            guard.store.yt_auth = updated_auth;
            let _ = guard.store.save();
        }
    }

    res?;

    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.playlists.retain(|p| p.id != pid);
        if guard.selected_playlist_id.as_deref() == Some(pid.as_str()) {
            guard.selected_playlist_id = None;
        }
        for f in &mut guard.store.playlist_folders {
            f.playlist_ids.retain(|id| id != &pid);
        }
        guard.status = format!("Deleted playlist '{deleted_title}'.");
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, format!("Deleted playlist '{deleted_title}'."), false);
    Ok(())
}

#[tauri::command]
async fn remove_track_from_playlist(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
    playlist_item_id: Option<String>,
    video_id: Option<String>,
    track_title: Option<String>,
) -> Result<(), String> {
    let pid = playlist_id.trim().to_string();
    let item_id = playlist_item_id.unwrap_or_default().trim().to_string();
    let vid = video_id.unwrap_or_default().trim().to_string();
    let label = track_title
        .unwrap_or_default()
        .trim()
        .to_string();
    if pid.is_empty() {
        return Err("Missing playlist ID.".to_string());
    }
    if item_id.is_empty() && vid.is_empty() {
        return Err("Missing track identifier.".to_string());
    }
    let (mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    if !signed_in {
        return Err("Connect your Google account to edit YouTube playlists.".to_string());
    }
    let prev_tok = auth.access_token.clone();
    let prev_exp = auth.expires_at_unix;
    let pid_api = pid.clone();
    let item_api = item_id.clone();
    let vid_api = vid.clone();
    let (res, updated_auth) = tauri::async_runtime::spawn_blocking(move || {
        let r = ensure_valid_access_token(&mut auth).and_then(|token| {
            remove_youtube_playlist_item(&token, &pid_api, &item_api, &vid_api)
        });
        (r, auth)
    })
    .await
    .map_err(|e| format!("Could not remove track from playlist: {e}"))?;

    if updated_auth.access_token != prev_tok || updated_auth.expires_at_unix != prev_exp {
        if let Ok(mut guard) = state.lock() {
            guard.store.yt_auth = updated_auth;
            let _ = guard.store.save();
        }
    }

    res?;

    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        for pl in &mut guard.playlists {
            if pl.id == pid {
                pl.item_count = pl.item_count.saturating_sub(1);
            }
        }
        if guard.selected_playlist_id.as_deref() == Some(pid.as_str()) {
            let remove_pos = guard.tracks.iter().position(|t| {
                (!item_id.is_empty() && t.id == item_id)
                    || (!vid.is_empty() && t.video_id == vid)
            });
            if let Some(pos) = remove_pos {
                guard.tracks.remove(pos);
                if guard.tracks.is_empty() {
                    guard.current_idx = 0;
                } else if guard.current_idx >= guard.tracks.len() {
                    guard.current_idx = guard.tracks.len() - 1;
                }
            }
        }
    }
    emit_snapshot(&app, state.inner());
    let msg = if label.is_empty() {
        "Removed song from playlist.".to_string()
    } else {
        format!("Removed '{label}' from playlist.")
    };
    emit_toast(&app, msg, false);
    Ok(())
}

#[tauri::command]
fn create_playlist_with_current_track(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_title: String,
    privacy: String,
) -> Result<(), String> {
    let clean_title = playlist_title.trim().to_string();
    if clean_title.is_empty() {
        return Err("Please enter a name for the new playlist.".to_string());
    }
    let (track, mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (guard.current_track(), guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    if !signed_in {
        emit_toast(&app, "Connect your Google account first to create playlists.".to_string(), true);
        return Ok(());
    }
    let shared = state.inner().clone();
    thread::spawn(move || {
        let token = match ensure_valid_access_token(&mut auth) {
            Ok(t) => t,
            Err(err) => {
                emit_toast(&app, err, true);
                return;
            }
        };
        let new_id = match create_youtube_playlist(
            &token,
            &clean_title,
            "Created with FREQ Desktop Music Player",
            &privacy,
        ) {
            Ok(id) => id,
            Err(err) => {
                emit_toast(&app, err, true);
                return;
            }
        };

        let mut added_track = false;
        let vid = track.video_id.trim();
        if !vid.is_empty() {
            if add_video_to_youtube_playlist(&token, &new_id, vid).is_ok() {
                added_track = true;
            }
        }

        let mut next_playlists = fetch_user_playlists(&token).unwrap_or_default();
        if !next_playlists.iter().any(|p| p.id == new_id) {
            next_playlists.insert(
                0,
                YouTubePlaylistSummary {
                    id: new_id.clone(),
                    title: clean_title.clone(),
                    item_count: if added_track { 1 } else { 0 },
                },
            );
        }

        if let Ok(mut guard) = shared.lock() {
            guard.playlists = next_playlists;
            guard.store.playlists_created_count = guard.store.playlists_created_count.saturating_add(1);
            let _ = guard.store.save();
        }
        let _ = app.emit(
            "playlist-created",
            serde_json::json!({ "id": new_id, "title": clean_title }),
        );
        emit_snapshot(&app, &shared);
        let msg = if added_track {
            format!("Created '{clean_title}' and added '{}'.", track.title)
        } else {
            format!("Created playlist '{clean_title}' on YouTube.")
        };
        emit_toast(&app, msg, false);
    });
    Ok(())
}

#[tauri::command]
fn reload_lyrics(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    trigger_lyrics_fetch(app, state.inner().clone(), true);
    Ok(())
}

#[tauri::command]
fn resync_lyrics(app: AppHandle, state: State<'_, SharedState>) -> Result<f32, String> {
    let (pos, playing, dur) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Ok(0.0);
        }
        let t = guard.current_track();
        (guard.position_sec, guard.is_playing, t.duration_sec as f32)
    };
    let _ = app.emit(
        "playback-tick",
        serde_json::json!({
            "playing": playing,
            "position_sec": pos,
            "duration_sec": dur
        }),
    );
    trigger_lyrics_fetch(app, state.inner().clone(), true);
    Ok(pos)
}

#[tauri::command]
fn update_settings(app: AppHandle, state: State<'_, SharedState>, patch: SettingsPatch) -> Result<(), String> {
    let mut fullscreen_to_apply: Option<bool> = None;
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(v) = patch.theme_mode { guard.store.theme_mode = v; }
        if let Some(v) = patch.stage_effect { guard.store.stage_effect = v; }
        if let Some(v) = patch.ui_skin { guard.store.ui_skin = v; }
        if let Some(v) = patch.lyric_glow { guard.store.lyric_glow = v; }
        if let Some(v) = patch.lyric_font_size { guard.store.lyric_font_size = v.clamp(16.0, 44.0); }
        if let Some(v) = patch.ui_font {
            let trimmed = v.trim();
            guard.store.ui_font = if trimmed.eq_ignore_ascii_case("default") {
                String::new()
            } else {
                trimmed.chars().take(64).collect()
            };
        }
        if let Some(v) = patch.weather_region {
            let trimmed = v.trim().to_lowercase();
            let next_region = if trimmed.is_empty() || trimmed == "off" {
                String::new()
            } else if resolve_weather_region(&trimmed).is_some() {
                trimmed
            } else {
                String::new()
            };
            if guard.store.weather_region != next_region {
                guard.store.weather_region = next_region;
                guard.weather_cache = None;
            }
        }
        if let Some(v) = patch.display_name {
            guard.store.display_name = v.trim().chars().take(40).collect();
        }
        if let Some(v) = patch.show_stage_playback_bar { guard.store.show_stage_playback_bar = v; }
        if let Some(v) = patch.show_stage_queue_history { guard.store.show_stage_queue_history = v; }
        if let Some(v) = patch.onboarding_dismissed { guard.store.onboarding_dismissed = v; }
        if let Some(v) = patch.debug_logging {
            guard.store.debug_logging = v;
            logger::set_enabled(v);
        }
        if let Some(v) = patch.remember_platform {
            guard.store.remember_platform = v;
        }
        if let Some(v) = patch.apply_theme_to_launcher {
            guard.store.apply_theme_to_launcher = v;
        }
        if let Some(v) = patch.fullscreen_mode {
            guard.store.fullscreen_mode = v;
            fullscreen_to_apply = Some(v);
        }
        if let Some(v) = patch.experience_level {
            guard.store.experience_level = v;
            guard.store.experience_onboarding_done = true;
        }
        if let Some(v) = patch.experience_onboarding_done {
            guard.store.experience_onboarding_done = v;
        }
        if let Some(terms) = patch.learned_guide_terms {
            let mut clean: Vec<String> = Vec::new();
            for raw in terms.into_iter().take(64) {
                let id: String = raw.trim().chars().take(48).collect();
                if !id.is_empty() && !clean.iter().any(|x| x == &id) {
                    clean.push(id);
                }
            }
            guard.store.learned_guide_terms = clean;
        }
        if let Some(v) = patch.custom_scrub_color {
            let trimmed = v.trim();
            if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("default") {
                guard.store.custom_scrub_color.clear();
            } else if trimmed.starts_with('#')
                && (trimmed.len() == 7 || trimmed.len() == 4)
                && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit())
            {
                guard.store.custom_scrub_color = trimmed.to_lowercase();
            }
        }
        if let Some(v) = patch.github_token {
            guard.store.github_token = v.trim().to_string();
        }
        let _ = guard.store.save();
    }
    if let Some(fs) = fullscreen_to_apply {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_fullscreen(fs);
        }
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
fn open_logs_folder() -> Result<(), String> {
    let dir = logger::log_dir_path();
    open_folder_in_file_manager(&dir)
}

#[tauri::command]
fn check_for_updates(app: AppHandle, state: State<'_, SharedState>, manual: bool) -> Result<(), String> {
    let saved_token = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.update_checking || guard.update_in_progress {
            return Ok(());
        }
        guard.update_checking = true;
        guard.update_error.clear();
        guard.store.github_token.clone()
    };
    emit_snapshot(&app, state.inner());
    let shared = state.inner().clone();
    thread::spawn(move || match updater::check_for_github_update(&saved_token) {
        Ok(info) => {
            let note = info.status_note.clone();
            let avail = info.available;
            let already_seen = if let Ok(mut guard) = shared.lock() {
                let prev_same = guard
                    .update_info
                    .as_ref()
                    .map(|prev| prev.available && prev.latest_version == info.latest_version)
                    .unwrap_or(false);
                guard.update_checking = false;
                guard.update_error.clear();
                guard.update_info = Some(info);
                prev_same
            } else {
                false
            };
            emit_snapshot(&app, &shared);
            if avail && (manual || !already_seen) {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.request_user_attention(Some(UserAttentionType::Critical));
                }
                logger::log_event("UPDATER", "Update check found a newer release; notifying UI.");
                emit_toast(
                    &app,
                    format!("{note} Click (update available) next to the FREQ logo to update."),
                    false,
                );
            } else if !avail && manual {
                emit_toast(&app, note, false);
            }
        }
        Err(err) => {
            logger::log_error_always(&err);
            if let Ok(mut guard) = shared.lock() {
                guard.update_checking = false;
                if manual {
                    guard.update_error = err.clone();
                }
            }
            emit_snapshot(&app, &shared);
            if manual {
                emit_toast(&app, err, true);
            }
        }
    });
    Ok(())
}

#[tauri::command]
fn install_update(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    let (info, saved_token) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if guard.update_in_progress {
            return Ok(());
        }
        let info = guard
            .update_info
            .clone()
            .ok_or_else(|| "No update info available. Click Check for Updates first.".to_string())?;
        if !info.available {
            return Err("FREQ is already up to date.".to_string());
        }
        guard.update_in_progress = true;
        guard.update_progress_pct = 2;
        guard.update_progress_msg = format!("Starting download for FREQ v{}...", info.latest_version);
        guard.update_error.clear();
        (info, guard.store.github_token.clone())
    };
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.request_user_attention(None);
    }
    emit_snapshot(&app, state.inner());
    emit_toast(
        &app,
        format!("Downloading FREQ v{} — keep FREQ open until relaunch...", info.latest_version),
        false,
    );
    let shared = state.inner().clone();
    thread::spawn(move || {
        let app_for_cb = app.clone();
        let shared_for_cb = Arc::clone(&shared);
        let res = updater::download_and_relaunch(&info, &saved_token, |pct, downloaded, total, msg| {
            if let Ok(mut guard) = shared_for_cb.lock() {
                guard.update_progress_pct = pct;
                guard.update_progress_msg = msg.to_string();
            }
            let _ = app_for_cb.emit(
                "update-progress",
                serde_json::json!({
                    "in_progress": true,
                    "pct": pct,
                    "downloaded_bytes": downloaded,
                    "total_bytes": total,
                    "message": msg,
                }),
            );
        });
        match res {
            Ok(()) => {
                // Brief pause so final 100% progress renders before exiting cleanly for the swap script
                thread::sleep(Duration::from_millis(320));
                app.exit(0);
            }
            Err(err) => {
                logger::log_error_always(&err);
                if let Ok(mut guard) = shared.lock() {
                    guard.update_in_progress = false;
                    guard.update_progress_pct = 0;
                    guard.update_progress_msg.clear();
                    guard.update_error = err.clone();
                }
                let _ = app.emit(
                    "update-progress",
                    serde_json::json!({
                        "in_progress": false,
                        "pct": 0,
                        "downloaded_bytes": 0,
                        "total_bytes": 0,
                        "message": "",
                        "error": err,
                    }),
                );
                emit_snapshot(&app, &shared);
                emit_toast(&app, err, true);
            }
        }
    });
    Ok(())
}

#[tauri::command]
async fn search_dropdown(state: State<'_, SharedState>, query: String) -> Result<SearchDropdownResult, String> {
    let q = query.trim().to_string();
    if q.len() < 2 {
        return Ok(SearchDropdownResult {
            query: q,
            album_intent: false,
            artists: Vec::new(),
            playlists: Vec::new(),
            tracks: Vec::new(),
        });
    }
    let cache_key = q.to_lowercase();
    let now = now_unix_secs();
    let mut auth = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some((ts, cached)) = guard.search_cache.get(&cache_key) {
            if now.saturating_sub(*ts) < 24 * 3600 {
                return Ok(cached.clone());
            }
        }
        guard.store.yt_auth.clone()
    };
    let q_bg = q.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        match ensure_valid_access_token(&mut auth) {
            Ok(token) => search_music_ranked(&token, &q_bg).or_else(|_| search_music_ranked_zero_quota(&q_bg)),
            Err(_) => search_music_ranked_zero_quota(&q_bg),
        }
    })
    .await
    .map_err(|e| format!("Search worker failed: {e}"))??;
    if !result.tracks.is_empty() || !result.artists.is_empty() || !result.playlists.is_empty() {
        if let Ok(mut guard) = state.lock() {
            guard.search_cache.insert(cache_key, (now, result.clone()));
        }
    }
    Ok(result)
}

#[tauri::command]
async fn get_local_weather(state: State<'_, SharedState>) -> Result<LocalWeather, String> {
    let now = now_unix_secs();
    let region = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        let r = guard.store.weather_region.trim().to_string();
        if r.is_empty() {
            return Err("Regional weather is turned off in Settings.".to_string());
        }
        if let Some((ref cached_region, ts, ref wx)) = guard.weather_cache {
            if cached_region == &r && now.saturating_sub(ts) < 1800 {
                return Ok(wx.clone());
            }
        }
        r
    };
    let reg_bg = region.clone();
    let wx = tauri::async_runtime::spawn_blocking(move || fetch_local_weather(&reg_bg)).await.map_err(|e| e.to_string())??;
    if let Ok(mut guard) = state.lock() {
        guard.weather_cache = Some((region, now, wx.clone()));
    }
    Ok(wx)
}

#[tauri::command]
async fn get_track_comments(state: State<'_, SharedState>, video_id: String) -> Result<TrackCommentsResponse, String> {
    let (artist, title) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        let t = guard.current_track();
        (t.artist, t.title)
    };
    let vid_bg = video_id.clone();
    let res = tauri::async_runtime::spawn_blocking(move || fetch_video_comments_with_fallback("", &vid_bg, &artist, &title)).await.map_err(|e| e.to_string())?;
    Ok(res)
}

#[tauri::command]
fn dismiss_release_notes(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.last_seen_version = env!("CARGO_PKG_VERSION").to_string();
    }
    emit_snapshot(&app, &state);
    let shared = state.inner().clone();
    std::thread::spawn(move || { if let Ok(g) = shared.lock() { let _ = g.store.save(); } });
    Ok(())
}

#[tauri::command]
fn save_taste_seeds(
    app: AppHandle,
    state: State<'_, SharedState>,
    seeds: Vec<String>,
    display_name: Option<String>,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.taste_seeds = FreqProfileStore::sanitize_genres(seeds);
        if let Some(name) = display_name {
            guard.store.display_name = name.trim().chars().take(40).collect();
        }
        guard.store.taste_onboarding_done = true;
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    bootstrap_profile(app, state)
}

fn spawn_scrobble_genre_backfill(app: AppHandle, shared: SharedState, notify: bool) {
    thread::spawn(move || {
        // Collect unique (artist, title, album) pairs from scrobbles missing real genres
        let candidates: Vec<(String, String, String)> = {
            let guard = match shared.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            let mut seen_artists: HashSet<String> = HashSet::new();
            let mut list: Vec<(String, String, String)> = Vec::new();
            for sc in guard.store.scrobbles.iter().rev() {
                if !sc.genres.is_empty() {
                    continue;
                }
                let raw_artist = clean_artist_name(&sc.artist);
                let effective_artist = if is_record_label_channel(&raw_artist) {
                    extract_artist_from_title(&sc.title).unwrap_or(raw_artist)
                } else {
                    raw_artist
                };
                let key = effective_artist.to_lowercase();
                if key.is_empty() || key == "youtube music" {
                    continue;
                }
                if seen_artists.insert(key) {
                    list.push((sc.artist.clone(), sc.title.clone(), sc.album.clone()));
                    if list.len() >= 35 {
                        break;
                    }
                }
            }
            list
        };

        if candidates.is_empty() {
            if notify {
                emit_toast(&app, "All track genres are already up to date.".to_string(), false);
            }
            return;
        }

        let mut resolved_total = 0usize;
        for (raw_artist, title, album) in candidates {
            let cleaned_artist = clean_artist_name(&raw_artist);
            let effective_artist = if is_record_label_channel(&cleaned_artist) {
                extract_artist_from_title(&title).unwrap_or_else(|| cleaned_artist.clone())
            } else {
                cleaned_artist.clone()
            };
            let eff_key = effective_artist.to_lowercase();

            // Check cached artist graph first (zero network)
            let cached_genres: Vec<String> = {
                let guard = match shared.lock() {
                    Ok(g) => g,
                    Err(_) => break,
                };
                guard
                    .store
                    .artist_graphs
                    .get(&eff_key)
                    .map(|g| FreqProfileStore::sanitize_genres(g.genres.clone()))
                    .unwrap_or_default()
            };

            let final_genres = if !cached_genres.is_empty() {
                cached_genres
            } else {
                let found = FreqProfileStore::sanitize_genres(resolve_track_genres(&raw_artist, &title, &album));
                if !found.is_empty() {
                    if let Ok(mut guard) = shared.lock() {
                        let entry = guard
                            .store
                            .artist_graphs
                            .entry(eff_key.clone())
                            .or_insert_with(|| CachedArtistGraph {
                                artist: effective_artist.clone(),
                                updated_at: now_unix_secs(),
                                ..Default::default()
                            });
                        if entry.genres.is_empty() {
                            entry.genres = found.clone();
                        }
                    }
                }
                // Respect MusicBrainz rate limits gently between uncached artists
                thread::sleep(Duration::from_millis(650));
                found
            };

            if final_genres.is_empty() {
                continue;
            }

            let mut updated_any = false;
            if let Ok(mut guard) = shared.lock() {
                for sc in &mut guard.store.scrobbles {
                    if !sc.genres.is_empty() {
                        continue;
                    }
                    let sc_clean = clean_artist_name(&sc.artist);
                    let sc_eff = if is_record_label_channel(&sc_clean) {
                        extract_artist_from_title(&sc.title).unwrap_or(sc_clean)
                    } else {
                        sc_clean
                    };
                    if sc_eff.eq_ignore_ascii_case(&effective_artist) || sc.artist.eq_ignore_ascii_case(&raw_artist) {
                        sc.genres = final_genres.clone();
                        updated_any = true;
                        resolved_total += 1;
                    }
                }
                if updated_any {
                    guard.store.rebuild_genre_counts();
                    let _ = guard.store.save();
                }
            }
            if updated_any {
                emit_snapshot(&app, &shared);
            }
        }

        if notify {
            emit_toast(
                &app,
                if resolved_total > 0 {
                    format!("Parsed real genres for {resolved_total} listening entries.")
                } else {
                    "Finished scanning track genres.".to_string()
                },
                false,
            );
        }
    });
}

#[tauri::command]
fn rescan_scrobble_genres(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    emit_toast(&app, "Parsing genres for your listening history...".to_string(), false);
    spawn_scrobble_genre_backfill(app, state.inner().clone(), true);
    Ok(())
}

#[cfg(target_os = "windows")]
mod single_instance {
    use std::ffi::c_void;
    use std::thread;
    use std::time::Duration;

    const ERROR_ALREADY_EXISTS: u32 = 183;
    const SW_RESTORE: i32 = 9;
    const SW_SHOW: i32 = 5;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *mut c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut c_void;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: *mut c_void) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(
            lp_enum_func: extern "system" fn(*mut c_void, isize) -> i32,
            l_param: isize,
        ) -> i32;
        fn IsWindowVisible(hwnd: *mut c_void) -> i32;
        fn GetWindowTextW(hwnd: *mut c_void, lp_string: *mut u16, n_max_count: i32) -> i32;
        fn IsIconic(hwnd: *mut c_void) -> i32;
        fn ShowWindow(hwnd: *mut c_void, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: *mut c_void) -> i32;
    }

    pub struct SingleInstanceGuard(*mut c_void);

    impl Drop for SingleInstanceGuard {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    CloseHandle(self.0);
                }
            }
        }
    }

    extern "system" fn enum_find_freq_window(hwnd: *mut c_void, lparam: isize) -> i32 {
        unsafe {
            if IsWindowVisible(hwnd) == 0 {
                return 1;
            }
            let mut buf = [0u16; 160];
            let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
            if len <= 0 {
                return 1;
            }
            let title = String::from_utf16_lossy(&buf[..len as usize]);
            let t_trim = title.trim();
            // Match the FREQ Launcher / Player window ONLY — never an installer window ("FREQ Setup")
            let is_freq_app = (t_trim == "FREQ" || t_trim.starts_with("FREQ v"))
                && !t_trim.contains("Setup")
                && !t_trim.contains("Installer");
            if is_freq_app {
                let out_ptr = lparam as *mut *mut c_void;
                if !out_ptr.is_null() {
                    *out_ptr = hwnd;
                }
                return 0; // stop enumerating
            }
            1
        }
    }

    fn focus_existing_freq_window() -> bool {
        let mut found: *mut c_void = std::ptr::null_mut();
        unsafe {
            EnumWindows(enum_find_freq_window, (&mut found as *mut *mut c_void) as isize);
            if !found.is_null() {
                if IsIconic(found) != 0 {
                    ShowWindow(found, SW_RESTORE);
                } else {
                    ShowWindow(found, SW_SHOW);
                }
                SetForegroundWindow(found);
                return true;
            }
        }
        false
    }

    /// Ensures only one FREQ Launcher / App window runs at a time.
    /// If FREQ is already open and the user clicks or double-clicks the desktop icon again,
    /// focuses the existing window cleanly instead of spawning duplicates.
    pub fn try_acquire() -> Option<SingleInstanceGuard> {
        let name: Vec<u16> = "Local\\FREQ_Desktop_Launcher_SingleInstance_v1"
            .encode_utf16()
            .chain(std::iter::once(0))
            .collect();

        for attempt in 0..10 {
            unsafe {
                let handle = CreateMutexW(std::ptr::null_mut(), 0, name.as_ptr());
                if handle.is_null() {
                    // Fail-open if OS refuses mutex creation so app can still launch
                    return Some(SingleInstanceGuard(std::ptr::null_mut()));
                }
                if GetLastError() != ERROR_ALREADY_EXISTS {
                    return Some(SingleInstanceGuard(handle));
                }
                CloseHandle(handle);
            }
            // Another instance holds the mutex — if its window is visible, bring it to front and exit.
            if focus_existing_freq_window() {
                return None;
            }
            // If no window was found yet (e.g. previous process is mid-shutdown during self-update), wait briefly.
            if attempt < 9 {
                thread::sleep(Duration::from_millis(250));
            }
        }
        let _ = focus_existing_freq_window();
        None
    }
}

#[tauri::command]
fn toggle_devtools(app: tauri::AppHandle) { if let Some(w) = app.get_webview_window("main") { if w.is_devtools_open() { w.close_devtools(); } else { w.open_devtools(); } } }

fn main() {
    if std::env::args().any(|a| a == "--engine") {
        player::run_engine_process();
        return;
    }

    if std::env::var_os("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS").is_none() {
        std::env::set_var(
            "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
            "--disable-extensions --disable-sync --disable-background-networking --disable-component-update --disable-domain-reliability --no-pings --disable-client-side-phishing-detection --renderer-process-limit=2",
        );
    }

    #[cfg(target_os = "windows")]
    let _single_instance_guard = match single_instance::try_acquire() {
        Some(g) => g,
        None => return,
    };

    logger::init_launch_log();
    let store = FreqProfileStore::load();
    if store.debug_logging {
        logger::set_enabled(true);
    }

    let (player, player_rx) = YouTubePlayerBridge::spawn();
    let initial_status = if !store.yt_auth.access_token.is_empty() || !store.yt_auth.refresh_token.is_empty() {
        let who = if !store.display_name.trim().is_empty() {
            store.display_name.trim().to_string()
        } else {
            store.yt_auth.connected_account.clone()
        };
        if who.is_empty() {
            "Ready — pick a song or search to start listening.".to_string()
        } else {
            format!("Welcome back, {who} — pick a song or search to start listening.")
        }
    } else {
        "Connect your YouTube Music account to sync playlists and stream.".to_string()
    };

    let cached_discovered = store.cached_buffet.discovered_tracks.clone();
    let initial_pre_mute = if store.volume > 0.01 { store.volume } else { 0.75 };
    let initial_platform = store.default_platform.unwrap_or(Platform::YouTubeMusic);
    let shared_state: SharedState = Arc::new(Mutex::new(BackendState {
        store,
        player,
        active_platform: initial_platform,
        tracks: Vec::new(),
        playlists: Vec::new(),
        liked_tracks: Vec::new(),
        playlist_tracks: Vec::new(),
        discovered_tracks: cached_discovered,
        user_selected_track: false,
        subscribed_artists: Vec::new(),
        fresh_releases: Vec::new(),
        selected_playlist_id: None,
        current_idx: 0,
        is_playing: false,
        video_audio_active: false,
        loaded_native_video_id: String::new(),
        position_sec: 0.0,
        listened_sec: 0.0,
        scrobbled_this_track: false,
        shuffle: false,
        repeat_one: false,
        pre_mute_volume: initial_pre_mute,
        status: initial_status,
        lyrics_cache: HashMap::new(),
        played_session_track_sigs: HashSet::new(),
        lyrics_is_synced: false,
        lyrics_status: "Select a track to load synced lyrics.".to_string(),
        lyrics_fetched_key: String::new(),
        lyrics_fetched_duration: 0,
        radio_mode: false,
        radio_seed_label: String::new(),
        radio_mood_context: String::new(),
        radio_fetching: false,
        update_info: None,
        update_checking: false,
        update_in_progress: false,
        update_progress_pct: 0,
        update_progress_msg: String::new(),
        update_error: String::new(),
        search_cache: HashMap::new(),
        weather_cache: None,
        graph_fetching_artists: HashSet::new(),
        last_media_action: HashMap::new(),
        artist_ref_syncing: false,
        artist_ref_sync_progress: String::new(),
        artist_ref_bg_running: false,
    }));

    let state_for_events = Arc::clone(&shared_state);

    tauri::Builder::default()
        .manage(shared_state)
        .setup(move |app| {
            let app_handle = app.handle().clone();
            let state_bg = Arc::clone(&state_for_events);

            let _ = thread::Builder::new().name("player-events".to_string()).spawn(move || {
                while let Ok(ev) = player_rx.recv() {
                    match ev {
                        PlayerEvent::Ready => {
                            logger::log_event("PLAYER", "Engine reported Ready");
                            if let Ok(mut guard) = state_bg.lock() {
                                let vol = guard.store.volume;
                                guard.player.set_volume(vol);
                            }
                        }
                        PlayerEvent::DebugLog { category, message } => {
                            logger::log_event(&category, &message);
                        }
                        PlayerEvent::State { playing, current_time, duration } => {
                            let mut need_dur_lyrics_resync = false;
                            let mut should_scrobble = None;
                            let mut suppress_native_tick = false;
                            if let Ok(mut guard) = state_bg.lock() {
                                if guard.video_audio_active {
                                    // Video iframe owns playback — silence any stray native audio immediately
                                    if playing {
                                        guard.player.pause();
                                    }
                                    guard.is_playing = false;
                                    suppress_native_tick = true;
                                } else {
                                    let prev_pos = guard.position_sec;
                                    guard.is_playing = playing;
                                    if current_time >= 0.0 {
                                        guard.position_sec = current_time;
                                        if playing && current_time > prev_pos && (current_time - prev_pos) < 3.0 {
                                            guard.listened_sec += current_time - prev_pos;
                                        }
                                    }
                                }
                                if duration > 1.0 && !guard.tracks.is_empty() {
                                    let idx = guard.current_idx % guard.tracks.len();
                                    let real_dur = duration.round() as u32;
                                    let cur_dur = guard.tracks[idx].duration_sec;
                                    let is_catalog_locked = guard.tracks[idx].id.starts_with("disco::");
                                    // Never overwrite third-party verified album tracklist durations with mismatched video lengths
                                    if cur_dur == 0 || (!is_catalog_locked && real_dur.abs_diff(cur_dur) <= 8) {
                                        guard.tracks[idx].duration_sec = real_dur;
                                    }
                                    let cur_key = guard.current_lyrics_key();
                                    if !cur_key.is_empty()
                                        && guard.lyrics_fetched_key == cur_key
                                        && (guard.lyrics_fetched_duration == 0
                                            || real_dur.abs_diff(guard.lyrics_fetched_duration) >= 6)
                                    {
                                        guard.lyrics_fetched_duration = real_dur;
                                        need_dur_lyrics_resync = true;
                                    }
                                }
                                if !guard.scrobbled_this_track && guard.listened_sec >= 30.0 && !guard.tracks.is_empty() {
                                    guard.scrobbled_this_track = true;
                                    let t = guard.current_track();
                                    let thumb = upgrade_artwork_url(&t.thumbnail_url, &t.video_id);
                                    let cleaned_art = clean_artist_name(&t.artist);
                                    let eff_art = if is_record_label_channel(&cleaned_art) {
                                        extract_artist_from_title(&t.title).unwrap_or(cleaned_art)
                                    } else {
                                        cleaned_art
                                    };
                                    let mut resolved_genres: Vec<String> = guard
                                        .store
                                        .artist_graphs
                                        .get(&eff_art.to_lowercase())
                                        .map(|g| FreqProfileStore::sanitize_genres(g.genres.clone()))
                                        .unwrap_or_default();
                                    if resolved_genres.is_empty() && !FreqProfileStore::is_garbage_genre(&t.genre) {
                                        resolved_genres.push(t.genre.clone());
                                    }
                                    if resolved_genres.is_empty() {
                                        resolved_genres = FreqProfileStore::sanitize_genres(
                                            infer_genres_from_metadata(&t.artist, &t.title, &t.album),
                                        );
                                    }
                                    let need_genre_lookup = resolved_genres.is_empty();
                                    let scrobble_dur = if duration > 20.0 {
                                        duration.round() as u32
                                    } else {
                                        t.duration_sec
                                    };
                                    let scrobble_ts = now_unix_secs();
                                    let _ = guard.store.record_play(
                                        Platform::YouTubeMusic,
                                        t.title.clone(),
                                        t.artist.clone(),
                                        t.album.clone(),
                                        resolved_genres,
                                        t.video_id.clone(),
                                        thumb,
                                        scrobble_dur,
                                    );
                                    should_scrobble = Some((
                                        eff_art.clone(),
                                        t.title.clone(),
                                        t.album.clone(),
                                        scrobble_ts,
                                        scrobble_dur,
                                        need_genre_lookup,
                                    ));
                                }
                            }
                            if !suppress_native_tick {
                                let _ = app_handle.emit(
                                    "playback-tick",
                                    serde_json::json!({
                                        "playing": playing,
                                        "position_sec": current_time,
                                        "duration_sec": duration
                                    }),
                                );
                            }
                            if need_dur_lyrics_resync {
                                trigger_lyrics_fetch(app_handle.clone(), Arc::clone(&state_bg), true);
                            }
                            if let Some((lfm_artist, lfm_title, lfm_album, lfm_ts, lfm_dur, need_genre_lookup)) = should_scrobble {
                                emit_snapshot(&app_handle, &state_bg);
                                spawn_lastfm_scrobble(
                                    app_handle.clone(),
                                    Arc::clone(&state_bg),
                                    lastfm::PendingLastfmScrobble {
                                        artist: lfm_artist,
                                        track: lfm_title,
                                        album: lfm_album,
                                        timestamp: lfm_ts,
                                        duration_sec: lfm_dur,
                                    },
                                );
                                if need_genre_lookup {
                                    spawn_scrobble_genre_backfill(app_handle.clone(), Arc::clone(&state_bg), false);
                                }
                            }
                        }
                        PlayerEvent::Ended => {
                            let (next_idx, need_radio_more) = {
                                let mut guard = match state_bg.lock() {
                                    Ok(g) => g,
                                    Err(_) => continue,
                                };
                                if guard.video_audio_active || guard.tracks.is_empty() {
                                    (None, None)
                                } else if guard.repeat_one {
                                    (Some(guard.current_idx), None)
                                } else {
                                    let picked = guard.pick_next_non_duplicate_idx(true);
                                    let refill = if picked.is_none() && guard.radio_mode && !guard.radio_fetching {
                                        let cur = guard.current_track();
                                        Some((
                                            clean_artist_name(&cur.artist),
                                            cur.title.clone(),
                                            guard.radio_mood_context.clone(),
                                        ))
                                    } else {
                                        if picked.is_none() {
                                            guard.is_playing = false;
                                            guard.status = "Queue finished (no repeat enabled).".to_string();
                                        }
                                        None
                                    };
                                    (picked, refill)
                                }
                            };
                            if let Some(idx) = next_idx {
                                select_track_internal(app_handle.clone(), Arc::clone(&state_bg), idx);
                            } else if let Some((ra, rt, rm)) = need_radio_more {
                                spawn_vibe_radio_fill(app_handle.clone(), Arc::clone(&state_bg), ra, rt, rm);
                            } else {
                                emit_snapshot(&app_handle, &state_bg);
                            }
                        }
                        PlayerEvent::SessionSignedIn => {
                            let should_handle = if let Ok(mut guard) = state_bg.lock() {
                                if guard.player.login_window_open || !guard.store.yt_auth.yt_session_connected {
                                    guard.store.yt_auth.yt_session_connected = true;
                                    let _ = guard.store.save();
                                    guard.player.close_session_login();
                                    guard.status = "YouTube Music paid audio session connected!".to_string();
                                    true
                                } else {
                                    false
                                }
                            } else {
                                false
                            };
                            if should_handle {
                                logger::log_event("AUTH", "SessionSignedIn handled; saved & closed login window.");
                                emit_snapshot(&app_handle, &state_bg);
                                emit_toast(&app_handle, "Audio session connected!".to_string(), false);
                            }
                        }
                        PlayerEvent::SpotifySessionSignedIn { display_name } => {
                            let label = if let Ok(mut guard) = state_bg.lock() {
                                guard.store.spotify_auth.session_connected = true;
                                guard.store.spotify_auth.session_consent_accepted = true;
                                let clean_name = display_name.trim().to_string();
                                if !clean_name.is_empty() {
                                    guard.store.spotify_auth.connected_account = clean_name.clone();
                                } else if guard.store.spotify_auth.connected_account.trim().is_empty() {
                                    guard.store.spotify_auth.connected_account = if !guard.store.display_name.trim().is_empty() {
                                        guard.store.display_name.trim().to_string()
                                    } else {
                                        "Spotify Account".to_string()
                                    };
                                }
                                if guard.store.theme_mode != ThemeMode::Spotify {
                                    guard.store.last_youtube_theme = Some(guard.store.theme_mode);
                                }
                                guard.active_platform = Platform::Spotify;
                                guard.store.default_platform = Some(Platform::Spotify);
                                guard.store.theme_mode = ThemeMode::Spotify;
                                let acct = guard.store.spotify_auth.connected_account.clone();
                                guard.player.close_spotify_login();
                                let _ = guard.store.save();
                                guard.status = format!("Signed in to Spotify as {acct} — Spotify skin active.");
                                Some(acct)
                            } else {
                                None
                            };
                            if let Some(acct) = label {
                                logger::log_event("AUTH", &format!("SpotifySessionSignedIn handled for {acct}; applied Spotify skin."));
                                emit_snapshot(&app_handle, &state_bg);
                                let _ = app_handle.emit("spotify-login-complete", true);
                                emit_toast(&app_handle, format!("Signed in to Spotify as {acct}"), false);
                            }
                        }
                        PlayerEvent::FallbackActive { video_id } => {
                            logger::log_event("FALLBACK", &format!("FallbackActive video_id={video_id}"));
                        }
                        PlayerEvent::MediaKey { action } => {
                            dispatch_media_action_internal(app_handle.clone(), Arc::clone(&state_bg), &action);
                        }
                        PlayerEvent::Error { code, detail } => {
                            let (track_title, track_artist, track_vid) = if let Ok(guard) = state_bg.lock() {
                                let t = guard.current_track();
                                (t.title, t.artist, t.video_id)
                            } else {
                                (String::new(), String::new(), String::new())
                            };
                            logger::log_error_always(&format!(
                                "YouTube PlayerEvent::Error code={code} detail='{detail}' track='{track_artist} — {track_title}' video_id='{track_vid}'"
                            ));
                            if code == 101 || code == 150 || code == 153 {
                                if let Ok(mut guard) = state_bg.lock() {
                                    if !guard.video_audio_active {
                                        let t = guard.current_track();
                                        if !t.video_id.trim().is_empty() {
                                            let vol = guard.store.volume;
                                            guard.loaded_native_video_id = t.video_id.clone();
                                            guard.status = format!("Embed restricted ({code}) — switching to YouTube Music fallback...");
                                            guard.player.load_fallback(&t.video_id, vol);
                                        }
                                    }
                                }
                                emit_snapshot(&app_handle, &state_bg);
                            } else {
                                let reason = match code {
                                    2 => format!("Invalid YouTube video ID '{}' (Error 2)", track_vid),
                                    5 => "HTML5 player playback error (Error 5)".to_string(),
                                    100 => "Track not found or private (Error 100)".to_string(),
                                    _ => format!("YouTube player error ({code})"),
                                };
                                emit_toast(&app_handle, reason, true);
                            }
                        }
                    }
                }
            });

            let media_rx = media_keys::spawn_listener();
            let app_for_keys = app.handle().clone();
            let state_for_keys = Arc::clone(&state_for_events);
            let _ = thread::Builder::new()
                .name("media-keys-dispatch".to_string())
                .spawn(move || {
                    while let Ok(action) = media_rx.recv() {
                        let key = match action {
                            media_keys::MediaKeyAction::PlayPause => "play_pause",
                            media_keys::MediaKeyAction::Stop => "stop",
                            media_keys::MediaKeyAction::NextTrack => "next",
                            media_keys::MediaKeyAction::PrevTrack => "prev",
                            media_keys::MediaKeyAction::VolumeUp => "vol_up",
                            media_keys::MediaKeyAction::VolumeDown => "vol_down",
                            media_keys::MediaKeyAction::VolumeMute => "mute",
                        };
                        dispatch_media_action_internal(app_for_keys.clone(), Arc::clone(&state_for_keys), key);
                    }
                });

            let app_for_batch = app.handle().clone();
            let state_for_batch = Arc::clone(&state_for_events);
            let _ = thread::Builder::new()
                .name("batch-import-worker".to_string())
                .spawn(move || {
                    thread::sleep(Duration::from_secs(20));
                    loop {
                        let _ = process_pending_batch_wave(&app_for_batch, &state_for_batch, false);
                        thread::sleep(Duration::from_secs(900));
                    }
                });

            let app_for_genres = app.handle().clone();
            let state_for_genres = Arc::clone(&state_for_events);
            let _ = thread::Builder::new()
                .name("genre-backfill-startup".to_string())
                .spawn(move || {
                    thread::sleep(Duration::from_secs(4));
                    spawn_scrobble_genre_backfill(app_for_genres, state_for_genres, false);
                });

            if let Ok(guard) = state_for_events.lock() {
                if guard.store.fullscreen_mode {
                    if let Some(win) = app.get_webview_window("main") {
                        let _ = win.set_fullscreen(true);
                    }
                }
            }

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            toggle_devtools,
            get_state,
            get_artist_orbit,
            get_genre_iceberg,
            bootstrap_profile,
            start_google_signin,
            save_youtube_oauth_credentials,
            sign_out_google,
            start_spotify_signin,
            open_spotify_login,
            complete_spotify_login_manual,
            close_spotify_login,
            sync_spotify_library,
            sign_out_spotify,
            set_active_platform,
            import_spotify_playlist_from_url,
            import_spotify_playlist_from_csv,
            delete_spotify_playlist,
            rename_spotify_playlist,
            remove_track_from_spotify_playlist,
            toggle_spotify_like,
            record_spotify_play,
            open_session_login,
            close_session_login,
            select_track,
            play_or_inject_track,
            set_video_audio_mode,
            set_playback_playing,
            toggle_play_pause,
            next_track,
            prev_track,
            seek_to,
            set_volume,
            set_eq,
            get_default_music_dir,
            pick_local_music_folder,
            scan_local_folders,
            pause_remote_player,
            toggle_shuffle,
            toggle_repeat,
            search_and_play,
            load_playlist_tracks,
            rate_current_track,
            rate_track,
            add_current_to_playlist,
            rename_playlist,
            delete_playlist,
            remove_track_from_playlist,
            create_playlist_with_current_track,
            reload_lyrics,
            update_settings,
            open_logs_folder,
            check_for_updates,
            install_update,
            search_dropdown,
            get_track_comments,
            save_taste_seeds,
            dismiss_release_notes,
            toggle_mute,
            dismiss_import_onboarding,
            preview_playlist_import,
            execute_playlist_import,
            apply_imported_taste,
            run_pending_batches_now,
            clear_pending_batches,
            get_local_weather,
            resync_lyrics,
            record_achievement_unlock,
            merge_cloud_history,
            record_ui_milestone,
            get_artist_info,
            get_artist_discography,
            get_release_tracks,
            browse_playlist_tracks,
            browse_channel_tracks,
            open_youtube_channel,
            browse_genre_tracks,
            play_collection_tracks,
            dispatch_media_key,
            seek_relative,
            adjust_volume,
            create_playlist_empty,
            create_playlist_folder,
            delete_playlist_folder,
            assign_playlist_to_folder,
            close_app,
            get_diagnostics_bundle,
            open_mailto_report,
            rescan_scrobble_genres,
            sync_library_artists,
            resync_artist_reference,
            open_artist_reference_file,
            update_social_preferences,
            save_instagram_story_card,
            open_instagram_stories_folder,
            start_instagram_signin,
            connect_instagram_profile,
            disconnect_instagram,
            start_discord_signin,
            disconnect_discord,
            invite_discord_bot,
            refresh_discord_voice_channels,
            discord_bot_summon,
            discord_bot_play_selection,
            discord_bot_control,
            ensure_local_discord_bot,
            stop_local_discord_bot,
            start_lastfm_auth,
            complete_lastfm_auth,
            disconnect_lastfm,
            update_lastfm_settings,
            swap_with_official_audio,
            prefetch_album_tracks
        ])
        .build(tauri::generate_context!())
        .expect("error while building FREQ Tauri application")
        .run(|_app_handle, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                stop_local_discord_bot_child();
            }
        });
}

#[tauri::command]
fn record_achievement_unlock(
    state: State<'_, SharedState>,
    id: String,
    unlocked_at: u64,
) -> Result<(), String> {
    let key = id.trim().to_string();
    if key.is_empty() {
        return Ok(());
    }
    let mut guard = state.lock().map_err(|e| e.to_string())?;
    let ts = if unlocked_at > 0 { unlocked_at } else { now_unix_secs() };
    guard.store.unlocked_achievements.entry(key).or_insert(ts);
    let _ = guard.store.save();
    Ok(())
}

#[tauri::command]
fn merge_cloud_history(
    app: AppHandle,
    state: State<'_, SharedState>,
    scrobbles: Vec<storage::ScrobbleEntry>,
    artist_counts: std::collections::HashMap<String, u64>,
    genre_counts: std::collections::HashMap<String, u64>,
    taste_seeds: Vec<String>,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let mut seen: std::collections::HashSet<(u64, String, String)> = guard
            .store
            .scrobbles
            .iter()
            .map(|s| (s.timestamp, s.title.to_lowercase(), s.artist.to_lowercase()))
            .collect();
        for sc in scrobbles {
            if sc.title.trim().is_empty() && sc.artist.trim().is_empty() {
                continue;
            }
            let key = (sc.timestamp, sc.title.to_lowercase(), sc.artist.to_lowercase());
            if seen.insert(key) {
                guard.store.scrobbles.push(sc);
            }
        }
        guard.store.scrobbles.sort_by(|a, b| a.timestamp.cmp(&b.timestamp));
        if guard.store.scrobbles.len() > 2500 {
            let drain_n = guard.store.scrobbles.len() - 2500;
            guard.store.scrobbles.drain(0..drain_n);
        }
        for (k, v) in artist_counts {
            let e = guard.store.artist_counts.entry(k).or_insert(0);
            if v > *e { *e = v; }
        }
        for (k, v) in genre_counts {
            let e = guard.store.genre_counts.entry(k).or_insert(0);
            if v > *e { *e = v; }
        }
        for seed in taste_seeds {
            if !seed.trim().is_empty() && !guard.store.taste_seeds.iter().any(|s| s.eq_ignore_ascii_case(&seed)) {
                guard.store.taste_seeds.push(seed);
            }
        }
        guard.store.rebuild_genre_counts();
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    Ok(())
}

#[tauri::command]
fn record_ui_milestone(
    app: AppHandle,
    state: State<'_, SharedState>,
    kind: String,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        match kind.trim() {
            "lyrics_stage" => {
                guard.store.lyrics_stage_opens = guard.store.lyrics_stage_opens.saturating_add(1);
            }
            "cabin_visit" => {
                guard.store.cabin_visits_triggered = guard.store.cabin_visits_triggered.saturating_add(1);
            }
            "abyssal_treasure" => {
                guard.store.abyssal_treasures_found = guard.store.abyssal_treasures_found.saturating_add(1);
            }
            _ => return Ok(()),
        }
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    Ok(())
}

#[tauri::command]
async fn get_artist_info(
    state: State<'_, SharedState>,
    artist_name: String,
    track_title: Option<String>,
) -> Result<ArtistInfo, String> {
    let raw_title = track_title.as_deref().unwrap_or("");
    let (resolved, _label) = resolve_track_artist(&artist_name, raw_title);
    let lookup = if resolved.is_empty() { artist_name.trim().to_string() } else { resolved };
    if lookup.is_empty() {
        return Err("No artist specified.".to_string());
    }
    let cached_graph = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.artist_graphs.get(&lookup.to_lowercase()).cloned()
    };
    let raw_artist = artist_name.clone();
    let title_owned = track_title.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut info = fetch_artist_info(&raw_artist, title_owned.as_deref(), cached_graph.as_ref());
        if info.top_tracks.is_empty() && !info.top_track_items.is_empty() {
            info.top_tracks = info.top_track_items.iter().map(|t| t.title.clone()).collect();
        }
        if info.top_tracks.is_empty() {
            info.top_tracks = lastfm::fetch_artist_top_tracks_quick("", &info.name, 8);
        }
        if info.top_track_items.is_empty() && !info.top_tracks.is_empty() {
            info.top_track_items = info
                .top_tracks
                .iter()
                .map(|title| crate::api::ArtistTopTrackItem {
                    title: title.clone(),
                    album: String::new(),
                    artwork_url: info.image_url.clone(),
                })
                .collect();
        }
        info
    })
        .await
        .map_err(|e| format!("Artist info lookup failed: {e}"))
}

#[tauri::command]
async fn get_artist_orbit(
    artist_name: String,
    origin_artist: Option<String>,
    force_refresh: Option<bool>,
) -> Result<lastfm::ArtistOrbitResult, String> {
    let sf_key = format!("get_artist_orbit:{}", artist_name.trim().to_ascii_lowercase());
    let Some(_sf_permit) = singleflight::try_acquire_discovery(sf_key) else {
        return Err("Discovery request already in progress.".to_string());
    };
    tauri::async_runtime::spawn_blocking(move || {
        if force_refresh.unwrap_or(false) {
            lastfm::clear_orbit_cache_entry(&artist_name);
            if let Some(orig) = origin_artist.as_deref() {
                lastfm::clear_orbit_cache_entry(orig);
            }
        }
        lastfm::fetch_artist_orbit("", &artist_name, origin_artist.as_deref())
    })
    .await
    .map_err(|e| format!("Artist orbit worker failed: {e}"))?
}

#[tauri::command]
async fn get_genre_iceberg(
    genre_name: String,
    force_refresh: Option<bool>,
) -> Result<lastfm::GenreIcebergResult, String> {
    let sf_key = format!("get_genre_iceberg:{}", genre_name.trim().to_ascii_lowercase());
    let Some(_sf_permit) = singleflight::try_acquire_discovery(sf_key) else {
        return Err("Discovery request already in progress.".to_string());
    };
    tauri::async_runtime::spawn_blocking(move || {
        if force_refresh.unwrap_or(false) {
            lastfm::clear_iceberg_cache_entry(&genre_name);
        }
        lastfm::fetch_genre_iceberg("", &genre_name)
    })
        .await
        .map_err(|e| format!("Genre iceberg worker failed: {e}"))?
}

#[tauri::command]
async fn get_artist_discography(artist_name: String) -> Result<ArtistDiscography, String> {
    let clean = artist_name.trim().to_string();
    if clean.is_empty() {
        return Err("No artist specified.".to_string());
    }
    tauri::async_runtime::spawn_blocking(move || fetch_artist_discography(&clean))
        .await
        .map_err(|e| format!("Discography lookup failed: {e}"))?
}

#[tauri::command]
async fn get_release_tracks(
    artist_name: String,
    release_title: String,
    itunes_collection_id: Option<u64>,
    deezer_album_id: Option<u64>,
    mb_release_group_id: Option<String>,
) -> Result<Vec<DiscographyTrack>, String> {
    let artist = artist_name.trim().to_string();
    let title = release_title.trim().to_string();
    let it_id = itunes_collection_id.unwrap_or(0);
    let dz_id = deezer_album_id.unwrap_or(0);
    let mb_id = mb_release_group_id.unwrap_or_default();
    tauri::async_runtime::spawn_blocking(move || {
        fetch_release_tracks(&artist, &title, it_id, dz_id, &mb_id)
    })
    .await
    .map_err(|e| format!("Tracklist lookup failed: {e}"))?
}

#[tauri::command]
async fn browse_playlist_tracks(
    state: State<'_, SharedState>,
    playlist_id: String,
) -> Result<Vec<TrackItem>, String> {
    let mut auth = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.yt_auth.clone()
    };
    let pid = playlist_id.trim().to_string();
    if pid.is_empty() {
        return Err("Missing playlist ID.".to_string());
    }
    let prev_tok = auth.access_token.clone();
    let prev_exp = auth.expires_at_unix;
    let (tracks_res, updated_auth) = tauri::async_runtime::spawn_blocking(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| fetch_playlist_tracks(&token, &pid));
        (res, auth)
    })
    .await
    .map_err(|e| format!("Could not load playlist: {e}"))?;
    if updated_auth.access_token != prev_tok || updated_auth.expires_at_unix != prev_exp {
        if let Ok(mut guard) = state.lock() {
            guard.store.yt_auth = updated_auth;
            let _ = guard.store.save();
        }
    }
    tracks_res
}

#[tauri::command]
async fn browse_channel_tracks(
    state: State<'_, SharedState>,
    channel_id: String,
    channel_name: String,
) -> Result<Vec<TrackItem>, String> {
    let mut auth = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.yt_auth.clone()
    };
    let cid = channel_id.trim().to_string();
    let cname = channel_name.trim().to_string();
    if cid.is_empty() {
        return Err("Missing YouTube channel ID.".to_string());
    }
    let prev_tok = auth.access_token.clone();
    let prev_exp = auth.expires_at_unix;
    let (tracks_res, updated_auth) = tauri::async_runtime::spawn_blocking(move || {
        let res = ensure_valid_access_token(&mut auth)
            .and_then(|token| fetch_channel_tracks(&token, &cid, &cname));
        (res, auth)
    })
    .await
    .map_err(|e| format!("Could not load channel: {e}"))?;
    if updated_auth.access_token != prev_tok || updated_auth.expires_at_unix != prev_exp {
        if let Ok(mut guard) = state.lock() {
            guard.store.yt_auth = updated_auth;
            let _ = guard.store.save();
        }
    }
    tracks_res
}

#[tauri::command]
fn open_youtube_channel(channel_id: String) -> Result<(), String> {
    let cid = channel_id.trim();
    if cid.len() < 4
        || cid.len() > 64
        || !cid
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
    {
        return Err("Invalid YouTube channel ID.".to_string());
    }
    let url = format!("https://www.youtube.com/channel/{cid}");
    api::open_external_url(&url)
}

#[tauri::command]
async fn browse_genre_tracks(
    state: State<'_, SharedState>,
    query: String,
    genre_label: Option<String>,
) -> Result<Vec<TrackItem>, String> {
    let (mut auth, graphs_snapshot, cached_disc, disliked_ids, suppressed_artists) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (
            guard.store.yt_auth.clone(),
            guard.store.artist_graphs.clone(),
            guard.discovered_tracks.clone(),
            guard
                .store
                .disliked_video_ids
                .iter()
                .map(|s| s.trim().to_string())
                .collect::<HashSet<String>>(),
            guard
                .store
                .suppressed_artists
                .iter()
                .map(|s| clean_artist_name(s).to_lowercase())
                .collect::<HashSet<String>>(),
        )
    };
    let q = query.trim().to_string();
    let label_clean = genre_label.unwrap_or_default().trim().to_string();
    if q.is_empty() && label_clean.is_empty() {
        return Err("Missing genre query.".to_string());
    }
    let lock_label = if !label_clean.is_empty() {
        label_clean.clone()
    } else {
        q.clone()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let target_family = genre_family_for_label(&lock_label).unwrap_or("");
        let allow_podcast = target_family == "podcast";
        let mut pool: Vec<TrackItem> = Vec::new();

        // 1. Pull already-verified same-genre tracks from cached artist scene graphs & buffet cache
        if !target_family.is_empty() {
            for graph in graphs_snapshot.values() {
                let g_match = graph
                    .genres
                    .iter()
                    .any(|g| genre_family_for_label(g) == Some(target_family));
                if !g_match {
                    continue;
                }
                for gt in &graph.youtube_verified_tracks {
                    let mut c = gt.clone();
                    if c.genre.trim().is_empty() {
                        c.genre = lock_label.clone();
                    }
                    pool.push(c);
                }
            }
            for dt in cached_disc {
                let akey = clean_artist_name(&dt.artist).to_lowercase();
                let known_g = graphs_snapshot.get(&akey).map(|g| g.genres.as_slice());
                if let Some(score) = track_coherence_score(&dt, target_family, known_g, allow_podcast) {
                    if score >= 100 {
                        let mut c = dt;
                        if c.genre.trim().is_empty() {
                            c.genre = lock_label.clone();
                        }
                        pool.push(c);
                    }
                }
            }
        }

        // 2. Pull genre-anchored curated peer tracks so the buffet is rich and strictly cohesive
        if !target_family.is_empty() {
            let curated = curated_peers_for_family(target_family);
            if !curated.is_empty() {
                let offset = (now_unix_secs() as usize / 180) % curated.len();
                for step in 0..curated.len().min(5) {
                    let peer = curated[(offset + step) % curated.len()];
                    let found = search_tracks_zero_quota(&format!("{peer} official audio"), 3);
                    for mut tr in found {
                        if tr.genre.trim().is_empty() {
                            tr.genre = lock_label.clone();
                        }
                        tr.album = format!("Discover • {lock_label}");
                        pool.push(tr);
                    }
                }
            }
        }

        // 2b. When Suggested Mix is seeded by an artist (e.g. "Suggested (Artist)"), blend seed top tracks + peers
        let suggested_seed_artist = lock_label
            .strip_prefix("Suggested (")
            .and_then(|s| s.strip_suffix(')'))
            .map(clean_artist_name)
            .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case("YouTube Music"));

        if let Some(ref seed_art) = suggested_seed_artist {
            for mut tr in search_tracks_zero_quota(&format!("\"{seed_art}\" official audio"), 8) {
                tr.album = format!("Suggested • {seed_art}");
                pool.push(tr);
            }
            let seed_key = seed_art.to_lowercase();
            let mut peers: Vec<String> = graphs_snapshot
                .get(&seed_key)
                .map(|g| g.related_artists.iter().take(5).cloned().collect())
                .unwrap_or_default();
            if peers.len() < 4 {
                for (lfm_peer, _) in lastfm::fetch_similar_artists_with_scores("", seed_art, 6) {
                    if !peers.iter().any(|p| p.eq_ignore_ascii_case(&lfm_peer)) {
                        peers.push(lfm_peer);
                    }
                    if peers.len() >= 5 {
                        break;
                    }
                }
            }
            for peer in peers.into_iter().take(5) {
                for mut tr in search_tracks_zero_quota(&format!("\"{peer}\" official audio"), 3) {
                    tr.album = format!("Suggested • {seed_art}");
                    pool.push(tr);
                }
            }
        }

        // 3. Supplement with query-based suggested music search (avoiding remix-biased queries for Suggested artist mixes)
        let token = ensure_valid_access_token(&mut auth).unwrap_or_default();
        let effective_q = if let Some(ref seed_art) = suggested_seed_artist {
            format!("{seed_art} official audio")
        } else {
            q.clone()
        };
        if let Ok(extra) = fetch_suggested_music(&token, &effective_q) {
            pool.extend(extra);
        }

        // 4. Strictly filter out disliked tracks, suppressed artists, and ANY conflicting genre family
        let cleaned_pool: Vec<TrackItem> = pool
            .into_iter()
            .filter(|t| {
                let vid = t.video_id.trim();
                if disliked_ids.contains(vid) {
                    return false;
                }
                let akey = clean_artist_name(&t.artist).to_lowercase();
                !suppressed_artists.contains(&akey)
            })
            .collect();

        let per_artist_cap = if suggested_seed_artist.is_some() { 5 } else { 3 };
        let coherent = filter_tracks_for_genre_coherence(
            cleaned_pool,
            &lock_label,
            Some(&graphs_snapshot),
            per_artist_cap,
        );
        // Enforce strict max 2 versions of the same canonical base song (prevents remix floods)
        let mut filtered = deduplicate_and_cap_base_songs(coherent, 2);

        // Ensure Suggested Mixes hit 12-15 songs whenever additional peer tracks are available
        if filtered.len() < 10 {
            if let Some(ref seed_art) = suggested_seed_artist {
                let extra = search_tracks_zero_quota(&format!("similar to {seed_art} official audio"), 16);
                let mut combined = filtered;
                combined.extend(extra);
                filtered = deduplicate_and_cap_base_songs(combined, 2);
            }
        }

        if filtered.is_empty() {
            return Err(format!("No related tracks found for '{lock_label}'."));
        }
        let max_mix_len = if lock_label.starts_with("Suggested") { 15 } else { 20 };
        Ok(filtered.into_iter().take(max_mix_len).collect())
    })
    .await
    .map_err(|e| format!("Could not load genre mix: {e}"))?
}

#[tauri::command]
fn play_collection_tracks(
    app: AppHandle,
    state: State<'_, SharedState>,
    tracks: Vec<TrackItem>,
    start_idx: usize,
    label: String,
    playlist_id: Option<String>,
    shuffle: Option<bool>,
    radio_context: Option<String>,
) -> Result<(), String> {
    if tracks.is_empty() {
        return Err("No playable tracks in this collection.".to_string());
    }
    let idx = start_idx.min(tracks.len().saturating_sub(1));
    let clean_pl = playlist_id.filter(|s| !s.trim().is_empty());
    let clean_radio_ctx = radio_context.unwrap_or_default().trim().to_string();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.tracks = tracks;
        guard.selected_playlist_id = clean_pl.clone();
        guard.radio_fetching = false;
        if clean_pl.is_none() && !clean_radio_ctx.is_empty() {
            guard.radio_mode = true;
            guard.radio_seed_label = format!("Discover Radio • {label}");
            guard.radio_mood_context = clean_radio_ctx;
        } else {
            guard.radio_mode = false;
            guard.radio_seed_label.clear();
            guard.radio_mood_context.clear();
        }
        if let Some(sh) = shuffle {
            guard.shuffle = sh;
        }
        guard.status = format!("Playing '{label}'");
    }
    select_track_internal(app, state.inner().clone(), idx);
    Ok(())
}

#[tauri::command]
fn dispatch_media_key(
    app: AppHandle,
    state: State<'_, SharedState>,
    action: String,
) -> Result<(), String> {
    dispatch_media_action_internal(app, state.inner().clone(), action.trim());
    Ok(())
}

#[tauri::command]
fn seek_relative(
    app: AppHandle,
    state: State<'_, SharedState>,
    delta_sec: f32,
) -> Result<(), String> {
    seek_relative_internal(app, state.inner().clone(), delta_sec);
    Ok(())
}

#[tauri::command]
fn adjust_volume(
    app: AppHandle,
    state: State<'_, SharedState>,
    delta: f32,
) -> Result<(), String> {
    adjust_volume_internal(app, state.inner().clone(), delta);
    Ok(())
}

#[tauri::command]
fn create_playlist_empty(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_title: String,
    privacy: String,
    include_current: Option<bool>,
) -> Result<(), String> {
    let clean_title = playlist_title.trim().to_string();
    if clean_title.is_empty() {
        return Err("Please enter a name for the new playlist.".to_string());
    }
    let (track, mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        (guard.current_track(), guard.store.yt_auth.clone(), guard.is_signed_in())
    };
    if !signed_in {
        emit_toast(&app, "Connect your Google account first to create playlists.".to_string(), true);
        return Ok(());
    }
    let add_cur = include_current.unwrap_or(false);
    let shared = state.inner().clone();
    thread::spawn(move || {
        let token = match ensure_valid_access_token(&mut auth) {
            Ok(t) => t,
            Err(err) => {
                emit_toast(&app, err, true);
                return;
            }
        };
        let new_id = match create_youtube_playlist(
            &token,
            &clean_title,
            "Created with FREQ Desktop Music Player",
            &privacy,
        ) {
            Ok(id) => id,
            Err(err) => {
                emit_toast(&app, err, true);
                return;
            }
        };
        let mut added_count = 0u32;
        if add_cur && !track.video_id.trim().is_empty()
            && add_video_to_youtube_playlist(&token, &new_id, track.video_id.trim()).is_ok() {
                added_count = 1;
            }
        let mut next_playlists = fetch_user_playlists(&token).unwrap_or_default();
        if !next_playlists.iter().any(|p| p.id == new_id) {
            next_playlists.insert(
                0,
                YouTubePlaylistSummary {
                    id: new_id.clone(),
                    title: clean_title.clone(),
                    item_count: added_count,
                },
            );
        }
        if let Ok(mut guard) = shared.lock() {
            guard.playlists = next_playlists;
            guard.store.playlists_created_count = guard.store.playlists_created_count.saturating_add(1);
            let _ = guard.store.save();
            guard.status = format!("Created playlist '{clean_title}'");
        }
        let _ = app.emit("playlist-created", serde_json::json!({ "id": new_id, "title": clean_title }));
        emit_snapshot(&app, &shared);
        emit_toast(&app, format!("Created playlist '{clean_title}'"), false);
    });
    Ok(())
}

#[tauri::command]
fn create_playlist_folder(
    app: AppHandle,
    state: State<'_, SharedState>,
    name: String,
) -> Result<PlaylistFolder, String> {
    let clean = name.trim().to_string();
    if clean.is_empty() {
        return Err("Please enter a folder name.".to_string());
    }
    let folder = PlaylistFolder {
        id: format!("folder_{}", now_unix_secs()),
        name: clean.clone(),
        playlist_ids: Vec::new(),
    };
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.playlist_folders.push(folder.clone());
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, format!("Created folder '{clean}'"), false);
    Ok(folder)
}

#[tauri::command]
fn delete_playlist_folder(
    app: AppHandle,
    state: State<'_, SharedState>,
    folder_id: String,
) -> Result<(), String> {
    let fid = folder_id.trim();
    if fid.is_empty() {
        return Ok(());
    }
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.playlist_folders.retain(|f| f.id != fid);
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, "Playlist folder removed.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn assign_playlist_to_folder(
    app: AppHandle,
    state: State<'_, SharedState>,
    playlist_id: String,
    folder_id: Option<String>,
) -> Result<(), String> {
    let pid = playlist_id.trim().to_string();
    if pid.is_empty() {
        return Ok(());
    }
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        for f in &mut guard.store.playlist_folders {
            f.playlist_ids.retain(|id| id != &pid);
        }
        if let Some(target_fid) = folder_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(folder) = guard.store.playlist_folders.iter_mut().find(|f| f.id == target_fid) {
                folder.playlist_ids.push(pid);
            }
        }
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    Ok(())
}

#[tauri::command]
fn close_app(app: AppHandle) {
    app.exit(0);
}

#[derive(Clone, Serialize)]
pub struct DiagnosticsBundle {
    pub version: String,
    pub os: String,
    pub arch: String,
    pub theme: String,
    pub signed_in: bool,
    pub yt_session_connected: bool,
    pub debug_logging: bool,
    pub recent_logs: String,
}

#[tauri::command]
fn get_diagnostics_bundle(state: State<'_, SharedState>) -> Result<DiagnosticsBundle, String> {
    let guard = state.lock().map_err(|e| e.to_string())?;
    Ok(DiagnosticsBundle {
        version: env!("CARGO_PKG_VERSION").to_string(),
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        theme: format!("{:?}", guard.store.theme_mode),
        signed_in: guard.is_signed_in(),
        yt_session_connected: guard.store.yt_auth.yt_session_connected,
        debug_logging: guard.store.debug_logging,
        recent_logs: logger::read_recent_sanitized_log(25),
    })
}

#[tauri::command]
fn open_mailto_report(mailto_url: String) -> Result<(), String> {
    open_mailto_url(&mailto_url)
}

fn spawn_artist_reference_enrichment(
    app: AppHandle,
    state: SharedState,
    force_clear: bool,
    manual_trigger: bool,
) {
    let targets: Vec<String> = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        if manual_trigger && guard.artist_ref_syncing {
            return;
        }
        if !manual_trigger && (guard.artist_ref_bg_running || guard.artist_ref_syncing) {
            return;
        }

        // Pull any manual or existing entries from artists.txt on disk and merge strictly deduplicated
        if let Ok(file_artists) = FreqProfileStore::read_artist_reference_file() {
            let mut split_clean: Vec<String> = Vec::new();
            for raw in file_artists {
                let parts = split_artist_collaborators(&raw);
                for p in parts {
                    split_clean.push(p);
                }
            }
            guard.store.merge_library_artists(&split_clean);
        }

        // Also ingest current tracks in memory so playlist & liked artists + collabs are always up to date
        let live_tracks: Vec<TrackItem> = guard
            .liked_tracks
            .iter()
            .chain(guard.playlist_tracks.iter())
            .cloned()
            .collect();
        guard.ingest_tracks_for_artist_ref(&live_tracks);
        let _ = guard.store.write_artist_reference_file();

        if force_clear {
            guard.store.artist_graphs.clear();
            guard.store.cached_buffet.community_playlists.clear();
            guard.store.cached_buffet.discovered_tracks.clear();
            guard.store.cached_buffet.updated_at = 0;
            guard.discovered_tracks.clear();
        }

        let now = now_unix_secs();
        let max_batch = if manual_trigger { 14 } else { 6 };

        // Prioritize artists who have collaborations first so their genre clouds bridge cleanly,
        // then remaining uncached/stale local reference artists.
        let mut candidates: Vec<(String, usize)> = guard
            .store
            .library_artists
            .iter()
            .filter_map(|name| {
                let key = FreqProfileStore::artist_canonical_key(name);
                if key.is_empty() {
                    return None;
                }
                if !force_clear {
                    if let Some(existing) = guard.store.artist_graphs.get(&key) {
                        let age = now.saturating_sub(existing.updated_at);
                        if age < 7 * 86_400
                            && (!existing.related_artists.is_empty()
                                || !existing.youtube_verified_tracks.is_empty())
                        {
                            return None;
                        }
                    }
                }
                let collab_degree = guard
                    .store
                    .artist_collaborations
                    .get(&key)
                    .map(|m| m.len())
                    .unwrap_or(0);
                Some((name.clone(), collab_degree))
            })
            .collect();

        candidates.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.0.cmp(&b.0)));

        let picked: Vec<String> = candidates
            .into_iter()
            .take(max_batch)
            .map(|(name, _)| name)
            .collect();

        if picked.is_empty() {
            if manual_trigger {
                guard.store.artist_reference_last_synced = now;
                let _ = guard.store.save();
            }
            return;
        }

        if manual_trigger {
            guard.artist_ref_syncing = true;
            guard.artist_ref_sync_progress = format!(
                "Resyncing 0 of {} artists via Last.fm & scene cloud...",
                picked.len()
            );
        } else {
            guard.artist_ref_bg_running = true;
        }
        let _ = guard.store.save();
        picked
    };

    if manual_trigger {
        emit_snapshot(&app, &state);
    }

    let _ = thread::Builder::new()
        .name("artist-reference-sync".to_string())
        .spawn(move || {
            let total = targets.len();
            let mut synced_ok = 0usize;

            for (idx, artist_name) in targets.into_iter().enumerate() {
                if manual_trigger {
                    if let Ok(mut guard) = state.lock() {
                        guard.artist_ref_sync_progress = format!(
                            "Mapping {} of {} ({artist_name}) via scene graph...",
                            idx + 1,
                            total
                        );
                    }
                    emit_snapshot(&app, &state);
                }

                let graph = fetch_artist_graph_zero_quota(&artist_name);
                if !graph.artist.is_empty()
                    && (!graph.related_artists.is_empty()
                        || !graph.youtube_verified_tracks.is_empty()
                        || !graph.community_playlists.is_empty()
                        || !graph.genres.is_empty())
                {
                    if let Ok(mut guard) = state.lock() {
                        // Deduplicated discovery tracks merge
                        if !graph.youtube_verified_tracks.is_empty() {
                            let mut merged: Vec<TrackItem> = Vec::new();
                            let mut seen_v: HashSet<String> = HashSet::new();
                            let mut seen_sig: HashSet<String> = HashSet::new();
                            for tr in graph
                                .youtube_verified_tracks
                                .iter()
                                .chain(guard.discovered_tracks.iter())
                            {
                                if merged.len() >= 30 {
                                    break;
                                }
                                let vk = tr.video_id.trim().to_lowercase();
                                let sig = format!(
                                    "{}::{}",
                                    tr.title.trim().to_lowercase(),
                                    clean_artist_name(&tr.artist).to_lowercase()
                                );
                                if !vk.is_empty() && seen_v.insert(vk) && seen_sig.insert(sig) {
                                    merged.push(tr.clone());
                                }
                            }
                            guard.discovered_tracks = merged.clone();
                            guard.store.cached_buffet.discovered_tracks = merged;
                            guard.store.cached_buffet.updated_at = now_unix_secs();
                        }

                        // Deduplicated community playlists merge
                        if !graph.community_playlists.is_empty() {
                            let mut merged_cp: Vec<CachedCommunityPlaylist> = Vec::new();
                            let mut seen_id: HashSet<String> = HashSet::new();
                            let mut seen_sig: HashSet<String> = HashSet::new();
                            for cp in graph
                                .community_playlists
                                .iter()
                                .chain(guard.store.cached_buffet.community_playlists.iter())
                            {
                                if merged_cp.len() >= 14 {
                                    break;
                                }
                                let pid = cp.id.trim().to_string();
                                let psig = format!(
                                    "{}::{}",
                                    cp.title.trim().to_lowercase(),
                                    cp.channel.trim().to_lowercase()
                                );
                                if !pid.is_empty()
                                    && seen_id.insert(pid)
                                    && seen_sig.insert(psig)
                                {
                                    merged_cp.push(cp.clone());
                                }
                            }
                            guard.store.cached_buffet.community_playlists = merged_cp;
                            guard.store.cached_buffet.updated_at = now_unix_secs();
                        }

                        let key = FreqProfileStore::artist_canonical_key(&graph.artist);
                        if !key.is_empty() {
                            guard.store.artist_graphs.insert(key, graph);
                        }
                        if guard.store.artist_graphs.len() > 240 {
                            let mut entries: Vec<(String, u64)> = guard
                                .store
                                .artist_graphs
                                .iter()
                                .map(|(k, v)| (k.clone(), v.updated_at))
                                .collect();
                            entries.sort_by_key(|(_, ts)| *ts);
                            let excess = guard.store.artist_graphs.len().saturating_sub(240);
                            for (old_k, _) in entries.into_iter().take(excess) {
                                guard.store.artist_graphs.remove(&old_k);
                            }
                        }
                        synced_ok += 1;
                    }
                }

                // Polite pacing so Last.fm / ListenBrainz / Deezer stay responsive and never throttle
                if idx + 1 < total {
                    thread::sleep(Duration::from_millis(if manual_trigger { 900 } else { 1800 }));
                }
            }

            if let Ok(mut guard) = state.lock() {
                guard.artist_ref_syncing = false;
                guard.artist_ref_bg_running = false;
                guard.artist_ref_sync_progress.clear();
                guard.store.artist_reference_last_synced = now_unix_secs();
                let _ = guard.store.write_artist_reference_file();
                let _ = guard.store.save();
            }
            emit_snapshot(&app, &state);
            if manual_trigger {
                emit_toast(
                    &app,
                    format!(
                        "Resynced {synced_ok} artist maps from artists.txt & refreshed Explore suggestions."
                    ),
                    false,
                );
            }
        });
}

#[tauri::command]
fn sync_library_artists(
    app: AppHandle,
    state: State<'_, SharedState>,
    artists: Vec<String>,
    collab_pairs: Option<Vec<(String, String)>>,
) -> Result<ArtistReferenceStatus, String> {
    let mut split_clean: Vec<String> = Vec::new();
    for raw in artists {
        for part in split_artist_collaborators(&raw) {
            split_clean.push(part);
        }
    }

    let (status, should_enrich) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let list_changed = guard.store.merge_library_artists(&split_clean);
        let mut collab_changed = false;
        if let Some(pairs) = collab_pairs {
            for (a, b) in pairs {
                let pa = split_artist_collaborators(&a);
                let pb = split_artist_collaborators(&b);
                for x in &pa {
                    for y in &pb {
                        if guard.store.record_artist_collaboration(x, y) {
                            collab_changed = true;
                        }
                    }
                }
            }
        }
        if list_changed || collab_changed {
            let _ = guard.store.write_artist_reference_file();
            let _ = guard.store.save();
        }
        let has_uncached = guard.store.library_artists.iter().any(|name| {
            let key = FreqProfileStore::artist_canonical_key(name);
            !key.is_empty() && !guard.store.artist_graphs.contains_key(&key)
        });
        (guard.artist_reference_status(), has_uncached)
    };

    if should_enrich {
        spawn_artist_reference_enrichment(app.clone(), state.inner().clone(), false, false);
    }
    emit_snapshot(&app, state.inner());
    Ok(status)
}

#[tauri::command]
fn resync_artist_reference(
    app: AppHandle,
    state: State<'_, SharedState>,
    force_clear: Option<bool>,
) -> Result<(), String> {
    let clear = force_clear.unwrap_or(true);
    spawn_artist_reference_enrichment(app, state.inner().clone(), clear, true);
    Ok(())
}

#[tauri::command]
fn open_artist_reference_file(state: State<'_, SharedState>) -> Result<(), String> {
    let path = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.write_artist_reference_file()?
    };
    let folder = path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or(path);
    open_folder_in_file_manager(&folder)
}

impl BackendState {
    fn socials_snapshot(&self) -> SocialsSnapshot {
        let s = &self.store.social_state;
        let stories_dir = FreqProfileStore::stories_dir_path()
            .map(|p| p.to_string_lossy().to_string())
            .unwrap_or_else(|_| "stories".to_string());
        SocialsSnapshot {
            instagram_connected: s.instagram_connected,
            instagram_app_id: s.instagram_app_id.clone(),
            instagram_redirect_uri: INSTAGRAM_LOOPBACK_REDIRECT_URI.to_string(),
            instagram_user_id: s.instagram_user_id.clone(),
            instagram_handle: s.instagram_handle.clone(),
            instagram_display_name: s.instagram_display_name.clone(),
            instagram_avatar_url: s.instagram_avatar_url.clone(),
            instagram_connection_mode: s.instagram_connection_mode.clone(),
            instagram_story_style: if s.instagram_story_style.trim().is_empty() {
                "studio".to_string()
            } else {
                s.instagram_story_style.clone()
            },
            instagram_include_lyric: s.instagram_include_lyric,
            instagram_shares_count: s.instagram_shares_count,
            stories_dir,
            discord_connected: s.discord_connected,
            discord_client_id: s.discord_client_id.clone(),
            discord_redirect_uri: DISCORD_LOOPBACK_REDIRECT_URI.to_string(),
            discord_user_id: s.discord_user_id.clone(),
            discord_username: s.discord_username.clone(),
            discord_global_name: s.discord_global_name.clone(),
            discord_avatar_url: s.discord_avatar_url.clone(),
            discord_has_bot_token: !s.discord_bot_token.trim().is_empty(),
            discord_bot_bridge_url: s.discord_bot_bridge_url.clone(),
            discord_guilds: s.discord_guilds.clone(),
            discord_active_guild_id: s.discord_active_guild_id.clone(),
            discord_active_channel_id: s.discord_active_channel_id.clone(),
            discord_active_channel_name: s.discord_active_channel_name.clone(),
            discord_bot_in_voice: s.discord_bot_in_voice,
            discord_bot_paused: s.discord_bot_paused,
            discord_sync_playback: s.discord_sync_playback,
            discord_rich_presence: s.discord_rich_presence,
            discord_bot_queue: s.discord_bot_queue.clone(),
            lastfm_connected: s.lastfm_connected && !s.lastfm_session_key.trim().is_empty(),
            lastfm_username: s.lastfm_username.clone(),
            lastfm_scrobbling_enabled: s.lastfm_scrobbling_enabled,
            lastfm_has_credentials: lastfm::resolve_credentials(&s.lastfm_api_key, &s.lastfm_api_secret).is_some(),
            lastfm_embedded_credentials: lastfm::has_embedded_credentials(),
            lastfm_pending_auth: !s.lastfm_pending_token.trim().is_empty(),
            lastfm_pending_scrobbles_count: s.lastfm_pending_scrobbles.len(),
        }
    }
}

#[derive(Deserialize)]
struct SocialPreferencesPatch {
    instagram_handle: Option<String>,
    instagram_story_style: Option<String>,
    instagram_include_lyric: Option<bool>,
    discord_client_id: Option<String>,
    discord_bot_token: Option<String>,
    discord_bot_bridge_url: Option<String>,
    discord_sync_playback: Option<bool>,
    discord_rich_presence: Option<bool>,
}

#[tauri::command]
fn update_social_preferences(
    app: AppHandle,
    state: State<'_, SharedState>,
    patch: SocialPreferencesPatch,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        if let Some(h) = patch.instagram_handle {
            s.instagram_handle = h.trim().trim_start_matches('@').chars().take(32).collect();
        }
        if let Some(style) = patch.instagram_story_style {
            let st = style.trim().to_lowercase();
            if matches!(st.as_str(), "studio" | "minimal" | "lyrics") {
                s.instagram_story_style = st;
            }
        }
        if let Some(inc) = patch.instagram_include_lyric {
            s.instagram_include_lyric = inc;
        }
        if let Some(cid) = patch.discord_client_id {
            s.discord_client_id = cid.trim().chars().filter(|c| c.is_ascii_digit()).collect();
        }
        if let Some(tok) = patch.discord_bot_token {
            s.discord_bot_token = tok.trim().to_string();
        }
        if let Some(url) = patch.discord_bot_bridge_url {
            let trimmed = url.trim().to_string();
            if !trimmed.is_empty() && !api::is_safe_discord_bridge_url(&trimmed) {
                return Err(
                    "Bot bridge URL must use https:// (or http://127.0.0.1 / http://localhost)."
                        .to_string(),
                );
            }
            s.discord_bot_bridge_url = trimmed;
        }
        if let Some(sync) = patch.discord_sync_playback {
            s.discord_sync_playback = sync;
        }
        if let Some(rpc) = patch.discord_rich_presence {
            s.discord_rich_presence = rpc;
        }
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    Ok(())
}

#[tauri::command]
fn save_instagram_story_card(
    app: AppHandle,
    state: State<'_, SharedState>,
    filename: String,
    png_base64: String,
    open_instagram: Option<bool>,
) -> Result<String, String> {
    if png_base64.len() > 16 * 1024 * 1024 {
        return Err("Story image payload exceeded the 12 MB safety limit.".to_string());
    }
    let bytes = decode_base64_standard(&png_base64)?;
    if bytes.len() < 128 || !bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        return Err("Generated Story image was empty or not a valid PNG.".to_string());
    }
    let dir = FreqProfileStore::stories_dir_path()?;
    let safe_stem: String = filename
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .take(64)
        .collect();
    let final_name = if safe_stem.is_empty() {
        format!("freq-story-{}.png", now_unix_secs())
    } else if safe_stem.to_lowercase().ends_with(".png") {
        safe_stem
    } else {
        format!("{safe_stem}.png")
    };
    let path = dir.join(final_name);
    std::fs::write(&path, bytes).map_err(|e| format!("Could not save Instagram Story PNG: {e}"))?;

    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.instagram_shares_count = guard
            .store
            .social_state
            .instagram_shares_count
            .saturating_add(1);
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());

    if open_instagram.unwrap_or(false) {
        let _ = open_instagram_web();
    }
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
fn open_instagram_stories_folder() -> Result<(), String> {
    let dir = FreqProfileStore::stories_dir_path()?;
    open_folder_in_file_manager(&dir)
}

#[tauri::command]
fn start_instagram_signin(
    app: AppHandle,
    state: State<'_, SharedState>,
    app_id: Option<String>,
    app_secret: Option<String>,
) -> Result<(), String> {
    let resolved_id = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(id) = app_id {
            let clean: String = id.trim().chars().filter(|c| c.is_ascii_digit()).collect();
            if !clean.is_empty() {
                guard.store.social_state.instagram_app_id = clean;
                let _ = guard.store.save();
            }
        }
        guard.store.social_state.instagram_app_id.clone()
    };
    let secret = app_secret.unwrap_or_default().trim().to_string();
    if resolved_id.len() < 8 {
        return Err(
            "Enter a valid Instagram / Meta App ID from developers.facebook.com first.".to_string(),
        );
    }
    if secret.is_empty() {
        return Err(
            "Enter your Instagram App Secret (required by Meta's OAuth token endpoint) or use Instagram Profile linking."
                .to_string(),
        );
    }
    let shared = state.inner().clone();
    emit_toast(&app, "Opening Instagram authorization...".to_string(), false);
    thread::spawn(move || match run_instagram_oauth_flow(resolved_id, secret) {
        Ok(res) => {
            let handle_clean = res.username.trim().trim_start_matches('@').to_string();
            let disp_label = if !handle_clean.is_empty() {
                format!("@{handle_clean}")
            } else if !res.display_name.trim().is_empty() {
                res.display_name.clone()
            } else {
                "Instagram".to_string()
            };
            if let Ok(mut guard) = shared.lock() {
                let s = &mut guard.store.social_state;
                s.instagram_connected = true;
                s.instagram_connection_mode = "oauth".to_string();
                s.instagram_access_token = res.access_token;
                s.instagram_expires_at = now_unix_secs().saturating_add(res.expires_in);
                s.instagram_user_id = res.user_id;
                if !handle_clean.is_empty() {
                    s.instagram_handle = handle_clean;
                }
                s.instagram_display_name = res.display_name;
                s.instagram_avatar_url = res.avatar_url;
                let _ = guard.store.save();
            }
            emit_snapshot(&app, &shared);
            emit_toast(&app, format!("Connected Instagram as {disp_label}."), false);
        }
        Err(err) => {
            emit_toast(&app, err, true);
        }
    });
    Ok(())
}

#[tauri::command]
fn connect_instagram_profile(
    app: AppHandle,
    state: State<'_, SharedState>,
    handle: String,
    display_name: Option<String>,
) -> Result<(), String> {
    let clean_handle: String = handle
        .trim()
        .trim_start_matches('@')
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '.')
        .take(30)
        .collect();
    if clean_handle.is_empty() {
        return Err("Enter your Instagram @username to link your profile.".to_string());
    }
    let clean_name = display_name
        .unwrap_or_default()
        .trim()
        .chars()
        .take(48)
        .collect::<String>();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        s.instagram_connected = true;
        s.instagram_connection_mode = "profile".to_string();
        s.instagram_handle = clean_handle.clone();
        s.instagram_display_name = if clean_name.is_empty() {
            clean_handle.clone()
        } else {
            clean_name
        };
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, format!("Connected Instagram as @{clean_handle}."), false);
    Ok(())
}

#[tauri::command]
fn disconnect_instagram(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        s.instagram_connected = false;
        s.instagram_connection_mode.clear();
        s.instagram_access_token.clear();
        s.instagram_expires_at = 0;
        s.instagram_user_id.clear();
        s.instagram_display_name.clear();
        s.instagram_avatar_url.clear();
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, "Disconnected Instagram account.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn start_discord_signin(
    app: AppHandle,
    state: State<'_, SharedState>,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> Result<(), String> {
    let resolved_cid = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(cid) = client_id {
            let clean: String = cid.trim().chars().filter(|c| c.is_ascii_digit()).collect();
            if !clean.is_empty() {
                guard.store.social_state.discord_client_id = clean;
                let _ = guard.store.save();
            }
        }
        guard.store.social_state.discord_client_id.clone()
    };
    if resolved_cid.trim().is_empty() {
        return Err(
            "Enter your Discord Application Client ID from discord.com/developers/applications first."
                .to_string(),
        );
    }

    let secret = client_secret.unwrap_or_default();
    let shared = state.inner().clone();
    emit_toast(&app, "Opening Discord authorization in your browser...".to_string(), false);
    thread::spawn(move || match run_discord_oauth_pkce_flow(resolved_cid, secret) {
        Ok(res) => {
            let bot_token = shared
                .lock()
                .ok()
                .map(|g| g.store.social_state.discord_bot_token.clone())
                .unwrap_or_default();

            let mut guilds = res.guilds;
            if !bot_token.trim().is_empty() {
                for g in guilds.iter_mut().take(6) {
                    if let Ok(chans) = fetch_discord_guild_voice_channels(&bot_token, &g.id) {
                        if !chans.is_empty() {
                            g.bot_present = true;
                            g.voice_channels = chans;
                        }
                    }
                }
            }

            let first_gid = guilds.first().map(|g| g.id.clone()).unwrap_or_default();
            let username_disp = if !res.global_name.trim().is_empty() {
                res.global_name.clone()
            } else {
                res.username.clone()
            };

            if let Ok(mut guard) = shared.lock() {
                let s = &mut guard.store.social_state;
                s.discord_connected = true;
                s.discord_access_token = res.access_token;
                s.discord_refresh_token = res.refresh_token;
                s.discord_expires_at = now_unix_secs().saturating_add(res.expires_in);
                s.discord_user_id = res.user_id;
                s.discord_username = res.username;
                s.discord_global_name = res.global_name;
                s.discord_avatar_url = res.avatar_url;
                s.discord_guilds = guilds;
                if s.discord_active_guild_id.is_empty() {
                    s.discord_active_guild_id = first_gid;
                }
                let _ = guard.store.save();
            }
            emit_snapshot(&app, &shared);
            emit_toast(&app, format!("Connected Discord as {username_disp}."), false);
        }
        Err(err) => {
            emit_toast(&app, err, true);
        }
    });
    Ok(())
}

#[tauri::command]
fn disconnect_discord(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        s.discord_connected = false;
        s.discord_access_token.clear();
        s.discord_refresh_token.clear();
        s.discord_expires_at = 0;
        s.discord_user_id.clear();
        s.discord_username.clear();
        s.discord_global_name.clear();
        s.discord_avatar_url.clear();
        s.discord_guilds.clear();
        s.discord_active_guild_id.clear();
        s.discord_active_channel_id.clear();
        s.discord_active_channel_name.clear();
        s.discord_bot_in_voice = false;
        s.discord_bot_paused = false;
        s.discord_bot_queue.clear();
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(&app, "Disconnected Discord account.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn invite_discord_bot(
    state: State<'_, SharedState>,
    guild_id: Option<String>,
) -> Result<String, String> {
    let cid = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.discord_client_id.clone()
    };
    open_discord_bot_invite_url(&cid, guild_id.as_deref())
}

#[tauri::command]
fn refresh_discord_voice_channels(
    app: AppHandle,
    state: State<'_, SharedState>,
    guild_id: String,
) -> Result<(), String> {
    let gid = guild_id.trim().to_string();
    let bot_token = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.discord_active_guild_id = gid.clone();
        let _ = guard.store.save();
        guard.store.social_state.discord_bot_token.clone()
    };
    emit_snapshot(&app, state.inner());
    if bot_token.trim().is_empty() || gid.is_empty() {
        return Ok(());
    }
    let shared = state.inner().clone();
    thread::spawn(move || match fetch_discord_guild_voice_channels(&bot_token, &gid) {
        Ok(chans) => {
            if let Ok(mut guard) = shared.lock() {
                if let Some(g) = guard
                    .store
                    .social_state
                    .discord_guilds
                    .iter_mut()
                    .find(|x| x.id == gid)
                {
                    g.bot_present = true;
                    g.voice_channels = chans;
                }
                let _ = guard.store.save();
            }
            emit_snapshot(&app, &shared);
        }
        Err(err) => {
            emit_toast(&app, format!("Could not load server voice channels: {err}"), true);
        }
    });
    Ok(())
}

#[tauri::command]
fn discord_bot_summon(
    app: AppHandle,
    state: State<'_, SharedState>,
    guild_id: String,
    channel_id: String,
    channel_name: String,
) -> Result<(), String> {
    let gid = guild_id.trim().to_string();
    let cid = channel_id.trim().to_string();
    let cname = channel_name.trim().to_string();
    if gid.is_empty() || cid.is_empty() {
        return Err("Choose a Discord server and voice channel first.".to_string());
    }
    let (bridge_url, bot_token) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        s.discord_active_guild_id = gid.clone();
        s.discord_active_channel_id = cid.clone();
        s.discord_active_channel_name = if cname.is_empty() {
            "Voice Channel".to_string()
        } else {
            cname.clone()
        };
        s.discord_bot_in_voice = true;
        s.discord_bot_paused = false;
        let out = (s.discord_bot_bridge_url.clone(), s.discord_bot_token.clone());
        let _ = guard.store.save();
        out
    };
    emit_snapshot(&app, state.inner());

    if !bridge_url.trim().is_empty() {
        let app_c = app.clone();
        let ch_label = cname.clone();
        thread::spawn(move || {
            let payload = serde_json::json!({
                "guild_id": gid,
                "channel_id": cid,
                "channel_name": ch_label,
            });
            match dispatch_discord_bot_bridge(&bridge_url, &bot_token, "/api/v1/voice/join", payload) {
                Ok(_) => emit_toast(&app_c, format!("FREQ Bot joined #{ch_label}."), false),
                Err(err) => emit_toast(&app_c, format!("Bot bridge warning: {err}"), true),
            }
        });
    } else {
        emit_toast(
            &app,
            format!("FREQ Bot session linked to #{cname}. Add a Bot Bridge URL or use /freq join in Discord for live voice audio."),
            false,
        );
    }
    Ok(())
}

#[tauri::command]
fn discord_bot_play_selection(
    app: AppHandle,
    state: State<'_, SharedState>,
    tracks: Vec<DiscordQueuedTrack>,
    label: String,
) -> Result<(), String> {
    if tracks.is_empty() {
        return Err("No playable tracks in that selection.".to_string());
    }
    let mut deduped: Vec<DiscordQueuedTrack> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for mut t in tracks.into_iter().take(40) {
        let sig = if !t.video_id.trim().is_empty() {
            t.video_id.trim().to_lowercase()
        } else {
            format!("{}::{}", t.title.trim().to_lowercase(), t.artist.trim().to_lowercase())
        };
        if !seen.insert(sig) {
            continue;
        }
        if t.url.trim().is_empty() && !t.video_id.trim().is_empty() {
            t.url = format!("https://music.youtube.com/watch?v={}", t.video_id.trim());
        }
        deduped.push(t);
    }

    let (bridge_url, bot_token, gid, cid, cname) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        s.discord_bot_queue = deduped.clone();
        s.discord_bot_paused = false;
        let out = (
            s.discord_bot_bridge_url.clone(),
            s.discord_bot_token.clone(),
            s.discord_active_guild_id.clone(),
            s.discord_active_channel_id.clone(),
            s.discord_active_channel_name.clone(),
        );
        let _ = guard.store.save();
        out
    };
    emit_snapshot(&app, state.inner());

    let count = deduped.len();
    if !bridge_url.trim().is_empty() && !gid.is_empty() && !cid.is_empty() {
        let app_c = app.clone();
        let lbl = label.clone();
        thread::spawn(move || {
            let payload = serde_json::json!({
                "guild_id": gid,
                "channel_id": cid,
                "label": lbl,
                "tracks": deduped,
            });
            match dispatch_discord_bot_bridge(&bridge_url, &bot_token, "/api/v1/voice/play", payload) {
                Ok(_) => emit_toast(
                    &app_c,
                    format!("Queued {count} track(s) from '{lbl}' on FREQ Bot in #{cname}."),
                    false,
                ),
                Err(err) => emit_toast(&app_c, format!("Bot bridge warning: {err}"), true),
            }
        });
    } else {
        emit_toast(
            &app,
            format!("Loaded {count} track(s) from '{label}' into FREQ Bot queue."),
            false,
        );
    }
    Ok(())
}

#[tauri::command]
fn discord_bot_control(
    app: AppHandle,
    state: State<'_, SharedState>,
    action: String,
) -> Result<(), String> {
    let act = action.trim().to_lowercase();
    let (bridge_url, bot_token, gid, cid) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        let s = &mut guard.store.social_state;
        match act.as_str() {
            "pause_resume" => {
                s.discord_bot_paused = !s.discord_bot_paused;
            }
            "skip" => {
                if !s.discord_bot_queue.is_empty() {
                    s.discord_bot_queue.remove(0);
                }
            }
            "clear" => {
                s.discord_bot_queue.clear();
            }
            "leave" => {
                s.discord_bot_in_voice = false;
                s.discord_bot_paused = false;
                s.discord_bot_queue.clear();
            }
            _ => return Err("Unknown Discord bot control action.".to_string()),
        }
        let out = (
            s.discord_bot_bridge_url.clone(),
            s.discord_bot_token.clone(),
            s.discord_active_guild_id.clone(),
            s.discord_active_channel_id.clone(),
        );
        let _ = guard.store.save();
        out
    };
    emit_snapshot(&app, state.inner());

    if !bridge_url.trim().is_empty() && !gid.is_empty() {
        let endpoint = if act == "leave" {
            "/api/v1/voice/leave"
        } else {
            "/api/v1/voice/control"
        };
        thread::spawn(move || {
            let _ = dispatch_discord_bot_bridge(
                &bridge_url,
                &bot_token,
                endpoint,
                serde_json::json!({
                    "guild_id": gid,
                    "channel_id": cid,
                    "action": act,
                }),
            );
        });
    }
    Ok(())
}

static LOCAL_DISCORD_BOT_CHILD: std::sync::OnceLock<Mutex<Option<std::process::Child>>> =
    std::sync::OnceLock::new();

fn local_discord_bot_slot() -> &'static Mutex<Option<std::process::Child>> {
    LOCAL_DISCORD_BOT_CHILD.get_or_init(|| Mutex::new(None))
}

fn is_local_discord_bot_port_open() -> bool {
    let addr = std::net::SocketAddr::from(([127, 0, 0, 1], 47291));
    std::net::TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

fn stop_local_discord_bot_child() {
    if let Ok(mut slot) = local_discord_bot_slot().lock() {
        if let Some(mut child) = slot.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

#[tauri::command]
fn ensure_local_discord_bot() -> Result<String, String> {
    if is_local_discord_bot_port_open() {
        return Ok("already_running".to_string());
    }

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use std::path::PathBuf;
        use std::process::{Command, Stdio};

        let mut slot = local_discord_bot_slot()
            .lock()
            .map_err(|e| e.to_string())?;

        if let Some(child) = slot.as_mut() {
            if let Ok(None) = child.try_wait() {
                return Ok("starting".to_string());
            }
            *slot = None;
        }

        let bot_dir = std::env::var("USERPROFILE")
            .map(|up| PathBuf::from(up).join("Desktop").join("FREQBot"))
            .map_err(|_| "Could not resolve %USERPROFILE% for local FREQBot folder.".to_string())?;

        let bot_script = bot_dir.join("bot.py");
        if !bot_script.is_file() {
            return Err(format!(
                "Local FREQ Bot script not found at {}.",
                bot_script.display()
            ));
        }

        let mut python_candidates: Vec<PathBuf> = Vec::new();
        if let Ok(la) = std::env::var("LOCALAPPDATA") {
            let py_base = PathBuf::from(la).join("Programs").join("Python");
            for ver in ["Python312", "Python313", "Python311", "Python310"] {
                python_candidates.push(py_base.join(ver).join("python.exe"));
            }
        }
        if let Ok(sys_root) = std::env::var("SystemRoot") {
            python_candidates.push(PathBuf::from(sys_root).join("py.exe"));
        }

        let python_exe = python_candidates
            .into_iter()
            .find(|p| p.is_file())
            .ok_or_else(|| {
                "Python 3 was not found in a standard install path (%LOCALAPPDATA%\\Programs\\Python\\Python312\\python.exe)."
                    .to_string()
            })?;

        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let child = Command::new(&python_exe)
            .arg(&bot_script)
            .current_dir(&bot_dir)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .map_err(|e| format!("Could not launch local FREQ Bot ({}): {e}", python_exe.display()))?;

        *slot = Some(child);
        Ok("spawned".to_string())
    }

    #[cfg(not(windows))]
    {
        Ok("external".to_string())
    }
}


static QUEUE_PREFETCH_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
static DISCO_PREFETCH_GEN: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn spawn_queue_video_prefetch(state: SharedState, center_idx: usize) {
    let my_gen = QUEUE_PREFETCH_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let jobs: Vec<(String, String, String, String, u32)> = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let mut candidates: Vec<(usize, String, String, String, String, u32)> = Vec::new();
        for (i, tr) in guard.tracks.iter_mut().enumerate() {
            if tr.video_id.trim().len() == 11 {
                continue;
            }
            if let Some((cv, ct)) = api::peek_cached_video_id(&tr.artist, &tr.title, &tr.album) {
                tr.video_id = cv;
                if tr.thumbnail_url.trim().is_empty() && !ct.is_empty() {
                    tr.thumbnail_url = ct;
                }
                continue;
            }
            if i == center_idx || tr.title.trim().is_empty() {
                continue;
            }
            candidates.push((
                i,
                tr.id.clone(),
                tr.artist.clone(),
                tr.title.clone(),
                tr.album.clone(),
                tr.duration_sec,
            ));
        }
        candidates.sort_by_key(|(i, _, _, _, _, _)| {
            if *i > center_idx {
                (*i - center_idx) * 2 - 1
            } else {
                (center_idx - *i) * 2
            }
        });
        // Gently pre-resolve only the 4 closest tracks (next 3 + prev 1) to avoid CPU/network storms
        candidates
            .into_iter()
            .take(4)
            .map(|(_, id, a, t, al, d)| (id, a, t, al, d))
            .collect()
    };

    if jobs.is_empty() {
        return;
    }

    thread::spawn(move || {
        // Give active track resolution & audio startup priority first
        thread::sleep(Duration::from_millis(650));
        for (track_id, artist, title, album, dur) in jobs {
            if QUEUE_PREFETCH_GEN.load(std::sync::atomic::Ordering::Relaxed) != my_gen {
                break;
            }
            if api::peek_cached_video_id(&artist, &title, &album).is_none() {
                let _ = api::resolve_video_id_prefetch(&artist, &title, &album, dur);
            }
            if let Some((vid, thumb)) = api::peek_cached_video_id(&artist, &title, &album) {
                if let Ok(mut guard) = state.lock() {
                    for item in guard.tracks.iter_mut() {
                        if item.id == track_id && item.video_id.trim().len() != 11 {
                            item.video_id = vid.clone();
                            if item.thumbnail_url.trim().is_empty() && !thumb.is_empty() {
                                item.thumbnail_url = thumb.clone();
                            }
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(250));
        }
    });
}

#[derive(Clone, serde::Deserialize)]
struct PrefetchTrackReq {
    #[serde(default)]
    artist: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    album: String,
    #[serde(default, alias = "durationSec")]
    duration_sec: u32,
}

#[tauri::command]
fn prefetch_album_tracks(state: State<'_, SharedState>, tracks: Vec<PrefetchTrackReq>) -> Result<(), String> {
    let my_gen = DISCO_PREFETCH_GEN.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
    let start_queue_gen = QUEUE_PREFETCH_GEN.load(std::sync::atomic::Ordering::Relaxed);
    let jobs: Vec<PrefetchTrackReq> = tracks
        .into_iter()
        .filter_map(|t| {
            let artist: String = t.artist.trim().chars().take(180).collect();
            let title: String = t.title.trim().chars().take(180).collect();
            let album: String = t.album.trim().chars().take(180).collect();
            if title.is_empty() || api::peek_cached_video_id(&artist, &title, &album).is_some() {
                return None;
            }
            Some(PrefetchTrackReq {
                artist,
                title,
                album,
                duration_sec: t.duration_sec,
            })
        })
        // Warm only the first 4 tracks gently with 1 worker so opening an album never lags the UI
        .take(4)
        .collect();

    if jobs.is_empty() {
        return Ok(());
    }

    let st = state.inner().clone();
    thread::spawn(move || {
        thread::sleep(Duration::from_millis(500));
        for job in jobs {
            if DISCO_PREFETCH_GEN.load(std::sync::atomic::Ordering::Relaxed) != my_gen
                || QUEUE_PREFETCH_GEN.load(std::sync::atomic::Ordering::Relaxed) != start_queue_gen
            {
                break;
            }
            if let Some((vid, thumb)) =
                api::resolve_video_id_prefetch(&job.artist, &job.title, &job.album, job.duration_sec)
            {
                if let Ok(mut guard) = st.lock() {
                    for item in guard.tracks.iter_mut() {
                        if item.video_id.trim().len() != 11
                            && item.title.eq_ignore_ascii_case(&job.title)
                            && (job.album.is_empty() || item.album.eq_ignore_ascii_case(&job.album))
                        {
                            item.video_id = vid.clone();
                            if item.thumbnail_url.trim().is_empty() && !thumb.is_empty() {
                                item.thumbnail_url = thumb.clone();
                            }
                        }
                    }
                }
            }
            thread::sleep(Duration::from_millis(250));
        }
    });
    Ok(())
}

#[tauri::command]
fn stop_local_discord_bot() -> Result<(), String> {
    stop_local_discord_bot_child();
    Ok(())
}

impl BackendState {
    /// Selects the next track index while preventing duplicate/repeat song playback unless
    /// `repeat_one` is active or the user is explicitly playing inside a saved playlist.
    fn pick_next_non_duplicate_idx(&self, is_auto_advance: bool) -> Option<usize> {
        let len = self.tracks.len();
        if len == 0 {
            return None;
        }
        let in_saved_playlist = self.selected_playlist_id.is_some();
        let step = if self.shuffle && len > 2 { 2 } else { 1 };

        if in_saved_playlist {
            if len == 1 && is_auto_advance && !self.repeat_one {
                return None;
            }
            return Some((self.current_idx + step) % len);
        }

        let cur = self.current_track();
        let cur_vid = cur.video_id.trim();
        let cur_art = clean_artist_name(&cur.artist).to_lowercase();
        let cur_base = canonical_base_song_title(&cur.title);

        for attempt in 1..len {
            let cand_idx = if is_auto_advance && !self.shuffle {
                let linear = self.current_idx + attempt;
                if linear >= len {
                    break;
                }
                linear
            } else {
                (self.current_idx + attempt * step) % len
            };
            if cand_idx == self.current_idx {
                continue;
            }
            let cand = &self.tracks[cand_idx];
            let cvid = cand.video_id.trim();
            if !cur_vid.is_empty() && cvid == cur_vid {
                continue;
            }
            let cart = clean_artist_name(&cand.artist).to_lowercase();
            let cbase = canonical_base_song_title(&cand.title);
            if !cur_base.is_empty() && cart == cur_art && cbase == cur_base {
                continue;
            }
            if is_auto_advance {
                if !cvid.is_empty() && self.played_session_track_sigs.contains(&format!("vid::{cvid}")) {
                    continue;
                }
                if !cbase.is_empty()
                    && self
                        .played_session_track_sigs
                        .contains(&format!("sig::{cart}::{cbase}"))
                {
                    continue;
                }
            }
            return Some(cand_idx);
        }
        None
    }
}

fn spawn_lastfm_now_playing(state: SharedState) {
    let payload = {
        let guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let s = &guard.store.social_state;
        if !s.lastfm_connected
            || !s.lastfm_scrobbling_enabled
            || s.lastfm_session_key.trim().is_empty()
            || guard.tracks.is_empty()
        {
            return;
        }
        let Some((api_key, api_secret)) =
            lastfm::resolve_credentials(&s.lastfm_api_key, &s.lastfm_api_secret)
        else {
            return;
        };
        let sk = s.lastfm_session_key.clone();
        let t = guard.current_track();
        let (clean_a, clean_t) = lyrics::clean_youtube_metadata(&t.artist, &t.title);
        let eff_artist = if clean_a.is_empty() {
            clean_artist_name(&t.artist)
        } else {
            clean_a
        };
        let eff_title = if clean_t.is_empty() { t.title } else { clean_t };
        (api_key, api_secret, sk, eff_artist, eff_title, t.album, t.duration_sec)
    };

    thread::spawn(move || {
        let (api_key, api_secret, sk, artist, title, album, dur) = payload;
        if let Err(e) = lastfm::update_now_playing(&api_key, &api_secret, &sk, &artist, &title, &album, dur) {
            logger::log_event("LASTFM", &format!("Now Playing update skipped/failed: {e}"));
        }
    });
}

fn spawn_lastfm_scrobble(
    app: AppHandle,
    state: SharedState,
    entry: lastfm::PendingLastfmScrobble,
) {
    let job = {
        let mut guard = match state.lock() {
            Ok(g) => g,
            Err(_) => return,
        };
        let (connected, enabled, sk, creds) = {
            let s = &guard.store.social_state;
            (
                s.lastfm_connected,
                s.lastfm_scrobbling_enabled,
                s.lastfm_session_key.clone(),
                lastfm::resolve_credentials(&s.lastfm_api_key, &s.lastfm_api_secret),
            )
        };
        if !connected || !enabled || sk.trim().is_empty() {
            return;
        }
        let Some((api_key, api_secret)) = creds else {
            return;
        };
        let (clean_a, clean_t) = lyrics::clean_youtube_metadata(&entry.artist, &entry.track);
        let normalized = lastfm::PendingLastfmScrobble {
            artist: if clean_a.is_empty() {
                clean_artist_name(&entry.artist)
            } else {
                clean_a
            },
            track: if clean_t.is_empty() {
                entry.track
            } else {
                clean_t
            },
            album: entry.album,
            timestamp: entry.timestamp,
            duration_sec: entry.duration_sec,
        };
        if guard.store.social_state.lastfm_pending_scrobbles.len() >= 250 {
            guard.store.social_state.lastfm_pending_scrobbles.remove(0);
        }
        guard
            .store
            .social_state
            .lastfm_pending_scrobbles
            .push(normalized);
        let batch = guard.store.social_state.lastfm_pending_scrobbles.clone();
        let _ = guard.store.save();
        (api_key, api_secret, sk, batch)
    };

    thread::spawn(move || {
        let (api_key, api_secret, sk, batch) = job;
        let mut succeeded_timestamps: HashSet<u64> = HashSet::new();
        for item in batch.iter().take(25) {
            match lastfm::scrobble_single(&api_key, &api_secret, &sk, item) {
                Ok(()) => {
                    succeeded_timestamps.insert(item.timestamp);
                }
                Err(e) => {
                    logger::log_event("LASTFM", &format!("Scrobble queued for retry ({e})"));
                    break;
                }
            }
        }
        if !succeeded_timestamps.is_empty() {
            if let Ok(mut guard) = state.lock() {
                guard
                    .store
                    .social_state
                    .lastfm_pending_scrobbles
                    .retain(|x| !succeeded_timestamps.contains(&x.timestamp));
                let _ = guard.store.save();
            }
            emit_snapshot(&app, &state);
        }
    });
}

#[tauri::command]
async fn start_lastfm_auth(
    app: AppHandle,
    state: State<'_, SharedState>,
    api_key: Option<String>,
    api_secret: Option<String>,
) -> Result<String, String> {
    let creds = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(k) = api_key {
            let kt = k.trim();
            if !kt.is_empty() {
                guard.store.social_state.lastfm_api_key = kt.to_string();
            }
        }
        if let Some(sec) = api_secret {
            let st = sec.trim();
            if !st.is_empty() {
                guard.store.social_state.lastfm_api_secret = st.to_string();
            }
        }
        let resolved = lastfm::resolve_credentials(
            &guard.store.social_state.lastfm_api_key,
            &guard.store.social_state.lastfm_api_secret,
        );
        let _ = guard.store.save();
        resolved
    };

    let (key, secret) = creds.ok_or_else(|| {
        "Last.fm API credentials are not configured yet. Enter your Last.fm API Key & Shared Secret (or build via GitHub Actions with FREQ_LASTFM_API_KEY).".to_string()
    })?;

    let (token, auth_url) = tauri::async_runtime::spawn_blocking(move || {
        lastfm::request_auth_token(&key, &secret)
    })
    .await
    .map_err(|e| format!("Last.fm token task failed: {e}"))??;

    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.lastfm_pending_token = token;
        let _ = guard.store.save();
    }
    let _ = api::open_external_url(&auth_url);
    emit_snapshot(&app, state.inner());
    emit_toast(
        &app,
        "Approve FREQ on Last.fm in your browser, then click 'Complete Connection'.".to_string(),
        false,
    );
    Ok(auth_url)
}

#[tauri::command]
async fn complete_lastfm_auth(
    app: AppHandle,
    state: State<'_, SharedState>,
) -> Result<String, String> {
    let (key, secret, pending_tok) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        let s = &guard.store.social_state;
        let (k, sec) = lastfm::resolve_credentials(&s.lastfm_api_key, &s.lastfm_api_secret)
            .ok_or_else(|| "Missing Last.fm API credentials.".to_string())?;
        (k, sec, s.lastfm_pending_token.clone())
    };

    let sess = tauri::async_runtime::spawn_blocking(move || {
        lastfm::exchange_token_for_session(&key, &secret, &pending_tok)
    })
    .await
    .map_err(|e| format!("Last.fm session task failed: {e}"))??;

    let uname = sess.username.clone();
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.lastfm_connected = true;
        guard.store.social_state.lastfm_username = sess.username;
        guard.store.social_state.lastfm_session_key = sess.session_key;
        guard.store.social_state.lastfm_pending_token.clear();
        guard.store.social_state.lastfm_scrobbling_enabled = true;
        let _ = guard.store.save();
    }
    emit_snapshot(&app, state.inner());
    emit_toast(
        &app,
        format!("Connected to Last.fm as @{uname} — live scrobbling enabled!"),
        false,
    );
    Ok(uname)
}

#[tauri::command]
fn disconnect_lastfm(app: AppHandle, state: State<'_, SharedState>) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        guard.store.social_state.lastfm_connected = false;
        guard.store.social_state.lastfm_username.clear();
        guard.store.social_state.lastfm_session_key.clear();
        guard.store.social_state.lastfm_pending_token.clear();
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    emit_toast(&app, "Disconnected Last.fm account.".to_string(), false);
    Ok(())
}

#[tauri::command]
fn update_lastfm_settings(
    app: AppHandle,
    state: State<'_, SharedState>,
    scrobbling_enabled: Option<bool>,
    api_key: Option<String>,
    api_secret: Option<String>,
) -> Result<(), String> {
    {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if let Some(en) = scrobbling_enabled {
            guard.store.social_state.lastfm_scrobbling_enabled = en;
        }
        if let Some(k) = api_key {
            guard.store.social_state.lastfm_api_key = k.trim().to_string();
        }
        if let Some(sec) = api_secret {
            guard.store.social_state.lastfm_api_secret = sec.trim().to_string();
        }
        let _ = guard.store.save();
    }
    emit_snapshot(&app, &state);
    Ok(())
}

#[tauri::command]
async fn swap_with_official_audio(
    app: AppHandle,
    state: State<'_, SharedState>,
    track_idx: Option<usize>,
    override_artist: Option<String>,
    override_title: Option<String>,
) -> Result<TrackItem, String> {
    let (idx, old_track, selected_pl, mut auth, signed_in) = {
        let guard = state.lock().map_err(|e| e.to_string())?;
        if guard.tracks.is_empty() {
            return Err("No active track to swap.".to_string());
        }
        let target_idx = track_idx.unwrap_or(guard.current_idx);
        if target_idx >= guard.tracks.len() {
            return Err("Track index out of range.".to_string());
        }
        (
            target_idx,
            guard.tracks[target_idx].clone(),
            guard.selected_playlist_id.clone(),
            guard.store.yt_auth.clone(),
            guard.is_signed_in(),
        )
    };

    let mut search_title = override_title
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| old_track.title.clone());
    let mut search_artist = override_artist
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| clean_artist_name(&old_track.artist));

    let low_t = search_title.to_lowercase();
    for marker in ["originally performed by ", "made famous by ", "in the style of "] {
        if let Some(pos) = low_t.find(marker) {
            let after = &search_title[pos + marker.len()..];
            let end = after.find([')', ']', '.']).unwrap_or(after.len());
            let rescued_raw = after[..end].trim();
            let first_credited = rescued_raw
                .split([',', '&'])
                .next()
                .unwrap_or(rescued_raw)
                .split(" and ")
                .next()
                .unwrap_or(rescued_raw)
                .trim();
            if !first_credited.is_empty() {
                search_artist = first_credited.to_string();
            }
            if let Some(open_p) = search_title[..pos].rfind(['(', '[']) {
                search_title = search_title[..open_p].trim().to_string();
            }
            break;
        }
    }
    let (_, cleaned_t) = lyrics::clean_youtube_metadata(&search_artist, &search_title);
    if !cleaned_t.is_empty() {
        search_title = cleaned_t;
    }

    let old_vid = old_track.video_id.trim().to_string();
    let old_item_id = old_track.id.trim().to_string();
    let album_hint = old_track.album.clone();
    let art_for_task = search_artist.clone();
    let tit_for_task = search_title.clone();
    let pl_for_task = selected_pl.clone();

    let ((new_vid, new_thumb), updated_auth, swapped_in_yt_pl) =
        tauri::async_runtime::spawn_blocking(move || {
            let tok_opt = if signed_in {
                ensure_valid_access_token(&mut auth).ok()
            } else {
                None
            };
            let resolved = resolve_video_id_for_swap(
                tok_opt.as_deref(),
                &art_for_task,
                &tit_for_task,
                &album_hint,
                &old_vid,
            )?;
            let mut pl_updated = false;
            if let (Some(ref pid), Some(ref tok)) = (pl_for_task, tok_opt) {
                if !pid.starts_with("sp_") && pid != "LIKED" && !old_vid.is_empty() && resolved.0 != old_vid {
                    if add_video_to_youtube_playlist(tok, pid, &resolved.0).is_ok() {
                        let item_hint = if old_item_id != old_vid { &old_item_id } else { "" };
                        let _ = remove_youtube_playlist_item(tok, pid, item_hint, &old_vid);
                        pl_updated = true;
                    }
                }
            }
            Ok::<_, String>((resolved, auth, pl_updated))
        })
        .await
        .map_err(|e| format!("Swap task failed: {e}"))??;

    let (updated_track, should_reload_current) = {
        let mut guard = state.lock().map_err(|e| e.to_string())?;
        if signed_in {
            guard.store.yt_auth = updated_auth;
        }
        let is_cur = guard.current_idx == idx;
        if idx < guard.tracks.len() {
            guard.tracks[idx].video_id = new_vid.clone();
            guard.tracks[idx].artist = search_artist.clone();
            guard.tracks[idx].title = search_title.clone();
            if !new_thumb.is_empty() {
                guard.tracks[idx].thumbnail_url = new_thumb.clone();
            }
            guard.tracks[idx].lyrics.clear();
        }
        if let Some(ref pid) = selected_pl {
            for sp_pl in &mut guard.store.spotify_playlists {
                if &sp_pl.id == pid {
                    for sp_t in &mut sp_pl.tracks {
                        if sp_t.title.eq_ignore_ascii_case(&old_track.title) {
                            sp_t.artist = search_artist.clone();
                            sp_t.title = search_title.clone();
                        }
                    }
                }
            }
        }
        let _ = guard.store.save();
        let ret = if idx < guard.tracks.len() {
            guard.tracks[idx].clone()
        } else {
            old_track
        };
        (ret, is_cur)
    };

    if should_reload_current {
        select_track_internal(app.clone(), state.inner().clone(), idx);
    } else {
        emit_snapshot(&app, state.inner());
    }

    let suffix = if swapped_in_yt_pl {
        " (updated in YouTube playlist)"
    } else {
        ""
    };
    emit_toast(
        &app,
        format!("Swapped to official audio: {search_artist} — {search_title}{suffix}"),
        false,
    );
    Ok(updated_track)
}




