//server: 4 s heartbeat, TCP gateway hook
import http from "node:http";
import os from "node:os";
import path from "node:path";
import express from "express";
import { WebSocketServer } from "ws";
import { handleConnect, handleMessage, handleClose, getStats } from "./router.js";
import { load } from "./loader.js";

const PORT = 3000;
const ROOT = path.resolve(import.meta.dirname, ".."); 

const app = express();
app.use("/protocols", express.static(path.join(ROOT, "protocols"))); 
app.use(express.static(path.join(ROOT, "client")));                
app.get("/ping", (req, res) => res.send("Server is running"));
app.get("/metrics", (req, res) => res.sendFile(path.join(ROOT, "server", "metrics", "dashboard.html")));
app.get("/metrics.json", async (req, res) => {
  try {
    res.json(await getStats());
  } catch {
    res.status(500).json({ error: "metrics unavailable" });
  }
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server });

wss.on("connection", (socket, req) => {
  const wanted = new URL(req.url, "http://localhost").searchParams.get("proto");
  const protoName = wanted === "text" ? "text" : "json"; 
  socket.isAlive = true;
  handleConnect(socket, protoName);

  socket.on("pong", () => { socket.isAlive = true; });
  socket.on("message", (data) => handleMessage(socket, data.toString()));
  socket.on("close", () => handleClose(socket));
  socket.on("error", (err) => console.error("[socket] error:", err.message));
});


const HEARTBEAT_MS = 4000;
const heartbeat = setInterval(() => {
  for (const socket of wss.clients) {
    if (!socket.isAlive) { socket.terminate(); continue; }
    socket.isAlive = false;
    socket.ping();
  }
}, HEARTBEAT_MS);
wss.on("close", () => clearInterval(heartbeat));

function laptopIPs() {
  return Object.values(os.networkInterfaces()).flat()
    .filter((i) => i.family === "IPv4" && !i.internal)
    .map((i) => i.address);
}

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Server running on port ${PORT}`);
  for (const ip of laptopIPs()) console.log(`  Phones open: http://${ip}:${PORT}`);
  console.log(`  Metrics:     http://localhost:${PORT}/metrics`);
});

const TCP_PORT = 4000;
const gateway = await load("../protocols/tcp/gateway.js", null);
gateway?.startTcpGateway({ port: TCP_PORT, handleConnect, handleMessage, handleClose });
