import { devices, expect, test, type Page } from '@playwright/test'
import { joinByLink, twoPeople } from './helpers'

/** Voice messages, recorded from Chromium's fake microphone (it beeps once a second). */
test.use({
  launchOptions: {
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  },
})

async function record(page: Page, ms: number): Promise<void> {
  await page.getByTestId('voice-record').click()
  await expect(page.getByTestId('recording-bar')).toBeVisible()
  await page.waitForTimeout(ms)
}

test('record, send, play and jump around in a voice message', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await record(ana, 2500)
  await expect(ana.getByTestId('recording-time')).toHaveText(/0:0[23]/)
  await ana.getByRole('button', { name: 'Send voice message' }).click()
  await expect(ana.getByTestId('recording-bar')).toHaveCount(0)
  await expect(ana.getByTestId('chat-input')).toBeVisible()
  // Your own can be played too.
  await ana.getByTestId('voice-play').click()
  await expect(ana.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect(ana.getByTestId('voice-note')).toHaveCount(0)

  const voice = ben.getByTestId('voice-message')
  await expect(voice.getByTestId('voice-time')).toHaveText(/0:0[23]/)
  const seek = voice.getByTestId('voice-seek')
  await expect(seek).toBeEnabled()
  // The beeps were measured: the waveform isn't flat.
  const heights = await voice
    .locator('[data-no-swipe] > span > span')
    .evaluateAll((bars) => new Set(bars.map((b) => (b as HTMLElement).style.height)).size)
  expect(heights).toBeGreaterThan(1)

  await voice.getByTestId('voice-play').click()
  await expect(voice.getByRole('button', { name: 'Pause' })).toBeVisible()
  await expect.poll(async () => Number(await seek.inputValue())).toBeGreaterThan(300)
  await voice.getByTestId('voice-play').click()
  await expect(voice.getByRole('button', { name: 'Play voice message' })).toBeVisible()

  await seek.fill('1500')
  await expect
    .poll(() => voice.locator('audio').evaluate((el) => (el as HTMLAudioElement).currentTime))
    .toBeCloseTo(1.5, 1)
  // From there it plays to the end and goes back to the start.
  await voice.getByTestId('voice-play').click()
  await expect(voice.getByRole('button', { name: 'Play voice message' })).toBeVisible()
  await expect(seek).toHaveValue('0')
})

test('a recording can be thrown away, and an accidental one isn’t sent', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  await record(ana, 700)
  await ana.getByRole('button', { name: 'Delete recording' }).click()
  await expect(ana.getByTestId('recording-bar')).toHaveCount(0)
  await expect(ana.getByTestId('voice-message')).toHaveCount(0)

  await ana.getByTestId('voice-record').click()
  await ana.getByRole('button', { name: 'Send voice message' }).click()
  await expect(ana.getByText('That recording was too short to send.')).toBeVisible()
  await expect(ana.getByTestId('voice-message')).toHaveCount(0)
})

test('chat mode: a voice message as a reply', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')
  await phone.getByTestId('mobile-nav-chat').click()
  await phone.getByTestId('enter-chat-mode').click()
  await ana.getByTestId('chat-input').fill('call me?')
  await ana.getByTestId('chat-input').press('Enter')
  await phone.getByTestId('chat-message').first().click({ button: 'right' })
  await phone.getByTestId('message-sheet').getByRole('button', { name: 'Reply' }).click()

  await record(phone, 1200)
  await expect(phone.getByTestId('chat-reply-bar')).toBeVisible()
  await phone.getByRole('button', { name: 'Send voice message' }).click()
  const got = ana.getByTestId('chat-message').last()
  await expect(got.getByTestId('voice-message')).toBeVisible()
  await expect(got.getByTestId('chat-reply-quote')).toContainText('call me?')
  await expect(phone.getByTestId('chat-reply-bar')).toHaveCount(0)
})
