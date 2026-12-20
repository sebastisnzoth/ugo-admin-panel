import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import handler, { createReadOnlyVercelHandler } from '../src/vercel.js'
import { READ_ONLY_TOOL_NAMES } from '../src/server.js'
import { createReadOnlyStdioServer } from '../src/stdio.js'

const USER_ID = '11111111-1111-4111-8111-111111111111'
const PROVIDER_ID = '22222222-2222-4222-8222-222222222222'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'
const CLIENT_ID = '44444444-4444-4444-8444-444444444444'
const SESSION_ID = '55555555-5555-4555-8555-555555555555'
const OFFER_ID = '66666666-6666-4666-8666-666666666666'
const PLACE_ID = '77777777-7777-4777-8777-777777777777'
const MESSAGE_ID = '88888888-8888-4888-8888-888888888888'

const BASE_ENV = {
  UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'synthetic-publishable-key',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
  UGO_MCP_RESOURCE_URL: 'https://ugo.test/api/mcp',
  UGO_MCP_ALLOWED_HOSTS: 'ugo.test',
}

const MUTATION_NAMES = [
  'ugo_create_service_request',
  'ugo_start_matching',
  'ugo_accept_job',
  'ugo_start_route',
  'ugo_mark_arrived',
  'ugo_start_work',
  'ugo_finish_work',
  'ugo_approve_work',
  'ugo_confirm_cash_payment',
  'ugo_rate_service',
  'ugo_send_service_message',
]

const ENV_KEYS = [
  'UGO_MCP_SUPABASE_URL',
  'UGO_MCP_SUPABASE_PUBLISHABLE_KEY',
  'UGO_MCP_EXPECTED_PROJECT_REF',
  'UGO_MCP_RESOURCE_URL',
  'UGO_MCP_ALLOWED_HOSTS',
  'UGO_MCP_USER_ACCESS_TOKEN',
  'UGO_MCP_ALLOW_WRITES',
  'UGO_MCP_WRITE_CLIENT_IDS',
]

function verifyToken() {
  return async () => ({
    token: 'synthetic-token',
    clientId: CLIENT_ID,
    scopes: ['profile'],
    expiresAt: 9999999999,
    extra: { userId: USER_ID, sessionId: SESSION_ID },
  })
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

function payloadFromResponse(res) {
  const raw = Buffer.isBuffer(res.body) ? res.body.toString() : String(res.body ?? '')
  const data = raw.split(/\r?\n/).find(line => line.startsWith('data: '))
  return data ? JSON.parse(data.slice(6)) : JSON.parse(raw)
}

async function callVercel(handlerFn, url, name, args = {}) {
  const res = responseMock()
  await handlerFn({
    method: 'POST',
    url,
    headers: {
      host: 'ugo.test',
      authorization: 'Bearer synthetic-token',
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
    },
    body: {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name, arguments: args },
    },
  }, res)
  return { res, payload: payloadFromResponse(res) }
}

async function withEnv(overrides, callback) {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, BASE_ENV, overrides)
  try {
    return await callback()
  } finally {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  }
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function localReadFetch(calls, writeCalls) {
  const service = {
    id: SERVICE_ID,
    numero: 1,
    cliente_id: USER_ID,
    proveedor_id: PROVIDER_ID,
    estado: 'asignado',
    descripcion: 'synthetic read fixture',
    tarifa: 100,
    moneda: 'BRL',
    created_at: '2026-12-18T00:00:00.000Z',
    updated_at: '2026-12-18T00:00:00.000Z',
  }
  return async (url, options = {}) => {
    const target = new URL(String(url))
    const method = options.method || 'GET'
    const authorization = options.headers?.authorization || ''
    calls.push({ url: target.toString(), method })
    const readRpcPaths = new Set([
      '/rest/v1/rpc/obtener_tracking_servicio_cliente',
      '/rest/v1/rpc/obtener_ofertas_proveedor',
    ])
    if (method !== 'GET' && !readRpcPaths.has(target.pathname)) {
      writeCalls.push({ url: target.toString(), method })
    }
    if (target.pathname === '/auth/v1/user') {
      const id = authorization.includes('provider-token') ? PROVIDER_ID : USER_ID
      return json({ id })
    }
    if (target.pathname === '/rest/v1/usuarios') {
      const id = (target.searchParams.get('id') || '').replace(/^eq\./, '')
      const provider = id === PROVIDER_ID
      return json([{ id, tipo: provider ? 'proveedor' : 'cliente', activo: true }])
    }
    if (target.pathname === '/rest/v1/perfiles_cliente') {
      return json([{ usuario_id: USER_ID }])
    }
    if (target.pathname === '/rest/v1/perfiles_proveedor') {
      return json([{ usuario_id: PROVIDER_ID }])
    }
    if (target.pathname === '/rest/v1/servicios') return json([service])
    if (target.pathname === '/rest/v1/direcciones_cliente') {
      return json([{ id: PLACE_ID, usuario_id: USER_ID, etiqueta: 'Casa' }])
    }
    if (target.pathname === '/rest/v1/rpc/obtener_tracking_servicio_cliente') {
      return json([{
        servicio_id: SERVICE_ID,
        proveedor_id: PROVIDER_ID,
        provider_lat: -27.5,
        provider_lng: -48.5,
        provider_updated_at: new Date().toISOString(),
      }])
    }
    if (target.pathname === '/rest/v1/rpc/obtener_ofertas_proveedor') {
      return json([{
        id: OFFER_ID,
        servicio_id: SERVICE_ID,
        proveedor_id: PROVIDER_ID,
        estado: 'pendiente',
        ranking: 1,
        distancia_km: 1,
        tarifa_ofrecida: 100,
        servicio: { id: SERVICE_ID },
      }])
    }
    if (target.pathname === '/rest/v1/mensajes' && method === 'GET') {
      return json([{
        id: MESSAGE_ID,
        servicio_id: SERVICE_ID,
        emisor_id: USER_ID,
        emisor_rol: 'cliente',
        contenido: 'synthetic read fixture',
        created_at: '2026-12-18T00:00:00.000Z',
        leido_at: null,
      }])
    }
    throw new Error(`unexpected local read request: ${method} ${target}`)
  }
}

function assertReadResult(result, name) {
  assert.equal(result.isError, undefined, `${name}: ${JSON.stringify(result)}`)
  if (name === 'ugo_ping') {
    assert.match(result.content[0].text, /UGO Actions MCP OK/)
    return
  }
  const payload = JSON.parse(result.content[0].text)
  assert.equal(payload.status, 'ok', `${name}: ${JSON.stringify(payload)}`)
}

test('HTTP guard ignores write env, allowlist, manager and write options on every route', async () => {
  let backendCalls = 0
  let managerCalls = 0
  const managerMethods = [
    'begin', 'verify', 'consumeVerified', 'claimMutation', 'completeMutation',
    'markNotRequested', 'markUnknown', 'reconcile',
  ]
  const confirmationManager = Object.fromEntries(managerMethods.map(method => [
    method,
    async () => {
      managerCalls += 1
      throw new Error('manager must not be used by the read-only entrypoint')
    },
  ]))
  const guarded = createReadOnlyVercelHandler({
    env: {
      ...BASE_ENV,
      UGO_MCP_ALLOW_WRITES: 'true',
      UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
    },
    fetchImpl: async () => {
      backendCalls += 1
      throw new Error('network must not be used')
    },
    verifyToken: verifyToken(),
    allowWrites: true,
    allowedTools: null,
    confirmationManager,
  })
  for (const url of [
    '/api/mcp',
    '/api/test?ugo_mcp=1',
    '/.well-known/oauth-protected-resource/api/mcp',
    '/.well-known/oauth-authorization-server',
  ]) {
    for (const name of MUTATION_NAMES) {
      const { res, payload } = await callVercel(guarded, url, name)
      if (url.startsWith('/.well-known/')) {
        assert.equal(res.statusCode, 405, `${url} discovery is GET-only`)
      } else {
        assert.equal(res.statusCode, 200, `${url} ${name}: MCP tool errors use a JSON-RPC response`)
        assert.ok(payload.error || payload.result?.isError, `${url} ${name}: ${JSON.stringify(payload)}`)
      }
    }
  }
  assert.equal(backendCalls, 0)
  assert.equal(managerCalls, 0)
})

test('HTTP guarded entrypoint keeps a read callback available', async () => {
  const guarded = createReadOnlyVercelHandler({
    env: { ...BASE_ENV, UGO_MCP_ALLOW_WRITES: 'true', UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID },
    fetchImpl: async () => { throw new Error('ping must not fetch') },
    verifyToken: verifyToken(),
  })
  const { res, payload } = await callVercel(guarded, '/api/mcp', 'ugo_ping')
  assert.equal(res.statusCode, 200)
  assert.match(payload.result.content[0].text, /UGO Actions MCP OK/)
})

test('default Vercel export reads current environment without enabling writes', async () => {
  await withEnv({}, async () => {
    const res = responseMock()
    await handler({
      method: 'GET',
      url: '/api/mcp?metadata=1',
      headers: { host: 'ugo.test' },
    }, res)
    assert.equal(res.statusCode, 200)
    assert.equal(res.body.resource, 'https://ugo.test/api/mcp')
  })
})

test('stdio guard ignores hostile env and all nine read callbacks work with local doubles', async () => {
  const previousFetch = globalThis.fetch
  const previousFactory = globalThis.__ugoActionsStdioFactory
  const calls = []
  const writeCalls = []
  globalThis.fetch = localReadFetch(calls, writeCalls)
  try {
    await withEnv({
      UGO_MCP_USER_ACCESS_TOKEN: 'client-token',
      UGO_MCP_ALLOW_WRITES: 'true',
      UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
    }, async () => {
      const factory = () => createReadOnlyStdioServer()
      const clientServer = factory()
      const providerServer = (() => {
        process.env.UGO_MCP_USER_ACCESS_TOKEN = 'provider-token'
        return factory()
      })()
      try {
        for (const server of [clientServer, providerServer]) {
          assert.deepEqual(
            Object.keys(server._registeredTools || {}).sort(),
            [...READ_ONLY_TOOL_NAMES].sort(),
          )
          for (const name of MUTATION_NAMES) {
            assert.equal(server._registeredTools[name], undefined, name)
          }
        }
        const clientCases = [
          ['ugo_ping', {}],
          ['ugo_get_current_job', { userId: USER_ID, role: 'client', serviceId: SERVICE_ID }],
          ['ugo_get_service', { userId: USER_ID, role: 'client', serviceId: SERVICE_ID }],
          ['ugo_get_provider_location', { userId: USER_ID, role: 'client', serviceId: SERVICE_ID }],
          ['ugo_get_current_user', { userId: USER_ID, role: 'client' }],
          ['ugo_get_saved_places', { userId: USER_ID, role: 'client', limit: 5 }],
          ['ugo_get_job_history', { userId: USER_ID, role: 'client', limit: 5 }],
          ['ugo_get_service_messages', { userId: USER_ID, role: 'client', serviceId: SERVICE_ID, limit: 5 }],
        ]
        for (const [name, input] of clientCases) {
          assertReadResult(await clientServer._registeredTools[name].handler(input, { mcpReq: {} }), name)
        }
        assertReadResult(await providerServer._registeredTools.ugo_get_provider_offers.handler(
          { userId: PROVIDER_ID, role: 'provider', limit: 5 },
          { mcpReq: {} },
        ), 'ugo_get_provider_offers')
        assert.equal(writeCalls.length, 0, JSON.stringify(writeCalls))
      } finally {
        await Promise.all([clientServer.close(), providerServer.close()])
      }
    })
  } finally {
    globalThis.fetch = previousFetch
    if (previousFactory === undefined) delete globalThis.__ugoActionsStdioFactory
    else globalThis.__ugoActionsStdioFactory = previousFactory
  }
})

test('Edge vendor server registers only the nine read tools and Edge keeps writes disabled', async () => {
  const edgeModule = await import('../../../supabase/functions/ugo-mcp/vendor/ugo-actions/src/server.js')
  const edgeStdio = await import('../../../supabase/functions/ugo-mcp/vendor/ugo-actions/src/stdio.js')
  const edgeServer = edgeModule.createUgoActionsServer({
    env: {
      ...BASE_ENV,
      UGO_MCP_USER_ACCESS_TOKEN: 'client-token',
      UGO_MCP_ALLOW_WRITES: 'true',
      UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
    },
    fetchImpl: async () => { throw new Error('registration must not fetch') },
    allowWrites: false,
    allowedTools: edgeModule.READ_ONLY_TOOL_NAMES,
    confirmationManager: null,
  })
  try {
    assert.deepEqual(
      Object.keys(edgeServer._registeredTools || {}).sort(),
      [...READ_ONLY_TOOL_NAMES].sort(),
    )
    assert.equal(Object.keys(edgeServer._registeredTools).length, 9)
    for (const name of MUTATION_NAMES) assert.equal(edgeServer._registeredTools[name], undefined, name)
    assertReadResult(await edgeServer._registeredTools.ugo_ping.handler({}, { mcpReq: {} }), 'ugo_ping')
  } finally {
    await edgeServer.close()
  }
  const edgeSource = await readFile(
    new URL('../../../supabase/functions/ugo-mcp/index.ts', import.meta.url),
    'utf8',
  )
  assert.match(edgeSource, /allowWrites: false/)
  assert.doesNotMatch(edgeSource, /UGO_MCP_ALLOW_WRITES/)
})

test('generated vendor stdio and Vercel entrypoints retain fail-closed guards', async () => {
  const previousFactory = globalThis.__ugoActionsStdioFactory
  try {
    await withEnv({
      UGO_MCP_USER_ACCESS_TOKEN: 'client-token',
      UGO_MCP_ALLOW_WRITES: 'true',
      UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
    }, async () => {
      const edgeStdio = await import(`../../../supabase/functions/ugo-mcp/vendor/ugo-actions/src/stdio.js?vendor=${Date.now()}`)
      const factory = () => edgeStdio.createReadOnlyStdioServer()
      const server = factory()
      try {
        assert.deepEqual(
          Object.keys(server._registeredTools || {}).sort(),
          [...READ_ONLY_TOOL_NAMES].sort(),
        )
        assert.equal(Object.keys(server._registeredTools).length, 9)
        for (const name of MUTATION_NAMES) assert.equal(server._registeredTools[name], undefined, name)
      } finally {
        await server.close()
      }

      let managerCalls = 0
      const managerMethods = [
        'begin', 'verify', 'consumeVerified', 'claimMutation', 'completeMutation',
        'markNotRequested', 'markUnknown', 'reconcile',
      ]
      const confirmationManager = Object.fromEntries(managerMethods.map(method => [
        method,
        async () => {
          managerCalls += 1
          throw new Error('vendor manager must not be used')
        },
      ]))
      const vendorVercel = await import(`../../../supabase/functions/ugo-mcp/vendor/ugo-actions/src/vercel.js?vendor=${Date.now()}`)
      const guarded = vendorVercel.createReadOnlyVercelHandler({
        env: {
          ...BASE_ENV,
          UGO_MCP_ALLOW_WRITES: 'true',
          UGO_MCP_WRITE_CLIENT_IDS: CLIENT_ID,
        },
        fetchImpl: async () => { throw new Error('vendor network must not be used') },
        verifyToken: verifyToken(),
        allowWrites: true,
        allowedTools: null,
        confirmationManager,
      })
      for (const url of ['/api/mcp', '/api/test?ugo_mcp=1']) {
        for (const name of MUTATION_NAMES) {
          const { res, payload } = await callVercel(guarded, url, name)
          if (url.startsWith('/.well-known/')) {
            assert.equal(res.statusCode, 405, `vendor ${url} discovery is GET-only`)
          } else {
            assert.equal(res.statusCode, 200, `vendor ${url} ${name}: MCP tool errors use a JSON-RPC response`)
            assert.ok(payload.error || payload.result?.isError, `vendor ${url} ${name}: ${JSON.stringify(payload)}`)
          }
        }
      }
      assert.equal(managerCalls, 0)
      const vendorSource = await readFile(
        new URL('../../../supabase/functions/ugo-mcp/vendor/ugo-actions/src/vercel.js', import.meta.url),
        'utf8',
      )
      assert.match(vendorSource, /export default createReadOnlyVercelHandler\(\)/)
    })
  } finally {
    if (previousFactory === undefined) delete globalThis.__ugoActionsStdioFactory
    else globalThis.__ugoActionsStdioFactory = previousFactory
  }
})
