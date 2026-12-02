// UGO Hive · etapa 15, paso 2 · vinculación de la evidencia nativa de Harness al perfil real.
//
// El mismo veredicto que aplica la base (`hive.company_identity_verdict`) en JavaScript, para que
// el worker, la consola y los informes no puedan interpretar la identidad de otra manera que el
// SQL. La regla es una sola y es estricta:
//
//   · el nombre del agente, el hash del prompt, el texto del plan o el parecido de los datos NO
//     son fuente de identidad;
//   · `VERIFIED` exige captura NATIVA del transporte (`source = 'HARNESS_TRANSPORT'`),
//     correlación `MATCHED`, y que el perfil observado —clave y revisión— sea exactamente el
//     perfil departamental declarado en el trabajo y exista como revisión de conocimiento real
//     para ESE departamento;
//   · ausente, vacía, incompleta o contradictoria: nunca `VERIFIED`. Se devuelve el motivo.
//
// Módulo puro: no abre sesiones, no habla con Harness, no lee la base y no decide ejecución.

export const IDENTITY_BINDING_VERSION = 'company-identity-binding-v1'

export const CHAIN_AGENTS = Object.freeze(['executive-orchestrator', 'qa-director', 'internal-auditor'])

export const NATIVE_SOURCE = 'HARNESS_TRANSPORT'

const text = value => (value == null ? '' : String(value).trim())
const upper = value => text(value).toUpperCase()
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const intOrNull = value => {
  const raw = text(value)
  if (!/^[0-9]{1,6}$/.test(raw)) return null
  const number = Number(raw)
  return Number.isFinite(number) ? number : null
}

/**
 * Veredicto de identidad de un trabajo real.
 *
 * @param {object} options
 * @param {object|null} options.job trabajo con `agent_key`, `department_id`, `payload.profile` y `result.delegation`
 * @param {Array<{department_id:number, kind:string, knowledge_key:string, revision:number}>} [options.knowledge] revisiones de conocimiento reales
 * @returns {{version:string,status:'VERIFIED'|'NOT_EVIDENCED'|'MISMATCH',reasons:string[],profile_bound:boolean,source:string|null,correlation:string|null,profile_key:string|null,profile_revision:number|null}}
 */
export function identityVerdict({ job = null, knowledge = [] } = {}) {
  const base = {
    version: IDENTITY_BINDING_VERSION,
    status: 'NOT_EVIDENCED',
    reasons: [],
    profile_bound: false,
    source: null,
    correlation: null,
    agent_key: null,
    department_id: null,
    profile_key: null,
    profile_revision: null,
  }
  if (!isObject(job)) return { ...base, reasons: ['JOB_REQUIRED'] }

  const delegation = isObject(job.result?.delegation) ? job.result.delegation : null
  if (!delegation) return { ...base, reasons: ['DELEGATION_ABSENT'], agent_key: job.agent_key ?? null, department_id: job.department_id ?? null }

  const reasons = []
  let verified = true
  if (delegation.delegation_verified !== true) { reasons.push('DELEGATION_NOT_VERIFIED'); verified = false }
  if (upper(delegation.verification_status) !== 'VERIFIED') { reasons.push('VERIFICATION_STATUS_NOT_VERIFIED'); verified = false }

  const identity = isObject(delegation.identity) ? delegation.identity : null
  if (!identity) {
    return { ...base, reasons: [...reasons, 'IDENTITY_ABSENT'], agent_key: job.agent_key ?? null, department_id: job.department_id ?? null }
  }

  const status = upper(identity.status)
  const source = upper(identity.source)
  const correlation = upper(identity.correlation)
  const agent = text(identity.agent_key)
  const department = intOrNull(identity.department_id)
  const profileKey = text(identity.profile?.key ?? identity.profile_key)
  const profileRevision = intOrNull(identity.profile?.revision ?? identity.profile_revision)
  const payloadKey = text(job.payload?.profile?.key)
  const payloadRevision = intOrNull(job.payload?.profile?.revision)

  const detail = {
    ...base,
    agent_key: job.agent_key ?? null,
    department_id: job.department_id ?? null,
    source: source || null,
    correlation: correlation || null,
    profile_key: profileKey || payloadKey || null,
    profile_revision: profileRevision ?? payloadRevision,
  }

  if (status === 'MISMATCH' || status === 'CONTRADICTION' || correlation === 'MISMATCH') {
    return { ...detail, status: 'MISMATCH', reasons: [...reasons, 'IDENTITY_CONTRADICTION'] }
  }

  if (!status) { reasons.push('IDENTITY_STATUS_ABSENT'); verified = false }
  else if (status !== 'VERIFIED') { reasons.push(`IDENTITY_STATUS_${status}`); verified = false }

  if (!source) { reasons.push('IDENTITY_SOURCE_ABSENT'); verified = false }
  else if (source !== NATIVE_SOURCE) { reasons.push(`IDENTITY_SOURCE_NOT_NATIVE:${source}`); verified = false }

  if (!correlation) { reasons.push('IDENTITY_CORRELATION_ABSENT'); verified = false }
  else if (correlation !== 'MATCHED') { reasons.push(`IDENTITY_CORRELATION_${correlation}`); verified = false }

  if (!agent) { reasons.push('IDENTITY_AGENT_ABSENT'); verified = false }
  else if (agent !== text(job.agent_key)) { reasons.push(`IDENTITY_AGENT_MISMATCH:${agent}`); verified = false }

  if (department === null) {
    reasons.push(text(identity.department_id) ? `IDENTITY_DEPARTMENT_INVALID:${text(identity.department_id)}` : 'IDENTITY_DEPARTMENT_ABSENT')
    verified = false
  } else if (department !== Number(job.department_id)) {
    reasons.push(`IDENTITY_DEPARTMENT_MISMATCH:${department}`)
    verified = false
  }

  if (!payloadKey || payloadRevision === null) { reasons.push('JOB_PROFILE_ABSENT'); verified = false }
  else if (!profileKey) { reasons.push('IDENTITY_PROFILE_ABSENT'); verified = false }
  else if (profileKey !== payloadKey) { reasons.push(`IDENTITY_PROFILE_MISMATCH:${profileKey}`); verified = false }
  else if (profileRevision === null) {
    reasons.push(text(identity.profile?.revision) ? `IDENTITY_PROFILE_REVISION_INVALID:${text(identity.profile?.revision)}` : 'IDENTITY_PROFILE_REVISION_ABSENT')
    verified = false
  } else if (profileRevision !== payloadRevision) {
    reasons.push(`IDENTITY_PROFILE_REVISION_MISMATCH:${profileRevision}`)
    verified = false
  } else {
    const existsAsRevision = (Array.isArray(knowledge) ? knowledge : []).some(row =>
      Number(row?.department_id) === Number(job.department_id)
      && text(row?.kind) === 'PROFILE'
      && text(row?.knowledge_key) === payloadKey
      && Number(row?.revision) === payloadRevision)
    if (!existsAsRevision) { reasons.push('PROFILE_REVISION_NOT_FOUND'); verified = false }
  }

  return {
    ...detail,
    status: verified ? 'VERIFIED' : 'NOT_EVIDENCED',
    reasons,
    profile_bound: verified,
  }
}

/**
 * Construye el bloque `delegation.identity` que el worker DEBE emitir para que una evidencia pueda
 * llegar a VERIFIED. No inventa datos: copia los del plan y de la captura, y deja `status` según el
 * veredicto de la propia captura. Si algo falta, el bloque sale incompleto y la evidencia se
 * rechaza en la base.
 */
export function nativeIdentityBlock({ job, capture = null, knowledge = [] } = {}) {
  const observed = isObject(capture?.observed)
    ? capture.observed
    : (Array.isArray(capture?.trace) ? capture.trace.find(entry => entry?.tool === 'spawn_teammate')?.observed ?? {} : {})
  const candidateJob = {
    ...job,
    result: {
      delegation: {
        delegation_verified: capture?.correlation === 'MATCHED',
        verification_status: capture?.correlation === 'MATCHED' ? 'VERIFIED' : 'NOT_EVIDENCED',
        identity: {
          status: capture?.correlation === 'MATCHED' ? 'VERIFIED' : (capture?.correlation === 'MISMATCH' ? 'MISMATCH' : 'NOT_EVIDENCED'),
          source: NATIVE_SOURCE,
          correlation: capture?.correlation ?? '',
          agent_key: observed.agent_id ?? '',
          department_id: observed.department_id ?? '',
          profile: {
            key: observed.profile_key ?? '',
            revision: observed.profile_revision ?? '',
          },
        },
      },
    },
  }
  const verdict = identityVerdict({ job: candidateJob, knowledge })
  return { identity: candidateJob.result.delegation.identity, verdict }
}
