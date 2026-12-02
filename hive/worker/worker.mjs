#!/usr/bin/env node
// UGO Hive · worker de cola para Neon v2.2.0.
//
// Ciclo por trabajo, corto y auditable:
//   reserve → Sentinel → presupuesto/circuito → proveedor → Judge → complete o fail
// Cada paso es su propia transacción (el contrato prohíbe mantener abierta la transacción
// de reserva). El fencing token se reenvía en cada transición: si el lease se perdió, el
// servidor rechaza y el worker NO marca nada como hecho.
//
// Uso:
//   node hive/worker/worker.mjs --self-check      # entorno, identidad, permisos
//   node hive/worker/worker.mjs --once            # un ciclo como máximo
//   node hive/worker/worker.mjs --dry-run --once  # sólo lectura, sin reservar
//   HIVE_WORKER_MAX_ITERATIONS=10 node hive/worker/worker.mjs
//
// Nunca imprime la cadena de conexión ni claves. Todo lo sensible entra por entorno.

import { loadConfig, describeConfig, jitter, redact } from './config.mjs'
import { PsqlClient, connectionFacts } from './db.mjs'
import { resolveProvider, ProviderError } from './providers.mjs'
import { inspect, sentinelSummary } from './sentinel.mjs'
import { verdict as judgeVerdict } from './judge.mjs'
import { existsSync } from 'node:fs'
import { planExecution, executionEvidence, parsePlanJobKey } from './delegation.mjs'
import { verifySpecialistIdentity } from './specialist-identity.mjs'

const startedAt = new Date().toISOString()

const log = (level, event, extra = {}) => {
  process.stdout.write(`${redact(JSON.stringify({ ts: new Date().toISOString(), level, event, ...extra }))}\n`)
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

export function createWorker({ config, client, fetchImpl = fetch, logger = log, clock = () => Date.now() }) {
  const state = { stopping: false, jobsDone: 0, jobsFailed: 0, iterations: 0 }
  const facts = () => connectionFacts(client)

  const readEmergency = () => {
    try {
      return client.json(`select jsonb_build_object(
        'flag', coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop'), false),
        'code', (select value #>> '{}' from hive.settings where key = 'emergency_stop_code')
      )::text;`)
    } catch {
      return { flag: false, code: null }
    }
  }

  const quota = provider => client.json(`select hive.quota_state(:'provider')::text`, { provider })
  const circuit = provider => client.json(
    `select to_jsonb(c)::text from (select provider, failures, blocked_until from hive.provider_circuits where provider = :'provider') c`,
    { provider })

  const reserve = () => client.json(
    `select hive.reserve_job(:'worker', :'lease'::int, :'agent')::text`,
    { worker: config.workerId, lease: String(config.leaseSeconds), agent: config.agent ?? '' })

  // El estado del lease lo dicta el SERVIDOR: memoria local no vale como prueba.
  const leaseState = ({ id, token }) => client.run(
    `select hive.lease_state(:'job'::uuid, :'worker', :'token'::bigint)`,
    { job: id, worker: config.workerId, token: String(token) })

  /**
   * Lee, para un trabajo de plan, el plan persistido, el perfil de su departamento y los
   * resultados de sus dependencias. Todo lo que no se pueda leer se devuelve vacío y el
   * puente de delegación decidirá negarse: nunca se rellena con suposiciones.
   */
  function loadPlanContext(job, leaseToken) {
    const parsed = parsePlanJobKey(job.idempotency_key)
    if (!parsed) return { plan: null, profiles: [], dependencyResults: [], task: null, taskDepartmentId: null, profile: null }
    // Una sola lectura, por función y no por tabla: el rol de ejecución no tiene (ni debe
    // tener) SELECT sobre department_plans ni sobre la revisión de calidad. La función
    // devuelve exactamente lo que hace falta y null si el plan o la tarea no existen — y
    // entonces el puente de delegación se niega a ejecutar en vez de improvisar contexto.
    //
    // El contrato vigente es `hive.worker_plan_context(uuid, text, bigint)`: exige el ID REAL
    // del trabajo, el worker que tiene el lease y su fencing token. La versión anterior de dos
    // argumentos (request + tarea) quedó revocada —cualquiera podía pedir el contexto de un
    // plan ajeno—. Por eso acá no se pasa el request del prompt: se pasa el trabajo reservado.
    let row = null
    try {
      row = client.json(`select hive.worker_plan_context(:'job'::uuid, :'worker', :'token'::bigint)::text`,
        { job: job.id, worker: config.workerId, token: String(leaseToken) })
    } catch (error) {
      logger('warn', 'PLAN_CONTEXT_UNAVAILABLE', { job: job.id, code: String(error?.message ?? error).slice(0, 160) })
      return { plan: null, profiles: [], dependencyResults: [], task: null, taskDepartmentId: null, profile: null }
    }
    if (!row) return { plan: null, profiles: [], dependencyResults: [], task: null, taskDepartmentId: null, profile: null }
    const profile = row.profile ?? null
    return {
      // El puente recibe la misma forma que produciría el plan persistido.
      plan: { request_id: row.request_id, prompt: row.order_text, plan: { tasks: [{
        task_key: row.task_key,
        department_id: row.department_id,
        agent_key: row.agent_key,
        depends_on: row.depends_on ?? [],
      }] } },
      // El cuerpo del perfil viaja tal cual lo devolvió la función, ya fijado a la revisión
      // exacta que quedó congelada en el plan. Sin cuerpo, el puente se niega.
      profiles: profile ? [{
        department_id: row.department_id,
        kind: 'PROFILE',
        knowledge_key: profile.key,
        revision: profile.revision,
        body: profile.body ?? null,
      }] : [],
      dependencyResults: row.dependencies ?? [],
      task: { task_key: row.task_key, department_id: row.department_id, agent_key: row.agent_key, depends_on: row.depends_on ?? [], profile },
      taskDepartmentId: row.department_id,
      profile: profile ? { knowledge_key: profile.key, revision: profile.revision, department_id: row.department_id } : null,
    }
  }

  async function runOnce() {
    state.iterations += 1
    const emergency = readEmergency()
    if (config.emergencyFile && existsSync(config.emergencyFile)) {
      logger('warn', 'EMERGENCY_STOP', { source: 'file', path: config.emergencyFile })
      return { action: 'STOPPED', reason: 'EMERGENCY_STOP_FILE' }
    }
    if (emergency?.flag) {
      logger('warn', 'EMERGENCY_STOP', { source: 'database', code: emergency.code })
      return { action: 'STOPPED', reason: 'EMERGENCY_STOP' }
    }

    if (config.dryRun) {
      const snapshot = client.json(`select jsonb_build_object(
        'queue', hive.queue_metrics(),
        'census', hive.agent_census(),
        'emergency', coalesce((select (value #>> '{}')::boolean from hive.settings where key='emergency_stop'), false)
      )::text;`)
      logger('info', 'DRY_RUN', { snapshot })
      return { action: 'DRY_RUN', snapshot }
    }

    let reservation
    try {
      reservation = reserve()
    } catch (error) {
      // El servidor rechaza lo que no autoriza (AGENT_NOT_AUTHORIZED, AGENT_DISABLED…).
      // No se reintenta a ciegas: se registra el código y se para este ciclo.
      logger('error', 'RESERVE_FAILED', { code: error?.code ?? 'RESERVE_FAILED' })
      return { action: 'ERROR', code: error?.code ?? 'RESERVE_FAILED' }
    }
    if (!reservation?.leased) {
      logger('info', 'NO_JOB', { code: reservation?.code ?? 'UNKNOWN', skipped_unauthorized: reservation?.skipped_unauthorized ?? 0 })
      return { action: 'IDLE', code: reservation?.code ?? 'UNKNOWN' }
    }

    const job = reservation.job
    const token = reservation.lease_token
    // `reserve_job` no devuelve la clave de idempotencia; se lee aparte (el worker tiene
    // SELECT sobre hive.jobs) porque es la base de la clave de efecto idempotente.
    job.idempotency_key = client.run(`select idempotency_key from hive.jobs where id = :'job'::uuid`,
      { job: job.id })
    logger('info', 'LEASED', { job: job.id, attempt: job.attempt, agent: job.agent_key, lease_token: token })

    // ── Delegación departamental ────────────────────────────────────────────────
    // Si el trabajo nace de un plan, el prompt NO es la orden cruda: se compone con el
    // perfil del departamento y los resultados de sus dependencias. Si falta el perfil o la
    // tarea no coincide, se falla el trabajo sin gastar inferencia.
    const planContext = loadPlanContext(job, token)
    const planned = planExecution({
      job: { ...job, department_id: job.department_id ?? planContext.taskDepartmentId },
      plan: planContext.plan,
      profiles: planContext.profiles,
      dependencyResults: planContext.dependencyResults,
    })
    if (planned.kind === 'REFUSED') {
      logger('warn', 'DELEGATION_REFUSED', { job: job.id, code: planned.code })
      client.json(`select hive.fail_job(:'job'::uuid, :'worker', :'token'::bigint, :'error', :'backoff'::int)::text`,
        { job: job.id, worker: config.workerId, token: String(token), error: `DELEGATION_REFUSED:${planned.code}`, backoff: '60' })
      state.jobsFailed += 1
      return { action: 'FAILED', code: planned.code }
    }
    if (planned.kind === 'DELEGATED') {
      logger('info', 'DELEGATION_READY', {
        job: job.id,
        department: planned.evidence.department_id,
        agent: planned.evidence.agent_key,
        profile: planned.evidence.profile,
        dependencies: planned.evidence.dependencies.length,
      })
    }

    // ── Sentinel ────────────────────────────────────────────────────────────────
    const preQuota = quota(config.provider)
    const preCircuit = circuit(config.provider)
    const sentinel = inspect({
      config: { ...config, emergencyActive: emergency?.flag === true },
      job,
      leaseState: leaseState({ id: job.id, token }),
      connection: facts(),
      quota: preQuota,
      circuit: preCircuit,
    })
    if (!sentinel.ok) {
      const code = sentinel.violations[0].code
      logger('warn', 'SENTINEL_REJECTED', { job: job.id, violations: sentinel.violations })
      client.json(`select hive.fail_job(:'job'::uuid, :'worker', :'token'::bigint, :'error', :'backoff'::int)::text`,
        { job: job.id, worker: config.workerId, token: String(token), error: `SENTINEL:${sentinelSummary(sentinel)}`, backoff: '30' })
      state.jobsFailed += 1
      return { action: 'REJECTED', code, violations: sentinel.violations }
    }

    // ── Proveedor + Judge ───────────────────────────────────────────────────────
    const hbTimer = setInterval(() => {
      try {
        const beat = client.json(`select hive.heartbeat_job(:'job'::uuid, :'worker', :'token'::bigint, :'lease'::int)::text`,
          { job: job.id, worker: config.workerId, token: String(token), lease: String(config.leaseSeconds) })
        if (!beat?.ok) logger('warn', 'HEARTBEAT_REJECTED', { job: job.id, code: beat?.code })
      } catch (error) {
        logger('warn', 'HEARTBEAT_FAILED', { job: job.id, error: String(error.message).slice(0, 200) })
      }
    }, Math.round((config.leaseSeconds * 1000) / config.heartbeatRatio))
    hbTimer.unref?.()

    const t0 = clock()
    let result = null
    let failure = null
    try {
      const adapter = resolveProvider(config.provider)
      // El especialista recibe el prompt de delegación cuando lo hay; si no, el prompt
      // original. Nunca ambos ni una versión "resumida" inventada.
      result = await adapter.complete({ config, prompt: planned.prompt || job.prompt, fetchImpl })
      if (adapter.requiresBudget) {
        const after = client.json(`select hive.record_provider_call(:'provider', :'calls'::int, :'tokens'::bigint)::text`,
          { provider: config.provider, calls: '1', tokens: String((result.usage?.prompt_tokens ?? 0) + (result.usage?.completion_tokens ?? 0)) })
        logger('info', 'BUDGET_RECORDED', { provider: config.provider, level: after?.level, percent_used: after?.percent_used })
      }
    } catch (error) {
      failure = error instanceof ProviderError ? error : new ProviderError('PROVIDER_UNEXPECTED', String(error?.message ?? error))
      logger('warn', 'PROVIDER_FAILED', { job: job.id, code: failure.code })
    } finally {
      clearInterval(hbTimer)
    }

    if (failure) {
      const failed = client.json(`select hive.fail_job(:'job'::uuid, :'worker', :'token'::bigint, :'error', :'backoff'::int)::text`,
        { job: job.id, worker: config.workerId, token: String(token), error: failure.code, backoff: '30' })
      state.jobsFailed += 1
      logger('warn', 'JOB_FAILED', { job: job.id, code: failure.code, server: failed?.code })
      return { action: 'FAILED', code: failure.code, server: failed?.code }
    }

    const latencyMs = clock() - t0
    // Identidad del especialista: se interpreta la evidencia del transporte (spawn_teammate /
    // wait_agent) contra el trabajo real. Sin evidencia no se acredita; si contradice, se rechaza.
    const identity = verifySpecialistIdentity({
      job,
      task: planContext.task,
      profile: planContext.profile,
      source: result,
    })
    const judged = judgeVerdict({ result, job, config, latencyMs, budget: quota(config.provider), identity })
    const effectKey = `job:${job.idempotency_key}:complete`

    if (judged.verdict !== 'PASS') {
      client.json(`select hive.fail_job(:'job'::uuid, :'worker', :'token'::bigint, :'error', :'backoff'::int)::text`,
        { job: job.id, worker: config.workerId, token: String(token), error: `JUDGE_REJECTED:${judged.reasons.map(r => r.code).join(',')}`, backoff: '60' })
      state.jobsFailed += 1
      logger('warn', 'JUDGE_REJECTED', { job: job.id, reasons: judged.reasons })
      return { action: 'REJECTED', code: 'JUDGE_REJECTED', reasons: judged.reasons }
    }

    const completed = client.json(
      `select hive.complete_job(:'job'::uuid, :'worker', :'token'::bigint, :'result'::jsonb, :'effect')::text`,
      { job: job.id, worker: config.workerId, token: String(token), result: JSON.stringify({
        text: result.text, model: result.model, provider: result.provider, usage: result.usage,
        judge: judged.evidence,
        // Evidencia de delegación: sin esto, un trabajo de plan sería indistinguible de una
        // respuesta suelta y Judge no podría acreditar que hubo especialista.
        delegation: planned.kind === 'DELEGATED'
          ? executionEvidence({
            planExecution: planned,
            job,
            resultText: result.text,
            task: planContext.task,
            profile: planContext.profile,
            identity,
          })
          : planned.evidence,
      }), effect: effectKey })
    // El servidor tiene la última palabra: si el lease se perdió, `ok=false` y NO se cuenta
    // como hecho (antes se registraba JOB_DONE aunque el servidor lo hubiera rechazado).
    if (!completed?.ok) {
      state.jobsFailed += 1
      logger('warn', 'JOB_COMPLETE_REJECTED', { job: job.id, code: completed?.code ?? 'COMPLETE_REJECTED' })
      return { action: 'FAILED', code: completed?.code ?? 'COMPLETE_REJECTED' }
    }
    state.jobsDone += 1
    logger('info', 'JOB_DONE', { job: job.id, server: completed.code, effect_applied: completed.effect_applied, judge: judged.evidence })
    return { action: 'DONE', code: completed.code, effect_applied: completed.effect_applied, evidence: judged.evidence }
  }

  async function run() {
    const jittered = attempt => jitter(config.backoffBaseMs, attempt)
    let idleStreak = 0
    for (let i = 0; i < config.maxIterations && !state.stopping; i++) {
      const outcome = await runOnce()
      if (outcome.action === 'STOPPED' || outcome.action === 'ERROR') break
      if (outcome.action === 'DONE' || outcome.action === 'FAILED' || outcome.action === 'REJECTED') {
        idleStreak = 0
        if (state.jobsDone + state.jobsFailed >= config.maxJobs) break
        continue
      }
      // Sin trabajo o sin plaza: espera acotada con jitter, sin sondeo agresivo.
      idleStreak += 1
      const wait = Math.min(config.idleSleepMs * 2 ** Math.min(idleStreak - 1, 4), 60000)
      if (config.once) break
      await sleep(Math.max(wait, jittered(idleStreak)))
    }
    return { ...state }
  }

  return { run, runOnce, facts, readEmergency, state }
}

async function main() {
  const config = loadConfig(process.env, process.argv.slice(2))
  if (config.help) {
    process.stdout.write('Uso: node hive/worker/worker.mjs [--once] [--dry-run] [--self-check] [--help]\n')
    return
  }
  if (!config.databaseUrl) {
    log('error', 'CONFIG_ERROR', { reason: 'falta HIVE_WORKER_DATABASE_URL' })
    process.exit(2)
  }
  const client = new PsqlClient({ databaseUrl: config.databaseUrl })
  log('info', 'WORKER_START', { started_at: startedAt, config: describeConfig(config) })

  if (config.selfCheck) {
    try {
      const facts = connectionFacts(client)
      const emergency = client.json(`select jsonb_build_object(
        'flag', coalesce((select (value #>> '{}')::boolean from hive.settings where key='emergency_stop'), false),
        'queue', hive.queue_metrics(), 'census', hive.agent_census())::text;`)
      // Un agente que no existe en el catálogo real nunca debe recibir trabajo.
      let agent = null
      if (config.agent) {
        agent = client.json(`select to_jsonb(a)::text from (
          select agent_key, name, state, department_id, legacy_status
            from hive.agents where agent_key = :'agent' or name = :'agent') a`,
          { agent: config.agent })
        if (!agent) {
          log('error', 'SELF_CHECK_FAILED', {
            reason: 'AGENT_NOT_REGISTERED',
            agent: config.agent,
            hint: 'el agente debe existir en hive.agents; obtener la lista con scripts/hive/agent-preflight.mjs',
          })
          process.exit(3)
        }
        if (agent.state !== 'OPERATIVE') {
          log('error', 'SELF_CHECK_FAILED', {
            reason: 'AGENT_NOT_OPERATIVE',
            agent: agent.agent_key,
            state: agent.state,
            hint: 'activar con hive.activate_agent(clave, true); max_operative_agents limita cuántos',
          })
          process.exit(3)
        }
      }
      log('info', 'SELF_CHECK', { connection: facts, agent, database: emergency })
      const privileged = facts?.is_superuser && !config.allowUnprivileged
      const notWorker = !facts?.is_worker_member && !config.allowUnprivileged
      if (privileged || notWorker) {
        log('error', 'SELF_CHECK_FAILED', {
          reason: privileged ? 'conexión superusuario' : 'sin rol hive_worker',
          hint: 'usar HIVE_WORKER_DATABASE_URL con un login miembro de hive_worker',
        })
        process.exit(3)
      }
      log('info', 'SELF_CHECK_OK', {})
      return
    } catch (error) {
      log('error', 'SELF_CHECK_FAILED', { error: error.message })
      process.exit(3)
    }
  }

  const worker = createWorker({ config, client })
  const stop = signal => {
    if (worker.state.stopping) return
    worker.state.stopping = true
    log('warn', 'SHUTDOWN_REQUESTED', { signal, jobs_done: worker.state.jobsDone, jobs_failed: worker.state.jobsFailed })
  }
  process.on('SIGTERM', () => stop('SIGTERM'))
  process.on('SIGINT', () => stop('SIGINT'))

  let health = null
  if (config.healthPort) {
    const { createServer } = await import('node:http')
    health = createServer((req, res) => {
      if (req.url !== '/healthz') { res.writeHead(404).end('{}'); return }
      const body = JSON.stringify({ worker: config.workerId, state: worker.state, started_at: startedAt })
      res.writeHead(200, { 'content-type': 'application/json' }).end(body)
    })
    health.listen(config.healthPort, '0.0.0.0', () => log('info', 'HEALTH_LISTENING', { port: config.healthPort }))
  }

  const summary = await worker.run()
  log('info', 'WORKER_STOP', { ...summary, finished_at: new Date().toISOString() })
  if (health) health.close()
  if (config.emergencyFile) {
    // Nunca se activa solo: sólo se recuerda dónde está el interruptor manual.
    log('info', 'EMERGENCY_SWITCH_AVAILABLE', { file: config.emergencyFile, how: `touch ${config.emergencyFile}` })
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    log('error', 'WORKER_CRASH', { error: redact(String(error?.message ?? error)) })
    process.exit(1)
  })
}
