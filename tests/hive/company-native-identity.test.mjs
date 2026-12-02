// Etapa 15, paso 5 · el puente worker↔captura nativa no puede inventar identidad: sin eventos de
// transporte devuelve NOT_EVIDENCED, y sólo propaga el perfil cuando la captura trae procedencia.
import test from 'node:test'
import assert from 'node:assert/strict'

import { bindNativeIdentity, identityCapturePayload, transportEvents } from '../../hive/worker/company-native-identity.mjs'
import { profileDigest } from '../../hive/runtime/stage15-native-capture.mjs'

const DEFINITION = 'department-qa · perfil v2\n'
const DIGEST = profileDigest(DEFINITION)

const job = { id: 'job-9', agent_key: 'qa-director', department_id: 4 }
const task = { task_key: 'D4_REVIEW', agent_key: 'qa-director', department_id: 4, profile: { key: 'department-qa', revision: 2 } }
const authorization = { id: 'auth-9', task_key: 'D4_REVIEW', agent_key: 'qa-director' }
const profiles = [{ department_id: 4, key: 'department-qa', revision: 2, definition_sha256: DIGEST }]

const events = (spawnOverrides = {}, waitOverrides = spawnOverrides) => {
  const base = {
    teammateId: 'tm-9',
    agentRunId: 'run-9',
    sessionId: 'session-9',
    agentKey: 'qa-director',
    departmentId: 4,
    timedOut: false,
    provenance: { source: 'HARNESS_TRANSPORT', adapter_version: 'catalina-15' },
    profile: { key: 'department-qa', revision: 2, definition_sha256: DIGEST, department_id: 4 },
  }
  return [
    { type: 'tool_call', tool: 'spawn_teammate', callId: 'call-1' },
    { type: 'tool_result', callId: 'call-1', status: 'completed', result: JSON.stringify({ ...base, ...spawnOverrides }) },
    { type: 'tool_call', tool: 'wait_agent', callId: 'call-2' },
    { type: 'tool_result', callId: 'call-2', status: 'completed', result: JSON.stringify({ ...base, ...waitOverrides }) },
  ]
}

test('lee los eventos del transporte en las formas reales del proveedor', () => {
  const list = events()
  assert.deepEqual(transportEvents({ events: list }), list)
  assert.deepEqual(transportEvents({ transport: { events: list } }), list)
  assert.deepEqual(transportEvents({ result: { tool_calls: list } }), list)
  assert.deepEqual(transportEvents({ text: 'sin eventos' }), [])
  assert.deepEqual(transportEvents(null), [])
})

test('sin eventos de transporte no se declara identidad', () => {
  const binding = bindNativeIdentity({ job, task, authorization, source: { text: 'respuesta suelta' }, profiles })
  assert.equal(binding.identity_source, null)
  assert.equal(binding.correlation, 'NOT_EVIDENCED')
  assert.equal(binding.profile, null)
  assert.deepEqual(binding.problems, ['TRANSPORT_EVENTS_MISSING'])
  assert.deepEqual(identityCapturePayload(binding).identity_profile, null)
})

test('con procedencia completa se propaga fuente, perfil y revisión', () => {
  const binding = bindNativeIdentity({ job, task, authorization, source: { transport: { events: events() } }, profiles })
  assert.equal(binding.identity_source, 'HARNESS_TRANSPORT')
  assert.equal(binding.correlation, 'MATCHED')
  assert.deepEqual(binding.profile, { key: 'department-qa', revision: 2, definition_sha256: DIGEST, department_id: 4 })
  const payload = identityCapturePayload(binding)
  assert.equal(payload.identity_source, 'HARNESS_TRANSPORT')
  assert.equal(payload.identity_profile.revision, 2)
  assert.deepEqual(payload.identity_problems, [])
})

test('eventos sin procedencia ni perfil del runtime no acreditan nada', () => {
  const bare = events({ provenance: undefined, profile: undefined })
  const binding = bindNativeIdentity({ job, task, authorization, source: { events: bare }, profiles })
  assert.equal(binding.identity_source, null)
  assert.equal(binding.profile, null)
  assert.ok(binding.problems.includes('SPAWN_TEAMMATE_PROVENANCE_MISSING'))
  assert.ok(binding.problems.includes('SPAWN_TEAMMATE_PROFILE_MISSING'))
})

test('evidencia contradictoria se reporta como MISMATCH y no se propaga', () => {
  const binding = bindNativeIdentity({
    job,
    task,
    authorization,
    source: { events: events({}, { teammateId: 'tm-otro' }) },
    profiles,
  })
  assert.equal(binding.identity_source, null)
  assert.equal(binding.correlation, 'MISMATCH')
  assert.ok(binding.problems.includes('SPAWN_WAIT_MISMATCH'))
})

test('la evidencia que se adjunta al trabajo es resumible y no filtra contenido del modelo', () => {
  const binding = bindNativeIdentity({ job, task, authorization, source: { events: events() }, profiles })
  const call = binding.evidence.calls[0]
  assert.deepEqual(Object.keys(call).sort(), ['call_id', 'completed', 'profile_key', 'profile_revision', 'provenance', 'timed_out', 'tool'])
  assert.equal(JSON.stringify(binding.evidence).includes('department-qa · perfil'), false)
})
