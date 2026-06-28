import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import { createRequire } from 'node:module'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const require = createRequire(import.meta.url)

function loadTsModule(relativePath, requireOverrides = {}) {
  const filePath = path.resolve(relativePath)
  const source = fs.readFileSync(filePath, 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      esModuleInterop: true,
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  })

  const module = { exports: {} }
  const testRequire = (specifier) => {
    if (Object.prototype.hasOwnProperty.call(requireOverrides, specifier)) {
      return requireOverrides[specifier]
    }
    return require(specifier)
  }

  vm.runInNewContext(outputText, {
    exports: module.exports,
    module,
    require: testRequire,
    console,
    setTimeout,
    clearTimeout,
  }, { filename: filePath })
  return module.exports
}

function waitFor(predicate, timeoutMs = 1000) {
  const startedAt = Date.now()
  return new Promise((resolve, reject) => {
    const tick = () => {
      if (predicate()) {
        resolve()
        return
      }
      if (Date.now() - startedAt > timeoutMs) {
        reject(new Error('Timed out waiting for condition'))
        return
      }
      setTimeout(tick, 20)
    }
    tick()
  })
}

const vocabulary = loadTsModule('electron/vocabulary.ts')
const transcriptPostProcessing = loadTsModule('electron/transcriptPostProcessing.ts', {
  './vocabulary': vocabulary,
})

test('replaces a single misheard phrase case-insensitively', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('Open coat x please', [
      { from: 'coat x', to: 'Codex', enabled: true },
    ]),
    'Open Codex please'
  )
})

test('does not replace inside larger words', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('The raincoat xylophone stays untouched', [
      { from: 'coat x', to: 'Codex', enabled: true },
    ]),
    'The raincoat xylophone stays untouched'
  )
})

test('applies longest correction before shorter overlapping correction', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('Use open AI codex today', [
      { from: 'open AI', to: 'OpenAI', enabled: true },
      { from: 'open AI codex', to: 'OpenAI Codex', enabled: true },
    ]),
    'Use OpenAI Codex today'
  )
})

test('preserves punctuation around corrected phrases', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('Start coat x.', [
      { from: 'coat x', to: 'Codex', enabled: true },
    ]),
    'Start Codex.'
  )
})

test('ignores disabled and invalid entries', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('coat x and mute dictation', [
      { from: 'coat x', to: 'Codex', enabled: false },
      { from: '', to: 'Blank', enabled: true },
      { from: 'same', to: 'same', enabled: true },
      { from: 'mute dictation', to: 'Unmute Dictation', enabled: true },
    ]),
    'coat x and Unmute Dictation'
  )
})

test('applies multiple corrections in one transcript', () => {
  assert.equal(
    vocabulary.applyVocabularyCorrections('coat x in mute dictation', [
      { from: 'coat x', to: 'Codex', enabled: true },
      { from: 'mute dictation', to: 'Unmute Dictation', enabled: true },
    ]),
    'Codex in Unmute Dictation'
  )
})

test('in-memory store updates corrections without restart', () => {
  const store = new vocabulary.VocabularyCorrectionStore()
  store.set([{ from: 'coat x', to: 'Codex', enabled: true }])
  assert.equal(store.apply('coat x'), 'Codex')

  store.set([{ from: 'mute dictation', to: 'Unmute Dictation', enabled: true }])
  assert.equal(store.apply('coat x in mute dictation'), 'coat x in Unmute Dictation')
})

test('cleanTranscript plus vocabulary correction yields final dictation output', () => {
  assert.equal(
    transcriptPostProcessing.cleanAndCorrectTranscript('  coat x   thank you. ', [
      { from: 'coat x', to: 'Codex', enabled: true },
    ]),
    'Codex'
  )
})

test('chunk stitching followed by correction works across cleaned chunks', () => {
  const stitched = transcriptPostProcessing.stitchChunks(['Open coat', 'x now', '[BLANK_AUDIO]'])
  assert.equal(stitched, 'Open coat x now')
  assert.equal(
    vocabulary.applyVocabularyCorrections(stitched, [
      { from: 'coat x', to: 'Codex', enabled: true },
    ]),
    'Open Codex now'
  )
})

test('settings watcher hot reloads valid vocabulary and ignores malformed JSON', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unmute-vocab-'))
  const settingsPath = path.join(dir, 'settings.json')
  const updates = []
  const warnings = []
  const watcher = vocabulary.createVocabularySettingsWatcher(settingsPath, (entries) => {
    updates.push(entries)
  }, {
    debounceMs: 20,
    logger: (message) => warnings.push(message),
  })

  t.after(() => {
    watcher.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })

  fs.writeFileSync(settingsPath, JSON.stringify({
    vocabularyCorrections: [{ from: 'coat x', to: 'Codex', enabled: true }],
  }))
  await waitFor(() => updates.length === 1)
  assert.deepEqual(JSON.parse(JSON.stringify(updates.at(-1))), [{ from: 'coat x', to: 'Codex', enabled: true }])

  fs.writeFileSync(settingsPath, '{ malformed')
  await delay(120)
  assert.equal(updates.length, 1)
  assert.equal(warnings.some((message) => message.includes('malformed settings')), true)

  fs.writeFileSync(settingsPath, JSON.stringify({
    vocabularyCorrections: [{ from: 'mute dictation', to: 'Unmute Dictation', enabled: true }],
  }))
  await waitFor(() => updates.length === 2)
  assert.deepEqual(JSON.parse(JSON.stringify(updates.at(-1))), [{ from: 'mute dictation', to: 'Unmute Dictation', enabled: true }])
})

test('pipelineTransform passes corrected transcript and instruction into transform messages', async () => {
  let captured = null
  const api = loadTsModule('electron/api.ts', {
    './vocabulary': vocabulary,
    './groq': {
      NoApiKeyError: class NoApiKeyError extends Error {},
      groqTranscribe: async () => '',
      groqChat: async (messages) => {
        captured = messages
        return 'formatted output'
      },
    },
    './prompts': {
      assembleTransformMessages: (_flowType, content, context, instruction) => ({
        messages: [
          {
            role: 'user',
            content: `content=${content || ''}; context=${context || ''}; instruction=${instruction || ''}`,
          },
        ],
        temperature: 0,
      }),
    },
    './config': {
      CHUNKING: {},
      JUNK_DETECTION: { max_length: 2, pattern: '^[.\\s,!?;:]*$' },
      REQUEST_TIMEOUT_MS: 15_000,
      STT_CLOUD_TIMEOUT_MS: 8_000,
    },
    './localLLM': { localLLMManager: { chat: async () => '' } },
    './whisper': { whisperManager: { isAvailable: () => false, transcribe: async () => '' } },
    './keyStore': { hasApiKey: () => true },
  })

  const result = await api.pipelineTransform(
    'coat x can format this',
    null,
    'transform',
    {
      instruction: 'clean mute dictation',
      vocabularyCorrections: [
        { from: 'coat x', to: 'Codex', enabled: true },
        { from: 'mute dictation', to: 'Unmute Dictation', enabled: true },
      ],
    }
  )

  assert.equal(result.output, 'formatted output')
  assert.equal(captured[0].content, 'content=Codex can format this; context=; instruction=clean Unmute Dictation')
})
