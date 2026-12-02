// Cascada única de la service key de UGO TEST.
//
// Origen del aviso reportado: `api/proxy.js`, `api/whatsapp/send.js` y `src/server/scoutGmail.js`
// leían subconjuntos distintos de variables. Con la variable canónica
// (`UGO_TEST_SUPABASE_SERVICE_ROLE_KEY`) configurada en Vercel, esos módulos respondían 503
// «UGO TEST service key no configurada.» aunque el resto del panel funcionara — y el panel lo
// mostraba al entrar, porque el estado de Gmail se consultaba en cada montaje.
//
// Estas pruebas fijan las tres cosas que hacen que el aviso no vuelva:
//   1. Una sola lista de variables, en un solo módulo, con el mismo orden en todas partes.
//   2. Identidad antes que configuración: un anónimo recibe 401, nunca un aviso de entorno.
//   3. El cliente nunca ve un mensaje que describa la configuración del servidor.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { SERVICE_KEY_ENV_NAMES, resolveServiceKey, serviceKey, serviceKeyMissingError } from '../../src/server/serviceKey.js'

const read = path => readFileSync(path, 'utf8')
const PROXY = read('api/proxy.js')
const WHATSAPP = read('api/whatsapp/send.js')
const SCOUT_GMAIL = read('src/server/scoutGmail.js')
const OPERATIONS = read('api/operations.ts')
const INTEGRATIONS = read('api/admin/integrations-status.ts')
const ADMIN_PANEL = read('src/components/AdminPanel.tsx')

test('la lista canónica es la de la etapa y nadie la reordena', () => {
  assert.deepEqual(SERVICE_KEY_ENV_NAMES, [
    'UGO_TEST_SUPABASE_SERVICE_ROLE_KEY',
    'UGO_TEST_SUPABASE_SERVICE_KEY',
    'SUPABASE_SERVICE_ROLE_KEY',
    'SUPABASE_SERVICE_KEY',
  ])
  for (const file of ['api/proxy.js', 'api/whatsapp/send.js', 'src/server/scoutGmail.js']) {
    const source = read(file)
    assert.match(source, /from ['"].*serviceKey\.js['"]/, `${file} tiene que usar el módulo canónico`)
    // Ninguna cascada privada: ni `process.env.X || process.env.Y` para la service key.
    assert.doesNotMatch(source, /process\.env\.(?:UGO_TEST_)?SUPABASE_SERVICE[^\n]*\|\|/, `${file} declara su propia cascada`)
  }
})

test('la cascada resuelve cualquiera de las cuatro variables, en orden', () => {
  const env = {
    UGO_TEST_SUPABASE_SERVICE_ROLE_KEY: 'a',
    UGO_TEST_SUPABASE_SERVICE_KEY: 'b',
    SUPABASE_SERVICE_ROLE_KEY: 'c',
    SUPABASE_SERVICE_KEY: 'd',
  }
  assert.deepEqual(resolveServiceKey(env), { key: 'a', source: 'UGO_TEST_SUPABASE_SERVICE_ROLE_KEY' })
  assert.deepEqual(resolveServiceKey({ ...env, UGO_TEST_SUPABASE_SERVICE_ROLE_KEY: ' ' }), { key: 'b', source: 'UGO_TEST_SUPABASE_SERVICE_KEY' })
  assert.deepEqual(resolveServiceKey({ SUPABASE_SERVICE_KEY: ' d ' }), { key: 'd', source: 'SUPABASE_SERVICE_KEY' })
  assert.deepEqual(resolveServiceKey({}), { key: '', source: null })
  assert.equal(serviceKey({}), '')
  // El nombre de la variable no es la clave: nunca se confunden.
  assert.notEqual(resolveServiceKey({ UGO_TEST_SUPABASE_SERVICE_ROLE_KEY: 'a' }).source, 'a')
})

test('el error de configuración es genérico y con código estable', () => {
  const error = serviceKeyMissingError()
  assert.equal(error.status, 503)
  assert.equal(error.code, 'SERVICE_KEY_NOT_CONFIGURED')
  assert.doesNotMatch(error.message, /service key|SUPABASE|UGO_TEST/i, 'el mensaje no puede describir la configuración')
})

test('ningún módulo de servidor devuelve el texto de configuración al cliente', () => {
  const files = ['api/proxy.js', 'api/whatsapp/send.js', 'src/server/scoutGmail.js', 'src/server/serviceKey.js']
  for (const file of files) {
    const source = read(file)
    // Se permite la cadena sólo en comentarios; ninguna respuesta puede contenerla.
    const offending = source.split('\n').filter(line => /service key no configurada/i.test(line) && !/^\s*(\/\/|\*|\/\*)/.test(line))
    assert.deepEqual(offending, [], `${file} expone el texto de configuración`)
  }
  assert.match(SCOUT_GMAIL, /serviceKeyMissingError/)
})

test('identidad antes que configuración en el puente create-user', () => {
  const bearer = PROXY.indexOf("if (!token) return res.status(401)")
  const config = PROXY.indexOf('if (!serviceKeyValue)')
  assert.ok(bearer > 0 && config > bearer, 'el 401 tiene que resolverse antes del 503')
  assert.doesNotMatch(PROXY, /status\(503\)\.json\(\{ error: 'UGO TEST/, 'el 503 no puede nombrar variables de entorno')
  assert.match(PROXY, /code: missing\.code/)
})

test('Scout rechaza anónimos sin necesitar la service key', () => {
  const start = SCOUT_GMAIL.indexOf('async function requireAdmin(req){')
  const gate = SCOUT_GMAIL.slice(start, SCOUT_GMAIL.indexOf('\n}', start))
  const token = gate.indexOf("if(!token)throw Object.assign(new Error('Sesión Admin requerida.'),{status:401})")
  const session = gate.indexOf('await sessionUser(token)')
  const service = gate.indexOf('serviceClient()')
  assert.ok(start > 0 && token > 0, 'falta el 401 de sesión dentro de requireAdmin')
  assert.ok(session > token, 'el token se valida con la clave pública antes de tocar el cliente privilegiado')
  assert.ok(service > session, 'la service key se usa después de la identidad')
  // La verificación usa la clave pública, que ya vive en el repositorio por diseño.
  assert.match(SCOUT_GMAIL, /sb_publishable_/)
  assert.match(SCOUT_GMAIL, /auth\/v1\/user/)
})

test('los módulos que ya usaban la lista completa coinciden con la canónica', () => {
  const listFrom = text => [...text.matchAll(/process\.env\.([A-Z0-9_]+)/g)].map(match => match[1])
  const operationsLine = OPERATIONS.split('\n').find(line => line.includes('SUPABASE_SERVICE_ROLE_KEY ='))
  const integrationsLine = INTEGRATIONS.split('\n').find(line => line.includes('SUPABASE_SERVICE_KEY='))
  assert.ok(operationsLine && integrationsLine)
  assert.deepEqual(listFrom(operationsLine), SERVICE_KEY_ENV_NAMES)
  assert.deepEqual(listFrom(integrationsLine), SERVICE_KEY_ENV_NAMES)
})

test('el panel no consulta el estado de Gmail al entrar', () => {
  // La llamada privilegiada sólo se dispara cuando la sección Scout/CRM está montada.
  assert.match(ADMIN_PANEL, /if \(section !== 'scout' && section !== 'crm'\) return/)
  const eager = ADMIN_PANEL.split('\n').filter(line => /useEffect\(\(\) => \{ void loadScoutGmail\(\); \}, \[loadScoutGmail\]\)/.test(line))
  assert.deepEqual(eager, [], 'no puede quedar la carga incondicional en el montaje')
  assert.ok(existsSync('src/server/serviceKey.js'))
})
