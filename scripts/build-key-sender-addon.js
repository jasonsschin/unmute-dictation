const { execFileSync } = require('child_process')
const path = require('path')
const fs = require('fs')
const os = require('os')

const SOURCE = path.resolve(__dirname, '../native/macos/key-sender-addon.mm')
const OUTPUT_DIR = path.resolve(__dirname, '../resources/bin')
const OUTPUT_BINARY = path.join(OUTPUT_DIR, 'key-sender.node')

if (process.platform !== 'darwin') {
  console.log('[key-sender] Skipping compilation (not macOS)')
  process.exit(0)
}

if (!fs.existsSync(OUTPUT_DIR)) {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true })
}

function nodeIncludeDir() {
  const candidates = [
    path.resolve(path.dirname(process.execPath), '..', 'include', 'node'),
    '/opt/homebrew/include/node',
    '/usr/local/include/node',
    path.join(os.homedir(), '.nvm', 'versions', 'node', process.version, 'include', 'node'),
  ]
  const found = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'node_api.h')))
  if (!found) {
    throw new Error(`Could not find node_api.h. Checked: ${candidates.join(', ')}`)
  }
  return found
}

if (fs.existsSync(OUTPUT_BINARY)) {
  const sourceStat = fs.statSync(SOURCE)
  const binaryStat = fs.statSync(OUTPUT_BINARY)
  if (binaryStat.mtime > sourceStat.mtime) {
    console.log('[key-sender] Addon is up to date, skipping compilation')
    process.exit(0)
  }
}

console.log('[key-sender] Compiling native addon...')

try {
  execFileSync('clang++', [
    '-std=c++17',
    '-O2',
    '-bundle',
    '-undefined',
    'dynamic_lookup',
    '-DNAPI_VERSION=9',
    '-I',
    nodeIncludeDir(),
    SOURCE,
    '-o',
    OUTPUT_BINARY,
    '-framework',
    'AppKit',
    '-framework',
    'ApplicationServices',
    '-framework',
    'Carbon',
  ], { stdio: 'inherit' })
  fs.chmodSync(OUTPUT_BINARY, 0o755)
  console.log('[key-sender] Compilation successful:', OUTPUT_BINARY)
} catch (error) {
  console.error('[key-sender] Compilation failed:', error.message)
  console.error('[key-sender] Make sure Xcode Command Line Tools are installed: xcode-select --install')
  process.exit(1)
}
