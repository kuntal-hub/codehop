import { readFile } from 'node:fs/promises'
import { expect, test, type Page, type WebSocket } from '@playwright/test'
import {
  createRoom,
  editorText,
  joinByLink,
  newPage,
  newTab,
  pickFiles,
  setName,
  startSolo,
  typeInEditor,
  waitForEditor,
} from './helpers'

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
  // A busy machine (a full E2E run, a slow laptop): storage writes lag behind the typing.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 10 })
  await typeInEditor(page, 'print(1)')
  // No pause: what was just typed must already be on its way to storage.
  await page.reload()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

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

/**
 * In a solo workspace holding a.py, b.py and x.py, on a busy machine (a full E2E run, a slow
 * laptop: storage writes lag behind the clicks): closes x.py, makes c.py and renames it d.ts,
 * then switches tabs quickly, ending on b.py (only at the end: losing any switch shows another
 * tab). Returns with the CPU still slowed down, with nothing awaited after the last switch.
 */
async function changeTabListQuickly(page: Page) {
  await startSolo(page)
  await newTab(page, 'a.py')
  await newTab(page, 'b.py')
  await newTab(page, 'x.py')
  await expect(page.getByTestId('editor-tab-title')).toHaveText(['a.py', 'b.py', 'x.py'])

  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 10 })
  await page.getByRole('button', { name: 'Close x.py' }).click()
  await page.getByRole('button', { name: 'Close tab' }).click()
  await page.getByRole('button', { name: 'New tab' }).first().click()
  await page.getByLabel('New file name').fill('c.py')
  await page.getByLabel('New file name').press('Enter')
  await page.getByTestId('editor-tab-title').filter({ hasText: 'c.py' }).dblclick()
  await page.getByLabel('Tab name').fill('d.ts')
  await page.getByLabel('Tab name').press('Enter')
  for (const key of ['Alt+3', 'Alt+1', 'Alt+3', 'Alt+1', 'Alt+2']) await page.keyboard.press(key)
  return cdp
}

/** The solo tab list as `changeTabListQuickly` leaves it. */
async function expectChangedTabList(page: Page) {
  await expect(page.getByTestId('editor-tab-title')).toHaveText(['a.py', 'b.py', 'd.ts'])
  await expect(page.getByRole('tab', { selected: true })).toHaveAccessibleName(/^b\.py/)
}

test('the last tab-list change survives a reload right after it', async ({ page }) => {
  const cdp = await changeTabListQuickly(page)
  // No pause: the last change must already be on its way to storage.
  await page.reload()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })

  await expectChangedTabList(page)
  await page.reload()
  await expectChangedTabList(page)
})

test('the last tab-list change survives a crash right after it', async ({ page, context }) => {
  const cdp = await changeTabListQuickly(page)
  // No pause: the page's process dies at once, with whatever it had not written yet.
  const crashed = page.waitForEvent('crash')
  void cdp.send('Page.crash').catch(() => undefined)
  await crashed

  const after = await context.newPage()
  await after.goto('/solo')
  await expectChangedTabList(after)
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

test('solo shows only what works alone', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'main.py')

  // No people, no chat, no locks.
  await expect(page.getByTestId('activity-explorer')).toBeVisible()
  await expect(page.getByTestId('activity-people')).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Show chat' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Hide chat' })).toHaveCount(0)
  await expect(page.getByRole('complementary', { name: 'Chat' })).toHaveCount(0)
  await expect(page.getByTestId('tab-lock')).toHaveCount(0)
  await expect(page.getByTestId('activity-leave')).toHaveCount(0)
  await expect(page.getByTestId('activity-close-solo')).toBeVisible()
  await expect(page.getByTestId('explorer-online-people')).toHaveCount(0)

  // The status bar says where the tabs are kept, not who is in the room.
  await expect(page.getByTestId('status-solo')).toContainText('Solo · saved on this device')
  await expect(page.getByTestId('status-room-code')).toHaveCount(0)
  await expect(page.getByTestId('status-members')).toHaveCount(0)

  // Settings: no presence switch and no room section.
  await page.getByTestId('activity-settings').click()
  await expect(page.getByTestId('editor-settings')).toBeVisible()
  await expect(page.getByText('Appear offline')).toHaveCount(0)
  await expect(page.getByTestId('setting-autocopy')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Room' })).toHaveCount(0)

  // The terminal refuses what needs a room.
  await page.keyboard.press('Control+Backquote')
  const input = page
    .locator('[data-testid=terminal-pane][data-active]')
    .getByTestId('terminal-input')
  await expect(input).toBeFocused()
  await input.fill('say hi')
  await input.press('Enter')
  await expect(page.getByTestId('terminal-output')).toContainText(
    "say: needs a room (you're in solo mode)",
  )
  await expect(page.getByTestId('terminal-prompt').last()).toContainText('@solo')

  // The palette has no chat command.
  await page.keyboard.press('F1')
  await page.getByTestId('palette-input').fill('chat')
  await expect(page.getByTestId('palette-list').getByRole('option', { name: /chat/i })).toHaveCount(
    0,
  )
  await page.getByTestId('palette-input').fill('')
  await expect(page.getByTestId('palette-list').getByRole('option', { name: /Lock/ })).toHaveCount(
    0,
  )
})

test('a room after solo has its room features back', async ({ page }) => {
  await startSolo(page)
  await page.getByTestId('activity-close-solo').click()
  await expect(page).toHaveURL('/')
  await expect(page.getByTestId('connection')).toHaveText('Connected')
  await setName(page, 'Ana')
  await page.getByRole('button', { name: 'Create room' }).click()
  await expect(page).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)

  await expect(page.getByTestId('chat-input')).toBeVisible()
  await expect(page.getByTestId('activity-people')).toBeVisible()
  await expect(page.getByTestId('status-room-code')).toBeVisible()
})

test('solo never contacts the server', async ({ page }) => {
  const backend = process.env.VITE_SERVER_URL ?? 'http://localhost:8787'
  const requests: string[] = []
  // The socket URL is `ws://…`; compare on the host, whatever the scheme.
  const backendHost = new URL(backend).host
  const isBackend = (url: URL) => url.host === backendHost
  // A sleeping or down server: every request to it fails, and is counted.
  await page.route(isBackend, (route) => {
    requests.push(route.request().url())
    return route.abort()
  })
  // Sockets are not routed by `route`: count them too, and never let them through.
  await page.routeWebSocket(isBackend, (ws) => {
    requests.push(ws.url())
    return ws.close()
  })

  await page.goto('/solo')
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible()
  await newTab(page, 'main.py')
  await typeInEditor(page, 'print(1)')
  await page.reload()
  await expect(page.getByTestId('editor-tab-title')).toHaveText('main.py')
  await waitForEditor(page)
  await expect.poll(() => editorText(page)).toBe('print(1)')

  expect(requests).toEqual([])
  await expect(page.getByTestId('wake-banner')).toHaveCount(0)
  await expect(page.getByText(/Connecting/)).toHaveCount(0)

  // Home starts the session: the backend is contacted from there on.
  await page.getByTestId('activity-close-solo').click()
  await expect(page).toHaveURL('/')
  await expect.poll(() => requests.length).toBeGreaterThan(0)
})

test('solo reached from home stops talking to the server, and home starts again', async ({
  page,
}) => {
  const backendHost = new URL(process.env.VITE_SERVER_URL ?? 'http://localhost:8787').host
  const sockets: WebSocket[] = []
  /** Everything that goes to or comes from the server, in order. */
  const traffic: string[] = []
  page.on('request', (req) => {
    if (new URL(req.url()).host === backendHost) traffic.push(`request ${req.url()}`)
  })
  page.on('websocket', (ws) => {
    if (new URL(ws.url()).host !== backendHost) return
    sockets.push(ws)
    traffic.push(`socket ${ws.url()}`)
    ws.on('framesent', (f) => traffic.push(`sent ${String(f.payload)}`))
    ws.on('framereceived', (f) => traffic.push(`received ${String(f.payload)}`))
  })

  // Home starts the session: the control socket is open.
  await page.goto('/')
  await expect(page.getByTestId('connection')).toHaveText('Connected')
  expect(sockets.length).toBeGreaterThan(0)

  await page.getByTestId('start-solo').click()
  await expect(page).toHaveURL('/solo')
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible()
  // The socket home opened is closed, and nothing reconnects.
  await expect.poll(() => sockets.every((ws) => ws.isClosed())).toBe(true)
  const settled = traffic.length
  await newTab(page, 'main.py')
  await typeInEditor(page, 'print(1)')
  await page.waitForTimeout(3000)
  expect(traffic.slice(settled)).toEqual([])
  expect(sockets.every((ws) => ws.isClosed())).toBe(true)

  // Home starts the session again, and rooms work as before.
  await page.getByTestId('activity-close-solo').click()
  await expect(page).toHaveURL('/')
  await expect(page.getByTestId('connection')).toHaveText('Connected')
  await setName(page, 'Ana')
  await page.getByRole('button', { name: 'Create room' }).click()
  await expect(page).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  await expect(page.getByTestId('chat-input')).toBeVisible()
  await newTab(page, 'room.ts')
  await expect(page.getByTestId('editor-tab-title')).toHaveText('room.ts')
})

/** Clicks a solo Export menu entry and returns the downloaded file's name and bytes. */
async function exportSoloAs(page: Page, label: RegExp): Promise<{ name: string; data: Buffer }> {
  await page.getByTestId('activity-export').click()
  const downloading = page.waitForEvent('download')
  await page.getByTestId('export-menu').getByRole('menuitem', { name: label }).click()
  const download = await downloading
  return { name: download.suggestedFilename(), data: await readFile(await download.path()) }
}

test('solo export downloads the files', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'a.ts')
  await typeInEditor(page, 'const a = 1')
  await newTab(page, 'b.py')
  await typeInEditor(page, 'print(2)')

  await page.getByTestId('activity-export').click()
  const menu = page.getByTestId('export-menu')
  await expect(menu.getByRole('menuitem', { name: /Markdown/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /zip/ })).toBeVisible()
  await expect(menu.getByRole('menuitem', { name: /JSON/ })).toHaveCount(0)
  await page.keyboard.press('Escape')

  const zip = await exportSoloAs(page, /zip/)
  expect(zip.name).toMatch(/^codehop-solo-\d{4}-\d{2}-\d{2}\.zip$/)
  // Tab files only: file names are stored as they are, and there is no chat.
  expect(zip.data.subarray(0, 2).toString()).toBe('PK')
  expect(zip.data.includes('a.ts')).toBe(true)
  expect(zip.data.includes('b.py')).toBe(true)
  expect(zip.data.includes('chat.md')).toBe(false)

  const md = await exportSoloAs(page, /Markdown/)
  expect(md.name).toMatch(/^codehop-solo-\d{4}-\d{2}-\d{2}\.md$/)
  const text = md.data.toString('utf8')
  expect(text).toContain('# Codehop solo workspace')
  expect(text).toContain('## a.ts')
  expect(text).toContain('const a = 1')
  expect(text).toContain('## b.py')
  expect(text).toContain('print(2)')
  expect(text).not.toContain('## Chat')
})

test('discard empties the solo workspace', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'main.py')
  await typeInEditor(page, 'print(1)')
  await expect.poll(() => editorText(page)).toBe('print(1)')

  await page.getByTestId('activity-settings').click()
  await page.getByTestId('discard-solo').click()
  const dialog = page.getByRole('alertdialog')
  await expect(dialog).toContainText('Discard the solo workspace?')
  await expect(dialog).toContainText(
    "All solo tabs and their content are deleted from this device. This can't be undone.",
  )
  await dialog.getByRole('button', { name: 'Discard' }).click()

  await expect(page.getByTestId('editor-tab')).toHaveCount(0)
  await expect(emptyEditor(page)).toBeVisible()
  // The tab's stored document is gone too, not only its place in the list.
  await expect
    .poll(async () =>
      page.evaluate(async () =>
        (await indexedDB.databases()).filter((d) => d.name?.startsWith('codehop-solo-tab-')),
      ),
    )
    .toEqual([])
  // Still solo, and a new tab works.
  await expect(page).toHaveURL('/solo')
  await newTab(page, 'again.py')
  await expect(page.getByTestId('editor-tab-title')).toHaveText('again.py')
  await expect.poll(() => editorText(page)).toBe('')

  // Nothing comes back: not the tab list, not the old content.
  await page.getByRole('button', { name: 'Close again.py' }).click()
  await page.getByRole('button', { name: 'Close tab' }).click()
  await page.reload()
  await expect(emptyEditor(page)).toBeVisible()
  await expect(page.getByTestId('editor-tab')).toHaveCount(0)

  await page.goto('/')
  await expect(page.getByTestId('start-solo')).toHaveText('Start coding')
})

test('discard from the palette empties the workspace', async ({ page }) => {
  await startSolo(page)
  await newTab(page, 'main.py')
  await typeInEditor(page, 'print(1)')

  await page.keyboard.press('F1')
  await page.getByTestId('palette-input').fill('discard')
  await page.getByRole('option', { name: /Discard solo workspace/ }).click()
  await page.getByRole('option', { name: 'Discard solo workspace', exact: true }).click()

  await expect(emptyEditor(page)).toBeVisible()
  await page.reload()
  await expect(emptyEditor(page)).toBeVisible()
})

/** The notice a browser tab shows while another one holds the solo workspace. */
function busyNotice(page: Page) {
  return page.getByRole('heading', { name: 'Solo is open in another tab' })
}

test('only one tab holds the solo workspace', async ({ page: a, context }) => {
  await startSolo(a)
  await newTab(a, 'a.ts')

  const b = await context.newPage()
  await b.goto('/solo')
  await expect(busyNotice(b)).toBeVisible()
  await expect(b.getByRole('region', { name: 'Editor' })).toHaveCount(0)

  await b.getByRole('button', { name: 'Use it here' }).click()
  await expect(b.getByTestId('editor-tab-title')).toHaveText('a.ts')
  await expect(busyNotice(a)).toBeVisible()
  await expect(a.getByRole('region', { name: 'Editor' })).toHaveCount(0)
  await expect(a.getByRole('link', { name: 'Go to home' })).toBeVisible()
})

test('a takeover keeps what the other tab did last', async ({ page: a, context }) => {
  await startSolo(a)
  await newTab(a, 'a.ts')
  const b = await context.newPage()
  await b.goto('/solo')
  await expect(busyNotice(b)).toBeVisible()

  // A busy machine: storage writes lag behind. Type, add a tab, and be taken over at once.
  const cdp = await a.context().newCDPSession(a)
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 10 })
  await typeInEditor(a, 'let x = 1')
  await a.keyboard.press('Control+Backquote')
  const input = a.locator('[data-testid=terminal-pane][data-active]').getByTestId('terminal-input')
  await input.fill('touch b.py')
  await input.press('Enter')
  await b.getByRole('button', { name: 'Use it here' }).click()

  await expect(busyNotice(a)).toBeVisible()
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 })
  await expect(b.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.py'])
  await b.getByTestId('editor-tab-title').first().click()
  await waitForEditor(b)
  await expect.poll(() => editorText(b)).toBe('let x = 1')

  // And back: A gets B's edits, and B is told.
  // The terminal A opened is open here too, and takes the focus once it has loaded.
  await expect(
    b.locator('[data-testid=terminal-pane][data-active]').getByTestId('terminal-input'),
  ).toBeVisible()
  await typeInEditor(b, ';')
  await expect.poll(() => editorText(b)).toBe('let x = 1;')
  await a.getByRole('button', { name: 'Use it here' }).click()
  await expect(busyNotice(b)).toBeVisible()
  await expect(a.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.py'])
  await a.getByTestId('editor-tab-title').first().click()
  await waitForEditor(a)
  await expect.poll(() => editorText(a)).toBe('let x = 1;')
})

test('leaving solo frees it for another tab', async ({ page: a, context }) => {
  await startSolo(a)
  await newTab(a, 'a.ts')
  await a.getByTestId('activity-close-solo').click()
  await expect(a).toHaveURL('/')

  const b = await context.newPage()
  await b.goto('/solo')
  await expect(b.getByTestId('editor-tab-title')).toHaveText('a.ts')
  await expect(busyNotice(b)).toHaveCount(0)
})

test('taken back while it was still opening, a tab can take it over again', async ({
  page: a,
  context,
}) => {
  await startSolo(a)
  await newTab(a, 'a.ts')
  const b = await context.newPage()
  await b.goto('/solo')
  await expect(busyNotice(b)).toBeVisible()

  // Hold up reading the tab list (a slow disk): B takes the workspace but stays opening it.
  await b.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const req = indexedDB.open('codehop-solo')
        req.onsuccess = () => {
          const db = req.result
          const store = db.transaction('meta', 'readwrite').objectStore('meta')
          const flag = window as unknown as { releaseMeta?: boolean }
          const spin = () => {
            if (flag.releaseMeta === true) return
            store.get('workspace').onsuccess = spin
          }
          spin()
          resolve()
        }
      }),
  )
  await b.getByRole('button', { name: 'Use it here' }).click()
  await expect(busyNotice(a)).toBeVisible()
  // B holds the workspace (its takeover check holds it only for a moment).
  const held = () =>
    a.evaluate(async () =>
      ((await navigator.locks.query()).held ?? []).some((l) => l.name === 'codehop-solo'),
    )
  await expect.poll(held).toBe(true)
  await a.waitForTimeout(300)
  expect(await held()).toBe(true)
  await expect(b.getByRole('region', { name: 'Editor' })).toHaveCount(0)

  // A takes it back while B is still opening it.
  await a.getByRole('button', { name: 'Use it here' }).click()
  await b.evaluate(() => {
    ;(window as unknown as { releaseMeta?: boolean }).releaseMeta = true
  })
  await expect(a.getByTestId('editor-tab-title')).toHaveText('a.ts')

  // B shows the notice, and can take it over again.
  await expect(busyNotice(b)).toBeVisible()
  const useHere = b.getByRole('button', { name: 'Use it here' })
  await expect(useHere).toBeEnabled()
  await useHere.click()
  await expect(b.getByTestId('editor-tab-title')).toHaveText('a.ts')
  await expect(busyNotice(a)).toBeVisible()
})

test('a holder that does not let go leaves the other tab on the notice', async ({ context }) => {
  // A tab that holds the workspace and never answers (frozen, or an older version).
  const stuck = await context.newPage()
  await stuck.goto('/')
  await stuck.evaluate(() => {
    void navigator.locks.request('codehop-solo', () => new Promise(() => undefined))
  })

  const b = await context.newPage()
  await b.goto('/solo')
  await expect(busyNotice(b)).toBeVisible()
  const useHere = b.getByRole('button', { name: 'Use it here' })
  await useHere.click()
  await expect(useHere).toBeDisabled()
  // Gives up after 3 s: still the notice, and it can be tried again.
  await expect(useHere).toBeEnabled({ timeout: 10_000 })
  await expect(busyNotice(b)).toBeVisible()
  await expect(b.getByRole('region', { name: 'Editor' })).toHaveCount(0)

  // Once it lets go, the next try gets the workspace.
  await stuck.close()
  await useHere.click()
  await expect(b.getByRole('region', { name: 'Editor' })).toBeVisible()
})

test('solo wording has no room in it', async ({ page }) => {
  await startSolo(page)
  await page.keyboard.press('Control+Backquote')
  const pane = page.locator('[data-testid=terminal-pane][data-active]')
  const input = pane.getByTestId('terminal-input')
  const output = pane.getByTestId('terminal-output')
  const run = async (line: string) => {
    await input.fill(line)
    await input.press('Enter')
  }

  // Terminal tab commands act on this device at once.
  await run('whoami')
  await expect(output).toContainText('solo mode')
  await run('touch a.py')
  await expect(output).toContainText('Created a.py (Python)')
  await run('help')
  await expect(output).toContainText('TABS')
  await expect(output).not.toContainText('PEOPLE')
  await expect(output).not.toContainText('tab lock')

  // Closing asks without "for everyone".
  await run('rm a.py')
  await expect(pane.getByTestId('terminal-question')).toContainText('Close a.py?')
  await expect(pane.getByTestId('terminal-question')).not.toContainText('everyone')
  await input.fill('y')
  await input.press('Enter')
  await expect(output).toContainText('Closed a.py')

  // The tab limit does not talk about a room.
  for (let i = 1; i <= 10; i++) await run(`touch t${String(i)}.txt`)
  await expect(page.getByTestId('editor-tab')).toHaveCount(10)
  await page.keyboard.press('Control+o')
  const toasts = page.getByRole('region', { name: /Notifications/ })
  await expect(toasts).toContainText('You can have at most 10 tabs.')
  await expect(toasts).not.toContainText('room')
})

/** Opens a solo workspace with `a.ts` (`let a = 1`) and `b.md`, from a fresh load of `/solo`. */
async function soloWithTwoTabs(page: Page): Promise<void> {
  // Straight to /solo: no page has started the session, Share has to.
  await page.goto('/solo')
  await expect(page.getByRole('region', { name: 'Editor' })).toBeVisible()
  await newTab(page, 'a.ts')
  await typeInEditor(page, 'let a = 1')
  await expect.poll(() => editorText(page)).toBe('let a = 1')
  await newTab(page, 'b.md')
}

/** Share as room from the activity bar, as someone with no saved name. */
async function shareAsRoom(page: Page, name: string): Promise<string> {
  await page.getByTestId('activity-share').click()
  const dialog = page.getByTestId('solo-share-dialog')
  await expect(dialog).toContainText('2 tabs')
  await dialog.getByLabel('Your name (shown to others)').fill(name)
  await dialog.getByRole('button', { name: 'Create room' }).click()
  await expect(page).toHaveURL(/\/room\/[0-9A-HJKMNP-TV-Z]{6}$/)
  return new URL(page.url()).pathname.split('/').pop() ?? ''
}

test('share turns the solo tabs into a room and keeps solo as it was', async ({
  page: ana,
  browser,
}) => {
  await soloWithTwoTabs(ana)
  const code = await shareAsRoom(ana, 'Ana')

  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  await ana.getByTestId('editor-tab-title').first().click()
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('let a = 1')
  // A room: chat and people are there.
  await expect(ana.getByTestId('chat-input')).toBeVisible()
  await expect(ana.getByTestId('activity-people')).toBeVisible()

  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  // The room goes on without solo: a third tab is the room's only.
  await newTab(ben, 'c.py')
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md', 'c.py'])

  // Ana goes home (leaving the room) and back to solo: the same two tabs, as they were.
  await ana.getByTestId('activity-leave').click()
  await ana.getByRole('button', { name: 'Leave', exact: true }).click()
  await expect(ana).toHaveURL('/')
  await expect(ana.getByTestId('start-solo')).toHaveText('Continue coding · 2 tabs')
  await ana.getByTestId('start-solo').click()
  await expect(ana).toHaveURL('/solo')
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  await ana.getByTestId('editor-tab-title').first().click()
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('let a = 1')
})

test('a room left behind never changes the solo tabs', async ({ page: ana, browser }) => {
  await soloWithTwoTabs(ana)
  const code = await shareAsRoom(ana, 'Ana')
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  const ben = await newPage(browser)
  await joinByLink(ben, code, 'Ben')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])

  // Back to solo through history, without leaving the room first.
  await ana.goBack()
  await expect(ana).toHaveURL('/solo')
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  // Solo has left the room: Ana is gone from it.
  await expect(ben.getByTestId('status-members')).toContainText('1/')

  // What happens in the room does not reach solo.
  await newTab(ben, 'c.py')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md', 'c.py'])
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])

  await ana.reload()
  await expect(ana.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  await ana.getByTestId('editor-tab-title').first().click()
  await waitForEditor(ana)
  await expect.poll(() => editorText(ana)).toBe('let a = 1')
})

test('share needs the server', async ({ page, context }) => {
  await soloWithTwoTabs(page)
  await context.setOffline(true)

  await page.getByTestId('activity-share').click()
  const dialog = page.getByTestId('solo-share-dialog')
  await dialog.getByLabel('Your name (shown to others)').fill('Ana')
  await dialog.getByRole('button', { name: 'Create room' }).click()

  await expect(page.getByRole('region', { name: /Notifications/ })).toContainText(
    "Can't reach the server. Try again when you're online.",
    { timeout: 15_000 },
  )
  await expect(page).toHaveURL('/solo')
  await expect(page.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])

  // The session Share started stops again: back online, solo still doesn't connect.
  const sockets: string[] = []
  page.on('websocket', (ws) => sockets.push(ws.url()))
  await context.setOffline(false)
  await page.waitForTimeout(3000)
  expect(sockets).toEqual([])
})

test('a share can be cancelled while the room is on its way, and nothing changes', async ({
  page,
}) => {
  // A server that never answers `room:create` (everything else goes through).
  let socketClosed = false
  await page.routeWebSocket(/\/control$/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      if (!String(message).includes('"room:create"')) server.send(message)
    })
    server.onMessage((message) => {
      ws.send(message)
    })
    ws.onClose(() => {
      socketClosed = true
      void server.close()
    })
  })
  await soloWithTwoTabs(page)

  await page.getByTestId('activity-share').click()
  const dialog = page.getByTestId('solo-share-dialog')
  await dialog.getByLabel('Your name (shown to others)').fill('Ana')
  await dialog.getByRole('button', { name: 'Create room' }).click()
  await expect(dialog.getByRole('button', { name: 'Creating the room…' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Cancel' }).click()

  await expect(dialog).toBeHidden()
  await expect(page).toHaveURL('/solo')
  await expect(page.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])
  // The session Share started stops again.
  await expect.poll(() => socketClosed).toBe(true)
  await page.reload()
  await expect(page.getByTestId('editor-tab-title')).toHaveText(['a.ts', 'b.md'])

  // And it can be tried again.
  await page.getByTestId('activity-share').click()
  await expect(dialog.getByRole('button', { name: 'Create room' })).toBeEnabled()
})

test('solo shows you offline to your people; back home, an invite reaches you and solo stays', async ({
  browser,
}) => {
  // Ana and Ben met in a room, so each sees whether the other is online.
  const ana = await newPage(browser)
  const first = await createRoom(ana, 'Ana')
  const ben = await newPage(browser)
  await joinByLink(ben, first, 'Ben')
  await expect(ana.getByTestId('status-members')).toContainText('2/')
  await ana.goto('/')
  const benStatus = ana
    .getByTestId('person-row')
    .filter({ hasText: 'Ben' })
    .getByTestId('person-status')

  // Ben goes home (the session runs: he is online) and on to solo, where he has a tab.
  await ben.goto('/')
  await expect(benStatus).toHaveText('Online')
  await startSolo(ben)
  await newTab(ben, 'mine.py')
  // Solo doesn't talk to the server: Ben is offline to his people (no invite can reach him).
  await expect(benStatus).toHaveText('Offline')

  // Back home, Ben is online again.
  await ben.getByTestId('activity-close-solo').click()
  await expect(ben).toHaveURL('/')
  await expect(benStatus).toHaveText('Online')

  // Ana opens a new room with a tab, and invites Ben.
  await ana.getByRole('button', { name: 'Create room' }).click()
  await expect(ana).toHaveURL(/\/room\//)
  const second = new URL(ana.url()).pathname.split('/').pop() ?? ''
  await newTab(ana, 'room.ts')
  const row = ana
    .getByTestId('explorer-online-people')
    .getByTestId('invite-row')
    .filter({ hasText: 'Ben' })
  await row.getByRole('button', { name: 'Invite' }).click()

  // Ben joins from home: the room shows its own tab, not the solo one.
  const toasts = ben.getByRole('region', { name: /Notifications/ })
  await toasts.getByRole('button', { name: 'Join', exact: true }).click()
  await expect(ben).toHaveURL(`/room/${second}`)
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['room.ts'])
  await expect(ben.getByTestId('chat-input')).toBeVisible()

  // Solo still holds Ben's own tab.
  await ben.goto('/solo')
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['mine.py'])
  await ben.reload()
  await expect(ben.getByTestId('editor-tab-title')).toHaveText(['mine.py'])
})

test.describe('offline', () => {
  // The only tests that need the service worker (blocked by default: see playwright.config.ts).
  test.use({ serviceWorkers: 'allow' })

  test('solo works offline after one visit', async ({ page, context }) => {
    // One online visit lets the service worker precache the whole app.
    await page.goto('/')
    await page.evaluate(() => navigator.serviceWorker.ready)
    await expect
      .poll(
        () =>
          page.evaluate(async () => {
            for (const name of await caches.keys()) {
              if (!name.includes('workbox-precache')) continue
              const keys = await (await caches.open(name)).keys()
              if (keys.some((r) => new URL(r.url).pathname === '/index.html')) return true
            }
            return false
          }),
        { timeout: 60_000 },
      )
      .toBe(true)

    await context.setOffline(true)
    await page.goto('/solo')
    await expect(emptyEditor(page)).toBeVisible()
    await newTab(page, 'x.ts')
    await typeInEditor(page, 'const a = 1')
    await expect.poll(() => editorText(page)).toBe('const a = 1')

    await page.reload()
    await expect(page.getByTestId('editor-tab-title')).toHaveText('x.ts')
    await waitForEditor(page)
    await expect.poll(() => editorText(page)).toBe('const a = 1')
  })
})
