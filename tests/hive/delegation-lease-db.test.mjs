// Contexto de delegación ligado al trabajo REAL: matriz de seguridad contra PostgreSQL real.
//
// El contrato vigente es `hive.worker_plan_context(uuid, text, bigint)` — trabajo, worker
// dueño del lease y fencing token. La firma anterior de dos argumentos permitía pedir el
// contexto de un plan ajeno con sólo conocer request y tarea; quedó revocada. Esta prueba fija
// el comportamiento nuevo y, sobre todo, comprueba que se NIEGA en todos los casos en los que
// antes habría respondido: lease vencido, token viejo, otro worker, autorización revocada,
// parada activa, interruptor apagado, perfil de otro departamento, dependencias sin terminar.
//
// Todo con proveedor mock y base local desechable: no hay inferencia ni datos reales.

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'
import { PsqlClient } from '../../hive/worker/db.mjs'

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const LOGIN = 'hive_app'
const PASSWORD = 'prueba-local-solo-para-el-harness-0123456789'
const WORKER = 'hive-worker-test'
// Dirección ejecutiva: agente del catálogo con departamento real (el núcleo de supervisión es
// donde primero debe funcionar la delegación). El agente histórico del arnés no tiene
// departamento asignado y el despacho, con razón, lo rechaza.
const AGENT = 'executive-orchestrator'
const USER = '12121212-3434-4545-8686-787878787878'
const REQUEST = '9b1c9d20-0000-4000-8000-00000000b1a2'

let server = null
let client = null
let deptId = null
let agentKey = null
let profileKey = null
const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible')

async function boot() {
  server = await startPostgres()
  const replica = server.psqlFile(REPLICA)
  if (!replica.ok) throw new Error(`REPLICA_FAILED: ${replica.stderr}`)
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962',
      'hive.target_database': 'hive',
      'hive.confirm_first_apply': 'APLICAR',
    } })
    if (!applied.ok) throw new Error(`MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }
  const login = server.psqlFile('hive/worker/sql/worker_login.sql', { psqlVars: {
    hive_confirm: 'APLICAR', hive_password: PASSWORD, hive_login: LOGIN,
  } })
  if (!login.ok) throw new Error(`WORKER_LOGIN_FAILED: ${login.stderr}`)
  client = new PsqlClient({
    databaseUrl: `postgresql://${LOGIN}:${encodeURIComponent(PASSWORD)}@127.0.0.1:${server.port}/hive?sslmode=disable`,
    bin: join(server.bin, 'psql'),
  })
  server.psql(`select hive.activate_agent('${AGENT}', true)`)
  agentKey = AGENT
  deptId = Number(server.psql(`select department_id from hive.agents where agent_key = '${AGENT}'`))
  profileKey = server.psql(`select coalesce((select knowledge_key from hive.knowledge_revision
    where department_id = ${deptId} and kind = 'PROFILE' order by revision desc limit 1), 'department-custom')`)
  server.psql(`insert into hive.knowledge_revision(knowledge_key, revision, department_id, kind, body, source, verification, author)
    values ('${profileKey}', 5, ${deptId}, 'PROFILE', 'Perfil del departamento para la prueba de lease: sólo evalúa, no ejecuta pagos.', 'tests/hive/delegation-lease-db', 'DECLARED', 'test')
    on conflict (knowledge_key, revision) do nothing`)
}

const setSetting = (key, value) => server.psql(`insert into hive.settings(key, value) values ('${key}', '${value}'::jsonb)
  on conflict (key) do update set value = '${value}'::jsonb`)
const contextFor = (job, worker = WORKER, token) => client.json(
  `select hive.worker_plan_context(:'job'::uuid, :'worker', :'token'::bigint)::text`,
  { job, worker, token: String(token) })

// Cada caso usa un request nuevo: la clave de idempotencia del despacho es determinista
// (`plan:<request>:<tarea>`), así que reutilizar el request devolvería el trabajo anterior en
// vez de crear uno nuevo, y la prueba mediría la deduplicación en lugar del contrato.
let planSequence = 0
const nextRequest = () => {
  planSequence += 1
  return `9b1c9d20-0000-4000-8000-${String(planSequence).padStart(12, '0')}`
}

/** Plan de dos tareas: T1 sin dependencias, T2 depende de T1. Autorizado y despachado de verdad. */
function preparePlan({ taskKey = 'T1', withT2 = false, request: requestOverride = null } = {}) {
  const request = requestOverride ?? nextRequest()
  const tasks = [{ task_key: 'T1', department_id: deptId, agent_key: agentKey, depends_on: [], status: 'PLANNED',
    execution_authorized: false, profile: { key: profileKey, revision: 5 } }]
  if (withT2) tasks.push({ task_key: 'T2', department_id: deptId, agent_key: agentKey, depends_on: ['T1'], status: 'PLANNED',
    execution_authorized: false, profile: { key: profileKey, revision: 5 } })
  const plan = { version: 'stage8-plan-v1', mode: 'PLAN_ONLY', execution_authorized: false, requires_gate: true, tasks }
  server.psql(`select hive.console_save_plan('${USER}'::uuid, '${request}'::uuid, 'Analizar la integración Pix de UGO', '${JSON.stringify(plan)}'::jsonb)`)
  server.psql(`select hive.console_authorize_plan('${USER}'::uuid, '${request}'::uuid, 'sebastisnzoth', 'autorización de prueba de contrato de lease')`)
  const dispatched = JSON.parse(server.psql(
    `select hive.console_dispatch_plan_task('${USER}'::uuid, '${request}'::uuid, '${taskKey}')`))
  assert.equal(dispatched.accepted, true)
  assert.equal(dispatched.deduplicated, false, 'cada caso tiene que crear su propio trabajo')
  dispatched.request = request
  return dispatched
}

// Cada caso parte de una cola sin trabajo vivo: si el lease anterior queda abierto, la reserva
// siguiente devuelve RESERVE_BUSY y la prueba mediría otra cosa.
const cancelLive = () => server.psql(`update hive.jobs set state = 'CANCELLED', lease_owner = null,
  lease_expires_at = null where state in ('QUEUED','LEASED')`)

const lease = id => {
  const reservation = client.json(`select hive.reserve_job(:'worker', :'lease'::int, :'agent')::text`,
    { worker: WORKER, lease: '120', agent: AGENT })
  return reservation
}

before(async () => {
  if (!postgresAvailable()) return
  await boot()
  // El despacho nace retenido: para ejercitar el contrato se habilita DENTRO de la base local
  // desechable. En Neon TEST esto sigue siendo una decisión humana aparte.
  setSetting('plan_execution_authorized', 'true')
  setSetting('emergency_stop', 'false')
})

after(async () => { if (server) await server.stop() })

test('el despacho real crea el trabajo y el contexto llega con perfil, revisión y contenido', { skip: unavailable(), timeout: 240000 }, () => {
  cancelLive()
  const dispatched = preparePlan()
  const jobId = dispatched.job_id
  const reservation = lease(jobId)
  assert.equal(reservation.leased, true, JSON.stringify(reservation))
  assert.equal(reservation.job.id, jobId)
  const token = reservation.lease_token

  const context = contextFor(jobId, WORKER, token)
  assert.ok(context, 'el contexto debe existir para el trabajo reservado por este worker')
  assert.equal(context.version, 'stage8-delegation-v2')
  assert.equal(context.job_id, jobId)
  assert.equal(context.task_key, 'T1')
  assert.equal(Number(context.department_id), deptId)
  assert.equal(context.agent_key, agentKey)
  assert.equal(context.profile.key, profileKey)
  assert.equal(Number(context.profile.revision), 5)
  // Contenido real del perfil, no sólo la clave: sin él la delegación no tendría memoria.
  assert.match(context.profile.body, /prueba de lease/)
  assert.equal(context.profile.verification, 'DECLARED')

  // El fencing token es el del lease vigente y no otro.
  assert.equal(Number(server.psql(`select lease_token from hive.jobs where id = '${jobId}'`)), Number(token))
})

test('se niega con otro worker, token viejo, lease vencido o trabajo inexistente', { skip: unavailable(), timeout: 240000 }, () => {
  cancelLive()
  const jobId = preparePlan().job_id
  // Trabajo reservado con un token, y luego se sube el token: el anterior queda como fencing viejo.
  const reservation = lease(jobId)
  const token = reservation.lease_token
  assert.ok(contextFor(jobId, WORKER, token))

  assert.equal(contextFor(jobId, 'otro-worker', token), null, 'otro worker no puede leer el contexto')
  assert.equal(contextFor(jobId, WORKER, Number(token) + 1), null, 'un fencing token que no es el vigente no sirve')
  // Lease vencido: el servidor no lo renueva, lo da por perdido.
  server.psql(`update hive.jobs set lease_expires_at = now() - interval '1 minute' where id = '${jobId}'`)
  assert.equal(contextFor(jobId, WORKER, token), null, 'con el lease vencido no hay contexto')
  assert.equal(contextFor('00000000-0000-4000-8000-000000000000', WORKER, token), null, 'un trabajo inexistente no devuelve contexto')
})

test('se niega con autorización revocada, interruptor apagado o parada de emergencia', { skip: unavailable(), timeout: 240000 }, () => {
  cancelLive()
  const dispatched = preparePlan()
  const jobId = dispatched.job_id
  const request = dispatched.request
  const reservation = lease(jobId)
  const token = reservation.lease_token

  server.psql(`select hive.console_revoke_plan('${USER}'::uuid, '${request}'::uuid, 'sebastisnzoth', 'revocación de prueba del contrato')`)
  assert.equal(contextFor(jobId, WORKER, token), null, 'sin autorización vigente no hay contexto')
  // Y el despacho de una tarea nueva también se niega.
  assert.throws(() => server.psql(`select hive.console_dispatch_plan_task('${USER}'::uuid, '${request}'::uuid, 'T1')`),
    /AUTHORIZATION_REQUIRED/)

  setSetting('plan_execution_authorized', 'false')
  assert.equal(contextFor(jobId, WORKER, token), null, 'con el interruptor apagado no hay contexto')
  setSetting('plan_execution_authorized', 'true')

  setSetting('emergency_stop', 'true')
  assert.equal(contextFor(jobId, WORKER, token), null, 'con la parada activa no hay contexto')
  assert.throws(() => server.psql(`select hive.console_dispatch_plan_task('${USER}'::uuid, '${request}'::uuid, 'T1')`),
    /STOPPED/)
  setSetting('emergency_stop', 'false')
})

test('se niega si el perfil del trabajo no es el del plan o si las dependencias no terminaron', { skip: unavailable(), timeout: 240000 }, () => {
  cancelLive()
  // Perfil distinto al congelado en el plan: el contexto no se sirve "lo más parecido".
  const jobId = preparePlan().job_id
  const reservation = lease(jobId)
  const token = reservation.lease_token
  server.psql(`update hive.jobs set payload = jsonb_set(payload, '{profile}', '{"key":"perfil-de-otro-departamento","revision":5}'::jsonb)
    where id = '${jobId}'`)
  assert.equal(contextFor(jobId, WORKER, token), null, 'un perfil que no es el del plan no se acepta')

  // T2 depende de T1: hasta que T1 no termine bien, no hay contexto para T2.
  const request2 = '9b1c9d20-0000-4000-8000-00000000b1a3'
  const tasks = [
    { task_key: 'T1', department_id: deptId, agent_key: agentKey, depends_on: [], status: 'PLANNED', execution_authorized: false, profile: { key: profileKey, revision: 5 } },
    { task_key: 'T2', department_id: deptId, agent_key: agentKey, depends_on: ['T1'], status: 'PLANNED', execution_authorized: false, profile: { key: profileKey, revision: 5 } },
  ]
  const plan = { version: 'stage8-plan-v1', mode: 'PLAN_ONLY', execution_authorized: false, requires_gate: true, tasks }
  server.psql(`select hive.console_save_plan('${USER}'::uuid, '${request2}'::uuid, 'Orden con dependencia', '${JSON.stringify(plan)}'::jsonb)`)
  server.psql(`select hive.console_authorize_plan('${USER}'::uuid, '${request2}'::uuid, 'sebastisnzoth', 'autorización de prueba con dependencia')`)
  // El despacho de T2 se niega mientras T1 no esté SUCCEEDED: no se adelanta trabajo.
  assert.throws(() => server.psql(`select hive.console_dispatch_plan_task('${USER}'::uuid, '${request2}'::uuid, 'T2')`),
    /DEPENDENCY_PENDING/)
  const t1 = JSON.parse(server.psql(`select hive.console_dispatch_plan_task('${USER}'::uuid, '${request2}'::uuid, 'T1')`))
  assert.equal(t1.accepted, true)
  // Aunque alguien encolara T2 a mano, el contexto seguiría negándose (no hay SUCCEEDED de T1).
  server.psql(`select hive.enqueue_job('plan:${request2}:T2', ${deptId}, '${agentKey}', 100::smallint,
    jsonb_build_object('source','plan','requested_by','${USER}','request_id','${request2}','plan_task','T2',
      'profile','{"key":"${profileKey}","revision":5}'::jsonb), now(), 1, 'orden de T2')`)
  server.psql(`update hive.jobs set state = 'LEASED', lease_owner = '${WORKER}', lease_token = 3,
    lease_expires_at = now() + interval '5 minutes' where idempotency_key = 'plan:${request2}:T2'`)
  assert.equal(contextFor(server.psql(`select id from hive.jobs where idempotency_key = 'plan:${request2}:T2'`), WORKER, 3),
    null, 'sin dependencias terminadas no hay contexto')
})

test('la firma anterior quedó revocada y el worker no lee el plan directamente', { skip: unavailable(), timeout: 120000 }, () => {
  // Dos argumentos: ya no existe.
  assert.equal(server.psql(`select to_regprocedure('hive.worker_plan_context(uuid,text)') is null`), 't')
  // El rol de ejecución sólo puede ejecutar la firma ligada al lease.
  assert.equal(server.psql(`select has_function_privilege('hive_worker', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 't')
  assert.equal(server.psql(`select has_function_privilege('public', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 'f')
  // Ni lectura directa del plan ni de las autorizaciones.
  assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.department_plans', 'SELECT')`), 'f')
  assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.plan_authorization', 'SELECT')`), 'f')
  // El despacho sigue RETENIDO: ninguna consola puede ejecutar la función.
  for (const role of ['hive_console_submit', 'hive_console_ro', 'hive_worker']) {
    assert.equal(server.psql(`select coalesce(has_function_privilege('${role}',
      'hive.console_dispatch_plan_task(uuid,uuid,text)', 'EXECUTE'), false)`), 'f', `${role} no puede despachar`)
  }
})

test('el trabajo de plan malformado no se ejecuta como orden genérica', { skip: unavailable(), timeout: 120000 }, () => {
  // Clave con prefijo de plan pero sin tarea válida: el worker la rechaza antes de gastar nada.
  const reserved = server.psql(`select hive.enqueue_job('plan:no-es-un-uuid', ${deptId}, '${agentKey}', 100::smallint,
    '{}'::jsonb, now(), 1, 'orden que parece de plan')`)
  assert.match(reserved, /job_id/)
  const malformed = server.psql(`select id from hive.jobs where idempotency_key = 'plan:no-es-un-uuid'`)
  server.psql(`update hive.jobs set state = 'LEASED', lease_owner = '${WORKER}', lease_token = 1,
    lease_expires_at = now() + interval '5 minutes' where id = '${malformed}'`)
  // Sin payload de plan, la función no devuelve contexto: la única salida es negarse.
  assert.equal(contextFor(malformed, WORKER, 1), null)
})
