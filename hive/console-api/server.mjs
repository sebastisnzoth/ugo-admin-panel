#!/usr/bin/env node
// UGO Hive · endpoint autenticado de la consola Super Admin (TEST).
//
// Reglas de diseño:
//   · autenticación obligatoria (JWT de Supabase) y autorización de SUPERADMIN, verificadas
//     en el servidor; el cliente nunca decide quién es;
//   · lectura con un rol separado (`hive_reader`), sin escritura ni ejecución de cola;
//   · el servidor se niega a arrancar si el rol puede escribir;
//   · sin query strings, sin métodos de escritura, sin caché, sin reflejar errores de base
//     (un mensaje de PostgreSQL puede contener la cadena de conexión);
//   · límite de peticiones por usuario y orígenes permitidos acotados.

import { createServer } from 'node:http'
import { buildPlan } from '../worker/department-plan.mjs'
import { readSnapshot, readerFacts, SnapshotError } from './snapshot.mjs'
import { CompanyMissionsError, normalizeMission, normalizeMissions } from './company-missions.mjs'
import { redact } from '../worker/config.mjs'

/**
 * Orígenes permitidos. La lista fija es la del frontend real; `HIVE_CONSOLE_ALLOWED_ORIGINS`
 * añade orígenes adicionales (coma-separados) sin aceptar comodines ni rutas: si una entrada
 * no es un origen http(s) válido, se descarta y el arranque se niega (`CONFIG_ERROR`).
 */
export const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'https://sebastisnzoth.github.io',
  // Super Admin TEST autorizado (Vercel). Sin esta entrada el navegador queda bloqueado por
  // CORS y la consola no puede ni leer la instantánea ni generar planes.
  'https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app',
  'http://localhost:5173',
  'http://localhost:5174',
])

export function parseAllowedOrigins(raw) {
  const origins = []
  const problems = []
  for (const entry of String(raw || '').split(',').map(value => value.trim()).filter(Boolean)) {
    if (entry === '*') { problems.push('comodín no permitido'); continue }
    let url
    try { url = new URL(entry) } catch { problems.push(`origen inválido: ${entry.slice(0, 40)}`); continue }
    if (!['http:', 'https:'].includes(url.protocol)) { problems.push(`protocolo no permitido: ${url.protocol}`); continue }
    if (url.pathname !== '/' || url.search || url.hash) { problems.push(`un origen no lleva ruta: ${entry.slice(0, 40)}`); continue }
    origins.push(url.origin)
  }
  return { origins, problems }
}

const envOrigins = parseAllowedOrigins(process.env.HIVE_CONSOLE_ALLOWED_ORIGINS || '')
export const ORIGIN_CONFIG_PROBLEMS = envOrigins.problems
export const ALLOWED_ORIGINS = new Set([...DEFAULT_ALLOWED_ORIGINS, ...envOrigins.origins])

const BEARER = /^Bearer [^\s]{20,}$/
const DEFAULT_LIMITS = { perMinute: 60, maxBytes: 4096 }

const corsFor = (origin, allowed = ALLOWED_ORIGINS) => (allowed.has(origin) ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {})

const send = (req, res, status, body, allowed = ALLOWED_ORIGINS) => {
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    ...corsFor(req.headers.origin || '', allowed),
  }
  res.writeHead(status, headers).end(JSON.stringify(body))
}

/**
 * @param {object} options
 * @param {{ readSnapshot: () => object }} options.reader  cliente de SÓLO lectura
 * @param {(token: string) => Promise<{userId: string, superadmin: boolean, active: boolean}>} options.verifyToken
 */
export function createHiveConsoleApi({ reader, verifyToken, clock = () => Date.now(), limits = DEFAULT_LIMITS, allowedOrigins = null, orders = null, missions = null }) {
  if (!reader || typeof reader.readSnapshot !== 'function') throw new Error('READER_REQUIRED')
  if (typeof verifyToken !== 'function') throw new Error('VERIFIER_REQUIRED')

  // Capacidades REALES de este proceso: `company_missions` sólo se anuncia si el destino tiene la
  // migración 12 y el rol de lectura puede ejecutar la función. Anunciarla sin tenerla sería
  // mentir en el único endpoint que existe para reconciliar lo desplegado.
  const capabilities = Object.freeze([
    'snapshot', 'orders', 'plans', 'plan_authorization', 'identity',
    ...(missions ? ['company_missions'] : []),
  ])

  const hits = new Map()

  const rateLimited = userId => {
    const now = clock()
    const windowStart = now - (now % 60000)
    const entry = hits.get(userId)
    if (!entry || entry.windowStart !== windowStart) {
      hits.set(userId, { windowStart, count: 1 })
      if (hits.size > 5000) hits.clear()
      return false
    }
    entry.count += 1
    return entry.count > limits.perMinute
  }

  const originSet = allowedOrigins ? new Set(allowedOrigins) : ALLOWED_ORIGINS
  const reply = (req, res, status, body) => send(req, res, status, body, originSet)

  return async function handler(req, res) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    const origin = req.headers.origin || ''

    if (req.method === 'OPTIONS') {
      if (!originSet.has(origin)) return reply(req, res, 403, { code: 'ORIGIN_DENIED' })
      res.writeHead(204, {
        ...corsFor(origin, originSet),
        'access-control-allow-methods': orders ? 'GET, POST, OPTIONS' : 'GET, OPTIONS',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-max-age': '300',
      }).end()
      return
    }
    if (origin && !originSet.has(origin)) return reply(req, res, 403, { code: 'ORIGIN_DENIED' })
    const planRoute = orders?.plan && url.pathname === '/api/hive/plans'
    const orderRoute = orders && url.pathname === '/api/hive/orders'
    // Etapa 8 · autorización humana y despacho de tareas del plan. Siguen siendo POST
    // autenticados de superadmin; lo que cambia es qué función de base se ejecuta.
    const authorizeRoute = orders?.authorize && url.pathname === '/api/hive/plans/authorize'
    const revokeRoute = orders?.revoke && url.pathname === '/api/hive/plans/revoke'
    const dispatchRoute = orders?.dispatch && url.pathname === '/api/hive/plans/dispatch'
    // Etapa 12 · misiones de empresa persistidas. GET lista (acotada al usuario del token) y
    // POST lee UNA misión por su request_id: el endpoint no acepta query strings, así que el
    // identificador viaja en el cuerpo validado, nunca en la URL.
    // Identidad del operador: el servidor ya validó el token, así que puede decir con certeza
    // QUIÉN está en la sesión. Devuelve el UUID que hace falta para registrar al operador en
    // Neon; no devuelve el token, ni la clave, ni nada del perfil interno.
    const meRoute = url.pathname === '/api/hive/me'
    const missionsListRoute = missions?.list && url.pathname === '/api/hive/company/missions'
    const missionRoute = missions?.read && url.pathname === '/api/hive/company/mission'
    const planAction = authorizeRoute || revokeRoute || dispatchRoute
    if (req.method !== 'GET' && !((orderRoute || planRoute || planAction || missionRoute) && req.method === 'POST')) return reply(req, res, 405, { code: 'METHOD_NOT_ALLOWED' })
    if (url.pathname === '/healthz') {
      // Autoidentificación del código desplegado. Render TEST está vinculado a una rama
      // distinta de la de trabajo: sin esto no hay forma de saber, con un solo GET, si el
      // servicio que responde es la generación que incluye autorización y despacho de planes.
      return reply(req, res, 200, {
        ok: true,
        service: 'ugo-hive-console-api',
        environment: 'TEST',
        code_version: CODE_VERSION,
        capabilities: capabilities,
        deployment_holds: CODE_HOLDS,
      })
    }
    if (url.search) return reply(req, res, 400, { code: 'QUERY_NOT_ALLOWED' })
    if (url.pathname !== '/api/hive/snapshot' && !meRoute && !orderRoute && !planRoute && !planAction && !missionsListRoute && !missionRoute) {
      return reply(req, res, 404, { code: 'NOT_FOUND' })
    }

    const header = req.headers.authorization || ''
    if (!BEARER.test(header)) return reply(req, res, 401, { code: 'AUTH_REQUIRED' })

    let identity
    try {
      identity = await verifyToken(header.slice(7))
    } catch {
      // Un fallo del verificador no se convierte en "sin permiso": es indisponibilidad.
      return reply(req, res, 503, { code: 'AUTH_UNAVAILABLE' })
    }
    if (!identity?.userId) return reply(req, res, 401, { code: 'INVALID_SESSION' })
    if (identity.active !== true) return reply(req, res, 403, { code: 'USER_INACTIVE' })
    if (identity.superadmin !== true) return reply(req, res, 403, { code: 'SUPERADMIN_REQUIRED' })
    if (rateLimited(identity.userId)) return reply(req, res, 429, { code: 'RATE_LIMITED' })

    if (meRoute) {
      return reply(req, res, 200, {
        environment: 'TEST',
        operator: {
          user_id: identity.userId,
          role: 'SUPER_ADMIN',
          active: true,
          // El correo se devuelve sólo si el verificador lo obtuvo del propio usuario.
          email: typeof identity.email === 'string' ? identity.email : null,
        },
        verified_by: 'SERVER_JWT',
        capabilities: capabilities,
        deployment_holds: CODE_HOLDS,
      })
    }

    if (missionsListRoute || missionRoute) {
      try {
        if (missionsListRoute) {
          if (req.method !== 'GET') return reply(req, res, 405, { code: 'METHOD_NOT_ALLOWED' })
          return reply(req, res, 200, { environment: 'TEST', missions: normalizeMissions(missions.list(identity.userId)) })
        }
        if (!origin || !originSet.has(origin)) return reply(req, res, 403, { code: 'ORIGIN_DENIED' })
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return reply(req, res, 415, { code: 'JSON_REQUIRED' })
        let bytes = 0
        const parts = []
        for await (const chunk of req) {
          bytes += chunk.length
          if (bytes > 1024) return reply(req, res, 413, { code: 'PAYLOAD_TOO_LARGE' })
          parts.push(chunk)
        }
        let body
        try { body = JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return reply(req, res, 400, { code: 'INVALID_JSON' }) }
        const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        if (!uuid.test(String(body?.request_id ?? ''))) return reply(req, res, 400, { code: 'INVALID_REQUEST_ID' })
        const raw = missions.read(identity.userId, body.request_id)
        if (!raw || typeof raw !== 'object' || Object.keys(raw).length === 0) return reply(req, res, 404, { code: 'MISSION_NOT_FOUND' })
        return reply(req, res, 200, { environment: 'TEST', mission: normalizeMission(raw) })
      } catch (error) {
        const code = error instanceof CompanyMissionsError ? error.code : 'COMPANY_MISSIONS_UNAVAILABLE'
        // Igual que en la instantánea: nunca se devuelve el texto del error de base.
        process.stderr.write(`${redact(JSON.stringify({ ts: new Date().toISOString(), event: 'COMPANY_MISSIONS_ERROR', code }))}\n`)
        return reply(req, res, 503, { code })
      }
    }

    if (orderRoute || planRoute || planAction) {
      try {
        if (req.method === 'GET') return reply(req,res,200,{environment:'TEST',...(planRoute?{plans:orders.listPlans(identity.userId)}:{orders:orders.list(identity.userId)})})
        if (!origin || !originSet.has(origin)) return reply(req,res,403,{code:'ORIGIN_DENIED'})
        if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) return reply(req,res,415,{code:'JSON_REQUIRED'})
        let bytes=0, parts=[]
        for await (const chunk of req) {
          bytes+=chunk.length
          if(bytes>4096) return reply(req,res,413,{code:'PAYLOAD_TOO_LARGE'})
          parts.push(chunk)
        }
        let body
        try { body=JSON.parse(Buffer.concat(parts).toString('utf8')) } catch { return reply(req,res,400,{code:'INVALID_JSON'}) }
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
        if(!uuid.test(body?.request_id||'')) return reply(req,res,400,{code:'INVALID_ORDER'})
        // Autorización y despacho no llevan prompt: llevan a quién autoriza, por qué, y qué
        // tarea. Se valida la forma ANTES de tocar la base.
        if(planAction){
          const reason=typeof body?.reason==='string'?body.reason.trim():''
          const author=typeof body?.approved_by==='string'?body.approved_by.trim():''
          if(reason.length<8||reason.length>500) return reply(req,res,400,{code:'REASON_REQUIRED'})
          if(author.length<8||author.length>200) return reply(req,res,400,{code:'AUTHORIZER_REQUIRED'})
          if(dispatchRoute){
            if(typeof body?.task_key!=='string'||!/^D(?:1[0-4]|[1-9])$/.test(body.task_key)) return reply(req,res,400,{code:'INVALID_TASK'})
            return reply(req,res,200,orders.dispatch(identity.userId,body.request_id,body.task_key))
          }
          if(authorizeRoute) return reply(req,res,200,orders.authorize(identity.userId,body.request_id,author,reason))
          return reply(req,res,200,orders.revoke(identity.userId,body.request_id,author,reason))
        }
        if(typeof body?.prompt!=='string' || !body.prompt.trim() || body.prompt.length>2000) return reply(req,res,400,{code:'INVALID_ORDER'})
        if(planRoute) return reply(req,res,200,orders.plan(identity.userId,body.request_id,body.prompt.trim()))
        return reply(req,res,202,orders.submit(identity.userId,body.request_id,body.prompt.trim()))
      } catch(error) {
        const code=error?.code
        // El despacho de planes sigue retenido en la base (EXECUTE revocado): se dice tal cual,
        // en vez de devolver un 500 genérico que parecería una caída del servidor.
        if(/permission denied for function console_dispatch_plan_task/i.test(String(error?.message??'')))
          return reply(req,res,409,{code:'PLAN_DISPATCH_HELD'})
        if(['DAILY_LIMIT','STOPPED','IDEMPOTENCY_CONFLICT'].includes(code)) return reply(req,res,409,{code})
        // Estados de plan: son decisiones del servidor, no caídas. Se devuelven como 409 con
        // el código exacto para que la consola pueda explicarlos sin inventar el motivo.
        if(['PLAN_NOT_FOUND','PLAN_BLOCKED','AUTHORIZATION_REQUIRED','AUTHORIZATION_NOT_FOUND',
            'PLAN_EXECUTION_DISABLED','DEPENDENCY_PENDING','DEPENDENCY_FAILED',
            'TASK_NOT_IN_PLAN','AGENT_NOT_AUTHORIZED','AUTHORIZER_REQUIRED','REASON_REQUIRED'].includes(code)) {
          return reply(req,res,409,{code})
        }
        return reply(req,res,503,{code:'ORDER_UNAVAILABLE'})
      }
    }
    try {
      const snapshot = reader.readSnapshot()
      return reply(req, res, 200, snapshot)
    } catch (error) {
      const code = error instanceof SnapshotError ? error.code : 'HIVE_READ_FAILED'
      // Nunca se devuelve el texto del error: puede contener detalles de conexión.
      process.stderr.write(`${redact(JSON.stringify({ ts: new Date().toISOString(), event: 'SNAPSHOT_ERROR', code }))}\n`)
      return reply(req, res, 503, { code })
    }
  }
}

/**
 * Verificador real. La identidad la confirma Supabase Auth con la clave **pública** (anon);
 * la autorización de Super Admin se decide SIN credenciales privilegiadas:
 *
 *   user      (por defecto) → lee `usuarios` con el token del propio usuario (RLS decide)
 *   allowlist               → lista blanca en el servidor (HIVE_CONSOLE_SUPERADMIN_IDS)
 *   service                 → clave de servicio; sólo si se pide explícitamente
 */
// Generación del código de la consola. Se sube a mano cuando cambian las rutas: sirve para
// reconciliar lo desplegado con el commit probado sin adivinar (GET /healthz).
export const CODE_VERSION = 'stage15-console-v2'
// Lo que ESTE despliegue puede hacer de verdad. `plan_dispatch` no está: el despacho de planes
// sigue retenido en la base (EXECUTE revocado) hasta que el worker real, la revalidación de
// autorización y el contexto ligado al lease estén verificados. Anunciarlo sería mentir en el
// único endpoint que existe para reconciliar lo desplegado.
//
// Etapa 15: `company_mutations_owner_only` declara el segundo bloqueo real — autorizar, revocar,
// registrar evidencia y decidir siguen reservados al dueño de la base (EXECUTE revocado a la
// consola y al worker) hasta que la identidad del Super Admin esté validada. La consola puede LEER
// el estado completo de la misión, pero no puede firmar nada por su cuenta.
export const CODE_CAPABILITIES = Object.freeze(['snapshot', 'orders', 'plans', 'plan_authorization', 'company_missions'])
export const CODE_HOLDS = Object.freeze(['plan_dispatch', 'company_mutations_owner_only'])

export const AUTH_MODES = Object.freeze(['user', 'allowlist', 'service'])

export function supabaseVerifier({
  mode = 'user', url, anonKey, serviceKey = '', superadminIds = [], fetchImpl = globalThis.fetch, timeoutMs = 8000,
}) {
  if (!AUTH_MODES.includes(mode)) throw new Error('AUTH_MODE_INVALID')
  if (!url || !anonKey) throw new Error('SUPABASE_VERIFIER_NOT_CONFIGURED')
  if (mode === 'service' && !serviceKey) throw new Error('SERVICE_KEY_REQUIRED_FOR_SERVICE_MODE')
  const allowed = new Set(superadminIds.map(id => String(id).trim().toLowerCase()).filter(Boolean))

  return async token => {
    // 1 · identidad: siempre con la clave pública y el token del usuario.
    const userResponse = await fetchImpl(`${url}/auth/v1/user`, {
      headers: { apikey: anonKey, authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(timeoutMs),
      redirect: 'error',
    })
    if (userResponse.status === 401) return { userId: null, superadmin: false, active: false }
    if (!userResponse.ok) throw new Error('AUTH_UNAVAILABLE')
    const user = await userResponse.json()
    if (!user?.id) return { userId: null, superadmin: false, active: false }
    const active = !user.banned_until && user.deleted_at === undefined

    // 2a · lista blanca decidida en el servidor: sin tocar tablas ni usar claves privadas.
    if (mode === 'allowlist') {
      return { userId: user.id, superadmin: active && allowed.has(String(user.id).toLowerCase()), active, email: user.email ?? null }
    }

    // 2b · perfil. En modo `user` la consulta viaja con el token del usuario (RLS); en modo
    // `service` (explícito) con la clave de servicio.
    const bearer = mode === 'service' ? serviceKey : token
    const apikey = mode === 'service' ? serviceKey : anonKey
    const profileResponse = await fetchImpl(
      `${url}/rest/v1/usuarios?select=tipo,activo&id=eq.${encodeURIComponent(user.id)}&limit=1`,
      { headers: { apikey, authorization: `Bearer ${bearer}` },
        signal: AbortSignal.timeout(timeoutMs), redirect: 'error' })
    if (profileResponse.status === 401 || profileResponse.status === 403) throw new Error('PROFILE_FORBIDDEN')
    if (!profileResponse.ok) throw new Error('PROFILE_UNAVAILABLE')
    const rows = await profileResponse.json()
    const profile = Array.isArray(rows) ? rows[0] : null
    return {
      userId: user.id,
      superadmin: profile?.activo === true && String(profile?.tipo).toLowerCase() === 'superadmin',
      active: profile?.activo === true && active,
      email: typeof user.email === 'string' ? user.email : null,
    }
  }
}

async function main() {
  const { PsqlClient } = await import('../worker/db.mjs')
  const readerUrl = process.env.HIVE_READER_DATABASE_URL || ''
  const supabaseUrl = process.env.HIVE_CONSOLE_SUPABASE_URL || ''
  const anonKey = process.env.HIVE_CONSOLE_SUPABASE_ANON_KEY || ''
  const serviceKey = process.env.HIVE_CONSOLE_SUPABASE_SERVICE_KEY || ''
  const mode = process.env.HIVE_CONSOLE_AUTH_MODE || 'user'
  const superadminIds = (process.env.HIVE_CONSOLE_SUPERADMIN_IDS || '').split(',').map(id => id.trim()).filter(Boolean)
  const port = Number(process.env.PORT || 8790)
  const host = process.env.HOST || '0.0.0.0'

  if (ORIGIN_CONFIG_PROBLEMS.length) {
    process.stderr.write(`${JSON.stringify({ event: 'CONFIG_ERROR', reason: 'ALLOWED_ORIGINS_INVALID', problems: ORIGIN_CONFIG_PROBLEMS })}\n`)
    process.exit(2)
  }
  if (!AUTH_MODES.includes(mode)) {
    process.stderr.write(`${JSON.stringify({ event: 'CONFIG_ERROR', reason: 'AUTH_MODE_INVALID', mode })}\n`)
    process.exit(2)
  }
  const missing = [
    !readerUrl && 'HIVE_READER_DATABASE_URL',
    !supabaseUrl && 'HIVE_CONSOLE_SUPABASE_URL',
    !anonKey && 'HIVE_CONSOLE_SUPABASE_ANON_KEY',
    mode === 'allowlist' && superadminIds.length === 0 && 'HIVE_CONSOLE_SUPERADMIN_IDS',
    mode === 'service' && !serviceKey && 'HIVE_CONSOLE_SUPABASE_SERVICE_KEY',
  ].filter(Boolean)
  if (missing.length) {
    process.stderr.write(`${JSON.stringify({ event: 'CONFIG_ERROR', reason: 'missing', variables: missing })}\n`)
    process.exit(2)
  }
  if (mode === 'service') {
    // Modo privilegiado: se permite, pero nunca en silencio.
    process.stderr.write(`${JSON.stringify({ event: 'PRIVILEGED_MODE', mode, note: 'usa una clave de servicio de Supabase; preferir user/allowlist' })}\n`)
  }

  const client = new PsqlClient({ databaseUrl: readerUrl })
  const facts = readerFacts(client)
  if (!facts.ok) {
    process.stderr.write(`${JSON.stringify({ event: 'REFUSED', code: 'READER_NOT_READ_ONLY', violations: facts.violations })}\n`)
    process.exit(3)
  }

  const submitUrl = process.env.HIVE_CONSOLE_SUBMIT_DATABASE_URL || ''
  let orders = null
  if (submitUrl) {
    if (supabaseUrl !== 'https://tmossnqfwfwjrtzwcbmm.supabase.co' || mode !== 'user') throw new Error('ORDERS_TEST_ONLY')
    const writer = new PsqlClient({databaseUrl:submitUrl})
    const proof = writer.json(`select jsonb_build_object('valid', current_user='hive_console_submit' and current_database()='hive' and not has_table_privilege('hive.jobs','INSERT') and not has_table_privilege('hive.jobs','UPDATE') and not has_table_privilege('hive.jobs','DELETE') and not has_function_privilege('hive.reserve_job(text,integer,text)','EXECUTE') and has_function_privilege('hive.console_submit_order(uuid,uuid,text)','EXECUTE'))::text`)
    if (!proof?.valid) throw new Error('SUBMIT_ROLE_INVALID')
    orders = {
      plan:(user,request,prompt)=>{
        const facts=client.json(`select jsonb_build_object('catalog',(select jsonb_agg(jsonb_build_object('agent_key',agent_key,'department_id',department_id,'state',state)) from hive.agents),'knowledge',(select jsonb_agg(to_jsonb(k)) from (select distinct on(knowledge_key) knowledge_key,revision,department_id,kind from hive.knowledge_revision where kind='PROFILE' order by knowledge_key,revision desc) k))::text`)
        const plan=buildPlan(prompt,facts.catalog||[],facts.knowledge||[])
        return writer.json("select hive.console_save_plan(:'user'::uuid,:'request'::uuid,:'prompt',:'plan'::jsonb)::text",{user,request,prompt,plan:JSON.stringify(plan)})
      },
      listPlans:user=>client.json("select hive.console_list_plans(:'user'::uuid)::text",{user}),
      submit:(user,request,prompt)=>writer.json("select hive.console_submit_order(:'user'::uuid,:'request'::uuid,:'prompt')::text",{user,request,prompt}),
      // Etapa 8 · la autorización es una FILA. `approved_by` es el identificador declarado
      // del Super Admin que autoriza (no un permiso): la función de base vuelve a comprobar
      // que exista el plan, que no esté bloqueado y que el interruptor esté encendido.
      authorize:(user,request,approvedBy,reason)=>writer.json("select hive.console_authorize_plan(:'user'::uuid,:'request'::uuid,:'approved_by',:'reason')::text",{user,request,approved_by:approvedBy,reason}),
      revoke:(user,request,approvedBy,reason)=>writer.json("select hive.console_revoke_plan(:'user'::uuid,:'request'::uuid,:'approved_by',:'reason')::text",{user,request,approved_by:approvedBy,reason}),
      dispatch:(user,request,taskKey)=>writer.json("select hive.console_dispatch_plan_task(:'user'::uuid,:'request'::uuid,:'task')::text",{user,request,task:taskKey}),
      list:user=>client.json(`select coalesce(jsonb_agg(to_jsonb(j) order by created_at desc),'[]'::jsonb)::text from (select id,state,created_at,finished_at,prompt,result->>'text' as response,last_error,payload->>'source' as source,payload->>'request_id' as request_id,payload->>'plan_task' as plan_task,department_id,agent_key,result->'delegation' as delegation,case when result->'judge' is not null then jsonb_build_object('functional_status',result#>>'{judge,functional_status}','judge_version',result#>>'{judge,judge_version}','functional_review',result#>'{judge,functional_review}','context_records',result#>'{context,records}','specialist_tokens',result#>'{judge,specialist_tokens}','acceptance_profile',result#>>'{judge,acceptance_profile}','quality_evidence',result#>'{judge,quality_evidence}','delegation_verified',case when payload->>'source'='plan' then result#>'{delegation,delegation_verified}' else result#>'{judge,delegation_verified}' end,'lead_tokens',result#>'{judge,total_tokens}','cache_read_tokens',result#>'{usage,cache_read_tokens}','accounting_status',result#>>'{judge,accounting_status}','cost_policy',result#>>'{judge,cost_policy}','cost_usd',result#>'{judge,cost_usd}','context_version',result#>>'{context,version}') end as evaluation,(select jsonb_build_object('evaluator_version',q.evaluator_version,'reviewed_at',q.reviewed_at,'evaluation',q.evaluation) from hive.job_quality_review q where q.job_id=hive.jobs.id and q.source_hash=md5(hive.jobs.result::text) order by q.reviewed_at desc,q.evaluator_version desc limit 1) as independent_review from hive.jobs where payload->>'source' in ('superadmin','plan') and payload->>'requested_by'=:'user' order by created_at desc limit 20) j`,{user})
    }
  }
  // Etapa 12 · misiones persistentes. La lectura viaja con el rol de sólo lectura de la consola
  // y la función de base filtra por el usuario del token: no hay SELECT directo de tabla, así que
  // una consulta cruzada entre Super Admins no es posible ni por error.
  let missions = null
  try {
    const probe = client.json(`select jsonb_build_object(
      'fn', to_regprocedure('hive.console_company_mission_state(uuid,uuid)') is not null
            and to_regprocedure('hive.console_company_missions(uuid)') is not null,
      'exec', has_function_privilege(current_user, 'hive.console_company_missions(uuid)', 'EXECUTE'))::text`)
    if (probe?.fn && probe?.exec) {
      missions = {
        list: user => client.json(`select hive.console_company_missions(:'user'::uuid)::text`, { user }),
        read: (user, request) => client.json(
          `select hive.console_company_mission_state(:'user'::uuid, :'request'::uuid)::text`, { user, request }),
      }
    } else {
      process.stderr.write(`${JSON.stringify({ event: 'COMPANY_MISSIONS_ABSENT', note: 'migración 12 no aplicada en este destino; la consola lo declarará en vez de inventar misiones' })}\n`)
    }
  } catch {
    // Un destino sin la etapa 12 no puede romper el arranque de la consola: se declara ausente.
    process.stderr.write(`${JSON.stringify({ event: 'COMPANY_MISSIONS_PROBE_FAILED' })}\n`)
  }

  const handler = createHiveConsoleApi({
    orders,
    missions,
    reader: { readSnapshot: () => readSnapshot(client) },
    verifyToken: supabaseVerifier({ mode, url: supabaseUrl, anonKey, serviceKey, superadminIds }),
  })
  const server = createServer((req, res) => {
    handler(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500, { 'content-type': 'application/json' }).end('{"code":"INTERNAL_ERROR"}')
    })
  })
  server.listen(port, host, () => {
    process.stdout.write(`${JSON.stringify({
      event: 'CONSOLE_API_LISTENING', port, host, auth_mode: mode,
      privileged_credentials: mode === 'service',
      reader: { user: facts.current_user, read_only: true, can_select_jobs: facts.can_select_jobs },
      allowed_origins: [...ALLOWED_ORIGINS].length,
    })}\n`)
  })

  const shutdown = signal => {
    process.stdout.write(`${JSON.stringify({ event: 'SHUTDOWN', signal })}\n`)
    server.close(() => process.exit(0))
    setTimeout(() => process.exit(0), 5000).unref()
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    process.stderr.write(`${JSON.stringify({ event: 'CRASH', error: redact(String(error?.message ?? error)) })}\n`)
    process.exit(1)
  })
}
