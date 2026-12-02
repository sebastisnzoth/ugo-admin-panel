// Aceptación departamental: criterios propios por departamento y su llegada al plan.
//
// Esta prueba nació con la cadena D1 → D9 → D14 de la etapa 9. Esa cadena se retiró porque D1
// consolidaba resultados que todavía no existían (ver `company-mission.mjs`). Lo que sigue
// valiendo —y es lo que se comprueba aquí— es que cada departamento tenga criterios de
// aceptación explícitos, distintos y verificables, y que la misión los adjunte a su tarea.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { ACCEPTANCE_CRITERIA, DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { auditCompanyMission, buildCompanyMission } from '../../hive/worker/company-mission.mjs'

const catalogOf = state => DEPARTMENTS.map(department => ({
  agent_key: department.agent_key, department_id: department.id, state,
}))
const knowledgeOf = revision => DEPARTMENTS.map(department => ({
  knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE',
}))
const mission = buildCompanyMission({
  requestId: 'acceptance-1', catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1),
})

test('D1, D9 y D14 tienen criterios de aceptación propios y no intercambiables', () => {
  for (const department of [1, 9, 14]) {
    const criteria = ACCEPTANCE_CRITERIA[department]
    assert.ok(Array.isArray(criteria) && criteria.length >= 4, `D${department} sin criterios suficientes`)
    for (const criterion of criteria) assert.ok(criterion.trim().length > 15, `D${department}: criterio trivial`)
    assert.equal(new Set(criteria).size, criteria.length, `D${department}: criterios duplicados`)
  }
  assert.notDeepEqual(ACCEPTANCE_CRITERIA[1], ACCEPTANCE_CRITERIA[9])
  assert.notDeepEqual(ACCEPTANCE_CRITERIA[9], ACCEPTANCE_CRITERIA[14])
  assert.notDeepEqual(ACCEPTANCE_CRITERIA[1], ACCEPTANCE_CRITERIA[14])
})

test('la misión adjunta a cada tarea los criterios de su departamento', () => {
  for (const task of mission.tasks.filter(entry => entry.kind === 'AGENT_TASK')) {
    assert.deepEqual(task.acceptance, [...ACCEPTANCE_CRITERIA[task.department_id]], `${task.task_key} sin sus criterios`)
    assert.ok(task.acceptance.length > 0)
  }
  // Las dos tareas de D1 comparten criterios de departamento, pero no identidad ni evidencia.
  const initial = mission.tasks.find(task => task.task_key === 'D1_INITIAL')
  const final = mission.tasks.find(task => task.task_key === 'D1_FINAL')
  assert.deepEqual(initial.acceptance, final.acceptance)
  assert.notEqual(initial.task_id, final.task_id)
  assert.notEqual(initial.evidence_ref, final.evidence_ref)
  // La compuerta humana no tiene criterios de agente: la decide una persona.
  assert.deepEqual(mission.tasks.at(-1).acceptance, [])
})

test('un plan sin criterios de aceptación no pasa la auditoría', () => {
  const tampered = structuredClone(mission)
  tampered.tasks.find(task => task.task_key === 'D14_AUDIT').acceptance = []
  assert.ok(auditCompanyMission(tampered).problems.includes('ACCEPTANCE_MISSING:D14_AUDIT'))
})

test('los 13 departamentos aportan criterios, no sólo los tres de la cadena', () => {
  const covered = Object.keys(ACCEPTANCE_CRITERIA).map(Number).sort((a, b) => a - b)
  assert.deepEqual(covered, DEPARTMENTS.map(department => department.id).sort((a, b) => a - b))
  for (const department of DEPARTMENTS) {
    assert.ok(ACCEPTANCE_CRITERIA[department.id].length > 0, `D${department.id} sin criterios`)
  }
})
