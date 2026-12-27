import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { ShareLinkDialog } from '#src/components/shared/ShareLinkDialog.tsx'

export function MapShareDialog() {
  const { t } = useTranslation()
  const url = useExplorer((s) => s.sharedMapUrl)
  const close = useExplorer((s) => s.closeShare)
  const copy = useExplorer((s) => s.copyMapLink)
  return (
    <ShareLinkDialog
      name="map"
      url={url}
      close={close}
      copy={copy}
      heading={t('echoMap.share')}
      copyLabel={t('echoMap.copyLink')}
    />
  )
}
