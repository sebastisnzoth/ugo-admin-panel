import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { parseHiveMarkdown } from '../../src/mvp/hiveMarkdown.ts'

test('renderiza títulos, listas y énfasis sin interpretar HTML', () => {
  const blocks = parseHiveMarkdown('# Integración Pix\n\n- **Finanzas** y *Tecnología*\n- QA depende de ambas')
  assert.equal(blocks[0].type, 'heading')
  assert.equal(blocks[0].level, 1)
  assert.equal(blocks[1].type, 'list')
  assert.equal(blocks[1].ordered, false)
  assert.equal(blocks[1].items.length, 2)
  assert.equal(blocks[1].items[0][0].type, 'strong')
  assert.equal(blocks[1].items[0][2].type, 'em')
})

test('el HTML de la respuesta queda como texto, nunca como nodo', () => {
  const blocks = parseHiveMarkdown('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>')
  assert.equal(blocks[0].type, 'paragraph')
  assert.equal(blocks[0].children[0].value, '<script>alert(1)</script>')
  assert.equal(blocks[1].children[0].value, '<img src=x onerror=alert(1)>')
})

test('sólo se enlaza con esquemas seguros; javascript: queda literal', () => {
  const [safe, unsafe] = parseHiveMarkdown('[sitio](https://example.com) y [x](javascript:alert(1))')[0].children
  assert.equal(safe.type, 'link')
  assert.equal(safe.href, 'https://example.com')
  assert.equal(unsafe.type, 'text')
  assert.match(unsafe.value, /javascript:alert\(1\)/)
})

test('el código inline y en bloque no se interpreta como Markdown', () => {
  const blocks = parseHiveMarkdown('Usar `**no negrita**` aquí.\n\n```js\nconst x = "**tampoco**"\n```')
  assert.equal(blocks[0].children[1].type, 'code')
  assert.equal(blocks[0].children[1].value, '**no negrita**')
  assert.equal(blocks[1].type, 'code')
  assert.equal(blocks[1].language, 'js')
  assert.match(blocks[1].value, /tampoco/)
})

test('snake_case no abre cursiva y una tabla necesita separador válido', () => {
  const [paragraph] = parseHiveMarkdown('La clave queue_contract@2 manda')
  assert.equal(paragraph.children[0].type, 'text')
  assert.match(paragraph.children[0].value, /queue_contract@2/)
  const notTable = parseHiveMarkdown('a | b\nno es separador')
  assert.equal(notTable[0].type, 'paragraph')
  const table = parseHiveMarkdown('| D | Nombre |\n|---:|---|\n| 7 | Finanzas |')
  assert.equal(table[0].type, 'table')
  assert.equal(table[0].rows[0][1][0].value, 'Finanzas')
})

test('la consola usa el renderizador seguro y no inyecta HTML', () => {
  const consoleSource = fs.readFileSync('src/mvp/HiveConsole.tsx', 'utf8')
  // El archivo real es HiveMarkdownView.tsx (en macOS no pueden coexistir nombres que sólo
  // difieran en mayúsculas, así que el renombre es el canónico).
  const renderer = fs.readFileSync('src/mvp/HiveMarkdownView.tsx', 'utf8')
  assert.match(consoleSource, /SafeMarkdown/)
  assert.match(consoleSource, /<SafeMarkdown text=\{order\.response\}/)
  assert.doesNotMatch(renderer, /dangerouslySetInnerHTML/)
  assert.doesNotMatch(renderer, /innerHTML/)
  assert.match(renderer, /rel="noreferrer noopener"/)
})
