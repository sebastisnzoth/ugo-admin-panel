// Las seis dimensiones de evidencia, separadas y sin derivarse entre sí.
//
// El error que estas pruebas impiden: dar por verificada una delegación porque el texto salió
// bien, o porque el modelo mencionó `spawn_teammate`. La identidad se acredita con el
// verificador; el transporte, con su traza; la calidad funcional, con una revisión
// independiente; la autorización, con una persona.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  DIMENSIONS, EVIDENCE_VERSION, TRANSPORT_TOOLS, assertIndependentDimensions, buildEvidence,
  classifyTransport, identityFromText,
} from '../../hive/worker/company-evidence.mjs'

const COMPLETE_TRACE = [
  { tool: 'spawn_teammate', completed: true, timed_out: false },
  { tool: 'wait_agent', completed: true, timed_out: false },
]
const VERIFIED_IDENTITY = { status: 'VERIFIED', verified: true, problems: [] }
const PASS_JUDGE = { verdict: 'PASS', evidence: { technical: { status: 'PASS' }, functional: { status: 'PENDING_INDEPENDENT_REVIEW' } } }

test('son seis dimensiones con nombre propio, sin atajos', () => {
  assert.equal(EVIDENCE_VERSION, 'company-evidence-v1')
  assert.deepEqual(DIMENSIONS, ['TRANSPORT', 'IDENTITY', 'TECHNICAL', 'FUNCTIONAL', 'AUDIT', 'HUMAN_AUTHORIZATION'])
  assert.deepEqual(TRANSPORT_TOOLS, ['spawn_teammate', 'wait_agent'])
})

test('el transporte se clasifica por su traza: completo, parcial, timeout o sin registro', () => {
  assert.equal(classifyTransport(COMPLETE_TRACE).status, 'COMPLETED')
  assert.equal(classifyTransport([]).status, 'NOT_RECORDED')
  const onlySpawn = classifyTransport([COMPLETE_TRACE[0]])
  assert.equal(onlySpawn.status, 'PARTIAL')
  assert.deepEqual(onlySpawn.missing, ['wait_agent'])
  const timeout = classifyTransport([{ tool: 'spawn_teammate', completed: true }, { tool: 'wait_agent', completed: false, timed_out: true }])
  assert.equal(timeout.status, 'TIMEOUT')
  assert.equal(timeout.partial, true)
  assert.equal(classifyTransport([{ tool: 'spawn_teammate', completed: false }]).status, 'INCOMPLETE')
})

test('sin transporte e identidad acreditados, la delegación NO está verificada', () => {
  const gap = buildEvidence({ identity: VERIFIED_IDENTITY, judge: PASS_JUDGE })
  assert.equal(gap.dimensions.transport.status, 'NOT_RECORDED')
  assert.equal(gap.dimensions.identity.status, 'VERIFIED')
  assert.equal(gap.delegation_verified, false)

  const noIdentity = buildEvidence({ transportTrace: COMPLETE_TRACE, judge: PASS_JUDGE })
  assert.equal(noIdentity.dimensions.identity.status, 'NOT_EVIDENCED')
  assert.equal(noIdentity.delegation_verified, false)

  const ok = buildEvidence({ transportTrace: COMPLETE_TRACE, identity: VERIFIED_IDENTITY, judge: PASS_JUDGE })
  assert.equal(ok.delegation_verified, true)
  assert.equal(ok.dimensions.technical.status, 'PASS')
  // Delegación verificada no es calidad funcional: sigue pendiente de revisión independiente.
  assert.equal(ok.dimensions.functional.status, 'PENDING_INDEPENDENT_REVIEW')
  assert.equal(ok.ready_for_human_decision, false)
})

test('una coincidencia textual no acredita identidad', () => {
  const textual = identityFromText('spawn_teammate completado; wait_agent completado; sesión 123; agente qa-director')
  assert.equal(textual.status, 'NOT_EVIDENCED')
  assert.equal(textual.verified, false)
  const evidence = buildEvidence({ transportTrace: COMPLETE_TRACE, identity: textual, judge: PASS_JUDGE })
  assert.equal(evidence.delegation_verified, false)
  assert.equal(evidence.dimensions.identity.status, 'NOT_EVIDENCED')
})

test('un rechazo técnico no se convierte en «calidad pendiente»', () => {
  const rejected = buildEvidence({ transportTrace: COMPLETE_TRACE, identity: VERIFIED_IDENTITY, judge: { verdict: 'REJECT', evidence: {} } })
  assert.equal(rejected.dimensions.technical.status, 'REJECT')
  assert.equal(rejected.ready_for_human_decision, false)
  // Y el estado funcional no se inventa a partir del rechazo.
  assert.equal(rejected.dimensions.functional.status, 'PENDING_INDEPENDENT_REVIEW')
})

test('la auditoría se declara no auditada hasta que hay hallazgos, y distingue limpia de con hallazgos', () => {
  const notAudited = buildEvidence({ transportTrace: COMPLETE_TRACE, identity: VERIFIED_IDENTITY, judge: PASS_JUDGE })
  assert.deepEqual(notAudited.dimensions.audit, { status: 'NOT_AUDITED', findings: 0, highest_severity: null })

  const clean = buildEvidence({ auditFindings: [{ status: 'CLOSED', severity: 'LOW' }] })
  assert.equal(clean.dimensions.audit.status, 'AUDITED_CLEAN')

  const withFindings = buildEvidence({
    auditFindings: [
      { status: 'OPEN', severity: 'MEDIUM' },
      { status: 'OPEN', severity: 'BLOCKER' },
    ],
  })
  assert.equal(withFindings.dimensions.audit.status, 'AUDITED_WITH_FINDINGS')
  assert.equal(withFindings.dimensions.audit.findings, 2)
  assert.equal(withFindings.dimensions.audit.highest_severity, 'BLOCKER')
})

test('la autorización humana sólo existe si hay una persona y no está revocada', () => {
  assert.equal(buildEvidence({ authorization: { mode: 'PENDING' } }).dimensions.human_authorization.status, 'PENDING')
  assert.equal(buildEvidence({ authorization: { mode: 'APPROVED', decided_by: '   ' } }).dimensions.human_authorization.status, 'PENDING')
  const approved = buildEvidence({ authorization: { mode: 'APPROVED', decided_by: 'superadmin' } })
  assert.equal(approved.dimensions.human_authorization.status, 'APPROVED')
  assert.equal(approved.dimensions.human_authorization.decided_by, 'superadmin')
  const revoked = buildEvidence({ authorization: { mode: 'APPROVED', decided_by: 'superadmin', revoked_at: '2026-12-01T00:00:00Z' } })
  assert.equal(revoked.dimensions.human_authorization.status, 'REVOKED')
})

test('«listo para una persona» exige las cinco condiciones y nunca concede nada', () => {
  const ready = buildEvidence({
    transportTrace: COMPLETE_TRACE,
    identity: VERIFIED_IDENTITY,
    judge: PASS_JUDGE,
    independentReview: { status: 'VERIFIED', evaluator: 'qa-director' },
    auditFindings: [{ status: 'CLOSED', severity: 'LOW' }],
  })
  assert.equal(ready.dimensions.functional.status, 'VERIFIED')
  assert.equal(ready.ready_for_human_decision, true)
  assert.equal(ready.grants_authorization, false)
  assert.deepEqual(assertIndependentDimensions(ready), { ok: true, problems: [] })

  // Si falta una sola condición, deja de estar listo. Cada caso se construye entero: no se
  // «quita» un campo de otro caso, porque un spread con la clave ausente no borra nada.
  const complete = {
    transportTrace: COMPLETE_TRACE, identity: VERIFIED_IDENTITY, judge: PASS_JUDGE,
    independentReview: { status: 'VERIFIED' }, auditFindings: [{ status: 'CLOSED' }],
  }
  const partials = {
    'sin transporte': { ...complete, transportTrace: [] },
    'sin identidad': { ...complete, identity: { status: 'NOT_EVIDENCED', verified: false, problems: ['IDENTITY_EVIDENCE_MISSING'] } },
    'sin calidad funcional': { ...complete, independentReview: { status: 'REVIEW_REQUIRED' } },
    'sin auditoría': { ...complete, auditFindings: [] },
    'auditoría con hallazgo abierto': { ...complete, auditFindings: [{ status: 'OPEN', severity: 'HIGH' }] },
    'autorización ya decidida': { ...complete, authorization: { mode: 'APPROVED', decided_by: 'superadmin' } },
  }
  for (const [label, input] of Object.entries(partials)) {
    const partial = buildEvidence(input)
    assert.equal(partial.ready_for_human_decision, false, label)
  }
})

test('assertIndependentDimensions detecta una dimensión «arreglada» desde otra', () => {
  const honest = buildEvidence({ transportTrace: COMPLETE_TRACE, identity: VERIFIED_IDENTITY, judge: PASS_JUDGE })
  assert.deepEqual(assertIndependentDimensions(honest), { ok: true, problems: [] })

  const forged = structuredClone(honest)
  forged.delegation_verified = true
  forged.dimensions.identity.status = 'NOT_EVIDENCED'
  assert.ok(assertIndependentDimensions(forged).problems.includes('DELEGATION_VERIFIED_WITHOUT_IDENTITY'))

  const forged2 = structuredClone(honest)
  forged2.ready_for_human_decision = true
  assert.ok(assertIndependentDimensions(forged2).problems.includes('READY_WITHOUT_FUNCTIONAL_VERIFICATION'))
  assert.ok(assertIndependentDimensions(forged2).problems.includes('READY_WITHOUT_AUDIT'))

  const forged3 = structuredClone(honest)
  forged3.grants_authorization = true
  assert.ok(assertIndependentDimensions(forged3).problems.includes('EVIDENCE_CANNOT_GRANT_AUTHORIZATION'))

  const incomplete = structuredClone(honest)
  delete incomplete.dimensions.audit
  assert.ok(assertIndependentDimensions(incomplete).problems.includes('DIMENSION_MISSING:audit'))
})
