import { appendLines, type NewLine } from '@/store/terminal'
import type { Printer } from './types'

/** Writes command output to one terminal session. */
export function printerFor(sessionId: string): Printer {
  const push = (line: NewLine) => {
    appendLines(sessionId, [line])
  }
  return {
    line: (...segs) => {
      push({ kind: 'text', segs })
    },
    blank: () => {
      push({ kind: 'text', segs: [''] })
    },
    chat: (messageId, ...segs) => {
      push({ kind: 'text', segs, chat: messageId })
    },
    error: (message, hint) => {
      push({ kind: 'text', segs: [{ text: message, tone: 'red' }] })
      if (hint) push({ kind: 'text', segs: hint })
    },
    success: (message) => {
      push({ kind: 'text', segs: [{ text: '✓ ', tone: 'green' }, message] })
    },
    warn: (message) => {
      push({ kind: 'text', segs: [{ text: message, tone: 'yellow' }] })
    },
    table: (rows, head) => {
      push(head ? { kind: 'table', rows, head } : { kind: 'table', rows })
    },
    code: (code, language, firstLine = 1) => {
      push({ kind: 'code', code, language, firstLine })
    },
  }
}
