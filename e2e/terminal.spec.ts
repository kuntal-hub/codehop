import { expect, test, type Page } from '@playwright/test'
import { twoPeople } from './helpers'

/** The focused terminal session (several can be open). */
const pane = (page: Page) => page.locator('[data-testid=terminal-pane][data-active]')
const prompt = (page: Page) => pane(page).getByTestId('terminal-input')
const output = (page: Page) => pane(page).getByTestId('terminal-output')
const tabs = (page: Page) => page.getByTestId('terminal-tab')

async function openTerminal(page: Page): Promise<void> {
  await page.keyboard.press('Control+Backquote')
  await expect(prompt(page)).toBeFocused()
}

/** Types a command in the focused terminal and presses Enter. */
async function run(page: Page, line: string): Promise<void> {
  const input = prompt(page)
  await input.fill(line)
  await input.press('Enter')
}

test('drive the room from the terminal', async ({ browser }) => {
  const { ana, ben } = await twoPeople(browser)
  await openTerminal(ana)
  await expect(output(ana)).toContainText('CodeShare terminal')
  // The host's prompt ends with # (like root), with the room code in it.
  await expect(pane(ana).getByTestId('terminal-prompt').last()).toContainText('Ana@')
  await expect(pane(ana).getByTestId('terminal-prompt').last()).toContainText('#')

  await run(ana, 'help')
  for (const group of ['GENERAL', 'TABS', 'CHAT', 'PEOPLE', 'ROOM', 'VIEW', 'TERMINAL']) {
    await expect(output(ana)).toContainText(group)
  }

  // Create a tab: everyone sees it, and the prompt's "directory" follows the active tab.
  await run(ana, 'touch main.py')
  await expect(output(ana)).toContainText('Created main.py (Python)')
  await expect(ben.getByTestId('editor-tab')).toContainText(['main.py'])
  await expect(pane(ana).getByTestId('terminal-prompt').last()).toContainText('~/main.py')

  await run(ana, 'ls')
  await expect(output(ana).locator('table').last()).toContainText('main.py')

  // Chat from the terminal.
  await run(ana, 'say hello from the terminal')
  await expect(ben.getByTestId('chat-message').last()).toContainText('hello from the terminal')

  // Host settings.
  await run(ana, 'room set max 5')
  await expect(ana.getByTestId('status-members')).toContainText('/5')

  // Typos get a suggestion.
  await run(ana, 'tba')
  await expect(output(ana)).toContainText('command not found: tba')
  await expect(output(ana)).toContainText('Did you mean tab?')

  // Only the host may run host commands.
  await openTerminal(ben)
  await run(ben, 'room set max 3')
  await expect(output(ben)).toContainText('only the host can do this')
  // Members get a $ prompt.
  await expect(pane(ben).getByTestId('terminal-prompt').last()).toContainText('$')
})

test('completion, history and confirmations', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  await openTerminal(ana)
  const input = prompt(ana)

  // Tab completes a unique command; a second Tab lists subcommands.
  await input.fill('tou')
  await input.press('Tab')
  await expect(input).toHaveValue('touch ')
  await input.fill('tab ')
  await input.press('Tab')
  await expect(pane(ana).getByTestId('terminal-completions')).toContainText('new')
  await expect(pane(ana).getByTestId('terminal-completions')).toContainText('rename')

  await run(ana, 'tab new notes.md')
  await expect(output(ana)).toContainText('Created notes.md (Markdown)')

  // ↑ brings back the last command.
  await input.press('ArrowUp')
  await expect(input).toHaveValue('tab new notes.md')
  await input.fill('')

  // Closing asks first; "n" keeps the tab, "y" closes it.
  await run(ana, 'rm notes.md')
  await expect(pane(ana).getByTestId('terminal-question')).toContainText(
    'Close notes.md for everyone?',
  )
  await run(ana, 'n')
  await expect(output(ana)).toContainText('Kept it open.')
  await run(ana, 'rm notes')
  await run(ana, 'y')
  await expect(output(ana)).toContainText('Closed notes.md')
  await expect(ana.getByTestId('editor-tab')).toHaveCount(0)

  // Ctrl+L clears; Ctrl+` hides the panel when it has focus.
  await input.press('Control+l')
  await expect(output(ana)).not.toContainText('Closed notes.md')
  await ana.keyboard.press('Control+Backquote')
  await expect(ana.getByTestId('terminal-panel')).toBeHidden()
  await expect(ana.getByTestId('status-terminal')).toHaveAttribute('aria-pressed', 'false')
  // Opening again keeps the history (answers to y/N questions aren't in it) and focuses the prompt.
  await openTerminal(ana)
  await input.press('ArrowUp')
  await expect(input).toHaveValue('rm notes')
})

test('grep finds text in tabs and cat prints a tab', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  await openTerminal(ana)
  await run(ana, 'touch app.ts')
  await expect(output(ana)).toContainText('Created app.ts')
  // Type into the editor, then search for it from the terminal.
  const editor = ana.getByTestId('editor-pane').locator('.view-lines, .cm-content').first()
  await editor.click()
  await ana.keyboard.type('const answer = 42\n// TODO: ship it')
  await openTerminal(ana)
  await run(ana, 'grep todo')
  await expect(output(ana)).toContainText('app.ts:2')
  await expect(output(ana)).toContainText('1 match in 1 tab')
  await run(ana, 'cat app.ts')
  await expect(pane(ana).getByTestId('terminal-code').last()).toContainText('const answer = 42')
})

test('several terminals: tabs, labels, splits, find and kill', async ({ browser }) => {
  const { ana } = await twoPeople(browser)
  // The activity bar (left) opens the terminal.
  await ana.getByTestId('activity-terminal').click()
  await expect(prompt(ana)).toBeFocused()
  await expect(ana.getByTestId('activity-terminal')).toHaveAttribute('aria-pressed', 'true')
  await expect(tabs(ana)).toHaveCount(1)

  // "+" opens a second terminal and focuses it; the activity bar counts them.
  await ana.getByTestId('terminal-new').click()
  await expect(tabs(ana)).toHaveCount(2)
  await expect(tabs(ana).nth(1)).toHaveAttribute('aria-selected', 'true')
  await expect(prompt(ana)).toBeFocused()
  await expect(ana.getByTestId('activity-terminal-badge')).toHaveText('2')

  // Label it from the prompt.
  await run(ana, 'terminal rename Chat watch')
  await expect(tabs(ana).nth(1)).toContainText('Chat watch')
  await run(ana, 'terminal color cyan')
  await run(ana, 'terminal icon comment-discussion')
  await expect(tabs(ana).nth(1).locator('.codicon-comment-discussion')).toHaveClass(/term-cyan/)

  // A command keeps running in its terminal while another is used; new output there is flagged.
  await run(ana, 'chat tail')
  await expect(tabs(ana).nth(1).locator('.codicon-loading')).toBeVisible()
  await tabs(ana).nth(0).click()
  await expect(prompt(ana)).toBeFocused()
  await run(ana, 'say ping from terminal one')
  await expect(ana.getByTestId('terminal-tab-unseen')).toHaveCount(1)
  await tabs(ana).nth(1).click()
  await expect(output(ana)).toContainText('ping from terminal one')
  await expect(ana.getByTestId('terminal-tab-unseen')).toHaveCount(0)
  await prompt(ana).press('Control+c')
  await expect(tabs(ana).nth(1).locator('.codicon-loading')).toHaveCount(0)

  // Double-click renames in place.
  await tabs(ana).nth(0).dblclick()
  const rename = ana.getByTestId('terminal-rename-input')
  await rename.fill('Admin')
  await rename.press('Enter')
  await expect(tabs(ana).nth(0)).toContainText('Admin')

  // Right-click: change the colour.
  await tabs(ana).nth(0).click({ button: 'right' })
  await ana.getByTestId('term-menu-color').click()
  await ana.getByTestId('term-color-red').click()
  await expect(tabs(ana).nth(0).locator('.codicon').first()).toHaveClass(/term-red/)

  // New terminal with a label: name, colour and icon at once.
  await ana.getByTestId('terminal-new-options').click()
  await ana.getByTestId('term-new-label').click()
  await ana.getByTestId('terminal-label-name').fill('Deploy')
  await ana.getByTestId('terminal-label-color-green').click()
  await ana.getByTestId('terminal-label-icon-rocket').click()
  await ana.getByTestId('terminal-label-submit').click()
  await expect(tabs(ana)).toHaveCount(3)
  await expect(tabs(ana).nth(2)).toContainText('Deploy')
  await expect(tabs(ana).nth(2).locator('.codicon-rocket')).toHaveClass(/term-green/)

  // Split: two terminals side by side; `exit` closes the one it runs in.
  await ana.getByTestId('terminal-split').click()
  await expect(ana.locator('[data-testid=terminal-pane]:visible')).toHaveCount(2)
  await expect(tabs(ana)).toHaveCount(4)
  await run(ana, 'exit')
  await expect(ana.locator('[data-testid=terminal-pane]:visible')).toHaveCount(1)
  await expect(tabs(ana)).toHaveCount(3)

  // Find in the output.
  await tabs(ana).nth(1).click()
  await prompt(ana).press('Control+f')
  const find = ana.getByTestId('terminal-find-input')
  await expect(find).toBeFocused()
  await find.fill('PING')
  await expect(ana.getByTestId('terminal-find-count')).toHaveText('1 of 1')
  await find.press('Escape')
  await expect(ana.getByTestId('terminal-find')).toBeHidden()
  await expect(prompt(ana)).toBeFocused()

  // `terminal list` lists them; kill one from the tab's trash button.
  await run(ana, 'terminal list')
  await expect(output(ana).locator('table').last()).toContainText('Deploy')
  await tabs(ana).nth(2).hover()
  await tabs(ana).nth(2).getByTestId('terminal-tab-kill').click()
  await expect(tabs(ana)).toHaveCount(2)

  // Killing every terminal hides the panel.
  await ana.getByTestId('terminal-new-options').click()
  await ana.getByTestId('term-kill-all').click()
  await expect(ana.getByTestId('terminal-panel')).toBeHidden()
  await expect(ana.getByTestId('activity-terminal')).toHaveAttribute('aria-pressed', 'false')

  // Opening again starts a fresh terminal.
  await openTerminal(ana)
  await expect(tabs(ana)).toHaveCount(1)
})
