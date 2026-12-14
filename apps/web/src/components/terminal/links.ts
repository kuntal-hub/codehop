import { createContext } from 'react'

/** What clickable terminal output does: run a command line, or put text in the prompt. */
export interface TerminalLinks {
  run: (line: string) => void
  fill: (text: string) => void
}

export const LinksContext = createContext<TerminalLinks>({
  run: () => undefined,
  fill: () => undefined,
})
