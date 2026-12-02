// Identidad del especialista: ¿el que respondió es el que el plan autorizó?
//
// Hasta la etapa 8, `delegation_verified` sólo comparaba identificadores del plan con los del
// trabajo. Eso acredita coherencia, no existencia: un prompt bien formado se parece mucho a una
// delegación real. Estas pruebas fijan lo contrario — sin evidencia del transporte
// (`spawn_teammate` + `wait_agent`) no se verifica; con evidencia contradictoria se marca
// MISMATCH y el resultado no se publica como éxito.
//
// Deterministas: no hay red, ni proveedor, ni base de datos.

import test from 'node:test'
import assert from 'node:assert/strict'
import { IDENTITY_VERSION, extractTeammateEvidence, normalizeTeammate, verifySpecialistIdentity } from '../../hive/worker/specialist-identity.mjs'

const task = {
  task_key: 'D1',
  agent_key: 'executive-orchestrator',
  department_id: 1,
  profile: { key: 'department-executive', revision: 3 },
}
const job = { id: '11111111-2222-4333-8444-555555555555', agent_key: 'executive-orchestrator', department_id: 1 }
const profile = { knowledge_key: 'department-executive', revision: 3, department_id: 1 }

const spawn = (overrides = {}) => ({
  tool: 'spawn_teammate',
  spawn_id: 'spawn-7788',
  session_id: 'sess-42',
  agent_id: 'executive-orchestrator',
  department_id: 1,
  profile: { key: 'department-executive', revision: 3 },
  ...overrides,
})
const wait = (overrides = {}) => ({
  tool: 'wait_agent',
  spawn_id: 'spawn-7788',
  session_id: 'sess-42',
  agent_id: 'executive-orchestrator',
  department_id: 1,
  status: 'COMPLETED',
  ...overrides,
})

test('sin evidencia de transporte la identidad NO se verifica, y se dice por qué', () => {
  const result = verifySpecialistIdentity({ job, task, profile, source: { text: 'respuesta correcta', provider: 'harness-team' } })
  assert.equal(result.status, 'NOT_EVIDENCED')
  assert.equal(result.verified, false)
  assert.deepEqual(result.problems, ['IDENTITY_EVIDENCE_MISSING'])
  // Nada se rellena por suposición.
  assert.equal(result.evidence.spawn_id, null)
  assert.equal(result.evidence.wait_id, null)
})

test('spawn_teammate y wait_agent correlacionados verifican la identidad', () => {
  const result = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn(), wait_agent: wait() } } })
  assert.equal(result.status, 'VERIFIED')
  assert.equal(result.verified, true)
  assert.deepEqual(result.problems, [])
  assert.equal(result.evidence.spawn_id, 'spawn-7788')
  assert.equal(result.evidence.session_id, 'sess-42')
  assert.equal(result.evidence.agent_id, 'executive-orchestrator')
  assert.equal(result.evidence.department_id, 1)
  assert.deepEqual(result.evidence.profile, { key: 'department-executive', revision: 3 })
  assert.equal(result.evidence.version, IDENTITY_VERSION)
})

test('acepta la forma de llamadas de herramienta y las variantes de nombre de campo', () => {
  const source = {
    tool_calls: [
      { name: 'spawn_teammate', id: 'spawn-99', session: 's-1', agent_key: 'executive-orchestrator', department: '1', profile_key: 'department-executive', profile_revision: '3' },
      { name: 'wait_agent', id: 'spawn-99', session: 's-1', agent: 'executive-orchestrator', state: 'done' },
    ],
  }
  const result = verifySpecialistIdentity({ job, task, profile, source })
  assert.equal(result.status, 'VERIFIED', JSON.stringify(result.problems))
  assert.equal(result.evidence.spawn_id, 'spawn-99')
  assert.equal(result.evidence.wait_status, 'DONE')
})

test('un wait_agent de otra sesión u otro especialista es MISMATCH, no "parecido suficiente"', () => {
  const otherSession = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn(), wait_agent: wait({ session_id: 'sess-99' }) } } })
  assert.equal(otherSession.status, 'MISMATCH')
  assert.ok(otherSession.problems.includes('SESSION_MISMATCH'))
  assert.equal(otherSession.verified, false)

  const otherSpawn = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn(), wait_agent: wait({ spawn_id: 'spawn-0000' }) } } })
  assert.equal(otherSpawn.status, 'MISMATCH')
  assert.ok(otherSpawn.problems.includes('SPAWN_WAIT_MISMATCH'))

  const otherAgent = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn({ agent_id: 'qa-director' }), wait_agent: wait() } } })
  assert.equal(otherAgent.status, 'MISMATCH')
  assert.ok(otherAgent.problems.includes('AGENT_MISMATCH'))
})

test('otro departamento o otro perfil no acreditan la delegación del plan', () => {
  const otherDepartment = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn({ department_id: 9 }), wait_agent: wait() } } })
  assert.equal(otherDepartment.status, 'MISMATCH')
  assert.ok(otherDepartment.problems.includes('DEPARTMENT_MISMATCH'))

  const otherProfile = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn({ profile: { key: 'department-qa', revision: 3 } }), wait_agent: wait() } } })
  assert.equal(otherProfile.status, 'MISMATCH')
  assert.ok(otherProfile.problems.includes('PROFILE_MISMATCH'))

  const otherRevision = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn({ profile: { key: 'department-executive', revision: 2 } }), wait_agent: wait() } } })
  assert.equal(otherRevision.status, 'MISMATCH')
  assert.ok(otherRevision.problems.includes('PROFILE_REVISION_MISMATCH'))
})

test('un wait_agent que no terminó (o sin estado) no acredita nada', () => {
  const running = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn(), wait_agent: wait({ status: 'RUNNING' }) } } })
  assert.equal(running.status, 'MISMATCH')
  assert.ok(running.problems.includes('WAIT_NOT_COMPLETED'))

  const noStatus = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn(), wait_agent: wait({ status: null }) } } })
  assert.equal(noStatus.status, 'NOT_EVIDENCED')
  assert.ok(noStatus.problems.includes('WAIT_STATUS_MISSING'))
})

test('un trabajo sin plan no aplica: no se inventa un especialista inexistente', () => {
  const result = verifySpecialistIdentity({ job: { id: 'x', agent_key: 'executive-orchestrator' }, task: null, profile: null, source: { text: 'ok' } })
  assert.equal(result.status, 'NOT_APPLICABLE')
  assert.equal(result.verified, false)
  assert.deepEqual(result.problems, [])
})

test('un spawn sin wait no se da por bueno: faltaría la finalización', () => {
  const result = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: spawn() } } })
  assert.equal(result.status, 'NOT_EVIDENCED')
  assert.ok(result.problems.includes('WAIT_AGENT_MISSING'))
})

test('normaliza y extrae sin romper con formas inesperadas', () => {
  assert.equal(normalizeTeammate(null), null)
  assert.deepEqual(extractTeammateEvidence(null), { spawn: null, wait: null, found: false })
  assert.deepEqual(extractTeammateEvidence({ text: 'sin herramientas' }), { spawn: null, wait: null, found: false })
  const flat = extractTeammateEvidence([spawn(), wait()])
  assert.equal(flat.found, true)
  assert.equal(flat.spawn.id, 'spawn-7788')
  // Un objeto vacío en la clave no debe convertirse en evidencia válida.
  const emptyEntry = verifySpecialistIdentity({ job, task, profile, source: { transport: { spawn_teammate: {}, wait_agent: {} } } })
  assert.equal(emptyEntry.status, 'NOT_EVIDENCED')
  assert.ok(emptyEntry.problems.includes('SPAWN_ID_MISSING'))
})
