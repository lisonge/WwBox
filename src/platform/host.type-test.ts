import type { Host } from './host.ts'

// Checked by tsc; never called or imported by the application.
export function checkHostTypes(host: Host) {
  host.zoomAdjust({ direction: 'in' })
  host.archiveDelete('uid:12345')
  host.settingsSave({ gamePath: '' })
  // @ts-expect-error game settings do not carry preference state
  host.settingsSave({ gamePath: '', language: 'en' })
  // @ts-expect-error invalid command
  host.unknownCommand()
  // @ts-expect-error required argument
  host.gameChannel()
  // @ts-expect-error invalid enum value
  host.zoomAdjust({ direction: 'larger' })
  // @ts-expect-error wrong field type
  host.gameChannel({ gamePath: 1 })
  // @ts-expect-error response type is generated from Rust
  const wrongResult: Promise<string> = host.zoomGet()
  void wrongResult
}
