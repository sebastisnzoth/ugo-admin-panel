// Aislamiento de la navegación de Hive.
//
// El aviso «Servicio temporalmente no disponible.» aparecía al entrar al panel porque `AdminPhase2`
// pedía `/api/scout/gmail` en CADA montaje (lectura de estado de Gmail) y ese endpoint necesita la
// service key, que el proyecto Vercel TEST no tiene. La consola de Hive no usa nada de eso: sólo
// habla con su endpoint de Render. Esta prueba fija las tres invariantes:
//
//   1. la consola de Hive habla ÚNICAMENTE con el endpoint de Hive (ningún endpoint privilegiado),
//   2. las lecturas de estado privilegiadas se hacen en su pantalla, no al abrir el panel,
//   3. un fallo de lectura de estado no pinta un aviso global: el error honesto aparece al actuar.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(path, 'utf8')
const HIVE_CONSOLE = read('src/mvp/HiveConsole.tsx')
const HIVE_API = read('src/mvp/hiveConsoleApi.ts')
const ADMIN_PHASE2 = read('src/mvp/AdminPhase2.tsx')
const ADMIN_PANEL = read('src/components/AdminPanel.tsx')

const PRIVILEGED = ['/api/scout/', '/api/proxy', '/api/admin/', '/api/whatsapp/', '/api/admin/create-user']

test('la consola de Hive no llama a ningún endpoint privilegiado', () => {
  for (const file of [HIVE_CONSOLE, HIVE_API]) {
    for (const endpoint of PRIVILEGED) {
      assert.ok(!file.includes(endpoint), `la consola referencia ${endpoint}`)
    }
  }
  // Sólo el endpoint de la consola (Render TEST), y sin credenciales embebidas.
  assert.match(HIVE_API, /VITE_HIVE_CONSOLE_API/)
  assert.doesNotMatch(HIVE_API, /SERVICE_KEY|service_role|sb_secret/)
})

test('el estado de Gmail se lee en Scout y no al abrir el panel', () => {
  assert.match(ADMIN_PHASE2, /if\(adminRole&&section==='operations'&&operationView==='scout'\)void loadGmail\(\)/)
  assert.doesNotMatch(ADMIN_PHASE2, /useEffect\(\(\)=>\{if\(adminRole\)void loadGmail\(\)\}/)
  // El panel legacy hace lo mismo con su propia pantalla.
  assert.match(ADMIN_PANEL, /if \(section !== 'scout' && section !== 'crm'\) return/)
})

test('un fallo de lectura de estado no se convierte en aviso global', () => {
  // La lectura sale sin pintar mensaje; la acción (conectar) sí informa su error.
  const load = ADMIN_PHASE2.slice(ADMIN_PHASE2.indexOf('const loadGmail=useCallback'), ADMIN_PHASE2.indexOf('const gmailAction='))
  assert.match(load, /if\(!r\.ok\)return;/)
  assert.doesNotMatch(load, /setGmailMessage\(error/)
  // Y el error legítimo sigue existiendo donde se actúa.
  assert.match(ADMIN_PHASE2, /const connectGmail=useCallback/)
  assert.match(ADMIN_PHASE2, /setGmailMessage\(/)
})

test('las cuatro pestañas y los tres idiomas siguen en la consola', () => {
  for (const tab of ['overview', 'chat', 'departments', 'company']) {
    assert.match(HIVE_CONSOLE, new RegExp(`tab==='${tab}'`), `falta la pestaña ${tab}`)
  }
  for (const locale of ['pt-BR', 'es', 'en']) {
    assert.ok(HIVE_CONSOLE.includes(`'${locale}':`) || HIVE_CONSOLE.includes(` ${locale}:`), `falta el idioma ${locale}`)
  }
})
