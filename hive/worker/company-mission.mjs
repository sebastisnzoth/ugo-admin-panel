// UGO Hive · misión de supervisión de la empresa · D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL
//                                                              → SUPER_ADMIN (humano)
//
// Etapa 12 · corrección de la contradicción de la etapa 9: D1 consolidaba resultados de D9 y D14
// que todavía no existían. Ahora D1 tiene DOS tareas distintas —planificar y consolidar— con
// identificadores, dependencias y evidencias independientes, y la decisión final es de una
// persona.
//
// Etapa 15, paso 1 · corrección del bloqueo falso de preparación. La versión anterior metía en
// `blocking` toda tarea cuyo agente no estuviera OPERATIVE, y con eso una misión con D9 y D14 en
// REGISTERED quedaba `BLOCKED`: imposible de preparar, imposible de autorizar, imposible de
// rotar. Eso confundía dos cosas distintas:
//
//   · un agente REGISTERED/CONNECTED que EXISTE y sólo necesita una rotación explícita del
//     operador (hugo + un agente de la cadena, techo de dos operativos);
//   · un agente DISABLED, ausente del catálogo o con perfil inexistente, que no se puede poner
//     a trabajar con ninguna rotación.
//
// Ahora la misión distingue `OPERATIVE` (listo), `ROTATABLE` (existe, requiere rotación) y
// `BLOCKED` (no hay rotación que lo arregle), y `blocking` sólo contiene lo segundo. La misión se
// puede preparar completa sin que los cuatro departamentos estén operativos a la vez.
//
// Este módulo construye y audita el PLAN. No encola, no despacha, no activa agentes y no
// consume inferencia: `mode: PLAN_ONLY`, `execution_authorized: false`, `requires_gate: true`.

import { createHash } from 'node:crypto'
import { topologicalOrder } from './department-plan.mjs'
import {
  ACCEPTANCE_CRITERIA, COMPANY_VERSION, SUPERVISION_STEPS, departmentById, validateCharter,
} from './company-charter.mjs'

/**
 * Versión del PLAN. NO cambia en la etapa 15: el runtime rotativo instalado en Catalina
 * (`stage13-rotating-worker.mjs`) y `hive.worker_plan_context` verifican literalmente
 * `company-mission-v1`. Cambiarla rompería el runtime real sin necesidad.
 */
export const COMPANY_MISSION_VERSION = 'company-mission-v1'

/** Revisión de la preparación: qué semántica de disponibilidad se aplicó al plan. */
export const MISSION_PREPARATION_VERSION = 'stage15-preparation-v1'

/** Estados del plan. `BLOCKED` queda reservado a lo que ninguna rotación puede resolver. */
export const MISSION_STATUSES = Object.freeze(['PLAN_READY', 'ROTATION_REQUIRED', 'BLOCKED'])

/** Disponibilidad de un departamento para su tarea. */
export const AVAILABILITIES = Object.freeze(['OPERATIVE', 'ROTATABLE', 'BLOCKED', 'HUMAN'])

/** Estados del catálogo que se resuelven con una rotación explícita del operador. */
export const ROTATABLE_STATES = Object.freeze(['REGISTERED', 'CONNECTED'])

/** Estados que ninguna rotación arregla: el agente no existe, está apagado o está suspendido. */
export const NON_ROTATABLE_STATES = Object.freeze(['DISABLED', 'MISSING', 'SUSPENDED', 'BLOCKED', 'UNKNOWN'])

/** Motivos de bloqueo duro, con nombre propio para que la consola no improvise. */
export const BLOCK_REASONS = Object.freeze({
  CENSUS_NOT_DECLARED: 'CENSUS_NOT_DECLARED',
  PROFILE_MISSING: 'PROFILE_MISSING',
  AGENT_MISSING: 'AGENT_MISSING',
  AGENT_DISABLED: 'AGENT_DISABLED',
  AGENT_STATE_UNKNOWN: 'AGENT_STATE_UNKNOWN',
})

/** Identificador determinista y único por (solicitud, paso). Sin azar: el mismo plan, igual id. */
export function missionTaskId(requestId, taskKey) {
  const digest = createHash('sha256').update(`${COMPANY_MISSION_VERSION}|${requestId}|${taskKey}`).digest('hex')
  return `task-${digest.slice(0, 24)}`
}

const DEFAULT_PROMPT = 'Misión de la empresa UGO: D1 planifica, D9 define aceptación y revisa, ' +
  'D14 audita con independencia, D1 consolida y el Super Admin decide.'

const stateOf = agent => String(agent?.state ?? '').trim().toUpperCase()

/**
 * Traduce el estado del catálogo a disponibilidad para la tarea. Un agente ausente del censo es
 * `MISSING` (no se deduce nada): si el censo no se declaró, eso se decide en el llamador.
 */
export function availabilityFor({ agent = null, profile = null } = {}) {
  if (!profile) return { availability: 'BLOCKED', reason: BLOCK_REASONS.PROFILE_MISSING }
  if (!agent) return { availability: 'BLOCKED', reason: BLOCK_REASONS.AGENT_MISSING }
  const state = stateOf(agent)
  if (state === 'OPERATIVE') return { availability: 'OPERATIVE', reason: null }
  if (ROTATABLE_STATES.includes(state)) return { availability: 'ROTATABLE', reason: null }
  if (state === 'DISABLED' || state === 'SUSPENDED') return { availability: 'BLOCKED', reason: BLOCK_REASONS.AGENT_DISABLED }
  return { availability: 'BLOCKED', reason: BLOCK_REASONS.AGENT_STATE_UNKNOWN }
}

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
  // Censo declarado = el llamador pasó al menos un agente. Un censo vacío NO se interpreta como
  // «todos ausentes»: se declara que no hay censo y la misión no se puede preparar.
  const censusDeclared = Array.isArray(catalog) && catalog.length > 0
  const knowledgeDeclared = Array.isArray(knowledge) && knowledge.length > 0

  const tasks = SUPERVISION_STEPS.map(step => {
    const department = step.department_id === null ? null : departmentById(step.department_id)
    const agent = department
      ? catalog.find(entry => entry.agent_key === department.agent_key && Number(entry.department_id) === department.id)
      : null
    const profile = department && knowledgeDeclared
      ? knowledge.find(entry => entry.department_id === department.id && entry.kind === 'PROFILE' && entry.knowledge_key === department.profile_key)
      : null
    const human = step.kind === 'HUMAN_GATE'
    const availability = human
      ? { availability: 'HUMAN', reason: null }
      : censusDeclared
        ? availabilityFor({ agent, profile })
        : { availability: 'BLOCKED', reason: BLOCK_REASONS.CENSUS_NOT_DECLARED }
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
      catalog_state: human ? 'HUMAN' : (agent ? stateOf(agent) : 'MISSING'),
      availability: availability.availability,
      availability_reason: availability.reason,
      rotation_required: availability.availability === 'ROTATABLE',
      dispatchable: false,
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

  // Bloqueos DUROS: sólo lo que ninguna rotación puede resolver. La compuerta humana nunca
  // aparece aquí: no bloquea por estado de agente, y se declara aparte.
  const blocking = []
  const rotationRequired = []
  for (const task of tasks) {
    if (task.kind !== 'AGENT_TASK') continue
    if (task.availability === 'BLOCKED') {
      blocking.push({ task_key: task.task_key, reason: task.availability_reason, agent_key: task.agent_key, catalog_state: task.catalog_state })
    } else if (task.availability === 'ROTATABLE') {
      rotationRequired.push({
        task_key: task.task_key,
        agent_key: task.agent_key,
        department_id: task.department_id,
        catalog_state: task.catalog_state,
        action: 'ROTATE_IN',
        activates_agent: false,
      })
    }
  }

  const status = blocking.length ? 'BLOCKED' : rotationRequired.length ? 'ROTATION_REQUIRED' : 'PLAN_READY'
  const mission = {
    version: COMPANY_MISSION_VERSION,
    preparation_version: MISSION_PREPARATION_VERSION,
    charter_version: COMPANY_VERSION,
    request_id: request,
    prompt: String(prompt || '').trim() || DEFAULT_PROMPT,
    mode: 'PLAN_ONLY',
    status,
    blocking,
    rotation_required: rotationRequired,
    requires_gate: true,
    execution_authorized: false,
    authorization: {
      required_role: 'SUPER_ADMIN',
      // Nadie del sistema puede concederla: ni D1, ni D9, ni D14, ni la propia misión.
      decided_by: null,
      decided_at: null,
      mode: 'PENDING',
      // Etapa 15: la autorización de ejecución es POR TAREA y con vencimiento. No existe una
      // habilitación global permanente, y la decisión final es otro acto distinto.
      scope: 'PER_TASK',
      task_keys: tasks.filter(task => task.kind === 'AGENT_TASK').map(task => task.task_key),
      cannot_be_granted_by: tasks.filter(task => task.kind === 'AGENT_TASK').map(task => task.task_key),
    },
    human_gate: {
      task_key: 'SUPER_ADMIN',
      dispatchable: false,
      agent_key: null,
      department_id: null,
      reason: 'HUMAN_DECISION_ONLY',
    },
    preparation: {
      version: MISSION_PREPARATION_VERSION,
      census_declared: censusDeclared,
      knowledge_declared: knowledgeDeclared,
      operative: tasks.filter(task => task.availability === 'OPERATIVE').length,
      rotatable: rotationRequired.length,
      blocked: blocking.length,
      sequence: tasks.map(task => task.task_key),
      evidence_gate: 'VERIFIED_DEPENDENCIES',
      human_gate_dispatchable: false,
      all_departments_must_be_operative: false,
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
 * la compuerta humana, la ausencia de autoaprobación, el orden topológico y —desde la etapa
 * 15— la coherencia entre disponibilidad, bloqueos duros y estado del plan.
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
    if (task.dispatchable !== false) problems.push(`TASK_DISPATCHABLE_IN_PLAN:${task.task_key}`)
    if (task.kind === 'AGENT_TASK') {
      if (!task.profile) problems.push(`PROFILE_MISSING:${task.task_key}`)
      if (!Array.isArray(task.acceptance) || task.acceptance.length === 0) problems.push(`ACCEPTANCE_MISSING:${task.task_key}`)
      if (!task.agent_key) problems.push(`AGENT_KEY_MISSING:${task.task_key}`)
      if (!AVAILABILITIES.includes(task.availability)) problems.push(`AVAILABILITY_INVALID:${task.task_key}`)
      if (task.availability === 'OPERATIVE' && task.catalog_state !== 'OPERATIVE') problems.push(`AVAILABILITY_CONTRADICTS_CATALOG:${task.task_key}`)
      if (task.availability === 'ROTATABLE' && !ROTATABLE_STATES.includes(task.catalog_state)) problems.push(`ROTATABLE_NOT_IN_CATALOG:${task.task_key}`)
      if (task.availability === 'ROTATABLE' && task.rotation_required !== true) problems.push(`ROTATION_FLAG_MISSING:${task.task_key}`)
      if (task.availability !== 'ROTATABLE' && task.rotation_required === true) problems.push(`ROTATION_FLAG_UNEXPECTED:${task.task_key}`)
      if (task.availability === 'BLOCKED' && !mission.blocking?.some(entry => entry.task_key === task.task_key)) {
        problems.push(`BLOCK_NOT_DECLARED:${task.task_key}`)
      }
    }
    if (task.kind === 'HUMAN_GATE') {
      if (task.department_id !== null) problems.push('HUMAN_GATE_MUST_NOT_HAVE_DEPARTMENT')
      if (task.agent_key) problems.push('HUMAN_GATE_MUST_NOT_HAVE_AGENT')
      if (task.supervisor) problems.push('HUMAN_GATE_MUST_NOT_HAVE_SUPERVISOR')
      if (task.availability !== 'HUMAN') problems.push('HUMAN_GATE_AVAILABILITY')
    }
  }

  // Estado del plan coherente con lo que se declara bloqueado o pendiente de rotación.
  const blockedTasks = tasks.filter(task => task.kind === 'AGENT_TASK' && task.availability === 'BLOCKED').length
  const rotatableTasks = tasks.filter(task => task.kind === 'AGENT_TASK' && task.availability === 'ROTATABLE').length
  if (!MISSION_STATUSES.includes(mission.status)) problems.push(`STATUS_INVALID:${mission.status}`)
  if (!Array.isArray(mission.blocking)) problems.push('BLOCKING_NOT_ARRAY')
  if (!Array.isArray(mission.rotation_required)) problems.push('ROTATION_LIST_NOT_ARRAY')
  const blocking = Array.isArray(mission.blocking) ? mission.blocking : []
  const rotationList = Array.isArray(mission.rotation_required) ? mission.rotation_required : []
  if (blocking.length !== blockedTasks) problems.push(`BLOCKING_COUNT:${blocking.length}/${blockedTasks}`)
  if (rotationList.length !== rotatableTasks) problems.push(`ROTATION_COUNT:${rotationList.length}/${rotatableTasks}`)
  if (mission.status === 'BLOCKED' && blockedTasks === 0) problems.push('STATUS_BLOCKED_WITHOUT_BLOCK')
  if (mission.status === 'ROTATION_REQUIRED' && (blockedTasks > 0 || rotatableTasks === 0)) problems.push('STATUS_ROTATION_INCOHERENT')
  if (mission.status === 'PLAN_READY' && (blockedTasks > 0 || rotatableTasks > 0)) problems.push('STATUS_READY_WITH_PENDING')

  // La compuerta humana no es un trabajo: no se despacha, no tiene agente y no se autoriza.
  const gate = mission.human_gate ?? {}
  if (gate.dispatchable !== false) problems.push('HUMAN_GATE_DISPATCHABLE')
  if (gate.agent_key !== null) problems.push('HUMAN_GATE_AGENT')
  if (mission.preparation?.human_gate_dispatchable !== false) problems.push('HUMAN_GATE_PREPARATION')
  if (mission.preparation?.evidence_gate !== 'VERIFIED_DEPENDENCIES') problems.push('EVIDENCE_GATE_MISSING')
  if (mission.preparation?.all_departments_must_be_operative !== false) problems.push('PREPARATION_REQUIRES_ALL_OPERATIVE')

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

/**
 * Estado de preparación de la misión. `prepared` significa «lista para que una persona autorice
 * tarea por tarea», no «lista para ejecutar»: `executable` es siempre false en PLAN_ONLY.
 */
export function missionReadiness(mission) {
  const audit = auditCompanyMission(mission)
  const blocking = Array.isArray(mission?.blocking) ? mission.blocking : []
  const rotation = Array.isArray(mission?.rotation_required) ? mission.rotation_required : []
  const pendingHuman = (mission?.authorization?.mode ?? 'PENDING') !== 'APPROVED'
  const censusDeclared = mission?.preparation?.census_declared !== false
  const prepared = audit.ok && blocking.length === 0 && censusDeclared &&
    (mission?.status === 'PLAN_READY' || mission?.status === 'ROTATION_REQUIRED')
  return {
    ok: prepared,
    prepared,
    status: mission?.status ?? null,
    audit_ok: audit.ok,
    problems: audit.problems,
    blocking,
    rotation_required: rotation,
    awaiting_rotation: rotation.length > 0,
    awaiting_human_authorization: pendingHuman,
    census_declared: censusDeclared,
    executable: false,
    inference: 0,
    jobs_enqueued: 0,
  }
}
