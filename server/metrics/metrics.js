// metrics.js : live server statistics for the /metrics dashboard (owner: member 4)
const startedAt = Date.now();
const WINDOW_MS = 5000; // messages/s and bytes/s are averaged over the last 5 s

let activeConnections = 0;
let peakConnections = 0;
let totalMessages = 0;
let totalBytes = 0;
const connectionsByProtocol = { json: 0, text: 0 };
const messagesByProtocol = { json: 0, text: 0 };
const bytesByProtocol = { json: 0, text: 0 };
const recent = []; // { time, bytes } of each message in the last 5 s
let processingSum = 0;
let processingCount = 0;

// Drops messages older than 5 s from the window
function trimWindow(now) {
  while (recent.length && now - recent[0].time > WINDOW_MS) recent.shift();
}

// A client connected
export function onConnect(protocol) {
  activeConnections++;
  peakConnections = Math.max(peakConnections, activeConnections);
  if (protocol in connectionsByProtocol) connectionsByProtocol[protocol]++;
}

// A client disconnected
export function onDisconnect(protocol) {
  activeConnections = Math.max(0, activeConnections - 1);
  if (protocol in connectionsByProtocol) {
    connectionsByProtocol[protocol] = Math.max(0, connectionsByProtocol[protocol] - 1);
  }
}

// A chat message was handled: its protocol, size in bytes and server time in ms
export function onMessage(protocol, bytes, processingMs) {
  const now = Date.now();
  totalMessages++;
  totalBytes += bytes;
  if (protocol in messagesByProtocol) {
    messagesByProtocol[protocol]++;
    bytesByProtocol[protocol] += bytes;
  }
  recent.push({ time: now, bytes });
  trimWindow(now);
  if (typeof processingMs === "number" && processingMs >= 0) {
    processingSum += processingMs;
    processingCount++;
  }
}

// All numbers shown on the dashboard
export function getStats() {
  const now = Date.now();
  trimWindow(now);
  const windowBytes = recent.reduce((sum, m) => sum + m.bytes, 0);
  const avgSize = (p) =>
    messagesByProtocol[p] ? +(bytesByProtocol[p] / messagesByProtocol[p]).toFixed(1) : 0;
  return {
    uptimeSeconds: Math.round((now - startedAt) / 1000),
    activeConnections,
    peakConnections,
    connectionsByProtocol: { ...connectionsByProtocol },
    totalMessages,
    totalBytes,
    messagesPerSecond: +(recent.length / (WINDOW_MS / 1000)).toFixed(2),
    bytesPerSecond: Math.round(windowBytes / (WINDOW_MS / 1000)),
    messagesByProtocol: { ...messagesByProtocol },
    avgMessageBytes: { json: avgSize("json"), text: avgSize("text") },
    avgProcessingMs: processingCount ? +(processingSum / processingCount).toFixed(2) : null,
  };
}