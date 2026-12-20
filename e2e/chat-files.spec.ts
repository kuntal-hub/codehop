import { expect, test } from '@playwright/test'
import { pickFiles, twoPeople } from './helpers'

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
