import type { BusyState } from './useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { WIconButton } from './WIconButton.tsx'
import { WTooltip } from './WTooltip.tsx'
import { WSvg } from './WSvg.tsx'
import {
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type ComponentPropsWithoutRef,
} from 'react'
import { useOverlayPresence } from './useOverlayPresence.ts'
import './WDialog.css'

export type WDialogProps = Omit<ComponentPropsWithoutRef<'dialog'>, 'open'> & {
  heading?: ReactNode
  headerExtra?: ReactNode
  closable?: boolean
  closeBusy?: BusyState
  closeTestId?: string
  open: boolean
  onOpenChange: (open: boolean) => void
  closeOnBackdrop?: boolean
  onAfterClose?: () => void
}

export function WDialog({
  open,
  heading,
  headerExtra,
  closable = true,
  closeBusy,
  closeTestId,
  onOpenChange,
  closeOnBackdrop = false,
  onAfterClose,
  className = '',
  children,
  onCancel,
  onClose,
  ...props
}: WDialogProps) {
  const { t } = useTranslation()
  const closeDisabled = !!closeBusy
  const ref = useRef<HTMLDialogElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const { present, content } = useOverlayPresence(
    open,
    ref,
    <>
      {(heading !== undefined || headerExtra !== undefined) && (
        <div className="w-dialog-header flex shrink-0 items-center gap-3 border-b border-(--color-border) px-5 py-3">
          <div className="w-dialog-heading min-w-0 flex-1 text-base font-semibold wrap-anywhere">
            {heading}
          </div>
          {headerExtra}
          {closable && (
            <WTooltip text={t('common.close')}>
              <WIconButton
                variant="ghost"
                className="text-(--color-muted)"
                data-testid={closeTestId}
                busy={closeBusy}
                onClick={() => onOpenChange(false)}
              >
                <WSvg name="x" size={20} />
              </WIconButton>
            </WTooltip>
          )}
        </div>
      )}
      {children}
    </>,
  )
  const wasPresent = useRef(false)
  useEffect(() => {
    if (present) wasPresent.current = true
    else if (wasPresent.current) {
      wasPresent.current = false
      onAfterClose?.()
    }
  }, [present, onAfterClose])

  useLayoutEffect(() => {
    const dialog = ref.current
    const dialogContent = contentRef.current
    if (!dialog || !dialogContent) return
    dialog.setAttribute(
      'closedby',
      closeDisabled ? 'none' : closeOnBackdrop ? 'any' : 'closerequest',
    )
    if (open && !dialog.open) {
      // Prevent showModal() from saving the active control for focus restoration.
      const focused = dialog.ownerDocument.activeElement
      if (focused instanceof HTMLElement || focused instanceof SVGElement) focused.blur()
      // Start keyboard navigation at the dialog, without auto-focusing any controls.
      dialogContent.inert = true
      dialog.showModal()
      dialogContent.inert = false
    }
    if (!open && dialog.open) dialog.close()
  }, [open, closeOnBackdrop, closeDisabled])

  if (!present) return null
  return (
    <dialog
      {...props}
      ref={ref}
      className={`w-dialog fixed inset-0 m-auto max-h-[88dvh] max-w-[calc(100%-28px)] rounded-xl border border-(--color-border) bg-(--color-surface) overflow-hidden p-0 text-(--color-text) shadow-[0_28px_90px] shadow-(color:--color-shadow)/32 backdrop:bg-(--color-scrim) backdrop:backdrop-blur-xs ${className}`}
      data-state={open ? 'open' : 'closing'}
      onCancel={(event) => {
        onCancel?.(event)
        if (event.target !== event.currentTarget || event.defaultPrevented) return
        event.preventDefault()
        if (closeDisabled) return
        onOpenChange(false)
      }}
      onClose={(event) => {
        onClose?.(event)
        if (event.target === event.currentTarget && open && !event.currentTarget.open)
          onOpenChange(false)
      }}
    >
      <div ref={contentRef} className="flex max-h-[calc(88dvh-2px)] flex-col">
        {content}
      </div>
    </dialog>
  )
}
