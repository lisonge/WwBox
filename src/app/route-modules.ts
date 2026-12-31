import type { LoaderFunctionArgs } from 'react-router'
import { isDesktop } from '#src/lib/environment.ts'

export const routeModules = {
  home: () => import('./HomePage.tsx'),
  map: () => import('./EchoMapPage.tsx'),
  quests: () => import('./QuestsPage.tsx'),
  settings: () => import('./SettingsPage.tsx'),
  viewer: () => import('./ViewerRoute.tsx'),
  achievements: () => import('./AchievementsPage.tsx'),
  notFound: () => import('./NotFound.tsx'),
}

const progress = {
  '/achievement': {
    page: () => Promise.all([routeModules.viewer(), routeModules.achievements()]),
    catalog: async () => (await import('#src/features/achievements/lib/catalog.ts')).loadCatalog(),
    load: async (signal: AbortSignal) => {
      const { useViewerStore } = await import('#src/stores/achievements/viewer.ts')
      if (!signal.aborted) await useViewerStore.getState().load(signal)
    },
  },
  '/quest': {
    page: routeModules.quests,
    catalog: async () => (await import('#src/features/quests/catalog.ts')).loadQuestCatalog(),
    load: async (signal: AbortSignal) => {
      const { useQuestStore } = await import('#src/stores/quests.ts')
      if (!signal.aborted) await useQuestStore.getState().load(undefined, { signal })
    },
  },
}

export function preloadPage(path: string) {
  if (path === '/map') {
    void routeModules.map().catch(() => undefined)
    return
  }
  if (path !== '/achievement' && path !== '/quest') return
  const route = progress[path]
  void Promise.allSettled([route.page(), route.catalog()])
}

export function viewerDownloadRequested(search: string) {
  return new URLSearchParams(search).get('download') === '1'
}

export function progressLoader(path: keyof typeof progress) {
  return async ({ request }: LoaderFunctionArgs) => {
    // ViewerRoute consumes the download action before opening the full viewer.
    const route = progress[path]
    const download = path === '/achievement' && viewerDownloadRequested(new URL(request.url).search)
    await Promise.all([download ? routeModules.viewer() : route.page(), route.load(request.signal)])
    return null
  }
}

let preloaded = false

export function preloadBrowserRoutes() {
  if (isDesktop || preloaded) return
  preloaded = true
  const { home, settings, viewer, achievements, quests, notFound } = routeModules
  void Promise.allSettled(
    [home, settings, viewer, achievements, quests, notFound].map((load) => load()),
  )
}
