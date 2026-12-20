import test from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import {
  createUgoMcpHttpHandler,
  createUgoMcpTokenVerifier,
  handleUgoMcpRequest,
  getUgoMcpRuntimeConfig,
  UgoMcpHttpError,
  UGO_MCP_SCOPES,
} from '../src/http.js'
import { createConfirmationManager } from '../src/confirmation.js'
import { createLocalConfirmationStore } from '../src/localConfirmationStore.js'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const CLIENT_ID = '22222222-2222-4222-8222-222222222222'
const SESSION_ID = '33333333-3333-4333-8333-333333333333'
const SUPABASE_URL = 'https://tmossnqfwfwjrtzwcbmm.supabase.co'
const KEY_ID = 'http-test-rsa-key'
const keyPair = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { format: 'jwk' },
  privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
})
const TEST_JWKS = {
  keys: [{ ...keyPair.publicKey, kid: KEY_ID, alg: 'RS256', use: 'sig' }],
}
const BASE_ENV = {
  UGO_MCP_SUPABASE_URL: SUPABASE_URL,
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'test-publishable-key',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
  UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp',
  UGO_MCP_ALLOWED_HOSTS: 'ugo.test',
}

function jwt(claims, { key = keyPair.privateKey, kid = KEY_ID, alg = 'RS256', header = {} } = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = `${encode({ alg, kid, typ: 'JWT', ...header })}.${encode(claims)}`
  const signer = createSign('RSA-SHA256')
  signer.update(input, 'utf8')
  signer.end()
  return `${input}.${signer.sign(key).toString('base64url')}`
}

function oauthToken(overrides = {}, options = {}) {
  return jwt({
    sub: USER_ID,
    user_id: USER_ID,
    role: 'authenticated',
    aud: 'authenticated',
    iss: `${SUPABASE_URL}/auth/v1`,
    session_id: SESSION_ID,
    client_id: CLIENT_ID,
    iat: Math.floor(Date.now() / 1000) - 10,
    exp: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  }, options)
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function authFetch(
  grants = [{ client: { id: CLIENT_ID }, user_id: USER_ID, session_id: SESSION_ID, scopes: ['profile'] }],
  user = { id: USER_ID },
  jwks = TEST_JWKS
) {
  const calls = []
  const fetchImpl = async (url, options) => {
    calls.push({ target: String(url), options })
    if (String(url).endsWith('/auth/v1/.well-known/jwks.json')) return jsonResponse(jwks)
    if (String(url).endsWith('/auth/v1/user')) return jsonResponse(user)
    if (String(url).endsWith('/auth/v1/user/oauth/grants')) return jsonResponse(grants)
    throw new Error(`unexpected fetch ${url}`)
  }
  return { calls, fetchImpl }
}

async function responseJson(response) {
  const body = await response.text()
  if (body.trimStart().startsWith('{')) return JSON.parse(body)
  const data = body.split('\n').find(line => line.startsWith('data: '))
  assert.ok(data, `missing MCP data frame: ${body}`)
  return JSON.parse(data.slice(6))
}

function mcpRequest(body = { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }, token = 'token') {
  return new Request('https://ugo.test/api/mcp', {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: JSON.stringify(body),
  })
}

async function toolNames(env = {}, clientId = CLIENT_ID) {
  const handler = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, ...env },
    verifyToken: async () => ({ token: 'token', clientId, scopes: ['profile'], expiresAt: 9999999999 }),
  })
  try {
    const response = await handler.fetch(mcpRequest())
    assert.equal(response.status, 200)
    const payload = await responseJson(response)
    return payload.result.tools.map(tool => tool.name)
  } finally {
    await handler.close()
  }
}

test('HTTP exposes canonical service chat read tool and no mutations by default', async () => {
  const names = await toolNames()
  assert.ok(names.includes('ugo_get_service_messages'))
  assert.ok(names.includes('ugo_get_service'))
  assert.ok(!names.includes('ugo_send_service_message'))
  assert.ok(!names.includes('ugo_create_service_request'))
  assert.ok(!names.includes('ugo_start_matching'))
  assert.ok(!names.includes('ugo_accept_job'))
})

test('HTTP writes require both server opt-in and exact OAuth client allowlist', async () => {
  const names = await toolNames({ UGO_MCP_ALLOW_WRITES: 'true', UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID })
  assert.ok(names.includes('ugo_send_service_message'))
  assert.ok(names.includes('ugo_create_service_request'))
  assert.ok(names.includes('ugo_start_matching'))
  assert.ok(names.includes('ugo_accept_job'))
  const otherClientNames = await toolNames(
    { UGO_MCP_ALLOW_WRITES: 'true', UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID },
    '44444444-4444-4444-8444-444444444444'
  )
  assert.ok(!otherClientNames.includes('ugo_send_service_message'))
  assert.ok(!otherClientNames.includes('ugo_create_service_request'))
  assert.ok(!otherClientNames.includes('ugo_start_matching'))
})

test('HTTP write opt-in fails closed without a valid client allowlist', async () => {
  await assert.rejects(
    () => toolNames({ UGO_MCP_ALLOW_WRITES: 'true' }),
    error => error instanceof UgoMcpHttpError && error.code === 'write_client_allowlist_required'
  )
})

test('bearer verification validates JWKS, Auth user, OAuth claims and active grant', async () => {
  const { calls, fetchImpl } = authFetch()
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  const token = oauthToken()
  const auth = await verify(token)
  assert.equal(auth.clientId, CLIENT_ID)
  assert.deepEqual(auth.scopes, ['profile'])
  assert.deepEqual(auth.extra, { userId: USER_ID, sessionId: SESSION_ID })
  assert.equal(calls.length, 3)
  const jwksCall = calls.find(call => call.target.endsWith('/auth/v1/.well-known/jwks.json'))
  const userCall = calls.find(call => call.target.endsWith('/auth/v1/user'))
  assert.ok(jwksCall && userCall)
  assert.equal(jwksCall.options.headers.authorization, undefined)
  assert.equal(userCall.options.headers.authorization, `Bearer ${token}`)
})

test('wrong JWT signature fails closed before Auth user or grants', async () => {
  const otherKey = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { format: 'jwk' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
  const { calls, fetchImpl } = authFetch()
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  await assert.rejects(
    () => verify(oauthToken({}, { key: otherKey.privateKey })),
    error => error.code === 'invalid_token' && /Firma JWT inválida/.test(error.message)
  )
  assert.equal(calls.length, 1)
  assert.ok(calls[0].target.endsWith('/auth/v1/.well-known/jwks.json'))
})

test('unavailable JWKS and missing authoritative grant binding fail closed', async () => {
  const invalidJwks = authFetch(undefined, undefined, { keys: [] })
  const verifyJwks = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl: invalidJwks.fetchImpl })
  await assert.rejects(
    () => verifyJwks(oauthToken()),
    error => error.code === 'invalid_jwks' && error.status === 503
  )
  assert.equal(invalidJwks.calls.length, 1)

  const incompleteGrant = authFetch([{ client: { id: CLIENT_ID }, scopes: ['profile'] }])
  const verifyGrant = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl: incompleteGrant.fetchImpl })
  await assert.rejects(
    () => verifyGrant(oauthToken()),
    error => error.code === 'oauth_binding_unavailable' && error.status === 503
  )
  assert.equal(incompleteGrant.calls.length, 3)
  assert.ok(incompleteGrant.calls.some(call => call.target.endsWith('/auth/v1/user')))
})

test('cross-user session and client mismatch is rejected', async () => {
  const otherUser = '44444444-4444-4444-8444-444444444444'
  const otherSession = '55555555-5555-4555-8555-555555555555'
  const otherClient = '66666666-6666-4666-8666-666666666666'
  const token = oauthToken({
    sub: otherUser,
    user_id: otherUser,
    session_id: otherSession,
    client_id: otherClient,
  })
  const { fetchImpl } = authFetch([{
    client: { id: otherClient },
    user_id: USER_ID,
    session_id: SESSION_ID,
    scopes: ['profile'],
  }], { id: otherUser })
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  await assert.rejects(() => verify(token), error => error.code === 'invalid_token')
})

test('revoked grant is rejected even when the JWT is unexpired', async () => {
  const { fetchImpl } = authFetch([])
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  await assert.rejects(() => verify(oauthToken()), error => error.code === 'invalid_token' && /revocado/.test(error.message))
})

test('OAuth tokens without a session, client or with another issuer are rejected', async () => {
  const { fetchImpl } = authFetch()
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  await assert.rejects(() => verify(oauthToken({ session_id: null })), error => error.code === 'invalid_token')
  await assert.rejects(() => verify(oauthToken({ client_id: null })), error => error.code === 'invalid_token')
  await assert.rejects(() => verify(oauthToken({ user_id: null })), error => error.code === 'invalid_token')
  await assert.rejects(() => verify(oauthToken({ iat: null })), error => error.code === 'invalid_token')
  await assert.rejects(() => verify(oauthToken({ iss: 'https://evil.example/auth/v1' })), error => error.code === 'invalid_token')
})

test('only Supabase standard OIDC scopes are accepted; custom database scopes fail closed', async () => {
  assert.deepEqual([...UGO_MCP_SCOPES], ['openid', 'profile', 'email', 'phone'])
  const { fetchImpl } = authFetch([{ client: { id: CLIENT_ID }, user_id: USER_ID, session_id: SESSION_ID, scopes: ['ugo:write'] }])
  const verify = createUgoMcpTokenVerifier({ env: BASE_ENV, fetchImpl })
  await assert.rejects(() => verify(oauthToken()), error => error.code === 'insufficient_scope')
})

test('service_role credentials and non-HTTPS public requests fail closed', () => {
  assert.throws(
    () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_SUPABASE_PUBLISHABLE_KEY: jwt({ role: 'service_role' }) }),
    error => error instanceof UgoMcpHttpError && error.code === 'invalid_configuration'
  )
  assert.throws(
    () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_test' }),
    error => error instanceof UgoMcpHttpError && error.code === 'invalid_configuration'
  )
  const handler = createUgoMcpHttpHandler({ env: BASE_ENV, verifyToken: async () => ({}) })
  return handler.fetch(new Request('http://ugo.test/api/mcp', { method: 'POST' }))
    .then(async response => {
      assert.equal(response.status, 403)
      await handler.close()
    })
})

test('production Supabase target is rejected before any network call', () => {
  assert.throws(
    () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_SUPABASE_URL: 'https://trfsjuseqjxlhrxuvdsm.supabase.co' }),
    error => error.code === 'wrong_project'
  )
  assert.throws(
    () => getUgoMcpRuntimeConfig({
      ...BASE_ENV,
      UGO_MCP_SUPABASE_URL: 'https://trfsjuseqjxlhrxuvdsm.supabase.co',
      UGO_MCP_EXPECTED_PROJECT_REF: 'trfsjuseqjxlhrxuvdsm',
    }),
    error => error.code === 'test_target_required'
  )
})

test('HTTP requires the expected ref and rejects malicious hostname suffixes', () => {
  assert.throws(
    () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_EXPECTED_PROJECT_REF: '' }),
    error => error.code === 'configuration_required'
  )
  for (const url of [
    'https://tmossnqfwfwjrtzwcbmm.supabase.co.evil.test',
    'https://evil.test/?next=tmossnqfwfwjrtzwcbmm.supabase.co',
    'http://tmossnqfwfwjrtzwcbmm.supabase.co',
  ]) {
    assert.throws(
      () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_SUPABASE_URL: url }),
      error => ['wrong_project', 'invalid_configuration'].includes(error.code)
    )
  }
})

test('HTTP loopback requires an explicit local opt-in and keeps TEST identity', () => {
  const local = getUgoMcpRuntimeConfig({
    ...BASE_ENV,
    UGO_MCP_SUPABASE_URL: 'http://127.0.0.1:54321',
    UGO_MCP_ALLOW_LOCAL: 'true',
  })
  assert.equal(local.projectRef, 'tmossnqfwfwjrtzwcbmm')
  assert.equal(local.local, true)
  assert.throws(
    () => getUgoMcpRuntimeConfig({ ...BASE_ENV, UGO_MCP_SUPABASE_URL: 'http://localhost:54321' }),
    error => error.code === 'wrong_project'
  )
})

test('missing bearer returns a discovery challenge without calling Auth', async () => {
  let called = false
  const handler = createUgoMcpHttpHandler({
    env: BASE_ENV,
    verifyToken: async () => { called = true; throw new Error('must not run') },
  })
  try {
    const request = mcpRequest()
    request.headers.delete('authorization')
    const response = await handler.fetch(request)
    assert.equal(response.status, 401)
    assert.match(response.headers.get('www-authenticate') || '', /resource_metadata=/)
    assert.equal(called, false)
  } finally { await handler.close() }
})

test('HTTP rejects a revoked grant before dispatching an MCP tool', async () => {
  const { calls, fetchImpl } = authFetch([])
  const handler = createUgoMcpHttpHandler({ env: BASE_ENV, fetchImpl })
  try {
    const response = await handler.fetch(mcpRequest(undefined, oauthToken()))
    assert.equal(response.status, 401)
    const payload = await responseJson(response)
    assert.equal(payload.error, 'invalid_token')
    assert.equal(calls.length, 3)
    assert.ok(calls.every(call => !call.target.includes('/rest/v1/')))
  } finally { await handler.close() }
})

test('discovery rejects a non-MCP resource path and incomplete configuration fails closed', async () => {
  const handler = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, UGO_MCP_RESOURCE_URL: 'https://ugo.test/not-mcp' },
    verifyToken: async () => { throw new Error('not used') },
  })
  try {
    const response = await handler.fetch(new Request('https://ugo.test/api/mcp?metadata=1'))
    assert.equal(response.status, 503)
    assert.equal((await response.json()).error, 'invalid_configuration')
  } finally { await handler.close() }
  assert.throws(
    () => createUgoMcpHttpHandler({ env: { UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp' }, verifyToken: async () => ({}) }),
    error => error instanceof UgoMcpHttpError && error.code === 'configuration_required'
  )
})

test('metadata uses the configured resource and rejects an untrusted host', async () => {
  const handler = createUgoMcpHttpHandler({ env: BASE_ENV, verifyToken: async () => { throw new Error('not used') } })
  try {
    const response = await handler.fetch(new Request('https://ugo.test/api/mcp?metadata=1'))
    assert.equal(response.status, 200)
    const metadata = await response.json()
    assert.equal(metadata.resource, 'https://ugo.test/api/mcp')
    assert.deepEqual(metadata.authorization_servers, [`${SUPABASE_URL}/auth/v1`])
    const hostile = await handler.fetch(new Request('https://evil.test/api/mcp?metadata=1'))
    assert.equal(hostile.status, 403)
  } finally { await handler.close() }
})

test('exact allowed hosts derive discovery only when no resource is configured', async () => {
  const derived = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, UGO_MCP_RESOURCE_URL: '', UGO_MCP_ALLOWED_HOSTS: 'ugo.test' },
    verifyToken: async () => { throw new Error('not used') },
  })
  try {
    const response = await derived.fetch(new Request('https://ugo.test/api/mcp?metadata=1'))
    assert.equal(response.status, 200)
    assert.equal((await response.json()).resource, 'https://ugo.test/api/mcp')
  } finally { await derived.close() }

  const combined = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, UGO_MCP_ALLOWED_HOSTS: 'other.test' },
    verifyToken: async () => { throw new Error('not used') },
  })
  try {
    const response = await combined.fetch(new Request('https://other.test/api/mcp?metadata=1'))
    assert.equal(response.status, 403)
    const configured = await combined.fetch(new Request('https://ugo.test/api/mcp?metadata=1'))
    assert.equal(configured.status, 200)
    assert.equal((await configured.json()).resource, 'https://ugo.test/api/mcp')
  } finally { await combined.close() }
})

test('standard OAuth discovery exposes PKCE S256 and the protected resource metadata URL', async () => {
  const handler = createUgoMcpHttpHandler({ env: BASE_ENV, verifyToken: async () => { throw new Error('not used') } })
  try {
    const protectedResponse = await handler.fetch(new Request('https://ugo.test/.well-known/oauth-protected-resource/api/mcp'))
    assert.equal(protectedResponse.status, 200)
    const protectedMetadata = await protectedResponse.json()
    assert.equal(protectedMetadata.resource, 'https://ugo.test/api/mcp')
    assert.deepEqual(protectedMetadata.authorization_servers, [`${SUPABASE_URL}/auth/v1`])
    const authorizationResponse = await handler.fetch(new Request('https://ugo.test/.well-known/oauth-authorization-server'))
    assert.equal(authorizationResponse.status, 200)
    const authorizationMetadata = await authorizationResponse.json()
    assert.equal(authorizationMetadata.issuer, `${SUPABASE_URL}/auth/v1`)
    assert.equal(authorizationMetadata.authorization_endpoint, `${SUPABASE_URL}/auth/v1/oauth/authorize`)
    assert.equal(authorizationMetadata.token_endpoint, `${SUPABASE_URL}/auth/v1/oauth/token`)
    assert.equal(authorizationMetadata.userinfo_endpoint, `${SUPABASE_URL}/auth/v1/oauth/userinfo`)
    assert.equal(authorizationMetadata.jwks_uri, `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`)
    assert.deepEqual(authorizationMetadata.response_types_supported, ['code'])
    assert.deepEqual(authorizationMetadata.code_challenge_methods_supported, ['S256'])
    const challengeRequest = mcpRequest()
    challengeRequest.headers.delete('authorization')
    const challenge = await handler.fetch(challengeRequest)
    assert.match(challenge.headers.get('www-authenticate') || '', /\.well-known\/oauth-protected-resource\/api\/mcp/)
  } finally { await handler.close() }
})

test('HTTP mutations fail closed when the client cannot elicit confirmation', async () => {
  let backendCalls = 0;
  const handler = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, UGO_MCP_ALLOW_WRITES: 'true', UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID },
    verifyToken: async () => ({ token: 'token', clientId: CLIENT_ID, scopes: ['profile'], expiresAt: 9999999999 }),
    fetchImpl: async () => { backendCalls += 1; throw new Error('backend must not run'); },
  });
  try {
    const response = await handler.fetch(mcpRequest({
      jsonrpc: '2.0', id: 3, method: 'tools/call',
      params: {
        name: 'ugo_accept_job',
        arguments: {
          userId: USER_ID,
          role: 'provider',
          serviceId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
          offerId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
        },
      },
    }));
    const payload = await responseJson(response);
    assert.equal(response.status, 200);
    assert.equal(payload.result.isError, true);
    assert.equal(backendCalls, 0);
  } finally { await handler.close() }
});

test('HTTP tools receive resolved TEST config and the injected Auth fetch', async () => {
  const serviceId = '44444444-4444-4444-8444-444444444444'
  const token = oauthToken()
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const target = String(url)
    calls.push({ target, options })
    if (target.endsWith('/auth/v1/.well-known/jwks.json')) return jsonResponse(TEST_JWKS)
    if (target.endsWith('/auth/v1/user')) return jsonResponse({ id: USER_ID })
    if (target.endsWith('/auth/v1/user/oauth/grants')) return jsonResponse([{
      client: { id: CLIENT_ID }, user_id: USER_ID, session_id: SESSION_ID, scopes: ['profile'],
    }])
    if (target.includes('/rest/v1/usuarios?')) return jsonResponse([{ id: USER_ID, tipo: 'cliente', activo: true }])
    if (target.includes('/rest/v1/servicios?')) return jsonResponse([{ id: serviceId, numero: 7, cliente_id: USER_ID, proveedor_id: CLIENT_ID, estado: 'asignado' }])
    throw new Error(`unexpected fetch ${target}`)
  }
  const handler = createUgoMcpHttpHandler({
    env: {
      SUPABASE_URL: SUPABASE_URL,
      SUPABASE_ANON_KEY: 'fallback-publishable-key',
      UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
      UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp',
      UGO_MCP_ALLOWED_HOSTS: 'ugo.test',
    },
    fetchImpl,
  })
  try {
    const response = await handler.fetch(mcpRequest({
      jsonrpc: '2.0', id: 2, method: 'tools/call',
      params: { name: 'ugo_get_service', arguments: { userId: USER_ID, role: 'client', serviceId } },
    }, token))
    assert.equal(response.status, 200)
    const payload = await responseJson(response)
    const result = JSON.parse(payload.result.content[0].text)
    assert.equal(result.status, 'ok')
    assert.equal(result.service.id, serviceId)
    assert.ok(calls.some(call => call.target.includes('/rest/v1/servicios?')))
    assert.ok(calls.every(call => call.options.headers.apikey === 'fallback-publishable-key'))
  } finally { await handler.close() }
})

test('HTTP adapter rejects cross-origin browser calls unless explicitly allowed', async () => {
  const handler = createUgoMcpHttpHandler({ env: BASE_ENV, verifyToken: async () => { throw new Error('not used') } })
  try {
    const request = mcpRequest()
    request.headers.set('origin', 'https://evil.test')
    const response = await handler.fetch(request)
    assert.equal(response.status, 403)
    assert.equal(response.headers.get('access-control-allow-origin'), null)
  } finally { await handler.close() }
})

test('HTTP modern confirmation survives one-shot requests and rejects forged/replayed state', async () => {
  const serviceId = '44444444-4444-4444-8444-444444444444'
  const messageId = '55555555-5555-4555-8555-555555555555'
  const env = {
    ...BASE_ENV,
    UGO_MCP_ALLOW_WRITES: 'true',
    UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
  }
  const confirmationManager = createConfirmationManager({
    store: createLocalConfirmationStore(),
    secret: Buffer.alloc(32, 0x22),
  })
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    const parsed = new URL(String(url))
    const method = options.method || 'GET'
    if (parsed.pathname === '/auth/v1/user') return jsonResponse({ id: USER_ID })
    if (parsed.pathname === '/rest/v1/usuarios') {
      return jsonResponse([{ id: USER_ID, tipo: 'cliente', activo: true }])
    }
    if (parsed.pathname === '/rest/v1/servicios') {
      return jsonResponse([{
        id: serviceId, numero: 42, cliente_id: USER_ID,
        proveedor_id: CLIENT_ID, estado: 'asignado',
      }])
    }
    if (parsed.pathname === '/rest/v1/mensajes' && method === 'GET') return jsonResponse([])
    if (parsed.pathname === '/rest/v1/mensajes' && method === 'POST') {
      return jsonResponse([{
        id: messageId, servicio_id: serviceId, emisor_id: USER_ID,
        emisor_rol: 'cliente', contenido: 'Mensaje sintético TEST',
        created_at: '2026-12-18T12:00:00.000Z', leido_at: null,
      }])
    }
    return jsonResponse({ message: 'unexpected simulated request' }, 404)
  }
  const verifyToken = async () => ({
    token: 'token', clientId: CLIENT_ID, scopes: ['profile'], expiresAt: 9999999999,
    extra: { userId: USER_ID, sessionId: SESSION_ID },
  })
  const input = {
    userId: USER_ID, role: 'client', serviceId,
    content: 'Mensaje sintético TEST', clientMessageId: 'http-confirmation-1',
  }
  const meta = {
    'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
    'io.modelcontextprotocol/clientInfo': { name: 'http-test', version: '1' },
  }
  const call = async (id, extra = {}) => {
    const response = await handleUgoMcpRequest(new Request('https://ugo.test/api/mcp', {
      method: 'POST',
      headers: {
        authorization: 'Bearer token', 'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call',
        'mcp-name': 'ugo_send_service_message',
      },
      body: JSON.stringify({
        jsonrpc: '2.0', id, method: 'tools/call',
        params: {
          name: 'ugo_send_service_message', arguments: input, _meta: meta, ...extra,
        },
      }),
    }), { env, fetchImpl, verifyToken, confirmationManager })
    return { status: response.status, payload: await responseJson(response) }
  }
  const posts = () => calls.filter(call => (call.options.method || 'GET') === 'POST').length

  const forged = await call(1, {
    inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
  })
  assert.equal(forged.status, 200)
  assert.equal(forged.payload.result.isError, true)
  assert.match(forged.payload.result.content[0].text, /confirmation_invalid/)
  assert.equal(posts(), 0)

  const first = await call(2)
  assert.equal(first.payload.result.resultType, 'input_required')
  const state = first.payload.result.requestState
  assert.equal(typeof state, 'string')
  assert.equal(posts(), 0)

  const accepted = await call(3, {
    inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
    requestState: state,
  })
  assert.equal(accepted.status, 200)
  assert.equal(accepted.payload.result.resultType, 'complete')
  assert.equal(JSON.parse(accepted.payload.result.content[0].text).status, 'ok')
  assert.equal(posts(), 1)

  const replay = await call(4, {
    inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
    requestState: state,
  })
  assert.equal(replay.status, 200)
  assert.ok(replay.payload.error || replay.payload.result?.isError)
  assert.equal(posts(), 1)
  await confirmationManager.close()
})

test('allowed browser origins receive exact CORS headers and preflight without a bearer', async () => {
  const handler = createUgoMcpHttpHandler({
    env: { ...BASE_ENV, UGO_MCP_ALLOWED_ORIGINS: 'https://client.test' },
    verifyToken: async () => { throw new Error('preflight must not verify a token') },
  })
  try {
    const preflight = await handler.fetch(new Request('https://ugo.test/api/mcp', {
      method: 'OPTIONS',
      headers: { origin: 'https://client.test', 'access-control-request-method': 'POST' },
    }))
    assert.equal(preflight.status, 200)
    assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://client.test')
    assert.match(preflight.headers.get('access-control-allow-headers') || '', /authorization/)
    const discovery = await handler.fetch(new Request('https://ugo.test/.well-known/oauth-protected-resource/api/mcp', {
      headers: { origin: 'https://client.test' },
    }))
    assert.equal(discovery.headers.get('access-control-allow-origin'), 'https://client.test')
    assert.notEqual(discovery.headers.get('access-control-allow-origin'), '*')
  } finally { await handler.close() }
})
