import { planDepartments } from './department-router.mjs';
// Planning never creates executable jobs. Explicit approval gates are external.
export function buildPlan(prompt,catalog,knowledge){
 const route=planDepartments(prompt,catalog);
 const tasks=route.tasks.map(t=>{
  const profile=knowledge.find(k=>Number(k.department_id)===t.department_id&&k.kind==='PROFILE');
  return {...t,task_key:'D'+t.department_id,depends_on:[],supervisor:'executive-orchestrator',profile:profile?{key:profile.knowledge_key,revision:profile.revision}:null,status:'PLANNED',functional_status:'NOT_EVALUATED',execution_authorized:false};
 });
 const byId=new Map(tasks.map(t=>[t.department_id,t]));
 // Only dependencies between selected departments; acyclic by construction.
 if(byId.has(9))byId.get(9).depends_on=tasks.filter(t=>![9,14,1].includes(t.department_id)).map(t=>t.task_key);
 if(byId.has(14))byId.get(14).depends_on=tasks.filter(t=>![14,1].includes(t.department_id)).map(t=>t.task_key);
 if(byId.has(1))byId.get(1).depends_on=tasks.filter(t=>t.department_id!==1).map(t=>t.task_key);
 // Orden de presentación estable y en orden topológico: quien no depende de nadie primero,
 // Hugo (D1) siempre al final. Así la interfaz no sugiere un paralelismo que no existe y el
 // plan es idéntico byte a byte para la misma entrada.
 const ordered=[...tasks].sort((a,b)=>{
  const rank=task=>task.department_id===1?2:task.depends_on.length===0?0:1;
  return rank(a)-rank(b)||a.department_id-b.department_id;
 });
 return {...route,tasks:ordered,status:ordered.some(t=>!t.profile||!t.eligible_for_review)?'BLOCKED':route.status,execution_authorized:false};
}
export function assessDepartment(task,response){
 if(!task?.profile)return {functional_status:'NOT_EVALUATED',reason:'PROFILE_MISSING'};
 if(typeof response!=='string'||!response.trim())return {functional_status:'INCOMPLETE',reason:'EMPTY_RESPONSE'};
 return {functional_status:'REVIEW_REQUIRED',reason:'INDEPENDENT_EVIDENCE_REQUIRED',profile:task.profile};
}

/**
 * Orden topológico del plan. `null` si hay un ciclo: un plan con ciclo no es ejecutable y no
 * debe presentarse como si lo fuera. El consumidor decide; aquí no se lanza una excepción
 * para que un plan corrupto guardado en base no tumbe la consola.
 */
export function topologicalOrder(tasks){
 const pending=new Map((tasks||[]).map(task=>[task.task_key,new Set(task.depends_on||[])]));
 for(const [,deps] of pending)for(const dep of deps)if(!pending.has(dep))deps.delete(dep);
 const out=[];
 while(pending.size){
  const ready=[...pending].filter(([,deps])=>deps.size===0).map(([key])=>key).sort();
  if(!ready.length)return null;
  for(const key of ready){out.push(key);pending.delete(key)}
  for(const [,deps] of pending)for(const key of ready)deps.delete(key);
 }
 return out;
}

// ── etapa 9 · misión coordinada preparada, NO ejecutada ────────────────────────────────────
//
// D1 → D9 → D14 es la cadena mínima de supervisión: dirección prioriza, QA define aceptación,
// auditoría verifica independencia. Prepararla significa dejar el plan completo, con perfiles
// revisionados y criterios de aceptación por departamento, listo para autorizarse a mano.
//
// Lo que este código NO hace: encolar, despachar, activar agentes ni ejecutar inferencia. El
// plan nace en PLAN_ONLY, con `execution_authorized: false` y `requires_gate: true`, igual que
// cualquier plan de la consola.

export const MISSION_VERSION = 'stage9-mission-v1'

/** Cadena de supervisión, en orden de dependencia. */
export const SUPERVISION_CHAIN = Object.freeze([
  { department_id: 1, agent_key: 'executive-orchestrator', profile_key: 'department-executive' },
  { department_id: 9, agent_key: 'qa-director', profile_key: 'department-qa' },
  { department_id: 14, agent_key: 'internal-auditor', profile_key: 'department-audit' },
])

/**
 * Criterios de aceptación deterministas por departamento. Se declaran una vez y se adjuntan al
 * plan: sin criterio explícito, "aprobado" es una opinión.
 */
export const ACCEPTANCE_CRITERIA = Object.freeze({
  1: Object.freeze([
    'Cobertura: cada parte de la orden tiene tarea o se declara fuera de alcance.',
    'Priorización con motivo y responsable por tarea.',
    'Consolidación explícita de resultados de D9 y D14, sin inventar los ausentes.',
    'Incógnitas y riesgos materiales escalados, no resueltos por suposición.',
    'Sin afirmar ejecución, permisos ni despliegues.',
  ]),
  9: Object.freeze([
    'Cada afirmación del informe anterior está ligada a una evidencia citada.',
    'Controles numerados con objetivo, mecanismo, resultado esperado y prueba negativa.',
    'Distingue lo probado de lo supuesto; lo no probado queda como no verificado.',
    'Señala los casos donde una coincidencia de palabras clave podría simular aprobación.',
    'No emite VERIFIED sobre su propio trabajo.',
  ]),
  14: Object.freeze([
    'Traza completa: job_id, spawn_id, wait_agent, sesión, departamento y revisión de perfil.',
    'Verifica que la autorización humana existe y no está revocada.',
    'Contrasta la evidencia de identidad con la del trabajo; discrepancias se declaran.',
    'Hallazgos con gravedad, fuente y escalamiento; sin recomendaciones sin evidencia.',
    'No participa de lo que audita ni lo aprueba por confianza.',
  ]),
})

/**
 * Construye el plan de la misión a partir del catálogo y los perfiles reales.
 * @param {object} input
 * @param {{agent_key:string, department_id:number, state:string}[]} input.catalog
 * @param {{knowledge_key:string, revision:number, department_id:number, kind:string}[]} input.knowledge
 * @param {string} input.prompt orden que se prepara (no se ejecuta)
 */
export function prepareMission({ catalog = [], knowledge = [], prompt = '' } = {}) {
  const order = String(prompt || '').trim() || 'Misión coordinada D1 → D9 → D14: priorizar alcance, definir aceptación y auditar la evidencia del propio informe.'
  const tasks = []
  let previous = null
  for (const link of SUPERVISION_CHAIN) {
    const agent = catalog.find(entry => entry.agent_key === link.agent_key && Number(entry.department_id) === link.department_id)
    const profile = knowledge.find(entry => entry.department_id === link.department_id && entry.kind === 'PROFILE' &&
      entry.knowledge_key === link.profile_key)
    const taskKey = `D${link.department_id}`
    tasks.push({
      task_key: taskKey,
      department_id: link.department_id,
      agent_key: link.agent_key,
      depends_on: previous ? [previous] : [],
      supervisor: 'executive-orchestrator',
      profile: profile ? { key: profile.knowledge_key, revision: profile.revision } : null,
      acceptance: ACCEPTANCE_CRITERIA[link.department_id] ?? [],
      status: 'PLANNED',
      functional_status: 'NOT_EVALUATED',
      execution_authorized: false,
      // El agente tiene que existir en el catálogo; si no, se declara (no se inventa).
      catalog_state: agent?.state ?? 'MISSING',
    })
    previous = taskKey
  }
  const missing = tasks.filter(task => !task.profile || task.catalog_state !== 'OPERATIVE')
  return {
    version: MISSION_VERSION,
    mode: 'PLAN_ONLY',
    status: missing.length ? 'BLOCKED' : 'REVIEW_MULTI_DEPARTMENT',
    requires_gate: true,
    execution_authorized: false,
    prompt: order,
    tasks,
    blocking: missing.map(task => ({
      task_key: task.task_key,
      reason: !task.profile ? 'PROFILE_MISSING' : 'AGENT_NOT_OPERATIVE',
    })),
    prepared_only: true,
  }
}

/** Verifica que el plan preparado siga siendo un plan y no una ejecución encubierta. */
export function auditMissionPlan(plan) {
  const problems = []
  if (!plan || typeof plan !== 'object') return { ok: false, problems: ['PLAN_MISSING'] }
  if (plan.mode !== 'PLAN_ONLY') problems.push('MODE_NOT_PLAN_ONLY')
  if (plan.execution_authorized !== false) problems.push('EXECUTION_AUTHORIZED_MUST_BE_FALSE')
  if (plan.requires_gate !== true) problems.push('GATE_REQUIRED')
  const tasks = Array.isArray(plan.tasks) ? plan.tasks : []
  if (tasks.length !== SUPERVISION_CHAIN.length) problems.push('UNEXPECTED_TASK_COUNT')
  tasks.forEach((task, index) => {
    const expected = SUPERVISION_CHAIN[index]
    if (!expected) return problems.push('UNEXPECTED_TASK')
    if (task.department_id !== expected.department_id) problems.push(`DEPARTMENT_ORDER:${task.task_key}`)
    if (task.agent_key !== expected.agent_key) problems.push(`AGENT_MISMATCH:${task.task_key}`)
    const expectedDeps = index === 0 ? [] : [`D${SUPERVISION_CHAIN[index - 1].department_id}`]
    if (JSON.stringify(task.depends_on) !== JSON.stringify(expectedDeps)) problems.push(`DEPENDENCY_MISMATCH:${task.task_key}`)
    if (task.execution_authorized !== false) problems.push(`TASK_EXECUTION_AUTHORIZED:${task.task_key}`)
    if (!Array.isArray(task.acceptance) || task.acceptance.length === 0) problems.push(`ACCEPTANCE_MISSING:${task.task_key}`)
  })
  if (tasks[0]?.depends_on?.length) problems.push('D1_MUST_NOT_DEPEND')
  return { ok: problems.length === 0, problems }
}
