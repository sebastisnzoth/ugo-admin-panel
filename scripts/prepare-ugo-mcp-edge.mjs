#!/usr/bin/env node
// Prepare a deployable, self-contained UGO MCP Edge Function without changing
// the canonical mcp/ugo-actions source tree. The generated vendor directory is
// intentionally ignored by Git; run this before every local Edge deploy.
import { mkdir, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const source = join(root, 'mcp/ugo-actions/src')
const destination = join(root, 'supabase/functions/ugo-mcp/vendor/ugo-actions/src')
const marker = 'UGO_MCP_CANONICAL_VENDOR_V1\n'

function withEdgeNodeGlobals(input) {
  const prelude = []
  if (/\bprocess\s*\./.test(input) && !/^import\s+process\s+from\s+["']node:process["']/m.test(input)) {
    prelude.push('import process from "node:process";')
  }
  if (/\bBuffer\s*\./.test(input) && !/node:buffer/.test(input)) {
    prelude.push('import { Buffer } from "node:buffer";')
  }
  return prelude.length ? `${prelude.join('\n')}\n${input}` : input
}

async function main() {
  const entries = (await readdir(source, { withFileTypes: true }))
    .filter(entry => entry.isFile() && entry.name.endsWith('.js'))
    .map(entry => entry.name)
    .sort()
  if (!entries.includes('server.js')) throw new Error('Canonical UGO server.js not found')

  await rm(destination, { recursive: true, force: true })
  await mkdir(destination, { recursive: true })
  for (const name of entries) {
    const input = await readFile(join(source, name), 'utf8')
    // Business logic, matching, service reads, and messaging are copied without
    // rewriting. Only explicit Deno Node-global imports are added when needed.
    await writeFile(join(destination, name), withEdgeNodeGlobals(input))
  }
  const manifest = `${marker}${entries.join('\n')}\n`
  await writeFile(join(destination, 'MANIFEST.txt'), manifest)
  const vendorRoot = dirname(destination)\n  const vendorNodeModules = join(vendorRoot, 'node_modules')\n  await rm(vendorNodeModules, { recursive: true, force: true })\n  await symlink(join(root, 'mcp/ugo-actions/node_modules'), vendorNodeModules, 'junction')\n  console.log(`Prepared ${entries.length} canonical modules in ${destination}`)
  console.log('Generated vendor files are ignored; commit only the source and packaging script.')
}

await main()
