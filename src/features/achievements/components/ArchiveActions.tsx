import { useShallow } from 'zustand/react/shallow'
import { ArchiveButtons } from '#src/components/shared/ArchiveToolbar.tsx'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { ArchiveDeleteDialog } from './ArchiveDeleteDialog.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { useAchievementShare } from '#src/stores/achievements/share.ts'
import { ShareLinkDialog } from '#src/components/shared/ShareLinkDialog.tsx'

export function ArchiveActions({ inline }: { inline: boolean }) {
  const { t } = useTranslation()
  const { data, activeKey, busy, receiving, deleteAccount } = useViewerStore(
    useShallow((s) => ({
      data: s.data,
      activeKey: s.activeKey,
      busy: s.busy,
      receiving: s.receiving,
      deleteAccount: s.deleteAccount,
    })),
  )
  const [deleteTarget, setDeleteTarget] = useState<{ key: string; uid: string | null } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const running = useCaptureStore((state) => state.running)
  const { open: share, url, close, copy } = useAchievementShare()
  const disabled = busy || receiving || running

  return (
    <>
      {data && (
        <ArchiveButtons
          inline={inline}
          disabled={disabled}
          shareLabel={t('ui.shareAchievements')}
          deleteLabel={t('common.deleteArchive')}
          share={share}
          onDelete={() => {
            setDeleteTarget({ key: activeKey, uid: data.uid })
            setConfirmDelete(true)
          }}
          tests={['share-achievements', '删除档案']}
        />
      )}
      <ShareLinkDialog
        name="achievement"
        url={url}
        heading={t('ui.shareAchievements')}
        copyLabel={t('desktop.transfer.copyLink')}
        close={close}
        copy={copy}
      />
      <ArchiveDeleteDialog
        open={confirmDelete}
        message={
          deleteTarget?.uid
            ? t('ui.deleteArchivePrompt', { uid: deleteTarget.uid })
            : t('ui.resetDefaultArchivePrompt')
        }
        onOpenChange={setConfirmDelete}
        onConfirm={() => {
          setConfirmDelete(false)
          if (deleteTarget) void deleteAccount(deleteTarget.key)
        }}
      />
    </>
  )
}
