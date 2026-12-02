// Textos de la pestaña «Empresa» · pt-BR / es / en.
//
// Fuera del JSX por la misma razón que el resto de la consola: la auditoría i18n sólo puede
// demostrar que no quedan literales visibles sin traducir si el texto no está incrustado en el
// componente. Regla de producto: ninguna frase puede afirmar que se ejecutó trabajo.

export type CompanyCopy = {
  tab: string
  title: string
  hint: string
  orgTitle: string
  orgHint: string
  rootLabel: string
  departmentsTitle: string
  stateOperative: string
  stateRegistered: string
  stateMissing: string
  stateUnknown: string
  stateSource: string
  sourceSnapshot: string
  sourceNoData: string
  profileLabel: string
  noProfile: string
  evidenceLabel: string
  noEvidence: string
  independent: string
  chainTitle: string
  chainHint: string
  stepAgent: string
  stepHuman: string
  awaitingHuman: string
  blockingTitle: string
  blockingNone: string
  authorizationsTitle: string
  authorizationsNone: string
  costsTitle: string
  costsUnknown: string
  costsPartial: string
  costsKnown: string
  gateTitle: string
  gateOn: string
  gateOff: string
  counts: string
  summary: string
  // Etapa 12 · misiones persistidas
  missionsTitle: string
  missionsHint: string
  missionsLoading: string
  missionsNone: string
  missionsUnavailable: string
  missionsRefresh: string
  missionsCount: string
  missionExecutionGate: string
  missionFinalGate: string
  missionGranted: string
  missionRevoked: string
  missionNotGranted: string
  missionFinalPending: string
  missionFinalApproved: string
  missionFinalRejected: string
  missionTasks: string
  missionFindings: string
  missionRotations: string
  missionRecovery: string
  missionEvidence: string
  missionBlockers: string
  missionNoBlockers: string
  missionCensus: string
  missionCensusUnknown: string
  mutationsHeld: string
  effectiveLabel: string
  noEffective: string
  titularEvidenceLabel: string
  missionPhase: string
  missionPhaseNames: Record<string, string>
  missionTaskAuth: string
  missionTaskAuthShort: string
  missionTaskEvidenceShort: string
  missionAuthGranted: string
  missionAuthConsumed: string
  missionAuthRevoked: string
  missionAuthModes: Record<string, string>
  missionEvidenceStates: Record<string, string>
  missionRotatable: string
}

const pt: CompanyCopy = {
  tab: 'Empresa',
  title: 'Empresa UGO · visão de conjunto',
  hint: 'Treze departamentos, uma cadeia de supervisão e um estado real por agente. O que não está medido aparece como UNKNOWN.',
  orgTitle: 'Organograma',
  orgHint: 'A raiz é uma pessoa (Super Admin). D1 supervisiona os demais; QA e Auditoria são independentes e não supervisionam ninguém.',
  rootLabel: 'Super Admin (humano)',
  departmentsTitle: 'Departamentos',
  stateOperative: 'operativo',
  stateRegistered: 'registado',
  stateMissing: 'ausente',
  stateUnknown: 'UNKNOWN',
  stateSource: 'origem do estado',
  sourceSnapshot: 'censo real (snapshot)',
  sourceNoData: 'sem dados',
  profileLabel: 'perfil',
  noProfile: 'sem perfil',
  evidenceLabel: 'trabalho real',
  noEvidence: 'sem evidência',
  independent: 'independente',
  chainTitle: 'Cadeia de supervisão',
  chainHint: 'D1 planifica, D9 revê, D14 audita, D1 consolida e o Super Admin decide. Preparada, nunca executada por esta consola.',
  stepAgent: 'tarefa de agente',
  stepHuman: 'decisão humana',
  awaitingHuman: 'aguarda decisão humana',
  blockingTitle: 'Bloqueios',
  blockingNone: 'Nenhum bloqueio declarado.',
  authorizationsTitle: 'Autorizações pendentes',
  authorizationsNone: 'Nenhuma autorização pendente.',
  costsTitle: 'Custo e consumo',
  costsUnknown: 'UNKNOWN · sem fonte verificável',
  costsPartial: 'PARCIAL · limite declarado, consumo não medido',
  costsKnown: 'medido',
  gateTitle: 'Despacho de planos',
  gateOn: 'autorizado',
  gateOff: 'retido',
  counts: 'departamentos · operativos · com evidência',
  summary: 'A consola lê o estado; não ativa agentes nem autoriza execução.',
  missionsTitle: 'Missões persistidas (Neon TEST)',
  missionsHint: 'Lidas da base com o seu token. Autorização prévia de execução e decisão humana final são duas colunas distintas e nunca se deduzem uma da outra.',
  missionsLoading: 'Consultando missões persistidas…',
  missionsNone: 'Nenhuma missão persistida para este Super Admin.',
  missionsUnavailable: 'Missões não disponíveis: a API respondeu com erro e nada é preenchido por estimativa.',
  missionsRefresh: 'Atualizar missões',
  missionsCount: 'missões',
  missionExecutionGate: 'autorização de execução',
  missionFinalGate: 'decisão humana final',
  missionGranted: 'concedida',
  missionRevoked: 'revogada',
  missionNotGranted: 'não concedida',
  missionFinalPending: 'pendente',
  missionFinalApproved: 'aprovada',
  missionFinalRejected: 'rejeitada',
  missionTasks: 'tarefas',
  missionFindings: 'achados abertos',
  missionRotations: 'rotações registadas',
  missionRecovery: 'eventos de recuperação',
  missionEvidence: 'evidência',
  missionBlockers: 'bloqueios',
  missionNoBlockers: 'sem bloqueios declarados',
  missionCensus: 'agentes operativos',
  missionCensusUnknown: 'censo desconhecido',
  mutationsHeld: 'autorizar, registrar evidência e decidir seguem reservados ao dono da base (a consola só lê) até validar a identidade do Super Admin',
  effectiveLabel: 'Operativo agora',
  noEffective: 'ninguém operativo',
  titularEvidenceLabel: 'Evidência do titular',
  missionPhase: 'fase',
  missionPhaseNames: {
    PREPARED: 'preparada (aguardando autorização humana)',
    PARTIALLY_AUTHORIZED: 'autorização parcial por tarefa',
    IN_PROGRESS: 'em execução',
    RECOVERING: 'em recuperação',
    AWAITING_FINAL_DECISION: 'aguardando decisão humana final',
    APPROVED: 'aprovada pela pessoa',
    REJECTED: 'rejeitada pela pessoa',
    REVOKED: 'autorizações revogadas',
    BLOCKED: 'bloqueada por impedimento real',
    INVALID: 'plano inválido',
    UNKNOWN: 'desconhecida (a API não informou a fase)',
  },
  missionTaskAuth: 'autorizações por tarefa',
  missionTaskAuthShort: 'autorização',
  missionTaskEvidenceShort: 'evidência',
  missionAuthGranted: 'concedidas',
  missionAuthConsumed: 'consumidas',
  missionAuthRevoked: 'revogadas',
  missionAuthModes: {
    GRANTED: 'concedida e pendente de execução',
    CONSUMED: 'consumida em um despacho',
    REVOKED: 'revogada',
    NONE: 'sem autorização',
    UNKNOWN: 'desconhecida',
  },
  missionEvidenceStates: {
    VERIFIED: 'verificada',
    REJECTED: 'rejeitada',
    NO_EVIDENCE: 'sem evidência',
    UNKNOWN: 'desconhecida',
  },
  missionRotatable: 'requer rotação do cargo operativo',
}

const es: CompanyCopy = {
  tab: 'Empresa',
  title: 'Empresa UGO · visión de conjunto',
  hint: 'Trece departamentos, una cadena de supervisión y un estado real por agente. Lo que no está medido aparece como UNKNOWN.',
  orgTitle: 'Organigrama',
  orgHint: 'La raíz es una persona (Super Admin). D1 supervisa al resto; QA y Auditoría son independientes y no supervisan a nadie.',
  rootLabel: 'Super Admin (humano)',
  departmentsTitle: 'Departamentos',
  stateOperative: 'operativo',
  stateRegistered: 'registrado',
  stateMissing: 'ausente',
  stateUnknown: 'UNKNOWN',
  stateSource: 'origen del estado',
  sourceSnapshot: 'censo real (snapshot)',
  sourceNoData: 'sin datos',
  profileLabel: 'perfil',
  noProfile: 'sin perfil',
  evidenceLabel: 'trabajo real',
  noEvidence: 'sin evidencia',
  independent: 'independiente',
  chainTitle: 'Cadena de supervisión',
  chainHint: 'D1 planifica, D9 revisa, D14 audita, D1 consolida y el Super Admin decide. Preparada, nunca ejecutada por esta consola.',
  stepAgent: 'tarea de agente',
  stepHuman: 'decisión humana',
  awaitingHuman: 'espera decisión humana',
  blockingTitle: 'Bloqueos',
  blockingNone: 'Ningún bloqueo declarado.',
  authorizationsTitle: 'Autorizaciones pendientes',
  authorizationsNone: 'Ninguna autorización pendiente.',
  costsTitle: 'Coste y consumo',
  costsUnknown: 'UNKNOWN · sin fuente verificable',
  costsPartial: 'PARCIAL · límite declarado, consumo no medido',
  costsKnown: 'medido',
  gateTitle: 'Despacho de planes',
  gateOn: 'autorizado',
  gateOff: 'retenido',
  counts: 'departamentos · operativos · con evidencia',
  summary: 'La consola lee el estado; no activa agentes ni autoriza ejecución.',
  missionsTitle: 'Misiones persistidas (Neon TEST)',
  missionsHint: 'Leídas de la base con su token. La autorización previa de ejecución y la decisión humana final son dos columnas distintas y ninguna se deduce de la otra.',
  missionsLoading: 'Consultando misiones persistidas…',
  missionsNone: 'Ninguna misión persistida para este Super Admin.',
  missionsUnavailable: 'Misiones no disponibles: la API respondió con error y no se rellena nada por estimación.',
  missionsRefresh: 'Actualizar misiones',
  missionsCount: 'misiones',
  missionExecutionGate: 'autorización de ejecución',
  missionFinalGate: 'decisión humana final',
  missionGranted: 'concedida',
  missionRevoked: 'revocada',
  missionNotGranted: 'no concedida',
  missionFinalPending: 'pendiente',
  missionFinalApproved: 'aprobada',
  missionFinalRejected: 'rechazada',
  missionTasks: 'tareas',
  missionFindings: 'hallazgos abiertos',
  missionRotations: 'rotaciones registradas',
  missionRecovery: 'eventos de recuperación',
  missionEvidence: 'evidencia',
  missionBlockers: 'bloqueos',
  missionNoBlockers: 'sin bloqueos declarados',
  missionCensus: 'agentes operativos',
  missionCensusUnknown: 'censo desconocido',
  mutationsHeld: 'autorizar, registrar evidencia y decidir siguen reservados al dueño de la base (la consola sólo lee) hasta validar la identidad del Super Admin',
  effectiveLabel: 'Operativo ahora',
  noEffective: 'nadie operativo',
  titularEvidenceLabel: 'Evidencia del titular',
  missionPhase: 'fase',
  missionPhaseNames: {
    PREPARED: 'preparada (esperando autorización humana)',
    PARTIALLY_AUTHORIZED: 'autorización parcial por tarea',
    IN_PROGRESS: 'en ejecución',
    RECOVERING: 'en recuperación',
    AWAITING_FINAL_DECISION: 'esperando decisión humana final',
    APPROVED: 'aprobada por la persona',
    REJECTED: 'rechazada por la persona',
    REVOKED: 'autorizaciones revocadas',
    BLOCKED: 'bloqueada por un impedimento real',
    INVALID: 'plan inválido',
    UNKNOWN: 'desconocida (la API no informó la fase)',
  },
  missionTaskAuth: 'autorizaciones por tarea',
  missionTaskAuthShort: 'autorización',
  missionTaskEvidenceShort: 'evidencia',
  missionAuthGranted: 'concedidas',
  missionAuthConsumed: 'consumidas',
  missionAuthRevoked: 'revocadas',
  missionAuthModes: {
    GRANTED: 'concedida y pendiente de ejecución',
    CONSUMED: 'consumida en un despacho',
    REVOKED: 'revocada',
    NONE: 'sin autorización',
    UNKNOWN: 'desconocida',
  },
  missionEvidenceStates: {
    VERIFIED: 'verificada',
    REJECTED: 'rechazada',
    NO_EVIDENCE: 'sin evidencia',
    UNKNOWN: 'desconocida',
  },
  missionRotatable: 'requiere rotación del puesto operativo',
}

const en: CompanyCopy = {
  tab: 'Company',
  title: 'UGO company · at a glance',
  hint: 'Thirteen departments, one supervision chain and a real state per agent. Anything not measured shows as UNKNOWN.',
  orgTitle: 'Org chart',
  orgHint: 'The root is a person (Super Admin). D1 supervises the rest; QA and Audit are independent and supervise nobody.',
  rootLabel: 'Super Admin (human)',
  departmentsTitle: 'Departments',
  stateOperative: 'operative',
  stateRegistered: 'registered',
  stateMissing: 'missing',
  stateUnknown: 'UNKNOWN',
  stateSource: 'state source',
  sourceSnapshot: 'real census (snapshot)',
  sourceNoData: 'no data',
  profileLabel: 'profile',
  noProfile: 'no profile',
  evidenceLabel: 'real work',
  noEvidence: 'no evidence',
  independent: 'independent',
  chainTitle: 'Supervision chain',
  chainHint: 'D1 plans, D9 reviews, D14 audits, D1 consolidates and the Super Admin decides. Prepared, never executed by this console.',
  stepAgent: 'agent task',
  stepHuman: 'human decision',
  awaitingHuman: 'awaiting human decision',
  blockingTitle: 'Blockers',
  blockingNone: 'No declared blockers.',
  authorizationsTitle: 'Pending authorizations',
  authorizationsNone: 'No pending authorizations.',
  costsTitle: 'Cost and usage',
  costsUnknown: 'UNKNOWN · no verifiable source',
  costsPartial: 'PARTIAL · limit declared, usage not measured',
  costsKnown: 'measured',
  gateTitle: 'Plan dispatch',
  gateOn: 'authorized',
  gateOff: 'held',
  counts: 'departments · operative · with evidence',
  summary: 'The console reads state; it does not activate agents or authorize execution.',
  missionsTitle: 'Persisted missions (Neon TEST)',
  missionsHint: 'Read from the database with your token. Prior execution authorization and the final human decision are two separate columns; neither is derived from the other.',
  missionsLoading: 'Reading persisted missions…',
  missionsNone: 'No persisted mission for this Super Admin.',
  missionsUnavailable: 'Missions unavailable: the API returned an error and nothing is filled in by estimation.',
  missionsRefresh: 'Refresh missions',
  missionsCount: 'missions',
  missionExecutionGate: 'execution authorization',
  missionFinalGate: 'final human decision',
  missionGranted: 'granted',
  missionRevoked: 'revoked',
  missionNotGranted: 'not granted',
  missionFinalPending: 'pending',
  missionFinalApproved: 'approved',
  missionFinalRejected: 'rejected',
  missionTasks: 'tasks',
  missionFindings: 'open findings',
  missionRotations: 'recorded rotations',
  missionRecovery: 'recovery events',
  missionEvidence: 'evidence',
  missionBlockers: 'blockers',
  missionNoBlockers: 'no declared blockers',
  missionCensus: 'operative agents',
  missionCensusUnknown: 'census unknown',
  mutationsHeld: 'authorizing, recording evidence and deciding stay reserved to the database owner (the console only reads) until the Super Admin identity is validated',
  effectiveLabel: 'Operative now',
  noEffective: 'nobody operative',
  titularEvidenceLabel: 'Titular evidence',
  missionPhase: 'phase',
  missionPhaseNames: {
    PREPARED: 'prepared (awaiting human authorization)',
    PARTIALLY_AUTHORIZED: 'partially authorized, task by task',
    IN_PROGRESS: 'in progress',
    RECOVERING: 'recovering',
    AWAITING_FINAL_DECISION: 'awaiting the final human decision',
    APPROVED: 'approved by a person',
    REJECTED: 'rejected by a person',
    REVOKED: 'authorizations revoked',
    BLOCKED: 'blocked by a real impediment',
    INVALID: 'invalid plan',
    UNKNOWN: 'unknown (the API did not report a phase)',
  },
  missionTaskAuth: 'per-task authorizations',
  missionTaskAuthShort: 'authorization',
  missionTaskEvidenceShort: 'evidence',
  missionAuthGranted: 'granted',
  missionAuthConsumed: 'consumed',
  missionAuthRevoked: 'revoked',
  missionAuthModes: {
    GRANTED: 'granted, awaiting dispatch',
    CONSUMED: 'consumed by a dispatch',
    REVOKED: 'revoked',
    NONE: 'no authorization',
    UNKNOWN: 'unknown',
  },
  missionEvidenceStates: {
    VERIFIED: 'verified',
    REJECTED: 'rejected',
    NO_EVIDENCE: 'no evidence',
    UNKNOWN: 'unknown',
  },
  missionRotatable: 'requires a rotation of the operative slot',
}

export const COMPANY_COPY: { 'pt-BR': CompanyCopy; es: CompanyCopy; en: CompanyCopy } = { 'pt-BR': pt, es, en }

export function companyCopy(locale: string): CompanyCopy {
  return locale.startsWith('pt') ? COMPANY_COPY['pt-BR'] : locale.startsWith('es') ? COMPANY_COPY.es : COMPANY_COPY.en
}
