import { TAB_LANGUAGES, type TabLanguage } from '@codeshare/shared'
import { cn } from '@/lib/utils'

const LANGUAGE_ICON: Partial<Record<TabLanguage, string>> = {
  plaintext: 'file',
  markdown: 'markdown',
  json: 'json',
  shell: 'terminal',
  html: 'code',
  xml: 'code',
}

export function TabIcon({ language, className }: { language: TabLanguage; className?: string }) {
  return (
    <span title={TAB_LANGUAGES[language].label} className={cn('flex', className)}>
      <i
        aria-hidden
        className={cn('codicon', `codicon-${LANGUAGE_ICON[language] ?? 'file-code'}`)}
      />
    </span>
  )
}
