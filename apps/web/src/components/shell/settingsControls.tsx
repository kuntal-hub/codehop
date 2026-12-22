import type { ReactNode } from 'react'

export function Row({
  label,
  children,
  htmlFor,
}: {
  label: string
  children: ReactNode
  htmlFor?: string
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-5 py-1.5">
      <label className="text-muted text-xs" htmlFor={htmlFor}>
        {label}
      </label>
      <span className="text-fg text-xs">{children}</span>
    </div>
  )
}

export function Select<T extends string | number>({
  id,
  value,
  options,
  onChange,
}: {
  id: string
  value: T
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <select
      id={id}
      data-testid={id}
      value={String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value)
        if (picked) onChange(picked.value)
      }}
      className="bg-input text-input-fg border-input-border focus:border-focus h-[24px] rounded-[2px] border px-1 text-xs outline-none"
    >
      {options.map((o) => (
        <option key={String(o.value)} value={String(o.value)}>
          {o.label}
        </option>
      ))}
    </select>
  )
}

export function Toggle({
  id,
  checked,
  onChange,
}: {
  id: string
  checked: boolean
  onChange: (on: boolean) => void
}) {
  return (
    <span className="flex items-center gap-1.5">
      <input
        id={id}
        data-testid={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => {
          onChange(e.target.checked)
        }}
      />
      {checked ? 'On' : 'Off'}
    </span>
  )
}
