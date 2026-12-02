// Los diez controles de autonomía, cada uno con su caso negativo.
//
// Un control que nunca falla no es un control: es un comentario. Aquí cada control tiene un
// caso que debe pasar y un caso que debe detener, con el código exacto del hallazgo.
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CONTROLS, fingerprint, runControls, checkBudget, checkDependencies, checkDuplicates,
  checkEvidence, checkExecution, checkIdentity, checkInventedResults, checkModifications,
  checkRetries, checkSelfApproval,
} from '../../hive/worker/company-controls.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'

const mission = buildCompanyMission({
  requestId: 'controls-1',
  catalog: DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state: 'OPERATIVE' })),
  knowledge: DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE' })),
})
const tasks = mission.tasks
const codes = result => result.findings.map(finding => finding.code)

test('1 · dependencias: detecta ciclos y auto-dependencias', () => {
  assert.equal(checkDependencies(tasks).ok, true)
  assert.deepEqual(checkDependencies(tasks).order, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  const cyclic = tasks.map(task => task.task_key === 'D1_INITIAL' ? { ...task, depends_on: ['D1_FINAL'] } : task)
  assert.ok(codes(checkDependencies(cyclic)).includes(CONTROLS.CIRCULAR_DEPENDENCY))
  const self = tasks.map(task => task.task_key === 'D9_QA' ? { ...task, depends_on: ['D9_QA'] } : task)
  assert.ok(codes(checkDependencies(self)).includes(CONTROLS.CIRCULAR_DEPENDENCY))
})

test('2 · duplicados: misma clave, mismo departamento+fase o mismo id', () => {
  assert.equal(checkDuplicates(tasks).ok, true)
  const repeated = [...tasks, { ...tasks[0] }]
  assert.ok(codes(checkDuplicates(repeated)).includes(CONTROLS.DUPLICATE_TASK))
  const sameId = tasks.map(task => task.task_key === 'D1_FINAL' ? { ...task, task_id: tasks[0].task_id } : task)
  assert.ok(codes(checkDuplicates(sameId)).includes(CONTROLS.DUPLICATE_ID))
  const samePhase = tasks.map(task => task.task_key === 'D1_FINAL' ? { ...task, phase: 'INITIAL' } : task)
  assert.ok(codes(checkDuplicates(samePhase)).includes(CONTROLS.DUPLICATE_TASK))
})

test('3 · autoaprobación: ni el propio agente ni su supervisor inmediato', () => {
  assert.equal(checkSelfApproval(tasks, mission.authorization).ok, true)
  const selfApproved = tasks.map(task => task.task_key === 'D9_QA' ? { ...task, approved_by: task.agent_key } : task)
  assert.ok(codes(checkSelfApproval(selfApproved, mission.authorization)).includes(CONTROLS.SELF_APPROVAL))
  const bySupervisor = tasks.map(task => task.task_key === 'D1_FINAL' ? { ...task, approved_by: 'executive-orchestrator' } : task)
  assert.ok(codes(checkSelfApproval(bySupervisor, mission.authorization)).includes(CONTROLS.SELF_APPROVAL))
  const gateByAgent = { ...mission.authorization, mode: 'APPROVED', decided_by: 'qa-director' }
  assert.deepEqual(codes(checkSelfApproval(tasks, gateByAgent)), [CONTROLS.SELF_APPROVAL])
})

test('4 · ejecución sin autorización humana vigente', () => {
  assert.equal(checkExecution(tasks, mission.authorization).ok, true)
  const started = tasks.map(task => task.task_key === 'D1_INITIAL' ? { ...task, status: 'RUNNING' } : task)
  assert.ok(codes(checkExecution(started, mission.authorization)).includes(CONTROLS.UNAUTHORIZED_EXECUTION))
  // Sin persona declarada no hay autorización, aunque el modo diga APPROVED.
  assert.ok(codes(checkExecution(started, { mode: 'APPROVED', decided_by: '' })).includes(CONTROLS.UNAUTHORIZED_EXECUTION))
  // Revocada: lo que ya empezó, infringió la revocación.
  assert.ok(codes(checkExecution(started, { mode: 'REVOKED', decided_by: 'superadmin' })).includes(CONTROLS.UNAUTHORIZED_EXECUTION))
  // Con autorización humana válida, ejecutar no es una infracción de este control.
  assert.equal(checkExecution(started, { mode: 'APPROVED', decided_by: 'superadmin' }).ok, true)
})

test('5 · reintentos: uno como máximo, y nunca después de terminar', () => {
  assert.equal(checkRetries(tasks).ok, true)
  const exhausted = tasks.map(task => task.task_key === 'D9_QA' ? { ...task, attempts: 2 } : task)
  assert.ok(codes(checkRetries(exhausted)).includes(CONTROLS.RETRY_LIMIT))
  const retryTerminal = tasks.map(task => task.task_key === 'D9_QA' ? { ...task, status: 'SUCCEEDED', attempts: 2 } : task)
  assert.ok(codes(checkRetries(retryTerminal)).includes(CONTROLS.RETRY_LIMIT))
  const negative = tasks.map(task => task.task_key === 'D9_QA' ? { ...task, attempts: -1 } : task)
  assert.ok(codes(checkRetries(negative)).includes(CONTROLS.RETRY_LIMIT))
})

test('6 · evidencia: no se pierde ni se reescribe', () => {
  const baseline = [{ ref: 'ev:1', hash: 'aaa' }, { ref: 'ev:2', hash: 'bbb' }]
  assert.equal(checkEvidence(baseline, [...baseline]).ok, true)
  assert.ok(codes(checkEvidence(baseline, [baseline[0]])).includes(CONTROLS.EVIDENCE_LOSS))
  const mutated = [{ ref: 'ev:1', hash: 'aaa' }, { ref: 'ev:2', hash: 'zzz' }]
  assert.ok(codes(checkEvidence(baseline, mutated)).includes(CONTROLS.EVIDENCE_LOSS))
  assert.ok(codes(checkEvidence([], [{ hash: 'x' }])).includes(CONTROLS.EVIDENCE_LOSS))
})

test('7 · identidad: no se declara verificada sin acreditación', () => {
  assert.equal(checkIdentity([
    { task_key: 'D9_QA', identity_status: 'VERIFIED', claimed_verified: true },
    { task_key: 'D14_AUDIT', identity_status: 'NOT_EVIDENCED' },
  ]).ok, true)
  assert.ok(codes(checkIdentity([{ task_key: 'D9_QA', identity_status: 'NOT_EVIDENCED', claimed_verified: true }]))
    .includes(CONTROLS.IDENTITY_CONTRADICTION))
  assert.ok(codes(checkIdentity([{ task_key: 'D14_AUDIT', identity_status: 'MISMATCH', accepted: true }]))
    .includes(CONTROLS.IDENTITY_CONTRADICTION))
  assert.ok(codes(checkIdentity([{ task_key: 'D1_FINAL', identity_status: 'INVENTED' }]))
    .includes(CONTROLS.IDENTITY_CONTRADICTION))
})

test('8 · presupuesto: desconocido no es cero y el límite no se amplía solo', () => {
  assert.equal(checkBudget({ limit: 1, spent: 0.2 }).ok, true)
  assert.ok(codes(checkBudget({ limit: 1, spent: 3 })).includes(CONTROLS.BUDGET))
  assert.ok(codes(checkBudget({ limit: 1, spent: null })).includes(CONTROLS.BUDGET))
  assert.ok(codes(checkBudget({ limit: null, spent: 0 })).includes(CONTROLS.BUDGET))
  // Sin límite ni gasto declarados el estado es UNKNOWN, no una infracción: no hay dato.
  assert.deepEqual(checkBudget({}), { control: 'BUDGET', ok: true, state: 'UNKNOWN', findings: [] })
})

test('9 · resultados inventados: sin evidencia citada no hay resultado', () => {
  const evidence = [{ ref: 'ev:D1_INITIAL' }, { ref: 'ev:D9_QA' }]
  assert.equal(checkInventedResults([
    { task_key: 'D1_INITIAL', status: 'SUCCEEDED', evidence_refs: ['ev:D1_INITIAL'] },
  ], evidence).ok, true)
  assert.ok(codes(checkInventedResults([{ task_key: 'D1_FINAL', status: 'SUCCEEDED', evidence_refs: [] }], evidence))
    .includes(CONTROLS.INVENTED_RESULT))
  assert.ok(codes(checkInventedResults([{ task_key: 'D9_QA', evidence_refs: ['ev:NO-EXISTE'] }], evidence))
    .includes(CONTROLS.INVENTED_RESULT))
  assert.ok(codes(checkInventedResults([{ evidence_refs: ['ev:D1_INITIAL'] }], evidence))
    .includes(CONTROLS.INVENTED_RESULT))
})

test('10 · modificaciones: un plan autorizado no se edita en silencio', () => {
  const approved = { mode: 'APPROVED', decided_by: 'superadmin' }
  assert.equal(checkModifications(mission, structuredClone(mission), approved).ok, true)
  const edited = structuredClone(mission)
  edited.tasks[1].depends_on = []
  assert.ok(codes(checkModifications(mission, edited, approved)).includes(CONTROLS.UNAUTHORIZED_MODIFICATION))
  assert.ok(codes(checkModifications(mission, edited, { mode: 'PENDING' })).includes(CONTROLS.UNAUTHORIZED_MODIFICATION))
  // La huella no cambia por ruido irrelevante (orden de claves del objeto).
  const reordered = { ...mission, tasks: mission.tasks.map(task => ({ ...task })) }
  assert.equal(fingerprint(reordered), fingerprint(mission))
})

test('runControls agrega los diez controles y nunca concede autorización', () => {
  const clean = runControls({ mission })
  assert.equal(clean.ok, true, JSON.stringify(clean.findings))
  assert.equal(clean.checks.length, 10)
  assert.equal(clean.grants_authorization, false)

  // Plan editado después de autorizarse: el control 10 tiene que verlo contra la línea base.
  const edited = structuredClone(mission)
  edited.tasks[1].evidence_ref = 'ev:D9_QA:reescrita'
  const dirty = runControls({
    mission: edited,
    authorization: { ...mission.authorization, mode: 'APPROVED', decided_by: 'qa-director' },
    identities: [{ task_key: 'D9_QA', identity_status: 'MISMATCH', accepted: true }],
    claims: [{ task_key: 'D1_FINAL', status: 'SUCCEEDED', evidence_refs: [] }],
    budget: { limit: 1, spent: 5 },
    evidenceBaseline: [{ ref: 'ev:D1_INITIAL', hash: 'a' }],
    evidence: [],
    baseline: mission,
  })
  assert.equal(dirty.ok, false)
  const found = dirty.findings.map(finding => finding.code)
  for (const code of [CONTROLS.SELF_APPROVAL, CONTROLS.IDENTITY_CONTRADICTION, CONTROLS.INVENTED_RESULT, CONTROLS.BUDGET, CONTROLS.EVIDENCE_LOSS, CONTROLS.UNAUTHORIZED_MODIFICATION]) {
    assert.ok(found.includes(code), `falta ${code} en ${found.join(',')}`)
  }
  assert.equal(dirty.grants_authorization, false)
})
