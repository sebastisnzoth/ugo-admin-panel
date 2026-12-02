// Etapa 15, paso 2 · la preparación de la misión en TEST se prueba contra PostgreSQL REAL.
//
// Prueba el mismo código que se ejecutará contra Neon TEST (`scripts/hive/stage15-neon-mission.mjs`):
// lectura del censo real, negativa cuando falta la identidad del Super Admin, registro idempotente y
// comprobación de que no se creó ningún trabajo ni se encendió ningún interruptor.
//
// Local y efímero: no conecta a Neon, no usa red, no consume inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { STAGE15_MISSION_REQUEST_ID } from '../../scripts/hive/declared-test-state.mjs'
import { planPreparation, readState, registerMission } from '../../scripts/hive/stage15-neon-mission.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const HARDENING = ['hive/runtime/stage11-rotate-agent.sql', 'hive/runtime/stage15-test-hardening.sql', 'hive/runtime/stage15-operator-and-identity.sql']
const USER = '11111111-1111-4111-8111-111111111111'
const PERSON = 'sebastian.zoth'

let server = null
const env = () => ({
  ...process.env,
  HIVE_TEST_PSQL_BIN: `${server.bin}/psql`,
  PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: 'postgres', PGDATABASE: 'hive',
})
const psql = sql => server.psql(sql)
const knowledge = DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE' }))
const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (python3 -m venv /tmp/pgenv && /tmp/pgenv/bin/pip install pgserver)')

test('etapa 15 paso 2 · misión integral preparada con el censo real e identidad legítima', { skip: unavailable(), timeout: 300000 }, async () => {
  server = await startPostgres()
  assert.ok(server.psqlFile(REPLICA).ok, 'REPLICA_FAILED')
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: { 'hive.target_project': 'dry-heart-24391962', 'hive.target_database': 'hive', 'hive.confirm_first_apply': 'APLICAR' } })
    assert.ok(applied.ok, `MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }
  for (const file of HARDENING) {
    const applied = server.psqlFile(file)
    assert.ok(applied.ok, `HARDENING_FAILED ${file}: ${applied.stderr}`)
  }

  // Censo real declarado, como el de Neon TEST: los 13 agentes existen, D1 y hugo operativos y el
  // resto REGISTERED (con perfil y sin trabajo demostrado). Un departamento sin agente figuraría
  // como MISSING y la misión se declararía bloqueada: eso también es correcto, pero no es el estado
  // de TEST y no es lo que se prueba aquí.
  for (const department of DEPARTMENTS) {
    psql(`insert into hive.agents(agent_key, name, department_id, state) values
      ('${department.agent_key}', '${department.name.replace(/'/g, "''")}', ${department.id}, 'REGISTERED')
      on conflict (agent_key) do update set department_id = ${department.id}`)
  }
  psql(`insert into hive.agents(agent_key, name, department_id, state) values ('hugo','Hugo',1,'OPERATIVE') on conflict (agent_key) do nothing`)
  psql(`update hive.agents set state = 'OPERATIVE' where agent_key = 'executive-orchestrator'`)
  psql(`update hive.agents set state = 'REGISTERED' where agent_key not in ('executive-orchestrator','hugo') and department_id in (1,9,14)`)

  // 1 · Sin identidad registrada no se puede preparar la misión: se niega, no inventa.
  const beforeOperator = readState({ env: env(), userId: USER })
  assert.ok(beforeOperator.ok, beforeOperator.detail)
  const refused = planPreparation({ state: beforeOperator.state, userId: USER })
  assert.equal(refused.can_register, false)
  assert.deepEqual(refused.blockers, ['OPERATOR_NOT_REGISTERED'])
  assert.equal(registerMission({ plan: refused, env: env() }).ok, false)

  // 2 · El censo real entra tal cual: D9 y D14 son rotación pendiente, no bloqueo.
  assert.equal(refused.mission.mode, 'PLAN_ONLY')
  assert.equal(refused.mission.status, 'ROTATION_REQUIRED')
  assert.equal(refused.audit.ok, true, refused.audit.problems.join(','))
  assert.equal(refused.readiness.executable, false)
  assert.equal(refused.readiness.awaiting_rotation, true)
  const availability = Object.fromEntries(refused.mission.tasks.map(task => [task.task_key, task.availability]))
  assert.equal(availability.D1_INITIAL, 'OPERATIVE')
  assert.equal(availability.D9_QA, 'ROTATABLE')
  assert.equal(availability.D14_AUDIT, 'ROTATABLE')
  assert.equal(refused.mission.tasks.at(-1).task_key, 'SUPER_ADMIN')

  // 3 · Con el Super Admin registrado, la preparación queda lista.
  // `server.psql` devuelve el texto plano y lanza si el SQL falla: registrar al operador debe poder.
  assert.match(String(psql(`select hive.register_console_operator('${USER}'::uuid,'${PERSON}','SUPER_ADMIN')`)), /sebastian\.zoth/)
  const read = readState({ env: env(), userId: USER })
  assert.equal(read.state.operator.display_name, PERSON)
  assert.equal(read.state.operator.role, 'SUPER_ADMIN')
  const plan = planPreparation({ state: read.state, userId: USER })
  assert.deepEqual(plan.blockers, [])
  assert.equal(plan.can_register, true)
  assert.equal(plan.already_registered, false)

  // 4 · Registro idempotente, sin trabajos ni interruptores encendidos.
  const jobsBefore = Number(psql('select count(*) from hive.jobs'))
  const registered = registerMission({ plan, env: env() })
  assert.ok(registered.ok, registered.detail ?? registered.code)
  assert.match(registered.result, /"request_id": "f47501a0-f55a-43eb-a070-810f5cbb77c1"|"mode": "PLAN_ONLY"/)
  const after = readState({ env: env(), userId: USER })
  assert.equal(after.state.mission_exists, true)
  assert.equal(after.state.plan_exists, true)
  assert.equal(Number(after.state.mission_jobs), 0)
  assert.equal(Number(psql('select count(*) from hive.jobs')), jobsBefore)
  assert.equal(after.state.settings.plan_execution_authorized, false)
  assert.equal(after.state.settings.emergency_stop, false)
  assert.equal(after.state.phase, 'PREPARED')

  // Segunda ejecución: no duplica ni falla.
  const again = planPreparation({ state: after.state, userId: USER })
  assert.equal(again.already_registered, true)
  assert.equal(again.can_register, false)
  assert.equal(registerMission({ plan: again, env: env() }).ok, false)

  // 5 · El interruptor de ejecución encendido impide registrar: no se prepara nada sobre un
  //     sistema que ya está ejecutando.
  psql(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  const switched = planPreparation({ state: readState({ env: env(), userId: USER }).state, userId: USER })
  assert.ok(switched.blockers.includes('EXECUTION_SWITCH_ON'))
  psql(`update hive.settings set value = 'false'::jsonb where key = 'plan_execution_authorized'`)

  // 6 · El plan registrado es exactamente el que el informe del paso 1 describe.
  const stored = JSON.parse(psql(`select plan::text from hive.department_plans where request_id = '${STAGE15_MISSION_REQUEST_ID}' and requested_by = '${USER}'`))
  const expected = buildCompanyMission({ catalog: plan.census, knowledge: plan.knowledge, requestId: STAGE15_MISSION_REQUEST_ID, prompt: plan.prompt })
  assert.deepEqual(stored.tasks.map(task => task.task_key), expected.tasks.map(task => task.task_key))
  assert.equal(stored.mode, 'PLAN_ONLY')
  assert.equal(stored.execution_authorized, false)
  assert.equal(stored.jobs_enqueued, 0)
  assert.equal(stored.inference, 0)

  await server.stop()
  server = null
})

test.after(() => { if (server) return server.stop() })
