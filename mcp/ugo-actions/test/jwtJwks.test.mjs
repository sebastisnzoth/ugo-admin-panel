import test from 'node:test'
import assert from 'node:assert/strict'
import { createSign, generateKeyPairSync } from 'node:crypto'
import { JwtSecurityError, verifyJwtWithJwks } from '../src/jwtJwks.js'

const NOW = 1_800_000_000
const ISSUER = 'https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1'
const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '44444444-4444-4444-8444-444444444444'
const CLIENT_A = '22222222-2222-4222-8222-222222222222'
const CLIENT_B = '66666666-6666-4666-8666-666666666666'
const SESSION_A = '33333333-3333-4333-8333-333333333333'
const SESSION_B = '55555555-5555-4555-8555-555555555555'
const KEY_ID = 'test-rsa-key'

function makeKey(modulusLength = 2048) {
  return generateKeyPairSync('rsa', {
    modulusLength,
    publicKeyEncoding: { format: 'jwk' },
    privateKeyEncoding: { format: 'pem', type: 'pkcs8' },
  })
}

const primary = makeKey()
const secondary = makeKey()
const primaryJwk = { ...primary.publicKey, kid: KEY_ID, alg: 'RS256', use: 'sig' }
const jwks = { keys: [primaryJwk] }

function claims(overrides = {}) {
  return {
    sub: USER_A,
    user_id: USER_A,
    role: 'authenticated',
    aud: 'authenticated',
    iss: ISSUER,
    session_id: SESSION_A,
    client_id: CLIENT_A,
    iat: NOW - 10,
    exp: NOW + 3600,
    scope: 'openid profile',
    ...overrides,
  }
}

function sign(payload, { key = primary.privateKey, kid = KEY_ID, alg = 'RS256', header = {} } = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url')
  const input = `${encode({ alg, kid, typ: 'JWT', ...header })}.${encode(payload)}`
  const signer = createSign('RSA-SHA256')
  signer.update(input, 'utf8')
  signer.end()
  return `${input}.${signer.sign(key).toString('base64url')}`
}

function verify(token, options = {}) {
  return verifyJwtWithJwks({
    token,
    jwks,
    issuer: ISSUER,
    now: () => NOW,
    ...options,
  })
}

function expectCode(code, callback) {
  assert.throws(callback, error => error instanceof JwtSecurityError && error.code === code)
}

test('accepts a valid RS256 signed JWT and verifies its claims', () => {
  const token = sign(claims())
  const verified = verify(token)
  assert.equal(verified.sub, USER_A)
  assert.equal(verified.session_id, SESSION_A)
  assert.equal(verified.client_id, CLIENT_A)
})

test('accepts a single-element audience array without weakening audience checks', () => {
  const verified = verify(sign(claims({ aud: ['authenticated'] })))
  assert.deepEqual(verified.aud, ['authenticated'])
})

test('rejects a signature made by a different private key', () => {
  expectCode('invalid_signature', () => verify(sign(claims(), { key: secondary.privateKey })))
})

test('rejects a payload changed after signing', () => {
  const token = sign(claims())
  const [header, payload, signature] = token.split('.')
  const changed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  changed.sub = USER_B
  const tampered = `${header}.${Buffer.from(JSON.stringify(changed)).toString('base64url')}.${signature}`
  expectCode('invalid_signature', () => verify(tampered))
})

test('rejects an unknown kid', () => {
  expectCode('unknown_kid', () => verify(sign(claims(), { kid: 'unknown-key' })))
})

test('rejects an unexpected issuer and audience', () => {
  expectCode('invalid_issuer', () => verify(sign(claims({ iss: 'https://evil.example/auth/v1' }))))
  expectCode('invalid_audience', () => verify(sign(claims({ aud: 'other' }))))
  expectCode('invalid_audience', () => verify(sign(claims({ aud: ['authenticated', 'other'] }))))
})

test('rejects expired tokens and future iat beyond the allowed clock tolerance', () => {
  expectCode('token_expired', () => verify(sign(claims({ iat: NOW - 100, exp: NOW - 1 }))))
  expectCode('invalid_temporality', () => verify(sign(claims({ iat: NOW + 61 }))))
  expectCode('invalid_temporality', () => verify(sign(claims({ iat: NOW + 3600, exp: NOW + 3600 }))))
})

test('rejects an unapproved algorithm even when the RSA signature is present', () => {
  expectCode('invalid_algorithm', () => verify(sign(claims(), { alg: 'HS256' })))
  expectCode('invalid_algorithm', () => verify(sign(claims(), { alg: 'none' })))
})

test('fails closed for invalid or ambiguous JWKS documents', () => {
  const token = sign(claims())
  expectCode('invalid_jwks', () => verify(token, { jwks: { keys: [] } }))
  expectCode('invalid_jwks', () => verify(token, { jwks: { keys: [primaryJwk, primaryJwk] } }))
  expectCode('invalid_jwks', () => verify(token, { jwks: { keys: [{ ...primaryJwk, n: 'not-a-key' }] } }))
  const weak = makeKey(1024)
  expectCode('invalid_jwks', () => verify(token, {
    jwks: { keys: [{ ...weak.publicKey, kid: KEY_ID, alg: 'RS256', use: 'sig' }] },
  }))
})

test('verifies two independent synthetic identities without mixing their claims', () => {
  const tokenA = sign(claims())
  const tokenB = sign(claims({
    sub: USER_B,
    user_id: USER_B,
    session_id: SESSION_B,
    client_id: CLIENT_B,
  }))
  const verifiedA = verify(tokenA)
  const verifiedB = verify(tokenB)
  assert.equal(verifiedA.user_id, USER_A)
  assert.equal(verifiedB.user_id, USER_B)
  assert.notEqual(verifiedA.session_id, verifiedB.session_id)
  assert.notEqual(verifiedA.client_id, verifiedB.client_id)
})
