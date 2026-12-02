// Copy de la conversación y de las evaluaciones (Judge) en pt-BR / es / en.
//
// Separado del JSX por las mismas razones que `hivePlanCopy`: la auditoría i18n exige que
// ningún literal visible quede incrustado, y aquí además hay una regla de honestidad: una
// evaluación ausente se muestra como NOT_EVALUATED/desconocida, nunca como éxito.

export type ChatCopy = {
  orderState: string
  functionalQuality: string
  judge: string
  profile: string
  reviewReasons: string
  contextSources: string
  specialistTokens: string
  contextVersion: string
  delegationVerified: string
  qaControls: string
  independentRequired: string
  leadTokens: string
  cache: string
  totalCost: string
  unknown: string
  independentReassessment: string
  subsequentVerdict: string
  originalPreserved: string
  notEvaluated: string
  verified: string
  incorrect: string
  incomplete: string
  reviewRequired: string
  blocked: string
  reason: string
  noResponseYet: string
  executionEvidence: string
  costKnown: string
  transportCompleted: string
  transportTimedOut: string
  showHistory: string
  hideHistory: string
  jobFailed: string
  jobCancelled: string
  jobRunning: string
  specialistIdentityPending: string
}

const pt: ChatCopy = {
  orderState: 'Estado',
  functionalQuality: 'Qualidade funcional',
  judge: 'Avaliador',
  profile: 'Perfil',
  reviewReasons: 'Motivos da avaliação',
  contextSources: 'Fontes de contexto',
  specialistTokens: 'Tokens do especialista',
  contextVersion: 'Versão do contexto',
  delegationVerified: 'Delegação verificada',
  qaControls: 'Controles QA',
  independentRequired: 'Revisão independente necessária',
  leadTokens: 'Tokens do líder',
  cache: 'Cache',
  totalCost: 'Custo total',
  unknown: 'Desconhecido',
  independentReassessment: 'Reavaliação independente',
  subsequentVerdict: 'Veredito posterior',
  originalPreserved: 'Resultado original preservado',
  notEvaluated: 'NÃO AVALIADO',
  verified: 'VERIFICADO',
  incorrect: 'INCORRETO',
  incomplete: 'INCOMPLETO',
  reviewRequired: 'REVISÃO NECESSÁRIA',
  blocked: 'BLOQUEADO',
  reason: 'Motivo',
  noResponseYet: 'Ainda sem resposta do agente.',
  executionEvidence: 'Evidência de execução',
  costKnown: 'Custo conhecido',
  transportCompleted: "Concluído",
  transportTimedOut: "tempo esgotado",
  showHistory: "Mostrar histórico",
  hideHistory: "Ocultar histórico",
  jobFailed: "Falhou",
  jobCancelled: "Cancelada",
  jobRunning: "Em execução",
  specialistIdentityPending: "Identidade do especialista: revisão necessária",
}

const es: ChatCopy = {
  orderState: 'Estado',
  functionalQuality: 'Calidad funcional',
  judge: 'Evaluador',
  profile: 'Perfil',
  reviewReasons: 'Motivos de evaluación',
  contextSources: 'Fuentes de contexto',
  specialistTokens: 'Tokens del especialista',
  contextVersion: 'Versión del contexto',
  delegationVerified: 'Delegación verificada',
  qaControls: 'Controles QA',
  independentRequired: 'Revisión independiente necesaria',
  leadTokens: 'Tokens del líder',
  cache: 'Caché',
  totalCost: 'Coste total',
  unknown: 'Desconocido',
  independentReassessment: 'Reevaluación independiente',
  subsequentVerdict: 'Veredicto posterior',
  originalPreserved: 'Resultado original preservado',
  notEvaluated: 'NO EVALUADO',
  verified: 'VERIFICADO',
  incorrect: 'INCORRECTO',
  incomplete: 'INCOMPLETO',
  reviewRequired: 'REVISIÓN NECESARIA',
  blocked: 'BLOQUEADO',
  reason: 'Motivo',
  noResponseYet: 'Todavía sin respuesta del agente.',
  executionEvidence: 'Evidencia de ejecución',
  costKnown: 'Coste conocido',
  transportCompleted: "Completado",
  transportTimedOut: "tiempo agotado",
  showHistory: "Mostrar historial",
  hideHistory: "Ocultar historial",
  jobFailed: "Fallida",
  jobCancelled: "Cancelada",
  jobRunning: "En ejecución",
  specialistIdentityPending: "Identidad del especialista: revisión necesaria",
}

const en: ChatCopy = {
  orderState: 'State',
  functionalQuality: 'Functional quality',
  judge: 'Judge',
  profile: 'Profile',
  reviewReasons: 'Review reasons',
  contextSources: 'Context sources',
  specialistTokens: 'Specialist tokens',
  contextVersion: 'Context version',
  delegationVerified: 'Delegation verified',
  qaControls: 'QA controls',
  independentRequired: 'Independent review required',
  leadTokens: 'Lead tokens',
  cache: 'Cache',
  totalCost: 'Total cost',
  unknown: 'Unknown',
  independentReassessment: 'Independent reassessment',
  subsequentVerdict: 'Subsequent verdict',
  originalPreserved: 'Original result preserved',
  notEvaluated: 'NOT EVALUATED',
  verified: 'VERIFIED',
  incorrect: 'INCORRECT',
  incomplete: 'INCOMPLETE',
  reviewRequired: 'REVIEW REQUIRED',
  blocked: 'BLOCKED',
  reason: 'Reason',
  noResponseYet: 'No agent response yet.',
  executionEvidence: 'Execution evidence',
  costKnown: 'Known cost',
  transportCompleted: "Completed",
  transportTimedOut: "timed out",
  showHistory: "Show history",
  hideHistory: "Hide history",
  jobFailed: "Failed",
  jobCancelled: "Cancelled",
  jobRunning: "Running",
  specialistIdentityPending: "Specialist identity: review required",
}

export const CHAT_COPY: { 'pt-BR': ChatCopy; es: ChatCopy; en: ChatCopy } = { 'pt-BR': pt, es, en }

export function chatCopy(locale: string): ChatCopy {
  return locale.startsWith('pt') ? CHAT_COPY['pt-BR'] : locale.startsWith('es') ? CHAT_COPY.es : CHAT_COPY.en
}

/** Estados de Judge 2.0, sin inventar un séptimo estado. */
export type JudgeStatus = 'VERIFIED' | 'INCORRECT' | 'INCOMPLETE' | 'REVIEW_REQUIRED' | 'BLOCKED' | 'NOT_EVALUATED'

export function judgeStatusLabel(status: string | null | undefined, copy: ChatCopy): string {
  switch (status) {
    case 'VERIFIED': return copy.verified
    case 'INCORRECT': return copy.incorrect
    case 'INCOMPLETE': return copy.incomplete
    case 'REVIEW_REQUIRED': return copy.reviewRequired
    case 'BLOCKED': return copy.blocked
    default: return copy.notEvaluated
  }
}

/** Severidad accesible (no depende del color): clase CSS estable por estado. */
export function judgeSeverity(status: string | null | undefined): 'ok' | 'warn' | 'bad' | 'neutral' {
  if (status === 'VERIFIED') return 'ok'
  if (status === 'INCORRECT') return 'bad'
  if (status === 'INCOMPLETE' || status === 'REVIEW_REQUIRED' || status === 'BLOCKED') return 'warn'
  return 'neutral'
}
