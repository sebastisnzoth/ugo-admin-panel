// Estado de la empresa para la consola: real, con UNKNOWN explícito y sin simulación.
//
// La regla que estas pruebas protegen: un departamento sin censo NO está "registrado" ni
// "operativo"; está sin dato. Un coste sin medición es UNKNOWN, nunca 0. Y una vista no puede
// conceder autorización.
//
// Los datos de censo de estas pruebas son SINTÉTICOS y se declaran como tales: no representan
// una lectura del entorno TEST.

import test from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import {
  AGENT_STATES, COMPANY_STATE_VERSION, buildCompanyView, validateCompanyView,
} from '../../hive/worker/company-state.mjs'

const OPERATIVE = new Set([1])
const SYNTHETIC_SNAPSHOT = {
  environment: 'TEST',
  generated_at: '2026-12-01T00:00:00.000Z',
  plan_execution_authorized: false,
  emergency: { stop: false },
  // SINTÉTICO: reproduce la forma de `normalizeSnapshot`, no es una lectura real.
  departments: DEPARTMENTS.map(department => ({
    id: department.id, key: department.key, name: department.name,
    agents_total: 3, operative: OPERATIVE.has(department.id) ? 1 : 0,
    connected: 0, registered: OPERATIVE.has(department.id) ? 0 : 3, disabled: 0,
  })),
  activation: DEPARTMENTS.map(department => ({
    department_id: department.id,
    name: department.name,
    agent_key: department.agent_key,
    agent_state: OPERATIVE.has(department.id) ? 'OPERATIVE' : 'REGISTERED',
    profile: { key: department.profile_key, revision: 1 },
    succeeded_jobs: department.id === 1 ? 4 : 0,
  })),
}

const mission = buildCompanyMission({
  requestId: 'state-1',
  catalog: DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state: 'REGISTERED' })),
  knowledge: DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE' })),
})

test('sin instantánea, todos los estados son UNKNOWN y nada se declara operativo', () => {
  const view = buildCompanyView()
  assert.equal(view.version, COMPANY_STATE_VERSION)
  assert.equal(view.snapshot_source, 'NO_DATA')
  assert.equal(view.departments_total, 13)
  assert.equal(view.departments_operative, 0)
  for (const department of view.departments) {
    assert.equal(department.agent_state, 'UNKNOWN')
    assert.equal(department.state_source, 'NO_DATA')
    assert.equal(department.evidence_state, 'NO_EVIDENCE')
    assert.equal(department.succeeded_jobs, null)
  }
  assert.equal(view.costs.state, 'UNKNOWN')
  assert.equal(view.costs.spent, null)
  assert.equal(view.grants_authorization, false)
  assert.deepEqual(validateCompanyView(view), { ok: true, problems: [] })
})

test('con instantánea, el estado sale del censo y se marca su origen', () => {
  const view = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, mission })
  assert.equal(view.snapshot_source, 'SNAPSHOT')
  assert.equal(view.departments_operative, 1)
  for (const department of view.departments) {
    assert.ok(AGENT_STATES.includes(department.agent_state))
    assert.equal(department.state_source, 'SNAPSHOT')
    assert.equal(department.agent_state, OPERATIVE.has(department.id) ? 'OPERATIVE' : 'REGISTERED')
  }
  const d1 = view.departments.find(department => department.id === 1)
  assert.equal(d1.evidence_state, 'HAS_EVIDENCE')
  assert.equal(d1.succeeded_jobs, 4)
  // Los otros doce no tienen trabajo real demostrado.
  assert.equal(view.departments_with_evidence, 1)
  assert.deepEqual(validateCompanyView(view), { ok: true, problems: [] })
})

test('la cadena de supervisión se muestra completa y la compuerta humana espera a una persona', () => {
  const view = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, mission })
  assert.deepEqual(view.supervision.map(step => step.task_key),
    ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  const gate = view.supervision.at(-1)
  assert.equal(gate.kind, 'HUMAN_GATE')
  assert.equal(gate.department_id, null)
  assert.equal(gate.agent_key, null)
  assert.equal(gate.awaiting_human, true)
  assert.equal(gate.evidence_ref_exists, true)
  // D1 aparece dos veces con estado propio, no fusionado.
  const d1Steps = view.supervision.filter(step => step.department_id === 1)
  assert.deepEqual(d1Steps.map(step => step.task_key), ['D1_INITIAL', 'D1_FINAL'])
  assert.equal(d1Steps[0].evidence_ref_exists, d1Steps[1].evidence_ref_exists)
  assert.notEqual(mission.tasks[0].evidence_ref, mission.tasks[3].evidence_ref)
})

test('los bloqueos se explican: agentes no operativos y compuerta humana', () => {
  const view = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, mission })
  // D9 y D14 están REGISTERED: eso es una ROTACIÓN pendiente, no un bloqueo (etapa 15).
  const rotations = view.rotation_required.map(item => `${item.department_id}:${item.reason}`)
  assert.ok(rotations.includes('9:ROTATION_REQUIRED'), rotations.join(','))
  assert.ok(rotations.includes('14:ROTATION_REQUIRED'), rotations.join(','))
  assert.equal(view.blocking.filter(item => String(item.reason).startsWith('AGENT_')).length, 0)
  assert.equal(view.preparation.departments_rotatable >= 2, true)
  assert.equal(view.preparation.requires_all_operative_to_prepare, false)
  assert.equal(view.mission.authorization.mode, 'PENDING')
  assert.equal(view.mission.execution_authorized, false)
})

test('las autorizaciones pendientes salen de los planes reales, no de una lista inventada', () => {
  const plans = [
    { request_id: 'p1', prompt: 'plan autorizado', authorization: { mode: 'APPROVED', approved_by: 'superadmin' }, readiness: [{}, {}] },
    { request_id: 'p2', prompt: 'plan pendiente', authorization: null, readiness: [{}] },
    { request_id: 'p3', prompt: 'plan revocado', authorization: { mode: 'REVOKED' }, readiness: [] },
  ]
  const view = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, mission, plans })
  assert.deepEqual(view.pending_authorizations.map(item => item.request_id), ['p2', 'p3'])
  assert.deepEqual(view.pending_authorizations.map(item => item.mode), ['PENDING', 'REVOKED'])
  assert.equal(view.pending_authorizations[0].source, 'PLAN')
})

test('el coste desconocido se declara desconocido y nunca se pinta como cero', () => {
  const unknown = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, costs: null })
  assert.equal(unknown.costs.state, 'UNKNOWN')
  assert.equal(unknown.costs.spent, null)
  assert.equal(unknown.costs.reason.length > 0, true)

  const partial = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, costs: { limit: 5 } })
  assert.equal(partial.costs.state, 'PARTIAL')
  assert.equal(partial.costs.spent, null)
  assert.equal(partial.costs.limit, 5)

  const known = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, costs: { spent: 0.42, limit: 5, currency: 'USD' } })
  assert.equal(known.costs.state, 'KNOWN')
  assert.equal(known.costs.spent, 0.42)
})

test('validateCompanyView rechaza una vista que inventa una empresa', () => {
  const view = buildCompanyView({ snapshot: SYNTHETIC_SNAPSHOT, mission })
  assert.deepEqual(validateCompanyView(view), { ok: true, problems: [] })

  // Estado operativo sin censo.
  const noSnapshot = buildCompanyView()
  const lie = { ...noSnapshot, departments_operative: 3 }
  assert.ok(validateCompanyView(lie).problems.includes('OPERATIVE_WITHOUT_SNAPSHOT'))

  // Estado distinto de UNKNOWN con origen NO_DATA.
  const forged = structuredClone(view)
  forged.departments[3].state_source = 'NO_DATA'
  assert.ok(validateCompanyView(forged).problems.some(problem => problem.startsWith('STATE_WITHOUT_SNAPSHOT')))

  // UNKNOWN con origen distinto de NO_DATA.
  const forged2 = structuredClone(view)
  forged2.departments[3].agent_state = 'UNKNOWN'
  assert.ok(validateCompanyView(forged2).problems.some(problem => problem.startsWith('UNKNOWN_STATE_WITH_SOURCE')))

  // Evidencia declarada sin trabajos.
  const forged3 = structuredClone(view)
  forged3.departments[5].evidence_state = 'HAS_EVIDENCE'
  forged3.departments[5].succeeded_jobs = 0
  assert.ok(validateCompanyView(forged3).problems.some(problem => problem.startsWith('EVIDENCE_CLAIM_WITHOUT_JOBS')))

  // Coste UNKNOWN con valor.
  const forged4 = structuredClone(view)
  forged4.costs = { state: 'UNKNOWN', spent: 1, limit: null, currency: 'USD' }
  assert.ok(validateCompanyView(forged4).problems.includes('UNKNOWN_COST_WITH_VALUE'))

  // Cadena alterada.
  const forged5 = structuredClone(view)
  forged5.supervision = forged5.supervision.filter(step => step.task_key !== 'SUPER_ADMIN')
  assert.ok(validateCompanyView(forged5).problems.includes('SUPERVISION_CHAIN_MISMATCH'))

  // Una vista que pretende conceder autorización.
  const forged6 = { ...view, grants_authorization: true }
  assert.ok(validateCompanyView(forged6).problems.includes('VIEW_CANNOT_GRANT_AUTHORIZATION'))
})

test('los hallazgos de QA y Auditoría se muestran con origen y gravedad, sin degradar', () => {
  const view = buildCompanyView({
    snapshot: SYNTHETIC_SNAPSHOT,
    findings: [
      { source: 'D9', severity: 'MEDIUM', task_key: 'D9_QA', detail: 'control 2 sin prueba negativa', evidence_ref: 'ev:state-1:D9_QA' },
      { source: 'D14', severity: 'HIGH', task_key: 'D14_AUDIT', detail: 'identidad no acreditada en D9_QA' },
    ],
  })
  assert.equal(view.findings.length, 2)
  assert.deepEqual(view.findings.map(item => item.source), ['D9', 'D14'])
  assert.deepEqual(view.findings.map(item => item.severity), ['MEDIUM', 'HIGH'])
  assert.equal(view.findings[0].evidence_ref, 'ev:state-1:D9_QA')
  assert.equal(view.findings[1].evidence_ref, null)
})
