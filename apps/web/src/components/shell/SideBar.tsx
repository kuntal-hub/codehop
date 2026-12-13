import type { SideView } from './ActivityBar'
import { ExplorerView } from './ExplorerView'
import { PeopleView } from './PeopleView'
import { SettingsView } from './SettingsView'

const TITLES: Record<SideView, string> = {
  explorer: 'Explorer',
  people: 'People',
  settings: 'Settings',
}

export function SideBar({ view }: { view: SideView }) {
  return (
    <aside className="bg-sidebar flex h-full flex-col overflow-hidden" aria-label={TITLES[view]}>
      <div className="section-title flex h-[35px] shrink-0 items-center px-5">{TITLES[view]}</div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {view === 'explorer' && <ExplorerView />}
        {view === 'people' && <PeopleView />}
        {view === 'settings' && <SettingsView />}
      </div>
    </aside>
  )
}
