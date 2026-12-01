// apply.sh contra PostgreSQL real: el paquete completo, de 00 a 11b, en una transacción.
//
// Esta prueba existe porque el script aplicaba sólo hasta 08 y las migraciones 09…11b vivían
// fuera del paquete: una instalación nueva quedaba sin memoria departamental, sin revisión de
// calidad y sin planes. Se comprueba el efecto real en el catálogo, no el texto del script.

import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { findPostgresBin, postgresAvailable, startPostgres } from '../../scripts/hive/pg-harness.mjs'

const ROOT = resolve('.')
const skip = postgresAvailable() ? false : 'POSTGRES_BIN_UNAVAILABLE'

const runApply = (dsn, scriptPath, bin, extraEnv = {}) => spawnSync('bash', [scriptPath, 'apply'], {
  encoding: 'utf8',
  cwd: ROOT,
  env: {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    HIVE_TEST_DATABASE_URL: dsn,
    HIVE_CONFIRM_FIRST_APPLY: 'APLICAR',
    // La huella del clon local se acepta sólo con esta confirmación explícita.
    ...extraEnv,
  },
  maxBuffer: 64 * 1024 * 1024,
})

test('apply.sh aplica el paquete completo 00…11d sobre PostgreSQL real', { skip, timeout: 240000 }, async () => {
  const server = await startPostgres()
  try {
    const dsn = `host=127.0.0.1 port=${server.port} user=postgres dbname=hive`
    const first = runApply(dsn, join(ROOT, 'hive/neon/apply.sh'), server.bin)
    assert.equal(first.status, 0, `apply falló:\n${first.stderr}\n${first.stdout}`)

    // Las cinco migraciones que antes quedaban fuera deben haberse aplicado, y decirlo.
    for (const name of ['09_stage7_knowledge.sql', '09b_stage8_console_roles.sql',
      '10_stage7_quality_review.sql', '11_stage8_department_plans.sql',
      '11b_stage8_plan_authorization.sql', '11c_stage8_worker_delegation_context.sql',
      '11d_stage8_plan_status_predicate_fix.sql']) {
      assert.match(first.stdout, new RegExp(name.replace(/[.]/g, '\\.')), `${name} no figura en el orden aplicado`)
    }

    // Efecto real en el catálogo.
    assert.equal(server.psql(`select count(*) from information_schema.tables where table_schema='hive' and table_name='department_plans'`), '1')
    assert.equal(server.psql(`select count(*) from information_schema.tables where table_schema='hive' and table_name='plan_authorization'`), '1')
    assert.equal(server.psql(`select count(*) from information_schema.tables where table_schema='hive' and table_name='knowledge_revision'`), '1')
    assert.equal(server.psql(`select count(*) from information_schema.tables where table_schema='hive' and table_name='job_quality_review'`), '1')
    assert.equal(server.psql(`select count(*) from information_schema.routines where routine_schema='hive' and routine_name='console_dispatch_plan_task'`), '1')
    assert.equal(server.psql(`select count(*) from hive.departments`), '13')

    // Los dos interruptores existen como fila: sin fila, apagarlos afectaría a cero filas.
    assert.equal(server.psql(`select value #>> '{}' from hive.settings where key='plan_execution_authorized'`), 'false')
    assert.equal(server.psql(`select value #>> '{}' from hive.settings where key='emergency_stop'`), 'false')
    // 12 pruebas de que la parada de emergencia quedó declarada, no supuesta.

    // Y el paquete es idempotente: la segunda aplicación no rompe nada.
    const second = runApply(dsn, join(ROOT, 'hive/neon/apply.sh'), server.bin)
    assert.equal(second.status, 0, `la segunda aplicación falló:\n${second.stderr}\n${second.stdout}`)
    assert.equal(server.psql(`select count(*) from hive.departments`), '13')
    assert.equal(server.psql(`select count(*) from hive.plan_authorization`), '0')
  } finally {
    await server.stop()
  }
})

test('apply.sh se niega a aplicar si el directorio tiene una migración que no enumera', { skip, timeout: 60000 }, () => {
  // Copia del paquete con una migración extra sin enumerar: el script debe abortar ANTES de
  // tocar la base. Es el fallo que dejó 09…11b fuera del paquete sin que nadie lo notara.
  const dir = mkdtempSync(join(tmpdir(), 'ugo-hive-apply-'))
  try {
    cpSync(join(ROOT, 'hive/neon'), join(dir, 'neon'), { recursive: true })
    writeFileSync(join(dir, 'neon/migrations/12_olvidada.sql'), '-- migración no enumerada\n')
    // Con el cliente real en PATH: el rechazo debe venir de la lista, no de una herramienta
    // ausente, y en cualquier caso ANTES de conectar.
    const result = runApply('host=127.0.0.1 port=1 user=postgres dbname=hive', join(dir, 'neon/apply.sh'), findPostgresBin())
    assert.notEqual(result.status, 0)
    assert.match(result.stderr + result.stdout, /apply\.sh no aplicaría|12_olvidada\.sql/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
