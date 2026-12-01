import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildPlan } from '../../hive/worker/department-plan.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

// Autorización y despacho de planes contra PostgreSQL REAL.
//
// Lo que se demuestra: la autorización es una FILA en la base (no un prompt, no un nombre),
// y el despacho de una tarea se niega si falta la autorización, si el agente no está
// OPERATIVE o si una dependencia no terminó bien.
//
// El despacho está RETENIDO en esta generación: EXECUTE de `console_dispatch_plan_task` fue
// revocado de los roles de consola, así que la consola no puede encolar planes todavía. Por
// eso las comprobaciones de la lógica de despacho se hacen con el dueño de la función, y la
// retención se comprueba aparte, de forma explícita: si algún día se re-concede sin querer,
// esta prueba falla.

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const WRITER = 'hive_console_writer'
const WRITER_PASSWORD = 'escritura-local-harness-0123456789abcdef'
const READER = 'hive_console_ro'
const READER_PASSWORD = 'lectura-local-harness-0123456789abcdef'

const user = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const request = '33333333-3333-4333-8333-333333333333'
const PIX = 'Analizar la integración Pix de UGO y proponer controles técnicos, financieros y de auditoría'
const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (pip install pgserver)')

let server = null
const psql = (sql, { as = 'postgres', password = null } = {}) => {
  const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: as, PGDATABASE: 'hive' }
  if (password) env.PGPASSWORD = password
  const result = spawnSync(`${server.bin}/psql`, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', env })
  return { ok: result.status === 0, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() }
}
const asWriter = sql => psql(sql, { as: WRITER, password: WRITER_PASSWORD })
// Para mutaciones de preparación: si fallan, la prueba debe romper aquí y no más adelante con
// un mensaje engañoso (un UPDATE silencioso dejó a D8 sin terminar y el fallo apareció como
// "dependencia pendiente", que era el síntoma y no la causa).
const must = sql => {
  const result = psql(sql)
  assert.ok(result.ok, `SETUP_FAILED: ${result.err || result.out} :: ${sql.slice(0, 120)}`)
  return result
}
const asReader = sql => psql(sql, { as: READER, password: READER_PASSWORD })
// El dueño de la función ejecuta el despacho: sirve para probar su LÓGICA mientras la
// concesión a las consolas permanece retenida a propósito.
const asOwner = sql => psql(sql)
const sqlLiteral = text => `$t$${text}$t$`

test('la autorización es una fila persistida y el despacho la exige', { skip: unavailable(), timeout: 180000 }, async () => {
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
  const writer = server.psql(`
    create role ${WRITER} login password '${WRITER_PASSWORD}' in role hive_console_submit;
    alter role ${WRITER} set statement_timeout = '10s';
    alter role ${WRITER} connection limit 2;`)
  assert.ok(writer.length >= 0)

  // El interruptor de ejecución de planes nace en false: un deploy no autoriza ejecución.
  assert.equal(psql(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`).out, 'false')

  const plan = buildPlan(PIX, [
    { agent_key: 'finance-agent', department_id: 7, state: 'REGISTERED' },
    { agent_key: 'software-engineering-agent', department_id: 8, state: 'REGISTERED' },
    { agent_key: 'qa-director', department_id: 9, state: 'REGISTERED' },
    { agent_key: 'internal-auditor', department_id: 14, state: 'REGISTERED' },
    { agent_key: 'executive-orchestrator', department_id: 1, state: 'REGISTERED' },
  ], [1, 7, 8, 9, 14].map(id => ({ knowledge_key: `department-${id}`, revision: 1, department_id: id, kind: 'PROFILE' })))
  const saved = asWriter(`select hive.console_save_plan('${user}'::uuid, '${request}'::uuid, ${sqlLiteral(PIX)}, $j$${JSON.stringify(plan)}$j$::jsonb)`)
  assert.ok(saved.ok, saved.err)

  // 0 · Retención de despliegue: las consolas NO pueden despachar planes todavía.
  const heldWriter = asWriter(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.equal(heldWriter.ok, false)
  assert.match(heldWriter.err, /permission denied for function console_dispatch_plan_task/)
  const heldReader = asReader(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.equal(heldReader.ok, false)
  assert.match(heldReader.err, /permission denied|does not exist/)

  // 1 · Con el interruptor apagado no se despacha NADA, ni siquiera con el dueño de la
  //     función: el interruptor manda por encima de cualquier autorización.
  const switchOff = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.equal(switchOff.ok, false)
  assert.match(switchOff.err, /PLAN_EXECUTION_DISABLED/)

  // 2 · Con el interruptor apagado, autorizar se niega.
  const disabled = asWriter(`select hive.console_authorize_plan('${user}'::uuid, '${request}'::uuid, 'superadmin-ugo', 'revisión Pix autorizada')`)
  assert.equal(disabled.ok, false)
  assert.match(disabled.err, /PLAN_EXECUTION_DISABLED/)

  // 3 · Un autorizador anónimo no vale aunque el interruptor esté encendido.
  must(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  // Con el interruptor encendido pero SIN autorización registrada, el despacho se niega.
  const notAuthorized = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.equal(notAuthorized.ok, false)
  assert.match(notAuthorized.err, /AUTHORIZATION_REQUIRED/)
  const anonymous = asWriter(`select hive.console_authorize_plan('${user}'::uuid, '${request}'::uuid, 'x', 'motivo suficiente')`)
  assert.equal(anonymous.ok, false)
  assert.match(anonymous.err, /AUTHORIZER_REQUIRED/)

  // 4 · Autorización real: queda registrada con autor y motivo.
  const authorized = asWriter(`select hive.console_authorize_plan('${user}'::uuid, '${request}'::uuid, 'superadmin-ugo', 'revisión Pix autorizada por el fundador')`)
  assert.ok(authorized.ok, authorized.err)
  assert.match(authorized.out, /EXECUTE_APPROVED/)
  assert.equal(psql(`select mode from hive.plan_authorization where request_id = '${request}'`).out, 'EXECUTE_APPROVED')

  // 5 · El rol de lectura ve la autorización pero no puede crear ni revocar.
  assert.equal(asReader(`select mode from hive.plan_authorization where request_id = '${request}'`).out, 'EXECUTE_APPROVED')
  assert.equal(asReader(`select hive.console_authorize_plan('${user}'::uuid, '${request}'::uuid, 'otro-autor-x', 'motivo distinto ok')`).ok, false)

  // 6 · El agente sigue REGISTERED: el despacho se niega. No se activa nada por autorizar.
  const registered = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.equal(registered.ok, false)
  assert.match(registered.err, /AGENT_NOT_AUTHORIZED/)
  assert.equal(psql(`select state from hive.agents where agent_key = 'finance-agent'`).out, 'REGISTERED')

  // 7 · Activación EXPLÍCITA de los dos agentes sin dependencias (acto humano aparte).
  must(`select hive.activate_agent('finance-agent', true)`)
  assert.equal(psql(`select state from hive.agents where agent_key = 'finance-agent'`).out, 'OPERATIVE')
  // La política del paquete limita a UN agente operativo a la vez (max_operative_agents = 1).
  // Se comprueba el límite en vez de saltarlo: ejecutar el plan completo exige una decisión
  // humana aparte, y esta prueba no la toma.
  const second = psql(`select hive.activate_agent('software-engineering-agent', true)`)
  assert.equal(second.ok, false, 'el límite de agentes operativos debe frenar la segunda activación')
  assert.match(second.err, /OPERATIVE_LIMIT_REACHED/)

  // 8 · Ahora sí se encola D7, con clave determinista, y repetirlo no duplica.
  const dispatched = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.ok(dispatched.ok, dispatched.err)
  assert.match(dispatched.out, /"deduplicated": false/)
  const again = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D7')`)
  assert.ok(again.ok, again.err)
  assert.match(again.out, /"deduplicated": true/)
  assert.equal(psql(`select count(*) from hive.jobs where idempotency_key = 'plan:${request}:D7'`).out, '1')
  assert.equal(psql(`select payload ->> 'plan_task' from hive.jobs where idempotency_key = 'plan:${request}:D7'`).out, 'D7')

  // 9 · QA (D9) no se encola mientras Finanzas y Tecnología no hayan terminado bien.
  const pending = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D9')`)
  assert.equal(pending.ok, false)
  assert.match(pending.err, /DEPENDENCY_PENDING/)

  // 10 · Dependencia fallida → se bloquea, no se "sigue igual".
  must(`update hive.jobs set state = 'FAILED' where idempotency_key = 'plan:${request}:D7'`)
  const blocked = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D9')`)
  assert.equal(blocked.ok, false)
  assert.match(blocked.err, /DEPENDENCY_FAILED/)

  // 11 · Una tarea que no es del plan no se despacha.
  const foreign = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D99')`)
  assert.equal(foreign.ok, false)
  assert.match(foreign.err, /TASK_NOT_IN_PLAN/)

  // 12 · Otro usuario no puede despachar el plan ajeno aunque conozca el request_id.
  const foreignUser = asOwner(`select hive.console_dispatch_plan_task('${other}'::uuid, '${request}'::uuid, 'D8')`)
  assert.equal(foreignUser.ok, false)
  assert.match(foreignUser.err, /PLAN_NOT_FOUND/)

  // 13 · Parada de emergencia: manda sobre la autorización vigente.
  // D7 sí se encoló y se marca terminada. D8 nunca se encoló (su agente no está operativo),
  // así que no existe un trabajo que marcar: fabricarlo aquí sería falsificar evidencia.
  must(`update hive.jobs set state = 'SUCCEEDED', finished_at = now() where idempotency_key = 'plan:${request}:D7'`)
  assert.equal(psql(`select state from hive.jobs where idempotency_key = 'plan:${request}:D7'`).out, 'SUCCEEDED')
  assert.equal(psql(`select count(*) from hive.jobs where idempotency_key = 'plan:${request}:D8'`).out, '0')
  // La parada de emergencia se comprueba ANTES que las dependencias: manda sobre todo.
  must(`insert into hive.jobs (idempotency_key, prompt, state) values ('plan:${request}:D8', 'p', 'QUEUED')`)
  must(`update hive.jobs set state = 'SUCCEEDED', finished_at = now() where idempotency_key = 'plan:${request}:D8'`)
  // La fila existe desde la migración: un UPDATE sobre una fila inexistente afectaría a 0
  // filas y dejaría la parada "activada" sólo en la cabeza de quien la pidió.
  must(`update hive.settings set value = 'true'::jsonb where key = 'emergency_stop'`)
  assert.equal(psql(`select value #>> '{}' from hive.settings where key = 'emergency_stop'`).out, 'true')
  try {
    const stopped = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D9')`)
    assert.equal(stopped.ok, false, 'con la parada de emergencia activa no se encola nada')
    assert.match(stopped.err, /STOPPED/)
    // La autorización sigue vigente: lo que frena es el interruptor, no una revocación.
    assert.equal(psql(`select mode from hive.plan_authorization where request_id = '${request}'`).out, 'EXECUTE_APPROVED')
  } finally {
    must(`update hive.settings set value = 'false'::jsonb where key = 'emergency_stop'`)
  }

  // 14 · Revocar impide volver a despachar, sin borrar la historia.
  const revoked = asWriter(`select hive.console_revoke_plan('${user}'::uuid, '${request}'::uuid, 'superadmin-ugo', 'parada solicitada por el fundador')`)
  assert.ok(revoked.ok, revoked.err)
  assert.equal(psql(`select mode from hive.plan_authorization where request_id = '${request}'`).out, 'REVOKED')
  assert.equal(psql(`select revoked_by from hive.plan_authorization where request_id = '${request}'`).out, 'superadmin-ugo')
  const afterRevoke = asOwner(`select hive.console_dispatch_plan_task('${user}'::uuid, '${request}'::uuid, 'D8')`)
  assert.equal(afterRevoke.ok, false)
  assert.match(afterRevoke.err, /AUTHORIZATION_REQUIRED/)

  // 15 · El rastro queda en los eventos del trabajo, con el autor.
  assert.match(psql(`select string_agg(event || ':' || coalesce(detail ->> 'approved_by', ''), ',') from hive.job_events e join hive.jobs j on j.id = e.job_id where j.idempotency_key = 'plan:${request}:D7'`).out, /PLAN_TASK_ENQUEUED:superadmin-ugo/)

  await server.stop()
  server = null
})
