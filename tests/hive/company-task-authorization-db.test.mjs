// Etapa 15, paso 1 · flujo completo de autorización por tarea sobre PostgreSQL REAL.
//
// Lo que se demuestra, con conexiones separadas y roles reales:
//   · una autorización es de UNA tarea, UN agente, UN despacho y vence (nunca global);
//   · rotar revoca sólo la concesión pendiente de esa tarea y conserva la historia consumida,
//     de modo que la decisión final deja de ser inalcanzable (el interbloqueo de la etapa 12);
//   · la decisión final exige evidencia VERIFICADA y la concesión consumida de cada tarea, y no
//     necesita —ni enciende— ningún interruptor global;
//   · la compuerta humana no se autoriza ni se despacha como trabajo;
//   · la consola no puede despachar (sigue en espera de despliegue) y el worker no lee tablas.
//
// Los trabajos y los estados de agente que se preparan aquí son FIXTURES de prueba en una base
// local efímera: declaran el estado que produciría un worker real. Ninguna función de la
// migración activa agentes, enciende interruptores ni encola trabajos.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const WRITER = 'hive_console_writer'
const WRITER_PASSWORD = 'escritura-local-harness-0123456789abcdef'
const READER = 'hive_console_ro'
const READER_PASSWORD = 'lectura-local-harness-0123456789abcdef'
const WORKER = 'hive_worker_login'
const WORKER_PASSWORD = 'worker-local-harness-0123456789abcdef'

const user = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const request = '66666666-6666-4666-8666-666666666666'
const PROMPT = 'Misión integral de la empresa: planificar, revisar, auditar y consolidar'
const PERSON = 'sebastian.zoth'

let server = null
const psql = (sql, { as = 'postgres', password = null } = {}) => {
  const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: as, PGDATABASE: 'hive' }
  if (password) env.PGPASSWORD = password
  const result = spawnSync(`${server.bin}/psql`, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', env })
  return { ok: result.status === 0, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() }
}
const must = sql => {
  const result = psql(sql)
  assert.ok(result.ok, `SETUP_FAILED: ${result.err || result.out} :: ${sql.slice(0, 140)}`)
  return result.out
}
const asWriter = sql => psql(sql, { as: WRITER, password: WRITER_PASSWORD })
const asReader = sql => psql(sql, { as: READER, password: READER_PASSWORD })
const asWorker = sql => psql(sql, { as: WORKER, password: WORKER_PASSWORD })
const sqlLiteral = text => `$t$${text}$t$`
const jsonLiteral = value => `$j$${JSON.stringify(value)}$j$::jsonb`
// UUID deterministas válidos: el nombre de la semilla se codifica en un grupo hex de 12 dígitos.
const uuid = seed => {
  const code = [...seed].map(char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 10).padEnd(10, '0')
  return `00000000-0000-4000-8000-${code}${String(seed.length).padStart(2, '0')}`
}

// El censo que la etapa 15 debe tratar bien: hugo y D1 operativos, D9 y D14 en REGISTERED.
const realCensus = DEPARTMENTS.map(department => ({
  agent_key: department.agent_key,
  department_id: department.id,
  state: department.id === 1 || department.agent_key === 'hugo' ? 'OPERATIVE' : 'REGISTERED',
}))
const knowledge = DEPARTMENTS.map(department => ({
  knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE',
}))
const mission = buildCompanyMission({ catalog: realCensus, knowledge, requestId: request, prompt: PROMPT })

const authorize = (taskKey, authorizationId, { ttl = 60, by = PERSON, reason = 'autorizo esta tarea concreta', as = 'writer' } = {}) => {
  const call = `select hive.console_company_authorize_task('${user}'::uuid,'${request}'::uuid,'${taskKey}','${authorizationId}'::uuid,${sqlLiteral(by)},${sqlLiteral(reason)},${ttl})`
  return as === 'writer' ? asWriter(call) : psql(call)
}
const dispatch = (taskKey, { as = 'postgres' } = {}) => {
  const call = `select hive.console_company_dispatch_task('${user}'::uuid,'${request}'::uuid,'${taskKey}')`
  return as === 'writer' ? asWriter(call) : psql(call)
}
const recordEvidence = (taskKey, evidenceId, as = 'writer') => {
  const call = `select hive.console_company_record_task_evidence('${user}'::uuid,'${request}'::uuid,'${taskKey}','${evidenceId}'::uuid,'ev:${request}:${taskKey}','${PERSON}')`
  return as === 'writer' ? asWriter(call) : psql(call)
}
// Fixture: el trabajo que produciría el worker real, con delegación e identidad verificadas.
const finishJob = (taskKey, result = '{"delegation":{"delegation_verified":true,"identity_status":"VERIFIED"},"text":"resultado sintético de prueba"}') => {
  must(`update hive.jobs set state = 'SUCCEEDED', result = '${result}'::jsonb, finished_at = now()
        where idempotency_key = 'plan:${request}:${taskKey}'`)
}
// Fixture: rotación de política hecha por un operador (no por una función de esta migración).
const setOperative = (fromAgent, toAgent, departmentId) => {
  must(`update hive.agents set state = 'REGISTERED' where agent_key = '${fromAgent}' and state = 'OPERATIVE' and agent_key <> 'hugo'`)
  must(`update hive.agents set state = 'OPERATIVE' where agent_key = '${toAgent}' and department_id = ${departmentId}`)
}
const phase = () => JSON.parse(psql(`select hive.console_company_mission_phase('${user}'::uuid,'${request}'::uuid)::text`).out).phase
const authorizeId = seed => uuid(seed)

const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (python3 -m venv /tmp/pgenv && /tmp/pgenv/bin/pip install pgserver)')

test('etapa 15 · autorización por tarea, rotación y decisión final sin interbloqueo', { skip: unavailable(), timeout: 300000 }, async () => {
  server = await startPostgres()
  const replica = server.psqlFile(REPLICA)
  assert.ok(replica.ok, `REPLICA_FAILED: ${replica.stderr}`)
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962', 'hive.target_database': 'hive', 'hive.confirm_first_apply': 'APLICAR',
    } })
    assert.ok(applied.ok, `MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }
  const readerLogin = server.psqlFile('hive/reader/sql/reader_login.sql', {
    psqlVars: { hive_confirm: 'APLICAR', hive_password: READER_PASSWORD, hive_login: READER },
  })
  assert.ok(readerLogin.ok, `READER_LOGIN_FAILED: ${readerLogin.stderr}`)
  must(`create role ${WRITER} login password '${WRITER_PASSWORD}' in role hive_console_submit`)
  must(`create role ${WORKER} login password '${WORKER_PASSWORD}' in role hive_worker`)

  // 1 · La migración se verifica a sí misma y no enciende nada.
  //     La réplica trae un trabajo histórico terminado (`legacy-task-0001`), que se conserva
  //     como línea base: nada de lo que sigue debe crear trabajos por su cuenta.
  const jobsBaseline = Number(must('select count(*) from hive.jobs'))
  assert.match(must('select hive.company_stage15_verify()::text'), /"version": "company-stage15-v1"/)
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'max_operative_agents'`), '1')
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline)

  // FIXTURE DE CENSO: la réplica nace con todos los agentes en REGISTERED. El operador pone
  // OPERATIVE al primer turno de la cadena (D1) y nada más. El techo de la política es dos y se
  // comprueba en cada paso; esta réplica no siembra a hugo, y la rotación lo protege por nombre.
  must(`update hive.agents set state = 'OPERATIVE' where agent_key = 'executive-orchestrator'`)
  assert.equal(must(`select count(*) from hive.agents where state = 'OPERATIVE'`), '1')
  assert.equal(Number(must(`select count(*) from hive.agents where state = 'OPERATIVE'`)) <= 2, true)

  // 2 · Registrar la misión real (PLAN_ONLY). Nace ROTATION_REQUIRED, no BLOCKED.
  assert.equal(mission.status, 'ROTATION_REQUIRED')
  const registered = asWriter(`select hive.console_company_register_mission('${user}'::uuid,'${request}'::uuid, ${sqlLiteral(PROMPT)}, ${jsonLiteral(mission)})`)
  assert.ok(registered.ok, registered.err)
  assert.equal(phase(), 'PREPARED')

  // 3 · Autorizar: la compuerta humana no se autoriza, los plazos son acotados y la tarea sin
  //     dependencia verificada se rechaza.
  assert.match(authorize('SUPER_ADMIN', authorizeId('a1')).err, /HUMAN_GATE_NOT_AUTHORIZABLE/)
  assert.match(authorize('D1_INITIAL', authorizeId('a2'), { ttl: 0 }).err, /TTL_INVALID/)
  assert.match(authorize('D1_INITIAL', authorizeId('a3'), { ttl: 1441 }).err, /TTL_INVALID/)
  assert.match(authorize('D9_QA', authorizeId('a4')).err, /DEPENDENCY_NOT_VERIFIED/)
  assert.match(authorize('D1_INITIAL', authorizeId('a5'), { by: 'executive-orchestrator' }).err, /SELF_APPROVAL/)
  assert.match(authorize('D1_INITIAL', authorizeId('a6'), { by: 'corto' }).err, /AUTHORIZER_REQUIRED/)

  const firstAuth = authorizeId('b1')
  const granted = authorize('D1_INITIAL', firstAuth)
  assert.ok(granted.ok, granted.err)
  assert.match(granted.out, /"mode": "GRANTED"/)
  assert.match(granted.out, /"scope": "SINGLE_DISPATCH"/)
  // Autorizar no enciende el interruptor ni crea trabajos.
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline)
  assert.match(authorize('D1_INITIAL', authorizeId('b2')).err, /AUTHORIZATION_ALREADY_ACTIVE/)
  // El vencimiento está acotado por la base, no por la cortesía del cliente.
  assert.equal(must(`select (expires_at - created_at) <= interval '24 hours' from hive.company_task_authorization where authorization_id = '${firstAuth}'`), 't')
  assert.equal(phase(), 'PARTIALLY_AUTHORIZED')

  // 4 · Despacho: con el interruptor global apagado no se encola nada, y la consola no puede
  //    despachar aunque quisiera (privilegio retirado: despliegue en espera).
  assert.match(dispatch('D1_INITIAL', { as: 'writer' }).err, /permission denied|denied/i)
  assert.match(dispatch('D1_INITIAL').err, /PLAN_EXECUTION_DISABLED/)
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline)

  // FIXTURE: el operador enciende el interruptor en esta base local para ejercitar el despacho.
  // Ninguna función de la migración lo hace; al final se comprueba que sigue intacto.
  must(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  assert.match(dispatch('SUPER_ADMIN').err, /HUMAN_GATE_NOT_DISPATCHABLE/)
  const dispatched = dispatch('D1_INITIAL')
  assert.ok(dispatched.ok, dispatched.err)
  assert.match(dispatched.out, /"state": "QUEUED"/)
  assert.equal(must(`select mode from hive.company_task_authorization where authorization_id = '${firstAuth}'`), 'CONSUMED')
  assert.equal(must(`select dispatch_key from hive.company_task_authorization where authorization_id = '${firstAuth}'`), `plan:${request}:D1_INITIAL`)
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline + 1)
  const deduplicated = dispatch('D1_INITIAL')
  assert.match(deduplicated.out, /"deduplicated": true/)

  // 5 · Evidencia: no se registra sin trabajo terminado, sin identidad acreditada ni sin la
  //    concesión consumida que respaldó el despacho.
  assert.match(recordEvidence('D1_INITIAL', authorizeId('c1')).err, /JOB_NOT_SUCCEEDED/)
  finishJob('D1_INITIAL', '{"delegation":{"delegation_verified":false,"identity_status":"MISMATCH"},"text":"x"}')
  assert.match(recordEvidence('D1_INITIAL', authorizeId('c2')).err, /DELEGATION_NOT_VERIFIED/)
  finishJob('D1_INITIAL', '{"delegation":{"delegation_verified":true,"identity_status":"MISMATCH"},"text":"x"}')
  assert.match(recordEvidence('D1_INITIAL', authorizeId('c3')).err, /IDENTITY_MISMATCH/)
  finishJob('D1_INITIAL')
  const evidence = recordEvidence('D1_INITIAL', authorizeId('c4'))
  assert.ok(evidence.ok, evidence.err)
  assert.match(evidence.out, /"status": "VERIFIED"/)
  assert.match(evidence.out, /"evidence_hash": "[0-9a-f]{64}"/)
  // La huella se calcula desde el trabajo; no la aporta el llamador.
  assert.equal(
    must(`select evidence_hash from hive.company_task_evidence where task_key = 'D1_INITIAL' and requested_by = '${user}'`),
    must(`select encode(sha256(convert_to(result::text,'utf8')),'hex') from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`))

  // 6 · Rotación: revoca SÓLO la concesión pendiente de la tarea y no activa a nadie.
  const d9Auth = authorizeId('d1')
  assert.ok(authorize('D9_QA', d9Auth).ok)
  // D1 ya está ejecutado y D9 tiene una concesión pendiente: la fase lo declara así.
  assert.equal(phase(), 'PARTIALLY_AUTHORIZED')
  const censusBefore = must("select string_agg(agent_key||':'||state, ',' order by agent_key) from hive.agents")
  assert.match(
    asWriter(`select hive.console_company_rotate_slot('${user}'::uuid,'${request}'::uuid,'D9_QA','${authorizeId('d9')}'::uuid,'executive-orchestrator','hugo','${PERSON}','rotación de prueba')`).err,
    /HUGO_IS_PROTECTED/)
  const rotated = asWriter(`select hive.console_company_rotate_slot('${user}'::uuid,'${request}'::uuid,'D9_QA','${authorizeId('d8')}'::uuid,'executive-orchestrator','qa-director','${PERSON}','rotación de prueba del hueco operativo')`)
  assert.ok(rotated.ok, rotated.err)
  assert.match(rotated.out, /"revoked_pending_authorizations": 1/)
  assert.match(rotated.out, /"consumed_history_preserved": 1/)
  assert.match(rotated.out, /"activates_agent": false/)
  // El censo no se movió: rotar no activa ni desactiva.
  assert.equal(must("select string_agg(agent_key||':'||state, ',' order by agent_key) from hive.agents"), censusBefore)
  // La concesión revocada no se puede consumir ni reaprobar.
  assert.equal(must(`select mode from hive.company_task_authorization where authorization_id = '${d9Auth}'`), 'REVOKED')
  assert.match(asWriter(`select hive.console_company_revoke_task_authorization('${user}'::uuid,'${request}'::uuid,'${firstAuth}'::uuid,'${PERSON}','intento de revocar historia')`).err,
    /AUTHORIZATION_ALREADY_CONSUMED/)

  // 7 · El operador rota de verdad el hueco (fixture) y se reautoriza la tarea con el agente nuevo.
  setOperative('executive-orchestrator', 'qa-director', 9)
  const d9Second = authorizeId('d2')
  assert.ok(authorize('D9_QA', d9Second).ok)
  // Con qa-director OPERATIVE el despacho pasa; el techo de dos operativos se respetó.
  assert.equal(Number(must(`select count(*) from hive.agents where state = 'OPERATIVE'`)) <= 2, true)
  const d9Dispatch = dispatch('D9_QA')
  assert.ok(d9Dispatch.ok, d9Dispatch.err)
  finishJob('D9_QA')
  assert.ok(recordEvidence('D9_QA', authorizeId('c5')).ok)

  // 8 · La decisión final sigue exigiendo las tareas restantes, una por una.
  const partial = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','${PERSON}','aprobación final de la misión integral')`)
  assert.match(partial.err, /TASKS_NOT_VERIFIED:D14_AUDIT/)
  assert.equal(/EXECUTION_AUTHORIZATION_MISSING/.test(partial.err), false, 'sin interbloqueo')
  // Dos tareas ejecutadas, dos pendientes: la fase lo dice, no se inventa «casi aprobada».
  assert.equal(phase(), 'IN_PROGRESS')

  // 9 · D14 y D1_FINAL: mismo camino, con rotación explícita entre ellos.
  setOperative('qa-director', 'internal-auditor', 14)
  assert.ok(authorize('D14_AUDIT', authorizeId('e1')).ok)
  assert.ok(dispatch('D14_AUDIT').ok)
  finishJob('D14_AUDIT')
  assert.ok(recordEvidence('D14_AUDIT', authorizeId('c6')).ok)

  setOperative('internal-auditor', 'executive-orchestrator', 1)
  assert.ok(authorize('D1_FINAL', authorizeId('e2')).ok)
  assert.ok(dispatch('D1_FINAL').ok)
  finishJob('D1_FINAL')
  assert.ok(recordEvidence('D1_FINAL', authorizeId('c7')).ok)

  // 10 · Con las cuatro evidencias y sus cuatro concesiones, la aprobación es posible SIN
  //     ninguna autorización de plan: exactamente el interbloqueo que se eliminó.
  assert.equal(must("select count(*) from hive.plan_authorization"), '0')
  assert.equal(phase(), 'AWAITING_FINAL_DECISION')
  const approved = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','${PERSON}','aprobación final con evidencia y concesiones por tarea')`)
  assert.ok(approved.ok, approved.err)
  assert.match(approved.out, /"decision": "APPROVED"/)
  assert.match(approved.out, /"requires_global_authorization": false/)
  assert.equal(phase(), 'APPROVED')
  // Decidir no enciende ni apaga el interruptor: sigue como lo dejó el fixture.
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'true')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'max_operative_agents'`), '1')

  // 11 · Con decisión final, el worker ya no recibe contexto para esa misión.
  const finalJob = must(`select id from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`)
  must(`update hive.jobs set state = 'LEASED', lease_owner = 'worker-1', lease_token = 11, lease_expires_at = now() + interval '5 minutes' where id = '${finalJob}'`)
  assert.equal(asWorker(`select hive.worker_plan_context('${finalJob}'::uuid,'worker-1',11)`).out, '')

  // 12 · Aislamiento: otro Super Admin no ve, no autoriza, no rota y no decide esta misión.
  assert.equal(asReader(`select jsonb_array_length(hive.console_company_missions('${other}'::uuid))`).out, '0')
  assert.match(psql(`select hive.console_company_authorize_task('${other}'::uuid,'${request}'::uuid,'D1_INITIAL','${authorizeId('f1')}'::uuid,'${PERSON}','intento ajeno',60)`).err, /MISSION_NOT_FOUND/)
  assert.match(psql(`select hive.console_company_rotate_slot('${other}'::uuid,'${request}'::uuid,'D9_QA','${authorizeId('f2')}'::uuid,'executive-orchestrator','qa-director','${PERSON}','intento ajeno')`).err, /MISSION_NOT_FOUND/)
  assert.match(psql(`select hive.console_company_final_decision('${other}'::uuid,'${request}'::uuid,'APPROVED','${PERSON}','intento ajeno')`).err, /MISSION_NOT_FOUND/)

  // 13 · Permisos: los lectores leen, no escriben; el worker no toca nada; la consola no ve
  //     tablas ni puede despachar.
  assert.equal(asReader(`select jsonb_array_length(hive.console_company_missions('${user}'::uuid))`).out, '1')
  assert.equal(asReader(`select count(*) from hive.company_task_authorization`).ok, false)
  assert.equal(asReader(`select hive.console_company_authorize_task('${user}'::uuid,'${request}'::uuid,'D1_FINAL','${authorizeId('f3')}'::uuid,'${PERSON}','lector',60)`).ok, false)
  assert.equal(asReader(`select hive.console_company_record_task_evidence('${user}'::uuid,'${request}'::uuid,'D1_FINAL','${authorizeId('f4')}'::uuid,'ev:x','${PERSON}')`).ok, false)
  assert.equal(asWorker(`select count(*) from hive.company_task_evidence`).ok, false)
  assert.equal(asWorker(`select count(*) from hive.company_task_authorization`).ok, false)
  assert.equal(asWorker(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','${PERSON}','worker')`).ok, false)
  assert.equal(asWriter(`select hive.console_company_dispatch_task('${user}'::uuid,'${request}'::uuid,'D1_FINAL')`).ok, false)

  // 14 · La consola representa el resultado con datos reales, no con etiquetas.
  const state = JSON.parse(asReader(`select hive.console_company_mission_state('${user}'::uuid,'${request}'::uuid)::text`).out)
  assert.equal(state.final_human_decision, 'APPROVED')
  assert.equal(state.phase, 'APPROVED')
  assert.equal(state.evidence_state, 'HAS_DELEGATED_EVIDENCE')
  // Cinco concesiones: D1, D9 (revocada por la rotación), D9 reautorizada, D14 y D1_FINAL.
  assert.equal(state.task_authorizations.length, 5, 'cada concesión, incluida la revocada, queda en el historial')
  assert.equal(state.task_authorizations.filter(entry => entry.mode === 'CONSUMED').length, 4)
  assert.equal(state.task_authorizations.some(entry => entry.task_key === 'D9_QA' && entry.mode === 'REVOKED'), true)
  assert.equal(state.task_evidence.filter(entry => entry.status === 'VERIFIED').length, 4)
  assert.equal(state.rotations.length, 1)
  assert.equal(state.tasks.filter(task => task.kind === 'AGENT_TASK').every(task => task.evidence_status === 'VERIFIED'), true)
  assert.equal(state.execution_authorized_now, true, 'el interruptor lo encendió el fixture, no las funciones')
  assert.equal(state.blockers.includes('MISSION_BLOCKED'), false)

  await server.stop()
  server = null
})
