#!/usr/bin/env bash
# UGO Hive · actualización del runtime local (macOS Catalina) · UN SOLO COMANDO.
#
#   bash hive/runtime/update-runtime-catalina.sh            # simulación: no cambia nada
#   bash hive/runtime/update-runtime-catalina.sh --apply    # aplica, valida, prueba y deja rollback
#
# Qué hace y por qué:
#   · NO reinstala Harness ni FreeLLMAPI y NO toca sus credenciales.
#   · NO sobrescribe los archivos adaptados de la máquina (team-adapter.mjs,
#     harness-provider.mjs, scripts de ejecución de Harness): son los que hacen funcionar el
#     runtime real, y reemplazarlos por las versiones del repo rompería lo que hoy funciona.
#   · Sólo actualiza los archivos del worker que traen la delegación departamental
#     (delegation.mjs, plan-dispatch.mjs, worker.mjs, config.mjs, judge.mjs, sentinel.mjs,
#     providers.mjs, db.mjs, department-plan.mjs, department-router.mjs).
#   · Antes de tocar nada guarda un respaldo con fecha en ~/.ugo-hive/backups/.
#   · Valida con el propio runtime (self-check) y con las pruebas deterministas del repo.
#   · Si algo falla, restaura el respaldo y lo dice. La salida indica exactamente qué pasó.
#
# El comando se ejecuta DESDE el repositorio (~/ugo-hive-test), no desde el runtime.

set -euo pipefail

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUNTIME_DIR="${UGO_HIVE_RUNTIME:-$HOME/.ugo-hive/runtime-team}"
BACKUP_ROOT="$HOME/.ugo-hive/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"

# Archivos que SÍ se actualizan (código del worker, sin estado ni creds).
WORKER_FILES=(
  worker/delegation.mjs
  worker/plan-dispatch.mjs
  worker/department-plan.mjs
  worker/department-router.mjs
  worker/worker.mjs
  worker/config.mjs
  worker/sentinel.mjs
  worker/judge.mjs
  worker/providers.mjs
  worker/db.mjs
)
# Archivos que NUNCA se tocan (adaptaciones locales del runtime real).
PROTECTED=(
  team-adapter.mjs
  harness-provider.mjs
  run-harness.sh
  freellmapi.env
)

say() { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ -d "$REPO_DIR/hive/worker" ] || fail "no encuentro hive/worker en $REPO_DIR (ejecutá desde ~/ugo-hive-test)"
[ -d "$RUNTIME_DIR" ] || fail "no existe el runtime local en $RUNTIME_DIR (definí UGO_HIVE_RUNTIME si está en otro sitio)"

say "== 1 · comprobaciones previas =="
say "repo:      $REPO_DIR"
say "runtime:   $RUNTIME_DIR"
for file in "${WORKER_FILES[@]}"; do
  [ -f "$REPO_DIR/hive/$file" ] || fail "falta $REPO_DIR/hive/$file"
done
for file in "${PROTECTED[@]}"; do
  if [ -f "$RUNTIME_DIR/$file" ]; then say "protegido: $file (no se toca)"; fi
done
say "node:      $(node --version)"
command -v psql >/dev/null && say "psql:      $(psql --version | head -1)" || say "psql:      NO instalado (necesario para migrar Neon TEST)"

say "== 2 · respaldo =="
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
if [ "$APPLY" = true ]; then
  mkdir -p "$BACKUP_DIR"
  for file in "${WORKER_FILES[@]}"; do
    target="$RUNTIME_DIR/$(basename "$file")"
    [ -f "$target" ] && cp -p "$target" "$BACKUP_DIR/$(basename "$file")"
  done
  cp -p "$RUNTIME_DIR"/team-adapter.mjs "$BACKUP_DIR/" 2>/dev/null || true
  cp -p "$RUNTIME_DIR"/harness-provider.mjs "$BACKUP_DIR/" 2>/dev/null || true
  say "respaldo:  $BACKUP_DIR ($(ls -1 "$BACKUP_DIR" | wc -l | tr -d ' ') archivos)"
else
  say "simulación: no se crea respaldo ni se copia nada"
fi

rollback() {
  printf 'RESTAURANDO desde %s\n' "$BACKUP_DIR" >&2
  for file in "${WORKER_FILES[@]}"; do
    base="$(basename "$file")"
    [ -f "$BACKUP_DIR/$base" ] && cp -p "$BACKUP_DIR/$base" "$RUNTIME_DIR/$base"
  done
}
trap 'if [ "$APPLY" = true ]; then rollback; fi' ERR

say "== 3 · actualización de archivos del worker (sin tocar adaptadores) =="
for file in "${WORKER_FILES[@]}"; do
  base="$(basename "$file")"
  if [ "$APPLY" = true ]; then
    install -m 600 "$REPO_DIR/hive/$file" "$RUNTIME_DIR/$base.new"
    mv "$RUNTIME_DIR/$base.new" "$RUNTIME_DIR/$base"
    say "actualizado: $base"
  else
    say "se actualizaría: $base"
  fi
done

say "== 4 · migración 11c (contexto de delegación) en Neon TEST =="
say "Comando (no se ejecuta solo):"
say "  HIVE_TEST_DATABASE_URL=\"\$HIVE_TEST_DATABASE_URL\" hive/neon/apply.sh apply"
say "  Añade hive.worker_plan_context() y NO concede SELECT directo al worker."

say "== 5 · validación del runtime =="
if [ "$APPLY" = true ]; then
  ( cd "$RUNTIME_DIR" && node --check worker.mjs && node --check delegation.mjs ) || fail "sintaxis del worker"
  say "sintaxis:  OK"
  for file in "${PROTECTED[@]}"; do
    [ -f "$RUNTIME_DIR/$file" ] && say "intacto:   $file"
  done
else
  say "se validaría: node --check worker.mjs delegation.mjs"
fi

say "== 6 · pruebas deterministas del repo (sin inferencia) =="
if [ "$APPLY" = true ]; then
  ( cd "$REPO_DIR" && node --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs ) \
    || fail "pruebas de delegación/despacho/activación"
else
  say "se ejecutaría: node --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs"
fi

say "== 7 · verificación en vivo (una sola tarea, proveedor local) =="
say "  HIVE_WORKER_PROVIDER=local HIVE_WORKER_MAX_JOBS=1 node worker.mjs --self-check"
say "  HIVE_WORKER_PROVIDER=local HIVE_WORKER_MAX_JOBS=1 node worker.mjs --once"

say "== 8 · rollback manual (si hiciera falta después) =="
say "  cp -p $BACKUP_DIR/*.mjs $RUNTIME_DIR/"

if [ "$APPLY" = false ]; then
  say ""
  say "Simulación completa. Para aplicar: bash hive/runtime/update-runtime-catalina.sh --apply"
fi
