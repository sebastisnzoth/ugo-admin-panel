// API de misiones persistidas: autenticación, acotamiento por usuario y forma estricta.
//
// Lo que se prueba: sin token no hay datos; un Super Admin inactivo tampoco; la lista y la
// lectura no aceptan query strings; un identificador inválido se rechaza antes de tocar la base;
// una fila con forma inesperada NO se sirve "a medias" — se responde error.
//
// Determinista: sin red externa, sin base real, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHiveConsoleApi, CODE_VERSION } from '../../hive/console-api/server.mjs'
import { CompanyMissionsError, normalizeMission, normalizeMissions } from '../../hive/console-api/company-missions.mjs'

const REQUEST = '33333333-3333-4333-8333-333333333333'
const token = 'Bearer test-token-with-enough-characters'
const ORIGIN = 'https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app'

const TASK_KEYS = ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN']
const rawMission = (overrides = {}) => ({
  request_id: REQUEST,
  created_at: '2026-12-01T10:00:00.000Z',
  prompt: 'Analizar la integración Pix',
  plan: { version: 'company-mission-v1', status: 'REVIEW_MULTI_DEPARTMENT', mode: 'PLAN_ONLY', execution_authorized: false },
  execution_authorization: null,
  final_decision: null,
  final_human_decision: 'PENDING',
  execution_authorized_now: false,
  tasks: TASK_KEYS.map((key, index) => ({
    task_key: key,
    kind: index === 4 ? 'HUMAN_GATE' : 'AGENT_TASK',
    agent_key: index === 4 ? null : ['executive-orchestrator', 'qa-director', 'internal-auditor', 'executive-orchestrator'][index],
    department_id: index === 4 ? null : [1, 9, 14, 1][index],
    job_id: null,
    state: 'NOT_DISPATCHED',
    attempt: 0,
    delegation_verified: false,
    functional_status: 'NOT_EVALUATED',
    evidence_ref: `ev:${REQUEST}:${key}`,
    finished_at: null,
    last_error: null,
  })),
  rotations: [], findings: [], recovery: [],
  operative_census: { operative: 2, hugo_operative: true },
  blockers: ['EXECUTION_AUTHORIZATION_MISSING', 'FINAL_DECISION_PENDING'],
  evidence_state: 'NO_EVIDENCE',
  ...overrides,
})

const readerOf = snapshot => ({ readSnapshot: () => snapshot })
const superadmin = async () => ({ userId: 'u-1', superadmin: true, active: true })

async function withServer(handler, run) {
  const server = createServer((req, res) => handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try { await run(base) } finally { await new Promise(resolve => server.close(resolve)) }
}

const missionsOf = (list = [rawMission()], read = () => rawMission()) => ({
  list: user => list,
  read: (user, request) => (request === REQUEST ? read() : null),
  calls: [],
})

test('la lista de misiones exige token y devuelve datos normalizados del usuario del token', async () => {
  const missions = missionsOf()
  const handler = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions })
  await withServer(handler, async base => {
    const noToken = await fetch(`${base}/api/hive/company/missions`)
    assert.equal(noToken.status, 401)

    const ok = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(ok.status, 200)
    const body = await ok.json()
    assert.equal(body.environment, 'TEST')
    assert.equal(body.missions.length, 1)
    assert.equal(body.missions[0].request_id, REQUEST)
    assert.equal(body.missions[0].gates.execution_authorized, false)
    assert.deepEqual(body.missions[0].blockers, ['EXECUTION_AUTHORIZATION_MISSING', 'FINAL_DECISION_PENDING'])
    assert.equal(ok.headers.get('cache-control'), 'no-store')
  })
})

test('sin usuario Super Admin no hay misiones, ni siquiera con token válido', async () => {
  const missions = missionsOf()
  let identity = { userId: 'u-2', superadmin: false, active: true }
  const handler = createHiveConsoleApi({ reader: readerOf({}), verifyToken: async () => identity, missions })
  await withServer(handler, async base => {
    const forbidden = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(forbidden.status, 403)
    assert.deepEqual(await forbidden.json(), { code: 'SUPERADMIN_REQUIRED' })

    identity = { userId: 'u-3', superadmin: true, active: false }
    const inactive = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(inactive.status, 403)
    assert.deepEqual(await inactive.json(), { code: 'USER_INACTIVE' })
  })
})

test('la lectura de una misión no acepta query strings y valida el identificador antes de la base', async () => {
  let readCalls = 0
  const missions = { list: () => [], read: (user, request) => { readCalls += 1; return request === REQUEST ? rawMission() : null } }
  const handler = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions })
  await withServer(handler, async base => {
    const query = await fetch(`${base}/api/hive/company/mission?request_id=${REQUEST}`, { headers: { authorization: token } })
    assert.equal(query.status, 400)
    assert.deepEqual(await query.json(), { code: 'QUERY_NOT_ALLOWED' })

    const noOrigin = await fetch(`${base}/api/hive/company/mission`, {
      method: 'POST', headers: { authorization: token, 'content-type': 'application/json' },
      body: JSON.stringify({ request_id: REQUEST }),
    })
    assert.equal(noOrigin.status, 403)
    assert.deepEqual(await noOrigin.json(), { code: 'ORIGIN_DENIED' })

    const badId = await fetch(`${base}/api/hive/company/mission`, {
      method: 'POST', headers: { authorization: token, 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ request_id: '../otra' }),
    })
    assert.equal(badId.status, 400)
    assert.deepEqual(await badId.json(), { code: 'INVALID_REQUEST_ID' })
    assert.equal(readCalls, 0, 'la base no se toca con un identificador inválido')

    const notJson = await fetch(`${base}/api/hive/company/mission`, {
      method: 'POST', headers: { authorization: token, 'content-type': 'text/plain', origin: ORIGIN },
      body: 'request_id=x',
    })
    assert.equal(notJson.status, 415)

    const ok = await fetch(`${base}/api/hive/company/mission`, {
      method: 'POST', headers: { authorization: token, 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ request_id: REQUEST }),
    })
    assert.equal(ok.status, 200)
    assert.equal((await ok.json()).mission.tasks.length, 5)

    const missing = await fetch(`${base}/api/hive/company/mission`, {
      method: 'POST', headers: { authorization: token, 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify({ request_id: '44444444-4444-4444-8444-444444444444' }),
    })
    assert.equal(missing.status, 404)
    assert.deepEqual(await missing.json(), { code: 'MISSION_NOT_FOUND' })
  })
})

test('una fila con forma inesperada no se sirve: la API responde error, no un estado inventado', async () => {
  const broken = missionsOf([rawMission({ final_human_decision: 'APROBADA_POR_EL_AGENTE' })])
  const handler = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions: broken })
  await withServer(handler, async base => {
    const response = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'COMPANY_MISSION_INVALID' })
  })

  const badState = missionsOf([rawMission({ tasks: TAKS_BROKEN() })])
  const handler2 = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions: badState })
  await withServer(handler2, async base => {
    const response = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'COMPANY_MISSION_INVALID' })
  })
})

function TAKS_BROKEN() {
  const tasks = rawMission().tasks.map(task => ({ ...task }))
  tasks[0].state = 'CASI_LISTO'
  return tasks
}

test('sin la migración 12 la capacidad no se anuncia y la ruta responde 404', async () => {
  const handler = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions: null })
  await withServer(handler, async base => {
    const health = await fetch(`${base}/healthz`)
    const body = await health.json()
    assert.equal(body.code_version, CODE_VERSION)
    assert.ok(!body.capabilities.includes('company_missions'))
    const route = await fetch(`${base}/api/hive/company/missions`, { headers: { authorization: token } })
    assert.equal(route.status, 404)
  })
  const withMissions = createHiveConsoleApi({ reader: readerOf({}), verifyToken: superadmin, missions: missionsOf() })
  await withServer(withMissions, async base => {
    const body = await (await fetch(`${base}/healthz`)).json()
    assert.ok(body.capabilities.includes('company_missions'))
  })
})

test('las dos compuertas viajan separadas: autorización previa y decisión final', () => {
  const approvedExecution = normalizeMission(rawMission({
    execution_authorization: { mode: 'EXECUTE_APPROVED', approved_by: 'superadmin-ugo', created_at: '2026-12-01T10:00:00.000Z', revoked_at: null },
    final_human_decision: 'PENDING',
  }))
  assert.equal(approvedExecution.gates.execution_authorized, true)
  assert.equal(approvedExecution.gates.final_decided, false)

  const finalOnly = normalizeMission(rawMission({
    execution_authorization: null,
    final_decision: { decision: 'REJECTED', decided_by: 'superadmin-ugo', reason: 'faltan pruebas', decided_at: '2026-12-01T12:00:00.000Z' },
    final_human_decision: 'REJECTED',
  }))
  assert.equal(finalOnly.gates.execution_authorized, false)
  assert.equal(finalOnly.gates.final_decided, true)
  assert.equal(finalOnly.final_decision.decision, 'REJECTED')
})

test('normalizeMissions rechaza listas imposibles en vez de truncarlas en silencio', () => {
  assert.throws(() => normalizeMissions(null), CompanyMissionsError)
  assert.throws(() => normalizeMissions(Array.from({ length: 11 }, () => rawMission())), CompanyMissionsError)
  assert.throws(() => normalizeMission({ request_id: 'x' }), CompanyMissionsError)
  const many = normalizeMissions(Array.from({ length: 10 }, () => rawMission()))
  assert.equal(many.length, 10)
})
