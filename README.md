# CSEN 503 Real-Time Messaging System

A real-time chat for phones on the same Wi-Fi. One laptop runs a Node.js server; each phone opens a mobile web page from it and chats live, using one of two application-layer protocols (JSON or our own CT1 text protocol).

## Features
- Many clients at once, two-way messaging, a separate chat log per user
- Two protocols: **JSON over WebSocket** and **CT1 text** (over WebSocket or raw TCP)
- Reliability: message IDs and ACKs, no loss, no duplicates, missed messages sent on reconnect
- Registration and login with hashed passwords, messages stored in SQLite
- Group chat
- Live server metrics at `/metrics`

## Folder structure
| Folder | What it holds | Owner |
| --- | --- | --- |
| `server/` | WebSocket + HTTP server, connections, message router | Member 1 |
| `client/` | Mobile web client (HTML, CSS, JS) | Member 2 |
| `protocols/` | JSON and CT1 codecs, reliability (outbox, ACKs), TCP gateway | Member 3 |
| `server/db/`, `server/groups.js`, `server/metrics/` | SQLite storage, group chat, live metrics | Member 4 |
| `tests/` | Unit tests and the load test | All |

## How to run
Requirements: Node.js 24 or newer.

1. Install packages:
   ```
   npm install
   ```
2. Start the server:
   ```
   npm start
   ```
   On Windows PowerShell, use `npm.cmd install` and `npm.cmd start`.
3. The server prints a link such as `http://192.168.1.5:3000`. Connect every phone to the **same Wi-Fi/hotspot** as the laptop and open that link.
4. Register a username and password, choose a protocol, and chat.
5. Live metrics: `http://localhost:3000/metrics`
6. Optional terminal client over raw TCP (CT1, port 4000):
   ```
   node protocols/tcp/cli-client.js <username> <password> [serverIP]
   ```
   Type `@name text` for a private message, `#group text` for a group, `/quit` to leave.

To start with an empty database, stop the server and delete `server/db/chat.db*`.

## Tests
```
node tests/db-test.js
node tests/groups-test.js
node tests/metrics-test.js
node tests/protocols-test.js
node tests/load-test.js <clients> <messages> <json|text> <private|group>
```
The load test needs the server running.

## Report
The design document is in `report.pdf`.