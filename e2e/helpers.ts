import { expect, type Browser, type Page } from '@playwright/test'

export async function newPage(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], {
    origin: 'http://localhost:4173',
  })
  return context.newPage()
}

export async function setName(page: Page, name: string): Promise<void> {
  await page.getByLabel('Your name (shown to others)').fill(name)
}

/** Host creates a room; returns the room code. */
export async function createRoom(page: Page, name: string): Promise<string> {
  await page.goto('/')
  await expect(page.getByTestId('connection')).toHaveText('Connected')
  await setName(page, name)
  await page.getByRole('button', { name: 'Create room' }).click()
  await expect(page).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  return new URL(page.url()).pathname.split('/').pop() ?? ''
}

export async function joinByLink(page: Page, code: string, name: string): Promise<void> {
  await page.goto(`/r/${code}`)
  await setName(page, name)
  await page.getByRole('button', { name: 'Join room' }).click()
  await expect(page).toHaveURL(`/room/${code}`)
}

/** Two people in one room: Ana (host) and Ben. */
export async function twoPeople(browser: Browser): Promise<{ ana: Page; ben: Page; code: string }> {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  return { ana, ben, code }
}

/** Fires a real paste event with the given text on the chat input. */
export async function pasteIntoChat(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').focus()
  await page.getByTestId('chat-input').evaluate((el, value) => {
    const data = new DataTransfer()
    data.setData('text/plain', value)
    el.dispatchEvent(
      new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
    )
  }, text)
}

/** Text of whichever editor is showing (Monaco renders non-breaking spaces). */
export async function editorText(page: Page): Promise<string> {
  const pane = page.getByTestId('editor-pane')
  const monaco = pane.locator('.view-lines')
  const text =
    (await monaco.count()) > 0
      ? await monaco.innerText()
      : // Drop y-codemirror's remote cursor widgets (name labels) before reading.
        await pane.locator('.cm-content').evaluate((el) => {
          const copy = el.cloneNode(true) as HTMLElement
          copy.querySelectorAll('.cm-ySelectionCaret').forEach((w) => {
            w.remove()
          })
          return [...copy.querySelectorAll('.cm-line')].map((l) => l.textContent).join('\n')
        })
  return text
    .replace(/\u00a0/g, ' ')
    .replace(/\u2060/g, '')
    .trimEnd()
}

export async function waitForEditor(page: Page): Promise<void> {
  await expect(page.getByTestId('editor-pane')).toBeVisible()
  await expect(page.getByTestId('editor-loading')).toHaveCount(0)
  await expect(
    page.locator('[data-testid=monaco-editor], [data-testid=codemirror-editor]'),
  ).toBeVisible()
}

export async function typeInEditor(page: Page, text: string): Promise<void> {
  const pane = page.getByTestId('editor-pane')
  const target = pane.locator('.view-lines, .cm-content').first()
  await target.click()
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(text)
}

export interface PickedFile {
  name: string
  mimeType: string
  buffer: Buffer
}

/** Clicks `testId` and answers the file picker it opens with `files`. */
export async function pickFiles(page: Page, testId: string, files: PickedFile[]): Promise<void> {
  const chooser = page.waitForEvent('filechooser')
  await page.getByTestId(testId).click()
  await (await chooser).setFiles(files)
}

/** Opens the solo workspace from the home page's Start coding button. */
export async function startSolo(page: Page): Promise<void> {
  await page.goto('/')
  await page.getByTestId('start-solo').click()
  await expect(page).toHaveURL('/solo')
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible()
}

/** Opens a tab through the + button, which asks for a name first (`Untitled-N` by default). */
export async function newTab(page: Page, name?: string): Promise<void> {
  const count = await page.getByTestId('editor-tab').count()
  await page.getByRole('button', { name: 'New tab' }).first().click()
  const input = page.getByLabel('New file name')
  await input.fill(name ?? `Untitled-${String(count + 1)}`)
  await input.press('Enter')
  await expect(page.getByTestId('editor-tab')).toHaveCount(count + 1)
  await waitForEditor(page)
}
