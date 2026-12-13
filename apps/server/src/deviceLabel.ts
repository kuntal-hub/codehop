import Bowser from 'bowser'
import { LIMITS } from '@codeshare/shared'

/** `Chrome on Android`, `Safari on iOS`, … Parsed from the WebSocket upgrade's User-Agent. */
export function deviceLabelFromUserAgent(userAgent: string | undefined): string {
  if (userAgent === undefined || userAgent.trim() === '') return 'Unknown device'
  let browser: string | undefined
  let os: string | undefined
  try {
    const parsed = Bowser.parse(userAgent)
    browser = parsed.browser.name
    os = parsed.os.name
  } catch {
    // fall through to the generic label
  }
  const label =
    browser && os
      ? `${browser} on ${os}`
      : (browser ?? (os ? `Browser on ${os}` : 'Unknown device'))
  return label.slice(0, LIMITS.maxDeviceLabelLength)
}
