// Qué se persiste de una misión: referencias y hechos, nunca prompts ni secretos.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { planRecovery } from '../../hive/worker/company-recovery.mjs'
import {
  PERSISTENCE_VERSION, SEVERITIES, TASKS, assertPersistable, decisionRow, evidenceFingerprint,
  evidenceRefFor, findingRow, recoveryRow,
} from '../../hive/worker/company-persistence.mjs'

const request = '33333333-3333-4333-8333-333333333333'
const findingId = '44444444-4444-4444-8444-444444444444'
const recoveryId = '55555555-5555-4555-8555-555555555555'
const catalog = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledge = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
const mission = buildCompanyMission({ catalog: catalog('OPERATIVE'), knowledge: knowledge(1), requestId: request, prompt: 'Revisar la cadena' })

test('la evidencia se referencia por tarea, no se copia el texto', () => {
  assert.equal(PERSISTENCE_VERSION, 'company-persistence-v1')
  assert.deepEqual(SEVERITIES, ['LOW', 'MEDIUM', 'HIGH', 'BLOCKER'])
  assert.deepEqual(TASKS, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
  assert.equal(evidenceRefFor(request, 'D9_QA'), `ev:${request}:D9_QA`)
  const built = findingRow({
    requestId: request, taskKey: 'D9_QA', findingId, severity: 'HIGH',
    detail: 'El especialista afirmó ejecución sin prueba', evidenceRef: evidenceRefFor(request, 'D9_QA'),
    sourceAgent: 'internal-auditor',
  })
  assert.equal(built.ok, true, JSON.stringify(built.problems ?? []))
  assert.equal(built.row.status, 'OPEN')
  assert.equal(built.row.evidence_ref, `ev:${request}:D9_QA`)
  assert.equal(built.row.prompt, undefined, 'el hallazgo no lleva prompt')
  assert.deepEqual(assertPersistable(built.row), { ok: true, problems: [] })
})

test('un hallazgo sin evidencia, con evidencia ajena o con gravedad inventada no se registra', () => {
  const base = { requestId: request, taskKey: 'D9_QA', findingId, severity: 'HIGH', detail: 'detalle', }
  assert.ok(findingRow(base).problems.includes('EVIDENCE_REQUIRED'))
  assert.ok(findingRow({ ...base, evidenceRef: `ev:${request}:D1_FINAL` }).problems.includes('EVIDENCE_REF_MISMATCH'))
  assert.ok(findingRow({ ...base, evidenceRef: 'ev:x', severity: 'CRITICAL' }).problems.includes('SEVERITY_INVALID'))
  assert.ok(findingRow({ ...base, evidenceRef: 'ev:x', taskKey: 'D7' }).problems.includes('TASK_INVALID'))
  assert.ok(findingRow({ ...base, evidenceRef: 'ev:x', findingId: 'no-uuid' }).problems.includes('FINDING_ID_INVALID'))
  assert.ok(findingRow({ ...base, evidenceRef: 'ev:x', detail: '   ' }).problems.includes('DETAIL_INVALID'))
})

test('la recuperación persistida exige plan reanudable y referencia de evidencia', () => {
  const plan = planRecovery({ mission, jobs: [{ plan_task: 'D1_INITIAL', state: 'FAILED', last_error: 'x', evidence_ref: `ev:${request}:D1_INITIAL` }] })
  assert.equal(plan.action, 'RESUME')
  const row = recoveryRow({ requestId: request, recoveryId, plan })
  assert.equal(row.ok, true, JSON.stringify(row.problems ?? []))
  assert.equal(row.row.attempt, 1)
  assert.equal(row.row.action, 'RESUMED')

  assert.ok(recoveryRow({ requestId: request, recoveryId, plan: { ...plan, action: 'NONE' } }).problems.includes('RECOVERY_NOT_RESUMABLE'))
  assert.ok(recoveryRow({ requestId: request, recoveryId, plan: { ...plan, evidence_ref: null } }).problems.includes('EVIDENCE_REQUIRED'))
  assert.ok(recoveryRow({ requestId: request, recoveryId: 'x', plan }).problems.includes('RECOVERY_ID_INVALID'))
})

test('la decisión final no lleva ni puede llevar habilitación de ejecución', () => {
  const approved = decisionRow({ decision: 'APPROVED', decidedBy: 'superadmin-ugo', reason: 'evidencia completa y auditada' })
  assert.equal(approved.ok, true, JSON.stringify(approved.problems ?? []))
  assert.equal(approved.row.execution_authorized, false)

  assert.ok(decisionRow({ decision: 'MAYBE', decidedBy: 'superadmin-ugo', reason: 'motivo suficiente' }).problems.includes('DECISION_INVALID'))
  assert.ok(decisionRow({ decision: 'APPROVED', decidedBy: 'x', reason: 'motivo suficiente' }).problems.includes('DECIDER_REQUIRED'))
  assert.ok(decisionRow({ decision: 'APPROVED', decidedBy: 'superadmin-ugo', reason: 'corto' }).problems.includes('REASON_REQUIRED'))
})

test('assertPersistable rechaza claves y valores prohibidos', () => {
  assert.ok(assertPersistable({ prompt: 'texto' }).problems.includes('FORBIDDEN_KEY:prompt'))
  assert.ok(assertPersistable({ order_text: 'texto' }).problems.includes('FORBIDDEN_KEY:order_text'))
  assert.ok(assertPersistable({ api_key: 'x' }).problems.includes('FORBIDDEN_KEY:api_key'))
  assert.ok(assertPersistable({ detail: 'a'.repeat(2001) }).problems.includes('VALUE_TOO_LONG:detail'))
  assert.ok(assertPersistable({ detail: 'usar service_role para todo' }).problems.includes('SECRET_LIKE_VALUE:detail'))
  assert.ok(assertPersistable(null).problems.includes('ROW_INVALID'))
  assert.deepEqual(assertPersistable({ detail: 'hallazgo normal' }), { ok: true, problems: [] })
})

test('la huella de evidencia es estable y no depende del orden', () => {
  const first = evidenceFingerprint([`ev:${request}:D9_QA`, `ev:${request}:D1_INITIAL`])
  const second = evidenceFingerprint([`ev:${request}:D1_INITIAL`, `ev:${request}:D9_QA`, `ev:${request}:D1_INITIAL`])
  assert.deepEqual(first, second)
  assert.equal(first.count, 2)
  assert.match(first.hash, /^evh-[0-9a-f]{8}$/)
  assert.notEqual(evidenceFingerprint([`ev:${request}:D1_INITIAL`]).hash, first.hash)
})
