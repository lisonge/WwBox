import { HomeButterflies } from '#src/components/shared/HomeButterflies.tsx'
import { captureAvailable } from '#src/lib/environment.ts'
import { appPath } from '#src/lib/app-path.ts'
import { lazy, Suspense } from 'react'
import { Link, Outlet, useLocation } from 'react-router'
import { useTranslation } from 'react-i18next'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'

const DesktopSession = lazy(() => import('#src/features/settings/components/DesktopSession.tsx'))
const UpdateBadge = lazy(() => import('#src/features/settings/components/UpdateBadge.tsx'))

const navigation = [
  { id: 'home', to: '/', label: 'toolbox.title', icon: 'panels-top-left' },
  {
    id: 'achievements',
    to: '/achievements',
    label: 'toolbox.achievements',
    icon: 'achievement-tab',
  },
  { id: 'echo-map', to: '/echo-map', label: 'echoMap.title', icon: 'map-pin' },
  { id: 'settings', to: '/settings', label: 'toolbox.settings', icon: 'settings' },
] as const

export function AppLayout() {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  return (
    <div
      className="flex h-dvh overflow-hidden bg-(--color-page) text-(--color-text) max-sm:flex-col-reverse"
      data-testid="app-layout"
    >
      <div
        className="z-40 flex w-16 shrink-0 flex-col items-center gap-3 border-r border-(--color-border) bg-(--color-surface) px-3 py-4 max-sm:h-16 max-sm:w-full max-sm:flex-row max-sm:justify-around max-sm:border-t max-sm:border-r-0 max-sm:py-2"
        data-testid="app-navigation"
      >
        {navigation.map(({ id, to, label, icon }) => (
          <WTooltip key={to} text={t(label)} placement="right">
            <Link
              to={appPath(to, search)}
              data-selected={
                pathname.replace(/\/$/, '') === to.replace(/\/$/, '') ||
                (id === 'echo-map' && pathname.startsWith('/echo-map/'))
              }
              data-testid={`app-nav-${id}`}
              className={`relative flex size-10 shrink-0 items-center justify-center rounded-xl text-(--color-muted) transition-colors hover:bg-(--color-surface-hover) hover:text-(--color-text) data-[selected=true]:bg-(--color-selection) data-[selected=true]:text-(--color-accent) ${to === '/settings' ? 'mt-auto max-sm:mt-0' : ''}`}
            >
              <WSvg name={icon} size={icon === 'achievement-tab' ? 32 : 22} />
              {id === 'settings' && captureAvailable && (
                <Suspense fallback={null}>
                  <UpdateBadge />
                </Suspense>
              )}
            </Link>
          </WTooltip>
        ))}
      </div>
      <div className="relative min-h-0 min-w-0 flex-1 overflow-hidden" data-testid="app-content">
        <Suspense fallback={null}>
          <Outlet />
        </Suspense>
      </div>
      <HomeButterflies />
      {captureAvailable && (
        <Suspense fallback={null}>
          <DesktopSession />
        </Suspense>
      )}
    </div>
  )
}
