import { useTranslation } from 'react-i18next'
import { useRouteExport } from '#src/stores/echo-map/route-export.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { primary, Tool } from './controls.tsx'
import { RouteImagePreview } from './RouteImagePreview.tsx'

export function ExportDialog() {
  const { t } = useTranslation()
  const { open, progress, files, index, select, close, error, start } = useRouteExport()
  const file = files[index]
  return (
    <WDialog
      open={open}
      heading={<WEllipsis>{t('echoMap.export')}</WEllipsis>}
      onOpenChange={close}
      className={file ? 'w-[min(1200px,94vw)]' : 'w-[min(520px,94vw)]'}
      headerExtra={
        files.length > 1 && (
          <div className="flex shrink-0 items-center gap-1 text-sm tabular-nums">
            <Tool
              icon="arrow-left"
              text={t('echoMap.previous')}
              data-testid="export-previous"
              disabled={index === 0}
              onClick={() => select(index - 1)}
            />
            <span>
              {index + 1} / {files.length}
            </span>
            <Tool
              icon="arrow-right"
              text={t('echoMap.next')}
              data-testid="export-next"
              disabled={index === files.length - 1}
              onClick={() => select(index + 1)}
            />
          </div>
        )
      }
    >
      {error ? (
        <div className="grid justify-items-center gap-4 p-5 text-sm">
          <span>{t(error)}</span>
          <WButton data-testid="export-retry" className={primary} onClick={start}>
            {t('echoMap.retry')}
          </WButton>
        </div>
      ) : file ? (
        <RouteImagePreview key={file.url} file={file} />
      ) : (
        <div
          className="grid gap-3 p-5 text-sm"
          data-testid="export-progress"
          data-stage={progress.stage}
        >
          <div className="flex items-center gap-3">
            <WSvg name="loader-circle" size={18} className="shrink-0 animate-spin" />
            <span className="flex-1">{t('echoMap.' + progress.stage)}</span>
            {progress.total > 0 && (
              <span className="tabular-nums">
                {progress.completed} / {progress.total}
              </span>
            )}
          </div>
          {progress.total > 0 && (
            <div className="h-1 overflow-hidden rounded-full bg-(--color-selection)">
              <div
                className="h-full rounded-full bg-(--color-accent)"
                style={{ width: (progress.completed / progress.total) * 100 + '%' }}
              />
            </div>
          )}
        </div>
      )}
    </WDialog>
  )
}
