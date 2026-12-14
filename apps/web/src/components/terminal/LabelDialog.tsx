import { useState } from 'react'
import { Codicon } from '@/components/Codicon'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { newTerminal } from '@/lib/terminal/sessions'
import { cn } from '@/lib/utils'
import {
  TERM_COLORS,
  TERM_ICONS,
  updateSession,
  useTerminal,
  type TermColor,
} from '@/store/terminal'
import { COLOR_SWATCH, COLOR_TEXT, MAX_TERMINAL_NAME, colorLabel, iconLabel } from './menuModel'

/** What the dialog is for: a new terminal (optionally split), or an existing one's label. */
export type LabelTarget = { mode: 'new'; split: boolean } | { mode: 'edit'; id: string }

/** Name, colour and icon of a terminal, with a preview of its tab. */
export function LabelDialog({
  target,
  onClose,
}: {
  target: LabelTarget | null
  onClose: () => void
}) {
  return (
    <Dialog
      open={target !== null}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={target?.mode === 'edit' ? 'Edit terminal label' : 'New terminal'}
      testId="terminal-label-dialog"
    >
      {target && (
        <LabelForm
          key={target.mode === 'edit' ? target.id : 'new'}
          target={target}
          onDone={onClose}
        />
      )}
    </Dialog>
  )
}

function LabelForm({ target, onDone }: { target: LabelTarget; onDone: () => void }) {
  const existing = useTerminal((s) => (target.mode === 'edit' ? s.sessions[target.id] : undefined))
  const [name, setName] = useState(existing?.name ?? '')
  const [color, setColor] = useState<TermColor>(existing?.color ?? 'default')
  const [icon, setIcon] = useState(existing?.icon ?? 'terminal')
  const trimmed = name.replace(/\s+/g, ' ').trim()
  const placeholder = target.mode === 'new' ? 'Terminal' : (existing?.name ?? '')

  function submit() {
    const label = { color, icon, ...(trimmed !== '' ? { name: trimmed } : {}) }
    if (target.mode === 'edit') updateSession(target.id, label)
    else newTerminal(label, target.split)
    onDone()
  }

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        submit()
      }}
    >
      <label className="flex flex-col gap-1.5">
        <span className="text-[12px]">Name</span>
        <Input
          autoFocus
          value={name}
          maxLength={MAX_TERMINAL_NAME}
          placeholder={target.mode === 'new' ? 'e.g. Chat watch' : placeholder}
          onChange={(e) => {
            setName(e.target.value)
          }}
          data-testid="terminal-label-name"
        />
      </label>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[12px]">Colour</legend>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Colour">
          {TERM_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={colorLabel(c)}
              title={colorLabel(c)}
              onClick={() => {
                setColor(c)
              }}
              data-testid={`terminal-label-color-${c}`}
              className={cn(
                'flex size-7 items-center justify-center rounded-full outline-offset-2 [@media(pointer:coarse)]:size-10',
                color === c ? 'outline-focus outline-2' : 'hover:outline-fg/30 hover:outline-1',
              )}
            >
              <span className={cn('size-5 rounded-full', COLOR_SWATCH[c])} />
            </button>
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-1.5">
        <legend className="mb-1.5 text-[12px]">Icon</legend>
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(32px,1fr))] gap-1"
          role="radiogroup"
          aria-label="Icon"
        >
          {TERM_ICONS.map((i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={icon === i}
              aria-label={iconLabel(i)}
              title={iconLabel(i)}
              onClick={() => {
                setIcon(i)
              }}
              data-testid={`terminal-label-icon-${i}`}
              className={cn(
                'flex h-8 items-center justify-center rounded-[3px] [@media(pointer:coarse)]:h-10',
                icon === i ? 'bg-focus text-white' : 'hover:bg-list-hover',
              )}
            >
              <Codicon name={i} />
            </button>
          ))}
        </div>
      </fieldset>

      <div className="border-widget-border flex items-center gap-2 rounded-[3px] border px-2 py-1.5 text-[13px]">
        <span className="text-muted text-[11px] uppercase">Preview</span>
        <Codicon name={icon} className={COLOR_TEXT[color]} />
        <span className={cn('truncate', COLOR_TEXT[color])}>
          {trimmed !== '' ? trimmed : target.mode === 'new' ? 'Terminal N' : placeholder}
        </span>
      </div>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" data-testid="terminal-label-submit">
          {target.mode === 'edit' ? 'Save' : target.split ? 'Split' : 'Create'}
        </Button>
      </div>
    </form>
  )
}
