import { expect, test, type Page } from '@playwright/test'
import { createRoom, joinByLink, newPage, twoPeople } from './helpers'

async function openPeople(page: Page): Promise<void> {
  await page.getByTestId('activity-people').click()
  await expect(page.getByRole('complementary', { name: 'People' })).toBeVisible()
}

async function memberMenu(page: Page, name: string): Promise<void> {
  const row = page.getByTestId('member-row').filter({ hasText: name })
  await row.hover()
  await row.getByTestId('member-actions').click()
}

async function setJoinMode(page: Page, mode: 'auto' | 'ask'): Promise<void> {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByTestId('setting-join').selectOption(mode)
}

test('the host removes a member, who sees why and cannot come back', async ({ browser }) => {
  const { ana, ben, code } = await twoPeople(browser)
  await openPeople(ana)
  await memberMenu(ana, 'Ben')
  await ana.getByRole('menuitem', { name: 'Remove…' }).click()
  await ana.getByRole('button', { name: 'Remove', exact: true }).click()

  await expect(ben.getByTestId('room-error')).toHaveText('You were removed from this room')
  await expect(ana.getByTestId('status-members')).toContainText('1/')
  await expect(ana.getByTestId('member-row').filter({ hasText: 'Ben' })).toHaveCount(0)

  // Trying again from the same browser is refused.
  await ben.goto(`/room/${code}`)
  await expect(ben.getByTestId('room-error')).toHaveText('You were removed from this room')
})

test('ask to join: the host approves one person and denies another', async ({ browser }) => {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  await setJoinMode(ana, 'ask')

  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ben.getByTestId('room-waiting')).toHaveText('Waiting for the host…')
  await expect(ana.getByTestId('activity-people-badge')).toHaveText('1')

  await openPeople(ana)
  const request = ana.getByTestId('join-request')
  await expect(request).toContainText('Ben')
  await expect(request).toContainText('Chrome')
  await request.getByRole('button', { name: 'Approve' }).click()
  await expect(ben.getByTestId('chat-input')).toBeVisible()
  await expect(ana.getByTestId('activity-people-badge')).toHaveCount(0)

  const cat = await newPage(browser)
  await joinByLink(cat, code, 'Cat')
  await expect(cat.getByTestId('room-waiting')).toBeVisible()
  await ana.getByTestId('join-request').getByRole('button', { name: 'Deny' }).click()
  await expect(cat.getByTestId('room-error')).toHaveText('The host declined your request')

  // Cat asks again, then gives up.
  await cat.getByRole('button', { name: 'Ask again' }).click()
  await expect(cat.getByTestId('room-waiting')).toBeVisible()
  await expect(ana.getByTestId('join-request')).toHaveCount(1)
  await cat.getByRole('button', { name: 'Cancel' }).click()
  await expect(cat).toHaveURL('/')
  await expect(ana.getByTestId('join-request')).toHaveCount(0)
})

test('making someone else host moves the controls and the IPs', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await openPeople(ana)
  await openPeople(ben)
  await expect(ana.getByTestId('member-ip')).toHaveCount(2)
  await expect(ben.getByTestId('member-ip')).toHaveCount(0)

  await memberMenu(ana, 'Ben')
  await ana.getByRole('menuitem', { name: 'Make host' }).click()
  await ana.getByRole('button', { name: 'Make host' }).click()

  await expect(ben.getByText('You’re now the host.')).toBeVisible()
  await expect(ben.getByTestId('member-ip')).toHaveCount(2)
  await expect(ana.getByTestId('member-ip')).toHaveCount(0)
  await expect(ana.getByTestId('member-actions')).toHaveCount(0)
  await expect(ana.getByTestId('chat-system')).toHaveText(/Ana made Ben the host\./)
  await expect(
    ben.getByTestId('member-row').filter({ hasText: 'Ben' }).getByText('host', { exact: true }),
  ).toBeVisible()
})

test('the host ends the room for everyone', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ana.getByRole('button', { name: 'Settings' }).click()
  await ana.getByTestId('delete-room').click()
  await ana.getByRole('button', { name: 'Delete room' }).click()
  await expect(ben.getByTestId('room-error')).toHaveText('The host ended this room')
  await expect(ana.getByTestId('room-error')).toHaveText('The host ended this room')
})

test('room settings are live for everyone; members see them read-only', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await ana.getByRole('button', { name: 'Settings' }).click()
  await ben.getByRole('button', { name: 'Settings' }).click()
  await expect(ben.getByText('Only the host can change these.')).toBeVisible()
  await expect(ben.getByTestId('setting-max')).toHaveCount(0)

  await ana.getByTestId('setting-max').selectOption('4')
  await expect(ben.getByTestId('status-members')).toContainText('2/4')
  await ana.getByTestId('setting-export').selectOption('selected')
  // The box shows the server's settings, so it flips after the round trip, not on click.
  await ana.getByRole('checkbox', { name: 'Ben' }).click()
  await expect(ana.getByRole('checkbox', { name: 'Ben' })).toBeChecked()
  await expect(ben.getByText('Selected people')).toBeVisible()
})
