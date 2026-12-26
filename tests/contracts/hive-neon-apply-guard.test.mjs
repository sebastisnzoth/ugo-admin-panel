import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const HOST = 'ep-test.eu-central-1.aws.neon.tech'
const valid = `postgresql://hive_app:secret@${HOST}/hive?sslmode=require`

function runValidator(raw, env = {}) {
  return spawnSync(process.execPath, ['hive/neon/validate-destination.mjs'], {
    input: raw,
    encoding: 'utf8',
    env: { ...process.env, HIVE_NEON_TEST_EXPECTED_HOST: HOST, ...env },
  })
}

test('Hive destination CLI validates without printing the connection string', () => {
  const accepted = runValidator(valid)
  assert.equal(accepted.status, 0, accepted.stderr)
  assert.doesNotMatch(accepted.stdout + accepted.stderr, /secret|postgresql:/)
  for (const raw of [
    valid.replace(HOST, `${HOST}.evil.test`),
    valid.replace('sslmode=require', 'sslmode=disable'),
    valid.replace('/hive?', '/neondb?'),
    valid.replace('sslmode=require', 'sslmode=require&host=evil.test'),
  ]) {
    const rejected = runValidator(raw)
    assert.notEqual(rejected.status, 0)
    assert.doesNotMatch(rejected.stdout + rejected.stderr, /secret|postgresql:/)
  }
})

test('Hive apply rejects a hostile destination before invoking psql', () => {
  const directory = mkdtempSync(join(tmpdir(), 'ugo-hive-guard-'))
  const marker = join(directory, 'psql-called')
  const fakePsql = join(directory, 'psql')
  writeFileSync(fakePsql, `#!/bin/sh\nprintf called > "${marker}"\n`)
  chmodSync(fakePsql, 0o755)
  const result = spawnSync('bash', ['hive/neon/apply.sh', 'preflight'], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${directory}:${process.env.PATH}`,
      HIVE_TEST_DATABASE_URL: valid.replace(HOST, `${HOST}.evil.test`),
      HIVE_NEON_TEST_EXPECTED_HOST: HOST,
    },
  })
  assert.notEqual(result.status, 0)
  assert.equal(existsSync(marker), false, 'psql must not run for an invalid destination')
})
