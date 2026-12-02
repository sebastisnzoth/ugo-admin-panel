// Etapa 15, paso 5 · la captura nativa de identidad se prueba offline: con prueba completa y sin
// contradicciones declara procedencia; con cualquier pieza ausente o contradictoria NO la declara.
//
// Las pruebas negativas son el objetivo principal: el veredicto VERIFIED otorga identidad de
// especialista, así que cada mutación que un modelo podría inventar tiene que quedar en
// NOT_EVIDENCED o MISMATCH y con `identity_source: null`.
import test from 'node:test'
import assert from 'node:assert/strict'

import { captureNativeIdentity, profileDigest, NATIVE_CAPTURE_VERSION, NATIVE_SOURCE } from '../../hive/runtime/stage15-native-capture.mjs'
import { captureIdentity } from '../../hive/runtime/stage9-transport-capture.mjs'

const DEFINITION = 'department-executive · perfil v3 · propietario operativo\n'
const DIGEST = profileDigest(DEFINITION)

const job = { id: 'job-1', agent_key: 'executive-orchestrator', department_id: 1, payload: { source: 'plan' } }
const task = { task_key: 'D1_INITIAL', agent_key: 'executive-orchestrator', department_id: 1, profile: { key: 'department-executive', revision: 3 } }
const authorization = { id: 'auth-1', task_key: 'D1_INITIAL', agent_key: 'executive-orchestrator' }
const profiles = [{ department_id: 1, key: 'department-executive', revision: 3, definition_sha256: DIGEST }]

const nativeResult = (overrides = {}) => ({
  teammateId: 'tm-1',
  agentRunId: 'run-1',
  sessionId: 'session-1',
  agentKey: 'executive-orchestrator',
  departmentId: 1,
  timedOut: false,
  provenance: { source: 'HARNESS_TRANSPORT', adapter_version: 'catalina-15', runtime: 'harness' },
  profile: { key: 'department-executive', revision: 3, definition_sha256: DIGEST, department_id: 1 },
  ...overrides,
})

const transcript = ({ spawn = nativeResult(), wait = nativeResult(), extra = [] } = {}) => [
  { type: 'tool_call', tool: 'spawn_teammate', callId: 'call-spawn' },
  { type: 'tool_result', callId: 'call-spawn', status: 'completed', result: JSON.stringify(spawn) },
  { type: 'tool_call', tool: 'wait_agent', callId: 'call-wait' },
  { type: 'tool_result', callId: 'call-wait', status: 'completed', result: JSON.stringify(wait) },
  ...extra,
]

const capture = ({ events } = {}) => captureNativeIdentity({ events: transcript(events), job, task, authorization, profiles })

const expectNotVerified = (result, problem) => {
  assert.notEqual(result.correlation, 'MATCHED', 'no debería correlacionar')
  assert.equal(result.identity_source, null, 'sin procedencia nativa')
  assert.equal(result.profile, null, 'sin perfil vinculado')
  if (problem) assert.ok(result.problems.includes(problem), `falta el motivo ${problem}: ${result.problems.join(',')}`)
}

test('captura completa y coherente: declara procedencia nativa con perfil, revisión y digest', () => {
  const result = capture()
  assert.equal(result.version, NATIVE_CAPTURE_VERSION)
  assert.deepEqual(result.problems, [])
  assert.equal(result.correlation, 'MATCHED')
  assert.equal(result.identity_source, NATIVE_SOURCE)
  assert.deepEqual(result.profile, { key: 'department-executive', revision: 3, definition_sha256: DIGEST, department_id: 1 })
})

test('sin procedencia del runtime no hay identidad, aunque los identificadores coincidan', () => {
  const spawn = nativeResult({ provenance: undefined })
  const wait = nativeResult({ provenance: undefined })
  const result = capture({ events: { spawn, wait } })
  expectNotVerified(result, 'SPAWN_TEAMMATE_PROVENANCE_MISSING')
  assert.ok(result.problems.includes('WAIT_AGENT_PROVENANCE_MISSING'))
})

test('la procedencia tiene que ser la del transporte, no una etiqueta cualquiera', () => {
  const spawn = nativeResult({ provenance: { source: 'MODEL_PROSE' }, profile: undefined })
  const result = capture({ events: { spawn, wait: nativeResult({ profile: undefined }) } })
  expectNotVerified(result, 'SPAWN_TEAMMATE_PROVENANCE_MISSING')
  assert.ok(result.problems.includes('SPAWN_TEAMMATE_PROFILE_MISSING'))
})

test('perfil declarado por el prompt (sin perfil del runtime) nunca acredita identidad', () => {
  const spawn = nativeResult({ profile: undefined })
  const result = capture({ events: { spawn, wait: nativeResult({ profile: undefined }) } })
  expectNotVerified(result, 'SPAWN_TEAMMATE_PROFILE_MISSING')
})

test('digest distinto del perfil instalado es contradicción, no ausencia', () => {
  const spawn = nativeResult({ profile: { key: 'department-executive', revision: 3, definition_sha256: 'f'.repeat(64), department_id: 1 } })
  const result = capture({ events: { spawn, wait: nativeResult() } })
  expectNotVerified(result, 'PROFILE_DIGEST_MISMATCH')
  assert.equal(result.correlation, 'MISMATCH')
})

test('un perfil que no está instalado no acredita identidad', () => {
  const spawn = nativeResult({ profile: { key: 'department-executive', revision: 4, definition_sha256: DIGEST, department_id: 1 } })
  const result = capture({ events: { spawn, wait: nativeResult({ profile: { key: 'department-executive', revision: 4, definition_sha256: DIGEST, department_id: 1 } }) } })
  expectNotVerified(result, 'PROFILE_NOT_INSTALLED')
})

test('revisión de perfil ausente: falta prueba, no se asume la vigente', () => {
  const spawn = nativeResult({ profile: { key: 'department-executive', definition_sha256: DIGEST, department_id: 1 } })
  const result = capture({ events: { spawn, wait: nativeResult() } })
  expectNotVerified(result, 'SPAWN_TEAMMATE_PROFILE_REVISION_MISSING')
})

test('dos spawns hacen la evidencia ambigua', () => {
  const events = {
    extra: [
      { type: 'tool_call', tool: 'spawn_teammate', callId: 'call-spawn-2' },
      { type: 'tool_result', callId: 'call-spawn-2', status: 'completed', result: JSON.stringify(nativeResult({ teammateId: 'tm-2' })) },
    ],
  }
  const result = capture({ events })
  expectNotVerified(result, 'SPAWN_AMBIGUOUS')
})

test('timeout del transporte no se publica como éxito', () => {
  const spawn = nativeResult({ timedOut: true })
  const result = capture({ events: { spawn, wait: nativeResult({ timedOut: true }) } })
  expectNotVerified(result, 'SPAWN_TEAMMATE_TIMED_OUT')
})

test('identificadores nativos distintos entre spawn y wait son contradicción', () => {
  const result = capture({ events: { spawn: nativeResult({ teammateId: 'tm-1' }), wait: nativeResult({ teammateId: 'tm-9' }) } })
  expectNotVerified(result, 'SPAWN_WAIT_MISMATCH')
  assert.equal(result.correlation, 'MISMATCH')
})

test('sesiones distintas entre spawn y wait son contradicción', () => {
  const result = capture({ events: { spawn: nativeResult({ sessionId: 'session-1' }), wait: nativeResult({ sessionId: 'session-2' }) } })
  expectNotVerified(result, 'SESSION_MISMATCH')
})

test('sin autorización consumida no hay identidad acreditada', () => {
  const result = captureNativeIdentity({ events: transcript(), job, task, profiles })
  expectNotVerified(result, 'AUTHORIZATION_MISSING')
})

test('autorización de otra tarea u otro agente es contradicción', () => {
  const otherTask = captureNativeIdentity({ events: transcript(), job, task, authorization: { id: 'auth-2', task_key: 'D2_REVIEW' }, profiles })
  expectNotVerified(otherTask, 'AUTHORIZATION_TASK_MISMATCH')

  const otherAgent = captureNativeIdentity({ events: transcript(), job, task, authorization: { id: 'auth-3', task_key: 'D1_INITIAL', agent_key: 'qa-director' }, profiles })
  expectNotVerified(otherAgent, 'AUTHORIZATION_AGENT_MISMATCH')
})

test('perfil de otro departamento que el del trabajo es contradicción', () => {
  const result = captureNativeIdentity({ events: transcript(), job: { ...job, department_id: 2 }, task: { ...task, department_id: 2 }, authorization, profiles })
  expectNotVerified(result, 'NATIVE_DEPARTMENT_MISMATCH')
})

test('la tarea de otro agente no se puede acreditar con evidencia de este agente', () => {
  const result = captureNativeIdentity({ events: transcript(), job, task: { ...task, agent_key: 'qa-director' }, authorization, profiles })
  expectNotVerified(result, 'TASK_AGENT_MISMATCH')
})

test('regresión: la captura de la etapa 9 sigue sin promocionar identidad por sí sola', () => {
  const result = captureIdentity(transcript())
  assert.equal(result.correlation, 'MATCHED')
  assert.equal(result.identity_source, null, 'la vía antigua no puede declarar procedencia')
})
