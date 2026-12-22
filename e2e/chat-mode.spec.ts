import { devices, expect, test, type Browser, type Locator, type Page } from '@playwright/test'
import { joinByLink, twoPeople } from './helpers'

async function phoneIn(browser: Browser, code: string): Promise<Page> {
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')
  await expect(phone.getByTestId('mobile-shell')).toBeVisible()
  return phone
}

async function send(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
}

/** A real one-finger touch from the middle of `target`, moving by (dx, dy), then lifted. */
async function touch(
  page: Page,
  target: Locator,
  { dx = 0, dy = 0, holdMs = 0 }: { dx?: number; dy?: number; holdMs?: number },
): Promise<void> {
  const box = await target.boundingBox()
  if (!box) throw new Error('nothing to touch')
  const cdp = await page.context().newCDPSession(page)
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  const steps = dx === 0 && dy === 0 ? 0 : 8
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: x + (dx * i) / steps, y: y + (dy * i) / steps }],
    })
  }
  if (holdMs > 0) await page.waitForTimeout(holdMs)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cdp.detach()
}

test('chat mode: turn it on in Settings, chat, and leave with one tap', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const phone = await phoneIn(browser, code)

  await phone.getByTestId('mobile-nav-more').click()
  await phone.getByTestId('setting-chat-mode').click()
  await expect(phone.getByTestId('chat-mode')).toBeVisible()
  // Nothing but the chat.
  await expect(phone.getByTestId('mobile-shell')).toHaveCount(0)
  await expect(phone.getByRole('navigation')).toHaveCount(0)
  await expect(phone.getByTestId('status-members')).toHaveCount(0)
  await expect(phone.getByTestId('chat-mode-status')).toHaveText('3 online')

  await send(phone, 'hello from chat mode')
  await expect(ana.getByTestId('chat-message').last()).toContainText('hello from chat mode')
  await ana.getByTestId('chat-input').pressSequentially('hi')
  await expect(phone.getByTestId('chat-mode-status')).toHaveText('Ana is typing…')

  // Still on after a reload; a half-written message survives leaving.
  await phone.reload()
  await expect(phone.getByTestId('chat-mode')).toBeVisible()
  await phone.getByTestId('chat-input').fill('half-written')
  const exit = phone.getByTestId('exit-chat-mode')
  expect((await exit.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44)
  await exit.click()
  await expect(phone.getByTestId('mobile-shell')).toBeVisible()
  await expect(phone.getByTestId('mobile-nav-chat')).toHaveAttribute('aria-current', 'page')
  await expect(phone.getByTestId('chat-input')).toHaveValue('half-written')
  // The Chat view has a way back in.
  await phone.getByTestId('enter-chat-mode').click()
  await expect(phone.getByTestId('chat-mode')).toBeVisible()
})

test('chat mode: swipe to reply, hold for edit and delete', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const phone = await phoneIn(browser, code)
  await phone.getByTestId('mobile-nav-chat').click()
  await phone.getByTestId('enter-chat-mode').click()

  await ana.getByTestId('chat-input').fill('lunch at one?')
  await ana.getByTestId('chat-input').press('Enter')
  const question = phone.getByTestId('chat-message').first()
  await expect(question).toContainText('lunch at one?')

  // A short or vertical drag does nothing; a long one to the right replies.
  await touch(phone, question.getByTestId('chat-text'), { dx: 30 })
  await touch(phone, question.getByTestId('chat-text'), { dx: 10, dy: 90 })
  await expect(phone.getByTestId('chat-reply-bar')).toHaveCount(0)
  await touch(phone, question.getByTestId('chat-text'), { dx: 110 })
  await expect(phone.getByTestId('chat-reply-bar')).toContainText('Replying to Ana')
  await expect(phone.getByTestId('chat-input')).toBeFocused()
  await send(phone, 'works for me')
  const reply = ana.getByTestId('chat-message').last()
  await expect(reply.getByTestId('chat-reply-quote')).toContainText('lunch at one?')

  // Someone else's message can't be edited or deleted.
  const sheet = phone.getByTestId('message-sheet')
  await touch(phone, question.getByTestId('chat-text'), { holdMs: 600 })
  await expect(sheet.getByRole('button', { name: 'Reply' })).toBeVisible()
  await expect(sheet.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  await expect(sheet.getByRole('button', { name: 'Delete…' })).toHaveCount(0)
  await phone.keyboard.press('Escape')
  await expect(sheet).toHaveCount(0)

  // Your own can.
  const mine = phone.getByTestId('chat-message').last().getByTestId('chat-text')
  await touch(phone, mine, { holdMs: 600 })
  await sheet.getByRole('button', { name: 'Edit' }).click()
  await expect(phone.getByTestId('chat-input')).toHaveValue('works for me')
  await expect(phone.getByTestId('chat-input')).toBeFocused()
  await phone.getByTestId('chat-input').fill('make it two')
  await phone.getByRole('button', { name: 'Save edit' }).click()
  await expect(reply.getByTestId('chat-text')).toHaveText('make it two')
  await expect(phone.getByTestId('chat-input')).toHaveValue('')

  await touch(phone, mine, { holdMs: 600 })
  await sheet.getByRole('button', { name: 'Delete…' }).click()
  await sheet.getByRole('button', { name: 'Delete for everyone' }).click()
  await expect(reply.getByTestId('chat-deleted')).toBeVisible()
})

test('chat mode: scrolled up, new messages are counted instead of jumping', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const phone = await phoneIn(browser, code)
  await phone.getByTestId('mobile-nav-chat').click()
  await phone.getByTestId('enter-chat-mode').click()
  await ana
    .getByTestId('chat-input')
    .fill(Array.from({ length: 60 }, (_, i) => `line ${i}`).join('\n\n'))
  await ana.getByTestId('chat-input').press('Enter')
  await send(phone, 'long one')

  const list = phone.getByTestId('chat-list')
  const fromBottom = () =>
    list.evaluate((el) => Math.round(el.scrollHeight - el.scrollTop - el.clientHeight))
  await expect.poll(fromBottom).toBeLessThan(5)
  // Reading back works even though the newest message is your own.
  await list.evaluate((el) => {
    el.scrollTop = 0
  })
  await expect(phone.getByTestId('chat-mode-to-bottom')).toBeVisible()
  await ana.getByTestId('chat-input').fill('are you there?')
  await ana.getByTestId('chat-input').press('Enter')
  await expect(phone.getByTestId('chat-mode-to-bottom')).toHaveText('1')
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0)
  await phone.getByTestId('chat-mode-to-bottom').click()
  await expect.poll(fromBottom).toBeLessThan(5)
  await expect(phone.getByTestId('chat-mode-to-bottom')).toHaveCount(0)
})
