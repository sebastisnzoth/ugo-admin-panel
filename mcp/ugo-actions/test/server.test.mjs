import test from 'node:test'
import assert from 'node:assert/strict'
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from '../src/server.js'

// Paso 2 (plugin ChatGPT) es solo lectura: las herramientas mutantes quedan
// dormidas en el código y su manager de confirmación llega recién en el
// paso 3. Estos tests fijan ese borde sin importar módulos de escritura.

const ENV = {
  UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
  UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'test-key',
  UGO_MCP_USER_ACCESS_TOKEN: 'user-token',
  UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
}
const USER_ID = '11111111-1111-4111-8111-111111111111'
const SERVICE_ID = '33333333-3333-4333-8333-333333333333'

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

function registeredTools(server) {
  return Object.keys(server._registeredTools || {})
}

test('MCP factory is read-only by default: exactly the nine read tools', async () => {
  const readOnly = createUgoActionsServer({ env: ENV })
  try {
    assert.deepEqual(registeredTools(readOnly).sort(), [...READ_ONLY_TOOL_NAMES].sort())
    assert.equal(registeredTools(readOnly).length, 9)
    for (const name of MUTATION_NAMES) {
      assert.equal(readOnly._registeredTools[name], undefined, name)
    }
    for (const name of READ_ONLY_TOOL_NAMES) {
      assert.equal(readOnly._registeredTools[name].annotations?.readOnlyHint, true, name)
      assert.equal(readOnly._registeredTools[name].annotations?.destructiveHint, false, name)
    }
  } finally { await readOnly.close() }
})

test('allowedTools cannot widen the read-only surface', async () => {
  const server = createUgoActionsServer({
    env: ENV,
    allowWrites: false,
    allowedTools: [...READ_ONLY_TOOL_NAMES, ...MUTATION_NAMES],
  })
  try {
    assert.deepEqual(registeredTools(server).sort(), [...READ_ONLY_TOOL_NAMES].sort())
  } finally { await server.close() }
})

test('mutating handlers fail closed without a confirmation manager and never fetch', async () => {
  let fetchCalls = 0
  const server = createUgoActionsServer({
    env: ENV,
    allowWrites: true,
    confirmationManager: null,
    fetchImpl: async () => {
      fetchCalls += 1
      throw new Error('network must not be used')
    },
  })
  try {
    for (const name of MUTATION_NAMES) {
      const tool = server._registeredTools[name]
      assert.ok(tool, name)
      assert.equal(tool.annotations?.readOnlyHint, false, name)
      const result = await tool.handler(
        { userId: USER_ID, role: 'client', serviceId: SERVICE_ID },
        { mcpReq: {} },
      )
      assert.equal(result.isError, true, name)
      assert.match(result.content[0].text, /confirmation_manager_required/, name)
    }
    assert.equal(fetchCalls, 0)
  } finally { await server.close() }
})
