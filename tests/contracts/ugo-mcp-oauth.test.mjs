import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const ts = require('typescript')
const read = path => readFile(new URL(`../../${path}`, import.meta.url), 'utf8')

async function loadRedirectModule() {
  const source = await read('src/mvp/oauth/redirect.ts')
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText
  return import(`data:text/javascript;base64,${Buffer.from(output).toString('base64')}`)
}

test('MCP HTTP uses the existing Vercel function and exact TEST rewrite', async () => {
  const [api, vercel] = await Promise.all([read('api/test.ts'), read('vercel.json')])
  assert.match(api, /handleMcpRequest/)
  assert.match(api, /ugo_mcp/)
  const config = JSON.parse(vercel)
  assert.ok(config.rewrites.some(item => item.source === '/api/mcp' && item.destination === '/api/test?ugo_mcp=1'))
  for (const source of ['/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server']) {
    assert.ok(config.rewrites.some(item => item.source === source && item.destination === '/api/test?ugo_mcp=1'))
  }
  await assert.rejects(() => read('api/mcp.js'))
})

test('OAuth consent validates authorization identity and binds it to the signed-in user', async () => {
  const source = await read('src/mvp/oauth/OAuthConsent.tsx')
  assert.match(source, /UUID_RE\.test\(authorizationId\)/)
  assert.match(source, /auth\.getUser\(\)/)
  assert.match(source, /getAuthorizationDetails/)
  assert.match(source, /approveAuthorization/)
  assert.match(source, /denyAuthorization/)
  assert.match(source, /skipBrowserRedirect: true/)
  assert.match(source, /parsed\.authorization_id !== authorizationId/)
  assert.match(source, /parsed\.user\.id !== expectedUserId/)
  assert.match(source, /\.from\('usuarios'\)/)
  assert.match(source, /profile\.tipo !== expectedType/)
  assert.match(source, /safeOAuthReturnUrl\(result\.data\?\.redirect_url, details\.redirect_uri\)/)
  assert.match(source, /registeredOAuthRedirectFor\(authorizationId, expectedUserId\)/)
  assert.match(source, /rememberRegisteredOAuthRedirect\(authorizationId, parsed\.redirect_uri, expectedUserId\)/)
  assert.doesNotMatch(source, /window\.location\.replace\(data\.redirect_url\)/)
  assert.match(source, /roleRequest \|\|/)
})

test('OAuth return URLs stay on the registered redirect and allow only OAuth response params', async () => {
  const { registeredOAuthRedirectUri, safeOAuthReturnUrl } = await loadRedirectModule()
  const registered = 'https://ugo.test/auth/callback?tenant=TEST'
  assert.equal(registeredOAuthRedirectUri(registered), registered)
  assert.equal(registeredOAuthRedirectUri('javascript:alert(1)'), null)
  assert.equal(registeredOAuthRedirectUri('https://ugo.test/auth/callback#fragment'), null)
  assert.equal(
    safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=TEST&code=abc&state=xyz', registered),
    'https://ugo.test/auth/callback?tenant=TEST&code=abc&state=xyz'
  )
  assert.equal(safeOAuthReturnUrl('https://evil.test/auth/callback?tenant=TEST&code=abc', registered), null)
  assert.equal(safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=OTHER&code=abc', registered), null)
  assert.equal(safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=TEST&admin=true', registered), null)
  assert.equal(safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=TEST&code=a&code=b', registered), null)
  assert.equal(safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=TEST#fragment', registered), null)
  assert.equal(safeOAuthReturnUrl('https://ugo.test/auth/callback?tenant=TEST&code=abc', ''), null)
})

test('redirect-only responses reuse a user-bound registered redirect and preserve OAuth response params', async () => {
  const {
    clearRegisteredOAuthRedirect,
    registeredOAuthRedirectFor,
    rememberRegisteredOAuthRedirect,
    safeOAuthReturnUrl,
  } = await loadRedirectModule()
  const authorizationId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
  const userId = '11111111-1111-4111-8111-111111111111'
  const otherUserId = '22222222-2222-4222-8222-222222222222'
  const registered = 'https://ugo.test/auth/callback?tenant=TEST'
  const values = new Map()
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key),
  }
  assert.equal(rememberRegisteredOAuthRedirect(authorizationId, registered, userId, storage), true)
  assert.equal(registeredOAuthRedirectFor(authorizationId, userId, storage), registered)
  assert.equal(registeredOAuthRedirectFor(authorizationId, otherUserId, storage), null)
  assert.equal(
    safeOAuthReturnUrl(`${registered}&code=abc&state=xyz`, registeredOAuthRedirectFor(authorizationId, userId, storage)),
    `${registered}&code=abc&state=xyz`
  )
  clearRegisteredOAuthRedirect(authorizationId, storage)
  assert.equal(registeredOAuthRedirectFor(authorizationId, userId, storage), null)
})

test('grant management uses Supabase Auth list/revoke endpoints in both role profiles', async () => {
  const [grants, client, provider] = await Promise.all([
    read('src/lib/oauthGrants.ts'),
    read('src/features/client/profile/ClientProfilePanel.tsx'),
    read('src/mvp/provider/ProviderProfile.tsx'),
  ])
  assert.match(grants, /\/auth\/v1\/user\/oauth\/grants/)
  assert.match(grants, /method: 'DELETE'/)
  assert.match(grants, /client_id/)
  assert.match(client, /OAuthGrantPanel accessToken=\{session\.access_token\}/)
  assert.match(provider, /OAuthGrantPanel accessToken=\{d\.accessToken\}/)
})

test('browser role elevation is removed; profile role remains authoritative', async () => {
  const source = await read('src/mvp/shared.tsx')
  assert.doesNotMatch(source, /pendingRole|isFreshOAuthUser/)
  assert.doesNotMatch(source, /update\(\{tipo:'proveedor'\}\)/)
  assert.match(source, /data\.tipo!==expected/)
})

test('canonical chat transport never targets the legacy mensajes_servicio table', async () => {
  const [chat, server] = await Promise.all([read('mcp/ugo-actions/src/chat.js'), read('mcp/ugo-actions/src/server.js')])
  assert.match(chat, /\/rest\/v1\/mensajes/)
  assert.doesNotMatch(chat, /\/rest\/v1\/mensajes_servicio/)
  assert.match(server, /ugo_get_service_messages/)
  assert.match(server, /ugo_send_service_message/)
})

test('HTTP scope policy is limited to Supabase standard OIDC scopes', async () => {
  const { UGO_MCP_SCOPES } = await import('../../mcp/ugo-actions/src/http.js')
  assert.deepEqual([...UGO_MCP_SCOPES], ['openid', 'profile', 'email', 'phone'])
})
