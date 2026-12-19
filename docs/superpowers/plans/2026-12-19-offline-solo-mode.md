# Offline Solo Mode Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A per-browser solo workspace at `/solo` that uses the room's editor screen with no server and no network, keeps its tabs on the device, and can be shared as a new room.

**Architecture:** A workspace mode store (`room` | `solo`) decides where tab actions go and where tab documents come from. Solo tab documents are local `Y.Doc`s (standalone `Awareness`) persisted with `y-indexeddb`; tab metadata is persisted in a small IndexedDB store. The room screen hides room-only UI in solo mode. `vite-plugin-pwa` precaches the whole build so `/solo` works offline. Share reuses the existing create-room-from-import path.

**Tech Stack:** React 19, zustand, Yjs 13 (+ `y-indexeddb`), Monaco/CodeMirror bindings already in place, Vite 8 + `vite-plugin-pwa` 2.x (Workbox generateSW), Vitest (node env, `fake-indexeddb`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-offline-solo-mode-design.md`

## Global Constraints

- No server, protocol or `packages/shared` schema changes (a new pure export helper in `packages/shared/src/exportFormat.ts` is allowed).
- New dependencies, exactly: `y-indexeddb` (dependency of `apps/web`), `vite-plugin-pwa` and `fake-indexeddb` (devDependencies of `apps/web`).
- `/solo` makes no request to the backend origin (`VITE_SERVER_URL`, default `http://localhost:8787` in E2E): no `/health` fetch, no `/control` or `/collab` socket.
- Limits: at most `LIMITS.maxTabs` (10) solo tabs; tab names validated as today (`newFileNameError`). Solo does not cut a tab at 1 MB; Share refuses tabs over `LIMITS.maxTabBytes` (1 MB).
- Solo tab `ownerId` is the constant `SOLO_OWNER_ID = 'solo-local-owner'` (16 chars, satisfies `memberIdSchema`).
- IndexedDB names: metadata DB `codehop-solo` (object store `meta`, key `workspace`); each tab doc via `y-indexeddb` under the name `codehop-solo-tab-<tabId>`.
- Exact copy: home button `Start coding` / `Continue coding · N tabs` (`· 1 tab` singular); status bar `Solo · saved on this device`; busy notice title `Solo is open in another tab`, buttons `Use it here` and `Go to home`; discard confirm title `Discard the solo workspace?`, body `All solo tabs and their content are deleted from this device. This can't be undone.`, button `Discard`; share refusal `<title> is larger than 1 MB; rooms can't hold it.`; terminal refusal for room-only commands `<command>: needs a room (you're in solo mode)`.
- Export in solo: ZIP (tab files only, no `chat.md`) and Markdown (tabs only); file names `codehop-solo-<YYYY-MM-DD>.zip|md` (local date, as `localDate`). No JSON.
- Service worker still served at `/sw.js`, registered in production only by `lib/install.ts`; no `skipWaiting`, no `clientsClaim`.
- Room behaviour unchanged: the existing unit suite and the full E2E suite must stay green.
- Unit: `pnpm --filter @codehop/web test -- <file>`; all: `pnpm test`. E2E: `pnpm test:e2e e2e/solo.spec.ts`; full: `pnpm test:e2e`. Also `pnpm typecheck`, `pnpm lint`, `pnpm format:check`.
- Windows: Git Bash can't fork here — use PowerShell. Write commit messages to a file with `[IO.File]::WriteAllText(path, text, (New-Object Text.UTF8Encoding $false))` and `git commit -F`. Messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. Reload right after typing (no pause) → the last keystrokes are back after reload (Task 3 E2E types and reloads at once).
2. Going from `/solo` to a room (Share, or home → Create room) → the room shows only its own tabs and its chat; going back to `/solo` shows only solo tabs (Task 8 E2E).
3. Discard while a tab is open in the editor → empty editor; a reload stays empty (no doc written back by a still-bound editor) (Task 7 E2E).
4. Visiting `/solo` and then a room → chat panel, People and locks are back (mode reset) (Task 4 E2E).
5. First load of `/solo` while the server is down/sleeping → the editor is usable at once, no "Connecting" anywhere (Task 5 E2E with request blocking).

---

### Task 1: Solo metadata store

**Files:**

- Create: `apps/web/src/lib/solo/soloMeta.ts`, `apps/web/src/lib/solo/soloMeta.test.ts`
- Modify: `apps/web/package.json` (add `fake-indexeddb` devDependency, `y-indexeddb` dependency)

**Interfaces:**

- Produces:
  - `export const SOLO_OWNER_ID = 'solo-local-owner'`
  - `export interface SoloMeta { tabs: TabMeta[]; activeId: string | null }`
  - `export async function loadSoloMeta(): Promise<SoloMeta>` (empty `{ tabs: [], activeId: null }` when nothing stored or stored data fails `tabMetaSchema` per tab — invalid tabs are dropped)
  - `export async function saveSoloMeta(meta: SoloMeta): Promise<void>`
  - `export async function clearSoloMeta(): Promise<void>`

- [ ] **Step 1: Install deps** — `pnpm --filter @codehop/web add y-indexeddb` and `pnpm --filter @codehop/web add -D fake-indexeddb vite-plugin-pwa`.
- [ ] **Step 2: Write failing tests** (`import 'fake-indexeddb/auto'` first; reset with `indexedDB = new IDBFactory()` from `fake-indexeddb` in `beforeEach`):
  - `loads an empty workspace when nothing is stored` → `{ tabs: [], activeId: null }`.
  - `saves and loads tabs in order with the active tab`: save two `TabMeta` (ids are ULIDs, `ownerId: SOLO_OWNER_ID`), load equals them.
  - `drops stored tabs that are no longer valid`: save one valid and one with `title: ''` via `saveSoloMeta` cast → load returns only the valid one; `activeId` pointing at a dropped tab becomes the first tab's id or null.
  - `clear removes everything` → load after clear is empty.
- [ ] **Step 3: Run** `pnpm --filter @codehop/web test -- soloMeta` → FAIL (module missing).
- [ ] **Step 4: Implement** with plain IndexedDB (open `codehop-solo` v1, create store `meta`), one record `{ tabs, activeId }` at key `workspace`; validate on load with `tabMetaSchema.safeParse`.
- [ ] **Step 5: Run** → PASS. **Commit** "Solo workspace: tab metadata kept in IndexedDB".

---

### Task 2: Solo documents (local Y.Docs persisted with y-indexeddb)

**Files:**

- Create: `apps/web/src/lib/solo/soloDocs.ts`, `apps/web/src/lib/solo/soloDocs.test.ts`
- Modify: `apps/web/src/lib/collab/collab.ts` (`TabDoc.provider` becomes optional: `readonly provider?: HocuspocusProvider`)

**Interfaces:**

- Consumes: `TabDoc` from `lib/collab/collab.ts` (with optional `provider`), `TAB_TEXT_FIELD`.
- Produces: `export class SoloDocs` and `export const soloDocs = new SoloDocs()` with:
  - `load(tabIds: readonly string[]): Promise<void>` — opens a persisted doc per id, resolves once every one is synced from IndexedDB; docs not in `tabIds` are closed (data kept).
  - `create(tabId: string, content: string): Promise<void>` — new doc, `content` inserted, persisted.
  - `get(tabId: string): TabDoc | undefined` — `synced: true`, `awareness` a standalone `new Awareness(doc)`, no `provider`.
  - `remove(tabId: string): Promise<void>` — destroys the doc and deletes its stored data (`IndexeddbPersistence.clearData()`).
  - `clear(ids: readonly string[]): Promise<void>` — `remove` for each id (also ids not currently open).
  - `closeAll(): void` — destroys in-memory docs and persistence, keeps stored data.
  - `subscribe(fn: () => void): () => void`, `getVersion(): number` (same contract as `CollabManager`).

- [ ] **Step 1: Write failing tests** (`fake-indexeddb/auto`, fresh `IDBFactory` per test, a new `SoloDocs()` per "session"):
  - `keeps content across sessions`: `a.create(id, 'hello')`, `a.get(id).text.insert(5, ' world')`, `a.closeAll()`; `b.load([id])` → `b.get(id).text.toString() === 'hello world'`.
  - `get is synced and has no provider` → `synced === true`, `provider === undefined`, `awareness.doc === doc`.
  - `remove deletes stored content`: create, remove, new manager `load([id])` → text `''`.
  - `clear deletes docs that are not open`: create two, `closeAll()`, `clear([id1, id2])`, reload both → empty.
  - `notifies subscribers when docs change`: version increases after `create`, `remove`, `load`.
- [ ] **Step 2: Run** `pnpm --filter @codehop/web test -- soloDocs` → FAIL.
- [ ] **Step 3: Implement** with `IndexeddbPersistence('codehop-solo-tab-' + id, doc)` and `await persistence.whenSynced`; `create` awaits `whenSynced` before inserting.
- [ ] **Step 4: Run** → PASS; `pnpm typecheck` (optional `provider` compiles everywhere). **Commit** "Solo workspace: local tab documents kept with y-indexeddb".

---

### Task 3: The solo workspace: mode, tab actions, `/solo`, home button

**Files:**

- Create: `apps/web/src/store/workspace.ts`, `apps/web/src/lib/solo/soloSession.ts`, `apps/web/src/pages/SoloPage.tsx`, `e2e/solo.spec.ts`
- Modify: `apps/web/src/lib/tabs/tabActions.ts`, `apps/web/src/lib/collab/useTabDoc.ts`, `apps/web/src/components/editor/useTabContext.ts`, `apps/web/src/App.tsx`, `apps/web/src/pages/HomePage.tsx`, `e2e/helpers.ts`

**Interfaces:**

- Consumes: Task 1 `loadSoloMeta/saveSoloMeta/SOLO_OWNER_ID`, Task 2 `soloDocs`.
- Produces:
  - `store/workspace.ts`: `export type WorkspaceMode = 'room' | 'solo'`, `export const useWorkspace` (zustand, `{ mode: WorkspaceMode }`, default `'room'`), `export function isSolo(): boolean`.
  - `lib/solo/soloSession.ts`: `export async function enterSolo(): Promise<void>` (loads meta + docs, fills `useTabs` with `{ tabs, activeId }`, sets mode `solo`, then saves meta on every `useTabs` change while solo; asks `navigator.storage.persist?.()` once), `export function leaveSolo(): void` (stops saving, `soloDocs.closeAll()`, `useTabs` reset, mode `room`), `export async function soloTabCount(): Promise<number>`.
  - `e2e/helpers.ts`: `export async function startSolo(page: Page): Promise<void>` (goto `/`, click `start-solo`, expect URL `/solo` and `editor-area`/empty editor visible).
- Tab actions in solo (inside the existing exported functions, same signatures): `createTab`, `createNamedTab`, `importTab`/`sendTabCreate`, `openLocalFiles`, `pickAndOpenFiles` (no connection check), `renameTab`, `setTabLanguage`, `closeTab`, `tabText` act locally on `useTabs` and `soloDocs` at once; new tabs get `ownerId: SOLO_OWNER_ID`, `createdAt: Date.now()`, become active, and named ones take the editor focus as today. `setTabLocked`/`setAllMyTabsLocked` do nothing in solo.
- `useTabDoc` reads from `soloDocs` in solo, else `collab` (subscribe to the source of the current mode).
- `useTabContext` in solo: `tabPermissions(tab, SOLO_OWNER_ID, SOLO_OWNER_ID)`, `ownerName: 'you'`.

- [ ] **Step 1: Write failing E2E tests** in `e2e/solo.spec.ts`:
  - `start coding opens an empty solo workspace`: `startSolo(page)`; `start-solo` showed `Start coding`; empty editor shown; URL `/solo`.
  - `solo tabs and their content survive a reload`: `startSolo`, `newTab(page, 'main.py')`, `typeInEditor(page, 'print(1)')`, then immediately `page.reload()`; expect tab title `main.py`, `editorText` `print(1)`; then home shows `Continue coding · 1 tab`.
  - `rename, language and close work in solo`: rename via double-click to `app.ts` → `tab-language` `TypeScript`; close it with confirmation → empty editor; reload → still empty.
  - `open files works in solo`: `pickFiles` (move the helper from `open-files.spec.ts` to `e2e/helpers.ts`) on `empty-open-file` with `a.md` → tab `a.md`, no offline toast.
- [ ] **Step 2: Run** `pnpm test:e2e e2e/solo.spec.ts` → FAIL (`start-solo` missing).
- [ ] **Step 3: Implement** the workspace store, `soloSession`, solo branches in `tabActions` (a single `if (isSolo())` early branch per action, the local path in small private helpers), `useTabDoc`, `useTabContext`.
- [ ] **Step 4: Implement** `SoloPage` (route `/solo` in `App.tsx`): calls `enterSolo()` on mount and `leaveSolo()` on unmount; shows a centered loading state until entered, then the lazy `RoomShell`. Home: a third action button `data-testid="start-solo"` beside Create/Join, label from `soloTabCount()`; it never needs a name, the connection or the server.
- [ ] **Step 5: Run** solo E2E → PASS; `pnpm test:e2e e2e/tabs.spec.ts e2e/open-files.spec.ts` → PASS; typecheck, lint. **Commit** "Solo workspace: start coding without a room".

---

### Task 4: Hide what needs a room

**Files:**

- Modify: `components/shell/ActivityBar.tsx`, `ExplorerView.tsx`, `RoomStatusBar.tsx`, `SettingsView.tsx`, `MobileShell.tsx`, `RoomShell.tsx`, `RoomOverlays.tsx`, `components/editor/EditorActions.tsx`, `components/palette/CommandPalette.tsx`, `lib/terminal/types.ts`, `lib/terminal/commands.ts`, `lib/terminal/runner.ts` (all under `apps/web/src`)
- Test: `apps/web/src/lib/terminal/commands.test.ts` (create if absent; otherwise extend the nearest terminal test), `e2e/solo.spec.ts`

**Interfaces:**

- Consumes: `isSolo`, `useWorkspace` (Task 3).
- Produces: `CommandDef.roomOnly?: boolean`; `export function availableCommands(solo: boolean): CommandDef[]` in `commands.ts` (help, completion and lookup use it).

- [ ] **Step 1: Write failing tests**
  - Unit `room-only commands are hidden in solo`: `availableCommands(true).map(c => c.name)` contains `tab new`, `tab cat`, `grep`, `theme`, `whoami` and none of `say`, `chat log`, `people list`, `room info`, `room export`, `tab lock`, `tab unlock`; `availableCommands(false)` contains `say`.
  - E2E `solo shows only what works alone`: in solo — no `activity-people`, no chat panel/toggle (`Show chat`/`Hide chat` buttons absent), no `tab-lock`, `status-solo` has `Solo · saved on this device`, no `status-room-code`/`status-members`; Settings has no "Appear offline" and no room section; terminal `say hi` prints `say: needs a room (you're in solo mode)`; palette search `chat` finds no chat command.
  - E2E `a room after solo has its room features back`: `startSolo`, go home (`Close`), create a room → chat input and `activity-people` visible.
- [ ] **Step 2: Run** both → FAIL.
- [ ] **Step 3: Implement**: mark room-only commands `roomOnly: true` (`say`, `chat *`, `people *`, `room *`, `tab lock`, `tab unlock`); runner prints the refusal copy for them in solo; prompt `room` shows `solo`; `whoami` prints the display name (or `Guest`) and `solo mode`. UI: hide per the spec's "The solo screen" section; Activity bar gets `Close` (icon `close`, `data-testid="activity-close-solo"`, navigates to `/`) in place of Leave room; chat shortcuts do nothing in solo; Share opens the solo share dialog (Task 8 — until then hide Share in solo).
- [ ] **Step 4: Run** → PASS; then `pnpm test:e2e` full suite → PASS. **Commit** "Solo workspace: hide what needs a room".

---

### Task 5: No server from `/solo`

**Files:**

- Modify: `apps/web/src/main.tsx`, `apps/web/src/pages/HomePage.tsx`, `apps/web/src/pages/JoinLinkPage.tsx`, `apps/web/src/pages/RoomPage.tsx`
- Test: `e2e/solo.spec.ts`

**Interfaces:**

- Consumes: `startSession()` from `lib/session.ts` (already idempotent).

- [ ] **Step 1: Write failing E2E** `solo never contacts the server`: new page; record every request whose URL starts with the backend origin (read it from `process.env.VITE_SERVER_URL ?? 'http://localhost:8787'`) and also `route` them to `abort()`; `page.goto('/solo')` directly; new tab, type, reload; expect zero recorded requests and no `wake-banner`/"Connecting" text. Then click `activity-close-solo` → home → requests to the backend start (expect > 0).
- [ ] **Step 2: Run** → FAIL (startup fetch + socket).
- [ ] **Step 3: Implement**: remove `startSession()` from `main.tsx`; call it in a `useEffect` on `HomePage`, `JoinLinkPage`, `RoomPage`.
- [ ] **Step 4: Run** solo E2E + full suite → PASS. **Commit** "Solo workspace: never contacts the server".

---

### Task 6: One browser tab at a time

**Files:**

- Create: `apps/web/src/lib/solo/soloLock.ts`
- Modify: `apps/web/src/lib/solo/soloSession.ts`, `apps/web/src/pages/SoloPage.tsx`
- Test: `e2e/solo.spec.ts`

**Interfaces:**

- Produces in `soloLock.ts`: `export function acquireSoloLock(onLost: () => void): Promise<'held' | 'busy'>` (Web Locks `navigator.locks.request('codehop-solo', { ifAvailable: true }, …)` holding the lock until released; when `navigator.locks` is missing → `'held'`), `export function releaseSoloLock(): void`, `export function requestSoloTakeover(): Promise<void>` (posts `{ type: 'release' }` on `BroadcastChannel('codehop-solo')`, then waits for the lock with a 3 s timeout before giving up), and the holder listens for that message, calls `onLost` and releases.
- `enterSolo()` now returns `Promise<'ok' | 'busy'>`; `SoloPage` shows the busy notice (exact copy in Global Constraints) with `Use it here` (`requestSoloTakeover()` then `enterSolo()`) and `Go to home`. A tab that lost the workspace runs `leaveSolo()` and shows the same notice. `leaveSolo()` always calls `releaseSoloLock()` (Close, going home, following a room link).

- [ ] **Step 1: Write failing E2E** `only one tab holds the solo workspace`: two pages in the same context; A `startSolo` + tab `a.ts`; B `goto('/solo')` → `Solo is open in another tab`; B `Use it here` → B shows `a.ts`; A shows the notice.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** solo E2E → PASS. **Commit** "Solo workspace: one tab at a time".

---

### Task 7: Export and discard in solo

**Files:**

- Modify: `packages/shared/src/exportFormat.ts` (+ `exportFormat.test.ts`), `apps/web/src/lib/export/zip.ts`, `apps/web/src/lib/export/exportRoom.ts`, `apps/web/src/components/shell/ExportMenu.tsx`, `apps/web/src/components/shell/MobileShell.tsx`, `apps/web/src/components/shell/SettingsView.tsx`, `apps/web/src/components/palette/CommandPalette.tsx`, `apps/web/src/lib/solo/soloSession.ts`
- Test: `e2e/solo.spec.ts`

**Interfaces:**

- Produces:
  - shared: `export function tabsMarkdown(tabs: RoomExport['tabs'], exportedAt: number): string` — heading `# Codehop solo workspace`, line `Exported <localDateTime>`, then the same per-tab sections `roomMarkdown` writes (extract and share that helper); `export function soloExportFileName(ext: string, now: number): string` → `codehop-solo-<localDate>.<ext>`.
  - web: `buildTabsZip(tabs: RoomExport['tabs']): Promise<Uint8Array>` in `zip.ts` (`buildZip` reuses it and adds `chat.md`); `exportSolo(format: 'markdown' | 'zip'): void` in `exportRoom.ts`; `discardSolo(): Promise<void>` in `soloSession.ts` (clears docs for every stored tab id, clears meta, empties `useTabs`).

- [ ] **Step 1: Write failing tests**
  - Unit (shared): `tabsMarkdown lists every tab with its fenced content` (two tabs → contains both titles, fences with the language, the heading) and `soloExportFileName` → `codehop-solo-2026-12-19.zip` for a fixed local date.
  - E2E `solo export downloads the files`: two tabs; Export → ZIP: download name matches `/^codehop-solo-\d{4}-\d{2}-\d{2}\.zip$/`; Markdown likewise `.md` and its text contains both tab titles; no JSON option in the menu.
  - E2E `discard empties the solo workspace`: tab with text open in the editor; Settings → `Discard solo workspace…` → confirm `Discard` → empty editor; reload → still empty; home shows `Start coding`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement** (Export menu and mobile More use `exportSolo` in solo; discard entry in Settings and the palette, confirm via the existing `ConfirmDialog`). **Step 4: Run** `pnpm test`, solo E2E, `e2e/phase6.spec.ts` (room export) → PASS. **Commit** "Solo workspace: export and discard".

---

### Task 8: Share as room

**Files:**

- Create: `apps/web/src/components/share/SoloShareDialog.tsx`
- Modify: `apps/web/src/components/shell/ActivityBar.tsx`, `MobileShell.tsx`, `RoomOverlays.tsx`, `apps/web/src/components/palette/CommandPalette.tsx`, `apps/web/src/lib/solo/soloSession.ts`
- Test: `e2e/solo.spec.ts`

**Interfaces:**

- Consumes: `createRoom(settings, { data, includeChat: false })`, `ensureName`, `startSession` (`lib/session.ts`), `NameField`, `useRoom` (`info`, `error`), `tabText`.
- Produces: `export function soloShareCheck(tabs: { title: string; content: string }[]): string | null` in `soloSession.ts` (the refusal copy for the first tab over 1 MB by UTF-8 bytes, else null) and `export function soloRoomExport(now?: number): RoomExport` (tabs in order with titles, languages, content; `messages: []`; Create room's default settings; `roomCode` a placeholder that passes `roomCodeSchema`, e.g. `'000000'`, never shown).

- [ ] **Step 1: Write failing tests**
  - Unit `soloShareCheck`: a 1 MB + 1 byte tab → `big.log is larger than 1 MB; rooms can't hold it.`; small tabs → null.
  - E2E `share turns the solo tabs into a room and keeps solo as it was`: solo with `a.ts` (`let a = 1`) and `b.md`; click `activity-share` → dialog `solo-share-dialog` with a name field (fresh browser) → fill `Ana`, `Create room` → URL `/room/<code>`; room tabs `a.ts`, `b.md`; `editorText` `let a = 1`; a second person joining by link sees both tabs; Ana goes home → `Continue coding · 2 tabs` → solo shows the same two tabs.
  - E2E `share needs the server`: in solo, `context.setOffline(true)`, Share → toast `Can't reach the server. Try again when you're online.`; still on `/solo`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement**: dialog shows the tab count, the name field only when no name is saved, `Create room`; on confirm: check size (toast refusal), `startSession()`, wait up to 10 s for `connected` (else the offline toast), then `createRoom` with the import job and navigate when `useRoom.info` appears (as `HomePage` does). Activity bar/More/palette `Share as room` in solo. **Step 4: Run** solo E2E + `e2e/phase6.spec.ts` (import) → PASS. **Commit** "Solo workspace: share as a room".

---

### Task 9: Works offline (service worker precache)

**Files:**

- Modify: `apps/web/vite.config.ts`, `apps/web/src/lib/install.ts` (only if the registration path changes — it must stay `/sw.js`)
- Delete: `apps/web/public/sw.js`
- Test: `e2e/solo.spec.ts`

**Interfaces:**

- `VitePWA({ strategies: 'generateSW', filename: 'sw.js', injectRegister: false, manifest: false, workbox: { globPatterns: ['**/*.{js,css,html,svg,png,ico,webmanifest,woff,woff2,ttf,txt,wasm,json}'], maximumFileSizeToCacheInBytes: 10 * 1024 * 1024, navigateFallback: '/index.html', cleanupOutdatedCaches: true, skipWaiting: false, clientsClaim: false } })`. The existing `public/manifest.webmanifest` stays as is.

- [ ] **Step 1: Write failing E2E** `solo works offline after one visit`: `goto('/')`; `await page.evaluate(() => navigator.serviceWorker.ready)`; wait until the precache is complete (`caches.keys()` contains a `workbox-precache` cache with an `index.html` entry); `context.setOffline(true)`; `goto('/solo')` → empty editor; `newTab(page, 'x.ts')` + type → Monaco loads; reload offline → content back.
- [ ] **Step 2: Run** → FAIL (no cache; offline navigation fails).
- [ ] **Step 3: Implement** the plugin config; delete `public/sw.js`; check `dist/sw.js` exists after `pnpm --filter @codehop/web build` and that the build warns about no asset over the size limit.
- [ ] **Step 4: Run** solo E2E, `e2e/install.spec.ts`, then the full `pnpm test:e2e`, `pnpm test`, typecheck, lint, format → PASS. **Commit** "Works offline: precache the app with a service worker".
- [ ] **Step 5: README** — in the same commit: a short "Solo mode and offline" section (what is stored where, Safari's 7-day eviction for non-installed sites, how to clear it: Discard).
