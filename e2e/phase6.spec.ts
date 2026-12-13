import { readFile } from 'node:fs/promises'
import { devices, expect, test, type Page } from '@playwright/test'
import {
  createRoom,
  editorText,
  joinByLink,
  newPage,
  newTab,
  setName,
  twoPeople,
  typeInEditor,
  waitForEditor,
} from './helpers'

async function sendChat(page: Page, text: string): Promise<void> {
  await page.getByTestId('chat-input').fill(text)
  await page.getByTestId('chat-input').press('Control+Enter')
  await expect(page.getByTestId('chat-message').last()).toContainText(text.split('\n')[0] ?? '')
}

/** Clicks an Export menu entry and returns the downloaded file's name and text. */
async function exportAs(page: Page, label: RegExp): Promise<{ name: string; text: string }> {
  await page.getByTestId('activity-export').click()
  const downloading = page.waitForEvent('download')
  await page.getByTestId('export-menu').getByRole('menuitem', { name: label }).click()
  const download = await downloading
  const path = await download.path()
  return { name: download.suggestedFilename(), text: await readFile(path, 'utf8') }
}

test('export as Markdown and JSON, then create a new room from the JSON', async ({ browser }) => {
  const { ana, ben, code } = await twoPeople(browser)
  await newTab(ana)
  await typeInEditor(ana, 'const shared = true')
  await waitForEditor(ben)
  await expect.poll(() => editorText(ben)).toBe('const shared = true')
  await sendChat(ben, 'hello from Ben')

  const md = await exportAs(ben, /Markdown/)
  expect(md.name).toMatch(new RegExp(`^codeshare-${code}-\\d{4}-\\d{2}-\\d{2}\\.md$`))
  expect(md.text).toContain('hello from Ben')
  expect(md.text).toContain('const shared = true')

  const json = await exportAs(ana, /JSON/)
  const data = JSON.parse(json.text) as { roomCode: string; tabs: { content: string }[] }
  expect(data.roomCode).toBe(code)
  expect(data.tabs[0]?.content).toBe('const shared = true')

  // Someone else creates a new room from that file.
  const cat = await newPage(browser)
  await cat.goto('/')
  await setName(cat, 'Cat')
  await cat.getByTestId('import-file').setInputFiles({
    name: json.name,
    mimeType: 'application/json',
    buffer: Buffer.from(json.text),
  })
  const dialog = cat.getByTestId('import-dialog')
  await expect(dialog.getByTestId('import-tabs')).toContainText('Untitled-1')
  await expect(dialog.getByTestId('import-include-chat')).toBeChecked()
  await dialog.getByRole('button', { name: 'Create room' }).click()
  await expect(cat).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  expect(cat.url()).not.toContain(code)
  await waitForEditor(cat)
  await expect.poll(() => editorText(cat)).toBe('const shared = true')
  const imported = cat.getByTestId('chat-message').filter({ hasText: 'hello from Ben' })
  await expect(imported).toHaveCount(1)
  await expect(imported).toContainText('Ben')
})

test('the Export button disappears for others when the host keeps export to themselves', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)
  await expect(ben.getByTestId('activity-export')).toBeVisible()
  await ana.getByTestId('activity-settings').click()
  await ana.getByTestId('setting-export').selectOption('none')
  await expect(ben.getByTestId('activity-export')).toHaveCount(0)
  await expect(ana.getByTestId('activity-export')).toBeVisible()
})

test('the share dialog shows a QR code, the code and the link', async ({ browser }) => {
  const ana = await newPage(browser)
  const code = await createRoom(ana, 'Ana')
  await ana.getByTestId('activity-share').click()
  const dialog = ana.getByTestId('share-dialog')
  await expect(dialog.getByTestId('share-qr')).toBeVisible()
  await expect(dialog.getByTestId('share-code')).toHaveText(`${code.slice(0, 3)}-${code.slice(3)}`)
  await expect(dialog.getByTestId('share-link')).toHaveText(`http://localhost:4173/r/${code}`)
  await dialog.getByRole('button', { name: 'Copy link' }).click()
  await expect
    .poll(() => ana.evaluate(() => navigator.clipboard.readText()))
    .toBe(`http://localhost:4173/r/${code}`)
})

test('the command palette runs commands, and Alt+number switches tabs', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  await newTab(ana)
  await newTab(ana)
  const tabs = ana.getByTestId('editor-tab')
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')

  // Alt+1 works even with the cursor in Monaco.
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  await ana.keyboard.press('Alt+1')
  await expect(tabs.nth(0)).toHaveAttribute('aria-selected', 'true')
  await ana.keyboard.press('Alt+2')
  await expect(tabs.nth(1)).toHaveAttribute('aria-selected', 'true')

  // F1 opens the palette from inside the editor too.
  const dark = await ana.evaluate(() => document.documentElement.classList.contains('dark'))
  await ana.keyboard.press('F1')
  await ana.getByTestId('palette-input').fill('theme')
  await ana.keyboard.press('Enter')
  await expect(ana.getByTestId('palette-input')).toHaveCount(0)
  await expect
    .poll(() => ana.evaluate(() => document.documentElement.classList.contains('dark')))
    .toBe(!dark)

  // Ctrl+Shift+P, then a sub-page: rename the active tab.
  await ana.keyboard.press('Control+Shift+P')
  await ana.getByTestId('palette-input').fill('rename')
  await ana.keyboard.press('Enter')
  await ana.getByTestId('palette-input').fill('notes.md')
  await ana.keyboard.press('Enter')
  await expect(tabs.nth(1).getByTestId('editor-tab-title')).toHaveText('notes.md')

  // Ctrl+K puts the cursor in the chat input, even from the editor.
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  await ana.keyboard.press('Control+K')
  await expect(ana.getByTestId('chat-input')).toBeFocused()
})

test('Alt+Shift+C copies the last chat message', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await sendChat(ben, 'copy me please')
  await expect(ana.getByTestId('chat-message').last()).toContainText('copy me please')
  await ana.getByTestId('activity-explorer').click()
  await ana.keyboard.press('Alt+Shift+C')
  await expect.poll(() => ana.evaluate(() => navigator.clipboard.readText())).toBe('copy me please')
})

test('on a phone: bottom bar, unread badge, chat and editing', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const context = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await context.newPage()
  await joinByLink(phone, code, 'Pia')

  await expect(phone.getByTestId('mobile-shell')).toBeVisible()
  await expect(phone.getByTestId('mobile-nav-code')).toHaveAttribute('aria-current', 'page')

  await newTab(ana)
  await typeInEditor(ana, 'tiny screen')
  await waitForEditor(phone)
  await expect.poll(() => editorText(phone)).toBe('tiny screen')

  // A message arriving while Code is showing raises the Chat badge.
  await sendChat(ana, 'look at chat')
  await expect(phone.getByTestId('mobile-nav-chat-badge')).toHaveText('1')
  await phone.getByTestId('mobile-nav-chat').click()
  await expect(phone.getByTestId('mobile-nav-chat-badge')).toHaveCount(0)
  await expect(phone.getByTestId('chat-message').last()).toContainText('look at chat')
  await phone.getByTestId('chat-input').fill('replying from my phone')
  await phone.getByRole('button', { name: 'Send message' }).click()
  await expect(ana.getByTestId('chat-message').last()).toContainText('replying from my phone')

  // Bottom-bar buttons are big enough to tap.
  const box = await phone.getByTestId('mobile-nav-people').boundingBox()
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44)

  // More: tab list, Share.
  await phone.getByTestId('mobile-nav-more').click()
  await expect(phone.getByTestId('explorer-tabs')).toContainText('Untitled-1')
  await phone.getByTestId('more-share').click()
  await expect(phone.getByTestId('share-qr')).toBeVisible()

  // Back on Code, the phone can still edit.
  await phone.keyboard.press('Escape')
  await phone.getByTestId('mobile-nav-code').click()
  await typeInEditor(phone, '!')
  await expect.poll(() => editorText(ana)).toBe('tiny screen!')
})
