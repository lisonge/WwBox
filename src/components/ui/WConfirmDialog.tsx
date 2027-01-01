import { useDelayedLoading } from './useDelayedLoading.ts'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { WButton } from './WButton.tsx'
import { WDialog } from './WDialog.tsx'

export type WConfirmDialogProps = {
  open: boolean
  heading: string
  message: string
  cancelLabel: string
  confirmLabel?: string
  confirmDisabled?: boolean
  children?: ReactNode
  confirmTone?: 'danger'
  loading?: boolean
  testId?: string
  cancelTestId?: string
  confirmTestId?: string
  onOpenChange: (open: boolean) => void
  onConfirm: () => void
  onAfterClose?: () => void
}

export function WConfirmDialog({
  open,
  heading,
  message,
  cancelLabel,
  confirmLabel,
  confirmDisabled,
  children,
  confirmTone,
  loading,
  testId,
  cancelTestId,
  confirmTestId,
  onOpenChange,
  onConfirm,
  onAfterClose,
}: WConfirmDialogProps) {
  const feedback = useDelayedLoading(open && !!loading)
  return createPortal(
    <WDialog
      heading={heading}
      closeBusy={feedback}
      className="w-confirm-dialog w-[440px] text-[14px]"
      open={open}
      onOpenChange={onOpenChange}
      onAfterClose={onAfterClose}
      data-testid={testId}
    >
      <div className="min-h-0 overflow-auto p-5">
        <div className="w-confirm-dialog-message leading-[1.6] wrap-anywhere">{message}</div>
        {children}
        <div className="w-confirm-dialog-actions mt-5 flex flex-wrap justify-end gap-2">
          <WButton
            className="w-confirm-dialog-button rounded-md border border-(--color-border) bg-(--color-surface) px-3 py-[7px] text-(--color-text) w-hover:bg-(--color-surface-hover)"
            busy={feedback}
            data-testid={cancelTestId}
            onClick={() => onOpenChange(false)}
          >
            {cancelLabel}
          </WButton>
          {confirmLabel && (
            <WButton
              disabled={confirmDisabled}
              className="w-confirm-dialog-button rounded-md border border-transparent bg-(--color-accent) px-3 py-[7px] text-(--color-on-accent) w-hover:bg-(--color-accent-hover) data-[tone=danger]:border-[color-mix(in_srgb,var(--color-danger)_50%,var(--color-border))] data-[tone=danger]:bg-[color-mix(in_srgb,var(--color-danger)_10%,var(--color-surface))] data-[tone=danger]:text-(--color-danger) data-[tone=danger]:w-hover:bg-[color-mix(in_srgb,var(--color-danger)_18%,var(--color-surface))]"
              data-confirm
              data-tone={confirmTone}
              loading={feedback}
              data-testid={confirmTestId}
              onClick={onConfirm}
            >
              {confirmLabel}
            </WButton>
          )}
        </div>
      </div>
    </WDialog>,
    document.body,
  )
}
