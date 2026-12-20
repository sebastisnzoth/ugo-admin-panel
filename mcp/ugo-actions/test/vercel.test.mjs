import test from 'node:test'
import assert from 'node:assert/strict'
import handler, { requestUrl, webRequest, createVercelHandler } from '../src/vercel.js'
import { createConfirmationManager } from '../src/confirmation.js'
import { createLocalConfirmationStore } from '../src/localConfirmationStore.js'

const ENV_KEYS = [
  'UGO_MCP_SUPABASE_URL',
  'UGO_MCP_SUPABASE_PUBLISHABLE_KEY',
  'UGO_MCP_EXPECTED_PROJECT_REF',
  'UGO_MCP_RESOURCE_URL',
  'UGO_MCP_ALLOWED_HOSTS',
]

function configureEnv() {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
  process.env.UGO_MCP_SUPABASE_URL = 'https://tmossnqfwfwjrtzwcbmm.supabase.co'
  process.env.UGO_MCP_SUPABASE_PUBLISHABLE_KEY = 'test-key'
  process.env.UGO_MCP_EXPECTED_PROJECT_REF = 'tmossnqfwfwjrtzwcbmm'
  process.env.UGO_MCP_RESOURCE_URL = 'https://ugo.test/api/mcp'
  process.env.UGO_MCP_ALLOWED_HOSTS = 'ugo.test'
  return () => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
}

function responseMock() {
  return {
    statusCode: 200,
    headers: {},
    body: undefined,
    setHeader(name, value) { this.headers[name.toLowerCase()] = value; return this },
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
    send(body) { this.body = body; return this },
    end(body) { this.body = body; return this },
  }
}

test('Vercel adapter converts forwarded URL and JSON body without losing MCP headers', () => {
  const url = requestUrl({
    url: '/api/mcp?metadata=1',
    headers: { host: 'internal', 'x-forwarded-host': 'ugo.test', 'x-forwarded-proto': 'https' },
  })
  assert.equal(url.toString(), 'https://ugo.test/api/mcp?metadata=1')
  const rewritten = requestUrl({
    url: '/api/test?ugo_mcp=1&metadata=1',
    headers: { host: 'ugo.test', 'x-forwarded-proto': 'https' },
  })
  assert.equal(rewritten.toString(), 'https://ugo.test/api/mcp?metadata=1')
  const wellKnown = requestUrl({
    url: '/.well-known/oauth-authorization-server',
    headers: { host: 'ugo.test', 'x-forwarded-proto': 'https' },
  })
  assert.equal(wellKnown.toString(), 'https://ugo.test/.well-known/oauth-authorization-server')
  const request = webRequest({
    method: 'POST',
    url: '/api/mcp',
    headers: { host: 'ugo.test', authorization: 'Bearer token', 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
  }, url, JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }))
  assert.equal(request.headers.get('host'), 'ugo.test')
  assert.equal(request.headers.get('authorization'), 'Bearer token')
  assert.equal(request.headers.get('content-type'), 'application/json')
})

test('Vercel metadata route needs no bearer and returns fixed TEST discovery', async () => {
  const restore = configureEnv()
  try {
    const req = { method: 'GET', url: '/api/mcp?metadata=1', headers: { host: 'ugo.test' } }
    const res = responseMock()
    await handler(req, res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.body.resource, 'https://ugo.test/api/mcp')
    assert.deepEqual(res.body.authorization_servers, ['https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1'])
    const hostile = responseMock()
    await handler({ method: 'GET', url: '/api/mcp?metadata=1', headers: { host: 'evil.test' } }, hostile)
    assert.equal(hostile.statusCode, 403)
  } finally { restore() }
})

test('Vercel serves both well-known discovery paths through the existing adapter', async () => {
  const restore = configureEnv()
  try {
    for (const path of ['/.well-known/oauth-protected-resource/api/mcp', '/.well-known/oauth-authorization-server']) {
      const res = responseMock()
      await handler({ method: 'GET', url: path, headers: { host: 'ugo.test' } }, res)
      assert.equal(res.statusCode, 200, path)
      const body = JSON.parse(res.body.toString())
      if (path.includes('protected-resource')) assert.equal(body.resource, 'https://ugo.test/api/mcp')
      else assert.equal(body.issuer, 'https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1')
    }
  } finally { restore() }
})

test('Vercel POST without bearer fails closed before Auth network access', async () => {
  const restore = configureEnv()
  try {
    const req = {
      method: 'POST',
      url: '/api/mcp',
      headers: { host: 'ugo.test', 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: { jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} },
    }
    const res = responseMock()
    await handler(req, res)
    assert.equal(res.statusCode, 401)
    assert.equal(JSON.parse(res.body.toString()).error, 'invalid_token')
    assert.match(res.headers['www-authenticate'] || '', /resource_metadata=/)
  } finally { restore() }
})

test('Vercel factory injects a complete manager and fails closed without one', async () => {
  const clientId = '33333333-3333-4333-8333-333333333333'
  const userId = '11111111-1111-4111-8111-111111111111'
  const sessionId = '22222222-2222-4222-8222-222222222222'
  const serviceId = '44444444-4444-4444-8444-444444444444'
  const env = {
    UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
    UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'test-key',
    UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
    UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp',
    UGO_MCP_ALLOWED_HOSTS: 'ugo.test',
    UGO_MCP_ALLOW_WRITES: 'true',
    UGO_MCP_WRITE_CLIENT_IDS: clientId,
  }
  const verifyToken = async () => ({
    token: 'token', clientId, scopes: ['profile'], expiresAt: 9999999999,
    extra: { userId, sessionId },
  })
  let businessCalls = 0
  const fetchImpl = async () => {
    businessCalls += 1
    throw new Error('business backend must not run during confirmation begin')
  }
  const call = async vercelHandler => {
    const res = responseMock()
    await vercelHandler({
      method: 'POST',
      url: '/api/mcp',
      headers: {
        host: 'ugo.test', authorization: 'Bearer token',
        'content-type': 'application/json', accept: 'application/json, text/event-stream',
        'mcp-protocol-version': '2026-07-28', 'mcp-method': 'tools/call',
        'mcp-name': 'ugo_send_service_message',
      },
      body: {
        jsonrpc: '2.0', id: 1, method: 'tools/call',
        params: {
          name: 'ugo_send_service_message',
          arguments: {
            userId, role: 'client', serviceId, content: 'Mensaje sintético TEST',
            clientMessageId: 'vercel-message-1',
          },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': '2026-07-28',
            'io.modelcontextprotocol/clientCapabilities': { elicitation: {} },
            'io.modelcontextprotocol/clientInfo': { name: 'vercel-test', version: '1' },
          },
        },
      },
    }, res)
    const text = res.body.toString()
    const data = text.split(/\r?\n/).find(line => line.startsWith('data: '))
    return { res, payload: data ? JSON.parse(data.slice(6)) : JSON.parse(text) }
  }

  const withoutManager = createVercelHandler({ env, fetchImpl, verifyToken })
  const denied = await call(withoutManager)
  assert.equal(denied.res.statusCode, 200)
  assert.match(JSON.stringify(denied.payload), /confirmation_manager_required/)
  assert.equal(businessCalls, 0)

  const manager = createConfirmationManager({
    store: createLocalConfirmationStore(), secret: Buffer.alloc(32, 0x22),
  })
  try {
    const withManager = createVercelHandler({ env, fetchImpl, verifyToken, confirmationManager: manager })
    const begun = await call(withManager)
    assert.equal(begun.res.statusCode, 200)
    assert.equal(begun.payload.result.resultType, 'input_required')
    assert.equal(businessCalls, 0)
  } finally {
    await manager.close()
  }
})
