import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function loadClipboard({ sender, initialClipboard = 'original clipboard' }) {
  const filePath = path.resolve('electron/clipboard.ts')
  const source = fs.readFileSync(filePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022
    }
  })

  let clipboardText = initialClipboard
  const runtimeLog = []

  const module = { exports: {} }
  const testRequire = (specifier) => {
    if (specifier === 'electron') {
      return {
        clipboard: {
          readText: () => clipboardText,
          writeText: (value) => {
            clipboardText = value
          }
        }
      }
    }
    if (specifier === './nativeKeySender') {
      return { getNativeKeySender: () => sender }
    }
    if (specifier === './runtimeLog') {
      return { appendRuntimeLog: (...args) => runtimeLog.push(args) }
    }
    return require(specifier)
  }

  vm.runInNewContext(outputText, {
    exports: module.exports,
    module,
    require: testRequire,
    console,
    process,
    setTimeout,
    clearTimeout,
  }, { filename: filePath })

  return {
    api: module.exports,
    getClipboardText: () => clipboardText,
    runtimeLog,
  }
}

test('captureSelectedText does not synthesize Cmd+C when native sender is not trusted', async () => {
  const calls = []
  const sender = {
    isTrusted: (prompt = false) => {
      calls.push(['isTrusted', prompt])
      return false
    },
    activateApplication: () => {
      calls.push(['activateApplication'])
      throw new Error('should not activate')
    },
    postCommandKeyCode: () => {
      calls.push(['postCommandKeyCode'])
      throw new Error('should not post')
    },
  }

  const { api, getClipboardText, runtimeLog } = loadClipboard({ sender })
  const selected = await api.captureSelectedText(false)

  assert.equal(selected, null)
  assert.equal(getClipboardText(), 'original clipboard')
  assert.deepEqual(calls, [])
  assert.equal(
    runtimeLog.some(([source, message]) => source === 'clipboard' && String(message).includes('synthetic Cmd+C capture disabled')),
    true
  )
  assert.equal(
    runtimeLog.some(([source, message]) => source === 'clipboard' && String(message).includes('using keyListener fallback')),
    false
  )
  assert.equal(
    runtimeLog.some(([source, message]) => source === 'clipboard' && String(message).includes('using osascript')),
    false
  )
})

test('injectOutput keeps text on clipboard when native sender is not trusted', async () => {
  const calls = []
  const sender = {
    isTrusted: (prompt = false) => {
      calls.push(['isTrusted', prompt])
      return false
    },
    activateApplication: () => {
      calls.push(['activateApplication'])
      throw new Error('should not activate')
    },
    postCommandKeyCode: () => {
      calls.push(['postCommandKeyCode'])
      throw new Error('should not post')
    },
  }

  const { api, getClipboardText, runtimeLog } = loadClipboard({ sender })
  await api.injectOutput('dictated text')

  assert.equal(getClipboardText(), 'dictated text')
  assert.deepEqual(calls, [
    ['isTrusted', false],
    ['isTrusted', true],
  ])
  assert.equal(
    runtimeLog.some(([source, message]) => source === 'clipboard' && String(message).includes('auto-paste failed')),
    true
  )
  assert.equal(
    runtimeLog.some(([source, message]) => source === 'clipboard' && String(message).includes('using keyListener fallback')),
    false
  )
})
