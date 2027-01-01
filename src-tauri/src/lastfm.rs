use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::time::Duration;

const LASTFM_API_URL: &str = "https://ws.audioscrobbler.com/2.0/";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct PendingLastfmScrobble {
    pub artist: String,
    pub track: String,
    #[serde(default)]
    pub album: String,
    pub timestamp: u64,
    #[serde(default)]
    pub duration_sec: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LastfmSessionInfo {
    pub username: String,
    pub session_key: String,
    pub subscriber: bool,
}

pub fn embedded_api_key() -> &'static str {
    match option_env!("FREQ_LASTFM_API_KEY") {
        Some(v) => v.trim(),
        None => "",
    }
}

pub fn embedded_api_secret() -> &'static str {
    match option_env!("FREQ_LASTFM_API_SECRET") {
        Some(v) => v.trim(),
        None => "",
    }
}

pub fn has_embedded_credentials() -> bool {
    !embedded_api_key().is_empty() && !embedded_api_secret().is_empty()
}

pub fn resolve_credentials(custom_key: &str, custom_secret: &str) -> Option<(String, String)> {
    let ck = custom_key.trim();
    let cs = custom_secret.trim();
    if !ck.is_empty() && !cs.is_empty() {
        return Some((ck.to_string(), cs.to_string()));
    }
    let ek = embedded_api_key();
    let es = embedded_api_secret();
    if !ek.is_empty() && !es.is_empty() {
        return Some((ek.to_string(), es.to_string()));
    }
    if let (Ok(env_k), Ok(env_s)) = (
        std::env::var("FREQ_LASTFM_API_KEY"),
        std::env::var("FREQ_LASTFM_API_SECRET"),
    ) {
        let tk = env_k.trim();
        let ts = env_s.trim();
        if !tk.is_empty() && !ts.is_empty() {
            return Some((tk.to_string(), ts.to_string()));
        }
    }
    None
}

pub fn resolve_api_key_only(custom_key: &str) -> Option<String> {
    let ck = custom_key.trim();
    if !ck.is_empty() {
        return Some(ck.to_string());
    }
    let ek = embedded_api_key();
    if !ek.is_empty() {
        return Some(ek.to_string());
    }
    if let Ok(env_k) = std::env::var("FREQ_LASTFM_API_KEY") {
        let tk = env_k.trim();
        if !tk.is_empty() {
            return Some(tk.to_string());
        }
    }
    None
}

fn lastfm_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        let ua = format!(
            "FREQ/{} (https://github.com/supermassive1/FREQ)",
            env!("CARGO_PKG_VERSION")
        );
        ureq::AgentBuilder::new()
            .timeout(Duration::from_secs(8))
            .user_agent(&ua)
            .build()
    })
}

/// Compact, zero-dependency RFC 1321 MD5 implementation strictly for Last.fm `api_sig` signing.
fn md5_hex(input: &[u8]) -> String {
    const S: [u32; 64] = [
        7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
        5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
        4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
        6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
    ];
    const K: [u32; 64] = [
        0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
        0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
        0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
        0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
        0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
        0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
        0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
        0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
    ];

    let mut a0: u32 = 0x67452301;
    let mut b0: u32 = 0xefcdab89;
    let mut c0: u32 = 0x98badcfe;
    let mut d0: u32 = 0x10325476;

    let bit_len = (input.len() as u64).wrapping_mul(8);
    let mut msg = Vec::with_capacity(input.len() + 72);
    msg.extend_from_slice(input);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_le_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut m = [0u32; 16];
        for (i, word) in m.iter_mut().enumerate() {
            let base = i * 4;
            *word = u32::from_le_bytes([chunk[base], chunk[base + 1], chunk[base + 2], chunk[base + 3]]);
        }
        let (mut a, mut b, mut c, mut d) = (a0, b0, c0, d0);
        for i in 0..64 {
            let (f, g) = match i {
                0..=15 => ((b & c) | ((!b) & d), i),
                16..=31 => ((d & b) | ((!d) & c), (5 * i + 1) % 16),
                32..=47 => (b ^ c ^ d, (3 * i + 5) % 16),
                _ => (c ^ (b | (!d)), (7 * i) % 16),
            };
            let temp = d;
            d = c;
            c = b;
            let sum = a.wrapping_add(f).wrapping_add(K[i]).wrapping_add(m[g]);
            b = b.wrapping_add(sum.rotate_left(S[i]));
            a = temp;
        }
        a0 = a0.wrapping_add(a);
        b0 = b0.wrapping_add(b);
        c0 = c0.wrapping_add(c);
        d0 = d0.wrapping_add(d);
    }

    let mut digest = [0u8; 16];
    digest[0..4].copy_from_slice(&a0.to_le_bytes());
    digest[4..8].copy_from_slice(&b0.to_le_bytes());
    digest[8..12].copy_from_slice(&c0.to_le_bytes());
    digest[12..16].copy_from_slice(&d0.to_le_bytes());

    let mut hex = String::with_capacity(32);
    for byte in digest {
        use std::fmt::Write;
        let _ = write!(&mut hex, "{byte:02x}");
    }
    hex
}

fn sign_params(params: &BTreeMap<String, String>, secret: &str) -> String {
    let mut raw = String::new();
    for (k, v) in params {
        if k == "format" || k == "callback" {
            continue;
        }
        raw.push_str(k);
        raw.push_str(v);
    }
    raw.push_str(secret);
    md5_hex(raw.as_bytes())
}

fn parse_lastfm_error(val: &Value) -> Option<String> {
    if let Some(err_code) = val.get("error").and_then(|v| v.as_i64()) {
        let msg = val
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Last.fm API error");
        return Some(format!("Last.fm error {err_code}: {msg}"));
    }
    None
}

fn post_signed(mut params: BTreeMap<String, String>, secret: &str) -> Result<Value, String> {
    let sig = sign_params(&params, secret);
    params.insert("api_sig".to_string(), sig);
    params.insert("format".to_string(), "json".to_string());

    let body = params
        .iter()
        .map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v)))
        .collect::<Vec<_>>()
        .join("&");

    let resp = match lastfm_agent()
        .post(LASTFM_API_URL)
        .set("Content-Type", "application/x-www-form-urlencoded")
        .send_string(&body)
    {
        Ok(r) => r,
        Err(ureq::Error::Status(code, r)) => {
            if let Ok(v) = r.into_json::<Value>() {
                if let Some(msg) = parse_lastfm_error(&v) {
                    return Err(msg);
                }
            }
            return Err(format!("Last.fm HTTP {code}"));
        }
        Err(e) => return Err(format!("Last.fm network error: {e}")),
    };

    let val: Value = resp
        .into_json()
        .map_err(|e| format!("Failed to parse Last.fm JSON: {e}"))?;
    if let Some(err) = parse_lastfm_error(&val) {
        return Err(err);
    }
    Ok(val)
}

pub fn request_auth_token(api_key: &str, api_secret: &str) -> Result<(String, String), String> {
    let mut params = BTreeMap::new();
    params.insert("method".to_string(), "auth.getToken".to_string());
    params.insert("api_key".to_string(), api_key.trim().to_string());

    let val = post_signed(params, api_secret.trim())?;
    let token = val
        .get("token")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| "Last.fm did not return an auth token.".to_string())?;

    let auth_url = format!(
        "https://www.last.fm/api/auth/?api_key={}&token={}",
        urlencoding::encode(api_key.trim()),
        urlencoding::encode(&token)
    );
    Ok((token, auth_url))
}

pub fn exchange_token_for_session(
    api_key: &str,
    api_secret: &str,
    token: &str,
) -> Result<LastfmSessionInfo, String> {
    let clean_tok = token.trim();
    if clean_tok.is_empty() {
        return Err("No pending Last.fm auth token found. Click Connect Last.fm first.".to_string());
    }
    let mut params = BTreeMap::new();
    params.insert("method".to_string(), "auth.getSession".to_string());
    params.insert("api_key".to_string(), api_key.trim().to_string());
    params.insert("token".to_string(), clean_tok.to_string());

    let val = post_signed(params, api_secret.trim())?;
    let sess = val
        .get("session")
        .ok_or_else(|| "Last.fm session missing from response. Make sure you clicked 'Yes, allow access' in your browser.".to_string())?;
    let username = sess
        .get("name")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let session_key = sess
        .get("key")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let subscriber = sess
        .get("subscriber")
        .and_then(|v| v.as_i64().or_else(|| v.as_str().and_then(|s| s.parse::<i64>().ok())))
        .unwrap_or(0)
        > 0;

    if session_key.is_empty() {
        return Err("Last.fm returned an empty session key.".to_string());
    }
    Ok(LastfmSessionInfo {
        username,
        session_key,
        subscriber,
    })
}

pub fn update_now_playing(
    api_key: &str,
    api_secret: &str,
    session_key: &str,
    artist: &str,
    track: &str,
    album: &str,
    duration_sec: u32,
) -> Result<(), String> {
    let a = artist.trim();
    let t = track.trim();
    if a.is_empty() || t.is_empty() || session_key.trim().is_empty() {
        return Ok(());
    }
    let mut params = BTreeMap::new();
    params.insert("method".to_string(), "track.updateNowPlaying".to_string());
    params.insert("api_key".to_string(), api_key.trim().to_string());
    params.insert("sk".to_string(), session_key.trim().to_string());
    params.insert("artist".to_string(), a.to_string());
    params.insert("track".to_string(), t.to_string());
    let alb = album.trim();
    if !alb.is_empty()
        && !alb.eq_ignore_ascii_case("YouTube Music")
        && !alb.starts_with("Suggested")
        && !alb.starts_with("Discover")
        && !alb.starts_with("Scene Radio")
    {
        params.insert("album".to_string(), alb.to_string());
    }
    if duration_sec >= 20 {
        params.insert("duration".to_string(), duration_sec.to_string());
    }
    let _ = post_signed(params, api_secret.trim())?;
    Ok(())
}

pub fn scrobble_single(
    api_key: &str,
    api_secret: &str,
    session_key: &str,
    entry: &PendingLastfmScrobble,
) -> Result<(), String> {
    let a = entry.artist.trim();
    let t = entry.track.trim();
    if a.is_empty() || t.is_empty() || session_key.trim().is_empty() {
        return Ok(());
    }
    let mut params = BTreeMap::new();
    params.insert("method".to_string(), "track.scrobble".to_string());
    params.insert("api_key".to_string(), api_key.trim().to_string());
    params.insert("sk".to_string(), session_key.trim().to_string());
    params.insert("artist".to_string(), a.to_string());
    params.insert("track".to_string(), t.to_string());
    params.insert("timestamp".to_string(), entry.timestamp.to_string());
    let alb = entry.album.trim();
    if !alb.is_empty()
        && !alb.eq_ignore_ascii_case("YouTube Music")
        && !alb.starts_with("Suggested")
        && !alb.starts_with("Discover")
        && !alb.starts_with("Scene Radio")
    {
        params.insert("album".to_string(), alb.to_string());
    }
    if entry.duration_sec >= 20 {
        params.insert("duration".to_string(), entry.duration_sec.to_string());
    }
    let _ = post_signed(params, api_secret.trim())?;
    Ok(())
}

/// Queries Last.fm `artist.getSimilar` for listener-overlap peer artists and match scores (`0.0..=1.0`).
/// Replaces the brittle Music-Map HTML scraper with structured JSON when a Last.fm API key is available.
pub fn fetch_similar_artists_with_scores(
    custom_api_key: &str,
    artist: &str,
    limit: usize,
) -> Vec<(String, f32)> {
    let clean = artist.trim();
    if clean.len() < 2 {
        return Vec::new();
    }
    let Some(api_key) = resolve_api_key_only(custom_api_key) else {
        return Vec::new();
    };
    let lim = limit.clamp(4, 100);
    let url = format!(
        "{LASTFM_API_URL}?method=artist.getsimilar&artist={}&api_key={}&limit={lim}&autocorrect=1&format=json",
        urlencoding::encode(clean),
        urlencoding::encode(&api_key)
    );
    let Ok(resp) = lastfm_agent().get(&url).call() else {
        return Vec::new();
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return Vec::new();
    };
    let Some(arr) = val
        .get("similarartists")
        .and_then(|s| s.get("artist"))
        .and_then(|a| a.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    for item in arr {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if name.len() < 2 {
            continue;
        }
        let score = item
            .get("match")
            .and_then(|v| {
                v.as_f64()
                    .map(|f| f as f32)
                    .or_else(|| v.as_str().and_then(|s| s.parse::<f32>().ok()))
            })
            .unwrap_or(0.5);
        out.push((name, score.clamp(0.0, 1.0)));
    }
    out
}
// ============================================================================
// v0.5.2: Artist Orbit & Genre Iceberg (Last.fm Graph + Depth Strata)
// ============================================================================

#[derive(Debug, Clone, serde::Serialize)]
pub struct OrbitNode {
    pub name: String,
    pub similarity: f32,
    pub origin_similarity: f32,
    pub ring: u8,
    pub genre: String,
    pub quadrant: u8, // 0 = NW, 1 = NE, 2 = SW, 3 = SE
    pub url: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct ArtistOrbitResult {
    pub center: String,
    pub origin: String,
    pub origin_genre: String,
    pub center_tags: Vec<String>,
    pub corner_genres: Vec<String>, // [NW, NE, SW, SE]
    pub nodes: Vec<OrbitNode>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct IcebergArtist {
    pub name: String,
    pub rank: usize,
    pub depth_score: u8,
    pub url: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct IcebergTier {
    pub tier: u8,
    pub label: String,
    pub subtitle: String,
    pub artists: Vec<IcebergArtist>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct GenreIcebergResult {
    pub genre: String,
    pub total_scanned: usize,
    pub tiers: Vec<IcebergTier>,
}

fn orbit_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, ArtistOrbitResult)>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, ArtistOrbitResult)>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn origin_similar_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, std::collections::HashMap<String, f32>, Vec<String>)>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, std::collections::HashMap<String, f32>, Vec<String>)>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn artist_tags_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, Vec<String>)>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, Vec<String>)>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn iceberg_cache() -> &'static std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, GenreIcebergResult)>> {
    static CACHE: std::sync::OnceLock<std::sync::Mutex<std::collections::HashMap<String, (std::time::Instant, GenreIcebergResult)>>> = std::sync::OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(std::collections::HashMap::new()))
}

fn is_noise_tag(tag: &str) -> bool {
    let t = tag.trim().to_ascii_lowercase();
    t.len() < 2
        || t == "seen live"
        || t == "favorites"
        || t == "favourites"
        || t == "my favorite"
        || t == "awesome"
        || t == "albums i own"
        || t == "spotify"
        || t == "under 2000 listeners"
}

fn is_generic_corner_tag(tag: &str) -> bool {
    let t = tag.trim().to_ascii_lowercase();
    matches!(
        t.as_str(),
        "british"
            | "uk"
            | "english"
            | "american"
            | "usa"
            | "canadian"
            | "australian"
            | "swedish"
            | "german"
            | "french"
            | "irish"
            | "male vocalists"
            | "female vocalists"
            | "duo"
            | "all"
            | "music"
            | "2010s"
            | "2020s"
            | "2000s"
            | "90s"
            | "80s"
            | "chill"
            | "mellow"
            | "sad"
    )
}

fn format_genre_label(raw: &str) -> String {
    raw.split_whitespace()
        .map(|word| {
            word.split('-')
                .map(|part| {
                    let mut chars = part.chars();
                    match chars.next() {
                        Some(first) => {
                            let mut s = first.to_uppercase().to_string();
                            s.push_str(&chars.as_str().to_lowercase());
                            s
                        }
                        None => String::new(),
                    }
                })
                .collect::<Vec<_>>()
                .join("-")
        })
        .collect::<Vec<_>>()
        .join(" ")
}

fn fetch_artist_top_tags(api_key: &str, artist: &str, limit: usize) -> Vec<String> {
    let key = artist.trim().to_ascii_lowercase();
    if let Ok(guard) = artist_tags_cache().lock() {
        if let Some((ts, cached)) = guard.get(&key) {
            if ts.elapsed().as_secs() < 3600 {
                return cached.iter().take(limit).cloned().collect();
            }
        }
    }
    let url = format!(
        "{LASTFM_API_URL}?method=artist.gettoptags&artist={}&api_key={}&autocorrect=1&format=json",
        urlencoding::encode(artist),
        urlencoding::encode(api_key)
    );
    let Ok(resp) = lastfm_agent().get(&url).call() else {
        return Vec::new();
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return Vec::new();
    };
    let Some(arr) = val
        .get("toptags")
        .and_then(|t| t.get("tag"))
        .and_then(|a| a.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for item in arr {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim();
        if name.is_empty() || is_noise_tag(name) {
            continue;
        }
        if !out.iter().any(|x: &String| x.eq_ignore_ascii_case(name)) {
            out.push(name.to_string());
        }
        if out.len() >= 8 {
            break;
        }
    }
    if !out.is_empty() {
        if let Ok(mut guard) = artist_tags_cache().lock() {
            if guard.len() > 256 {
                guard.clear();
            }
            guard.insert(key, (std::time::Instant::now(), out.clone()));
        }
    }
    out.into_iter().take(limit).collect()
}

fn fetch_origin_profile_cached(
    custom_api_key: &str,
    api_key: &str,
    origin: &str,
) -> (std::collections::HashMap<String, f32>, Vec<String>) {
    let key = origin.trim().to_ascii_lowercase();
    if let Ok(guard) = origin_similar_cache().lock() {
        if let Some((ts, map, tags)) = guard.get(&key) {
            if ts.elapsed().as_secs() < 1800 {
                return (map.clone(), tags.clone());
            }
        }
    }
    let peers = fetch_similar_artists_with_scores(custom_api_key, origin, 100);
    let mut map = std::collections::HashMap::with_capacity(peers.len());
    for (name, score) in peers {
        map.insert(name.to_ascii_lowercase(), score.clamp(0.0, 1.0));
    }
    let tags = fetch_artist_top_tags(api_key, origin, 8);
    if !map.is_empty() || !tags.is_empty() {
        if let Ok(mut guard) = origin_similar_cache().lock() {
            if guard.len() > 48 {
                guard.clear();
            }
            guard.insert(key, (std::time::Instant::now(), map.clone(), tags.clone()));
        }
    }
    (map, tags)
}

pub fn clear_orbit_cache_entry(artist: &str) {
    let key = artist.trim().to_ascii_lowercase();
    if let Ok(mut guard) = orbit_cache().lock() {
        guard.remove(&key);
    }
    if let Ok(mut guard) = origin_similar_cache().lock() {
        guard.remove(&key);
    }
}

pub fn clear_iceberg_cache_entry(genre: &str) {
    let key = genre.trim().to_ascii_lowercase();
    if let Ok(mut guard) = iceberg_cache().lock() {
        guard.remove(&key);
    }
}

fn tag_overlap_similarity(a: &[String], b: &[String]) -> f32 {
    if a.is_empty() || b.is_empty() {
        return 0.16;
    }
    let set_a: std::collections::HashSet<String> = a.iter().map(|s| s.to_ascii_lowercase()).collect();
    let set_b: std::collections::HashSet<String> = b.iter().map(|s| s.to_ascii_lowercase()).collect();
    let inter = set_a.intersection(&set_b).count() as f32;
    let union = set_a.union(&set_b).count().max(1) as f32;
    (0.08 + 0.36 * (inter / union)).clamp(0.08, 0.44)
}

fn pick_primary_genre(tags: &[String], fallback: &str) -> String {
    for t in tags {
        if !is_generic_corner_tag(t) {
            return format_genre_label(t);
        }
    }
    if let Some(first) = tags.first() {
        return format_genre_label(first);
    }
    format_genre_label(fallback)
}

fn compute_corners_and_quadrants(
    nodes: &mut [OrbitNode],
    node_tags_list: &[Vec<String>],
    center_tags: &[String],
    origin_genre: &str,
) -> Vec<String> {
    let origin_lc = origin_genre.trim().to_ascii_lowercase();
    let mut freq: std::collections::HashMap<String, (String, usize)> = std::collections::HashMap::new();

    for (idx, tags) in node_tags_list.iter().enumerate() {
        let weight = if nodes.get(idx).map(|n| n.ring).unwrap_or(2) == 3 {
            3
        } else if nodes.get(idx).map(|n| n.ring).unwrap_or(2) == 2 {
            2
        } else {
            1
        };
        for t in tags.iter().take(4) {
            if is_generic_corner_tag(t) {
                continue;
            }
            let lc = t.to_ascii_lowercase();
            let entry = freq.entry(lc).or_insert_with(|| (format_genre_label(t), 0));
            entry.1 += weight;
        }
    }

    let mut ranked: Vec<(String, String, usize)> = freq
        .into_iter()
        .map(|(lc, (disp, score))| (lc, disp, score))
        .collect();
    ranked.sort_by(|a, b| {
        let a_is_origin = a.0 == origin_lc;
        let b_is_origin = b.0 == origin_lc;
        a_is_origin.cmp(&b_is_origin).then_with(|| b.2.cmp(&a.2))
    });

    let mut corners: Vec<String> = Vec::with_capacity(4);
    let mut corner_lcs: Vec<String> = Vec::with_capacity(4);
    for (lc, disp, _) in ranked {
        if corner_lcs.contains(&lc) {
            continue;
        }
        corner_lcs.push(lc);
        corners.push(disp);
        if corners.len() >= 4 {
            break;
        }
    }
    for t in center_tags {
        if corners.len() >= 4 {
            break;
        }
        if is_generic_corner_tag(t) {
            continue;
        }
        let lc = t.to_ascii_lowercase();
        if !corner_lcs.contains(&lc) {
            corner_lcs.push(lc);
            corners.push(format_genre_label(t));
        }
    }
    let fallbacks = ["Indie", "Alternative", "Acoustic", "Atmospheric"];
    for fb in fallbacks {
        if corners.len() >= 4 {
            break;
        }
        let lc = fb.to_ascii_lowercase();
        if !corner_lcs.contains(&lc) {
            corner_lcs.push(lc);
            corners.push(fb.to_string());
        }
    }

    let mut q_counts = [0usize; 4];
    for (idx, node) in nodes.iter_mut().enumerate() {
        let tags = node_tags_list.get(idx).map(|v| v.as_slice()).unwrap_or(&[]);
        let mut best_q: Option<usize> = None;
        for t in tags {
            let t_lc = t.to_ascii_lowercase();
            if let Some(pos) = corner_lcs.iter().position(|c| c == &t_lc) {
                best_q = Some(pos);
                break;
            }
        }
        let q = match best_q {
            Some(pos) if q_counts[pos] < 8 => pos,
            _ => q_counts
                .iter()
                .enumerate()
                .min_by_key(|&(_, &cnt)| cnt)
                .map(|(i, _)| i)
                .unwrap_or(idx % 4),
        };
        q_counts[q] += 1;
        node.quadrant = q as u8;
        if node.genre.is_empty() {
            node.genre = corners.get(q).cloned().unwrap_or_default();
        }
    }

    corners
}

pub fn fetch_artist_orbit(
    custom_api_key: &str,
    artist: &str,
    origin_artist: Option<&str>,
) -> Result<ArtistOrbitResult, String> {
    let clean = artist.trim();
    if clean.len() < 2 {
        return Err("Enter an artist name to map their orbit.".to_string());
    }
    let origin_clean = origin_artist
        .map(str::trim)
        .filter(|s| s.len() >= 2)
        .unwrap_or(clean);
    let api_key = resolve_api_key_only(custom_api_key)
        .ok_or_else(|| "Last.fm API key is not configured.".to_string())?;

    let cache_key = clean.to_ascii_lowercase();
    let mut result = if let Ok(guard) = orbit_cache().lock() {
        guard
            .get(&cache_key)
            .filter(|(ts, _)| ts.elapsed().as_secs() < 1800)
            .map(|(_, cached)| cached.clone())
    } else {
        None
    };

    if result.is_none() {
        let center_tags = fetch_artist_top_tags(&api_key, clean, 6);
        let peers = fetch_similar_artists_with_scores(custom_api_key, clean, 24);
        if peers.is_empty() {
            return Err(format!("No similar artists found for '{clean}'."));
        }

        // Fetch top genre tags for orbiting peers in parallel (cached) so directional corners reflect real branching genres
        let peer_names: Vec<String> = peers.iter().map(|(n, _)| n.clone()).collect();
        let node_tags_list: Vec<Vec<String>> = std::thread::scope(|s| {
            let handles: Vec<_> = peer_names
                .iter()
                .map(|name| {
                    let key_ref = api_key.as_str();
                    s.spawn(move || fetch_artist_top_tags(key_ref, name, 4))
                })
                .collect();
            handles
                .into_iter()
                .map(|h| h.join().unwrap_or_default())
                .collect()
        });

        let center_primary = pick_primary_genre(&center_tags, "Alternative");
        let max_sim = peers.iter().map(|(_, s)| *s).fold(0.0_f32, f32::max);
        let min_sim = peers.iter().map(|(_, s)| *s).fold(1.0_f32, f32::min);
        let sim_span = (max_sim - min_sim).max(0.18);
        let mut nodes = Vec::with_capacity(peers.len());
        for (idx, (name, sim)) in peers.into_iter().enumerate() {
            let clamped = sim.clamp(0.04, 1.0);
            let eff_dist = (0.72 * (1.0 - clamped) + 0.28 * ((max_sim - clamped) / sim_span)).clamp(0.0, 1.0);
            let ring = if eff_dist <= 0.33 {
                1
            } else if eff_dist <= 0.66 {
                2
            } else {
                3
            };
            let tags = node_tags_list.get(idx).map(|v| v.as_slice()).unwrap_or(&[]);
            let genre = pick_primary_genre(tags, &center_primary);
            let url = format!("https://www.last.fm/music/{}", urlencoding::encode(&name));
            nodes.push(OrbitNode {
                name,
                similarity: clamped,
                origin_similarity: clamped,
                ring,
                genre,
                quadrant: (idx % 4) as u8,
                url,
            });
        }

        let corner_genres = compute_corners_and_quadrants(
            &mut nodes,
            &node_tags_list,
            &center_tags,
            &center_primary,
        );

        let fresh = ArtistOrbitResult {
            center: clean.to_string(),
            origin: clean.to_string(),
            origin_genre: center_primary,
            center_tags,
            corner_genres,
            nodes,
        };

        if let Ok(mut guard) = orbit_cache().lock() {
            if guard.len() > 64 {
                guard.clear();
            }
            guard.insert(cache_key, (std::time::Instant::now(), fresh.clone()));
        }
        result = Some(fresh);
    }

    let mut out = result.unwrap();
    out.origin = origin_clean.to_string();

    if !origin_clean.eq_ignore_ascii_case(&out.center) {
        let (origin_map, origin_tags) = fetch_origin_profile_cached(custom_api_key, &api_key, origin_clean);
        out.origin_genre = pick_primary_genre(&origin_tags, &out.origin_genre);
        let center_to_origin = origin_map
            .get(&out.center.to_ascii_lowercase())
            .copied()
            .unwrap_or_else(|| tag_overlap_similarity(&origin_tags, &out.center_tags));

        for node in &mut out.nodes {
            if node.name.eq_ignore_ascii_case(origin_clean) {
                node.origin_similarity = 1.0;
            } else if let Some(&direct) = origin_map.get(&node.name.to_ascii_lowercase()) {
                node.origin_similarity = direct.clamp(0.01, 1.0);
            } else {
                node.origin_similarity = (center_to_origin * (0.38 + 0.62 * node.similarity)).clamp(0.02, 0.90);
            }
        }
    } else {
        for node in &mut out.nodes {
            node.origin_similarity = node.similarity;
        }
    }

    Ok(out)
}

pub fn fetch_artist_top_tracks_quick(custom_api_key: &str, artist_name: &str, limit: usize) -> Vec<String> {
    let clean = artist_name.trim();
    if clean.len() < 2 {
        return Vec::new();
    }
    let Some(api_key) = resolve_api_key_only(custom_api_key) else {
        return Vec::new();
    };
    let url = format!(
        "{LASTFM_API_URL}?method=artist.gettoptracks&artist={}&api_key={}&autocorrect=1&limit={}&format=json",
        urlencoding::encode(clean),
        urlencoding::encode(&api_key),
        limit.clamp(1, 15)
    );
    let Ok(resp) = lastfm_agent().get(&url).call() else {
        return Vec::new();
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return Vec::new();
    };
    let Some(arr) = val
        .get("toptracks")
        .and_then(|t| t.get("track"))
        .and_then(|a| a.as_array())
    else {
        return Vec::new();
    };
    let mut out = Vec::with_capacity(arr.len());
    let mut seen = std::collections::HashSet::<String>::new();
    for item in arr {
        let title = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        if title.len() < 2 {
            continue;
        }
        if seen.insert(title.to_ascii_lowercase()) {
            out.push(title);
            if out.len() >= limit {
                break;
            }
        }
    }
    out
}

fn fetch_tag_artists_page(api_key: &str, genre: &str, page: usize, limit: usize) -> (Vec<(String, usize, String)>, usize) {
    let url = format!(
        "{LASTFM_API_URL}?method=tag.gettopartists&tag={}&api_key={}&page={page}&limit={limit}&format=json",
        urlencoding::encode(genre),
        urlencoding::encode(api_key)
    );
    let Ok(resp) = lastfm_agent().get(&url).call() else {
        return (Vec::new(), 0);
    };
    let Ok(val) = resp.into_json::<Value>() else {
        return (Vec::new(), 0);
    };
    let total_pages = val
        .get("topartists")
        .and_then(|t| t.get("@attr"))
        .and_then(|a| a.get("totalPages"))
        .and_then(|v| {
            v.as_str()
                .and_then(|s| s.parse::<usize>().ok())
                .or_else(|| v.as_u64().map(|n| n as usize))
        })
        .unwrap_or(0);
    let Some(arr) = val
        .get("topartists")
        .and_then(|t| t.get("artist"))
        .and_then(|a| a.as_array())
    else {
        return (Vec::new(), total_pages);
    };
    let base_rank = (page.saturating_sub(1)) * limit;
    let mut out = Vec::with_capacity(arr.len());
    for (i, item) in arr.iter().enumerate() {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        let lower = name.to_ascii_lowercase();
        if name.len() < 2 || lower == "[unknown]" || lower == "various artists" {
            continue;
        }
        let url = item
            .get("url")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .trim()
            .to_string();
        out.push((name, base_rank + i + 1, url));
    }
    (out, total_pages)
}

pub fn fetch_genre_iceberg(custom_api_key: &str, genre: &str) -> Result<GenreIcebergResult, String> {
    let clean = genre.trim();
    if clean.len() < 2 {
        return Err("Enter a genre name to dive into its iceberg.".to_string());
    }
    let cache_key = clean.to_ascii_lowercase();
    if let Ok(guard) = iceberg_cache().lock() {
        if let Some((ts, cached)) = guard.get(&cache_key) {
            if ts.elapsed().as_secs() < 1800 {
                return Ok(cached.clone());
            }
        }
    }
    let api_key = resolve_api_key_only(custom_api_key)
        .ok_or_else(|| "Last.fm API key is not configured.".to_string())?;

    // Resolve Last.fm tag spelling variants (e.g. "death core" -> "deathcore", "post rock" -> "post-rock")
    let mut tag_candidates: Vec<String> = Vec::new();
    let mut push_cand = |s: String| {
        let t = s.trim().to_string();
        if t.len() >= 2 && !tag_candidates.iter().any(|x| x.eq_ignore_ascii_case(&t)) {
            tag_candidates.push(t);
        }
    };
    let lower_q = clean.to_ascii_lowercase();
    match lower_q.as_str() {
        "dnb" | "d&b" | "drum & bass" | "drum n bass" => push_cand("drum and bass".to_string()),
        "hip-hop / rap" | "hip hop / rap" | "hiphop" => {
            push_cand("hip-hop".to_string());
            push_cand("hip hop".to_string());
        }
        "r&b" | "rnb" | "r&b / soul" => {
            push_cand("rnb".to_string());
            push_cand("soul".to_string());
        }
        "lofi" | "lo fi" | "lofi hip hop" => push_cand("lo-fi".to_string()),
        _ => {}
    }
    push_cand(clean.to_string());
    if clean.contains(' ') {
        push_cand(clean.replace(' ', ""));
        push_cand(clean.replace(' ', "-"));
    } else if clean.contains('-') {
        push_cand(clean.replace('-', " "));
        push_cand(clean.replace('-', ""));
    }

    // Page 1 reveals the genre's mainstream peak + total tag depth on Last.fm
    let mut resolved_tag = clean.to_string();
    let mut p1: Vec<(String, usize, String)> = Vec::new();
    let mut total_pages_raw: usize = 0;
    for cand in &tag_candidates {
        let (rows, pages) = fetch_tag_artists_page(&api_key, cand, 1, 30);
        if rows.len() > p1.len() || (rows.len() == p1.len() && pages > total_pages_raw) {
            resolved_tag = cand.clone();
            p1 = rows;
            total_pages_raw = pages;
        }
        if p1.len() >= 24 && total_pages_raw >= 12 {
            break;
        }
    }
    if p1.is_empty() {
        return Err(format!("No artists found for genre '{clean}'."));
    }

    // Calibrate 6 depth strata pushing deeply into Last.fm's tag pages so Abyssal Depths
    // is genuinely underground and Ocean Floor reaches widely unknown purist-lore bands
    // that still have real listeners (verified via artist.getInfo global stats + tags).
    let usable_pages = if total_pages_raw >= 8 {
        total_pages_raw.min(850)
    } else {
        64
    };
    let page_shallow = ((usable_pages as f64 * 0.08).round() as usize)
        .clamp(2, usable_pages.max(2).min(16));
    let page_deep = ((usable_pages as f64 * 0.30).round() as usize)
        .max(page_shallow + 1)
        .min(usable_pages.max(page_shallow + 1).min(90));
    let page_abyss = ((usable_pages as f64 * 0.72).round() as usize)
        .max(page_deep + 1)
        .min(usable_pages.max(page_deep + 1).min(480));
    let page_floor = ((usable_pages as f64 * 0.94).round() as usize)
        .max(page_abyss + 1)
        .min(usable_pages.max(page_abyss + 1).min(820));

    let tag_ref = resolved_tag.as_str();
    let (p_shallow, p_deep, mut p_abyss, mut p_floor) = std::thread::scope(|s| {
        let key_ref = api_key.as_str();
        let h1 = s.spawn(move || fetch_tag_artists_page(key_ref, tag_ref, page_shallow, 24).0);
        let h2 = s.spawn(move || fetch_tag_artists_page(key_ref, tag_ref, page_deep, 24).0);
        let h3 = s.spawn(move || fetch_tag_artists_page(key_ref, tag_ref, page_abyss, 30).0);
        let h4 = s.spawn(move || fetch_tag_artists_page(key_ref, tag_ref, page_floor, 30).0);
        (
            h1.join().unwrap_or_default(),
            h2.join().unwrap_or_default(),
            h3.join().unwrap_or_default(),
            h4.join().unwrap_or_default(),
        )
    });

    // If deep pages were sparse on a smaller micro-genre tag, step upward cleanly
    if p_abyss.len() < 4 && page_abyss > page_deep + 2 {
        let fallback_page = (page_deep + page_abyss) / 2;
        let (fb, _) = fetch_tag_artists_page(&api_key, tag_ref, fallback_page, 30);
        if fb.len() > p_abyss.len() {
            p_abyss = fb;
        }
    }
    if p_floor.len() < 4 && page_floor > page_abyss + 2 {
        let fallback_page = (page_abyss + page_floor) / 2;
        let (fb, _) = fetch_tag_artists_page(&api_key, tag_ref, fallback_page, 30);
        if fb.len() > p_floor.len() {
            p_floor = fb;
        }
    }

    // Parallel global stats + tag verification on Abyssal & Ocean Floor candidates.
    // Returns (global_listeners, global_playcount, top_tags_lowercase).
    fn fetch_artist_depth_stats(key: &str, name: &str) -> Option<(u64, u64, Vec<String>)> {
        let url = format!(
            "{LASTFM_API_URL}?method=artist.getinfo&artist={}&api_key={}&autocorrect=1&format=json",
            urlencoding::encode(name),
            urlencoding::encode(key)
        );
        let resp = lastfm_agent().get(&url).call().ok()?;
        let val = resp.into_json::<Value>().ok()?;
        let artist_obj = val.get("artist")?;
        let stats = artist_obj.get("stats")?;
        let listeners = stats
            .get("listeners")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<u64>().ok())
                    .or_else(|| v.as_u64())
            })?;
        let playcount = stats
            .get("playcount")
            .and_then(|v| {
                v.as_str()
                    .and_then(|s| s.parse::<u64>().ok())
                    .or_else(|| v.as_u64())
            })
            .unwrap_or(0);
        let mut tags = Vec::new();
        if let Some(arr) = artist_obj
            .get("tags")
            .and_then(|t| t.get("tag"))
            .and_then(|a| a.as_array())
        {
            for item in arr {
                if let Some(tn) = item.get("name").and_then(|v| v.as_str()) {
                    let clean_t = tn.trim().to_ascii_lowercase();
                    if clean_t.len() >= 2 {
                        tags.push(clean_t);
                    }
                }
            }
        }
        Some((listeners, playcount, tags))
    }

    let genre_tokens: Vec<String> = resolved_tag
        .to_ascii_lowercase()
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|w| w.len() >= 3 && !matches!(*w, "and" | "the" | "music"))
        .map(|w| w.to_string())
        .collect();
    let resolved_compact = resolved_tag
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect::<String>();

    let tags_align = |tags: &[String]| -> bool {
        if tags.is_empty() || genre_tokens.is_empty() {
            return true;
        }
        for t in tags {
            let t_compact: String = t.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
            if t_compact.contains(&resolved_compact) || resolved_compact.contains(&t_compact) {
                return true;
            }
            for tok in &genre_tokens {
                if t.contains(tok.as_str()) {
                    return true;
                }
                // Match shared roots like metalcore <-> metal / hardcore, deathcore <-> death / hardcore, shoegaze <-> gaze
                if tok.ends_with("core") && (t.contains("core") || t.contains("metal") || t.contains("hardcore")) {
                    return true;
                }
                if tok.ends_with("wave") && (t.contains("wave") || t.contains("synth") || t.contains("post-punk") || t.contains("goth")) {
                    return true;
                }
                if tok.ends_with("folk") && (t.contains("folk") || t.contains("acoustic") || t.contains("americana") || t.contains("singer-songwriter")) {
                    return true;
                }
            }
        }
        false
    };

    type ScoredRow = (String, usize, String, Option<(u64, u64, Vec<String>)>);

    let score_candidates = |rows: &[(String, usize, String)], max_check: usize| -> Vec<ScoredRow> {
        let sample: Vec<(String, usize, String)> = rows.iter().take(max_check).cloned().collect();
        std::thread::scope(|s| {
            let key_ref = api_key.as_str();
            let handles: Vec<_> = sample
                .iter()
                .map(|row| {
                    let name = row.0.clone();
                    let rank = row.1;
                    let url = row.2.clone();
                    s.spawn(move || {
                        let stats = fetch_artist_depth_stats(key_ref, &name);
                        (name, rank, url, stats)
                    })
                })
                .collect();
            handles.into_iter().filter_map(|h| h.join().ok()).collect()
        })
    };

    // Strict, hard-capped obscurity selector: NEVER permits high-listener popular bands into Abyssal or Ocean Floor.
    let select_strict_band = |scored: &[ScoredRow],
                              min_strict: u64,
                              max_strict: u64,
                              min_plays_strict: u64,
                              min_soft: u64,
                              max_soft: u64,
                              min_plays_soft: u64,
                              hard_ceiling: u64|
     -> Vec<(String, usize, String)> {
        let mut strict = Vec::new();
        let mut soft = Vec::new();
        let mut near_cap = Vec::new();
        let mut dedup = std::collections::HashSet::<String>::new();
        for (name, rank, url, stats) in scored {
            let lk = name.to_ascii_lowercase();
            if !dedup.insert(lk) {
                continue;
            }
            let Some((listeners, playcount, tags)) = stats else {
                continue;
            };
            // Hard floor (drop 1-play spam / dead typos) AND hard ceiling (NEVER let popular bands sneak in)
            if *listeners < min_soft || *playcount < min_plays_soft || *listeners > hard_ceiling {
                continue;
            }
            let aligned = tags_align(tags);
            if *listeners >= min_strict && *listeners <= max_strict && *playcount >= min_plays_strict && aligned {
                strict.push((name.clone(), *rank, url.clone(), *listeners));
            } else if *listeners >= min_soft && *listeners <= max_soft && aligned {
                soft.push((name.clone(), *rank, url.clone(), *listeners));
            } else if *listeners <= hard_ceiling && aligned {
                near_cap.push((name.clone(), *rank, url.clone(), *listeners));
            }
        }
        strict.sort_by_key(|x| x.3);
        soft.sort_by_key(|x| x.3);
        near_cap.sort_by_key(|x| x.3);
        strict
            .into_iter()
            .chain(soft)
            .chain(near_cap)
            .map(|(n, r, u, _)| (n, r, u))
            .collect()
    };

    let median_listeners = |scored: &[ScoredRow]| -> Option<u64> {
        let mut vals: Vec<u64> = scored
            .iter()
            .filter_map(|row| row.3.as_ref().map(|(l, _, _)| *l))
            .collect();
        if vals.is_empty() {
            return None;
        }
        vals.sort_unstable();
        Some(vals[vals.len() / 2])
    };

    let mut abyss_scored = score_candidates(&p_abyss, 16);
    let mut floor_scored = score_candidates(&p_floor, 18);

    // Tier 5 (Abyssal Depths): strict 400..=20k, soft 250..=30k, HARD CAP 35,000 global listeners
    let mut abyss_filtered = select_strict_band(&abyss_scored, 400, 20_000, 1_200, 250, 30_000, 600, 35_000);
    // Tier 6 (Ocean Floor): strict 100..=4,500, soft 60..=7,500, HARD CAP 8,500 global listeners
    let mut floor_filtered = select_strict_band(&floor_scored, 100, 4_500, 350, 60, 7_500, 180, 8_500);

    // Adaptive Pass 2: if Ocean Floor is still thin because the genre is huge (median > 7.5k) or too sparse (median < 120),
    // dynamically probe deeper or slightly shallower pages in parallel and verify them under the same hard ceilings.
    let max_probe_page = total_pages_raw.min(1800).max(page_floor);
    if floor_filtered.len() < 5 {
        let med = median_listeners(&floor_scored).unwrap_or(10_000);
        let (probe_a, probe_b) = if med > 7_500 && max_probe_page > page_floor + 4 {
            let mid = (page_floor + max_probe_page) / 2;
            (mid, max_probe_page.saturating_sub(2).max(mid + 1))
        } else if med < 120 && page_floor > page_abyss + 4 {
            let mid = (page_abyss + page_floor) / 2;
            (mid, (mid + page_abyss) / 2)
        } else {
            (page_floor.saturating_add(12).min(max_probe_page), page_abyss.saturating_add(10).min(max_probe_page))
        };
        let (extra_a, extra_b) = std::thread::scope(|s| {
            let key_ref = api_key.as_str();
            let ha = s.spawn(move || fetch_tag_artists_page(key_ref, tag_ref, probe_a, 28).0);
            let hb = s.spawn(move || {
                if probe_b != probe_a {
                    fetch_tag_artists_page(key_ref, tag_ref, probe_b, 28).0
                } else {
                    Vec::new()
                }
            });
            (ha.join().unwrap_or_default(), hb.join().unwrap_or_default())
        });
        let mut combined_extra = extra_a;
        combined_extra.extend(extra_b);
        if !combined_extra.is_empty() {
            let extra_scored = score_candidates(&combined_extra, 20);
            floor_scored.extend(extra_scored.clone());
            abyss_scored.extend(extra_scored);
            floor_filtered = select_strict_band(&floor_scored, 100, 4_500, 350, 60, 7_500, 180, 8_500);
            abyss_filtered = select_strict_band(&abyss_scored, 400, 20_000, 1_200, 250, 30_000, 600, 35_000);
        }
    }

    // If a tiny micro-genre still had < 3 verified Ocean Floor hits, allow a slightly wider strict ceiling (12k)
    // ONLY from verified candidates — still NEVER pulling unverified 50k+ bands!
    if floor_filtered.len() < 3 {
        floor_filtered = select_strict_band(&floor_scored, 80, 7_500, 250, 50, 12_000, 150, 14_000);
    }
    if abyss_filtered.len() < 4 {
        abyss_filtered = select_strict_band(&abyss_scored, 300, 35_000, 800, 180, 48_000, 400, 55_000);
    }

    let mut seen = std::collections::HashSet::<String>::new();
    let mut take_unique = |src: &[(String, usize, String)], max_n: usize, depth_base: u8| -> Vec<IcebergArtist> {
        let mut res = Vec::new();
        for (idx, (name, rank, url)) in src.iter().enumerate() {
            let key = name.to_ascii_lowercase();
            if !seen.insert(key) {
                continue;
            }
            let score = depth_base.saturating_add((idx as u8).min(8)).min(100);
            res.push(IcebergArtist {
                name: name.clone(),
                rank: *rank,
                depth_score: score,
                url: url.clone(),
            });
            if res.len() >= max_n {
                break;
            }
        }
        res
    };

    let t1 = take_unique(&p1[..p1.len().min(10)], 6, 5);
    let t2 = take_unique(if p1.len() > 10 { &p1[10..] } else { &[] }, 7, 22);
    let t3 = take_unique(&p_shallow, 8, 42);
    let t4 = take_unique(&p_deep, 8, 62);
    let t5 = take_unique(&abyss_filtered, 8, 80);
    let t6 = take_unique(&floor_filtered, 8, 94);

    let total_scanned = p1.len() + p_shallow.len() + p_deep.len() + p_abyss.len() + p_floor.len();
    let mut tiers = Vec::new();
    let specs = [
        (1u8, "Peak", "Mainstream radio & genre icons", t1),
        (2u8, "Waterline", "Well-known A-list staples", t2),
        (3u8, "Below Surface", "Lesser-known scene favorites", t3),
        (4u8, "Deep Waters", "Underground & niche picks", t4),
        (5u8, "Abyssal Depths", "Cult followings & deep cuts", t5),
        (6u8, "Ocean Floor", "Deepest obscure cuts & purist lore", t6),
    ];
    for (tier, label, subtitle, artists) in specs {
        if !artists.is_empty() {
            tiers.push(IcebergTier {
                tier,
                label: label.to_string(),
                subtitle: subtitle.to_string(),
                artists,
            });
        }
    }

    let result = GenreIcebergResult {
        genre: clean.to_string(),
        total_scanned,
        tiers,
    };

    if let Ok(mut guard) = iceberg_cache().lock() {
        if guard.len() > 64 {
            guard.clear();
        }
        guard.insert(cache_key, (std::time::Instant::now(), result.clone()));
    }
    Ok(result)
}