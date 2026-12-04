// cli-client.js : terminal chat client speaking CT1 over raw TCP (owner: member 3)
//
//   node protocols/tcp/cli-client.js <username> <password> [serverIP] [port]
//
// Commands once logged in:
//   @saif hello there      private message to saif
//   #team hello all        message to group "team"
//   /quit                  leave
//
// Uses the same ReliableChannel as the web client: outbox + ACKs + automatic reconnect,
// so you can unplug the network, type messages, and they are delivered when it comes back.

import net from "node:net";
import readline from "node:readline";
import { encode, decode, FrameParser } from "../text.js";
import { makeMessage } from "../message.js";
import { ReliableChannel } from "../reliability.js";

const [user, password, host = "127.0.0.1", port = "4000"] = process.argv.slice(2);
if (!user || !password) {
  console.log("usage: node protocols/tcp/cli-client.js <username> <password> [serverIP] [port]");
  process.exit(1);
}

const channel = new ReliableChannel({
  username: user,
  onAck: (id) => console.log(`  ✓ stored by server (${id})`),
});
let tcp = null;
let quitting = false;
let triedRegister = false;

function write(msg) {
  if (!tcp || tcp.destroyed) return false;
  tcp.write(encode(msg));
  return true;
}

function show(m) {
  const where = m.group ? `#${m.group}` : `@${m.to}`;
  console.log(`[${new Date(m.ts).toLocaleTimeString()}] ${m.from} -> ${where}: ${m.body}`);
}

function connect() {
  const parser = new FrameParser();
  tcp = net.connect(Number(port), host, () => {
    console.log(`connected to ${host}:${port}, logging in as ${user}...`);
    write(makeMessage({ type: "login", from: user, body: password }));
  });
  tcp.setNoDelay(true);

  tcp.on("data", (chunk) => {
    for (const frame of parser.push(chunk)) handle(decode(frame));
  });
  tcp.on("error", () => {}); // "close" follows and handles reconnecting
  tcp.on("close", () => {
    channel.detach();
    if (quitting) return;
    console.log(`disconnected - ${channel.pending} message(s) waiting; retrying in 2 s`);
    setTimeout(connect, 2000);
  });
}

function handle(msg) {
  switch (msg.type) {
    case "auth_error":
      if (!triedRegister) { // first run: the account may not exist yet
        triedRegister = true;
        write(makeMessage({ type: "register", from: user, body: password }));
      } else {
        console.log("login failed:", msg.body);
        quitting = true;
        tcp.end();
      }
      break;
    case "auth_ok":
      console.log(msg.body);
      channel.attach(write); // resends anything typed while offline
      break;
    case "history":
      for (const m of channel.acceptHistory(JSON.parse(msg.body)).slice(-10)) show(m);
      break;
    case "users":
      console.log("online:", JSON.parse(msg.body).join(", "));
      break;
    case "groups":
      console.log("your groups:", JSON.parse(msg.body).join(", ") || "(none)");
      break;
    case "error":
      console.log("server error:", msg.body);
      break;
    default: {
      const chat = channel.receive(msg); // acks + drops duplicates
      if (chat && chat.type === "chat") show(chat);
    }
  }
}

readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const m = line.match(/^([@#])(\w+)\s+(.+)$/);
  if (line.trim() === "/quit") {
    quitting = true;
    tcp?.end();
    process.exit(0);
  } else if (m) {
    channel.sendChat(m[1] === "@" ? { to: m[2], body: m[3] } : { group: m[2], body: m[3] });
  } else if (line.trim()) {
    console.log("type  @user message  or  #group message  or  /quit");
  }
});

connect();
