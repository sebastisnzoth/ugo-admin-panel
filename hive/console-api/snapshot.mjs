// UGO Hive · consola Super Admin · lectura real de la cola.
//
// Una sola consulta, de sólo lectura, con el rol `hive_reader` (nunca el del worker). La
// forma de la respuesta se valida aquí: si la base devuelve algo distinto de lo esperado,
// la API responde error en vez de servir números dudosos.
//
// Titulares departamentales: el titular de un departamento es el agente que declara la carta
// de la empresa (`company-charter.mjs`), NO el primero por orden alfabético. Antes de esta
// corrección, `order by a.agent_key limit 1` atribuía D1 al especialista que alfabéticamente
// fuera anterior a `executive-orchestrator`, y el panel lo presentaba como responsable de las
// tareas de otro. El catálogo se inyecta como dato (`jsonb_to_recordset`), así que la consulta
// sigue siendo una sola y no hay dos listas que se puedan desincronizar.

import { DEPARTMENTS } from '../worker/company-charter.mjs'

/** Carta canónica → filas que la consulta usa como fuente única del titular. */
export const DEPARTMENT_TITULARS = Object.freeze(DEPARTMENTS.map(department => Object.freeze({
  department_id: department.id,
  agent_key: department.agent_key,
  profile_key: department.profile_key,
})))

const AGENT_KEY = /^[a-z][a-z0-9-]{2,63}$/
const PROFILE_KEY = /^[a-z][a-z0-9-]{2,63}$/

/** Literal JSONB del catálogo. Se valida la forma antes de interpolar: nada entra sin comprobación. */
export function titularsLiteral(titulars = DEPARTMENT_TITULARS) {
  if (!Array.isArray(titulars) || titulars.length === 0) throw new Error('TITULARS_EMPTY')
  const rows = titulars.map(row => {
    if (!Number.isInteger(row.department_id) || row.department_id < 1 || row.department_id > 99) throw new Error('TITULAR_DEPARTMENT_INVALID')
    if (!AGENT_KEY.test(String(row.agent_key))) throw new Error('TITULAR_AGENT_INVALID')
    if (!PROFILE_KEY.test(String(row.profile_key))) throw new Error('TITULAR_PROFILE_INVALID')
    return { department_id: row.department_id, agent_key: row.agent_key, profile_key: row.profile_key }
  })
  return JSON.stringify(rows).replace(/'/g, "''")
}

const TITULARS_LITERAL = titularsLiteral()

export const SNAPSHOT_SQL = `
  with titular as (
    select * from jsonb_to_recordset('${TITULARS_LITERAL}'::jsonb)
      as x(department_id integer, agent_key text, profile_key text)
  )
  select jsonb_build_object(
    'schema_version', (select value from hive.meta where key = 'schema_version'),
    'destination_fingerprint_algo', (select value from hive.meta where key = 'destination_fingerprint_algo'),
    'queue', hive.queue_metrics(),
    'census', hive.agent_census(),
    'emergency_stop', coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop'), false),
    'emergency_code', (select value #>> '{}' from hive.settings where key = 'emergency_stop_code'),
    'quotas', jsonb_build_object(
      'openrouter', hive.quota_state('openrouter'),
      'openclaw',   hive.quota_state('openclaw')),
    'departments', coalesce((select jsonb_agg(jsonb_build_object(
        'id', d.id, 'key', d.key, 'name', d.name,
        'agents_total', coalesce(a.total, 0),
        'operative', coalesce(a.operative, 0),
        'connected', coalesce(a.connected, 0),
        'registered', coalesce(a.registered, 0),
        'disabled', coalesce(a.disabled, 0)) order by d.id)
      from hive.departments d
      left join (select department_id,
                        count(*) total,
                        count(*) filter (where state = 'OPERATIVE')  operative,
                        count(*) filter (where state = 'CONNECTED')  connected,
                        count(*) filter (where state = 'REGISTERED') registered,
                        count(*) filter (where state = 'DISABLED')   disabled
                   from hive.agents group by department_id) a on a.department_id = d.id), '[]'::jsonb),
    -- Estado de activación por departamento, con tres cosas separadas que antes se confundían:
    --   · TITULAR       → el agente que declara la carta de la empresa, con su estado real;
    --   · EFECTIVO      → quién está operativo AHORA (puede ser un especialista, no el titular);
    --   · ESPECIALISTAS → el resto del departamento, cada uno con su estado.
    -- Las estadísticas también se separan: las del departamento son históricas (incluyen
    -- trabajos de otros especialistas); las del titular son suyas y de nadie más.
    'activation', coalesce((select jsonb_agg(jsonb_build_object(
        'department_id', d.id, 'name', d.name,
        'agent_key', t.agent_key, 'agent_state', coalesce(a.state, 'MISSING'),
        'titular_registered', a.agent_key is not null,
        'effective_agent_key', eff.agent_key, 'effective_agent_state', eff.state,
        'profile_key', pr.knowledge_key, 'profile_revision', pr.revision,
        'succeeded_jobs', coalesce(jbd.succeeded, 0),
        'agent_succeeded_jobs', coalesce(jba.succeeded, 0),
        'specialists', coalesce(spc.list, '[]'::jsonb)) order by d.id)
      from hive.departments d
      left join titular t on t.department_id = d.id
      left join hive.agents a on a.department_id = d.id and a.agent_key = t.agent_key
      left join lateral (select x.agent_key, x.state from hive.agents x
                          where x.department_id = d.id and x.state = 'OPERATIVE'
                          order by (x.agent_key = t.agent_key) desc, x.agent_key limit 1) eff on true
      left join lateral (select k.knowledge_key, k.revision from hive.knowledge_revision k
                          where k.department_id = d.id and k.kind = 'PROFILE'
                          order by k.revision desc limit 1) pr on true
      left join lateral (select count(*) succeeded from hive.jobs j
                          where j.department_id = d.id and j.state = 'SUCCEEDED') jbd on true
      left join lateral (select count(*) succeeded from hive.jobs j
                          where j.department_id = d.id and j.agent_key = t.agent_key
                            and j.state = 'SUCCEEDED') jba on true
      left join lateral (select jsonb_agg(jsonb_build_object('agent_key', x.agent_key, 'state', x.state)
                                          order by x.agent_key) list
                          from hive.agents x
                          where x.department_id = d.id and x.agent_key is distinct from t.agent_key) spc on true), '[]'::jsonb),
    'plan_execution_authorized', coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'plan_execution_authorized'), false),
    'circuits', coalesce((select jsonb_agg(jsonb_build_object(
        'provider', provider, 'failures', failures, 'blocked_until', blocked_until))
      from hive.provider_circuits), '[]'::jsonb),
    'recent_events', coalesce((select jsonb_agg(jsonb_build_object(
        'job_id', job_id, 'event', event, 'actor', actor, 'created_at', created_at) order by created_at desc)
      from (select job_id, event, actor, created_at from hive.job_events
            order by created_at desc, id desc limit 10) latest), '[]'::jsonb),
    'generated_at', now()
  )::text;
`

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const isCount = value => Number.isInteger(value) && value >= 0

const REQUIRED_QUEUE_KEYS = ['queued', 'leased', 'succeeded', 'failed', 'cancelled', 'stale_leases', 'effects_applied']
const REQUIRED_CENSUS_KEYS = ['total', 'operative', 'connected', 'registered', 'disabled', 'max_operative_agents']

export class SnapshotError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
  }
}

/** Valida y normaliza la respuesta de la base. Lanza SnapshotError si no encaja. */
export function normalizeSnapshot(raw) {
  if (!isObject(raw)) throw new SnapshotError('SNAPSHOT_INVALID', 'no es un objeto')
  const { queue, census } = raw
  if (!isObject(queue)) throw new SnapshotError('SNAPSHOT_INVALID', 'falta queue')
  if (!isObject(census)) throw new SnapshotError('SNAPSHOT_INVALID', 'falta census')
  for (const key of REQUIRED_QUEUE_KEYS) {
    if (!isCount(queue[key])) throw new SnapshotError('SNAPSHOT_INVALID', `queue.${key}`)
  }
  for (const key of REQUIRED_CENSUS_KEYS) {
    if (!isCount(census[key])) throw new SnapshotError('SNAPSHOT_INVALID', `census.${key}`)
  }
  if (typeof raw.emergency_stop !== 'boolean') throw new SnapshotError('SNAPSHOT_INVALID', 'emergency_stop')
  const quotas = isObject(raw.quotas) ? raw.quotas : {}
  const departments = Array.isArray(raw.departments)
    ? raw.departments.filter(isObject).map(item => ({
        id: Number.isInteger(item.id) ? item.id : null,
        key: typeof item.key === 'string' ? item.key : 'UNKNOWN',
        name: typeof item.name === 'string' ? item.name : 'UNKNOWN',
        agents_total: isCount(item.agents_total) ? item.agents_total : 0,
        operative: isCount(item.operative) ? item.operative : 0,
        connected: isCount(item.connected) ? item.connected : 0,
        registered: isCount(item.registered) ? item.registered : 0,
        disabled: isCount(item.disabled) ? item.disabled : 0,
      }))
    : []
  const assigned = departments.reduce((total, item) => total + item.agents_total, 0)
  return {
    environment: 'TEST',
    read_only: true,
    source: 'hive_reader',
    schema_version: raw.schema_version ?? 'UNKNOWN',
    generated_at: raw.generated_at ?? null,
    queue,
    census,
    emergency: { stop: raw.emergency_stop, code: raw.emergency_code ?? null },
    quotas: {
      openrouter: sanitizeQuota(quotas.openrouter),
      openclaw: sanitizeQuota(quotas.openclaw),
    },
    departments,
    // Estado por departamento. Se normaliza la forma y se descarta lo desconocido; la consola
    // recibe estados reales, no promesas. El titular viene del catálogo, no de la base; la base
    // sólo dice en qué estado está y quién está operativo ahora.
    activation: Array.isArray(raw.activation) ? raw.activation.filter(isObject).slice(0, 13).map(row => ({
      department_id: Number.isInteger(row.department_id) ? row.department_id : null,
      name: typeof row.name === 'string' ? row.name : 'UNKNOWN',
      agent_key: typeof row.agent_key === 'string' ? row.agent_key : null,
      agent_state: typeof row.agent_state === 'string' ? row.agent_state : 'MISSING',
      titular_registered: row.titular_registered === true,
      effective_agent_key: typeof row.effective_agent_key === 'string' ? row.effective_agent_key : null,
      effective_agent_state: typeof row.effective_agent_state === 'string' ? row.effective_agent_state : null,
      profile: typeof row.profile_key === 'string'
        ? { key: row.profile_key, revision: Number.isInteger(row.profile_revision) ? row.profile_revision : null }
        : null,
      // Estadística histórica del DEPARTAMENTO (incluye a todos sus especialistas).
      succeeded_jobs: isCount(row.succeeded_jobs) ? row.succeeded_jobs : 0,
      // Estadística del TITULAR: sólo trabajos de ese agente.
      agent_succeeded_jobs: isCount(row.agent_succeeded_jobs) ? row.agent_succeeded_jobs : 0,
      specialists: Array.isArray(row.specialists) ? row.specialists.filter(isObject).map(item => ({
        agent_key: typeof item.agent_key === 'string' ? item.agent_key : 'UNKNOWN',
        state: typeof item.state === 'string' ? item.state : 'MISSING',
      })) : [],
    })) : [],
    plan_execution_authorized: raw.plan_execution_authorized === true,
    agents_unassigned: Math.max(0, (census.total ?? 0) - assigned),
    circuits: Array.isArray(raw.circuits) ? raw.circuits.slice(0, 20) : [],
    recent_events: Array.isArray(raw.recent_events) ? raw.recent_events.slice(0, 10) : [],
  }
}

// Sólo lo que la consola necesita: nada de configuración interna ni de secretos.
function sanitizeQuota(quota) {
  if (!isObject(quota)) return { state: 'UNKNOWN' }
  return {
    provider: typeof quota.provider === 'string' ? quota.provider : 'UNKNOWN',
    calls: Number.isFinite(quota.calls) ? quota.calls : null,
    tokens: Number.isFinite(quota.tokens) ? quota.tokens : null,
    percent_used: Number.isFinite(quota.percent_used) ? quota.percent_used : null,
    level: typeof quota.level === 'string' ? quota.level : 'UNKNOWN',
    allow_new_secondary_tasks: quota.allow_new_secondary_tasks === true,
    // La cuota mensual no está medida: se declara UNKNOWN, no se estima.
    monthly_quota: quota.monthly_quota === 'UNKNOWN' || quota.monthly_quota === undefined ? 'UNKNOWN' : quota.monthly_quota,
  }
}

export function readSnapshot(client) {
  const text = client.json(SNAPSHOT_SQL)
  return normalizeSnapshot(text)
}

/** El endpoint sólo puede arrancar con un rol que no pueda escribir ni ejecutar la cola. */
export function readerFacts(client) {
  const facts = client.json(`
    select jsonb_build_object(
      'current_user', current_user,
      'is_superuser', (select rolsuper from pg_roles where rolname = current_user),
      'is_reader_member', pg_has_role(current_user, 'hive_reader', 'member'),
      'can_insert_jobs', has_table_privilege('hive.jobs', 'INSERT'),
      'can_update_jobs', has_table_privilege('hive.jobs', 'UPDATE'),
      'can_delete_jobs', has_table_privilege('hive.jobs', 'DELETE'),
      'can_reserve', has_function_privilege('hive.reserve_job(text,integer,text)', 'EXECUTE'),
      'can_complete', has_function_privilege('hive.complete_job(uuid,text,bigint,jsonb,text)', 'EXECUTE'),
      'can_select_jobs', has_table_privilege('hive.jobs', 'SELECT'),
      'can_read_metrics', has_function_privilege('hive.queue_metrics()', 'EXECUTE')
    )::text;`)
  const violations = []
  if (facts.is_superuser) violations.push('SUPERUSER')
  if (!facts.is_reader_member) violations.push('NOT_READER_ROLE')
  if (facts.can_insert_jobs || facts.can_update_jobs || facts.can_delete_jobs) violations.push('HAS_WRITE_PRIVILEGE')
  if (facts.can_reserve || facts.can_complete) violations.push('CAN_RUN_QUEUE')
  if (!facts.can_select_jobs || !facts.can_read_metrics) violations.push('MISSING_READ_PRIVILEGE')
  return { ...facts, ok: violations.length === 0, violations }
}
