import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChatEntry } from '@/store/chatModel'
import type { DownloadState } from '@/store/fileTransfers'

interface FakeStore {
  downloads: Record<string, DownloadState>
  uploads: Record<string, number>
  secure: boolean
}

// Server rendering reads a zustand store's initial state, so the store's hook reads this instead.
const fake = vi.hoisted((): FakeStore => ({
  downloads: {},
  uploads: {},
  secure: true,
}))
vi.mock('@/store/fileTransfers', () => ({
  useFileTransfers: (select: (s: typeof fake) => unknown) => select(fake),
}))
vi.mock('@/lib/files/secure', () => ({ canShareFiles: () => fake.secure }))
vi.mock('@/lib/files/transfers', () => ({
  heldFileIds: () => ['m1'],
  startDownload: vi.fn(),
  cancelDownload: vi.fn(),
}))
vi.mock('@/lib/chat/chatActions', () => ({
  deleteChat: vi.fn(),
  FILES_INSECURE_MESSAGE: 'Sharing files needs a secure (https) page.',
}))

const { FileCard } = await import('./FileCard')

const message = (over: Partial<ChatEntry> = {}): ChatEntry =>
  ({
    id: 'm1',
    authorId: 'a',
    authorName: 'Ana',
    text: '',
    file: { name: 'report.pdf', size: 1000, mimeType: 'application/pdf', sha256: 'f'.repeat(64) },
    fileAvailable: true,
    ...over,
  }) as ChatEntry

const render = (m: ChatEntry, isOwn = false) =>
  renderToStaticMarkup(<FileCard message={m} isOwn={isOwn} />)

const withDownload = (d: Partial<DownloadState>) => {
  fake.downloads = {
    m1: { status: 'waiting', received: 0, size: 1000, relayed: false, ...d },
  }
}

beforeEach(() => {
  fake.downloads = {}
  fake.uploads = {}
  fake.secure = true
})

describe('FileCard downloader', () => {
  it('offers Download before anything is asked', () => {
    const html = render(message())
    expect(html).toContain('data-testid="file-download"')
    expect(html).not.toContain('disabled=""')
  })

  it('says it is waiting for the sender, with Cancel', () => {
    withDownload({ status: 'waiting' })
    const html = render(message())
    expect(html).toContain('Waiting for Ana…')
    expect(html).toContain('data-testid="file-cancel"')
    expect(html).not.toContain('data-testid="file-download"')
  })

  it('says Connecting… while the sender answers', () => {
    withDownload({ status: 'connecting' })
    expect(render(message())).toContain('Connecting…')
  })

  it('shows a progress bar with the percent and Cancel while receiving', () => {
    withDownload({ status: 'receiving', received: 250 })
    const html = render(message())
    expect(html).toContain('role="progressbar"')
    expect(html).toContain('aria-valuenow="25"')
    expect(html).toContain('>25%<')
    expect(html).toContain('data-testid="file-cancel"')
    expect(html).not.toContain('file-relayed')
  })

  it('notes that it goes through the server, encrypted, when relayed', () => {
    withDownload({ status: 'receiving', received: 500, relayed: true })
    expect(render(message())).toContain('via Codehop’s server, encrypted')
  })

  it('says Downloaded and keeps Download available', () => {
    withDownload({ status: 'done', received: 1000 })
    const html = render(message())
    expect(html).toContain('Downloaded')
    expect(html).toContain('data-testid="file-download"')
    expect(html).not.toContain('disabled=""')
  })

  it('shows the error with Retry when a download failed', () => {
    withDownload({ status: 'failed', error: 'Download failed: the file didn’t arrive intact.' })
    const html = render(message())
    expect(html).toContain('Download failed: the file didn’t arrive intact.')
    expect(html).toContain('data-testid="file-retry"')
  })

  it('explains an unavailable file, with Download disabled', () => {
    withDownload({ status: 'receiving', received: 100 })
    const html = render(message({ fileAvailable: false }))
    expect(html).toContain('No longer available — ask Ana to share it again.')
    expect(html).toContain('disabled=""')
    expect(html).not.toContain('file-cancel')
  })

  it('keeps saying Downloaded after the file becomes unavailable, with the note beside it', () => {
    withDownload({ status: 'done', received: 1000 })
    const html = render(message({ fileAvailable: false }))
    expect(html).toContain('Downloaded')
    expect(html).toContain('No longer available — ask Ana to share it again.')
    // Downloading it again needs the sender, so Download is off.
    expect(html).toContain('disabled=""')
    expect(html).not.toContain('file-retry')
  })

  it('says only the unavailable note when nothing was downloaded', () => {
    withDownload({ status: 'failed', error: 'Download failed. Try again.' })
    const html = render(message({ fileAvailable: false }))
    expect(html).not.toContain('Downloaded')
    expect(html).toContain('No longer available')
  })

  it('explains an insecure page, with Download disabled', () => {
    fake.secure = false
    const html = render(message())
    expect(html).toContain('Sharing files needs a secure (https) page.')
    expect(html).toContain('disabled=""')
  })
})

describe('FileCard own file', () => {
  it('says where it is shared from', () => {
    expect(render(message(), true)).toContain('Shared from this tab')
  })

  it('says no longer available once the file is gone, and still offers Stop sharing', () => {
    const html = render(message({ fileAvailable: false }), true)
    expect(html).toContain('No longer available')
    expect(html).not.toContain('Shared from')
    expect(html).toContain('data-testid="file-stop"')
  })
})
