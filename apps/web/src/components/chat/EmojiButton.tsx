import { Popover } from 'radix-ui'
import { Codicon } from '@/components/Codicon'
import { isTouchDevice } from '@/lib/useMediaQuery'
import { EmojiPicker } from './EmojiPicker'

/** The smiley: opens the emoji picker above the message box. */
export function EmojiButton({
  className,
  onPick,
  onClosed,
}: {
  className: string
  onPick: (emoji: string) => void
  /** `focus`: the cursor goes back to the text (not on touch screens: the keyboard would open). */
  onClosed: (focus: boolean) => void
}) {
  return (
    <Popover.Root
      onOpenChange={(open) => {
        // The picker takes the on-screen keyboard's place instead of being squeezed above it.
        if (open && isTouchDevice() && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur()
        }
      }}
    >
      <Popover.Trigger asChild>
        <button
          type="button"
          aria-label="Emoji"
          title="Emoji"
          data-testid="emoji-button"
          className={className}
        >
          <Codicon name="smiley" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          side="top"
          align="end"
          sideOffset={8}
          collisionPadding={8}
          aria-label="Emoji"
          onOpenAutoFocus={(e) => {
            // On a computer the cursor goes to the search box.
            if (isTouchDevice()) e.preventDefault()
          }}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            onClosed(!isTouchDevice())
          }}
          className="bg-widget text-fg border-widget-border z-50 flex h-[min(380px,var(--radix-popover-content-available-height))] w-[min(352px,calc(100vw-16px))] flex-col rounded-[8px] border shadow-xl outline-none"
        >
          <EmojiPicker onPick={onPick} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  )
}
