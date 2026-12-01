// UGO Hive · etapa 8 · activación progresiva por grupos y capacidad demostrada.
//
// Reglas duras, todas deterministas y sin red:
//   · un agente sólo puede ser OPERATIVE si tiene perfil de conocimiento vigente y un
//     departamento reconciliado; si falta cualquiera de las dos cosas, no se activa;
//   · los grupos se activan en orden: A (Dirección, QA, Tecnología, Auditoría), luego
//     B (Operaciones, Clientes, Proveedores, Confianza, Producto) y luego
//     C (Finanzas, Legal, Crecimiento, Marketing);
//   · un grupo no se abre si el anterior no tiene AL MENOS UNA capacidad demostrada con
//     evidencia real (un trabajo SUCCEEDED con delegación verificada), no por existir código;
//   · el número de agentes operativos nunca supera `max_operative_agents`, que sólo sube por
//     decisión humana registrada. Este módulo no lo sube: si hace falta más cupo, lo dice.
//
// Lo que NO hace: activar nada, llamar a la base, ni inferir que un especialista temporal de
// Harness equivale a un agente corporativo persistente. Sólo calcula el siguiente paso.

export const ACTIVATION_GROUPS = Object.freeze({
  A: [1, 9, 8, 14],
  B: [2, 3, 4, 6, 12],
  C: [7, 10, 5, 11],
})

/** Agentes canónicos por departamento que la etapa 8 usa como responsables. */
export const DEPARTMENT_AGENT = Object.freeze({
  1: 'executive-orchestrator',
  2: 'operations-agent',
  3: 'client-support-agent',
  4: 'provider-onboarding-agent',
  5: 'growth-expansion-agent',
  6: 'fraud-detection-agent',
  7: 'finance-agent',
  8: 'software-engineering-agent',
  9: 'qa-director',
  10: 'legal-intelligence-agent',
  11: 'marketing-brand-agent',
  12: 'product-manager-agent',
  14: 'internal-auditor',
})

export const DEPARTMENT_NAME = Object.freeze({
  1: 'Dirección ejecutiva', 2: 'Operaciones', 3: 'Clientes', 4: 'Proveedores',
  5: 'Crecimiento', 6: 'Confianza', 7: 'Finanzas', 8: 'Tecnología', 9: 'QA',
  10: 'Legal', 11: 'Marketing', 12: 'Producto', 14: 'Auditoría',
})

const groupOf = departmentId => {
  for (const [group, ids] of Object.entries(ACTIVATION_GROUPS)) if (ids.includes(departmentId)) return group
  return null
}

/**
 * Estado de activación de un departamento.
 * @param {object} input
 * @param {number} input.department_id
 * @param {object[]} input.agents      filas de hive.agents (agent_key, department_id, state)
 * @param {object[]} input.profiles    filas de hive.knowledge_revision con kind='PROFILE'
 * @param {object[]} [input.evidence]  [{ department_id, job_id, state, delegation_verified }]
 * @param {number} [input.max_operative] cupo declarado
 */
export function departmentReadiness({ department_id, agents, profiles, evidence = [], max_operative = 1 }) {
  const department = Number(department_id)
  const agentKey = DEPARTMENT_AGENT[department] ?? null
  const agent = (agents || []).find(row => row.agent_key === agentKey)
  const profile = (profiles || []).find(row => Number(row.department_id) === department && row.kind === 'PROFILE')
  const operativeCount = (agents || []).filter(row => row.state === 'OPERATIVE').length
  const demonstrated = (evidence || []).some(row =>
    Number(row.department_id) === department &&
    row.state === 'SUCCEEDED' &&
    row.delegation_verified === true)

  const blockers = []
  if (!agentKey) blockers.push('DEPARTMENT_NOT_IN_CANON')
  if (!agent) blockers.push('AGENT_NOT_IN_CATALOG')
  if (agent && agent.state === 'DISABLED') blockers.push('AGENT_DISABLED')
  if (!profile) blockers.push('PROFILE_MISSING')
  if (profile && Number(profile.revision) < 1) blockers.push('PROFILE_REVISION_INVALID')

  return {
    department_id: department,
    name: DEPARTMENT_NAME[department] ?? 'UNKNOWN',
    group: groupOf(department),
    agent_key: agentKey,
    agent_state: agent?.state ?? 'MISSING',
    profile: profile ? { key: profile.knowledge_key, revision: Number(profile.revision) } : null,
    operational: agent?.state === 'OPERATIVE',
    readiness: demonstrated ? 'DEMONSTRATED' : blockers.length ? 'BLOCKED' : 'READY_TO_ACTIVATE',
    capability_evidence: demonstrated,
    blockers,
    // El cupo no se toca: se declara si falta.
    capacity: { operative_used: operativeCount, operative_limit: Number(max_operative), available: operativeCount < Number(max_operative) },
  }
}

/**
 * Próximo paso concreto. Devuelve `null` cuando no hay nada que hacer sin intervención humana
 * (por ejemplo, falta cupo o el grupo anterior no demostró nada).
 */
export function nextActivationStep(input) {
  const readiness = (input.departments || []).map(department => departmentReadiness({ ...input, department_id: department }))
  const byDepartment = new Map(readiness.map(row => [row.department_id, row]))

  // 1 · Completar el grupo abierto: cualquier departamento del grupo con capacidad ya
  //     demostrada y agente aún no operativo.
  const open = readiness.find(row => row.capability_evidence && !row.operational && row.blockers.length === 0)
  if (open) {
    if (!open.capacity.available) {
      return { action: 'RAISE_QUOTA_REQUIRED', department_id: open.department_id, group: open.group,
        reason: `cupo operativo agotado (${open.capacity.operative_used}/${open.capacity.operative_limit}); subirlo es una decisión humana registrada`,
        readiness }
    }
    return { action: 'ACTIVATE_AGENT', department_id: open.department_id, group: open.group,
      agent_key: open.agent_key, reason: 'capacidad demostrada y perfil vigente', readiness }
  }

  // 2 · Sin nada demostrado todavía: activar (o volver a intentar) la primera capacidad del
  //     grupo más bajo que aún no esté operativa.
  for (const group of ['A', 'B', 'C']) {
    const ids = ACTIVATION_GROUPS[group]
    const pending = ids.map(id => byDepartment.get(id)).filter(row => row && !row.operational)
    if (!pending.length) {
      const demonstrated = ids.map(id => byDepartment.get(id)).filter(row => row?.capability_evidence)
      if (demonstrated.length === 0) {
        return { action: 'BLOCKED_NO_EVIDENCE', group,
          reason: 'el grupo está activado pero ninguna capacidad tiene evidencia de un trabajo real; no se abre el siguiente',
          readiness }
      }
      continue
    }
    const candidate = pending.find(row => row.blockers.length === 0)
    if (!candidate) {
      return { action: 'BLOCKED_MISSING_INPUTS', group, department_id: pending[0].department_id,
        blockers: pending[0].blockers, reason: 'faltan perfiles o agentes reconciliados en este grupo', readiness }
    }
    if (!candidate.capacity.available) {
      return { action: 'RAISE_QUOTA_REQUIRED', department_id: candidate.department_id, group,
        reason: `cupo operativo agotado (${candidate.capacity.operative_used}/${candidate.capacity.operative_limit})`, readiness }
    }
    // Un grupo superior no se abre si el anterior no demostró nada.
    const previous = group === 'B' ? 'A' : group === 'C' ? 'B' : null
    if (previous && !ACTIVATION_GROUPS[previous].some(id => byDepartment.get(id)?.capability_evidence)) {
      return { action: 'BLOCKED_PREVIOUS_GROUP', department_id: candidate.department_id, group,
        reason: `el grupo ${previous} no tiene ninguna capacidad demostrada todavía`, readiness }
    }
    return { action: 'ACTIVATE_AGENT', department_id: candidate.department_id, group,
      agent_key: candidate.agent_key, reason: 'primer agente del grupo sin dependencias', readiness }
  }

  return { action: 'ALL_DEPARTMENTS_DEMONSTRATED', readiness }
}

/**
 * Resumen por grupo para la consola: cuántos verificados, cuántos operativos y cuál es el
 * bloqueo concreto. No hay campo "listo" sin evidencia detrás.
 */
export function activationSummary(input) {
  const readiness = (input.departments || []).map(department => departmentReadiness({ ...input, department_id: department }))
  const groups = {}
  for (const [group, ids] of Object.entries(ACTIVATION_GROUPS)) {
    const rows = ids.map(id => readiness.find(row => row.department_id === id)).filter(Boolean)
    groups[group] = {
      departments: rows.length,
      operative: rows.filter(row => row.operational).length,
      demonstrated: rows.filter(row => row.capability_evidence).length,
      blocked: rows.filter(row => row.readiness === 'BLOCKED').map(row => ({ department_id: row.department_id, blockers: row.blockers })),
    }
  }
  return { groups, readiness, next: nextActivationStep(input) }
}
