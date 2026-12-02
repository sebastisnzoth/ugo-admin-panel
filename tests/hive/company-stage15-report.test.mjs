// El informe de la etapa 15 y el artefacto de preparación son la prueba legible del paso 1.
// Esta suite fija sus invariantes: si alguien relaja una protección, el informe deja de ser cierto
// y la prueba falla. Todo determinista: sin base, sin red, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildStage15Report } from '../../scripts/hive/company-stage15-report.mjs'
import { prepareStage15Mission } from '../../scripts/hive/prepare-stage15-mission.mjs'
import { STAGE15_MISSION_REQUEST_ID } from '../../scripts/hive/declared-test-state.mjs'

const report = buildStage15Report()

test('el informe no ejecuta nada: cero inferencia, cero trabajos, cero autorizaciones', () => {
  assert.equal(report.version, 'company-stage15-report-v1')
  assert.equal(report.executed, false)
  assert.equal(report.inference, 0)
  assert.equal(report.jobs_enqueued, 0)
  assert.equal(report.authorizations_granted, 0)
})

test('un agente REGISTERED es rotación pendiente, no bloqueo', () => {
  assert.equal(report.departments.total, 13)
  assert.equal(report.departments.blocked.length, 0, 'ningún departamento puede figurar como bloqueado en el estado declarado')
  assert.ok(report.departments.rotatable.includes('qa-director'))
  assert.ok(report.departments.rotatable.includes('internal-auditor'))
  assert.equal(report.blockers.length, 0)
})

test('la misión se prepara completa sin todos los departamentos operativos', () => {
  assert.equal(report.departments.prepared_without_all_operative, true)
  assert.equal(report.departments.requires_all_operative_to_prepare, false)
  assert.equal(report.mission.mode, 'PLAN_ONLY')
  assert.equal(report.mission.audit_ok, true, report.mission.audit_problems.join(','))
  assert.equal(report.mission.phase, 'PREPARED')
  assert.equal(report.mission.readiness.executable, false)
  assert.equal(report.mission.readiness.awaiting_human_authorization, true)
})

test('la secuencia obligatoria se respeta de punta a punta', () => {
  assert.deepEqual(report.sequence.required_order, ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN'])
  assert.equal(report.sequence.enforced, true)
  assert.equal(report.sequence.human_gate_last, true)
  assert.equal(report.mission.sequence_next, 'D1_INITIAL')
})

test('las transiciones impiden saltar a aprobado o reabrir una decisión', () => {
  assert.equal(report.transition.cannot_skip_to_approved, true)
  assert.equal(report.transition.cannot_reopen_approved, true)
  assert.ok(report.transition.allowed.some(entry => entry.from === 'PREPARED' && entry.to.includes('PARTIALLY_AUTHORIZED')))
  assert.ok(report.transition.allowed.some(entry => entry.from === 'AWAITING_FINAL_DECISION' && entry.to.includes('APPROVED')))
  assert.deepEqual(report.transition.allowed.find(entry => entry.from === 'APPROVED')?.to, [])
})

test('las autorizaciones son por tarea, acotadas y nunca globales', () => {
  assert.equal(report.authorizations.scope, 'SINGLE_DISPATCH')
  assert.equal(report.authorizations.max_ttl_minutes, 1440)
  assert.equal(report.authorizations.ttl_over_limit_rejected, true)
  assert.equal(report.authorizations.ttl_zero_rejected, true)
  assert.equal(report.authorizations.agent_cannot_authorize, true)
  assert.equal(report.authorizations.human_gate_not_authorizable, true)
  assert.equal(report.authorizations.global_switch_untouched_by_call, true)
  assert.equal(report.authorizations.matrix.length, 4)
  assert.ok(report.authorizations.matrix.every(entry => entry.evidence === 'NO_EVIDENCE' && entry.active_authorization === null))
})

test('la compuerta humana no se puede despachar como trabajo de IA', () => {
  assert.equal(report.authorizations.human_gate_not_authorizable, true)
  assert.equal(report.sequence.states.at(-1).dispatchable, false)
  assert.equal(report.sequence.states.at(-1).reason, 'HUMAN_DECISION_ONLY')
})

test('la evidencia verificada habilita el paso siguiente: el ensayo cierra con decisión humana', () => {
  assert.equal(report.rehearsal.evidence_verified, 4)
  assert.equal(report.rehearsal.consumed_authorizations, 4)
  assert.equal(report.rehearsal.final_decision.ok, true, report.rehearsal.final_decision.problems.join(','))
  assert.equal(report.rehearsal.final_decision.requires_global_authorization, false)
  assert.equal(report.rehearsal.final_decision.requires_per_task_dispatch_authorization, true)
})

test('rotar exige revocar pendientes sin destruir la historia ni la decisión final', () => {
  assert.equal(report.rotation_vs_decision.revocations_planned, 1)
  assert.equal(report.rotation_vs_decision.preserves_consumed_history, true)
  assert.equal(report.rotation_vs_decision.final_decision_after_rotation_ok, true)
  assert.equal(report.rotation_vs_decision.final_decision_after_full_revocation_ok, false)
  assert.equal(report.rotation_vs_decision.requires_global_authorization, false)
})

test('la recuperación es explícita para timeout, interrupción, identidad y fallo', () => {
  const byCause = Object.fromEntries(report.recovery.map(entry => [entry.cause, entry]))
  assert.equal(byCause.TIMEOUT.code, 'RESUME_AFTER_TIMEOUT')
  assert.equal(byCause.INTERRUPTED.code, 'RESUME_AFTER_INTERRUPTION')
  assert.equal(byCause.PARTIAL.code, 'RESUME_WITH_PARTIAL_EVIDENCE')
  assert.equal(byCause.FAILED.code, 'RESUME_AFTER_FAILURE')
  assert.equal(byCause.IDENTITY.action, 'ABORT')
  assert.equal(byCause.IDENTITY.code, 'IDENTITY_MISMATCH')
  assert.equal(byCause.IDENTITY.requires_human, true)
  for (const entry of report.recovery) {
    assert.equal(entry.preserves_evidence, true, `${entry.cause} debe preservar la evidencia`)
    assert.equal(entry.inference, 0)
    assert.equal(entry.jobs_enqueued, 0)
  }
})

test('la migración 15 declara la superficie que el informe usa', () => {
  assert.equal(report.sql.present, true)
  assert.deepEqual(report.sql.tables, ['hive.company_task_authorization', 'hive.company_task_evidence'])
  for (const fn of [
    'hive.console_company_authorize_task', 'hive.console_company_revoke_task_authorization',
    'hive.console_company_rotate_slot', 'hive.console_company_record_task_evidence',
    'hive.console_company_dispatch_task', 'hive.console_company_mission_phase',
    'hive.console_company_final_decision', 'hive.company_stage15_verify',
  ]) assert.ok(report.sql.functions.includes(fn), `falta ${fn}`)
})

test('la consola recibe de la API todo lo que pinta', () => {
  assert.equal(report.console.ok, true)
  assert.equal(report.console.phase, 'PREPARED')
  assert.deepEqual(report.console.missing_client_keys, [])
  assert.deepEqual(report.console.authorizations, { granted: 0, consumed: 0, revoked: 0 })
  assert.equal(report.console.verified_evidence, 0)
})

test('la misión integral queda preparada y sin ejecutar, lista para una autorización futura', () => {
  const prepared = prepareStage15Mission()
  assert.equal(prepared.request_id, STAGE15_MISSION_REQUEST_ID)
  assert.match(prepared.request_id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-[0-9a-f]{12}$/)
  assert.equal(prepared.mission_mode, 'PLAN_ONLY')
  assert.equal(prepared.mission_status, 'ROTATION_REQUIRED')
  assert.equal(prepared.phase, 'PREPARED')
  assert.equal(prepared.audit.ok, true)
  assert.equal(prepared.readiness.prepared, true)
  assert.equal(prepared.readiness.executable, false)
  assert.equal(prepared.executed, false)
  assert.equal(prepared.inference, 0)
  assert.equal(prepared.jobs_enqueued, 0)
  assert.equal(prepared.agents_activated, 0)
  assert.equal(prepared.authorizations_granted, 0)
  assert.equal(prepared.human_authorization_required, true)
  assert.deepEqual(prepared.blockers, ['ROTATION_REQUIRED'])
  assert.equal(prepared.chain.length, 5)
  assert.ok(prepared.chain.every(task => task.dispatchable_now === false))
  assert.equal(prepared.chain.at(-1).task_key, 'SUPER_ADMIN')
  assert.equal(prepared.authorization_plan.length, 4)
  assert.ok(prepared.authorization_plan.every(entry =>
    entry.console_call.rpc === 'console_company_authorize_task'
    && entry.scope === 'SINGLE_DISPATCH'
    && entry.activates_agent === false
    && entry.grants_global_execution === false
    && entry.max_ttl_minutes === 1440))
  assert.equal(prepared.authorization_plan.filter(entry => entry.grantable_now).length, 1, 'sólo D1_INITIAL es concedible sin evidencia previa')
  assert.equal(prepared.departments.filter(department => department.state === 'OPERATIVE').length, 1)
  assert.equal(prepared.departments.filter(department => department.rotatable).length, 12)
})

test('ni el informe ni la preparación tocan red, base ni inferencia', () => {
  for (const file of ['scripts/hive/company-stage15-report.mjs', 'scripts/hive/prepare-stage15-mission.mjs']) {
    const source = readFileSync(file, 'utf8')
    for (const forbidden of ["from 'pg'", 'from "pg"', 'fetch(', 'node:http', 'node:net', 'node:https', 'child_process']) {
      assert.equal(source.includes(forbidden), false, `${file} no puede usar ${forbidden}`)
    }
  }
})
