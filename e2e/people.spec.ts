import { expect, test, type Page } from '@playwright/test'
import { createRoom, joinByLink, newPage } from './helpers'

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

  // Ben starts a room of his own.
  await ben.getByRole('button', { name: 'Create room' }).click()
  await expect(ben).toHaveURL(/\/room\//)
  await expect(benOnAna.getByTestId('person-status')).toHaveText('In a room')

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
