import { devices, expect, test } from '@playwright/test'
import {
  editorText,
  joinByLink,
  newPage,
  newTab,
  twoPeople,
  typeInEditor,
  waitForEditor,
} from './helpers'

test('two people co-edit the same tab live', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await newTab(ana)
  await expect(ben.getByTestId('editor-tab')).toHaveCount(1)
  await waitForEditor(ben)

  await typeInEditor(ana, 'const answer = 42')
  await expect.poll(() => editorText(ben)).toBe('const answer = 42')

  await typeInEditor(ben, '\nconsole.log(answer)')
  await expect.poll(() => editorText(ana)).toContain('console.log(answer)')
  await expect.poll(() => editorText(ben)).toBe('const answer = 42\nconsole.log(answer)')
})

test('a locked tab is read-only for everyone but its owner', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await newTab(ben)
  await typeInEditor(ben, 'owned by Ben')
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('owned by Ben')

  await ben.getByTestId('tab-lock').click()
  await expect(ana.getByTestId('lock-banner')).toContainText('Locked by Ben')
  await expect(ana.getByTestId('editor-tab')).toHaveAttribute('data-locked', 'true')
  await expect(ana.getByTestId('status-lock')).toContainText('Locked by Ben')
  await expect(ben.getByTestId('lock-banner')).toContainText('You locked this tab')

  // Ana (also the host) can't type.
  await typeInEditor(ana, 'sneaky')
  await expect.poll(() => editorText(ana)).toBe('owned by Ben')
  // Ben still can, and Ana sees it.
  await typeInEditor(ben, '!')
  await expect.poll(() => editorText(ana)).toBe('owned by Ben!')

  // The host force-unlocks; then Ana can edit again.
  await ana.getByTestId('lock-banner').getByRole('button', { name: 'Force unlock' }).click()
  await expect(ana.getByTestId('lock-banner')).toHaveCount(0)
  await expect(ben.getByTestId('lock-banner')).toHaveCount(0)
  await typeInEditor(ana, ' ok')
  await expect.poll(() => editorText(ben)).toBe('owned by Ben! ok')
})

test('tabs can be renamed, re-languaged and closed', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await newTab(ana)
  await expect(ben.getByTestId('editor-tab')).toHaveCount(1)

  await ana.getByTestId('editor-tab-title').dblclick()
  await ana.getByLabel('Tab name').fill('query.sql')
  await ana.getByLabel('Tab name').press('Enter')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText('query.sql')
  await expect(ben.getByTestId('tab-language')).toHaveText('SQL')
  await expect(ben.getByTestId('status-language')).toHaveText('SQL')

  await ben.getByTestId('tab-language').click()
  await ben.getByRole('menuitem', { name: 'Python' }).click()
  await expect(ana.getByTestId('tab-language')).toHaveText('Python')
  // The extension follows the language.
  await expect(ana.getByTestId('editor-tab-title')).toHaveText('query.py')

  await ana.getByTestId('editor-tab-title').dblclick()
  await ana.getByLabel('Tab name').fill('query.sql')
  await ana.getByLabel('Tab name').press('Enter')
  await expect(ben.getByTestId('tab-language')).toHaveText('SQL')

  // Only the owner or host can close: Ben has no close button.
  await expect(ben.getByRole('button', { name: 'Close query.sql' })).toHaveCount(0)
  await ana.getByRole('button', { name: 'Close query.sql' }).click()
  await ana.getByRole('button', { name: 'Close tab' }).click()
  await expect(ben.getByTestId('editor-tab')).toHaveCount(0)
  await expect(ana.getByTestId('editor-tab')).toHaveCount(0)
})

test('new files are named first; the language follows the extension and back', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)

  // Explorer: New File, type a name with an extension, Enter.
  await ana.getByTestId('explorer-new-file').click()
  await ana.getByLabel('New file name').fill('index.js')
  await ana.getByLabel('New file name').press('Enter')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText('index.js')
  await expect(ben.getByTestId('tab-language')).toHaveText('JavaScript')
  await expect(ana.getByTestId('explorer-tabs')).toContainText('index.js')
  // The new file's editor has the focus, as in VS Code.
  await waitForEditor(ana)
  await ana.keyboard.type('let a = 1')
  await expect.poll(() => editorText(ben)).toBe('let a = 1')

  // The + button asks for a name too. A taken name is refused (case-insensitively).
  await ana.getByRole('button', { name: 'New tab' }).click()
  await ana.getByLabel('New file name').fill('INDEX.JS')
  await ana.getByLabel('New file name').press('Enter')
  await expect(ana.getByTestId('new-file-error')).toContainText('already exists')
  await ana.getByLabel('New file name').press('Escape')
  await expect(ana.getByLabel('New file name')).toHaveCount(0)
  await expect(ana.getByTestId('editor-tab')).toHaveCount(1)

  // An empty name and a click elsewhere: nothing is created.
  await ana.getByRole('button', { name: 'New tab' }).click()
  await ana.getByTestId('editor-pane').click()
  await expect(ana.getByLabel('New file name')).toHaveCount(0)
  await expect(ana.getByTestId('editor-tab')).toHaveCount(1)

  await newTab(ana, 'App.tsx')
  await expect(ben.getByTestId('editor-tab')).toHaveCount(2)
  await expect(ana.getByTestId('tab-language')).toHaveText('TypeScript')

  // Picking a language changes the extension, keeping JSX's x between JS and TS.
  await ana.getByTestId('tab-language').click()
  await ana.getByRole('menuitem', { name: 'JavaScript' }).click()
  await expect(ben.getByTestId('editor-tab-title').last()).toHaveText('App.jsx')
  await ana.getByTestId('tab-language').click()
  await ana.getByRole('menuitem', { name: 'Python' }).click()
  await expect(ben.getByTestId('editor-tab-title').last()).toHaveText('App.py')
  await expect(ana.getByTestId('status-language')).toHaveText('Python')
})

test('a chat message can be opened as a new tab, and a selection sent back', async ({
  browser,
}) => {
  const { ana, ben } = await twoPeople(browser)
  await ben.getByTestId('chat-input').fill('```py\ndef hi():\n    return "hi"\n```')
  await ben.getByTestId('chat-input').press('Control+Enter')

  const msg = ana.getByTestId('chat-message').last()
  await expect(msg.getByTestId('code-block')).toBeVisible()
  await msg.hover()
  await msg.getByRole('button', { name: 'Open as new tab' }).click()
  await expect(ana.getByTestId('editor-tab-title')).toHaveText('Ben-snippet.py')
  await expect(ana.getByTestId('tab-language')).toHaveText('Python')
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('def hi():\n    return "hi"')

  // Select everything and send it to chat.
  await ana.getByTestId('editor-pane').locator('.view-lines').click()
  await ana.keyboard.press('ControlOrMeta+A')
  await ana.getByTestId('tab-more').click()
  await ana.getByRole('menuitem', { name: 'Send selection to chat' }).click()
  const sent = ben.getByTestId('chat-message').last()
  await expect(sent.getByTestId('code-block')).toContainText('return "hi"')
  await expect(sent.getByTestId('code-block')).toContainText('python')
})

test('a phone uses CodeMirror and co-edits with a desktop', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  const phoneContext = await browser.newContext({ ...devices['Pixel 7'] })
  const phone = await phoneContext.newPage()
  await joinByLink(phone, code, 'Pia')

  await newTab(ana)
  await expect(phone.getByTestId('editor-tab')).toHaveCount(1)
  await expect(phone.getByTestId('codemirror-editor')).toBeVisible()
  await expect(phone.getByTestId('monaco-editor')).toHaveCount(0)
  await waitForEditor(phone)

  await typeInEditor(ana, 'from desktop')
  await expect.poll(() => editorText(phone)).toBe('from desktop')
  await typeInEditor(phone, ' and phone')
  await expect.poll(() => editorText(ana)).toBe('from desktop and phone')
})

test('a new browser joining later gets the current content', async ({ browser }) => {
  const { ana, code } = await twoPeople(browser)
  await newTab(ana)
  await typeInEditor(ana, 'already here')
  const late = await newPage(browser)
  await joinByLink(late, code, 'Cat')
  await waitForEditor(late)
  await expect.poll(() => editorText(late)).toBe('already here')
})
