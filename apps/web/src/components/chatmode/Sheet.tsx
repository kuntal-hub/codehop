import { Dialog } from 'radix-ui'
import { useRef, type ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { cn } from '@/lib/utils'
import { SheetClose } from './sheetClose'

/** A panel from the bottom of the screen. What is in it closes it with `use(SheetClose)`. */
export function Sheet({
  open,
  onOpenChange,
  title,
  testId,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: ReactNode
  testId: string
  children: ReactNode
}) {
  const after = useRef<(() => void) | undefined>(undefined)
  const close = (then?: () => void) => {
    after.current = then
    onOpenChange(false)
  }
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/45" />
        <Dialog.Content
          data-testid={testId}
          aria-describedby={undefined}
          onCloseAutoFocus={(e) => {
            const then = after.current
            after.current = undefined
            if (!then) return
            e.preventDefault()
            then()
          }}
          className="cm-sheet bg-widget text-fg fixed inset-x-0 bottom-0 z-50 mx-auto max-h-[80dvh] max-w-[560px] overflow-y-auto rounded-t-[18px] pt-3 pb-[max(12px,env(safe-area-inset-bottom))] shadow-2xl outline-none"
        >
          <Dialog.Title className="text-fg-strong truncate px-5 pb-2 text-[15px] font-semibold">
            {title}
          </Dialog.Title>
          <SheetClose value={close}>{children}</SheetClose>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

export function SheetRow({
  icon,
  danger = false,
  onClick,
  children,
}: {
  icon: string
  danger?: boolean
  onClick: () => void
  children: ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'active:bg-list-hover flex min-h-[50px] w-full items-center gap-4 px-5 text-left text-[16px]',
        danger && 'text-error',
      )}
    >
      <Codicon name={icon} className={cn('text-[18px]!', !danger && 'text-muted')} />
      {children}
    </button>
  )
}
