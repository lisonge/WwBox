import { useSize } from 'ahooks'
import { useMemo, useRef } from 'react'
import { catalogExclusions } from '#src/features/achievements/lib/catalog.ts'
import { summarize } from '#src/features/achievements/lib/data.ts'
import { contentLanguageCodes } from '#src/i18n/resources.ts'
import { usePreferencesStore } from '#src/stores/preferences.ts'
import { CatalogStatistics } from './CatalogStatistics.tsx'
import type { ViewerCatalog } from './useViewerCatalog.ts'
import type { RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { useShallow } from 'zustand/react/shallow'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'

import { formatDate } from '#src/i18n/index.ts'
import { defaultArchiveKey } from '#src/features/achievements/lib/archives.ts'
import { ArchiveActions } from './ArchiveActions.tsx'
import { ViewerActions } from './ViewerActions.tsx'
import { WInput } from '#src/components/ui/WInput.tsx'
import { WIconButton } from '#src/components/ui/WIconButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSelect } from '#src/components/ui/WSelect.tsx'
import { WOption } from '#src/components/ui/WOption.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

export function ViewerHeader({
  catalog,
  fileInput,
  onImport,
  onFileSelected,
  onOpenTool,
  onOpenNavigation,
}: {
  catalog: ViewerCatalog
  fileInput: RefObject<HTMLInputElement | null>
  onImport: () => void
  onFileSelected: () => void
  onOpenTool: () => void
  onOpenNavigation: () => void
}) {
  const { t: tr } = useTranslation()
  const records = useRef<HTMLDivElement>(null)
  const account = useRef<HTMLButtonElement>(null)
  const recordsSize = useSize(records)
  const accountSize = useSize(account)
  // Leave room for navigation, three touch targets, their gaps and the divider.
  const inlineActions =
    !!recordsSize && !!accountSize && recordsSize.width - accountSize.width >= 208
  const { archives, activeKey, busy, receiving, switchAccount, importFile } = useViewerStore(
    useShallow(({ archives, activeKey, busy, receiving, switchAccount, importFile }) => ({
      archives,
      activeKey,
      busy,
      receiving,
      switchAccount,
      importFile,
    })),
  )
  const { data, mainItems, exclusiveById } = catalog
  const language = usePreferencesStore((state) => contentLanguageCodes[state.language])
  const excludedItems = useMemo(
    () => catalogExclusions.filter(({ id }) => !mainItems.some((item) => item.id === id)),
    [mainItems],
  )
  const exclusiveGroups = useMemo(() => [...new Set(exclusiveById.values())], [exclusiveById])
  const summary = useMemo(() => summarize(mainItems, exclusiveById), [mainItems, exclusiveById])
  const activeArchive = archives.find((archive) => archive.key === activeKey)
  const accountLabel = activeArchive?.uid ? `UID ${activeArchive.uid}` : tr('common.defaultAccount')
  const accountTooltip =
    accountLabel + (activeArchive ? ` · ${formatDate(activeArchive.capturedAt)}` : '')
  const defaultArchive = archives.find((archive) => archive.key === defaultArchiveKey)
  return (
    <div className="topbar flex min-h-[69px] flex-none flex-wrap items-center gap-x-4 gap-y-2 border-b border-(--line) bg-(--color-surface) px-5 py-3 narrow:gap-x-2 narrow:px-2">
      <div className="flex min-w-0 max-w-full items-center gap-1 narrow:w-full">
        <span className="min-w-0 text-sm font-semibold wrap-anywhere text-(--color-text)">
          {tr('toolbox.achievements')}
        </span>
        {data && (
          <div className="shrink-0">
            <CatalogStatistics
              language={language}
              includedTotal={mainItems.length}
              excludedItems={excludedItems}
              exclusiveGroups={exclusiveGroups}
              achievableTotal={summary.total}
              astrite={summary.astrite}
            />
          </div>
        )}
      </div>
      <div
        ref={records}
        className="topbar-records ml-auto flex min-w-0 flex-1 basis-[180px] items-center justify-end gap-2 narrow:basis-0 narrow:justify-start narrow:gap-1"
      >
        <WIconButton
          variant="ghost"
          className="icon-button mobile-menu text-(--color-muted) hover:text-(--color-text) narrow:size-8 sidebar-docked:hidden"
          data-testid="打开导航"
          onClick={onOpenNavigation}
        >
          <WSvg name="menu" size={20} />
        </WIconButton>
        <WTooltip text={accountTooltip}>
          <WSelect
            ref={account}
            className="topbar-account w-auto max-w-[420px] narrow:flex-1 narrow:[--select-gap:4px] narrow:[--select-px:6px] narrow:[&_.archive-account-time]:hidden"
            data-testid="账号档案"
            value={activeKey}
            disabled={busy || receiving}
            onValueChange={(value) => void switchAccount(value)}
          >
            <WOption value={defaultArchiveKey}>
              {tr('common.defaultAccount')}
              {defaultArchive && (
                <span className="archive-account-time">
                  {' · ' + formatDate(defaultArchive.capturedAt)}
                </span>
              )}
            </WOption>
            {archives
              .filter((a) => a.uid)
              .map((a) => (
                <WOption key={a.key} value={a.key}>
                  {'UID ' + a.uid}
                  <span className="archive-account-time">{' · ' + formatDate(a.capturedAt)}</span>
                </WOption>
              ))}
          </WSelect>
        </WTooltip>
        <ArchiveActions inline={inlineActions} />
        <WInput
          ref={fileInput}
          type="file"
          accept=".json,application/json"
          className="hidden"
          data-testid="导入成就 JSON 文件"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) onFileSelected()
            void importFile(file)
          }}
        />
      </div>
      <ViewerActions onImport={onImport} onOpenTool={onOpenTool} />
    </div>
  )
}
