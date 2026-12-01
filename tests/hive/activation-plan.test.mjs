import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACTIVATION_GROUPS, DEPARTMENT_AGENT, departmentReadiness, nextActivationStep, activationSummary,
} from '../../hive/worker/activation-plan.mjs'

const ALL = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]
const agentsOf = (operative = [], extra = {}) => Object.entries(DEPARTMENT_AGENT).map(([id, agent_key]) => ({
  agent_key,
  department_id: Number(id),
  state: extra[agent_key] ?? (operative.includes(Number(id)) ? 'OPERATIVE' : 'REGISTERED'),
}))
const profilesOf = (missing = []) => ALL
  .filter(id => !missing.includes(id))
  .map(id => ({ knowledge_key: `department-${id}`, revision: 1, department_id: id, kind: 'PROFILE' }))
const evidenceFor = (ids = []) => ids.map(id => ({ department_id: id, job_id: `job-${id}`, state: 'SUCCEEDED', delegation_verified: true }))

test('los grupos de activación son los tres declarados y cubren los 13 departamentos', () => {
  const covered = [...ACTIVATION_GROUPS.A, ...ACTIVATION_GROUPS.B, ...ACTIVATION_GROUPS.C].sort((a, b) => a - b)
  assert.deepEqual(covered, ALL)
  assert.deepEqual(ACTIVATION_GROUPS.A, [1, 9, 8, 14])
  assert.deepEqual(ACTIVATION_GROUPS.B, [2, 3, 4, 6, 12])
  assert.deepEqual(ACTIVATION_GROUPS.C, [7, 10, 5, 11])
})

test('un departamento sin perfil queda BLOQUEADO, nunca "listo"', () => {
  const row = departmentReadiness({ department_id: 9, agents: agentsOf(), profiles: profilesOf([9]) })
  assert.equal(row.readiness, 'BLOCKED')
  assert.ok(row.blockers.includes('PROFILE_MISSING'))
  assert.equal(row.capability_evidence, false)
})

test('un agente deshabilitado no se activa ni se declara operativo', () => {
  const row = departmentReadiness({
    department_id: 8,
    agents: agentsOf([], { 'software-engineering-agent': 'DISABLED' }),
    profiles: profilesOf(),
  })
  assert.equal(row.readiness, 'BLOCKED')
  assert.ok(row.blockers.includes('AGENT_DISABLED'))
})

test('sin evidencia de un trabajo real, el departamento no se considera demostrado', () => {
  const noEvidence = departmentReadiness({ department_id: 7, agents: agentsOf([7]), profiles: profilesOf() })
  assert.equal(noEvidence.operational, true)
  assert.equal(noEvidence.capability_evidence, false)
  assert.equal(noEvidence.readiness, 'READY_TO_ACTIVATE')

  const withEvidence = departmentReadiness({ department_id: 7, agents: agentsOf([7]), profiles: profilesOf(), evidence: evidenceFor([7]) })
  assert.equal(withEvidence.capability_evidence, true)
  assert.equal(withEvidence.readiness, 'DEMONSTRATED')
})

test('un trabajo SUCCEEDED sin delegación verificada no demuestra capacidad', () => {
  const evidence = [{ department_id: 9, job_id: 'job-9', state: 'SUCCEEDED', delegation_verified: false }]
  const row = departmentReadiness({ department_id: 9, agents: agentsOf([9]), profiles: profilesOf(), evidence })
  assert.equal(row.capability_evidence, false)
})

test('el cupo agotado pide subir la cuota; no la sube solo', () => {
  const step = nextActivationStep({
    departments: ALL,
    agents: agentsOf([1]),
    profiles: profilesOf(),
    evidence: evidenceFor([7]),
    max_operative: 1,
  })
  assert.equal(step.action, 'RAISE_QUOTA_REQUIRED')
  assert.match(step.reason, /1\/1|cupo/)
})

test('el siguiente paso es activar el primer agente del grupo A sin dependencias', () => {
  const step = nextActivationStep({ departments: ALL, agents: agentsOf([1]), profiles: profilesOf(), max_operative: 3 })
  assert.equal(step.action, 'ACTIVATE_AGENT')
  // D9 (QA) es el primero por orden del grupo A que no es D1 ya operativo.
  assert.equal(step.group, 'A')
  assert.equal(step.department_id, 9)
  assert.equal(step.agent_key, 'qa-director')
})

test('el grupo B no se abre si el grupo A no demostró nada', () => {
  const step = nextActivationStep({
    departments: ALL,
    agents: agentsOf([1, 9, 8, 14]),
    profiles: profilesOf(),
    evidence: [],
    max_operative: 9,
  })
  assert.equal(step.action, 'BLOCKED_NO_EVIDENCE')
  assert.equal(step.group, 'A')
})

test('el grupo B se abre cuando el grupo A tiene una capacidad demostrada', () => {
  const step = nextActivationStep({
    departments: ALL,
    agents: agentsOf([1, 9, 8, 14]),
    profiles: profilesOf(),
    evidence: evidenceFor([9]),
    max_operative: 9,
  })
  assert.equal(step.action, 'ACTIVATE_AGENT')
  assert.equal(step.group, 'B')
  assert.equal(step.department_id, 2)
})

test('el grupo C no se abre si el B está activado pero sin evidencia', () => {
  const step = nextActivationStep({
    departments: ALL,
    agents: agentsOf([1, 9, 8, 14, 2, 3, 4, 6, 12]),
    profiles: profilesOf(),
    evidence: evidenceFor([9]),
    max_operative: 20,
  })
  assert.equal(step.action, 'BLOCKED_NO_EVIDENCE')
  assert.equal(step.group, 'B')
})

test('faltan perfiles en un grupo: se declara qué falta en lugar de activar a ciegas', () => {
  const step = nextActivationStep({
    departments: ALL,
    agents: agentsOf([1, 9, 8, 14]),
    profiles: profilesOf([2, 3, 4, 6, 12]),
    evidence: evidenceFor([9]),
    max_operative: 9,
  })
  assert.equal(step.action, 'BLOCKED_MISSING_INPUTS')
  assert.equal(step.group, 'B')
  assert.ok(step.blockers.includes('PROFILE_MISSING'))
})

test('el resumen por grupo cuenta sólo evidencia real', () => {
  const summary = activationSummary({
    departments: ALL,
    agents: agentsOf([1, 9]),
    profiles: profilesOf(),
    evidence: evidenceFor([1]),
    max_operative: 4,
  })
  assert.equal(summary.groups.A.departments, 4)
  assert.equal(summary.groups.A.operative, 2)
  assert.equal(summary.groups.A.demonstrated, 1)
  assert.equal(summary.groups.B.operative, 0)
  assert.equal(summary.readiness.length, 13)
  assert.ok(summary.next)
})

test('ningún departamento fuera del canon entra en el plan', () => {
  const step = nextActivationStep({ departments: [13], agents: agentsOf(), profiles: profilesOf(), max_operative: 5 })
  assert.notEqual(step.action, 'ACTIVATE_AGENT')
})
