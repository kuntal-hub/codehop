/**
 * Structured event logger. By design it only accepts event names and scalar metadata (counts,
 * reasons, ids of connections) — never message or tab contents, names, room codes or IPs.
 */
export type LogFields = Record<string, string | number | boolean>

export interface Logger {
  event(name: string, fields?: LogFields): void
}

export function createLogger(level: 'info' | 'silent'): Logger {
  if (level === 'silent') return { event: () => undefined }
  return {
    event(name, fields) {
      console.log(JSON.stringify({ t: new Date().toISOString(), event: name, ...fields }))
    },
  }
}
