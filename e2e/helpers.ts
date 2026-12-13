import { expect, type Browser, type Page } from '@playwright/test'

export async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: 'http://localhost:4173',
  })
  return context.newPage()
}

export async function setName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name (shown to others)').fill(name)
}

/** Host creates a room; returns the room code. */
export async function createRoom(page: Page, name: string): Promise<string> {
  await page.goto('/')
  await expect(page.getByTestId('connection')).toHaveText('Connected')
  await setName(page, name)
  await page.getByRole('button', { name: 'Create room' }).click()
  await expect(page).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  return new URL(page.url()).pathname.split('/').pop() ?? ''
}

export async function joinByLink(page: Page, code: string, name: string): Promise<void> {
  await page.goto(`/r/${code}`)
  await setName(page, name)
  await page.getByRole('button', { name: 'Join room' }).click()
  await expect(page).toHaveURL(`/room/${code}`)
}

/** Two people in one room: Ana (host) and Ben. */
export async function twoPeople(browser: Browser): Promise<{ ana: Page; ben: Page; code: string }> {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  return { ana, ben, code }
}

/** Fires a real paste event with the given text on the chat input. */
export async function pasteIntoChat(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').focus()
  await page.getByTestId('chat-input').evaluate((el, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, text)
}
