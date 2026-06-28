import fs from 'fs'
import path from 'path'

export interface VocabularyCorrection {
  from: string
  to: string
  enabled: boolean
}

export interface VocabularySettingsWatcher {
  close: () => void
}

interface VocabularyWatcherOptions {
  debounceMs?: number
  logger?: (message: string) => void
}

const WORD_CHAR_RE = /[A-Za-z0-9_]/

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function normalizePhrase(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

export function normalizeVocabularyCorrections(input: unknown): VocabularyCorrection[] {
  if (!Array.isArray(input)) return []

  const corrections: VocabularyCorrection[] = []
  for (const item of input) {
    if (!item || typeof item !== 'object') continue
    const raw = item as Record<string, unknown>
    if (typeof raw.from !== 'string' || typeof raw.to !== 'string') continue

    const from = normalizePhrase(raw.from)
    const to = normalizePhrase(raw.to)
    if (!from || !to) continue
    if (from.toLocaleLowerCase() === to.toLocaleLowerCase()) continue

    corrections.push({
      from,
      to,
      enabled: raw.enabled !== false,
    })
  }

  return corrections
}

export function readVocabularyCorrectionsFromSettings(settings: unknown): VocabularyCorrection[] {
  if (!settings || typeof settings !== 'object') return []
  return normalizeVocabularyCorrections((settings as Record<string, unknown>).vocabularyCorrections)
}

function buildCorrectionRegex(from: string): RegExp {
  const parts = normalizePhrase(from).split(' ').map(escapeRegex)
  const body = parts.join('\\s+')
  const first = from[0] || ''
  const last = from[from.length - 1] || ''
  const prefix = WORD_CHAR_RE.test(first) ? '(?<![A-Za-z0-9_])' : ''
  const suffix = WORD_CHAR_RE.test(last) ? '(?![A-Za-z0-9_])' : ''
  return new RegExp(`${prefix}${body}${suffix}`, 'gi')
}

export function applyVocabularyCorrections(text: string, entries: unknown): string {
  if (!text) return ''

  const corrections = normalizeVocabularyCorrections(entries)
    .filter((entry) => entry.enabled)
    .sort((a, b) => b.from.length - a.from.length)

  let output = text
  for (const entry of corrections) {
    output = output.replace(buildCorrectionRegex(entry.from), entry.to)
  }

  return output
}

export class VocabularyCorrectionStore {
  private entries: VocabularyCorrection[] = []

  set(entries: unknown): VocabularyCorrection[] {
    this.entries = normalizeVocabularyCorrections(entries)
    return this.get()
  }

  get(): VocabularyCorrection[] {
    return this.entries.map((entry) => ({ ...entry }))
  }

  apply(text: string): string {
    return applyVocabularyCorrections(text, this.entries)
  }
}

export function createVocabularySettingsWatcher(
  settingsPath: string,
  onCorrections: (entries: VocabularyCorrection[]) => void,
  options: VocabularyWatcherOptions = {},
): VocabularySettingsWatcher {
  const debounceMs = options.debounceMs ?? 250
  const logger = options.logger ?? ((message: string) => console.warn(message))
  const dir = path.dirname(settingsPath)
  const basename = path.basename(settingsPath)
  let timer: ReturnType<typeof setTimeout> | null = null

  const reload = () => {
    fs.readFile(settingsPath, 'utf8', (err, text) => {
      if (err) {
        if (err.code !== 'ENOENT') logger(`[vocabulary] Failed to read settings: ${err.message}`)
        return
      }

      try {
        const settings = JSON.parse(text)
        onCorrections(readVocabularyCorrectionsFromSettings(settings))
      } catch (parseErr) {
        const message = parseErr instanceof Error ? parseErr.message : String(parseErr)
        logger(`[vocabulary] Ignoring malformed settings during hot reload: ${message}`)
      }
    })
  }

  const scheduleReload = () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      reload()
    }, debounceMs)
  }

  let watcher: fs.FSWatcher | null = null
  try {
    watcher = fs.watch(dir, (_eventType, filename) => {
      if (filename && filename.toString() !== basename) return
      scheduleReload()
    })
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logger(`[vocabulary] Settings hot reload disabled: ${message}`)
  }

  return {
    close: () => {
      if (timer) clearTimeout(timer)
      watcher?.close()
    },
  }
}
