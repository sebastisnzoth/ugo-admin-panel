// Legibilidad de la consola: contraste calculado, no "se ve bien".
//
// Los colores se leen del CSS real y se calcula el contraste WCAG de cada par texto/fondo que
// usa la consola (tarjetas, evaluaciones, autorizaciones, badges de Judge, Markdown, plan).
// Si alguien cambia un color por otro ilegible, esta prueba falla con el número exacto.
//
// Además se fija lo que hace usable la consola sin depender del color: estado en texto
// (`data-state`), historial expandible y layout responsive.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const CSS = readFileSync('src/mvp/hive-console.css', 'utf8')
const TSX = readFileSync('src/mvp/HiveConsole.tsx', 'utf8')

/** Reglas del CSS: selector + declaraciones, en orden. */
function rules(css) {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out = []
  const regex = /([^{}]+)\{([^{}]*)\}/g
  let match
  while ((match = regex.exec(clean))) {
    const selectors = match[1].split(',').map(entry => entry.trim()).filter(Boolean)
    out.push({ selectors, declarations: match[2] })
  }
  return out
}
const RULES = rules(CSS)

const declaration = (selector, property) => {
  let value = null
  for (const rule of RULES) {
    if (!rule.selectors.some(entry => entry === selector)) continue
    const found = rule.declarations.match(new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i'))
    if (found) value = found[1].trim()
  }
  return value
}
const hex = color => {
  // El CSS del proyecto usa `!important` en los estados; no cambia el color, sólo la prioridad.
  const match = String(color ?? '').replace(/!important/i, '').trim().match(/^#([0-9a-f]{6})$/i)
  return match ? [0, 2, 4].map(index => parseInt(match[1].slice(index, index + 2), 16)) : null
}
const luminance = ([r, g, b]) => {
  const channel = value => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}
const ratio = (foreground, background) => {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

// Pares reales de la consola: [descripción, selector del texto, selector del fondo, mínimo].
// 4.5:1 es el mínimo WCAG AA para texto normal; 3:1 para texto grande (≥18.66px negrita o
// ≥24px), que es el caso de los títulos de sección.
const PAIRS = [
  ['texto base', '.ugo-hive', '.ugo-hive', 4.5],
  ['párrafos', '.ugo-hive p', '.ugo-hive', 4.5],
  ['orden · prompt', '.ugo-hive-order-prompt', '.ugo-hive-order', 4.5],
  ['orden · respuesta', '.ugo-hive-order-response', '.ugo-hive-order-response', 4.5],
  ['orden · pendiente', '.ugo-hive-order-pending', '.ugo-hive-order', 4.5],
  ['orden · estado', '.ugo-hive-order-state', '.ugo-hive-order', 4.5],
  ['orden · error', '.ugo-hive-order-error', '.ugo-hive-order-error', 4.5],
  ['evaluación', '.ugo-hive-evaluation', '.ugo-hive', 4.5],
  ['evaluación · etiqueta', '.ugo-hive-evaluation span', '.ugo-hive', 4.5],
  ['badge OK (Judge)', '.ugo-hive-badge-ok', '.ugo-hive-badge-ok', 4.5],
  ['badge malo (Judge)', '.ugo-hive-badge-bad', '.ugo-hive-badge-bad', 4.5],
  ['badge atención (Judge)', '.ugo-hive-badge-warn', '.ugo-hive-badge-warn', 4.5],
  ['plan · prompt', '.ugo-hive-plan-prompt', '.ugo-hive-plan-card', 4.5],
  ['plan · tarea', '.ugo-hive-plan-tasks li', '.ugo-hive-plan-tasks li', 4.5],
  ['plan · etiqueta de tarea', '.ugo-hive-plan-tasks li span', '.ugo-hive-plan-tasks li', 4.5],
  ['plan · nota de identidad', '.ugo-hive-plan-identity-note', '.ugo-hive-plan-card', 4.5],
  ['plan · bloqueo por gate', '.ugo-hive-plan-gate', '.ugo-hive-plan-card', 4.5],
  ['autorización concedida', '.ugo-hive-plan-authorized', '.ugo-hive-plan-card', 4.5],
  ['autorización sin conceder', '.ugo-hive-plan-unauthorized', '.ugo-hive-plan-card', 4.5],
  ['plan · error', '.ugo-hive-plan-error', '.ugo-hive-plan-error', 4.5],
  ['plan · nota', '.ugo-hive-plan-note', '.ugo-hive-plan-card', 4.5],
  ['readiness · fila', '.ugo-hive-plan-readiness-row', '.ugo-hive-plan-readiness-row', 4.5],
  ['activación · nota', '.ugo-hive-activation-grid small', '.ugo-hive-activation-grid article', 4.5],
  ['markdown · enlace', '.ugo-hive-markdown a', '.ugo-hive', 4.5],
  ['markdown · código', '.ugo-hive', '.ugo-hive-markdown code', 4.5],
  ['markdown · tabla (th)', '.ugo-hive-markdown th', '.ugo-hive-markdown th', 4.5],
  ['chat · aviso de estado', '.ugo-hive-chat-title span', '.ugo-hive-panel', 4.5],
  ['cabecera · estado', '.ugo-hive-state', '.ugo-hive-state', 3],
  ['pestaña activa', '.ugo-hive-tabs button', '.ugo-hive-tabs button[aria-current=page]', 3],
  ['tarjeta · valor', '.ugo-hive-cards strong', '.ugo-hive-cards article', 4.5],
  ['historial · etiqueta', '.ugo-hive-plan-job-label', '.ugo-hive-plan-job-label', 4.5],
  ['empresa · tarjeta', '.ugo-hive-company-grid article', '.ugo-hive-company-grid article', 4.5],
  ['empresa · nombre', '.ugo-hive-company-grid strong', '.ugo-hive-company-grid article', 4.5],
  ['empresa · raíz humana', '.ugo-hive-company-root', '.ugo-hive-company-root', 4.5],
  // La cadena y los bloqueos no pintan fondo propio: se leen sobre el panel.
  ['empresa · cadena', '.ugo-hive-company-chain', '.ugo-hive-panel', 4.5],
  ['empresa · cadena (detalle)', '.ugo-hive-company-chain small', '.ugo-hive-panel', 4.5],
  ['empresa · bloqueo', '.ugo-hive-company-blocked', '.ugo-hive-company-grid article', 4.5],
  ['empresa · bloqueos', '.ugo-hive-company-blockers', '.ugo-hive-panel', 4.5],
  ['empresa · espere humano', '.ugo-hive-company-awaiting', '.ugo-hive-panel', 4.5],
  ['evidencia de transporte', '.ugo-hive-transport-evidence', '.ugo-hive-transport-evidence', 4.5],
  ['evidencia · detalle', '.ugo-hive .ugo-hive-transport-evidence small', '.ugo-hive-transport-evidence', 4.5],
]

test('cada par texto/fondo de la consola cumple el contraste WCAG declarado', () => {
  const failures = []
  const measured = []
  for (const [label, textSelector, backgroundSelector, minimum] of PAIRS) {
    const foreground = hex(declaration(textSelector, 'color'))
    const background = hex(declaration(backgroundSelector, 'background') ?? declaration(backgroundSelector, 'background-color'))
    // Si un par desaparece del CSS, la prueba tiene que notarlo, no pasar por vacío.
    if (!foreground) { failures.push(`${label}: sin color de texto declarado (${textSelector})`); continue }
    if (!background) { failures.push(`${label}: sin fondo declarado (${backgroundSelector})`); continue }
    const value = ratio(foreground, background)
    measured.push(`${label}: ${value.toFixed(2)}:1 (mín ${minimum})`)
    if (value + 1e-9 < minimum) failures.push(`${label}: ${value.toFixed(2)}:1 < ${minimum}:1 (${textSelector} sobre ${backgroundSelector})`)
  }
  assert.deepEqual(failures, [], `contraste insuficiente:\n${failures.join('\n')}\n\nmedido:\n${measured.join('\n')}`)
  assert.ok(measured.length === PAIRS.length)
})

test('el estado se lee en texto, no sólo en color', () => {
  // Órdenes, readiness y activación llevan el estado como atributo: quien no distingue el
  // color sigue leyendo SUCCEEDED / FAILED / OPERATIVE en el texto.
  for (const state of ['SUCCEEDED', 'FAILED', 'QUEUED', 'LEASED']) {
    assert.match(TSX, new RegExp(`data-state`), 'las órdenes deben exponer data-state')
    assert.ok(CSS.includes(`[data-state=${state}]`) || TSX.includes(`'${state}'`) || TSX.includes(`"${state}"`))
  }
  for (const state of ['READY', 'WAITING_DEPENDENCY', 'BLOCKED_BY_FAILURE']) {
    assert.ok(CSS.includes(`[data-state=${state}]`), `falta estilo/estado ${state}`)
  }
  assert.ok(CSS.includes('[data-agent-state=OPERATIVE]'))
  assert.ok(/aria-current/.test(TSX), 'la pestaña activa se anuncia con aria-current')
})

test('el historial es expandible y el layout responde', () => {
  assert.match(TSX, /showHistory/)
  assert.match(TSX, /setShowHistory/)
  assert.ok(CSS.includes('@media(max-width:600px)'))
  const responsive = (CSS.match(/@media\(max-width:600px\)/g) ?? []).length
  assert.ok(responsive >= 3, `sólo ${responsive} bloques responsive`)
  for (const selector of ['.ugo-hive-cards', '.ugo-hive-plan', '.ugo-hive-chat']) {
    assert.ok(CSS.includes(selector), `falta ${selector}`)
  }
  // Sin anchos fijos que fuercen scroll horizontal (max-width es techo, no ancho: se permite).
  assert.doesNotMatch(CSS, /(?<!max-)width:\s*(?:[5-9][0-9]{2}|[0-9]{4,})px/)
})
