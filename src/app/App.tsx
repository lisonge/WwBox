import { lazy, useEffect, useState, type ComponentType } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
  Route,
  Navigate,
  useLocation,
  useLoaderData,
  useRouteLoaderData,
  replace,
} from 'react-router'
import { useTranslation } from 'react-i18next'
import { AppLayout } from './AppLayout.tsx'
import { WMessage } from '#src/components/ui/WMessage.tsx'
import { WDialogHost } from '#src/components/ui/WDialogHost.tsx'
import { useTimeout } from 'ahooks'
import { WButton } from '#src/components/ui/WButton.tsx'
import {
  routeModules,
  preloadBrowserRoutes,
  progressLoader,
  viewerDownloadRequested,
} from './route-modules.ts'
import './App.css'

const Home = lazy(routeModules.home)
const Settings = lazy(routeModules.settings)
const Quests = lazy(routeModules.quests)
const Viewer = lazy(routeModules.viewer)
const NotFound = lazy(routeModules.notFound)

function Page({
  component: Component,
  title,
}: {
  component: ComponentType
  title:
    | 'ui.appTitle'
    | 'common.desktopTitle'
    | 'notFound.title'
    | 'toolbox.title'
    | 'toolbox.settings'
    | 'quests.progress'
    | 'echoMap.title'
}) {
  const { t } = useTranslation()
  const pageTitle = t(title)
  useEffect(() => {
    document.title = pageTitle
  }, [pageTitle])
  useEffect(preloadBrowserRoutes, [])
  return (
    <div key={title} className="app-route h-full min-h-0">
      <Component />
    </div>
  )
}

function MapRoute() {
  const { default: EchoMap } = useLoaderData<typeof import('./EchoMapPage.tsx')>()
  return <Page component={EchoMap} title="echoMap.title" />
}

// Keep the same viewer mounted when a slow direct link exposes the import toolbar early.
function AchievementRoute() {
  const ready = useRouteLoaderData('achievement') !== undefined
  const download = viewerDownloadRequested(useLocation().search)
  const [slow, setSlow] = useState(false)
  // The one-shot download navigation must run after initial routing has committed.
  useTimeout(() => setSlow(true), ready || download ? undefined : 200)
  return ready || slow ? <Page component={Viewer} title="ui.appTitle" /> : null
}

function RouteError() {
  const { t } = useTranslation()
  return (
    <div className="grid h-full place-items-center">
      <WButton onClick={() => location.reload()}>{t('common.retry')}</WButton>
    </div>
  )
}

function LegacyRedirect({ to }: { to: string }) {
  const { search, hash } = useLocation()
  return <Navigate to={{ pathname: to, search, hash }} replace />
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route path="/" element={<AppLayout />}>
      <Route index element={<Page component={Home} title="toolbox.title" />} />
      <Route
        path="map"
        id="map"
        loader={routeModules.map}
        HydrateFallback={() => null}
        ErrorBoundary={RouteError}
        Component={MapRoute}
      />
      <Route
        path="map/s/:token"
        id="map-share"
        loader={routeModules.map}
        HydrateFallback={() => null}
        ErrorBoundary={RouteError}
        Component={MapRoute}
      />
      <Route path="echo-map" element={<LegacyRedirect to="/map" />} />
      <Route
        path="achievement"
        id="achievement"
        HydrateFallback={AchievementRoute}
        ErrorBoundary={RouteError}
        shouldRevalidate={({ currentUrl, defaultShouldRevalidate }) =>
          !viewerDownloadRequested(currentUrl.search) && defaultShouldRevalidate
        }
        loader={progressLoader('/achievement')}
        Component={AchievementRoute}
      />
      <Route
        path="quest"
        id="quest"
        HydrateFallback={() => null}
        ErrorBoundary={RouteError}
        loader={progressLoader('/quest')}
        element={<Page component={Quests} title="quests.progress" />}
      />
      <Route
        path="quest/s/:token"
        HydrateFallback={() => null}
        loader={async ({ params, request }) => {
          const { useQuestStore } = await import('#src/stores/quests.ts')
          if (!request.signal.aborted) await useQuestStore.getState().importShare(params.token!)
          return replace('/quest')
        }}
        element={null}
      />
      <Route
        path="achievement/s/:token"
        HydrateFallback={() => null}
        loader={async ({ params, request }) => {
          const { useViewerStore } = await import('#src/stores/achievements/viewer.ts')
          await useViewerStore.getState().importShare(params.token!, request.signal)
          return replace('/achievement')
        }}
        element={null}
      />
      <Route path="achievement/export" element={<LegacyRedirect to="/achievement" />} />
      <Route path="achievements" element={<LegacyRedirect to="/achievement" />} />
      <Route path="achievements/export" element={<LegacyRedirect to="/achievement" />} />
      <Route path="settings" element={<Page component={Settings} title="toolbox.settings" />} />
      <Route path="*" element={<Page component={NotFound} title="notFound.title" />} />
    </Route>,
  ),
)
export function App() {
  return (
    <>
      <WMessage />
      <WDialogHost />
      <RouterProvider router={router} />
    </>
  )
}
