#!/usr/bin/env node
// UGO Hive · etapa 12 · informe verificable de la empresa y del ensayo integral.
//
// Qué hace: comprueba los 13 departamentos con sus capacidades, calcula el plan de rotación para
// la cadena de la empresa y enumera el ensayo integral final paso por paso, diciendo en cada paso
// si puede ejecutarse sin base real o si depende de Neon TEST.
//
// Qué NO hace: no aplica migraciones, no activa agentes, no encola trabajos, no infiere y no
// declara aplicado lo que no ha visto. Si algo no se puede verificar desde aquí, sale UNKNOWN.
//
//   node scripts/hive/company-stage12-report.mjs           (informe legible)
//   node scripts/hive/company-stage12-report.mjs --json    (mismo informe en JSON)

import { readFileSync, existsSync } from 'node:fs'
import { DEPARTMENTS, COMPANY_VERSION, validateCharter } from '../../hive/worker/company-charter.mjs'
import { buildCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { planRotationSequence, OPERATIVE_LIMIT, PROTECTED_AGENT } from '../../hive/worker/company-routing.mjs'
import { planRecovery } from '../../hive/worker/company-recovery.mjs'
import { planCollaboration } from '../../hive/worker/company-collaboration.mjs'

const REPORT_VERSION = 'company-stage12-report-v1'
const MIGRATION = 'hive/neon/migrations/12_stage12_company_missions.sql'

const catalogOf = (state, only = null) => DEPARTMENTS
  .filter(department => !only || only.includes(department.id))
  .map(department => ({ agent_key: department.agent_key, department_id: department.id, state }))
const knowledgeOf = revision => DEPARTMENTS.map(department =>
  ({ knowledge_key: department.profile_key, revision, department_id: department.id, kind: 'PROFILE' }))

/**
 * Estado de TEST declarado por el operador: D1 operativo, D9 y D14 registrados.
 * Se declara como DECLARADO, no como medido: este script no consulta la base.
 */
const DECLARED_TEST_STATE = Object.freeze({ 1: 'OPERATIVE', 9: 'REGISTERED', 14: 'REGISTERED' })

export function buildReport({ migrationPresent = existsSync(MIGRATION) } = {}) {
  const charter = validateCharter()
  const departments = DEPARTMENTS.map(department => ({
    id: department.id,
    name: department.name,
    agent_key: department.agent_key,
    profile_key: department.profile_key,
    capabilities: [...department.capabilities],
    responsibilities: department.charter.length,
    independent: department.independent,
    supervises: [...department.supervises],
    depends_on: [...department.depends_on],
    escalation: department.escalation,
    declared_state: DECLARED_TEST_STATE[department.id] ?? 'REGISTERED',
  }))

  // Censo declarado (D1 + hugo operativos) para calcular la rotación real de la cadena.
  const census = [
    { agent_key: PROTECTED_AGENT, department_id: 1, state: 'OPERATIVE' },
    ...catalogOf('REGISTERED').map(agent => ({
      ...agent,
      state: DECLARED_TEST_STATE[agent.department_id] ?? 'REGISTERED',
    })),
  ]
  const mission = buildCompanyMission({
    catalog: catalogOf('OPERATIVE'), knowledge: knowledgeOf(1),
    requestId: '11111111-2222-4333-8444-555555555555', prompt: 'Ensayo integral de la cadena de empresa',
  })
  const rotation = planRotationSequence({
    mission, census,
    verified: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED', D14_AUDIT: 'VERIFIED' },
  })
  const readiness = missionReadiness({ ...mission, catalog: catalogOf('OPERATIVE') })
  const collaboration = planCollaboration({ departmentIds: DEPARTMENTS.map(department => department.id), requestId: mission.request_id, prompt: mission.prompt })
  const recovery = planRecovery({ mission, jobs: [] })

  const finalTest = [
    { step: 1, name: 'charter', mode: 'OFFLINE', proves: '13 departamentos, una raíz, QA/Auditoría independientes, sin ciclos' },
    { step: 2, name: 'mission_plan', mode: 'OFFLINE', proves: 'D1_INITIAL ≠ D1_FINAL, compuerta humana sin agente, ids deterministas' },
    { step: 3, name: 'controls', mode: 'OFFLINE', proves: 'diez controles con caso negativo' },
    { step: 4, name: 'rotation', mode: 'OFFLINE', proves: `rotación conserva a ${PROTECTED_AGENT} y no supera ${OPERATIVE_LIMIT} operativos` },
    { step: 5, name: 'recovery', mode: 'OFFLINE', proves: 'timeout/parcial/interrupción con un solo reintento y evidencia conservada' },
    { step: 6, name: 'persistence_schema', mode: 'POSTGRES_LOCAL', proves: 'migración 12 aplica sobre la réplica del esquema y se autoverifica' },
    { step: 7, name: 'console_read_auth', mode: 'OFFLINE', proves: 'sin token no hay datos; otro Super Admin no ve la misión ajena' },
    { step: 8, name: 'final_decision_separation', mode: 'POSTGRES_LOCAL', proves: 'aprobar la ejecución no es aprobar el resultado; decidir no enciende el interruptor' },
    { step: 9, name: 'worker_lease_context', mode: 'POSTGRES_LOCAL', proves: 'sin misión registrada, con decisión final o con hallazgo bloqueante, el worker no recibe contexto' },
    { step: 10, name: 'neon_test_application', mode: 'REQUIRES_NEON', proves: 'la migración aplicada en el destino real (no verificable desde este entorno)' },
    { step: 11, name: 'real_chain_execution', mode: 'REQUIRES_HARNESS', proves: 'una ejecución real de la cadena con evidencia de identidad (no ejecutada, no simulada)' },
  ]

  return {
    version: REPORT_VERSION,
    charter_version: COMPANY_VERSION,
    charter,
    departments,
    rotation: {
      limit: OPERATIVE_LIMIT,
      protected_agent: PROTECTED_AGENT,
      census: 'DECLARED',
      steps: rotation.steps,
      activates_agents: false,
      problems: rotation.problems,
    },
    readiness: {
      status: mission.status,
      executable: readiness.executable === true,
      blocking: readiness.blocking ?? [],
      // Lo ejecutable aquí es el PLAN; la ejecución real exige Neon, autorización y agentes.
      note: 'readiness describe el plan con catálogo OPERATIVE; el estado real es el declarado en TEST',
    },
    collaboration: { tasks: collaboration.tasks.length, mode: collaboration.mode, activates_agents: collaboration.activates_agents },
    recovery: {
      action: recovery.action,
      code: recovery.code,
      jobs_enqueued: recovery.jobs_enqueued ?? 0,
      inference: recovery.inference ?? 0,
    },
    migration: {
      file: MIGRATION,
      present: migrationPresent,
      applied_here: false,
      applied_in_neon: 'UNKNOWN',
      note: 'aplicarla es un acto de operador sobre Neon TEST; este entorno no tiene conexión a la base',
    },
    final_test: finalTest,
    not_covered: [
      'aplicación real de la migración en Neon TEST',
      'ejecución real de la cadena con Harness/FreeLLMAPI (prohibida en esta etapa: cero inferencia)',
      'estado del servicio Render HIVE TEST',
      'verificación visual humana de la consola desplegada',
    ],
  }
}

function render(report) {
  const lines = []
  lines.push(`UGO Hive · etapa 12 · ${report.version}`)
  lines.push(`Carta: ${report.charter_version} · válida: ${report.charter.ok ? 'sí' : 'no'}${report.charter.problems.length ? ' · ' + report.charter.problems.join(', ') : ''}`)
  lines.push('')
  lines.push('Departamentos (13):')
  for (const department of report.departments) {
    lines.push(`  D${String(department.id).padStart(2, ' ')} ${department.name.padEnd(24, ' ')} ${String(department.agent_key).padEnd(28, ' ')} ${department.capabilities.join('/')} · ${department.responsibilities} responsabilidades · declarado ${department.declared_state}${department.independent ? ' · independiente' : ''}`)
  }
  lines.push('')
  lines.push(`Rotación: techo ${report.rotation.limit} operativos (incluye ${report.rotation.protected_agent}); censo ${report.rotation.census}`)
  for (const step of report.rotation.steps) {
    const rotation = step.rotation ? ` → rotar ${step.rotation.previous_agent} → ${step.rotation.next_agent}` : ''
    lines.push(`  ${step.task_key.padEnd(10, ' ')} ${step.code}${rotation}`)
  }
  if (report.rotation.problems.length) lines.push(`  problemas: ${report.rotation.problems.join(', ')}`)
  lines.push('')
  lines.push(`Ensayo integral final (${report.final_test.length} pasos):`)
  for (const step of report.final_test) lines.push(`  ${String(step.step).padStart(2, ' ')}. [${step.mode}] ${step.name}: ${step.proves}`)
  lines.push('')
  lines.push(`Migración ${report.migration.file}: presente ${report.migration.present ? 'sí' : 'no'} · aplicada aquí: no · en Neon: ${report.migration.applied_in_neon}`)
  lines.push('No cubierto por este informe:')
  for (const item of report.not_covered) lines.push(`  · ${item}`)
  return lines.join('\n')
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const report = buildReport()
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    process.stdout.write(`${render(report)}\n`)
  }
  const problems = [...report.charter.problems, ...report.rotation.problems]
  if (problems.length) process.exitCode = 1
}

export { render, DECLARED_TEST_STATE, MIGRATION }
