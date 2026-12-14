import { ContextMenu, DropdownMenu } from 'radix-ui'
import type { ReactNode } from 'react'
import { Codicon } from '@/components/Codicon'
import { cn } from '@/lib/utils'
import { TERM_COLORS, TERM_ICONS } from '@/store/terminal'
import {
  COLOR_SWATCH,
  colorLabel,
  iconLabel,
  menuContentClass,
  sessionActions,
  type MenuAction,
} from './menuModel'

/*
 * Draws the terminal menus (see menuModel.ts) as a right-click menu or a dropdown.
 */

/** ContextMenu and DropdownMenu are both built on Radix Menu and take the same parts. */
type Parts = typeof DropdownMenu

const itemClass =
  'data-[highlighted]:bg-focus mx-1 flex h-[26px] cursor-default items-center gap-2 rounded-[3px] px-2 outline-none select-none data-[disabled]:opacity-40 data-[highlighted]:text-white'
const contentClass = menuContentClass

export function MenuActions({ actions, context }: { actions: MenuAction[]; context: boolean }) {
  const P = (context ? ContextMenu : DropdownMenu) as Parts
  return <>{actions.map((a, i) => renderAction(P, a, i))}</>
}

function renderAction(P: Parts, a: MenuAction, key: number): ReactNode {
  switch (a.kind) {
    case 'sep':
      return <P.Separator key={key} className="bg-widget-border mx-2 my-1 h-px" />
    case 'item':
      return (
        <P.Item
          key={key}
          className={cn(itemClass, a.danger === true && 'text-error data-[highlighted]:bg-error')}
          disabled={a.disabled === true}
          onSelect={a.onSelect}
          data-testid={a.testId}
        >
          <span className="flex w-4 justify-center">
            {a.icon !== undefined && <Codicon name={a.icon} />}
          </span>
          <span className="flex-1 truncate">{a.label}</span>
          {a.shortcut !== undefined && <span className="text-[11px] opacity-70">{a.shortcut}</span>}
        </P.Item>
      )
    case 'sub':
      return (
        <P.Sub key={key}>
          <P.SubTrigger
            className={cn(itemClass, 'data-[state=open]:not-data-[highlighted]:bg-list-hover')}
            data-testid={a.testId}
          >
            <span className="flex w-4 justify-center">
              <Codicon name={a.icon} />
            </span>
            <span className="flex-1 truncate">{a.label}</span>
            <Codicon name="chevron-right" className="text-[12px]!" />
          </P.SubTrigger>
          <P.Portal>
            <P.SubContent className={contentClass} sideOffset={2} collisionPadding={8}>
              {a.children.map((c, i) => renderAction(P, c, i))}
            </P.SubContent>
          </P.Portal>
        </P.Sub>
      )
    case 'colors':
      return (
        <P.Group key={key} aria-label="Colours">
          {TERM_COLORS.map((c) => (
            <P.Item
              key={c}
              className={itemClass}
              onSelect={() => {
                a.onSelect(c)
              }}
              data-testid={`term-color-${c}`}
            >
              <span className="flex w-4 justify-center">
                <span className={cn('size-3 rounded-full', COLOR_SWATCH[c])} />
              </span>
              <span className="flex-1">{colorLabel(c)}</span>
              {a.value === c && <Codicon name="check" />}
            </P.Item>
          ))}
        </P.Group>
      )
    case 'icons':
      return (
        <P.Group key={key} aria-label="Icons" className="grid grid-cols-6 gap-0.5 px-1">
          {TERM_ICONS.map((icon) => (
            <P.Item
              key={icon}
              title={iconLabel(icon)}
              aria-label={iconLabel(icon)}
              className={cn(
                'data-[highlighted]:bg-focus flex size-8 cursor-default items-center justify-center rounded-[3px] outline-none data-[highlighted]:text-white',
                a.value === icon && 'ring-focus ring-1 ring-inset',
              )}
              onSelect={() => {
                a.onSelect(icon)
              }}
              data-testid={`term-icon-${icon}`}
            >
              <Codicon name={icon} />
            </P.Item>
          ))}
        </P.Group>
      )
  }
}

/** A session's right-click menu around `children` (its tab). */
export function SessionContextMenu({
  id,
  onEditLabel,
  children,
}: {
  id: string
  onEditLabel: (id: string) => void
  children: ReactNode
}) {
  return (
    <ContextMenu.Root>
      <ContextMenu.Trigger asChild>{children}</ContextMenu.Trigger>
      <ContextMenu.Portal>
        <ContextMenu.Content
          className={contentClass}
          collisionPadding={8}
          data-testid="term-context-menu"
        >
          <MenuActions actions={sessionActions(id, onEditLabel)} context />
        </ContextMenu.Content>
      </ContextMenu.Portal>
    </ContextMenu.Root>
  )
}
