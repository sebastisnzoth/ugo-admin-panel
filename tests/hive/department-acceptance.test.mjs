// Etapa 9 · validación departamental preparada para D1, D9 y D14.
//
// La misión se PREPARA, no se ejecuta: estas pruebas fijan que el plan preparado siga siendo un
// plan (PLAN_ONLY, sin autorización, con dependencias D1 → D9 → D14), que cada departamento
// tenga perfil revisionado y criterios de aceptación explícitos, y que nada habilite ejecución
// por el hecho de prepararse.
//
// Deterministas: sin red, sin base de datos, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  ACCEPTANCE_CRITERIA, MISSION_VERSION, SUPERVISION_CHAIN, auditMissionPlan, prepareMission,
} from '../../hive/worker/department-plan.mjs'

const CHAIN = [
  { department_id: 1, agent_key: 'executive-orchestrator', profile_key: 'department-executive' },
  { department_id: 9, agent_key: 'qa-director', profile_key: 'department-qa' },
  { department_id: 14, agent_key: 'internal-auditor', profile_key: 'department-audit' },
]
const catalogOf = state => CHAIN.map(link => ({ agent_key: link.agent_key, department_id: link.department_id, state }))
const knowledgeOf = revision => CHAIN.map(link => ({ knowledge_key: link.profile_key, revision, department_id: link.department_id, kind: 'PROFILE' }))

test('la cadena de supervisión es D1 → D9 → D14 con perfiles revisionados', () => {
  assert.deepEqual(SUPERVISION_CHAIN.map(link => link.department_id), [1, 9, 14])
  const plan = prepareMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1) })
  assert.equal(plan.version, MISSION_VERSION)
  assert.equal(plan.mode, 'PLAN_ONLY')
  assert.equal(plan.execution_authorized, false)
  assert.equal(plan.requires_gate, true)
  assert.equal(plan.prepared_only, true)
  // Dependencias en cadena, sin atajos ni paralelismo implícito.
  assert.deepEqual(plan.tasks.map(task => task.task_key), ['D1', 'D9', 'D14'])
  assert.deepEqual(plan.tasks[0].depends_on, [])
  assert.deepEqual(plan.tasks[1].depends_on, ['D1'])
  assert.deepEqual(plan.tasks[2].depends_on, ['D9'])
  for (const task of plan.tasks) {
    assert.equal(task.execution_authorized, false)
    assert.equal(task.functional_status, 'NOT_EVALUATED')
    assert.equal(task.profile.revision, 1)
  }
})

test('cada departamento tiene criterios de aceptación explícitos y propios', () => {
  for (const department of [1, 9, 14]) {
    const criteria = ACCEPTANCE_CRITERIA[department]
    assert.ok(Array.isArray(criteria) && criteria.length >= 4, `D${department} sin criterios suficientes`)
    for (const criterion of criteria) assert.ok(criterion.trim().length > 15)
    assert.equal(new Set(criteria).size, criteria.length, 'criterios duplicados')
  }
  // Los criterios no son intercambiables entre departamentos.
  assert.notDeepEqual(ACCEPTANCE_CRITERIA[1], ACCEPTANCE_CRITERIA[9])
  assert.notDeepEqual(ACCEPTANCE_CRITERIA[9], ACCEPTANCE_CRITERIA[14])
  const plan = prepareMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1) })
  for (const task of plan.tasks) assert.deepEqual(task.acceptance, ACCEPTANCE_CRITERIA[task.department_id])
})

test('un departamento sin perfil o con el agente no operativo BLOQUEA el plan, no lo completa', () => {
  // Estado real de TEST: D1 operativo (uno de los dos agentes operativos), D9 y D14 sólo
  // registrados. La misión queda BLOQUEADA con el motivo exacto, que es lo que hay que decidir.
  const realStates = catalogOf('REGISTERED').map(entry =>
    entry.department_id === 1 ? { ...entry, state: 'OPERATIVE' } : entry)
  const real = prepareMission({ catalog: realStates, knowledge: knowledgeOf(1) })
  assert.equal(real.status, 'BLOCKED')
  assert.deepEqual(real.blocking, [
    { task_key: 'D9', reason: 'AGENT_NOT_OPERATIVE' },
    { task_key: 'D14', reason: 'AGENT_NOT_OPERATIVE' },
  ])
  // Preparada no es ejecutada: ni autorización ni cuota se tocan desde aquí.
  assert.equal(real.execution_authorized, false)
  assert.ok(real.tasks.every(task => task.execution_authorized === false))

  const withoutProfile = prepareMission({
    catalog: realStates,
    knowledge: knowledgeOf(1).filter(entry => entry.department_id !== 9),
  })
  assert.equal(withoutProfile.status, 'BLOCKED')
  assert.deepEqual(withoutProfile.blocking, [
    { task_key: 'D9', reason: 'PROFILE_MISSING' },
    { task_key: 'D14', reason: 'AGENT_NOT_OPERATIVE' },
  ])

  // Con los tres operativos (situación futura, no actual) el plan pasa a revisión, jamás a
  // ejecución automática.
  const allOperative = prepareMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1) })
  assert.equal(allOperative.status, 'REVIEW_MULTI_DEPARTMENT')
  assert.deepEqual(allOperative.blocking, [])
  assert.equal(allOperative.execution_authorized, false)
})

test('auditMissionPlan detecta un plan manipulado que quiera ejecutarse', () => {
  const plan = prepareMission({ catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1) })
  assert.deepEqual(auditMissionPlan(plan), { ok: true, problems: [] })

  const sneaky = { ...plan, execution_authorized: true }
  assert.ok(auditMissionPlan(sneaky).problems.includes('EXECUTION_AUTHORIZED_MUST_BE_FALSE'))

  const mode = { ...plan, mode: 'EXECUTE' }
  assert.ok(auditMissionPlan(mode).problems.includes('MODE_NOT_PLAN_ONLY'))

  const reordered = { ...plan, tasks: [plan.tasks[1], plan.tasks[0], plan.tasks[2]] }
  const problems = auditMissionPlan(reordered).problems
  assert.ok(problems.some(code => code.startsWith('DEPARTMENT_ORDER')) || problems.some(code => code.startsWith('DEPENDENCY_MISMATCH')))

  const noAcceptance = { ...plan, tasks: plan.tasks.map(task => ({ ...task, acceptance: [] })) }
  assert.ok(auditMissionPlan(noAcceptance).problems.some(code => code.startsWith('ACCEPTANCE_MISSING')))
  assert.equal(auditMissionPlan(null).ok, false)
})

test('el guion de preparación imprime el plan y declara que no ejecutó nada', () => {
  const run = spawnSync(process.execPath, ['scripts/hive/prepare-stage9-mission.mjs'], { encoding: 'utf8' })
  assert.equal(run.status, 0, run.stderr)
  const output = JSON.parse(run.stdout)
  assert.equal(output.executed, false)
  assert.equal(output.inference, 0)
  assert.equal(output.jobs_enqueued, 0)
  assert.equal(output.audit.ok, true)
  assert.equal(output.plan.mode, 'PLAN_ONLY')
  assert.equal(output.plan.execution_authorized, false)
  // Sin claves ni credenciales en el artefacto.
  assert.doesNotMatch(run.stdout, /password|secret|api[_-]?key|postgres(?:ql)?:\/\//i)
})
