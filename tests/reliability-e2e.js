// reliability-e2e.js : end-to-end check of both protocols + no loss / no duplication / reconnect sync
// (owner: member 3). Start the server first (npm start), then:
//   node tests/reliability-e2e.js [serverIP]
//
// Three clients, one per transport:  A = WebSocket+JSON,  B = WebSocket+CT1,  C = raw TCP+CT1
import net from "node:net";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { getProtocol, FrameParser, makeMessage, newId } from "../protocols/index.js";

const HOST = process.argv[2] || "127.0.0.1";
const RUN = Date.now().toString(36).slice(-5);        // fresh usernames each run
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// One test client. kind = "json" | "text" (WebSocket) | "tcp" (raw TCP, CT1)
async function client(kind, user) {
  const codec = getProtocol(kind === "json" ? "json" : "text");
  const inbox = [];         // chat messages received
  const waiting = [];
  const c = { user, inbox };

  const onMessage = (msg) => {
    if (msg.type === "chat") {
      inbox.push(msg);
      c.send({ type: "ack", id: msg.id }); // like ReliableChannel: ack everything
    }
    const i = waiting.findIndex((w) => w.types.includes(msg.type));
    if (i >= 0) waiting.splice(i, 1)[0].resolve(msg);
  };

  if (kind === "tcp") {
    const sock = net.connect(4000, HOST);
    const parser = new FrameParser();
    sock.on("data", (chunk) => parser.push(chunk).forEach((f) => onMessage(codec.decode(f))));
    await new Promise((res, rej) => { sock.on("connect", res); sock.on("error", rej); });
    c.raw = (text) => sock.write(text);
    c.kill = () => sock.destroy();
  } else {
    const ws = new WebSocket(`ws://${HOST}:3000/?proto=${kind}`);
    ws.on("message", (d) => onMessage(codec.decode(d.toString())));
    await new Promise((res, rej) => { ws.on("open", res); ws.on("error", rej); });
    c.raw = (text) => ws.send(text);
    c.kill = () => ws.terminate(); // abrupt, like a phone losing Wi-Fi
  }
  c.send = (fields) => c.raw(codec.encode(makeMessage({ from: user, ...fields })));
  c.waitFor = (...types) => new Promise((resolve) => waiting.push({ types, resolve }));

  c.send({ type: "register", body: "pw" });
  let r = await c.waitFor("auth_ok", "auth_error");
  if (r.type !== "auth_ok") {
    c.send({ type: "login", body: "pw" });
    r = await c.waitFor("auth_ok", "auth_error");
  }
  assert.equal(r.type, "auth_ok", `${user} could not log in: ${r.body}`);
  return c;
}

const ok = (text) => console.log("  ✔ " + text);
const nameA = "a" + RUN, nameB = "b" + RUN, nameC = "c" + RUN;

let A = await client("json", nameA);
let B = await client("text", nameB);
const C = await client("tcp", nameC);
ok("3 clients logged in (WS+JSON, WS+CT1, TCP+CT1)");

// 1. Every protocol can talk to every other one
A.send({ type: "chat", id: newId(), to: nameB, body: "json -> text" });
B.send({ type: "chat", id: newId(), to: nameC, body: "text -> tcp | with pipe\nand newline" });
C.send({ type: "chat", id: newId(), to: nameA, body: "tcp -> json 😀" });
await sleep(400);
assert.deepEqual(B.inbox.map((m) => m.body), ["json -> text"]);
assert.deepEqual(C.inbox.map((m) => m.body), ["text -> tcp | with pipe\nand newline"]);
assert.deepEqual(A.inbox.map((m) => m.body), ["tcp -> json 😀"]);
ok("messages cross between all three protocols, bodies intact");

// 2. The sender gets an ack carrying the same id
const id = newId();
const ackWait = A.waitFor("ack");
A.send({ type: "chat", id, to: nameB, body: "ack me" });
assert.equal((await ackWait).id, id);
ok("server acks the sender with the message id");

// 3. Duplicate resend (same id) is acked but delivered only once
const dupId = newId();
for (let i = 0; i < 3; i++) A.send({ type: "chat", id: dupId, to: nameB, body: "only once" });
await sleep(400);
assert.equal(B.inbox.filter((m) => m.id === dupId).length, 1);
ok("same id sent 3 times -> received once (no duplication)");

// 4. B drops off abruptly; others are not affected; B gets everything on reconnect
B.kill();
await sleep(300);
C.send({ type: "chat", id: newId(), to: nameA, body: "still working" });
await sleep(300);
assert.ok(A.inbox.some((m) => m.body === "still working"));
ok("one client's socket dying does not disturb the others");

const offline = [];
for (let i = 0; i < 5; i++) {
  const mid = newId() + i;
  offline.push(mid);
  A.send({ type: "chat", id: mid, to: nameB, body: "offline " + i });
}
await sleep(400);
B = await client("text", nameB); // reconnect + login
await sleep(500);
const got = B.inbox.filter((m) => offline.includes(m.id)).map((m) => m.body);
assert.deepEqual(got, ["offline 0", "offline 1", "offline 2", "offline 3", "offline 4"]);
ok("5 messages sent while B was offline arrive on reconnect, in order, once each");

// 5. B acked them, so a second reconnect does not deliver them again
B.kill();
await sleep(200);
B = await client("text", nameB);
await sleep(500);
assert.equal(B.inbox.filter((m) => offline.includes(m.id)).length, 0);
ok("after acking, reconnecting again does not redeliver (no duplication)");

// 6. A malformed frame gets an error reply and does not kill the connection
const errWait = C.waitFor("error");
C.raw("XX9|chat|x1|y|z||1|2|hi\n"); // framed correctly, but wrong magic word
const err = await errWait;
assert.match(err.body, /Unreadable message/);
C.send({ type: "chat", id: newId(), to: nameA, body: "after bad frame" });
await sleep(300);
assert.ok(A.inbox.some((m) => m.body === "after bad frame"));
ok("a corrupted frame is rejected with an error; the connection keeps working");

console.log("\nAll end-to-end checks passed.");
process.exit(0);
