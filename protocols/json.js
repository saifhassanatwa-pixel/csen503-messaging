// json.js : Protocol 1 — JSON over WebSocket (owner: member 3)
//
// Encapsulation: one WebSocket message = one JSON object with the 7 fields from message.js.
//   {"type":"chat","id":"1764400000000-ab12cd","from":"omar","to":"saif","group":"","ts":1764400000000,"body":"hi"}
//
// WebSocket already does the framing (it tells us where each message starts and ends),
// so JSON only has to describe the fields. Easy to read and debug, but every field name is
// repeated in every message, so it is bigger on the wire than the text protocol.

import { validate } from "./message.js";

export const name = "json";

// message object -> string to send
export function encode(msg) {
  return JSON.stringify(validate(msg));
}

// received string -> message object (throws if it is not valid JSON or misses fields)
export function decode(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    throw new Error("not valid JSON");
  }
  return validate(obj);
}
