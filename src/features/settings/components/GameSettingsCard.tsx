import { useEffect } from 'react'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { useTranslation } from 'react-i18next'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { GamePathInput } from './GamePathInput.tsx'
import { WSelect } from '#src/components/ui/WSelect.tsx'
import { WOption } from '#src/components/ui/WOption.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { CaptureEnvironment } from './CaptureEnvironment.tsx'

export function GameSettingsCard({ embedded = false }: { embedded?: boolean }) {
  const { t } = useTranslation()
  const {
    settings,
    loaded,
    pending,
    state,
    sdkPreparing,
    refreshSdk,
    savedGamePath,
    setQuality,
    detectedQuality,
    localTiers,
    channel,
  } = useDesktopStore()
  const detected = !settings.gamePath || detectedQuality !== undefined
  const showEnvironment = channel !== null && channel !== 'global'
  useEffect(() => {
    if (loaded && settings.gamePath === savedGamePath && detected && showEnvironment)
      void refreshSdk()
  }, [loaded, settings.gamePath, savedGamePath, detected, showEnvironment, channel, refreshSdk])
  const disabled = !loaded || pending || state.busy || sdkPreparing
  return (
    <div
      className={`flex flex-col gap-4 p-4 ${embedded ? '' : 'rounded-xl border border-(--color-border) bg-(--color-surface)'}`}
      data-testid="game-settings-card"
    >
      <GamePathInput disabled={disabled} />
      <div className="@container flex flex-col gap-2">
        <div className="flex justify-between gap-2 text-sm font-medium">
          <span>{t('desktop.sdk.channel')}</span>
          <span className="@[340px]:hidden">{t('desktop.quality.label')}</span>
        </div>
        <div className="flex min-h-13 flex-wrap items-center justify-between gap-x-4 gap-y-2 rounded-lg bg-(--color-surface-soft) px-3 py-2.5 text-[13px]">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-(--color-muted)">
            <span className="text-sm" data-testid="game-channel">
              {t(`desktop.sdk.${detected && channel ? channel : 'unknown'}`)}
            </span>
          </div>
          <div className="flex min-w-0 items-center gap-1 text-(--color-muted)">
            <span className="shrink-0 @max-[340px]:hidden">{t('desktop.quality.label')}</span>
            <WSelect
              data-testid="resource-quality"
              className="h-7 border-transparent bg-transparent [--select-px:4px] text-[13px]"
              placement="bottom-end"
              value={settings.quality ?? 'auto'}
              disabled={disabled}
              onValueChange={(value) => {
                if (value === 'auto' || value === 'sd' || value === 'hd' || value === 'uhd')
                  void setQuality(value)
              }}
            >
              <WOption value="auto">
                {detectedQuality === undefined
                  ? t('common.auto')
                  : t('desktop.quality.auto', {
                      tier: t(`desktop.quality.${detectedQuality ?? 'unknown'}`),
                    })}
              </WOption>
              {(['sd', 'hd', 'uhd'] as const).map((tier) => (
                <WOption
                  key={tier}
                  value={tier}
                  indicator={
                    localTiers.includes(tier) && (
                      <WTooltip text={t('desktop.quality.detected')}>
                        <span
                          className="ml-2 inline-flex text-(--color-muted)"
                          data-testid="local-resource-icon"
                        >
                          <WSvg name="folder-open" size={15} />
                        </span>
                      </WTooltip>
                    )
                  }
                >
                  {t(`desktop.quality.${tier}`)}
                </WOption>
              ))}
            </WSelect>
          </div>
        </div>
      </div>
      {showEnvironment && <CaptureEnvironment capture={!embedded} />}
    </div>
  )
}
