#!/usr/bin/env bash
# UGO Hive · instalador único de la etapa 15, paso 1 (macOS Catalina / Linux).
#
# Qué instala: SÓLO los módulos de planificación/autorización de esta etapa:
#   company-authorization.mjs (nuevo), company-transition.mjs (nuevo),
#   company-mission.mjs y company-recovery.mjs (actualizados para distinguir rotación de bloqueo)
#   y sus dependencias puras de planificación (company-charter.mjs, department-plan.mjs, department-router.mjs).
#
# Qué NO toca, jamás: worker.mjs, config.mjs, providers.mjs, judge.mjs, sentinel.mjs, db.mjs,
# team-adapter.mjs, harness-provider.mjs, los scripts de arranque, la captura de identidad de la
# etapa 14 ni la configuración local. Esos archivos son los que hacen funcionar el runtime real.
#
# Guarda nueva respecto de la etapa 12: si un archivo que este instalador reemplaza YA EXISTE en
# el runtime y su huella no coincide con la versión de la que partió la etapa (ni con la nueva),
# entonces alguien lo adaptó en la máquina. En ese caso el instalador se NIEGA
# (`ADAPTACION_LOCAL_DETECTADA`) y no escribe nada: esas adaptaciones son las que hacen funcionar
# el runtime y no se pisan con versiones del repositorio.
#
# Garantías:
#   · sin `--apply` no cambia nada (modo seco, imprime el plan);
#   · antes de copiar hace un respaldo con manifiesto y huellas;
#   · después de copiar verifica `node --check` de cada archivo y ejecuta un humo real;
#   · si algo falla, restaura automáticamente lo respaldado y sale con error;
#   · `--rollback <stamp>` deshace una instalación concreta, verificando huellas.
#
# Uso:
#   bash hive/runtime/install-stage15-authorization-catalina.sh            # seco
#   bash hive/runtime/install-stage15-authorization-catalina.sh --apply    # instala
#   bash hive/runtime/install-stage15-authorization-catalina.sh --rollback 20261202-181500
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
STAGE15_FILES=(
  "company-authorization.mjs"
  "company-transition.mjs"
  "company-mission.mjs"
  "company-recovery.mjs"
  # Dependencias de planificación puras: sin ellas los módulos no importan. No son runtime, no
  # son adaptadores y no hablan con la red ni con la base.
  "company-charter.mjs"
  "department-plan.mjs"
  "department-router.mjs"
)

# Archivos protegidos: si alguno apareciera en la lista de copia, el instalador se detiene.
PROTECTED_FILES=(
  "worker.mjs" "config.mjs" "providers.mjs" "judge.mjs" "sentinel.mjs" "db.mjs"
  "team-adapter.mjs" "harness-provider.mjs" "run.sh" "run-worker-team.sh"
  "stage13-rotating-worker.mjs" "stage14-native-identity.mjs" "identity-capture.mjs"
)

# Huella de la versión de la que PARTE la etapa 15 (commit 6e7304b1 del repositorio) para los
# archivos que el runtime ya podía tener instalados. Si el archivo del runtime no coincide con
# esta base NI con la nueva versión, hay una adaptación local y no se toca.
BASELINE_FILE="${UGO_HIVE_BASELINE_FILE:-}"

baseline_hash() {
  # Permite fijar la base desde un archivo `nombre huella` (lo usan las pruebas del instalador).
  # En el uso real se usa el mapa incrustado del commit 6e7304b1, sin archivo externo.
  if [ -n "$BASELINE_FILE" ] && [ -f "$BASELINE_FILE" ]; then
    awk -v name="$1" '$1 == name { print $2; exit }' "$BASELINE_FILE"
    return 0
  fi
  case "$1" in
    company-mission.mjs)  echo "2a7a415c0a935a417ca1a4a042f244a8446eade61771e665103768f7f4151ff5" ;;
    company-recovery.mjs) echo "0ae75d9c148d4cea054161855229823f7d22ad33120fbb8b24c46ea3a626b0a5" ;;
    company-charter.mjs)  echo "9c7769cc2c9344f166f483c13de898e0d331b42d6a5d52a373fe62d3e8a800c0" ;;
    department-plan.mjs)  echo "b63eb358d16547a4329641c50f03dd8f72aaa95fda20f0df4099522d818810ff" ;;
    department-router.mjs) echo "0ef0ee88169e0f938e44d02486a9cf8a4bc70329e347296cdb6dc3e576e6e3e0" ;;
    *) echo "" ;;
  esac
}

log() { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

hash_of() { shasum -a 256 "$1" 2>/dev/null | awk '{print $1}'; }

[ -d "$RUNTIME_DIR" ] || fail "RUNTIME_DIR_NO_EXISTE: $RUNTIME_DIR"
[ -f "$RUNTIME_DIR/worker.mjs" ] || fail "RUNTIME_SIN_WORKER: $RUNTIME_DIR no parece el runtime real"

for file in "${STAGE15_FILES[@]}"; do
  [ -f "$REPO_ROOT/hive/worker/$file" ] || fail "MODULO_FUENTE_AUSENTE: hive/worker/$file"
  for protected in "${PROTECTED_FILES[@]}"; do
    if [ "$file" = "$protected" ]; then fail "LISTA_DE_COPIA_INSEGURA: $file está protegido"; fi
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
ADAPTED=()
for file in "${STAGE15_FILES[@]}"; do
  source_hash="$(hash_of "$REPO_ROOT/hive/worker/$file")"
  if [ -f "$RUNTIME_DIR/$file" ]; then
    installed_hash="$(hash_of "$RUNTIME_DIR/$file")"
    if [ "$installed_hash" = "$source_hash" ]; then
      UNCHANGED+=("$file")
      continue
    fi
    base="$(baseline_hash "$file")"
    if [ -n "$base" ] && [ "$installed_hash" != "$base" ]; then
      ADAPTED+=("$file")
      continue
    fi
  fi
  PLANNED+=("$file")
done

log "UGO Hive · etapa 15 (paso 1) · instalador"
log "runtime: $RUNTIME_DIR"
log "respaldo: $BACKUP_ROOT"
log "módulos a copiar: ${#PLANNED[@]} (${PLANNED[*]:-ninguno})"
log "módulos ya idénticos: ${#UNCHANGED[@]} (${UNCHANGED[*]:-ninguno})"
log "adaptaciones locales detectadas: ${#ADAPTED[@]} (${ADAPTED[*]:-ninguna})"
log "protegidos (no se tocan): ${PROTECTED_FILES[*]}"

if [ ${#ADAPTED[@]} -gt 0 ]; then
  fail "ADAPTACION_LOCAL_DETECTADA: ${ADAPTED[*]} no coincide con la base de la etapa ni con la versión nueva. No se escribe nada: reconcilia a mano (o mueve el archivo) y vuelve a ejecutar."
fi

if [ "$MODE" = "dry-run" ]; then
  log "MODO SECO: no se modificó nada. Repetir con --apply para instalar."
  exit 0
fi
if [ ${#PLANNED[@]} -eq 0 ]; then
  log "NADA_QUE_HACER: el runtime ya tiene estos módulos."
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

SMOKE_OUTPUT="$("$NODE_BIN" "$REPO_ROOT/hive/runtime/stage15-smoke.mjs" "$RUNTIME_DIR" 2>&1)" || rollback_now "SMOKE_FAILED: $SMOKE_OUTPUT"
log "SMOKE_OK $SMOKE_OUTPUT"

printf '%s\n' "$STAMP" > "$BACKUP_DIR/INSTALLED"
log "INSTALACION_OK stamp=$STAMP"
log "rollback: bash $REPO_ROOT/hive/runtime/install-stage15-authorization-catalina.sh --rollback $STAMP"
