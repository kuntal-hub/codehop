# Files in chat — design

Date: 2026-12-20 · Status: approved direction ("direct first, your design is good go with it")

## Intent

People in a Codehop room can share a whole file in chat: attach it, everyone sees a card,
anyone can download it. The user's words: "do not store any files on the server (temporary or
permanent), instead, files should be shared directly between users in the chat. This would
ensure privacy and security of user data."

So the file travels from the sender's browser to each downloader's browser. Codehop's server
only introduces the two browsers to each other. When a direct connection is impossible, the
server may pass the bytes along, encrypted end to end so it cannot read them, piece by piece,
never holding the whole file and never saving anything (the fallback the user accepted).

## Goals

- Attach a file to chat (paperclip in the chat box, drag a file onto the chat panel, paste a
  file into the chat box). One file per message; picking several files sends one message each,
  at most 5 per pick.
- Any file type, up to **25 MB**.
- Everyone in the room sees a card: file icon, name, size, sender, time, with **Download**.
- Download shows progress, can be cancelled, and saves the file through the browser's normal
  download.
- The sender can **Stop sharing** (the card is deleted, like deleting a message).
- A downloaded file is checked against a fingerprint (SHA-256) carried in the card; a file that
  doesn't match is discarded with an error.
- Works on desktop and mobile layouts.

## Non-goals

- Keeping files anywhere: no server storage, no storage on the sender's device. The file lives
  only in the sender's open page.
- Downloading after the sender's page is gone (closed, reloaded, left the room).
- Image previews, captions on file messages, folders, several files in one message.
- Resuming an interrupted download (Retry starts over).
- Files in solo mode (solo has no chat).
- TURN servers or any third-party relay.

## Anti-goals (a failure even if it works)

- File bytes or file names written to the server's disk, database or logs, or held in server
  memory beyond the frame in flight.
- A server that can read relayed file content.
- Server-internal connection ids, IP addresses or session secrets sent to other members by
  Codehop itself (WebRTC's own exposure of IP addresses between the two browsers is accepted —
  see Constraints).
- Breaking existing chat: text messages, replies, edits, deletes, history after a server
  restart, export and import must behave exactly as today.

## Constraints

- **Server limits today:** control socket frames ≤ 512 KB (`maxPayloadBytes`), 30 messages /
  10 s per socket (`socketMessages`). File bytes never go over the control socket.
- **Render free tier** only accepts HTTP/WebSocket on one port: Codehop can't run a STUN or TURN
  server. Direct connections use **Cloudflare's public STUN** (`stun:stun.cloudflare.com:3478`).
  Cloudflare already sits in front of the Render service, so no new party learns users'
  addresses. The STUN URL comes from config (`VITE_STUN_URLS`, comma-separated; empty = none) so
  tests and self-hosters can change it.
- **IP exposure, accepted by the user:** two browsers that connect directly learn each other's
  IP addresses. This only happens between a downloader and the sender of that file.
- **Chat history is kept in server memory** and rebuilt from clients after a server restart. A
  file card is stored the same way: name, size, MIME type and fingerprint only.
- **Secure pages only (my call):** fingerprints and relay encryption need the browser's Web
  Crypto, which exists only on HTTPS pages and `localhost`. On a plain-http page (such as the
  README's phone-on-the-LAN testing) the paperclip, drop target and palette entry are disabled
  with "Sharing files needs a secure (https) page." Cards from others still show, with Download
  disabled for the same reason. The live site is HTTPS, so real users are unaffected; Playwright
  runs on `localhost`, which counts as secure.
- **Rooms hold up to 20 members;** a member may have several tabs (connections). The file lives
  in exactly one tab: the one that shared it.

## Approaches considered

1. **Direct first, server relay as fallback** — _chosen by the user._ Browsers connect with a
   WebRTC data channel; if that fails, an encrypted pass-through over a dedicated WebSocket on
   Codehop's server. Fast and free of server bandwidth in the common case; downloader and sender
   see each other's IP.
2. **Always through the server, encrypted.** Nobody sees addresses, works on every network,
   less to build; slower on the free server and every byte crosses it (encrypted).
3. **Upload to the server or a storage service.** Ruled out: contradicts the user's
   no-storage rule.

## How it works

### The file card (a chat message)

- A chat message may carry `file: { name, size, type, sha256 }`. File messages have empty
  `text`, can be replied to and deleted, and **cannot be edited**.
- `name`: the file's base name, control characters and `/ \` removed, at most 255 characters
  (cut in the middle, extension kept). `type`: MIME string ≤ 100 chars, may be empty.
  `size`: 1 … 25 MB (`LIMITS.maxFileBytes = 25 * 1024 * 1024`); empty files are refused with
  "That file is empty." `sha256`: lowercase hex, computed by the sender before posting.
- Sending is a new client message, `chat:send-file { id, file, replyTo? }`, idempotent by id
  like `chat:send`. The server stores it like a message (name bytes count toward the content
  budget) and broadcasts it as a normal `chat:message`.
- **Availability** is tracked by the server, not stored in history: each file message remembers
  (server-side only) the connection that shared it. It is available while that connection is
  open and in the room. The server tells everyone `chat:file-status { id, available }` when it
  changes, and includes `available` in every chat message view it sends (joins, restores).
- **Re-claiming:** a page that still holds the files (its socket dropped and reconnected, or
  the server restarted and the room was restored) sends `chat:file-claim { ids }` after it
  rejoins. The server accepts ids whose message is a file message authored by this member and
  makes this connection the holder. A page never claims a file it doesn't hold in memory.
- **Stop sharing** = `chat:delete` on the file message (existing path). The page drops the file
  from memory and aborts its uploads of it.
- When the holder's connection closes or leaves the room, the file becomes unavailable and any
  transfers of it are cancelled.

### Setting up a transfer (signaling)

All routed by the server between two connections in the same room. The server keeps a
transfer table (`transferId → { messageId, holder, requester, createdAt, mode }`), never
exposes connection ids, and forgets a transfer when it ends, either side leaves, or after
2 minutes without setup traffic.

1. Downloader → `file:request { messageId, transferId }` (transferId is a client ULID).
   Refused if the message isn't an available file, the requester isn't in the room, or limits
   are hit (below).
2. Server → holder: `file:request { messageId, transferId }`.
3. Both sides exchange `file:signal { transferId, signal }`, where `signal` is an SDP offer or
   answer (≤ 16 KB) or an ICE candidate. The server forwards each to the other side unchanged.
   The **holder makes the offer**.
4. Either side may send `file:cancel { transferId, reason }`; the server forwards it and drops
   the transfer. `file:done { transferId }` ends it normally.
5. Signaling has its own rate limit (200 frames / minute / socket), so ICE candidates don't eat
   into the chat limit.

Limits: a requester has at most 3 downloads in progress; a holder serves at most 4 transfers at
once. Further requests wait in the holder's queue (the downloader sees "Waiting for [name]…")
and start as slots free up; a queued request still times out after 2 minutes.

### Direct path

- `RTCPeerConnection` with the configured STUN servers, one reliable ordered data channel.
- Before any file bytes: a small JSON header (`messageId`, `size`, `sha256`) so the receiver can
  check it's getting the right file.
- Chunks of 16 KB, paced with `bufferedAmountLowThreshold` so the sender never queues more than
  about 1 MB.
- If the data channel isn't open within **10 seconds**, or the connection fails before the last
  byte, the transfer switches to the relay (a failure mid-file starts the file over on the
  relay).

### Relay path (fallback)

- New WebSocket path `PATHS.relay = '/relay'` on the existing server, same origin checks as
  `/control`.
- Either side asks `file:relay { transferId }`; the server answers both sides with
  `file:relay-ticket { transferId, ticket }` — a random one-use ticket per side, valid
  30 seconds. Each opens `/relay?ticket=…`. When both are connected, the server pipes binary
  frames from holder to requester and nothing else.
- **Pass-through only:** no buffering beyond the socket's own; when the requester's
  `bufferedAmount` exceeds 1 MB the server pauses reading the holder's socket. No logging of
  content, names or sizes beyond an anonymous `relay.started` / `relay.ended` event.
- Caps: total bytes per relay ≤ declared size + 5 % overhead (closed if exceeded); at most 20
  relays server-wide and 4 per IP; idle 30 s → closed. Frames ≤ 64 KB.
- **End-to-end encryption:** during signaling the two browsers exchange ECDH P-256 public keys
  (`signal: { kind: 'key', publicKey }`), derive an AES-GCM key with HKDF (salt = transferId),
  and encrypt every chunk (96-bit nonce = chunk counter). The receiver rejects anything that
  doesn't decrypt.
- **Honest limit (say so in the README):** keys pass through Codehop's server, so this stops
  the server from reading or keeping what it relays as built, but would not stop a server that
  had been altered to intercept the key exchange. The same is true of WebRTC's own encryption,
  whose fingerprints also travel through signaling. There is no out-of-band check.

### Receiving and saving

- Chunks collect in memory (25 MB max). At the end, the SHA-256 of the received bytes must
  match the card; otherwise: "Download failed: the file didn't arrive intact." with Retry.
- On success the browser downloads it via an object URL and `<a download="name">`, as
  `application/octet-stream` (no inline rendering), then the URL is revoked.
- The card shows "Downloaded" for the rest of the page's life; downloading again is allowed.

### What people see

Card, in the message list (same grouping and time as text messages):

```
┌──────────────────────────────────────────┐
│ [icon]  report-final.pdf                 │
│         2.4 MB · PDF                     │
│         [ Download ]                     │
└──────────────────────────────────────────┘
```

States on a downloader's card: **Download** → "Connecting…" → progress bar with percent and
**Cancel** (a small "via Codehop's server, encrypted" note when relayed) → "Downloaded" or an
error with **Retry**. "Waiting for [name]…" while queued. When unavailable: "No longer
available — ask [name] to share it again." (Download disabled).

On the sender's own card: "Shared from this tab" and **Stop sharing**, plus "Sending to N" while
uploads run. In the sender's other tabs: "Shared from another tab of yours" (no download from
yourself needed, but allowed).

- **Attach:** paperclip button in the composer (desktop and mobile), drag-and-drop onto the chat
  panel with a "Drop to share in chat" overlay, and pasting a file into the chat box. While the
  fingerprint is computed the card shows "Preparing…".
- **Refusals (toasts):** over 25 MB ("report.zip is larger than 25 MB."), empty file, more than
  5 files at once (the first 5 are sent), offline ("You're offline — files can't be shared right
  now.").
- **Leaving with uploads running:** the browser's "leave site?" prompt while this page is sending
  a file.
- **Replies** to a file message quote "📎 name".
- **Palette:** "Share a file in chat…" opens the file picker.

### Elsewhere

- **Chat export:** Markdown and JSON list a file message as text `📎 name (size)` — never
  contents. Importing such an export brings them back as plain text messages.
- **Server restart:** clients' restore snapshots carry the file metadata; restored file
  messages start unavailable until their holder page re-claims them.
- **Removed or blocked member:** their transfers are cancelled at once; their shared files
  become unavailable.
- **Privacy:** the server logs no file names; `chat.sent`-style events carry counts only.

## Testing the builder must cover

- Unit (server): file message validation and storage; availability on holder leave/close and
  re-claim (only the author, only file messages); transfer routing never crosses rooms; limits
  and timeouts; relay pass-through, caps and ticket expiry.
- Unit (web): name sanitising, chunking/reassembly, fingerprint mismatch, encryption round trip,
  relay fallback decision.
- E2E with two browser contexts: share and download directly (empty STUN list works between
  local contexts); download over the relay (a test-only way to force it); sender leaves →
  "No longer available"; Stop sharing; over-25 MB refusal; export lists the file as text.

## Left to the builder

File-type icon mapping, exact copy of secondary messages, how the relay is forced in tests,
module layout on client and server, whether the fingerprint is computed in a worker, and the
exact queue behaviour beyond the limits above.
