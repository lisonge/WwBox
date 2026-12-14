import { WPopover } from '#src/components/ui/WPopover.tsx'
import { usePopoverTrigger } from '#src/components/ui/usePopoverTrigger.ts'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { WIconButton } from '#src/components/ui/WIconButton.tsx'
import { ArchiveDeleteDialog } from './ArchiveDeleteDialog.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

export function ArchiveActions() {
  const { t } = useTranslation()
  const { data, activeKey, busy, receiving, download, deleteAccount } = useViewerStore()
  const [deleteTarget, setDeleteTarget] = useState<{ key: string; uid: string | null } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const running = useCaptureStore((state) => state.running)
  const disabled = busy || receiving || running
  const [expanded, setExpanded] = useState(false)
  const { triggerProps, popoverProps, close } = usePopoverTrigger(expanded, setExpanded, {
    hover: true,
    disabled,
  })

  return (
    <>
      {data && (
        <div className="archive-actions shrink-0">
          <WTooltip text={t('common.archiveActions')}>
            <WIconButton
              {...triggerProps}
              className="text-(--color-accent) narrow:size-8"
              data-testid="档案更多操作"
              disabled={disabled}
            >
              <WSvg name="ellipsis" size={20} />
            </WIconButton>
          </WTooltip>
          <WPopover {...popoverProps} className="archive-actions-menu" offset={4}>
            <div className="flex gap-1 p-1">
              <WTooltip text={t('common.exportAchievementFile')}>
                <WIconButton
                  variant="ghost"
                  className="text-(--color-muted) max-md:size-11"
                  data-testid="export-achievement-file"
                  disabled={disabled}
                  onClick={() => {
                    close()
                    void download()
                  }}
                >
                  <WSvg name="arrow-down-to-line" size={20} />
                </WIconButton>
              </WTooltip>
              <WTooltip text={t('common.deleteArchive')}>
                <WIconButton
                  variant="ghost"
                  className="text-(--color-muted) enabled:hover:text-(--color-danger) max-md:size-11"
                  data-testid="删除档案"
                  disabled={disabled}
                  onClick={() => {
                    close()
                    setDeleteTarget({ key: activeKey, uid: data.uid })
                    setConfirmDelete(true)
                  }}
                >
                  <WSvg name="trash-2" size={20} />
                </WIconButton>
              </WTooltip>
            </div>
          </WPopover>
        </div>
      )}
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
