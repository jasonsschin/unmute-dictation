const { execFileSync } = require('child_process')
const path = require('path')
const fs = require('fs')

const ROOT = path.resolve(__dirname, '..')
const OUTPUT = path.join(ROOT, 'resources')
const systemLibrary = (name) => name.startsWith('/usr/lib/') || name.startsWith('/System/Library/')
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' }).trim()

function inspect(file) {
  const id = run('/usr/bin/otool', ['-D', file]).split('\n').slice(1).map(s => s.trim())[0]
  const dependencies = run('/usr/bin/otool', ['-L', file]).split('\n').slice(1)
    .map(line => line.trim().split(' (compatibility version')[0])
    .filter(name => name && name !== id && !systemLibrary(name))
  const commands = run('/usr/bin/otool', ['-l', file])
  const rpaths = [...commands.matchAll(/cmd LC_RPATH\s+cmdsize \d+\s+path (.*?) \(offset/g)].map(match => match[1])
  return { id, dependencies, rpaths }
}

function packageWhisper(prefix) {
  const binaries = ['whisper-cli', 'whisper-server']
  const executableDir = path.join(prefix, 'bin')
  const executableRpaths = binaries.flatMap(name => inspect(path.join(executableDir, name)).rpaths
    .map(p => p.replace('@loader_path', executableDir).replace('@executable_path', executableDir)))
  const files = new Map()
  const backendDirs = new Set()

  function resolveDependency(name, owner, rpaths) {
    const expand = p => p.replace('@loader_path', path.dirname(owner)).replace('@executable_path', executableDir)
    const candidates = name.startsWith('@rpath/')
      ? [...rpaths.map(expand), ...executableRpaths, path.join(prefix, 'lib'), path.dirname(owner)]
        .map(dir => path.join(dir, name.slice('@rpath/'.length)))
      : [expand(name)]
    const resolved = candidates.find(candidate => path.isAbsolute(candidate) && fs.existsSync(candidate))
    if (!resolved) throw new Error(`Missing dependency ${name} required by ${owner}`)
    return resolved
  }

  // Follow the actual load commands, including dependencies in other formulae.
  function collect(source, relative) {
    const realSource = fs.realpathSync(source)
    const existing = files.get(relative)
    if (existing) {
      if (existing.source !== realSource) throw new Error(`Conflicting libraries for ${relative}`)
      return
    }
    const info = inspect(realSource)
    const entry = { source: realSource, relative, ...info, changes: [] }
    files.set(relative, entry) // Register before recursion: dylibs may contain cycles.
    if (/^libggml(?:[.-])/.test(path.basename(source))) {
      const libexec = path.resolve(path.dirname(realSource), '../libexec')
      if (fs.existsSync(libexec)) backendDirs.add(libexec)
    }
    for (const name of info.dependencies) {
      const dependency = resolveDependency(name, realSource, info.rpaths)
      const target = path.join('lib', path.basename(dependency))
      collect(dependency, target)
      const portable = '@loader_path/' + path.relative(path.dirname(relative), target).split(path.sep).join('/')
      entry.changes.push(['-change', name, portable])
    }
  }

  for (const name of binaries) collect(path.join(executableDir, name), path.join('bin', name))
  // Recent GGML releases dlopen backends rather than linking them. The executable
  // directory is a supported discovery location, independent of Homebrew.
  for (const dir of backendDirs) {
    for (const name of fs.readdirSync(dir).sort()) {
      if (/^libggml-.*\.(so|dylib)$/.test(name)) collect(path.join(dir, name), path.join('bin', name))
    }
  }

  // Stage and validate everything before replacing an existing package.
  const buildDir = path.join(ROOT, '.whisper-build')
  fs.mkdirSync(buildDir, { recursive: true })
  const staging = fs.mkdtempSync(path.join(buildDir, 'package-'))
  for (const entry of files.values()) {
    const dest = path.join(staging, entry.relative)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.copyFileSync(entry.source, dest)
    fs.chmodSync(dest, 0o755)
    run('/usr/bin/codesign', ['--remove-signature', dest])
    const edits = entry.changes.flat()
    if (entry.id) edits.push('-id', '@rpath/' + path.basename(entry.relative))
    for (const rpath of entry.rpaths) edits.push('-delete_rpath', rpath)
    if (edits.length) run('/usr/bin/install_name_tool', [...edits, dest])
    run('/usr/bin/codesign', ['--force', '--sign', '-', dest])
    run('/usr/bin/codesign', ['--verify', '--strict', dest])
    const check = inspect(dest)
    if (check.dependencies.some(name => !name.startsWith('@loader_path/')) || check.rpaths.length) {
      throw new Error(`Non-portable load commands remain in ${dest}`)
    }
    for (const dependency of check.dependencies) {
      const resolved = path.resolve(path.dirname(dest), dependency.slice('@loader_path/'.length))
      if (!files.has(path.relative(staging, resolved))) throw new Error(`Unbundled dependency ${dependency} in ${dest}`)
    }
  }
  const env = { ...process.env }
  for (const name of Object.keys(env)) {
    if (name.startsWith('DYLD_') || name === 'GGML_BACKEND_PATH') delete env[name]
  }
  for (const name of binaries) {
    execFileSync(path.join(staging, 'bin', name), ['--help'], { env, stdio: 'pipe', timeout: 10000 })
  }
  // Keep the licences from each supplying Homebrew formula with the binaries.
  const licences = new Map()
  for (const entry of files.values()) {
    let dir = path.dirname(entry.source)
    while (dir !== path.dirname(dir)) {
      if (fs.existsSync(path.join(dir, 'INSTALL_RECEIPT.json'))) {
        for (const name of ['LICENSE', 'LICENSE.TXT', 'COPYING', 'NOTICE']) {
          const source = path.join(dir, name)
          if (fs.existsSync(source)) licences.set(path.basename(path.dirname(dir)) + '-' + name, source)
        }
        break
      }
      dir = path.dirname(dir)
    }
  }
  for (const [name, source] of licences) {
    const dest = path.join(staging, name)
    fs.copyFileSync(source, dest)
    fs.chmodSync(dest, 0o644)
  }
  for (const entry of files.values()) {
    const dest = path.join(OUTPUT, entry.relative)
    fs.mkdirSync(path.dirname(dest), { recursive: true })
    fs.renameSync(path.join(staging, entry.relative), dest)
    console.log('[whisper] Packaged:', entry.relative)
  }
  const licenceDir = path.join(OUTPUT, 'lib', 'whisper-licences')
  fs.mkdirSync(licenceDir, { recursive: true })
  for (const name of licences.keys()) fs.renameSync(path.join(staging, name), path.join(licenceDir, name))
  console.log(`[whisper] Packaged and signed ${files.size} portable native files`)
}

if (process.platform !== 'darwin') {
  console.log('[whisper] Skipping (not macOS)')
} else {
  try {
    const prefix = run('brew', ['--prefix', 'whisper-cpp'])
    packageWhisper(prefix)
  } catch (err) {
    console.error('[whisper] Packaging failed:', err.message)
    console.error('[whisper] Requires an installed Homebrew whisper-cpp and Xcode Command Line Tools. No packages were installed.')
    process.exitCode = 1
  }
}
