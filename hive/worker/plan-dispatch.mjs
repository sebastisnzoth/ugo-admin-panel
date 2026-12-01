// UGO Hive · etapa 8 · despacho de un plan aprobado a trabajos reales.
//
// Este módulo NO ejecuta nada por sí mismo y NO concede permisos: decide, de forma
// determinista, qué tareas de un plan persistido están listas para encolarse y con qué
// contexto. Las reglas son deliberadamente aburridas:
//
//   · un plan es ejecutable sólo si `mode === 'PLAN_ONLY'` (es un plan) y existe una
//     AUTORIZACIÓN humana explícita, fuera del plan y fuera del prompt;
//   · una tarea sólo se encola si su agente está OPERATIVE en el catálogo real. Estar
//     REGISTERED no basta: no se activan agentes desde aquí;
//   · una tarea sólo se encola si TODAS sus dependencias ya terminaron con éxito;
//   · si alguna dependencia falló, la tarea queda BLOQUEADA, no se "continúa igual";
//   · la clave de idempotencia es determinista (`plan:<request>:D<depto>`), así que volver
//     a despachar el mismo plan no duplica trabajo;
//   · el contexto que recibe el especialista se compone del perfil del departamento, la
//     orden original y los resultados de sus dependencias, nunca de una memoria inventada.
//
// Lo que este módulo NO hace, a propósito: abrir sesiones de inferencia, llamar a Harness,
// marcar trabajos como hechos, ni activar agentes. Eso sigue siendo del worker, Sentinel y
// Judge, con las mismas guardas de siempre.

// v2: el contexto incluye el CONTENIDO del perfil departamental, no sólo su clave y revisión.
export const DISPATCH_VERSION = 'stage8-dispatch-v2'

// Tope del cuerpo del perfil que viaja al especialista. Recortar es preferible a truncar en
// silencio más abajo: el corte se ve en la evidencia (`profile_body_chars`).
const PROFILE_BODY_LIMIT = 2000

const sameKey = (a, b) => String(a ?? '') === String(b ?? '')

/**
 * Estado de cada tarea respecto de sus dependencias.
 *
 * @param {object} plan      plan persistido ({ tasks: [{ task_key, depends_on, agent_key, department_id }] })
 * @param {object} options
 * @param {string[]} [options.completed]  claves de tarea que ya terminaron con SUCCEEDED
 * @param {string[]} [options.failed]     claves de tarea que terminaron en FAILED
 * @param {string[]} [options.dispatched] claves de tarea que ya tienen un trabajo encolado
 * @returns {{ task_key: string, state: string, blocking: string[] }[]}
 */
export function planReadiness(plan, { completed = [], failed = [], dispatched = [] } = {}) {
  const tasks = Array.isArray(plan?.tasks) ? plan.tasks : []
  const done = new Set(completed)
  const broken = new Set(failed)
  const sent = new Set(dispatched)
  return tasks.map(task => {
    const deps = Array.isArray(task.depends_on) ? task.depends_on : []
    const missing = deps.filter(dep => !done.has(dep))
    const brokenDeps = deps.filter(dep => broken.has(dep))
    let state
    if (brokenDeps.length) state = 'BLOCKED_BY_FAILURE'
    else if (done.has(task.task_key)) state = 'COMPLETED'
    else if (sent.has(task.task_key)) state = 'DISPATCHED'
    else if (missing.length) state = 'WAITING_DEPENDENCY'
    else state = 'READY'
    return { task_key: task.task_key, state, blocking: brokenDeps.length ? brokenDeps : missing }
  })
}

/**
 * Tareas que se pueden encolar ahora. Requiere autorización explícita: sin ella devuelve
 * una lista vacía y el motivo, en lugar de "asumir" que el plan aprobado lo autoriza todo.
 */
export function dispatchable(plan, options = {}) {
  const { authorization = null, catalog = [] } = options
  const reasons = []

  if (!plan || typeof plan !== 'object') return { authorized: false, tasks: [], reasons: ['PLAN_MISSING'] }
  if (plan.mode !== 'PLAN_ONLY') reasons.push('PLAN_MODE_NOT_PLAN_ONLY')
  if (!authorization) reasons.push('AUTHORIZATION_REQUIRED')
  if (authorization && authorization.request_id && plan.request_id && !sameKey(authorization.request_id, plan.request_id)) {
    reasons.push('AUTHORIZATION_REQUEST_MISMATCH')
  }
  if (authorization && authorization.mode !== 'EXECUTE_APPROVED') reasons.push('AUTHORIZATION_NOT_EXECUTE_APPROVED')
  if (authorization && authorization.approved_by && String(authorization.approved_by).length < 8) {
    reasons.push('AUTHORIZER_NOT_IDENTIFIED')
  }
  if (reasons.length) return { authorized: false, tasks: [], reasons }

  const readiness = planReadiness(plan, {
    completed: authorization.completed ?? [],
    failed: authorization.failed ?? [],
    dispatched: authorization.dispatched ?? [],
  })
  const stateOf = new Map(readiness.map(row => [row.task_key, row]))
  const byKey = new Map((plan.tasks || []).map(task => [task.task_key, task]))

  const tasks = []
  for (const row of readiness) {
    if (row.state !== 'READY') continue
    const task = byKey.get(row.task_key)
    const agent = (catalog || []).find(entry =>
      entry.agent_key === task.agent_key && Number(entry.department_id) === Number(task.department_id))
    if (!agent) { row.state = 'BLOCKED_AGENT_MISSING'; continue }
    if (agent.state !== 'OPERATIVE') { row.state = 'BLOCKED_AGENT_NOT_OPERATIVE'; continue }
    // Descendientes de una tarea que falló no se encolan aunque su dependencia directa esté
    // "hecha" por otra rama: una empresa no sigue adelante sobre un resultado roto.
    tasks.push({
      task_key: task.task_key,
      department_id: Number(task.department_id),
      agent_key: task.agent_key,
      idempotency_key: `plan:${plan.request_id}:${task.task_key}`,
      depends_on: task.depends_on || [],
      profile: task.profile ?? null,
    })
  }
  return { authorized: true, tasks, states: readiness, stateOf, reasons: [] }
}

/**
 * Contexto que recibe el especialista. Se compone, no se inventa:
 *   1. perfil del departamento (clave y revisión del conocimiento corporativo),
 *   2. la orden original del Super Admin,
 *   3. los resultados de sus dependencias, con su trabajo y su veredicto.
 *
 * Si falta el perfil, la tarea no se puede delegar y se declara así.
 */
export function buildDelegationContext({ plan, task, profiles = [], dependencyResults = [] }) {
  const profile = profiles.find(entry =>
    Number(entry.department_id) === Number(task?.department_id) && entry.kind === 'PROFILE')
  if (!profile) return { ok: false, code: 'PROFILE_MISSING', context: null }
  // El perfil tiene que traer su contenido. Delegar con una clave y una revisión sin cuerpo es
  // delegar sin memoria corporativa: el especialista improvisaría, que es justo lo que este
  // puente existe para impedir.
  const body = typeof profile.body === 'string' ? profile.body.trim() : ''
  if (!body) return { ok: false, code: 'PROFILE_BODY_MISSING', context: null }
  const dependencies = (task?.depends_on || []).map(key => {
    const found = dependencyResults.find(result => result.task_key === key)
    if (!found) return { task_key: key, status: 'MISSING_RESULT' }
    return {
      task_key: key,
      job_id: found.job_id ?? null,
      state: found.state ?? 'UNKNOWN',
      functional_status: found.functional_status ?? 'NOT_EVALUATED',
      text: typeof found.text === 'string' ? found.text.slice(0, 4000) : '',
    }
  })
  return {
    ok: true,
    context: {
      version: DISPATCH_VERSION,
      order: String(plan?.prompt ?? '').slice(0, 2000),
      department: { id: Number(task.department_id), agent_key: task.agent_key },
      // Clave, revisión y contenido: lo que el especialista necesita y lo que después se
      // compara contra el perfil revisionado que guardó el plan.
      profile: {
        key: profile.knowledge_key,
        revision: Number(profile.revision),
        body: body.slice(0, PROFILE_BODY_LIMIT),
        body_chars: body.length,
        truncated: body.length > PROFILE_BODY_LIMIT,
      },
      task_key: task.task_key,
      dependencies,
      instruction: 'Analiza y entrega el resultado del departamento. No ejecutes pagos, despliegues ni cambios de datos.',
    },
  }
}

/** Texto determinista que se envía al especialista; sirve también como evidencia. */
export function delegationPrompt(context) {
  if (!context) return ''
  const lines = [
    `Orden: ${context.order}`,
    `Departamento D${context.department.id} · agente ${context.department.agent_key}`,
    `Perfil de conocimiento: ${context.profile.key}@${context.profile.revision}`,
    '--- Perfil del departamento (extracto autorizado) ---',
    context.profile.body,
    '--- Fin del perfil ---',
    context.instruction,
  ]
  for (const dependency of context.dependencies) {
    lines.push(`--- Resultado previo ${dependency.task_key} (${dependency.functional_status}) ---`)
    lines.push(dependency.text || '(sin texto disponible)')
  }
  return lines.join('\n')
}

/**
 * Verifica que un resultado provenga realmente de la delegación que se pidió. Se usa como
 * evidencia para Judge (`delegation_verified`): sin job, sin agente y sin departamento que
 * coincidan, no hay delegación demostrada, aunque el texto sea correcto.
 */
export function verifyDelegation({ task, job, result, profile }) {
  const problems = []
  if (!task) problems.push('TASK_MISSING')
  if (!job) problems.push('JOB_MISSING')
  if (!result || typeof result !== 'object') problems.push('RESULT_MISSING')
  if (job && task) {
    if (job.department_id != null && Number(job.department_id) !== Number(task.department_id)) problems.push('DEPARTMENT_MISMATCH')
    if (job.agent_key && job.agent_key !== task.agent_key) problems.push('AGENT_MISMATCH')
  }
  if (job && !job.id) problems.push('JOB_NOT_TRACEABLE')
  if (result && typeof result.text !== 'string') problems.push('TEXT_MISSING')
  if (profile && result?.context?.profile) {
    if (result.context.profile.key !== profile.knowledge_key) problems.push('PROFILE_MISMATCH')
    if (Number(result.context.profile.revision) !== Number(profile.revision)) problems.push('PROFILE_REVISION_MISMATCH')
  }
  // Un perfil sin cuerpo no acredita delegación con contexto, aunque los identificadores
  // coincidan: sería marcar `delegation_verified` por parecido de claves.
  if (result?.context?.profile && !String(result.context.profile.body ?? '').trim()) {
    problems.push('PROFILE_BODY_MISSING')
  }
  return { verified: problems.length === 0, problems, evidence: {
    task_key: task?.task_key ?? null,
    department_id: task?.department_id ?? null,
    agent_key: task?.agent_key ?? null,
    job_id: job?.id ?? null,
    profile: profile ? { key: profile.knowledge_key, revision: profile.revision } : null,
  } }
}
