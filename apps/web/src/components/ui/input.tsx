import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export function Input({ className, type = 'text', ...props }: ComponentProps<'input'>) {
  return (
    <input
      type={type}
      className={cn(
        'bg-input text-input-fg border-input-border placeholder:text-placeholder h-[26px] w-full rounded-[2px] border px-1.5 text-[13px] outline-none',
        'focus:border-focus focus-visible:outline-none disabled:opacity-50',
        'aria-invalid:border-error',
        className,
      )}
      {...props}
    />
  )
}
