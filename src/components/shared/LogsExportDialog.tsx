import { useTranslation } from 'react-i18next'
import { outlinedButtonClass, WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useDiagnosticsStore } from '#src/stores/diagnostics.ts'
import { QqGroupPopover } from './QqGroupPopover.tsx'

export function LogsExportDialog() {
  const { t } = useTranslation()
  const { dialog, close, exporting, exportLogs } = useDiagnosticsStore()
  const loading = useDelayedLoading(exporting)

  return (
    <WDialog
      heading={t('settings.diagnosticsExport')}
      open={dialog !== null}
      onOpenChange={close}
      closeBusy={loading}
      className="w-[480px]"
      data-testid="logs-export-dialog"
    >
      <div className="space-y-4 overflow-auto p-5 text-sm leading-relaxed wrap-anywhere">
        {dialog === 'globalUnsupported' && (
          <div className="space-y-1 rounded-lg border border-(--color-border) bg-(--color-surface-soft) p-3">
            <div className="flex items-center gap-2 font-medium text-(--color-accent)">
              <WSvg name="info" size={16} />
              {t('capture.globalUnsupported')}
            </div>
            <div>{t('capture.globalUnsupportedLog')}</div>
          </div>
        )}
        <div>{t('settings.diagnosticsContents')}</div>
        <WButton
          className="inline-flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-(--color-accent) px-4 py-2 font-medium text-(--color-on-accent) w-hover:bg-(--color-accent-hover)"
          icon="arrow-down-to-line"
          loading={loading}
          onClick={() => void exportLogs()}
          data-testid="logs-export-save"
        >
          {t('settings.diagnosticsSave')}
        </WButton>
        <div className="space-y-1 border-t border-(--color-border) pt-4">
          <div className="font-semibold">{t('settings.feedback')}</div>
          <div>{t('settings.feedbackInstructions')}</div>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            className={`${outlinedButtonClass} grow`}
            href="https://github.com/lisonge/WwBox/issues"
            target="_blank"
            rel="noreferrer"
          >
            <WSvg name="github" size={18} />
            {t('settings.githubIssues')}
            <WSvg name="external-link" size={14} className="text-(--color-muted)" />
          </a>
          <QqGroupPopover className="grow" testId="logs-qq-group" />
        </div>
        <div className="text-xs leading-relaxed text-(--color-muted)">
          {t('settings.diagnosticsPrivacy')}
        </div>
      </div>
    </WDialog>
  )
}
