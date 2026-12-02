#!/usr/bin/env bash
# UGO Hive · aplicación del paquete de migraciones (idempotente, atómica y con puerta de destino).
#
#   HIVE_TEST_DATABASE_URL='postgresql://…' hive/neon/apply.sh preflight
#   HIVE_TEST_DATABASE_URL='postgresql://…' hive/neon/apply.sh verify
#   HIVE_TEST_DATABASE_URL='postgresql://…' hive/neon/apply.sh apply
#
# Primera aplicación a una base no registrada exige confirmación explícita, porque la
# identidad del destino NO puede deducirse de una variable:
#   HIVE_CONFIRM_FIRST_APPLY=APLICAR hive/neon/apply.sh apply
# Opcional, si ya se conoce la huella del servidor:  HIVE_EXPECTED_FINGERPRINT=<sha256>
#
# Reglas:
#   · la URL nunca se imprime ni se escribe en disco;
#   · todas las migraciones corren en UNA transacción (si algo falla, no queda a medias);
#   · el destino se valida dentro de SQL (00) y además aquí, por host;
#   · no existe ninguna ruta que borre datos ni esquemas.

set -euo pipefail

ACTION="${1:-}"
PROJECT_ID="${HIVE_PROJECT_ID:-dry-heart-24391962}"
DATABASE_NAME="${HIVE_DATABASE_NAME:-hive}"
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ -z "${HIVE_TEST_DATABASE_URL:-}" ]; then
  echo "ERROR: falta HIVE_TEST_DATABASE_URL (secreto de entorno; nunca en el repositorio)." >&2
  exit 1
fi
# El destino debe ser la base Neon de Hive. Se rechaza Arena/Supabase antes de conectar.
case "$HIVE_TEST_DATABASE_URL" in
  *supabase.co*|*supabase.com*|*trfsjuseqjxlhrxuvdsm*|*tmossnqfwfwjrtzwcbmm*)
    echo "ERROR: el destino apunta a UGO Arena/Supabase. Hive no migra Arena." >&2; exit 1;;
  *neon.tech*|*localhost*|*127.0.0.1*|*%2Ftmp*|*host=/tmp*) ;;
  *) echo "ERROR: destino no reconocido como Neon/Postgres local autorizado." >&2; exit 1;;
esac
command -v psql >/dev/null || { echo "ERROR: falta psql (postgresql-client)." >&2; exit 1; }

# PGOPTIONS transporta los parámetros de la puerta de destino; nunca viajan por argv.
SETTINGS="-c hive.target_project=${PROJECT_ID} -c hive.target_database=${DATABASE_NAME}"
if [ "${HIVE_CONFIRM_FIRST_APPLY:-}" = "APLICAR" ]; then
  SETTINGS="$SETTINGS -c hive.confirm_first_apply=APLICAR"
fi
if [ -n "${HIVE_EXPECTED_FINGERPRINT:-}" ]; then
  SETTINGS="$SETTINGS -c hive.expected_fingerprint=${HIVE_EXPECTED_FINGERPRINT}"
fi
export PGOPTIONS="$SETTINGS"
PSQL=(psql "$HIVE_TEST_DATABASE_URL" -v ON_ERROR_STOP=1 -X -q)

# Lista explícita y ordenada del paquete. Se contrasta con el directorio ANTES de conectar:
# si alguien añade una migración y no la enumera aquí, esto falla en vez de aplicar el paquete
# a medias. Es exactamente lo que dejó 09…11b fuera del paquete sin que se notara.
MIGRATIONS=(
  00_destination_and_meta.sql
  01_roles.sql
  02_catalog.sql
  03_queue.sql
  04_job_effects.sql
  05_provider_budget.sql
  06_functions.sql
  07_grants.sql
  08_verify.sql
  09_stage7_knowledge.sql
  09b_stage8_console_roles.sql
  10_stage7_quality_review.sql
  11_stage8_department_plans.sql
  11b_stage8_plan_authorization.sql
  11c_stage8_worker_delegation_context.sql
  11d_stage8_plan_status_predicate_fix.sql
  11e_stage8_plan_readback.sql
  12_stage12_company_missions.sql
  15_stage15_task_authorization.sql
)

validate_migrations() {
  local name
  missing_on_disk=()
  for name in "${MIGRATIONS[@]}"; do
    [ -f "$DIR/migrations/$name" ] || missing_on_disk+=("$name")
  done
  if [ ${#missing_on_disk[@]} -gt 0 ]; then
    echo "ERROR: la lista de apply.sh nombra migraciones que no existen: ${missing_on_disk[*]}" >&2
    exit 1
  fi
  listed="$(printf '%s\n' "${MIGRATIONS[@]}" | sort)"
  on_disk="$(cd "$DIR/migrations" && ls -1 *.sql | sort)"
  if [ "$listed" != "$on_disk" ]; then
    echo "ERROR: hay migraciones en disco que apply.sh no aplicaría (o al revés)." >&2
    diff <(printf '%s\n' "$on_disk") <(printf '%s\n' "$listed") >&2 || true
    exit 1
  fi
}

case "$ACTION" in
  preflight)
    "${PSQL[@]}" -f "$DIR/preflight.sql"
    ;;
  verify)
    "${PSQL[@]}" -f "$DIR/migrations/08_verify.sql"
    ;;
  apply)
    validate_migrations
    echo "== preflight (solo lectura) =="
    "${PSQL[@]}" -f "$DIR/preflight.sql" | tail -n 40
    echo "== aplicando migraciones en una única transacción =="
    FILES=()
    for name in "${MIGRATIONS[@]}"; do FILES+=(-f "$DIR/migrations/$name"); done
    echo "== ${#MIGRATIONS[@]} migraciones, en este orden =="
    printf '   %s\n' "${MIGRATIONS[@]}"
    # --single-transaction: cualquier error revierte TODO. Nada queda a medias.
    "${PSQL[@]}" --single-transaction "${FILES[@]}"
    echo "== estado final =="
    "${PSQL[@]}" -At -F' | ' \
      -c "select 'schema_version', value from hive.meta where key='schema_version'" \
      -c "select 'destination_fingerprint', left(value, 16) || '…' from hive.meta where key='destination_fingerprint'" \
      -c "select 'departments', count(*) from hive.departments" \
      -c "select 'agents_total', count(*) from hive.agents" \
      -c "select 'agents_legacy_preserved', count(*) from hive.agents where legacy_status is not null" \
      -c "select 'agents_operative', count(*) from hive.agents where state='OPERATIVE'" \
      -c "select 'jobs', count(*) from hive.jobs" \
      -c "select 'jobs_finished', count(*) from hive.jobs where state in ('SUCCEEDED','FAILED','CANCELLED')" \
      -c "select 'jobs_queued', count(*) from hive.jobs where state='QUEUED'" \
      -c "select 'department_plans', count(*) from hive.department_plans" \
      -c "select 'plan_authorization', count(*) from hive.plan_authorization" \
      -c "select 'plan_execution_authorized', value #>> '{}' from hive.settings where key='plan_execution_authorized'" \
      -c "select 'emergency_stop', coalesce((select value #>> '{}' from hive.settings where key='emergency_stop'), 'ausente')" \
      -c "select 'queue', hive.queue_metrics()::text"
    ;;
  *)
    echo "Uso: $0 {preflight|apply|verify}" >&2
    exit 2;;
esac
