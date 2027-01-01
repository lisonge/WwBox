import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { GamePathInput } from './GamePathInput.tsx'

export function GameSettingsCard() {
  const { loaded, pending, state } = useDesktopStore()
  const busy = useDelayedLoading(pending || state.busy)
  return (
    <div className="flex flex-col gap-4 p-4" data-testid="game-settings-card">
      <GamePathInput disabled={!loaded} busy={busy} />
    </div>
  )
}
