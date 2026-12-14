import { expect, test } from '@playwright/test'
import { twoPeople } from './helpers'

test('Leave room asks first, and Cancel keeps you in the room', async ({ browser }) => {
  const { ben, code } = await twoPeople(browser)
  const dialog = ben.getByRole('alertdialog')

  await ben.getByTestId('activity-leave').click()
  await expect(dialog).toContainText('Leave this room?')
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(ben).toHaveURL(new RegExp(`/room/${code}$`))
  await expect(ben.getByTestId('activity-leave')).toBeVisible()

  await ben.getByTestId('activity-leave').click()
  await dialog.getByRole('button', { name: 'Leave' }).click()
  await expect(ben).toHaveURL(/\/$/)
})
