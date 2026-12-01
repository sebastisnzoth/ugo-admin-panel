// El script de integración del runtime es la pieza que corre en la máquina del fundador, sobre
// el runtime que HOY funciona. La versión anterior reemplazaba worker.mjs, config.mjs,
// providers.mjs, judge.mjs, sentinel.mjs y db.mjs por las del repositorio, y eso rompió el
// runtime (perdió `harness-team` y la evaluación del Judge): hubo que restaurar desde respaldo.
//
// Estas pruebas se ejecutan de verdad contra un HOME aislado con el layout real:
//   $HOME/.ugo-hive/runtime-team/hive/worker/   worker, Judge, proveedores, config
//   $HOME/.ugo-hive/run-worker-team.sh          lanzador del self-check
//   $HOME/.local/opt/node-v22.22.3/bin/node     node del runtime
// Lo que fijan: no sobrescribir, negarse a parchear a ciegas, respaldar y restaurar.

import test from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = 'hive/runtime/update-runtime-catalina.sh'
const ADDITIVE = ['delegation.mjs', 'plan-dispatch.mjs', 'department-plan.mjs', 'department-router.mjs', 'activation-plan.mjs', 'qa-acceptance.mjs']
// Lo que el runtime tiene y el repositorio NO puede pisotear.
const PRESERVED = {
  'worker.mjs': "const VERSION='runtime-funcional'\n// sin puente de delegación en este caso\n",
  'config.mjs': "export const config={provider:'harness-team'}\n",
  'providers.mjs': "export const PROVIDERS=['harness-team','freellmapi']\n",
  'judge.mjs': "export const JUDGE_VERSION='judge-2.0-local'\n",
  'sentinel.mjs': "export const SENTINEL=true\n",
  'db.mjs': "export const db='local'\n",
  'team-adapter.mjs': 'adaptacion-local-INTACTA',
  'harness-provider.mjs': 'proveedor-local-INTACTO',
}
const HOOKED_WORKER = "import { planExecution, executionEvidence } from './delegation.mjs'\nconst VERSION='runtime-funcional'\n"

function makeHome({ hooked = false, selfCheckFails = false, flat = false } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'ugo-hive-home-'))
  const workerDir = flat
    ? join(home, '.ugo-hive', 'runtime-team')
    : join(home, '.ugo-hive', 'runtime-team', 'hive', 'worker')
  mkdirSync(workerDir, { recursive: true })
  if (!flat) {
    for (const [name, body] of Object.entries(PRESERVED)) {
      writeFileSync(join(workerDir, name), hooked && name === 'worker.mjs' ? HOOKED_WORKER : body)
    }
  }
  const binDir = join(home, '.local', 'opt', 'node-v22.22.3', 'bin')
  mkdirSync(binDir, { recursive: true })
  const wrapper = join(binDir, 'node')
  writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "$@"\n`)
  chmodSync(wrapper, 0o755)
  const log = join(home, 'self-check.log')
  const selfCheck = join(home, '.ugo-hive', 'run-worker-team.sh')
  writeFileSync(selfCheck, `#!/usr/bin/env bash
echo "invocado: $*" >> "${log}"
[ "$1" = "--self-check" ] || exit 3
${selfCheckFails ? 'echo "self-check: Judge 2.0 no responde"; exit 9' : 'echo "SELF_CHECK_OK"'}
`)
  return { home, workerDir, log }
}

const run = (home, args = []) => spawnSync('bash', [SCRIPT, ...args], {
  encoding: 'utf8',
  env: { ...process.env, HOME: home, UGO_HIVE_RUNTIME: '', UGO_HIVE_NODE: '' },
  maxBuffer: 32 * 1024 * 1024,
})

const repoFile = name => readFileSync(join('hive', 'worker', name), 'utf8')

test('sin --apply no escribe nada en el runtime', () => {
  const { home, workerDir, log } = makeHome()
  try {
    const before = readdirSync(workerDir).sort()
    const result = run(home)
    assert.equal(result.status, 0, result.stderr)
    assert.match(result.stdout, /runtime-team\/hive\/worker/)
    assert.match(result.stdout, /run-worker-team\.sh --self-check/)
    assert.match(result.stdout, /harness-team/)
    assert.deepEqual(readdirSync(workerDir).sort(), before)
    for (const [name, body] of Object.entries(PRESERVED)) assert.equal(readFileSync(join(workerDir, name), 'utf8'), body)
    assert.equal(existsSync(log), false, 'la comprobación no ejecuta el self-check')
    assert.equal(existsSync(join(home, '.ugo-hive', 'backups')), false)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('--apply añade los módulos nuevos y NO sobrescribe los seis archivos del runtime', () => {
  const { home, workerDir, log } = makeHome({ hooked: true })
  try {
    const result = run(home, ['--apply'])
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    for (const name of ADDITIVE) assert.equal(readFileSync(join(workerDir, name), 'utf8'), repoFile(name), `${name} no se instaló`)
    // Los seis archivos preservados siguen exactamente como estaban, incluido el worker.
    assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), HOOKED_WORKER)
    for (const name of ['config.mjs', 'providers.mjs', 'judge.mjs', 'sentinel.mjs', 'db.mjs', 'team-adapter.mjs', 'harness-provider.mjs']) {
      assert.equal(readFileSync(join(workerDir, name), 'utf8'), PRESERVED[name], `${name} fue alterado`)
      assert.match(result.stdout, new RegExp(`intacto: ${name.replace('.', '\\.')} \\([0-9a-f]{12}\\)`))
    }
    // Respaldo con las huellas y el self-check real ejecutado.
    const backups = readdirSync(join(home, '.ugo-hive', 'backups'))
    assert.equal(backups.length, 1)
    assert.match(readFileSync(join(home, '.ugo-hive', 'backups', backups[0], 'guarded.sha256'), 'utf8'), /judge\.mjs/)
    assert.match(readFileSync(log, 'utf8'), /invocado: --self-check/)
    assert.match(result.stdout, /RESULTADO: integración aplicada y validada/)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('sin el puente en worker.mjs se niega a parchear a ciegas y no deja nada a medias', () => {
  const { home, workerDir } = makeHome()
  try {
    const result = run(home, ['--apply'])
    assert.equal(result.status, 3, 'debe negarse, no adivinar')
    assert.match(result.stderr, /sin cambios/)
    // Los módulos nuevos no quedaron instalados a medias y los preservados están intactos.
    for (const name of ADDITIVE) assert.equal(existsSync(join(workerDir, name)), false, `${name} no debe quedar instalado`)
    for (const [name, body] of Object.entries(PRESERVED)) assert.equal(readFileSync(join(workerDir, name), 'utf8'), body)
    // Y dice exactamente qué hacer a continuación.
    assert.match(result.stdout, /--collect/)

    const check = run(home)
    assert.equal(check.status, 0)
    assert.match(check.stdout, /BLOQUEO INTENCIONAL/)
    assert.equal(existsSync(join(workerDir, 'delegation.mjs')), false)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('si el self-check falla, restaura también con error explícito', () => {
  const { home, workerDir } = makeHome({ hooked: true, selfCheckFails: true })
  try {
    const result = run(home, ['--apply'])
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /RESTAURANDO/)
    assert.match(result.stderr, /integración REVERTIDA/)
    for (const name of ADDITIVE) assert.equal(existsSync(join(workerDir, name)), false, `${name} debía desaparecer tras el rollback`)
    assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), HOOKED_WORKER)
    assert.equal(readFileSync(join(workerDir, 'judge.mjs'), 'utf8'), PRESERVED['judge.mjs'])
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('se niega a escribir si el directorio no es el worker real', () => {
  const { home, workerDir } = makeHome({ flat: true })
  try {
    const result = run(home, ['--apply'])
    assert.notEqual(result.status, 0)
    assert.match(result.stderr, /hive\/worker/)
    assert.deepEqual(readdirSync(workerDir), [])
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('--collect entrega lo justo para parchear, sin credenciales', () => {
  const { home, workerDir } = makeHome()
  try {
    // Un secreto realista en el entorno del runtime no puede salir en la recogida.
    writeFileSync(join(workerDir, 'freellmapi.env'), 'FREELLMAPI_KEY=sk-live-NO-DEBE-SALIR\nBASE_URL=https://x\n')
    writeFileSync(join(workerDir, 'worker.mjs'), `${PRESERVED['worker.mjs']}// OPENROUTER_API_KEY=sk-otro-secreto\nconst call=()=>client.json(\`select hive.worker_plan_context(:'request'::uuid, :'task')\`)\n`)
    const result = run(home, ['--collect'])
    assert.equal(result.status, 0, result.stderr)
    assert.doesNotMatch(result.stdout, /NO-DEBE-SALIR|sk-otro-secreto|sk-live/)
    assert.match(result.stdout, /worker_plan_context/)          // la línea que hay que parchear
    assert.match(result.stdout, /## archivos/)
    assert.match(result.stdout, /[0-9a-f]{64}\s+/)
    assert.equal(existsSync(join(home, '.ugo-hive', 'backups')), false)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('no reinstala nada y la inferencia real no se ejecuta sola', () => {
  const script = readFileSync(SCRIPT, 'utf8')
  assert.doesNotMatch(script, /npm (?:install|i) |pip install|brew install|curl -fsSL/)
  assert.doesNotMatch(script, /HIVE_WORKER_PROVIDER=local/)
  assert.match(script, /HIVE_WORKER_PROVIDER=\$PROVIDER/)
})
