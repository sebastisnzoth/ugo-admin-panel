// UGO Hive · carta de la empresa · 13 departamentos y su cadena de supervisión.
//
// Este módulo es DATO, no ejecución: describe quién es quién, qué le corresponde a cada
// departamento, quién supervisa a quién y en qué orden se coordina una misión de supervisión.
// No activa agentes, no encola trabajos, no habla con la base y no consume inferencia.
//
// Dos reglas que el código hace cumplir y las pruebas verifican:
//   1. La supervisión es una cadena con dos tareas DISTINTAS del mismo departamento
//      (D1_INITIAL y D1_FINAL): planificar no es consolidar, y no pueden compartir
//      identificador, dependencia ni evidencia.
//   2. La decisión final es HUMANA (SUPER_ADMIN). No es una tarea de agente, no tiene
//      `agent_key`, no la puede conceder ningún departamento y ningún departamento puede
//      autorizarse a sí mismo.

export const COMPANY_VERSION = 'company-charter-v1'

/** Los 13 departamentos del canon UGO (1–12 y 14; no existe el 13). */
export const DEPARTMENTS = Object.freeze([
  Object.freeze({
    id: 1, key: 'executive', name: 'Dirección Ejecutiva',
    agent_key: 'executive-orchestrator', profile_key: 'department-executive',
    charter: Object.freeze([
      'Fija alcance, prioridades y responsables de una misión.',
      'Consolida resultados de QA y Auditoría sin inventar los ausentes.',
      'Escala al Super Admin lo que requiere decisión humana.',
      'No ejecuta trabajo de otros departamentos ni se autoriza a sí misma.',
    ]),
    capabilities: Object.freeze(['PLANIFICAR', 'PRIORIZAR', 'CONSOLIDAR', 'ESCALAR']),
    depends_on: Object.freeze([]),
    supervises: Object.freeze([2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]),
    independent: false,
    escalation: 'SUPER_ADMIN',
  }),
  Object.freeze({
    id: 2, key: 'operations', name: 'Operaciones',
    agent_key: 'operations-agent', profile_key: 'department-operations',
    charter: Object.freeze([
      'Coordina matching, despacho y seguimiento operativo.',
      'Declara incidentes de servicio con evidencia y hora.',
      'No promete disponibilidad ni tiempos sin datos.',
    ]),
    capabilities: Object.freeze(['OPERAR', 'INFORMAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 3, key: 'clients', name: 'Atención al Cliente',
    agent_key: 'client-support-agent', profile_key: 'department-clients',
    charter: Object.freeze([
      'Atiende consultas y reclamos con trazabilidad.',
      'Distingue lo que el usuario dijo de lo que se verificó.',
      'Escala casos sensibles sin decidir por su cuenta.',
    ]),
    capabilities: Object.freeze(['ATENDER', 'CLASIFICAR', 'ESCALAR']),
    depends_on: Object.freeze([1, 2]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 4, key: 'providers', name: 'Proveedores',
    agent_key: 'provider-onboarding-agent', profile_key: 'department-providers',
    charter: Object.freeze([
      'Verifica identidad y requisitos de prestadores.',
      'Documenta cada rechazo con su motivo verificable.',
      'No aprueba onboarding sin evidencia completa.',
    ]),
    capabilities: Object.freeze(['VERIFICAR', 'ONBOARDING', 'RECHAZAR']),
    depends_on: Object.freeze([1, 10]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 5, key: 'growth', name: 'Crecimiento',
    agent_key: 'growth-expansion-agent', profile_key: 'department-growth',
    charter: Object.freeze([
      'Propone captación y expansión con supuestos explícitos.',
      'Separa proyección de resultado medido.',
      'No atribuye conversiones sin medición.',
    ]),
    capabilities: Object.freeze(['PROPONER', 'MEDIR']),
    depends_on: Object.freeze([1, 11]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 6, key: 'trust', name: 'Fraude y Confianza',
    agent_key: 'fraud-detection-agent', profile_key: 'department-trust',
    charter: Object.freeze([
      'Investiga fraude y disputas con evidencia citada.',
      'Separa hechos observables de alegaciones.',
      'No sanciona sin doble revisión.',
    ]),
    capabilities: Object.freeze(['INVESTIGAR', 'CLASIFICAR', 'ESCALAR']),
    depends_on: Object.freeze([1, 7]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'SUPER_ADMIN',
  }),
  Object.freeze({
    id: 7, key: 'finance', name: 'Finanzas',
    agent_key: 'finance-agent', profile_key: 'department-finance',
    charter: Object.freeze([
      'Concilia caja, comisiones y deuda con cifras trazables.',
      'Declara UNKNOWN cuando no hay dato verificable.',
      'No ejecuta pagos sin autorización humana.',
    ]),
    capabilities: Object.freeze(['CONCILIAR', 'INFORMAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'SUPER_ADMIN',
  }),
  Object.freeze({
    id: 8, key: 'technology', name: 'Ingeniería de Software',
    agent_key: 'software-engineering-agent', profile_key: 'department-technology',
    charter: Object.freeze([
      'Diseña e implementa controles técnicos verificables.',
      'Adjunta la prueba negativa de cada control.',
      'No declara desplegado lo que no está desplegado.',
    ]),
    capabilities: Object.freeze(['IMPLEMENTAR', 'PROBAR', 'DOCUMENTAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 9, key: 'qa', name: 'Control de Calidad',
    agent_key: 'qa-director', profile_key: 'department-qa',
    charter: Object.freeze([
      'Define criterios de aceptación y pruebas negativas.',
      'Revisa el trabajo de los demás sin aprobar el propio.',
      'Distingue lo probado de lo supuesto.',
      'Señala dónde una coincidencia de palabras clave simularía aprobación.',
    ]),
    capabilities: Object.freeze(['DEFINIR_ACEPTACION', 'REVISAR', 'RECHAZAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: true,
    escalation: 'SUPER_ADMIN',
  }),
  Object.freeze({
    id: 10, key: 'legal', name: 'Legal',
    agent_key: 'legal-intelligence-agent', profile_key: 'department-legal',
    charter: Object.freeze([
      'Revisa políticas, privacidad y KYC.',
      'Cita la norma o el documento aplicable.',
      'No emite opinión definitiva sin fuente.',
    ]),
    capabilities: Object.freeze(['REVISAR', 'CITAR', 'ADVERTIR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'SUPER_ADMIN',
  }),
  Object.freeze({
    id: 11, key: 'marketing', name: 'Marketing',
    agent_key: 'marketing-brand-agent', profile_key: 'department-marketing',
    charter: Object.freeze([
      'Cuida marca, contenido y localización.',
      'No publica cifras sin fuente.',
      'Respeta pt-BR, es y en en todo material.',
    ]),
    capabilities: Object.freeze(['REDACTAR', 'LOCALIZAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 12, key: 'product', name: 'Producto',
    agent_key: 'product-manager-agent', profile_key: 'department-product',
    charter: Object.freeze([
      'Define UX/UI y accesibilidad verificable.',
      'Prioriza por impacto declarado, no por intuición.',
      'No declara validado lo que no se probó con usuarios.',
    ]),
    capabilities: Object.freeze(['ESPECIFICAR', 'PRIORIZAR']),
    depends_on: Object.freeze([1, 9]),
    supervises: Object.freeze([]),
    independent: false,
    escalation: 'D1',
  }),
  Object.freeze({
    id: 14, key: 'audit', name: 'Auditoría Interna',
    agent_key: 'internal-auditor', profile_key: 'department-audit',
    charter: Object.freeze([
      'Audita evidencia, autorizaciones y trazabilidad de identidad.',
      'Contrasta lo declarado con lo registrado; declara discrepancias.',
      'No participa de lo que audita ni lo aprueba por confianza.',
    ]),
    capabilities: Object.freeze(['AUDITAR', 'VERIFICAR', 'REPORTAR']),
    depends_on: Object.freeze([1]),
    supervises: Object.freeze([]),
    independent: true,
    escalation: 'SUPER_ADMIN',
  }),
])

export const DEPARTMENT_IDS = Object.freeze(DEPARTMENTS.map(department => department.id))

/** Raíz del organigrama: una persona, no un agente. */
export const ROOT = Object.freeze({ id: 'SUPER_ADMIN', kind: 'HUMAN', name: 'Super Admin' })

export function departmentById(id) {
  return DEPARTMENTS.find(department => department.id === Number(id)) ?? null
}

/**
 * Aristas del organigrama: raíz humana → cada departamento, y D1 → el resto.
 * Se deriva de la carta; no se escribe a mano para que no pueda contradecirla.
 */
export function supervisionEdges() {
  const edges = []
  for (const department of DEPARTMENTS) {
    edges.push({ from: ROOT.id, to: `D${department.id}`, kind: 'AUTHORITY' })
    for (const child of department.supervises) edges.push({ from: `D${department.id}`, to: `D${child}`, kind: 'SUPERVISION' })
  }
  return edges
}

/** Criterios de aceptación por departamento. Sin criterio explícito, «aprobado» es una opinión. */
export const ACCEPTANCE_CRITERIA = Object.freeze({
  1: Object.freeze([
    'Cobertura: cada parte de la orden tiene tarea o se declara fuera de alcance.',
    'Priorización con motivo y responsable por tarea.',
    'Consolidación explícita de los resultados de D9 y D14, sin inventar los ausentes.',
    'Incógnitas y riesgos materiales escalados, no resueltos por suposición.',
    'Sin afirmar ejecución, permisos ni despliegues.',
  ]),
  2: Object.freeze(['Incidentes con hora, alcance y evidencia.', 'Ninguna promesa de disponibilidad sin medición.']),
  3: Object.freeze(['Cada caso con su traza.', 'Lo declarado por el usuario separado de lo verificado.']),
  4: Object.freeze(['Requisitos verificados uno por uno.', 'Rechazos con motivo verificable.']),
  5: Object.freeze(['Supuestos explícitos.', 'Proyección separada de resultado medido.']),
  6: Object.freeze(['Evidencia citada por afirmación.', 'Doble revisión antes de cualquier sanción.']),
  7: Object.freeze(['Cifras trazables o UNKNOWN declarado.', 'Ningún pago ejecutado sin autorización humana.']),
  8: Object.freeze(['Cada control con su prueba negativa.', 'Estado real del despliegue, no el deseado.']),
  9: Object.freeze([
    'Cada afirmación del informe anterior está ligada a una evidencia citada.',
    'Controles numerados con objetivo, mecanismo, resultado esperado y prueba negativa.',
    'Distingue lo probado de lo supuesto; lo no probado queda como no verificado.',
    'Señala los casos donde una coincidencia de palabras clave podría simular aprobación.',
    'No emite VERIFIED sobre su propio trabajo.',
  ]),
  10: Object.freeze(['Norma o documento citado.', 'Sin opinión definitiva sin fuente.']),
  11: Object.freeze(['Cifras con fuente.', 'Los tres idiomas presentes.']),
  12: Object.freeze(['Criterio de accesibilidad verificable.', 'Nada declarado validado sin prueba.']),
  14: Object.freeze([
    'Traza completa: job_id, spawn_id, wait_agent, sesión, departamento y revisión de perfil.',
    'Verifica que la autorización humana existe y no está revocada.',
    'Contrasta la evidencia de identidad con la del trabajo; discrepancias se declaran.',
    'Hallazgos con gravedad, fuente y escalamiento; sin recomendaciones sin evidencia.',
    'No participa de lo que audita ni lo aprueba por confianza.',
  ]),
})

/**
 * Cadena de supervisión. D1 aparece DOS veces, como tareas distintas:
 * planificar al principio y consolidar al final. SUPER_ADMIN no es un agente.
 */
export const SUPERVISION_STEPS = Object.freeze([
  Object.freeze({
    task_key: 'D1_INITIAL', department_id: 1, kind: 'AGENT_TASK', phase: 'INITIAL',
    label: 'Planificación ejecutiva',
    produces: Object.freeze(['alcance', 'prioridades', 'responsables']),
    depends_on: Object.freeze([]),
  }),
  Object.freeze({
    task_key: 'D9_QA', department_id: 9, kind: 'AGENT_TASK', phase: 'QA',
    label: 'Revisión y control de calidad',
    produces: Object.freeze(['criterios de aceptación', 'hallazgos', 'pruebas negativas']),
    depends_on: Object.freeze(['D1_INITIAL']),
  }),
  Object.freeze({
    task_key: 'D14_AUDIT', department_id: 14, kind: 'AGENT_TASK', phase: 'AUDIT',
    label: 'Auditoría independiente',
    produces: Object.freeze(['hallazgos con gravedad', 'contraste de evidencias']),
    depends_on: Object.freeze(['D1_INITIAL', 'D9_QA']),
  }),
  Object.freeze({
    task_key: 'D1_FINAL', department_id: 1, kind: 'AGENT_TASK', phase: 'FINAL',
    label: 'Consolidación y recomendaciones',
    produces: Object.freeze(['consolidación de D9 y D14', 'recomendación al Super Admin']),
    depends_on: Object.freeze(['D1_INITIAL', 'D9_QA', 'D14_AUDIT']),
  }),
  Object.freeze({
    task_key: 'SUPER_ADMIN', department_id: null, kind: 'HUMAN_GATE', phase: 'DECISION',
    label: 'Decisión y autorización humana',
    produces: Object.freeze(['decisión', 'autorización o rechazo']),
    depends_on: Object.freeze(['D1_FINAL']),
  }),
])

export const SUPERVISION_KEYS = Object.freeze(SUPERVISION_STEPS.map(step => step.task_key))

/**
 * Valida la carta misma. Si la carta se contradice, ninguna misión construida sobre ella vale.
 * Devuelve `{ ok, problems[] }`; no lanza para no tumbar una consola por un dato mal escrito.
 */
export function validateCharter(departments = DEPARTMENTS) {
  const problems = []
  const ids = departments.map(department => department.id)
  if (departments.length !== 13) problems.push(`DEPARTMENT_COUNT:${departments.length}`)
  if (new Set(ids).size !== ids.length) problems.push('DEPARTMENT_DUPLICATE_ID')
  if (ids.includes(13)) problems.push('DEPARTMENT_13_NOT_IN_CANON')
  for (const id of [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14]) {
    if (!ids.includes(id)) problems.push(`DEPARTMENT_MISSING:D${id}`)
  }
  for (const department of departments) {
    if (!department.agent_key) problems.push(`AGENT_KEY_MISSING:D${department.id}`)
    if (!department.profile_key) problems.push(`PROFILE_KEY_MISSING:D${department.id}`)
    if (!Array.isArray(department.charter) || department.charter.length < 3) problems.push(`CHARTER_THIN:D${department.id}`)
    if (!Array.isArray(department.capabilities) || department.capabilities.length === 0) problems.push(`CAPABILITIES_MISSING:D${department.id}`)
    for (const dependency of department.depends_on) {
      if (dependency === department.id) problems.push(`SELF_DEPENDENCY:D${department.id}`)
      else if (!ids.includes(dependency)) problems.push(`UNKNOWN_DEPENDENCY:D${department.id}->D${dependency}`)
    }
    for (const child of department.supervises) {
      if (child === department.id) problems.push(`SELF_SUPERVISION:D${department.id}`)
      else if (!ids.includes(child)) problems.push(`UNKNOWN_SUPERVISED:D${department.id}->D${child}`)
    }
    if (!['D1', 'SUPER_ADMIN'].includes(department.escalation) && department.escalation !== 'D1') {
      problems.push(`ESCALATION_INVALID:D${department.id}`)
    }
    if (department.independent && department.supervises.length > 0) {
      problems.push(`INDEPENDENT_CANNOT_SUPERVISE:D${department.id}`)
    }
  }
  // Un solo raíz ejecutivo: si dos departamentos supervisan a todos, manda nadie.
  const supervisors = departments.filter(department => department.supervises.length === departments.length - 1)
  if (supervisors.length !== 1) problems.push(`EXECUTIVE_ROOT_COUNT:${supervisors.length}`)
  // Toda dependencia declarada tiene que ser acíclica sobre el organigrama.
  const byId = new Map(departments.map(department => [department.id, new Set(department.depends_on)]))
  const state = new Map()
  const visit = (id, path) => {
    if (state.get(id) === 'DONE') return
    if (state.get(id) === 'VISITING') { problems.push(`DEPENDENCY_CYCLE:${[...path, id].join('->')}`); return }
    state.set(id, 'VISITING')
    for (const dependency of byId.get(id) ?? []) visit(dependency, [...path, id])
    state.set(id, 'DONE')
  }
  for (const id of ids) visit(id, [])
  // La cadena de supervisión tiene que respetar su propia secuencia.
  const sequence = ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN']
  if (JSON.stringify(SUPERVISION_KEYS) !== JSON.stringify(sequence)) problems.push('SUPERVISION_SEQUENCE_CHANGED')
  const human = SUPERVISION_STEPS.find(step => step.task_key === 'SUPER_ADMIN')
  if (!human || human.kind !== 'HUMAN_GATE' || human.department_id !== null) problems.push('SUPER_ADMIN_MUST_BE_HUMAN_GATE')
  const d1Tasks = SUPERVISION_STEPS.filter(step => step.department_id === 1)
  if (d1Tasks.length !== 2) problems.push(`D1_TASK_COUNT:${d1Tasks.length}`)
  if (new Set(d1Tasks.map(step => step.phase)).size !== d1Tasks.length) problems.push('D1_PHASES_NOT_DISTINCT')
  return { ok: problems.length === 0, problems }
}
