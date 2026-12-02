// Paridad de los tres idiomas de la consola (pt-BR, es, en).
//
// La consola declara su copy en tres sitios (`hivePlanCopy.ts`, `companyCopy.ts` y el bloque
// `translations` de `HiveConsole.tsx`). Añadir una clave en un idioma y olvidarla en otro deja
// `undefined` en pantalla — y eso no lo detecta el compilador, porque son objetos indexados.
// Esta prueba compara las claves de cada bloque: los tres tienen que ser idénticos y no vacíos.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(path, 'utf8')

/** Claves de primer nivel de un bloque `const pt: Tipo = { ... }` (indentación de dos espacios). */
function topLevelKeys(source, declaration) {
  const start = source.indexOf(declaration)
  assert.ok(start > 0, `no se encontró ${declaration}`)
  const open = source.indexOf('{', start)
  let depth = 0
  let end = open
  for (let index = open; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    else if (source[index] === '}') {
      depth -= 1
      if (depth === 0) { end = index; break }
    }
  }
  const body = source.slice(open + 1, end)
  const keys = new Set()
  for (const line of body.split('\n')) {
    const match = line.match(/^ {2}([A-Za-z][A-Za-z0-9_]*)\s*:/)
    if (match) keys.add(match[1])
  }
  return keys
}

const compare = (label, blocks) => {
  const [first, ...rest] = blocks
  assert.ok(first.keys.size > 10, `${label}: el bloque base parece vacío (${first.keys.size})`)
  for (const block of rest) {
    const missing = [...first.keys].filter(key => !block.keys.has(key))
    const extra = [...block.keys].filter(key => !first.keys.has(key))
    assert.deepEqual(missing, [], `${label}: faltan en ${block.locale} → ${missing.join(', ')}`)
    assert.deepEqual(extra, [], `${label}: sobran en ${block.locale} → ${extra.join(', ')}`)
  }
  return first.keys.size
}

test('el copy del plan y de la empresa tiene las mismas claves en pt-BR, es y en', () => {
  for (const [file, type] of [['src/mvp/hivePlanCopy.ts', 'PlanCopy'], ['src/mvp/companyCopy.ts', 'CompanyCopy']]) {
    const source = read(file)
    const blocks = [
      ['pt-BR', `const pt: ${type}`],
      ['es', `const es: ${type}`],
      ['en', `const en: ${type}`],
    ].map(([locale, declaration]) => ({ locale, keys: topLevelKeys(source, declaration) }))
    const size = compare(file, blocks)
    assert.ok(size >= 30, `${file}: se esperaban al menos 30 claves, hay ${size}`)
  }
})

test('el copy interno de la consola también está completo en los tres idiomas', () => {
  const source = read('src/mvp/HiveConsole.tsx')
  const blocks = ['pt-BR', 'es', 'en'].map(locale => {
    const start = source.indexOf(`'${locale}':{`)
    assert.ok(start > 0, `no se encontró el bloque ${locale} en HiveConsole.tsx`)
    return { locale, start }
  }).sort((left, right) => left.start - right.start)
  const keys = blocks.map(({ locale, start }, index) => {
    const end = index + 1 < blocks.length ? blocks[index + 1].start : source.indexOf('\n}', start)
    const body = source.slice(start, end)
    const set = new Set()
    for (const match of body.matchAll(/([A-Za-z][A-Za-z0-9_]*):'/g)) set.add(match[1])
    return { locale, keys: set }
  })
  const size = compare('HiveConsole.tsx', keys)
  assert.ok(size >= 25, `se esperaban al menos 25 claves por idioma, hay ${size}`)
})
