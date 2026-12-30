import React, { useCallback, useEffect, useMemo, useState } from 'react'
import type { Session, SupabaseClient } from '@supabase/supabase-js'
import { useLocale } from '../../i18n/locale'
import { getRoleSupabase, type UgoRole } from '../../lib/roleSupabase'
import { AuthScreen } from '../shared'
import {
  clearRegisteredOAuthRedirect,
  registeredOAuthRedirectFor,
  registeredOAuthRedirectUri,
  rememberRegisteredOAuthRedirect,
  safeOAuthReturnUrl,
} from './redirect'
import './oauth.css'

export { safeOAuthReturnUrl } from './redirect'

type AuthorizationDetails = {
  authorization_id: string
  redirect_uri: string
  client: { id: string; name: string; uri?: string | null; logo_uri?: string | null }
  user: { id: string; email?: string | null }
  scope: string
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const STANDARD_SCOPES = new Set(['openid', 'profile', 'email', 'phone'])

type Selection = { role: UgoRole; supabase: SupabaseClient; session: Session }

function requestedRole(): UgoRole | null {
  const app = new URLSearchParams(window.location.search).get('app')
  if (app === 'provider' || app === 'provider-web' || app === 'web-provider') return 'provider'
  if (app === 'client' || app === 'client-web') return 'client'
  return null
}

function safeClientUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname)) return url.toString()
    return null
  } catch { return null }
}

function parseAuthorizationDetails(value: unknown): AuthorizationDetails | null {
  if (!value || typeof value !== 'object') return null
  const row = value as Record<string, unknown>
  const client = row.client && typeof row.client === 'object' ? row.client as Record<string, unknown> : null
  const user = row.user && typeof row.user === 'object' ? row.user as Record<string, unknown> : null
  const redirectUri = registeredOAuthRedirectUri(row.redirect_uri)
  if (
    typeof row.authorization_id !== 'string' || !UUID_RE.test(row.authorization_id) ||
    typeof row.redirect_uri !== 'string' || !redirectUri ||
    !client || typeof client.id !== 'string' || !UUID_RE.test(client.id) ||
    typeof client.name !== 'string' || !client.name.trim() ||
    !user || typeof user.id !== 'string' || !UUID_RE.test(user.id) ||
    typeof row.scope !== 'string'
  ) return null
  const scopes = row.scope.split(/\s+/).map(scope => scope.trim()).filter(Boolean)
  if (scopes.some(scope => !STANDARD_SCOPES.has(scope))) return null
  return {
    authorization_id: row.authorization_id,
    redirect_uri: redirectUri,
    client: {
      id: client.id,
      name: client.name.trim().slice(0, 160),
      uri: typeof client.uri === 'string' ? client.uri : null,
      logo_uri: typeof client.logo_uri === 'string' ? client.logo_uri : null,
    },
    user: { id: user.id, email: typeof user.email === 'string' ? user.email : null },
    scope: row.scope,
  }
}

export function OAuthConsent() {
  const { t } = useLocale()
  const clients = useMemo(() => ({ client: getRoleSupabase('client'), provider: getRoleSupabase('provider') }), [])
  const roleRequest = useMemo(requestedRole, [])
  const initialRole = roleRequest || 'client'
  const authorizationId = useMemo(() => new URLSearchParams(window.location.search).get('authorization_id')?.trim() || '', [])
  const currentUrl = useMemo(() => window.location.href, [])
  const [checking, setChecking] = useState(true)
  const [selection, setSelection] = useState<Selection | null>(null)
  const [loginRole, setLoginRole] = useState<UgoRole>(initialRole)
  const [details, setDetails] = useState<AuthorizationDetails | null>(null)
  const [error, setError] = useState('')
  const [restartRequired, setRestartRequired] = useState(false)
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)

  const loadAuthorization = useCallback(async (supabase: SupabaseClient, expectedUserId: string, role: UgoRole) => {
    if (!UUID_RE.test(authorizationId)) { setError(t('oauth.consentMissing')); setChecking(false); return }
    setChecking(true); setError(''); setDetails(null); setRestartRequired(false)
    try {
      const { data: authData, error: authError } = await supabase.auth.getUser()
      if (authError) throw authError
      const verifiedUserId = authData.user?.id
      if (!verifiedUserId || verifiedUserId !== expectedUserId) throw new Error(t('oauth.consentInvalid'))
      const { data: profile, error: profileError } = await supabase
        .from('usuarios')
        .select('id,tipo,activo')
        .eq('id', verifiedUserId)
        .maybeSingle()
      if (role !== 'client' && role !== 'provider') throw new Error(t('oauth.consentInvalid'))
      const expectedType = role === 'provider' ? 'proveedor' : 'cliente'
      if (
        profileError || !profile || profile.id !== verifiedUserId ||
        profile.activo !== true || profile.tipo !== expectedType
      ) throw new Error(t('oauth.consentInvalid'))
      const { data, error: oauthError } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId)
      if (oauthError) throw oauthError
      if (!data) throw new Error(t('oauth.consentInvalid'))
      if ('redirect_url' in data) {
        const registeredRedirect = registeredOAuthRedirectFor(authorizationId, expectedUserId)
        if (!registeredRedirect) {
          setRestartRequired(true)
          throw new Error(t('oauth.consentRestart'))
        }
        const target = safeOAuthReturnUrl(data.redirect_url, registeredRedirect)
        if (!target) throw new Error(t('oauth.consentRedirectError'))
        clearRegisteredOAuthRedirect(authorizationId)
        window.location.replace(target)
        return
      }
      const parsed = parseAuthorizationDetails(data)
      if (!parsed || parsed.authorization_id !== authorizationId || parsed.user.id !== expectedUserId || parsed.user.id !== verifiedUserId) throw new Error(t('oauth.consentInvalid'))
      rememberRegisteredOAuthRedirect(authorizationId, parsed.redirect_uri, expectedUserId)
      setDetails(parsed)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('oauth.consentInvalid'))
    } finally { setChecking(false) }
  }, [authorizationId, t])

  useEffect(() => {
    let active = true
    const boot = async () => {
      const results = await Promise.all([
        clients.client.auth.getSession(),
        clients.provider.auth.getSession(),
      ])
      if (!active) return
      const clientSession = results[0].data.session
      const providerSession = results[1].data.session
      const preferredRole = roleRequest || (clientSession ? 'client' : providerSession ? 'provider' : initialRole)
      const preferredSession = preferredRole === 'provider' ? providerSession : clientSession
      if (preferredSession) {
        const selected = preferredRole === 'provider'
          ? { role: 'provider' as const, supabase: clients.provider, session: preferredSession }
          : { role: 'client' as const, supabase: clients.client, session: preferredSession }
        setSelection(selected); setLoginRole(preferredRole)
        await loadAuthorization(preferredRole === 'provider' ? clients.provider : clients.client, preferredSession.user.id, preferredRole)
      } else {
        // An explicit role never falls back to the other role's persisted
        // session: consent must be granted by the account the user selected.
        setLoginRole(preferredRole); setChecking(false)
      }
    }
    void boot().catch(cause => {
      if (!active) return
      setError(cause instanceof Error ? cause.message : t('oauth.consentInvalid'))
      setChecking(false)
    })
    return () => { active = false }
  }, [clients, initialRole, roleRequest, loadAuthorization, t])

  const authenticated = (role: UgoRole, session: Session) => {
    const supabase = clients[role]
    setLoginRole(role)
    setSelection({ role, supabase, session })
    void loadAuthorization(supabase, session.user.id, role)
  }

  const decide = async (action: 'approve' | 'deny') => {
    if (!selection || !details || busy) return
    setBusy(true); setError(''); setNotice('')
    try {
      const result = action === 'approve'
        ? await selection.supabase.auth.oauth.approveAuthorization(details.authorization_id, { skipBrowserRedirect: true })
        : await selection.supabase.auth.oauth.denyAuthorization(details.authorization_id, { skipBrowserRedirect: true })
      if (result.error) throw result.error
      const target = safeOAuthReturnUrl(result.data?.redirect_url, details.redirect_uri)
      if (!target) throw new Error(t('oauth.consentRedirectError'))
      clearRegisteredOAuthRedirect(details.authorization_id)
      setNotice(t(action === 'approve' ? 'oauth.consentApproved' : 'oauth.consentDenied'))
      window.location.assign(target)
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('oauth.consentInvalid')) }
    finally { setBusy(false) }
  }

  const switchRole = () => {
    const url = new URL(currentUrl)
    url.searchParams.set('app', loginRole === 'client' ? 'provider' : 'client')
    window.location.assign(url.toString())
  }

  if (checking) return <main className="ugo-oauth-consent-page"><section className="ugo-oauth-consent-card" role="status"><h1>{t('oauth.consentTitle')}</h1><p>{t('oauth.loading')}</p></section></main>
  if (!selection) return <AuthScreen role={loginRole} supabase={clients[loginRole]} error={error} onError={setError} redirectTo={currentUrl} onAuthenticated={session => authenticated(loginRole, session)} />
  if (!details) return <main className="ugo-oauth-consent-page"><section className="ugo-oauth-consent-card"><header><h1>{t('oauth.consentTitle')}</h1></header><p className="ugo-oauth-consent-error" role="alert">{error || t('oauth.consentInvalid')}</p>{restartRequired
        ? <button type="button" onClick={() => { const url = new URL(currentUrl); url.pathname = '/'; url.search = ''; url.hash = ''; window.location.assign(url.toString()) }}>{t('oauth.consentRestartAction')}</button>
        : <div className="ugo-oauth-consent-actions"><button type="button" onClick={() => void loadAuthorization(selection.supabase, selection.session.user.id, selection.role)}>{t('oauth.retry')}</button><button type="button" onClick={switchRole}>{t('oauth.consentRoleSwitch')}</button></div>}</section></main>

  const scopes = details.scope.split(/\s+/).filter(Boolean)
  const clientUrl = safeClientUrl(details.client.uri)
  return <main className="ugo-oauth-consent-page"><section className="ugo-oauth-consent-card" aria-labelledby="ugo-oauth-consent-title">
    <header><small>{t('oauth.brand')}</small><h1 id="ugo-oauth-consent-title">{t('oauth.consentTitle')}</h1><p>{t('oauth.consentHelp')}</p></header>
    <div className="ugo-oauth-consent-client"><strong>{details.client.name}</strong>{clientUrl && <a href={clientUrl} target="_blank" rel="noreferrer noopener">{clientUrl}</a>}</div>
    <ul className="ugo-oauth-consent-scopes">{scopes.length ? scopes.map(scope => <li key={scope}>{t(`oauth.scope.${scope}`) === `oauth.scope.${scope}` ? scope : t(`oauth.scope.${scope}`)}</li>) : <li>{t('oauth.scope.none')}</li>}</ul>
    <p className="ugo-oauth-consent-note">{t('oauth.consentNote')}</p>
    {error && <p className="ugo-oauth-consent-error" role="alert">{error}</p>}
    {notice && <p role="status">{notice}</p>}
    <div className="ugo-oauth-consent-actions"><button type="button" disabled={busy} onClick={() => void decide('approve')}>{busy ? t('oauth.revoking') : t('oauth.consentApprove')}</button><button type="button" disabled={busy} onClick={() => void decide('deny')}>{t('oauth.consentDeny')}</button></div>
    <button type="button" className="ugo-oauth-consent-role" onClick={switchRole}>{t('oauth.consentRoleSwitch')}</button>
  </section></main>
}
