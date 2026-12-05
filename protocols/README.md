# /protocols — application-layer protocols and reliability (Member 3)

## Files

| File | What it does |
|---|---|
| `message.js` | The one message shape every protocol carries: `{type, id, from, to, group, ts, body}`, plus `validate()` and `newId()` |
| `json.js` | **Protocol 1: JSON over WebSocket** |
| `text.js` | **Protocol 2: CT1, our custom text protocol** (works over WebSocket **and** raw TCP), plus `FrameParser` for TCP streams |
| `reliability.js` | `ReliableChannel`: message IDs, ACKs, outbox, resend on reconnect, duplicate filter (used by the terminal client and the tests) |
| `index.js` | Entry point: `getProtocol("json" \| "text")`, re-exports everything. Browser-safe (no Node imports) |
| `tcp/gateway.js` | Plain TCP server on port **4000** speaking CT1, plugged into the same router as the WebSocket server |
| `tcp/cli-client.js` | Terminal chat client over raw TCP: `node protocols/tcp/cli-client.js <user> <pass> [ip]` |

The web client imports the same codecs the server uses, and has its own simpler outbox (kept in memory):
```js
import { getProtocol } from "/protocols/index.js";
const ws = new WebSocket(`ws://${location.host}/?proto=text`);   // or ?proto=json
```

## Protocol 1: JSON over WebSocket
- One WebSocket message = one JSON object.
  `{"type":"chat","id":"1764400000000-ab12cd","from":"omar","to":"saif","group":"","ts":1764400000000,"body":"hi"}`
- **Framing** is done by WebSocket itself (it marks where each message starts and ends).
- **Pros:** readable and easy to debug. Any body is escaped automatically by JSON.
- **Cons:** every field name is repeated in every message, so it is larger. In our test the same chat message was 108 bytes in JSON and 57 in CT1.

## Protocol 2: CT1 custom text protocol
```
CT1|type|id|from|to|group|ts|length|body\n
CT1|chat|1764400000000-ab12cd|omar|saif||1764400000000|2|hi\n
```
- `CT1`: magic word and version. A frame that does not start with it is rejected.
- Header fields are separated by `|`, so names may only use `[A-Za-z0-9_]`. The router enforces this.
- `length` = **UTF-8 bytes** in the body. Because of it the body may contain anything (`|`, newlines, emoji, JSON lists).
- The final `\n` marks the end of the frame. If it is missing, or the body size does not match `length`, the frame is rejected as corrupted.
- **Framing over raw TCP:** TCP is a byte stream, so one `data` event can hold half a frame or several frames. `FrameParser` reads the header up to the 8th `|`, reads `length`, and waits until `header + length + 1` bytes are buffered. Tested with random chunk sizes from 1 to 40 bytes, including chunks that split an emoji.
- The same codec runs over WebSocket (`?proto=text`) and over raw TCP (port 4000). Phones need WebSocket because browsers cannot open raw TCP sockets.

## Message types
`register`, `login` (body = password) → `auth_ok` / `auth_error` · `chat` → `ack` · `history`, `users`, `groups` (body = JSON list) · `create_group` (body = comma-separated members) · `error`

## Reliability: no loss, no duplication, sync on reconnect
TCP guarantees order and no loss **only while the connection is up**. When a phone's Wi-Fi drops, data in flight is lost with the socket. So we add ACKs at the application layer:

1. **IDs:** every chat message gets a unique id (`timestamp-random`) on the sender *before* sending. Resends reuse the same id.
2. **Outbox (sender):** the message stays in an outbox, kept in memory, until the server replies `{type:"ack", id}`. That ack means the server saved it in SQLite.
3. **Resend:** on reconnect (after `auth_ok`) the whole outbox is resent. `ReliableChannel` (terminal client) also resends any message not acked within 4 s while connected.
4. **Server dedup:** `messages.id` is the PRIMARY KEY, so a resent copy is not saved or forwarded again, but **is acked again** so the sender's outbox can empty.
5. **Receiver ack:** the receiver acks every `chat` it gets, so the server marks it delivered in `deliveries`. Messages that are not acked are sent again on the receiver's next login (offline sync, with no manual refresh).
6. **Receiver dedup:** the client keeps a set of ids already shown and drops copies. One case this covers: a message that appears both in `history` and in the undelivered resend.

## Tests
- `node --test tests/protocols-test.js` runs 18 unit tests (round trips, exact wire format, corrupted frames, TCP stream splitting, outbox and dedup). No server is needed.
- `npm start` then `node tests/reliability-e2e.js` runs end to end with three clients (WS+JSON, WS+CT1, TCP+CT1). It checks cross-protocol chat, acks, duplicate resends, a client dying abruptly, 5 offline messages delivered once and in order on reconnect, no redelivery after ack, and that a corrupted frame does not kill the connection.
- The team's `tests/load-test.js` works with both protocols. Locally, with 5 clients × 20 messages: 0 lost, 0 duplicates.
