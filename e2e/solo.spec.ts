import { expect, test, type Page } from '@playwright/test'
import { editorText, newTab, pickFiles, startSolo, typeInEditor, waitForEditor } from './helpers'

/** The empty editor (no tabs open). */
function emptyEditor(page: Page) {
  return page.getByRole('region', { name: 'Editor' }).getByText('No open tabs')
}

test('start coding opens an empty solo workspace', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('start-solo')).toHaveText('Start coding')

  await startSolo(page)

  await expect(emptyEditor(page)).toBeVisible()
  await expect(page.getByTestId('editor-tab')).toHaveCount(0)
  await expect(page).toHaveURL('/solo')
})

test('solo tabs and their content survive a reload', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'main.py')
  await typeInEditor(page, 'print(1)')
  // No pause: what was just typed must already be on its way to storage.
  await page.reload()

  await expect(page.getByTestId('editor-tab-title')).toHaveText('main.py')
  await waitForEditor(page)
  await expect.poll(() => editorText(page)).toBe('print(1)')

  await page.goto('/')
  await expect(page.getByTestId('start-solo')).toHaveText('Continue coding · 1 tab')
})

test('rename, language and close work in solo', async ({ page }) => {
  await startSolo(page)
  await newTab(page)
  // The new file's editor has the focus, as in a room.
  await page.keyboard.type('hello')
  await expect.poll(() => editorText(page)).toBe('hello')

  await page.getByTestId('editor-tab-title').dblclick()
  await page.getByLabel('Tab name').fill('app.ts')
  await page.getByLabel('Tab name').press('Enter')
  await expect(page.getByTestId('editor-tab-title')).toHaveText('app.ts')
  await expect(page.getByTestId('tab-language')).toHaveText('TypeScript')

  await page.getByTestId('tab-language').click()
  await page.getByRole('menuitem', { name: 'Python' }).click()
  await expect(page.getByTestId('editor-tab-title')).toHaveText('app.py')
  await page.reload()
  await expect(page.getByTestId('editor-tab-title')).toHaveText('app.py')
  await expect(page.getByTestId('tab-language')).toHaveText('Python')

  await page.getByRole('button', { name: 'Close app.py' }).click()
  await page.getByRole('button', { name: 'Close tab' }).click()
  await expect(page.getByTestId('editor-tab')).toHaveCount(0)
  await expect(emptyEditor(page)).toBeVisible()

  await page.reload()
  await expect(emptyEditor(page)).toBeVisible()
  await expect(page.getByTestId('editor-tab')).toHaveCount(0)
})

test('open files works in solo', async ({ page }) => {
  // The server is never reached: solo opens files without it.
  await page.routeWebSocket(/\/control$/, () => undefined)
  await startSolo(page)

  await pickFiles(page, 'empty-open-file', [
    { name: 'a.md', mimeType: 'text/plain', buffer: Buffer.from('# A') },
  ])

  await expect(page.getByTestId('editor-tab-title')).toHaveText('a.md')
  await waitForEditor(page)
  await expect.poll(() => editorText(page)).toBe('# A')
  const toasts = page.getByRole('region', { name: /Notifications/ })
  await expect(toasts).toContainText('Opened 1 file')
  await expect(toasts).not.toContainText("You're offline")
})
