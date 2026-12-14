import { expect, test, type Page } from '@playwright/test'
import { newTab, twoPeople, typeInEditor } from './helpers'

const LONG_LINE = `const long = '${'x'.repeat(400)}'`

const fontSize = (page: Page) =>
  page
    .getByTestId('editor-pane')
    .locator('.view-lines')
    .evaluate((el) => getComputedStyle(el).fontSize)

/** Screen rows Monaco draws for the text (one long line takes several when wrapped). */
const screenRows = (page: Page) => page.getByTestId('editor-pane').locator('.view-line').count()

test('editor settings are personal, apply at once and survive a reload', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await newTab(ana, 'long.ts')
  await typeInEditor(ana, LONG_LINE)
  await expect(ben.getByTestId('editor-pane').locator('.view-lines')).toContainText('const long')

  // Defaults: 13px, no wrap, no minimap.
  expect(await fontSize(ana)).toBe('13px')
  expect(await screenRows(ana)).toBe(1)
  await expect(ana.locator('.minimap')).toBeHidden()

  await ana.getByTestId('activity-settings').click()
  await ana.getByTestId('setting-font-size').selectOption('18')
  await ana.getByTestId('setting-word-wrap').check()
  await ana.getByTestId('setting-minimap').check()

  await expect.poll(() => fontSize(ana)).toBe('18px')
  await expect.poll(() => screenRows(ana)).toBeGreaterThan(1)
  await expect(ana.locator('.minimap')).toBeVisible()

  // Ben's screen doesn't change.
  expect(await fontSize(ben)).toBe('13px')
  expect(await screenRows(ben)).toBe(1)

  // Alt+Z in the editor turns word wrap off again.
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  await ana.keyboard.press('Alt+KeyZ')
  await expect.poll(() => screenRows(ana)).toBe(1)
  await expect(ana.getByTestId('setting-word-wrap')).not.toBeChecked()

  // Saved in this browser.
  await ana.reload()
  await expect(ana.getByTestId('editor-pane').locator('.view-lines')).toContainText('const long')
  await expect.poll(() => fontSize(ana)).toBe('18px')
  await expect(ana.locator('.minimap')).toBeVisible()

  // Reset brings back the defaults.
  await ana.getByTestId('activity-settings').click()
  await ana.getByTestId('reset-editor-settings').click()
  await expect.poll(() => fontSize(ana)).toBe('13px')
  await expect(ana.locator('.minimap')).toBeHidden()
  await expect(ana.getByTestId('reset-editor-settings')).toHaveCount(0)
})
