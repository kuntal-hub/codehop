import { useState } from 'react'
import { setBrowserPref, useNotifications } from '@/store/notifications'
import { browserPermission, requestBrowserPermission, type BrowserPermission } from './system'

/** The "Browser notifications" choice: on only with the browser's permission, asked on click. */
export function useBrowserNotifications(): {
  checked: boolean
  toggle: (on: boolean) => void
  hint: string | null
} {
  const pref = useNotifications((s) => s.browser)
  const [permission, setPermission] = useState<BrowserPermission>(browserPermission)
  const checked = pref && permission === 'granted'

  const toggle = (on: boolean) => {
    if (!on) {
      setBrowserPref(false)
      return
    }
    void requestBrowserPermission().then((result) => {
      setPermission(result)
      setBrowserPref(result === 'granted')
    })
  }

  const hint =
    permission === 'unsupported'
      ? 'Not supported in this browser. On iPhone, install the app first.'
      : permission === 'denied'
        ? "Blocked in your browser's site settings."
        : checked
          ? 'Shown while Codehop is open in the background.'
          : null
  return { checked, toggle, hint }
}
