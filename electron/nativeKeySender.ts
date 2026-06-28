import { app } from 'electron'
import { existsSync } from 'fs'
import path from 'path'
import { appendRuntimeLog } from './runtimeLog'

export interface NativePasteTarget {
  bundleId: string
  name: string
  pid: number | null
}

export interface NativeKeySender {
  isTrusted(prompt?: boolean): boolean
  frontmostApplication(): NativePasteTarget | null
  activateApplication(bundleId: string, pid?: number | null): boolean
  postCommandKeyCode(keyCode: number): boolean
}

export function getBundledBinPath(name: string): string | null {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', name),
    path.join(app.getAppPath(), 'resources', 'bin', name),
    path.join(__dirname, '..', '..', 'resources', 'bin', name),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

let nativeKeySender: NativeKeySender | null | undefined

export function getNativeKeySender(): NativeKeySender | null {
  if (nativeKeySender !== undefined) return nativeKeySender

  const addonPath = getBundledBinPath('key-sender.node')
  if (!addonPath) {
    nativeKeySender = null
    appendRuntimeLog('native-key-sender', 'addon not found')
    return nativeKeySender
  }

  try {
    nativeKeySender = require(addonPath) as NativeKeySender
    appendRuntimeLog('native-key-sender', 'addon loaded', addonPath)
  } catch (err) {
    nativeKeySender = null
    appendRuntimeLog('native-key-sender', 'addon failed to load', err instanceof Error ? err.message : err)
  }

  return nativeKeySender
}
