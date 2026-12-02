// Recuperación segura: timeout, parcial, interrupción y fallo — con un solo reintento.
//
// Lo que se prueba es el límite: la recuperación NO puede convertirse en un bucle de reintentos,
// no puede reanudar sobre evidencia perdida, no puede saltarse un hallazgo bloqueante y nunca
// encola ni infiere nada.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import {
  CAUSES, MAX_RETRIES, classifyOutcome, identityStatusOf, planRecovery, validateRecovery,
} from '../../hive/worker/company-recovery.mjs'

const request = '33333333-3333-4333-8333-333333333333'
const catalog = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledge = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
const mission = buildCompanyMission({ catalog: catalog('OPERATIVE'), knowledge: knowledge(1), requestId: request, prompt: 'Revisar la cadena' })

// Un trabajo SUCCEEDED sólo cuenta como éxito si su delegación está verificada y su identidad
// está acreditada: el fixture lo declara explícitamente (etapa 15).
const VERIFIED_RESULT = { text: 'resultado', delegation: { delegation_verified: true, identity_status: 'VERIFIED' } }
const job = (taskKey, overrides = {}) => ({
  plan_task: taskKey,
  idempotency_key: `plan:${request}:${taskKey}`,
  state: 'SUCCEEDED',
  result: VERIFIED_RESULT,
  evidence_ref: `ev:${request}:${taskKey}`,
  ...overrides,
})
const chainSuccess = () => ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'].map(key => job(key))

test('un único reintento: el segundo reintento no se propone, se escala', () => {
  assert.equal(MAX_RETRIES, 1)
  const jobs = [job('D1_INITIAL', { state: 'FAILED', last_error: 'proveedor no respondió' })]
  const first = planRecovery({ mission, jobs })
  assert.equal(first.action, 'RESUME')
  assert.equal(first.attempt, 1)
  assert.equal(first.requires_human, false)
  assert.deepEqual(validateRecovery(first), { ok: true, problems: [] })

  const second = planRecovery({
    mission, jobs,
    recoveries: [{ task_key: 'D1_INITIAL', action: 'RESUMED' }],
  })
  assert.equal(second.action, 'ESCALATE')
  assert.equal(second.code, 'RETRY_LIMIT')
  assert.equal(second.requires_human, true)
})

test('timeout se reanuda con evidencia parcial; la evidencia no se descarta', () => {
  const jobs = [job('D1_INITIAL', { state: 'LEASED', result: { text: 'parcial' }, lease_expires_at: '2026-01-01T00:00:00Z' })]
  const plan = planRecovery({ mission, jobs, now: Date.parse('2026-01-02T00:00:00Z') })
  assert.equal(plan.action, 'RESUME')
  assert.equal(plan.cause, 'INTERRUPTED')
  assert.equal(plan.partial_evidence, true)
  assert.equal(plan.preserve.evidence_ref, `ev:${request}:D1_INITIAL`)
  assert.equal(plan.inference, 0)
  assert.equal(plan.jobs_enqueued, 0)

  const timeout = planRecovery({
    mission, jobs: [job('D1_INITIAL', { state: 'FAILED', last_error: 'Request timed out after 300s' })],
  })
  assert.equal(timeout.action, 'RESUME')
  assert.equal(timeout.cause, 'TIMEOUT')
  assert.equal(timeout.code, 'RESUME_AFTER_TIMEOUT')
})

test('pérdida de evidencia y hallazgo bloqueante abortan y escalan', () => {
  const lost = planRecovery({
    mission, jobs: [job('D1_INITIAL')],
    evidenceBaseline: [`ev:${request}:D1_INITIAL`, `ev:${request}:D9_QA`],
  })
  assert.equal(lost.action, 'ABORT')
  assert.equal(lost.code, 'EVIDENCE_LOSS')
  assert.equal(lost.requires_human, true)
  assert.equal(lost.preserves_evidence, false)

  const blocked = planRecovery({
    mission, jobs: [job('D1_INITIAL', { state: 'FAILED', last_error: 'x' })],
    findings: [{ finding_id: 'f1', task_key: 'D9_QA', severity: 'BLOCKER', status: 'OPEN' }],
  })
  assert.equal(blocked.action, 'ABORT')
  assert.equal(blocked.code, 'BLOCKING_FINDING_OPEN')
  assert.equal(blocked.requires_human, true)
  assert.deepEqual(blocked.blocking_findings, ['f1'])
})

test('un fallo sin motivo no se reintenta a ciegas', () => {
  const unexplained = planRecovery({ mission, jobs: [job('D1_INITIAL', { state: 'FAILED', last_error: '' })] })
  assert.equal(unexplained.action, 'ESCALATE')
  assert.equal(unexplained.code, 'FAILURE_UNEXPLAINED')
  assert.equal(unexplained.requires_human, true)
})

test('nada que reanudar, trabajo en vuelo y cadena completa se declaran, no se inventan', () => {
  const notStarted = planRecovery({ mission, jobs: [] })
  assert.equal(notStarted.action, 'NONE')
  assert.equal(notStarted.code, 'NOTHING_TO_RECOVER')

  const inFlight = planRecovery({
    mission, jobs: [job('D1_INITIAL', { state: 'LEASED', lease_expires_at: '2099-01-01T00:00:00Z' })],
  })
  assert.equal(inFlight.action, 'NONE')
  assert.equal(inFlight.code, 'STILL_RUNNING')

  const complete = planRecovery({ mission, jobs: chainSuccess() })
  assert.equal(complete.action, 'NONE')
  assert.equal(complete.code, 'CHAIN_COMPLETE')
  assert.equal(complete.final_decision_required, true)

  assert.equal(planRecovery({}).code, 'MISSION_MISSING')
})

test('la clasificación del trabajo distingue estados y no confunde éxito con parcial', () => {
  assert.equal(classifyOutcome({}).cause, 'NOT_STARTED')
  // SUCCEEDED sin identidad acreditada NO es éxito: se clasifica aparte y no se da por bueno.
  assert.equal(classifyOutcome({ job: { state: 'SUCCEEDED' } }).cause, 'IDENTITY_UNACCREDITED')
  assert.equal(classifyOutcome({ job: { state: 'SUCCEEDED', result: VERIFIED_RESULT } }).cause, 'SUCCEEDED')
  assert.equal(classifyOutcome({ job: { state: 'FAILED' } }).cause, 'FAILED')
  assert.equal(classifyOutcome({ job: { state: 'FAILED', last_error: 'timed out' } }).timeout, true)
  assert.equal(classifyOutcome({ job: { state: 'UNKNOWN_STATE', result: { text: 'algo' } } }).cause, 'PARTIAL')
  assert.equal(classifyOutcome({ job: { state: 'LEASED', lease_expires_at: '2020-01-01T00:00:00Z' }, now: Date.parse('2026-01-01T00:00:00Z') }).cause, 'INTERRUPTED')
})

test('validateRecovery detecta planes de recuperación manipulados', () => {
  const resume = planRecovery({ mission, jobs: [job('D1_INITIAL', { state: 'FAILED', last_error: 'x' })] })
  assert.deepEqual(validateRecovery(resume), { ok: true, problems: [] })

  const forged = { ...resume, attempt: 5 }
  assert.ok(validateRecovery(forged).problems.includes('RETRY_LIMIT'))
  const zeroAttempt = { ...resume, attempt: 0 }
  assert.ok(validateRecovery(zeroAttempt).problems.includes('ATTEMPT_INVALID'))

  const executing = { ...resume, jobs_enqueued: 1, inference: 3 }
  assert.ok(validateRecovery(executing).problems.includes('RECOVERY_MUST_NOT_EXECUTE'))

  const silentAbort = { ...planRecovery({ mission, jobs: [job('D1_INITIAL', { state: 'FAILED' })] }), action: 'ABORT', requires_human: false }
  assert.ok(validateRecovery(silentAbort).problems.includes('ABORT_MUST_ESCALATE'))
  assert.ok(validateRecovery({ version: 'otra' }).problems.includes('RECOVERY_PLAN_INVALID'))
})

test('identidad no acreditada: captura ausente se reanuda exigiendo captura; contradicción se aborta', () => {
  assert.deepEqual(CAUSES, ['TIMEOUT', 'PARTIAL', 'INTERRUPTED', 'FAILED', 'IDENTITY'])
  assert.equal(identityStatusOf({ result: VERIFIED_RESULT }).status, 'VERIFIED')
  assert.equal(identityStatusOf({ result: { text: 'x' } }).status, 'NOT_EVIDENCED')
  assert.equal(identityStatusOf({
    result: { text: 'x', delegation: { delegation_verified: false, identity_status: 'MISMATCH' } },
  }).status, 'MISMATCH')

  const captureMissing = planRecovery({
    mission,
    jobs: [job('D1_INITIAL', { result: { text: 'resultado sin delegación' } })],
  })
  assert.equal(captureMissing.action, 'RESUME')
  assert.equal(captureMissing.code, 'RESUME_AFTER_IDENTITY_CAPTURE_MISSING')
  assert.equal(captureMissing.cause, 'IDENTITY')
  assert.equal(captureMissing.requires_human, true)
  assert.equal(captureMissing.requires_identity_capture, true)
  assert.equal(captureMissing.jobs_enqueued, 0)
  assert.equal(captureMissing.inference, 0)
  assert.deepEqual(validateRecovery(captureMissing), { ok: true, problems: [] })
  // Una reanudación de identidad sin captura nueva no es válida.
  assert.ok(validateRecovery({ ...captureMissing, requires_identity_capture: false }).problems.includes('IDENTITY_RESUME_WITHOUT_CAPTURE'))

  const mismatch = planRecovery({
    mission,
    jobs: [job('D1_INITIAL', {
      result: { text: 'x', delegation: { delegation_verified: false, identity_status: 'MISMATCH' } },
    })],
  })
  assert.equal(mismatch.action, 'ABORT')
  assert.equal(mismatch.code, 'IDENTITY_MISMATCH')
  assert.equal(mismatch.requires_human, true)
  assert.equal(mismatch.preserves_evidence, true)
  assert.deepEqual(validateRecovery(mismatch), { ok: true, problems: [] })

  // El segundo intento de identidad tampoco se propone.
  const second = planRecovery({
    mission,
    jobs: [job('D1_INITIAL', { result: { text: 'sin delegación' } })],
    recoveries: [{ task_key: 'D1_INITIAL', action: 'RESUMED' }],
  })
  assert.equal(second.action, 'ESCALATE')
  assert.equal(second.code, 'RETRY_LIMIT')
})
