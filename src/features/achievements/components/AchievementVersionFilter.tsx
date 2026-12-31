import { useTranslation } from 'react-i18next'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WCheckBox } from '#src/components/ui/WCheckBox.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WPopover } from '#src/components/ui/WPopover.tsx'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { selectTriggerClass } from '#src/components/ui/WSelect.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

export function AchievementVersionFilter({
  versions,
  versionCounts,
  onVersionsChange,
}: {
  versions: readonly string[]
  versionCounts: ReadonlyMap<string, number>
  onVersionsChange: (versions: string[]) => void
}) {
  const { t } = useTranslation()
  const achievementVersions = [...versionCounts.keys()].sort((a, b) =>
    b.localeCompare(a, 'en', { numeric: true }),
  )
  const selected = new Set(versions)
  const allVersions = t('ui.allVersions')

  function handleVersionChange(version: string, checked: boolean) {
    onVersionsChange(
      achievementVersions.filter((option) => (option === version ? checked : selected.has(option))),
    )
  }

  return (
    <WPopover
      trigger="click"
      placement="bottom-end"
      matchTriggerWidth
      data-testid="版本筛选弹层"
      content={
        <div className="flex max-h-[min(280px,calc(var(--w-popover-height,280px)-2px))] flex-col p-1">
          <WButton
            className="shrink-0 rounded-sm px-3 py-1.5 text-start text-[14px] leading-5 wrap-anywhere hover:bg-(--color-surface-hover) data-[selected=true]:bg-(--color-selection)"
            data-selected={versions.length === 0}
            onClick={() => onVersionsChange([])}
          >
            {allVersions}
          </WButton>
          <WScrollArea className="mt-1 min-h-0 overflow-auto border-t border-(--color-border) pt-1">
            {achievementVersions.map((version) => (
              <WCheckBox
                key={version}
                className="w-full leading-5 [--checkbox-px:12px] [--checkbox-text:14px] [&_.w-checkbox-label]:flex [&_.w-checkbox-label]:min-w-0 [&_.w-checkbox-label]:flex-1 [&_.w-checkbox-label]:items-center [&_.w-checkbox-label]:justify-between [&_.w-checkbox-label]:gap-2"
                data-version={version}
                checked={selected.has(version)}
                onCheckedChange={(checked) => handleVersionChange(version, checked)}
              >
                <span>{version}</span>
                <span
                  className="text-xs text-(--color-muted) tabular-nums"
                  data-testid="version-count"
                >
                  {(versionCounts.get(version) ?? 0).toString()}
                </span>
              </WCheckBox>
            ))}
          </WScrollArea>
        </div>
      }
    >
      <WButton className={`group w-max flex-none ${selectTriggerClass}`} data-testid="版本筛选">
        {/* Size the trigger from the localized label so checking versions never moves the menu. */}
        <span
          data-label={allVersions}
          className="relative min-w-[72px] whitespace-nowrap before:invisible before:content-[attr(data-label)]"
        >
          <WEllipsis className="absolute inset-0 group-data-[expanded=true]:pointer-events-none">
            {versions.join(', ') || allVersions}
          </WEllipsis>
        </span>
        <WSvg
          name="chevron-down"
          className="shrink-0 group-data-[expanded=true]:rotate-180 transition-transform"
          size={14}
        />
      </WButton>
    </WPopover>
  )
}
