import { useTranslation } from 'react-i18next'
import { useDesktopUpdateStore } from '#src/stores/updates/desktop.ts'
import { useFrontendUpdateStore } from '#src/stores/updates/frontend.ts'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'

export default function UpdateBadge() {
  const { t } = useTranslation()
  const nativeAvailable = useDesktopUpdateStore((state) => !!state.offer)
  const frontendAvailable = useFrontendUpdateStore((state) => state.state?.status === 'ready')
  if (!nativeAvailable && !frontendAvailable) return null
  return (
    <WTooltip text={t('desktop.update.available')}>
      <span
        className="absolute top-1 right-1 size-2 rounded-full bg-(--color-accent)"
        data-testid="settings-update-badge"
      />
    </WTooltip>
  )
}
