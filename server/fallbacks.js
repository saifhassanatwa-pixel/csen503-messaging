//server: fallbacks match the real modules
export const protocols = {
  getProtocol() {
    return {
      encode: (msg) => JSON.stringify(msg),
      decode: (text) => {
        const msg = JSON.parse(text);
        if (!msg || typeof msg !== "object" || !msg.type) throw new Error("not a valid message");
        return msg;
      },
    };
  },
};

const users = new Map();
const messages = [];
export const db = {
  registerUser(name, pw) {
    if (users.has(name)) return false;
    users.set(name, pw); 
    return true;
  },
  userExists(name) {
    return users.has(name);
  },
  checkLogin(name, pw) {
    return users.get(name) === pw;
  },
  saveMessage(msg) {
    if (messages.some((m) => m.id === msg.id)) return false;
    messages.push({ ...msg, delivered: false });
    return true;
  },
  markDelivered(id) {
    const m = messages.find((x) => x.id === id);
    if (m) m.delivered = true;
  },
  getHistory(user) {
    return messages.filter((m) => m.from === user || m.to === user);
  },
  getUndelivered(user) {
    return messages.filter((m) => m.to === user && !m.delivered);
  },
};

export const groups = {
  createGroup() { return true; },
  getGroups() { return []; },
  getGroupMembers() { return []; },
  sendToGroup() { return { ok: true, duplicate: false }; }, 
};

const stats = { activeConnections: 0, totalMessages: 0 };
export const metrics = {
  onConnect() { stats.activeConnections++; },
  onDisconnect() { stats.activeConnections--; },
  onMessage() { stats.totalMessages++; },
  getStats() { return { ...stats }; },
};
