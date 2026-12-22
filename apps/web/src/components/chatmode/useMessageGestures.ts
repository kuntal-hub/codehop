import { useEffect, useRef, type MouseEvent, type PointerEvent } from 'react'

/** Dragging this far replies. */
const REPLY_AT_PX = 56
const MAX_DRAG_PX = 84
/** Movement before a touch counts as a drag. */
const SLOP_PX = 8
const HOLD_MS = 450
/** iOS Safari's "back" swipe starts at the screen edge: leave it alone. */
const EDGE_PX = 20

interface Touch {
  id: number
  x: number
  y: number
  swiping: boolean
  armed: boolean
  canSwipe: boolean
}

/** A tap you can feel, where the phone allows it (iPhones have no such call). */
function buzz(): void {
  if ('vibrate' in navigator) navigator.vibrate(12)
}

/**
 * Whether the touch is on something that is dragged sideways itself: a wide code block or table, or
 * the time bar of a video or voice message.
 */
function scrollsSideways(target: EventTarget, row: Element): boolean {
  if ((target as Element).closest('[data-no-swipe]')) return true
  for (let el = target as Element | null; el && el !== row; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(el).overflowX))
      return true
  }
  return false
}

/**
 * Touch gestures of one message: swipe right to reply, hold for its menu. The drag moves `content`
 * and fades in `hint` directly, without rendering on every move.
 */
export function useMessageGestures({
  onReply,
  onMenu,
}: {
  /** Null when the message can't be replied to. */
  onReply: (() => void) | null
  onMenu: () => void
}) {
  const content = useRef<HTMLDivElement>(null)
  const hint = useRef<HTMLSpanElement>(null)
  const touch = useRef<Touch | null>(null)
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  /** The touch did something: the click that follows it must not also press a link. */
  const handled = useRef(false)

  useEffect(
    () => () => {
      clearTimeout(hold.current)
    },
    [],
  )

  function drag(px: number) {
    const el = content.current
    if (!el || !hint.current) return
    el.style.transition = 'none'
    el.style.transform = `translateX(${String(px)}px)`
    const progress = Math.min(1, px / REPLY_AT_PX)
    hint.current.style.opacity = String(progress)
    hint.current.style.transform = `scale(${String(0.6 + progress * 0.4)})`
  }

  function release() {
    clearTimeout(hold.current)
    touch.current = null
    if (content.current) {
      content.current.style.transition = 'transform 0.18s ease-out'
      content.current.style.transform = ''
    }
    if (hint.current) {
      hint.current.style.opacity = '0'
      hint.current.style.transform = ''
    }
  }

  return {
    content,
    hint,
    handlers: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        handled.current = false
        // A second finger (or a mouse, which selects text) is not a gesture.
        if (e.pointerType === 'mouse' || !e.isPrimary) {
          release()
          return
        }
        touch.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          swiping: false,
          armed: false,
          canSwipe:
            onReply !== null && e.clientX > EDGE_PX && !scrollsSideways(e.target, e.currentTarget),
        }
        clearTimeout(hold.current)
        hold.current = setTimeout(() => {
          touch.current = null
          handled.current = true
          buzz()
          onMenu()
        }, HOLD_MS)
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const t = touch.current
        if (t?.id !== e.pointerId) return
        const dx = e.clientX - t.x
        const dy = e.clientY - t.y
        if (!t.swiping) {
          if (Math.hypot(dx, dy) < SLOP_PX) return
          clearTimeout(hold.current)
          if (!t.canSwipe || dx < Math.abs(dy) * 1.3) {
            touch.current = null
            return
          }
          t.swiping = true
          handled.current = true
          e.currentTarget.setPointerCapture(e.pointerId)
        }
        // Past the point where it replies, the bubble resists.
        const px = Math.max(0, dx <= REPLY_AT_PX ? dx : REPLY_AT_PX + (dx - REPLY_AT_PX) * 0.3)
        drag(Math.min(MAX_DRAG_PX, px))
        const armed = dx >= REPLY_AT_PX
        if (armed && !t.armed) buzz()
        t.armed = armed
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        const t = touch.current
        release()
        if (t?.id === e.pointerId && t.armed) onReply?.()
      },
      onPointerCancel: release,
      onContextMenu: (e: MouseEvent) => {
        e.preventDefault()
        clearTimeout(hold.current)
        handled.current = true
        onMenu()
      },
      onClickCapture: (e: MouseEvent) => {
        if (!handled.current) return
        handled.current = false
        e.preventDefault()
        e.stopPropagation()
      },
    },
  }
}
