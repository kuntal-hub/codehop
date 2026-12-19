# Offline solo mode (design)

Date: 2026-12-19. Second of three features (1. open local files — done; **2. offline solo mode**; 3. files in chat). The user approved the design in conversation ("your plan is good, go with it")
after choosing to keep solo work on the device.

## Intent

Today every use of Codehop starts with a room, which needs the server (a Render free-tier service
that sleeps, so the first visit waits for it to wake). Someone who just wants to write code alone
should be able to open Codehop and start, with no room, no server and no internet, and find their
work again next time. The server is needed only once a second person is involved.

## Goals

- A **solo workspace**: one per browser, always there, opened from the home page ("Start coding",
  or "Continue coding" when it holds tabs) at the route `/solo`.
- The same editor screen as a room, with everything that makes sense for one person: tabs (new,
  rename, language, close), opening and dropping local files, Monaco/CodeMirror
  with suggestions, the terminal and its tab commands, the command palette, editor settings,
  theme, export (ZIP of the files and Markdown).
- **Kept on the device**: every edit is saved locally as it happens; reloads, closing the browser
  and restarting bring everything back. "Discard solo workspace" (with confirmation) clears it.
- **No server**: `/solo` never opens a socket or makes a request to the backend.
- **Offline**: after one online visit, the whole app (every build asset) is stored by the service
  worker, so `/solo` opens and works with no network. Rooms still need the network.
- **Share**: one action turns the solo tabs into a new room (as importing an export does) and goes
  there. The solo workspace keeps its own copy, unchanged.

## Non-goals

- Several named solo projects (one workspace only; projects can be added later on the same
  storage).
- Syncing the solo workspace between devices or browsers.
- Chat, People, invites, locks, host settings or presence in solo mode.
- Importing a Codehop JSON export into solo (Share and "Open file" cover moving work).
- Running code.

## Anti-goals

- Losing solo work: a reload, a crash, a second browser tab or an app update must never wipe or
  silently overwrite it.
- Solo mode contacting the backend in any way (no wake-up fetch, no socket, no presence).
- Making rooms worse: room behaviour, protocol and server stay as they are.

## Constraints

- Monorepo: React 19 + Vite web app (`apps/web`), shared zod protocol (`packages/shared`). No
  server change is needed.
- Editors bind to a Yjs `Y.Text` with an `Awareness` (`MonacoEditor.tsx` via y-monaco,
  `CodeMirrorEditor.tsx` via y-codemirror). Room tabs get them from `CollabManager`
  (`lib/collab/collab.ts`, `TabDoc` with a `HocuspocusProvider`).
- Tab actions (`lib/tabs/tabActions.ts`) send control messages and wait for the server's
  `tab:created/updated/closed`; the tab list lives in `store/tabs.ts`.
- Room screens read `useRoom` (`info.you`, `info.code`, members, host) in about 20 files
  (shell, palette, explorer, editor actions, terminal commands, export).
- `main.tsx` calls `startSession()` at startup: a wake-up fetch to `/health`, the control socket,
  presence.
- The current `public/sw.js` caches nothing (the app was installable but online-only by an earlier
  decision, now reversed by the user for solo mode). The build is ~19 MB uncompressed (~5 MB
  transferred): Monaco and its language workers dominate.
- Same limits as rooms so Share works: at most 10 tabs, titles as `newFileNameError` allows.
- localStorage holds prefs only (SPEC §"localStorage"); solo content goes in IndexedDB. Browsers
  can evict site storage (Safari after ~7 days without a visit for non-installed sites).

## Approaches

1. **Reuse the room screen with a "solo" workspace behind the tab layer (chosen).** A workspace
   mode (`room` | `solo`) decides where tab actions go and where tab documents come from. Solo tab
   documents are local `Y.Doc`s with a standalone `Awareness`, persisted to IndexedDB; the editors
   don't change. Room-only UI is hidden by the mode. Keeps one editor screen, one set of shortcuts
   and one palette.
2. **Fake a local room** (a synthetic `RoomView` with code `SOLO` and one member). Fewer UI edits,
   but every server-bound path (control sends, chat, presence, admin) must be caught one by one;
   a missed one silently fails or lies. Rejected as brittle.
3. **A separate solo screen** built from the shared editor pieces. Clean, but duplicates layout,
   panels, shortcuts and palette wiring that would drift from the room screen. Rejected.

For offline caching: **`vite-plugin-pwa` (Workbox, generated service worker, precaching every
build asset) (chosen)** over a hand-written service worker plus a build step listing assets —
Workbox handles hashed-asset precaching, cleanup of old caches and the SPA navigation fallback.
Updates wait: the new service worker activates once every Codehop tab is closed (no
`skipWaiting`), so a running app never loses the chunks it was built with.

For local persistence: **`y-indexeddb`** (by the Yjs author, MIT) stores each solo tab's `Y.Doc`
incrementally; tab metadata (id, title, language, order) is kept in a small IndexedDB store of the
same database.

## Behaviour

### Home page

- A third main action beside Create room / Join: **Start coding** (`Continue coding · 3 tabs`
  when the solo workspace has tabs). It works while the server is down or the device is offline.
- Going to the home page (or a room) still starts the normal session as today.

### Starting without the server

- `startSession()` moves out of `main.tsx`: the home page, the join-link page and the room page
  start it (it is already idempotent). `/solo` never does. Opening `/solo` directly (bookmark,
  reload, installed app offline) makes no backend request.
- Leaving solo for home starts the session then.

### The solo screen (`/solo`)

- Same layout as a room. Activity bar: Explorer, Terminal, **Share as room**, Export, Install
  app, **Close** (back to home; nothing is lost), Settings. No People, no chat panel, no chat
  toggle.
- Explorer: the tab list (no owner names, no "Your people online", no People section).
- Tabs: new, rename, change language, close (with the usual confirmation), open/drop files —
  all applied locally at once (no "offline" toasts). No lock/unlock anywhere (tab menu, palette,
  terminal).
- Status bar: "Solo · saved on this device" instead of room code and members; connection state
  is not shown.
- Palette: tab, editor, theme, export and terminal commands; no chat/room/admin/people commands.
- Terminal: commands that need a room (chat `say`, member and admin commands, lock/unlock,
  room settings) are not offered (`help` and completion list only what works); `whoami`/`name`
  work on the local display name.
- Settings: theme and editor settings; the "Appear offline" switch and the room section are
  hidden (no presence, no room).
- Permissions: in solo every tab can be edited, renamed and closed; lock/unlock don't exist. Tab
  metadata still needs an `ownerId`: solo uses one fixed local id (builder's choice).
- Shortcuts: the same as in a room; chat ones (Ctrl/Cmd+K, copy last message) do nothing.
- Phones (the one-view-at-a-time `MobileShell`): the same rules — no chat or People views; More
  offers Share as room, Export, Close and Settings.
- No display name is needed to use solo. It is asked for only by Share as room.
- Export: ZIP (one file per tab) and Markdown (tabs only), file names `codehop-solo-<date>.*`.
  JSON export is not offered in solo.
- Discard: in Settings and the palette, "Discard solo workspace…" → confirm → all solo tabs and
  their saved content are deleted; the screen shows the empty editor.

### Saving

- Each solo tab is a `Y.Doc` persisted with `y-indexeddb` under a per-tab name; metadata in the
  same IndexedDB database. Content is saved continuously; metadata on every change.
- On opening `/solo`, metadata and docs are loaded before the editor shows (a short loading state);
  the last active tab is restored.
- The first time solo is used, the app asks the browser for persistent storage
  (`navigator.storage.persist()`), silently.
- Tab size: solo does not cut edits; a tab over 1 MB is allowed locally. Share refuses tabs over
  1 MB, naming them (see Share).

### One tab at a time

- Only one browser tab may hold the solo workspace (Web Locks API, falling back to a
  BroadcastChannel handshake). A second `/solo` tab shows "Solo is open in another tab" with
  **Use it here**, which asks the other tab to close its workspace (it then shows the same
  notice) and takes over. This prevents two tabs from editing divergent copies.
- Leaving `/solo` (Close, going home, following a room link) releases the workspace so another
  tab can take it.

### Offline

- `vite-plugin-pwa` generates the service worker (replacing `public/sw.js`), precaching every
  build asset, with navigation fallback to `index.html` for app routes (`/`, `/solo`, `/r/*`,
  `/room/*`). The backend's origin is never cached.
- The existing manifest and install flow (`lib/install.ts`, Install app button) keep working;
  registration stays production-only and the worker is still served at `/sw.js`, so
  `e2e/install.spec.ts` keeps holding.
- A new version installs in the background and takes effect when all Codehop tabs have been
  closed. No prompt.
- Rooms offline behave as today (connection status, retry).

### Share as room

- Needs a connection: the session starts, and if the server can't be reached the action shows a
  toast and nothing changes.
- Refuses when a tab is over 1 MB ("big.log is larger than 1 MB; rooms can't hold it").
- Otherwise asks for the display name if none is set (as Create room does), then creates a room
  with Create room's defaults (10 participants, join mode auto, export allowed for everyone,
  listed) through the existing import path (`createRoom(settings, { data,
includeChat: false })`, tabs in order with titles and languages) and navigates to it.
- The solo workspace is left as it was.

## Calls made while writing this up (for the user to check)

- One `/solo` tab at a time, with "Use it here" to move it.
- A solo tab may grow past 1 MB; Share then names the tabs that are too big instead of sharing.
  (In conversation: "same limits so sharing never fails" — the 10-tab limit holds; the size limit
  is checked at Share rather than while typing.)
- No JSON export in solo (Share covers moving work into a room).
- No display name needed until Share.
- New app versions take effect after all Codehop tabs are closed, without a prompt.

## Left to the builder

- The exact shape of the workspace seam (e.g. a `useWorkspace` mode store, a `LocalDocs` manager
  mirroring `CollabManager.get`, and branching inside `tabActions`), as long as room behaviour is
  unchanged and room code paths stay covered by the existing tests.
- IndexedDB names and schema; how tab order is stored.
- Icons and exact wording beyond the strings above, following the surrounding UI.
- Tests: unit tests for the local tab store and persistence (with `fake-indexeddb`), E2E for:
  start coding → edit → reload → content back; offline (`context.setOffline(true)` after a first
  visit) → `/solo` loads and edits; no request reaches the backend from `/solo`; second tab
  notice + Use it here; Share as room → room has the tabs, solo unchanged; discard.
