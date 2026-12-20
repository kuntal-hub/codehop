# Markdown preview and notifications — design

Date: 2026-12-20. Approved by the user ("continue with your recommendations") after the design
below was proposed in conversation. Two features, built together.

## Why

- **Markdown preview:** people write READMEs and notes in rooms; they want to see them rendered,
  as in VS Code, while they and others type.
- **Notifications:** people miss invites, join requests and chat while they are in another window
  or tab. Today every event is a toast that disappears; nothing is kept and nothing reaches you
  when Codehop is in the background.

## Goals / non-goals / anti-goals

- Goals: live preview of Markdown tabs; one notification system that every event goes through,
  shown in-app when you're looking and as a browser (system) notification when you're not; a
  list of recent notifications behind a bell.
- Non-goals: real Web Push (needs a push service; user said no external service), so nothing
  arrives once every Codehop tab is closed. No notification history across reloads. No
  @mentions. Preview→editor scroll sync.
- Anti-goals: notification spam (an active room must not produce dozens of stacked OS
  notifications); asking for notification permission on page load; loading remote images in the
  preview (leaks every viewer's IP to the image host, same rule as chat); rendering raw HTML.

## Approaches considered

Preview:

1. **Reuse the chat's react-markdown + remark-gfm + Shiki pipeline in a pane next to the editor
   (chosen).** Already in the bundle, already sanitised, consistent look.
2. Monaco/CodeMirror built-in preview: neither has one; CodeMirror only on touch, Monaco only on
   desktop, so two implementations. Rejected.
3. A separate "preview tab" in the shared tab list (VS Code's own model): would be shared with
   the room through the server's tab list, but preview is a personal view. Rejected.

Notifications:

1. **One client-side notifier (`notify()`) with an in-memory store, sonner for in-app toasts, and
   the Notification API (via the service worker registration where needed) for system
   notifications (chosen).** No server change.
2. Web Push with VAPID: needs a push service (browser vendors' push servers) and server state.
   The user ruled out external services.
3. Keep raw toasts and add OS notifications at each call site: no list, no single place for
   do-not-disturb or prefs. Rejected.

## Design

### Markdown preview

- Shown for tabs whose language is `markdown`. Entry points: a preview button (codicon
  `open-preview`) in the editor actions next to the language button, a command-palette entry
  "Markdown: Toggle preview", and Ctrl/Cmd+Shift+V (VS Code's key; matched only when the active
  tab is Markdown, otherwise the browser's paste-as-plain-text keeps working).
- Desktop: editor left, preview right, in a resizable split (react-resizable-panels, already used).
  Touch devices (the CodeMirror path): the button switches the pane between Edit and Preview.
- Live: renders the tab's Y.Text (the shared doc from `useTabDoc`), re-rendering on change,
  throttled (~150 ms) so large documents stay smooth. Works for read-only/locked tabs and solo.
- Rendering: GitHub-flavoured Markdown (tables, task lists as disabled checkboxes, strikethrough,
  autolinks), fenced code highlighted with the chat's Shiki `CodeBlock`, links open in a new tab
  with `rel=noopener noreferrer nofollow ugc`, `skipHtml`, images shown as links (never loaded),
  headings/blockquotes/tables styled like VS Code's preview, follows light/dark theme.
  Share the components with `components/chat/Markdown.tsx` rather than copying them; the preview
  gets its own wrapper class (`md-preview`) for document-sized typography.
- Scroll sync, one way: when the editor scrolls, the preview scrolls so the block at the
  editor's top visible line is at its top (blocks carry `data-line` from the mdast position).
  `EditorHandle` gains a way to read/subscribe to the top visible line (Monaco and CodeMirror).
- Whether preview is open is personal and per tab, kept in memory for the page session (not
  stored, not sent to the room). Closing the tab forgets it.

### Notification system

- `lib/notifications/` holds `notify(input)` — the only way events reach the user. Input:
  `kind`, `title`, optional `body`, optional `action` ({label, run}) and `cancel`, optional
  `toastId` (to replace/dismiss), optional `durationMs`, `onOpen` (what clicking does: e.g. open
  chat), and `system: boolean` (whether it may become an OS notification).
- Routing:
  - Always added to the in-memory list (newest first, capped at 50), unread until the panel is
    opened.
  - Do-not-disturb on: nothing else happens (list + badge only). Join requests and invites still
    show their toast, because they expire and need an answer — call: they're the whole point.
    _(Builder: keep that exception, it is deliberate.)_
  - Page visible and focused (`document.visibilityState === 'visible' && document.hasFocus()`):
    in-app toast (sonner, as today).
  - Otherwise, if browser notifications are on and permission is `granted`: a system
    notification (`tag` so repeats replace rather than stack), and the toast too (so it's there
    when they come back, as today). Clicking it focuses the window and runs `onOpen`.
  - Implementation of the OS notification: `new Notification(...)` where the constructor works
    (desktop); otherwise `ServiceWorkerRegistration.showNotification` (Android Chrome throws on
    the constructor). For the service worker case, a small `public/sw-notify.js` added via
    workbox `importScripts` handles `notificationclick` (focus a client, post a message with the
    notification's id so the page runs `onOpen`). The service worker is production-only; in dev
    the constructor path is used.
- Events wired through `notify()`:
  | Event                                                                                     | Title / body                       | Toast action              | OS notification                  |
  | ----------------------------------------------------------------------------------------- | ---------------------------------- | ------------------------- | -------------------------------- |
  | Invite received                                                                           | "Ana invited you to a room"        | Join / Decline (existing) | yes                              |
  | Join request (host)                                                                       | "Ana wants to join" / device · IP  | Approve / Deny (existing) | yes                              |
  | Chat message from someone else, while chat isn't on screen or the page isn't focused      | "Ana" / excerpt (`messageExcerpt`) | "Open chat"               | yes, tag per room, one at a time |
  | Reply to your message                                                                     | "Ana replied to you" / excerpt     | "Open chat"               | yes                              |
  | File shared in chat                                                                       | "Ana shared report.pdf"            | "Open chat"               | yes                              |
  | You became host                                                                           | "You're now the host"              | —                         | yes                              |
  | Removed / room ended                                                                      | existing ended screen text         | —                         | yes (only if not focused)        |
  | The existing "N of your people are online" suggestion goes through `notify()` too (no OS  |
  | notification). Feedback toasts ("Copied", errors from your own actions) stay plain sonner |
  | toasts and are not listed.                                                                |
- Chat rules: only live messages (not history delivered on join/restore, not your own, not
  system messages, not edits). Restored and imported history is broadcast as ordinary
  `chat:message` events, so nothing chat-related notifies during the first 10 s after
  `room:joined`. "Chat isn't on screen": desktop chat panel collapsed, or mobile
  view isn't `chat`; the shells report it to `useUi` (`chatShown`), like `setTerminalShown`.
  Pref `notifyChat`: `all` (default: every message, reply and shared file) | `replies` (only
  replies to your messages) | `off` (no chat notifications).
  While several chat messages arrive in the background, the OS notification is replaced (same
  tag) with "3 new messages in the room" and the latest excerpt.
- Bell: in the shared status bar (`components/shell/StatusBar.tsx`, so it is on the home, join
  and room pages — invites arrive on the home page), right side (`bell` / `bell-dot` codicon,
  count when unread, `bell-slash` when do-not-disturb). Opens a popover: list (icon per kind,
  title, body, relative time, click runs `onOpen` if still meaningful), "Clear all", "Do not
  disturb" switch and "Browser notifications" switch (so the home page, which has no Settings
  view, can turn them on). Mobile: the status bar is shown there too, so the same bell is used
  (no separate More row — changed while planning). Hidden in solo mode (nothing notifies there). The list lives
  for the page session (kept across rooms, gone on reload).
- Settings → "Notifications" section (room Settings view, `SettingsView.tsx`): "Browser notifications" switch — turning it on calls
  `Notification.requestPermission()` from the click; shows "Blocked in your browser's site
  settings" when denied, "Not supported here" when the API is missing (e.g. iPhone Safari outside
  the installed app). "Chat messages: All / Replies to me / Off". "Do not disturb" (same switch as
  the bell). Prefs in localStorage like the others (`notifyBrowser`, `notifyChat`, `dnd`).
- Command palette: "Notifications: Show", "Notifications: Clear all", "Notifications: Toggle do
  not disturb".

## Constraints

- SPEC "nothing is stored": notifications live in memory only; prefs in localStorage (prefs are
  allowed).
- No server or protocol change.
- Existing E2E selectors for invite/join toasts must keep working (same toast text and ids).

## Left to the builder

Exact styling, popover component (Radix popover via `radix-ui`, already a dependency), relative
time formatting, the throttle value, and how scroll sync maps lines inside long blocks.
