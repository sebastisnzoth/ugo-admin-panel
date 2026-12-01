// El script de actualización del runtime local es la única pieza que corre en la máquina del
// fundador (macOS Catalina). Si sobrescribe los adaptadores locales, rompe el runtime real que
// hoy funciona; y si no respalda, no hay vuelta atrás. Estas comprobaciones son estáticas y
// deterministas: no ejecutan nada sobre ~/.ugo-hive.

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const script = readFileSync('hive/runtime/update-runtime-catalina.sh', 'utf8')

test('sin --apply no escribe nada en el runtime (comprobado ejecutándolo)', () => {
  // Prueba de comportamiento, no de texto: se ejecuta el script contra un runtime falso con
  // HOME aislado y se verifica que el directorio queda exactamente igual.
  const home = mkdtempSync(join(tmpdir(), 'ugo-hive-home-'))
  const runtime = join(home, '.ugo-hive', 'runtime-team')
  mkdirSync(runtime, { recursive: true })
  const adapter = join(runtime, 'team-adapter.mjs')
  writeFileSync(adapter, 'contenido-local-original')
  const before = readdirSync(runtime).sort()

  const result = spawnSync('bash', ['hive/runtime/update-runtime-catalina.sh'], {
    encoding: 'utf8', env: { ...process.env, HOME: home, UGO_HIVE_RUNTIME: runtime },
  })
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /se actualizaría: worker\.mjs/)
  assert.match(result.stdout, /Simulación completa/)
  assert.deepEqual(readdirSync(runtime).sort(), before, 'la simulación no puede crear ni copiar archivos')
  assert.equal(readFileSync(adapter, 'utf8'), 'contenido-local-original')
  assert.equal(existsSync(join(home, '.ugo-hive', 'backups')), false, 'sin --apply no se crea respaldo')
  rmSync(home, { recursive: true, force: true })
})

test('respeta los archivos adaptados del runtime y los declara protegidos', () => {
  for (const file of ['team-adapter.mjs', 'harness-provider.mjs', 'run-harness.sh', 'freellmapi.env']) {
    assert.match(script, new RegExp(file.replace('.', '\\.')))
  }
  // Ningún archivo protegido aparece en la lista de copiado.
  const workerList = script.slice(script.indexOf('WORKER_FILES=('), script.indexOf(')\n', script.indexOf('WORKER_FILES=(')))
  for (const file of ['team-adapter.mjs', 'harness-provider.mjs']) {
    assert.equal(workerList.includes(file), false, `${file} no puede estar en WORKER_FILES`)
  }
})

test('respalda antes de escribir y ofrece rollback', () => {
  assert.match(script, /BACKUP_DIR="\$BACKUP_ROOT\/\$STAMP"/)
  assert.match(script, /trap '.*rollback.*' ERR/)
  assert.match(script, /cp -p "\$RUNTIME_DIR"\/team-adapter\.mjs "\$BACKUP_DIR\/"/)
  assert.ok(script.indexOf('== 2 · respaldo ==') < script.indexOf('== 3 · actualización'))
})

test('no reinstala Harness ni FreeLLMAPI y no toca credenciales', () => {
  assert.equal(/npm (?:install|i) |pip install|brew install|curl -fsSL/.test(script), false)
  assert.equal(/OPENROUTER_API_KEY=|HIVE_TEST_DATABASE_URL=postgres/.test(script), false)
  assert.match(script, /NO reinstala Harness ni FreeLLMAPI/)
})

test('valida sintaxis y pruebas deterministas, sin inferencia', () => {
  assert.match(script, /node --check worker\.mjs/)
  assert.match(script, /node --test tests\/hive\/delegation\.test\.mjs/)
  // La ejecución en vivo queda como instrucción explícita, no automática.
  assert.match(script, /node worker\.mjs --once/)
  assert.equal(/node worker\.mjs --once\s*\n\s*\)/.test(script), false)
})
