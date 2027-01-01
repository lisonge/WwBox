import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useMemo, useState } from 'react'
import { useKeyPress } from 'ahooks'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { QuestHeader } from '#src/features/quests/QuestHeader.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'
import { useQuestStore } from '#src/stores/quests/viewer.ts'
import { QuestRows } from '#src/features/quests/QuestRows.tsx'
import { ViewerLayout } from '#src/components/shared/ViewerLayout.tsx'
import { QuestSidebar, QuestToolbar } from '#src/features/quests/QuestFilters.tsx'
import { filterQuests } from '#src/features/quests/list.ts'

export default function QuestsPage() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  useKeyPress('esc', () => setOpen(false))
  const language = usePreferencesStore((s) => contentLanguageCodes[s.language])
  const { ids, hiddenCompletedIds, completedAchievements, catalog, busy, load, filters } =
    useQuestStore(
      useShallow((s) => ({
        ids: s.ids,
        hiddenCompletedIds: s.hiddenCompletedIds,
        completedAchievements: s.completedAchievements,
        catalog: s.catalog,
        busy: s.busy,
        load: s.load,
        filters: s.view.filters,
      })),
    )
  const retry = useDelayedLoading(!catalog && busy)
  const list = useMemo(
    () =>
      catalog &&
      filterQuests(
        catalog,
        filters,
        new Set(ids),
        language,
        new Set(completedAchievements),
        new Set(hiddenCompletedIds),
      ),
    [catalog, filters, ids, language, completedAchievements, hiddenCompletedIds],
  )
  return (
    <div className="flex h-full flex-col text-(--color-text)" data-testid="quests-page">
      {list && catalog ? (
        <>
          <QuestHeader onOpenNavigation={() => setOpen(!open)} />
          <ViewerLayout store={useQuestStore}>
            <QuestSidebar list={list} open={open} onClose={() => setOpen(false)} />
            <div className="workspace relative isolate ml-(--sidebar-width) flex h-full min-w-0 flex-col overflow-hidden sidebar-overlay:ml-0">
              <div className="main-content mx-auto flex min-h-0 w-full max-w-[1600px] flex-1 flex-col px-10 pb-4 compact:px-[25px] narrow:px-3.5 narrow:pb-2.5">
                <QuestToolbar list={list} />
                <QuestRows list={list} catalog={catalog} language={language} />
              </div>
            </div>
          </ViewerLayout>
        </>
      ) : (
        <WButton className="m-auto" loading={retry} onClick={() => void load()}>
          {t('common.retry')}
        </WButton>
      )}
    </div>
  )
}
