import type { ComponentProps } from 'react'

export const outlinedButtonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-(--color-border) px-4 py-2 text-sm font-medium hover:bg-(--color-surface-hover)'

export type WButtonProps = ComponentProps<'button'> & {
  loading?: boolean
  blurOnPointerClick?: boolean
}
export function WButton({
  type = 'button',
  loading = false,
  blurOnPointerClick = true,
  disabled,
  className = '',
  onClick,
  ...props
}: WButtonProps) {
  return (
    <button
      type={type}
      {...props}
      onClick={(event) => {
        if (blurOnPointerClick && event.detail > 0) event.currentTarget.blur()
        onClick?.(event)
      }}
      disabled={disabled || loading}
      className={`w-button cursor-pointer disabled:cursor-not-allowed disabled:opacity-40 [transition:var(--w-color-transition),transform_var(--w-color-transition-duration)_ease] ${className}`}
    />
  )
}
