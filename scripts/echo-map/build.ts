import { execFileSync } from 'node:child_process'
import './validate-data.ts'

execFileSync(
  'cargo',
  [
    'build',
    '--manifest-path',
    'crates/route-planner/Cargo.toml',
    '--release',
    '--target',
    'wasm32-unknown-unknown',
  ],
  { stdio: 'inherit' },
)
