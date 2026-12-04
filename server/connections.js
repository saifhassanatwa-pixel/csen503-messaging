 import { load } from "./loader.js";
import { protocols as fallbackProtocols } from "./fallbacks.js";

const protocols = await load("../protocols/index.js", fallbackProtocols);

// Online users: username -> Set of open sockets.
// A user may be logged in on several devices at once (phone + laptop). Every device gets
// every message. (Kicking the old device out made the two devices log each other out in a
// loop, because the web client reconnects automatically after a close.)
const users = new Map();

// Registers one logged-in socket for this user.
export function addUser(name, socket) {
  if (!users.has(name)) users.set(name, new Set());
  users.get(name).add(socket);
}

// Removes one socket of a user. Returns true only when the user has no sockets left
// (= the user just went offline, so the online list must be sent again).
export function removeUser(name, socket) {
  const sockets = users.get(name);
  if (!sockets || !sockets.delete(socket)) return false;
  if (sockets.size > 0) return false;
  users.delete(name);
  return true;
}

// Returns the list of online usernames.
export function onlineUsers() {
  return [...users.keys()];
}

// Returns the encode/decode module for "json" or "text".
export function getProtocolFor(name) {
  return protocols.getProtocol(name);
}

// Encodes a message in this socket's own protocol and sends it; returns false on failure.
export function sendToSocket(socket, msg) {
  if (socket.readyState !== 1) return false; // 1 = OPEN
  try {
    socket.send(socket.codec.encode(msg));
    return true;
  } catch (err) {
    console.error("[send] failed:", err.message);
    return false;
  }
}

// Sends a message to every device of one user; returns false if none of them got it
// (user offline). An undelivered message stays in the database and is resent at next login.
export function sendTo(name, msg) {
  let sent = false;
  for (const socket of users.get(name) ?? []) {
    if (sendToSocket(socket, msg)) sent = true;
  }
  return sent;
}

// Sends a message to every online socket.
export function broadcast(msg) {
  for (const sockets of users.values()) {
    for (const socket of sockets) sendToSocket(socket, msg);
  }
}
