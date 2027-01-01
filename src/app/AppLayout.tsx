import { HomeButterflies } from '#src/components/shared/HomeButterflies.tsx'
import { captureAvailable } from '#src/lib/environment.ts'
import { appPath } from '#src/lib/app-path.ts'
import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { preloadPage } from './route-modules.ts'
import { lazy, Suspense } from 'react'
import { Link, Outlet, useLocation, useNavigation, useMatches } from 'react-router'
import { useTranslation } from 'react-i18next'
import { WTooltip } from '#src/components/ui/WTooltip.tsx'
import { WSvg } from '#src/components/ui/WSvg.tsx'
import { WMaskIcon } from '#src/components/ui/WMaskIcon.tsx'
import questTab from '#src/assets/quest-icons/SP_FuncIconRenwu.png'

const DesktopSession = lazy(() => import('#src/features/settings/components/DesktopSession.tsx'))
const UpdateBadge = lazy(() => import('#src/features/settings/components/UpdateBadge.tsx'))

const navigation = [
  { id: 'home', to: '/', label: 'toolbox.title', icon: 'home-tab', size: 32 },
  {
    id: 'achievements',
    to: '/achievement',
    label: 'ui.achievementProgress',
    icon: 'achievement-tab',
    size: 32,
  },
  { id: 'quests', to: '/quest', label: 'quests.progress', icon: 'quest-tab', size: 30 },
  { id: 'echo-map', to: '/map', label: 'echoMap.title', icon: 'map-tab', size: 28 },
  { id: 'settings', to: '/settings', label: 'toolbox.settings', icon: 'settings', size: 22 },
] as const

function PendingNavigation() {
  const loading = useDelayedLoading(true)
  return loading === 'visible' ? (
    <span
      className="absolute -top-1 -right-1 rounded-full bg-(--color-surface) text-(--color-accent)"
      data-testid="progress-pending"
    >
      <WSvg name="loader-circle" className="animate-spin" size={14} />
    </span>
  ) : null
}

export function AppLayout() {
  const { t } = useTranslation()
  const { pathname, search } = useLocation()
  const next = useNavigation().location
  const route = useMatches().at(-1)
  const initial =
    (route?.id === 'achievement' ||
      route?.id === 'quest' ||
      route?.id === 'map' ||
      route?.id === 'map-share') &&
    route.loaderData === undefined
  const pending = (next?.pathname ?? (initial ? pathname : ''))
    .replace(/^\/map\/s\/.+/, '/map')
    .replace(/\/$/, '')
  const selected = pending || pathname.replace(/\/$/, '')
  return (
    <div
      className="flex h-dvh overflow-hidden bg-(--color-page) text-(--color-text) max-sm:flex-col-reverse"
      data-testid="app-layout"
    >
      <div
        className="z-40 flex w-16 shrink-0 flex-col items-center gap-3 border-r border-(--color-border) bg-(--color-surface) px-3 py-4 max-sm:h-16 max-sm:w-full max-sm:flex-row max-sm:justify-around max-sm:border-t max-sm:border-r-0 max-sm:py-2"
        data-testid="app-navigation"
      >
        {navigation.map(({ id, to, label, icon, size }) => (
          <WTooltip key={to} text={t(label)} placement="right">
            <Link
              to={appPath(to, search)}
              data-selected={selected === to.replace(/\/$/, '')}
              onMouseEnter={() => preloadPage(to)}
              onFocus={() => preloadPage(to)}
              data-testid={`app-nav-${id}`}
              className={`relative flex size-10 shrink-0 items-center justify-center rounded-xl text-(--color-muted) transition-colors hover:bg-(--color-surface-hover) hover:text-(--color-text) data-[selected=true]:bg-(--color-selection) data-[selected=true]:text-(--color-accent) ${to === '/settings' ? 'mt-auto max-sm:mt-0' : ''}`}
            >
              {icon === 'quest-tab' ? (
                <WMaskIcon src={questTab} size={size} />
              ) : (
                <WSvg name={icon} size={size} />
              )}
              {pending === to && <PendingNavigation />}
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
