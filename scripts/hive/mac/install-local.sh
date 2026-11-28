#!/bin/sh
# UGO Hive · puesta en marcha local en macOS (compatible con Catalina 10.15 y posteriores).
#
#   sh scripts/hive/mac/install-local.sh            # preparar (idempotente)
#   sh scripts/hive/mac/install-local.sh --check    # sólo diagnosticar
#
# QUÉ NO HACE: no instala paquetes, no usa sudo, no toca Homebrew, no descarga nada, no
# modifica OpenClaw ni FreeLLMAPI, no crea bases de datos y no escribe en el repositorio.
# Sólo comprueba requisitos, crea ~/.ugo-hive con permisos correctos y deja una plantilla
# de configuración vacía. Todo lo demás lo decide una persona.

set -eu

CHECK=0
[ "${1:-}" = "--check" ] && CHECK=1

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
HIVE_HOME="${UGO_HIVE_HOME:-$HOME/.ugo-hive}"
ENV_FILE="$HIVE_HOME/hive.env"
PROBLEMS=0
say() { printf '%s\n' "$*"; }
fail() { PROBLEMS=$((PROBLEMS + 1)); printf 'FALTA  %s\n' "$*"; }
ok() { printf 'OK     %s\n' "$*"; }

say "UGO Hive · comprobación local ($ROOT)"
say ""

# ── 1 · sistema operativo ────────────────────────────────────────────────────
if [ "$(uname -s)" = "Darwin" ]; then
  VERSION=$(sw_vers -productVersion 2>/dev/null || echo "0")
  MAJOR=$(printf '%s' "$VERSION" | cut -d. -f1)
  MINOR=$(printf '%s' "$VERSION" | cut -d. -f2)
  if [ "$MAJOR" -gt 10 ] || { [ "$MAJOR" -eq 10 ] && [ "$MINOR" -ge 15 ]; }; then
    ok "macOS $VERSION (Catalina o posterior)"
  else
    fail "macOS $VERSION: se necesita 10.15 o posterior"
  fi
else
  say "AVISO  sistema $(uname -s): el instalador está pensado para macOS; se comprueba igualmente"
fi

# ── 2 · Node ────────────────────────────────────────────────────────────────
if command -v node >/dev/null 2>&1; then
  NODE_OK=$(node -e 'process.stdout.write(process.versions.node.split(".")[0] >= 18 ? "1" : "0")')
  if [ "$NODE_OK" = "1" ]; then ok "Node $(node -v)"; else fail "Node $(node -v): se necesita 18 o superior"; fi
else
  fail "Node no está instalado (18+). El worker lo necesita."
fi

# ── 3 · cliente psql ────────────────────────────────────────────────────────
PSQL_FOUND=""
for candidate in "${PSQL_BIN:-}" "$(command -v psql 2>/dev/null || true)" \
  /opt/homebrew/opt/libpq/bin/psql /usr/local/opt/libpq/bin/psql \
  /Applications/Postgres.app/Contents/Versions/latest/bin/psql; do
  if [ -n "$candidate" ] && [ -x "$candidate" ]; then PSQL_FOUND="$candidate"; break; fi
done
if [ -n "$PSQL_FOUND" ]; then
  ok "psql en $PSQL_FOUND"
  say "       añadí a $ENV_FILE:  PSQL_BIN=$PSQL_FOUND"
else
  fail "psql no está instalado. Opciones (elegí una, no las dos):
         · brew install libpq    (luego: brew link --force libpq, o usar /opt/homebrew/opt/libpq/bin/psql)
         · Postgres.app (Incluye psql; añadí su ruta a PSQL_BIN)"
fi

# ── 4 · directorios y permisos ──────────────────────────────────────────────
if [ "$CHECK" -eq 0 ]; then
  mkdir -p "$HIVE_HOME/secrets" "$HIVE_HOME/logs" "$HIVE_HOME/state"
  chmod 700 "$HIVE_HOME" "$HIVE_HOME/secrets" "$HIVE_HOME/logs" "$HIVE_HOME/state"
  ok "$HIVE_HOME preparado (700)"
else
  [ -d "$HIVE_HOME" ] && ok "$HIVE_HOME existe" || say "INFO  $HIVE_HOME todavía no existe (se creará al instalar)"
fi

if [ -e "$ROOT/.git" ] && printf '%s' "$HIVE_HOME" | grep -q "^$ROOT"; then
  fail "el directorio de secretos está DENTRO del repositorio: elegí otro con UGO_HIVE_HOME"
fi

# ── 5 · plantilla de configuración (nunca sobrescribe) ──────────────────────
if [ "$CHECK" -eq 0 ]; then
  if [ ! -f "$ENV_FILE" ]; then
    umask 077
    cat > "$ENV_FILE" <<'TPL'
# UGO Hive · configuración local. Este archivo NO se versiona y debe quedar en 600.
# Rellená sólo lo que falte; los secretos se leen de archivos, nunca se escriben aquí.

# Base de datos: ruta al archivo 600 con la URL del rol de trabajo.
# Se crea con: node scripts/hive/activate-logins.mjs --apply
HIVE_WORKER_DATABASE_URL_FILE=$HOME/.ugo-hive/secrets/hive-worker-database-url.url
HIVE_READER_DATABASE_URL_FILE=$HOME/.ugo-hive/secrets/hive-reader-database-url.url

# psql (si no está en el PATH):
# PSQL_BIN=/opt/homebrew/opt/libpq/bin/psql

# Backend local de inferencia (loopback obligatorio).
# HIVE_LOCAL_PROVIDER_URL=http://127.0.0.1:8123
# HIVE_LOCAL_PROVIDER_APPROVED=APROBADO
# HIVE_LOCAL_PROVIDER_SHAPE=hive        # hive | openai
# HIVE_LOCAL_PROVIDER_MODEL=local/free

# Agente: exactamente uno, y debe existir en el catálogo.
# HIVE_WORKER_AGENT=hugo-orchestrator
HIVE_WORKER_MAX_JOBS=1
HIVE_WORKER_MAX_ITERATIONS=1

# Interruptor de emergencia local (nivel 1): crear este archivo detiene al worker.
HIVE_WORKER_EMERGENCY_FILE=$HOME/.ugo-hive/EMERGENCY-STOP
TPL
    chmod 600 "$ENV_FILE"
    ok "plantilla creada en $ENV_FILE (600)"
  else
    ok "configuración existente respetada: $ENV_FILE"
  fi
fi

# ── 6 · qué hay ya instalado (sin tocar nada) ───────────────────────────────
if command -v node >/dev/null 2>&1; then
  say ""
  say "Backends locales detectados (no se instala ni se modifica nada):"
  node "$ROOT/scripts/hive/mac/detect-local-ai.mjs" --out "$HIVE_HOME/state/local-ai.json" \
    | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const r=JSON.parse(d);
        if(!r.findings.length) console.log("  ninguno");
        for(const f of r.findings) console.log(`  ${f.name}: ${f.running?"en ejecución":"instalado, parado"}${f.config_found.length?" · config en "+f.config_found.join(", "):""}`);
        for(const p of r.loopback_listeners) console.log(`  puerto ${p.port}: OpenAI-compatible=${p.openai_compatible}`);})'
fi

say ""
if [ "$PROBLEMS" -gt 0 ]; then
  say "RESULTADO: faltan $PROBLEMS requisito(s). Nada se ha modificado."
  exit 3
fi
say "RESULTADO: requisitos cubiertos."
say ""
say "SIGUIENTE PASO (una sola vez, con el rol de migraciones de Neon):"
say "  HIVE_MIGRATOR_DATABASE_URL='…' HIVE_CONFIRM_ACTIVATION=APLICAR \\"
say "    node scripts/hive/activate-logins.mjs --apply"
say "Después: docs/ugo-hive/GO_LIVE_PROCEDURE.md (paso 3 en adelante)."
