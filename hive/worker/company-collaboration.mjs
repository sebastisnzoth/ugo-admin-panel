// UGO Hive · colaboración entre departamentos, hallazgos y escalamiento.
//
// Preparar la colaboración de los 13 departamentos sin activar a ninguno: se declaran tareas,
// dependencias, traspasos, hallazgos y escalamientos sobre la carta, y se validan. Nada de esto
// encola, despacha ni activa agentes: `activates_agent: false` en cada registro, y ningún
// registro concede autorización.
//
// Los límites existen porque una empresa autónoma sin límites se llama a sí misma en bucle:
//   · un traspaso entre el mismo par tiene tope (no ping-pong infinito);
//   · un traspaso no puede volver al origen formando ciclo;
//   · un hallazgo sin evidencia no es un hallazgo, es una opinión;
//   · una mejora sin hallazgo previo no es una mejora, es una preferencia;
//   · el escalamiento sigue la carta (cada departamento sabe a quién escala).

import { createHash } from 'node:crypto'
import { DEPARTMENTS, departmentById } from './company-charter.mjs'
import { topologicalOrder } from './department-plan.mjs'

export const COLLABORATION_VERSION = 'company-collaboration-v1'

export const HANDOFF_KINDS = Object.freeze([
  'REQUEST_COLLABORATION', 'DELIVER_RESULT', 'RAISE_FINDING', 'PROPOSE_IMPROVEMENT', 'ESCALATE',
])

export const SEVERITIES = Object.freeze(['LOW', 'MEDIUM', 'HIGH', 'BLOCKER'])

/** Tope de traspasos entre el mismo par: más que esto es un bucle, no colaboración. */
export const MAX_HANDOFFS_PER_PAIR = 2

const deterministicId = (prefix, payload) =>
  `${prefix}-${createHash('sha256').update(`${COLLABORATION_VERSION}|${payload}`).digest('hex').slice(0, 20)}`

/**
 * Plan de colaboración de varios departamentos, en PLAN_ONLY.
 * Las dependencias salen de la carta (D2 depende de D1, D12 de D1 y D9…), recortadas a los
 * departamentos que participan, y el orden es topológico: nadie recibe trabajo de quien todavía
 * no lo produjo.
 */
export function planCollaboration({ departmentIds = [], prompt = '', requestId = '' } = {}) {
  const requested = [...new Set(departmentIds.map(Number))]
  const problems = []
  if (requested.length === 0) problems.push('NO_DEPARTMENTS')
  if (requested.length > DEPARTMENTS.length) problems.push('TOO_MANY_DEPARTMENTS')
  for (const id of requested) if (!departmentById(id)) problems.push(`UNKNOWN_DEPARTMENT:D${id}`)
  const request = String(requestId || '').trim() || createHash('sha256').update(String(prompt || requested.join(','))).digest('hex').slice(0, 16)

  const tasks = requested.filter(id => departmentById(id)).map(id => {
    const department = departmentById(id)
    const depends = department.depends_on.filter(dependency => requested.includes(dependency))
    return {
      task_id: deterministicId('collab', `${request}|D${id}`),
      task_key: `D${id}`,
      department_id: id,
      department: department.name,
      agent_key: department.agent_key,
      profile_key: department.profile_key,
      depends_on: depends.map(dependency => `D${dependency}`),
      capabilities: [...department.capabilities],
      independent: department.independent,
      status: 'PLANNED',
      execution_authorized: false,
      activates_agent: false,
      evidence_ref: `ev:${request}:D${id}`,
    }
  })
  const order = topologicalOrder(tasks)
  // Un plan con ciclo, o con departamentos desconocidos, no se presenta como colaborable.
  const status = problems.length || !order ? 'BLOCKED' : 'REVIEW_MULTI_DEPARTMENT'
  if (!order && problems.length === 0) problems.push('CIRCULAR_DEPENDENCY')

  return {
    version: COLLABORATION_VERSION,
    request_id: request,
    prompt: String(prompt || '').trim(),
    mode: 'PLAN_ONLY',
    status,
    problems,
    tasks,
    order: order ?? [],
    departments: requested,
    execution_authorized: false,
    requires_gate: true,
    activates_agents: false,
    inference: 0,
    jobs_enqueued: 0,
  }
}

/**
 * Registra un traspaso entre departamentos. Devuelve el registro o `{ error }` con el código
 * exacto; nunca lanza, para que un traspaso inválido no tumbe el turno de quien lo propone.
 */
export function handoff({ kind, from, to, reason = '', evidence_ref = null, severity = null, finding_id = null, prior = [] } = {}) {
  if (!HANDOFF_KINDS.includes(kind)) return { error: 'HANDOFF_KIND_INVALID', kind }
  const fromDepartment = departmentById(from)
  const toDepartment = departmentById(to)
  if (!fromDepartment) return { error: 'FROM_DEPARTMENT_UNKNOWN', from }
  if (!toDepartment) return { error: 'TO_DEPARTMENT_UNKNOWN', to }
  if (fromDepartment.id === toDepartment.id) return { error: 'SELF_COLLABORATION', department_id: fromDepartment.id }
  if (!String(reason).trim()) return { error: 'REASON_REQUIRED' }
  if (kind === 'RAISE_FINDING') {
    if (!evidence_ref) return { error: 'FINDING_WITHOUT_EVIDENCE' }
    if (!SEVERITIES.includes(String(severity ?? ''))) return { error: 'FINDING_SEVERITY_INVALID', severity }
  }
  if (kind === 'PROPOSE_IMPROVEMENT' && !finding_id) return { error: 'IMPROVEMENT_WITHOUT_FINDING' }
  if (kind === 'ESCALATE') {
    // Sólo se escala a donde la carta manda: D1 o el Super Admin.
    if (!['D1', 'SUPER_ADMIN'].includes(fromDepartment.escalation)) return { error: 'ESCALATION_INVALID', escalation: fromDepartment.escalation }
    if (fromDepartment.escalation === 'SUPER_ADMIN' && toDepartment.id !== 1 && toDepartment.id !== 14) {
      // Escalar a un par no es escalar: es derivar sin autoridad.
      return { error: 'ESCALATION_TARGET_CANNOT_DECIDE', to: toDepartment.id }
    }
  }
  const samePair = (prior ?? []).filter(item => item.kind === kind && item.from === fromDepartment.id && item.to === toDepartment.id)
  if (samePair.length >= MAX_HANDOFFS_PER_PAIR) return { error: 'HANDOFF_LIMIT', pair: `${fromDepartment.id}->${toDepartment.id}` }
  // Ciclo: si el par inverso ya existe para el mismo tipo, el traspaso vuelve por donde vino.
  const inverse = (prior ?? []).some(item => item.kind === kind && item.from === toDepartment.id && item.to === fromDepartment.id)
  if (inverse) return { error: 'HANDOFF_CYCLE', pair: `${fromDepartment.id}<->${toDepartment.id}` }

  return {
    handoff_id: deterministicId('handoff', `${kind}|${fromDepartment.id}|${toDepartment.id}|${(prior ?? []).length}`),
    kind,
    from: fromDepartment.id,
    from_department: fromDepartment.name,
    to: toDepartment.id,
    to_department: toDepartment.name,
    reason: String(reason).trim(),
    evidence_ref: evidence_ref ?? null,
    severity: severity ?? null,
    finding_id: finding_id ?? null,
    status: 'REQUESTED',
    // Un traspaso no activa a nadie ni autoriza nada.
    activates_agent: false,
    grants_authorization: false,
  }
}

/** Hallazgo con origen, gravedad y evidencia. Se conserva tal cual: no se degrada. */
export function raiseFinding({ departmentId, task_key, detail, severity, evidence_ref }) {
  if (!departmentById(departmentId)) return { error: 'DEPARTMENT_UNKNOWN', departmentId }
  if (!String(detail ?? '').trim()) return { error: 'FINDING_DETAIL_REQUIRED' }
  if (!SEVERITIES.includes(String(severity ?? ''))) return { error: 'FINDING_SEVERITY_INVALID', severity }
  if (!evidence_ref) return { error: 'FINDING_WITHOUT_EVIDENCE' }
  return {
    finding_id: deterministicId('finding', `${departmentId}|${task_key}|${evidence_ref}|${severity}`),
    source: `D${departmentId}`,
    department_id: departmentId,
    task_key: task_key ?? null,
    detail: String(detail).trim().slice(0, 500),
    severity,
    evidence_ref,
    status: 'OPEN',
    // Un hallazgo no se cierra solo; cerrarlo es una decisión con responsable.
    closed_by: null,
  }
}

/** Propuesta de mejora: siempre colgando de un hallazgo, nunca de una intuición. */
export function proposeImprovement({ departmentId, finding = null, proposal, evidence_ref = null }) {
  if (!departmentById(departmentId)) return { error: 'DEPARTMENT_UNKNOWN', departmentId }
  if (!finding?.finding_id) return { error: 'IMPROVEMENT_WITHOUT_FINDING' }
  if (!String(proposal ?? '').trim()) return { error: 'PROPOSAL_REQUIRED' }
  return {
    improvement_id: deterministicId('improvement', `${departmentId}|${finding.finding_id}`),
    department_id: departmentId,
    finding_id: finding.finding_id,
    severity: finding.severity,
    proposal: String(proposal).trim().slice(0, 500),
    evidence_ref: evidence_ref ?? finding.evidence_ref ?? null,
    status: 'PROPOSED',
    // Proponer no aprueba.
    approved_by: null,
  }
}

/** Escalamiento al Super Admin: una persona decide; el sistema sólo deja el expediente listo. */
export function escalateToSuperAdmin({ departmentId, subject, evidence_refs = [], severity = 'MEDIUM' }) {
  const department = departmentById(departmentId)
  if (!department) return { error: 'DEPARTMENT_UNKNOWN', departmentId }
  if (!String(subject ?? '').trim()) return { error: 'SUBJECT_REQUIRED' }
  if (!Array.isArray(evidence_refs) || evidence_refs.filter(Boolean).length === 0) return { error: 'ESCALATION_WITHOUT_EVIDENCE' }
  if (!SEVERITIES.includes(String(severity))) return { error: 'FINDING_SEVERITY_INVALID', severity }
  return {
    escalation_id: deterministicId('escalation', `${departmentId}|${subject}|${evidence_refs.join(',')}`),
    from: department.id,
    from_department: department.name,
    to: 'SUPER_ADMIN',
    subject: String(subject).trim().slice(0, 300),
    evidence_refs: evidence_refs.filter(Boolean),
    severity,
    status: 'AWAITING_HUMAN',
    decided_by: null,
    // Nadie del sistema decide esto por el Super Admin.
    decision: null,
  }
}

/** Valida un conjunto de registros de colaboración antes de mostrarlos o persistirlos. */
export function validateCollaboration({ plan = null, handoffs = [], findings = [], improvements = [], escalations = [] } = {}) {
  const problems = []
  if (plan) {
    if (plan.mode !== 'PLAN_ONLY') problems.push('PLAN_MODE_NOT_PLAN_ONLY')
    if (plan.execution_authorized !== false) problems.push('PLAN_EXECUTION_AUTHORIZED')
    if (plan.activates_agents !== false) problems.push('PLAN_ACTIVATES_AGENTS')
    if (plan.inference !== 0) problems.push('PLAN_INFERENCE_NOT_ZERO')
    if (plan.jobs_enqueued !== 0) problems.push('PLAN_JOBS_NOT_ZERO')
    const order = topologicalOrder(plan.tasks ?? [])
    if (!order) problems.push('PLAN_CIRCULAR_DEPENDENCY')
    else if (JSON.stringify(order) !== JSON.stringify(plan.order)) problems.push('PLAN_ORDER_MISMATCH')
    const ids = (plan.tasks ?? []).map(task => task.task_id)
    if (new Set(ids).size !== ids.length) problems.push('PLAN_TASK_ID_DUPLICATE')
    for (const task of plan.tasks ?? []) {
      if (task.activates_agent !== false) problems.push(`TASK_ACTIVATES_AGENT:${task.task_key}`)
      if (!task.profile_key) problems.push(`TASK_PROFILE_MISSING:${task.task_key}`)
    }
  }
  const pairs = new Map()
  for (const item of handoffs) {
    if (!HANDOFF_KINDS.includes(item.kind)) problems.push(`HANDOFF_KIND_INVALID:${item.handoff_id}`)
    if (item.from === item.to) problems.push(`SELF_COLLABORATION:${item.handoff_id}`)
    if (item.activates_agent !== false) problems.push(`HANDOFF_ACTIVATES_AGENT:${item.handoff_id}`)
    if (item.grants_authorization !== false) problems.push(`HANDOFF_GRANTS_AUTHORIZATION:${item.handoff_id}`)
    if (!item.evidence_ref && item.kind === 'RAISE_FINDING') problems.push(`FINDING_WITHOUT_EVIDENCE:${item.handoff_id}`)
    const key = `${item.from}->${item.to}`
    pairs.set(key, (pairs.get(key) ?? 0) + 1)
    if (pairs.get(key) > MAX_HANDOFFS_PER_PAIR) problems.push(`HANDOFF_LIMIT:${key}`)
  }
  const findingIds = new Set(findings.map(finding => finding.finding_id))
  for (const finding of findings) {
    if (!finding.evidence_ref) problems.push(`FINDING_WITHOUT_EVIDENCE:${finding.finding_id}`)
    if (finding.status === 'CLOSED' && !finding.closed_by) problems.push(`FINDING_CLOSED_WITHOUT_OWNER:${finding.finding_id}`)
  }
  for (const improvement of improvements) {
    if (!improvement.finding_id || !findingIds.has(improvement.finding_id)) problems.push(`IMPROVEMENT_WITHOUT_FINDING:${improvement.improvement_id}`)
    if (improvement.status === 'APPROVED' && !improvement.approved_by) problems.push(`IMPROVEMENT_APPROVED_WITHOUT_OWNER:${improvement.improvement_id}`)
  }
  for (const escalation of escalations) {
    if (escalation.to !== 'SUPER_ADMIN') problems.push(`ESCALATION_NOT_HUMAN:${escalation.escalation_id}`)
    if (!escalation.evidence_refs?.length) problems.push(`ESCALATION_WITHOUT_EVIDENCE:${escalation.escalation_id}`)
    if (escalation.decision && !escalation.decided_by) problems.push(`ESCALATION_DECIDED_WITHOUT_PERSON:${escalation.escalation_id}`)
  }
  return { version: COLLABORATION_VERSION, ok: problems.length === 0, problems }
}
