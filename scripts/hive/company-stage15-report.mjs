#!/usr/bin/env node
// UGO Hive · etapa 15, paso 1 · informe verificable de autorización, transición y coordinación.
//
// Qué comprueba (todo con funciones puras del repositorio, sin base, sin red y sin inferencia):
//   1. los departamentos se distinguen entre operativo, rotable y bloqueado de verdad;
//   2. la misión se prepara completa aunque no todos los departamentos estén operativos;
//   3. la máquina de fases y sus transiciones permitidas/no permitidas;
//   4. autorizaciones por tarea: alcance, TTL y nada de habilitación global;
//   5. la secuencia obligatoria D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL → SUPER_ADMIN;
//   6. la evidencia verificada es requisito para autorizar el paso siguiente;
//   7. la revocación necesaria para rotar NO inutiliza la decisión humana final;
//   8. recuperación segura por timeout, interrupción, identidad no acreditada y fallo funcional;
//   9. la compuerta humana no se puede despachar como trabajo de IA;
//  11. la consola recibe de la API todos los campos que pinta (cotejo real con el normalizador).
//
// Qué NO hace: no aplica migraciones, no activa agentes, no encola trabajos, no concede nada.
//
//   node scripts/hive/company-stage15-report.mjs          (informe legible)
//   node scripts/hive/company-stage15-report.mjs --json   (mismo informe en JSON)

import { existsSync, readFileSync } from 'node:fs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { buildCompanyMission, auditCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { authorizeTask, authorizationSummary, finalDecisionReadiness, revokeAuthorization, consumeAuthorization, rotationRevocations, MAX_TTL_MINUTES, AUTHORIZATION_SCOPE, HUMAN_GATE_KEY, TASK_KEYS } from '../../hive/worker/company-authorization.mjs'
import { deriveMissionPhase, canTransition, sequenceState, TRANSITIONS } from '../../hive/worker/company-transition.mjs'
import { classifyOutcome, planRecovery, CAUSES } from '../../hive/worker/company-recovery.mjs'
import { buildCompanyView } from '../../hive/worker/company-state.mjs'
import { normalizeMission, MISSION_PHASES } from '../../hive/console-api/company-missions.mjs'
import { DECLARED_AGENT_STATES, STAGE15_MISSION_REQUEST_ID, declaredCatalog, declaredKnowledge } from './declared-test-state.mjs'

const REPORT_VERSION = 'company-stage15-report-v1'
const MIGRATION = 'hive/neon/migrations/15_stage15_task_authorization.sql'
const NOW = Date.parse('2026-12-02T00:00:00Z')
const PERSON = 'operadora-humana-01'
const REASON = 'revisión de la cadena integral'

const declaredSnapshot = () => ({
  environment: 'TEST',
  generated_at: null,
  plan_execution_authorized: false,
  emergency: { stop: false },
  activation: DEPARTMENTS.map(department => ({
    department_id: department.id,
    agent_state: DECLARED_AGENT_STATES[department.id] ?? 'MISSING',
    profile: department.profile_key,
    succeeded_jobs: 0,
  })),
  departments: DEPARTMENTS.map(department => {
    const state = DECLARED_AGENT_STATES[department.id] ?? 'MISSING'
    return { id: department.id, agents_total: 1, operative: state === 'OPERATIVE' ? 1 : 0, registered: state === 'REGISTERED' ? 1 : 0, disabled: 0 }
  }),
})

/** Historial de autorizaciones de un ensayo en memoria: nada de esto toca la base. */
function rehearsal(mission) {
  const authorizations = []
  const evidence = {}
  const jobs = {}
  const findings = []
  const trail = []
  for (const key of TASK_KEYS) {
    const grant = authorizeTask({ mission, taskKey: key, authorizedBy: PERSON, reason: REASON, now: NOW, authorizations, findings, evidence })
    trail.push({ step: `authorize:${key}`, code: grant.code })
    if (!grant.ok) continue
    const row = { authorization_id: `auth-${key}`, ...grant }
    authorizations.push(row)
    const consumed = consumeAuthorization({ authorization: authorizations.at(-1), requestId: mission.request_id, taskKey: key, agentKey: grant.agent_key, jobKey: null, now: NOW + 60_000 })
    trail.push({ step: `consume:${key}`, code: consumed.code })
    if (consumed.ok) {
      authorizations[authorizations.length - 1] = { ...authorizations.at(-1), ...consumed, authorization_id: `auth-${key}` }
      evidence[key] = 'VERIFIED'
      jobs[key] = { dispatch_key: consumed.dispatch_key, state: 'SUCCEEDED', identity_status: 'VERIFIED' }
    }
  }
  return { authorizations, evidence, jobs, findings, trail }
}

/** Lo mismo pero revocando tras la rotación: debe seguir habiendo decisión final posible. */
function rotationVsDecision(mission) {
  const { authorizations, evidence, jobs } = rehearsal(mission)
  // Para rotar hay que revocar algo: se concede una autorización PENDIENTE de D1_FINAL (la tarea
  // cuyo cargo va a rotar) y se comprueba que revocarla no invalida la decisión humana final.
  const pending = authorizeTask({ mission, taskKey: 'D1_FINAL', authorizedBy: PERSON, reason: REASON, now: NOW + 90_000, authorizations, findings: [], evidence })
  if (pending.ok) authorizations.push({ authorization_id: 'auth-pending-D1_FINAL', ...pending })
  const revocations = rotationRevocations({ taskKey: 'D1_FINAL', authorizations, now: NOW + 120_000 })
  const withRotation = authorizations.map(row => {
    if (!revocations.revoke.includes(row.authorization_id)) return row
    const revoked = revokeAuthorization({ authorization: row, revokedBy: PERSON, reason: 'rotación del cargo', now: NOW + 120_000 })
    return revoked.ok ? { ...row, mode: 'REVOKED', revoked_at: revoked.revoked_at } : row
  })
  const afterRotation = finalDecisionReadiness({ mission, decision: 'APPROVED', authorizations: withRotation, evidence, findings: [], jobs, now: NOW + 180_000 })
  // Contraprueba: con sólo autorizaciones revocadas la decisión final debe quedar imposible.
  // Contraprueba: si una rotación mal hecha revocara también las consumidas, la decisión humana
  // final quedaría imposible. Debe ser false: la protección no se debilita.
  const revokedOnly = withRotation.map(row => ({ ...row, mode: 'REVOKED', revoked_at: row.revoked_at ?? new Date(NOW).toISOString() }))
  const afterFullRevocation = finalDecisionReadiness({ mission, decision: 'APPROVED', authorizations: revokedOnly, evidence, findings: [], jobs, now: NOW + 180_000 })
  return {
    revocations_planned: revocations.revoke.length,
    preserves_consumed_history: revocations.revokes_consumed_history === false && revocations.preserves.length > 0,
    final_decision_after_rotation_ok: afterRotation.ok,
    final_decision_problems: afterRotation.problems,
    final_decision_after_full_revocation_ok: afterFullRevocation.ok,
    requires_global_authorization: afterRotation.requires_global_authorization,
  }
}

/**
 * Recuperación segura: se coloca la cadena con D1_INITIAL ya verificado y el trabajo de D9_QA en
 * cada situación anómala. Lo que importa es el plan que sale: ninguna causa reanuda la cadena sola
 * sin dejar constancia, y la evidencia previa nunca se reescribe.
 */
function recoveryMatrix(mission) {
  const verifiedJob = (taskKey) => ({
    plan_task: taskKey,
    idempotency_key: `${mission.request_id}:${taskKey}`,
    state: 'SUCCEEDED',
    evidence_ref: `ev:${taskKey}`,
    result: { delegation: { delegation_verified: true, identity_status: 'VERIFIED' } },
  })
  const failing = {
    TIMEOUT: { state: 'FAILED', last_error: 'job timeout after 900s' },
    PARTIAL: { state: 'CANCELLED_UNKNOWN', result: { partial: true } },
    INTERRUPTED: { state: 'LEASED', lease_expires_at: new Date(NOW - 60_000).toISOString() },
    FAILED: { state: 'FAILED', last_error: 'functional failure: evidence missing' },
    IDENTITY: { state: 'SUCCEEDED', result: { delegation: { delegation_verified: false, identity_status: 'MISMATCH' } } },
  }
  return CAUSES.map(cause => {
    const jobs = [verifiedJob('D1_INITIAL'), {
      plan_task: 'D9_QA', idempotency_key: `${mission.request_id}:D9_QA`, evidence_ref: 'ev:D9_QA', ...failing[cause],
    }]
    const plan = planRecovery({ mission, jobs, findings: [], recoveries: [], evidenceBaseline: ['ev:D1_INITIAL'], now: NOW })
    return {
      cause,
      classified_as: classifyOutcome({ job: jobs[1], now: NOW }).cause,
      code: plan.code,
      action: plan.action,
      requires_human: plan.requires_human,
      preserves_evidence: plan.preserves_evidence,
      auto_resume: plan.action === 'RESUME' && plan.requires_human === false,
      inference: plan.inference ?? 0,
      jobs_enqueued: plan.jobs_enqueued ?? 0,
    }
  })
}

function sqlSurface() {
  if (!existsSync(MIGRATION)) return { present: false, functions: [], tables: [] }
  const sql = readFileSync(MIGRATION, 'utf8')
  const functions = [...new Set([...sql.matchAll(/create or replace function\s+([a-z_0-9.]+)/gi)].map(match => match[1]))].sort()
  const tables = [...new Set([...sql.matchAll(/create table if not exists\s+([a-z_0-9.]+)/gi)].map(match => match[1]))].sort()
  return { present: true, functions, tables }
}

/**
 * Cotejo consola↔API. El normalizador del servidor tiene que entregar la fase, las autorizaciones
 * por tarea, la evidencia y los recuentos; la vista del cliente (`src/mvp/companyMissions.ts`)
 * deriva de ahí `authorizations` y `verified_evidence`, y por eso también se comprueba que esas
 * claves existan en la fuente del cliente.
 */
function consoleContract(mission) {
  const payload = {
    request_id: mission.request_id,
    phase: 'PREPARED',
    mode: 'PLAN_ONLY',
    status: mission.status,
    execution_authorized: false,
    final_decision: 'PENDING',
    evidence_state: 'NO_EVIDENCE',
    blockers: [],
    tasks: mission.tasks.map(task => ({
      task_key: task.task_key,
      kind: task.kind,
      agent_key: task.agent_key,
      department_id: task.department_id,
      state: 'NOT_DISPATCHED',
      availability: task.availability ?? (task.kind === 'HUMAN_GATE' ? 'HUMAN' : 'UNKNOWN'),
      authorization_mode: 'NONE',
      evidence_status: 'NO_EVIDENCE',
      delegation_verified: false,
    })),
    task_authorizations: [],
    task_evidence: [],
    authorization_counts: { granted: 0, consumed: 0, revoked: 0 },
    evidence_counts: { verified: 0 },
    phase_detail: { verified_tasks: 0, agent_tasks: 4, pending_authorizations: 0, consumed_authorizations: 0 },
  }
  const normalized = normalizeMission(payload)
  const required = ['phase', 'phase_detail', 'task_authorizations', 'task_evidence', 'authorization_counts', 'evidence_counts', 'tasks']
  const taskRequired = ['availability', 'authorization_mode', 'evidence_status']
  const clientSource = readFileSync('src/mvp/companyMissions.ts', 'utf8')
  const clientKeys = ['authorizations', 'verified_evidence', 'authorization_mode', 'evidence_status', 'availability']
  const missingClient = clientKeys.filter(key => !clientSource.includes(key))
  return {
    ok: required.every(key => normalized?.[key] !== undefined)
      && normalized.tasks.every(task => taskRequired.every(key => task?.[key] !== undefined))
      && MISSION_PHASES.includes(normalized.phase)
      && missingClient.length === 0,
    phase: normalized?.phase ?? null,
    fields: required,
    task_fields: taskRequired,
    authorizations: normalized?.authorization_counts ?? null,
    verified_evidence: normalized?.evidence_counts?.verified ?? null,
    client_derived_keys: clientKeys,
    missing_client_keys: missingClient,
  }
}

export function buildStage15Report() {
  const mission = buildCompanyMission({ prompt: '', requestId: STAGE15_MISSION_REQUEST_ID, catalog: declaredCatalog(DEPARTMENTS), knowledge: declaredKnowledge(DEPARTMENTS) })
  const audit = auditCompanyMission(mission)
  const readiness = missionReadiness(mission)
  const view = buildCompanyView({ snapshot: declaredSnapshot(), mission, findings: [] })
  const phase = deriveMissionPhase({ mission, authorizations: [], evidence: {}, jobs: [], findings: [], now: NOW })
  const sequence = sequenceState({ mission, evidence: {}, authorizations: [], jobs: [], now: NOW })
  const matrix = authorizationSummary({ mission, authorizations: [], evidence: {}, findings: [], now: NOW })
  const humanGateGrant = authorizeTask({ mission, taskKey: HUMAN_GATE_KEY, authorizedBy: PERSON, reason: REASON, now: NOW })
  const ttlTooLong = authorizeTask({ mission, taskKey: 'D1_INITIAL', authorizedBy: PERSON, reason: REASON, now: NOW, ttlMinutes: MAX_TTL_MINUTES + 1 })
  const ttlTooShort = authorizeTask({ mission, taskKey: 'D1_INITIAL', authorizedBy: PERSON, reason: REASON, now: NOW, ttlMinutes: 0 })
  const agentAsPerson = authorizeTask({ mission, taskKey: 'D1_INITIAL', authorizedBy: 'executive-orchestrator', reason: REASON, now: NOW })
  const rehearsalResult = rehearsal(mission)
  const rotationDecision = rotationVsDecision(mission)
  const blockedRehearsal = authorizeTask({ mission, taskKey: 'D9_QA', authorizedBy: PERSON, reason: REASON, now: NOW, authorizations: [], findings: [], evidence: {} })

  const departments = view.departments.map(department => ({
    department_id: department.id,
    agent_key: department.agent_key,
    state: department.agent_state,
    rotatable: (view.rotation_required ?? []).some(item => item.department_id === department.id),
    blocking: (view.blocking ?? []).some(item => item.department_id === department.id),
  }))

  return {
    version: REPORT_VERSION,
    generated_at: new Date().toISOString(),
    executed: false,
    inference: 0,
    jobs_enqueued: 0,
    authorizations_granted: 0,
    departments: {
      total: departments.length,
      operative: departments.filter(department => department.state === 'OPERATIVE').length,
      rotatable: departments.filter(department => department.rotatable).map(department => department.agent_key),
      blocked: departments.filter(department => department.blocking).map(department => department.agent_key),
      requires_all_operative_to_prepare: false,
      prepared_without_all_operative: readiness.prepared === true,
    },
    mission: {
      request_id: mission.request_id,
      mode: mission.mode,
      status: mission.status,
      audit_ok: audit.ok,
      audit_problems: audit.problems,
      readiness,
      phase: phase.phase,
      sequence_next: sequence.next_task_key,
      order: sequence.sequence,
      sequence_preserved: sequence.sequence_preserved,
      next_gate_action: sequence.next_gate_action,
    },
    authorizations: {
      scope: AUTHORIZATION_SCOPE,
      max_ttl_minutes: MAX_TTL_MINUTES,
      matrix,
      human_gate_not_authorizable: humanGateGrant.code === 'HUMAN_GATE_NOT_AUTHORIZABLE',
      ttl_over_limit_rejected: ttlTooLong.code === 'TTL_INVALID',
      ttl_zero_rejected: ttlTooShort.code === 'TTL_INVALID',
      agent_cannot_authorize: agentAsPerson.code === 'AUTHORIZED_BY_MUST_BE_PERSON',
      blocked_task_not_authorizable: ['TASK_BLOCKED', 'MISSION_BLOCKED'].includes(blockedRehearsal.code),
      global_switch_untouched_by_call: humanGateGrant.grants_global_execution === undefined && ttlTooLong.grants_global_execution === undefined,
    },
    sequence: {
      required_order: mission.tasks.map(task => task.task_key),
      enforced: sequence.sequence_preserved === true,
      human_gate_last: sequence.sequence.at(-1) === HUMAN_GATE_KEY,
      next_gate_action: sequence.next_gate_action,
      states: sequence.states,
    },
    transition: {
      phases: MISSION_PHASES,
      allowed: Object.entries(TRANSITIONS).map(([from, targets]) => ({ from, to: Object.keys(targets) })),
      cannot_skip_to_approved: canTransition('PREPARED', 'APPROVED').ok === false,
      cannot_reopen_approved: canTransition('APPROVED', 'IN_PROGRESS').ok === false,
    },
    rehearsal: {
      trail: rehearsalResult.trail,
      evidence_verified: Object.values(rehearsalResult.evidence).length,
      consumed_authorizations: rehearsalResult.authorizations.filter(row => row.mode === 'CONSUMED').length,
      final_decision: finalDecisionReadiness({ mission, decision: 'APPROVED', authorizations: rehearsalResult.authorizations, evidence: rehearsalResult.evidence, jobs: rehearsalResult.jobs, findings: [], now: NOW + 300_000 }),
    },
    rotation_vs_decision: rotationDecision,
    recovery: recoveryMatrix(mission),
    sql: sqlSurface(),
    console: consoleContract(mission),
    blockers: [...new Set((view.blocking ?? []).map(item => `D${item.department_id ?? '?'}:${item.reason}`))].sort(),
    rotations_required: [...new Set((view.rotation_required ?? []).map(item => `D${item.department_id}:${item.agent_key}`))].sort(),
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const report = buildStage15Report()
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    const { departments, mission, authorizations, sequence, transition, rehearsal, rotation_vs_decision, recovery, sql, console: consoleReport } = report
    const lines = [
      `etapa 15 · informe ${report.version} · ${report.generated_at}`,
      `sin ejecución: inferencia=${report.inference} trabajos=${report.jobs_enqueued} autorizaciones concedidas por el informe=${report.authorizations_granted}`,
      '',
      `1-2. ${departments.total} departamentos · operativos ${departments.operative} · rotables ${departments.rotatable.length || 0} · bloqueados ${departments.blocked.length || 0}`,
      `     la misión se prepara sin todos operativos: ${departments.prepared_without_all_operative}`,
      `     misión: ${mission.mode} · ${mission.status} · fase ${mission.phase} · auditoría ${mission.audit_ok ? 'ok' : mission.audit_problems.join(',')}`,
      '',
      '3. transiciones:',
      ...transition.allowed.map(entry => `     ${entry.from} → ${entry.to.join(' | ') || '(final)'}`),
      `     salto directo a APPROVED prohibido: ${transition.cannot_skip_to_approved} · reabrir APPROVED prohibido: ${transition.cannot_reopen_approved}`,
      '',
      '4-6. autorizaciones por tarea:',
      ...authorizations.matrix.map(entry => `     ${entry.task_key.padEnd(11)} ${String(entry.agent_key).padEnd(24)} disponibilidad=${entry.availability} modo=${entry.last_mode} evidencia=${entry.evidence}`),
      `     alcance ${authorizations.scope} · TTL máximo ${authorizations.max_ttl_minutes} min · TTL excedido rechazado: ${authorizations.ttl_over_limit_rejected} · cero rechazado: ${authorizations.ttl_zero_rejected}`,
      `     agente no puede autorizar: ${authorizations.agent_cannot_authorize} · compuerta humana no autorizable: ${authorizations.human_gate_not_authorizable} · sin habilitación global: ${authorizations.global_switch_untouched_by_call}`,
      '',
      `5. secuencia obligatoria ${sequence.required_order.join(' → ')} · aplicada: ${sequence.enforced} · compuerta humana al final: ${sequence.human_gate_last}`,
      '',
      `7. revocación vs decisión final: revocaciones planificadas ${rotation_vs_decision.revocations_planned} · historia CONSUMED preservada ${rotation_vs_decision.preserves_consumed_history}`,
      `   decisión final posible tras rotación: ${rotation_vs_decision.final_decision_after_rotation_ok} · con todo revocado: ${rotation_vs_decision.final_decision_after_full_revocation_ok} (debe ser false) · exige autorización global: ${rotation_vs_decision.requires_global_authorization}`,
      '',
      '8. recuperación:',
      ...recovery.map(entry => `     ${entry.cause.padEnd(12)} clasificado=${entry.classified_as.padEnd(20)} código=${String(entry.code).padEnd(38)} acción=${String(entry.action).padEnd(8)} exige_humano=${entry.requires_human} reanuda_solo=${entry.auto_resume} evidencia_preservada=${entry.preserves_evidence}`),
      '',
      `9. compuerta humana tratada como trabajo de IA: ${authorizations.human_gate_not_authorizable ? 'no, imposible' : 'NO VERIFICADO'}`,
      '',
      `ensayo: evidencia verificada ${rehearsal.evidence_verified} · autorizaciones consumidas ${rehearsal.consumed_authorizations} · decisión final ${rehearsal.final_decision.ok ? 'posible' : rehearsal.final_decision.problems.join(',')}`,
      '',
      `SQL: migración presente ${sql.present} · tablas ${sql.tables.join(', ') || '-'} · funciones ${sql.functions.length}`,
      `consola: contrato completo ${consoleReport.ok} · fase ${consoleReport.phase} · autorizaciones=${JSON.stringify(consoleReport.authorizations)} evidencia_verificada=${consoleReport.verified_evidence} · claves del cliente ausentes: ${consoleReport.missing_client_keys.join(',') || 'ninguna'}`,
      '',
      `bloqueos reales: ${report.blockers.length ? report.blockers.join(' | ') : 'ninguno'}`,
      `rotaciones pendientes (no bloqueos): ${report.rotations_required.length ? report.rotations_required.join(' | ') : 'ninguna'}`,
    ]
    process.stdout.write(`${lines.join('\n')}\n`)
  }
}
