(() => {
  const KEY = "freq_friends_state_v1";

  function genCode() {
    return "FREQ-" + Math.random().toString(36).slice(2, 6).toUpperCase();
  }

  function defaultState() {
    return {
      enabled: false,
      handle: "",
      inviteCode: genCode(),
      lobbyCode: "",
      lobbyRole: "host",
      lobbyCollapsed: false,
      lobbyMessages: [],
      friends: [],
      activeFriendId: null,
      messages: {}
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) return { ...defaultState(), ...JSON.parse(raw) };
    } catch {}
    return defaultState();
  }

  function saveState(st) {
    try { localStorage.setItem(KEY, JSON.stringify(st)); } catch {}
  }

  function esc(s) {
    return String(s || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function getNowPlayingText() {
    const t = document.querySelector("#mini-title, .mini-title, .now-title, .player-title")?.textContent?.trim();
    const a = document.querySelector("#mini-sub, .mini-sub, .now-artist, .player-artist")?.textContent?.trim();
    if (!t || t === "Nothing playing" || t === "Search or pick a song to start listening") return null;
    const cleanSub = (a && a !== "Search or pick a song to start listening") ? a : "";
    return cleanSub ? `${t} — ${cleanSub}` : t;
  }

  function isAlreadyFriend(handle) {
    const norm = String(handle || "").trim().toLowerCase();
    if (!norm) return true;
    const me = String(state.handle || "@you").trim().toLowerCase();
    if (norm === me || norm === "@you") return true;
    return state.friends.some((f) => String(f.handle || "").trim().toLowerCase() === norm);
  }

  function syncFriendsAch() {
    window.FreqAchievements?.setMax?.("friendsCount", Array.isArray(state.friends) ? state.friends.length : 0);
  }

  function addFriendByHandle(handle) {
    let val = String(handle || "").trim();
    if (!val) return false;
    if (!val.startsWith("@") && !val.toUpperCase().startsWith("FREQ-")) val = "@" + val;
    if (isAlreadyFriend(val)) return false;
    const id = "f_" + Date.now() + "_" + Math.random().toString(36).slice(2, 5);
    state.friends.push({ id, handle: val, online: true, listening: "" });
    state.activeFriendId = id;
    state.messages[id] = [];
    saveState(state);
    syncFriendsAch();
    renderLobbyDock();
    renderCard();
    return true;
  }

  function removeFriendById(id) {
    const idx = state.friends.findIndex((f) => f.id === id);
    if (idx < 0) return;
    state.friends.splice(idx, 1);
    delete state.messages[id];
    if (state.activeFriendId === id) {
      state.activeFriendId = state.friends[0]?.id || null;
    }
    saveState(state);
    renderLobbyDock();
    renderCard();
  }

  function closeHandleMenu() {
    document.getElementById("fr-handle-menu")?.remove();
  }

  function openHandleMenu(e, handle) {
    e.preventDefault();
    closeHandleMenu();
    const norm = String(handle || "").trim();
    if (!norm) return;
    const canAdd = !isAlreadyFriend(norm);

    const menu = document.createElement("div");
    menu.id = "fr-handle-menu";
    menu.className = "fr-context-menu";
    menu.style.left = Math.min(e.clientX, window.innerWidth - 190) + "px";
    menu.style.top = Math.min(e.clientY, window.innerHeight - 130) + "px";
    menu.innerHTML = `
      <div class="fr-ctx-head">${esc(norm)}</div>
      ${canAdd ? `<button type="button" class="fr-ctx-item" data-act="add">+ Add Friend</button>` : `<div class="fr-ctx-muted">Already in Friends / You</div>`}
      <button type="button" class="fr-ctx-item" data-act="copy">Copy @handle</button>
    `;
    document.body.appendChild(menu);

    menu.querySelector('[data-act="add"]')?.addEventListener("click", () => {
      addFriendByHandle(norm);
      closeHandleMenu();
    });
    menu.querySelector('[data-act="copy"]')?.addEventListener("click", () => {
      navigator.clipboard?.writeText(norm).catch(() => {});
      closeHandleMenu();
    });
    setTimeout(() => {
      document.addEventListener("click", closeHandleMenu, { once: true });
      document.addEventListener("contextmenu", closeHandleMenu, { once: true });
    }, 0);
  }

  let state = loadState();

  function isLauncherVisible() {
    const selectors = [
      "#launcher-screen",
      "#launcher-overlay", "#launcher-screen", "#launcher-modal", "#launcher",
      ".launcher-overlay", ".launcher-screen", ".launcher-modal", ".launcher-card"
    ].filter(Boolean);
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (el) {
        const cs = getComputedStyle(el);
        if (cs.display !== "none" && cs.visibility !== "hidden" && cs.opacity !== "0" && el.getBoundingClientRect().width > 0) {
          return true;
        }
      }
    }
    return false;
  }

  function renderLauncherFriendsPill(launcherOpen) {
    let pill = document.getElementById("freq-launcher-friends-pill");
    if (!launcherOpen || !state.enabled) {
      pill?.remove();
      return;
    }
    if (!pill) {
      pill = document.createElement("div");
      pill.id = "freq-launcher-friends-pill";
      pill.className = "freq-launcher-friends-pill";
      document.body.appendChild(pill);
    }
    const friends = Array.isArray(state.friends) ? state.friends : [];
    const total = friends.length;
    const onlineList = friends.filter((f) => f && f.online);
    const listeningList = onlineList.filter((f) => f.listening && String(f.listening).trim());
    const onlineCount = onlineList.length;
    const listeningCount = listeningList.length;

    const label = listeningCount > 0
      ? `${onlineCount}/${total} friends online • ${listeningCount} listening`
      : `${onlineCount}/${total} friends online`;

    const tip = onlineList.length
      ? onlineList.map((f) => f.listening ? `${f.handle}: ${f.listening}` : `${f.handle} (Online)`).join("\n")
      : (total > 0 ? "No friends online right now" : "No friends added yet");

    pill.title = tip;
    pill.innerHTML = `
      <span class="fr-launcher-dot ${onlineCount > 0 ? "is-online" : ""}"></span>
      <span class="fr-launcher-text">${esc(label)}</span>
    `;
  }
  function renderLobbyDock() {
    let dock = document.getElementById("freq-lobby-dock");
    const launcherOpen = isLauncherVisible();
    renderLauncherFriendsPill(launcherOpen);
    if (launcherOpen || !state.enabled || !state.lobbyCode) {
      dock?.remove();
      return;
    }

    if (!dock) {
      dock = document.createElement("aside");
      dock.id = "freq-lobby-dock";
      dock.className = "freq-lobby-dock";
      document.body.appendChild(dock);
    }

    const meLabel = state.handle || "@you";
    const np = getNowPlayingText() || "Nothing playing yet";
    const roleTag = state.lobbyRole === "host" ? "Host" : "Synced";

    if (state.lobbyCollapsed) {
      dock.classList.add("is-collapsed");
      dock.innerHTML = `
        <button type="button" id="fr-dock-expand" class="fr-dock-pill" title="Expand Listening Lobby">
          <span class="fr-live-dot"></span>
          <span class="fr-pill-code">Lobby ${esc(state.lobbyCode)}</span>
          <span class="fr-pill-meta">&bull; 1 listening</span>
          <span class="fr-pill-chev">&#9650;</span>
        </button>
      `;
      document.getElementById("fr-dock-expand")?.addEventListener("click", () => {
        state.lobbyCollapsed = false;
        saveState(state);
        renderLobbyDock();
      });
      return;
    }

    dock.classList.remove("is-collapsed");
    const msgs = Array.isArray(state.lobbyMessages) ? state.lobbyMessages : [];
    const msgHtml = msgs.length
      ? msgs.map((m) => `
          <div class="fr-dock-msg ${m.from === "me" ? "me" : ""}">
            <div class="fr-dock-msg-meta">
              <strong class="fr-handle-target" data-fr-handle="${esc(m.sender || meLabel)}" title="Right-click for options">${esc(m.sender || meLabel)}</strong>
              ${m.kind === "track" ? `<span class="fr-tag">Track</span>` : ""}
            </div>
            <div>${esc(m.text)}</div>
          </div>
        `).join("")
      : `<div class="fr-empty">Lobby is live. Share code <code>${esc(state.lobbyCode)}</code> with friends or drop a message below.</div>`;

    dock.innerHTML = `
      <div class="fr-dock-head">
        <div class="fr-dock-title">
          <span class="fr-live-dot"></span>
          <div>
            <div class="fr-dock-name">Listening Lobby <code>${esc(state.lobbyCode)}</code></div>
            <div class="fr-dock-sub">${esc(roleTag)} &bull; Local preview (cloud sync next)</div>
          </div>
        </div>
        <div class="fr-dock-controls">
          <button type="button" id="fr-dock-copy" class="fr-icon-btn" title="Copy Lobby Code">Copy</button>
          <button type="button" id="fr-dock-collapse" class="fr-icon-btn" title="Collapse Lobby">&mdash;</button>
          <button type="button" id="fr-dock-leave" class="fr-icon-btn danger" title="Leave Lobby">&times;</button>
        </div>
      </div>

      <div class="fr-dock-np">
        <span class="fr-dock-np-label">NOW SPINNING</span>
        <div id="fr-dock-np-text" class="fr-dock-np-text">${esc(np)}</div>
      </div>

      <div class="fr-dock-members">
        ${(() => {
          const members = [{ handle: meLabel, role: roleTag, self: true }];
          return members.map((m) => {
            const showAdd = !m.self && !isAlreadyFriend(m.handle);
            return `
              <span class="fr-member-chip" data-fr-handle="${esc(m.handle)}" title="Right-click for options">
                <span class="fr-dot online"></span>
                <span>${esc(m.handle)} (${esc(m.role)})</span>
                ${showAdd ? `<button type="button" class="fr-add-mini" data-fr-quick-add="${esc(m.handle)}" title="Add ${esc(m.handle)} as friend"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="8.5" cy="7" r="4"/><line x1="20" y1="8" x2="20" y2="14"/><line x1="23" y1="11" x2="17" y2="11"/></svg></button>` : ""}
              </span>
            `;
          }).join("");
        })()}
      </div>

      <div id="fr-dock-messages" class="fr-dock-messages">${msgHtml}</div>

      <div class="fr-dock-footer">
        <button type="button" id="fr-dock-share-np" class="fr-btn" title="Share currently playing track to lobby">Share Track</button>
        <input id="fr-dock-input" class="fr-input" type="text" placeholder="Message lobby..." />
        <button type="button" id="fr-dock-send" class="fr-btn primary">Send</button>
      </div>
    `;

    const msgBox = document.getElementById("fr-dock-messages");
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    document.getElementById("fr-dock-copy")?.addEventListener("click", () => {
      navigator.clipboard?.writeText(state.lobbyCode).catch(() => {});
    });

    document.getElementById("fr-dock-collapse")?.addEventListener("click", () => {
      state.lobbyCollapsed = true;
      saveState(state);
      renderLobbyDock();
    });

    document.getElementById("fr-dock-leave")?.addEventListener("click", () => {
      state.lobbyCode = "";
      state.lobbyMessages = [];
      state.lobbyCollapsed = false;
      saveState(state);
      renderLobbyDock();
      renderCard();
    });

    const pushLobbyMsg = (kind, text) => {
      const clean = String(text || "").trim();
      if (!clean) return;
      if (!Array.isArray(state.lobbyMessages)) state.lobbyMessages = [];
      state.lobbyMessages.push({
        from: "me",
        sender: state.handle || "@you",
        kind,
        text: clean,
        ts: Date.now()
      });
      saveState(state);
      window.FreqAchievements?.bump?.("socialMessages");
      if (kind === "track") window.FreqAchievements?.bump?.("tracksShared");
      renderLobbyDock();
      document.getElementById("fr-dock-input")?.focus();
    };

    document.getElementById("fr-dock-share-np")?.addEventListener("click", () => {
      const cur = getNowPlayingText();
      pushLobbyMsg("track", cur ? `Spinning: ${cur}` : "Nothing playing yet.");
    });

    const sendLobbyInput = () => {
      const inp = document.getElementById("fr-dock-input");
      if (inp && inp.value.trim()) pushLobbyMsg("text", inp.value);
    };

    document.getElementById("fr-dock-send")?.addEventListener("click", sendLobbyInput);
    document.getElementById("fr-dock-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendLobbyInput();
      }
    });
  }

  function ensureCardMounted() {
    const main = document.getElementById("main-view");
    if (!main) return null;
    const isSocials = !!main.querySelector(".dc-connect-panel, .dc-account-bar, .socials-grid, .socials-field");
    if (!isSocials) {
      document.getElementById("freq-friends-card")?.remove();
      return null;
    }
    let card = document.getElementById("freq-friends-card");
    if (!card) {
      card = document.createElement("section");
      card.id = "freq-friends-card";
      card.className = "panel-box freq-friends-card";
      main.appendChild(card);
    }
    return card;
  }

  function renderCard() {
    renderLobbyDock();
    const card = ensureCardMounted();
    if (!card) return;

    if (!state.enabled) {
      card.innerHTML = `
        <div class="fr-invite-hero">
          <div class="fr-hero-badge" aria-hidden="true">
            <svg viewBox="0 0 64 64" width="44" height="44" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
              <path d="M26 15V7l11-2v8" />
              <circle cx="23.5" cy="15.5" r="2.5" fill="currentColor" stroke="none" />
              <circle cx="34.5" cy="13.5" r="2.5" fill="currentColor" stroke="none" />
              <path d="M46 17v-6l5-1.2" />
              <circle cx="44" cy="17.5" r="2" fill="currentColor" stroke="none" />
              <circle cx="15" cy="31" r="4.5" />
              <path d="M7.5 47c0-4.6 3.4-8 7.5-8 2.1 0 4 .9 5.3 2.3" />
              <circle cx="49" cy="31" r="4.5" />
              <path d="M56.5 47c0-4.6-3.4-8-7.5-8-2.1 0-4 .9-5.3 2.3" />
              <circle cx="32" cy="27.5" r="5.5" />
              <path d="M21.5 50c0-6 4.7-10.5 10.5-10.5S42.5 44 42.5 50" />
            </svg>
          </div>
          <div class="fr-hero-copy">
            <h3>Listen Together with FREQ Friends</h3>
            <p class="fr-sub">Add friends by <code>@handle</code>, see what they're spinning live, quick-share tracks, and sync up in shared listening lobbies.</p>
            <div class="fr-hero-pills">
              <span>Live Listening Status</span>
              <span>Synced Lobbies</span>
              <span>Quick Track Share</span>
              <span>Lightweight Chat</span>
            </div>
          </div>
          <button type="button" id="fr-btn-enable" class="fr-btn primary fr-hero-cta">Enable Friends</button>
        </div>
      `;
      document.getElementById("fr-btn-enable")?.addEventListener("click", () => {
        state.enabled = true;
        saveState(state);
        renderCard();
      });
      return;
    }

    const activeFriend = state.friends.find((f) => f.id === state.activeFriendId) || state.friends[0] || null;
    if (activeFriend && !state.activeFriendId) state.activeFriendId = activeFriend.id;
    const thread = activeFriend ? (state.messages[activeFriend.id] || []) : [];

    const friendRows = state.friends.length
      ? state.friends.map((f) => `
          <div class="fr-friend-row ${activeFriend?.id === f.id ? "active" : ""}" data-fr-id="${esc(f.id)}" data-fr-handle="${esc(f.handle)}" role="button" tabindex="0" title="Click to chat · Right-click for options">
            <span class="fr-dot ${f.online ? "online" : ""}"></span>
            <div class="fr-f-meta">
              <div class="fr-f-name">${esc(f.handle)}</div>
              <div class="fr-f-status">${esc(f.listening || (f.online ? "Online" : "Offline"))}</div>
            </div>
            <button type="button" class="fr-icon-btn danger fr-rm-friend" data-fr-remove="${esc(f.id)}" title="Remove ${esc(f.handle)}" aria-label="Remove ${esc(f.handle)}">&times;</button>
          </div>
        `).join("")
      : `<div class="fr-empty">No friends added yet. Share your invite code or add a friend's <code>@handle</code>.</div>`;

    const msgRows = thread.length
      ? thread.map((m) => `
          <div class="fr-msg ${m.from === "me" ? "me" : "them"}">
            <span class="fr-msg-kind">${m.kind === "track" ? "Track" : m.kind === "lobby" ? "Lobby Invite" : ""}</span>
            <div>${esc(m.text)}</div>
          </div>
        `).join("")
      : `<div class="fr-empty">No messages yet. Quick-share your current track or send a lobby invite.</div>`;

    card.innerHTML = `
      <div class="fr-header">
        <div>
          <h3>FREQ Friends &amp; Listening Lobbies</h3>
          <p class="fr-sub">Handle: <strong>${esc(state.handle || "Not set yet")}</strong> &bull; Invite code: <code>${esc(state.inviteCode)}</code></p>
        </div>
        <div class="fr-actions">
          <button type="button" id="fr-btn-copy-invite" class="fr-btn">Copy Invite</button>
          <button type="button" id="fr-btn-rotate-invite" class="fr-btn" title="Invalidate old invite code for privacy">Rotate Code</button>
          <button type="button" id="fr-btn-disable" class="fr-btn">Disable</button>
        </div>
      </div>

      <div class="fr-setup-row">
        <input id="fr-handle-input" class="fr-input" type="text" placeholder="Change your @handle anytime" value="${esc(state.handle)}" />
        <button type="button" id="fr-btn-save-handle" class="fr-btn">Save Handle</button>
        <input id="fr-add-input" class="fr-input" type="text" placeholder="Add friend @handle or code" />
        <button type="button" id="fr-btn-add" class="fr-btn primary">+ Add Friend</button>
      </div>

      <div class="fr-lobby-bar">
        <span><strong>Listening Lobby:</strong> ${state.lobbyCode ? `Active (<code>${esc(state.lobbyCode)}</code>)` : "No active lobby"}</span>
        <div class="fr-actions">
          ${state.lobbyCode ? `
            <button type="button" id="fr-btn-open-lobby" class="fr-btn primary">${state.lobbyCollapsed ? "Open Lobby" : "Lobby Open"}</button>
            <button type="button" id="fr-btn-host-lobby" class="fr-btn">New Code</button>
            <button type="button" id="fr-btn-leave-lobby" class="fr-btn">Leave</button>
          ` : `
            <input id="fr-join-code-input" class="fr-input fr-join-input" type="text" placeholder="FREQ-XXXX" maxlength="12" />
            <button type="button" id="fr-btn-join-lobby" class="fr-btn">Join Lobby</button>
            <button type="button" id="fr-btn-host-lobby" class="fr-btn primary">Host Lobby</button>
          `}
        </div>
      </div>

      <div class="fr-grid">
        <div class="fr-list">${friendRows}</div>
        <div class="fr-chat">
          <div class="fr-chat-head">${activeFriend ? `Chat with <strong>${esc(activeFriend.handle)}</strong>` : "Select or add a friend to chat"}</div>
          <div class="fr-messages">${msgRows}</div>
          ${activeFriend ? `
            <div class="fr-chat-actions">
              <button type="button" id="fr-btn-share-track" class="fr-btn">Quick Share Track</button>
              <button type="button" id="fr-btn-send-lobby" class="fr-btn">Invite to Lobby</button>
            </div>
            <div class="fr-chat-input-row">
              <input id="fr-msg-input" class="fr-input" type="text" placeholder="Send a quick message..." />
              <button type="button" id="fr-btn-send-msg" class="fr-btn primary">Send</button>
            </div>
          ` : ""}
        </div>
      </div>
    `;

    document.getElementById("fr-btn-disable")?.addEventListener("click", () => {
      state.enabled = false;
      saveState(state);
      renderCard();
    });

    document.getElementById("fr-btn-copy-invite")?.addEventListener("click", () => {
      const txt = `Join me on FREQ! Add me with code ${state.inviteCode}${state.handle ? ` (${state.handle})` : ""}`;
      navigator.clipboard?.writeText(txt).catch(() => {});
    });

    document.getElementById("fr-btn-rotate-invite")?.addEventListener("click", () => {
      state.inviteCode = genCode();
      saveState(state);
      renderCard();
    });

    document.getElementById("fr-btn-save-handle")?.addEventListener("click", () => {
      let h = (document.getElementById("fr-handle-input")?.value || "").trim();
      if (h && !h.startsWith("@")) h = "@" + h;
      state.handle = h;
      saveState(state);
      renderCard();
    });

    document.getElementById("fr-btn-add")?.addEventListener("click", () => {
      const inp = document.getElementById("fr-add-input");
      const val = (inp?.value || "").trim();
      if (!val) return;
      if (addFriendByHandle(val) && inp) {
        inp.value = "";
      }
    });

    document.getElementById("fr-btn-open-lobby")?.addEventListener("click", () => {
      state.lobbyCollapsed = false;
      saveState(state);
      renderCard();
    });

    document.getElementById("fr-btn-host-lobby")?.addEventListener("click", () => {
      state.lobbyCode = genCode();
      state.lobbyRole = "host";
      state.lobbyCollapsed = false;
      state.lobbyMessages = [];
      saveState(state);
      window.FreqAchievements?.bump?.("lobbiesHosted");
      renderCard();
    });

    document.getElementById("fr-btn-join-lobby")?.addEventListener("click", () => {
      let code = (document.getElementById("fr-join-code-input")?.value || "").trim().toUpperCase();
      if (!code) return;
      if (!code.startsWith("FREQ-")) code = "FREQ-" + code;
      state.lobbyCode = code;
      state.lobbyRole = "guest";
      state.lobbyCollapsed = false;
      state.lobbyMessages = [];
      saveState(state);
      window.FreqAchievements?.bump?.("lobbiesJoined");
      renderCard();
    });

    document.getElementById("fr-btn-leave-lobby")?.addEventListener("click", () => {
      state.lobbyCode = "";
      state.lobbyMessages = [];
      state.lobbyCollapsed = false;
      saveState(state);
      renderCard();
    });

    card.querySelectorAll("[data-fr-remove]").forEach((rmBtn) => {
      rmBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        removeFriendById(rmBtn.dataset.frRemove);
      });
    });

    card.querySelectorAll("[data-fr-id]").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeFriendId = btn.dataset.frId;
        saveState(state);
        renderCard();
      });
    });

    const pushMsg = (kind, text) => {
      if (!activeFriend || !text.trim()) return;
      if (!state.messages[activeFriend.id]) state.messages[activeFriend.id] = [];
      state.messages[activeFriend.id].push({ from: "me", kind, text: text.trim(), ts: Date.now() });
      saveState(state);
      window.FreqAchievements?.bump?.("socialMessages");
      if (kind === "track") window.FreqAchievements?.bump?.("tracksShared");
      renderCard();
    };

    document.getElementById("fr-btn-share-track")?.addEventListener("click", () => {
      const np = getNowPlayingText();
      pushMsg("track", np ? `Check out: ${np}` : "Sharing my current track (nothing playing yet).");
    });

    document.getElementById("fr-btn-send-lobby")?.addEventListener("click", () => {
      if (!state.lobbyCode) {
        state.lobbyCode = genCode();
        state.lobbyRole = "host";
        state.lobbyCollapsed = false;
        window.FreqAchievements?.bump?.("lobbiesHosted");
      }
      pushMsg("lobby", `Join my Listening Lobby: ${state.lobbyCode}`);
    });

    const sendFriendMsg = () => {
      const inp = document.getElementById("fr-msg-input");
      if (inp && inp.value.trim()) pushMsg("text", inp.value);
    };

    document.getElementById("fr-btn-send-msg")?.addEventListener("click", sendFriendMsg);
    document.getElementById("fr-msg-input")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        sendFriendMsg();
      }
    });
  }

  function init() {
    syncFriendsAch();
    // Delegated context-menu & quick-add listeners for lobby/friends @handles
    document.addEventListener("contextmenu", (e) => {
      const target = e.target?.closest?.("[data-fr-handle]");
      if (target?.dataset?.frHandle) {
        openHandleMenu(e, target.dataset.frHandle);
      }
    });
    document.addEventListener("click", (e) => {
      const quickAdd = e.target?.closest?.("[data-fr-quick-add]");
      if (quickAdd?.dataset?.frQuickAdd) {
        e.stopPropagation();
        addFriendByHandle(quickAdd.dataset.frQuickAdd);
      }
    });

    const main = document.getElementById("main-view");
    if (main) {
      const obs = new MutationObserver(() => {
        const isSocials = !!main.querySelector(".dc-connect-panel, .dc-account-bar, .socials-grid, .socials-field");
        const hasCard = !!document.getElementById("freq-friends-card");
        if (isSocials && !hasCard) {
          renderCard();
        } else if (!isSocials && hasCard) {
          document.getElementById("freq-friends-card")?.remove();
        }
      });
      obs.observe(main, { childList: true });
    }
    renderCard();
    // Keep the in-app lobby's Now Playing line fresh without re-rendering chat input
    let _lastLauncherState = isLauncherVisible();
    setInterval(() => {
      const nowLauncher = isLauncherVisible();
      if (nowLauncher !== _lastLauncherState) {
        _lastLauncherState = nowLauncher;
        renderLobbyDock();
      } else if (nowLauncher) {
        renderLauncherFriendsPill(true);
      }
    }, 700);
    setInterval(() => {
      const npEl = document.getElementById("fr-dock-np-text");
      if (npEl) npEl.textContent = getNowPlayingText() || "Nothing playing yet";
    }, 2500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();