use crate::logger;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{Read, Write};
use std::process::Command;
use std::time::Instant;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const REPO_OWNER: &str = "supermassive1";
const REPO_NAME: &str = "FREQ";

#[derive(Debug, Clone, Serialize)]
pub struct UpdateInfo {
    pub available: bool,
    pub current_version: String,
    pub latest_version: String,
    pub download_url: String,
    pub release_url: String,
    pub asset_api_url: String,
    pub asset_name: String,
    pub is_installer: bool,
    pub sha256sums_url: String,
    pub sha256sums_api_url: String,
    pub has_sha256sums: bool,
    pub status_note: String,
    pub release_notes: String,
}

/// Compact, zero-dependency streaming FIPS 180-4 SHA-256 hasher for verifying release binaries.
struct Sha256Hasher {
    state: [u32; 8],
    block: [u8; 64],
    block_len: usize,
    total_bytes: u64,
}

impl Sha256Hasher {
    fn new() -> Self {
        Self {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            block: [0u8; 64],
            block_len: 0,
            total_bytes: 0,
        }
    }

    fn compress(&mut self, chunk: &[u8; 64]) {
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

        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }

        self.state[0] = self.state[0].wrapping_add(a);
        self.state[1] = self.state[1].wrapping_add(b);
        self.state[2] = self.state[2].wrapping_add(c);
        self.state[3] = self.state[3].wrapping_add(d);
        self.state[4] = self.state[4].wrapping_add(e);
        self.state[5] = self.state[5].wrapping_add(f);
        self.state[6] = self.state[6].wrapping_add(g);
        self.state[7] = self.state[7].wrapping_add(h);
    }

    fn update(&mut self, mut data: &[u8]) {
        self.total_bytes = self.total_bytes.wrapping_add(data.len() as u64);
        if self.block_len > 0 {
            let take = (64 - self.block_len).min(data.len());
            self.block[self.block_len..self.block_len + take].copy_from_slice(&data[..take]);
            self.block_len += take;
            data = &data[take..];
            if self.block_len == 64 {
                let blk = self.block;
                self.compress(&blk);
                self.block_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut blk = [0u8; 64];
            blk.copy_from_slice(&data[..64]);
            self.compress(&blk);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.block[..data.len()].copy_from_slice(data);
            self.block_len = data.len();
        }
    }

    fn finalize_hex(mut self) -> String {
        let bit_len = self.total_bytes.wrapping_mul(8);
        self.block[self.block_len] = 0x80;
        self.block_len += 1;
        if self.block_len > 56 {
            for b in &mut self.block[self.block_len..64] {
                *b = 0;
            }
            let blk = self.block;
            self.compress(&blk);
            self.block_len = 0;
        }
        for b in &mut self.block[self.block_len..56] {
            *b = 0;
        }
        self.block[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let blk = self.block;
        self.compress(&blk);

        let mut out = String::with_capacity(64);
        for word in &self.state {
            use std::fmt::Write as _;
            let _ = write!(&mut out, "{word:08x}");
        }
        out
    }
}

fn leaf_filename(path: &str) -> &str {
    path.trim()
        .trim_start_matches('*')
        .trim_start_matches("./")
        .trim_start_matches(".\\")
        .rsplit(['/', '\\'])
        .next()
        .unwrap_or("")
        .trim()
}

/// Parses a standard GNU `sha256sum` manifest (`<64-hex>  <filename>`) for `target_asset`.
fn parse_sha256sums_for_asset(manifest: &str, target_asset: &str) -> Option<String> {
    let target_leaf = leaf_filename(target_asset);
    if target_leaf.is_empty() {
        return None;
    }
    let clean = manifest.strip_prefix('\u{feff}').unwrap_or(manifest);
    for raw_line in clean.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let mut parts = line.splitn(2, |c: char| c.is_ascii_whitespace());
        let hash = parts.next().unwrap_or("").trim();
        let file_part = parts.next().unwrap_or("").trim();
        if hash.len() != 64 || !hash.bytes().all(|b| b.is_ascii_hexdigit()) {
            continue;
        }
        if leaf_filename(file_part).eq_ignore_ascii_case(target_leaf) {
            return Some(hash.to_ascii_lowercase());
        }
    }
    None
}

#[derive(Deserialize)]
struct GhRelease {
    tag_name: String,
    html_url: Option<String>,
    body: Option<String>,
    assets: Option<Vec<GhAsset>>,
}

#[derive(Deserialize, Clone)]
struct GhAsset {
    name: String,
    url: String,
    browser_download_url: String,
}

fn parse_semver(v: &str) -> (u64, u64, u64) {
    let clean = v.trim().trim_start_matches('v').trim_start_matches('V');
    let mut parts = clean.split('.');
    let major = parts
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let minor = parts
        .next()
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    let patch = parts
        .next()
        .and_then(|s| s.split('-').next())
        .and_then(|s| s.parse::<u64>().ok())
        .unwrap_or(0);
    (major, minor, patch)
}

fn is_trusted_github_release_url(url: &str) -> bool {
    let u = url.trim();
    if u.is_empty()
        || u.len() > 2048
        || u.chars().any(|c| c.is_control() || c.is_whitespace())
    {
        return false;
    }
    let Some(rest) = u.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = authority.split(':').next().unwrap_or("").to_ascii_lowercase();
    matches!(
        host.as_str(),
        "github.com"
            | "api.github.com"
            | "objects.githubusercontent.com"
            | "release-assets.githubusercontent.com"
            | "github-releases.githubusercontent.com"
            | "codeload.github.com"
    )
}

fn has_unsafe_batch_chars(path_str: &str) -> bool {
    path_str.is_empty()
        || path_str.chars().any(|c| {
            matches!(
                c,
                '"' | '&' | '|' | '<' | '>' | '%' | '!' | '^' | '\r' | '\n' | '\0'
            )
        })
}

fn resolve_explicit_github_token(saved_token: &str) -> Option<String> {
    let trimmed = saved_token.trim();
    if !trimmed.is_empty() {
        return Some(trimmed.to_string());
    }
    if let Ok(env_tok) = std::env::var("GH_TOKEN").or_else(|_| std::env::var("GITHUB_TOKEN")) {
        let t = env_tok.trim().to_string();
        if !t.is_empty() {
            return Some(t);
        }
    }
    None
}

/// Strictly select the standalone `freq.exe` desktop application binary first so we NEVER
/// accidentally overwrite `freq.exe` with `FREQ-vX.Y.Z-Setup.exe`.
/// Only if a release genuinely lacks `freq.exe`, fall back to a `*Setup.exe` flagged with `is_installer = true`,
/// which is executed from a private staging location rather than overwriting `freq.exe`.
fn select_release_asset(assets: &[GhAsset]) -> Option<(GhAsset, bool)> {
    // Pass 1: Exact `freq.exe` app binary (preferred, clean in-place swap)
    if let Some(a) = assets.iter().find(|a| a.name.eq_ignore_ascii_case("freq.exe")) {
        return Some((a.clone(), false));
    }
    // Pass 2: Any non-installer, non-uninstaller `.exe`
    if let Some(a) = assets.iter().find(|a| {
        let low = a.name.to_lowercase();
        low.ends_with(".exe")
            && !low.contains("setup")
            && !low.contains("install")
            && !low.contains("uninst")
    }) {
        return Some((a.clone(), false));
    }
    // Pass 3: Installer fallback (`*Setup.exe`), explicitly marked `is_installer = true`
    if let Some(a) = assets.iter().find(|a| {
        let low = a.name.to_lowercase();
        low.ends_with(".exe") && low.contains("setup") && !low.contains("uninst")
    }) {
        return Some((a.clone(), true));
    }
    None
}

pub fn check_for_github_update(saved_token: &str) -> Result<UpdateInfo, String> {
    let current = env!("CARGO_PKG_VERSION").to_string();
    let url = format!("https://api.github.com/repos/{REPO_OWNER}/{REPO_NAME}/releases/latest");
    let token = resolve_explicit_github_token(saved_token);

    let agent = ureq::AgentBuilder::new()
        .timeout(std::time::Duration::from_secs(12))
        .user_agent(&format!("FREQ/{current} (Windows)"))
        .build();

    let mut req = agent
        .get(&url)
        .set("Accept", "application/vnd.github+json")
        .set("X-GitHub-Api-Version", "2022-11-28");
    if let Some(ref tok) = token {
        req = req.set("Authorization", &format!("Bearer {tok}"));
    }

    let resp = match req.call() {
        Ok(r) => r,
        Err(ureq::Error::Status(404, _)) => {
            return Ok(UpdateInfo {
                available: false,
                current_version: current.clone(),
                latest_version: current,
                download_url: String::new(),
                release_url: format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases"),
                asset_api_url: String::new(),
                asset_name: String::new(),
                is_installer: false,
                sha256sums_url: String::new(),
                sha256sums_api_url: String::new(),
                has_sha256sums: false,
                status_note: "No published GitHub Releases found yet (or private repo needs a GitHub token in Settings).".to_string(),
                release_notes: String::new(),
            });
        }
        Err(e) => return Err(format!("Update check failed: {e}")),
    };

    let rel: GhRelease = resp
        .into_json()
        .map_err(|e| format!("Failed to parse GitHub release JSON: {e}"))?;

    let latest_clean = rel
        .tag_name
        .trim()
        .trim_start_matches('v')
        .trim_start_matches('V')
        .to_string();

    let release_notes = rel.body.unwrap_or_default().trim().to_string();
    let assets = rel.assets.unwrap_or_default();
    let selected = select_release_asset(&assets);
    let sha_asset = assets
        .iter()
        .find(|a| a.name.eq_ignore_ascii_case("SHA256SUMS.txt"))
        .cloned();

    let (download_url, asset_api_url, asset_name, is_installer) = match selected {
        Some((a, is_inst)) => (a.browser_download_url, a.url, a.name, is_inst),
        None => (String::new(), String::new(), String::new(), false),
    };
    let (sha256sums_url, sha256sums_api_url, has_sha256sums) = match sha_asset {
        Some(a) => (a.browser_download_url, a.url, true),
        None => (String::new(), String::new(), false),
    };
    let urls_trusted = (!download_url.is_empty() && is_trusted_github_release_url(&download_url))
        || (!asset_api_url.is_empty() && is_trusted_github_release_url(&asset_api_url));
    let available = parse_semver(&latest_clean) > parse_semver(&current)
        && !asset_name.is_empty()
        && urls_trusted
        && has_sha256sums;

    logger::log_event(
        "UPDATER",
        &format!(
            "Checked GitHub releases: current=v{current} latest=v{latest_clean} available={available} asset={asset_name} is_installer={is_installer} has_sha256sums={has_sha256sums}"
        ),
    );

    Ok(UpdateInfo {
        available,
        current_version: current,
        latest_version: latest_clean.clone(),
        download_url,
        release_url: rel
            .html_url
            .filter(|u| is_trusted_github_release_url(u))
            .unwrap_or_else(|| format!("https://github.com/{REPO_OWNER}/{REPO_NAME}/releases")),
        asset_api_url,
        asset_name,
        is_installer,
        sha256sums_url,
        sha256sums_api_url,
        has_sha256sums,
        release_notes,
        status_note: if available {
            format!("FREQ v{latest_clean} is ready to download (SHA-256 verified).")
        } else if parse_semver(&latest_clean) > parse_semver(env!("CARGO_PKG_VERSION")) && !has_sha256sums {
            format!("FREQ v{latest_clean} is missing SHA256SUMS.txt — blocked for safety.")
        } else {
            format!("You are on the latest version (v{latest_clean}).")
        },
    })
}

/// Fetches a GitHub release asset binary securely over HTTPS from strictly allowlisted
/// GitHub release hosts. Resolves 302 redirects manually so the GitHub Authorization header
/// is NEVER forwarded to third-party/CDN domains and every redirect target is verified.
fn fetch_asset_response(
    asset_api_url: &str,
    download_url: &str,
    token: Option<&str>,
) -> Result<ureq::Response, String> {
    let ua = format!("FREQ/{} (Windows)", env!("CARGO_PKG_VERSION"));

    if let Some(tok) = token {
        let api_u = asset_api_url.trim();
        if !api_u.is_empty() {
            if !api_u.starts_with("https://api.github.com/") || !is_trusted_github_release_url(api_u) {
                return Err("Blocked untrusted GitHub API asset URL.".to_string());
            }
            let no_redir_agent = ureq::AgentBuilder::new()
                .redirects(0)
                .timeout(std::time::Duration::from_secs(30))
                .user_agent(&ua)
                .build();

            let first = no_redir_agent
                .get(api_u)
                .set("Accept", "application/octet-stream")
                .set("Authorization", &format!("Bearer {tok}"))
                .set("X-GitHub-Api-Version", "2022-11-28")
                .call();

            match first {
                Ok(resp) => {
                    let status = resp.status();
                    if matches!(status, 301 | 302 | 303 | 307 | 308) {
                        if let Some(loc) = resp.header("location").map(|s| s.to_string()) {
                            if !is_trusted_github_release_url(&loc) {
                                return Err("Blocked untrusted redirect host during update download.".to_string());
                            }
                            let dl_agent = ureq::AgentBuilder::new()
                                .redirects(0)
                                .timeout(std::time::Duration::from_secs(180))
                                .user_agent(&ua)
                                .build();
                            return dl_agent
                                .get(&loc)
                                .set("Accept", "application/octet-stream")
                                .call()
                                .map_err(|e| format!("Failed to download update from release CDN: {e}"));
                        }
                    }
                    if (200..300).contains(&status) {
                        return Ok(resp);
                    }
                    return Err(format!("GitHub returned unexpected HTTP {status} for update asset."));
                }
                Err(e) => {
                    logger::log_event(
                        "UPDATER",
                        &format!("Authenticated asset API request failed ({e}); falling back to browser_download_url."),
                    );
                }
            }
        }
    }

    let dl_u = download_url.trim();
    if dl_u.is_empty() {
        return Err("No executable download URL available in this release.".to_string());
    }
    if !is_trusted_github_release_url(dl_u) {
        return Err("Blocked untrusted release download URL.".to_string());
    }

    let no_redir_agent = ureq::AgentBuilder::new()
        .redirects(0)
        .timeout(std::time::Duration::from_secs(180))
        .user_agent(&ua)
        .build();

    let mut current_url = dl_u.to_string();
    for _hop in 0..4 {
        let resp = no_redir_agent
            .get(&current_url)
            .set("Accept", "application/octet-stream")
            .call()
            .map_err(|e| format!("Failed to download update binary: {e}"))?;
        let status = resp.status();
        if matches!(status, 301 | 302 | 303 | 307 | 308) {
            let loc = resp
                .header("location")
                .map(|s| s.to_string())
                .ok_or_else(|| "Release redirect missing Location header.".to_string())?;
            if !is_trusted_github_release_url(&loc) {
                return Err("Blocked untrusted redirect host during update download.".to_string());
            }
            current_url = loc;
            continue;
        }
        return Ok(resp);
    }

    Err("Too many redirects while downloading update binary.".to_string())
}

pub fn download_and_relaunch<F>(
    info: &UpdateInfo,
    saved_token: &str,
    mut on_progress: F,
) -> Result<(), String>
where
    F: FnMut(u8, u64, u64, &str),
{
    if !info.has_sha256sums
        && info.sha256sums_url.trim().is_empty()
        && info.sha256sums_api_url.trim().is_empty()
    {
        return Err(
            "This release does not include a SHA256SUMS.txt integrity manifest. Update blocked for safety."
                .to_string(),
        );
    }

    let current_exe =
        std::env::current_exe().map_err(|e| format!("Could not resolve current_exe: {e}"))?;
    let exe_dir = current_exe
        .parent()
        .ok_or_else(|| "Could not resolve executable directory".to_string())?;

    // Separate staging targets:
    // - Direct `freq.exe` app update stages beside `freq.exe` for safe atomic swap.
    // - Legacy installer fallback stages beside `freq.exe` (or temp fallback) with a PID-unique name.
    let my_pid = std::process::id();
    let staged_exe = if info.is_installer {
        let safe_ver = info
            .latest_version
            .chars()
            .filter(|c| c.is_ascii_alphanumeric() || *c == '.' || *c == '-')
            .collect::<String>();
        exe_dir.join(format!("FREQ-v{safe_ver}-Setup-{my_pid}.exe"))
    } else {
        exe_dir.join(format!("freq-update-{my_pid}.exe"))
    };

    let token = resolve_explicit_github_token(saved_token);
    let label_asset = if info.asset_name.is_empty() {
        "freq.exe"
    } else {
        info.asset_name.as_str()
    };

    on_progress(
        2,
        0,
        0,
        &format!("Connecting to GitHub Releases ({label_asset})..."),
    );

    logger::log_event(
        "UPDATER",
        &format!(
            "Downloading update v{} ({label_asset}, is_installer={}) -> {}",
            info.latest_version,
            info.is_installer,
            staged_exe.display()
        ),
    );

    let resp = fetch_asset_response(&info.asset_api_url, &info.download_url, token.as_deref())?;
    let total_bytes: u64 = resp
        .header("content-length")
        .and_then(|v| v.trim().parse::<u64>().ok())
        .unwrap_or(0);
    // Reject absurdly large downloads (> 250 MB) to prevent disk exhaustion
    if total_bytes > 250 * 1024 * 1024 {
        return Err("Update binary exceeded the 250 MB safety limit.".to_string());
    }

    let _ = fs::remove_file(&staged_exe);
    let mut out_file = File::create(&staged_exe)
        .map_err(|e| format!("Failed to create staged update file: {e}"))?;

    let mut reader = resp.into_reader();
    let mut buf = [0u8; 65_536];
    let mut downloaded: u64 = 0;
    let mut first_two = [0u8; 2];
    let mut have_header = 0usize;
    let mut hasher = Sha256Hasher::new();
    let mut last_emit = Instant::now();
    let mut last_pct: u8 = 0;

    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| {
                let _ = fs::remove_file(&staged_exe);
                format!("Network read failed while downloading update: {e}")
            })?;
        if n == 0 {
            break;
        }
        if downloaded.saturating_add(n as u64) > 250 * 1024 * 1024 {
            let _ = fs::remove_file(&staged_exe);
            return Err("Update binary exceeded the 250 MB safety limit.".to_string());
        }
        if have_header < 2 {
            let need = (2 - have_header).min(n);
            first_two[have_header..have_header + need].copy_from_slice(&buf[..need]);
            have_header += need;
        }
        hasher.update(&buf[..n]);
        out_file.write_all(&buf[..n]).map_err(|e| {
            let _ = fs::remove_file(&staged_exe);
            format!("Disk write failed while saving update: {e}")
        })?;
        downloaded += n as u64;

        let pct: u8 = if total_bytes > 0 {
            ((downloaded.saturating_mul(94)) / total_bytes).clamp(3, 94) as u8
        } else {
            ((downloaded / 250_000).min(85) as u8).saturating_add(5)
        };

        if pct >= last_pct.saturating_add(2) || last_emit.elapsed().as_millis() >= 180 {
            last_pct = pct;
            last_emit = Instant::now();
            let mb_done = (downloaded as f64) / (1024.0 * 1024.0);
            let msg = if total_bytes > 0 {
                let mb_tot = (total_bytes as f64) / (1024.0 * 1024.0);
                format!("Downloading FREQ v{} ({mb_done:.1} / {mb_tot:.1} MB)...", info.latest_version)
            } else {
                format!("Downloading FREQ v{} ({mb_done:.1} MB)...", info.latest_version)
            };
            on_progress(pct, downloaded, total_bytes, &msg);
        }
    }

    out_file.flush().map_err(|e| {
        let _ = fs::remove_file(&staged_exe);
        format!("Failed to flush downloaded update: {e}")
    })?;
    drop(out_file);

    on_progress(95, downloaded, total_bytes, "Verifying downloaded binary...");

    // Validate binary integrity: must be a real Windows PE executable ('MZ') and complete
    if downloaded < 500_000 {
        let _ = fs::remove_file(&staged_exe);
        return Err(format!(
            "Downloaded file was too small ({downloaded} bytes) and appears incomplete."
        ));
    }
    if total_bytes > 0 && downloaded != total_bytes {
        let _ = fs::remove_file(&staged_exe);
        return Err(format!(
            "Download ended early ({downloaded} of {total_bytes} bytes). Please try again."
        ));
    }
    if have_header < 2 || first_two != *b"MZ" {
        let _ = fs::remove_file(&staged_exe);
        return Err(
            "Downloaded file is not a valid Windows executable (GitHub may have returned an error page)."
                .to_string(),
        );
    }

    // Mandatory (fail-closed) SHA-256 verification against SHA256SUMS.txt
    let computed_sha256 = hasher.finalize_hex();
    on_progress(
        97,
        downloaded,
        total_bytes,
        "Verifying SHA-256 checksum (SHA256SUMS.txt)...",
    );
    let sums_resp = fetch_asset_response(
        &info.sha256sums_api_url,
        &info.sha256sums_url,
        token.as_deref(),
    )
    .map_err(|e| {
        let _ = fs::remove_file(&staged_exe);
        format!("Failed to download SHA256SUMS.txt for mandatory integrity verification: {e}")
    })?;

    let sums_text = sums_resp.into_string().map_err(|e| {
        let _ = fs::remove_file(&staged_exe);
        format!("Failed to read SHA256SUMS.txt manifest: {e}")
    })?;

    let expected = parse_sha256sums_for_asset(&sums_text, label_asset).ok_or_else(|| {
        let _ = fs::remove_file(&staged_exe);
        format!(
            "SHA256SUMS.txt did not contain a valid checksum entry for '{label_asset}'. Update aborted for safety."
        )
    })?;

    if computed_sha256 != expected {
        let _ = fs::remove_file(&staged_exe);
        logger::log_event(
            "UPDATER",
            &format!(
                "SHA-256 MISMATCH for {label_asset}! expected={expected} computed={computed_sha256}"
            ),
        );
        return Err(format!(
            "SHA-256 checksum mismatch for {label_asset} (expected {}..., got {}...). Download rejected for safety.",
            &expected[..12],
            &computed_sha256[..12]
        ));
    }

    logger::log_event(
        "UPDATER",
        &format!("SHA-256 checksum verified for {label_asset}: {computed_sha256}"),
    );

    on_progress(
        98,
        downloaded,
        total_bytes,
        "SHA-256 verified — preparing clean relaunch...",
    );

    #[cfg(target_os = "windows")]
    {
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;

        if info.is_installer {
            Command::new(&staged_exe)
                .spawn()
                .map_err(|e| format!("Failed to launch FREQ Setup installer: {e}"))?;
        } else {
            let cur_str = current_exe.to_string_lossy();
            let staged_str = staged_exe.to_string_lossy();
            let bak_str = format!("{cur_str}.bak");
            if has_unsafe_batch_chars(&cur_str) || has_unsafe_batch_chars(&staged_str) {
                let _ = fs::remove_file(&staged_exe);
                return Err(
                    "FREQ install path contains unsupported shell metacharacters. Please install the update manually."
                        .to_string(),
                );
            }

            let script_path = exe_dir.join(format!("freq_self_update_{my_pid}.cmd"));
            let sys_root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".to_string());
            let cmd_exe = std::path::PathBuf::from(&sys_root).join("System32").join("cmd.exe");

            // Safe, retry-hardened swap script without delayed expansion or predictable %TEMP% path
            let script = format!(
                "@echo off\r\n\
                 setlocal disabledelayedexpansion\r\n\
                 set \"PID={my_pid}\"\r\n\
                 set \"CUR={cur_str}\"\r\n\
                 set \"STAGED={staged_str}\"\r\n\
                 set \"BAK={bak_str}\"\r\n\
                 for /L %%i in (1,1,20) do (\r\n\
                   \"%SystemRoot%\\System32\\tasklist.exe\" /FI \"PID eq %PID%\" 2>nul | \"%SystemRoot%\\System32\\find.exe\" \"%PID%\" >nul\r\n\
                   if errorlevel 1 goto :pid_gone\r\n\
                   \"%SystemRoot%\\System32\\ping.exe\" -n 2 127.0.0.1 >nul\r\n\
                 )\r\n\
                 \"%SystemRoot%\\System32\\taskkill.exe\" /F /PID %PID% /T >nul 2>&1\r\n\
                 \"%SystemRoot%\\System32\\ping.exe\" -n 2 127.0.0.1 >nul\r\n\
                 :pid_gone\r\n\
                 if not exist \"%STAGED%\" goto :cleanup\r\n\
                 copy /Y \"%CUR%\" \"%BAK%\" >nul 2>&1\r\n\
                 set \"SWAPPED=0\"\r\n\
                 for /L %%r in (1,1,15) do (\r\n\
                   move /Y \"%STAGED%\" \"%CUR%\" >nul 2>&1\r\n\
                   if not errorlevel 1 (\r\n\
                     set \"SWAPPED=1\"\r\n\
                     goto :after_swap\r\n\
                   )\r\n\
                   \"%SystemRoot%\\System32\\ping.exe\" -n 2 127.0.0.1 >nul\r\n\
                 )\r\n\
                 :after_swap\r\n\
                 if \"%SWAPPED%\"==\"1\" (\r\n\
                   del /F /Q \"%BAK%\" >nul 2>&1\r\n\
                   start \"\" \"%CUR%\"\r\n\
                 ) else (\r\n\
                   if not exist \"%CUR%\" if exist \"%BAK%\" move /Y \"%BAK%\" \"%CUR%\" >nul 2>&1\r\n\
                   del /F /Q \"%STAGED%\" >nul 2>&1\r\n\
                 )\r\n\
                 :cleanup\r\n\
                 del /F /Q \"%~f0\" >nul 2>&1\r\n"
            );

            fs::write(&script_path, script)
                .map_err(|e| format!("Failed to write updater helper script: {e}"))?;

            Command::new(&cmd_exe)
                .args(["/C", &script_path.to_string_lossy()])
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("Failed to spawn updater script: {e}"))?;
        }
    }

    on_progress(100, downloaded, total_bytes, "Update verified — relaunching FREQ...");
    logger::log_event(
        "UPDATER",
        &format!(
            "Update v{} verified ({downloaded} bytes) and staged; exiting current instance to relaunch.",
            info.latest_version
        ),
    );
    Ok(())
}
