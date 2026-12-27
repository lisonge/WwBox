import { WPopover } from '#src/components/ui/WPopover.tsx'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { WIconButton, type WIconButtonProps } from '#src/components/ui/WIconButton.tsx'
import { ArchiveDeleteDialog } from './ArchiveDeleteDialog.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { useAchievementShare } from '#src/stores/achievements/share.ts'
import { ShareLinkDialog } from '#src/components/shared/ShareLinkDialog.tsx'

function ActionButton({ text, ...props }: WIconButtonProps & { text: string }) {
  return (
    <WTooltip text={text}>
      <WIconButton {...props} />
    </WTooltip>
  )
}

export function ArchiveActions({ inline }: { inline: boolean }) {
  const { t } = useTranslation()
  const { data, activeKey, busy, receiving, download, deleteAccount } = useViewerStore()
  const [deleteTarget, setDeleteTarget] = useState<{ key: string; uid: string | null } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const running = useCaptureStore((state) => state.running)
  const { open: share, url, close, copy } = useAchievementShare()
  const disabled = busy || receiving || running

  const renderButtons = (closeMenu?: () => void) =>
    data && (
      <>
        <ActionButton
          text={t('ui.shareAchievements')}
          variant="ghost"
          className="text-(--color-muted) max-md:size-11"
          data-testid="share-achievements"
          disabled={disabled}
          onClick={() => {
            closeMenu?.()
            share()
          }}
        >
          <WSvg name="link" size={20} />
        </ActionButton>
        <ActionButton
          text={t('common.exportAchievementFile')}
          variant="ghost"
          className="text-(--color-muted) max-md:size-11"
          data-testid="export-achievement-file"
          disabled={disabled}
          onClick={() => {
            closeMenu?.()
            void download()
          }}
        >
          <WSvg name="arrow-down-to-line" size={20} />
        </ActionButton>
        <ActionButton
          text={t('common.deleteArchive')}
          variant="ghost"
          className="text-(--color-muted) enabled:hover:text-(--color-danger) max-md:size-11"
          data-testid="删除档案"
          disabled={disabled}
          onClick={() => {
            closeMenu?.()
            setDeleteTarget({ key: activeKey, uid: data.uid })
            setConfirmDelete(true)
          }}
        >
          <WSvg name="trash-2" size={20} />
        </ActionButton>
      </>
    )

  return (
    <>
      {data && (
        <div className="archive-actions shrink-0">
          {inline ? (
            <div className="flex items-center gap-1 border-r border-(--line) pr-3">
              {renderButtons()}
            </div>
          ) : (
            <WPopover
              trigger={['click', 'hover']}
              className="archive-actions-menu"
              offset={4}
              content={({ close }) => <div className="flex gap-1 p-1">{renderButtons(close)}</div>}
            >
              <ActionButton
                text={t('common.archiveActions')}
                className="text-(--color-accent) narrow:size-8"
                data-testid="档案更多操作"
                disabled={disabled}
              >
                <WSvg name="ellipsis" size={20} />
              </ActionButton>
            </WPopover>
          )}
        </div>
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
