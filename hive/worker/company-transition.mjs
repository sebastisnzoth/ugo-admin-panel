// UGO Hive · transiciones de la misión de empresa (etapa 15, paso 1).
//
// La cadena D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL → SUPER_ADMIN (persona) tiene seis actos
// distintos que en las etapas anteriores se confundían: planificar, autorizar, despachar,
// ejecutar, revocar y rotar. Este módulo los separa en una máquina de estados explícita y
// calcula en qué fase está una misión con los datos REALES (autorizaciones por tarea, trabajos,
// evidencia verificada, hallazgos, recuperaciones y decisión final).
//
// Reglas que la máquina no permite:
//   · despachar sin autorización vigente de esa tarea;
//   · despachar una tarea cuyas dependencias no tengan evidencia VERIFICADA;
//   · despachar la compuerta humana como trabajo de IA;
//   · aprobar el resultado sin evidencia verificada y sin la autorización que respaldó cada
//     despacho;
//   · saltar de fase: `canTransition` sólo admite las aristas declaradas.
//
// Es cálculo puro: no consulta la base, no activa agentes, no encola y no consume inferencia.

import {
  AUTHORIZATION_VERSION, TASK_KEYS, HISTORY_ORDER, activeAuthorization, effectiveMode,
} from './company-authorization.mjs'

export { TASK_KEYS }

export const TRANSITION_VERSION = 'company-transition-v1'

/** Fases de la misión. `AWAITING_FINAL_DECISION` es la única puerta hacia APPROVED/REJECTED. */
export const PHASES = Object.freeze({
  INVALID: 'INVALID',
  BLOCKED: 'BLOCKED',
  PREPARED: 'PREPARED',
  PARTIALLY_AUTHORIZED: 'PARTIALLY_AUTHORIZED',
  IN_PROGRESS: 'IN_PROGRESS',
  RECOVERING: 'RECOVERING',
  AWAITING_FINAL_DECISION: 'AWAITING_FINAL_DECISION',
  APPROVED: 'APPROVED',
  REJECTED: 'REJECTED',
  REVOKED: 'REVOKED',
})

export const TRANSITION_CODES = Object.freeze({
  OK: 'OK',
  PHASE_UNKNOWN: 'PHASE_UNKNOWN',
  TRANSITION_NOT_ALLOWED: 'TRANSITION_NOT_ALLOWED',
  TERMINAL_PHASE: 'TERMINAL_PHASE',
  SEQUENCE_VIOLATION: 'SEQUENCE_VIOLATION',
  HUMAN_GATE_NOT_DISPATCHABLE: 'HUMAN_GATE_NOT_DISPATCHABLE',
  DISPATCH_WITHOUT_AUTHORIZATION: 'DISPATCH_WITHOUT_AUTHORIZATION',
  DEPENDENCY_NOT_VERIFIED: 'DEPENDENCY_NOT_VERIFIED',
  EVIDENCE_NOT_VERIFIED: 'EVIDENCE_NOT_VERIFIED',
  DECISION_WITHOUT_EVIDENCE: 'DECISION_WITHOUT_EVIDENCE',
  RECOVERY_LIMIT: 'RECOVERY_LIMIT',
  AGENT_ROTATION_INVALID: 'AGENT_ROTATION_INVALID',
})

/** Acciones de operador admitidas, con la fase desde la que se pueden pedir. */
export const ACTIONS = Object.freeze({
  AUTHORIZE_TASK: 'AUTHORIZE_TASK',
  REVOKE_TASK_AUTHORIZATION: 'REVOKE_TASK_AUTHORIZATION',
  ROTATE_SLOT: 'ROTATE_SLOT',
  DISPATCH_TASK: 'DISPATCH_TASK',
  RECORD_EVIDENCE: 'RECORD_EVIDENCE',
  RECOVER_TASK: 'RECOVER_TASK',
  RECORD_FINAL_DECISION: 'RECORD_FINAL_DECISION',
})

const TERMINAL = new Set([PHASES.APPROVED, PHASES.REJECTED])

/**
 * Aristas permitidas. `actors` dice quién puede provocarlas: `OPERATOR` es una persona,
 * `SYSTEM` es el resultado de un trabajo real (el worker cerrando un lease), `JUDGE` es una
 * evaluación. Ninguna arista la provoca un agente de la cadena por sí mismo.
 */
export const TRANSITIONS = Object.freeze({
  [PHASES.INVALID]: {},
  [PHASES.BLOCKED]: {
    [PHASES.PREPARED]: { actions: ['FIX_BLOCKERS', 'ROTATE_SLOT'], actors: ['OPERATOR'] },
    [PHASES.INVALID]: { actions: [], actors: ['OPERATOR'] },
  },
  [PHASES.PREPARED]: {
    [PHASES.PARTIALLY_AUTHORIZED]: { actions: [ACTIONS.AUTHORIZE_TASK], actors: ['OPERATOR'] },
    [PHASES.BLOCKED]: { actions: [], actors: ['OPERATOR'] },
    [PHASES.REVOKED]: { actions: [], actors: ['OPERATOR'] },
    [PHASES.IN_PROGRESS]: { actions: [ACTIONS.DISPATCH_TASK], actors: ['OPERATOR'] },
  },
  [PHASES.PARTIALLY_AUTHORIZED]: {
    [PHASES.PARTIALLY_AUTHORIZED]: { actions: [ACTIONS.AUTHORIZE_TASK, ACTIONS.REVOKE_TASK_AUTHORIZATION, ACTIONS.ROTATE_SLOT], actors: ['OPERATOR'] },
    [PHASES.PREPARED]: { actions: [ACTIONS.REVOKE_TASK_AUTHORIZATION], actors: ['OPERATOR'] },
    [PHASES.IN_PROGRESS]: { actions: [ACTIONS.DISPATCH_TASK], actors: ['OPERATOR'] },
    [PHASES.BLOCKED]: { actions: [], actors: ['OPERATOR'] },
    [PHASES.REVOKED]: { actions: [], actors: ['OPERATOR'] },
  },
  [PHASES.IN_PROGRESS]: {
    [PHASES.IN_PROGRESS]: { actions: [ACTIONS.AUTHORIZE_TASK, ACTIONS.REVOKE_TASK_AUTHORIZATION, ACTIONS.ROTATE_SLOT, ACTIONS.DISPATCH_TASK, ACTIONS.RECORD_EVIDENCE], actors: ['OPERATOR', 'SYSTEM'] },
    [PHASES.RECOVERING]: { actions: [ACTIONS.RECOVER_TASK], actors: ['OPERATOR'] },
    [PHASES.AWAITING_FINAL_DECISION]: { actions: [ACTIONS.RECORD_EVIDENCE], actors: ['SYSTEM', 'JUDGE'] },
    [PHASES.BLOCKED]: { actions: [], actors: ['OPERATOR'] },
  },
  [PHASES.RECOVERING]: {
    [PHASES.IN_PROGRESS]: { actions: [ACTIONS.RECOVER_TASK], actors: ['OPERATOR'] },
    [PHASES.BLOCKED]: { actions: [], actors: ['OPERATOR'] },
    [PHASES.REVOKED]: { actions: [], actors: ['OPERATOR'] },
  },
  [PHASES.AWAITING_FINAL_DECISION]: {
    [PHASES.APPROVED]: { actions: [ACTIONS.RECORD_FINAL_DECISION], actors: ['OPERATOR'] },
    [PHASES.REJECTED]: { actions: [ACTIONS.RECORD_FINAL_DECISION], actors: ['OPERATOR'] },
    [PHASES.BLOCKED]: { actions: [], actors: ['OPERATOR'] },
    [PHASES.RECOVERING]: { actions: [ACTIONS.RECOVER_TASK], actors: ['OPERATOR'] },
  },
  [PHASES.APPROVED]: {},
  [PHASES.REJECTED]: {},
  [PHASES.REVOKED]: {
    [PHASES.PREPARED]: { actions: [ACTIONS.AUTHORIZE_TASK], actors: ['OPERATOR'] },
  },
})

/** ¿Es legal esta arista? Devuelve el código, no un booleano suelto. */
export function canTransition(from, to) {
  if (!Object.hasOwn(TRANSITIONS, from)) return { version: TRANSITION_VERSION, ok: false, code: TRANSITION_CODES.PHASE_UNKNOWN, from }
  if (TERMINAL.has(from)) return { version: TRANSITION_VERSION, ok: false, code: TRANSITION_CODES.TERMINAL_PHASE, from, to }
  const allowed = TRANSITIONS[from]
  if (!Object.hasOwn(allowed, to)) return { version: TRANSITION_VERSION, ok: false, code: TRANSITION_CODES.TRANSITION_NOT_ALLOWED, from, to }
  return { version: TRANSITION_VERSION, ok: true, code: TRANSITION_CODES.OK, from, to, actions: allowed[to].actions, actors: allowed[to].actors }
}

/** Acciones que un operador puede pedir en una fase. Vacío en APPROVED/REJECTED. */
export function nextActions(phase) {
  if (!Object.hasOwn(TRANSITIONS, phase)) return { version: TRANSITION_VERSION, phase, actions: [], terminal: false, known: false }
  const actions = new Set()
  for (const target of Object.values(TRANSITIONS[phase])) for (const action of target.actions) actions.add(action)
  return { version: TRANSITION_VERSION, phase, actions: [...actions], terminal: TERMINAL.has(phase), known: true }
}

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => (typeof value === 'string' ? value.trim() : '')
const jobOf = (jobs, key) => (Array.isArray(jobs) ? jobs.find(job => isObject(job) && job.task_key === key) : jobs?.[key]) ?? null
const jobState = (jobs, key) => text(jobOf(jobs, key)?.state).toUpperCase()

/**
 * Fase real de la misión, derivada de datos reales. El orden de las reglas importa: la decisión
 * final primero (es terminal), después el bloqueo duro, después la evidencia completa.
 */
export function deriveMissionPhase({
  mission, authorizations = [], evidence = {}, jobs = [], decision = null, recoveries = [], now = Date.now(),
} = {}) {
  const reasons = []
  if (!isObject(mission) || mission.mode !== 'PLAN_ONLY' || mission.execution_authorized !== false) {
    return { version: TRANSITION_VERSION, phase: PHASES.INVALID, reasons: ['MISSION_INVALID'], terminal: false }
  }
  const finalDecision = text(decision).toUpperCase()
  if (finalDecision === 'APPROVED' || finalDecision === 'REJECTED') {
    return { version: TRANSITION_VERSION, phase: finalDecision, reasons: [`FINAL_DECISION:${finalDecision}`], terminal: true }
  }
  if ((mission.blocking ?? []).length > 0 || mission.status === 'BLOCKED') {
    return { version: TRANSITION_VERSION, phase: PHASES.BLOCKED, reasons: ['HARD_BLOCK'], terminal: false }
  }

  const verified = TASK_KEYS.filter(key => evidence?.[key] === 'VERIFIED')
  if (verified.length === TASK_KEYS.length) {
    return { version: TRANSITION_VERSION, phase: PHASES.AWAITING_FINAL_DECISION, reasons: ['EVIDENCE_COMPLETE'], terminal: false }
  }

  const running = TASK_KEYS.filter(key => ['QUEUED', 'LEASED', 'RUNNING', 'DISPATCHED'].includes(jobState(jobs, key)))
  const failed = TASK_KEYS.filter(key => ['FAILED', 'CANCELLED', 'TIMED_OUT'].includes(jobState(jobs, key)))
  const resumed = new Set((Array.isArray(recoveries) ? recoveries : [])
    .filter(entry => isObject(entry) && entry.action === 'RESUMED')
    .map(entry => entry.task_key))
  if (failed.some(key => !resumed.has(key))) {
    return { version: TRANSITION_VERSION, phase: PHASES.RECOVERING, reasons: failed.filter(key => !resumed.has(key)).map(key => `RECOVERY_PENDING:${key}`), terminal: false }
  }
  if (running.length > 0) {
    return { version: TRANSITION_VERSION, phase: PHASES.IN_PROGRESS, reasons: running.map(key => `RUNNING:${key}`), terminal: false }
  }

  const granted = TASK_KEYS.filter(key => activeAuthorization(authorizations, key, now) !== null)
  const consumed = TASK_KEYS.filter(key => (Array.isArray(authorizations) ? authorizations : [])
    .some(entry => isObject(entry) && entry.task_key === key && effectiveMode(entry, now) === 'CONSUMED'))
  if (granted.length > 0) {
    return { version: TRANSITION_VERSION, phase: PHASES.PARTIALLY_AUTHORIZED, reasons: granted.map(key => `AUTHORIZED_NOT_DISPATCHED:${key}`), terminal: false }
  }
  if (consumed.length > 0 && consumed.length < TASK_KEYS.length) {
    return { version: TRANSITION_VERSION, phase: PHASES.IN_PROGRESS, reasons: consumed.map(key => `DISPATCHED:${key}`), terminal: false }
  }
  const revoked = (Array.isArray(authorizations) ? authorizations : [])
    .filter(entry => isObject(entry) && effectiveMode(entry, now) === 'REVOKED')
  if (consumed.length === 0 && revoked.length > 0) {
    return { version: TRANSITION_VERSION, phase: PHASES.REVOKED, reasons: ['ALL_AUTHORIZATIONS_REVOKED'], terminal: false }
  }
  reasons.push(mission.status === 'ROTATION_REQUIRED' ? 'ROTATION_REQUIRED' : 'READY_FOR_AUTHORIZATION')
  return { version: TRANSITION_VERSION, phase: PHASES.PREPARED, reasons, terminal: false }
}

/**
 * Estado de la secuencia obligatoria. Cada paso sólo avanza cuando sus dependencias tienen
 * evidencia VERIFICADA; el orden no se puede invertir porque las dependencias lo impiden.
 */
export function sequenceState({ mission, evidence = {}, authorizations = [], jobs = [], now = Date.now() } = {}) {
  const tasks = (mission?.tasks ?? []).filter(task => isObject(task))
  const states = tasks.map(task => {
    const key = task.task_key
    if (task.kind === 'HUMAN_GATE') {
      return { task_key: key, kind: 'HUMAN_GATE', gate: 'HUMAN', dispatchable: false, reason: 'HUMAN_DECISION_ONLY' }
    }
    const deps = (task.depends_on ?? []).filter(dep => evidence?.[dep] !== 'VERIFIED')
    const active = activeAuthorization(authorizations, key, now)
    const state = jobState(jobs, key)
    let gate = 'WAITING_DEPENDENCY'
    if (evidence?.[key] === 'VERIFIED') gate = 'EVIDENCE_VERIFIED'
    else if (deps.length > 0) gate = 'WAITING_DEPENDENCY'
    else if (['QUEUED', 'LEASED', 'RUNNING', 'DISPATCHED'].includes(state)) gate = 'DISPATCHED'
    else if (active) gate = 'READY_TO_DISPATCH'
    else gate = 'WAITING_AUTHORIZATION'
    return {
      task_key: key, kind: 'AGENT_TASK', gate, dispatchable: gate === 'READY_TO_DISPATCH',
      pending_dependencies: deps, authorization_id: active?.authorization_id ?? null, job_state: state || null,
    }
  })
  const nextTask = states.find(entry => entry.kind === 'AGENT_TASK' && entry.gate !== 'EVIDENCE_VERIFIED') ?? null
  return {
    version: TRANSITION_VERSION,
    states,
    next_task_key: nextTask?.task_key ?? null,
    next_gate_action: nextTask ? nextTask.gate : 'AWAITING_FINAL_DECISION',
    sequence: states.map(entry => entry.task_key),
    sequence_preserved: JSON.stringify(states.map(entry => entry.task_key)) === JSON.stringify(['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN']),
    inference: 0,
    jobs_enqueued: 0,
  }
}

/**
 * Valida una acción de operador contra la fase y los datos. Devuelve `ok` con el efecto
 * declarado (nunca ejecutado) y los códigos de lo que falta.
 */
export function requestAction({
  action, mission, authorizations = [], evidence = {}, jobs = [], findings = [], decision = null, recoveries = [], taskKey = null, now = Date.now(),
} = {}) {
  const fail = (code, extra = {}) => ({ version: TRANSITION_VERSION, ok: false, code, action, effect: 'NONE', executes: false, ...extra })
  const current = deriveMissionPhase({ mission, authorizations, evidence, jobs, decision, recoveries, now })
  const phase = current.phase
  if (TERMINAL.has(phase)) return fail(TRANSITION_CODES.TERMINAL_PHASE, { phase })

  const targetOf = {
    [ACTIONS.AUTHORIZE_TASK]: [PHASES.PARTIALLY_AUTHORIZED],
    [ACTIONS.REVOKE_TASK_AUTHORIZATION]: [PHASES.PREPARED, PHASES.REVOKED, PHASES.PARTIALLY_AUTHORIZED],
    [ACTIONS.ROTATE_SLOT]: [PHASES.PREPARED, PHASES.PARTIALLY_AUTHORIZED, PHASES.IN_PROGRESS],
    [ACTIONS.DISPATCH_TASK]: [PHASES.IN_PROGRESS],
    [ACTIONS.RECORD_EVIDENCE]: [PHASES.IN_PROGRESS, PHASES.AWAITING_FINAL_DECISION],
    [ACTIONS.RECOVER_TASK]: [PHASES.IN_PROGRESS, PHASES.BLOCKED],
    [ACTIONS.RECORD_FINAL_DECISION]: [PHASES.APPROVED, PHASES.REJECTED],
  }
  if (!Object.hasOwn(targetOf, action)) return fail(TRANSITION_CODES.TRANSITION_NOT_ALLOWED, { phase })
  const targets = targetOf[action]
  const legal = targets.some(target => canTransition(phase, target).ok) ||
    (phase === PHASES.PREPARED && action === ACTIONS.DISPATCH_TASK) ||
    (phase === PHASES.IN_PROGRESS && action === ACTIONS.AUTHORIZE_TASK && canTransition(phase, PHASES.IN_PROGRESS).ok)
  if (!legal) return fail(TRANSITION_CODES.TRANSITION_NOT_ALLOWED, { phase, targets })

  const task = (mission?.tasks ?? []).find(entry => entry?.task_key === taskKey) ?? null
  if ([ACTIONS.AUTHORIZE_TASK, ACTIONS.DISPATCH_TASK, ACTIONS.RECORD_EVIDENCE, ACTIONS.RECOVER_TASK, ACTIONS.ROTATE_SLOT].includes(action)) {
    if (!task) return fail(TRANSITION_CODES.SEQUENCE_VIOLATION, { phase, task_key: taskKey })
    if (task.kind === 'HUMAN_GATE' || taskKey === 'SUPER_ADMIN') {
      return fail(TRANSITION_CODES.HUMAN_GATE_NOT_DISPATCHABLE, { phase, task_key: taskKey })
    }
  }
  if (action === ACTIONS.DISPATCH_TASK) {
    const active = activeAuthorization(authorizations, taskKey, now)
    if (!active) return fail(TRANSITION_CODES.DISPATCH_WITHOUT_AUTHORIZATION, { phase, task_key: taskKey })
    const pending = (task.depends_on ?? []).filter(dep => evidence?.[dep] !== 'VERIFIED')
    if (pending.length > 0) return fail(TRANSITION_CODES.DEPENDENCY_NOT_VERIFIED, { phase, task_key: taskKey, pending })
  }
  if (action === ACTIONS.RECORD_FINAL_DECISION) {
    const missing = TASK_KEYS.filter(key => evidence?.[key] !== 'VERIFIED')
    if (missing.length > 0) return fail(TRANSITION_CODES.DECISION_WITHOUT_EVIDENCE, { phase, missing })
  }
  if (action === ACTIONS.ROTATE_SLOT && !['REGISTERED', 'CONNECTED', 'OPERATIVE'].includes(text(task?.catalog_state).toUpperCase())) {
    return fail(TRANSITION_CODES.AGENT_ROTATION_INVALID, { phase, task_key: taskKey, catalog_state: task?.catalog_state ?? null })
  }

  const effect = {
    [ACTIONS.AUTHORIZE_TASK]: 'AUTHORIZATION_GRANTED_PER_TASK',
    [ACTIONS.REVOKE_TASK_AUTHORIZATION]: 'AUTHORIZATION_REVOKED_PER_TASK',
    [ACTIONS.ROTATE_SLOT]: 'ROTATION_REQUESTED_NO_ACTIVATION',
    [ACTIONS.DISPATCH_TASK]: 'JOB_WOULD_BE_ENQUEUED',
    [ACTIONS.RECORD_EVIDENCE]: 'EVIDENCE_FROM_REAL_JOB',
    [ACTIONS.RECOVER_TASK]: 'RECOVERY_LOGGED_ONE_RETRY',
    [ACTIONS.RECORD_FINAL_DECISION]: 'HUMAN_DECISION_RECORDED',
  }[action]
  return {
    version: TRANSITION_VERSION, ok: true, code: TRANSITION_CODES.OK, action, phase,
    task_key: taskKey, effect,
    // Ninguna acción de esta máquina ejecuta: despachar sólo puede encolar cuando la base, el
    // interruptor y la autorización por tarea lo permitan (y aquí no se llama a la base).
    executes: false, activates_agent: false, inference: 0,
  }
}

/** Versión de contrato, para que la consola y la base no se desincronicen en silencio. */
export const TRANSITION_CONTRACT = Object.freeze({
  version: TRANSITION_VERSION,
  authorization_version: AUTHORIZATION_VERSION,
  phases: Object.keys(PHASES),
  actions: Object.keys(ACTIONS),
  human_gate: 'SUPER_ADMIN',
  sequence: ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'],
  history_order: HISTORY_ORDER,
})
