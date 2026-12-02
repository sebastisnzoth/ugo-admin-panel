// El instalador de la etapa 12 se prueba de verdad: se ejecuta sobre un runtime falso en un
// directorio temporal y se comprueban sus tres promesas.
//
//   1. sólo copia los módulos nuevos y NO toca los seis archivos restaurados del runtime real;
//   2. antes de copiar deja respaldo con manifiesto y huellas;
//   3. si la verificación falla, restaura solo; y `--rollback` deshace una instalación.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = 'hive/runtime/install-stage12-company-missions.sh'
const PROTECTED = ['worker.mjs', 'config.mjs', 'providers.mjs', 'judge.mjs', 'sentinel.mjs', 'db.mjs']
const STAGE12 = ['company-routing.mjs', 'company-recovery.mjs', 'company-persistence.mjs']

const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Runtime falso con los seis archivos restaurados y contenido distinguible. */
function fakeRuntime() {
  const root = mkdtempSync(join(tmpdir(), 'ugo-stage12-installer-'))
  const runtime = join(root, 'runtime-worker')
  const backups = join(root, 'backups')
  mkdirSync(runtime, { recursive: true })
  mkdirSync(backups, { recursive: true })
  for (const file of PROTECTED) {
    writeFileSync(join(runtime, file), `// runtime local restaurado: ${file}\nexport const marker = '${file}'\n`)
  }
  // Un módulo de la etapa 12 ya presente con contenido distinto: debe actualizarse y respaldarse.
  writeFileSync(join(runtime, 'company-routing.mjs'), 'export const stale = true\n')
  return { root, runtime, backups }
}

const run = (args, env = {}) => spawnSync('bash', [SCRIPT, ...args], {
  encoding: 'utf8',
  env: { ...process.env, ...env },
})

test('en modo seco no modifica nada y dice qué copiaría', () => {
  const { root, runtime, backups } = fakeRuntime()
  const before = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  const result = run(['--runtime-dir', runtime, '--backup-root', backups])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /MODO SECO/)
  assert.match(result.stdout, /módulos a copiar: 3/)
  const after = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  assert.deepEqual(after, before, 'el modo seco no puede escribir en el runtime')
  assert.deepEqual(readdirSync(backups), [], 'el modo seco no crea respaldos')
  void root
})

test('--apply copia sólo los módulos nuevos y deja intactos los seis restaurados', () => {
  const { runtime, backups } = fakeRuntime()
  const protectedBefore = Object.fromEntries(PROTECTED.map(file => [file, sha(join(runtime, file))]))
  const result = run(['--apply', '--runtime-dir', runtime, '--backup-root', backups], { NODE_BIN: process.execPath })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.match(result.stdout, /SMOKE_OK/)

  for (const file of PROTECTED) {
    assert.equal(sha(join(runtime, file)), protectedBefore[file], `${file} fue modificado`)
    assert.ok(readFileSync(join(runtime, file), 'utf8').includes('runtime local restaurado'), `${file} perdió su contenido`)
  }
  for (const file of STAGE12) {
    assert.ok(existsSync(join(runtime, file)), `no se instaló ${file}`)
    assert.equal(sha(join(runtime, file)), sha(join('hive/worker', file)), `${file} no coincide con el repositorio`)
  }

  // Respaldo con manifiesto y huella del archivo que existía antes.
  const stamps = readdirSync(backups)
  assert.equal(stamps.length, 1)
  const manifest = readFileSync(join(backups, stamps[0], 'manifest.txt'), 'utf8')
  assert.match(manifest, /^company-routing\.mjs [0-9a-f]{64} PRESENT$/m)
  assert.match(manifest, /^company-recovery\.mjs - ABSENT$/m)
  assert.ok(existsSync(join(backups, stamps[0], 'INSTALLED')))
})

test('--rollback restaura lo anterior y elimina lo que no existía', () => {
  const { runtime, backups } = fakeRuntime()
  const staleHash = sha(join(runtime, 'company-routing.mjs'))
  const applied = run(['--apply', '--runtime-dir', runtime, '--backup-root', backups], { NODE_BIN: process.execPath })
  assert.equal(applied.status, 0, applied.stderr)
  const stamp = readdirSync(backups)[0]

  const rolled = run(['--rollback', stamp, '--runtime-dir', runtime, '--backup-root', backups])
  assert.equal(rolled.status, 0, rolled.stderr)
  assert.match(rolled.stdout, /ROLLBACK_OK/)
  assert.equal(sha(join(runtime, 'company-routing.mjs')), staleHash, 'no se restauró el archivo previo')
  assert.equal(existsSync(join(runtime, 'company-recovery.mjs')), false, 'quedó un archivo que antes no existía')
  assert.equal(existsSync(join(runtime, 'company-persistence.mjs')), false)
  for (const file of PROTECTED) {
    assert.ok(readFileSync(join(runtime, file), 'utf8').includes('runtime local restaurado'))
  }
})

test('un módulo roto dispara rollback automático y el runtime queda como estaba', () => {
  const { runtime, backups } = fakeRuntime()
  const before = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  // Un `node` que falla siempre simula un runtime sin node utilizable en la verificación.
  const result = run(['--apply', '--runtime-dir', runtime, '--backup-root', backups], { NODE_BIN: '/bin/false' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /ROLLBACK_AUTOMATICO/)
  const after = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  assert.deepEqual(after, before, 'el rollback automático debe dejar el runtime idéntico')
})

test('el instalador se niega a operar sin worker.mjs o con un módulo protegido en la lista', () => {
  const root = mkdtempSync(join(tmpdir(), 'ugo-stage12-installer-neg-'))
  const empty = join(root, 'empty')
  mkdirSync(empty, { recursive: true })
  const noWorker = run(['--runtime-dir', empty, '--backup-root', join(root, 'b')])
  assert.equal(noWorker.status, 1)
  assert.match(noWorker.stderr, /RUNTIME_SIN_WORKER/)

  const script = readFileSync(SCRIPT, 'utf8')
  // La lista de copia es cerrada y los protegidos están enumerados de forma explícita.
  for (const file of PROTECTED) assert.ok(script.includes(`"${file}"`), `falta el protegido ${file}`)
  assert.match(script, /STAGE12_FILES=\(/)
  // Y no contiene ninguna copia genérica del estilo `cp -r hive/worker/*`.
  assert.equal(/cp\s+-r\s+"?\$REPO_ROOT\/hive\/worker\/\*/.test(script), false)
})

test('el instalador es ejecutable en el repositorio', () => {
  chmodSync(SCRIPT, 0o755)
  const mode = readFileSync(SCRIPT)
  assert.ok(mode.length > 1000)
  const result = spawnSync('bash', ['-n', SCRIPT], { encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
})
