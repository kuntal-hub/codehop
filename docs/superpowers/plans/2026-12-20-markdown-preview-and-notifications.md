# Markdown Preview and Notifications Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A live, VS Code-style preview for Markdown tabs, and one notification system (in-app toasts, a bell with a session list, and browser notifications while Codehop is open in the background).

**Architecture:** Both features are web-only (`apps/web`); no server or protocol change. The preview renders the tab's shared `Y.Text` with the chat's sanitised react-markdown pipeline, in a resizable split next to the editor. Every user-facing event goes through one `notify()` that records an entry in an in-memory store, then decides between a sonner toast and a system notification (`new Notification` or the service worker's `showNotification`).

**Tech Stack:** React 19, zustand, sonner, react-markdown + remark-gfm, Shiki (chat `CodeBlock`), react-resizable-panels, `radix-ui` Popover, Monaco/CodeMirror, vite-plugin-pwa (workbox `generateSW`), vitest, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-20-markdown-preview-and-notifications-design.md`

## Global Constraints

- No external services; no server or protocol change.
- Notifications live in memory only (gone on reload). Prefs in localStorage via `local` from `lib/storage.ts`: keys `notify.dnd` ('1'/'0', default off), `notify.browser` ('1'/'0', default off), `notify.chat` (`all` | `replies` | `off`, default `all`).
- List capped at **50** entries, newest first.
- Never ask for notification permission except from a click on the "Browser notifications" switch.
- Preview: `skipHtml`, unsafe link protocols removed, images never loaded (shown as `[image: alt]` links), links `target="_blank" rel="noopener noreferrer nofollow ugc"`.
- Preview open/closed is personal, in memory, per tab id; never sent to the room.
- Preview re-render throttle: **150 ms**.
- Keep the existing toast copy and ids so current E2E tests pass: `"<name> invited you to a room"` (id `invite-<inviteId>`), `"<name> wants to join"` (id `join-<requestId>`), `"You’re now the host."`.
- Shortcut: Ctrl+Shift+V (⌘⇧V on Mac) toggles the preview only when the active tab's language is `markdown`; otherwise the key is left to the browser/editor.
- Solo mode: no bell, no notifications.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. In PowerShell write the message to a file with `UTF8Encoding($false)` and use `git commit -F`.
- Checks per task: `pnpm --filter @codehop/web typecheck`, `pnpm --filter @codehop/web test`, `pnpm lint`.

## Review Focus

1. **Restored or imported chat after a server restart** arrives as a burst of `chat:message` events: it must not produce notifications (10 s settling window after `room:joined`). Test in Task 1 (`chatNotice` with `settling: true`).
2. **Permission denied, API missing (iPhone Safari outside the installed app), or `new Notification` throwing (Android Chrome)**: the switch shows why, nothing throws, the service-worker path is used where available, and in dev (no service worker) the system notification is silently skipped. Test in Task 2 (`browserPermission` with no `Notification` global).
3. **Join requests re-sent when the host changes** (`setJoinRequests` re-toasts every request): the list must not fill with duplicates. Entries with the same `key` replace each other. Test in Task 1 (`addEntry` dedupe).
4. **A large Markdown document, or others typing fast**: rendering is throttled; an empty document shows a hint instead of a blank pane. Test in Task 5 (empty text renders the hint).
5. **The language is changed away from Markdown while the preview is open**: the preview disappears, and Ctrl+Shift+V goes back to being the browser's paste. Test in Task 6 (`matchShortcut` returns `togglePreview`; handler guard covered by E2E).

---

### Task 1: Notification model and store

**Files:**

- Create: `apps/web/src/lib/notifications/model.ts`
- Create: `apps/web/src/lib/notifications/model.test.ts`
- Create: `apps/web/src/store/notifications.ts`

**Interfaces:**

- Produces (model.ts, pure, no imports from stores):
  ```ts
  export type NotificationKind =
    'invite' | 'join-request' | 'chat' | 'reply' | 'file' | 'host' | 'room-ended' | 'people'
  export interface NotificationEntry {
    id: string // ulid
    key?: string // replaces an entry with the same key (e.g. 'join-<requestId>')
    kind: NotificationKind
    title: string
    body?: string
    at: number // Date.now()
    read: boolean
    open?: () => void // what clicking the entry does
  }
  export const MAX_ENTRIES = 50
  export function addEntry(list: NotificationEntry[], entry: NotificationEntry): NotificationEntry[]
  export function markAllRead(list: NotificationEntry[]): NotificationEntry[]
  export function unreadCount(list: NotificationEntry[]): number
  export interface Delivery {
    toast: boolean
    system: boolean
  }
  export function delivery(o: {
    pageActive: boolean
    dnd: boolean
    urgent: boolean
    inApp: boolean
    wantsSystem: boolean
    systemAllowed: boolean
  }): Delivery
  export type ChatNotifyPref = 'all' | 'replies' | 'off'
  export function chatNotice(o: {
    message: ChatMessage
    you: string | undefined
    repliedToMine: boolean
    pref: ChatNotifyPref
    chatOnScreen: boolean
    pageActive: boolean
    settling: boolean
  }): 'chat' | 'reply' | 'file' | null
  export const SETTLING_MS = 10_000
  ```
  (`ChatMessage` is the shared type that `lib/chat/chatActions.ts` already imports.)
- Produces (store/notifications.ts):

  ```ts
  export const useNotifications: UseBoundStore<
    StoreApi<{
      entries: NotificationEntry[]
      dnd: boolean
      browser: boolean
      chat: ChatNotifyPref
    }>
  >
  export function pushEntry(entry: NotificationEntry): void
  export function markNotificationsRead(): void
  export function clearNotifications(): void
  export function setDnd(on: boolean): void
  export function setBrowserPref(on: boolean): void // stores only; permission is Task 2
  export function setChatPref(pref: ChatNotifyPref): void
  ```

- [ ] **Step 1: Write the failing tests** in `model.test.ts`:
  - `addEntry puts the newest first and caps at 50`: add 51 entries, expect length 50, `[0]` is the last added, and the first added is gone.
  - `addEntry replaces an entry with the same key, keeping its read state, and moves it to the top`: list `[a(key 'join-1', read true), b]`, add `c(key 'join-1', read false)` → `[c', b]` with `c'.read === true` and `c'.title === c.title`.
  - `unreadCount and markAllRead`: 3 entries (2 unread) → 2; after `markAllRead` → 0.
  - `delivery`:
    - `{pageActive:true, dnd:false, urgent:false, inApp:true, wantsSystem:true, systemAllowed:true}` → `{toast:true, system:false}`
    - page inactive, allowed → `{toast:true, system:true}`
    - page inactive, `systemAllowed:false` → `{toast:true, system:false}`
    - `dnd:true, urgent:false` → `{toast:false, system:false}`
    - `dnd:true, urgent:true`, page inactive → `{toast:true, system:false}`
    - `inApp:false`, page active → `{toast:false, system:false}`; page inactive, allowed → `{toast:false, system:true}`
  - `chatNotice`, base message `{authorId:'b', text:'hi', ...}`, `you:'a'`, pref `all`, chat not on screen, page active, not settling → `'chat'`. Then:
    - `authorId:'a'` → null; `system:true` → null; `deleted:true` → null; `settling:true` → null; pref `off` → null
    - `chatOnScreen:true, pageActive:true` → null; `chatOnScreen:true, pageActive:false` → `'chat'`
    - `repliedToMine:true` → `'reply'` (also with pref `replies`); pref `replies` without reply → null
    - message with `file` set → `'file'`; with pref `replies` → null

- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- model` — expected FAIL (module not found).

- [ ] **Step 3: Implement `model.ts`** as specified. `delivery` rules, in order: `dnd && !urgent` → nothing; `toast = inApp`; `system = !pageActive && !dnd && wantsSystem && systemAllowed`. `chatNotice` order: pref off / system / deleted / own / settling / (on screen and page active) → null; then reply → file → chat, with pref `replies` allowing only reply.

- [ ] **Step 4: Implement `store/notifications.ts`** (zustand `create`, initial prefs read from `local`, setters write `local` then `setState`). `pushEntry` uses `addEntry`.

- [ ] **Step 5: Run** the tests — expected PASS; run typecheck and lint.

- [ ] **Step 6: Commit** `Notifications: entry list, delivery rules and prefs`.

---

### Task 2: notify() and browser notifications

**Files:**

- Create: `apps/web/src/lib/notifications/system.ts`
- Create: `apps/web/src/lib/notifications/system.test.ts`
- Create: `apps/web/src/lib/notifications/notify.ts`
- Create: `apps/web/public/sw-notify.js`
- Modify: `apps/web/vite.config.ts` (workbox `importScripts: ['sw-notify.js']`)
- Modify: `apps/web/src/main.tsx` (call `initSystemNotifications()` once at startup)

**Interfaces:**

- Consumes: Task 1's `delivery`, `pushEntry`, `useNotifications`.
- Produces (system.ts):
  ```ts
  export type BrowserPermission = 'granted' | 'denied' | 'default' | 'unsupported'
  export function browserPermission(): BrowserPermission
  export function requestBrowserPermission(): Promise<BrowserPermission>
  export function pageActive(): boolean // visibilityState === 'visible' && document.hasFocus()
  export function showSystemNotification(o: {
    id: string
    title: string
    body?: string
    tag?: string
    onClick?: () => void
  }): void
  export function closeSystemNotification(tag: string): void
  export function initSystemNotifications(): void
  ```
- Produces (notify.ts):

  ```ts
  export interface NotifyInput {
    kind: NotificationKind
    title: string
    body?: string
    key?: string // also used as the sonner toast id and the system notification tag
    durationMs?: number
    action?: { label: string; onClick: () => void }
    cancel?: { label: string; onClick: () => void }
    open?: () => void // entry click and system-notification click
    urgent?: boolean // still toasts during do-not-disturb (invites, join requests)
    inApp?: boolean // default true
    system?: boolean // default true
  }
  export function notify(input: NotifyInput): void
  export function dismissNotification(key: string): void // toast.dismiss + closeSystemNotification
  ```

- [ ] **Step 1: Write the failing test** `system.test.ts`: `browserPermission() returns 'unsupported' when Notification is missing` (delete/stub `globalThis.Notification` with `vi.stubGlobal`) and `returns Notification.permission when present` (stub `{ permission: 'denied' }`).

- [ ] **Step 2: Run** — expected FAIL.

- [ ] **Step 3: Implement `system.ts`.**
  - `showSystemNotification`: does nothing unless `browserPermission() === 'granted'`. Try `new Notification(title, { body, tag, icon: '/icons/icon-192.png' })` (check the real icon file name in `public/icons`) with `onclick = () => { window.focus(); n.close(); onClick?.() }`. If the constructor throws, and `navigator.serviceWorker?.controller` exists, call `(await navigator.serviceWorker.ready).showNotification(title, { body, tag, icon, data: { id } })` and keep `onClick` in a `Map<id, () => void>`. Otherwise do nothing. Keep live `Notification` objects by tag so `closeSystemNotification` can close them; for the service-worker path use `registration.getNotifications({ tag })`.
  - `initSystemNotifications`: `navigator.serviceWorker?.addEventListener('message', e => { if (e.data?.type === 'codehop:notification-click') run and delete the handler for e.data.id })`.
  - `sw-notify.js` (plain JS, loaded by workbox `importScripts`): on `notificationclick`, close the notification. Find a window client with `clients.matchAll({ type: 'window', includeUncontrolled: true })`. If found, `focus()` it and `postMessage({ type: 'codehop:notification-click', id: event.notification.data?.id })`. Otherwise `clients.openWindow('/')`. Wrap in `event.waitUntil`.

- [ ] **Step 4: Implement `notify.ts`.** Read prefs from `useNotifications.getState()` and compute `delivery({ pageActive: pageActive(), dnd, urgent, inApp, wantsSystem: system, systemAllowed: browser && browserPermission() === 'granted' })`. Always `pushEntry({ id: ulid(), key, kind, title, body, at: Date.now(), read: false, open })`. If `toast`, call sonner `toast(title, { id: key, description: body, duration: durationMs, action, cancel })`, leaving out the undefined fields as the existing call sites do. If `system`, call `showSystemNotification({ id, title, body, tag: key, onClick: open })`.

- [ ] **Step 5: Run** the tests, typecheck and lint; run `pnpm --filter @codehop/web build` and check that `dist/sw.js` contains `importScripts("sw-notify.js")` (or equivalent).

- [ ] **Step 6: Commit** `Notifications: notify() with in-app and browser delivery`.

---

### Task 3: Route the app's events through notify()

**Files:**

- Create: `apps/web/src/lib/notifications/events.ts`
- Modify: `apps/web/src/lib/invites.ts` (`onInviteReceived`, `onInviteCancelled`, `suggestInvites`)
- Modify: `apps/web/src/lib/admin.ts` (`requestToast`, `onJoinRequestResolved`, `setJoinRequests`)
- Modify: `apps/web/src/lib/session.ts` (`room:joined` → `noteRoomJoined()`; `host:changed` toast → `notify`; `removed` and `room:ended` → `notifyRoomGone(message)`)
- Modify: `apps/web/src/lib/chat/chatActions.ts` (`onChatMessage` → `onChatNotice(message, isNew)`)
- Modify: `apps/web/src/store/ui.ts` (`chatShown: boolean`, `setChatShown(open: boolean)`, like `setTerminalShown`)
- Modify: `apps/web/src/components/shell/RoomShell.tsx` (report `!chatCollapsed`; false on unmount), `apps/web/src/components/shell/MobileShell.tsx` (report `view === 'chat'`; false on unmount)

**Interfaces:**

- Consumes: `notify`, `dismissNotification`, `pageActive` (Task 2); `chatNotice`, `SETTLING_MS` (Task 1); `messageExcerpt` from `@codehop/shared`; `shell.focusChat`, `shell.showView`.
- Produces (events.ts):

  ```ts
  export function noteRoomJoined(): void // stores Date.now() for the settling window
  export function onChatNotice(message: ChatMessage, isNew: boolean): void
  export function notifyRoomGone(message: string): void // kind 'room-ended', inApp:false
  ```

- [ ] **Step 1: Write the failing test** `events.test.ts` with mocked `./notify` (`vi.mock`): after `noteRoomJoined()` with fake timers, a new message from someone else is not notified; after advancing `SETTLING_MS`, it is, with `{ kind: 'chat', title: 'Ana', key: 'chat-<roomCode>' }`. A reply to one of your messages (`replyTo` points to a message in `useChat` whose `authorId` is `you`) gets `title: 'Ana replied to you'`. A file message gets `title: 'Ana shared report.pdf'`. Set up `useRoom` (info with `you` and `code`) and `useChat` state directly.

- [ ] **Step 2: Run** — expected FAIL.

- [ ] **Step 3: Implement `events.ts`.**
  - Chat: skip unless `isNew`.
  - Call `chatNotice` with `chatOnScreen: useUi.getState().chatShown`, the pref from `useNotifications`, and `settling: Date.now() - joinedAt < SETTLING_MS`.
  - Body is `messageExcerpt(message.text)`. Use `key: chat-<code>` for chat and file; replies use `reply-<message.id>`.
  - `open` and the toast action `{ label: 'Open chat', onClick: shell.focusChat }`.
  - Background counter: while `!pageActive()`, count chat notices since the page was last active. When the count is above 1, the title becomes `<n> new messages` and the body `<name>: <excerpt>`. Reset the count on window `focus`.
  - `notifyRoomGone`: `{ kind: 'room-ended', title: message, inApp: false }`.

- [ ] **Step 4: Rewire the call sites.**
  - **Invites:** `notify({ kind: 'invite', key: 'invite-<id>', urgent: true, ... })`, keeping the same title, description, duration, action and cancel. `onInviteCancelled` calls `dismissNotification`.
  - **Join requests:** `notify({ kind: 'join-request', key: 'join-<id>', urgent: true, open: () => shell.showView('people'), ... })`. Resolved and replaced requests call `dismissNotification`.
  - **Becoming host:** `notify({ kind: 'host', title: 'You’re now the host.' })`.
  - **People online:** `suggestInvites` → `notify({ kind: 'people', key: 'invite-suggestion', system: false, ... })`.
  - Leave the error and feedback toasts alone.

- [ ] **Step 5: Run** the unit tests, typecheck and lint. Then run the existing E2E suites that cover these toasts: `admin.spec.ts`, `people.spec.ts`, `chat.spec.ts`. Follow the memory tip: use your own server on 8788 and a build with `VITE_SERVER_URL=http://localhost:8788`, then rebuild without it. Expected PASS.

- [ ] **Step 6: Commit** `Notifications: invites, join requests, chat, host and room events`.

---

### Task 4: Bell, list, settings and palette

**Files:**

- Create: `apps/web/src/components/notifications/NotificationBell.tsx`
- Create: `apps/web/src/components/notifications/BrowserNotificationsSwitch.tsx`
- Modify: `apps/web/src/components/shell/StatusBar.tsx` (render `<NotificationBell />` before `<ThemeToggleItem />`)
- Modify: `apps/web/src/components/shell/SettingsView.tsx` (new `NotificationSettingsSection`, `data-testid="notification-settings"`, using the file's `Row`/`Select`/`Toggle`)
- Modify: `apps/web/src/components/palette/CommandPalette.tsx` (group "Notifications": Show, Clear all, Toggle do not disturb)
- Modify: `apps/web/src/store/ui.ts` (`notificationsOpen: boolean`, `setNotificationsOpen(open: boolean)`)
- Modify: `apps/web/src/index.css` (only if the popover needs styles)
- Test: `e2e/notifications.spec.ts`

**Interfaces:**

- Consumes: Task 1 store and setters; Task 2 `browserPermission`, `requestBrowserPermission`.
- Produces: `NotificationBell` (no props; `null` in solo, via `useWorkspace`), `BrowserNotificationsSwitch` (no props).

Details:

- **Bell:** a `StatusItem` with `data-testid="notification-bell"` and `aria-label="Notifications"`. Icon `bell-slash` when do-not-disturb is on, `bell-dot` when there are unread entries, `bell` otherwise. Shows the unread count next to the icon when above 0.
- **Popover:** `Popover` from `radix-ui`, `side="top"`, `align="end"`, controlled by `useUi.notificationsOpen`. Opening it calls `markNotificationsRead()`.
- **Popover contents:**
  - Header "Notifications" with a "Clear all" button (`data-testid="notifications-clear"`).
  - The list (`data-testid="notification-list"`, each row `data-testid="notification-item"`): codicon per kind, title, body (one line, truncated), relative time ("now", "5 min", "2 h"). Clicking a row runs `open?.()` and closes the popover.
  - When empty: "No notifications".
  - Footer: a "Do not disturb" switch (`data-testid="notifications-dnd"`) and `<BrowserNotificationsSwitch />`.
- **Kind icons:** invite `mail`, join-request `person-add`, chat `comment`, reply `reply`, file `file`, host `star-full`, room-ended `circle-slash`, people `organization`.
- **BrowserNotificationsSwitch** (`data-testid="notifications-browser"`): turning it on calls `requestBrowserPermission()` from the click, then `setBrowserPref(result === 'granted')`. Helper text:
  - `denied` → "Blocked in your browser's site settings."
  - `unsupported` → "Not supported in this browser. On iPhone, install the app first."
  - on and `granted` → "Shown while Codehop is open in the background."
- **Settings section:** the same browser switch, "Chat messages" select (All / Replies to me / Off), and "Do not disturb".

- [ ] **Step 1: Write the failing E2E** `e2e/notifications.spec.ts`. Use the existing helpers in `e2e/helpers.ts` for creating and joining a room with two pages.
  - `a chat message with chat hidden shows a toast and an unread bell entry`: B clicks "Hide chat" in the activity bar. A sends "hello there". B sees a toast with the author's name and "Open chat", and `notification-bell` contains "1". Opening the bell shows one `notification-item` containing "hello there", and the count disappears. "Clear all" leaves "No notifications".
  - `do not disturb lists without toasting`: B turns on `notifications-dnd`, A sends a message, B sees no toast, but the bell shows 1.
  - `no notification while chat is visible`: B keeps chat open, A sends, B's bell shows no count.
- [ ] **Step 2: Run** the spec (server on 8788 as in Task 3) — expected FAIL.
- [ ] **Step 3: Implement** the files above.
- [ ] **Step 4: Run** the spec, plus typecheck, unit tests and lint — expected PASS.
- [ ] **Step 5: Commit** `Notifications: bell, list, settings and palette`.

---

### Task 5: Markdown preview renderer

**Files:**

- Create: `apps/web/src/components/markdown/safeComponents.tsx` (move the `components` object and its helpers `textOf`/`languageOf` out of `components/chat/Markdown.tsx`; export `safeComponents: Components`)
- Modify: `apps/web/src/components/chat/Markdown.tsx` (import `safeComponents`; behaviour unchanged)
- Create: `apps/web/src/lib/markdown/sourceLines.ts`
- Create: `apps/web/src/lib/markdown/sourceLines.test.ts`
- Create: `apps/web/src/components/markdown/MarkdownPreview.tsx`
- Create: `apps/web/src/components/markdown/MarkdownPreview.test.tsx`
- Modify: `apps/web/src/index.css` (`.md-preview` document typography: headings with bottom border for h1/h2, tables with borders, blockquote bar, lists, task-list checkboxes, hr; light and dark via the existing theme vars)

**Interfaces:**

- Produces:
  ```ts
  // sourceLines.ts
  export function rehypeSourceLines(): (tree: Root) => void // hast Root; sets properties.dataLine = position.start.line on block elements (p, h1–h6, li, blockquote, pre, table, tr, hr, ul, ol)
  export function blockIndexForLine(lines: number[], line: number): number // lines ascending; index of the last entry <= line, 0 if none
  // MarkdownPreview.tsx
  export function MarkdownPreview(props: { text: string }): JSX.Element // root <div class="md-preview" data-testid="markdown-preview">
  ```
- The `pre` override must keep `data-line` (wrap `CodeBlock` in a `div` that carries the `pre` node's `dataLine`).

- [ ] **Step 1: Write the failing tests.**
  - `sourceLines.test.ts`: `blockIndexForLine([1, 4, 9], 5) === 1`, `([1, 4, 9], 1) === 0`, `([1, 4, 9], 100) === 2`, `([3], 1) === 0`, `([], 5) === 0`.
  - `MarkdownPreview.test.tsx`, using `renderToStaticMarkup` as in `Markdown.test.tsx`:
    - `'# Title\n\npara'` contains `<h1` and `data-line="1"` and `data-line="3"`.
    - A GFM table renders `<table`.
    - `'- [x] done'` renders `type="checkbox"` with `checked` and `disabled`.
    - Sanitisation, same assertions as the chat test: no `<script`, no `<img`, no `javascript:`, `[image: logo]`.
    - A fenced block keeps `data-line` and `data-testid="code-block"`.
    - Empty text renders `This file is empty.`
- [ ] **Step 2: Run** — expected FAIL.
- [ ] **Step 3: Implement.** `MarkdownPreview` = `ReactMarkdown` with `remarkPlugins={[remarkGfm]}`, `rehypePlugins={[rehypeSourceLines]}`, `components={safeComponents}` (plus the `pre` wrapper) and `skipHtml`. Memoise on `text`.
- [ ] **Step 4: Run** the tests (including `Markdown.test.tsx`, which must still pass), typecheck and lint.
- [ ] **Step 5: Commit** `Markdown preview renderer`.

---

### Task 6: Preview in the editor

**Files:**

- Create: `apps/web/src/store/markdownPreview.ts`
- Create: `apps/web/src/components/editor/PreviewPane.tsx`
- Modify: `apps/web/src/components/editor/EditorArea.tsx` (`EditorPane`: when `tab.language === 'markdown'` and the preview is open, a desktop horizontal `Group` from react-resizable-panels with editor | preview; on touch, the preview replaces the editor)
- Modify: `apps/web/src/components/editor/EditorActions.tsx` (toolbar button: icon `open-preview`, label "Toggle preview (Ctrl+Shift+V)" via `shortcutLabel`, `data-testid="tab-preview"`, `aria-pressed`; Markdown tabs only)
- Modify: `apps/web/src/lib/shortcuts.ts` + `apps/web/src/lib/shortcuts.test.ts` (`{ id: 'togglePreview' }`)
- Modify: `apps/web/src/components/shell/RoomOverlays.tsx` (handle `togglePreview`; when the active tab is not Markdown, `return` **before** `preventDefault`)
- Modify: `apps/web/src/components/palette/CommandPalette.tsx` ("Markdown: Toggle preview" in the Editor group, Markdown tabs only)
- Modify: `apps/web/src/lib/editor/activeEditor.ts` (top-line events)
- Modify: `apps/web/src/components/editor/MonacoEditor.tsx` (emit the top line on scroll)
- Test: `e2e/markdown-preview.spec.ts`

**Interfaces:**

- Consumes: Task 5 `MarkdownPreview`, `blockIndexForLine`; `useTabDoc(tabId)` → `{ tabDoc }` with `tabDoc.text: Y.Text`.
- Produces:
  ```ts
  // store/markdownPreview.ts
  export const useMarkdownPreview: UseBoundStore<StoreApi<{ open: Record<string, true> }>>
  export function togglePreview(tabId: string): void
  export function isPreviewOpen(tabId: string): boolean
  // activeEditor.ts
  export function emitTopLine(tabId: string, line: number): void
  export function onTopLine(tabId: string, fn: (line: number) => void): () => void
  // PreviewPane.tsx
  export function PreviewPane(props: { tabDoc: TabDoc }): JSX.Element
  ```
- **PreviewPane:**
  - Reads `tabDoc.text.toString()`, observes the text and re-renders at most every 150 ms (trailing call included, so the last keystroke always shows).
  - Scrollable container with `data-testid="preview-scroll"`.
  - Subscribes with `onTopLine(tabId, line)`. On each event it collects the `[data-line]` elements' line numbers and scrolls the container to the one picked by `blockIndexForLine`.
- **MonacoEditor:** `editor.onDidScrollChange` → `emitTopLine(tabId, editor.getVisibleRanges()[0]?.startLineNumber ?? 1)`. CodeMirror needs nothing, because on touch the preview replaces the editor.
- **Split layout:** the panel sizes persist with `layoutStorage` under id `markdown-preview`, default 50/50.

- [ ] **Step 1: Write the failing unit test** in `shortcuts.test.ts`:
  - `matchShortcut(key({ key: 'V', code: 'KeyV', ctrlKey: true, shiftKey: true }), false)` → `{ id: 'togglePreview' }`
  - The same with `metaKey` on Mac → `{ id: 'togglePreview' }`
  - Plain Ctrl+V → `null`
  - `shortcutLabel('togglePreview', false) === 'Ctrl+Shift+V'`
  - `shortcutLabel('togglePreview', true) === '⌘⇧V'`
- [ ] **Step 2: Write the failing E2E** `e2e/markdown-preview.spec.ts`, in solo mode (follow `solo.spec.ts` for starting solo and creating a file, and `open-files.spec.ts`/`tabs.spec.ts` for typing into the editor):
  - `previews a Markdown tab live`: create `README.md`, type `# Hello`, click `tab-preview`, expect `markdown-preview h1` to have text "Hello". Type `\n\n| a | b |\n|---|---|\n| 1 | 2 |`, expect a `table` in the preview. Click `tab-preview` again, expect the preview to be gone.
  - `no preview button on other languages`: a `.ts` tab has no `tab-preview`.
  - `Ctrl+Shift+V toggles the preview`: on the Markdown tab, press `Control+Shift+V` and expect `markdown-preview` to be visible.
- [ ] **Step 3: Run** both — expected FAIL.
- [ ] **Step 4: Implement** the files above.
- [ ] **Step 5: Run** the unit tests, the new spec, `tabs.spec.ts` and `solo.spec.ts`, typecheck and lint — expected PASS.
- [ ] **Step 6: Commit** `Markdown preview beside the editor`.

---

### Task 7: Final check

- [ ] Run `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm format:check`, `pnpm build`.
- [ ] Run the full E2E suite against your own server on 8788 (`resilience.spec.ts` is expected to fail in that setup, see memory). Rebuild without `VITE_SERVER_URL`.
- [ ] Update `README.md` with one short paragraph per feature, if the README has a features list. Note there that browser notifications only arrive while a Codehop tab is open.
- [ ] Commit any fixes.
