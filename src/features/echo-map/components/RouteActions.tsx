import { useShallow } from 'zustand/react/shallow'
import { useTranslation } from 'react-i18next'
import { useExplorer } from '#src/stores/echo-map/explorer.ts'
import { useRouteExport } from '#src/stores/echo-map/route-export.ts'
import { WButton } from '#src/components/ui/WButton.tsx'
import { WEllipsis } from '#src/components/ui/WEllipsis.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { button, primary } from './controls.tsx'

export function RouteActions() {
  const { t } = useTranslation()
  const { planning, plan, calculate, clear } = useExplorer(
    useShallow(({ planning, plan, calculate, clear }) => ({ planning, plan, calculate, clear })),
  )
  const start = useRouteExport((s) => s.start)
  return (
    <div className="grid shrink-0 grid-cols-2 gap-2 px-2 pb-2">
      <WButton
        className={(planning || plan ? button : primary) + ' min-h-9! min-w-0 px-1!'}
        onClick={planning || plan ? clear : calculate}
        data-testid={planning ? 'cancel-plan' : plan ? 'clear-route' : 'plan-all'}
      >
        {planning && <WSvg name="loader-circle" size={16} className="shrink-0 animate-spin" />}
        <WEllipsis>
          {t(planning ? 'echoMap.cancelPlan' : plan ? 'echoMap.clearRoute' : 'echoMap.plan')}
        </WEllipsis>
      </WButton>
      <WButton className={button + ' min-w-0 px-1!'} onClick={start} data-testid="map-export">
        <WEllipsis>{t('echoMap.export')}</WEllipsis>
      </WButton>
    </div>
  )
}
