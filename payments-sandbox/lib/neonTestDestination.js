const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
const REMOTE_SSL_MODES = new Set(['require', 'verify-full', 'verify-ca'])
const LOCAL_SSL_MODES = new Set(['disable', ...REMOTE_SSL_MODES])
const OVERRIDE_PARAMETERS = new Set([
  'host', 'hostaddr', 'hostname', 'port', 'dbname', 'database', 'db', 'user',
  'password', 'service', 'options', 'ssl', 'sslcert', 'sslkey', 'sslrootcert',
  'sslpassword', 'uselibpqcompat', 'sslnegotiation', 'search_path',
])

export class NeonTestDestinationError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'NeonTestDestinationError'
    this.code = code
  }
}

function fail(code, message) {
  throw new NeonTestDestinationError(code, message)
}

function expectedNeonHostname(value) {
  const host = String(value || '').trim().toLowerCase()
  const labels = host.split('.')
  const validLabel = label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)
  if (!host || host.includes(':') || host.includes('/') || host.includes('@') ||
      host.startsWith('.') || host.endsWith('.') || !host.endsWith('.neon.tech') ||
      host === 'neon.tech' || labels.length < 3 || !labels.every(validLabel)) {
    fail('expected_host_invalid', 'El hostname Neon TEST esperado es inválido')
  }
  return host
}

function databaseFromUrl(url, expectedDatabase) {
  let database
  try {
    database = decodeURIComponent(url.pathname.replace(/^\//, ''))
  } catch {
    fail('database_invalid', 'La base de datos Neon TEST es inválida')
  }
  if (!expectedDatabase || database !== expectedDatabase || url.pathname.includes('//')) {
    fail('database_mismatch', 'La URL no apunta a la base Neon TEST esperada')
  }
  return database
}

/**
 * Validate a PostgreSQL connection string before node-postgres can connect.
 * Remote Neon requires an exact configured hostname and TLS. Loopback/socket
 * access is a separate explicit development exception; it never relaxes the
 * remote hostname or TLS rules.
 *
 * The returned object contains the original connection string for the caller,
 * but no password, username, query credential or other secret is logged here.
 */
export function validateNeonTestDatabaseUrl(raw, {
  expectedHost = process.env.UGO_NEON_TEST_EXPECTED_HOST,
  expectedDatabase = 'neondb',
  allowLocal = process.env.UGO_NEON_TEST_ALLOW_LOCAL === 'true',
} = {}) {
  if (typeof raw !== 'string' || !raw.trim()) {
    fail('missing', 'Falta la URL de Neon TEST')
  }
  // pg and psql receive the environment value themselves. Reject surrounding
  // whitespace and control characters instead of validating a different string.
  if (raw !== raw.trim() || /[\u0000-\u001f\u007f]/.test(raw)) {
    fail('invalid_url', 'La URL de Neon TEST contiene espacios o controles no permitidos')
  }
  let url
  try {
    url = new URL(raw)
  } catch {
    fail('invalid_url', 'La URL de Neon TEST es inválida')
  }
  if (!['postgres:', 'postgresql:'].includes(url.protocol)) {
    fail('protocol_invalid', 'La URL debe usar postgres:// o postgresql://')
  }
  const authority = raw.slice(raw.indexOf('://') + 3).split(/[/?#]/, 1)[0]
  if (authority.includes('\\') || (authority.match(/@/g) || []).length > 1) {
    fail('invalid_url', 'La URL contiene userinfo ambiguo')
  }
  if (url.hash || [...url.searchParams.keys()].some(key => key.toLowerCase() === 'password')) {
    fail('invalid_url', 'La URL de Neon TEST contiene componentes no permitidos')
  }

  const hostname = url.hostname.toLowerCase()
  const queryHost = url.searchParams.get('host')
  const socketLocal = allowLocal && (!hostname || LOOPBACK_HOSTS.has(hostname)) &&
    typeof queryHost === 'string' && queryHost.length > 0 &&
    (queryHost.startsWith('/') || LOOPBACK_HOSTS.has(queryHost.toLowerCase()))
  const local = LOOPBACK_HOSTS.has(hostname) || socketLocal
  if (local && !allowLocal) {
    fail('local_requires_opt_in', 'El acceso local requiere UGO_NEON_TEST_ALLOW_LOCAL=true')
  }

  const queryEntries = [...url.searchParams.entries()]
  const normalizedKeys = queryEntries.map(([key]) => key.toLowerCase())
  for (const [key] of queryEntries) {
    const normalized = key.toLowerCase()
    // A local socket is the sole exception to a host query parameter. Every
    // other connection-parameter override is rejected, including on loopback.
    // Duplicate/case-variant host keys are ambiguous and are always rejected.
    if (OVERRIDE_PARAMETERS.has(normalized)) {
      const oneSocketHost = local && normalized === 'host' && socketLocal &&
        normalizedKeys.filter(value => value === 'host').length === 1
      if (!oneSocketHost) {
        fail('override_invalid', 'La URL contiene parámetros de conexión no autorizados')
      }
    }
  }

  // node-postgres recognizes the lowercase sslmode key. Do not accept a
  // case-variant as a substitute, and never silently choose between duplicates.
  const sslmodeEntries = queryEntries.filter(([key]) => key.toLowerCase() === 'sslmode')
  if (sslmodeEntries.length > 1 ||
      (sslmodeEntries.length === 1 && sslmodeEntries[0][0] !== 'sslmode')) {
    fail('ssl_invalid', 'La URL debe declarar sslmode una sola vez, en minúsculas')
  }
  const sslmode = sslmodeEntries.length === 1 ? sslmodeEntries[0][1].toLowerCase() : null

  const database = databaseFromUrl(url, expectedDatabase)

  if (!local) {
    if (!expectedHost) fail('expected_host_required', 'Falta el hostname Neon TEST esperado')
    const expected = expectedNeonHostname(expectedHost)
    if (hostname !== expected || !hostname.endsWith('.neon.tech') || hostname === 'neon.tech') {
      fail('host_mismatch', 'La URL no coincide con el hostname Neon TEST esperado')
    }
    if (url.port && url.port !== '5432') {
      fail('port_invalid', 'El puerto Neon TEST no autorizado')
    }
    if (!sslmode || !REMOTE_SSL_MODES.has(sslmode)) {
      fail('ssl_required', 'La conexión Neon remota requiere SSL require/verify-full/verify-ca')
    }
  } else {
    if (url.port && url.port !== '5432' && !socketLocal) {
      fail('port_invalid', 'El puerto local Neon TEST no autorizado')
    }
    if (sslmode && !LOCAL_SSL_MODES.has(sslmode)) {
      fail('ssl_invalid', 'sslmode local no válido')
    }
  }

  return Object.freeze({
    connectionString: raw,
    hostname: socketLocal ? null : hostname,
    database,
    sslmode,
    local,
  })
}
