import { load } from "./loader.js";
import { protocols as fallbackProtocols } from "./fallbacks.js";

const protocols = await load("../protocols/index.js", fallbackProtocols);

const users = new Map();

export function addUser(name, socket) {
  const old = users.get(name);
  users.set(name, socket);
  if (old && old !== socket) old.close(4000, "Logged in from another place");
}

export function removeUser(name, socket) {
  if (socket && users.get(name) !== socket) return false;
  return users.delete(name);
}

export function onlineUsers() {
  return [...users.keys()];
}

export function getProtocolFor(name) {
  return protocols.getProtocol(name);
}

export function sendToSocket(socket, msg) {
  if (socket.readyState !== 1) return false;
  try {
    socket.send(socket.codec.encode(msg));
    return true;
  } catch (err) {
    console.error("[send] failed:", err.message);
    return false;
  }
}

export function sendTo(name, msg) {
  const socket = users.get(name);
  return socket ? sendToSocket(socket, msg) : false;
}

export function broadcast(msg) {
  for (const socket of users.values()) sendToSocket(socket, msg);
}