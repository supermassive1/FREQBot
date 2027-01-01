use crate::api::{decode_html_entities, infer_genres_from_metadata, now_unix_secs};
use crate::storage::{SpotifyImportedPlaylist, SpotifyTrackItem};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportedTrack {
    pub artist: String,
    pub title: String,
    #[serde(default = "default_one")]
    pub play_count: u64,
    #[serde(default)]
    pub genre: String,
}

fn default_one() -> u64 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ArtistWeight {
    pub artist: String,
    pub score: u64,
    pub appearances: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ImportPreview {
    pub source: String,
    pub suggested_title: String,
    pub tracks: Vec<ImportedTrack>,
    pub top_artists: Vec<ArtistWeight>,
    pub total_raw_rows: usize,
    pub note: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UnmatchedImportItem {
    pub artist: String,
    pub title: String,
    pub verified_artist: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ImportProgressEvent {
    pub phase: String,
    pub current: usize,
    pub total: usize,
    pub matched: usize,
    pub failed: usize,
    pub queued_remaining: usize,
    pub message: String,
    pub playlist_title: String,
    pub playlist_id: String,
    pub done: bool,
    pub error: Option<String>,
    #[serde(default)]
    pub unmatched_tracks: Vec<UnmatchedImportItem>,
}

pub fn prioritize_tracks(tracks: Vec<ImportedTrack>, priority_focus: &str) -> Vec<ImportedTrack> {
    let tokens: Vec<String> = priority_focus
        .split(',')
        .map(|s| s.trim().to_lowercase())
        .filter(|s| !s.is_empty())
        .collect();
    if tokens.is_empty() {
        return tracks;
    }

    let mut preferred: Vec<ImportedTrack> = Vec::new();
    let mut rest: Vec<ImportedTrack> = Vec::new();
    for tr in tracks {
        let a = tr.artist.to_lowercase();
        let g = tr.genre.to_lowercase();
        let t = tr.title.to_lowercase();
        let is_match = tokens
            .iter()
            .any(|tok| a.contains(tok) || g.contains(tok) || t.contains(tok));
        if is_match {
            preferred.push(tr);
        } else {
            rest.push(tr);
        }
    }
    preferred.extend(rest);
    preferred
}

fn web_agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout(Duration::from_secs(18))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
}

fn primary_artist_names(raw_artist: &str) -> Vec<String> {
    let cleaned = decode_html_entities(raw_artist.trim());
    let mut out = Vec::new();
    for part in cleaned.split([';', ',']) {
        let p = part
            .split(" feat.")
            .next()
            .unwrap_or(part)
            .split(" ft.")
            .next()
            .unwrap_or(part)
            .trim();
        if !p.is_empty() && !p.eq_ignore_ascii_case("various artists") {
            out.push(p.to_string());
        }
    }
    if out.is_empty() && !cleaned.trim().is_empty() {
        out.push(cleaned.trim().to_string());
    }
    out
}

fn aggregate_tracks_and_artists(
    raw: Vec<ImportedTrack>,
    max_tracks: usize,
) -> (Vec<ImportedTrack>, Vec<ArtistWeight>, usize) {
    let total_raw = raw.len();
    let mut track_map: HashMap<String, ImportedTrack> = HashMap::new();
    let mut track_order: Vec<String> = Vec::new();
    let mut artist_scores: HashMap<String, (String, u64, usize)> = HashMap::new();

    for t in raw {
        let artist = decode_html_entities(t.artist.trim()).trim().to_string();
        let title = decode_html_entities(t.title.trim()).trim().to_string();
        let genre = decode_html_entities(t.genre.trim()).trim().to_string();
        if title.is_empty() {
            continue;
        }
        let weight = t.play_count.max(1);

        for a_name in primary_artist_names(&artist) {
            let a_key = a_name.to_lowercase();
            let entry = artist_scores
                .entry(a_key)
                .or_insert_with(|| (a_name, 0, 0));
            entry.1 = entry.1.saturating_add(weight);
            entry.2 += 1;
        }

        let t_key = format!("{}::{}", artist.to_lowercase(), title.to_lowercase());
        if let Some(existing) = track_map.get_mut(&t_key) {
            existing.play_count = existing.play_count.saturating_add(weight);
            if existing.genre.is_empty() && !genre.is_empty() {
                existing.genre = genre;
            }
        } else {
            track_order.push(t_key.clone());
            track_map.insert(
                t_key,
                ImportedTrack {
                    artist,
                    title,
                    play_count: weight,
                    genre,
                },
            );
        }
    }

    let mut tracks: Vec<ImportedTrack> = track_order
        .into_iter()
        .filter_map(|k| track_map.remove(&k))
        .collect();

    let has_weights = tracks.iter().any(|t| t.play_count > 1);
    if has_weights {
        tracks.sort_by(|a, b| b.play_count.cmp(&a.play_count));
    }
    tracks.truncate(max_tracks);

    let mut top_artists: Vec<ArtistWeight> = artist_scores
        .into_values()
        .map(|(artist, score, appearances)| ArtistWeight {
            artist,
            score,
            appearances,
        })
        .collect();
    top_artists.sort_by(|a, b| {
        b.score
            .cmp(&a.score)
            .then_with(|| b.appearances.cmp(&a.appearances))
    });
    top_artists.truncate(18);

    (tracks, top_artists, total_raw)
}

fn parse_csv_line(line: &str) -> Vec<String> {
    let mut cols = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '"' {
            if in_quotes && chars.peek() == Some(&'"') {
                cur.push('"');
                chars.next();
            } else {
                in_quotes = !in_quotes;
            }
        } else if c == ',' && !in_quotes {
            cols.push(cur.trim().to_string());
            cur.clear();
        } else {
            cur.push(c);
        }
    }
    cols.push(cur.trim().to_string());
    cols
}

fn detect_csv_columns(cols: &[String]) -> Option<(usize, usize, Option<usize>, Option<usize>)> {
    if cols.len() < 2 {
        return None;
    }
    let lower: Vec<String> = cols
        .iter()
        .map(|c| c.trim().trim_start_matches('\u{feff}').to_lowercase())
        .collect();
    let title_idx = lower.iter().position(|c| {
        c == "track name"
            || c == "track"
            || c == "title"
            || c == "song"
            || c == "song name"
            || c == "name"
    })?;
    let artist_idx = lower.iter().position(|c| c.contains("artist"))?;
    let plays_idx = lower.iter().position(|c| {
        c.contains("play") || c.contains("scrobble") || c == "count" || c == "frequency"
    });
    let genre_idx = lower.iter().position(|c| c.contains("genre"));
    Some((title_idx, artist_idx, plays_idx, genre_idx))
}

pub fn parse_raw_tracklist(raw_text: &str) -> (Vec<ImportedTrack>, Vec<ArtistWeight>, usize) {
    let lines: Vec<&str> = raw_text
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        return (Vec::new(), Vec::new(), 0);
    }

    let mut current_cols: Option<(usize, usize, Option<usize>, Option<usize>)> = None;
    let mut csv_tracks: Vec<ImportedTrack> = Vec::new();
    let mut saw_csv_header = false;

    for line in &lines {
        if line.starts_with("--- FILE:") {
            current_cols = None;
            continue;
        }
        let cols = parse_csv_line(line);
        if let Some(detected) = detect_csv_columns(&cols) {
            current_cols = Some(detected);
            saw_csv_header = true;
            continue;
        }
        if let Some((ti, ai, pi, gi)) = current_cols {
            let title = cols.get(ti).cloned().unwrap_or_default();
            let artist = cols.get(ai).cloned().unwrap_or_default();
            let play_count = pi
                .and_then(|idx| cols.get(idx))
                .and_then(|s| s.trim().replace(',', "").parse::<u64>().ok())
                .unwrap_or(1)
                .max(1);
            let genre = gi.and_then(|idx| cols.get(idx)).cloned().unwrap_or_default();
            if !title.trim().is_empty() {
                csv_tracks.push(ImportedTrack {
                    artist: artist.replace(';', ", "),
                    title,
                    play_count,
                    genre,
                });
            }
        }
    }

    if saw_csv_header && !csv_tracks.is_empty() {
        return aggregate_tracks_and_artists(csv_tracks, 1500);
    }

    let mut plain_tracks = Vec::new();
    for line in lines {
        if line.starts_with("--- FILE:") {
            continue;
        }
        let cleaned = line
            .trim_start_matches(|c: char| c.is_ascii_digit() || c == '.' || c == ')' || c == ' ');
        if let Some((a, t)) = cleaned.split_once('\t') {
            plain_tracks.push(ImportedTrack {
                artist: a.trim().to_string(),
                title: t.trim().to_string(),
                play_count: 1,
                genre: String::new(),
            });
        } else if let Some((a, t)) = cleaned.split_once(" - ") {
            plain_tracks.push(ImportedTrack {
                artist: a.trim().to_string(),
                title: t.trim().to_string(),
                play_count: 1,
                genre: String::new(),
            });
        } else if let Some((a, t)) = cleaned.split_once(" — ") {
            plain_tracks.push(ImportedTrack {
                artist: a.trim().to_string(),
                title: t.trim().to_string(),
                play_count: 1,
                genre: String::new(),
            });
        } else if !cleaned.is_empty() {
            plain_tracks.push(ImportedTrack {
                artist: String::new(),
                title: cleaned.to_string(),
                play_count: 1,
                genre: String::new(),
            });
        }
    }
    aggregate_tracks_and_artists(plain_tracks, 1500)
}

fn extract_spotify_playlist_id(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if let Some(idx) = trimmed.find("playlist/") {
        let rest = &trimmed[idx + "playlist/".len()..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect();
        if id.len() >= 10 {
            return Some(id);
        }
    }
    if let Some(idx) = trimmed.find("spotify:playlist:") {
        let rest = &trimmed[idx + "spotify:playlist:".len()..];
        let id: String = rest
            .chars()
            .take_while(|c| c.is_ascii_alphanumeric())
            .collect();
        if id.len() >= 10 {
            return Some(id);
        }
    }
    None
}

fn fetch_spotify_playlist(url_or_id: &str) -> Result<ImportPreview, String> {
    let pid = extract_spotify_playlist_id(url_or_id)
        .ok_or_else(|| "Paste a valid public Spotify playlist URL (open.spotify.com/playlist/...) or use CSV Import.".to_string())?;

    let embed_url = format!("https://open.spotify.com/embed/playlist/{pid}");
    let html = web_agent()
        .get(&embed_url)
        .call()
        .map_err(|e| format!("Could not reach Spotify embed page: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading Spotify response: {e}"))?;

    let marker = "id=\"__NEXT_DATA__\"";
    let script_start = html
        .find(marker)
        .ok_or_else(|| "Spotify playlist is private or unavailable. Make it public or upload a CSV export instead.".to_string())?;
    let after_tag = &html[script_start..];
    let json_start = after_tag
        .find('>')
        .ok_or_else(|| "Could not parse Spotify playlist payload.".to_string())?
        + 1;
    let json_end = after_tag[json_start..]
        .find("</script>")
        .ok_or_else(|| "Could not locate end of Spotify playlist data.".to_string())?;
    let json_str = &after_tag[json_start..json_start + json_end];

    let val: Value = serde_json::from_str(json_str)
        .map_err(|e| format!("Failed to parse Spotify playlist JSON: {e}"))?;

    let entity = val
        .pointer("/props/pageProps/state/data/entity")
        .ok_or_else(|| "Spotify playlist metadata was empty. Ensure the playlist is public or use CSV Import.".to_string())?;

    let title = entity
        .get("name")
        .and_then(|v| v.as_str())
        .or_else(|| entity.get("title").and_then(|v| v.as_str()))
        .unwrap_or("Spotify Import")
        .trim()
        .to_string();

    let mut raw_tracks = Vec::new();
    if let Some(arr) = entity.get("trackList").and_then(|v| v.as_array()) {
        for item in arr {
            let t_title = item
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let t_artist = item
                .get("subtitle")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .replace('\u{00a0}', " ")
                .trim()
                .to_string();
            if !t_title.is_empty() {
                raw_tracks.push(ImportedTrack {
                    artist: t_artist,
                    title: t_title,
                    play_count: 1,
                    genre: String::new(),
                });
            }
        }
    }

    let (tracks, top_artists, total_raw_rows) = aggregate_tracks_and_artists(raw_tracks, 500);
    if tracks.is_empty() {
        return Err("No tracks found in that Spotify link. Make sure the playlist is public, or upload a CSV export.".to_string());
    }

    let _ = title;
    Ok(ImportPreview {
        source: "Spotify".to_string(),
        suggested_title: "Spotify Import".to_string(),
        note: format!("Loaded {} tracks from Spotify public playlist.", tracks.len()),
        tracks,
        top_artists,
        total_raw_rows,
    })
}

pub fn fetch_spotify_playlist_native(url_or_id: &str) -> Result<SpotifyImportedPlaylist, String> {
    let pid = extract_spotify_playlist_id(url_or_id).ok_or_else(|| {
        "Paste a valid public Spotify playlist URL (open.spotify.com/playlist/...) or URI.".to_string()
    })?;

    let embed_url = format!("https://open.spotify.com/embed/playlist/{pid}");
    let html = web_agent()
        .get(&embed_url)
        .call()
        .map_err(|e| format!("Could not reach Spotify playlist page: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading Spotify response: {e}"))?;

    let marker = "id=\"__NEXT_DATA__\"";
    let script_start = html.find(marker).ok_or_else(|| {
        "Spotify playlist is private or unavailable. Set it to Public on Spotify, or import a CSV export.".to_string()
    })?;
    let after_tag = &html[script_start..];
    let json_start = after_tag
        .find('>')
        .ok_or_else(|| "Could not parse Spotify playlist payload.".to_string())?
        + 1;
    let json_end = after_tag[json_start..]
        .find("</script>")
        .ok_or_else(|| "Could not locate Spotify playlist data.".to_string())?;
    let json_str = &after_tag[json_start..json_start + json_end];

    let val: Value = serde_json::from_str(json_str)
        .map_err(|e| format!("Failed to parse Spotify playlist JSON: {e}"))?;

    let entity = val
        .pointer("/props/pageProps/state/data/entity")
        .ok_or_else(|| {
            "Spotify playlist metadata was empty. Make sure the playlist is Public.".to_string()
        })?;

    let title = entity
        .get("name")
        .and_then(|v| v.as_str())
        .or_else(|| entity.get("title").and_then(|v| v.as_str()))
        .map(|s| decode_html_entities(s.trim()))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Spotify Playlist".to_string());

    let cover_url = entity
        .pointer("/coverArt/sources/0/url")
        .and_then(|v| v.as_str())
        .or_else(|| entity.pointer("/visualIdentity/image/0/url").and_then(|v| v.as_str()))
        .unwrap_or("")
        .trim()
        .to_string();

    let mut tracks: Vec<SpotifyTrackItem> = Vec::new();
    if let Some(arr) = entity.get("trackList").and_then(|v| v.as_array()) {
        for (idx, item) in arr.iter().enumerate() {
            let t_title = decode_html_entities(
                item.get("title")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .trim(),
            );
            let t_artist = decode_html_entities(
                item.get("subtitle")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .replace('\u{00a0}', " ")
                    .trim(),
            );
            if t_title.is_empty() {
                continue;
            }
            let uri = item
                .get("uri")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let dur_ms = item.get("duration").and_then(|v| v.as_u64()).unwrap_or(0);
            let duration_sec = if dur_ms >= 1000 {
                (dur_ms / 1000) as u32
            } else {
                210
            };
            let preview_url = item
                .pointer("/audioPreview/url")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_string();
            let inferred = infer_genres_from_metadata(&t_artist, &t_title, "");
            let genre = inferred.into_iter().next().unwrap_or_default();
            let track_id = if !uri.is_empty() {
                uri.clone()
            } else {
                format!("sp:{pid}:{idx}")
            };
            tracks.push(SpotifyTrackItem {
                id: track_id,
                spotify_uri: uri,
                title: t_title,
                artist: t_artist,
                album: title.clone(),
                genre,
                thumbnail_url: cover_url.clone(),
                duration_sec,
                preview_url,
            });
        }
    }

    if tracks.is_empty() {
        return Err("No tracks found in that Spotify playlist link. Ensure it is Public or use a CSV export.".to_string());
    }

    Ok(SpotifyImportedPlaylist {
        id: format!("sp_pl_{pid}"),
        title,
        source_url: format!("https://open.spotify.com/playlist/{pid}"),
        cover_url,
        tracks,
        imported_at: now_unix_secs(),
    })
}

pub fn parse_spotify_csv_native(title: &str, raw_text: &str) -> Result<SpotifyImportedPlaylist, String> {
    let (parsed, _artists, _raw) = parse_raw_tracklist(raw_text);
    if parsed.is_empty() {
        return Err("No valid tracks found in that Spotify CSV file.".to_string());
    }
    let clean_title = if title.trim().is_empty() {
        "Imported Spotify Playlist".to_string()
    } else {
        title.trim().to_string()
    };
    let now = now_unix_secs();
    let tracks: Vec<SpotifyTrackItem> = parsed
        .into_iter()
        .enumerate()
        .map(|(i, t)| {
            let genre = if !t.genre.trim().is_empty() {
                t.genre
            } else {
                infer_genres_from_metadata(&t.artist, &t.title, "")
                    .into_iter()
                    .next()
                    .unwrap_or_default()
            };
            SpotifyTrackItem {
                id: format!("sp_csv_{now}_{i}"),
                spotify_uri: String::new(),
                title: t.title,
                artist: t.artist,
                album: clean_title.clone(),
                genre,
                thumbnail_url: String::new(),
                duration_sec: 210,
                preview_url: String::new(),
            }
        })
        .collect();

    Ok(SpotifyImportedPlaylist {
        id: format!("sp_csv_{now}"),
        title: clean_title,
        source_url: String::new(),
        cover_url: String::new(),
        tracks,
        imported_at: now,
    })
}

fn collect_apple_jsonld_tracks(val: &Value, out: &mut Vec<ImportedTrack>) {
    match val {
        Value::Object(map) => {
            if let Some(t_arr) = map.get("track").and_then(|v| v.as_array()) {
                for item in t_arr {
                    let title = item
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .trim()
                        .to_string();
                    let mut artist = String::new();
                    if let Some(by) = item.get("byArtist") {
                        if let Some(arr) = by.as_array() {
                            let names: Vec<&str> = arr
                                .iter()
                                .filter_map(|a| a.get("name").and_then(|n| n.as_str()))
                                .collect();
                            artist = names.join(", ");
                        } else if let Some(n) = by.get("name").and_then(|n| n.as_str()) {
                            artist = n.to_string();
                        } else if let Some(s) = by.as_str() {
                            artist = s.to_string();
                        }
                    }
                    if !title.is_empty() {
                        out.push(ImportedTrack {
                            artist,
                            title,
                            play_count: 1,
                            genre: String::new(),
                        });
                    }
                }
            }
            for v in map.values() {
                collect_apple_jsonld_tracks(v, out);
            }
        }
        Value::Array(arr) => {
            for v in arr {
                collect_apple_jsonld_tracks(v, out);
            }
        }
        _ => {}
    }
}

fn fetch_apple_music_playlist(url: &str) -> Result<ImportPreview, String> {
    let clean_url = url.trim();
    let lower = clean_url.to_ascii_lowercase();
    let is_valid_apple = lower.starts_with("https://music.apple.com/")
        && clean_url.len() <= 1024
        && !clean_url.chars().any(|c| c.is_control() || c.is_whitespace())
        && !clean_url["https://".len()..]
            .split('/')
            .next()
            .unwrap_or("")
            .contains('@');
    if !is_valid_apple {
        return Err("Paste a valid public Apple Music playlist link (https://music.apple.com/...) or use CSV Import.".to_string());
    }

    let html = web_agent()
        .get(clean_url)
        .call()
        .map_err(|e| format!("Could not fetch Apple Music playlist page: {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading Apple Music response: {e}"))?;

    let mut playlist_title = "Apple Music Import".to_string();
    let mut raw_tracks: Vec<ImportedTrack> = Vec::new();

    let mut search_from = 0usize;
    let ld_marker = "application/ld+json";
    while let Some(pos) = html[search_from..].find(ld_marker) {
        let abs = search_from + pos;
        let rest = &html[abs..];
        if let Some(gt) = rest.find('>') {
            let body = &rest[gt + 1..];
            if let Some(end) = body.find("</script>") {
                let block = body[..end].trim();
                if let Ok(val) = serde_json::from_str::<Value>(block) {
                    if let Some(name) = val.get("name").and_then(|v| v.as_str()) {
                        if !name.trim().is_empty() && playlist_title == "Apple Music Import" {
                            playlist_title = decode_html_entities(name.trim());
                        }
                    }
                    collect_apple_jsonld_tracks(&val, &mut raw_tracks);
                }
                search_from = abs + gt + 1 + end;
                continue;
            }
        }
        break;
    }

    let (tracks, top_artists, total_raw_rows) = aggregate_tracks_and_artists(raw_tracks, 500);
    if tracks.is_empty() {
        return Err("Apple Music did not expose public tracks for that URL. Ensure the playlist is shared publicly, or upload a CSV export.".to_string());
    }

    let _ = playlist_title;
    Ok(ImportPreview {
        source: "Apple Music".to_string(),
        suggested_title: "Apple Import".to_string(),
        note: format!("Loaded {} tracks from Apple Music playlist.", tracks.len()),
        tracks,
        top_artists,
        total_raw_rows,
    })
}

fn extract_lastfm_username(input: &str) -> Option<String> {
    let trimmed = input.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return None;
    }
    if let Some(idx) = trimmed.find("last.fm/user/") {
        let rest = &trimmed[idx + "last.fm/user/".len()..];
        let user = rest.split('/').next().unwrap_or("").trim();
        if !user.is_empty() {
            return Some(user.to_string());
        }
    }
    let clean = trimmed.trim_start_matches('@');
    if clean.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-') {
        return Some(clean.to_string());
    }
    None
}

fn extract_html_attr(fragment: &str, attr_name: &str) -> Option<String> {
    let needle = format!("{attr_name}=\"");
    let start = fragment.find(&needle)? + needle.len();
    let rest = &fragment[start..];
    let end = rest.find('"')?;
    Some(decode_html_entities(&rest[..end]))
}

fn fetch_lastfm_profile(username_or_url: &str, mode: &str) -> Result<ImportPreview, String> {
    let user = extract_lastfm_username(username_or_url)
        .ok_or_else(|| "Enter a valid Last.fm username or profile URL (e.g. last.fm/user/yourname).".to_string())?;

    let enc_user = urlencoding::encode(&user);
    let (url, label) = match mode {
        "loved" => (
            format!("https://www.last.fm/user/{enc_user}/loved"),
            format!("{user}'s Last.fm Loved Tracks"),
        ),
        "recent" => (
            format!("https://www.last.fm/user/{enc_user}/library"),
            format!("{user}'s Last.fm Recent Tracks"),
        ),
        "top_7day" => (
            format!("https://www.last.fm/user/{enc_user}/library/tracks?date_preset=LAST_7_DAYS"),
            format!("{user}'s Last.fm Top Tracks (7 Days)"),
        ),
        "top_1month" => (
            format!("https://www.last.fm/user/{enc_user}/library/tracks?date_preset=LAST_30_DAYS"),
            format!("{user}'s Last.fm Top Tracks (30 Days)"),
        ),
        "top_12month" => (
            format!("https://www.last.fm/user/{enc_user}/library/tracks?date_preset=LAST_365_DAYS"),
            format!("{user}'s Last.fm Top Tracks (12 Months)"),
        ),
        _ => (
            format!("https://www.last.fm/user/{enc_user}/library/tracks?date_preset=ALL"),
            format!("{user}'s Last.fm Top Tracks (All Time)"),
        ),
    };

    let html = web_agent()
        .get(&url)
        .call()
        .map_err(|e| format!("Could not load Last.fm profile '{user}': {e}"))?
        .into_string()
        .map_err(|e| format!("Failed reading Last.fm response: {e}"))?;

    let mut raw_tracks: Vec<ImportedTrack> = Vec::new();
    let mut pos = 0usize;
    while let Some(found) = html[pos..].find("data-track-name=\"") {
        let abs = pos + found;
        let window_end = (abs + 1200).min(html.len());
        let chunk = &html[abs..window_end];
        if let Some(title) = extract_html_attr(chunk, "data-track-name") {
            let artist = extract_html_attr(chunk, "data-artist-name").unwrap_or_default();
            if !title.trim().is_empty() {
                raw_tracks.push(ImportedTrack {
                    artist,
                    title,
                    play_count: 1,
                    genre: String::new(),
                });
            }
        }
        pos = abs + 17;
    }

    let (tracks, top_artists, total_raw_rows) = aggregate_tracks_and_artists(raw_tracks, 100);
    if tracks.is_empty() {
        return Err(format!(
            "No public tracks found for Last.fm user '{user}'. Make sure your Last.fm listening history is public or upload a Last.fm CSV."
        ));
    }

    let _ = label;
    Ok(ImportPreview {
        source: "Last.fm".to_string(),
        suggested_title: "Last.fm Import".to_string(),
        note: format!("Loaded {} tracks from Last.fm profile '{user}'.", tracks.len()),
        tracks,
        top_artists,
        total_raw_rows,
    })
}

pub fn preview_import(
    source: &str,
    input: &str,
    mode: &str,
    raw_text: &str,
) -> Result<ImportPreview, String> {
    if !raw_text.trim().is_empty() {
        let (tracks, top_artists, total_raw_rows) = parse_raw_tracklist(raw_text);
        if tracks.is_empty() {
            return Err("Could not detect any tracks in the CSV or text. Make sure your CSV has Track/Title and Artist columns, or use 'Artist - Song' lines.".to_string());
        }
        let raw_head = raw_text
            .lines()
            .take(5)
            .collect::<Vec<_>>()
            .join(" ")
            .to_lowercase();
        let (clean_src, default_pl_name) = match source.to_lowercase().as_str() {
            "spotify" => ("Spotify", "Spotify Import"),
            "applemusic" | "apple" => ("Apple Music", "Apple Import"),
            "lastfm" => ("Last.fm", "Last.fm Import"),
            _ => {
                if raw_head.contains("scrobble")
                    || raw_head.contains("lastfm")
                    || raw_head.contains("last.fm")
                    || raw_head.contains("uts")
                {
                    ("Last.fm", "Last.fm Import")
                } else if raw_head.contains("spotify")
                    || raw_head.contains("exportify")
                    || raw_head.contains("track uri")
                {
                    ("Spotify", "Spotify Import")
                } else if raw_head.contains("apple") || raw_head.contains("itunes") {
                    ("Apple Music", "Apple Import")
                } else {
                    ("CSV", "CSV Import")
                }
            }
        };
        return Ok(ImportPreview {
            source: clean_src.to_string(),
            suggested_title: default_pl_name.to_string(),
            note: format!(
                "Analyzed {total_raw_rows} rows → {} unique tracks & {} top artists.",
                tracks.len(),
                top_artists.len()
            ),
            tracks,
            top_artists,
            total_raw_rows,
        });
    }

    match source.to_lowercase().as_str() {
        "csv" => Err("Select one or more .csv files (or paste your CSV / tracklist) to analyze.".to_string()),
        "spotify" => fetch_spotify_playlist(input),
        "applemusic" | "apple" => fetch_apple_music_playlist(input),
        "lastfm" => fetch_lastfm_profile(input, mode),
        _ => Err("Unsupported import source. Choose CSV, Spotify, Apple Music, or Last.fm.".to_string()),
    }
}
