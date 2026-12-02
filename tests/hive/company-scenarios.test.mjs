// Escenarios deterministas de la empresa autónoma.
//
// SIMULACIÓN: los estados de ejecución de estas pruebas son sintéticos. No se ejecutó ningún
// trabajo, no se llamó a Harness, no se encoló nada y no se consumió inferencia. Lo que se
// ejercita es la lógica que decide si algo puede avanzar, detenerse o declararse.
//
// Escenarios: cadena completa, autorización y revocación, fallo parcial, timeout, idempotencia,
// recuperación segura y rechazo de evidencia falsa.

import test from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { auditCompanyMission, buildCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { buildEvidence, classifyTransport } from '../../hive/worker/company-evidence.mjs'
import { CONTROLS, fingerprint, runControls } from '../../hive/worker/company-controls.mjs'
import { planReadiness } from '../../hive/worker/plan-dispatch.mjs'
import { raiseFinding, validateCollaboration } from '../../hive/worker/company-collaboration.mjs'

const catalogOf = state => DEPARTMENTS.map(department => ({
  agent_key: department.agent_key, department_id: department.id, state,
}))
const knowledgeOf = revision => DEPARTMENTS.map(department => ({
  knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE',
}))
const SYNTHETIC = { catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1), requestId: 'scenario-1' }
const prepare = (overrides = {}) => buildCompanyMission({ ...SYNTHETIC, ...overrides })

// SIMULACIÓN: estados de trabajo tal como los deja la cola real.
const completedAll = mission => {
  const tasks = mission.tasks.map(task => ({ ...task, status: 'SUCCEEDED' }))
  return { ...mission, tasks }
}
const evidenceOf = mission => mission.tasks.map(task => ({ ref: task.evidence_ref, hash: `h-${task.task_key}` }))

test('escenario 1 · cadena completa: se prepara, se autoriza una persona y los controles pasan', () => {
  const mission = prepare()
  assert.equal(auditCompanyMission(mission).ok, true)
  assert.equal(missionReadiness(mission).executable, false, 'preparada no es ejecutable')

  // SIMULACIÓN: todas las tareas terminaron y la persona autorizó.
  const done = completedAll(mission)
  done.authorization = { ...mission.authorization, mode: 'APPROVED', decided_by: 'superadmin', decided_at: '2026-12-01T10:00:00Z' }
  const controls = runControls({
    mission: done,
    baseline: mission,
    evidenceBaseline: evidenceOf(mission),
    evidence: evidenceOf(done),
    identities: done.tasks.filter(task => task.kind === 'AGENT_TASK').map(task => ({ task_key: task.task_key, identity_status: 'VERIFIED', claimed_verified: true })),
    claims: done.tasks.map(task => ({ task_key: task.task_key, status: task.status, evidence_refs: [task.evidence_ref] })),
    budget: { limit: 5, spent: 0.4 },
  })
  assert.equal(controls.ok, true, JSON.stringify(controls.findings))
  assert.equal(controls.grants_authorization, false)
})

test('escenario 2 · autorización y revocación: lo que corre tras revocar es una infracción', () => {
  const mission = prepare()
  const running = {
    ...mission,
    authorization: { ...mission.authorization, mode: 'REVOKED', decided_by: 'superadmin', revoked_at: '2026-12-01T11:00:00Z' },
    tasks: mission.tasks.map((task, index) => (index === 0 ? { ...task, status: 'RUNNING' } : task)),
  }
  const controls = runControls({ mission: running })
  assert.ok(controls.findings.some(finding => finding.code === CONTROLS.UNAUTHORIZED_EXECUTION))
  // Y sin persona no hay autorización válida, diga lo que diga el modo.
  const anonymous = { ...mission, authorization: { ...mission.authorization, mode: 'APPROVED', decided_by: '' } }
  assert.ok(runControls({ mission: completedAll(anonymous) }).findings
    .some(finding => finding.code === CONTROLS.UNAUTHORIZED_EXECUTION))
})

test('escenario 3 · fallo parcial: lo que dependía de la tarea fallida queda bloqueado', () => {
  const mission = prepare()
  // SIMULACIÓN: D9_QA falló.
  const readiness = planReadiness(mission, { completed: ['D1_INITIAL'], failed: ['D9_QA'], dispatched: [] })
  const state = Object.fromEntries(readiness.map(row => [row.task_key, row.state]))
  assert.equal(state.D1_INITIAL, 'COMPLETED')
  // Matiz importante y honesto: la tarea que falló conserva su estado de dependencia (sus
  // dependencias se cumplieron), y lo que queda bloqueado es todo lo que dependía de ella. El
  // fallo en sí vive en el estado del trabajo (`FAILED`), no se deduce desde el grafo.
  assert.equal(state.D9_QA, 'READY')
  assert.deepEqual(readiness.find(row => row.task_key === 'D14_AUDIT').blocking, ['D9_QA'])
  assert.equal(state.D14_AUDIT, 'BLOCKED_BY_FAILURE')
  assert.equal(state.D1_FINAL, 'BLOCKED_BY_FAILURE')
  // La consolidación no puede ejecutarse «aunque falte QA»: es exactamente lo que la cadena evita.
  assert.notEqual(state.D1_FINAL, 'READY')
  // Y un hallazgo con evidencia queda abierto, sin cierre automático.
  const finding = raiseFinding({ departmentId: 9, task_key: 'D9_QA', detail: 'la tarea falló por timeout', severity: 'HIGH', evidence_ref: 'ev:scenario-1:D9_QA' })
  assert.equal(finding.status, 'OPEN')
  assert.deepEqual(validateCollaboration({ findings: [finding] }).problems, [])
})

test('escenario 4 · timeout: hay evidencia parcial y no se declara delegación verificada', () => {
  const trace = [{ tool: 'spawn_teammate', completed: true }, { tool: 'wait_agent', completed: false, timed_out: true }]
  assert.equal(classifyTransport(trace).status, 'TIMEOUT')
  const evidence = buildEvidence({
    transportTrace: trace,
    identity: { status: 'VERIFIED', verified: true, problems: [] },
    judge: { verdict: 'PASS', evidence: { technical: { status: 'PASS' } } },
  })
  assert.equal(evidence.dimensions.transport.status, 'TIMEOUT')
  assert.equal(evidence.delegation_verified, false, 'un timeout no acredita la delegación')
  assert.equal(evidence.ready_for_human_decision, false)
  // El trabajo puede tener texto correcto: la dimensión técnica no «arregla» la de transporte.
  assert.equal(evidence.dimensions.technical.status, 'PASS')
})

test('escenario 5 · idempotencia: la misma solicitud produce el mismo plan y la misma huella', () => {
  const first = prepare()
  const second = prepare()
  assert.deepEqual(first.tasks.map(task => task.task_id), second.tasks.map(task => task.task_id))
  assert.equal(fingerprint(first), fingerprint(second))
  // Y los controles de duplicados no ven dos tareas donde hay una.
  assert.equal(runControls({ mission: second }).findings.some(finding => finding.code === CONTROLS.DUPLICATE_TASK), false)
  // Cambiar de solicitud sí produce otro plan: no se reutiliza evidencia ajena.
  const other = prepare({ requestId: 'scenario-2' })
  assert.notDeepEqual(other.tasks.map(task => task.task_id), first.tasks.map(task => task.task_id))
})

test('escenario 6 · recuperación segura: reintentar no pierde evidencia ni duplica tareas', () => {
  const mission = prepare()
  const baseline = evidenceOf(mission)
  // SIMULACIÓN: el primer intento terminó parcial; se vuelve a preparar la misma solicitud.
  const resumed = prepare()
  assert.deepEqual(resumed.tasks.map(task => task.task_id), mission.tasks.map(task => task.task_id))
  const controls = runControls({
    mission: resumed,
    baseline: mission,
    evidenceBaseline: baseline,
    evidence: evidenceOf(resumed),
  })
  assert.equal(controls.findings.some(finding => finding.code === CONTROLS.EVIDENCE_LOSS), false)
  assert.equal(controls.findings.some(finding => finding.code === CONTROLS.DUPLICATE_TASK), false)
  // Se permite un solo reintento explícito; el segundo se detiene.
  const twice = { ...resumed, tasks: resumed.tasks.map((task, index) => (index === 1 ? { ...task, attempts: 2 } : task)) }
  assert.ok(runControls({ mission: twice }).findings.some(finding => finding.code === CONTROLS.RETRY_LIMIT))
})

test('escenario 7 · evidencia falsa: se rechaza aunque el texto sea convincente', () => {
  const mission = prepare()
  const forged = {
    ...mission,
    tasks: mission.tasks.map((task, index) => (index === 0 ? { ...task, status: 'SUCCEEDED' } : task)),
  }
  const controls = runControls({
    mission: forged,
    baseline: mission,
    evidenceBaseline: evidenceOf(mission),
    evidence: evidenceOf(forged).filter(item => item.ref !== mission.tasks[0].evidence_ref),
    identities: [{ task_key: 'D1_INITIAL', identity_status: 'MISMATCH', claimed_verified: true, accepted: true }],
    claims: [{ task_key: 'D1_INITIAL', status: 'SUCCEEDED', evidence_refs: [] }],
  })
  const codes = controls.findings.map(finding => finding.code)
  for (const code of [CONTROLS.EVIDENCE_LOSS, CONTROLS.IDENTITY_CONTRADICTION, CONTROLS.INVENTED_RESULT]) {
    assert.ok(codes.includes(code), `falta ${code} en ${codes.join(',')}`)
  }
  assert.equal(controls.ok, false)
})
