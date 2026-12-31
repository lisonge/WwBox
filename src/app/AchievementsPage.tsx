import { useEffect, useState } from 'react'
import { useViewerStore } from '#src/stores/achievements/viewer.ts'
import { ViewerLayout } from '#src/features/achievements/components/ViewerLayout.tsx'
import { ViewerSidebar } from '#src/features/achievements/components/ViewerSidebar.tsx'
import { ViewerHeader } from '#src/features/achievements/components/ViewerHeader.tsx'
import { ViewerAchievements } from '#src/features/achievements/components/ViewerAchievements.tsx'
import { ViewerImportDialogs } from '#src/features/achievements/components/ViewerImportDialogs.tsx'
import { ExportToolDownloadDialog } from '#src/components/shared/ExportToolDownloadDialog.tsx'
import { ExportToolIntro } from '#src/features/achievements/components/ExportToolIntro.tsx'
import { useViewerCatalog } from '#src/features/achievements/components/useViewerCatalog.ts'
import './AchievementsPage.css'

export default function AchievementsPage() {
  const connect = useViewerStore((state) => state.connect)
  const catalog = useViewerCatalog()
  const [navigationOpen, setNavigationOpen] = useState(false)
  const [toolOpen, setToolOpen] = useState(false)
  useEffect(connect, [connect])

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewerHeader
        catalog={catalog}
        onOpenTool={() => setToolOpen(true)}
        onOpenNavigation={() => setNavigationOpen(true)}
      />
      <ViewerLayout store={useViewerStore}>
        <ViewerSidebar
          catalog={catalog}
          open={navigationOpen}
          onClose={() => setNavigationOpen(false)}
        />
        <div className="workspace relative isolate ml-(--sidebar-width) flex h-full min-w-0 flex-col overflow-hidden sidebar-overlay:ml-0">
          <ViewerAchievements catalog={catalog} />
        </div>
      </ViewerLayout>
      <ExportToolIntro open={toolOpen} onOpenChange={setToolOpen} />
      <ViewerImportDialogs />
      <ExportToolDownloadDialog />
    </div>
  )
}
