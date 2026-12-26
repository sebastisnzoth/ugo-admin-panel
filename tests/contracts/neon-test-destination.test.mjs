import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { validateNeonTestDatabaseUrl } from '../../payments-sandbox/lib/neonTestDestination.js'

const HOST = 'ep-test.eu-central-1.aws.neon.tech'
const valid = 'postgresql://ugo_test:secret-password@ep-test.eu-central-1.aws.neon.tech/neondb?sslmode=require'
const options = { expectedHost: HOST, expectedDatabase: 'neondb' }

test('Neon TEST destination accepts only the exact remote host, database and TLS mode', () => {
  const result = validateNeonTestDatabaseUrl(valid, options)
  assert.equal(result.hostname, HOST)
  assert.equal(result.database, 'neondb')
  assert.equal(result.sslmode, 'require')
  assert.equal(result.local, false)
  for (const sslmode of ['verify-full', 'verify-ca']) {
    assert.equal(validateNeonTestDatabaseUrl(valid.replace('sslmode=require', `sslmode=${sslmode}`), options).sslmode, sslmode)
  }
})

test('Neon TEST destination rejects suffix, userinfo, override and wrong-database tricks', () => {
  const invalid = [
    valid.replace(HOST, `${HOST}.evil.test`),
    valid.replace(HOST, `evil${HOST}`),
    valid.replace(`@${HOST}`, `@evil.test@${HOST}`),
    valid.replace(HOST, 'ep-other.neon.tech'),
    valid.replace('/neondb', '/other'),
    valid.replace('sslmode=require', 'sslmode=disable'),
    valid.replace('sslmode=require', 'sslmode=require&sslmode=disable'),
    valid.replace('sslmode=require', 'sslmode=require&host=evil.test'),
    valid.replace('sslmode=require', 'sslmode=require&HOST=evil.test'),
    valid.replace('sslmode=require', 'sslmode=require&ssl=0'),
    valid.replace('sslmode=require', 'sslmode=require&sslrootcert=%2Ftmp%2Fca'),
    valid.replace('sslmode=require', 'sslmode=require&uselibpqcompat=true'),
    valid.replace('sslmode=require', 'sslmode=require&SSLmode=disable'),
    valid.replace('postgresql:', 'https:'),
    valid + '#fragment',
  ]
  for (const raw of invalid) {
    assert.throws(() => validateNeonTestDatabaseUrl(raw, options), error => error?.code !== undefined)
  }
  assert.throws(() => validateNeonTestDatabaseUrl(valid, { expectedDatabase: 'neondb' }), error => error?.code === 'expected_host_required')
})

test('Neon TEST destination never puts credentials in validation errors', () => {
  assert.throws(
    () => validateNeonTestDatabaseUrl(valid.replace(HOST, 'evil.test'), options),
    error => !String(error.message).includes('secret-password') && !String(error.message).includes(valid)
  )
})

test('every Payments database route validates before its first pg.Client construction', () => {
  for (const name of ['health', 'pix', 'webhook', 'client-checkout', 'provider-checkout']) {
    const source = readFileSync(new URL(`../../payments-sandbox/api/${name}.js`, import.meta.url), 'utf8')
    const validation = source.indexOf('validateNeonTestDatabaseUrl(')
    const construction = source.indexOf('new Client')
    assert.ok(validation >= 0, `${name} must validate its destination`)
    assert.ok(construction >= 0 && validation < construction, `${name} must validate before pg.Client`)
  }
})

test('validator rejects parser differentials, wildcard hosts and duplicate socket hosts', () => {
  for (const raw of [` ${valid}`, `${valid}\n`]) {
    assert.throws(() => validateNeonTestDatabaseUrl(raw, options), error => error?.code === 'invalid_url')
  }
  assert.throws(
    () => validateNeonTestDatabaseUrl(valid, { ...options, expectedHost: '*.neon.tech' }),
    error => error?.code === 'expected_host_invalid'
  )
  for (const raw of [
    'postgresql:///neondb?host=/tmp&host=/tmp&sslmode=disable',
    'postgresql:///neondb?host=/tmp&HOST=/tmp&sslmode=disable',
  ]) {
    assert.throws(
      () => validateNeonTestDatabaseUrl(raw, { ...options, allowLocal: true }),
      error => error?.code === 'override_invalid'
    )
  }
})

test('loopback and socket access require an explicit local exception and cannot override a remote host', () => {
  const local = 'postgresql://ugo_test:secret@127.0.0.1/neondb?sslmode=disable'
  assert.equal(validateNeonTestDatabaseUrl(local, { ...options, allowLocal: true }).local, true)
  assert.throws(() => validateNeonTestDatabaseUrl(local, options), error => error?.code === 'local_requires_opt_in')
  const socket = 'postgresql:///neondb?host=/tmp&sslmode=disable'
  assert.equal(validateNeonTestDatabaseUrl(socket, { ...options, allowLocal: true }).local, true)
  const socketWithUser = 'postgresql://ugo_test:secret@localhost/neondb?host=/tmp&sslmode=disable'
  assert.equal(validateNeonTestDatabaseUrl(socketWithUser, { ...options, allowLocal: true }).local, true)
  assert.throws(
    () => validateNeonTestDatabaseUrl(valid.replace('sslmode=require', 'sslmode=require&host=/tmp'), { ...options, allowLocal: true }),
    error => error?.code === 'override_invalid'
  )
})
