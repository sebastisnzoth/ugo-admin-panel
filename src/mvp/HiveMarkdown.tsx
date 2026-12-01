import React from 'react'
import { parseHiveMarkdown, type MarkdownBlock, type MarkdownInline } from './hiveMarkdown'

function Inline({ children }: { children: MarkdownInline[] }) {
  return <>{children.map((node, index) => {
    const key = `${node.type}-${index}`
    if (node.type === 'text') return <React.Fragment key={key}>{node.value}</React.Fragment>
    if (node.type === 'code') return <code key={key}>{node.value}</code>
    if (node.type === 'strong') return <strong key={key}><Inline children={node.children} /></strong>
    if (node.type === 'em') return <em key={key}><Inline children={node.children} /></em>
    return <a key={key} href={node.href} target="_blank" rel="noreferrer noopener"><Inline children={node.children} /></a>
  })}</>
}

function Block({ block }: { block: MarkdownBlock }) {
  if (block.type === 'heading') {
    const Tag = `h${Math.min(6, Math.max(1, block.level))}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
    return <Tag><Inline children={block.children} /></Tag>
  }
  if (block.type === 'paragraph') return <p><Inline children={block.children} /></p>
  if (block.type === 'list') {
    const Tag = block.ordered ? 'ol' : 'ul'
    return <Tag>{block.items.map((item, index) => <li key={index}><Inline children={item} /></li>)}</Tag>
  }
  if (block.type === 'blockquote') return <blockquote><Inline children={block.children} /></blockquote>
  if (block.type === 'code') return <pre><code>{block.value}</code></pre>
  if (block.type === 'hr') return <hr />
  return (
    <div className="ugo-hive-markdown-table">
      <table>
        <thead><tr>{block.header.map((cell, index) => <th key={index}><Inline children={cell} /></th>)}</tr></thead>
        <tbody>{block.rows.map((row, rowIndex) => (
          <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}><Inline children={cell} /></td>)}</tr>
        ))}</tbody>
      </table>
    </div>
  )
}

/** Renderiza la respuesta de Hugo sin interpretar HTML ni ejecutar contenido. */
export function SafeMarkdown({ text }: { text: string }) {
  return <div className="ugo-hive-markdown">{parseHiveMarkdown(text).map((block, index) => <Block key={index} block={block} />)}</div>
}
