-- schema.sql : SQLite tables for users, groups and messages (owner: member 4)

-- One row per registered user; only a salted hash of the password is stored
CREATE TABLE IF NOT EXISTS users (
  username      TEXT PRIMARY KEY,
  password_hash TEXT NOT NULL,
  salt          TEXT NOT NULL,
  created_at    INTEGER NOT NULL
);

-- One row per group
CREATE TABLE IF NOT EXISTS groups (
  name       TEXT PRIMARY KEY,
  owner      TEXT NOT NULL REFERENCES users(username),
  created_at INTEGER NOT NULL
);

-- Who is in which group
CREATE TABLE IF NOT EXISTS group_members (
  group_name TEXT NOT NULL REFERENCES groups(name),
  username   TEXT NOT NULL REFERENCES users(username),
  PRIMARY KEY (group_name, username)
);

-- Every chat message, saved once; the id is the key, so a resent message cannot be saved twice
CREATE TABLE IF NOT EXISTS messages (
  id         TEXT PRIMARY KEY,
  sender     TEXT NOT NULL REFERENCES users(username),
  receiver   TEXT REFERENCES users(username),
  group_name TEXT REFERENCES groups(name),
  body       TEXT NOT NULL,
  sent_at    INTEGER NOT NULL,
  protocol   TEXT,
  CHECK ((receiver IS NULL) <> (group_name IS NULL))   -- a receiver OR a group, never both
);

-- One row per receiver of a message; delivered becomes 1 when that receiver acks
CREATE TABLE IF NOT EXISTS deliveries (
  message_id TEXT NOT NULL REFERENCES messages(id),
  username   TEXT NOT NULL REFERENCES users(username),
  delivered  INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (message_id, username)
);