# Client

This is the chat page that runs on the phones. It's just HTML, CSS and JS, so nothing needs to be installed on the phone.

## Running it

- run `npm start` on the laptop
- on the phone (same wifi/hotspot) open `http://<laptop-ip>:3000`
- register or login and choose JSON or Text (CT1)
- there's also a demo mode button if the server isn't running

## Files

- `index.html` - login screen, chat screen and the new group popup
- `style.css` - layout for phones
- `app.js` - all the client logic
- `demo.js` - fake server, only used in demo mode

## How it works

- the client connects with a websocket to `/?proto=json` or `/?proto=text` and then sends login or register
- encode/decode comes from member 3's `/protocols/index.js` so we use the same code as the server
- each message is put in a chat using `group`, or the other person's name for private chats, so chats don't mix
- when you send a message it shows `…` until the server acks it, then it shows `✓`
- messages that weren't acked stay in the outbox and get sent again after reconnecting (the server ignores ids it already has)
- when we receive a message we ack it so the server knows it was delivered
- we save the ids we already showed so the same message never shows twice
- if the connection closes it retries every 2 seconds and logs in again
- when the phone gets its network back (airplane mode off) it reconnects right away using the browser `online` event
- text is sent exactly as typed (new lines, arabic, `|`, quotes...) and shown with `textContent` so it can't run as html
- "+ Group" sends `create_group` with the name and the members you picked

## Limits

- the outbox is only in memory, so if you reload the page before the `✓` that message is lost
- the group popup only shows people who are online or you already talked to
- it's plain http so everything has to be on the same network
- the time on a message is the sender's phone time
