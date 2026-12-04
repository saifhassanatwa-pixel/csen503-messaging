// database.js : all SQLite reads and writes (owner: member 4)
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { scryptSync, randomBytes, timingSafeEqual } from "node:crypto";

// Paths relative to this file, so the server can be started from any folder
const DB_FILE = new URL("./chat.db", import.meta.url);
const SCHEMA_FILE = new URL("./schema.sql", import.meta.url);

// Open the database and create the tables if they do not exist yet
const db = new DatabaseSync(DB_FILE);
db.exec("PRAGMA foreign_keys = ON;");
db.exec("PRAGMA journal_mode = WAL;");
db.exec("PRAGMA synchronous = NORMAL;");
db.exec(readFileSync(SCHEMA_FILE, "utf8"));

// Prepared once, reused for every message
const insertMessage = db.prepare(
  `INSERT INTO messages (id, sender, receiver, group_name, body, sent_at, protocol)
   VALUES (?, ?, ?, ?, ?, ?, ?)`
);
const insertDelivery = db.prepare("INSERT OR IGNORE INTO deliveries (message_id, username) VALUES (?, ?)");
const DUPLICATE_ID = 1555; // SQLite error code: this message id is already saved

// Hashes a password with its salt (scrypt)
function hashPassword(password, salt) {
  return scryptSync(password, salt, 64).toString("hex");
}

// Turns a database row back into a protocol message
function toMessage(row) {
  return { type: "chat", id: row.id, from: row.sender, to: row.receiver || "",
           group: row.group_name || "", ts: row.sent_at, body: row.body };
}

// Creates an account; false if the name is taken or empty
export function registerUser(username, password) {
  if (!username || !password) return false;
  const salt = randomBytes(16).toString("hex");
  try {
    db.prepare("INSERT INTO users (username, password_hash, salt, created_at) VALUES (?, ?, ?, ?)")
      .run(username, hashPassword(password, salt), salt, Date.now());
    return true;
  } catch {
    return false;
  }
}

// True only if the user exists and the password matches
export function checkLogin(username, password) {
  const user = db.prepare("SELECT password_hash, salt FROM users WHERE username = ?").get(username);
  if (!user) return false;
  const attempt = Buffer.from(hashPassword(password, user.salt), "hex");
  return timingSafeEqual(attempt, Buffer.from(user.password_hash, "hex"));
}

// True if this username is registered
export function userExists(username) {
  return !!db.prepare("SELECT 1 FROM users WHERE username = ?").get(username);
}

// Saves a message once, plus one delivery row per receiver, all or nothing.
// Returns false if the id was already saved (a resend); any other error is thrown.
export function saveMessage(msg, receivers = msg.to ? [msg.to] : []) {
  db.exec("BEGIN");
  try {
    insertMessage.run(msg.id, msg.from, msg.to || null, msg.group || null,
                      msg.body, msg.ts || Date.now(), msg.protocol || null);
    for (const user of receivers) insertDelivery.run(msg.id, user);
    db.exec("COMMIT");
    return true;
  } catch (err) {
    db.exec("ROLLBACK");
    if (err.errcode === DUPLICATE_ID) return false;
    throw err;
  }
}

// Called when a receiver's ack arrives
export function markDelivered(messageId, username) {
  db.prepare("UPDATE deliveries SET delivered = 1 WHERE message_id = ? AND username = ?")
    .run(messageId, username);
}

// Messages sent to this user while they were offline, oldest first
export function getUndelivered(username) {
  return db.prepare(
    `SELECT m.* FROM messages m
     JOIN deliveries d ON d.message_id = m.id
     WHERE d.username = ? AND d.delivered = 0
     ORDER BY m.sent_at`
  ).all(username).map(toMessage);
}

// Everything the user sent or was meant to receive, oldest first
export function getHistory(username) {
  return db.prepare(
    `SELECT DISTINCT m.* FROM messages m
     LEFT JOIN deliveries d ON d.message_id = m.id
     WHERE m.sender = ? OR d.username = ?
     ORDER BY m.sent_at`
  ).all(username, username).map(toMessage);
}

// Shared connection, used by groups.js
export { db };