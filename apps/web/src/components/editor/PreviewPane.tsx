import { useEffect, useRef, useState } from 'react'
import { MarkdownPreview } from '@/components/markdown/MarkdownPreview'
import type { TabDoc } from '@/lib/collab/collab'
import { onTopLine } from '@/lib/editor/activeEditor'
import { blockIndexForLine } from '@/lib/markdown/sourceLines'

/** At most one re-render per this many ms while people type (the last change always shows). */
const RENDER_THROTTLE_MS = 150

/**
 * The tab's shared text, re-read when anyone changes it, throttled. The caller keys the pane by
 * document instance, so a reloaded tab starts from fresh state.
 */
function useLiveText(tabDoc: TabDoc): string {
  const [text, setText] = useState(() => tabDoc.text.toString())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let last = 0
    const flush = () => {
      timer = null
      last = Date.now()
      setText(tabDoc.text.toString())
    }
    const onChange = () => {
      if (timer !== null) return
      timer = setTimeout(flush, Math.max(0, last + RENDER_THROTTLE_MS - Date.now()))
    }
    tabDoc.text.observe(onChange)
    // Catch up with a change made between the first render and subscribing.
    onChange()
    return () => {
      tabDoc.text.unobserve(onChange)
      if (timer !== null) clearTimeout(timer)
    }
  }, [tabDoc])
  return text
}

/** The rendered Markdown of a tab, scrolled along with its editor. */
export function PreviewPane({ tabDoc }: { tabDoc: TabDoc }) {
  const text = useLiveText(tabDoc)
  const scroller = useRef<HTMLDivElement>(null)

  useEffect(
    () =>
      onTopLine(tabDoc.tabId, (line) => {
        const el = scroller.current
        if (!el) return
        const blocks = [...el.querySelectorAll<HTMLElement>('[data-line]')]
        const lines = blocks.map((b) => Number(b.dataset.line))
        const target = blocks[blockIndexForLine(lines, line)]
        if (!target) return
        const top =
          target.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
        el.scrollTo({ top: line <= 1 ? 0 : top })
      }),
    [tabDoc.tabId],
  )

  return (
    <div
      ref={scroller}
      data-testid="preview-scroll"
      className="bg-editor h-full overflow-y-auto"
      aria-label="Markdown preview"
      role="region"
    >
      <MarkdownPreview text={text} />
    </div>
  )
}
