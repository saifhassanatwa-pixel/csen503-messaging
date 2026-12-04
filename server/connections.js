//server:  allow login on several devices
import { load } from "./loader.js";
import { protocols as fallbackProtocols } from "./fallbacks.js";

const protocols = await load("../protocols/index.js", fallbackProtocols);

const users = new Map();

export function addUser(name, socket) {
  if (!users.has(name)) users.set(name, new Set());
  users.get(name).add(socket);
}

export function removeUser(name, socket) {
  const sockets = users.get(name);
  if (!sockets || !sockets.delete(socket)) return false;
  if (sockets.size > 0) return false;
  users.delete(name);
  return true;
}


export function onlineUsers() {
  return [...users.keys()];
}


export function getProtocolFor(name) {
  return protocols.getProtocol(name);
}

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

export function sendTo(name, msg) {
  let sent = false;
  for (const socket of users.get(name) ?? []) {
    if (sendToSocket(socket, msg)) sent = true;
  }
  return sent;
}

export function broadcast(msg) {
  for (const sockets of users.values()) {
    for (const socket of sockets) sendToSocket(socket, msg);
  }
}
