"use strict";
// fake server for testing without the real one

(function () {
  var BOTS = ["sara", "ali"];

  var db = {
    users: {},
    seeded: {},
    groups: ["team4"],
    messages: []
  };

  // random message id
  function mid() { return Date.now() + "-" + Math.random().toString(36).slice(2, 8); }

  // fake socket that acts like a real WebSocket
  window.createFakeSocket = function (protocol) {
    var me = "";
    var sock = { readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null };

    // fill in missing fields
    function full(m) {
      return Object.assign({ type: "chat", id: "", from: "", to: "", group: "", ts: 0, body: "" }, m);
    }

    // fake server -> client
    function emit(m) {
      if (sock.readyState !== 1) return;
      var data = protocol.encode(full(m));
      setTimeout(function () {
        if (sock.readyState === 1 && sock.onmessage) sock.onmessage({ data: data });
      }, 20);
    }

    // save once, false if duplicate id
    function store(m) {
      for (var i = 0; i < db.messages.length; i++) {
        if (db.messages[i].id === m.id) return false;
      }
      db.messages.push(m);
      return true;
    }

    // should this user see this message
    function visible(m) {
      return m.from === me || m.to === me || (m.group && db.groups.indexOf(m.group) >= 0);
    }

    // bots answer after a second
    function botReply(m) {
      var bot, text;
      if (m.group) { bot = "sara"; text = "Got it: " + m.body; }
      else if (BOTS.indexOf(m.to) >= 0) { bot = m.to; text = "Echo from " + bot + ": " + m.body; }
      else return;
      setTimeout(function () {
        var reply = { type: "chat", id: mid(), from: bot, to: m.group ? "" : m.from, group: m.group, ts: Date.now(), body: text };
        store(reply);
        emit(reply);
      }, 900);
    }

    // client -> fake server
    function receive(data) {
      var m;
      try { m = protocol.decode(data); } catch (e) { emit({ type: "error", body: "Bad message" }); return; }

      switch (m.type) {
        case "register":
        case "login":
          if (!m.from || !m.body) { emit({ type: "auth_error", body: "Username and password are required" }); return; }
          if (m.type === "register" && db.users[m.from]) { emit({ type: "auth_error", body: "That username is taken (demo)" }); return; }
          db.users[m.from] = true;
          me = m.from;
          if (!db.seeded[me]) {
            db.seeded[me] = true;
            store({ type: "chat", id: mid(), from: "sara", to: me, group: "", ts: Date.now() - 3600000, body: "Welcome! This is demo mode." });
          }
          emit({ type: "auth_ok", body: "Welcome" });
          emit({ type: "history", body: JSON.stringify(db.messages.filter(visible)) });
          emit({ type: "users", body: JSON.stringify(BOTS.concat([me])) });
          emit({ type: "groups", body: JSON.stringify(db.groups) });
          break;

        case "chat":
          if (store(m)) botReply(m);
          emit({ type: "ack", id: m.id });
          break;

        case "create_group":
          if (m.group && db.groups.indexOf(m.group) < 0) db.groups.push(m.group);
          emit({ type: "groups", body: JSON.stringify(db.groups) });
          break;

        default:
          break;
      }
    }

    sock.send = function (data) {
      setTimeout(function () { if (sock.readyState === 1) receive(data); }, 10);
    };

    sock.close = function () {
      if (sock.readyState === 3) return;
      sock.readyState = 3;
      setTimeout(function () { if (sock.onclose) sock.onclose({}); }, 0);
    };
    sock.serverClose = sock.close;

    setTimeout(function () {
      if (sock.readyState !== 0) return;
      sock.readyState = 1;
      if (sock.onopen) sock.onopen({});
    }, 150);

    return sock;
  };
})();
