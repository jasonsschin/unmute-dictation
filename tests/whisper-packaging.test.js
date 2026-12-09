const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { execFileSync, spawnSync } = require('node:child_process')

const script = path.resolve(__dirname, '../scripts/download-whisper.js')
const run = (command, args) => execFileSync(command, args, { encoding: 'utf8', stdio: 'pipe' })

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whisper packaging '))
  const vendor = path.join(root, 'vendor')
  const project = path.join(root, 'project')
  const prefix = path.join(vendor, 'whisper')
  const ggml = path.join(vendor, 'ggml')
  const tools = path.join(root, 'tools')
  for (const dir of [tools, `${prefix}/bin`, `${prefix}/lib`, `${ggml}/lib`, `${ggml}/libexec`, `${vendor}/omp/lib`, `${project}/scripts`]) {
    fs.mkdirSync(dir, { recursive: true })
  }
  fs.writeFileSync(`${prefix}/INSTALL_RECEIPT.json`, '{}')
  fs.writeFileSync(`${prefix}/LICENSE`, 'Fixture licence', { mode: 0o444 })
  const source = path.join(root, 'library.c')
  fs.writeFileSync(source, 'int value(void) { return 42; }\n')
  const base = `${ggml}/lib/libggml-base.1.dylib`
  const omp = `${vendor}/omp/lib/libomp.dylib`
  for (const file of [base, omp]) {
    run('clang', ['-dynamiclib', source, '-Wl,-headerpad_max_install_names', '-install_name', file, '-o', file])
  }
  fs.writeFileSync(source, 'extern int value(void); int answer(void) { return value(); }\n')
  const library = `${ggml}/lib/libggml.1.dylib`
  run('clang', ['-dynamiclib', source, base, '-Wl,-headerpad_max_install_names', '-install_name', library, '-o', library])
  const plugin = `${ggml}/libexec/libggml-cpu-test.so`
  run('clang', ['-bundle', source, omp, '-Wl,-headerpad_max_install_names', '-o', plugin])
  fs.writeFileSync(source, `
    #include <stdio.h>
    #include <string.h>
    #include <dlfcn.h>
    extern int answer(void);
    int main(int argc, char **argv) {
      char plugin[4096];
      snprintf(plugin, sizeof(plugin), "%s", argv[0]);
      strcpy(strrchr(plugin, '/') + 1, "libggml-cpu-test.so");
      void *handle = dlopen(plugin, RTLD_NOW);
      if (!handle) { fprintf(stderr, "%s", dlerror()); return 1; }
      int (*plugin_answer)(void) = dlsym(handle, "answer");
      printf("%d %d\\n", answer(), plugin_answer());
      return 0;
    }
  `)
  for (const name of ['whisper-cli', 'whisper-server']) {
    run('clang', [source, library, '-Wl,-headerpad_max_install_names', '-Wl,-rpath,' + `${ggml}/lib`, '-o', `${prefix}/bin/${name}`])
  }
  fs.copyFileSync(script, `${project}/scripts/download-whisper.js`)
  fs.writeFileSync(`${tools}/brew`, '#!/bin/sh\n[ "$1" = "--prefix" ] || exit 90\nprintf "%s\\n" "$TEST_WHISPER_PREFIX"\n', { mode: 0o755 })
  const env = { ...process.env, PATH: `${tools}:${process.env.PATH}`, TEST_WHISPER_PREFIX: prefix }
  const build = () => spawnSync(process.execPath, [`${project}/scripts/download-whisper.js`], { env, encoding: 'utf8', timeout: 30000 })
  return { root, vendor, project, prefix, base, build }
}

test('bundles transitive dylibs and backend plug-ins, and runs after relocation without vendor libraries', { skip: process.platform !== 'darwin' }, () => {
  const f = fixture()
  const result = f.build()
  assert.equal(result.status, 0, result.stdout + result.stderr)
  const resources = `${f.project}/resources`
  assert.ok(fs.existsSync(`${resources}/bin/libggml-cpu-test.so`), 'dynamic backend must be bundled')
  assert.ok(fs.existsSync(`${resources}/lib/libomp.dylib`), 'backend dependencies must be bundled')
  const relocated = `${f.root}/relocated resources`
  fs.renameSync(resources, relocated)
  fs.renameSync(f.vendor, `${f.root}/vendor-unavailable`)
  const env = { PATH: '/usr/bin:/bin' }
  for (const name of ['whisper-cli', 'whisper-server']) {
    assert.equal(execFileSync(`${relocated}/bin/${name}`, ['--help'], { env, encoding: 'utf8' }).trim(), '42 42')
  }
  for (const dir of ['bin', 'lib']) {
    for (const name of fs.readdirSync(`${relocated}/${dir}`)) {
      const file = `${relocated}/${dir}/${name}`
      if (!fs.statSync(file).isFile()) continue
      assert.ok(!run('otool', ['-L', file]).includes(f.vendor), `external dependency in ${name}`)
      assert.ok(!run('otool', ['-l', file]).includes(f.vendor), `external load command in ${name}`)
      run('codesign', ['--verify', '--strict', file])
    }
  }
})

test('repairs an existing partial package instead of skipping existing executables', { skip: process.platform !== 'darwin' }, () => {
  const f = fixture()
  fs.mkdirSync(`${f.project}/resources/bin`, { recursive: true })
  for (const name of ['whisper-cli', 'whisper-server']) {
    fs.copyFileSync(`${f.prefix}/bin/${name}`, `${f.project}/resources/bin/${name}`)
  }
  const result = f.build()
  assert.equal(result.status, 0, result.stdout + result.stderr)
  assert.ok(fs.existsSync(`${f.project}/resources/lib/libggml-base.1.dylib`))
  const repeat = f.build()
  assert.equal(repeat.status, 0, repeat.stdout + repeat.stderr)
})

test('fails with the missing dependency rather than reporting success or installing packages', { skip: process.platform !== 'darwin' }, () => {
  const f = fixture()
  fs.renameSync(f.base, `${f.base}.unavailable`)
  const result = f.build()
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /libggml-base/)
  assert.doesNotMatch(result.stdout, /Installing/)
})
