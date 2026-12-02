// UGO Hive · estado de la empresa para la consola del Super Admin.
//
// Regla única, y es la que hace útil esta vista: **no se inventa estado**. Cada dato viene de
// una fuente declarada (`SNAPSHOT`, `MISSION`, `PLAN`, `EVALUATION`, `CONTROL`) o se informa
// como `UNKNOWN`. Un departamento sin censo no está "registrado" ni "operativo": está sin dato.
//
// Este módulo es puro: recibe lo que ya se leyó y compone la vista. No consulta, no escribe y
// no autoriza.

import {
  COMPANY_VERSION, DEPARTMENTS, ROOT, SUPERVISION_STEPS, supervisionEdges,
} from './company-charter.mjs'

export const COMPANY_STATE_VERSION = 'company-state-v1'

export const AGENT_STATES = Object.freeze(['OPERATIVE', 'CONNECTED', 'REGISTERED', 'DISABLED', 'MISSING'])

const UNKNOWN_COST = Object.freeze({
  state: 'UNKNOWN',
  currency: null,
  spent: null,
  limit: null,
  reason: 'sin fuente de coste verificable',
})

/**
 * @param {object} input
 * @param {object|null} input.snapshot instantánea real de la consola (normalizeSnapshot)
 * @param {object|null} input.mission misión preparada (buildCompanyMission)
 * @param {object[]} [input.plans] planes persistidos leídos por la consola
 * @param {object[]} [input.evaluations] evaluaciones de Judge por trabajo
 * @param {object[]} [input.findings] hallazgos de QA y Auditoría
 * @param {object|null} [input.costs] coste real; si falta, UNKNOWN
 */
export function buildCompanyView({
  snapshot = null, mission = null, plans = [], evaluations = [], findings = [], costs = null,
} = {}) {
  const activation = new Map((snapshot?.activation ?? []).map(row => [Number(row.department_id), row]))
  const census = new Map((snapshot?.departments ?? []).map(row => [Number(row.id), row]))

  const departments = DEPARTMENTS.map(department => {
    const row = activation.get(department.id) ?? null
    const counts = census.get(department.id) ?? null
    // El estado del agente responsable sólo existe si el censo lo trajo. Si no, UNKNOWN.
    const state = row?.agent_state && AGENT_STATES.includes(row.agent_state) ? row.agent_state : 'UNKNOWN'
    return {
      id: department.id,
      key: department.key,
      name: department.name,
      agent_key: department.agent_key,
      profile_key: department.profile_key,
      profile: row?.profile ?? null,
      agent_state: state,
      // Trazabilidad de la afirmación: de dónde salió ese estado.
      state_source: row ? 'SNAPSHOT' : 'NO_DATA',
      agents_total: counts?.agents_total ?? null,
      operative: counts?.operative ?? null,
      registered: counts?.registered ?? null,
      disabled: counts?.disabled ?? null,
      succeeded_jobs: Number.isFinite(row?.succeeded_jobs) ? row.succeeded_jobs : null,
      independent: department.independent,
      supervises: [...department.supervises],
      reports_to: department.id === 1 ? ROOT.id : 'D1',
      escalation: department.escalation,
      responsibilities: department.charter.length,
      capabilities: [...department.capabilities],
      // Un departamento con evidencia real de trabajo terminado; lo demás es catálogo.
      evidence_state: Number.isFinite(row?.succeeded_jobs) && row.succeeded_jobs > 0 ? 'HAS_EVIDENCE' : 'NO_EVIDENCE',
    }
  })

  const tasksByKey = new Map((mission?.tasks ?? []).map(task => [task.task_key, task]))
  const supervision = SUPERVISION_STEPS.map(step => {
    const task = tasksByKey.get(step.task_key) ?? null
    const department = step.department_id === null ? null : departments.find(item => item.id === step.department_id)
    const blocking = mission?.blocking?.find(item => item.task_key === step.task_key) ?? null
    return {
      task_key: step.task_key,
      kind: step.kind,
      phase: step.phase,
      label: step.label,
      department_id: step.department_id,
      department: department?.name ?? (step.kind === 'HUMAN_GATE' ? ROOT.name : null),
      agent_key: step.kind === 'HUMAN_GATE' ? null : department?.agent_key ?? null,
      depends_on: [...step.depends_on],
      status: task ? task.status : 'NOT_PREPARED',
      technical_status: task ? task.technical_status : 'NOT_EVALUATED',
      functional_status: task ? task.functional_status : 'NOT_EVALUATED',
      identity_status: task ? task.identity_status : 'NOT_APPLICABLE',
      audit_status: task ? task.audit_status : 'NOT_EVALUATED',
      evidence_ref_exists: Boolean(task?.evidence_ref),
      blocking_reason: blocking?.reason ?? null,
      // La compuerta humana nunca está "en ejecución": espera una persona.
      awaiting_human: step.kind === 'HUMAN_GATE',
    }
  })

  const pendingAuthorizations = (plans ?? [])
    .filter(plan => (plan?.authorization?.mode ?? 'PENDING') !== 'APPROVED')
    .map(plan => ({
      request_id: plan.request_id ?? null,
      prompt: String(plan.prompt ?? '').slice(0, 200),
      mode: plan.authorization?.mode ?? 'PENDING',
      created_at: plan.created_at ?? null,
      tasks: Array.isArray(plan.readiness) ? plan.readiness.length : 0,
      source: 'PLAN',
    }))

  const judge = summarizeEvaluations(evaluations)
  const costView = normalizeCost(costs)

  // Etapa 15: un agente REGISTERED no es un bloqueo, es una rotación pendiente. La vista anterior
  // pintaba `AGENT_REGISTERED` en `blocking`, y con eso el estado real de TEST (D9/D14 en
  // REGISTERED) aparecía como empresa bloqueada en lugar de empresa preparada con dos rotaciones.
  const ROTATABLE = new Set(['REGISTERED', 'CONNECTED'])
  const blocking = []
  const rotationRequired = []
  for (const department of departments) {
    if (department.agent_state === 'OPERATIVE') continue
    if (ROTATABLE.has(department.agent_state)) {
      rotationRequired.push({
        department_id: department.id, agent_key: department.agent_key ?? null,
        reason: 'ROTATION_REQUIRED', catalog_state: department.agent_state, activates_agent: false,
      })
      continue
    }
    if (department.agent_state === 'UNKNOWN') blocking.push({ department_id: department.id, reason: 'AGENT_STATE_UNKNOWN' })
    else blocking.push({ department_id: department.id, reason: department.agent_state === 'DISABLED' ? 'AGENT_DISABLED' : 'AGENT_MISSING' })
  }
  for (const item of mission?.blocking ?? []) {
    if (!blocking.some(entry => entry.reason === item.reason && entry.task_key === item.task_key)) {
      blocking.push({ ...item, department_id: departments.find(department => `D${department.id}` === item.task_key || item.task_key.startsWith(`D${department.id}_`))?.id ?? null })
    }
  }

  return {
    version: COMPANY_STATE_VERSION,
    charter_version: COMPANY_VERSION,
    environment: snapshot?.environment ?? 'TEST',
    read_only: true,
    snapshot_source: snapshot ? 'SNAPSHOT' : 'NO_DATA',
    generated_at: snapshot?.generated_at ?? null,
    root: { ...ROOT },
    departments,
    org_edges: supervisionEdges(),
    departments_total: departments.length,
    departments_with_evidence: departments.filter(department => department.evidence_state === 'HAS_EVIDENCE').length,
    departments_operative: departments.filter(department => department.agent_state === 'OPERATIVE').length,
    supervision,
    mission: mission ? {
      version: mission.version,
      request_id: mission.request_id,
      mode: mission.mode,
      status: mission.status,
      execution_authorized: mission.execution_authorized,
      authorization: mission.authorization,
      prepared_only: mission.prepared_only === true,
    } : null,
    pending_authorizations: pendingAuthorizations,
    oracle: {
      plan_execution_authorized: snapshot?.plan_execution_authorized === true,
      emergency_stop: snapshot?.emergency?.stop === true,
    },
    judge,
    findings: (findings ?? []).map(item => ({
      source: item.source ?? 'UNKNOWN',
      severity: item.severity ?? 'UNKNOWN',
      task_key: item.task_key ?? null,
      detail: String(item.detail ?? '').slice(0, 300),
      evidence_ref: item.evidence_ref ?? null,
    })),
    costs: costView,
    blocking,
    rotation_required: rotationRequired,
    prepared: blocking.length === 0 && (mission?.status === 'PLAN_READY' || mission?.status === 'ROTATION_REQUIRED' || !mission),
    preparation: {
      all_departments_operative: departments.every(department => department.agent_state === 'OPERATIVE'),
      departments_rotatable: rotationRequired.length,
      departments_blocked: blocking.filter(entry => String(entry.reason).startsWith('AGENT_')).length,
      requires_all_operative_to_prepare: false,
    },
    // Explícito: esta vista describe; no habilita.
    grants_authorization: false,
  }
}

function summarizeEvaluations(evaluations) {
  const summary = { total: 0, technical: {}, functional: {}, identity: {}, source: evaluations?.length ? 'EVALUATION' : 'NO_DATA' }
  for (const evaluation of evaluations ?? []) {
    summary.total += 1
    bump(summary.technical, evaluation?.technical_status ?? 'NOT_EVALUATED')
    bump(summary.functional, evaluation?.functional_status ?? 'NOT_EVALUATED')
    bump(summary.identity, evaluation?.identity_status ?? 'NOT_APPLICABLE')
  }
  return summary
}

function bump(bucket, key) {
  bucket[key] = (bucket[key] ?? 0) + 1
}

/** El coste sólo es un número si alguien lo midió. Todo lo demás se declara UNKNOWN. */
function normalizeCost(costs) {
  if (!costs || typeof costs !== 'object') return { ...UNKNOWN_COST }
  const spent = Number.isFinite(costs.spent) ? costs.spent : null
  const limit = Number.isFinite(costs.limit) ? costs.limit : null
  if (spent === null && limit === null) return { ...UNKNOWN_COST, reason: costs.reason ?? UNKNOWN_COST.reason }
  return {
    state: spent === null ? 'PARTIAL' : 'KNOWN',
    currency: typeof costs.currency === 'string' ? costs.currency : 'USD',
    spent,
    limit,
    reason: spent === null ? 'consumo no medido; sólo hay límite declarado' : null,
  }
}

/**
 * Valida la vista antes de mostrarla. Si algo no se puede sostener, la consola debe decir por
 * qué en vez de pintar una empresa que no existe.
 */
export function validateCompanyView(view) {
  const problems = []
  if (!view || typeof view !== 'object') return { ok: false, problems: ['VIEW_MISSING'] }
  if (view.departments_total !== 13) problems.push(`DEPARTMENT_COUNT:${view.departments_total}`)
  if ((view.departments ?? []).length !== 13) problems.push(`DEPARTMENT_ROWS:${(view.departments ?? []).length}`)
  for (const department of view.departments ?? []) {
    if (department.agent_state === 'UNKNOWN' && department.state_source !== 'NO_DATA') {
      problems.push(`UNKNOWN_STATE_WITH_SOURCE:D${department.id}:${department.state_source}`)
    }
    if (department.agent_state !== 'UNKNOWN' && department.state_source !== 'SNAPSHOT') {
      problems.push(`STATE_WITHOUT_SNAPSHOT:D${department.id}`)
    }
    if (!AGENT_STATES.includes(department.agent_state) && department.agent_state !== 'UNKNOWN') {
      problems.push(`STATE_INVALID:D${department.id}:${department.agent_state}`)
    }
    if (department.evidence_state === 'HAS_EVIDENCE' && !(department.succeeded_jobs > 0)) {
      problems.push(`EVIDENCE_CLAIM_WITHOUT_JOBS:D${department.id}`)
    }
  }
  const keys = (view.supervision ?? []).map(step => step.task_key)
  if (JSON.stringify(keys) !== JSON.stringify(['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])) {
    problems.push('SUPERVISION_CHAIN_MISMATCH')
  }
  if (!view.costs || !['KNOWN', 'PARTIAL', 'UNKNOWN'].includes(view.costs.state)) problems.push('COSTS_STATE_INVALID')
  if (view.costs?.state === 'UNKNOWN' && view.costs?.spent !== null) problems.push('UNKNOWN_COST_WITH_VALUE')
  if (view.snapshot_source === 'NO_DATA' && (view.departments_operative ?? 0) > 0) {
    problems.push('OPERATIVE_WITHOUT_SNAPSHOT')
  }
  if (view.grants_authorization !== false) problems.push('VIEW_CANNOT_GRANT_AUTHORIZATION')
  return { ok: problems.length === 0, problems }
}
