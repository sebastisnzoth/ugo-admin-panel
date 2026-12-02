// Humo de la instalación (etapa 15, paso 1): autorización por tarea y máquina de transiciones.
//
// Comprueba que lo instalado en el runtime local importa y calcula: una concesión por tarea con
// vencimiento, la negativa de la compuerta humana, la fase derivada y la secuencia obligatoria.
// No toca la red, no toca la base y no ejecuta nada. Lo invoca
// `install-stage15-authorization-catalina.sh`.

import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = process.argv[2]
if (!dir) {
  process.stderr.write('SMOKE_INVALID: falta el directorio del runtime\n')
  process.exit(2)
}

const load = async name => import(pathToFileURL(resolve(dir, `${name}.mjs`)).href)

try {
  const missionModule = await load('company-mission')
  const authorization = await load('company-authorization')
  const transition = await load('company-transition')

  // Censo mínimo suficiente para la cadena: Hugo con D1 operativos y QA/Auditoría en REGISTERED,
  // que es el estado real de TEST y el caso que la etapa 15 debía dejar de llamar «bloqueado».
  const mission = missionModule.buildCompanyMission({
    requestId: 'smoke-stage15',
    prompt: 'humo de la etapa 15',
    catalog: [
      { agent_key: 'hugo', department_id: 1, state: 'OPERATIVE' },
      { agent_key: 'executive-orchestrator', department_id: 1, state: 'OPERATIVE' },
      { agent_key: 'qa-director', department_id: 9, state: 'REGISTERED' },
      { agent_key: 'internal-auditor', department_id: 14, state: 'REGISTERED' },
    ],
    knowledge: [
      { knowledge_key: 'department-executive', revision: 1, department_id: 1, kind: 'PROFILE' },
      { knowledge_key: 'department-qa', revision: 1, department_id: 9, kind: 'PROFILE' },
      { knowledge_key: 'department-audit', revision: 1, department_id: 14, kind: 'PROFILE' },
    ],
  })
  const grant = authorization.authorizeTask({
    mission, taskKey: 'D1_INITIAL', authorizedBy: 'smoke-operator', reason: 'humo de instalación',
    now: Date.parse('2026-12-02T00:00:00Z'), authorizations: [], findings: [], evidence: {},
  })
  const humanGate = authorization.authorizeTask({
    mission, taskKey: 'SUPER_ADMIN', authorizedBy: 'smoke-operator', reason: 'humo de instalación',
    now: Date.parse('2026-12-02T00:00:00Z'), authorizations: [], findings: [], evidence: {},
  })
  const phase = transition.deriveMissionPhase({ mission, authorizations: [], evidence: {}, jobs: [], now: Date.parse('2026-12-02T00:00:00Z') })
  const sequence = transition.sequenceState({ mission, now: Date.parse('2026-12-02T00:00:00Z') })

  const ok = mission.mode === 'PLAN_ONLY'
    && mission.execution_authorized === false
    && grant.ok === true
    && grant.scope === 'SINGLE_DISPATCH'
    && grant.grants_global_execution === false
    && humanGate.code === 'HUMAN_GATE_NOT_AUTHORIZABLE'
    && phase.phase === 'PREPARED'
    && mission.status === 'ROTATION_REQUIRED'
  const ok2 = sequence.sequence_preserved === true
    && sequence.states.at(-1).dispatchable === false
    && transition.canTransition('APPROVED', 'REJECTED').ok === false

  const result = {
    ok: ok === true && ok2 === true,
    mission_status: mission.status,
    phase: phase.phase,
    grant: grant.code,
    human_gate: humanGate.code,
    sequence_next: sequence.next_task_key,
  }
  process.stdout.write(`${JSON.stringify(result)}\n`)
  process.exit(result.ok ? 0 : 1)
} catch (error) {
  process.stderr.write(`SMOKE_FAILED: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
