import { Dialog as RadixDialog } from 'radix-ui'
import type { ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { cn } from '@/lib/utils'

/** Modal dialog (VS Code widget look) with a title and a close button. */
export function Dialog({
  open,
  onOpenChange,
  title,
  description,
  children,
  className,
  testId,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  children: ReactNode
  className?: string
  testId?: string
}) {
  return (
    <RadixDialog.Root open={open} onOpenChange={onOpenChange}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <RadixDialog.Content
          data-testid={testId}
          className={cn(
            'bg-widget text-fg border-widget-border fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-32px)] w-[min(420px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-[5px] border p-5 shadow-xl',
            className,
          )}
          {...(description === undefined ? { 'aria-describedby': undefined } : {})}
        >
          <div className="flex items-start justify-between gap-4">
            <RadixDialog.Title className="text-fg-strong text-sm font-semibold">
              {title}
            </RadixDialog.Title>
            <RadixDialog.Close
              className="text-muted hover:text-fg -mt-1 -mr-1 flex size-7 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:size-11"
              aria-label="Close"
            >
              <Codicon name="close" />
            </RadixDialog.Close>
          </div>
          {description !== undefined && (
            <RadixDialog.Description className="text-muted mt-1 text-[13px]">
              {description}
            </RadixDialog.Description>
          )}
          <div className="mt-4">{children}</div>
        </RadixDialog.Content>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  )
}
