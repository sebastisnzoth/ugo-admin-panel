import test from 'node:test'
import assert from 'node:assert/strict'
import { getServiceMessages, sendServiceMessage, chatContainsContactDetails } from '../src/chat.js'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const OTHER_SERVICE_ID = '44444444-4444-4444-8444-444444444444'
const ENV = {
  UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  UGO_MCP_USER_ACCESS_TOKEN: 'user-token',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
}
const INPUT = { userId: USER_ID, role: 'client', serviceId: SERVICE_ID }

function response(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function serviceRow(overrides = {}) {
  return {
    id: SERVICE_ID,
    numero: 42,
    cliente_id: USER_ID,
    proveedor_id: PROVIDER_ID,
    estado: 'asignado',
    ...overrides,
  }
}

function messageRow(overrides = {}) {
  return {
    id: '55555555-5555-4555-8555-555555555555',
    servicio_id: SERVICE_ID,
    emisor_id: USER_ID,
    emisor_rol: 'cliente',
    contenido: 'Hola desde el pedido',
    created_at: '2026-12-18T12:00:00.000Z',
    leido_at: null,
    ...overrides,
  }
}

function mockBackend({ existing = [], inserted = messageRow(), service = serviceRow() } = {}) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    const target = String(url)
    calls.push({ target, options })
    if (target.endsWith('/auth/v1/user')) return response({ id: USER_ID })
    if (target.includes('/rest/v1/usuarios?')) return response([{ id: USER_ID, tipo: 'cliente', activo: true }])
    if (target.includes('/rest/v1/servicios?')) return response(Array.isArray(service) ? service : [service])
    if (target.includes('/rest/v1/mensajes?')) {
      if ((options.method || 'GET') === 'GET' && target.includes('datos=')) return response(existing)
      return response([messageRow()])
    }
    if (target.endsWith('/rest/v1/mensajes') && options.method === 'POST') return response([inserted])
    throw new Error(`unexpected request ${options.method || 'GET'} ${target}`)
  }
  return { calls, fetchImpl }
}

test('chat read binds serviceId and uses only canonical public.mensajes', async () => {
  const { calls, fetchImpl } = mockBackend()
  const result = await getServiceMessages(INPUT, { env: ENV, fetchImpl })
  assert.equal(result.status, 'ok')
  assert.equal(result.service_id, SERVICE_ID)
  assert.equal(result.messages[0].service_id, SERVICE_ID)
  const messageCall = calls.find(call => call.target.includes('/rest/v1/mensajes?'))
  assert.ok(messageCall)
  const url = new URL(messageCall.target)
  assert.equal(url.searchParams.get('servicio_id'), `eq.${SERVICE_ID}`)
  assert.ok(!messageCall.target.includes('mensajes_servicio'))
  assert.equal(messageCall.options.headers.authorization, 'Bearer user-token')
})

test('chat send derives sender and role from the authenticated owned service', async () => {
  const { calls, fetchImpl } = mockBackend({ inserted: messageRow({ contenido: 'Mensaje seguro' }) })
  const result = await sendServiceMessage(
    { ...INPUT, content: ' Mensaje seguro  ', clientMessageId: 'mcp-test-1' },
    { env: ENV, fetchImpl }
  )
  assert.equal(result.status, 'ok')
  assert.equal(result.message.content, 'Mensaje seguro')
  const post = calls.find(call => call.options.method === 'POST')
  assert.ok(post)
  const body = JSON.parse(post.options.body)
  assert.equal(body.servicio_id, SERVICE_ID)
  assert.equal(body.emisor_id, USER_ID)
  assert.equal(body.emisor_rol, 'cliente')
  assert.equal(body.datos.clientMessageId, 'mcp-test-1')
})

test('chat idempotency returns the existing message without a second INSERT', async () => {
  const existing = messageRow()
  const { calls, fetchImpl } = mockBackend({ existing: [existing] })
  const result = await sendServiceMessage(
    { ...INPUT, content: 'Mensaje seguro', clientMessageId: 'mcp-test-1' },
    { env: ENV, fetchImpl }
  )
  assert.equal(result.idempotent, true)
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 0)
})

test('chat requires a stable clientMessageId before any backend mutation', async () => {
  const { calls, fetchImpl } = mockBackend()
  await assert.rejects(
    () => sendServiceMessage({ ...INPUT, content: 'Mensaje seguro' }, { env: ENV, fetchImpl }),
    error => error.code === 'invalid_input'
  )
  assert.equal(calls.length, 0)
})

test('chat reconciles a lost POST response with the same key and does not repeat INSERT', async () => {
  const { calls, fetchImpl } = mockBackend()
  let persisted = false
  const ambiguousFetch = async (url, options = {}) => {
    const target = String(url)
    if (target.endsWith('/rest/v1/mensajes') && options.method === 'POST') {
      persisted = true
      await fetchImpl(url, options)
      throw new Error('synthetic lost mutation response')
    }
    if (target.includes('/rest/v1/mensajes?') &&
        (options.method || 'GET') === 'GET' && target.includes('datos=')) {
      return response(persisted ? [messageRow()] : [])
    }
    return fetchImpl(url, options)
  }
  const input = { ...INPUT, content: 'Mensaje seguro', clientMessageId: 'mcp-retry-1' }
  const first = await sendServiceMessage(input, { env: ENV, fetchImpl: ambiguousFetch })
  assert.equal(first.reconciled, true)
  const replay = await sendServiceMessage(input, { env: ENV, fetchImpl: ambiguousFetch })
  assert.equal(replay.idempotent, true)
  assert.equal(calls.filter(call => call.options.method === 'POST').length, 1)
})

test('chat rejects contact details before any backend mutation', async () => {
  const { calls, fetchImpl } = mockBackend()
  await assert.rejects(
    () => sendServiceMessage({ ...INPUT, content: 'Contactame a test@example.com' }, { env: ENV, fetchImpl }),
    error => error.code === 'contact_details_not_allowed'
  )
  assert.equal(calls.length, 0)
  assert.equal(chatContainsContactDetails('llamame +55 11 99999-9999'), true)
})

test('chat refuses a backend row from another service', async () => {
  const { fetchImpl } = mockBackend({ inserted: messageRow({ servicio_id: OTHER_SERVICE_ID }) })
  await assert.rejects(
    () => sendServiceMessage({ ...INPUT, content: 'Mensaje seguro', clientMessageId: 'mcp-test-2' }, { env: ENV, fetchImpl }),
    error => error.code === 'chat_scope_mismatch'
  )
})

test('chat hides a service that is not owned by the authenticated role', async () => {
  const { calls, fetchImpl } = mockBackend({ service: [] })
  const result = await getServiceMessages(INPUT, { env: ENV, fetchImpl })
  assert.equal(result.status, 'not_found_or_unauthorized')
  assert.equal(calls.some(call => call.target.includes('/rest/v1/mensajes?')), false)
})
