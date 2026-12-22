import { describe, expect, it } from 'vitest'
import { isWritingReply } from '@/lib/chat/replyNumbers'
import { parseLiveInput, parseReplyArgs } from './liveChat'

describe('parseLiveInput', () => {
  it('sends ordinary text, paths and // as messages', () => {
    expect(parseLiveInput("  I'm here ")).toEqual({ kind: 'message', text: "I'm here" })
    expect(parseLiveInput('/etc/hosts is wrong')).toMatchObject({ kind: 'message' })
    expect(parseLiveInput('//quit')).toEqual({ kind: 'message', text: '/quit' })
    expect(parseLiveInput('reply to me please')).toMatchObject({ kind: 'message' })
    expect(parseLiveInput('   ')).toEqual({ kind: 'empty' })
  })

  it('knows its commands, with and without the slash where it matters', () => {
    expect(parseLiveInput('/reply 2 great')).toEqual({ kind: 'reply', args: '2 great' })
    expect(parseLiveInput('reply 2 great')).toEqual({ kind: 'reply', args: '2 great' })
    expect(parseLiveInput('clear chat')).toEqual({ kind: 'clear' })
    expect(parseLiveInput('/QUIT')).toEqual({ kind: 'quit' })
    expect(parseLiveInput('/repyl 2 great')).toEqual({ kind: 'unknown', name: 'repyl' })
  })
})

describe('parseReplyArgs', () => {
  it('splits the number from the message', () => {
    expect(parseReplyArgs("#2  I'm  fine ")).toEqual({ number: 2, text: "I'm  fine" })
    expect(parseReplyArgs('2')).toBeNull()
    expect(parseReplyArgs('two hi')).toBeNull()
  })
})

it('isWritingReply spots a reply being typed', () => {
  for (const s of ['reply', 'reply 1 x', '/reply 1', 'chat reply 2']) {
    expect(isWritingReply(s)).toBe(true)
  }
  for (const s of ['rep', 'replying', 'say reply 1', '']) expect(isWritingReply(s)).toBe(false)
})
