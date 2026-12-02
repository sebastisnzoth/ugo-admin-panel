// El instalador de la etapa 15 se prueba ejecutándolo sobre un runtime falso.
//
// Promesas que se comprueban:
//   1. en modo seco no escribe nada y dice exactamente qué copiaría;
//   2. `--apply` copia sólo los cuatro módulos de la etapa y no toca los archivos protegidos
//      (los seis restaurados, los adaptadores locales, la rotación de la etapa 13 y la captura
//      de identidad de la etapa 14);
//   3. deja respaldo con manifiesto y huellas, y `--rollback <stamp>` restaura exactamente;
//   4. si la verificación posterior falla, restaura solo;
//   5. se NIEGA si detecta una adaptación local en un archivo que reemplazaría, y no escribe.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = 'hive/runtime/install-stage15-authorization-catalina.sh'
const PROTECTED = [
  'worker.mjs', 'config.mjs', 'providers.mjs', 'judge.mjs', 'sentinel.mjs', 'db.mjs',
  'team-adapter.mjs', 'harness-provider.mjs', 'stage13-rotating-worker.mjs',
  'stage14-native-identity.mjs', 'identity-capture.mjs',
]
const STAGE15 = [
  'company-authorization.mjs', 'company-transition.mjs', 'company-mission.mjs', 'company-recovery.mjs',
  'company-charter.mjs', 'department-plan.mjs', 'department-router.mjs',
]
// Huella de la versión de la que parte la etapa (commit 6e7304b1), necesaria para que el
// instalador reconozca un archivo «de fábrica» y lo distinga de una adaptación local.
// El instalador usa por defecto las huellas incrustadas del commit 6e7304b1. Las pruebas fijan
// una base equivalente con `UGO_HIVE_BASELINE_FILE` para poder simular un runtime de partida sin
// reproducir el contenido antiguo byte a byte.
const BASELINE_FILES = ['company-mission.mjs', 'company-recovery.mjs']

const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex')

/** Runtime falso: protegidos con contenido distinguible y la base de la etapa en dos módulos. */
function fakeRuntime({ adaptLocal = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'ugo-stage15-installer-'))
  const runtime = join(root, 'runtime-worker')
  const backups = join(root, 'backups')
  mkdirSync(runtime, { recursive: true })
  mkdirSync(backups, { recursive: true })
  for (const file of PROTECTED) {
    writeFileSync(join(runtime, file), `// runtime local: ${file}\nexport const marker = '${file}'\n`)
  }
  for (const file of BASELINE_FILES) writeFileSync(join(runtime, file), `// versión anterior de ${file}\n`)
  // Base de la etapa simulada: huellas reales de los archivos «de fábrica», calculadas ANTES de
  // simular cualquier adaptación local (si no, la adaptación se tomaría como base).
  const baseline = join(root, 'baseline.txt')
  writeFileSync(baseline, BASELINE_FILES.map(file => `${file} ${sha(join(runtime, file))}\n`).join(''))
  if (adaptLocal) writeFileSync(join(runtime, 'company-mission.mjs'), '// adaptación local del operador\nexport const local = true\n')
  return { root, runtime, backups, baseline }
}

const run = (args, env = {}) => spawnSync('bash', [SCRIPT, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })
const install = (fake, args, env = {}) => run([...args, '--runtime-dir', fake.runtime, '--backup-root', fake.backups],
  { UGO_HIVE_BASELINE_FILE: fake.baseline, ...env })

test('en modo seco no escribe nada y anuncia qué copiaría', () => {
  const fake = fakeRuntime()
  const { runtime, backups } = fake
  const before = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  const result = install(fake, [])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /MODO SECO/)
  assert.match(result.stdout, new RegExp(`módulos a copiar: ${STAGE15.length}`))
  assert.match(result.stdout, /protegidos \(no se tocan\)/)
  const after = Object.fromEntries(readdirSync(runtime).map(file => [file, sha(join(runtime, file))]))
  assert.deepEqual(after, before, 'el modo seco no puede escribir')
  assert.deepEqual(readdirSync(backups), [], 'el modo seco no crea respaldos')
})

test('se niega si detecta una adaptación local y no escribe nada', () => {
  const fake = fakeRuntime({ adaptLocal: true })
  const { runtime, backups } = fake
  const before = sha(join(runtime, 'company-mission.mjs'))
  const result = install(fake, ['--apply'], { NODE_BIN: process.execPath })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /ADAPTACION_LOCAL_DETECTADA/)
  assert.equal(sha(join(runtime, 'company-mission.mjs')), before, 'no puede sobrescribir una adaptación local')
  assert.equal(existsSync(join(runtime, 'company-authorization.mjs')), false)
  assert.deepEqual(readdirSync(backups), [], 'tampoco debe crear respaldo si se niega')
})

test('--apply copia sólo los módulos de la etapa, respeta los protegidos y deja respaldo verificable', () => {
  const fake = fakeRuntime()
  const { runtime, backups } = fake
  const protectedBefore = Object.fromEntries(PROTECTED.map(file => [file, sha(join(runtime, file))]))
  const result = install(fake, ['--apply'], { NODE_BIN: process.execPath })
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
  assert.match(result.stdout, /RESPALDO_OK/)
  assert.match(result.stdout, /INSTALACION_OK/)
  assert.match(result.stdout, /SMOKE_OK/)
  const protectedAfter = Object.fromEntries(PROTECTED.map(file => [file, sha(join(runtime, file))]))
  assert.deepEqual(protectedAfter, protectedBefore, 'ningún archivo protegido puede cambiar')
  for (const file of STAGE15) {
    assert.equal(sha(join(runtime, file)), sha(`hive/worker/${file}`), `debe quedar la versión del repositorio: ${file}`)
  }
  const stamps = readdirSync(backups)
  assert.equal(stamps.length, 1)
  const manifest = readFileSync(join(backups, stamps[0], 'manifest.txt'), 'utf8').trim().split('\n')
  assert.equal(manifest.length, STAGE15.length)
  assert.ok(manifest.every(line => /\s(PRESENT|ABSENT)$/.test(line)))
  assert.match(readFileSync(join(backups, stamps[0], 'INSTALLED'), 'utf8').trim(), /^\d{8}-\d{6}$/)
})

test('--rollback restaura lo anterior y retira lo que no existía', () => {
  const fake = fakeRuntime()
  const { runtime, backups } = fake
  const previous = {
    'company-mission.mjs': sha(join(runtime, 'company-mission.mjs')),
    'company-recovery.mjs': sha(join(runtime, 'company-recovery.mjs')),
  }
  const applied = install(fake, ['--apply'], { NODE_BIN: process.execPath })
  assert.equal(applied.status, 0, applied.stderr)
  const stamp = applied.stdout.match(/INSTALACION_OK stamp=(\S+)/)[1]
  const rolled = install(fake, ['--rollback', stamp])
  assert.equal(rolled.status, 0, rolled.stderr)
  assert.match(rolled.stdout, /ROLLBACK_OK/)
  assert.equal(sha(join(runtime, 'company-mission.mjs')), previous['company-mission.mjs'])
  assert.equal(sha(join(runtime, 'company-recovery.mjs')), previous['company-recovery.mjs'])
  assert.equal(existsSync(join(runtime, 'company-authorization.mjs')), false, 'lo que no existía antes se retira')
  assert.equal(existsSync(join(runtime, 'company-transition.mjs')), false)
})

test('si la verificación posterior falla, restaura automáticamente', () => {
  const fake = fakeRuntime()
  const { runtime, backups } = fake
  const previous = sha(join(runtime, 'company-mission.mjs'))
  const result = install(fake, ['--apply'], { NODE_BIN: '/bin/false' })
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /ROLLBACK_AUTOMATICO/)
  assert.match(result.stderr, /SYNTAX_CHECK_FAILED|SMOKE_FAILED/)
  assert.equal(sha(join(runtime, 'company-mission.mjs')), previous, 'debe quedar como estaba')
  assert.equal(existsSync(join(runtime, 'company-authorization.mjs')), false)
})

test('se niega a instalar sobre un directorio que no es el runtime real', () => {
  const root = mkdtempSync(join(tmpdir(), 'ugo-stage15-noruntime-'))
  const result = run(['--apply', '--runtime-dir', root, '--backup-root', join(root, 'bk')])
  assert.notEqual(result.status, 0)
  assert.match(result.stderr, /RUNTIME_SIN_WORKER/)
})
