import { displayNameSchema, type RoomSettings, type ServerMessage } from '@codeshare/shared'
import { toast } from 'sonner'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { EMPTY_ROOM, useRoom, type RoomError } from '@/store/room'
import { applyHostChange, removeMember, roomInfoFromView, upsertMember } from '@/store/roomModel'
import { onJoinRequest, onJoinRequestResolved, setJoinRequests } from './admin'
import {
  onChatDeleted,
  onChatEdited,
  onChatMessage,
  onRoomJoined,
  onTyping,
  resetChatState,
} from './chat/chatActions'
import { HEALTH_URL } from './config'
import { control } from './connection'
import { clearRoomSession, loadRoomSession, saveRoomSession } from './identity'
import {
  onNameChanged,
  onTabClosed,
  onTabCreated,
  onTabsJoined,
  onTabUpdated,
  resetTabs,
} from './tabs/tabActions'

/*
 * Wires the control connection to the stores. UI code calls the exported actions; they record an
 * intent and run it as soon as the server is reachable (and again after reconnects).
 */

let started = false

export function startSession(): void {
  if (started) return
  started = true
  // Wake the backend as early as possible (Render free tier sleeps).
  void fetch(HEALTH_URL, { cache: 'no-store' }).catch(() => undefined)
  control.onStatus((status) => {
    useConnection.setState({ status, since: Date.now() })
  })
  control.onMessage(handleMessage)
  control.start()
}

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

export function createRoom(settings: Partial<RoomSettings>): void {
  setJoinRequests([])
  useRoom.setState({ ...EMPTY_ROOM, intent: { kind: 'create', settings } })
  runIntent()
}

export function joinRoom(code: string): void {
  const { info, intent } = useRoom.getState()
  // Already in it, or already on the way (the intent runs on the next welcome).
  if (info?.code === code || (intent?.kind === 'join' && intent.code === code)) return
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
  setJoinRequests([])
  useRoom.setState({ ...EMPTY_ROOM, error })
  resetChatState()
  resetTabs()
}

export function clearRoomError(): void {
  useRoom.setState({ error: null })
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
    control.send({ type: 'room:create', settings: intent.settings })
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
// Server messages
// ---------------------------------------------------------------------------

function handleMessage(msg: ServerMessage): void {
  switch (msg.type) {
    case 'welcome':
      useConnection.setState({ bootId: msg.bootId })
      runIntent()
      return

    case 'room:joined': {
      const { state } = msg
      const previous = loadRoomSession(state.code)
      const hostSecret = msg.hostSecret ?? previous?.hostSecret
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
      })
      setJoinRequests(state.viewerRole === 'host' ? state.joinRequests : [])
      onRoomJoined(state)
      onTabsJoined(state)
      return
    }

    case 'room:error':
      if (msg.requestType === 'room:join' || msg.requestType === 'room:create') {
        exitRoom({ code: msg.code, message: msg.message }, { keepSession: true })
      } else if (
        msg.code !== 'invalid_message' &&
        // Deleting a message that was still pending may race with its send: nothing to report.
        !(msg.requestType === 'chat:delete' && msg.code === 'not_found')
      ) {
        toast.error(msg.message)
      }
      return

    case 'member:joined':
    case 'member:updated':
      useRoom.setState((s) => ({ members: upsertMember(s.members, msg.member) }))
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
    case 'tab:created':
      onTabCreated(msg.tab)
      return
    case 'tab:updated':
      onTabUpdated(msg.tab)
      return
    case 'tab:closed':
      onTabClosed(msg.id)
      return

    // --- ask to join (§5) ---
    case 'room:waiting':
      useRoom.setState({ waiting: true })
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
      if (view.viewerRole === 'host' && !wasHost) toast.success('You’re now the host.')
      return
    }
    case 'room:settings': {
      const { info } = useRoom.getState()
      if (info) useRoom.setState({ info: { ...info, settings: msg.settings } })
      return
    }
    case 'removed':
      exitRoom({ code: 'blocked', message: 'The host removed you from this room.' })
      return
    case 'room:ended':
      exitRoom({ code: 'ended', message: 'The host ended this room.' })
      return
  }
}
