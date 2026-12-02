// Cliente del endpoint autenticado de Hive TEST (lectura real de la cola).
//
// El endpoint entrega una instantánea ya validada por el servidor con un rol de SÓLO
// lectura. Este módulo no confía en la forma recibida: la vuelve a validar y, si algo no
// encaja, devuelve null en lugar de pintar números dudosos.

export type HiveQueueMetrics = {
  queued: number
  leased: number
  succeeded: number
  failed: number
  cancelled: number
  stale_leases: number
  effects_applied: number
}

export type HiveCensus = {
  total: number
  operative: number
  connected: number
  registered: number
  disabled: number
  max_operative_agents: number
}

export type HiveQuotaView = {
  provider: string
  calls: number | null
  tokens: number | null
  percent_used: number | null
  level: string
  allow_new_secondary_tasks: boolean
  monthly_quota: string
}

export type HiveDepartmentView = {
  id: number | null
  key: string
  name: string
  agents_total: number
  operative: number
  connected: number
  registered: number
  disabled: number
}

/**
 * Estado real de un departamento. Tres cosas distintas, que antes se confundían:
 *  · `agent_key`/`agent_state`  → TITULAR canónico (carta de la empresa) y su estado real;
 *  · `effective_agent_key`      → quién está operativo AHORA (puede ser un especialista);
 *  · `specialists`              → el resto del departamento, con su estado.
 * Y dos estadísticas: `succeeded_jobs` es del DEPARTAMENTO (histórica, incluye especialistas);
 * `agent_succeeded_jobs` es del TITULAR y de nadie más. `MISSING` = no reconciliado.
 */
export type HiveActivationView = {
  department_id: number | null
  name: string
  agent_key: string | null
  agent_state: 'OPERATIVE' | 'CONNECTED' | 'REGISTERED' | 'DISABLED' | 'MISSING'
  titular_registered: boolean
  effective_agent_key: string | null
  effective_agent_state: string | null
  profile: { key: string; revision: number | null } | null
  succeeded_jobs: number
  agent_succeeded_jobs: number
  specialists: { agent_key: string; state: string }[]
}

export type HiveSnapshot = {
  environment: 'TEST'
  read_only: true
  source: 'hive_reader'
  schema_version: string
  generated_at: string | null
  queue: HiveQueueMetrics
  census: HiveCensus
  emergency: { stop: boolean; code: string | null }
  departments: HiveDepartmentView[]
  activation: HiveActivationView[]
  plan_execution_authorized: boolean
  agents_unassigned: number
  quotas: { openrouter: HiveQuotaView; openclaw: HiveQuotaView }
  circuits: Array<{ provider: string; failures: number; blocked_until: string | null }>
  recent_events: Array<{ job_id: string; event: string; actor: string | null; created_at: string }>
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0

const numberOrNull = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

function quota(value: unknown): HiveQuotaView | null {
  if (!isObject(value)) return null
  return {
    provider: typeof value.provider === 'string' ? value.provider : 'UNKNOWN',
    calls: numberOrNull(value.calls),
    tokens: numberOrNull(value.tokens),
    percent_used: numberOrNull(value.percent_used),
    level: typeof value.level === 'string' ? value.level : 'UNKNOWN',
    allow_new_secondary_tasks: value.allow_new_secondary_tasks === true,
    monthly_quota: typeof value.monthly_quota === 'string' ? value.monthly_quota : 'UNKNOWN',
  }
}

/** Valida la instantánea recibida. Devuelve null si falta cualquier campo obligatorio. */
export function parseHiveSnapshot(payload: unknown): HiveSnapshot | null {
  if (!isObject(payload)) return null
  if (payload.environment !== 'TEST' || payload.read_only !== true || payload.source !== 'hive_reader') return null
  const queue = payload.queue
  const census = payload.census
  if (!isObject(queue) || !isObject(census)) return null
  for (const key of ['queued', 'leased', 'succeeded', 'failed', 'cancelled', 'stale_leases', 'effects_applied'] as const) {
    if (!isCount(queue[key])) return null
  }
  for (const key of ['total', 'operative', 'connected', 'registered', 'disabled', 'max_operative_agents'] as const) {
    if (!isCount(census[key])) return null
  }
  const emergency = payload.emergency
  if (!isObject(emergency) || typeof emergency.stop !== 'boolean') return null
  const quotas = payload.quotas
  if (!isObject(quotas)) return null
  const openrouter = quota(quotas.openrouter)
  const openclaw = quota(quotas.openclaw)
  if (!openrouter || !openclaw) return null
  return {
    environment: 'TEST',
    read_only: true,
    source: 'hive_reader',
    schema_version: typeof payload.schema_version === 'string' ? payload.schema_version : 'UNKNOWN',
    generated_at: typeof payload.generated_at === 'string' ? payload.generated_at : null,
    queue: {
      queued: queue.queued as number,
      leased: queue.leased as number,
      succeeded: queue.succeeded as number,
      failed: queue.failed as number,
      cancelled: queue.cancelled as number,
      stale_leases: queue.stale_leases as number,
      effects_applied: queue.effects_applied as number,
    },
    census: {
      total: census.total as number,
      operative: census.operative as number,
      connected: census.connected as number,
      registered: census.registered as number,
      disabled: census.disabled as number,
      max_operative_agents: census.max_operative_agents as number,
    },
    emergency: { stop: emergency.stop, code: typeof emergency.code === 'string' ? emergency.code : null },
    departments: Array.isArray(payload.departments)
      ? payload.departments.filter(isObject).map(item => ({
          id: Number.isInteger(item.id) ? (item.id as number) : null,
          key: typeof item.key === 'string' ? item.key : 'UNKNOWN',
          name: typeof item.name === 'string' ? item.name : 'UNKNOWN',
          agents_total: isCount(item.agents_total) ? item.agents_total : 0,
          operative: isCount(item.operative) ? item.operative : 0,
          connected: isCount(item.connected) ? item.connected : 0,
          registered: isCount(item.registered) ? item.registered : 0,
          disabled: isCount(item.disabled) ? item.disabled : 0,
        }))
      : [],
    // Etapa 8: el estado de activación se valida campo a campo. Un agente desconocido se
    // declara MISSING, nunca se asume operativo; un perfil incompleto queda en null.
    activation: Array.isArray(payload.activation)
      ? payload.activation.filter(isObject).slice(0, 13).map(item => ({
          department_id: Number.isInteger(item.department_id) ? (item.department_id as number) : null,
          name: typeof item.name === 'string' ? item.name : 'UNKNOWN',
          agent_key: typeof item.agent_key === 'string' ? item.agent_key : null,
          agent_state: (['OPERATIVE', 'CONNECTED', 'REGISTERED', 'DISABLED'] as const).includes(item.agent_state as never)
            ? (item.agent_state as HiveActivationView['agent_state'])
            : 'MISSING',
          titular_registered: item.titular_registered === true,
          effective_agent_key: typeof item.effective_agent_key === 'string' ? item.effective_agent_key : null,
          effective_agent_state: typeof item.effective_agent_state === 'string' ? item.effective_agent_state : null,
          profile: isObject(item.profile) && typeof item.profile.key === 'string'
            ? { key: item.profile.key, revision: Number.isInteger(item.profile.revision) ? (item.profile.revision as number) : null }
            : null,
          succeeded_jobs: isCount(item.succeeded_jobs) ? item.succeeded_jobs : 0,
          agent_succeeded_jobs: isCount(item.agent_succeeded_jobs) ? item.agent_succeeded_jobs : 0,
          specialists: Array.isArray(item.specialists)
            ? item.specialists.filter(isObject).map(entry => ({
                agent_key: typeof entry.agent_key === 'string' ? entry.agent_key : 'UNKNOWN',
                state: typeof entry.state === 'string' ? entry.state : 'MISSING',
              })).slice(0, 40)
            : [],
        }))
      : [],
    plan_execution_authorized: payload.plan_execution_authorized === true,
    agents_unassigned: isCount(payload.agents_unassigned) ? payload.agents_unassigned : 0,
    quotas: { openrouter, openclaw },
    circuits: Array.isArray(payload.circuits)
      ? payload.circuits.filter(isObject).map(item => ({
          provider: typeof item.provider === 'string' ? item.provider : 'UNKNOWN',
          failures: isCount(item.failures) ? item.failures : 0,
          blocked_until: typeof item.blocked_until === 'string' ? item.blocked_until : null,
        }))
      : [],
    recent_events: Array.isArray(payload.recent_events)
      ? payload.recent_events.filter(isObject).map(item => ({
          job_id: typeof item.job_id === 'string' ? item.job_id : '',
          event: typeof item.event === 'string' ? item.event : 'UNKNOWN',
          actor: typeof item.actor === 'string' ? item.actor : null,
          created_at: typeof item.created_at === 'string' ? item.created_at : '',
        }))
      : [],
  }
}

/**
 * URL pública del endpoint de consola (Render TEST). No es secreto: el servidor exige JWT de
 * Supabase con rol superadmin y sólo acepta los orígenes declarados.
 *
 * Antes dependía EXCLUSIVAMENTE de `VITE_HIVE_CONSOLE_API`, que no está definida en el
 * entorno de Vercel: la consola quedaba "no configurada" y la planificación desplegada era
 * inalcanzable. Se fija el servicio autorizado como valor por defecto y la variable de
 * entorno lo puede sobrescribir (por ejemplo, para probar contra otra instancia TEST).
 */
const DEFAULT_HIVE_CONSOLE_ENDPOINT = 'https://ugo-hive-console-api.onrender.com'

export const HIVE_CONSOLE_ENDPOINT = String(
  (import.meta.env?.VITE_HIVE_CONSOLE_API as string | undefined) || DEFAULT_HIVE_CONSOLE_ENDPOINT,
).trim().replace(/\/$/, '')

/**
 * Identidad del operador tal como la confirma el SERVIDOR (no el navegador). El UUID es el dato
 * que hace falta para registrar al Super Admin en Neon; el token nunca se devuelve ni se guarda.
 */
export type HiveOperator = {
  user_id: string
  role: 'SUPER_ADMIN'
  active: true
  email: string | null
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseHiveOperator(payload: unknown): HiveOperator | null {
  if (!isObject(payload) || payload.environment !== 'TEST') return null
  const operator = payload.operator
  if (!isObject(operator)) return null
  if (typeof operator.user_id !== 'string' || !UUID.test(operator.user_id)) return null
  if (operator.role !== 'SUPER_ADMIN' || operator.active !== true) return null
  return {
    user_id: operator.user_id.toLowerCase(),
    role: 'SUPER_ADMIN',
    active: true,
    email: typeof operator.email === 'string' ? operator.email : null,
  }
}

/** Una sola lectura de `/api/hive/me`, con el mismo criterio: sin reintentos ni sondeo. */
export async function loadHiveOperator(options: {
  endpoint?: string
  token: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<HiveOperator> {
  const endpoint = (options.endpoint ?? HIVE_CONSOLE_ENDPOINT).replace(/\/$/, '')
  if (!endpoint) throw Object.assign(new Error('NOT_CONFIGURED'), { code: 'NOT_CONFIGURED' as const })
  const call = options.fetchImpl ?? fetch
  const caller = options.signal ?? new AbortController().signal
  const signal = AbortSignal.any([caller, AbortSignal.timeout(options.timeoutMs ?? 8000)])
  let response: Response
  try {
    response = await call(`${endpoint}/api/hive/me`, {
      method: 'GET',
      headers: { authorization: `Bearer ${options.token}`, accept: 'application/json' },
      signal, cache: 'no-store', redirect: 'error',
    })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw Object.assign(new Error(timedOut ? 'TIMEOUT' : 'UNAVAILABLE'), { code: timedOut ? 'TIMEOUT' : 'UNAVAILABLE' })
  }
  if (response.status === 401) throw Object.assign(new Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED' as const })
  if (response.status === 403) throw Object.assign(new Error('FORBIDDEN'), { code: 'FORBIDDEN' as const })
  if (!response.ok) throw Object.assign(new Error('UNAVAILABLE'), { code: 'UNAVAILABLE' as const })
  const operator = parseHiveOperator(await response.json())
  if (!operator) throw Object.assign(new Error('INVALID'), { code: 'INVALID' as const })
  return operator
}

export type HiveSnapshotError = 'NOT_CONFIGURED' | 'AUTH_REQUIRED' | 'FORBIDDEN' | 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID'

/**
 * Una sola lectura, acotada por AbortSignal. Sin reintentos ni sondeo: si falla, la consola
 * lo dice; nunca rellena con datos de ejemplo.
 */
export async function loadHiveSnapshot(options: {
  endpoint?: string
  token: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<HiveSnapshot> {
  const endpoint = (options.endpoint ?? HIVE_CONSOLE_ENDPOINT).replace(/\/$/, '')
  if (!endpoint) throw Object.assign(new Error('NOT_CONFIGURED'), { code: 'NOT_CONFIGURED' as const })
  const call = options.fetchImpl ?? fetch
  // Doble cota: la del llamador y la propia (8 s por defecto). Nunca una petición abierta.
  const caller = options.signal ?? new AbortController().signal
  const signal = AbortSignal.any([caller, AbortSignal.timeout(options.timeoutMs ?? 8000)])
  let response: Response
  try {
    response = await call(`${endpoint}/api/hive/snapshot`, {
      method: 'GET',
      headers: { authorization: `Bearer ${options.token}`, accept: 'application/json' },
      signal,
      cache: 'no-store',
      redirect: 'error',
    })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw Object.assign(new Error(timedOut ? 'TIMEOUT' : 'UNAVAILABLE'), { code: timedOut ? 'TIMEOUT' : 'UNAVAILABLE' })
  }
  if (response.status === 401) throw Object.assign(new Error('AUTH_REQUIRED'), { code: 'AUTH_REQUIRED' as const })
  if (response.status === 403) throw Object.assign(new Error('FORBIDDEN'), { code: 'FORBIDDEN' as const })
  if (!response.ok) throw Object.assign(new Error('UNAVAILABLE'), { code: 'UNAVAILABLE' as const })
  const snapshot = parseHiveSnapshot(await response.json())
  if (!snapshot) throw Object.assign(new Error('INVALID'), { code: 'INVALID' as const })
  return snapshot
}
