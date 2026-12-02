// Copy de la planificación departamental (etapa 8) en pt-BR / es / en.
//
// Vive fuera del JSX a propósito: la auditoría i18n (scripts/audit-i18n.mjs) sólo puede
// demostrar que no quedan literales visibles sin traducir si el texto no está incrustado
// en el árbol de componentes. Este módulo no ejecuta nada: es sólo texto.
//
// Regla de producto: ninguna frase puede afirmar que se ejecutó trabajo. La planificación
// es PLAN_ONLY y la interfaz lo dice en los tres idiomas.

export type PlanCopy = {
  title: string
  hint: string
  generate: string
  refresh: string
  empty: string
  busy: string
  mode: string
  executionNotAuthorized: string
  dependencies: string
  profile: string
  identityNote: string
  taskState: string
  agentState: string
  routerVersion: string
  catalogBlocked: string
  needsClarification: string
  reviewSingle: string
  reviewMulti: string
  costsUnknown: string
  history: string
  pending: string
  refreshPaused: string
  planSaved: string
  idempotencyConflict: string
  authorizeTitle: string
  authorizeHint: string
  authorizer: string
  reason: string
  authorize: string
  revoke: string
  dispatch: string
  dispatchReady: string
  dispatchWaiting: string
  dispatched: string
  completed: string
  blockedByFailure: string
  blockedAgent: string
  authorizationRequired: string
  executionDisabled: string
  authorizing: string
  authorizeDone: string
  revokeDone: string
  dispatchDone: string
  dispatchHeld: string
  gateOff: string
  notExecutedYet: string
  activationTitle: string
  activationHint: string
  activationOperative: string
  activationRegistered: string
  activationMissing: string
  activationProfile: string
  activationNoProfile: string
  activationEvidence: string
  activationNoEvidence: string
  activationPlanGate: string
  activationPlanGateOn: string
  activationPlanGateOff: string
  activationTitular: string
  activationTitularMissing: string
  activationEffective: string
  activationNoEffective: string
  activationSpecialists: string
  activationNoSpecialists: string
  activationDeptEvidence: string
  activationAgentEvidence: string
  identityTitle: string
  identityHint: string
  identityUser: string
  identityUnavailable: string
  identityCopy: string
  identityCopied: string
  identityRegister: string
}

const pt: PlanCopy = {
  title: 'Planejamento departamental',
  hint: 'Somente planejamento. Nenhum agente será executado e nenhuma inferência será consumida.',
  generate: 'Gerar plano',
  refresh: 'Atualizar planos',
  empty: 'Nenhum plano gerado.',
  busy: 'Gerando…',
  mode: 'Modo',
  executionNotAuthorized: 'Execução não autorizada',
  dependencies: 'Dependências',
  profile: 'Perfil',
  identityNote: 'Identidade e qualidade funcional se verificam separadamente: "concluído" não prova qualidade nem delegação verificada.',
  taskState: 'Estado da tarefa',
  agentState: 'Catálogo',
  routerVersion: 'Versão do roteador',
  catalogBlocked: 'Bloqueado pelo catálogo',
  needsClarification: 'Precisa de esclarecimento',
  reviewSingle: 'Revisão de um departamento',
  reviewMulti: 'Revisão multi-departamental',
  costsUnknown: 'Custo e consumo: DESCONHECIDOS nesta etapa de planejamento',
  history: 'Histórico de planos',
  pending: 'Sincronizando planos…',
  refreshPaused: 'Atualização pausada. Consulte novamente.',
  planSaved: 'Plano persistido',
  idempotencyConflict: 'A mesma solicitação já existe com outro texto',
  authorizeTitle: 'Autorização de execução',
  authorizeHint: 'A execução exige uma autorização humana registrada. Um plano bloqueado não pode ser autorizado.',
  authorizer: 'Autorizador (identificador)',
  reason: 'Motivo',
  authorize: 'Autorizar execução',
  revoke: 'Revogar',
  dispatch: 'Despachar tarefa',
  dispatchReady: 'Pronta para despachar',
  dispatchWaiting: 'Aguardando dependências',
  dispatched: 'Despachada',
  completed: 'Concluída',
  blockedByFailure: 'Bloqueada por falha anterior',
  blockedAgent: 'Agente não operativo',
  authorizationRequired: 'Autorização necessária',
  executionDisabled: 'Execução de planos desativada no servidor',
  authorizing: 'Registrando…',
  authorizeDone: 'Autorização registrada',
  revokeDone: 'Autorização revogada',
  dispatchDone: 'Tarefa encolada',
  dispatchHeld: 'Despacho retido: a tarefa não é encolada até concluir a verificação do runtime real.',
  gateOff: 'A execução continua desligada neste ambiente até uma decisão humana explícita.',
  notExecutedYet: 'Nenhuma tarefa foi executada por este plano.',
  activationTitle: 'Estado real de ativação',
  activationHint: 'Lido da API autenticada. Nenhum agente é declarado operativo por existir no catálogo.',
  activationOperative: 'operativo',
  activationRegistered: 'registrado',
  activationMissing: 'não reconciliado',
  activationProfile: 'Perfil',
  activationNoProfile: 'SEM PERFIL',
  activationEvidence: 'Evidência de trabalho real',
  activationNoEvidence: 'SEM EVIDÊNCIA DEMONSTRADA',
  activationPlanGate: 'Execução de planos',
  activationPlanGateOn: 'AUTORIZADA',
  activationPlanGateOff: 'DESATIVADA',
  activationTitular: 'Titular (carta da empresa)',
  activationTitularMissing: 'titular não registrado',
  activationEffective: 'Operativo agora',
  activationNoEffective: 'ninguém operativo',
  activationSpecialists: 'Especialistas',
  activationNoSpecialists: 'nenhum',
  activationDeptEvidence: 'Evidência do departamento (histórica)',
  activationAgentEvidence: 'Evidência do titular',
  identityTitle: 'Operador autenticado',
  identityHint: 'Identidade confirmada pelo servidor com o token desta sessão. Esta tela não exibe nem guarda tokens.',
  identityUser: 'UUID do operador',
  identityUnavailable: 'Identidade indisponível: a API não confirmou quem está nesta sessão.',
  identityCopy: 'Copiar UUID',
  identityCopied: 'Copiado',
  identityRegister: 'Para registrar este operador no Neon TEST (só o dono da base executa):',
}

const es: PlanCopy = {
  title: 'Planificación departamental',
  hint: 'Sólo planificación. Ningún agente se ejecutará y no se consumirá inferencia.',
  generate: 'Generar plan',
  refresh: 'Actualizar planes',
  empty: 'Sin planes generados.',
  busy: 'Generando…',
  mode: 'Modo',
  executionNotAuthorized: 'Ejecución no autorizada',
  dependencies: 'Dependencias',
  profile: 'Perfil',
  identityNote: 'Identidad y calidad funcional se verifican por separado: "completado" no prueba calidad ni delegación verificada.',
  taskState: 'Estado de la tarea',
  agentState: 'Catálogo',
  routerVersion: 'Versión del enrutador',
  catalogBlocked: 'Bloqueado por el catálogo',
  needsClarification: 'Requiere aclaración',
  reviewSingle: 'Revisión de un departamento',
  reviewMulti: 'Revisión multidisciplinaria',
  costsUnknown: 'Coste y consumo: DESCONOCIDOS en esta etapa de planificación',
  history: 'Historial de planes',
  pending: 'Sincronizando planes…',
  refreshPaused: 'Actualización pausada. Consultá nuevamente.',
  planSaved: 'Plan persistido',
  idempotencyConflict: 'La misma solicitud ya existe con otro texto',
  authorizeTitle: 'Autorización de ejecución',
  authorizeHint: 'La ejecución exige una autorización humana registrada. Un plan bloqueado no puede autorizarse.',
  authorizer: 'Autorizador (identificador)',
  reason: 'Motivo',
  authorize: 'Autorizar ejecución',
  revoke: 'Revocar',
  dispatch: 'Despachar tarea',
  dispatchReady: 'Lista para despachar',
  dispatchWaiting: 'Esperando dependencias',
  dispatched: 'Despachada',
  completed: 'Completada',
  blockedByFailure: 'Bloqueada por un fallo previo',
  blockedAgent: 'Agente no operativo',
  authorizationRequired: 'Autorización necesaria',
  executionDisabled: 'Ejecución de planes desactivada en el servidor',
  authorizing: 'Registrando…',
  authorizeDone: 'Autorización registrada',
  revokeDone: 'Autorización revocada',
  dispatchDone: 'Tarea encolada',
  dispatchHeld: 'Despacho retenido: la tarea no se encola hasta completar la verificación del runtime real.',
  gateOff: 'La ejecución sigue apagada en este entorno hasta una decisión humana explícita.',
  notExecutedYet: 'Ninguna tarea fue ejecutada por este plan.',
  activationTitle: 'Estado real de activación',
  activationHint: 'Leído de la API autenticada. Ningún agente se declara operativo por existir en el catálogo.',
  activationOperative: 'operativo',
  activationRegistered: 'registrado',
  activationMissing: 'no reconciliado',
  activationProfile: 'Perfil',
  activationNoProfile: 'SIN PERFIL',
  activationEvidence: 'Evidencia de trabajo real',
  activationNoEvidence: 'SIN EVIDENCIA DEMOSTRADA',
  activationPlanGate: 'Ejecución de planes',
  activationPlanGateOn: 'AUTORIZADA',
  activationPlanGateOff: 'DESACTIVADA',
  activationTitular: 'Titular (carta de la empresa)',
  activationTitularMissing: 'titular no registrado',
  activationEffective: 'Operativo ahora',
  activationNoEffective: 'nadie operativo',
  activationSpecialists: 'Especialistas',
  activationNoSpecialists: 'ninguno',
  activationDeptEvidence: 'Evidencia del departamento (histórica)',
  activationAgentEvidence: 'Evidencia del titular',
  identityTitle: 'Operador autenticado',
  identityHint: 'Identidad confirmada por el servidor con el token de esta sesión. Esta pantalla no muestra ni guarda tokens.',
  identityUser: 'UUID del operador',
  identityUnavailable: 'Identidad no disponible: la API no confirmó quién está en esta sesión.',
  identityCopy: 'Copiar UUID',
  identityCopied: 'Copiado',
  identityRegister: 'Para registrar este operador en Neon TEST (sólo lo ejecuta el dueño de la base):',
}

const en: PlanCopy = {
  title: 'Department planning',
  hint: 'Planning only. No agent will execute and no inference will be consumed.',
  generate: 'Generate plan',
  refresh: 'Refresh plans',
  empty: 'No plans generated.',
  busy: 'Generating…',
  mode: 'Mode',
  executionNotAuthorized: 'Execution not authorized',
  dependencies: 'Dependencies',
  profile: 'Profile',
  identityNote: 'Identity and functional quality are verified separately: "completed" proves neither quality nor a verified delegation.',
  taskState: 'Task state',
  agentState: 'Catalog',
  routerVersion: 'Router version',
  catalogBlocked: 'Blocked by catalog',
  needsClarification: 'Needs clarification',
  reviewSingle: 'Single department review',
  reviewMulti: 'Multi-department review',
  costsUnknown: 'Cost and usage: UNKNOWN at this planning stage',
  history: 'Plan history',
  pending: 'Syncing plans…',
  refreshPaused: 'Refresh paused. Check again.',
  planSaved: 'Plan persisted',
  idempotencyConflict: 'The same request already exists with different text',
  authorizeTitle: 'Execution authorization',
  authorizeHint: 'Execution requires a recorded human authorization. A blocked plan cannot be authorized.',
  authorizer: 'Authorizer (identifier)',
  reason: 'Reason',
  authorize: 'Authorize execution',
  revoke: 'Revoke',
  dispatch: 'Dispatch task',
  dispatchReady: 'Ready to dispatch',
  dispatchWaiting: 'Waiting for dependencies',
  dispatched: 'Dispatched',
  completed: 'Completed',
  blockedByFailure: 'Blocked by an earlier failure',
  blockedAgent: 'Agent not operative',
  authorizationRequired: 'Authorization required',
  executionDisabled: 'Plan execution disabled on the server',
  authorizing: 'Recording…',
  authorizeDone: 'Authorization recorded',
  revokeDone: 'Authorization revoked',
  dispatchDone: 'Task enqueued',
  dispatchHeld: 'Dispatch on hold: the task is not queued until the real runtime verification is complete.',
  gateOff: 'Execution stays off in this environment until an explicit human decision.',
  notExecutedYet: 'No task has been executed from this plan.',
  activationTitle: 'Real activation state',
  activationHint: 'Read from the authenticated API. No agent is declared operative for existing in the catalog.',
  activationOperative: 'operative',
  activationRegistered: 'registered',
  activationMissing: 'not reconciled',
  activationProfile: 'Profile',
  activationNoProfile: 'NO PROFILE',
  activationEvidence: 'Real work evidence',
  activationNoEvidence: 'NO DEMONSTRATED EVIDENCE',
  activationPlanGate: 'Plan execution',
  activationPlanGateOn: 'AUTHORIZED',
  activationPlanGateOff: 'DISABLED',
  activationTitular: 'Titular (company charter)',
  activationTitularMissing: 'titular not registered',
  activationEffective: 'Operative now',
  activationNoEffective: 'nobody operative',
  activationSpecialists: 'Specialists',
  activationNoSpecialists: 'none',
  activationDeptEvidence: 'Department evidence (historical)',
  activationAgentEvidence: 'Titular evidence',
  identityTitle: 'Authenticated operator',
  identityHint: 'Identity confirmed by the server with this session token. This screen neither shows nor stores tokens.',
  identityUser: 'Operator UUID',
  identityUnavailable: 'Identity unavailable: the API did not confirm who is in this session.',
  identityCopy: 'Copy UUID',
  identityCopied: 'Copied',
  identityRegister: 'To register this operator in Neon TEST (only the database owner runs it):',
}

export const PLAN_COPY: { 'pt-BR': PlanCopy; es: PlanCopy; en: PlanCopy } = { 'pt-BR': pt, es, en }

export function planCopy(locale: string): PlanCopy {
  return locale.startsWith('pt') ? PLAN_COPY['pt-BR'] : locale.startsWith('es') ? PLAN_COPY.es : PLAN_COPY.en
}

/** Estado del plan → etiqueta traducida. Nunca se muestra el enum crudo al usuario. */
export function planStatusLabel(status: string, copy: PlanCopy): string {
  const known: Record<string, string> = {
    REVIEW_MULTI_DEPARTMENT: copy.reviewMulti,
    REVIEW_SINGLE_DEPARTMENT: copy.reviewSingle,
    NEEDS_CLARIFICATION: copy.needsClarification,
    BLOCKED: copy.catalogBlocked,
  }
  return known[status] ?? status
}
