import { UGO_SUPABASE_PUBLISHABLE_KEY, UGO_SUPABASE_URL } from './supabaseProject'

export type OAuthGrantClient = {
  id: string
  name: string
  uri: string | null
  logo_uri: string | null
}

export type OAuthGrant = {
  client: OAuthGrantClient
  scopes: string[]
  granted_at: string | null
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STANDARD_SCOPES = new Set(['openid', 'profile', 'email', 'phone'])

function headers(accessToken: string): HeadersInit {
  return {
    accept: 'application/json',
    apikey: UGO_SUPABASE_PUBLISHABLE_KEY,
    authorization: `Bearer ${accessToken}`,
  }
}

function timeoutSignal(): AbortSignal | undefined {
  return typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
    ? AbortSignal.timeout(12_000)
    : undefined
}

async function responseJson(response: Response): Promise<unknown> {
  try { return await response.json() } catch { return null }
}

function authError(status: number): Error {
  if (status === 401 || status === 403) return new Error('La sesión OAuth no es válida o fue revocada. Volvé a iniciar sesión.')
  if (status === 404) return new Error('El servidor OAuth de UGO no está habilitado o no está disponible.')
  return new Error('No pudimos consultar las conexiones OAuth. Intentá nuevamente.')
}

function sanitizeGrant(value: unknown): OAuthGrant | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const client = row.client && typeof row.client === 'object' ? row.client as Record<string, unknown> : null
  const id = typeof client?.id === 'string' ? client.id : ''
  if (!UUID_RE.test(id)) return null
  const scopes = Array.isArray(row.scopes)
    ? row.scopes.filter((scope): scope is string => typeof scope === 'string').map(scope => scope.trim()).filter(scope => STANDARD_SCOPES.has(scope))
    : typeof row.scope === 'string'
      ? row.scope.split(/\s+/).filter(scope => STANDARD_SCOPES.has(scope))
      : []
  return {
    client: {
      id,
      name: typeof client?.name === 'string' && client.name.trim() ? client.name.trim().slice(0, 160) : 'Aplicación OAuth',
      uri: typeof client?.uri === 'string' ? client.uri.slice(0, 500) : null,
      logo_uri: typeof client?.logo_uri === 'string' ? client.logo_uri.slice(0, 500) : null,
    },
    scopes: [...new Set(scopes)],
    granted_at: typeof row.granted_at === 'string' ? row.granted_at : null,
  }
}

/** Uses the current role session token; never persists or returns that token. */
export async function listOAuthGrants(accessToken: string, fetchImpl: typeof fetch = fetch): Promise<OAuthGrant[]> {
  if (!accessToken) throw new Error('Iniciá sesión para administrar las conexiones.')
  const response = await fetchImpl(`${UGO_SUPABASE_URL}/auth/v1/user/oauth/grants`, {
    headers: headers(accessToken),
    signal: timeoutSignal(),
  })
  if (!response.ok) throw authError(response.status)
  const payload = await responseJson(response)
  if (!Array.isArray(payload)) throw new Error('El servidor OAuth devolvió una respuesta inválida.')
  return payload.map(sanitizeGrant).filter((grant): grant is OAuthGrant => grant !== null)
}

/** Revokes the grant at Supabase Auth, which also revokes its sessions/refresh tokens. */
export async function revokeOAuthGrant(clientId: string, accessToken: string, fetchImpl: typeof fetch = fetch): Promise<void> {
  if (!UUID_RE.test(clientId)) throw new Error('Conexión OAuth inválida.')
  if (!accessToken) throw new Error('Iniciá sesión para administrar las conexiones.')
  const query = new URLSearchParams({ client_id: clientId })
  const response = await fetchImpl(`${UGO_SUPABASE_URL}/auth/v1/user/oauth/grants?${query.toString()}`, {
    method: 'DELETE',
    headers: headers(accessToken),
    signal: timeoutSignal(),
  })
  if (!response.ok) throw authError(response.status)
}
