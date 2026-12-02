#!/usr/bin/env node
// Auditoría de cascada de la consola Hive sobre el CSS REAL que se despliega.
//
// El problema que resuelve: `.ugo-hive-header h1` declaraba su color heredado, pero el panel de
// Super Admin trae reglas globales (algunas con `!important`) que pueden ganar sobre la consola y
// dejar texto claro sobre fondo claro —o al revés—. Mirar el CSS de Hive no lo detecta, porque el
// que gana es otro archivo.
//
// Qué hace:
//   1. Lee los bundles CSS tal como los carga el navegador (`dist/assets/index-*.css` y el chunk
//      del panel `AdminShell-*.css`), en ese orden.
//   2. Construye, con jsdom, la cadena DOM real de cada elemento auditado dentro de la jerarquía
//      del panel (`ugo-admin2` → `ugo-admin2-main` → `ugo-admin2-section` → `ugo-hive` …).
//   3. Resuelve la cascada de verdad —especificidad, `!important`, orden de aparición, herencia y
//      estilo en línea— y dice QUÉ regla gana, de qué archivo.
//   4. Calcula el contraste WCAG del color ganador contra el fondo ganador.
//
// No es un navegador: no hay motor de layout ni variables de entorno de sistema. Lo que sí es
// exacto es la cascada de `color` y `background`, que es donde estaban los defectos.
//
// Uso:
//   node scripts/hive/hive-cascade-audit.mjs               # audita y falla si algo baja de AA
//   node scripts/hive/hive-cascade-audit.mjs --json        # salida legible por máquina
//   node scripts/hive/hive-cascade-audit.mjs --mobile      # incluye reglas @media(max-width:...)

import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'

const args = process.argv.slice(2)
const asJson = args.includes('--json')
const mobile = args.includes('--mobile')

/** Bundles en el orden en que el navegador los aplica. */
export function bundleFiles(dir = 'dist/assets') {
  if (!existsSync(dir)) return []
  const files = readdirSync(dir).filter(name => name.endsWith('.css'))
  // La ruta de Super Admin carga DOS hojas: la global (`index`) y la del panel (`AdminShell`).
  // El resto de chunks pertenece a otras pantallas y no se aplica a Hive: incluirlos inventaría
  // conflictos que el navegador nunca ve.
  const pick = prefix => files.filter(name => name.startsWith(prefix)).sort()
  return [...pick('index-'), ...pick('AdminShell-')].map(name => join(dir, name))
}

/**
 * Hojas fuente en el orden real de la cadena que termina en el panel de Super Admin (global →
 * admin → Hive). Sirve para auditar sin construir y para que las pruebas no dependan de `dist/`.
 */
export function sourceFiles() {
  // Orden real de importación: `MvpApp` (tokens → design system → ux-polish → dark premium →
  // visual refresh), luego `AdminPhase2` (admin) y finalmente `HiveConsole`. Importa: las dos
  // hojas que redefinen los tokens en `:root` son `ugo-dark-premium.css` (oscuro) y
  // `ugo-visual-refresh.css` (claro, la última) — por eso el panel usa tokens CLAROS y el título
  // de Hive heredaba #18211d sobre fondo #0f192a.
  return [
    'src/styles/tokens.css',
    'src/styles/globals.css',
    'src/shared/ui/ui.css',
    'src/shared/ux/ux-refresh.css',
    'src/mvp/development-dashboard-status.css',
    'src/mvp/client-mobile-p0.css',
    'src/mvp/ugo-design-system.css',
    'src/mvp/ugo-ux-polish.css',
    'src/mvp/ugo-dark-premium.css',
    'src/mvp/ugo-visual-refresh.css',
    'src/mvp/admin-phase2.css',
    'src/mvp/admin-uiux-final.css',
    'src/mvp/admin-responsive-hardening.css',
    'src/mvp/admin-home-stitch.css',
    'src/mvp/admin-operations-menu.css',
    'src/mvp/hive-console.css',
  ].filter(file => existsSync(file))
}

/** Reglas del CSS: selector, declaraciones, índice de orden y contexto @media (con anidamiento). */
export function parseRules(css) {
  const out = []
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, '')
  let order = 0
  // Descenso recursivo: un bloque @media/@supports se recorre con su contexto; una regla normal
  // se registra. Así los `}` de un @media no desalinean el resto del archivo.
  const walk = (text, media) => {
    let i = 0
    while (i < text.length) {
      const open = text.indexOf('{', i)
      if (open === -1) return
      const prelude = text.slice(i, open).trim()
      const close = matchBrace(text, open)
      if (close === -1) return
      const body = text.slice(open + 1, close)
      if (prelude.startsWith('@')) {
        if (/^@(media|supports|layer|container)/i.test(prelude)) walk(body, media ? `${media} and ${prelude}` : prelude)
        i = close + 1
        continue
      }
      for (const selector of splitSelectors(prelude)) {
        out.push({ selector, declarations: parseDeclarations(body), order: order++, media })
      }
      i = close + 1
    }
  }
  walk(clean, null)
  return out
}

function matchBrace(text, openIndex) {
  let depth = 0
  for (let index = openIndex; index < text.length; index += 1) {
    if (text[index] === '{') depth += 1
    else if (text[index] === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }
  return -1
}

function splitSelectors(text) {
  const parts = []
  let depth = 0
  let current = ''
  for (const char of text) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ',' && depth === 0) { parts.push(current.trim()); current = ''; continue }
    current += char
  }
  if (current.trim()) parts.push(current.trim())
  return parts.filter(Boolean)
}

function parseDeclarations(body) {
  const out = new Map()
  let depth = 0
  let current = ''
  const chunks = []
  for (const char of body) {
    if (char === '(') depth += 1
    if (char === ')') depth -= 1
    if (char === ';' && depth === 0) { chunks.push(current); current = ''; continue }
    current += char
  }
  if (current.trim()) chunks.push(current)
  for (const chunk of chunks) {
    const index = chunk.indexOf(':')
    if (index < 0) continue
    const property = chunk.slice(0, index).trim().toLowerCase()
    const value = chunk.slice(index + 1).trim().replace(/}+$/, '').trim()
    if (!property || !value || !/^(?:--[\w-]+|-?[a-z][\w-]*)$/.test(property)) continue
    out.set(property, value)
  }
  return out
}

/** Especificidad (a,b,c) y peso de `!important`. */
export function specificity(selector) {
  let a = 0, b = 0, c = 0
  const text = selector
    .replace(/:where\([^)]*\)/g, '')
    .replace(/::[a-z-]+(\([^)]*\))?/g, ' PSEUDO ')
    .replace(/:(not|is|has)\(([^)]*)\)/g, (_, _name, inner) => ' ' + inner + ' ')
  for (const chunk of text.split(/[\s>+~]+/)) {
    if (!chunk || chunk === 'PSEUDO') continue
    const ids = (chunk.match(/#[\w-]+/g) ?? []).length
    const classes = (chunk.match(/\.[\w-]+/g) ?? []).length
    const attrs = (chunk.match(/\[[^\]]+\]/g) ?? []).length
    const pseudos = (chunk.match(/:(?!:)[\w-]+/g) ?? []).length
    const types = chunk.replace(/#[\w-]+|\.[\w-]+|\[[^\]]+\]|:[\w-]+(\([^)]*\))?/g, '').trim()
    a += ids
    b += classes + attrs + pseudos
    c += types && types !== '*' ? 1 : 0
  }
  return [a, b, c]
}

const higher = (left, right) => {
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] > right[index]
  }
  return false
}

const NAMED = { white: '#ffffff', black: '#000000', transparent: null }

/** Color hex (o rgba) → { rgb, alpha }. Devuelve null si no es un color resoluble. */
export function toColor(value, resolveVar = null) {
  if (!value) return null
  let text = String(value).replace(/!important/i, '').replace(/}+$/, '').trim().toLowerCase()
  // `var()` encadenados (`--a: var(--b); --b: #123456`) se resuelven hasta un color real.
  for (let depth = 0; depth < 8; depth += 1) {
    const variable = text.match(/^var\(\s*(--[\w-]+)\s*(?:,\s*([^)]+))?\)$/)
    if (!variable) break
    const resolved = resolveVar ? resolveVar(variable[1]) : null
    const next = String(resolved ?? variable[2] ?? '').trim().toLowerCase()
    if (!next || next === text) return null
    text = next
  }
  if (NAMED[text] !== undefined) return NAMED[text] ? { rgb: [255, 255, 255], alpha: 1 } : null
  const hex = text.match(/^#([0-9a-f]{3,8})$/)
  if (hex) {
    const raw = hex[1]
    const expand = raw.length <= 4 ? raw.split('').map(c => c + c).join('') : raw
    const rgb = [0, 2, 4].map(index => parseInt(expand.slice(index, index + 2), 16))
    const alpha = expand.length === 8 ? parseInt(expand.slice(6, 8), 16) / 255 : 1
    return { rgb, alpha }
  }
  const fn = text.match(/^rgba?\(([^)]+)\)$/)
  if (fn) {
    const parts = fn[1].split(/[,/\s]+/).filter(Boolean).map(Number)
    if (parts.length >= 3 && parts.slice(0, 3).every(Number.isFinite)) {
      return { rgb: parts.slice(0, 3), alpha: Number.isFinite(parts[3]) ? parts[3] : 1 }
    }
  }
  return null
}

const luminance = ([r, g, b]) => {
  const channel = value => {
    const c = value / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)
}

export function contrast(foreground, background) {
  const a = luminance(foreground)
  const b = luminance(background)
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

export const over = (top, base) => top.rgb.map((value, index) => Math.round(value * top.alpha + base[index] * (1 - top.alpha)))

const mediaApplies = (media, width, theme = 'light') => {
  if (!media) return true
  const max = media.match(/max-width:\s*(\d+)px/)
  const min = media.match(/min-width:\s*(\d+)px/)
  if (max && width > Number(max[1])) return false
  if (min && width < Number(min[1])) return false
  const scheme = media.match(/prefers-color-scheme:\s*(dark|light)/)
  if (scheme && scheme[1] !== theme) return false
  return true
}

/**
 * Resuelve una propiedad para un elemento: estilo en línea > reglas del autor (importancia,
 * especificidad, orden) > herencia.
 */
export function resolveProperty(element, property, rules, { width = 1280, theme = 'light', resolveVar = null } = {}) {
  const inline = element.style?.[property] ?? element.style?.getPropertyValue?.(property) ?? ''
  let winner = null
  for (const rule of rules) {
    if (!mediaApplies(rule.media, width, theme)) continue
    if (!rule.declarations.has(property)) continue
    let matches = false
    try { matches = element.matches(rule.selector) } catch { matches = false }
    if (!matches) continue
    const value = rule.declarations.get(property)
    const important = /!important/i.test(value)
    const candidate = { value, important, specificity: specificity(rule.selector), order: rule.order, selector: rule.selector }
    if (!winner) { winner = candidate; continue }
    if (candidate.important !== winner.important) { if (candidate.important) winner = candidate; continue }
    if (higher(candidate.specificity, winner.specificity)) { winner = candidate; continue }
    if (!higher(winner.specificity, candidate.specificity) && candidate.order > winner.order) winner = candidate
  }
  if (inline && String(inline).trim()) return { value: String(inline), source: 'inline', important: false }
  if (winner) return winner
  return null
}

/** Color de texto efectivo: propio o heredado del ancestro más cercano que lo declare. */
export function resolvedColor(element, rules, options) {
  let node = element
  while (node && node.nodeType === 1) {
    const found = resolveProperty(node, 'color', rules, options)
    if (found) return { ...found, color: toColor(found.value, options?.resolveVar), element: node }
    node = node.parentElement
  }
  return { value: null, color: null, element: null, source: 'none' }
}

/**
 * Fondo efectivo: se apilan las capas con alfa hasta encontrar una opaca.
 *
 * Los degradados no se pueden reducir a un color sin mentir, así que se devuelven sus PARADAS y el
 * contraste se calcula contra la peor de ellas (el texto tiene que leerse sobre todo el degradado).
 * Antes, un `background:linear-gradient(...)` se descartaba y la medición caía al blanco del
 * `body`, que es exactamente el error que hacía pasar la barra lateral oscura por blanca.
 */
export function resolvedBackground(element, rules, options) {
  const layers = []
  let gradients = []
  let node = element
  while (node && node.nodeType === 1) {
    const colorProperty = resolveProperty(node, 'background-color', rules, options)
    const shorthand = resolveProperty(node, 'background', rules, options)
    const image = resolveProperty(node, 'background-image', rules, options)
    const candidate = colorProperty ?? shorthand ?? image
    node = node.parentElement
    if (!candidate) continue
    const raw = String(candidate.value)
    const stops = gradientStops(raw, options?.resolveVar)
    if (stops.length) {
      gradients = stops
      layers.push({ rgb: stops[0], alpha: 1, source: candidate.selector ?? 'inline', gradient: stops })
      break
    }
    const first = raw.split(/\s+/).find(token => /^#|^rgb|^var\(|^white$|^black$/.test(token))
    const color = toColor(first ?? raw, options?.resolveVar)
    if (!color) continue
    layers.push({ ...color, source: candidate.selector ?? 'inline' })
    if (color.alpha >= 1) break
  }
  const base = [255, 255, 255]
  let rgb = base
  for (const layer of layers.slice().reverse()) rgb = over(layer, rgb)
  const opaque = layers.length && layers[0].alpha >= 1 ? layers[0].rgb : rgb
  return { rgb: opaque, layers, gradient: gradients.length ? gradients : null }
}

/** Paradas de un degradado (`linear-gradient(180deg,#10251c,#0c1f17)`), ya resueltas. */
function gradientStops(value, resolveVar) {
  if (!/gradient\(/i.test(value)) return []
  const inner = value.slice(value.indexOf('(') + 1)
  const stops = []
  for (const token of inner.split(/,(?![^(]*\))/)) {
    const colour = token.trim().match(/(#[0-9a-f]{3,8}|rgba?\([^)]*\)|var\([^)]*\))/i)
    if (!colour) continue
    const parsed = toColor(colour[1], resolveVar)
    if (parsed && parsed.alpha >= 1) stops.push(parsed.rgb)
  }
  return stops
}

/** Variables CSS declaradas en :root / .ugo-hive (para resolver `var(--x)`). */
export function cssVariables(rules, { theme = 'light', width = 1280 } = {}) {
  const vars = new Map()
  for (const rule of rules) {
    if (!mediaApplies(rule.media, width, theme)) continue
    if (!/(^|,)\s*(:root|html|body)(\s|,|$)/.test(rule.selector)) continue
    for (const [property, value] of rule.declarations) {
      if (property.startsWith('--')) vars.set(property, value)
    }
  }
  return name => vars.get(name) ?? null
}

/**
 * Cadenas DOM reales de la consola. Cada entrada declara los ancestros (tag + clase) y el
 * elemento auditado; `climb` indica cuántos niveles se sube para leer el fondo.
 */
export const TARGETS = [
  { label: 'título UGO Hive', html: '<div class="ugo-hive"><header class="ugo-hive-header"><div><small>marca</small><h1>UGO Hive</h1><p>centro</p></div><strong class="ugo-hive-state">estado</strong></header></div>', selector: '.ugo-hive-header h1' },
  { label: 'marca de cabecera', html: '<div class="ugo-hive"><header class="ugo-hive-header"><div><small>marca</small><h1>UGO Hive</h1></div></header></div>', selector: '.ugo-hive-header small' },
  { label: 'subtítulo de cabecera', html: '<div class="ugo-hive"><header class="ugo-hive-header"><div><p>centro</p></div></header></div>', selector: '.ugo-hive-header p' },
  { label: 'píldora de estado', html: '<div class="ugo-hive"><header class="ugo-hive-header"><strong class="ugo-hive-state">estado</strong></header></div>', selector: '.ugo-hive-state' },
  // ── Shell del panel (Super Admin) ────────────────────────────────────────────────────────
  // La consola de Hive vive aquí: si el marco no cumple AA, la pantalla no cumple AA.
  { label: 'menú lateral · ítem', html: '<div class="ugo-admin2"><aside class="ugo-admin2-sidebar"><nav aria-label="n"><button type="button"><b>◎</b><span>Operaciones</span></button></nav></aside></div>', selector: '.ugo-admin2-sidebar nav button span' },
  { label: 'menú lateral · ítem activo', html: '<div class="ugo-admin2"><aside class="ugo-admin2-sidebar"><nav aria-label="n"><button type="button" class="active" aria-current="page"><b>◎</b><span>Operaciones</span></button></nav></aside></div>', selector: '.ugo-admin2-sidebar nav button.active span' },
  { label: 'menú lateral · marca', html: '<div class="ugo-admin2"><aside class="ugo-admin2-sidebar"><div class="ugo-admin2-brand"><span>U.GO</span><small>Control</small></div></aside></div>', selector: '.ugo-admin2-brand small' },
  { label: 'menú lateral · contador', html: '<div class="ugo-admin2"><aside class="ugo-admin2-sidebar"><nav aria-label="n"><button type="button"><span>Operaciones</span><em>3</em></button></nav></aside></div>', selector: '.ugo-admin2-sidebar nav button em' },
  { label: 'cabecera del panel', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><header><div><small>UGO · SUPER ADMIN</small><h1>Super Admin</h1></div></header></main></div>', selector: '.ugo-admin2-main>header h1' },
  { label: 'cabecera del panel · marca', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><header><div><small>UGO · SUPER ADMIN</small><h1>Super Admin</h1></div></header></main></div>', selector: '.ugo-admin2-main>header small' },
  { label: 'sección · título', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><div class="ugo-admin2-section-head"><div><small>OPERACIONES</small><h2>Control operativo</h2></div><span>12 activos</span></div></section></main></div>', selector: '.ugo-admin2-section-head h2' },
  { label: 'sección · subtítulo', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><div class="ugo-admin2-section-head"><div><small>OPERACIONES</small><h2>Control</h2></div></div></section></main></div>', selector: '.ugo-admin2-section-head small' },
  { label: 'submenú', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><div class="ugo-admin2-submenu"><button type="button" aria-pressed="false">Clientes</button><button type="button" aria-pressed="true" class="active">Proveedores</button></div></section></main></div>', selector: '.ugo-admin2-submenu button' },
  { label: 'menú de operaciones', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><div class="ugo-admin2-operations-menu"><button type="button"><b>◈</b><span>Resumen</span><small>Estado general</small></button></div></section></main></div>', selector: '.ugo-admin2-operations-menu button small' },
  { label: 'tarjeta de módulo', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><article class="ugo-admin2-module-card"><strong>Título</strong><p>Detalle del módulo</p></article></section></main></div>', selector: '.ugo-admin2-module-card p' },
  { label: 'texto secundario del shell', html: '<div class="ugo-admin2"><main class="ugo-admin2-main"><section class="ugo-admin2-section"><p>Nota secundaria</p></section></main></div>', selector: '.ugo-admin2-main p' },
  { label: 'pestañas', html: '<div class="ugo-hive"><nav class="ugo-hive-tabs"><button type="button">chat</button><button type="button" aria-current="page">empresa</button></nav></div>', selector: '.ugo-hive-tabs button' },
  { label: 'pestaña activa', html: '<div class="ugo-hive"><nav class="ugo-hive-tabs"><button type="button" aria-current="page">empresa</button></nav></div>', selector: '.ugo-hive-tabs button[aria-current=page]' },
  { label: 'tarjeta de métrica', html: '<div class="ugo-hive"><div class="ugo-hive-stack"><div class="ugo-hive-cards"><article><small>cola</small><strong>0</strong><p>detalle</p></article></div></div></div>', selector: '.ugo-hive-cards strong' },
  { label: 'texto de tarjeta', html: '<div class="ugo-hive"><div class="ugo-hive-stack"><div class="ugo-hive-cards"><article><p>detalle</p></article></div></div></div>', selector: '.ugo-hive-cards p' },
  { label: 'texto dentro de panel', html: '<div class="ugo-hive"><section class="ugo-hive-panel"><h2>Estado</h2><p>nota</p><a href="#">doc</a></section></div>', selector: '.ugo-hive-panel p' },
  { label: 'título de panel', html: '<div class="ugo-hive"><section class="ugo-hive-panel"><h2>Estado</h2></section></div>', selector: '.ugo-hive-panel h2' },
  { label: 'enlace de panel', html: '<div class="ugo-hive"><section class="ugo-hive-panel"><a href="#">doc</a></section></div>', selector: '.ugo-hive-panel a' },
  { label: 'identidad del operador', html: '<div class="ugo-hive"><section class="ugo-hive-identity"><div><strong>Operador</strong><small>nota</small></div><div class="ugo-hive-identity-row"><span>UUID <code>00000000-0000-4000-8000-000000000000</code></span><button type="button">copiar</button></div></section></div>', selector: '.ugo-hive-identity code' },
  { label: 'nota de identidad', html: '<div class="ugo-hive"><section class="ugo-hive-identity"><div><strong>Operador</strong><small>nota</small></div></section></div>', selector: '.ugo-hive-identity small' },
  { label: 'orden · prompt', html: '<div class="ugo-hive"><article class="ugo-hive-order"><p class="ugo-hive-order-prompt">texto</p></article></div>', selector: '.ugo-hive-order-prompt' },
  { label: 'orden · respuesta', html: '<div class="ugo-hive"><article class="ugo-hive-order"><div class="ugo-hive-order-response"><p>respuesta</p></div></article></div>', selector: '.ugo-hive-order-response' },
  { label: 'orden · estado', html: '<div class="ugo-hive"><article class="ugo-hive-order"><header class="ugo-hive-order-head"><span class="ugo-hive-order-state">QUEUED</span></header></article></div>', selector: '.ugo-hive-order-state' },
  { label: 'orden · error', html: '<div class="ugo-hive"><article class="ugo-hive-order"><small class="ugo-hive-order-error">fallo</small></article></div>', selector: '.ugo-hive-order-error' },
  { label: 'badge OK', html: '<div class="ugo-hive"><span class="ugo-hive-badge ugo-hive-badge-ok">OK</span></div>', selector: '.ugo-hive-badge-ok' },
  { label: 'badge malo', html: '<div class="ugo-hive"><span class="ugo-hive-badge ugo-hive-badge-bad">MAL</span></div>', selector: '.ugo-hive-badge-bad' },
  { label: 'badge atención', html: '<div class="ugo-hive"><span class="ugo-hive-badge ugo-hive-badge-warn">OJO</span></div>', selector: '.ugo-hive-badge-warn' },
  { label: 'plan · tarjeta', html: '<div class="ugo-hive"><article class="ugo-hive-plan-card"><p class="ugo-hive-plan-prompt">prompt</p><p class="ugo-hive-plan-gate">bloqueo</p><ol class="ugo-hive-plan-tasks"><li><strong>D1</strong><span>agente</span></li></ol></article></div>', selector: '.ugo-hive-plan-prompt' },
  { label: 'plan · tarea', html: '<div class="ugo-hive"><article class="ugo-hive-plan-card"><ol class="ugo-hive-plan-tasks"><li><strong>D1</strong> texto</li></ol></article></div>', selector: '.ugo-hive-plan-tasks li' },
  { label: 'plan · bloqueo', html: '<div class="ugo-hive"><article class="ugo-hive-plan-card"><p class="ugo-hive-plan-gate">bloqueo</p></article></div>', selector: '.ugo-hive-plan-gate' },
  { label: 'plan · autorizado', html: '<div class="ugo-hive"><article class="ugo-hive-plan-card"><p class="ugo-hive-plan-authorized">ok</p></article></div>', selector: '.ugo-hive-plan-authorized' },
  { label: 'plan · sin autorizar', html: '<div class="ugo-hive"><article class="ugo-hive-plan-card"><p class="ugo-hive-plan-unauthorized">no</p></article></div>', selector: '.ugo-hive-plan-unauthorized' },
  { label: 'readiness', html: '<div class="ugo-hive"><div class="ugo-hive-plan-readiness"><div class="ugo-hive-plan-readiness-row" data-state="READY"><span>D1</span><small>listo</small></div></div></div>', selector: '.ugo-hive-plan-readiness-row' },
  { label: 'readiness · detalle', html: '<div class="ugo-hive"><div class="ugo-hive-plan-readiness"><div class="ugo-hive-plan-readiness-row" data-state="READY"><span>D1</span><small>listo</small></div></div></div>', selector: '.ugo-hive-plan-readiness-row small' },
  { label: 'activación · tarjeta', html: '<div class="ugo-hive"><section class="ugo-hive-activation"><div class="ugo-hive-activation-grid"><article data-agent-state="REGISTERED"><strong>D1</strong><span>titular</span><small>perfil</small></article></div></section></div>', selector: '.ugo-hive-activation-grid article' },
  { label: 'activación · detalle', html: '<div class="ugo-hive"><section class="ugo-hive-activation"><div class="ugo-hive-activation-grid"><article data-agent-state="REGISTERED"><small>perfil</small></article></div></section></div>', selector: '.ugo-hive-activation-grid small' },
  { label: 'markdown · enlace', html: '<div class="ugo-hive"><div class="ugo-hive-markdown"><p>x</p><a href="#">enlace</a></div></div>', selector: '.ugo-hive-markdown a' },
  { label: 'markdown · tabla', html: '<div class="ugo-hive"><div class="ugo-hive-markdown"><table><thead><tr><th>h</th></tr></thead></table></div></div>', selector: '.ugo-hive-markdown th' },
  { label: 'markdown · cita', html: '<div class="ugo-hive"><div class="ugo-hive-markdown"><blockquote>cita</blockquote></div></div>', selector: '.ugo-hive-markdown blockquote' },
  { label: 'empresa · tarjeta', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><div class="ugo-hive-company-grid"><article data-agent-state="OPERATIVE"><strong>D1</strong><small>agente</small></article></div></section></div>', selector: '.ugo-hive-company-grid article' },
  { label: 'empresa · nombre', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><div class="ugo-hive-company-grid"><article data-agent-state="OPERATIVE"><strong>D1</strong></article></div></section></div>', selector: '.ugo-hive-company-grid strong' },
  { label: 'empresa · raíz humana', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><div class="ugo-hive-company-root">SUPER_ADMIN</div></section></div>', selector: '.ugo-hive-company-root' },
  { label: 'empresa · cadena', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><ol class="ugo-hive-company-chain"><li><strong>D1_INITIAL</strong> plan</li></ol></section></div>', selector: '.ugo-hive-company-chain' },
  { label: 'empresa · bloqueo', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><ul class="ugo-hive-company-blockers"><li>bloqueo</li></ul></section></div>', selector: '.ugo-hive-company-blockers' },
  { label: 'empresa · misión', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-company"><div class="ugo-hive-company-missions"><article data-evidence-state="NO_EVIDENCE"><strong>req</strong><small>detalle</small></article></div></section></div>', selector: '.ugo-hive-company-missions small' },
  { label: 'chat · aviso', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-chat"><div class="ugo-hive-chat-title"><div><h2>t</h2><p>h</p></div><span>aviso</span></div></section></div>', selector: '.ugo-hive-chat-title span' },
  { label: 'chat · área de texto', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-chat"><textarea>texto</textarea></section></div>', selector: '.ugo-hive-chat textarea' },
  { label: 'chat · botón', html: '<div class="ugo-hive"><section class="ugo-hive-panel ugo-hive-chat"><button type="button">enviar</button></section></div>', selector: '.ugo-hive-chat button' },
]

export function audit(rules, { width = 1280, theme = 'light' } = {}) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>')
  const { document } = dom.window
  const shell = document.createElement('div')
  shell.className = 'ugo-admin2'
  const main = document.createElement('main')
  main.className = 'ugo-admin2-main'
  const section = document.createElement('section')
  section.className = 'ugo-admin2-section'
  main.append(section)
  shell.append(main)
  document.body.append(shell)

  const resolveVar = cssVariables(rules, { theme, width })
  const results = []
  for (const target of TARGETS) {
    section.innerHTML = target.html
    const element = section.querySelector(target.selector)
    if (!element) { results.push({ ...target, error: 'SELECTOR_NOT_FOUND' }); continue }
    const text = resolvedColor(element, rules, { width, theme, resolveVar })
    const background = resolvedBackground(element, rules, { width, theme, resolveVar })
    if (!text.color || !background.rgb) { results.push({ ...target, error: 'COLOR_UNRESOLVED' }); continue }
    // Con degradado, el texto tiene que leerse sobre TODAS las paradas: se informa la peor.
    const surfaces = background.gradient?.length ? background.gradient : [background.rgb]
    const ratios = surfaces.map(surface => contrast(over(text.color, surface), surface))
    const ratio = Math.min(...ratios)
    const foreground = over(text.color, surfaces[ratios.indexOf(ratio)])
    const fontSize = resolveProperty(element, 'font-size', rules, { width, theme, resolveVar })?.value ?? ''
    const weight = resolveProperty(element, 'font-weight', rules, { width, theme, resolveVar })?.value ?? ''
    const isLarge = /^(2[4-9]|[3-9]\d)px$/.test(fontSize) || (/^(1[89]|2[0-3])px$/.test(fontSize) && /^(bold|[6-9]00)$/.test(weight))
    results.push({
      label: target.label,
      selector: target.selector,
      foreground: '#' + foreground.map(v => v.toString(16).padStart(2, '0')).join(''),
      background: (surfaces.length > 1 ? 'gradiente ' : '') + surfaces.map(surface => '#' + surface.map(v => v.toString(16).padStart(2, '0')).join('')).join(' → '),
      textSource: text.selector ?? text.source ?? 'inherited',
      backgroundSource: background.layers[0]?.source ?? 'default',
      ratio: Number(ratio.toFixed(2)),
      minimum: isLarge ? 3 : 4.5,
      ok: ratio + 1e-9 >= (isLarge ? 3 : 4.5),
    })
  }
  return results
}

const isMain = import.meta.url === `file://${process.argv[1]}`
if (isMain) {
  const files = args.includes('--source') || !bundleFiles().length ? sourceFiles() : bundleFiles()
  if (!files.length) {
    console.error('Sin bundles CSS: ejecuta `npm run build` antes de auditar.')
    process.exit(2)
  }
  const css = files.map(file => readFileSync(file, 'utf8')).join('\n')
  const rules = parseRules(css)
  const width = mobile ? 390 : 1280
  // Se audita el tema CLARO por defecto: es el que deja los tokens del panel en oscuro sobre el
  // fondo oscuro de Hive y donde aparecía el título invisible. `--theme=dark` comprueba el otro.
  const themeArg = (args.find(item => item.startsWith('--theme=')) ?? '--theme=light').split('=')[1]
  const theme = themeArg === 'dark' ? 'dark' : 'light'
  const results = audit(rules, { width, theme })
  const failures = results.filter(row => row.error || !row.ok)
  if (asJson) {
    console.log(JSON.stringify({ files, width, results, failures: failures.map(row => row.label) }, null, 2))
  } else {
    console.log(`CSS auditado: ${files.length} archivos, ${rules.length} reglas · viewport ${width}px · tema ${theme}`)
    for (const row of results) {
      if (row.error) { console.log(`  ✖ ${row.label}: ${row.error}`); continue }
      console.log(`  ${row.ok ? '✔' : '✖'} ${row.label.padEnd(26)} ${String(row.ratio).padStart(5)}:1 (mín ${row.minimum})  texto ${row.foreground} sobre ${row.background}  · ${row.textSource}`)
    }
  }
  process.exit(failures.length ? 1 : 0)
}
