// Humo de la instalación (etapa 12): los módulos nuevos se cargan y producen un plan.
//
// No toca la red, no toca la base y no ejecuta nada: sólo comprueba que lo instalado en el
// runtime local importa y calcula. Lo invoca `install-stage12-company-missions.sh`.

const dir = process.argv[2]
if (!dir) {
  process.stderr.write('SMOKE_INVALID: falta el directorio del runtime\n')
  process.exit(2)
}

const load = async name => import(new URL(`${name}.mjs`, `file://${dir.replace(/\/?$/, '/')}`).href)

try {
  const routing = await load('company-routing')
  const recovery = await load('company-recovery')
  const persistence = await load('company-persistence')

  const mission = {
    version: 'company-mission-v1',
    mode: 'PLAN_ONLY',
    execution_authorized: false,
    status: 'REVIEW_MULTI_DEPARTMENT',
    tasks: [
      { task_key: 'D1_INITIAL', kind: 'AGENT_TASK', agent_key: 'executive-orchestrator', department_id: 1, depends_on: [], evidence_ref: 'ev:smoke:D1_INITIAL' },
      { task_key: 'D9_QA', kind: 'AGENT_TASK', agent_key: 'qa-director', department_id: 9, depends_on: ['D1_INITIAL'], evidence_ref: 'ev:smoke:D9_QA' },
      { task_key: 'D14_AUDIT', kind: 'AGENT_TASK', agent_key: 'internal-auditor', department_id: 14, depends_on: ['D1_INITIAL', 'D9_QA'], evidence_ref: 'ev:smoke:D14_AUDIT' },
      { task_key: 'D1_FINAL', kind: 'AGENT_TASK', agent_key: 'executive-orchestrator', department_id: 1, depends_on: ['D1_INITIAL', 'D9_QA', 'D14_AUDIT'], evidence_ref: 'ev:smoke:D1_FINAL' },
      { task_key: 'SUPER_ADMIN', kind: 'HUMAN_GATE', agent_key: null, department_id: null, depends_on: ['D1_FINAL'], evidence_ref: 'ev:smoke:SUPER_ADMIN' },
    ],
  }
  const census = [
    { agent_key: 'hugo', department_id: 1, state: 'OPERATIVE' },
    { agent_key: 'executive-orchestrator', department_id: 1, state: 'OPERATIVE' },
    { agent_key: 'qa-director', department_id: 9, state: 'REGISTERED' },
    { agent_key: 'internal-auditor', department_id: 14, state: 'REGISTERED' },
  ]
  const plan = routing.planRotationSequence({ mission, census, verified: { D1_INITIAL: 'VERIFIED', D9_QA: 'VERIFIED', D14_AUDIT: 'VERIFIED' } })
  const recoveryPlan = recovery.planRecovery({ mission, jobs: [] })
  const row = persistence.findingRow({
    requestId: '33333333-3333-4333-8333-333333333333', taskKey: 'D9_QA',
    findingId: '44444444-4444-4444-8444-444444444444', severity: 'LOW',
    detail: 'smoke', evidenceRef: 'ev:33333333-3333-4333-8333-333333333333:D9_QA',
  })

  const ok = plan.mode === 'PLAN_ONLY'
    && plan.activates_agents === false
    && plan.steps.length === 4
    && plan.steps.some(step => step.rotation_required === true)
    && recoveryPlan.action === 'NONE'
    && row.ok === true

  process.stdout.write(`${JSON.stringify({
    ok, routing: plan.steps.map(step => step.code), rotations: plan.rotates.length,
    recovery: recoveryPlan.code, persistence: row.ok,
  })}\n`)
  process.exit(ok ? 0 : 1)
} catch (error) {
  process.stderr.write(`SMOKE_FAILED: ${error instanceof Error ? error.message : String(error)}\n`)
  process.exit(1)
}
