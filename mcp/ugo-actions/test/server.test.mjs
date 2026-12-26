import test from 'node:test'
import assert from 'node:assert/strict'
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from '../src/server.js'
import { createConfirmationManager } from '../src/confirmation.js'
import { createLocalConfirmationStore } from '../src/localConfirmationStore.js'

const ENV = {
  UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  UGO_MCP_USER_ACCESS_TOKEN: 'user-token',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
}
const PRINCIPAL = { kind: 'test', token: 'user-token' }
const USER_ID = '11111111-1111-4111-8111-111111111111'
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const MESSAGE_ID = '55555555-5555-4555-8555-555555555555'
const CONFIRMATION_SECRET = Buffer.alloc(32, 0x11)

function createTestConfirmationManager() {
  return createConfirmationManager({
    store: createLocalConfirmationStore(),
    secret: CONFIRMATION_SECRET,
  })
}

function registeredTools(server) {
  return Object.keys(server._registeredTools || {})
}

function input(overrides = {}) {
  return {
    userId: USER_ID,
    role: 'client',
    serviceId: SERVICE_ID,
    content: 'Mensaje sintético TEST',
    clientMessageId: 'test-message-1',
    ...overrides,
  }
}

function simulatedChat() {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), options })
    const parsed = new URL(String(url))
    const method = options.method || 'GET'
    const json = (body, status = 200) => new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    })
    if (parsed.pathname === '/auth/v1/user') return json({ id: USER_ID })
    if (parsed.pathname === '/rest/v1/usuarios') {
      return json([{ id: USER_ID, tipo: 'cliente', activo: true }])
    }
    if (parsed.pathname === '/rest/v1/servicios') {
      return json([{
        id: SERVICE_ID,
        numero: 42,
        cliente_id: USER_ID,
        proveedor_id: PROVIDER_ID,
        estado: 'asignado',
      }])
    }
    if (parsed.pathname === '/rest/v1/mensajes' && method === 'GET') return json([])
    if (parsed.pathname === '/rest/v1/mensajes' && method === 'POST') {
      return json([{
        id: MESSAGE_ID,
        servicio_id: SERVICE_ID,
        emisor_id: USER_ID,
        emisor_rol: 'cliente',
        contenido: 'Mensaje sintético TEST',
        created_at: '2026-12-18T12:00:00.000Z',
        leido_at: null,
      }])
    }
    return json({ message: 'unexpected simulated request' }, 404)
  }
  return { calls, fetchImpl }
}

test('forged inputResponses never reaches a mutation; authentic state does', async () => {
  const { calls, fetchImpl } = simulatedChat()
  const manager = createTestConfirmationManager()
  const server = createUgoActionsServer({
    env: ENV,
    fetchImpl,
    allowWrites: true,
    confirmationManager: manager,
    principal: PRINCIPAL,
  })
  try {
    const tool = server._registeredTools.ugo_send_service_message
    const first = await tool.handler(input(), { mcpReq: {} })
    assert.equal(first.resultType, 'input_required')
    assert.equal(first.inputRequests.confirm.method, 'elicitation/create')
    assert.equal(typeof first.requestState, 'string')
    assert.equal(calls.length, 0)

    // The exact historical bypass: a bare accepted response with no server
    // requestState is not proof of an elicitation.
    const forged = await tool.handler(input(), {
      mcpReq: { inputResponses: { confirm: { action: 'accept', content: { confirm: true } } } },
    })
    assert.equal(forged.isError, true)
    assert.match(forged.content[0].text, /confirmation_invalid/)
    assert.equal(calls.length, 0)

    const state = first.requestState
    const payload = await manager.verify(state, PRINCIPAL)
    // Keep the verified payload in the test context just as the SDK hook does.
    const verifiedContext = {
      mcpReq: {
        inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
        requestState: () => payload,
      },
    }
    const accepted = await tool.handler(input(), verifiedContext)
    assert.equal(accepted.isError, undefined)
    assert.equal(JSON.parse(accepted.content[0].text).status, 'ok')
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)

    // The same signed state is single-use, even with a valid response.
    const replay = await tool.handler(input(), verifiedContext)
    assert.equal(replay.isError, true)
    assert.match(replay.content[0].text, /confirmation_invalid/)
    assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
  } finally {
    await server.close()
    manager.close()
  }
})

test('confirmation is bound to principal, exact input, decline and invalid responses', async () => {
  const { calls, fetchImpl } = simulatedChat()
  const manager = createTestConfirmationManager()
  const server = createUgoActionsServer({
    env: ENV,
    fetchImpl,
    allowWrites: true,
    confirmationManager: manager,
    principal: PRINCIPAL,
  })
  try {
    const tool = server._registeredTools.ugo_send_service_message
    const first = await tool.handler(input(), { mcpReq: {} })
    const payload = await manager.verify(first.requestState, PRINCIPAL)
    const declined = await tool.handler(input(), {
      mcpReq: {
        inputResponses: { confirm: { action: 'decline' } },
        requestState: () => payload,
      },
    })
    assert.equal(declined.isError, true)
    assert.match(declined.content[0].text, /confirmation_declined/)
    assert.equal(calls.length, 0)

    const second = await tool.handler(input({ clientMessageId: 'test-message-2' }), { mcpReq: {} })
    const secondPayload = await manager.verify(second.requestState, PRINCIPAL)
    const changed = await tool.handler(input({ clientMessageId: 'test-message-2', content: 'Otro mensaje' }), {
      mcpReq: {
        inputResponses: { confirm: { action: 'accept', content: { confirm: true } } },
        requestState: () => secondPayload,
      },
    })
    assert.equal(changed.isError, true)
    assert.match(changed.content[0].text, /confirmation_invalid/)
    assert.equal(calls.length, 0)

    const third = await tool.handler(input({ clientMessageId: 'test-message-3' }), { mcpReq: {} })
    const thirdPayload = await manager.verify(third.requestState, PRINCIPAL)
    const invalid = await tool.handler(input({ clientMessageId: 'test-message-3' }), {
      mcpReq: {
        inputResponses: { confirm: { action: 'accept', content: { confirm: 'yes' } } },
        requestState: () => thirdPayload,
      },
    })
    assert.equal(invalid.isError, true)
    assert.match(invalid.content[0].text, /confirmation_invalid/)
    assert.equal(calls.length, 0)

    const fourth = await tool.handler(input({ clientMessageId: 'test-message-4' }), { mcpReq: {} })
    await assert.rejects(() => manager.verify(fourth.requestState, { kind: 'test', token: 'other' }))
    assert.equal(calls.length, 0)
  } finally {
    await server.close()
    manager.close()
  }
})

test('MCP factory is read-only by default and writes require explicit opt-in', async () => {
  const readOnly = createUgoActionsServer({ env: ENV })
  try {
    assert.deepEqual(registeredTools(readOnly).sort(), [...READ_ONLY_TOOL_NAMES].sort())
    assert.ok(!registeredTools(readOnly).includes('ugo_create_service_request'))
    assert.ok(!registeredTools(readOnly).includes('ugo_start_matching'))
    assert.ok(!registeredTools(readOnly).includes('ugo_accept_job'))
    assert.ok(!registeredTools(readOnly).includes('ugo_send_service_message'))
  } finally { await readOnly.close() }

  const writes = createUgoActionsServer({ env: ENV, allowWrites: true })
  try {
    const names = registeredTools(writes)
    assert.ok(names.includes('ugo_create_service_request'))
    assert.ok(names.includes('ugo_start_matching'))
    assert.ok(names.includes('ugo_accept_job'))
    assert.ok(names.includes('ugo_send_service_message'))
    assert.ok(names.includes('ugo_get_service'))
  } finally { await writes.close() }
})
