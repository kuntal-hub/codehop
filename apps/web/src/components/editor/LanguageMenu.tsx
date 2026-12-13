import { TAB_LANGUAGES, TAB_LANGUAGE_IDS, type TabMeta } from '@codeshare/shared'
import type { ReactNode } from 'react'
import { Menu, MenuItem, MenuLabel } from '@/components/ui/menu'
import { setTabLanguage } from '@/lib/tabs/tabActions'

/** Picks a tab's language (editor toolbar and status bar). */
export function LanguageMenu({
  tab,
  trigger,
  side = 'bottom',
}: {
  tab: TabMeta
  trigger: ReactNode
  side?: 'top' | 'bottom'
}) {
  return (
    <Menu trigger={trigger} side={side} align={side === 'top' ? 'end' : 'end'}>
      <MenuLabel>Language</MenuLabel>
      {TAB_LANGUAGE_IDS.map((id) => (
        <MenuItem
          key={id}
          checked={id === tab.language}
          onSelect={() => {
            setTabLanguage(tab, id)
          }}
        >
          {TAB_LANGUAGES[id].label}
        </MenuItem>
      ))}
    </Menu>
  )
}
