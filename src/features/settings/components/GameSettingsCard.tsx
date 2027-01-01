import { useDelayedLoading } from '#src/components/ui/useDelayedLoading.ts'
import { useDesktopStore } from '#src/stores/desktop.ts'
import { GamePathInput } from './GamePathInput.tsx'

export function GameSettingsCard() {
  const { loaded, pending, state } = useDesktopStore()
  const busy = useDelayedLoading(pending || state.busy)
  return (
    <div className="p-4" data-testid="game-settings-card">
      <GamePathInput disabled={!loaded} busy={busy} />
    </div>
  )
}
