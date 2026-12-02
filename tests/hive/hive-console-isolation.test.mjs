// Aislamiento visual de la consola: la cascada REAL, no los colores declarados.
//
// El defecto reportado («el título UGO Hive está casi invisible», «textos claros sobre fondos
// blancos») no estaba en el CSS de Hive: estaba en reglas del tema global del panel que ganaban
// por especificidad y `!important` sobre los elementos de la consola. Por eso la prueba no lee
// los colores de `hive-console.css`: resuelve la cascada contra TODAS las hojas que carga la ruta
// de Super Admin y calcula el contraste del color que efectivamente gana.
//
// Tres cosas quedan fijadas:
//   1. La consola cumple AA en los tres escenarios que importan (tema claro, tema oscuro, móvil).
//   2. La prueba detecta el defecto: si se quita el bloque de aislamiento, el título vuelve a
//      caer por debajo de AA. Una prueba que no falla con el defecto no prueba nada.
//   3. Toda superficie de Hive (`section`/`article`) está blindada en el bloque de aislamiento,
//      porque el tema global pinta `section` y `article` de blanco con `!important`.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit, parseRules, sourceFiles } from '../../scripts/hive/hive-cascade-audit.mjs'

const CSS = readFileSync('src/mvp/hive-console.css', 'utf8')
const TSX = readFileSync('src/mvp/HiveConsole.tsx', 'utf8')
const ISLAND = 'ISLA VISUAL DE HIVE'

const rulesFrom = files => parseRules(files.map(file => readFileSync(file, 'utf8')).join('\n'))
const FILES = sourceFiles()
const RULES = rulesFrom(FILES)

const summarize = results => results.filter(row => row.error || !row.ok).map(row => `${row.label}: ${row.error ?? row.ratio + ':1'}`)

test('la consola cumple WCAG AA en tema claro, tema oscuro y móvil', () => {
  for (const [label, options] of [
    ['tema claro 1280px', { theme: 'light', width: 1280 }],
    ['tema oscuro 1280px', { theme: 'dark', width: 1280 }],
    ['tema claro 390px', { theme: 'light', width: 390 }],
  ]) {
    const failures = summarize(audit(RULES, options))
    assert.deepEqual(failures, [], `${label}: ${failures.join(' · ')}`)
  }
})

test('el título se lee de verdad y no por herencia', () => {
  const title = audit(RULES).find(row => row.selector === '.ugo-hive-header h1')
  assert.ok(title, 'la auditoría tiene que auditar el título')
  assert.ok(title.ratio >= 4.5, `contraste del título ${title.ratio}:1`)
  assert.match(String(title.textSource), /ugo-hive/, `el color del título no puede venir de fuera de Hive: ${title.textSource}`)
})

test('la prueba detecta el defecto si se quita el aislamiento', () => {
  // Mutante: la hoja de Hive sin su bloque de aislamiento (lo que se desplegó antes del arreglo).
  const cut = CSS.indexOf(ISLAND)
  assert.ok(cut > 0, 'falta el bloque de aislamiento en hive-console.css')
  const mutant = CSS.slice(0, cut)
  const files = FILES.map(file => file.endsWith('hive-console.css') ? null : file).filter(Boolean)
  const mutantRules = parseRules(files.map(file => readFileSync(file, 'utf8')).join('\n') + '\n' + mutant)
  const title = audit(mutantRules).find(row => row.selector === '.ugo-hive-header h1')
  assert.ok(title.ratio < 4.5, `sin aislamiento el título debería fallar, y dio ${title.ratio}:1`)
  assert.match(String(title.textSource), /ugo-admin2/, 'el culpable tiene que ser una regla del panel, no de Hive')
})

test('el aislamiento cubre cada superficie que el tema global pinta', () => {
  const island = CSS.slice(CSS.indexOf(ISLAND))
  // Clases que en la consola son `<section>` o `<article>`: el tema global les aplica fondo blanco.
  const surfaces = [
    'ugo-hive-panel', 'ugo-hive-plan', 'ugo-hive-chat-empty', 'ugo-hive-agents',
    'ugo-hive-order', 'ugo-hive-plan-card', 'ugo-hive-activation-grid',
    'ugo-hive-company-grid', 'ugo-hive-reassessment', 'ugo-hive-order-response',
    'ugo-hive-transport-evidence', 'ugo-hive-company-missions',
    'ugo-hive-identity', 'ugo-hive-cards',
  ]
  for (const surface of surfaces) {
    assert.ok(island.includes(`.${surface}`), `el aislamiento no cubre .${surface}`)
    const used = TSX.includes(surface) || (surface === 'ugo-hive-markdown' && TSX.includes('HiveMarkdown')) ||
      (surface === 'ugo-hive-cards' && TSX.includes('ugo-hive-card'))
    assert.ok(used, `la clase .${surface} ya no se usa en la consola`)
  }
  // El contenedor y las cabeceras se declaran con `!important`: es lo que vence al tema global.
  assert.match(CSS, /\.ugo-hive\.ugo-hive\{[^}]*background:#0f192a!important/)
  assert.match(CSS, /\.ugo-hive\.ugo-hive h1,[^{]*\{[^}]*color:#f2f6ff!important/)
  assert.match(CSS, /\.ugo-hive\.ugo-hive \.ugo-hive-header h1\{color:#f7faff!important\}/)
})

test('la distribución aguanta 390 px sin apilar pestañas ni desbordar tarjetas', () => {
  // Geometría, no color: la cabecera no empuja, las pestañas ruedan en horizontal, las tarjetas
  // caen a una columna y nada declara un ancho fijo mayor que un móvil.
  assert.match(CSS, /\.ugo-hive-header\{[^}]*flex-wrap:wrap/, 'la cabecera tiene que poder envolver')
  assert.match(CSS, /\.ugo-hive-header>div\{[^}]*min-width:0/, 'el bloque de título no puede empujar el ancho')
  assert.match(CSS, /\.ugo-hive-cards\{[^}]*auto-fit,minmax\(/, 'las tarjetas se reparten solas')
  const mobile720 = CSS.slice(CSS.indexOf('@media(max-width:720px){\n  .ugo-hive-tabs'))
  assert.match(mobile720, /\.ugo-hive-tabs\{[^}]*flex-wrap:nowrap/, 'en móvil las pestañas no se apilan')
  assert.match(mobile720, /\.ugo-hive-tabs\{[^}]*overflow-x:auto/, 'en móvil las pestañas ruedan')
  assert.match(mobile720, /\.ugo-hive-tabs button\{min-height:44px/, 'objetivo táctil de 44 px')
  const mobile430 = CSS.slice(CSS.indexOf('@media(max-width:430px){'))
  assert.match(mobile430, /\.ugo-hive-cards\{grid-template-columns:1fr\}/, 'una columna en pantallas estrechas')
  // Ningún ancho fijo por encima del viewport móvil (390 px).
  const fixedWidths = [...CSS.matchAll(/(?:^|[;{])\s*width:(\d+)px/g)].map(match => Number(match[1])).filter(value => value > 390)
  assert.deepEqual(fixedWidths, [], `anchos fijos que desbordan el móvil: ${fixedWidths.join(', ')}`)
})

test('las cuatro pestañas siguen existiendo y el idioma no se pierde', () => {
  for (const tab of ['overview', 'chat', 'departments', 'company']) {
    assert.ok(TSX.includes(`'overview'|'chat'|'departments'|'company'`) || TSX.includes(`tab==='${tab}'`), `falta la pestaña ${tab}`)
  }
  for (const locale of ['pt-BR', 'es', 'en']) {
    assert.ok(TSX.includes(`'${locale}':`), `falta el idioma ${locale}`)
  }
})
