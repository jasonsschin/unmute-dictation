import { clipboard } from 'electron'
import { type PasteTarget } from './pasteTarget'
import { appendRuntimeLog } from './runtimeLog'
import { getNativeKeySender } from './nativeKeySender'

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Simulate a keyboard shortcut through the app-owned native addon only.
 * Copy/paste fallbacks that spawn helpers or osascript can be blocked by TCC
 * or silently lose the Command modifier, which is how a raw "c" can leak into
 * the target app. If the native path is not trusted, fail closed instead.
 */
async function simulateKeyCombo(key: string, modifier: string, targetApp?: PasteTarget | null): Promise<void> {
  if (process.platform !== 'darwin') {
    return Promise.reject(new Error('Key simulation not implemented for this platform'))
  }
  if (modifier !== 'command') {
    throw new Error(`Unsupported modifier: ${modifier}`)
  }
  await simulateViaNativeKeySender(key, targetApp)
}

async function simulateViaNativeKeySender(key: string, targetApp?: PasteTarget | null): Promise<void> {
  const keyCode = key === 'c' ? 8 : (key === 'v' ? 9 : null)
  if (keyCode == null) throw new Error(`Unsupported native key: ${key}`)

  const sender = getNativeKeySender()
  if (!sender) throw new Error('native key sender unavailable')

  if (!sender.isTrusted(false)) {
    sender.isTrusted(true)
    throw new Error('Accessibility is not trusted for unmute')
  }

  if (targetApp?.bundleId) {
    const activated = sender.activateApplication(targetApp.bundleId, targetApp.pid)
    appendRuntimeLog('clipboard', `native activation for ${key}`, { activated, targetApp })
    await sleep(150)
  }

  const posted = sender.postCommandKeyCode(keyCode)
  if (!posted) throw new Error(`native key sender did not post ${key}`)

  appendRuntimeLog('clipboard', `native key sender posted ${key}`, targetApp || null)
  await sleep(80)
}

/**
 * Try to capture selected text from the active application.
 *
 * Strategy:
 * 1. Never synthesize Cmd+C. Some targets can receive that as raw "c" even
 *    when Accessibility is trusted.
 * 2. Optionally use existing clipboard text as context when explicitly
 *    requested.
 *
 * @param useClipboardFallback If true, reads current clipboard text as context.
 */
export async function captureSelectedText(useClipboardFallback: boolean = false, targetApp?: PasteTarget | null): Promise<string | null> {
  try {
    // Save current clipboard content
    const savedClipboard = clipboard.readText()
    console.log('[clipboard] Current clipboard length:', savedClipboard.length)

    appendRuntimeLog('clipboard', 'synthetic Cmd+C capture disabled', { targetApp: targetApp || null })

    if (useClipboardFallback && savedClipboard && savedClipboard.trim() !== '') {
      console.log('[clipboard] Using clipboard contents as context (fallback), length:', savedClipboard.length)
      console.log('[clipboard] Clipboard preview:', JSON.stringify(savedClipboard.substring(0, 100)))
      return savedClipboard
    }

    return null
  } catch (err) {
    console.error('[clipboard] Failed to capture selected text:', err)
    return null
  }
}

export async function injectOutput(text: string, targetApp?: PasteTarget | null): Promise<void> {
  // Always copy to clipboard first
  clipboard.writeText(text)
  console.log('[clipboard] Output copied to clipboard, length:', text.length)
  appendRuntimeLog('clipboard', 'output copied to clipboard before paste', {
    length: text.length,
    targetApp: targetApp || null
  })

  // Try to simulate Cmd+V to auto-paste
  try {
    await simulateKeyCombo('v', 'command', targetApp)
    console.log('[clipboard] Auto-paste via Cmd+V succeeded')
    appendRuntimeLog('clipboard', 'auto-paste command completed', targetApp || null)
  } catch (err) {
    // Auto-paste failed — text is in clipboard, user can paste manually
    console.error('[clipboard] Auto-paste FAILED:', err instanceof Error ? err.message : err)
    console.log('[clipboard] Text is in clipboard, user can Cmd+V manually')
    appendRuntimeLog('clipboard', 'auto-paste failed', err instanceof Error ? err.message : err)
  }
}

export function copyToClipboard(text: string): void {
  clipboard.writeText(text)
  console.log('[clipboard] Text copied to clipboard, length:', text.length)
}
