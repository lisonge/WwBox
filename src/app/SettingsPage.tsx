import { GameSettingsCard } from '#src/features/settings/components/GameSettingsCard.tsx'
import { useEffect, useRef } from 'react'
import { Link, useLocation } from 'react-router'
import { useTranslation } from 'react-i18next'
import { WScrollArea } from '#src/components/ui/WScrollArea.tsx'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { OpenSourceLink } from '#src/components/shared/OpenSourceLink.tsx'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { captureAvailable } from '#src/stores/achievements/capture.ts'
import { appPath } from '#src/lib/app-path.ts'
import release from '#src/lib/release.ts'
import { AppearanceSettings } from '#src/features/settings/components/AppearanceSettings.tsx'
import {
  SettingsSection,
  SettingsRow,
  settingsButtonClass,
} from '#src/features/settings/components/SettingsSection.tsx'
import { DesktopUpdate } from '#src/features/settings/components/DesktopUpdate.tsx'
import { useFrontendUpdateStore } from '#src/stores/frontend-update.ts'

export default function SettingsPage() {
  const { t } = useTranslation()
  const { search, hash } = useLocation()
  const { loaded, pending, state, exportLogs } = useDesktopStore()
  const frontend = useFrontendUpdateStore()
  const frontendChecking = frontend.manualChecking || frontend.state?.status === 'checking'
  const settingsScrollRef = useRef<HTMLDivElement>(null)
  const fromExport = ['/achievement', '/achievement/export'].includes(
    new URLSearchParams(search).get('returnTo') ?? '',
  )
  useEffect(() => {
    if (hash === '#game')
      settingsScrollRef.current?.querySelector('#game')?.scrollIntoView({ block: 'start' })
  }, [hash])
  return (
    <WScrollArea className="h-full" ref={settingsScrollRef}>
      <div
        className="mx-auto max-w-[900px] space-y-7 px-7 pt-7 pb-28 max-sm:px-4"
        data-testid="settings-page"
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-2xl">{t('toolbox.settings')}</div>
            {captureAvailable && (
              <div className="mt-2 text-sm text-(--color-muted)">{t('settings.description')}</div>
            )}
          </div>
          {fromExport && (
            <Link
              className={settingsButtonClass}
              to={appPath('/achievement', search)}
              data-testid="return-to-achievements"
            >
              <WSvg name="arrow-left" size={16} />
              {t('capture.return')}
            </Link>
          )}
        </div>
        <AppearanceSettings />
        {captureAvailable && (
          <SettingsSection title={t('settings.game')} id="game">
            <GameSettingsCard embedded />
          </SettingsSection>
        )}
        {captureAvailable && (
          <SettingsSection title={t('settings.updates')}>
            <div className="flex items-center justify-between gap-4 p-4">
              <span className="text-sm font-medium">{t('settings.version')}</span>
              <div className="flex shrink-0 items-center gap-2">
                <span className="text-sm tabular-nums">
                  {window.__WUWA_HOST__?.nativeVersion ?? release.nativeVersion}
                </span>
                <DesktopUpdate />
              </div>
            </div>
            <SettingsRow label={t('settings.frontendVersion')}>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <span className="text-sm break-all tabular-nums" data-testid="frontend-version">
                  {window.__WUWA_HOST__?.frontendVersion ??
                    frontend.state?.currentVersion ??
                    release.version}
                </span>
                <WTooltip text={t('desktop.frontend.check')}>
                  <WButton
                    className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--color-muted) enabled:hover:bg-(--color-surface-hover) enabled:hover:text-(--color-text)"
                    data-testid="frontend-check-update"
                    loading={frontendChecking}
                    onClick={() => void frontend.checkManual()}
                  >
                    <WSvg
                      name="refresh-cw"
                      size={16}
                      className={frontendChecking ? 'animate-spin' : ''}
                    />
                  </WButton>
                </WTooltip>
              </div>
            </SettingsRow>
            <SettingsRow label={t('desktop.exportLogs')}>
              <WTooltip text={t('desktop.exportLogs')}>
                <WButton
                  className="relative inline-flex size-8 shrink-0 items-center justify-center rounded-md text-(--color-muted) enabled:hover:bg-(--color-surface-hover) enabled:hover:text-(--color-text)"
                  data-testid="desktop-export-logs"
                  disabled={!loaded || pending || state.busy}
                  onClick={() => void exportLogs()}
                >
                  <WSvg name="file-export" size={16} />
                </WButton>
              </WTooltip>
            </SettingsRow>
          </SettingsSection>
        )}
        <SettingsSection title={t('settings.about')}>
          <div className="flex flex-wrap items-center gap-3 p-3">
            <a
              className="flex min-h-11 items-center gap-2 rounded-lg px-3 py-2 text-sm hover:bg-(--color-surface-hover)"
              href="https://wu.songe.li/"
              target="_blank"
              rel="noreferrer"
              data-testid="desktop-website"
            >
              <WSvg name="globe2" size={20} />
              {t('settings.website')}
            </a>
            <OpenSourceLink showLabel />
          </div>
        </SettingsSection>
      </div>
    </WScrollArea>
  )
}
