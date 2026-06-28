import { app } from 'electron'
import fs from 'fs'
import path from 'path'

function runtimeLogPath(): string | null {
  if (!app.isReady()) return null
  return path.join(app.getPath('userData'), 'unmute-runtime.log')
}

function serializeDetails(details: unknown): string {
  if (details == null) return ''
  if (details instanceof Error) return details.stack || details.message
  if (typeof details === 'string') return details
  try {
    return JSON.stringify(details)
  } catch {
    return String(details)
  }
}

export function appendRuntimeLog(source: string, message: string, details?: unknown): void {
  try {
    const file = runtimeLogPath()
    if (!file) return
    const extra = details == null ? '' : ` ${serializeDetails(details)}`
    fs.appendFileSync(file, `[${new Date().toISOString()}] [${source}] ${message}${extra}\n`)
  } catch {
    // Logging must never interfere with dictation or paste.
  }
}
