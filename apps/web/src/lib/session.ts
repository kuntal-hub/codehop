import {
  displayNameSchema,
  importedMessageSchema,
  type ImportedMessage,
  type RoomExport,
  type RoomSettings,
  type ServerMessage,
} from '@codehop/shared'
import { toast } from 'sonner'
import { useChat } from '@/store/chat'
import { inRestoreWindow, useConnection } from '@/store/connection'
import { resetSentInvites } from '@/store/invites'
import { rememberMeetings } from '@/store/people'
import { meetingsInRoom } from '@/store/peopleModel'
import { usePrefs } from '@/store/prefs'
import { EMPTY_ROOM, useRoom, type RoomError } from '@/store/room'
import { applyFileStatus } from '@/store/chatModel'
import { applyHostChange, removeMember, roomInfoFromView, upsertMember } from '@/store/roomModel'
import { useTabs } from '@/store/tabs'
import { requestNavigation } from '@/store/ui'
import { onJoinRequest, onJoinRequestResolved, setJoinRequests } from './admin'
import {
  onChatDeleted,
  onChatEdited,
  onChatMessage,
  onRoomJoined,
  onTyping,
  resetChatState,
  watchClearedChat,
} from './chat/chatActions'
import { onReceipt } from './chat/receipts'
import { forgetChatModeExit } from './chatMode'
import { HEALTH_URL } from './config'
import { canExportNow, collectExport } from './export/exportRoom'
import { control } from './connection'
import {
  abortTransfers,
  fileRequestRefused,
  fileUnavailable,
  heldFileIds,
  onFileCancel,
  onFileDone,
  onFileRequest,
  onFileSignal,
  onRelayTicket,
  releaseAllFiles,
} from './files/transfers'
import { clearRoomSession, loadRoomSession, saveRoomSession } from './identity'
import { startLifecycle } from './lifecycle'
import { noteRoomJoined, notifyRoomGone } from './notifications/events'
import { notify } from './notifications/notify'
import {
  onInviteCancelled,
  onInviteReceived,
  onInviteStatus,
  onPendingJoinFailed,
  suggestInvites,
  takePendingJoin,
} from './invites'
import { onPresenceUpdate, startPresence, syncPresence } from './presence'
import { batchBySize, buildSnapshot, chatBatches } from './restore'
import {
  onNameChanged,
  onTabClosed,
  onTabCreated,
  onTabsJoined,
  importTab,
  onTabUpdated,
  resetTabs,
} from './tabs/tabActions'

/*
 * Wires the control connection to the stores. UI code calls the exported actions; they record an
 * intent and run it as soon as the server is reachable (and again after reconnects).
 */

/** How often to try a room the restarted server doesn't know yet, while it may be restored. */
const RESTORE_RETRY_MS = 3000

/** Undoes what `startSession` set up, while the session is running. */
let stopRunning: (() => void)[] | null = null
/** Whether the session ran before (it is started again after solo stopped it). */
let ranBefore = false
/** A `room:restore` for this room is in flight (sent again if the socket drops meanwhile). */
let restoringCode: string | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null
/** An export to load into the room being created (§10). */
let pendingImport: { data: RoomExport; includeChat: boolean } | null = null

/**
 * Starts talking to the server: the wake-up fetch, the control socket (reconnecting on its own),
 * presence and the lifecycle heartbeat. Does nothing while the session is running; starts it
 * again after `stopSession`.
 */
export function startSession(): void {
  if (stopRunning) return
  // Back from solo: the server may have gone to sleep meanwhile, so count the wake-up from now.
  if (ranBefore) useConnection.setState({ offlineSince: Date.now() })
  ranBefore = true
  // Wake the backend as early as possible (Render free tier sleeps).
  void fetch(HEALTH_URL, { cache: 'no-store' }).catch(() => undefined)
  stopRunning = [
    control.onStatus((status) => {
      // The server forgets a connection's file transfers when it drops.
      if (status !== 'connected') abortTransfers()
      const now = Date.now()
      useConnection.setState((s) => ({
        status,
        since: now,
        offlineSince: status === 'connected' ? null : (s.offlineSince ?? now),
      }))
    }),
    control.onMessage(handleMessage),
    startPresence(),
    watchClearedChat(),
  ]
  control.start()
  stopRunning.push(startLifecycle())
}

/**
 * Stops talking to the server (solo contacts it in no way): closes the control socket without
 * reconnecting, and stops presence and the heartbeat, so this user shows as offline to their
 * people and the server may sleep. `startSession` starts it again. Leave any room first: a room
 * needs the session.
 */
export function stopSession(): void {
  const running = stopRunning
  if (!running) return
  stopRunning = null
  resetFlow()
  // Still listening: the stores hear that the socket is gone (status, presence cleared).
  control.stop()
  for (const stop of running) stop()
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export function createRoom(
  settings: Partial<RoomSettings>,
  fromImport?: { data: RoomExport; includeChat: boolean },
): void {
  resetFlow()
  pendingImport = fromImport ?? null
  setJoinRequests([])
  useRoom.setState({ ...EMPTY_ROOM, intent: { kind: 'create', settings } })
  runIntent()
}

/** Fills a room just created from an export with its tabs and, optionally, its chat. */
function runImport(job: { data: RoomExport; includeChat: boolean }): void {
  for (const tab of job.data.tabs) importTab(tab.title, tab.language, tab.content)
  if (!job.includeChat) return
  const messages: ImportedMessage[] = []
  for (const m of job.data.messages) {
    if (m.system === true) continue
    const parsed = importedMessageSchema.safeParse({
      id: m.id,
      authorName: m.authorName.trim() || 'Someone',
      text: m.text,
      createdAt: m.createdAt,
      ...(m.editedAt !== undefined ? { editedAt: m.editedAt } : {}),
      ...(m.replyTo !== undefined ? { replyTo: m.replyTo } : {}),
    })
    if (parsed.success) messages.push(parsed.data)
  }
  for (const batch of batchBySize(messages)) {
    control.send({ type: 'room:import:chat', messages: batch })
  }
}

export function joinRoom(code: string): void {
  const { info, intent } = useRoom.getState()
  // Already in it, or already on the way (the intent runs on the next welcome).
  if (info?.code === code || (intent?.kind === 'join' && intent.code === code)) return
  resetFlow()
  setJoinRequests([])
  useRoom.setState({ ...EMPTY_ROOM, intent: { kind: 'join', code } })
  runIntent()
}

/** Leaves the room, or gives up waiting for the host (the server treats both the same). */
export function leaveRoom(): void {
  control.send({ type: 'room:leave' })
  exitRoom(null)
}

/**
 * Drops everything local about the current room and shows `error` (if any). A failed join keeps
 * the saved session: the room may just be full for now.
 */
function exitRoom(error: RoomError | null, opts: { keepSession?: boolean } = {}): void {
  const { info, intent } = useRoom.getState()
  const code = info?.code ?? (intent?.kind === 'join' ? intent.code : undefined)
  if (code !== undefined && opts.keepSession !== true) clearRoomSession(code)
  resetFlow()
  setJoinRequests([])
  abortTransfers()
  releaseAllFiles()
  useRoom.setState({ ...EMPTY_ROOM, error })
  forgetChatModeExit()
  resetChatState()
  resetTabs()
  resetSentInvites()
}

function resetFlow(): void {
  restoringCode = null
  pendingImport = null
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = null
}

export function clearRoomError(): void {
  useRoom.setState({ error: null, endedExport: null })
}

export function renameMe(name: string): void {
  usePrefs.getState().setDisplayName(name)
  control.send({ type: 'me:rename', name: name.trim() })
  onNameChanged(name.trim())
}

/**
 * Saves a typed-but-unsaved name before an action. Returns false if there is still no valid name.
 */
export function ensureName(draft: string): boolean {
  const current = usePrefs.getState().displayName
  const parsed = displayNameSchema.safeParse(draft)
  if (parsed.success) {
    if (parsed.data !== current) renameMe(parsed.data)
    return true
  }
  return current !== null
}

function runIntent(): void {
  const { intent } = useRoom.getState()
  if (!intent || !control.isReady) return
  if (intent.kind === 'create') {
    control.send({
      type: 'room:create',
      settings: intent.settings,
      ...(pendingImport ? { fromImport: true as const } : {}),
    })
  } else {
    const saved = loadRoomSession(intent.code)
    control.send({
      type: 'room:join',
      code: intent.code,
      ...(saved ? { sessionToken: saved.sessionToken } : {}),
    })
  }
}

// ---------------------------------------------------------------------------
// Restore after a server restart (§9)
// ---------------------------------------------------------------------------

/** Sends what we know about the room, so the restarted server can rebuild it. */
function restoreRoom(): void {
  const { info, members, blocked } = useRoom.getState()
  if (!info) return
  const snapshot = buildSnapshot({
    info,
    members,
    tabs: useTabs.getState().tabs,
    hostSecret: loadRoomSession(info.code)?.hostSecret,
    blocked,
    now: Date.now(),
  })
  restoringCode = info.code
  control.send({ type: 'room:restore', code: info.code, snapshot })
}

/** Our chat history goes back once we are in the room again (the server merges it). */
function sendRestoredChat(code: string): void {
  for (const batch of chatBatches(useChat.getState().messages)) {
    control.send({ type: 'room:restore:chat', code, ...batch })
  }
}

/**
 * A room the server doesn't know may just not be restored yet: a member who still has it open
 * will bring it back within the restore window. Pages without a copy (refreshed, or still
 * waiting for the host) keep trying until then.
 */
function shouldWaitForRestore(code: string): boolean {
  const { waiting, reconnecting } = useRoom.getState()
  const known = loadRoomSession(code) !== null || waiting || reconnecting
  return known && inRestoreWindow()
}

function retryLater(): void {
  useRoom.setState({ reconnecting: true, waiting: false })
  if (retryTimer) clearTimeout(retryTimer)
  retryTimer = setTimeout(() => {
    retryTimer = null
    runIntent()
  }, RESTORE_RETRY_MS)
}

/** Remembers the host (as a member) or the members (as the host) of the current room. */
function notePeople(): void {
  const { info, members } = useRoom.getState()
  if (!info) return
  rememberMeetings(meetingsInRoom(info, members, useConnection.getState().publicId))
}

// ---------------------------------------------------------------------------
// Server messages
// ---------------------------------------------------------------------------

function handleMessage(msg: ServerMessage): void {
  switch (msg.type) {
    case 'welcome': {
      const previousBoot = useConnection.getState().bootId
      useConnection.setState({
        bootId: msg.bootId,
        uptimeSec: msg.uptimeSec,
        uptimeAt: Date.now(),
        restoreWindowSec: msg.restoreWindowSec,
        publicId: msg.publicId,
      })
      syncPresence(true)
      const { info } = useRoom.getState()
      const restarted = previousBoot !== null && previousBoot !== msg.bootId
      if (info && (restarted || restoringCode === info.code)) {
        restoreRoom()
        return
      }
      runIntent()
      return
    }

    case 'room:joined': {
      const { state } = msg
      const before = useRoom.getState()
      const created = before.intent?.kind === 'create'
      const sameRoom = before.info?.code === state.code
      if (!sameRoom) {
        resetSentInvites()
        // Files shared in another room can't be downloaded here.
        releaseAllFiles()
      }
      const restoring = restoringCode === state.code
      const importJob = pendingImport
      resetFlow()
      noteRoomJoined()
      const previous = loadRoomSession(state.code)
      const hostSecret =
        msg.hostSecret ?? (state.viewerRole === 'host' ? previous?.hostSecret : undefined)
      saveRoomSession(state.code, {
        sessionToken: msg.sessionToken,
        ...(hostSecret !== undefined ? { hostSecret } : {}),
      })
      useRoom.setState({
        intent: { kind: 'join', code: state.code },
        info: roomInfoFromView(state),
        members: state.members,
        error: null,
        waiting: false,
        reconnecting: false,
        blocked: state.viewerRole === 'host' ? state.blocked : null,
      })
      setJoinRequests(state.viewerRole === 'host' ? state.joinRequests : [])
      notePeople()
      onRoomJoined(state, restoring)
      onTabsJoined(state)
      if (restoring) sendRestoredChat(state.code)
      // Back in the room with files still open on this page: they are downloadable again. After
      // a restore this comes last: the server only knows the file messages once the batches
      // above have arrived (the control socket keeps order), and a claim finds nothing before.
      const held = heldFileIds()
      if (sameRoom && held.length > 0) control.send({ type: 'chat:file-claim', ids: held })
      if (importJob) runImport(importJob)
      if (takePendingJoin()) requestNavigation(`/room/${state.code}`)
      if (created) suggestInvites()
      return
    }

    case 'room:error':
      if (msg.requestType === 'invite:accept' || msg.requestType === 'room:join-person') {
        onPendingJoinFailed()
      }
      // Shown on the file's card, not as a toast (see below).
      if (msg.requestType === 'file:request') fileRequestRefused()
      if (msg.requestType === 'room:restore') {
        restoringCode = null
        exitRoom(
          msg.code === 'not_found'
            ? {
                code: 'not_found',
                message: 'The server restarted, and this room couldn’t be brought back.',
              }
            : { code: msg.code, message: msg.message },
        )
      } else if (msg.requestType === 'room:join' || msg.requestType === 'room:create') {
        const { intent } = useRoom.getState()
        if (
          msg.code === 'not_found' &&
          intent?.kind === 'join' &&
          shouldWaitForRestore(intent.code)
        ) {
          retryLater()
          return
        }
        exitRoom({ code: msg.code, message: msg.message }, { keepSession: true })
      } else if (
        msg.code !== 'invalid_message' &&
        // The room may already be fully restored: our history is not needed then.
        msg.requestType !== 'room:restore:chat' &&
        // A transfer may end on the other side while this one still talks about it.
        msg.requestType?.startsWith('file:') !== true &&
        // Deleting a message that was still pending may race with its send: nothing to report.
        !(msg.requestType === 'chat:delete' && msg.code === 'not_found')
      ) {
        toast.error(msg.message)
      }
      return

    case 'member:joined':
    case 'member:updated':
      useRoom.setState((s) => ({ members: upsertMember(s.members, msg.member) }))
      notePeople()
      return

    case 'member:left':
      useRoom.setState((s) => ({ members: removeMember(s.members, msg.memberId) }))
      return

    case 'chat:message':
      onChatMessage(msg.message)
      return
    case 'chat:edited':
      onChatEdited(msg.message)
      return
    case 'chat:deleted':
      onChatDeleted(msg.id)
      return
    case 'chat:typing':
      onTyping(msg.memberId)
      return
    case 'chat:receipt':
      onReceipt(msg.receipt)
      return
    case 'chat:file-status':
      useChat.setState((s) => ({ messages: applyFileStatus(s.messages, msg.id, msg.available) }))
      if (!msg.available) fileUnavailable(msg.id)
      return
    case 'file:request':
      onFileRequest(msg)
      return
    case 'file:signal':
      onFileSignal(msg)
      return
    case 'file:cancel':
      onFileCancel(msg)
      return
    case 'file:done':
      onFileDone(msg)
      return
    case 'file:relay-ticket':
      onRelayTicket(msg)
      return
    case 'tab:created':
      onTabCreated(msg.tab)
      return
    case 'tab:updated':
      onTabUpdated(msg.tab)
      return
    case 'tab:closed':
      onTabClosed(msg.id)
      return
    case 'presence:update':
      onPresenceUpdate(msg.people)
      return
    case 'invite:received':
      onInviteReceived(msg)
      return
    case 'invite:cancelled':
      onInviteCancelled(msg.inviteId)
      return
    case 'invite:status':
      onInviteStatus(msg)
      return

    // --- ask to join (§5) ---
    case 'room:waiting':
      if (takePendingJoin()) {
        // Joining one of our people's room: now we know its code. Record it as the intent, so
        // the room page doesn't ask again and a reconnect asks for this room.
        // The server already took us out of any room we were in.
        if (useRoom.getState().info) {
          setJoinRequests([])
          abortTransfers()
          releaseAllFiles()
          resetChatState()
          resetTabs()
          resetSentInvites()
        }
        useRoom.setState({ ...EMPTY_ROOM, intent: { kind: 'join', code: msg.code } })
        requestNavigation(`/room/${msg.code}`)
      }
      useRoom.setState({ waiting: true, reconnecting: false })
      return
    case 'room:denied':
      exitRoom({
        code: msg.reason,
        message:
          msg.reason === 'denied'
            ? 'The host declined your request.'
            : 'The host didn’t answer in time.',
      })
      return
    case 'join:request':
      onJoinRequest(msg.request)
      return
    case 'join:request:resolved':
      onJoinRequestResolved(msg.requestId)
      return

    // --- host admin (§6) ---
    case 'host:changed': {
      const { info } = useRoom.getState()
      if (!info) return
      const wasHost = info.viewerRole === 'host'
      const { view } = msg
      useRoom.setState({
        info: applyHostChange(info, msg.hostMemberId, view),
        members: view.members,
        blocked: view.viewerRole === 'host' ? view.blocked : null,
      })
      const saved = loadRoomSession(info.code)
      if (saved) {
        // Only the current host keeps a host secret.
        saveRoomSession(info.code, {
          sessionToken: saved.sessionToken,
          ...(view.viewerRole === 'host' ? { hostSecret: view.hostSecret } : {}),
        })
      }
      setJoinRequests(view.viewerRole === 'host' ? view.joinRequests : [])
      notePeople()
      if (view.viewerRole === 'host' && !wasHost)
        notify({ kind: 'host', title: 'You’re now the host.' })
      return
    }
    case 'room:settings': {
      const { info } = useRoom.getState()
      if (info) useRoom.setState({ info: { ...info, settings: msg.settings } })
      return
    }
    case 'room:blocklist':
      useRoom.setState({ blocked: msg.blocked })
      return
    case 'removed':
      exitRoom({ code: 'blocked', message: 'The host removed you from this room.' })
      notifyRoomGone('The host removed you from this room.')
      return
    case 'room:ended': {
      // Keep a copy for the ended screen's export, if this user may export (§6).
      const kept = canExportNow() ? collectExport() : null
      exitRoom({ code: 'ended', message: 'The host ended this room.' })
      notifyRoomGone('The host ended this room.')
      useRoom.setState({ endedExport: kept })
      return
    }
  }
}
