// Etapa 15, paso 5 · el instalador incremental se prueba de verdad: sobre un runtime simulado
// comprueba estado, instala con respaldo, calcula el registro de perfiles desde las definiciones y
// vuelve atrás sin tocar `worker.mjs` ni `judge.mjs`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const SCRIPT = new URL('../../hive/runtime/install-stage15-native-identity-catalina.sh', import.meta.url).pathname

function runtime() {
  const root = mkdtempSync(join(tmpdir(), 'ugo-native-'))
  const workerDir = join(root, 'rt', 'hive', 'worker')
  mkdirSync(workerDir, { recursive: true })
  writeFileSync(join(workerDir, 'worker.mjs'), 'export const worker = 1\n')
  writeFileSync(join(workerDir, 'judge.mjs'), 'export const judge = 1\n')
  const profiles = join(root, 'profiles')
  mkdirSync(profiles)
  writeFileSync(join(profiles, 'exec.md'), 'knowledge_key: department-executive\nrevision: 3\ndepartment_id: 1\nperfil ejecutivo v3\n')
  writeFileSync(join(profiles, 'qa.md'), 'knowledge_key: department-qa\nrevision: 2\ndepartment_id: 4\nperfil qa v2\n')
  const env = { ...process.env, UGO_RUNTIME_ROOT: join(root, 'rt'), UGO_BACKUP_ROOT: join(root, 'backups') }
  return { root, workerDir, profiles, env }
}

const run = (args, env) => {
  try {
    const stdout = execFileSync('bash', [SCRIPT, ...args], { env, encoding: 'utf8', stdio: 'pipe' })
    return { code: 0, stdout }
  } catch (error) {
    return { code: error.status ?? 1, stdout: `${error.stdout ?? ''}${error.stderr ?? ''}` }
  }
}

test('antes de instalar, --check falla y dice exactamente qué falta', () => {
  const { env } = runtime()
  const result = run(['--check'], env)
  assert.equal(result.code, 1)
  assert.match(result.stdout, /FALTA_CAPTURA/)
  assert.match(result.stdout, /FALTA_PUENTE/)
  assert.match(result.stdout, /FALTA_REGISTRO/)
})

test('instala módulos y registro desde las definiciones reales, con respaldo', () => {
  const { root, workerDir, profiles, env } = runtime()
  const result = run(['--install', '--profiles', profiles], env)
  assert.equal(result.code, 0, result.stdout)
  assert.match(result.stdout, /ESTADO_INSTALADO/)
  assert.ok(existsSync(join(workerDir, 'company-native-identity.mjs')))
  assert.ok(existsSync(join(root, 'rt', 'hive', 'runtime', 'stage15-native-capture.mjs')))
  const registry = JSON.parse(readFileSync(join(workerDir, 'perfiles-instalados.json'), 'utf8'))
  assert.equal(registry.profiles.length, 2)
  assert.deepEqual(registry.profiles.map(profile => [profile.department_id, profile.key, profile.revision]), [[1, 'department-executive', 3], [4, 'department-qa', 2]])
  for (const profile of registry.profiles) assert.match(profile.definition_sha256, /^[0-9a-f]{64}$/)
  // worker.mjs y judge.mjs no se reescriben: sólo se respaldan.
  assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), 'export const worker = 1\n')
  assert.equal(readdirSync(join(root, 'backups')).length, 1)
  assert.equal(run(['--check'], env).code, 0)
})

test('--rollback devuelve el runtime al estado anterior y elimina lo instalado', () => {
  const { root, workerDir, profiles, env } = runtime()
  const install = run(['--install', '--profiles', profiles], env)
  assert.equal(install.code, 0, install.stdout)
  const backup = join(root, 'backups', readdirSync(join(root, 'backups'))[0])
  const rollback = run(['--rollback', backup], env)
  assert.equal(rollback.code, 0, rollback.stdout)
  assert.match(rollback.stdout, /RESTAURADO/)
  assert.equal(existsSync(join(workerDir, 'company-native-identity.mjs')), false)
  assert.equal(existsSync(join(workerDir, 'perfiles-instalados.json')), false)
  assert.equal(existsSync(join(root, 'rt', 'hive', 'runtime', 'stage15-native-capture.mjs')), false)
  assert.equal(readFileSync(join(workerDir, 'worker.mjs'), 'utf8'), 'export const worker = 1\n')
  assert.equal(run(['--check'], env).code, 1)
})

test('sin definiciones de perfil no instala: no se inventa el registro', () => {
  const { env } = runtime()
  const result = run(['--install'], env)
  assert.equal(result.code, 2)
  assert.match(result.stdout, /FALTA --profiles/)
})
