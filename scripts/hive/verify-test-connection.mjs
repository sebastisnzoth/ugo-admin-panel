#!/usr/bin/env node
// Verificación de la conexión TEST real: Vercel (panel) ↔ Render (consola Hive) ↔ Neon.
//
// Se ejecuta desde una máquina con red (el sandbox del agente no tiene egreso a Vercel, Render ni
// Neon) y comprueba el despliegue REAL, no el commit:
//
//   UGO_VERIFY_JWT='<access_token del Super Admin>' node scripts/hive/verify-test-connection.mjs
//
// El token se lee SIEMPRE de la variable de entorno, nunca de argv, y no se imprime ni se registra
// en ningún momento (sólo se informa su longitud). Sin token, las pruebas autenticadas quedan
// PENDING y el proceso sale con código 2, no con 0: no se puede declarar verde lo que no se probó.
//
// Comprueba:
//   1. Render está vivo y publica la versión de código esperada.
//   2. La consola rechaza anónimos (401) antes de mirar nada más.
//   3. Con sesión de Super Admin: /api/hive/me devuelve la identidad real sin exponer tokens,
//      el snapshot trae 13 departamentos con los titulares canónicos y la misión PREPARED.
//   4. CORS: el origen del panel está permitido; un origen ajeno no.
//   5. El interruptor de ejecución sigue apagado y los holds siguen declarados.

// La lista esperada sale del propio catálogo del backend: si alguien la cambia, esto falla.
import { DEPARTMENT_TITULARS } from '../../hive/console-api/snapshot.mjs'
const EXPECTED_TITULARS = Object.fromEntries(DEPARTMENT_TITULARS.map(row => [`D${row.department_id}`, row.agent_key]))

const args = Object.fromEntries(process.argv.slice(2).filter(arg => arg.startsWith('--')).map(arg => arg.replace(/^--/, '').split('=')))
const PANEL = (args.panel || 'https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app').replace(/\/$/, '')
const API = (args.api || 'https://ugo-hive-console-api.onrender.com').replace(/\/$/, '')
const JWT = String(process.env.UGO_VERIFY_JWT || '').trim()
const EXPECTED_CODE = args.code || 'stage15-console-v2'
const TIMEOUT_MS = Number(args.timeout || 15000)

const results = []
let pending = 0
const record = (id, ok, detail) => {
  results.push({ id, state: ok === null ? 'PENDING' : ok ? 'PASS' : 'FAIL', detail })
  if (ok === null) pending += 1
}

async function call(url, init = {}) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  const started = Date.now()
  try {
    const response = await fetch(url, { ...init, signal: controller.signal, redirect: 'manual' })
    const text = await response.text()
    let json = null
    try { json = JSON.parse(text) } catch { /* respuesta no JSON */ }
    return { status: response.status, headers: response.headers, text, json, ms: Date.now() - started }
  } catch (error) {
    return { status: 0, error: error instanceof Error ? error.message : String(error), headers: new Headers(), text: '', json: null, ms: Date.now() - started }
  } finally {
    clearTimeout(timer)
  }
}

const auth = token => ({ Authorization: `Bearer ${token}` })

// ── 1. Render vivo ────────────────────────────────────────────────────────────────────────────
const health = await call(`${API}/healthz`)
record('render.healthz', health.status === 200, `HTTP ${health.status} · ${health.ms} ms`)
record('render.code_version', String(health.json?.code_version || health.json?.version || '') === EXPECTED_CODE,
  `esperado ${EXPECTED_CODE} · recibido ${health.json?.code_version || health.json?.version || 'n/d'}`)
record('render.environment', String(health.json?.environment || '') === 'TEST', `environment=${health.json?.environment || 'n/d'}`)

// ── 2. Anónimos rechazados ───────────────────────────────────────────────────────────────────
const anonSnapshot = await call(`${API}/api/hive/snapshot`)
record('anon.snapshot', anonSnapshot.status === 401, `HTTP ${anonSnapshot.status}`)
const anonMe = await call(`${API}/api/hive/me`)
record('anon.me', anonMe.status === 401, `HTTP ${anonMe.status}`)
record('anon.no_secret_leak', !JSON.stringify(anonMe.json || {}).match(/service_role|SUPABASE_SERVICE|eyJhbGciOi/), 'la respuesta de error no nombra credenciales')

// ── 3. CORS ─────────────────────────────────────────────────────────────────────────────────
const corsAllowed = await call(`${API}/api/hive/snapshot`, {
  method: 'OPTIONS',
  headers: { Origin: PANEL, 'Access-Control-Request-Method': 'GET' },
})
const allowOrigin = corsAllowed.headers.get('access-control-allow-origin') || ''
record('cors.panel_origin', allowOrigin === PANEL || allowOrigin === '*', `allow-origin=${allowOrigin || 'ausente'}`)
const corsForeign = await call(`${API}/api/hive/snapshot`, {
  method: 'OPTIONS',
  headers: { Origin: 'https://origen-ajeno.example', 'Access-Control-Request-Method': 'GET' },
})
const foreignAllow = corsForeign.headers.get('access-control-allow-origin') || ''
record('cors.foreign_origin', foreignAllow !== 'https://origen-ajeno.example', `allow-origin=${foreignAllow || 'ausente'}`)

// ── 4. Panel servido ────────────────────────────────────────────────────────────────────────
const panelHtml = await call(PANEL)
record('panel.served', panelHtml.status === 200 && /<html/i.test(panelHtml.text), `HTTP ${panelHtml.status} · ${panelHtml.text.length} bytes`)
const panelOrigin = panelHtml.headers.get('x-vercel-id') ? 'vercel' : 'desconocido'
record('panel.deployment', Boolean(panelHtml.headers.get('x-vercel-id')), `rastro de despliegue: ${panelOrigin}`)

// ── 5. Sesión real (requiere JWT) ───────────────────────────────────────────────────────────
if (!JWT) {
  for (const id of ['me.superadmin', 'me.no_token_leak', 'snapshot.auth', 'snapshot.departments', 'snapshot.titulars', 'snapshot.plan', 'snapshot.holds', 'inactive.rejected', 'nonadmin.rejected', 'post.origin_gate', 'post.query_gate']) {
    record(id, null, 'sin UGO_VERIFY_JWT: no se puede verificar sin una sesión real de Super Admin')
  }
} else {
  console.log(`token: ${JWT.length} caracteres (no se imprime ni se registra)`)
  const me = await call(`${API}/api/hive/me`, { headers: auth(JWT) })
  const operator = me.json?.operator || {}
  record('me.superadmin', me.status === 200 && operator.role === 'SUPER_ADMIN' && operator.active === true,
    `HTTP ${me.status} · rol=${operator.role || 'n/d'} · activo=${operator.active}`)
  record('me.no_token_leak', !/eyJhbGciOi|refresh_token|service_role/i.test(me.text), 'la identidad se sirve sin token ni clave')
  record('me.verified_by', me.json?.verified_by === 'SERVER_JWT', `verified_by=${me.json?.verified_by || 'n/d'}`)
  if (operator.user_id) console.log(`UUID del operador (para el registro del paso 3): ${operator.user_id}`)

  const snapshot = await call(`${API}/api/hive/snapshot`, { headers: auth(JWT) })
  record('snapshot.auth', snapshot.status === 200, `HTTP ${snapshot.status}`)
  const departments = snapshot.json?.departments || snapshot.json?.company?.departments || []
  record('snapshot.departments', Array.isArray(departments) && departments.length === 13, `${Array.isArray(departments) ? departments.length : 0} departamentos`)
  const titularByDept = new Map(departments.map(dept => [String(dept.code || dept.department_code || dept.id), String(dept.titular?.agent_key || dept.titular_agent_key || dept.titular || '')]))
  const mismatched = Object.entries(EXPECTED_TITULARS).filter(([code, agent]) => titularByDept.get(code) !== agent).map(([code, agent]) => `${code}: esperado ${agent}, recibido ${titularByDept.get(code) || 'n/d'}`)
  record('snapshot.titulars', mismatched.length === 0, mismatched.join(' · ') || `${Object.keys(EXPECTED_TITULARS).length} titulares canónicos confirmados`)
  const mission = snapshot.json?.company?.mission || snapshot.json?.mission || null
  record('snapshot.plan', Boolean(mission) && String(mission.phase || mission.status || '').includes('PREPARED') && Number(mission.jobs_created ?? mission.jobsCreated ?? 0) === 0,
    `fase=${mission?.phase || mission?.status || 'n/d'} · jobs=${mission?.jobs_created ?? mission?.jobsCreated ?? 'n/d'}`)
  const holds = snapshot.json?.holds || snapshot.json?.deployment_holds?.holds || []
  record('snapshot.holds', Array.isArray(holds) && holds.includes('plan_dispatch'), `holds=${JSON.stringify(holds)}`)
  const dispatch = snapshot.json?.activation?.dispatch_enabled ?? snapshot.json?.plan_dispatch_enabled
  record('snapshot.dispatch_off', dispatch === false, `dispatch_enabled=${String(dispatch)}`)

  // POST: la consola exige Origin permitido y rechaza querystring.
  const postNoOrigin = await call(`${API}/api/hive/plan`, { method: 'POST', headers: { ...auth(JWT), 'Content-Type': 'application/json' }, body: '{}' })
  record('post.origin_gate', postNoOrigin.status === 403 || postNoOrigin.json?.code === 'ORIGIN_DENIED', `HTTP ${postNoOrigin.status} · code=${postNoOrigin.json?.code || 'n/d'}`)
  const postQuery = await call(`${API}/api/hive/plan?x=1`, { method: 'POST', headers: { ...auth(JWT), Origin: PANEL, 'Content-Type': 'application/json' }, body: '{}' })
  record('post.query_gate', postQuery.status === 400 || postQuery.json?.code === 'QUERY_NOT_ALLOWED', `HTTP ${postQuery.status} · code=${postQuery.json?.code || 'n/d'}`)

  // Un usuario inactivo o sin rol de Super Admin debe recibir 403. Se prueban sólo si el operador
  // consigue un token de esas cuentas, que este script no fabrica (no crea identidades).
  for (const id of ['inactive.rejected', 'nonadmin.rejected']) {
    const token = String(process.env[id === 'inactive.rejected' ? 'UGO_VERIFY_JWT_INACTIVE' : 'UGO_VERIFY_JWT_NONADMIN'] || '').trim()
    if (!token) { record(id, null, 'requiere UGO_VERIFY_JWT_INACTIVE / UGO_VERIFY_JWT_NONADMIN'); continue }
    const probe = await call(`${API}/api/hive/me`, { headers: auth(token) })
    record(id, probe.status === 403, `HTTP ${probe.status}`)
  }
}

// ── Informe ────────────────────────────────────────────────────────────────────────────────
const width = Math.max(...results.map(row => row.id.length))
for (const row of results) console.log(`${row.state.padEnd(7)} ${row.id.padEnd(width)}  ${row.detail}`)
const failed = results.filter(row => row.state === 'FAIL').length
const passed = results.filter(row => row.state === 'PASS').length
console.log(`\n${passed} PASS · ${failed} FAIL · ${pending} PENDING · panel ${PANEL} · api ${API}`)
process.exit(failed ? 1 : pending ? 2 : 0)
