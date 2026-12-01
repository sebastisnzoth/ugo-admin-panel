// Los workflows de GitHub no se pueden quedar rotos en silencio.
//
// Dos defectos reales hacían que CADA push mostrara rojo sin ejecutar un solo paso:
//   · hive-worker-test.yml: un `run:` sin comillas con «: » dentro → "mapping values are
//     not allowed here" y el archivo entero se descartaba;
//   · provider-evidence-runtime.yml: dos claves `if:` en el mismo job → GitHub rechaza el
//     archivo (el run fallaba en 0 s, sin logs).
// Un rojo permanente es peor que no tener CI: oculta los fallos de verdad. Estas
// comprobaciones son estáticas y deterministas, sin red y sin dependencias nuevas.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const DIR = '.github/workflows'
const files = readdirSync(DIR).filter(name => name.endsWith('.yml') || name.endsWith('.yaml')).sort()

/** Claves de un mismo nivel: `clave:` al inicio de una línea (incluye elementos de lista `- clave:`). */
const keyOf = line => {
  const match = line.match(/^(\s*)(?:- )?([A-Za-z0-9_][A-Za-z0-9_.-]*):(?:\s|$)/)
  return match ? { indent: match[1].length, key: match[2] } : null
}

const isBlockScalar = value => /^[|>]/.test(value.trim())
const isQuotedOrFlow = value => /^['"[{*&!]/.test(value.trim()) || value.trim().startsWith('${{')

/**
 * Recorre sólo las líneas que YAML interpreta como estructura. El contenido de un bloque
 * literal (`run: |`, `run: >`) es texto para YAML — ahí viven scripts enteros con llaves y
 * comas — y analizarlo produciría duplicados que no existen.
 */
function* structureLines(source) {
  let blockIndent = null
  const lines = source.split('\n')
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    const indent = line.length - line.trimStart().length
    if (blockIndent !== null) {
      if (!line.trim() || indent > blockIndent) continue
      blockIndent = null
    }
    const entry = line.match(/^(\s*)(?:- )?[A-Za-z0-9_][A-Za-z0-9_.-]*:\s+(.*)$/)
    if (entry && /^[|>]/.test(entry[2].trim())) {
      blockIndent = entry[1].length
      yield { line, index, indent }
      continue
    }
    yield { line, index, indent }
  }
}

/** Un escalar sin comillas no puede contener «: » (rompe el parser de YAML). */
export function findUnsafeScalars(source) {
  const problems = []
  for (const { line, index } of structureLines(source)) {
    const entry = line.match(/^(\s*)(?:- )?[A-Za-z0-9_][A-Za-z0-9_.-]*:\s+(.*)$/)
    if (!entry) continue
    const value = entry[2]
    if (isBlockScalar(value)) continue
    if (isQuotedOrFlow(value)) continue
    if (value.includes(': ')) problems.push({ line: index + 1, text: line.trim() })
  }
  return problems
}

/** Dos claves iguales con la misma sangría en la misma asignación es un duplicado. */
export function findDuplicateKeys(source) {
  const problems = []
  const seen = new Map() // indent → Set(keys)
  for (const { line, index, indent } of structureLines(source)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    const entry = keyOf(line)
    if (!entry || entry.key === '-') continue
    // Cada elemento de una lista (`- name: …`) abre una asignación NUEVA: sus claves no
    // colisionan con las del elemento anterior. Sin esto, dos pasos se leerían como duplicado.
    if (/^\s*- /.test(line)) seen.delete(entry.indent)
    // Al salir de un bloque, sus claves dejan de estar vigentes.
    for (const level of [...seen.keys()]) if (level > entry.indent) seen.delete(level)
    const bucket = seen.get(entry.indent) ?? new Set()
    seen.set(entry.indent, bucket)
    if (bucket.has(entry.key)) problems.push({ line: index + 1, key: entry.key, indent: entry.indent })
    bucket.add(entry.key)
  }
  return problems
}

test('todos los workflows existen y son texto plano sin tabulaciones', () => {
  assert.ok(files.length > 100, `se esperaban los workflows del repositorio, hay ${files.length}`)
  for (const file of files) {
    const raw = readFileSync(join(DIR, file), 'utf8')
    assert.equal(raw.includes('\t'), false, `${file} usa tabulaciones: YAML no las admite para indentar`)
  }
})

test('ningún escalar de workflow lleva «: » sin comillas', () => {
  const problems = files.flatMap(file =>
    findUnsafeScalars(readFileSync(join(DIR, file), 'utf8')).map(p => `${file}:${p.line} → ${p.text}`))
  assert.deepEqual(problems, [], problems.join('\n'))
})

test('ningún job declara dos veces la misma clave', () => {
  const problems = files.flatMap(file =>
    findDuplicateKeys(readFileSync(join(DIR, file), 'utf8')).map(p => `${file}:${p.line} → ${p.key}`))
  assert.deepEqual(problems, [], problems.join('\n'))
})

test('las comprobaciones detectan de verdad los dos defectos encontrados', () => {
  // Reproducciones mínimas de lo que rompió CI: deben ser detectadas, no toleradas.
  assert.equal(findUnsafeScalars('      - run: echo "Sin credenciales: la URL"\n').length, 1)
  assert.equal(findDuplicateKeys('    if: ${{ a }}\n    if: ${{ b }}\n').length, 1)
  // Y no deben dar falsos positivos con lo que sí es válido.
  assert.deepEqual(findUnsafeScalars('    run: echo "sin dos puntos"\n    name: \'a: b\'\n'), [])
  assert.deepEqual(findDuplicateKeys('    if: ${{ a }}\n    runs-on: ubuntu-latest\n'), [])
})

test('la puerta real de CI corre también en las ramas de trabajo', () => {
  const ci = readFileSync(join(DIR, 'core-ci.yml'), 'utf8')
  // Sin este patrón, tests/build/audit sólo se ejecutaban en main y en fix/feat/perf/security:
  // las ramas de trabajo quedaban sin verificación remota.
  assert.match(ci, /- 'arena\/\*\*'/)
  assert.match(ci, /npm audit --audit-level=high/)
})
