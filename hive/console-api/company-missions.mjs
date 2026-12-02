// UGO Hive · forma de la respuesta de misiones persistentes para la consola.
//
// La base devuelve JSON; aquí se comprueba su forma ANTES de servirlo. Si algo no encaja, la API
// responde error en vez de mostrar un estado inventado: un `state` desconocido no se convierte
// en "en cola", ni una decisión ausente en "aprobada".

export const COMPANY_MISSIONS_VERSION = 'company-missions-api-v1'

/** Estados de trabajo que la consola sabe representar. Cualquier otro es un error, no un hueco. */
export const TASK_STATES = Object.freeze([
  'NOT_DISPATCHED', 'QUEUED', 'LEASED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'CANCELLED',
])

export const DECISIONS = Object.freeze(['PENDING', 'APPROVED', 'REJECTED'])
export const EVIDENCE_STATES = Object.freeze(['NO_EVIDENCE', 'PARTIAL_EVIDENCE', 'HAS_DELEGATED_EVIDENCE'])

/** Fases de la misión (etapa 15). Una fase desconocida no se convierte en «preparada». */
export const MISSION_PHASES = Object.freeze([
  'PREPARED', 'PARTIALLY_AUTHORIZED', 'IN_PROGRESS', 'RECOVERING',
  'AWAITING_FINAL_DECISION', 'APPROVED', 'REJECTED', 'REVOKED', 'BLOCKED', 'INVALID', 'UNKNOWN',
])

/** Estado de una autorización por tarea. */
export const AUTHORIZATION_MODES = Object.freeze(['GRANTED', 'CONSUMED', 'REVOKED', 'NONE', 'UNKNOWN'])
export const TASK_EVIDENCE_STATES = Object.freeze(['VERIFIED', 'REJECTED', 'NO_EVIDENCE', 'UNKNOWN'])
export const AVAILABILITY_STATES = Object.freeze(['OPERATIVE', 'ROTATABLE', 'BLOCKED', 'HUMAN', 'UNKNOWN'])

export class CompanyMissionsError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code)
    this.code = code
  }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Normaliza una misión. No rellena huecos: lo que falta se declara `UNKNOWN`.
 * @param {object} raw fila tal como la devuelve `hive.console_company_mission_state`
 */
export function normalizeMission(raw) {
  if (!isObject(raw)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'no es un objeto')
  if (!uuidPattern.test(String(raw.request_id ?? ''))) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'request_id')
  if (!Array.isArray(raw.tasks) || raw.tasks.length !== 5) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'tasks')
  const decision = String(raw.final_human_decision ?? 'PENDING')
  if (!DECISIONS.includes(decision)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'final_human_decision')
  const evidenceState = String(raw.evidence_state ?? 'NO_EVIDENCE')
  if (!EVIDENCE_STATES.includes(evidenceState)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'evidence_state')
  if (!Array.isArray(raw.blockers) || raw.blockers.some(blocker => typeof blocker !== 'string')) {
    throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'blockers')
  }

  const tasks = raw.tasks.map(task => {
    if (!isObject(task)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'task')
    const state = String(task.state ?? 'NOT_DISPATCHED')
    if (!TASK_STATES.includes(state)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `task.state:${state}`)
    const kind = String(task.kind ?? '')
    if (!['AGENT_TASK', 'HUMAN_GATE'].includes(kind)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', 'task.kind')
    const availability = String(task.availability ?? 'UNKNOWN')
    if (!AVAILABILITY_STATES.includes(availability)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `task.availability:${availability}`)
    const authorizationMode = String(task.authorization_mode ?? 'NONE')
    if (!AUTHORIZATION_MODES.includes(authorizationMode)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `task.authorization_mode:${authorizationMode}`)
    const evidenceStatus = String(task.evidence_status ?? 'NO_EVIDENCE')
    if (!TASK_EVIDENCE_STATES.includes(evidenceStatus)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `task.evidence_status:${evidenceStatus}`)
    return {
      task_key: String(task.task_key ?? ''),
      kind,
      agent_key: task.agent_key ?? null,
      department_id: Number.isInteger(task.department_id) ? task.department_id : null,
      availability,
      authorization_mode: authorizationMode,
      evidence_status: evidenceStatus,
      job_id: task.job_id ?? null,
      state,
      attempt: Number.isInteger(task.attempt) ? task.attempt : 0,
      delegation_verified: task.delegation_verified === true,
      functional_status: String(task.functional_status ?? 'NOT_EVALUATED'),
      evidence_ref: String(task.evidence_ref ?? ''),
      finished_at: task.finished_at ?? null,
      last_error: task.last_error ?? null,
    }
  })

  const authorization = isObject(raw.execution_authorization)
    ? {
        mode: String(raw.execution_authorization.mode ?? 'UNKNOWN'),
        approved_by: raw.execution_authorization.approved_by ?? null,
        created_at: raw.execution_authorization.created_at ?? null,
        revoked_at: raw.execution_authorization.revoked_at ?? null,
      }
    : null

  const finalDecision = isObject(raw.final_decision)
    ? {
        decision: String(raw.final_decision.decision ?? ''),
        decided_by: raw.final_decision.decided_by ?? null,
        reason: raw.final_decision.reason ?? null,
        decided_at: raw.final_decision.decided_at ?? null,
      }
    : null

  const findings = Array.isArray(raw.findings) ? raw.findings.filter(isObject).map(finding => ({
    finding_id: finding.finding_id ?? null,
    task_key: String(finding.task_key ?? ''),
    department_id: Number.isInteger(finding.department_id) ? finding.department_id : null,
    severity: String(finding.severity ?? ''),
    status: String(finding.status ?? ''),
    evidence_ref: String(finding.evidence_ref ?? ''),
    detail: String(finding.detail ?? ''),
    source_agent: finding.source_agent ?? null,
    created_at: finding.created_at ?? null,
    closed_by: finding.closed_by ?? null,
  })) : []

  const rotations = Array.isArray(raw.rotations) ? raw.rotations.filter(isObject).map(rotation => ({
    rotation_id: rotation.rotation_id ?? null,
    task_key: String(rotation.task_key ?? ''),
    previous_agent: String(rotation.previous_agent ?? ''),
    next_agent: String(rotation.next_agent ?? ''),
    operator_role: String(rotation.operator_role ?? ''),
    created_at: rotation.created_at ?? null,
  })) : []

  const recovery = Array.isArray(raw.recovery) ? raw.recovery.filter(isObject).map(event => ({
    recovery_id: event.recovery_id ?? null,
    task_key: String(event.task_key ?? ''),
    cause: String(event.cause ?? ''),
    action: String(event.action ?? ''),
    attempt: Number.isInteger(event.attempt) ? event.attempt : 0,
    evidence_ref: String(event.evidence_ref ?? ''),
    created_at: event.created_at ?? null,
  })) : []

  // Fase y autorizaciones por tarea (etapa 15). Si la base es anterior, no se inventa: UNKNOWN.
  const rawPhase = raw.phase === null || raw.phase === undefined ? 'UNKNOWN' : String(raw.phase)
  const phase = MISSION_PHASES.includes(rawPhase) ? rawPhase : 'UNKNOWN'
  const phaseDetail = isObject(raw.phase_detail) ? {
    verified_tasks: Number.isInteger(raw.phase_detail.verified_tasks) ? raw.phase_detail.verified_tasks : null,
    agent_tasks: Number.isInteger(raw.phase_detail.agent_tasks) ? raw.phase_detail.agent_tasks : null,
    pending_authorizations: Number.isInteger(raw.phase_detail.pending_authorizations) ? raw.phase_detail.pending_authorizations : null,
    consumed_authorizations: Number.isInteger(raw.phase_detail.consumed_authorizations) ? raw.phase_detail.consumed_authorizations : null,
  } : null
  const taskAuthorizations = Array.isArray(raw.task_authorizations) ? raw.task_authorizations.filter(isObject).map(entry => {
    const mode = String(entry.mode ?? 'UNKNOWN')
    if (!AUTHORIZATION_MODES.includes(mode)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `authorization.mode:${mode}`)
    return {
      authorization_id: entry.authorization_id ?? null,
      task_key: String(entry.task_key ?? ''),
      agent_key: String(entry.agent_key ?? ''),
      mode,
      scope: String(entry.scope ?? ''),
      approved_by: entry.approved_by ?? null,
      created_at: entry.created_at ?? null,
      expires_at: entry.expires_at ?? null,
      dispatch_key: entry.dispatch_key ?? null,
      revoked_at: entry.revoked_at ?? null,
    }
  }) : []
  const taskEvidence = Array.isArray(raw.task_evidence) ? raw.task_evidence.filter(isObject).map(entry => {
    const status = String(entry.status ?? 'UNKNOWN')
    if (!TASK_EVIDENCE_STATES.includes(status)) throw new CompanyMissionsError('COMPANY_MISSION_INVALID', `evidence.status:${status}`)
    return {
      task_key: String(entry.task_key ?? ''),
      status,
      identity_status: String(entry.identity_status ?? 'UNKNOWN'),
      evidence_ref: String(entry.evidence_ref ?? ''),
      evidence_hash: entry.evidence_hash ?? null,
      authorization_id: entry.authorization_id ?? null,
      recorded_at: entry.recorded_at ?? null,
    }
  }) : []

  return {
    version: COMPANY_MISSIONS_VERSION,
    request_id: raw.request_id,
    created_at: raw.created_at ?? null,
    phase,
    phase_detail: phaseDetail,
    task_authorizations: taskAuthorizations,
    task_evidence: taskEvidence,
    authorization_counts: {
      granted: taskAuthorizations.filter(entry => entry.mode === 'GRANTED').length,
      consumed: taskAuthorizations.filter(entry => entry.mode === 'CONSUMED').length,
      revoked: taskAuthorizations.filter(entry => entry.mode === 'REVOKED').length,
    },
    evidence_counts: {
      verified: taskEvidence.filter(entry => entry.status === 'VERIFIED').length,
    },
    prompt_excerpt: String(raw.prompt ?? ''),
    plan: {
      version: String(raw.plan?.version ?? ''),
      status: String(raw.plan?.status ?? ''),
      mode: String(raw.plan?.mode ?? ''),
      execution_authorized: raw.plan?.execution_authorized === true,
    },
    execution_authorization: authorization,
    final_decision: finalDecision,
    final_human_decision: decision,
    execution_authorized_now: raw.execution_authorized_now === true,
    // Autorización previa y aprobación final son dos hechos distintos y así viajan.
    gates: {
      execution_authorized: authorization?.mode === 'EXECUTE_APPROVED',
      execution_revoked: authorization?.mode === 'REVOKED',
      final_decided: decision !== 'PENDING',
    },
    tasks,
    rotations,
    findings,
    recovery,
    operative_census: isObject(raw.operative_census)
      ? {
          operative: Number.isInteger(raw.operative_census.operative) ? raw.operative_census.operative : null,
          hugo_operative: raw.operative_census.hugo_operative === true,
        }
      : { operative: null, hugo_operative: false },
    blockers: [...raw.blockers],
    evidence_state: evidenceState,
    counts: {
      tasks_succeeded: tasks.filter(task => task.state === 'SUCCEEDED').length,
      tasks_pending: tasks.filter(task => task.kind === 'AGENT_TASK' && task.state !== 'SUCCEEDED').length,
      findings_open: findings.filter(finding => finding.status === 'OPEN').length,
      rotations: rotations.length,
      recoveries: recovery.length,
    },
  }
}

/** Normaliza la lista. Un elemento inválido invalida la respuesta entera (no se filtra a medias). */
export function normalizeMissions(raw, { limit = 10 } = {}) {
  if (!Array.isArray(raw)) throw new CompanyMissionsError('COMPANY_MISSIONS_INVALID', 'no es un array')
  if (raw.length > limit) throw new CompanyMissionsError('COMPANY_MISSIONS_INVALID', 'demasiadas misiones')
  return raw.map(normalizeMission)
}
