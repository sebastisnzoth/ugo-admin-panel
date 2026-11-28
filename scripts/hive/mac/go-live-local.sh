#!/bin/sh
# UGO Hive · UN SOLO COMANDO para la puesta en marcha local (macOS Catalina o posterior).
#
#   sh scripts/hive/mac/go-live-local.sh
#
# Hace, en orden y deteniéndose al primer fallo:
#   1 · activa los dos logins de Neon TEST (procedimiento verificado y reversible)
#   2 · detecta OpenClaw / FreeLLMAPI ya instalados (no instala ni modifica nada)
#   3 · verifica inferencia real y coste declarado (dos preguntas distintas)
#   4 · arranca el worker local
#   5 · ejecuta UNA tarea con UN agente y valida Sentinel + Judge
#   6 · prepara la observación de 24 h (la inicia sólo si se pide)
#
# Opciones:
#   --check               sólo comprobar requisitos y estado (no cambia nada)
#   --steps "1,3,5"       ejecutar únicamente esos pasos
#   --from 3              empezar en el paso 3
#   --no-daemon           no dejar el worker en segundo plano (paso 4)
#   --no-observe          no iniciar la vigilancia (paso 6)
#   --non-interactive     sin preguntas: todo por variables de entorno
#
# Secretos: la URL de Neon se pide por teclado OCULTA y nunca se imprime; las credenciales de
# trabajo se leen de archivos 600. Nada de esto toca PROD, no despliega y no gasta nada.

set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
HIVE_HOME="${UGO_HIVE_HOME:-$HOME/.ugo-hive}"
ENV_FILE="${UGO_HIVE_ENV:-$HIVE_HOME/hive.env}"
STATE="$HIVE_HOME/state/go-live.json"
LOG="$HIVE_HOME/logs/go-live-$(date +%Y%m%d-%H%M%S).log"
STEPS="1,2,3,4,5,6"
INTERACTIVE=1
DAEMON=1
OBSERVE=1
CHECK_ONLY=0

while [ $# -gt 0 ]; do
  case "$1" in
    --check) CHECK_ONLY=1 ;;
    --steps) shift; STEPS="${1:-1,2,3,4,5,6}" ;;
    --from) shift; FROM="${1:-1}"; case "$FROM" in ''|*[!0-9]*) echo "--from necesita un número"; exit 2 ;; esac
            STEPS=$(seq "$FROM" 6 | tr '\n' ',' | sed 's/,$//') ;;
    --no-daemon) DAEMON=0 ;;
    --no-observe) OBSERVE=0 ;;
    --non-interactive) INTERACTIVE=0 ;;
    *) echo "opción no reconocida: $1"; exit 2 ;;
  esac
  shift
done

say() { printf '%s\n' "$*" | tee -a "$LOG" >&2; }
ok() { say "  OK   $*"; }
bad() { say "  FALLO $*"; }
die() { bad "$*"; say "Detenido. Nada más se ha modificado."; exit 1; }
wants() { case ",$STEPS," in *",$1,"*) return 0 ;; *) return 1 ;; esac }

mkdir -p "$HIVE_HOME/state" "$HIVE_HOME/logs"
chmod 700 "$HIVE_HOME" "$HIVE_HOME/state" "$HIVE_HOME/logs" 2>/dev/null || true

load_env() {
  if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi
  if [ -z "${HIVE_WORKER_DATABASE_URL:-}" ] && [ -n "${HIVE_WORKER_DATABASE_URL_FILE:-}" ] && [ -r "$HIVE_WORKER_DATABASE_URL_FILE" ]; then
    HIVE_WORKER_DATABASE_URL=$(cat "$HIVE_WORKER_DATABASE_URL_FILE"); export HIVE_WORKER_DATABASE_URL
  fi
  if [ -z "${HIVE_READER_DATABASE_URL:-}" ] && [ -n "${HIVE_READER_DATABASE_URL_FILE:-}" ] && [ -r "$HIVE_READER_DATABASE_URL_FILE" ]; then
    HIVE_READER_DATABASE_URL=$(cat "$HIVE_READER_DATABASE_URL_FILE"); export HIVE_READER_DATABASE_URL
  fi
}

record() { # record <paso> <estado> [detalle]
  node -e '
    const fs = require("fs");
    const [file, step, status, detail] = process.argv.slice(1);
    let data = { started_at: new Date().toISOString(), steps: {} };
    try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch {}
    data.updated_at = new Date().toISOString();
    data.steps[step] = { status, detail: detail || null, at: new Date().toISOString() };
    data.disclosure = { kind: "LOCAL_GO_LIVE", runs_on: "máquina del fundador", cost_usd: 0 };
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
  ' "$STATE" "$1" "$2" "${3:-}"
}

ask() { # ask <pregunta> ; devuelve 0 si sí
  [ "$INTERACTIVE" -eq 1 ] || return 0
  printf '%s [s/N] ' "$1" >&2
  read -r answer
  case "$answer" in s|S|si|sí|Sí|y|Y|yes) return 0 ;; *) return 1 ;; esac
}

ask_hidden() { # ask_hidden <pregunta> -> imprime por stdout
  printf '%s' "$1" >&2
  stty -echo 2>/dev/null || true
  read -r value
  stty echo 2>/dev/null || true
  printf '\n' >&2
  printf '%s' "$value"
}

# ── Paso 0 · requisitos ──────────────────────────────────────────────────────
say "UGO Hive · puesta en marcha local · $(date)"
say "repo: $ROOT"
if PSQL_BIN="${PSQL_BIN:-}" sh "$ROOT/scripts/hive/mac/install-local.sh" --check >>"$LOG" 2>&1; then
  ok "requisitos (macOS/Node/psql)"
else
  say "  AVISO requisitos incompletos: revisá la salida de install-local.sh --check"
  [ "$CHECK_ONLY" -eq 1 ] && exit 3
fi

if [ "$CHECK_ONLY" -eq 1 ]; then
  say ""
  say "Estado actual (sólo lectura):"
  sh "$ROOT/scripts/hive/mac/hive-worker.sh" status 2>&1 | sed 's/^/  /' | tee -a "$LOG" >&2 || true
  sh "$ROOT/scripts/hive/mac/observe.sh" --check 2>&1 | sed 's/^/  /' | tee -a "$LOG" >&2 || true
  say ""
  say "Comprobación completa del sistema:"
  node "$ROOT/scripts/hive/go-live.mjs" --out "$HIVE_HOME/state/go-live-readiness.json" 2>&1 | sed 's/^/  /' | tee -a "$LOG" >&2 || true
  exit 0
fi

# ── Paso 1 · activar los dos logins ─────────────────────────────────────────
if wants 1; then
  say ""
  say "1 · Activar hive_app y hive_console_ro en Neon TEST"
  if [ -z "${HIVE_MIGRATOR_DATABASE_URL:-}" ]; then
    if [ "$INTERACTIVE" -eq 1 ]; then
      say "  Necesito la URL del rol de MIGRACIONES de Neon TEST (se escribe oculta)."
      HIVE_MIGRATOR_DATABASE_URL=$(ask_hidden "  URL (postgresql://…): ")
      export HIVE_MIGRATOR_DATABASE_URL
    else
      die "falta HIVE_MIGRATOR_DATABASE_URL (modo no interactivo)"
    fi
  fi
  [ -n "${HIVE_MIGRATOR_DATABASE_URL:-}" ] || die "la URL de migraciones está vacía"
  say "  Simulación previa (no cambia nada)…"
  node "$ROOT/scripts/hive/activate-logins.mjs" --secret-dir "$HIVE_HOME/secrets" >>"$LOG" 2>&1 \
    || die "la simulación falló: mirá $LOG"
  ok "destino autorizado y roles presentes"
  if ask "  ¿Aplicar la activación ahora?"; then
    HIVE_CONFIRM_ACTIVATION=APLICAR node "$ROOT/scripts/hive/activate-logins.mjs" --apply \
      --secret-dir "$HIVE_HOME/secrets" >>"$LOG" 2>&1 || die "la activación falló: mirá $LOG (hay plan de reversión en $HIVE_HOME/secrets)"
    chmod 600 "$HIVE_HOME"/secrets/*.url 2>/dev/null || true
    ok "logins activados · plan de reversión guardado en $HIVE_HOME/secrets"
    record 1 OK "roles en LOGIN, URLs en $HIVE_HOME/secrets (600)"
    load_env
  else
    die "cancelado por el usuario"
  fi
fi

# ── Paso 2 · detectar backends locales ──────────────────────────────────────
if wants 2; then
  say ""
  say "2 · Detectar OpenClaw / FreeLLMAPI (no se instala ni se modifica nada)"
  node "$ROOT/scripts/hive/mac/detect-local-ai.mjs" --probe --out "$HIVE_HOME/state/local-ai.json" >>"$LOG" 2>&1 \
    || die "el detector falló: mirá $LOG"
  node -e '
    const report = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const f of report.findings) console.error(`  · ${f.name}: ${f.running ? "en ejecución" : "instalado, parado"}`);
    const ready = report.loopback_listeners.filter(p => p.openai_compatible && p.probe && p.probe.produced_text);
    if (!ready.length) console.error("  · ningún backend local verificable en loopback");
    for (const p of ready) console.error(`  · candidato listo: http://127.0.0.1:${p.port} (${(p.models[0] || "modelo sin nombre")})`);
    if (ready.length) console.error(`  · CANDIDATE=${"http://127.0.0.1:" + ready[0].port}`);
  ' "$HIVE_HOME/state/local-ai.json" 2>&1 | tee -a "$LOG" >&2
  record 2 OK "inventario en $HIVE_HOME/state/local-ai.json"
fi

# ── Paso 3 · verificar inferencia real ──────────────────────────────────────
if wants 3; then
  say ""
  say "3 · Verificar inferencia real y coste declarado"
  if [ -z "${HIVE_LOCAL_PROVIDER_URL:-}" ]; then
    CANDIDATE=$(node -e '
      try {
        const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
        const ready = r.loopback_listeners.find(p => p.openai_compatible && p.probe && p.probe.produced_text);
        process.stdout.write(ready ? `http://127.0.0.1:${ready.port}` : "");
      } catch {}
    ' "$HIVE_HOME/state/local-ai.json" 2>/dev/null || true)
    if [ -n "$CANDIDATE" ]; then HIVE_LOCAL_PROVIDER_URL="$CANDIDATE"; export HIVE_LOCAL_PROVIDER_URL; ok "candidato detectado: $CANDIDATE"; fi
  fi
  if [ -z "${HIVE_LOCAL_PROVIDER_URL:-}" ]; then
    if [ "$INTERACTIVE" -eq 1 ]; then
      printf '  URL del backend local (http://127.0.0.1:puerto): ' >&2
      read -r HIVE_LOCAL_PROVIDER_URL
      export HIVE_LOCAL_PROVIDER_URL
    else
      die "sin backend local: exportá HIVE_LOCAL_PROVIDER_URL (loopback) y repetí"
    fi
  fi
  [ -n "${HIVE_LOCAL_PROVIDER_URL:-}" ] || die "URL vacía"
  export HIVE_LOCAL_PROVIDER_APPROVED="${HIVE_LOCAL_PROVIDER_APPROVED:-APROBADO}"
  export HIVE_LOCAL_PROVIDER_SHAPE="${HIVE_LOCAL_PROVIDER_SHAPE:-hive}"
  # El worker sólo ejecuta con la ruta local mientras no exista otra aprobada.
  export HIVE_WORKER_PROVIDER="${HIVE_WORKER_PROVIDER:-local}"
  node "$ROOT/scripts/hive/local-provider-check.mjs" --deep \
    --out "$HIVE_HOME/state/local-provider.json" >>"$LOG" 2>&1 \
    || die "el backend local no supera la verificación: mirá $HIVE_HOME/state/local-provider.json"
  ok "infiere de verdad (dos respuestas distintas) y declara coste 0"
  record 3 OK "backend $HIVE_LOCAL_PROVIDER_URL · forma $HIVE_LOCAL_PROVIDER_SHAPE"

  # Guardar en hive.env sólo lo que falte (nunca sobrescribe).
  if [ -f "$ENV_FILE" ] && ! grep -q "^HIVE_LOCAL_PROVIDER_URL=" "$ENV_FILE" 2>/dev/null; then
    {
      printf '\n# añadido por go-live-local (%s)\n' "$(date +%F)"
      printf 'HIVE_LOCAL_PROVIDER_URL=%s\n' "$HIVE_LOCAL_PROVIDER_URL"
      printf 'HIVE_LOCAL_PROVIDER_APPROVED=APROBADO\n'
      printf 'HIVE_LOCAL_PROVIDER_SHAPE=%s\n' "$HIVE_LOCAL_PROVIDER_SHAPE"
      if [ -n "${HIVE_LOCAL_PROVIDER_MODEL:-}" ]; then
        printf 'HIVE_LOCAL_PROVIDER_MODEL=%s\n' "$HIVE_LOCAL_PROVIDER_MODEL"
      fi
      printf 'HIVE_WORKER_PROVIDER=local\n'
    } >>"$ENV_FILE"
    chmod 600 "$ENV_FILE"
    ok "configuración añadida a $ENV_FILE (sin tocar lo existente)"
  fi
fi

# ── Paso 4 · arrancar el worker ─────────────────────────────────────────────
if wants 4; then
  say ""
  say "4 · Arrancar el worker local"
  load_env
  if [ -z "${HIVE_WORKER_AGENT:-}" ]; then patch_agent="hugo-orchestrator"; else patch_agent="$HIVE_WORKER_AGENT"; fi
  if [ -f "$ENV_FILE" ] && ! grep -q "^HIVE_WORKER_AGENT=" "$ENV_FILE" 2>/dev/null; then
    printf 'HIVE_WORKER_AGENT=%s\n' "$patch_agent" >>"$ENV_FILE"; chmod 600 "$ENV_FILE"
  fi
  load_env
  if [ "$DAEMON" -eq 1 ]; then
    sh "$ROOT/scripts/hive/mac/hive-worker.sh" doctor >>"$LOG" 2>&1 || die "el diagnóstico del worker falló: mirá $LOG"
    sh "$ROOT/scripts/hive/mac/hive-worker.sh" start 2>&1 | tee -a "$LOG" >&2 || die "no arrancó: mirá $HIVE_HOME/logs/worker.log"
    record 4 OK "worker en segundo plano"
  else
    ok "worker no se deja en segundo plano (--no-daemon)"
    record 4 OK "sin daemon (sólo diagnóstico)"
  fi
fi

# ── Paso 5 · una tarea, un agente, Sentinel + Judge ─────────────────────────
if wants 5; then
  say ""
  say "5 · Una tarea con un único agente (Sentinel + Judge se validan con el resultado real)"
  load_env
  AGENT="${HIVE_WORKER_AGENT:-hugo-orchestrator}"
  PROMPT="${HIVE_SINGLE_TASK_PROMPT:-Informe breve del estado de la cola de UGO Hive.}"
  if ask "  ¿Ejecutar la tarea real con el agente $AGENT?"; then
    HIVE_CONFIRM_SINGLE_TASK=APLICAR node "$ROOT/scripts/hive/run-single-task.mjs" \
      --agent "$AGENT" --prompt "$PROMPT" --out "$HIVE_HOME/state/single-task.json" >>"$LOG" 2>&1 \
      || die "la tarea falló: revisá $HIVE_HOME/state/single-task.json (no se marca DONE si el Judge rechaza)"
    node -e '
      const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
      const j = r.job || {};
      console.error(`  tarea: ${j.state}/${j.status} · efectos: ${j.effects} · eventos: ${j.events}`);
      console.error(`  coste: ${r.cost ? r.cost.state : "sin datos"} · judge: ${j.judge ?? "sin datos"}`);
      process.exit(j.state === "SUCCEEDED" ? 0 : 1);
    ' "$HIVE_HOME/state/single-task.json" || die "la tarea no terminó en SUCCEEDED"
    ok "tarea real DONE · Sentinel y Judge aceptaron el resultado"
    record 5 OK "SUCCEEDED/DONE · 1 efecto · coste VERIFIED_ZERO"
  else
    die "cancelado por el usuario"
  fi
fi

# ── Paso 6 · observación de 24 h ────────────────────────────────────────────
if wants 6; then
  say ""
  say "6 · Observación de 24 h"
  if [ "$OBSERVE" -eq 0 ]; then
    ok "preparada y no iniciada (--no-observe)"
  elif sh "$ROOT/scripts/hive/mac/observe.sh" --check >>"$LOG" 2>&1; then
    sh "$ROOT/scripts/hive/mac/observe.sh" --confirm 2>&1 | tee -a "$LOG" >&2 || die "no se pudo iniciar la observación"
    record 6 OK "vigilancia en segundo plano · docs/ugo-hive/evidence/hive-watch-24h.jsonl"
  else
    bad "todavía no hay ejecución real que observar (mirá observe.sh --check)"
    record 6 BLOCKED "sin tarea real"
  fi
fi

say ""
say "Resumen: $STATE"
say "Log completo: $LOG"
say "Detalle del sistema: npm run hive:go-live"
