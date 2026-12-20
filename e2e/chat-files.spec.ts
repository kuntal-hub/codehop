import { readFileSync } from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { pickFiles, twoPeople } from './helpers'

/** Bytes that differ along the file, so a lost, repeated or reordered chunk shows. */
function sampleBytes(size: number): Buffer {
  const bytes = Buffer.alloc(size)
  for (let i = 0; i < size; i++) bytes[i] = (i * 31 + (i >> 8) * 7 + (i >> 16)) & 0xff
  return bytes
}

/** Clicks Download on the first file card and returns the bytes the browser saved. */
async function downloadAndRead(page: Page): Promise<Buffer> {
  const saved = page.waitForEvent('download')
  await page.getByTestId('file-download').click()
  const path = await (await saved).path()
  return readFileSync(path)
}

const notes = {
  name: 'notes.txt',
  mimeType: 'text/plain',
  buffer: Buffer.from('some notes for Ben'),
}

test('a shared file appears as a card for everyone', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  // The picker is opened by the paperclip; its input is hidden, so it can't be clicked itself.
  await pickFiles(ana, 'chat-attach', [notes])

  const forBen = ben.getByTestId('file-card')
  await expect(forBen.getByTestId('file-name')).toHaveText('notes.txt')
  await expect(forBen.getByTestId('file-size')).toHaveText('18 B')
  await expect(forBen.getByTestId('file-download')).toBeEnabled()

  const forAna = ana.getByTestId('file-card')
  await expect(forAna.getByTestId('file-name')).toHaveText('notes.txt')
  await expect(forAna.getByTestId('file-status')).toContainText('Shared from this tab')
  await expect(forAna.getByTestId('file-stop')).toHaveText('Stop sharing')
  await expect(ben.getByTestId('chat-pending')).toHaveCount(0)
})

test('Stop sharing removes the card for everyone', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [notes])
  await expect(ben.getByTestId('file-card')).toBeVisible()

  await ana.getByTestId('file-stop').click()

  await expect(ana.getByTestId('file-card')).toHaveCount(0)
  await expect(ben.getByTestId('file-card')).toHaveCount(0)
  await expect(ben.getByTestId('chat-deleted')).toBeVisible()
})

test('the sender’s files come back after their connection drops', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [notes])
  const download = ben.getByTestId('file-download')
  await expect(download).toBeEnabled()

  await ana.context().setOffline(true)
  await expect(ben.getByTestId('file-status')).toHaveText(
    'No longer available — ask Ana to share it again.',
  )
  await expect(download).toBeDisabled()

  await ana.context().setOffline(false)
  await expect(download).toBeEnabled({ timeout: 30_000 })
  await expect(ben.getByTestId('file-status')).toHaveCount(0)
  await expect(ana.getByTestId('file-status')).toContainText('Shared from this tab')
})

test('a file over 25 MB is refused', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [
    {
      name: 'big.bin',
      mimeType: 'application/octet-stream',
      buffer: Buffer.alloc(25 * 1024 * 1024 + 1),
    },
  ])
  await expect(ana.getByText('big.bin is larger than 25 MB.')).toBeVisible()
  await expect(ana.getByTestId('file-card')).toHaveCount(0)
  await expect(ben.getByTestId('file-card')).toHaveCount(0)
})

test('an empty file is refused', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [
    { name: 'empty.txt', mimeType: 'text/plain', buffer: Buffer.alloc(0) },
  ])
  await expect(ana.getByText('That file is empty.')).toBeVisible()
  await expect(ana.getByTestId('file-card')).toHaveCount(0)
})

test('a file can be pasted, dropped, or shared from the palette', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)

  // Pasted into the chat box.
  await ana.getByTestId('chat-input').focus()
  await ana.getByTestId('chat-input').evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['pasted'], 'pasted.txt', { type: 'text/plain' }))
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  })
  await expect(ben.getByTestId('file-name')).toHaveText(['pasted.txt'])

  // Dropped on the chat panel, which shows an overlay while a file is dragged over it.
  const panel = ana.getByTestId('chat-input')
  const dropped = await ana.evaluateHandle(() => {
    const data = new DataTransfer()
    data.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }))
    return data
  })
  await panel.dispatchEvent('dragenter', { dataTransfer: dropped })
  await expect(ana.getByTestId('chat-drop-overlay')).toHaveText('Drop to share in chat')
  await panel.dispatchEvent('drop', { dataTransfer: dropped })
  await expect(ana.getByTestId('chat-drop-overlay')).toHaveCount(0)
  await expect(ben.getByTestId('file-name')).toHaveText(['pasted.txt', 'dropped.txt'])

  // From the command palette.
  await ana.keyboard.press('F1')
  await ana.getByTestId('palette-input').fill('Share a file')
  const chooser = ana.waitForEvent('filechooser')
  await ana.keyboard.press('Enter')
  await (await chooser).setFiles([notes])
  await expect(ben.getByTestId('file-name')).toHaveText(['pasted.txt', 'dropped.txt', 'notes.txt'])
})

test('a file downloads directly and is saved with the original bytes', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  const bytes = sampleBytes(300 * 1024)
  await pickFiles(ana, 'chat-attach', [
    { name: 'data.bin', mimeType: 'application/octet-stream', buffer: bytes },
  ])
  await expect(ben.getByTestId('file-download')).toBeEnabled()

  const saved = await downloadAndRead(ben)

  expect(saved.equals(bytes)).toBe(true)
  const card = ben.getByTestId('file-card')
  await expect(card.getByTestId('file-status')).toHaveText('Downloaded')
  await expect(card.getByTestId('file-relayed')).toHaveCount(0)
  // Download stays available for another copy.
  await expect(card.getByTestId('file-download')).toBeEnabled()
})

test('a file downloads over the encrypted relay', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  // Skips the direct attempt, as if the two browsers could not reach each other.
  await ben.evaluate(() => {
    localStorage.setItem('cs.test.forceRelay', '1')
  })
  await ben.reload()
  await expect(ben.getByTestId('chat-input')).toBeVisible()
  const bytes = sampleBytes(300 * 1024)
  await pickFiles(ana, 'chat-attach', [
    { name: 'data.bin', mimeType: 'application/octet-stream', buffer: bytes },
  ])
  await expect(ben.getByTestId('file-download')).toBeEnabled()

  const saved = await downloadAndRead(ben)

  expect(saved.equals(bytes)).toBe(true)
  const card = ben.getByTestId('file-card')
  await expect(card.getByTestId('file-status')).toHaveText('Downloaded')
  await expect(card.getByTestId('file-relayed')).toHaveText('via Codehop’s server, encrypted')
})

test('the sender leaving makes the card unavailable', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [notes])
  await expect(ben.getByTestId('file-download')).toBeEnabled()

  await ana.getByTestId('activity-leave').click()
  await ana.getByRole('alertdialog').getByRole('button', { name: 'Leave' }).click()

  await expect(ben.getByTestId('file-status')).toHaveText(
    'No longer available — ask Ana to share it again.',
  )
  await expect(ben.getByTestId('file-download')).toBeDisabled()
})

test('a download can be cancelled', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [
    {
      name: 'large.bin',
      mimeType: 'application/octet-stream',
      buffer: sampleBytes(20 * 1024 * 1024),
    },
  ])
  const card = ben.getByTestId('file-card')
  await expect(card.getByTestId('file-download')).toBeEnabled()
  let saved = false
  ben.on('download', () => {
    saved = true
  })

  await card.getByTestId('file-download').click()
  await expect(card.getByTestId('file-progress')).toBeVisible()
  await card.getByTestId('file-cancel').click()

  await expect(card.getByTestId('file-download')).toBeEnabled()
  await expect(card.getByTestId('file-progress')).toHaveCount(0)
  await expect(card.getByTestId('file-status')).toHaveCount(0)
  // Nothing was saved, and the sender's card is not stuck sending.
  await expect(ana.getByTestId('file-sending')).toHaveCount(0)
  expect(saved).toBe(false)
})

test('chat export lists a shared file as text', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [notes])
  await expect(ben.getByTestId('file-card')).toBeVisible()

  await ben.getByTestId('activity-export').click()
  const downloading = ben.waitForEvent('download')
  await ben
    .getByTestId('export-menu')
    .getByRole('menuitem', { name: /Markdown/ })
    .click()
  const markdown = readFileSync(await (await downloading).path(), 'utf8')

  expect(markdown).toContain('\u{1F4CE} notes.txt (18 B)')
  // The contents are never part of the export.
  expect(markdown).not.toContain('some notes for Ben')
})

test('your own card says no longer available after you reload', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await pickFiles(ana, 'chat-attach', [notes])
  await expect(ben.getByTestId('file-card')).toBeVisible()

  await ana.reload()

  const own = ana.getByTestId('file-card')
  await expect(own.getByTestId('file-status')).toHaveText('No longer available')
  await own.getByTestId('file-stop').click()
  await expect(ana.getByTestId('file-card')).toHaveCount(0)
})
