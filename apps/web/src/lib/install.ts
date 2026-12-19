import { create } from 'zustand'

/** Chromium's install prompt event (not in TypeScript's DOM types). */
interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  readonly userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

interface InstallState {
  /** The browser's install prompt, held back until the user clicks "Install app". */
  promptEvent: BeforeInstallPromptEvent | null
  /** Running as the installed app (its own window), or installed from this tab just now. */
  installed: boolean
  /** The "how to install" help is on screen (for browsers without an install prompt). */
  helpOpen: boolean
}

export const useInstall = create<InstallState>(() => ({
  promptEvent: null,
  installed: false,
  helpOpen: false,
}))

function runningAsApp(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.matchMedia('(display-mode: window-controls-overlay)').matches ||
    // iOS Safari, for apps added to the home screen.
    (navigator as { standalone?: boolean }).standalone === true
  )
}

/** Listens for the browser's install events and registers the service worker that precaches the app. */
export function initInstall(): void {
  useInstall.setState({ installed: runningAsApp() })
  window.addEventListener('beforeinstallprompt', (e) => {
    // Keep it for the "Install app" button instead of the browser's own banner.
    e.preventDefault()
    useInstall.setState({ promptEvent: e as BeforeInstallPromptEvent })
  })
  window.addEventListener('appinstalled', () => {
    useInstall.setState({ promptEvent: null, installed: true, helpOpen: false })
  })

  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined)
    }
    if (document.readyState === 'complete') register()
    else window.addEventListener('load', register, { once: true })
  }
}

/** Shows the browser's install prompt, or the steps to install by hand where there is none. */
export async function installApp(): Promise<void> {
  const { promptEvent } = useInstall.getState()
  if (!promptEvent) {
    useInstall.setState({ helpOpen: true })
    return
  }
  // A prompt event can be used only once; the browser sends a new one if it is dismissed.
  useInstall.setState({ promptEvent: null })
  try {
    await promptEvent.prompt()
    const { outcome } = await promptEvent.userChoice
    if (outcome === 'accepted') useInstall.setState({ installed: true })
  } catch {
    useInstall.setState({ helpOpen: true })
  }
}

export function setInstallHelpOpen(open: boolean): void {
  useInstall.setState({ helpOpen: open })
}

export type InstallPlatform = 'ios' | 'mac-safari' | 'firefox-desktop' | 'android' | 'other'

/** Which "how to install" steps fit this browser. */
export function installPlatform(userAgent: string, maxTouchPoints: number): InstallPlatform {
  // iPadOS reports itself as a Mac; touch support gives it away.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)) {
    return 'ios'
  }
  if (/Android/.test(userAgent)) return 'android'
  if (/Firefox\//.test(userAgent)) return 'firefox-desktop'
  if (/Macintosh/.test(userAgent) && /Safari\//.test(userAgent)) {
    if (!/Chrome|Chromium|Edg|OPR|Brave/.test(userAgent)) return 'mac-safari'
  }
  return 'other'
}
