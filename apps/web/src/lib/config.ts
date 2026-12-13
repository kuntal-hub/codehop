import { PATHS } from '@codeshare/shared'

function serverUrl(): string {
  const configured = import.meta.env.VITE_SERVER_URL?.trim()
  if (configured) return configured.replace(/\/+$/, '')
  // Local dev default: same host as the page, port 8787 (works from phones on the LAN too).
  return `${window.location.protocol}//${window.location.hostname}:8787`
}

export const SERVER_URL = serverUrl()
export const HEALTH_URL = `${SERVER_URL}${PATHS.health}`
export const CONTROL_URL = `${SERVER_URL.replace(/^http/, 'ws')}${PATHS.control}`
export const COLLAB_URL = `${SERVER_URL.replace(/^http/, 'ws')}${PATHS.collab}`

/** Public link for a room, e.g. https://codeshare.example/r/K7Q4MX */
export function roomLink(code: string): string {
  return `${window.location.origin}/r/${code}`
}
