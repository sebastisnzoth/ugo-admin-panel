import test from 'node:test'
import assert from 'node:assert/strict'
import { OAuthBindingError, selectAuthoritativeOAuthGrant } from '../src/oauthBinding.js'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '44444444-4444-4444-8444-444444444444'
const CLIENT_A = '22222222-2222-4222-8222-222222222222'
const CLIENT_B = '66666666-6666-4666-8666-666666666666'
const SESSION_A = '33333333-3333-4333-8333-333333333333'
const SESSION_B = '55555555-5555-4555-8555-555555555555'

function grant({
  userId = USER_A,
  sessionId = SESSION_A,
  clientId = CLIENT_A,
  ...extra
} = {}) {
  return { client: { id: clientId }, user_id: userId, session_id: sessionId, scopes: ['profile'], ...extra }
}

function select({ grants, userId = USER_A, sessionId = SESSION_A, clientId = CLIENT_A }) {
  return selectAuthoritativeOAuthGrant({ grants, userId, sessionId, clientId })
}

function expectCode(code, callback) {
  assert.throws(callback, error => error instanceof OAuthBindingError && error.code === code)
}

test('selects exactly one grant when all authoritative principals match', () => {
  const expected = grant()
  assert.equal(select({ grants: [expected] }), expected)
})

test('fails closed when session_id or user_id is absent from the grant', () => {
  const noSession = grant()
  delete noSession.session_id
  expectCode('oauth_binding_unavailable', () => select({ grants: [noSession] }))
  const noUser = grant()
  delete noUser.user_id
  expectCode('oauth_binding_unavailable', () => select({ grants: [noUser] }))
  const metadataOnly = grant()
  delete metadataOnly.user_id
  delete metadataOnly.session_id
  metadataOnly.user_metadata = { user_id: USER_A, session_id: SESSION_A }
  expectCode('oauth_binding_unavailable', () => select({ grants: [metadataOnly] }))
})

test('rejects inconsistent session and client binding', () => {
  expectCode('oauth_binding_mismatch', () => select({
    grants: [grant({ sessionId: SESSION_B })],
  }))
  expectCode('grant_revoked', () => select({
    grants: [grant({ clientId: CLIENT_B })],
    clientId: CLIENT_A,
  }))
})

test('rejects a revoked grant and a cross-user grant', () => {
  expectCode('grant_revoked', () => select({ grants: [] }))
  expectCode('grant_revoked', () => select({ grants: [grant({ revoked: true })] }))
  expectCode('oauth_binding_mismatch', () => select({
    grants: [grant({ userId: USER_B, sessionId: SESSION_B })],
  }))
})

test('keeps two independent identities isolated and selectable', () => {
  const grantA = grant()
  const grantB = grant({ userId: USER_B, sessionId: SESSION_B, clientId: CLIENT_B })
  const selectedA = select({ grants: [grantA, grantB] })
  const selectedB = select({
    grants: [grantA, grantB],
    userId: USER_B,
    sessionId: SESSION_B,
    clientId: CLIENT_B,
  })
  assert.equal(selectedA.user_id, USER_A)
  assert.equal(selectedB.user_id, USER_B)
  assert.notEqual(selectedA.session_id, selectedB.session_id)
  assert.notEqual(selectedA.client?.id, selectedB.client?.id)
})

test('rejects ambiguous or malformed authoritative responses', () => {
  expectCode('oauth_binding_ambiguous', () => select({ grants: [grant(), grant()] }))
  expectCode('invalid_grants', () => select({ grants: null }))
  expectCode('oauth_binding_unavailable', () => select({
    grants: [grant(), { client: { id: CLIENT_A }, scopes: ['profile'] }],
  }))
})
