#!/usr/bin/env node
// UGO Hive · etapa 15, paso 2 · prepara la misión integral persistente en Neon TEST.
//
// Qué hace: lee el censo REAL y los perfiles de conocimiento de la base de TEST, construye la
// misión de la empresa con el código del repositorio, la audita y —sólo con `--apply`— la registra
// en `hive.company_missions` / `hive.department_plans` con el Super Admin autenticado.
//
// Qué NO hace: no autoriza ninguna tarea, no enciende el interruptor de ejecución, no encola
// trabajos, no activa ni rota agentes, no consume inferencia y no toca PROD. Si detecta que algo
// de eso ya está encendido, se niega y no escribe.
//
// Uso:
//   export HIVE_TEST_DATABASE_URL='postgresql://…'          # o PGHOST/PGPORT/PGUSER/PGPASSWORD
//   export HIVE_OPERATOR_USER_ID='<uuid del Super Admin>'   # el mismo `requested_by` de la misión
//   node scripts/hive/stage15-neon-mission.mjs --verify     # sólo comprueba el estado
//   node scripts/hive/stage15-neon-mission.mjs              # modo seco: muestra lo que haría
//   node scripts/hive/stage15-neon-mission.mjs --apply      # registra la misión (idempotente)
//
// La URL nunca se imprime ni se guarda: viaja al proceso `psql` por variable de entorno.

import { spawnSync } from 'node:child_process'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { auditCompanyMission, buildCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { STAGE15_MISSION_REQUEST_ID } from './declared-test-state.mjs'

export const STAGE15_NEON_VERSION = 'stage15-neon-mission-v1'
export const CHAIN = Object.freeze([
  { task_key: 'D1_INITIAL', department_id: 1, profile_key: 'department-executive' },
  { task_key: 'D9_QA', department_id: 9, profile_key: 'department-qa' },
  { task_key: 'D14_AUDIT', department_id: 14, profile_key: 'department-audit' },
  { task_key: 'D1_FINAL', department_id: 1, profile_key: 'department-executive' },
])

const text = value => (value == null ? '' : String(value).trim())

/** Ejecuta psql y devuelve las filas ya recortadas. La URL viaja por entorno, nunca por argv. */
export function psqlRows(sql, { env = process.env } = {}) {
  const bin = env.HIVE_TEST_PSQL_BIN || 'psql'
  const url = text(env.HIVE_TEST_DATABASE_URL)
  const args = ['-X', '-q', '-A', '-t', '-v', 'ON_ERROR_STOP=1', '-c', sql]
  if (url) args.unshift('-d', url)
  const result = spawnSync(bin, args, { encoding: 'utf8', env })
  return {
    ok: result.status === 0,
    rows: (result.stdout || '').trim() === '' ? [] : (result.stdout || '').trim().split('\n'),
    err: (result.stderr || '').trim(),
  }
}

const JSON_PROBE = `(select jsonb_build_object(
  'user', :'user'::text,
  'mission_exists', exists(select 1 from hive.company_missions m where m.requested_by = :'user'::uuid and m.request_id = :'request'::uuid),
  'plan_exists', exists(select 1 from hive.department_plans p where p.requested_by = :'user'::uuid and p.request_id = :'request'::uuid),
  'phase', case when exists(select 1 from hive.company_missions m where m.requested_by = :'user'::uuid and m.request_id = :'request'::uuid)
                then hive.console_company_mission_phase(:'user'::uuid, :'request'::uuid) ->> 'phase' else null end,
  'operator_table', to_regclass('hive.console_operator') is not null,
  'operator', case when to_regclass('hive.console_operator') is null then null
                   else (select jsonb_build_object('display_name', display_name, 'role', role, 'active', active)
                           from hive.console_operator where user_id = :'user'::uuid) end,
  'settings', (select jsonb_object_agg(key, value) from hive.settings
                where key in ('plan_execution_authorized','emergency_stop','max_operative_agents')),
  'agents', (select coalesce(jsonb_agg(jsonb_build_object('agent_key', agent_key, 'department_id', department_id, 'state', state)
                    order by department_id), '[]'::jsonb) from hive.agents where department_id in (1,9,14)),
  'knowledge', (select coalesce(jsonb_agg(jsonb_build_object('knowledge_key', knowledge_key, 'revision', revision,
                       'department_id', department_id, 'kind', kind) order by department_id), '[]'::jsonb)
                 from hive.knowledge_revision where department_id in (1,9,14) and kind = 'PROFILE'),
  'mission_jobs', (select count(*) from hive.jobs j
                    where j.payload->>'requested_by' = :'user' and j.payload->>'request_id' = :'request'),
  'open_jobs', (select count(*) from hive.jobs where state in ('QUEUED','LEASED'))
)::text)`

/** Lectura pura del estado real. No escribe nada. */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function readState({ env = process.env, userId, requestId = STAGE15_MISSION_REQUEST_ID } = {}) {
  if (!UUID.test(text(userId)) || !UUID.test(text(requestId))) return { ok: false, code: 'INVALID_ID', detail: 'uuid' }
  const sql = `${JSON_PROBE.replaceAll(":'user'", `'${userId}'`).replaceAll(":'request'", `'${requestId}'`)}`
  const result = psqlRows(sql, { env })
  if (!result.ok) return { ok: false, code: 'NEON_READ_FAILED', detail: result.err.slice(0, 300) }
  try {
    return { ok: true, state: JSON.parse(result.rows[0]) }
  } catch {
    return { ok: false, code: 'NEON_READ_INVALID', detail: result.rows[0]?.slice(0, 200) ?? 'sin salida' }
  }
}

/**
 * Censo real → catálogo para `buildCompanyMission`, emparejando por AGENTE y departamento.
 *
 * Un departamento puede tener varios agentes (QA tiene cuatro en el catálogo real): tomar «el
 * agente del departamento» a ciegas atribuiría a la cadena el estado de otro puesto. Se toma
 * exactamente el agente que la cadena va a usar; si no está en el censo, queda MISSING —no se
 * hereda el estado de un compañero de departamento.
 */
export function censusFromState(state) {
  const byKey = new Map((state.agents ?? []).map(agent => [`${Number(agent.department_id)}:${text(agent.agent_key)}`, agent]))
  return DEPARTMENTS.map(department => {
    const agent = byKey.get(`${department.id}:${department.agent_key}`)
    return {
      agent_key: department.agent_key,
      department_id: department.id,
      state: agent ? text(agent.state).toUpperCase() : 'MISSING',
    }
  })
}

const PROMPT = 'Misión integral de la empresa: planificar, revisar, auditar y consolidar con evidencia verificada, sin ejecutar cambios externos.'

/**
 * Construye el plan y evalúa si se puede registrar. Función pura: recibe el estado real.
 * Devuelve `blockers` con lo que impide registrar; nunca los rellena por suposición.
 */
export function planPreparation({ state, userId, requestId = STAGE15_MISSION_REQUEST_ID }) {
  const blockers = []
  const settings = state.settings ?? {}
  const switchOn = settings.plan_execution_authorized === true || settings.plan_execution_authorized === 'true'
  if (switchOn) blockers.push('EXECUTION_SWITCH_ON')
  if (settings.emergency_stop === true) blockers.push('EMERGENCY_STOP_ON')
  if (state.operator_table !== true) blockers.push('IDENTITY_HARDENING_NOT_APPLIED')
  if (!state.operator) blockers.push('OPERATOR_NOT_REGISTERED')
  else if (state.operator.active !== true) blockers.push('OPERATOR_INACTIVE')
  else if (state.operator.role !== 'SUPER_ADMIN') blockers.push('OPERATOR_NOT_SUPERADMIN')
  if (Number(state.open_jobs ?? 0) > 0) blockers.push('ACTIVE_JOBS_IN_FLIGHT')
  if (Number(state.mission_jobs ?? 0) > 0) blockers.push('MISSION_ALREADY_HAS_JOBS')

  const census = censusFromState(state)
  const knowledge = (state.knowledge ?? []).map(row => ({
    knowledge_key: row.knowledge_key, revision: Number(row.revision), department_id: Number(row.department_id), kind: row.kind,
  }))
  const missingProfiles = CHAIN.filter(entry => !knowledge.some(row =>
    row.department_id === entry.department_id && row.knowledge_key === entry.profile_key))
  if (missingProfiles.length > 0) blockers.push(`PROFILE_MISSING:${missingProfiles.map(entry => entry.profile_key).join(',')}`)

  const mission = buildCompanyMission({ catalog: census, knowledge, requestId, prompt: PROMPT })
  const audit = auditCompanyMission(mission)
  const readiness = missionReadiness(mission)
  if (!audit.ok) blockers.push(`PLAN_INVALID:${audit.problems.join(',')}`)
  if (mission.status === 'BLOCKED') blockers.push('MISSION_BLOCKED')

  return {
    version: STAGE15_NEON_VERSION,
    request_id: requestId,
    user_id: userId,
    prompt: PROMPT,
    mission,
    audit,
    readiness,
    census,
    knowledge,
    settings,
    operator: state.operator ?? null,
    blockers,
    can_register: blockers.length === 0 && state.mission_exists !== true,
    already_registered: state.mission_exists === true,
  }
}

/** Registra la misión. Idempotente: si ya existe, no la vuelve a escribir. */
export function registerMission({ plan, env = process.env }) {
  if (!plan.can_register) return { ok: false, code: 'NOT_REGISTERABLE', blockers: plan.blockers }
  const literal = value => `$j$${JSON.stringify(value)}$j$`
  const sql = `select hive.console_company_register_mission('${plan.user_id}'::uuid, '${plan.request_id}'::uuid, $t$${plan.prompt}$t$, ${literal(plan.mission)}::jsonb)::text`
  const result = psqlRows(sql, { env })
  if (!result.ok) return { ok: false, code: 'REGISTER_FAILED', detail: result.err.slice(0, 300) }
  return { ok: true, result: result.rows[0] ?? '' }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const userId = text(process.env.HIVE_OPERATOR_USER_ID)
  const apply = process.argv.includes('--apply')
  const verifyOnly = process.argv.includes('--verify')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) {
    process.stderr.write('FALTA_OPERADOR: exportá HIVE_OPERATOR_USER_ID con el uuid del Super Admin autenticado\n')
    process.exit(2)
  }
  const read = readState({ userId })
  if (!read.ok) {
    process.stderr.write(`NEON_NO_DISPONIBLE: ${read.code} ${read.detail ?? ''}\n`.trim() + '\n')
    process.exit(2)
  }
  const plan = planPreparation({ state: read.state, userId })
  const summary = {
    version: plan.version,
    request_id: plan.request_id,
    mission_mode: plan.mission.mode,
    mission_status: plan.mission.status,
    audit_ok: plan.audit.ok,
    prepared: plan.readiness.prepared,
    awaiting_rotation: plan.readiness.awaiting_rotation,
    executable: plan.readiness.executable,
    already_registered: plan.already_registered,
    can_register: plan.can_register,
    blockers: plan.blockers,
    settings: plan.settings,
    operator: plan.operator,
    census: plan.census.filter(agent => ['OPERATIVE', 'REGISTERED'].includes(agent.state)),
    chain: plan.mission.tasks.map(task => ({
      task_key: task.task_key,
      kind: task.kind,
      agent_key: task.agent_key,
      department_id: task.department_id,
      availability: task.availability ?? null,
      depends_on: task.depends_on,
    })),
    jobs_for_mission: read.state.mission_jobs,
  }
  if (verifyOnly) {
    process.stdout.write(`${JSON.stringify({ mode: 'verify', ...summary }, null, 2)}\n`)
    process.exit(plan.audit.ok && plan.blockers.filter(code => code !== 'MISSION_ALREADY_HAS_JOBS').length === 0 ? 0 : 1)
  }
  if (!apply) {
    process.stdout.write(`${JSON.stringify({ mode: 'dry-run', wrote: false, ...summary }, null, 2)}\n`)
    process.exit(plan.can_register || plan.already_registered ? 0 : 1)
  }
  const registered = plan.already_registered ? { ok: true, result: 'ALREADY_REGISTERED' } : registerMission({ plan })
  const after = readState({ userId })
  const output = {
    mode: 'apply', registered, summary,
    after: after.ok ? {
      mission_exists: after.state.mission_exists,
      phase: after.state.phase,
      jobs_for_mission: after.state.mission_jobs,
      settings: after.state.settings,
    } : after,
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
  const ok = registered.ok && after.ok && after.state.mission_exists === true
    && Number(after.state.mission_jobs) === 0
    && after.state.settings?.plan_execution_authorized !== true
  process.exit(ok ? 0 : 1)
}
