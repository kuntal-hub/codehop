import { TAB_LANGUAGES, type TabLanguage } from '@codeshare/shared'
import { FILE_ICONS, fileIconName } from '@/lib/editor/fileIcons'
import { cn } from '@/lib/utils'

/** A tab's file icon (Material Icon Theme), from its name and language. */
export function TabIcon({
  name,
  language,
  className,
}: {
  /** The tab's title, used like a file name (`package.json`, `App.tsx`). */
  name: string
  language: TabLanguage
  className?: string
}) {
  const icon = fileIconName(name, language)
  return (
    <span
      title={TAB_LANGUAGES[language].label}
      className={cn('flex size-4 shrink-0 items-center justify-center', className)}
      data-icon={icon}
    >
      <img src={FILE_ICONS[icon]} alt="" draggable={false} className="size-4" />
    </span>
  )
}
