import { preloadPage } from './route-modules.ts'
import { useEffect } from 'react'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import imageLinks from '#src/data/image-links.json' with { type: 'json' }
import { Link, useLocation } from 'react-router'
import { appPath } from '#src/lib/app-path.ts'
import { useImageUrl } from '#src/lib/useImageUrl.ts'
import { useTranslation } from 'react-i18next'
import { outlinedButtonClass, WButton } from '#src/components/ui/WButton.tsx'
import { ExportToolDownloadDialog } from '#src/components/shared/ExportToolDownloadDialog.tsx'
import { isDesktop } from '#src/lib/environment.ts'
import { useExportToolStore } from '#src/stores/export-tool.ts'
import { OpenSourceLink } from '#src/components/shared/OpenSourceLink.tsx'
import { QqGroupPopover } from '#src/components/shared/QqGroupPopover.tsx'

export default function HomePage() {
  const imageUrl = useImageUrl()
  const { t } = useTranslation()
  const { search } = useLocation()
  const startDownload = useExportToolStore((state) => state.startDownload)
  useEffect(() => useExportToolStore.getState().closeDownload, [])
  return (
    <WScrollArea className="h-full">
      <div
        className="mx-auto max-w-4xl px-6 py-12 text-(--color-text) sm:px-10 sm:py-20"
        data-testid="toolbox-home"
      >
        <div className="mb-8 flex items-center gap-3 sm:gap-4">
          <img
            src={imageUrl(imageLinks['app-icon.png'])}
            alt=""
            className="size-12 shrink-0 object-contain sm:size-14"
          />
          <div className="min-w-0 text-3xl font-semibold sm:text-4xl">
            {t('toolbox.title')} · {t('toolbox.gameName')}
          </div>
        </div>
        {[
          {
            to: '/achievement',
            label: 'ui.achievementProgress',
            description: 'toolbox.achievementsDescription',
          },
          { to: '/quest', label: 'quests.progress', description: 'quests.description' },
          { to: '/map', label: 'echoMap.title', description: 'echoMap.description' },
        ].map(({ to, label, description }) => (
          <Link
            key={to}
            to={appPath(to, search)}
            onMouseEnter={() => preloadPage(to)}
            onFocus={() => preloadPage(to)}
            className="mt-4 block rounded-xl border border-(--color-border) bg-(--color-surface) p-6 transition-colors hover:border-(--color-accent) hover:bg-(--color-surface-hover) focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-(--color-accent)"
          >
            <div className="flex items-center justify-between gap-4">
              <div className="text-xl font-semibold">{t(label)}</div>
              <WSvg name="arrow-right" size={20} className="shrink-0 text-(--color-accent)" />
            </div>
            <div className="mt-2 text-base leading-relaxed text-(--color-muted)">
              {t(description)}
            </div>
          </Link>
        ))}
        <div className="mt-6 flex flex-wrap items-center gap-3">
          {!isDesktop && (
            <WButton
              className={outlinedButtonClass}
              onClick={startDownload}
              data-testid="home-download-client"
            >
              <WSvg name="arrow-down-to-line" size={18} />
              {t('toolbox.downloadClient')}
            </WButton>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <QqGroupPopover />
            <OpenSourceLink showLabel outlined />
          </div>
        </div>
      </div>
      {!isDesktop && <ExportToolDownloadDialog />}
    </WScrollArea>
  )
}
