// UGO Hive · misión de supervisión de la empresa · D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL
//                                                              → SUPER_ADMIN (humano)
//
// Corrige la contradicción de la etapa 9: antes D1 consolidaba resultados que todavía no
// existían porque D1 iba primero y sólo había una tarea suya. Ahora D1 tiene DOS tareas
// distintas —planificar y consolidar— con identificadores, dependencias y evidencias
// independientes, y la decisión final es de una persona.
//
// Este módulo construye y audita el PLAN. No encola, no despacha, no activa agentes y no
// consume inferencia: `mode: PLAN_ONLY`, `execution_authorized: false`, `requires_gate: true`.

import { createHash } from 'node:crypto'
import { topologicalOrder } from './department-plan.mjs'
import {
  ACCEPTANCE_CRITERIA, COMPANY_VERSION, SUPERVISION_STEPS, departmentById, validateCharter,
} from './company-charter.mjs'

export const COMPANY_MISSION_VERSION = 'company-mission-v1'

/** Identificador determinista y único por (solicitud, paso). Sin azar: el mismo plan, igual id. */
export function missionTaskId(requestId, taskKey) {
  const digest = createHash('sha256').update(`${COMPANY_MISSION_VERSION}|${requestId}|${taskKey}`).digest('hex')
  return `task-${digest.slice(0, 24)}`
}

const DEFAULT_PROMPT = 'Misión de la empresa UGO: D1 planifica, D9 define aceptación y revisa, ' +
  'D14 audita con independencia, D1 consolida y el Super Admin decide.'

/**
 * Construye la misión de supervisión.
 *
 * @param {object} input
 * @param {string} [input.prompt] orden que se prepara (no se ejecuta)
 * @param {string} [input.requestId] identificador de la solicitud; determina los ids de tarea
 * @param {{agent_key:string, department_id:number, state:string}[]} [input.catalog] censo real
 * @param {{knowledge_key:string, revision:number, department_id:number, kind:string}[]} [input.knowledge] perfiles reales
 * @param {boolean} [input.executionAuthorized] debe ser false; si no, el plan no se construye
 */
export function buildCompanyMission({ prompt = '', requestId = '', catalog = [], knowledge = [], executionAuthorized = false } = {}) {
  if (executionAuthorized !== false) {
    throw Object.assign(new Error('EXECUTION_AUTHORIZATION_NOT_ALLOWED'), { code: 'EXECUTION_AUTHORIZATION_NOT_ALLOWED' })
  }
  const charter = validateCharter()
  const request = String(requestId || '').trim() || createHash('sha256').update(String(prompt || DEFAULT_PROMPT)).digest('hex').slice(0, 16)
  const tasks = SUPERVISION_STEPS.map(step => {
    const department = step.department_id === null ? null : departmentById(step.department_id)
    const agent = department
      ? catalog.find(entry => entry.agent_key === department.agent_key && Number(entry.department_id) === department.id)
      : null
    const profile = department
      ? knowledge.find(entry => entry.department_id === department.id && entry.kind === 'PROFILE' && entry.knowledge_key === department.profile_key)
      : null
    return {
      task_id: missionTaskId(request, step.task_key),
      task_key: step.task_key,
      kind: step.kind,
      phase: step.phase,
      department_id: step.department_id,
      department: department?.name ?? null,
      agent_key: department?.agent_key ?? null,
      profile: profile ? { key: profile.knowledge_key, revision: profile.revision } : null,
      depends_on: [...step.depends_on],
      supervisor: step.kind === 'HUMAN_GATE' ? null : 'executive-orchestrator',
      produces: [...step.produces],
      acceptance: department ? [...(ACCEPTANCE_CRITERIA[department.id] ?? [])] : [],
      evidence_ref: `ev:${request}:${step.task_key}`,
      catalog_state: step.kind === 'HUMAN_GATE' ? 'HUMAN' : (agent?.state ?? 'MISSING'),
      status: 'PLANNED',
      technical_status: 'NOT_EVALUATED',
      functional_status: 'NOT_EVALUATED',
      identity_status: 'NOT_APPLICABLE',
      audit_status: 'NOT_EVALUATED',
      execution_authorized: false,
      max_attempts: 1,
      attempts: 0,
    }
  })

  // Bloqueos reales, con el motivo exacto. La compuerta humana nunca bloquea por estado de
  // agente: bloquea porque falta la decisión de una persona, y eso se declara aparte.
  const blocking = []
  for (const task of tasks) {
    if (task.kind !== 'AGENT_TASK') continue
    if (!task.profile) blocking.push({ task_key: task.task_key, reason: 'PROFILE_MISSING' })
    else if (task.catalog_state !== 'OPERATIVE') blocking.push({ task_key: task.task_key, reason: 'AGENT_NOT_OPERATIVE' })
  }
  const mission = {
    version: COMPANY_MISSION_VERSION,
    charter_version: COMPANY_VERSION,
    request_id: request,
    prompt: String(prompt || '').trim() || DEFAULT_PROMPT,
    mode: 'PLAN_ONLY',
    status: blocking.length ? 'BLOCKED' : 'REVIEW_MULTI_DEPARTMENT',
    blocking,
    requires_gate: true,
    execution_authorized: false,
    authorization: {
      required_role: 'SUPER_ADMIN',
      // Nadie del sistema puede concederla: ni D1, ni D9, ni D14, ni la propia misión.
      decided_by: null,
      decided_at: null,
      mode: 'PENDING',
      cannot_be_granted_by: tasks.filter(task => task.kind === 'AGENT_TASK').map(task => task.task_key),
    },
    tasks,
    charter_problems: charter.problems,
    prepared_only: true,
    inference: 0,
    jobs_enqueued: 0,
  }
  mission.order = topologicalOrder(tasks) ?? []
  return mission
}

/**
 * Audita un plan de misión ya construido (o manipulado a mano). Devuelve `{ ok, problems[] }`.
 * Comprueba: secuencia, dependencias, ids/evidencias únicos, las dos tareas de D1 distintas,
 * la compuerta humana, la ausencia de autoaprobación y el orden topológico.
 */
export function auditCompanyMission(mission) {
  const problems = []
  if (!mission || typeof mission !== 'object') return { ok: false, problems: ['MISSION_MISSING'] }
  if (mission.version !== COMPANY_MISSION_VERSION) problems.push('MISSION_VERSION_UNEXPECTED')
  if (mission.mode !== 'PLAN_ONLY') problems.push('MODE_NOT_PLAN_ONLY')
  if (mission.execution_authorized !== false) problems.push('EXECUTION_AUTHORIZED_MUST_BE_FALSE')
  if (mission.requires_gate !== true) problems.push('GATE_REQUIRED')
  if (mission.inference !== 0) problems.push('INFERENCE_MUST_BE_ZERO')
  if (mission.jobs_enqueued !== 0) problems.push('JOBS_MUST_BE_ZERO')

  const tasks = Array.isArray(mission.tasks) ? mission.tasks : []
  if (tasks.length !== SUPERVISION_STEPS.length) problems.push(`TASK_COUNT:${tasks.length}`)
  const keys = tasks.map(task => task.task_key)
  if (JSON.stringify(keys) !== JSON.stringify(SUPERVISION_STEPS.map(step => step.task_key))) {
    problems.push('TASK_SEQUENCE_MISMATCH')
  }
  // Identificadores y evidencias únicos: sin esto, dos tareas distintas compartirían prueba.
  const ids = tasks.map(task => task.task_id)
  if (new Set(ids).size !== ids.length) problems.push('TASK_ID_DUPLICATE')
  const evidence = tasks.map(task => task.evidence_ref)
  if (new Set(evidence).size !== evidence.length) problems.push('EVIDENCE_REF_DUPLICATE')
  for (const id of ids) if (!/^task-[0-9a-f]{24}$/.test(String(id))) problems.push(`TASK_ID_INVALID:${id}`)

  // D1_INITIAL y D1_FINAL: mismo departamento, tareas distintas, prueba distinta.
  const initial = tasks.find(task => task.task_key === 'D1_INITIAL')
  const final = tasks.find(task => task.task_key === 'D1_FINAL')
  if (!initial || !final) problems.push('D1_PHASES_MISSING')
  else {
    if (initial.department_id !== 1 || final.department_id !== 1) problems.push('D1_DEPARTMENT_MISMATCH')
    if (initial.task_id === final.task_id) problems.push('D1_TASKS_SHARE_ID')
    if (initial.evidence_ref === final.evidence_ref) problems.push('D1_TASKS_SHARE_EVIDENCE')
    if (initial.phase !== 'INITIAL' || final.phase !== 'FINAL') problems.push('D1_PHASE_LABELS')
    // La consolidación no puede preceder a lo que consolida.
    if (!final.depends_on.includes('D9_QA') || !final.depends_on.includes('D14_AUDIT') || !final.depends_on.includes('D1_INITIAL')) {
      problems.push('D1_FINAL_DEPENDENCIES_INCOMPLETE')
    }
    if (initial.depends_on.length !== 0) problems.push('D1_INITIAL_MUST_NOT_DEPEND')
  }

  // Dependencias declaradas vs. las de la carta.
  for (const task of tasks) {
    const step = SUPERVISION_STEPS.find(entry => entry.task_key === task.task_key)
    if (!step) continue
    if (JSON.stringify(task.depends_on) !== JSON.stringify([...step.depends_on])) problems.push(`DEPENDENCY_MISMATCH:${task.task_key}`)
    if (task.kind !== step.kind) problems.push(`TASK_KIND_MISMATCH:${task.task_key}`)
    if (task.execution_authorized !== false) problems.push(`TASK_EXECUTION_AUTHORIZED:${task.task_key}`)
    if (task.kind === 'AGENT_TASK') {
      if (!task.profile) problems.push(`PROFILE_MISSING:${task.task_key}`)
      if (!Array.isArray(task.acceptance) || task.acceptance.length === 0) problems.push(`ACCEPTANCE_MISSING:${task.task_key}`)
      if (!task.agent_key) problems.push(`AGENT_KEY_MISSING:${task.task_key}`)
    }
    if (task.kind === 'HUMAN_GATE') {
      if (task.department_id !== null) problems.push('HUMAN_GATE_MUST_NOT_HAVE_DEPARTMENT')
      if (task.agent_key) problems.push('HUMAN_GATE_MUST_NOT_HAVE_AGENT')
      if (task.supervisor) problems.push('HUMAN_GATE_MUST_NOT_HAVE_SUPERVISOR')
    }
  }

  // Compuerta humana: pendiente, y concedible sólo por una persona.
  const authorization = mission.authorization ?? {}
  if (authorization.required_role !== 'SUPER_ADMIN') problems.push('GATE_ROLE_NOT_SUPER_ADMIN')
  if (authorization.mode !== 'PENDING' && authorization.mode !== 'APPROVED' && authorization.mode !== 'REVOKED') {
    problems.push('GATE_MODE_INVALID')
  }
  if (authorization.mode === 'APPROVED' && !String(authorization.decided_by || '').trim()) {
    problems.push('GATE_APPROVED_WITHOUT_PERSON')
  }
  // Ningún agente puede figurar como quien autorizó, ni autorizarse a sí mismo.
  const agentKeys = new Set(tasks.filter(task => task.kind === 'AGENT_TASK').map(task => task.agent_key))
  if (authorization.decided_by && agentKeys.has(authorization.decided_by)) problems.push('SELF_APPROVAL:AGENT_DECIDED')
  for (const task of tasks) {
    if (!task.approved_by) continue
    if (task.approved_by === task.agent_key) problems.push(`SELF_APPROVAL:${task.task_key}`)
    if (task.approved_by === 'executive-orchestrator' && task.department_id === 1) problems.push(`SELF_APPROVAL:D1_${task.task_key}`)
  }

  // Orden topológico real y sin ciclos.
  const order = topologicalOrder(tasks)
  if (!order) problems.push('CIRCULAR_DEPENDENCY')
  else {
    if (JSON.stringify(order) !== JSON.stringify([...keys])) problems.push('TOPOLOGICAL_ORDER_MISMATCH')
    if (order.indexOf('D1_INITIAL') > order.indexOf('D1_FINAL')) problems.push('FINAL_BEFORE_INITIAL')
    if (order.indexOf('D9_QA') > order.indexOf('D14_AUDIT')) problems.push('AUDIT_BEFORE_QA')
    if (order.indexOf('D14_AUDIT') > order.indexOf('D1_FINAL')) problems.push('CONSOLIDATION_BEFORE_AUDIT')
  }
  if (mission.charter_problems?.length) problems.push(...mission.charter_problems.map(problem => `CHARTER:${problem}`))
  return { ok: problems.length === 0, problems }
}

/** Un plan sólo puede declararse listo si su auditoría pasa y no hay bloqueos. */
export function missionReadiness(mission) {
  const audit = auditCompanyMission(mission)
  const blocking = Array.isArray(mission?.blocking) ? mission.blocking : []
  const pendingHuman = (mission?.authorization?.mode ?? 'PENDING') !== 'APPROVED'
  return {
    ok: audit.ok && blocking.length === 0 && pendingHuman,
    audit_ok: audit.ok,
    problems: audit.problems,
    blocking,
    awaiting_human_authorization: pendingHuman,
    executable: false,
  }
}
