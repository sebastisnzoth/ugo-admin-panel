// Preparación de la misión D1 → D9 → D14 · SIN ejecutarla.
//
// Imprime el plan completo (JSON) por stdout: perfiles revisionados, criterios de aceptación por
// departamento y cadena de dependencias. No conecta a ninguna base, no encola trabajos, no abre
// sesiones de Harness y no consume inferencia. Es el artefacto que una persona autoriza a mano.

import { prepareMission, auditMissionPlan, SUPERVISION_CHAIN, ACCEPTANCE_CRITERIA, MISSION_VERSION } from '../../hive/worker/department-plan.mjs'

// Estado REAL de TEST, declarado a mano y no consultado: D1 es uno de los dos agentes operativos;
// D9 y D14 siguen REGISTERED. Preparar la misión no cambia eso.
const OPERATIVE = new Set([1])
const CATALOG = SUPERVISION_CHAIN.map(link => ({
  agent_key: link.agent_key,
  department_id: link.department_id,
  state: OPERATIVE.has(link.department_id) ? 'OPERATIVE' : 'REGISTERED',
}))
// Perfiles revisionados vigentes del paquete de TEST (migración 09, revisión 1).
const KNOWLEDGE = SUPERVISION_CHAIN.map(link => ({ knowledge_key: link.profile_key, revision: 1, department_id: link.department_id, kind: 'PROFILE' }))

const plan = prepareMission({ catalog: CATALOG, knowledge: KNOWLEDGE })
const audit = auditMissionPlan(plan)

const output = {
  generated_for: 'UGO Hive · etapa 9 · bloque A',
  executed: false,
  inference: 0,
  jobs_enqueued: 0,
  mission_version: MISSION_VERSION,
  audit,
  acceptance: ACCEPTANCE_CRITERIA,
  plan,
}
process.stdout.write(`${JSON.stringify(output, null, 2)}\n`)
if (!audit.ok) {
  process.stderr.write(`MISSION_PLAN_INVALID: ${audit.problems.join(',')}\n`)
  process.exitCode = 1
}
