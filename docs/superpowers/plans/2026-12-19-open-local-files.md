# Open Local Files Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Open one or several files from the user's computer as tabs, by file picker (Explorer, tab strip, empty editor, palette, Ctrl/Cmd+O) or by dropping them on the editor.

**Architecture:** A pure, unit-tested module turns picked files into a plan (tabs to create + skipped files with reasons). `tabActions.ts` executes the plan through the same `tab:create` + fill path `importTab` already uses (inline ≤ 100 KB, typed into the synced doc up to 1 MB). UI entry points only call `pickAndOpenFiles()` or `openLocalFiles(files)`. No server or protocol change.

**Tech Stack:** React 19 + TypeScript, zustand stores, sonner toasts, Vitest (node env), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-19-open-local-files-design.md`

## Global Constraints

- Max tabs per room: `LIMITS.maxTabs` (10). Max file size: `LIMITS.maxTabBytes` (1 MB = 1048576 bytes), compared with the file's byte size.
- Titles: at most `LIMITS.maxTabTitleLength` (80) chars, no `/` or `\`, no control characters, unique case-insensitively among tabs and earlier files of the same batch; clash → `name-2.ext`, `name-3.ext`…
- Text = strict UTF-8 decode succeeds and no NUL byte. Leading BOM removed; `\r\n` and lone `\r` become `\n`. Nothing else in the content changes.
- Skip reason copy (exact): `larger than 1 MB`, `not a text file`, `the room already has 10 tabs`, `a folder`.
- Toast copy (exact): success `Opened 1 file` / `Opened N files`; when some were skipped, description `Skipped N: a.log (larger than 1 MB), b.png (not a text file)`; nothing opened → `toast.error('No files opened', { description: <same Skipped… text> })`.
- Not connected in a room → existing toast `You're offline. Try again once you're reconnected.`, files are not read, picker not opened.
- No server, protocol or shared-package changes. No new dependencies.
- Unit tests: `pnpm --filter @codehop/web test`. Typecheck: `pnpm typecheck`. Lint: `pnpm lint`. Format: `pnpm format:check`.
- E2E: `pnpm test:e2e e2e/open-files.spec.ts`. If the user's own dev server is already on 8787 (5 room creations/min), follow the repo memory tip: run a server on 8788 with raised limits, build the web app with `VITE_SERVER_URL=http://localhost:8788`, run, then rebuild without it. Never stop the user's server.
- Commit messages end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. In PowerShell use `git commit -F <file>`.

## Review Focus

1. A batch with a name already used by a tab, and two picked files with the same name → both open, as `x.ts` → `x-2.ts`, `x-3.ts` (Task 1 unit test).
2. Room has 9 tabs and 3 files are dropped → the first fitting file opens, the other two are listed as `the room already has 10 tabs` (Task 1 unit test).
3. A file between 100 KB and 1 MB → opens with its full content (fill path), not an empty tab (Task 2 E2E).
4. Dropping a file onto an open Monaco editor → becomes a tab; Monaco must not insert the file's path or text into the current tab (Task 4 E2E).
5. An empty (0-byte) file and a Windows-1252 file with `é` (byte `0xE9`) → the empty one opens as an empty tab; the 1252 one is skipped as `not a text file` (Task 1 unit test; this second case follows the spec's strict-UTF-8 rule).

---

### Task 1: Rules for turning local files into tabs

**Files:**

- Create: `apps/web/src/lib/tabs/openFiles.ts`
- Test: `apps/web/src/lib/tabs/openFiles.test.ts`

**Interfaces:**

- Consumes: `LIMITS`, `tabLanguageFromFileName`, `type TabLanguage`, `type TabMeta` from `@codehop/shared`.
- Produces:
  - `export interface LocalFileLike { name: string; size: number; folder?: boolean; arrayBuffer(): Promise<ArrayBuffer> }` (a `File` satisfies it).
  - `export type SkipReason = 'too-large' | 'not-text' | 'no-room' | 'folder'`
  - `export interface PlannedTab { title: string; language: TabLanguage; content: string }`
  - `export interface OpenPlan { open: PlannedTab[]; skipped: { name: string; reason: SkipReason }[] }`
  - `export function decodeText(bytes: Uint8Array): string | null`
  - `export function fileTitle(name: string, taken: readonly string[]): string`
  - `export async function planOpenFiles(files: readonly LocalFileLike[], tabs: readonly Pick<TabMeta, 'title'>[]): Promise<OpenPlan>`
  - `export function openSummary(plan: OpenPlan): { ok: boolean; message: string; description?: string }`

- [ ] **Step 1: Write the failing tests** in `openFiles.test.ts`. Helper: `const f = (name: string, text: string | Uint8Array, size?: number): LocalFileLike` building bytes with `TextEncoder`.

```ts
describe('decodeText', () => {
  it('decodes UTF-8, drops a BOM, normalises line endings', () => {
    expect(decodeText(new TextEncoder().encode('﻿a\r\nb\rc\n'))).toBe('a\nb\nc\n')
    expect(decodeText(new Uint8Array())).toBe('')
    expect(decodeText(new TextEncoder().encode('héllo ✓'))).toBe('héllo ✓')
  })
  it('refuses binary and non-UTF-8 bytes', () => {
    expect(decodeText(new Uint8Array([0x61, 0x00, 0x62]))).toBeNull()
    expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBeNull() // "café" in Windows-1252
    expect(decodeText(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBeNull() // PNG header
  })
})

describe('fileTitle', () => {
  it('keeps a valid name, numbering clashes case-insensitively', () => {
    expect(fileTitle('app.ts', [])).toBe('app.ts')
    expect(fileTitle('App.ts', ['app.ts'])).toBe('App-2.ts')
    expect(fileTitle('app.ts', ['app.ts', 'APP-2.ts'])).toBe('app-3.ts')
    expect(fileTitle('Makefile', ['makefile'])).toBe('Makefile-2')
  })
  it('replaces characters a title cannot hold and shortens long names, keeping the extension', () => {
    expect(fileTitle('a/b\\c\u0007.py', [])).toBe('a-b-c-.py')
    const long = fileTitle(`${'x'.repeat(100)}.json`, [])
    expect(long).toHaveLength(80)
    expect(long.endsWith('.json')).toBe(true)
    expect(fileTitle('   ', [])).toBe('Untitled')
  })
})

describe('planOpenFiles', () => {
  it('opens text files with language from the extension and numbered duplicate names', async () => {
    const plan = await planOpenFiles(
      [f('main.py', 'print(1)\r\n'), f('main.py', 'x'), f('notes', '')],
      [{ title: 'MAIN.py' }],
    )
    expect(plan.open).toEqual([
      { title: 'main-2.py', language: 'python', content: 'print(1)\n' },
      { title: 'main-3.py', language: 'python', content: 'x' },
      { title: 'notes', language: 'plaintext', content: '' },
    ])
    expect(plan.skipped).toEqual([])
  })
  it('skips folders, files over 1 MB (without reading them), binary files, and files past the tab limit', async () => {
    const huge = { name: 'big.log', size: LIMITS.maxTabBytes + 1, arrayBuffer: vi.fn() }
    const nine = Array.from({ length: 9 }, (_, i) => ({ title: `t${String(i)}` }))
    const plan = await planOpenFiles(
      [
        { name: 'src', size: 0, folder: true, arrayBuffer: vi.fn() },
        huge,
        f('logo.png', new Uint8Array([0x89, 0, 1])),
        f('a.ts', 'a'),
        f('b.ts', 'b'),
      ],
      nine,
    )
    expect(huge.arrayBuffer).not.toHaveBeenCalled()
    expect(plan.open.map((t) => t.title)).toEqual(['a.ts'])
    expect(plan.skipped).toEqual([
      { name: 'src', reason: 'folder' },
      { name: 'big.log', reason: 'too-large' },
      { name: 'logo.png', reason: 'not-text' },
      { name: 'b.ts', reason: 'no-room' },
    ])
  })
  it('accepts a file of exactly 1 MB', async () => {
    const plan = await planOpenFiles([f('edge.txt', 'a'.repeat(LIMITS.maxTabBytes))], [])
    expect(plan.open).toHaveLength(1)
  })
})

describe('openSummary', () => {
  it('counts what opened and lists what was skipped', () => {
    const t = { title: 'a', language: 'plaintext' as const, content: '' }
    expect(openSummary({ open: [t], skipped: [] })).toEqual({ ok: true, message: 'Opened 1 file' })
    expect(
      openSummary({
        open: [t, t, t],
        skipped: [
          { name: 'big.log', reason: 'too-large' },
          { name: 'logo.png', reason: 'not-text' },
        ],
      }),
    ).toEqual({
      ok: true,
      message: 'Opened 3 files',
      description: 'Skipped 2: big.log (larger than 1 MB), logo.png (not a text file)',
    })
    expect(
      openSummary({
        open: [],
        skipped: [
          { name: 'b.ts', reason: 'no-room' },
          { name: 'src', reason: 'folder' },
        ],
      }),
    ).toEqual({
      ok: false,
      message: 'No files opened',
      description: 'Skipped 2: b.ts (the room already has 10 tabs), src (a folder)',
    })
  })
})
```

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @codehop/web test -- openFiles`
Expected: FAIL, cannot resolve `./openFiles`.

- [ ] **Step 3: Implement `openFiles.ts`**

- `decodeText`: return null if any byte is 0; `new TextDecoder('utf-8', { fatal: true, ignoreBOM: false })` in try/catch (the default `ignoreBOM: false` already strips a leading BOM); then `.replace(/\r\n?/g, '\n')`.
- `fileTitle`: replace `/`, `\` and control chars (`[\u0000-\u001f\u007f]`) with `-`; trim; empty → `Untitled`. Split base/ext at the last dot when the dot is not at index 0 (same rule as `tabLanguageFromFileName`). If longer than 80, cut the base so `base + ext` is 80. Clash check is case-insensitive against `taken`; numbered form is `${base}-${n}${ext}` starting at 2, re-shortening the base if the suffix pushes it past 80.
- `planOpenFiles`: per file in order: `folder` → `folder`; `size > LIMITS.maxTabBytes` → `too-large` (don't read); read + `decodeText` → null → `not-text`; `tabs.length + open.length >= LIMITS.maxTabs` → `no-room`; else title via `fileTitle(name, [...tab titles, ...titles planned so far])`, language `tabLanguageFromFileName(title) ?? 'plaintext'`.
- `openSummary`: reason labels are the exact strings in Global Constraints; `ok` is `open.length > 0`; `description` omitted when nothing was skipped.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @codehop/web test -- openFiles`
Expected: PASS (all tests in the file).

- [ ] **Step 5: Commit** `apps/web/src/lib/tabs/openFiles.ts` and its test: "Rules for opening local files as tabs".

---

### Task 2: Open files through the picker (Explorer, tab strip, empty editor)

**Files:**

- Modify: `apps/web/src/lib/tabs/tabActions.ts`
- Modify: `apps/web/src/components/shell/ExplorerView.tsx`
- Modify: `apps/web/src/components/editor/TabStrip.tsx`
- Modify: `apps/web/src/components/editor/EditorArea.tsx` (`EmptyEditor`)
- Create: `e2e/open-files.spec.ts`

**Interfaces:**

- Consumes: `planOpenFiles`, `openSummary`, `LocalFileLike` (Task 1).
- Produces (in `tabActions.ts`):
  - `export async function openLocalFiles(files: readonly LocalFileLike[]): Promise<void>`
  - `export function pickAndOpenFiles(): void`
  - internal `sendTabCreate(id: string, title: string, language: TabLanguage, content: string): void`, extracted from `importTab` (inline when ≤ `LIMITS.maxMessageBytes` and non-empty, otherwise `pendingFills.set`); `importTab` now calls it.

- [ ] **Step 1: Write the failing E2E tests** in `e2e/open-files.spec.ts` (use `twoPeople`, `editorText`, `waitForEditor` from `./helpers`; files via `page.waitForEvent('filechooser')` then `chooser.setFiles([{ name, mimeType: 'text/plain', buffer: Buffer.from(...) }])`):
  - `opens picked files as tabs for everyone, skipping what can't be opened`: Ana clicks `explorer-open-file`, picks `main.py` (`print("hi")\r\n`), `main.py` again (`x`) and `logo.png` (`Buffer.from([0x89, 0, 1])`). Expect Ben's `editor-tab-title` texts `['main.py', 'main-2.py']`; Ana's active `tab-language` is `Python`; `editorText(ana)` is `print("hi")`; a toast with `Opened 2 files` and `Skipped 1: logo.png (not a text file)`.
  - `a file over 100 KB opens with its content`: Ana uses `tabstrip-open-file` to pick `big.js` = `'// line 1\n' + 'a'.repeat(200 * 1024)`; `expect.poll(() => editorText(ben)).toContain('// line 1')` after Ben activates the tab.
  - `the empty editor offers Open file`: in a fresh room `empty-open-file` is visible; picking `notes.md` creates one tab.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm test:e2e e2e/open-files.spec.ts`
Expected: FAIL, `explorer-open-file` not found.

- [ ] **Step 3: Implement `openLocalFiles` and `pickAndOpenFiles`**

- `openLocalFiles`: if not connected → existing offline toast via `sendWhenConnected`'s message, return before reading. Plan with `useTabs.getState().tabs`; for each planned tab `ulid()` an id and `sendTabCreate`; add only the first id to `pendingCreates` so the first file becomes active; then `toast.success` / `toast.error` from `openSummary` (`description` passed through).
- `pickAndOpenFiles`: if `!canCreateTab()` → existing `A room can have at most 10 tabs.` toast; if not connected → offline toast; else create `<input type="file" multiple hidden>`, append to `document.body`, on `change` call `openLocalFiles([...input.files])` and remove the input (also remove on `cancel`), then `input.click()`.

- [ ] **Step 4: Add the three buttons**

- Explorer: `OpenFileButton` beside `NewFileButton` in the section header, styled like it (hover-revealed, touch-sized), codicon `folder-opened`, tooltip `Open File…`, `aria-label="Open file"`, `data-testid="explorer-open-file"`, disabled with the same `At most 10 tabs` tooltip when full.
- Tab strip: same icon button after `+`, `data-testid="tabstrip-open-file"`, same disabled rule.
- Empty editor: a secondary `Button` `Open file` with `data-testid="empty-open-file"`, under `New tab`, shown when `canCreateTab()`.

- [ ] **Step 5: Run the E2E tests, unit tests, typecheck and lint**

Run: `pnpm test:e2e e2e/open-files.spec.ts`, then `pnpm --filter @codehop/web test`, `pnpm typecheck`, `pnpm lint`
Expected: all pass. Also run `pnpm test:e2e e2e/tabs.spec.ts` (shares `importTab`'s path and the tab strip).

- [ ] **Step 6: Commit**: "Open files from your computer as tabs".

---

### Task 3: Ctrl/Cmd+O and the palette entry

**Files:**

- Modify: `apps/web/src/lib/shortcuts.ts`, `apps/web/src/lib/shortcuts.test.ts`
- Modify: `apps/web/src/components/shell/RoomOverlays.tsx`
- Modify: `apps/web/src/components/palette/CommandPalette.tsx`
- Modify: `e2e/open-files.spec.ts`

**Interfaces:**

- Consumes: `pickAndOpenFiles` (Task 2).
- Produces: `Shortcut` gains `{ id: 'openFile' }`; `shortcutLabel('openFile', mac)` → `⌘O` / `Ctrl+O`.

- [ ] **Step 1: Write the failing tests**

```ts
it('opens files with Ctrl/Cmd+O on any layout', () => {
  expect(matchShortcut(key({ key: 'o', code: 'KeyO', ctrlKey: true }), false)).toEqual({
    id: 'openFile',
  })
  expect(matchShortcut(key({ key: 'o', code: 'KeyS', metaKey: true }), true)).toEqual({
    id: 'openFile',
  })
  expect(
    matchShortcut(key({ key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true }), false),
  ).toBeNull()
  expect(
    matchShortcut(key({ key: 'o', code: 'KeyO', ctrlKey: true, altKey: true }), false),
  ).toBeNull()
  expect(shortcutLabel('openFile', false)).toBe('Ctrl+O')
  expect(shortcutLabel('openFile', true)).toBe('⌘O')
})
```

E2E `the palette and Ctrl+O open the file picker`: F1, type `Open file`, Enter → a `filechooser` event fires; pick `a.ts` → tab `a.ts`. Then `ControlOrMeta+O` while the editor has focus → a `filechooser` event fires.

- [ ] **Step 2: Run to verify they fail**

Run: `pnpm --filter @codehop/web test -- shortcuts` and `pnpm test:e2e e2e/open-files.spec.ts`
Expected: FAIL (no `openFile` match; no palette item).

- [ ] **Step 3: Implement**

- `matchShortcut`: `mod && !e.shiftKey && !e.altKey && isLetter(e, 'o')` → `openFile`.
- `RoomOverlays`: `case 'openFile': setPaletteOpen(false); pickAndOpenFiles(); return` (the handler already prevents the browser's own Open).
- Palette "Tabs" group, after `New tab`, when `canCreateTab()`: item `Open file…`, keywords `['upload', 'import file', 'open file']`, icon `folder-opened`, shortcut `shortcutLabel('openFile', mac)`, runs `pickAndOpenFiles()`.

- [ ] **Step 4: Run to verify they pass**

Run: `pnpm --filter @codehop/web test -- shortcuts`, `pnpm test:e2e e2e/open-files.spec.ts`, `pnpm typecheck`, `pnpm lint`
Expected: PASS.

- [ ] **Step 5: Commit**: "Ctrl/Cmd+O and the palette open local files".

---

### Task 4: Drop files onto the editor

**Files:**

- Create: `apps/web/src/components/editor/FileDropZone.tsx`
- Modify: `apps/web/src/components/editor/EditorArea.tsx`
- Modify: `e2e/open-files.spec.ts`

**Interfaces:**

- Consumes: `openLocalFiles`, `LocalFileLike` (Tasks 1–2).
- Produces: `export function FileDropZone({ children }: { children: React.ReactNode }): JSX.Element`, wrapping the editor `<section>`'s content.

- [ ] **Step 1: Write the failing E2E test** `dropping files on the editor opens them as tabs`: Ana has one tab `a.ts` containing `keep`. Build a `DataTransfer` with `page.evaluateHandle` holding `File(['drop me'], 'dropped.txt')` and `File([new Uint8Array([0x89, 0, 1])], 'logo.png')`; dispatch `dragenter` on the Monaco `.view-lines` → `file-drop-overlay` visible with text `Drop files to open them as tabs`; dispatch `drop` there. Expect Ben sees tab `dropped.txt`; the toast says `Skipped 1: logo.png (not a text file)`; overlay gone; switching back to `a.ts`, `editorText` is exactly `keep` (Monaco inserted nothing).

- [ ] **Step 2: Run to verify it fails**

Run: `pnpm test:e2e e2e/open-files.spec.ts -g dropping`
Expected: FAIL, `file-drop-overlay` not found.

- [ ] **Step 3: Implement `FileDropZone`**

- React only to drags whose `dataTransfer.types` includes `'Files'` (text and tab drags are left alone).
- Use capture handlers (`onDragEnterCapture`, `onDragOverCapture`, `onDragLeaveCapture`, `onDropCapture`) with `preventDefault()` + `stopPropagation()` so Monaco/CodeMirror never get the file drop. Track enter/leave with a depth counter so the overlay doesn't flicker over child elements.
- Overlay: absolutely positioned over the editor, `data-testid="file-drop-overlay"`, codicon `folder-opened` and `Drop files to open them as tabs`, using the theme's focus/drop colours (`--vsc-focus` border).
- On drop: for each `dataTransfer.items` entry of kind `file`, `webkitGetAsEntry()?.isDirectory` → `{ name, size: 0, folder: true, arrayBuffer: () => Promise.resolve(new ArrayBuffer(0)) }`; otherwise `getAsFile()` (when the entry is null, as with synthetic events, use the file). Then `void openLocalFiles(list)`.

- [ ] **Step 4: Run to verify it passes, plus the full suites**

Run: `pnpm test:e2e e2e/open-files.spec.ts`, `pnpm test:e2e e2e/tabs.spec.ts`, `pnpm test`, `pnpm typecheck`, `pnpm lint`, `pnpm format:check`
Expected: all pass.

- [ ] **Step 5: Commit**: "Drop files on the editor to open them as tabs".
