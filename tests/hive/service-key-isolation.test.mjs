// La advertencia sobre "service key": ¿puede una clave privilegiada llegar al navegador?
//
// Investigación convertida en pruebas permanentes. Comprueba, sobre el repositorio real:
//   1 · que ninguna clave de servicio se lea desde código que va al bundle;
//   2 · que ningún archivo de cliente importe el código de servidor;
//   3 · que ninguna variable `VITE_*` (las que Vite inyecta en el bundle) sea una clave privada;
//   4 · que ninguna ruta de `api/` devuelva la clave en la respuesta ni la imprima;
//   5 · que no haya un JWT con rol `service_role` commiteado (incluidos los de documentos);
//   6 · que `.env.example` sólo contenga marcadores, no claves.
//
// Es estático y determinista: no usa red ni credenciales. Las claves reales no se leen: los
// tests miran NOMBRES y FORMA, no valores.

import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const SERVICE_PATTERNS = [
  /SERVICE_ROLE/i,
  /SERVICE_KEY/i,
  /service_role/,
  /\bsb_secret_[A-Za-z0-9_-]{10,}/,
]

const walk = (dir, files = []) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) walk(path, files)
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) files.push(path)
  }
  return files
}

const srcFiles = walk('src')
const clientFiles = srcFiles.filter(file => !file.replace(/\\/g, '/').startsWith('src/server/'))
const apiFiles = walk('api')
const read = file => readFileSync(file, 'utf8')

test('hay archivos que revisar (la prueba no pasa por vacío)', () => {
  assert.ok(clientFiles.length > 100, `sólo ${clientFiles.length} archivos de cliente`)
  assert.ok(apiFiles.length > 5, `sólo ${apiFiles.length} rutas de API`)
})

test('ninguna clave de servicio aparece en el código que va al navegador', () => {
  const offenders = []
  for (const file of clientFiles) {
    const body = read(file)
    for (const pattern of SERVICE_PATTERNS) {
      if (pattern.test(body)) offenders.push(`${file} :: ${pattern}`)
    }
  }
  assert.deepEqual(offenders, [], `clave de servicio en código de cliente:\n${offenders.join('\n')}`)
})

test('ningún archivo de cliente importa el código de servidor', () => {
  const offenders = []
  for (const file of clientFiles) {
    const body = read(file)
    if (/from\s+['"][^'"]*\/server\/|require\(['"][^'"]*\/server\//.test(body)) offenders.push(file)
  }
  assert.deepEqual(offenders, [], `import de servidor desde cliente:\n${offenders.join('\n')}`)
})

test('ninguna variable VITE_* es una clave privada (Vite las inyecta en el bundle)', () => {
  const names = new Set()
  for (const file of [...clientFiles, ...apiFiles]) {
    for (const match of read(file).matchAll(/\bVITE_[A-Z0-9_]+/g)) names.add(match[0])
  }
  assert.ok(names.size > 5, 'no se encontraron variables VITE_')
  // Ojo: un flag de producto puede llamarse ...SERVICE_PREVIEW sin ser una clave. Lo que se
  // busca es forma de credencial, no la palabra "service" suelta.
  const suspicious = [...names].filter(name => /SERVICE_(ROLE|KEY)|SECRET|PRIVATE_KEY/i.test(name))
  assert.deepEqual(suspicious, [], `variables VITE_ con pinta de secreto: ${suspicious.join(', ')}`)
  // Claves públicas admitidas, y por qué son públicas:
  //   · VITE_SUPABASE_ANON_KEY        -> diseñada por Supabase para el navegador (RLS manda);
  //   · VITE_UGO_SUPPORT_TURNSTILE_SITE_KEY -> site key de Turnstile: es pública por diseño
  //     (la secret key vive sólo en el servidor).
  const PUBLIC_BY_DESIGN = new Set(['VITE_SUPABASE_ANON_KEY', 'VITE_UGO_SUPPORT_TURNSTILE_SITE_KEY'])
  const unexpected = [...names].filter(name => /KEY/i.test(name) && !PUBLIC_BY_DESIGN.has(name))
  assert.deepEqual(unexpected, [], `clave pública no declarada: ${unexpected.join(', ')}`)
})

test('las rutas de API usan la clave de servicio pero nunca la devuelven ni la imprimen', () => {
  const leaks = []
  for (const file of apiFiles) {
    const body = read(file)
    const lines = body.split('\n')
    lines.forEach((line, index) => {
      const usesKey = /SERVICE_ROLE|SERVICE_KEY/i.test(line)
      if (!usesKey) return
      // Comprobar que la clave EXISTE (`!SERVICE_KEY`) y responder 503 no es una fuga: es la
      // guarda de configuración. Se ignoran esas líneas y se vigila el resto.
      const isConfigurationGuard = /!\s*(?:SUPABASE_)?SERVICE_(?:ROLE_)?KEY/.test(line)
      if (isConfigurationGuard) return
      if (/\.(json|send|end|write)\(/.test(line)) {
        leaks.push(`${file}:${index + 1} (respuesta)`)
      }
      if (/console\.(log|warn|error)\(/.test(line) && /SERVICE_KEY|SERVICE_ROLE/i.test(line)) {
        leaks.push(`${file}:${index + 1} (log)`)
      }
    })
  }
  assert.deepEqual(leaks, [], `la clave de servicio sale de la función:\n${leaks.join('\n')}`)
})

test('no hay ningún JWT con rol service_role commiteado, ni en documentos ni en ejemplos', () => {
  const tracked = execFileSync('git', ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean)
  const offenders = []
  let scanned = 0
  for (const file of tracked) {
    // Sólo texto pequeño: sin binarios, sin node_modules (no está trackeado), sin dist.
    try {
      if (statSync(file).size > 512 * 1024) continue
    } catch { continue }
    if (!/\.(ts|tsx|js|jsx|mjs|cjs|json|md|txt|example|yml|yaml|sql|sh|env)$/i.test(file) && !file.startsWith('.env')) continue
    let body
    try { body = readFileSync(file, 'utf8') } catch { continue }
    scanned += 1
    for (const match of body.matchAll(/eyJ[A-Za-z0-9_-]{5,}\.([A-Za-z0-9_-]{5,})\.[A-Za-z0-9_-]{5,}/g)) {
      try {
        const payload = JSON.parse(Buffer.from(match[1], 'base64url').toString('utf8'))
        if (payload?.role === 'service_role') offenders.push(`${file} (role=service_role)`)
      } catch { /* un JWT truncado de documentación no es una clave */ }
    }
  }
  assert.ok(scanned > 500, `sólo ${scanned} archivos escaneados`)
  assert.deepEqual(offenders, [], `claves de servicio commiteadas:\n${offenders.join('\n')}`)
})

test('.env.example sólo tiene marcadores, no claves', () => {
  const body = read('.env.example')
  for (const line of body.split('\n')) {
    if (!line || line.startsWith('#') || !line.includes('=')) continue
    const value = line.slice(line.indexOf('=') + 1).trim()
    // Una URL pública de TEST no es un secreto (el ref del proyecto viaja en el bundle);
    // una clave sí. Se rechazan sólo las formas de credencial.
    assert.doesNotMatch(value, /^(?:eyJ[A-Za-z0-9_-]{10,}|sk-[A-Za-z0-9]{10,}|sb_secret_)/,
      `posible clave real en .env.example: ${line.split('=')[0]}`)
  }
})

test('el aislamiento de TEST se mantiene: sin service_role en el cliente, sin permisos nuevos', () => {
  // El frontend sólo habla con la consola de Hive por su URL pública; la autorización va por
  // bearer del usuario y la consola usa roles de base con permisos mínimos (probado en
  // console-api-db). Acá se fija que no haya atajos privilegiados en el cliente.
  const client = clientFiles.map(read).join('\n')
  assert.doesNotMatch(client, /createClient\([^)]*SERVICE/i)
  assert.doesNotMatch(client, /SUPABASE_SERVICE|service_role/i)
  // Nada de administración de cuentas ni de saltos de autorización desde el navegador.
  assert.doesNotMatch(client, /auth\.admin\.|admin\.createUser\(/i)
  // Y el despacho de planes sigue retenido: el cliente puede LEER el interruptor para mostrarlo,
  // pero nunca escribirlo. Se vigila la escritura, no la lectura.
  const hiveConsole = read('src/mvp/hiveConsoleApi.ts')
  assert.doesNotMatch(hiveConsole, /plan_execution_authorized\s*[:=]\s*true/i)
  assert.doesNotMatch(hiveConsole, /emergency_stop\s*[:=]\s*false/i)
  assert.doesNotMatch(hiveConsole, /update\s+.*settings|insert\s+into\s+.*settings/i)
})
