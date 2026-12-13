import { expect, test, type Page } from '@playwright/test'
import { newPage, twoPeople } from './helpers'

/** Test-only endpoint (ENABLE_TEST_RESET=1): the server forgets everything, like a restart. */
const RESTART_URL = 'http://localhost:8787/__test/restart'

async function editorText(page: Page): Promise<string> {
  const text = await page.getByTestId('editor-pane').locator('.view-lines').innerText()
  return text.replace(/\u00a0/g, ' ').trimEnd()
}

async function waitForEditor(page: Page): Promise<void> {
  await expect(page.getByTestId('editor-loading')).toHaveCount(0)
  await expect(page.getByTestId('monaco-editor')).toBeVisible()
}

async function sendChat(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').fill(text)
  await page.getByTestId('chat-input').press('Enter')
}

test('a server restart is invisible: chat, tabs, the lock and the host come back', async ({
  browser,
  request,
}) => {
  const { ana, ben, code } = await twoPeople(browser)
  await sendChat(ana, 'said before the restart')
  await expect(ben.getByTestId('chat-message').last()).toContainText('said before the restart')

  await ana.getByRole('button', { name: 'New tab' }).first().click()
  await waitForEditor(ana)
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  await ana.keyboard.type('const kept = true')
  await waitForEditor(ben)
  await expect.poll(() => editorText(ben)).toBe('const kept = true')
  await ana.getByTestId('tab-lock').click()
  await expect(ben.getByTestId('editor-tab')).toHaveAttribute('data-locked', 'true')

  expect((await request.post(RESTART_URL)).status()).toBe(204)

  // Both reconnect and rebuild the room from their copies.
  for (const page of [ana, ben]) {
    await expect(page.getByTestId('connection')).toHaveText('Connected', { timeout: 15_000 })
    await expect(page).toHaveURL(`/room/${code}`)
    await expect(page.getByTestId('status-members')).toContainText('2/')
  }
  await expect(ben.getByTestId('editor-tab')).toHaveAttribute('data-locked', 'true')
  await expect.poll(() => editorText(ben)).toBe('const kept = true')
  await expect(ana.getByTestId('chat-message')).toHaveCount(1)

  // Ana is still the host: she has the host's actions on Ben.
  await ana.getByTestId('activity-people').click()
  await expect(ana.getByTestId('member-actions')).toHaveCount(1)

  // A page without a copy (refreshed) gets the restored room, history included.
  await ben.reload()
  await expect(ben.getByTestId('chat-message').last()).toContainText('said before the restart', {
    timeout: 15_000,
  })
  await expect(ben.getByTestId('chat-message')).toHaveCount(1)
  await sendChat(ben, 'after the restart')
  await expect(ana.getByTestId('chat-message').last()).toContainText('after the restart')
})

test('explains the wait while the server is waking up', async ({ browser }) => {
  const page = await newPage(browser)
  // A server that accepts the socket but never answers: like Render starting the instance.
  await page.routeWebSocket(/\/control$/, () => undefined)
  await page.goto('/')
  await expect(page.getByTestId('wake-banner')).toBeVisible({ timeout: 10_000 })
  await expect(page.getByTestId('connection')).toContainText('Waking server (~1 min)… 0:0')
})

test('a page hidden for 10 minutes lets go of the server, and comes back when shown', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)
  // Ana's page: control visibility and time.
  await ana.evaluate(() => {
    const w = window as unknown as { __hidden: boolean }
    w.__hidden = false
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (w.__hidden ? 'hidden' : 'visible'),
    })
  })
  await ana.clock.install()
  const setHidden = (hidden: boolean) =>
    ana.evaluate((h) => {
      ;(window as unknown as { __hidden: boolean }).__hidden = h
      document.dispatchEvent(new Event('visibilitychange'))
    }, hidden)

  await setHidden(true)
  await ana.clock.fastForward('09:00')
  await expect(ben.getByTestId('status-members')).toContainText('2/')
  await ana.clock.fastForward('01:30')
  // Ana's sockets are closed: Ben sees her go offline.
  await expect(ben.getByTestId('status-members')).toContainText('1/')

  await setHidden(false)
  await expect(ana.getByTestId('connection')).toHaveText('Connected', { timeout: 15_000 })
  await expect(ben.getByTestId('status-members')).toContainText('2/')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
})
