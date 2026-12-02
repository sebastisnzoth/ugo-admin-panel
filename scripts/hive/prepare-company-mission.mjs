// Prepara la misión de supervisión de la empresa · SIN ejecutarla.
//
// Imprime por stdout el plan completo: cadena D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL →
// SUPER_ADMIN, perfiles revisionados, criterios de aceptación, bloqueos reales y auditoría.
// No conecta a ninguna base, no encola trabajos, no abre sesiones de Harness y no consume
// inferencia. Es el artefacto que una persona autoriza a mano.
//
// Histórico: este script se llamaba `prepare-stage9-mission.mjs` y preparaba la cadena
// D1 → D9 → D14. Esa cadena tenía un defecto de diseño (D1 consolidaba resultados que aún no
// existían) y fue reemplazada. El nombre viejo se conserva como alias para no romper enlaces.

import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'
import { auditCompanyMission, buildCompanyMission, missionReadiness } from '../../hive/worker/company-mission.mjs'
import { declaredCatalog, declaredKnowledge } from './declared-test-state.mjs'

export function prepareDeclaredMission({ prompt = '' } = {}) {
  const mission = buildCompanyMission({
    prompt,
    requestId: 'declared-test-mission',
    catalog: declaredCatalog(DEPARTMENTS),
    knowledge: declaredKnowledge(DEPARTMENTS),
  })
  return { mission, audit: auditCompanyMission(mission), readiness: missionReadiness(mission) }
}

const { mission, audit, readiness } = prepareDeclaredMission()

const output = {
  generated_for: 'UGO Hive · empresa autónoma · misión de supervisión',
  executed: false,
  inference: 0,
  jobs_enqueued: 0,
  mission_version: mission.version,
  charter_version: mission.charter_version,
  audit,
  readiness,
  acceptance: Object.fromEntries(mission.tasks.filter(task => task.kind === 'AGENT_TASK').map(task => [task.task_key, task.acceptance])),
  plan: mission,
}
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
if (!audit.ok) {
  process.stderr.write(`MISSION_PLAN_INVALID: ${audit.problems.join(',')}\n`)
  process.exitCode = 1
}
