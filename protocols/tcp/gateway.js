// gateway.js : CT1 text protocol over a PLAIN TCP socket (owner: member 3)
//
// Phones use WebSocket (browsers cannot open raw TCP sockets). This gateway lets any program
// that can open a TCP socket (tcp/cli-client.js, netcat, a native app) join the SAME chat:
//
//   phone (WebSocket + JSON or CT1) ─┐
//                                    ├── server/router.js  (same users, same database)
//   laptop terminal (TCP + CT1) ─────┘
//
// TCP is a byte stream with no message boundaries, so FrameParser uses the CT1 length field to
// cut the stream into frames. Each TCP socket is wrapped in a small object that looks like a
// WebSocket to the router (readyState, send, close), so member 1's router needs no changes.

import net from "node:net";
import { FrameParser } from "../text.js";

const OPEN = 1;
const CLOSED = 3;

// Makes a net.Socket look like the "ws" WebSocket objects the router already handles.
function wrapSocket(tcp) {
  return {
    readyState: OPEN,
    remote: `${tcp.remoteAddress}:${tcp.remotePort}`,
    send(text) { tcp.write(text); },
    close() { tcp.end(); },
    terminate() { tcp.destroy(); },
  };
}

// Starts the TCP listener. handlers = { handleConnect, handleMessage, handleClose } from router.js.
// Returns the net.Server so the caller (or a test) can close it.
export function startTcpGateway({ port = 4000, host = "0.0.0.0", handleConnect, handleMessage, handleClose }) {
  const server = net.createServer((tcp) => {
    tcp.setNoDelay(true);       // send small chat frames immediately (no Nagle delay)
    tcp.setKeepAlive(true, 15000); // detect dead peers (e.g. phone left the Wi-Fi)

    const socket = wrapSocket(tcp);
    const parser = new FrameParser();
    handleConnect(socket, "text"); // raw TCP always speaks CT1

    tcp.on("data", (chunk) => {
      let frames;
      try {
        frames = parser.push(chunk);
      } catch (err) {
        // The stream is out of sync: we cannot know where the next frame starts, so drop it.
        console.error(`[tcp] ${socket.remote} sent a bad stream: ${err.message}`);
        tcp.destroy();
        return;
      }
      for (const frame of frames) handleMessage(socket, frame);
    });

    // "close" runs exactly once, whether the client quit nicely or the connection broke.
    tcp.on("close", () => {
      socket.readyState = CLOSED;
      handleClose(socket);
    });
    tcp.on("error", (err) => console.error(`[tcp] ${socket.remote} error: ${err.message}`));
  });

  server.on("error", (err) => console.error("[tcp] gateway error:", err.message));
  server.listen(port, host, () => console.log(`TCP gateway (CT1 text protocol) on port ${port}`));
  return server;
}
