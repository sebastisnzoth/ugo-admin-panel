// UGO Hive · enrutamiento de la cadena de empresa hacia el departamento operativo.
//
// La regla que este módulo hace explícita: un turno de la cadena (D1_INITIAL, D9_QA, D14_AUDIT,
// D1_FINAL) sólo puede correr si su agente está OPERATIVE. Si el agente correcto está
// REGISTERED, la respuesta NO es activarlo: es pedir una ROTACIÓN explícita, que conserva a
// hugo y deja exactamente dos agentes operativos como máximo.
//
// Nada de lo que hay aquí activa un agente, encola un trabajo o consume inferencia: calcula
// decisiones y las declara. La activación vive en la base (`hive.activate_agent`,
// `hive.company_rotate_agent`) y exige un acto de operador.

export const ROUTING_VERSION = 'company-routing-v1'

/** Techo de la política vigente: hugo + un agente de la cadena. */
export const OPERATIVE_LIMIT = 2

/** Agente protegido: la rotación nunca lo saca de OPERATIVE. */
export const PROTECTED_AGENT = 'hugo'

/** Las cuatro tareas de agente de la cadena; la quinta es la compuerta humana. */
export const ROTATION_TASKS = Object.freeze(['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])

export const ROUTE_CODES = Object.freeze({
  ROUTABLE: 'ROUTABLE',
  ROTATION_REQUIRED: 'ROTATION_REQUIRED',
  MISSION_MISSING: 'MISSION_MISSING',
  MISSION_INVALID: 'MISSION_INVALID',
  MISSION_BLOCKED: 'MISSION_BLOCKED',
  TASK_UNKNOWN: 'TASK_UNKNOWN',
  HUMAN_GATE_NOT_DISPATCHABLE: 'HUMAN_GATE_NOT_DISPATCHABLE',
  AGENT_NOT_REGISTERED: 'AGENT_NOT_REGISTERED',
  AGENT_NOT_OPERATIVE: 'AGENT_NOT_OPERATIVE',
  AGENT_DISABLED: 'AGENT_DISABLED',
  DEPENDENCY_NOT_VERIFIED: 'DEPENDENCY_NOT_VERIFIED',
  HUGO_NOT_OPERATIVE: 'HUGO_NOT_OPERATIVE',
  OPERATIVE_LIMIT_EXCEEDED: 'OPERATIVE_LIMIT_EXCEEDED',
  PROTECTED_AGENT: 'PROTECTED_AGENT',
  CENSUS_MISMATCH: 'CENSUS_MISMATCH',
})

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const text = value => (typeof value === 'string' ? value.trim() : '')

/** Normaliza el censo de agentes. Un estado ausente se trata como `UNKNOWN`, no como OPERATIVE. */
export function censusOf(agents = []) {
  const list = Array.isArray(agents) ? agents.filter(isObject) : []
  const operative = list.filter(agent => text(agent.state).toUpperCase() === 'OPERATIVE').map(agent => text(agent.agent_key)).filter(Boolean)
  return {
    version: ROUTING_VERSION,
    operative: [...new Set(operative)].sort(),
    operative_count: operative.length,
    hugo_operative: operative.includes(PROTECTED_AGENT),
    by_agent: new Map(list.map(agent => [text(agent.agent_key), text(agent.state).toUpperCase() || 'UNKNOWN'])),
    states: list.map(agent => ({ agent_key: text(agent.agent_key), department_id: Number(agent.department_id) || null, state: text(agent.state).toUpperCase() || 'UNKNOWN' })),
  }
}

const taskOf = (mission, taskKey) => {
  const tasks = Array.isArray(mission?.tasks) ? mission.tasks : []
  return tasks.find(task => task?.task_key === taskKey) ?? null
}

/** Estado de dependencias: sólo cuenta como cumplida la que está verificada y terminada. */
function dependenciesSatisfied(task, verified = {}) {
  const deps = Array.isArray(task?.depends_on) ? task.depends_on : []
  return deps.every(key => verified[key] === 'VERIFIED')
}

/**
 * ¿Puede correr esta tarea ahora, con este censo, sin activar nada?
 *
 * @param {object} options
 * @param {object} options.mission misión `company-mission-v1`
 * @param {string} options.taskKey una de las cuatro tareas de agente
 * @param {object[]} [options.census] agentes con `agent_key` y `state`
 * @param {Record<string,string>} [options.verified] estado por tarea de dependencia (VERIFIED/…)
 */
export function routeCompanyTask({ mission, taskKey, census = [], verified = {} } = {}) {
  const code = (value, extra = {}) => ({ version: ROUTING_VERSION, dispatchable: false, activates_agent: false, code: value, ...extra })

  if (!isObject(mission)) return code(ROUTE_CODES.MISSION_MISSING)
  if (mission.version !== 'company-mission-v1' || mission.mode !== 'PLAN_ONLY' || mission.execution_authorized !== false) {
    return code(ROUTE_CODES.MISSION_INVALID)
  }
  const task = taskOf(mission, taskKey)
  if (!task) return code(ROUTE_CODES.TASK_UNKNOWN, { task_key: taskKey })
  if (task.kind !== 'AGENT_TASK') return code(ROUTE_CODES.HUMAN_GATE_NOT_DISPATCHABLE, { task_key: taskKey })
  if (mission.status === 'BLOCKED') return code(ROUTE_CODES.MISSION_BLOCKED, { task_key: taskKey })

  const agents = censusOf(census)
  const agentKey = text(task.agent_key)
  const state = agents.by_agent.get(agentKey) ?? 'MISSING'

  if (state === 'MISSING') return code(ROUTE_CODES.AGENT_NOT_REGISTERED, { task_key: taskKey, agent_key: agentKey })
  if (state === 'DISABLED') return code(ROUTE_CODES.AGENT_DISABLED, { task_key: taskKey, agent_key: agentKey })
  if (!dependenciesSatisfied(task, verified)) {
    return code(ROUTE_CODES.DEPENDENCY_NOT_VERIFIED, {
      task_key: taskKey, agent_key: agentKey,
      pending: (task.depends_on ?? []).filter(key => verified[key] !== 'VERIFIED'),
    })
  }
  if (state === 'OPERATIVE') {
    return {
      version: ROUTING_VERSION, dispatchable: true, activates_agent: false, code: ROUTE_CODES.ROUTABLE,
      task_key: taskKey, agent_key: agentKey, department_id: task.department_id ?? null,
      rotation_required: false, operative_count: agents.operative_count,
    }
  }
  // El agente correcto existe pero no está operativo: la vía es una rotación explícita.
  const rotation = rotationFor({ mission, taskKey, census })
  return {
    ...code(ROUTE_CODES.ROTATION_REQUIRED, { task_key: taskKey, agent_key: agentKey, department_id: task.department_id ?? null }),
    rotation_required: true,
    rotation,
  }
}

/**
 * Rotación necesaria para atender una tarea: saca al agente de la cadena que está operativo y
 * pone al que la tarea pide. Nunca toca a hugo, nunca supera el techo y nunca activa a nadie:
 * devuelve la petición para que la ejecute `hive.company_rotate_agent` con un operador.
 */
export function rotationFor({ mission, taskKey, census = [] } = {}) {
  const problem = (code, extra = {}) => ({ version: ROUTING_VERSION, ok: false, code, activates_agent: false, ...extra })
  const task = taskOf(mission, taskKey)
  if (!task || task.kind !== 'AGENT_TASK') return problem(ROUTE_CODES.TASK_UNKNOWN, { task_key: taskKey })
  const next = text(task.agent_key)
  if (!ROTATION_TASKS.includes(taskKey)) return problem(ROUTE_CODES.TASK_UNKNOWN, { task_key: taskKey })

  const agents = censusOf(census)
  if (agents.operative_count > OPERATIVE_LIMIT) {
    return problem(ROUTE_CODES.OPERATIVE_LIMIT_EXCEEDED, { operative: agents.operative })
  }
  if (!agents.hugo_operative) return problem(ROUTE_CODES.HUGO_NOT_OPERATIVE, { operative: agents.operative })
  if (agents.operative.includes(next)) {
    return { version: ROUTING_VERSION, ok: true, code: ROUTE_CODES.ROUTABLE, requires_rotation: false,
      previous_agent: next, next_agent: next, keeps_hugo: true, operative_count: agents.operative_count }
  }
  const candidates = agents.operative.filter(agent => agent !== PROTECTED_AGENT)
  if (candidates.length !== 1) {
    return problem(ROUTE_CODES.CENSUS_MISMATCH, { operative: agents.operative, candidates })
  }
  const previous = candidates[0]
  if (!ROTATION_TASKS.some(key => text(taskOf(mission, key)?.agent_key) === previous) && previous !== next) {
    // El hueco rotable pertenece a un agente ajeno a la cadena: no se toca a ciegas.
    return problem(ROUTE_CODES.PROTECTED_AGENT, { previous_agent: previous })
  }
  if (!agents.by_agent.has(next)) return problem(ROUTE_CODES.AGENT_NOT_REGISTERED, { next_agent: next })
  if (agents.by_agent.get(next) === 'DISABLED') return problem(ROUTE_CODES.AGENT_DISABLED, { next_agent: next })

  return {
    version: ROUTING_VERSION,
    ok: true,
    code: ROUTE_CODES.ROTATION_REQUIRED,
    requires_rotation: previous !== next,
    previous_agent: previous,
    next_agent: next,
    keeps_hugo: true,
    operative_count: agents.operative_count,
    // La rotación deja el censo en dos: hugo y el nuevo agente de la cadena.
    operative_after: [PROTECTED_AGENT, next].sort(),
    task_key: taskKey,
    activates_agent: false,
    grants_authorization: false,
  }
}

/** Aplica una rotación al censo — simulación pura, sin base y sin efectos. */
export function applyRotation({ census = [], from, to } = {}) {
  const agents = censusOf(census)
  const problems = []
  if (!from || !to) problems.push('ROTATION_ARGUMENTS_MISSING')
  if (from === PROTECTED_AGENT || to === PROTECTED_AGENT) problems.push('HUGO_IS_PROTECTED')
  if (!agents.operative.includes(from)) problems.push('PREVIOUS_NOT_OPERATIVE')
  if (!agents.by_agent.has(to)) problems.push('TARGET_NOT_REGISTERED')
  if (agents.by_agent.get(to) === 'DISABLED') problems.push('TARGET_DISABLED')
  if (problems.length === 0 && agents.operative_count !== OPERATIVE_LIMIT) problems.push('CENSUS_NOT_TWO')
  const nextOperative = agents.operative.filter(agent => agent !== from)
  if (!nextOperative.includes(to)) nextOperative.push(to)
  if (nextOperative.length > OPERATIVE_LIMIT) problems.push('OPERATIVE_LIMIT')
  return {
    version: ROUTING_VERSION,
    ok: problems.length === 0,
    problems,
    operative_before: agents.operative,
    operative_after: [...nextOperative].sort(),
    hugo_preserved: nextOperative.includes(PROTECTED_AGENT),
    activates_agent: false,
  }
}

/**
 * Secuencia completa de la cadena para un censo dado: qué tarea puede correr ya y qué rotación
 * haría falta para la siguiente. No ejecuta la rotación ni la da por hecha.
 */
export function planRotationSequence({ mission, census = [], verified = {} } = {}) {
  const steps = []
  const problems = []
  if (!isObject(mission)) return { version: ROUTING_VERSION, mode: 'PLAN_ONLY', steps, problems: ['MISSION_MISSING'], activates_agents: false }
  for (const taskKey of ROTATION_TASKS) {
    const route = routeCompanyTask({ mission, taskKey, census, verified })
    steps.push({
      task_key: taskKey,
      code: route.code,
      dispatchable: route.dispatchable === true,
      rotation_required: route.rotation_required === true,
      rotation: route.rotation_required ? route.rotation : null,
      agent_key: route.agent_key ?? null,
      department_id: route.department_id ?? null,
    })
    if (route.code === ROUTE_CODES.MISSION_BLOCKED) problems.push(`MISSION_BLOCKED:${taskKey}`)
    if (route.code === ROUTE_CODES.AGENT_NOT_REGISTERED) problems.push(`AGENT_NOT_REGISTERED:${route.agent_key}`)
  }
  return {
    version: ROUTING_VERSION,
    mode: 'PLAN_ONLY',
    steps,
    problems,
    rotates: steps.filter(step => step.rotation_required).map(step => step.rotation),
    activates_agents: false,
    inference: 0,
    jobs_enqueued: 0,
  }
}
