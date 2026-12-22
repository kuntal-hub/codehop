/*
 * The command running in each terminal session, so Ctrl+C (or closing the session) can stop it,
 * and the yes/no question it may be waiting on. Each session runs one command at a time; different
 * sessions run independently (e.g. `chat tail` in one while working in another).
 */

const controllers = new Map<string, AbortController>()
const answers = new Map<string, (yes: boolean) => void>()
const liveInputs = new Map<string, (line: string) => void>()

export function startJob(sessionId: string): AbortController {
  const c = new AbortController()
  controllers.set(sessionId, c)
  return c
}

export function endJob(sessionId: string, c: AbortController): void {
  if (controllers.get(sessionId) === c) controllers.delete(sessionId)
}

/** Ctrl+C: stops the session's running command (and answers "no" to its question). */
export function abortJob(sessionId: string): void {
  controllers.get(sessionId)?.abort()
}

export function setAnswer(sessionId: string, answer: ((yes: boolean) => void) | null): void {
  if (answer) answers.set(sessionId, answer)
  else answers.delete(sessionId)
}

export function giveAnswer(sessionId: string, yes: boolean): void {
  answers.get(sessionId)?.(yes)
}

/** Lets the running command read what is typed (`chat tail`), or stops that (null). */
export function setLiveInput(sessionId: string, read: ((line: string) => void) | null): void {
  if (read) liveInputs.set(sessionId, read)
  else liveInputs.delete(sessionId)
}

export function giveLiveInput(sessionId: string, line: string): void {
  liveInputs.get(sessionId)?.(line)
}
