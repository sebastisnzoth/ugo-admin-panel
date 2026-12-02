// UGO Hive · etapa 8 · puente entre un trabajo despachado y el runtime real.
//
// El worker tomaba `job.prompt` y lo mandaba al proveedor tal cual. Para un trabajo nacido de
// un plan eso es insuficiente y peligroso: el especialista recibiría la orden sin el perfil
// del departamento, sin los resultados de sus dependencias y sin saber de qué tarea se trata;
// y al terminar no quedaría evidencia de que hubo delegación de verdad.
//
// Este módulo construye, de forma determinista y sin red:
//   · el prompt de delegación (orden + perfil + dependencias + instrucción),
//   · el contexto que se guarda como evidencia,
//   · y la verificación posterior (¿coinciden tarea, agente, departamento y perfil?).
//
// Lo que NO hace: hablar con Harness, abrir sesiones, conceder permisos ni activar agentes.
// El transporte lo pone el runtime local (team-adapter.mjs / harness-provider.mjs) a través
// del adaptador de proveedor ya existente; aquí sólo se decide QUÉ se delega y cómo se
// comprueba. Así el mismo código sirve en TEST, en el worker y en las pruebas.

import { buildDelegationContext, delegationPrompt, verifyDelegation, DISPATCH_VERSION } from './plan-dispatch.mjs'

export const PLAN_JOB_PREFIX = 'plan:'

/**
 * Un trabajo pertenece a un plan cuando su clave de idempotencia es `plan:<request>:<tarea>`,
 * que es exactamente lo que produce `dispatchable()`. El formato es el contrato: si alguien
 * cambia uno, la otra parte deja de reconocerlo.
 */
export function parsePlanJobKey(idempotencyKey) {
  const key = String(idempotencyKey ?? '')
  if (!key.startsWith(PLAN_JOB_PREFIX)) return null
  const rest = key.slice(PLAN_JOB_PREFIX.length)
  const separator = rest.lastIndexOf(':')
  if (separator <= 0) return null
  const requestId = rest.slice(0, separator)
  const taskKey = rest.slice(separator + 1)
  // El request_id es un uuid; una clave malformada no se interpreta "lo mejor posible".
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) return null
  if (!/^[A-Za-z0-9._-]{1,40}$/.test(taskKey)) return null
  return { request_id: requestId, task_key: taskKey }
}

/**
 * Decide cómo se ejecuta un trabajo.
 *
 * @param {object} input
 * @param {object} input.job        trabajo reservado ({ id, prompt, agent_key, department_id, idempotency_key })
 * @param {object|null} [input.plan] plan persistido del request (null si no es trabajo de plan)
 * @param {object[]} [input.profiles] perfiles de conocimiento del departamento
 * @param {object[]} [input.dependencyResults] resultados de las dependencias
 * @returns {{kind: 'PLAIN'|'DELEGATED'|'REFUSED', prompt: string, context: object|null, evidence: object, code?: string}}
 */
export function planExecution({ job, plan = null, profiles = [], dependencyResults = [] }) {
  const parsed = parsePlanJobKey(job?.idempotency_key)
  if (!parsed) {
    // Trabajo genérico: se comporta como siempre. No se inventa delegación ni contexto.
    return {
      kind: 'PLAIN',
      prompt: String(job?.prompt ?? ''),
      context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: null },
    }
  }

  if (!plan || typeof plan !== 'object') {
    return { kind: 'REFUSED', code: 'PLAN_NOT_FOUND', prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }
  if (String(plan.request_id) !== parsed.request_id) {
    return { kind: 'REFUSED', code: 'PLAN_REQUEST_MISMATCH', prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }
  const task = (plan.plan?.tasks || plan.tasks || []).find(entry => entry.task_key === parsed.task_key)
  if (!task) {
    return { kind: 'REFUSED', code: 'PLAN_TASK_MISSING', prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }
  // El trabajo y la tarea deben hablar del mismo departamento y del mismo agente. Si no, se
  // paró: ejecutar con el agente equivocado es peor que no ejecutar.
  if (job.department_id != null && Number(job.department_id) !== Number(task.department_id)) {
    return { kind: 'REFUSED', code: 'DELEGATION_DEPARTMENT_MISMATCH', prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }
  if (job.agent_key && task.agent_key && job.agent_key !== task.agent_key) {
    return { kind: 'REFUSED', code: 'DELEGATION_AGENT_MISMATCH', prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }

  const built = buildDelegationContext({ plan: { prompt: plan.prompt, ...plan.plan }, task, profiles, dependencyResults })
  if (!built.ok) {
    // Sin perfil vigente no hay contexto corporativo: se declara y no se consume inferencia.
    return { kind: 'REFUSED', code: built.code, prompt: '', context: null,
      evidence: { version: DISPATCH_VERSION, delegated: false, plan_task: parsed } }
  }

  return {
    kind: 'DELEGATED',
    prompt: delegationPrompt(built.context),
    context: built.context,
    evidence: {
      version: DISPATCH_VERSION,
      delegated: true,
      plan_task: parsed,
      department_id: Number(task.department_id),
      agent_key: task.agent_key,
      profile: built.context.profile,
      context_records: [{ key: built.context.profile.key, revision: built.context.profile.revision }],
      dependencies: built.context.dependencies.map(dep => ({ task_key: dep.task_key, state: dep.state, functional_status: dep.functional_status })),
    },
  }
}

/**
 * Evidencia posterior a la ejecución. `delegation_verified` sólo es true si la tarea, el
 * trabajo, el agente, el departamento y el perfil coinciden; un texto correcto no basta.
 */
export function executionEvidence({ planExecution: planned, job, resultText, task, profile, identity = null }) {
  const verified = verifyDelegation({
    task,
    job,
    result: { text: resultText, context: planned?.context ?? null },
    profile: profile ?? null,
  })
  // `delegation_verified` ya no se conforma con que coincidan los identificadores del plan y
  // del trabajo: exige además que la identidad del especialista esté acreditada por el
  // transporte (spawn_teammate + wait_agent). Coincidir no es haber delegado.
  const identityVerified = identity?.verified === true
  const problems = [...verified.problems]
  if (!identityVerified) problems.push(...(identity?.problems?.length ? identity.problems : ['IDENTITY_EVIDENCE_MISSING']))
  return {
    version: DISPATCH_VERSION,
    ...verified.evidence,
    delegation_verified: verified.verified && identityVerified,
    problems: [...new Set(problems)],
    identity: identity?.evidence ?? { status: 'NOT_EVIDENCED', problems: ['IDENTITY_EVIDENCE_MISSING'] },
    context_records: planned?.evidence?.context_records ?? [],
  }
}
