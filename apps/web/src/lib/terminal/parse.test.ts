import { describe, expect, it } from 'vitest'
import {
  ArgError,
  closest,
  commonPrefix,
  complete,
  parseArgs,
  quote,
  resolve,
  tokenize,
  usageLine,
  type Registry,
} from './parse'
import type { CommandDef } from './types'

const run = () => undefined

const tabNew: CommandDef = {
  name: 'tab new',
  aliases: ['touch'],
  group: 'tabs',
  summary: 'Create a tab',
  args: [{ name: 'name', optional: true }],
  flags: [
    {
      name: 'lang',
      short: 'l',
      value: 'language',
      summary: 'Language',
      complete: () => [{ value: 'python' }, { value: 'plaintext' }, { value: 'go' }],
    },
  ],
  run,
}
const tabOpen: CommandDef = {
  name: 'tab open',
  aliases: ['open'],
  group: 'tabs',
  summary: 'Open a tab',
  args: [
    {
      name: 'tab',
      complete: () => [{ value: 'main.py' }, { value: 'main.go' }, { value: '"my notes.md"' }],
    },
  ],
  run,
}
const tabList: CommandDef = {
  name: 'tab list',
  aliases: ['ls'],
  group: 'tabs',
  summary: 'List',
  run,
}
const say: CommandDef = {
  name: 'say',
  aliases: ['chat send'],
  group: 'chat',
  summary: 'Send',
  raw: true,
  args: [{ name: 'message', rest: true }],
  run,
}
const kick: CommandDef = {
  name: 'people kick',
  aliases: ['kick'],
  group: 'people',
  summary: 'Remove',
  args: [{ name: 'person' }],
  flags: [
    { name: 'block', short: 'b', summary: 'Block' },
    { name: 'yes', short: 'y', summary: 'Yes' },
  ],
  run,
}
const help: CommandDef = { name: 'help', group: 'general', summary: 'Help', run }

const reg: Registry = {
  commands: [tabNew, tabOpen, tabList, say, kick, help],
  groups: [
    { id: 'general', title: 'General' },
    { id: 'tabs', title: 'Tabs', keyword: 'tab', defaultCommand: 'tab list' },
    { id: 'chat', title: 'Chat', keyword: 'chat' },
    { id: 'people', title: 'People', keyword: 'people' },
  ],
}

describe('tokenize', () => {
  it('splits on whitespace and keeps quoted words together', () => {
    expect(tokenize(`open "my notes.md"  'a b' c\\ d`).tokens.map((t) => t.value)).toEqual([
      'open',
      'my notes.md',
      'a b',
      'c d',
    ])
  })

  it('records where each word is and whether it was quoted', () => {
    const { tokens } = tokenize('say  "hi"')
    expect(tokens[1]).toEqual({ value: 'hi', start: 5, end: 9, quoted: true })
  })

  it('unescapes quotes inside double quotes and reports an unclosed quote', () => {
    expect(tokenize(`echo "say \\"hi\\""`).tokens[1]?.value).toBe('say "hi"')
    expect(tokenize('open "my no').open).toBe(true)
    expect(tokenize('open "my no').tokens[1]?.value).toBe('my no')
  })
})

describe('quote', () => {
  it('quotes only words that need it', () => {
    expect(quote('main.py')).toBe('main.py')
    expect(quote('my notes.md')).toBe('"my notes.md"')
    expect(quote('say "hi"')).toBe('"say \\"hi\\""')
  })
})

describe('resolve', () => {
  it('finds the longest matching name or alias, case-insensitively', () => {
    expect(resolve(reg, ['Tab', 'NEW', 'x.py'])).toMatchObject({
      kind: 'command',
      command: tabNew,
      consumed: 2,
    })
    expect(resolve(reg, ['touch', 'x.py'])).toMatchObject({ command: tabNew, consumed: 1 })
    expect(resolve(reg, ['chat', 'send', 'hi'])).toMatchObject({ command: say, consumed: 2 })
  })

  it('runs a group keyword on its own as the default command', () => {
    expect(resolve(reg, ['tab'])).toMatchObject({ kind: 'command', command: tabList, consumed: 1 })
    // No default: the group itself (help for it is shown).
    expect(resolve(reg, ['chat'])).toMatchObject({ kind: 'group', group: { id: 'chat' } })
  })

  it('reports an unknown subcommand of a group, and unknown commands', () => {
    expect(resolve(reg, ['tab', 'nwe'])).toMatchObject({ kind: 'group', unknown: 'nwe' })
    expect(resolve(reg, ['frobnicate'])).toEqual({ kind: 'unknown', name: 'frobnicate' })
    expect(resolve(reg, [])).toEqual({ kind: 'empty' })
  })
})

describe('parseArgs', () => {
  it('separates flags (long, short, with = or a following value) from positionals', () => {
    expect(parseArgs(tabNew, ['x', '--lang', 'go'])).toEqual({ args: ['x'], flags: { lang: 'go' } })
    expect(parseArgs(tabNew, ['--lang=go'])).toEqual({ args: [], flags: { lang: 'go' } })
    expect(parseArgs(kick, ['-b', 'Ben', '-y'])).toEqual({
      args: ['Ben'],
      flags: { block: true, yes: true },
    })
  })

  it('treats everything after -- as positional, and raw commands never parse flags', () => {
    expect(parseArgs(kick, ['--', '--weird-name'])).toEqual({ args: ['--weird-name'], flags: {} })
    expect(parseArgs(say, ['--not-a-flag', 'hi'])).toEqual({
      args: ['--not-a-flag', 'hi'],
      flags: {},
    })
  })

  it('checks the argument count and the options', () => {
    expect(() => parseArgs(kick, [])).toThrow(ArgError)
    expect(() => parseArgs(kick, ['a', 'b'])).toThrow(/unexpected argument 'b'/)
    expect(() => parseArgs(kick, ['a', '--nope'])).toThrow(/unknown option '--nope'/)
    expect(() => parseArgs(tabNew, ['--lang'])).toThrow(/needs a language/)
    expect(() => parseArgs(say, [])).toThrow(/missing <message>/)
  })
})

describe('usageLine', () => {
  it('builds usage from the arguments and options', () => {
    expect(usageLine(tabNew)).toBe('tab new [name] [--lang <language>]')
    expect(usageLine(say)).toBe('say <message...>')
  })
})

describe('closest', () => {
  it('suggests near misses and prefixes', () => {
    expect(closest('tba', ['tab', 'help', 'say'])).toEqual(['tab'])
    expect(closest('hel', ['tab', 'help', 'say'])).toEqual(['help'])
    expect(closest('zzzzzz', ['tab', 'help'])).toEqual([])
  })
})

describe('complete', () => {
  const values = (input: string) => complete(reg, input).candidates.map((c) => c.value)

  it('completes command names, then subcommands after a group keyword', () => {
    expect(values('t')).toEqual(['tab', 'touch'])
    expect(values('tab ')).toEqual(['list', 'new', 'open'])
    expect(values('tab o')).toEqual(['open'])
  })

  it('completes arguments and flag values from the command', () => {
    expect(values('open ma')).toEqual(['main.py', 'main.go'])
    expect(values('tab open "my')).toEqual(['"my notes.md"'])
    expect(values('touch x.py --lang p')).toEqual(['python', 'plaintext'])
    expect(values('kick Ben --b')).toEqual(['--block'])
  })

  it('falls back to "contains" when nothing starts with the word', () => {
    expect(values('open notes')).toEqual(['"my notes.md"'])
  })

  it('says which part of the input a candidate replaces', () => {
    expect(complete(reg, 'open ma')).toMatchObject({ from: 5, to: 7 })
    expect(complete(reg, 'open ')).toMatchObject({ from: 5, to: 5 })
  })
})

describe('commonPrefix', () => {
  it('finds the shared start, ignoring case', () => {
    expect(commonPrefix(['main.py', 'main.go'])).toBe('main.')
    expect(commonPrefix(['Main.py', 'main.go'])).toBe('Main.')
    expect(commonPrefix([])).toBe('')
  })
})
