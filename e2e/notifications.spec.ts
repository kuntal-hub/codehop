import { expect, test, type Page } from '@playwright/test'
import { twoPeople } from './helpers'

// History that arrives right after joining (a restore or an import) never notifies: wait it out.
const SETTLE_MS = 10_500

async function send(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').fill(text)
  await page.getByTestId('chat-input').press('Enter')
}

test('chat while chat is hidden: a toast and an unread entry in the bell', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ben.waitForTimeout(SETTLE_MS)
  const bell = ben.getByTestId('notification-bell')

  // Chat on screen: nothing to notify.
  await send(ana, 'can you see this?')
  await expect(ben.getByTestId('chat-message').last()).toContainText('can you see this?')
  await expect(bell).not.toContainText(/\d/)

  await ben.getByRole('button', { name: 'Hide chat' }).click()
  await send(ana, 'hello there')
  const toast = ben.locator('[data-sonner-toast]').filter({ hasText: 'hello there' })
  await expect(toast).toContainText('Ana')
  await expect(toast.getByRole('button', { name: 'Open chat' })).toBeVisible()
  await expect(bell).toContainText('1')

  await bell.click()
  const items = ben.getByTestId('notification-item')
  await expect(items).toHaveCount(1)
  await expect(items.first()).toContainText('hello there')
  await expect(bell).not.toContainText(/\d/)

  await ben.getByTestId('notifications-clear').click()
  await expect(ben.getByTestId('notification-list')).toContainText('No notifications')
})

test('do not disturb keeps notifications in the list without a toast', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ben.waitForTimeout(SETTLE_MS)
  await ben.getByRole('button', { name: 'Hide chat' }).click()

  const bell = ben.getByTestId('notification-bell')
  await bell.click()
  await ben.getByTestId('notifications-dnd').click()
  await ben.keyboard.press('Escape')

  await send(ana, 'quiet please')
  await expect(bell).toContainText('1')
  await expect(ben.locator('[data-sonner-toast]').filter({ hasText: 'quiet please' })).toHaveCount(
    0,
  )
})
