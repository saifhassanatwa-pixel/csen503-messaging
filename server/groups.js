// groups.js : group chat (owner: member 4)
import { db, saveMessage } from "./db/database.js";
import { sendTo } from "./connections.js";

// Creates a group with its members (the owner is always included); false if the name is taken or a member is unknown
export function createGroup(name, owner, members) {
  if (!name) return false;
  const everyone = [...new Set([owner, ...members])];
  db.exec("BEGIN");
  try {
    db.prepare("INSERT INTO groups (name, owner, created_at) VALUES (?, ?, ?)").run(name, owner, Date.now());
    const addMember = db.prepare("INSERT OR IGNORE INTO group_members (group_name, username) VALUES (?, ?)");
    for (const user of everyone) addMember.run(name, user);
    db.exec("COMMIT");
    return true;
  } catch {
    db.exec("ROLLBACK");
    return false;
  }
}

// Names of the groups this user is in
export function getGroups(username) {
  return db.prepare("SELECT group_name FROM group_members WHERE username = ? ORDER BY group_name")
    .all(username).map((row) => row.group_name);
}

// Usernames in a group
export function getGroupMembers(groupName) {
  return db.prepare("SELECT username FROM group_members WHERE group_name = ?")
    .all(groupName).map((row) => row.username);
}

// Saves a group message once and sends it to every online member except the sender.
// Offline members get it on their next login. Returns { ok, duplicate, error? }.
export function sendToGroup(msg, send = sendTo) {
  const members = getGroupMembers(msg.group);
  if (!members.includes(msg.from)) return { ok: false, error: "You are not in this group" };

  const groupMsg = { ...msg, to: "" };   // a group message never has a receiver, so it never shows in 1-1 chats
  const receivers = members.filter((user) => user !== msg.from);
  if (!saveMessage(groupMsg, receivers)) return { ok: true, duplicate: true };

  for (const user of receivers) send(user, groupMsg);
  return { ok: true, duplicate: false };
}