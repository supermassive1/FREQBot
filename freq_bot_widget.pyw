import array
import asyncio
import ctypes
from dataclasses import dataclass, field
from datetime import datetime
import html
import io
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import threading
import time
import glob
import json
import re
import webbrowser
import tkinter as tk
from tkinter import ttk
from tkinter import filedialog
try:
    from PIL import Image, ImageDraw, ImageTk
except Exception:
    Image = ImageDraw = ImageTk = None
import urllib.parse
import urllib.request
import discord
from discord import app_commands
from discord.ext import commands
from dotenv import load_dotenv
import websockets
import yt_dlp

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, "bot.env"))
TOKEN = os.getenv("DISCORD_TOKEN")

PYTHON_EXE = os.path.join(os.path.dirname(sys.executable), "python.exe")
if not os.path.exists(PYTHON_EXE):
    PYTHON_EXE = sys.executable

WINGET_FFMPEG = os.path.expandvars(r"%LOCALAPPDATA%\Microsoft\WinGet\Links\ffmpeg.exe")
FFMPEG_EXE = shutil.which("ffmpeg") or (WINGET_FFMPEG if os.path.exists(WINGET_FFMPEG) else "ffmpeg")
CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)

DEFAULT_VOLUME = 0.75
IDLE_LEAVE_SECONDS = 300   # 5 minutes of silence
EMPTY_LEAVE_SECONDS = 60   # 1 minute alone in voice
MAX_PLAYLIST_IMPORT = 25
LOG_CHANNEL_NAME = "freq-bot-logs"

SEARCH_OPTS = {
    "quiet": True,
    "no_warnings": True,
    "noplaylist": True,
    "extract_flat": True,
    "skip_download": True,
}

PLAYLIST_OPTS = {
    "quiet": True,
    "no_warnings": True,
    "noplaylist": False,
    "extract_flat": True,
    "skip_download": True,
    "playlistend": MAX_PLAYLIST_IMPORT,
}

HTTP_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}

ERROR_RULES = [
    ("10048", "Port 47291 Already In Use", "Another FREQ Bot or PowerShell window is already using port 47291. Close it and relaunch."),
    ("address already in use", "Port 47291 Already In Use", "Another FREQ Bot instance is already running. Close it and relaunch."),
    ("improper token", "Invalid Discord Token", "Discord rejected the token in bot.env. Reset it in Discord Developer Portal -> Bot."),
    ("loginfailure", "Discord Login Failed", "Check your DISCORD_TOKEN in bot.env and your internet connection."),
    ("ffmpeg", "FFmpeg Not Found", "FFmpeg is missing or not on PATH. Reinstall FFmpeg or verify its WinGet link."),
    ("run /join", "Not In Voice Channel", "Join a Discord voice channel and run /join in your music text channel first."),
    ("timeout", "Connection Timed Out", "Discord voice handshake took too long. Try running /join again."),
    ("10061", "Connection Refused", "Target service refused the connection. Check your network or firewall."),
]


@dataclass
class GuildSession:
    guild_id: int
    guild_name: str
    voice_channel: str | None = None
    listeners: int = 0
    streaming: bool = False
    paused: bool = False
    track: str = ""
    requester: str = ""
    thumbnail: str = ""
    duration: int | None = None
    current_target: str = ""
    current_video_id: str | None = None
    volume: float = DEFAULT_VOLUME
    loop_mode: str = "off"      # "off", "track", "queue"
    radio_mode: bool = False
    played_ids: set[str] = field(default_factory=set)
    queue: list[dict] = field(default_factory=list)
    player_message: discord.Message | None = None
    log_channel_id: int | None = None
    pending_logs: list[str] = field(default_factory=list)
    log_flush_task: asyncio.Task | None = None
    play_generation: int = 0
    active_proc: subprocess.Popen | None = None
    idle_task: asyncio.Task | None = None
    empty_task: asyncio.Task | None = None


state_lock = threading.Lock()
state = {
    "online": False,
    "off_air": False,
    "transitioning": False,
    "bot_name": "FREQ Bot",
    "clients": 0,
    "selected_guild_id": None,
    "error": "",
}
sessions: dict[int, GuildSession] = {}
log_buffer: list[tuple[str, str]] = []
toast_queue: list[tuple[str, str, str]] = []

current_bot: commands.Bot | None = None
bot_loop: asyncio.AbstractEventLoop | None = None
bot_thread: threading.Thread | None = None
ws_server = None
ws_clients: set = set()
synced_once = False


def set_state(**kwargs):
    with state_lock:
        state.update(kwargs)


def add_log(msg: str, level: str = "info"):
    ts = datetime.now().strftime("%H:%M:%S")
    with state_lock:
        log_buffer.append((f"[{ts}] {msg}", level))
        if len(log_buffer) > 250:
            del log_buffer[:50]


def push_toast(title: str, body: str, level: str = "err"):
    with state_lock:
        toast_queue.append((title, body, level))


def report_error(context: str, err: Exception | str):
    raw = f"{type(err).__name__}: {err}" if isinstance(err, Exception) else str(err)
    add_log(f"{context} FAILED -> {raw}", "err")
    low = raw.lower()
    for needle, title, advice in ERROR_RULES:
        if needle in low:
            push_toast(title, advice, "err")
            return
    push_toast(f"{context} Error", raw[:140], "err")


def pad_btn(label: str, width: int = 8) -> str:
    pad = max(0, width - len(label))
    left = pad // 2
    right = pad - left
    return ("\u2002" * left) + label + ("\u2002" * right)


def format_duration(seconds: int | float | None) -> str:
    if not seconds or seconds <= 0:
        return ""
    s = int(seconds)
    m, sec = divmod(s, 60)
    h, m = divmod(m, 60)
    return f"{h}:{m:02d}:{sec:02d}" if h else f"{m}:{sec:02d}"


def extract_video_id(url: str | None) -> str | None:
    if not url:
        return None
    m = re.search(r"(?:v=|youtu\.be/|shorts/)([A-Za-z0-9_-]{11})", url)
    return m.group(1) if m else None


def clean_track_title(title: str) -> str:
    cleaned = re.sub(r"[\(\[][^\)\]]*(official|video|audio|lyric|hd|4k|remaster|visualizer|live)[^\)\]]*[\)\]]", "", title, flags=re.I)
    cleaned = re.sub(r"\s{2,}", " ", cleaned).strip(" -|")
    return cleaned or title


def http_get_text(url: str, timeout: int = 8) -> str:
    req = urllib.request.Request(url, headers=HTTP_HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", errors="ignore")


def get_session(guild_id: int, guild_name: str | None = None) -> GuildSession:
    with state_lock:
        sess = sessions.get(guild_id)
        if sess is None:
            sess = GuildSession(guild_id=guild_id, guild_name=guild_name or f"Server {guild_id}")
            sessions[guild_id] = sess
            if state["selected_guild_id"] is None:
                state["selected_guild_id"] = guild_id
        elif guild_name:
            sess.guild_name = guild_name
        return sess


async def ensure_log_channel(guild: discord.Guild, create_if_missing: bool = True) -> discord.TextChannel | None:
    sess = get_session(guild.id, guild.name)
    if sess.log_channel_id:
        ch = guild.get_channel(sess.log_channel_id)
        if isinstance(ch, discord.TextChannel):
            return ch

    existing = discord.utils.get(guild.text_channels, name=LOG_CHANNEL_NAME)
    if existing:
        with state_lock:
            sess.log_channel_id = existing.id
        return existing

    if not create_if_missing:
        return None

    overwrites = {
        guild.default_role: discord.PermissionOverwrite(view_channel=False),
        guild.me: discord.PermissionOverwrite(
            view_channel=True,
            send_messages=True,
            embed_links=True,
            read_message_history=True,
        ),
    }
    try:
        ch = await guild.create_text_channel(
            LOG_CHANNEL_NAME,
            overwrites=overwrites,
            topic="Private FREQ Bot activity & error logs (hidden from regular members).",
            reason="FREQ Bot private server logging channel",
        )
        with state_lock:
            sess.log_channel_id = ch.id
        add_log(f"[{guild.name}] Created private #{LOG_CHANNEL_NAME}", "ok")
        return ch
    except discord.Forbidden:
        add_log(f"[{guild.name}] Missing 'Manage Channels' permission to create #{LOG_CHANNEL_NAME}", "info")
        return None
    except Exception as e:
        add_log(f"[{guild.name}] Could not create #{LOG_CHANNEL_NAME}: {e}", "err")
        return None


def guild_log(guild_id: int, msg: str, level: str = "info", also_cc: bool = False):
    ts = datetime.now().strftime("%H:%M:%S")
    tag = {"ok": "+", "err": "!", "info": "·"}.get(level, "·")
    line = f"[{ts}] {tag} {msg}"

    if also_cc:
        with state_lock:
            sess = sessions.get(guild_id)
            gname = sess.guild_name if sess else str(guild_id)
        add_log(f"[{gname}] {msg}", level)

    if not bot_loop or bot_loop.is_closed():
        return

    def _enqueue():
        with state_lock:
            sess = sessions.get(guild_id)
            if not sess:
                return
            sess.pending_logs.append(line)
            if sess.log_flush_task and not sess.log_flush_task.done():
                return

        async def _flush():
            try:
                await asyncio.sleep(1.5)
                with state_lock:
                    s = sessions.get(guild_id)
                    if not s or not s.pending_logs:
                        return
                    batch = s.pending_logs[:20]
                    del s.pending_logs[:20]
                bot = current_bot
                if not bot:
                    return
                guild = bot.get_guild(guild_id)
                if not guild:
                    return
                ch = await ensure_log_channel(guild, create_if_missing=False)
                if ch:
                    text = "```\n" + "\n".join(batch)[:1900] + "\n```"
                    await ch.send(text, silent=True)
            except asyncio.CancelledError:
                pass
            except Exception:
                pass

        with state_lock:
            sess = sessions.get(guild_id)
            if sess:
                sess.log_flush_task = asyncio.create_task(_flush())

    bot_loop.call_soon_threadsafe(_enqueue)


def get_guild_vc(guild_id: int | None) -> discord.VoiceClient | None:
    bot = current_bot
    if not bot:
        return None
    if guild_id is not None:
        guild = bot.get_guild(guild_id)
        if guild and guild.voice_client and guild.voice_client.is_connected():
            return guild.voice_client
    return None


def resolve_target_vc(explicit_guild_id: int | None = None) -> tuple[int | None, discord.VoiceClient | None]:
    bot = current_bot
    if not bot:
        return None, None
    if explicit_guild_id is not None:
        return explicit_guild_id, get_guild_vc(explicit_guild_id)
    with state_lock:
        sel_id = state["selected_guild_id"]
    if sel_id is not None:
        vc = get_guild_vc(sel_id)
        if vc:
            return sel_id, vc
    for vc in bot.voice_clients:
        if vc.is_connected() and vc.guild:
            set_state(selected_guild_id=vc.guild.id)
            return vc.guild.id, vc
    return sel_id, None


def ffmpeg_log_path(guild_id: int) -> str:
    return os.path.join(BASE_DIR, f"ffmpeg_{guild_id}.log")


def ytdlp_log_path(guild_id: int) -> str:
    return os.path.join(BASE_DIR, f"ytdlp_{guild_id}.log")


def kill_proc(proc: subprocess.Popen | None):
    if proc is None:
        return
    try:
        if proc.poll() is None:
            proc.terminate()
            try:
                proc.wait(timeout=1.0)
            except Exception:
                proc.kill()
    except Exception:
        pass
    try:
        if proc.stdout:
            proc.stdout.close()
    except Exception:
        pass


def kill_guild_proc(guild_id: int):
    with state_lock:
        sess = sessions.get(guild_id)
        proc = sess.active_proc if sess else None
        if sess:
            sess.active_proc = None
    kill_proc(proc)


def kill_all_procs():
    with state_lock:
        gids = list(sessions.keys())
    for gid in gids:
        kill_guild_proc(gid)


def cancel_timer(task: asyncio.Task | None):
    if task and not task.done():
        task.cancel()


def cancel_guild_timers(guild_id: int):
    with state_lock:
        sess = sessions.get(guild_id)
        if not sess:
            return
        t1, t2 = sess.idle_task, sess.empty_task
        sess.idle_task = None
        sess.empty_task = None
    cancel_timer(t1)
    cancel_timer(t2)


def schedule_idle_leave(guild_id: int, delay: int = IDLE_LEAVE_SECONDS):
    if not bot_loop or bot_loop.is_closed():
        return

    def _arm():
        with state_lock:
            sess = sessions.get(guild_id)
            if not sess:
                return
            cancel_timer(sess.idle_task)

        async def _wait_and_leave():
            try:
                await asyncio.sleep(delay)
                vc = get_guild_vc(guild_id)
                if vc and vc.is_connected() and not vc.is_playing() and not vc.is_paused():
                    ch_name = vc.channel.name if vc.channel else "voice"
                    await vc.disconnect(force=True)
                    sync_guild_voice_state(guild_id)
                    await refresh_player_panel(guild_id)
                    guild_log(guild_id, f"Auto-left #{ch_name} (idle {delay // 60}m)", "info")
            except asyncio.CancelledError:
                pass
            except Exception as e:
                guild_log(guild_id, f"Idle leave error: {e}", "err")

        with state_lock:
            sess = sessions.get(guild_id)
            if sess:
                sess.idle_task = asyncio.create_task(_wait_and_leave())

    bot_loop.call_soon_threadsafe(_arm)


def schedule_empty_leave(guild_id: int, delay: int = EMPTY_LEAVE_SECONDS):
    if not bot_loop or bot_loop.is_closed():
        return

    def _arm():
        with state_lock:
            sess = sessions.get(guild_id)
            if not sess:
                return
            cancel_timer(sess.empty_task)

        async def _wait_empty():
            try:
                await asyncio.sleep(delay)
                vc = get_guild_vc(guild_id)
                if vc and vc.is_connected() and vc.channel:
                    humans = [m for m in vc.channel.members if not m.bot]
                    if not humans:
                        ch_name = vc.channel.name
                        with state_lock:
                            s = sessions.get(guild_id)
                            if s:
                                s.play_generation += 1
                                s.queue.clear()
                        kill_guild_proc(guild_id)
                        await vc.disconnect(force=True)
                        sync_guild_voice_state(guild_id)
                        await refresh_player_panel(guild_id)
                        guild_log(guild_id, f"Auto-left empty #{ch_name}", "info")
            except asyncio.CancelledError:
                pass
            except Exception as e:
                guild_log(guild_id, f"Empty leave error: {e}", "err")

        with state_lock:
            sess = sessions.get(guild_id)
            if sess:
                sess.empty_task = asyncio.create_task(_wait_empty())

    bot_loop.call_soon_threadsafe(_arm)


def enable_dark_title_bar(root: tk.Tk):
    try:
        root.update_idletasks()
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id()) or root.winfo_id()
        value = ctypes.c_int(1)
        for attr in (20, 19):
            ctypes.windll.dwmapi.DwmSetWindowAttribute(
                hwnd, attr, ctypes.byref(value), ctypes.sizeof(value)
            )
    except Exception:
        pass


def make_test_tone_bytes() -> bytes:
    samples = array.array("h")
    for i in range(48000 * 2):
        val = int(10000 * math.sin(2.0 * math.pi * 440.0 * i / 48000.0))
        samples.append(val)
        samples.append(val)
    return samples.tobytes()


def _info_to_track(info: dict, fallback_title: str = "Unknown Track") -> dict:
    vid = info.get("id")
    url = info.get("webpage_url") or info.get("url") or ""
    if url and not url.startswith(("http://", "https://")):
        url = f"https://www.youtube.com/watch?v={url}"
    if not vid:
        vid = extract_video_id(url)
    thumb = info.get("thumbnail") or ""
    if not thumb and info.get("thumbnails"):
        thumb = info["thumbnails"][-1].get("url", "")
    if not thumb and vid:
        thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    return {
        "title": info.get("title") or fallback_title,
        "target": url,
        "thumbnail": thumb,
        "duration": info.get("duration"),
        "video_id": vid,
    }


def _resolve_spotify(url: str) -> list[dict]:
    m = re.search(r"open\.spotify\.com/(?:intl-[a-z-]+/)?(track|playlist|album)/([A-Za-z0-9]+)", url)
    if not m:
        return []
    kind, sp_id = m.group(1), m.group(2)
    if kind in ("playlist", "album"):
        try:
            embed_html = http_get_text(f"https://open.spotify.com/embed/{kind}/{sp_id}")
            nd = re.search(r'<script id="__NEXT_DATA__" type="application/json">(.*?)</script>', embed_html, re.S)
            if nd:
                payload = json.loads(nd.group(1))
                entity = payload.get("props", {}).get("pageProps", {}).get("state", {}).get("data", {}).get("entity", {})
                track_list = entity.get("trackList") or []
                items = []
                for tr in track_list[:MAX_PLAYLIST_IMPORT]:
                    t_title = tr.get("title") or ""
                    t_sub = tr.get("subtitle") or ""
                    if not t_title:
                        continue
                    label = f"{t_sub} - {t_title}" if t_sub else t_title
                    dur_ms = tr.get("duration")
                    items.append({
                        "title": label,
                        "target": f"ytsearch1:{label}",
                        "thumbnail": "",
                        "duration": int(dur_ms / 1000) if dur_ms else None,
                        "video_id": None,
                    })
                if items:
                    return items
        except Exception:
            pass

    oembed_url = "https://open.spotify.com/oembed?url=" + urllib.parse.quote(url, safe="")
    data = json.loads(http_get_text(oembed_url))
    title = data.get("title") or url
    thumb = data.get("thumbnail_url") or ""
    tracks = resolve_youtube_single(title)
    if tracks and thumb and not tracks[0].get("thumbnail"):
        tracks[0]["thumbnail"] = thumb
    if tracks:
        _cache_set(q_key, tracks)
    return tracks


def _resolve_apple_music(url: str) -> list[dict]:
    page = http_get_text(url)
    m = re.search(r'<meta property="og:title" content="([^"]+)"', page)
    if not m:
        m = re.search(r"<title>([^<]+)</title>", page)
    raw = html.unescape(m.group(1)) if m else url
    cleaned = re.sub(r"\s*[-–|]\s*Apple Music.*$", "", raw, flags=re.I)
    cleaned = re.sub(r"\s+on Apple Music.*$", "", cleaned, flags=re.I).strip()
    return resolve_youtube_single(cleaned or url)


def resolve_youtube_single(query: str) -> list[dict]:
    target = query.strip()
    is_url = target.startswith(("http://", "https://"))
    lookup = target if is_url else f"ytsearch1:{target}"
    with yt_dlp.YoutubeDL(SEARCH_OPTS) as ydl:
        info = ydl.extract_info(lookup, download=False)
        if "entries" in info and info["entries"]:
            info = info["entries"][0]
        return [_info_to_track(info, fallback_title=target)]


RESOLVE_CACHE: dict[str, tuple[float, list[dict]]] = {}
RESOLVE_CACHE_TTL = 1800  # 30 minutes

FAST_YDL_OPTS = {
    "format": "bestaudio[ext=webm]/bestaudio/best",
    "noplaylist": True,
    "skip_download": True,
    "quiet": True,
    "no_warnings": True,
    "ignoreerrors": True,
    "default_search": "ytsearch1",
    "socket_timeout": 8,
    "extractor_args": {"youtube": {"player_client": ["android", "web"]}},
}

def _cache_get(key: str):
    item = RESOLVE_CACHE.get(key)
    if not item:
        return None
    ts, val = item
    if time.monotonic() - ts > RESOLVE_CACHE_TTL:
        RESOLVE_CACHE.pop(key, None)
        return None
    return [dict(x) for x in val]

def _cache_set(key: str, val: list[dict]):
    if len(RESOLVE_CACHE) > 250:
        oldest = min(RESOLVE_CACHE.items(), key=lambda kv: kv[1][0])[0]
        RESOLVE_CACHE.pop(oldest, None)
    RESOLVE_CACHE[key] = (time.monotonic(), [dict(x) for x in val])
def resolve_discord_request(query: str) -> list[dict]:
    q = query.strip()
    if "open.spotify.com/" in q:
        tracks = _resolve_spotify(q)
        if tracks:
            return tracks
    if "music.apple.com/" in q:
        tracks = _resolve_apple_music(q)
        if tracks:
            return tracks
    if q.startswith(("http://", "https://")) and ("list=" in q) and ("/playlist" in q or "youtube.com" in q or "youtu.be" in q):
        if "/playlist" in q or "v=" not in q:
            with yt_dlp.YoutubeDL(PLAYLIST_OPTS) as ydl:
                info = ydl.extract_info(q, download=False)
                entries = [e for e in (info.get("entries") or []) if e]
                if entries:
                    return [_info_to_track(e) for e in entries[:MAX_PLAYLIST_IMPORT]]
    return resolve_youtube_single(q)


def fetch_radio_next(video_id: str | None, last_title: str, played_ids: set[str]) -> dict | None:
    if video_id:
        mix_url = f"https://www.youtube.com/watch?v={video_id}&list=RD{video_id}"
        try:
            with yt_dlp.YoutubeDL(PLAYLIST_OPTS) as ydl:
                info = ydl.extract_info(mix_url, download=False)
                for entry in (info.get("entries") or []):
                    if not entry:
                        continue
                    tr = _info_to_track(entry)
                    vid = tr.get("video_id")
                    if vid and vid not in played_ids and vid != video_id:
                        return tr
        except Exception:
            pass
    if last_title:
        try:
            seed = clean_track_title(last_title)
            with yt_dlp.YoutubeDL(PLAYLIST_OPTS) as ydl:
                info = ydl.extract_info(f"ytsearch5:{seed} mix", download=False)
                for entry in (info.get("entries") or []):
                    if not entry:
                        continue
                    tr = _info_to_track(entry)
                    vid = tr.get("video_id")
                    if vid and vid not in played_ids:
                        return tr
        except Exception:
            pass
    return None


def fetch_lyrics(track_title: str) -> tuple[str, str] | None:
    q = clean_track_title(track_title)
    url = "https://lrclib.net/api/search?q=" + urllib.parse.quote(q)
    raw = http_get_text(url, timeout=8)
    items = json.loads(raw)
    if not items:
        return None
    for item in items:
        plain = (item.get("plainLyrics") or "").strip()
        if not plain and item.get("syncedLyrics"):
            plain = re.sub(r"\[\d+:\d+(?:\.\d+)?\]\s*", "", item["syncedLyrics"]).strip()
        if plain:
            artist = item.get("artistName") or ""
            name = item.get("trackName") or q
            header = f"{artist} — {name}" if artist else name
            return header, plain
    return None


def sync_guild_voice_state(guild_id: int):
    bot = current_bot
    if not bot:
        return
    guild = bot.get_guild(guild_id)
    if not guild:
        return
    sess = get_session(guild_id, guild.name)
    vc = guild.voice_client
    with state_lock:
        if vc and vc.is_connected():
            sess.voice_channel = vc.channel.name if vc.channel else "Voice"
            sess.listeners = len([
                m for m in (vc.channel.members if vc.channel else [])
                if not m.bot and not (m.voice and (m.voice.self_deaf or m.voice.deaf))
            ])
            sess.streaming = vc.is_playing()
            sess.paused = vc.is_paused()
            if not (sess.streaming or sess.paused):
                sess.track = ""
                sess.requester = ""
                sess.thumbnail = ""
                sess.duration = None
        else:
            sess.voice_channel = None
            sess.listeners = 0
            sess.streaming = False
            sess.paused = False
            sess.track = ""
            sess.requester = ""
            sess.thumbnail = ""
            sess.duration = None


def build_player_payload(guild_id: int) -> dict:
    return {"view": PlayerCardView(guild_id)}


async def ensure_single_panel(channel: discord.abc.Messageable, guild_id: int, repost_at_bottom: bool = True):
    """Keep exactly one FREQ Bot player card in chat by deleting any older card before reposting."""
    with state_lock:
        sess = sessions.get(guild_id)
        old_msg = sess.player_message if sess else None

    # If the existing card is already the latest message in this same channel, just edit it in place
    if old_msg and old_msg.channel.id == getattr(channel, "id", None):
        if (not repost_at_bottom) or (getattr(channel, "last_message_id", None) == old_msg.id):
            try:
                await old_msg.edit(**build_player_payload(guild_id))
                return old_msg
            except Exception:
                pass

    # Otherwise delete the old card and post a single fresh one at the bottom
    if old_msg:
        try:
            await old_msg.delete()
        except Exception:
            pass

    new_msg = await channel.send(**build_player_payload(guild_id))
    with state_lock:
        sess = sessions.get(guild_id)
        if sess:
            sess.player_message = new_msg
    return new_msg


class LyricsPagerView(discord.ui.View):
    def __init__(self, header: str, text: str, lines_per_page: int = 14):
        super().__init__(timeout=180)
        raw_lines = text.splitlines()
        self.header = header
        self.pages = [
            "\n".join(raw_lines[i:i + lines_per_page])
            for i in range(0, len(raw_lines), lines_per_page)
        ] or [text]
        self.page = 0
        self._sync_buttons()

    def _sync_buttons(self):
        self.prev_btn.disabled = self.page <= 0
        self.next_btn.disabled = self.page >= len(self.pages) - 1

    def build_embed(self) -> discord.Embed:
        embed = discord.Embed(
            title=f"{self.header} ({self.page + 1}/{len(self.pages)})",
            description=self.pages[self.page],
            color=0x14B8A6,
        )
        embed.set_footer(text="DMs are closed  •  Compact lyrics view (only visible to you)")
        return embed

    @discord.ui.button(label="Prev", style=discord.ButtonStyle.secondary)
    async def prev_btn(self, interaction: discord.Interaction, button: discord.ui.Button):
        self.page = max(0, self.page - 1)
        self._sync_buttons()
        await interaction.response.edit_message(embed=self.build_embed(), view=self)

    @discord.ui.button(label="Next", style=discord.ButtonStyle.secondary)
    async def next_btn(self, interaction: discord.Interaction, button: discord.ui.Button):
        self.page = min(len(self.pages) - 1, self.page + 1)
        self._sync_buttons()
        await interaction.response.edit_message(embed=self.build_embed(), view=self)


class AddSongModal(discord.ui.Modal, title="Add Song or Playlist to FREQ Bot"):
    song_input = discord.ui.TextInput(
        label="Song name, YouTube, Spotify, or Apple Music URL",
        placeholder="e.g. The Midnight - Days of Thunder or Spotify link",
        required=True,
        max_length=300,
    )

    async def on_submit(self, interaction: discord.Interaction):
        if not interaction.user.voice or not interaction.user.voice.channel:
            return await interaction.response.send_message("Join a voice channel first.", ephemeral=True)

        await interaction.response.defer(ephemeral=True)
        gid = interaction.guild_id
        gname = interaction.guild.name if interaction.guild else str(gid)
        sess = get_session(gid, gname)
        query = str(self.song_input.value).strip()
        channel = interaction.user.voice.channel

        try:
            vc = interaction.guild.voice_client
            if not vc or not vc.is_connected():
                if vc:
                    await vc.disconnect(force=True)
                vc = await channel.connect(timeout=15.0)
                sync_guild_voice_state(gid)
                guild_log(gid, f"Auto-joined #{channel.name} via Add Song", "ok")

            guild_log(gid, f"Add Song by {interaction.user.display_name}: {query}", "info")
            tracks = await asyncio.to_thread(resolve_discord_request, query)
            if not tracks:
                return await interaction.followup.send("No tracks found for that query.", ephemeral=True)

            req_name = interaction.user.display_name
            started_now = None
            added_count = 0

            if not (vc.is_playing() or vc.is_paused()):
                first = tracks.pop(0)
                started_now = first["title"]
                start_track_on_vc(
                    vc,
                    title=first["title"],
                    target=first["target"],
                    source_tag="discord",
                    requester=req_name,
                    thumbnail=first.get("thumbnail", ""),
                    duration=first.get("duration"),
                    video_id=first.get("video_id"),
                )

            if tracks:
                with state_lock:
                    for tr in tracks:
                        sess.queue.append({
                            "title": tr["title"],
                            "target": tr["target"],
                            "requester": req_name,
                            "thumbnail": tr.get("thumbnail", ""),
                            "duration": tr.get("duration"),
                            "video_id": tr.get("video_id"),
                        })
                    added_count = len(tracks)
                guild_log(gid, f"Queued {added_count} track(s)", "ok")

            await ensure_single_panel(interaction.channel, gid, repost_at_bottom=False)

            if started_now and added_count:
                await interaction.followup.send(f"Now playing **{started_now}** + queued **{added_count}** more track(s).", ephemeral=True)
            elif started_now:
                await interaction.followup.send(f"Now playing: **{started_now}**", ephemeral=True)
            elif added_count == 1:
                await interaction.followup.send(f"Queued: **{tracks[0]['title']}**", ephemeral=True)
            else:
                await interaction.followup.send(f"Queued **{added_count}** tracks.", ephemeral=True)
        except Exception as e:
            guild_log(gid, f"Add Song error: {e}", "err", also_cc=True)
            await interaction.followup.send(f"Couldn't load that request: `{type(e).__name__}: {e}`", ephemeral=True)


class PlayerCardView(discord.ui.LayoutView):
    def __init__(self, guild_id: int):
        super().__init__(timeout=None)
        self.guild_id = guild_id
        with state_lock:
            sess = sessions.get(guild_id)
            streaming = sess.streaming if sess else False
            paused = sess.paused if sess else False
            track = sess.track if sess else ""
            requester = sess.requester if sess else ""
            thumb = sess.thumbnail if sess else ""
            dur = sess.duration if sess else None
            vch = sess.voice_channel if sess else None
            vol_pct = int(round((sess.volume if sess else DEFAULT_VOLUME) * 100))
            loop_mode = sess.loop_mode if sess else "off"
            radio_mode = sess.radio_mode if sess else False
            q_copy = list(sess.queue) if sess else []

        dur_str = format_duration(dur)
        dur_suffix = f"  `{dur_str}`" if dur_str else ""

        if streaming:
            accent = 0x14B8A6
            header = "### FREQ  •  Now Playing"
            track_block = f"**{track}**{dur_suffix}"
            sub = f"-# Requested by {requester}" if requester else ""
        elif paused:
            accent = 0xF59E0B
            header = "### FREQ  •  Paused"
            track_block = f"**{track}**{dur_suffix}"
            sub = f"-# Requested by {requester}" if requester else ""
        else:
            accent = 0x4B5563
            header = "### FREQ  •  Ready"
            track_block = "*Nothing playing — click **+ Song** or use `/play`.*"
            sub = ""

        voice_str = f"#{vch}" if vch else "Not in voice"
        mode_tags = [f"Vol: {vol_pct}%"]
        if loop_mode != "off":
            mode_tags.append(f"Loop: {loop_mode.title()}")
        if radio_mode:
            mode_tags.append("Radio: On")
        mode_str = "  •  " + "  •  ".join(mode_tags)
        meta_line = f"{sub}  •  {voice_str}{mode_str}" if sub else f"-# Voice: {voice_str}{mode_str}"

        top_text = discord.ui.TextDisplay(f"{header}\n{track_block}\n{meta_line}")
        if thumb and thumb.startswith(("http://", "https://")):
            top_block = discord.ui.Section(top_text, accessory=discord.ui.Thumbnail(thumb))
        else:
            top_block = top_text

        if q_copy:
            q_lines = []
            for i, item in enumerate(q_copy[:6], start=1):
                d = format_duration(item.get("duration"))
                d_part = f" `{d}`" if d else ""
                q_lines.append(f"`{i}.` {item['title']}{d_part} *({item['requester']})*")
            if len(q_copy) > 6:
                q_lines.append(f"-# +{len(q_copy) - 6} more in queue")
            queue_text = f"**Up Next ({len(q_copy)})**\n" + "\n".join(q_lines)
        else:
            queue_text = "**Up Next**\n-# Queue is empty" + (" (Radio will auto-queue next)" if radio_mode else "")

        # Row 1 (5 uniform buttons): Transport & Audio
        pause_btn = discord.ui.Button(
            label=pad_btn("Resume" if paused else "Pause"),
            style=discord.ButtonStyle.success if paused else discord.ButtonStyle.secondary,
        )
        pause_btn.callback = self._on_pause

        skip_btn = discord.ui.Button(label=pad_btn("Skip"), style=discord.ButtonStyle.secondary)
        skip_btn.callback = self._on_skip

        add_btn = discord.ui.Button(label=pad_btn("+ Song"), style=discord.ButtonStyle.primary)
        add_btn.callback = self._on_add

        vol_btn = discord.ui.Button(label=pad_btn(f"Vol {vol_pct}%"), style=discord.ButtonStyle.secondary)
        vol_btn.callback = self._on_volume

        stop_btn = discord.ui.Button(label=pad_btn("Stop"), style=discord.ButtonStyle.danger)
        stop_btn.callback = self._on_stop

        # Row 2 (5 uniform buttons): Modes & Tools
        loop_labels = {"off": "Loop", "track": "Loop 1", "queue": "Loop All"}
        loop_btn = discord.ui.Button(
            label=pad_btn(loop_labels.get(loop_mode, "Loop")),
            style=discord.ButtonStyle.success if loop_mode != "off" else discord.ButtonStyle.secondary,
        )
        loop_btn.callback = self._on_loop

        radio_btn = discord.ui.Button(
            label=pad_btn("Radio"),
            style=discord.ButtonStyle.success if radio_mode else discord.ButtonStyle.secondary,
        )
        radio_btn.callback = self._on_radio

        shuffle_btn = discord.ui.Button(label=pad_btn("Shuffle"), style=discord.ButtonStyle.secondary)
        shuffle_btn.callback = self._on_shuffle

        lyrics_btn = discord.ui.Button(label=pad_btn("Lyrics"), style=discord.ButtonStyle.secondary)
        lyrics_btn.callback = self._on_lyrics

        clear_btn = discord.ui.Button(label=pad_btn("Clear"), style=discord.ButtonStyle.secondary)
        clear_btn.callback = self._on_clear

        container = discord.ui.Container(
            top_block,
            discord.ui.Separator(visible=True, spacing=discord.SeparatorSpacing.small),
            discord.ui.TextDisplay(queue_text),
            discord.ui.Separator(visible=True, spacing=discord.SeparatorSpacing.small),
            discord.ui.ActionRow(pause_btn, skip_btn, add_btn, vol_btn, stop_btn),
            discord.ui.ActionRow(loop_btn, radio_btn, shuffle_btn, lyrics_btn, clear_btn),
            accent_colour=discord.Color(accent),
        )
        self.add_item(container)

    async def _on_pause(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        vc = interaction.guild.voice_client
        if not vc or not (vc.is_playing() or vc.is_paused()):
            return await interaction.response.send_message("Nothing is playing.", ephemeral=True)
        if vc.is_paused():
            vc.resume()
            cancel_guild_timers(gid)
            guild_log(gid, f"Resumed by {interaction.user.display_name}", "info")
        else:
            vc.pause()
            guild_log(gid, f"Paused by {interaction.user.display_name}", "info")
        sync_guild_voice_state(gid)
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_skip(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        vc = interaction.guild.voice_client
        if not vc or not (vc.is_playing() or vc.is_paused()):
            return await interaction.response.send_message("Nothing to skip.", ephemeral=True)
        await interaction.response.defer()
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            if sess.loop_mode == "track":
                sess.loop_mode = "off"
        guild_log(gid, f"Skipped by {interaction.user.display_name}", "info")
        vc.stop()
        await asyncio.sleep(0.25)
        await refresh_player_panel(gid)

    async def _on_add(self, interaction: discord.Interaction):
        await interaction.response.send_modal(AddSongModal())

    async def _on_volume(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        steps = [0.75, 1.0, 0.5]
        with state_lock:
            cur = round(sess.volume, 2)
            try:
                nxt = steps[(steps.index(cur) + 1) % len(steps)]
            except ValueError:
                nxt = DEFAULT_VOLUME
            sess.volume = nxt
        vc = interaction.guild.voice_client
        if vc and isinstance(vc.source, discord.PCMVolumeTransformer):
            vc.source.volume = nxt
        guild_log(gid, f"Volume -> {int(nxt * 100)}% (by {interaction.user.display_name})", "info")
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_lyrics(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        with state_lock:
            sess = sessions.get(gid)
            track = sess.track if sess else ""
        if not track:
            return await interaction.response.send_message("Nothing is playing right now.", ephemeral=True)
        await interaction.response.defer(ephemeral=True)
        try:
            res = await asyncio.to_thread(fetch_lyrics, track)
            if not res:
                return await interaction.followup.send(f"No lyrics found for **{track}**.", ephemeral=True)
            header, text = res
            dm_text = text[:3900] + "\n\n*(truncated)*" if len(text) > 3900 else text
            embed = discord.Embed(title=header, description=dm_text, color=0x14B8A6)
            embed.set_footer(text="Lyrics via LRCLIB  •  FREQ Bot")
            try:
                await interaction.user.send(embed=embed)
                await interaction.followup.send(f"Sent lyrics for **{header}** to your DMs.", ephemeral=True)
            except discord.Forbidden:
                pager = LyricsPagerView(header, text)
                await interaction.followup.send(embed=pager.build_embed(), view=pager, ephemeral=True)
        except Exception as e:
            await interaction.followup.send(f"Couldn't fetch lyrics: `{e}`", ephemeral=True)

    async def _on_loop(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        cycle = {"off": "track", "track": "queue", "queue": "off"}
        with state_lock:
            sess.loop_mode = cycle.get(sess.loop_mode, "off")
            mode = sess.loop_mode
        guild_log(gid, f"Loop -> {mode} (by {interaction.user.display_name})", "info")
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_shuffle(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            if len(sess.queue) < 2:
                return await interaction.response.send_message("Need at least 2 tracks in the queue to shuffle.", ephemeral=True)
            random.shuffle(sess.queue)
        guild_log(gid, f"Shuffled queue (by {interaction.user.display_name})", "info")
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_radio(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            sess.radio_mode = not sess.radio_mode
            enabled = sess.radio_mode
        guild_log(gid, f"Radio Autoplay -> {'ON' if enabled else 'OFF'} (by {interaction.user.display_name})", "info")
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_clear(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            count = len(sess.queue)
            sess.queue.clear()
        guild_log(gid, f"Cleared {count} queued track(s) by {interaction.user.display_name}", "info")
        await interaction.response.edit_message(**build_player_payload(gid))

    async def _on_stop(self, interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        vc = interaction.guild.voice_client
        if vc and (vc.is_playing() or vc.is_paused()):
            vc.stop()
        kill_guild_proc(gid)
        sync_guild_voice_state(gid)
        schedule_idle_leave(gid)
        guild_log(gid, f"Stopped & cleared queue by {interaction.user.display_name}", "info")
        await interaction.response.edit_message(**build_player_payload(gid))


async def refresh_player_panel(guild_id: int):
    with state_lock:
        sess = sessions.get(guild_id)
        msg = sess.player_message if sess else None
    if not msg:
        return
    try:
        await msg.edit(**build_player_payload(guild_id))
    except Exception:
        pass


def schedule_panel_refresh(guild_id: int):
    if bot_loop and not bot_loop.is_closed():
        bot_loop.call_soon_threadsafe(asyncio.create_task, refresh_player_panel(guild_id))


async def _trigger_radio_autoplay(vc: discord.VoiceClient, gid: int, expected_gen: int, vid: str | None, last_title: str):
    with state_lock:
        sess = sessions.get(gid)
        played = set(sess.played_ids) if sess else set()
    guild_log(gid, f"Radio: finding next track similar to {last_title}...", "info")
    next_tr = await asyncio.to_thread(fetch_radio_next, vid, last_title, played)
    with state_lock:
        sess = sessions.get(gid)
        still_valid = bool(sess and sess.play_generation == expected_gen and sess.radio_mode)
    if next_tr and still_valid and vc.is_connected():
        start_track_on_vc(
            vc,
            title=next_tr["title"],
            target=next_tr["target"],
            source_tag="radio",
            requester="FREQ Radio",
            thumbnail=next_tr.get("thumbnail", ""),
            duration=next_tr.get("duration"),
            video_id=next_tr.get("video_id"),
        )
    else:
        sync_guild_voice_state(gid)
        await refresh_player_panel(gid)
        if vc.is_connected():
            schedule_idle_leave(gid)


def _prefetch_next(gid: int):
    with state_lock:
        sess = sessions.get(gid)
        if not sess or not sess.queue:
            return
        nxt = sess.queue[0]
        target = nxt.get("target") or nxt.get("title") or ""
    if target and not _cache_get(target.strip().lower()):
        threading.Thread(
            target=lambda: resolve_discord_request(target),
            daemon=True,
        ).start()
class PacedPCMVolumeTransformer(discord.PCMVolumeTransformer):
    """Prevents discord.py AudioPlayer from bursting 0ms-delay catch-up frames
    into Discord's WebRTC jitter buffer after yt-dlp/FFmpeg or voice-join latency."""

    def __init__(self, original: discord.AudioSource, vc: discord.VoiceClient, volume: float = 1.0):
        super().__init__(original, volume=volume)
        self._vc = vc
        self._primed = False
        self._first_frame = None
        self._warmup_frames = 3  # 60ms silent lead-in to settle fresh voice connection

    def _reanchor_player_clock(self) -> None:
        player = getattr(self._vc, "_player", None)
        if player is not None and hasattr(player, "_start") and hasattr(player, "loops"):
            delay = getattr(player, "DELAY", 0.02)
            player._start = time.perf_counter() - (delay * player.loops)

    def read(self) -> bytes:
        if not self._primed:
            self._primed = True
            conn_ev = getattr(self._vc, "_connected", None)
            if conn_ev is not None and hasattr(conn_ev, "wait"):
                conn_ev.wait(timeout=2.0)
            first = super().read()
            self._reanchor_player_clock()
            if not first:
                self._warmup_frames = 0
                return b""
            self._first_frame = first

        if self._warmup_frames > 0:
            self._warmup_frames -= 1
            self._reanchor_player_clock()
            return b"\x00" * 3840

        if self._first_frame is not None:
            frame = self._first_frame
            self._first_frame = None
            self._reanchor_player_clock()
            return frame

        t0 = time.perf_counter()
        data = super().read()
        if (time.perf_counter() - t0) > 0.065:
            self._reanchor_player_clock()
        return data


def start_track_on_vc(
    vc: discord.VoiceClient,
    title: str,
    target: str | None = None,
    stream_url: str | None = None,
    base_pos: float = 0.0,
    source_tag: str = "piped",
    requester: str = "FREQ",
    retry_count: int = 0,
    thumbnail: str = "",
    duration: int | None = None,
    video_id: str | None = None,
):
    gid = vc.guild.id
    gname = vc.guild.name
    sess = get_session(gid, gname)

    cancel_guild_timers(gid)

    vid = video_id or extract_video_id(target)
    if not thumbnail and vid:
        thumbnail = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"

    with state_lock:
        sess.play_generation += 1
        my_gen = sess.play_generation
        vol = sess.volume
        if vid:
            sess.played_ids.add(vid)
            if len(sess.played_ids) > 100:
                sess.played_ids = set(list(sess.played_ids)[-60:])

    out_opts = (f"-vn -ss {base_pos:.2f}" if base_pos > 0.5 else "-vn") + " -af aresample=async=1:first_pts=0"

    if vc.is_playing() or vc.is_paused():
        vc.stop()
    kill_guild_proc(gid)

    ff_log = ffmpeg_log_path(gid)
    yt_log = ytdlp_log_path(gid)
    ffmpeg_err_file = open(ff_log, "wb")
    ytdlp_err_file = None
    ytdlp_proc = None

    if stream_url:
        audio = discord.FFmpegPCMAudio(
            stream_url,
            executable=FFMPEG_EXE,
            before_options="-loglevel warning -reconnect 1 -reconnect_streamed 1 -reconnect_delay_max 5 -analyzeduration 0 -probesize 32768",
            options=out_opts,
            stderr=ffmpeg_err_file,
        )
        mode_tag = "direct"
    else:
        fmt = "bestaudio[ext=m4a]/bestaudio/best" if retry_count == 0 else "bestaudio/best"
        ytdlp_err_file = open(yt_log, "wb")
        ytdlp_proc = subprocess.Popen(
            [
                PYTHON_EXE, "-m", "yt_dlp",
                "-f", fmt,
                "--no-playlist",
                "--no-part",
                "--force-ipv4",
                "-q", "--no-warnings",
                "-o", "-",
                target,
            ],
            stdout=subprocess.PIPE,
            stderr=ytdlp_err_file,
            creationflags=CREATE_NO_WINDOW,
        )
        with state_lock:
            sess.active_proc = ytdlp_proc
        audio = discord.FFmpegPCMAudio(
            ytdlp_proc.stdout,
            pipe=True,
            executable=FFMPEG_EXE,
            before_options="-loglevel warning -analyzeduration 0 -probesize 32768",
            options=out_opts,
            stderr=ffmpeg_err_file,
        )
        mode_tag = f"{source_tag}-retry" if retry_count > 0 else source_tag

    source = PacedPCMVolumeTransformer(audio, vc=vc, volume=vol)
    started_at = time.monotonic()

    def on_track_end(
        err,
        log_fh=ffmpeg_err_file,
        y_fh=ytdlp_err_file,
        y_proc=ytdlp_proc,
        track_name=title,
        gen=my_gen,
        g_id=gid,
        t0=started_at,
        tgt=target,
        req=requester,
        src_tag=source_tag,
        retries=retry_count,
        t_thumb=thumbnail,
        t_dur=duration,
        t_vid=vid,
    ):
        kill_proc(y_proc)
        with state_lock:
            s = sessions.get(g_id)
            if s and s.active_proc is y_proc:
                s.active_proc = None
        for fh in (log_fh, y_fh):
            if fh:
                try:
                    fh.close()
                except Exception:
                    pass

        stderr_lines: list[tuple[str, str]] = []
        for prefix, path in (("yt-dlp", ytdlp_log_path(g_id)), ("FFmpeg", ffmpeg_log_path(g_id))):
            try:
                if os.path.exists(path):
                    with open(path, "r", encoding="utf-8", errors="ignore") as f:
                        lines = [ln.strip() for ln in f.read().splitlines() if ln.strip()]
                    for ln in lines[-2:]:
                        stderr_lines.append((prefix, ln))
            except Exception:
                pass

        elapsed = time.monotonic() - t0
        had_error = bool(err or stderr_lines)

        with state_lock:
            s = sessions.get(g_id)
            is_current_gen = bool(s and gen == s.play_generation)
            loop_m = s.loop_mode if s else "off"
            radio_on = s.radio_mode if s else False

        if is_current_gen and had_error and elapsed < 4.0 and retries == 0 and tgt and vc.is_connected() and bot_loop and not bot_loop.is_closed():
            guild_log(g_id, f"Stream hiccup on {track_name} — auto-retrying fallback...", "err")
            bot_loop.call_soon_threadsafe(
                start_track_on_vc,
                vc,
                track_name,
                tgt,
                None,
                0.0,
                src_tag,
                req,
                1,
                t_thumb,
                t_dur,
                t_vid,
            )
            return

        if err:
            guild_log(g_id, f"Playback error: {err}", "err", also_cc=True)
        else:
            guild_log(g_id, f"Track ended: {track_name}", "info")
        for prefix, ln in stderr_lines:
            guild_log(g_id, f"{prefix}: {ln[:110]}", "err")

        if is_current_gen and vc.is_connected() and bot_loop and not bot_loop.is_closed():
            if loop_m == "track" and tgt:
                bot_loop.call_soon_threadsafe(
                    start_track_on_vc,
                    vc,
                    track_name,
                    tgt,
                    None,
                    0.0,
                    src_tag,
                    req,
                    0,
                    t_thumb,
                    t_dur,
                    t_vid,
                )
                return

            next_item = None
            with state_lock:
                s = sessions.get(g_id)
                if s:
                    if loop_m == "queue" and tgt:
                        s.queue.append({
                            "title": track_name,
                            "target": tgt,
                            "requester": req,
                            "thumbnail": t_thumb,
                            "duration": t_dur,
                            "video_id": t_vid,
                        })
                    if s.queue:
                        next_item = s.queue.pop(0)

            if next_item:
                guild_log(g_id, f"Up next: {next_item['title']}", "info")
                bot_loop.call_soon_threadsafe(
                    start_track_on_vc,
                    vc,
                    next_item["title"],
                    next_item["target"],
                    None,
                    0.0,
                    "discord",
                    next_item["requester"],
                    0,
                    next_item.get("thumbnail", ""),
                    next_item.get("duration"),
                    next_item.get("video_id"),
                )
                return

            if radio_on:
                bot_loop.call_soon_threadsafe(
                    asyncio.create_task,
                    _trigger_radio_autoplay(vc, g_id, gen, t_vid, track_name),
                )
                return

        sync_guild_voice_state(g_id)
        schedule_panel_refresh(g_id)
        if vc.is_connected():
            schedule_idle_leave(g_id)

    vc.play(source, after=on_track_end)
    with state_lock:
        sess.streaming = True
        sess.paused = False
        sess.track = title
        sess.requester = requester
        sess.thumbnail = thumbnail
        sess.duration = duration
        sess.current_target = target or ""
        sess.current_video_id = vid
        sess.voice_channel = vc.channel.name if vc.channel else sess.voice_channel
    set_state(error="")
    guild_log(gid, f"Streaming ({mode_tag}, vol={int(vol * 100)}%): {title}", "ok")
    schedule_panel_refresh(gid)


def create_bot() -> commands.Bot:
    intents = discord.Intents.default()
    intents.voice_states = True
    intents.message_content = True
    bot = commands.Bot(command_prefix="!", intents=intents)

    @bot.event
    async def on_ready():
        global synced_once
        for g in bot.guilds:
            get_session(g.id, g.name)
            sync_guild_voice_state(g.id)
            await ensure_log_channel(g, create_if_missing=False)
        set_state(online=True, off_air=False, transitioning=False, bot_name=str(bot.user), error="")
        add_log(f"Connected as {bot.user} across {len(bot.guilds)} server(s) (dpy {discord.__version__})", "ok")
        add_log(f"FFmpeg: {FFMPEG_EXE}", "info")
        if not synced_once:
            synced = await bot.tree.sync()
            for g in bot.guilds:
                bot.tree.copy_global_to(guild=g)
                await bot.tree.sync(guild=g)
            add_log(f"Synced {len(synced)} slash command(s) to {len(bot.guilds)} server(s)", "info")
            synced_once = True

    @bot.event
    async def on_guild_join(guild: discord.Guild):
        get_session(guild.id, guild.name)
        try:
            bot.tree.copy_global_to(guild=guild)
            await bot.tree.sync(guild=guild)
        except Exception as e:
            add_log(f"Sync error on {guild.name}: {e}", "err")
        ch = await ensure_log_channel(guild, create_if_missing=True)
        if ch:
            try:
                await ch.send(
                    "**FREQ Bot connected!** This private channel logs playback activity and errors for server admins.",
                    silent=True,
                )
            except Exception:
                pass
        add_log(f"Joined new server: {guild.name} ({guild.member_count} members)", "ok")
        push_toast("New Server Added", f"FREQ Bot joined {guild.name}!", "ok")

    @bot.event
    async def on_guild_remove(guild: discord.Guild):
        cancel_guild_timers(guild.id)
        kill_guild_proc(guild.id)
        with state_lock:
            sessions.pop(guild.id, None)
            if state["selected_guild_id"] == guild.id:
                state["selected_guild_id"] = next(iter(sessions), None)
        add_log(f"Removed from server: {guild.name}", "info")

    @bot.event
    async def on_voice_state_update(member: discord.Member, before: discord.VoiceState, after: discord.VoiceState):
        guild = member.guild
        if not guild:
            return
        gid = guild.id
        if bot.user and member.id == bot.user.id:
            sync_guild_voice_state(gid)
            schedule_panel_refresh(gid)
            if after.channel:
                guild_log(gid, f"Voice: joined #{after.channel.name}", "ok")
                humans = [m for m in after.channel.members if not m.bot]
                if not humans:
                    schedule_empty_leave(gid)
            else:
                cancel_guild_timers(gid)
                kill_guild_proc(gid)
                guild_log(gid, "Voice: disconnected", "info")
            return

        vc = guild.voice_client
        if vc and vc.is_connected() and vc.channel:
            sync_guild_voice_state(gid)
            humans = [m for m in vc.channel.members if not m.bot]
            if not humans:
                schedule_empty_leave(gid)
            else:
                with state_lock:
                    sess = sessions.get(gid)
                    if sess and sess.empty_task:
                        cancel_timer(sess.empty_task)
                        sess.empty_task = None

    @bot.tree.command(name="setuplogs", description="Create the private admin-only #freq-bot-logs channel")
    @app_commands.default_permissions(manage_channels=True)
    async def setuplogs_cmd(interaction: discord.Interaction):
        await interaction.response.defer(ephemeral=True)
        ch = await ensure_log_channel(interaction.guild, create_if_missing=True)
        if ch:
            await interaction.followup.send(f"Private log channel ready: {ch.mention} (hidden from regular members).", ephemeral=True)
        else:
            await interaction.followup.send("Could not create `#freq-bot-logs`. Make sure FREQ Bot has the **Manage Channels** permission.", ephemeral=True)

    @bot.tree.command(name="panel", description="Move the single FREQ Bot player card to the bottom of this channel")
    async def panel_cmd(interaction: discord.Interaction):
        gid = interaction.guild_id
        get_session(gid, interaction.guild.name)
        await interaction.response.defer(ephemeral=True)
        await ensure_single_panel(interaction.channel, gid, repost_at_bottom=True)
        await interaction.followup.send("Player card refreshed.", ephemeral=True)

    @bot.tree.command(name="join", description="Pull FREQ Bot into your current voice channel")
    async def join(interaction: discord.Interaction):
        if not interaction.user.voice or not interaction.user.voice.channel:
            return await interaction.response.send_message("Join a voice channel first.", ephemeral=True)

        await interaction.response.defer(ephemeral=True)
        gid = interaction.guild_id
        gname = interaction.guild.name
        get_session(gid, gname)
        channel = interaction.user.voice.channel
        try:
            vc = interaction.guild.voice_client
            if vc and vc.is_connected():
                await vc.move_to(channel)
            else:
                if vc:
                    await vc.disconnect(force=True)
                await channel.connect(timeout=15.0)
            sync_guild_voice_state(gid)
            schedule_idle_leave(gid)
            await ensure_single_panel(interaction.channel, gid, repost_at_bottom=True)
            await interaction.followup.send(f"Connected to **#{channel.name}**.", ephemeral=True)
        except Exception as e:
            set_state(error=f"Voice: {e}")
            report_error("Voice Join", e)
            await interaction.followup.send(f"Could not connect: `{type(e).__name__}: {e}`", ephemeral=True)

    @bot.tree.command(name="play", description="Play a song or playlist (YouTube, Spotify, or Apple Music)")
    @app_commands.describe(query="Song name, YouTube, Spotify, or Apple Music URL")
    async def play(interaction: discord.Interaction, query: str):
        if not interaction.user.voice or not interaction.user.voice.channel:
            return await interaction.response.send_message("Join a voice channel first.", ephemeral=True)

        await interaction.response.defer(ephemeral=True)
        gid = interaction.guild_id
        gname = interaction.guild.name
        sess = get_session(gid, gname)
        channel = interaction.user.voice.channel
        try:
            vc = interaction.guild.voice_client
            if not vc or not vc.is_connected():
                if vc:
                    await vc.disconnect(force=True)
                vc = await channel.connect(timeout=15.0)
                sync_guild_voice_state(gid)
                guild_log(gid, f"Auto-joined #{channel.name} for /play", "ok")

            guild_log(gid, f"/play by {interaction.user.display_name}: {query}", "info")
            tracks = await asyncio.to_thread(resolve_discord_request, query)
            if not tracks:
                return await interaction.followup.send("No tracks found for that query.", ephemeral=True)

            req_name = interaction.user.display_name
            started_now = None
            added_count = 0

            if not (vc.is_playing() or vc.is_paused()):
                first = tracks.pop(0)
                started_now = first["title"]
                start_track_on_vc(
                    vc,
                    title=first["title"],
                    target=first["target"],
                    source_tag="discord",
                    requester=req_name,
                    thumbnail=first.get("thumbnail", ""),
                    duration=first.get("duration"),
                    video_id=first.get("video_id"),
                )

            if tracks:
                with state_lock:
                    for tr in tracks:
                        sess.queue.append({
                            "title": tr["title"],
                            "target": tr["target"],
                            "requester": req_name,
                            "thumbnail": tr.get("thumbnail", ""),
                            "duration": tr.get("duration"),
                            "video_id": tr.get("video_id"),
                        })
                    added_count = len(tracks)
                guild_log(gid, f"Queued {added_count} track(s)", "ok")

            await ensure_single_panel(interaction.channel, gid, repost_at_bottom=True)

            if started_now and added_count:
                await interaction.followup.send(f"Now playing **{started_now}** + queued **{added_count}** more track(s).", ephemeral=True)
            elif started_now:
                await interaction.followup.send(f"Now playing: **{started_now}**", ephemeral=True)
            elif added_count == 1:
                await interaction.followup.send(f"Queued: **{tracks[0]['title']}**", ephemeral=True)
            else:
                await interaction.followup.send(f"Queued **{added_count}** tracks.", ephemeral=True)
        except Exception as e:
            guild_log(gid, f"/play error: {e}", "err", also_cc=True)
            await interaction.followup.send(f"Couldn't play that request: `{type(e).__name__}: {e}`", ephemeral=True)

    @bot.tree.command(name="skip", description="Skip to the next song in the queue")
    async def skip(interaction: discord.Interaction):
        vc = interaction.guild.voice_client
        if not vc or not (vc.is_playing() or vc.is_paused()):
            return await interaction.response.send_message("Nothing is playing.", ephemeral=True)
        await interaction.response.send_message("Skipped.", ephemeral=True)
        sess = get_session(interaction.guild_id, interaction.guild.name)
        with state_lock:
            if sess.loop_mode == "track":
                sess.loop_mode = "off"
        guild_log(interaction.guild_id, f"Skipped via /skip by {interaction.user.display_name}", "info")
        vc.stop()

    @bot.tree.command(name="queue", description="Show the current song queue")
    async def queue_cmd(interaction: discord.Interaction):
        gid = interaction.guild_id
        get_session(gid, interaction.guild.name)
        await interaction.response.defer(ephemeral=True)
        await ensure_single_panel(interaction.channel, gid, repost_at_bottom=True)
        await interaction.followup.send("Queue updated.", ephemeral=True)

    @bot.tree.command(name="clear", description="Clear all queued song requests")
    async def clear_cmd(interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            count = len(sess.queue)
            sess.queue.clear()
        guild_log(gid, f"Cleared {count} queued track(s) via /clear", "info")
        await refresh_player_panel(gid)
        await interaction.response.send_message(f"Cleared **{count}** track(s) from the queue.", ephemeral=True)

    @bot.tree.command(name="leave", description="Disconnect FREQ Bot from voice")
    async def leave(interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        cancel_guild_timers(gid)
        kill_guild_proc(gid)
        vc = interaction.guild.voice_client
        if vc and vc.is_connected():
            await vc.disconnect(force=True)
            sync_guild_voice_state(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Left voice via /leave", "info")
            await interaction.response.send_message("Disconnected from voice.", ephemeral=True)
        else:
            await interaction.response.send_message("I'm not in a voice channel.", ephemeral=True)

    @bot.tree.command(name="pause", description="Pause playback")
    async def pause(interaction: discord.Interaction):
        gid = interaction.guild_id
        vc = interaction.guild.voice_client
        if vc and vc.is_playing():
            vc.pause()
            sync_guild_voice_state(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Paused via /pause", "info")
            await interaction.response.send_message("Paused.", ephemeral=True)
        else:
            await interaction.response.send_message("Nothing is playing.", ephemeral=True)

    @bot.tree.command(name="resume", description="Resume playback")
    async def resume(interaction: discord.Interaction):
        gid = interaction.guild_id
        vc = interaction.guild.voice_client
        if vc and vc.is_paused():
            vc.resume()
            cancel_guild_timers(gid)
            sync_guild_voice_state(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Resumed via /resume", "info")
            await interaction.response.send_message("Resumed.", ephemeral=True)
        else:
            await interaction.response.send_message("Playback isn't paused.", ephemeral=True)

    @bot.tree.command(name="stop", description="Stop playback and clear the queue")
    async def stop(interaction: discord.Interaction):
        gid = interaction.guild_id
        sess = get_session(gid, interaction.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        vc = interaction.guild.voice_client
        if vc and (vc.is_playing() or vc.is_paused()):
            vc.stop()
            kill_guild_proc(gid)
            sync_guild_voice_state(gid)
            schedule_idle_leave(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Stopped via /stop", "info")
            await interaction.response.send_message("Stopped playback and cleared the queue.", ephemeral=True)
        else:
            await interaction.response.send_message("Nothing is playing.", ephemeral=True)

    async def _del_cmd(ctx: commands.Context):
        try:
            await ctx.message.delete()
        except Exception:
            pass

    @bot.command(name="join", aliases=["j"])
    async def prefix_join(ctx: commands.Context):
        await _del_cmd(ctx)
        if not ctx.author.voice or not ctx.author.voice.channel:
            return await ctx.send("Join a voice channel first.", delete_after=5)
        gid = ctx.guild.id
        get_session(gid, ctx.guild.name)
        channel = ctx.author.voice.channel
        try:
            vc = ctx.guild.voice_client
            if vc and vc.is_connected():
                await vc.move_to(channel)
            else:
                if vc:
                    await vc.disconnect(force=True)
                await channel.connect(timeout=15.0)
            sync_guild_voice_state(gid)
            schedule_idle_leave(gid)
            await ensure_single_panel(ctx.channel, gid, repost_at_bottom=True)
        except Exception as e:
            report_error("Voice Join", e)
            await ctx.send(f"Could not connect: `{e}`", delete_after=6)

    @bot.command(name="play", aliases=["p"])
    async def prefix_play(ctx: commands.Context, *, query: str = ""):
        await _del_cmd(ctx)
        if not query.strip():
            return await ctx.send("Usage: `!play <song name or URL>`", delete_after=5)
        if not ctx.author.voice or not ctx.author.voice.channel:
            return await ctx.send("Join a voice channel first.", delete_after=5)
        gid = ctx.guild.id
        sess = get_session(gid, ctx.guild.name)
        channel = ctx.author.voice.channel
        try:
            vc = ctx.guild.voice_client
            if not vc or not vc.is_connected():
                if vc:
                    await vc.disconnect(force=True)
                vc = await channel.connect(timeout=15.0)
                sync_guild_voice_state(gid)
                guild_log(gid, f"Auto-joined #{channel.name} for !play", "ok")

            guild_log(gid, f"!play by {ctx.author.display_name}: {query}", "info")
            tracks = await asyncio.to_thread(resolve_discord_request, query)
            if not tracks:
                return await ctx.send("No tracks found for that query.", delete_after=5)

            req_name = ctx.author.display_name
            if not (vc.is_playing() or vc.is_paused()):
                first = tracks.pop(0)
                start_track_on_vc(
                    vc,
                    title=first["title"],
                    target=first["target"],
                    source_tag="discord",
                    requester=req_name,
                    thumbnail=first.get("thumbnail", ""),
                    duration=first.get("duration"),
                    video_id=first.get("video_id"),
                )

            if tracks:
                with state_lock:
                    for tr in tracks:
                        sess.queue.append({
                            "title": tr["title"],
                            "target": tr["target"],
                            "requester": req_name,
                            "thumbnail": tr.get("thumbnail", ""),
                            "duration": tr.get("duration"),
                            "video_id": tr.get("video_id"),
                        })
                guild_log(gid, f"Queued {len(tracks)} track(s)", "ok"); _prefetch_next(gid)

            await ensure_single_panel(ctx.channel, gid, repost_at_bottom=True)
        except Exception as e:
            guild_log(gid, f"!play error: {e}", "err", also_cc=True)
            await ctx.send(f"Couldn't play that request: `{e}`", delete_after=6)

    @bot.command(name="skip", aliases=["s"])
    async def prefix_skip(ctx: commands.Context):
        await _del_cmd(ctx)
        vc = ctx.guild.voice_client
        if not vc or not (vc.is_playing() or vc.is_paused()):
            return
        sess = get_session(ctx.guild.id, ctx.guild.name)
        with state_lock:
            if sess.loop_mode == "track":
                sess.loop_mode = "off"
        guild_log(ctx.guild.id, f"Skipped via !skip by {ctx.author.display_name}", "info")
        vc.stop()

    @bot.command(name="pause")
    async def prefix_pause(ctx: commands.Context):
        await _del_cmd(ctx)
        vc = ctx.guild.voice_client
        if vc and vc.is_playing():
            vc.pause()
            sync_guild_voice_state(ctx.guild.id)
            await refresh_player_panel(ctx.guild.id)
            guild_log(ctx.guild.id, "Paused via !pause", "info")

    @bot.command(name="resume")
    async def prefix_resume(ctx: commands.Context):
        await _del_cmd(ctx)
        vc = ctx.guild.voice_client
        if vc and vc.is_paused():
            vc.resume()
            cancel_guild_timers(ctx.guild.id)
            sync_guild_voice_state(ctx.guild.id)
            await refresh_player_panel(ctx.guild.id)
            guild_log(ctx.guild.id, "Resumed via !resume", "info")

    @bot.command(name="stop")
    async def prefix_stop(ctx: commands.Context):
        await _del_cmd(ctx)
        gid = ctx.guild.id
        sess = get_session(gid, ctx.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        vc = ctx.guild.voice_client
        if vc and (vc.is_playing() or vc.is_paused()):
            vc.stop()
            kill_guild_proc(gid)
            sync_guild_voice_state(gid)
            schedule_idle_leave(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Stopped via !stop", "info")

    @bot.command(name="clear")
    async def prefix_clear(ctx: commands.Context):
        await _del_cmd(ctx)
        gid = ctx.guild.id
        sess = get_session(gid, ctx.guild.name)
        with state_lock:
            count = len(sess.queue)
            sess.queue.clear()
        guild_log(gid, f"Cleared {count} queued track(s) via !clear", "info")
        await refresh_player_panel(gid)

    @bot.command(name="leave")
    async def prefix_leave(ctx: commands.Context):
        await _del_cmd(ctx)
        gid = ctx.guild.id
        sess = get_session(gid, ctx.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        cancel_guild_timers(gid)
        kill_guild_proc(gid)
        vc = ctx.guild.voice_client
        if vc and vc.is_connected():
            await vc.disconnect(force=True)
            sync_guild_voice_state(gid)
            await refresh_player_panel(gid)
            guild_log(gid, "Left voice via !leave", "info")

    @bot.command(name="panel", aliases=["queue", "q"])
    async def prefix_panel(ctx: commands.Context):
        await _del_cmd(ctx)
        gid = ctx.guild.id
        get_session(gid, ctx.guild.name)
        await ensure_single_panel(ctx.channel, gid, repost_at_bottom=True)

    return bot


async def safe_send(websocket, payload: dict):
    try:
        await websocket.send(json.dumps(payload))
    except websockets.exceptions.ConnectionClosed:
        pass


async def handle_freq_command(websocket):
    peer = getattr(websocket, "remote_address", ("local", ""))
    ws_clients.add(websocket)
    with state_lock:
        state["clients"] += 1
    add_log(f"FREQ client connected ({peer[0]}:{peer[1]})", "ok")
    try:
        async for raw in websocket:
            try:
                data = json.loads(raw)
                action = data.get("action")
                explicit_gid = int(data["guild_id"]) if "guild_id" in data else None
                gid, vc = resolve_target_vc(explicit_gid)

                if action == "status":
                    connected = bool(vc and vc.is_connected())
                    await safe_send(websocket, {
                        "status": "ok",
                        "in_voice": connected,
                        "playing": bool(vc and vc.is_playing()),
                        "channel": vc.channel.name if (connected and vc.channel) else None,
                    })
                    continue

                if not vc or not vc.is_connected() or gid is None:
                    report_error("Playback", "Run /join in Discord first")
                    await safe_send(websocket, {"status": "error", "message": "Run /join in Discord first"})
                    continue

                if action == "play":
                    title = data.get("title", "Audio Stream")
                    base_pos = float(data.get("position", 0) or 0)
                    vid = data.get("video_id")
                    thumb = data.get("thumbnail") or (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else "")
                    dur = data.get("duration")

                    if data.get("stream_url"):
                        start_track_on_vc(vc, title=title, stream_url=data["stream_url"], base_pos=base_pos, source_tag="direct", requester="FREQ", thumbnail=thumb, duration=dur, video_id=vid)
                    else:
                        if vid:
                            target = f"https://www.youtube.com/watch?v={vid}"
                        elif data.get("url"):
                            target = data["url"]
                        elif data.get("query"):
                            target = f"ytsearch1:{data['query']}"
                        else:
                            await safe_send(websocket, {"status": "error", "message": "Missing track info"})
                            continue
                        start_track_on_vc(vc, title=title, target=target, base_pos=base_pos, source_tag="piped", requester="FREQ", thumbnail=thumb, duration=dur, video_id=vid)

                    await safe_send(websocket, {"status": "playing", "title": title})

                elif action == "volume":
                    sess = get_session(gid, vc.guild.name)
                    await safe_send(websocket, {"status": "volume", "volume": sess.volume})

                elif action == "pause" and vc.is_playing():
                    vc.pause()
                    sync_guild_voice_state(gid)
                    await refresh_player_panel(gid)
                    guild_log(gid, "Paused from FREQ", "info")
                    await safe_send(websocket, {"status": "paused"})

                elif action == "resume" and vc.is_paused():
                    vc.resume()
                    cancel_guild_timers(gid)
                    sync_guild_voice_state(gid)
                    await refresh_player_panel(gid)
                    guild_log(gid, "Resumed from FREQ", "info")
                    await safe_send(websocket, {"status": "resumed"})

                elif action == "stop":
                    sess = get_session(gid, vc.guild.name)
                    with state_lock:
                        sess.play_generation += 1
                    vc.stop()
                    kill_guild_proc(gid)
                    sync_guild_voice_state(gid)
                    schedule_idle_leave(gid)
                    await refresh_player_panel(gid)
                    guild_log(gid, "Stopped from FREQ", "info")
                    await safe_send(websocket, {"status": "stopped"})

            except websockets.exceptions.ConnectionClosed:
                break
            except Exception as e:
                set_state(error=f"{type(e).__name__}: {e}")
                report_error("Bridge", e)
                await safe_send(websocket, {"status": "error", "message": str(e)})
    except websockets.exceptions.ConnectionClosed:
        pass
    finally:
        ws_clients.discard(websocket)
        with state_lock:
            state["clients"] = max(0, state["clients"] - 1)
        add_log("FREQ client disconnected", "info")


async def bot_main():
    global current_bot, ws_server
    if not TOKEN:
        set_state(online=False, off_air=True, transitioning=False, error="Missing DISCORD_TOKEN in bot.env")
        report_error("Startup", "Improper token: missing DISCORD_TOKEN in bot.env")
        return

    with state_lock:
        sessions.clear()
        state["selected_guild_id"] = None
    current_bot = create_bot()
    ws_server = None
    try:
        add_log("Binding WebSocket on ws://127.0.0.1:47291...", "info")
        ws_server = await websockets.serve(handle_freq_command, "127.0.0.1", 47291)
        add_log("WebSocket listening on ws://127.0.0.1:47291", "ok")
        add_log("Connecting to Discord gateway...", "info")
        await current_bot.start(TOKEN)
    except Exception as e:
        if not state["off_air"]:
            set_state(online=False, transitioning=False, error=f"{type(e).__name__}: {e}")
            report_error("Startup", e)
    finally:
        kill_all_procs()
        for ws in list(ws_clients):
            try:
                await ws.close()
            except Exception:
                pass
        if ws_server is not None:
            ws_server.close()
            try:
                await asyncio.wait_for(ws_server.wait_closed(), timeout=2.0)
            except Exception:
                pass
            ws_server = None
        current_bot = None


def _run_bot_loop():
    global bot_loop
    loop = asyncio.new_event_loop()
    bot_loop = loop
    asyncio.set_event_loop(loop)
    try:
        loop.run_until_complete(bot_main())
    finally:
        try:
            loop.close()
        except Exception:
            pass
        bot_loop = None


def go_on_air():
    global bot_thread
    with state_lock:
        if state["transitioning"] or (state["online"] and not state["off_air"]):
            return
        state.update(off_air=False, online=False, transitioning=True, error="")
    add_log("Bringing FREQ Bot online...", "info")
    bot_thread = threading.Thread(target=_run_bot_loop, daemon=True)
    bot_thread.start()


def _disconnect_sync():
    with state_lock:
        for s in sessions.values():
            s.play_generation += 1
            s.queue.clear()
            cancel_timer(s.idle_task)
            cancel_timer(s.empty_task)
            cancel_timer(s.log_flush_task)
    kill_all_procs()
    loop = bot_loop
    bot = current_bot
    srv = ws_server
    if loop and not loop.is_closed():
        async def _close():
            for ws in list(ws_clients):
                try:
                    await ws.close()
                except Exception:
                    pass
            if srv is not None:
                srv.close()
            if bot is not None:
                for vc in list(bot.voice_clients):
                    try:
                        await vc.disconnect(force=True)
                    except Exception:
                        pass
                try:
                    await bot.close()
                except Exception:
                    pass
        try:
            asyncio.run_coroutine_threadsafe(_close(), loop).result(timeout=4)
        except Exception:
            pass
    if bot_thread and bot_thread.is_alive():
        bot_thread.join(timeout=4)


def go_off_air():
    with state_lock:
        if state["transitioning"] or state["off_air"]:
            return
        state.update(off_air=True, transitioning=True, error="")
    add_log("Taking FREQ Bot offline...", "info")

    def _worker():
        _disconnect_sync()
        with state_lock:
            sessions.clear()
            state.update(
                online=False,
                off_air=True,
                transitioning=False,
                selected_guild_id=None,
                clients=0,
                error="",
            )
        add_log("FREQ Bot is Offline (window kept open)", "info")

    threading.Thread(target=_worker, daemon=True).start()


def play_test_tone():
    if not bot_loop or not current_bot:
        push_toast("Not Online", "Go On Air first.", "err")
        return

    def _play():
        gid, vc = resolve_target_vc()
        if not vc or not vc.is_connected() or gid is None:
            push_toast("Not In Voice", "Run /join in Discord first, then click Test Tone.", "err")
            return
        sess = get_session(gid, vc.guild.name)
        with state_lock:
            sess.play_generation += 1
        if vc.is_playing() or vc.is_paused():
            vc.stop()
        kill_guild_proc(gid)
        tone = discord.PCMAudio(io.BytesIO(make_test_tone_bytes()))
        vc.play(tone, after=lambda e: guild_log(gid, f"Test tone finished (err={e})", "err" if e else "info"))
        add_log(f"[{vc.guild.name}] Playing 2s pure-PCM 440Hz test tone", "ok")

    bot_loop.call_soon_threadsafe(_play)


def stop_selected_playback():
    if not bot_loop or not current_bot:
        return

    def _stop():
        gid, vc = resolve_target_vc()
        if gid is None or not vc:
            return
        sess = get_session(gid, vc.guild.name)
        with state_lock:
            sess.play_generation += 1
            sess.queue.clear()
            sess.loop_mode = "off"
        if vc.is_playing() or vc.is_paused():
            vc.stop()
        kill_guild_proc(gid)
        sync_guild_voice_state(gid)
        schedule_panel_refresh(gid)
        schedule_idle_leave(gid)
        guild_log(gid, "Stopped audio & cleared queue from Command Center", "info", also_cc=True)

    bot_loop.call_soon_threadsafe(_stop)


def shutdown_app(root: tk.Tk):
    set_state(off_air=True, transitioning=True)
    _disconnect_sync()
    root.destroy()


def _find_brand_icon_path() -> str | None:
    for name in ("freq_icon.png", "freq_icon.jpg", "freq_icon.jpeg", "freq_icon.webp"):
        p = os.path.join(BASE_DIR, name)
        if os.path.exists(p):
            return p
    return None


def _make_rounded_icon(path: str, size: int, radius: int):
    if not (Image and ImageDraw and ImageTk):
        return None
    try:
        resample = getattr(Image, "Resampling", Image).LANCZOS
        img = Image.open(path).convert("RGBA")
        w, h = img.size
        side = min(w, h)
        left, top = (w - side) // 2, (h - side) // 2
        img = img.crop((left, top, left + side, top + side)).resize((size, size), resample)

        scale = 4
        mask = Image.new("L", (size * scale, size * scale), 0)
        draw = ImageDraw.Draw(mask)
        draw.rounded_rectangle((0, 0, size * scale, size * scale), radius=radius * scale, fill=255)
        mask = mask.resize((size, size), resample)

        out = Image.new("RGBA", (size, size), (0, 0, 0, 0))
        out.paste(img, (0, 0), mask)
        return ImageTk.PhotoImage(out)
    except Exception:
        return None


def _parse_archive_version(filename: str) -> str:
    m = re.search(r"freq-(v\d+\.\d+\.\d+)", filename, re.IGNORECASE)
    return m.group(1) if m else "\u2014"


def build_widget():
    BG = "#0b0e14"
    CARD = "#131722"
    PANEL = "#0e121b"
    TILE = "#181e2c"
    ROW = "#161b28"
    ROW_HOVER = "#1b2232"
    ROW_SEL = "#182638"
    BORDER = "#232b3d"
    BORDER_SEL = "#2a4c6e"
    TEXT = "#f3f6fb"
    MUTED = "#8c98ae"
    DIM = "#5a667c"
    BTN = "#1c2333"
    BTN_HOVER = "#263046"
    SKY = "#38bdf8"
    SKY_SOFT = "#7dd3fc"
    SKY_DARK = "#14293d"
    GREEN = "#22c55e"
    AMBER = "#f59e0b"
    RED = "#ef4444"
    RED_BG = "#291820"
    RED_BORDER = "#4c222e"
    RED_HOVER = "#dc2626"
    NO_WIN = 0x08000000
    FREQ_SLUG = "supermassive1/FREQ"

    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()
        except Exception:
            pass

    try:
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("FREQ.CommandCenter")
    except Exception:
        pass

    root = tk.Tk()
    try:
        dpi_scale = max(1.0, root.winfo_fpixels("1i") / 96.0)
    except Exception:
        dpi_scale = 1.0

    WIN_W = int(840 * dpi_scale)
    WIN_H = int(680 * dpi_scale)

    root.title("FREQ Command Center")
    root.geometry(f"{WIN_W}x{WIN_H}")
    root.minsize(int(720 * dpi_scale), int(600 * dpi_scale))
    root.configure(bg=BG)
    enable_dark_title_bar(root)

    # Dark ttk styling for tables
    style = ttk.Style(root)
    try:
        style.theme_use("clam")
    except Exception:
        pass
    style.configure(
        "Freq.Treeview",
        background=PANEL,
        foreground=TEXT,
        fieldbackground=PANEL,
        bordercolor=BORDER,
        borderwidth=0,
        rowheight=int(26 * dpi_scale),
        font=("Segoe UI", 9),
    )
    style.configure(
        "Freq.Treeview.Heading",
        background=TILE,
        foreground=MUTED,
        relief="flat",
        borderwidth=0,
        font=("Segoe UI", 8, "bold"),
        padding=(8, 6),
    )
    style.map(
        "Freq.Treeview",
        background=[("selected", ROW_SEL)],
        foreground=[("selected", SKY_SOFT)],
    )
    style.map(
        "Freq.Treeview.Heading",
        background=[("active", BTN_HOVER)],
        foreground=[("active", TEXT)],
    )

    active_tab = tk.StringVar(value="freq")
    sync_subtab = tk.StringVar(value="archives")
    pinned = tk.BooleanVar(value=False)
    logs_open = tk.BooleanVar(value=False)
    skip_launch_var = tk.BooleanVar(value=False)
    watch_dir_var = tk.StringVar(value=os.path.join(os.path.expanduser("~"), "Downloads"))
    repo_dir_var = tk.StringVar(value=os.path.join(os.path.expanduser("~"), "freq-repo"))

    rendered_log_count = 0
    last_server_snapshot = None
    toast_after_id = None
    online_since = None
    last_power_mode = None
    sync_running = False
    stats_loading = False
    archive_rows_map: dict[str, str] = {}

    def add_hover(btn: tk.Button, normal_bg: str, hover_bg: str, normal_fg: str = TEXT, hover_fg: str = TEXT):
        btn.bind("<Enter>", lambda _e: btn.config(bg=hover_bg, fg=hover_fg) if btn["state"] != "disabled" else None)
        btn.bind("<Leave>", lambda _e: btn.config(bg=normal_bg, fg=normal_fg) if btn["state"] != "disabled" else None)

    def attach_tooltip(widget, text: str, include_children: bool = True):
        state_tt = {"win": None, "after": None}

        def _hide(_e=None):
            if state_tt["after"]:
                try:
                    root.after_cancel(state_tt["after"])
                except Exception:
                    pass
                state_tt["after"] = None
            if state_tt["win"]:
                try:
                    state_tt["win"].destroy()
                except Exception:
                    pass
                state_tt["win"] = None

        def _show():
            state_tt["after"] = None
            if state_tt["win"]:
                return
            tw = tk.Toplevel(root)
            tw.wm_overrideredirect(True)
            tw.attributes("-topmost", True)
            tw.configure(bg=SKY)
            lbl = tk.Label(
                tw, text=text, bg="#182132", fg=TEXT,
                font=("Segoe UI", 8), justify="left",
                wraplength=int(260 * dpi_scale), padx=9, pady=6
            )
            lbl.pack(padx=1, pady=1)
            tw.update_idletasks()
            x = root.winfo_pointerx() + int(12 * dpi_scale)
            y = root.winfo_pointery() + int(16 * dpi_scale)
            sw, sh = root.winfo_screenwidth(), root.winfo_screenheight()
            w, h = tw.winfo_reqwidth(), tw.winfo_reqheight()
            if x + w > sw - 12:
                x = max(12, root.winfo_pointerx() - w - int(10 * dpi_scale))
            if y + h > sh - 12:
                y = max(12, root.winfo_pointery() - h - int(10 * dpi_scale))
            tw.wm_geometry(f"+{x}+{y}")
            state_tt["win"] = tw

        def _enter(_e=None):
            if state_tt["after"]:
                try:
                    root.after_cancel(state_tt["after"])
                except Exception:
                    pass
            state_tt["after"] = root.after(350, _show)

        def _bind_all(w):
            w.bind("<Enter>", _enter, add="+")
            w.bind("<Leave>", _hide, add="+")
            w.bind("<ButtonPress>", _hide, add="+")
            if include_children:
                for ch in w.winfo_children():
                    _bind_all(ch)

        _bind_all(widget)

    def apply_brand_icon(path: str | None = None):
        icon_path = path or _find_brand_icon_path()
        if not icon_path:
            return False
        icon_px = int(38 * dpi_scale)
        badge_photo = _make_rounded_icon(icon_path, size=icon_px, radius=int(10 * dpi_scale))
        win_photo = _make_rounded_icon(icon_path, size=64, radius=14)
        if badge_photo:
            root._badge_img = badge_photo
            brand_lbl.config(
                image=badge_photo, text="", width=icon_px, height=icon_px,
                bg=CARD, bd=0, highlightthickness=0
            )
        if win_photo:
            root._win_img = win_photo
            try:
                root.iconphoto(True, win_photo)
            except Exception:
                pass
        ico_file = os.path.join(BASE_DIR, "freq_icon.ico")
        if os.path.exists(ico_file):
            try:
                root.iconbitmap(default=ico_file)
            except Exception:
                pass
        return bool(badge_photo)

    def pick_brand_icon(_event=None):
        chosen = filedialog.askopenfilename(
            title="Select FREQ Icon",
            filetypes=[("Image Files", "*.png *.jpg *.jpeg *.webp"), ("All Files", "*.*")],
        )
        if not chosen:
            return
        try:
            dest = os.path.join(BASE_DIR, "freq_icon.png")
            if Image:
                img_src = Image.open(chosen).convert("RGBA")
                img_src.save(dest, "PNG")
                img_src.save(os.path.join(BASE_DIR, "freq_icon.ico"), format="ICO", sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])
            else:
                shutil.copy2(chosen, dest)
            if apply_brand_icon(dest):
                show_toast("Icon Updated", "Saved FREQ icon to Command Center.", "ok")
        except Exception as e:
            show_toast("Icon Error", str(e)[:120], "err")

    def toggle_pin():
        pinned.set(not pinned.get())
        root.attributes("-topmost", pinned.get())
        if pinned.get():
            pin_btn.config(text="Pinned", bg=SKY_DARK, fg=SKY, highlightbackground=BORDER_SEL)
        else:
            pin_btn.config(text="Pin", bg=BTN, fg=MUTED, highlightbackground=BORDER)

    def switch_tab(tab_name: str):
        active_tab.set(tab_name)
        for v in (freq_view, bot_view, sync_view):
            v.pack_forget()
        for b in (tab_freq_btn, tab_bot_btn, tab_sync_btn):
            b.config(bg=PANEL, fg=MUTED, highlightbackground=BORDER)

        if tab_name == "freq":
            freq_view.pack(fill="both", expand=True)
            tab_freq_btn.config(bg=SKY_DARK, fg=SKY, highlightbackground=BORDER_SEL)
        elif tab_name == "bot":
            bot_view.pack(fill="both", expand=True)
            tab_bot_btn.config(bg=SKY_DARK, fg=SKY, highlightbackground=BORDER_SEL)
        else:
            sync_view.pack(fill="both", expand=True)
            tab_sync_btn.config(bg=SKY_DARK, fg=SKY, highlightbackground=BORDER_SEL)
            refresh_sync_hub()

    def toggle_logs():
        logs_open.set(not logs_open.get())
        if logs_open.get():
            log_frame.pack(fill="both", expand=True, pady=(10, 0))
            logs_btn.config(text="Hide Logs", bg=BTN_HOVER, fg=SKY)
        else:
            log_frame.pack_forget()
            logs_btn.config(text="Logs", bg=BTN, fg=TEXT)

    def toggle_power():
        with state_lock:
            is_off = state["off_air"]
            is_busy = state["transitioning"]
        if is_busy:
            return
        if is_off:
            go_on_air()
        else:
            go_off_air()

    def select_server(gid: int):
        set_state(selected_guild_id=gid)

    def copy_logs():
        with state_lock:
            text = "\n".join(line for line, _ in log_buffer)
        root.clipboard_clear()
        root.clipboard_append(text)
        show_toast("Logs Copied", "System logs copied to clipboard.", "ok")

    def clear_logs():
        nonlocal rendered_log_count
        with state_lock:
            log_buffer.clear()
        rendered_log_count = 0
        log_text.config(state="normal")
        log_text.delete("1.0", "end")
        log_text.config(state="disabled")

    # Outer frame with 2px sky-blue top accent bar
    card_shell = tk.Frame(root, bg=CARD, highlightbackground=BORDER, highlightthickness=1)
    card_shell.pack(fill="both", expand=True, padx=12, pady=12)

    accent_top = tk.Frame(card_shell, bg=SKY, height=2)
    accent_top.pack(fill="x")

    container = tk.Frame(card_shell, bg=CARD, padx=14, pady=13)
    container.pack(fill="both", expand=True)

    # Header bar
    top = tk.Frame(container, bg=CARD)
    top.pack(fill="x")

    brand_lbl = tk.Label(
        top, text="F", bg=SKY_DARK, fg=SKY,
        font=("Segoe UI", 14, "bold"), width=3, height=1,
        bd=0, highlightthickness=0, cursor="hand2"
    )
    brand_lbl.pack(side="left", padx=(0, 11))
    brand_lbl.bind("<Button-1>", pick_brand_icon)

    title_col = tk.Frame(top, bg=CARD)
    title_col.pack(side="left", fill="x", expand=True)

    status_row = tk.Frame(title_col, bg=CARD)
    status_row.pack(fill="x")

    dot_canvas = tk.Canvas(status_row, width=10, height=10, bg=CARD, highlightthickness=0)
    dot_canvas.pack(side="left", padx=(0, 6), pady=(2, 0))
    dot = dot_canvas.create_oval(1, 1, 9, 9, fill=AMBER, outline="")

    status_lbl = tk.Label(status_row, text="Bringing Online...", fg=TEXT, bg=CARD, font=("Segoe UI", 11, "bold"), anchor="w")
    status_lbl.pack(side="left", fill="x", expand=True)

    sub_lbl = tk.Label(title_col, text="FREQ COMMAND CENTER", fg=DIM, bg=CARD, font=("Segoe UI", 8, "bold"), anchor="w")
    sub_lbl.pack(fill="x", pady=(1, 0))

    pin_btn = tk.Button(
        top, text="Pin", command=toggle_pin, bg=BTN, fg=MUTED,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=10, pady=4, cursor="hand2"
    )
    pin_btn.pack(side="right", padx=(6, 0))

    # 3-Tab Switcher (FREQ | FREQBot | FREQ Sync)
    tab_bar = tk.Frame(container, bg=CARD)
    tab_bar.pack(fill="x", pady=(11, 10))
    tab_bar.columnconfigure((0, 1, 2), weight=1, uniform="tabs")

    tab_freq_btn = tk.Button(
        tab_bar, text="FREQ", command=lambda: switch_tab("freq"),
        bg=SKY_DARK, fg=SKY, activebackground=SKY_DARK, activeforeground=SKY,
        relief="flat", bd=0, highlightbackground=BORDER_SEL, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), pady=6, cursor="hand2"
    )
    tab_freq_btn.grid(row=0, column=0, sticky="nsew", padx=(0, 4))

    tab_bot_btn = tk.Button(
        tab_bar, text="FREQBot", command=lambda: switch_tab("bot"),
        bg=PANEL, fg=MUTED, activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), pady=6, cursor="hand2"
    )
    tab_bot_btn.grid(row=0, column=1, sticky="nsew", padx=(4, 4))

    tab_sync_btn = tk.Button(
        tab_bar, text="FREQ Sync", command=lambda: switch_tab("sync"),
        bg=PANEL, fg=MUTED, activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), pady=6, cursor="hand2"
    )
    tab_sync_btn.grid(row=0, column=2, sticky="nsew", padx=(4, 0))

    # ==========================================================
    # TAB 0 (LEFTMOST): FREQ Media Platform GitHub Analytics
    # ==========================================================
    freq_view = tk.Frame(container, bg=CARD)
    freq_view.pack(fill="both", expand=True)

    f_stats_primary = tk.Frame(freq_view, bg=CARD)
    f_stats_primary.pack(fill="x", pady=(0, 8))
    f_stats_primary.columnconfigure((0, 1, 2, 3), weight=1, uniform="fstat1")

    def make_freq_tile(parent, col_idx: int, label_txt: str, init_val: str, padx: tuple[int, int], tip: str = ""):
        tile = tk.Frame(parent, bg=TILE, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=8)
        tile.grid(row=0, column=col_idx, sticky="nsew", padx=padx)
        val_row = tk.Frame(tile, bg=TILE)
        val_row.pack(fill="x")
        c = tk.Canvas(val_row, width=8, height=8, bg=TILE, highlightthickness=0)
        c.pack(side="left", padx=(0, 6), pady=(2, 0))
        d = c.create_oval(1, 1, 7, 7, fill=DIM, outline="")
        val = tk.Label(val_row, text=init_val, fg=TEXT, bg=TILE, font=("Segoe UI", 11, "bold"), anchor="w")
        val.pack(side="left", fill="x", expand=True)
        tk.Label(tile, text=label_txt, fg=DIM, bg=TILE, font=("Segoe UI", 8, "bold"), anchor="w").pack(fill="x", pady=(2, 0))
        if tip:
            attach_tooltip(tile, tip)
        return val, c, d

    f_dl_v, f_dl_c, f_dl_d = make_freq_tile(
        f_stats_primary, 0, "TOTAL DOWNLOADS", "\u2014", (0, 4),
        "Combined download count across all release assets (e.g., freq.exe, installers) published on GitHub."
    )
    f_rel_v, f_rel_c, f_rel_d = make_freq_tile(
        f_stats_primary, 1, "VERSION UPDATES", "\u2014", (2, 2),
        "Total number of versioned GitHub Releases published for FREQ over time."
    )
    f_lat_v, f_lat_c, f_lat_d = make_freq_tile(
        f_stats_primary, 2, "LATEST RELEASE", "\u2014", (2, 2),
        "Most recent release tag published on supermassive1/FREQ."
    )
    f_view_v, f_view_c, f_view_d = make_freq_tile(
        f_stats_primary, 3, "14D REPO VIEWS", "\u2014", (4, 0),
        "Total repository page views over the last 14 days. The '(Xu)' number shows unique visitors."
    )

    f_stats_sec = tk.Frame(freq_view, bg=CARD)
    f_stats_sec.pack(fill="x", pady=(0, 10))
    f_stats_sec.columnconfigure((0, 1, 2, 3), weight=1, uniform="fstat2")

    def make_mini_tile(parent, col_idx: int, label_txt: str, init_val: str, padx: tuple[int, int], tip: str = ""):
        tile = tk.Frame(parent, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=6)
        tile.grid(row=0, column=col_idx, sticky="nsew", padx=padx)
        tk.Label(tile, text=label_txt, fg=DIM, bg=PANEL, font=("Segoe UI", 7, "bold"), anchor="w").pack(side="left")
        val = tk.Label(tile, text=init_val, fg=TEXT, bg=PANEL, font=("Segoe UI", 9, "bold"), anchor="e")
        val.pack(side="right")
        if tip:
            attach_tooltip(tile, tip)
        return val

    f_stars_v = make_mini_tile(f_stats_sec, 0, "STARS", "\u2014", (0, 4), "Total GitHub stars on supermassive1/FREQ.")
    f_forks_v = make_mini_tile(f_stats_sec, 1, "FORKS", "\u2014", (2, 2), "Total public forks of the FREQ repository.")
    f_clones_v = make_mini_tile(f_stats_sec, 2, "14D CLONES", "\u2014", (2, 2), "Git clones in the last 14 days, with unique cloners shown in parentheses.")
    f_commits_v = make_mini_tile(f_stats_sec, 3, "COMMITS", "\u2014", (4, 0), "Total Git commit count on the current branch in your local freq-repo.")

    rel_tbl_hdr = tk.Frame(freq_view, bg=CARD)
    rel_tbl_hdr.pack(fill="x", pady=(0, 5))
    tk.Label(rel_tbl_hdr, text="RELEASE HISTORY & DOWNLOADS", fg=MUTED, bg=CARD, font=("Segoe UI", 8, "bold")).pack(side="left")
    f_avg_lbl = tk.Label(rel_tbl_hdr, text=FREQ_SLUG, fg=DIM, bg=CARD, font=("Segoe UI", 8))
    f_avg_lbl.pack(side="right")

    f_tbl_wrap = tk.Frame(freq_view, bg=PANEL, highlightbackground=BORDER, highlightthickness=1)
    f_tbl_wrap.pack(fill="both", expand=True, pady=(0, 10))

    f_cols = ("version", "published", "downloads", "assets", "top_asset")
    f_tree = ttk.Treeview(f_tbl_wrap, columns=f_cols, show="headings", style="Freq.Treeview", selectmode="browse")
    f_tree.heading("version", text="Version", anchor="w")
    f_tree.heading("published", text="Published", anchor="w")
    f_tree.heading("downloads", text="Downloads", anchor="w")
    f_tree.heading("assets", text="Assets", anchor="w")
    f_tree.heading("top_asset", text="Release Notes", anchor="w")

    f_tree.column("version", width=int(105 * dpi_scale), anchor="w")
    f_tree.column("published", width=int(155 * dpi_scale), anchor="w")
    f_tree.column("downloads", width=int(95 * dpi_scale), anchor="w")
    f_tree.column("assets", width=int(75 * dpi_scale), anchor="w")
    f_tree.column("top_asset", width=int(360 * dpi_scale), anchor="w")

    f_tree.tag_configure("latest", foreground=SKY_SOFT)
    f_tree.tag_configure("normal", foreground=TEXT)

    f_scroll = tk.Scrollbar(f_tbl_wrap, orient="vertical", command=f_tree.yview)
    f_tree.configure(yscrollcommand=f_scroll.set)
    f_tree.pack(side="left", fill="both", expand=True)
    f_scroll.pack(side="right", fill="y")

    release_notes_map: dict[str, dict] = {}
    notes_popup_ref = {"win": None}

    def open_release_notes_popup(tag: str):
        info = release_notes_map.get(tag)
        if not info:
            return
        win = notes_popup_ref.get("win")
        if win is not None and win.winfo_exists():
            try:
                win.destroy()
            except Exception:
                pass
        win = tk.Toplevel(root)
        notes_popup_ref["win"] = win
        win.title(f"FREQ {info['tag']} — Release Notes")
        win.configure(bg=CARD)
        w_px = int(560 * dpi_scale)
        h_px = int(400 * dpi_scale)
        rx = root.winfo_rootx() + max(24, (root.winfo_width() - w_px) // 2)
        ry = root.winfo_rooty() + max(24, (root.winfo_height() - h_px) // 2)
        win.geometry(f"{w_px}x{h_px}+{rx}+{ry}")
        win.minsize(int(440 * dpi_scale), int(300 * dpi_scale))
        win.transient(root)

        wrap = tk.Frame(win, bg=CARD, padx=14, pady=12)
        wrap.pack(fill="both", expand=True)

        hdr = tk.Frame(wrap, bg=CARD)
        hdr.pack(fill="x", pady=(0, 8))
        tk.Label(hdr, text=f"FREQ {info['tag']}", fg=SKY_SOFT, bg=CARD, font=("Segoe UI", 12, "bold")).pack(side="left")
        meta_txt = f"Published {info['published']}  \u2022  {info['downloads']} downloads  \u2022  {info['assets']} assets"
        tk.Label(hdr, text=meta_txt, fg=MUTED, bg=CARD, font=("Segoe UI", 8)).pack(side="right", pady=(4, 0))

        body_box = tk.Frame(wrap, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=8, pady=8)
        body_box.pack(fill="both", expand=True, pady=(0, 10))
        txt = tk.Text(
            body_box, bg=PANEL, fg=TEXT, font=("Segoe UI", 9),
            relief="flat", highlightthickness=0, wrap="word", padx=6, pady=4
        )
        sb = tk.Scrollbar(body_box, orient="vertical", command=txt.yview)
        txt.configure(yscrollcommand=sb.set)
        txt.pack(side="left", fill="both", expand=True)
        sb.pack(side="right", fill="y")
        txt.insert("1.0", info["full_notes"])
        txt.config(state="disabled")

        foot = tk.Frame(wrap, bg=CARD)
        foot.pack(fill="x")
        close_btn = tk.Button(
            foot, text="Close", command=win.destroy,
            bg=BTN, fg=TEXT, activebackground=BTN_HOVER, activeforeground=TEXT,
            relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
            font=("Segoe UI", 8, "bold"), padx=12, pady=5, cursor="hand2"
        )
        close_btn.pack(side="right")
        add_hover(close_btn, BTN, BTN_HOVER)

        gh_btn = tk.Button(
            foot, text="Open on GitHub", command=lambda u=info["url"]: webbrowser.open(u),
            bg=SKY, fg="#071018", activebackground=SKY_SOFT, activeforeground="#071018",
            relief="flat", bd=0, highlightbackground=SKY_SOFT, highlightthickness=1,
            font=("Segoe UI", 8, "bold"), padx=12, pady=5, cursor="hand2"
        )
        gh_btn.pack(side="right", padx=(0, 8))
        add_hover(gh_btn, SKY, SKY_SOFT, "#071018", "#071018")

        win.bind("<Escape>", lambda _e: win.destroy())
        win.lift()
        win.focus_force()

    def _on_f_tree_click(event):
        row_id = f_tree.identify_row(event.y)
        if not row_id:
            return
        vals = f_tree.item(row_id, "values")
        if vals and vals[0]:
            open_release_notes_popup(str(vals[0]))

    f_tree.bind("<ButtonRelease-1>", _on_f_tree_click)

    f_bottom = tk.Frame(freq_view, bg=CARD)
    f_bottom.pack(fill="x")

    f_meta_lbl = tk.Label(f_bottom, text=f"Loading {FREQ_SLUG} telemetry...", fg=MUTED, bg=CARD, font=("Segoe UI", 8), anchor="w")
    f_meta_lbl.pack(side="left", fill="x", expand=True)

    def _gh_api_json(endpoint: str):
        try:
            res = subprocess.run(
                ["gh", "api", endpoint],
                capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=15, creationflags=NO_WIN
            )
            if res.returncode == 0 and res.stdout.strip():
                return json.loads(res.stdout)
        except Exception:
            pass
        return None

    def refresh_freq_stats():
        nonlocal stats_loading
        if stats_loading:
            return
        stats_loading = True
        f_ref_btn.config(text="Refreshing...", state="disabled", bg=BTN, fg=MUTED)
        f_meta_lbl.config(text=f"Fetching live GitHub stats for {FREQ_SLUG}...")

        def _worker():
            nonlocal stats_loading
            try:
                repo = _gh_api_json(f"repos/{FREQ_SLUG}") or {}
                releases = _gh_api_json(f"repos/{FREQ_SLUG}/releases?per_page=100")
                if not isinstance(releases, list):
                    releases = []
                views = _gh_api_json(f"repos/{FREQ_SLUG}/traffic/views") or {}
                clones = _gh_api_json(f"repos/{FREQ_SLUG}/traffic/clones") or {}

                total_commits = "\u2014"
                r_dir = repo_dir_var.get().strip()
                if os.path.isdir(os.path.join(r_dir, ".git")):
                    try:
                        cr = subprocess.run(
                            ["git", "rev-list", "--count", "HEAD"],
                            cwd=r_dir, capture_output=True, text=True, timeout=5, creationflags=NO_WIN
                        )
                        if cr.returncode == 0 and cr.stdout.strip().isdigit():
                            total_commits = f"{int(cr.stdout.strip()):,}"
                    except Exception:
                        pass

                total_dl = 0
                rows = []
                known_notes = {
                    "v0.4.85": (
                        "Zero-AI Music Gate: hard-blocked AI-generated tracks, synthetic bands, and AI covers across search, radio, and playback.",
                        "Zero-AI Music Gate (Human-Only Audio)\n\n"
                        "• Added a central is_ai_generated_music() filter in src-tauri/src/api.rs blocking Suno, Udio, Riffusion, Boomy, AI covers, and synthetic artist personas.\n"
                        "• Enforced the gate across zero-quota search, genre-coherent radio/recommendations, and playback track resolution.\n"
                        "• Ensures FREQ only recommends and streams genuine, human-composed music."
                    ),
                    "v0.4.84": (
                        "Hard-blocked reaction/review videos & prioritized Topic album tracks with strict duration matching.",
                        "Strict Album-Version Resolution\n\n"
                        "• Added hard rejection for reaction videos, song/album reviews, Patreon requests, breakdowns, teasers, and covers in resolve_video_id_for_track().\n"
                        "• Prioritized YouTube auto-generated Topic channels before general search.\n"
                        "• Enforced a tight duration window (±20% / ±25s) against verified track lengths so full album versions play."
                    ),
                    "v0.4.83": (
                        "Duration-verified YouTube track resolution so full album versions play instead of short clips or teasers.",
                        "Duration-Verified Playback Resolution\n\n"
                        "• Implemented resolve_video_id_for_track() using zero-quota candidate scoring against expected track duration.\n"
                        "• Wired duration_sec from Discography & collection tracks into select_track_internal() in main.rs.\n"
                        "• Eliminated short teaser/preview mismatches when starting tracks from album views."
                    ),
                    "v0.4.82": (
                        "Code audit cleanup: fixed player.rs iterator hang risk and resolved 31 Rust Clippy lints.",
                        "Codebase Audit & Stability Pass\n\n"
                        "• Fixed potential infinite-loop hang risk in src-tauri/src/player.rs (reader.lines().flatten() -> map_while(Result::ok)).\n"
                        "• Applied 31 Rust Clippy optimizations across api.rs, storage.rs, importer.rs, updater.rs, and main.rs.\n"
                        "• Verified zero unsafe unwrap() calls on network or user input."
                    ),
                    "v0.4.81": (
                        "Discography-style Now Playing tracklist, instant Settings theme switching, and compact Top 50 Library artists.",
                        "UI Polish & Speed Improvements\n\n"
                        "• Redesigned Now Playing with a numbered album tracklist, durations, and active-track highlight.\n"
                        "• Eliminated 1–1.5s Settings theme-switch lag via optimistic immediate DOM updates.\n"
                        "• Expanded Library -> Your Artists from Top 5 to a compact Top 50 grid."
                    ),
                    "v0.4.80": (
                        "Discography playback sync fixes and Library artist/playlist layout refinements.",
                        "Discography & Library Refinements\n\n"
                        "• Improved track metadata syncing between Artist Discography views and the active playback queue.\n"
                        "• Refined Library shelf spacing and artist card presentation."
                    ),
                }

                def _clean_md(text: str) -> str:
                    t = (text or "").replace("\u00e2\u20ac\u201d", "\u2014").replace("\u00e2\u20ac\u201c", "\u2013").replace("\u00e2\u20ac\u00a2", "\u2022").replace("\u00e2\u20ac\u2122", "'")
                    t = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", t)
                    t = t.replace("**", "").replace("__", "").replace("`", "")
                    return t

                notes_snapshot = {}
                for idx_r, rel in enumerate(releases):
                    tag = rel.get("tag_name") or rel.get("name") or "\u2014"
                    pub_raw = (rel.get("published_at") or rel.get("created_at") or "")[:19].replace("T", " ")
                    assets = rel.get("assets") or []
                    rel_dl = sum(int(a.get("download_count") or 0) for a in assets)
                    total_dl += rel_dl

                    raw_body = _clean_md((rel.get("body") or "").strip())
                    tag_low = tag.lower()
                    is_stale_fallback = (
                        "all notable feature updates" in raw_body.lower()
                        and tag_low not in raw_body.lower()
                    )

                    if tag_low in known_notes and (is_stale_fallback or not raw_body):
                        summary, full_notes = known_notes[tag_low]
                    elif is_stale_fallback or not raw_body:
                        summary = f"FREQ {tag} Windows release build, bug fixes, and stability improvements."
                        full_notes = f"FREQ {tag}\n\n• Automated Windows release build and stability updates."
                    else:
                        cleaned_lines = []
                        for ln in raw_body.splitlines():
                            s = re.sub(r"^\s*([#>*\-•]+\s*)+", "", ln).strip()
                            low = s.lower()
                            if not s or low.startswith(("sha256", "full changelog", "checksum", "automated", "freq release notes")):
                                continue
                            s = re.sub(r"^\[?v?\d+\.\d+\.\d+\]?\s*[\u2014\u2013\-]\s*\d{4}-\d{2}-\d{2}\s*", "", s).strip()
                            if s:
                                cleaned_lines.append(s)
                        if cleaned_lines:
                            summary = cleaned_lines[0]
                            if len(summary) < 65 and len(cleaned_lines) > 1:
                                summary = f"{summary} — {cleaned_lines[1]}"
                            full_notes = "\n".join(
                                (f"• {c}" if i > 0 else c + "\n") for i, c in enumerate(cleaned_lines)
                            )
                        else:
                            summary = f"FREQ {tag} Windows release build & stability updates."
                            full_notes = summary

                    if len(summary) > 155:
                        summary = summary[:152].rstrip(" ,;:-") + "..."

                    notes_snapshot[tag] = {
                        "tag": tag,
                        "published": pub_raw or "\u2014",
                        "downloads": f"{rel_dl:,}",
                        "assets": str(len(assets)),
                        "summary": summary,
                        "full_notes": full_notes,
                        "url": rel.get("html_url") or f"https://github.com/{FREQ_SLUG}/releases/tag/{tag}",
                    }
                    rows.append((tag, pub_raw or "\u2014", f"{rel_dl:,}", str(len(assets)), summary, idx_r == 0))
                rel_count = len(releases)
                latest_tag = rows[0][0] if rows else "None"
                stars = repo.get("stargazers_count")
                forks = repo.get("forks_count")
                size_kb = repo.get("size")
                pushed = (repo.get("pushed_at") or "")[:10]
                v_cnt = views.get("count")
                v_uniq = views.get("uniques")
                c_cnt = clones.get("count")
                c_uniq = clones.get("uniques")

                def _apply():
                    f_dl_v.config(text=f"{total_dl:,}", fg=SKY if total_dl > 0 else TEXT)
                    f_dl_c.itemconfig(f_dl_d, fill=SKY if total_dl > 0 else DIM)

                    f_rel_v.config(text=f"{rel_count:,}", fg=TEXT)
                    f_rel_c.itemconfig(f_rel_d, fill=GREEN if rel_count > 0 else DIM)

                    f_lat_v.config(text=latest_tag, fg=SKY_SOFT if latest_tag != "None" else MUTED)
                    f_lat_c.itemconfig(f_lat_d, fill=SKY if latest_tag != "None" else DIM)

                    if v_cnt is not None:
                        f_view_v.config(text=f"{v_cnt:,} ({v_uniq or 0}u)", fg=TEXT)
                        f_view_c.itemconfig(f_view_d, fill=GREEN if v_cnt > 0 else DIM)
                    else:
                        f_view_v.config(text="N/A", fg=MUTED)
                        f_view_c.itemconfig(f_view_d, fill=DIM)

                    f_stars_v.config(text=f"{stars:,}" if stars is not None else "\u2014", fg=AMBER if (stars or 0) > 0 else TEXT)
                    f_forks_v.config(text=f"{forks:,}" if forks is not None else "\u2014")
                    f_clones_v.config(text=f"{c_cnt:,} ({c_uniq or 0}u)" if c_cnt is not None else "N/A")
                    f_commits_v.config(text=total_commits)

                    avg_dl = round(total_dl / rel_count, 1) if rel_count else 0.0
                    f_avg_lbl.config(text=f"{FREQ_SLUG}  \u2022  Avg {avg_dl} downloads/release")

                    release_notes_map.clear()
                    release_notes_map.update(notes_snapshot)
                    for item in f_tree.get_children():
                        f_tree.delete(item)
                    for tag, pub, dl_s, ac_s, top_t, is_lat in rows:
                        f_tree.insert("", "end", values=(tag, pub, dl_s, ac_s, top_t), tags=("latest" if is_lat else "normal",))

                    sz_mb = f"{round(size_kb / 1024, 1)} MB" if size_kb is not None else "\u2014"
                    p_txt = f"Last push {pushed}" if pushed else "GitHub synced"
                    f_meta_lbl.config(text=f"{FREQ_SLUG}  \u2022  {p_txt}  \u2022  Repo {sz_mb}")

                root.after(0, _apply)
            finally:
                stats_loading = False
                root.after(0, lambda: f_ref_btn.config(text="Refresh Stats", state="normal", bg=SKY, fg="#071018"))

        threading.Thread(target=_worker, daemon=True).start()

    f_gh_btn = tk.Button(
        f_bottom, text="Open GitHub", command=lambda: webbrowser.open(f"https://github.com/{FREQ_SLUG}"),
        bg=BTN, fg=TEXT, activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 8, "bold"), padx=11, pady=6, cursor="hand2"
    )
    f_gh_btn.pack(side="right", padx=(6, 0))
    add_hover(f_gh_btn, BTN, BTN_HOVER)

    f_rel_btn = tk.Button(
        f_bottom, text="Releases", command=lambda: webbrowser.open(f"https://github.com/{FREQ_SLUG}/releases"),
        bg=BTN, fg=TEXT, activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 8, "bold"), padx=11, pady=6, cursor="hand2"
    )
    f_rel_btn.pack(side="right", padx=(6, 0))
    add_hover(f_rel_btn, BTN, BTN_HOVER)

    f_ref_btn = tk.Button(
        f_bottom, text="Refresh Stats", command=refresh_freq_stats,
        bg=SKY, fg="#071018", activebackground=SKY_SOFT, activeforeground="#071018",
        relief="flat", bd=0, highlightbackground=SKY_SOFT, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=14, pady=6, cursor="hand2"
    )
    f_ref_btn.pack(side="right")
    add_hover(f_ref_btn, SKY, SKY_SOFT, "#071018", "#071018")
    attach_tooltip(rel_tbl_hdr, "Per-version breakdown of every published FREQ release, its asset count, and most downloaded file.")
    attach_tooltip(f_gh_btn, "Open supermassive1/FREQ in your default web browser.", include_children=False)
    attach_tooltip(f_rel_btn, "Open the GitHub Releases page for FREQ.", include_children=False)
    attach_tooltip(f_ref_btn, "Fetch the latest download counts, traffic, and release history from GitHub.", include_children=False)

    # ==========================================================
    # TAB 1: FREQBot View (unchanged functionality)
    # ==========================================================
    bot_view = tk.Frame(container, bg=CARD)

    stats_strip = tk.Frame(bot_view, bg=CARD)
    stats_strip.pack(fill="x", pady=(0, 12))
    stats_strip.columnconfigure((0, 1, 2, 3), weight=1, uniform="stat")

    def make_stat_tile(col_idx: int, label_txt: str, init_val: str, padx: tuple[int, int]):
        tile = tk.Frame(stats_strip, bg=TILE, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=8)
        tile.grid(row=0, column=col_idx, sticky="nsew", padx=padx)
        val_row = tk.Frame(tile, bg=TILE)
        val_row.pack(fill="x")
        c = tk.Canvas(val_row, width=8, height=8, bg=TILE, highlightthickness=0)
        c.pack(side="left", padx=(0, 6), pady=(2, 0))
        d = c.create_oval(1, 1, 7, 7, fill=DIM, outline="")
        val = tk.Label(val_row, text=init_val, fg=TEXT, bg=TILE, font=("Segoe UI", 11, "bold"), anchor="w")
        val.pack(side="left", fill="x", expand=True)
        tk.Label(tile, text=label_txt, fg=DIM, bg=TILE, font=("Segoe UI", 8, "bold"), anchor="w").pack(fill="x", pady=(2, 0))
        return val, c, d

    stat_servers_lbl, stat_srv_c, stat_srv_d = make_stat_tile(0, "SERVERS", "0", (0, 4))
    stat_active_lbl, stat_act_c, stat_act_d = make_stat_tile(1, "ACTIVE", "0", (2, 2))
    stat_listeners_lbl, stat_lst_c, stat_lst_d = make_stat_tile(2, "LISTENING", "0", (2, 2))
    stat_bridge_lbl, stat_br_c, stat_br_d = make_stat_tile(3, "BRIDGE", "Waiting", (4, 0))

    srv_hdr = tk.Frame(bot_view, bg=CARD)
    srv_hdr.pack(fill="x", pady=(0, 5))
    tk.Label(srv_hdr, text="CONNECTED SERVERS", fg=MUTED, bg=CARD, font=("Segoe UI", 8, "bold")).pack(side="left")
    tk.Label(srv_hdr, text="Click server to target", fg=DIM, bg=CARD, font=("Segoe UI", 8)).pack(side="right")

    srv_outer = tk.Frame(bot_view, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, height=int(240 * dpi_scale))
    srv_outer.pack(fill="both", expand=True, pady=(0, 12))
    srv_outer.pack_propagate(False)

    srv_canvas = tk.Canvas(srv_outer, bg=PANEL, highlightthickness=0)
    srv_scroll = tk.Scrollbar(srv_outer, orient="vertical", command=srv_canvas.yview)
    srv_list_frame = tk.Frame(srv_canvas, bg=PANEL)

    srv_list_frame.bind("<Configure>", lambda _e: srv_canvas.configure(scrollregion=srv_canvas.bbox("all")))
    srv_window = srv_canvas.create_window((0, 0), window=srv_list_frame, anchor="nw")
    srv_canvas.bind("<Configure>", lambda e: srv_canvas.itemconfig(srv_window, width=e.width))
    srv_canvas.configure(yscrollcommand=srv_scroll.set)
    srv_canvas.pack(side="left", fill="both", expand=True)

    def _on_mousewheel(event):
        if len(sessions) > 3:
            srv_canvas.yview_scroll(int(-1 * (event.delta / 120)), "units")

    srv_canvas.bind("<Enter>", lambda _e: srv_canvas.bind_all("<MouseWheel>", _on_mousewheel))
    srv_canvas.bind("<Leave>", lambda _e: srv_canvas.unbind_all("<MouseWheel>"))

    bottom = tk.Frame(bot_view, bg=CARD)
    bottom.pack(fill="x")

    stop_btn = tk.Button(
        bottom, text="Stop Selected", command=stop_selected_playback, bg=BTN, fg=TEXT,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=12, pady=6, cursor="hand2"
    )
    stop_btn.pack(side="left")
    add_hover(stop_btn, BTN, BTN_HOVER)

    logs_btn = tk.Button(
        bottom, text="Logs", command=toggle_logs, bg=BTN, fg=TEXT,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=14, pady=6, cursor="hand2"
    )
    logs_btn.pack(side="left", padx=(8, 0))
    logs_btn.bind("<Enter>", lambda _e: logs_btn.config(bg=BTN_HOVER))
    logs_btn.bind("<Leave>", lambda _e: logs_btn.config(bg=BTN_HOVER if logs_open.get() else BTN))

    power_btn = tk.Button(
        bottom, text="Take Offline", command=toggle_power,
        bg=RED_BG, fg="#fca5a5",
        activebackground=RED_HOVER, activeforeground="#ffffff",
        relief="flat", bd=0, highlightbackground=RED_BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=14, pady=6, cursor="hand2"
    )
    power_btn.pack(side="right")

    def _power_enter(_e):
        if power_btn["state"] == "disabled":
            return
        with state_lock:
            is_off = state["off_air"]
        power_btn.config(bg=SKY_SOFT if is_off else RED_HOVER, fg="#071018" if is_off else "#ffffff")

    def _power_leave(_e):
        if power_btn["state"] == "disabled":
            return
        with state_lock:
            is_off = state["off_air"]
        power_btn.config(bg=SKY if is_off else RED_BG, fg="#071018" if is_off else "#fca5a5")

    power_btn.bind("<Enter>", _power_enter)
    power_btn.bind("<Leave>", _power_leave)

    log_frame = tk.Frame(bot_view, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=8)
    log_hdr = tk.Frame(log_frame, bg=PANEL)
    log_hdr.pack(fill="x", pady=(0, 6))
    tk.Label(log_hdr, text="SYSTEM LOGS  \u2022  per-server in #freq-bot-logs", fg=MUTED, bg=PANEL, font=("Segoe UI", 8, "bold")).pack(side="left")

    clr_btn = tk.Button(
        log_hdr, text="Clear", command=clear_logs, bg=BTN, fg=MUTED,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, font=("Segoe UI", 8, "bold"), padx=7, pady=2, cursor="hand2"
    )
    clr_btn.pack(side="right", padx=(4, 0))
    add_hover(clr_btn, BTN, BTN_HOVER, MUTED, TEXT)

    cpy_btn = tk.Button(
        log_hdr, text="Copy", command=copy_logs, bg=BTN, fg=MUTED,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, font=("Segoe UI", 8, "bold"), padx=7, pady=2, cursor="hand2"
    )
    cpy_btn.pack(side="right", padx=(4, 0))
    add_hover(cpy_btn, BTN, BTN_HOVER, MUTED, TEXT)

    tone_btn = tk.Button(
        log_hdr, text="Test Tone", command=play_test_tone, bg=SKY_DARK, fg=SKY,
        activebackground=SKY, activeforeground="#071018",
        relief="flat", bd=0, font=("Segoe UI", 8, "bold"), padx=8, pady=2, cursor="hand2"
    )
    tone_btn.pack(side="right")
    add_hover(tone_btn, SKY_DARK, "#1f3e59", SKY, "#ffffff")

    log_text = tk.Text(
        log_frame, bg="#080b10", fg=TEXT, font=("Consolas", 9),
        relief="flat", highlightthickness=0, wrap="word", state="disabled", height=8, padx=7, pady=5
    )
    log_text.pack(fill="both", expand=True)
    log_text.tag_config("ok", foreground=SKY)
    log_text.tag_config("err", foreground="#fca5a5")
    log_text.tag_config("info", foreground=MUTED)

    # ==========================================================
    # TAB 2: FREQ Sync View (Full Sync Hub Parity)
    # ==========================================================
    sync_view = tk.Frame(container, bg=CARD)

    paths_box = tk.Frame(sync_view, bg=CARD)
    paths_box.pack(fill="x", pady=(0, 8))

    def browse_watch():
        d = filedialog.askdirectory(title="Select Watch Folder", initialdir=watch_dir_var.get())
        if d:
            watch_dir_var.set(d)
            refresh_sync_hub()

    def browse_repo():
        d = filedialog.askdirectory(title="Select Repo Folder", initialdir=repo_dir_var.get())
        if d:
            repo_dir_var.set(d)
            refresh_sync_hub()

    def make_path_row(label_txt: str, var: tk.StringVar, cmd):
        r = tk.Frame(paths_box, bg=CARD)
        r.pack(fill="x", pady=3)
        tk.Label(r, text=label_txt, fg=MUTED, bg=CARD, font=("Segoe UI", 9), width=12, anchor="w").pack(side="left")
        ent = tk.Entry(
            r, textvariable=var, bg=PANEL, fg=TEXT, insertbackground=SKY,
            relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
            font=("Segoe UI", 9)
        )
        ent.pack(side="left", fill="x", expand=True, padx=(0, 8), ipady=4)
        b = tk.Button(
            r, text="Browse...", command=cmd, bg=BTN, fg=TEXT,
            activebackground=BTN_HOVER, activeforeground=TEXT,
            relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
            font=("Segoe UI", 8, "bold"), padx=12, pady=3, cursor="hand2"
        )
        b.pack(side="right")
        add_hover(b, BTN, BTN_HOVER)

    make_path_row("Watch folder:", watch_dir_var, browse_watch)
    make_path_row("Repo folder:", repo_dir_var, browse_repo)

    subtab_bar = tk.Frame(sync_view, bg=CARD)
    subtab_bar.pack(fill="x", pady=(4, 6))

    def switch_sync_subtab(name: str):
        sync_subtab.set(name)
        if name == "archives":
            commits_frame.pack_forget()
            archives_frame.pack(fill="both", expand=True)
            sub_arch_btn.config(bg=SKY, fg="#071018", highlightbackground=SKY_SOFT)
            sub_comm_btn.config(bg=BTN, fg=MUTED, highlightbackground=BORDER)
        else:
            archives_frame.pack_forget()
            commits_frame.pack(fill="both", expand=True)
            sub_comm_btn.config(bg=SKY, fg="#071018", highlightbackground=SKY_SOFT)
            sub_arch_btn.config(bg=BTN, fg=MUTED, highlightbackground=BORDER)

    sub_arch_btn = tk.Button(
        subtab_bar, text="Build Archives", command=lambda: switch_sync_subtab("archives"),
        bg=SKY, fg="#071018", activebackground=SKY_SOFT, activeforeground="#071018",
        relief="flat", bd=0, highlightbackground=SKY_SOFT, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=14, pady=4, cursor="hand2"
    )
    sub_arch_btn.pack(side="left", padx=(0, 6))

    sub_comm_btn = tk.Button(
        subtab_bar, text="GitHub Commits", command=lambda: switch_sync_subtab("commits"),
        bg=BTN, fg=MUTED, activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=14, pady=4, cursor="hand2"
    )
    sub_comm_btn.pack(side="left")

    table_holder = tk.Frame(sync_view, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, height=int(145 * dpi_scale))
    table_holder.pack(fill="x", expand=False, pady=(0, 8))
    table_holder.pack_propagate(False)

    archives_frame = tk.Frame(table_holder, bg=PANEL)
    archives_frame.pack(fill="both", expand=True)

    arch_cols = ("archive", "version", "github", "size", "downloaded")
    arch_tree = ttk.Treeview(archives_frame, columns=arch_cols, show="headings", style="Freq.Treeview", selectmode="browse")
    arch_tree.heading("archive", text="Archive", anchor="w")
    arch_tree.heading("version", text="Version", anchor="w")
    arch_tree.heading("github", text="GitHub", anchor="w")
    arch_tree.heading("size", text="Size", anchor="w")
    arch_tree.heading("downloaded", text="Downloaded", anchor="w")

    arch_tree.column("archive", width=int(275 * dpi_scale), anchor="w")
    arch_tree.column("version", width=int(90 * dpi_scale), anchor="w")
    arch_tree.column("github", width=int(95 * dpi_scale), anchor="w")
    arch_tree.column("size", width=int(85 * dpi_scale), anchor="w")
    arch_tree.column("downloaded", width=int(165 * dpi_scale), anchor="w")

    arch_tree.tag_configure("pushed", foreground=GREEN)
    arch_tree.tag_configure("pending", foreground=AMBER)

    arch_scroll = tk.Scrollbar(archives_frame, orient="vertical", command=arch_tree.yview)
    arch_tree.configure(yscrollcommand=arch_scroll.set)
    arch_tree.pack(side="left", fill="both", expand=True)
    arch_scroll.pack(side="right", fill="y")

    commits_frame = tk.Frame(table_holder, bg=PANEL)
    comm_cols = ("sha", "message", "date")
    comm_tree = ttk.Treeview(commits_frame, columns=comm_cols, show="headings", style="Freq.Treeview", selectmode="browse")
    comm_tree.heading("sha", text="Commit", anchor="w")
    comm_tree.heading("message", text="Message", anchor="w")
    comm_tree.heading("date", text="Date", anchor="w")

    comm_tree.column("sha", width=int(95 * dpi_scale), anchor="w")
    comm_tree.column("message", width=int(455 * dpi_scale), anchor="w")
    comm_tree.column("date", width=int(160 * dpi_scale), anchor="w")

    comm_scroll = tk.Scrollbar(commits_frame, orient="vertical", command=comm_tree.yview)
    comm_tree.configure(yscrollcommand=comm_scroll.set)
    comm_tree.pack(side="left", fill="both", expand=True)
    comm_scroll.pack(side="right", fill="y")

    mid_bar = tk.Frame(sync_view, bg=CARD)
    mid_bar.pack(fill="x", pady=(0, 8))

    left_meta = tk.Frame(mid_bar, bg=CARD)
    left_meta.pack(side="left", fill="x", expand=True)

    skip_chk = tk.Checkbutton(
        left_meta, text="Push only (skip download/launch)", variable=skip_launch_var,
        bg=CARD, fg=TEXT, selectcolor=PANEL, activebackground=CARD, activeforeground=TEXT,
        font=("Segoe UI", 9), highlightthickness=0, bd=0, cursor="hand2"
    )
    skip_chk.pack(anchor="w")

    sync_summary_lbl = tk.Label(left_meta, text="Loading local archives & GitHub status...", fg=MUTED, bg=CARD, font=("Segoe UI", 8), anchor="w")
    sync_summary_lbl.pack(anchor="w", pady=(2, 0))

    right_btns = tk.Frame(mid_bar, bg=CARD)
    right_btns.pack(side="right")

    def sync_log(msg: str, tag: str = "info"):
        def _ins():
            sync_console.config(state="normal")
            sync_console.insert("end", msg.rstrip("\r\n") + "\n", tag)
            sync_console.see("end")
            sync_console.config(state="disabled")
        root.after(0, _ins)

    def refresh_sync_hub():
        def _worker():
            w_dir = watch_dir_var.get().strip()
            r_dir = repo_dir_var.get().strip()

            zips = []
            if os.path.isdir(w_dir):
                for p in glob.glob(os.path.join(w_dir, "freq-v*-cloud*.zip")):
                    try:
                        st = os.stat(p)
                        zips.append((p, os.path.basename(p), _parse_archive_version(os.path.basename(p)), st.st_size, st.st_mtime))
                    except Exception:
                        pass
                zips.sort(key=lambda x: x[4], reverse=True)

            pushed_tags = set()
            release_count = 0
            try:
                res = subprocess.run(
                    ["gh", "release", "list", "--repo", FREQ_SLUG, "--limit", "50", "--json", "tagName"],
                    capture_output=True, text=True, timeout=8, creationflags=NO_WIN
                )
                if res.returncode == 0 and res.stdout.strip():
                    data = json.loads(res.stdout)
                    for item in data:
                        t = (item.get("tagName") or "").strip()
                        if t:
                            pushed_tags.add(t.lower())
                    release_count = len(pushed_tags)
            except Exception:
                pass

            if not pushed_tags and os.path.isdir(os.path.join(r_dir, ".git")):
                try:
                    res = subprocess.run(["git", "tag"], cwd=r_dir, capture_output=True, text=True, timeout=5, creationflags=NO_WIN)
                    for t in res.stdout.splitlines():
                        if t.strip():
                            pushed_tags.add(t.strip().lower())
                    release_count = len(pushed_tags)
                except Exception:
                    pass

            commits = []
            if os.path.isdir(os.path.join(r_dir, ".git")):
                try:
                    res = subprocess.run(
                        ["git", "log", "-n", "30", "--pretty=format:%h|%s|%ci"],
                        cwd=r_dir, capture_output=True, text=True, timeout=5, creationflags=NO_WIN
                    )
                    for ln in res.stdout.splitlines():
                        parts = ln.split("|", 2)
                        if len(parts) == 3:
                            commits.append((parts[0], parts[1], parts[2][:19]))
                except Exception:
                    pass

            def _apply():
                archive_rows_map.clear()
                for item in arch_tree.get_children():
                    arch_tree.delete(item)
                for full_p, name, ver, sz, mt in zips:
                    is_pushed = ver.lower() in pushed_tags
                    gh_txt = "\u2713 Pushed" if is_pushed else "Pending"
                    sz_txt = f"{round(sz / 1024, 1)} KB"
                    dt_txt = datetime.fromtimestamp(mt).strftime("%Y-%m-%d %H:%M:%S")
                    iid = arch_tree.insert("", "end", values=(name, ver, gh_txt, sz_txt, dt_txt), tags=("pushed" if is_pushed else "pending",))
                    archive_rows_map[iid] = full_p
                children = arch_tree.get_children()
                if children:
                    arch_tree.selection_set(children[0])

                for item in comm_tree.get_children():
                    comm_tree.delete(item)
                for sha, msg, dt in commits:
                    comm_tree.insert("", "end", values=(sha, msg, dt))

                sync_summary_lbl.config(text=f"{len(zips)} local archive(s) | {release_count} releases, {len(commits)} commits")

            root.after(0, _apply)

        threading.Thread(target=_worker, daemon=True).start()

    def open_watch_folder():
        target = watch_dir_var.get().strip()
        if os.path.isdir(target):
            os.startfile(target)

    def launch_bot_sync():
        bot_sync = os.path.join(BASE_DIR, "sync-freqbot.ps1")
        if not os.path.exists(bot_sync):
            show_toast("Missing Script", "sync-freqbot.ps1 not found in FREQBot folder.", "err")
            return
        subprocess.Popen(["powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass", "-File", bot_sync], cwd=BASE_DIR)

    def run_push_to_github():
        nonlocal sync_running
        if sync_running:
            return
        script = os.path.join(BASE_DIR, "sync-freq.ps1")
        if not os.path.exists(script):
            show_toast("Missing Script", f"Not found: {script}", "err")
            return

        sel = arch_tree.selection()
        zip_path = archive_rows_map.get(sel[0], "") if sel else ""
        r_dir = repo_dir_var.get().strip()

        sync_running = True
        push_gh_btn.config(text="Pushing...", state="disabled", bg=BTN, fg=AMBER, disabledforeground=AMBER)
        sync_banner_lbl.config(text=f"Pushing {os.path.basename(zip_path) if zip_path else 'latest archive'} to GitHub...", fg=AMBER)
        sync_log(f"=== Pushing {os.path.basename(zip_path) if zip_path else 'latest build'} ===", "ok")

        def _worker():
            nonlocal sync_running
            try:
                cmd = [
                    "powershell.exe", "-NoProfile", "-ExecutionPolicy", "Bypass",
                    "-File", script, "-RepoDir", r_dir
                ]
                if zip_path and os.path.exists(zip_path):
                    cmd += ["-ZipPath", zip_path]
                if skip_launch_var.get():
                    cmd.append("-SkipLaunch")

                proc = subprocess.Popen(
                    cmd,
                    cwd=r_dir if os.path.isdir(r_dir) else BASE_DIR,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    creationflags=NO_WIN,
                )
                for line in proc.stdout:
                    low = line.lower()
                    tag = "err" if ("throw" in low or "mismatch" in low or "error" in low or "failed" in low) else ("ok" if ("[1/4]" in line or "[2/4]" in line or "[3/4]" in line or "[4/4]" in line or "verified" in low or "launching" in low) else "info")
                    sync_log(line, tag)
                rc = proc.wait()
                if rc == 0:
                    sync_log("=== Push & Build Complete ===", "ok")
                    root.after(0, lambda: sync_banner_lbl.config(text="Build succeeded and verified. Studio idle.", fg=GREEN))
                    root.after(0, lambda: show_toast("FREQ Sync Complete", "Build pushed and verified.", "ok"))
                else:
                    sync_log(f"=== Sync exited with code {rc} ===", "err")
                    root.after(0, lambda: sync_banner_lbl.config(text=f"Sync failed (exit {rc}). Check output below.", fg="#fca5a5"))
                    root.after(0, lambda: show_toast("FREQ Sync Failed", "Check Sync Output for details.", "err"))
            except Exception as e:
                sync_log(f"Error: {e}", "err")
                root.after(0, lambda: sync_banner_lbl.config(text=f"Error: {e}", fg="#fca5a5"))
            finally:
                sync_running = False
                root.after(0, lambda: push_gh_btn.config(text="Push to GitHub", state="normal", bg=SKY, fg="#071018"))
                refresh_sync_hub()
                refresh_freq_stats()

        threading.Thread(target=_worker, daemon=True).start()

    botsync_btn = tk.Button(
        right_btns, text="Sync FREQBot", command=launch_bot_sync, bg=BTN, fg=TEXT,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 8, "bold"), padx=10, pady=6, cursor="hand2"
    )
    botsync_btn.pack(side="left", padx=(0, 6))
    add_hover(botsync_btn, BTN, BTN_HOVER)

    ref_sync_btn = tk.Button(
        right_btns, text="Refresh", command=refresh_sync_hub, bg=BTN, fg=TEXT,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 8, "bold"), padx=12, pady=6, cursor="hand2"
    )
    ref_sync_btn.pack(side="left", padx=(0, 6))
    add_hover(ref_sync_btn, BTN, BTN_HOVER)

    open_fld_btn = tk.Button(
        right_btns, text="Open Folder", command=open_watch_folder, bg=BTN, fg=TEXT,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, highlightbackground=BORDER, highlightthickness=1,
        font=("Segoe UI", 8, "bold"), padx=12, pady=6, cursor="hand2"
    )
    open_fld_btn.pack(side="left", padx=(0, 6))
    add_hover(open_fld_btn, BTN, BTN_HOVER)

    push_gh_btn = tk.Button(
        right_btns, text="Push to GitHub", command=run_push_to_github, bg=SKY, fg="#071018",
        activebackground=SKY_SOFT, activeforeground="#071018",
        relief="flat", bd=0, highlightbackground=SKY_SOFT, highlightthickness=1,
        font=("Segoe UI", 9, "bold"), padx=16, pady=6, cursor="hand2"
    )
    push_gh_btn.pack(side="left")
    add_hover(push_gh_btn, SKY, SKY_SOFT, "#071018", "#071018")

    out_card = tk.Frame(sync_view, bg=PANEL, highlightbackground=BORDER, highlightthickness=1, padx=10, pady=8)
    out_card.pack(fill="both", expand=True)

    out_hdr = tk.Frame(out_card, bg=PANEL)
    out_hdr.pack(fill="x", pady=(0, 6))
    sync_banner_lbl = tk.Label(out_hdr, text="Studio idle. Select a build and hit Push to GitHub.", fg=TEXT, bg=PANEL, font=("Segoe UI", 9, "bold"), anchor="w")
    sync_banner_lbl.pack(side="left", fill="x", expand=True)

    def clear_sync_console():
        sync_console.config(state="normal")
        sync_console.delete("1.0", "end")
        sync_console.config(state="disabled")

    clr_sync_btn = tk.Button(
        out_hdr, text="Clear", command=clear_sync_console, bg=BTN, fg=MUTED,
        activebackground=BTN_HOVER, activeforeground=TEXT,
        relief="flat", bd=0, font=("Segoe UI", 8, "bold"), padx=8, pady=1, cursor="hand2"
    )
    clr_sync_btn.pack(side="right")
    add_hover(clr_sync_btn, BTN, BTN_HOVER, MUTED, TEXT)

    con_wrap = tk.Frame(out_card, bg="#080b10")
    con_wrap.pack(fill="both", expand=True)

    sync_console = tk.Text(
        con_wrap, bg="#080b10", fg=TEXT, font=("Consolas", 9),
        relief="flat", highlightthickness=0, wrap="word", state="disabled", height=14, padx=7, pady=5
    )
    sync_con_scroll = tk.Scrollbar(con_wrap, orient="vertical", command=sync_console.yview)
    sync_console.configure(yscrollcommand=sync_con_scroll.set)
    sync_console.pack(side="left", fill="both", expand=True)
    sync_con_scroll.pack(side="right", fill="y")
    sync_console.tag_config("ok", foreground=SKY)
    sync_console.tag_config("err", foreground="#fca5a5")
    sync_console.tag_config("info", foreground=MUTED)

    # Toast overlay
    toast_frame = tk.Frame(root, bg="#182132", highlightbackground=SKY, highlightthickness=1, padx=12, pady=8)
    toast_title = tk.Label(toast_frame, text="", fg=TEXT, bg="#182132", font=("Segoe UI", 9, "bold"), anchor="w")
    toast_title.pack(fill="x")
    toast_body = tk.Label(toast_frame, text="", fg=MUTED, bg="#182132", font=("Segoe UI", 9), anchor="w", wraplength=int(520 * dpi_scale), justify="left")
    toast_body.pack(fill="x")

    def hide_toast(_event=None):
        toast_frame.place_forget()

    for w in (toast_frame, toast_title, toast_body):
        w.bind("<Button-1>", hide_toast)

    def show_toast(title: str, body: str, level: str = "err"):
        nonlocal toast_after_id
        border = RED if level == "err" else SKY
        toast_frame.config(highlightbackground=border)
        toast_title.config(text=title, fg="#fca5a5" if level == "err" else SKY)
        toast_body.config(text=body)
        toast_frame.place(relx=0.5, y=16, anchor="n", width=int(560 * dpi_scale))
        toast_frame.lift()
        if toast_after_id:
            root.after_cancel(toast_after_id)
        toast_after_id = root.after(6000, hide_toast)

    def render_server_rows(snapshot: list[tuple]):
        for child in srv_list_frame.winfo_children():
            child.destroy()

        if len(snapshot) > 4:
            if not srv_scroll.winfo_ismapped():
                srv_scroll.pack(side="right", fill="y")
        else:
            if srv_scroll.winfo_ismapped():
                srv_scroll.pack_forget()

        if not snapshot:
            tk.Label(srv_list_frame, text="No servers connected yet.", fg=DIM, bg=PANEL, font=("Segoe UI", 9), pady=50).pack(fill="x")
            return

        for gid, gname, badge, dot_color, detail, is_selected in snapshot:
            bg = ROW_SEL if is_selected else ROW
            row_border = BORDER_SEL if is_selected else BORDER
            accent_col = SKY if is_selected else BORDER

            row = tk.Frame(srv_list_frame, bg=bg, highlightbackground=row_border, highlightthickness=1, cursor="hand2")
            row.pack(fill="x", padx=6, pady=4)

            bar = tk.Frame(row, bg=accent_col, width=3)
            bar.pack(side="left", fill="y")

            body = tk.Frame(row, bg=bg, padx=9, pady=6)
            body.pack(side="left", fill="both", expand=True)

            top_r = tk.Frame(body, bg=bg)
            top_r.pack(fill="x")

            c = tk.Canvas(top_r, width=8, height=8, bg=bg, highlightthickness=0)
            c.pack(side="left", padx=(0, 6))
            c.create_oval(1, 1, 7, 7, fill=dot_color, outline="")

            prefix = "\u2605 " if is_selected else ""
            name_lbl = tk.Label(
                top_r, text=f"{prefix}{gname[:48]}", fg=TEXT, bg=bg,
                font=("Segoe UI", 9, "bold" if is_selected else "normal"), anchor="w",
            )
            name_lbl.pack(side="left", fill="x", expand=True)

            badge_bg = "#122b3d" if badge == "PLAYING" else ("#2c2214" if badge == "PAUSED" else ("#12281d" if badge == "READY" else "#1e2432"))
            badge_lbl = tk.Label(top_r, text=badge, fg=dot_color, bg=badge_bg, font=("Segoe UI", 7, "bold"), padx=6, pady=1)
            badge_lbl.pack(side="right")

            det_lbl = tk.Label(
                body, text=detail[:90], fg=SKY_SOFT if badge == "PLAYING" else MUTED,
                bg=bg, font=("Segoe UI", 8), anchor="w",
            )
            det_lbl.pack(fill="x", padx=(14, 0), pady=(2, 0))

            widgets = (row, body, top_r, c, name_lbl, det_lbl)
            for w in widgets + (bar, badge_lbl):
                w.bind("<Button-1>", lambda _e, tid=gid: select_server(tid))
            if not is_selected:
                row.bind("<Enter>", lambda _e, ws=widgets: [x.config(bg=ROW_HOVER) for x in ws])
                row.bind("<Leave>", lambda _e, ws=widgets, b=bg: [x.config(bg=b) for x in ws])

    def refresh_ui():
        nonlocal rendered_log_count, last_server_snapshot, last_power_mode, online_since
        with state_lock:
            s = dict(state)
            new_logs = log_buffer[rendered_log_count:]
            rendered_log_count = len(log_buffer)
            pending_toast = toast_queue.pop(0) if toast_queue else None

            sel_id = s["selected_guild_id"]
            snap = []
            active_streams = 0
            total_listeners = 0
            for gid, sess in sorted(
                sessions.items(),
                key=lambda kv: (not kv[1].streaming, not kv[1].paused, kv[1].voice_channel is None, kv[1].guild_name.lower()),
            ):
                if sess.voice_channel:
                    total_listeners += sess.listeners
                l_txt = f"  \u2022  {sess.listeners} listening" if sess.voice_channel else ""
                if sess.streaming:
                    active_streams += 1
                    badge, dcol = "PLAYING", SKY
                    q_txt = f" (+{len(sess.queue)})" if sess.queue else ""
                    r_txt = " \u2022 Radio" if sess.radio_mode else ""
                    detail = f"\u266a {sess.track}{q_txt}{r_txt}{l_txt}"
                elif sess.paused:
                    badge, dcol = "PAUSED", AMBER
                    detail = f"\u23f8 {sess.track}{l_txt}"
                elif sess.voice_channel:
                    badge, dcol = "READY", GREEN
                    detail = f"Voice: #{sess.voice_channel}{l_txt}"
                else:
                    badge, dcol = "IDLE", DIM
                    detail = "Idle \u2014 run !join or !play"
                snap.append((gid, sess.guild_name, badge, dcol, detail, gid == sel_id))

        if pending_toast:
            show_toast(*pending_toast)

        if new_logs:
            log_text.config(state="normal")
            for line, lvl in new_logs:
                log_text.insert("end", line + "\n", lvl)
            log_text.see("end")
            log_text.config(state="disabled")

        if snap != last_server_snapshot:
            last_server_snapshot = snap
            render_server_rows(snap)

        if s["online"] and not s["off_air"]:
            if online_since is None:
                online_since = time.monotonic()
            up_s = int(time.monotonic() - online_since)
            uh, rem = divmod(up_s, 3600)
            um, us = divmod(rem, 60)
            sub_lbl.config(text=f"FREQ COMMAND CENTER  \u2022  UP {uh:02d}:{um:02d}:{us:02d}", fg=DIM)
        else:
            online_since = None
            sub_lbl.config(text="FREQ COMMAND CENTER", fg=DIM)

        if s["transitioning"] and s["off_air"]:
            dot_canvas.itemconfig(dot, fill=AMBER)
            accent_top.config(bg=AMBER)
            status_lbl.config(text="Taking Offline...")
            mode = "stopping"
        elif s["off_air"]:
            dot_canvas.itemconfig(dot, fill=DIM)
            accent_top.config(bg=BORDER)
            status_lbl.config(text="Offline")
            mode = "offline"
        elif s["error"]:
            dot_canvas.itemconfig(dot, fill=RED)
            accent_top.config(bg=RED)
            status_lbl.config(text="Connection Error")
            mode = "online"
        elif not s["online"]:
            dot_canvas.itemconfig(dot, fill=AMBER)
            accent_top.config(bg=AMBER)
            status_lbl.config(text="Bringing Online...")
            mode = "starting"
        elif active_streams > 0:
            dot_canvas.itemconfig(dot, fill=SKY)
            accent_top.config(bg=SKY)
            status_lbl.config(text=f"Online  \u2022  {active_streams} Active Stream{'s' if active_streams != 1 else ''}")
            mode = "online"
        else:
            dot_canvas.itemconfig(dot, fill=GREEN)
            accent_top.config(bg=SKY)
            status_lbl.config(text="Online  \u2022  Ready")
            mode = "online"

        if mode != last_power_mode:
            last_power_mode = mode
            if mode == "stopping":
                power_btn.config(text="Stopping...", state="disabled", bg=BTN, fg=MUTED, highlightbackground=BORDER)
            elif mode == "starting":
                power_btn.config(text="Starting...", state="disabled", bg=BTN, fg=MUTED, highlightbackground=BORDER)
            elif mode == "offline":
                power_btn.config(text="Bring Online", state="normal", bg=SKY, fg="#071018", highlightbackground=SKY_SOFT)
            else:
                power_btn.config(text="Take Offline", state="normal", bg=RED_BG, fg="#fca5a5", highlightbackground=RED_BORDER)

        stat_servers_lbl.config(text=str(len(snap)))
        stat_srv_c.itemconfig(stat_srv_d, fill=SKY if len(snap) > 0 else DIM)

        stat_active_lbl.config(text=str(active_streams), fg=SKY if active_streams > 0 else TEXT)
        stat_act_c.itemconfig(stat_act_d, fill=SKY if active_streams > 0 else DIM)

        stat_listeners_lbl.config(text=str(total_listeners), fg=SKY if total_listeners > 0 else TEXT)
        stat_lst_c.itemconfig(stat_lst_d, fill=GREEN if total_listeners > 0 else DIM)

        if s["clients"] > 0:
            stat_bridge_lbl.config(text="Connected", fg=SKY)
            stat_br_c.itemconfig(stat_br_d, fill=GREEN)
        elif s["off_air"]:
            stat_bridge_lbl.config(text="Offline", fg=DIM)
            stat_br_c.itemconfig(stat_br_d, fill=DIM)
        else:
            stat_bridge_lbl.config(text="Waiting", fg=MUTED)
            stat_br_c.itemconfig(stat_br_d, fill=AMBER)

        root.after(300, refresh_ui)

    apply_brand_icon()
    root.protocol("WM_DELETE_WINDOW", lambda: shutdown_app(root))
    go_on_air()
    refresh_freq_stats()
    root.after(300, refresh_ui)
    root.mainloop()


if __name__ == "__main__":
    build_widget()
