import test from 'node:test'
import assert from 'node:assert/strict'
import { createConfirmationManager } from '../src/confirmation.js'

// Local model only: independent manager instances stand in for independent
// isolates. These tests make no network requests and do not deploy anything.
const SECRET_A = Buffer.alloc(32, 11)
const SECRET_B = Buffer.alloc(32, 22)
const PRINCIPAL = {
  kind: 'http', token: 'token', clientId: 'client', userId: 'user', sessionId: 'session',
}
const OTHER_PRINCIPAL = { ...PRINCIPAL, token: 'other-token' }
const TOOL = 'ugo_send_service_message'
const INPUT = { serviceId: 'service-1', content: 'synthetic' }

function manager(secret = SECRET_A, ttlSeconds = 300) {
  return createConfirmationManager({ secret, ttlSeconds })
}

test('one manager enforces identity, exact arguments, expiry and one consumption', async () => {
  const local = manager()
  const state = await local.begin({ tool: TOOL, input: INPUT, principal: PRINCIPAL })
  await assert.rejects(() => local.verify(state, OTHER_PRINCIPAL), /invalid_confirmation_state/)
  const payload = await local.verify(state, PRINCIPAL)
  assert.throws(
    () => local.consumeVerified(payload, {
      tool: TOOL, input: { ...INPUT, content: 'changed' }, principal: PRINCIPAL,
    }),
    /confirmation_operation_mismatch/
  )
  assert.equal(local.consumeVerified(payload, { tool: TOOL, input: INPUT, principal: PRINCIPAL }), true)
  assert.throws(
    () => local.consumeVerified(payload, { tool: TOOL, input: INPUT, principal: PRINCIPAL }),
    /invalid_confirmation_state/
  )

  const expired = manager(SECRET_A, -1)
  const expiredState = await expired.begin({ tool: TOOL, input: INPUT, principal: PRINCIPAL })
  await assert.rejects(() => expired.verify(expiredState, PRINCIPAL))
})

test('independent managers with the same key do not share a valid pending confirmation', async () => {
  const issuer = manager()
  const otherIsolate = manager()
  const state = await issuer.begin({ tool: TOOL, input: INPUT, principal: PRINCIPAL })
  await assert.rejects(() => otherIsolate.verify(state, PRINCIPAL), /invalid_confirmation_state/)
})

test('independent managers with different keys also reject the state', async () => {
  const issuer = manager()
  const otherIsolate = manager(SECRET_B)
  const state = await issuer.begin({ tool: TOOL, input: INPUT, principal: PRINCIPAL })
  await assert.rejects(() => otherIsolate.verify(state, PRINCIPAL))
})
