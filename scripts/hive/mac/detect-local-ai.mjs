#!/usr/bin/env node
// Detector de backends de inferencia locales YA instalados: OpenClaw, FreeLLMAPI, Ollama,
// LM Studio, llama.cpp, LocalAI… NO instala, NO actualiza, NO escribe nada y NO lee el
// contenido de sus configuraciones: sólo mira si existen, si hay procesos y qué puertos de
// loopback escuchan.
//
//   node scripts/hive/mac/detect-local-ai.mjs            # inventario
//   node scripts/hive/mac/detect-local-ai.mjs --probe    # + una inferencia mínima por candidato
//   node scripts/hive/mac/detect-local-ai.mjs --out ~/.ugo-hive/state/local-ai.json
//
// Con `--probe` sí se envía UNA petición a cada candidato (loopback, 1 token de respuesta),
// porque «está escuchando» no demuestra «infiere». Nunca se modifica su configuración.

import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

const argv = process.argv.slice(2)
const PROBE = argv.includes('--probe')
const outIndex = argv.indexOf('--out')
const out = outIndex >= 0 ? argv[outIndex + 1] : null
const home = homedir()

const PATTERNS = [
  { name: 'OpenClaw', match: /openclaw/i, config: ['.openclaw', 'Library/Application Support/OpenClaw', '.config/openclaw'] },
  { name: 'FreeLLMAPI', match: /freellmapi|free-llm-api/i, config: ['.freellmapi', '.config/freellmapi', 'Library/Application Support/FreeLLMAPI'] },
  { name: 'Ollama', match: /ollama/i, config: ['.ollama', 'Library/Application Support/Ollama'] },
  { name: 'LM Studio', match: /lm.?studio/i, config: ['.lmstudio', '.cache/lm-studio'] },
  { name: 'llama.cpp', match: /llama[._-]?(cpp|server)|llamafile/i, config: [] },
  { name: 'LocalAI', match: /local-?ai/i, config: ['.localai', '.config/localai'] },
]

const processes = () => {
  const result = spawnSync('ps', ['-axo', 'pid=,comm='], { encoding: 'utf8' })
  if (result.status !== 0) return []
  return result.stdout.split('\n').map(line => line.trim()).filter(Boolean)
    .map(line => {
      const [pid, ...rest] = line.split(/\s+/)
      return { pid: Number(pid), command: rest.join(' ') }
    })
}

const listeners = () => {
  // macOS Catalina: `lsof` viene de serie; si no, `netstat -anv -p tcp`.
  const lsof = spawnSync('lsof', ['-nP', '-iTCP', '-sTCP:LISTEN'], { encoding: 'utf8' })
  const ports = new Map()
  if (lsof.status === 0) {
    for (const line of lsof.stdout.split('\n').slice(1)) {
      const columns = line.split(/\s+/)
      const address = columns[8] ?? ''
      const match = address.match(/:(\d{2,5})$/)
      if (!match) continue
      const host = address.replace(/:(\d{2,5})$/, '')
      const loopback = host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1'
      if (!loopback) continue
      const port = Number(match[1])
      ports.set(port, { port, process: columns[0] ?? '', pid: Number(columns[1]) || null })
    }
    return [...ports.values()]
  }
  // Fallback 2: `ss -ltn` (Linux; en macOS no existe y se salta solo).
  const ss = spawnSync('ss', ['-ltn'], { encoding: 'utf8' })
  if (ss.status === 0) {
    for (const line of ss.stdout.split('\n')) {
      const match = line.match(/127\.0\.0\.1:(\d{2,5})\s/)
      if (!match) continue
      ports.set(Number(match[1]), { port: Number(match[1]), process: 'desconocido', pid: null })
    }
    if (ports.size) return [...ports.values()]
  }
  // Fallback 3: `netstat -an` (macOS usa `127.0.0.1.8123`, Linux `127.0.0.1:8123`).
  for (const args of [['-anv', '-p', 'tcp'], ['-an'], ['-ltn']]) {
    const netstat = spawnSync('netstat', args, { encoding: 'utf8' })
    if (netstat.status !== 0) continue
    for (const line of netstat.stdout.split('\n')) {
      if (!/LISTEN/.test(line)) continue
      const match = line.match(/127\.0\.0\.1[.:](\d{2,5})/)
      if (!match) continue
      ports.set(Number(match[1]), { port: Number(match[1]), process: 'desconocido', pid: null })
    }
    if (ports.size) break
  }
  return [...ports.values()]
}

const openAiModels = async port => {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/v1/models`, { signal: AbortSignal.timeout(1500) })
    if (!response.ok) return { endpoint: '/v1/models', status: response.status, models: [] }
    const body = await response.json().catch(() => ({}))
    const models = Array.isArray(body?.data) ? body.data.map(item => item?.id).filter(Boolean) : []
    return { endpoint: '/v1/models', status: response.status, models: models.slice(0, 10) }
  } catch {
    return null
  }
}

const probeCompletion = async port => {
  try {
    const started = Date.now()
    const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'local', messages: [{ role: 'user', content: 'Respondé sólo: ok' }], max_tokens: 4, stream: false }),
      signal: AbortSignal.timeout(20000),
    })
    const body = await response.json().catch(() => ({}))
    const text = String(body?.choices?.[0]?.message?.content ?? body?.text ?? '').trim()
    return {
      status: response.status,
      latency_ms: Date.now() - started,
      produced_text: text.length > 0,
      chars: text.length,
      // Lo importante: ¿el backend DECLARA coste? Si no, no se puede aprobar como gratis.
      declares_cost: body?.cost !== undefined || body?.usage?.cost !== undefined,
      declared_cost: body?.cost ?? body?.usage?.cost ?? null,
      upstream: body?.upstream ?? body?.provider_upstream ?? null,
    }
  } catch (error) {
    return { error: String(error?.name ?? error).slice(0, 60) }
  }
}

const rows = processes()
const listening = listeners()
const findings = []

for (const pattern of PATTERNS) {
  const running = rows.filter(row => pattern.match.test(row.command))
  const configPaths = pattern.config
    .map(relative => ({ path: join(home, relative), exists: existsSync(join(home, relative)) }))
    .filter(entry => entry.exists)
  if (!running.length && !configPaths.length) continue
  findings.push({
    name: pattern.name,
    running: running.length > 0,
    processes: running.slice(0, 5).map(row => ({ pid: row.pid, command: row.command.slice(0, 120) })),
    config_found: configPaths.map(entry => entry.path),
    config_untouched: true,
  })
}

const candidates = []
for (const listener of listening.sort((a, b) => a.port - b.port)) {
  const models = await openAiModels(listener.port)
  const entry = {
    port: listener.port,
    process: listener.process,
    openai_compatible: Boolean(models && models.status === 200),
    models: models?.models ?? [],
  }
  if (PROBE && entry.openai_compatible) entry.probe = await probeCompletion(listener.port)
  candidates.push(entry)
}

const report = {
  generated_at: new Date().toISOString(),
  platform: process.platform,
  macos_version: process.platform === 'darwin' ? spawnSync('sw_vers', ['-productVersion'], { encoding: 'utf8' }).stdout?.trim() : null,
  installs_nothing: true,
  modifies_nothing: true,
  findings,
  loopback_listeners: candidates,
  probe_sent: PROBE,
  interpretation: {
    none_found: findings.length === 0 && candidates.length === 0,
    guidance: findings.length === 0
      ? 'No se encontró ningún backend local. Instalarlo es una decisión del fundador: este script no instala nada.'
      : 'Se detectaron backends existentes. No se ha modificado su configuración.',
  },
}

if (out) {
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`)
}
console.log(JSON.stringify(report, null, 2))
