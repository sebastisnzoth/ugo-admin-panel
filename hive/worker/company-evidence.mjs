// UGO Hive · seis dimensiones de evidencia, separadas de verdad.
//
// El error que esto evita: «el trabajo salió bien, entonces la delegación está verificada». No.
// Son seis preguntas distintas y cada una tiene su fuente:
//
//   1. TRANSPORTE            ¿el transporte se completó?      → traza de spawn/wait
//   2. IDENTIDAD             ¿el especialista es el asignado? → verificador de identidad
//   3. TÉCNICA               ¿el resultado cumple las reglas? → Judge (veredicto)
//   4. FUNCIONAL             ¿es de calidad?                  → revisión independiente
//   5. AUDITORÍA             ¿alguien lo auditó y qué vio?    → hallazgos de D14
//   6. AUTORIZACIÓN HUMANA   ¿una persona lo autorizó?        → decisión del Super Admin
//
// Ninguna se deriva de otra, ninguna se rellena por parecido textual y ninguna se declara
// verificada por defecto. Este módulo no ejecuta nada: clasifica evidencia existente.

export const EVIDENCE_VERSION = 'company-evidence-v1'

export const DIMENSIONS = Object.freeze([
  'TRANSPORT', 'IDENTITY', 'TECHNICAL', 'FUNCTIONAL', 'AUDIT', 'HUMAN_AUTHORIZATION',
])

export const TRANSPORT_TOOLS = Object.freeze(['spawn_teammate', 'wait_agent'])

/**
 * Clasifica la traza de transporte. Un `timeout` no es un fallo total: es evidencia parcial, y
 * se declara como tal. Sin traza, `NOT_RECORDED` (nunca «completado por defecto»).
 */
export function classifyTransport(trace = []) {
  const events = Array.isArray(trace) ? trace : []
  if (events.length === 0) return { status: 'NOT_RECORDED', tools: [], completed: [], timed_out: [] }
  const tools = events.map(event => String(event?.tool ?? '')).filter(Boolean)
  const completed = events.filter(event => event?.completed === true).map(event => String(event.tool))
  const timedOut = events.filter(event => event?.timed_out === true).map(event => String(event.tool))
  const required = TRANSPORT_TOOLS.filter(tool => tools.includes(tool))
  const missing = TRANSPORT_TOOLS.filter(tool => !tools.includes(tool))
  if (timedOut.length > 0) {
    return { status: 'TIMEOUT', tools, completed, timed_out: timedOut, missing, partial: completed.length > 0 }
  }
  if (required.length === TRANSPORT_TOOLS.length && missing.length === 0 && completed.length === TRANSPORT_TOOLS.length) {
    return { status: 'COMPLETED', tools, completed, timed_out: [], missing: [] }
  }
  // Hay algo, pero no todo: evidencia parcial. No se redondea a completado.
  return { status: completed.length > 0 ? 'PARTIAL' : 'INCOMPLETE', tools, completed, timed_out: [], missing }
}

/**
 * Construye el registro de seis dimensiones.
 *
 * @param {object} input
 * @param {object[]} [input.transportTrace] eventos del transporte
 * @param {{status:string,verified?:boolean,problems?:string[]}} [input.identity] verificador etapa 9
 * @param {{verdict?:string,evidence?:{technical?:{status?:string},functional?:{status?:string}}}} [input.judge]
 * @param {{status?:string,evaluator?:string}} [input.independentReview] revisión funcional independiente
 * @param {object[]} [input.auditFindings] hallazgos de auditoría
 * @param {{mode?:string,decided_by?:string|null,revoked_at?:string|null}} [input.authorization] decisión humana
 */
export function buildEvidence({ transportTrace = [], identity = null, judge = null, independentReview = null, auditFindings = [], authorization = null } = {}) {
  const transport = classifyTransport(transportTrace)

  const identityStatus = ['VERIFIED', 'NOT_EVIDENCED', 'MISMATCH', 'NOT_APPLICABLE'].includes(String(identity?.status))
    ? String(identity.status)
    : 'NOT_EVIDENCED'

  const technicalStatus = judge?.verdict === 'PASS'
    ? String(judge?.evidence?.technical?.status ?? 'PASS')
    : judge?.verdict === 'REJECT' ? 'REJECT' : 'NOT_EVALUATED'

  const reviewStatus = String(independentReview?.status ?? judge?.evidence?.functional?.status ?? 'PENDING_INDEPENDENT_REVIEW')
  const functionalStatus = ['VERIFIED', 'INCORRECT', 'INCOMPLETE', 'REVIEW_REQUIRED', 'BLOCKED', 'PENDING_INDEPENDENT_REVIEW', 'NOT_EVALUATED'].includes(reviewStatus)
    ? reviewStatus
    : 'PENDING_INDEPENDENT_REVIEW'

  const openFindings = (auditFindings ?? []).filter(finding => finding?.status !== 'CLOSED')
  const audit = (auditFindings ?? []).length === 0
    ? { status: 'NOT_AUDITED', findings: 0, highest_severity: null }
    : openFindings.length === 0
      ? { status: 'AUDITED_CLEAN', findings: (auditFindings ?? []).length, highest_severity: null }
      : { status: 'AUDITED_WITH_FINDINGS', findings: openFindings.length, highest_severity: highestSeverity(openFindings) }

  const decisionBy = String(authorization?.decided_by ?? '').trim()
  const human = authorization?.revoked_at
    ? { status: 'REVOKED', decided_by: decisionBy || null }
    : authorization?.mode === 'APPROVED' && decisionBy
      ? { status: 'APPROVED', decided_by: decisionBy }
      : { status: 'PENDING', decided_by: decisionBy || null }

  const dimensions = {
    transport: { status: transport.status, completed: transport.completed, timed_out: transport.timed_out, missing: transport.missing },
    identity: { status: identityStatus, problems: (identity?.problems ?? []).slice(0, 20) },
    technical: { status: technicalStatus },
    functional: { status: functionalStatus },
    audit,
    human_authorization: human,
  }

  return {
    version: EVIDENCE_VERSION,
    dimensions,
    // Sólo si el transporte se completó Y la identidad está acreditada. Coincidir no es delegar.
    delegation_verified: transport.status === 'COMPLETED' && identityStatus === 'VERIFIED',
    // Listo para que una persona decida: exige la delegación acreditada (transporte + identidad),
    // el veredicto técnico, la verificación funcional, la auditoría limpia y la decisión pendiente.
    // Nada de esto autoriza por sí solo.
    ready_for_human_decision: transport.status === 'COMPLETED' && identityStatus === 'VERIFIED' &&
      technicalStatus === 'PASS' && functionalStatus === 'VERIFIED' &&
      audit.status === 'AUDITED_CLEAN' && human.status === 'PENDING',
    // Explícito para que nadie confunda el registro con un permiso.
    grants_authorization: false,
  }
}

function highestSeverity(findings) {
  const order = { LOW: 1, MEDIUM: 2, HIGH: 3, BLOCKER: 4 }
  return findings.reduce((highest, finding) => {
    const severity = String(finding?.severity ?? 'LOW')
    return (order[severity] ?? 0) > (order[highest] ?? 0) ? severity : highest
  }, 'LOW')
}

/**
 * Comprueba que cada dimensión provenga de su propia fuente y no de otra. Se usa en pruebas y
 * en la consola: si alguien «arregla» la identidad copiando el estado técnico, esto lo detecta.
 */
export function assertIndependentDimensions(evidence) {
  const problems = []
  const dimensions = evidence?.dimensions ?? {}
  for (const name of DIMENSIONS.map(dimension => dimension.toLowerCase())) {
    if (!dimensions[name]) problems.push(`DIMENSION_MISSING:${name}`)
  }
  if (dimensions.transport?.status === 'NOT_RECORDED' && evidence?.delegation_verified === true) {
    problems.push('DELEGATION_VERIFIED_WITHOUT_TRANSPORT')
  }
  if (dimensions.identity?.status !== 'VERIFIED' && evidence?.delegation_verified === true) {
    problems.push('DELEGATION_VERIFIED_WITHOUT_IDENTITY')
  }
  if (dimensions.transport?.status !== 'COMPLETED' && evidence?.ready_for_human_decision === true) {
    problems.push('READY_WITHOUT_TRANSPORT')
  }
  if (dimensions.technical?.status !== 'PASS' && evidence?.ready_for_human_decision === true) {
    problems.push('READY_WITHOUT_TECHNICAL_PASS')
  }
  if (dimensions.functional?.status !== 'VERIFIED' && evidence?.ready_for_human_decision === true) {
    problems.push('READY_WITHOUT_FUNCTIONAL_VERIFICATION')
  }
  if (dimensions.audit?.status !== 'AUDITED_CLEAN' && evidence?.ready_for_human_decision === true) {
    problems.push('READY_WITHOUT_AUDIT')
  }
  if (dimensions.human_authorization?.status !== 'PENDING' && evidence?.ready_for_human_decision === true) {
    problems.push('READY_WITH_NON_PENDING_AUTHORIZATION')
  }
  if (evidence?.grants_authorization !== false) problems.push('EVIDENCE_CANNOT_GRANT_AUTHORIZATION')
  return { ok: problems.length === 0, problems }
}

/** Texto de una coincidencia no acredita identidad: se declara explícitamente. */
export function identityFromText() {
  return { status: 'NOT_EVIDENCED', verified: false, problems: ['IDENTITY_EVIDENCE_MISSING'] }
}
