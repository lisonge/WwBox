import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useArchiveList, useAccountsStore } from '#src/stores/accounts.ts'
import { useShallow } from 'zustand/react/shallow'
import { CaptureButton } from '#src/components/shared/CaptureButton.tsx'
import { ExportToolDownloadDialog } from '#src/components/shared/ExportToolDownloadDialog.tsx'
import { ExportToolIntro } from '#src/components/shared/ExportToolIntro.tsx'
import { useCaptureStore, captureAvailable } from '#src/stores/achievements/capture.ts'
import { lazy, Suspense, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArchiveToolbar, ArchiveButtons } from '#src/components/shared/ArchiveToolbar.tsx'
import { ShareLinkDialog } from '#src/components/shared/ShareLinkDialog.tsx'
import { WConfirmDialog } from '#src/components/ui/WConfirmDialog.tsx'
import { useQuestStore, useQuestShare } from '#src/stores/quests/viewer.ts'

const QuestCaptureDialog = lazy(() => import('./QuestCaptureDialog.tsx'))

export function QuestHeader({ onOpenNavigation }: { onOpenNavigation: () => void }) {
  const { t } = useTranslation()
  const archives = useArchiveList('quests')
  const running = useCaptureStore((s) => s.running)
  const [toolOpen, setToolOpen] = useState(false)
  const [clearing, setClearing] = useState(false)
  const {
    activeKey,
    busy,
    capturing,
    setCaptureOpen,
    load,
    saveImport,
    pending,
    cancelImport,
    deleteProgress,
  } = useQuestStore(
    useShallow((s) => ({
      activeKey: s.activeKey,
      busy: s.busy,
      capturing: s.capturing,
      setCaptureOpen: s.setCaptureOpen,
      load: s.load,
      saveImport: s.saveImport,
      pending: s.pending,
      cancelImport: s.cancelImport,
      deleteProgress: s.deleteProgress,
    })),
  )
  const { url, open, close, copy } = useQuestShare()
  const feedback = useDelayedLoading(busy || running || capturing)
  const account = (uid?: string | null) => (uid ? 'UID ' + uid : t('common.defaultAccount'))
  const uid = archives.find((a) => a.key === activeKey)?.uid
  // An account without quest data is listed only through its achievements
  // archive, so deleting it removes the whole account instead of the quests.
  const questBacked = useAccountsStore((s) => !!s.index[activeKey]?.quests)
  const deleteLabel = t(uid ? 'common.deleteArchive' : 'quests.reset')
  return (
    <div className="topbar flex min-h-[69px] flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--line) bg-(--color-surface) px-5 py-3 narrow:gap-x-2 narrow:px-2">
      <div className="min-w-0 max-w-full text-sm font-semibold wrap-anywhere narrow:w-full">
        {t('quests.progress')}
      </div>
      <ArchiveToolbar
        testId="quest-account"
        archives={archives}
        activeKey={activeKey}
        busy={feedback}
        switchAccount={load}
        onOpenNavigation={onOpenNavigation}
        actions={(inline) => (
          <ArchiveButtons
            inline={inline}
            busy={feedback}
            shareLabel={t('quests.share')}
            deleteLabel={deleteLabel}
            share={open}
            onDelete={() => setClearing(true)}
            tests={['share-quests', 'clear-quest-progress']}
          />
        )}
      />
      <div className="topbar-actions ml-auto flex shrink-0">
        <CaptureButton
          onOpenTool={() => setToolOpen(true)}
          onCapture={() => setCaptureOpen(true)}
          loading={capturing && feedback}
          busy={captureAvailable && feedback}
        />
      </div>
      {captureAvailable ? (
        <Suspense fallback={null}>
          <QuestCaptureDialog />
        </Suspense>
      ) : (
        <>
          <ExportToolIntro open={toolOpen} onOpenChange={setToolOpen} />
          <ExportToolDownloadDialog />
        </>
      )}
      <ShareLinkDialog
        name="quest"
        url={url}
        heading={t('quests.share')}
        copyLabel={t('desktop.transfer.copyLink')}
        close={close}
        copy={copy}
      />
      <WConfirmDialog
        open={clearing}
        heading={deleteLabel}
        message={
          uid
            ? t(questBacked ? 'quests.deleteArchivePrompt' : 'ui.deleteArchivePrompt', { uid })
            : t('quests.resetPrompt', { name: t('common.defaultAccount') })
        }
        cancelLabel={t('common.cancel')}
        confirmLabel={deleteLabel}
        confirmTone="danger"
        loading={busy}
        onOpenChange={setClearing}
        onConfirm={() => {
          setClearing(false)
          void deleteProgress()
        }}
        testId="quest-clear-dialog"
        confirmTestId="confirm-quest-clear"
      />
      <WConfirmDialog
        open={!!pending}
        heading={t('quests.shareImportTitle')}
        message={t('quests.overwrite', {
          name: account(pending?.uid),
          count: pending?.ids.length ?? 0,
        })}
        cancelLabel={t('ui.keepLocalArchive')}
        confirmLabel={t('ui.replaceArchive')}
        confirmTone="danger"
        loading={busy}
        onOpenChange={(value) => {
          if (!value) cancelImport()
        }}
        onConfirm={() => {
          if (pending) void saveImport(pending, true)
        }}
        testId="quest-replace-dialog"
        confirmTestId="confirm-quest-replace"
        cancelTestId="cancel-quest-replace"
      />
    </div>
  )
}
