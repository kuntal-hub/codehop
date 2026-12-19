import { DropdownMenu, Tooltip as TooltipPrimitive } from 'radix-ui'
import { Codicon } from '@/components/Codicon'
import { MenuItem, MenuLabel } from '@/components/ui/menu'
import {
  EXPORT_FORMATS,
  EXPORT_POLICY_NOTE,
  SOLO_EXPORT_FORMATS,
  exportRoom,
  exportSolo,
} from '@/lib/export/exportRoom'
import { useCanExport } from '@/lib/export/useCanExport'
import { useWorkspace } from '@/store/workspace'

/** Activity bar Export button and menu (§10). Hidden when the export policy excludes this user. */
export function ExportMenu() {
  const allowed = useCanExport()
  const solo = useWorkspace((s) => s.mode === 'solo')
  if (!allowed) return null
  return (
    <DropdownMenu.Root>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger asChild>
          <DropdownMenu.Trigger asChild>
            <button
              type="button"
              aria-label="Export"
              data-testid="activity-export"
              className="text-activity-inactive hover:text-activity-fg data-[state=open]:text-activity-fg relative flex h-12 w-12 items-center justify-center"
            >
              <Codicon name="cloud-download" className="text-[24px]!" />
            </button>
          </DropdownMenu.Trigger>
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            side="right"
            sideOffset={4}
            className="bg-widget text-fg border-widget-border z-50 max-w-xs rounded-[3px] border px-2 py-1 text-xs shadow-md"
          >
            Export
            {!solo && <span className="text-muted block">{EXPORT_POLICY_NOTE}</span>}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          side="right"
          align="start"
          sideOffset={2}
          collisionPadding={8}
          className="bg-widget text-fg border-widget-border z-50 min-w-56 rounded-[5px] border py-1 text-[13px] shadow-lg"
          data-testid="export-menu"
        >
          {solo ? (
            <>
              <MenuLabel>Export workspace</MenuLabel>
              {SOLO_EXPORT_FORMATS.map(({ format, label, icon }) => (
                <MenuItem
                  key={format}
                  icon={icon}
                  onSelect={() => {
                    exportSolo(format)
                  }}
                >
                  {label}
                </MenuItem>
              ))}
            </>
          ) : (
            <>
              <MenuLabel>Export room</MenuLabel>
              {EXPORT_FORMATS.map(({ format, label, icon }) => (
                <MenuItem
                  key={format}
                  icon={icon}
                  onSelect={() => {
                    exportRoom(format)
                  }}
                >
                  {label}
                </MenuItem>
              ))}
            </>
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
