// UGO Hive · autorización por tarea (etapa 15, paso 1).
//
// El defecto que este módulo elimina: la etapa 12 pedía UNA autorización de plan
// (`hive.plan_authorization.mode = 'EXECUTE_APPROVED'`) para la decisión humana final, y esa
// misma autorización de plan tenía que revocarse para rotar el agente operativo. Con dos
// operativos como techo y cuatro turnos en cuatro departamentos distintos, rotar es obligatorio;
// revocar para rotar apagaba la autorización que la decisión final exigía. Resultado: la misión
// no se podía aprobar nunca, o la aprobación exigía reabrir una habilitación global.
//
// La solución no debilita nada: la autorización es POR TAREA, ligada a UN agente, de UN solo
// despacho, con vencimiento, y jamás global ni permanente.
//
//   · rotar revoca sólo la autorización PENDIENTE de la tarea cuyo agente cambia (una concesión
//     para el agente X no sirve para el agente Y, ni siquiera «parecida»);
//   · una autorización CONSUMIDA —la que respaldó un despacho real— es evidencia histórica: la
//     rotación no la toca y la decisión final la exige;
//   · la decisión humana final pide, tarea por tarea, evidencia VERIFICADA + la autorización que
//     respaldó ese despacho concreto. No pide ninguna habilitación global viva.
//
// Nada de esto activa agentes, encola trabajos ni consume inferencia: son funciones puras.

export const AUTHORIZATION_VERSION = 'company-authorization-v1'

/** Tareas de agente de la cadena. La compuerta humana NO está aquí y no se autoriza. */
export const TASK_KEYS = Object.freeze(['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])

/** La compuerta humana: decisión de una persona, nunca un trabajo de IA. */
export const HUMAN_GATE_KEY = 'SUPER_ADMIN'

export const AUTHORIZATION_MODES = Object.freeze(['GRANTED', 'CONSUMED', 'REVOKED'])
export const AUTHORIZATION_SCOPE = 'SINGLE_DISPATCH'

/** Las autorizaciones se anexan: nunca se reescribe una fila anterior. */
export const HISTORY_ORDER = 'APPEND_ONLY'

/** Vencimiento: una autorización no puede ser permanente. */
export const DEFAULT_TTL_MINUTES = 60
export const MAX_TTL_MINUTES = 24 * 60

export const AUTHORIZATION_CODES = Object.freeze({
  GRANTED: 'GRANTED',
  REVOKED: 'REVOKED',
  CONSUMED: 'CONSUMED',
  MISSION_MISSING: 'MISSION_MISSING',
  MISSION_INVALID: 'MISSION_INVALID',
  MISSION_BLOCKED: 'MISSION_BLOCKED',
  TASK_UNKNOWN: 'TASK_UNKNOWN',
  HUMAN_GATE_NOT_AUTHORIZABLE: 'HUMAN_GATE_NOT_AUTHORIZABLE',
  HUMAN_GATE_NOT_DISPATCHABLE: 'HUMAN_GATE_NOT_DISPATCHABLE',
  AUTHORIZED_BY_REQUIRED: 'AUTHORIZED_BY_REQUIRED',
  AUTHORIZED_BY_MUST_BE_PERSON: 'AUTHORIZED_BY_MUST_BE_PERSON',
  REASON_REQUIRED: 'REASON_REQUIRED',
  TTL_INVALID: 'TTL_INVALID',
  TASK_BLOCKED: 'TASK_BLOCKED',
  AUTHORIZATION_ALREADY_ACTIVE: 'AUTHORIZATION_ALREADY_ACTIVE',
  AUTHORIZATION_MISSING: 'AUTHORIZATION_MISSING',
  AUTHORIZATION_NOT_ACTIVE: 'AUTHORIZATION_NOT_ACTIVE',
  AUTHORIZATION_EXPIRED: 'AUTHORIZATION_EXPIRED',
  AUTHORIZATION_ALREADY_REVOKED: 'AUTHORIZATION_ALREADY_REVOKED',
  AUTHORIZATION_ALREADY_CONSUMED: 'AUTHORIZATION_ALREADY_CONSUMED',
  DEPENDENCY_NOT_VERIFIED: 'DEPENDENCY_NOT_VERIFIED',
  BLOCKING_FINDING_OPEN: 'BLOCKING_FINDING_OPEN',
  STOPPED: 'STOPPED',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  EVIDENCE_MISSING: 'EVIDENCE_MISSING',
  EVIDENCE_NOT_VERIFIED: 'EVIDENCE_NOT_VERIFIED',
  AUTHORIZATION_NOT_LINKED: 'AUTHORIZATION_NOT_LINKED',
  FINDING_OPEN: 'FINDING_OPEN',
  DECISION_ALREADY_RECORDED: 'DECISION_ALREADY_RECORDED',
})

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => (typeof value === 'string' ? value.trim() : '')
const millis = value => {
  if (value === null || value === undefined || value === '') return null
  const parsed = value instanceof Date ? value.getTime() : Date.parse(String(value))
  return Number.isFinite(parsed) ? parsed : null
}

/** Clave de despacho de una tarea: la misma que usa `hive.enqueue_job`. */
export function dispatchKeyOf(requestId, taskKey) {
  return `plan:${text(requestId)}:${text(taskKey)}`
}

/** Estado efectivo de una autorización en un instante dado. El vencimiento no se olvida. */
export function effectiveMode(authorization, now = Date.now()) {
  if (!isObject(authorization)) return 'MISSING'
  const mode = text(authorization.mode).toUpperCase()
  if (mode === 'REVOKED') return 'REVOKED'
  if (mode === 'CONSUMED') return 'CONSUMED'
  if (mode !== 'GRANTED') return 'UNKNOWN'
  const expiresAt = millis(authorization.expires_at)
  if (expiresAt !== null && expiresAt <= now) return 'EXPIRED'
  return 'GRANTED'
}

/** La autorización vigente de una tarea, si la hay. Varias activas serían un defecto. */
export function activeAuthorization(authorizations = [], taskKey, now = Date.now()) {
  const list = Array.isArray(authorizations) ? authorizations.filter(isObject) : []
  const candidates = list.filter(entry => entry.task_key === taskKey && effectiveMode(entry, now) === 'GRANTED')
  if (candidates.length === 0) return null
  return candidates.sort((a, b) => (millis(b.created_at) ?? 0) - (millis(a.created_at) ?? 0))[0]
}

/** Historial de una tarea, más reciente primero. */
export function historyFor(authorizations = [], taskKey) {
  const list = Array.isArray(authorizations) ? authorizations.filter(isObject) : []
  return list
    .filter(entry => entry.task_key === taskKey)
    .sort((a, b) => (millis(b.created_at) ?? 0) - (millis(a.created_at) ?? 0))
}

/** Hallazgos abiertos que bloquean una tarea (HIGH o BLOCKER). */
function blockingFindings(findings = [], taskKey) {
  const list = Array.isArray(findings) ? findings.filter(isObject) : []
  return list.filter(finding =>
    finding.status === 'OPEN' &&
    ['HIGH', 'BLOCKER'].includes(text(finding.severity).toUpperCase()) &&
    (finding.task_key === taskKey || finding.task_key === null || finding.task_key === undefined))
}

const taskOf = (mission, taskKey) => {
  const tasks = Array.isArray(mission?.tasks) ? mission.tasks : []
  return tasks.find(task => task?.task_key === taskKey) ?? null
}

/**
 * ¿Puede autorizarse esta tarea ahora?
 *
 * `authorizedBy` es una persona (texto libre identificable), nunca un agente de la cadena: que
 * el propio D1 se autorice sería autoaprobación.
 */
export function authorizeTask({
  mission, taskKey, authorizedBy, approvedBy, reason, now = Date.now(),
  ttlMinutes = DEFAULT_TTL_MINUTES, authorizations = [], findings = [], evidence = {}, stopped = false,
} = {}) {
  const fail = (code, extra = {}) => ({ version: AUTHORIZATION_VERSION, ok: false, code, activates_agent: false, jobs_enqueued: 0, inference: 0, ...extra })
  if (!isObject(mission)) return fail(AUTHORIZATION_CODES.MISSION_MISSING)
  if (mission.mode !== 'PLAN_ONLY' || mission.execution_authorized !== false) return fail(AUTHORIZATION_CODES.MISSION_INVALID)
  if (mission.status === 'BLOCKED') return fail(AUTHORIZATION_CODES.MISSION_BLOCKED)
  if (stopped === true) return fail(AUTHORIZATION_CODES.STOPPED)

  if (text(taskKey) === HUMAN_GATE_KEY) return fail(AUTHORIZATION_CODES.HUMAN_GATE_NOT_AUTHORIZABLE, { task_key: HUMAN_GATE_KEY })
  if (!TASK_KEYS.includes(text(taskKey))) return fail(AUTHORIZATION_CODES.TASK_UNKNOWN, { task_key: text(taskKey) })
  const task = taskOf(mission, text(taskKey))
  if (!task) return fail(AUTHORIZATION_CODES.TASK_UNKNOWN, { task_key: text(taskKey) })
  if (task.kind !== 'AGENT_TASK') return fail(AUTHORIZATION_CODES.HUMAN_GATE_NOT_AUTHORIZABLE, { task_key: text(taskKey) })
  if (task.availability === 'BLOCKED') {
    return fail(AUTHORIZATION_CODES.TASK_BLOCKED, { task_key: text(taskKey), reason: task.availability_reason ?? null })
  }

  const person = text(authorizedBy ?? approvedBy)
  if (person.length < 8) return fail(AUTHORIZATION_CODES.AUTHORIZED_BY_REQUIRED)
  const agentKeys = new Set((mission.tasks ?? []).filter(entry => entry.kind === 'AGENT_TASK').map(entry => text(entry.agent_key)))
  if (agentKeys.has(person)) return fail(AUTHORIZATION_CODES.AUTHORIZED_BY_MUST_BE_PERSON, { authorized_by: person })
  if (text(reason).length < 8) return fail(AUTHORIZATION_CODES.REASON_REQUIRED)

  const ttl = Number(ttlMinutes)
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > MAX_TTL_MINUTES) {
    return fail(AUTHORIZATION_CODES.TTL_INVALID, { ttl_minutes: ttlMinutes, max: MAX_TTL_MINUTES })
  }

  const open = blockingFindings(findings, text(taskKey))
  if (open.length > 0) return fail(AUTHORIZATION_CODES.BLOCKING_FINDING_OPEN, { task_key: text(taskKey), findings: open.map(entry => entry.finding_id ?? null) })

  const pending = (task.depends_on ?? []).filter(key => evidence?.[key] !== 'VERIFIED')
  if (pending.length > 0) return fail(AUTHORIZATION_CODES.DEPENDENCY_NOT_VERIFIED, { task_key: text(taskKey), pending })

  const active = activeAuthorization(authorizations, text(taskKey), now)
  if (active) return fail(AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_ACTIVE, { task_key: text(taskKey), authorization_id: active.authorization_id ?? null })

  const createdAt = new Date(now).toISOString()
  const expiresAt = new Date(now + ttl * 60_000).toISOString()
  return {
    version: AUTHORIZATION_VERSION,
    ok: true,
    code: AUTHORIZATION_CODES.GRANTED,
    task_key: text(taskKey),
    agent_key: text(task.agent_key),
    department_id: task.department_id ?? null,
    scope: AUTHORIZATION_SCOPE,
    mode: 'GRANTED',
    approved_by: person,
    reason: text(reason),
    created_at: createdAt,
    expires_at: expiresAt,
    ttl_minutes: ttl,
    dispatch_key: null,
    activates_agent: false,
    grants_global_execution: false,
    jobs_enqueued: 0,
    inference: 0,
  }
}

/** Revoca una autorización concreta. Conserva la fila: la historia no se borra. */
export function revokeAuthorization({ authorization, revokedBy, reason, now = Date.now() } = {}) {
  const fail = (code) => ({ version: AUTHORIZATION_VERSION, ok: false, code, activates_agent: false })
  if (!isObject(authorization)) return fail(AUTHORIZATION_CODES.AUTHORIZATION_MISSING)
  const mode = effectiveMode(authorization, now)
  if (mode === 'REVOKED') return fail(AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_REVOKED)
  if (mode === 'CONSUMED') return fail(AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_CONSUMED)
  if (text(revokedBy).length < 8) return fail(AUTHORIZATION_CODES.AUTHORIZED_BY_REQUIRED)
  return {
    version: AUTHORIZATION_VERSION,
    ok: true,
    code: AUTHORIZATION_CODES.REVOKED,
    authorization_id: authorization.authorization_id ?? null,
    task_key: authorization.task_key ?? null,
    agent_key: authorization.agent_key ?? null,
    mode: 'REVOKED',
    revoked_by: text(revokedBy),
    revoke_reason: text(reason),
    revoked_at: new Date(now).toISOString(),
    keeps_history: true,
    activates_agent: false,
  }
}

/**
 * Consume la autorización al despachar: una concesión sirve para UN despacho de UNA tarea con
 * UN agente. El `dispatch_key` liga la autorización al trabajo real.
 */
export function consumeAuthorization({ authorization, requestId, taskKey, agentKey, jobKey, now = Date.now() } = {}) {
  const fail = (code) => ({ version: AUTHORIZATION_VERSION, ok: false, code })
  if (!isObject(authorization)) return fail(AUTHORIZATION_CODES.AUTHORIZATION_MISSING)
  const mode = effectiveMode(authorization, now)
  if (mode === 'EXPIRED') return fail(AUTHORIZATION_CODES.AUTHORIZATION_EXPIRED)
  if (mode !== 'GRANTED') return fail(AUTHORIZATION_CODES.AUTHORIZATION_NOT_ACTIVE)
  if (authorization.task_key !== taskKey) return fail(AUTHORIZATION_CODES.TASK_UNKNOWN)
  if (text(authorization.agent_key) !== text(agentKey)) return fail(AUTHORIZATION_CODES.AUTHORIZED_BY_MUST_BE_PERSON)
  const key = text(jobKey) || dispatchKeyOf(requestId, taskKey)
  return {
    version: AUTHORIZATION_VERSION,
    ok: true,
    code: AUTHORIZATION_CODES.CONSUMED,
    authorization_id: authorization.authorization_id ?? null,
    task_key: taskKey,
    agent_key: agentKey,
    mode: 'CONSUMED',
    dispatch_key: key,
    consumed_at: new Date(now).toISOString(),
    keeps_history: true,
  }
}

/**
 * Autorizaciones que una rotación debe revocar: SOLO las pendientes de la tarea afectada.
 * Nunca toca una consumida (es evidencia) ni autorizaciones de otras tareas.
 */
export function rotationRevocations({ taskKey, authorizations = [], now = Date.now() } = {}) {
  const pending = (Array.isArray(authorizations) ? authorizations : [])
    .filter(entry => isObject(entry) && entry.task_key === taskKey && effectiveMode(entry, now) === 'GRANTED')
  return {
    version: AUTHORIZATION_VERSION,
    task_key: text(taskKey),
    revoke: pending.map(entry => entry.authorization_id ?? null),
    preserves: (Array.isArray(authorizations) ? authorizations : [])
      .filter(entry => isObject(entry) && effectiveMode(entry, now) === 'CONSUMED')
      .map(entry => entry.authorization_id ?? null),
    revokes_consumed_history: false,
    activates_agent: false,
  }
}

/**
 * ¿Se puede registrar la decisión humana FINAL?
 *
 * `APPROVED` exige, para cada tarea de agente: evidencia VERIFICADA y la autorización que
 * respaldó ese despacho concreto (histórica, aunque después se haya revocado la pendiente de
 * otra tarea). No exige ninguna habilitación global viva.
 */
export function finalDecisionReadiness({
  mission, decision = 'APPROVED', authorizations = [], evidence = {}, findings = [], jobs = {}, now = Date.now(),
} = {}) {
  const problems = []
  const detail = []
  if (!isObject(mission)) return { version: AUTHORIZATION_VERSION, ok: false, problems: [AUTHORIZATION_CODES.MISSION_MISSING], detail }
  if (mission.status === 'BLOCKED') problems.push(AUTHORIZATION_CODES.MISSION_BLOCKED)

  for (const key of TASK_KEYS) {
    const task = taskOf(mission, key)
    if (!task) { problems.push(`${AUTHORIZATION_CODES.TASK_UNKNOWN}:${key}`); continue }
    const state = evidence?.[key]
    if (!state) { problems.push(`${AUTHORIZATION_CODES.EVIDENCE_MISSING}:${key}`); continue }
    if (state !== 'VERIFIED') { problems.push(`${AUTHORIZATION_CODES.EVIDENCE_NOT_VERIFIED}:${key}`); continue }
    const history = historyFor(authorizations, key)
    const linked = history.find(entry => {
      const mode = effectiveMode(entry, now)
      if (mode !== 'CONSUMED') return false
      const job = jobs?.[key] ?? {}
      const jobKey = text(job.dispatch_key) || dispatchKeyOf(mission.request_id, key)
      return entry.dispatch_key === jobKey && text(entry.agent_key) === text(task.agent_key)
    })
    if (!linked) { problems.push(`${AUTHORIZATION_CODES.AUTHORIZATION_NOT_LINKED}:${key}`); continue }
    detail.push({ task_key: key, authorization_id: linked.authorization_id ?? null, dispatch_key: linked.dispatch_key })
  }

  const open = (Array.isArray(findings) ? findings : []).filter(finding =>
    isObject(finding) && finding.status === 'OPEN')
  if (open.length > 0) problems.push(`${AUTHORIZATION_CODES.FINDING_OPEN}:${open.length}`)

  return {
    version: AUTHORIZATION_VERSION,
    ok: problems.length === 0,
    decision,
    requires_global_authorization: false,
    requires_per_task_dispatch_authorization: true,
    problems,
    detail,
    activates_agent: false,
    grants_execution: false,
    inference: 0,
  }
}

/** Resumen por tarea para la consola: qué falta para poder autorizar cada paso. */
export function authorizationSummary({ mission, authorizations = [], evidence = {}, findings = [], now = Date.now() } = {}) {
  const tasks = (mission?.tasks ?? []).filter(task => task?.kind === 'AGENT_TASK')
  return tasks.map(task => {
    const active = activeAuthorization(authorizations, task.task_key, now)
    const history = historyFor(authorizations, task.task_key)
    const last = history[0] ?? null
    return {
      task_key: task.task_key,
      agent_key: task.agent_key ?? null,
      availability: task.availability ?? 'UNKNOWN',
      evidence: evidence?.[task.task_key] ?? 'NO_EVIDENCE',
      active_authorization: active ? {
        authorization_id: active.authorization_id ?? null,
        mode: 'GRANTED',
        approved_by: active.approved_by ?? null,
        expires_at: active.expires_at ?? null,
        scope: active.scope ?? AUTHORIZATION_SCOPE,
      } : null,
      last_mode: last ? effectiveMode(last, now) : 'NONE',
      consumed_dispatch_key: last && effectiveMode(last, now) === 'CONSUMED' ? last.dispatch_key ?? null : null,
      blocking_findings: blockingFindings(findings, task.task_key).length,
      rotation_required: task.rotation_required === true,
    }
  })
}
