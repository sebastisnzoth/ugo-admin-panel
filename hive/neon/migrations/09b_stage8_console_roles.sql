-- UGO Hive · 09b · Roles y función de consola declarados por el paquete (idempotente).
--
-- Problema que corrige: el paquete 10→11 referenciaba `hive_console_ro` y
-- `hive_console_submit` como si ya existieran en el destino, y `hive/console-api/server.mjs`
-- exige `hive.console_submit_order`. En Neon TEST ambos roles y esa función existen (los creó
-- el operador a mano), pero el paquete no los reproducía: aplicado sobre un destino limpio o
-- sobre el esquema legacy real de las pruebas fallaba con 42704. Un paquete que sólo aplica
-- sobre una base "ya arreglada" no acredita nada.
--
-- Esta migración cierra esa brecha SIN ampliar privilegios:
--   hive_console_ro     → NOLOGIN, hereda SOLO `hive_reader` (lectura y métricas).
--   hive_console_submit → NOLOGIN, SIN pertenencia a worker ni a lector; sólo recibe EXECUTE
--                         sobre las funciones de consola concedidas explícitamente.
--
-- La contraseña y la pertenencia a LOGIN siguen fuera del repositorio: aquí sólo se declaran
-- roles de grupo y privilegios de función. Sobre Neon TEST es un no-op (nada se degrada).

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hive_console_ro') then
    create role hive_console_ro nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'hive_console_submit') then
    create role hive_console_submit nologin;
  end if;
end $$;

comment on role hive_console_ro     is 'UGO Hive: consola Super Admin, sólo lectura vía hive_reader.';
comment on role hive_console_submit is 'UGO Hive: consola Super Admin, sólo funciones de orden/plan. Sin cola.';

-- Lectura: la consola hereda exactamente los privilegios ya revisados de `hive_reader`.
grant hive_reader to hive_console_ro;
-- USAGE sin CREATE: el rol necesita resolver `hive.funcion(...)`; crear objetos sigue vedado.
grant usage on schema hive to hive_console_ro, hive_console_submit;
revoke create on schema hive from hive_console_ro, hive_console_submit;

do $$
begin
  -- Fail-loud si el paquete se aplica en el orden equivocado.
  if to_regclass('hive.jobs') is null then
    raise exception 'MIGRATION_ORDER: hive.jobs no existe; aplica 03_queue.sql antes de 09b';
  end if;
  if not exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                  where n.nspname = 'hive' and p.proname = 'enqueue_job') then
    raise exception 'MIGRATION_ORDER: hive.enqueue_job no existe; aplica 06_functions.sql antes de 09b';
  end if;
end $$;

-- ── Función de orden de la consola ────────────────────────────────────────────────────────
-- Una orden de Super Admin es EXACTAMENTE un encolado a Dirección ejecutiva (D1). El cliente
-- NO elige departamento ni agente: lo fija la función. Idempotencia por (requested_by,
-- request_id) dentro de la misma transacción, sin duplicar trabajo ni eventos.
--
-- Si Neon TEST ya tiene una versión compatible, `create or replace` la deja con esta forma
-- (el contrato público uuid,uuid,text → jsonb es el mismo que usa server.mjs).
create or replace function hive.console_submit_order(
  p_user uuid, p_request uuid, p_prompt text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_existing hive.jobs%rowtype;
  v_daily integer;
  v_per_day constant integer := 20;
begin
  if p_user is null or p_request is null then
    raise exception 'INVALID_REQUEST';
  end if;
  if p_prompt is null or length(btrim(p_prompt)) not between 1 and 2000 then
    raise exception 'INVALID_PROMPT';
  end if;
  if (select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop') then
    raise exception 'STOPPED';
  end if;

  -- Idempotencia: la misma (usuario, solicitud) nunca crea dos órdenes.
  select * into v_existing from hive.jobs
   where idempotency_key = 'sa:' || p_user::text || ':' || p_request::text;
  if v_existing.id is not null then
    if v_existing.prompt is distinct from btrim(p_prompt) then
      raise exception 'IDEMPOTENCY_CONFLICT';
    end if;
    return jsonb_build_object('accepted', true, 'deduplicated', true, 'job_id', v_existing.id,
                              'state', v_existing.state);
  end if;

  -- Cuota diaria por usuario (declarada en settings; por defecto 20).
  select count(*) into v_daily from hive.jobs
   where payload ->> 'source' = 'superadmin'
     and payload ->> 'requested_by' = p_user::text
     and created_at >= date_trunc('day', now() at time zone 'utc');
  if v_daily >= coalesce((select (value #>> '{}')::integer from hive.settings
                           where key = 'superadmin_daily_orders'), v_per_day) then
    raise exception 'DAILY_LIMIT';
  end if;

  return hive.enqueue_job(
    'sa:' || p_user::text || ':' || p_request::text,
    1,
    null,
    100::smallint,
    jsonb_build_object('source', 'superadmin', 'requested_by', p_user::text,
                       'request_id', p_request::text),
    now(),
    1,
    btrim(p_prompt));
end $fn$;

revoke all on function hive.console_submit_order(uuid, uuid, text) from public;
grant execute on function hive.console_submit_order(uuid, uuid, text) to hive_console_submit;

-- El rol de escritura de consola NO hereda del worker: no reserva ni completa trabajo.
do $$
begin
  if pg_has_role('hive_console_submit', 'hive_worker', 'member') then
    revoke hive_worker from hive_console_submit;
  end if;
  if pg_has_role('hive_console_submit', 'hive_reader', 'member') then
    revoke hive_reader from hive_console_submit;
  end if;
end $$;

-- Privilegios de tabla para el rol de escritura de consola: ninguno.
revoke all on all tables in schema hive from hive_console_submit;
