// UGO Hive · consola Super Admin · lectura real de la cola.
//
// Una sola consulta, de sólo lectura, con el rol `hive_reader` (nunca el del worker). La
// forma de la respuesta se valida aquí: si la base devuelve algo distinto de lo esperado,
// la API responde error en vez de servir números dudosos.

export const SNAPSHOT_SQL = `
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
    -- Etapa 8 · estado de activación por departamento. Se informa lo que la base sabe:
    -- agente responsable, su estado real y si existe perfil vigente. La consola calcula la
    -- recomendación con activation-plan.mjs; aquí NO se declara nada operativo por existir.
    'activation', coalesce((select jsonb_agg(jsonb_build_object(
        'department_id', d.id, 'name', d.name,
        'agent_key', ag.agent_key, 'agent_state', ag.state,
        'profile_key', pr.knowledge_key, 'profile_revision', pr.revision,
        'succeeded_jobs', coalesce(jb.succeeded, 0)) order by d.id)
      from hive.departments d
      left join lateral (select a.agent_key, a.state from hive.agents a
                          where a.department_id = d.id order by a.agent_key limit 1) ag on true
      left join lateral (select k.knowledge_key, k.revision from hive.knowledge_revision k
                          where k.department_id = d.id and k.kind = 'PROFILE'
                          order by k.revision desc limit 1) pr on true
      left join lateral (select count(*) succeeded from hive.jobs j
                          where j.department_id = d.id and j.state = 'SUCCEEDED') jb on true), '[]'::jsonb),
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
    // Etapa 8 · lo que la base sabe de cada departamento. Se normaliza la forma y se descarta
    // lo desconocido; la consola recibe estados reales, no promesas.
    activation: Array.isArray(raw.activation) ? raw.activation.filter(isObject).slice(0, 13).map(row => ({
      department_id: Number.isInteger(row.department_id) ? row.department_id : null,
      name: typeof row.name === 'string' ? row.name : 'UNKNOWN',
      agent_key: typeof row.agent_key === 'string' ? row.agent_key : null,
      agent_state: typeof row.agent_state === 'string' ? row.agent_state : 'MISSING',
      profile: typeof row.profile_key === 'string'
        ? { key: row.profile_key, revision: Number.isInteger(row.profile_revision) ? row.profile_revision : null }
        : null,
      succeeded_jobs: isCount(row.succeeded_jobs) ? row.succeeded_jobs : 0,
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
