// Enrutamiento de la cadena al departamento operativo, sin activar a nadie.
//
// Se prueba el caso que importa: cuando el agente correcto no está operativo, la respuesta es
// una ROTACIÓN explícita —nunca una activación silenciosa— y esa rotación conserva a hugo y no
// supera los dos agentes operativos.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import {
  OPERATIVE_LIMIT, PROTECTED_AGENT, ROTATION_TASKS, ROUTE_CODES, ROUTING_VERSION, applyRotation,
  censusOf, planRotationSequence, rotationFor, routeCompanyTask,
} from '../../hive/worker/company-routing.mjs'

const request = '33333333-3333-4333-8333-333333333333'
const catalog = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledge = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
const mission = buildCompanyMission({ catalog: catalog('OPERATIVE'), knowledge: knowledge(1), requestId: request, prompt: 'Revisar la cadena de empresa' })

const hugo = { agent_key: 'hugo', department_id: 1, state: 'OPERATIVE' }
const executive = { agent_key: 'executive-orchestrator', department_id: 1, state: 'OPERATIVE' }
const qa = { agent_key: 'qa-director', department_id: 9, state: 'REGISTERED' }
const auditor = { agent_key: 'internal-auditor', department_id: 14, state: 'REGISTERED' }
const others = DEPARTMENTS.filter(department => ![1, 9, 14].includes(department.id))
  .map(department => ({ agent_key: department.agent_key, department_id: department.id, state: 'REGISTERED' }))

test('la política es explícita: dos operativos como máximo y hugo protegido', () => {
  assert.equal(ROUTING_VERSION, 'company-routing-v1')
  assert.equal(OPERATIVE_LIMIT, 2)
  assert.equal(PROTECTED_AGENT, 'hugo')
  assert.deepEqual(ROTATION_TASKS, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
})

test('con el agente operativo la tarea es despachable, sin activar nada', () => {
  const route = routeCompanyTask({ mission, taskKey: 'D1_INITIAL', census: [hugo, executive, qa, auditor, ...others] })
  assert.equal(route.code, ROUTE_CODES.ROUTABLE)
  assert.equal(route.dispatchable, true)
  assert.equal(route.activates_agent, false)
  assert.equal(route.department_id, 1)
  assert.equal(route.agent_key, 'executive-orchestrator')
})

test('con el agente registrado pero no operativo se pide rotación, no activación', () => {
  const route = routeCompanyTask({ mission, taskKey: 'D9_QA', census: [hugo, executive, qa, auditor, ...others], verified: { D1_INITIAL: 'VERIFIED' } })
  assert.equal(route.code, ROUTE_CODES.ROTATION_REQUIRED)
  assert.equal(route.dispatchable, false)
  assert.equal(route.rotation_required, true)
  assert.equal(route.activates_agent, false)
  assert.equal(route.rotation.previous_agent, 'executive-orchestrator')
  assert.equal(route.rotation.next_agent, 'qa-director')
  assert.equal(route.rotation.keeps_hugo, true)
  assert.deepEqual(route.rotation.operative_after, ['hugo', 'qa-director'])
  assert.equal(route.rotation.activates_agent, false)
})

test('sin hugo operativo no hay rotación: se declara y se detiene', () => {
  const withoutHugo = [{ ...hugo, state: 'REGISTERED' }, { ...executive }, qa, auditor, ...others]
  const rotation = rotationFor({ mission, taskKey: 'D9_QA', census: withoutHugo })
  assert.equal(rotation.ok, false)
  assert.equal(rotation.code, ROUTE_CODES.HUGO_NOT_OPERATIVE)
  // Con tres operativos tampoco: el techo de la política es dos.
  const three = [hugo, executive, { ...auditor, state: 'OPERATIVE' }, qa, ...others]
  assert.equal(rotationFor({ mission, taskKey: 'D9_QA', census: three }).code, ROUTE_CODES.OPERATIVE_LIMIT_EXCEEDED)
})

test('la compuerta humana no se despacha y las dependencias mandan', () => {
  const gate = routeCompanyTask({ mission, taskKey: 'SUPER_ADMIN', census: [hugo, executive, qa, auditor, ...others] })
  assert.equal(gate.code, ROUTE_CODES.HUMAN_GATE_NOT_DISPATCHABLE)
  assert.equal(gate.dispatchable, false)

  const waiting = routeCompanyTask({ mission, taskKey: 'D14_AUDIT', census: [hugo, auditor, qa, executive, ...others], verified: {} })
  assert.equal(waiting.code, ROUTE_CODES.DEPENDENCY_NOT_VERIFIED)
  assert.deepEqual(waiting.pending, ['D1_INITIAL', 'D9_QA'])
  const ready = routeCompanyTask({
    mission, taskKey: 'D14_AUDIT', census: [hugo, { ...auditor, state: 'OPERATIVE' }, qa, executive, ...others],
    verified: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED' },
  })
  assert.equal(ready.code, ROUTE_CODES.ROUTABLE)
})

test('una misión bloqueada o ajena no se enruta', () => {
  const blocked = { ...mission, status: 'BLOCKED' }
  assert.equal(routeCompanyTask({ mission: blocked, taskKey: 'D1_INITIAL', census: [hugo, executive] }).code, ROUTE_CODES.MISSION_BLOCKED)
  assert.equal(routeCompanyTask({ mission: null, taskKey: 'D1_INITIAL' }).code, ROUTE_CODES.MISSION_MISSING)
  assert.equal(routeCompanyTask({ mission: { ...mission, execution_authorized: true }, taskKey: 'D1_INITIAL' }).code, ROUTE_CODES.MISSION_INVALID)
  assert.equal(routeCompanyTask({ mission, taskKey: 'D7', census: [hugo, executive] }).code, ROUTE_CODES.TASK_UNKNOWN)
  // Sin hugo operativo la rotación es imposible: el enrutamiento lo dice y no la propone.
  const noHugo = routeCompanyTask({
    mission, taskKey: 'D9_QA', census: [{ ...hugo, state: 'DISABLED' }, executive, qa, auditor, ...others],
    verified: { D1_INITIAL: 'VERIFIED' },
  })
  assert.equal(noHugo.dispatchable, false)
  assert.equal(noHugo.rotation.code, ROUTE_CODES.HUGO_NOT_OPERATIVE)
  const missingAgent = routeCompanyTask({ mission, taskKey: 'D1_INITIAL', census: [hugo] })
  assert.equal(missingAgent.code, ROUTE_CODES.AGENT_NOT_REGISTERED)
})

test('aplicar la rotación conserva a hugo y deja el censo en dos', () => {
  const census = [hugo, executive, qa, auditor, ...others]
  const applied = applyRotation({ census, from: 'executive-orchestrator', to: 'qa-director' })
  assert.equal(applied.ok, true, applied.problems.join(','))
  assert.deepEqual(applied.operative_after, ['hugo', 'qa-director'])
  assert.equal(applied.hugo_preserved, true)
  assert.equal(applied.activates_agent, false)

  const protectedSwap = applyRotation({ census, from: 'hugo', to: 'qa-director' })
  assert.equal(protectedSwap.ok, false)
  assert.ok(protectedSwap.problems.includes('HUGO_IS_PROTECTED'))
  const unknownTarget = applyRotation({ census, from: 'executive-orchestrator', to: 'agente-inexistente' })
  assert.equal(unknownTarget.ok, false)
  assert.ok(unknownTarget.problems.includes('TARGET_NOT_REGISTERED'))
  const disabledTarget = applyRotation({
    census: [hugo, executive, { agent_key: 'qa-director', department_id: 9, state: 'DISABLED' }, ...others],
    from: 'executive-orchestrator', to: 'qa-director',
  })
  assert.equal(disabledTarget.ok, false)
  assert.ok(disabledTarget.problems.includes('TARGET_DISABLED'))
})

test('la secuencia completa declara rotaciones y no las ejecuta', () => {
  const plan = planRotationSequence({
    mission, census: [hugo, executive, qa, auditor, ...others],
    verified: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED', D14_AUDIT: 'VERIFIED' },
  })
  assert.equal(plan.mode, 'PLAN_ONLY')
  assert.equal(plan.activates_agents, false)
  assert.equal(plan.inference, 0)
  assert.equal(plan.jobs_enqueued, 0)
  assert.deepEqual(plan.steps.map(step => step.task_key), ROTATION_TASKS)
  assert.equal(plan.steps[0].dispatchable, true)
  // D9 y D14 exigen rotar; D1_FINAL vuelve a Dirección ejecutiva.
  assert.equal(plan.steps[1].rotation_required, true)
  assert.equal(plan.steps[2].rotation_required, true)
  // D1_FINAL vuelve a Dirección ejecutiva, que ya está operativa: no hace falta rotar de nuevo.
  assert.equal(plan.steps[3].dispatchable, true)
  assert.equal(plan.steps[3].agent_key, 'executive-orchestrator')
  assert.ok(plan.rotates.length >= 2)
  for (const rotation of plan.rotates) {
    assert.equal(rotation.keeps_hugo, true)
    assert.equal(rotation.activates_agent, false)
    assert.equal(rotation.grants_authorization, false)
  }
})

test('el censo no se inventa: estados ausentes quedan UNKNOWN', () => {
  const census = censusOf([{ agent_key: 'hugo' }, { agent_key: 'qa-director', state: 'operative' }])
  // Sin estado no se asume OPERATIVE: hugo queda UNKNOWN y por tanto no cuenta como operativo.
  assert.deepEqual(census.operative, ['qa-director'])
  assert.equal(census.by_agent.get('hugo'), 'UNKNOWN')
  assert.equal(census.hugo_operative, false)
  assert.equal(censusOf([]).operative_count, 0)
  assert.equal(censusOf(undefined).hugo_operative, false)
})
