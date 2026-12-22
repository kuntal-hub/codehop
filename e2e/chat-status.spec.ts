import { devices, expect, test, type Page } from '@playwright/test'
import { createRoom, joinByLink, newPage, twoPeople } from './helpers'

/** The ticks on messages, deleting on a phone, the emoji picker, and what chat mode remembers. */

async function send(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').fill(text)
  await page.getByRole('button', { name: 'Send message' }).click()
}

const ticks = (page: Page) => page.getByTestId('chat-status').last()

test('ticks: sent, delivered, read', async ({ browser }) => {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  await send(ana, 'anyone?')
  await expect(ticks(ana)).toHaveAttribute('data-status', 'sent')

  // Someone who joins later and reads it counts when nobody was there.
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ticks(ana)).toHaveAttribute('data-status', 'read')

  // Ben closes his chat: delivered, but not read until he opens it.
  await ben.getByRole('button', { name: 'Hide chat' }).click()
  await send(ana, 'are you there?')
  await expect(ticks(ana)).toHaveAttribute('data-status', 'delivered')
  await expect(ticks(ana)).toHaveAttribute('title', 'Delivered to Ben.')
  await ben.getByRole('button', { name: 'Show chat' }).click()
  await expect(ticks(ana)).toHaveAttribute('data-status', 'read')
  await expect(ticks(ana)).toHaveAttribute('title', 'Read by Ben.')

  // Known again after a reload.
  await ana.reload()
  await expect(ticks(ana)).toHaveAttribute('data-status', 'read')

  // Offline, Ben hasn't got it.
  await ben.context().setOffline(true)
  await expect(ana.getByTestId('status-members')).toContainText('1/')
  await send(ana, 'gone?')
  await expect(ticks(ana)).toHaveAttribute('data-status', 'sent')
  await ben.context().setOffline(false)
  await expect(ticks(ana)).toHaveAttribute('data-status', 'read', { timeout: 30_000 })
})

test('phone, normal view: deleting asks first, then deletes for everyone', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')
  await phone.getByTestId('mobile-nav-chat').click()
  await send(phone, 'oops')
  const mine = phone.getByTestId('chat-message').last()
  await mine.getByTestId('chat-text').tap()
  await mine.getByRole('button', { name: 'Delete' }).tap()
  const dialog = phone.getByRole('alertdialog')
  await expect(dialog).toContainText('Delete this message?')
  await dialog.getByRole('button', { name: 'Cancel' }).tap()
  await expect(ana.getByTestId('chat-text').last()).toHaveText('oops')

  await mine.getByTestId('chat-text').tap()
  await mine.getByRole('button', { name: 'Delete' }).tap()
  await dialog.getByRole('button', { name: 'Delete' }).tap()
  await expect(mine.getByTestId('chat-deleted')).toBeVisible()
  await expect(ana.getByTestId('chat-deleted')).toBeVisible()
})

test('emoji picker: search, several at the cursor, recent ones', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  const input = ana.getByTestId('chat-input')
  await input.fill('hello world')
  await input.evaluate((el) => {
    ;(el as HTMLTextAreaElement).setSelectionRange(5, 5)
  })
  await ana.getByTestId('emoji-button').click()
  const picker = ana.getByTestId('emoji-picker')
  await picker.getByRole('button', { name: 'grinning face', exact: true }).click()
  await ana.getByTestId('emoji-search').fill('rocket')
  await ana.getByTestId('emoji-search').press('Enter')
  await expect(input).toHaveValue('hello😀🚀 world')
  await ana.keyboard.press('Escape')
  await expect(picker).toHaveCount(0)
  // The cursor is after what was inserted.
  await expect(input).toBeFocused()
  await ana.keyboard.type('!')
  await input.press('Enter')
  await expect(ben.getByTestId('chat-text').last()).toHaveText('hello😀🚀! world')

  await ana.getByTestId('emoji-button').click()
  const recent = picker.getByRole('region', { name: 'Recent' }).getByRole('button')
  await expect(recent).toHaveText(['🚀', '😀'])
})

test('chat mode: moving dots while someone types; emoji without the keyboard', async ({
  browser,
}) => {
  const { ana, code } = await twoPeople(browser)
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')
  await phone.getByTestId('mobile-nav-chat').click()
  await phone.getByTestId('enter-chat-mode').click()

  await ana.getByTestId('chat-input').pressSequentially('hi')
  const dots = phone.getByTestId('chat-mode-typing')
  await expect(dots).toBeVisible()
  await ana.getByTestId('chat-input').press('Enter')
  await expect(dots).toHaveCount(0)
  await ana.getByTestId('chat-input').pressSequentially('and')
  await expect(dots).toBeInViewport()

  await phone.getByTestId('emoji-button').tap()
  await phone.getByRole('button', { name: 'grinning face', exact: true }).tap()
  await expect(phone.getByTestId('chat-input')).toHaveValue('😀')
  await expect(phone.getByTestId('chat-input')).not.toBeFocused()
  await phone.keyboard.press('Escape')
  await phone.getByRole('button', { name: 'Send message' }).tap()
  await expect(ana.getByTestId('chat-text').last()).toHaveText('😀')
})

test('chat mode is remembered: Exit is for this room, the next one opens in it', async ({
  browser,
}) => {
  const { code } = await twoPeople(browser)
  const other = await newPage(browser)
  const second = await createRoom(other, 'Olga')

  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')
  await phone.getByTestId('mobile-nav-chat').click()
  await phone.getByTestId('enter-chat-mode').click()
  await phone.getByTestId('exit-chat-mode').click()
  await expect(phone.getByTestId('mobile-shell')).toBeVisible()
  // Still out of it after a reload of the same room.
  await phone.reload()
  await expect(phone.getByTestId('mobile-shell')).toBeVisible()

  await phone.goto(`/r/${second}`)
  await phone.getByRole('button', { name: 'Join room' }).click()
  await expect(phone.getByTestId('chat-mode')).toBeVisible()

  // Turned off in the settings, rooms open in the normal view.
  await phone.getByTestId('exit-chat-mode').click()
  await phone.getByTestId('mobile-nav-more').click()
  await expect(phone.getByTestId('setting-chat-mode')).toBeChecked()
  await phone.getByTestId('setting-chat-mode').uncheck()
  await phone.goto(`/r/${code}`)
  await phone.getByRole('button', { name: 'Join room' }).click()
  await expect(phone.getByTestId('mobile-shell')).toBeVisible()
})
