import { useSyncExternalStore } from 'react'

/** Subscribes to a CSS media query, e.g. `(pointer: coarse)`. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const media = window.matchMedia(query)
      media.addEventListener('change', onChange)
      return () => {
        media.removeEventListener('change', onChange)
      }
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** Touch screens get CodeMirror instead of Monaco, and their own editor defaults. */
const TOUCH_QUERY = '(pointer: coarse)'

export const useTouchDevice = (): boolean => useMediaQuery(TOUCH_QUERY)

export const isTouchDevice = (): boolean => window.matchMedia(TOUCH_QUERY).matches
