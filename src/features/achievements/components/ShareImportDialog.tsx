import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { WConfirmDialog } from '#src/components/ui/WConfirmDialog.tsx'
import { formatDate } from '#src/i18n/index.ts'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'

export function ShareImportDialog() {
  const { t } = useTranslation()
  const { pendingImport, busy, confirmImport } = useViewerStore(
    useShallow(({ pendingImport, busy, confirmImport }) => ({
      pendingImport,
      busy,
      confirmImport,
    })),
  )
  return (
    <WConfirmDialog
      open={!!pendingImport}
      heading={t('ui.shareImportTitle')}
      message={
        pendingImport
          ? t('ui.shareOverwrite', {
              name: pendingImport.data.uid
                ? 'UID ' + pendingImport.data.uid
                : t('common.defaultAccount'),
              existing: formatDate(pendingImport.existingTime),
            })
          : ''
      }
      cancelLabel={t('ui.keepLocalArchive')}
      confirmLabel={t('ui.replaceArchive')}
      confirmTone="danger"
      loading={busy}
      testId="share-import-dialog"
      cancelTestId="cancel-share-import"
      confirmTestId="confirm-share-import"
      onConfirm={() => void confirmImport(true)}
      onOpenChange={(open) => {
        if (!open) void confirmImport(false)
      }}
    />
  )
}
