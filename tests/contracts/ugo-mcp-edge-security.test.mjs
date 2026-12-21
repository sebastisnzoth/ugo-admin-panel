import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import {
  UGO_MCP_SESSION_GUARD_RPC,
  UGO_MCP_TEST_SUPABASE_URL,
  UgoEdgeAuthError,
  assertPublishableKey,
  authorizeUgoRequest,
  bindUgoIdentity,
  parseAllowedClientIds,
  validateOAuthClaims,
} from '../../supabase/functions/ugo-mcp/security.mjs'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const SESSION_A = '33333333-3333-4333-8333-333333333333'
const SESSION_B = '44444444-4444-4444-8444-444444444444'
const CLIENT_A = '55555555-5555-4555-8555-555555555555'
const CLIENT_B = '66666666-6666-4666-8666-666666666666'
const ISSUER = `${UGO_MCP_TEST_SUPABASE_URL}/auth/v1`
const NOW = Date.parse('2026-12-18T00:00:00Z')

function claims(overrides = {}) {
  return {
    sub: USER_A,
    session_id: SESSION_A,
    client_id: CLIENT_A,
    role: 'authenticated',
    iss: ISSUER,
    aud: 'authenticated',
    iat: Math.floor((NOW - 60 * 1000) / 1000),
    exp: Math.floor((NOW + 60 * 60 * 1000) / 1000),
    ...overrides,
  }
}

function options(overrides = {}) {
  return {
    allowedClientIds: new Set([CLIENT_A]),
    issuer: ISSUER,
    now: NOW,
    ...overrides,
  }
}

function fakeSupabase({
  profile = { id: USER_A, tipo: 'cliente', activo: true },
  profileError = null,
  profileResult,
  hasProfileResult = false,
  guardData = true,
  guardResult,
  hasGuardResult = false,
  guardError = null,
  guardThrows = null,
} = {}) {
  const calls = []
  const client = {
    async rpc(...args) {
      calls.push({ kind: 'rpc', args })
      if (guardThrows) throw guardThrows
      return hasGuardResult ? guardResult : { data: guardData, error: guardError }
    },
    from(table) {
      calls.push({ kind: 'from', table })
      const query = {
        select() { return query },
        eq() { return query },
        async maybeSingle() {
          calls.push({ kind: 'profile' })
          return hasProfileResult ? profileResult : { data: profile, error: profileError }
        },
      }
      return query
    },
  }
  return { client, calls }
}

async function expectCode(input, code) {
  try {
    const result = typeof input === 'function' ? input() : input
    await result
  } catch (error) {
    assert.ok(error instanceof UgoEdgeAuthError)
    assert.equal(error.code, code)
    return
  }
  assert.fail(`Expected ${code}`)
}

test('valid client session uses the canonical profile and a no-argument guard RPC', async () => {
  const { client, calls } = fakeSupabase()
  const identity = await authorizeUgoRequest({ supabase: client, claims: claims(), ...options() })
  assert.deepEqual(identity, { userId: USER_A, sessionId: SESSION_A, clientId: CLIENT_A, role: 'client' })
  assert.equal(calls[0].kind, 'rpc')
  assert.equal(calls[0].args.length, 1)
  assert.equal(calls[0].args[0], UGO_MCP_SESSION_GUARD_RPC)
})

test('valid provider session derives provider only from the canonical profile', async () => {
  const { client } = fakeSupabase({ profile: { id: USER_A, tipo: 'proveedor', activo: true } })
  const identity = await authorizeUgoRequest({ supabase: client, claims: claims(), ...options() })
  assert.equal(identity.role, 'provider')
})

test('different users and roles cannot share a tool identity', async () => {
  const { client } = fakeSupabase({ profile: { id: USER_B, tipo: 'cliente', activo: true } })
  await expectCode(authorizeUgoRequest({ supabase: client, claims: claims(), ...options() }), 'profile_denied')
  const identity = { userId: USER_A, sessionId: SESSION_A, clientId: CLIENT_A, role: 'client' }
  assert.equal(bindUgoIdentity({ userId: USER_B, role: 'client' }, identity), null)
  assert.equal(bindUgoIdentity({ userId: USER_A, role: 'provider' }, identity), null)
  assert.deepEqual(bindUgoIdentity({ userId: USER_A, role: 'client', serviceId: SESSION_B }, identity), {
    userId: USER_A, role: 'client', serviceId: SESSION_B,
  })
})

test('unauthorized OAuth client is rejected before the session guard', async () => {
  const { client, calls } = fakeSupabase()
  await expectCode(authorizeUgoRequest({
    supabase: client,
    claims: claims({ client_id: CLIENT_B }),
    ...options(),
  }), 'unauthorized_client')
  assert.equal(calls.length, 0)
})

test('deleted session and revoked consent fail closed', async () => {
  for (const guardData of [false]) {
    const { client, calls } = fakeSupabase({ guardData })
    await expectCode(authorizeUgoRequest({ supabase: client, claims: claims(), ...options() }), 'oauth_session_invalid')
    assert.equal(calls.some(call => call.kind === 'profile'), false)
  }
})

test('malformed RPC responses are configuration failures, not false authorization', async () => {
  for (const guardResult of [undefined, null, { data: 'true' }, { data: 1 }, {}]) {
    const { client } = fakeSupabase({ guardResult, hasGuardResult: true })
    await expectCode(authorizeUgoRequest({ supabase: client, claims: claims(), ...options() }), 'session_guard_unavailable')
  }
  await expectCode(() => validateOAuthClaims(claims(), options({ allowedClientIds: [] })), 'oauth_client_allowlist_required')
  await expectCode(() => validateOAuthClaims(claims(), options({ now: Number.NaN })), 'invalid_configuration')
})

test('expired token is rejected before any database call', async () => {
  const { client, calls } = fakeSupabase()
  await expectCode(authorizeUgoRequest({
    supabase: client,
    claims: claims({ exp: Math.floor(NOW / 1000) - 1 }),
    ...options(),
  }), 'token_expired')
  assert.equal(calls.length, 0)
})

test('cross-user and cross-client database bindings fail closed', async () => {
  const crossUser = fakeSupabase({ guardData: false })
  await expectCode(authorizeUgoRequest({
    supabase: crossUser.client,
    claims: claims({ sub: USER_B, session_id: SESSION_B }),
    ...options(),
  }), 'oauth_session_invalid')
  const crossClient = fakeSupabase({ guardData: false })
  await expectCode(authorizeUgoRequest({
    supabase: crossClient.client,
    claims: claims({ client_id: CLIENT_B }),
    ...options({ allowedClientIds: new Set([CLIENT_A, CLIENT_B]) }),
  }), 'oauth_session_invalid')
  // Metadata is not an identity source and cannot elevate the verified user.
  const withMetadata = validateOAuthClaims(claims({
    user_metadata: { role: 'superadmin' },
    app_metadata: { role: 'service_role' },
  }), options())
  assert.equal(withMetadata.userId, USER_A)
})

test('Auth issuer errors and malformed identity claims fail closed', async () => {
  await expectCode(() => validateOAuthClaims(claims({ iss: 'https://other.supabase.co/auth/v1' }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ session_id: 'not-a-uuid' }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ client_id: null }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ role: 'anon' }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ iat: undefined }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ iat: Math.floor(NOW / 1000) + 120 }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ nbf: Math.floor(NOW / 1000) + 120 }), options()), 'invalid_token')
  await expectCode(() => validateOAuthClaims(claims({ aud: ['authenticated', 'other'] }), options()), 'invalid_token')
})

test('missing user-scoped client methods fail closed before any Auth/profile call', async () => {
  for (const supabase of [null, {}, { rpc() {} }, { from() {} }]) {
    await expectCode(
      authorizeUgoRequest({ supabase, claims: claims(), ...options() }),
      'session_guard_unavailable',
    )
  }
})

test('Auth/RPC errors and session-control unavailability never expose tools', async () => {
  const authFailure = fakeSupabase({ guardError: { message: 'Auth unavailable' } })
  await expectCode(authorizeUgoRequest({ supabase: authFailure.client, claims: claims(), ...options() }), 'session_guard_unavailable')
  const networkFailure = fakeSupabase({ guardThrows: new Error('network down') })
  await expectCode(authorizeUgoRequest({ supabase: networkFailure.client, claims: claims(), ...options() }), 'session_guard_unavailable')
  assert.equal(networkFailure.calls.some(call => call.kind === 'profile'), false)
})

test('profile errors, malformed responses, inactive profiles and non-canonical roles fail closed', async () => {
  for (const profileResult of [undefined, null, {}, { error: { message: 'RLS error' } }]) {
    const malformed = fakeSupabase({ profileResult, hasProfileResult: true })
    await expectCode(authorizeUgoRequest({ supabase: malformed.client, claims: claims(), ...options() }), 'profile_unavailable')
  }
  const missing = fakeSupabase({ profileResult: { data: null, error: null }, hasProfileResult: true })
  await expectCode(authorizeUgoRequest({ supabase: missing.client, claims: claims(), ...options() }), 'profile_denied')
  const inactive = fakeSupabase({ profile: { id: USER_A, tipo: 'cliente', activo: false } })
  await expectCode(authorizeUgoRequest({ supabase: inactive.client, claims: claims(), ...options() }), 'profile_denied')
  const wrongRole = fakeSupabase({ profile: { id: USER_A, tipo: 'admin', activo: true } })
  await expectCode(authorizeUgoRequest({ supabase: wrongRole.client, claims: claims(), ...options() }), 'profile_denied')
})

test('allowlist is explicit and never accepts a wildcard', () => {
  assert.deepEqual([...parseAllowedClientIds(`${CLIENT_A},${CLIENT_B}`)], [CLIENT_A, CLIENT_B])
  assert.throws(() => parseAllowedClientIds(''), UgoEdgeAuthError)
  assert.deepEqual([...parseAllowedClientIds('', { allowEmpty: true })], [])
  assert.deepEqual([...parseAllowedClientIds('  ', { allowEmpty: true })], [])
  assert.throws(() => parseAllowedClientIds(` + CLIENT_A + `, UgoEdgeAuthError)
  assert.throws(() => parseAllowedClientIds('*', { allowEmpty: true }), UgoEdgeAuthError)
  assert.throws(() => parseAllowedClientIds('not-a-uuid'), UgoEdgeAuthError)
})

test('Edge, SQL and packaging artifacts preserve the local safety contract', async () => {
  const [edge, config, sql, packaging] = await Promise.all([
    readFile(new URL('../../supabase/functions/ugo-mcp/index.ts', import.meta.url), 'utf8'),
    readFile(new URL('../../supabase/config.toml', import.meta.url), 'utf8'),
    readFile(new URL('../../supabase/migrations/20261218000000_ugo_mcp_oauth_session_guard_v1.sql', import.meta.url), 'utf8'),
    readFile(new URL('../../scripts/prepare-ugo-mcp-edge.mjs', import.meta.url), 'utf8'),
  ])
  assert.match(edge, /pipeline\(/)
  assert.match(edge, /withOAuthProtectedResource\(/)
  assert.match(edge, /withSupabase\(\{/)
  assert.match(edge, /auth: "user"/)
  assert.match(edge, /claims: context\.jwtClaims/)
  assert.match(edge, /secretKeys: \{\}/)
  assert.match(edge, /createMcpHandler\(/)
  assert.match(edge, /allowWrites: false/)
  assert.match(edge, /\.\/vendor\/ugo-actions\/src\/server\.js/)
  assert.doesNotMatch(edge, /context\.supabaseAdmin|createAdminClient|SUPABASE_SERVICE_ROLE_KEY/)
  assert.equal((config.match(/\[functions\./g) || []).length, 1)
  assert.match(config, /\[functions\.ugo-mcp\]/)
  assert.match(config, /verify_jwt = false/)
  for (const fragment of ['auth.sessions', 'auth.oauth_consents', 'auth.oauth_clients', 'auth.users', 'auth.jwt()', 'oauth_client_id', 'not_after', 'revoked_at', 'banned_until', 'deleted_at', 'timebox_seconds', 'inactivity_seconds', 'allow_low_aal_seconds', 'v_iat', 'v_nbf', "set search_path = ''", 'security definer']) {
    assert.ok(sql.includes(fragment), fragment)
  }
  assert.doesNotMatch(sql, /p_user_id|p_session_id|p_client_id/)
  assert.doesNotMatch(sql, /insert\s+into\s+public\.ugo_mcp_oauth_session_policy_v1/i)
  assert.match(sql, /v_timebox_seconds < 0/)
  assert.match(packaging, /mcp\/ugo-actions\/src/)
  assert.match(packaging, /vendor\/ugo-actions\/src/)
})

test('publishable-key guard rejects service-role and malformed JWT keys', () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const serviceJwt = `${encode({ alg: 'HS256' })}.${encode({ role: 'service_role' })}.signature`
  const anonymousJwt = `${encode({ alg: 'HS256' })}.${encode({ role: 'anon' })}.signature`
  assert.equal(assertPublishableKey(anonymousJwt), anonymousJwt)
  assert.throws(() => assertPublishableKey(serviceJwt), /publishable/)
  assert.throws(() => assertPublishableKey('sb_secret_synthetic'), /publishable/)
  assert.throws(() => assertPublishableKey('a.b.c'), /mal formada/)
})
