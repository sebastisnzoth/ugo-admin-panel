#!/usr/bin/env bash
# UGO Hive · actualización del runtime local (macOS Catalina) · UN SOLO COMANDO.
#
#   bash hive/runtime/update-runtime-catalina.sh            # simulación: no cambia nada
#   bash hive/runtime/update-runtime-catalina.sh --apply    # aplica, valida, prueba y deja rollback
#
# Se ejecuta DESDE el repositorio (~/ugo-hive-test).
#
# Dónde vive realmente el runtime (esto es lo que la primera versión de este script tenía mal):
#   worker, Judge, proveedores y configuración:  $HOME/.ugo-hive/runtime-team/hive/worker/
#   lanzador de validación:                      $HOME/.ugo-hive/run-worker-team.sh --self-check
#   node del runtime:                            $HOME/.local/opt/node-v22.22.3/bin/node
#   proveedor real:                              harness-team
#
# Qué garantiza:
#   · NO reinstala Harness ni FreeLLMAPI, NO toca credenciales, NO toca Supabase PROD.
#   · NO sobrescribe los archivos adaptados de la máquina (team-adapter.mjs, harness-provider.mjs,
#     scripts de ejecución de Harness, entorno de FreeLLMAPI): son los que hacen funcionar el
#     runtime real. Se verifican por hash SHA-256 antes y después, y si alguno cambió, se
#     restaura todo y el script termina con error.
#   · Sólo actualiza el código del worker que trae la delegación departamental y Judge 2.0.
#   · Respaldo con fecha en ~/.ugo-hive/backups/ antes de tocar nada.
#   · Si CUALQUIER validación falla (sintaxis, hashes, self-check del runtime, pruebas
#     deterministas) se restaura el respaldo en el acto. No hace falta que el shell reviente:
#     el error explícito también dispara el rollback.
#   · No consume inferencia: la verificación en vivo con harness-team se imprime como comando
#     para ejecutarla aparte, con cuota y autorización.

set -euo pipefail

APPLY=false
[ "${1:-}" = "--apply" ] && APPLY=true

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
# Layout REAL: el worker no está en la raíz de runtime-team, está un nivel más abajo.
RUNTIME_DIR="${UGO_HIVE_RUNTIME:-$HOME/.ugo-hive/runtime-team/hive/worker}"
SELF_CHECK="$HOME/.ugo-hive/run-worker-team.sh"
BACKUP_ROOT="$HOME/.ugo-hive/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"
PROVIDER="harness-team"

# Node del runtime real; sólo se usa otro si no existe ése (y se avisa).
NODE_BIN="${UGO_HIVE_NODE:-$HOME/.local/opt/node-v22.22.3/bin/node}"
NODE_NOTE="el del runtime real"

# Archivos que SÍ se actualizan (código del worker; sin estado, sin creds, sin configuración).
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
# Archivos que NUNCA se tocan: adaptaciones locales que hacen funcionar el runtime real.
PROTECTED=(
  team-adapter.mjs
  harness-provider.mjs
  run-harness.sh
  freellmapi.env
  config.mjs.local
)

say() { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

hash_of() {
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

BACKUP_DIR="$BACKUP_ROOT/$STAMP"
CHANGED=false

rollback() {
  printf 'RESTAURANDO desde %s\n' "$BACKUP_DIR" >&2
  if [ ! -d "$BACKUP_DIR" ]; then printf 'ERROR: no hay respaldo que restaurar\n' >&2; return 1; fi
  local restored=0
  for file in "${WORKER_FILES[@]}"; do
    local base; base="$(basename "$file")"
    if [ -f "$BACKUP_DIR/$base" ]; then cp -p "$BACKUP_DIR/$base" "$RUNTIME_DIR/$base"; restored=$((restored + 1)); fi
  done
  for file in "${PROTECTED[@]}"; do
    if [ -f "$BACKUP_DIR/$file" ]; then cp -p "$BACKUP_DIR/$file" "$RUNTIME_DIR/$file"; restored=$((restored + 1)); fi
  done
  printf 'RESTAURADO: %s archivos volvieron a su versión previa\n' "$restored" >&2
}

# Cualquier salida inesperada durante la aplicación también restaura.
trap 'if [ "$APPLY" = true ] && [ "$CHANGED" = true ]; then rollback; fi' ERR

# Falla una validación: en simulación corta; en aplicación restaura primero y avisa.
abort_apply() {
  printf 'ERROR: %s\n' "$*" >&2
  if [ "$APPLY" = true ] && [ "$CHANGED" = true ]; then
    rollback
    printf 'RESULTADO: actualización REVERTIDA. El runtime quedó como estaba.\n' >&2
  fi
  exit 1
}

say "== 1 · comprobaciones previas =="
say "repo:       $REPO_DIR"
say "runtime:    $RUNTIME_DIR"
say "self-check: $SELF_CHECK --self-check"
say "proveedor:  $PROVIDER"

[ -d "$REPO_DIR/hive/worker" ] || fail "no encuentro hive/worker en $REPO_DIR (ejecutá desde ~/ugo-hive-test)"
[ -d "$RUNTIME_DIR" ] || fail "no existe el worker del runtime en $RUNTIME_DIR (definí UGO_HIVE_RUNTIME si está en otro sitio)"
# Guarda contra el layout plano equivocado: no se escribe en un directorio que no es el worker.
[ -f "$RUNTIME_DIR/worker.mjs" ] || fail "$RUNTIME_DIR no parece el worker real (falta worker.mjs); el layout es ~/.ugo-hive/runtime-team/hive/worker"
[ -f "$RUNTIME_DIR/team-adapter.mjs" ] || say "AVISO: no veo team-adapter.mjs en $RUNTIME_DIR (¿runtime incompleto?)"

for file in "${WORKER_FILES[@]}"; do
  [ -f "$REPO_DIR/hive/$file" ] || fail "falta $REPO_DIR/hive/$file"
done
for file in "${PROTECTED[@]}"; do
  [ -f "$RUNTIME_DIR/$file" ] && say "protegido:  $file (no se toca; se verifica por hash)"
done

if [ -x "$NODE_BIN" ]; then
  NODE_RUN="$NODE_BIN"
elif command -v node >/dev/null 2>&1; then
  NODE_RUN="$(command -v node)"
  NODE_NOTE="ALTERNATIVO (no está $NODE_BIN)"
  say "AVISO: falta el node del runtime; se usa $NODE_RUN ($(node --version)). No se instala nada."
else
  fail "no hay node utilizable en $NODE_BIN ni en PATH"
fi
say "node:       $NODE_RUN ($("$NODE_RUN" --version)) — $NODE_NOTE"
say "psql:       $(command -v psql >/dev/null && psql --version | head -1 || echo 'NO instalado (necesario para migrar Neon TEST)')"

say "== 2 · respaldo =="
if [ "$APPLY" = true ]; then
  mkdir -p "$BACKUP_DIR"
  for file in "${WORKER_FILES[@]}"; do
    base="$(basename "$file")"
    [ -f "$RUNTIME_DIR/$base" ] && cp -p "$RUNTIME_DIR/$base" "$BACKUP_DIR/$base"
  done
  for file in "${PROTECTED[@]}"; do
    [ -f "$RUNTIME_DIR/$file" ] && cp -p "$RUNTIME_DIR/$file" "$BACKUP_DIR/$file"
  done
  say "respaldo:   $BACKUP_DIR ($(ls -1 "$BACKUP_DIR" | wc -l | tr -d ' ') archivos)"
  # Huella de cada archivo protegido: la referencia para detectar cualquier alteración.
  : > "$BACKUP_DIR/protected.sha256"
  for file in "${PROTECTED[@]}"; do
    if [ -f "$RUNTIME_DIR/$file" ]; then
      printf '%s  %s\n' "$(hash_of "$RUNTIME_DIR/$file")" "$file" >> "$BACKUP_DIR/protected.sha256"
    fi
  done
else
  say "simulación: no se crea respaldo ni se copia nada"
fi

say "== 3 · actualización del código del worker (sin tocar adaptadores) =="
if [ "$APPLY" = true ]; then
  CHANGED=true
  for file in "${WORKER_FILES[@]}"; do
    base="$(basename "$file")"
    install -m 600 "$REPO_DIR/hive/$file" "$RUNTIME_DIR/$base.new"
    mv "$RUNTIME_DIR/$base.new" "$RUNTIME_DIR/$base"
    say "actualizado: $base"
  done
else
  for file in "${WORKER_FILES[@]}"; do say "se actualizaría: $(basename "$file")"; done
fi

say "== 4 · validación de sintaxis con el node del runtime =="
if [ "$APPLY" = true ]; then
  for file in "${WORKER_FILES[@]}"; do
    base="$(basename "$file")"
    "$NODE_RUN" --check "$RUNTIME_DIR/$base" || abort_apply "sintaxis inválida en $base"
  done
  say "sintaxis:   OK (10 archivos)"
else
  say "se validaría con: $NODE_RUN --check <archivo>"
fi

say "== 5 · integridad de los archivos protegidos (SHA-256) =="
if [ "$APPLY" = true ]; then
  while read -r expected name; do
    [ -z "${name:-}" ] && continue
    current="$(hash_of "$RUNTIME_DIR/$name")"
    if [ "$current" != "$expected" ]; then
      abort_apply "el archivo protegido $name cambió (esperado ${expected:0:12}, actual ${current:0:12})"
    fi
    say "intacto:    $name (${current:0:12})"
  done < "$BACKUP_DIR/protected.sha256"
  # Y que no haya aparecido ni desaparecido ningún protegido a mitad de la operación.
  for file in "${PROTECTED[@]}"; do
    if [ -f "$BACKUP_DIR/$file" ] && [ ! -f "$RUNTIME_DIR/$file" ]; then
      abort_apply "desapareció el archivo protegido $file"
    fi
  done
else
  say "se verificaría el hash de: ${PROTECTED[*]}"
fi

say "== 6 · self-check del runtime real =="
if [ "$APPLY" = true ]; then
  if [ -f "$SELF_CHECK" ]; then
    bash "$SELF_CHECK" --self-check || abort_apply "el self-check del runtime falló ($SELF_CHECK --self-check)"
    say "self-check: OK"
  else
    say "AVISO: no existe $SELF_CHECK; se omite el self-check (no se inventa sustituto)."
  fi
else
  say "se ejecutaría: bash $SELF_CHECK --self-check"
fi

say "== 7 · pruebas deterministas del repo (sin inferencia) =="
if [ "$APPLY" = true ]; then
  ( cd "$REPO_DIR" && "$NODE_RUN" --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs ) \
    || abort_apply "pruebas de delegación/despacho/activación fallaron"
else
  say "se ejecutaría: $NODE_RUN --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs"
fi

say "== 8 · migración 11c (contexto de delegación) en Neon TEST =="
say "No se ejecuta sola: aplica permiso nuevo sobre la base y eso se decide aparte."
say "  HIVE_TEST_DATABASE_URL=\"\$HIVE_TEST_DATABASE_URL\" bash hive/neon/apply.sh apply"
say "  Añade hive.worker_plan_context() y NO concede SELECT directo al worker."

say "== 9 · verificación en vivo (UNA tarea, proveedor real, consume cuota) =="
say "  No la ejecuta este script. Con autorización explícita y cuota disponible:"
say "  bash $SELF_CHECK --self-check && HIVE_WORKER_PROVIDER=$PROVIDER HIVE_WORKER_MAX_JOBS=1 \\"
say "    $NODE_RUN $RUNTIME_DIR/worker.mjs --once"

if [ "$APPLY" = true ]; then
  say ""
  say "RESULTADO: runtime actualizado y validado."
  say "  sintaxis:   OK"
  say "  protegidos: hashes idénticos (no se tocó ninguna adaptación local)"
  say "  respaldo:   $BACKUP_DIR"
  say "  rollback:   bash $0 --apply   (o: cp -p $BACKUP_DIR/* $RUNTIME_DIR/)"
else
  say ""
  say "Simulación completa: no se cambió nada. Para aplicar:"
  say "  bash hive/runtime/update-runtime-catalina.sh --apply"
fi
