import { expect, test } from '@playwright/test'
import { newTab, startSolo, typeInEditor } from './helpers'

test('previews a Markdown tab live, beside the editor', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'README.md')
  await typeInEditor(page, '# Hello')

  await page.getByTestId('tab-preview').click()
  const preview = page.getByTestId('markdown-preview')
  await expect(preview.locator('h1')).toHaveText('Hello')
  // The editor stays on screen next to it.
  await expect(page.getByTestId('editor-pane')).toBeVisible()

  await typeInEditor(page, '\n\n| a | b |\n|---|---|\n| 1 | 2 |')
  await expect(preview.locator('table')).toBeVisible()

  await page.getByTestId('tab-preview').click()
  await expect(preview).toHaveCount(0)
})

test('no preview button on other languages', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'main.ts')
  await expect(page.getByTestId('tab-language')).toHaveText('TypeScript')
  await expect(page.getByTestId('tab-preview')).toHaveCount(0)
})

test('Ctrl+Shift+V toggles the preview of a Markdown tab', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'notes.md')
  await typeInEditor(page, '- [x] done')
  await page.keyboard.press('ControlOrMeta+Shift+V')
  await expect(page.getByTestId('markdown-preview').locator('input[type=checkbox]')).toBeChecked()
  await page.keyboard.press('ControlOrMeta+Shift+V')
  await expect(page.getByTestId('markdown-preview')).toHaveCount(0)
})
