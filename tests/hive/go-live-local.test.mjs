import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'
import { startMockProvider } from './fixtures/mock-provider.mjs'

// El comando ÚNICO de puesta en marcha local (scripts/hive/mac/go-live-local.sh) se ejecuta de
// verdad contra PostgreSQL real y un backend local de pruebas: activación → verificación del
// proveedor → una tarea con un agente → Judge. Es un ENSAYO DE CONTRATO del orquestador (no
// operación en Neon) y la evidencia que produce lo declara así.

let server = null
let mock = null
let home = null

const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible')

before(async () => {
  if (!postgresAvailable()) return
  server = await startPostgres()
  const replica = server.psqlFile('tests/hive/fixtures/neon_existing_schema.sql')
  if (!replica.ok) throw new Error(`REPLICA_FAILED: ${replica.stderr}`)
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962', 'hive.target_database': 'hive', 'hive.confirm_first_apply': 'APLICAR' } })
    if (!applied.ok) throw new Error(`MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }
  server.psql(`
    do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'hive_app') then
        create role hive_app nologin; grant hive_worker to hive_app;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'hive_console_ro') then
        create role hive_console_ro nologin; grant hive_reader to hive_console_ro;
      end if;
    end $$;`)
  server.psql(`select hive.activate_agent('Hugo Orchestrator', true)`)
  mock = await startMockProvider({ path: '/api/complete', text: null })
  home = mkdtempSync(join(tmpdir(), 'ugo-hive-golive-'))
})

after(async () => {
  if (mock) await mock.close()
  if (server) await server.stop()
  if (home) rmSync(home, { recursive: true, force: true })
})

// Asíncrono a propósito: el backend local de pruebas vive en ESTE proceso, así que un
// spawnSync bloquearía el bucle de eventos y la comprobación moriría por timeout.
const run = (args, env = {}) => new Promise(resolve => {
  const child = spawn('sh', ['scripts/hive/mac/go-live-local.sh', ...args], {
    env: {
    ...process.env,
    PATH: `${server?.bin}:${process.env.PATH}`,
    PSQL_BIN: server ? join(server.bin, 'psql') : 'psql',
    UGO_HIVE_HOME: home,
    UGO_HIVE_ENV: join(home, 'hive.env'),
    HIVE_MIGRATOR_DATABASE_URL: `postgresql://postgres@127.0.0.1:${server?.port}/hive?sslmode=disable`,
    HIVE_ALLOW_LOCAL_TARGET: '1',
    HIVE_WORKER_DATABASE_URL_FILE: join(home, 'secrets', 'hive-worker-database-url.url'),
    HIVE_READER_DATABASE_URL_FILE: join(home, 'secrets', 'hive-reader-database-url.url'),
    HIVE_LOCAL_PROVIDER_URL: mock?.url ?? '',
    HIVE_LOCAL_PROVIDER_APPROVED: 'APROBADO',
    HIVE_LOCAL_PROVIDER_SHAPE: 'hive',
    HIVE_WORKER_AGENT: 'hugo-orchestrator',
    ...env,
    },
  })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', chunk => { stdout += chunk })
  child.stderr.on('data', chunk => { stderr += chunk })
  child.on('close', status => resolve({ status, stdout, stderr }))
})

test('go-live local: un solo comando activa, verifica y ejecuta una tarea real', { skip: unavailable(), timeout: 240000 }, async () => {
  const result = await run(['--steps', '1,3,5', '--non-interactive', '--no-daemon', '--no-observe'])
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)

  // Estado persistido por el orquestador.
  const state = JSON.parse(readFileSync(join(home, 'state', 'go-live.json'), 'utf8'))
  assert.equal(state.steps['1'].status, 'OK')
  assert.equal(state.steps['3'].status, 'OK')
  assert.equal(state.steps['5'].status, 'OK')
  assert.equal(state.disclosure.kind, 'LOCAL_GO_LIVE')
  assert.equal(statSync(join(home, 'state', 'go-live.json')).mode & 0o777, 0o600)

  // Activación real: los dos roles quedaron en LOGIN.
  const roles = server.psql(`select string_agg(rolname || ':' || rolcanlogin, ',' order by rolname) from pg_roles
                              where rolname in ('hive_app','hive_console_ro')`)
  assert.equal(roles, 'hive_app:true,hive_console_ro:true')

  // Proveedor verificado con DOS respuestas distintas y coste declarado.
  const provider = JSON.parse(readFileSync(join(home, 'state', 'local-provider.json'), 'utf8'))
  assert.equal(provider.ok, true)
  assert.equal(provider.checks.real_inference_distinct, true)
  assert.equal(provider.checks.cost_is_zero, true)
  assert.equal(provider.egress_blocked, 0)

  // Tarea real con un único agente, Judge incluido.
  const task = JSON.parse(readFileSync(join(home, 'state', 'single-task.json'), 'utf8'))
  assert.equal(task.job.state, 'SUCCEEDED')
  assert.equal(task.job.status, 'DONE')
  assert.equal(task.job.effects, 1)
  assert.equal(task.cost.state, 'VERIFIED_ZERO')
  assert.equal(task.agent.state, 'OPERATIVE')
  assert.match(task.job.events, /ENQUEUED → LEASED → SUCCEEDED/)

  // Ni una cadena de conexión en la salida ni en el estado.
  assert.equal(/postgresql:\/\//.test(result.stdout + result.stderr), false)
  assert.equal(/postgresql:\/\//.test(readFileSync(join(home, 'state', 'go-live.json'), 'utf8')), false)
})

test('go-live local: --check no cambia nada y sale limpio', { skip: unavailable(), timeout: 120000 }, async () => {
  const before = server.psql(`select count(*) from hive.jobs`)
  const result = await run(['--check'])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(/postgresql:\/\//.test(result.stdout + result.stderr), false)
  assert.equal(server.psql(`select count(*) from hive.jobs`), before)
})

test('go-live local: sin backend local se detiene antes de ejecutar nada', { skip: unavailable(), timeout: 120000 }, async () => {
  const before = server.psql(`select count(*) from hive.jobs`)
  const result = await run(['--steps', '3', '--non-interactive', '--no-daemon', '--no-observe'], {
    HIVE_LOCAL_PROVIDER_URL: '', HIVE_LOCAL_PROVIDER_APPROVED: '',
  })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /sin backend local|URL vacía/)
  assert.equal(server.psql(`select count(*) from hive.jobs`), before)
})
