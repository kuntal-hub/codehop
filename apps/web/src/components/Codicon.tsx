import { cn } from '@/lib/utils'

/** A VS Code codicon, e.g. <Codicon name="files" />. Decorative unless given a label. */
export function Codicon({
  name,
  className,
  label,
}: {
  name: string
  className?: string
  label?: string
}) {
  return (
    <i
      className={cn('codicon', `codicon-${name}`, className)}
      {...(label !== undefined ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    />
  )
}
