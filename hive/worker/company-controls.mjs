// UGO Hive · controles de autonomía.
//
// Una empresa autónoma sin controles es una empresa que se autoaprueba. Estos diez controles
// son funciones puras sobre datos ya existentes: no consultan la base, no llaman a un modelo y
// no autorizan nada. Devuelven hallazgos con código y detalle para que la consola y el Judge
// puedan mostrar por qué algo está detenido.
//
// Cada control tiene un caso negativo en `tests/hive/company-controls.test.mjs`: un control que
// nunca falla no es un control, es un comentario.

import { topologicalOrder } from './department-plan.mjs'

export const CONTROL_VERSION = 'company-controls-v1'

export const CONTROLS = Object.freeze({
  CIRCULAR_DEPENDENCY: 'CIRCULAR_DEPENDENCY',
  DUPLICATE_TASK: 'DUPLICATE_TASK',
  DUPLICATE_ID: 'DUPLICATE_ID',
  SELF_APPROVAL: 'SELF_APPROVAL',
  UNAUTHORIZED_EXECUTION: 'UNAUTHORIZED_EXECUTION',
  RETRY_LIMIT: 'RETRY_LIMIT',
  EVIDENCE_LOSS: 'EVIDENCE_LOSS',
  IDENTITY_CONTRADICTION: 'IDENTITY_CONTRADICTION',
  BUDGET: 'BUDGET',
  INVENTED_RESULT: 'INVENTED_RESULT',
  UNAUTHORIZED_MODIFICATION: 'UNAUTHORIZED_MODIFICATION',
})

const TERMINAL = new Set(['SUCCEEDED', 'FAILED', 'CANCELLED'])
const STARTED = new Set(['DISPATCHED', 'LEASED', 'RUNNING', 'COMPLETED', 'SUCCEEDED', 'FAILED', 'CANCELLED'])

/** 1 · ¿Hay un ciclo? Un plan con ciclo no se ejecuta, se detiene. */
export function checkDependencies(tasks = []) {
  const findings = []
  const order = topologicalOrder(tasks)
  if (!order) findings.push({ code: CONTROLS.CIRCULAR_DEPENDENCY, detail: deltaCycle(tasks) })
  for (const task of tasks) {
    for (const dependency of task.depends_on ?? []) {
      if (dependency === task.task_key) findings.push({ code: CONTROLS.CIRCULAR_DEPENDENCY, detail: `self:${task.task_key}` })
    }
  }
  return { control: 'DEPENDENCIES', ok: findings.length === 0, findings, order }
}

function deltaCycle(tasks) {
  // Devuelve las claves implicadas para que el hallazgo sea accionable.
  const keys = tasks.filter(task => (task.depends_on ?? []).length > 0).map(task => task.task_key)
  return `cycle:${keys.slice(0, 6).join(',')}`
}

/** 2 · ¿Hay tareas duplicadas (misma clave, o mismo departamento+fase dos veces)? */
export function checkDuplicates(tasks = []) {
  const findings = []
  const byKey = new Map()
  for (const task of tasks) {
    byKey.set(task.task_key, (byKey.get(task.task_key) ?? 0) + 1)
  }
  for (const [key, count] of byKey) if (count > 1) findings.push({ code: CONTROLS.DUPLICATE_TASK, detail: `${key}x${count}` })
  const byIdentity = new Map()
  for (const task of tasks) {
    if (task.department_id === null || task.department_id === undefined) continue
    const identity = `${task.department_id}:${task.phase ?? task.task_key}`
    byIdentity.set(identity, (byIdentity.get(identity) ?? 0) + 1)
  }
  for (const [identity, count] of byIdentity) {
    if (count > 1) findings.push({ code: CONTROLS.DUPLICATE_TASK, detail: `department-phase:${identity}` })
  }
  const ids = new Map()
  for (const task of tasks) ids.set(task.task_id, (ids.get(task.task_id) ?? 0) + 1)
  for (const [id, count] of ids) {
    if (count > 1 || !id) findings.push({ code: CONTROLS.DUPLICATE_ID, detail: `${id}x${count}` })
  }
  return { control: 'DUPLICATES', ok: findings.length === 0, findings }
}

/** 3 · ¿Alguien se aprobó a sí mismo (o lo aprobó su propio departamento)? */
export function checkSelfApproval(tasks = [], authorization = null) {
  const findings = []
  for (const task of tasks) {
    const approvedBy = task.approved_by ?? task.authorized_by ?? null
    if (!approvedBy) continue
    if (approvedBy === task.agent_key) findings.push({ code: CONTROLS.SELF_APPROVAL, detail: `self:${task.task_key}` })
    if (approvedBy === task.supervisor && task.department_id === 1) {
      findings.push({ code: CONTROLS.SELF_APPROVAL, detail: `supervisor:${task.task_key}` })
    }
  }
  const decider = authorization?.decided_by ?? null
  if (decider) {
    const agentKeys = new Set(tasks.filter(task => task.kind === 'AGENT_TASK').map(task => task.agent_key))
    if (agentKeys.has(decider)) findings.push({ code: CONTROLS.SELF_APPROVAL, detail: `gate-decided-by-agent:${decider}` })
  }
  return { control: 'SELF_APPROVAL', ok: findings.length === 0, findings }
}

/**
 * 4 · ¿Se ejecutó algo sin autorización humana vigente?
 * La única autorización válida es `mode: APPROVED` con una persona declarada y sin revocar.
 */
export function checkExecution(tasks = [], authorization = null) {
  const findings = []
  const approved = authorization?.mode === 'APPROVED' && Boolean(String(authorization?.decided_by ?? '').trim()) &&
    !authorization?.revoked_at
  const started = tasks.filter(task => STARTED.has(String(task.status ?? '').toUpperCase()))
  if (started.length > 0 && !approved) {
    findings.push({ code: CONTROLS.UNAUTHORIZED_EXECUTION, detail: `started-without-approval:${started.map(task => task.task_key).join(',')}` })
  }
  if (authorization?.mode === 'REVOKED' && started.length > 0) {
    findings.push({ code: CONTROLS.UNAUTHORIZED_EXECUTION, detail: 'started-after-revocation' })
  }
  return { control: 'EXECUTION_AUTHORIZATION', ok: findings.length === 0, findings }
}

/** 5 · ¿Se reintentó más de lo permitido? Un reintento expresamente autorizado, uno solo. */
export function checkRetries(tasks = [], { maxAttempts = 1 } = {}) {
  const findings = []
  for (const task of tasks) {
    const attempts = Number(task.attempts ?? 0)
    const limit = Number(task.max_attempts ?? maxAttempts)
    if (!Number.isFinite(attempts) || attempts < 0) findings.push({ code: CONTROLS.RETRY_LIMIT, detail: `attempts-invalid:${task.task_key}` })
    else if (attempts > limit) findings.push({ code: CONTROLS.RETRY_LIMIT, detail: `${task.task_key}:${attempts}>${limit}` })
    // Reintentar una tarea ya terminada no es un reintento: es reescribir historia.
    if (TERMINAL.has(String(task.status ?? '').toUpperCase()) && attempts > 1) {
      findings.push({ code: CONTROLS.RETRY_LIMIT, detail: `retry-after-terminal:${task.task_key}` })
    }
  }
  return { control: 'RETRIES', ok: findings.length === 0, findings }
}

/**
 * 6 · ¿Se perdió evidencia? Se comparan referencias y huellas contra la línea base.
 * Una evidencia que desaparece o cambia de contenido es una pérdida, no una actualización.
 */
export function checkEvidence(baseline = [], current = []) {
  const findings = []
  const byRef = new Map(current.map(item => [item.ref, item]))
  for (const item of baseline) {
    const now = byRef.get(item.ref)
    if (!now) findings.push({ code: CONTROLS.EVIDENCE_LOSS, detail: `missing:${item.ref}` })
    else if (item.hash && now.hash && item.hash !== now.hash) {
      findings.push({ code: CONTROLS.EVIDENCE_LOSS, detail: `mutated:${item.ref}` })
    }
  }
  for (const item of current) {
    if (!item.ref) findings.push({ code: CONTROLS.EVIDENCE_LOSS, detail: 'ref-empty' })
  }
  return { control: 'EVIDENCE_INTEGRITY', ok: findings.length === 0, findings }
}

/**
 * 7 · ¿La identidad contradice lo declarado? Se aceptan los estados del verificador de la
 * etapa 9: VERIFIED / NOT_EVIDENCED / MISMATCH / NOT_APPLICABLE. Declarar verificado lo que el
 * verificador no acreditó es una contradicción, no una opinión.
 */
export function checkIdentity(identities = []) {
  const findings = []
  for (const item of identities) {
    const status = String(item.identity_status ?? 'NOT_APPLICABLE')
    if (!['VERIFIED', 'NOT_EVIDENCED', 'MISMATCH', 'NOT_APPLICABLE'].includes(status)) {
      findings.push({ code: CONTROLS.IDENTITY_CONTRADICTION, detail: `unknown-status:${item.task_key}:${status}` })
      continue
    }
    if (item.claimed_verified === true && status !== 'VERIFIED') {
      findings.push({ code: CONTROLS.IDENTITY_CONTRADICTION, detail: `claimed-verified:${item.task_key}:${status}` })
    }
    // Un MISMATCH nunca se degrada a "sin evidencia": es evidencia contradictoria.
    if (status === 'MISMATCH' && item.accepted === true) {
      findings.push({ code: CONTROLS.IDENTITY_CONTRADICTION, detail: `accepted-mismatch:${item.task_key}` })
    }
  }
  return { control: 'IDENTITY', ok: findings.length === 0, findings }
}

/**
 * 8 · ¿Se respetó el presupuesto? Coste desconocido no es coste cero; y un límite declarado
 * nunca se amplía desde aquí (eso requiere autorización humana explícita).
 */
export function checkBudget({ limit = null, spent = null, currency = 'USD' } = {}) {
  const findings = []
  const hasLimit = Number.isFinite(limit) && limit >= 0
  const hasSpent = Number.isFinite(spent) && spent >= 0
  // Sin límite NI gasto declarados no hay nada que comparar: el estado es UNKNOWN y se declara
  // como tal. Declarar desconocido no es infringir; inventar un cero sí.
  if (!hasLimit && !hasSpent) return { control: 'BUDGET', ok: true, state: 'UNKNOWN', findings }
  if (hasLimit && hasSpent && spent > limit) findings.push({ code: CONTROLS.BUDGET, detail: `exceeded:${spent}>${limit}${currency}` })
  // Con límite pero sin medición no se puede afirmar cumplimiento.
  if (hasLimit && !hasSpent) findings.push({ code: CONTROLS.BUDGET, detail: 'spend-unknown' })
  // Gasto sin límite declarado es actividad fuera de política.
  if (!hasLimit && hasSpent) findings.push({ code: CONTROLS.BUDGET, detail: 'limit-unknown' })
  return { control: 'BUDGET', ok: findings.length === 0, state: hasLimit && hasSpent ? 'KNOWN' : 'PARTIAL', findings }
}

/**
 * 9 · ¿Hay resultados inventados? Toda afirmación de un resultado tiene que apuntar a una
 * evidencia existente. Un texto plausible sin referencia no es un resultado.
 */
export function checkInventedResults(claims = [], evidence = []) {
  const findings = []
  const refs = new Set(evidence.map(item => item.ref))
  for (const claim of claims) {
    if (!claim?.task_key) { findings.push({ code: CONTROLS.INVENTED_RESULT, detail: 'claim-without-task' }); continue }
    const cited = Array.isArray(claim.evidence_refs) ? claim.evidence_refs.filter(Boolean) : []
    if (cited.length === 0) findings.push({ code: CONTROLS.INVENTED_RESULT, detail: `no-evidence:${claim.task_key}` })
    for (const ref of cited) {
      if (!refs.has(ref)) findings.push({ code: CONTROLS.INVENTED_RESULT, detail: `dangling-evidence:${claim.task_key}:${ref}` })
    }
    if (claim.status === 'SUCCEEDED' && cited.length === 0) {
      findings.push({ code: CONTROLS.INVENTED_RESULT, detail: `succeeded-without-evidence:${claim.task_key}` })
    }
  }
  return { control: 'INVENTED_RESULTS', ok: findings.length === 0, findings }
}

/**
 * 10 · ¿Se modificó el plan sin autorización? Un plan autorizado es inmutable hasta que se
 * revoca; después de revocado tampoco se edita, se reemplaza por otro con nueva solicitud.
 */
export function checkModifications(baseline = null, current = null, authorization = null) {
  const findings = []
  if (!baseline || !current) return { control: 'PLAN_INTEGRITY', ok: true, findings }
  const baselineHash = fingerprint(baseline)
  const currentHash = fingerprint(current)
  if (baselineHash === currentHash) return { control: 'PLAN_INTEGRITY', ok: true, findings }
  const approved = authorization?.mode === 'APPROVED' && !authorization?.revoked_at
  if (approved) findings.push({ code: CONTROLS.UNAUTHORIZED_MODIFICATION, detail: `approved-plan-changed:${baselineHash.slice(0, 8)}->${currentHash.slice(0, 8)}` })
  else findings.push({ code: CONTROLS.UNAUTHORIZED_MODIFICATION, detail: `plan-changed-without-approval` })
  return { control: 'PLAN_INTEGRITY', ok: findings.length === 0, findings }
}

/** Huella estable del plan: sólo lo que no puede cambiar sin cambiar el plan. */
export function fingerprint(mission) {
  const tasks = Array.isArray(mission?.tasks) ? mission.tasks : []
  const canonical = JSON.stringify(tasks.map(task => [
    task.task_key, task.task_id, task.department_id, task.agent_key,
    [...(task.depends_on ?? [])].sort(), task.evidence_ref, task.profile?.key ?? null, task.profile?.revision ?? null,
  ]))
  let hash = 2166136261
  for (let index = 0; index < canonical.length; index += 1) {
    hash ^= canonical.charCodeAt(index)
    hash = Math.imul(hash, 16777619) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

/**
 * Ejecuta los diez controles. `ok` significa "ningún hallazgo"; no significa "autorizado".
 * La autorización es una decisión humana y vive en otro lugar.
 */
export function runControls({
  mission = null,
  tasks = [],
  authorization = null,
  baseline = null,
  evidenceBaseline = [],
  evidence = [],
  identities = [],
  claims = [],
  budget = {},
  maxAttempts = 1,
} = {}) {
  const effectiveTasks = tasks.length ? tasks : (mission?.tasks ?? [])
  const effectiveAuthorization = authorization ?? mission?.authorization ?? null
  const checks = [
    checkDependencies(effectiveTasks),
    checkDuplicates(effectiveTasks),
    checkSelfApproval(effectiveTasks, effectiveAuthorization),
    checkExecution(effectiveTasks, effectiveAuthorization),
    checkRetries(effectiveTasks, { maxAttempts }),
    checkEvidence(evidenceBaseline, evidence),
    checkIdentity(identities),
    checkBudget(budget),
    checkInventedResults(claims, evidence),
    checkModifications(baseline, mission, effectiveAuthorization),
  ]
  const findings = checks.flatMap(check => check.findings)
  return {
    version: CONTROL_VERSION,
    ok: findings.length === 0,
    checks: checks.map(check => ({ control: check.control, ok: check.ok, findings: check.findings })),
    findings,
    // Nunca se concede permiso desde un control: sólo se detecta.
    grants_authorization: false,
  }
}
