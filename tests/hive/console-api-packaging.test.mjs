// Empaquetado y arranque del servicio Hive (`hive/console-api`).
//
// El 2026-12-01 Render murió con `ERR_MODULE_NOT_FOUND`: `snapshot.mjs` importaba
// `../worker/company-charter.mjs` y el Dockerfile no lo copiaba. El código estaba probado, la
// imagen no: nadie comparaba la lista de COPY con el cierre de imports real.
//
// Esta prueba cierra ese hueco por los dos lados:
//   1. estática — materializa el árbol de la imagen desde el Dockerfile y exige que cada módulo
//      del cierre de imports esté dentro. Incluye un mutante que quita `company-charter.mjs`
//      para demostrar que la prueba detecta el fallo real (no pasa por vacuidad);
//   2. dinámica — arranca el servidor DESDE el árbol de la imagen (mismo CMD), contra PostgreSQL
//      real y con el rol de sólo lectura, y comprueba `/healthz` (versión, capacidades, holds) y
//      el rechazo de anónimos en `/api/hive/snapshot` y `/api/hive/me`.
//
// Sin docker en el entorno de trabajo: se verifica la lista de empaquetado y el arranque del
// árbol resultante, no el motor de contenedores. Así se declara en el informe.

import test, { after, before } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { missingFromStage, entryPoint, stageImage } from '../../scripts/hive/dockerfile-stage.mjs'
import { postgresAvailable, startPostgres } from '../../scripts/hive/pg-harness.mjs'

const DOCKERFILE = 'hive/console-api/Dockerfile'
const ROOT = process.cwd()
const ENTRY = entryPoint(DOCKERFILE)

let postgres = null
let stageDir = null
let stagedPaths = []

before(async () => {
  stageDir = mkdtempSync(join(tmpdir(), 'ugo-hive-image-'))
  stagedPaths = stageImage({ dockerfile: DOCKERFILE, root: ROOT, dest: stageDir })
  if (postgresAvailable()) {
    postgres = await startPostgres()
    const fixture = postgres.psqlFile('tests/hive/fixtures/boot_reader.sql')
    if (!fixture.ok) throw new Error(`BOOT_FIXTURE_FAILED: ${fixture.stderr}`)
  }
})

after(async () => {
  if (postgres) await postgres.stop()
  if (stageDir) rmSync(stageDir, { recursive: true, force: true })
})

test('el punto de entrada del contenedor está declarado y existe', () => {
  assert.equal(ENTRY, 'hive/console-api/server.mjs')
  assert.ok(stagedPaths.includes(ENTRY), 'el CMD del Dockerfile no llega a la imagen')
})

test('la imagen contiene el cierre de imports del servidor', () => {
  const report = missingFromStage({ entry: ENTRY, root: ROOT, stagedPaths })
  assert.deepEqual(report.broken, [], `imports relativos rotos: ${JSON.stringify(report.broken)}`)
  assert.deepEqual(report.missing, [], `módulos que no llegan al contenedor: ${report.missing.join(', ')}`)
  // El caso concreto que tumbó Render: la carta de la empresa y sus titulares.
  assert.ok(stagedPaths.includes('hive/worker/company-charter.mjs'), 'company-charter.mjs no se copia')
  assert.ok(report.closure >= 8, `el cierre de imports parece incompleto (${report.closure})`)
})

test('la prueba detecta el fallo real si el Dockerfile pierde company-charter.mjs', () => {
  // Mutante: el Dockerfile tal como estaba cuando Render falló.
  const mutantDockerfile = join(stageDir, 'Dockerfile.mutant')
  writeFileSync(mutantDockerfile, readFileSync(DOCKERFILE, 'utf8')
    .replace(/^COPY --chown=hive:hive hive\/worker\/company-charter\.mjs .*\n/m, ''))
  const mutantStage = join(stageDir, 'mutant')
  const mutantPaths = stageImage({ dockerfile: mutantDockerfile, root: ROOT, dest: mutantStage })
  const report = missingFromStage({ entry: ENTRY, root: ROOT, stagedPaths: mutantPaths })
  assert.deepEqual(report.missing, ['hive/worker/company-charter.mjs'])
})

test('el servidor arranca desde el árbol de la imagen y responde /healthz', { skip: postgresAvailable() ? false : 'PostgreSQL real no disponible', timeout: 120000 }, async () => {
  const port = await freePort()
  const url = `postgresql://hive_console_ro:${encodeURIComponent('boot-local-harness-0123456789abcdef')}@127.0.0.1:${postgres.port}/hive?sslmode=disable`
  const child = spawn(process.execPath, [ENTRY], {
    cwd: stageDir,
    env: {
      ...process.env,
      PATH: `${postgres.bin}:${process.env.PATH || ''}`,
      NODE_ENV: 'production',
      HOST: '127.0.0.1',
      PORT: String(port),
      HIVE_READER_DATABASE_URL: url,
      HIVE_CONSOLE_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
      // Clave pública de prueba: no es un secreto y el arranque no la usa para nada privilegiado.
      HIVE_CONSOLE_SUPABASE_ANON_KEY: 'sb_publishable_arranque_local_ugo',
      HIVE_CONSOLE_AUTH_MODE: 'user',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const logs = []
  child.stdout.on('data', chunk => logs.push(String(chunk)))
  child.stderr.on('data', chunk => logs.push(String(chunk)))
  const exited = new Promise(resolveExit => child.on('exit', code => resolveExit(code)))

  try {
    const health = await waitFor(`http://127.0.0.1:${port}/healthz`, 30000)
    assert.equal(health.status, 200, `arranque fallido: ${logs.join('')}`)
    assert.equal(health.body.service, 'ugo-hive-console-api')
    assert.equal(health.body.environment, 'TEST')
    assert.equal(health.body.code_version, 'stage15-console-v2')
    assert.ok(health.body.capabilities.includes('snapshot'))
    assert.ok(health.body.capabilities.includes('identity'), 'la capacidad de identidad tiene que anunciarse')
    assert.ok(health.body.deployment_holds.includes('plan_dispatch'), 'el despacho sigue retenido')

    // Anónimos rechazados antes de tocar la base o la configuración.
    for (const path of ['/api/hive/snapshot', '/api/hive/me']) {
      const response = await fetch(`http://127.0.0.1:${port}${path}`)
      assert.equal(response.status, 401, `${path} debe responder 401 sin sesión`)
      const body = await response.json()
      assert.equal(body.code, 'AUTH_REQUIRED')
      assert.doesNotMatch(JSON.stringify(body), /service_role|SUPABASE_SERVICE|eyJhbGciOi/)
    }
  } finally {
    child.kill('SIGTERM')
    await Promise.race([exited, new Promise(done => setTimeout(done, 5000))])
    if (child.exitCode === null) child.kill('SIGKILL')
  }
})

test('el servidor se niega a arrancar si el rol de lectura puede escribir', { skip: postgresAvailable() ? false : 'PostgreSQL real no disponible', timeout: 120000 }, async () => {
  // Guarda de arranque: con una URL de superusuario el proceso debe salir con código 3 y
  // declarar el motivo, nunca quedarse sirviendo. Se usa el árbol de la imagen, igual que arriba.
  const port = await freePort()
  const child = spawn(process.execPath, [ENTRY], {
    cwd: stageDir,
    env: {
      ...process.env,
      PATH: `${postgres.bin}:${process.env.PATH || ''}`,
      HOST: '127.0.0.1',
      PORT: String(port),
      HIVE_READER_DATABASE_URL: `postgresql://postgres@127.0.0.1:${postgres.port}/hive?sslmode=disable`,
      HIVE_CONSOLE_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
      HIVE_CONSOLE_SUPABASE_ANON_KEY: 'sb_publishable_arranque_local_ugo',
      HIVE_CONSOLE_AUTH_MODE: 'user',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const logs = []
  child.stdout.on('data', chunk => logs.push(String(chunk)))
  child.stderr.on('data', chunk => logs.push(String(chunk)))
  const code = await new Promise(resolveExit => child.on('exit', resolveExit))
  assert.equal(code, 3, `se esperaba el rechazo REFUSED (3), salió ${code}: ${logs.join('')}`)
  assert.match(logs.join(''), /READER_NOT_READ_ONLY/)
})

async function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer()
    server.unref()
    server.on('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address()
      server.close(() => resolvePort(port))
    })
  })
}

async function waitFor(url, timeoutMs) {
  const deadline = Date.now() + timeoutMs
  let lastError = 'sin respuesta'
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url)
      const body = await response.json().catch(() => ({}))
      if (response.ok) return { status: response.status, body }
      lastError = `HTTP ${response.status}`
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error)
    }
    await new Promise(done => setTimeout(done, 250))
  }
  throw new Error(`/healthz no respondió en ${timeoutMs} ms (${lastError})`)
}

// La raíz del repositorio se usa en varios sitios; se deja explícita para que la ruta de la
// imagen sea inequívoca si la prueba se mueve de carpeta.
assert.equal(resolve(ROOT), process.cwd())
