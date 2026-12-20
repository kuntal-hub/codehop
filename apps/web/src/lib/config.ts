import { PATHS } from '@codehop/shared'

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
/** The encrypted pass-through for files when two browsers can't connect directly. */
export const RELAY_URL = `${SERVER_URL.replace(/^http/, 'ws')}${PATHS.relay}`

const DEFAULT_STUN_URL = 'stun:stun.cloudflare.com:3478'

/** `VITE_STUN_URLS`: comma-separated; unset = Cloudflare's STUN server; empty = none. */
export function parseStunUrls(raw: string | undefined): string[] {
  if (raw === undefined) return [DEFAULT_STUN_URL]
  return raw
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url !== '')
}

/** STUN servers for direct file transfers (they only learn the two browsers' addresses). */
export const STUN_URLS = parseStunUrls(import.meta.env.VITE_STUN_URLS)

/** Public link for a room, e.g. https://codehop.example/r/K7Q4MX */
export function roomLink(code: string): string {
  return `${window.location.origin}/r/${code}`
}
