//server: check ids, receivers and group members
import { addUser, removeUser, onlineUsers, sendTo, sendToSocket, broadcast, getProtocolFor } from "./connections.js";
import { load } from "./loader.js";
import * as fallbacks from "./fallbacks.js";

const db = await load("./db/database.js", fallbacks.db);
const groups = await load("./groups.js", fallbacks.groups);
const metrics = await load("./metrics/metrics.js", fallbacks.metrics);

export function newId() {
  return Date.now() + "-" + Math.random().toString(36).slice(2, 8);
}

function makeMsg(type, to, body, id = newId()) {
  return { type, id, from: "server", to, group: "", ts: Date.now(), body };
}

function validName(name) {
  return typeof name === "string" && /^[A-Za-z0-9_]{1,20}$/.test(name);
}

function validId(id) {
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id);
}

function sendError(socket, text) {
  sendToSocket(socket, makeMsg("error", socket.username || "", text));
}

function broadcastUsers() {
  broadcast(makeMsg("users", "", JSON.stringify(onlineUsers())));
}

export function handleConnect(socket, protoName) {
  socket.protoName = protoName;
  socket.codec = getProtocolFor(protoName);
  socket.username = null; 
  metrics.onConnect(protoName);
}

export function handleClose(socket) {
  metrics.onDisconnect(socket.protoName);
  if (socket.username && removeUser(socket.username, socket)) broadcastUsers();
}

export function getStats() {
  return metrics.getStats();
}

export async function handleMessage(socket, raw) {
  const started = Date.now();
  let msg;
  try {
    msg = socket.codec.decode(raw);
  } catch (err) {
    sendError(socket, "Unreadable message: " + err.message);
    return;
  }
  try {
    switch (msg.type) {
      case "register": await handleRegister(socket, msg); break;
      case "login": await handleLogin(socket, msg); break;
      case "chat": await handleChat(socket, msg); break;
      case "ack": await handleAck(socket, msg); break;
      case "create_group": await handleCreateGroup(socket, msg); break;
      default: sendError(socket, "Unknown message type: " + msg.type);
    }
  } catch (err) {
    console.error("[router] handler failed:", err);
    sendError(socket, "Server error");
  }
  if (msg.type === "chat") {
    metrics.onMessage(socket.protoName, Buffer.byteLength(raw), Date.now() - started);
  }
}

async function handleRegister(socket, msg) {
  const name = msg.from;
  if (!validName(name) || !msg.body) {
    return sendToSocket(socket, makeMsg("auth_error", "", "Invalid username or password"));
  }
  const created = await db.registerUser(name, msg.body);
  if (!created) {
    return sendToSocket(socket, makeMsg("auth_error", "", "Username already taken"));
  }
  await finishLogin(socket, name);
}

async function handleLogin(socket, msg) {
  const name = msg.from;
  const ok = validName(name) && (await db.checkLogin(name, msg.body));
  if (!ok) {
    return sendToSocket(socket, makeMsg("auth_error", "", "Wrong username or password"));
  }
  await finishLogin(socket, name);
}

async function finishLogin(socket, name) {
  if (socket.username && socket.username !== name) removeUser(socket.username, socket);
  socket.username = name;
  addUser(name, socket);
  sendToSocket(socket, makeMsg("auth_ok", name, "Welcome " + name));

  const history = await db.getHistory(name);
  sendToSocket(socket, makeMsg("history", name, JSON.stringify(history)));

  const myGroups = await groups.getGroups(name);
  sendToSocket(socket, makeMsg("groups", name, JSON.stringify(myGroups)));

  const missed = await db.getUndelivered(name);
  for (const m of missed) sendToSocket(socket, { ...m, type: "chat" });

  broadcastUsers();
}

async function handleChat(socket, msg) {
  if (!socket.username) return sendError(socket, "Please log in first");
  if (!validId(msg.id) || !msg.body || (!msg.to && !msg.group)) {
    return sendError(socket, "Chat message needs a valid id, a body and to/group");
  }
  msg.from = socket.username;   
  msg.protocol = socket.protoName; 

  const ack = () => sendToSocket(socket, makeMsg("ack", msg.from, "", msg.id));

  let isNew = true;
  if (msg.group) {
   
    const result = await groups.sendToGroup(msg);
    if (!result.ok) { ack(); return sendError(socket, result.error); }
  } else {
    if (!(await db.userExists(msg.to))) { ack(); return sendError(socket, "No user called " + msg.to); }
    isNew = await db.saveMessage(msg); 
  }
  ack();

  if (!msg.group && isNew) sendTo(msg.to, msg);
}

async function handleAck(socket, msg) {
  if (!socket.username) return;
  await db.markDelivered(msg.id, socket.username);
}

async function handleCreateGroup(socket, msg) {
  if (!socket.username) return sendError(socket, "Please log in first");
  if (!validName(msg.group)) return sendError(socket, "Invalid group name");

  const members = String(msg.body || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!members.includes(socket.username)) members.push(socket.username);

  const unknown = [];
  for (const m of members) if (!validName(m) || !(await db.userExists(m))) unknown.push(m);
  if (unknown.length) return sendError(socket, "Unknown user(s): " + unknown.join(", "));

  const ok = await groups.createGroup(msg.group, socket.username, members);
  if (ok === false) return sendError(socket, "Could not create group (name taken?)");

  for (const member of members) {
    const list = await groups.getGroups(member);
    sendTo(member, makeMsg("groups", member, JSON.stringify(list)));
  }
}
