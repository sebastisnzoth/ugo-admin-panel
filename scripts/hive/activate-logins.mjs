#!/usr/bin/env node
// Activación SEGURA de los dos logins ya creados en Neon TEST — procedimiento definitivo.
//
// No crea roles ni repite migraciones. Antes de tocar nada comprueba que el destino es el
// autorizado (base, proyecto Neon y versión del esquema según `hive.meta`). Aplica los dos
// cambios en UNA transacción, guarda el estado previo en un plan de reversión (600) y, si la
// verificación posterior falla, RESTAURA automáticamente el estado anterior.
//
//   HIVE_MIGRATOR_DATABASE_URL='postgresql://…' node scripts/hive/activate-logins.mjs
//   HIVE_MIGRATOR_DATABASE_URL='postgresql://…' HIVE_CONFIRM_ACTIVATION=APLICAR \
//     node scripts/hive/activate-logins.mjs --apply [--set-github-secrets] [--secret-dir …]
//   node scripts/hive/activate-logins.mjs --rollback ~/.ugo-hive/secrets/activation-rollback-….json
//
// Destino esperado (se puede fijar con variables, nunca se adivina):
//   HIVE_EXPECTED_PROJECT=dry-heart-24391962  HIVE_EXPECTED_DATABASE=hive
//   HIVE_EXPECTED_SCHEMA_VERSION=2.2.0        HIVE_ALLOW_LOCAL_TARGET=1 (sólo réplicas locales)
//
// Salida: JSON sin credenciales. Códigos: 0 ok · 2 configuración · 3 estado · 4 destino
// no autorizado · 5 verificación fallida y restaurado · 6 restauración incompleta.

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { PsqlClient } from '../../hive/worker/db.mjs'
import { redact } from '../../hive/worker/config.mjs'
import { setGithubSecret } from './secret-setup.mjs'

const argv = process.argv.slice(2)
const flag = name => argv.includes(`--${name}`)
const value = (name, fallback) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 ? argv[index + 1] : fallback
}

const APPLY = flag('apply')
const ROLLBACK_FILE = value('rollback', null)
const CONFIRMED = process.env.HIVE_CONFIRM_ACTIVATION === 'APLICAR'
const ADMIN_URL = process.env.HIVE_MIGRATOR_DATABASE_URL || process.env.HIVE_ADMIN_DATABASE_URL || ''
const PSQL_BIN = process.env.PSQL_BIN || 'psql'
const secretDir = resolve(value('secret-dir', join(homedir(), '.ugo-hive', 'secrets')))
const ALLOW_LOCAL = process.env.HIVE_ALLOW_LOCAL_TARGET === '1'

const EXPECTED = {
  project: process.env.HIVE_EXPECTED_PROJECT || 'dry-heart-24391962',
  database: process.env.HIVE_EXPECTED_DATABASE || 'hive',
  schemaVersion: process.env.HIVE_EXPECTED_SCHEMA_VERSION || '2.2.0',
}

const ROLES = {
  worker: { role: 'hive_app', group: 'hive_worker', connections: 5, statementTimeout: '30s', secret: 'HIVE_WORKER_DATABASE_URL' },
  reader: { role: 'hive_console_ro', group: 'hive_reader', connections: 3, statementTimeout: '10s', secret: 'HIVE_READER_DATABASE_URL' },
}

const newPassword = () => randomBytes(32).toString('base64url')

/** Misma base/host que el rol de migraciones, con las credenciales nuevas. */
export function withCredentials(adminUrl, user, password) {
  const url = new URL(adminUrl)
  url.username = encodeURIComponent(user)
  url.password = encodeURIComponent(password)
  return url.toString()
}

/**
 * ¿Es este destino el autorizado? Se mira lo que dice el SERVIDOR (base, proyecto guardado en
 * `hive.meta`, versión del esquema y huella), no lo que dice la URL.
 */
export function verifyTarget(facts, { expected = EXPECTED, hostname = '', allowLocal = false } = {}) {
  const problems = []
  if (facts.database !== expected.database) problems.push(`base "${facts.database}" ≠ "${expected.database}"`)
  if (!facts.neon_project_id) problems.push('la base no declara neon_project_id (¿migración aplicada?)')
  else if (facts.neon_project_id !== expected.project) problems.push(`proyecto "${facts.neon_project_id}" ≠ "${expected.project}"`)
  if (facts.schema_version !== expected.schemaVersion) problems.push(`esquema ${facts.schema_version ?? 'sin declarar'} ≠ ${expected.schemaVersion}`)
  if (!facts.fingerprint) problems.push('falta destination_fingerprint')
  const local = /^(127\.0\.0\.1|localhost|\[::1\])$/.test(hostname)
  if (local) {
    if (!allowLocal) problems.push('destino loopback sin HIVE_ALLOW_LOCAL_TARGET=1: parece una réplica, no Neon TEST')
  } else if (!/\.neon\.tech$/i.test(hostname)) {
    problems.push(`host "${hostname}" no es Neon (${'.neon.tech'})`)
  }
  if (/supabase\.(co|com)$/i.test(hostname)) problems.push('el destino es Supabase/Arena: prohibido')
  return { ok: problems.length === 0, problems }
}

function assertOutsideRepo(dir) {
  if (resolve(dir).startsWith(process.cwd())) throw new Error('SECRET_DIR_INSIDE_REPO: usa un directorio fuera del repositorio')
}

const PREFLIGHT_SQL = `
select jsonb_build_object(
  'current_user', current_user,
  'database', current_database(),
  'neon_project_id', (select value from hive.meta where key = 'neon_project_id'),
  'schema_version', (select value from hive.meta where key = 'schema_version'),
  'fingerprint', (select value from hive.meta where key = 'destination_fingerprint'),
  'can_manage_roles', (select rolcreaterole or rolsuper from pg_roles where rolname = current_user),
  'worker', (select jsonb_build_object('exists', true, 'login', rolcanlogin, 'connlimit', rolconnlimit, 'config', coalesce(rolconfig, '{}'))
             from pg_roles where rolname = '__WORKER__'),
  'reader', (select jsonb_build_object('exists', true, 'login', rolcanlogin, 'connlimit', rolconnlimit, 'config', coalesce(rolconfig, '{}'))
             from pg_roles where rolname = '__READER__'),
  'worker_group_ok', exists (select 1 from pg_roles where rolname = '__WORKER__' and oid <> 0) and pg_has_role('__WORKER__', '__WORKER_GROUP__', 'member'),
  'reader_group_ok', exists (select 1 from pg_roles where rolname = '__READER__' and oid <> 0) and pg_has_role('__READER__', '__READER_GROUP__', 'member')
)::text`

const preflightSql = () => PREFLIGHT_SQL
  .replaceAll('__WORKER__', ROLES.worker.role)
  .replaceAll('__READER__', ROLES.reader.role)
  .replaceAll('__WORKER_GROUP__', ROLES.worker.group)
  .replaceAll('__READER_GROUP__', ROLES.reader.group)

const ACTIVATE_SQL = `
\\set ON_ERROR_STOP on
begin;
create or replace function pg_temp.require(p_ok boolean, p_message text) returns void
language plpgsql as $fn$ begin if not p_ok then raise exception 'REFUSED: %', p_message; end if; end $fn$;

select pg_temp.require(exists (select 1 from pg_roles where rolname = :'worker_role'), :'worker_role' || ' no existe: no se crea aquí');
select pg_temp.require(exists (select 1 from pg_roles where rolname = :'reader_role'), :'reader_role' || ' no existe: no se crea aquí');
select pg_temp.require(pg_has_role(:'worker_role', :'worker_group', 'member'), :'worker_role' || ' no es miembro de ' || :'worker_group');
select pg_temp.require(pg_has_role(:'reader_role', :'reader_group', 'member'), :'reader_role' || ' no es miembro de ' || :'reader_group');

alter role :"worker_role" login password :'worker_password' connection limit :worker_connections;
alter role :"worker_role" set statement_timeout = :'worker_timeout';
alter role :"worker_role" set idle_in_transaction_session_timeout = :'worker_timeout';
alter role :"worker_role" set lock_timeout = '5s';
alter role :"worker_role" set application_name = 'ugo-hive-worker';

alter role :"reader_role" login password :'reader_password' connection limit :reader_connections;
alter role :"reader_role" set statement_timeout = :'reader_timeout';
alter role :"reader_role" set idle_in_transaction_session_timeout = :'reader_timeout';
alter role :"reader_role" set lock_timeout = '3s';
alter role :"reader_role" set default_transaction_read_only = on;
alter role :"reader_role" set application_name = 'ugo-hive-console-ro';

select 'worker_login' as check, rolcanlogin as ok from pg_roles where rolname = :'worker_role'
union all select 'reader_login', rolcanlogin from pg_roles where rolname = :'reader_role'
union all select 'worker_not_superuser', not rolsuper from pg_roles where rolname = :'worker_role'
union all select 'reader_not_superuser', not rolsuper from pg_roles where rolname = :'reader_role'
union all select 'worker_no_ddl', not rolcreatedb and not rolcreaterole from pg_roles where rolname = :'worker_role'
union all select 'reader_no_ddl', not rolcreatedb and not rolcreaterole from pg_roles where rolname = :'reader_role'
union all select 'worker_conn_limit', (select rolconnlimit = :worker_connections from pg_roles where rolname = :'worker_role')
union all select 'reader_conn_limit', (select rolconnlimit = :reader_connections from pg_roles where rolname = :'reader_role')
union all select 'worker_cannot_insert', not has_table_privilege(:'worker_role', 'hive.jobs', 'INSERT')
union all select 'reader_cannot_insert', not has_table_privilege(:'reader_role', 'hive.jobs', 'INSERT')
union all select 'reader_cannot_reserve', not has_function_privilege(:'reader_role', 'hive.reserve_job(text,integer,text)', 'EXECUTE')
union all select 'worker_can_reserve', has_function_privilege(:'worker_role', 'hive.reserve_job(text,integer,text)', 'EXECUTE');
commit;
`

/** SQL de restauración con el estado previo, en una transacción. Los valores vienen del
 *  catálogo del servidor, así que se validan antes de interpolarlos. */
export function restoreSql(plan) {
  const statements = ['\\set ON_ERROR_STOP on', 'begin;']
  for (const key of ['worker', 'reader']) {
    const previous = plan.roles[key]
    if (!previous) continue
    const role = ROLES[key].role
    if (![ROLES.worker.role, ROLES.reader.role].includes(role)) throw new Error('ROLLBACK_ROLE_NOT_ALLOWED')
    statements.push(`alter role ${role} nologin password null;`)
    statements.push(`alter role ${role} reset all;`)
    if (Number.isInteger(previous.connlimit) && previous.connlimit >= -1) {
      statements.push(`alter role ${role} connection limit ${previous.connlimit};`)
    }
    for (const entry of previous.config ?? []) {
      const [name, ...rest] = String(entry).split('=')
      if (!/^[a-z_][a-z0-9_.]*$/.test(name)) throw new Error('ROLLBACK_CONFIG_KEY_INVALID')
      statements.push(`alter role ${role} set ${name} = '${rest.join('=').replaceAll("'", "''")}';`)
    }
  }
  statements.push('select :\'worker_role\' as role, rolcanlogin from pg_roles where rolname = :\'worker_role\';')
  statements.push('commit;')
  return statements.join('\n')
}

function parseChecks(output) {
  const checks = {}
  for (const line of output.split('\n')) {
    const [name, ok] = line.split('|').map(part => part.trim())
    if (name && (ok === 't' || ok === 'f')) checks[name] = ok === 't'
  }
  return checks
}

async function rollback() {
  if (process.env.HIVE_CONFIRM_ROLLBACK !== 'RESTAURAR') {
    console.error(JSON.stringify({ ok: false, code: 'ROLLBACK_CONFIRMATION_REQUIRED', hint: 'exporta HIVE_CONFIRM_ROLLBACK=RESTAURAR' }))
    process.exit(2)
  }
  if (!ADMIN_URL) {
    console.error(JSON.stringify({ ok: false, code: 'ADMIN_URL_REQUIRED' }))
    process.exit(2)
  }
  const plan = JSON.parse(readFileSync(ROLLBACK_FILE, 'utf8'))
  const admin = new PsqlClient({ databaseUrl: ADMIN_URL, bin: PSQL_BIN })
  admin.run(restoreSql(plan), {
    worker_role: ROLES.worker.role, reader_role: ROLES.reader.role,
  })
  const after = admin.json(preflightSql())
  const restored = { worker: after.worker.login === false, reader: after.reader.login === false }
  const report = { ok: restored.worker && restored.reader, mode: 'ROLLBACK', plan: ROLLBACK_FILE, roles_nologin: restored, admin_user: after.current_user }
  console.log(redact(JSON.stringify(report, null, 2)))
  process.exit(report.ok ? 0 : 6)
}

async function main() {
  if (ROLLBACK_FILE) return rollback()
  if (!ADMIN_URL) {
    console.error(JSON.stringify({ ok: false, code: 'ADMIN_URL_REQUIRED', hint: 'exporta HIVE_MIGRATOR_DATABASE_URL (rol de migraciones)' }))
    process.exit(2)
  }
  if (APPLY && !CONFIRMED) {
    console.error(JSON.stringify({ ok: false, code: 'CONFIRMATION_REQUIRED', hint: 'exporta HIVE_CONFIRM_ACTIVATION=APLICAR' }))
    process.exit(2)
  }
  if (APPLY) assertOutsideRepo(secretDir)

  const hostname = (() => { try { return new URL(ADMIN_URL).hostname } catch { return '' } })()
  const admin = new PsqlClient({ databaseUrl: ADMIN_URL, bin: PSQL_BIN })
  const facts = admin.json(preflightSql())

  // ── 1 · el destino, ANTES de cualquier cambio ─────────────────────────────────
  const target = verifyTarget(facts, { hostname, allowLocal: ALLOW_LOCAL })
  if (!target.ok) {
    console.error(JSON.stringify({
      ok: false, code: 'TARGET_NOT_AUTHORIZED', intended: { database: EXPECTED.database, project: EXPECTED.project, schema_version: EXPECTED.schemaVersion },
      found: { database: facts.database, project: facts.neon_project_id, schema_version: facts.schema_version, host_kind: /\.neon\.tech$/i.test(hostname) ? 'neon' : 'otro' },
      problems: target.problems,
    }))
    process.exit(4)
  }
  if (!facts.worker?.exists || !facts.reader?.exists) {
    console.error(JSON.stringify({ ok: false, code: 'ROLE_MISSING', hint: 'este script no crea roles; primero deben existir' }))
    process.exit(3)
  }
  if (!facts.worker_group_ok || !facts.reader_group_ok) {
    console.error(JSON.stringify({ ok: false, code: 'GROUP_MEMBERSHIP_MISSING', detail: 'los roles no son miembros de sus grupos' }))
    process.exit(3)
  }
  if (!facts.can_manage_roles) {
    console.error(JSON.stringify({ ok: false, code: 'MIGRATOR_CANNOT_MANAGE_ROLES' }))
    process.exit(3)
  }

  const passwords = { worker: newPassword(), reader: newPassword() }
  const report = {
    mode: APPLY ? 'APPLY' : 'DRY_RUN',
    target: { database: facts.database, project: facts.neon_project_id, schema_version: facts.schema_version, host: /\.neon\.tech$/i.test(hostname) ? 'neon' : 'local' },
    admin_user: facts.current_user,
    previous_state: {
      worker: { login: facts.worker.login, connection_limit: facts.worker.connlimit, settings: facts.worker.config.length },
      reader: { login: facts.reader.login, connection_limit: facts.reader.connlimit, settings: facts.reader.config.length },
    },
    roles: {
      worker: { role: ROLES.worker.role, group: ROLES.worker.group, connection_limit: ROLES.worker.connections, statement_timeout: ROLES.worker.statementTimeout },
      reader: { role: ROLES.reader.role, group: ROLES.reader.group, connection_limit: ROLES.reader.connections, statement_timeout: ROLES.reader.statementTimeout, read_only_transactions: true },
    },
    checks: {},
    secrets: {},
  }

  if (!APPLY) {
    report.checks = { target_authorized: true, roles_exist: true, groups_ok: true, can_manage_roles: true, would_activate: true }
    console.log(redact(JSON.stringify(report, null, 2)))
    console.log('Simulación: no se ha cambiado nada. Repite con --apply y HIVE_CONFIRM_ACTIVATION=APLICAR.')
    return
  }

  // ── 2 · plan de reversión ANTES de aplicar (nunca se guardan contraseñas) ─────
  mkdirSync(secretDir, { recursive: true, mode: 0o700 })
  const rollbackFile = join(secretDir, `activation-rollback-${new Date().toISOString().replace(/[:.]/g, '-')}.json`)
  const plan = {
    created_at: new Date().toISOString(),
    target: report.target,
    roles: {
      worker: { role: ROLES.worker.role, login: facts.worker.login, connlimit: facts.worker.connlimit, config: facts.worker.config },
      reader: { role: ROLES.reader.role, login: facts.reader.login, connlimit: facts.reader.connlimit, config: facts.reader.config },
    },
    note: 'restaurar con: HIVE_CONFIRM_ROLLBACK=RESTAURAR node scripts/hive/activate-logins.mjs --rollback <este archivo>',
  }
  writeFileSync(rollbackFile, `${JSON.stringify(plan, null, 2)}\n`, { mode: 0o600 })
  chmodSync(rollbackFile, 0o600)
  report.rollback_plan = { file: rollbackFile, mode: 0o600 }

  // ── 3 · aplicar los dos logins en UNA transacción ────────────────────────────
  let applied = true
  try {
    report.checks = parseChecks(admin.run(ACTIVATE_SQL, {
      worker_role: ROLES.worker.role, reader_role: ROLES.reader.role,
      worker_group: ROLES.worker.group, reader_group: ROLES.reader.group,
      worker_password: passwords.worker, reader_password: passwords.reader,
      worker_connections: String(ROLES.worker.connections), reader_connections: String(ROLES.reader.connections),
      worker_timeout: ROLES.worker.statementTimeout, reader_timeout: ROLES.reader.statementTimeout,
    }))
  } catch (error) {
    // La transacción aborta entera: nada quedó aplicado. Se informa y se sale.
    console.error(JSON.stringify({ ok: false, code: 'APPLY_FAILED_ROLLED_BACK_BY_TRANSACTION', detail: redact(String(error?.message ?? error)).slice(0, 300), rollback_plan: rollbackFile }))
    process.exit(5)
  }

  // ── 4 · verificación real conectando con cada login ──────────────────────────
  const workerClient = new PsqlClient({ databaseUrl: withCredentials(ADMIN_URL, ROLES.worker.role, passwords.worker), bin: PSQL_BIN })
  const readerClient = new PsqlClient({ databaseUrl: withCredentials(ADMIN_URL, ROLES.reader.role, passwords.reader), bin: PSQL_BIN })
  let connectionChecks
  try {
    const workerFacts = workerClient.json(`select jsonb_build_object('current_user', current_user,
       'is_superuser', (select rolsuper from pg_roles where rolname = current_user),
       'worker_member', pg_has_role(current_user, 'hive_worker', 'member'))::text;`)
    const readerFacts = readerClient.json(`select jsonb_build_object('current_user', current_user,
       'read_only', current_setting('default_transaction_read_only')::boolean,
       'can_select', has_table_privilege('hive.jobs','SELECT'),
       'can_insert', has_table_privilege('hive.jobs','INSERT'))::text;`)
    connectionChecks = { worker: workerFacts, reader: readerFacts }
  } catch (error) {
    connectionChecks = { error: redact(String(error?.message ?? error)).slice(0, 200) }
    applied = false
  }
  report.connection_checks = connectionChecks

  const verified = applied
    && connectionChecks.worker?.worker_member === true && connectionChecks.worker?.is_superuser === false
    && connectionChecks.reader?.read_only === true && connectionChecks.reader?.can_insert === false
    && connectionChecks.reader?.can_select === true

  // ── 5 · si la verificación falla, se RESTAURA el estado anterior ─────────────
  if (!verified) {
    try {
      admin.run(restoreSql(plan), { worker_role: ROLES.worker.role, reader_role: ROLES.reader.role })
      const after = admin.json(preflightSql())
      report.restored = { worker_nologin: after.worker.login === false, reader_nologin: after.reader.login === false }
      console.error(JSON.stringify({ ok: false, code: 'VERIFICATION_FAILED_RESTORED', restored: report.restored, rollback_plan: rollbackFile }))
      process.exit(Object.values(report.restored).every(Boolean) ? 5 : 6)
    } catch (error) {
      console.error(JSON.stringify({ ok: false, code: 'RESTORE_FAILED', detail: redact(String(error?.message ?? error)).slice(0, 300), rollback_plan: rollbackFile }))
      process.exit(6)
    }
  }

  // ── 6 · secretos: archivos 600 fuera del repositorio ────────────────────────
  const files = {}
  for (const [key, definition] of Object.entries(ROLES)) {
    const file = join(secretDir, `${definition.secret.toLowerCase().replace(/_/g, '-')}.url`)
    writeFileSync(file, `${withCredentials(ADMIN_URL, definition.role, passwords[key])}\n`, { mode: 0o600 })
    chmodSync(file, 0o600)
    files[definition.secret] = file
  }
  report.secrets = { directory: secretDir, files, github: {} }

  if (flag('set-github-secrets')) {
    for (const [key, definition] of Object.entries(ROLES)) {
      const url = withCredentials(ADMIN_URL, definition.role, passwords[key])
      report.secrets.github[definition.secret] = setGithubSecret(definition.secret, url)
    }
  } else {
    report.secrets.github = {
      note: 'no publicado: ejecuta con --set-github-secrets o usa secret-setup.mjs --set-github-secret',
      commands: Object.values(ROLES).map(definition => `${definition.secret}_FILE=<archivo> node scripts/hive/secret-setup.mjs --set-github-secret ${definition.secret}`),
    }
  }

  report.ok = Object.values(report.checks).every(Boolean) && verified
  console.log(redact(JSON.stringify(report, null, 2)))
  process.exit(report.ok ? 0 : 5)
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch(error => {
    console.error(JSON.stringify({ ok: false, code: 'ACTIVATION_FAILED', detail: redact(String(error?.message ?? error)).slice(0, 400) }))
    process.exit(1)
  })
}
