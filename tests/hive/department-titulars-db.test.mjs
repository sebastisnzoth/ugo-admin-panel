// Titulares departamentales: el que manda es la carta de la empresa, no el abecedario.
//
// La consola mostraba como «responsable» al primer agente por `agent_key`. En D1 el primero
// alfabéticamente es un especialista (`corporate-strategy`), así que el panel atribuía a un
// especialista las tareas de la Dirección Ejecutiva y le colgaba estadísticas que no eran suyas.
//
// Esta prueba corre contra PostgreSQL real con la réplica del esquema de Neon y comprueba las
// tres cosas que la respuesta tiene que separar: titular canónico, agente operativo efectivo y
// especialistas registrados; y las dos estadísticas: departamento (histórica) y titular (suya).

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { startPostgres, postgresAvailable, migrationFiles } from '../../scripts/hive/pg-harness.mjs'
import { PsqlClient } from '../../hive/worker/db.mjs'
import { readSnapshot, DEPARTMENT_TITULARS } from '../../hive/console-api/snapshot.mjs'
import { DEPARTMENTS } from '../../hive/worker/company-charter.mjs'

const REPLICA = 'tests/hive/fixtures/neon_existing_schema.sql'
const LOGIN = 'hive_console_titular_ro'
const PASSWORD = 'lectura-titulares-harness-0123456789'
const skip = postgresAvailable() ? false : 'PostgreSQL real no disponible (pip install pgserver o POSTGRES_BIN)'

let server = null
let client = null

before(async () => {
  if (!postgresAvailable()) return
  server = await startPostgres()
  const replica = server.psqlFile(REPLICA)
  if (!replica.ok) throw new Error(`REPLICA_FAILED: ${replica.stderr}`)
  for (const file of migrationFiles(process.cwd())) {
    const applied = server.psqlFile(file, { vars: {
      'hive.target_project': 'dry-heart-24391962',
      'hive.target_database': 'hive',
      'hive.confirm_first_apply': 'APLICAR',
    } })
    if (!applied.ok) throw new Error(`MIGRATION_FAILED ${file}: ${applied.stderr}`)
  }
  const login = server.psqlFile('hive/reader/sql/reader_login.sql', { psqlVars: {
    hive_confirm: 'APLICAR', hive_password: PASSWORD, hive_login: LOGIN,
  } })
  if (!login.ok) throw new Error(`READER_LOGIN_FAILED: ${login.stderr}`)
  client = new PsqlClient({
    databaseUrl: `postgresql://${LOGIN}:${encodeURIComponent(PASSWORD)}@127.0.0.1:${server.port}/hive?sslmode=disable`,
    bin: `${server.bin}/psql`,
  })
})

after(async () => { if (server) await server.stop() })

const byId = (snapshot, id) => snapshot.activation.find(row => row.department_id === id)

test('el titular de cada departamento es el de la carta, no el primero alfabético', { skip, timeout: 120000 }, () => {
  const snapshot = readSnapshot(client)
  assert.equal(snapshot.activation.length, 13)
  // La lista completa, escrita a mano: si alguien «arregla» la carta, esto falla a propósito.
  const expected = {
    1: 'executive-orchestrator', 2: 'operations-agent', 3: 'client-support-agent',
    4: 'provider-onboarding-agent', 5: 'growth-expansion-agent', 6: 'fraud-detection-agent',
    7: 'finance-agent', 8: 'software-engineering-agent', 9: 'qa-director',
    10: 'legal-intelligence-agent', 11: 'marketing-brand-agent', 12: 'product-manager-agent',
    14: 'internal-auditor',
  }
  for (const [id, agentKey] of Object.entries(expected)) {
    const row = byId(snapshot, Number(id))
    assert.ok(row, `falta el departamento ${id}`)
    assert.equal(row.agent_key, agentKey, `D${id} debe ser ${agentKey}`)
  }
  // El caso concreto que estaba mal: en la réplica, D1 tiene especialistas alfabéticamente
  // anteriores al titular (`corporate-strategy`, `exception-coordinator`).
  assert.notEqual(byId(snapshot, 1).agent_key, 'corporate-strategy')
  assert.deepEqual(DEPARTMENT_TITULARS, DEPARTMENTS.map(d => ({ department_id: d.id, agent_key: d.agent_key, profile_key: d.profile_key })))
})

test('titular, operativo efectivo y especialistas son tres cosas distintas', { skip, timeout: 120000 }, () => {
  // Escenario real de TEST: Hugo y D1 operativos; el resto registrado.
  server.psql(`update hive.agents set state = 'OPERATIVE' where agent_key in ('hugo','executive-orchestrator')`)
  let d1 = byId(readSnapshot(client), 1)
  assert.equal(d1.agent_key, 'executive-orchestrator')
  assert.equal(d1.agent_state, 'OPERATIVE')
  assert.equal(d1.titular_registered, true)
  assert.equal(d1.effective_agent_key, 'executive-orchestrator', 'si el titular está operativo, el efectivo es él')
  assert.ok(d1.specialists.length >= 3, 'los especialistas se informan aparte')
  assert.ok(d1.specialists.some(item => item.agent_key === 'corporate-strategy'))
  assert.ok(!d1.specialists.some(item => item.agent_key === 'executive-orchestrator'), 'el titular no se repite como especialista')

  // Ahora el titular vuelve a REGISTERED y un especialista queda operativo: el efectivo cambia,
  // pero el titular NO se declara operativo.
  server.psql(`update hive.agents set state = 'REGISTERED' where agent_key = 'executive-orchestrator'`)
  server.psql(`update hive.agents set state = 'OPERATIVE' where agent_key = 'exception-coordinator'`)
  d1 = byId(readSnapshot(client), 1)
  assert.equal(d1.agent_key, 'executive-orchestrator', 'el titular sigue siendo el de la carta')
  assert.equal(d1.agent_state, 'REGISTERED', 'un agente registrado no se declara operativo')
  assert.equal(d1.effective_agent_key, 'exception-coordinator', 'quién está operativo ahora sí se dice')
  assert.equal(d1.effective_agent_state, 'OPERATIVE')

  // Departamento sin titular registrado: se informa MISSING, no se inventa un responsable.
  server.psql(`update hive.agents set state = 'DISABLED' where agent_key = 'internal-auditor'`)
  const d14 = byId(readSnapshot(client), 14)
  assert.equal(d14.agent_key, 'internal-auditor')
  assert.equal(d14.agent_state, 'DISABLED')
  assert.equal(d14.effective_agent_key, null)
  assert.equal(d14.effective_agent_state, null)
})

test('las estadísticas del departamento y las del titular no se mezclan', { skip, timeout: 120000 }, () => {
  server.psql(`update hive.agents set state = 'OPERATIVE' where agent_key in ('hugo','executive-orchestrator')`)
  const insert = (agentKey, idem) => server.psql(`
    insert into hive.jobs (idempotency_key, prompt, state, agent_key, department_id)
    values ('${idem}', 'prueba de titularidad', 'SUCCEEDED', '${agentKey}', 1)
    on conflict do nothing`)
  insert('corporate-strategy', 'titular-specialist-1')
  const row = byId(readSnapshot(client), 1)
  assert.ok(row.succeeded_jobs >= 1, 'el trabajo del especialista cuenta para el departamento')
  assert.equal(row.agent_succeeded_jobs, 0, 'pero NO cuenta como trabajo del titular')

  insert('executive-orchestrator', 'titular-owner-1')
  const after = byId(readSnapshot(client), 1)
  assert.equal(after.agent_succeeded_jobs, 1, 'el trabajo del titular sí es suyo')
  assert.equal(after.succeeded_jobs, row.succeeded_jobs + 1, 'el departamento suma ambos')
})
