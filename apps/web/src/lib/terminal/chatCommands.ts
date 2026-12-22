import {
  LIMITS,
  chatTextSchema,
  fileMessageText,
  fileQuoteText,
  messageExcerpt,
} from '@codehop/shared'
import { clearChatForMe, copyLastMessage, sendChat } from '@/lib/chat/chatActions'
import { replyNumbers, type ReplyNumbers } from '@/lib/chat/replyNumbers'
import { getVisibleMessages, useChat } from '@/store/chat'
import { clearPoint, visibleMessages, type ChatEntry } from '@/store/chatModel'
import { useConnection } from '@/store/connection'
import { usePrefs } from '@/store/prefs'
import { useRoom } from '@/store/room'
import { keepChatLines, setSessionLive, useTerminal } from '@/store/terminal'
import { setLiveInput } from './jobs'
import { parseLiveInput, parseReplyArgs } from './liveChat'
import {
  CommandError,
  type CommandDef,
  type Completer,
  type Ctx,
  type Printer,
  type Seg,
} from './types'

/*
 * `chat …`: read, send, reply and clear from the prompt, and the live chat (`chat tail`).
 */

const muted = (text: string): Seg => ({ text, tone: 'muted' })

/** Messages shown when the live chat opens. */
const TAIL_HISTORY = 10

function room(): { code: string; you: string } {
  const { info } = useRoom.getState()
  if (!info) throw new CommandError("you're not in a room")
  return info
}

function time(ts: number): string {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function excerpt(m: ChatEntry): string {
  return messageExcerpt(m.file ? fileQuoteText(m.file) : m.text, 60)
}

function authorOf(m: ChatEntry, you: string): string {
  return m.authorId === you ? 'you' : m.authorName
}

/** One message: its reply number, time, author and text, with what it replies to above it. */
function printMessage(print: Printer, m: ChatEntry, you: string): void {
  const stamp = `[${time(m.createdAt)}] `
  // The reply number takes 4 columns.
  const indent = ' '.repeat(stamp.length + 4)
  if (m.system === true) {
    print.chat(m.id, muted(`    ${stamp}${m.text}`))
    return
  }
  const head: Seg[] = [
    { text: '', replyTo: m.id },
    muted(stamp),
    { text: m.authorName, tone: m.authorId === you ? 'green' : 'cyan' },
    muted(': '),
  ]
  if (m.deleted === true) {
    print.chat(m.id, ...head, muted('(message deleted)'))
    return
  }
  if (m.replyTo !== undefined) {
    const target = useChat.getState().messages.find((x) => x.id === m.replyTo)
    const quoted = !target
      ? 'an earlier message'
      : target.deleted === true
        ? 'a deleted message'
        : `${authorOf(target, you)}: ${excerpt(target)}`
    print.chat(m.id, muted(`${indent}↪ ${quoted}`))
  }
  const [first = '', ...more] = (m.file ? fileMessageText(m.file) : m.text).split('\n')
  const tail: Seg[] = []
  if (m.pending === true) tail.push(muted('  (sending…)'))
  if (m.editedAt !== undefined) tail.push(muted('  (edited)'))
  print.chat(m.id, ...head, first, ...tail)
  for (const l of more) print.chat(m.id, indent, l)
}

// ---------------------------------------------------------------------------
// Sending and replying
// ---------------------------------------------------------------------------

/** Sends a message; `replyTo` null for one that isn't a reply. */
function send(raw: string, replyTo: string | null): void {
  room()
  const text = raw.trim()
  if (!chatTextSchema.safeParse(text).success) {
    throw new CommandError(
      `a message must be 1 byte to ${String(LIMITS.maxMessageBytes / 1024)} KB`,
    )
  }
  sendChat(text, { replyTo })
}

const offline = (): boolean => useConnection.getState().status !== 'connected'

/** The numbers as the user sees them in this session (they hold still while a reply is typed). */
function numbersIn(session: string): ReplyNumbers {
  const { messages, clearedAt } = useChat.getState()
  return useTerminal.getState().replyPins[session] ?? replyNumbers(messages, clearedAt)
}

/** Sends "<number> <message>" as a reply; returns the message it answers. */
function reply(session: string, args: string): ChatEntry {
  room()
  const parsed = parseReplyArgs(args)
  if (!parsed) {
    throw new CommandError('say which message, then your reply', [
      muted('For example '),
      { text: 'reply 1 sounds good', fill: 'reply 1 ' },
      muted(' answers the newest message, 2 the one before it.'),
    ])
  }
  const { ids } = numbersIn(session)
  if (ids.length === 0) throw new CommandError('there are no messages to reply to yet')
  const id = ids[parsed.number - 1]
  if (id === undefined) {
    throw new CommandError(
      ids.length === 1
        ? `no message ${String(parsed.number)}: there is only message 1`
        : `no message ${String(parsed.number)}: they go from 1 (newest) to ${String(ids.length)}`,
      [muted('See the numbers with '), { text: 'chat log', run: 'chat log' }],
    )
  }
  const target = getVisibleMessages().find((m) => m.id === id)
  if (!target || target.deleted === true) {
    throw new CommandError(`message ${String(parsed.number)} was just deleted`)
  }
  send(parsed.text, id)
  return target
}

/** The latest messages, for `reply <Tab>`. */
const messageCompleter: Completer = (_prefix, args) => {
  const you = useRoom.getState().info?.you
  // Only the number completes: after it comes the message.
  if (args.length > 0 || you === undefined) return []
  const { activeId } = useTerminal.getState()
  const byId = new Map(getVisibleMessages().map((m) => [m.id, m]))
  return numbersIn(activeId ?? '')
    .ids.slice(0, 9)
    .flatMap((id, i) => {
      const m = byId.get(id)
      return m ? [{ value: String(i + 1), hint: `${authorOf(m, you)}: ${excerpt(m)}` }] : []
    })
}

// ---------------------------------------------------------------------------
// Clearing
// ---------------------------------------------------------------------------

async function clearChat(print: Printer, confirm: Ctx['confirm'], sure: boolean): Promise<void> {
  room()
  // Taken before asking: a message that arrives while the question waits is kept.
  const until = clearPoint(getVisibleMessages())
  if (until === null) {
    print.line(muted('The chat is already empty.'))
    return
  }
  if (!sure && !(await confirm(['Clear the chat history for you? Others keep theirs.']))) {
    print.line(muted('Kept the chat.'))
    return
  }
  clearChatForMe(until)
  keepChatLines(new Set(getVisibleMessages().map((m) => m.id)))
  print.success('Chat cleared for you')
}

// ---------------------------------------------------------------------------
// Live chat
// ---------------------------------------------------------------------------

function liveHelp(print: Printer): void {
  print.line(muted('Anything you type is sent to the room. These are commands:'))
  print.table([
    [
      { text: '/reply 1 text', fill: '/reply ' },
      'Reply to a message by its number (1 is the newest)',
    ],
    [{ text: '/clear', fill: '/clear' }, 'Clear the chat history for you'],
    [{ text: '/quit', fill: '/quit' }, 'Stop the live chat (or press Ctrl+C)'],
    [{ text: '//text', tone: 'cyan' }, 'Send a message that starts with /'],
  ])
}

/** Follows the chat and sends what is typed, until Ctrl+C, /quit or leaving the room. */
async function liveChat({ print, session, signal, confirm }: Ctx): Promise<void> {
  const { code, you } = room()
  const seen = new Set<string>()
  for (const m of useChat.getState().messages) if (m.pending !== true) seen.add(m.id)

  print.line(
    muted('Live chat: type a message and press Enter to send it. '),
    { text: '/help', fill: '/help' },
    muted(' lists commands, Ctrl+C stops.'),
  )
  const recent = getVisibleMessages().filter((m) => m.pending !== true)
  for (const m of recent.slice(-TAIL_HISTORY)) printMessage(print, m, you)

  await new Promise<void>((stop) => {
    const offChat = useChat.subscribe((s) => {
      for (const m of visibleMessages(s.messages, s.clearedAt)) {
        if (m.pending === true || seen.has(m.id)) continue
        seen.add(m.id)
        printMessage(print, m, you)
      }
    })
    // Never send to a room other than the one this was started in.
    const offRoom = useRoom.subscribe((s) => {
      if (s.info?.code !== code) finish()
    })
    const finish = () => {
      offChat()
      offRoom()
      signal.removeEventListener('abort', finish)
      setLiveInput(session, null)
      setSessionLive(session, false)
      stop()
    }
    signal.addEventListener('abort', finish)

    const handle = async (line: string): Promise<void> => {
      const input = parseLiveInput(line)
      switch (input.kind) {
        case 'empty':
          return
        case 'message':
          send(input.text, null)
          break
        case 'reply':
          reply(session, input.args)
          break
        case 'clear':
          await clearChat(print, confirm, false)
          return
        case 'help':
          liveHelp(print)
          return
        case 'quit':
          finish()
          return
        case 'unknown':
          throw new CommandError(`unknown command /${input.name}`, [
            { text: '/help', fill: '/help' },
            muted(' lists the commands. Start with // to send a message that begins with /.'),
          ])
      }
      // Online, the message shows up here as soon as the server has it.
      if (offline()) print.line(muted("You're offline. It will be sent when you reconnect."))
    }
    setLiveInput(session, (line) => {
      handle(line).catch((err: unknown) => {
        if (err instanceof CommandError) print.error(err.message, err.hint)
        else
          print.error(`something went wrong (${err instanceof Error ? err.message : String(err)})`)
      })
    })
    setSessionLive(session, true)
  })
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

const sentNote = (what: string): string => (offline() ? `${what} when you reconnect` : what)

export const CHAT_COMMANDS: CommandDef[] = [
  {
    name: 'say',
    aliases: ['chat send'],
    group: 'chat',
    summary: 'Send a chat message',
    roomOnly: true,
    raw: true,
    args: [{ name: 'message', rest: true }],
    details: ['Everything after the command is sent as typed, Markdown included.'],
    examples: ['say hello everyone', 'say `npm run dev` works now'],
    run: ({ print, rest }) => {
      send(rest, null)
      print.line({ text: '→ ', tone: 'green' }, muted(sentNote('sent')))
    },
  },
  {
    name: 'chat reply',
    aliases: ['reply'],
    group: 'chat',
    summary: 'Reply to a message by its number',
    roomOnly: true,
    raw: true,
    args: [
      { name: 'number', complete: messageCompleter },
      { name: 'message', rest: true },
    ],
    details: [
      'Numbers count back from the newest message: 1 is the latest, 2 the one before it.',
      'chat log and chat tail show them in front of each message; click one to reply to it.',
      "They don't move while you type a reply, even if new messages arrive.",
    ],
    examples: ["reply 1 I'm doing well, thanks!", 'reply 2 great'],
    run: ({ print, rest, session }) => {
      const { you } = room()
      const target = reply(session, rest)
      print.line(
        { text: '→ ', tone: 'green' },
        muted(sentNote(`replied to ${authorOf(target, you)}: ${excerpt(target)}`)),
      )
    },
  },
  {
    name: 'chat log',
    aliases: ['messages'],
    group: 'chat',
    summary: 'Show the latest messages',
    roomOnly: true,
    args: [{ name: 'count', optional: true }],
    details: ['The number in front of a message is the one to use with reply.'],
    examples: ['chat log', 'chat log 50'],
    run: ({ print, args }) => {
      const n = args[0] === undefined ? 10 : Number(args[0])
      if (!Number.isInteger(n) || n < 1) throw new CommandError('the count must be a whole number')
      const { you } = room()
      const all = getVisibleMessages()
      if (all.length === 0) {
        print.line(muted('No messages yet. Send one with '), {
          text: 'say <message>',
          fill: 'say ',
        })
        return
      }
      if (all.length > n) print.line(muted(`… ${String(all.length - n)} earlier messages`))
      for (const m of all.slice(-n)) printMessage(print, m, you)
    },
  },
  {
    name: 'chat tail',
    aliases: ['tail'],
    group: 'chat',
    summary: 'Chat live: read and send until Ctrl+C',
    roomOnly: true,
    details: [
      'What you type is sent to the room when you press Enter.',
      '/reply <number> <message> replies, /clear clears the chat for you, /quit stops.',
    ],
    run: liveChat,
  },
  {
    name: 'chat clear',
    aliases: ['clear chat'],
    group: 'chat',
    summary: 'Clear the chat history, only for you',
    roomOnly: true,
    flags: [{ name: 'yes', short: 'y', summary: "Don't ask to confirm" }],
    details: [
      'The messages disappear from your chat and terminals. Everyone else keeps theirs.',
      'Nothing is deleted from the room, so an export still contains them.',
    ],
    run: ({ print, flags, confirm }) => clearChat(print, confirm, flags.yes === true),
  },
  {
    name: 'chat copy',
    group: 'chat',
    summary: 'Copy the last message',
    roomOnly: true,
    run: () => {
      copyLastMessage()
    },
  },
  {
    name: 'chat autocopy',
    aliases: ['autocopy'],
    group: 'chat',
    summary: "Copy others' new messages automatically",
    roomOnly: true,
    usage: '[on|off]',
    args: [
      {
        name: 'on|off',
        optional: true,
        complete: () => [{ value: 'on' }, { value: 'off' }],
      },
    ],
    run: ({ print, args }) => {
      const { autoCopy, setAutoCopy } = usePrefs.getState()
      if (args[0] === undefined) {
        print.line('Auto-copy is ', autoCopy ? { text: 'on', tone: 'green' } : muted('off'))
        return
      }
      const v = args[0].toLowerCase()
      if (v !== 'on' && v !== 'off') throw new CommandError("say 'on' or 'off'")
      setAutoCopy(v === 'on')
      print.success(`Auto-copy ${v}`)
    },
  },
]
