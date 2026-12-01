import test from 'node:test'
import assert from 'node:assert/strict'
import { planDepartments, ROUTER_VERSION } from '../../hive/worker/department-router.mjs'
import { buildPlan, assessDepartment, topologicalOrder } from '../../hive/worker/department-plan.mjs'
import { assessQa } from '../../hive/worker/qa-acceptance.mjs'

// Catálogo mínimo derivado del canon (13 departamentos). Los `agent_key` son los del canon;
// el estado se controla por prueba para verificar que un agente ausente o deshabilitado
// BLOQUEA el plan en lugar de degradarse en silencio.
const KEYS = {
  1: 'executive-orchestrator', 2: 'operations-agent', 3: 'client-support-agent',
  4: 'provider-onboarding-agent', 5: 'growth-expansion-agent', 6: 'fraud-detection-agent',
  7: 'finance-agent', 8: 'software-engineering-agent', 9: 'qa-director',
  10: 'legal-intelligence-agent', 11: 'marketing-brand-agent', 12: 'product-manager-agent',
  14: 'internal-auditor',
}
const catalogOf = (state = 'REGISTERED', overrides = {}) => Object.entries(KEYS).map(([id, agent_key]) => ({
  agent_key, department_id: Number(id), state: overrides[agent_key] ?? state,
}))
const knowledgeOf = (revision = 1, missing = []) => Object.entries(KEYS)
  .filter(([id]) => !missing.includes(Number(id)))
  .map(([id]) => ({ knowledge_key: `department-${id}`, revision, department_id: Number(id), kind: 'PROFILE' }))

const PIX = 'Analizar la integración Pix de UGO y proponer controles técnicos, financieros y de auditoría'

test('el enrutador no autoriza ejecución por sí mismo', () => {
  const route = planDepartments(PIX, catalogOf())
  assert.equal(route.mode, 'PLAN_ONLY')
  assert.equal(route.execution_authorized, false)
  assert.equal(route.requires_gate, true)
  assert.equal(route.version, ROUTER_VERSION)
  for (const task of route.tasks) assert.equal(task.execution_authorized, false)
})

test('la orden Pix produce exactamente Finanzas, Tecnología, QA, Auditoría y Dirección', () => {
  const route = planDepartments(PIX, catalogOf())
  assert.deepEqual(route.tasks.map(t => t.department_id).sort((a, b) => a - b), [1, 7, 8, 9, 14])
})

test('un plan Pix no ejecuta pagos: el enrutador no toca proveedores ni cola', () => {
  const route = planDepartments(PIX, catalogOf())
  // Nada del plan puede declarar efectos: sólo tareas PLANificadas sin autorización.
  assert.deepEqual(Object.keys(route).sort(), ['execution_authorized', 'mode', 'requires_gate', 'status', 'tasks', 'version'])
  assert.match(route.status, /^REVIEW_/)
  for (const task of route.tasks) {
    assert.deepEqual(Object.keys(task).sort(),
      ['agent_key', 'catalog_state', 'department_id', 'eligible_for_review', 'execution_authorized'])
  }
})

test('Finanzas y Tecnología quedan en paralelo y QA/Auditoría esperan sus resultados', () => {
  const plan = buildPlan(PIX, catalogOf(), knowledgeOf())
  const byId = Object.fromEntries(plan.tasks.map(task => [task.department_id, task]))
  assert.deepEqual(byId[7].depends_on, [])
  assert.deepEqual(byId[8].depends_on, [])
  assert.deepEqual(byId[9].depends_on, ['D7', 'D8'])
  assert.deepEqual([...byId[14].depends_on].sort(), ['D7', 'D8', 'D9'])
  assert.equal(byId[1].depends_on.length, 4)
  assert.deepEqual([...byId[1].depends_on].sort(), ['D14', 'D7', 'D8', 'D9'])
})

test('los departamentos sin dependencias se presentan primero y Hugo (D1) siempre al final', () => {
  const plan = buildPlan(PIX, catalogOf(), knowledgeOf())
  assert.deepEqual(plan.tasks.map(task => task.task_key), ['D7', 'D8', 'D9', 'D14', 'D1'])
})

test('las dependencias son acíclicas y admiten un orden topológico completo', () => {
  for (const order of [PIX, 'Revisar operaciones, clientes y proveedores', 'Auditoría legal y marketing']) {
    const plan = buildPlan(order, catalogOf(), knowledgeOf())
    const sorted = topologicalOrder(plan.tasks)
    assert.ok(sorted, `ciclo inesperado en: ${order}`)
    assert.equal(sorted.length, plan.tasks.length)
    for (const task of plan.tasks) {
      for (const dependency of task.depends_on) {
        assert.ok(sorted.indexOf(dependency) < sorted.indexOf(task.task_key), `${dependency} debe preceder a ${task.task_key}`)
      }
    }
  }
})

test('topologicalOrder detecta un ciclo real en vez de devolver un plan ejecutable', () => {
  const cyclic = [
    { task_key: 'A', depends_on: ['B'] },
    { task_key: 'B', depends_on: ['A'] },
  ]
  assert.equal(topologicalOrder(cyclic), null)
  assert.deepEqual(topologicalOrder([{ task_key: 'A', depends_on: [] }]), ['A'])
})

test('el mismo texto y el mismo catálogo producen el mismo plan, byte a byte', () => {
  const first = buildPlan(PIX, catalogOf(), knowledgeOf())
  const second = buildPlan(PIX, catalogOf(), knowledgeOf())
  assert.equal(JSON.stringify(first), JSON.stringify(second))
})

test('sin perfil de conocimiento el plan se BLOQUEA y lo dice', () => {
  const plan = buildPlan(PIX, catalogOf(), knowledgeOf(1, [9]))
  assert.equal(plan.status, 'BLOCKED')
  assert.equal(plan.tasks.find(task => task.department_id === 9).profile, null)
})

test('un agente ausente del catálogo real impide considerarlo elegible', () => {
  const route = planDepartments(PIX, catalogOf('REGISTERED', { 'finance-agent': 'DISABLED' }))
  const finance = route.tasks.find(task => task.department_id === 7)
  assert.equal(finance.catalog_state, 'DISABLED')
  assert.equal(finance.eligible_for_review, false)
})

test('un agente que no existe en el catálogo nunca se inventa', () => {
  const route = planDepartments(PIX, catalogOf().filter(agent => agent.department_id !== 8))
  const technology = route.tasks.find(task => task.department_id === 8)
  assert.equal(technology.catalog_state, 'MISSING')
  assert.equal(technology.eligible_for_review, false)
})

test('una orden sin departamento reconocible pide aclaración en lugar de inventar trabajo', () => {
  const route = planDepartments('gracias', catalogOf())
  assert.equal(route.tasks.length, 0)
  assert.equal(route.status, 'NEEDS_CLARIFICATION')
  assert.equal(route.requires_gate, true)
})

test('cada tarea planificada referencia la revisión vigente de su perfil', () => {
  const plan = buildPlan(PIX, catalogOf(), knowledgeOf(3))
  for (const task of plan.tasks) assert.deepEqual(task.profile, { key: `department-${task.department_id}`, revision: 3 })
})

test('evaluar una tarea sin respuesta es INCOMPLETE, nunca VERIFIED', () => {
  const plan = buildPlan(PIX, catalogOf(), knowledgeOf())
  const task = plan.tasks[0]
  assert.equal(assessDepartment(task, '').functional_status, 'INCOMPLETE')
  assert.equal(assessDepartment(task, '   ').functional_status, 'INCOMPLETE')
  assert.equal(assessDepartment({ ...task, profile: null }, 'texto').functional_status, 'NOT_EVALUATED')
  // Una respuesta con texto sólo alcanza REVIEW_REQUIRED: hace falta evidencia independiente.
  assert.equal(assessDepartment(task, 'texto').functional_status, 'REVIEW_REQUIRED')
})

// ── Perfil de aceptación QA (contrato determinista, no detector de verdad) ──────────────────
const QA_PROMPT = 'Diseñar tres controles de idempotencia con su prueba negativa'
const CONTROL = id => `CONTROL ${id}: idempotencia\n- Objetivo: evitar duplicados\n- Mecanismo: idempotency_key deduplicated job_id\n- Resultado esperado: un único job\n- Prueba negativa: repetir la clave no crea otro job\n`

test('QA exige tres controles distintos y numerados', () => {
  const two = assessQa(QA_PROMPT, CONTROL(1) + CONTROL(2))
  assert.equal(two.functional_status, 'INCOMPLETE')
  assert.deepEqual(two.reasons, ['THREE_DISTINCT_CONTROLS_REQUIRED'])
  const repeated = assessQa(QA_PROMPT, CONTROL(1) + CONTROL(1) + CONTROL(1))
  assert.equal(repeated.functional_status, 'INCOMPLETE')
})

test('QA marca INCOMPLETE cuando un control no declara objetivo, mecanismo, resultado ni prueba', () => {
  const partial = CONTROL(1) + CONTROL(2) + CONTROL(3).replace('- Prueba negativa: repetir la clave no crea otro job\n', '')
  const verdict = assessQa(QA_PROMPT, partial)
  assert.equal(verdict.functional_status, 'INCOMPLETE')
  assert.ok(verdict.reasons.includes('MISSING_FIELDS_3'))
})

test('QA rechaza códigos HTTP donde el contrato real devuelve códigos JSON de función', () => {
  const withHttp = CONTROL(1).replace('un único job', 'HTTP 200 OK') + CONTROL(2) + CONTROL(3)
  const verdict = assessQa(QA_PROMPT, withHttp)
  assert.equal(verdict.functional_status, 'INCORRECT')
  assert.ok(verdict.reasons.includes('UNSUPPORTED_HTTP_CODES'))
})

test('QA no emite VERIFIED: el máximo determinista es REVIEW_REQUIRED', () => {
  const good = CONTROL(1) + CONTROL(2) + CONTROL(3)
  const verdict = assessQa(QA_PROMPT, good)
  assert.equal(verdict.functional_status, 'REVIEW_REQUIRED')
  assert.ok(!['VERIFIED'].includes(verdict.functional_status))
  assert.equal(verdict.controls, 3)
})

test('QA sin perfil verificable no se autoevalúa', () => {
  const verdict = assessQa('otra tarea cualquiera', CONTROL(1) + CONTROL(2) + CONTROL(3))
  assert.equal(verdict.functional_status, 'REVIEW_REQUIRED')
  assert.deepEqual(verdict.reasons, ['NO_VERIFIABLE_PROFILE'])
})
