// Etapa 15, paso 2 · compatibilidad efectiva entre tres piezas que se instalaron por separado:
//
//   · el worker rotativo de la etapa 13 (`bindRotatingWorker`, `companyTaskInstruction`),
//   · la captura nativa de identidad de la etapa 14 (`captureIdentity`) y su veredicto,
//   · la autorización por tarea de la etapa 15 (`company-authorization`, `company-transition`).
//
// La prueba es determinista y offline: no abre sesiones de Harness, no toca la base y no consume
// inferencia. Lo que se demuestra es que las tres piezas hablan del MISMO trabajo: misma tarea,
// mismo agente, mismo departamento y mismo perfil departamental; y que ninguna de ellas acepta una
// identidad que la captura nativa no acredite.

import test from 'node:test'
import assert from 'node:assert/strict'
import { bindRotatingWorker, companyTaskInstruction } from '../../hive/runtime/stage13-rotating-worker.mjs'
import { captureIdentity } from '../../hive/runtime/stage9-transport-capture.mjs'
import { identityVerdict, nativeIdentityBlock, CHAIN_AGENTS, NATIVE_SOURCE } from '../../hive/worker/company-identity-binding.mjs'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { authorizeTask, consumeAuthorization } from '../../hive/worker/company-authorization.mjs'
import { deriveMissionPhase, sequenceState } from '../../hive/worker/company-transition.mjs'

const request = '88888888-8888-4888-8888-888888888888'
const NOW = Date.parse('2026-12-02T00:00:00Z')
const knowledge = DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision: 1, department_id: department.id, kind: 'PROFILE' }))
const census = DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state: department.id === 9 ? 'OPERATIVE' : 'REGISTERED' }))
const mission = buildCompanyMission({ catalog: census, knowledge, requestId: request, prompt: 'compatibilidad' })

const slot = { ok: true, operative_count: 2, hugo_preserved: true, agent_key: 'qa-director', department_id: 9 }
const rotatingConfig = () => ({ workerId: 'hive-team-test', testMode: true, provider: 'harness-team', agent: 'executive-orchestrator', maxJobs: 1, maxIterations: 1, leaseSeconds: 300 })
const client = (value = slot) => ({ json: () => value })

const captureEvents = ({
  spawnTeammate = 'teammate-qa-1', waitTeammate = spawnTeammate,
  agentKey = 'qa-director', departmentId = 9, profile = { key: 'department-qa', revision: 1 }, timedOut = false,
} = {}) => ([
  { type: 'tool_call', tool: 'spawn_teammate', callId: 'call-spawn-1' },
  { type: 'tool_result', callId: 'call-spawn-1', status: 'completed', result: JSON.stringify({ teammateId: spawnTeammate, agentKey, departmentId, profile }) },
  { type: 'tool_call', tool: 'wait_agent', callId: 'call-wait-1' },
  { type: 'tool_result', callId: 'call-wait-1', status: 'completed', result: JSON.stringify({ teammateId: waitTeammate, timedOut }) },
])

const jobRow = { agent_key: 'qa-director', department_id: 9, payload: { plan_task: 'D9_QA', profile: { key: 'department-qa', revision: 1 } } }

test('el worker rotativo de la etapa 13 adopta el titular que la política permite', () => {
  const config = rotatingConfig()
  assert.equal(bindRotatingWorker(config, client()), 'qa-director')
  assert.equal(config.agent, 'qa-director', 'el worker pasa a ejecutar como el titular rotado')
  // No acepta un titular que no sea de la cadena o cuyo departamento no corresponda.
  assert.throws(() => bindRotatingWorker(rotatingConfig(), client({ ...slot, agent_key: 'hugo' })), /ROTATING_CENSUS_INVALID/)
  assert.throws(() => bindRotatingWorker(rotatingConfig(), client({ ...slot, agent_key: 'qa-director', department_id: 1 })), /ROTATING_CENSUS_INVALID/)
  assert.throws(() => bindRotatingWorker(rotatingConfig(), client({ ...slot, hugo_preserved: false })), /ROTATING_CENSUS_INVALID/)
  assert.throws(() => bindRotatingWorker({ ...rotatingConfig(), maxJobs: 2 }, client()), /ROTATING_WORKER_SCOPE/)
})

test('la instrucción de la etapa 13 y la autorización de la etapa 15 hablan del mismo trabajo', () => {
  const row = { company_guard: true, plan_version: 'company-mission-v1', task_key: 'D9_QA', agent_key: 'qa-director', department_id: 9 }
  const job = { agent_key: 'qa-director', department_id: 9, payload: { plan_task: 'D9_QA', plan_version: 'company-mission-v1' } }
  const instruction = companyTaskInstruction(row, job)
  assert.equal(instruction.task_key, 'D9_QA')
  assert.match(instruction.instruction, /No declares pruebas ejecutadas/)

  const grant = authorizeTask({ mission, taskKey: 'D9_QA', authorizedBy: 'operadora-humana-01', reason: 'autorizo D9 con evidencia', now: NOW, authorizations: [], findings: [], evidence: { D1_INITIAL: 'VERIFIED' } })
  assert.equal(grant.ok, true, grant.code)
  assert.equal(grant.agent_key, instruction.task_key && row.agent_key)
  assert.equal(grant.department_id, row.department_id)
  const consumed = consumeAuthorization({ authorization: { ...grant, authorization_id: 'auth-d9' }, requestId: request, taskKey: 'D9_QA', agentKey: 'qa-director', now: NOW + 60_000 })
  assert.equal(consumed.ok, true, consumed.code)
  // El despacho de la etapa 13 usa exactamente el mismo dispatch_key que la autorización consumida.
  assert.equal(consumed.dispatch_key, `plan:${request}:D9_QA`)

  // Cualquier desalineación de tarea/agente/departamento se corta antes de ejecutar.
  assert.throws(() => companyTaskInstruction({ ...row, task_key: 'D14_AUDIT' }, job), /COMPANY_PHASE_MISMATCH/)
  assert.throws(() => companyTaskInstruction(row, { ...job, agent_key: 'internal-auditor' }), /COMPANY_PHASE_MISMATCH/)
  assert.throws(() => companyTaskInstruction({ ...row, department_id: 14 }, job), /COMPANY_PHASE_MISMATCH/)
  assert.throws(() => companyTaskInstruction(row, { ...job, payload: { ...job.payload, plan_task: 'D1_INITIAL' } }), /COMPANY_PHASE_MISMATCH/)
  assert.equal(companyTaskInstruction({ plan_version: 'stage8-plan-v1' }, { payload: {} }), null, 'un plan genérico no usa este camino')
})

test('la captura nativa de la etapa 14 sólo acredita identidad cuando correlaciona', () => {
  const matched = captureIdentity(captureEvents())
  assert.equal(matched.correlation, 'MATCHED')
  assert.equal(matched.identity_source, null, 'la captura no se autopromociona: la identidad la decide el veredicto')

  // Otro hijo en `wait_agent` que en `spawn_teammate`: contradicción, no «parecido razonable».
  const mismatched = captureIdentity(captureEvents({ spawnTeammate: 'teammate-qa-1', waitTeammate: 'teammate-qa-2' }))
  assert.equal(mismatched.correlation, 'MISMATCH')
  const mismatchBlock = nativeIdentityBlock({ job: jobRow, capture: mismatched, knowledge })
  const mismatchVerdict = identityVerdict({ job: { ...jobRow, result: { delegation: { delegation_verified: false, verification_status: 'NOT_EVIDENCED', identity: mismatchBlock.identity } } }, knowledge })
  assert.equal(mismatchVerdict.status, 'MISMATCH')
  // Sin completar el `wait_agent`, la captura no acredita nada.
  assert.equal(captureIdentity(captureEvents().filter(event => event.type === 'tool_call')).correlation, 'NOT_EVIDENCED')

  // Bloque que el worker debe emitir a partir de la captura nativa.
  const block = nativeIdentityBlock({ job: jobRow, capture: matched, knowledge })
  assert.equal(block.identity.source, NATIVE_SOURCE)
  assert.equal(block.identity.agent_key, 'qa-director')
  assert.deepEqual(block.identity.profile, { key: 'department-qa', revision: 1 })
  assert.equal(block.verdict.status, 'VERIFIED')
  assert.equal(block.verdict.profile_bound, true)

  // Sin correlación (o con el objeto vacío) el mismo bloque queda NO acreditado.
  for (const capture of [null, {}, { correlation: 'NOT_EVIDENCED', trace: [] }, mismatched, captureIdentity(captureEvents().filter(event => event.type === 'tool_call'))]) {
    const empty = nativeIdentityBlock({ job: jobRow, capture, knowledge })
    assert.notEqual(empty.verdict.status, 'VERIFIED')
    assert.equal(empty.verdict.profile_bound, false)
    assert.ok(empty.verdict.reasons.length > 0)
  }
})

test('el nombre del agente y el hash del prompt no acreditan identidad', () => {
  const byName = { ...jobRow, result: { delegation: { delegation_verified: true, verification_status: 'VERIFIED', identity: { status: 'VERIFIED', source: 'AGENT_NAME', correlation: 'MATCHED', agent_key: 'qa-director', department_id: 9, profile: { key: 'department-qa', revision: 1 } } } } }
  const verdictName = identityVerdict({ job: byName, knowledge })
  assert.equal(verdictName.status, 'NOT_EVIDENCED')
  assert.ok(verdictName.reasons.includes('IDENTITY_SOURCE_NOT_NATIVE:AGENT_NAME'))

  const byPrompt = { ...byName, result: { delegation: { ...byName.result.delegation, identity: { ...byName.result.delegation.identity, source: 'PROMPT_HASH' } } } }
  assert.equal(identityVerdict({ job: byPrompt, knowledge }).status, 'NOT_EVIDENCED')

  // Perfil que no corresponde al departamento real del trabajo.
  const wrongProfile = { ...byName, result: { delegation: { ...byName.result.delegation, identity: { ...byName.result.delegation.identity, source: NATIVE_SOURCE, profile: { key: 'department-executive', revision: 1 } } } } }
  const verdictProfile = identityVerdict({ job: wrongProfile, knowledge })
  assert.equal(verdictProfile.status, 'NOT_EVIDENCED')
  assert.ok(verdictProfile.reasons.some(reason => reason.startsWith('IDENTITY_PROFILE_MISMATCH')))

  // Y sin la revisión de conocimiento real, tampoco.
  assert.equal(identityVerdict({ job: { ...byName, result: { delegation: { ...byName.result.delegation, identity: { ...byName.result.delegation.identity, source: NATIVE_SOURCE } } } }, knowledge: [] }).status, 'NOT_EVIDENCED')
})

test('con la cadena de permisos intacta, la fase acompaña sin saltarse pasos', () => {
  const evidence = { D1_INITIAL: 'VERIFIED' }
  const grants = [{ task_key: 'D9_QA', agent_key: 'qa-director', mode: 'GRANTED', created_at: new Date(NOW).toISOString(), expires_at: new Date(NOW + 3_600_000).toISOString(), authorization_id: 'auth-d9', scope: 'SINGLE_DISPATCH' }]
  const phase = deriveMissionPhase({ mission, authorizations: grants, evidence, jobs: [], findings: [], now: NOW + 1000 })
  assert.equal(phase.phase, 'PARTIALLY_AUTHORIZED')
  const sequence = sequenceState({ mission, evidence, authorizations: grants, jobs: [], now: NOW + 1000 })
  assert.equal(sequence.next_task_key, 'D9_QA')
  assert.equal(sequence.states.find(state => state.task_key === 'D9_QA').gate, 'READY_TO_DISPATCH')
  assert.equal(sequence.states.at(-1).dispatchable, false)
  // Los agentes de la cadena son exactamente los que el worker rotativo puede adoptar.
  assert.deepEqual([...CHAIN_AGENTS].sort(), ['executive-orchestrator', 'internal-auditor', 'qa-director'])
})
