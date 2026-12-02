// Etapa 12 · la consola «Empresa» y las misiones persistidas, de punta a punta del lado cliente.
//
// No se lee el código y se supone: se compila `src/mvp/companyMissions.ts` y se ejecuta contra un
// `fetch` simulado, así que se prueba el comportamiento real (rutas, cuerpo, validación de forma,
// errores) y no la existencia de una cadena de texto.
//
// Determinista: sin red, sin base, sin inferencia.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, renameSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const REQUEST = '33333333-3333-4333-8333-333333333333'
const TASK_KEYS = ['D1_INITIAL', 'D9_QA', 'D14_AUDIT', 'D1_FINAL', 'SUPER_ADMIN']

const CONSOLE = readFileSync('src/mvp/HiveConsole.tsx', 'utf8')
const CLIENTS = readFileSync('src/mvp/companyMissions.ts', 'utf8')
const SERVER = readFileSync('hive/console-api/server.mjs', 'utf8')
const CSS = readFileSync('src/mvp/hive-console.css', 'utf8')
const COPY = readFileSync('src/mvp/companyCopy.ts', 'utf8')

const serverMission = (overrides = {}) => ({
  version: 'company-missions-api-v1',
  request_id: REQUEST,
  created_at: '2026-12-01T10:00:00.000Z',
  prompt_excerpt: 'Analizar la integración Pix',
  plan: { version: 'company-mission-v1', status: 'REVIEW_MULTI_DEPARTMENT', mode: 'PLAN_ONLY', execution_authorized: false },
  execution_authorization: null,
  final_decision: null,
  final_human_decision: 'PENDING',
  execution_authorized_now: false,
  gates: { execution_authorized: false, execution_revoked: false, final_decided: false },
  tasks: TASK_KEYS.map((key, index) => ({
    task_key: key,
    kind: index === 4 ? 'HUMAN_GATE' : 'AGENT_TASK',
    agent_key: index === 4 ? null : ['executive-orchestrator', 'qa-director', 'internal-auditor', 'executive-orchestrator'][index],
    department_id: index === 4 ? null : [1, 9, 14, 1][index],
    state: 'NOT_DISPATCHED',
    delegation_verified: false,
    evidence_ref: `ev:${REQUEST}:${key}`,
  })),
  operative_census: { operative: 2, hugo_operative: true },
  findings: [],
  rotations: [],
  recovery: [],
  blockers: ['EXECUTION_AUTHORIZATION_MISSING', 'FINAL_DECISION_PENDING'],
  evidence_state: 'NO_EVIDENCE',
  counts: { tasks_succeeded: 0, tasks_pending: 4, findings_open: 0, rotations: 0, recoveries: 0 },
  ...overrides,
})

async function loadClientModule() {
  const tsc = 'node_modules/typescript/bin/tsc'
  if (!existsSync(tsc)) return null
  const outDir = mkdtempSync(join(tmpdir(), 'ugo-missions-'))
  execFileSync(process.execPath, [tsc, '--ignoreConfig',
    'src/mvp/companyMissions.ts', 'src/mvp/hiveConsoleApi.ts',
    '--target', 'es2022', '--module', 'esnext', '--moduleResolution', 'bundler',
    '--skipLibCheck', '--types', 'vite/client', '--outDir', outDir], { encoding: 'utf8', stdio: 'pipe' })
  // Node ESM exige extensión explícita en los imports relativos: se ajusta lo emitido, sin
  // tocar el fuente del proyecto.
  for (const file of ['companyMissions.js', 'hiveConsoleApi.js']) {
    const path = join(outDir, file)
    const patched = readFileSync(path, 'utf8').replace(/from '\.\/([A-Za-z0-9_]+)'/g, "from './$1.mjs'")
    writeFileSync(path, patched)
    renameSync(path, join(outDir, file.replace(/\.js$/, '.mjs')))
  }
  return import(`file://${join(outDir, 'companyMissions.mjs')}`)
}

test('las rutas del cliente y del servidor son las mismas y no se interpolan', () => {
  assert.match(CLIENTS, /COMPANY_MISSIONS_ROUTE = '\/api\/hive\/company\/missions'/)
  assert.match(CLIENTS, /COMPANY_MISSION_ROUTE = '\/api\/hive\/company\/mission'/)
  assert.match(SERVER, /url\.pathname === '\/api\/hive\/company\/missions'/)
  assert.match(SERVER, /url\.pathname === '\/api\/hive\/company\/mission'/)
  // Ninguna ruta se compone con plantillas: no hay forma de apuntar a otro endpoint.
  assert.equal(/`[^`]*\$\{[^}]*\}[^`]*api\/hive/.test(CLIENTS), false)
})

test('la pestaña Empresa muestra las misiones con texto traducido y sin datos inventados', () => {
  assert.match(CONSOLE, /ugo-hive-company-missions/)
  assert.match(CONSOLE, /loadCompanyMissions/)
  for (const key of ['missionsTitle', 'missionsHint', 'missionsLoading', 'missionsNone', 'missionsUnavailable',
    'missionExecutionGate', 'missionFinalGate', 'missionGranted', 'missionRevoked', 'missionFinalPending']) {
    assert.match(CONSOLE, new RegExp(`co\\.${key}\\b`), `la consola no usa co.${key}`)
  }
  // Los literales de la sección viven en companyCopy.ts (pt/es/en), no en el JSX.
  for (const literal of ['Missões persistidas', 'Misiones persistidas', 'Persisted missions']) {
    assert.equal(CONSOLE.includes(literal), false, `literal incrustado en el JSX: ${literal}`)
    assert.ok(COPY.includes(literal), `falta la traducción: ${literal}`)
  }
  // Nada de sondeo: una lectura por apertura, sin intervalos.
  assert.equal(/setInterval/.test(CLIENTS), false)
  assert.equal(/setInterval[^\n]*missions/.test(CONSOLE), false)
  // Estilos de la sección presentes.
  assert.match(CSS, /\.ugo-hive-company-missions\{/)
  assert.match(CSS, /data-evidence-state='HAS_DELEGATED_EVIDENCE'/)
})

test('el cliente normaliza la lista real y separa las dos compuertas', async t => {
  const client = await loadClientModule()
  if (!client) { t.skip('typescript no instalado en este entorno'); return }
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify({ environment: 'TEST', missions: [serverMission({
      execution_authorization: { mode: 'EXECUTE_APPROVED', approved_by: 'superadmin-ugo' },
      gates: { execution_authorized: true, execution_revoked: false, final_decided: false },
    })] }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const missions = await client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://hive.test/api/hive/company/missions')
  assert.equal(calls[0].init.method, 'GET')
  assert.match(calls[0].init.headers.authorization, /^Bearer /)
  assert.equal(missions.length, 1)
  assert.equal(missions[0].gates.execution_authorized, true)
  assert.equal(missions[0].gates.final_decided, false)
  assert.equal(missions[0].final_decision, 'PENDING')
  assert.equal(missions[0].tasks.length, 5)
  assert.deepEqual(missions[0].blockers, ['EXECUTION_AUTHORIZATION_MISSING', 'FINAL_DECISION_PENDING'])
})

test('el cliente rechaza formas raras, errores de sesión y estados desconocidos', async t => {
  const client = await loadClientModule()
  if (!client) { t.skip('typescript no instalado en este entorno'); return }
  const respond = (status, body) => async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  await assert.rejects(
    client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl: respond(200, { environment: 'TEST', missions: [serverMission({ final_human_decision: 'DECIDIDA_POR_AGENTE' })] }) }),
    error => error.code === 'INVALID')
  await assert.rejects(
    client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl: respond(200, { environment: 'TEST', missions: [serverMission({ tasks: serverMission().tasks.slice(0, 4) })] }) }),
    error => error.code === 'INVALID')
  await assert.rejects(
    client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl: respond(401, { code: 'AUTH_REQUIRED' }) }),
    error => error.code === 'AUTH_REQUIRED')
  await assert.rejects(
    client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl: respond(403, { code: 'SUPERADMIN_REQUIRED' }) }),
    error => error.code === 'FORBIDDEN')
  await assert.rejects(
    client.loadCompanyMissions({ token: 't'.repeat(30), endpoint: 'https://hive.test', fetchImpl: respond(200, { missions: [] }) }),
    error => error.code === 'INVALID')
})

test('la lectura de una misión viaja por cuerpo y no por URL', async t => {
  const client = await loadClientModule()
  if (!client) { t.skip('typescript no instalado en este entorno'); return }
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), init })
    return new Response(JSON.stringify({ environment: 'TEST', mission: serverMission({ final_human_decision: 'APPROVED', gates: { execution_authorized: true, execution_revoked: false, final_decided: true } }) }), { status: 200, headers: { 'content-type': 'application/json' } })
  }
  const mission = await client.loadCompanyMission({ token: 't'.repeat(30), endpoint: 'https://hive.test', requestId: REQUEST, fetchImpl })
  assert.equal(calls[0].url, 'https://hive.test/api/hive/company/mission')
  assert.equal(calls[0].init.method, 'POST')
  assert.deepEqual(JSON.parse(calls[0].init.body), { request_id: REQUEST })
  assert.equal(calls[0].url.includes('?'), false)
  assert.equal(mission.final_decision, 'APPROVED')
  assert.equal(mission.gates.final_decided, true)

  await assert.rejects(
    client.loadCompanyMission({ token: 't'.repeat(30), endpoint: 'https://hive.test', requestId: 'no-es-uuid', fetchImpl }),
    error => error.code === 'INVALID')
})

test('los estados de trabajo que la consola pinta son los mismos que acepta la API', () => {
  const contract = readFileSync('hive/console-api/company-missions.mjs', 'utf8')
  const listed = [...contract.matchAll(/'(NOT_DISPATCHED|QUEUED|LEASED|RUNNING|SUCCEEDED|FAILED|CANCELLED)'/g)].map(match => match[1])
  for (const state of new Set(listed)) assert.ok(CLIENTS.includes(`'${state}'`), `el cliente no contempla ${state}`)
  assert.equal(CLIENTS.includes('SUCCEEDED'), true)
  assert.equal(CLIENTS.includes('COMPLETED'), false, 'el cliente no debe inventar un estado que la API no envía')
})
