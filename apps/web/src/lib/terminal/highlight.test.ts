import { describe, expect, it } from 'vitest'
import { highlightInput as highlightWith } from './highlight'
import type { Registry } from './parse'
import type { CommandDef } from './types'

const run = () => undefined
const command = (name: string, extra: Partial<CommandDef> = {}): CommandDef => ({
  name,
  group: 'general',
  summary: name,
  run,
  ...extra,
})
const reg: Registry = {
  commands: [
    command('tab new', {
      group: 'tabs',
      args: [{ name: 'name', optional: true }],
      flags: [{ name: 'lang', value: 'language', summary: '' }],
    }),
    command('ls', { group: 'tabs', flags: [{ name: 'x', short: 'x', summary: '' }] }),
    command('room info', { group: 'room' }),
    command('say', { group: 'chat', raw: true, args: [{ name: 'message', rest: true }] }),
  ],
  groups: [
    { id: 'tabs', title: 'Tabs', keyword: 'tab' },
    { id: 'room', title: 'Room', keyword: 'room' },
  ],
}
const highlightInput = (text: string, live: boolean) => highlightWith(reg, text, live)

const tones = (text: string, live = false) =>
  highlightInput(text, live)
    .filter((p) => p.text.trim() !== '')
    .map((p) => `${p.text}:${p.tone ?? '-'}`)

describe('highlightInput', () => {
  it('colours command words, flags and quoted text', () => {
    expect(tones('tab new "my file.py" --lang python')).toEqual([
      'tab:cyan',
      'new:cyan',
      '"my file.py":string',
      '--lang:magenta',
      'python:-',
    ])
  })

  it('keeps raw arguments (messages) plain', () => {
    expect(tones('say --hello "there"')).toEqual(['say:cyan', '--hello:-', '"there":-'])
  })

  it('marks unknown commands red, but not while a name is still being typed', () => {
    expect(tones('tabx')).toEqual(['tabx:red'])
    expect(tones('ta', true)).toEqual(['ta:-'])
    expect(tones('room in', true)).toEqual(['room:cyan', 'in:-'])
    expect(tones('room in')).toEqual(['room:cyan', 'in:red'])
    expect(tones('room xyz', true)).toEqual(['room:cyan', 'xyz:red'])
  })

  it('keeps the text as typed, spaces included', () => {
    const text = '  ls   -x '
    expect(
      highlightInput(text, false)
        .map((p) => p.text)
        .join(''),
    ).toBe(text)
  })
})
