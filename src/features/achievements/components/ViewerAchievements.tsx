import { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'

import { filterAchievements, isFinished } from '#src/core/accounts/achievement-view.ts'
import { AchievementFilters } from './AchievementFilters.tsx'
import { AchievementList } from './AchievementList.tsx'
import { AchievementCard } from './AchievementCard.tsx'
import { AchievementDetailDialog } from './AchievementDetailDialog.tsx'
import { ViewerReceiveStatus } from './ViewerImportDialogs.tsx'
import type { ViewerCatalog } from './useViewerCatalog.ts'
import { ArchiveNoMatches } from '#src/components/shared/ArchiveNoMatches.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { useCaptureStore } from '#src/stores/achievements/capture.ts'

const emptyStateClass =
  'flex flex-col items-center justify-center px-5 py-[70px] text-center text-(--color-muted)'

export function ViewerAchievements({ catalog }: { catalog: ViewerCatalog }) {
  const { data, mainItems, stagesById, exclusiveById, units } = catalog
  const load = useViewerStore((state) => state.load)
  const capturing = useCaptureStore((state) => state.running)
  const { t: tr } = useTranslation()
  const {
    busy,
    receiving,
    pendingImport,
    setAchievementCompleted,
    filters: storedFilters,
    hiddenCompletedIds,
    revision,
    update,
  } = useViewerStore(
    useShallow(
      ({
        busy,
        receiving,
        pendingImport,
        setAchievementCompleted,
        view: { filters },
        hiddenCompletedIds,
        revision,
        update,
      }) => ({
        busy,
        receiving,
        pendingImport,
        setAchievementCompleted,
        filters,
        hiddenCompletedIds,
        revision,
        update,
      }),
    ),
  )
  const language = usePreferencesStore((state) => contentLanguageCodes[state.language])
  const filters = useMemo(() => ({ ...storedFilters, language }), [storedFilters, language])
  const deferredQuery = useDeferredValue(filters.query)
  const highlightQuery = deferredQuery.trim().toLocaleLowerCase()
  const [selectedId, setSelectedId] = useState<number | null>(null)
  const [detailOpen, setDetailOpen] = useState(false)
  useEffect(() => {
    setDetailOpen(false)
    setSelectedId(null)
  }, [revision])
  const versionCounts = useMemo(() => {
    const counts = new Map<string, number>()
    for (const members of units) {
      const versions = new Set(members.map(({ version }) => version))
      for (const version of versions) {
        if (version) counts.set(version, (counts.get(version) ?? 0) + 1)
      }
    }
    return counts
  }, [units])
  const versionItems = useMemo(() => {
    if (!filters.versions.length) return mainItems
    const versions = new Set(filters.versions)
    return mainItems.filter(({ version }) => version && versions.has(version))
  }, [mainItems, filters.versions])
  const matches = useMemo(
    () =>
      filterAchievements(
        versionItems,
        { ...filters, query: deferredQuery },
        stagesById,
        hiddenCompletedIds,
        exclusiveById,
      ),
    [versionItems, filters, deferredQuery, stagesById, hiddenCompletedIds, exclusiveById],
  )

  return (
    <>
      <div className="main-content mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col px-10 pb-4 compact:px-[25px] narrow:px-3.5 narrow:pb-2.5">
        <ViewerReceiveStatus />
        {!data && busy ? null : !data ? (
          <div className={`ui-section empty-state mt-8 ${emptyStateClass}`}>
            <WButton className="mt-4 text-(--color-accent)" onClick={() => void load()}>
              {tr('common.retry')}
            </WButton>
          </div>
        ) : (
          <div className="ui-section achievement-panel flex min-h-0 flex-1 flex-col">
            <AchievementFilters versionCounts={versionCounts} />
            <AchievementList
              items={matches}
              exclusiveById={exclusiveById}
              stagesById={stagesById}
              resetKey={JSON.stringify([
                revision,
                deferredQuery,
                filters.category,
                filters.group,
                filters.hideCompleted,
                filters.visibility,
                filters.versions,
              ])}
              renderItem={(item) => (
                <AchievementCard
                  item={item}
                  language={filters.language}
                  query={highlightQuery}
                  stages={stagesById.get(item.id)}
                  exclusiveAlternative={
                    !isFinished(item) && (exclusiveById.get(item.id)?.some(isFinished) ?? false)
                  }
                  disabled={receiving || !!pendingImport || busy || capturing}
                  onToggle={() => void setAchievementCompleted(item.id, !isFinished(item))}
                  onOpenDetails={() => {
                    setSelectedId(item.id)
                    setDetailOpen(true)
                  }}
                />
              )}
            >
              <ArchiveNoMatches
                title={tr('ui.noMatches')}
                onClear={() =>
                  update({
                    query: '',
                    category: null,
                    group: null,
                    hideCompleted: false,
                    visibility: 'all',
                    versions: [],
                  })
                }
              />
            </AchievementList>
          </div>
        )}
      </div>

      <AchievementDetailDialog
        selectedId={selectedId}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        language={filters.language}
        query={highlightQuery}
      />
    </>
  )
}
