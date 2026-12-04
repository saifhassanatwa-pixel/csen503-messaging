"use strict";

const $ = (id) => document.getElementById(id);

// randomUUID doesn't work on http on phones
function makeId() {
  return Date.now() + "-" + Math.random().toString(36).slice(2, 8);
}

// parse a JSON list from a message body
function parseList(body) {
  try {
    const value = JSON.parse(body);
    return Array.isArray(value) ? value : [];
  } catch (e) {
    return [];
  }
}

// make sure every field exists
function normalize(m) {
  return {
    type: String(m.type || "chat"),
    id: String(m.id || ""),
    from: String(m.from || ""),
    to: String(m.to || ""),
    group: String(m.group || ""),
    ts: Number(m.ts) || 0,
    body: m.body === undefined || m.body === null ? "" : String(m.body)
  };
}

// used only if the server doesn't serve /protocols
const fallbackProtocols = {
  json: {
    encode(msg) { return JSON.stringify(msg); },
    decode(text) {
      const msg = JSON.parse(text);
      if (!msg || typeof msg.type !== "string") throw new Error("not a message");
      return msg;
    }
  },
  text: {
    encode(msg) {
      return [msg.type.toUpperCase(), msg.id, msg.from, msg.to, msg.group, msg.ts, msg.body].join("|");
    },
    decode(line) {
      const parts = String(line).split("|");
      if (parts.length < 7) throw new Error("fewer than 6 separators");
      return {
        type: parts[0].toLowerCase(),
        id: parts[1],
        from: parts[2],
        to: parts[3],
        group: parts[4],
        ts: Number(parts[5]) || 0,
        body: parts.slice(6).join("|")
      };
    }
  }
};

// load member 3's encode/decode from the server
async function loadProtocol(name) {
  if (location.protocol.indexOf("http") === 0) {
    try {
      const mod = await import("/protocols/index.js");
      return mod.getProtocol(name);
    } catch (e) {
      console.warn("Using the built-in protocol (no /protocols/index.js yet):", e.message);
    }
  }
  return fallbackProtocols[name];
}

// everything the client keeps in memory
function freshState() {
  return {
    me: "",
    password: "",
    protocolName: "json",
    protocol: null,
    socket: null,
    demo: false,
    pendingAuth: "login",
    everLoggedIn: false,
    wantClose: false,
    reconnectTimer: null,
    online: [],
    groups: [],
    chats: {},
    unread: {},
    current: null,
    seen: new Set()
  };
}
let state = freshState();

// sent but not acked yet
const outbox = {
  pending: new Map(),
  add(msg) { this.pending.set(msg.id, msg); },
  remove(id) { this.pending.delete(id); },
  resendAll() { this.pending.forEach((msg) => send(msg)); }
};

// which chat a message belongs to (u:name or g:group)
function keyOf(msg) {
  if (msg.group) return "g:" + msg.group;
  return "u:" + (msg.from === state.me ? msg.to : msg.from);
}

// ws address, from the box or from the page itself
function serverUrl() {
  const typed = $("server").value.trim();
  if (typed) return "ws://" + typed + "/?proto=" + state.protocolName;
  if (location.protocol.indexOf("http") === 0) {
    const scheme = location.protocol === "https:" ? "wss" : "ws";
    return scheme + "://" + location.host + "/?proto=" + state.protocolName;
  }
  return "";
}

// true while the socket is open
function socketReady() {
  return state.socket !== null && state.socket.readyState === 1;
}

// encode and send, false if offline
function send(msg) {
  if (!socketReady()) return false;
  try {
    state.socket.send(state.protocol.encode(msg));
    return true;
  } catch (e) {
    console.warn("send failed:", e.message);
    return false;
  }
}

// new message with default fields
function makeMessage(fields) {
  return Object.assign({ type: "chat", id: makeId(), from: state.me, to: "", group: "", ts: Date.now(), body: "" }, fields);
}

// connect and log in when the socket opens
function openSocket() {
  clearTimeout(state.reconnectTimer);
  let ws;
  try {
    ws = state.demo ? window.createFakeSocket(state.protocol) : new WebSocket(serverUrl());
  } catch (e) {
    showLoginError("Bad server address");
    return;
  }
  state.socket = ws;
  setConn("connecting");

  ws.onopen = function () {
    send(makeMessage({ type: state.pendingAuth, body: state.password }));
  };
  ws.onmessage = function (event) { handleRaw(event.data); };
  ws.onclose = function () { handleClose(ws); };
  ws.onerror = function () {};
}

// retry every 2s unless we logged out
function handleClose(ws) {
  if (ws !== state.socket) return;
  setConn("offline");
  if (state.wantClose) return;
  if (!state.everLoggedIn) {
    showLoginError("Could not connect to the server");
    return;
  }
  setConn("connecting");
  state.reconnectTimer = setTimeout(openSocket, 2000);
}

// every message from the server comes here
function handleRaw(data) {
  let msg;
  try {
    msg = normalize(state.protocol.decode(data));
  } catch (e) {
    console.warn("bad message from server:", e.message);
    return;
  }

  switch (msg.type) {
    case "auth_ok":
      state.pendingAuth = "login";
      setConn("online");
      if ($("chat-screen").hidden) enterChat();
      state.everLoggedIn = true;
      outbox.resendAll();
      break;
    case "auth_error":
      logoutToLogin(msg.body || "Login failed");
      break;
    case "chat":
      handleChat(msg, false);
      break;
    case "ack":
      markAcked(msg.id);
      break;
    case "history":
      parseList(msg.body).forEach((m) => handleChat(normalize(m), true));
      break;
    case "users":
      state.online = parseList(msg.body).map(String);
      renderContacts();
      break;
    case "groups":
      state.groups = parseList(msg.body)
        .map((g) => (typeof g === "string" ? g : g && g.name))
        .filter(Boolean);
      renderContacts();
      break;
    case "error":
      toast(msg.body || "Server error");
      break;
    default:
      break;
  }
}

// ack it, skip if already shown
function handleChat(msg, fromHistory) {
  const mine = msg.from === state.me;
  if (!mine) {
    send(makeMessage({ type: "ack", id: msg.id, to: msg.from }));
  }
  if (state.seen.has(msg.id)) {
    if (mine) markAcked(msg.id);
    return;
  }
  state.seen.add(msg.id);

  const key = keyOf(msg);
  const entry = Object.assign({}, msg, { ts: msg.ts || Date.now(), acked: mine });
  const reordered = addToLog(key, entry);

  if (key === state.current) {
    if (reordered) renderLog(); else appendBubble(entry);
    scrollLog();
  } else if (!mine && !fromHistory) {
    state.unread[key] = (state.unread[key] || 0) + 1;
  }
  renderContacts();
}

// add to a chat, keep it sorted by time
function addToLog(key, entry) {
  if (!state.chats[key]) state.chats[key] = [];
  const list = state.chats[key];
  const last = list[list.length - 1];
  list.push(entry);
  if (last && entry.ts < last.ts) {
    list.sort((a, b) => a.ts - b.ts);
    return true;
  }
  return false;
}

// server got it -> show the tick
function markAcked(id) {
  outbox.remove(id);
  Object.keys(state.chats).forEach((key) => {
    state.chats[key].forEach((m) => { if (m.id === id) m.acked = true; });
  });
  const bubbles = $("log").children;
  for (let i = 0; i < bubbles.length; i++) {
    if (bubbles[i].dataset.id === id) {
      const tick = bubbles[i].querySelector(".tick");
      if (tick) { tick.textContent = "\u2713"; tick.title = "Received by the server"; }
    }
  }
}

// show it right away, keep it in outbox until acked
function sendChat(text) {
  if (!state.current) return;
  const kind = state.current.slice(0, 1);
  const name = state.current.slice(2);
  const msg = makeMessage({
    type: "chat",
    to: kind === "u" ? name : "",
    group: kind === "g" ? name : "",
    body: text
  });
  state.seen.add(msg.id);
  const entry = Object.assign({}, msg, { acked: false });
  addToLog(state.current, entry);
  appendBubble(entry);
  scrollLog();

  outbox.add(msg);
  send(msg);
}

// ask the server to make a group
function createGroup(name, members) {
  send(makeMessage({ type: "create_group", group: name, body: members.join(",") }));
  toast("Creating group " + name + "...");
}

// error text under the login form
function showLoginError(text) {
  $("login-error").textContent = text;
  setLoginBusy(false);
}

// lock the login buttons while connecting
function setLoginBusy(busy) {
  ["login-btn", "register-btn", "demo-btn"].forEach((id) => { $(id).disabled = busy; });
}

// login / register / demo button
async function startSession(action, demo) {
  const user = $("username").value.trim() || (demo ? "me" : "");
  const pass = $("password").value || (demo ? "demo" : "");
  if (!user || !pass) { showLoginError("Enter a username and a password"); return; }
  if (/[|,\s]/.test(user)) { showLoginError("Username cannot contain spaces, commas or |"); return; }

  state = freshState();
  state.me = user;
  state.password = pass;
  state.demo = demo;
  state.pendingAuth = action;
  state.protocolName = $("protocol").value;
  $("login-error").textContent = "";
  setLoginBusy(true);

  state.protocol = await loadProtocol(state.protocolName);
  if (!demo && !serverUrl()) {
    showLoginError("Type the server address under \"Server address\", or try demo mode");
    return;
  }
  openSocket();
}

// close everything and go back to login
function logoutToLogin(errorText) {
  state.wantClose = true;
  clearTimeout(state.reconnectTimer);
  if (state.socket) { try { state.socket.close(); } catch (e) {} }
  state = freshState();
  outbox.pending.clear();
  $("log").textContent = "";
  showScreen("login");
  showLoginError(errorText || "");
}

// show login or chat screen
function showScreen(name) {
  $("login-screen").hidden = name !== "login";
  $("chat-screen").hidden = name !== "chat";
}

// go to the chat screen after login
function enterChat() {
  $("me-name").textContent = state.me;
  $("demo-bar").hidden = !state.demo;
  showScreen("chat");
  renderContacts();
  renderLog();
}

// connection dot in the header
function setConn(status) {
  $("status-dot").className = "dot " + status;
  $("conn-text").textContent = { online: "Connected", connecting: "Connecting...", offline: "Offline" }[status];
}

let toastTimer = null;
// small popup message for 3s
function toast(text) {
  const el = $("toast");
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3000);
}

// online users + anyone we talked to
function contactList() {
  const names = new Set(state.online);
  Object.keys(state.chats).forEach((key) => { if (key.indexOf("u:") === 0) names.add(key.slice(2)); });
  names.delete(state.me);
  return Array.from(names).sort();
}

// draw the people and group buttons
function renderContacts() {
  const box = $("contacts");
  box.textContent = "";

  const addChip = (key, label, online) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "chip" + (key === state.current ? " active" : "");
    if (online !== undefined) {
      const dot = document.createElement("span");
      dot.className = "dot " + (online ? "online" : "offline");
      chip.appendChild(dot);
    }
    const text = document.createElement("span");
    text.textContent = label;
    chip.appendChild(text);
    if (state.unread[key]) {
      const badge = document.createElement("span");
      badge.className = "badge";
      badge.textContent = state.unread[key];
      chip.appendChild(badge);
    }
    chip.addEventListener("click", () => selectChat(key));
    box.appendChild(chip);
  };

  contactList().forEach((name) => addChip("u:" + name, name, state.online.indexOf(name) >= 0));
  state.groups.forEach((group) => addChip("g:" + group, "# " + group));

  if (!box.children.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "Nobody else is online yet";
    box.appendChild(empty);
  }
  updateTitle();
}

// name of the open chat above the log
function updateTitle() {
  const key = state.current;
  let title = "Pick a chat";
  if (key && key.indexOf("g:") === 0) title = "Group: " + key.slice(2);
  if (key && key.indexOf("u:") === 0) {
    const name = key.slice(2);
    title = name + (state.online.indexOf(name) >= 0 ? " (online)" : " (offline)");
  }
  $("chat-title").textContent = title;
}

// open one chat, only its messages show
function selectChat(key) {
  state.current = key;
  state.unread[key] = 0;
  $("message").disabled = false;
  $("send-btn").disabled = false;
  renderContacts();
  renderLog();
  $("message").focus();
}

// redraw the open chat
function renderLog() {
  const log = $("log");
  log.textContent = "";
  (state.chats[state.current] || []).forEach(appendBubble);
  scrollLog();
}

// one message bubble (textContent so no html injection)
function appendBubble(m) {
  const mine = m.from === state.me;
  const bubble = document.createElement("div");
  bubble.className = "bubble " + (mine ? "mine" : "theirs");
  bubble.dataset.id = m.id;

  if (!mine && m.group) {
    const sender = document.createElement("div");
    sender.className = "sender";
    sender.textContent = m.from;
    bubble.appendChild(sender);
  }
  const text = document.createElement("div");
  text.className = "text";
  text.textContent = m.body;
  bubble.appendChild(text);

  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = new Date(m.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (mine) {
    const tick = document.createElement("span");
    tick.className = "tick";
    tick.textContent = m.acked ? "\u2713" : "\u2026";
    tick.title = m.acked ? "Received by the server" : "Waiting for the server";
    meta.appendChild(tick);
  }
  bubble.appendChild(meta);
  $("log").appendChild(bubble);
}

// scroll to the newest message
function scrollLog() {
  const log = $("log");
  log.scrollTop = log.scrollHeight;
}

// new group popup with a checkbox per person
function openGroupDialog() {
  const box = $("group-members");
  box.textContent = "";
  const names = contactList();
  if (!names.length) {
    const none = document.createElement("p");
    none.className = "hint";
    none.textContent = "Nobody to add yet.";
    box.appendChild(none);
  }
  names.forEach((name) => {
    const label = document.createElement("label");
    const check = document.createElement("input");
    check.type = "checkbox";
    check.value = name;
    label.appendChild(check);
    label.appendChild(document.createTextNode(name));
    box.appendChild(label);
  });
  $("group-name").value = "";
  const dialog = $("group-dialog");
  if (dialog.showModal) dialog.showModal(); else dialog.setAttribute("open", "");
}

// close the new group popup
function closeGroupDialog() {
  const dialog = $("group-dialog");
  if (dialog.close) dialog.close(); else dialog.removeAttribute("open");
}

// phone got its network back (e.g. airplane mode off): reconnect right away,
// the old socket may look open but be dead
window.addEventListener("online", () => {
  if (state.everLoggedIn && !state.wantClose) reconnectNow();
});
window.addEventListener("offline", () => {
  if (state.everLoggedIn) setConn("offline");
});

// back to the app after the phone was locked: reconnect if the socket died
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state.everLoggedIn && !state.wantClose && !socketReady()) {
    reconnectNow();
  }
});

// drop the old socket and open a new one (outbox is resent after login)
function reconnectNow() {
  const old = state.socket;
  state.socket = null; // so handleClose ignores the old one
  if (old) { try { old.close(); } catch (e) {} }
  openSocket();
}

// buttons
$("login-form").addEventListener("submit", (e) => { e.preventDefault(); startSession("login", false); });
$("register-btn").addEventListener("click", () => {
  if ($("login-form").reportValidity()) startSession("register", false);
});
$("demo-btn").addEventListener("click", () => startSession("login", true));

$("send-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const input = $("message");
  const text = input.value;
  if (!text.trim()) return; // don't send empty, but send the text exactly as typed
  sendChat(text);
  input.value = "";
  growBox();
  input.focus();
});

// enter sends, shift+enter = new line
$("message").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $("send-form").requestSubmit();
  }
});

// box gets taller with more lines
function growBox() {
  const box = $("message");
  box.style.height = "auto";
  box.style.height = box.scrollHeight + "px";
}
$("message").addEventListener("input", growBox);

$("logout-btn").addEventListener("click", () => logoutToLogin(""));
$("new-group-btn").addEventListener("click", openGroupDialog);
$("group-cancel").addEventListener("click", closeGroupDialog);
$("group-form").addEventListener("submit", (e) => {
  e.preventDefault();
  const members = Array.from($("group-members").querySelectorAll("input:checked")).map((c) => c.value);
  if (!members.length) { toast("Pick at least one member"); return; }
  createGroup($("group-name").value.trim(), members);
  closeGroupDialog();
});

$("drop-btn").addEventListener("click", () => {
  if (state.socket && state.socket.serverClose) state.socket.serverClose();
});

showScreen("login");
