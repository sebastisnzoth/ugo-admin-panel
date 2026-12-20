import test from 'node:test'
import assert from 'node:assert/strict'
import { createUgoActionsServer } from '../src/server.js'

const USER_A = '11111111-1111-4111-8111-111111111111'
const USER_B = '22222222-2222-4222-8222-222222222222'
const ENV = {
  UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key',
  UGO_MCP_USER_ACCESS_TOKEN: 'synthetic-user-token',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
}

function tools(server) {
  return server._registeredTools
}

test('identity binding rejects cross-user input before a read callback', async () => {
  let fetchCalls = 0
  const server = createUgoActionsServer({
    env: ENV,
    fetchImpl: async () => { fetchCalls += 1; throw new Error('must not fetch') },
    bindIdentity: input => input?.userId === USER_A && input?.role === 'client' ? input : null,
  })
  try {
    const result = await tools(server).ugo_get_current_job.handler(
      { userId: USER_B, role: 'client' },
      { mcpReq: {} },
    )
    assert.equal(result.isError, true)
    assert.equal(result.content[0].text.includes('identity_mismatch'), true)
    assert.equal(fetchCalls, 0)
  } finally {
    await server.close()
  }
})

test('identity binding rejects a role mismatch before mutation confirmation', async () => {
  const server = createUgoActionsServer({
    env: ENV,
    allowWrites: true,
    bindIdentity: input => input?.userId === USER_A && input?.role === 'provider' ? input : null,
  })
  try {
    const result = await tools(server).ugo_create_service_request.handler(
      { userId: USER_A, role: 'client', requestId: USER_B },
      { mcpReq: {} },
    )
    assert.equal(result.isError, true)
    assert.equal(result.content[0].text.includes('identity_mismatch'), true)
    assert.equal(result.content[0].text.includes('confirmation_manager_required'), false)
  } finally {
    await server.close()
  }
})

test('tools without identity fields retain their canonical behavior', async () => {
  const server = createUgoActionsServer({
    env: ENV,
    bindIdentity: input => input,
  })
  try {
    const result = await tools(server).ugo_ping.handler({}, { mcpReq: {} })
    assert.equal(result.isError, undefined)
    assert.match(result.content[0].text, /UGO Actions MCP OK/)
  } finally {
    await server.close()
  }
})
