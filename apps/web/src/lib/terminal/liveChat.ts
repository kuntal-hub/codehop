/*
 * What a line typed in the live chat (`chat tail`) means. Everything is a message, except the few
 * slash commands and the two chat commands people already know from the normal prompt.
 */

export type LiveInput =
  | { kind: 'empty' }
  | { kind: 'message'; text: string }
  /** `args` is what follows the command: "<number> <message>". */
  | { kind: 'reply'; args: string }
  | { kind: 'clear' }
  | { kind: 'help' }
  | { kind: 'quit' }
  | { kind: 'unknown'; name: string }

export function parseLiveInput(line: string): LiveInput {
  const text = line.trim()
  if (text === '') return { kind: 'empty' }
  // `reply 2 great` and `clear chat` work as at the normal prompt.
  const reply = /^reply\s+(#?\d+\s+\S.*)$/is.exec(text)
  if (reply) return { kind: 'reply', args: reply[1] ?? '' }
  if (/^clear\s+chat$/i.test(text)) return { kind: 'clear' }
  // `//text` sends "/text".
  if (text.startsWith('//')) return { kind: 'message', text: text.slice(1) }
  // Only `/word`: a path such as /etc/hosts is a message.
  const slash = /^\/([a-z]+)(?:\s+(.*))?$/is.exec(text)
  if (!slash) return { kind: 'message', text }
  const name = (slash[1] ?? '').toLowerCase()
  switch (name) {
    case 'reply':
    case 'r':
      return { kind: 'reply', args: slash[2] ?? '' }
    case 'clear':
      return { kind: 'clear' }
    case 'help':
      return { kind: 'help' }
    case 'quit':
    case 'exit':
    case 'q':
      return { kind: 'quit' }
    default:
      return { kind: 'unknown', name }
  }
}

/** Splits "<number> <message>"; null when it isn't that. */
export function parseReplyArgs(args: string): { number: number; text: string } | null {
  const m = /^\s*#?(\d+)\s+(\S[\s\S]*)$/.exec(args)
  return m ? { number: Number(m[1]), text: (m[2] ?? '').trim() } : null
}
