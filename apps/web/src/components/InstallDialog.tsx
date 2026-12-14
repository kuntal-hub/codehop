import type { ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import {
  installPlatform,
  setInstallHelpOpen,
  useInstall,
  type InstallPlatform,
} from '@/lib/install'

/** iOS's Share icon (a box with an arrow out of the top); codicons have no match for it. */
function ShareIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="inline size-4 align-[-3px]"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      <path d="M12 3v12M8 7l4-4 4 4" />
      <path d="M8 10H6a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-9a1 1 0 0 0-1-1h-2" />
    </svg>
  )
}

const STEPS: Record<InstallPlatform, { intro?: string; steps: ReactNode[] }> = {
  ios: {
    intro: 'Works in Safari, and in Chrome or Edge on iOS 16.4 or later.',
    steps: [
      <>
        Tap the <b>Share</b> button <ShareIcon /> in the toolbar.
      </>,
      <>
        Scroll down and choose <b>Add to Home Screen</b>.
      </>,
      <>
        Tap <b>Add</b>. Codehop opens from its icon, like any other app.
      </>,
    ],
  },
  'mac-safari': {
    steps: [
      <>
        In the menu bar, choose <b>File → Add to Dock…</b> (macOS Sonoma or later).
      </>,
      <>
        Click <b>Add</b>. Codehop opens from the Dock in its own window.
      </>,
    ],
  },
  'firefox-desktop': {
    intro: 'Firefox on a computer can’t install web apps.',
    steps: [
      <>Open this page in Chrome or Edge.</>,
      <>
        Click <b>Install app</b> again, or the install icon at the right end of the address bar.
      </>,
    ],
  },
  android: {
    steps: [
      <>
        Open the browser menu <Codicon name="kebab-vertical" className="align-[-2px]" />.
      </>,
      <>
        Choose <b>Install app</b> or <b>Add to Home screen</b>.
      </>,
    ],
  },
  other: {
    steps: [
      <>
        Click the install icon <Codicon name="desktop-download" className="align-[-2px]" /> at the
        right end of the address bar. No icon? Open the browser menu and choose{' '}
        <b>Install Codehop</b> (Chrome: under <i>Cast, save and share</i>; Edge: under <i>Apps</i>).
      </>,
      <>
        Click <b>Install</b>. Codehop opens in its own window and gets a desktop or Start menu icon.
      </>,
    ],
  },
}

/** Steps to install the app by hand, for browsers that give no install prompt. */
export function InstallDialog() {
  const open = useInstall((s) => s.helpOpen)
  const { intro, steps } = STEPS[installPlatform(navigator.userAgent, navigator.maxTouchPoints)]
  return (
    <Dialog
      open={open}
      onOpenChange={setInstallHelpOpen}
      title="Install Codehop"
      description="Get Codehop on your home screen or desktop. It opens in its own window and still needs an internet connection."
      testId="install-dialog"
    >
      {intro !== undefined && <p className="text-fg mb-2 text-[13px]">{intro}</p>}
      <ol className="text-fg list-decimal space-y-1.5 pl-5 text-[13px]">
        {steps.map((step, i) => (
          <li key={i}>{step}</li>
        ))}
      </ol>
      <p className="text-muted mt-3 text-xs">
        Already installed? Open Codehop from your home screen or app list.
      </p>
      <div className="mt-4 flex justify-end">
        <Button
          variant="secondary"
          onClick={() => {
            setInstallHelpOpen(false)
          }}
        >
          Close
        </Button>
      </div>
    </Dialog>
  )
}
