#!/bin/sh
# UGO Hive · observación de 24 horas (sólo lectura).
#
#   sh scripts/hive/mac/observe.sh --check          # ¿se puede observar ya?
#   sh scripts/hive/mac/observe.sh --confirm        # lanza la vigilancia en segundo plano
#   sh scripts/hive/mac/observe.sh --stop
#
# Se NIEGA a empezar si no hay ejecución real: exige al menos una tarea SUCCEEDED/DONE
# ejecutada por el proveedor LOCAL. Vigilar un sistema que no ha ejecutado nada no demuestra
# nada, y presentarlo como observación operativa sería inventar resultados.
#
# Escribe: docs/ugo-hive/evidence/hive-watch-24h.jsonl (+ .summary.json) y
#          ~/.ugo-hive/logs/watch-24h.log. No escribe en la base.

set -eu

ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
HIVE_HOME="${UGO_HIVE_HOME:-$HOME/.ugo-hive}"
ENV_FILE="${UGO_HIVE_ENV:-$HIVE_HOME/hive.env}"
OUT="$ROOT/docs/ugo-hive/evidence/hive-watch-24h.jsonl"
LOG="$HIVE_HOME/logs/watch-24h.log"
PIDFILE="$HIVE_HOME/state/watch.pid"
HOURS="${HIVE_WATCH_HOURS:-24}"
INTERVAL="${HIVE_WATCH_INTERVAL_SECONDS:-300}"

load_env() {
  if [ -f "$ENV_FILE" ]; then set -a; . "$ENV_FILE"; set +a; fi
  if [ -z "${HIVE_READER_DATABASE_URL:-}" ] && [ -n "${HIVE_READER_DATABASE_URL_FILE:-}" ] && [ -r "$HIVE_READER_DATABASE_URL_FILE" ]; then
    HIVE_READER_DATABASE_URL=$(cat "$HIVE_READER_DATABASE_URL_FILE"); export HIVE_READER_DATABASE_URL
  fi
}

real_execution() {
  # Sólo lectura, con el rol de lector: cuenta tareas reales ejecutadas por el proveedor local.
  node "$ROOT/scripts/hive/mac/has-real-execution.mjs" 2>/dev/null || echo "0"
}

check() {
  load_env
  problems=0
  [ -n "${HIVE_READER_DATABASE_URL:-}" ] || { echo "FALTA HIVE_READER_DATABASE_URL (o su archivo 600)"; problems=$((problems + 1)); }
  if [ -n "${HIVE_READER_DATABASE_URL:-}" ]; then
    count=$(real_execution)
    case "$count" in ''|*[!0-9]*) count=0 ;; esac
    if [ "$count" -ge 1 ]; then
      echo "OK   hay $count tarea(s) reales ejecutadas por el proveedor local"
    else
      echo "FALTA una tarea real SUCCEEDED/DONE con provider=local (hay ${count:-0})"
      problems=$((problems + 1))
    fi
  fi
  if command -v psql >/dev/null 2>&1 || [ -n "${PSQL_BIN:-}" ]; then echo "OK   psql disponible"; else echo "FALTA psql"; problems=$((problems + 1)); fi
  echo "ventana: ${HOURS} h · intervalo: ${INTERVAL} s · salida: $OUT"
  [ "$problems" -eq 0 ] || { echo "RESULTADO: no se puede observar todavía ($problems problema(s))."; return 3; }
  echo "RESULTADO: listo para observar."
}

start() {
  check >/dev/null 2>&1 || { check; echo "No se lanza la observación."; exit 3; }
  load_env
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then echo "ya está observando (pid $(cat "$PIDFILE"))"; exit 4; fi
  mkdir -p "$HIVE_HOME/logs" "$HIVE_HOME/state" "$(dirname "$OUT")"
  nohup node "$ROOT/scripts/hive/watch-24h.mjs" --hours "$HOURS" --interval-seconds "$INTERVAL" --out "$OUT" >>"$LOG" 2>&1 &
  printf '%s\n' "$!" > "$PIDFILE"; chmod 600 "$PIDFILE"
  sleep 2
  if kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    echo "observación iniciada · pid $(cat "$PIDFILE") · $HOURS h cada $INTERVAL s"
    echo "log: $LOG"; echo "datos: $OUT"
    echo "detener con: sh scripts/hive/mac/observe.sh --stop"
  else
    echo "la observación terminó al arrancar:"; tail -n 20 "$LOG" || true; rm -f "$PIDFILE"; exit 5
  fi
}

stop() {
  if [ -f "$PIDFILE" ] && kill -0 "$(cat "$PIDFILE")" 2>/dev/null; then
    pid=$(cat "$PIDFILE"); kill -TERM "$pid"; echo "observación detenida (pid $pid)"; rm -f "$PIDFILE"
  else
    echo "no hay observación en curso"; rm -f "$PIDFILE"
  fi
}

case "${1:---check}" in
  --check) check ;;
  --confirm) start ;;
  --stop) stop ;;
  *) echo "uso: $0 --check|--confirm|--stop"; exit 2 ;;
esac
