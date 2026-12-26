#!/usr/bin/env node
// Local pre-connection guard for hive/neon/apply.sh. The connection string is
// read from STDIN and is never printed, logged, or passed in argv.
import { validateNeonTestDatabaseUrl } from '../../payments-sandbox/lib/neonTestDestination.js'

let raw = ''
for await (const chunk of process.stdin) raw += chunk.toString()

try {
  validateNeonTestDatabaseUrl(raw, {
    expectedHost: process.env.HIVE_NEON_TEST_EXPECTED_HOST || process.env.HIVE_EXPECTED_HOST,
    expectedDatabase: process.env.HIVE_DATABASE_NAME || 'hive',
    allowLocal: process.env.HIVE_ALLOW_LOCAL === 'true',
  })
} catch (error) {
  const code = error?.code || 'invalid_destination'
  console.error(`ERROR: destino Neon TEST rechazado (${code}).`)
  process.exitCode = 1
}
