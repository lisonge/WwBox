import { lazy, useEffect, type ComponentType } from 'react'
import {
  createBrowserRouter,
  createRoutesFromElements,
  RouterProvider,
  Route,
  Navigate,
  useLocation,
} from 'react-router'
import { useTranslation } from 'react-i18next'
import { AppLayout } from './AppLayout.tsx'
import { WMessage } from '#src/components/ui/WMessage.tsx'
import { WDialogHost } from '#src/components/ui/WDialogHost.tsx'
import { routeModules, preloadBrowserRoutes } from './route-modules.ts'
import './App.css'

const Home = lazy(routeModules.home)
const EchoMap = lazy(routeModules.map)
const Settings = lazy(routeModules.settings)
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

function LegacyRedirect({ to }: { to: string }) {
  const { search } = useLocation()
  return <Navigate to={to + search} replace />
}

const router = createBrowserRouter(
  createRoutesFromElements(
    <Route path="/" element={<AppLayout />}>
      <Route index element={<Page component={Home} title="toolbox.title" />} />
      <Route path="map" element={<Page component={EchoMap} title="echoMap.title" />} />
      <Route
        path="map/:version/:payload"
        element={<Page component={EchoMap} title="echoMap.title" />}
      />
      <Route path="echo-map" element={<LegacyRedirect to="/map" />} />
      <Route path="achievements" element={<Page component={Viewer} title="ui.appTitle" />} />
      <Route path="achievements/export" element={<LegacyRedirect to="/achievements" />} />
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
