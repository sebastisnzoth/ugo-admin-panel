// Misión de supervisión: la contradicción corregida.
//
// La versión anterior tenía una sola tarea de D1 al principio y le pedía consolidar resultados
// de D9 y D14 que todavía no existían. Aquí se fija el diseño nuevo: D1 planifica (D1_INITIAL),
// QA revisa (D9_QA), Auditoría audita (D14_AUDIT), D1 consolida (D1_FINAL) y una persona decide
// (SUPER_ADMIN). Las dos tareas de D1 son distintas: identificador, dependencias y evidencia
// propios. Ningún agente puede conceder la autorización final.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import {
  COMPANY_MISSION_VERSION, auditCompanyMission, buildCompanyMission, missionReadiness, missionTaskId,
} from '../../hive/worker/company-mission.mjs'

const catalogOf = state => DEPARTMENTS.map(department => ({
  agent_key: department.agent_key, department_id: department.id, state,
}))
const knowledgeOf = revision => DEPARTMENTS.map(department => ({
  knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE',
}))
const build = (overrides = {}) => buildCompanyMission({
  prompt: 'Misión de prueba', requestId: 'req-test-001',
  catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1), ...overrides,
})

test('la misión encadena D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL → SUPER_ADMIN', () => {
  const mission = build()
  assert.equal(mission.version, COMPANY_MISSION_VERSION)
  assert.equal(mission.mode, 'PLAN_ONLY')
  assert.equal(mission.execution_authorized, false)
  assert.equal(mission.requires_gate, true)
  assert.equal(mission.prepared_only, true)
  assert.equal(mission.inference, 0)
  assert.equal(mission.jobs_enqueued, 0)
  assert.deepEqual(mission.tasks.map(task => task.task_key),
    ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  // El orden topológico coincide con la secuencia: consolidar va después de auditar.
  assert.deepEqual(mission.order, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  assert.equal(mission.status, 'PLAN_READY')
  assert.deepEqual(mission.blocking, [])
  assert.deepEqual(mission.rotation_required, [])
  // La compuerta humana nunca es un trabajo despachable.
  assert.equal(mission.human_gate.dispatchable, false)
  assert.equal(mission.preparation.human_gate_dispatchable, false)
  assert.equal(mission.authorization.scope, 'PER_TASK')
  assert.deepEqual(mission.authorization.task_keys, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
  for (const task of mission.tasks) {
    assert.equal(task.execution_authorized, false)
    assert.equal(task.attempts, 0)
    assert.equal(task.max_attempts, 1)
  }
})

test('D1_INITIAL y D1_FINAL son tareas distintas del mismo departamento', () => {
  const mission = build()
  const initial = mission.tasks.find(task => task.task_key === 'D1_INITIAL')
  const final = mission.tasks.find(task => task.task_key === 'D1_FINAL')
  assert.equal(initial.department_id, 1)
  assert.equal(final.department_id, 1)
  assert.notEqual(initial.task_id, final.task_id)
  assert.notEqual(initial.evidence_ref, final.evidence_ref)
  assert.notDeepEqual(initial.produces, final.produces)
  assert.deepEqual(initial.depends_on, [])
  assert.deepEqual(final.depends_on, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT'])
  // La consolidación depende de lo que consolida, y QA de la planificación.
  assert.deepEqual(mission.tasks.find(task => task.task_key === 'D9_QA').depends_on, ['D1_INITIAL'])
  assert.deepEqual(mission.tasks.find(task => task.task_key === 'D14_AUDIT').depends_on, ['D1_INITIAL', 'D9_QA'])
})

test('los identificadores son deterministas y únicos por solicitud y paso', () => {
  const first = build()
  const second = build()
  assert.deepEqual(first.tasks.map(task => task.task_id), second.tasks.map(task => task.task_id))
  assert.notEqual(missionTaskId('req-a', 'D1_INITIAL'), missionTaskId('req-b', 'D1_INITIAL'))
  assert.notEqual(missionTaskId('req-a', 'D1_INITIAL'), missionTaskId('req-a', 'D1_FINAL'))
  const ids = first.tasks.map(task => task.task_id)
  assert.equal(new Set(ids).size, ids.length)
  for (const id of ids) assert.match(id, /^task-[0-9a-f]{24}$/)
  // Cambiar de solicitud cambia los ids: no se reutiliza la evidencia de otra misión.
  assert.notDeepEqual(build({ requestId: 'req-test-002' }).tasks.map(task => task.task_id), ids)
})

test('SUPER_ADMIN es una compuerta humana: sin agente, sin departamento, sin autoaprobación', () => {
  const mission = build()
  const gate = mission.tasks.at(-1)
  assert.equal(gate.kind, 'HUMAN_GATE')
  assert.equal(gate.department_id, null)
  assert.equal(gate.agent_key, null)
  assert.equal(gate.supervisor, null)
  assert.deepEqual(gate.depends_on, ['D1_FINAL'])
  assert.deepEqual(mission.authorization.required_role, 'SUPER_ADMIN')
  assert.equal(mission.authorization.mode, 'PENDING')
  assert.equal(mission.authorization.decided_by, null)
  // Ninguna tarea de agente puede conceder la autorización final.
  assert.deepEqual(mission.authorization.cannot_be_granted_by, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
  // Un agente declarado como quien decide invalida el plan.
  const byAgent = build()
  byAgent.authorization = { ...byAgent.authorization, mode: 'APPROVED', decided_by: 'executive-orchestrator' }
  assert.ok(auditCompanyMission(byAgent).problems.includes('SELF_APPROVAL:AGENT_DECIDED'))
  // Aprobada por una persona pero sin nombre tampoco vale.
  const anonymous = build()
  anonymous.authorization = { ...anonymous.authorization, mode: 'APPROVED', decided_by: '  ' }
  assert.ok(auditCompanyMission(anonymous).problems.includes('GATE_APPROVED_WITHOUT_PERSON'))
})

test('la misión no se construye si alguien pide ejecutarla', () => {
  assert.throws(() => build({ executionAuthorized: true }), /EXECUTION_AUTHORIZATION_NOT_ALLOWED/)
})

test('estado real declarado de TEST: D9 y D14 en REGISTERED son rotación, no bloqueo', () => {
  const mission = buildCompanyMission({
    requestId: 'req-real',
    catalog: catalogOf('REGISTERED').map(entry => entry.department_id === 1 ? { ...entry, state: 'OPERATIVE' } : entry),
    knowledge: knowledgeOf(1),
  })
  // Etapa 15: un agente REGISTERED existe y se resuelve con una rotación explícita del operador.
  assert.equal(mission.status, 'ROTATION_REQUIRED')
  assert.deepEqual(mission.blocking, [])
  assert.deepEqual(mission.rotation_required.map(item => item.task_key), ['D9_QA', 'D14_AUDIT'])
  assert.deepEqual(mission.rotation_required.map(item => item.catalog_state), ['REGISTERED', 'REGISTERED'])
  assert.equal(mission.tasks.find(task => task.task_key === 'D9_QA').availability, 'ROTATABLE')
  const readiness = missionReadiness(mission)
  assert.equal(readiness.prepared, true, 'la misión completa se prepara sin los cuatro operativos')
  assert.equal(readiness.ok, true)
  assert.equal(readiness.audit_ok, true)
  assert.equal(readiness.awaiting_rotation, true)
  assert.equal(readiness.executable, false)
  assert.equal(readiness.awaiting_human_authorization, true)

  // Y lo que ninguna rotación arregla sigue siendo bloqueo duro.
  const disabled = buildCompanyMission({
    requestId: 'req-disabled',
    catalog: catalogOf('OPERATIVE').map(entry => entry.department_id === 14 ? { ...entry, state: 'DISABLED' } : entry),
    knowledge: knowledgeOf(1),
  })
  assert.equal(disabled.status, 'BLOCKED')
  assert.deepEqual(disabled.blocking.map(item => [item.task_key, item.reason]), [['D14_AUDIT', 'AGENT_DISABLED']])
  assert.equal(missionReadiness(disabled).prepared, false)

  const absent = buildCompanyMission({
    requestId: 'req-absent',
    catalog: catalogOf('OPERATIVE').filter(entry => entry.department_id !== 9),
    knowledge: knowledgeOf(1),
  })
  assert.deepEqual(absent.blocking.map(item => [item.task_key, item.reason]), [['D9_QA', 'AGENT_MISSING']])

  const noCensus = buildCompanyMission({ requestId: 'req-nocensus', knowledge: knowledgeOf(1) })
  assert.equal(noCensus.status, 'BLOCKED')
  assert.equal(noCensus.preparation.census_declared, false)
  assert.deepEqual([...new Set(noCensus.blocking.map(item => item.reason))], ['CENSUS_NOT_DECLARED'])

  const withoutProfile = buildCompanyMission({
    requestId: 'req-noprofile',
    catalog: catalogOf('OPERATIVE'),
    knowledge: knowledgeOf(1).filter(entry => entry.department_id !== 9),
  })
  assert.ok(withoutProfile.blocking.some(item => item.task_key === 'D9_QA' && item.reason === 'PROFILE_MISSING'))
})

test('auditCompanyMission detecta manipulación del plan', () => {
  const mission = build()
  assert.deepEqual(auditCompanyMission(mission), { ok: true, problems: [] })

  const cases = [
    ['modo ejecución', { ...mission, mode: 'EXECUTE' }, 'MODE_NOT_PLAN_ONLY'],
    ['autorizada', { ...mission, execution_authorized: true }, 'EXECUTION_AUTHORIZED_MUST_BE_FALSE'],
    ['inferencia consumida', { ...mission, inference: 3 }, 'INFERENCE_MUST_BE_ZERO'],
    ['trabajos encolados', { ...mission, jobs_enqueued: 2 }, 'JOBS_MUST_BE_ZERO'],
    ['versión ajena', { ...mission, version: 'otra' }, 'MISSION_VERSION_UNEXPECTED'],
  ]
  for (const [label, tampered, expected] of cases) {
    const problems = auditCompanyMission(tampered).problems
    assert.ok(problems.includes(expected), `${label}: ${problems.join(',')}`)
  }

  // Ciclo: D1_INITIAL dependería de D1_FINAL.
  const cyclic = structuredClone(mission)
  cyclic.tasks[0].depends_on = ['D1_FINAL']
  assert.ok(auditCompanyMission(cyclic).problems.includes('CIRCULAR_DEPENDENCY'))

  // Evidencia compartida: dos tareas con la misma prueba.
  const sharedEvidence = structuredClone(mission)
  sharedEvidence.tasks[3].evidence_ref = sharedEvidence.tasks[0].evidence_ref
  assert.ok(auditCompanyMission(sharedEvidence).problems.includes('EVIDENCE_REF_DUPLICATE'))

  // Identificadores duplicados.
  const sharedId = structuredClone(mission)
  sharedId.tasks[3].task_id = sharedId.tasks[0].task_id
  assert.ok(auditCompanyMission(sharedId).problems.includes('TASK_ID_DUPLICATE'))

  // Consolidación antes de la auditoría.
  const wrongDeps = structuredClone(mission)
  wrongDeps.tasks[3].depends_on = ['D1_INITIAL']
  const depProblems = auditCompanyMission(wrongDeps).problems
  assert.ok(depProblems.some(problem => problem.startsWith('DEPENDENCY_MISMATCH:D1_FINAL')), depProblems.join(','))

  // D1 aprobándose a sí misma.
  const selfApproved = structuredClone(mission)
  selfApproved.tasks[3].approved_by = 'executive-orchestrator'
  assert.ok(auditCompanyMission(selfApproved).problems.includes('SELF_APPROVAL:D1_FINAL'))

  // Sin perfil o sin criterios.
  const noProfile = structuredClone(mission)
  noProfile.tasks[1].profile = null
  assert.ok(auditCompanyMission(noProfile).problems.includes('PROFILE_MISSING:D9_QA'))
  const noAcceptance = structuredClone(mission)
  noAcceptance.tasks[1].acceptance = []
  assert.ok(auditCompanyMission(noAcceptance).problems.includes('ACCEPTANCE_MISSING:D9_QA'))

  // Gate humano convertido en tarea de agente.
  const fakeGate = structuredClone(mission)
  fakeGate.tasks[4] = { ...fakeGate.tasks[4], department_id: 1, agent_key: 'executive-orchestrator' }
  const gateProblems = auditCompanyMission(fakeGate).problems
  assert.ok(gateProblems.includes('HUMAN_GATE_MUST_NOT_HAVE_DEPARTMENT'), gateProblems.join(','))
  assert.ok(gateProblems.includes('HUMAN_GATE_MUST_NOT_HAVE_AGENT'))
})

test('el script de preparación imprime el plan y declara que no ejecutó nada', () => {
  const run = spawnSync(process.execPath, ['scripts/hive/prepare-company-mission.mjs'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const output = JSON.parse(run.stdout)
  assert.equal(output.executed, false)
  assert.equal(output.inference, 0)
  assert.equal(output.jobs_enqueued, 0)
  assert.equal(output.audit.ok, true)
  assert.equal(output.plan.mode, 'PLAN_ONLY')
  assert.equal(output.plan.execution_authorized, false)
  assert.deepEqual(output.plan.tasks.map(task => task.task_key),
    ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  // Sin credenciales ni cadenas de conexión en el artefacto.
  assert.doesNotMatch(run.stdout, /password|secret|api[_-]?key|postgres(?:ql)?:\/\//i)
  // El alias histórico imprime lo mismo.
  const legacy = spawnSync(process.execPath, ['scripts/hive/prepare-stage9-mission.mjs'], { encoding: 'utf8' })
  assert.equal(legacy.status, 0, legacy.stderr)
  assert.equal(JSON.parse(legacy.stdout).mission_version, COMPANY_MISSION_VERSION)
})
