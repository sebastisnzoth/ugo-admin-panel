// El script de actualización es la única pieza que corre en la máquina del fundador (macOS
// Catalina) y sobre el runtime que hoy funciona. Por eso se prueba EJECUTÁNDOLO contra un HOME
// aislado y un runtime falso que imita el layout real:
//
//   $HOME/.ugo-hive/runtime-team/hive/worker/   ← worker, Judge, proveedores, config
//   $HOME/.ugo-hive/run-worker-team.sh          ← lanzador del self-check
//   $HOME/.local/opt/node-v22.22.3/bin/node     ← node del runtime
//
// Así se verifica lo que importa: que no toque las adaptaciones locales, que use esas rutas y
// no otras, que respalde, y que restaure también cuando la validación falla de forma explícita.

import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = 'hive/router-placeholder'.replace('router-placeholder', 'runtime/update-runtime-catalina.sh')
const WORKER_FILES = ['delegation.mjs', 'plan-dispatch.mjs', 'department-plan.mjs', 'department-router.mjs',
  'worker.mjs', 'config.mjs', 'sentinel.mjs', 'judge.mjs', 'providers.mjs', 'db.mjs']
const PROTECTED = { 'team-adapter.mjs': 'adaptacion-local-INTACTA', 'harness-provider.mjs': 'proveedor-local-INTACTO' }

/** HOME aislado con el layout real del runtime y un self-check falso. */
function makeHome({ selfCheckFails = false, withRealNodePath = true, flatLayout = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ugo-hive-home-'))
  const workerDir = flatLayout
    ? join(home, '.ugo-hive', 'runtime-team')
    : join(home, '.ugo-hive', 'runtime-team', 'hive', 'worker')
  mkdirSync(workerDir, { recursive: true })
  if (!flatLayout) {
    // Estado previo del runtime: una versión vieja del worker y las adaptaciones locales.
    writeFileSync(join(workerDir, 'worker.mjs'), 'version-vieja-del-worker')
    writeFileSync(join(workerDir, 'delegation.mjs'), 'version-vieja-de-la-delegacion')
    for (const [name, body] of Object.entries(PROTECTED)) writeFileSync(join(workerDir, name), body)
  }
  if (withRealNodePath) {
    const binDir = join(home, '.local', 'opt', 'node-v22.22.3', 'bin')
    mkdirSync(binDir, { recursive: true })
    const wrapper = join(binDir, 'node')
    writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`)
    chmodSync(wrapper, 0o755)
  }
  const selfCheck = join(home, '.ugo-hive', 'run-worker-team.sh')
  const log = join(home, 'self-check.log')
  writeFileSync(selfCheck, `#!/usr/bin/env bash
echo "invocado: $*" >> "${log}"
[ "$1" = "--self-check" ] || { echo "argumento inesperado: $*"; exit 3; }
${selfCheckFails
    ? 'echo "self-check: Judge 2.0 no responde"; exit 9'
    : `grep -q 'version-vieja-del-worker' "${join(workerDir, 'worker.mjs')}" && { echo "worker sin actualizar"; exit 4; }
echo "self-check: OK"`}
`)
  return { home, workerDir, selfCheck, log, selfCheckFails }
}

function run(home, args = []) {
  return spawnSync('bash', [SCRIPT, ...args], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, UGO_HIVE_RUNTIME: '', UGO_HIVE_NODE: '' },
    maxBuffer: 32 * 1024 * 1024,
  })
}

const repoFile = name => readFileSync(join('hive', 'worker', name), 'utf8')

test('sin --apply no escribe nada en el runtime real', () => {
  const { home, workerDir, log } = makeHome()
  try {
    const before = readdirSync(workerDir).sort()
    const result = run(home)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /se actualizaría: worker\.mjs/)
    assert.match(result.stdout, /Simulación completa/)
    // Usa las rutas reales, no una plana inventada.
    assert.match(result.stdout, /runtime-team\/hive\/worker/)
    assert.match(result.stdout, /run-worker-team\.sh --self-check/)
    assert.match(result.stdout, /harness-team/)
    assert.deepEqual(readdirSync(workerDir).sort(), before, 'la simulación no puede crear ni copiar archivos')
    assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), 'version-vieja-del-worker')
    assert.equal(existsSync(log), false, 'la simulación no ejecuta el self-check')
    assert.equal(existsSync(join(home, '.ugo-hive', 'backups')), false, 'sin --apply no se crea respaldo')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('--apply actualiza el worker en hive/worker, respalda y deja las adaptaciones intactas', () => {
  const { home, workerDir } = makeHome()
  try {
    const result = run(home, ['--apply'])
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    // 1 · Los 10 archivos del worker quedan con el contenido del repo.
    for (const name of WORKER_FILES) {
      assert.equal(readFileSync(join(workerDir, name), 'utf8'), repoFile(name), `${name} no se actualizó`)
    }
    // 2 · Las adaptaciones locales siguen byte a byte iguales y se informan por hash.
    for (const [name, body] of Object.entries(PROTECTED)) {
      assert.equal(readFileSync(join(workerDir, name), 'utf8'), body, `${name} fue alterado`)
      assert.match(result.stdout, new RegExp(`intacto:\\s+${name.replace('.', '\\.')} \\([0-9a-f]{12}\\)`))
    }
    // 3 · Respaldo con la versión anterior, incluidos los protegidos.
    const backups = readdirSync(join(home, '.ugo-hive', 'backups'))
    assert.equal(backups.length, 1)
    const backupDir = join(home, '.ugo-hive', 'backups', backups[0])
    assert.equal(readFileSync(join(backupDir, 'worker.mjs'), 'utf8'), 'version-vieja-del-worker')
    assert.equal(readFileSync(join(backupDir, 'team-adapter.mjs'), 'utf8'), PROTECTED['team-adapter.mjs'])
    assert.match(readFileSync(join(backupDir, 'protected.sha256'), 'utf8'), /team-adapter\.mjs/)
    // 4 · Self-check real invocado con el argumento correcto, y el resultado es explícito.
    assert.match(readFileSync(join(home, 'self-check.log'), 'utf8'), /invocado: --self-check/)
    assert.match(result.stdout, /RESULTADO: runtime actualizado y validado/)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('si el self-check falla, restaura el respaldo aunque el error sea explícito', () => {
  const { home, workerDir, selfCheckFails } = makeHome({ selfCheckFails: true })
  try {
    assert.equal(selfCheckFails, true)
    const result = run(home, ['--apply'])
    assert.notEqual(result.status, 0, 'un self-check fallido no puede terminar con éxito')
    assert.match(result.stderr, /RESTAURANDO/)
    assert.match(result.stderr, /RESULTADO: actualización REVERTIDA/)
    // El runtime vuelve exactamente a la versión anterior.
    assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), 'version-vieja-del-worker')
    assert.equal(readFileSync(join(workerDir, 'delegation.mjs'), 'utf8'), 'version-vieja-de-la-delegacion')
    for (const [name, body] of Object.entries(PROTECTED)) {
      assert.equal(readFileSync(join(workerDir, name), 'utf8'), body)
    }
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('se niega a escribir si el runtime no tiene el layout real (protege el directorio equivocado)', () => {
  const { home, workerDir } = makeHome({ flatLayout: true })
  try {
    const result = run(home, ['--apply'])
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /hive\/worker/)
    assert.deepEqual(readdirSync(workerDir), [], 'no puede copiar nada en un directorio que no es el worker')
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('usa el node del runtime si existe y avisa cuando tiene que usar otro', () => {
  const withNode = makeHome()
  try {
    const result = run(withNode.home, ['--apply'])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /node-v22\.22\.3\/bin\/node/)
    assert.doesNotMatch(result.stdout, /ALTERNATIVO/)
  } finally { rmSync(withNode.home, { recursive: true, force: true }) }
  const withoutNode = makeHome({ withRealNodePath: false })
  try {
    const result = run(withoutNode.home, ['--apply'])
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /ALTERNATIVO/)
    assert.equal(readFileSync(join(withoutNode.workerDir, 'worker.mjs'), 'utf8'), repoFile('worker.mjs'))
  } finally { rmSync(withoutNode.home, { recursive: true, force: true }) }
})

test('no reinstala nada ni toca credenciales, y la verificación en vivo no se ejecuta sola', () => {
  const script = readFileSync(SCRIPT, 'utf8')
  assert.doesNotMatch(script, /npm (?:install|i) |pip install|brew install|curl -fsSL/)
  assert.doesNotMatch(script, /OPENROUTER_API_KEY=\S|HIVE_TEST_DATABASE_URL=postgres/)
  // El proveedor real es harness-team; local no sustituye a harness-team.
  assert.doesNotMatch(script, /HIVE_WORKER_PROVIDER=local/)
  assert.match(script, /HIVE_WORKER_PROVIDER=\$PROVIDER/)
})
