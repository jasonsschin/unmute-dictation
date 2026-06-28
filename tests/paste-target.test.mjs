import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function loadPasteTarget() {
  const filePath = path.resolve('electron/pasteTarget.ts')
  const source = fs.readFileSync(filePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022
    }
  })

  const module = { exports: {} }
  const testRequire = (specifier) => {
    if (specifier === './runtimeLog') {
      return { appendRuntimeLog: () => undefined }
    }
    if (specifier === './nativeKeySender') {
      return { getNativeKeySender: () => null }
    }
    return require(specifier)
  }
  vm.runInNewContext(outputText, {
    exports: module.exports,
    module,
    require: testRequire,
    console,
    process
  }, { filename: filePath })
  return module.exports
}

const {
  buildActivateAndKeyCodeScript,
  buildActivatePasteTargetScript,
  buildAutomationWarmupScript
} = loadPasteTarget()

test('builds an AppleScript activation command for a bundle id', () => {
  const script = buildActivatePasteTargetScript({
    bundleId: 'com.apple.TextEdit',
    name: 'TextEdit',
    pid: 123
  })

  assert.equal(script, 'tell application id "com.apple.TextEdit" to activate')
})

test('escapes bundle ids before embedding them in AppleScript strings', () => {
  const script = buildActivatePasteTargetScript({
    bundleId: 'com.example."quoted"\\id',
    name: 'Quoted',
    pid: 123
  })

  assert.equal(script, 'tell application id "com.example.\\"quoted\\"\\\\id" to activate')
})

test('builds a target-aware key code script that waits for the app to be frontmost', () => {
  const script = buildActivateAndKeyCodeScript({
    bundleId: 'com.apple.TextEdit',
    name: 'TextEdit',
    pid: 123
  }, 9, 'command')

  assert.match(script, /tell application id "com\.apple\.TextEdit" to activate/)
  assert.match(script, /set targetPid to 123/)
  assert.match(script, /unix id is targetPid/)
  assert.match(script, /repeat 20 times/)
  assert.match(script, /frontmost of targetProcess is true/)
  assert.match(script, /key code 9 using \{command down\}/)
})

test('builds a harmless System Events warmup script', () => {
  assert.equal(
    buildAutomationWarmupScript(),
    'tell application "System Events" to count application processes'
  )
})
