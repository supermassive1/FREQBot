use crate::storage::{
    CachedArtistGraph, CachedCommunityPlaylist, DiscordGuildSummary, DiscordVoiceChannel,
    TrackItem, YouTubeAuthState,
};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::process::Command;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Debug, Clone, Serialize)]
pub struct YouTubePlaylistSummary {
    pub id: String,
    pub title: String,
    pub item_count: u32,
}

#[derive(Debug, Clone, Serialize)]
pub struct SubscribedArtist {
    pub name: String,
    pub channel_id: String,
    pub thumbnail_url: String,
    pub genre: String,
    pub context_note: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct FreshRelease {
    pub artist: String,
    pub release_name: String,
    pub release_date: String,
    pub release_type: String,
    pub thumbnail_url: String,
    pub matched_taste: bool,
    pub genre: String,
    pub context_note: String,
}

pub fn decode_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .trim()
        .to_string()
}

pub fn clean_artist_name(raw: &str) -> String {
    let decoded = decode_html_entities(raw);
    let cleaned = decoded
        .trim_end_matches(" - Topic")
        .trim_end_matches(" - topic")
        .trim();
    if cleaned.is_empty() {
        "YouTube Music".to_string()
    } else {
        cleaned.to_string()
    }
}

pub fn is_record_label_channel(raw: &str) -> bool {
    let low = clean_artist_name(raw).to_lowercase();
    if low.is_empty() || low == "youtube music" || low == "various artists" {
        return true;
    }
    let suffix_or_phrase_cues = [
        " records",
        " recordings",
        " record label",
        " music group",
        " entertainment",
        " worldwide",
        " distribution",
        " promotions",
        " music tv",
        " music channel",
        " official videos",
        " sessions",
        " archives",
        " records official",
        " music official",
        " label",
    ];
    if suffix_or_phrase_cues.iter().any(|cue| low.contains(cue)) {
        return true;
    }
    let known_labels = [
        "sumerian",
        "nuclear blast",
        "rise records",
        "fearless",
        "epitaph",
        "sharptone",
        "century media",
        "roadrunner",
        "metal blade",
        "napalm",
        "pure noise",
        "monstercat",
        "nocopyrightsounds",
        "trap nation",
        "proximity",
        "sub pop",
        "matador",
        "4ad",
        "warp records",
        "spinnin'",
        "spinnin",
        "armada music",
        "ultra music",
        "fueled by ramen",
        "spinefarm",
        "solid state",
        "prosthetic",
        "unique leader",
        "season of mist",
        "relapse",
        "willowtip",
        "unfd",
        "better noise",
        "equal vision",
        "victory records",
        "triple crown",
        "run for cover",
        "deathwish",
        "closed casket",
        "arising empire",
        "hopeless",
        "dreambound",
        "spaceuntravel",
        "kexp",
        "npr music",
        "audiotree",
        "colors",
        "triple j",
        "atlantic records",
        "interscope",
        "republic records",
        "def jam",
        "columbia records",
        "capitol records",
        "universal music",
        "sony music",
        "warner records",
        "warner music",
        "vevo",
    ];
    known_labels
        .iter()
        .any(|lbl| low == *lbl || low.starts_with(&format!("{lbl} ")) || low.ends_with(&format!(" {lbl}")))
}

fn normalize_extracted_artist_case(raw: &str) -> String {
    let trimmed = raw.trim();
    let alpha_chars: Vec<char> = trimmed.chars().filter(|c| c.is_alphabetic()).collect();
    let is_all_caps = alpha_chars.len() > 4 && alpha_chars.iter().all(|c| c.is_uppercase());
    if !is_all_caps {
        return trimmed.to_string();
    }
    let minor_words = ["of", "the", "and", "in", "on", "at", "for", "to", "by", "a", "an", "with"];
    trimmed
        .split_whitespace()
        .enumerate()
        .map(|(idx, word)| {
            let low = word.to_lowercase();
            if idx > 0 && minor_words.contains(&low.as_str()) {
                low
            } else {
                let mut chars = low.chars();
                match chars.next() {
                    Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
                    None => String::new(),
                }
            }
        })
        .collect::<Vec<String>>()
        .join(" ")
}

pub fn extract_artist_from_title(raw_title: &str) -> Option<String> {
    let decoded = decode_html_entities(raw_title);
    let trimmed = decoded.trim();
    if trimmed.is_empty() {
        return None;
    }
    let separators = [" - ", " – ", " — ", " | ", ": "];
    let mut left_part: Option<&str> = None;
    for sep in &separators {
        if let Some(pos) = trimmed.find(sep) {
            let candidate = trimmed[..pos].trim();
            let right = trimmed[pos + sep.len()..].trim();
            if !candidate.is_empty() && !right.is_empty() {
                left_part = Some(candidate);
                break;
            }
        }
    }
    let mut candidate = left_part?.trim().trim_matches('"').trim_matches('\'').trim();
    // Strip leading numeric track index like "01. " or "1) "
    if let Some(dot_pos) = candidate.find(". ") {
        if dot_pos <= 3 && candidate[..dot_pos].chars().all(|c| c.is_ascii_digit()) {
            candidate = candidate[dot_pos + 2..].trim();
        }
    }
    // Strip featuring credits from primary artist name
    let cand_low = candidate.to_lowercase();
    for feat in [" feat.", " ft.", " featuring ", " (feat.", " (ft."] {
        if let Some(p) = cand_low.find(feat) {
            candidate = candidate[..p].trim();
            break;
        }
    }
    let candidate = candidate.trim_matches(|c: char| c == '[' || c == ']' || c == '(' || c == ')' || c == ' ');
    let len = candidate.chars().count();
    if !(2..=58).contains(&len) {
        return None;
    }
    let check_low = candidate.to_lowercase();
    let invalid_lefts = [
        "official",
        "music video",
        "lyric video",
        "official audio",
        "full album",
        "live",
        "audio",
        "video",
        "hd",
        "4k",
        "premiere",
    ];
    if invalid_lefts.iter().any(|bad| check_low == *bad || check_low.starts_with(&format!("{bad} "))) {
        return None;
    }
    Some(normalize_extracted_artist_case(candidate))
}

pub fn resolve_track_artist(raw_channel: &str, raw_title: &str) -> (String, Option<String>) {
    let cleaned_ch = clean_artist_name(raw_channel);
    if is_record_label_channel(&cleaned_ch) {
        if let Some(extracted) = extract_artist_from_title(raw_title) {
            if !extracted.eq_ignore_ascii_case(&cleaned_ch) {
                return (extracted, Some(cleaned_ch));
            }
        }
    }
    (cleaned_ch, None)
}

pub fn upgrade_artwork_url(url: &str, video_id: &str) -> String {
    let trimmed = url.trim();
    if !trimmed.is_empty() {
        if trimmed.contains("ytimg.com/vi/")
            && (trimmed.ends_with("/default.jpg") || trimmed.ends_with("/mqdefault.jpg"))
        {
            if let Some(pos) = trimmed.rfind('/') {
                return format!("{}/hqdefault.jpg", &trimmed[..pos]);
            }
        }
        return trimmed.to_string();
    }
    let vid = video_id.trim();
    if !vid.is_empty() {
        return format!("https://i.ytimg.com/vi/{vid}/hqdefault.jpg");
    }
    String::new()
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    expires_in: Option<u64>,
    refresh_token: Option<String>,
}

#[derive(Deserialize)]
struct PlaylistListResponse {
    items: Option<Vec<PlaylistResource>>,
}

#[derive(Deserialize)]
struct PlaylistResource {
    id: String,
    snippet: PlaylistSnippet,
    #[serde(rename = "contentDetails")]
    content_details: Option<PlaylistContentDetails>,
}

#[derive(Deserialize)]
struct PlaylistSnippet {
    title: String,
    #[serde(rename = "channelTitle")]
    channel_title: Option<String>,
}

#[derive(Deserialize)]
struct PlaylistContentDetails {
    #[serde(rename = "itemCount")]
    item_count: Option<u32>,
}

#[derive(Deserialize)]
struct PlaylistItemsResponse {
    items: Option<Vec<PlaylistItemResource>>,
}

#[derive(Deserialize)]
struct PlaylistItemResource {
    id: String,
    snippet: PlaylistItemSnippet,
}

#[derive(Deserialize)]
struct ThumbnailEntry {
    url: String,
}

#[derive(Deserialize)]
struct ThumbnailsMap {
    high: Option<ThumbnailEntry>,
    medium: Option<ThumbnailEntry>,
    default: Option<ThumbnailEntry>,
}

impl ThumbnailsMap {
    fn best_url(&self) -> String {
        if let Some(t) = &self.high {
            if !t.url.trim().is_empty() {
                return t.url.clone();
            }
        }
        if let Some(t) = &self.medium {
            if !t.url.trim().is_empty() {
                return t.url.clone();
            }
        }
        if let Some(t) = &self.default {
            if !t.url.trim().is_empty() {
                return t.url.clone();
            }
        }
        String::new()
    }
}

#[derive(Deserialize)]
struct PlaylistItemSnippet {
    title: String,
    #[serde(rename = "videoOwnerChannelTitle")]
    video_owner_channel_title: Option<String>,
    #[serde(rename = "resourceId")]
    resource_id: Option<ResourceId>,
    thumbnails: Option<ThumbnailsMap>,
}

#[derive(Deserialize)]
struct ResourceId {
    #[serde(rename = "videoId")]
    video_id: Option<String>,
}

#[derive(Deserialize)]
struct SearchListResponse {
    items: Option<Vec<SearchResultItem>>,
}

#[derive(Deserialize)]
struct SearchResultItem {
    id: SearchResultId,
    snippet: SearchResultSnippet,
}

#[derive(Deserialize)]
struct SearchResultId {
    #[serde(rename = "videoId")]
    video_id: Option<String>,
}

#[derive(Deserialize)]
struct SearchResultSnippet {
    title: String,
    #[serde(rename = "channelTitle")]
    channel_title: Option<String>,
    thumbnails: Option<ThumbnailsMap>,
}

fn http_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_secs(12))
            .user_agent(&format!("FREQ/{} (Windows)", env!("CARGO_PKG_VERSION")))
            .build()
    })
}

fn browser_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_secs(12))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .build()
    })
}

fn metadata_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_secs(10))
            .user_agent(&format!(
                "FREQ-Desktop/{} (https://github.com/supermassive1/FREQ)",
                env!("CARGO_PKG_VERSION")
            ))
            .build()
    })
}

fn fast_resolver_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_millis(4200))
            .user_agent(&format!(
                "FREQ-Desktop/{} (https://github.com/supermassive1/FREQ)",
                env!("CARGO_PKG_VERSION")
            ))
            .build()
    })
}

fn fast_browser_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        ureq::AgentBuilder::new()
            .timeout(std::time::Duration::from_millis(5200))
            .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
            .build()
    })
}

fn norm_cache_token(s: &str) -> String {
    s.trim()
        .to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn resolved_video_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (String, String)>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (String, String)>>> =
        std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn resolved_video_miss_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, u64>> {
    static MISS: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, u64>>> =
        std::sync::OnceLock::new();
    MISS.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn inflight_video_resolves() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static INFLIGHT: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    INFLIGHT.get_or_init(|| std::sync::Mutex::new(std::collections::HashSet::new()))
}

pub fn peek_cached_video_id(artist: &str, title: &str, album: &str) -> Option<(String, String)> {
    let n_art = norm_cache_token(&clean_artist_name(artist));
    let n_tit = norm_cache_token(title);
    if n_art.is_empty() || n_tit.is_empty() {
        return None;
    }
    let n_alb = norm_cache_token(album);
    let guard = resolved_video_cache().lock().ok()?;
    if !n_alb.is_empty() {
        if let Some(hit) = guard.get(&format!("{n_art}|{n_tit}|{n_alb}")) {
            return Some(hit.clone());
        }
    }
    guard.get(&format!("{n_art}|{n_tit}|")).cloned()
}

fn format_ureq_err(context: &str, err: ureq::Error) -> String {
    match err {
        ureq::Error::Status(403, _) => {
            "YouTube write permission required — open Connect Account and click 'Reconnect Google OAuth' once.".to_string()
        }
        ureq::Error::Status(429, _) => {
            "YouTube daily search quota reached — FREQ switched to local/zero-quota mode automatically.".to_string()
        }
        ureq::Error::Status(code, resp) => {
            let body = resp.into_string().unwrap_or_default();
            if body.contains("RATE_LIMIT_EXCEEDED") || body.contains("quotaExceeded") {
                "YouTube daily quota reached — FREQ is using cached/zero-quota mode until midnight PT.".to_string()
            } else {
                format!("{context} ({code}): {body}")
            }
        }
        ureq::Error::Transport(t) => format!("{context}: {t}"),
    }
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

#[cfg(target_os = "windows")]
fn windows_system_exe(rel_path: &str) -> std::path::PathBuf {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
    std::path::PathBuf::from(root).join(rel_path)
}

fn open_shell_uri(uri: &str) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    let res = Command::new(windows_system_exe(r"System32\rundll32.exe"))
        .args(["url.dll,FileProtocolHandler", uri])
        .spawn();

    #[cfg(target_os = "macos")]
    let res = Command::new("/usr/bin/open").arg(uri).spawn();

    #[cfg(target_os = "linux")]
    let res = Command::new("xdg-open").arg(uri).spawn();

    res.map(|_| ()).map_err(|e| e.to_string())
}

pub fn open_folder_in_file_manager(path: &std::path::Path) -> Result<(), String> {
    if !path.is_dir() {
        return Err("Target path is not an existing directory.".to_string());
    }
    #[cfg(target_os = "windows")]
    {
        Command::new(windows_system_exe("explorer.exe"))
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        Command::new("/usr/bin/open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open Finder: {e}"))?;
        return Ok(());
    }
    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(path)
            .spawn()
            .map_err(|e| format!("Failed to open file manager: {e}"))?;
        return Ok(());
    }
}

pub fn open_external_url(url: &str) -> Result<(), String> {
    let trimmed = url.trim();
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return Err("External URL is empty or exceeds maximum length.".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("Only http:// and https:// URLs may be opened externally.".to_string());
    }
    if trimmed
        .chars()
        .any(|c| c.is_control() || c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`'))
    {
        return Err("External URL contains invalid characters.".to_string());
    }
    open_shell_uri(trimmed)
}

fn oauth_html_response(body: &str) -> tiny_http::Response<std::io::Cursor<Vec<u8>>> {
    tiny_http::Response::from_string(body)
        .with_header(
            tiny_http::Header::from_bytes(&b"Content-Type"[..], &b"text/html; charset=utf-8"[..])
                .unwrap(),
        )
        .with_header(
            tiny_http::Header::from_bytes(&b"Referrer-Policy"[..], &b"no-referrer"[..]).unwrap(),
        )
        .with_header(
            tiny_http::Header::from_bytes(&b"Cache-Control"[..], &b"no-store, max-age=0"[..])
                .unwrap(),
        )
        .with_header(
            tiny_http::Header::from_bytes(&b"X-Content-Type-Options"[..], &b"nosniff"[..]).unwrap(),
        )
        .with_header(
            tiny_http::Header::from_bytes(&b"X-Frame-Options"[..], &b"DENY"[..]).unwrap(),
        )
}

pub fn revoke_google_token(token: &str) {
    let tok = token.trim();
    if tok.is_empty() {
        return;
    }
    let agent = http_agent();
    let _ = agent
        .post("https://oauth2.googleapis.com/revoke")
        .send_form(&[("token", tok)]);
}

pub fn is_safe_discord_bridge_url(raw: &str) -> bool {
    let base = raw.trim().trim_end_matches('/');
    if base.is_empty() || base.len() > 512 {
        return false;
    }
    if base.chars().any(|c| c.is_control() || c.is_whitespace() || c == '@') {
        return false;
    }
    let lower = base.to_ascii_lowercase();
    let (is_http, rest) = if let Some(r) = lower.strip_prefix("https://") {
        (false, r)
    } else if let Some(r) = lower.strip_prefix("http://") {
        (true, r)
    } else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() {
        return false;
    }
    let host = if authority.starts_with('[') {
        authority
            .split(']')
            .next()
            .map(|h| format!("{h}]"))
            .unwrap_or_default()
    } else {
        authority.split(':').next().unwrap_or("").to_string()
    };
    if host.is_empty() {
        return false;
    }
    if is_http {
        matches!(host.as_str(), "127.0.0.1" | "localhost" | "[::1]")
    } else {
        true
    }
}

fn extract_query_param(target: &str, key: &str) -> Option<String> {
    let query = target.split('?').nth(1)?;
    for pair in query.split('&') {
        let mut parts = pair.splitn(2, '=');
        let k = parts.next()?;
        let v = parts.next().unwrap_or("");
        if k == key {
            return Some(urlencoding::decode(v).ok()?.into_owned());
        }
    }
    None
}

pub fn open_mailto_url(mailto: &str) -> Result<(), String> {
    let trimmed = mailto.trim();
    if !trimmed.to_ascii_lowercase().starts_with("mailto:") {
        return Err("Only mailto: links are permitted for issue reports.".to_string());
    }
    if trimmed.len() > 4096 || trimmed.chars().any(|c| c.is_control()) {
        return Err("Invalid mailto: URI.".to_string());
    }
    open_shell_uri(trimmed)
}

#[derive(Deserialize)]
struct ChannelSnippetSelf {
    title: Option<String>,
    #[serde(rename = "customUrl")]
    custom_url: Option<String>,
}

#[derive(Deserialize)]
struct ChannelResourceSelf {
    snippet: ChannelSnippetSelf,
}

#[derive(Deserialize)]
struct ChannelListSelfResponse {
    items: Option<Vec<ChannelResourceSelf>>,
}

#[derive(Deserialize)]
struct GoogleUserInfoResponse {
    email: Option<String>,
    name: Option<String>,
}

pub fn run_oauth_loopback_flow(
    client_id: String,
    client_secret: String,
    read_only: bool,
    include_email: bool,
) -> Result<(String, String, u64, String, String, String), String> {
    let client_id = client_id
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_string();
    let client_secret = client_secret
        .trim()
        .trim_matches('"')
        .trim_matches('\'')
        .trim()
        .to_string();
    let server = tiny_http::Server::http("127.0.0.1:0").map_err(|e| format!("Local callback server error: {e}"))?;
    let port = server.server_addr().to_ip().map(|a| a.port()).ok_or_else(|| "Unable to read local callback port".to_string())?;
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    // Least-privilege YouTube OAuth scopes:
    // - We intentionally omit `youtube.force-ssl` (public comments are fetched without OAuth).
    // - Read-only mode uses `youtube.readonly` (sync playlists/likes/subscriptions only).
    // - Standard mode uses `youtube` (Google's minimum scope required to create/rename playlists & rate tracks).
    // - `userinfo.email` is ONLY requested when the user explicitly opts in via consent checkbox.
    let base_scope = if read_only {
        "https://www.googleapis.com/auth/youtube.readonly"
    } else {
        "https://www.googleapis.com/auth/youtube"
    };
    let scope = if include_email {
        format!("{base_scope} https://www.googleapis.com/auth/userinfo.email")
    } else {
        base_scope.to_string()
    };
    let mut verifier_raw = [0u8; 48];
    fill_os_random_bytes(&mut verifier_raw);
    let code_verifier = base64url_no_pad(&verifier_raw);
    let code_challenge = base64url_no_pad(&sha256_bytes(code_verifier.as_bytes()));

    let mut state_raw = [0u8; 24];
    fill_os_random_bytes(&mut state_raw);
    let csrf_state = format!("freq_{}", hex_encode(&state_raw));

    let auth_url = format!(
        "https://accounts.google.com/o/oauth2/v2/auth?client_id={}&redirect_uri={}&response_type=code&scope={}&state={}&code_challenge={}&code_challenge_method=S256&access_type=offline&prompt=consent",
        urlencoding::encode(&client_id),
        urlencoding::encode(&redirect_uri),
        urlencoding::encode(&scope),
        urlencoding::encode(&csrf_state),
        urlencoding::encode(&code_challenge),
    );

    open_external_url(&auth_url)?;

    let mut connected_tokens: Option<(String, String, u64)> = None;
    let mut exchange_error: Option<String> = None;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);

    loop {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            exchange_error = Some("Google sign-in timed out after 3 minutes.".to_string());
            break;
        }
        let request = match server.recv_timeout(remaining) {
            Ok(Some(r)) => r,
            Ok(None) => {
                exchange_error = Some("Google sign-in timed out.".to_string());
                break;
            }
            Err(_) => {
                exchange_error = Some("Google local callback server interrupted.".to_string());
                break;
            }
        };

        let url_str = request.url().to_string();
        if !url_str.starts_with("/callback") {
            let _ = request.respond(
                tiny_http::Response::from_string("FREQ OAuth listener").with_status_code(404),
            );
            continue;
        }

        let returned_err = extract_query_param(&url_str, "error");
        let returned_state = extract_query_param(&url_str, "state");
        let auth_code = if returned_err.is_none()
            && returned_state.as_deref() == Some(csrf_state.as_str())
        {
            extract_query_param(&url_str, "code")
        } else {
            None
        };

        if let Some(err_code) = returned_err {
            exchange_error = Some(format!("Google authorization declined: {err_code}"));
        } else if returned_state.as_deref() != Some(csrf_state.as_str()) {
            exchange_error = Some("Google OAuth state mismatch — sign-in aborted for security.".to_string());
        } else if let Some(code) = auth_code {
            let agent = http_agent();
            let mut params: Vec<(&str, &str)> = vec![
                ("code", code.as_str()),
                ("client_id", client_id.as_str()),
                ("redirect_uri", redirect_uri.as_str()),
                ("grant_type", "authorization_code"),
                ("code_verifier", code_verifier.as_str()),
            ];
            if !client_secret.trim().is_empty() {
                params.push(("client_secret", client_secret.as_str()));
            }

            match agent
                .post("https://oauth2.googleapis.com/token")
                .send_form(&params)
                .map_err(|e| format_ureq_err("Google token endpoint error", e))
                .and_then(|resp| {
                    resp.into_json::<TokenResponse>()
                        .map_err(|e| format!("Invalid token JSON: {e}"))
                }) {
                Ok(parsed) if !parsed.access_token.trim().is_empty() => {
                    connected_tokens = Some((
                        parsed.access_token,
                        parsed.refresh_token.unwrap_or_default(),
                        parsed.expires_in.unwrap_or(3600),
                    ));
                }
                Ok(_) => {
                    exchange_error = Some("Google sign-in returned an empty access token".to_string());
                }
                Err(err) => {
                    exchange_error = Some(err);
                }
            }
        } else {
            exchange_error = Some("Google sign-in did not return an authorization code".to_string());
        }

        // Strictly serve the 3D concrete & subwoofer page ONLY once the account is connected.
        const OAUTH_SUCCESS_HTML: &str = include_str!("oauth_callback.html");
        const OAUTH_ERROR_HTML: &str = "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><meta name='referrer' content='no-referrer'><title>FREQ — Sign-In Incomplete</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0b0e14;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div><h2 style='margin:0 0 10px;font-size:22px'>FREQ Sign-In Incomplete</h2><p style='margin:0;color:#94a3b8;font-size:14px'>Your account was not connected. You can close this browser tab and try again from FREQ.</p></div></body></html>";

        let body = if connected_tokens.is_some() {
            OAUTH_SUCCESS_HTML
        } else {
            OAUTH_ERROR_HTML
        };
        let _ = request.respond(oauth_html_response(body));
        break;
    }

    let (access_token, refresh_token, expires_in) = match connected_tokens {
        Some(t) => t,
        None => {
            return Err(exchange_error.unwrap_or_else(|| {
                "Google sign-in did not complete".to_string()
            }));
        }
    };

    let agent = http_agent();
    let mut account_label = "Connected YouTube Account".to_string();
    let mut account_handle = String::new();
    let mut account_email = String::new();

    // 1. Fetch YouTube channel display nickname & @handle (works even with 0 playlists)
    if let Ok(ch_resp) = agent
        .get("https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true")
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
    {
        if let Ok(ch_json) = ch_resp.into_json::<ChannelListSelfResponse>() {
            if let Some(first) = ch_json.items.and_then(|v| v.into_iter().next()) {
                if let Some(title) = first.snippet.title {
                    let clean = decode_html_entities(&title);
                    if !clean.is_empty() {
                        account_label = clean;
                    }
                }
                if let Some(handle) = first.snippet.custom_url {
                    let clean_h = decode_html_entities(&handle);
                    if !clean_h.is_empty() {
                        account_handle = clean_h;
                    }
                }
            }
        }
    }

    // Fallback to playlist snippet channel title if channel snippet was empty
    if account_label == "Connected YouTube Account" {
        if let Ok(pl_resp) = agent
            .get("https://www.googleapis.com/youtube/v3/playlists?part=snippet&mine=true&maxResults=1")
            .set("Authorization", &format!("Bearer {access_token}"))
            .call()
        {
            if let Ok(pl_json) = pl_resp.into_json::<PlaylistListResponse>() {
                if let Some(first) = pl_json.items.and_then(|v| v.into_iter().next()) {
                    if let Some(ch) = first.snippet.channel_title {
                        if !ch.trim().is_empty() {
                            account_label = decode_html_entities(&ch);
                        }
                    }
                }
            }
        }
    }

    // 2. Only fetch Google email when user explicitly consented to the optional email scope
    if include_email {
        if let Ok(ui_resp) = agent
            .get("https://www.googleapis.com/oauth2/v2/userinfo")
            .set("Authorization", &format!("Bearer {access_token}"))
            .call()
        {
            if let Ok(info) = ui_resp.into_json::<GoogleUserInfoResponse>() {
                if let Some(em) = info.email {
                    let clean_em = em.trim().to_string();
                    if !clean_em.is_empty() {
                        account_email = clean_em;
                    }
                }
                if account_label == "Connected YouTube Account" {
                    if let Some(nm) = info.name {
                        let clean_nm = nm.trim().to_string();
                        if !clean_nm.is_empty() {
                            account_label = clean_nm;
                        }
                    }
                }
            }
        }
    }

    Ok((access_token, refresh_token, expires_in, account_label, account_handle, account_email))
}

pub fn ensure_valid_access_token(auth: &mut YouTubeAuthState) -> Result<String, String> {
    let now = now_unix_secs();
    if !auth.access_token.is_empty() && now + 60 < auth.expires_at_unix {
        return Ok(auth.access_token.clone());
    }

    let clean_cred = |s: &str| -> String {
        s.trim()
            .trim_matches('"')
            .trim_matches('\'')
            .trim()
            .to_string()
    };
    let trimmed_cid = clean_cred(&auth.client_id);
    let mut active_csec = clean_cred(&auth.client_secret);
    let default_cid = crate::storage::default_yt_client_id();
    let default_csec = crate::storage::default_yt_client_secret();

    // If the build/env carries a fresher client_secret for this exact client_id, adopt it automatically.
    if !default_cid.is_empty()
        && !default_csec.is_empty()
        && trimmed_cid == default_cid
        && active_csec != default_csec
    {
        active_csec = default_csec.clone();
        auth.client_secret = default_csec.clone();
    }

    if auth.refresh_token.trim().is_empty() || trimmed_cid.is_empty() {
        return Err("Sign in with Google first to authorize YouTube Music account access.".to_string());
    }

    let send_refresh = |cid: &str, csec: &str, rt: &str| -> Result<TokenResponse, String> {
        let agent = http_agent();
        let mut params: Vec<(&str, &str)> = vec![
            ("refresh_token", rt),
            ("client_id", cid),
            ("grant_type", "refresh_token"),
        ];
        if !csec.is_empty() {
            params.push(("client_secret", csec));
        }
        let resp = agent
            .post("https://oauth2.googleapis.com/token")
            .send_form(&params)
            .map_err(|e| format_ureq_err("Token refresh error", e))?;
        resp.into_json::<TokenResponse>()
            .map_err(|e| format!("Refresh JSON error: {e}"))
    };

    let rt = auth.refresh_token.trim().to_string();
    let parsed = match send_refresh(&trimmed_cid, &active_csec, &rt) {
        Ok(tok) => tok,
        Err(first_err) => {
            let lower = first_err.to_lowercase();
            // If Google rejected the cached client_secret, retry once with the build/env secret (if different)
            if lower.contains("invalid_client")
                && !default_csec.is_empty()
                && default_csec != active_csec
                && (default_cid.is_empty() || default_cid == trimmed_cid)
            {
                match send_refresh(&trimmed_cid, &default_csec, &rt) {
                    Ok(tok) => {
                        auth.client_secret = default_csec;
                        tok
                    }
                    Err(_) => {
                        auth.access_token.clear();
                        auth.refresh_token.clear();
                        auth.expires_at_unix = 0;
                        if !default_cid.is_empty() && !default_csec.is_empty() {
                            auth.client_id = default_cid;
                            auth.client_secret = default_csec;
                        }
                        return Err(
                            "Google OAuth credentials changed (401 invalid_client). Your old session was reset — open Connect Account to sign in again."
                                .to_string(),
                        );
                    }
                }
            } else if lower.contains("invalid_client") {
                // Self-heal: clear the stale/revoked session so FREQ doesn't repeat 401 on every launch.
                auth.access_token.clear();
                auth.refresh_token.clear();
                auth.expires_at_unix = 0;
                if !default_cid.is_empty() && !default_csec.is_empty() {
                    auth.client_id = default_cid;
                    auth.client_secret = default_csec;
                    return Err(
                        "Google OAuth session reset (401 invalid_client). Open Connect Account to sign in again."
                            .to_string(),
                    );
                } else {
                    auth.client_id.clear();
                    auth.client_secret.clear();
                    return Err(
                        "Saved OAuth credentials were revoked (401 invalid_client) and cleared. Add your Google Desktop OAuth Client ID & Secret in Connect Account (or GitHub Actions Secrets)."
                            .to_string(),
                    );
                }
            } else if lower.contains("invalid_grant") {
                auth.access_token.clear();
                auth.refresh_token.clear();
                auth.expires_at_unix = 0;
                return Err(
                    "Google session expired or was revoked. Open Connect Account to sign in again."
                        .to_string(),
                );
            } else {
                return Err(first_err);
            }
        }
    };

    auth.client_id = trimmed_cid;
    auth.access_token = parsed.access_token.clone();
    auth.expires_at_unix = now + parsed.expires_in.unwrap_or(3600);
    Ok(auth.access_token.clone())
}

pub fn create_youtube_playlist(
    access_token: &str,
    title: &str,
    description: &str,
    privacy_status: &str,
) -> Result<String, String> {
    let clean_title = if title.trim().is_empty() {
        "FREQ Imported Playlist"
    } else {
        title.trim()
    };
    let privacy = match privacy_status.trim().to_lowercase().as_str() {
        "public" => "public",
        "unlisted" => "unlisted",
        _ => "private",
    };
    let payload = serde_json::json!({
        "snippet": {
            "title": clean_title,
            "description": description
        },
        "status": {
            "privacyStatus": privacy
        }
    });
    let resp = http_agent()
        .post("https://www.googleapis.com/youtube/v3/playlists?part=snippet,status")
        .set("Authorization", &format!("Bearer {access_token}"))
        .send_json(payload)
        .map_err(|e| format_ureq_err("YouTube create playlist failed", e))?;

    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Invalid create playlist response JSON: {e}"))?;
    val.get("id")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "YouTube did not return a playlist ID.".to_string())
}

pub fn rename_youtube_playlist(
    access_token: &str,
    playlist_id: &str,
    new_title: &str,
) -> Result<String, String> {
    let pid = playlist_id.trim();
    let clean_title = new_title.trim();
    if pid.is_empty() {
        return Err("Missing playlist ID.".to_string());
    }
    if clean_title.is_empty() {
        return Err("Playlist name cannot be empty.".to_string());
    }

    let agent = http_agent();
    let mut existing_desc = String::new();
    let get_url = format!(
        "https://www.googleapis.com/youtube/v3/playlists?part=snippet&id={}",
        urlencoding::encode(pid)
    );
    if let Ok(resp) = agent
        .get(&get_url)
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
    {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(d) = val
                .pointer("/items/0/snippet/description")
                .and_then(|v| v.as_str())
            {
                existing_desc = d.to_string();
            }
        }
    }

    let payload = serde_json::json!({
        "id": pid,
        "snippet": {
            "title": clean_title,
            "description": existing_desc
        }
    });

    agent
        .put("https://www.googleapis.com/youtube/v3/playlists?part=snippet")
        .set("Authorization", &format!("Bearer {access_token}"))
        .send_json(payload)
        .map_err(|e| format_ureq_err("YouTube rename playlist failed", e))?;

    Ok(clean_title.to_string())
}

pub fn add_video_to_youtube_playlist(
    access_token: &str,
    playlist_id: &str,
    video_id: &str,
) -> Result<(), String> {
    let payload = serde_json::json!({
        "snippet": {
            "playlistId": playlist_id,
            "resourceId": {
                "kind": "youtube#video",
                "videoId": video_id
            }
        }
    });
    http_agent()
        .post("https://www.googleapis.com/youtube/v3/playlistItems?part=snippet")
        .set("Authorization", &format!("Bearer {access_token}"))
        .send_json(payload)
        .map_err(|e| format_ureq_err("YouTube playlist add failed", e))?;
    Ok(())
}

pub fn delete_youtube_playlist(access_token: &str, playlist_id: &str) -> Result<(), String> {
    let pid = playlist_id.trim();
    if pid.is_empty() {
        return Err("Missing playlist ID.".to_string());
    }
    let url = format!(
        "https://www.googleapis.com/youtube/v3/playlists?id={}",
        urlencoding::encode(pid)
    );
    http_agent()
        .delete(&url)
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube delete playlist failed", e))?;
    Ok(())
}

pub fn remove_youtube_playlist_item(
    access_token: &str,
    playlist_id: &str,
    playlist_item_id: &str,
    video_id: &str,
) -> Result<(), String> {
    let agent = http_agent();
    let mut target_item_id = playlist_item_id.trim().to_string();

    if !target_item_id.is_empty() {
        let del_url = format!(
            "https://www.googleapis.com/youtube/v3/playlistItems?id={}",
            urlencoding::encode(&target_item_id)
        );
        if agent
            .delete(&del_url)
            .set("Authorization", &format!("Bearer {access_token}"))
            .call()
            .is_ok()
        {
            return Ok(());
        }
        // Fall through to lookup by playlistId + videoId if cached item id was stale
        target_item_id.clear();
    }

    let pid = playlist_id.trim();
    let vid = video_id.trim();
    if target_item_id.is_empty() && !pid.is_empty() && !vid.is_empty() {
        let lookup_url = format!(
            "https://www.googleapis.com/youtube/v3/playlistItems?part=id&playlistId={}&videoId={}&maxResults=1",
            urlencoding::encode(pid),
            urlencoding::encode(vid)
        );
        let resp = agent
            .get(&lookup_url)
            .set("Authorization", &format!("Bearer {access_token}"))
            .call()
            .map_err(|e| format_ureq_err("YouTube playlist item lookup failed", e))?;
        let val: serde_json::Value = resp
            .into_json()
            .map_err(|e| format!("YouTube playlist item lookup parse error: {e}"))?;
        if let Some(found_id) = val.pointer("/items/0/id").and_then(|v| v.as_str()) {
            target_item_id = found_id.trim().to_string();
        }
    }

    if target_item_id.is_empty() {
        return Err("Could not locate that song inside the YouTube playlist.".to_string());
    }

    let del_url = format!(
        "https://www.googleapis.com/youtube/v3/playlistItems?id={}",
        urlencoding::encode(&target_item_id)
    );
    agent
        .delete(&del_url)
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube remove song from playlist failed", e))?;
    Ok(())
}

pub fn rate_youtube_video(access_token: &str, video_id: &str, rating: &str) -> Result<(), String> {
    let enc_id = urlencoding::encode(video_id).into_owned();
    let enc_rating = urlencoding::encode(rating).into_owned();
    let url = format!(
        "https://www.googleapis.com/youtube/v3/videos/rate?id={enc_id}&rating={enc_rating}"
    );
    http_agent()
        .post(&url)
        .set("Authorization", &format!("Bearer {access_token}"))
        .set("Content-Length", "0")
        .call()
        .map_err(|e| format_ureq_err("YouTube rating failed", e))?;
    Ok(())
}

pub fn fetch_user_playlists(token: &str) -> Result<Vec<YouTubePlaylistSummary>, String> {
    let resp = http_agent()
        .get("https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=25")
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube playlists API error", e))?;

    let data: PlaylistListResponse = resp.into_json().map_err(|e| format!("Playlists parse error: {e}"))?;
    let items = data.items.unwrap_or_default();
    Ok(items
        .into_iter()
        .map(|p| YouTubePlaylistSummary {
            id: p.id,
            title: decode_html_entities(&p.snippet.title),
            item_count: p.content_details.and_then(|c| c.item_count).unwrap_or(0),
        })
        .collect())
}

pub fn fetch_playlist_tracks(token: &str, playlist_id: &str) -> Result<Vec<TrackItem>, String> {
    let url = format!(
        "https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId={}&maxResults=25",
        urlencoding::encode(playlist_id)
    );
    let resp = http_agent()
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube playlistItems API error", e))?;

    let data: PlaylistItemsResponse = resp.into_json().map_err(|e| format!("Playlist items parse error: {e}"))?;
    let items = data.items.unwrap_or_default();

    let tracks: Vec<TrackItem> = items
        .into_iter()
        .filter_map(|it| {
            let title = decode_html_entities(&it.snippet.title);
            if title == "Private video" || title == "Deleted video" {
                return None;
            }
            let raw_channel = it
                .snippet
                .video_owner_channel_title
                .as_deref()
                .unwrap_or("YouTube Music");
            let (artist, _label) = resolve_track_artist(raw_channel, &title);
            let video_id = it
                .snippet
                .resource_id
                .and_then(|r| r.video_id)
                .unwrap_or_default();
            let raw_thumb = it
                .snippet
                .thumbnails
                .map(|t| t.best_url())
                .unwrap_or_default();
            let thumbnail_url = upgrade_artwork_url(&raw_thumb, &video_id);
            let inferred_genre = infer_genres_from_metadata(&artist, &title, "").into_iter().next().unwrap_or_default();
            Some(TrackItem {
                id: it.id,
                video_id,
                title,
                artist,
                album: "YouTube Music Playlist".to_string(),
                genre: inferred_genre,
                thumbnail_url,
                duration_sec: 210,
                lyrics: Vec::new(),
            })
        })
        .collect();

    if tracks.is_empty() {
        return Err("Selected playlist returned no items.".to_string());
    }
    Ok(tracks)
}

#[derive(Deserialize)]
struct SubscriptionListResponse {
    items: Option<Vec<SubscriptionItem>>,
}

#[derive(Deserialize)]
struct SubscriptionItem {
    snippet: SubscriptionSnippet,
}

#[derive(Deserialize)]
struct SubscriptionSnippet {
    title: String,
    #[serde(rename = "resourceId")]
    resource_id: Option<SubResourceId>,
    thumbnails: Option<ThumbnailsMap>,
}

#[derive(Deserialize)]
struct SubResourceId {
    #[serde(rename = "channelId")]
    channel_id: Option<String>,
}

#[derive(Deserialize)]
struct LikedVideosResponse {
    items: Option<Vec<LikedVideoItem>>,
}

#[derive(Deserialize)]
struct LikedVideoItem {
    id: String,
    snippet: LikedVideoSnippet,
}

#[derive(Deserialize)]
struct LikedVideoSnippet {
    title: String,
    #[serde(rename = "channelTitle")]
    channel_title: Option<String>,
    #[serde(rename = "categoryId")]
    category_id: Option<String>,
    thumbnails: Option<ThumbnailsMap>,
}

#[derive(Deserialize)]
struct ListenBrainzFreshResponse {
    payload: Option<ListenBrainzFreshPayload>,
}

#[derive(Deserialize)]
struct ListenBrainzFreshPayload {
    releases: Option<Vec<ListenBrainzReleaseItem>>,
}

#[derive(Deserialize)]
struct ListenBrainzReleaseItem {
    artist_credit_name: Option<String>,
    release_name: Option<String>,
    release_date: Option<String>,
    release_group_primary_type: Option<String>,
    release_mbid: Option<String>,
    caa_release_mbid: Option<String>,
}

pub fn fetch_subscribed_artists(token: &str) -> Result<Vec<SubscribedArtist>, String> {
    let url = "https://www.googleapis.com/youtube/v3/subscriptions?part=snippet&mine=true&maxResults=25";
    let resp = http_agent()
        .get(url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube subscriptions API error", e))?;

    let data: SubscriptionListResponse = resp
        .into_json()
        .map_err(|e| format!("Subscriptions parse error: {e}"))?;

    let artists = data
        .items
        .unwrap_or_default()
        .into_iter()
        .map(|it| SubscribedArtist {
            name: clean_artist_name(&it.snippet.title),
            channel_id: it
                .snippet
                .resource_id
                .and_then(|r| r.channel_id)
                .unwrap_or_default(),
            thumbnail_url: it
                .snippet
                .thumbnails
                .map(|t| t.best_url())
                .unwrap_or_default(),
            genre: String::new(),
            context_note: String::new(),
        })
        .collect();

    Ok(artists)
}

pub fn fetch_liked_music(token: &str) -> Result<Vec<TrackItem>, String> {
    let url = "https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=25";
    let resp = http_agent()
        .get(url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format_ureq_err("YouTube liked videos API error", e))?;

    let data: LikedVideosResponse = resp
        .into_json()
        .map_err(|e| format!("Liked videos parse error: {e}"))?;

    let tracks: Vec<TrackItem> = data
        .items
        .unwrap_or_default()
        .into_iter()
        .filter(|it| it.snippet.category_id.as_deref() == Some("10"))
        .map(|it| {
            let title = decode_html_entities(&it.snippet.title);
            let raw_channel = it
                .snippet
                .channel_title
                .as_deref()
                .unwrap_or("YouTube Music");
            let (artist, _label) = resolve_track_artist(raw_channel, &title);
            let raw_thumb = it
                .snippet
                .thumbnails
                .map(|t| t.best_url())
                .unwrap_or_default();
            let thumbnail_url = upgrade_artwork_url(&raw_thumb, &it.id);
            let inferred_genre = infer_genres_from_metadata(&artist, &title, "").into_iter().next().unwrap_or_default();
            TrackItem {
                id: it.id.clone(),
                video_id: it.id,
                title,
                artist,
                album: "Liked Music".to_string(),
                genre: inferred_genre,
                thumbnail_url,
                duration_sec: 210,
                lyrics: Vec::new(),
            }
        })
        .collect();

    Ok(tracks)
}

pub fn fetch_listenbrainz_fresh_releases(seed_artists: &[String]) -> Result<Vec<FreshRelease>, String> {
    let url = "https://api.listenbrainz.org/1/explore/fresh-releases/?days=30&past=true&future=true&sort=release_date";
    let resp = http_agent()
        .get(url)
        .call()
        .map_err(|e| format_ureq_err("ListenBrainz API error", e))?;

    let data: ListenBrainzFreshResponse = resp
        .into_json()
        .map_err(|e| format!("ListenBrainz parse error: {e}"))?;

    let seeds_lower: Vec<String> = seed_artists
        .iter()
        .map(|s| s.trim().to_lowercase())
        .filter(|s| s.len() >= 3)
        .collect();

    let mut releases: Vec<FreshRelease> = data
        .payload
        .and_then(|p| p.releases)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|r| {
            let artist = r.artist_credit_name?.trim().to_string();
            let release_name = r.release_name?.trim().to_string();
            if artist.is_empty() || release_name.is_empty() {
                return None;
            }
            let artist_low = artist.to_lowercase();
            let matched_taste = seeds_lower
                .iter()
                .any(|seed| artist_low.contains(seed) || seed.contains(&artist_low));
            let mbid = r.caa_release_mbid.or(r.release_mbid).unwrap_or_default();
            let thumbnail_url = if !mbid.trim().is_empty() {
                format!("https://coverartarchive.org/release/{}/front-250", mbid.trim())
            } else {
                String::new()
            };
            Some(FreshRelease {
                artist,
                release_name,
                release_date: r.release_date.unwrap_or_else(|| "Recent".to_string()),
                release_type: r
                    .release_group_primary_type
                    .unwrap_or_else(|| "Release".to_string()),
                thumbnail_url,
                matched_taste,
                genre: String::new(),
                context_note: String::new(),
            })
        })
        .collect();

    releases.sort_by(|a, b| {
        b.matched_taste
            .cmp(&a.matched_taste)
            .then_with(|| b.release_date.cmp(&a.release_date))
    });

    releases.truncate(40);
    Ok(releases)
}

fn extract_balanced_json_object(rest: &str) -> Option<&str> {
    let start = rest.find('{')?;
    let bytes = rest.as_bytes();
    let mut depth: i32 = 0;
    let mut in_str = false;
    let mut escaped = false;
    for (offset, &b) in bytes[start..].iter().enumerate() {
        if in_str {
            if escaped {
                escaped = false;
            } else if b == b'\\' {
                escaped = true;
            } else if b == b'"' {
                in_str = false;
            }
            continue;
        }
        match b {
            b'"' => in_str = true,
            b'{' => depth += 1,
            b'}' => {
                depth -= 1;
                if depth == 0 {
                    return Some(&rest[start..=start + offset]);
                }
            }
            _ => {}
        }
    }
    None
}

fn extract_yt_initial_data(html: &str) -> Option<serde_json::Value> {
    let markers = [
        "var ytInitialData = ",
        "window[\"ytInitialData\"] = ",
        "ytInitialData = ",
    ];
    for marker in markers {
        if let Some(pos) = html.find(marker) {
            let rest = &html[pos + marker.len()..];
            if let Some(end) = rest.find(";</script>") {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(rest[..end].trim()) {
                    return Some(val);
                }
            }
            if let Some(json_slice) = extract_balanced_json_object(rest) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(json_slice) {
                    return Some(val);
                }
            }
        }
    }
    None
}

fn yt_text_field(val: &serde_json::Value) -> String {
    if let Some(s) = val.get("simpleText").and_then(|v| v.as_str()) {
        return decode_html_entities(s.trim());
    }
    if let Some(runs) = val.get("runs").and_then(|v| v.as_array()) {
        let joined: String = runs
            .iter()
            .filter_map(|r| r.get("text").and_then(|t| t.as_str()))
            .collect();
        return decode_html_entities(joined.trim());
    }
    String::new()
}

fn yt_parse_duration_str(s: &str) -> u32 {
    let parts: Vec<u32> = s
        .trim()
        .split(':')
        .filter_map(|p| p.trim().parse::<u32>().ok())
        .collect();
    match parts.as_slice() {
        [m, sec] => m * 60 + sec,
        [h, m, sec] => h * 3600 + m * 60 + sec,
        _ => 210,
    }
}

fn collect_yt_search_renderers(
    val: &serde_json::Value,
    artists: &mut Vec<SearchArtistResult>,
    playlists: &mut Vec<SearchPlaylistResult>,
    tracks: &mut Vec<RankedTrackResult>,
    seen_vids: &mut std::collections::HashSet<String>,
    seen_pls: &mut std::collections::HashSet<String>,
    seen_chs: &mut std::collections::HashSet<String>,
    max_tracks: usize,
) {
    if tracks.len() >= max_tracks && playlists.len() >= 6 && artists.len() >= 4 {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                if tracks.len() < max_tracks {
                    let vid = vr
                        .get("videoId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if vid.len() == 11 && seen_vids.insert(vid.to_string()) {
                        let title = vr.get("title").map(yt_text_field).unwrap_or_default();
                        let raw_ch = vr
                            .get("ownerText")
                            .or_else(|| vr.get("longBylineText"))
                            .map(yt_text_field)
                            .unwrap_or_default();
                        let (artist, _label) = resolve_track_artist(&raw_ch, &title);
                        let dur_str = vr.get("lengthText").map(yt_text_field).unwrap_or_default();
                        let duration_sec = yt_parse_duration_str(&dur_str);
                        let view_label = vr
                            .get("shortViewCountText")
                            .or_else(|| vr.get("viewCountText"))
                            .map(yt_text_field)
                            .unwrap_or_default();
                        let thumb = upgrade_artwork_url("", vid);
                        if !title.is_empty() {
                            tracks.push(RankedTrackResult {
                                track: TrackItem {
                                    id: vid.to_string(),
                                    video_id: vid.to_string(),
                                    genre: infer_genres_from_metadata(&artist, &title, "").into_iter().next().unwrap_or_default(),
                                    title,
                                    artist: if artist.is_empty() {
                                        "YouTube Music".to_string()
                                    } else {
                                        artist
                                    },
                                    album: "YouTube Music".to_string(),
                                    thumbnail_url: thumb,
                                    duration_sec,
                                    lyrics: Vec::new(),
                                },
                                view_count: 0,
                                view_label,
                            });
                        }
                    }
                }
            }
            if let Some(pr) = map.get("playlistRenderer") {
                if playlists.len() < 6 {
                    let pid = pr
                        .get("playlistId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if !pid.is_empty() && seen_pls.insert(pid.to_string()) {
                        let title = pr.get("title").map(yt_text_field).unwrap_or_default();
                        let channel = pr
                            .get("shortBylineText")
                            .or_else(|| pr.get("longBylineText"))
                            .map(yt_text_field)
                            .unwrap_or_else(|| "YouTube".to_string());
                        let thumb = pr
                            .pointer("/thumbnails/0/thumbnails/0/url")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if !title.is_empty() {
                            playlists.push(SearchPlaylistResult {
                                playlist_id: pid.to_string(),
                                title,
                                channel,
                                thumbnail_url: thumb,
                                is_album_match: false,
                            });
                        }
                    }
                }
            }
            if let Some(cr) = map.get("channelRenderer") {
                if artists.len() < 3 {
                    let cid = cr
                        .get("channelId")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    if !cid.is_empty() && seen_chs.insert(cid.to_string()) {
                        let name = cr.get("title").map(yt_text_field).unwrap_or_default();
                        let mut thumb = cr
                            .pointer("/thumbnail/thumbnails/0/url")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string();
                        if thumb.starts_with("//") {
                            thumb = format!("https:{thumb}");
                        }
                        if !name.is_empty() {
                            artists.push(SearchArtistResult {
                                channel_id: cid.to_string(),
                                name,
                                thumbnail_url: thumb,
                            });
                        }
                    }
                }
            }
            for v in map.values() {
                collect_yt_search_renderers(
                    v, artists, playlists, tracks, seen_vids, seen_pls, seen_chs, max_tracks,
                );
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                collect_yt_search_renderers(
                    v, artists, playlists, tracks, seen_vids, seen_pls, seen_chs, max_tracks,
                );
            }
        }
        _ => {}
    }
}

fn search_music_ranked_zero_quota_limit(
    query: &str,
    max_tracks: usize,
) -> Result<SearchDropdownResult, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(SearchDropdownResult {
            query: String::new(),
            album_intent: false,
            artists: Vec::new(),
            playlists: Vec::new(),
            tracks: Vec::new(),
        });
    }
    let url = format!(
        "https://www.youtube.com/results?search_query={}",
        urlencoding::encode(trimmed)
    );
    let html = browser_agent()
        .get(&url)
        .set("Accept-Language", "en-US,en;q=0.9")
        .call()
        .map_err(|e| format!("Zero-quota search failed: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading search page: {e}"))?;

    let mut artists = Vec::new();
    let mut playlists = Vec::new();
    let mut tracks = Vec::new();
    let mut seen_vids = std::collections::HashSet::new();
    let mut seen_pls = std::collections::HashSet::new();
    let mut seen_chs = std::collections::HashSet::new();
    let limit = max_tracks.clamp(1, 32);

    if let Some(data) = extract_yt_initial_data(&html) {
        collect_yt_search_renderers(
            &data,
            &mut artists,
            &mut playlists,
            &mut tracks,
            &mut seen_vids,
            &mut seen_pls,
            &mut seen_chs,
            limit,
        );
    }

    tracks.truncate(limit);
    let album_intent =
        trimmed.to_lowercase().contains("album") || trimmed.split_whitespace().count() >= 3;
    Ok(SearchDropdownResult {
        query: trimmed.to_string(),
        album_intent,
        artists,
        playlists,
        tracks,
    })
}

pub fn search_music_ranked_zero_quota(query: &str) -> Result<SearchDropdownResult, String> {
    search_music_ranked_zero_quota_limit(query, 10)
}

pub fn is_ai_generated_music(title: &str, artist: &str, album: &str) -> bool {
    let combined = format!(
        " {} {} {} ",
        title.to_lowercase(),
        artist.to_lowercase(),
        album.to_lowercase()
    );

    const AI_MARKERS: &[&str] = &[
        "suno",
        "udio",
        "riffusion",
        "boomy",
        "mubert",
        "aiva",
        "soundraw",
        "beatoven",
        "musicgen",
        "audiocraft",
        "stable audio",
        "producerai",
        "elevenlabs",
        "jammable",
        "voicify",
        "kits.ai",
        "weights.gg",
        "ai generated",
        "ai-generated",
        "ai music",
        "ai-music",
        "ai band",
        "ai artist",
        "ai singer",
        "ai vocalist",
        "ai cover",
        "ai voice",
        "ai song",
        "ai track",
        "ai album",
        "ai persona",
        "ai metal",
        "ai rock",
        "ai indie",
        "ai lo-fi",
        "ai lofi",
        "made with ai",
        "created with ai",
        "generated by ai",
        "generated with ai",
        "artificial intelligence music",
        "synthetic artist",
        "virtual ai",
        "(ai)",
        "[ai]",
        "| ai ",
        " ai |",
        " - ai ",
        " ai - ",
    ];

    AI_MARKERS.iter().any(|m| combined.contains(m))
}

pub fn search_tracks_zero_quota(query: &str, max_items: usize) -> Vec<TrackItem> {
    let fetch_limit = max_items.clamp(10, 32);
    match search_music_ranked_zero_quota_limit(query, fetch_limit) {
        Ok(res) => res
            .tracks
            .into_iter()
            .map(|r| r.track)
            .filter(|t| !is_ai_generated_music(&t.title, &t.artist, &t.album))
            .take(max_items)
            .collect(),
        Err(_) => Vec::new(),
    }
}

pub fn genre_family_for_label(raw: &str) -> Option<&'static str> {
    let low = format!(" {} ", raw.trim().to_lowercase());
    if low.trim().is_empty() {
        return None;
    }
    if low.contains("podcast") || low.contains("episode") || low.contains("interview") {
        return Some("podcast");
    }
    if low.contains("hip-hop")
        || low.contains("hip hop")
        || low.contains("hiphop")
        || low.contains(" rap ")
        || low.contains("(rap)")
        || low.contains("[rap]")
        || low.contains("/rap ")
        || low.contains(" rap/")
        || low.contains("mf doom")
        || low.contains("a$ap rocky")
        || low.contains("asap rocky")
        || low.contains("boom bap")
        || low.contains(" trap ")
        || low.contains("trap music")
        || low.contains("trap rap")
        || low.contains(" drill ")
        || low.contains("uk drill")
        || low.contains("grime")
        || low.contains("cypher")
        || low.contains("freestyle")
    {
        return Some("hiphop");
    }
    if low.contains("hardstyle")
        || low.contains("rawstyle")
        || low.contains("frenchcore")
        || low.contains("uptempo")
        || low.contains("gabber")
        || low.contains("happy hardcore")
        || low.contains("hardcore techno")
    {
        return Some("electronic_hard");
    }
    if low.contains("metal")
        || low.contains("deathcore")
        || low.contains("metalcore")
        || low.contains("djent")
        || low.contains("post-hardcore")
        || low.contains("hardcore punk")
        || low.contains(" hardcore ")
        || low.contains("thrash")
        || low.contains("melodeath")
        || low.contains("grindcore")
        || low.contains("sludge")
        || low.contains("doom metal")
    {
        return Some("metal");
    }
    if low.contains("drum & bass")
        || low.contains("drum and bass")
        || low.contains("drum n bass")
        || low.contains(" dnb ")
        || low.contains(" d&b ")
        || low.contains("neurofunk")
        || low.contains("dubstep")
        || low.contains("riddim")
        || low.contains("phonk")
        || low.contains("uk garage")
        || low.contains("bass music")
    {
        return Some("electronic_bass");
    }
    if low.contains("synthwave")
        || low.contains("retrowave")
        || low.contains("darksynth")
        || low.contains("darkwave")
        || low.contains("outrun")
        || low.contains("vaporwave")
        || low.contains("synthpop")
    {
        return Some("synthwave");
    }
    if low.contains("techno")
        || low.contains("trance")
        || low.contains("psytrance")
        || low.contains("house")
        || low.contains(" edm ")
        || low.contains("electronic")
        || low.contains("electro ")
    {
        return Some("electronic_club");
    }
    if low.contains("lo-fi")
        || low.contains("lofi")
        || low.contains("chillhop")
        || low.contains("ambient")
        || low.contains("downtempo")
        || low.contains("neoclassical")
    {
        return Some("chill_ambient");
    }
    if low.contains("r&b")
        || low.contains(" rnb ")
        || low.contains("neo-soul")
        || low.contains(" soul ")
        || low.contains(" funk ")
    {
        return Some("rnb_soul");
    }
    if low.contains("punk")
        || low.contains("shoegaze")
        || low.contains("dream pop")
        || low.contains("indie rock")
        || low.contains("indie folk")
        || low.contains("indie pop")
        || low.contains(" indie ")
        || low.contains("alt rock")
        || low.contains("alternative")
        || low.contains("grunge")
        || low.contains(" rock ")
        || low.contains("/rock ")
        || low.contains(" rock/")
    {
        return Some("rock_indie");
    }
    if low.contains("country") || low.contains("folk") || low.contains("americana") || low.contains("bluegrass") {
        return Some("country_folk");
    }
    if low.contains("jazz") || low.contains("blues") || low.contains("classical") {
        return Some("jazz_classical");
    }
    if low.contains(" pop ") || low.contains("k-pop") || low.contains("j-pop") || low.contains("hyperpop") || low.contains("electropop") {
        return Some("pop");
    }
    None
}

pub fn curated_peers_for_family(family: &str) -> &'static [&'static str] {
    match family {
        "hiphop" => &[
            "Kendrick Lamar", "JID", "Freddie Gibbs", "Denzel Curry", "MF DOOM",
            "Joey Bada$$", "Pusha T", "Nas", "OutKast", "A$AP Rocky",
            "Run The Jewels", "Schoolboy Q", "Vince Staples", "Big K.R.I.T.",
        ],
        "metal" => &[
            "Architects", "Spiritbox", "Currents", "Polaris", "Erra",
            "Veil of Maya", "After the Burial", "Knocked Loose", "Whitechapel",
            "Lorna Shore", "Gojira", "Periphery", "Invent Animate", "Northlane",
        ],
        "electronic_hard" => &[
            "Headhunterz", "Sub Zero Project", "Wildstylez", "Brennan Heart",
            "D-Block & S-te-Fan", "Da Tweekaz", "Phuture Noize", "Sound Rush",
            "Rebelion", "Vertile",
        ],
        "electronic_bass" => &[
            "Pendulum", "Sub Focus", "Dimension", "Chase & Status", "Wilkinson",
            "Netsky", "Hybrid Minds", "Camo & Krooked", "Noisia", "Metrik",
        ],
        "electronic_club" => &[
            "Fred again..", "Disclosure", "Dom Dolla", "Charlotte de Witte",
            "Anyma", "Deadmau5", "RUFUS DU SOL", "Bicep", "Four Tet", "Lane 8",
        ],
        "synthwave" => &[
            "The Midnight", "FM-84", "Timecop1983", "GUNSHIP", "Kavinsky",
            "Kalax", "Carpenter Brut", "Perturbator", "Trevor Something", "Lazerhawk",
        ],
        "rock_indie" => &[
            "Tame Impala", "Arctic Monkeys", "Beach House", "The Strokes",
            "Men I Trust", "Turnstile", "Fontaines D.C.", "Radiohead",
            "Alvvays", "Khruangbin",
        ],
        "rnb_soul" => &[
            "Frank Ocean", "SZA", "Brent Faiyaz", "Daniel Caesar",
            "Anderson .Paak", "Kaytranada", "Steve Lacy", "Solange",
        ],
        "chill_ambient" => &[
            "Tycho", "Bonobo", "Nujabes", "Boards of Canada",
            "Olafur Arnalds", "Nils Frahm", "Jinsang", "Emancipator",
        ],
        "country_folk" => &[
            "Zach Bryan", "Tyler Childers", "Sturgill Simpson",
            "Chris Stapleton", "Bon Iver", "Fleet Foxes", "Billy Strings",
        ],
        "jazz_classical" => &[
            "Kamasi Washington", "Robert Glasper", "Miles Davis",
            "Bill Evans", "BadBadNotGood", "Yussef Dayes",
        ],
        "pop" => &[
            "Magdalena Bay", "Caroline Polachek", "Dua Lipa",
            "Charli XCX", "Chvrches", "Carly Rae Jepsen", "The Weeknd",
        ],
        _ => &[],
    }
}

pub fn is_junk_discovery_title(title: &str, allow_podcast: bool) -> bool {
    let low = title.to_lowercase();
    let junk_always = [
        "reaction",
        "reacts to",
        "album review",
        "track review",
        "ranking every",
        "tier list",
        "top 10 ",
        "top 20 ",
        "top 50 ",
        "1 hour",
        "2 hours",
        "3 hours",
        "full album",
        "compilation",
        "best of 20",
        "megamix",
        "guitar cover",
        "drum cover",
        "piano cover",
        "bass cover",
        "vocal cover",
        "karaoke",
        "tutorial",
        "how to make",
        "behind the scenes",
        "documentary",
    ];
    if junk_always.iter().any(|k| low.contains(k)) {
        return true;
    }
    if !allow_podcast && (low.contains("podcast") || low.contains("full interview") || low.contains("interview")) {
        return true;
    }
    false
}

pub fn detect_track_genre_families(
    artist: &str,
    title: &str,
    album: &str,
    explicit_genre: &str,
) -> Vec<&'static str> {
    let mut fams: Vec<&'static str> = Vec::new();
    let mut push_fam = |f: &'static str| {
        if !fams.contains(&f) {
            fams.push(f);
        }
    };
    if let Some(f) = genre_family_for_label(explicit_genre) {
        push_fam(f);
    }
    for g in infer_genres_from_metadata(artist, title, album) {
        if let Some(f) = genre_family_for_label(&g) {
            push_fam(f);
        }
    }
    fams
}

pub fn track_coherence_score(
    track: &TrackItem,
    target_family: &str,
    known_artist_genres: Option<&[String]>,
    allow_podcast: bool,
) -> Option<i32> {
    if is_junk_discovery_title(&track.title, allow_podcast) {
        return None;
    }
    if !allow_podcast
        && (track.duration_sec > 780 || (track.duration_sec > 0 && track.duration_sec < 45)) {
            return None;
        }
    let clean_art = clean_artist_name(&track.artist);
    let mut detected = detect_track_genre_families(&clean_art, &track.title, "", &track.genre);
    if let Some(graph_genres) = known_artist_genres {
        for g in graph_genres {
            if let Some(f) = genre_family_for_label(g) {
                if !detected.contains(&f) {
                    detected.push(f);
                }
            }
        }
    }
    if target_family.is_empty() || target_family == "podcast" {
        return Some(20);
    }
    if detected.is_empty() {
        // Unknown / emerging artist returned from a tight genre-scoped search: keep, ranked behind verified matches
        return Some(18);
    }
    if detected.contains(&target_family) {
        return Some(100);
    }
    // Strictly reject confirmed conflicting genre families (e.g., Metal inside Hip-Hop/Rap, Hardstyle inside Rock)
    None
}

pub fn filter_tracks_for_genre_coherence(
    tracks: Vec<TrackItem>,
    target_context: &str,
    artist_graphs: Option<&HashMap<String, CachedArtistGraph>>,
    max_per_artist: usize,
) -> Vec<TrackItem> {
    let target_family = genre_family_for_label(target_context).unwrap_or("");
    let allow_podcast = target_family == "podcast";
    let cap_per_artist = max_per_artist.max(1);

    let mut scored: Vec<(i32, usize, TrackItem)> = Vec::new();
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut artist_counts: HashMap<String, usize> = HashMap::new();

    for (idx, tr) in tracks.into_iter().enumerate() {
        let vid = tr.video_id.trim().to_string();
        if vid.len() != 11 || !seen_ids.insert(vid) {
            continue;
        }
        if is_ai_generated_music(&tr.title, &tr.artist, &tr.album) {
            continue;
        }
        let clean_art = clean_artist_name(&tr.artist);
        let art_key = clean_art.to_lowercase();
        let known_genres = artist_graphs
            .and_then(|map| map.get(&art_key))
            .map(|g| g.genres.as_slice());

        let Some(score) = track_coherence_score(&tr, target_family, known_genres, allow_podcast) else {
            continue;
        };
        if !art_key.is_empty() {
            let cnt = artist_counts.entry(art_key).or_insert(0);
            if *cnt >= cap_per_artist {
                continue;
            }
            *cnt += 1;
        }
        scored.push((score, idx, tr));
    }

    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    scored.into_iter().map(|(_, _, tr)| tr).collect()
}

pub fn fetch_vibe_radio_tracks(
    artist: &str,
    title: &str,
    mood_context: &str,
    exclude_ids: &std::collections::HashSet<String>,
    max_items: usize,
) -> Vec<TrackItem> {
    let clean_artist = clean_artist_name(artist);
    let clean_title = title.trim();
    let clean_mood = mood_context.trim();

    let inferred_seed_genre = infer_genres_from_metadata(&clean_artist, clean_title, "")
        .into_iter()
        .next()
        .unwrap_or_default();
    let effective_genre = if !clean_mood.is_empty() {
        clean_mood.to_string()
    } else {
        inferred_seed_genre
    };
    let target_family = genre_family_for_label(&effective_genre).unwrap_or("");
    let allow_podcast = target_family == "podcast";

    let mut queries: Vec<String> = Vec::new();
    if !effective_genre.is_empty()
        && !clean_artist.is_empty()
        && !clean_artist.eq_ignore_ascii_case("YouTube Music")
    {
        queries.push(format!("{clean_artist} {effective_genre} official audio"));
    }
    // Seed directly from curated genre-locked peer artists so discovery radio never drifts across genres
    if !target_family.is_empty() {
        let curated = curated_peers_for_family(target_family);
        if !curated.is_empty() {
            let start_off = (now_unix_secs() as usize / 60) % curated.len();
            for step in 0..curated.len().min(4) {
                let peer = curated[(start_off + step) % curated.len()];
                if !peer.eq_ignore_ascii_case(&clean_artist) {
                    queries.push(format!("{peer} official audio"));
                }
            }
        }
    }
    if !effective_genre.is_empty() {
        queries.push(format!("{effective_genre} official audio song"));
    }
    if queries.is_empty() && !clean_artist.is_empty() && !clean_artist.eq_ignore_ascii_case("YouTube Music") {
        queries.push(format!("similar artists to {clean_artist} official audio"));
        queries.push(format!("{clean_artist} {clean_title} official audio"));
    } else if queries.is_empty() && !clean_title.is_empty() {
        queries.push(format!("{clean_title} official audio"));
    }

    let mut candidates: Vec<(i32, usize, TrackItem)> = Vec::new();
    let mut seen: std::collections::HashSet<String> = exclude_ids.clone();
    let mut artist_counts: HashMap<String, usize> = HashMap::new();
    let mut seq = 0usize;

    for q in queries {
        if candidates.len() >= max_items * 2 {
            break;
        }
        let found = search_tracks_zero_quota(&q, 8);
        for mut tr in found {
            let vid = tr.video_id.trim().to_string();
            if vid.len() != 11 || !seen.insert(vid) {
                continue;
            }
            let Some(score) = track_coherence_score(&tr, target_family, None, allow_podcast) else {
                continue;
            };
            let art_key = clean_artist_name(&tr.artist).to_lowercase();
            if !art_key.is_empty() {
                let cnt = artist_counts.entry(art_key).or_insert(0);
                if *cnt >= 2 {
                    continue;
                }
                *cnt += 1;
            }
            if !effective_genre.is_empty() {
                tr.album = format!("Discover Radio • {effective_genre}");
                if tr.genre.trim().is_empty() {
                    tr.genre = effective_genre.clone();
                }
            } else if !clean_artist.is_empty() {
                tr.album = format!("Vibe Radio • {clean_artist}");
            }
            candidates.push((score, seq, tr));
            seq += 1;
        }
    }
    candidates.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    candidates
        .into_iter()
        .take(max_items)
        .map(|(_, _, tr)| tr)
        .collect()
}

#[derive(Debug, Clone, Serialize)]
pub struct LocalWeather {
    pub city: String,
    pub temp_f: i32,
    pub condition: String,
    pub wind_mph: f32,
    pub is_snowing: bool,
    pub is_day: bool,
}

fn wmo_code_to_condition(code: i64) -> (&'static str, bool) {
    match code {
        0 => ("Clear", false),
        1 | 2 => ("Partly Cloudy", false),
        3 => ("Overcast", false),
        45 | 48 => ("Foggy", false),
        51 | 53 | 55 | 56 | 57 => ("Drizzle", false),
        61 | 63 | 65 | 66 | 67 | 80 | 81 | 82 => ("Rain", false),
        71 | 73 | 75 | 77 | 85 | 86 => ("Snowing", true),
        95 | 96 | 99 => ("Storm", false),
        _ => ("Winter Sky", false),
    }
}

pub fn resolve_weather_region(code: &str) -> Option<(&'static str, f64, f64)> {
    match code.trim() {
        "us_northeast" => Some(("US Northeast", 42.36, -71.06)),
        "us_southeast" => Some(("US Southeast", 33.75, -84.39)),
        "us_midwest" => Some(("US Midwest", 41.88, -87.63)),
        "us_south" => Some(("US South Central", 32.78, -96.80)),
        "us_mountain" => Some(("US Mountain West", 39.74, -104.99)),
        "us_southwest" => Some(("US Southwest", 33.45, -112.07)),
        "us_pacific_nw" => Some(("US Pacific NW", 47.61, -122.33)),
        "us_west_coast" => Some(("US West Coast", 34.05, -118.24)),
        "us_alaska" => Some(("Alaska", 61.22, -149.90)),
        "us_hawaii" => Some(("Hawaii & Pacific", 21.31, -157.86)),
        "ca_east" => Some(("Canada — East", 43.65, -79.38)),
        "ca_west" => Some(("Canada — West", 49.28, -123.12)),
        "caribbean" => Some(("Caribbean", 18.47, -66.11)),
        "uk_ireland" => Some(("UK & Ireland", 51.51, -0.13)),
        "eu_west" => Some(("Western Europe", 48.86, 2.35)),
        "eu_central" => Some(("Central Europe", 52.52, 13.41)),
        "eu_north" => Some(("Northern Europe", 59.33, 18.07)),
        "eu_south" => Some(("Southern Europe", 41.90, 12.50)),
        "asia_east" => Some(("East Asia", 35.68, 139.65)),
        "asia_se" => Some(("Southeast Asia", 1.35, 103.82)),
        "au_nz" => Some(("Australia & NZ", -33.87, 151.21)),
        "south_america" => Some(("South America", -23.55, -46.63)),
        _ => None,
    }
}

pub fn fetch_local_weather(region_code: &str) -> Result<LocalWeather, String> {
    let (region_label, lat, lon) = resolve_weather_region(region_code)
        .ok_or_else(|| "Regional weather is turned off in Settings.".to_string())?;
    let agent = metadata_agent();

    let wx_url = format!(
        "https://api.open-meteo.com/v1/forecast?latitude={lat:.2}&longitude={lon:.2}&current=temperature_2m,weather_code,wind_speed_10m,is_day&temperature_unit=fahrenheit&wind_speed_unit=mph"
    );
    let resp = agent
        .get(&wx_url)
        .call()
        .map_err(|e| format!("Weather fetch failed: {e}"))?;
    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Weather JSON error: {e}"))?;

    let cur = val
        .get("current")
        .ok_or_else(|| "Weather payload missing current block".to_string())?;
    let temp_f = cur
        .get("temperature_2m")
        .and_then(|v| v.as_f64())
        .unwrap_or(68.0)
        .round() as i32;
    let code = cur
        .get("weather_code")
        .and_then(|v| v.as_i64())
        .unwrap_or(0);
    let wind_mph = cur
        .get("wind_speed_10m")
        .and_then(|v| v.as_f64())
        .unwrap_or(5.0) as f32;
    let is_day = cur.get("is_day").and_then(|v| v.as_i64()).unwrap_or(1) == 1;
    let (cond_str, is_snowing) = wmo_code_to_condition(code);

    Ok(LocalWeather {
        city: region_label.to_string(),
        temp_f,
        condition: cond_str.to_string(),
        wind_mph,
        is_snowing,
        is_day,
    })
}

fn parse_iso8601_duration_secs(iso: &str) -> u32 {
    let s = iso.trim();
    if !s.starts_with("PT") {
        return 0;
    }
    let mut total: u32 = 0;
    let mut num: u32 = 0;
    for ch in s[2..].chars() {
        if let Some(d) = ch.to_digit(10) {
            num = num.saturating_mul(10).saturating_add(d);
        } else {
            match ch {
                'H' => total = total.saturating_add(num.saturating_mul(3600)),
                'M' => total = total.saturating_add(num.saturating_mul(60)),
                'S' => total = total.saturating_add(num),
                _ => {}
            }
            num = 0;
        }
    }
    total
}

fn norm_match_text(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .map(|c| if c.is_alphanumeric() { c } else { ' ' })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn strip_title_parentheticals(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut depth_paren: usize = 0;
    let mut depth_brack: usize = 0;
    for ch in s.chars() {
        match ch {
            '(' => depth_paren += 1,
            ')' => depth_paren = depth_paren.saturating_sub(1),
            '[' => depth_brack += 1,
            ']' => depth_brack = depth_brack.saturating_sub(1),
            _ if depth_paren == 0 && depth_brack == 0 => out.push(ch),
            _ => {}
        }
    }
    let trimmed = out.trim();
    if trimmed.len() >= 2 {
        trimmed.to_string()
    } else {
        s.trim().to_string()
    }
}

fn padded_norm_phrase(s: &str) -> String {
    let n = norm_match_text(s);
    if n.is_empty() {
        String::new()
    } else {
        format!(" {n} ")
    }
}

fn contains_norm_phrase(haystack_padded: &str, phrase: &str) -> bool {
    let p = norm_match_text(phrase);
    !p.is_empty() && haystack_padded.contains(&format!(" {p} "))
}

/// Cross-checks Apple Music / iTunes and Deezer for the official studio recording length
/// whenever a track is resolved without a pre-supplied Discography duration.
pub fn lookup_official_catalog_duration(artist: &str, title: &str, album: &str) -> Option<u32> {
    let clean_art = clean_artist_name(artist);
    let clean_tit = title.trim();
    if clean_art.is_empty() || clean_tit.is_empty() {
        return None;
    }
    let n_art = norm_cache_token(&clean_art);
    let n_tit = norm_cache_token(clean_tit);
    let n_alb = norm_cache_token(album.trim());
    if n_art.is_empty() || n_tit.is_empty() {
        return None;
    }

    let agent = fast_resolver_agent();
    let itunes_q = if !album.trim().is_empty() {
        format!("{clean_art} {clean_tit} {}", album.trim())
    } else {
        format!("{clean_art} {clean_tit}")
    };
    let itunes_url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=8",
        urlencoding::encode(itunes_q.trim())
    );
    let dz_q = format!("artist:\"{clean_art}\" track:\"{clean_tit}\"");
    let dz_url = format!(
        "https://api.deezer.com/search/track?q={}&limit=8",
        urlencoding::encode(&dz_q)
    );

    let (best_itunes, best_dz) = std::thread::scope(|s| {
        let h_it = s.spawn(|| -> Option<(i32, u32)> {
            let resp = agent.get(&itunes_url).call().ok()?;
            let val = resp.into_json::<serde_json::Value>().ok()?;
            let arr = val.get("results")?.as_array()?;
            let mut best: Option<(i32, u32)> = None;
            let e_pad = format!(" {n_tit} ");
            for item in arr {
                let i_art = norm_cache_token(item.get("artistName").and_then(|v| v.as_str()).unwrap_or(""));
                let i_tit = norm_cache_token(item.get("trackName").and_then(|v| v.as_str()).unwrap_or(""));
                let i_alb = norm_cache_token(item.get("collectionName").and_then(|v| v.as_str()).unwrap_or(""));
                let dur_sec = (item.get("trackTimeMillis").and_then(|v| v.as_u64()).unwrap_or(0) / 1000) as u32;
                if dur_sec < 20 || i_art.is_empty() || i_tit.is_empty() {
                    continue;
                }
                if !(i_art == n_art || i_art.contains(&n_art) || n_art.contains(&i_art)) {
                    continue;
                }
                if !(i_tit == n_tit || i_tit.starts_with(&n_tit) || n_tit.starts_with(&i_tit)) {
                    continue;
                }
                let i_pad = format!(" {i_tit} ");
                if ["live", "remix", "commentary", "demo", "instrumental"]
                    .iter()
                    .any(|k| i_pad.contains(&format!(" {k} ")) && !e_pad.contains(&format!(" {k} ")))
                {
                    continue;
                }
                let mut sc = 50;
                if i_tit == n_tit { sc += 40; }
                if i_art == n_art { sc += 30; }
                if !n_alb.is_empty() && (i_alb == n_alb || i_alb.contains(&n_alb)) {
                    sc += 45;
                }
                if best.map(|b| sc > b.0).unwrap_or(true) {
                    best = Some((sc, dur_sec));
                }
            }
            best
        });

        let h_dz = s.spawn(|| -> Option<(i32, u32)> {
            let resp = agent.get(&dz_url).call().ok()?;
            let val = resp.into_json::<serde_json::Value>().ok()?;
            let arr = val.get("data")?.as_array()?;
            let mut best: Option<(i32, u32)> = None;
            let e_pad = format!(" {n_tit} ");
            for item in arr {
                let d_art = norm_cache_token(item.pointer("/artist/name").and_then(|v| v.as_str()).unwrap_or(""));
                let d_tit = norm_cache_token(item.get("title").and_then(|v| v.as_str()).unwrap_or(""));
                let d_alb = norm_cache_token(item.pointer("/album/title").and_then(|v| v.as_str()).unwrap_or(""));
                let dur_sec = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                if dur_sec < 20 || d_art.is_empty() || d_tit.is_empty() {
                    continue;
                }
                if !(d_art == n_art || d_art.contains(&n_art) || n_art.contains(&d_art)) {
                    continue;
                }
                if !(d_tit == n_tit || d_tit.starts_with(&n_tit) || n_tit.starts_with(&d_tit)) {
                    continue;
                }
                let d_pad = format!(" {d_tit} ");
                if ["live", "remix", "commentary", "demo", "instrumental"]
                    .iter()
                    .any(|k| d_pad.contains(&format!(" {k} ")) && !e_pad.contains(&format!(" {k} ")))
                {
                    continue;
                }
                let mut sc = 50;
                if d_tit == n_tit { sc += 40; }
                if d_art == n_art { sc += 30; }
                if !n_alb.is_empty() && (d_alb == n_alb || d_alb.contains(&n_alb)) {
                    sc += 45;
                }
                if best.map(|b| sc > b.0).unwrap_or(true) {
                    best = Some((sc, dur_sec));
                }
            }
            best
        });

        (h_it.join().ok().flatten(), h_dz.join().ok().flatten())
    });

    match (best_itunes, best_dz) {
        (Some((si, di)), Some((sd, dd))) => if si >= sd { Some(di) } else { Some(dd) },
        (Some((_, di)), None) => Some(di),
        (None, Some((_, dd))) => Some(dd),
        (None, None) => None,
    }
}

struct RawYtVideoCandidate {
    video_id: String,
    title: String,
    raw_channel: String,
    duration_sec: u32,
    view_count: u64,
    is_official_artist_badge: bool,
}

fn parse_yt_view_count_str(raw: &str) -> u64 {
    let low = raw.trim().to_lowercase().replace(',', "");
    if low.is_empty() {
        return 0;
    }
    let token = low
        .split_whitespace()
        .next()
        .unwrap_or("")
        .trim_end_matches("views")
        .trim();
    if let Some(num_s) = token.strip_suffix('b') {
        num_s.parse::<f64>().map(|v| (v * 1_000_000_000.0) as u64).unwrap_or(0)
    } else if let Some(num_s) = token.strip_suffix('m') {
        num_s.parse::<f64>().map(|v| (v * 1_000_000.0) as u64).unwrap_or(0)
    } else if let Some(num_s) = token.strip_suffix('k') {
        num_s.parse::<f64>().map(|v| (v * 1_000.0) as u64).unwrap_or(0)
    } else {
        let digits: String = low.chars().filter(|c| c.is_ascii_digit()).collect();
        digits.parse::<u64>().unwrap_or(0)
    }
}

pub fn canonical_base_song_title(raw_title: &str) -> String {
    let mut base = strip_title_parentheticals(raw_title);
    let low = base.to_lowercase();
    for sep in [" - ", " – ", " — "] {
        if let Some(pos) = low.find(sep) {
            let suffix = &low[pos + sep.len()..];
            if [
                "remix", "vip", "edit", "mix", "live", "acoustic", "instrumental",
                "remaster", "remastered", "version", "dub", "bootleg", "rework",
                "flip", "sped up", "slowed", "radio edit", "extended",
            ]
            .iter()
            .any(|kw| suffix.contains(kw))
            {
                base = base[..pos].to_string();
                break;
            }
        }
    }
    for feat_marker in [" feat. ", " feat ", " ft. ", " ft "] {
        if let Some(pos) = base.to_lowercase().find(feat_marker) {
            base = base[..pos].to_string();
        }
    }
    norm_match_text(&base)
}

pub fn deduplicate_and_cap_base_songs(tracks: Vec<TrackItem>, max_per_base_song: usize) -> Vec<TrackItem> {
    let cap = max_per_base_song.max(1);
    let mut seen_vids: HashSet<String> = HashSet::new();
    let mut seen_exact_sig: HashSet<String> = HashSet::new();
    let mut base_counts: HashMap<String, usize> = HashMap::new();
    let mut out: Vec<TrackItem> = Vec::with_capacity(tracks.len());

    for t in tracks {
        let vid = t.video_id.trim().to_string();
        if !vid.is_empty() && !seen_vids.insert(vid) {
            continue;
        }
        let art_norm = norm_match_text(&clean_artist_name(&t.artist));
        let full_tit_norm = norm_match_text(&t.title);
        if !full_tit_norm.is_empty() {
            let exact_sig = format!("{art_norm}::{full_tit_norm}");
            if !seen_exact_sig.insert(exact_sig) {
                continue;
            }
        }
        let base_tit = canonical_base_song_title(&t.title);
        if !base_tit.is_empty() {
            let base_key = if art_norm.is_empty() {
                base_tit
            } else {
                format!("{art_norm}::{base_tit}")
            };
            let cnt = base_counts.entry(base_key).or_insert(0);
            if *cnt >= cap {
                continue;
            }
            *cnt += 1;
        }
        out.push(t);
    }
    out
}

fn collect_raw_yt_video_candidates(
    val: &serde_json::Value,
    out: &mut Vec<RawYtVideoCandidate>,
    seen: &mut HashSet<String>,
) {
    if out.len() >= 20 {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            if let Some(vr) = map.get("videoRenderer") {
                let vid = vr
                    .get("videoId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if vid.len() == 11 && seen.insert(vid.to_string()) {
                    let title = vr.get("title").map(yt_text_field).unwrap_or_default();
                    let raw_channel = vr
                        .get("ownerText")
                        .or_else(|| vr.get("longBylineText"))
                        .or_else(|| vr.get("shortBylineText"))
                        .map(yt_text_field)
                        .unwrap_or_default();
                    let dur_str = vr.get("lengthText").map(yt_text_field).unwrap_or_default();
                    let duration_sec = yt_parse_duration_str(&dur_str);
                    let vc_str = vr
                        .get("viewCountText")
                        .or_else(|| vr.get("shortViewCountText"))
                        .map(yt_text_field)
                        .unwrap_or_default();
                    let view_count = parse_yt_view_count_str(&vc_str);
                    let badges_dump = vr
                        .get("ownerBadges")
                        .map(|b| b.to_string().to_lowercase())
                        .unwrap_or_default();
                    let is_official_artist_badge = badges_dump.contains("official artist")
                        || badges_dump.contains("music_note")
                        || badges_dump.contains("artist_channel");
                    if !title.is_empty() {
                        out.push(RawYtVideoCandidate {
                            video_id: vid.to_string(),
                            title,
                            raw_channel,
                            duration_sec,
                            view_count,
                            is_official_artist_badge,
                        });
                    }
                }
            }
            for v in map.values() {
                collect_raw_yt_video_candidates(v, out, seen);
                if out.len() >= 20 {
                    break;
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for v in arr {
                collect_raw_yt_video_candidates(v, out, seen);
                if out.len() >= 20 {
                    break;
                }
            }
        }
        _ => {}
    }
}

fn search_raw_yt_candidates_zero_quota(query: &str) -> Vec<RawYtVideoCandidate> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }
    let url = format!(
        "https://www.youtube.com/results?search_query={}",
        urlencoding::encode(trimmed)
    );
    let Ok(resp) = fast_browser_agent()
        .get(&url)
        .set("Accept-Language", "en-US,en;q=0.9")
        .call()
    else {
        return Vec::new();
    };
    let Ok(html) = resp.into_string() else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Some(data) = extract_yt_initial_data(&html) {
        collect_raw_yt_video_candidates(&data, &mut out, &mut seen);
    }
    out
}

fn is_junk_track_candidate(cand_title: &str, cand_channel: &str, expected_title: &str) -> bool {
    if is_ai_generated_music(cand_title, cand_channel, "") {
        return true;
    }
    let ct_pad = padded_norm_phrase(cand_title);
    let cc_pad = padded_norm_phrase(cand_channel);
    let et_pad = padded_norm_phrase(expected_title);

    // Hard word-bounded disqualifiers (unless genuinely part of the official song title)
    const DISQUALIFIERS: &[&str] = &[
        "reaction", "reactions", "reacts", "reacting", "first time hearing", "first listen",
        "review", "reviews", "album review", "track review", "song review",
        "breakdown", "analysis", "explained", "commentary", "track by track",
        "teaser", "trailer", "preview", "snippet", "sampler", "promo",
        "patreon", "vocal coach", "charismatic voice", "lost in vegas",
        "playthrough", "guitar playthrough", "drum playthrough", "bass playthrough", "vocal playthrough",
        "guitar cover", "drum cover", "bass cover", "vocal cover", "piano cover", "violin cover", "cello cover",
        "one take", "vocal one take", "studio diary", "making of", "behind the scenes", "documentary",
        "interview", "podcast", "unboxing", "vinyl rip", "cassette rip",
        "karaoke", "backing track", "guitar tab", "drum tab", "tabs", "tutorial", "lesson", "how to play",
        "slowed", "reverb", "nightcore", "daycore", "8d audio", "sped up", "chopped and screwed",
        "full album", "full ep", "album stream", "complete album", "discography",
        "tier list", "ranking", "worst to best", "shorts",
        "demo", "cover", "live", "live at", "live in", "live from", "concert", "festival",
        "remix", "instrumental", "acoustic", "orchestral", "8 bit", "chiptune", "lullaby", "mashup",
        "originally performed", "originally by", "made famous by", "in the style of",
        "tribute", "tribute to", "karaoke version", "instrumental version", "type beat",
        "reprise", "parody", "ai cover", "sound alike", "soundalike", "performed by",
    ];

    for kw in DISQUALIFIERS {
        let in_cand = contains_norm_phrase(&ct_pad, kw) || contains_norm_phrase(&cc_pad, kw);
        if in_cand && !contains_norm_phrase(&et_pad, kw) {
            return true;
        }
    }
    false
}

fn view_count_score_bonus(view_count: u64) -> i32 {
    if view_count == 0 {
        return 0;
    }
    if view_count < 1_500 {
        return -25;
    }
    let lg = (view_count as f64).log10();
    (((lg - 2.7) * 12.0).round() as i32).clamp(0, 72)
}

fn score_track_candidate(
    cand_title: &str,
    cand_raw_channel: &str,
    cand_dur: u32,
    cand_views: u64,
    cand_official_badge: bool,
    clean_artist: &str,
    clean_title: &str,
    clean_album: &str,
    expected_dur: u32,
) -> Option<i32> {
    if is_junk_track_candidate(cand_title, cand_raw_channel, clean_title) {
        return None;
    }

    let ch_low = cand_raw_channel.trim().to_lowercase();
    let is_topic = ch_low.ends_with("- topic")
        || ch_low.ends_with(" topic")
        || ch_low == "various artists - topic";

    let mut score: i32 = 0;

    // Strict third-party duration verification: when official catalog duration is known,
    // require an actual parsed candidate duration within a tight tolerance window.
    if expected_dur > 0 {
        if cand_dur == 0 {
            return None;
        }
        let diff = cand_dur.abs_diff(expected_dur);
        // Tight window: ±18s for standard tracks, up to ±30s max for very long epics (10m+)
        let hard_cap = (expected_dur / 12).clamp(18, 30);
        if diff > hard_cap {
            return None;
        }
        if diff <= 2 {
            score += 140;
        } else if diff <= 5 {
            score += 115;
        } else if diff <= 10 {
            score += 80;
        } else if diff <= 18 {
            score += 40;
        } else {
            score += 10;
        }
    } else if cand_dur > 0 && cand_dur < 35 {
        // Without expected duration, reject obvious micro-teasers/shorts (<35s)
        return None;
    }

    let n_ct = norm_match_text(cand_title);
    let n_cc = norm_match_text(cand_raw_channel);
    let base_clean_title = strip_title_parentheticals(clean_title);
    let n_title = norm_match_text(&base_clean_title);
    let n_artist = norm_match_text(&clean_artist_name(clean_artist));
    let n_album = norm_match_text(clean_album);

    if is_topic {
        score += 130;
    } else if cand_official_badge {
        score += 95;
    } else if ch_low.ends_with("vevo") || ch_low.contains("official") || is_record_label_channel(cand_raw_channel) {
        score += 45;
    }
    score += view_count_score_bonus(cand_views);

    // Require strong title alignment (tolerant of edition/feat. parentheticals)
    if !n_title.is_empty() {
        let ct_pad = format!(" {n_ct} ");
        let tit_pad = format!(" {n_title} ");
        if n_ct == n_title {
            score += 90;
        } else if ct_pad.contains(&tit_pad) {
            score += 60;
        } else {
            let sig_words: Vec<&str> = n_title
                .split_whitespace()
                .filter(|w| w.chars().count() >= 3 && !matches!(*w, "the" | "and" | "for" | "with" | "feat" | "from" | "part"))
                .collect();
            if !sig_words.is_empty() {
                let hits = sig_words
                    .iter()
                    .filter(|w| ct_pad.contains(&format!(" {} ", *w)))
                    .count();
                let min_needed = if sig_words.len() >= 4 {
                    sig_words.len() - 1
                } else {
                    sig_words.len()
                };
                if hits < min_needed {
                    return None;
                }
                score += if hits == sig_words.len() { 40 } else { 20 };
            }
        }
    }

    // Require artist alignment (either channel matches artist/Topic/label, or title includes artist)
    let artist_in_ch = !n_artist.is_empty() && n_cc.contains(&n_artist);
    let artist_in_tit = !n_artist.is_empty() && n_ct.contains(&n_artist);
    let artist_words_match = if !artist_in_ch && !artist_in_tit && !n_artist.is_empty() {
        let words: Vec<&str> = n_artist
            .split_whitespace()
            .filter(|w| w.chars().count() >= 3 && *w != "the")
            .collect();
        !words.is_empty()
            && words
                .iter()
                .all(|w| n_cc.contains(*w) || n_ct.contains(*w))
    } else {
        false
    };
    if artist_in_ch {
        score += 65;
    } else if artist_in_tit {
        score += 45;
    } else if artist_words_match {
        score += 35;
    } else if is_record_label_channel(cand_raw_channel) {
        score += 20;
    } else if !n_artist.is_empty() {
        // Neither channel nor title mentions the artist (and not a known label) -> reject
        return None;
    }

    if !n_album.is_empty() && n_ct.contains(&n_album) {
        score += 20;
    }
    if contains_norm_phrase(&padded_norm_phrase(cand_title), "official audio") {
        score += 35;
    } else if contains_norm_phrase(&padded_norm_phrase(cand_title), "official music video")
        || contains_norm_phrase(&padded_norm_phrase(cand_title), "official video")
    {
        // Slight penalty vs pure studio audio since music videos often have long intros/outros
        score -= 10;
    }

    Some(score)
}

pub fn resolve_video_id_for_track(
    token: Option<&str>,
    artist: &str,
    title: &str,
    album: &str,
    expected_dur: u32,
) -> Result<(String, String), String> {
    resolve_video_id_for_track_ex(token, artist, title, album, expected_dur, false)
}

pub fn resolve_video_id_prefetch(
    artist: &str,
    title: &str,
    album: &str,
    expected_dur: u32,
) -> Option<(String, String)> {
    resolve_video_id_for_track_ex(None, artist, title, album, expected_dur, true).ok()
}

/// Re-resolves a track from scratch while excluding `exclude_vid` so "Swap with Official Audio" replaces bad uploads.
pub fn resolve_video_id_for_swap(
    token: Option<&str>,
    artist: &str,
    title: &str,
    album: &str,
    exclude_vid: &str,
) -> Result<(String, String), String> {
    let found = resolve_video_id_for_track_uncached_inner(
        token,
        artist,
        title,
        album,
        0,
        false,
        exclude_vid.trim(),
    )?;
    let n_art = norm_cache_token(&clean_artist_name(artist));
    let n_tit = norm_cache_token(title);
    let n_alb = norm_cache_token(album);
    if !n_art.is_empty() && !n_tit.is_empty() {
        if let Ok(mut guard) = resolved_video_cache().lock() {
            guard.insert(format!("{n_art}|{n_tit}|{n_alb}"), found.clone());
            guard.insert(format!("{n_art}|{n_tit}|"), found.clone());
        }
    }
    Ok(found)
}

fn resolve_video_id_for_track_ex(
    token: Option<&str>,
    artist: &str,
    title: &str,
    album: &str,
    expected_dur: u32,
    is_background_prefetch: bool,
) -> Result<(String, String), String> {
    if let Some(hit) = peek_cached_video_id(artist, title, album) {
        return Ok(hit);
    }

    let n_art = norm_cache_token(&clean_artist_name(artist));
    let n_tit = norm_cache_token(title);
    let n_alb = norm_cache_token(album);
    let dedup_key = format!("{n_art}|{n_tit}");

    // Short negative cache (5 min) prevents repeatedly hammering YouTube on unresolvable tracks
    if is_background_prefetch && !n_art.is_empty() && !n_tit.is_empty() {
        let now = now_unix_secs();
        if let Ok(guard) = resolved_video_miss_cache().lock() {
            if let Some(&miss_ts) = guard.get(&dedup_key) {
                if now.saturating_sub(miss_ts) < 300 {
                    return Err("Recently unresolvable (cached)".to_string());
                }
            }
        }
    }

    // Deduplicate concurrent resolutions for the same track so prefetch never races active clicks
    let acquired_lock = if !n_art.is_empty() && !n_tit.is_empty() {
        if let Ok(mut set) = inflight_video_resolves().lock() {
            if !set.insert(dedup_key.clone()) {
                if is_background_prefetch {
                    return Err("Already resolving".to_string());
                }
                false
            } else {
                true
            }
        } else {
            false
        }
    } else {
        false
    };

    let res = resolve_video_id_for_track_uncached(
        token,
        artist,
        title,
        album,
        expected_dur,
        is_background_prefetch,
    );

    if acquired_lock {
        if let Ok(mut set) = inflight_video_resolves().lock() {
            set.remove(&dedup_key);
        }
    }

    match res {
        Ok(found) => {
            if !n_art.is_empty() && !n_tit.is_empty() {
                if let Ok(mut guard) = resolved_video_cache().lock() {
                    if guard.len() >= 1024 {
                        guard.clear();
                    }
                    guard.insert(format!("{n_art}|{n_tit}|{n_alb}"), found.clone());
                    if !n_alb.is_empty() {
                        guard
                            .entry(format!("{n_art}|{n_tit}|"))
                            .or_insert_with(|| found.clone());
                    }
                }
                if let Ok(mut miss) = resolved_video_miss_cache().lock() {
                    miss.remove(&dedup_key);
                }
            }
            Ok(found)
        }
        Err(err) => {
            if !n_art.is_empty() && !n_tit.is_empty() {
                if let Ok(mut miss) = resolved_video_miss_cache().lock() {
                    if miss.len() >= 512 {
                        miss.clear();
                    }
                    miss.insert(dedup_key, now_unix_secs());
                }
            }
            Err(err)
        }
    }
}

fn resolve_video_id_for_track_uncached(
    token: Option<&str>,
    artist: &str,
    title: &str,
    album: &str,
    expected_dur: u32,
    is_background_prefetch: bool,
) -> Result<(String, String), String> {
    resolve_video_id_for_track_uncached_inner(
        token,
        artist,
        title,
        album,
        expected_dur,
        is_background_prefetch,
        "",
    )
}

fn resolve_video_id_for_track_uncached_inner(
    token: Option<&str>,
    artist: &str,
    title: &str,
    album: &str,
    expected_dur: u32,
    is_background_prefetch: bool,
    exclude_vid: &str,
) -> Result<(String, String), String> {
    let clean_artist = clean_artist_name(artist);
    let clean_artist = if clean_artist.is_empty() { artist.trim() } else { clean_artist.as_str() };
    let clean_title = title.trim();
    let clean_album = album.trim();
    if clean_title.is_empty() && clean_artist.is_empty() {
        return Err("Track has no title or artist to search on YouTube.".to_string());
    }

    // Anchor to third-party official catalog duration (Apple Music / Deezer) only on foreground
    // resolves when duration isn't already supplied (keeps background prefetch super light).
    let verified_dur = if expected_dur > 0 {
        expected_dur
    } else if !is_background_prefetch {
        lookup_official_catalog_duration(clean_artist, clean_title, clean_album).unwrap_or(0)
    } else {
        0
    };

    // Stage 1: Raw Zero-Quota YouTube search (preserves "- Topic" channel names & exact durations)
    let mut zq_queries = vec![format!("\"{clean_artist}\" \"{clean_title}\" topic")];
    if !is_background_prefetch && !clean_album.is_empty() && !clean_album.eq_ignore_ascii_case("YouTube Music") {
        zq_queries.push(format!("{clean_artist} {clean_title} {clean_album} official audio"));
    }
    zq_queries.push(format!("{clean_artist} {clean_title} official audio"));
    if !is_background_prefetch {
        zq_queries.push(format!("{clean_artist} {clean_title}"));
    }

    let mut best_zq: Option<(i32, u32, String, String)> = None;
    let mut best_relaxed: Option<(i32, String, String)> = None;
    let mut seen = HashSet::new();
    if !exclude_vid.is_empty() {
        seen.insert(exclude_vid.to_string());
    }

    for q in &zq_queries {
        for cand in search_raw_yt_candidates_zero_quota(q) {
            if !seen.insert(cand.video_id.clone()) {
                continue;
            }
            if let Some(sc) = score_track_candidate(
                &cand.title,
                &cand.raw_channel,
                cand.duration_sec,
                cand.view_count,
                cand.is_official_artist_badge,
                clean_artist,
                clean_title,
                clean_album,
                verified_dur,
            ) {
                let thumb = upgrade_artwork_url("", &cand.video_id);
                if best_zq.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                    best_zq = Some((sc, cand.duration_sec, cand.video_id.clone(), thumb));
                }
            } else if !is_background_prefetch && verified_dur > 0 {
                // Keep a duration-relaxed non-junk fallback so valid songs don't refuse to play
                if let Some(sc) = score_track_candidate(
                    &cand.title,
                    &cand.raw_channel,
                    cand.duration_sec,
                    cand.view_count,
                    cand.is_official_artist_badge,
                    clean_artist,
                    clean_title,
                    clean_album,
                    0,
                ) {
                    let thumb = upgrade_artwork_url("", &cand.video_id);
                    if best_relaxed.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                        best_relaxed = Some((sc, cand.video_id, thumb));
                    }
                }
            }
        }
        // Early return if we already locked onto a Topic/Official master
        if let Some((sc, dur, ref vid, ref thumb)) = best_zq {
            let tight_dur = verified_dur == 0 || (dur > 0 && dur.abs_diff(verified_dur) <= 8);
            if tight_dur && sc >= 220 {
                return Ok((vid.clone(), thumb.clone()));
            }
        }
    }

    if let Some((sc, _dur, ref vid, ref thumb)) = best_zq {
        if sc >= 150 || is_background_prefetch {
            return Ok((vid.clone(), thumb.clone()));
        }
    }

    // Stage 2: YouTube Data API v3 (foreground only, max 2 targeted queries to protect quota & latency)
    if !is_background_prefetch {
        if let Some(tok) = token.filter(|t| !t.trim().is_empty()) {
            let api_queries = vec![
                format!("{clean_artist} {clean_title} topic"),
                format!("{clean_artist} {clean_title} official audio"),
            ];

            let mut best_api: Option<(i32, String, String)> = None;
            for q in &api_queries {
                let search_url = format!(
                    "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&videoEmbeddable=true&maxResults=10&q={}",
                    urlencoding::encode(q.trim())
                );
                let Ok(resp) = http_agent()
                    .get(&search_url)
                    .set("Authorization", &format!("Bearer {tok}"))
                    .call()
                else {
                    continue;
                };
                let Ok(data) = resp.into_json::<SearchListResponse>() else {
                    continue;
                };
                let items = data.items.unwrap_or_default();
                let ids: Vec<String> = items
                    .iter()
                    .filter_map(|it| it.id.video_id.clone().filter(|s| s.len() == 11))
                    .collect();
                if ids.is_empty() {
                    continue;
                }

                let mut dur_map: HashMap<String, u32> = HashMap::new();
                let mut view_map: HashMap<String, u64> = HashMap::new();
                let det_url = format!(
                    "https://www.googleapis.com/youtube/v3/videos?part=contentDetails,statistics&id={}",
                    ids.join(",")
                );
                if let Ok(dresp) = http_agent()
                    .get(&det_url)
                    .set("Authorization", &format!("Bearer {tok}"))
                    .call()
                {
                    if let Ok(dval) = dresp.into_json::<serde_json::Value>() {
                        if let Some(arr) = dval.get("items").and_then(|v| v.as_array()) {
                            for v in arr {
                                let id = v.get("id").and_then(|x| x.as_str()).unwrap_or("");
                                let iso = v
                                    .get("contentDetails")
                                    .and_then(|c| c.get("duration"))
                                    .and_then(|x| x.as_str())
                                    .unwrap_or("");
                                let views = v
                                    .get("statistics")
                                    .and_then(|s| s.get("viewCount"))
                                    .and_then(|x| {
                                        x.as_u64().or_else(|| x.as_str().and_then(|s| s.parse::<u64>().ok()))
                                    })
                                    .unwrap_or(0);
                                if !id.is_empty() {
                                    dur_map.insert(id.to_string(), parse_iso8601_duration_secs(iso));
                                    view_map.insert(id.to_string(), views);
                                }
                            }
                        }
                    }
                }

                for it in items {
                    let Some(vid) = it.id.video_id.filter(|s| s.len() == 11) else {
                        continue;
                    };
                    if !exclude_vid.is_empty() && vid == exclude_vid {
                        continue;
                    }
                    let cand_title = it.snippet.title;
                    let cand_ch = it.snippet.channel_title.unwrap_or_default();
                    let cand_dur = dur_map.get(&vid).copied().unwrap_or(0);
                    let cand_views = view_map.get(&vid).copied().unwrap_or(0);
                    if let Some(sc) = score_track_candidate(
                        &cand_title,
                        &cand_ch,
                        cand_dur,
                        cand_views,
                        false,
                        clean_artist,
                        clean_title,
                        clean_album,
                        verified_dur,
                    ) {
                        let raw_thumb = it
                            .snippet
                            .thumbnails
                            .map(|t| t.best_url())
                            .unwrap_or_default();
                        let thumb = upgrade_artwork_url(&raw_thumb, &vid);
                        if best_api.as_ref().map(|b| sc > b.0).unwrap_or(true) {
                            best_api = Some((sc, vid, thumb));
                        }
                    }
                }
                if let Some((sc, ref vid, ref thumb)) = best_api {
                    if sc >= 190 {
                        return Ok((vid.clone(), thumb.clone()));
                    }
                }
            }
            if let Some((_sc, vid, thumb)) = best_api {
                return Ok((vid, thumb));
            }
        }
    }

    if let Some((_sc, _dur, vid, thumb)) = best_zq {
        return Ok((vid, thumb));
    }
    if let Some((sc, vid, thumb)) = best_relaxed {
        if sc >= 120 {
            return Ok((vid, thumb));
        }
    }

    Err(format!(
        "No official playable release found on YouTube for '{clean_artist} — {clean_title}'."
    ))
}
fn filter_direct_artist_or_track_candidates(
    tracks: Vec<TrackItem>,
    allow_podcast: bool,
) -> Vec<TrackItem> {
    let mut seen_ids: HashSet<String> = HashSet::new();
    let mut clean: Vec<TrackItem> = Vec::new();
    for tr in tracks {
        let vid = tr.video_id.trim().to_string();
        if vid.len() != 11 || !seen_ids.insert(vid) {
            continue;
        }
        if is_ai_generated_music(&tr.title, &tr.artist, &tr.album) {
            continue;
        }
        if is_junk_discovery_title(&tr.title, allow_podcast) {
            continue;
        }
        if !allow_podcast && (tr.duration_sec > 900 || (tr.duration_sec > 0 && tr.duration_sec < 30)) {
            continue;
        }
        clean.push(tr);
    }
    deduplicate_and_cap_base_songs(clean, 2)
}

pub fn fetch_suggested_music_ex(
    token: Option<&str>,
    seed_query: &str,
    is_artist_or_track: bool,
) -> Result<Vec<TrackItem>, String> {
    let mut effective_seed = seed_query.trim().to_string();
    if effective_seed.is_empty() {
        effective_seed = "youtube music mix".to_string();
    }
    let low = effective_seed.to_lowercase();
    let is_podcast = low.contains("podcast") || low.contains("episode") || low.contains("interview");
    let treat_as_direct = is_artist_or_track || genre_family_for_label(&effective_seed).is_none();

    let mut zq_raw = search_tracks_zero_quota(&effective_seed, 28);
    // If query ended with "official audio" and returned very few results, also query cleanly without suffix
    if zq_raw.len() < 4 && low.ends_with("official audio") {
        let stripped = effective_seed[..effective_seed.len().saturating_sub("official audio".len())].trim();
        if !stripped.is_empty() {
            let extra = search_tracks_zero_quota(stripped, 20);
            zq_raw.extend(extra);
        }
    }

    let zq_filtered = if treat_as_direct {
        filter_direct_artist_or_track_candidates(zq_raw.clone(), is_podcast)
    } else {
        deduplicate_and_cap_base_songs(
            filter_tracks_for_genre_coherence(zq_raw.clone(), &effective_seed, None, 2),
            2,
        )
    };

    // Fast path: zero-quota already produced solid playable tracks — never discard them!
    let sufficient_len = if treat_as_direct { 4 } else { 6 };
    if zq_filtered.len() >= sufficient_len {
        return Ok(zq_filtered.into_iter().take(18).collect());
    }

    // Secondary path: supplement with YouTube Data API v3 only if we have a token
    let mut api_filtered: Vec<TrackItem> = Vec::new();
    let mut api_raw: Vec<TrackItem> = Vec::new();
    if let Some(tok) = token.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        let cat_param = if is_podcast { "" } else { "&videoCategoryId=10" };
        let url = format!(
            "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video{cat_param}&videoEmbeddable=true&maxResults=20&q={}",
            urlencoding::encode(effective_seed.trim())
        );
        if let Ok(resp) = http_agent()
            .get(&url)
            .set("Authorization", &format!("Bearer {tok}"))
            .call()
        {
            if let Ok(data) = resp.into_json::<SearchListResponse>() {
                let items = data.items.unwrap_or_default();
                api_raw = items
                    .into_iter()
                    .filter_map(|it| {
                        let vid = it.id.video_id.unwrap_or_default();
                        if vid.is_empty() {
                            return None;
                        }
                        let title = decode_html_entities(&it.snippet.title);
                        let raw_channel = it
                            .snippet
                            .channel_title
                            .as_deref()
                            .unwrap_or("YouTube Music");
                        let (artist, _label) = resolve_track_artist(raw_channel, &title);
                        let raw_thumb = it
                            .snippet
                            .thumbnails
                            .map(|t| t.best_url())
                            .unwrap_or_default();
                        let thumbnail_url = upgrade_artwork_url(&raw_thumb, &vid);
                        let inferred_genre = infer_genres_from_metadata(&artist, &title, "")
                            .into_iter()
                            .next()
                            .unwrap_or_default();
                        Some(TrackItem {
                            id: vid.clone(),
                            video_id: vid,
                            title,
                            artist,
                            album: format!("Suggested • {}", effective_seed.trim()),
                            genre: inferred_genre,
                            thumbnail_url,
                            duration_sec: 210,
                            lyrics: Vec::new(),
                        })
                    })
                    .collect();

                api_filtered = if treat_as_direct {
                    filter_direct_artist_or_track_candidates(api_raw.clone(), is_podcast)
                } else {
                    deduplicate_and_cap_base_songs(
                        filter_tracks_for_genre_coherence(api_raw.clone(), &effective_seed, None, 2),
                        2,
                    )
                };
            }
        }
    }

    // Merge zero-quota + API filtered tracks without ever throwing away valid results
    let mut combined = zq_filtered;
    combined.extend(api_filtered);
    let combined = deduplicate_and_cap_base_songs(combined, 2);
    if !combined.is_empty() {
        return Ok(combined.into_iter().take(18).collect());
    }

    // Relaxed safety fallback: keep non-AI valid YouTube tracks from either source before failing
    let mut relaxed: Vec<TrackItem> = Vec::new();
    for tr in zq_raw.into_iter().chain(api_raw.into_iter()) {
        if tr.video_id.trim().len() == 11 && !is_ai_generated_music(&tr.title, &tr.artist, &tr.album) {
            relaxed.push(tr);
        }
    }
    let relaxed = deduplicate_and_cap_base_songs(relaxed, 2);
    if !relaxed.is_empty() {
        return Ok(relaxed.into_iter().take(15).collect());
    }

    Err(format!("No playable tracks found for '{}'.", effective_seed.trim()))
}

pub fn fetch_suggested_music(token: &str, seed_query: &str) -> Result<Vec<TrackItem>, String> {
    let tok = if token.trim().is_empty() { None } else { Some(token) };
    fetch_suggested_music_ex(tok, seed_query, false)
}

pub fn fetch_channel_tracks(token: &str, channel_id: &str, channel_name: &str) -> Result<Vec<TrackItem>, String> {
    let cid = channel_id.trim();
    if !cid.is_empty() {
        // 1 unit from 10,000-unit pool, 0 calls from the 100/day search.list bucket
        let ch_url = format!(
            "https://www.googleapis.com/youtube/v3/channels?part=contentDetails&id={}",
            urlencoding::encode(cid)
        );
        if let Ok(resp) = http_agent()
            .get(&ch_url)
            .set("Authorization", &format!("Bearer {token}"))
            .call()
        {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(uploads_id) = val
                    .pointer("/items/0/contentDetails/relatedPlaylists/uploads")
                    .and_then(|v| v.as_str())
                    .filter(|s| !s.is_empty())
                {
                    if let Ok(tracks) = fetch_playlist_tracks(token, uploads_id) {
                        if !tracks.is_empty() {
                            return Ok(tracks);
                        }
                    }
                }
            }
        }
    }
    let zq = search_tracks_zero_quota(&format!("{channel_name} official audio"), 15);
    if !zq.is_empty() {
        return Ok(zq);
    }
    fetch_suggested_music(token, &format!("{channel_name} official audio"))
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchArtistResult {
    pub channel_id: String,
    pub name: String,
    pub thumbnail_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchPlaylistResult {
    pub playlist_id: String,
    pub title: String,
    pub channel: String,
    pub thumbnail_url: String,
    pub is_album_match: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct RankedTrackResult {
    pub track: TrackItem,
    pub view_count: u64,
    pub view_label: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct SearchDropdownResult {
    pub query: String,
    pub album_intent: bool,
    pub artists: Vec<SearchArtistResult>,
    pub playlists: Vec<SearchPlaylistResult>,
    pub tracks: Vec<RankedTrackResult>,
}

#[derive(Debug, Clone, Serialize)]
pub struct VideoComment {
    pub author: String,
    pub author_avatar: String,
    pub text: String,
    pub like_count: u64,
    pub published_at: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TrackCommentsResponse {
    pub comments: Vec<VideoComment>,
    pub source_note: String,
    pub needs_reauth: bool,
    pub error: Option<String>,
}

pub fn fetch_community_playlists(
    token: &str,
    query: &str,
    seed_label: &str,
) -> Result<Vec<crate::storage::CachedCommunityPlaylist>, String> {
    let encoded = urlencoding::encode(query).into_owned();
    let url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=playlist&maxResults=6&q={encoded}"
    );
    let resp = ureq::get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
        .map_err(|e| format!("Community playlist search failed: {e}"))?;
    let val: serde_json::Value = resp
        .into_json()
        .map_err(|e| format!("Community playlist JSON error: {e}"))?;

    let mut out = Vec::new();
    if let Some(items) = val.get("items").and_then(|v| v.as_array()) {
        for item in items {
            let pid = item
                .pointer("/id/playlistId")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim();
            if pid.is_empty() {
                continue;
            }
            let title = decode_html_entities(
                item.pointer("/snippet/title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("Community Playlist"),
            );
            let channel = clean_artist_name(
                item.pointer("/snippet/channelTitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("YouTube Community"),
            );
            let thumb = item
                .pointer("/snippet/thumbnails/high/url")
                .or_else(|| item.pointer("/snippet/thumbnails/medium/url"))
                .or_else(|| item.pointer("/snippet/thumbnails/default/url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            out.push(crate::storage::CachedCommunityPlaylist {
                id: pid.to_string(),
                title,
                channel,
                thumbnail_url: thumb,
                seed_label: seed_label.to_string(),
            });
        }
    }
    Ok(out)
}

pub fn search_music_ranked(token: &str, query: &str) -> Result<SearchDropdownResult, String> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Ok(SearchDropdownResult {
            query: String::new(),
            album_intent: false,
            artists: Vec::new(),
            playlists: Vec::new(),
            tracks: Vec::new(),
        });
    }

    // Single combined search.list call (down from 3 calls per search!)
    let encoded_q = urlencoding::encode(trimmed);
    let url = format!(
        "https://www.googleapis.com/youtube/v3/search?part=snippet&type=video,playlist,channel&maxResults=18&q={encoded_q}"
    );

    let resp = match http_agent()
        .get(&url)
        .set("Authorization", &format!("Bearer {token}"))
        .call()
    {
        Ok(r) => r,
        Err(_) => {
            // Quota (429) or network hiccup -> seamless zero-quota YouTube search fallback
            return search_music_ranked_zero_quota(trimmed);
        }
    };

    let val: serde_json::Value = match resp.into_json() {
        Ok(v) => v,
        Err(_) => return search_music_ranked_zero_quota(trimmed),
    };

    let mut artists: Vec<SearchArtistResult> = Vec::new();
    let mut playlists: Vec<SearchPlaylistResult> = Vec::new();
    let mut tracks: Vec<RankedTrackResult> = Vec::new();
    let mut seen_vids: std::collections::HashSet<String> = std::collections::HashSet::new();

    if let Some(items) = val.get("items").and_then(|v| v.as_array()) {
        for item in items {
            let kind = item
                .pointer("/id/kind")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            let title = decode_html_entities(
                item.pointer("/snippet/title")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );
            let ch_title = decode_html_entities(
                item.pointer("/snippet/channelTitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );
            let thumb = item
                .pointer("/snippet/thumbnails/high/url")
                .or_else(|| item.pointer("/snippet/thumbnails/medium/url"))
                .or_else(|| item.pointer("/snippet/thumbnails/default/url"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            if kind == "youtube#channel" && artists.len() < 3 {
                let cid = item
                    .pointer("/id/channelId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !cid.is_empty() {
                    artists.push(SearchArtistResult {
                        channel_id: cid.to_string(),
                        name: if title.is_empty() { ch_title } else { title },
                        thumbnail_url: thumb,
                    });
                }
            } else if kind == "youtube#playlist" && playlists.len() < 6 {
                let pid = item
                    .pointer("/id/playlistId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !pid.is_empty() {
                    playlists.push(SearchPlaylistResult {
                        playlist_id: pid.to_string(),
                        title,
                        channel: ch_title,
                        thumbnail_url: thumb,
                        is_album_match: false,
                    });
                }
            } else if kind == "youtube#video" && tracks.len() < 10 {
                let vid = item
                    .pointer("/id/videoId")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if !vid.is_empty() && seen_vids.insert(vid.to_string()) {
                    let artist = clean_artist_name(&ch_title);
                    tracks.push(RankedTrackResult {
                        track: TrackItem {
                            id: vid.to_string(),
                            video_id: vid.to_string(),
                            genre: infer_genres_from_metadata(&artist, &title, "").into_iter().next().unwrap_or_default(),
                            title,
                            artist: if artist.is_empty() {
                                "YouTube Music".to_string()
                            } else {
                                artist
                            },
                            album: "YouTube Music".to_string(),
                            thumbnail_url: upgrade_artwork_url(&thumb, vid),
                            duration_sec: 210,
                            lyrics: Vec::new(),
                        },
                        view_count: 0,
                        view_label: String::new(),
                    });
                }
            }
        }
    }

    if tracks.is_empty() && playlists.is_empty() && artists.is_empty() {
        if let Ok(zq) = search_music_ranked_zero_quota(trimmed) {
            return Ok(zq);
        }
    }

    let album_intent =
        trimmed.to_lowercase().contains("album") || trimmed.split_whitespace().count() >= 3;
    Ok(SearchDropdownResult {
        query: trimmed.to_string(),
        album_intent,
        artists,
        playlists,
        tracks,
    })
}

enum CommentFetchOutcome {
    Ok(Vec<VideoComment>),
    CommentsDisabled,
    Err(String),
}

fn find_comments_continuation(val: &serde_json::Value) -> Option<String> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(isr) = map.get("itemSectionRenderer") {
                let is_comments = isr
                    .get("targetId")
                    .and_then(|v| v.as_str())
                    .map(|s| s.eq_ignore_ascii_case("comments-section"))
                    .unwrap_or(false)
                    || isr
                        .get("sectionIdentifier")
                        .and_then(|v| v.as_str())
                        .map(|s| s.eq_ignore_ascii_case("comment-item-section"))
                        .unwrap_or(false);
                if is_comments {
                    if let Some(tok) = find_any_continuation_token(isr) {
                        return Some(tok);
                    }
                }
            }
            if let Some(ep) = map.get("engagementPanelSectionListRenderer") {
                let is_comments = ep
                    .get("panelIdentifier")
                    .and_then(|v| v.as_str())
                    .map(|s| s.contains("comment"))
                    .unwrap_or(false);
                if is_comments {
                    if let Some(tok) = find_any_continuation_token(ep) {
                        return Some(tok);
                    }
                }
            }
            for v in map.values() {
                if let Some(tok) = find_comments_continuation(v) {
                    return Some(tok);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                if let Some(tok) = find_comments_continuation(item) {
                    return Some(tok);
                }
            }
            None
        }
        _ => None,
    }
}

fn find_any_continuation_token(val: &serde_json::Value) -> Option<String> {
    match val {
        serde_json::Value::Object(map) => {
            if let Some(tok) = val
                .pointer("/continuationCommand/token")
                .and_then(|v| v.as_str())
            {
                if !tok.is_empty() {
                    return Some(tok.to_string());
                }
            }
            for v in map.values() {
                if let Some(tok) = find_any_continuation_token(v) {
                    return Some(tok);
                }
            }
            None
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                if let Some(tok) = find_any_continuation_token(item) {
                    return Some(tok);
                }
            }
            None
        }
        _ => None,
    }
}

fn parse_like_count_str(s: &str) -> u64 {
    let t = s.trim().to_uppercase().replace(',', "");
    if t.is_empty() {
        return 0;
    }
    if let Some(num) = t.strip_suffix('K') {
        return (num.trim().parse::<f64>().unwrap_or(0.0) * 1_000.0) as u64;
    }
    if let Some(num) = t.strip_suffix('M') {
        return (num.trim().parse::<f64>().unwrap_or(0.0) * 1_000_000.0) as u64;
    }
    t.parse::<u64>().unwrap_or(0)
}

fn collect_public_comments(val: &serde_json::Value, out: &mut Vec<VideoComment>) {
    if out.len() >= 15 {
        return;
    }
    match val {
        serde_json::Value::Object(map) => {
            if let Some(payload) = map.get("commentEntityPayload") {
                let text = payload
                    .pointer("/properties/content/content")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim()
                    .to_string();
                if !text.is_empty() {
                    let author = payload
                        .pointer("/author/displayName")
                        .and_then(|v| v.as_str())
                        .unwrap_or("YouTube Listener")
                        .to_string();
                    let avatar = payload
                        .pointer("/author/avatarThumbnailUrl")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let published_at = payload
                        .pointer("/properties/publishedTime")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let like_str = payload
                        .pointer("/toolbar/likeCountNotliked")
                        .and_then(|v| v.as_str())
                        .unwrap_or("0");
                    out.push(VideoComment {
                        author,
                        author_avatar: avatar,
                        text,
                        like_count: parse_like_count_str(like_str),
                        published_at,
                    });
                }
                return;
            }
            if let Some(cr) = map.get("commentRenderer") {
                let text = cr.get("contentText").map(yt_text_field).unwrap_or_default();
                if !text.is_empty() {
                    let author = cr
                        .get("authorText")
                        .map(yt_text_field)
                        .filter(|s| !s.is_empty())
                        .unwrap_or_else(|| "YouTube Listener".to_string());
                    let avatar = cr
                        .pointer("/authorThumbnail/thumbnails/0/url")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string();
                    let published_at = cr
                        .get("publishedTimeText")
                        .map(yt_text_field)
                        .unwrap_or_default();
                    let like_str = cr.get("voteCount").map(yt_text_field).unwrap_or_default();
                    out.push(VideoComment {
                        author,
                        author_avatar: avatar,
                        text,
                        like_count: parse_like_count_str(&like_str),
                        published_at,
                    });
                }
                return;
            }
            for v in map.values() {
                collect_public_comments(v, out);
                if out.len() >= 15 {
                    break;
                }
            }
        }
        serde_json::Value::Array(arr) => {
            for item in arr {
                collect_public_comments(item, out);
                if out.len() >= 15 {
                    break;
                }
            }
        }
        _ => {}
    }
}

fn fetch_comments_public(video_id: &str) -> CommentFetchOutcome {
    let vid = video_id.trim();
    if vid.len() != 11 {
        return CommentFetchOutcome::Ok(Vec::new());
    }
    let agent = browser_agent();
    let watch_url = format!("https://www.youtube.com/watch?v={vid}");
    let html = match agent
        .get(&watch_url)
        .set("Accept-Language", "en-US,en;q=0.9")
        .call()
    {
        Ok(r) => match r.into_string() {
            Ok(s) => s,
            Err(e) => return CommentFetchOutcome::Err(format!("Could not read YouTube page: {e}")),
        },
        Err(e) => return CommentFetchOutcome::Err(format!("Could not load YouTube comments: {e}")),
    };

    let api_key = match html.find("\"INNERTUBE_API_KEY\":\"") {
        Some(pos) => {
            let rest = &html[pos + "\"INNERTUBE_API_KEY\":\"".len()..];
            rest.chars().take_while(|c| *c != '"').collect::<String>()
        }
        None => return CommentFetchOutcome::CommentsDisabled,
    };
    let initial = match extract_yt_initial_data(&html) {
        Some(v) => v,
        None => return CommentFetchOutcome::CommentsDisabled,
    };
    let continuation = match find_comments_continuation(&initial) {
        Some(tok) => tok,
        None => return CommentFetchOutcome::CommentsDisabled,
    };

    let next_url = format!("https://www.youtube.com/youtubei/v1/next?key={api_key}");
    let payload = serde_json::json!({
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20241201.00.00",
                "hl": "en",
                "gl": "US"
            }
        },
        "continuation": continuation
    });
    let resp = match agent
        .post(&next_url)
        .set("Content-Type", "application/json")
        .set("Origin", "https://www.youtube.com")
        .send_json(payload)
    {
        Ok(r) => r,
        Err(_) => return CommentFetchOutcome::CommentsDisabled,
    };
    let val: serde_json::Value = match resp.into_json() {
        Ok(v) => v,
        Err(_) => return CommentFetchOutcome::CommentsDisabled,
    };
    let mut out = Vec::new();
    collect_public_comments(&val, &mut out);
    if out.is_empty() {
        return CommentFetchOutcome::CommentsDisabled;
    }
    CommentFetchOutcome::Ok(out)
}

pub fn fetch_video_comments_with_fallback(
    _token: &str,
    video_id: &str,
    artist: &str,
    title: &str,
) -> TrackCommentsResponse {
    match fetch_comments_public(video_id) {
        CommentFetchOutcome::Ok(comments) => TrackCommentsResponse {
            comments,
            source_note: String::new(),
            needs_reauth: false,
            error: None,
        },
        CommentFetchOutcome::CommentsDisabled => {
            // Auto-generated YouTube Music Art Tracks often disable comments; try the official music video (0 quota)
            let clean_a = clean_artist_name(artist);
            let fallback_query = format!("{clean_a} {title} official video");
            if let Ok(search) = search_music_ranked_zero_quota(&fallback_query) {
                for item in search.tracks.into_iter().take(3) {
                    let alt_vid = item.track.video_id.trim();
                    if alt_vid.len() == 11 && alt_vid != video_id.trim() {
                        if let CommentFetchOutcome::Ok(comments) = fetch_comments_public(alt_vid) {
                            if !comments.is_empty() {
                                return TrackCommentsResponse {
                                    comments,
                                    source_note: "Comments from official YouTube video".to_string(),
                                    needs_reauth: false,
                                    error: None,
                                };
                            }
                        }
                    }
                }
            }
            TrackCommentsResponse {
                comments: Vec::new(),
                source_note: String::new(),
                needs_reauth: false,
                error: Some("Comments are disabled for this track on YouTube.".to_string()),
            }
        }
        CommentFetchOutcome::Err(e) => TrackCommentsResponse {
            comments: Vec::new(),
            source_note: String::new(),
            needs_reauth: false,
            error: Some(e),
        },
    }
}

pub fn normalize_genre_label(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let low = trimmed.to_lowercase();
    match low.as_str() {
        "dnb" | "d&b" | "drum and bass" | "drum & bass" | "drum 'n' bass" | "drum n bass"
        | "liquid dnb" | "liquid funk" | "neurofunk" | "jump up" | "jump-up" | "jungle" => {
            return "Drum & Bass".to_string();
        }
        "hardstyle" | "rawstyle" | "euphoric hardstyle" | "hard dance" | "uptempo hardcore"
        | "uptempo" | "frenchcore" | "gabber" => {
            return "Hardstyle".to_string();
        }
        "metalcore" | "melodic metalcore" | "progressive metalcore" | "electronicore" => {
            return "Metalcore".to_string();
        }
        "deathcore" | "symphonic deathcore" | "blackened deathcore" => {
            return "Deathcore".to_string();
        }
        "death metal" | "brutal death metal" | "technical death metal" | "slam death metal"
        | "old school death metal" => {
            return "Death Metal".to_string();
        }
        "melodic death metal" | "melodeath" => return "Melodic Death Metal".to_string(),
        "black metal" | "atmospheric black metal" => return "Black Metal".to_string(),
        "thrash metal" | "groove metal" => return "Thrash Metal".to_string(),
        "nu metal" | "nu-metal" | "rap metal" => return "Nu Metal".to_string(),
        "progressive metal" | "djent" => return "Progressive Metal".to_string(),
        "post-hardcore" | "post hardcore" => return "Post-Hardcore".to_string(),
        "hip hop" | "hip-hop" | "hip-hop/rap" | "hip hop/rap" | "rap" | "gangsta rap"
        | "conscious hip hop" | "east coast hip hop" | "west coast hip hop" | "boom bap"
        | "southern hip hop" | "cloud rap" | "emo rap" => {
            return "Hip-Hop / Rap".to_string();
        }
        "trap" | "trap metal" | "drill" | "uk drill" => return "Trap / Rap".to_string(),
        "phonk" | "drift phonk" => return "Phonk".to_string(),
        "dubstep" | "riddim" | "brostep" | "melodic dubstep" => return "Dubstep".to_string(),
        "r&b" | "rnb" | "r&b/soul" | "contemporary r&b" => return "R&B".to_string(),
        "lo-fi" | "lofi" | "lo-fi hip hop" | "chillhop" => return "Lo-Fi".to_string(),
        "edm" | "electro house" | "big room" | "future bass" => return "EDM".to_string(),
        "synthwave" | "retrowave" | "darksynth" | "outrun" => return "Synthwave".to_string(),
        "house" | "deep house" | "tech house" | "progressive house" | "bass house" => {
            return "House".to_string();
        }
        "techno" | "hard techno" | "melodic techno" | "industrial techno" => {
            return "Techno".to_string();
        }
        "trance" | "psytrance" | "uplifting trance" => return "Trance".to_string(),
        _ => {}
    }

    trimmed
        .split_whitespace()
        .map(|word| {
            word.split('-')
                .map(|part| {
                    let mut chars = part.chars();
                    match chars.next() {
                        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str().to_lowercase()),
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join("-")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn title_case_genre(raw: &str) -> String {
    normalize_genre_label(raw)
}

pub fn is_valid_genre_tag(tag: &str) -> bool {
    let low = tag.trim().to_lowercase();
    if low.len() < 3 || low.len() > 32 {
        return matches!(low.as_str(), "dnb" | "d&b" | "r&b" | "edm" | "rap" | "pop" | "emo" | "ska" | "dub");
    }
    let blocked = [
        "seen live",
        "favorites",
        "favourite",
        "american",
        "british",
        "english",
        "canadian",
        "german",
        "swedish",
        "australian",
        "japanese",
        "dutch",
        "french",
        "russian",
        "polish",
        "norwegian",
        "finnish",
        "italian",
        "spanish",
        "brazilian",
        "belgian",
        "male vocalists",
        "female vocalists",
        "band",
        "music",
        "youtube",
        "youtube music",
        "yt music",
        "spotify",
        "apple music",
        "liked music",
        "official audio",
        "unknown",
        "general",
        "other",
        "all",
        "singer",
        "songwriter",
        "producer",
        "dj",
        "rapper",
        "vocalist",
        "2000s",
        "2010s",
        "2020s",
        "90s",
        "80s",
        "70s",
        "under 2000 listeners",
    ];
    !blocked.iter().any(|b| low == *b)
}

pub fn infer_genres_from_metadata(artist: &str, title: &str, album: &str) -> Vec<String> {
    let hay = format!(" {} {} {} ", artist.to_lowercase(), title.to_lowercase(), album.to_lowercase());
    let mut out: Vec<String> = Vec::new();

    // High-signal subgenre & scene label patterns
    let rules: &[(&[&str], &str)] = &[
        (&["hardstyle", "rawstyle", "euphoric hardstyle", "uptempo", "frenchcore", "q-dance", "dirty workz", "scantraxx", "defqon", "headhunterz", "sub zero project", "brennan heart", "wildstylez", "da tweekaz", "angerfist", "radical redemption", "warface", "d-block", "s-te-fan", "rebelion", "rooler", "sickmode"], "Hardstyle"),
        (&["drum & bass", "drum and bass", "drum n bass", " dnb ", "(dnb", "[dnb", " d&b ", "(d&b", "[d&b", "liquid dnb", "neurofunk", "jump up", "liquicity", "hospital records", "ukf drum", "sub focus", "dimension", "wilkinson", "pendulum", "chase & status", "netsky", "noisia", "hybrid minds", "camo & krooked", "andy c", "hedex", "bou ", "kanine", "friction"], "Drum & Bass"),
        (&["deathcore", "lorna shore", "whitechapel", "thy art is murder", "slaughter to prevail", "chelsea grin", "fit for an autopsy", "suicide silence", "shadow of intent", "brand of sacrifice", "carnifex", "spite ", "signs of the swarm", "infant annihilator", "emmure"], "Deathcore"),
        (&["death metal", "melodeath", "unique leader", "cannibal corpse", "death ", "morbid angel", "behemoth", "amon amarth", "in flames", "children of bodom", "arch enemy", "at the gates", "bolt thrower", "dying fetus", "nile ", "cattle decapitation", "blood incantation", "gojira", "opeth", "black dahlia murder"], "Death Metal"),
        (&["metalcore", "sumerian", "sharptone", "rise records", "arising empire", "dreambound", "unfd", "architects", "spiritbox", "bring me the horizon", "knocked loose", "currents", "polaris", "erra", "invent animate", "northlane", "veil of maya", "periphery", "august burns red", "killswitch engage", "parkway drive", "as i lay dying", "trivium", "wage war", "alpha wolf", "bad omens", "sleep token", "make them suffer", "ice nine kills", "counterparts", "structures", "after the burial", "born of osiris", "volumes", "monuments", "loathe"], "Metalcore"),
        (&["black metal", "mayhem", "burzum", "darkthrone", "emperor", "dimmu borgir", "immortal", "mgla", "deafheaven"], "Black Metal"),
        (&["thrash metal", "metallica", "megadeth", "slayer", "anthrax", "testament", "exodus", "kreator", "sepultura", "pantera"], "Thrash Metal"),
        (&["nu metal", "nu-metal", "slipknot", "korn", "deftones", "system of a down", "linkin park", "limp bizkit", "disturbed", "mudvayne", "static-x"], "Nu Metal"),
        (&["djent", "prog metal", "progressive metal", "meshuggah", "animals as leaders", "tesseract", "tool ", "dream theater", "between the buried"], "Progressive Metal"),
        (&["post-hardcore", "post hardcore", "dance gavin dance", "pierce the veil", "silverstein", "underøath", "underoath", "alexisonfire", "thrice", "saosin", "circasurvive"], "Post-Hardcore"),
        (&["phonk", "drift phonk", "kordhell", "ghostface playa", "dxrk"], "Phonk"),
        (&["hip-hop", "hip hop", " rap ", "(rap", "[rap", "freestyle", "cypher", "worldstar", "lyrical lemonade", "boom bap", "kendrick lamar", "j. cole", "eminem", "drake", "travis scott", "kanye west", "metro boomin", "21 savage", "future ", "playboi carti", "lil uzi", "denzel curry", "jid", "mf doom", "nas ", "tupac", "2pac", "notorious b.i.g", "wu-tang", "a$ap rocky", "tyler, the creator", "suicideboys", "$uicideboy$", "bones ", "freddie gibbs", "pusha t", "baby keem", "yeat", "ken carson", "don toliver", "lil wayne", "snoop dogg", "ice cube", "outkast", "mac miller", "nf ", "logic ", "joyner lucas", "joey bada$$", "run the jewels", "schoolboy q", "vince staples", "big k.r.i.t", "gang starr", "mos def", "black thought", "jay-z", "ludacris", "pharoahe monch", "griselda", "westside gunn", "benny the butcher", "conway the machine", "earl sweatshirt", "danny brown", "jpegmafia", "killer mike", "action bronson", "mobb deep", "a tribe called quest", "biggie", "nipsey hussle", "lil baby", "gunna", "young thug", "pop smoke", "juice wrld", "xxxtentacion", "ski mask", "cordae", "isaiah rashad", "ab-soul", "meek mill", "rick ross", "50 cent", "dr. dre", "cypress hill", "tech n9ne", "hopsin"], "Hip-Hop / Rap"),
        (&["dubstep", "riddim", "excision", "subtronics", "skrillex", "svdden death", "wooli", "illenium", "seven lions", "zeds dead", "virtual riot", "marauda"], "Dubstep"),
        (&["techno", "charlotte de witte", "amelie lens", "i hate models", "nico moreno", "sara landry", "anyma"], "Techno"),
        (&["trance", "psytrance", "armin van buuren", "tiesto", "above & beyond", "infected mushroom", "vini vici"], "Trance"),
        (&["house", "tech house", "deep house", "fred again", "dom dolla", "john summit", "fisher ", "disclosure", "kaytranada", "deadmau5"], "House"),
        (&["synthwave", "retrowave", "darksynth", "the midnight", "fm-84", "timecop1983", "kavinsky", "carpenter brut", "perturbator", "gunship"], "Synthwave"),
        (&["lo-fi", "lofi", "chillhop", "study beats"], "Lo-Fi"),
        (&["indie rock", "indie pop", "shoegaze", "dream pop", "beach house", "tame impala", "arctic monkeys", "the strokes", "mac demarco", "radiohead", "bon iver"], "Indie Rock"),
        (&["punk", "pop punk", "blink-182", "green day", "sum 41", "the story so far", "turnstile", "rise against"], "Punk"),
        (&["r&b", "rnb", "frank ocean", "the weeknd", "sza", "brent faiyaz", "daniel caesar"], "R&B"),
        (&["ambient", "neoclassical", "tycho", "olafur arnalds", "nils frahm", "aphex twin", "boards of canada"], "Ambient"),
    ];

    for (keywords, genre_label) in rules {
        if keywords.iter().any(|kw| hay.contains(kw))
            && !out.iter().any(|x| x.eq_ignore_ascii_case(genre_label)) {
                out.push((*genre_label).to_string());
                if out.len() >= 3 {
                    break;
                }
            }
    }
    out
}

fn fetch_itunes_track_genres(agent: &ureq::Agent, artist: &str, title: &str) -> Vec<String> {
    let clean_title = title
        .split('(').next().unwrap_or(title)
        .split('[').next().unwrap_or(title)
        .trim();
    let term = if !artist.is_empty() && !clean_title.is_empty() {
        format!("{artist} {clean_title}")
    } else if !artist.is_empty() {
        artist.to_string()
    } else {
        clean_title.to_string()
    };
    if term.trim().len() < 2 {
        return Vec::new();
    }
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=3",
        urlencoding::encode(term.trim())
    );
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    if let Ok(resp) = agent.get(&url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(results) = val.get("results").and_then(|v| v.as_array()) {
                for item in results {
                    if let Some(g) = item.get("primaryGenreName").and_then(|v| v.as_str()) {
                        let norm = normalize_genre_label(g);
                        if is_valid_genre_tag(&norm) {
                            let key = norm.to_lowercase();
                            if seen.insert(key) {
                                out.push(norm);
                                if out.len() >= 2 {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

pub fn resolve_track_genres(artist: &str, title: &str, album: &str) -> Vec<String> {
    let mut performing_artist = clean_artist_name(artist);
    if is_record_label_channel(&performing_artist) {
        if let Some(extracted) = extract_artist_from_title(title) {
            if !is_record_label_channel(&extracted) {
                performing_artist = extracted;
            }
        }
    }

    fn push_clean(out: &mut Vec<String>, seen: &mut HashSet<String>, g: String) {
        let norm = normalize_genre_label(&g);
        if norm.is_empty() || !is_valid_genre_tag(&norm) {
            return;
        }
        let key = norm.to_lowercase();
        if seen.insert(key) && out.len() < 3 {
            out.push(norm);
        }
    }

    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();

    // 1. High-precision subgenre inference from metadata / labels (instant & great for Hardstyle/DnB/Metalcore/Deathcore/Rap)
    for g in infer_genres_from_metadata(&performing_artist, title, album) {
        push_clean(&mut out, &mut seen, g);
    }
    if performing_artist != artist {
        for g in infer_genres_from_metadata(artist, title, album) {
            push_clean(&mut out, &mut seen, g);
        }
    }

    let agent = metadata_agent();

    // 2. MusicBrainz artist genres & community tags (best subgenre taxonomy on the web)
    if !performing_artist.is_empty() && !performing_artist.eq_ignore_ascii_case("YouTube Music") {
        let (_mbid, mb_genres, _aff) = fetch_musicbrainz_artist_meta(agent, &performing_artist);
        for g in mb_genres {
            push_clean(&mut out, &mut seen, g);
        }
    }

    // 3. Fast zero-key iTunes Search API fallback if still fewer than 2 genres
    if out.len() < 2 {
        for g in fetch_itunes_track_genres(agent, &performing_artist, title) {
            push_clean(&mut out, &mut seen, g);
        }
    }

    out
}

fn fetch_musicbrainz_artist_meta(
    agent: &ureq::Agent,
    clean_artist: &str,
) -> (String, Vec<String>, Vec<String>) {
    let query = format!("artist:\"{}\"", clean_artist.replace('"', ""));
    let search_url = format!(
        "https://musicbrainz.org/ws/2/artist/?query={}&fmt=json&limit=1",
        urlencoding::encode(&query)
    );

    let mut mbid = String::new();
    let mut genres: Vec<String> = Vec::new();
    let mut genre_seen: HashSet<String> = HashSet::new();
    let mut affiliated: Vec<String> = Vec::new();
    let mut aff_seen: HashSet<String> = HashSet::new();
    let seed_low = clean_artist.to_lowercase();

    let push_genre = |raw: &str, out: &mut Vec<String>, seen: &mut HashSet<String>| {
        if !is_valid_genre_tag(raw) {
            return;
        }
        let formatted = title_case_genre(raw);
        let key = formatted.to_lowercase();
        if !key.is_empty() && seen.insert(key) {
            out.push(formatted);
        }
    };

    if let Ok(resp) = agent.get(&search_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(first) = val.pointer("/artists/0") {
                if let Some(id) = first.get("id").and_then(|v| v.as_str()) {
                    mbid = id.trim().to_string();
                }
                if let Some(tags) = first.get("tags").and_then(|v| v.as_array()) {
                    let mut scored: Vec<(i64, String)> = tags
                        .iter()
                        .filter_map(|t| {
                            let name = t.get("name").and_then(|v| v.as_str())?.trim().to_string();
                            let count = t.get("count").and_then(|v| v.as_i64()).unwrap_or(0);
                            Some((count, name))
                        })
                        .collect();
                    scored.sort_by(|a, b| b.0.cmp(&a.0));
                    for (_, name) in scored.into_iter().take(6) {
                        push_genre(&name, &mut genres, &mut genre_seen);
                    }
                }
            }
        }
    }

    if !mbid.is_empty() {
        // Respect MusicBrainz 1 req/sec public API rate limit before second call
        std::thread::sleep(std::time::Duration::from_millis(1100));
        let rel_url = format!(
            "https://musicbrainz.org/ws/2/artist/{}?inc=artist-rels+tags+genres&fmt=json",
            urlencoding::encode(&mbid)
        );
        if let Ok(resp) = agent.get(&rel_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                for key in ["/genres", "/tags"] {
                    if let Some(arr) = val.pointer(key).and_then(|v| v.as_array()) {
                        let mut scored: Vec<(i64, String)> = arr
                            .iter()
                            .filter_map(|t| {
                                let name = t.get("name").and_then(|v| v.as_str())?.trim().to_string();
                                let count = t.get("count").and_then(|v| v.as_i64()).unwrap_or(0);
                                Some((count, name))
                            })
                            .collect();
                        scored.sort_by(|a, b| b.0.cmp(&a.0));
                        for (_, name) in scored.into_iter().take(8) {
                            push_genre(&name, &mut genres, &mut genre_seen);
                        }
                    }
                }

                if let Some(rels) = val.get("relations").and_then(|v| v.as_array()) {
                    for rel in rels {
                        let target_type = rel
                            .get("target-type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        if target_type != "artist" {
                            continue;
                        }
                        let rel_type = rel
                            .get("type")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_lowercase();
                        // Prioritize real musical affiliations: collaborations, member-of bands, side projects
                        let is_musical = rel_type.contains("member")
                            || rel_type.contains("collab")
                            || rel_type.contains("subgroup")
                            || rel_type.contains("supporting")
                            || rel_type.contains("founder")
                            || rel_type.contains("tribute");
                        if !is_musical {
                            continue;
                        }
                        if let Some(name) = rel
                            .pointer("/artist/name")
                            .and_then(|v| v.as_str())
                            .map(clean_artist_name)
                        {
                            let low = name.to_lowercase();
                            if !low.is_empty()
                                && low != seed_low
                                && !low.contains("various artists")
                                && aff_seen.insert(low)
                            {
                                affiliated.push(name);
                                if affiliated.len() >= 10 {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    genres.truncate(6);
    (mbid, genres, affiliated)
}

fn fetch_listenbrainz_similar_artists(agent: &ureq::Agent, mbid: &str) -> Vec<String> {
    if mbid.trim().is_empty() {
        return Vec::new();
    }
    let url = format!(
        "https://labs.api.listenbrainz.org/similar-artists/json?artist_mbids={}&algorithm=session_based_days_7500_session_300_contribution_5_threshold_10_limit_100_filter_True_skip_30",
        urlencoding::encode(mbid.trim())
    );
    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    if let Ok(resp) = agent.get(&url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.as_array() {
                for item in arr {
                    if let Some(name) = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(clean_artist_name)
                    {
                        let low = name.to_lowercase();
                        if !low.is_empty() && seen.insert(low) {
                            out.push(name);
                            if out.len() >= 14 {
                                break;
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

fn fetch_deezer_related_artists(agent: &ureq::Agent, clean_artist: &str) -> Vec<String> {
    let search_url = format!(
        "https://api.deezer.com/search/artist?q={}&limit=1",
        urlencoding::encode(clean_artist)
    );
    let mut deezer_id: Option<u64> = None;
    if let Ok(resp) = agent.get(&search_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            deezer_id = val.pointer("/data/0/id").and_then(|v| v.as_u64());
        }
    }
    let Some(id) = deezer_id else {
        return Vec::new();
    };
    let rel_url = format!("https://api.deezer.com/artist/{id}/related?limit=14");
    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let seed_low = clean_artist.to_lowercase();
    if let Ok(resp) = agent.get(&rel_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    if let Some(name) = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .map(clean_artist_name)
                    {
                        let low = name.to_lowercase();
                        if !low.is_empty() && low != seed_low && seen.insert(low) {
                            out.push(name);
                            if out.len() >= 14 {
                                break;
                            }
                        }
                    }
                }
            }
        }
    }
    out
}

fn track_matches_artist_name(tr: &TrackItem, target_artist: &str) -> bool {
    let target_low = target_artist.trim().to_lowercase();
    if target_low.is_empty() {
        return false;
    }
    let combined = format!("{} {}", tr.artist.to_lowercase(), tr.title.to_lowercase());
    if combined.contains(&target_low) {
        return true;
    }
    let tokens: Vec<&str> = target_low
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3 && !matches!(*w, "the" | "and" | "for" | "with" | "feat"))
        .collect();
    if tokens.is_empty() {
        return false;
    }
    let hits = tokens.iter().filter(|tok| combined.contains(**tok)).count();
    if tokens.len() == 1 {
        hits == 1
    } else {
        hits >= tokens.len().min(2)
    }
}

#[allow(dead_code)]
fn decode_basic_html_entities(input: &str) -> String {
    input
        .replace("&amp;", "&")
        .replace("&#039;", "'")
        .replace("&#39;", "'")
        .replace("&#x27;", "'")
        .replace("&apos;", "'")
        .replace("&quot;", "\"")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&nbsp;", " ")
}

/// Splits multi-artist collaboration strings ("A & B", "A feat. B", "A x B", "A, B")
/// into strictly deduplicated individual artist names while preserving band names
/// like "Echo & The Bunnymen" or "Above & Beyond".
pub fn split_artist_collaborators(raw: &str) -> Vec<String> {
    let base = clean_artist_name(raw);
    let low = base.to_lowercase();
    if base.len() < 2
        || matches!(
            low.as_str(),
            "youtube music"
                | "youtube"
                | "spotify"
                | "unknown"
                | "unknown artist"
                | "various"
                | "various artists"
                | "topic"
                | "official"
        )
    {
        return Vec::new();
    }

    const PRESERVED_AMP: &[&str] = &[
        "above & beyond",
        "simon & garfunkel",
        "hall & oates",
        "daryl hall & john oates",
        "florence + the machine",
        "florence & the machine",
        "mumford & sons",
        "chase & status",
        "the chainsmokers",
        "earth, wind & fire",
        "crosby, stills & nash",
        "crosby, stills, nash & young",
        "peter, paul and mary",
        "tom petty and the heartbreakers",
        "bruce springsteen & the e street band",
        "huey lewis and the news",
        "sly & the family stone",
        "bob marley & the wailers",
        "echo & the bunnymen",
        "siouxsie and the banshees",
        "martha and the vandellas",
        "kool & the gang",
        "kc and the sunshine band",
        "tears for fears",
        "kairo & the echoes",
    ];
    if PRESERVED_AMP.contains(&low.as_str())
        || low.contains(" & the ")
        || low.contains(" and the ")
    {
        return vec![base];
    }

    // Normalize common collaboration delimiters into a sentinel token
    let mut normalized = base.clone();
    for sep in [
        " featuring ",
        " Featuring ",
        " FEATURING ",
        " feat. ",
        " Feat. ",
        " FEAT. ",
        " feat ",
        " Feat ",
        " FEAT ",
        " ft. ",
        " Ft. ",
        " FT. ",
        " ft ",
        " Ft ",
        " FT ",
        " with ",
        " With ",
        " WITH ",
        " × ",
        " x ",
        " X ",
        " & ",
        ", ",
    ] {
        normalized = normalized.replace(sep, "\u{001F}");
    }

    let mut out: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    for part in normalized.split('\u{001F}') {
        let cleaned = clean_artist_name(part)
            .trim_matches(|c: char| matches!(c, '-' | '–' | '—' | ',' | ';' | '|'))
            .trim()
            .to_string();
        let pk = cleaned.to_lowercase();
        if cleaned.len() < 2
            || matches!(
                pk.as_str(),
                "youtube music"
                    | "youtube"
                    | "spotify"
                    | "unknown"
                    | "unknown artist"
                    | "various"
                    | "various artists"
                    | "topic"
                    | "official"
            )
        {
            continue;
        }
        if seen.insert(pk) {
            out.push(cleaned);
        }
    }

    if out.is_empty() {
        vec![base]
    } else {
        out
    }
}

/// Queries Last.fm `artist.getSimilar` for listener-overlap peer artists (zero YouTube quota).
fn fetch_lastfm_similar_artist_names(clean_artist: &str) -> Vec<String> {
    crate::lastfm::fetch_similar_artists_with_scores("", clean_artist, 20)
        .into_iter()
        .map(|(name, _score)| name)
        .collect()
}

/// Resolves real scene peers, band affiliations, and sub-genres from MusicBrainz,
/// Last.fm & ListenBrainz collaborative listener graphs, and Deezer related-artist graphs,
/// then verifies playable tracks & community playlists on YouTube with ZERO YouTube Data API quota.
pub fn fetch_artist_graph_zero_quota(seed_artist: &str) -> CachedArtistGraph {
    let clean_seed = clean_artist_name(seed_artist);
    if clean_seed.is_empty() || clean_seed.eq_ignore_ascii_case("YouTube Music") {
        return CachedArtistGraph::default();
    }

    let agent = metadata_agent();

    let ((mbid, genres, affiliated, lb_similar), dz_related, mm_similar) = std::thread::scope(|s| {
        let mb_handle = s.spawn(|| {
            let (mbid, genres, affiliated) = fetch_musicbrainz_artist_meta(agent, &clean_seed);
            let lb_similar = fetch_listenbrainz_similar_artists(agent, &mbid);
            (mbid, genres, affiliated, lb_similar)
        });
        let dz_handle = s.spawn(|| fetch_deezer_related_artists(agent, &clean_seed));
        let lfm_handle = s.spawn(|| fetch_lastfm_similar_artist_names(&clean_seed));
        (
            mb_handle.join().unwrap_or_default(),
            dz_handle.join().unwrap_or_default(),
            lfm_handle.join().unwrap_or_default(),
        )
    });

    let seed_low = clean_seed.to_lowercase();
    let mut score_map: HashMap<String, (String, i32, bool)> = HashMap::new();

    {
        let mut add_candidate = |name: &str, points: i32, is_affiliated: bool| {
            let clean = clean_artist_name(name);
            let low = clean.to_lowercase();
            if low.len() < 2
                || low == seed_low
                || low.contains("various artists")
                || low == "youtube music"
            {
                return;
            }
            let entry = score_map
                .entry(low)
                .or_insert_with(|| (clean, 0, is_affiliated));
            entry.1 += points;
            if is_affiliated {
                entry.2 = true;
            }
        };

        // Multi-source consensus weighting: artists appearing in 2+ graphs rise to the top
        for (idx, a) in mm_similar.iter().enumerate() {
            add_candidate(a, 19 - (idx as i32).min(12), false);
        }
        for (idx, a) in dz_related.iter().enumerate() {
            add_candidate(a, 18 - (idx as i32).min(12), false);
        }
        for (idx, a) in lb_similar.iter().enumerate() {
            add_candidate(a, 20 - (idx as i32).min(12), false);
        }
        for (idx, a) in affiliated.iter().enumerate() {
            add_candidate(a, 16 - (idx as i32).min(10), true);
        }
    }

    let mut ranked: Vec<(String, i32, bool)> = score_map.into_values().collect();
    ranked.sort_by(|a, b| b.1.cmp(&a.1));

    let primary_genre = genres.first().cloned().unwrap_or_default();
    let seed_family = genres
        .iter()
        .find_map(|g| genre_family_for_label(g))
        .or_else(|| {
            infer_genres_from_metadata(&clean_seed, "", "")
                .into_iter()
                .find_map(|g| genre_family_for_label(&g))
        })
        .unwrap_or("");

    // Verify top peer & affiliated artists exist as real playable tracks on YouTube
    // using ZERO YouTube Data API search quota (public YouTube search parser only).
    let mut verified_tracks: Vec<TrackItem> = Vec::new();
    let mut seen_vids: HashSet<String> = HashSet::new();
    let mut seen_track_sig: HashSet<String> = HashSet::new();
    let mut verified_peers: Vec<String> = Vec::new();
    let mut unverified_peers: Vec<String> = Vec::new();

    for (peer_name, _score, is_aff) in ranked.iter().take(16) {
        // Reject cross-genre feature bleed when we know both seed & peer belong to conflicting genre families
        if !seed_family.is_empty() {
            let peer_fams = detect_track_genre_families(peer_name, "", "", "");
            if !peer_fams.is_empty() && !peer_fams.contains(&seed_family) {
                continue;
            }
        }
        if verified_peers.len() < 5 && verified_tracks.len() < 10 {
            let query = if !primary_genre.is_empty() {
                format!("{peer_name} {primary_genre} official audio")
            } else {
                format!("{peer_name} official audio")
            };
            let found = search_tracks_zero_quota(&query, 5);
            let mut matched_for_peer = 0usize;
            for mut tr in found {
                let vid = tr.video_id.trim().to_string();
                if vid.len() != 11 || !track_matches_artist_name(&tr, peer_name) {
                    continue;
                }
                if is_junk_discovery_title(&tr.title, false) {
                    continue;
                }
                if tr.duration_sec > 720 || (tr.duration_sec > 0 && tr.duration_sec < 45) {
                    continue;
                }
                let sig = format!(
                    "{}::{}",
                    tr.title.trim().to_lowercase(),
                    clean_artist_name(&tr.artist).to_lowercase()
                );
                if !seen_vids.insert(vid) || !seen_track_sig.insert(sig) {
                    continue;
                }
                tr.album = if *is_aff {
                    format!("Affiliated with {clean_seed}")
                } else {
                    format!("Similar to {clean_seed}")
                };
                if !primary_genre.is_empty() {
                    tr.genre = primary_genre.clone();
                }
                verified_tracks.push(tr);
                matched_for_peer += 1;
                if matched_for_peer >= 2 || verified_tracks.len() >= 10 {
                    break;
                }
            }
            if matched_for_peer > 0 {
                verified_peers.push(peer_name.clone());
            } else {
                unverified_peers.push(peer_name.clone());
            }
        } else {
            unverified_peers.push(peer_name.clone());
        }
    }

    let mut related_artists: Vec<String> = Vec::new();
    let mut seen_rel: HashSet<String> = HashSet::new();
    for p in verified_peers.into_iter().chain(unverified_peers) {
        let pk = clean_artist_name(&p).to_lowercase();
        if pk.is_empty() || pk == seed_low || !seen_rel.insert(pk) {
            continue;
        }
        related_artists.push(p);
        if related_artists.len() >= 14 {
            break;
        }
    }

    // Zero-quota YouTube community playlist discovery seeded by verified peer artists + genre
    let mut community_playlists: Vec<CachedCommunityPlaylist> = Vec::new();
    let mut seen_pl: HashSet<String> = HashSet::new();
    let mut seen_pl_sig: HashSet<String> = HashSet::new();
    let pl_query = if let Some(top_peer) = related_artists.first() {
        if !primary_genre.is_empty() {
            format!("{clean_seed} {top_peer} {primary_genre} playlist mix")
        } else {
            format!("{clean_seed} {top_peer} playlist mix")
        }
    } else if !primary_genre.is_empty() {
        format!("{clean_seed} {primary_genre} playlist mix")
    } else {
        format!("{clean_seed} similar artists playlist mix")
    };

    if let Ok(res) = search_music_ranked_zero_quota(&pl_query) {
        for pl in res.playlists.into_iter().take(6) {
            let pid = pl.playlist_id.trim().to_string();
            let psig = format!(
                "{}::{}",
                pl.title.trim().to_lowercase(),
                pl.channel.trim().to_lowercase()
            );
            if !pid.is_empty() && seen_pl.insert(pid.clone()) && seen_pl_sig.insert(psig) {
                community_playlists.push(CachedCommunityPlaylist {
                    id: pid,
                    title: pl.title,
                    channel: pl.channel,
                    thumbnail_url: pl.thumbnail_url,
                    seed_label: if let Some(peer) = related_artists.first() {
                        format!("{clean_seed} • {peer}")
                    } else {
                        clean_seed.clone()
                    },
                });
                if community_playlists.len() >= 4 {
                    break;
                }
            }
        }
    }

    CachedArtistGraph {
        artist: clean_seed,
        mbid,
        genres,
        related_artists,
        affiliated_artists: affiliated,
        youtube_verified_tracks: verified_tracks,
        community_playlists,
        updated_at: now_unix_secs(),
    }
}

pub fn fetch_vibe_radio_tracks_with_peers(
    artist: &str,
    title: &str,
    mood_context: &str,
    peer_artists: &[String],
    exclude_ids: &HashSet<String>,
    max_items: usize,
) -> Vec<TrackItem> {
    let mut out: Vec<TrackItem> = Vec::new();
    let mut seen: HashSet<String> = exclude_ids.clone();
    let mut artist_counts: HashMap<String, usize> = HashMap::new();
    let clean_seed = clean_artist_name(artist);
    let clean_mood = mood_context.trim();
    let target_family = genre_family_for_label(clean_mood)
        .or_else(|| {
            infer_genres_from_metadata(&clean_seed, title, "")
                .into_iter()
                .find_map(|g| genre_family_for_label(&g))
        })
        .unwrap_or("");
    let allow_podcast = target_family == "podcast";

    // First pull verified tracks directly from genre-compatible peer artists (zero YouTube API quota!)
    for peer in peer_artists.iter().take(6) {
        if out.len() >= max_items {
            break;
        }
        if !target_family.is_empty() {
            let pfams = detect_track_genre_families(peer, "", "", "");
            if !pfams.is_empty() && !pfams.contains(&target_family) {
                continue;
            }
        }
        let q = if !clean_mood.is_empty() {
            format!("{peer} {clean_mood} official audio")
        } else {
            format!("{peer} official audio")
        };
        let found = search_tracks_zero_quota(&q, 4);
        for mut tr in found {
            let vid = tr.video_id.trim().to_string();
            if vid.len() != 11 || !seen.insert(vid) {
                continue;
            }
            if track_coherence_score(&tr, target_family, None, allow_podcast).is_none() {
                continue;
            }
            let art_key = clean_artist_name(&tr.artist).to_lowercase();
            if !art_key.is_empty() {
                let cnt = artist_counts.entry(art_key).or_insert(0);
                if *cnt >= 2 {
                    continue;
                }
                *cnt += 1;
            }
            tr.album = if !clean_mood.is_empty() {
                format!("Discover Radio • {clean_mood}")
            } else if !clean_seed.is_empty() {
                format!("Scene Radio • {clean_seed}")
            } else {
                "Scene Radio".to_string()
            };
            if !clean_mood.is_empty() && tr.genre.trim().is_empty() {
                tr.genre = clean_mood.to_string();
            }
            out.push(tr);
            if out.len() >= max_items {
                break;
            }
        }
    }

    if out.len() < max_items {
        let extra = fetch_vibe_radio_tracks(
            artist,
            title,
            mood_context,
            &seen,
            max_items.saturating_sub(out.len()),
        );
        out.extend(extra);
    }
    out
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistInfo {
    pub name: String,
    pub summary: String,
    pub full_extract: String,
    pub image_url: String,
    pub wikipedia_url: String,
    pub artist_type: String,
    pub country: String,
    pub active_years: String,
    pub disambiguation: String,
    pub genres: Vec<String>,
    pub related_artists: Vec<String>,
    pub affiliated_artists: Vec<String>,
    pub source_label: String,
    #[serde(default)]
    pub uploaded_by_label: String,
    #[serde(default)]
    pub official_verified: bool,
    #[serde(default)]
    pub top_tracks: Vec<String>,
    #[serde(default)]
    pub top_track_items: Vec<ArtistTopTrackItem>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ArtistTopTrackItem {
    pub title: String,
    #[serde(default)]
    pub album: String,
    #[serde(default)]
    pub artwork_url: String,
}

fn looks_like_music_wiki(text: &str) -> bool {
    let low = text.to_lowercase();
    let cues = [
        "band",
        "musician",
        "singer",
        "rapper",
        "songwriter",
        "composer",
        "producer",
        "disc jockey",
        "dj",
        "studio album",
        "album",
        "musical",
        "rock",
        "pop",
        "hip hop",
        "metal",
        "metalcore",
        "electronic",
        "synth",
        "indie",
        "folk",
        "jazz",
        "vocalist",
        "guitarist",
        "duo",
        "trio",
        "quartet",
        "orchestra",
        "discography",
    ];
    cues.iter().any(|c| low.contains(c))
}

fn looks_like_label_only_wiki(desc: &str, extract: &str) -> bool {
    let low = format!("{desc} {extract}").to_lowercase();
    let label_cues = [
        "record label",
        "independent label",
        "music label",
        "recording company",
        "music publisher",
        "entertainment company",
        "youtube channel",
    ];
    let artist_cues = [
        "is an american rock band",
        "is an american metal",
        "is a british band",
        "is a singer",
        "is a musician",
        "is a rapper",
        "musical duo",
        "music project",
    ];
    label_cues.iter().any(|c| low.contains(c)) && !artist_cues.iter().any(|a| low.contains(a))
}

fn fetch_wikipedia_page_details(agent: &ureq::Agent, title: &str) -> Option<(String, String, String, String, String, bool)> {
    let enc_title = urlencoding::encode(title);
    let url = format!(
        "https://en.wikipedia.org/w/api.php?action=query&prop=extracts|pageimages|description|info&inprop=url&exintro=1&explaintext=1&pithumbsize=640&redirects=1&titles={enc_title}&format=json"
    );
    let resp = agent.get(&url).call().ok()?;
    let val: serde_json::Value = resp.into_json().ok()?;
    let pages = val.get("query")?.get("pages")?.as_object()?;
    for (pid, page) in pages {
        if pid == "-1" || page.get("missing").is_some() {
            continue;
        }
        let resolved_title = page.get("title").and_then(|v| v.as_str()).unwrap_or(title).to_string();
        let extract = page.get("extract").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let desc = page.get("description").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let fullurl = page
            .get("fullurl")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| format!("https://en.wikipedia.org/wiki/{}", urlencoding::encode(&resolved_title.replace(' ', "_"))));
        let thumb = page
            .get("thumbnail")
            .and_then(|t| t.get("source"))
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string();
        let is_disambig = desc.to_lowercase().contains("disambiguation")
            || extract.to_lowercase().contains("may refer to:");
        if !extract.is_empty() {
            return Some((resolved_title, desc, extract, thumb, fullurl, is_disambig));
        }
    }
    None
}

fn fetch_artist_info_core(
    agent: &ureq::Agent,
    display_name: &str,
    cached_graph: Option<&CachedArtistGraph>,
    uploaded_by_label: String,
) -> (ArtistInfo, bool) {
    let mut summary = String::new();
    let mut full_extract = String::new();
    let mut image_url = String::new();
    let mut wikipedia_url = String::new();
    let mut disambiguation = String::new();
    let mut source_parts: Vec<&str> = Vec::new();
    let mut wiki_is_label_only = false;

    // 1. Try direct Wikipedia lookups with music-aware disambiguation
    let mut candidate_titles: Vec<String> = vec![
        format!("{display_name} (band)"),
        format!("{display_name} (musician)"),
        format!("{display_name} (singer)"),
        display_name.to_string(),
    ];

    let search_q = format!("\"{display_name}\" musician OR band OR singer OR rapper");
    let search_url = format!(
        "https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srlimit=4&format=json",
        urlencoding::encode(&search_q)
    );
    if let Ok(resp) = agent.get(&search_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("query").and_then(|q| q.get("search")).and_then(|s| s.as_array()) {
                for item in arr {
                    if let Some(t) = item.get("title").and_then(|v| v.as_str()) {
                        let t_low = t.to_lowercase();
                        let n_low = display_name.to_lowercase();
                        if (t_low == n_low || t_low.starts_with(&format!("{n_low} (")))
                            && !candidate_titles.iter().any(|x| x.eq_ignore_ascii_case(t)) {
                                candidate_titles.insert(0, t.to_string());
                            }
                    }
                }
            }
        }
    }

    let mut fallback_wiki: Option<(String, String, String, String)> = None;
    for title in &candidate_titles {
        if let Some((_rt, desc, extract, thumb, url, is_disambig)) = fetch_wikipedia_page_details(agent, title) {
            if is_disambig {
                continue;
            }
            let combined = format!("{desc} {extract}");
            if looks_like_music_wiki(&combined) && !looks_like_label_only_wiki(&desc, &extract) {
                full_extract = extract.clone();
                summary = extract.split('\n').next().unwrap_or(&extract).trim().to_string();
                image_url = thumb;
                wikipedia_url = url;
                if !desc.is_empty() {
                    disambiguation = desc;
                }
                source_parts.push("Wikipedia");
                break;
            } else if fallback_wiki.is_none() {
                fallback_wiki = Some((desc, extract, thumb, url));
            }
        }
    }

    if full_extract.is_empty() {
        if let Some((desc, extract, thumb, url)) = fallback_wiki {
            wiki_is_label_only = looks_like_label_only_wiki(&desc, &extract);
            full_extract = extract.clone();
            summary = extract.split('\n').next().unwrap_or(&extract).trim().to_string();
            image_url = thumb;
            wikipedia_url = url;
            if !desc.is_empty() {
                disambiguation = desc;
            }
            source_parts.push("Wikipedia");
        }
    }

    // 2. Enrich with MusicBrainz structured artist metadata (origin, active years, type, tags)
    let mut artist_type = String::new();
    let mut country = String::new();
    let mut active_years = String::new();
    let mut genres: Vec<String> = Vec::new();
    let mut genre_seen: HashSet<String> = HashSet::new();
    let mut mb_verified = false;
    let mut mbid = String::new();

    let mb_query = format!("artist:\"{}\"", display_name.replace('"', ""));
    let mb_url = format!(
        "https://musicbrainz.org/ws/2/artist/?query={}&fmt=json&limit=1",
        urlencoding::encode(&mb_query)
    );
    if let Ok(resp) = agent.get(&mb_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(first) = val.get("artists").and_then(|a| a.as_array()).and_then(|a| a.first()) {
                let score = first.get("score").and_then(|v| v.as_u64()).unwrap_or(0);
                if score >= 80 {
                    mb_verified = score >= 85;
                    source_parts.push("MusicBrainz");
                    if let Some(id_str) = first.get("id").and_then(|v| v.as_str()) {
                        mbid = id_str.trim().to_string();
                    }
                    if let Some(t) = first.get("type").and_then(|v| v.as_str()) {
                        artist_type = t.to_string();
                    }
                    let area_name = first
                        .get("begin-area")
                        .and_then(|a| a.get("name"))
                        .and_then(|v| v.as_str())
                        .or_else(|| first.get("area").and_then(|a| a.get("name")).and_then(|v| v.as_str()))
                        .unwrap_or("");
                    let cc = first.get("country").and_then(|v| v.as_str()).unwrap_or("");
                    country = match (area_name.is_empty(), cc.is_empty()) {
                        (false, false) if !area_name.eq_ignore_ascii_case(cc) => format!("{area_name}, {cc}"),
                        (false, _) => area_name.to_string(),
                        (true, false) => cc.to_string(),
                        _ => String::new(),
                    };
                    if let Some(ls) = first.get("life-span") {
                        let begin = ls.get("begin").and_then(|v| v.as_str()).unwrap_or("").chars().take(4).collect::<String>();
                        let end = ls.get("end").and_then(|v| v.as_str()).unwrap_or("").chars().take(4).collect::<String>();
                        let ended = ls.get("ended").and_then(|v| v.as_bool()).unwrap_or(false);
                        if !begin.is_empty() {
                            active_years = if !end.is_empty() {
                                format!("{begin} – {end}")
                            } else if ended {
                                begin
                            } else {
                                format!("{begin} – Present")
                            };
                        }
                    }
                    if disambiguation.is_empty() {
                        if let Some(d) = first.get("disambiguation").and_then(|v| v.as_str()) {
                            disambiguation = d.trim().to_string();
                        }
                    }
                    if let Some(tags) = first.get("tags").and_then(|v| v.as_array()) {
                        let mut sorted: Vec<(i64, String)> = tags
                            .iter()
                            .filter_map(|t| {
                                let name = t.get("name")?.as_str()?.trim();
                                let cnt = t.get("count").and_then(|c| c.as_i64()).unwrap_or(0);
                                if is_valid_genre_tag(name) {
                                    Some((cnt, title_case_genre(name)))
                                } else {
                                    None
                                }
                            })
                            .collect();
                        sorted.sort_by(|a, b| b.0.cmp(&a.0));
                        for (_cnt, g) in sorted.into_iter().take(6) {
                            let k = g.to_lowercase();
                            if genre_seen.insert(k) {
                                genres.push(g);
                            }
                        }
                    }
                }
            }
        }
    }

    // 2b. Enrich with iTunes album artwork & top tracks (plus Deezer & Cover Art Archive hero fallbacks)
    fn norm_artist_key(s: &str) -> String {
        let low = s.to_lowercase().replace('&', " and ");
        let mut out = String::with_capacity(low.len());
        let mut prev_space = true;
        for ch in low.chars() {
            if ch.is_ascii_alphanumeric() {
                out.push(ch);
                prev_space = false;
            } else if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        }
        out.trim().to_string()
    }
    fn same_artist_name(cand: &str, target_norm: &str, target_no_the: &str) -> bool {
        let c = norm_artist_key(cand);
        if c.is_empty() {
            return false;
        }
        let c_no_the = c.strip_prefix("the ").unwrap_or(&c);
        c == target_norm || (target_no_the.len() >= 3 && c_no_the == target_no_the)
    }
    fn upgrade_itunes_cover(raw: &str) -> String {
        let u = raw.trim();
        if !u.starts_with("https://") || !u.contains("mzstatic.com/") {
            return String::new();
        }
        if let Some(pos) = u.rfind('/') {
            let tail = &u[pos + 1..];
            if tail.contains("bb.") {
                return format!("{}/600x600bb.jpg", &u[..pos]);
            }
        }
        u.to_string()
    }

    let target_norm = norm_artist_key(display_name);
    let target_no_the = target_norm.strip_prefix("the ").unwrap_or(&target_norm).to_string();
    let mut top_track_items: Vec<ArtistTopTrackItem> = Vec::new();
    let mut seen_track_keys: HashSet<String> = HashSet::new();
    let mut first_album_art = String::new();

    let it_song_url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=20",
        urlencoding::encode(display_name)
    );
    if let Ok(resp) = agent.get(&it_song_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(rows) = val.get("results").and_then(|r| r.as_array()) {
                for item in rows {
                    let a_name = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
                    if !same_artist_name(a_name, &target_norm, &target_no_the) {
                        continue;
                    }
                    let t_name = item.get("trackName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if t_name.is_empty() {
                        continue;
                    }
                    let alb_name = item.get("collectionName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let raw_art = item
                        .get("artworkUrl100")
                        .or_else(|| item.get("artworkUrl60"))
                        .and_then(|v| v.as_str())
                        .unwrap_or("");
                    let art = upgrade_itunes_cover(raw_art);
                    if first_album_art.is_empty() && !art.is_empty() {
                        first_album_art = art.clone();
                    }
                    if let Some(g) = item.get("primaryGenreName").and_then(|v| v.as_str()) {
                        let g_clean = g.trim();
                        if !g_clean.is_empty() && genre_seen.insert(g_clean.to_lowercase()) && genres.len() < 6 {
                            genres.push(g_clean.to_string());
                        }
                    }
                    let tk = t_name.to_lowercase();
                    if seen_track_keys.insert(tk) && top_track_items.len() < 8 {
                        top_track_items.push(ArtistTopTrackItem {
                            title: t_name.to_string(),
                            album: alb_name.to_string(),
                            artwork_url: art,
                        });
                    }
                }
            }
        }
    }

    if first_album_art.is_empty() {
        let it_alb_url = format!(
            "https://itunes.apple.com/search?term={}&entity=album&limit=10",
            urlencoding::encode(display_name)
        );
        if let Ok(resp) = agent.get(&it_alb_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(rows) = val.get("results").and_then(|r| r.as_array()) {
                    for item in rows {
                        let a_name = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
                        if !same_artist_name(a_name, &target_norm, &target_no_the) {
                            continue;
                        }
                        let raw_art = item
                            .get("artworkUrl100")
                            .or_else(|| item.get("artworkUrl60"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("");
                        let art = upgrade_itunes_cover(raw_art);
                        if !art.is_empty() {
                            first_album_art = art;
                            break;
                        }
                    }
                }
            }
        }
    }

    if image_url.is_empty() {
        // Try Deezer artist portrait first, then verified iTunes album art, then Cover Art Archive
        let dz_url = format!(
            "https://api.deezer.com/search/artist?q={}&limit=4",
            urlencoding::encode(display_name)
        );
        if let Ok(resp) = agent.get(&dz_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(rows) = val.get("data").and_then(|d| d.as_array()) {
                    for item in rows {
                        let a_name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
                        if !same_artist_name(a_name, &target_norm, &target_no_the) {
                            continue;
                        }
                        let pic = item
                            .get("picture_xl")
                            .or_else(|| item.get("picture_big"))
                            .or_else(|| item.get("picture_medium"))
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .trim();
                        if pic.starts_with("https://") && !pic.contains("/images/artist//") {
                            image_url = pic.to_string();
                            break;
                        }
                    }
                }
            }
        }
    }
    if image_url.is_empty() && !first_album_art.is_empty() {
        image_url = first_album_art.clone();
    }
    if image_url.is_empty() && !mbid.is_empty() {
        let rg_url = format!(
            "https://musicbrainz.org/ws/2/release-group?artist={}&fmt=json&limit=6",
            urlencoding::encode(&mbid)
        );
        if let Ok(resp) = agent.get(&rg_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(rgs) = val.get("release-groups").and_then(|r| r.as_array()) {
                    for rg in rgs.iter().take(4) {
                        let Some(rgid) = rg.get("id").and_then(|v| v.as_str()) else {
                            continue;
                        };
                        let caa_url = format!("https://coverartarchive.org/release-group/{rgid}");
                        if let Ok(c_resp) = agent.get(&caa_url).call() {
                            if let Ok(c_val) = c_resp.into_json::<serde_json::Value>() {
                                if let Some(imgs) = c_val.get("images").and_then(|i| i.as_array()) {
                                    let chosen = imgs
                                        .iter()
                                        .find(|i| i.get("front").and_then(|f| f.as_bool()).unwrap_or(false))
                                        .or_else(|| imgs.first());
                                    if let Some(img) = chosen {
                                        let raw_u = img
                                            .get("thumbnails")
                                            .and_then(|t| t.get("500").or_else(|| t.get("large")).or_else(|| t.get("250")))
                                            .or_else(|| img.get("image"))
                                            .and_then(|v| v.as_str())
                                            .unwrap_or("")
                                            .trim();
                                        if !raw_u.is_empty() {
                                            image_url = raw_u.replace("http://", "https://");
                                            break;
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if !top_track_items.is_empty() && !source_parts.contains(&"Apple Music") {
        source_parts.push("Apple Music");
    }
    let top_tracks: Vec<String> = top_track_items.iter().map(|t| t.title.clone()).collect();

    // 3. Merge cached FREQ Artist Scene Graph peers & genres
    let mut related_artists: Vec<String> = Vec::new();
    let mut affiliated_artists: Vec<String> = Vec::new();
    if let Some(graph) = cached_graph {
        for g in &graph.genres {
            let k = g.to_lowercase();
            if genre_seen.insert(k) && genres.len() < 8 {
                genres.push(g.clone());
            }
        }
        related_artists = graph.related_artists.iter().take(10).cloned().collect();
        affiliated_artists = graph.affiliated_artists.iter().take(8).cloned().collect();
    }

    let source_label = if source_parts.is_empty() {
        "FREQ Library".to_string()
    } else {
        source_parts.join(" · ")
    };

    let official_verified = mb_verified || (!wikipedia_url.is_empty() && !full_extract.is_empty() && !wiki_is_label_only);

    (
        ArtistInfo {
            name: display_name.to_string(),
            summary,
            full_extract,
            image_url,
            wikipedia_url,
            artist_type,
            country,
            active_years,
            disambiguation,
            genres,
            related_artists,
            affiliated_artists,
            source_label,
            uploaded_by_label,
            official_verified,
            top_tracks,
            top_track_items,
        },
        wiki_is_label_only,
    )
}

pub fn fetch_artist_info(
    artist_name: &str,
    track_title: Option<&str>,
    cached_graph: Option<&CachedArtistGraph>,
) -> ArtistInfo {
    let raw_title = track_title.unwrap_or("").trim();
    let (resolved_name, detected_label) = resolve_track_artist(artist_name, raw_title);
    let display_name = if resolved_name.is_empty() {
        artist_name.trim().to_string()
    } else {
        resolved_name
    };

    let agent = metadata_agent();

    let (info, wiki_is_label_only) = fetch_artist_info_core(
        agent,
        &display_name,
        cached_graph,
        detected_label.clone().unwrap_or_default(),
    );

    // Fallback: if the channel wasn't in our static label list, yet Wikipedia/MusicBrainz
    // returned a record-label page or no artist match, extract the true performing artist
    // from "Artist - Song Title" and look up the real artist instead!
    if detected_label.is_none() && !raw_title.is_empty() && (wiki_is_label_only || !info.official_verified) {
        if let Some(extracted) = extract_artist_from_title(raw_title) {
            if !extracted.eq_ignore_ascii_case(&display_name) {
                let (alt_info, _alt_label_only) =
                    fetch_artist_info_core(agent, &extracted, cached_graph, display_name.clone());
                if alt_info.official_verified || !alt_info.full_extract.is_empty() {
                    return alt_info;
                }
            }
        }
    }

    info
}

// ============================================================================
// SPOTIFY OAUTH 2.0 PKCE (IN DEVELOPMENT) — ZERO CLIENT SECRET REQUIRED
// ============================================================================

pub const SPOTIFY_LOOPBACK_REDIRECT_URI: &str = "http://127.0.0.1:43822/callback";

#[derive(Debug, Clone)]
pub struct SpotifyLibrarySummary {
    pub display_name: String,
    pub user_id: String,
    pub email: String,
    pub product: String,
    pub playlists_count: usize,
    pub saved_tracks_count: usize,
}

#[derive(Debug, Clone)]
pub struct SpotifyAuthResult {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: u64,
    pub summary: SpotifyLibrarySummary,
}

#[derive(Deserialize)]
struct SpotifyTokenResponse {
    access_token: String,
    refresh_token: Option<String>,
    expires_in: Option<u64>,
}

#[derive(Deserialize)]
struct SpotifyMeResponse {
    id: Option<String>,
    display_name: Option<String>,
    email: Option<String>,
    product: Option<String>,
}

#[derive(Deserialize)]
struct SpotifyPagedTotal {
    total: Option<usize>,
}

fn fill_os_random_bytes(buf: &mut [u8]) {
    let mut filled = false;

    #[cfg(windows)]
    {
        #[link(name = "bcrypt")]
        extern "system" {
            fn BCryptGenRandom(
                h_algorithm: *mut std::ffi::c_void,
                pb_buffer: *mut u8,
                cb_buffer: u32,
                dw_flags: u32,
            ) -> i32;
        }
        const BCRYPT_USE_SYSTEM_PREFERRED_RNG: u32 = 0x0000_0002;
        let status = unsafe {
            BCryptGenRandom(
                std::ptr::null_mut(),
                buf.as_mut_ptr(),
                buf.len() as u32,
                BCRYPT_USE_SYSTEM_PREFERRED_RNG,
            )
        };
        if status == 0 {
            filled = true;
        }
    }

    #[cfg(unix)]
    {
        use std::io::Read;
        if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
            if f.read_exact(buf).is_ok() {
                filled = true;
            }
        }
    }

    if !filled {
        use std::collections::hash_map::RandomState;
        use std::hash::{BuildHasher, Hasher};
        for (idx, chunk) in buf.chunks_mut(8).enumerate() {
            let mut h = RandomState::new().build_hasher();
            h.write_u64(now_unix_secs());
            h.write_u32(std::process::id());
            h.write_usize(idx);
            let val = h.finish().to_le_bytes();
            for (dst, src) in chunk.iter_mut().zip(val.iter()) {
                *dst = *src;
            }
        }
    }
}

fn sha256_bytes(data: &[u8]) -> [u8; 32] {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
        0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
        0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
        0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
        0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
        0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
        0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
        0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
    ];

    let bit_len = (data.len() as u64) * 8;
    let mut msg = data.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.as_chunks::<64>().0 {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        h[0] = h[0].wrapping_add(a);
        h[1] = h[1].wrapping_add(b);
        h[2] = h[2].wrapping_add(c);
        h[3] = h[3].wrapping_add(d);
        h[4] = h[4].wrapping_add(e);
        h[5] = h[5].wrapping_add(f);
        h[6] = h[6].wrapping_add(g);
        h[7] = h[7].wrapping_add(hh);
    }

    let mut out = [0u8; 32];
    for (i, word) in h.iter().enumerate() {
        out[i * 4..i * 4 + 4].copy_from_slice(&word.to_be_bytes());
    }
    out
}

fn base64url_no_pad(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    let mut out = String::with_capacity((bytes.len() * 4).div_ceil(3));
    let mut i = 0;
    while i < bytes.len() {
        let b0 = bytes[i];
        let b1 = if i + 1 < bytes.len() { bytes[i + 1] } else { 0 };
        let b2 = if i + 2 < bytes.len() { bytes[i + 2] } else { 0 };
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 0x03) << 4) | (b1 >> 4)) as usize] as char);
        if i + 1 < bytes.len() {
            out.push(TABLE[(((b1 & 0x0f) << 2) | (b2 >> 6)) as usize] as char);
        }
        if i + 2 < bytes.len() {
            out.push(TABLE[(b2 & 0x3f) as usize] as char);
        }
        i += 3;
    }
    out
}

fn hex_encode(bytes: &[u8]) -> String {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    let mut out = String::with_capacity(bytes.len() * 2);
    for &b in bytes {
        out.push(HEX[(b >> 4) as usize] as char);
        out.push(HEX[(b & 0x0f) as usize] as char);
    }
    out
}

pub fn fetch_spotify_profile_and_counts(access_token: &str) -> Result<SpotifyLibrarySummary, String> {
    let agent = http_agent();
    let auth_header = format!("Bearer {access_token}");

    let me: SpotifyMeResponse = agent
        .get("https://api.spotify.com/v1/me")
        .set("Authorization", &auth_header)
        .call()
        .map_err(|e| format_ureq_err("Spotify profile error", e))?
        .into_json()
        .map_err(|e| format!("Invalid Spotify profile JSON: {e}"))?;

    let playlists_count = agent
        .get("https://api.spotify.com/v1/me/playlists?limit=1")
        .set("Authorization", &auth_header)
        .call()
        .ok()
        .and_then(|r| r.into_json::<SpotifyPagedTotal>().ok())
        .and_then(|p| p.total)
        .unwrap_or(0);

    let saved_tracks_count = agent
        .get("https://api.spotify.com/v1/me/tracks?limit=1")
        .set("Authorization", &auth_header)
        .call()
        .ok()
        .and_then(|r| r.into_json::<SpotifyPagedTotal>().ok())
        .and_then(|p| p.total)
        .unwrap_or(0);

    let user_id = me.id.unwrap_or_default();
    let display_name = me
        .display_name
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| {
            if !user_id.trim().is_empty() {
                user_id.clone()
            } else {
                "Spotify User".to_string()
            }
        });

    Ok(SpotifyLibrarySummary {
        display_name,
        user_id,
        email: me.email.unwrap_or_default(),
        product: me.product.unwrap_or_else(|| "free".to_string()),
        playlists_count,
        saved_tracks_count,
    })
}

pub fn refresh_spotify_access_token(
    client_id: &str,
    refresh_token: &str,
) -> Result<(String, String, u64), String> {
    let agent = http_agent();
    let parsed: SpotifyTokenResponse = agent
        .post("https://accounts.spotify.com/api/token")
        .send_form(&[
            ("grant_type", "refresh_token"),
            ("refresh_token", refresh_token),
            ("client_id", client_id),
        ])
        .map_err(|e| format_ureq_err("Spotify token refresh error", e))?
        .into_json()
        .map_err(|e| format!("Invalid Spotify refresh JSON: {e}"))?;

    if parsed.access_token.trim().is_empty() {
        return Err("Spotify token refresh returned an empty access token".to_string());
    }
    Ok((
        parsed.access_token,
        parsed.refresh_token.unwrap_or_else(|| refresh_token.to_string()),
        parsed.expires_in.unwrap_or(3600),
    ))
}

pub fn run_spotify_oauth_pkce_flow(
    client_id: String,
    include_email: bool,
) -> Result<SpotifyAuthResult, String> {
    let clean_client_id = client_id.trim().to_string();
    if clean_client_id.len() < 16
        || !clean_client_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        return Err(
            "Enter a valid Spotify App Client ID from developer.spotify.com/dashboard first."
                .to_string(),
        );
    }

    let server = tiny_http::Server::http("127.0.0.1:43822").map_err(|e| {
        format!("Could not bind local Spotify callback port 43822 ({e}). Close any pending sign-in window and try again.")
    })?;

    // Cryptographically strong PKCE verifier (48 random bytes -> 64 base64url chars) + CSRF state
    let mut verifier_raw = [0u8; 48];
    fill_os_random_bytes(&mut verifier_raw);
    let code_verifier = base64url_no_pad(&verifier_raw);
    let code_challenge = base64url_no_pad(&sha256_bytes(code_verifier.as_bytes()));

    let mut state_raw = [0u8; 24];
    fill_os_random_bytes(&mut state_raw);
    let csrf_state = format!("freq_sp_{}", hex_encode(&state_raw));

    // Minimal least-privilege Spotify scopes; email is strictly opt-in via explicit consent.
    let base_scopes = "user-read-private playlist-read-private playlist-read-collaborative user-library-read user-read-recently-played";
    let scope = if include_email {
        format!("{base_scopes} user-read-email")
    } else {
        base_scopes.to_string()
    };

    let auth_url = format!(
        "https://accounts.spotify.com/authorize?response_type=code&client_id={}&scope={}&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}&show_dialog=true",
        urlencoding::encode(&clean_client_id),
        urlencoding::encode(&scope),
        urlencoding::encode(SPOTIFY_LOOPBACK_REDIRECT_URI),
        urlencoding::encode(&code_challenge),
        urlencoding::encode(&csrf_state),
    );

    open_external_url(&auth_url)?;

    let mut connected_tokens: Option<(String, String, u64)> = None;
    let mut exchange_error: Option<String> = None;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);

    loop {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            exchange_error = Some("Spotify sign-in timed out after 3 minutes.".to_string());
            break;
        }
        let req = match server.recv_timeout(remaining) {
            Ok(Some(r)) => r,
            Ok(None) => {
                exchange_error = Some("Spotify sign-in timed out.".to_string());
                break;
            }
            Err(_) => {
                exchange_error = Some("Spotify local callback server interrupted.".to_string());
                break;
            }
        };

        let url_str = req.url().to_string();
        if !url_str.starts_with("/callback") {
            let _ = req.respond(tiny_http::Response::from_string("FREQ Spotify OAuth listener").with_status_code(404));
            continue;
        }

        let returned_err = extract_query_param(&url_str, "error");
        let returned_state = extract_query_param(&url_str, "state");
        let auth_code = if returned_err.is_none()
            && returned_state.as_deref() == Some(csrf_state.as_str())
        {
            extract_query_param(&url_str, "code")
        } else {
            None
        };

        if let Some(err_code) = returned_err {
            exchange_error = Some(format!("Spotify authorization declined: {err_code}"));
        } else if returned_state.as_deref() != Some(csrf_state.as_str()) {
            exchange_error = Some("Spotify OAuth state mismatch — sign-in aborted for security.".to_string());
        } else if let Some(code) = auth_code {
            let agent = http_agent();
            match agent
                .post("https://accounts.spotify.com/api/token")
                .send_form(&[
                    ("grant_type", "authorization_code"),
                    ("code", code.as_str()),
                    ("redirect_uri", SPOTIFY_LOOPBACK_REDIRECT_URI),
                    ("client_id", clean_client_id.as_str()),
                    ("code_verifier", code_verifier.as_str()),
                ])
                .map_err(|e| format_ureq_err("Spotify token endpoint error", e))
                .and_then(|resp| {
                    resp.into_json::<SpotifyTokenResponse>()
                        .map_err(|e| format!("Invalid Spotify token JSON: {e}"))
                }) {
                Ok(parsed) if !parsed.access_token.trim().is_empty() => {
                    connected_tokens = Some((
                        parsed.access_token,
                        parsed.refresh_token.unwrap_or_default(),
                        parsed.expires_in.unwrap_or(3600),
                    ));
                }
                Ok(_) => {
                    exchange_error = Some("Spotify returned an empty access token.".to_string());
                }
                Err(err) => {
                    exchange_error = Some(err);
                }
            }
        } else {
            exchange_error = Some("Spotify did not return an authorization code.".to_string());
        }

        let body = if connected_tokens.is_some() {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Spotify Connected</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(29,185,84,0.35)'><div style='width:48px;height:48px;margin:0 auto 14px;border-radius:12px;background:#1db954;color:#052e16;display:grid;place-items:center;font-weight:900;font-size:22px'>✓</div><h2 style='margin:0 0 8px;font-size:20px'>Spotify Account Connected</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Your Spotify OAuth PKCE session is saved locally in FREQ. You can close this browser tab and return to FREQ.</p></div></body></html>"
        } else {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Spotify Sign-In Incomplete</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(239,68,68,0.35)'><h2 style='margin:0 0 8px;font-size:20px'>Spotify Sign-In Incomplete</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Spotify was not connected. Check that <code>http://127.0.0.1:43822/callback</code> is registered in your Spotify Developer App and try again from FREQ.</p></div></body></html>"
        };
        let _ = req.respond(oauth_html_response(body));
        break;
    }

    let (access_token, refresh_token, expires_in) = match connected_tokens {
        Some(t) => t,
        None => {
            return Err(exchange_error
                .unwrap_or_else(|| "Spotify sign-in did not complete.".to_string()));
        }
    };

    let summary = fetch_spotify_profile_and_counts(&access_token)?;
    Ok(SpotifyAuthResult {
        access_token,
        refresh_token,
        expires_in,
        summary,
    })
}

pub const DISCORD_LOOPBACK_REDIRECT_URI: &str = "http://127.0.0.1:43824/callback";

#[derive(Debug, Clone)]
pub struct DiscordAuthResult {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_in: u64,
    pub user_id: String,
    pub username: String,
    pub global_name: String,
    pub avatar_url: String,
    pub guilds: Vec<DiscordGuildSummary>,
}

#[derive(Deserialize)]
struct DiscordTokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<u64>,
}

#[derive(Deserialize)]
struct DiscordUserPayload {
    id: String,
    username: String,
    #[serde(default)]
    global_name: Option<String>,
    #[serde(default)]
    avatar: Option<String>,
}

#[derive(Deserialize)]
struct DiscordGuildPayload {
    id: String,
    name: String,
    #[serde(default)]
    icon: Option<String>,
    #[serde(default)]
    owner: bool,
}

#[derive(Deserialize)]
struct DiscordChannelPayload {
    id: String,
    name: String,
    #[serde(rename = "type")]
    kind: u8,
}

pub fn decode_base64_standard(input: &str) -> Result<Vec<u8>, String> {
    let cleaned = input
        .split_once("base64,")
        .map(|(_, b)| b)
        .unwrap_or(input);
    let mut out = Vec::with_capacity((cleaned.len() * 3) / 4);
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in cleaned.bytes() {
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' | b'\n' | b'\r' | b' ' | b'\t' => continue,
            _ => return Err("Invalid base64 image payload.".to_string()),
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
        }
    }
    Ok(out)
}

pub fn open_instagram_web() -> Result<(), String> {
    open_external_url("https://www.instagram.com/")
}

pub fn open_discord_bot_invite_url(
    client_id: &str,
    guild_id: Option<&str>,
) -> Result<String, String> {
    let cid = client_id.trim();
    if cid.len() < 15 || !cid.chars().all(|c| c.is_ascii_digit()) {
        return Err(
            "Enter your Discord Application Client ID (17-20 digits from discord.com/developers/applications) first."
                .to_string(),
        );
    }
    // Permissions 36700160 = View Channels + Send Messages + Embed Links + Connect + Speak + Use Voice Activity
    let mut url = format!(
        "https://discord.com/oauth2/authorize?client_id={}&permissions=36700160&scope=bot%20applications.commands",
        urlencoding::encode(cid)
    );
    if let Some(gid) = guild_id.map(str::trim).filter(|g| !g.is_empty() && g.chars().all(|c| c.is_ascii_digit())) {
        url.push_str("&guild_id=");
        url.push_str(gid);
        url.push_str("&disable_guild_select=false");
    }
    open_external_url(&url)?;
    Ok(url)
}

pub fn fetch_discord_guild_voice_channels(
    bot_token: &str,
    guild_id: &str,
) -> Result<Vec<DiscordVoiceChannel>, String> {
    let tok = bot_token.trim();
    let gid = guild_id.trim();
    if tok.is_empty() || gid.is_empty() || !gid.chars().all(|c| c.is_ascii_digit()) {
        return Ok(Vec::new());
    }
    let url = format!("https://discord.com/api/v10/guilds/{gid}/channels");
    let agent = http_agent();
    let resp = agent
        .get(&url)
        .set("Authorization", &format!("Bot {tok}"))
        .call()
        .map_err(|e| format_ureq_err("Discord guild channels error", e))?;
    let channels: Vec<DiscordChannelPayload> = resp
        .into_json()
        .map_err(|e| format!("Invalid Discord channels JSON: {e}"))?;
    let mut out: Vec<DiscordVoiceChannel> = channels
        .into_iter()
        .filter(|c| c.kind == 2 || c.kind == 13)
        .map(|c| DiscordVoiceChannel {
            id: c.id,
            name: c.name,
            kind: if c.kind == 13 {
                "stage".to_string()
            } else {
                "voice".to_string()
            },
        })
        .collect();
    out.sort_by_key(|a| a.name.to_lowercase());
    Ok(out)
}

pub fn dispatch_discord_bot_bridge(
    bridge_url: &str,
    bot_token: &str,
    endpoint: &str,
    payload: serde_json::Value,
) -> Result<(), String> {
    let base = bridge_url.trim().trim_end_matches('/');
    if base.is_empty() {
        return Err("No FREQ Discord Bot bridge URL configured.".to_string());
    }
    if !is_safe_discord_bridge_url(base) {
        return Err(
            "Bot bridge URL must use https:// (or http://127.0.0.1 / http://localhost for local bridges)."
                .to_string(),
        );
    }
    let full = format!("{base}{endpoint}");
    let agent = http_agent();
    let mut req = agent
        .post(&full)
        .set("Content-Type", "application/json");
    if !bot_token.trim().is_empty() {
        req = req.set("Authorization", &format!("Bearer {}", bot_token.trim()));
    }
    req.send_json(payload)
        .map(|_| ())
        .map_err(|e| format_ureq_err("FREQ Discord Bot bridge request failed", e))
}

pub fn run_discord_oauth_pkce_flow(
    client_id: String,
    client_secret: String,
) -> Result<DiscordAuthResult, String> {
    let clean_client_id = client_id.trim().to_string();
    if clean_client_id.len() < 15 || !clean_client_id.chars().all(|c| c.is_ascii_digit()) {
        return Err(
            "Enter a valid Discord Application Client ID from discord.com/developers/applications first."
                .to_string(),
        );
    }

    let server = tiny_http::Server::http("127.0.0.1:43824").map_err(|e| {
        format!("Could not bind local Discord callback port 43824 ({e}). Close any pending sign-in window and try again.")
    })?;

    let mut verifier_raw = [0u8; 48];
    fill_os_random_bytes(&mut verifier_raw);
    let code_verifier = base64url_no_pad(&verifier_raw);
    let code_challenge = base64url_no_pad(&sha256_bytes(code_verifier.as_bytes()));

    let mut state_raw = [0u8; 24];
    fill_os_random_bytes(&mut state_raw);
    let csrf_state = format!("freq_dc_{}", hex_encode(&state_raw));

    let scope = "identify guilds";
    let auth_url = format!(
        "https://discord.com/oauth2/authorize?response_type=code&client_id={}&scope={}&redirect_uri={}&code_challenge_method=S256&code_challenge={}&state={}&prompt=consent",
        urlencoding::encode(&clean_client_id),
        urlencoding::encode(scope),
        urlencoding::encode(DISCORD_LOOPBACK_REDIRECT_URI),
        urlencoding::encode(&code_challenge),
        urlencoding::encode(&csrf_state),
    );

    open_external_url(&auth_url)?;

    let mut connected_tokens: Option<(String, String, u64)> = None;
    let mut exchange_error: Option<String> = None;
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);

    loop {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            exchange_error = Some("Discord sign-in timed out after 3 minutes.".to_string());
            break;
        }
        let req = match server.recv_timeout(remaining) {
            Ok(Some(r)) => r,
            Ok(None) => {
                exchange_error = Some("Discord sign-in timed out.".to_string());
                break;
            }
            Err(_) => {
                exchange_error = Some("Discord local callback server interrupted.".to_string());
                break;
            }
        };

        let url_str = req.url().to_string();
        if !url_str.starts_with("/callback") {
            let _ = req.respond(
                tiny_http::Response::from_string("FREQ Discord OAuth listener")
                    .with_status_code(404),
            );
            continue;
        }

        let returned_err = extract_query_param(&url_str, "error");
        let returned_state = extract_query_param(&url_str, "state");
        let auth_code = if returned_err.is_none()
            && returned_state.as_deref() == Some(csrf_state.as_str())
        {
            extract_query_param(&url_str, "code")
        } else {
            None
        };

        if let Some(err_code) = returned_err {
            exchange_error = Some(format!("Discord authorization declined: {err_code}"));
        } else if returned_state.as_deref() != Some(csrf_state.as_str()) {
            exchange_error = Some("Discord OAuth state mismatch — sign-in aborted.".to_string());
        } else if let Some(code) = auth_code {
            let agent = http_agent();
            let mut form: Vec<(&str, &str)> = vec![
                ("grant_type", "authorization_code"),
                ("code", code.as_str()),
                ("redirect_uri", DISCORD_LOOPBACK_REDIRECT_URI),
                ("client_id", clean_client_id.as_str()),
                ("code_verifier", code_verifier.as_str()),
            ];
            let trimmed_secret = client_secret.trim();
            if !trimmed_secret.is_empty() {
                form.push(("client_secret", trimmed_secret));
            }
            match agent
                .post("https://discord.com/api/v10/oauth2/token")
                .send_form(&form)
                .map_err(|e| format_ureq_err("Discord token endpoint error", e))
                .and_then(|resp| {
                    resp.into_json::<DiscordTokenResponse>()
                        .map_err(|e| format!("Invalid Discord token JSON: {e}"))
                }) {
                Ok(parsed) if !parsed.access_token.trim().is_empty() => {
                    connected_tokens = Some((
                        parsed.access_token,
                        parsed.refresh_token.unwrap_or_default(),
                        parsed.expires_in.unwrap_or(604_800),
                    ));
                }
                Ok(_) => {
                    exchange_error = Some("Discord returned an empty access token.".to_string());
                }
                Err(err) => {
                    exchange_error = Some(err);
                }
            }
        } else {
            exchange_error = Some("Discord did not return an authorization code.".to_string());
        }

        let body = if connected_tokens.is_some() {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Discord Connected</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(88,101,242,0.45)'><div style='width:48px;height:48px;margin:0 auto 14px;border-radius:12px;background:#5865F2;color:#ffffff;display:grid;place-items:center;font-weight:900;font-size:22px'>✓</div><h2 style='margin:0 0 8px;font-size:20px'>Discord Connected to FREQ</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Your Discord account and server list are linked locally in FREQ. Close this browser tab and return to FREQ Socials.</p></div></body></html>"
        } else {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Discord Sign-In Incomplete</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(239,68,68,0.35)'><h2 style='margin:0 0 8px;font-size:20px'>Discord Sign-In Incomplete</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Make sure <code>http://127.0.0.1:43824/callback</code> is added under OAuth2 Redirects in your Discord Application and try again.</p></div></body></html>"
        };
        let _ = req.respond(oauth_html_response(body));
        break;
    }

    let (access_token, refresh_token, expires_in) = match connected_tokens {
        Some(t) => t,
        None => {
            return Err(exchange_error
                .unwrap_or_else(|| "Discord sign-in did not complete.".to_string()));
        }
    };

    let agent = http_agent();
    let user: DiscordUserPayload = agent
        .get("https://discord.com/api/v10/users/@me")
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
        .map_err(|e| format_ureq_err("Discord profile error", e))?
        .into_json()
        .map_err(|e| format!("Invalid Discord profile JSON: {e}"))?;

    let avatar_url = match user.avatar.as_deref() {
        Some(hash) if !hash.trim().is_empty() => format!(
            "https://cdn.discordapp.com/avatars/{}/{}.png?size=128",
            user.id, hash
        ),
        _ => String::new(),
    };

    let guilds_raw: Vec<DiscordGuildPayload> = agent
        .get("https://discord.com/api/v10/users/@me/guilds")
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
        .ok()
        .and_then(|r| r.into_json().ok())
        .unwrap_or_default();

    let guilds: Vec<DiscordGuildSummary> = guilds_raw
        .into_iter()
        .take(30)
        .map(|g| {
            let icon_url = match g.icon.as_deref() {
                Some(h) if !h.trim().is_empty() => format!(
                    "https://cdn.discordapp.com/icons/{}/{}.png?size=128",
                    g.id, h
                ),
                _ => String::new(),
            };
            DiscordGuildSummary {
                id: g.id,
                name: g.name,
                icon_url,
                owner: g.owner,
                bot_present: false,
                voice_channels: Vec::new(),
            }
        })
        .collect();

    Ok(DiscordAuthResult {
        access_token,
        refresh_token,
        expires_in,
        user_id: user.id,
        username: user.username,
        global_name: user.global_name.unwrap_or_default(),
        avatar_url,
        guilds,
    })
}

pub const INSTAGRAM_LOOPBACK_REDIRECT_URI: &str = "http://127.0.0.1:43826/callback";

#[derive(Debug, Clone)]
pub struct InstagramAuthResult {
    pub access_token: String,
    pub expires_in: u64,
    pub user_id: String,
    pub username: String,
    pub display_name: String,
    pub avatar_url: String,
}

#[derive(Deserialize)]
struct InstagramTokenResponse {
    access_token: String,
    #[serde(default)]
    user_id: serde_json::Value,
}

#[derive(Deserialize)]
struct InstagramProfileResponse {
    #[serde(default)]
    id: String,
    #[serde(default)]
    username: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    profile_picture_url: String,
}

pub fn run_instagram_oauth_flow(
    app_id: String,
    app_secret: String,
) -> Result<InstagramAuthResult, String> {
    let clean_app_id: String = app_id.trim().chars().filter(|c| c.is_ascii_digit()).collect();
    if clean_app_id.len() < 8 {
        return Err(
            "Enter a valid Instagram / Meta App ID from developers.facebook.com first.".to_string(),
        );
    }
    let clean_secret = app_secret.trim().to_string();
    if clean_secret.is_empty() {
        return Err(
            "Enter your Instagram App Secret (required by Meta's OAuth token endpoint) or use Quick Handle Link below."
                .to_string(),
        );
    }

    let server = tiny_http::Server::http("127.0.0.1:43826").map_err(|e| {
        format!(
            "Could not start local Instagram sign-in listener on 127.0.0.1:43826: {e}"
        )
    })?;

    let mut state_raw = [0u8; 24];
    fill_os_random_bytes(&mut state_raw);
    let state_token = format!("freq_ig_{}", hex_encode(&state_raw));
    let auth_url = format!(
        "https://www.instagram.com/oauth/authorize?client_id={}&redirect_uri={}&response_type=code&scope=instagram_business_basic&state={}",
        urlencoding::encode(&clean_app_id),
        urlencoding::encode(INSTAGRAM_LOOPBACK_REDIRECT_URI),
        urlencoding::encode(&state_token),
    );
    open_external_url(&auth_url)?;

    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(180);
    let mut connected_token: Option<(String, String)> = None;
    let mut exchange_error: Option<String> = None;

    loop {
        let remaining = deadline.saturating_duration_since(std::time::Instant::now());
        if remaining.is_zero() {
            exchange_error = Some("Instagram sign-in timed out after 3 minutes.".to_string());
            break;
        }
        let req = match server.recv_timeout(remaining) {
            Ok(Some(r)) => r,
            Ok(None) => {
                exchange_error = Some("Instagram sign-in timed out.".to_string());
                break;
            }
            Err(_) => {
                exchange_error = Some("Instagram local callback server interrupted.".to_string());
                break;
            }
        };
        let url_str = req.url().to_string();
        if !url_str.starts_with("/callback") {
            let _ = req.respond(tiny_http::Response::from_string("Not found").with_status_code(404));
            continue;
        }
        let oauth_err = extract_query_param(&url_str, "error_description")
            .or_else(|| extract_query_param(&url_str, "error"))
            .unwrap_or_default();
        let returned_state = extract_query_param(&url_str, "state").unwrap_or_default();
        let code = extract_query_param(&url_str, "code")
            .map(|c| c.trim_end_matches("#_").to_string())
            .unwrap_or_default();

        if !oauth_err.is_empty() {
            exchange_error = Some(format!("Instagram authorization declined: {oauth_err}"));
        } else if returned_state != state_token {
            exchange_error = Some("Instagram sign-in state mismatch. Please try again.".to_string());
        } else if !code.is_empty() {
            let agent = http_agent();
            let form = vec![
                ("client_id", clean_app_id.as_str()),
                ("client_secret", clean_secret.as_str()),
                ("grant_type", "authorization_code"),
                ("redirect_uri", INSTAGRAM_LOOPBACK_REDIRECT_URI),
                ("code", code.as_str()),
            ];
            match agent
                .post("https://api.instagram.com/oauth/access_token")
                .send_form(&form)
                .map_err(|e| format_ureq_err("Instagram token endpoint error", e))
                .and_then(|resp| {
                    resp.into_json::<InstagramTokenResponse>()
                        .map_err(|e| format!("Invalid Instagram token JSON: {e}"))
                }) {
                Ok(parsed) if !parsed.access_token.trim().is_empty() => {
                    let uid = match parsed.user_id {
                        serde_json::Value::String(s) => s,
                        serde_json::Value::Number(n) => n.to_string(),
                        _ => String::new(),
                    };
                    connected_token = Some((parsed.access_token, uid));
                }
                Ok(_) => {
                    exchange_error = Some("Instagram returned an empty access token.".to_string());
                }
                Err(err) => {
                    exchange_error = Some(err);
                }
            }
        } else {
            exchange_error = Some("Instagram did not return an authorization code.".to_string());
        }

        let body = if connected_token.is_some() {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Instagram Connected</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(221,42,123,0.45)'><div style='width:48px;height:48px;margin:0 auto 14px;border-radius:12px;background:linear-gradient(135deg,#f58529,#dd2a7b,#8134af);color:#ffffff;display:grid;place-items:center;font-weight:900;font-size:22px'>✓</div><h2 style='margin:0 0 8px;font-size:20px'>Instagram Connected to FREQ</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Your Instagram account is linked locally in FREQ. Close this tab and return to FREQ Socials.</p></div></body></html>"
        } else {
            "<!DOCTYPE html><html lang='en'><head><meta charset='utf-8'><title>FREQ — Instagram Sign-In Incomplete</title></head><body style='margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0d12;color:#f1f5f9;font-family:system-ui,-apple-system,sans-serif;text-align:center;padding:32px'><div style='max-width:440px;padding:28px 32px;border-radius:16px;background:#11161f;border:1px solid rgba(239,68,68,0.35)'><h2 style='margin:0 0 8px;font-size:20px'>Instagram Sign-In Incomplete</h2><p style='margin:0;color:#94a3b8;font-size:13.5px;line-height:1.5'>Make sure <code>http://127.0.0.1:43826/callback</code> is configured as an OAuth Redirect URI in your Meta App and try again.</p></div></body></html>"
        };
        let _ = req.respond(oauth_html_response(body));
        break;
    }

    let (access_token, fallback_uid) = match connected_token {
        Some(t) => t,
        None => {
            return Err(exchange_error
                .unwrap_or_else(|| "Instagram sign-in did not complete.".to_string()));
        }
    };

    let agent = http_agent();
    let profile: InstagramProfileResponse = agent
        .get("https://graph.instagram.com/v21.0/me?fields=id,username,name,profile_picture_url")
        .set("Authorization", &format!("Bearer {access_token}"))
        .call()
        .ok()
        .and_then(|r| r.into_json().ok())
        .unwrap_or(InstagramProfileResponse {
            id: fallback_uid.clone(),
            username: String::new(),
            name: String::new(),
            profile_picture_url: String::new(),
        });

    Ok(InstagramAuthResult {
        access_token,
        expires_in: 3600,
        user_id: if profile.id.trim().is_empty() {
            fallback_uid
        } else {
            profile.id
        },
        username: profile.username,
        display_name: profile.name,
        avatar_url: profile.profile_picture_url,
    })
}

// =====================================================================
// ON-DEMAND EPHEMERAL ARTIST DISCOGRAPHY (MusicBrainz + Deezer + iTunes + Wikipedia)
// Verified, release-matched album artwork only — never persisted to disk
// =====================================================================

#[derive(Debug, Clone, Serialize)]
pub struct DiscographyRelease {
    pub id: String,
    pub title: String,
    pub artist_credit: String,
    pub release_type: String,
    pub category: String,
    pub release_year: String,
    pub release_date: String,
    pub track_count: u32,
    pub cover_url: String,
    pub artwork_verified: bool,
    pub source: String,
    pub mb_release_group_id: String,
    pub deezer_album_id: u64,
    pub itunes_collection_id: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ArtistDiscography {
    pub artist_name: String,
    pub albums: Vec<DiscographyRelease>,
    pub singles: Vec<DiscographyRelease>,
    pub collaborations: Vec<DiscographyRelease>,
    pub sources_used: Vec<String>,
    pub wikipedia_url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct DiscographyTrack {
    pub track_number: u32,
    pub title: String,
    pub artist: String,
    pub duration_sec: u64,
}

fn normalize_disco_artist(raw: &str) -> String {
    let cleaned = clean_artist_name(raw).to_lowercase();
    let replaced = cleaned.replace('&', " and ").replace('’', "'");
    let mut out = String::with_capacity(replaced.len());
    let mut prev_space = true;
    for ch in replaced.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    let trimmed = out.trim();
    trimmed.strip_prefix("the ").unwrap_or(trimmed).trim().to_string()
}

fn artist_matches_strict(candidate: &str, target_norm: &str) -> bool {
    if target_norm.is_empty() {
        return false;
    }
    let cand_norm = normalize_disco_artist(candidate);
    if cand_norm.is_empty() || cand_norm == "various artists" || cand_norm == "various" {
        return false;
    }
    cand_norm == target_norm
}

fn artist_is_collaborator_credit(credit: &str, target_norm: &str) -> bool {
    if target_norm.is_empty() {
        return false;
    }
    let low = credit.to_lowercase();
    if low.contains("various artists") || low.contains("karaoke") || low.contains("tribute") {
        return false;
    }
    let parts = split_artist_collaborators(credit);
    if parts.len() < 2 {
        return false;
    }
    parts.iter().any(|p| normalize_disco_artist(p) == target_norm)
}

fn title_indicates_collab(title: &str) -> bool {
    let low = format!(" {} ", title.to_lowercase());
    low.contains(" feat.")
        || low.contains(" feat ")
        || low.contains("(feat.")
        || low.contains("(feat ")
        || low.contains("[feat.")
        || low.contains(" ft.")
        || low.contains(" ft ")
        || low.contains("(ft.")
        || low.contains(" featuring ")
        || low.contains(" split")
        || low.contains(" with ")
}

fn normalize_release_title_key(raw: &str) -> String {
    let mut s = decode_html_entities(raw).trim().to_string();
    // Strip common trailing edition / format labels for clean cross-source deduplication
    for suffix in [
        " - Single",
        " - single",
        " - EP",
        " - ep",
        " (Single)",
        " (EP)",
        " [Single]",
        " [EP]",
    ] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            s = stripped.trim().to_string();
        }
    }
    // Strip trailing parenthetical/bracketed edition qualifiers like (Deluxe Edition), (Remastered), (Explicit)
    loop {
        let trimmed = s.trim();
        let maybe_inner = if trimmed.ends_with(')') {
            trimmed.rfind('(').map(|idx| (idx, &trimmed[idx + 1..trimmed.len() - 1]))
        } else if trimmed.ends_with(']') {
            trimmed.rfind('[').map(|idx| (idx, &trimmed[idx + 1..trimmed.len() - 1]))
        } else {
            None
        };
        if let Some((idx, inner)) = maybe_inner {
            let il = inner.to_lowercase();
            let is_edition = il.contains("deluxe")
                || il.contains("remaster")
                || il.contains("explicit")
                || il.contains("clean")
                || il.contains("bonus")
                || il.contains("edition")
                || il.contains("anniversary")
                || il.contains("expanded")
                || il.contains("reissue")
                || il.contains("version")
                || il.contains("single")
                || il.contains("ep");
            if is_edition && idx > 0 {
                s = trimmed[..idx].trim().to_string();
                continue;
            }
        }
        break;
    }

    let low = s.to_lowercase().replace('&', " and ").replace('’', "'");
    let mut out = String::with_capacity(low.len());
    let mut prev_space = true;
    for ch in low.chars() {
        if ch.is_alphanumeric() {
            out.push(ch);
            prev_space = false;
        } else if !prev_space {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn is_garbage_release_title(title: &str) -> bool {
    let low = title.to_lowercase();
    low.is_empty()
        || low.contains("karaoke")
        || low.contains("made famous by")
        || low.contains("tribute to")
        || low.contains("in the style of")
        || low.contains("ringtone")
}

fn clean_release_display_title(raw: &str) -> String {
    let mut s = decode_html_entities(raw).trim().to_string();
    for suffix in [" - Single", " - EP"] {
        if let Some(stripped) = s.strip_suffix(suffix) {
            if !stripped.trim().is_empty() {
                s = stripped.trim().to_string();
            }
        }
    }
    s
}

fn extract_year_str(date_str: &str) -> String {
    let trimmed = date_str.trim();
    if trimmed.len() >= 4 && trimmed.chars().take(4).all(|c| c.is_ascii_digit()) {
        trimmed[..4].to_string()
    } else {
        String::new()
    }
}

fn is_allowed_verified_cover_url(url: &str) -> bool {
    let u = url.trim();
    if !u.starts_with("https://") {
        return false;
    }
    let after = &u["https://".len()..];
    let host = after.split('/').next().unwrap_or("").to_lowercase();
    let host_ok = host.ends_with(".mzstatic.com")
        || host == "mzstatic.com"
        || host.ends_with(".dzcdn.net")
        || host == "dzcdn.net"
        || host == "api.deezer.com"
        || host == "coverartarchive.org"
        || host.ends_with(".archive.org")
        || host == "upload.wikimedia.org";
    if !host_ok {
        return false;
    }
    // Reject Deezer empty-hash / blank default placeholder covers
    let low = u.to_lowercase();
    !(low.contains("/images/cover//")
        || low.contains("d41d8cd98f00b204e9800998ecf8427e") || low.ends_with("/cover/"))
}

fn upgrade_itunes_cover(raw: &str) -> String {
    let u = raw.trim().replace("http://", "https://");
    let upgraded = u
        .replace("100x100bb.jpg", "600x600bb.jpg")
        .replace("100x100bb.png", "600x600bb.png")
        .replace("60x60bb.jpg", "600x600bb.jpg")
        .replace("30x30bb.jpg", "600x600bb.jpg");
    if is_allowed_verified_cover_url(&upgraded) {
        upgraded
    } else {
        String::new()
    }
}

fn verify_image_url_live(agent: &ureq::Agent, url: &str) -> bool {
    if !is_allowed_verified_cover_url(url) {
        return false;
    }
    if let Ok(resp) = agent.head(url).call() {
        let status = resp.status();
        let ct = resp.header("content-type").unwrap_or("").to_lowercase();
        if status == 200 && (ct.starts_with("image/") || ct.is_empty()) {
            return true;
        }
    }
    false
}

fn is_valid_mbid(raw: &str) -> bool {
    let s = raw.trim();
    s.len() == 36
        && s.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
        && s.chars().filter(|&c| c == '-').count() == 4
}

fn fetch_deezer_discography(
    agent: &ureq::Agent,
    clean_artist: &str,
    target_norm: &str,
) -> Vec<DiscographyRelease> {
    let search_url = format!(
        "https://api.deezer.com/search/artist?q={}&limit=6",
        urlencoding::encode(clean_artist)
    );
    let mut deezer_id: Option<u64> = None;
    if let Ok(resp) = agent.get(&search_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    if artist_matches_strict(name, target_norm) {
                        deezer_id = item.get("id").and_then(|v| v.as_u64());
                        break;
                    }
                }
            }
        }
    }
    let Some(artist_id) = deezer_id else {
        return Vec::new();
    };

    let mut out: Vec<DiscographyRelease> = Vec::new();
    let albums_url = format!("https://api.deezer.com/artist/{artist_id}/albums?limit=80");
    if let Ok(resp) = agent.get(&albums_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for item in arr {
                    let raw_title = item.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if is_garbage_release_title(raw_title) {
                        continue;
                    }
                    let rec_type = item
                        .get("record_type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("album")
                        .to_lowercase();
                    // Skip generic compilations unless title clearly marks a split/collab
                    if rec_type == "compile" && !title_indicates_collab(raw_title) {
                        continue;
                    }
                    let album_id = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                    let raw_cover = item
                        .get("cover_big")
                        .and_then(|v| v.as_str())
                        .or_else(|| item.get("cover_medium").and_then(|v| v.as_str()))
                        .unwrap_or("")
                        .replace("http://", "https://");
                    let cover_url = if is_allowed_verified_cover_url(&raw_cover) {
                        raw_cover
                    } else {
                        String::new()
                    };
                    let release_date = item
                        .get("release_date")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let release_year = extract_year_str(&release_date);
                    let is_collab = title_indicates_collab(raw_title);
                    let (category, release_type) = if is_collab {
                        ("collaboration".to_string(), "Collaboration".to_string())
                    } else if rec_type == "single" {
                        ("single".to_string(), "Single".to_string())
                    } else if rec_type == "ep" {
                        ("single".to_string(), "EP".to_string())
                    } else {
                        ("album".to_string(), "Album".to_string())
                    };
                    let title = clean_release_display_title(raw_title);
                    let key = normalize_release_title_key(&title);
                    if key.is_empty() {
                        continue;
                    }
                    out.push(DiscographyRelease {
                        id: format!("dz:{album_id}"),
                        title,
                        artist_credit: clean_artist.to_string(),
                        release_type,
                        category,
                        release_year,
                        release_date,
                        track_count: 0,
                        artwork_verified: !cover_url.is_empty(),
                        cover_url,
                        source: "Deezer".to_string(),
                        mb_release_group_id: String::new(),
                        deezer_album_id: album_id,
                        itunes_collection_id: 0,
                    });
                }
            }
        }
    }

    // Also inspect Deezer top tracks for featured / collaborative releases
    let top_url = format!("https://api.deezer.com/artist/{artist_id}/top?limit=25");
    if let Ok(resp) = agent.get(&top_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                for tr in arr {
                    let tr_title = tr.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if is_garbage_release_title(tr_title) {
                        continue;
                    }
                    let contributors: Vec<String> = tr
                        .get("contributors")
                        .and_then(|v| v.as_array())
                        .map(|list| {
                            list.iter()
                                .filter_map(|c| c.get("name").and_then(|n| n.as_str()))
                                .map(clean_artist_name)
                                .filter(|n| !n.is_empty())
                                .collect()
                        })
                        .unwrap_or_default();
                    let is_collab = contributors.len() >= 2 || title_indicates_collab(tr_title);
                    if !is_collab {
                        continue;
                    }
                    let credit = if contributors.len() >= 2 {
                        contributors.join(" & ")
                    } else {
                        clean_artist.to_string()
                    };
                    let album_id = tr.pointer("/album/id").and_then(|v| v.as_u64()).unwrap_or(0);
                    let raw_cover = tr
                        .pointer("/album/cover_big")
                        .and_then(|v| v.as_str())
                        .or_else(|| tr.pointer("/album/cover_medium").and_then(|v| v.as_str()))
                        .unwrap_or("")
                        .replace("http://", "https://");
                    let cover_url = if is_allowed_verified_cover_url(&raw_cover) {
                        raw_cover
                    } else {
                        String::new()
                    };
                    let title = clean_release_display_title(tr_title);
                    if normalize_release_title_key(&title).is_empty() {
                        continue;
                    }
                    out.push(DiscographyRelease {
                        id: format!("dz-collab:{album_id}:{}", normalize_release_title_key(&title)),
                        title,
                        artist_credit: credit,
                        release_type: "Collaboration".to_string(),
                        category: "collaboration".to_string(),
                        release_year: String::new(),
                        release_date: String::new(),
                        track_count: 1,
                        artwork_verified: !cover_url.is_empty(),
                        cover_url,
                        source: "Deezer".to_string(),
                        mb_release_group_id: String::new(),
                        deezer_album_id: album_id,
                        itunes_collection_id: 0,
                    });
                }
            }
        }
    }

    out
}

fn fetch_itunes_discography(
    agent: &ureq::Agent,
    clean_artist: &str,
    target_norm: &str,
) -> Vec<DiscographyRelease> {
    let mut out: Vec<DiscographyRelease> = Vec::new();
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=album&limit=65",
        urlencoding::encode(clean_artist)
    );
    if let Ok(resp) = agent.get(&url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
                for item in arr {
                    let artist_name = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let raw_title = item.get("collectionName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if is_garbage_release_title(raw_title) {
                        continue;
                    }
                    let strict_match = artist_matches_strict(artist_name, target_norm);
                    let collab_credit = !strict_match && artist_is_collaborator_credit(artist_name, target_norm);
                    if !strict_match && !collab_credit {
                        continue;
                    }
                    let cid = item.get("collectionId").and_then(|v| v.as_u64()).unwrap_or(0);
                    let track_count = item.get("trackCount").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                    let release_date_raw = item.get("releaseDate").and_then(|v| v.as_str()).unwrap_or("");
                    let release_date = release_date_raw.split('T').next().unwrap_or("").trim().to_string();
                    let release_year = extract_year_str(&release_date);
                    let raw_art = item.get("artworkUrl100").and_then(|v| v.as_str()).unwrap_or("");
                    let cover_url = upgrade_itunes_cover(raw_art);

                    let low_raw = raw_title.to_lowercase();
                    let is_single_suffix = low_raw.ends_with("- single") || low_raw.ends_with("(single)");
                    let is_ep_suffix = low_raw.ends_with("- ep") || low_raw.ends_with("(ep)");
                    let is_collab = collab_credit || title_indicates_collab(raw_title);

                    let (category, release_type) = if is_collab {
                        ("collaboration".to_string(), "Collaboration".to_string())
                    } else if is_single_suffix || (track_count > 0 && track_count <= 3) {
                        ("single".to_string(), "Single".to_string())
                    } else if is_ep_suffix || (track_count > 3 && track_count <= 6) {
                        ("single".to_string(), "EP".to_string())
                    } else {
                        ("album".to_string(), "Album".to_string())
                    };

                    let title = clean_release_display_title(raw_title);
                    if normalize_release_title_key(&title).is_empty() {
                        continue;
                    }
                    out.push(DiscographyRelease {
                        id: format!("it:{cid}"),
                        title,
                        artist_credit: decode_html_entities(artist_name),
                        release_type,
                        category,
                        release_year,
                        release_date,
                        track_count,
                        artwork_verified: !cover_url.is_empty(),
                        cover_url,
                        source: "Apple".to_string(),
                        mb_release_group_id: String::new(),
                        deezer_album_id: 0,
                        itunes_collection_id: cid,
                    });
                }
            }
        }
    }

    // Secondary lightweight check for collaborative singles/features via iTunes songs
    let song_url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=30",
        urlencoding::encode(clean_artist)
    );
    if let Ok(resp) = agent.get(&song_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
                for item in arr {
                    let artist_name = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let track_name = item.get("trackName").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if is_garbage_release_title(track_name) {
                        continue;
                    }
                    let strict_artist = artist_matches_strict(artist_name, target_norm);
                    let collab_artist = !strict_artist && artist_is_collaborator_credit(artist_name, target_norm);
                    let is_collab = collab_artist || (strict_artist && title_indicates_collab(track_name));
                    if !is_collab {
                        continue;
                    }
                    let cid = item.get("collectionId").and_then(|v| v.as_u64()).unwrap_or(0);
                    let release_date_raw = item.get("releaseDate").and_then(|v| v.as_str()).unwrap_or("");
                    let release_date = release_date_raw.split('T').next().unwrap_or("").trim().to_string();
                    let release_year = extract_year_str(&release_date);
                    let raw_art = item.get("artworkUrl100").and_then(|v| v.as_str()).unwrap_or("");
                    let cover_url = upgrade_itunes_cover(raw_art);
                    let title = clean_release_display_title(track_name);
                    if normalize_release_title_key(&title).is_empty() {
                        continue;
                    }
                    out.push(DiscographyRelease {
                        id: format!("it-collab:{cid}:{}", normalize_release_title_key(&title)),
                        title,
                        artist_credit: decode_html_entities(artist_name),
                        release_type: "Collaboration".to_string(),
                        category: "collaboration".to_string(),
                        release_year,
                        release_date,
                        track_count: 1,
                        artwork_verified: !cover_url.is_empty(),
                        cover_url,
                        source: "Apple".to_string(),
                        mb_release_group_id: String::new(),
                        deezer_album_id: 0,
                        itunes_collection_id: cid,
                    });
                }
            }
        }
    }

    out
}

fn fetch_musicbrainz_discography(
    agent: &ureq::Agent,
    clean_artist: &str,
    target_norm: &str,
) -> Vec<DiscographyRelease> {
    let query = format!("artist:\"{}\"", clean_artist.replace('"', ""));
    let search_url = format!(
        "https://musicbrainz.org/ws/2/artist/?query={}&fmt=json&limit=5",
        urlencoding::encode(&query)
    );
    let mut mbid = String::new();
    if let Ok(resp) = agent.get(&search_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("artists").and_then(|v| v.as_array()) {
                for a in arr {
                    let name = a.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    if artist_matches_strict(name, target_norm) {
                        if let Some(id) = a.get("id").and_then(|v| v.as_str()) {
                            if is_valid_mbid(id) {
                                mbid = id.trim().to_string();
                                break;
                            }
                        }
                    }
                }
                if mbid.is_empty() {
                    if let Some(first) = arr.first() {
                        let score = first.get("score").and_then(|v| v.as_i64()).unwrap_or(0);
                        let name = first.get("name").and_then(|v| v.as_str()).unwrap_or("");
                        if score >= 95 && normalize_disco_artist(name) == target_norm {
                            if let Some(id) = first.get("id").and_then(|v| v.as_str()) {
                                if is_valid_mbid(id) {
                                    mbid = id.trim().to_string();
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if mbid.is_empty() {
        return Vec::new();
    }

    // Respect MusicBrainz 1 req/sec public API etiquette
    std::thread::sleep(std::time::Duration::from_millis(1050));
    let rg_url = format!(
        "https://musicbrainz.org/ws/2/release-group?artist={}&inc=artist-credits&fmt=json&limit=100",
        urlencoding::encode(&mbid)
    );
    let mut out: Vec<DiscographyRelease> = Vec::new();
    if let Ok(resp) = agent.get(&rg_url).call() {
        if let Ok(val) = resp.into_json::<serde_json::Value>() {
            if let Some(arr) = val.get("release-groups").and_then(|v| v.as_array()) {
                for rg in arr {
                    let rg_id = rg.get("id").and_then(|v| v.as_str()).unwrap_or("").trim();
                    let raw_title = rg.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
                    if !is_valid_mbid(rg_id) || is_garbage_release_title(raw_title) {
                        continue;
                    }
                    let primary = rg
                        .get("primary-type")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim();
                    let secondary: Vec<String> = rg
                        .get("secondary-types")
                        .and_then(|v| v.as_array())
                        .map(|list| {
                            list.iter()
                                .filter_map(|v| v.as_str())
                                .map(|s| s.to_lowercase())
                                .collect()
                        })
                        .unwrap_or_default();

                    // Filter out non-music/bootleg/interview clutter
                    if secondary.iter().any(|s| {
                        s == "interview"
                            || s == "spokenword"
                            || s == "audiobook"
                            || s == "audio drama"
                            || s == "dj-mix"
                            || s == "mixtape/street"
                    }) {
                        continue;
                    }

                    // Build full artist credit string & detect multi-artist collaborations/splits
                    let credits = rg.get("artist-credit").and_then(|v| v.as_array());
                    let mut credit_str = String::new();
                    let mut distinct_artists: HashSet<String> = HashSet::new();
                    let mut has_various = false;
                    if let Some(list) = credits {
                        for item in list {
                            let cname = item
                                .get("name")
                                .and_then(|v| v.as_str())
                                .or_else(|| item.pointer("/artist/name").and_then(|v| v.as_str()))
                                .unwrap_or("");
                            let joinphrase = item.get("joinphrase").and_then(|v| v.as_str()).unwrap_or("");
                            let norm = normalize_disco_artist(cname);
                            if norm == "various artists" {
                                has_various = true;
                            } else if !norm.is_empty() {
                                distinct_artists.insert(norm);
                            }
                            credit_str.push_str(cname);
                            credit_str.push_str(joinphrase);
                        }
                    }
                    if has_various {
                        continue;
                    }
                    let credit_clean = if credit_str.trim().is_empty() {
                        clean_artist.to_string()
                    } else {
                        credit_str.trim().to_string()
                    };

                    // Skip generic compilations unless it's a true multi-artist collaboration/split
                    let is_compilation = secondary.iter().any(|s| s == "compilation");
                    let is_live = secondary.iter().any(|s| s == "live");
                    let is_collab = distinct_artists.len() >= 2 || title_indicates_collab(raw_title);
                    if (is_compilation || is_live) && !is_collab {
                        continue;
                    }

                    let (category, release_type) = if is_collab {
                        ("collaboration".to_string(), "Collaboration".to_string())
                    } else if primary.eq_ignore_ascii_case("Album") {
                        ("album".to_string(), "Album".to_string())
                    } else if primary.eq_ignore_ascii_case("EP") {
                        ("single".to_string(), "EP".to_string())
                    } else if primary.eq_ignore_ascii_case("Single") {
                        ("single".to_string(), "Single".to_string())
                    } else {
                        continue;
                    };

                    let release_date = rg
                        .get("first-release-date")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let release_year = extract_year_str(&release_date);
                    let title = clean_release_display_title(raw_title);
                    if normalize_release_title_key(&title).is_empty() {
                        continue;
                    }

                    out.push(DiscographyRelease {
                        id: format!("mb:{rg_id}"),
                        title,
                        artist_credit: credit_clean,
                        release_type,
                        category,
                        release_year,
                        release_date,
                        track_count: 0,
                        cover_url: String::new(),
                        artwork_verified: false,
                        source: "MusicBrainz".to_string(),
                        mb_release_group_id: rg_id.to_string(),
                        deezer_album_id: 0,
                        itunes_collection_id: 0,
                    });
                }
            }
        }
    }
    out
}

fn verify_single_release_artwork(
    agent: &ureq::Agent,
    release: &mut DiscographyRelease,
    clean_artist: &str,
    target_norm: &str,
) {
    if release.artwork_verified && !release.cover_url.is_empty() {
        return;
    }
    let rel_key = normalize_release_title_key(&release.title);
    if !rel_key.is_empty() {
        let term = format!("{} {}", clean_artist, release.title);
        let url = format!(
            "https://itunes.apple.com/search?term={}&entity=album&limit=5",
            urlencoding::encode(&term)
        );
        if let Ok(resp) = agent.get(&url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
                    for item in arr {
                        let cand_artist = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
                        let cand_title = item.get("collectionName").and_then(|v| v.as_str()).unwrap_or("");
                        let artist_ok = artist_matches_strict(cand_artist, target_norm)
                            || artist_is_collaborator_credit(cand_artist, target_norm);
                        let cand_key = normalize_release_title_key(cand_title);
                        let title_ok = !cand_key.is_empty() && cand_key == rel_key;
                        if artist_ok && title_ok {
                            let raw_art = item.get("artworkUrl100").and_then(|v| v.as_str()).unwrap_or("");
                            let upgraded = upgrade_itunes_cover(raw_art);
                            if !upgraded.is_empty() {
                                release.cover_url = upgraded;
                                release.artwork_verified = true;
                                if release.itunes_collection_id == 0 {
                                    release.itunes_collection_id = item
                                        .get("collectionId")
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(0);
                                }
                                if release.track_count == 0 {
                                    release.track_count = item
                                        .get("trackCount")
                                        .and_then(|v| v.as_u64())
                                        .unwrap_or(0)
                                        as u32;
                                }
                                if !release.source.contains("Apple") {
                                    release.source = format!("{} + Apple", release.source);
                                }
                                return;
                            }
                        }
                    }
                }
            }
        }
    }

    // Fallback: verify Cover Art Archive returns an actual HTTP 200 image before trusting it
    if is_valid_mbid(&release.mb_release_group_id) {
        let caa_url = format!(
            "https://coverartarchive.org/release-group/{}/front-250",
            release.mb_release_group_id
        );
        if verify_image_url_live(agent, &caa_url) {
            release.cover_url = caa_url;
            release.artwork_verified = true;
        }
    }
}

fn fetch_wikipedia_discography_fallback(
    agent: &ureq::Agent,
    clean_artist: &str,
    target_norm: &str,
) -> (Vec<DiscographyRelease>, String) {
    let mut wiki_url = String::new();
    let mut out: Vec<DiscographyRelease> = Vec::new();
    let candidates = [
        format!("{clean_artist} discography"),
        format!("{clean_artist} (band)"),
        clean_artist.to_string(),
    ];
    let mut resolved_title = String::new();
    for title in &candidates {
        let url = format!(
            "https://en.wikipedia.org/w/api.php?action=query&prop=extracts|info&inprop=url&explaintext=1&redirects=1&titles={}&format=json",
            urlencoding::encode(title)
        );
        if let Ok(resp) = agent.get(&url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(pages) = val.pointer("/query/pages").and_then(|v| v.as_object()) {
                    for (_pid, page) in pages {
                        if page.get("missing").is_some() {
                            continue;
                        }
                        let fullurl = page.get("fullurl").and_then(|v| v.as_str()).unwrap_or("");
                        let extract = page.get("extract").and_then(|v| v.as_str()).unwrap_or("");
                        if !fullurl.is_empty() && wiki_url.is_empty() {
                            wiki_url = fullurl.to_string();
                        }
                        if extract.to_lowercase().contains("discography")
                            || extract.to_lowercase().contains("studio albums")
                        {
                            resolved_title = page
                                .get("title")
                                .and_then(|v| v.as_str())
                                .unwrap_or("")
                                .to_string();
                            // Parse simple bulleted album/EP lines under Discography heading: "Title (YYYY)"
                            let mut in_disco = false;
                            let mut cur_cat = ("album", "Album");
                            for line in extract.lines() {
                                let t = line.trim();
                                let tl = t.to_lowercase();
                                if t.starts_with("==") && t.ends_with("==") {
                                    if tl.contains("discography") || tl.contains("studio album") {
                                        in_disco = true;
                                        cur_cat = ("album", "Album");
                                    } else if in_disco && (tl.contains("ep") || tl.contains("single")) {
                                        cur_cat = ("single", "Single");
                                    } else if in_disco && (tl.contains("collab") || tl.contains("split")) {
                                        cur_cat = ("collaboration", "Collaboration");
                                    } else if in_disco && !t.starts_with("===") {
                                        in_disco = false;
                                    }
                                    continue;
                                }
                                if !in_disco || t.is_empty() || t.len() > 110 {
                                    continue;
                                }
                                // Match "Album Name (2013)" style lines
                                if let (Some(open), Some(close)) = (t.rfind('('), t.rfind(')')) {
                                    if close > open + 4 {
                                        let inside = &t[open + 1..close];
                                        let yr: String = inside
                                            .chars()
                                            .take_while(|c| c.is_ascii_digit())
                                            .collect();
                                        if yr.len() == 4 {
                                            let raw_name = t[..open].trim().trim_matches('"').trim_matches('\'');
                                            if !raw_name.is_empty() && !is_garbage_release_title(raw_name) {
                                                let mut rel = DiscographyRelease {
                                                    id: format!("wiki:{}", normalize_release_title_key(raw_name)),
                                                    title: clean_release_display_title(raw_name),
                                                    artist_credit: clean_artist.to_string(),
                                                    release_type: cur_cat.1.to_string(),
                                                    category: cur_cat.0.to_string(),
                                                    release_year: yr.clone(),
                                                    release_date: yr,
                                                    track_count: 0,
                                                    cover_url: String::new(),
                                                    artwork_verified: false,
                                                    source: "Wikipedia".to_string(),
                                                    mb_release_group_id: String::new(),
                                                    deezer_album_id: 0,
                                                    itunes_collection_id: 0,
                                                };
                                                if out.len() < 8 {
                                                    verify_single_release_artwork(agent, &mut rel, clean_artist, target_norm);
                                                    out.push(rel);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            if !out.is_empty() {
                                break;
                            }
                        }
                    }
                }
            }
        }
        if !resolved_title.is_empty() && !out.is_empty() {
            break;
        }
    }
    (out, wiki_url)
}

pub fn fetch_artist_discography(artist_name: &str) -> Result<ArtistDiscography, String> {
    let trimmed = artist_name.trim();
    if trimmed.is_empty() {
        return Err("Missing artist name.".to_string());
    }
    let bounded: String = trimmed.chars().take(160).collect();
    let clean_artist = clean_artist_name(&bounded);
    let target_norm = normalize_disco_artist(&clean_artist);
    if target_norm.is_empty() {
        return Err("Invalid artist name.".to_string());
    }

    let agent = metadata_agent();

    // Fetch MusicBrainz, Deezer, and iTunes in parallel for low latency
    let (mb_list, dz_list, it_list) = std::thread::scope(|s| {
        let h_mb = s.spawn(|| fetch_musicbrainz_discography(agent, &clean_artist, &target_norm));
        let h_dz = s.spawn(|| fetch_deezer_discography(agent, &clean_artist, &target_norm));
        let h_it = s.spawn(|| fetch_itunes_discography(agent, &clean_artist, &target_norm));
        (
            h_mb.join().unwrap_or_default(),
            h_dz.join().unwrap_or_default(),
            h_it.join().unwrap_or_default(),
        )
    });

    let mut sources_used: Vec<String> = Vec::new();
    if !mb_list.is_empty() {
        sources_used.push("MusicBrainz".to_string());
    }
    if !dz_list.is_empty() {
        sources_used.push("Deezer".to_string());
    }
    if !it_list.is_empty() {
        sources_used.push("Apple".to_string());
    }

    // Deduplicate & merge by normalized title key, preserving authoritative MusicBrainz type & verified Apple/Deezer artwork
    let mut merged: HashMap<String, DiscographyRelease> = HashMap::new();

    // 1. Seed with MusicBrainz release groups (most authoritative Album / EP / Single / Collaboration taxonomy)
    for rel in mb_list {
        let key = normalize_release_title_key(&rel.title);
        if key.is_empty() {
            continue;
        }
        merged.entry(key).or_insert(rel);
    }

    // 2. Merge Deezer (verified CDN cover art + deezer_album_id + recent singles)
    for rel in dz_list {
        let key = normalize_release_title_key(&rel.title);
        if key.is_empty() {
            continue;
        }
        if let Some(existing) = merged.get_mut(&key) {
            if existing.deezer_album_id == 0 && rel.deezer_album_id > 0 {
                existing.deezer_album_id = rel.deezer_album_id;
            }
            if !existing.artwork_verified && rel.artwork_verified && !rel.cover_url.is_empty() {
                existing.cover_url = rel.cover_url;
                existing.artwork_verified = true;
            }
            if existing.release_date.len() < rel.release_date.len() {
                existing.release_date = rel.release_date;
                if existing.release_year.is_empty() {
                    existing.release_year = rel.release_year;
                }
            }
            if rel.category == "collaboration" && existing.category != "collaboration" {
                existing.category = "collaboration".to_string();
                existing.release_type = "Collaboration".to_string();
                if rel.artist_credit.len() > existing.artist_credit.len() {
                    existing.artist_credit = rel.artist_credit;
                }
            }
            if !existing.source.contains("Deezer") {
                existing.source = format!("{} + Deezer", existing.source);
            }
        } else {
            merged.insert(key, rel);
        }
    }

    // 3. Merge iTunes / Apple (crisp 600x600 verified artwork + itunes_collection_id + track_count)
    for rel in it_list {
        let key = normalize_release_title_key(&rel.title);
        if key.is_empty() {
            continue;
        }
        if let Some(existing) = merged.get_mut(&key) {
            if existing.itunes_collection_id == 0 && rel.itunes_collection_id > 0 {
                existing.itunes_collection_id = rel.itunes_collection_id;
            }
            if existing.track_count == 0 && rel.track_count > 0 {
                existing.track_count = rel.track_count;
            }
            // Prefer verified 600x600 Apple artwork over smaller or missing artwork
            if rel.artwork_verified && !rel.cover_url.is_empty() {
                existing.cover_url = rel.cover_url;
                existing.artwork_verified = true;
            }
            if existing.release_date.len() < rel.release_date.len() {
                existing.release_date = rel.release_date;
                if existing.release_year.is_empty() {
                    existing.release_year = rel.release_year;
                }
            }
            if rel.category == "collaboration" && existing.category != "collaboration" {
                existing.category = "collaboration".to_string();
                existing.release_type = "Collaboration".to_string();
                if rel.artist_credit.len() > existing.artist_credit.len() {
                    existing.artist_credit = rel.artist_credit;
                }
            }
            if !existing.source.contains("Apple") {
                existing.source = format!("{} + Apple", existing.source);
            }
        } else {
            merged.insert(key, rel);
        }
    }

    // 4. Wikipedia fallback only when primary music databases returned very sparse results
    let mut wikipedia_url = String::new();
    if merged.len() < 3 {
        let (wiki_list, wurl) = fetch_wikipedia_discography_fallback(agent, &clean_artist, &target_norm);
        wikipedia_url = wurl;
        if !wiki_list.is_empty() {
            sources_used.push("Wikipedia".to_string());
            for rel in wiki_list {
                let key = normalize_release_title_key(&rel.title);
                if !key.is_empty() {
                    merged.entry(key).or_insert(rel);
                }
            }
        }
    }

    let mut all_releases: Vec<DiscographyRelease> = merged.into_values().collect();

    // 5. Targeted artwork verification for top MusicBrainz-only releases still missing verified art (capped to 6 for speed)
    let mut missing_indices: Vec<usize> = all_releases
        .iter()
        .enumerate()
        .filter(|(_, r)| !r.artwork_verified)
        .map(|(i, _)| i)
        .collect();
    missing_indices.sort_by(|&a, &b| {
        let prio = |c: &str| match c {
            "album" => 0,
            "collaboration" => 1,
            _ => 2,
        };
        prio(&all_releases[a].category)
            .cmp(&prio(&all_releases[b].category))
            .then_with(|| all_releases[b].release_year.cmp(&all_releases[a].release_year))
    });
    for idx in missing_indices.into_iter().take(6) {
        verify_single_release_artwork(agent, &mut all_releases[idx], &clean_artist, &target_norm);
    }

    // Partition cleanly into Albums, Singles & EPs, and Collaborations
    let mut albums: Vec<DiscographyRelease> = Vec::new();
    let mut singles: Vec<DiscographyRelease> = Vec::new();
    let mut collaborations: Vec<DiscographyRelease> = Vec::new();

    for rel in all_releases {
        match rel.category.as_str() {
            "album" => albums.push(rel),
            "collaboration" => collaborations.push(rel),
            _ => singles.push(rel),
        }
    }

    let sort_releases = |list: &mut Vec<DiscographyRelease>| {
        list.sort_by(|a, b| {
            // Verified artwork first so cards are crisp and accurate, then newest year descending, then title
            b.artwork_verified
                .cmp(&a.artwork_verified)
                .then_with(|| b.release_year.cmp(&a.release_year))
                .then_with(|| b.release_date.cmp(&a.release_date))
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
        });
    };

    sort_releases(&mut albums);
    sort_releases(&mut singles);
    sort_releases(&mut collaborations);

    albums.truncate(40);
    singles.truncate(48);
    collaborations.truncate(36);

    Ok(ArtistDiscography {
        artist_name: clean_artist,
        albums,
        singles,
        collaborations,
        sources_used,
        wikipedia_url,
    })
}

pub fn fetch_release_tracks(
    artist_name: &str,
    release_title: &str,
    itunes_collection_id: u64,
    deezer_album_id: u64,
    mb_release_group_id: &str,
) -> Result<Vec<DiscographyTrack>, String> {
    let agent = metadata_agent();
    let clean_artist = clean_artist_name(artist_name);
    let clean_title = release_title.trim();
    let target_norm = normalize_disco_artist(&clean_artist);
    let target_rel = normalize_release_title_key(clean_title);

    let title_matches = |cand: &str| -> bool {
        let c = normalize_release_title_key(cand);
        if c.is_empty() || target_rel.is_empty() {
            return false;
        }
        c == target_rel || c.starts_with(&target_rel) || target_rel.starts_with(&c)
    };

    let fetch_itunes_by_id = |cid: u64| -> Vec<DiscographyTrack> {
        if cid == 0 {
            return Vec::new();
        }
        let url = format!("https://itunes.apple.com/lookup?id={cid}&entity=song");
        if let Ok(resp) = agent.get(&url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
                    let mut rows: Vec<(u32, u32, DiscographyTrack)> = Vec::new();
                    for item in arr {
                        if item.get("wrapperType").and_then(|v| v.as_str()) != Some("track") {
                            continue;
                        }
                        let title = item.get("trackName").and_then(|v| v.as_str()).unwrap_or("").trim();
                        if title.is_empty() {
                            continue;
                        }
                        let disc = item.get("discNumber").and_then(|v| v.as_u64()).unwrap_or(1) as u32;
                        let num = item.get("trackNumber").and_then(|v| v.as_u64()).unwrap_or(0) as u32;
                        let dur_ms = item.get("trackTimeMillis").and_then(|v| v.as_u64()).unwrap_or(0);
                        let artist = item
                            .get("artistName")
                            .and_then(|v| v.as_str())
                            .map(decode_html_entities)
                            .filter(|s| !s.is_empty())
                            .unwrap_or_else(|| clean_artist.clone());
                        rows.push((
                            disc,
                            num,
                            DiscographyTrack {
                                track_number: num,
                                title: decode_html_entities(title),
                                artist,
                                duration_sec: dur_ms / 1000,
                            },
                        ));
                    }
                    rows.sort_by_key(|(d, n, _)| (*d, *n));
                    return rows
                        .into_iter()
                        .enumerate()
                        .map(|(i, (_, _, mut t))| {
                            if t.track_number == 0 {
                                t.track_number = (i + 1) as u32;
                            }
                            t
                        })
                        .collect();
                }
            }
        }
        Vec::new()
    };

    let fetch_deezer_by_id = |aid: u64| -> Vec<DiscographyTrack> {
        if aid == 0 {
            return Vec::new();
        }
        let url = format!("https://api.deezer.com/album/{aid}/tracks?limit=100");
        if let Ok(resp) = agent.get(&url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                    return arr
                        .iter()
                        .enumerate()
                        .filter_map(|(i, item)| {
                            let title = item.get("title").and_then(|v| v.as_str())?.trim();
                            if title.is_empty() {
                                return None;
                            }
                            let artist = item
                                .pointer("/artist/name")
                                .and_then(|v| v.as_str())
                                .map(decode_html_entities)
                                .filter(|s| !s.is_empty())
                                .unwrap_or_else(|| clean_artist.clone());
                            let dur = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
                            Some(DiscographyTrack {
                                track_number: (i + 1) as u32,
                                title: decode_html_entities(title),
                                artist,
                                duration_sec: dur,
                            })
                        })
                        .collect();
                }
            }
        }
        Vec::new()
    };

    // 1. Direct iTunes Lookup by verified collectionId
    if itunes_collection_id > 0 {
        let tracks = fetch_itunes_by_id(itunes_collection_id);
        if !tracks.is_empty() {
            return Ok(tracks);
        }
    }

    // 2. Direct Deezer Album Tracks by verified albumId
    if deezer_album_id > 0 {
        let tracks = fetch_deezer_by_id(deezer_album_id);
        if !tracks.is_empty() {
            return Ok(tracks);
        }
    }

    // 3. Cross-reference iTunes Search by Artist + Album Title
    if !clean_artist.is_empty() && !clean_title.is_empty() {
        let search_url = format!(
            "https://itunes.apple.com/search?term={}&entity=album&limit=10",
            urlencoding::encode(&format!("{clean_artist} {clean_title}"))
        );
        if let Ok(resp) = agent.get(&search_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(arr) = val.get("results").and_then(|v| v.as_array()) {
                    for item in arr {
                        let a = item.get("artistName").and_then(|v| v.as_str()).unwrap_or("");
                        let t = item.get("collectionName").and_then(|v| v.as_str()).unwrap_or("");
                        if (artist_matches_strict(a, &target_norm) || artist_is_collaborator_credit(a, &target_norm))
                            && title_matches(t)
                        {
                            let cid = item.get("collectionId").and_then(|v| v.as_u64()).unwrap_or(0);
                            if cid > 0 && cid != itunes_collection_id {
                                let tracks = fetch_itunes_by_id(cid);
                                if !tracks.is_empty() {
                                    return Ok(tracks);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 4. Cross-reference Deezer Album Search by Artist + Album Title
    if !clean_artist.is_empty() && !clean_title.is_empty() {
        let search_url = format!(
            "https://api.deezer.com/search/album?q={}&limit=10",
            urlencoding::encode(&format!("{clean_artist} {clean_title}"))
        );
        if let Ok(resp) = agent.get(&search_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
                    for item in arr {
                        let a = item.pointer("/artist/name").and_then(|v| v.as_str()).unwrap_or("");
                        let t = item.get("title").and_then(|v| v.as_str()).unwrap_or("");
                        if (artist_matches_strict(a, &target_norm) || artist_is_collaborator_credit(a, &target_norm))
                            && title_matches(t)
                        {
                            let aid = item.get("id").and_then(|v| v.as_u64()).unwrap_or(0);
                            if aid > 0 && aid != deezer_album_id {
                                let tracks = fetch_deezer_by_id(aid);
                                if !tracks.is_empty() {
                                    return Ok(tracks);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // 5. MusicBrainz Release Tracklist fallback (validated UUID only)
    if is_valid_mbid(mb_release_group_id) {
        let rg_url = format!(
            "https://musicbrainz.org/ws/2/release?release-group={}&inc=recordings&fmt=json&limit=3",
            urlencoding::encode(mb_release_group_id.trim())
        );
        if let Ok(resp) = agent.get(&rg_url).call() {
            if let Ok(val) = resp.into_json::<serde_json::Value>() {
                if let Some(releases) = val.get("releases").and_then(|v| v.as_array()) {
                    for rel in releases {
                        if let Some(media) = rel.get("media").and_then(|v| v.as_array()) {
                            let mut tracks: Vec<DiscographyTrack> = Vec::new();
                            for disc in media {
                                if let Some(tlist) = disc.get("tracks").and_then(|v| v.as_array()) {
                                    for tr in tlist {
                                        let title = tr.get("title").and_then(|v| v.as_str()).unwrap_or("").trim();
                                        if title.is_empty() {
                                            continue;
                                        }
                                        let dur_ms = tr
                                            .get("length")
                                            .and_then(|v| v.as_u64())
                                            .or_else(|| tr.pointer("/recording/length").and_then(|v| v.as_u64()))
                                            .unwrap_or(0);
                                        tracks.push(DiscographyTrack {
                                            track_number: (tracks.len() + 1) as u32,
                                            title: decode_html_entities(title),
                                            artist: clean_artist.clone(),
                                            duration_sec: dur_ms / 1000,
                                        });
                                    }
                                }
                            }
                            if !tracks.is_empty() {
                                return Ok(tracks);
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(Vec::new())
}

