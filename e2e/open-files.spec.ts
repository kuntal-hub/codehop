import { expect, test, type Page } from '@playwright/test'
import { createRoom, editorText, newPage, twoPeople, waitForEditor } from './helpers'

interface PickedFile {
  name: string
  mimeType: string
  buffer: Buffer
}

const text = (name: string, content: string): PickedFile => ({
  name,
  mimeType: 'text/plain',
  buffer: Buffer.from(content),
})

/** The toast area (sonner's notifications region). */
function toast(page: Page) {
  return page.getByRole('region', { name: /Notifications/ })
}

/** Clicks `testId` and answers the file picker it opens with `files`. */
async function pickFiles(page: Page, testId: string, files: PickedFile[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId(testId).click()
  await (await chooser).setFiles(files)
}

test('opens picked files as tabs for everyone, skipping what cannot be opened', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)

  await pickFiles(ana, 'explorer-open-file', [
    text('main.py', 'print("hi")\r\n'),
    text('main.py', 'x'),
    { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0, 1]) },
  ])

  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['main.py', 'main-2.py'])
  await expect(ana.getByTestId('tab-language')).toHaveText('Python')
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('print("hi")')
  await expect(toast(ana)).toContainText('Opened 2 files')
  await expect(toast(ana)).toContainText('Skipped 1: logo.png (not a text file)')
})

test('a file over 100 KB opens with its content', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)

  await pickFiles(ana, 'tabstrip-open-file', [
    text('big.js', `// line 1\n${'a'.repeat(200 * 1024)}`),
  ])

  await expect(ben.getByTestId('editor-tab-title')).toHaveText('big.js')
  await ben.getByTestId('editor-tab').click()
  await waitForEditor(ben)
  await expect.poll(() => editorText(ben)).toContain('// line 1')
})

test('the empty editor offers Open file', async ({ browser }) => {
  const ana = await newPage(browser)
  await createRoom(ana, 'Ana')

  await pickFiles(ana, 'empty-open-file', [text('notes.md', '# Notes')])

  await expect(ana.getByTestId('editor-tab-title')).toHaveText('notes.md')
  await expect(ana.getByTestId('tab-language')).toHaveText('Markdown')
})
