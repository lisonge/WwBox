import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useTranslation } from 'react-i18next'
import { useFrontendUpdateStore } from '#src/stores/updates/frontend.ts'
import { useDesktopUpdateStore } from '#src/stores/updates/desktop.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WDialog } from '#src/components/ui/WDialog.tsx'

export function FrontendUpdate() {
  const { t } = useTranslation()
  const { state, open, hide, apply } = useFrontendUpdateStore()
  const nativeAvailable = useDesktopUpdateStore((s) => !!s.offer)
  const busy = useDesktopStore((s) => s.state.busy || s.pending)
  const blocked = useDelayedLoading(open && busy)
  return (
    <WDialog
      open={
        !nativeAvailable && open && (state?.status === 'ready' || state?.status === 'downloading')
      }
      onOpenChange={(value) => {
        if (!value) hide()
      }}
      heading={t('desktop.frontend.available')}
      className="w-[480px] max-w-[calc(100%-32px)]"
      data-testid="frontend-update"
    >
      <div className="p-5 text-sm text-(--color-muted)">
        {t(
          state?.status === 'ready'
            ? 'desktop.frontend.downloaded'
            : 'desktop.frontend.downloading',
        )}
        {state?.status === 'ready' && blocked === 'visible' && (
          <div className="mt-2">{t('desktop.frontend.busy')}</div>
        )}
      </div>
      <div className="flex justify-end gap-2 px-5 pb-5 text-sm">
        <WButton className="rounded-md border border-(--color-border) px-3 py-2" onClick={hide}>
          {t('desktop.update.later')}
        </WButton>
        {state?.status === 'ready' && (
          <WButton
            className="rounded-md bg-(--color-accent) px-3 py-2 text-(--color-on-accent)"
            busy={blocked}
            onClick={() => void apply()}
          >
            {t('desktop.frontend.apply')}
          </WButton>
        )}
      </div>
    </WDialog>
  )
}
