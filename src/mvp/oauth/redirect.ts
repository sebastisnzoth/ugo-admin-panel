const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '::1'])
const OAUTH_RESPONSE_PARAMS = new Set([
  'code',
  'state',
  'error',
  'error_description',
  'error_uri',
  'session_state',
  'iss',
])

const REGISTERED_REDIRECT_KEY = 'ugo.oauth.registered_redirect.'

type OAuthRedirectStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

function redirectStorage(storage?: OAuthRedirectStorage | null): OAuthRedirectStorage | null {
  try { return storage ?? globalThis.sessionStorage ?? null } catch { return null }
}

function registeredRedirectKey(authorizationId: string): string {
  return `${REGISTERED_REDIRECT_KEY}${encodeURIComponent(authorizationId)}`
}

/**
 * Remember the server-provided redirect only for this browser tab and user.
 * It is needed because OAuthRedirect deliberately contains redirect_url only.
 */
export function rememberRegisteredOAuthRedirect(
  authorizationId: string,
  redirectUri: string,
  userId: string,
  storage?: OAuthRedirectStorage | null,
): boolean {
  const registered = registeredOAuthRedirectUri(redirectUri)
  if (!registered || !authorizationId || !userId) return false
  try {
    const target = redirectStorage(storage)
    if (!target) return false
    target.setItem(registeredRedirectKey(authorizationId), JSON.stringify({
      authorizationId,
      userId,
      redirectUri: registered,
    }))
    return true
  } catch { return false }
}

/** Return a previously verified redirect, bound to both authorization and user. */
export function registeredOAuthRedirectFor(
  authorizationId: string,
  userId: string,
  storage?: OAuthRedirectStorage | null,
): string | null {
  try {
    const target = redirectStorage(storage)
    const raw = target?.getItem(registeredRedirectKey(authorizationId))
    if (!raw) return null
    const record = JSON.parse(raw) as Record<string, unknown>
    if (
      record.authorizationId !== authorizationId ||
      record.userId !== userId ||
      typeof record.redirectUri !== 'string'
    ) return null
    return registeredOAuthRedirectUri(record.redirectUri)
  } catch { return null }
}

export function clearRegisteredOAuthRedirect(
  authorizationId: string,
  storage?: OAuthRedirectStorage | null,
): void {
  try { redirectStorage(storage)?.removeItem(registeredRedirectKey(authorizationId)) } catch { /* storage is optional */ }
}

function parseOAuthUrl(value: unknown): URL | null {
  if (typeof value !== 'string' || !value) return null
  try {
    const url = new URL(value)
    const isHttps = url.protocol === 'https:'
    const isLoopbackHttp = url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname)
    if ((!isHttps && !isLoopbackHttp) || url.username || url.password || url.hash) return null
    return url
  } catch {
    return null
  }
}

/** Validate the URI registered by the OAuth client, before using it as a base. */
export function registeredOAuthRedirectUri(value: unknown): string | null {
  const url = parseOAuthUrl(value)
  return url?.toString() ?? null
}

/**
 * Follow only the registered origin and path. Authorization Code responses add
 * code/state (or an OAuth error) to the registered query; those params are
 * allowed, while unregistered params and fragments are rejected.
 */
export function safeOAuthReturnUrl(value: unknown, expectedRedirect: unknown): string | null {
  const target = parseOAuthUrl(value)
  const expected = parseOAuthUrl(expectedRedirect)
  if (!target || !expected) return null
  if (
    target.protocol !== expected.protocol ||
    target.host !== expected.host ||
    target.pathname !== expected.pathname
  ) return null

  const registeredParams = new Map<string, string[]>()
  for (const key of new Set(expected.searchParams.keys())) {
    const values = expected.searchParams.getAll(key)
    registeredParams.set(key, values)
    const actual = target.searchParams.getAll(key)
    if (actual.length !== values.length || actual.some((item, index) => item !== values[index])) return null
  }
  for (const key of new Set(target.searchParams.keys())) {
    if (registeredParams.has(key)) continue
    if (!OAUTH_RESPONSE_PARAMS.has(key) || target.searchParams.getAll(key).length !== 1) return null
  }
  return target.toString()
}
