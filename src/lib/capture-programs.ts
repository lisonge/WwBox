import i18n, { tr } from '#src/i18n/index.ts'
import type { CaptureProgram } from '#src/platform/generated/bindings.ts'

const programNames = {
  game: 'capture.gameClient',
  launcher: 'capture.launcher',
  wegame: 'desktop.wegame',
} satisfies Record<CaptureProgram, string>

export function formatCapturePrograms(programs: CaptureProgram[]) {
  return new Intl.ListFormat(i18n.language).format(
    programs.map((program) => tr(programNames[program])),
  )
}
