import { create } from 'zustand'
import { loadDisplayName, saveDisplayName } from '@/lib/identity'
import { local } from '@/lib/storage'

export type ThemePref = 'system' | 'light' | 'dark'
export type Theme = 'light' | 'dark'

const media =
  typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null

function loadThemePref(): ThemePref {
  const v = local.get('theme')
  return v === 'light' || v === 'dark' ? v : 'system'
}

function resolve(pref: ThemePref): Theme {
  if (pref !== 'system') return pref
  return media?.matches === true ? 'dark' : 'light'
}

interface PrefsState {
  displayName: string | null
  themePref: ThemePref
  theme: Theme
  /** Copy new messages from others to the clipboard (off by default). */
  autoCopy: boolean
  /** Your people see you as offline (you still see them). Off by default. */
  appearOffline: boolean
  /** On a small screen, a room is a full-screen chat and nothing else. Off by default. */
  chatMode: boolean
  setDisplayName: (name: string) => void
  toggleTheme: () => void
  setAutoCopy: (on: boolean) => void
  setAppearOffline: (on: boolean) => void
  setChatMode: (on: boolean) => void
}

export const usePrefs = create<PrefsState>((set, get) => ({
  displayName: loadDisplayName(),
  themePref: loadThemePref(),
  theme: resolve(loadThemePref()),
  autoCopy: local.get('autoCopy') === '1',
  setAutoCopy: (on) => {
    local.set('autoCopy', on ? '1' : '0')
    set({ autoCopy: on })
  },
  appearOffline: local.get('appearOffline') === '1',
  setAppearOffline: (on) => {
    local.set('appearOffline', on ? '1' : '0')
    set({ appearOffline: on })
  },
  chatMode: local.get('chatMode') === '1',
  setChatMode: (on) => {
    local.set('chatMode', on ? '1' : '0')
    set({ chatMode: on })
  },
  setDisplayName: (name) => {
    saveDisplayName(name)
    set({ displayName: name.trim() })
  },
  toggleTheme: () => {
    const next: Theme = get().theme === 'dark' ? 'light' : 'dark'
    local.set('theme', next)
    set({ themePref: next, theme: next })
  },
}))

function applyTheme(theme: Theme): void {
  const root = document.documentElement
  root.classList.toggle('dark', theme === 'dark')
  root.style.colorScheme = theme
  // Title bar colour of the installed app (and the mobile browser bar): the editor background.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme === 'dark' ? '#1e1e1e' : '#ffffff')
}

/** Keeps <html> in sync with the theme and follows the OS while the preference is "system". */
export function initTheme(): void {
  applyTheme(usePrefs.getState().theme)
  usePrefs.subscribe((s, prev) => {
    if (s.theme !== prev.theme) applyTheme(s.theme)
  })
  media?.addEventListener('change', () => {
    const { themePref } = usePrefs.getState()
    if (themePref === 'system') usePrefs.setState({ theme: resolve('system') })
  })
}
