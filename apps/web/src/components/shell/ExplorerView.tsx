import { Codicon } from '@/components/Codicon'
import { TabIcon } from '@/components/editor/TabStrip'
import { setActiveTab } from '@/lib/tabs/tabActions'
import { cn } from '@/lib/utils'
import { useRoom } from '@/store/room'
import { useTabs } from '@/store/tabs'
import { onlineCount } from '@/store/roomModel'
import { MemberRow } from './PeopleView'

function SectionHeader({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-fg-strong flex h-[22px] items-center px-2 text-[11px] font-bold uppercase">
      {children}
    </div>
  )
}

export function ExplorerView() {
  const members = useRoom((s) => s.members)
  const tabs = useTabs((s) => s.tabs)
  const activeId = useTabs((s) => s.activeId)
  const ownerName = (id: string) => members.find((m) => m.memberId === id)?.name ?? 'someone'
  return (
    <div className="flex flex-col">
      <SectionHeader>Tabs ({tabs.length})</SectionHeader>
      {tabs.length === 0 ? (
        <p className="text-muted px-5 py-2 text-xs">No tabs yet. Press + above the editor.</p>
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
                <TabIcon language={tab.language} className="opacity-80" />
                <span className="min-w-0 flex-1 truncate">{tab.title}</span>
                {tab.lockedBy !== undefined && (
                  <Codicon name="lock" label={`Locked by ${ownerName(tab.ownerId)}`} />
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
      <SectionHeader>People ({onlineCount(members)})</SectionHeader>
      <ul>
        {members
          .filter((m) => m.online)
          .map((m) => (
            <MemberRow key={m.memberId} member={m} compact />
          ))}
      </ul>
    </div>
  )
}
