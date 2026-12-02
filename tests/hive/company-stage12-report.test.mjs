// El informe de la etapa 12 tiene que decir la verdad: 13 departamentos con capacidades, una
// rotación que conserva a hugo, un ensayo integral con sus modos de ejecución y ningún dato
// declarado como aplicado sin serlo.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildReport, render, MIGRATION } from '../../scripts/hive/company-stage12-report.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { OPERATIVE_LIMIT, PROTECTED_AGENT } from '../../hive/worker/company-routing.mjs'

const report = buildReport()

test('los 13 departamentos están, con agente, perfil y capacidades', () => {
  assert.equal(report.departments.length, 13)
  assert.deepEqual(report.departments.map(department => department.id), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14])
  for (const department of report.departments) {
    assert.ok(department.capabilities.length >= 2, `D${department.id} sin capacidades`)
    assert.ok(department.responsibilities >= 3, `D${department.id} con carta incompleta`)
    assert.match(department.agent_key, /^[a-z0-9-]+$/)
    assert.match(department.profile_key, /^department-[a-z]+$/)
    assert.ok(['REGISTERED', 'OPERATIVE'].includes(department.declared_state))
    // La vía de escalamiento es la de la carta: la persona, o D1 como supervisor directo.
    assert.ok(['D1', 'SUPER_ADMIN'].includes(department.escalation), `D${department.id} sin vía de escalamiento`)
  }
  // Sólo Dirección ejecutiva supervisa; QA y Auditoría son independientes y no supervisan.
  const supervisors = report.departments.filter(department => department.supervises.length > 0)
  assert.deepEqual(supervisors.map(department => department.id), [1])
  for (const id of [9, 14]) {
    const department = report.departments.find(item => item.id === id)
    assert.equal(department.independent, true)
    assert.deepEqual(department.supervises, [])
  }
  assert.equal(report.charter.ok, true)
})

test('la rotación declara el techo, protege a hugo y no activa a nadie', () => {
  assert.equal(report.rotation.limit, OPERATIVE_LIMIT)
  assert.equal(report.rotation.protected_agent, PROTECTED_AGENT)
  assert.equal(report.rotation.activates_agents, false)
  assert.deepEqual(report.rotation.steps.map(step => step.task_key), ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
  const rotations = report.rotation.steps.filter(step => step.rotation)
  assert.ok(rotations.length >= 1)
  for (const step of rotations) {
    assert.equal(step.rotation.keeps_hugo, true)
    assert.equal(step.rotation.activates_agent, false)
    assert.equal(step.rotation.grants_authorization, false)
    assert.equal(step.rotation.previous_agent, 'executive-orchestrator')
  }
  assert.deepEqual(report.rotation.problems, [])
})

test('el informe no declara aplicado lo que no verificó', () => {
  assert.equal(report.migration.file, MIGRATION)
  assert.equal(report.migration.applied_here, false)
  assert.equal(report.migration.applied_in_neon, 'UNKNOWN')
  assert.equal(report.readiness.executable, false, 'el plan no se declara ejecutable')
  assert.equal(report.recovery.inference, 0)
  assert.equal(report.recovery.jobs_enqueued, 0)
  assert.equal(report.collaboration.activates_agents, false)
  assert.ok(report.not_covered.length >= 3)
  assert.ok(report.not_covered.some(item => /Neon TEST/.test(item)))
  assert.ok(report.not_covered.some(item => /Harness/.test(item)))
})

test('el ensayo integral final enumera los casos negativos y separa lo offline de lo que no', () => {
  const names = report.final_test.map(step => step.name)
  for (const required of ['charter', 'mission_plan', 'controls', 'rotation', 'recovery',
    'persistence_schema', 'console_read_auth', 'final_decision_separation', 'worker_lease_context',
    'neon_test_application', 'real_chain_execution']) {
    assert.ok(names.includes(required), `falta el paso ${required}`)
  }
  const modes = new Set(report.final_test.map(step => step.mode))
  assert.deepEqual([...modes].sort(), ['OFFLINE', 'POSTGRES_LOCAL', 'REQUIRES_HARNESS', 'REQUIRES_NEON'])
  // Los pasos que dependen de base o de ejecución real se declaran como tales, no como hechos.
  const neon = report.final_test.find(step => step.name === 'neon_test_application')
  assert.equal(neon.mode, 'REQUIRES_NEON')
  const harness = report.final_test.find(step => step.name === 'real_chain_execution')
  assert.match(harness.proves, /no ejecutada/)
})

test('el informe legible nombra los 13 departamentos y no inventa estados', () => {
  const text = render(report)
  for (const department of DEPARTMENTS) assert.ok(text.includes(department.name), `falta ${department.name}`)
  assert.match(text, /UNKNOWN/)
  assert.match(text, /aplicada aquí: no/)
  assert.match(text, /censo DECLARED/)
})
