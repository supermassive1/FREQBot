use serde::Deserialize;
use serde_json::Value;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

#[derive(Deserialize)]
struct LrclibItem {
    #[serde(rename = "trackName")]
    track_name: Option<String>,
    #[serde(rename = "artistName")]
    artist_name: Option<String>,
    duration: Option<f32>,
    #[serde(rename = "syncedLyrics")]
    synced_lyrics: Option<String>,
    #[serde(rename = "plainLyrics")]
    plain_lyrics: Option<String>,
}

fn strip_bracketed_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut depth_paren = 0usize;
    let mut depth_brack = 0usize;
    for ch in input.chars() {
        match ch {
            '(' => depth_paren += 1,
            ')' => depth_paren = depth_paren.saturating_sub(1),
            '[' => depth_brack += 1,
            ']' => depth_brack = depth_brack.saturating_sub(1),
            _ if depth_paren == 0 && depth_brack == 0 => out.push(ch),
            _ => {}
        }
    }
    out.split_whitespace().collect::<Vec<_>>().join(" ")
}

pub fn clean_youtube_metadata(artist: &str, title: &str) -> (String, String) {
    let mut clean_artist = artist
        .replace(" - Topic", "")
        .replace("VEVO", "")
        .replace("Vevo", "")
        .trim()
        .to_string();

    let mut clean_title = strip_bracketed_tags(title);
    for noise in [
        "Official Music Video",
        "Official Video",
        "Official Audio",
        "Official Lyric Video",
        "Lyric Video",
        "Visualizer",
        "HD",
        "4K",
    ] {
        clean_title = clean_title.replace(noise, "");
    }
    clean_title = clean_title
        .trim()
        .trim_end_matches("...")
        .trim_end_matches('…')
        .trim_matches('-')
        .trim()
        .to_string();

    if let Some((left, right)) = clean_title.split_once(" - ") {
        let l = left.trim();
        let r = right.trim();
        if !l.is_empty() && !r.is_empty() {
            clean_artist = l.to_string();
            clean_title = r.to_string();
        }
    }
    // Strip trailing feat./ft. outside brackets so structured track_name queries match cleanly
    for marker in [" feat. ", " feat ", " ft. ", " ft "] {
        if let Some(pos) = clean_title.to_lowercase().find(marker) {
            let trimmed = clean_title[..pos].trim().to_string();
            if !trimmed.is_empty() {
                clean_title = trimmed;
            }
        }
    }

    (clean_artist, clean_title)
}

fn parse_lrc_lines(synced: &str) -> Vec<(f32, String)> {
    let mut parsed: Vec<(f32, String)> = Vec::new();
    for raw_line in synced.lines() {
        let mut rest = raw_line.trim();
        let mut timestamps: Vec<f32> = Vec::new();
        while rest.starts_with('[') {
            if let Some(close_idx) = rest.find(']') {
                let tag = &rest[1..close_idx];
                if let Some((mm_str, ss_str)) = tag.split_once(':') {
                    if let (Ok(mm), Ok(ss)) =
                        (mm_str.trim().parse::<f32>(), ss_str.trim().parse::<f32>())
                    {
                        timestamps.push(mm * 60.0 + ss);
                    }
                }
                rest = rest[close_idx + 1..].trim();
            } else {
                break;
            }
        }
        if !timestamps.is_empty() && !rest.is_empty() {
            for ts in timestamps {
                parsed.push((ts, rest.to_string()));
            }
        }
    }
    parsed.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
    parsed
}

fn plain_to_paced_lines(plain: &str, duration_sec: u32) -> Vec<(f32, String)> {
    let raw_lines: Vec<String> = plain
        .lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect();
    if raw_lines.is_empty() {
        return Vec::new();
    }
    let total = (if duration_sec >= 20 { duration_sec } else { 210 }) as f32;
    let step = total / (raw_lines.len() as f32).max(1.0);
    raw_lines
        .into_iter()
        .enumerate()
        .map(|(i, l)| (i as f32 * step, l))
        .collect()
}

/// Shared single connection-pooled HTTP agent across all lyrics tiers (zero extra idle pools).
fn lyrics_agent() -> &'static ureq::Agent {
    static AGENT: std::sync::OnceLock<ureq::Agent> = std::sync::OnceLock::new();
    AGENT.get_or_init(|| {
        let ua = format!(
            "FREQ/{} (https://github.com/supermassive1/FREQ)",
            env!("CARGO_PKG_VERSION")
        );
        ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(4))
            .timeout_read(Duration::from_secs(5))
            .user_agent(&ua)
            .build()
    })
}

fn extract_best_from_lrclib_items(
    mut items: Vec<LrclibItem>,
    duration_sec: u32,
) -> Option<(bool, Vec<(f32, String)>)> {
    if items.is_empty() {
        return None;
    }
    let target_dur = duration_sec as f32;
    items.sort_by(|a, b| {
        let a_sync = a
            .synced_lyrics
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let b_sync = b
            .synced_lyrics
            .as_deref()
            .map(|s| !s.trim().is_empty())
            .unwrap_or(false);
        let a_diff = if duration_sec >= 20 {
            a.duration.map(|d| (d - target_dur).abs()).unwrap_or(999.0)
        } else {
            0.0
        };
        let b_diff = if duration_sec >= 20 {
            b.duration.map(|d| (d - target_dur).abs()).unwrap_or(999.0)
        } else {
            0.0
        };
        b_sync
            .cmp(&a_sync)
            .then_with(|| a_diff.partial_cmp(&b_diff).unwrap_or(std::cmp::Ordering::Equal))
    });

    let mut plain_fallback: Option<Vec<(f32, String)>> = None;
    for item in items {
        let _ = (&item.track_name, &item.artist_name);
        if let Some(synced) = item.synced_lyrics.filter(|s| !s.trim().is_empty()) {
            let lines = parse_lrc_lines(&synced);
            if !lines.is_empty() {
                return Some((true, lines));
            }
        }
        if plain_fallback.is_none() {
            if let Some(plain) = item.plain_lyrics.filter(|s| !s.trim().is_empty()) {
                let lines = plain_to_paced_lines(&plain, duration_sec);
                if !lines.is_empty() {
                    plain_fallback = Some(lines);
                }
            }
        }
    }
    plain_fallback.map(|lines| (false, lines))
}

enum TierOutcome {
    Hit {
        is_synced: bool,
        provider: &'static str,
        lines: Vec<(f32, String)>,
    },
    NotFound,
    NetworkErr(String),
}

/// Primary Tier 1: LRCLIB (`lrclib.net`) using lightweight structured endpoints first.
fn try_tier1_lrclib(artist: &str, title: &str, duration_sec: u32) -> TierOutcome {
    let agent = lyrics_agent();
    let has_artist = !artist.is_empty() && !artist.eq_ignore_ascii_case("YouTube Music");
    let mut saw_network_err: Option<String> = None;
    let mut saw_200_or_404 = false;

    // 1a. Fast exact lookup via /api/get when artist + title exist
    if has_artist && !title.is_empty() {
        let get_url = if duration_sec >= 20 {
            format!(
                "https://lrclib.net/api/get?artist_name={}&track_name={}&duration={duration_sec}",
                urlencoding::encode(artist),
                urlencoding::encode(title)
            )
        } else {
            format!(
                "https://lrclib.net/api/get?artist_name={}&track_name={}",
                urlencoding::encode(artist),
                urlencoding::encode(title)
            )
        };
        match agent.get(&get_url).set("Accept", "application/json").call() {
            Ok(resp) => {
                saw_200_or_404 = true;
                if let Ok(item) = resp.into_json::<LrclibItem>() {
                    if let Some((is_synced, lines)) =
                        extract_best_from_lrclib_items(vec![item], duration_sec)
                    {
                        return TierOutcome::Hit {
                            is_synced,
                            provider: "LRCLIB",
                            lines,
                        };
                    }
                }
            }
            Err(ureq::Error::Status(404, _)) => {
                saw_200_or_404 = true;
            }
            Err(ureq::Error::Status(code, _)) => {
                saw_network_err = Some(format!("LRCLIB HTTP {code}"));
            }
            Err(e) => {
                saw_network_err = Some(format!("LRCLIB unreachable ({e})"));
            }
        }
    }

    // 1b. Structured search (/api/search?track_name=...&artist_name=...) -> much smaller & cleaner than raw ?q=
    let mut search_urls: Vec<String> = Vec::new();
    if has_artist && !title.is_empty() {
        search_urls.push(format!(
            "https://lrclib.net/api/search?track_name={}&artist_name={}",
            urlencoding::encode(title),
            urlencoding::encode(artist)
        ));
    }
    let combined_q = if has_artist {
        format!("{artist} {title}")
    } else {
        title.to_string()
    };
    if !combined_q.trim().is_empty() {
        search_urls.push(format!(
            "https://lrclib.net/api/search?q={}",
            urlencoding::encode(combined_q.trim())
        ));
    }

    for url in search_urls {
        match agent.get(&url).set("Accept", "application/json").call() {
            Ok(resp) => {
                saw_200_or_404 = true;
                if let Ok(items) = resp.into_json::<Vec<LrclibItem>>() {
                    if let Some((is_synced, lines)) =
                        extract_best_from_lrclib_items(items, duration_sec)
                    {
                        return TierOutcome::Hit {
                            is_synced,
                            provider: "LRCLIB",
                            lines,
                        };
                    }
                }
            }
            Err(ureq::Error::Status(404, _)) => {
                saw_200_or_404 = true;
            }
            Err(ureq::Error::Status(code, _)) => {
                saw_network_err = Some(format!("LRCLIB HTTP {code}"));
            }
            Err(e) => {
                saw_network_err = Some(format!("LRCLIB unreachable ({e})"));
            }
        }
    }

    if !saw_200_or_404 {
        if let Some(err) = saw_network_err {
            return TierOutcome::NetworkErr(err);
        }
    }
    TierOutcome::NotFound
}

/// Lazy Tier 2: Lastwave (`api.clashgram.org` / LRCLIB-compatible synced & YouTube video_id lookup).
/// Never invoked unless Tier 1 fails or misses.
fn try_tier2_lastwave(
    artist: &str,
    title: &str,
    video_id: &str,
    duration_sec: u32,
) -> TierOutcome {
    let agent = lyrics_agent();
    let has_artist = !artist.is_empty() && !artist.eq_ignore_ascii_case("YouTube Music");
    let mut urls: Vec<String> = Vec::new();
    let vid = video_id.trim();
    if vid.len() == 11 {
        urls.push(format!(
            "https://api.clashgram.org/api/get?youtube_id={}",
            urlencoding::encode(vid)
        ));
    }
    if has_artist && !title.is_empty() {
        urls.push(format!(
            "https://api.clashgram.org/api/get?artist_name={}&track_name={}",
            urlencoding::encode(artist),
            urlencoding::encode(title)
        ));
    }

    for url in urls {
        if let Ok(resp) = agent.get(&url).set("Accept", "application/json").call() {
            if let Ok(item) = resp.into_json::<LrclibItem>() {
                if let Some((is_synced, lines)) =
                    extract_best_from_lrclib_items(vec![item], duration_sec)
                {
                    return TierOutcome::Hit {
                        is_synced,
                        provider: "Lastwave",
                        lines,
                    };
                }
            }
        }
    }
    TierOutcome::NotFound
}

/// Lazy Tier 3: LyricsPlus (`lyricsplus.prjktla.workers.dev` / `lyricsplus.binimum.org` public metadata synced lyrics).
/// Never invoked unless Tiers 1 and 2 both miss.
fn try_tier3_lyricsplus(artist: &str, title: &str, duration_sec: u32) -> TierOutcome {
    if title.is_empty() {
        return TierOutcome::NotFound;
    }
    let agent = lyrics_agent();
    let dur_param = if duration_sec >= 20 { duration_sec } else { 200 };
    let endpoints = [
        "https://lyricsplus.prjktla.workers.dev/v2/lyrics/get",
        "https://lyricsplus.binimum.org/v2/lyrics/get",
    ];

    for base in endpoints {
        let url = format!(
            "{base}?title={}&artist={}&duration={dur_param}",
            urlencoding::encode(title),
            urlencoding::encode(artist)
        );
        let Ok(resp) = agent.get(&url).set("Accept", "application/json").call() else {
            continue;
        };
        let Ok(val) = resp.into_json::<Value>() else {
            continue;
        };
        if let Some(arr) = val.get("lyrics").and_then(|v| v.as_array()) {
            let mut timed: Vec<(f32, String)> = Vec::new();
            let mut untimed: Vec<String> = Vec::new();
            for line_obj in arr {
                let text = line_obj
                    .get("text")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim();
                if text.is_empty() {
                    continue;
                }
                if let Some(ms) = line_obj.get("time").and_then(|v| v.as_f64()) {
                    timed.push(((ms / 1000.0).max(0.0) as f32, text.to_string()));
                } else {
                    untimed.push(text.to_string());
                }
            }
            if timed.len() >= 3 {
                timed.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
                return TierOutcome::Hit {
                    is_synced: true,
                    provider: "LyricsPlus",
                    lines: timed,
                };
            }
            if !untimed.is_empty() {
                let lines = plain_to_paced_lines(&untimed.join("\n"), duration_sec);
                if !lines.is_empty() {
                    return TierOutcome::Hit {
                        is_synced: false,
                        provider: "LyricsPlus",
                        lines,
                    };
                }
            }
        }
    }
    TierOutcome::NotFound
}

/// Lazy Tier 4 (Last Resort): Plain-text lyrics fallback (`api.lyrics.ovh`) so readable lyrics still appear.
fn try_tier4_plain_fallback(artist: &str, title: &str, duration_sec: u32) -> TierOutcome {
    if artist.is_empty() || title.is_empty() || artist.eq_ignore_ascii_case("YouTube Music") {
        return TierOutcome::NotFound;
    }
    let url = format!(
        "https://api.lyrics.ovh/v1/{}/{}",
        urlencoding::encode(artist),
        urlencoding::encode(title)
    );
    if let Ok(resp) = lyrics_agent()
        .get(&url)
        .set("Accept", "application/json")
        .call()
    {
        if let Ok(val) = resp.into_json::<Value>() {
            if let Some(raw) = val.get("lyrics").and_then(|v| v.as_str()) {
                let lines = plain_to_paced_lines(raw, duration_sec);
                if !lines.is_empty() {
                    return TierOutcome::Hit {
                        is_synced: false,
                        provider: "Lyrics Fallback",
                        lines,
                    };
                }
            }
        }
    }
    TierOutcome::NotFound
}

/// Strictly lazy, short-circuiting lyrics waterfall with generation-counter abort support.
/// Returns `Ok((is_synced, provider_name, lines))`.
pub fn fetch_lyrics_waterfall(
    artist: &str,
    title: &str,
    video_id: &str,
    duration_sec: u32,
    gen_counter: Option<(&AtomicU64, u64)>,
) -> Result<(bool, &'static str, Vec<(f32, String)>), String> {
    let is_cancelled = || -> bool {
        if let Some((atom, expected)) = gen_counter {
            atom.load(Ordering::SeqCst) != expected
        } else {
            false
        }
    };

    let (clean_artist, clean_title) = clean_youtube_metadata(artist, title);
    if clean_title.is_empty() {
        return Err("Track title is empty — cannot look up lyrics.".to_string());
    }

    let mut primary_net_err: Option<String> = None;

    // Tier 1: LRCLIB
    match try_tier1_lrclib(&clean_artist, &clean_title, duration_sec) {
        TierOutcome::Hit {
            is_synced,
            provider,
            lines,
        } => return Ok((is_synced, provider, lines)),
        TierOutcome::NetworkErr(e) => primary_net_err = Some(e),
        TierOutcome::NotFound => {}
    }
    if is_cancelled() {
        return Err("Cancelled stale lyrics lookup.".to_string());
    }

    // Tier 2 (Lazy): Lastwave
    if let TierOutcome::Hit {
        is_synced,
        provider,
        lines,
    } = try_tier2_lastwave(&clean_artist, &clean_title, video_id, duration_sec)
    {
        return Ok((is_synced, provider, lines));
    }
    if is_cancelled() {
        return Err("Cancelled stale lyrics lookup.".to_string());
    }

    // Tier 3 (Lazy): LyricsPlus
    if let TierOutcome::Hit {
        is_synced,
        provider,
        lines,
    } = try_tier3_lyricsplus(&clean_artist, &clean_title, duration_sec)
    {
        return Ok((is_synced, provider, lines));
    }
    if is_cancelled() {
        return Err("Cancelled stale lyrics lookup.".to_string());
    }

    // Tier 4 (Lazy Last Resort): Plain-text fallback
    if let TierOutcome::Hit {
        is_synced,
        provider,
        lines,
    } = try_tier4_plain_fallback(&clean_artist, &clean_title, duration_sec)
    {
        return Ok((is_synced, provider, lines));
    }

    let label = if clean_artist.is_empty() {
        clean_title
    } else {
        format!("{clean_artist} — {clean_title}")
    };
    if let Some(net_err) = primary_net_err {
        Err(format!(
            "{net_err} — and fallback lyrics sources had no match for '{label}'."
        ))
    } else {
        Err(format!("No lyrics found across LRCLIB or backup providers for '{label}'."))
    }
}