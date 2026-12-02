// UGO Hive · misiones persistidas en Neon TEST, tal como las sirve la consola.
//
// Dos reglas que esta capa no rompe:
//   · una sola lectura por acción, sin sondeo y sin reintentos silenciosos;
//   · lo que el servidor no devuelve no se rellena. Sin datos, la consola dice «sin misiones»
//     o «no disponible», nunca una lista de ejemplo.
//
// La forma se valida aquí también: si el servidor cambiara y devolviera otra cosa, se declara
// inválido en vez de pintar estados inventados.

import { HIVE_CONSOLE_ENDPOINT } from './hiveConsoleApi'

/** Rutas fijas: nada se interpola, así que no pueden apuntar a otro endpoint. */
export const COMPANY_MISSIONS_ROUTE = '/api/hive/company/missions'
export const COMPANY_MISSION_ROUTE = '/api/hive/company/mission'

export type MissionTaskState = 'NOT_DISPATCHED' | 'QUEUED' | 'LEASED' | 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'CANCELLED'
export type MissionDecision = 'PENDING' | 'APPROVED' | 'REJECTED'

export type MissionTaskView = {
  task_key: string
  kind: 'AGENT_TASK' | 'HUMAN_GATE'
  agent_key: string | null
  department_id: number | null
  state: MissionTaskState
  delegation_verified: boolean
  evidence_ref: string
}

export type CompanyMissionView = {
  request_id: string
  created_at: string | null
  prompt_excerpt: string
  plan_status: string
  gates: { execution_authorized: boolean; execution_revoked: boolean; final_decided: boolean }
  final_decision: MissionDecision
  tasks: MissionTaskView[]
  findings_open: number
  rotations: number
  recoveries: number
  evidence_state: 'NO_EVIDENCE' | 'PARTIAL_EVIDENCE' | 'HAS_DELEGATED_EVIDENCE'
  blockers: string[]
  operative: number | null
  hugo_operative: boolean
}

export type CompanyMissionsError = 'NOT_CONFIGURED' | 'AUTH_REQUIRED' | 'FORBIDDEN' | 'TIMEOUT' | 'UNAVAILABLE' | 'INVALID'

const TASK_STATES: MissionTaskState[] = ['NOT_DISPATCHED', 'QUEUED', 'LEASED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED']
const DECISIONS: MissionDecision[] = ['PENDING', 'APPROVED', 'REJECTED']
const EVIDENCE = ['NO_EVIDENCE', 'PARTIAL_EVIDENCE', 'HAS_DELEGATED_EVIDENCE'] as const

const fail = (code: CompanyMissionsError) => Object.assign(new Error(code), { code })

/** Convierte la respuesta del servidor en la vista de la consola. Devuelve `null` si no encaja. */
export function parseCompanyMission(raw: unknown): CompanyMissionView | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const mission = raw as Record<string, unknown>
  if (typeof mission.request_id !== 'string') return null
  if (!Array.isArray(mission.tasks) || mission.tasks.length !== 5) return null
  const decision = String(mission.final_human_decision ?? 'PENDING') as MissionDecision
  if (!DECISIONS.includes(decision)) return null
  const evidence = String(mission.evidence_state ?? 'NO_EVIDENCE') as CompanyMissionView['evidence_state']
  if (!EVIDENCE.includes(evidence)) return null
  const tasks: MissionTaskView[] = []
  for (const item of mission.tasks as unknown[]) {
    if (!item || typeof item !== 'object') return null
    const task = item as Record<string, unknown>
    const state = String(task.state ?? 'NOT_DISPATCHED') as MissionTaskState
    if (!TASK_STATES.includes(state)) return null
    const kind = String(task.kind ?? '') as MissionTaskView['kind']
    if (kind !== 'AGENT_TASK' && kind !== 'HUMAN_GATE') return null
    tasks.push({
      task_key: String(task.task_key ?? ''),
      kind,
      agent_key: typeof task.agent_key === 'string' ? task.agent_key : null,
      department_id: typeof task.department_id === 'number' ? task.department_id : null,
      state,
      delegation_verified: task.delegation_verified === true,
      evidence_ref: String(task.evidence_ref ?? ''),
    })
  }
  const gates = (mission.gates && typeof mission.gates === 'object' ? mission.gates : {}) as Record<string, unknown>
  const census = (mission.operative_census && typeof mission.operative_census === 'object' ? mission.operative_census : {}) as Record<string, unknown>
  const counts = (mission.counts && typeof mission.counts === 'object' ? mission.counts : {}) as Record<string, unknown>
  return {
    request_id: mission.request_id,
    created_at: typeof mission.created_at === 'string' ? mission.created_at : null,
    prompt_excerpt: typeof mission.prompt_excerpt === 'string' ? mission.prompt_excerpt : '',
    plan_status: typeof mission.plan === 'object' && mission.plan !== null
      ? String((mission.plan as Record<string, unknown>).status ?? '')
      : '',
    gates: {
      execution_authorized: gates.execution_authorized === true,
      execution_revoked: gates.execution_revoked === true,
      final_decided: gates.final_decided === true,
    },
    final_decision: decision,
    tasks,
    findings_open: typeof counts.findings_open === 'number' ? counts.findings_open : 0,
    rotations: typeof counts.rotations === 'number' ? counts.rotations : 0,
    recoveries: typeof counts.recoveries === 'number' ? counts.recoveries : 0,
    evidence_state: evidence,
    blockers: Array.isArray(mission.blockers) ? mission.blockers.filter((item): item is string => typeof item === 'string') : [],
    operative: typeof census.operative === 'number' ? census.operative : null,
    hugo_operative: census.hugo_operative === true,
  }
}

type RequestOptions = {
  method: 'GET' | 'POST'
  token: string
  body?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  timeoutMs?: number
}

const request = async (url: string, init: RequestOptions): Promise<unknown> => {
  const call = init.fetchImpl ?? fetch
  const caller = init.signal ?? new AbortController().signal
  const signal = AbortSignal.any([caller, AbortSignal.timeout(init.timeoutMs ?? 8000)])
  let response: Response
  try {
    response = await call(url, {
      method: init.method,
      headers: { authorization: `Bearer ${init.token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
      body: init.body,
      signal,
      cache: 'no-store',
      redirect: 'error',
    })
  } catch (error) {
    const timedOut = error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')
    throw fail(timedOut ? 'TIMEOUT' : 'UNAVAILABLE')
  }
  if (response.status === 401) throw fail('AUTH_REQUIRED')
  if (response.status === 403) throw fail('FORBIDDEN')
  if (response.status === 404) throw fail('FORBIDDEN')
  if (!response.ok) throw fail('UNAVAILABLE')
  try {
    return await response.json()
  } catch {
    throw fail('INVALID')
  }
}

/** Lista acotada (máximo 10) de misiones del Super Admin autenticado. */
export async function loadCompanyMissions(options: {
  token: string
  endpoint?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<CompanyMissionView[]> {
  const endpoint = (options.endpoint ?? HIVE_CONSOLE_ENDPOINT).replace(/\/$/, '')
  if (!endpoint) throw fail('NOT_CONFIGURED')
  const body = await request(`${endpoint}${COMPANY_MISSIONS_ROUTE}`, {
    method: 'GET', token: options.token, signal: options.signal, timeoutMs: options.timeoutMs, fetchImpl: options.fetchImpl,
  })
  const payload = body as { environment?: unknown; missions?: unknown }
  if (payload?.environment !== 'TEST' || !Array.isArray(payload.missions)) throw fail('INVALID')
  const missions: CompanyMissionView[] = []
  for (const item of payload.missions) {
    const parsed = parseCompanyMission(item)
    if (!parsed) throw fail('INVALID')
    missions.push(parsed)
  }
  return missions
}

/** Lectura de UNA misión, por su identificador en el cuerpo (nunca en la URL). */
export async function loadCompanyMission(options: {
  token: string
  requestId: string
  endpoint?: string
  signal?: AbortSignal
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): Promise<CompanyMissionView> {
  const endpoint = (options.endpoint ?? HIVE_CONSOLE_ENDPOINT).replace(/\/$/, '')
  if (!endpoint) throw fail('NOT_CONFIGURED')
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(options.requestId)) throw fail('INVALID')
  const body = await request(`${endpoint}${COMPANY_MISSION_ROUTE}`, {
    method: 'POST', token: options.token, body: JSON.stringify({ request_id: options.requestId }),
    signal: options.signal, timeoutMs: options.timeoutMs, fetchImpl: options.fetchImpl,
  })
  const payload = body as { environment?: unknown; mission?: unknown }
  if (payload?.environment !== 'TEST') throw fail('INVALID')
  const parsed = parseCompanyMission(payload.mission)
  if (!parsed) throw fail('INVALID')
  return parsed
}
