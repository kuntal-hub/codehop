import { createContext } from 'react'

/** What clickable terminal output does: run a command line, or put text in the prompt. */
export interface TerminalLinks {
  run: (line: string) => void
  fill: (text: string) => void
  /** The session the output belongs to. */
  session: string
  /** Starts a reply to message number `n` in the prompt. */
  reply: (n: number) => void
}

export const LinksContext = createContext<TerminalLinks>({
  run: () => undefined,
  fill: () => undefined,
  session: '',
  reply: () => undefined,
})
