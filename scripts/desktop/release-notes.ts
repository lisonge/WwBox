import { glob, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appLanguages } from '#src/i18n/resources.ts'

export function parseReleaseNotes(value: unknown): string | Record<string, string> {
  if (typeof value === 'string' && value.trim()) return value
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error('Release notes must be a string or a language map')
  const notes = value as Record<string, unknown>
  if (typeof notes.en !== 'string' || !notes.en.trim())
    throw new Error('Localized release notes require English fallback text')
  for (const [language, text] of Object.entries(notes)) {
    if (
      !appLanguages.some((supported) => supported === language) ||
      typeof text !== 'string' ||
      !text.trim()
    )
      throw new Error(`Invalid release notes for language: ${language}`)
  }
  return notes as Record<string, string>
}

async function readLocalizedNotes(file: string) {
  const notes = parseReleaseNotes(JSON.parse(await readFile(file, 'utf8')))
  if (typeof notes === 'string' || appLanguages.some((language) => !notes[language]?.trim()))
    throw new Error(
      `Native releases require release notes in all ten application languages: ${file}`,
    )
  return notes
}

export async function loadReleaseNotes(
  root: string,
  tag: string,
  version: string,
  env = process.env,
) {
  const directory = join(root, 'release-notes')
  const notes = await readLocalizedNotes(env.RELEASE_NOTES_FILE ?? join(directory, `${tag}.json`))
  const history: Record<string, Record<string, string>> = {}
  for await (const file of glob('v*.json', { cwd: directory })) {
    const previous = /^v(\d+\.\d+\.\d+)\.json$/.exec(file)?.[1]
    if (!previous || previous.localeCompare(version, 'en', { numeric: true }) >= 0) continue
    history[previous] = await readLocalizedNotes(join(directory, file))
  }
  return { notes, history }
}
