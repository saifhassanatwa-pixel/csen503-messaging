// index.js : entry point of the protocols folder (owner: member 3)
//
// The server (server/connections.js) and the web client both import from here:
//   import { getProtocol } from "/protocols/index.js";
//   const { encode, decode } = getProtocol("text");
//
// Nothing here uses Node-only modules, so the browser can load it from http://<laptop-ip>:3000/protocols/.

import * as json from "./json.js";
import * as text from "./text.js";

export { newId, makeMessage, validate, TYPES } from "./message.js";
export { FrameParser } from "./text.js";
export { ReliableChannel, MemoryStore, LocalStore } from "./reliability.js";

const PROTOCOLS = { json, text };

// Names the client can put in the URL: ws://<ip>:3000/?proto=json  or  ?proto=text
export const PROTOCOL_NAMES = Object.keys(PROTOCOLS);

// Returns { name, encode, decode } for "json" or "text". Unknown names fall back to json.
export function getProtocol(name = "json") {
  const p = PROTOCOLS[name] ?? PROTOCOLS.json;
  return { name: p.name, encode: p.encode, decode: p.decode };
}
