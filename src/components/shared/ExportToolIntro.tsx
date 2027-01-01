import { useTranslation } from 'react-i18next'
import { WDialog } from '#src/components/ui/WDialog.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { useExportToolStore } from '#src/stores/export-tool.ts'

export function ExportToolIntro({
  open,
  onOpenChange,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation()
  const downloading = useExportToolStore((state) => state.download !== null)
  const startDownload = useExportToolStore((state) => state.startDownload)

  return (
    <>
      <WDialog
        heading={
          <span className="flex items-center gap-3">
            <WSvg name="wrench" size={22} className="shrink-0 text-(--color-accent)" />
            {t('ui.exportTool.title')}
          </span>
        }
        closeTestId="close-export-tool-dialog"
        open={open && !downloading}
        onOpenChange={onOpenChange}
        className="w-[540px] overflow-hidden"
        data-testid="export-tool-dialog"
      >
        <div className="flex min-h-0 flex-col">
          <WScrollArea className="min-h-0 overflow-auto">
            <div className="space-y-5 p-5 text-sm leading-relaxed wrap-anywhere">
              <div className="text-(--color-muted)">{t('ui.exportTool.description')}</div>
              <div className="space-y-3 rounded-lg bg-(--color-surface-soft) p-4">
                {(['step1', 'step2', 'step3'] as const).map((step, index) => (
                  <div key={step} className="flex items-start gap-3">
                    <span className="inline-grid size-6 shrink-0 place-items-center rounded-full border border-(--color-border) text-xs text-(--color-accent)">
                      {index + 1}
                    </span>
                    <span className="min-w-0 pt-0.5">{t(`ui.exportTool.${step}`)}</span>
                  </div>
                ))}
              </div>
            </div>
          </WScrollArea>
          <div className="flex shrink-0 flex-wrap gap-2 border-t border-(--color-border) p-5 text-sm leading-relaxed dialog-stack:flex-col">
            <a
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md bg-(--color-accent) px-4 py-2.5 text-center font-medium text-(--color-on-accent) hover:bg-(--color-accent-hover)"
              href="https://www.bilibili.com/video/BV1p8sW6TEPJ/"
              target="_blank"
              rel="noreferrer"
              data-testid="export-tool-video"
            >
              <WSvg name="play" size={18} className="shrink-0" />
              {t('ui.exportTool.watchVideo')}
            </a>
            <WButton
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md border border-(--color-border) px-4 py-2.5 text-center font-medium hover:bg-(--color-surface-soft)"
              onClick={startDownload}
              data-testid="export-tool-download"
            >
              <WSvg name="arrow-down-to-line" size={18} className="shrink-0" />
              {t('ui.exportTool.download')}
            </WButton>
          </div>
        </div>
      </WDialog>
    </>
  )
}
