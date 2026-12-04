// message.js : the ONE message shape every protocol carries (owner: member 3)
//
// Both protocols (json.js and text.js) encode/decode exactly this object, so the server
// router never needs to know which protocol a client speaks.
//
//   { type, id, from, to, group, ts, body }
//
//   type  : what the message means: "chat", "ack", "login", "register", "history", ...
//   id    : unique message id, used for ACKs and duplicate detection ("" allowed for control msgs)
//   from  : sender username ("server" for server-made messages)
//   to    : receiver username for private chat, otherwise ""
//   group : group name for group chat, otherwise ""
//   ts    : send time in milliseconds since 1970 (a number)
//   body  : the payload: chat text, a password, or a JSON string (history, users, groups)
//
// This file has NO Node-only imports, so the browser loads the same file from /protocols/.

// The header fields in the order the text protocol writes them. body is always last.
export const HEADER_FIELDS = ["type", "id", "from", "to", "group", "ts"];

// Message types the system uses. Unknown types are still allowed through the codec
// (the router answers "Unknown message type"), but the type must look like a word.
export const TYPES = [
  "register", "login", "auth_ok", "auth_error",
  "chat", "ack", "history", "users", "groups", "create_group", "error",
];

// Generates a unique id. No crypto.randomUUID(): phone browsers only allow it on https://.
export function newId() {
  return Date.now() + "-" + Math.random().toString(36).slice(2, 10);
}

// Builds a complete message, filling every missing field with a safe default.
export function makeMessage(fields = {}) {
  return {
    type: fields.type ?? "chat",
    id: fields.id ?? "",
    from: fields.from ?? "",
    to: fields.to ?? "",
    group: fields.group ?? "",
    ts: fields.ts ?? Date.now(),
    body: fields.body ?? "",
  };
}

// Checks a decoded object and returns a clean copy with exactly the 7 fields.
// Throws an Error with a readable reason if something is wrong (= encapsulation error).
export function validate(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("message must be an object");
  if (typeof obj.type !== "string" || !/^[a-z_]{1,20}$/.test(obj.type)) throw new Error("bad or missing type");

  const msg = makeMessage(obj);
  for (const f of ["id", "from", "to", "group", "body"]) {
    if (typeof msg[f] !== "string") throw new Error(`field "${f}" must be a string`);
  }
  // ts may arrive as a numeric string (text protocol); store it as a number.
  const ts = Number(msg.ts);
  if (!Number.isFinite(ts) || ts < 0) throw new Error("bad ts");
  msg.ts = ts;

  if (msg.type === "chat" && !msg.id) throw new Error("chat message needs an id");
  return msg;
}
