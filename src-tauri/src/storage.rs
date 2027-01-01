use crate::platform::Platform;
use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum ThemeMode {
    FreqStudio,
    WinterSnow,
    IslandLife,
    Oled,
    Light,
    Spotify,
    AppleMusic,
    Kazaa,
    LimeWire,
    Napster,
    Crimson,
    Forest,
    Nordic,
    Sakura,
    Sunset,
    Synthwave,
    #[serde(other)]
    #[default]
    Ambient,
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum StageEffect {
    #[default]
    Blur,
    Pulse,
    Minimal,
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum UiSkin {
    #[default]
    Glass,
    Minimal,
    HighContrast,
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum LyricFont {
    #[default]
    Sans,
    Mono,
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum FpsCap {
    Auto,
    Fps30,
    #[default]
    Fps60,
}


#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[derive(Default)]
pub enum ExperienceLevel {
    Beginner,
    #[default]
    Average,
    Power,
}


#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TrackItem {
    pub id: String,
    pub video_id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub genre: String,
    pub thumbnail_url: String,
    pub duration_sec: u32,
    pub lyrics: Vec<(f32, String)>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct YouTubeAuthState {
    pub client_id: String,
    pub client_secret: String,
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at_unix: u64,
    pub connected_account: String,
    #[serde(default)]
    pub account_handle: String,
    #[serde(default)]
    pub connected_email: String,
    #[serde(default)]
    pub email_scope_consented: bool,
    #[serde(default)]
    pub yt_session_connected: bool,
}

fn resolve_oauth_cred(runtime_key: &str, compile_time: Option<&'static str>) -> String {
    let clean = |raw: &str| -> String {
        raw.trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim()
            .to_string()
    };
    if let Ok(v) = std::env::var(runtime_key) {
        let trimmed = clean(&v);
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    compile_time
        .map(clean)
        .filter(|s| !s.is_empty())
        .unwrap_or_default()
}

pub fn default_yt_client_id() -> String {
    resolve_oauth_cred("FREQ_YT_CLIENT_ID", option_env!("FREQ_YT_CLIENT_ID"))
}

pub fn default_yt_client_secret() -> String {
    resolve_oauth_cred("FREQ_YT_CLIENT_SECRET", option_env!("FREQ_YT_CLIENT_SECRET"))
}

pub fn has_embedded_yt_oauth() -> bool {
    !default_yt_client_id().is_empty() && !default_yt_client_secret().is_empty()
}

impl Default for YouTubeAuthState {
    fn default() -> Self {
        Self {
            client_id: default_yt_client_id(),
            client_secret: default_yt_client_secret(),
            access_token: String::new(),
            refresh_token: String::new(),
            expires_at_unix: 0,
            connected_account: String::new(),
            account_handle: String::new(),
            connected_email: String::new(),
            email_scope_consented: false,
            yt_session_connected: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct SpotifyAuthState {
    #[serde(default)]
    pub client_id: String,
    #[serde(default)]
    pub access_token: String,
    #[serde(default)]
    pub refresh_token: String,
    #[serde(default)]
    pub expires_at_unix: u64,
    #[serde(default)]
    pub connected_account: String,
    #[serde(default)]
    pub spotify_user_id: String,
    #[serde(default)]
    pub connected_email: String,
    #[serde(default)]
    pub email_scope_consented: bool,
    #[serde(default)]
    pub product: String,
    #[serde(default)]
    pub playlists_count: usize,
    #[serde(default)]
    pub saved_tracks_count: usize,
    #[serde(default)]
    pub session_connected: bool,
    #[serde(default)]
    pub session_consent_accepted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpotifyTrackItem {
    pub id: String,
    #[serde(default)]
    pub spotify_uri: String,
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub genre: String,
    #[serde(default)]
    pub thumbnail_url: String,
    #[serde(default)]
    pub duration_sec: u32,
    #[serde(default)]
    pub preview_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SpotifyImportedPlaylist {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub source_url: String,
    #[serde(default)]
    pub cover_url: String,
    #[serde(default)]
    pub tracks: Vec<SpotifyTrackItem>,
    #[serde(default)]
    pub imported_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PlaylistFolder {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub playlist_ids: Vec<String>,
}

fn default_scrobble_platform() -> Platform {
    Platform::YouTubeMusic
}

fn default_scrobble_duration() -> u32 {
    210
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ScrobbleEntry {
    #[serde(default = "default_scrobble_platform")]
    pub platform: Platform,
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub timestamp: u64,
    #[serde(default)]
    pub video_id: String,
    #[serde(default)]
    pub thumbnail_url: String,
    #[serde(default = "default_scrobble_duration")]
    pub duration_sec: u32,
}

fn default_true() -> bool {
    true
}


#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchHistoryEntry {
    pub query: String,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedCommunityPlaylist {
    pub id: String,
    pub title: String,
    pub channel: String,
    pub thumbnail_url: String,
    pub seed_label: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CachedBuffet {
    #[serde(default)]
    pub updated_at: u64,
    #[serde(default)]
    pub community_playlists: Vec<CachedCommunityPlaylist>,
    #[serde(default)]
    pub discovered_tracks: Vec<TrackItem>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct CachedArtistGraph {
    #[serde(default)]
    pub artist: String,
    #[serde(default)]
    pub mbid: String,
    #[serde(default)]
    pub genres: Vec<String>,
    #[serde(default)]
    pub related_artists: Vec<String>,
    #[serde(default)]
    pub affiliated_artists: Vec<String>,
    #[serde(default)]
    pub youtube_verified_tracks: Vec<TrackItem>,
    #[serde(default)]
    pub community_playlists: Vec<CachedCommunityPlaylist>,
    #[serde(default)]
    pub updated_at: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingPlaylistTrack {
    pub artist: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PendingPlaylistBatch {
    pub playlist_id: String,
    pub playlist_title: String,
    #[serde(default)]
    pub priority_focus: String,
    #[serde(default)]
    pub remaining_tracks: Vec<PendingPlaylistTrack>,
    #[serde(default)]
    pub total_tracks: usize,
    #[serde(default)]
    pub completed_tracks: usize,
    #[serde(default)]
    pub next_run_after_unix: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DiscordVoiceChannel {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub kind: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DiscordGuildSummary {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub icon_url: String,
    #[serde(default)]
    pub owner: bool,
    #[serde(default)]
    pub bot_present: bool,
    #[serde(default)]
    pub voice_channels: Vec<DiscordVoiceChannel>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct DiscordQueuedTrack {
    pub title: String,
    pub artist: String,
    #[serde(default)]
    pub video_id: String,
    #[serde(default)]
    pub url: String,
    #[serde(default)]
    pub thumbnail_url: String,
    #[serde(default)]
    pub source_label: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SocialConnectionsState {
    #[serde(default)]
    pub instagram_connected: bool,
    #[serde(default)]
    pub instagram_app_id: String,
    #[serde(default)]
    pub instagram_user_id: String,
    #[serde(default)]
    pub instagram_handle: String,
    #[serde(default)]
    pub instagram_display_name: String,
    #[serde(default)]
    pub instagram_avatar_url: String,
    #[serde(default)]
    pub instagram_access_token: String,
    #[serde(default)]
    pub instagram_expires_at: u64,
    #[serde(default)]
    pub instagram_connection_mode: String,
    #[serde(default = "default_ig_style")]
    pub instagram_story_style: String,
    #[serde(default = "default_true")]
    pub instagram_include_lyric: bool,
    #[serde(default)]
    pub instagram_shares_count: u32,
    #[serde(default)]
    pub discord_connected: bool,
    #[serde(default)]
    pub discord_client_id: String,
    #[serde(default)]
    pub discord_user_id: String,
    #[serde(default)]
    pub discord_username: String,
    #[serde(default)]
    pub discord_global_name: String,
    #[serde(default)]
    pub discord_avatar_url: String,
    #[serde(default)]
    pub discord_access_token: String,
    #[serde(default)]
    pub discord_refresh_token: String,
    #[serde(default)]
    pub discord_expires_at: u64,
    #[serde(default)]
    pub discord_bot_token: String,
    #[serde(default)]
    pub discord_bot_bridge_url: String,
    #[serde(default)]
    pub discord_guilds: Vec<DiscordGuildSummary>,
    #[serde(default)]
    pub discord_active_guild_id: String,
    #[serde(default)]
    pub discord_active_channel_id: String,
    #[serde(default)]
    pub discord_active_channel_name: String,
    #[serde(default)]
    pub discord_bot_in_voice: bool,
    #[serde(default)]
    pub discord_bot_paused: bool,
    #[serde(default = "default_true")]
    pub discord_sync_playback: bool,
    #[serde(default = "default_true")]
    pub discord_rich_presence: bool,
    #[serde(default)]
    pub discord_bot_queue: Vec<DiscordQueuedTrack>,
    #[serde(default)]
    pub lastfm_connected: bool,
    #[serde(default)]
    pub lastfm_username: String,
    #[serde(default)]
    pub lastfm_session_key: String,
    #[serde(default)]
    pub lastfm_pending_token: String,
    #[serde(default = "default_true")]
    pub lastfm_scrobbling_enabled: bool,
    #[serde(default)]
    pub lastfm_api_key: String,
    #[serde(default)]
    pub lastfm_api_secret: String,
    #[serde(default)]
    pub lastfm_pending_scrobbles: Vec<crate::lastfm::PendingLastfmScrobble>,
}

fn default_ig_style() -> String {
    "studio".to_string()
}

impl Default for SocialConnectionsState {
    fn default() -> Self {
        Self {
            instagram_connected: false,
            instagram_app_id: String::new(),
            instagram_user_id: String::new(),
            instagram_handle: String::new(),
            instagram_display_name: String::new(),
            instagram_avatar_url: String::new(),
            instagram_access_token: String::new(),
            instagram_expires_at: 0,
            instagram_connection_mode: String::new(),
            instagram_story_style: default_ig_style(),
            instagram_include_lyric: true,
            instagram_shares_count: 0,
            discord_connected: false,
            discord_client_id: String::new(),
            discord_user_id: String::new(),
            discord_username: String::new(),
            discord_global_name: String::new(),
            discord_avatar_url: String::new(),
            discord_access_token: String::new(),
            discord_refresh_token: String::new(),
            discord_expires_at: 0,
            discord_bot_token: String::new(),
            discord_bot_bridge_url: String::new(),
            discord_guilds: Vec::new(),
            discord_active_guild_id: String::new(),
            discord_active_channel_id: String::new(),
            discord_active_channel_name: String::new(),
            discord_bot_in_voice: false,
            discord_bot_paused: false,
            discord_sync_playback: true,
            discord_rich_presence: true,
            discord_bot_queue: Vec::new(),
            lastfm_connected: false,
            lastfm_username: String::new(),
            lastfm_session_key: String::new(),
            lastfm_pending_token: String::new(),
            lastfm_scrobbling_enabled: true,
            lastfm_api_key: String::new(),
            lastfm_api_secret: String::new(),
            lastfm_pending_scrobbles: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FreqProfileStore {
    pub default_platform: Option<Platform>,
    pub theme_mode: ThemeMode,
    pub stage_effect: StageEffect,
    pub lyric_glow: bool,
    pub lyric_font_size: f32,
    pub volume: f32,
    #[serde(default)]
    pub debug_logging: bool,
    #[serde(default)]
    pub onboarding_dismissed: bool,
    #[serde(default)]
    pub show_stage_player: bool,
    #[serde(default)]
    pub ui_skin: UiSkin,
    #[serde(default)]
    pub lyric_font: LyricFont,
    #[serde(default)]
    pub ui_font: String,
    #[serde(default)]
    pub weather_region: String,
    #[serde(default)]
    pub display_name: String,
    #[serde(default)]
    pub fps_cap: FpsCap,
    #[serde(default = "default_true")]
    pub word_highlight: bool,
    #[serde(default = "default_true")]
    pub show_stage_playback_bar: bool,
    #[serde(default = "default_true")]
    pub show_stage_queue_history: bool,
    #[serde(default)]
    pub remember_platform: bool,
    #[serde(default = "default_true")]
    pub apply_theme_to_launcher: bool,
    #[serde(default)]
    pub fullscreen_mode: bool,
    #[serde(default)]
    pub github_token: String,
    pub yt_auth: YouTubeAuthState,
    #[serde(default)]
    pub spotify_auth: SpotifyAuthState,
    #[serde(default)]
    pub spotify_playlists: Vec<SpotifyImportedPlaylist>,
    #[serde(default)]
    pub spotify_liked_tracks: Vec<SpotifyTrackItem>,
    #[serde(default)]
    pub last_youtube_theme: Option<ThemeMode>,
    pub scrobbles: Vec<ScrobbleEntry>,
    pub artist_counts: HashMap<String, u64>,
    pub genre_counts: HashMap<String, u64>,
    #[serde(default)]
    pub search_history: Vec<SearchHistoryEntry>,
    #[serde(default)]
    pub taste_seeds: Vec<String>,
    #[serde(default)]
    pub disliked_video_ids: Vec<String>,
    #[serde(default)]
    pub suppressed_artists: Vec<String>,
    #[serde(default)]
    pub cached_buffet: CachedBuffet,
    #[serde(default)]
    pub taste_onboarding_done: bool,
    #[serde(default)]
    pub last_seen_version: String,
    #[serde(default)]
    pub playlist_import_onboarding_done: bool,
    #[serde(default)]
    pub pending_import_batches: Vec<PendingPlaylistBatch>,
    #[serde(default)]
    pub artist_graphs: HashMap<String, CachedArtistGraph>,
    #[serde(default)]
    pub unlocked_achievements: HashMap<String, u64>,
    #[serde(default)]
    pub playlists_created_count: u32,
    #[serde(default)]
    pub lyrics_stage_opens: u32,
    #[serde(default)]
    pub cabin_visits_triggered: u32,
    #[serde(default)]
    pub abyssal_treasures_found: u32,
    #[serde(default)]
    pub playlist_folders: Vec<PlaylistFolder>,
    #[serde(default)]
    pub library_artists: Vec<String>,
    #[serde(default)]
    pub artist_collaborations: HashMap<String, HashMap<String, u32>>,
    #[serde(default)]
    pub artist_reference_last_synced: u64,
    #[serde(default)]
    pub social_state: SocialConnectionsState,
    #[serde(default)]
    pub experience_level: ExperienceLevel,
    #[serde(default)]
    pub experience_onboarding_done: bool,
    #[serde(default)]
    pub learned_guide_terms: Vec<String>,
    #[serde(default)]
    pub custom_scrub_color: String,
}

impl Default for FreqProfileStore {
    fn default() -> Self {
        Self {
            default_platform: Some(Platform::YouTubeMusic),
            theme_mode: ThemeMode::Ambient,
            stage_effect: StageEffect::Blur,
            lyric_glow: true,
            lyric_font_size: 26.0,
            volume: 0.75,
            debug_logging: false,
            onboarding_dismissed: false,
            show_stage_player: false,
            ui_skin: UiSkin::Glass,
            lyric_font: LyricFont::Sans,
            ui_font: String::new(),
            weather_region: String::new(),
            display_name: String::new(),
            fps_cap: FpsCap::Fps60,
            word_highlight: true,
            show_stage_playback_bar: true,
            show_stage_queue_history: true,
            remember_platform: false,
            apply_theme_to_launcher: true,
            fullscreen_mode: false,
            github_token: String::new(),
            yt_auth: YouTubeAuthState::default(),
            spotify_auth: SpotifyAuthState::default(),
            spotify_playlists: Vec::new(),
            spotify_liked_tracks: Vec::new(),
            last_youtube_theme: None,
            scrobbles: Vec::new(),
            artist_counts: HashMap::new(),
            genre_counts: HashMap::new(),
            search_history: Vec::new(),
            taste_seeds: Vec::new(),
            disliked_video_ids: Vec::new(),
            suppressed_artists: Vec::new(),
            cached_buffet: CachedBuffet::default(),
            taste_onboarding_done: false,
            last_seen_version: String::new(),
            playlist_import_onboarding_done: false,
            pending_import_batches: Vec::new(),
            artist_graphs: HashMap::new(),
            unlocked_achievements: HashMap::new(),
            playlists_created_count: 0,
            lyrics_stage_opens: 0,
            cabin_visits_triggered: 0,
            abyssal_treasures_found: 0,
            playlist_folders: Vec::new(),
            library_artists: Vec::new(),
            artist_collaborations: HashMap::new(),
            artist_reference_last_synced: 0,
            social_state: SocialConnectionsState::default(),
            experience_level: ExperienceLevel::Average,
            experience_onboarding_done: false,
            learned_guide_terms: Vec::new(),
            custom_scrub_color: String::new(),
        }
    }
}

impl FreqProfileStore {
    pub fn store_path() -> Result<PathBuf, String> {
        let proj = ProjectDirs::from("io", "FREQ", "FREQ")
            .ok_or_else(|| "Unable to locate application data directory".to_string())?;
        let dir = proj.data_dir();
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        Ok(dir.join("freq-profile.json"))
    }

    pub fn artist_list_path() -> Result<PathBuf, String> {
        let proj = ProjectDirs::from("io", "FREQ", "FREQ")
            .ok_or_else(|| "Unable to locate application data directory".to_string())?;
        let dir = proj.data_dir();
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        Ok(dir.join("artists.txt"))
    }

    pub fn stories_dir_path() -> Result<PathBuf, String> {
        let proj = ProjectDirs::from("io", "FREQ", "FREQ")
            .ok_or_else(|| "Unable to locate application data directory".to_string())?;
        let dir = proj.data_dir().join("stories");
        fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        Ok(dir)
    }

    pub fn install_experience_seed_path() -> Result<PathBuf, String> {
        let proj = ProjectDirs::from("io", "FREQ", "FREQ")
            .ok_or_else(|| "Unable to locate application data directory".to_string())?;
        let dir = proj.data_dir();
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        Ok(dir.join("install-experience.txt"))
    }

    pub fn normalize_artist_ref_name(raw: &str) -> String {
        let mut s = raw
            .replace(['\u{2019}', '\u{2018}'], "'")
            .replace(['\u{2013}', '\u{2014}'], "-")
            .trim()
            .to_string();
        for suffix in [
            " - Topic",
            " – Topic",
            " - topic",
            " (Topic)",
            " Official",
            "VEVO",
        ] {
            if let Some(stripped) = s.strip_suffix(suffix) {
                s = stripped.trim().to_string();
            }
        }
        // Collapse repeated internal whitespace
        let collapsed: String = s.split_whitespace().collect::<Vec<_>>().join(" ");
        collapsed
            .trim_matches(|c: char| matches!(c, '-' | '–' | '—' | ',' | ';' | '|'))
            .trim()
            .to_string()
    }

    pub fn artist_canonical_key(raw: &str) -> String {
        let clean = Self::normalize_artist_ref_name(raw);
        let low = clean.to_lowercase();
        if low.len() < 2
            || matches!(
                low.as_str(),
                "youtube music"
                    | "youtube"
                    | "yt music"
                    | "spotify"
                    | "unknown"
                    | "unknown artist"
                    | "various"
                    | "various artists"
                    | "topic"
                    | "official"
                    | "music"
            )
        {
            return String::new();
        }
        low
    }

    pub fn merge_library_artists(&mut self, incoming: &[String]) -> bool {
        let mut by_key: HashMap<String, String> = HashMap::new();
        for existing in &self.library_artists {
            let clean = Self::normalize_artist_ref_name(existing);
            let key = Self::artist_canonical_key(&clean);
            if !key.is_empty() {
                by_key.entry(key).or_insert(clean);
            }
        }
        let prev_len = by_key.len();
        let mut changed = by_key.len() != self.library_artists.len();
        for raw in incoming {
            let clean = Self::normalize_artist_ref_name(raw);
            let key = Self::artist_canonical_key(&clean);
            if key.is_empty() {
                continue;
            }
            if let std::collections::hash_map::Entry::Vacant(e) = by_key.entry(key) {
                e.insert(clean);
                changed = true;
            }
        }
        if changed || by_key.len() != prev_len {
            let mut next: Vec<String> = by_key.into_values().collect();
            next.sort_by(|a, b| {
                let ak = a
                    .to_lowercase()
                    .strip_prefix("the ")
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| a.to_lowercase());
                let bk = b
                    .to_lowercase()
                    .strip_prefix("the ")
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| b.to_lowercase());
                ak.cmp(&bk).then_with(|| a.cmp(b))
            });
            self.library_artists = next;
            return true;
        }
        false
    }

    pub fn record_artist_collaboration(&mut self, artist_a: &str, artist_b: &str) -> bool {
        let ka = Self::artist_canonical_key(artist_a);
        let kb = Self::artist_canonical_key(artist_b);
        if ka.is_empty() || kb.is_empty() || ka == kb {
            return false;
        }
        let ca = self
            .artist_collaborations
            .entry(ka.clone())
            .or_default()
            .entry(kb.clone())
            .or_insert(0);
        *ca = ca.saturating_add(1);
        let cb = self
            .artist_collaborations
            .entry(kb)
            .or_default()
            .entry(ka)
            .or_insert(0);
        *cb = cb.saturating_add(1);
        true
    }

    pub fn collab_pair_count(&self) -> usize {
        let mut pairs: std::collections::HashSet<(String, String)> =
            std::collections::HashSet::new();
        for (a, mates) in &self.artist_collaborations {
            for b in mates.keys() {
                if a == b {
                    continue;
                }
                let pair = if a < b {
                    (a.clone(), b.clone())
                } else {
                    (b.clone(), a.clone())
                };
                pairs.insert(pair);
            }
        }
        pairs.len()
    }

    pub fn write_artist_reference_file(&self) -> Result<PathBuf, String> {
        let path = Self::artist_list_path()?;
        let mut lines: Vec<String> = Vec::with_capacity(self.library_artists.len() + 6);
        lines.push("# FREQ Local Artist Reference List".to_string());
        lines.push("# Auto-maintained and strictly deduplicated from your playlists and liked tracks.".to_string());
        lines.push("# Used to cross-reference Last.fm, ListenBrainz, Deezer, and MusicBrainz for Explore & Community Playlists.".to_string());
        lines.push("# You can resync from this file anytime in Settings -> Artist Reference & Discovery Sync.".to_string());
        lines.push(String::new());
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for name in &self.library_artists {
            let clean = Self::normalize_artist_ref_name(name);
            let key = Self::artist_canonical_key(&clean);
            if !key.is_empty() && seen.insert(key) {
                lines.push(clean);
            }
        }
        let body = format!("{}\n", lines.join("\n"));
        fs::write(&path, body).map_err(|e| format!("Failed writing artists.txt: {e}"))?;
        Ok(path)
    }

    pub fn read_artist_reference_file() -> Result<Vec<String>, String> {
        let path = Self::artist_list_path()?;
        if !path.exists() {
            return Ok(Vec::new());
        }
        let raw = fs::read_to_string(&path).map_err(|e| format!("Failed reading artists.txt: {e}"))?;
        let mut out: Vec<String> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for line in raw.lines() {
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let clean = Self::normalize_artist_ref_name(trimmed);
            let key = Self::artist_canonical_key(&clean);
            if !key.is_empty() && seen.insert(key) {
                out.push(clean);
            }
        }
        Ok(out)
    }

    pub fn is_garbage_genre(raw: &str) -> bool {
        let low = raw.trim().to_lowercase();
        if low.len() < 2 {
            return true;
        }
        matches!(
            low.as_str(),
            "youtube music"
                | "youtube"
                | "yt music"
                | "ytm"
                | "spotify"
                | "apple music"
                | "music"
                | "general"
                | "unknown"
                | "all"
                | "other"
                | "misc"
                | "liked music"
                | "queue"
                | "official audio"
                | "official video"
                | "audio"
                | "video"
                | "single"
                | "album"
                | "song"
                | "songs"
                | "track"
        )
    }

    pub fn sanitize_genres(genres: Vec<String>) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        let mut seen: std::collections::HashSet<String> = std::collections::HashSet::new();
        for g in genres {
            let trimmed = g.trim();
            if Self::is_garbage_genre(trimmed) {
                continue;
            }
            let key = trimmed.to_lowercase();
            if seen.insert(key) {
                out.push(trimmed.to_string());
            }
        }
        out
    }

    pub fn rebuild_genre_counts(&mut self) {
        self.genre_counts.clear();
        for sc in &self.scrobbles {
            for g in &sc.genres {
                let trimmed = g.trim();
                if !Self::is_garbage_genre(trimmed) {
                    *self.genre_counts.entry(trimmed.to_string()).or_insert(0) += 1;
                }
            }
        }
    }

    fn dpapi_encode_b64(bytes: &[u8]) -> String {
        const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
        let mut i = 0;
        while i < bytes.len() {
            let b0 = bytes[i];
            let b1 = if i + 1 < bytes.len() { bytes[i + 1] } else { 0 };
            let b2 = if i + 2 < bytes.len() { bytes[i + 2] } else { 0 };
            out.push(TABLE[(b0 >> 2) as usize] as char);
            out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
            if i + 1 < bytes.len() {
                out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
            } else {
                out.push('=');
            }
            if i + 2 < bytes.len() {
                out.push(TABLE[(b2 & 0x3f) as usize] as char);
            } else {
                out.push('=');
            }
            i += 3;
        }
        out
    }

    fn dpapi_decode_b64(input: &str) -> Option<Vec<u8>> {
        let mut out = Vec::with_capacity((input.len() * 3) / 4);
        let mut buf: u32 = 0;
        let mut bits: u8 = 0;
        for b in input.bytes() {
            let val = match b {
                b'A'..=b'Z' => b - b'A',
                b'a'..=b'z' => b - b'a' + 26,
                b'0'..=b'9' => b - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
                _ => return None,
            };
            buf = (buf << 6) | (val as u32);
            bits += 6;
            if bits >= 8 {
                bits -= 8;
                out.push(((buf >> bits) & 0xff) as u8);
            }
        }
        Some(out)
    }

    /// Encrypts a secret string bound to the current Windows user account using DPAPI
    /// (`CryptProtectData` with `CRYPTPROTECT_UI_FORBIDDEN`). Non-Windows platforms return the
    /// value unchanged and rely on 0o600 user-only file permissions.
    fn protect_secret_for_disk(raw: &str) -> String {
        if raw.is_empty() || raw.starts_with("dpapi:v1:") {
            return raw.to_string();
        }
        #[cfg(target_os = "windows")]
        {
            use std::ffi::c_void;
            const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x01;

            #[repr(C)]
            struct DataBlob {
                cb_data: u32,
                pb_data: *mut u8,
            }

            #[link(name = "crypt32")]
            extern "system" {
                fn CryptProtectData(
                    p_data_in: *const DataBlob,
                    sz_data_descr: *const u16,
                    p_optional_entropy: *const DataBlob,
                    pv_reserved: *mut c_void,
                    p_prompt_struct: *mut c_void,
                    dw_flags: u32,
                    p_data_out: *mut DataBlob,
                ) -> i32;
            }

            #[link(name = "kernel32")]
            extern "system" {
                fn LocalFree(hmem: *mut c_void) -> *mut c_void;
            }

            let bytes = raw.as_bytes();
            if bytes.len() <= 1_048_576 {
                let in_blob = DataBlob {
                    cb_data: bytes.len() as u32,
                    pb_data: bytes.as_ptr() as *mut u8,
                };
                let mut out_blob = DataBlob {
                    cb_data: 0,
                    pb_data: std::ptr::null_mut(),
                };
                let ok = unsafe {
                    CryptProtectData(
                        &in_blob,
                        std::ptr::null(),
                        std::ptr::null(),
                        std::ptr::null_mut(),
                        std::ptr::null_mut(),
                        CRYPTPROTECT_UI_FORBIDDEN,
                        &mut out_blob,
                    )
                };
                if ok != 0 && !out_blob.pb_data.is_null() && out_blob.cb_data > 0 {
                    let encrypted = unsafe {
                        std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize).to_vec()
                    };
                    unsafe {
                        LocalFree(out_blob.pb_data as *mut c_void);
                    }
                    return format!("dpapi:v1:{}", Self::dpapi_encode_b64(&encrypted));
                }
            }
        }
        raw.to_string()
    }

    /// Decrypts a `dpapi:v1:` secret on load. Returns `(plaintext, needs_migration)` where
    /// `needs_migration` is true if a non-empty secret was still stored in legacy plaintext on Windows.
    fn unprotect_secret_from_disk(stored: &str) -> (String, bool) {
        if stored.is_empty() {
            return (String::new(), false);
        }
        let Some(b64) = stored.strip_prefix("dpapi:v1:") else {
            #[cfg(target_os = "windows")]
            return (stored.to_string(), true);
            #[cfg(not(target_os = "windows"))]
            return (stored.to_string(), false);
        };
        #[cfg(target_os = "windows")]
        {
            use std::ffi::c_void;
            const CRYPTPROTECT_UI_FORBIDDEN: u32 = 0x01;

            #[repr(C)]
            struct DataBlob {
                cb_data: u32,
                pb_data: *mut u8,
            }

            #[link(name = "crypt32")]
            extern "system" {
                fn CryptUnprotectData(
                    p_data_in: *const DataBlob,
                    ppsz_data_descr: *mut *mut u16,
                    p_optional_entropy: *const DataBlob,
                    pv_reserved: *mut c_void,
                    p_prompt_struct: *mut c_void,
                    dw_flags: u32,
                    p_data_out: *mut DataBlob,
                ) -> i32;
            }

            #[link(name = "kernel32")]
            extern "system" {
                fn LocalFree(hmem: *mut c_void) -> *mut c_void;
            }

            let Some(mut cipher) = Self::dpapi_decode_b64(b64) else {
                return (String::new(), false);
            };
            if cipher.is_empty() || cipher.len() > 2_097_152 {
                return (String::new(), false);
            }
            let in_blob = DataBlob {
                cb_data: cipher.len() as u32,
                pb_data: cipher.as_mut_ptr(),
            };
            let mut out_blob = DataBlob {
                cb_data: 0,
                pb_data: std::ptr::null_mut(),
            };
            let ok = unsafe {
                CryptUnprotectData(
                    &in_blob,
                    std::ptr::null_mut(),
                    std::ptr::null(),
                    std::ptr::null_mut(),
                    std::ptr::null_mut(),
                    CRYPTPROTECT_UI_FORBIDDEN,
                    &mut out_blob,
                )
            };
            if ok != 0 && !out_blob.pb_data.is_null() {
                let plain = unsafe {
                    std::slice::from_raw_parts(out_blob.pb_data, out_blob.cb_data as usize).to_vec()
                };
                unsafe {
                    LocalFree(out_blob.pb_data as *mut c_void);
                }
                return (String::from_utf8(plain).unwrap_or_default(), false);
            }
            (String::new(), false)
        }
        #[cfg(not(target_os = "windows"))]
        {
            let _ = b64;
            (String::new(), false)
        }
    }

    fn decrypt_all_secrets(&mut self) -> bool {
        let mut migrated = false;
        let fields: [&mut String; 12] = [
            &mut self.yt_auth.access_token,
            &mut self.yt_auth.refresh_token,
            &mut self.yt_auth.client_secret,
            &mut self.spotify_auth.access_token,
            &mut self.spotify_auth.refresh_token,
            &mut self.github_token,
            &mut self.social_state.instagram_access_token,
            &mut self.social_state.discord_access_token,
            &mut self.social_state.discord_refresh_token,
            &mut self.social_state.discord_bot_token,
            &mut self.social_state.lastfm_session_key,
            &mut self.social_state.lastfm_api_secret,
        ];
        for f in fields {
            let (plain, needs_mig) = Self::unprotect_secret_from_disk(f);
            *f = plain;
            if needs_mig {
                migrated = true;
            }
        }
        migrated
    }

    fn clone_with_protected_secrets(&self) -> Self {
        let mut copy = self.clone();
        copy.yt_auth.access_token = Self::protect_secret_for_disk(&copy.yt_auth.access_token);
        copy.yt_auth.refresh_token = Self::protect_secret_for_disk(&copy.yt_auth.refresh_token);
        copy.yt_auth.client_secret = Self::protect_secret_for_disk(&copy.yt_auth.client_secret);
        copy.spotify_auth.access_token = Self::protect_secret_for_disk(&copy.spotify_auth.access_token);
        copy.spotify_auth.refresh_token = Self::protect_secret_for_disk(&copy.spotify_auth.refresh_token);
        copy.github_token = Self::protect_secret_for_disk(&copy.github_token);
        copy.social_state.instagram_access_token = Self::protect_secret_for_disk(&copy.social_state.instagram_access_token);
        copy.social_state.discord_access_token = Self::protect_secret_for_disk(&copy.social_state.discord_access_token);
        copy.social_state.discord_refresh_token = Self::protect_secret_for_disk(&copy.social_state.discord_refresh_token);
        copy.social_state.discord_bot_token = Self::protect_secret_for_disk(&copy.social_state.discord_bot_token);
        copy.social_state.lastfm_session_key = Self::protect_secret_for_disk(&copy.social_state.lastfm_session_key);
        copy.social_state.lastfm_api_secret = Self::protect_secret_for_disk(&copy.social_state.lastfm_api_secret);
        copy
    }

    pub fn load() -> Self {
        let mut store: Self = match Self::store_path() {
            Ok(path) => match fs::read_to_string(&path) {
                Ok(raw) => match serde_json::from_str::<Self>(&raw) {
                    Ok(parsed) => parsed,
                    Err(_) => {
                        let ts = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0);
                        let quarantine = path.with_file_name(format!("freq-profile.corrupt-{ts}.json"));
                        let _ = fs::copy(&path, &quarantine);
                        let bak = path.with_extension("json.bak");
                        fs::read_to_string(&bak)
                            .ok()
                            .and_then(|b| serde_json::from_str::<Self>(&b).ok())
                            .unwrap_or_default()
                    }
                },
                Err(_) => Self::default(),
            },
            Err(_) => Self::default(),
        };

        // Transparently decrypt Windows DPAPI-protected credentials and flag legacy plaintext profiles for upgrade.
        let secrets_migrated = store.decrypt_all_secrets();

        let resolved_cid = default_yt_client_id();
        let resolved_csec = default_yt_client_secret();
        let has_active_tokens = !store.yt_auth.refresh_token.trim().is_empty()
            || !store.yt_auth.access_token.trim().is_empty();
        let mut oauth_migrated = false;

        if !resolved_cid.is_empty() {
            let stored_cid = store.yt_auth.client_id.trim().to_string();
            let stored_csec = store.yt_auth.client_secret.trim().to_string();
            if stored_cid.is_empty() || !has_active_tokens {
                if stored_cid != resolved_cid || stored_csec != resolved_csec {
                    store.yt_auth.client_id = resolved_cid;
                    store.yt_auth.client_secret = resolved_csec;
                    oauth_migrated = true;
                }
            } else if stored_cid == resolved_cid {
                // Same OAuth Client ID with a rotated secret: adopt the fresh secret seamlessly.
                if !resolved_csec.is_empty() && stored_csec != resolved_csec {
                    store.yt_auth.client_secret = resolved_csec;
                    oauth_migrated = true;
                }
            } else {
                // Build switched to a new OAuth Client ID: old refresh_token is bound to the
                // retired client and would fail with 401 invalid_client. Migrate cleanly.
                store.yt_auth.client_id = resolved_cid;
                store.yt_auth.client_secret = resolved_csec;
                store.yt_auth.access_token.clear();
                store.yt_auth.refresh_token.clear();
                store.yt_auth.expires_at_unix = 0;
                oauth_migrated = true;
            }
        } else if !resolved_csec.is_empty() && store.yt_auth.client_secret.trim().is_empty() {
            store.yt_auth.client_secret = resolved_csec;
            oauth_migrated = true;
        }

        // Clean any legacy "YouTube Music" / placeholder genres from saved scrobbles & taste seeds
        let mut cleaned_any = false;
        for sc in &mut store.scrobbles {
            let cleaned = Self::sanitize_genres(sc.genres.clone());
            if cleaned != sc.genres {
                sc.genres = cleaned;
                cleaned_any = true;
            }
        }
        let cleaned_seeds = Self::sanitize_genres(store.taste_seeds.clone());
        if cleaned_seeds != store.taste_seeds {
            store.taste_seeds = cleaned_seeds;
            cleaned_any = true;
        }
        // Consume one-time experience preference seed written by the Windows Setup installer
        let mut experience_seeded = false;
        if let Ok(seed_path) = Self::install_experience_seed_path() {
            if let Ok(raw) = fs::read_to_string(&seed_path) {
                let parsed = match raw.trim().to_ascii_lowercase().as_str() {
                    "beginner" => Some(ExperienceLevel::Beginner),
                    "average" => Some(ExperienceLevel::Average),
                    "power" | "advanced" => Some(ExperienceLevel::Power),
                    _ => None,
                };
                if let Some(level) = parsed {
                    store.experience_level = level;
                    store.experience_onboarding_done = true;
                    experience_seeded = true;
                }
                let _ = fs::remove_file(&seed_path);
            }
        }

        store.rebuild_genre_counts();
        if cleaned_any || oauth_migrated || experience_seeded || secrets_migrated {
            let _ = store.save();
        }

        store
    }

    pub fn save(&self) -> Result<(), String> {
        let path = Self::store_path()?;
        if path.exists() {
            if let Ok(meta) = fs::metadata(&path) {
                if meta.len() > 2 {
                    let bak_path = path.with_extension("json.bak");
                    let _ = fs::copy(&path, &bak_path);
                }
            }
        }
        let protected = self.clone_with_protected_secrets();
        let data = serde_json::to_string(&protected).map_err(|e| e.to_string())?;
        let tmp_path = path.with_extension("json.tmp");
        if fs::write(&tmp_path, &data).is_ok() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                let _ = fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600));
            }
            if fs::rename(&tmp_path, &path).is_ok() {
                return Ok(());
            }
            let _ = fs::remove_file(&tmp_path);
        }
        fs::write(&path, data).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(&path, fs::Permissions::from_mode(0o600));
        }
        Ok(())
    }

    pub fn record_play(
        &mut self,
        platform: Platform,
        title: String,
        artist: String,
        album: String,
        genres: Vec<String>,
        video_id: String,
        thumbnail_url: String,
        duration_sec: u32,
    ) -> Result<(), String> {
        let timestamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);

        let clean_genres = Self::sanitize_genres(genres);
        let safe_duration = if (20..=7200).contains(&duration_sec) {
            duration_sec
        } else {
            default_scrobble_duration()
        };

        if !artist.trim().is_empty() {
            *self.artist_counts.entry(artist.trim().to_string()).or_insert(0) += 1;
        }
        for genre in &clean_genres {
            *self.genre_counts.entry(genre.clone()).or_insert(0) += 1;
        }

        self.scrobbles.push(ScrobbleEntry {
            platform,
            title,
            artist,
            album,
            genres: clean_genres,
            timestamp,
            video_id,
            thumbnail_url,
            duration_sec: safe_duration,
        });

        const MAX_STORED_SCROBBLES: usize = 2500;
        if self.scrobbles.len() > MAX_STORED_SCROBBLES {
            let excess = self.scrobbles.len() - MAX_STORED_SCROBBLES;
            self.scrobbles.drain(0..excess);
        }

        const MAX_ARTIST_GRAPHS: usize = 240;
        if self.artist_graphs.len() > MAX_ARTIST_GRAPHS {
            let mut by_age: Vec<(String, u64)> = self
                .artist_graphs
                .iter()
                .map(|(k, g)| (k.clone(), g.updated_at))
                .collect();
            by_age.sort_by_key(|(_, ts)| *ts);
            let remove_n = self.artist_graphs.len().saturating_sub(MAX_ARTIST_GRAPHS);
            for (old_key, _) in by_age.into_iter().take(remove_n) {
                self.artist_graphs.remove(&old_key);
            }
        }

        self.save()
    }

    pub fn record_search(&mut self, query: &str, now_unix: u64) {
        let q = query.trim();
        if q.len() < 2 {
            return;
        }
        self.search_history.retain(|e| !e.query.eq_ignore_ascii_case(q));
        self.search_history.push(SearchHistoryEntry {
            query: q.to_string(),
            timestamp: now_unix,
        });
        if self.search_history.len() > 60 {
            let drain_n = self.search_history.len() - 60;
            self.search_history.drain(0..drain_n);
        }
    }

    pub fn record_dislike(&mut self, video_id: &str, artist: &str) {
        let vid = video_id.trim();
        if !vid.is_empty() && !self.disliked_video_ids.iter().any(|x| x.eq_ignore_ascii_case(vid)) {
            self.disliked_video_ids.push(vid.to_string());
        }
        let a = artist.trim();
        if !a.is_empty() && !a.eq_ignore_ascii_case("YouTube Music") {
            let count = self.disliked_video_ids.len();
            if count > 200 {
                self.disliked_video_ids.drain(0..(count - 200));
            }
        }
    }
}
