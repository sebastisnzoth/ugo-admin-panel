// UGO Hive · qué se persiste de una misión de empresa y qué no.
//
// Regla: a la base van referencias, estados y hechos. NO van prompts, ni cuerpos de perfil, ni
// tokens, ni respuestas completas. Este módulo construye las filas que la consola puede escribir
// (hallazgo, recuperación, decisión) y rechaza las que no cumplen la forma antes de tocar SQL.

export const PERSISTENCE_VERSION = 'company-persistence-v1'

export const SEVERITIES = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'BLOCKER'])
export const TASKS = Object.freeze(['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])

/** Claves que nunca se persisten, ni siquiera truncadas. */
const FORBIDDEN_KEYS = Object.freeze(['prompt', 'order_text', 'body', 'token', 'lease_token', 'api_key', 'secret', 'password', 'content', 'text'])

const text = value => (typeof value === 'string' ? value.trim() : '')
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value ?? ''))

/** Referencia de evidencia canónica de una tarea de la misión. */
export const evidenceRefFor = (requestId, taskKey) => `ev:${requestId}:${taskKey}`

export function findingRow({ requestId, taskKey, findingId, severity, detail, evidenceRef, sourceAgent = null } = {}) {
  const problems = []
  if (!uuid(requestId)) problems.push('REQUEST_ID_INVALID')
  if (!TASKS.includes(taskKey)) problems.push('TASK_INVALID')
  if (!uuid(findingId)) problems.push('FINDING_ID_INVALID')
  if (!SEVERITIES.includes(severity)) problems.push('SEVERITY_INVALID')
  if (!text(detail) || text(detail).length > 2000) problems.push('DETAIL_INVALID')
  const expected = evidenceRefFor(requestId, taskKey)
  if (!text(evidenceRef)) problems.push('EVIDENCE_REQUIRED')
  else if (evidenceRef !== expected) problems.push('EVIDENCE_REF_MISMATCH')
  if (problems.length) return { ok: false, problems }
  return {
    ok: true,
    row: {
      finding_id: findingId, request_id: requestId, task_key: taskKey,
      severity, status: 'OPEN', evidence_ref: evidenceRef,
      detail: text(detail), source_agent: text(sourceAgent) || null,
      // Nunca se guarda el prompt ni el resultado completo: sólo la referencia.
    },
  }
}

export function recoveryRow({ requestId, recoveryId, plan } = {}) {
  const problems = []
  if (!uuid(requestId)) problems.push('REQUEST_ID_INVALID')
  if (!uuid(recoveryId)) problems.push('RECOVERY_ID_INVALID')
  if (!plan || plan.action !== 'RESUME') problems.push('RECOVERY_NOT_RESUMABLE')
  if (plan && !plan.evidence_ref) problems.push('EVIDENCE_REQUIRED')
  if (plan && (!Number.isInteger(plan.attempt) || plan.attempt < 1 || plan.attempt > 2)) problems.push('ATTEMPT_INVALID')
  if (problems.length) return { ok: false, problems }
  return {
    ok: true,
    row: {
      recovery_id: recoveryId, request_id: requestId, task_key: plan.task_key,
      cause: plan.cause, action: 'RESUMED', attempt: plan.attempt, evidence_ref: plan.evidence_ref,
    },
  }
}

export function decisionRow({ decision, decidedBy, reason } = {}) {
  const problems = []
  if (!['APPROVED', 'REJECTED'].includes(decision)) problems.push('DECISION_INVALID')
  if (text(decidedBy).length < 8 || text(decidedBy).length > 200) problems.push('DECIDER_REQUIRED')
  if (text(reason).length < 8 || text(reason).length > 500) problems.push('REASON_REQUIRED')
  if (problems.length) return { ok: false, problems }
  // La decisión final NUNCA lleva un campo que habilite ejecución.
  return { ok: true, row: { decision, decided_by: text(decidedBy), reason: text(reason), execution_authorized: false } }
}

/** Escanea la fila completa: una clave prohibida o un valor demasiado largo la invalidan. */
export function assertPersistable(row) {
  const problems = []
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { ok: false, problems: ['ROW_INVALID'] }
  for (const key of Object.keys(row)) {
    if (FORBIDDEN_KEYS.includes(key)) problems.push(`FORBIDDEN_KEY:${key}`)
    const value = row[key]
    if (typeof value === 'string' && value.length > 2000) problems.push(`VALUE_TOO_LONG:${key}`)
    if (typeof value === 'string' && /(?:sk-[a-z0-9]{16,}|service_role|password\s*=|bearer\s+[a-z0-9._-]{20,})/i.test(value)) {
      problems.push(`SECRET_LIKE_VALUE:${key}`)
    }
  }
  return { ok: problems.length === 0, problems }
}

/** Huella estable de la evidencia que debe sobrevivir a una recuperación. */
export function evidenceFingerprint(refs = []) {
  const normalized = [...new Set((Array.isArray(refs) ? refs : []).map(ref => text(ref)).filter(Boolean))].sort()
  let hash = 0
  const joined = normalized.join('|')
  for (let index = 0; index < joined.length; index += 1) {
    hash = (hash * 31 + joined.charCodeAt(index)) | 0
  }
  return { refs: normalized, hash: `evh-${(hash >>> 0).toString(16).padStart(8, '0')}`, count: normalized.length }
}
