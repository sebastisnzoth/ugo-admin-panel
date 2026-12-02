// Puente de delegación: un trabajo nacido de un plan no puede ejecutarse con la orden cruda.
// Estas pruebas son deterministas: no abren sesiones, no llaman a Harness y no consumen
// inferencia. Verifican qué se delega, con qué contexto y qué evidencia queda.

import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePlanJobKey, planExecution, executionEvidence } from '../../hive/worker/delegation.mjs'

const REQUEST = '11111111-2222-3333-4444-555555555555'

const plan = (overrides = {}) => ({
  request_id: REQUEST,
  prompt: 'Analizar la integración Pix de UGO y proponer controles técnicos, financieros y de auditoría',
  plan: {
    version: 'stage8-plan-v1',
    mode: 'PLAN_ONLY',
    tasks: [
      { task_key: 'D7', department_id: 7, agent_key: 'finance-agent', depends_on: [], profile: { key: 'department-finance', revision: 1 } },
      { task_key: 'D8', department_id: 8, agent_key: 'software-engineering-agent', depends_on: [], profile: { key: 'department-technology', revision: 2 } },
      { task_key: 'D9', department_id: 9, agent_key: 'qa-director', depends_on: ['D7', 'D8'], profile: { key: 'department-qa', revision: 1 } },
      { task_key: 'D14', department_id: 14, agent_key: 'internal-auditor', depends_on: ['D9'], profile: { key: 'department-audit', revision: 1 } },
    ],
  },
  ...overrides,
})

const body = department => `Perfil del departamento ${department}: alcance, límites y criterios.`
const profiles = [
  { department_id: 7, kind: 'PROFILE', knowledge_key: 'department-finance', revision: 1, body: body(7) },
  { department_id: 8, kind: 'PROFILE', knowledge_key: 'department-technology', revision: 2, body: body(8) },
  { department_id: 9, kind: 'PROFILE', knowledge_key: 'department-qa', revision: 1, body: body(9) },
  { department_id: 14, kind: 'PROFILE', knowledge_key: 'department-audit', revision: 1, body: body(14) },
]

const job = (taskKey, extra = {}) => ({
  id: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
  idempotency_key: `plan:${REQUEST}:${taskKey}`,
  prompt: 'orden cruda',
  agent_key: taskKey === 'D7' ? 'finance-agent' : taskKey === 'D8' ? 'software-engineering-agent' : 'qa-director',
  department_id: taskKey === 'D7' ? 7 : taskKey === 'D8' ? 8 : 9,
  ...extra,
})

test('reconoce la clave de un trabajo de plan y rechaza lo que no lo es', () => {
  assert.deepEqual(parsePlanJobKey(`plan:${REQUEST}:D7`), { request_id: REQUEST, task_key: 'D7' })
  assert.equal(parsePlanJobKey('job:otra-cosa'), null)
  assert.equal(parsePlanJobKey('plan:no-es-uuid:D7'), null)
  assert.equal(parsePlanJobKey(`plan:${REQUEST}:`), null)
  assert.equal(parsePlanJobKey(null), null)
})

test('un trabajo ajeno a un plan conserva su prompt y no finge delegación', () => {
  const planned = planExecution({ job: { id: 'x', idempotency_key: 'job:manual', prompt: 'hola' } })
  assert.equal(planned.kind, 'PLAIN')
  assert.equal(planned.prompt, 'hola')
  assert.equal(planned.context, null)
  assert.equal(planned.evidence.delegated, false)
})

test('un trabajo de plan recibe orden, perfil y dependencias — no la orden cruda', () => {
  const planned = planExecution({
    job: job('D9'),
    plan: plan(),
    profiles,
    dependencyResults: [
      { task_key: 'D7', job_id: 'j7', state: 'SUCCEEDED', functional_status: 'VERIFIED', text: 'controles financieros Pix' },
      { task_key: 'D8', job_id: 'j8', state: 'SUCCEEDED', functional_status: 'VERIFIED', text: 'controles técnicos Pix' },
    ],
  })
  assert.equal(planned.kind, 'DELEGATED')
  assert.match(planned.prompt, /Orden: Analizar la integración Pix/)
  assert.match(planned.prompt, /Departamento D9 · agente qa-director/)
  assert.match(planned.prompt, /Perfil de conocimiento: department-qa@1/)
  assert.match(planned.prompt, /controles financieros Pix/)
  assert.match(planned.prompt, /controles técnicos Pix/)
  assert.equal(planned.context.dependencies.length, 2)
  assert.deepEqual(planned.evidence.context_records, [{ key: 'department-qa', revision: 1 }])
  assert.equal(planned.evidence.dependencies.length, 2)
  // El prompt crudo no se filtra: sería una orden sin contexto corporativo.
  assert.equal(planned.prompt.includes('orden cruda'), false)
})

test('Tecnología (D8) se delega igual que QA: no hay especialista privilegiado', () => {
  for (const [taskKey, agent] of [['D7', 'finance-agent'], ['D8', 'software-engineering-agent'], ['D9', 'qa-director']]) {
    const planned = planExecution({ job: job(taskKey), plan: plan(), profiles })
    assert.equal(planned.kind, 'DELEGATED', taskKey)
    assert.equal(planned.evidence.agent_key, agent)
    assert.match(planned.prompt, new RegExp(`agente ${agent}`))
  }
})

test('sin perfil del departamento no se delega: se declara y no se gasta inferencia', () => {
  const planned = planExecution({
    job: job('D7'),
    plan: plan(),
    profiles: profiles.filter(entry => entry.department_id !== 7),
  })
  assert.equal(planned.kind, 'REFUSED')
  assert.equal(planned.code, 'PROFILE_MISSING')
  assert.equal(planned.prompt, '')
})

test('un plan ausente, otra orden o una tarea inexistente se rechazan', () => {
  assert.equal(planExecution({ job: job('D7'), plan: null }).code, 'PLAN_NOT_FOUND')
  assert.equal(planExecution({ job: job('D7'), plan: plan({ request_id: '99999999-2222-3333-4444-555555555555' }) }).code, 'PLAN_REQUEST_MISMATCH')
  assert.equal(planExecution({ job: job('D99'), plan: plan(), profiles }).code, 'PLAN_TASK_MISSING')
  // Perfil declarado pero sin contenido: no hay memoria corporativa que delegar.
  const noBody = profiles.map(entry => entry.department_id === 7 ? { ...entry, body: '' } : entry)
  assert.equal(planExecution({ job: job('D7'), plan: plan(), profiles: noBody }).code, 'PROFILE_BODY_MISSING')
})

test('si el trabajo no coincide con la tarea, se para en vez de ejecutar con otro agente', () => {
  const wrongDepartment = planExecution({ job: job('D7', { department_id: 8 }), plan: plan(), profiles })
  assert.equal(wrongDepartment.kind, 'REFUSED')
  assert.equal(wrongDepartment.code, 'DELEGATION_DEPARTMENT_MISMATCH')
  const wrongAgent = planExecution({ job: job('D7', { agent_key: 'qa-director' }), plan: plan(), profiles })
  assert.equal(wrongAgent.kind, 'REFUSED')
  assert.equal(wrongAgent.code, 'DELEGATION_AGENT_MISMATCH')
})

test('la evidencia de delegación exige coincidencia real de tarea, trabajo, agente y perfil', () => {
  const task = plan().plan.tasks[0]
  const profile = profiles[0]
  const planned = planExecution({ job: job('D7'), plan: plan(), profiles })
  // Identidad acreditada por el transporte: es la condición nueva de la etapa 9.
  const identity = {
    status: 'VERIFIED',
    verified: true,
    problems: [],
    evidence: { version: 'stage9-identity-v1', status: 'VERIFIED', spawn_id: 'spawn-1', wait_id: 'wait-1', session_id: 'sess-1' },
  }
  const good = executionEvidence({
    planExecution: planned,
    job: job('D7'),
    resultText: 'controles financieros propuestos',
    task,
    profile,
    identity,
  })
  assert.equal(good.delegation_verified, true)
  assert.equal(good.job_id, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee')
  assert.equal(good.department_id, 7)
  assert.deepEqual(good.problems, [])
  assert.equal(good.identity.status, 'VERIFIED')
  assert.equal(good.identity.spawn_id, 'spawn-1')

  // Sin evidencia de identidad, los identificadores pueden coincidir y aun así NO se declara
  // delegación verificada: coincidir no es haber delegado.
  const noIdentity = executionEvidence({
    planExecution: planned,
    job: job('D7'),
    resultText: 'controles financieros propuestos',
    task,
    profile,
  })
  assert.equal(noIdentity.delegation_verified, false)
  assert.equal(noIdentity.identity.status, 'NOT_EVIDENCED')
  assert.ok(noIdentity.problems.includes('IDENTITY_EVIDENCE_MISSING'))

  const wrongAgent = executionEvidence({
    planExecution: planned,
    job: job('D7', { agent_key: 'qa-director' }),
    resultText: 'texto correcto',
    task,
    profile,
  })
  assert.equal(wrongAgent.delegation_verified, false)
  assert.ok(wrongAgent.problems.includes('AGENT_MISMATCH'))

  const wrongProfile = executionEvidence({
    planExecution: planned,
    job: job('D7'),
    resultText: 'texto correcto',
    task,
    profile: { knowledge_key: 'department-qa', revision: 1 },
  })
  assert.equal(wrongProfile.delegation_verified, false)
  assert.ok(wrongProfile.problems.includes('PROFILE_MISMATCH'))
})

test('una dependencia sin resultado se declara MISSING_RESULT, no se inventa', () => {
  const planned = planExecution({
    job: job('D9'),
    plan: plan(),
    profiles,
    dependencyResults: [{ task_key: 'D7', job_id: 'j7', state: 'SUCCEEDED', functional_status: 'VERIFIED', text: 'x' }],
  })
  const missing = planned.context.dependencies.find(dep => dep.task_key === 'D8')
  assert.equal(missing.status, 'MISSING_RESULT')
  assert.match(planned.prompt, /sin texto disponible/)
})
