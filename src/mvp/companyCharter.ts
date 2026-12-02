// Carta de la empresa en el cliente · sólo datos.
//
// Es la misma carta que `hive/worker/company-charter.mjs` (los 13 departamentos, la cadena de
// supervisión y los criterios de aceptación resumidos). Vive aquí porque el navegador no puede
// importar el runtime del worker; `tests/hive/company-client-parity.test.mjs` compara ambas y
// falla si se separan.
//
// Este archivo no declara estados: los estados reales llegan de la API de Hive. Si no hay dato,
// la consola muestra UNKNOWN.

export type CompanyDepartment = {
  id: number
  key: string
  name: string
  agentKey: string
  profileKey: string
  responsibilities: number
  independent: boolean
  reportsTo: string
  escalation: string
}

export type CompanyStep = {
  key: string
  kind: 'AGENT_TASK' | 'HUMAN_GATE'
  departmentId: number | null
  label: string
  dependsOn: string[]
}

export const COMPANY_CHARTER_VERSION = 'company-charter-v1'

export const COMPANY_DEPARTMENTS: readonly CompanyDepartment[] = [
  { id: 1, key: 'executive', name: 'Dirección Ejecutiva', agentKey: 'executive-orchestrator', profileKey: 'department-executive', responsibilities: 4, independent: false, reportsTo: 'SUPER_ADMIN', escalation: 'SUPER_ADMIN' },
  { id: 2, key: 'operations', name: 'Operaciones', agentKey: 'operations-agent', profileKey: 'department-operations', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 3, key: 'clients', name: 'Atención al Cliente', agentKey: 'client-support-agent', profileKey: 'department-clients', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 4, key: 'providers', name: 'Proveedores', agentKey: 'provider-onboarding-agent', profileKey: 'department-providers', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 5, key: 'growth', name: 'Crecimiento', agentKey: 'growth-expansion-agent', profileKey: 'department-growth', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 6, key: 'trust', name: 'Fraude y Confianza', agentKey: 'fraud-detection-agent', profileKey: 'department-trust', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'SUPER_ADMIN' },
  { id: 7, key: 'finance', name: 'Finanzas', agentKey: 'finance-agent', profileKey: 'department-finance', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'SUPER_ADMIN' },
  { id: 8, key: 'technology', name: 'Ingeniería de Software', agentKey: 'software-engineering-agent', profileKey: 'department-technology', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 9, key: 'qa', name: 'Control de Calidad', agentKey: 'qa-director', profileKey: 'department-qa', responsibilities: 4, independent: true, reportsTo: 'D1', escalation: 'SUPER_ADMIN' },
  { id: 10, key: 'legal', name: 'Legal', agentKey: 'legal-intelligence-agent', profileKey: 'department-legal', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'SUPER_ADMIN' },
  { id: 11, key: 'marketing', name: 'Marketing', agentKey: 'marketing-brand-agent', profileKey: 'department-marketing', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 12, key: 'product', name: 'Producto', agentKey: 'product-manager-agent', profileKey: 'department-product', responsibilities: 3, independent: false, reportsTo: 'D1', escalation: 'D1' },
  { id: 14, key: 'audit', name: 'Auditoría Interna', agentKey: 'internal-auditor', profileKey: 'department-audit', responsibilities: 3, independent: true, reportsTo: 'D1', escalation: 'SUPER_ADMIN' },
] as const

/** La cadena que la consola muestra: planificar → revisar → auditar → consolidar → decidir. */
export const COMPANY_STEPS: readonly CompanyStep[] = [
  { key: 'D1_INITIAL', kind: 'AGENT_TASK', departmentId: 1, label: 'Planificación ejecutiva', dependsOn: [] },
  { key: 'D9_QA', kind: 'AGENT_TASK', departmentId: 9, label: 'Control de calidad', dependsOn: ['D1_INITIAL'] },
  { key: 'D14_AUDIT', kind: 'AGENT_TASK', departmentId: 14, label: 'Auditoría independiente', dependsOn: ['D1_INITIAL', 'D9_QA'] },
  { key: 'D1_FINAL', kind: 'AGENT_TASK', departmentId: 1, label: 'Consolidación y recomendaciones', dependsOn: ['D1_INITIAL', 'D9_QA', 'D14_AUDIT'] },
  { key: 'SUPER_ADMIN', kind: 'HUMAN_GATE', departmentId: null, label: 'Decisión humana', dependsOn: ['D1_FINAL'] },
] as const

/** Estado que la consola puede afirmar para un departamento. */
export type CompanyAgentState = 'OPERATIVE' | 'CONNECTED' | 'REGISTERED' | 'DISABLED' | 'MISSING' | 'UNKNOWN'

export type CompanyDepartmentView = CompanyDepartment & {
  agentState: CompanyAgentState
  /** De dónde salió el estado. `NO_DATA` obliga a mostrar UNKNOWN. */
  stateSource: 'SNAPSHOT' | 'NO_DATA'
  profile: { key: string; revision: number | null } | null
  agentsTotal: number | null
  operative: number | null
  registered: number | null
  disabled: number | null
  /** Trabajos del DEPARTAMENTO (histórico, incluye especialistas). */
  succeededJobs: number | null
  /** Trabajos del TITULAR, sólo suyos. */
  agentSucceededJobs: number | null
  /** Quién está operativo ahora, si no es el titular. `null` = nadie operativo. */
  effectiveAgent: string | null
  specialists: { agent_key: string; state: string }[]
  hasEvidence: boolean
}

export type CompanyStepView = CompanyStep & {
  status: string
  departmentState: CompanyAgentState
  /** Motivo de bloqueo real; `null` si no hay ninguno declarado. */
  blockingReason: string | null
  awaitingHuman: boolean
}

export type CompanyCostsView = {
  state: 'KNOWN' | 'PARTIAL' | 'UNKNOWN'
  spent: number | null
  limit: number | null
  currency: string | null
  reason: string | null
}

export type CompanyView = {
  departments: CompanyDepartmentView[]
  steps: CompanyStepView[]
  departmentsTotal: number
  operative: number
  withEvidence: number
  source: 'SNAPSHOT' | 'NO_DATA'
  planExecutionAuthorized: boolean
  emergencyStop: boolean
  pendingAuthorizations: number
  costs: CompanyCostsView
  /** Motivos por los que la cadena no puede avanzar, en texto legible. */
  blocking: { key: string; reason: string }[]
}

/** Forma mínima de la instantánea que consume esta vista (ya normalizada por hiveConsoleApi). */
export type CompanySnapshotInput = {
  departments?: { id: number | null; agents_total: number; operative: number; registered: number; disabled: number }[]
  activation?: {
    department_id: number | null; agent_key: string | null; agent_state: string
    profile: { key: string; revision: number | null } | null
    succeeded_jobs: number
    agent_succeeded_jobs?: number
    effective_agent_key?: string | null
    specialists?: { agent_key: string; state: string }[]
  }[]
  plan_execution_authorized?: boolean
  emergency?: { stop: boolean }
} | null

const KNOWN_STATES: readonly CompanyAgentState[] = ['OPERATIVE', 'CONNECTED', 'REGISTERED', 'DISABLED', 'MISSING']

/**
 * Construye la vista de la empresa. Nada se inventa: sin instantánea, todos los estados son
 * UNKNOWN; con instantánea, el estado es el que la base declaró y su origen queda marcado.
 */
export function buildCompanyView(input: {
  snapshot?: CompanySnapshotInput
  costs?: { spent?: number | null; limit?: number | null; currency?: string | null; reason?: string | null } | null
  pendingAuthorizations?: number
  blocking?: { task_key?: string; reason: string }[]
} = {}): CompanyView {
  const snapshot = input.snapshot ?? null
  const activation = new Map((snapshot?.activation ?? []).map(row => [Number(row.department_id), row]))
  const census = new Map((snapshot?.departments ?? []).map(row => [Number(row.id), row]))

  const departments: CompanyDepartmentView[] = COMPANY_DEPARTMENTS.map(department => {
    const row = activation.get(department.id) ?? null
    const counts = census.get(department.id) ?? null
    const state = row && (KNOWN_STATES as readonly string[]).includes(row.agent_state)
      ? (row.agent_state as CompanyAgentState)
      : 'UNKNOWN'
    return {
      ...department,
      agentState: state,
      stateSource: row ? 'SNAPSHOT' : 'NO_DATA',
      profile: row?.profile ?? null,
      agentsTotal: counts ? counts.agents_total : null,
      operative: counts ? counts.operative : null,
      registered: counts ? counts.registered : null,
      disabled: counts ? counts.disabled : null,
      succeededJobs: row ? row.succeeded_jobs : null,
      agentSucceededJobs: row ? (row.agent_succeeded_jobs ?? null) : null,
      effectiveAgent: row?.effective_agent_key ?? null,
      specialists: row?.specialists ?? [],
      hasEvidence: Boolean(row && row.succeeded_jobs > 0),
    }
  })

  const declaredBlocking = input.blocking ?? []
  const steps: CompanyStepView[] = COMPANY_STEPS.map(step => {
    const department = step.departmentId === null ? null : departments.find(item => item.id === step.departmentId) ?? null
    const reason = declaredBlocking.find(item =>
      item.task_key === step.key || (department && item.task_key === `D${department.id}`))?.reason ?? null
    return {
      ...step,
      status: 'NOT_PREPARED',
      departmentState: department ? department.agentState : 'UNKNOWN',
      blockingReason: reason,
      awaitingHuman: step.kind === 'HUMAN_GATE',
    }
  })

  const operative = departments.filter(department => department.agentState === 'OPERATIVE').length
  const withEvidence = departments.filter(department => department.hasEvidence).length

  const blocking: { key: string; reason: string }[] = []
  for (const department of departments) {
    if (department.agentState === 'UNKNOWN') blocking.push({ key: `D${department.id}`, reason: 'AGENT_STATE_UNKNOWN' })
    else if (department.agentState !== 'OPERATIVE') blocking.push({ key: `D${department.id}`, reason: `AGENT_${department.agentState}` })
  }
  for (const item of declaredBlocking) {
    const key = item.task_key ?? 'MISSION'
    if (!blocking.some(entry => entry.key === key && entry.reason === item.reason)) blocking.push({ key, reason: item.reason })
  }
  if (snapshot && snapshot.plan_execution_authorized !== true) {
    blocking.push({ key: 'SUPER_ADMIN', reason: 'PLAN_EXECUTION_NOT_AUTHORIZED' })
  }

  const spent = Number.isFinite(input.costs?.spent) ? Number(input.costs?.spent) : null
  const limit = Number.isFinite(input.costs?.limit) ? Number(input.costs?.limit) : null
  const costs: CompanyCostsView = spent === null && limit === null
    ? { state: 'UNKNOWN', spent: null, limit: null, currency: null, reason: input.costs?.reason ?? 'sin fuente de coste verificable' }
    : { state: spent === null ? 'PARTIAL' : 'KNOWN', spent, limit, currency: input.costs?.currency ?? 'USD', reason: spent === null ? 'consumo no medido' : null }

  return {
    departments,
    steps,
    departmentsTotal: departments.length,
    operative,
    withEvidence,
    source: snapshot ? 'SNAPSHOT' : 'NO_DATA',
    planExecutionAuthorized: snapshot?.plan_execution_authorized === true,
    emergencyStop: snapshot?.emergency?.stop === true,
    pendingAuthorizations: input.pendingAuthorizations ?? 0,
    costs,
    blocking,
  }
}
