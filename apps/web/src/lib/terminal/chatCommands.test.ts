import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import type { ChatEntry } from '@/store/chatModel'
import { useRoom } from '@/store/room'
import type { RoomInfo } from '@/store/roomModel'
import { addSession, setReplyPins, useTerminal } from '@/store/terminal'
import { replyNumbers } from '@/lib/chat/replyNumbers'
import { onRoomJoined, resetChatState } from '@/lib/chat/chatActions'
import { answerQuestion, interrupt, runLine, sendLiveInput } from './runner'
import { outputText } from './sessions'

// The connection layer reads `window` when it loads (the tests run in node).
vi.mock('@/lib/config', () => ({
  SERVER_URL: 'http://test',
  HEALTH_URL: 'http://test/health',
  CONTROL_URL: 'ws://test/control',
  COLLAB_URL: 'ws://test/collab',
  roomLink: (code: string) => `http://test/r/${code}`,
}))

const saved = new Map<string, string>()
vi.stubGlobal('localStorage', {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => saved.set(k, v),
  removeItem: (k: string) => saved.delete(k),
})

const YOU = 'you'
const CODE = 'ABC234'

function msg(id: string, text: string, over: Partial<ChatEntry> = {}): ChatEntry {
  return {
    id,
    authorId: 'ben',
    authorName: 'Ben',
    text,
    createdAt: Number(id.slice(1)) * 1000,
    version: 1,
    ...over,
  }
}

/** m1 (oldest) … m4 (newest). */
const four = () => [
  msg('m1', 'Hello'),
  msg('m2', 'How are you?'),
  msg('m3', 'Fine'),
  msg('m4', 'What about you?'),
]

function join(messages: ChatEntry[]): void {
  onRoomJoined({ code: CODE, messages, tombstones: [] } as unknown as Parameters<
    typeof onRoomJoined
  >[0])
}

let term = ''
const run = (line: string) => runLine(term, line, () => undefined)
const last = () => useChat.getState().messages.at(-1)
const tick = () => new Promise((r) => setTimeout(r, 0))

beforeEach(() => {
  saved.clear()
  resetChatState()
  useTerminal.setState({ sessions: {}, groups: [], activeId: null, replyPins: {} })
  term = addSession() ?? ''
  useRoom.setState({
    info: { code: CODE, you: YOU, viewerRole: 'member' } as RoomInfo,
    members: [],
  })
  join(four())
})

describe('say', () => {
  it('sends apostrophes and quotes as typed', async () => {
    await run(`say I'm "here`)
    expect(last()).toMatchObject({ text: `I'm "here`, authorId: YOU })
  })

  it('does not take over the reply being written in the chat panel', async () => {
    useChat.setState({ replyingTo: 'm2' })
    await run('say hi')
    expect(last()).not.toHaveProperty('replyTo')
    expect(useChat.getState().replyingTo).toBe('m2')
  })
})

describe('reply', () => {
  it('counts back from the newest message', async () => {
    await run("reply 1 I'm doing well, thanks for asking!")
    expect(last()).toMatchObject({ replyTo: 'm4', text: "I'm doing well, thanks for asking!" })
    // The reply itself is still pending, so it has no number yet.
    await run('reply 2 great')
    expect(last()).toMatchObject({ replyTo: 'm3', text: 'great' })
  })

  it('skips deleted messages and announcements', async () => {
    join([
      ...four(),
      msg('m5', '', { deleted: true }),
      msg('m6', 'Ben is now the host.', { system: true }),
    ])
    await run('reply 1 ok')
    expect(last()?.replyTo).toBe('m4')
  })

  it('uses the numbers the user saw when they started typing', async () => {
    const { messages, clearedAt } = useChat.getState()
    setReplyPins(term, replyNumbers(messages, clearedAt))
    useChat.setState({ messages: [...messages, msg('m5', 'just arrived')] })
    await run('reply 1 to the one I saw')
    expect(last()?.replyTo).toBe('m4')
  })

  it('refuses a number that is not there, and a missing message', async () => {
    for (const line of ['reply 5 hi', 'reply 0 hi', 'reply 1', 'reply hello there']) {
      await run(line)
    }
    expect(useChat.getState().messages).toHaveLength(4)
    expect(outputText(term)).toContain('no message 5: they go from 1 (newest) to 4')
    expect(outputText(term)).toContain('missing <message>')
  })
})

describe('clear chat', () => {
  it('hides the history only after a yes, and keeps it for restoring the room', async () => {
    await run('chat log')
    expect(outputText(term)).toContain('What about you?')

    const refused = run('clear chat')
    await tick()
    answerQuestion(term, 'n')
    await refused
    expect(useChat.getState().clearedAt).toBeNull()

    const accepted = run('clear chat')
    await tick()
    // Arrives while the question waits: not cleared.
    useChat.setState((s) => ({ messages: [...s.messages, msg('m5', 'late one')] }))
    answerQuestion(term, 'y')
    await accepted
    expect(outputText(term)).not.toContain('What about you?')
    await run('chat log')
    expect(outputText(term)).toContain('  1 [')
    expect(outputText(term)).toContain('Ben: late one')
    expect(useChat.getState().messages).toHaveLength(5)
  })

  it('stays cleared after reconnecting', async () => {
    await run('chat clear --yes')
    join([...four(), msg('m5', 'new')])
    await run('reply 2 hi')
    expect(outputText(term)).toContain('there is only message 1')
  })
})

describe('chat tail', () => {
  it('sends what is typed and shows what arrives, until Ctrl+C', async () => {
    const tail = run('chat tail')
    expect(useTerminal.getState().sessions[term]?.live).toBe(true)
    sendLiveInput(term, "it's live")
    expect(last()).toMatchObject({ text: "it's live" })
    sendLiveInput(term, '/reply 1 and a reply')
    expect(last()).toMatchObject({ text: 'and a reply', replyTo: 'm4' })
    const sent = useChat.getState().messages.length
    sendLiveInput(term, '/typo hello')
    await tick()
    expect(useChat.getState().messages).toHaveLength(sent)
    expect(outputText(term)).toContain('unknown command /typo')

    useChat.setState((s) => ({ messages: [msg('m9', 'from Ben'), ...s.messages] }))
    expect(outputText(term)).toContain('Ben: from Ben')

    interrupt(term)
    await tail
    expect(useTerminal.getState().sessions[term]).toMatchObject({ live: false, busy: false })
    sendLiveInput(term, 'too late')
    expect(last()?.text).not.toBe('too late')
  })

  it('stops when the room is left, so nothing goes to another room', async () => {
    const tail = run('chat tail')
    useRoom.setState({ info: { code: 'XYZ789', you: YOU, viewerRole: 'member' } as RoomInfo })
    await tail
    expect(useTerminal.getState().sessions[term]?.live).toBe(false)
  })
})
