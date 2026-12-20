import { TAB_LANGUAGES, type TabMeta } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { Menu, MenuItem, MenuSeparator } from '@/components/ui/menu'
import { Tooltip } from '@/components/ui/tooltip'
import { sendSelectionToChat } from '@/lib/editor/sendSelection'
import { isMacPlatform, shortcutLabel } from '@/lib/shortcuts'
import { copyTab, downloadTab, setAllMyTabsLocked, setTabLocked } from '@/lib/tabs/tabActions'
import { togglePreview, useMarkdownPreview } from '@/store/markdownPreview'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { useWorkspace } from '@/store/workspace'
import { LanguageMenu } from './LanguageMenu'
import { useTabContext } from './useTabContext'

function ToolbarButton({
  icon,
  label,
  onClick,
  ...rest
}: {
  icon: string
  label: string
  onClick?: () => void
  'data-testid'?: string
  'aria-pressed'?: boolean
}) {
  return (
    <Tooltip content={label}>
      <button
        type="button"
        aria-label={label}
        onClick={onClick}
        className="text-fg hover:bg-list-hover flex size-[26px] items-center justify-center rounded-[5px]"
        {...rest}
      >
        <Codicon name={icon} />
      </button>
    </Tooltip>
  )
}

/** Actions for the active tab, at the right of the tab strip (like VS Code's editor actions). */
export function EditorActions({
  tab,
  onRename,
  onClose,
}: {
  tab: TabMeta
  onRename: () => void
  onClose: () => void
}) {
  const ctx = useTabContext(tab)
  const you = useRoom((s) => s.info?.you)
  const ownsAny = useTabs((s) => s.tabs.some((t) => t.ownerId === you))
  // Every solo tab is yours, but there is nobody to lock it against and no chat to send to.
  const solo = useWorkspace((s) => s.mode === 'solo')
  const previewOpen = useMarkdownPreview((s) => s.open[tab.id] === true)

  return (
    <div className="bg-tabs flex shrink-0 items-center gap-0.5 px-1.5">
      <LanguageMenu
        tab={tab}
        trigger={
          <button
            type="button"
            aria-label="Change language"
            data-testid="tab-language"
            className="text-fg hover:bg-list-hover h-[26px] rounded-[5px] px-1.5 text-xs"
          >
            {TAB_LANGUAGES[tab.language].label}
          </button>
        }
      />
      {tab.language === 'markdown' && (
        <ToolbarButton
          icon="open-preview"
          label={`${previewOpen ? 'Hide' : 'Show'} preview (${shortcutLabel('togglePreview', isMacPlatform())})`}
          data-testid="tab-preview"
          aria-pressed={previewOpen}
          onClick={() => {
            togglePreview(tab.id)
          }}
        />
      )}
      {!solo && ctx.canLock && (
        <ToolbarButton
          icon="unlock"
          label="Lock tab (others become read-only)"
          data-testid="tab-lock"
          onClick={() => {
            setTabLocked(tab, true)
          }}
        />
      )}
      {!solo && ctx.canUnlock && (
        <ToolbarButton
          icon="lock"
          label={ctx.isOwner ? 'Unlock tab' : `Force unlock (locked by ${ctx.ownerName})`}
          data-testid="tab-unlock"
          onClick={() => {
            setTabLocked(tab, false)
          }}
        />
      )}
      <Menu
        trigger={
          <button
            type="button"
            aria-label="More actions"
            data-testid="tab-more"
            className="text-fg hover:bg-list-hover flex size-[26px] items-center justify-center rounded-[5px]"
          >
            <Codicon name="ellipsis" />
          </button>
        }
      >
        <MenuItem icon="edit" disabled={!ctx.canRename} onSelect={onRename}>
          Rename…
        </MenuItem>
        <MenuItem
          icon="copy"
          onSelect={() => {
            copyTab(tab)
          }}
        >
          Copy all
        </MenuItem>
        <MenuItem
          icon="cloud-download"
          onSelect={() => {
            downloadTab(tab)
          }}
        >
          Download
        </MenuItem>
        {!solo && (
          <MenuItem
            icon="comment"
            onSelect={() => {
              sendSelectionToChat(tab)
            }}
          >
            Send selection to chat
          </MenuItem>
        )}
        {!solo && ownsAny && (
          <>
            <MenuSeparator />
            <MenuItem
              icon="lock"
              onSelect={() => {
                setAllMyTabsLocked(true)
              }}
            >
              Lock all my tabs
            </MenuItem>
            <MenuItem
              icon="unlock"
              onSelect={() => {
                setAllMyTabsLocked(false)
              }}
            >
              Unlock all my tabs
            </MenuItem>
          </>
        )}
        {ctx.canClose && (
          <>
            <MenuSeparator />
            <MenuItem icon="close" onSelect={onClose}>
              Close tab…
            </MenuItem>
          </>
        )}
      </Menu>
    </div>
  )
}
