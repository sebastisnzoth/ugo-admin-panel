// Contrato de la migración 12, verificable sin base de datos.
//
// La prueba de PostgreSQL real (`company-missions-db.test.mjs`) demuestra el comportamiento; esta
// prueba fija las invariantes de seguridad del TEXTO que se aplica en Neon TEST, para que CI las
// compruebe también en entornos sin motor: sin concesiones a PUBLIC, sin escritura de ajustes,
// sin activar agentes, sin tocar la cola y con lecturas acotadas al usuario.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'

const FILE = 'hive/neon/migrations/12_stage12_company_missions.sql'
const SQL = readFileSync(FILE, 'utf8')

test('la migración 12 va después de las anteriores y crea lo que la etapa 12 necesita', () => {
  const files = readdirSync('hive/neon/migrations').filter(name => name.endsWith('.sql')).sort()
  // Etapa 15: la última es la 15 (autorización por tarea); la 12 sigue estando y aplicándose
  // antes, porque la 15 la necesita.
  assert.equal(files.at(-1), '15_stage15_task_authorization.sql')
  assert.ok(files.includes('12_stage12_company_missions.sql'))
  const apply = readFileSync('hive/neon/apply.sh', 'utf8')
  const listed = [...apply.matchAll(/^\s+(\d+[a-z]?_[a-z0-9_]+\.sql)$/gm)].map(match => match[1])
  assert.deepEqual(listed.sort(), files, 'apply.sh y el directorio deben coincidir')
  assert.equal(listed.length, files.length)
  for (const object of ['company_missions', 'company_rotation_log', 'company_mission_decision',
    'company_findings', 'company_recovery_log']) {
    assert.match(SQL, new RegExp(`create table if not exists hive\\.${object}`), `falta ${object}`)
  }
  // Idempotente: las tablas de la etapa 11 se declaran con IF NOT EXISTS.
  assert.equal(/create table hive\.company_missions/.test(SQL), false)
})

test('ningún privilegio queda abierto a PUBLIC', () => {
  assert.equal(/grant\s+[^;]*\bto\s+public\b/i.test(SQL), false, 'hay una concesión a PUBLIC')
  assert.match(SQL, /revoke all on hive\.company_missions, hive\.company_rotation_log, hive\.company_mission_decision,\s*\n\s*hive\.company_findings, hive\.company_recovery_log\s*\n\s*from public, hive_worker, hive_reader, hive_console_ro, hive_console_submit/)
  assert.match(SQL, /revoke all on function[\s\S]*?from public, hive_worker, hive_reader, hive_console_submit/)
})

test('la consola lee con funciones acotadas y no con SELECT de tabla', () => {
  // Cada lector recibe EXECUTE de funciones; ninguna tabla se concede a los roles de consola.
  assert.equal(/grant\s+select\s+on\s+hive\.company_/i.test(SQL), false, 'hay SELECT directo concedido')
  assert.match(SQL, /grant execute on function hive\.console_company_missions\(uuid\) to hive_console_ro, hive_reader/)
  assert.match(SQL, /where m\.requested_by = p_user and m\.request_id = p_request/)
  assert.match(SQL, /where requested_by = p_user order by created_at desc limit 10/)
})

test('la migración no enciende nada: ni ajustes, ni agentes, ni cola', () => {
  assert.equal(/update\s+hive\.settings/i.test(SQL), false, 'la migración modifica ajustes')
  assert.equal(/insert\s+into\s+hive\.jobs/i.test(SQL), false, 'la migración encola trabajos')
  assert.equal(/update\s+hive\.agents/i.test(SQL), false, 'la migración cambia estados de agentes')
  assert.equal(/activate_agent|company_rotate_agent\s*\(/i.test(SQL), false, 'la migración activa o rota agentes')
  // El estado del interruptor se REPORTA tal cual: ni se invierte ni se supone.
  assert.ok(SQL.includes("'execution_authorized_now', coalesce("), 'el estado del interruptor se reporta tal cual')
})

test('la decisión final está separada y no habilita ejecución', () => {
  assert.match(SQL, /create table if not exists hive\.company_mission_decision/)
  assert.match(SQL, /'execution_authorized', false/)
  // Aprobar exige ejecución previa autorizada, tareas verificadas y ningún hallazgo abierto.
  assert.match(SQL, /EXECUTION_AUTHORIZATION_MISSING/)
  assert.match(SQL, /TASKS_NOT_VERIFIED/)
  assert.match(SQL, /OPEN_FINDINGS/)
  assert.match(SQL, /DECISION_ALREADY_RECORDED/)
})

test('los hallazgos exigen evidencia y el cierre exige persona', () => {
  assert.match(SQL, /FINDING_WITHOUT_EVIDENCE/)
  assert.match(SQL, /FINDING_SEVERITY_INVALID/)
  assert.match(SQL, /FINDING_TASK_INVALID/)
  assert.match(SQL, /CLOSER_REQUIRED/)
  assert.match(SQL, /check \(\(status = 'CLOSED'\) = \(closed_at is not null and closed_by is not null\)\)/)
})

test('la recuperación admite un solo reintento y lo deja escrito', () => {
  assert.match(SQL, /RECOVERY_WITHOUT_EVIDENCE/)
  assert.match(SQL, /RECOVERY_ATTEMPT_INVALID/)
  assert.match(SQL, /RETRY_LIMIT/)
  assert.match(SQL, /TASK_ALREADY_SUCCEEDED/)
  assert.match(SQL, /BLOCKING_FINDING_OPEN/)
  assert.match(SQL, /company_recovery_once_per_attempt_idx/)
})

test('el contexto del worker se endurece sin cambiar de firma', () => {
  assert.match(SQL, /create or replace function hive\.worker_plan_context\(p_job uuid, p_worker text, p_token bigint\)/)
  assert.match(SQL, /from hive\.company_missions m\s*\n\s*where m\.requested_by = p\.requested_by/, 'sin comprobación de misión registrada')
  assert.match(SQL, /not exists\(select 1 from hive\.company_mission_decision d/, 'sin comprobación de decisión final')
  assert.match(SQL, /f\.severity in \('HIGH','BLOCKER'\)/, 'sin comprobación de hallazgo bloqueante')
  assert.match(SQL, /au\.mode = 'EXECUTE_APPROVED'/, 'la autorización previa dejó de exigirse')
  assert.match(SQL, /and exists\(select 1 from hive\.settings where key = 'emergency_stop' and value = 'false'::jsonb\)/)
  // El contrato conserva su versión (el runtime local puede verificarla) y añade de forma
  // explícita el marcador de que pasó por las guardas de empresa.
  assert.match(SQL, /'version','stage8-delegation-v2'/)
  assert.match(SQL, /'company_guard', coalesce\(c\.plan_version = 'company-mission-v1', false\)/)
  // La firma de dos argumentos sigue prohibida explícitamente desde 11c/11d: aquí no se reintroduce.
  assert.equal(/worker_plan_context\(p_job uuid, p_worker text\)/.test(SQL), false)
})

test('la propia migración se verifica y aborta si algo quedó abierto', () => {
  assert.match(SQL, /create or replace function hive\.company_stage12_verify\(\)/)
  assert.match(SQL, /STAGE12_VERIFY_FAILED/)
  // Los interruptores no se verifican aquí: son estado del operador, no de la migración.
  assert.equal(/'emergency_stop_off'/.test(SQL), false)
  assert.equal(/'execution_switch_off'/.test(SQL), false)
  for (const check of ['tables_present', 'reader_cannot_read_tables', 'worker_has_no_company_table_access',
    'worker_cannot_decide', 'console_readers_are_read_only', 'no_jobs_created',
    'worker_context_is_company_aware']) {
    assert.ok(SQL.includes(`'${check}'`), `falta la comprobación ${check}`)
  }
})
