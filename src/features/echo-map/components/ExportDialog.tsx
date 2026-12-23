import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useRouteExport } from '#src/stores/echo-map/route-export.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { primary, Tool } from './controls.tsx'

function ImagePreview({
  file,
  index,
  count,
  select,
}: {
  file: { url: string; name: string }
  index: number
  count: number
  select: (index: number) => void
}) {
  const { t } = useTranslation()
  const viewport = useRef<HTMLDivElement>(null)
  const [zoomed, setZoomed] = useState(false)
  return (
    <>
      <WScrollArea ref={viewport} className="mx-4 my-3 max-h-[68dvh] min-h-0 rounded-lg">
        <WButton
          className="block w-full cursor-zoom-in! data-[zoomed=true]:w-max data-[zoomed=true]:cursor-zoom-out!"
          data-zoomed={zoomed}
          onClick={(event) => {
            const view = viewport.current!
            const button = event.currentTarget
            const rect = view.getBoundingClientRect()
            const x = event.detail ? event.clientX - rect.left : rect.width / 2
            const y = event.detail ? event.clientY - rect.top : rect.height / 2
            const u = (view.scrollLeft + x) / button.offsetWidth
            const v = (view.scrollTop + y) / button.offsetHeight
            flushSync(() => setZoomed(!zoomed))
            view.scrollTo(u * button.offsetWidth - x, v * button.offsetHeight - y)
          }}
        >
          <img
            data-testid="route-preview"
            src={file.url}
            className="block h-auto w-full"
            decoding="async"
          />
        </WButton>
      </WScrollArea>
      <div className="flex shrink-0 items-center gap-2 border-t border-(--color-border) px-4 py-3 text-sm">
        {count > 1 && (
          <div className="flex shrink-0 items-center gap-1 tabular-nums">
            <Tool
              icon="arrow-left"
              text={t('echoMap.previous')}
              data-testid="export-previous"
              disabled={index === 0}
              onClick={() => select(index - 1)}
            />
            <span>
              {index + 1} / {count}
            </span>
            <Tool
              icon="arrow-right"
              text={t('echoMap.next')}
              data-testid="export-next"
              disabled={index === count - 1}
              onClick={() => select(index + 1)}
            />
          </div>
        )}
        <a className={primary + ' ml-auto min-h-9! min-w-0'} href={file.url} download={file.name}>
          <WSvg name="arrow-down-to-line" className="shrink-0" size={16} />
          <WEllipsis>{t('echoMap.downloadImage')}</WEllipsis>
        </a>
      </div>
    </>
  )
}

export function ExportDialog() {
  const { t } = useTranslation()
  const { open, progress, files, index, select, close, error, start } = useRouteExport()
  return (
    <WDialog
      open={open}
      heading={t('echoMap.export')}
      onOpenChange={close}
      className="w-[min(520px,94vw)]"
    >
      {error ? (
        <div className="grid justify-items-center gap-4 p-5 text-sm">
          <span>{t(error)}</span>
          <WButton data-testid="export-retry" className={primary} onClick={start}>
            {t('echoMap.retry')}
          </WButton>
        </div>
      ) : files.length ? (
        <ImagePreview
          key={files[index].url}
          file={files[index]}
          index={index}
          count={files.length}
          select={select}
        />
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
