import { DropdownMenu } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { cn } from '@/lib/utils'

/** VS Code-style dropdown menu built on Radix. */
export function Menu({
  trigger,
  children,
  align = 'end',
  side = 'bottom',
  open,
  onOpenChange,
}: {
  trigger: ReactNode
  children: ReactNode
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom' | 'left' | 'right'
  open?: boolean
  onOpenChange?: (open: boolean) => void
}) {
  return (
    <DropdownMenu.Root
      {...(open !== undefined ? { open } : {})}
      {...(onOpenChange ? { onOpenChange } : {})}
    >
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          align={align}
          side={side}
          sideOffset={2}
          collisionPadding={8}
          className="bg-widget text-fg border-widget-border z-50 max-h-[70vh] min-w-48 overflow-y-auto rounded-[5px] border py-1 text-[13px] shadow-lg"
        >
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

export function MenuItem({
  icon,
  children,
  className,
  checked,
  ...props
}: ComponentProps<typeof DropdownMenu.Item> & { icon?: string; checked?: boolean }) {
  return (
    <DropdownMenu.Item
      className={cn(
        'data-[highlighted]:bg-focus mx-1 flex h-[26px] cursor-default items-center gap-2 rounded-[3px] px-2 outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:text-white',
        className,
      )}
      {...props}
    >
      <span className="flex w-4 justify-center">
        {checked ? <Codicon name="check" /> : icon ? <Codicon name={icon} /> : null}
      </span>
      <span className="flex-1 truncate">{children}</span>
    </DropdownMenu.Item>
  )
}

export function MenuSeparator() {
  return <DropdownMenu.Separator className="bg-widget-border mx-2 my-1 h-px" />
}

export function MenuLabel({ children }: { children: ReactNode }) {
  return (
    <DropdownMenu.Label className="text-muted px-3 py-1 text-[11px] uppercase">
      {children}
    </DropdownMenu.Label>
  )
}
