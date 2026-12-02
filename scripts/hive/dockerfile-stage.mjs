// Empaquetado del servicio Hive (`hive/console-api/Dockerfile`).
//
// El fallo de Render fue `ERR_MODULE_NOT_FOUND`: `snapshot.mjs` pasó a importar
// `../worker/company-charter.mjs` (titulares canónicos) y el Dockerfile seguía copiando una lista
// fija de archivos del worker. El contenedor compilaba, arrancaba y moría al primer import.
//
// En vez de confiar en que alguien recuerde editar dos listas, este módulo:
//   1. lee las directivas COPY reales del Dockerfile,
//   2. materializa el árbol de la imagen en un directorio temporal,
//   3. calcula el cierre de imports relativos desde el punto de entrada declarado en CMD,
//   4. informa qué archivo del cierre NO está en la imagen.
//
// Se usa desde la prueba (`tests/hive/console-api-packaging.test.mjs`) y desde la CLI:
//
//   node scripts/hive/dockerfile-stage.mjs --check
//
// No hay docker en el entorno de trabajo: esto verifica la lista de empaquetado, no el motor de
// contenedores, y se declara así en el informe.

import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'

/** Directivas COPY del Dockerfile, con sus fuentes y destino (sin el flag --chown). */
export function parseCopyDirectives(dockerfile) {
  const directives = []
  for (const rawLine of readFileSync(dockerfile, 'utf8').split('\n')) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    if (!/^COPY\s/i.test(line)) continue
    const parts = line.split(/\s+/).slice(1).filter(part => !part.startsWith('--'))
    if (parts.length < 2) continue
    const destination = parts.pop()
    directives.push({ sources: parts, destination })
  }
  return directives
}

/** Ruta del punto de entrada declarado en CMD (`["node","..."]`). */
export function entryPoint(dockerfile) {
  const text = readFileSync(dockerfile, 'utf8')
  const json = text.match(/^CMD\s+\[([^\]]+)\]\s*$/m)
  if (!json) return null
  const args = json[1].split(',').map(part => part.trim().replace(/^"|"$/g, ''))
  const script = args.find(arg => /\.mjs$|\.js$/.test(arg))
  return script || null
}

function walk(root, current = root, files = []) {
  for (const entry of readdirSync(current, { withFileTypes: true })) {
    const full = join(current, entry.name)
    if (entry.isDirectory()) walk(root, full, files)
    else files.push(relative(root, full).split(sep).join('/'))
  }
  return files
}

/**
 * Materializa en `dest` el árbol que vería el contenedor: las mismas fuentes y destinos que el
 * Dockerfile, con el contexto de build en la raíz del repositorio.
 */
export function stageImage({ dockerfile = 'hive/console-api/Dockerfile', root = process.cwd(), dest }) {
  mkdirSync(dest, { recursive: true })
  const staged = []
  for (const directive of parseCopyDirectives(dockerfile)) {
    const asDirectory = directive.destination.endsWith('/') || directive.sources.length > 1
    for (const source of directive.sources) {
      const absolute = resolve(root, source)
      if (!existsSync(absolute)) throw new Error(`COPY_SOURCE_MISSING: ${source}`)
      const isDirectory = statSync(absolute).isDirectory()
      // Docker copia el CONTENIDO de un directorio dentro del destino; un archivo suelto va al
      // destino tal cual (o dentro de él cuando el destino termina en `/`).
      const targetBase = isDirectory
        ? directive.destination
        : asDirectory
          ? join(directive.destination, source.split('/').filter(Boolean).pop())
          : directive.destination
      if (isDirectory) {
        for (const file of walk(absolute)) {
          const target = join(dest, targetBase, file)
          mkdirSync(dirname(target), { recursive: true })
          copyFileSync(join(absolute, file), target)
          staged.push(`${targetBase}/${file}`)
        }
      } else {
        const target = join(dest, targetBase)
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(absolute, target)
        staged.push(targetBase.replace(/^\.\//, ''))
      }
    }
  }
  const normalise = path => path.split(sep).join('/').replace(/^\.\//, '').replace(/\/{2,}/g, '/')
  return staged.map(normalise)
}

const IMPORT_PATTERNS = [
  /(?:^|\s)from\s+['"](\.{1,2}\/[^'"]+)['"]/g,
  /(?:^|\s)import\s+['"](\.{1,2}\/[^'"]+)['"]/g,
  /import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)/g,
  /export\s+(?:\*|\{[^}]*\})\s+from\s+['"](\.{1,2}\/[^'"]+)['"]/g,
]

function resolveSpecifier(fromFile, specifier) {
  const base = resolve(dirname(fromFile), specifier)
  for (const candidate of [base, `${base}.mjs`, `${base}.js`, join(base, 'index.mjs'), join(base, 'index.js')]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate
  }
  return null
}

/** Cierre de imports relativos desde `entry` (absoluto). Devuelve rutas absolutas y los rotos. */
export function importClosure(entry) {
  const seen = new Set()
  const broken = []
  const queue = [resolve(entry)]
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file)) continue
    seen.add(file)
    const source = readFileSync(file, 'utf8')
    for (const pattern of IMPORT_PATTERNS) {
      pattern.lastIndex = 0
      for (const match of source.matchAll(pattern)) {
        const resolved = resolveSpecifier(file, match[1])
        if (!resolved) broken.push({ file, specifier: match[1] })
        else if (!seen.has(resolved)) queue.push(resolved)
      }
    }
  }
  return { files: [...seen], broken }
}

/**
 * Archivos del cierre de imports que no llegarían al contenedor. `stagedPaths` son rutas
 * relativas a la raíz del repositorio, tal como las devuelve `stageImage`.
 */
export function missingFromStage({ entry, root = process.cwd(), stagedPaths }) {
  const staged = new Set(stagedPaths)
  const { files, broken } = importClosure(entry)
  const missing = files
    .map(file => relative(root, file).split(sep).join('/'))
    .filter(path => !staged.has(path))
  return { missing, broken, closure: files.length }
}

if (process.argv[1] && process.argv[1].endsWith('dockerfile-stage.mjs') && process.argv.includes('--check')) {
  const dockerfile = 'hive/console-api/Dockerfile'
  const dest = join(process.cwd(), '.tmp', 'image-stage')
  const entry = entryPoint(dockerfile)
  if (!entry) {
    console.error('CMD sin punto de entrada: no se puede verificar el empaquetado')
    process.exit(2)
  }
  const stagedPaths = stageImage({ dockerfile, dest })
  const report = missingFromStage({ entry, root: process.cwd(), stagedPaths })
  console.log(`punto de entrada: ${entry}`)
  console.log(`archivos copiados: ${stagedPaths.length} · cierre de imports: ${report.closure}`)
  if (report.broken.length) {
    for (const item of report.broken) console.log(`IMPORT_ROTO ${relative(process.cwd(), item.file)} → ${item.specifier}`)
  }
  for (const path of report.missing) console.log(`FALTA_EN_LA_IMAGEN ${path}`)
  process.exit(report.missing.length || report.broken.length ? 1 : 0)
}
