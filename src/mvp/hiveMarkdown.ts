// UGO Hive · Markdown seguro para respuestas de Hugo.
//
// El texto del modelo NUNCA se inyecta como HTML. Este parser produce un AST plano y la
// vista lo renderiza con nodos de React, de modo que cualquier etiqueta, atributo o script
// presente en la respuesta queda como texto visible. No hay dangerouslySetInnerHTML.

export type MarkdownInline =
  | { type: 'text'; value: string }
  | { type: 'code'; value: string }
  | { type: 'strong'; children: MarkdownInline[] }
  | { type: 'em'; children: MarkdownInline[] }
  | { type: 'link'; href: string; children: MarkdownInline[] }

export type MarkdownBlock =
  | { type: 'heading'; level: number; children: MarkdownInline[] }
  | { type: 'paragraph'; children: MarkdownInline[] }
  | { type: 'list'; ordered: boolean; items: MarkdownInline[][] }
  | { type: 'blockquote'; children: MarkdownInline[] }
  | { type: 'code'; language: string | null; value: string }
  | { type: 'table'; header: MarkdownInline[][]; rows: MarkdownInline[][][] }
  | { type: 'hr' }

const SAFE_URL = /^(?:https?:\/\/|mailto:)[^\s<>"'`]+$/i

function parseInline(input: string, depth = 0): MarkdownInline[] {
  if (depth > 4) return [{ type: 'text', value: input }]
  const out: MarkdownInline[] = []
  let text = ''
  const flush = () => {
    if (text) {
      out.push({ type: 'text', value: text })
      text = ''
    }
  }
  let i = 0
  while (i < input.length) {
    const rest = input.slice(i)
    // Código inline: su contenido no se interpreta.
    if (rest.startsWith('`')) {
      const end = input.indexOf('`', i + 1)
      if (end > i + 1) {
        flush()
        out.push({ type: 'code', value: input.slice(i + 1, end) })
        i = end + 1
        continue
      }
    }
    // Enlace: sólo esquemas seguros y sin espacios. Otro destino queda como texto literal.
    if (rest.startsWith('[')) {
      const labelEnd = input.indexOf('](', i + 1)
      const urlEnd = labelEnd === -1 ? -1 : input.indexOf(')', labelEnd + 2)
      if (labelEnd > i + 1 && urlEnd > labelEnd + 2) {
        const href = input.slice(labelEnd + 2, urlEnd).trim()
        if (SAFE_URL.test(href)) {
          flush()
          out.push({ type: 'link', href, children: parseInline(input.slice(i + 1, labelEnd), depth + 1) })
          i = urlEnd + 1
          continue
        }
      }
    }
    // Negrita.
    if (rest.startsWith('**') || rest.startsWith('__')) {
      const marker = rest.slice(0, 2)
      const end = input.indexOf(marker, i + 2)
      if (end > i + 2) {
        flush()
        out.push({ type: 'strong', children: parseInline(input.slice(i + 2, end), depth + 1) })
        i = end + 2
        continue
      }
    }
    // Cursiva. El guion bajo dentro de una palabra (snake_case) no abre cursiva.
    if (rest.startsWith('*') || rest.startsWith('_')) {
      const marker = rest[0]
      const before = i === 0 ? '' : input[i - 1]
      const wordInternal = marker === '_' && /[A-Za-z0-9]/.test(before)
      if (!wordInternal) {
        const end = input.indexOf(marker, i + 1)
        if (end > i + 1) {
          flush()
          out.push({ type: 'em', children: parseInline(input.slice(i + 1, end), depth + 1) })
          i = end + 1
          continue
        }
      }
    }
    text += input[i]
    i += 1
  }
  flush()
  return out
}

const splitTableRow = (line: string) => {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  return trimmed.split('|').map(cell => cell.trim())
}
const isTableSeparator = (line: string) => /^\s*\|?\s*:?-{3,}:?\s*(?:\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(line)

export function parseHiveMarkdown(source: string): MarkdownBlock[] {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
  const blocks: MarkdownBlock[] = []
  let paragraph: string[] = []
  let list: { ordered: boolean; items: string[] } | null = null
  let quote: string[] = []

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: 'paragraph', children: parseInline(paragraph.join('\n')) })
      paragraph = []
    }
  }
  const flushList = () => {
    if (list?.items.length) blocks.push({ type: 'list', ordered: list.ordered, items: list.items.map(item => parseInline(item)) })
    list = null
  }
  const flushQuote = () => {
    if (quote.length) {
      blocks.push({ type: 'blockquote', children: parseInline(quote.join('\n')) })
      quote = []
    }
  }
  const flushAll = () => { flushParagraph(); flushList(); flushQuote() }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const fence = line.match(/^\s*```\s*([A-Za-z0-9_-]+)?\s*$/)
    if (fence) {
      flushAll()
      const code: string[] = []
      i += 1
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        code.push(lines[i])
        i += 1
      }
      blocks.push({ type: 'code', language: fence[1] ?? null, value: code.join('\n') })
      continue
    }
    if (!line.trim()) { flushAll(); continue }

    const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/)
    if (heading) {
      flushAll()
      blocks.push({ type: 'heading', level: heading[1].length, children: parseInline(heading[2]) })
      continue
    }
    if (/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/.test(line)) {
      flushAll()
      blocks.push({ type: 'hr' })
      continue
    }
    // Tabla: cabecera seguida de separador. Sin separador válido no es tabla.
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushAll()
      const header = splitTableRow(line).map(cell => parseInline(cell))
      const rows: MarkdownInline[][][] = []
      i += 2
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]).map(cell => parseInline(cell)))
        i += 1
      }
      i -= 1
      blocks.push({ type: 'table', header, rows })
      continue
    }
    const quoteMatch = line.match(/^\s*>\s?(.*)$/)
    if (quoteMatch) {
      flushParagraph(); flushList()
      quote.push(quoteMatch[1])
      continue
    }
    const unordered = line.match(/^\s*[-*+]\s+(.+)$/)
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/)
    if (unordered || ordered) {
      flushParagraph(); flushQuote()
      const orderedList = Boolean(ordered)
      if (!list || list.ordered !== orderedList) {
        flushList()
        list = { ordered: orderedList, items: [] }
      }
      list.items.push((unordered ?? ordered)![1])
      continue
    }
    flushList(); flushQuote()
    paragraph.push(line)
  }
  flushAll()
  return blocks
}
