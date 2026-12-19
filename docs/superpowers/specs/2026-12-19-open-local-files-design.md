# Open files from your computer (design)

Date: 2026-12-19. Approved by the user in conversation. First of three features, in this order:
**1. open local files**, 2. offline solo mode (work kept on the device), 3. files in chat
(browser to browser, nothing stored on the server). This document covers 1 only.

## Intent

Today a tab can only start empty (New File) or from a chat message. People who already have code
on their machine must copy and paste it. Let them open their files directly.

## Goals

- Open one or several local files as tabs, from a file picker or by dragging them onto the editor.
- Each file becomes a tab named after the file, with the language taken from its extension.
- Works in a room now; the same entry points will work in solo mode (feature 2) later.

## Non-goals

- Folders, folder upload, or keeping a link to the file on disk (no "save back"). Download and
  export already exist for getting files out.
- Binary files (images, archives, PDFs).
- Any server change: the existing `tab:create` + fill path already carries up to 1 MB per tab.

## Anti-goals

- Silently dropping files. Every skipped file is named in a toast with the reason.
- Changing the file's contents beyond line endings and a leading BOM.

## Constraints (from the existing app)

- At most 10 tabs per room (`LIMITS.maxTabs`), at most 1 MB per tab (`LIMITS.maxTabBytes`).
- Tab titles: at most 80 characters, no `/` or `\`, unique case-insensitively (`newFileNameError`).
- `tab:create` carries up to 100 KB inline; larger content is typed into the synced document
  afterwards (`importTab` + `pendingFills` in `lib/tabs/tabActions.ts`).
- In a room, creating tabs needs the server connection (existing "You're offline" toast).

## Approaches

1. **Reuse the import path on the client (chosen).** Read files in the browser, validate, then
   create tabs through the same code `importTab` uses (inline up to 100 KB, fill afterwards up to
   1 MB). No protocol or server change; large files already work this way for exports.
2. Raise `tab:create`'s inline limit to 1 MB. Simpler client, but one 1 MB control frame per file
   and a server/protocol change for no user-visible gain.
3. Stream file contents in chunks over the control socket. Needed only for files bigger than a
   tab may be, which are refused anyway.

## Behaviour

**Entry points** (all open the browser's multi-file picker):

- Explorer header: an "Open File…" button next to New File.
- Tab strip: an "Open file" button next to `+`.
- Empty editor ("No open tabs"): an "Open file" button under "New tab".
- Command palette: "File: Open File…", shortcut Ctrl/Cmd+O (the browser's own Open is prevented
  while in a room).
- Drag and drop onto the editor area: a drop overlay "Drop files to open them as tabs". Dropped
  folders are skipped with a reason.

**Rules, per file, in the order picked:**

- Larger than 1 MB → skipped ("larger than 1 MB").
- Not text → skipped ("not a text file"). Text = decodes as UTF-8 (strict) and has no NUL byte.
- No free tab slot left → skipped ("the room already has 10 tabs").
- Content: a leading BOM is removed and CRLF/CR become LF (the editors work in LF).
- Title: the file name. Too long → shortened, keeping the extension. Characters a title can't hold
  are replaced. Name already taken (by a tab or an earlier file in the same batch) →
  `name-2.ext`, `name-3.ext`… (the existing `uniqueTitle` style).
- Language from the file name (`tabLanguageFromFileName`), else plain text.

**Result:** the first opened file becomes the active tab. One toast sums up: "Opened 3 files",
plus "Skipped 2: big.log (larger than 1 MB), logo.png (not a text file)". When nothing could be
opened, an error toast with the reasons. Not connected → the existing offline toast, nothing read.

## Left to the builder

- Where the pure rules live (a small tested module, e.g. `lib/tabs/openFiles.ts`) and how the
  picker input is shared between the entry points.
- Icons (codicons) and exact tooltip wording, following the surrounding UI.
- Tests: unit tests for the rules (size, binary detection, line endings, titles, slots); an E2E
  test that opens files through the picker and by drop, including a skipped file.
