// UGO Hive · etapa 15, paso 5 · puente entre la captura nativa y el veredicto que usa el sistema.
//
// `stage15-native-capture.mjs` sabe leer prueba nativa; `company-identity-binding.mjs` sabe cuándo
// se puede declarar VERIFIED. Este módulo es el único lugar donde se juntan, para que el worker, el
// Judge y la consola no tengan cada uno su interpretación.
//
// Regla: la identidad nativa SÓLO se propaga cuando la captura trae procedencia del transporte. Si
// el proveedor no devolvió eventos, o los devolvió sin procedencia, se devuelve
// `identity_source: null` y los motivos — nunca un perfil deducido del prompt.

import { captureNativeIdentity } from '../runtime/stage15-native-capture.mjs'

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Eventos de transporte de una respuesta de proveedor, en las formas que realmente aparecen:
 * `events`, `transport.events`, `tool_calls`/`toolCalls`, `harness.events`, `metadata.events`.
 * Se devuelve el primer arreglo no vacío; si no hay, arreglo vacío.
 */
export function transportEvents(source) {
  if (!isObject(source)) return []
  const containers = [source, source.transport, source.harness, source.metadata, source.meta, source.result]
  for (const container of containers) {
    if (!isObject(container)) continue
    for (const key of ['events', 'tool_calls', 'toolCalls', 'trace']) {
      const value = container[key]
      if (Array.isArray(value) && value.length) return value
    }
  }
  return []
}

/**
 * Traduce el resultado del proveedor a evidencia utilizable por el Judge y la base.
 *
 * @returns {{identity_source: string|null, correlation: string, profile: object|null, problems: string[], evidence: object}}
 */
export function bindNativeIdentity({ job = null, task = null, authorization = null, source = null, profiles = [] } = {}) {
  const events = transportEvents(source)
  if (!events.length) {
    return {
      identity_source: null,
      correlation: 'NOT_EVIDENCED',
      profile: null,
      problems: ['TRANSPORT_EVENTS_MISSING'],
      evidence: { version: 'company-native-identity-v1', events: 0 },
    }
  }
  const capture = captureNativeIdentity({ events, job, task, authorization, profiles })
  return {
    identity_source: capture.identity_source,
    correlation: capture.correlation,
    profile: capture.profile,
    problems: capture.problems,
    evidence: {
      version: 'company-native-identity-v1',
      events: events.length,
      capture_version: capture.version,
      calls: capture.trace.map(item => ({
        tool: item.tool,
        call_id: item.call_id,
        completed: item.completed,
        timed_out: item.timed_out,
        provenance: item.provenance?.source ?? null,
        profile_key: item.profile?.key ?? null,
        profile_revision: item.profile?.revision ?? null,
      })),
    },
  }
}

/**
 * Campos que se anexan al resultado del trabajo. Sólo se escribe lo que la captura probó: con
 * `identity_source: null` no hay `profile`, y el veredicto de la base no puede dar VERIFIED.
 */
export function identityCapturePayload(binding) {
  return {
    identity_source: binding?.identity_source ?? null,
    identity_correlation: binding?.correlation ?? 'NOT_EVIDENCED',
    identity_profile: binding?.profile ?? null,
    identity_problems: binding?.problems ?? [],
  }
}
