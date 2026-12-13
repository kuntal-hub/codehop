# CodeShare — Build Spec

> Working name: **CodeShare** (rename freely). This file is the single source of truth for the build.
> If anything here is ambiguous or conflicts with a library's real behaviour, **stop and ask** instead of guessing.

---

## 0. How to work on this project

- Read this whole file before writing any code.
- Build in the **phases** listed in §15. At the start of each phase, write a short plan, then implement.
- After every phase: run typecheck, lint and tests, fix failures, then commit with a clear message.
- Use the latest stable versions of every library. When unsure how an API works (especially Hocuspocus, y-monaco, y-codemirror.next, Monaco workers with Vite), read the library's current docs or source rather than guessing.
- **Hard rules — never violate:**
  - No database, no file persistence on the server, no Hocuspocus persistence extension. All server state lives in memory.
  - No login, accounts, passwords, or OAuth.
  - Never send participants' IP addresses to anyone except the current host.
  - Never log message or tab contents on the server.
  - TypeScript `strict` everywhere. Validate every incoming socket message with Zod.

---

## 1. What we're building

An instant text/code sharing web app. People open the site, **create** a room or **join** one with a short code, QR code or link, then:

- **Chat** like a group chat (send, edit, delete messages; code blocks with syntax highlighting; one-tap copy).
- **Co-edit code** in up to **10 shared editor tabs** in real time, like a mini VS Code. A tab's creator can lock it so only they can type and everyone else can only read.

Nothing is stored. When a room ends, its content is gone — except what users explicitly **export**.

### Goals
- Joining takes seconds from any device: phone, tablet, desktop.
- Copying anything is one tap; optional auto-copy of new messages.
- Looks and feels like VS Code (light + dark).
- Survives the free backend host falling asleep or restarting, without a database.

### Non-goals
- Persistent history, accounts, file storage, LAN/offline-only mode, running code, voice/video.

---

## 2. Architecture

```
 Browser (React SPA on Vercel/Netlify)
   │  HTTPS: GET /health (wake-up ping)
   │  WSS /control  ← JSON protocol: rooms, members, chat, locks, admin
   │  WSS /collab   ← Hocuspocus/Yjs: one Y.Doc per editor tab
   ▼
 Node 22 server on Render (free web service, single instance, all state in memory)
```

### Monorepo (pnpm workspaces)
```
apps/web        Vite + React + TS (static build → Vercel/Netlify)
apps/server     Node 22 + TS (→ Render)
packages/shared Zod schemas, protocol types, constants, room-code utils, export format
```

### Server
- One HTTP server on `PORT`, routing WebSocket upgrades by path: `/control` → our `ws` handler, `/collab` → Hocuspocus (`handleConnection`). Fastify or `node:http` — your choice, keep it small.
- `GET /health` → `{ ok: true, bootId, uptimeSec }`. `bootId` is a random ID generated at process start.
- CORS and WebSocket `Origin` checks against `ALLOWED_ORIGINS` (comma-separated env var).
- Read the client IP from the proxy header Render sets. **Check Render's docs for which `X-Forwarded-For` entry can be trusted** (a client can prepend fake entries). Fall back to the socket address in local dev.
- Hocuspocus document name: `${roomCode}:${tabId}`. Unload a room's documents when the room is destroyed.

### Web
- `VITE_SERVER_URL` env var points at the Render backend.
- SPA routes: `/` (home), `/r/:code` (join via link), `/room/:code` (in room). Add the SPA rewrite config for Vercel (`vercel.json`) and Netlify (`_redirects`).

### Env vars
Server: `PORT`, `ALLOWED_ORIGINS`, `MAX_ROOMS` (default 200), `ROOM_IDLE_TTL_SEC` (default 300), `RESTORE_WINDOW_SEC` (default 600).
Web: `VITE_SERVER_URL`.

---

## 3. Identity (no login)

Stored in the browser's `localStorage` — the only things the app ever stores:
- `clientId` — random UUID, created on first visit. Identifies the device.
- `displayName` — asked once, editable.
- UI preferences: theme, auto-copy toggle, panel sizes.

Per-session (`sessionStorage`, survives a refresh, gone when the tab closes):
- `sessionToken` for the current room (issued by the server on join).
- `hostSecret` if this device is host (32 random bytes, base64url). Used to prove host status after a reconnect or server restart.

**Device label** shown to others = display name + parsed user agent, e.g. `Rahul · Chrome on Android` (use `ua-parser-js` or `bowser`). Browsers cannot read the real device name — don't try.

---

## 4. Rooms

### Room code
- **Crockford Base32** alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ` (no I, L, O, U), **6 characters**, displayed as `K7Q-4MX`.
- Input normalisation (in `packages/shared`, fully unit-tested): uppercase, strip spaces and dashes, map `O→0`, `I→1`, `L→1`. Auto-insert the dash while typing. Accept pasted links, and pull the code out of them.
- Generate with a cryptographic RNG; retry on collision.

### Room state (server memory)
```ts
Room {
  code: string
  createdAt: number
  hostClientId: string
  hostSecretHash: string
  settings: {
    maxParticipants: number      // 2–20, default 10, editable by host
    joinMode: 'auto' | 'ask'     // default 'auto', editable by host
    exportPolicy: { mode: 'all' | 'selected' | 'none'; allowed: string[] } // default 'all'
  }
  members: Map<clientId, Member>   // Member: name, deviceLabel, ip, role, joinedAt, online, lastSeen
  pendingJoins: Map<requestId, JoinRequest>
  blocked: { clientIds: Set<string>; ips: Set<string> }
  messages: ChatMessage[]          // newest 500
  tombstones: Set<messageId>       // deleted message ids
  tabs: TabMeta[]                  // ≤ 10; content lives in Hocuspocus Y.Docs
}
```

### Lifecycle
- Created by **Create room** (or by **Import** — see §10).
- Ends when the host deletes it, or `ROOM_IDLE_TTL_SEC` after the last member disconnects (a grace period so refreshes don't kill rooms).
- On deletion: broadcast `room:ended`, close sockets, destroy Y.Docs, keep the code in an in-memory "recently deleted" set for 1 hour so stale clients can't bring it back through restore.
- Enforce `MAX_ROOMS`; if full, refuse creation with a friendly error.

---

## 5. Joining

### Home screen
Two primary actions, big and centred:
- **Create room** — one tap with defaults; an optional "Room settings" disclosure (max participants, join mode, export policy). Also **Import from JSON**.
- **Join room** — code input (auto-format), **Scan QR** button, plus a note that links work too.
- The display name is asked inline the first time.

### Join methods
- Typed code.
- Link `https://<web>/r/K7Q4MX` → shows a one-screen "Join K7Q-4MX as [name]" confirmation, then joins.
- QR scan: use the `BarcodeDetector` API when available, with a fallback library (`qr-scanner` or `@zxing/browser`). Camera access needs HTTPS — fine on Vercel/Netlify.
- In-room **Share** button: shows a QR code (`qrcode` lib), the code, and a copy-link button.

### Flow and errors
- `auto` mode: join immediately if not full and not blocked.
- `ask` mode: create a join request; the host sees name, device label, IP, and Approve/Deny. The requester sees "Waiting for the host…" with Cancel. Requests expire after 2 minutes.
- Clear error states: room not found, room full, removed/blocked, request denied, request expired, server waking up.
- Rate limits per IP: 10 failed code attempts/min, 5 room creations/min, 5 join requests/min.

---

## 6. Host role and admin

Host = room creator. Host-only powers:
- **People panel** (host sees extra columns): name, device label, **IP**, joined time, online status. Actions:
  - **Remove** — kick and block that `clientId` for the room's lifetime.
  - **Remove & block IP** — also block the IP. Warn: "This also blocks anyone else on the same network."
  - **Make host** — transfer the host role.
- **Join requests** — approve/deny (when `ask` mode is on).
- **Settings** — max participants (lowering it below the current count kicks nobody, it just blocks new joins), join mode, export policy (all / selected members / none; the host can always export).
- **Delete room** — confirmation dialog; everyone sees "Host ended the room", with an export option if they're allowed to export.
- Can delete **any** chat message and **force-unlock** any tab (moderation).

### Host leaves
- If the host disconnects, wait **60 seconds**. If they haven't returned, transfer the host role to the online member who has been in the room longest, and announce it in chat as a system message. The new host gets a fresh `hostSecret`.
- If the original host comes back after the transfer, they're a normal member.

Non-hosts must **never** receive IP addresses in any payload. Test this.

---

## 7. Chat

- Message: `{ id (ULID, client-generated), authorId, authorName, text, createdAt, editedAt?, version }`.
- Send, **edit own**, **delete own** (host can delete any). Show an "edited" label. Deletions leave a "message deleted" placeholder.
- Markdown rendering with **sanitisation** (no raw HTML). Fenced code blocks get syntax highlighting (a lightweight highlighter with lazily loaded languages) and a **Copy** button.
- Every message has a **Copy** action (copies raw text). Code blocks have their own Copy.
- **Paste detection**: if pasted text looks like code (multi-line plus code heuristics), wrap it in a fenced block with a guessed language; the user can undo.
- Actions on messages: **Open as new tab** (if fewer than 10 tabs). In editors: **Send selection to chat**.
- Typing indicator. Max message size 100 KB. Keep the newest 500 messages in the room.
- **Outbox**: messages sent while disconnected show ⏳ and are sent on reconnect.

### Auto-copy (per-user toggle, off by default)
On a new message from someone else: if the page has focus and `navigator.clipboard.writeText` succeeds, copy it and show a small "Copied" toast. If not (Safari/Firefox without user activation, unfocused tab), show a toast with a **Copy** button instead. Never throw or block.

---

## 8. Editor tabs

- Up to **10 tabs per room**. Anyone can create one; its creator is the tab's **owner**.
- `TabMeta { id, title, language, ownerId, lockedBy?: clientId, createdAt }`. Content = `Y.Text('content')` in the tab's own Y.Doc. Max 1 MB per tab, enforced on the server.
- Rename, change language, download as a file (with the right extension), copy all, close (owner or host, with confirmation).
- **Editors:**
  - Desktop/pointer devices: **Monaco**, bundled through Vite with only the needed workers, loaded lazily. Bind with `y-monaco`.
  - Touch devices (`(pointer: coarse)`): **CodeMirror 6** with `y-codemirror.next`, styled to match. Monaco doesn't support mobile browsers.
  - Both edit the same Y.Docs, so desktop and phone users co-edit live.
- Remote cursors and selections with names and colours (Yjs awareness).

### Locks
- The owner can **lock/unlock** their tab, and use **Lock all my tabs** / **Unlock all my tabs**.
- When a tab is locked, everyone except the owner is read-only. Show a 🔒 with the owner's name on the tab and a banner in the editor.
- **Server-side enforcement is required**: updates to a locked tab from anyone but the owner must be rejected and not broadcast. Check the current Hocuspocus API for the right mechanism (e.g. toggling `connection.readOnly` for that document's connections when the lock changes, or filtering in a message hook). Client-side read-only is only for UX.
- If the owner disconnects, the lock is released after 60 seconds. The host can force-unlock.
- **Write an integration test proving a non-owner's edit to a locked tab never reaches other clients.**

---

## 9. Resilience (Render free tier)

Render's free service sleeps after ~15 minutes without inbound traffic, takes ~1 minute to wake, and can restart at any time. All in-memory state is lost when that happens.

### Cold start UX
- The moment the SPA loads (on the home screen, before any action), call `GET /health` to start the wake-up.
- The status bar and home screen show: `Connecting…` → `Waking server (~1 min)…` (after 3 s with no response) → `Connected`. Show elapsed time.
- Users can type a room code and draft messages while waiting; actions run once connected.
- Reconnect with exponential backoff plus jitter, max 5 s between tries.

### Keep-alive
- Send an app-level heartbeat on `/control` every 4 minutes **only while `document.visibilityState === 'visible'`**. Hidden tabs don't keep the server awake.
- Don't add any external pinger.

### Restore after a server restart (clients are the backup)
- Clients remember the `bootId` from their last connection. On reconnect, if `bootId` changed **and** the room no longer exists **and** the server's uptime is under `RESTORE_WINDOW_SEC` **and** the code is not in "recently deleted", the client sends `room:restore` with its snapshot: settings, members it knew about, chat messages and tombstones, tab metadata, lock state, blocklist (host only), and its `hostSecret` if it has one.
- The server recreates the room from the first restore and **merges** later ones:
  - Messages: union by id, highest `version` wins, tombstones always win.
  - Tabs: union by id (respect the 10-tab cap, earliest `createdAt` wins).
  - Settings and blocklist: trust only a restore carrying a valid `hostSecret`. Until the host shows up, use the first snapshot's settings.
- Tab **content** comes back automatically: each client's Hocuspocus provider reconnects and syncs its local Y.Doc into the empty server doc.
- Pending join requests are lost; requesters' clients retry automatically.
- **Write an integration test**: two clients in a room with chat plus two tabs → restart the server → both reconnect → all content, locks and the host are back.

---

## 10. Export and import

Generated **client-side** from data the client already holds (no server load). The Export menu appears only if the export policy allows this user.

- **Markdown** (`codeshare-K7Q4MX-2026-12-11.md`): title, export time, participants' names; chat transcript (`**Name** · time` + text; code blocks kept); then each tab as `## title` plus a fenced block with the language.
- **Tabs as files (.zip)** via `fflate`: one file per tab with the right extension, plus `chat.md`.
- **JSON**: versioned schema defined in `packages/shared` (Zod), `{ schemaVersion: 1, roomCode, exportedAt, settings, participants: [{ name }], messages, tabs: [{ title, language, content }] }`. **No IPs or clientIds.**

**Import**: on the home screen, **Create from export (.json)** validates the file with Zod and creates a new room pre-filled with its tabs and, optionally, its chat history.

Note in the UI (tooltip) that the export policy controls the Export button only; anyone who can see content can still copy it.

---

## 11. Control protocol (`/control`, JSON)

Define every message in `packages/shared` as a Zod discriminated union on `type`. Suggested set (adjust if needed, but keep it typed end to end):

Client → server: `hello {clientId, name, bootIdSeen?}`, `room:create {settings}`, `room:join {code}`, `room:join:cancel`, `room:restore {snapshot}`, `room:leave`, `heartbeat`, `chat:send`, `chat:edit`, `chat:delete`, `chat:typing`, `tab:create`, `tab:update-meta`, `tab:close`, `tab:lock`, `tab:unlock`, `tab:lock-all`, `tab:unlock-all`, `admin:approve`, `admin:deny`, `admin:remove {clientId, blockIp}`, `admin:transfer-host`, `admin:update-settings`, `admin:delete-room`, `me:rename`.

Server → client: `welcome {bootId}`, `room:joined {state, sessionToken, hostSecret?}`, `room:waiting`, `room:denied`, `room:error {code, message}`, `room:state-patch`, `member:joined|left|updated`, `host:changed`, `join:request` (host only), `chat:*` events, `tab:*` events, `removed`, `room:ended`.

The server is authoritative: every admin action checks the caller is the current host.

---

## 12. UI — VS Code look

Desktop layout:
```
┌──┬────────────┬──────────────────────────────┬──────────────┐
│💬│ EXPLORER   │ main.ts 🔒 │ query.sql │ +    │ CHAT         │
│📄│  Tabs      │ 1  const x = …               │ Ana · 5:12   │
│👥│ PEOPLE (3) │ 2                            │ ```ts …``` ⧉ │
│⚙ │  ● Ana     │                              │ ▸ Message…   │
├──┴────────────┴──────────────────────────────┴──────────────┤
│ ● Connected │ K7Q-4MX │ 3/10 │ TypeScript │ 🔒 by Ana │ ☾  │
└─────────────────────────────────────────────────────────────┘
```
- **Activity bar** (left icons): Explorer (tabs list), People, Chat toggle, Settings (host settings + user prefs), Share.
- **Side bar**: resizable and collapsible.
- **Editor group**: VS Code-style tabs with language icon, lock icon, owner tooltip, close button, `+` for a new tab.
- **Chat panel** on the right, resizable and collapsible (like VS Code's secondary side bar).
- **Status bar**: connection state (coloured dot + text), room code (click to copy), member count / max, current tab language (click to change), lock state, theme toggle.
- **Command palette** (`Ctrl/Cmd+Shift+P`, `cmdk`): new tab, lock/unlock, copy room link, toggle chat, toggle theme, export, leave room, etc.
- **Shortcuts**: `Ctrl/Cmd+Enter` send, `Ctrl/Cmd+Shift+C` copy last message, `Ctrl/Cmd+K` focus chat, `Alt+1…9` switch tabs.

Mobile/tablet (< 900 px): one view at a time with a bottom bar **Code · Chat · People · More**, horizontally scrolling editor tabs, 44 px minimum tap targets, and the chat input pinned above the keyboard.

### Theming
- Dark and light themes based on VS Code's **Dark+** and **Light+** palettes, implemented as CSS variables. Default to the system preference, with a toggle (persisted).
- Monaco: `vs-dark` / `vs` (or custom matching themes). CodeMirror: matching themes.
- Fonts: bundle a monospace font (JetBrains Mono or Fira Code) for editors and code blocks; system UI font for chrome.

### Stack
React 19, Vite, TypeScript, Tailwind CSS, shadcn/ui (Radix), Zustand, React Router, Zod, Yjs, `@hocuspocus/provider` / `@hocuspocus/server`, `monaco-editor` + `y-monaco`, CodeMirror 6 + `y-codemirror.next`, `cmdk`, `sonner` (toasts), `qrcode`, a QR scanner lib, `fflate`, `ulid`, a sanitised Markdown renderer, `ua-parser-js`. Server: Node 22, `ws`, Hocuspocus, Zod.

Keep the initial JS bundle small: lazy-load Monaco, CodeMirror, the QR scanner and the highlighter languages.

---

## 13. Security and limits

- Zod-validate every message; drop and count invalid ones; disconnect sockets that send >20 invalid messages/min.
- Limits: message 100 KB, tab 1 MB, 10 tabs, 20 max participants, 500 messages/room, `MAX_ROOMS`.
- Rate limits per IP and per socket (§5) plus a general message rate limit (e.g. 30 msgs/10 s).
- Sanitised Markdown; no `dangerouslySetInnerHTML` with untrusted content.
- `Origin` check on WebSocket upgrades.
- No IPs to non-hosts. No content in logs.

---

## 14. Testing

- **Unit (Vitest)**: room-code generation and normalisation, chat merge/restore logic, export builders, protocol schemas.
- **Server integration**: create/join, room full, `ask` flow (approve/deny/expire), remove + block (clientId and IP), host transfer after 60 s, delete room, lock enforcement, IPs never sent to non-hosts, restore after restart.
- **E2E (Playwright)** with two or three browser contexts: create → join via code and via link; chat send/edit/delete roundtrip; co-editing the same tab; locked tab is read-only for others; host removes a member; export downloads a valid file. Include one mobile viewport run.

---

## 15. Build phases

1. **Scaffold**: pnpm monorepo, TS configs, lint/format, shared package with Zod protocol and room-code utils (+ tests), server with `/health` and `/control` (hello, create, join, leave, members), web home screen (Create / Join / link route) with the VS Code shell and both themes.
2. **Chat**: full chat features, copy buttons, paste detection, outbox, auto-copy toggle.
3. **Tabs**: Hocuspocus `/collab`, per-tab Y.Docs, Monaco (desktop) + CodeMirror (touch), cursors, tab management, locks with server enforcement (+ test).
4. **Host admin**: people panel with IPs (host only), remove/block, ask-to-join flow, settings, host transfer, delete room.
5. **Resilience**: wake-up UX, backoff, visibility-aware heartbeat, `bootId`, restore-and-merge (+ restart test).
6. **Export/import, QR (share + scan), command palette, shortcuts, mobile layout polish.**
7. **Deploy**: `render.yaml` (free web service, build/start commands, health check `/health`, env vars), `vercel.json` and Netlify `_redirects` with SPA rewrites, `.nvmrc`, and a README with local dev and step-by-step deploy instructions for Render + Vercel/Netlify. Run the full E2E suite.

---

## 16. Decisions already made (don't revisit without asking)

- Frontend on Vercel/Netlify, backend on Render free tier, no other services.
- Rooms are joined by code/QR/link only; no same-Wi-Fi detection.
- Host transfer after 60 s to the longest-present member.
- Default join mode `auto`; default export policy `all`; max participants default 10, range 2–20.
- Locks: the tab owner locks/unlocks; the host can force-unlock; auto-release 60 s after the owner disconnects.
- Clients are the backup for restoring rooms after a server restart; no database ever.
