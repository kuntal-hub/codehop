import { expect, test } from '@playwright/test'

test('the app has a valid manifest and nothing stops Chromium from installing it', async ({
  page,
  context,
}) => {
  await page.goto('/')
  const cdp = await context.newCDPSession(page)
  const manifest = await cdp.send('Page.getAppManifest')
  expect(manifest.url).toMatch(/\/manifest\.webmanifest$/)
  expect(manifest.errors).toEqual([])
  const { installabilityErrors } = await cdp.send('Page.getInstallabilityErrors')
  expect(installabilityErrors).toEqual([])
})

test('Install uses the browser prompt when there is one', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => {
    const e = new Event('beforeinstallprompt', { cancelable: true })
    Object.assign(e, {
      prompt: () => {
        ;(window as unknown as { prompted: boolean }).prompted = true
        return Promise.resolve()
      },
      userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    })
    window.dispatchEvent(e)
  })
  await page.getByTestId('home-install').click()
  await expect
    .poll(() => page.evaluate(() => (window as { prompted?: boolean }).prompted))
    .toBe(true)
  await expect(page.getByTestId('install-dialog')).toBeHidden()
  // Accepted: the button goes away.
  await expect(page.getByTestId('home-install')).toBeHidden()
})

test('Install explains the steps when the browser gives no prompt', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('home-install').click()
  const dialog = page.getByTestId('install-dialog')
  await expect(dialog).toBeVisible()
  await expect(dialog).toContainText('Install Codehop')
  await dialog.getByRole('button', { name: 'Close', exact: true }).first().click()
  await expect(dialog).toBeHidden()
})

test('the installed app shows no Install button', async ({ page }) => {
  await page.addInitScript(() => {
    const original = window.matchMedia.bind(window)
    window.matchMedia = (query: string) => {
      const result = original(query)
      if (query === '(display-mode: standalone)') {
        Object.defineProperty(result, 'matches', { value: true })
      }
      return result
    }
  })
  await page.goto('/')
  await expect(page.getByRole('heading', { name: 'Codehop' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Create room' })).toBeVisible()
  await expect(page.getByTestId('home-install')).toHaveCount(0)
})
