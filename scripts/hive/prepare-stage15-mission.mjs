#!/usr/bin/env node
// UGO Hive · etapa 15, paso 1 · prepara la misión integral persistente en PLAN_ONLY.
//
// Qué hace: arma la misión completa de la empresa (cadena D1_INITIAL → D9_QA → D14_AUDIT →
// D1_FINAL → SUPER_ADMIN) con el censo DECLARADO de TEST, la audita, calcula la rotación que
// faltaría, la matriz de autorizaciones por tarea que una persona tendría que conceder DESPUÉS,
// la fase en la que queda, y los bloqueos reales. Todo queda listo para una autorización humana
// FUTURA.
//
// Qué NO hace, por diseño: no conecta a la base, no aplica migraciones, no concede ninguna
// autorización, no activa agentes, no encola trabajos, no abre sesiones de Harness y no consume
// inferencia. No hay ninguna inferencia en este script: sólo funciones puras del repositorio.
//
//   node scripts/hive/prepare-stage15-mission.mjs            (JSON por stdout)
//   node scripts/hive/prepare-stage15-mission.mjs --text     (resumen legible)

import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { auditCompanyMission, buildCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { buildCompanyView } from '../../hive/worker/company-state.mjs'
import { planRotationSequence } from '../../hive/worker/company-routing.mjs'
import { planRecovery } from '../../hive/worker/company-recovery.mjs'
import { authorizationSummary, finalDecisionReadiness, MAX_TTL_MINUTES, TASK_KEYS, HUMAN_GATE_KEY, AUTHORIZATION_SCOPE } from '../../hive/worker/company-authorization.mjs'
import { deriveMissionPhase, sequenceState, TRANSITION_CONTRACT, nextActions } from '../../hive/worker/company-transition.mjs'
import { DECLARED_AGENT_STATES, STAGE15_MISSION_REQUEST_ID, declaredCatalog, declaredKnowledge } from './declared-test-state.mjs'

const MISSION_REQUEST_ID = STAGE15_MISSION_REQUEST_ID

/** Instantánea DECLARADA con la forma que consume la consola (`snapshot`), no una lectura. */
function declaredSnapshot() {
  return {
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
      return {
        id: department.id,
        agents_total: 1,
        operative: state === 'OPERATIVE' ? 1 : 0,
        registered: state === 'REGISTERED' ? 1 : 0,
        disabled: state === 'DISABLED' ? 1 : 0,
      }
    }),
  }
}

/** Censo declarado tal como lo ve la consola: sirve para saber qué está rotable y qué no. */
function declaredView(mission) {
  return buildCompanyView({ snapshot: declaredSnapshot(), mission, findings: [] })
}

export function prepareStage15Mission({ prompt = '', now = Date.parse('2026-12-02T00:00:00Z') } = {}) {
  const mission = buildCompanyMission({
    prompt,
    requestId: MISSION_REQUEST_ID,
    catalog: declaredCatalog(DEPARTMENTS),
    knowledge: declaredKnowledge(DEPARTMENTS),
  })
  const audit = auditCompanyMission(mission)
  const readiness = missionReadiness(mission)
  const rotation = planRotationSequence({ mission, census: declaredCatalog(DEPARTMENTS), verified: {} })
  const recovery = planRecovery({ mission, jobs: [] })
  const phase = deriveMissionPhase({ mission, authorizations: [], evidence: {}, jobs: [], findings: [], now })
  const sequence = sequenceState({ mission, evidence: {}, authorizations: [], jobs: [], now })
  const matrix = authorizationSummary({ mission, authorizations: [], evidence: {}, findings: [], now })
  const finalDecision = finalDecisionReadiness({ mission, authorizations: [], evidence: {}, jobs: {}, findings: [], now })
  const view = declaredView(mission)

  // Qué llamada de consola haría falta para autorizar cada tarea, sin ejecutarla aquí.
  const authorization_plan = matrix.map(entry => ({
    task_key: entry.task_key,
    agent_key: entry.agent_key,
    availability: entry.availability,
    rotation_required: entry.rotation_required,
    // Con cero evidencia verificada, sólo se puede conceder una tarea sin dependencias.
    grantable_now: entry.availability !== 'BLOCKED'
      && (mission.tasks.find(task => task.task_key === entry.task_key)?.depends_on ?? []).length === 0,
    blocked_by_dependencies: (mission.tasks.find(task => task.task_key === entry.task_key)?.depends_on ?? []).length > 0,
    console_call: {
      rpc: 'console_company_authorize_task',
      args: {
        p_request_id: MISSION_REQUEST_ID,
        p_task_key: entry.task_key,
        p_authorized_by: '<persona humana real, no un agente>',
        p_reason: '<motivo verificable, mínimo 8 caracteres>',
        p_ttl_minutes: 60,
      },
    },
    scope: AUTHORIZATION_SCOPE,
    max_ttl_minutes: MAX_TTL_MINUTES,
    activates_agent: false,
    grants_global_execution: false,
  }))

  const blockers = [...new Set([
    ...(mission.status === 'BLOCKED' ? ['MISSION_BLOCKED'] : []),
    ...(view.blocking ?? []).map(item => `D${item.department_id ?? '?'}:${item.reason}`),
    ...(readiness.awaiting_rotation ? ['ROTATION_REQUIRED'] : []),
  ])].sort()

  return {
    generated_for: 'UGO Hive · etapa 15 paso 1 · misión integral preparada para autorización humana futura',
    executed: false,
    inference: 0,
    jobs_enqueued: 0,
    agents_activated: 0,
    authorizations_granted: 0,
    human_authorization_required: true,
    request_id: MISSION_REQUEST_ID,
    mission_mode: mission.mode,
    mission_status: mission.status,
    mission_version: mission.version,
    preparation_version: mission.preparation_version ?? null,
    phase: phase.phase,
    phase_detail: phase.detail ?? null,
    next_actions: nextActions(phase.phase),
    sequence: { order: sequence.order, next_task_key: sequence.next_task_key, states: sequence.states, sequence_preserved: sequence.sequence_preserved },
    chain: mission.tasks.map(task => ({
      task_key: task.task_key,
      kind: task.kind,
      agent_key: task.agent_key,
      department_id: task.department_id,
      depends_on: [...(task.depends_on ?? [])],
      availability: task.availability ?? null,
      rotation_required: task.rotation_required === true,
      dispatchable_now: false,
    })),
    audit,
    readiness,
    rotation: {
      mode: rotation.mode,
      activates_agents: rotation.activates_agents,
      rotates: rotation.rotates ?? [],
      steps: rotation.steps ?? [],
    },
    recovery: { action: recovery.action, code: recovery.code },
    authorization_plan,
    final_decision_now: finalDecision,
    transition_contract: TRANSITION_CONTRACT,
    departments: view.departments.map(department => {
      const rotation = (view.rotation_required ?? []).find(item => item.department_id === department.id) ?? null
      const block = (view.blocking ?? []).find(item => item.department_id === department.id) ?? null
      return {
        department_id: department.id,
        agent_key: department.agent_key,
        state: department.agent_state,
        operative: department.operative,
        availability: block ? 'BLOCKED' : rotation ? 'ROTATABLE' : department.agent_state,
        rotatable: rotation !== null,
        blocking: block !== null,
        blocking_reason: block?.reason ?? null,
      }
    }),
    preparation: view.preparation ?? null,
    blockers,
    known_unknowns: [
      'migración 12 no aplicada en Neon TEST',
      'migración 15 no aplicada en Neon TEST',
      'Render TEST no redesplegado con el runtime de la etapa 12/15',
      'D9 y D14 en REGISTERED: requieren rotación autorizada por una persona',
      'max_operative_agents=1 en TEST; la etapa 13 necesita 2',
      'cero inferencia y cero ejecución de cadena en el paso 1',
      'instalador de Catalina nunca ejecutado en el Mac',
      'sin verificación visual humana de la consola',
    ],
  }
}

const isMain = process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href
if (isMain) {
  const report = prepareStage15Mission()
  const text = process.argv.includes('--text')
  if (text) {
    const lines = [
      `misión: ${report.request_id} · ${report.mission_mode} · ${report.mission_status}`,
      `fase: ${report.phase} · siguiente: ${report.sequence.next_task_key ?? 'ninguna'} · secuencia preservada: ${report.sequence.sequence_preserved}`,
      `auditoría: ${report.audit.ok ? 'ok' : 'CON PROBLEMAS ' + report.audit.problems.join(',')}`,
      `preparada: ${report.readiness.prepared} · esperando rotación: ${report.readiness.awaiting_rotation} · ejecutable: ${report.readiness.executable}`,
      `autorizaciones concedidas por este script: ${report.authorizations_granted} · inferencia: ${report.inference} · trabajos encolados: ${report.jobs_enqueued}`,
      `bloqueos: ${report.blockers.length ? report.blockers.join(' | ') : 'ninguno'}`,
      '',
      'matriz de autorización por tarea (nada concedido):',
      ...report.authorization_plan.map(entry =>
        `  ${entry.task_key.padEnd(11)} ${String(entry.agent_key).padEnd(24)} disponibilidad=${entry.availability} rotación=${entry.rotation_required} concedible_ahora=${entry.grantable_now} bloqueada_por_dependencias=${entry.blocked_by_dependencies} ttl_max=${entry.max_ttl_minutes}m`),
      '',
      `compuerta humana ${HUMAN_GATE_KEY}: nunca se despacha como trabajo de IA (autorizarla devuelve HUMAN_GATE_NOT_AUTHORIZABLE).`,
    ]
    process.stdout.write(`${lines.join('\n')}\n`)
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  }
  const problems = []
  if (!report.audit.ok) problems.push('AUDIT_NOT_OK')
  if (report.mission_mode !== 'PLAN_ONLY') problems.push('MISSION_NOT_PLAN_ONLY')
  if (report.readiness.executable !== false) problems.push('MISSION_EXECUTABLE')
  if (report.authorizations_granted !== 0) problems.push('AUTHORIZATION_GRANTED')
  if (report.jobs_enqueued !== 0 || report.inference !== 0) problems.push('SIDE_EFFECTS')
  if (problems.length > 0) {
    process.stderr.write(`PREPARACION_INVALIDA: ${problems.join(',')}\n`)
    process.exitCode = 1
  }
  void TASK_KEYS
}
