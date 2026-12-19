import { describe, expect, it, vi } from 'vitest'
import { availableCommands } from './commands'

// The command list pulls in the connection layer, which reads `window` when it loads (the tests run
// in node). The list itself needs none of it.
vi.mock('@/lib/config', () => ({
  SERVER_URL: 'http://test',
  HEALTH_URL: 'http://test/health',
  CONTROL_URL: 'ws://test/control',
  COLLAB_URL: 'ws://test/collab',
  roomLink: (code: string) => `http://test/r/${code}`,
}))

describe('availableCommands', () => {
  it('room-only commands are hidden in solo', () => {
    const solo = availableCommands(true).map((c) => c.name)
    for (const name of ['tab new', 'tab cat', 'grep', 'theme', 'whoami']) {
      expect(solo).toContain(name)
    }
    for (const name of [
      'say',
      'chat log',
      'people list',
      'room info',
      'room export',
      'tab lock',
      'tab unlock',
    ]) {
      expect(solo).not.toContain(name)
    }
  })

  it('a room has every command', () => {
    const room = availableCommands(false).map((c) => c.name)
    for (const name of ['say', 'chat log', 'people list', 'room info', 'tab lock', 'tab unlock']) {
      expect(room).toContain(name)
    }
  })
})
