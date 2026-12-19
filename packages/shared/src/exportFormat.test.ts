import { describe, expect, it } from 'vitest'
import {
  EXPORT_SCHEMA_VERSION,
  canExport,
  chatMarkdown,
  exportFileName,
  exportableSettings,
  fenceFor,
  parseRoomExport,
  roomJson,
  roomMarkdown,
  soloExportFileName,
  tabFileNames,
  tabsMarkdown,
  type RoomExport,
} from './exportFormat'

const time = (ms: number) => `t${String(ms)}`

const sample: RoomExport = {
  schemaVersion: EXPORT_SCHEMA_VERSION,
  roomCode: 'K7Q4MX',
  exportedAt: '2026-12-14T10:00:00.000Z',
  settings: { maxParticipants: 10, joinMode: 'auto', exportPolicy: { mode: 'all', allowed: [] } },
  participants: [{ name: 'Ana' }, { name: 'Ben' }],
  messages: [
    { id: '01JF9ZK3Q4M5N6P7R8S9T0V1W2', authorName: 'Ana', text: 'hello', createdAt: 1 },
    {
      id: '01JF9ZK3Q4M5N6P7R8S9T0V1W3',
      authorName: 'Ben',
      text: '```ts\nconst x = 1\n```',
      createdAt: 2,
      editedAt: 3,
    },
    {
      id: '01JF9ZK3Q4M5N6P7R8S9T0V1W4',
      authorName: 'Ben',
      text: 'Ben is now the host.',
      createdAt: 4,
      system: true,
    },
    {
      id: '01JF9ZK3Q4M5N6P7R8S9T0V1W5',
      authorName: 'Ana',
      text: 'nice',
      createdAt: 5,
      replyTo: '01JF9ZK3Q4M5N6P7R8S9T0V1W3',
    },
    {
      id: '01JF9ZK3Q4M5N6P7R8S9T0V1W6',
      authorName: 'Ben',
      text: 'what?',
      createdAt: 6,
      replyTo: '01JF9ZK3Q4M5N6P7R8S9T0V1W0',
    },
  ],
  tabs: [
    { title: 'main.ts', language: 'typescript', content: 'const a = 1' },
    { title: 'notes', language: 'plaintext', content: 'has ``` inside\n' },
  ],
}

describe('Markdown export', () => {
  it('has the title, participants, chat and every tab', () => {
    const md = roomMarkdown(sample, { formatTime: time })
    expect(md).toContain('# Codehop room K7Q-4MX')
    expect(md).toContain('Participants: Ana, Ben')
    expect(md).toContain('## Chat')
    expect(md).toContain('**Ana** · t1\n\nhello')
    expect(md).toContain('**Ben** · t2 (edited)\n\n```ts\nconst x = 1\n```')
    expect(md).toContain('_Ben is now the host._ · t4')
    expect(md).toContain('**Ana** · t5\n\n> ↪ Reply to **Ben**: const x = 1\n\nnice')
    expect(md).toContain(
      '**Ben** · t6\n\n> ↪ Reply to a message that isn’t in this export\n\nwhat?',
    )
    expect(md).toContain('## main.ts\n\n```typescript\nconst a = 1\n```')
    // A fence inside the content gets a longer fence around it.
    expect(md).toContain('## notes\n\n````\nhas ``` inside\n````')
  })

  it('tabsMarkdown lists every tab with its fenced content', () => {
    const md = tabsMarkdown(sample.tabs, new Date(2026, 11, 19, 14, 5).getTime())
    expect(md).toContain('# Codehop solo workspace')
    expect(md).toContain('Exported 2026-12-19 14:05')
    expect(md).toContain('## main.ts\n\n```typescript\nconst a = 1\n```')
    expect(md).toContain('## notes\n\n````\nhas ``` inside\n````')
    expect(md).not.toContain('Chat')
  })

  it('says when there was no chat', () => {
    expect(chatMarkdown({ ...sample, messages: [] })).toBe('_No messages._\n')
  })

  it('picks a fence longer than any backtick run', () => {
    expect(fenceFor('plain')).toBe('```')
    expect(fenceFor('a ````` b')).toBe('``````')
  })
})

describe('JSON export', () => {
  it('round-trips through the import parser', () => {
    const parsed = parseRoomExport(roomJson(sample))
    expect(parsed).toEqual({ ok: true, value: sample })
  })

  it('never carries ids or addresses', () => {
    const json = roomJson({
      ...sample,
      settings: exportableSettings({
        ...sample.settings,
        exportPolicy: { mode: 'selected', allowed: ['aaaaaaaaaaaaaaaa'] },
      }),
    })
    expect(json).not.toMatch(/authorId|memberId|clientId|"ip"|aaaaaaaaaaaaaaaa/)
  })

  it('explains what is wrong with a file it cannot import', () => {
    expect(parseRoomExport('{not json').ok).toBe(false)
    expect(parseRoomExport('{"hello":1}')).toMatchObject({ ok: false, reason: 'not_export' })
    expect(parseRoomExport(JSON.stringify({ ...sample, schemaVersion: 2 }))).toMatchObject({
      ok: false,
      reason: 'newer',
    })
    expect(
      parseRoomExport(JSON.stringify({ ...sample, tabs: [{ title: '', language: 'x' }] })),
    ).toMatchObject({ ok: false, reason: 'invalid' })
    const tooManyTabs = Array.from({ length: 11 }, () => sample.tabs[0])
    expect(parseRoomExport(JSON.stringify({ ...sample, tabs: tooManyTabs })).ok).toBe(false)
  })
})

describe('export helpers', () => {
  it('names files after the room and the local date', () => {
    const name = exportFileName('K7Q4MX', 'md', new Date(2026, 11, 14, 9).getTime())
    expect(name).toBe('codehop-K7Q4MX-2026-12-14.md')
  })

  it('soloExportFileName uses the local date', () => {
    const now = new Date(2026, 11, 19, 9).getTime()
    expect(soloExportFileName('zip', now)).toBe('codehop-solo-2026-12-19.zip')
    expect(soloExportFileName('md', now)).toBe('codehop-solo-2026-12-19.md')
  })

  it('numbers clashing tab file names and keeps chat.md free', () => {
    expect(
      tabFileNames([
        { title: 'main.ts', language: 'typescript' },
        { title: 'main.ts', language: 'typescript' },
        { title: 'chat', language: 'markdown' },
        { title: 'Main', language: 'typescript' },
      ]),
    ).toEqual(['main.ts', 'main-2.ts', 'chat-2.md', 'Main-3.ts'])
  })

  it('applies the export policy; the host can always export', () => {
    const me = 'aaaaaaaaaaaaaaaa'
    expect(canExport({ mode: 'all', allowed: [] }, me, false)).toBe(true)
    expect(canExport({ mode: 'none', allowed: [] }, me, false)).toBe(false)
    expect(canExport({ mode: 'none', allowed: [] }, me, true)).toBe(true)
    expect(canExport({ mode: 'selected', allowed: [me] }, me, false)).toBe(true)
    expect(canExport({ mode: 'selected', allowed: [] }, me, false)).toBe(false)
  })
})
