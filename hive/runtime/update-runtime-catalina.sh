#!/usr/bin/env bash
# UGO Hive · integración del runtime local (macOS Catalina) · UN SOLO COMANDO.
#
#   bash hive/runtime/update-runtime-catalina.sh             # comprobación: no cambia nada
#   bash hive/runtime/update-runtime-catalina.sh --apply     # integra, valida y deja rollback
#   bash hive/runtime/update-runtime-catalina.sh --collect    # recogida mínima, sin secretos
#
# Se ejecuta DESDE el repositorio (~/ugo-hive-test).
#
# POR QUÉ CAMBIÓ (y por qué no vuelve a copiar todo)
# La versión anterior reemplazaba worker.mjs, config.mjs, providers.mjs, judge.mjs, sentinel.mjs
# y db.mjs por las versiones del repositorio. Eso rompió el runtime que funcionaba: el
# providers.mjs del repo no traía `harness-team` como el local y el Judge del repo no conservaba
# la evaluación funcional. Hubo que restaurar seis archivos desde el respaldo.
#
# Por eso ahora:
#   · SÓLO se añaden los módulos nuevos de la etapa 8 (archivos que no existen en el runtime).
#   · worker.mjs, config.mjs, providers.mjs, judge.mjs, sentinel.mjs y db.mjs NUNCA se copian.
#     Se verifican por hash SHA-256 antes y después: si cambia un byte, se restaura y se falla.
#   · team-adapter.mjs, harness-provider.mjs, run-harness.sh y freellmapi.env tampoco se tocan.
#   · worker.mjs sólo se integra si YA tiene el puente de delegación; si no, el script se niega
#     a parchear a ciegas y pide UNA recogida (`--collect`), que no incluye credenciales.
#   · Todo se respalda antes; cualquier fallo (hash, sintaxis, pruebas, self-check) restaura.
#   · La inferencia real no se ejecuta aquí: consume cuota y se decide aparte.
#
# Rutas reales:
#   worker/Judge/proveedores:  $HOME/.ugo-hive/runtime-team/hive/worker/
#   self-check:                $HOME/.ugo-hive/run-worker-team.sh --self-check
#   node:                      $HOME/.local/opt/node-v22.22.3/bin/node
#   proveedor:                 harness-team

set -euo pipefail

MODE="check"
case "${1:-}" in
  --apply) MODE="apply" ;;
  --collect) MODE="collect" ;;
  --check|"") MODE="check" ;;
  *) printf 'ERROR: opción desconocida: %s (usá --apply o --collect)\n' "$1" >&2; exit 2 ;;
esac

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
RUNTIME_DIR="${UGO_HIVE_RUNTIME:-$HOME/.ugo-hive/runtime-team/hive/worker}"
SELF_CHECK="$HOME/.ugo-hive/run-worker-team.sh"
BACKUP_ROOT="$HOME/.ugo-hive/backups"
STAMP="$(date +%Y%m%d-%H%M%S)"
BACKUP_DIR="$BACKUP_ROOT/$STAMP"
PROVIDER="harness-team"

NODE_BIN="${UGO_HIVE_NODE:-$HOME/.local/opt/node-v22.22.3/bin/node}"
if [ -x "$NODE_BIN" ]; then NODE_RUN="$NODE_BIN"; NODE_NOTE="el del runtime real"
elif command -v node >/dev/null 2>&1; then NODE_RUN="$(command -v node)"; NODE_NOTE="ALTERNATIVO (no está $NODE_BIN); no se instala nada"
else printf 'ERROR: no hay node utilizable en %s ni en PATH\n' "$NODE_BIN" >&2; exit 1; fi

# Módulos que SÓLO se añaden (no existen en el runtime funcional).
ADDITIVE=(delegation.mjs plan-dispatch.mjs department-plan.mjs department-router.mjs activation-plan.mjs qa-acceptance.mjs)
# Archivos que se PRESERVAN byte a byte (contienen las adaptaciones y el Judge que funcionan).
PRESERVED=(worker.mjs config.mjs providers.mjs judge.mjs sentinel.mjs db.mjs)
# Adaptaciones de Harness/FreeLLMAPI: jamás se sobrescriben.
ADAPTERS=(team-adapter.mjs harness-provider.mjs run-harness.sh freellmapi.env config.mjs.local)

say() { printf '%s\n' "$*"; }
fail() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

hash_of() {
  if command -v shasum >/dev/null 2>&1; then shasum -a 256 "$1" | cut -d' ' -f1
  elif command -v sha256sum >/dev/null 2>&1; then sha256sum "$1" | cut -d' ' -f1
  else printf 'sin-herramienta-de-hash'
  fi
}

CHANGED=false
rollback() {
  [ -d "$BACKUP_DIR" ] || { printf 'ERROR: no hay respaldo que restaurar\n' >&2; return 1; }
  printf 'RESTAURANDO desde %s\n' "$BACKUP_DIR" >&2
  local restored=0 file base
  for file in "${ADDITIVE[@]}" "${PRESERVED[@]}" "${ADAPTERS[@]}"; do
    base="$file"
    if [ -f "$BACKUP_DIR/$base" ]; then cp -p "$BACKUP_DIR/$base" "$RUNTIME_DIR/$base"; restored=$((restored + 1))
    elif [ -f "$RUNTIME_DIR/$base" ] && [ ! -f "$BACKUP_DIR/$base" ] && [ -f "$BACKUP_DIR/.added" ] && grep -qx "$base" "$BACKUP_DIR/.added"; then
      rm -f "$RUNTIME_DIR/$base"; restored=$((restored + 1))
    fi
  done
  printf 'RESTAURADO: %s archivos volvieron a su estado previo\n' "$restored" >&2
}

trap 'if [ "$MODE" = "apply" ] && [ "$CHANGED" = true ]; then rollback; fi' ERR
abort_apply() {
  printf 'ERROR: %s\n' "$*" >&2
  if [ "$MODE" = "apply" ] && [ "$CHANGED" = true ]; then
    rollback
    printf 'RESULTADO: integración REVERTIDA. El runtime quedó como estaba.\n' >&2
  fi
  exit 1
}

# ── Recogida mínima, sin secretos ───────────────────────────────────────────────────────────
# Lo único que se necesita para escribir un parche compatible de worker.mjs sin adivinar: forma
# del archivo, símbolos y las líneas que tocan el contexto del plan. Se filtran explícitamente
# las líneas con credenciales.
if [ "$MODE" = "collect" ]; then
  [ -d "$RUNTIME_DIR" ] || fail "no existe el worker del runtime en $RUNTIME_DIR"
  say "# UGO Hive · recogida mínima del runtime (sin credenciales) · $STAMP"
  say "# Pegá esta salida completa. No contiene claves: se filtran KEY/TOKEN/SECRET/PASSWORD."
  say "runtime: $RUNTIME_DIR"
  say "node:    $("$NODE_RUN" --version 2>/dev/null || echo 'no disponible')"
  say ""
  say "## archivos"
  for file in "$RUNTIME_DIR"/*; do
    [ -f "$file" ] || continue
    base="$(basename "$file")"
    printf '%s  %8s  %s\n' "$(hash_of "$file")" "$(wc -c < "$file" | tr -d ' ')" "$base"
  done
  say ""
  say "## worker.mjs: tamaño, imports, llamadas al contexto y al proveedor"
  if [ -f "$RUNTIME_DIR/worker.mjs" ]; then
    say "lineas: $(wc -l < "$RUNTIME_DIR/worker.mjs" | tr -d ' ')"
    grep -nE "^import |require\(|worker_plan_context|delegation|spawn_teammate|resolveProvider|adapter\.complete|complete_job" \
      "$RUNTIME_DIR/worker.mjs" 2>/dev/null | grep -viE "key|token|secret|password|passwd|api" || say "(sin coincidencias)"
  fi
  say ""
  say "## módulos de la etapa 8 presentes"
  for file in "${ADDITIVE[@]}"; do
    if [ -f "$RUNTIME_DIR/$file" ]; then say "presente: $file ($(hash_of "$RUNTIME_DIR/$file" | cut -c1-12))"; else say "ausente:  $file"; fi
  done
  say ""
  say "## adaptadores de Harness / FreeLLMAPI (sólo hash)"
  for file in "${ADAPTERS[@]}"; do
    [ -f "$RUNTIME_DIR/$file" ] && printf 'presente: %s (%s)\n' "$file" "$(hash_of "$RUNTIME_DIR/$file" | cut -c1-12)"
  done
  say ""
  say "## judge.mjs: símbolos de evaluación (sólo nombres)"
  if [ -f "$RUNTIME_DIR/judge.mjs" ]; then
    grep -nE "^export |^function |acceptance|functional_status|VERIFIED|REVIEW_REQUIRED" "$RUNTIME_DIR/judge.mjs" 2>/dev/null | grep -viE "key|token|secret|password" | head -40 || true
  fi
  exit 0
fi

say "== 1 · comprobaciones previas =="
say "repo:       $REPO_DIR"
say "runtime:    $RUNTIME_DIR"
say "self-check: $SELF_CHECK --self-check"
say "proveedor:  $PROVIDER"
say "node:       $NODE_RUN ($("$NODE_RUN" --version 2>/dev/null || echo '?')) — $NODE_NOTE"

[ -d "$REPO_DIR/hive/worker" ] || fail "no encuentro hive/worker en $REPO_DIR (ejecutá desde ~/ugo-hive-test)"
[ -d "$RUNTIME_DIR" ] || fail "no existe el worker del runtime en $RUNTIME_DIR"
[ -f "$RUNTIME_DIR/worker.mjs" ] || fail "$RUNTIME_DIR no parece el worker real (falta worker.mjs); el layout es ~/.ugo-hive/runtime-team/hive/worker"
[ -f "$RUNTIME_DIR/team-adapter.mjs" ] || say "AVISO: no veo team-adapter.mjs (¿runtime incompleto?)"

missing_repo=()
for file in "${ADDITIVE[@]}"; do
  [ -f "$REPO_DIR/hive/worker/$file" ] || missing_repo+=("$file")
done
[ ${#missing_repo[@]} -eq 0 ] || fail "faltan módulos en el repo: ${missing_repo[*]}"

to_add=()
for file in "${ADDITIVE[@]}"; do [ -f "$RUNTIME_DIR/$file" ] || to_add+=("$file"); done
say "módulos a añadir: ${to_add[*]:-ninguno (ya están)}"

# El puente de delegación tiene que estar EN worker.mjs: sin gancho, instalar los módulos no
# integra nada, y parchear a ciegas es lo que rompió el runtime la vez anterior.
HOOKED=false
if grep -qE "from '\./delegation\.mjs'|from \"\./delegation\.mjs\"|planExecution" "$RUNTIME_DIR/worker.mjs" 2>/dev/null; then
  HOOKED=true
fi

say "== 2 · respaldo y huellas =="
if [ "$MODE" = "apply" ]; then
  mkdir -p "$BACKUP_DIR"; : > "$BACKUP_DIR/.added"
  for file in "${PRESERVED[@]}" "${ADAPTERS[@]}"; do
    [ -f "$RUNTIME_DIR/$file" ] && cp -p "$RUNTIME_DIR/$file" "$BACKUP_DIR/$file"
  done
  for file in "${ADDITIVE[@]}"; do
    if [ -f "$RUNTIME_DIR/$file" ]; then cp -p "$RUNTIME_DIR/$file" "$BACKUP_DIR/$file"; else printf '%s\n' "$file" >> "$BACKUP_DIR/.added"; fi
  done
  : > "$BACKUP_DIR/guarded.sha256"
  for file in "${PRESERVED[@]}" "${ADAPTERS[@]}"; do
    [ -f "$RUNTIME_DIR/$file" ] && printf '%s  %s\n' "$(hash_of "$RUNTIME_DIR/$file")" "$file" >> "$BACKUP_DIR/guarded.sha256"
  done
  say "respaldo: $BACKUP_DIR ($(ls -1 "$BACKUP_DIR" | grep -v '^\.' | wc -l | tr -d ' ') archivos, huellas incluidas)"
else
  say "comprobación: no se crea respaldo ni se copia nada"
fi

# ── El gancho del worker ────────────────────────────────────────────────────────────────────
if [ "$HOOKED" = false ]; then
  say ""
  say "BLOQUEO INTENCIONAL: worker.mjs no tiene el puente de delegación."
  say "No se parchea a ciegas: la vez anterior eso fue lo que rompió el runtime."
  say "Siguiente paso, uno solo:"
  say "  bash hive/runtime/update-runtime-catalina.sh --collect"
  say "y pegá la salida. Con eso se escribe el parche exacto para TU worker.mjs."
  if [ "$MODE" = "apply" ]; then
    rollback
    printf 'RESULTADO: sin cambios. Se necesita la recogida (--collect) para integrar worker.mjs.\n' >&2
    exit 3
  fi
  say ""
  say "Comprobación terminada: no se cambió nada."
  exit 0
fi
say "gancho de delegación en worker.mjs: presente"

say "== 3 · módulos nuevos (sólo aditivos) =="
if [ "$MODE" = "apply" ]; then
  CHANGED=true
  for file in "${ADDITIVE[@]}"; do
    install -m 600 "$REPO_DIR/hive/worker/$file" "$RUNTIME_DIR/$file.new"
    mv "$RUNTIME_DIR/$file.new" "$RUNTIME_DIR/$file"
    say "instalado: $file"
  done
  say "preservados (sin tocar): ${PRESERVED[*]}"
else
  for file in "${ADDITIVE[@]}"; do say "se instalaría: $file"; done
  say "no se tocaría: ${PRESERVED[*]}"
fi

say "== 4 · sintaxis de todo el worker =="
if [ "$MODE" = "apply" ]; then
  for file in "$RUNTIME_DIR"/*.mjs; do
    "$NODE_RUN" --check "$file" || abort_apply "sintaxis inválida en $(basename "$file")"
  done
  say "sintaxis: OK"
else
  say "se validaría: $NODE_RUN --check <cada .mjs del worker>"
fi

say "== 5 · integridad de los archivos preservados (SHA-256) =="
if [ "$MODE" = "apply" ]; then
  while read -r expected name; do
    [ -z "${name:-}" ] && continue
    current="$(hash_of "$RUNTIME_DIR/$name")"
    [ "$current" = "$expected" ] || abort_apply "el archivo preservado $name cambió (esperado ${expected:0:12}, actual ${current:0:12})"
    say "intacto: $name (${current:0:12})"
  done < "$BACKUP_DIR/guarded.sha256"
else
  say "se verificaría el hash de: ${PRESERVED[*]} ${ADAPTERS[*]}"
fi

say "== 6 · self-check del runtime real =="
if [ "$MODE" = "apply" ]; then
  if [ -f "$SELF_CHECK" ]; then
    bash "$SELF_CHECK" --self-check || abort_apply "el self-check falló ($SELF_CHECK --self-check)"
    say "self-check: OK"
  else
    say "AVISO: no existe $SELF_CHECK; se omite (no se inventa sustituto)"
  fi
else
  say "se ejecutaría: bash $SELF_CHECK --self-check"
fi

say "== 7 · pruebas deterministas del repo (sin inferencia) =="
if [ "$MODE" = "apply" ]; then
  ( cd "$REPO_DIR" && "$NODE_RUN" --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs ) \
    || abort_apply "las pruebas de delegación/despacho/activación fallaron"
else
  say "se ejecutaría: $NODE_RUN --test tests/hive/delegation.test.mjs tests/hive/plan-dispatch.test.mjs tests/hive/activation-plan.test.mjs"
fi

say "== 8 · migración pendiente en Neon TEST =="
say "11d corrige el predicado del estado del plan (sin ella, el contexto ligado al lease devuelve"
say "NULL para todo plan normal y el worker se niega a delegar). Se aplica aparte, con tu base:"
say "  HIVE_TEST_DATABASE_URL=\"\$HIVE_TEST_DATABASE_URL\" bash hive/neon/apply.sh apply"

say "== 9 · verificación en vivo (UNA tarea, proveedor real, consume cuota) =="
say "No la ejecuta este script. Con autorización explícita y cuota disponible:"
say "  HIVE_WORKER_PROVIDER=$PROVIDER HIVE_WORKER_MAX_JOBS=1 \\"
say "    $NODE_RUN $RUNTIME_DIR/worker.mjs --once"

if [ "$MODE" = "apply" ]; then
  say ""
  say "RESULTADO: integración aplicada y validada."
  say "  módulos:    ${ADDITIVE[*]}"
  say "  preservados: hashes idénticos (${PRESERVED[*]})"
  say "  respaldo:   $BACKUP_DIR"
else
  say ""
  say "Comprobación completa: no se cambió nada. Para integrar: --apply"
fi
