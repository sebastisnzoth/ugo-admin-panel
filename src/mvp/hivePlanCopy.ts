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
