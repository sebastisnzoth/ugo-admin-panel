#!/usr/bin/env bash
# UGO Hive · etapa 15, paso 5 · instalación INCREMENTAL de la captura nativa de identidad.
#
# Qué instala (y nada más):
#   · hive/runtime/stage15-native-capture.mjs        captura + veredicto de procedencia
#   · hive/worker/company-native-identity.mjs        puente worker↔captura
#   · perfiles-instalados.json                       registro {department_id,key,revision,sha256}
#                                                    calculado desde los archivos de definición
#
# Qué NO hace a propósito:
#   · no modifica `worker.mjs` (la integración se muestra para que el operador la confirme);
#   · no escribe en la base, no habla con Harness y no inventa procedencia;
#   · no activa identidad VERIFIED: eso exige un `spawn_teammate` real con procedencia del
#     transporte, que sólo existe cuando el runtime lo emite.
#
# Modos:
#   --check                 verifica el estado (no escribe). Sale 1 si falta algo.
#   --install [--profiles D] instala módulos + registro, con respaldo previo.
#   --rollback DIR          restaura el respaldo DIR y elimina lo instalado.
#
# Variables: UGO_RUNTIME_ROOT (por defecto $HOME/.ugo-hive/runtime-team) · UGO_BACKUP_ROOT
#            (por defecto $HOME/.ugo-hive/backups) · UGO_PROFILE_DIR (definiciones de perfil)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="$(cd "$HERE/../.." && pwd)"
RUNTIME_ROOT="${UGO_RUNTIME_ROOT:-$HOME/.ugo-hive/runtime-team}"
BACKUP_ROOT="${UGO_BACKUP_ROOT:-$HOME/.ugo-hive/backups}"
PROFILE_DIR="${UGO_PROFILE_DIR:-}"

WORKER_DIR="$RUNTIME_ROOT/hive/worker"
CAPTURE_TARGET="$RUNTIME_ROOT/hive/runtime/stage15-native-capture.mjs"
BRIDGE_TARGET="$WORKER_DIR/company-native-identity.mjs"
REGISTRY_NAME="perfiles-instalados.json"

MODE="check"
ROLLBACK_DIR=""
while [ $# -gt 0 ]; do
  case "$1" in
    --check) MODE="check" ;;
    --install) MODE="install" ;;
    --rollback)
      MODE="rollback"
      if [ $# -lt 2 ]; then echo "FALTA_DIRECTORIO_DE_RESPALDO" >&2; exit 2; fi
      ROLLBACK_DIR="$2"; shift ;;
    --profiles)
      if [ $# -lt 2 ]; then echo "FALTA_DIRECTORIO_DE_PERFILES" >&2; exit 2; fi
      PROFILE_DIR="$2"; shift ;;
    -h|--help) sed -n '1,40p' "$0"; exit 0 ;;
    *) echo "ARGUMENTO_DESCONOCIDO $1" >&2; exit 2 ;;
  esac
  shift
done

digest() { sha256sum "$1" | cut -d' ' -f1; }

protected_hashes() {
  local dir="$1" file
  for file in worker.mjs judge.mjs providers.mjs harness-provider.mjs team-adapter.mjs sentinel.mjs config.mjs db.mjs; do
    if [ -f "$dir/$file" ]; then digest "$dir/$file"; fi
  done | sort
}

build_registry() {
  local out="$1"
  node - "$PROFILE_DIR" "$out" <<'NODE'
const fs = require('node:fs')
const path = require('node:path')
const { createHash } = require('node:crypto')
const [dir, out] = process.argv.slice(2)
const files = fs.readdirSync(dir).filter(name => /\.(md|txt|json)$/i.test(name)).sort()
const profiles = []
for (const name of files) {
  const body = fs.readFileSync(path.join(dir, name))
  const text = body.toString('utf8')
  const key = /knowledge_key["':\s]+([A-Za-z0-9_.:-]+)/.exec(text)?.[1] ?? path.basename(name, path.extname(name))
  const revision = Number(/revision["':\s]+([0-9]{1,6})/.exec(text)?.[1] ?? '0') || null
  const departmentId = Number(/department_id["':\s]+([0-9]{1,6})/.exec(text)?.[1] ?? '0') || null
  if (!revision || !departmentId) throw new Error(`PERFIL_SIN_REVISION_O_DEPARTAMENTO ${name}`)
  profiles.push({ department_id: departmentId, key, revision, source: name, definition_sha256: createHash('sha256').update(body).digest('hex') })
}
if (!profiles.length) throw new Error('SIN_PERFILES')
fs.writeFileSync(out, JSON.stringify({ version: 'profiles-installed-v1', profiles }, null, 2) + '\n')
console.log(`perfiles registrados: ${profiles.length}`)
NODE
}

registry_target() { echo "$WORKER_DIR/$REGISTRY_NAME"; }

check() {
  local missing=0
  [ -d "$WORKER_DIR" ] || { echo "FALTA_RUNTIME $WORKER_DIR"; return 1; }
  [ -f "$CAPTURE_TARGET" ] || { echo "FALTA_CAPTURA $CAPTURE_TARGET"; missing=1; }
  [ -f "$BRIDGE_TARGET" ] || { echo "FALTA_PUENTE $BRIDGE_TARGET"; missing=1; }
  if [ -f "$(registry_target)" ]; then
    node -e 'const r=require(process.argv[1]);if(!Array.isArray(r.profiles)||!r.profiles.length)process.exit(1);console.log("registro de perfiles: "+r.profiles.length)' "$(registry_target)" || { echo "REGISTRO_INVALIDO"; missing=1; }
  else echo "FALTA_REGISTRO $(registry_target)"; missing=1; fi
  # El worker tiene que seguir siendo el instalado: la captura no lo reemplaza.
  node --check "$WORKER_DIR/worker.mjs" 2>/dev/null || { echo "WORKER_INVALIDO"; missing=1; }
  if [ "$missing" -eq 0 ]; then echo "ESTADO_INSTALADO"; return 0; fi
  return 1
}

install() {
  [ -d "$WORKER_DIR" ] || { echo "FALTA_RUNTIME $WORKER_DIR" >&2; exit 3; }
  [ -n "$PROFILE_DIR" ] || { echo "FALTA --profiles O UGO_PROFILE_DIR" >&2; exit 2; }
  [ -d "$PROFILE_DIR" ] || { echo "DIRECTORIO_DE_PERFILES_INEXISTENTE $PROFILE_DIR" >&2; exit 2; }
  node --check "$REPO/hive/runtime/stage15-native-capture.mjs"
  node --check "$REPO/hive/worker/company-native-identity.mjs"

  local stamp backup
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  backup="$BACKUP_ROOT/stage15-native-identity-$stamp"
  mkdir -p "$backup"
  echo "respaldo: $backup"
  protected_hashes "$WORKER_DIR" > "$backup/protected-before.sha256"

  for file in worker.mjs judge.mjs providers.mjs harness-provider.mjs team-adapter.mjs sentinel.mjs config.mjs db.mjs; do
    if [ -f "$WORKER_DIR/$file" ]; then cp -p "$WORKER_DIR/$file" "$backup/$file"; fi
  done
  for file in "$BRIDGE_TARGET" "$CAPTURE_TARGET"; do
    if [ -f "$file" ]; then cp -p "$file" "$backup/$(basename "$file")"; fi
  done
  if [ -f "$(registry_target)" ]; then cp -p "$(registry_target)" "$backup/$REGISTRY_NAME"; fi
  printf '%s\n' "$CAPTURE_TARGET" "$BRIDGE_TARGET" "$(registry_target)" > "$backup/installed.paths"

  mkdir -p "$(dirname "$CAPTURE_TARGET")"
  cp "$REPO/hive/runtime/stage15-native-capture.mjs" "$CAPTURE_TARGET"
  cp "$REPO/hive/worker/company-native-identity.mjs" "$BRIDGE_TARGET"
  build_registry "$(registry_target)" || { echo "REGISTRO_FALLIDO" >&2; rollback "$backup"; exit 4; }

  protected_hashes "$WORKER_DIR" > "$backup/protected-after.sha256"
  if ! diff -q "$backup/protected-before.sha256" "$backup/protected-after.sha256" >/dev/null; then
    echo "PROTEGIDOS_MODIFICADOS" >&2
    rollback "$backup"
    exit 5
  fi
  node --check "$CAPTURE_TARGET" && node --check "$BRIDGE_TARGET"
  check
  cat <<EOF

integración pendiente en $WORKER_DIR/worker.mjs (3 líneas, a confirmar por el operador):
  import { bindNativeIdentity, identityCapturePayload } from './company-native-identity.mjs'
  const nativeIdentity = bindNativeIdentity({ job, task: planContext.task, authorization: planContext.authorization, source: result, profiles: (await import('./${REGISTRY_NAME}', { with: { type: 'json' } })).default.profiles })
  ...identityCapturePayload(nativeIdentity)   // se anexa al resultado del trabajo

Para deshacer: $0 --rollback $backup
EOF
}

rollback() {
  local dir="$1"
  [ -d "$dir" ] || { echo "RESPALDO_INEXISTENTE $dir" >&2; exit 2; }
  [ -f "$dir/installed.paths" ] || { echo "RESPALDO_INCOMPLETO $dir" >&2; exit 2; }
  while IFS= read -r target; do
    [ -n "$target" ] || continue
    local name
    name="$(basename "$target")"
    if [ -f "$dir/$name" ]; then cp -p "$dir/$name" "$target"; else rm -f "$target"; fi
  done < "$dir/installed.paths"
  for file in worker.mjs judge.mjs providers.mjs harness-provider.mjs team-adapter.mjs sentinel.mjs config.mjs db.mjs; do
    if [ -f "$dir/$file" ]; then cp -p "$dir/$file" "$WORKER_DIR/$file"; fi
  done
  echo "RESTAURADO $dir"
}

case "$MODE" in
  check) check ;;
  install) install ;;
  rollback) rollback "$ROLLBACK_DIR" ;;
esac
