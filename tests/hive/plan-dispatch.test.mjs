import test from 'node:test'
import assert from 'node:assert/strict'
import { buildPlan } from '../../hive/worker/department-plan.mjs'
import {
  planReadiness, dispatchable, buildDelegationContext, delegationPrompt,
  verifyDelegation, DISPATCH_VERSION,
} from '../../hive/worker/plan-dispatch.mjs'

const PIX = 'Analizar la integración Pix de UGO y proponer controles técnicos, financieros y de auditoría'
const KEYS = {
  1: 'executive-orchestrator', 7: 'finance-agent', 8: 'software-engineering-agent',
  9: 'qa-director', 14: 'internal-auditor',
}
const catalogOf = (overrides = {}) => Object.entries(KEYS).map(([id, agent_key]) => ({
  agent_key, department_id: Number(id), state: overrides[agent_key] ?? 'OPERATIVE',
}))
const profiles = Object.entries(KEYS).map(([id]) => ({
  knowledge_key: `department-${id}`, revision: 2, department_id: Number(id), kind: 'PROFILE',
  // El contexto exige el CONTENIDO del perfil: clave y revisión solas no acreditan memoria.
  body: `Perfil del departamento ${id}: alcance, límites y criterios de aceptación.`,
}))
const planOf = (catalog = catalogOf()) => ({
  ...buildPlan(PIX, Object.entries(KEYS).map(([id, agent_key]) => ({
    agent_key, department_id: Number(id), state: 'REGISTERED',
  })), profiles),
  request_id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
  prompt: PIX,
})
const auth = (extra = {}) => ({ mode: 'EXECUTE_APPROVED', approved_by: 'superadmin-1', ...extra })

test('sin autorización explícita no se encola nada, aunque el plan sea válido', () => {
  const plan = planOf()
  const result = dispatchable(plan, { catalog: catalogOf() })
  assert.equal(result.authorized, false)
  assert.deepEqual(result.tasks, [])
  assert.deepEqual(result.reasons, ['AUTHORIZATION_REQUIRED'])
})

test('una autorización de otro pedido o de otro modo no sirve', () => {
  const plan = planOf()
  const wrongRequest = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ request_id: 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee' }),
  })
  assert.equal(wrongRequest.authorized, false)
  assert.ok(wrongRequest.reasons.includes('AUTHORIZATION_REQUEST_MISMATCH'))

  const wrongMode = dispatchable(plan, { catalog: catalogOf(), authorization: { mode: 'PLAN_ONLY' } })
  assert.equal(wrongMode.authorized, false)
  assert.ok(wrongMode.reasons.includes('AUTHORIZATION_NOT_EXECUTE_APPROVED'))

  const anonymous = dispatchable(plan, { catalog: catalogOf(), authorization: auth({ approved_by: 'x' }) })
  assert.equal(anonymous.authorized, false)
  assert.ok(anonymous.reasons.includes('AUTHORIZER_NOT_IDENTIFIED'))
})

test('un plan que no es PLAN_ONLY nunca se despacha', () => {
  const plan = { ...planOf(), mode: 'EXECUTE' }
  const result = dispatchable(plan, { catalog: catalogOf(), authorization: auth() })
  assert.equal(result.authorized, false)
  assert.ok(result.reasons.includes('PLAN_MODE_NOT_PLAN_ONLY'))
})

test('con autorización, sólo se encolan las tareas sin dependencias pendientes', () => {
  const plan = planOf()
  const result = dispatchable(plan, { catalog: catalogOf(), authorization: auth() })
  assert.equal(result.authorized, true)
  // Finanzas y Tecnología primero; QA, Auditoría y Dirección esperan.
  assert.deepEqual(result.tasks.map(task => task.task_key), ['D7', 'D8'])
  const states = Object.fromEntries(result.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D9, 'WAITING_DEPENDENCY')
  assert.equal(states.D14, 'WAITING_DEPENDENCY')
  assert.equal(states.D1, 'WAITING_DEPENDENCY')
})

test('la clave de idempotencia es determinista y no duplica trabajo', () => {
  const plan = planOf()
  const first = dispatchable(plan, { catalog: catalogOf(), authorization: auth() })
  const second = dispatchable(plan, { catalog: catalogOf(), authorization: auth() })
  assert.deepEqual(first.tasks.map(t => t.idempotency_key), second.tasks.map(t => t.idempotency_key))
  assert.deepEqual(first.tasks.map(t => t.idempotency_key), [
    `plan:${plan.request_id}:D7`,
    `plan:${plan.request_id}:D8`,
  ])
})

test('QA sólo se encola cuando Finanzas y Tecnología terminaron con éxito', () => {
  const plan = planOf()
  const half = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ completed: ['D7'], dispatched: ['D7'] }),
  })
  assert.deepEqual(half.tasks.map(task => task.task_key), ['D8'])
  const states = Object.fromEntries(half.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D9, 'WAITING_DEPENDENCY')
  assert.deepEqual(half.states.find(row => row.task_key === 'D9').blocking, ['D8'])

  const both = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ completed: ['D7', 'D8'], dispatched: ['D7', 'D8'] }),
  })
  assert.deepEqual(both.tasks.map(task => task.task_key), ['D9'])
})

test('si una dependencia falló, el dependiente queda BLOQUEADO y no se ejecuta igual', () => {
  const plan = planOf()
  const result = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ completed: ['D8'], failed: ['D7'], dispatched: ['D7', 'D8'] }),
  })
  const states = Object.fromEntries(result.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D9, 'BLOCKED_BY_FAILURE')
  assert.equal(states.D14, 'BLOCKED_BY_FAILURE')
  assert.equal(states.D1, 'BLOCKED_BY_FAILURE')
  assert.deepEqual(result.states.find(row => row.task_key === 'D9').blocking, ['D7'])
})

test('Dirección ejecutiva se despacha sólo cuando las cuatro tareas terminaron', () => {
  const plan = planOf()
  const result = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ completed: ['D7', 'D8', 'D9', 'D14'], dispatched: ['D7', 'D8', 'D9', 'D14'] }),
  })
  assert.deepEqual(result.tasks.map(task => task.task_key), ['D1'])
})

test('un agente REGISTERED no ejecuta: no se activa nada desde el despacho', () => {
  const plan = planOf()
  const catalog = Object.entries(KEYS).map(([id, agent_key]) => ({
    agent_key, department_id: Number(id), state: agent_key === 'finance-agent' ? 'REGISTERED' : 'OPERATIVE',
  }))
  const result = dispatchable(plan, { catalog, authorization: auth() })
  assert.deepEqual(result.tasks.map(task => task.task_key), ['D8'])
  const states = Object.fromEntries(result.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D7, 'BLOCKED_AGENT_NOT_OPERATIVE')
})

test('un agente ausente del catálogo real bloquea la tarea en vez de inventarlo', () => {
  const plan = planOf()
  const catalog = catalogOf().filter(entry => entry.agent_key !== 'finance-agent')
  const result = dispatchable(plan, { catalog, authorization: auth() })
  const states = Object.fromEntries(result.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D7, 'BLOCKED_AGENT_MISSING')
  assert.deepEqual(result.tasks.map(task => task.task_key), ['D8'])
})

test('una tarea ya despachada no se vuelve a encolar', () => {
  const plan = planOf()
  const result = dispatchable(plan, {
    catalog: catalogOf(),
    authorization: auth({ dispatched: ['D7', 'D8'] }),
  })
  assert.deepEqual(result.tasks, [])
  const states = Object.fromEntries(result.states.map(row => [row.task_key, row.state]))
  assert.equal(states.D7, 'DISPATCHED')
  assert.equal(states.D8, 'DISPATCHED')
})

test('planReadiness es total: cada tarea recibe exactamente un estado', () => {
  const plan = planOf()
  const rows = planReadiness(plan, {})
  assert.equal(rows.length, plan.tasks.length)
  for (const row of rows) assert.ok(['READY', 'WAITING_DEPENDENCY', 'COMPLETED', 'DISPATCHED', 'BLOCKED_BY_FAILURE'].includes(row.state))
})

test('el contexto de delegación se compone del perfil, la orden y las dependencias', () => {
  const plan = planOf()
  const task = plan.tasks.find(row => row.task_key === 'D9')
  const context = buildDelegationContext({
    plan, task, profiles,
    dependencyResults: [
      { task_key: 'D7', job_id: 'job-7', state: 'SUCCEEDED', functional_status: 'REVIEW_REQUIRED', text: 'Controles financieros propuestos' },
      { task_key: 'D8', job_id: 'job-8', state: 'SUCCEEDED', functional_status: 'REVIEW_REQUIRED', text: 'Controles técnicos propuestos' },
    ],
  })
  assert.equal(context.ok, true)
  assert.equal(context.context.version, DISPATCH_VERSION)
  assert.equal(context.context.profile.key, 'department-9')
  assert.equal(context.context.profile.revision, 2)
  assert.match(context.context.profile.body, /Perfil del departamento 9/)
  assert.equal(context.context.profile.body_chars > 0, true)
  assert.equal(context.context.dependencies.length, 2)
  assert.equal(context.context.dependencies[0].task_key, 'D7')
  const prompt = delegationPrompt(context.context)
  assert.match(prompt, /Perfil de conocimiento: department-9@2/)
  assert.match(prompt, /--- Perfil del departamento \(extracto autorizado\) ---/)
  assert.match(prompt, /Perfil del departamento 9: alcance, límites y criterios de aceptación\./)
  assert.match(prompt, /integración Pix/)
  assert.match(prompt, /Controles técnicos propuestos/)
  assert.match(prompt, /No ejecutes pagos/)
})

test('sin perfil no hay contexto: la tarea no se delega con memoria inventada', () => {
  const plan = planOf()
  const task = plan.tasks.find(row => row.task_key === 'D7')
  const context = buildDelegationContext({ plan, task, profiles: profiles.filter(p => p.department_id !== 7) })
  assert.equal(context.ok, false)
  assert.equal(context.code, 'PROFILE_MISSING')
  assert.equal(delegationPrompt(null), '')
})

test('una dependencia sin resultado se declara ausente, no se rellena', () => {
  const plan = planOf()
  const task = plan.tasks.find(row => row.task_key === 'D9')
  const context = buildDelegationContext({ plan, task, profiles, dependencyResults: [] })
  assert.equal(context.ok, true)
  for (const dependency of context.context.dependencies) assert.equal(dependency.status, 'MISSING_RESULT')
})

test('verifyDelegation exige trabajo, agente y departamento coincidentes', () => {
  const plan = planOf()
  const task = plan.tasks.find(row => row.task_key === 'D7')
  const profile = profiles.find(p => p.department_id === 7)
  const job = { id: 'job-7', department_id: 7, agent_key: 'finance-agent' }
  const result = { text: 'ok', context: { profile: { key: 'department-7', revision: 2, body: 'Perfil del departamento 7' } } }

  assert.equal(verifyDelegation({ task, job, result, profile }).verified, true)

  const wrongDept = verifyDelegation({ task, job: { ...job, department_id: 8 }, result, profile })
  assert.equal(wrongDept.verified, false)
  assert.ok(wrongDept.problems.includes('DEPARTMENT_MISMATCH'))

  const wrongAgent = verifyDelegation({ task, job: { ...job, agent_key: 'qa-director' }, result, profile })
  assert.ok(wrongAgent.problems.includes('AGENT_MISMATCH'))

  const noJob = verifyDelegation({ task, job: null, result, profile })
  assert.equal(noJob.verified, false)
  assert.ok(noJob.problems.includes('JOB_MISSING'))

  const staleProfile = verifyDelegation({ task, job, result: { text: 'x', context: { profile: { key: 'department-7', revision: 1 } } }, profile })
  assert.ok(staleProfile.problems.includes('PROFILE_REVISION_MISMATCH'))
  assert.equal(staleProfile.verified, false)
})
