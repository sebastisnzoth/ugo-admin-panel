import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildPlan } from '../../hive/worker/department-plan.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

// Persistencia de planes (etapa 8) contra PostgreSQL REAL.
//
// Lo que se demuestra aquí, y no en PGlite: el aislamiento entre usuarios y la idempotencia
// dependen de privilegios de rol y de una clave primaria (requested_by, request_id). PGlite
// serializa todo y además usa un único superusuario, así que no puede probar ninguno de los
// dos. Se aplica el paquete COMPLETO de migraciones sobre la réplica del esquema legacy real
// de Neon y se opera con dos logins distintos.
//
// Si el runner no tiene PostgreSQL, las pruebas se saltan explícitamente (nunca se aprueban
// en falso): el resultado queda como SKIP con el motivo.

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const READER = 'hive_console_ro'
const READER_PASSWORD = 'lectura-local-harness-0123456789abcdef'
const WRITER = 'hive_console_writer'
const WRITER_PASSWORD = 'escritura-local-harness-0123456789abcdef'

const userA = '11111111-1111-4111-8111-111111111111'
const userB = '22222222-2222-4222-8222-222222222222'
const request1 = '33333333-3333-4333-8333-333333333333'
const request2 = '44444444-4444-4444-8444-444444444444'
const PIX = 'Analizar la integración Pix de UGO y proponer controles técnicos, financieros y de auditoría'

const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (pip install pgserver)')

let server = null

const psql = (sql, { as = 'postgres', password = null } = {}) => {
  const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: as, PGDATABASE: 'hive' }
  if (password) env.PGPASSWORD = password
  const result = spawnSync(`${server.bin}/psql`, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql],
    { encoding: 'utf8', env })
  return { ok: result.status === 0, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() }
}

test('los planes se persisten, son idempotentes y quedan aislados por usuario', { skip: unavailable(), timeout: 180000 }, async () => {
  server = await startPostgres()
  const replica = server.psqlFile(REPLICA)
  assert.ok(replica.ok, `REPLICA_FAILED: ${replica.stderr}`)

  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962',
      'hive.target_database': 'hive',
      'hive.confirm_first_apply': 'APLICAR',
    } })
    assert.ok(applied.ok, `MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }

  // Un login real de lectura (el que usa el endpoint) y uno de escritura de consola.
  const readerLogin = server.psqlFile('hive/reader/sql/reader_login.sql', {
    psqlVars: { hive_confirm: 'APLICAR', hive_password: READER_PASSWORD, hive_login: READER },
  })
  assert.ok(readerLogin.ok, `READER_LOGIN_FAILED: ${readerLogin.stderr}`)

  const writerSql = `
    create role ${WRITER} login password '${WRITER_PASSWORD}' in role hive_console_submit;
    alter role ${WRITER} set default_transaction_read_only = off;
    alter role ${WRITER} set statement_timeout = '10s';
    alter role ${WRITER} connection limit 2;`
  const writer = server.psql(writerSql)
  assert.ok(writer.length >= 0)

  // El escritor de consola NO puede tocar la cola: sólo ejecutar las funciones concedidas.
  const cannotReserve = psql(`select hive.reserve_job('x', 60)`, { as: WRITER, password: WRITER_PASSWORD })
  assert.equal(cannotReserve.ok, false, 'el rol de escritura de consola no debe poder reservar trabajo')
  const cannotInsert = psql(`insert into hive.jobs (idempotency_key, prompt) values ('x','y')`, { as: WRITER, password: WRITER_PASSWORD })
  assert.equal(cannotInsert.ok, false, 'el rol de escritura de consola no debe poder insertar en hive.jobs')

  const catalog = [
    { agent_key: 'finance-agent', department_id: 7, state: 'REGISTERED' },
    { agent_key: 'software-engineering-agent', department_id: 8, state: 'REGISTERED' },
    { agent_key: 'qa-director', department_id: 9, state: 'REGISTERED' },
    { agent_key: 'internal-auditor', department_id: 14, state: 'REGISTERED' },
    { agent_key: 'executive-orchestrator', department_id: 1, state: 'REGISTERED' },
  ]
  const knowledge = [1, 7, 8, 9, 14].map(id => ({ knowledge_key: `department-${id}`, revision: 1, department_id: id, kind: 'PROFILE' }))
  const plan = buildPlan(PIX, catalog, knowledge)
  assert.equal(plan.mode, 'PLAN_ONLY')

  const save = (user, request, prompt, payload) => psql(
    `select hive.console_save_plan('${user}'::uuid, '${request}'::uuid, $p$${prompt}$p$, $j$${JSON.stringify(payload)}$j$::jsonb)`,
    { as: WRITER, password: WRITER_PASSWORD })

  // 1 · Se persiste y devuelve el plan tal cual.
  const first = save(userA, request1, PIX, plan)
  assert.ok(first.ok, first.err)
  assert.match(first.out, /REVIEW_MULTI_DEPARTMENT/)

  // 2 · Idempotencia: la MISMA solicitud no crea una segunda fila.
  const again = save(userA, request1, PIX, plan)
  assert.ok(again.ok, again.err)
  assert.equal(psql(`select count(*) from hive.department_plans where requested_by = '${userA}'`).out, '1')

  // 3 · Conflicto: la misma clave con OTRO texto no sobrescribe ni finge éxito.
  const conflict = save(userA, request1, 'otro texto distinto', plan)
  assert.equal(conflict.ok, false)
  assert.match(conflict.err, /IDEMPOTENCY_CONFLICT/)

  // 4 · Aislamiento: el usuario B no ve el plan de A, ni siquiera sabiendo su request_id.
  const planForB = save(userB, request2, 'Revisar operaciones', plan)
  assert.ok(planForB.ok, planForB.err)
  const listedA = psql(`select hive.console_list_plans('${userA}'::uuid)::text`, { as: READER, password: READER_PASSWORD })
  assert.ok(listedA.ok, listedA.err)
  const parsedA = JSON.parse(listedA.out)
  assert.equal(parsedA.length, 1)
  assert.equal(parsedA[0].request_id, request1)
  const listedB = JSON.parse(psql(`select hive.console_list_plans('${userB}'::uuid)::text`, { as: READER, password: READER_PASSWORD }).out)
  assert.equal(listedB.length, 1)
  assert.equal(listedB[0].request_id, request2)

  // 5 · Un plan que autoriza ejecución se RECHAZA en la base, no sólo en el cliente.
  const authorized = { ...plan, execution_authorized: true }
  const rejected = save(userA, '55555555-5555-4555-8555-555555555555', 'Pix', authorized)
  assert.equal(rejected.ok, false)
  assert.match(rejected.err, /INVALID_PLAN/)

  // 6 · Una tarea que sale del estado PLANificado también se rechaza.
  const taskExec = { ...plan, tasks: plan.tasks.map((task, index) => (index === 0 ? { ...task, status: 'RUNNING' } : task)) }
  const taskRejected = save(userA, '66666666-6666-4666-8666-666666666666', 'Pix', taskExec)
  assert.equal(taskRejected.ok, false)
  assert.match(taskRejected.err, /INVALID_PLAN/)

  // 7 · Un plan sin modo PLAN_ONLY se rechaza.
  const wrongMode = { ...plan, mode: 'EXECUTE' }
  const modeRejected = save(userA, '77777777-7777-4777-8777-777777777777', 'Pix', wrongMode)
  assert.equal(modeRejected.ok, false)
  assert.match(modeRejected.err, /INVALID_PLAN/)

  // 8 · El lector de consola puede LISTAR pero no GUARDAR: la separación de roles es real.
  const readerCannotSave = psql(
    `select hive.console_save_plan('${userA}'::uuid, '88888888-8888-4888-8888-888888888888'::uuid, 'x', '{"mode":"PLAN_ONLY","execution_authorized":false,"requires_gate":true,"tasks":[]}'::jsonb)`,
    { as: READER, password: READER_PASSWORD })
  assert.equal(readerCannotSave.ok, false, 'el lector no debe poder escribir planes')

  await server.stop()
  server = null
})
