// Migraciones sobre una base EXISTENTE, no sobre una instalación nueva.
//
// Neon TEST ya tiene historia: trabajos terminados, un agente operativo, cuotas, concesiones,
// conocimiento versionado y una autorización vigente. Aplicar el paquete encima no puede
// reescribir nada de eso. Una instalación limpia demuestra que el paquete CREA; esto demuestra
// que no DESTRUYE — que es lo que de verdad se necesita para tocar una base con historia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'
import { postgresAvailable, startPostgres, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

const ROOT = resolve('.')
const skip = postgresAvailable() ? false : 'POSTGRES_BIN_UNAVAILABLE'
const VARS = {
  'hive.target_project': 'dry-heart-24391962',
  'hive.target_database': 'hive',
  'hive.confirm_first_apply': 'APLICAR',
}
const USER = '12121212-3434-4545-8686-787878787878'
const REQUEST = '56565656-7878-4949-8a8a-b0b0b0b0b0b0'

const must = (ok, stderr, what) => { if (!ok) throw new Error(`SETUP_FAILED ${what}: ${stderr}`) }

/** Deja la base como estaba Neon TEST antes de esta sesión: paquete hasta 11b, con historia. */
function seedExistingBase(server) {
  const stopped = migrationFiles(ROOT).filter(file => !file.includes('11c_'))
  for (const file of stopped) {
    const applied = server.psqlFile(file, { vars: VARS })
    must(applied.ok, applied.stderr, file)
  }
  // Un trabajo que terminó bien, con su efecto y su evento: historial real.
  server.psql(`select hive.enqueue_job('plan:${REQUEST}:D7', 7, 'finance-agent', 100::smallint, '{}'::jsonb, now(), 3, 'orden histórica')`)
  server.psql(`select hive.activate_agent('finance-agent', true)`) // el agente del trabajo
  const jobId = server.psql(`select id from hive.jobs where idempotency_key = 'plan:${REQUEST}:D7'`)
  server.psql(`update hive.jobs set state = 'LEASED', lease_owner = 'worker-historico',
      lease_token = 1, lease_expires_at = now() + interval '1 hour' where id = '${jobId}'`)
  const done = server.psql(`select hive.complete_job('${jobId}'::uuid, 'worker-historico', 1::bigint,
      '{"text":"dictamen histórico","provider":"mock"}'::jsonb, 'job:historico:complete') ->> 'ok'`)
  must(done === 'true', done, 'complete_job histórico')

  // Conocimiento versionado y una configuración que NO puede cambiar de valor.
  server.psql(`insert into hive.knowledge_revision(knowledge_key, revision, department_id, kind, body, source, verification, author)
    values ('department-finance', 7, 7, 'PROFILE', 'perfil vigente en producción', 'neon-test', 'VERIFIED', 'operador')`)

  // Un plan ya autorizado por una persona: la migración no puede revocarlo ni reescribirlo.
  const plan = JSON.stringify({
    version: 'stage8-plan-v1', mode: 'PLAN_ONLY', execution_authorized: false, requires_gate: true,
    tasks: [{ task_key: 'D7', department_id: 7, agent_key: 'finance-agent', depends_on: [], status: 'PLANNED', execution_authorized: false }],
  })
  server.psql(`select hive.console_save_plan('${USER}'::uuid, '${REQUEST}'::uuid, 'orden autorizada antes de migrar', '${plan}'::jsonb)`)
  // La autorización sólo se puede registrar con el interruptor habilitado: se habilita, se
  // autoriza y se vuelve a cerrar, que es exactamente como queda una base con historia real.
  server.psql(`insert into hive.settings(key, value) values ('plan_execution_authorized', 'true'::jsonb)
    on conflict (key) do update set value = 'true'::jsonb`)
  server.psql(`select hive.console_authorize_plan('${USER}'::uuid, '${REQUEST}'::uuid, 'sebastisnzoth', 'autorización previa a la migración')`)
  server.psql(`insert into hive.settings(key, value) values ('plan_execution_authorized', 'false'::jsonb)
    on conflict (key) do update set value = 'false'::jsonb`)
  // Después de autorizar, el operador aprieta la parada. Migrar no puede volver a habilitar
  // ejecución ni revocar la autorización: son dos hechos humanos que el paquete debe respetar.
  server.psql(`insert into hive.settings(key, value) values ('emergency_stop', 'true'::jsonb)
    on conflict (key) do update set value = 'true'::jsonb`)
  server.psql(`insert into hive.settings(key, value) values ('emergency_stop_code', '"PARADA_OPERADOR"'::jsonb)
    on conflict (key) do update set value = '"PARADA_OPERADOR"'::jsonb`)
  return { jobId }
}

const facts = server => ({
  fingerprint: server.psql(`select value from hive.meta where key = 'destination_fingerprint'`),
  jobs: server.psql(`select count(*) from hive.jobs`),
  jobStates: server.psql(`select string_agg(id || ':' || state || ':' || coalesce(status,'-'), ',' order by id) from hive.jobs`),
  jobResult: server.psql(`select result->>'text' from hive.jobs where idempotency_key = 'plan:${REQUEST}:D7'`),
  agents: server.psql(`select string_agg(agent_key || ':' || state, ',' order by agent_key) from hive.agents`),
  operative: server.psql(`select count(*) from hive.agents where state = 'OPERATIVE'`),
  settings: server.psql(`select string_agg(key || '=' || coalesce(value::text, 'null'), ',' order by key) from hive.settings`),
  knowledge: server.psql(`select string_agg(knowledge_key || '@' || revision || ':' || verification, ',' order by knowledge_key, revision) from hive.knowledge_revision`),
  authorization: server.psql(`select string_agg(mode || ':' || approved_by, ',' order by approved_by) from hive.plan_authorization`),
  plans: server.psql(`select count(*) from hive.department_plans`),
  effects: server.psql(`select count(*) from hive.job_effects`),
  events: server.psql(`select count(*) from hive.job_events`),
})

test('aplicar el paquete sobre una base con historia no reescribe nada', { skip, timeout: 240000 }, async () => {
  const server = await startPostgres()
  try {
    seedExistingBase(server)
    const before = facts(server)
    // La parada de emergencia estaba ACTIVA antes de migrar: debe seguir activa. Reactivarla
    // por una migración sería reabrir ejecución sin decisión humana.
    assert.match(before.settings, /emergency_stop=true/)
    assert.equal(before.operative, '1')

    const applied = spawnSync('bash', ['hive/neon/apply.sh', 'apply'], {
      encoding: 'utf8', cwd: ROOT,
      env: { ...process.env, PATH: `${server.bin}:${process.env.PATH}`,
        HIVE_TEST_DATABASE_URL: `host=127.0.0.1 port=${server.port} user=postgres dbname=hive` },
      maxBuffer: 64 * 1024 * 1024,
    })
    assert.equal(applied.status, 0, `apply sobre base existente falló:\n${applied.stderr}\n${applied.stdout}`)

    const after = facts(server)
    // 1 · Nada de la historia cambia: ni huella, ni trabajos, ni estados, ni resultados.
    for (const key of ['fingerprint', 'jobs', 'jobStates', 'jobResult', 'agents', 'operative',
      'knowledge', 'effects', 'events', 'plans', 'authorization']) {
      assert.equal(after[key], before[key], `${key} cambió al migrar:\nantes: ${before[key]}\nnow:   ${after[key]}`)
    }
    // 2 · La autorización previa sigue vigente y el interruptor sigue en true.
    assert.match(after.authorization, /EXECUTE_APPROVED:sebastisnzoth/)
    assert.match(after.settings, /emergency_stop=true/)
    assert.match(after.settings, /plan_execution_authorized=false/)
    assert.match(after.settings, /emergency_stop_code="PARADA_OPERADOR"/)
    // 3 · La cuota no se toca (no se sube ni se baja por migrar).
    assert.match(after.settings, /max_operative_agents=1/)
    assert.equal(after.operative, '1')

    // 4 · Lo nuevo SÍ está, una sola vez cada cosa.
    assert.equal(server.psql(`select count(*) from hive.settings where key = 'emergency_stop'`), '1')
    assert.equal(server.psql(`select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'hive' and p.proname = 'worker_plan_context'`), '1')
    assert.equal(server.psql(`select count(*) from information_schema.tables
      where table_schema = 'hive' and table_name = 'plan_authorization'`), '1')
    // Sin plan ni tarea, la función no inventa contexto.
    // Sin un trabajo reservado no hay contexto que sirva la firma ligada al lease.
    assert.equal(server.psql(`select coalesce(hive.worker_plan_context('${REQUEST}'::uuid, 'worker-x', 1)::text, 'NULL')`), 'NULL')
    // La firma vieja de dos argumentos ya no existe: pedir el contexto de un plan ajeno por
    // request + tarea dejó de ser posible.
    assert.equal(server.psql(`select to_regprocedure('hive.worker_plan_context(uuid,text)') is null`), 't')

    // 5 · Permisos: el rol de ejecución no gana escritura ni lectura directa de tablas nuevas.
    assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.department_plans', 'SELECT')`), 'f')
    assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.job_quality_review', 'SELECT')`), 'f')
    assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.plan_authorization', 'SELECT')`), 'f')
    assert.equal(server.psql(`select has_function_privilege('hive_worker', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 't')
    assert.equal(server.psql(`select has_function_privilege('public', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 'f')
    // El despacho sigue RETENIDO: la consola de escritura no puede encolar tareas de plan.
    assert.equal(server.psql(`select coalesce(has_function_privilege('hive_console_submit',
      'hive.console_dispatch_plan_task(uuid,uuid,text)', 'EXECUTE'), false)`), 'f')
    assert.equal(server.psql(`select has_table_privilege('hive_worker', 'hive.jobs', 'UPDATE')`), 'f')

    // 6 · Una segunda aplicación tampoco altera la historia (idempotencia sobre base viva).
    const twice = spawnSync('bash', ['hive/neon/apply.sh', 'apply'], {
      encoding: 'utf8', cwd: ROOT,
      env: { ...process.env, PATH: `${server.bin}:${process.env.PATH}`,
        HIVE_TEST_DATABASE_URL: `host=127.0.0.1 port=${server.port} user=postgres dbname=hive` },
      maxBuffer: 64 * 1024 * 1024,
    })
    assert.equal(twice.status, 0, `segunda aplicación falló:\n${twice.stderr}`)
    const twiceFacts = facts(server)
    for (const key of Object.keys(before)) assert.equal(twiceFacts[key], after[key], `${key} cambió en la segunda aplicación`)
  } finally {
    await server.stop()
  }
})
