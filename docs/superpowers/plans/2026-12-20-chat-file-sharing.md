# Files in Chat Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** People in a room share files in chat; files go browser to browser (WebRTC), with an
end-to-end encrypted pass-through on Codehop's server as fallback, and are never stored.

**Architecture:** A file message is a chat message with `file` metadata; the server tracks which
connection holds each file and routes signaling between the two connections of a transfer. A new
`/relay` WebSocket pipes encrypted bytes when a direct data channel fails. The web app keeps
shared `File`s in memory, runs transfers through a small engine (`lib/files/`), and renders file
cards in chat.

**Tech Stack:** TypeScript, zod (packages/shared), Node + ws (apps/server), React 19 + zustand +
sonner (apps/web), WebRTC data channels, Web Crypto (SHA-256, ECDH P-256, HKDF, AES-GCM),
Vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-chat-file-sharing-design.md`

## Global Constraints

- File size: 1 byte … `LIMITS.maxFileBytes = 25 * 1024 * 1024`. Empty file → toast "That file is empty."
- Over the limit → toast "`<name>` is larger than 25 MB." At most 5 files per pick (first 5 sent).
- File name: base name, control characters and `/ \` removed, ≤ 255 chars, cut in the middle keeping the extension. MIME type ≤ 100 chars, may be empty. `sha256`: 64 lowercase hex chars.
- File messages have `text: ''`, can be replied to and deleted, never edited.
- Never write file bytes or file names to server logs, disk, or anything beyond the frame in flight. Server events carry counts only.
- Server-internal connection ids are never sent to clients.
- Signaling has its own limit: 200 frames / minute / socket (not the 30 / 10 s chat limit). SDP ≤ 16 KB.
- Requester ≤ 3 downloads in progress; holder serves ≤ 4 transfers at once, more wait in the holder's queue. A transfer with no setup traffic for 2 minutes is dropped (unless its relay is running).
- Direct: STUN from `VITE_STUN_URLS` (comma-separated, default `stun:stun.cloudflare.com:3478`, empty = none). Chunks of 16 KB; sender keeps ≤ ~1 MB buffered. Data channel not open in **10 s** or failure mid-file → relay, starting the file over.
- Relay: path `/relay`, one-use tickets valid 30 s, frames ≤ 64 KB, bytes ≤ declared size + 5 % (+ one frame), ≤ 20 relays server-wide and ≤ 4 per IP, idle 30 s → closed, server pauses the holder when the requester's `bufferedAmount` > 1 MB.
- Relay encryption: ECDH P-256 keys exchanged as `signal.kind: 'key'`; HKDF-SHA-256 with salt = transferId; AES-GCM with a 96-bit nonce = chunk counter.
- Sharing needs a secure page (`window.isSecureContext && crypto.subtle`); otherwise attach/drop/palette disabled with "Sharing files needs a secure (https) page." and Download disabled likewise.
- Copy: "Preparing…", "Connecting…", "Waiting for `<name>`…", "via Codehop's server, encrypted", "Downloaded", "Download failed: the file didn't arrive intact.", "No longer available — ask `<name>` to share it again.", "Shared from this tab", "Shared from another tab of yours", "Sending to N", "Stop sharing", "Drop to share in chat", "You're offline — files can't be shared right now.", palette "Share a file in chat…". Export / reply quote text: `📎 <name> (<size>)` / `📎 <name>`.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (or the model that wrote them). Write commit messages to a file without a BOM and use `git commit -F`.
- Shell: PowerShell (Git Bash cannot start on this machine). Tests: `pnpm --filter @codehop/shared test`, `pnpm --filter @codehop/server test`, `pnpm --filter @codehop/web test`, `pnpm typecheck`, `pnpm lint`, E2E `pnpm test:e2e -- <spec>`.
- E2E: the user may have their own dev server on 8787; don't stop it. Never commit `prompt.txt` or `.superpowers/`.

## Review Focus

1. The sender has the room open in two tabs: a download must reach the tab that shared the file, never the other one (Task 3 test).
2. The sender's connection drops and comes back with the page still open: their files become available again (Task 2 claim test, Task 7 E2E with `context.setOffline`).
3. Five people download the same file at once: four run, the fifth waits and then starts (Task 6 queue test).
4. The downloader leaves the room mid-transfer: the holder is told, its upload slot frees (Task 3 test).
5. Bad bytes: a relay peer sends more than declared, or the received data doesn't match the fingerprint — closed / rejected, nothing saved (Task 4 and Task 6 tests).

---

### Task 1: Shared protocol and helpers

**Files:**

- Modify: `packages/shared/src/constants.ts` (`LIMITS.maxFileBytes`, `PATHS.relay = '/relay'`, transfer constants)
- Modify: `packages/shared/src/protocol.ts`
- Create: `packages/shared/src/files.ts` (exported from the package index)
- Test: `packages/shared/src/files.test.ts`, `packages/shared/src/protocol.test.ts` (extend if present, else create)

**Interfaces:**

- Produces:
  - `LIMITS.maxFileBytes`, `FILE_LIMITS = { maxPerPick: 5, maxDownloadsPerRequester: 3, maxUploadsPerHolder: 4, setupTimeoutMs: 120_000, directOpenTimeoutMs: 10_000, chunkBytes: 16 * 1024, relayTicketTtlMs: 30_000, relayIdleMs: 30_000, relayMaxFrameBytes: 64 * 1024, relayMaxServer: 20, relayMaxPerIp: 4, signalLimitPerMin: 200, maxSdpBytes: 16 * 1024 }` in constants.ts
  - `chatFileSchema = z.object({ name, size, type, sha256 })`, type `ChatFile`
  - `chatMessageSchema` gains `file: chatFileSchema.optional()` and `fileAvailable: z.boolean().optional()` (server-filled; ignored when clients send it in restore batches)
  - `fileSignalSchema` (discriminated on `kind`): `{kind:'offer'|'answer', sdp: string ≤ maxSdpBytes}`, `{kind:'ice', candidate: string ≤ 4096, sdpMid: string|null, sdpMLineIndex: number|null}`, `{kind:'end-of-candidates'}`, `{kind:'key', publicKey: base64 string ≤ 256}`; type `FileSignal`
  - Client messages: `chat:send-file {id, file, replyTo?}`, `chat:file-claim {ids: ulid[] ≤ 500}`, `file:request {messageId, transferId}`, `file:signal {transferId, signal}`, `file:cancel {transferId, reason: 'cancelled'|'failed'|'busy'}`, `file:done {transferId}`, `file:relay {transferId}`
  - Server messages: `chat:file-status {id, available}`, `file:request {messageId, transferId}` (to holder), `file:signal {transferId, signal}`, `file:cancel {transferId, reason: 'cancelled'|'failed'|'busy'|'gone'}`, `file:done {transferId}`, `file:relay-ticket {transferId, ticket: 32-char base64url}`
  - `sanitizeFileName(name: string): string`, `formatBytes(n: number): string` ("512 B", "2.4 MB", "25 MB"), `fileMessageText(file: ChatFile): string` → `📎 report.pdf (2.4 MB)`, `fileQuoteText(file: ChatFile): string` → `📎 report.pdf`

- [ ] **Step 1: Write the failing tests**

```ts
test('sanitizeFileName strips folders and control characters', () => {
  expect(sanitizeFileName('C:\\Users\\a\\re\u0007port.pdf')).toBe('report.pdf')
  expect(sanitizeFileName('../../etc/passwd')).toBe('passwd')
})
test('sanitizeFileName keeps the extension when cutting to 255', () => {
  const out = sanitizeFileName('a'.repeat(400) + '.tar.gz')
  expect(out.length).toBe(255)
  expect(out.endsWith('.gz')).toBe(true)
})
test('sanitizeFileName never returns empty', () => {
  expect(sanitizeFileName('\u0001/')).toBe('file')
})
test('fileMessageText', () => {
  expect(
    fileMessageText({
      name: 'report.pdf',
      size: 2_516_582,
      type: 'application/pdf',
      sha256: 'a'.repeat(64),
    }),
  ).toBe('📎 report.pdf (2.4 MB)')
})
test('chatFileSchema refuses 0 bytes, > 25 MB and bad hashes', () => {
  const ok = { name: 'a.txt', size: 1, type: '', sha256: 'a'.repeat(64) }
  expect(chatFileSchema.safeParse(ok).success).toBe(true)
  expect(chatFileSchema.safeParse({ ...ok, size: 0 }).success).toBe(false)
  expect(chatFileSchema.safeParse({ ...ok, size: 25 * 1024 * 1024 + 1 }).success).toBe(false)
  expect(chatFileSchema.safeParse({ ...ok, sha256: 'A'.repeat(64) }).success).toBe(false)
})
test('file:signal refuses an SDP over 16 KB', () => {
  const msg = {
    type: 'file:signal',
    transferId: ULID,
    signal: { kind: 'offer', sdp: 'x'.repeat(16 * 1024 + 1) },
  }
  expect(parseClientMessage(JSON.stringify(msg)).ok).toBe(false)
})
```

- [ ] **Step 2: Run** `pnpm --filter @codehop/shared test` — Expected: FAIL (missing exports).
- [ ] **Step 3: Implement** the constants, schemas and helpers above. `chatFileSchema.name` uses the same rules as `sanitizeFileName` (refine: `sanitizeFileName(n) === n`).
- [ ] **Step 4: Run** `pnpm --filter @codehop/shared test` and `pnpm typecheck` — Expected: PASS (typecheck may fail in server/web on non-exhaustive switches; add `case` stubs that do nothing for now only where the compiler demands it).
- [ ] **Step 5: Commit** "Shared: file messages and transfer signaling in the protocol".

---

### Task 2: Server — file messages and availability

**Files:**

- Modify: `apps/server/src/rooms/types.ts` (`StoredMessage.file?: ChatFile`, `StoredMessage.holder?: Connection`)
- Modify: `apps/server/src/rooms/RoomManager.ts` (new event `connectionRemoved: Set<(room: Room, member: Member, conn: Connection) => void>`, fired from `disconnect`, `leaveCurrentRoom`, `expel` (each connection) and before a room is destroyed (each connection still in it))
- Modify: `apps/server/src/rooms/views.ts` (`toChatView` includes `file` and `fileAvailable: holder !== undefined` for file messages)
- Modify: `apps/server/src/rooms/chat.ts`, `apps/server/src/control/controlServer.ts`
- Test: `apps/server/src/rooms/chat.test.ts` (extend)

**Interfaces:**

- Consumes: Task 1 schemas.
- Produces: `ChatService.sendFile(conn, id, file, replyTo?): Result`, `ChatService.claim(conn, ids: string[]): Result`, `ChatService.isAvailable(room, messageId): Connection | undefined` (the holder), `ChatService.events.fileUnavailable: Set<(room: Room, messageId: string) => void>` (Task 3 cancels transfers on it). `RoomEvents.connectionRemoved`.

- [ ] **Step 1: Write the failing tests** (names and assertions):
  - `sendFile stores the file and broadcasts it as available` — every member receives `chat:message` with `message.file` equal to the sent file, `text: ''`, `fileAvailable: true`.
  - `sendFile is idempotent by id` — same id twice → one stored message, the sender gets the stored copy back.
  - `the file becomes unavailable when the sharing connection closes, even if the member has another tab` — member with conns A and B shares from A; `rooms.disconnect(A)` → everyone gets `chat:file-status {id, available:false}`; B still in the room.
  - `claim makes a reconnected page the holder again` — after disconnect, a new conn of the same member joins and claims → `chat:file-status {available:true}`.
  - `claim ignores other members' files, text messages and deleted messages` — no status broadcast, holder unchanged.
  - `chat:edit on a file message is forbidden` — `{ok:false, code:'forbidden'}`.
  - `deleting a file message clears its holder and fires fileUnavailable`.
  - `restored file messages arrive unavailable` — `restoreBatch` with a file message → stored with `file`, view `fileAvailable: false`; a client-sent `fileAvailable: true` is ignored.
  - `file name bytes count toward the content budget`.
- [ ] **Step 2: Run** `pnpm --filter @codehop/server test -- chat` — Expected: FAIL.
- [ ] **Step 3: Implement.** `sendFile` mirrors `send` (tombstone/idempotency/reply rules) with `text: ''`, `holder: conn`. Subscribe to `connectionRemoved`: for each file message in that room whose holder is that connection → clear holder, broadcast `chat:file-status`, fire `fileUnavailable`. Route `chat:send-file` and `chat:file-claim` in `controlServer.ts`. Log `chat.file_shared` with `{ count }` only.
- [ ] **Step 4: Run** `pnpm --filter @codehop/server test` — Expected: PASS (whole server suite).
- [ ] **Step 5: Commit** "Server: file messages and which tab holds each file".

---

### Task 3: Server — transfer signaling

**Files:**

- Create: `apps/server/src/rooms/fileTransfers.ts`
- Modify: `apps/server/src/control/controlServer.ts` (route `file:*`; signaling limiter)
- Test: `apps/server/src/rooms/fileTransfers.test.ts`

**Interfaces:**

- Consumes: `ChatService.isAvailable`, `ChatService.events.fileUnavailable`, `RoomEvents.connectionRemoved`, `RoomEvents.memberRemoved`.
- Produces: `class FileTransferService { request(conn, messageId, transferId): Result; signal(conn, transferId, signal): Result; cancel(conn, transferId, reason): Result; done(conn, transferId): Result; relay(conn, transferId): Result; takeTicket(ticket: string): { transferId: string; side: 'holder' | 'requester'; size: number; ip: string } | undefined; relayStarted(transferId): void; relayEnded(transferId): void; dispose(): void }`. Tickets: 24 random bytes as base64url (32 chars), one use, `FILE_LIMITS.relayTicketTtlMs`.

- [ ] **Step 1: Write the failing tests:**
  - `request reaches the connection that shared the file, not another tab of the same member` — holder member has conns A (shared) and B; requester's `file:request` → A receives `file:request {messageId, transferId}`, B receives nothing.
  - `signal is forwarded to the other side only` — holder signal → requester; requester signal → holder; a third member sending a signal for that transferId → `forbidden`.
  - `request is refused for an unavailable, deleted, or text message` — `not_found`.
  - `a requester can have at most 3 transfers` — 4th → `limit_reached`.
  - `a transferId cannot be reused or hijacked` — second `request` with the same id → `forbidden`.
  - `the requester leaving mid-transfer cancels it and tells the holder` — `rooms.leave(requesterConn)` → holder gets `file:cancel {transferId, reason:'gone'}`; the transfer is gone.
  - `the file becoming unavailable cancels its transfers` — requester gets `file:cancel {reason:'gone'}`.
  - `removing a member cancels their transfers`.
  - `a transfer with no setup traffic for 2 minutes is dropped` — fake clock; after 120 s both sides get `file:cancel {reason:'failed'}`; with a relay running (`relayStarted`) it is kept.
  - `relay gives each side its own one-use ticket` — both get `file:relay-ticket`, tickets differ, `takeTicket` works once, not after 30 s.
  - `cancel and done are forwarded and end the transfer`.
  - `transfers never cross rooms` — a member of another room can't request or signal.
  - In `controlServer.test.ts` (or the existing control tests): `file:signal frames use their own limit` — 100 signals in 10 s are not rate limited; the 201st within a minute is.
- [ ] **Step 2: Run** `pnpm --filter @codehop/server test -- fileTransfers` — Expected: FAIL.
- [ ] **Step 3: Implement.** Map `transferId → { messageId, room, holder, requester, size, lastActivity, relaying }`; one sweep timer (unref'd). In `controlServer.ts`, add `isFileSignal(data)` (prefix `{"type":"file:signal"`) choosing a per-socket `RateLimiter({ limit: FILE_LIMITS.signalLimitPerMin, windowMs: 60_000 })` like `isBulkChat`.
- [ ] **Step 4: Run** `pnpm --filter @codehop/server test` — Expected: PASS.
- [ ] **Step 5: Commit** "Server: route file transfer setup between the two tabs".

---

### Task 4: Server — relay

**Files:**

- Create: `apps/server/src/relay/relayServer.ts`
- Modify: `apps/server/src/app.ts` (upgrade `PATHS.relay` with the same origin check), `apps/server/src/control/controlServer.ts` (expose the `FileTransferService` so `app.ts` can hand it to the relay)
- Test: `apps/server/src/relay/relayServer.test.ts`

**Interfaces:**

- Consumes: `FileTransferService.takeTicket`, `relayStarted`, `relayEnded`.
- Produces: `createRelayServer({ transfers, logger, limits? }): { wss: WebSocketServer; close(): void }`. Holder sends binary frames; the relay forwards them to the requester; text frames and requester→holder frames close the pair (code 1008).

- [ ] **Step 1: Write the failing tests** (real ws clients against a test http server, as other server tests do):
  - `pipes binary frames from holder to requester unchanged` — 3 frames in, same 3 frames out, in order.
  - `waits for both sides before forwarding` — frames sent before the requester connects arrive after it connects, or the holder isn't read until then (assert arrival, not buffering strategy).
  - `refuses a missing, used or expired ticket` — socket closed with 1008.
  - `closes the pair when more than size + 5 % + one frame arrives` — both sockets closed.
  - `refuses frames over 64 KB` — closed.
  - `closes after 30 s idle` (fake timers or short injected limits).
  - `at most 20 relays server-wide and 4 per IP` (inject small limits) — the extra one is refused.
  - `logs no names or sizes` — logger spy sees only `relay.started` / `relay.ended` with counts.
- [ ] **Step 2: Run** `pnpm --filter @codehop/server test -- relay` — Expected: FAIL.
- [ ] **Step 3: Implement.** `WebSocketServer({ noServer: true, maxPayload: FILE_LIMITS.relayMaxFrameBytes })`. Backpressure: after forwarding, if `requester.bufferedAmount > 1 MB` pause the holder's underlying socket (`holderWs._socket.pause()`), resume from the send callback once below. On either side closing, close the other and call `relayEnded`.
- [ ] **Step 4: Run** `pnpm --filter @codehop/server test` — Expected: PASS.
- [ ] **Step 5: Commit** "Server: encrypted-file pass-through on /relay".

---

### Task 5: Web — file primitives (hash, chunks, encryption, secure check)

**Files:**

- Create: `apps/web/src/lib/files/fileHash.ts`, `chunks.ts`, `e2eCrypto.ts`, `secure.ts`
- Test: `apps/web/src/lib/files/chunks.test.ts`, `e2eCrypto.test.ts`, `fileHash.test.ts`

**Interfaces:**

- Produces:
  - `sha256Hex(data: Blob | ArrayBuffer): Promise<string>`
  - `encodeHeader(h: { messageId: string; size: number; sha256: string }): string`, `decodeHeader(s: string): Header | null`
  - `sliceChunks(file: Blob, chunkBytes = FILE_LIMITS.chunkBytes): AsyncGenerator<ArrayBuffer>`
  - `class Reassembler { constructor(expectedSize: number); push(chunk: ArrayBuffer): void /* throws on overflow */; get received(): number; get complete(): boolean; blob(): Blob }`
  - `generateKeyPair(): Promise<CryptoKeyPair>`, `exportPublicKey(k: CryptoKey): Promise<string>` (base64 raw), `deriveTransferKey(own: CryptoKeyPair, peerPublicKey: string, transferId: string): Promise<CryptoKey>`, `encryptChunk(key, counter: number, data: ArrayBuffer): Promise<ArrayBuffer>`, `decryptChunk(key, counter: number, data: ArrayBuffer): Promise<ArrayBuffer>` (rejects on tamper)
  - `canShareFiles(): boolean`
- [ ] **Step 1: Write the failing tests:**
  - `sha256Hex matches a known vector` — `sha256Hex(new TextEncoder().encode('abc').buffer)` → `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`.
  - `sliceChunks + Reassembler round-trip 100 001 bytes` — 7 chunks of ≤ 16 384; reassembled bytes equal the input.
  - `Reassembler throws when more than the expected size arrives`.
  - `two key pairs derive the same key and decrypt each other's chunks`.
  - `decryptChunk rejects a tampered chunk and a wrong counter`.
  - `keys derived with different transferIds don't match`.
- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- files` — Expected: FAIL.
- [ ] **Step 3: Implement** with Web Crypto only (no new dependency). Nonce: 12 bytes, last 8 = counter big-endian.
- [ ] **Step 4: Run** `pnpm --filter @codehop/web test -- files` — Expected: PASS.
- [ ] **Step 5: Commit** "Web: file fingerprints, chunks and transfer encryption".

---

### Task 6: Web — transfer engine

**Files:**

- Create: `apps/web/src/lib/files/peer.ts` (direct data channel), `relayClient.ts`, `transfers.ts` (holder registry, queue, downloads), `apps/web/src/store/fileTransfers.ts`
- Modify: `apps/web/src/lib/config.ts` (`STUN_URLS` from `VITE_STUN_URLS`, default `stun:stun.cloudflare.com:3478`, empty string = `[]`; `RELAY_URL` = ws(s) + `PATHS.relay`), `apps/web/src/lib/session.ts` (dispatch `file:request`, `file:signal`, `file:cancel`, `file:done`, `file:relay-ticket`, `chat:file-status` to the engine / chat store)
- Test: `apps/web/src/lib/files/transfers.test.ts`

**Interfaces:**

- Consumes: Task 5 primitives; `control.send` from `lib/connection`.
- Produces:
  - `holdFile(messageId: string, file: File): void`, `releaseFile(messageId: string): void`, `heldFileIds(): string[]`, `releaseAllFiles(): void`
  - `startDownload(messageId: string): void`, `cancelDownload(messageId: string): void`
  - handlers `onFileRequest(msg)`, `onFileSignal(msg)`, `onFileCancel(msg)`, `onFileDone(msg)`, `onRelayTicket(msg)`
  - `useFileTransfers` store: `downloads: Record<messageId, { status: 'waiting' | 'connecting' | 'receiving' | 'done' | 'failed'; received: number; size: number; relayed: boolean; error?: string }>`, `uploads: Record<messageId, number /* active count */>`
  - Test seam: `setTransportFactory(f: { direct(...): DirectTransport; relay(...): RelayTransport } | null)` so unit tests run without WebRTC/WebSocket.
  - Force relay for E2E: `localStorage['cs.test.forceRelay'] === '1'` skips the direct attempt.
- Behaviour: a download is `waiting` ("Waiting for `<name>`…") from `file:request` until the holder's first signal arrives (it may sit in the holder's queue), and also while the requester already has 3 running; then `connecting`. Holder makes the offer; header first, then chunks; requester verifies `size` and `sha256` from the card, then saves via object URL + `<a download>` as `application/octet-stream` and revokes the URL. Relay path: both sides send `{kind:'key'}` signals, holder requests `file:relay`, encrypts each chunk; requester decrypts. Requester sends `file:done` after verifying.
- [ ] **Step 1: Write the failing tests** (fake transports, fake `control.send` capture):
  - `the holder serves at most 4 at once and starts the 5th when one ends` — 5 `onFileRequest`; 4 transports created; finishing one creates the 5th.
  - `a download that doesn't open in 10 s switches to the relay and starts over` — fake timers; `file:relay` sent; status `relayed: true`.
  - `a direct failure mid-file switches to the relay`.
  - `a file whose fingerprint doesn't match is not saved` — status `failed`, error "Download failed: the file didn't arrive intact.", no download link created.
  - `more bytes than the card's size fails the download`.
  - `file:cancel from the holder fails the download; releaseFile aborts its uploads`.
  - `a requester never has more than 3 downloads running` — the 4th stays `waiting` until one ends.
  - `forceRelay skips the direct attempt`.
- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- transfers` — Expected: FAIL.
- [ ] **Step 3: Implement.** `peer.ts`: `RTCPeerConnection({ iceServers: STUN_URLS.map((urls) => ({ urls })) })`, one ordered data channel, `bufferedAmountLowThreshold = 256 KB`, wait when `bufferedAmount > 1 MB`. `relayClient.ts`: `new WebSocket(`${RELAY_URL}?ticket=…`)`, `binaryType = 'arraybuffer'`, same pacing on `bufferedAmount`.
- [ ] **Step 4: Run** `pnpm --filter @codehop/web test` and `pnpm typecheck` — Expected: PASS.
- [ ] **Step 5: Commit** "Web: file transfer engine (direct first, encrypted relay fallback)".

---

### Task 7: Web — sharing a file

**Files:**

- Modify: `apps/web/src/lib/chat/chatActions.ts` (`shareFiles`, `fileFrame`), `apps/web/src/lib/session.ts` (send `chat:file-claim` with `heldFileIds()` after `room:joined` for the same room; `releaseAllFiles()` when leaving a room), `apps/web/src/components/chat/Composer.tsx` (paperclip + paste), `apps/web/src/components/chat/ChatPanel.tsx` (drop overlay), `apps/web/src/components/palette/CommandPalette.tsx`, `apps/web/src/store/chatModel.ts` (keep `file`/`fileAvailable` through merges; `onFileStatus`)
- Create: `apps/web/src/components/chat/FileCard.tsx` (sender view in this task)
- Test: `apps/web/src/lib/chat/shareFiles.test.ts`, `e2e/chat-files.spec.ts`

**Interfaces:**

- Consumes: `holdFile`, `releaseFile`, `heldFileIds`, `releaseAllFiles`, `useFileTransfers.uploads`, `canShareFiles`, `sha256Hex`, `sanitizeFileName`.
- Produces: `shareFiles(files: File[]): Promise<void>`; `<FileCard message={...} />` used by `MessageItem` for messages with `file`.
- Behaviour: pending entry shows "Preparing…" while hashing; then `chat:send-file`. Own card: "Shared from this tab" (if `heldFileIds()` has it) or "Shared from another tab of yours", "Sending to N" while `uploads[id] > 0`, **Stop sharing** = existing delete + `releaseFile`. Edit action hidden for file messages. Reply quote uses `fileQuoteText`. `beforeunload` prompt while any upload runs.
- [ ] **Step 1: Write the failing tests:**
  - Unit `shareFiles refuses empty files, files over 25 MB and more than 5 files` — toasts "That file is empty.", "big.bin is larger than 25 MB."; 6 files → 5 `chat:send-file` frames.
  - Unit `shareFiles does nothing but toast when offline or on an insecure page`.
  - E2E `a shared file appears as a card for everyone` — `twoPeople`; Ana attaches `notes.txt` via the paperclip (`pickFiles`); Ben sees name `notes.txt`, size, and a Download button; Ana sees "Shared from this tab" and Stop sharing.
  - E2E `Stop sharing removes the card for everyone`.
  - E2E `the sender's files come back after their connection drops` — `ana.context().setOffline(true)`; Ben's card shows "No longer available — ask Ana to share it again."; `setOffline(false)`; Ben's Download is enabled again.
  - E2E `a file over 25 MB is refused` — toast text.
- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- shareFiles` and `pnpm test:e2e -- e2e/chat-files.spec.ts` — Expected: FAIL.
- [ ] **Step 3: Implement** the behaviour above; paperclip `data-testid="chat-attach"`, hidden input `data-testid="chat-attach-input"`; drop overlay text "Drop to share in chat".
- [ ] **Step 4: Run** the unit suite, the spec, and `pnpm test:e2e -- e2e/chat.spec.ts` (existing chat must still pass) — Expected: PASS.
- [ ] **Step 5: Commit** "Chat: share a file from the chat box, paste or drop".

---

### Task 8: Web — downloading a file

**Files:**

- Modify: `apps/web/src/components/chat/FileCard.tsx` (downloader view), `playwright.config.ts` (build env `VITE_STUN_URLS=` so tests need no internet — check how the web build is launched there)
- Test: `e2e/chat-files.spec.ts` (extend)

**Interfaces:**

- Consumes: `startDownload`, `cancelDownload`, `useFileTransfers.downloads`, `canShareFiles`.
- Behaviour: Download → "Connecting…" → progress bar with percent and Cancel (+ "via Codehop's server, encrypted" when `relayed`) → "Downloaded" (Download stays available) or error with Retry; "Waiting for `<name>`…" while queued; unavailable → "No longer available — ask `<name>` to share it again." with Download disabled; insecure page → Download disabled with "Sharing files needs a secure (https) page."
- [ ] **Step 1: Write the failing E2E tests:**
  - `download directly` — Ana shares a 300 KB file of known bytes; Ben clicks Download; `page.waitForEvent('download')`; saved bytes equal the original; card shows "Downloaded".
  - `download over the relay` — Ben sets `localStorage['cs.test.forceRelay']='1'` and reloads into the room; download completes; card showed "via Codehop's server, encrypted"; bytes equal.
  - `the sender leaving makes the card unavailable` — Ana leaves the room; Ben sees the unavailable text and a disabled Download.
  - `a download can be cancelled` — a 20 MB file; Cancel during progress → card back to Download.
- [ ] **Step 2: Run** `pnpm test:e2e -- e2e/chat-files.spec.ts` — Expected: the new tests FAIL.
- [ ] **Step 3: Implement** the downloader card.
- [ ] **Step 4: Run** the spec with `--repeat-each=3`, then the full `pnpm test:e2e` — Expected: PASS.
- [ ] **Step 5: Commit** "Chat: download shared files, directly or through the encrypted relay".

---

### Task 9: Export, import and README

**Files:**

- Modify: `apps/web/src/lib/export/exportRoom.ts` (file messages exported with `text: fileMessageText(file)`), `packages/shared/src/exportFormat.ts` only if Markdown needs it, `README.md` (new "Files in chat" section: browser to browser, Cloudflare STUN and `VITE_STUN_URLS`, the IP-address note, the relay and its honest limit about keys passing through the server, secure pages only)
- Test: `apps/web/src/lib/export/exportRoom.test.ts` (create if absent), `e2e/chat-files.spec.ts` (extend)

- [ ] **Step 1: Write the failing tests:**
  - Unit `exports a file message as its text line` — a chat with one file message → export message `text: '📎 notes.txt (12 B)'`, no file bytes anywhere in the export JSON.
  - E2E `chat export lists a shared file as text` — Markdown export contains `📎 notes.txt`.
- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- exportRoom` — Expected: FAIL.
- [ ] **Step 3: Implement** and write the README section.
- [ ] **Step 4: Run** `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, and the full `pnpm test:e2e` — Expected: PASS.
- [ ] **Step 5: Commit** "Export lists shared files; README: files in chat".
