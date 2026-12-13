import { expect, test } from '@playwright/test'
import { writeQrVideo } from './fakeCamera'
import { createRoom, newPage, setName } from './helpers'

// Runs in the "camera" project: Chromium's fake camera plays the QR video written below.
test('scanning a room QR code with the camera joins the room', async ({ browser }) => {
  const host = await newPage(browser)
  const code = await createRoom(host, 'Ana')
  writeQrVideo(`http://localhost:4173/r/${code}`)

  const guest = await browser.newPage()
  await guest.goto('/')
  await setName(guest, 'Ben')
  await guest.getByRole('button', { name: 'Scan QR code' }).click()
  await expect(guest).toHaveURL(`/room/${code}`, { timeout: 15_000 })
  await expect(host.getByTestId('status-members')).toContainText('2/')
})

test('a QR code that is not a room says so', async ({ browser }) => {
  writeQrVideo('https://example.com/not-a-room')
  const guest = await browser.newPage()
  await guest.goto('/')
  await setName(guest, 'Ben')
  await guest.getByRole('button', { name: 'Scan QR code' }).click()
  await expect(guest.getByTestId('scan-dialog')).toContainText('isn’t a CodeShare room', {
    timeout: 15_000,
  })
})
