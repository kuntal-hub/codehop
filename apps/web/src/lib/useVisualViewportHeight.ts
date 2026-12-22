import { useEffect } from 'react'

/**
 * Keeps `--app-height` equal to the visible viewport, so the chat input stays above the on-screen
 * keyboard on iOS Safari (Android Chrome resizes the layout itself, see index.html).
 */
export function useVisualViewportHeight(): void {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const update = () => {
      root.style.setProperty('--app-height', `${String(vv.height)}px`)
      // iOS scrolls the page up when the keyboard opens; keep the layout pinned.
      if (vv.offsetTop > 0) window.scrollTo(0, 0)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--app-height')
    }
  }, [])
}
