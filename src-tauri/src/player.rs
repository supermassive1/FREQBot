use crate::logger;
use directories::ProjectDirs;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, BufRead, BufReader, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, Sender};
use std::sync::Arc;
use std::thread;
use tao::dpi::{LogicalPosition, LogicalSize};
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
#[cfg(target_os = "windows")]
use tao::platform::windows::WindowBuilderExtWindows;
use tao::window::WindowBuilder;
use wry::{WebContext, WebViewBuilder};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

const PLAYER_HTML: &str = r##"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>FREQ Audio Engine</title>
  <style>
    html, body {
      margin: 0;
      padding: 0;
      width: 100%;
      height: 100%;
      background: #11141d;
      color: #f5f6fa;
      font-family: system-ui, -apple-system, sans-serif;
      overflow: hidden;
    }
    #player {
      width: 100%;
      height: 100%;
    }
  </style>
</head>
<body>
  <div id="player"></div>
  <script>
    var params = new URLSearchParams(window.location.search);
    var player = null;
    var playerReady = false;
    var pendingVideoId = params.get("v") || null;
    var activeVideoId = pendingVideoId || "";
    var lastLoggedState = -99;

    function postIpc(payload) {
      try {
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify(payload));
        }
      } catch (e) {}
    }

    function logJs(msg) {
      postIpc({ type: "debug_log", category: "IFRAME_JS", message: String(msg) });
    }

    window.addEventListener("error", function (e) {
      logJs("window.error: " + (e.message || "unknown") + " at " + (e.filename || "") + ":" + (e.lineno || 0));
    });
    window.addEventListener("unhandledrejection", function (e) {
      logJs("unhandledrejection: " + (e.reason ? String(e.reason) : "unknown"));
    });

    function readInitialVolume() {
      var fromParam = params.get("vol");
      if (fromParam !== null && !isNaN(Number(fromParam))) {
        var v = Math.max(0, Math.min(100, Math.round(Number(fromParam))));
        try { localStorage.setItem("freq_vol_pct", String(v)); } catch (e) {}
        return v;
      }
      try {
        var saved = localStorage.getItem("freq_vol_pct");
        if (saved !== null && !isNaN(Number(saved))) {
          return Math.max(0, Math.min(100, Math.round(Number(saved))));
        }
      } catch (e) {}
      return 75;
    }

    var pendingVolume = readInitialVolume();
    var progressTimer = null;
    var endedSentForVid = "";
    var transitionGuardUntil = Date.now() + 3000;

    function applyVolume() {
      if (player && playerReady && player.setVolume) {
        try {
          player.setVolume(pendingVolume);
          if (pendingVolume <= 0) {
            if (player.mute) player.mute();
          } else if (player.isMuted && player.isMuted()) {
            player.unMute();
          }
          player.setVolume(pendingVolume);
        } catch (e) {
          logJs("applyVolume failed: " + e);
        }
      }
    }

    function startProgressLoop() {
      if (progressTimer) return;
      progressTimer = setInterval(function () {
        if (!player || !playerReady || !player.getPlayerState) return;
        try {
          var st = player.getPlayerState();
          var cur = player.getCurrentTime ? player.getCurrentTime() : 0;
          var dur = player.getDuration ? player.getDuration() : 0;
          if (st === 1 || st === 3) {
            if (player.getVolume && Math.abs(player.getVolume() - pendingVolume) > 1) {
              applyVolume();
            }
          }
          if (dur > 5 && cur > 0 && (dur - cur) <= 0.35 && activeVideoId && endedSentForVid !== activeVideoId) {
            endedSentForVid = activeVideoId;
            logJs("YT.Player near-end detected for " + activeVideoId);
            postIpc({ type: "ended" });
            return;
          }
          postIpc({
            type: "progress",
            state: st,
            current_time: Number(cur) || 0,
            duration: Number(dur) || 0
          });
        } catch (e) {}
      }, 400);
    }

    function onYouTubeIframeAPIReady() {
      logJs("onYouTubeIframeAPIReady origin=" + window.location.origin + " pendingVideoId=" + (pendingVideoId || "<none>"));
      player = new YT.Player('player', {
        height: '100%',
        width: '100%',
        playerVars: {
          autoplay: 1,
          controls: 1,
          enablejsapi: 1,
          origin: window.location.origin,
          playsinline: 1,
          rel: 0
        },
        events: {
          onReady: function () {
            playerReady = true;
            applyVolume();
            logJs("YT.Player onReady vol=" + pendingVolume + " pendingVideoId=" + (pendingVideoId || "<none>"));
            postIpc({ type: "ready" });
            startProgressLoop();
            if (pendingVideoId) {
              var vid = pendingVideoId;
              pendingVideoId = null;
              activeVideoId = vid;
              logJs("YT.Player loading initial videoId=" + vid);
              player.loadVideoById(vid);
              applyVolume();
            }
          },
          onStateChange: function (event) {
            if (event.data !== lastLoggedState) {
              lastLoggedState = event.data;
              logJs("YT.Player onStateChange state=" + event.data + " videoId=" + activeVideoId);
            }
            if (event.data === 3 || event.data === 5) {
              try {
                if (player.mute) player.mute();
                player.setVolume(pendingVolume);
              } catch (e) {}
            } else if (event.data === 1) {
              try {
                applyVolume();
                setTimeout(function () { applyVolume(); }, 60);
                setTimeout(function () { applyVolume(); }, 250);
              } catch (e) {}
            }
            var cur = 0;
            var dur = 0;
            try {
              cur = player.getCurrentTime ? player.getCurrentTime() : 0;
              dur = player.getDuration ? player.getDuration() : 0;
            } catch (e) {}
            postIpc({
              type: "state",
              state: event.data,
              current_time: Number(cur) || 0,
              duration: Number(dur) || 0
            });
            if (event.data === 0 && (!activeVideoId || endedSentForVid !== activeVideoId)) {
              endedSentForVid = activeVideoId || "__ended__";
              postIpc({ type: "ended" });
            }
          },
          onError: function (event) {
            var code = Number(event.data) || -1;
            logJs("YT.Player onError code=" + code + " videoId=" + activeVideoId + " href=" + window.location.href);
            postIpc({ type: "error", code: code, detail: "videoId=" + activeVideoId });
          }
        }
      });
    }

    window.freqPlayer = {
      loadVideo: function (videoId, volumePct) {
        pendingVolume = Math.max(0, Math.min(100, Math.round(volumePct)));
        try { localStorage.setItem("freq_vol_pct", String(pendingVolume)); } catch (e) {}
        if (!videoId || String(videoId).trim().length < 5) {
          logJs("loadVideo ignored invalid videoId=" + JSON.stringify(videoId));
          return;
        }
        activeVideoId = String(videoId).trim();
        endedSentForVid = "";
        transitionGuardUntil = Date.now() + 3000;
        if (player && playerReady && player.loadVideoById) {
          try {
            logJs("freqPlayer.loadVideo(" + activeVideoId + ", vol=" + pendingVolume + ")");
            if (player.mute) player.mute();
            player.setVolume(pendingVolume);
            player.loadVideoById(activeVideoId);
          } catch (e) {
            logJs("loadVideoById threw: " + e);
          }
        } else {
          logJs("freqPlayer.loadVideo queued pendingVideoId=" + activeVideoId);
          pendingVideoId = activeVideoId;
        }
      },
      play: function () {
        if (player && playerReady && player.playVideo) {
          try {
            applyVolume();
            player.playVideo();
          } catch (e) { logJs("playVideo threw: " + e); }
        }
      },
      pause: function () {
        if (player && playerReady && player.pauseVideo) {
          try { player.pauseVideo(); } catch (e) {}
        }
      },
      seekTo: function (sec) {
        if (player && playerReady && player.seekTo) {
          try { player.seekTo(sec, true); } catch (e) {}
        }
      },
      setVolume: function (volumePct) {
        pendingVolume = Math.max(0, Math.min(100, Math.round(volumePct)));
        transitionGuardUntil = 0;
        try { localStorage.setItem("freq_vol_pct", String(pendingVolume)); } catch (e) {}
        applyVolume();
      }
    };

    // Bind Windows SMTC / MediaSession hardware keys (Play/Pause, Prev, Next, Stop, Seek)
    function bindFreqMediaSession() {
      if (!("mediaSession" in navigator)) return;
      var handlers = [
        ["play", function () { postIpc({ type: "media_key", action: "play_pause" }); }],
        ["pause", function () { postIpc({ type: "media_key", action: "play_pause" }); }],
        ["previoustrack", function () { postIpc({ type: "media_key", action: "prev" }); }],
        ["nexttrack", function () { postIpc({ type: "media_key", action: "next" }); }],
        ["stop", function () { postIpc({ type: "media_key", action: "stop" }); }],
        ["seekbackward", function () { postIpc({ type: "media_key", action: "seek_back" }); }],
        ["seekforward", function () { postIpc({ type: "media_key", action: "seek_fwd" }); }]
      ];
      for (var i = 0; i < handlers.length; i++) {
        try { navigator.mediaSession.setActionHandler(handlers[i][0], handlers[i][1]); } catch (e) {}
      }
    }
    bindFreqMediaSession();
    setInterval(bindFreqMediaSession, 4000);

    var tag = document.createElement('script');
    tag.src = "https://www.youtube.com/iframe_api";
    tag.onerror = function () { logJs("Failed to load https://www.youtube.com/iframe_api"); };
    var firstScriptTag = document.getElementsByTagName('script')[0];
    firstScriptTag.parentNode.insertBefore(tag, firstScriptTag);
  </script>
</body>
</html>
"##;

const FALLBACK_BRIDGE_JS: &str = r##"
(function () {
  try {
    var origAddEventListener = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (type, listener, options) {
      if (typeof type === "string" && type.toLowerCase() === "beforeunload") {
        return;
      }
      return origAddEventListener.call(this, type, listener, options);
    };
    Object.defineProperty(window, "onbeforeunload", {
      configurable: true,
      get: function () { return null; },
      set: function () {}
    });
    window.confirm = function () { return true; };
    window.alert = function () {};
  } catch (e) {}

  // CRITICAL: Never run inside cross-origin YouTube embed <iframe> inside player.html!
  if (window.top !== window.self) {
    return;
  }
  if (window.location && window.location.hostname === "open.spotify.com") {
    var spReported = false;
    function sendSpSignedIn(name) {
      if (spReported) return;
      spReported = true;
      try {
        if (window.ipc && window.ipc.postMessage) {
          window.ipc.postMessage(JSON.stringify({
            type: "spotify_session_signed_in",
            display_name: String(name || "").trim()
          }));
        }
      } catch (e) {}
    }
    var spChecks = 0;
    var spTimer = setInterval(function () {
      spChecks++;
      try {
        var userBtn = document.querySelector('button[data-testid="user-widget-link"]');
        var avatar = document.querySelector('figure[data-testid="user-widget-avatar"]');
        var loginBtn = document.querySelector('button[data-testid="login-button"]');
        if (userBtn || avatar) {
          var label = (userBtn && (userBtn.getAttribute("aria-label") || userBtn.getAttribute("title")))
            || (avatar && avatar.getAttribute("title"))
            || "";
          clearInterval(spTimer);
          sendSpSignedIn(label);
          return;
        }
        if (spChecks >= 8 && !loginBtn && document.readyState === "complete") {
          clearInterval(spTimer);
          sendSpSignedIn("");
        }
      } catch (e) {}
      if (spChecks > 45) {
        clearInterval(spTimer);
      }
    }, 650);
    return;
  }

  if (!window.location || window.location.hostname !== "music.youtube.com") {
    return;
  }

  function postIpc(payload) {
    try {
      if (window.ipc && window.ipc.postMessage) {
        window.ipc.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
  }

  function logFb(msg) {
    postIpc({ type: "debug_log", category: "FALLBACK_JS", message: String(msg) });
  }

  function readSavedVolume() {
    try {
      var hash = window.location.hash || "";
      var m = hash.match(/freq_vol=(\d+(?:\.\d+)?)/);
      if (m && !isNaN(Number(m[1]))) {
        var v = Math.max(0, Math.min(1, Number(m[1]) / 100.0));
        localStorage.setItem("freq_target_vol", String(v));
        localStorage.setItem("freq_vol_pct", String(Math.round(v * 100)));
        return v;
      }
    } catch (e) {}
    try {
      var pctSaved = localStorage.getItem("freq_vol_pct");
      if (pctSaved !== null && !isNaN(Number(pctSaved))) {
        return Math.max(0, Math.min(1, Number(pctSaved) / 100.0));
      }
    } catch (e) {}
    try {
      var saved = localStorage.getItem("freq_target_vol");
      if (saved !== null && !isNaN(Number(saved))) {
        return Math.max(0, Math.min(1, Number(saved)));
      }
    } catch (e) {}
    return 0.75;
  }

  var targetVolume = readSavedVolume();
  var transitionGuardUntil = Date.now() + 1400;
  var expectedVideoId = "";
  var endedSentForVid = "";
  var freqInternalWrite = false;
  var origVolDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "volume");
  var origMutedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "muted");

  function syncYtPlayerVolumeStorage(vol01) {
    try {
      var pct = Math.max(0, Math.min(100, Math.round(vol01 * 100)));
      localStorage.setItem("freq_target_vol", String(vol01));
      localStorage.setItem("freq_vol_pct", String(pct));
      var now = Date.now();
      var ytPayload = JSON.stringify({
        data: JSON.stringify({ volume: pct, muted: pct <= 0 }),
        expiration: now + 30 * 24 * 3600 * 1000,
        creation: now
      });
      localStorage.setItem("yt-player-volume", ytPayload);
    } catch (e) {}
  }
  syncYtPlayerVolumeStorage(targetVolume);

  // Intercept native HTMLMediaElement.prototype.volume & muted setters BEFORE YouTube Music scripts run
  // so YouTube Music can NEVER set video.volume = 1.0 on song transitions or mid-track!
  try {
    if (origVolDesc && origVolDesc.set && origVolDesc.get) {
      Object.defineProperty(HTMLMediaElement.prototype, "volume", {
        configurable: true,
        enumerable: true,
        get: function () {
          return origVolDesc.get.call(this);
        },
        set: function (val) {
          if (freqInternalWrite) {
            return origVolDesc.set.call(this, Math.max(0, Math.min(1, Number(val))));
          }
          // Any external write by YouTube Music is clamped to targetVolume
          return origVolDesc.set.call(this, targetVolume);
        }
      });
    }
    if (origMutedDesc && origMutedDesc.set && origMutedDesc.get) {
      Object.defineProperty(HTMLMediaElement.prototype, "muted", {
        configurable: true,
        enumerable: true,
        get: function () {
          return origMutedDesc.get.call(this);
        },
        set: function (val) {
          if (freqInternalWrite) {
            return origMutedDesc.set.call(this, Boolean(val));
          }
          return origMutedDesc.set.call(this, targetVolume <= 0.001);
        }
      });
    }
  } catch (e) {}

  try {
    expectedVideoId = new URLSearchParams(window.location.search).get("v") || "";
  } catch (e) {}

  function fireEndedOnce(reason, v) {
    var key = expectedVideoId || "__ended__";
    if (endedSentForVid === key) return;
    endedSentForVid = key;
    try { if (v && !v.paused) v.pause(); } catch (e) {}
    logFb("Track ended (" + reason + ") expected=" + expectedVideoId);
    postIpc({ type: "ended" });
  }
  var hookedVideo = null;
  var rampTimer = null;
  var isRamping = false;
  var reportedSignedIn = false;
  var lastPausedState = null;

  logFb("Fallback bridge active on " + window.location.pathname + window.location.search + " targetVol=" + Math.round(targetVolume * 100) + "%");

  function applyMediaVolume(v, volVal) {
    if (!v) return;
    var c = Math.max(0, Math.min(1, Number(volVal)));
    freqInternalWrite = true;
    try {
      if (origMutedDesc && origMutedDesc.set) {
        origMutedDesc.set.call(v, c <= 0.001);
      } else {
        v.muted = (c <= 0.001);
      }
      if (origVolDesc && origVolDesc.set) {
        origVolDesc.set.call(v, c <= 0.001 ? 0 : c);
      } else {
        v.volume = (c <= 0.001 ? 0 : c);
      }
    } catch (e) {
    } finally {
      freqInternalWrite = false;
    }
  }

  try {
    var origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      applyMediaVolume(this, targetVolume);
      return origPlay.apply(this, arguments);
    };
  } catch (e) {}

  function getVideo() {
    return document.querySelector("video");
  }

  function smoothRampVolume(v) {
    if (!v) return;
    if (rampTimer) {
      clearInterval(rampTimer);
      rampTimer = null;
    }
    if (targetVolume <= 0.001) {
      isRamping = false;
      applyMediaVolume(v, 0);
      return;
    }
    isRamping = true;
    var steps = 8;
    var step = 0;
    try {
      var startVol = Math.min(v.volume || 0, targetVolume);
      rampTimer = setInterval(function () {
        step++;
        var t = step / steps;
        var nextVol = startVol + (targetVolume - startVol) * t;
        applyMediaVolume(v, nextVol);
        if (step >= steps) {
          clearInterval(rampTimer);
          rampTimer = null;
          isRamping = false;
          applyMediaVolume(v, targetVolume);
        }
      }, 35);
    } catch (e) {
      isRamping = false;
      applyMediaVolume(v, targetVolume);
    }
  }

  function enforceVolume(v) {
    if (!v || isRamping) return;
    try {
      if (targetVolume <= 0.001) {
        if (!v.muted || Math.abs(v.volume) > 0.001) {
          applyMediaVolume(v, 0);
        }
        return;
      }
      if (v.muted) {
        v.muted = false;
      }
      if (Math.abs(v.volume - targetVolume) > 0.012) {
        applyMediaVolume(v, targetVolume);
      }
    } catch (e) {}
  }

  function attachVideo(v) {
    if (!v || hookedVideo === v) return;
    hookedVideo = v;
    logFb("Attached <video> element readyState=" + v.readyState + " paused=" + v.paused + " src=" + (v.currentSrc ? "present" : "empty"));
    applyMediaVolume(v, targetVolume);

    v.addEventListener("loadstart", function () {
      transitionGuardUntil = Date.now() + 1400;
      applyMediaVolume(v, 0);
    });
    v.addEventListener("loadedmetadata", function () {
      logFb("<video> loadedmetadata duration=" + (Number(v.duration) || 0).toFixed(1) + "s");
      smoothRampVolume(v);
    });
    v.addEventListener("playing", function () {
      logFb("<video> playing at " + (Number(v.currentTime) || 0).toFixed(1) + "s vol=" + Math.round(targetVolume * 100) + "%");
      if (Date.now() < transitionGuardUntil) {
        smoothRampVolume(v);
      }
    });
    v.addEventListener("error", function () {
      var code = v.error ? v.error.code : -1;
      var msg = v.error ? v.error.message : "";
      logFb("<video> error code=" + code + " msg=" + msg);
    });
    v.addEventListener("volumechange", function () {
      if (!isRamping && Math.abs(v.volume - targetVolume) > 0.012) {
        applyMediaVolume(v, targetVolume);
      }
    });
    v.addEventListener("ended", function () {
      fireEndedOnce("video_ended", v);
    });

    try {
      if (v.paused) {
        var p = v.play();
        if (p && p.catch) {
          p.catch(function (err) { logFb("<video> autoplay play() rejected: " + err); });
        }
      } else {
        smoothRampVolume(v);
      }
    } catch (e) {
      logFb("attachVideo play threw: " + e);
    }
  }

  try {
    var obs = new MutationObserver(function () {
      var v = getVideo();
      if (v && v !== hookedVideo) {
        attachVideo(v);
      }
    });
    obs.observe(document.documentElement || document, { childList: true, subtree: true });
  } catch (e) {}

  var signInPollTimer = null;
  function checkSignedInNow() {
    if (reportedSignedIn) {
      if (signInPollTimer) { clearInterval(signInPollTimer); signInPollTimer = null; }
      return;
    }
    if (window.location.hostname !== "music.youtube.com") return;
    try {
      var loggedInCfg = window.ytcfg && window.ytcfg.get && window.ytcfg.get("LOGGED_IN") === true;
      var hasAuthCookie = /(?:^|;\s*)(?:SAPISID|__Secure-3PAPISID|APISID|SID)=/.test(document.cookie || "");
      var hasSignInLink = document.querySelector("a.sign-in-link, ytmusic-nav-bar a[href*='ServiceLogin']");
      var hasAvatar = document.querySelector("ytmusic-settings-button img, #avatar-btn, img#img.yt-img-shadow");
      if (loggedInCfg || hasAuthCookie || (hasAvatar && !hasSignInLink)) {
        reportedSignedIn = true;
        if (signInPollTimer) { clearInterval(signInPollTimer); signInPollTimer = null; }
        postIpc({ type: "session_signed_in" });
      }
    } catch (e) {}
  }
  checkSignedInNow();
  if (!reportedSignedIn) {
    signInPollTimer = setInterval(checkSignedInNow, 250);
  }

  window.freqPlayer = {
    loadVideo: function (videoId, volumePct) {
      var pct = Math.max(0, Math.min(100, Math.round(Number(volumePct))));
      targetVolume = pct / 100.0;
      transitionGuardUntil = Date.now() + 1400;
      expectedVideoId = String(videoId || "").trim();
      endedSentForVid = "";
      syncYtPlayerVolumeStorage(targetVolume);
      if (videoId) {
        var volInt = Math.round(targetVolume * 100);
        window.location.href = "https://music.youtube.com/watch?v=" + encodeURIComponent(videoId) + "#freq_vol=" + volInt;
      }
    },
    play: function () {
      var v = getVideo();
      if (v) {
        try {
          if (v.volume > targetVolume + 0.015) v.volume = 0;
          var p = v.play();
          if (p && p.catch) {
            p.catch(function (err) { logFb("freqPlayer.play rejected: " + err); });
          }
          smoothRampVolume(v);
        } catch (e) {}
      }
    },
    pause: function () {
      var v = getVideo();
      if (v) {
        try { v.pause(); } catch (e) {}
      }
    },
    seekTo: function (sec) {
      var v = getVideo();
      if (v && isFinite(sec)) {
        try { v.currentTime = Math.max(0, Number(sec)); } catch (e) {}
      }
    },
    setVolume: function (volumePct) {
      var pct = Math.max(0, Math.min(100, Math.round(Number(volumePct))));
      targetVolume = pct / 100.0;
      transitionGuardUntil = 0;
      syncYtPlayerVolumeStorage(targetVolume);
      var v = getVideo();
      if (v) {
        isRamping = false;
        if (rampTimer) { clearInterval(rampTimer); rampTimer = null; }
        applyMediaVolume(v, targetVolume);
      }
    }
  };

  function bindFallbackMediaSession() {
    if (!("mediaSession" in navigator)) return;
    var handlers = [
      ["play", function () { postIpc({ type: "media_key", action: "play_pause" }); }],
      ["pause", function () { postIpc({ type: "media_key", action: "play_pause" }); }],
      ["previoustrack", function () { postIpc({ type: "media_key", action: "prev" }); }],
      ["nexttrack", function () { postIpc({ type: "media_key", action: "next" }); }],
      ["stop", function () { postIpc({ type: "media_key", action: "stop" }); }],
      ["seekbackward", function () { postIpc({ type: "media_key", action: "seek_back" }); }],
      ["seekforward", function () { postIpc({ type: "media_key", action: "seek_fwd" }); }]
    ];
    for (var i = 0; i < handlers.length; i++) {
      try { navigator.mediaSession.setActionHandler(handlers[i][0], handlers[i][1]); } catch (e) {}
    }
  }
  bindFallbackMediaSession();
  setInterval(bindFallbackMediaSession, 3500);

  setInterval(function () {
    var v = getVideo();
    if (!v) return;
    attachVideo(v);
    enforceVolume(v);

    // Detect if YouTube Music auto-advanced internally to a different video
    try {
      var curUrlVid = new URLSearchParams(window.location.search).get("v") || "";
      if (expectedVideoId && curUrlVid && curUrlVid !== expectedVideoId) {
        fireEndedOnce("ytm_autoplay_switch_to_" + curUrlVid, v);
        return;
      }
    } catch (e) {}

    var cur = Number(v.currentTime) || 0;
    var dur = Number(v.duration) || 0;
    if (!isFinite(dur)) dur = 0;

    // Detect natural track end before YouTube Music hijacks the queue
    if (dur > 5 && cur > 0 && (v.ended || (dur - cur) <= 0.45)) {
      fireEndedOnce("near_end_" + cur.toFixed(1) + "/" + dur.toFixed(1), v);
      return;
    }

    if (lastPausedState !== v.paused) {
      lastPausedState = v.paused;
      logFb("<video> state paused=" + v.paused + " t=" + cur.toFixed(1) + "/" + dur.toFixed(1));
    }
    postIpc({
      type: "progress",
      state: v.paused ? 2 : 1,
      current_time: cur,
      duration: dur
    });
  }, 400);
})();
"##;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "cmd")]
enum PlayerCmd {
    LoadVideo { video_id: String, volume_pct: f32 },
    LoadFallback { video_id: String, volume_pct: f32 },
    Play,
    Pause,
    SeekTo { sec: f32 },
    SetVolume { volume_pct: f32 },
    SetEq { enabled: bool, preamp: f32, bands: Vec<f32> },
    OpenSessionLogin { volume_pct: f32 },
    CloseSessionLogin,
    SessionLoginCompleted,
    OpenSpotifyLogin,
    CloseSpotifyLogin,
    SpotifyLoginCompleted { display_name: String },
    SignOutSpotifySession,
    SyncStageDock {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
        visible: bool,
    },
    Shutdown,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "ev")]
pub enum PlayerEvent {
    Ready,
    FallbackActive { video_id: String },
    SessionSignedIn,
    SpotifySessionSignedIn {
        #[serde(default)]
        display_name: String,
    },
    State {
        playing: bool,
        current_time: f32,
        duration: f32,
    },
    Ended,
    Error {
        code: i32,
        #[serde(default)]
        detail: String,
    },
    DebugLog {
        category: String,
        message: String,
    },
    MediaKey {
        action: String,
    },
}

#[derive(Deserialize)]
struct RawIpcMessage {
    #[serde(rename = "type")]
    kind: String,
    state: Option<i32>,
    current_time: Option<f32>,
    duration: Option<f32>,
    code: Option<i32>,
    detail: Option<String>,
    category: Option<String>,
    message: Option<String>,
    action: Option<String>,
    display_name: Option<String>,
}

fn webview_data_dir() -> Option<PathBuf> {
    let proj = ProjectDirs::from("io", "FREQ", "FREQ")?;
    let dir = proj.data_dir().join("webview2");
    let _ = fs::create_dir_all(&dir);
    Some(dir)
}

fn spawn_local_player_server() -> Result<(String, u16), String> {
    let server = tiny_http::Server::http("127.0.0.1:0")
        .map_err(|e| format!("Failed to start local player server: {e}"))?;
    let port = server
        .server_addr()
        .to_ip()
        .map(|a| a.port())
        .ok_or_else(|| "Unable to read local player server port".to_string())?;
    let url = format!("http://127.0.0.1:{port}/player.html");

    thread::spawn(move || {
        for request in server.incoming_requests() {
            let path = request.url().split('?').next().unwrap_or("");
            if path != "/player.html" {
                let _ = request.respond(
                    tiny_http::Response::from_string("Not found").with_status_code(404),
                );
                continue;
            }
            let resp = tiny_http::Response::from_string(PLAYER_HTML)
                .with_header(
                    tiny_http::Header::from_bytes(
                        &b"Content-Type"[..],
                        &b"text/html; charset=utf-8"[..],
                    )
                    .unwrap(),
                )
                .with_header(
                    tiny_http::Header::from_bytes(&b"X-Content-Type-Options"[..], &b"nosniff"[..])
                        .unwrap(),
                )
                .with_header(
                    tiny_http::Header::from_bytes(&b"Cache-Control"[..], &b"no-store"[..]).unwrap(),
                )
                .with_header(
                    tiny_http::Header::from_bytes(&b"Referrer-Policy"[..], &b"no-referrer"[..])
                        .unwrap(),
                );
            let _ = request.respond(resp);
        }
    });

    Ok((url, port))
}

fn host_matches_domain(host: &str, domain: &str) -> bool {
    host == domain
        || (host.len() > domain.len()
            && host.ends_with(domain)
            && host.as_bytes()[host.len() - domain.len() - 1] == b'.')
}

fn is_allowed_engine_nav_url(url: &str, local_port: u16) -> bool {
    let trimmed = url.trim();
    if trimmed == "about:blank" {
        return true;
    }
    let local_prefix = format!("http://127.0.0.1:{local_port}/");
    if trimmed.starts_with(&local_prefix) {
        return true;
    }
    let lower = trimmed.to_ascii_lowercase();
    let Some(rest) = lower.strip_prefix("https://") else {
        return false;
    };
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    if authority.is_empty() || authority.contains('@') {
        return false;
    }
    let host = authority.split(':').next().unwrap_or("");
    const ALLOWED_DOMAINS: &[&str] = &[
        "youtube.com",
        "youtu.be",
        "youtube-nocookie.com",
        "ytimg.com",
        "googlevideo.com",
        "google.com",
        "googleapis.com",
        "gstatic.com",
        "googleusercontent.com",
        "spotify.com",
        "scdn.co",
        "spotifycdn.com",
    ];
    ALLOWED_DOMAINS.iter().any(|d| host_matches_domain(host, d))
}

fn redact_url_for_log(url: &str) -> String {
    url.split(['?', '#']).next().unwrap_or(url).to_string()
}

fn sanitize_js_string(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect()
}

fn emit_event_stdout(ev: &PlayerEvent) {
    if let Ok(line) = serde_json::to_string(ev) {
        let mut out = io::stdout().lock();
        let _ = writeln!(out, "{line}");
        let _ = out.flush();
    }
}

pub fn run_engine_process() {
    // Always enforce slim + autoplay flags on the dedicated audio engine WebView2 child process
    // (preserving Chromium client-side phishing protection for real Google/Spotify login pages)
    std::env::set_var(
        "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",
        "--autoplay-policy=no-user-gesture-required --disable-extensions --disable-sync --disable-background-networking --disable-component-update --disable-domain-reliability --no-pings --renderer-process-limit=1",
    );

    let (player_url, local_port) = match spawn_local_player_server() {
        Ok(res) => res,
        Err(e) => {
            emit_event_stdout(&PlayerEvent::DebugLog {
                category: "ENGINE_ERR".to_string(),
                message: e,
            });
            return;
        }
    };

    emit_event_stdout(&PlayerEvent::DebugLog {
        category: "ENGINE".to_string(),
        message: format!("Local player server ready at {player_url}"),
    });

    let event_loop = EventLoopBuilder::<PlayerCmd>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let mut wb = WindowBuilder::new()
        .with_title("FREQ — Sign in to YouTube Music Audio Session")
        .with_inner_size(LogicalSize::new(520.0, 680.0))
        .with_visible(false);

    #[cfg(target_os = "windows")]
    {
        wb = wb.with_skip_taskbar(true).with_undecorated_shadow(false);
    }

    let window = match wb.build(&event_loop) {
        Ok(w) => w,
        Err(e) => {
            emit_event_stdout(&PlayerEvent::DebugLog {
                category: "ENGINE_ERR".to_string(),
                message: format!("Window build failed: {e}"),
            });
            return;
        }
    };

    let awaiting_session_login = Arc::new(AtomicBool::new(false));
    let saw_google_auth = Arc::new(AtomicBool::new(false));
    let awaiting_spotify_login = Arc::new(AtomicBool::new(false));
    let saw_spotify_auth = Arc::new(AtomicBool::new(false));
    let nav_awaiting = Arc::clone(&awaiting_session_login);
    let nav_saw_auth = Arc::clone(&saw_google_auth);
    let nav_awaiting_sp = Arc::clone(&awaiting_spotify_login);
    let nav_saw_sp = Arc::clone(&saw_spotify_auth);
    let nav_proxy = proxy.clone();
    let ipc_awaiting = Arc::clone(&awaiting_session_login);
    let ipc_awaiting_sp = Arc::clone(&awaiting_spotify_login);
    let ipc_proxy = proxy.clone();

    let mut web_context = WebContext::new(webview_data_dir());
    let webview = match WebViewBuilder::with_web_context(&mut web_context)
        .with_url(&player_url)
        .with_autoplay(true)
        .with_initialization_script(FALLBACK_BRIDGE_JS)
        .with_navigation_handler(move |url: String| {
            let safe_log_url = redact_url_for_log(&url);
            if !is_allowed_engine_nav_url(&url, local_port) {
                emit_event_stdout(&PlayerEvent::DebugLog {
                    category: "ENGINE_NAV".to_string(),
                    message: format!("Blocked untrusted navigation to {safe_log_url}"),
                });
                return false;
            }
            emit_event_stdout(&PlayerEvent::DebugLog {
                category: "ENGINE_NAV".to_string(),
                message: format!("Navigating to {safe_log_url}"),
            });
            if nav_awaiting.load(Ordering::Relaxed) {
                if url.contains("accounts.google.com") || url.contains("accounts.youtube.com") {
                    nav_saw_auth.store(true, Ordering::Relaxed);
                } else if url.starts_with("https://music.youtube.com")
                    && nav_saw_auth.load(Ordering::Relaxed)
                {
                    nav_awaiting.store(false, Ordering::Relaxed);
                    let _ = nav_proxy.send_event(PlayerCmd::SessionLoginCompleted);
                }
            }
            if nav_awaiting_sp.load(Ordering::Relaxed) {
                if url.contains("accounts.spotify.com")
                    || url.contains("challenge.spotify.com")
                    || url.contains("login.spotify.com")
                {
                    nav_saw_sp.store(true, Ordering::Relaxed);
                } else if url.starts_with("https://open.spotify.com")
                    && nav_saw_sp.load(Ordering::Relaxed)
                {
                    let flag = Arc::clone(&nav_awaiting_sp);
                    let px = nav_proxy.clone();
                    thread::spawn(move || {
                        thread::sleep(std::time::Duration::from_millis(3600));
                        if flag.swap(false, Ordering::SeqCst) {
                            let _ = px.send_event(PlayerCmd::SpotifyLoginCompleted {
                                display_name: String::new(),
                            });
                        }
                    });
                }
            }
            true
        })
        .with_ipc_handler(move |req| {
            let body = req.body();
            if let Ok(msg) = serde_json::from_str::<RawIpcMessage>(body) {
                match msg.kind.as_str() {
                    "ready" => emit_event_stdout(&PlayerEvent::Ready),
                    "session_signed_in" => {
                        // CRITICAL FIX: Only emit SessionSignedIn when the user actually opened
                        // the session login flow. During normal fallback playback on music.youtube.com,
                        // emitting this caused main.rs to call close_session_login() and kill audio!
                        if ipc_awaiting.load(Ordering::Relaxed) {
                            emit_event_stdout(&PlayerEvent::SessionSignedIn);
                        }
                    }
                    "spotify_session_signed_in" => {
                        if ipc_awaiting_sp.swap(false, Ordering::SeqCst) {
                            let _ = ipc_proxy.send_event(PlayerCmd::SpotifyLoginCompleted {
                                display_name: msg.display_name.unwrap_or_default(),
                            });
                        }
                    }
                    "state" | "progress" => {
                        let st = msg.state.unwrap_or(-1);
                        let playing = st == 1 || st == 3;
                        emit_event_stdout(&PlayerEvent::State {
                            playing,
                            current_time: msg.current_time.unwrap_or(0.0),
                            duration: msg.duration.unwrap_or(0.0),
                        });
                    }
                    "ended" => emit_event_stdout(&PlayerEvent::Ended),
                    "media_key" => {
                        if let Some(act) = msg.action {
                            emit_event_stdout(&PlayerEvent::MediaKey { action: act });
                        }
                    }
                    "error" => emit_event_stdout(&PlayerEvent::Error {
                        code: msg.code.unwrap_or(-1),
                        detail: msg.detail.unwrap_or_default(),
                    }),
                    "debug_log" => emit_event_stdout(&PlayerEvent::DebugLog {
                        category: msg.category.unwrap_or_else(|| "ENGINE_JS".to_string()),
                        message: msg.message.unwrap_or_default(),
                    }),
                    _ => {}
                }
            }
        })
        .build(&window)
    {
        Ok(wv) => wv,
        Err(e) => {
            emit_event_stdout(&PlayerEvent::DebugLog {
                category: "ENGINE_ERR".to_string(),
                message: format!("WebView build failed: {e}"),
            });
            return;
        }
    };

    let stdin_proxy = proxy.clone();
    thread::spawn(move || {
        let stdin = io::stdin();
        for line in stdin.lock().lines() {
            match line {
                Ok(text) => {
                    let trimmed = text.trim();
                    if trimmed.is_empty() {
                        continue;
                    }
                    if let Ok(cmd) = serde_json::from_str::<PlayerCmd>(trimmed) {
                        if stdin_proxy.send_event(cmd).is_err() {
                            break;
                        }
                    }
                }
                Err(_) => break,
            }
        }
        let _ = stdin_proxy.send_event(PlayerCmd::Shutdown);
    });

    let mut on_player_page = true;
    let mut dock_visible = false;

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => {
                window.set_visible(false);
                awaiting_session_login.store(false, Ordering::Relaxed);
                awaiting_spotify_login.store(false, Ordering::Relaxed);
            }
            Event::UserEvent(cmd) => match cmd {
                PlayerCmd::LoadVideo {
                    video_id,
                    volume_pct,
                } => {
                    let clean_id = sanitize_js_string(&video_id);
                    if !clean_id.is_empty() {
                        let vol = volume_pct.clamp(0.0, 100.0).round() as u32;
                        if !on_player_page {
                            let _ = webview.evaluate_script(
                                "try { window.onbeforeunload = null; var v = document.querySelector('video'); if (v) v.pause(); } catch(e) {}",
                            );
                            let url_with_vid = format!("{player_url}?v={clean_id}&vol={vol}");
                            let _ = webview.load_url(&url_with_vid);
                            on_player_page = true;
                        } else {
                            let js = format!(
                                "if (window.freqPlayer) window.freqPlayer.loadVideo('{clean_id}', {vol});"
                            );
                            let _ = webview.evaluate_script(&js);
                        }
                    }
                }
                PlayerCmd::LoadFallback {
                    video_id,
                    volume_pct,
                } => {
                    let clean_id = sanitize_js_string(&video_id);
                    if !clean_id.is_empty() {
                        let _ = webview.evaluate_script(
                            "try { window.onbeforeunload = null; var v = document.querySelector('video'); if (v) v.pause(); } catch(e) {}",
                        );
                        on_player_page = false;
                        let vol = volume_pct.clamp(0.0, 100.0).round() as u32;
                        let url = format!("https://music.youtube.com/watch?v={clean_id}#freq_vol={vol}");
                        let _ = webview.load_url(&url);
                        emit_event_stdout(&PlayerEvent::FallbackActive {
                            video_id: clean_id,
                        });
                    }
                }
                PlayerCmd::Play => {
                    let _ = webview.evaluate_script(
                        "if (window.freqPlayer) window.freqPlayer.play();",
                    );
                }
                PlayerCmd::Pause => {
                    let _ = webview.evaluate_script(
                        "if (window.freqPlayer) window.freqPlayer.pause();",
                    );
                }
                PlayerCmd::SeekTo { sec } => {
                    let js = format!(
                        "if (window.freqPlayer) window.freqPlayer.seekTo({});",
                        sec.max(0.0)
                    );
                    let _ = webview.evaluate_script(&js);
                }
                PlayerCmd::SetVolume { volume_pct } => {
                    let js = format!(
                        "if (window.freqPlayer) window.freqPlayer.setVolume({});",
                        volume_pct.clamp(0.0, 100.0)
                    );
                    let _ = webview.evaluate_script(&js);
                }
                PlayerCmd::SetEq { enabled, preamp, bands } => {
                    let clean_bands: Vec<f32> = (0..10)
                        .map(|i| bands.get(i).copied().unwrap_or(0.0).clamp(-12.0, 12.0))
                        .collect();
                    let cfg_json = serde_json::json!({
                        "enabled": enabled,
                        "preamp": preamp.clamp(-12.0, 12.0),
                        "bands": clean_bands,
                    })
                    .to_string();
                    let js = format!(
                        r#"(function(cfg){{
                            window.__freqEqCfg = cfg;
                            if (!window.__freqApplyEq) {{
                                const FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
                                window.__freqApplyEq = function(c) {{
                                    try {{
                                        const v = document.querySelector('video');
                                        if (!v) return;
                                        if (!v.__freqEqGraph) {{
                                            const AC = window.AudioContext || window.webkitAudioContext;
                                            if (!AC) return;
                                            const ctx = window.__freqAudioCtx || new AC();
                                            window.__freqAudioCtx = ctx;
                                            const src = ctx.createMediaElementSource(v);
                                            const preampNode = ctx.createGain();
                                            const filters = FREQS.map(function(f, idx) {{
                                                const b = ctx.createBiquadFilter();
                                                b.type = idx === 0 ? 'lowshelf' : (idx === FREQS.length - 1 ? 'highshelf' : 'peaking');
                                                b.frequency.value = f;
                                                b.Q.value = 1.4;
                                                b.gain.value = 0;
                                                return b;
                                            }});
                                            const comp = ctx.createDynamicsCompressor();
                                            comp.threshold.value = -18;
                                            comp.knee.value = 24;
                                            comp.ratio.value = 4;
                                            comp.attack.value = 0.005;
                                            comp.release.value = 0.25;
                                            const analyser = ctx.createAnalyser();
                                            analyser.fftSize = 2048;
                                            src.connect(preampNode);
                                            let last = preampNode;
                                            for (let i = 0; i < filters.length; i++) {{
                                                last.connect(filters[i]);
                                                last = filters[i];
                                            }}
                                            last.connect(comp);
                                            comp.connect(analyser);
                                            analyser.connect(ctx.destination);
                                            v.__freqEqGraph = {{ ctx: ctx, preamp: preampNode, filters: filters, comp: comp, analyser: analyser }};
                                            if (!window.__freqDbTimer) {{
                                                const buf = new Float32Array(analyser.fftSize);
                                                let lastLoggedSrc = '';
                                                window.__freqDbTimer = setInterval(function() {{
                                                    try {{
                                                        if (!v || v.paused || v.currentTime < 5) return;
                                                        analyser.getFloatTimeDomainData(buf);
                                                        let sumSq = 0, peak = 0;
                                                        for (let i = 0; i < buf.length; i++) {{
                                                            const a = Math.abs(buf[i]);
                                                            if (a > peak) peak = a;
                                                            sumSq += buf[i] * buf[i];
                                                        }}
                                                        const rms = Math.sqrt(sumSq / buf.length);
                                                        if (rms < 1e-5) return;
                                                        const rmsDb = Number((20 * Math.log10(rms)).toFixed(1));
                                                        const peakDb = Number((20 * Math.log10(Math.max(peak, 1e-6))).toFixed(1));
                                                        window.__freqAudioTelemetry = {{ rmsDb: rmsDb, peakDb: peakDb, sampleRate: ctx.sampleRate, ts: Date.now() }};
                                                        const curSrc = v.currentSrc || location.href;
                                                        if (curSrc !== lastLoggedSrc) {{
                                                            lastLoggedSrc = curSrc;
                                                            console.log('[FREQ Audio] RMS: ' + rmsDb + ' dBFS | Peak: ' + peakDb + ' dBFS | ' + ctx.sampleRate + ' Hz');
                                                        }}
                                                    }} catch (_) {{}}
                                                }}, 2000);
                                            }}
                                        }}
                                        const g = v.__freqEqGraph;
                                        if (g.ctx.state === 'suspended') {{ g.ctx.resume().catch(function(){{}}); }}
                                        const now = g.ctx.currentTime;
                                        const preGain = c.enabled ? Math.pow(10, (Number(c.preamp) || 0) / 20) : 1.0;
                                        g.preamp.gain.setTargetAtTime(preGain, now, 0.015);
                                        for (let i = 0; i < g.filters.length; i++) {{
                                            const db = c.enabled ? (Number(c.bands[i]) || 0) : 0;
                                            g.filters[i].gain.setTargetAtTime(db, now, 0.015);
                                        }}
                                    }} catch (e) {{}}
                                }};
                                document.addEventListener('playing', function() {{
                                    if (window.__freqEqCfg && window.__freqEqCfg.enabled && window.__freqApplyEq) {{
                                        window.__freqApplyEq(window.__freqEqCfg);
                                    }}
                                }}, true);
                            }}
                            window.__freqApplyEq(cfg);
                        }})({cfg_json});"#
                    );
                    let _ = webview.evaluate_script(&js);
                }
                PlayerCmd::OpenSessionLogin { volume_pct } => {
                    on_player_page = false;
                    awaiting_spotify_login.store(false, Ordering::Relaxed);
                    saw_google_auth.store(false, Ordering::Relaxed);
                    awaiting_session_login.store(true, Ordering::Relaxed);
                    let vol = volume_pct.clamp(0.0, 100.0).round() as u32;
                    let url = format!(
                        "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fmusic.youtube.com%2F%23freq_vol%3D{vol}"
                    );
                    window.set_title("FREQ — Sign in to YouTube Music Audio Session");
                    window.set_decorations(true);
                    window.set_inner_size(LogicalSize::new(520.0, 680.0));
                    let _ = webview.load_url(&url);
                    window.set_visible(true);
                    window.set_focus();
                }
                PlayerCmd::SessionLoginCompleted => {
                    window.set_visible(false);
                    awaiting_session_login.store(false, Ordering::Relaxed);
                    emit_event_stdout(&PlayerEvent::SessionSignedIn);
                }
                PlayerCmd::CloseSessionLogin => {
                    window.set_visible(false);
                    awaiting_session_login.store(false, Ordering::Relaxed);
                    if !on_player_page {
                        let _ = webview.evaluate_script(
                            "try { window.onbeforeunload = null; var v = document.querySelector('video'); if (v) v.pause(); } catch(e) {}",
                        );
                        let _ = webview.load_url(&player_url);
                        on_player_page = true;
                    }
                }
                PlayerCmd::OpenSpotifyLogin => {
                    on_player_page = false;
                    awaiting_session_login.store(false, Ordering::Relaxed);
                    saw_spotify_auth.store(false, Ordering::Relaxed);
                    awaiting_spotify_login.store(true, Ordering::Relaxed);
                    window.set_title("FREQ — Sign in to Spotify");
                    window.set_decorations(true);
                    window.set_inner_size(LogicalSize::new(520.0, 700.0));
                    let _ = webview.load_url(
                        "https://accounts.spotify.com/en/login?continue=https%3A%2F%2Fopen.spotify.com%2F",
                    );
                    window.set_visible(true);
                    window.set_focus();
                }
                PlayerCmd::SpotifyLoginCompleted { display_name } => {
                    window.set_visible(false);
                    awaiting_spotify_login.store(false, Ordering::Relaxed);
                    if !on_player_page {
                        let _ = webview.load_url(&player_url);
                        on_player_page = true;
                    }
                    emit_event_stdout(&PlayerEvent::SpotifySessionSignedIn { display_name });
                }
                PlayerCmd::CloseSpotifyLogin => {
                    window.set_visible(false);
                    awaiting_spotify_login.store(false, Ordering::Relaxed);
                    if !on_player_page {
                        let _ = webview.load_url(&player_url);
                        on_player_page = true;
                    }
                }
                PlayerCmd::SignOutSpotifySession => {
                    window.set_visible(false);
                    awaiting_spotify_login.store(false, Ordering::Relaxed);
                    on_player_page = false;
                    let _ = webview.load_url("https://accounts.spotify.com/en/logout");
                }
                PlayerCmd::SyncStageDock {
                    x,
                    y,
                    width,
                    height,
                    visible,
                } => {
                    if !awaiting_session_login.load(Ordering::Relaxed)
                        && !awaiting_spotify_login.load(Ordering::Relaxed)
                    {
                        if visible {
                            window.set_outer_position(LogicalPosition::new(x, y));
                            window.set_inner_size(LogicalSize::new(width.max(200.0), height.max(120.0)));
                            if !dock_visible {
                                window.set_decorations(false);
                                window.set_always_on_top(true);
                                window.set_visible(true);
                                dock_visible = true;
                            }
                        } else if dock_visible {
                            window.set_always_on_top(false);
                            window.set_visible(false);
                            dock_visible = false;
                        }
                    }
                }
                PlayerCmd::Shutdown => {
                    *control_flow = ControlFlow::Exit;
                }
            },
            _ => {}
        }
    });
}

pub struct YouTubePlayerBridge {
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    event_tx: Sender<PlayerEvent>,
    pub login_window_open: bool,
    pub spotify_login_window_open: bool,
    last_eq: Option<(bool, f32, Vec<f32>)>,
}

impl YouTubePlayerBridge {
    pub fn spawn() -> (Self, Receiver<PlayerEvent>) {
        // Lazy-spawn: defer starting the secondary --engine WebView2 process until playback or
        // session login is actually requested so Launcher Hub & idle startup stay lightweight.
        let (event_tx, event_rx) = mpsc::channel::<PlayerEvent>();
        logger::log_step("YouTubePlayerBridge initialized (lazy --engine spawn enabled).");
        (
            Self {
                child: None,
                stdin: None,
                event_tx,
                login_window_open: false,
                spotify_login_window_open: false,
                last_eq: None,
            },
            event_rx,
        )
    }

    fn ensure_spawned(&mut self) {
        if self.child.is_some() && self.stdin.is_some() {
            return;
        }
        logger::log_step("Lazy-starting headless YouTubePlayerBridge (--engine child process)...");
        let exe = match std::env::current_exe() {
            Ok(p) => p,
            Err(e) => {
                logger::log_error_always(&format!("Could not resolve current_exe: {e}"));
                return;
            }
        };

        let mut cmd = Command::new(exe);
        cmd.arg("--engine")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());

        #[cfg(target_os = "windows")]
        {
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(e) => {
                logger::log_error_always(&format!("Failed to spawn headless audio engine: {e}"));
                return;
            }
        };

        let stdin = child.stdin.take();
        if let Some(stdout) = child.stdout.take() {
            let tx = self.event_tx.clone();
            thread::spawn(move || {
                let reader = BufReader::new(stdout);
                for line in reader.lines().map_while(Result::ok) {
                    if let Ok(ev) = serde_json::from_str::<PlayerEvent>(line.trim()) {
                        let _ = tx.send(ev);
                    }
                }
            });
        }

        self.child = Some(child);
        self.stdin = stdin;
        logger::log_step("Headless audio engine spawned cleanly on demand.");
        self.replay_cached_eq();
    }

    fn replay_cached_eq(&mut self) {
        if let Some((enabled, preamp, bands)) = self.last_eq.clone() {
            if enabled {
                self.send_cmd(PlayerCmd::SetEq { enabled, preamp, bands });
            }
        }
    }

    fn send_cmd(&mut self, cmd: PlayerCmd) {
        if let Some(stdin) = self.stdin.as_mut() {
            if let Ok(line) = serde_json::to_string(&cmd) {
                let _ = writeln!(stdin, "{line}");
                let _ = stdin.flush();
            }
        }
    }

    pub fn load_video(&mut self, video_id: &str, volume: f32) {
        self.ensure_spawned();
        logger::log_event("PLAYER", &format!("LoadVideo video_id={video_id} vol={:.0}%", volume * 100.0));
        self.send_cmd(PlayerCmd::LoadVideo {
            video_id: video_id.to_string(),
            volume_pct: volume.clamp(0.0, 1.0) * 100.0,
        });
        self.replay_cached_eq();
    }

    pub fn load_fallback(&mut self, video_id: &str, volume: f32) {
        self.ensure_spawned();
        logger::log_event("FALLBACK", &format!("LoadFallback video_id={video_id} vol={:.0}%", volume * 100.0));
        self.send_cmd(PlayerCmd::LoadFallback {
            video_id: video_id.to_string(),
            volume_pct: volume.clamp(0.0, 1.0) * 100.0,
        });
        self.replay_cached_eq();
    }

    pub fn play(&mut self) {
        self.ensure_spawned();
        logger::log_event("PLAYER", "Play");
        self.send_cmd(PlayerCmd::Play);
    }

    pub fn pause(&mut self) {
        if self.child.is_none() {
            return;
        }
        logger::log_event("PLAYER", "Pause");
        self.send_cmd(PlayerCmd::Pause);
    }

    pub fn seek_to(&mut self, sec: f32) {
        if self.child.is_none() {
            return;
        }
        logger::log_event("PLAYER", &format!("SeekTo {sec:.1}s"));
        self.send_cmd(PlayerCmd::SeekTo { sec });
    }

    pub fn set_volume(&mut self, volume: f32) {
        if self.child.is_none() {
            return;
        }
        self.send_cmd(PlayerCmd::SetVolume {
            volume_pct: volume.clamp(0.0, 1.0) * 100.0,
        });
    }

    pub fn open_session_login(&mut self, volume: f32) {
        self.ensure_spawned();
        self.login_window_open = true;
        logger::log_event("AUTH", "Opening YouTube Music Audio Session login window");
        self.send_cmd(PlayerCmd::OpenSessionLogin {
            volume_pct: volume.clamp(0.0, 1.0) * 100.0,
        });
    }

    pub fn close_session_login(&mut self) {
        if self.login_window_open {
            self.login_window_open = false;
            logger::log_event("AUTH", "Closing Audio Session login window -> returning to headless mode");
        }
        if self.child.is_some() {
            self.send_cmd(PlayerCmd::CloseSessionLogin);
        }
    }

    pub fn set_eq(&mut self, enabled: bool, preamp: f32, bands: Vec<f32>) {
        let clamped_preamp = preamp.clamp(-12.0, 12.0);
        let clamped_bands: Vec<f32> = bands.into_iter().take(10).map(|b| b.clamp(-12.0, 12.0)).collect();
        self.last_eq = Some((enabled, clamped_preamp, clamped_bands.clone()));
        if self.child.is_none() {
            return;
        }
        self.send_cmd(PlayerCmd::SetEq {
            enabled,
            preamp: clamped_preamp,
            bands: clamped_bands,
        });
    }

    pub fn open_spotify_login(&mut self) {
        self.ensure_spawned();
        self.spotify_login_window_open = true;
        logger::log_event("AUTH", "Opening standard Spotify email + 2FA login window");
        self.send_cmd(PlayerCmd::OpenSpotifyLogin);
    }

    pub fn close_spotify_login(&mut self) {
        if self.spotify_login_window_open {
            self.spotify_login_window_open = false;
            logger::log_event("AUTH", "Closing Spotify login window");
        }
        if self.child.is_some() {
            self.send_cmd(PlayerCmd::CloseSpotifyLogin);
        }
    }

    pub fn sign_out_spotify_session(&mut self) {
        self.spotify_login_window_open = false;
        if self.child.is_none() {
            return;
        }
        logger::log_event("AUTH", "Signing out local Spotify WebView2 session");
        self.send_cmd(PlayerCmd::SignOutSpotifySession);
    }
}

impl Drop for YouTubePlayerBridge {
    fn drop(&mut self) {
        if self.child.is_some() {
            self.send_cmd(PlayerCmd::Shutdown);
        }
        self.stdin = None;
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
        }
    }
}
