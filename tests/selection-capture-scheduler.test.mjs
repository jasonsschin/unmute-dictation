import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function loadSelectionCaptureScheduler() {
  const filePath = path.resolve('electron/selectionCaptureScheduler.ts')
  const source = fs.readFileSync(filePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022
    }
  })

  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    exports: module.exports,
    module,
    require,
    console,
    setTimeout,
    clearTimeout
  }, { filename: filePath })
  return module.exports
}

class FakeTimers {
  now = 0
  nextId = 1
  timers = new Map()

  setTimeout(callback, delayMs) {
    const id = this.nextId++
    this.timers.set(id, { callback, dueAt: this.now + delayMs })
    return id
  }

  clearTimeout(id) {
    this.timers.delete(id)
  }

  advanceBy(ms) {
    const target = this.now + ms

    while (true) {
      let nextId = null
      let nextDueAt = Infinity

      for (const [id, timer] of this.timers) {
        if (timer.dueAt <= target && timer.dueAt < nextDueAt) {
          nextId = id
          nextDueAt = timer.dueAt
        }
      }

      if (nextId === null) break

      const timer = this.timers.get(nextId)
      this.timers.delete(nextId)
      this.now = timer.dueAt
      timer.callback()
    }

    this.now = target
  }
}

const {
  SelectionCaptureScheduler,
  SELECTION_CAPTURE_DELAY_MS
} = loadSelectionCaptureScheduler()

test('does not capture selected text before the short-press window has elapsed', () => {
  const timers = new FakeTimers()
  const captures = []
  let currentSessionId = 'session-1'

  const scheduler = new SelectionCaptureScheduler(
    (mode, sessionId) => captures.push({ mode, sessionId }),
    () => currentSessionId,
    () => true,
    timers
  )

  scheduler.schedule('session-1', 'dictation')
  timers.advanceBy(SELECTION_CAPTURE_DELAY_MS - 1)

  assert.deepEqual(captures, [])
  assert.equal(scheduler.hasPending('session-1'), true)
})

test('cancels pending capture when a push-to-talk press stops too quickly', () => {
  const timers = new FakeTimers()
  const captures = []
  let currentSessionId = 'short-press-session'

  const scheduler = new SelectionCaptureScheduler(
    (mode, sessionId) => captures.push({ mode, sessionId }),
    () => currentSessionId,
    () => true,
    timers
  )

  scheduler.schedule('short-press-session', 'dictation')
  timers.advanceBy(200)
  scheduler.cancel('short-press-session')
  timers.advanceBy(SELECTION_CAPTURE_DELAY_MS)

  assert.deepEqual(captures, [])
  assert.equal(scheduler.hasPending(), false)
})

test('runs capture once when the same session is still eligible after the delay', () => {
  const timers = new FakeTimers()
  const captures = []
  let currentSessionId = 'session-1'

  const scheduler = new SelectionCaptureScheduler(
    (mode, sessionId) => captures.push({ mode, sessionId }),
    () => currentSessionId,
    () => true,
    timers
  )

  scheduler.schedule('session-1', 'instruction')
  timers.advanceBy(SELECTION_CAPTURE_DELAY_MS)

  assert.deepEqual(captures, [{ mode: 'instruction', sessionId: 'session-1' }])
  assert.equal(scheduler.hasPending(), false)
})

test('drops stale capture when the active session has changed', () => {
  const timers = new FakeTimers()
  const captures = []
  let currentSessionId = 'session-2'

  const scheduler = new SelectionCaptureScheduler(
    (mode, sessionId) => captures.push({ mode, sessionId }),
    () => currentSessionId,
    () => true,
    timers
  )

  scheduler.schedule('session-1', 'dictation')
  timers.advanceBy(SELECTION_CAPTURE_DELAY_MS)

  assert.deepEqual(captures, [])
})

test('drops capture when the session is no longer eligible', () => {
  const timers = new FakeTimers()
  const captures = []
  let currentSessionId = 'session-1'
  let captureAllowed = false

  const scheduler = new SelectionCaptureScheduler(
    (mode, sessionId) => captures.push({ mode, sessionId }),
    () => currentSessionId,
    () => captureAllowed,
    timers
  )

  scheduler.schedule('session-1', 'dictation')
  timers.advanceBy(SELECTION_CAPTURE_DELAY_MS)

  assert.deepEqual(captures, [])
})
