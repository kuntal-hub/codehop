import type { IncomingMessage } from 'node:http'

/**
 * Determines the client IP for a request.
 *
 * With `trustProxyHops = 0` (local dev) the socket's remote address is used.
 *
 * Behind N trusted reverse proxies, each proxy appends the address it received the connection from
 * to `X-Forwarded-For`. Only the right-most N entries were written by infrastructure we trust; any
 * entries to the left of those may have been supplied (forged) by the client. So the client's
 * address is the N-th entry from the right.
 */
export function getClientIp(req: IncomingMessage, trustProxyHops: number): string {
  const socketIp = normalizeIp(req.socket.remoteAddress ?? '')
  if (trustProxyHops <= 0) return socketIp

  const header = req.headers['x-forwarded-for']
  const raw = Array.isArray(header) ? header.join(',') : (header ?? '')
  const entries = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '')

  const candidate = entries[entries.length - trustProxyHops]
  return candidate !== undefined ? normalizeIp(candidate) : socketIp
}

/**
 * What GET /debug/ip shows a caller about their own request: enough to see how the host's proxies
 * fill X-Forwarded-For. It only ever describes the request it answers.
 */
export function describeClientIp(req: IncomingMessage, trustProxyHops: number) {
  const header = (name: string): string | null => {
    const value = req.headers[name]
    return Array.isArray(value) ? value.join(', ') : (value ?? null)
  }
  return {
    socketAddress: normalizeIp(req.socket.remoteAddress ?? ''),
    xForwardedFor: header('x-forwarded-for'),
    otherHeaders: {
      'x-real-ip': header('x-real-ip'),
      'true-client-ip': header('true-client-ip'),
      'cf-connecting-ip': header('cf-connecting-ip'),
      forwarded: header('forwarded'),
    },
    trustProxyHops,
    chosenIp: getClientIp(req, trustProxyHops),
  }
}

export function normalizeIp(value: string): string {
  let ip = value.trim()
  // [v6]:port
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(ip)
  if (bracketed?.[1] !== undefined) ip = bracketed[1]
  // v4:port
  const v4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/.exec(ip)
  if (v4WithPort?.[1] !== undefined) ip = v4WithPort[1]
  // IPv4-mapped IPv6
  if (ip.toLowerCase().startsWith('::ffff:') && ip.includes('.')) ip = ip.slice(7)
  return ip.slice(0, 64) || 'unknown'
}
