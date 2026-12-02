// Carta de la empresa: 13 departamentos, organigrama y cadena de supervisión.
//
// Lo que se fija aquí: que existan los 13 departamentos del canon (1–12 y 14, sin 13), que cada
// uno tenga agente, perfil, carta y capacidades, que haya UNA raíz ejecutiva, que QA y Auditoría
// sean independientes y no supervisen a nadie, y que la cadena de supervisión tenga las dos
// tareas de D1 con fases distintas y un gate humano al final.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ACCEPTANCE_CRITERIA, COMPANY_VERSION, DEPARTMENTS, DEPARTMENT_IDS, ROOT, SUPERVISION_KEYS,
  SUPERVISION_STEPS, departmentById, supervisionEdges, validateCharter,
} from '../../hive/worker/company-charter.mjs'

test('la carta declara los 13 departamentos del canon y ningún décimo tercero', () => {
  assert.equal(COMPANY_VERSION, 'company-charter-v1')
  assert.deepEqual(DEPARTMENT_IDS, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14])
  assert.equal(DEPARTMENTS.length, 13)
  assert.equal(DEPARTMENTS.some(department => department.id === 13), false)
  const names = DEPARTMENTS.map(department => department.name)
  assert.equal(new Set(names).size, 13, 'dos departamentos con el mismo nombre')
})

test('cada departamento tiene agente, perfil revisionable, carta y capacidades', () => {
  for (const department of DEPARTMENTS) {
    assert.match(department.agent_key, /^[a-z0-9-]+$/, `D${department.id} sin agent_key válido`)
    assert.match(department.profile_key, /^department-[a-z]+$/, `D${department.id} sin profile_key válido`)
    assert.ok(department.charter.length >= 3, `D${department.id} con carta demasiado corta`)
    assert.equal(new Set(department.charter).size, department.charter.length, `D${department.id} con carta repetida`)
    assert.ok(department.capabilities.length >= 1, `D${department.id} sin capacidades`)
    assert.ok(['D1', 'SUPER_ADMIN'].includes(department.escalation), `D${department.id} escala a ${department.escalation}`)
  }
})

test('el organigrama tiene una sola raíz ejecutiva y no tiene ciclos', () => {
  assert.equal(ROOT.kind, 'HUMAN')
  assert.equal(ROOT.id, 'SUPER_ADMIN')
  const executive = DEPARTMENTS.filter(department => department.supervises.length === DEPARTMENTS.length - 1)
  assert.equal(executive.length, 1)
  assert.equal(executive[0].id, 1)
  // D1 supervisa a los otros 12 y no a sí misma.
  assert.deepEqual([...executive[0].supervises].sort((a, b) => a - b), [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14])
  assert.equal(executive[0].supervises.includes(1), false)
  const edges = supervisionEdges()
  // 13 aristas de autoridad (raíz → departamento) + 12 de supervisión (D1 → resto).
  assert.equal(edges.length, 25)
  assert.equal(edges.filter(edge => edge.kind === 'AUTHORITY').length, 13)
  assert.equal(edges.filter(edge => edge.kind === 'SUPERVISION').length, 12)
  for (const edge of edges) assert.notEqual(edge.from, edge.to, `arista circular ${edge.from}->${edge.to}`)
})

test('QA y Auditoría son independientes: auditan, no supervisan ni se auditan a sí mismas', () => {
  const qa = departmentById(9)
  const audit = departmentById(14)
  assert.equal(qa.independent, true)
  assert.equal(audit.independent, true)
  assert.deepEqual(qa.supervises, [])
  assert.deepEqual(audit.supervises, [])
  // Ninguna de las dos depende de la otra: si Auditoría dependiera de QA, no sería independiente.
  assert.equal(audit.depends_on.includes(9), false)
  assert.equal(qa.depends_on.includes(14), false)
})

test('validateCharter pasa con la carta real y detecta cartas rotas', () => {
  assert.deepEqual(validateCharter(), { ok: true, problems: [] })

  const missing = DEPARTMENTS.filter(department => department.id !== 12)
  assert.ok(validateCharter(missing).problems.includes('DEPARTMENT_COUNT:12'))
  assert.ok(validateCharter(missing).problems.some(problem => problem.startsWith('DEPARTMENT_MISSING:D12')))

  const withThirteen = [...DEPARTMENTS, { ...departmentById(3), id: 13, key: 'ghost', name: 'Fantasma' }]
  assert.ok(validateCharter(withThirteen).problems.includes('DEPARTMENT_13_NOT_IN_CANON'))

  const selfDependent = DEPARTMENTS.map(department =>
    department.id === 7 ? { ...department, depends_on: [7] } : department)
  assert.ok(validateCharter(selfDependent).problems.some(problem => problem.startsWith('SELF_DEPENDENCY:D7')))

  const cyclic = DEPARTMENTS.map(department => {
    if (department.id === 2) return { ...department, depends_on: [3] }
    if (department.id === 3) return { ...department, depends_on: [2] }
    return department
  })
  assert.ok(validateCharter(cyclic).problems.some(problem => problem.startsWith('DEPENDENCY_CYCLE')))

  const twoRoots = DEPARTMENTS.map(department =>
    department.id === 9 ? { ...department, supervises: [...department.supervises, 2] } : department)
  assert.ok(validateCharter(twoRoots).problems.some(problem => problem.startsWith('INDEPENDENT_CANNOT_SUPERVISE')))
})

test('la cadena de supervisión es la del diseño: D1 dos veces, HUMANO al final', () => {
  assert.deepEqual(SUPERVISION_KEYS, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  const d1 = SUPERVISION_STEPS.filter(step => step.department_id === 1)
  assert.equal(d1.length, 2)
  assert.deepEqual(d1.map(step => step.phase), ['INITIAL', 'FINAL'])
  assert.notDeepEqual(d1[0].produces, d1[1].produces)
  const human = SUPERVISION_STEPS.at(-1)
  assert.equal(human.kind, 'HUMAN_GATE')
  assert.equal(human.department_id, null)
  // El gate humano depende de la consolidación, y la consolidación de la auditoría.
  assert.deepEqual(human.depends_on, ['D1_FINAL'])
  assert.deepEqual(SUPERVISION_STEPS.find(step => step.task_key === 'D1_FINAL').depends_on, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT'])
  assert.deepEqual(SUPERVISION_STEPS.find(step => step.task_key === 'D14_AUDIT').depends_on, ['D1_INITIAL', 'D9_QA'])
  assert.deepEqual(SUPERVISION_STEPS.find(step => step.task_key === 'D9_QA').depends_on, ['D1_INITIAL'])
  assert.deepEqual(SUPERVISION_STEPS[0].depends_on, [])
})

test('los 13 departamentos tienen criterios de aceptación propios, no copiados', () => {
  const ids = Object.keys(ACCEPTANCE_CRITERIA).map(Number).sort((a, b) => a - b)
  assert.deepEqual(ids, [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14])
  const fingerprints = new Set()
  for (const id of ids) {
    const criteria = ACCEPTANCE_CRITERIA[id]
    assert.ok(criteria.length >= 2, `D${id} con criterios insuficientes`)
    for (const criterion of criteria) assert.ok(criterion.trim().length > 15, `D${id}: criterio vacío o trivial`)
    assert.equal(new Set(criteria).size, criteria.length, `D${id} con criterios repetidos`)
    fingerprints.add(JSON.stringify(criteria))
  }
  assert.equal(fingerprints.size, ids.length, 'dos departamentos comparten exactamente los mismos criterios')
})
