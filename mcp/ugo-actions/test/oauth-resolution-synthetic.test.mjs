// SYNTHETIC ONLY — OAuth resolution test matrix.
//
// This file does not modify production source and does not contact Supabase.
// The officialAuth helper is a small control-flow model of the branches inspected
// in supabase/auth v2.200.0; it is not an execution of the Go server. Candidate
// A/B verifiers live here only to compare designs. A test named "known-gap"
// characterizes a missing security check; it is NOT a security PASS.
//
// Current-verifier fixtures deliberately use legacy grant fields so the existing
// code can be exercised. They do NOT assert that Supabase exposes those fields.
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { verifyJwtWithJwks } from '../src/jwtJwks.js'
import { createUgoMcpTokenVerifier } from '../src/http.js'

const NOW = Math.floor(Date.now() / 1000)
const ISSUER = 'https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1'
const SUPABASE_URL = 'https://tmossnqfwfwjrtzwcbmm.supabase.co'
const JWKS_URL = `${SUPABASE_URL}/auth/v1/.well-known/jwks.json`
const USER_URL = `${SUPABASE_URL}/auth/v1/user`
const GRANTS_URL = `${SUPABASE_URL}/auth/v1/user/oauth/grants`
const USERINFO_URL = `${SUPABASE_URL}/auth/v1/oauth/userinfo`
const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '44444444-4444-4444-8444-444444444444'
const CLIENT_A = '22222222-2222-4222-8222-222222222222'
const CLIENT_B = '66666666-6666-4666-8666-666666666666'
const SESSION_A = '33333333-3333-4333-8333-333333333333'
const SESSION_B = '55555555-5555-4555-8555-555555555555'
const NIL_UUID = '00000000-0000-0000-0000-000000000000'
const KEY_ID = 'oauth-resolution-synthetic-key'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function makeKey() {
  return generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { format: 'jwk' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
}

const primary = makeKey()
const other = makeKey()
const jwks = { keys: [{ ...primary.publicKey, kid: KEY_ID, alg: 'RS256', use: 'sig' }] }
const env = {
  UGO_MCP_SUPABASE_URL: SUPABASE_URL,
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
  UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp',
  UGO_MCP_ALLOWED_HOSTS: 'ugo.test',
}

function sign(payload, { key = primary.privateKey, kid = KEY_ID, alg = 'RS256' } = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = `${encode({ alg, kid, typ: 'JWT' })}.${encode(payload)}`
  const signer = createSign('RSA-SHA256')
  signer.update(input, 'utf8')
  signer.end()
  return `${input}.${signer.sign(key).toString('base64url')}`
}

function claims(overrides = {}) {
  // user_id is a legacy fixture field, not an official access-token requirement.
  return {
    sub: USER_A,
    user_id: USER_A,
    role: 'authenticated',
    aud: 'authenticated',
    iss: ISSUER,
    email: 'synthetic@example.invalid',
    phone: '',
    aal: 'aal1',
    is_anonymous: false,
    session_id: SESSION_A,
    client_id: CLIENT_A,
    iat: NOW - 10,
    exp: NOW + 3600,
    scope: 'openid profile',
    ...overrides,
  }
}

function withoutUserId(overrides = {}) {
  const value = claims(overrides)
  delete value.user_id
  return value
}

function verifyJwt(token, keys = jwks, now = NOW) {
  return verifyJwtWithJwks({
    token,
    jwks: keys,
    issuer: ISSUER,
    audience: 'authenticated',
    now: () => now,
  })
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function bearerFrom(options) {
  const headers = options?.headers || {}
  const value = headers.authorization || headers.Authorization || ''
  return value.replace(/^Bearer\s+/i, '')
}

function assertUuid(value, label) {
  if (typeof value !== 'string' || !UUID_RE.test(value)) {
    const error = new Error(`${label} inválido`)
    error.code = 'invalid_token'
    throw error
  }
  return value
}

function legacyGrant(userId = USER_A, sessionId = SESSION_A, clientId = CLIENT_A) {
  return {
    client: { id: clientId },
    user_id: userId,
    session_id: sessionId,
    scopes: ['openid', 'profile'],
  }
}

function officialGrant(clientId = CLIENT_A) {
  return {
    client: { id: clientId },
    scopes: ['openid', 'profile'],
    granted_at: '2026-12-18T00:00:00.000Z',
  }
}

// Fixture for the existing verifier. It is intentionally not the officialAuth
// helper: the existing verifier expects fields that the official grant response
// does not expose, and this fixture makes that distinction executable.
function currentVerifier({
  grants = [legacyGrant()],
  user = { id: USER_A, role: 'authenticated' },
  jwksDocument = jwks,
  failure = null,
} = {}) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const target = String(url)
    calls.push({ target, options })
    if (target === JWKS_URL) {
      if (failure === 'jwks-network') throw new Error('synthetic JWKS network failure')
      if (failure === 'jwks-http') return jsonResponse({ message: 'synthetic JWKS unavailable' }, 503)
      return jsonResponse(jwksDocument)
    }
    if (target === GRANTS_URL) {
      if (failure === 'grants-403') {
        return jsonResponse({ error_code: 'session_not_found', msg: 'synthetic revoked session' }, 403)
      }
      return jsonResponse(grants)
    }
    if (target === USER_URL) {
      if (failure === 'user-network') throw new Error('synthetic Auth network failure')
      if (failure === 'user-500') return jsonResponse({ message: 'synthetic Auth failure' }, 500)
      return jsonResponse(user)
    }
    throw new Error(`unexpected synthetic fetch ${target}`)
  }
  return {
    calls,
    verify: createUgoMcpTokenVerifier({ env, fetchImpl }),
  }
}

const defaultUsers = [
  { id: USER_A, role: 'authenticated', banned: false },
  { id: USER_B, role: 'authenticated', banned: false },
]
const defaultSessions = [
  { id: SESSION_A, userId: USER_A, clientId: CLIENT_A, scopes: 'openid profile' },
  { id: SESSION_B, userId: USER_B, clientId: CLIENT_B, scopes: 'openid profile' },
]

// A control-flow model of authenticateBearerToken in v2.200.0. In particular,
// it deliberately does NOT add comparisons that the inspected Go middleware did
// not make: session.userId == sub, session.clientId == client_id, consent state,
// or Session.CheckValidity. Those omissions are the subject of known-gap tests.
function officialAuth({
  users = defaultUsers,
  sessions = defaultSessions,
  failures = {},
  jwksDocument = jwks,
} = {}) {
  const userMap = new Map(users.map(user => [user.id, { ...user }]))
  const sessionMap = new Map(sessions.map(session => [session.id, { ...session }]))
  const consentMap = new Map([
    [`${USER_A}:${CLIENT_A}`, { revoked: false }],
    [`${USER_B}:${CLIENT_B}`, { revoked: false }],
  ])
  const calls = []
  let now = NOW

  function authenticate(token) {
    const verified = verifyJwt(token, jwksDocument, now)
    const user = userMap.get(verified.sub)
    if (!user) return { error: 'user_not_found' }
    let session = null
    if (verified.session_id && verified.session_id !== NIL_UUID) {
      session = sessionMap.get(verified.session_id)
      if (!session) return { error: 'session_not_found' }
    }
    if (verified.client_id && !session) return { error: 'session_required' }
    if (user.banned) return { error: 'user_banned' }
    // Intentional parity with the inspected middleware: no user/session/client
    // equality check, no consent lookup, and no CheckValidity call here.
    return { verified, user, session }
  }

  function userInfo(result) {
    const response = { sub: result.user.id }
    if (!result.session) return response
    const scopes = String(result.session.scopes || '').split(/\s+/)
    if (scopes.includes('email')) response.email = 'synthetic@example.invalid'
    if (scopes.includes('profile')) response.name = 'Synthetic User'
    return response
  }

  const fetchImpl = async (url, options = {}) => {
    const target = String(url)
    calls.push({ target, options })
    if (target === JWKS_URL) {
      if (failures.jwks === 'network') throw new Error('synthetic JWKS network failure')
      if (failures.jwks === 'http') return jsonResponse({ message: 'synthetic JWKS unavailable' }, 503)
      return jsonResponse(jwksDocument)
    }
    const token = bearerFrom(options)
    if (target === USER_URL || target === USERINFO_URL) {
      const endpoint = target === USER_URL ? 'user' : 'userinfo'
      if (failures[endpoint] === 'network') throw new Error(`synthetic ${endpoint} network failure`)
      if (failures[endpoint] === 'http') return jsonResponse({ message: `synthetic ${endpoint} failure` }, 500)
      let result
      try {
        result = authenticate(token)
      } catch {
        return jsonResponse({ error_code: 'bad_jwt' }, 403)
      }
      if (result.error) return jsonResponse({ error_code: result.error }, 403)
      if (target === USER_URL) return jsonResponse(result.user)
      return jsonResponse(userInfo(result))
    }
    if (target === GRANTS_URL) {
      let result
      try {
        result = authenticate(token)
      } catch {
        return jsonResponse({ error_code: 'bad_jwt' }, 403)
      }
      if (result.error) return jsonResponse({ error_code: result.error }, 403)
      // requireAuthentication rejects OAuth client sessions in v2.200.0.
      if (result.session?.clientId) {
        return jsonResponse({ error_code: 'no_authorization' }, 403)
      }
      return jsonResponse([])
    }
    throw new Error(`unexpected synthetic fetch ${target}`)
  }

  return {
    calls,
    fetchImpl,
    revokeGrant(userId, clientId) {
      consentMap.set(`${userId}:${clientId}`, { revoked: true })
      for (const [id, session] of sessionMap) {
        if (session.userId === userId && session.clientId === clientId) sessionMap.delete(id)
      }
    },
    revokeConsentOnly(userId, clientId) {
      consentMap.set(`${userId}:${clientId}`, { revoked: true })
    },
    removeSession(sessionId) {
      sessionMap.delete(sessionId)
    },
    setNow(value) {
      now = value
    },
  }
}

// Test-only candidate designs. They intentionally do not claim to be a complete
// production verifier. A = signed JWT + /user; B = A + /oauth/userinfo.
// Both require sub/session_id/client_id locally and an exact client allowlist;
// neither infers a grant or session binding from UUIDs.
async function verifyCandidate(token, {
  mode = 'A',
  fetchImpl,
  now = NOW,
  allowedClients = [CLIENT_A, CLIENT_B],
} = {}) {
  if (!['A', 'B'].includes(mode)) throw new Error('unknown candidate mode')
  const jwksResponse = await fetchImpl(JWKS_URL, {
    headers: { accept: 'application/json', apikey: env.UGO_MCP_SUPABASE_PUBLISHABLE_KEY },
  })
  if (!jwksResponse.ok) throw new Error('JWKS unavailable')
  const claims = verifyJwt(token, await jwksResponse.json(), now)
  const userId = assertUuid(claims.sub, 'sub')
  const sessionId = assertUuid(claims.session_id, 'session_id')
  const clientId = assertUuid(claims.client_id, 'client_id')
  if (claims.role !== 'authenticated' || !allowedClients.includes(clientId)) {
    const error = new Error('token policy rejected')
    error.code = 'invalid_token'
    throw error
  }
  const headers = {
    accept: 'application/json',
    apikey: env.UGO_MCP_SUPABASE_PUBLISHABLE_KEY,
    authorization: `Bearer ${token}`,
  }
  const userResponse = await fetchImpl(USER_URL, { headers })
  if (!userResponse.ok) throw new Error('Auth user rejected')
  const user = await userResponse.json()
  if (user.id !== userId || user.role === 'service_role' || user.app_metadata?.role === 'service_role') {
    const error = new Error('user mismatch')
    error.code = 'invalid_token'
    throw error
  }
  let userinfo = null
  if (mode === 'B') {
    const userinfoResponse = await fetchImpl(USERINFO_URL, { headers })
    if (!userinfoResponse.ok) throw new Error('Auth UserInfo rejected')
    userinfo = await userinfoResponse.json()
    if (userinfo.sub !== userId) {
      const error = new Error('UserInfo mismatch')
      error.code = 'invalid_token'
      throw error
    }
  }
  return { accepted: true, userId, sessionId, clientId, userinfo }
}

async function rejectsCode(promise, code) {
  await assert.rejects(promise, error => error?.code === code)
}

test('SYNTHETIC JWT: two official-shaped identities verify without user_id', () => {
  const tokenA = sign(withoutUserId())
  const tokenB = sign(withoutUserId({ sub: USER_B, session_id: SESSION_B, client_id: CLIENT_B }))
  const verifiedA = verifyJwt(tokenA)
  const verifiedB = verifyJwt(tokenB)
  assert.equal(verifiedA.sub, USER_A)
  assert.equal(verifiedB.sub, USER_B)
  assert.equal(verifiedA.session_id, SESSION_A)
  assert.equal(verifiedB.session_id, SESSION_B)
  assert.equal(verifiedA.client_id, CLIENT_A)
  assert.equal(verifiedB.client_id, CLIENT_B)
  assert.equal('user_id' in verifiedA, false)
})

test('SYNTHETIC candidates A/B: two matching identities and no user_id claim', async () => {
  const auth = officialAuth()
  for (const mode of ['A', 'B']) {
    const resultA = await verifyCandidate(sign(withoutUserId()), { mode, fetchImpl: auth.fetchImpl })
    const resultB = await verifyCandidate(sign(withoutUserId({
      sub: USER_B,
      session_id: SESSION_B,
      client_id: CLIENT_B,
    })), { mode, fetchImpl: auth.fetchImpl })
    assert.equal(resultA.userId, USER_A)
    assert.equal(resultB.userId, USER_B)
    assert.equal(resultA.sessionId, SESSION_A)
    assert.equal(resultB.sessionId, SESSION_B)
    assert.equal(resultA.clientId, CLIENT_A)
    assert.equal(resultB.clientId, CLIENT_B)
  }
})

test('SYNTHETIC current verifier: two legacy fixtures remain isolated (not an official grant contract)', async () => {
  const verifierA = currentVerifier({ grants: [legacyGrant()] })
  const verifierB = currentVerifier({
    grants: [legacyGrant(USER_B, SESSION_B, CLIENT_B)],
    user: { id: USER_B, role: 'authenticated' },
  })
  const authA = await verifierA.verify(sign(claims()))
  const authB = await verifierB.verify(sign(claims({
    sub: USER_B,
    user_id: USER_B,
    session_id: SESSION_B,
    client_id: CLIENT_B,
  })))
  assert.equal(authA.extra.userId, USER_A)
  assert.equal(authB.extra.userId, USER_B)
  assert.notEqual(authA.clientId, authB.clientId)
})

test('SYNTHETIC current verifier: cross-user and cross-client legacy bindings are rejected', async () => {
  const crossUser = currentVerifier({
    grants: [legacyGrant(USER_A, SESSION_A, CLIENT_A)],
    user: { id: USER_B, role: 'authenticated' },
  })
  await rejectsCode(crossUser.verify(sign(claims({
    sub: USER_B,
    user_id: USER_B,
    session_id: SESSION_B,
    client_id: CLIENT_A,
  }))), 'invalid_token')

  const crossClient = currentVerifier({ grants: [legacyGrant()] })
  await rejectsCode(crossClient.verify(sign(claims({ client_id: CLIENT_B }))), 'invalid_token')
})

test('SYNTHETIC known-gap: candidates A/B do not detect a cross-user session in the official-shaped middleware', async () => {
  const auth = officialAuth()
  const token = sign(withoutUserId({
    sub: USER_A,
    session_id: SESSION_B,
    client_id: CLIENT_B,
  }))
  for (const mode of ['A', 'B']) {
    const result = await verifyCandidate(token, { mode, fetchImpl: auth.fetchImpl })
    assert.equal(result.accepted, true)
    assert.equal(result.userId, USER_A)
    assert.equal(result.sessionId, SESSION_B)
  }
})

test('SYNTHETIC known-gap: candidates A/B do not detect a cross-client session in the official-shaped middleware', async () => {
  const auth = officialAuth()
  const token = sign(withoutUserId({ sub: USER_A, session_id: SESSION_A, client_id: CLIENT_B }))
  for (const mode of ['A', 'B']) {
    const result = await verifyCandidate(token, { mode, fetchImpl: auth.fetchImpl })
    assert.equal(result.accepted, true)
    assert.equal(result.clientId, CLIENT_B)
    assert.equal(result.sessionId, SESSION_A)
  }
})

test('SYNTHETIC candidates A/B: missing session is rejected by Auth', async () => {
  const auth = officialAuth({ sessions: [] })
  for (const mode of ['A', 'B']) {
    await assert.rejects(() => verifyCandidate(sign(claims()), { mode, fetchImpl: auth.fetchImpl }))
  }
})

test('SYNTHETIC candidates A/B: grant revocation that deletes sessions is detected by Auth', async () => {
  const auth = officialAuth()
  auth.revokeGrant(USER_A, CLIENT_A)
  for (const mode of ['A', 'B']) {
    await assert.rejects(() => verifyCandidate(sign(claims()), { mode, fetchImpl: auth.fetchImpl }))
  }
})

test('SYNTHETIC known-gap: candidates A/B do not inspect consent state when only consent is revoked', async () => {
  const auth = officialAuth()
  auth.revokeConsentOnly(USER_A, CLIENT_A)
  for (const mode of ['A', 'B']) {
    const result = await verifyCandidate(sign(claims()), { mode, fetchImpl: auth.fetchImpl })
    assert.equal(result.accepted, true)
  }
})

test('SYNTHETIC candidates A/B: expiration and invalid signature fail before Auth user lookup', async () => {
  for (const mode of ['A', 'B']) {
    const expiredAuth = officialAuth()
    await assert.rejects(() => verifyCandidate(sign(claims({
      iat: NOW - 100,
      exp: NOW - 1,
    })), { mode, fetchImpl: expiredAuth.fetchImpl }))
    assert.equal(expiredAuth.calls.some(call => call.target === USER_URL), false)

    const signatureAuth = officialAuth()
    await assert.rejects(() => verifyCandidate(sign(claims(), { key: other.privateKey }), {
      mode,
      fetchImpl: signatureAuth.fetchImpl,
    }))
    assert.equal(signatureAuth.calls.some(call => call.target === USER_URL), false)
  }
})

test('SYNTHETIC candidates A/B: Auth HTTP and network failures fail closed', async () => {
  for (const mode of ['A', 'B']) {
    const failuresByMode = mode === 'A'
      ? [{ user: 'http' }, { user: 'network' }]
      : [
          { user: 'http' },
          { user: 'network' },
          { userinfo: 'http' },
          { userinfo: 'network' },
        ]
    for (const failures of failuresByMode) {
      const auth = officialAuth({ failures })
      await assert.rejects(() => verifyCandidate(sign(claims()), { mode, fetchImpl: auth.fetchImpl }))
    }
  }
})

test('SYNTHETIC current verifier: JWKS HTTP and network failures fail closed', async () => {
  for (const failure of ['jwks-http', 'jwks-network']) {
    const { verify, calls } = currentVerifier({ failure })
    await rejectsCode(verify(sign(claims())), 'invalid_jwks')
    assert.equal(calls.length, 1)
  }
})

test('SYNTHETIC current verifier: official grant shape is insufficient for the current binding selector', async () => {
  const grant = officialGrant()
  assert.equal('user_id' in grant, false)
  assert.equal('session_id' in grant, false)
  const { verify } = currentVerifier({ grants: [grant] })
  await rejectsCode(verify(sign(claims())), 'oauth_binding_unavailable')
})

test('SYNTHETIC current verifier: official grants route rejects the OAuth bearer', async () => {
  const auth = officialAuth()
  const verify = createUgoMcpTokenVerifier({ env, fetchImpl: auth.fetchImpl })
  await rejectsCode(verify(sign(claims())), 'invalid_token')
  assert.ok(auth.calls.some(call => call.target === GRANTS_URL))
})

test('SYNTHETIC current verifier: missing user_id is still a current verifier blocker', async () => {
  const { verify } = currentVerifier()
  await rejectsCode(verify(sign(withoutUserId())), 'invalid_token')
})

test('SYNTHETIC current verifier: simulated revoked session and empty grants are rejected', async () => {
  const revokedSession = currentVerifier({ failure: 'grants-403' })
  await rejectsCode(revokedSession.verify(sign(claims())), 'invalid_token')
  const emptyGrants = currentVerifier({ grants: [] })
  await rejectsCode(emptyGrants.verify(sign(claims())), 'invalid_token')
})
