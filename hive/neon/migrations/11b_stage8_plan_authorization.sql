-- UGO Hive · 10b · Autorización humana de ejecución de un plan (etapa 8, misión 2).
--
-- El plan es PLAN_ONLY. Para ejecutarlo hace falta una AUTORIZACIÓN registrada en la base,
-- emitida por un Super Admin identificado. No se concede permiso por prompt, ni por el texto
-- de la orden, ni por el nombre de un agente: si no hay fila en `hive.plan_authorization`,
-- `hive.console_dispatch_plan_task` se niega.
--
-- Tabla aditiva, sin tocar historia: no se borra ni se reescribe ningún plan existente.
--   · una autorización por plan (requested_by + request_id);
--   · sólo puede ser REVOKED o EXECUTE_APPROVED; no existe "auto-aprobado";
--   · un plan BLOQUEADO por el catálogo no se puede autorizar;
--   · la revocación conserva la fila (fecha y autor) en vez de borrarla.

-- The existing job key and context contract use request_id alone. Enforce global uniqueness
-- before granting dispatch so identical client UUIDs cannot alias another user's plan.
create unique index if not exists department_plans_request_id_unique on hive.department_plans(request_id);

create table if not exists hive.plan_authorization (
  requested_by uuid not null,
  request_id   uuid not null,
  mode         text not null check (mode in ('EXECUTE_APPROVED', 'REVOKED')),
  approved_by  text not null check (length(btrim(approved_by)) between 8 and 200),
  reason       text not null check (length(btrim(reason)) between 8 and 500),
  created_at   timestamptz not null default now(),
  revoked_at   timestamptz,
  revoked_by   text,
  primary key (requested_by, request_id),
  foreign key (requested_by, request_id) references hive.department_plans (requested_by, request_id)
);

revoke all on hive.plan_authorization from public;
grant select on hive.plan_authorization to hive_console_ro;

comment on table hive.plan_authorization is
  'UGO Hive: autorización humana explícita para ejecutar un plan persistido. Sin fila, no se despacha.';

-- ── Autorizar ────────────────────────────────────────────────────────────────────────────
create or replace function hive.console_authorize_plan(
  p_user uuid, p_request uuid, p_approved_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_plan hive.department_plans%rowtype;
  v_row  hive.plan_authorization%rowtype;
begin
  if p_user is null or p_request is null then raise exception 'INVALID_REQUEST'; end if;
  if p_approved_by is null or length(btrim(p_approved_by)) < 8 then raise exception 'AUTHORIZER_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from hive.settings where key = 'plan_execution_authorized'
                  and (value #>> '{}') = 'true') then
    raise exception 'PLAN_EXECUTION_DISABLED';
  end if;

  select * into v_plan from hive.department_plans
   where requested_by = p_user and request_id = p_request;
  if v_plan.request_id is null then raise exception 'PLAN_NOT_FOUND'; end if;
  if v_plan.plan ->> 'status' = 'BLOCKED' then raise exception 'PLAN_BLOCKED'; end if;
  if v_plan.plan -> 'execution_authorized' is distinct from 'false'::jsonb then
    raise exception 'INVALID_PLAN';
  end if;

  insert into hive.plan_authorization(requested_by, request_id, mode, approved_by, reason)
  values (p_user, p_request, 'EXECUTE_APPROVED', btrim(p_approved_by), btrim(p_reason))
  on conflict (requested_by, request_id) do update
    set mode = 'EXECUTE_APPROVED', approved_by = excluded.approved_by,
        reason = excluded.reason, created_at = now(), revoked_at = null, revoked_by = null
  returning * into v_row;

  return jsonb_build_object('authorized', true, 'mode', v_row.mode,
                            'approved_by', v_row.approved_by, 'created_at', v_row.created_at);
end $fn$;

-- ── Revocar ──────────────────────────────────────────────────────────────────────────────
-- No borra: marca. Un plan revocado no puede volver a despacharse hasta una nueva autorización.
create or replace function hive.console_revoke_plan(
  p_user uuid, p_request uuid, p_revoked_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_row hive.plan_authorization%rowtype;
begin
  if p_revoked_by is null or length(btrim(p_revoked_by)) < 8 then raise exception 'AUTHORIZER_REQUIRED'; end if;
  update hive.plan_authorization
     set mode = 'REVOKED', revoked_at = now(), revoked_by = btrim(p_revoked_by),
         reason = coalesce(nullif(btrim(p_reason), ''), reason)
   where requested_by = p_user and request_id = p_request
   returning * into v_row;
  if v_row.request_id is null then raise exception 'AUTHORIZATION_NOT_FOUND'; end if;
  return jsonb_build_object('revoked', true, 'mode', v_row.mode, 'revoked_at', v_row.revoked_at);
end $fn$;

-- ── Despachar una tarea del plan ─────────────────────────────────────────────────────────
-- Encola UN trabajo para UNA tarea del plan, y sólo si:
--   · el plan existe y es del mismo usuario;
--   · hay autorización vigente (EXECUTE_APPROVED);
--   · la tarea pertenece al plan;
--   · TODAS sus dependencias ya figuran SUCCEEDED (estado real, no declarado);
--   · nada falló entre sus dependencias;
--   · el agente está OPERATIVE en el catálogo real — no se activa nada aquí.
-- La idempotencia la da `hive.enqueue_job` con la clave `plan:<request>:<task_key>`.
create or replace function hive.console_dispatch_plan_task(
  p_user uuid, p_request uuid, p_task text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_plan hive.department_plans%rowtype;
  v_auth hive.plan_authorization%rowtype;
  v_task jsonb;
  v_dep jsonb;
  v_dep_key text;
  v_job_id uuid;
  v_state text;
  v_failed text;
  v_missing text;
begin
  if p_user is null or p_request is null or p_task is null then raise exception 'INVALID_REQUEST'; end if;

  -- La parada de emergencia manda sobre cualquier autorización previa: si está activa no se
  -- encola ni una tarea más. Se comprueba aquí, en el servidor, no en el cliente.
  if (select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop') then
    raise exception 'STOPPED';
  end if;

  if not exists (select 1 from hive.settings where key='plan_execution_authorized' and value='true'::jsonb) then
    raise exception 'PLAN_EXECUTION_DISABLED';
  end if;
  select * into v_plan from hive.department_plans
   where requested_by = p_user and request_id = p_request;
  if v_plan.request_id is null then raise exception 'PLAN_NOT_FOUND'; end if;

  select * into v_auth from hive.plan_authorization
   where requested_by = p_user and request_id = p_request and mode = 'EXECUTE_APPROVED';
  if v_auth.request_id is null then raise exception 'AUTHORIZATION_REQUIRED'; end if;

  select t into v_task from jsonb_array_elements(v_plan.plan -> 'tasks') t
   where t ->> 'task_key' = p_task;
  if v_task is null then raise exception 'TASK_NOT_IN_PLAN'; end if;

  -- Dependencias: se exige éxito real de todas. Un fallo bloquea; una pendiente espera.
  select string_agg(d #>> '{}', ',') into v_failed
    from jsonb_array_elements(coalesce(v_task -> 'depends_on', '[]'::jsonb)) d
   where exists (select 1 from hive.jobs j
                  where j.idempotency_key = 'plan:' || p_request::text || ':' || (d #>> '{}')
                    and j.state = 'FAILED');
  if v_failed is not null then raise exception 'DEPENDENCY_FAILED: %', v_failed; end if;

  select string_agg(d #>> '{}', ',') into v_missing
    from jsonb_array_elements(coalesce(v_task -> 'depends_on', '[]'::jsonb)) d
   where not exists (select 1 from hive.jobs j
                      where j.idempotency_key = 'plan:' || p_request::text || ':' || (d #>> '{}')
                        and j.state = 'SUCCEEDED');
  if v_missing is not null then raise exception 'DEPENDENCY_PENDING: %', v_missing; end if;

  -- Autorización del agente: OPERATIVE en el catálogo. No se promueve nada.
  if not exists (select 1 from hive.agents a
                  where a.agent_key = v_task ->> 'agent_key'
                    and a.department_id = (v_task ->> 'department_id')::int
                    and a.state = 'OPERATIVE') then
    raise exception 'AGENT_NOT_AUTHORIZED: % en % no está OPERATIVE',
      v_task ->> 'agent_key', v_task ->> 'department_id';
  end if;

  insert into hive.jobs (idempotency_key, department_id, agent_key, agent_name, prompt,
                         priority, payload, available_at, max_attempts)
  values ('plan:' || p_request::text || ':' || p_task,
          (v_task ->> 'department_id')::int,
          v_task ->> 'agent_key',
          (select a.name from hive.agents a where a.agent_key = v_task ->> 'agent_key'),
          v_plan.prompt,
          100,
          jsonb_build_object('source', 'plan', 'requested_by', p_user::text,
                             'request_id', p_request::text, 'plan_task', p_task,
                             'plan_version', v_plan.plan ->> 'version',
                             'profile', v_task -> 'profile'),
          now(),
          1)
  on conflict (idempotency_key) do nothing
  returning id into v_job_id;

  if v_job_id is null then
    select j.id, j.state into v_job_id, v_state from hive.jobs j
     where j.idempotency_key = 'plan:' || p_request::text || ':' || p_task;
    return jsonb_build_object('accepted', true, 'deduplicated', true, 'job_id', v_job_id, 'state', v_state);
  end if;

  insert into hive.job_events (job_id, event, actor, detail)
  values (v_job_id, 'PLAN_TASK_ENQUEUED', 'hive.console_dispatch_plan_task',
          jsonb_build_object('request_id', p_request::text, 'plan_task', p_task,
                             'approved_by', v_auth.approved_by));

  return jsonb_build_object('accepted', true, 'deduplicated', false, 'job_id', v_job_id,
                            'state', 'QUEUED', 'plan_task', p_task);
end $fn$;

revoke all on function hive.console_authorize_plan(uuid, uuid, text, text) from public;
revoke all on function hive.console_revoke_plan(uuid, uuid, text, text) from public;
revoke all on function hive.console_dispatch_plan_task(uuid, uuid, text) from public;

-- Ejecución por la consola de escritura; lectura de autorizaciones por la consola de lectura.
grant execute on function hive.console_authorize_plan(uuid, uuid, text, text) to hive_console_submit;
grant execute on function hive.console_revoke_plan(uuid, uuid, text, text) to hive_console_submit;
-- Deployment hold: dispatch remains unavailable until the real worker, authorization
-- recheck and lease-bound context are verified. A separate reviewed migration enables it.
revoke execute on function hive.console_dispatch_plan_task(uuid, uuid, text) from hive_console_submit;

-- Interruptor explícito: la ejecución de planes nace DESACTIVADA. Activarla es una decisión
-- humana separada (hive.settings.plan_execution_authorized = true), no un efecto del deploy.
insert into hive.settings(key, value)
values ('plan_execution_authorized', 'false'::jsonb)
on conflict (key) do nothing;

-- El interruptor de emergencia se DECLARA. El worker ya lo trata como "ausente = false", pero
-- un `update hive.settings set value='true' where key='emergency_stop'` sobre una fila que no
-- existe afecta a cero filas y falla en silencio: es exactamente el tipo de parada que no
-- puede depender de que alguien recuerde hacer un INSERT. También permite mostrarlo en la
-- consola sin inventar el valor.
insert into hive.settings(key, value, note)
values ('emergency_stop', 'false'::jsonb, 'Parada de emergencia nivel 2 (base). true = no se ejecuta nada.')
on conflict (key) do nothing;
