// text.js : Protocol 2 — our custom text protocol "CT1" (owner: member 3)
//
// Frame format (one line of header, then the body, then a newline):
//
//   CT1|type|id|from|to|group|ts|length|body\n
//
//   CT1     magic word + version: lets the receiver reject anything that is not our protocol
//   length  number of UTF-8 BYTES in body (so the body may contain "|", newlines, emojis, JSON)
//   \n      end-of-frame marker, checked on decode to catch truncated/corrupted frames
//
// Example:  CT1|chat|1764400000000-ab12cd|omar|saif||1764400000000|2|hi\n
//
// Why a length field? On a raw TCP stream there are no message boundaries: one read() can
// return half a frame or three frames glued together. The length tells FrameParser exactly
// where each body ends, so the same format works over WebSocket AND over plain TCP
// (see tcp/gateway.js). Header fields may not contain "|" or newlines — the server only
// allows [A-Za-z0-9_] in names for this reason.

import { HEADER_FIELDS, validate } from "./message.js";

export const name = "text";
export const MAGIC = "CT1";
const SEP = "|";
const END = "\n";
const HEADER_PARTS = 1 + HEADER_FIELDS.length + 1; // magic + 6 fields + length = 8

const utf8 = new TextEncoder();
const fromUtf8 = new TextDecoder("utf-8", { fatal: true });

// Number of bytes a string takes in UTF-8 ("é" = 2, most emojis = 4).
export function byteLength(str) {
  return utf8.encode(str).length;
}

// message object -> one CT1 frame (string)
export function encode(msg) {
  const m = validate(msg);
  const header = HEADER_FIELDS.map((f) => {
    const value = String(m[f]);
    if (value.includes(SEP) || value.includes(END)) {
      throw new Error(`field "${f}" may not contain "|" or a newline`);
    }
    return value;
  });
  return [MAGIC, ...header, byteLength(m.body), m.body].join(SEP) + END;
}

// one complete CT1 frame (string) -> message object. Throws on any format error.
export function decode(frame) {
  if (typeof frame !== "string") throw new Error("frame must be text");

  // Split off the first 8 "|"-separated parts; whatever is left is body + "\n".
  const parts = [];
  let pos = 0;
  for (let i = 0; i < HEADER_PARTS; i++) {
    const next = frame.indexOf(SEP, pos);
    if (next === -1) throw new Error("incomplete header");
    parts.push(frame.slice(pos, next));
    pos = next + 1;
  }
  const [magic, ...rest] = parts;
  if (magic !== MAGIC) throw new Error(`not a ${MAGIC} frame`);

  const lengthText = rest.pop();
  if (!/^\d+$/.test(lengthText)) throw new Error("bad length field");
  const length = Number(lengthText);

  if (!frame.endsWith(END)) throw new Error("frame does not end with a newline");
  const body = frame.slice(pos, frame.length - END.length);
  if (byteLength(body) !== length) {
    throw new Error(`body is ${byteLength(body)} bytes but header says ${length}`);
  }

  const msg = { body };
  HEADER_FIELDS.forEach((f, i) => { msg[f] = rest[i]; });
  return validate(msg);
}

// Splits a raw TCP byte stream into complete CT1 frames.
// Usage:  const parser = new FrameParser();  socket.on("data", (chunk) => {
//           for (const frame of parser.push(chunk)) handle(decode(frame)); });
// Works with Uint8Array (and Node Buffers, which are Uint8Arrays).
export class FrameParser {
  constructor(maxFrameBytes = 1024 * 1024) {
    this.buffer = new Uint8Array(0);
    this.maxFrameBytes = maxFrameBytes; // protects the server from a client that never ends a frame
  }

  // Adds received bytes; returns an array of complete frames (strings), maybe empty.
  push(chunk) {
    const joined = new Uint8Array(this.buffer.length + chunk.length);
    joined.set(this.buffer, 0);
    joined.set(chunk, this.buffer.length);
    this.buffer = joined;

    const frames = [];
    for (;;) {
      const size = this.#nextFrameSize();
      if (size === 0) break;              // need more bytes
      frames.push(fromUtf8.decode(this.buffer.subarray(0, size)));
      this.buffer = this.buffer.slice(size);
    }
    if (this.buffer.length > this.maxFrameBytes) throw new Error("frame too large");
    return frames;
  }

  // Returns the byte size of the first complete frame in the buffer, or 0 if incomplete.
  #nextFrameSize() {
    const PIPE = 0x7c;
    let pipes = 0;
    let lengthStart = -1;
    for (let i = 0; i < this.buffer.length; i++) {
      if (this.buffer[i] !== PIPE) continue;
      pipes++;
      if (pipes === HEADER_PARTS - 1) lengthStart = i + 1;      // just before the length field
      if (pipes === HEADER_PARTS) {                              // header complete
        const lengthText = fromUtf8.decode(this.buffer.subarray(lengthStart, i));
        if (!/^\d+$/.test(lengthText)) throw new Error("bad length field in stream");
        const total = i + 1 + Number(lengthText) + 1;            // header + body + "\n"
        return this.buffer.length >= total ? total : 0;
      }
    }
    if (this.buffer.length > 512) throw new Error("header too long"); // garbage, not CT1
    return 0;
  }
}
