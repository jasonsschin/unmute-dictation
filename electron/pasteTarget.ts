import { execFile, execFileSync } from 'child_process'
import { appendRuntimeLog } from './runtimeLog'
import { getNativeKeySender } from './nativeKeySender'

export interface PasteTarget {
  bundleId: string
  name: string
  pid: number | null
}

function escapeAppleScriptString(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

export function buildActivatePasteTargetScript(target: PasteTarget): string {
  return `tell application id "${escapeAppleScriptString(target.bundleId)}" to activate`
}

export function buildActivateAndKeyCodeScript(target: PasteTarget, keyCode: number, modifier: string): string {
  const bundleId = escapeAppleScriptString(target.bundleId)
  const pid = target.pid ?? -1
  return [
    `set targetBundleId to "${bundleId}"`,
    `set targetPid to ${pid}`,
    `try`,
    `tell application id "${bundleId}" to activate`,
    `end try`,
    'tell application "System Events"',
    'try',
    'set targetProcess to first application process whose unix id is targetPid',
    'on error',
    'set targetProcess to first application process whose bundle identifier is targetBundleId',
    'end try',
    'try',
    'set frontmost of targetProcess to true',
    'end try',
    'try',
    'perform action "AXRaise" of window 1 of targetProcess',
    'end try',
    'repeat 20 times',
    'try',
    'if frontmost of targetProcess is true then exit repeat',
    'end try',
    'delay 0.05',
    'end repeat',
    'delay 0.1',
    `key code ${keyCode} using {${modifier} down}`,
    'end tell'
  ].join('\n')
}

export function buildAutomationWarmupScript(): string {
  return 'tell application "System Events" to count application processes'
}

export function warmPasteAutomation(): Promise<void> {
  if (process.platform !== 'darwin') return Promise.resolve()

  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', buildAutomationWarmupScript()], { timeout: 30_000 }, (err) => {
      if (err) {
        console.warn('[paste-target] System Events preflight failed:', err.message)
        appendRuntimeLog('paste-target', 'System Events preflight failed', err.message)
      } else {
        console.log('[paste-target] System Events preflight complete')
        appendRuntimeLog('paste-target', 'System Events preflight complete')
      }
      resolve()
    })
  })
}

export function getFrontmostPasteTarget(): PasteTarget | null {
  if (process.platform !== 'darwin') return null

  const nativeSender = getNativeKeySender()
  if (nativeSender) {
    try {
      const target = nativeSender.frontmostApplication()
      if (target?.bundleId) {
        appendRuntimeLog('paste-target', 'captured frontmost app via native sender', target)
        return target
      }
      appendRuntimeLog('paste-target', 'native frontmost app returned null')
    } catch (err) {
      appendRuntimeLog('paste-target', 'native frontmost app capture failed', err instanceof Error ? err.message : err)
    }
  }

  const script = [
    'tell application "System Events"',
    'set frontApp to first application process whose frontmost is true',
    'set frontBundleId to bundle identifier of frontApp',
    'set frontName to name of frontApp',
    'set frontPid to unix id of frontApp',
    'return frontBundleId & linefeed & frontName & linefeed & frontPid',
    'end tell'
  ].join('\n')

  try {
    const output = execFileSync('/usr/bin/osascript', ['-e', script], {
      encoding: 'utf8',
      timeout: 750
    }).trim()
    const [bundleId, name = bundleId, pidText] = output.split(/\r?\n/)
    if (!bundleId) return null
    const pid = pidText ? Number(pidText) : null
    const target = {
      bundleId,
      name,
      pid: Number.isFinite(pid) ? pid : null
    }
    appendRuntimeLog('paste-target', 'captured frontmost app', target)
    return target
  } catch (err) {
    console.warn('[paste-target] Failed to capture frontmost app:', err instanceof Error ? err.message : err)
    appendRuntimeLog('paste-target', 'failed to capture frontmost app', err instanceof Error ? err.message : err)
    return null
  }
}

export function activatePasteTarget(target: PasteTarget | null | undefined): Promise<void> {
  if (process.platform !== 'darwin' || !target?.bundleId) {
    return Promise.resolve()
  }

  const script = buildActivatePasteTargetScript(target)
  return new Promise((resolve) => {
    execFile('/usr/bin/osascript', ['-e', script], (err) => {
      if (err) {
        console.warn('[paste-target] Failed to activate target app:', target.name, err.message)
        appendRuntimeLog('paste-target', 'failed to activate target app', { target, error: err.message })
      } else {
        console.log('[paste-target] Activated target app:', target.name, target.bundleId)
        appendRuntimeLog('paste-target', 'activated target app', target)
      }
      resolve()
    })
  })
}
