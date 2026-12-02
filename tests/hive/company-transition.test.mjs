// Etapa 15, paso 1 · máquina de transiciones: planificar ≠ autorizar ≠ despachar ≠ ejecutar ≠
// revocar ≠ rotar, y la compuerta humana nunca se despacha.
//
// Estas pruebas no tocan la base, no encolan y no infieren: verifican que las aristas ilegales se
// rechazan con su código y que la secuencia obligatoria
// D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL → SUPER_ADMIN no se puede invertir ni saltar.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { authorizeTask, dispatchKeyOf } from '../../hive/worker/company-authorization.mjs'
import {
  ACTIONS, PHASES, TRANSITION_CODES, TRANSITION_CONTRACT, canTransition, deriveMissionPhase,
  nextActions, requestAction, sequenceState,
} from '../../hive/worker/company-transition.mjs'

const request = '55555555-5555-4555-8555-555555555555'
const catalog = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledge = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
const realCensus = catalog('REGISTERED').map(entry => entry.department_id === 1 ? { ...entry, state: 'OPERATIVE' } : entry)
const mission = buildCompanyMission({ catalog: realCensus, knowledge: knowledge(1), requestId: request, prompt: 'Cadena con rotaciones' })
const now = Date.parse('2026-12-02T12:00:00Z')
const PERSON = 'sebastian.zoth'
const TASKS = ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL']

const grantFor = (taskKey, evidence = {}) => ({
  ...authorizeTask({
    mission, taskKey, authorizedBy: PERSON, reason: `autorizo ${taskKey}`, now, authorizations: [], findings: [], evidence,
  }),
  authorization_id: `auth-${taskKey}`,
  mode: 'GRANTED',
})
const consumedFor = taskKey => ({
  authorization_id: `auth-${taskKey}`, task_key: taskKey,
  agent_key: mission.tasks.find(task => task.task_key === taskKey).agent_key,
  mode: 'CONSUMED', scope: 'SINGLE_DISPATCH', approved_by: PERSON,
  created_at: new Date(now).toISOString(), expires_at: new Date(now + 3_600_000).toISOString(),
  dispatch_key: dispatchKeyOf(request, taskKey),
})
const verifiedAll = () => Object.fromEntries(TASKS.map(key => [key, 'VERIFIED']))
const jobsAll = state => TASKS.map(key => ({ task_key: key, state, dispatch_key: dispatchKeyOf(request, key) }))

test('el contrato declara la secuencia obligatoria y la compuerta humana', () => {
  assert.deepEqual(TRANSITION_CONTRACT.sequence, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  assert.equal(TRANSITION_CONTRACT.human_gate, 'SUPER_ADMIN')
  assert.ok(TRANSITION_CONTRACT.phases.includes('AWAITING_FINAL_DECISION'))
  assert.ok(TRANSITION_CONTRACT.actions.includes('ROTATE_SLOT'))
  assert.equal(TRANSITION_CONTRACT.history_order, 'APPEND_ONLY')
})

test('la fase se deriva de datos reales, no de una etiqueta guardada', () => {
  const prepared = deriveMissionPhase({ mission, authorizations: [], evidence: {}, jobs: [], now })
  assert.equal(prepared.phase, PHASES.PREPARED)
  assert.ok(prepared.reasons.includes('ROTATION_REQUIRED'), 'el estado real de TEST exige rotación')

  const partially = deriveMissionPhase({ mission, authorizations: [grantFor('D1_INITIAL')], evidence: {}, jobs: [], now })
  assert.equal(partially.phase, PHASES.PARTIALLY_AUTHORIZED)

  const running = deriveMissionPhase({
    mission, authorizations: [consumedFor('D1_INITIAL')], evidence: {},
    jobs: [{ task_key: 'D1_INITIAL', state: 'RUNNING' }], now,
  })
  assert.equal(running.phase, PHASES.IN_PROGRESS)

  const failed = deriveMissionPhase({
    mission, authorizations: [consumedFor('D1_INITIAL')], evidence: {},
    jobs: [{ task_key: 'D1_INITIAL', state: 'FAILED' }], now,
  })
  assert.equal(failed.phase, PHASES.RECOVERING)

  const complete = deriveMissionPhase({ mission, authorizations: TASKS.map(consumedFor), evidence: verifiedAll(), jobs: [], now })
  assert.equal(complete.phase, PHASES.AWAITING_FINAL_DECISION)

  assert.equal(deriveMissionPhase({ mission, authorizations: [], evidence: {}, jobs: [], decision: 'APPROVED', now }).phase, PHASES.APPROVED)
  assert.equal(deriveMissionPhase({ mission: { ...mission, status: 'BLOCKED' }, now }).phase, PHASES.BLOCKED)
  assert.equal(deriveMissionPhase({ mission: null, now }).phase, PHASES.INVALID)
})

test('las aristas ilegales se rechazan con código, y las terminales no se mueven', () => {
  assert.equal(canTransition(PHASES.PREPARED, PHASES.PARTIALLY_AUTHORIZED).ok, true)
  assert.equal(canTransition(PHASES.PREPARED, PHASES.APPROVED).code, TRANSITION_CODES.TRANSITION_NOT_ALLOWED)
  assert.equal(canTransition(PHASES.IN_PROGRESS, PHASES.PREPARED).code, TRANSITION_CODES.TRANSITION_NOT_ALLOWED)
  assert.equal(canTransition(PHASES.AWAITING_FINAL_DECISION, PHASES.APPROVED).ok, true)
  assert.equal(canTransition(PHASES.APPROVED, PHASES.REJECTED).code, TRANSITION_CODES.TERMINAL_PHASE)
  assert.equal(canTransition('NO_EXISTE', PHASES.PREPARED).code, TRANSITION_CODES.PHASE_UNKNOWN)
  assert.deepEqual(nextActions(PHASES.APPROVED), { version: 'company-transition-v1', phase: 'APPROVED', actions: [], terminal: true, known: true })
  assert.ok(nextActions(PHASES.PREPARED).actions.includes(ACTIONS.AUTHORIZE_TASK))
})

test('la secuencia no se puede invertir ni saltar, y la compuerta humana no se despacha', () => {
  const initial = sequenceState({ mission, now })
  assert.equal(initial.sequence_preserved, true)
  assert.equal(initial.next_task_key, 'D1_INITIAL')
  assert.equal(initial.next_gate_action, 'WAITING_AUTHORIZATION')
  assert.deepEqual(initial.states.map(entry => entry.task_key), ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  const gate = initial.states.at(-1)
  assert.equal(gate.gate, 'HUMAN')
  assert.equal(gate.dispatchable, false)
  assert.equal(gate.reason, 'HUMAN_DECISION_ONLY')

  // Con D1 verificado, el siguiente es D9; con D9 verificado, D14; nunca D1_FINAL antes.
  const afterInitial = sequenceState({ mission, evidence: { D1_INITIAL: 'VERIFIED' }, now })
  assert.equal(afterInitial.next_task_key, 'D9_QA')
  const afterQa = sequenceState({ mission, evidence: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED' }, now })
  assert.equal(afterQa.next_task_key, 'D14_AUDIT')
  assert.equal(afterQa.states.find(entry => entry.task_key === 'D1_FINAL').gate, 'WAITING_DEPENDENCY')

  // Pedir la compuerta humana como trabajo se rechaza en cualquier fase.
  const humanWork = requestAction({ action: ACTIONS.DISPATCH_TASK, mission, taskKey: 'SUPER_ADMIN', authorizations: [grantFor('D1_INITIAL')], now })
  assert.equal(humanWork.ok, false)
  assert.ok([TRANSITION_CODES.HUMAN_GATE_NOT_DISPATCHABLE, TRANSITION_CODES.SEQUENCE_VIOLATION, TRANSITION_CODES.TRANSITION_NOT_ALLOWED].includes(humanWork.code))
})

test('despachar exige autorización de ESA tarea y dependencias verificadas', () => {
  const withoutAuth = requestAction({
    action: ACTIONS.DISPATCH_TASK, mission, taskKey: 'D1_INITIAL', authorizations: [], evidence: {}, now,
  })
  assert.equal(withoutAuth.ok, false)
  assert.equal(withoutAuth.code, TRANSITION_CODES.DISPATCH_WITHOUT_AUTHORIZATION)

  const withAuth = requestAction({
    action: ACTIONS.DISPATCH_TASK, mission, taskKey: 'D1_INITIAL',
    authorizations: [grantFor('D1_INITIAL')], evidence: {}, now,
  })
  assert.equal(withAuth.ok, true, withAuth.code)
  assert.equal(withAuth.effect, 'JOB_WOULD_BE_ENQUEUED')
  assert.equal(withAuth.executes, false, 'la máquina no ejecuta: sólo declara el efecto')
  assert.equal(withAuth.activates_agent, false)
  assert.equal(withAuth.inference, 0)

  // D9 sin la evidencia de D1: no hay despacho aunque tenga autorización.
  const noDependency = requestAction({
    action: ACTIONS.DISPATCH_TASK, mission, taskKey: 'D9_QA',
    authorizations: [{ ...grantFor('D9_QA', { D1_INITIAL: 'VERIFIED' }), mode: 'GRANTED' }],
    evidence: {}, now,
  })
  assert.equal(noDependency.ok, false)
  assert.equal(noDependency.code, TRANSITION_CODES.DEPENDENCY_NOT_VERIFIED)
  assert.deepEqual(noDependency.pending, ['D1_INITIAL'])
})

test('la decisión final no se pide sin evidencia completa de las cuatro tareas', () => {
  const early = requestAction({
    action: ACTIONS.RECORD_FINAL_DECISION, mission, taskKey: null,
    authorizations: TASKS.map(consumedFor), evidence: { D1_INITIAL: 'VERIFIED' }, jobs: [], now,
  })
  assert.equal(early.ok, false)
  assert.ok([TRANSITION_CODES.DECISION_WITHOUT_EVIDENCE, TRANSITION_CODES.TRANSITION_NOT_ALLOWED].includes(early.code))

  const ready = requestAction({
    action: ACTIONS.RECORD_FINAL_DECISION, mission, taskKey: null,
    authorizations: TASKS.map(consumedFor), evidence: verifiedAll(), jobs: [], now,
  })
  assert.equal(ready.ok, true, ready.code)
  assert.equal(ready.effect, 'HUMAN_DECISION_RECORDED')
  assert.equal(ready.executes, false)

  // En una fase terminal no se pide nada más.
  const closed = requestAction({
    action: ACTIONS.AUTHORIZE_TASK, mission, taskKey: 'D1_INITIAL',
    authorizations: TASKS.map(consumedFor), evidence: verifiedAll(), decision: 'APPROVED', now,
  })
  assert.equal(closed.code, TRANSITION_CODES.TERMINAL_PHASE)
})

test('rotar sin agente rotable se rechaza; con un agente registrado se declara sin activar', () => {
  const rotation = requestAction({
    action: ACTIONS.ROTATE_SLOT, mission, taskKey: 'D9_QA', authorizations: [], evidence: {}, now,
  })
  assert.equal(rotation.ok, true, rotation.code)
  assert.equal(rotation.effect, 'ROTATION_REQUESTED_NO_ACTIVATION')
  assert.equal(rotation.activates_agent, false)

  const tampered = {
    ...mission,
    tasks: mission.tasks.map(task => task.task_key === 'D9_QA' ? { ...task, catalog_state: 'DISABLED' } : task),
  }
  const refused = requestAction({ action: ACTIONS.ROTATE_SLOT, mission: tampered, taskKey: 'D9_QA', now })
  assert.equal(refused.code, TRANSITION_CODES.AGENT_ROTATION_INVALID)
})

test('un plan bloqueado no avanza a autorización', () => {
  const blockedMission = buildCompanyMission({
    requestId: request, knowledge: knowledge(1),
    catalog: catalog('OPERATIVE').map(entry => entry.department_id === 9 ? { ...entry, state: 'DISABLED' } : entry),
  })
  const phase = deriveMissionPhase({ mission: blockedMission, now })
  assert.equal(phase.phase, PHASES.BLOCKED)
  const action = requestAction({ action: ACTIONS.AUTHORIZE_TASK, mission: blockedMission, taskKey: 'D1_INITIAL', now })
  assert.equal(action.ok, false)
  assert.equal(action.phase, PHASES.BLOCKED)
})
