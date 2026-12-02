// UGO Hive · etapa 9 · identidad del especialista que realmente ejecutó la tarea.
//
// Hasta ahora la delegación se acreditaba comparando identificadores del PLAN con los del
// TRABAJO (tarea, agente, departamento y perfil). Eso prueba coherencia, no que el especialista
// haya existido: un prompt bien formado se parece mucho a una delegación real.
//
// Este módulo lee la evidencia del transporte de Harness —`spawn_teammate` y `wait_agent`— y la
// correlaciona con el trabajo reservado. Reglas deliberadamente estrictas:
//
//   · sin evidencia de transporte NO se declara identidad verificada (NOT_EVIDENCED);
//   · evidencia contradictoria (otra sesión, otro agente, otro departamento, otro perfil, o
//     `wait_agent` que no corresponde al `spawn_teammate`) es MISMATCH, y eso no se publica
//     como éxito;
//   · nada se rellena por suposición: un campo ausente queda ausente.
//
// No abre sesiones, no habla con Harness y no decide ejecución: sólo interpreta lo que el
// transporte ya devolvió.

export const IDENTITY_VERSION = 'stage9-identity-v1'

/** Estados posibles de la identidad del especialista. */
export const IDENTITY_STATUS = Object.freeze(['VERIFIED', 'NOT_EVIDENCED', 'MISMATCH', 'NOT_APPLICABLE'])

const SPAWN_NAMES = new Set(['spawn_teammate', 'spawn', 'spawnteammate'])
const WAIT_NAMES = new Set(['wait_agent', 'wait', 'waitagent'])

const text = value => (value == null ? '' : String(value).trim())
const firstOf = (entry, keys) => {
  for (const key of keys) {
    const value = entry?.[key]
    if (value != null && String(value).trim() !== '') return String(value).trim()
  }
  return null
}
const numberOrNull = value => {
  if (value == null || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** Nombre de herramienta de una entrada, tolerante a las distintas formas de Harness. */
const toolName = entry => text(entry?.tool ?? entry?.name ?? entry?.type ?? entry?.tool_name).toLowerCase()

/**
 * Normaliza una entrada de herramienta. Devuelve sólo lo que trae: los campos ausentes quedan
 * en null y se verán como problemas, no se completan con el plan.
 */
export function normalizeTeammate(entry) {
  if (!entry || typeof entry !== 'object') return null
  const profile = entry.profile && typeof entry.profile === 'object' ? entry.profile : null
  return {
    id: firstOf(entry, ['teammate_id', 'agent_run_id', 'spawn_id', 'wait_id']),
    session_id: firstOf(entry, ['session_id', 'sessionId', 'session', 'conversation_id']),
    agent_id: firstOf(entry, ['agent_id', 'agent_key', 'agentId', 'specialist', 'specialist_id']),
    department_id: numberOrNull(entry.department_id ?? entry.departmentId ?? entry.department),
    profile: profile
      ? { key: text(profile.key ?? profile.knowledge_key) || null, revision: numberOrNull(profile.revision) }
      : (firstOf(entry, ['profile_key']) ? { key: firstOf(entry, ['profile_key']), revision: numberOrNull(entry.profile_revision) } : null),
    status: text(entry.status ?? entry.state ?? entry.result).toUpperCase() || null,
  }
}

/**
 * Busca la evidencia de `spawn_teammate` y `wait_agent` en la respuesta del transporte.
 * Acepta objeto con claves, lista de llamadas de herramienta, o ambos anidados en
 * `transport`, `teammates`, `harness`, `meta` o el propio objeto.
 */
export function extractTeammateEvidence(source) {
  const empty = { spawn: null, wait: null, found: false }
  if (!source || typeof source !== 'object') return empty
  const containers = [source, source.transport, source.teammates, source.harness, source.meta, source.metadata]
  for (const container of containers) {
    if (!container || typeof container !== 'object') continue
    if (Array.isArray(container)) {
      let spawn = null
      let wait = null
      for (const entry of container) {
        const name = toolName(entry)
        if (!spawn && (SPAWN_NAMES.has(name) || entry?.spawn_id)) spawn = normalizeTeammate(entry)
        else if (!wait && (WAIT_NAMES.has(name) || entry?.wait_id)) wait = normalizeTeammate(entry)
      }
      if (spawn || wait) return { spawn, wait, found: true }
      continue
    }
    const rawSpawn = container.spawn_teammate ?? container.spawn ?? container.SPAWN_TEAMMATE
    const rawWait = container.wait_agent ?? container.wait ?? container.WAIT_AGENT
    if (rawSpawn || rawWait) {
      return {
        spawn: rawSpawn ? normalizeTeammate(rawSpawn) : null,
        wait: rawWait ? normalizeTeammate(rawWait) : null,
        found: true,
      }
    }
    for (const key of ['tool_calls', 'toolCalls', 'calls', 'events']) {
      if (Array.isArray(container[key])) {
        const nested = extractTeammateEvidence(container[key])
        if (nested.found) return nested
      }
    }
  }
  return empty
}

const COMPLETED = new Set(['COMPLETED', 'COMPLETE', 'DONE', 'SUCCEEDED', 'SUCCESS', 'FINISHED', 'OK'])

/**
 * Correlaciona la evidencia del transporte con el trabajo real.
 *
 * @param {object} input
 * @param {object} input.job      trabajo reservado ({ id, agent_key, department_id })
 * @param {object|null} input.task tarea del plan ({ task_key, agent_key, department_id, profile })
 * @param {object|null} input.profile perfil revisionado ({ knowledge_key, revision, department_id })
 * @param {object} input.source   respuesta del proveedor/transporte
 * @returns {{status: string, verified: boolean, problems: string[], evidence: object}}
 */
export function verifySpecialistIdentity({ job, task = null, profile = null, source = null }) {
  const { spawn, wait, found } = extractTeammateEvidence(source)
  const problems = []

  // Trabajo sin plan: no hay especialista al que correlacionar. No es un fallo.
  const isPlanJob = Boolean(task) || Boolean(job?.payload?.source === 'plan')
  if (!isPlanJob) {
    return {
      status: 'NOT_APPLICABLE',
      verified: false,
      problems: [],
      evidence: { version: IDENTITY_VERSION, status: 'NOT_APPLICABLE', problems: [], spawn_id: null, wait_id: null, session_id: null, agent_id: null, department_id: null, profile: null },
    }
  }

  if (!found) problems.push('IDENTITY_EVIDENCE_MISSING')
  else {
    if (!spawn && !wait) problems.push('IDENTITY_EVIDENCE_MISSING')
    if (!spawn) problems.push('SPAWN_TEAMMATE_MISSING')
    if (!wait) problems.push('WAIT_AGENT_MISSING')
    if (spawn && !spawn.id) problems.push('SPAWN_ID_MISSING')
    if (wait && !wait.id) problems.push('WAIT_ID_MISSING')
    if (spawn && wait) {
      if (spawn.id && wait.id && spawn.id !== wait.id) problems.push('SPAWN_WAIT_MISMATCH')
      if (spawn.session_id && wait.session_id && spawn.session_id !== wait.session_id) problems.push('SESSION_MISMATCH')
      if (spawn.agent_id && wait.agent_id && spawn.agent_id !== wait.agent_id) problems.push('WAIT_AGENT_MISMATCH')
    }
    // El especialista tiene que ser el del trabajo y el de la tarea; si contradice a cualquiera
    // de los dos, no hay identidad verificada.
    const expectedAgent = text(task?.agent_key || job?.agent_key)
    const expectedDepartment = numberOrNull(task?.department_id ?? job?.department_id)
    for (const entry of [spawn, wait]) {
      if (!entry) continue
      if (!entry.session_id || !entry.agent_id || entry.department_id == null || !entry.profile?.key || entry.profile?.revision == null) problems.push('IDENTITY_FIELDS_MISSING')
      if (!expectedAgent || expectedDepartment == null) problems.push('IDENTITY_EXPECTATION_MISSING')
      if (entry.agent_id && expectedAgent && entry.agent_id !== expectedAgent) problems.push('AGENT_MISMATCH')
      if (entry.department_id != null && expectedDepartment != null && entry.department_id !== expectedDepartment) problems.push('DEPARTMENT_MISMATCH')
      // El perfil puede venir del contexto (`knowledge_key`) o de la tarea (`key`): se normaliza
      // antes de comparar para no dejar pasar un perfil distinto por un nombre de campo.
      const expectedProfile = profile
        ? { key: profile.key ?? profile.knowledge_key ?? null, revision: profile.revision ?? null }
        : (task?.profile ? { key: task.profile.key ?? task.profile.knowledge_key ?? null, revision: task.profile.revision ?? null } : null)
      if (!expectedProfile?.key || expectedProfile?.revision == null) problems.push('IDENTITY_EXPECTATION_MISSING')
      if (entry.profile && expectedProfile) {
        if (entry.profile.key && expectedProfile.key && entry.profile.key !== expectedProfile.key) problems.push('PROFILE_MISMATCH')
        if (entry.profile.revision != null && expectedProfile.revision != null && entry.profile.revision !== Number(expectedProfile.revision)) problems.push('PROFILE_REVISION_MISMATCH')
      }
    }
    if (wait && wait.status && !COMPLETED.has(wait.status)) problems.push('WAIT_NOT_COMPLETED')
    // El `wait_agent` sólo acredita si además sabemos que terminó: sin estado, no se asume.
    if (wait && !wait.status) problems.push('WAIT_STATUS_MISSING')
  }

  const unique = [...new Set(problems)]
  const contradictory = unique.some(code => [
    'SPAWN_WAIT_MISMATCH', 'SESSION_MISMATCH', 'WAIT_AGENT_MISMATCH', 'AGENT_MISMATCH',
    'DEPARTMENT_MISMATCH', 'PROFILE_MISMATCH', 'PROFILE_REVISION_MISMATCH', 'WAIT_NOT_COMPLETED',
  ].includes(code))
  const status = unique.length === 0 ? 'VERIFIED' : contradictory ? 'MISMATCH' : 'NOT_EVIDENCED'

  return {
    status,
    verified: status === 'VERIFIED',
    problems: unique,
    evidence: {
      version: IDENTITY_VERSION,
      status,
      problems: unique,
      spawn_id: spawn?.id ?? null,
      wait_id: wait?.id ?? null,
      session_id: spawn?.session_id ?? wait?.session_id ?? null,
      agent_id: spawn?.agent_id ?? wait?.agent_id ?? null,
      department_id: spawn?.department_id ?? wait?.department_id ?? null,
      profile: spawn?.profile ?? wait?.profile ?? null,
      wait_status: wait?.status ?? null,
    },
  }
}
