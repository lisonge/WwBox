import type { BusyState } from '#src/components/ui/useDelayedLoading.ts'
import { useSize } from 'ahooks'
import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { formatDate } from '#src/i18n/index.ts'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import { WIconButton, type WIconButtonProps } from '#src/components/ui/WIconButton.tsx'
import { defaultArchiveKey } from '#src/core/accounts/identity.ts'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSelect } from '#src/components/ui/WSelect.tsx'
import { WOption } from '#src/components/ui/WOption.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

export function ArchiveToolbar({
  testId,
  archives,
  activeKey,
  busy,
  switchAccount,
  onOpenNavigation,
  actions,
}: {
  testId: string
  archives: { key: string; uid: string | null; capturedAt?: string }[]
  activeKey: string
  busy: BusyState
  switchAccount: (value: string) => void
  onOpenNavigation: () => void
  actions: (inline: boolean) => ReactNode
}) {
  const { t: tr } = useTranslation()
  const records = useRef<HTMLDivElement>(null)
  const account = useRef<HTMLButtonElement>(null)
  const recordsSize = useSize(records)
  const accountSize = useSize(account)
  // Leave room for navigation, two touch targets, their gaps and the divider.
  const inlineActions =
    !!recordsSize && !!accountSize && recordsSize.width - accountSize.width >= 160
  const activeArchive = archives.find((archive) => archive.key === activeKey)
  const accountLabel = activeArchive?.uid ? `UID ${activeArchive.uid}` : tr('common.defaultAccount')
  const accountTooltip =
    accountLabel + (activeArchive?.capturedAt ? ` · ${formatDate(activeArchive.capturedAt)}` : '')
  const defaultArchive = archives.find((archive) => archive.key === defaultArchiveKey)

  return (
    <div
      ref={records}
      className="topbar-records ml-auto flex min-w-0 flex-1 basis-[180px] items-center justify-end gap-2 narrow:basis-0 narrow:justify-start narrow:gap-1"
    >
      <WIconButton
        variant="ghost"
        className="icon-button mobile-menu text-(--color-muted) hover:text-(--color-text) narrow:size-8 sidebar-docked:hidden"
        data-testid="打开导航"
        onClick={onOpenNavigation}
      >
        <WSvg name="menu" size={20} />
      </WIconButton>
      <WTooltip text={accountTooltip}>
        <WSelect
          ref={account}
          className="topbar-account w-auto max-w-[420px] narrow:flex-1 narrow:[--select-gap:4px] narrow:[--select-px:6px] narrow:[&_.archive-account-time]:hidden"
          data-testid={testId}
          value={activeKey}
          busy={busy}
          onValueChange={(value) => void switchAccount(value)}
        >
          <WOption value={defaultArchiveKey}>
            {tr('common.defaultAccount')}
            {defaultArchive?.capturedAt && (
              <span className="archive-account-time">
                {' · ' + formatDate(defaultArchive.capturedAt)}
              </span>
            )}
          </WOption>
          {archives
            .filter((a) => a.uid)
            .map((a) => (
              <WOption key={a.key} value={a.key}>
                {'UID ' + a.uid}
                {a.capturedAt && (
                  <span className="archive-account-time">{' · ' + formatDate(a.capturedAt)}</span>
                )}
              </WOption>
            ))}
        </WSelect>
      </WTooltip>
      {actions(inlineActions)}
    </div>
  )
}
function ActionButton({ text, ...props }: WIconButtonProps & { text: string }) {
  return (
    <WTooltip text={text}>
      <WIconButton {...props} />
    </WTooltip>
  )
}

export function ArchiveButtons({
  inline,
  busy,
  shareLabel,
  deleteLabel,
  share,
  onDelete,
  tests,
}: {
  inline: boolean
  busy: BusyState
  shareLabel: string
  deleteLabel: string
  share: () => void
  onDelete: () => void
  tests: [string, string]
}) {
  const { t } = useTranslation()
  const renderButtons = (closeMenu?: () => void) => (
    <>
      <ActionButton
        text={shareLabel}
        variant="ghost"
        className="text-(--color-muted) max-md:size-11"
        data-testid={tests[0]}
        busy={busy}
        onClick={() => {
          closeMenu?.()
          share()
        }}
      >
        <WSvg name="link" size={20} />
      </ActionButton>
      <ActionButton
        text={deleteLabel}
        variant="ghost"
        className="text-(--color-muted) w-hover:text-(--color-danger) max-md:size-11"
        data-testid={tests[1]}
        busy={busy}
        onClick={() => {
          closeMenu?.()
          onDelete()
        }}
      >
        <WSvg name="trash-2" size={20} />
      </ActionButton>
    </>
  )

  return (
    <div className="archive-actions shrink-0">
      {inline ? (
        <div className="flex items-center gap-1 border-r border-(--line) pr-3">
          {renderButtons()}
        </div>
      ) : (
        <WPopover
          trigger={['click', 'hover']}
          className="archive-actions-menu"
          offset={4}
          content={({ close }) => <div className="flex gap-1 p-1">{renderButtons(close)}</div>}
        >
          <ActionButton
            text={t('common.archiveActions')}
            className="text-(--color-accent) narrow:size-8"
            data-testid="档案更多操作"
            busy={busy}
          >
            <WSvg name="ellipsis" size={20} />
          </ActionButton>
        </WPopover>
      )}
    </div>
  )
}
