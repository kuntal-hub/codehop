import {
  LIMITS,
  TAB_LANGUAGES,
  fileNameForTab,
  retitleForLanguage,
  tabLanguageFromFileName,
  tabLanguageFromHint,
  tabTitleSchema,
  utf8ByteLength,
  type RoomView,
  type TabLanguage,
  type TabMeta,
} from '@codehop/shared'
import { monotonicFactory } from 'ulid'
import { toast } from 'sonner'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import {
  neighbourAfterClose,
  newFileNameError,
  nextUntitled,
  uniqueTitle,
  upsertTab,
  useTabs,
  type NewFilePlace,
} from '@/store/tabs'
import { isSolo } from '@/store/workspace'
import { copyWithToast } from '../clipboard'
import { revealWhenReady } from '../editor/activeEditor'
import type { CollabManager, RejectReason } from '../collab/collab'
import { control } from '../connection'
import { loadRoomSession } from '../identity'
import type { SoloDocs } from '../solo/soloDocs'
import { SOLO_OWNER_ID } from '../solo/soloMeta'
import { openSummary, planOpenFiles, type LocalFileLike } from './openFiles'

const ulid = monotonicFactory()
/** Tabs this browser asked to create: they become active when the server confirms them. */
const pendingCreates = new Set<string>()
/** Tabs named in the name box: their editor takes the focus when it opens. */
const focusOnCreate = new Set<string>()

/*
 * The collab layer (Yjs + Hocuspocus provider) is only needed inside a room, so it is loaded on
 * first use to keep the home screen's bundle small.
 */
let collab: CollabManager | null = null
let collabLoading: Promise<CollabManager> | null = null

function loadCollab(): Promise<CollabManager> {
  collabLoading ??= import('../collab/collab').then((mod) => {
    mod.collab.onRejected = onRejected
    mod.collab.subscribe(flushFills)
    collab = mod.collab
    return mod.collab
  })
  return collabLoading
}

/*
 * The solo workspace's documents (Yjs + IndexedDB) are loaded the same way. `enterSolo` awaits
 * `loadSoloDocs`, so in solo mode `soloDocs` is always set.
 */
let soloDocs: SoloDocs | null = null
let soloDocsLoading: Promise<SoloDocs> | null = null

export function loadSoloDocs(): Promise<SoloDocs> {
  soloDocsLoading ??= import('../solo/soloDocs').then(
    (mod) => {
      soloDocs = mod.soloDocs
      return mod.soloDocs
    },
    (error: unknown) => {
      // Let a later visit try again (e.g. once back online).
      soloDocsLoading = null
      throw error
    },
  )
  return soloDocsLoading
}

function loadedSoloDocs(): SoloDocs {
  if (!soloDocs) throw new Error('The solo workspace is not loaded')
  return soloDocs
}

/** Imported tabs too large for `tab:create`: filled through the editor once synced. */
const pendingFills = new Map<string, string>()

function flushFills(): void {
  for (const [id, content] of pendingFills) {
    const doc = collab?.get(id)
    if (!doc?.synced) continue
    pendingFills.delete(id)
    if (doc.text.length === 0) doc.text.insert(0, content)
  }
}

/** Opens or closes tab documents to match the current room and tab list. */
function syncCollab(): void {
  void loadCollab().then((c) => {
    const info = useRoom.getState().info
    if (!info) return
    const token = loadRoomSession(info.code)?.sessionToken
    if (token === undefined) return
    c.sync(
      info.code,
      token,
      useTabs.getState().tabs.map((t) => t.id),
      { name: usePrefs.getState().displayName ?? '', memberId: info.you },
    )
  })
}

function memberName(memberId: string): string {
  const { members, info } = useRoom.getState()
  if (memberId === info?.you) return 'You'
  return members.find((m) => m.memberId === memberId)?.name ?? 'Someone'
}

function onRejected(tabId: string, reason: RejectReason): void {
  const tab = useTabs.getState().tabs.find((t) => t.id === tabId)
  const title = tab?.title ?? 'this tab'
  const why =
    reason === 'locked'
      ? `${tab ? memberName(tab.ownerId) : 'The owner'} locked the tab`
      : reason === 'server_full'
        ? 'the server is full right now'
        : `a tab can't be larger than ${String(LIMITS.maxTabBytes / 1024 / 1024)} MB`
  toast.warning(`Your last edits to ${title} weren't saved: ${why}.`, { id: `rejected-${tabId}` })
}

// ---------------------------------------------------------------------------
// Server events
//
// While the solo workspace is open, the tab list is the solo one (and is saved on this device):
// a room still joined in the background must not change it, so its tab events are ignored.
// ---------------------------------------------------------------------------

export function onTabsJoined(state: RoomView): void {
  if (isSolo()) return
  const { activeId } = useTabs.getState()
  // Tab ids are unique across rooms, so this keeps the active tab only on a rejoin of the same room.
  const keep = state.tabs.some((t) => t.id === activeId)
  useTabs.setState({ tabs: state.tabs, activeId: keep ? activeId : (state.tabs[0]?.id ?? null) })
  syncCollab()
}

export function onTabCreated(tab: TabMeta): void {
  if (isSolo()) return
  useTabs.setState((s) => ({
    tabs: upsertTab(s.tabs, tab),
    activeId: pendingCreates.delete(tab.id) || s.activeId === null ? tab.id : s.activeId,
  }))
  syncCollab()
  if (focusOnCreate.delete(tab.id)) revealWhenReady(tab.id, 1)
}

export function onTabUpdated(tab: TabMeta): void {
  if (isSolo()) return
  useTabs.setState((s) => ({ tabs: upsertTab(s.tabs, tab) }))
}

export function onTabClosed(id: string): void {
  if (isSolo()) return
  useTabs.setState((s) => ({
    tabs: s.tabs.filter((t) => t.id !== id),
    activeId: neighbourAfterClose(s.tabs, id, s.activeId),
  }))
  syncCollab()
}

export function resetTabs(): void {
  pendingCreates.clear()
  focusOnCreate.clear()
  pendingFills.clear()
  if (!isSolo()) useTabs.setState({ tabs: [], activeId: null, newFileIn: null })
  collab?.leave()
}

/** The page has been hidden for a long time: let the server sleep (see lifecycle). */
export function pauseCollab(): void {
  collab?.pause()
}

export function resumeCollab(): void {
  collab?.resume()
}

export function onNameChanged(name: string): void {
  collab?.setName(name)
}

// ---------------------------------------------------------------------------
// Solo: tab actions applied locally at once (no server, no confirmation to wait for)
// ---------------------------------------------------------------------------

/**
 * Adds a tab to the solo workspace and creates its stored document. It becomes the active tab when
 * `activate`, or when no tab is active (as `onTabCreated` does in a room).
 */
function addSoloTab(
  id: string,
  title: string,
  language: TabLanguage,
  content: string,
  activate: boolean,
): void {
  const tab: TabMeta = { id, title, language, ownerId: SOLO_OWNER_ID, createdAt: Date.now() }
  useTabs.setState((s) => ({
    tabs: [...s.tabs, tab],
    activeId: activate || s.activeId === null ? id : s.activeId,
  }))
  loadedSoloDocs()
    .create(id, content)
    .catch(() => {
      // Closed meanwhile (the tab, or the workspace): the user no longer has it, nothing is lost.
      if (!isSolo() || !useTabs.getState().tabs.some((t) => t.id === id)) return
      dropSoloTab(id)
      toast.error(`${title} couldn't be saved on this device, so it wasn't opened.`)
    })
}

function updateSoloTab(id: string, change: Partial<Pick<TabMeta, 'title' | 'language'>>): void {
  useTabs.setState((s) => ({ tabs: s.tabs.map((t) => (t.id === id ? { ...t, ...change } : t)) }))
}

/** The name is checked as a new file's is (there is no server to refuse it). */
function renameSoloTab(tab: TabMeta, title: string, inferred: TabLanguage | undefined): void {
  const others = useTabs.getState().tabs.filter((t) => t.id !== tab.id)
  const error = newFileNameError(title, others)
  if (error !== null) {
    toast.error(error)
    return
  }
  updateSoloTab(tab.id, { title, ...(inferred ? { language: inferred } : {}) })
}

/** Takes a tab out of the list (the next one becomes active, as when a room tab closes). */
function dropSoloTab(id: string): void {
  useTabs.setState((s) => ({
    tabs: s.tabs.filter((t) => t.id !== id),
    activeId: neighbourAfterClose(s.tabs, id, s.activeId),
  }))
}

/** Closes a tab and deletes its stored document. */
function closeSoloTab(tab: TabMeta): void {
  dropSoloTab(tab.id)
  loadedSoloDocs()
    .remove(tab.id)
    .catch(() => {
      toast.error(`${tab.title} was closed, but its content couldn't be deleted from this device.`)
    })
}

// ---------------------------------------------------------------------------
// User actions
// ---------------------------------------------------------------------------

const OFFLINE_MESSAGE = "You're offline. Try again once you're reconnected."

function sendWhenConnected(send: () => void): boolean {
  if (useConnection.getState().status !== 'connected') {
    toast.error(OFFLINE_MESSAGE)
    return false
  }
  send()
  return true
}

/** What the limit toast says: a room is shared, solo is yours alone. */
function tabLimitMessage(): string {
  return `${isSolo() ? 'You' : 'A room'} can have at most ${String(LIMITS.maxTabs)} tabs.`
}

export function canCreateTab(): boolean {
  return useTabs.getState().tabs.length < LIMITS.maxTabs
}

/** Asks the server for a new tab; returns its id, or null if it wasn't sent. */
export function createTab(
  opts: { title?: string; language?: TabLanguage; content?: string } = {},
): string | null {
  const { tabs } = useTabs.getState()
  if (!canCreateTab()) {
    toast.error(tabLimitMessage())
    return null
  }
  const title = opts.title ?? nextUntitled(tabs)
  const language = opts.language ?? tabLanguageFromFileName(title) ?? 'plaintext'
  const id = ulid()
  if (isSolo()) {
    addSoloTab(id, title, language, opts.content ?? '', true)
    return id
  }
  const sent = sendWhenConnected(() => {
    pendingCreates.add(id)
    control.send({
      type: 'tab:create',
      id,
      title,
      language,
      ...(opts.content !== undefined ? { content: opts.content } : {}),
    })
  })
  return sent ? id : null
}

/**
 * A tab from an imported export. Content up to 100 KB goes with `tab:create`; larger content (up
 * to 1 MB) is typed into the tab's document once it is synced.
 */
export function importTab(title: string, language: TabLanguage, content: string): void {
  // Filling a room just created: never the solo workspace (Share leaves it before this runs).
  if (isSolo()) return
  const parsed = tabTitleSchema.safeParse(title)
  const safeTitle = parsed.success ? parsed.data : nextUntitled(useTabs.getState().tabs)
  sendTabCreate(ulid(), safeTitle, language, content)
}

/**
 * `tab:create` with its content inline up to 100 KB, or filled in once synced (up to 1 MB). With
 * `activate`, the tab becomes active once created. In solo the tab is added locally at once.
 */
function sendTabCreate(
  id: string,
  title: string,
  language: TabLanguage,
  content: string,
  activate = false,
): void {
  if (isSolo()) {
    addSoloTab(id, title, language, content, activate)
    return
  }
  if (activate) pendingCreates.add(id)
  const inline = utf8ByteLength(content) <= LIMITS.maxMessageBytes
  if (!inline) pendingFills.set(id, content)
  control.send({
    type: 'tab:create',
    id,
    title,
    language,
    ...(inline && content !== '' ? { content } : {}),
  })
}

/**
 * Opens files from the user's computer as tabs (picked or dropped). Files that can't be opened
 * are listed in the toast with the reason; the first opened file becomes the active tab.
 */
export async function openLocalFiles(files: readonly LocalFileLike[]): Promise<void> {
  if (files.length === 0) return
  if (!isSolo() && useConnection.getState().status !== 'connected') {
    toast.error(OFFLINE_MESSAGE)
    return
  }
  const plan = await planOpenFiles(files, useTabs.getState().tabs)
  plan.open.forEach((tab, i) => {
    sendTabCreate(ulid(), tab.title, tab.language, tab.content, i === 0)
  })
  const summary = openSummary(plan)
  const options = summary.description !== undefined ? { description: summary.description } : {}
  if (summary.ok) toast.success(summary.message, options)
  else toast.error(summary.message, options)
}

/** Opens the browser's file picker (several files at once) and opens the picked files as tabs. */
export function pickAndOpenFiles(): void {
  if (!canCreateTab()) {
    toast.error(tabLimitMessage())
    return
  }
  if (!isSolo() && useConnection.getState().status !== 'connected') {
    toast.error(OFFLINE_MESSAGE)
    return
  }
  const input = document.createElement('input')
  input.type = 'file'
  input.multiple = true
  input.hidden = true
  input.addEventListener('change', () => {
    void openLocalFiles([...(input.files ?? [])])
    input.remove()
  })
  input.addEventListener('cancel', () => {
    input.remove()
  })
  document.body.append(input)
  input.click()
}

/** "Open as new tab" on a chat message: its first code block, or the whole text. */
export function openMessageAsTab(text: string, authorName: string): void {
  const block = /``([^\n`]*)\n([\s\S]*?)\n?``/.exec(text)
  const hint = block?.[1]?.trim().split(/\s+/)[0]
  const language = (block ? tabLanguageFromHint(hint) : 'markdown') ?? 'plaintext'
  const content = block?.[2] ?? text
  const base = authorName.replace(/[^\p{L}\p{N}_-]+/gu, '-').replace(/^-+|-+$/g, '') || 'snippet'
  createTab({
    title: uniqueTitle(useTabs.getState().tabs, `${base}-snippet`, TAB_LANGUAGES[language].ext),
    language,
    content,
  })
}

export function setActiveTab(id: string): void {
  useTabs.setState({ activeId: id })
}

export function renameTab(tab: TabMeta, title: string): void {
  const trimmed = title.trim()
  if (trimmed === '' || trimmed === tab.title) return
  // Renaming to `x.py` also switches the language, like VS Code does.
  const inferred = tabLanguageFromFileName(trimmed)
  if (isSolo()) {
    renameSoloTab(tab, trimmed, inferred)
    return
  }
  sendWhenConnected(() => {
    control.send({
      type: 'tab:update-meta',
      id: tab.id,
      title: trimmed.slice(0, LIMITS.maxTabTitleLength),
      ...(inferred && inferred !== tab.language ? { language: inferred } : {}),
    })
  })
}

/** Picking a language also changes the file extension (`index.js` → TypeScript → `index.ts`). */
export function setTabLanguage(tab: TabMeta, language: TabLanguage): void {
  if (language === tab.language) return
  const title = retitleForLanguage(tab.title, language, LIMITS.maxTabTitleLength)
  if (isSolo()) {
    updateSoloTab(tab.id, { language, title })
    return
  }
  sendWhenConnected(() => {
    control.send({
      type: 'tab:update-meta',
      id: tab.id,
      language,
      ...(title !== tab.title ? { title } : {}),
    })
  })
}

/** Opens the "new file" name box, in the explorer's tab list or at the end of the tab strip. */
export function startNewFile(where: NewFilePlace = 'tabs'): void {
  if (!canCreateTab()) {
    toast.error(tabLimitMessage())
    return
  }
  useTabs.setState({ newFileIn: where })
}

export function cancelNewFile(): void {
  useTabs.setState({ newFileIn: null })
}

/**
 * Creates a tab from the name box; the language comes from the extension. As in VS Code, the new
 * file's editor takes the focus once it opens.
 */
export function createNamedTab(name: string): boolean {
  if (newFileNameError(name, useTabs.getState().tabs) !== null) return false
  const id = createTab({ title: name.trim() })
  if (id === null) return true
  // A solo tab exists at once; a room tab once the server confirms it (onTabCreated).
  if (isSolo()) revealWhenReady(id, 1)
  else focusOnCreate.add(id)
  return true
}

export function closeTab(tab: TabMeta): void {
  if (isSolo()) {
    closeSoloTab(tab)
    return
  }
  sendWhenConnected(() => {
    control.send({ type: 'tab:close', id: tab.id })
  })
}

/** Locks exist only in rooms. */
export function setTabLocked(tab: TabMeta, locked: boolean): void {
  if (isSolo()) return
  sendWhenConnected(() => {
    control.send({ type: locked ? 'tab:lock' : 'tab:unlock', id: tab.id })
  })
}

export function setAllMyTabsLocked(locked: boolean): void {
  if (isSolo()) return
  sendWhenConnected(() => {
    control.send({ type: locked ? 'tab:lock-all' : 'tab:unlock-all' })
  })
}

export function tabText(tabId: string): string {
  const docs = isSolo() ? soloDocs : collab
  return docs?.get(tabId)?.text.toString() ?? ''
}

export function copyTab(tab: TabMeta): void {
  void copyWithToast(tabText(tab.id), `Copied ${tab.title}`)
}

export function downloadTab(tab: TabMeta): void {
  const blob = new Blob([tabText(tab.id)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileNameForTab(tab.title, tab.language)
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 1000)
}
