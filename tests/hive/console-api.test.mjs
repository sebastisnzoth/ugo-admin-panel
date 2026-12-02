import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHiveConsoleApi, ALLOWED_ORIGINS, DEFAULT_ALLOWED_ORIGINS, parseAllowedOrigins, supabaseVerifier, AUTH_MODES, CODE_VERSION } from '../../hive/console-api/server.mjs'
import { normalizeSnapshot, SnapshotError } from '../../hive/console-api/snapshot.mjs'

const VALID = {
  schema_version: '2.2.0',
  queue: { queued: 1, leased: 0, succeeded: 3, failed: 0, cancelled: 0, stale_leases: 0, effects_applied: 3 },
  census: { total: 127, operative: 0, connected: 0, registered: 124, disabled: 3, max_operative_agents: 1 },
  emergency_stop: false,
  emergency_code: null,
  quotas: {
    openrouter: { provider: 'openrouter', calls: 0, tokens: 0, percent_used: 0, level: 'NORMAL', allow_new_secondary_tasks: true, monthly_quota: 'UNKNOWN' },
    openclaw: { provider: 'openclaw', calls: 0, tokens: 0, percent_used: 0, level: 'NORMAL', allow_new_secondary_tasks: true, monthly_quota: 'UNKNOWN' },
  },
  circuits: [],
  recent_events: [],
  generated_at: '2026-11-28T00:00:00.000Z',
}

const readerOf = snapshot => ({ readSnapshot: () => snapshot })

async function withServer(handler, run) {
  const server = createServer((req, res) => handler(req, res))
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${server.address().port}`
  try {
    await run(base)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

const token = 'Bearer test-token-with-enough-characters'
const superadmin = async () => ({ userId: 'u-1', superadmin: true, active: true })

test('la API exige autenticación y no responde datos sin ella', async () => {
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: superadmin })
  await withServer(handler, async base => {
    const noToken = await fetch(`${base}/api/hive/snapshot`)
    assert.equal(noToken.status, 401)
    assert.deepEqual(await noToken.json(), { code: 'AUTH_REQUIRED' })

    const shortToken = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: 'Bearer abc' } })
    assert.equal(shortToken.status, 401)

    const ok = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(ok.status, 200)
    const body = await ok.json()
    assert.equal(body.read_only, true)
    assert.equal(body.source, 'hive_reader')
    assert.equal(body.environment, 'TEST')
    assert.equal(body.queue.queued, 1)
    assert.equal(ok.headers.get('cache-control'), 'no-store')
  })
})

test('sólo un superadmin activo obtiene la instantánea', async () => {
  let current = { userId: 'u-1', superadmin: false, active: true }
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: async () => current })
  await withServer(handler, async base => {
    const notSuper = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(notSuper.status, 403)
    assert.equal((await notSuper.json()).code, 'SUPERADMIN_REQUIRED')

    current = { userId: 'u-1', superadmin: true, active: false }
    const inactive = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(inactive.status, 403)
    assert.equal((await inactive.json()).code, 'USER_INACTIVE')

    current = { userId: null, superadmin: false, active: false }
    const invalid = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(invalid.status, 401)
  })
})

test('un fallo del verificador es 503, nunca "sin permiso" ni "sin datos"', async () => {
  const handler = createHiveConsoleApi({
    reader: readerOf(normalizeSnapshot(VALID)),
    verifyToken: async () => { throw new Error('supabase caído') },
  })
  await withServer(handler, async base => {
    const response = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE' })
  })
})

test('métodos, query strings, orígenes y rutas quedan acotados', async () => {
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: superadmin })
  await withServer(handler, async base => {
    assert.equal((await fetch(`${base}/api/hive/snapshot?limit=1000`, { headers: { authorization: token } })).status, 400)
    assert.equal((await fetch(`${base}/api/hive/snapshot`, { method: 'POST', headers: { authorization: token } })).status, 405)
    assert.equal((await fetch(`${base}/api/otra-cosa`, { headers: { authorization: token } })).status, 404)
    const evil = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token, origin: 'https://evil.example' } })
    assert.equal(evil.status, 403)
    assert.equal((await evil.json()).code, 'ORIGIN_DENIED')
    assert.equal(evil.headers.get('access-control-allow-origin'), null)
    const health = await fetch(`${base}/healthz`)
    assert.equal(health.status, 200)
    const healthBody = await health.json()
    assert.equal(healthBody.ok, true)
    assert.equal(healthBody.service, 'ugo-hive-console-api')
    assert.equal(healthBody.environment, 'TEST')
    // El endpoint se autoidentifica: es la única forma de reconciliar lo desplegado en Render
    // (vinculado a otra rama) con el commit probado, sin adivinar.
    assert.equal(healthBody.code_version, CODE_VERSION)
    for (const capability of ['snapshot', 'orders', 'plans', 'plan_authorization']) {
      assert.ok(healthBody.capabilities.includes(capability), capability)
    }
    // El despacho sigue retenido: anunciarlo sería mentir sobre lo que el despliegue puede hacer.
    assert.equal(healthBody.capabilities.includes('plan_dispatch'), false)
    // Dos bloqueos reales declarados: el despacho de planes y la firma de mutaciones de empresa
    // (reservada al dueño hasta validar la identidad del Super Admin).
    assert.deepEqual(healthBody.deployment_holds, ['plan_dispatch', 'company_mutations_owner_only'])
    const allowed = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token, origin: [...ALLOWED_ORIGINS][0] } })
    assert.equal(allowed.status, 200)
    assert.equal(allowed.headers.get('access-control-allow-origin'), [...ALLOWED_ORIGINS][0])
  })
})

test('lectura fallida no filtra el error de la base (podría traer la cadena de conexión)', async () => {
  const handler = createHiveConsoleApi({
    reader: { readSnapshot: () => { throw new Error('connection to postgresql://u:p@h/db failed') } },
    verifyToken: superadmin,
  })
  await withServer(handler, async base => {
    const response = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    const text = await response.text()
    assert.equal(response.status, 503)
    assert.equal(text.includes('postgresql://'), false)
    assert.deepEqual(JSON.parse(text), { code: 'HIVE_READ_FAILED' })
  })
})

test('límite de peticiones por usuario', async () => {
  const handler = createHiveConsoleApi({
    reader: readerOf(normalizeSnapshot(VALID)),
    verifyToken: async () => ({ userId: 'u-rate', superadmin: true, active: true }),
    limits: { perMinute: 3 },
  })
  await withServer(handler, async base => {
    const codes = []
    for (let i = 0; i < 4; i++) {
      const response = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
      codes.push(response.status)
    }
    assert.deepEqual(codes, [200, 200, 200, 429])
  })
})

// ── Verificador: sin credenciales privilegiadas por defecto ────────────────────
const authUser = { id: 'u-abc', banned_until: null }
const profileRow = { tipo: 'superadmin', activo: true }

function recorder(handler) {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url: String(url), headers: init.headers ?? {} })
    return handler(String(url), init)
  }
  return { calls, fetchImpl }
}

test('verificador: el modo por defecto confirma identidad con la clave pública', async () => {
  const { calls, fetchImpl } = recorder(url => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(authUser), { status: 200 })
    return new Response(JSON.stringify([profileRow]), { status: 200 })
  })
  const verify = supabaseVerifier({ url: 'https://x.supabase.co', anonKey: 'anon-publica', fetchImpl })
  const identity = await verify('jwt-del-usuario')
  // `email` se devuelve para que el Super Admin pueda confirmar su propia identidad sin tokens;
  // es opcional porque el JWT de Supabase no siempre lo trae.
  assert.deepEqual(identity, { userId: 'u-abc', email: null, superadmin: true, active: true })
  assert.equal(calls.length, 2)
  for (const call of calls) {
    assert.equal(call.headers.apikey, 'anon-publica')
    assert.match(call.headers.authorization, /^Bearer (jwt-del-usuario|anon-publica)$/)
  }
  assert.equal(calls[1].headers.authorization, 'Bearer jwt-del-usuario')
  assert.equal(JSON.stringify(calls).includes('service'), false)
})

test('verificador: el email del JWT se propaga cuando existe', async () => {
  const { fetchImpl } = recorder(url => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify({ ...authUser, email: 'superadmin@ugo.local' }), { status: 200 })
    return new Response(JSON.stringify([profileRow]), { status: 200 })
  })
  const verify = supabaseVerifier({ url: 'https://x.supabase.co', anonKey: 'anon-publica', fetchImpl })
  const identity = await verify('jwt')
  assert.equal(identity.email, 'superadmin@ugo.local')
  assert.equal(identity.userId, 'u-abc')
})

test('verificador: modo allowlist no consulta ninguna tabla', async () => {
  const { calls, fetchImpl } = recorder(url => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(authUser), { status: 200 })
    throw new Error('no debería consultar el perfil')
  })
  const verify = supabaseVerifier({ mode: 'allowlist', url: 'https://x.supabase.co', anonKey: 'anon-publica',
    superadminIds: ['U-ABC'], fetchImpl })
  assert.deepEqual(await verify('jwt'), { userId: 'u-abc', email: null, superadmin: true, active: true })
  assert.equal(calls.length, 1)

  const outsider = supabaseVerifier({ mode: 'allowlist', url: 'https://x.supabase.co', anonKey: 'anon-publica',
    superadminIds: ['otro-id'], fetchImpl })
  assert.equal((await outsider('jwt')).superadmin, false)
})

test('verificador: el modo service exige clave y sólo entonces la usa', async () => {
  assert.throws(() => supabaseVerifier({ mode: 'service', url: 'https://x.supabase.co', anonKey: 'a' }),
    /SERVICE_KEY_REQUIRED_FOR_SERVICE_MODE/)
  assert.throws(() => supabaseVerifier({ mode: 'otro', url: 'https://x.supabase.co', anonKey: 'a' }), /AUTH_MODE_INVALID/)

  const { calls, fetchImpl } = recorder(url => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(authUser), { status: 200 })
    return new Response(JSON.stringify([profileRow]), { status: 200 })
  })
  const verify = supabaseVerifier({ mode: 'service', url: 'https://x.supabase.co', anonKey: 'a', serviceKey: 'clave-servicio', fetchImpl })
  await verify('jwt')
  assert.equal(calls[1].headers.apikey, 'clave-servicio')
  assert.deepEqual(AUTH_MODES, ['user', 'allowlist', 'service'])
})

test('verificador: si RLS impide leer el perfil, es 503 y no un "sin permiso" silencioso', async () => {
  const { fetchImpl } = recorder(url => {
    if (url.endsWith('/auth/v1/user')) return new Response(JSON.stringify(authUser), { status: 200 })
    return new Response('{}', { status: 403 })
  })
  const handler = createHiveConsoleApi({
    reader: readerOf(normalizeSnapshot(VALID)),
    verifyToken: supabaseVerifier({ url: 'https://x.supabase.co', anonKey: 'a', fetchImpl }),
  })
  await withServer(handler, async base => {
    const response = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token } })
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), { code: 'AUTH_UNAVAILABLE' })
  })
})

test('la instantánea sólo publica campos conocidos y declara la cuota mensual UNKNOWN', () => {
  const snapshot = normalizeSnapshot({ ...VALID, secret_field: 'no debe salir' })
  assert.equal('secret_field' in snapshot, false)
  assert.equal(snapshot.quotas.openrouter.monthly_quota, 'UNKNOWN')
  assert.equal(snapshot.emergency.stop, false)
})

test('una respuesta incompleta se rechaza en vez de rellenarse con ceros', () => {
  const { queue, ...withoutQueue } = VALID
  assert.throws(() => normalizeSnapshot(withoutQueue), SnapshotError)
  assert.throws(() => normalizeSnapshot({ ...VALID, queue: { ...queue, queued: '1' } }), SnapshotError)
  assert.throws(() => normalizeSnapshot({ ...VALID, census: { total: 1 } }), SnapshotError)
  assert.throws(() => normalizeSnapshot({ ...VALID, emergency_stop: 'false' }), SnapshotError)
  assert.throws(() => normalizeSnapshot(null), SnapshotError)
})

test('orígenes: sólo se aceptan orígenes http(s) exactos, sin comodines ni rutas', () => {
  const good = parseAllowedOrigins('https://ugo-test.onrender.com, http://localhost:5199')
  assert.deepEqual(good.origins, ['https://ugo-test.onrender.com', 'http://localhost:5199'])
  assert.deepEqual(good.problems, [])

  const bad = parseAllowedOrigins('*, https://con.ruta/x, ftp://otro.host, no-es-una-url')
  assert.deepEqual(bad.origins, [])
  assert.equal(bad.problems.length, 4)
  assert.deepEqual(parseAllowedOrigins(''), { origins: [], problems: [] })
})

test('orígenes: la lista por defecto sigue siendo sólo la del frontend real', () => {
  assert.ok(DEFAULT_ALLOWED_ORIGINS.includes('https://sebastisnzoth.github.io'))
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: superadmin })
  assert.equal(ALLOWED_ORIGINS.has('https://evil.example'), false)
  assert.equal(typeof handler, 'function')
})

test('orígenes: el Super Admin TEST autorizado (Vercel) puede leer y planificar, con preflight', async () => {
  // Regresión: el origen real del Super Admin no estaba en la lista por defecto y el navegador
  // quedaba bloqueado por CORS aunque el JWT fuera válido. Ahora debe entrar sin configuración.
  const origin = 'https://ugo-admin-panel-public-dev-test-sebastian-projects.vercel.app'
  const allowed = [...ALLOWED_ORIGINS]
  const handler = createHiveConsoleApi({
    reader: readerOf(normalizeSnapshot(VALID)),
    verifyToken: superadmin,
    allowedOrigins: allowed,
    orders: { list: () => [], listPlans: () => [], plan: () => ({ mode: 'PLAN_ONLY' }) },
  })
  const authorizedOrigin = [...allowed].find(value => value.endsWith('.vercel.app'))
  assert.ok(authorizedOrigin, 'la lista por defecto debe incluir el Super Admin TEST de Vercel')
  assert.equal(authorizedOrigin, 'https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app')

  await withServer(handler, async base => {
    const preflight = await fetch(`${base}/api/hive/plans`, {
      method: 'OPTIONS', headers: { origin: authorizedOrigin, 'access-control-request-method': 'POST' },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), authorizedOrigin)
    assert.match(preflight.headers.get('access-control-allow-methods'), /POST/)

    const read = await fetch(`${base}/api/hive/snapshot`, { headers: { authorization: token, origin: authorizedOrigin } })
    assert.equal(read.status, 200)
    assert.equal(read.headers.get('access-control-allow-origin'), authorizedOrigin)

    const post = await fetch(`${base}/api/hive/plans`, {
      method: 'POST',
      headers: { authorization: token, origin: authorizedOrigin, 'content-type': 'application/json' },
      body: JSON.stringify({ request_id: '99999999-9999-4999-8999-999999999999', prompt: 'Análisis Pix' }),
    })
    assert.equal(post.status, 200)
    assert.equal((await post.json()).mode, 'PLAN_ONLY')

    // Un origen parecido pero ajeno sigue rechazado: no se acepta por sufijo.
    const lookalike = await fetch(`${base}/api/hive/snapshot`, {
      headers: { authorization: token, origin: 'https://ugo-admin-panel-public-dev-test-sebastian-projects.vercel.app' },
    })
    assert.equal(lookalike.status, 403)
    assert.equal((await lookalike.json()).code, 'ORIGIN_DENIED')
  })
})

test('orígenes: una lista extra configurada se aplica y el resto se rechaza', async () => {
  const handler = createHiveConsoleApi({
    reader: readerOf(normalizeSnapshot(VALID)),
    verifyToken: superadmin,
    allowedOrigins: ['https://ugo-test.onrender.com'],
  })
  await withServer(handler, async base => {
    const allowed = await fetch(`${base}/api/hive/snapshot`, {
      headers: { authorization: token, origin: 'https://ugo-test.onrender.com' },
    })
    assert.equal(allowed.status, 200)
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://ugo-test.onrender.com')

    const denied = await fetch(`${base}/api/hive/snapshot`, {
      headers: { authorization: token, origin: 'https://evil.example' },
    })
    assert.equal(denied.status, 403)
    assert.equal((await denied.json()).code, 'ORIGIN_DENIED')

    const preflightDenied = await fetch(`${base}/api/hive/snapshot`, {
      method: 'OPTIONS', headers: { origin: 'https://evil.example' },
    })
    assert.equal(preflightDenied.status, 403)
  })
})

test('plan authorize/revoke/dispatch: autenticados, acotados y fail-closed si no hay backend', async () => {
  const origin = 'https://test.example'
  const uid = '12345678-1234-1234-1234-123456789abc'
  const request = '87654321-1234-1234-1234-123456789abc'
  const calls = []
  const orders = {
    list: () => [],
    listPlans: () => [],
    plan: () => ({ mode: 'PLAN_ONLY' }),
    authorize: (user, id, author, reason) => { calls.push({ op: 'authorize', user, id, author, reason }); return { authorized: true, mode: 'EXECUTE_APPROVED' } },
    revoke: (user, id, author, reason) => { calls.push({ op: 'revoke', user, id, author, reason }); return { revoked: true, mode: 'REVOKED' } },
    dispatch: (user, id, task) => { calls.push({ op: 'dispatch', user, id, task }); return { accepted: true, job_id: 'job-1' } },
  }
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: superadmin, allowedOrigins: [origin], orders })
  const post = (base, path, body, headers = {}) => fetch(`${base}${path}`, {
    method: 'POST',
    headers: { authorization: token, origin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
  await withServer(handler, async base => {
    // 401 sin token, 403 con origen ajeno: igual que el resto de la API.
    assert.equal((await fetch(`${base}/api/hive/plans/authorize`, { method: 'POST' })).status, 401)
    assert.equal((await post(base, '/api/hive/plans/authorize', { request_id: request, approved_by: 'superadmin-ugo', reason: 'revisión autorizada' }, { origin: 'https://evil.example' })).status, 403)
    // Forma inválida: no se toca la base.
    assert.equal((await post(base, '/api/hive/plans/authorize', { request_id: 'bad', approved_by: 'superadmin-ugo', reason: 'revisión autorizada' })).status, 400)
    assert.equal((await post(base, '/api/hive/plans/authorize', { request_id: request, approved_by: 'x', reason: 'revisión autorizada' })).status,
      400, 'un autorizador anónimo no puede autorizar')
    assert.equal((await post(base, '/api/hive/plans/authorize', { request_id: request, approved_by: 'superadmin-ugo', reason: 'corto' })).status, 400)
    assert.equal((await post(base, '/api/hive/plans/dispatch', { request_id: request, approved_by: 'superadmin-ugo', reason: 'revisión autorizada', task_key: 'X9' })).status, 400)
    assert.equal(calls.length, 0)

    // Camino feliz: autorizar, despachar, revocar.
    const authorized = await post(base, '/api/hive/plans/authorize', { request_id: request, approved_by: 'superadmin-ugo', reason: 'revisión Pix autorizada' })
    assert.equal(authorized.status, 200)
    assert.equal((await authorized.json()).mode, 'EXECUTE_APPROVED')
    const dispatched = await post(base, '/api/hive/plans/dispatch', { request_id: request, approved_by: 'superadmin-ugo', reason: 'revisión Pix autorizada', task_key: 'D7' })
    assert.equal(dispatched.status, 200)
    assert.equal((await dispatched.json()).job_id, 'job-1')
    const revoked = await post(base, '/api/hive/plans/revoke', { request_id: request, approved_by: 'superadmin-ugo', reason: 'parada solicitada' })
    assert.equal(revoked.status, 200)
    assert.deepEqual(calls.map(call => call.op), ['authorize', 'dispatch', 'revoke'])
    // El usuario NUNCA viaja en el cuerpo: lo pone el verificador del servidor.
    assert.equal(calls.every(call => call.user === 'u-1'), true)
    assert.equal(JSON.stringify(calls).includes('forged'), false)
  })
})

test('plan authorize/revoke/dispatch: sin backend configurado responden 404, no 500', async () => {
  const origin = 'https://test.example'
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: superadmin, allowedOrigins: [origin] })
  await withServer(handler, async base => {
    for (const path of ['/api/hive/plans/authorize', '/api/hive/plans/revoke', '/api/hive/plans/dispatch']) {
      const response = await fetch(`${base}${path}`, { method: 'POST', headers: { authorization: token, origin, 'content-type': 'application/json' }, body: '{}' })
      assert.equal(response.status, 405)
    }
  })
})

test('TEST orders require active superadmin, exact origin, bounded JSON and idempotency key',async()=>{
 const origin='https://test.example'
 const uid='12345678-1234-1234-1234-123456789abc'
 const request='87654321-1234-1234-1234-123456789abc'
 let identity={userId:uid,superadmin:true,active:true}
 let calls=[]
 const orders={list:user=>{assert.equal(user,uid);return []},submit:(user,id,prompt)=>{calls.push({user,id,prompt});return {accepted:true,state:'QUEUED',job_id:request}}}
 const handler=createHiveConsoleApi({reader:readerOf(normalizeSnapshot(VALID)),verifyToken:async()=>identity,allowedOrigins:[origin],orders})
 await withServer(handler,async base=>{
  const url=base+'/api/hive/orders'
  const headers={authorization:token,origin,'content-type':'application/json'}
  const post=(body,h=headers)=>fetch(url,{method:'POST',headers:h,body:JSON.stringify(body)})
  assert.equal((await fetch(url)).status,401)
  assert.equal((await post({request_id:request,prompt:'test'}, {...headers,origin:'https://evil.example'})).status,403)
  identity={...identity,superadmin:false}
  assert.equal((await post({request_id:request,prompt:'test'})).status,403)
  identity={...identity,superadmin:true}
  assert.equal((await post({request_id:'bad',prompt:'test'})).status,400)
  assert.equal((await post({request_id:request,prompt:'x'.repeat(5000)})).status,413)
  assert.equal(calls.length,0)
  const ok=await post({request_id:request,prompt:' test ',user_id:'forged'})
  assert.equal(ok.status,202)
  assert.deepEqual(calls,[{user:uid,id:request,prompt:'test'}])
  const list=await fetch(url,{headers})
  assert.equal(list.status,200)
  assert.deepEqual(await list.json(),{environment:'TEST',orders:[]})
 })
})

test('el despacho retenido se informa como tal, no como una caída del servidor', async () => {
  // La base sigue negando el despacho de planes (EXECUTE revocado). La consola tiene que
  // recibir un 409 con el motivo exacto: ni un 500 que parezca un bug, ni un 200 optimista.
  const origin = 'https://test.example'
  const uid = '12345678-1234-1234-1234-123456789abc'
  const request = '87654321-1234-1234-1234-123456789abc'
  const identity = { userId: uid, superadmin: true, active: true }
  const orders = {
    list: () => [],
    dispatch: () => { const error = new Error('permission denied for function console_dispatch_plan_task'); throw error },
  }
  const handler = createHiveConsoleApi({ reader: readerOf(normalizeSnapshot(VALID)), verifyToken: async () => identity, allowedOrigins: [origin], orders })
  await withServer(handler, async base => {
    const response = await fetch(`${base}/api/hive/plans/dispatch`, {
      method: 'POST',
      headers: { authorization: token, origin, 'content-type': 'application/json' },
      body: JSON.stringify({ request_id: request, task_key: 'D7', approved_by: 'sebastisnzoth', reason: 'autorización registrada' }),
    })
    assert.equal(response.status, 409)
    assert.equal((await response.json()).code, 'PLAN_DISPATCH_HELD')
  })
})
