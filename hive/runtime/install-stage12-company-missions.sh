#!/usr/bin/env bash
# UGO Hive · instalador único de la etapa 12 en el runtime local (macOS Catalina / Linux).
#
# Qué instala: SÓLO los módulos nuevos de esta etapa (enrutamiento, recuperación, persistencia).
# Qué NO toca, jamás: worker.mjs, config.mjs, providers.mjs, judge.mjs, sentinel.mjs, db.mjs,
# team-adapter.mjs, harness-provider.mjs, los scripts de arranque ni la configuración local.
# Esos archivos fueron restaurados desde el respaldo del operador y son los que hacen funcionar
# el runtime real; reemplazarlos por las versiones genéricas del repositorio lo rompería.
#
# Garantías:
#   · sin `--apply` no cambia nada (modo seco, imprime el plan);
#   · antes de copiar hace un respaldo con manifiesto y huellas;
#   · después de copiar verifica `node --check` de cada archivo y ejecuta un humo real;
#   · si algo falla, restaura automáticamente lo respaldado y sale con error;
#   · `--rollback <stamp>` deshace una instalación concreta, verificando huellas.
#
# Uso:
#   bash hive/runtime/install-stage12-company-missions.sh            # seco
#   bash hive/runtime/install-stage12-company-missions.sh --apply    # instala
#   bash hive/runtime/install-stage12-company-missions.sh --rollback 20261201-120000
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUNTIME_DIR="${UGO_HIVE_RUNTIME_DIR:-$HOME/.ugo-hive/runtime-team/hive/worker}"
BACKUP_ROOT="${UGO_HIVE_BACKUP_ROOT:-$HOME/.ugo-hive/backups}"
NODE_BIN="${NODE_BIN:-node}"
MODE="dry-run"
ROLLBACK_STAMP=""

while [ $# -gt 0 ]; do
  case "$1" in
    --apply) MODE="apply" ;;
    --rollback) MODE="rollback"; ROLLBACK_STAMP="${2:-}"; shift ;;
    --runtime-dir) RUNTIME_DIR="${2:-}"; shift ;;
    --backup-root) BACKUP_ROOT="${2:-}"; shift ;;
    --node) NODE_BIN="${2:-}"; shift ;;
    -h|--help) sed -n '2,30p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "ARGUMENTO_DESCONOCIDO: $1" >&2; exit 2 ;;
  esac
  shift
done

# Módulos de esta etapa. Lista cerrada: lo que no está aquí no se copia.
STAGE12_FILES=(
  "company-routing.mjs"
  "company-recovery.mjs"
  "company-persistence.mjs"
)

# Archivos protegidos: si alguno apareciera en la lista de copia, el instalador se detiene.
PROTECTED_FILES=(
  "worker.mjs" "config.mjs" "providers.mjs" "judge.mjs" "sentinel.mjs" "db.mjs"
  "team-adapter.mjs" "harness-provider.mjs" "run.sh" "run-worker-team.sh"
)

log() { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

hash_of() { shasum -a 256 "$1" 2>/dev/null | awk '{print $1}'; }

[ -d "$RUNTIME_DIR" ] || fail "RUNTIME_DIR_NO_EXISTE: $RUNTIME_DIR"
[ -f "$RUNTIME_DIR/worker.mjs" ] || fail "RUNTIME_SIN_WORKER: $RUNTIME_DIR no parece el runtime real"

for file in "${STAGE12_FILES[@]}"; do
  [ -f "$REPO_ROOT/hive/worker/$file" ] || fail "MODULO_FUENTE_AUSENTE: hive/worker/$file"
  for protected in "${PROTECTED_FILES[@]}"; do
    [ "$file" = "$protected" ] && fail "LISTA_DE_COPIA_INSEGURA: $file está protegido"
  done
done

# ── Rollback ────────────────────────────────────────────────────────────────────────────────
if [ "$MODE" = "rollback" ]; then
  [ -n "$ROLLBACK_STAMP" ] || fail "FALTA_STAMP: --rollback <stamp>"
  manifest="$BACKUP_ROOT/$ROLLBACK_STAMP/manifest.txt"
  [ -f "$manifest" ] || fail "MANIFIESTO_AUSENTE: $manifest"
  restored=0
  while IFS=' ' read -r name hash source; do
    [ -n "$name" ] || continue
    if [ "$source" = "ABSENT" ]; then
      # El archivo no existía antes de instalar: se retira lo instalado.
      rm -f "$RUNTIME_DIR/$name"
    else
      cp -p "$BACKUP_ROOT/$ROLLBACK_STAMP/$name" "$RUNTIME_DIR/$name"
      [ "$(hash_of "$RUNTIME_DIR/$name")" = "$hash" ] || fail "ROLLBACK_HASH_MISMATCH: $name"
    fi
    restored=$((restored + 1))
  done < "$manifest"
  log "ROLLBACK_OK stamp=$ROLLBACK_STAMP restored=$restored runtime=$RUNTIME_DIR"
  exit 0
fi

# ── Plan ───────────────────────────────────────────────────────────────────────────────────
PLANNED=()
UNCHANGED=()
for file in "${STAGE12_FILES[@]}"; do
  if [ -f "$RUNTIME_DIR/$file" ] && [ "$(hash_of "$RUNTIME_DIR/$file")" = "$(hash_of "$REPO_ROOT/hive/worker/$file")" ]; then
    UNCHANGED+=("$file")
  else
    PLANNED+=("$file")
  fi
done

log "UGO Hive · etapa 12 · instalador"
log "runtime: $RUNTIME_DIR"
log "respaldo: $BACKUP_ROOT"
log "módulos a copiar: ${#PLANNED[@]} (${PLANNED[*]:-ninguno})"
log "módulos ya idénticos: ${#UNCHANGED[@]} (${UNCHANGED[*]:-ninguno})"
log "protegidos (no se tocan): ${PROTECTED_FILES[*]}"

if [ "$MODE" = "dry-run" ]; then
  log "MODO SECO: no se modificó nada. Repetir con --apply para instalar."
  exit 0
fi

# ── Respaldo ───────────────────────────────────────────────────────────────────────────────
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
mkdir -p "$BACKUP_DIR"
: > "$BACKUP_DIR/manifest.txt"
for file in "${PLANNED[@]}"; do
  if [ -f "$RUNTIME_DIR/$file" ]; then
    cp -p "$RUNTIME_DIR/$file" "$BACKUP_DIR/$file"
    printf '%s %s %s\n' "$file" "$(hash_of "$RUNTIME_DIR/$file")" "PRESENT" >> "$BACKUP_DIR/manifest.txt"
  else
    printf '%s %s %s\n' "$file" "-" "ABSENT" >> "$BACKUP_DIR/manifest.txt"
  fi
done
log "RESPALDO_OK $BACKUP_DIR"

rollback_now() {
  local reason="$1"
  while IFS=' ' read -r name hash source; do
    [ -n "$name" ] || continue
    if [ "$source" = "ABSENT" ]; then rm -f "$RUNTIME_DIR/$name"; else cp -p "$BACKUP_DIR/$name" "$RUNTIME_DIR/$name"; fi
  done < "$BACKUP_DIR/manifest.txt"
  printf 'ROLLBACK_AUTOMATICO: %s (respaldo %s)\n' "$reason" "$STAMP" >&2
  exit 1
}

# ── Copia + verificación ──────────────────────────────────────────────────────────────────
for file in "${PLANNED[@]}"; do
  cp "$REPO_ROOT/hive/worker/$file" "$RUNTIME_DIR/$file"
  "$NODE_BIN" --check "$RUNTIME_DIR/$file" >/dev/null 2>&1 || rollback_now "SYNTAX_CHECK_FAILED:$file"
  log "COPIADO_OK $file"
done

SMOKE_OUTPUT="$("$NODE_BIN" "$REPO_ROOT/hive/runtime/stage12-smoke.mjs" "$RUNTIME_DIR" 2>&1)" || rollback_now "SMOKE_FAILED: $SMOKE_OUTPUT"
log "SMOKE_OK $SMOKE_OUTPUT"

printf '%s\n' "$STAMP" > "$BACKUP_DIR/INSTALLED"
log "INSTALACION_OK stamp=$STAMP"
log "rollback: bash $REPO_ROOT/hive/runtime/install-stage12-company-missions.sh --rollback $STAMP"
