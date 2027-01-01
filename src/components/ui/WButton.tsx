import type { ComponentProps } from 'react'
import { busyProps, type BusyState } from './useDelayedLoading.ts'
import { WSvg, type WSvgProps } from './WSvg.tsx'

export const outlinedButtonClass =
  'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-(--color-border) px-4 py-2 text-sm font-medium hover:bg-(--color-surface-hover)'

export type WButtonProps = ComponentProps<'button'> & {
  busy?: BusyState
  loading?: BusyState
  icon?: WSvgProps['name']
  loadingIcon?: WSvgProps['name']
  iconSize?: number
  blurOnPointerClick?: boolean
}
export function WButton({
  type = 'button',
  loading,
  busy,
  icon,
  loadingIcon = 'loader-circle',
  iconSize = 16,
  children,
  blurOnPointerClick = true,
  disabled,
  className = '',
  onClick,
  ...props
}: WButtonProps) {
  const spinning = loading === 'visible' && !disabled
  const content = icon ? (
    <WSvg
      name={icon}
      size={iconSize}
      className={spinning && icon === loadingIcon ? 'animate-spin' : ''}
    />
  ) : (
    children
  )
  return (
    <button
      type={type}
      {...props}
      onClick={(event) => {
        if (blurOnPointerClick && event.detail > 0) event.currentTarget.blur()
        onClick?.(event)
      }}
      {...busyProps(disabled, loading || busy)}
      className={`w-button cursor-pointer data-disabled:cursor-not-allowed data-disabled:opacity-40 [transition:var(--w-color-transition),transform_var(--w-color-transition-duration)_ease] ${className}`}
    >
      {spinning && icon !== loadingIcon ? (
        <span className="relative inline-grid place-items-center">
          <span className="grid opacity-0 motion-safe:transition-opacity motion-safe:duration-120 motion-safe:starting:opacity-100">
            {content}
          </span>
          <WSvg
            name={loadingIcon}
            size={iconSize}
            className="absolute animate-spin motion-safe:transition-opacity motion-safe:duration-120 motion-safe:starting:opacity-0"
          />
        </span>
      ) : (
        content
      )}
      {icon && children}
    </button>
  )
}
