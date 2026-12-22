import { expect, test, type Page } from '@playwright/test'
import { createRoom, joinByLink, newPage } from './helpers'

/** The toast area (sonner's notifications region). */
function toast(page: Page) {
  return page.getByRole('region', { name: /Notifications/ })
}

/** Names in the home page's "Your people" list. */
async function peopleNames(page: Page): Promise<string[]> {
  await page.goto('/')
  const section = page.getByTestId('people-section')
  await expect(section).toBeVisible()
  return section.getByTestId('person-name').allInnerTexts()
}

test('hosts and members remember each other, members never each other', async ({ browser }) => {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  const cara = await newPage(browser)
  await joinByLink(cara, code, 'Cara')
  await expect(ana.getByTestId('status-members')).toContainText('3/')

  expect(await peopleNames(ben)).toEqual(['Ana'])
  await expect(ben.getByTestId('person-row')).toContainText('Hosted a room you joined')
  expect(await peopleNames(cara)).toEqual(['Ana'])
  expect((await peopleNames(ana)).sort()).toEqual(['Ben', 'Cara'])
  await expect(ana.getByTestId('person-row').first()).toContainText('Joined your room')

  // Blocking forgets Ana and keeps her out after a reload.
  await ben.getByRole('button', { name: 'Actions for Ana' }).click()
  await ben.getByRole('menuitem', { name: 'Block' }).click()
  await expect(ben.getByTestId('person-row')).toHaveCount(0)
  await ben.reload()
  await expect(ben.getByRole('button', { name: 'Blocked (1)' })).toBeVisible()
  await expect(ben.getByTestId('person-row')).toHaveCount(0)
})

test('the host invites one of their people, who joins without approval', async ({ browser }) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')

  // Both go home; Ana waits until she sees Ben online, then opens an "ask me first" room.
  await peopleNames(ben)
  await peopleNames(ana)
  const benOnAna = ana.getByTestId('person-row').filter({ hasText: 'Ben' })
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Online')
  await ana.getByRole('button', { name: 'Room settings' }).click()
  await ana.getByLabel('Ask me first').check()
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  const second = new URL(ana.url()).pathname.split('/').pop() ?? ''
  expect(second).not.toBe(first)

  // "1 of your people is online" → Invite opens the people panel.
  await expect(ana.getByText('1 of your people is online')).toBeVisible()
  await toast(ana).getByRole('button', { name: 'Invite', exact: true }).click()
  const row = ana.getByTestId('invite-row').filter({ hasText: 'Ben' })
  await row.getByRole('button', { name: 'Invite' }).click()
  await expect(row.getByTestId('invite-note')).toContainText('Invited')

  // Ben gets a toast and joins straight in. (His home page also offers Join on Ana's row,
  // since her room is listed; this test uses the invitation.)
  await expect(ben.getByText('Ana invited you to a room')).toBeVisible()
  await toast(ben).getByRole('button', { name: 'Join', exact: true }).click()
  await expect(ben).toHaveURL(`/room/${second}`)
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await expect(ana.getByTestId('join-request')).toHaveCount(0)
  await expect(ana.getByTestId('invite-row')).toHaveCount(0)
})

test('the explorer lists your people online, and the host invites from there', async ({
  browser,
}) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await peopleNames(ben)
  await peopleNames(ana)
  await expect(
    ana.getByTestId('person-row').filter({ hasText: 'Ben' }).getByTestId('person-status'),
  ).toHaveText('Online')

  // A new room; the "N of your people are online" toast is ignored and goes away.
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  await toast(ana).getByRole('button', { name: 'Close toast' }).click()

  const section = ana.getByTestId('explorer-online-people')
  await expect(section).toContainText('Your people online (1)')
  const row = section.getByTestId('invite-row').filter({ hasText: 'Ben' })
  await expect(row.getByTestId('invite-note')).toHaveText('Online')
  await row.getByRole('button', { name: 'Invite' }).click()
  await expect(row.getByTestId('invite-note')).toContainText('Invited')

  await toast(ben).getByRole('button', { name: 'Join', exact: true }).click()
  await expect(ben).toHaveURL(/\/room\//)
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  // Ben is here now, so he leaves the list.
  await expect(section).toContainText('Your people online (0)')

  // Members see their own people online too, but can't invite.
  await expect(ben.getByTestId('explorer-online-people')).toContainText('Your people online (0)')
})

test('accepting an invite from inside another room moves you over', async ({ browser }) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await peopleNames(ben)
  await peopleNames(ana)

  // Ben is busy in a room of his own when Ana invites him.
  await ben.getByRole('button', { name: 'Create room' }).click()
  await expect(ben).toHaveURL(/\/room\//)
  const benOnAna = ana.getByTestId('person-row').filter({ hasText: 'Ben' })
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Hosting a room')
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  const target = new URL(ana.url()).pathname.split('/').pop() ?? ''
  await toast(ana).getByRole('button', { name: 'Invite', exact: true }).click()
  await ana.getByTestId('invite-row').getByRole('button', { name: 'Invite' }).click()

  await expect(ben.getByText('Joining leaves the room you’re in now.')).toBeVisible()
  await ben.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(ben).toHaveURL(`/room/${target}`)
  await expect(ben.getByTestId('status-members')).toContainText('2/')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
})

test('declining an invite tells the host', async ({ browser }) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await peopleNames(ben)
  await peopleNames(ana)
  await expect(
    ana.getByTestId('person-row').filter({ hasText: 'Ben' }).getByTestId('person-status'),
  ).toHaveText('Online')
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  await toast(ana).getByRole('button', { name: 'Invite', exact: true }).click()
  const row = ana.getByTestId('invite-row').filter({ hasText: 'Ben' })
  await row.getByRole('button', { name: 'Invite' }).click()

  await ben.getByRole('button', { name: 'Decline', exact: true }).click()
  await expect(row.getByTestId('invite-note')).toHaveText('Declined')
  await expect(row.getByRole('button', { name: 'Invite again' })).toBeEnabled()
  await expect(ben).toHaveURL('/')
})

test('joining the room one of your people hosts', async ({ browser }) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await peopleNames(ana)
  await peopleNames(ben)

  // Ana hosts a new "ask me first" room; Ben sees it and asks to join.
  await ana.getByRole('button', { name: 'Room settings' }).click()
  await ana.getByLabel('Ask me first').check()
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  const code = new URL(ana.url()).pathname.split('/').pop() ?? ''

  const anaOnBen = ben.getByTestId('person-row').filter({ hasText: 'Ana' })
  await expect(anaOnBen.getByTestId('person-status')).toHaveText('Hosting a room')
  await anaOnBen.getByRole('button', { name: 'Join' }).click()
  await expect(ben).toHaveURL(`/room/${code}`)
  await expect(ben.getByTestId('room-waiting')).toBeVisible()

  await ana.getByTestId('activity-people').click()
  await ana.getByTestId('join-request').getByRole('button', { name: 'Approve' }).click()
  await expect(ben.getByTestId('status-members')).toContainText('2/')

  // The host hides the room: Ben (now back home) no longer sees it as joinable.
  await ben.goto('/')
  await expect(anaOnBen.getByTestId('person-status')).toHaveText('Hosting a room')
  await ana.getByTestId('activity-settings').click()
  // The switch shows the server's value, so it flips once the server confirms (not instantly).
  await ana.getByTestId('setting-listed').click()
  await expect(ana.getByTestId('setting-listed')).not.toBeChecked()
  await expect(anaOnBen.getByTestId('person-status')).toHaveText('In a room')
  await expect(anaOnBen.getByRole('button', { name: 'Join' })).toHaveCount(0)
})

test('a room created hidden is not joinable', async ({ browser }) => {
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await peopleNames(ana)
  await peopleNames(ben)

  await ana.getByRole('button', { name: 'Room settings' }).click()
  await ana.getByTestId('create-listed').uncheck()
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  const anaOnBen = ben.getByTestId('person-row').filter({ hasText: 'Ana' })
  await expect(anaOnBen.getByTestId('person-status')).toHaveText('In a room')
  await expect(anaOnBen.getByRole('button', { name: 'Join' })).toHaveCount(0)
})

test('your people show as online, in a room, or offline', async ({ browser }) => {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')

  // Both back on the home page: each sees the other online.
  await peopleNames(ana)
  await peopleNames(ben)
  const benOnAna = ana.getByTestId('person-row').filter({ hasText: 'Ben' })
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Online')
  await expect(ana.getByTestId('people-online')).toHaveText('1 online')
  await expect(
    ben.getByTestId('person-row').filter({ hasText: 'Ana' }).getByTestId('person-status'),
  ).toHaveText('Online')

  // Ben starts a room of his own (listed by default, so Ana could join it).
  await ben.getByRole('button', { name: 'Create room' }).click()
  await expect(ben).toHaveURL(/\/room\//)
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Hosting a room')

  // Back home, Ben turns on "Appear offline": Ana sees him offline, he still sees her.
  await ben.goto('/')
  await ben.getByTestId('appear-offline').check()
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Offline')
  await expect(ana.getByTestId('people-online')).toHaveCount(0)
  await expect(
    ben.getByTestId('person-row').filter({ hasText: 'Ana' }).getByTestId('person-status'),
  ).toHaveText('Online')

  // Turning it off again, then closing the page.
  await ben.getByTestId('appear-offline').uncheck()
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Online')
  await ben.close()
  await expect(benOnAna.getByTestId('person-status')).toHaveText('Offline')
})
