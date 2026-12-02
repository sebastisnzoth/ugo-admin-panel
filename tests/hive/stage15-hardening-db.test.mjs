// Etapa 15, paso 2 · regresión del refuerzo SQL sobre PostgreSQL REAL.
//
// Cubre tres archivos que se aplican en TEST después de la migración 15:
//   · `hive/runtime/stage11-rotate-agent.sql`  · la rotación autoritativa (sólo dueño)
//   · `hive/runtime/stage15-test-hardening.sql` · el refuerzo del paso 1
//   · `hive/runtime/stage15-operator-and-identity.sql` · identidad del operador, identidad
//     nativa ligada al perfil real y rotación efectiva (paso 2)
//
// Lo que se demuestra, con roles separados:
//   · la consola NO puede ejecutar ninguna mutación (sigue retenida, sólo dueño) ni escribir tablas;
//   · un nombre de operador inventado no entra: el texto tiene que ser la identidad registrada del
//     Super Admin autenticado, y un agente de la cadena nunca puede firmar;
//   · la evidencia VERIFICADA exige identidad NATIVA (transporte de Harness) ligada al perfil
//     departamental real; ausente, vacía, incompleta o contradictoria ⇒ nunca VERIFIED;
//   · sólo la rotación efectiva y protegida deja registro, y la rotación no crea autorizaciones ni
//     trabajos;
//   · la decisión final sigue exigiendo el trabajo firmado y no toca ningún interruptor.
//
// Todo local y efímero: no toca Neon, no usa red, no consume inferencia y no encola trabajos
// (los trabajos que aparecen son fixtures que declaran lo que produciría el worker real).

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { identityVerdict, nativeIdentityBlock } from '../../hive/worker/company-identity-binding.mjs'
import { captureIdentity } from '../../hive/runtime/stage9-transport-capture.mjs'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const HARDENING = [
  'hive/runtime/stage11-rotate-agent.sql',
  'hive/runtime/stage15-test-hardening.sql',
  'hive/runtime/stage15-operator-and-identity.sql',
  'hive/runtime/stage15-preflight-d1.sql',
]
const OWNER = 'hive_owner'
const OWNER_PASSWORD = 'duenio-local-harness-0123456789abcdef'
const WRITER = 'hive_console_writer'
const WRITER_PASSWORD = 'escritura-local-harness-0123456789abcdef'
const WORKER = 'hive_worker_login'
const WORKER_PASSWORD = 'worker-local-harness-0123456789abcdef'

const user = '11111111-1111-4111-8111-111111111111'
const request = '77777777-7777-4777-8777-777777777777'
const PROMPT = 'Misión integral de la empresa: planificar, revisar, auditar y consolidar'
const PERSON = 'sebastian.zoth'

let server = null
const psql = (sql, { as = OWNER, password = OWNER_PASSWORD } = {}) => {
  const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: as, PGDATABASE: 'hive' }
  if (password) env.PGPASSWORD = password
  const result = spawnSync(`${server.bin}/psql`, ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8', env })
  return { ok: result.status === 0, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() }
}
const must = sql => {
  const result = psql(sql)
  assert.ok(result.ok, `SETUP_FAILED: ${result.err || result.out} :: ${sql.slice(0, 160)}`)
  return result.out
}
const psqlFile = (file, { as = OWNER, password = OWNER_PASSWORD } = {}) => {
  const env = { ...process.env, PGHOST: '127.0.0.1', PGPORT: String(server.port), PGUSER: as, PGDATABASE: 'hive' }
  if (password) env.PGPASSWORD = password
  const result = spawnSync(`${server.bin}/psql`, ['-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', file], { encoding: 'utf8', env })
  return { ok: result.status === 0, out: (result.stdout || '').trim(), err: (result.stderr || '').trim() }
}
// Rol de base que aplica las migraciones (superusuario de la réplica). Sólo para preparar roles.
const pg = sql => psql(sql, { as: 'postgres', password: null })
const asWriter = sql => psql(sql, { as: WRITER, password: WRITER_PASSWORD })
const asWorker = sql => psql(sql, { as: WORKER, password: WORKER_PASSWORD })
const sqlLiteral = text => `$t$${text}$t$`
const jsonLiteral = value => `$j$${JSON.stringify(value)}$j$::jsonb`
const uuid = seed => {
  const code = [...seed].map(char => char.charCodeAt(0).toString(16).padStart(2, '0')).join('').slice(0, 10).padEnd(10, '0')
  return `00000000-0000-4000-8000-${code}${String(seed.length).padStart(2, '0')}`
}

const knowledge = DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE' }))
const census = DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state: department.id === 1 ? 'OPERATIVE' : 'REGISTERED' }))
const mission = buildCompanyMission({ catalog: census, knowledge, requestId: request, prompt: PROMPT })

const PROFILE = { key: 'department-executive', revision: 1 }

/** El bloque `delegation` que el worker debe emitir cuando la captura nativa correlaciona. */
const nativeDelegation = (overrides = {}) => ({
  delegation_verified: true,
  verification_status: 'VERIFIED',
  identity: {
    status: 'VERIFIED',
    source: 'HARNESS_TRANSPORT',
    correlation: 'MATCHED',
    agent_key: 'executive-orchestrator',
    department_id: 1,
    profile: { ...PROFILE },
    ...overrides,
  },
})
const finishJob = (taskKey, delegation) => {
  const result = delegation === null ? { text: 'sin delegación' } : { delegation, text: 'resultado sintético de prueba' }
  must(`update hive.jobs set state = 'SUCCEEDED', result = ${jsonLiteral(result)}::jsonb, finished_at = now()
        where idempotency_key = 'plan:${request}:${taskKey}'`)
}
const verdict = () => {
  const result = psql(`select hive.company_identity_verdict(j.id)::text from hive.jobs j where j.idempotency_key = 'plan:${request}:D1_INITIAL'`)
  assert.ok(result.ok && result.out, `VERDICT_FAILED: ${result.err || 'sin salida'} :: ${result.out.slice(0, 200)}`)
  return JSON.parse(result.out)
}
const jobRow = () => JSON.parse(psql(`select jsonb_build_object('agent_key', agent_key, 'department_id', department_id,
  'payload', payload, 'result', coalesce(result,'{}'::jsonb))::text from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`).out)
const evidence = (id, task = 'D1_INITIAL', { by = PERSON, as = 'owner' } = {}) => {
  const call = `select hive.console_company_record_task_evidence('${user}'::uuid,'${request}'::uuid,'${task}','${id}'::uuid,'ev:${request}:${task}',${sqlLiteral(by)})`
  return as === 'writer' ? asWriter(call) : psql(call)
}
const authorize = (task, id, { ttl = 60, by = PERSON, reason = 'autorizo esta tarea concreta' } = {}) =>
  psql(`select hive.console_company_authorize_task('${user}'::uuid,'${request}'::uuid,'${task}','${id}'::uuid,${sqlLiteral(by)},${sqlLiteral(reason)},${ttl})`)
const dispatch = task => psql(`select hive.console_company_dispatch_task('${user}'::uuid,'${request}'::uuid,'${task}')`)
const decide = (decision, by = PERSON) =>
  psql(`select hive.console_company_final_decision('${user}'::uuid,'${request}'::uuid,'${decision}',${sqlLiteral(by)},${sqlLiteral('decisión humana de prueba')})`)
const unavailable = () => (postgresAvailable() ? false : 'PostgreSQL real no disponible (python3 -m venv /tmp/pgenv && /tmp/pgenv/bin/pip install pgserver)')

test('etapa 15 paso 2 · operador autenticado, identidad nativa y rotación efectiva', { skip: unavailable(), timeout: 300000 }, async () => {
  server = await startPostgres()
  assert.ok(server.psqlFile(REPLICA).ok, 'REPLICA_FAILED')
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962', 'hive.target_database': 'hive', 'hive.confirm_first_apply': 'APLICAR',
    } })
    assert.ok(applied.ok, `MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }

  // El dueño del esquema en la réplica. En Neon es el rol que aplica las migraciones (hive_owner,
  // el mismo que exige `company_rotate_agent`); aquí se crea con los mismos privilegios.
  for (const statement of [
    `create role ${OWNER} login superuser password '${OWNER_PASSWORD}'`,
    `create role ${WRITER} login password '${WRITER_PASSWORD}' in role hive_console_submit`,
    `create role ${WORKER} login password '${WORKER_PASSWORD}' in role hive_worker`,
  ]) {
    const created = pg(statement)
    assert.ok(created.ok, `ROLE_FAILED: ${created.err}`)
  }

  for (const file of HARDENING) {
    const applied = psqlFile(file)
    assert.ok(applied.ok, `HARDENING_FAILED ${file}: ${applied.err}`)
  }

  const jobsBaseline = Number(must('select count(*) from hive.jobs'))

  // ── A · El refuerzo se verifica a sí mismo y no enciende nada ─────────────────────────────
  const hardening = JSON.parse(must('select hive.company_stage15_hardening_verify()::text'))
  assert.equal(hardening.ok, true, JSON.stringify(hardening.checks.filter(check => !check.ok)))
  assert.equal(hardening.checks.length, 9)
  const migrationVerify = JSON.parse(must('select hive.company_stage15_verify()::text'))
  assert.equal(migrationVerify.checks.every(check => check.ok === true), true, JSON.stringify(migrationVerify.checks.filter(check => !check.ok)))
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'max_operative_agents'`), '1')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'emergency_stop'`), 'false')
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline)

  // ── B · La consola sigue sin poder mutar, ni por función ni por tabla ────────────────────
  for (const signature of [
    'hive.console_company_authorize_task(uuid,uuid,text,uuid,text,text,integer)',
    'hive.console_company_record_task_evidence(uuid,uuid,text,uuid,text,text)',
    'hive.console_company_dispatch_task(uuid,uuid,text)',
    'hive.console_company_final_decision(uuid,uuid,text,text,text)',
    'hive.console_company_rotate_slot(uuid,uuid,text,uuid,text,text,text,text)',
  ]) {
    assert.equal(must(`select has_function_privilege('${WRITER}', '${signature}', 'EXECUTE')`), 'f', `la consola no puede ejecutar ${signature}`)
    assert.equal(must(`select has_function_privilege('${WORKER}', '${signature}', 'EXECUTE')`), 'f', `el worker no puede ejecutar ${signature}`)
  }
  for (const table of ['company_task_authorization', 'company_task_evidence', 'company_mission_decision', 'company_rotation_log', 'console_operator']) {
    assert.equal(must(`select has_table_privilege('${WRITER}', 'hive.${table}', 'INSERT')`), 'f', `la consola no escribe ${table}`)
  }
  assert.match(asWriter(`select hive.register_console_operator('${user}'::uuid, 'intruso', 'SUPER_ADMIN')`).err, /permission denied|denied/i)
  assert.match(asWriter(`select * from hive.console_operator`).err, /permission denied|denied/i)

  // ── C · Identidad del operador: alta sólo por el dueño y con reglas ──────────────────────
  assert.match(psql(`select hive.register_console_operator('${user}'::uuid,'hugo','SUPER_ADMIN')`).err, /OPERATOR_CANNOT_BE_AGENT/)
  assert.match(psql(`select hive.register_console_operator('${user}'::uuid,'sebastian.zoth','ROOT')`).err, /OPERATOR_ROLE_INVALID/)
  const registered = psql(`select hive.register_console_operator('${user}'::uuid,${sqlLiteral(PERSON)},'SUPER_ADMIN')`)
  assert.ok(registered.ok, registered.err)
  assert.match(registered.out, /"display_name": "sebastian.zoth"/)
  assert.equal(must(`select count(*) from hive.console_operator`), '1')

  // ── D · Misión registrada y autorización por tarea firmada por la persona registrada ────
  must(`update hive.agents set state = 'OPERATIVE' where agent_key = 'executive-orchestrator'`)
  const registered2 = psql(`select hive.console_company_register_mission('${user}'::uuid,'${request}'::uuid,${sqlLiteral(PROMPT)},${jsonLiteral(mission)})`)
  assert.ok(registered2.ok, registered2.err)
  assert.equal(JSON.parse(must(`select hive.console_company_mission_phase('${user}'::uuid,'${request}'::uuid)::text`)).phase, 'PREPARED')

  assert.match(authorize('SUPER_ADMIN', uuid('g1')).err, /HUMAN_GATE_NOT_AUTHORIZABLE/)
  assert.match(authorize('D1_INITIAL', uuid('g2'), { ttl: 0 }).err, /TTL_INVALID/)
  assert.match(authorize('D1_INITIAL', uuid('g3'), { ttl: 1441 }).err, /TTL_INVALID/)
  assert.match(authorize('D1_INITIAL', uuid('g4'), { reason: 'corto' }).err, /REASON_REQUIRED/)
  assert.match(authorize('D9_QA', uuid('g5')).err, /DEPENDENCY_NOT_VERIFIED/)
  // nombre inventado: el texto libre ya no basta
  assert.match(authorize('D1_INITIAL', uuid('g6'), { by: 'otra.persona' }).err, /OPERATOR_NAME_MISMATCH/)
  // Un agente de la cadena nunca firma: la función responde SELF_APPROVAL (y el disparador de
  // identidad lo volvería a rechazar con OPERATOR_CANNOT_BE_AGENT si se saltara la función).
  assert.match(authorize('D1_INITIAL', uuid('g7'), { by: 'executive-orchestrator' }).err, /SELF_APPROVAL/)
  const firstAuth = uuid('h1')
  const granted = authorize('D1_INITIAL', firstAuth)
  assert.ok(granted.ok, granted.err)
  assert.match(granted.out, /"mode": "GRANTED"/)
  assert.match(granted.out, /"scope": "SINGLE_DISPATCH"/)
  assert.match(authorize('D1_INITIAL', uuid('h2')).err, /AUTHORIZATION_ALREADY_ACTIVE/)
  assert.equal(must(`select count(*) from hive.jobs`), String(jobsBaseline))

  // ── E · Despacho: el interruptor global sigue mandando y la autorización se consume ─────
  assert.match(dispatch('D1_INITIAL').err, /PLAN_EXECUTION_DISABLED/)
  must(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  assert.match(dispatch('SUPER_ADMIN').err, /HUMAN_GATE_NOT_DISPATCHABLE/)
  const dispatched = dispatch('D1_INITIAL')
  assert.ok(dispatched.ok, dispatched.err)
  assert.match(dispatched.out, /"state": "QUEUED"/)
  assert.equal(must(`select mode from hive.company_task_authorization where authorization_id = '${firstAuth}'`), 'CONSUMED')
  assert.equal(must(`select payload->>'company_task_authorization' from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`), firstAuth)
  assert.match(dispatch('D1_INITIAL').out, /"deduplicated": true/)
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline + 1)

  // ── F · Identidad: ausente, vacía, incompleta o contradictoria NUNCA es VERIFIED ────────
  assert.match(evidence(uuid('i1')).err, /JOB_NOT_SUCCEEDED|IDENTITY/)  // todavía no terminó
  finishJob('D1_INITIAL', null)
  assert.match(evidence(uuid('i2')).err, /DELEGATION_NOT_VERIFIED|IDENTITY_NOT_NATIVE/)

  const cases = [
    ['delegation_verified=false', base => ({ ...base, delegation_verified: false }), 'NOT_EVIDENCED'],
    ['verification_status ausente', base => ({ ...base, verification_status: null }), 'NOT_EVIDENCED'],
    ['identidad ausente', base => ({ ...base, identity: null }), 'NOT_EVIDENCED'],
    ['identidad vacía', base => ({ ...base, identity: { status: '   ', source: '', correlation: '', agent_key: '', department_id: '', profile: { key: '', revision: '' } } }), 'NOT_EVIDENCED'],
    ['identidad incompleta', base => ({ ...base, identity: { status: 'VERIFIED', source: null, correlation: null, agent_key: null, department_id: null, profile: { key: null, revision: null } } }), 'NOT_EVIDENCED'],
    ['identidad contradictoria', base => ({ ...base, identity: { ...base.identity, status: 'MISMATCH' } }), 'MISMATCH'],
    ['correlación contradictoria', base => ({ ...base, identity: { ...base.identity, correlation: 'MISMATCH' } }), 'MISMATCH'],
    ['fuente no nativa (nombre del agente)', base => ({ ...base, identity: { ...base.identity, source: 'AGENT_NAME' } }), 'NOT_EVIDENCED'],
    ['fuente no nativa (hash del prompt)', base => ({ ...base, identity: { ...base.identity, source: 'PROMPT_HASH' } }), 'NOT_EVIDENCED'],
    ['correlación no acreditada', base => ({ ...base, identity: { ...base.identity, correlation: 'NOT_EVIDENCED' } }), 'NOT_EVIDENCED'],
    ['otro agente', base => ({ ...base, identity: { ...base.identity, agent_key: 'qa-director' } }), 'NOT_EVIDENCED'],
    ['otro departamento', base => ({ ...base, identity: { ...base.identity, department_id: 9 } }), 'NOT_EVIDENCED'],
    ['otro perfil', base => ({ ...base, identity: { ...base.identity, profile: { key: 'department-qa', revision: 1 } } }), 'NOT_EVIDENCED'],
    ['otra revisión', base => ({ ...base, identity: { ...base.identity, profile: { key: 'department-executive', revision: 2 } } }), 'NOT_EVIDENCED'],
  ]
  for (const [index, [label, mutate, expected]] of cases.entries()) {
    finishJob('D1_INITIAL', mutate(nativeDelegation()))
    const sqlVerdict = verdict()
    assert.equal(sqlVerdict.status, expected, `SQL ${label}: ${JSON.stringify(sqlVerdict)}`)
    assert.equal(sqlVerdict.profile_bound, false, `profile_bound debe ser false: ${label}`)
    assert.ok(sqlVerdict.reasons.length > 0, `debe explicar el motivo: ${label}`)
    // Paridad JS ↔ SQL con el mismo trabajo real.
    const jsVerdict = identityVerdict({ job: jobRow(), knowledge })
    assert.equal(jsVerdict.status, sqlVerdict.status, `paridad JS/SQL en ${label}`)
    assert.deepEqual([...jsVerdict.reasons].sort(), [...sqlVerdict.reasons].sort(), `motivos JS/SQL en ${label}`)
    if (expected !== 'VERIFIED') {
      // El rechazo puede venir de la guarda del refuerzo del paso 1 o del veredicto nativo: las dos
      // son cerradas por defecto. Lo que NO puede pasar es que la evidencia se registre.
      assert.match(evidence(uuid(`j${String(index).padStart(2, '0')}`)).err,
        /IDENTITY_NOT_NATIVE|DELEGATION_NOT_VERIFIED|IDENTITY_NOT_ACCREDITED|IDENTITY_MISMATCH/)
    }
  }

  // Perfil real inexistente para ese departamento: aunque todo lo demás coincida, no se acredita.
  must(`update hive.knowledge_revision set revision = 7 where department_id = 1 and knowledge_key = 'department-executive' and revision = 1`)
  finishJob('D1_INITIAL', nativeDelegation())
  assert.equal(verdict().status, 'NOT_EVIDENCED')
  assert.match(JSON.stringify(verdict().reasons), /PROFILE_REVISION_NOT_FOUND/)
  must(`update hive.knowledge_revision set revision = 1 where department_id = 1 and knowledge_key = 'department-executive' and revision = 7`)

  // Compatibilidad etapa 13/14/15: el bloque `delegation` se construye con el MISMO código que el
  // worker debe usar a partir de la captura nativa del transporte, no a mano en la prueba.
  const capture = captureIdentity([
    { type: 'tool_call', tool: 'spawn_teammate', callId: 'call-1' },
    { type: 'tool_result', callId: 'call-1', status: 'completed', result: JSON.stringify({ teammateId: 'teammate-d1', agentKey: 'executive-orchestrator', departmentId: 1, profile: { key: 'department-executive', revision: 1 } }) },
    { type: 'tool_call', tool: 'wait_agent', callId: 'call-2' },
    { type: 'tool_result', callId: 'call-2', status: 'completed', result: JSON.stringify({ teammateId: 'teammate-d1', timedOut: false }) },
  ])
  assert.equal(capture.correlation, 'MATCHED')
  const emitted = nativeIdentityBlock({
    job: { agent_key: 'executive-orchestrator', department_id: 1, payload: { profile: { key: 'department-executive', revision: 1 } } },
    capture,
    knowledge,
  })
  assert.equal(emitted.verdict.status, 'VERIFIED')

  // Vinculación completa: recién aquí la evidencia puede ser VERIFIED. El bloque nativo se
  // envuelve en la delegación tal como lo emite el worker (delegation_verified + verificación).
  assert.equal(emitted.verdict.status, 'VERIFIED', JSON.stringify(emitted.verdict.reasons))
  finishJob('D1_INITIAL', { delegation_verified: true, verification_status: 'VERIFIED', identity: emitted.identity })
  assert.equal(verdict().status, 'VERIFIED', JSON.stringify(verdict().reasons))
  assert.equal(verdict().profile_bound, true)
  assert.equal(identityVerdict({ job: jobRow(), knowledge }).status, 'VERIFIED')
  assert.match(evidence(uuid('k1'), 'D1_INITIAL', { by: 'otra.persona' }).err, /OPERATOR_NAME_MISMATCH/)
  const recorded = evidence(uuid('k2'))
  assert.ok(recorded.ok, recorded.err)
  assert.match(recorded.out, /"status": "VERIFIED"/)
  assert.equal(
    must(`select evidence_hash from hive.company_task_evidence where task_key = 'D1_INITIAL' and requested_by = '${user}'`),
    must(`select encode(sha256(convert_to(result::text,'utf8')),'hex') from hive.jobs where idempotency_key = 'plan:${request}:D1_INITIAL'`))

  // ── G · Rotación: sólo efectiva y protegida, y no fabrica autorizaciones ────────────────
  assert.match(psql(`select hive.console_company_rotate_slot('${user}'::uuid,'${request}'::uuid,'D9_QA','${uuid('m1')}'::uuid,'executive-orchestrator','qa-director',${sqlLiteral(PERSON)},${sqlLiteral('rotación de prueba')})`).err,
    /USE_OWNER_ROTATION_PROTOCOL/)
  // Registro fabricado: mismo titular (no rota).
  assert.match(psql(`insert into hive.company_rotation_log(rotation_id,requested_by,request_id,task_key,previous_agent,next_agent,operator_role)
    values ('${uuid('m2')}','${user}','${request}','D9_QA','qa-director','qa-director','${OWNER}')`).err, /ROTATION_NOT_EFFECTIVE/)
  // Registro que no corresponde al agente del plan.
  assert.match(psql(`insert into hive.company_rotation_log(rotation_id,requested_by,request_id,task_key,previous_agent,next_agent,operator_role)
    values ('${uuid('m3')}','${user}','${request}','D9_QA','executive-orchestrator','internal-auditor','${OWNER}')`).err,
    /ROTATION_TARGET_MISMATCH|ROTATION_NOT_CONSUMMATED/)
  assert.equal(must('select count(*) from hive.company_rotation_log'), '0')

  // Rotación real: el titular de D9 tiene que quedar operativo. Se prepara el censo (hugo + D1) y
  // se llama a la función autoritativa. La guarda exige que la rotación se haya consumado.
  must(`insert into hive.agents(agent_key, name, department_id, state) values ('hugo','Hugo',1,'OPERATIVE')
        on conflict (agent_key) do update set state = 'OPERATIVE'`)
  // La función autoritativa exige el techo de dos operativos que declara la política de TEST.
  // Es un fixture LOCAL de esta base efímera: se restaura a 1 al terminar y se comprueba.
  must(`update hive.settings set value = '2'::jsonb where key = 'max_operative_agents'`)
  must(`update hive.settings set value = 'false'::jsonb where key = 'plan_execution_authorized'`)
  must(`update hive.agents set state = 'OPERATIVE' where agent_key = 'executive-orchestrator'`)
  must(`update hive.agents set state = 'REGISTERED' where agent_key = 'qa-director'`)
  const rotated = psql(`select hive.company_rotate_agent('${uuid('n1')}'::uuid,'${user}'::uuid,'${request}'::uuid,'D9_QA')`)
  assert.ok(rotated.ok, rotated.err)
  assert.match(rotated.out, /"previous_agent": "executive-orchestrator"/)
  assert.match(rotated.out, /"next_agent": "qa-director"/)
  assert.equal(must('select count(*) from hive.company_rotation_log'), '1')
  assert.equal(must(`select state from hive.agents where agent_key = 'qa-director'`), 'OPERATIVE')
  assert.equal(must(`select state from hive.agents where agent_key = 'executive-orchestrator'`), 'REGISTERED')
  assert.equal(must(`select state from hive.agents where agent_key = 'hugo'`), 'OPERATIVE')
  // La historia consumida de D1_INITIAL sigue intacta y no se creó ninguna concesión nueva.
  assert.equal(must(`select mode from hive.company_task_authorization where authorization_id = '${firstAuth}'`), 'CONSUMED')
  assert.equal(must('select count(*) from hive.company_task_authorization'), '1')
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBaseline + 1)
  // El techo vuelve a quedar en 1 en esta base de pruebas.
  must(`update hive.settings set value = '1'::jsonb where key = 'max_operative_agents'`)
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'max_operative_agents'`), '1')
  // Repetir la rotación con el mismo identificador no duplica la historia.
  assert.match(psql(`select hive.company_rotate_agent('${uuid('n1')}'::uuid,'${user}'::uuid,'${request}'::uuid,'D9_QA')`).out, /"deduplicated": true/)
  assert.equal(must('select count(*) from hive.company_rotation_log'), '1')

  // ── H · Decisión final: exige el trabajo firmado y no toca el interruptor ───────────────
  assert.match(decide('APPROVED').err, /TASKS_NOT_VERIFIED/)
  assert.match(decide('REJECTED', 'otra.persona').err, /OPERATOR_NAME_MISMATCH/)
  const rejected = decide('REJECTED')
  assert.ok(rejected.ok, rejected.err)
  assert.match(rejected.out, /"decision": "REJECTED"/)
  assert.match(rejected.out, /"plan_execution_authorized": false/)
  assert.equal(must(`select decided_by from hive.company_mission_decision where request_id = '${request}'`), PERSON)

  // ── I · Sin regresión en el contexto del worker para planes que no son de empresa ──────
  const definition = must(`select pg_get_functiondef('hive.worker_plan_context(uuid,text,bigint)'::regprocedure)`)
  assert.match(definition, /plan_authorization/)
  assert.match(definition, /company_task_authorization/)
  assert.match(definition, /company_task_evidence/)
  assert.equal(must(`select has_function_privilege('${WORKER}', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 't')
  assert.equal(must(`select has_function_privilege('${WRITER}', 'hive.worker_plan_context(uuid,text,bigint)', 'EXECUTE')`), 'f')

  // El refuerzo no dejó trabajos ni autorizaciones sueltas y el interruptor global está como se
  // dejó explícitamente en este guion de pruebas (se apagó antes de rotar).
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')

  // ── J · Preflight de D1_INITIAL: lee todo y no escribe nada ──────────────────────────────
  // Se declara el censo real de TEST (techo 2, hugo y D1 operativos, D9/D14 registrados) para que
  // el preflight se evalúe contra el estado que el operador confirmó. Al terminar se restaura 1.
  must(`update hive.settings set value = '2'::jsonb where key = 'max_operative_agents'`)
  must(`update hive.agents set state = 'REGISTERED' where agent_key = 'qa-director'`)
  must(`update hive.agents set state = 'OPERATIVE' where agent_key in ('hugo','executive-orchestrator')`)
  const jobsBeforePreflight = Number(must('select count(*) from hive.jobs'))
  const preflight = JSON.parse(must(`select hive.company_d1_preflight('${user}'::uuid,'${request}'::uuid)::text`))
  assert.equal(preflight.version, 'company-d1-preflight-v1')
  const check = name => preflight.checks.find(entry => entry.check === name)
  assert.equal(check('mission_registered').ok, true)
  assert.equal(check('plan_is_plan_only').ok, true)
  assert.equal(check('operator_registered_superadmin').ok, true, 'el Super Admin registrado es requisito')
  assert.equal(check('no_evidence_yet').ok, false, 'en este guion ya hay evidencia: el preflight lo dice, no lo esconde')
  assert.equal(check('execution_switch_off_at_rest').ok, true, JSON.stringify(preflight.observed))
  assert.equal(check('operative_census_within_cap').ok, true, JSON.stringify(preflight.observed))
  assert.equal(check('d1_agent_operative').ok, true, 'D1 tiene que estar operativo para despachar')
  assert.equal(preflight.ok, false, 'el preflight global sigue en NO mientras haya evidencia previa: no se autopromociona')
  assert.equal(preflight.manual.length, 3, 'la cuota de Harness es un requisito manual, no una suposición')
  assert.equal(Number(must('select count(*) from hive.jobs')), jobsBeforePreflight)
  assert.equal(Number(must(`select count(*) from hive.company_task_authorization`)), 1)
  // La consola de sólo lectura puede leerlo; el worker no.
  assert.equal(must(`select has_function_privilege('hive_console_ro','hive.company_d1_preflight(uuid,uuid)','EXECUTE')`), 't')
  assert.equal(must(`select has_function_privilege('${WORKER}','hive.company_d1_preflight(uuid,uuid)','EXECUTE')`), 'f')

  // ── K · Cierre seguro: sólo apaga y demuestra que la evidencia sigue ahí ───────────────
  must(`update hive.settings set value = 'true'::jsonb where key = 'plan_execution_authorized'`)
  assert.match(psql(`select hive.company_close_execution_hold('${user}'::uuid,'${request}'::uuid,'otra.persona')`).err, /OPERATOR_NAME_MISMATCH/)
  const closed = psql(`select hive.company_close_execution_hold('${user}'::uuid,'${request}'::uuid,${sqlLiteral(PERSON)})`)
  assert.ok(closed.ok, closed.err)
  assert.match(closed.out, /"execution_switch": false/)
  assert.match(closed.out, /"verified_evidence_preserved": 1/)
  assert.match(closed.out, /"consumed_authorizations_preserved": 1/)
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'plan_execution_authorized'`), 'false')
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'emergency_stop'`), 'false', 'el cierre no toca la parada de emergencia')
  assert.equal(must(`select count(*) from hive.company_task_evidence where status = 'VERIFIED'`), '1')
  // La cuota vuelve a quedar como estaba en esta base de pruebas.
  must(`update hive.settings set value = '1'::jsonb where key = 'max_operative_agents'`)
  assert.equal(must(`select value #>> '{}' from hive.settings where key = 'max_operative_agents'`), '1')
  assert.match(asWriter(`select hive.company_close_execution_hold('${user}'::uuid,'${request}'::uuid,'${PERSON}')`).err, /permission denied|denied/i)

  await server.stop()
  server = null
})

test.after(() => { if (server) return server.stop() })
