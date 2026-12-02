// UGO Hive · etapa 15, paso 5 · captura NATIVA de la identidad del especialista.
//
// Qué faltaba: `stage9-transport-capture.mjs` correlaciona `spawn_teammate`/`wait_agent`, pero
// devuelve siempre `identity_source: null` porque el esquema nativo del resultado del Harness no
// estaba validado. Sin `identity_source = 'HARNESS_TRANSPORT'`, `hive.company_identity_verdict` no
// puede dar VERIFIED — y hace bien: hasta ahora no había prueba de QUÉ perfil cargó el runtime.
//
// Este módulo define la prueba que falta, con la única fuente que no puede escribir el modelo:
//
//   1. el `tool_result` del runtime declara su propio origen (`provenance.source`) y el perfil que
//      CARGÓ —`key`, `revision` y `definition_sha256` del archivo de definición instalado—;
//   2. ese `definition_sha256` tiene que coincidir con el registro de perfiles instalados que el
//      llamador entrega (calculado desde los archivos reales del slot rotado);
//   3. el departamento del perfil tiene que ser el del trabajo, y la revisión la vigente;
//   4. un único `spawn_teammate` y un único `wait_agent`, completos, sin timeout, con el mismo
//      identificador nativo, la misma sesión y sin desajustes;
//   5. la tarea y la autorización consumida tienen que ser las del trabajo.
//
// Si algo falta, sobra o se contradice, el resultado es NOT_EVIDENCED o MISMATCH con motivos, y
// `identity_source` queda en `null`. Este módulo NO habla con Harness, NO abre sesiones, NO lee la
// base y NO decide ejecución: interpreta lo que el transporte ya devolvió.

import { createHash } from 'node:crypto'

export const NATIVE_CAPTURE_VERSION = 'stage15-native-capture-v1'
export const NATIVE_SOURCE = 'HARNESS_TRANSPORT'

const text = value => (value == null ? '' : String(value).trim())
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const idOf = value => {
  const raw = text(value)
  return /^[A-Za-z0-9_.:-]{1,128}$/.test(raw) ? raw : null
}
const intOf = value => {
  const raw = text(value)
  if (!/^[0-9]{1,6}$/.test(raw)) return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

/** sha256 de la definición instalada de un perfil (misma función para el registro y la captura). */
export function profileDigest(definition) {
  const payload = typeof definition === 'string' ? definition : JSON.stringify(definition ?? null)
  return createHash('sha256').update(payload).digest('hex')
}

function parseResult(result) {
  if (result == null) return null
  if (typeof result === 'object') return isObject(result) ? result : null
  try {
    const parsed = JSON.parse(String(result))
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** Perfil declarado POR EL RUNTIME en el resultado de la herramienta (nunca por el prompt). */
function runtimeProfile(meta) {
  const profile = isObject(meta?.profile) ? meta.profile : null
  if (!profile) return null
  return {
    key: idOf(profile.key ?? profile.knowledge_key),
    revision: intOf(profile.revision),
    definition_sha256: text(profile.definition_sha256).toLowerCase() || null,
    department_id: intOf(profile.department_id ?? meta?.departmentId ?? meta?.department_id),
  }
}

/** Procedencia declarada por el runtime para ese resultado. */
function runtimeProvenance(meta) {
  const provenance = isObject(meta?.provenance) ? meta.provenance : null
  const source = text(provenance?.source ?? meta?.source).toUpperCase()
  return {
    source: source === NATIVE_SOURCE ? NATIVE_SOURCE : null,
    adapter_version: text(provenance?.adapter_version) || null,
    runtime: text(provenance?.runtime) || null,
  }
}

/**
 * Normaliza un `tool_result` en la evidencia que sí se puede auditar.
 * Los campos ausentes quedan ausentes a propósito.
 */
export function captureTrace(events = []) {
  const list = Array.isArray(events) ? events : []
  const calls = list.filter(event => event?.type === 'tool_call' && ['spawn_teammate', 'wait_agent'].includes(event.tool))
  const results = list.filter(event => event?.type === 'tool_result')
  return calls.map(call => {
    const matches = results.filter(result => result.callId === call.callId)
    const result = matches.length === 1 ? matches[0] : null
    const meta = parseResult(result?.result)
    const observed = meta ? {
      teammate_id: idOf(meta.teammateId ?? meta.teammate_id),
      agent_run_id: idOf(meta.agentRunId ?? meta.agent_run_id),
      session_id: idOf(meta.sessionId ?? meta.session_id),
      agent_key: idOf(meta.agentKey ?? meta.agent_key),
      department_id: intOf(meta.departmentId ?? meta.department_id),
    } : null
    return {
      tool: call.tool,
      call_id: idOf(call.callId),
      completed: result?.status === 'completed',
      result_count: matches.length,
      timed_out: typeof meta?.timedOut === 'boolean' ? meta.timedOut : null,
      observed,
      profile: meta ? runtimeProfile(meta) : null,
      provenance: meta ? runtimeProvenance(meta) : null,
      call_sha256: createHash('sha256').update(JSON.stringify(call)).digest('hex'),
      result_sha256: result ? createHash('sha256').update(JSON.stringify(result)).digest('hex') : null,
    }
  })
}

/**
 * Captura nativa y veredicto de procedencia del perfil.
 *
 * @param {object} input
 * @param {Array<object>} input.events                eventos del transporte (`tool_call`/`tool_result`)
 * @param {object} input.job                          trabajo reservado (`id`, `agent_key`, `department_id`)
 * @param {object|null} input.task                    tarea del plan (`task_key`, `agent_key`, `department_id`, `profile`)
 * @param {object|null} input.authorization           autorización consumida (`id|authorization_id`, `task_key`, `agent_key`)
 * @param {Array<object>} [input.profiles]            registro de perfiles instalados: `{department_id, key, revision, definition_sha256}`
 * @returns {{version:string, correlation:'MATCHED'|'MISMATCH'|'NOT_EVIDENCED', identity_source:string|null, profile:object|null, problems:string[], trace:Array<object>}}
 */
export function captureNativeIdentity({ events = [], job = null, task = null, authorization = null, profiles = [] } = {}) {
  const trace = captureTrace(events)
  const spawns = trace.filter(item => item.tool === 'spawn_teammate')
  const waits = trace.filter(item => item.tool === 'wait_agent')
  const problems = []

  const native = item => item?.provenance?.source === NATIVE_SOURCE
  const childIds = item => item?.observed?.teammate_id ?? item?.observed?.agent_run_id ?? null

  if (spawns.length !== 1) problems.push(spawns.length ? 'SPAWN_AMBIGUOUS' : 'SPAWN_MISSING')
  if (waits.length !== 1) problems.push(waits.length ? 'WAIT_AMBIGUOUS' : 'WAIT_MISSING')
  for (const item of trace) {
    if (item.result_count > 1) problems.push('TOOL_RESULT_AMBIGUOUS')
    if (!item.completed) problems.push(`${item.tool.toUpperCase()}_NOT_COMPLETED`)
    if (item.timed_out === true) problems.push(`${item.tool.toUpperCase()}_TIMED_OUT`)
    if (!item.provenance?.source) problems.push(`${item.tool.toUpperCase()}_PROVENANCE_MISSING`)
    if (!item.profile?.key) problems.push(`${item.tool.toUpperCase()}_PROFILE_MISSING`)
    if (item.profile && !item.profile.revision) problems.push(`${item.tool.toUpperCase()}_PROFILE_REVISION_MISSING`)
    if (item.profile && !item.profile.definition_sha256) problems.push(`${item.tool.toUpperCase()}_PROFILE_DIGEST_MISSING`)
    if (!item.call_id) problems.push(`${item.tool.toUpperCase()}_CALL_ID_MISSING`)
  }

  const spawn = spawns.length === 1 ? spawns[0] : null
  const wait = waits.length === 1 ? waits[0] : null
  if (spawn && wait) {
    if (!childIds(spawn) || !childIds(wait)) problems.push('NATIVE_ID_MISSING')
    else if (childIds(spawn) !== childIds(wait)) problems.push('SPAWN_WAIT_MISMATCH')
    if (spawn.call_id && spawn.call_id === wait.call_id) problems.push('CALL_ID_REUSED')
    if (spawn.observed?.session_id && wait.observed?.session_id && spawn.observed.session_id !== wait.observed.session_id) problems.push('SESSION_MISMATCH')
    if (spawn.profile?.key && wait.profile?.key && spawn.profile.key !== wait.profile.key) problems.push('PROFILE_KEY_MISMATCH')
    if (spawn.profile?.revision && wait.profile?.revision && spawn.profile.revision !== wait.profile.revision) problems.push('PROFILE_REVISION_MISMATCH')
    if (spawn.profile?.definition_sha256 && wait.profile?.definition_sha256 && spawn.profile.definition_sha256 !== wait.profile.definition_sha256) problems.push('PROFILE_DIGEST_MISMATCH')
  }

  // ── Vínculo con el trabajo real ────────────────────────────────────────────────────────────
  const departmentId = intOf(job?.department_id) ?? intOf(task?.department_id)
  const agentKey = idOf(job?.agent_key)
  const taskProfile = isObject(task?.profile) ? task.profile : null
  const taskProfileKey = idOf(taskProfile?.key ?? taskProfile?.knowledge_key ?? task?.profile_key)
  const taskProfileRevision = intOf(taskProfile?.revision ?? task?.profile_revision)
  if (!departmentId) problems.push('JOB_DEPARTMENT_MISSING')
  if (!agentKey) problems.push('JOB_AGENT_MISSING')
  if (!task) problems.push('PLAN_TASK_MISSING')
  if (task && taskProfileKey && spawn?.profile?.key && taskProfileKey !== spawn.profile.key) problems.push('PROFILE_NOT_THE_TASK_PROFILE')
  if (taskProfileRevision && spawn?.profile?.revision && taskProfileRevision !== spawn.profile.revision) problems.push('PROFILE_REVISION_NOT_CURRENT')
  if (task && idOf(task.agent_key) && agentKey && idOf(task.agent_key) !== agentKey) problems.push('TASK_AGENT_MISMATCH')
  if (task && intOf(task.department_id) && departmentId && intOf(task.department_id) !== departmentId) problems.push('TASK_DEPARTMENT_MISMATCH')
  if (spawn?.observed?.agent_key && agentKey && spawn.observed.agent_key !== agentKey) problems.push('NATIVE_AGENT_MISMATCH')
  if (spawn?.observed?.department_id && departmentId && spawn.observed.department_id !== departmentId) problems.push('NATIVE_DEPARTMENT_MISMATCH')
  if (spawn?.profile?.department_id && departmentId && spawn.profile.department_id !== departmentId) problems.push('PROFILE_DEPARTMENT_MISMATCH')

  // ── Autorización consumida y tarea ─────────────────────────────────────────────────────────
  const authorizationId = idOf(authorization?.id ?? authorization?.authorization_id)
  const authorizationTask = idOf(authorization?.task_key)
  if (!authorizationId) problems.push('AUTHORIZATION_MISSING')
  if (authorizationTask && idOf(task?.task_key) && authorizationTask !== idOf(task.task_key)) problems.push('AUTHORIZATION_TASK_MISMATCH')
  if (authorization && idOf(authorization.agent_key) && agentKey && idOf(authorization.agent_key) !== agentKey) problems.push('AUTHORIZATION_AGENT_MISMATCH')

  // ── Registro de perfiles instalados: el perfil observado tiene que estar ahí ────────────────
  const observedProfile = spawn?.profile ?? null
  let installed = null
  if (observedProfile?.key) {
    installed = (Array.isArray(profiles) ? profiles : []).find(profile =>
      idOf(profile?.key) === observedProfile.key &&
      intOf(profile?.revision) === observedProfile.revision &&
      intOf(profile?.department_id) === observedProfile.department_id) ?? null
    if (!installed) problems.push('PROFILE_NOT_INSTALLED')
    else if (observedProfile.definition_sha256 && text(installed.definition_sha256).toLowerCase() !== observedProfile.definition_sha256) {
      problems.push('PROFILE_DIGEST_NOT_THE_INSTALLED_ONE')
    }
  }

  const contradiction = problems.some(problem => /MISMATCH|NOT_THE|REUSED|NOT_CURRENT|NOT_INSTALLED/.test(problem))
  const missing = problems.length > 0
  const correlation = contradiction ? 'MISMATCH' : missing ? 'NOT_EVIDENCED' : 'MATCHED'

  return {
    version: NATIVE_CAPTURE_VERSION,
    correlation,
    // Sólo una captura completa y sin contradicciones puede declarar su procedencia.
    identity_source: correlation === 'MATCHED' ? NATIVE_SOURCE : null,
    profile: correlation === 'MATCHED'
      ? {
        key: observedProfile.key,
        revision: observedProfile.revision,
        definition_sha256: observedProfile.definition_sha256,
        department_id: observedProfile.department_id ?? departmentId,
      }
      : null,
    problems: [...new Set(problems)],
    trace,
  }
}
