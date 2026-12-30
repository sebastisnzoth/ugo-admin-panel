import React, { useCallback, useEffect, useState } from 'react'
import { useLocale } from '../../i18n/locale'
import { useDialog } from '../dialogs'
import { listOAuthGrants, revokeOAuthGrant, type OAuthGrant } from '../../lib/oauthGrants'
import './oauth.css'

function safeWebUrl(value: string | null): string | null {
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol === 'https:') return url.toString()
    if (url.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(url.hostname)) return url.toString()
    return null
  } catch { return null }
}

export function OAuthGrantPanel({ accessToken, className = '' }: { accessToken: string; className?: string }) {
  const { t } = useLocale()
  const { confirm, node: dialogNode } = useDialog()
  const [grants, setGrants] = useState<OAuthGrant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState('')

  const load = useCallback(async () => {
    if (!accessToken) { setGrants([]); setLoading(false); return }
    setLoading(true); setError(''); setNotice('')
    try { setGrants(await listOAuthGrants(accessToken)) }
    catch (cause) { setGrants([]); setError(cause instanceof Error ? cause.message : t('oauth.error')) }
    finally { setLoading(false) }
  }, [accessToken, t])

  useEffect(() => { let active = true; void load().catch(() => { if (active) setLoading(false) }); return () => { active = false } }, [load])

  const revoke = async (grant: OAuthGrant) => {
    if (busyId) return
    const confirmed = await confirm({
      title: t('oauth.revoke'),
      message: `${grant.client.name}\n\n${t('oauth.revokeConfirm')}`,
      confirmLabel: t('oauth.revoke'),
      cancelLabel: t('clientProfileUx.cancel'),
      danger: true,
    })
    if (!confirmed) return
    setBusyId(grant.client.id); setError(''); setNotice('')
    try {
      await revokeOAuthGrant(grant.client.id, accessToken)
      setNotice(t('oauth.revoked'))
      setGrants(current => current.filter(item => item.client.id !== grant.client.id))
    } catch (cause) { setError(cause instanceof Error ? cause.message : t('oauth.error')) }
    finally { setBusyId('') }
  }

  return <section className={`ugo-oauth-grants ${className}`} aria-label={t('oauth.connections')}>
    <div className="ugo-oauth-grants-heading"><strong>{t('oauth.connections')}</strong><p>{t('oauth.connectionsHelp')}</p></div>
    {loading && <p role="status">{t('oauth.loading')}</p>}
    {!loading && error && <div role="alert" className="ugo-oauth-message is-error">{error}<button type="button" onClick={() => void load()}>{t('oauth.retry')}</button></div>}
    {!loading && !error && grants.length === 0 && <p className="ugo-oauth-empty">{t('oauth.empty')}</p>}
    {!loading && grants.length > 0 && <ul className="ugo-oauth-grant-list">{grants.map(grant => {
      const href = safeWebUrl(grant.client.uri)
      return <li key={grant.client.id}>
        <div><strong>{href ? <a href={href} target="_blank" rel="noreferrer noopener">{grant.client.name}</a> : grant.client.name}</strong><small>{grant.client.id}</small></div>
        <div className="ugo-oauth-scope-list" aria-label={t('oauth.scope.openid')}>{grant.scopes.length ? grant.scopes.map(scope => <span key={scope}>{t(`oauth.scope.${scope}`) === `oauth.scope.${scope}` ? scope : t(`oauth.scope.${scope}`)}</span>) : <span>{t('oauth.scope.none')}</span>}</div>
        <button type="button" className="ugo-oauth-revoke" disabled={busyId === grant.client.id} onClick={() => void revoke(grant)}>{busyId === grant.client.id ? t('oauth.revoking') : t('oauth.revoke')}</button>
      </li>
    })}</ul>}
    {notice && <p role="status" className="ugo-oauth-message is-success">{notice}</p>}
    <p className="ugo-oauth-security-note">{t('oauth.securityNote')}</p>
    {dialogNode}
  </section>
}
