// Etapa 15, paso 1 · autorización POR TAREA: lo que se concede, a quién, para qué y hasta cuándo.
//
// El defecto que estas pruebas fijan está en el centro de la etapa: la etapa 12 exigía una
// autorización de PLAN viva para la decisión final, y esa misma autorización tenía que revocarse
// para rotar. Rotar es obligatorio con techo de dos operativos. Resultado: la aprobación final
// era inalcanzable, o exigía reabrir una habilitación global.
//
// Aquí se prueba que la autorización nueva es por tarea, de un solo despacho, con vencimiento, y
// que la rotación sólo revoca lo pendiente de la tarea afectada — nunca la historia consumida.

import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCompanyMission } from '../../hive/worker/company-mission.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import {
  AUTHORIZATION_CODES, DEFAULT_TTL_MINUTES, HUMAN_GATE_KEY, MAX_TTL_MINUTES, TASK_KEYS,
  activeAuthorization, authorizeTask, authorizationSummary, consumeAuthorization, dispatchKeyOf,
  effectiveMode, finalDecisionReadiness, historyFor, revokeAuthorization, rotationRevocations,
} from '../../hive/worker/company-authorization.mjs'

const request = '44444444-4444-4444-8444-444444444444'
const catalog = state => DEPARTMENTS.map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledge = revision => DEPARTMENTS.map(department => ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))
// El estado real de TEST: hugo y D1 operativos, D9 y D14 en REGISTERED (rotación pendiente).
const realCensus = catalog('REGISTERED').map(entry => entry.department_id === 1 ? { ...entry, state: 'OPERATIVE' } : entry)
const mission = buildCompanyMission({ catalog: realCensus, knowledge: knowledge(1), requestId: request, prompt: 'Misión con dos rotaciones' })
const now = Date.parse('2026-12-02T10:00:00Z')
const PERSON = 'sebastian.zoth'

const grant = (overrides = {}) => authorizeTask({
  mission, taskKey: 'D1_INITIAL', authorizedBy: PERSON, reason: 'autorizo el primer turno del plan',
  now, authorizations: [], findings: [], evidence: {}, ...overrides,
})

const consumed = (taskKey, { agentKey, createdAt = now } = {}) => ({
  authorization_id: `auth-${taskKey}`,
  task_key: taskKey,
  agent_key: agentKey ?? mission.tasks.find(task => task.task_key === taskKey).agent_key,
  mode: 'CONSUMED',
  scope: 'SINGLE_DISPATCH',
  approved_by: PERSON,
  created_at: new Date(createdAt).toISOString(),
  expires_at: new Date(createdAt + 3_600_000).toISOString(),
  dispatch_key: dispatchKeyOf(request, taskKey),
})

test('la concesión es de una tarea, un agente, un despacho y con vencimiento', () => {
  const result = grant()
  assert.equal(result.ok, true)
  assert.equal(result.code, AUTHORIZATION_CODES.GRANTED)
  assert.equal(result.task_key, 'D1_INITIAL')
  assert.equal(result.agent_key, 'executive-orchestrator')
  assert.equal(result.scope, 'SINGLE_DISPATCH')
  assert.equal(result.mode, 'GRANTED')
  assert.equal(result.grants_global_execution, false)
  assert.equal(result.activates_agent, false)
  assert.equal(result.jobs_enqueued, 0)
  assert.equal(result.inference, 0)
  assert.equal(result.ttl_minutes, DEFAULT_TTL_MINUTES)
  assert.equal(Date.parse(result.expires_at) - Date.parse(result.created_at), DEFAULT_TTL_MINUTES * 60_000)
})

test('una concesión vence: pasada la hora deja de ser vigente sin que nadie la revoque', () => {
  const result = grant({ ttlMinutes: 15 })
  assert.equal(effectiveMode({ ...result, mode: 'GRANTED' }, now + 14 * 60_000), 'GRANTED')
  assert.equal(effectiveMode({ ...result, mode: 'GRANTED' }, now + 16 * 60_000), 'EXPIRED')
  assert.equal(activeAuthorization([{ ...result, mode: 'GRANTED' }], 'D1_INITIAL', now + 16 * 60_000), null)
})

test('la compuerta humana no se autoriza ni se despacha como trabajo de IA', () => {
  for (const key of [HUMAN_GATE_KEY, 'SUPER_ADMIN ']) {
    const result = grant({ taskKey: key })
    assert.equal(result.ok, false)
    assert.equal(result.code, AUTHORIZATION_CODES.HUMAN_GATE_NOT_AUTHORIZABLE)
  }
  assert.equal(TASK_KEYS.includes(HUMAN_GATE_KEY), false)
})

test('sin persona, sin motivo o con vencimiento absurdo no hay concesión', () => {
  assert.equal(grant({ authorizedBy: 'corto' }).code, AUTHORIZATION_CODES.AUTHORIZED_BY_REQUIRED)
  assert.equal(grant({ authorizedBy: '' }).code, AUTHORIZATION_CODES.AUTHORIZED_BY_REQUIRED)
  assert.equal(grant({ reason: 'corto' }).code, AUTHORIZATION_CODES.REASON_REQUIRED)
  assert.equal(grant({ ttlMinutes: 0 }).code, AUTHORIZATION_CODES.TTL_INVALID)
  assert.equal(grant({ ttlMinutes: MAX_TTL_MINUTES + 1 }).code, AUTHORIZATION_CODES.TTL_INVALID)
  assert.equal(grant({ ttlMinutes: 1.5 }).code, AUTHORIZATION_CODES.TTL_INVALID)
  // Quien autoriza no puede ser el agente que ejecuta: eso sería autoaprobación.
  const selfApproval = grant({ authorizedBy: 'qa-director' })
  assert.equal(selfApproval.code, AUTHORIZATION_CODES.AUTHORIZED_BY_MUST_BE_PERSON)
})

test('no se autoriza la tarea siguiente sin evidencia VERIFICADA de su dependencia', () => {
  const early = grant({ taskKey: 'D9_QA', evidence: {} })
  assert.equal(early.code, AUTHORIZATION_CODES.DEPENDENCY_NOT_VERIFIED)
  assert.deepEqual(early.pending, ['D1_INITIAL'])
  // Una dependencia «casi» verificada no cuenta: sólo 'VERIFIED'.
  assert.equal(grant({ taskKey: 'D9_QA', evidence: { D1_INITIAL: 'SUCCEEDED' } }).code, AUTHORIZATION_CODES.DEPENDENCY_NOT_VERIFIED)
  const ready = grant({ taskKey: 'D9_QA', evidence: { D1_INITIAL: 'VERIFIED' } })
  assert.equal(ready.ok, true)
  assert.equal(ready.agent_key, 'qa-director')
})

test('una tarea con bloqueo duro no se autoriza, y una con rotación sí', () => {
  const disabled = buildCompanyMission({
    requestId: request, knowledge: knowledge(1),
    catalog: catalog('OPERATIVE').map(entry => entry.department_id === 14 ? { ...entry, state: 'DISABLED' } : entry),
  })
  const blocked = authorizeTask({
    mission: disabled, taskKey: 'D14_AUDIT', authorizedBy: PERSON, reason: 'intento autorizar auditoría',
    now, authorizations: [], findings: [], evidence: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED' },
  })
  // La misión entera queda bloqueada: es lo primero que se declara.
  assert.equal(blocked.code, AUTHORIZATION_CODES.MISSION_BLOCKED)

  // Y si alguien manipulase el plan para que el estado no lo delate, la tarea sigue negándose.
  const tampered = {
    ...mission,
    status: 'ROTATION_REQUIRED',
    tasks: mission.tasks.map(task => task.task_key === 'D14_AUDIT'
      ? { ...task, availability: 'BLOCKED', availability_reason: 'AGENT_DISABLED', catalog_state: 'DISABLED' }
      : task),
  }
  const tamperedResult = authorizeTask({
    mission: tampered, taskKey: 'D14_AUDIT', authorizedBy: PERSON, reason: 'intento sobre plan manipulado',
    now, authorizations: [], findings: [], evidence: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED' },
  })
  assert.equal(tamperedResult.code, AUTHORIZATION_CODES.TASK_BLOCKED)
  assert.equal(tamperedResult.reason, 'AGENT_DISABLED')

  // D9_QA está ROTATABLE: se puede autorizar la tarea (el despacho exigirá además OPERATIVE).
  const rotatable = authorizeTask({
    mission, taskKey: 'D9_QA', authorizedBy: PERSON, reason: 'autorizo el turno de QA',
    now, authorizations: [], findings: [], evidence: { D1_INITIAL: 'VERIFIED' },
  })
  assert.equal(rotatable.ok, true)
  assert.equal(rotatable.agent_key, 'qa-director')
})

test('un hallazgo alto abierto bloquea la concesión; cerrado no', () => {
  const findings = [{ finding_id: 'f1', task_key: 'D1_INITIAL', severity: 'HIGH', status: 'OPEN' }]
  assert.equal(grant({ findings }).code, AUTHORIZATION_CODES.BLOCKING_FINDING_OPEN)
  assert.equal(grant({ findings: [{ ...findings[0], status: 'CLOSED' }] }).ok, true)
  // Un hallazgo de otra tarea no bloquea ésta, pero sí decide en la aprobación final.
  assert.equal(grant({ findings: [{ ...findings[0], task_key: 'D14_AUDIT' }] }).ok, true)
})

test('no hay dos concesiones vivas para la misma tarea, pero sí historial', () => {
  const first = grant()
  const again = grant({ authorizations: [{ ...first, mode: 'GRANTED' }] })
  assert.equal(again.code, AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_ACTIVE)
  // Revocada la anterior, se puede conceder otra; la primera queda en el historial.
  const revoked = revokeAuthorization({ authorization: { ...first, mode: 'GRANTED' }, revokedBy: PERSON, reason: 'rotación', now })
  assert.equal(revoked.ok, true)
  assert.equal(revoked.mode, 'REVOKED')
  assert.equal(revoked.keeps_history, true)
  const second = grant({ authorizations: [{ ...first, mode: 'REVOKED' }] })
  assert.equal(second.ok, true)
  const history = historyFor([{ ...first, mode: 'REVOKED' }, { ...second, mode: 'GRANTED' }], 'D1_INITIAL')
  assert.equal(history.length, 2)
})

test('una concesión revocada no se puede consumir; una consumida no se revoca', () => {
  const base = { ...grant(), mode: 'GRANTED' }
  const consumedResult = consumeAuthorization({
    authorization: base, requestId: request, taskKey: 'D1_INITIAL', agentKey: 'executive-orchestrator', now,
  })
  assert.equal(consumedResult.ok, true)
  assert.equal(consumedResult.mode, 'CONSUMED')
  assert.equal(consumedResult.dispatch_key, dispatchKeyOf(request, 'D1_INITIAL'))

  const revoked = revokeAuthorization({ authorization: { ...base, mode: 'REVOKED' }, revokedBy: PERSON, reason: 'x', now })
  assert.equal(revoked.code, AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_REVOKED)

  const cannotConsumeRevoked = consumeAuthorization({
    authorization: { ...base, mode: 'REVOKED' }, requestId: request, taskKey: 'D1_INITIAL', agentKey: 'executive-orchestrator', now,
  })
  assert.equal(cannotConsumeRevoked.code, AUTHORIZATION_CODES.AUTHORIZATION_NOT_ACTIVE)

  const cannotRevokeConsumed = revokeAuthorization({ authorization: { ...base, mode: 'CONSUMED' }, revokedBy: PERSON, reason: 'x', now })
  assert.equal(cannotRevokeConsumed.code, AUTHORIZATION_CODES.AUTHORIZATION_ALREADY_CONSUMED)

  // Consumir con otro agente no vale: la concesión está ligada al agente del plan.
  const wrongAgent = consumeAuthorization({
    authorization: base, requestId: request, taskKey: 'D1_INITIAL', agentKey: 'qa-director', now,
  })
  assert.equal(wrongAgent.ok, false)

  // Vencida, tampoco.
  const expired = consumeAuthorization({
    authorization: { ...base, expires_at: new Date(now - 1000).toISOString() },
    requestId: request, taskKey: 'D1_INITIAL', agentKey: 'executive-orchestrator', now,
  })
  assert.equal(expired.code, AUTHORIZATION_CODES.AUTHORIZATION_EXPIRED)
})

test('rotar revoca sólo lo pendiente de esa tarea y conserva la historia consumida', () => {
  const authorizations = [
    { ...grant(), mode: 'GRANTED', authorization_id: 'pendiente-d9', task_key: 'D9_QA', agent_key: 'qa-director' },
    consumed('D1_INITIAL'),
    { ...grant(), mode: 'GRANTED', authorization_id: 'pendiente-d1f', task_key: 'D1_FINAL' },
  ]
  const result = rotationRevocations({ taskKey: 'D9_QA', authorizations, now })
  assert.deepEqual(result.revoke, ['pendiente-d9'])
  assert.deepEqual(result.preserves, ['auth-D1_INITIAL'])
  assert.equal(result.revokes_consumed_history, false)
  assert.equal(result.activates_agent, false)
})

test('la decisión final exige evidencia verificada y la concesión que respaldó cada despacho', () => {
  const all = TASK_KEYS.map(key => consumed(key))
  const evidence = Object.fromEntries(TASK_KEYS.map(key => [key, 'VERIFIED']))
  const jobs = Object.fromEntries(TASK_KEYS.map(key => [key, { dispatch_key: dispatchKeyOf(request, key), state: 'SUCCEEDED' }]))

  const ready = finalDecisionReadiness({ mission, authorizations: all, evidence, jobs, findings: [], now })
  assert.equal(ready.ok, true, ready.problems.join(','))
  assert.equal(ready.requires_global_authorization, false, 'el interbloqueo de la etapa 12 desaparece')
  assert.equal(ready.requires_per_task_dispatch_authorization, true)
  assert.equal(ready.grants_execution, false)
  assert.equal(ready.detail.length, 4)

  // Sin evidencia de una tarea, no hay aprobación.
  const missingEvidence = finalDecisionReadiness({
    mission, authorizations: all, evidence: { ...evidence, D14_AUDIT: 'NO_EVIDENCE' }, jobs, findings: [], now,
  })
  assert.equal(missingEvidence.ok, false)
  assert.ok(missingEvidence.problems.some(problem => problem.includes('D14_AUDIT')), missingEvidence.problems.join(','))

  // Con evidencia pero sin la concesión que respaldó el despacho, tampoco: no se acepta un
  // «SUCCEEDED» huérfano de autorización.
  const unlinked = finalDecisionReadiness({
    mission, authorizations: all.filter(entry => entry.task_key !== 'D9_QA'), evidence, jobs, findings: [], now,
  })
  assert.ok(unlinked.problems.includes('AUTHORIZATION_NOT_LINKED:D9_QA'), unlinked.problems.join(','))

  // Una concesión consumida para OTRO despacho no sirve.
  const wrongKey = all.map(entry => entry.task_key === 'D9_QA' ? { ...entry, dispatch_key: 'plan:otro:D9_QA' } : entry)
  assert.ok(finalDecisionReadiness({ mission, authorizations: wrongKey, evidence, jobs, findings: [], now })
    .problems.includes('AUTHORIZATION_NOT_LINKED:D9_QA'))

  // Un hallazgo abierto impide aprobar, aunque todo lo demás esté en orden.
  const withFinding = finalDecisionReadiness({
    mission, authorizations: all, evidence, jobs, findings: [{ finding_id: 'f', status: 'OPEN', severity: 'LOW' }], now,
  })
  assert.ok(withFinding.problems.includes('FINDING_OPEN:1'), withFinding.problems.join(','))
})

test('el resumen por tarea dice qué falta, sin inventar estados', () => {
  const authorizations = [consumed('D1_INITIAL'), { ...grant({ taskKey: 'D9_QA', evidence: { D1_INITIAL: 'VERIFIED' } }), mode: 'GRANTED', authorization_id: 'a2' }]
  const summary = authorizationSummary({
    mission, authorizations, evidence: { D1_INITIAL: 'VERIFIED' }, findings: [], now,
  })
  assert.deepEqual(summary.map(entry => entry.task_key), ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL'])
  assert.equal(summary[0].evidence, 'VERIFIED')
  assert.equal(summary[0].last_mode, 'CONSUMED')
  assert.equal(summary[0].consumed_dispatch_key, dispatchKeyOf(request, 'D1_INITIAL'))
  assert.equal(summary[1].active_authorization?.mode, 'GRANTED')
  assert.equal(summary[2].active_authorization, null)
  assert.equal(summary[2].evidence, 'NO_EVIDENCE')
  assert.equal(summary[3].rotation_required, false)
})

test('la autorización no convierte el plan en ejecutable', () => {
  const result = grant()
  assert.equal(result.ok, true)
  assert.equal(mission.execution_authorized, false)
  assert.equal(mission.mode, 'PLAN_ONLY')
  // Nada de lo devuelto dice «listo para ejecutar»: sólo «concedido para un despacho».
  assert.equal(Object.hasOwn(result, 'executable'), false)
  assert.equal(Object.hasOwn(result, 'authorized'), false)
})
