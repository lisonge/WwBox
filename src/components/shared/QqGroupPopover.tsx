import { useTranslation } from 'react-i18next'
import { outlinedButtonClass, WButton } from '#src/components/ui/WButton.tsx'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import { WQrCode } from '#src/components/ui/WQrCode.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { qqGroupNumber, useToolboxStore } from '#src/stores/toolbox.ts'

const qqGroupUrl = 'https://qm.qq.com/q/UR95nWFDAO'

export function QqGroupPopover({
  className = '',
  testId = 'home-qq-group',
}: {
  className?: string
  testId?: string
}) {
  const { t } = useTranslation()
  const copyQqGroupNumber = useToolboxStore((state) => state.copyQqGroupNumber)
  return (
    <WPopover
      trigger={['click', 'hover']}
      placement="top"
      data-testid="qq-group-popover"
      content={({ close }) => (
        <WScrollArea className="max-h-[calc(var(--w-popover-height)-2px)] overflow-auto px-3 pt-3 pb-1">
          <WQrCode value={qqGroupUrl} className="mx-auto block w-[180px]" />
          <WTooltip text={t('toolbox.copyQqGroupNumber')} placement="right">
            <WButton
              className="mt-1 flex min-h-10 w-full items-center justify-center gap-2 rounded-md text-base font-semibold tracking-wide hover:bg-(--color-surface-hover)"
              onClick={copyQqGroupNumber}
              data-testid="qq-group-number"
            >
              <span className="select-text">{qqGroupNumber}</span>
              <WSvg name="copy" size={15} className="text-(--color-muted)" />
            </WButton>
          </WTooltip>
          <a
            className="flex min-h-10 items-center justify-center gap-1 rounded-md px-2 text-sm font-medium text-(--color-accent) hover:bg-(--color-surface-hover)"
            href={qqGroupUrl}
            target="_blank"
            rel="noreferrer"
            onClick={close}
            data-testid="qq-group-join"
          >
            {t('toolbox.joinQqGroup')}
            <WSvg name="external-link" size={14} />
          </a>
        </WScrollArea>
      )}
    >
      <WButton
        className={`${outlinedButtonClass} data-[expanded=true]:bg-(--color-surface-hover) ${className}`}
        data-testid={testId}
      >
        <WSvg name="qq" size={20} className="dark:drop-shadow-[0_0_1px_#ffffffa0]" />
        {t('toolbox.qqGroup')}
      </WButton>
    </WPopover>
  )
}
