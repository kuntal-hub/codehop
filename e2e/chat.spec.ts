import { expect, test } from '@playwright/test'
import { pasteIntoChat, twoPeople } from './helpers'

test('send, edit and delete round-trip between two people', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)

  await ana.getByTestId('chat-input').fill('hello **world**')
  await ana.getByTestId('chat-input').press('Enter')
  await expect(ana.getByTestId('chat-input')).toHaveValue('')

  const benMsg = ben.getByTestId('chat-message').last()
  await expect(benMsg.getByTestId('chat-author')).toHaveText('Ana')
  await expect(benMsg.getByTestId('chat-text')).toHaveText('hello world')
  await expect(benMsg.locator('strong')).toHaveText('world')
  // Ben may not edit Ana's message.
  await benMsg.hover()
  await expect(benMsg.getByRole('button', { name: 'Edit' })).toHaveCount(0)

  // Ana edits.
  const anaMsg = ana.getByTestId('chat-message').last()
  await anaMsg.hover()
  await anaMsg.getByRole('button', { name: 'Edit' }).click()
  await ana.getByLabel('Edit message').fill('hello there')
  await ana.getByLabel('Edit message').press('Enter')
  await expect(benMsg.getByTestId('chat-text')).toHaveText('hello there')
  await expect(benMsg.getByTestId('chat-edited')).toBeVisible()

  // Ana deletes (two clicks to confirm).
  await anaMsg.hover()
  await anaMsg.getByRole('button', { name: 'Delete' }).click()
  await ana.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(benMsg.getByTestId('chat-deleted')).toHaveText('Message deleted')
  await expect(anaMsg.getByTestId('chat-deleted')).toBeVisible()
})

test('reply to a message: quote, jump to the original, cancel with Esc', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ana.getByTestId('chat-input').fill('which port does the server use?')
  await ana.getByTestId('chat-input').press('Enter')

  const original = ben.getByTestId('chat-message').last()
  await expect(original.getByTestId('chat-text')).toHaveText('which port does the server use?')
  await original.hover()
  await original.getByRole('button', { name: 'Reply' }).click()
  const bar = ben.getByTestId('chat-reply-bar')
  await expect(bar).toContainText('Replying to Ana')
  await expect(bar).toContainText('which port does the server use?')
  // Esc cancels; Reply again and send.
  await expect(ben.getByTestId('chat-input')).toBeFocused()
  await ben.getByTestId('chat-input').press('Escape')
  await expect(bar).toHaveCount(0)
  await original.hover()
  await original.getByRole('button', { name: 'Reply' }).click()
  await ben.getByTestId('chat-input').fill('8787')
  await ben.getByTestId('chat-input').press('Enter')
  await expect(bar).toHaveCount(0)

  const reply = ana.getByTestId('chat-message').last()
  await expect(reply.getByTestId('chat-text')).toHaveText('8787')
  const quote = reply.getByTestId('chat-reply-quote')
  await expect(quote).toContainText('You')
  await expect(quote).toContainText('which port does the server use?')
  await quote.click()
  await expect(ana.getByTestId('chat-message').first()).toHaveClass(/chat-flash/)

  // The quote follows edits and deletion of the original.
  const anaOriginal = ana.getByTestId('chat-message').first()
  await anaOriginal.hover()
  await anaOriginal.getByRole('button', { name: 'Delete' }).click()
  await ana.getByRole('alertdialog').getByRole('button', { name: 'Delete' }).click()
  await expect(ben.getByTestId('chat-reply-quote').last()).toContainText('Message deleted')
})

test('code blocks are highlighted and copy with one click', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  const input = ben.getByTestId('chat-input')
  await input.fill('```ts\nconst answer: number = 42\n```')
  await input.press('Control+Enter')

  const block = ana.getByTestId('code-block').last()
  await expect(block).toContainText('const answer: number = 42')
  await expect(block).toContainText('ts')
  await expect(block.locator('.shiki-tok').first()).toBeVisible()

  await block.getByRole('button', { name: 'Copy code' }).click()
  await expect
    .poll(() => ana.evaluate(() => navigator.clipboard.readText()))
    .toBe('const answer: number = 42')
})

test('a message can be copied raw', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ben.getByTestId('chat-input').fill('see `npm i` **now**')
  await ben.getByTestId('chat-input').press('Enter')
  const msg = ana.getByTestId('chat-message').last()
  await expect(msg.getByTestId('chat-text')).toContainText('now')
  await msg.hover()
  await msg.getByRole('button', { name: 'Copy message' }).click()
  await expect
    .poll(() => ana.evaluate(() => navigator.clipboard.readText()))
    .toBe('see `npm i` **now**')
})

test('pasted code is wrapped in a fence, with undo', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  const code = 'def add(a, b):\n    return a + b'
  const input = ana.getByTestId('chat-input')

  await pasteIntoChat(ana, code)
  await expect(input).toHaveValue('```python\n' + code + '\n```')
  await ana.getByTestId('paste-undo').getByRole('button', { name: 'Undo' }).click()
  await expect(input).toHaveValue(code)

  await input.fill('')
  await pasteIntoChat(ana, code)
  await input.press('Control+Enter')
  const block = ben.getByTestId('code-block').last()
  await expect(block).toContainText('python')
  await expect(block).toContainText('return a + b')
})

test('Enter inside an open code fence inserts a newline instead of sending', async ({
  browser,
}) => {
  const { ana } = await twoPeople(browser)
  const input = ana.getByTestId('chat-input')
  await input.fill('```js')
  await input.press('Enter')
  await expect(input).toHaveValue('```js\n')
  await expect(ana.getByTestId('chat-message')).toHaveCount(0)
})

test('typing indicator and auto-copy toast', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ana.getByTestId('auto-copy-toggle').click()
  await expect(ana.getByTestId('auto-copy-toggle')).toHaveAttribute('aria-pressed', 'true')

  await ben.getByTestId('chat-input').pressSequentially('hi Ana')
  await expect(ana.getByText('Ben is typing…')).toBeVisible()
  await ben.getByTestId('chat-input').press('Enter')

  // Copied directly if the page has focus, otherwise offered with a Copy button.
  await expect(
    ana.getByText(/^(Copied message from Ben|New message from Ben)$/).first(),
  ).toBeVisible()
})

test('messages sent while offline are delivered after reconnecting', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ben.context().setOffline(true)
  await expect(ben.getByTestId('connection')).not.toHaveText('Connected')
  await ben.getByTestId('chat-input').fill('sent from a tunnel')
  await ben.getByTestId('chat-input').press('Enter')
  await expect(ben.getByTestId('chat-pending')).toBeVisible()

  await ben.context().setOffline(false)
  await expect(ben.getByTestId('connection')).toHaveText('Connected', { timeout: 15_000 })
  await expect(ben.getByTestId('chat-pending')).toHaveCount(0)
  await expect(ana.getByTestId('chat-text').last()).toHaveText('sent from a tunnel')
  await expect(ana.getByTestId('chat-message')).toHaveCount(1)
})
