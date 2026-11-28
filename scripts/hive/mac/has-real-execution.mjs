#!/usr/bin/env node
// ¿Ha ejecutado ya el worker una tarea REAL con el proveedor local en esta base?
// Sólo lectura, con el rol de lector. Imprime el número (0 si no hay o si no se puede mirar).
//
//   HIVE_READER_DATABASE_URL_FILE=… node scripts/hive/mac/has-real-execution.mjs

import { readFileSync, existsSync } from 'node:fs'
import { PsqlClient } from '../../worker/db.mjs'

const url = process.env.HIVE_READER_DATABASE_URL
  || (process.env.HIVE_READER_DATABASE_URL_FILE && existsSync(process.env.HIVE_READER_DATABASE_URL_FILE)
    ? readFileSync(process.env.HIVE_READER_DATABASE_URL_FILE, 'utf8').trim() : '')
if (!url) {
  console.error('READER_URL_REQUIRED')
  process.exit(2)
}

try {
  const client = new PsqlClient({ databaseUrl: url, bin: process.env.PSQL_BIN || 'psql' })
  const row = client.json(`select jsonb_build_object('executed', count(*))::text
    from hive.jobs
    where state = 'SUCCEEDED' and status = 'DONE' and result->>'provider' = 'local'`)
  process.stdout.write(String(row.executed))
} catch (error) {
  console.error(String(error?.message ?? error).slice(0, 120))
  process.exit(3)
}
