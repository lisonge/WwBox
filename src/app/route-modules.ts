import { isDesktop } from '#src/lib/environment.ts'

export const routeModules = {
  home: () => import('./HomePage.tsx'),
  map: () => import('./EchoMapPage.tsx'),
  settings: () => import('./SettingsPage.tsx'),
  viewer: () => import('./ViewerRoute.tsx'),
  achievements: () => import('./AchievementsPage.tsx'),
  notFound: () => import('./NotFound.tsx'),
}

let preloaded = false

export function preloadBrowserRoutes() {
  if (isDesktop || preloaded) return
  preloaded = true
  const { home, settings, viewer, achievements, notFound } = routeModules
  void Promise.allSettled([home, settings, viewer, achievements, notFound].map((load) => load()))
}
