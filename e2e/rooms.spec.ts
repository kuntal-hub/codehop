import { expect, test, type Browser, type Page } from '@playwright/test'

async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  return context.newPage()
}

async function setName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name (shown to others)').fill(name)
}

test('create a room, then join it by code and by link', async ({ browser }) => {
  // Host creates a room.
  const host = await newPage(browser)
  await host.goto('/')
  await expect(host.getByTestId('connection')).toHaveText('Connected')
  await setName(host, 'Ana')
  await host.getByRole('button', { name: 'Create room' }).click()
  await expect(host).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  const code = new URL(host.url()).pathname.split('/').pop() ?? ''
  const pretty = `${code.slice(0, 3)}-${code.slice(3)}`
  await expect(host.getByTestId('status-room-code')).toContainText(pretty)
  await expect(host.getByTestId('status-members')).toContainText('1/10')

  // Ben joins by typing the code (lowercase, no dash: auto-formatted).
  const ben = await newPage(browser)
  await ben.goto('/')
  await setName(ben, 'Ben')
  await ben.getByLabel('Room code').fill(code.toLowerCase())
  await expect(ben.getByLabel('Room code')).toHaveValue(pretty)
  await ben.getByRole('button', { name: 'Join room' }).click()
  await expect(ben).toHaveURL(`/room/${code}`)
  await expect(ben.getByTestId('status-members')).toContainText('2/10')
  await expect(host.getByTestId('status-members')).toContainText('2/10')

  // Cat joins via the link.
  const cat = await newPage(browser)
  await cat.goto(`/r/${code}`)
  await expect(cat.getByTestId('link-code')).toHaveText(pretty)
  await setName(cat, 'Cat')
  await cat.getByRole('button', { name: 'Join room' }).click()
  await expect(cat).toHaveURL(`/room/${code}`)
  await expect(cat.getByTestId('status-members')).toContainText('3/10')

  // The host sees IPs in the People view; members don't.
  await host.getByTestId('activity-people').click()
  await expect(host.getByTestId('member-name')).toHaveText(['Ana', 'Ben', 'Cat'])
  await expect(host.getByTestId('member-ip')).toHaveCount(3)
  await ben.getByTestId('activity-people').click()
  await expect(ben.getByTestId('member-name')).toHaveText(['Ana', 'Ben', 'Cat'])
  await expect(ben.getByTestId('member-ip')).toHaveCount(0)

  // A refresh rejoins the same room without asking again.
  await ben.reload()
  await expect(ben).toHaveURL(`/room/${code}`)
  await expect(ben.getByTestId('status-members')).toContainText('3/10')
})

test('shows a clear error for an unknown room', async ({ browser }) => {
  const page = await newPage(browser)
  await page.goto('/')
  await setName(page, 'Dan')
  await page.getByLabel('Room code').fill('ZZZZZZ')
  await page.getByRole('button', { name: 'Join room' }).click()
  await expect(page.getByTestId('room-error')).toHaveText('Room not found')
})

test('theme toggle switches and persists', async ({ page }) => {
  await page.goto('/')
  const html = page.locator('html')
  const wasDark = ((await html.getAttribute('class')) ?? '').includes('dark')
  await page.getByRole('button', { name: 'Toggle theme' }).click()
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/)
  await page.reload()
  await expect(html).toHaveClass(wasDark ? /^(?!.*dark)/ : /dark/)
})
