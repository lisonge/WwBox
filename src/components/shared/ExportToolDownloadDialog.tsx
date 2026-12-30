import { useTranslation } from 'react-i18next'
import { useExportToolStore } from '#src/stores/export-tool.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

const secondary =
  'rounded-md border border-(--color-border) px-4 py-2 hover:bg-(--color-surface-hover)'
const primary =
  'rounded-md bg-(--color-accent) px-4 py-2 text-(--color-on-accent) hover:bg-(--color-accent-hover)'
const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(2)

export function ExportToolDownloadDialog() {
  const { t } = useTranslation()
  const { download, startDownload, closeDownload } = useExportToolStore()
  const progress = download?.status === 'downloading' ? download : null
  const percent = progress?.total
    ? Math.min(100, Math.floor((progress.received / progress.total) * 100))
    : null
  const ready = download?.status === 'ready'
  const failed = download?.status === 'failed'

  return (
    <WDialog
      heading={t('ui.exportTool.download')}
      closeTestId="close-export-tool-download-dialog"
      open={!!download}
      onOpenChange={(open) => {
        if (!open) closeDownload()
      }}
      className="w-[420px]"
      data-testid="export-tool-download-dialog"
    >
      {download && (
        <WScrollArea className="min-h-0 overflow-auto p-5 text-sm" data-status={download.status}>
          <div className="flex items-center gap-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-lg bg-(--color-surface-soft) text-(--color-accent)">
              {ready ? (
                <WSvg name="check" size={22} />
              ) : failed ? (
                <WSvg name="circle-x" size={22} className="text-(--color-danger)" />
              ) : download.status === 'confirm' ? (
                <WSvg name="monitor" size={22} />
              ) : (
                <WSvg name="loader-circle" className="animate-spin" size={20} />
              )}
            </div>
            <div className="min-w-0 space-y-1 wrap-anywhere">
              <div className="font-medium">
                {ready
                  ? t('ui.downloadStarted')
                  : failed
                    ? t(download.invalid ? 'ui.exportTool.invalid' : 'ui.exportTool.failed')
                    : t('ui.exportTool.platform')}
                {'version' in download && ` · v${download.version}`}
              </div>
              <div className="text-(--color-muted)">
                {ready && download.name}
                {download.status === 'preparing' && t('ui.exportTool.preparing')}
                {download.status === 'verifying' && t('ui.exportTool.verifying')}
                {progress &&
                  (percent === null
                    ? t('desktop.update.received', { current: megabytes(progress.received) })
                    : t('desktop.update.progress', {
                        percent,
                        current: megabytes(progress.received),
                        total: megabytes(progress.total!),
                      }))}
              </div>
            </div>
          </div>
          {percent !== null && (
            <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-(--color-surface-soft)">
              <div
                className="h-full rounded-full bg-(--color-accent) transition-[width]"
                style={{ width: percent + '%' }}
              />
            </div>
          )}
          <div className="mt-5 flex flex-wrap justify-end gap-2 text-center font-medium">
            {ready ? (
              <>
                <a
                  className={secondary}
                  href={download.url}
                  download={download.name}
                  data-testid="installer-save-again"
                >
                  {t('ui.exportTool.saveAgain')}
                </a>
                <WButton className={primary} onClick={closeDownload} data-testid="installer-done">
                  {t('ui.exportTool.done')}
                </WButton>
              </>
            ) : (
              <>
                <WButton
                  className={secondary}
                  onClick={closeDownload}
                  data-testid="installer-cancel"
                >
                  {t('common.cancel')}
                </WButton>
                {(failed || download.status === 'confirm') && (
                  <WButton
                    className={primary}
                    onClick={startDownload}
                    data-testid="installer-start"
                  >
                    {t(failed ? 'desktop.update.retry' : 'ui.exportTool.start')}
                  </WButton>
                )}
              </>
            )}
          </div>
        </WScrollArea>
      )}
    </WDialog>
  )
}
