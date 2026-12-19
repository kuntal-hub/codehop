import { expect, test, type Page } from '@playwright/test'
import {
  createRoom,
  editorText,
  newPage,
  newTab,
  twoPeople,
  typeInEditor,
  waitForEditor,
} from './helpers'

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

test('the palette and Ctrl+O open the file picker', async ({ browser }) => {
  const ana = await newPage(browser)
  await createRoom(ana, 'Ana')
  // The room's shell (and its shortcuts) is up once the empty editor shows.
  await expect(ana.getByTestId('empty-open-file')).toBeVisible()

  await ana.keyboard.press('F1')
  await ana.getByTestId('palette-input').fill('Open file')
  const fromPalette = ana.waitForEvent('filechooser')
  await ana.keyboard.press('Enter')
  await (await fromPalette).setFiles([text('a.ts', 'let a = 1')])
  await expect(ana.getByTestId('editor-tab-title')).toHaveText('a.ts')

  await waitForEditor(ana)
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  const fromShortcut = ana.waitForEvent('filechooser')
  await ana.keyboard.press('ControlOrMeta+O')
  await (await fromShortcut).setFiles([text('b.ts', 'let b = 2')])
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.ts'])
})

/** Fires a drag event carrying `files` (and an optional folder) on the code editor's text. */
async function dragFilesOnEditor(
  page: Page,
  type: 'dragenter' | 'drop',
  files: { name: string; bytes: number[] }[],
): Promise<void> {
  await page
    .getByTestId('editor-pane')
    .locator('.view-lines')
    .evaluate(
      (el, { type, files }) => {
        const data = new DataTransfer()
        for (const f of files) data.items.add(new File([new Uint8Array(f.bytes)], f.name))
        el.dispatchEvent(
          new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }),
        )
      },
      { type, files },
    )
}

test('dropping files on the editor opens them as tabs', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await newTab(ana, 'a.ts')
  await typeInEditor(ana, 'keep')
  await expect.poll(() => editorText(ben)).toBe('keep')

  const files = [
    { name: 'dropped.txt', bytes: [...Buffer.from('drop me')] },
    { name: 'logo.png', bytes: [0x89, 0, 1] },
  ]
  await dragFilesOnEditor(ana, 'dragenter', files)
  await expect(ana.getByTestId('file-drop-overlay')).toContainText(
    'Drop files to open them as tabs',
  )
  await dragFilesOnEditor(ana, 'drop', files)

  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'dropped.txt'])
  await expect(toast(ana)).toContainText('Skipped 1: logo.png (not a text file)')
  await expect(ana.getByTestId('file-drop-overlay')).toHaveCount(0)
  // The editor underneath got nothing: a.ts still holds only what was typed.
  await ana.getByTestId('editor-tab').first().click()
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('keep')
})

test('a file dropped outside the editor does not leave the room', async ({ browser }) => {
  const ana = await newPage(browser)
  await createRoom(ana, 'Ana')
  await expect(ana.getByTestId('empty-open-file')).toBeVisible()

  // The browser would open the file in place of the app unless the page cancels the drag.
  const cancelled = await ana.getByRole('complementary', { name: 'Explorer' }).evaluate((el) => {
    const data = new DataTransfer()
    data.items.add(new File(['x'], 'x.ts'))
    return (['dragover', 'drop'] as const).map(
      (type) =>
        !el.dispatchEvent(
          new DragEvent(type, { dataTransfer: data, bubbles: true, cancelable: true }),
        ),
    )
  })
  expect(cancelled).toEqual([true, true])
})

test('the empty editor offers Open file', async ({ browser }) => {
  const ana = await newPage(browser)
  await createRoom(ana, 'Ana')

  await pickFiles(ana, 'empty-open-file', [text('notes.md', '# Notes')])

  await expect(ana.getByTestId('editor-tab-title')).toHaveText('notes.md')
  await expect(ana.getByTestId('tab-language')).toHaveText('Markdown')
})
