// reliability.js : client-side "no loss, no duplication, sync on reconnect" (owner: member 3)
//
// TCP already guarantees order and no loss WHILE a connection is up. It cannot help when the
// phone's Wi-Fi drops: bytes still in flight are lost and the socket dies. So we add an
// application-level reliability layer on top, the same idea as TCP's own ACKs, one level higher:
//
//  1. Every chat message gets a unique id (message.js -> newId) BEFORE it is sent.
//  2. The message goes into an OUTBOX and stays there until the server answers {type:"ack", id}.
//     The outbox is saved in localStorage, so even closing the browser tab does not lose it.
//  3. On reconnect (after auth_ok) the whole outbox is resent, oldest first. While connected,
//     anything not acked after `resendAfterMs` is resent too.
//  4. Resending may create copies, so the server ignores ids it already saved (db PRIMARY KEY)
//     but still acks them, and the receiver keeps a SEEN set of ids and drops copies.
//     SEEN is memory-only on purpose: after a page reload the chat log is empty again and is
//     rebuilt from "history", so every id must be accepted once more.
//  5. The receiver acks every chat it gets (even copies). The server marks it delivered;
//     anything not acked is sent again on the receiver's next login (offline sync).
//
// Used by the web client and by tests. No Node-only imports.

import { newId, makeMessage } from "./message.js";

// Storage that lives only in memory (tests, or browsers that block localStorage).
export class MemoryStore {
  constructor() { this.data = new Map(); }
  load(key) { return this.data.has(key) ? structuredClone(this.data.get(key)) : null; }
  save(key, value) { this.data.set(key, structuredClone(value)); }
}

// Storage backed by the browser's localStorage, so the outbox survives a page reload.
export class LocalStore {
  load(key) {
    try { return JSON.parse(localStorage.getItem(key)); } catch { return null; }
  }
  save(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode: keep in memory only */ }
  }
}

export class ReliableChannel {
  // username       : the logged-in user (outbox and seen ids are kept per user)
  // store          : MemoryStore or LocalStore
  // resendAfterMs  : resend a message if no ack came back within this time
  // onAck(id)      : called when the server confirms it stored message <id>
  constructor({ username, store = new MemoryStore(), resendAfterMs = 4000, onAck = () => {} }) {
    this.username = username;
    this.store = store;
    this.resendAfterMs = resendAfterMs;
    this.onAck = onAck;
    this.transmit = null; // function(msg) -> boolean, set by attach() while connected
    this.timer = null;

    this.outbox = new Map((store.load(this.#key("outbox")) ?? []).map((m) => [m.id, m]));
    this.seen = new Set(this.outbox.keys()); // ids already on screen (pending ones are shown too)
    this.lastSent = new Map(); // id -> time we last transmitted it (memory only)
  }

  #key(what) { return `csen503:${what}:${this.username}`; }
  #saveOutbox() { this.store.save(this.#key("outbox"), [...this.outbox.values()]); }

  // Call after the server sent auth_ok. send(msg) must encode + write to the socket.
  // Immediately resends everything that was waiting in the outbox (reconnect sync).
  attach(send) {
    this.transmit = send;
    this.lastSent.clear();
    this.flush();
    clearInterval(this.timer);
    this.timer = setInterval(() => this.flush(true), Math.max(250, this.resendAfterMs / 2));
  }

  // Call when the socket closes. Messages stay in the outbox until the next attach().
  detach() {
    this.transmit = null;
    clearInterval(this.timer);
    this.timer = null;
  }

  // Creates a chat message, puts it in the outbox and sends it if we are connected.
  // Returns the message so the UI can show it right away (as "pending" until onAck).
  sendChat({ to = "", group = "", body }) {
    const msg = makeMessage({ type: "chat", id: newId(), from: this.username, to, group, body });
    this.outbox.set(msg.id, msg);
    this.seen.add(msg.id); // our own message will come back in "history": don't show it twice
    this.#saveOutbox();
    this.#send(msg);
    return msg;
  }

  // (Re)sends outbox messages. onlyOverdue = true -> only those not acked in time.
  flush(onlyOverdue = false) {
    const now = Date.now();
    for (const msg of this.outbox.values()) {
      const last = this.lastSent.get(msg.id) ?? 0;
      if (!onlyOverdue || now - last >= this.resendAfterMs) this.#send(msg);
    }
  }

  #send(msg) {
    if (!this.transmit) return false;
    let ok = false;
    try { ok = this.transmit(msg) !== false; } catch { ok = false; }
    if (ok) this.lastSent.set(msg.id, Date.now());
    return ok;
  }

  // Feed EVERY decoded message from the server through here.
  // Returns the chat message if it is new and should be shown, otherwise null.
  receive(msg) {
    if (msg.type === "ack") {
      if (this.outbox.delete(msg.id)) {
        this.lastSent.delete(msg.id);
        this.#saveOutbox();
        this.onAck(msg.id);
      }
      return null;
    }
    if (msg.type !== "chat") return msg; // control messages (users, groups, ...) pass through

    // Always ack, even a duplicate: the server may have missed our previous ack.
    this.#send(makeMessage({ type: "ack", id: msg.id, from: this.username }));
    return this.markSeen(msg.id) ? msg : null;
  }

  // Records an id as received. Returns true the first time, false for a duplicate.
  markSeen(id) {
    if (this.seen.has(id)) return false;
    this.seen.add(id);
    return true;
  }

  // Filters a "history" list (JSON body from the server) down to messages not seen before.
  acceptHistory(list) {
    return list.filter((m) => m && m.id && this.markSeen(m.id));
  }

  // Messages still waiting for an ack, oldest first (show them after a reload as "pending").
  pendingMessages() { return [...this.outbox.values()]; }

  // Number of messages still waiting for an ack (show it in the UI: "2 pending").
  get pending() { return this.outbox.size; }
}
