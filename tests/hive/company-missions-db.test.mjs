import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

// Etapa 12 contra PostgreSQL REAL (no un motor embebido que serializa todo).
//
// Se demuestra, sobre la réplica del esquema de Neon TEST y con conexiones separadas:
//   · la migración 12 aplica y su verificación interna pasa;
//   · registrar una misión real (generada por el módulo de la etapa 10) persiste y NO autoriza,
//     NO enciende el interruptor y NO crea trabajos;
//   · las lecturas están acotadas al usuario: otro Super Admin no ve la misión ajena;
//   · la decisión humana final está separada de la autorización de ejecución y no la sustituye;
//   · hallazgos y recuperación exigen evidencia y respetan el reintento único;
//   · el contexto del worker se niega (NULL) si falta el registro, si hay decisión final o si
//     hay un hallazgo HIGH/BLOCKER abierto en esa tarea.

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const WRITER = 'hive_console_writer'
const WRITER_PASSWORD = 'escritura-local-harness-0123456789abcdef'
const READER = 'hive_console_ro'
const READER_PASSWORD = 'lectura-local-harness-0123456789abcdef'
const WORKER = 'hive_worker_login'
const WORKER_PASSWORD = 'worker-local-harness-0123456789abcdef'

const user = '11111111-1111-4111-8111-111111111111'
const other = '22222222-2222-4222-8222-222222222222'
const request = '33333333-3333-4333-8333-333333333333'
const PROMPT = 'Analizar la integración Pix y proponer controles de QA, auditoría y finanzas'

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

const catalogOf = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledgeOf = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
// El escenario simula el estado operativo de TEST (tres agentes de la cadena OPERATIVE). El
// catálogo del plan se construye con ese estado para que la misión no nazca BLOCKED; la base se
// prepara abajo con un UPDATE directo, que es fixture de prueba y no una activación de política.
const mission = buildCompanyMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1), requestId: request, prompt: PROMPT })

const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (python3 -m venv /tmp/pgenv && /tmp/pgenv/bin/pip install pgserver)')

const registerMission = (plan = mission, { as = 'writer' } = {}) => {
  const call = `select hive.console_company_register_mission('${user}'::uuid, '${request}'::uuid, ${sqlLiteral(PROMPT)}, ${jsonLiteral(plan)})`
  return as === 'writer' ? asWriter(call) : psql(call)
}

test('etapa 12 · misiones persistentes, decisiones separadas y contexto de worker endurecido', { skip: unavailable(), timeout: 300000 }, async () => {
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

  // Roles de consola y un login de worker (para probar el contexto ligado al lease).
  must(`create role ${WRITER} login password '${WRITER_PASSWORD}' in role hive_console_submit`)
  must(`create role ${WORKER} login password '${WORKER_PASSWORD}' in role hive_worker`)
  must(`alter role ${WRITER} set statement_timeout = '10s'`)
  // Fixture de prueba: la cadena de la empresa opera con sus tres agentes OPERATIVE. No se
  // toca `max_operative_agents` ni el interruptor de ejecución.
  must(`update hive.agents set state = 'OPERATIVE' where agent_key in ('executive-orchestrator','qa-director','internal-auditor')`)

  // 0 · La verificación interna de la migración no tiene nada abierto.
  const verify = psql(`select hive.company_stage12_verify()::text`)
  assert.ok(verify.ok, verify.err)
  const checks = JSON.parse(verify.out).checks
  assert.deepEqual(checks.filter(check => check.ok !== true), [], 'la verificación de la migración 12 debe pasar entera')
  // La migración no toca los interruptores: el de ejecución sigue apagado en un destino limpio
  // y la parada de emergencia también (lo garantiza la prueba de historia, no una aserción aquí).
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'emergency_stop'`), 'false')
  assert.equal(checks.some(check => check.name === 'emergency_stop_off'), false)

  // 1 · Registrar la misión real: persiste, no autoriza, no enciende nada, no crea trabajos.
  const registered = registerMission()
  assert.ok(registered.ok, registered.err)
  assert.match(registered.out, /"persisted": true/)
  assert.match(registered.out, /"execution_authorized": false/)
  assert.equal(must(`select count(*) from hive.company_missions where request_id = '${request}'`), '1')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')
  assert.equal(must(`select count(*) from hive.jobs where payload->>'request_id' = '${request}'`), '0')

  // 2 · Planes manipulados: se rechazan por su código, no "se aceptan y luego se ven".
  const forged = structuredClone(mission)
  forged.execution_authorized = true
  assert.match(registerMission(forged).err, /INVALID_COMPANY_PLAN/)

  const fourTasks = structuredClone(mission)
  fourTasks.tasks.pop()
  assert.match(registerMission(fourTasks).err, /INVALID_TASK_COUNT/)

  const badDep = structuredClone(mission)
  badDep.tasks[2].depends_on = ['D1_INITIAL']
  assert.match(registerMission(badDep).err, /INVALID_TASK:D14_AUDIT/)

  const badEvidence = structuredClone(mission)
  badEvidence.tasks[1].evidence_ref = 'ev:otra-cosa'
  assert.match(registerMission(badEvidence).err, /INVALID_TASK:D9_QA/)

  const duplicated = structuredClone(mission)
  duplicated.tasks[1].task_id = duplicated.tasks[0].task_id
  assert.match(registerMission(duplicated).err, /DUPLICATE_TASK_ID/)

  const gateWithAgent = structuredClone(mission)
  gateWithAgent.tasks[4].agent_key = 'executive-orchestrator'
  assert.match(registerMission(gateWithAgent).err, /INVALID_HUMAN_GATE/)

  // 3 · Lectura acotada: el dueño ve su misión; otro Super Admin no ve nada.
  const mine = JSON.parse(psql(`select hive.console_company_mission_state('${user}'::uuid, '${request}'::uuid)::text`).out)
  assert.equal(mine.request_id, request)
  assert.equal(mine.final_human_decision, 'PENDING')
  assert.equal(mine.execution_authorization, null)
  assert.equal(mine.evidence_state, 'NO_EVIDENCE')
  assert.equal(mine.tasks.length, 5)
  assert.ok(mine.tasks.every(task => task.state === 'NOT_DISPATCHED'))
  assert.ok(mine.blockers.includes('EXECUTION_AUTHORIZATION_MISSING'))
  assert.ok(mine.blockers.includes('EXECUTION_DISABLED'))
  assert.ok(mine.blockers.includes('FINAL_DECISION_PENDING'))
  assert.equal(mine.execution_authorized_now, false)
  assert.equal(asReader(`select jsonb_array_length(hive.console_company_missions('${other}'::uuid))`).out, '0')
  assert.equal(asReader(`select jsonb_array_length(hive.console_company_missions('${user}'::uuid))`).out, '1')
  // El rol de lectura no puede escribir ni decidir.
  assert.equal(asReader(`select hive.console_company_record_finding('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D9_QA','LOW','ev:x','detalle')`).ok, false)
  assert.equal(asReader(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'REJECTED','superadmin-ugo','motivo suficiente')`).ok, false)
  assert.equal(asReader(`select count(*) from hive.company_missions`).ok, false, 'la consola no lee la tabla directamente')

  // 4 · Hallazgos: sin evidencia no hay hallazgo; con evidencia, el departamento lo pone la base.
  const noEvidence = asWriter(`select hive.console_company_record_finding('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D9_QA','LOW','',  'detalle del hallazgo')`)
  assert.match(noEvidence.err, /FINDING_WITHOUT_EVIDENCE/)
  const badSeverity = asWriter(`select hive.console_company_record_finding('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D9_QA','CRITICAL','ev:x','detalle')`)
  assert.match(badSeverity.err, /FINDING_SEVERITY_INVALID/)
  const foreignTask = asWriter(`select hive.console_company_record_finding('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D7','LOW','ev:x','detalle')`)
  assert.match(foreignTask.err, /FINDING_TASK_INVALID/)

  const finding = '44444444-4444-4444-8444-444444444444'
  const recorded = asWriter(`select hive.console_company_record_finding('${user}'::uuid,'${request}'::uuid,'${finding}'::uuid,'D9_QA','HIGH','ev:${request}:D9_QA','El especialista afirmó ejecución sin prueba')`)
  assert.ok(recorded.ok, recorded.err)
  assert.equal(must(`select department_id from hive.company_findings where finding_id = '${finding}'`), '9')
  assert.equal(must(`select status from hive.company_findings where finding_id = '${finding}'`), 'OPEN')

  // 4b · Con un hallazgo HIGH abierto no se reanuda nada: primero se resuelve el hallazgo.
  const blockedResume = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'::uuid,'D1_FINAL','INTERRUPTED','RESUMED',1,'ev:${request}:D1_FINAL')`)
  assert.match(blockedResume.err, /BLOCKING_FINDING_OPEN/)

  // 5 · Decisión final: primero sin autorización de ejecución; luego con tareas sin verificar.
  const early = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','superadmin-ugo','aprobación final de la misión')`)
  assert.match(early.err, /EXECUTION_AUTHORIZATION_MISSING/)

  must(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  const authorized = asWriter(`select hive.console_authorize_plan('${user}'::uuid,'${request}'::uuid,'superadmin-ugo','autorización previa de ejecución')`)
  assert.ok(authorized.ok, authorized.err)

  const notVerified = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','superadmin-ugo','aprobación final de la misión')`)
  assert.match(notVerified.err, /TASKS_NOT_VERIFIED:D1_INITIAL/)

  // 6 · Se simulan los cuatro trabajos terminados y verificados (como haría el worker real).
  const tasks = mission.tasks.filter(task => task.kind === 'AGENT_TASK')
  for (const task of tasks) {
    must(`insert into hive.jobs (idempotency_key, prompt, state, agent_key, department_id, payload, result, finished_at)
      values ('plan:${request}:${task.task_key}', 'p', 'SUCCEEDED', '${task.agent_key}', ${task.department_id},
        '{"source":"plan","requested_by":"${user}","request_id":"${request}","plan_task":"${task.task_key}",
          "profile":${JSON.stringify({ key: task.profile.key, revision: task.profile.revision })}}'::jsonb,
        '{"delegation":{"delegation_verified":true},"text":"resultado sintético de prueba"}', now())`)
  }
  const withEvidence = JSON.parse(psql(`select hive.console_company_mission_state('${user}'::uuid, '${request}'::uuid)::text`).out)
  assert.equal(withEvidence.evidence_state, 'HAS_DELEGATED_EVIDENCE')
  assert.ok(withEvidence.tasks.filter(task => task.kind === 'AGENT_TASK').every(task => task.state === 'SUCCEEDED' && task.delegation_verified))
  assert.ok(withEvidence.blockers.includes('BLOCKING_FINDING_OPEN'))
  assert.equal(withEvidence.execution_authorized_now, true)

  // Un hallazgo abierto impide aprobar: no se cierra "para poder aprobar".
  const blockedByFinding = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','superadmin-ugo','aprobación final de la misión')`)
  assert.match(blockedByFinding.err, /OPEN_FINDINGS:1/)

  const closed = asWriter(`select hive.console_company_close_finding('${user}'::uuid,'${request}'::uuid,'${finding}'::uuid,'superadmin-ugo','corregido y verificado con evidencia')`)
  assert.ok(closed.ok, closed.err)
  assert.equal(must(`select closed_by from hive.company_findings where finding_id = '${finding}'`), 'superadmin-ugo')

  const approved = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','superadmin-ugo','aprobación final de la misión')`)
  assert.ok(approved.ok, approved.err)
  assert.match(approved.out, /"decision": "APPROVED"/)
  assert.match(approved.out, /"execution_authorized": false/)
  // Decidir no habilita ni retira ejecución: el interruptor no se toca.
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'true')
  const repeated = asWriter(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'REJECTED','superadmin-ugo','cambio de opinión posterior')`)
  assert.match(repeated.err, /DECISION_ALREADY_RECORDED/)
  const finalState = JSON.parse(psql(`select hive.console_company_mission_state('${user}'::uuid, '${request}'::uuid)::text`).out)
  assert.equal(finalState.final_human_decision, 'APPROVED')
  assert.equal(finalState.final_decision.decided_by, 'superadmin-ugo')
  assert.ok(!finalState.blockers.includes('FINAL_DECISION_PENDING'))

  // 7 · Recuperación: un solo reintento, con evidencia, y nunca sobre una tarea ya terminada.
  // Fixture: D1_FINAL se deja sin trabajo terminal para poder ejercitar la recuperación; el
  // resto de la evidencia de la misión queda intacta.
  must(`delete from hive.jobs where idempotency_key = 'plan:${request}:D1_FINAL'`)
  const recovery = '55555555-5555-4555-8555-555555555555'
  const succeeded = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,'${recovery}'::uuid,'D9_QA','TIMEOUT','RESUMED',1,'ev:${request}:D9_QA')`)
  assert.match(succeeded.err, /TASK_ALREADY_SUCCEEDED/)

  const noEvidenceRecovery = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D1_FINAL','INTERRUPTED','RESUMED',1,'')`)
  assert.match(noEvidenceRecovery.err, /RECOVERY_WITHOUT_EVIDENCE/)
  const badAttempt = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,gen_random_uuid(),'D1_FINAL','INTERRUPTED','RESUMED',3,'ev:x')`)
  assert.match(badAttempt.err, /RECOVERY_ATTEMPT_INVALID/)

  const resumed = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,'66666666-6666-4666-8666-666666666666'::uuid,'D1_FINAL','INTERRUPTED','RESUMED',1,'ev:${request}:D1_FINAL')`)
  assert.ok(resumed.ok, resumed.err)
  const secondRetry = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,'77777777-7777-4777-8777-777777777777'::uuid,'D1_FINAL','PARTIAL','RESUMED',2,'ev:${request}:D1_FINAL')`)
  assert.match(secondRetry.err, /RETRY_LIMIT/)
  const aborted = asWriter(`select hive.console_company_record_recovery('${user}'::uuid,'${request}'::uuid,'88888888-8888-4888-8888-888888888888'::uuid,'D1_FINAL','TIMEOUT','ABORTED',2,'ev:${request}:D1_FINAL')`)
  assert.ok(aborted.ok, aborted.err)
  const recoveryState = JSON.parse(psql(`select hive.console_company_mission_state('${user}'::uuid, '${request}'::uuid)::text`).out)
  assert.equal(recoveryState.recovery.length, 2)
  assert.deepEqual(recoveryState.recovery.map(row => row.action), ['RESUMED', 'ABORTED'])

  // 8 · Contexto del worker: misión registrada sin decisión final → hay contexto.
  //    Con decisión final, con hallazgo HIGH abierto o sin registro → NULL.
  //    Se prepara otro plan para el caso "sin registro" y una tarea con dependencias cumplidas.
  const job = '99999999-9999-4999-8999-999999999999'
  // Fixture: el trabajo simulado de D1_INITIAL se sustituye por uno LEASED, porque la clave de
  // idempotencia es única y es exactamente la del plan. La decisión final ya quedó registrada
  // y comprobada arriba; lo que sigue ejercita el contexto del worker, no la evidencia.
  must(`delete from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`)
  must(`insert into hive.jobs (id, idempotency_key, prompt, state, agent_key, department_id, payload, lease_owner, lease_token, lease_expires_at)
    values ('${job}', 'plan:${request}:D1_INITIAL', 'p', 'LEASED', 'executive-orchestrator', 1,
      '{"source":"plan","requested_by":"${user}","request_id":"${request}","plan_task":"D1_INITIAL",
        "profile":${JSON.stringify({ key: 'department-executive', revision: 1 })}}'::jsonb,
      'worker-1', 7, now() + interval '5 minutes')`)
  const contextWithDecision = asWorker(`select hive.worker_plan_context('${job}'::uuid, 'worker-1', 7)`)
  assert.ok(contextWithDecision.ok, contextWithDecision.err)
  assert.equal(contextWithDecision.out, '', 'con decisión final registrada no hay contexto')

  // Se borra SOLO la decisión del escenario (fila de prueba creada aquí) para probar el camino feliz.
  must(`delete from hive.company_mission_decision where request_id = '${request}'`)
  const contextOk = asWorker(`select hive.worker_plan_context('${job}'::uuid, 'worker-1', 7)`)
  assert.ok(contextOk.ok, contextOk.err)
  assert.match(contextOk.out, /"task_key": "D1_INITIAL"/)
  assert.match(contextOk.out, /"version": "stage8-delegation-v2"/)
  // `plan_version` y `company_guard` son lo que añade la etapa 12 al mismo contrato.
  assert.match(contextOk.out, /"plan_version": "company-mission-v1"/)
  assert.match(contextOk.out, /"company_guard": true/)

  // Hallazgo HIGH abierto sobre ESA tarea → sin contexto.
  const blocking = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  must(`insert into hive.company_findings (finding_id, requested_by, request_id, task_key, department_id, severity, status, evidence_ref, detail)
    values ('${blocking}', '${user}', '${request}', 'D1_INITIAL', 1, 'BLOCKER', 'OPEN', 'ev:${request}:D1_INITIAL', 'bloqueo de prueba')`)
  assert.equal(asWorker(`select hive.worker_plan_context('${job}'::uuid, 'worker-1', 7)`).out, '')
  must(`update hive.company_findings set status = 'CLOSED', closed_at = now(), closed_by = 'superadmin-ugo' where finding_id = '${blocking}'`)
  assert.match(asWorker(`select hive.worker_plan_context('${job}'::uuid, 'worker-1', 7)`).out, /D1_INITIAL/)

  // Misión no registrada: mismo plan guardado y autorizado, pero sin fila en company_missions.
  // Se usa una solicitud distinta para no tocar la misión principal (sus hallazgos y la
  // decisión final están referenciados por clave foránea).
  const orphanRequest = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
  const orphanJob = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'
  const orphan = buildCompanyMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1), requestId: orphanRequest, prompt: PROMPT })
  const orphanSaved = asWriter(`select hive.console_save_plan('${user}'::uuid,'${orphanRequest}'::uuid, ${sqlLiteral(PROMPT)}, ${jsonLiteral(orphan)})`)
  assert.ok(orphanSaved.ok, orphanSaved.err)
  const orphanAuthorized = asWriter(`select hive.console_authorize_plan('${user}'::uuid,'${orphanRequest}'::uuid,'superadmin-ugo','autorización previa del plan sin misión')`)
  assert.ok(orphanAuthorized.ok, orphanAuthorized.err)
  must(`insert into hive.jobs (id, idempotency_key, prompt, state, agent_key, department_id, payload, lease_owner, lease_token, lease_expires_at)
    values ('${orphanJob}', 'plan:${orphanRequest}:D1_INITIAL', 'p', 'LEASED', 'executive-orchestrator', 1,
      '{"source":"plan","requested_by":"${user}","request_id":"${orphanRequest}","plan_task":"D1_INITIAL",
        "profile":{"key":"department-executive","revision":1}}'::jsonb, 'worker-1', 9, now() + interval '5 minutes')`)
  assert.equal(asWorker(`select hive.worker_plan_context('${orphanJob}'::uuid, 'worker-1', 9)`).out, '')
  // Control positivo del mismo caso: registrada la misión, el mismo trabajo sí recibe contexto.
  const orphanRegistered = asWriter(`select hive.console_company_register_mission('${user}'::uuid,'${orphanRequest}'::uuid, ${sqlLiteral(PROMPT)}, ${jsonLiteral(orphan)})`)
  assert.ok(orphanRegistered.ok, orphanRegistered.err)
  assert.match(asWorker(`select hive.worker_plan_context('${orphanJob}'::uuid, 'worker-1', 9)`).out, /D1_INITIAL/)

  // 9 · El worker no puede escribir nada de la etapa 12.
  assert.equal(asWorker(`select count(*) from hive.company_findings`).ok, false)
  assert.equal(asWorker(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'APPROVED','superadmin-ugo','intento del worker')`).ok, false)
  assert.equal(asWorker(`insert into hive.company_recovery_log (recovery_id, requested_by, request_id, task_key, cause, action, attempt, evidence_ref, operator_role) values (gen_random_uuid(),'${user}','${request}','D1_FINAL','TIMEOUT','RESUMED',1,'ev:x','worker')`).ok, false)

  await server.stop()
  server = null
})
