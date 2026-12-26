import test from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'

// Load the real route modules with inert dependencies. The constructor and
// network stubs make any accidental connection attempt visible to the test.
globalThis.__ugoNeonRouteClients = []
globalThis.__ugoNeonRouteWaitUntil = 0
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'pg') return { url: 'ugo-test:pg', shortCircuit: true }
    if (specifier === '@vercel/functions') return { url: 'ugo-test:vercel', shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === 'ugo-test:pg') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export default {Client: class {
          constructor(options) {
            globalThis.__ugoNeonRouteClients.push(options)
            throw new Error('pg.Client must not be constructed for an invalid destination')
          }
        }}`,
      }
    }
    if (url === 'ugo-test:vercel') {
      return {
        format: 'module',
        shortCircuit: true,
        source: `export const waitUntil = () => { globalThis.__ugoNeonRouteWaitUntil += 1 }`,
      }
    }
    return nextLoad(url, context)
  },
})

const [health, pix, webhook, clientCheckout, providerCheckout] = await Promise.all([
  import('../../payments-sandbox/api/health.js'),
  import('../../payments-sandbox/api/pix.js'),
  import('../../payments-sandbox/api/webhook.js'),
  import('../../payments-sandbox/api/client-checkout.js'),
  import('../../payments-sandbox/api/provider-checkout.js'),
])

const HOST = 'ep-test.eu-central-1.aws.neon.tech'
const INVALID_URL = 'postgresql://user:secret-password@evil.test/neondb?sslmode=require'
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const WEBHOOK_TOKEN = 'w'.repeat(32)
const ENV_KEYS = [
  'VERCEL_ENV', 'UGO_PAYMENTS_TEST_ONLY', 'UGO_NEON_TEST_EXPECTED_HOST',
  'UGO_NEON_TEST_READONLY_URL', 'UGO_NEON_TEST_WRITE_URL', 'UGO_NEON_TEST_ALLOW_LOCAL',
  'UGO_TEST_OPERATOR_TOKEN', 'ASAAS_SANDBOX_API_KEY', 'ASAAS_SANDBOX_WEBHOOK_TOKEN',
  'UGO_PIX_TEST_SERVICE_ID', 'UGO_PROVIDER_PIX_READ_ONLY_ENABLED',
  'UGO_PROVIDER_PIX_CREATE_ENABLED', 'UGO_TEST_SUPABASE_PUBLISHABLE_KEY',
  'UGO_PIX_APPROVED_PILOT_SERVICE_IDS', 'UGO_PIX_ALLOWED_CLIENT_ORIGINS',
]

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(key, value) { this.headers[key] = value },
    end(data) { this.body = data ? JSON.parse(data) : null },
  }
}

function makeRequest(method, extra = {}) {
  return { method, headers: {}, query: {}, body: {}, ...extra }
}

test('Payments routes reject an invalid Neon destination before Client or network access', async t => {
  const previousEnv = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
  const previousFetch = globalThis.fetch
  let fetchCalls = 0
  globalThis.fetch = async () => {
    fetchCalls += 1
    throw new Error('unexpected network access')
  }
  t.after(() => {
    globalThis.fetch = previousFetch
    for (const key of ENV_KEYS) {
      if (previousEnv[key] === undefined) delete process.env[key]
      else process.env[key] = previousEnv[key]
    }
    delete globalThis.__ugoNeonRouteClients
    delete globalThis.__ugoNeonRouteWaitUntil
  })

  for (const key of ENV_KEYS) delete process.env[key]
  Object.assign(process.env, {
    VERCEL_ENV: 'preview',
    UGO_PAYMENTS_TEST_ONLY: '1',
    UGO_NEON_TEST_EXPECTED_HOST: HOST,
    UGO_NEON_TEST_READONLY_URL: INVALID_URL,
    UGO_NEON_TEST_WRITE_URL: INVALID_URL,
    UGO_TEST_OPERATOR_TOKEN: 'operator-token',
    ASAAS_SANDBOX_API_KEY: 'asaas-test-key',
    ASAAS_SANDBOX_WEBHOOK_TOKEN: WEBHOOK_TOKEN,
    UGO_PIX_TEST_SERVICE_ID: SERVICE_ID,
    UGO_PROVIDER_PIX_READ_ONLY_ENABLED: '1',
    UGO_PROVIDER_PIX_CREATE_ENABLED: '1',
    UGO_TEST_SUPABASE_PUBLISHABLE_KEY: 'publishable-test-key',
    UGO_PIX_APPROVED_PILOT_SERVICE_IDS: SERVICE_ID,
  })

  const bearer = 'Bearer ' + 'a'.repeat(40)
  const cases = [
    {
      name: 'health', handler: health.default,
      request: makeRequest('GET'), status: 503, body: { testDatabase: 'unavailable' },
    },
    {
      name: 'pix', handler: pix.default,
      request: makeRequest('POST', {
        headers: { authorization: 'Bearer operator-token' }, body: { action: 'diagnose' },
      }),
      status: 409, body: { error: 'sandbox_operation_failed' },
    },
    {
      name: 'webhook', handler: webhook.default,
      request: makeRequest('POST', {
        headers: { 'asaas-access-token': WEBHOOK_TOKEN },
        body: { id: 'evt_1', event: 'PAYMENT_RECEIVED', payment: { id: 'pay_1' } },
      }),
      status: 503, body: { error: 'sandbox_backend_not_configured' },
    },
    {
      name: 'client-checkout', handler: clientCheckout.default,
      request: makeRequest('GET', {
        query: { serviceId: SERVICE_ID }, headers: { authorization: bearer },
      }),
      status: 503, body: { error: 'client_checkout_not_configured' },
    },
    {
      name: 'provider-checkout GET', handler: providerCheckout.default,
      request: makeRequest('GET', {
        query: { serviceId: SERVICE_ID }, headers: { authorization: bearer },
      }),
      status: 503, body: { error: 'provider_checkout_not_configured' },
    },
    {
      name: 'provider-checkout POST', handler: providerCheckout.default,
      request: makeRequest('POST', {
        headers: { authorization: bearer }, body: { action: 'create', serviceId: SERVICE_ID },
      }),
      status: 503, body: { error: 'provider_issuance_disabled' },
    },
  ]

  for (const item of cases) {
    globalThis.__ugoNeonRouteClients.length = 0
    const callsBefore = fetchCalls
    const response = makeResponse()
    await item.handler(item.request, response)
    assert.equal(response.statusCode, item.status, item.name)
    for (const [key, value] of Object.entries(item.body)) {
      assert.equal(response.body?.[key], value, `${item.name}: ${key}`)
    }
    assert.equal(globalThis.__ugoNeonRouteClients.length, 0, `${item.name}: pg.Client`)
    assert.equal(fetchCalls, callsBefore, `${item.name}: fetch`)
    assert.doesNotMatch(JSON.stringify(response.body), /secret-password|evil\.test|postgresql:/, item.name)
  }
  assert.equal(globalThis.__ugoNeonRouteWaitUntil, 0, 'webhook must not queue reconciliation')
})
