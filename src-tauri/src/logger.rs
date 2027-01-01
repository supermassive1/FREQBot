use directories::ProjectDirs;
use std::backtrace::Backtrace;
use std::fs::{self, File, OpenOptions};
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

static LOG_FILE: OnceLock<Mutex<Option<File>>> = OnceLock::new();
static LOG_PATH: OnceLock<PathBuf> = OnceLock::new();
static START_INSTANT: OnceLock<Instant> = OnceLock::new();
static DEBUG_ENABLED: AtomicBool = AtomicBool::new(false);

/// Howard Hinnant's civil-from-days algorithm: converts days since 1970-01-01 to (year, month, day).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365; // [0, 399]
    let y = (yoe as i64) + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = doy - (153 * mp + 2) / 5 + 1; // [1, 31]
    let m = if mp < 10 { mp + 3 } else { mp - 9 }; // [1, 12]
    let year = if m <= 2 { y + 1 } else { y };
    (year, m as u32, d as u32)
}

fn format_utc_timestamp() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let total_secs = dur.as_secs();
    let millis = dur.subsec_millis();
    let days = (total_secs / 86_400) as i64;
    let sec_of_day = total_secs % 86_400;
    let hour = sec_of_day / 3600;
    let minute = (sec_of_day % 3600) / 60;
    let second = sec_of_day % 60;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{year:04}-{month:02}-{day:02} {hour:02}:{minute:02}:{second:02}.{millis:03} UTC"
    )
}

fn format_uptime() -> String {
    let start = START_INSTANT.get_or_init(Instant::now);
    let elapsed = start.elapsed();
    let total_secs = elapsed.as_secs();
    let millis = elapsed.subsec_millis();
    let hours = total_secs / 3600;
    let mins = (total_secs % 3600) / 60;
    let secs = total_secs % 60;
    if hours > 0 {
        format!("+{hours:02}:{mins:02}:{secs:02}.{millis:03}")
    } else {
        format!("+{mins:02}:{secs:02}.{millis:03}")
    }
}

fn process_context() -> String {
    let role = if std::env::args().any(|a| a == "--engine") {
        "engine"
    } else {
        "main"
    };
    let pid = std::process::id();
    let current_thread = std::thread::current();
    let thread_label = match current_thread.name() {
        Some(name) if !name.is_empty() => name.to_string(),
        _ => format!("{:?}", current_thread.id()),
    };
    format!("{role}:{pid} | thread={thread_label}")
}

fn resolve_log_path() -> PathBuf {
    if let Some(proj) = ProjectDirs::from("io", "FREQ", "FREQ") {
        let logs_dir = proj.data_dir().join("logs");
        if fs::create_dir_all(&logs_dir).is_ok() {
            return logs_dir.join("freq.log");
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() {
            let logs_dir = dir.join("logs");
            if fs::create_dir_all(&logs_dir).is_ok() {
                return logs_dir.join("freq.log");
            }
        }
    }
    std::env::temp_dir().join("freq.log")
}

fn ensure_file_open(truncate: bool) -> Option<PathBuf> {
    let path = LOG_PATH.get_or_init(resolve_log_path).clone();
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    let lock = LOG_FILE.get_or_init(|| Mutex::new(None));
    if let Ok(mut guard) = lock.lock() {
        if guard.is_none() || truncate {
            let mut opts = OpenOptions::new();
            opts.create(true).write(true);
            if truncate {
                opts.truncate(true);
            } else {
                opts.append(true);
            }
            *guard = opts.open(&path).ok();
        }
    }
    Some(path)
}

fn format_backtrace_summary(max_frames: usize) -> String {
    let bt = Backtrace::force_capture();
    let raw = format!("{bt}");
    let mut lines: Vec<&str> = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        lines.push(trimmed);
        if lines.len() >= max_frames {
            break;
        }
    }
    if lines.is_empty() {
        "  (stack trace unavailable in stripped release build)".to_string()
    } else {
        lines
            .into_iter()
            .map(|l| format!("  {l}"))
            .collect::<Vec<_>>()
            .join("\n")
    }
}

pub fn init_launch_log() {
    let _ = START_INSTANT.get_or_init(Instant::now);
    let path = LOG_PATH.get_or_init(resolve_log_path).clone();
    let _ = LOG_FILE.get_or_init(|| Mutex::new(None));

    let prev_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let location = info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "unknown location".to_string());
        let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "non-string panic payload".to_string()
        };
        let trace = format_backtrace_summary(24);
        let _ = ensure_file_open(false);
        write_raw(
            "FATAL",
            "PANIC",
            &format!("Unhandled panic at {location}: {payload}\nStack Trace:\n{trace}"),
        );
        prev_hook(info);
    }));

    let exe_str = std::env::current_exe()
        .map(|p| p.display().to_string())
        .unwrap_or_else(|_| "unknown".to_string());
    let _ = ensure_file_open(false);
    write_raw(
        "INFO",
        "BOOT",
        &format!(
            "=== FREQ v{} SESSION START (os={}/{}, exe={}, log={}) ===",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            exe_str,
            path.display()
        ),
    );
}

pub fn set_enabled(enabled: bool) -> String {
    let was_enabled = DEBUG_ENABLED.swap(enabled, Ordering::SeqCst);
    let path = LOG_PATH.get_or_init(resolve_log_path).clone();

    if enabled {
        let _ = ensure_file_open(false);
        write_raw(
            "INFO",
            "LOGGER",
            &format!(
                "Debug logging ENABLED (FREQ v{}, log={})",
                env!("CARGO_PKG_VERSION"),
                path.display()
            ),
        );
    } else if was_enabled {
        write_raw("INFO", "LOGGER", "Debug logging DISABLED by user.");
    }
    path.display().to_string()
}

pub fn is_enabled() -> bool {
    DEBUG_ENABLED.load(Ordering::Relaxed)
}

fn redact_sensitive(input: &str) -> String {
    let mut out = input.to_string();
    for marker in [
        "access_token=",
        "refresh_token=",
        "client_secret=",
        "code=",
        "\"access_token\":\"",
        "\"access_token\": \"",
        "\"refresh_token\":\"",
        "\"refresh_token\": \"",
        "\"client_secret\":\"",
        "\"client_secret\": \"",
        "\"discord_bot_token\":\"",
        "\"github_token\":\"",
        "\"token\":\"",
        "Bearer ",
        "Bot ",
        "Authorization: ",
        "Cookie: ",
        "Set-Cookie: ",
        "GOCSPX-",
        "ghp_",
        "gho_",
        "github_pat_",
        "ya29.",
        "1//",
    ] {
        let mut cursor = 0;
        while cursor < out.len() {
            let Some(rel_pos) = out[cursor..].find(marker) else {
                break;
            };
            let start = cursor + rel_pos + marker.len();
            let end = out[start..]
                .find(|c: char| {
                    c.is_whitespace() || c == '&' || c == '"' || c == '\'' || c == ',' || c == '}' || c == ';'
                })
                .map(|off| start + off)
                .unwrap_or(out.len());
            if end > start && &out[start..end] != "[REDACTED]" {
                out.replace_range(start..end, "[REDACTED]");
                cursor = start + "[REDACTED]".len();
            } else {
                cursor = end.max(start);
            }
        }
    }
    out
}

fn write_raw(level: &str, category: &str, msg: &str) {
    let safe_msg = redact_sensitive(msg);
    let ts = format_utc_timestamp();
    let up = format_uptime();
    let ctx = process_context();
    if let Some(lock) = LOG_FILE.get() {
        if let Ok(mut guard) = lock.lock() {
            if let Some(file) = guard.as_mut() {
                let _ = writeln!(file, "{ts} | {up} | {ctx} | [{level}] [{category}] {safe_msg}");
                let _ = file.flush();
            }
        }
    }
}

pub fn log_step(msg: &str) {
    if !is_enabled() {
        return;
    }
    let _ = ensure_file_open(false);
    write_raw("INFO", "STEP", msg);
}

pub fn log_event(category: &str, msg: &str) {
    if !is_enabled() {
        return;
    }
    let _ = ensure_file_open(false);
    write_raw("INFO", category, msg);
}

pub fn log_error_always(msg: &str) {
    let _ = ensure_file_open(false);
    if is_enabled() {
        let trace = format_backtrace_summary(12);
        write_raw("ERROR", "EXCEPTION", &format!("{msg}\nCall Stack:\n{trace}"));
    } else {
        write_raw("ERROR", "EXCEPTION", msg);
    }
}

pub fn log_dir_path() -> PathBuf {
    let file_path = LOG_PATH.get_or_init(resolve_log_path).clone();
    let dir = file_path
        .parent()
        .map(|p| p.to_path_buf())
        .unwrap_or_else(|| PathBuf::from("logs"));
    let _ = fs::create_dir_all(&dir);
    dir
}

fn redact_emails_and_paths(line: &str) -> String {
    let mut cleaned = redact_sensitive(line);
    // Strip Windows/Unix user profile paths so local usernames are never exposed in reports
    for env_key in ["USERPROFILE", "HOME", "USERNAME", "USER"] {
        if let Ok(val) = std::env::var(env_key) {
            let trimmed = val.trim();
            if trimmed.len() >= 3 {
                cleaned = cleaned.replace(trimmed, "[USER]");
            }
        }
    }
    // Redact any email-looking token
    let mut parts: Vec<String> = Vec::new();
    for word in cleaned.split_whitespace() {
        if word.contains('@') && word.contains('.') && word.len() >= 6 {
            parts.push("[REDACTED_EMAIL]".to_string());
        } else {
            parts.push(word.to_string());
        }
    }
    parts.join(" ")
}

pub fn read_recent_sanitized_log(max_lines: usize) -> String {
    let file_path = LOG_PATH.get_or_init(resolve_log_path).clone();
    let Ok(raw) = fs::read_to_string(&file_path) else {
        return String::new();
    };
    let lines: Vec<&str> = raw.lines().collect();
    let start = lines.len().saturating_sub(max_lines.max(1));
    lines[start..]
        .iter()
        .map(|l| redact_emails_and_paths(l))
        .collect::<Vec<String>>()
        .join("\n")
}

