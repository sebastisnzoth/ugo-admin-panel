// Colaboración entre los 13 departamentos: traspasos, hallazgos, mejoras y escalamiento.
//
// Nada de esto activa agentes ni autoriza nada. Lo que se prueba es que la colaboración sea
// posible y acotada: dependencias reales de la carta, orden topológico, sin bucles, con
// evidencia obligatoria en hallazgos y con la decisión final siempre humana.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import {
  HANDOFF_KINDS, MAX_HANDOFFS_PER_PAIR, escalateToSuperAdmin, handoff, planCollaboration,
  proposeImprovement, raiseFinding, validateCollaboration,
} from '../../hive/worker/company-collaboration.mjs'

test('los 13 departamentos pueden colaborar en un plan sin activar a nadie', () => {
  const plan = planCollaboration({ departmentIds: DEPARTMENTS.map(department => department.id), prompt: 'auditoría integral', requestId: 'collab-1' })
  assert.equal(plan.mode, 'PLAN_ONLY')
  assert.equal(plan.status, 'REVIEW_MULTI_DEPARTMENT')
  assert.equal(plan.execution_authorized, false)
  assert.equal(plan.activates_agents, false)
  assert.equal(plan.inference, 0)
  assert.equal(plan.jobs_enqueued, 0)
  assert.equal(plan.tasks.length, 13)
  assert.equal(plan.order.length, 13)
  for (const task of plan.tasks) {
    assert.equal(task.activates_agent, false)
    assert.equal(task.execution_authorized, false)
    assert.ok(task.profile_key.startsWith('department-'))
    assert.notEqual(task.task_id, undefined)
  }
  // El orden topológico empieza por el único que no depende de nadie (D1)…
  assert.equal(plan.order[0], 'D1')
  // …y Producto (D12) va después de QA (D9), como dice la carta.
  assert.ok(plan.order.indexOf('D9') < plan.order.indexOf('D12'))
  assert.deepEqual(validateCollaboration({ plan }), { version: 'company-collaboration-v1', ok: true, problems: [] })
})

test('identificadores deterministas y dependencias recortadas a los participantes', () => {
  const first = planCollaboration({ departmentIds: [1, 7, 9], requestId: 'collab-2' })
  const second = planCollaboration({ departmentIds: [1, 7, 9], requestId: 'collab-2' })
  assert.deepEqual(first.tasks.map(task => task.task_id), second.tasks.map(task => task.task_id))
  assert.notDeepEqual(planCollaboration({ departmentIds: [1, 7, 9], requestId: 'collab-3' }).tasks.map(task => task.task_id),
    first.tasks.map(task => task.task_id))
  // D12 no participa: aunque la carta diga que depende de D12, no se declara una dependencia
  // hacia algo que no está en el plan.
  for (const task of first.tasks) {
    for (const dependency of task.depends_on) {
      assert.ok(first.departments.includes(Number(dependency.slice(1))), `${task.task_key} depende de ${dependency}, fuera del plan`)
    }
  }
})

test('un plan inválido se declara bloqueado, no se completa a mano', () => {
  const unknown = planCollaboration({ departmentIds: [1, 99] })
  assert.equal(unknown.status, 'BLOCKED')
  assert.ok(unknown.problems.includes('UNKNOWN_DEPARTMENT:D99'))
  assert.equal(planCollaboration({ departmentIds: [] }).status, 'BLOCKED')
})

test('traspasos válidos y los cinco tipos declarados', () => {
  assert.deepEqual(HANDOFF_KINDS, ['REQUEST_COLLABORATION', 'DELIVER_RESULT', 'RAISE_FINDING', 'PROPOSE_IMPROVEMENT', 'ESCALATE'])
  const requested = handoff({ kind: 'REQUEST_COLLABORATION', from: 1, to: 9, reason: 'definir aceptación' })
  assert.equal(requested.error, undefined)
  assert.equal(requested.activates_agent, false)
  assert.equal(requested.grants_authorization, false)
  assert.equal(requested.from_department, 'Dirección Ejecutiva')
  assert.match(requested.handoff_id, /^handoff-[0-9a-f]{20}$/)
  // Determinista para el mismo estado previo.
  assert.equal(handoff({ kind: 'REQUEST_COLLABORATION', from: 1, to: 9, reason: 'x' }).handoff_id,
    handoff({ kind: 'REQUEST_COLLABORATION', from: 1, to: 9, reason: 'x' }).handoff_id)
})

test('traspasos rechazados: mismo departamento, sin motivo, sin evidencia, en bucle o al límite', () => {
  assert.equal(handoff({ kind: 'REQUEST_COLLABORATION', from: 9, to: 9, reason: 'x' }).error, 'SELF_COLLABORATION')
  assert.equal(handoff({ kind: 'REQUEST_COLLABORATION', from: 1, to: 9 }).error, 'REASON_REQUIRED')
  assert.equal(handoff({ kind: 'NOPE', from: 1, to: 9, reason: 'x' }).error, 'HANDOFF_KIND_INVALID')
  assert.equal(handoff({ kind: 'RAISE_FINDING', from: 9, to: 1, reason: 'x' }).error, 'FINDING_WITHOUT_EVIDENCE')
  assert.equal(handoff({ kind: 'RAISE_FINDING', from: 9, to: 1, reason: 'x', evidence_ref: 'ev:1', severity: 'GRAVE' }).error, 'FINDING_SEVERITY_INVALID')
  assert.equal(handoff({ kind: 'PROPOSE_IMPROVEMENT', from: 9, to: 1, reason: 'x' }).error, 'IMPROVEMENT_WITHOUT_FINDING')
  // Bucle: el par inverso ya existe.
  const prior = [{ kind: 'REQUEST_COLLABORATION', from: 9, to: 1 }]
  assert.equal(handoff({ kind: 'REQUEST_COLLABORATION', from: 1, to: 9, reason: 'x', prior }).error, 'HANDOFF_CYCLE')
  // Límite del par.
  const exhausted = Array.from({ length: MAX_HANDOFFS_PER_PAIR }, () => ({ kind: 'DELIVER_RESULT', from: 9, to: 1 }))
  assert.equal(handoff({ kind: 'DELIVER_RESULT', from: 9, to: 1, reason: 'x', prior: exhausted }).error, 'HANDOFF_LIMIT')
})

test('escalar respeta la carta y nunca a un par sin autoridad', () => {
  // D9 escala al Super Admin: puede dirigirse a D1 (ejecutivo) o a D14 (auditoría).
  assert.equal(escalateToSuperAdmin({ departmentId: 9, subject: 'identidad dudosa', evidence_refs: ['ev:x'] }).error, undefined)
  const toAudit = handoff({ kind: 'ESCALATE', from: 9, to: 14, reason: 'evidencia contradictoria' })
  assert.equal(toAudit.error, undefined)
  // D9 no puede escalar a D7: Finanzas no decide sobre QA.
  assert.equal(handoff({ kind: 'ESCALATE', from: 9, to: 7, reason: 'x' }).error, 'ESCALATION_TARGET_CANNOT_DECIDE')
  // Sin evidencia no hay escalamiento: sería una alarma sin expediente.
  assert.equal(escalateToSuperAdmin({ departmentId: 9, subject: 'x', evidence_refs: [] }).error, 'ESCALATION_WITHOUT_EVIDENCE')
  const escalation = escalateToSuperAdmin({ departmentId: 14, subject: 'autorización ausente', evidence_refs: ['ev:a', 'ev:b'], severity: 'HIGH' })
  assert.equal(escalation.to, 'SUPER_ADMIN')
  assert.equal(escalation.status, 'AWAITING_HUMAN')
  assert.equal(escalation.decided_by, null)
  assert.equal(escalation.decision, null)
})

test('hallazgos y mejoras: con evidencia, sin cierre automático', () => {
  const finding = raiseFinding({ departmentId: 9, task_key: 'D9_QA', detail: 'control 2 sin prueba negativa', severity: 'MEDIUM', evidence_ref: 'ev:collab-1:D9_QA' })
  assert.equal(finding.error, undefined)
  assert.equal(finding.status, 'OPEN')
  assert.equal(finding.closed_by, null)
  assert.equal(finding.source, 'D9')
  assert.equal(raiseFinding({ departmentId: 9, detail: 'x', severity: 'MEDIUM' }).error, 'FINDING_WITHOUT_EVIDENCE')
  assert.equal(raiseFinding({ departmentId: 99, detail: 'x', severity: 'MEDIUM', evidence_ref: 'ev:x' }).error, 'DEPARTMENT_UNKNOWN')

  const improvement = proposeImprovement({ departmentId: 8, finding, proposal: 'agregar prueba negativa al control 2' })
  assert.equal(improvement.error, undefined)
  assert.equal(improvement.finding_id, finding.finding_id)
  assert.equal(improvement.status, 'PROPOSED')
  assert.equal(improvement.approved_by, null)
  assert.equal(proposeImprovement({ departmentId: 8, proposal: 'sin hallazgo' }).error, 'IMPROVEMENT_WITHOUT_FINDING')
})

test('validateCollaboration detecta registros que rompen las reglas', () => {
  const finding = raiseFinding({ departmentId: 9, task_key: 'D9_QA', detail: 'hallazgo', severity: 'LOW', evidence_ref: 'ev:1' })
  const improvement = proposeImprovement({ departmentId: 8, finding, proposal: 'mejora' })
  const escalation = escalateToSuperAdmin({ departmentId: 9, subject: 'tema', evidence_refs: ['ev:1'] })
  const plan = planCollaboration({ departmentIds: [1, 8, 9], requestId: 'collab-4' })

  assert.deepEqual(validateCollaboration({ plan, findings: [finding], improvements: [improvement], escalations: [escalation] }),
    { version: 'company-collaboration-v1', ok: true, problems: [] })

  const broken = validateCollaboration({
    plan: { ...plan, execution_authorized: true, activates_agents: true, inference: 1 },
    handoffs: [{ handoff_id: 'h1', kind: 'REQUEST_COLLABORATION', from: 9, to: 9, activates_agent: false, grants_authorization: true }],
    findings: [{ finding_id: 'f1', severity: 'LOW', status: 'CLOSED' }],
    improvements: [{ improvement_id: 'i1', finding_id: 'no-existe', status: 'APPROVED' }],
    escalations: [{ escalation_id: 'e1', to: 'D7', evidence_refs: [], decision: 'APROBADO' }],
  })
  assert.equal(broken.ok, false)
  for (const code of [
    'PLAN_EXECUTION_AUTHORIZED', 'PLAN_ACTIVATES_AGENTS', 'PLAN_INFERENCE_NOT_ZERO',
    'SELF_COLLABORATION:h1', 'HANDOFF_GRANTS_AUTHORIZATION:h1',
    'FINDING_WITHOUT_EVIDENCE:f1', 'FINDING_CLOSED_WITHOUT_OWNER:f1',
    'IMPROVEMENT_WITHOUT_FINDING:i1', 'IMPROVEMENT_APPROVED_WITHOUT_OWNER:i1',
    'ESCALATION_NOT_HUMAN:e1', 'ESCALATION_WITHOUT_EVIDENCE:e1', 'ESCALATION_DECIDED_WITHOUT_PERSON:e1',
  ]) {
    assert.ok(broken.problems.includes(code), `falta ${code} en ${broken.problems.join(',')}`)
  }
})
