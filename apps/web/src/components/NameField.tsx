import { displayNameSchema, LIMITS } from '@codehop/shared'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { renameMe } from '@/lib/session'
import { usePrefs } from '@/store/prefs'
import { Codicon } from './Codicon'

/**
 * Asks for the display name the first time, then shows it with an edit button.
 * `draft`/`setDraft` are lifted so parent actions can save an unsaved name before acting.
 * `onSubmit`: what Enter does when no name is saved yet (the page's main action, which saves the
 * name itself), so the first name doesn't take a second press.
 */
export function NameField({
  draft,
  setDraft,
  autoFocus,
  onSubmit,
}: {
  draft: string
  setDraft: (v: string) => void
  autoFocus?: boolean
  onSubmit?: () => void
}) {
  const saved = usePrefs((s) => s.displayName)
  const [editing, setEditing] = useState(saved === null)

  if (!editing && saved !== null) {
    return (
      <div className="flex items-center justify-center gap-2 text-sm">
        <span className="text-muted">You are</span>
        <span className="text-fg-strong font-medium" data-testid="display-name">
          {saved}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Change name"
          onClick={() => {
            setDraft(saved)
            setEditing(true)
          }}
        >
          <Codicon name="edit" />
        </Button>
      </div>
    )
  }

  const save = () => {
    const parsed = displayNameSchema.safeParse(draft)
    if (!parsed.success) return
    renameMe(parsed.data)
    setEditing(false)
  }

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor="display-name" className="text-muted text-xs">
        Your name (shown to others)
      </label>
      <div className="flex gap-2">
        <Input
          id="display-name"
          value={draft}
          maxLength={LIMITS.maxNameLength}
          autoFocus={autoFocus}
          autoComplete="nickname"
          placeholder="e.g. Ana"
          className="h-9 text-sm"
          onChange={(e) => {
            setDraft(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
            if (saved === null && onSubmit) onSubmit()
            else save()
          }}
        />
        {saved !== null && (
          <Button variant="secondary" className="h-9" onClick={save}>
            Save
          </Button>
        )}
      </div>
    </div>
  )
}
