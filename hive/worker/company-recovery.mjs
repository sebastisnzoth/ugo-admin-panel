// UGO Hive · recuperación segura de la cadena de empresa.
//
// Qué cuenta como recuperable y qué no:
//   · TIMEOUT      → se reanuda una vez, conservando la evidencia parcial;
//   · PARCIAL      → se reanuda una vez si no hay hallazgo bloqueante ni pérdida de evidencia;
//   · INTERRUPTED  → lease perdido sin estado terminal: se reanuda una vez;
//   · FAILED       → sólo se reanuda si el fallo está explicado y no se reintentó antes;
//   · IDENTIDAD    → captura ausente: se reanuda una vez exigiendo captura nueva. Identidad
//                    contradictoria (MISMATCH): nunca se reanuda — se aborta y se escala;
//   · pérdida de evidencia, hallazgo bloqueante o segundo reintento → ABORT + escalar.
//
// "Reanudar" aquí significa proponer la reanudación con su intento y su referencia de evidencia.
// No se encola nada, no se reintenta solo y no se borra evidencia.

export const RECOVERY_VERSION = 'company-recovery-v1'

/** Un único reintento expresamente autorizado. El segundo no se propone: se escala. */
export const MAX_RETRIES = 1

// `IDENTITY` se persiste como causa propia: «el trabajo terminó pero su identidad no está
// acreditada» no es un timeout ni un fallo funcional, y confundirlos escondería el problema.
export const CAUSES = Object.freeze(['TIMEOUT', 'PARTIAL', 'INTERRUPTED', 'FAILED', 'IDENTITY'])
export const ACTIONS = Object.freeze(['NONE', 'RESUME', 'ABORT', 'ESCALATE'])

const TIMEOUT_PATTERN = /timeout|timed out|etimedout|deadline/i

/**
 * Estado de identidad de un trabajo, tal como lo dejó la captura nativa de la etapa 14.
 * `VERIFIED` es el único estado que cuenta como acreditado.
 */
export function identityStatusOf(job = null) {
  const delegation = job?.result?.delegation ?? job?.delegation ?? null
  if (!delegation || typeof delegation !== 'object') return { status: 'NOT_EVIDENCED', verified: false }
  const status = text(delegation.identity_status ?? delegation.identity?.status).toUpperCase()
  const verified = delegation.delegation_verified === true && (status === '' || status === 'VERIFIED')
  if (verified) return { status: 'VERIFIED', verified: true }
  if (status === 'MISMATCH' || status === 'CONTRADICTION') return { status: 'MISMATCH', verified: false }
  return { status: 'NOT_EVIDENCED', verified: false }
}
const text = value => (typeof value === 'string' ? value.trim() : '')

export function classifyOutcome({ job = null, now = Date.now() } = {}) {
  if (!job) return { cause: 'NOT_STARTED', terminal: false, has_result: false }
  const state = text(job.state).toUpperCase()
  if (state === 'SUCCEEDED') {
    // «SUCCEEDED» no acredita identidad por sí solo: un trabajo sin identidad verificada NO es
    // un éxito de la cadena. Se separa para que la recuperación no lo dé por bueno.
    const identity = identityStatusOf(job)
    if (!identity.verified) {
      return { cause: 'IDENTITY_UNACCREDITED', terminal: false, has_result: true, identity }
    }
    return { cause: 'SUCCEEDED', terminal: true, has_result: true, identity }
  }
  const hasResult = job.result !== null && job.result !== undefined && typeof job.result === 'object'
  if (state === 'FAILED') {
    return { cause: 'FAILED', terminal: true, has_result: hasResult, timeout: TIMEOUT_PATTERN.test(text(job.last_error)) }
  }
  if (state === 'CANCELLED') return { cause: 'FAILED', terminal: true, has_result: hasResult }
  if (state === 'LEASED' || state === 'QUEUED') {
    const expires = job.lease_expires_at ? Date.parse(job.lease_expires_at) : null
    const expired = expires !== null && Number.isFinite(expires) && expires < now
    if (expired) return { cause: 'INTERRUPTED', terminal: false, has_result: hasResult, lease_expired: true }
    return { cause: 'IN_FLIGHT', terminal: false, has_result: hasResult }
  }
  // Estado desconocido con resultado presente: es parcial, no terminado.
  if (hasResult) return { cause: 'PARTIAL', terminal: false, has_result: true }
  return { cause: 'NOT_STARTED', terminal: false, has_result: false }
}

/**
 * Decide qué hacer con la cadena.
 *
 * @param {object} options
 * @param {object} options.mission misión `company-mission-v1`
 * @param {object[]} [options.jobs] trabajos reales de la misión (con `plan_task`/idempotency_key)
 * @param {object[]} [options.findings] hallazgos persistidos
 * @param {object[]} [options.recoveries] eventos de recuperación ya registrados
 * @param {string[]} [options.evidenceBaseline] referencias de evidencia que deben seguir existiendo
 */
export function planRecovery({ mission, jobs = [], findings = [], recoveries = [], evidenceBaseline = [], now = Date.now() } = {}) {
  const stop = (code, extra = {}) => ({
    version: RECOVERY_VERSION, action: 'NONE', code, task_key: null, attempt: 0,
    requires_human: false, preserves_evidence: true, reasons: [code], ...extra,
  })
  if (!mission || typeof mission !== 'object' || mission.version !== 'company-mission-v1') return stop('MISSION_MISSING')

  const tasks = (Array.isArray(mission.tasks) ? mission.tasks : []).filter(task => task?.kind === 'AGENT_TASK')
  const jobFor = taskKey => (Array.isArray(jobs) ? jobs : [])
    .find(job => job?.state !== undefined && (job.plan_task === taskKey || String(job.idempotency_key ?? '').endsWith(`:${taskKey}`))) ?? null

  // 1 · Integridad de la evidencia: si falta una referencia que existía, no se continúa.
  const present = new Set((Array.isArray(jobs) ? jobs : []).map(job => job?.evidence_ref ?? job?.plan_task ?? '').filter(Boolean))
  const lost = (evidenceBaseline ?? []).filter(ref => ref && !present.has(ref))
  if (lost.length > 0) {
    return {
      version: RECOVERY_VERSION, action: 'ABORT', code: 'EVIDENCE_LOSS', task_key: null, attempt: 0,
      requires_human: true, preserves_evidence: false, reasons: ['EVIDENCE_LOSS'], lost_evidence: lost,
    }
  }

  const openBlocking = (Array.isArray(findings) ? findings : [])
    .filter(finding => finding?.status === 'OPEN' && ['HIGH', 'BLOCKER'].includes(text(finding.severity).toUpperCase()))
  if (openBlocking.length > 0) {
    return {
      version: RECOVERY_VERSION, action: 'ABORT', code: 'BLOCKING_FINDING_OPEN', task_key: openBlocking[0].task_key ?? null,
      attempt: 0, requires_human: true, preserves_evidence: true,
      reasons: ['BLOCKING_FINDING_OPEN'], blocking_findings: openBlocking.map(finding => finding.finding_id ?? null),
    }
  }

  // 2 · Primera tarea de la cadena que no terminó.
  const pending = tasks.find(task => classifyOutcome({ job: jobFor(task.task_key), now }).cause !== 'SUCCEEDED')
  if (!pending) {
    return {
      version: RECOVERY_VERSION, action: 'NONE', code: 'CHAIN_COMPLETE', task_key: null, attempt: 0,
      requires_human: true, preserves_evidence: true,
      reasons: ['CHAIN_COMPLETE'], final_decision_required: true,
    }
  }

  const job = jobFor(pending.task_key)
  const outcome = classifyOutcome({ job, now })
  const base = {
    version: RECOVERY_VERSION,
    task_key: pending.task_key,
    evidence_ref: pending.evidence_ref ?? null,
    outcome: outcome.cause,
    preserves_evidence: true,
  }

  if (outcome.cause === 'NOT_STARTED') {
    return { ...base, action: 'NONE', code: 'NOTHING_TO_RECOVER', attempt: 0, requires_human: false, reasons: ['NOT_STARTED'] }
  }
  if (outcome.cause === 'IN_FLIGHT') {
    return { ...base, action: 'NONE', code: 'STILL_RUNNING', attempt: 0, requires_human: false, reasons: ['IN_FLIGHT'] }
  }

  const previousResumes = (Array.isArray(recoveries) ? recoveries : [])
    .filter(event => event?.task_key === pending.task_key && event?.action === 'RESUMED').length
  if (previousResumes >= MAX_RETRIES) {
    return {
      ...base, action: 'ESCALATE', code: 'RETRY_LIMIT', attempt: previousResumes + 1,
      requires_human: true, reasons: ['RETRY_LIMIT'],
    }
  }

  // Identidad: una contradicción nunca se reintenta en automático; una captura ausente se
  // reanuda una vez exigiendo captura nueva, sin consumir inferencia para «adivinar» quién fue.
  if (outcome.cause === 'IDENTITY_UNACCREDITED') {
    const identity = outcome.identity ?? identityStatusOf(job)
    if (identity.status === 'MISMATCH') {
      return {
        ...base, action: 'ABORT', code: 'IDENTITY_MISMATCH', cause: 'IDENTITY', attempt: 0,
        requires_human: true, preserves_evidence: true, reasons: ['IDENTITY_MISMATCH'],
        identity_status: identity.status,
      }
    }
    if (previousResumes >= MAX_RETRIES) {
      return {
        ...base, action: 'ESCALATE', code: 'RETRY_LIMIT', cause: 'IDENTITY', attempt: previousResumes + 1,
        requires_human: true, reasons: ['RETRY_LIMIT'], identity_status: identity.status,
      }
    }
    return {
      ...base, action: 'RESUME', code: 'RESUME_AFTER_IDENTITY_CAPTURE_MISSING', cause: 'IDENTITY',
      attempt: previousResumes + 1, requires_human: true, requires_identity_capture: true,
      identity_status: identity.status, partial_evidence: outcome.has_result === true,
      preserve: { evidence_ref: pending.evidence_ref ?? null, partial_result: outcome.has_result === true },
      inference: 0, jobs_enqueued: 0,
    }
  }

  if (outcome.cause === 'FAILED' && !text(job?.last_error)) {
    // Un fallo sin motivo no se reintenta a ciegas: se escala con lo que hay.
    return { ...base, action: 'ESCALATE', code: 'FAILURE_UNEXPLAINED', attempt: 1, requires_human: true, reasons: ['FAILURE_UNEXPLAINED'] }
  }

  const cause = outcome.timeout ? 'TIMEOUT' : outcome.cause === 'FAILED' ? 'FAILED' : outcome.cause
  if (!CAUSES.includes(cause)) {
    return { ...base, action: 'ESCALATE', code: 'CAUSE_NOT_RECOVERABLE', attempt: 1, requires_human: true, reasons: ['CAUSE_NOT_RECOVERABLE'] }
  }

  return {
    ...base,
    action: 'RESUME',
    code: cause === 'TIMEOUT' ? 'RESUME_AFTER_TIMEOUT' : cause === 'PARTIAL' ? 'RESUME_WITH_PARTIAL_EVIDENCE' : cause === 'INTERRUPTED' ? 'RESUME_AFTER_INTERRUPTION' : 'RESUME_AFTER_FAILURE',
    cause,
    attempt: previousResumes + 1,
    requires_human: false,
    partial_evidence: outcome.has_result === true,
    // La reanudación no reescribe evidencia ni sube límites: reusar el trabajo existente es
    // decisión del operador, y aquí sólo se declara qué hay que preservar.
    preserve: { evidence_ref: pending.evidence_ref ?? null, partial_result: outcome.has_result === true },
    inference: 0,
    jobs_enqueued: 0,
  }
}

/** Comprueba que un plan de recuperación no se haya "arreglado" a mano. */
export function validateRecovery(plan) {
  const problems = []
  if (!plan || plan.version !== RECOVERY_VERSION) return { ok: false, problems: ['RECOVERY_PLAN_INVALID'] }
  if (!ACTIONS.includes(plan.action)) problems.push('ACTION_INVALID')
  if (plan.action === 'RESUME') {
    if (!plan.task_key) problems.push('TASK_MISSING')
    if (!Number.isInteger(plan.attempt) || plan.attempt < 1) problems.push('ATTEMPT_INVALID')
    if (plan.attempt > MAX_RETRIES) problems.push('RETRY_LIMIT')
    if (!plan.cause) problems.push('CAUSE_MISSING')
    // Reanudar por identidad no acreditada exige una captura nueva y una persona que la acepte:
    // es la única reanudación que puede exigir intervención humana y seguir siendo válida.
    if (plan.requires_human === true && plan.cause !== 'IDENTITY') problems.push('RESUME_REQUIRES_HUMAN')
    if (plan.cause === 'IDENTITY' && plan.requires_human !== true) problems.push('IDENTITY_RESUME_REQUIRES_HUMAN')
    if (plan.cause === 'IDENTITY' && plan.requires_identity_capture !== true) problems.push('IDENTITY_RESUME_WITHOUT_CAPTURE')
    if (plan.jobs_enqueued !== 0 || plan.inference !== 0) problems.push('RECOVERY_MUST_NOT_EXECUTE')
  }
  if (plan.action === 'ABORT' && plan.requires_human !== true) problems.push('ABORT_MUST_ESCALATE')
  if (plan.action === 'ESCALATE' && plan.requires_human !== true) problems.push('ESCALATE_MUST_REQUIRE_HUMAN')
  if (plan.preserves_evidence === false && plan.action === 'RESUME') problems.push('RESUME_WITH_LOST_EVIDENCE')
  return { ok: problems.length === 0, problems }
}
