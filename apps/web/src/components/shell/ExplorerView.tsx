import { useRoom } from '@/store/room'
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
  return (
    <div className="flex flex-col">
      <SectionHeader>Tabs</SectionHeader>
      <p className="text-muted px-5 py-2 text-xs">No tabs yet.</p>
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
