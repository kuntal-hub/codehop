import { describe, expect, it } from 'vitest'
import {
  DEFAULT_CHAT_FILE_PREFS,
  parseChatFilePrefs,
  shouldAutoDownload,
  type ChatFilePrefs,
} from './chatFilePrefs'

const MB = 1024 * 1024
const on: ChatFilePrefs = { ...DEFAULT_CHAT_FILE_PREFS, autoDownload: true, maxMb: 5 }

describe('parseChatFilePrefs', () => {
  it('uses the defaults when nothing (or nonsense) is saved', () => {
    for (const raw of [null, '', 'nope', '3', '[]', 'null']) {
      expect(parseChatFilePrefs(raw)).toEqual(DEFAULT_CHAT_FILE_PREFS)
    }
  })

  it('reads back what was saved', () => {
    const saved: ChatFilePrefs = {
      showMedia: false,
      autoDownload: true,
      kinds: { image: true, video: false, audio: false, document: true, other: true },
      maxMb: 25,
    }
    expect(parseChatFilePrefs(JSON.stringify(saved))).toEqual(saved)
  })

  it('keeps the valid fields of a damaged entry', () => {
    const raw = '{"autoDownload":true,"kinds":{"image":false,"video":7},"maxMb":3}'
    expect(parseChatFilePrefs(raw)).toEqual({
      ...DEFAULT_CHAT_FILE_PREFS,
      autoDownload: true,
      kinds: { ...DEFAULT_CHAT_FILE_PREFS.kinds, image: false },
    })
  })
})

describe('shouldAutoDownload', () => {
  const pdf = { name: 'a.pdf', type: 'application/pdf', size: MB }

  it('only when it is on', () => {
    expect(shouldAutoDownload(DEFAULT_CHAT_FILE_PREFS, pdf)).toBe(false)
    expect(shouldAutoDownload(on, pdf)).toBe(true)
  })

  it('only the picked kinds', () => {
    expect(shouldAutoDownload({ ...on, kinds: { ...on.kinds, document: false } }, pdf)).toBe(false)
    expect(shouldAutoDownload(on, { name: 'setup.exe', type: 'image/png', size: MB })).toBe(false)
  })

  it('up to and including the size limit', () => {
    expect(shouldAutoDownload(on, { ...pdf, size: 5 * MB })).toBe(true)
    expect(shouldAutoDownload(on, { ...pdf, size: 5 * MB + 1 })).toBe(false)
  })

  it('never voice messages', () => {
    const voice = { name: 'v.webm', type: 'audio/webm', size: 1000, voice: { durationMs: 1 } }
    expect(shouldAutoDownload(on, voice)).toBe(false)
  })
})
