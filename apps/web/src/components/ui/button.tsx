import { cva, type VariantProps } from 'class-variance-authority'
import { Slot } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

const buttonVariants = cva(
  'inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-[2px] text-[13px] leading-none transition-colors select-none disabled:pointer-events-none disabled:opacity-50 focus-visible:outline focus-visible:outline-1 focus-visible:outline-focus focus-visible:outline-offset-2 cursor-pointer',
  {
    variants: {
      variant: {
        primary: 'bg-button text-button-fg hover:bg-button-hover',
        secondary: 'bg-button2 text-button2-fg hover:bg-button2-hover',
        ghost: 'text-fg hover:bg-list-hover',
        link: 'text-link hover:underline px-0',
      },
      size: {
        default: 'h-[26px] px-3.5',
        lg: 'h-9 px-5 text-sm',
        icon: 'size-[26px] p-0',
        touch: 'min-h-11 px-4 text-sm',
      },
    },
    defaultVariants: { variant: 'primary', size: 'default' },
  },
)

export interface ButtonProps extends ComponentProps<'button'>, VariantProps<typeof buttonVariants> {
  asChild?: boolean
}

export function Button({ className, variant, size, asChild = false, ...props }: ButtonProps) {
  const Comp = asChild ? Slot.Root : 'button'
  return <Comp className={cn(buttonVariants({ variant, size }), className)} {...props} />
}
