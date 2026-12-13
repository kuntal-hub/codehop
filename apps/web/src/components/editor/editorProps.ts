import type { TabLanguage } from '@codeshare/shared'
import type { TabDoc } from '@/lib/collab/collab'
import type { Theme } from '@/store/prefs'

export interface EditorProps {
  tabDoc: TabDoc
  language: TabLanguage
  readOnly: boolean
  /** Shown when someone tries to type into a read-only editor. */
  readOnlyMessage: string
  theme: Theme
}
