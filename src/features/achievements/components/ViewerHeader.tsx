import { useCaptureStore } from '#src/stores/achievements/capture.ts'
import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useArchiveList } from '#src/stores/accounts.ts'
import { ArchiveToolbar } from '#src/components/shared/ArchiveToolbar.tsx'
import { useMemo } from 'react'
import { summarize } from '#src/core/accounts/achievement-view.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'
import { CatalogStatistics } from './CatalogStatistics.tsx'
import type { ViewerCatalog } from './useViewerCatalog.ts'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'

import { ArchiveActions } from './ArchiveActions.tsx'
import { CaptureButton } from '#src/components/shared/CaptureButton.tsx'
export function ViewerHeader({
  catalog,
  onOpenTool,
  onOpenNavigation,
}: {
  catalog: ViewerCatalog
  onOpenTool: () => void
  onOpenNavigation: () => void
}) {
  const archives = useArchiveList('achievements')
  const { t: tr } = useTranslation()
  const { activeKey, busy, receiving, switchAccount } = useViewerStore(
    useShallow(({ activeKey, busy, receiving, switchAccount }) => ({
      activeKey,
      busy,
      receiving,
      switchAccount,
    })),
  )
  const running = useCaptureStore((s) => !!s.running)
  const feedback = useDelayedLoading(busy || receiving || running)
  const { data, mainItems, exclusiveById } = catalog
  const language = usePreferencesStore((state) => contentLanguageCodes[state.language])
  const exclusiveGroups = useMemo(() => [...new Set(exclusiveById.values())], [exclusiveById])
  const summary = useMemo(() => summarize(mainItems, exclusiveById), [mainItems, exclusiveById])
  return (
    <div className="topbar flex min-h-[69px] flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--line) bg-(--color-surface) px-5 py-3 narrow:gap-x-2 narrow:px-2">
      <div className="flex min-w-0 max-w-full items-center gap-1 narrow:w-full">
        <span className="min-w-0 text-sm font-semibold wrap-anywhere text-(--color-text)">
          {tr('ui.achievementProgress')}
        </span>
        {data && (
          <div className="shrink-0">
            <CatalogStatistics
              language={language}
              includedTotal={mainItems.length}
              excludedItems={data.excludedItems}
              exclusiveGroups={exclusiveGroups}
              achievableTotal={summary.total}
              astrite={summary.astrite}
            />
          </div>
        )}
      </div>
      <ArchiveToolbar
        testId="账号档案"
        archives={archives}
        activeKey={activeKey}
        busy={(busy || receiving) && feedback}
        switchAccount={switchAccount}
        onOpenNavigation={onOpenNavigation}
        actions={(inline) => <ArchiveActions inline={inline} busy={feedback} />}
      />
      <div className="topbar-actions ml-auto flex shrink-0">
        <CaptureButton onOpenTool={onOpenTool} busy={running && feedback} />
      </div>
    </div>
  )
}
