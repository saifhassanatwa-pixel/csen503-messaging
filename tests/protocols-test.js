// protocols-test.js : unit tests for both protocols and the reliability layer (owner: member 3)
//   node --test tests/protocols-test.js        (no server needed)
import test from "node:test";
import assert from "node:assert/strict";
import { getProtocol, FrameParser, ReliableChannel, MemoryStore, makeMessage } from "../protocols/index.js";

const sample = makeMessage({
  type: "chat", id: "1764400000000-abc", from: "omar", to: "saif", group: "", ts: 1764400000000,
  body: 'tricky | body\nwith "quotes", emoji 😀 and {"json":1}',
});

for (const name of ["json", "text"]) {
  const { encode, decode } = getProtocol(name);

  test(`${name}: encode -> decode gives the same message`, () => {
    assert.deepEqual(decode(encode(sample)), sample);
  });

  test(`${name}: empty body and control messages work`, () => {
    const ack = makeMessage({ type: "ack", id: "x-1", from: "omar", ts: 5 });
    assert.deepEqual(decode(encode(ack)), ack);
  });

  test(`${name}: rejects garbage`, () => {
    assert.throws(() => decode("hello"));
    assert.throws(() => decode(""));
  });

  test(`${name}: chat without id is rejected`, () => {
    assert.throws(() => encode({ ...sample, id: "" }));
  });
}

test("text: exact wire format", () => {
  const { encode } = getProtocol("text");
  const frame = encode(makeMessage({ type: "chat", id: "1-a", from: "omar", to: "saif", ts: 7, body: "hé" }));
  assert.equal(frame, "CT1|chat|1-a|omar|saif||7|3|hé\n"); // "hé" = 3 UTF-8 bytes
});

test("text: detects a truncated or altered body (length check)", () => {
  const { encode, decode } = getProtocol("text");
  const frame = encode(sample);
  assert.throws(() => decode(frame.slice(0, -5) + "\n"), /bytes but header says/);
  assert.throws(() => decode(frame.slice(0, -1)), /newline/);
  assert.throws(() => decode(frame.replace("CT1", "XX1")), /not a CT1 frame/);
});

test("text: header fields may not contain the separator", () => {
  const { encode } = getProtocol("text");
  assert.throws(() => encode({ ...sample, from: "a|b" }));
});

test("json is bigger on the wire than text (for the protocol comparison)", () => {
  const msg = makeMessage({ type: "chat", id: "1764400000000-abc", from: "omar", to: "saif", body: "hi" });
  const j = getProtocol("json").encode(msg).length;
  const t = getProtocol("text").encode(msg).length;
  console.log(`    same message: json ${j} bytes, text ${t} bytes`);
  assert.ok(t < j);
});

test("FrameParser: splits a TCP stream cut at random places", () => {
  const { encode, decode } = getProtocol("text");
  const msgs = Array.from({ length: 50 }, (_, i) => ({ ...sample, id: "id-" + i, body: "😀|" + "x".repeat(i) }));
  const bytes = Buffer.from(msgs.map(encode).join(""));
  const parser = new FrameParser();
  const out = [];
  for (let pos = 0; pos < bytes.length;) {
    const n = 1 + Math.floor(Math.random() * 40); // chunk sizes 1..40 bytes, may split an emoji
    for (const f of parser.push(bytes.subarray(pos, pos + n))) out.push(decode(f));
    pos += n;
  }
  assert.deepEqual(out, msgs);
});

test("FrameParser: refuses a stream that is not CT1", () => {
  assert.throws(() => new FrameParser().push(Buffer.from("x".repeat(600))), /header too long/);
});

// ---------- reliability ----------

function fakeLink() {
  const sent = [];
  return { sent, send: (m) => { sent.push(m); return true; } };
}

test("outbox: message sent while offline is delivered on attach, removed on ack", () => {
  const store = new MemoryStore();
  const ch = new ReliableChannel({ username: "omar", store });
  const msg = ch.sendChat({ to: "saif", body: "sent while offline" });
  assert.equal(ch.pending, 1);

  // page reload: a new channel with the same storage still has it
  const ch2 = new ReliableChannel({ username: "omar", store });
  assert.equal(ch2.pending, 1);

  const link = fakeLink();
  ch2.attach(link.send);
  assert.equal(link.sent.length, 1);
  assert.equal(link.sent[0].id, msg.id);

  ch2.receive({ type: "ack", id: msg.id });
  assert.equal(ch2.pending, 0);
  ch2.detach();
});

test("outbox: unacked message is resent after the timeout", async () => {
  const ch = new ReliableChannel({ username: "omar", resendAfterMs: 300 });
  const link = fakeLink();
  ch.attach(link.send);
  ch.sendChat({ to: "saif", body: "hi" });
  await new Promise((r) => setTimeout(r, 700));
  ch.detach();
  assert.ok(link.sent.length >= 2, "should have been resent");
  assert.ok(link.sent.every((m) => m.id === link.sent[0].id), "resends keep the SAME id");
});

test("receiver: acks every copy, shows only the first", () => {
  const ch = new ReliableChannel({ username: "saif" });
  const link = fakeLink();
  ch.attach(link.send);
  const chat = makeMessage({ type: "chat", id: "dup-1", from: "omar", to: "saif", body: "hi" });
  assert.ok(ch.receive(chat));
  assert.equal(ch.receive({ ...chat }), null);
  assert.equal(link.sent.filter((m) => m.type === "ack" && m.id === "dup-1").length, 2);
  ch.detach();
});

test("receiver: a message both in history and resent is shown once", () => {
  const ch = new ReliableChannel({ username: "saif" });
  const chat = makeMessage({ type: "chat", id: "h-1", from: "omar", to: "saif", body: "hi" });
  assert.equal(ch.acceptHistory([chat]).length, 1);
  assert.equal(ch.receive(chat), null);
});
