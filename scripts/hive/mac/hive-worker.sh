#!/bin/sh
# UGO Hive · arranque, parada y diagnóstico del worker LOCAL (macOS / cualquier Unix).
#
#   sh scripts/hive/mac/hive-worker.sh start      # un proceso en segundo plano
#   sh scripts/hive/mac/hive-worker.sh stop
#   sh scripts/hive/mac/hive-worker.sh status
#   sh scripts/hive/mac/hive-worker.sh doctor     # comprobación completa, no arranca nada
#   sh scripts/hive/mac/hive-worker.sh logs [n]
#   sh scripts/hive/mac/hive-worker.sh emergency on|off|status
#
# Reglas: un solo worker a la vez; nunca arranca si el interruptor de emergencia está activo;
# las credenciales se leen de archivos 600 (nunca de la línea de comandos); no descarga nada.

set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
HIVE_HOME="${UGO_HIVE_HOME:-$HOME/.ugo-hive}"
ENV_FILE="${UGO_HIVE_ENV:-$HIVE_HOME/hive.env}"
LOG="$HIVE_HOME/logs/worker.log"
PIDFILE="$HIVE_HOME/state/worker.pid"
EMERGENCY_FILE_DEFAULT="$HIVE_HOME/EMERGENCY-STOP"
WORKER="$ROOT/hive/worker/worker.mjs"

load_env() {
  if [ -f "$ENV_FILE" ]; then
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE"
    set +a
  fi
  if [ -z "${HIVE_WORKER_DATABASE_URL:-}" ] && [ -n "${HIVE_WORKER_DATABASE_URL_FILE:-}" ] && [ -r "$HIVE_WORKER_DATABASE_URL_FILE" ]; then
    HIVE_WORKER_DATABASE_URL=$(cat "$HIVE_WORKER_DATABASE_URL_FILE")
    export HIVE_WORKER_DATABASE_URL
  fi
  if [ -z "${HIVE_READER_DATABASE_URL:-}" ] && [ -n "${HIVE_READER_DATABASE_URL_FILE:-}" ] && [ -r "$HIVE_READER_DATABASE_URL_FILE" ]; then
    HIVE_READER_DATABASE_URL=$(cat "$HIVE_READER_DATABASE_URL_FILE")
    export HIVE_READER_DATABASE_URL
  fi
}

pid_of_pidfile() {
  [ -f "$PIDFILE" ] || return 1
  pid=$(cat "$PIDFILE" 2>/dev/null || echo "")
  [ -n "$pid" ] || return 1
  kill -0 "$pid" 2>/dev/null || return 1
  printf '%s' "$pid"
}

emergency_file() { printf '%s' "${HIVE_WORKER_EMERGENCY_FILE:-$EMERGENCY_FILE_DEFAULT}"; }

cmd_start() {
  load_env
  if pid_of_pidfile >/dev/null 2>&1; then
    echo "Ya hay un worker en ejecución (pid $(pid_of_pidfile))."; exit 4
  fi
  ef=$(emergency_file)
  if [ -e "$ef" ]; then
    echo "INTERRUPTOR DE EMERGENCIA ACTIVO ($ef). No se arranca nada."
    echo "Retiralo con: sh scripts/hive/mac/hive-worker.sh emergency off"
    exit 5
  fi
  [ -n "${HIVE_WORKER_DATABASE_URL:-}" ] || { echo "Falta HIVE_WORKER_DATABASE_URL (o su archivo)."; exit 2; }
  [ -n "${HIVE_WORKER_PROVIDER:-}" ] || { echo "Falta HIVE_WORKER_PROVIDER (local)."; exit 2; }
  [ -n "${HIVE_WORKER_AGENT:-}" ] || { echo "Falta HIVE_WORKER_AGENT (un único agente)."; exit 2; }
  mkdir -p "$HIVE_HOME/logs" "$HIVE_HOME/state"
  # Un único ciclo por invocación salvo que se pida lo contrario en el entorno.
  nohup node "$WORKER" >>"$LOG" 2>&1 &
  pid=$!
  printf '%s\n' "$pid" > "$PIDFILE"
  chmod 600 "$PIDFILE"
  sleep 1
  if kill -0 "$pid" 2>/dev/null; then
    echo "worker arrancado · pid $pid · log $LOG"
  else
    echo "el worker terminó al arrancar. Últimas líneas:"
    tail -n 15 "$LOG" 2>/dev/null || true
    rm -f "$PIDFILE"
    exit 6
  fi
}

cmd_stop() {
  pid=$(pid_of_pidfile 2>/dev/null || echo "")
  if [ -z "$pid" ]; then echo "No hay worker en ejecución."; rm -f "$PIDFILE"; return 0; fi
  kill -TERM "$pid" 2>/dev/null || true
  i=0
  while kill -0 "$pid" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 0.5; i=$((i + 1)); done
  if kill -0 "$pid" 2>/dev/null; then kill -KILL "$pid" 2>/dev/null || true; echo "worker detenido a la fuerza (pid $pid)"; else echo "worker detenido (pid $pid)"; fi
  rm -f "$PIDFILE"
}

cmd_status() {
  load_env
  echo "configuración: $ENV_FILE"
  echo "emergencia:    $(emergency_file) $([ -e "$(emergency_file)" ] && echo 'ACTIVA' || echo 'inactiva')"
  if pid=$(pid_of_pidfile 2>/dev/null); then
    echo "worker:        en ejecución (pid $pid)"
    ps -o etime= -p "$pid" 2>/dev/null | sed 's/^/tiempo activo:  /' || true
  else
    echo "worker:        parado"
  fi
  echo "--- últimas líneas del log ---"
  tail -n 12 "$LOG" 2>/dev/null || echo "(sin log todavía)"
}

cmd_logs() { tail -n "${1:-60}" "$LOG" 2>/dev/null || echo "(sin log todavía)"; }

cmd_emergency() {
  ef=$(emergency_file)
  case "${1:-status}" in
    on) mkdir -p "$(dirname "$ef")"; : > "$ef"; echo "emergencia ACTIVA ($ef): ningún worker arrancará ni seguirá trabajando";;
    off) rm -f "$ef"; echo "emergencia retirada";;
    status) [ -e "$ef" ] && echo "ACTIVA ($ef)" || echo "inactiva";;
    *) echo "uso: emergency on|off|status"; exit 2;;
  esac
}

cmd_doctor() {
  load_env
  failures=0
  echo "== UGO Hive · diagnóstico local =="
  echo "repo:          $ROOT"
  echo "configuración: $ENV_FILE $([ -f "$ENV_FILE" ] && echo '(presente)' || echo '(AUSENTE)')"
  command -v node >/dev/null 2>&1 && echo "node:          $(node -v)" || { echo "node:          AUSENTE"; failures=$((failures + 1)); }
  if [ -n "${PSQL_BIN:-}" ] && [ -x "$PSQL_BIN" ]; then echo "psql:          $PSQL_BIN"; elif command -v psql >/dev/null 2>&1; then echo "psql:          $(command -v psql)"; else echo "psql:          AUSENTE"; failures=$((failures + 1)); fi
  echo "emergencia:    $(emergency_file) $([ -e "$(emergency_file)" ] && echo 'ACTIVA' || echo 'inactiva')"
  if pid=$(pid_of_pidfile 2>/dev/null); then echo "worker:        en ejecución (pid $pid)"; else echo "worker:        parado"; fi

  echo ""
  echo "-- identidad y permisos del rol de trabajo --"
  if [ -n "${HIVE_WORKER_DATABASE_URL:-}" ]; then
    if node "$ROOT/scripts/hive/secret-setup.mjs" --connect >/dev/null 2>&1; then echo "OK   rol conecta"; else echo "FALLO rol de trabajo"; failures=$((failures + 1)); fi
  else
    echo "FALTA HIVE_WORKER_DATABASE_URL (o su archivo 600)"; failures=$((failures + 1))
  fi

  echo ""
  echo "-- backend local de inferencia --"
  if [ -n "${HIVE_LOCAL_PROVIDER_URL:-}" ]; then
    if node "$ROOT/scripts/hive/local-provider-check.mjs" --deep >/dev/null 2>&1; then echo "OK   infiere y declara coste 0"; else echo "FALLO backend local (revisá la salida completa con: node scripts/hive/local-provider-check.mjs --deep)"; failures=$((failures + 1)); fi
  else
    echo "INFO sin backend local configurado (el worker no podrá ejecutar tareas)"
  fi

  echo ""
  echo "-- worker --"
  node "$WORKER" --self-check >/dev/null 2>&1 && echo "OK   --self-check" || { echo "FALLO --self-check"; failures=$((failures + 1)); }

  echo ""
  echo "-- backends ya instalados (no se toca ninguno) --"
  node "$ROOT/scripts/hive/mac/detect-local-ai.mjs" | node -e 'let d="";process.stdin.on("data",c=>d+=c).on("end",()=>{const r=JSON.parse(d);console.log(r.findings.length?r.findings.map(f=>`  ${f.name}: ${f.running?"en ejecución":"parado"}`).join("\n"):"  ninguno");})'

  echo ""
  if [ "$failures" -gt 0 ]; then echo "RESULTADO: $failures problema(s)."; exit 3; fi
  echo "RESULTADO: todo listo."
}

case "${1:-status}" in
  start) cmd_start ;;
  stop) cmd_stop ;;
  status) cmd_status ;;
  doctor) cmd_doctor ;;
  logs) shift || true; cmd_logs "${1:-60}" ;;
  emergency) shift || true; cmd_emergency "${1:-status}" ;;
  *) echo "uso: $0 start|stop|status|doctor|logs [n]|emergency on|off|status"; exit 2 ;;
esac
