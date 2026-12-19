import { LIMITS } from '@codehop/shared'
import { Codicon } from '@/components/Codicon'
import { NewFileInput } from '@/components/editor/NewFileInput'
import { TabIcon } from '@/components/editor/TabIcon'
import { Tooltip } from '@/components/ui/tooltip'
import { pickAndOpenFiles, setActiveTab, startNewFile } from '@/lib/tabs/tabActions'
import { useOnlinePeople } from '@/lib/useOnlinePeople'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { onlineCount } from '@/store/roomModel'
import { useWorkspace } from '@/store/workspace'
import { OnlinePeopleList } from './InviteSection'
import { MemberRow } from './PeopleView'

function SectionHeader({
  children,
  actions,
}: {
  children: React.ReactNode
  actions?: React.ReactNode
}) {
  return (
    <div
      className={cn(
        'text-fg-strong flex h-[22px] items-center px-2 text-[11px] font-bold uppercase',
        // Room for a finger-sized button on touch screens.
        actions !== undefined && '[@media(pointer:coarse)]:h-11',
      )}
    >
      <span className="flex-1">{children}</span>
      {actions}
    </div>
  )
}

/** The explorer's New File button: shown on hover, like VS Code's (always on touch screens). */
function NewFileButton({ naming }: { naming: boolean }) {
  const full = useTabs((s) => s.tabs.length >= LIMITS.maxTabs)
  return (
    <Tooltip content={full ? `At most ${String(LIMITS.maxTabs)} tabs` : 'New File…'}>
      <button
        type="button"
        aria-label="New file"
        data-testid="explorer-new-file"
        disabled={full}
        onMouseDown={(e) => {
          // Keep the name box open (it would cancel on blur) when the button is pressed again.
          if (naming) e.preventDefault()
        }}
        onClick={() => {
          startNewFile('explorer')
        }}
        className={cn(
          'text-fg hover:bg-list-hover flex size-5 items-center justify-center rounded-[3px] font-normal normal-case disabled:opacity-40 [@media(pointer:coarse)]:size-11',
          'opacity-0 group-hover/explorer:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100',
        )}
      >
        <Codicon name="new-file" />
      </button>
    </Tooltip>
  )
}

/** The explorer's Open File button: opens files from the computer as tabs. */
function OpenFileButton() {
  const full = useTabs((s) => s.tabs.length >= LIMITS.maxTabs)
  return (
    <Tooltip content={full ? `At most ${String(LIMITS.maxTabs)} tabs` : 'Open File…'}>
      <button
        type="button"
        aria-label="Open file"
        data-testid="explorer-open-file"
        disabled={full}
        onClick={pickAndOpenFiles}
        className={cn(
          'text-fg hover:bg-list-hover flex size-5 items-center justify-center rounded-[3px] font-normal normal-case disabled:opacity-40 [@media(pointer:coarse)]:size-11',
          'opacity-0 group-hover/explorer:opacity-100 focus-visible:opacity-100 [@media(pointer:coarse)]:opacity-100',
        )}
      >
        <Codicon name="folder-opened" />
      </button>
    </Tooltip>
  )
}

export function ExplorerView() {
  const members = useRoom((s) => s.members)
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const naming = useTabs((s) => s.newFileIn === 'explorer')
  const solo = useWorkspace((s) => s.mode === 'solo')
  const ownerName = (id: string) => members.find((m) => m.memberId === id)?.name ?? 'someone'
  return (
    <div className="group/explorer flex flex-col">
      <SectionHeader
        actions={
          <>
            <NewFileButton naming={naming} />
            <OpenFileButton />
          </>
        }
      >
        Tabs ({tabs.length})
      </SectionHeader>
      {tabs.length === 0 && !naming ? (
        <p className="text-muted px-5 py-2 text-xs">
          No tabs yet. Press + above the editor, or New File here.
        </p>
      ) : (
        <ul data-testid="explorer-tabs">
          {tabs.map((tab) => (
            <li key={tab.id}>
              <button
                type="button"
                onClick={() => {
                  setActiveTab(tab.id)
                }}
                className={cn(
                  'flex h-[22px] w-full items-center gap-1.5 pr-2 pl-5 text-left text-[13px] [@media(pointer:coarse)]:h-11',
                  tab.id === activeId ? 'bg-list-active text-fg-strong' : 'hover:bg-list-hover',
                )}
              >
                <TabIcon name={tab.title} language={tab.language} />
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                {tab.lockedBy !== undefined && (
                  <Codicon name="lock" label={`Locked by ${ownerName(tab.ownerId)}`} />
                )}
              </button>
            </li>
          ))}
          {naming && (
            <li className="flex h-[22px] items-center pr-2 pl-5 [@media(pointer:coarse)]:h-11">
              <NewFileInput className="w-full" />
            </li>
          )}
        </ul>
      )}
      {!solo && (
        <>
          <SectionHeader>People ({onlineCount(members)})</SectionHeader>
          <ul>
            {members
              .filter((m) => m.online)
              .map((m) => (
                <MemberRow key={m.memberId} member={m} compact />
              ))}
          </ul>
          <OnlinePeopleSection />
        </>
      )}
    </div>
  )
}

/** Your people who are online and not here: the host can invite them from here at any time. */
function OnlinePeopleSection() {
  const { online, total } = useOnlinePeople()
  return (
    <section aria-label="Your people online" data-testid="explorer-online-people">
      <SectionHeader>Your people online ({online.length})</SectionHeader>
      <OnlinePeopleList online={online} total={total} />
    </section>
  )
}
