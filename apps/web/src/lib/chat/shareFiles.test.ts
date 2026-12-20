import type { ClientMessage } from '@codehop/shared'
import { LIMITS } from '@codehop/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/store/chat'
import { useConnection } from '@/store/connection'
import { EMPTY_ROOM, useRoom } from '@/store/room'
import { heldFileIds, releaseAllFiles } from '../files/transfers'
import { deleteChat, shareFiles } from './chatActions'

const h = vi.hoisted(() => ({
  sent: [] as ClientMessage[],
  secure: true,
  toasts: [] as string[],
}))
vi.mock('../connection', () => ({
  control: {
    send: (m: ClientMessage) => {
      h.sent.push(m)
      return true
    },
  },
}))
vi.mock('../config', () => ({ STUN_URLS: [], RELAY_URL: 'ws://localhost/relay' }))
vi.mock('../files/secure', () => ({ canShareFiles: () => h.secure }))
vi.mock('sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: (text: string) => h.toasts.push(text),
    info: (text: string) => h.toasts.push(text),
    success: (text: string) => h.toasts.push(text),
  }),
}))

function fileOf(name: string, size: number): File {
  return new File([new Uint8Array(size).fill(7)], name, { type: 'text/plain' })
}

/** A file that claims to be `size` bytes without allocating them. */
function hugeFile(name: string): File {
  const file = fileOf(name, 1)
  Object.defineProperty(file, 'size', { value: LIMITS.maxFileBytes + 1 })
  return file
}

const sentFiles = () =>
  h.sent.filter((m): m is Extract<ClientMessage, { type: 'chat:send-file' }> => {
    return m.type === 'chat:send-file'
  })

beforeEach(() => {
  h.sent = []
  h.toasts = []
  h.secure = true
  releaseAllFiles()
  useChat.setState({ messages: [], queued: [], typing: {}, replyingTo: null })
  useConnection.setState({ status: 'connected' })
  useRoom.setState({
    ...EMPTY_ROOM,
    info: {
      code: 'ABC234',
      createdAt: 0,
      hostMemberId: 'm1',
      settings: {} as never,
      you: 'm1',
      viewerRole: 'host',
    },
    members: [],
  })
})

describe('shareFiles', () => {
  it('sends a file as a message with its fingerprint, and holds it', async () => {
    await shareFiles([fileOf('dir\\notes.txt', 3)])
    const [frame] = sentFiles()
    expect(frame?.file).toMatchObject({ name: 'notes.txt', size: 3, type: 'text/plain' })
    expect(frame?.file.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(heldFileIds()).toEqual([frame?.id])
    const entry = useChat.getState().messages[0]
    expect(entry).toMatchObject({ id: frame?.id, pending: true, text: '' })
    expect(entry?.preparing).toBeUndefined()
  })

  it('shows the file as preparing until its fingerprint is ready', async () => {
    const done = shareFiles([fileOf('a.txt', 3)])
    expect(useChat.getState().messages[0]).toMatchObject({ preparing: true })
    expect(sentFiles()).toHaveLength(0)
    await done
    expect(sentFiles()).toHaveLength(1)
  })

  it('refuses empty files, files over 25 MB and more than 5 files', async () => {
    await shareFiles([fileOf('empty.txt', 0)])
    expect(h.toasts).toEqual(['That file is empty.'])
    await shareFiles([hugeFile('big.bin')])
    expect(h.toasts).toContain('big.bin is larger than 25 MB.')
    expect(sentFiles()).toHaveLength(0)

    h.toasts = []
    await shareFiles(Array.from({ length: 6 }, (_, i) => fileOf(`f${String(i)}.txt`, 2)))
    expect(sentFiles()).toHaveLength(5)
    expect(h.toasts).toEqual(['You can share 5 files at a time. The first 5 were sent.'])
  })

  it('does nothing but toast when offline or on an insecure page', async () => {
    useConnection.setState({ status: 'connecting' })
    await shareFiles([fileOf('a.txt', 3)])
    expect(h.toasts).toEqual(['You’re offline — files can’t be shared right now.'])

    h.toasts = []
    useConnection.setState({ status: 'connected' })
    h.secure = false
    await shareFiles([fileOf('a.txt', 3)])
    expect(h.toasts).toEqual(['Sharing files needs a secure (https) page.'])
    expect(sentFiles()).toHaveLength(0)
    expect(useChat.getState().messages).toEqual([])
    expect(heldFileIds()).toEqual([])
  })

  it('sends the file as a reply when replying', async () => {
    useChat.setState({ replyingTo: 'ORIGINAL' })
    await shareFiles([fileOf('a.txt', 3)])
    expect(sentFiles()[0]?.replyTo).toBe('ORIGINAL')
    expect(useChat.getState().replyingTo).toBeNull()
  })

  it('stopping a share while it is being prepared sends nothing and releases the file', async () => {
    const done = shareFiles([fileOf('a.txt', 3)])
    const id = useChat.getState().messages[0]?.id ?? ''
    deleteChat(id)
    await done
    expect(sentFiles()).toHaveLength(0)
    expect(heldFileIds()).toEqual([])
    expect(useChat.getState().messages).toEqual([])
  })

  it('stop sharing deletes the message and releases the file', async () => {
    await shareFiles([fileOf('a.txt', 3)])
    const id = heldFileIds()[0] ?? ''
    deleteChat(id)
    expect(heldFileIds()).toEqual([])
    expect(h.sent.at(-1)).toEqual({ type: 'chat:delete', id })
  })
})
