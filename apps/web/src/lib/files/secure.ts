/** File sharing needs a secure page and Web Crypto (https, or localhost). */
export function canShareFiles(): boolean {
  const g = globalThis as { isSecureContext?: boolean; crypto?: { subtle?: unknown } }
  return Boolean(g.isSecureContext) && Boolean(g.crypto?.subtle)
}
