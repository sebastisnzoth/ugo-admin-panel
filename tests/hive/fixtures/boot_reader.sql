-- Fixture mínimo para probar el ARRANQUE del servicio (no el comportamiento de datos).
--
-- `server.mjs` se niega a arrancar si el login de lectura puede escribir o ejecutar la cola
-- (`readerFacts`). Para probar el arranque de la imagen no hace falta el esquema completo de Neon:
-- basta con el rol `hive_reader`, una tabla `hive.jobs` y las funciones que el chequeo consulta,
-- concedidas en modo sólo lectura. Los permisos de escritura se REVOCAN explícitamente: PostgreSQL
-- concede EXECUTE a PUBLIC por defecto y sin esto el arranque fallaría con HAS_WRITE_PRIVILEGE /
-- CAN_RUN_QUEUE (que es, precisamente, lo que la guarda debe detectar).

create schema if not exists hive;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'hive_reader') then
    create role hive_reader noinherit;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'hive_console_ro') then
    create role hive_console_ro login password 'boot-local-harness-0123456789abcdef' in role hive_reader;
  end if;
end
$$;

create table if not exists hive.jobs (
  id uuid primary key default gen_random_uuid(),
  state text not null default 'QUEUED',
  created_at timestamptz not null default now()
);

create or replace function hive.queue_metrics() returns jsonb
  language sql stable as $$ select jsonb_build_object('queued', 0) $$;

create or replace function hive.reserve_job(p_agent text, p_max integer, p_lease text) returns jsonb
  language sql stable as $$ select '{}'::jsonb $$;

create or replace function hive.complete_job(p_id uuid, p_state text, p_tokens bigint, p_result jsonb, p_error text) returns jsonb
  language sql stable as $$ select '{}'::jsonb $$;

revoke all on schema hive from public;
revoke all on function hive.queue_metrics() from public;
revoke all on function hive.reserve_job(text, integer, text) from public;
revoke all on function hive.complete_job(uuid, text, bigint, jsonb, text) from public;

grant usage on schema hive to hive_reader;
grant select on hive.jobs to hive_reader;
grant execute on function hive.queue_metrics() to hive_reader;
