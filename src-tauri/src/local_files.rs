use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::thread;

const MAX_SCAN_DEPTH: usize = 8;
const MAX_LOCAL_TRACKS: usize = 5000;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalTrack {
    pub id: String,
    pub path: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub ext: String,
    pub size_bytes: u64,
    pub stream_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LocalScanResult {
    pub port: u16,
    pub tracks: Vec<LocalTrack>,
}

static FILE_REGISTRY: OnceLock<Mutex<HashMap<String, PathBuf>>> = OnceLock::new();
static SERVER_PORT: OnceLock<u16> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, PathBuf>> {
    FILE_REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn fnv1a_hex(input: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in input.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn mime_for_ext(ext: &str) -> &'static str {
    match ext {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "wav" => "audio/wav",
        "m4a" | "mp4" => "audio/mp4",
        "ogg" | "opus" => "audio/ogg",
        "aac" => "audio/aac",
        "webm" => "audio/webm",
        _ => "application/octet-stream",
    }
}

fn is_supported_audio(ext: &str) -> bool {
    matches!(ext, "mp3" | "flac" | "wav" | "m4a" | "ogg" | "opus" | "aac" | "webm")
}

pub fn ensure_server_port() -> u16 {
    *SERVER_PORT.get_or_init(|| {
        let server = match tiny_http::Server::http("127.0.0.1:0") {
            Ok(s) => s,
            Err(_) => return 0,
        };
        let port = server.server_addr().to_ip().map(|a| a.port()).unwrap_or(0);
        thread::spawn(move || {
            for request in server.incoming_requests() {
                let url = request.url().to_string();
                let id = url
                    .split('?')
                    .next()
                    .unwrap_or("")
                    .strip_prefix("/local/")
                    .unwrap_or("");
                let path_opt = {
                    let map = registry().lock().unwrap_or_else(|e| e.into_inner());
                    map.get(id).cloned()
                };
                let Some(path) = path_opt else {
                    let _ = request.respond(tiny_http::Response::empty(tiny_http::StatusCode(404)));
                    continue;
                };
                let Ok(mut file) = File::open(&path) else {
                    let _ = request.respond(tiny_http::Response::empty(tiny_http::StatusCode(404)));
                    continue;
                };
                let Ok(meta) = file.metadata() else {
                    let _ = request.respond(tiny_http::Response::empty(tiny_http::StatusCode(500)));
                    continue;
                };
                let total_len = meta.len();
                let ext = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .unwrap_or("")
                    .to_ascii_lowercase();
                let mime = mime_for_ext(&ext);

                let range_hdr = request
                    .headers()
                    .iter()
                    .find(|h| h.field.equiv("Range"))
                    .map(|h| h.value.as_str().to_string());

                if let Some(rh) = range_hdr {
                    if let Some(spec) = rh.strip_prefix("bytes=") {
                        let first_range = spec.split(',').next().unwrap_or("");
                        let mut parts = first_range.splitn(2, '-');
                        let start_s = parts.next().unwrap_or("").trim();
                        let end_s = parts.next().unwrap_or("").trim();
                        let start: u64 = start_s.parse().unwrap_or(0);
                        let end: u64 = if end_s.is_empty() {
                            total_len.saturating_sub(1)
                        } else {
                            end_s.parse().unwrap_or(total_len.saturating_sub(1)).min(total_len.saturating_sub(1))
                        };
                        if start < total_len && start <= end {
                            let chunk_len = (end - start) + 1;
                            if file.seek(SeekFrom::Start(start)).is_ok() {
                                let headers = vec![
                                    tiny_http::Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap(),
                                    tiny_http::Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]).unwrap(),
                                    tiny_http::Header::from_bytes(
                                        &b"Content-Range"[..],
                                        format!("bytes {start}-{end}/{total_len}").as_bytes(),
                                    )
                                    .unwrap(),
                                    tiny_http::Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap(),
                                ];
                                let resp = tiny_http::Response::new(
                                    tiny_http::StatusCode(206),
                                    headers,
                                    file.take(chunk_len),
                                    Some(chunk_len as usize),
                                    None,
                                );
                                let _ = request.respond(resp);
                                continue;
                            }
                        }
                    }
                }

                let headers = vec![
                    tiny_http::Header::from_bytes(&b"Content-Type"[..], mime.as_bytes()).unwrap(),
                    tiny_http::Header::from_bytes(&b"Accept-Ranges"[..], &b"bytes"[..]).unwrap(),
                    tiny_http::Header::from_bytes(&b"Access-Control-Allow-Origin"[..], &b"*"[..]).unwrap(),
                ];
                let resp = tiny_http::Response::new(
                    tiny_http::StatusCode(200),
                    headers,
                    file,
                    Some(total_len as usize),
                    None,
                );
                let _ = request.respond(resp);
            }
        });
        port
    })
}

fn decode_id3_text(raw: &[u8]) -> Option<String> {
    if raw.is_empty() {
        return None;
    }
    let enc = raw[0];
    let body = &raw[1..];
    let s = match enc {
        0 => body.iter().map(|&b| b as char).collect::<String>(),
        3 => String::from_utf8_lossy(body).into_owned(),
        1 | 2 => {
            let (le, bytes) = if body.len() >= 2 && body[0] == 0xFF && body[1] == 0xFE {
                (true, &body[2..])
            } else if body.len() >= 2 && body[0] == 0xFE && body[1] == 0xFF {
                (false, &body[2..])
            } else {
                (enc == 1, body)
            };
            let u16s: Vec<u16> = bytes
                .chunks_exact(2)
                .map(|c| if le { u16::from_le_bytes([c[0], c[1]]) } else { u16::from_be_bytes([c[0], c[1]]) })
                .collect();
            String::from_utf16_lossy(&u16s)
        }
        _ => String::from_utf8_lossy(body).into_owned(),
    };
    let trimmed = s.trim_matches(char::from(0)).trim().to_string();
    if trimmed.is_empty() { None } else { Some(trimmed) }
}

fn read_id3v2_tags(path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(mut f) = File::open(path) else { return (None, None, None); };
    let mut hdr = [0u8; 10];
    if f.read_exact(&mut hdr).is_err() || &hdr[0..3] != b"ID3" {
        return (None, None, None);
    }
    let ver = hdr[3];
    if ver != 3 && ver != 4 {
        return (None, None, None);
    }
    let tag_size = (((hdr[6] & 0x7F) as usize) << 21)
        | (((hdr[7] & 0x7F) as usize) << 14)
        | (((hdr[8] & 0x7F) as usize) << 7)
        | ((hdr[9] & 0x7F) as usize);
    let cap = tag_size.min(128 * 1024);
    let mut buf = vec![0u8; cap];
    let n = f.read(&mut buf).unwrap_or(0);
    buf.truncate(n);

    let (mut title, mut artist, mut album) = (None, None, None);
    let mut pos = 0usize;
    while pos + 10 <= buf.len() {
        let fid = &buf[pos..pos + 4];
        if fid == [0, 0, 0, 0] {
            break;
        }
        let fsize = if ver == 4 {
            (((buf[pos + 4] & 0x7F) as usize) << 21)
                | (((buf[pos + 5] & 0x7F) as usize) << 14)
                | (((buf[pos + 6] & 0x7F) as usize) << 7)
                | ((buf[pos + 7] & 0x7F) as usize)
        } else {
            u32::from_be_bytes([buf[pos + 4], buf[pos + 5], buf[pos + 6], buf[pos + 7]]) as usize
        };
        pos += 10;
        if fsize == 0 || pos + fsize > buf.len() {
            break;
        }
        let payload = &buf[pos..pos + fsize];
        match fid {
            b"TIT2" if title.is_none() => title = decode_id3_text(payload),
            b"TPE1" if artist.is_none() => artist = decode_id3_text(payload),
            b"TALB" if album.is_none() => album = decode_id3_text(payload),
            _ => {}
        }
        if title.is_some() && artist.is_some() && album.is_some() {
            break;
        }
        pos += fsize;
    }
    (title, artist, album)
}

fn read_flac_tags(path: &Path) -> (Option<String>, Option<String>, Option<String>) {
    let Ok(mut f) = File::open(path) else { return (None, None, None); };
    let mut magic = [0u8; 4];
    if f.read_exact(&mut magic).is_err() || &magic != b"fLaC" {
        return (None, None, None);
    }
    let (mut title, mut artist, mut album) = (None, None, None);
    for _ in 0..16 {
        let mut bh = [0u8; 4];
        if f.read_exact(&mut bh).is_err() {
            break;
        }
        let is_last = (bh[0] & 0x80) != 0;
        let btype = bh[0] & 0x7F;
        let blen = ((bh[1] as usize) << 16) | ((bh[2] as usize) << 8) | (bh[3] as usize);
        if btype == 4 && blen <= 256 * 1024 {
            let mut buf = vec![0u8; blen];
            if f.read_exact(&mut buf).is_ok() && buf.len() >= 8 {
                let mut p = 0usize;
                let vlen = u32::from_le_bytes([buf[0], buf[1], buf[2], buf[3]]) as usize;
                p += 4 + vlen;
                if p + 4 <= buf.len() {
                    let count = u32::from_le_bytes([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]) as usize;
                    p += 4;
                    for _ in 0..count.min(64) {
                        if p + 4 > buf.len() { break; }
                        let clen = u32::from_le_bytes([buf[p], buf[p + 1], buf[p + 2], buf[p + 3]]) as usize;
                        p += 4;
                        if p + clen > buf.len() { break; }
                        if let Ok(entry) = std::str::from_utf8(&buf[p..p + clen]) {
                            if let Some((k, v)) = entry.split_once('=') {
                                let val = v.trim();
                                if !val.is_empty() {
                                    match k.to_ascii_uppercase().as_str() {
                                        "TITLE" if title.is_none() => title = Some(val.to_string()),
                                        "ARTIST" if artist.is_none() => artist = Some(val.to_string()),
                                        "ALBUM" if album.is_none() => album = Some(val.to_string()),
                                        _ => {}
                                    }
                                }
                            }
                        }
                        p += clen;
                    }
                }
            }
            break;
        } else if f.seek(SeekFrom::Current(blen as i64)).is_err() {
            break;
        }
        if is_last {
            break;
        }
    }
    (title, artist, album)
}

fn parse_filename_fallback(path: &Path) -> (String, String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Unknown Track")
        .trim();
    let album = path
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|s| s.to_str())
        .unwrap_or("Local Files")
        .trim()
        .to_string();
    if let Some((a, t)) = stem.split_once(" - ") {
        let a = a.trim();
        let t = t.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string(), album);
        }
    }
    (stem.to_string(), "Local Artist".to_string(), album)
}

fn walk_dir(dir: &Path, depth: usize, port: u16, out: &mut Vec<LocalTrack>, reg: &mut HashMap<String, PathBuf>) {
    if depth > MAX_SCAN_DEPTH || out.len() >= MAX_LOCAL_TRACKS {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        if out.len() >= MAX_LOCAL_TRACKS {
            break;
        }
        let path = entry.path();
        if path.is_dir() {
            walk_dir(&path, depth + 1, port, out, reg);
        } else if path.is_file() {
            let ext = path
                .extension()
                .and_then(|e| e.to_str())
                .unwrap_or("")
                .to_ascii_lowercase();
            if !is_supported_audio(&ext) {
                continue;
            }
            let size_bytes = entry.metadata().map(|m| m.len()).unwrap_or(0);
            let path_str = path.to_string_lossy().into_owned();
            let id = fnv1a_hex(&path_str.to_ascii_lowercase());
            let (tag_title, tag_artist, tag_album) = match ext.as_str() {
                "mp3" => read_id3v2_tags(&path),
                "flac" => read_flac_tags(&path),
                _ => (None, None, None),
            };
            let (fb_title, fb_artist, fb_album) = parse_filename_fallback(&path);
            reg.insert(id.clone(), path);
            out.push(LocalTrack {
                stream_url: format!("http://127.0.0.1:{port}/local/{id}"),
                id,
                path: path_str,
                title: tag_title.unwrap_or(fb_title),
                artist: tag_artist.unwrap_or(fb_artist),
                album: tag_album.unwrap_or(fb_album),
                ext: ext.to_ascii_uppercase(),
                size_bytes,
            });
        }
    }
}

pub fn scan_folders(folders: &[String]) -> LocalScanResult {
    let port = ensure_server_port();
    let mut tracks = Vec::new();
    let mut reg_updates = HashMap::new();
    for raw in folders {
        let p = Path::new(raw.trim());
        if p.exists() && p.is_dir() {
            walk_dir(p, 0, port, &mut tracks, &mut reg_updates);
        }
    }
    tracks.sort_by(|a, b| {
        a.artist
            .to_ascii_lowercase()
            .cmp(&b.artist.to_ascii_lowercase())
            .then_with(|| a.album.to_ascii_lowercase().cmp(&b.album.to_ascii_lowercase()))
            .then_with(|| a.title.to_ascii_lowercase().cmp(&b.title.to_ascii_lowercase()))
    });
    if let Ok(mut map) = registry().lock() {
        *map = reg_updates;
    }
    LocalScanResult { port, tracks }
}

pub fn default_music_dir() -> Option<String> {
    directories::UserDirs::new()
        .and_then(|u| u.audio_dir().map(|p| p.to_string_lossy().into_owned()))
}

#[cfg(target_os = "windows")]
pub fn pick_folder_dialog() -> Result<Option<String>, String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let ps = "Add-Type -AssemblyName System.Windows.Forms; $d = New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description = 'Select a folder containing local music files'; $d.ShowNewFolderButton = $false; if ($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { Write-Output $d.SelectedPath }";
    let output = std::process::Command::new("powershell")
        .args(["-NoProfile", "-Sta", "-Command", ps])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| format!("Failed to open folder picker: {e}"))?;
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_folder_dialog() -> Result<Option<String>, String> {
    Ok(default_music_dir())
}