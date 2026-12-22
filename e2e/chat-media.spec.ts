import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { pickFiles, twoPeople } from './helpers'

/** Pictures and videos in the chat, and downloading files automatically. */

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FABJADveWkH6oAAAAAElFTkSuQmCC',
  'base64',
)
const picture = { name: 'red square.png', mimeType: 'image/png', buffer: PNG }
const notes = { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('some notes') }

/** Half a second of a moving square, recorded by the browser itself. */
async function makeVideo(page: Page): Promise<Buffer> {
  const base64 = await page.evaluate(async () => {
    const canvas = document.createElement('canvas')
    canvas.width = 160
    canvas.height = 90
    const pen = canvas.getContext('2d')
    const recorder = new MediaRecorder(canvas.captureStream(20), { mimeType: 'video/webm' })
    const parts: Blob[] = []
    recorder.ondataavailable = (e) => parts.push(e.data)
    const stopped = new Promise((done) => (recorder.onstop = done))
    recorder.start()
    for (let i = 0; i < 12; i++) {
      if (pen) {
        pen.fillStyle = i % 2 === 0 ? 'red' : 'blue'
        pen.fillRect(0, 0, 160, 90)
      }
      await new Promise((done) => setTimeout(done, 50))
    }
    recorder.stop()
    await stopped
    const bytes = new Uint8Array(await new Blob(parts).arrayBuffer())
    let text = ''
    for (const b of bytes) text += String.fromCharCode(b)
    return btoa(text)
  })
  return Buffer.from(base64, 'base64')
}

const naturalWidth = (page: Page) =>
  page.getByTestId('media-image').evaluate((el) => (el as HTMLImageElement).naturalWidth)

async function openSettings(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByTestId('chat-files-settings')).toBeVisible()
}

test('a picture shows in the chat, opens large, and can be downloaded', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [picture])
  await expect.poll(() => naturalWidth(ana)).toBe(10)
  await expect.poll(() => naturalWidth(ben)).toBe(10)
  await expect(ben.getByTestId('file-name')).toHaveText('red square.png')

  const saved = ben.waitForEvent('download')
  await ben.getByTestId('file-download').click()
  const file = await saved
  expect(file.suggestedFilename()).toBe('red square.png')
  expect(readFileSync(await file.path()).equals(PNG)).toBe(true)

  await ben.getByTestId('media-open').click()
  await expect(ben.getByTestId('media-viewer').getByRole('img')).toBeVisible()
  await ben.keyboard.press('Escape')
  await expect(ben.getByTestId('media-viewer')).toHaveCount(0)

  // Still there after the sender is gone, because this page has it.
  await ana.close()
  await expect.poll(() => naturalWidth(ben)).toBe(10)
})

test('deleting a picture takes it out of the chat, also while it is open large', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [picture])
  await ben.getByTestId('media-open').click()
  await expect(ben.getByTestId('media-viewer')).toBeVisible()

  const mine = ana.getByTestId('chat-message').last()
  await mine.hover()
  await mine.getByRole('button', { name: 'Delete' }).click()
  await ana.getByRole('alertdialog').getByRole('button', { name: 'Stop sharing' }).click()
  await expect(ben.getByTestId('media-viewer')).toHaveCount(0)
  await expect(ben.getByTestId('chat-deleted')).toBeVisible()
  await expect(ben.getByTestId('media-image')).toHaveCount(0)
})

test('a video plays in the chat; an SVG stays a file', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  const video = { name: 'clip.webm', mimeType: 'video/webm', buffer: await makeVideo(ana) }
  const svg = {
    name: 'drawing.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
  }
  await pickFiles(ana, 'chat-attach', [video, svg])
  const player = ben.getByTestId('media-video')
  await expect.poll(() => player.evaluate((el) => (el as HTMLVideoElement).videoWidth)).toBe(160)
  await player.evaluate((el) => (el as HTMLVideoElement).play())
  await expect
    .poll(() => player.evaluate((el) => (el as HTMLVideoElement).currentTime))
    .toBeGreaterThan(0.1)
  await expect(ben.getByTestId('file-card')).toHaveCount(1)
  await expect(ben.getByTestId('file-card').getByTestId('file-name')).toHaveText('drawing.svg')
})

test('a damaged picture falls back to the file card', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [{ ...picture, buffer: Buffer.from('not a picture') }])
  await expect(ben.getByTestId('file-card').getByTestId('file-name')).toHaveText('red square.png')
  await expect(ben.getByTestId('media-image')).toHaveCount(0)
})

test('with pictures turned off, each one loads when asked', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await openSettings(ben)
  await ben.getByTestId('setting-show-media').uncheck()
  await pickFiles(ana, 'chat-attach', [picture])
  await expect(ben.getByTestId('media-load')).toHaveText('Show picture')
  await ben.waitForTimeout(500)
  await expect(ben.getByTestId('media-image')).toHaveCount(0)
  await ben.getByTestId('media-load').click()
  await expect.poll(() => naturalWidth(ben)).toBe(10)
})

test('auto-download saves the picked kinds up to the size, and is remembered', async ({
  browser,
}) => {
  const { ana, ben, code } = await twoPeople(browser)
  const names: string[] = []
  ben.on('download', (d) => names.push(d.suggestedFilename()))

  // Off until it is turned on.
  await pickFiles(ana, 'chat-attach', [{ ...notes, name: 'before.txt' }])
  await expect(ben.getByTestId('file-card')).toBeVisible()

  await openSettings(ben)
  await expect(ben.getByTestId('setting-auto-image')).toHaveCount(0)
  await ben.getByTestId('setting-auto-download').check()
  await ben.getByTestId('setting-auto-image').uncheck()
  await ben.getByTestId('setting-auto-size').selectOption('1')

  // The settings survive a reload and a new room, and old files aren't saved again.
  await ben.reload()
  await openSettings(ben)
  await expect(ben.getByTestId('setting-auto-download')).toBeChecked()
  await expect(ben.getByTestId('setting-auto-image')).not.toBeChecked()
  await expect(ben.getByTestId('setting-auto-document')).toBeChecked()
  await expect(ben.getByTestId('setting-auto-size')).toHaveValue('1')
  await expect(ben).toHaveURL(`/room/${code}`)

  await pickFiles(ana, 'chat-attach', [
    picture,
    { ...notes, name: 'big.txt', buffer: Buffer.alloc(1024 * 1024 + 1, 'a') },
    { ...notes, name: 'tool.exe' },
    notes,
  ])
  await expect(ben.getByText('tool.exe')).toBeVisible()
  await expect.poll(() => names).toEqual(['notes.txt'])
  await ben.waitForTimeout(1000)
  expect(names).toEqual(['notes.txt'])
})

test('auto-download in two tabs of one person saves one copy', async ({ browser }) => {
  const { ana, ben, code } = await twoPeople(browser)
  await openSettings(ben)
  await ben.getByTestId('setting-auto-download').check()
  const second = await ben.context().newPage()
  // This browser knows Ben's name already.
  await second.goto(`/r/${code}`)
  await second.getByRole('button', { name: 'Join room' }).click()
  await expect(second.getByTestId('chat-input')).toBeVisible()
  let count = 0
  for (const page of [ben, second]) page.on('download', () => count++)
  await pickFiles(ana, 'chat-attach', [notes])
  await expect.poll(() => count).toBe(1)
  await ben.waitForTimeout(1000)
  expect(count).toBe(1)
})
