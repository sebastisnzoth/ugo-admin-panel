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
}

export const COMPANY_COPY: { 'pt-BR': CompanyCopy; es: CompanyCopy; en: CompanyCopy } = { 'pt-BR': pt, es, en }

export function companyCopy(locale: string): CompanyCopy {
  return locale.startsWith('pt') ? COMPANY_COPY['pt-BR'] : locale.startsWith('es') ? COMPANY_COPY.es : COMPANY_COPY.en
}
