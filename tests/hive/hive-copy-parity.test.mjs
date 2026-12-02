// pt-BR, es y en tienen que decir exactamente lo mismo.
//
// Los textos de la consola viven en tres objetos (pt / es / en) y se publican en un mapa por
// idioma. Si a una traducción le falta una clave, la interfaz muestra `undefined` justo en la
// pantalla donde se decide algo — el peor lugar. Esta prueba compara las tres estructuras
// clave por clave, comprueba que ningún texto esté vacío y que los avisos nuevos de la Etapa 9
// (identidad del especialista, evidencia de transporte, historial) existan en los tres idiomas.
//
// No ejecuta la app: extrae los literales del código fuente y los compara.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const FILES = {
  chat: 'src/mvp/hiveChatCopy.ts',
  plan: 'src/mvp/hivePlanCopy.ts',
  company: 'src/mvp/companyCopy.ts',
}

/** Extrae `const <name> ... = { ... }` con llaves balanceadas y lo evalúa como literal JS. */
function literal(source, name) {
  const start = source.search(new RegExp(`const\\s+${name}\\b[^=]*=`))
  assert.notEqual(start, -1, `no se encontró const ${name}`)
  const open = source.indexOf('{', start)
  let depth = 0
  let end = -1
  let quote = null
  for (let index = open; index < source.length; index += 1) {
    const char = source[index]
    if (quote) {
      if (char === '\\') { index += 1; continue }
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'" || char === '`') { quote = char; continue }
    if (char === '{') depth += 1
    else if (char === '}') {
      depth -= 1
      if (depth === 0) { end = index + 1; break }
    }
  }
  assert.ok(end > open, `literal ${name} sin cierre`)
  const body = source.slice(open, end)
  return new Function(`return (${body})`)()
}

const paths = (value, prefix = '') => {
  if (value === null || typeof value !== 'object') return [prefix]
  const keys = Object.keys(value)
  if (!keys.length) return [prefix]
  return keys.flatMap(key => paths(value[key], prefix ? `${prefix}.${key}` : key))
}

const flatten = (value, prefix = '', out = {}) => {
  if (value === null || typeof value !== 'object') { out[prefix] = value; return out }
  for (const key of Object.keys(value)) flatten(value[key], prefix ? `${prefix}.${key}` : key, out)
  return out
}

for (const [label, file] of Object.entries(FILES)) {
  const source = readFileSync(file, 'utf8')

  test(`${label}: pt, es y en tienen las mismas claves`, () => {
    const pt = flatten(literal(source, 'pt'))
    const es = flatten(literal(source, 'es'))
    const en = flatten(literal(source, 'en'))
    assert.ok(Object.keys(pt).length >= 30, `sólo ${Object.keys(pt).length} claves en pt`)
    for (const [language, copy] of [['es', es], ['en', en]]) {
      const missing = Object.keys(pt).filter(key => !(key in copy))
      const extra = Object.keys(copy).filter(key => !(key in pt))
      assert.deepEqual(missing, [], `${language} sin claves: ${missing.join(', ')}`)
      assert.deepEqual(extra, [], `${language} con claves de más: ${extra.join(', ')}`)
    }
  })

  test(`${label}: ningún texto queda vacío ni es un marcador`, () => {
    const bodies = { pt: flatten(literal(source, 'pt')), es: flatten(literal(source, 'es')), en: flatten(literal(source, 'en')) }
    const problems = []
    for (const [language, copy] of Object.entries(bodies)) {
      for (const [key, value] of Object.entries(copy)) {
        if (typeof value !== 'string') continue
        if (!value.trim()) problems.push(`${language}.${key} vacío`)
        if (/TODO|FIXME|undefined|__MISSING__/i.test(value)) problems.push(`${language}.${key} = ${value}`)
      }
    }
    assert.deepEqual(problems, [], problems.join('\n'))
  })

  test(`${label}: el mapa publicado usa esos mismos tres objetos`, () => {
    const exported = source.match(/export const [A-Z_]+[^=]*=\s*\{[^}]*\}/)
    assert.ok(exported, 'no se encontró el mapa exportado')
    for (const name of ['pt', 'es', 'en']) assert.ok(new RegExp(`\\b${name}\\b`).test(exported[0]), `el mapa no usa ${name}`)
    assert.match(exported[0], /'pt-BR'/)
  })
}

test('la Etapa 9 se explica en los tres idiomas (identidad, transporte, historial)', () => {
  const chat = flatten(literal(readFileSync(FILES.chat, 'utf8'), 'pt'))
  for (const key of ['delegationVerified', 'specialistIdentityPending', 'executionEvidence', 'transportCompleted', 'showHistory', 'hideHistory', 'contextSources', 'contextVersion']) {
    assert.ok(key in chat, `falta la clave ${key} en el copy de chat`)
  }
  const plan = flatten(literal(readFileSync(FILES.plan, 'utf8'), 'pt'))
  // La planificación también debe nombrar la identidad y la calidad funcional pendiente.
  const planKeys = Object.keys(plan).join(' ')
  assert.match(planKeys, /identity|identidad|identidade/i)
})
