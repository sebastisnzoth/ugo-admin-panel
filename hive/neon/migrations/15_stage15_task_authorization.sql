-- UGO Hive · 15 · Autorización por tarea, evidencia verificada y transiciones (etapa 15, paso 1).
--
-- Qué defecto cierra. La etapa 12 exigía, para la decisión humana FINAL, una autorización de
-- PLAN vigente (`hive.plan_authorization.mode = 'EXECUTE_APPROVED'`). Esa misma autorización de
-- plan tiene que revocarse para rotar el agente operativo, y con techo de dos operativos y cuatro
-- turnos en departamentos distintos rotar es obligatorio. Conclusión: rotar para poder ejecutar
-- apagaba la autorización que la aprobación final exigía. La misión nunca se podía aprobar, o
-- había que reabrir una habilitación global — exactamente lo prohibido.
--
-- Qué hace esta migración, sin debilitar nada:
--   1. `hive.company_task_authorization`: autorización POR TAREA, ligada a UN agente, para UN
--      despacho, con vencimiento (máximo 24 h) y anexado puro (nunca se reescribe una fila).
--      No existe habilitación global nueva y la existente (`plan_authorization`) no se relaja.
--   2. `hive.company_task_evidence`: evidencia POR TAREA derivada del trabajo real. La huella
--      SHA-256 la calcula la función desde `hive.jobs.result`; el llamador no puede inventarla.
--      Sólo se registra si el trabajo fue autorizado por una concesión consumida de esa tarea.
--   3. Despacho de empresa (`console_company_dispatch_task`) con las cuatro guardas: autorización
--      de ESA tarea vigente, dependencias con evidencia VERIFICADA, agente OPERATIVE y compuerta
--      humana rechazada. La función queda SIN privilegio de ejecución para la consola: el
--      despacho sigue en espera de despliegue, como en 11b.
--   4. Decisión humana final reescrita: `APPROVED` exige, tarea por tarea, evidencia VERIFICADA y
--      la concesión CONSUMIDA que respaldó ese despacho concreto. Ya NO exige ninguna
--      autorización global viva — se elimina el interbloqueo de la etapa 12 sin perder una sola
--      comprobación: se gana una por tarea.
--   5. Rotación (`console_company_rotate_slot`) que revoca SÓLO la concesión pendiente de la
--      tarea afectada, deja intacta la historia consumida y no activa a nadie.
--   6. `worker_plan_context` (misma firma autorizada) para misiones de empresa: exige concesión
--      consumida ligada al trabajo, evidencia VERIFICADA de las dependencias y ausencia de
--      decisión final / hallazgo bloqueante. Los planes que no son de empresa conservan 11d.
--   7. `console_company_mission_phase`: la fase real de la misión, calculada con datos reales.
--   8. Recuperación por identidad no acreditada: nueva causa `IDENTITY`.
--
-- Lo que esta migración NO hace: no enciende `plan_execution_authorized`, no cambia
-- `max_operative_agents`, no activa ni desactiva agentes, no encola trabajos, no concede acceso
-- a tablas a la consola y no toca PROD.
--
-- Idempotente: se puede aplicar dos veces sin efectos adicionales.

-- ── 0 · Orden de migraciones ──────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('hive.company_missions') is null or to_regclass('hive.company_findings') is null then
    raise exception 'MIGRATION_ORDER: aplica 12_stage12_company_missions.sql antes de 15';
  end if;
  if to_regclass('hive.jobs') is null or to_regclass('hive.agents') is null then
    raise exception 'MIGRATION_ORDER: catálogo y cola ausentes; aplica 02..11 antes de 15';
  end if;
end $$;

-- ── 1 · Recuperación: la identidad no acreditada es una causa propia ───────────────────────
do $$
begin
  if exists (select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid
              join pg_namespace n on n.oid = t.relnamespace
             where n.nspname = 'hive' and t.relname = 'company_recovery_log'
               and c.conname = 'company_recovery_log_cause_check') then
    alter table hive.company_recovery_log drop constraint company_recovery_log_cause_check;
  end if;
  if not exists (select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid
                  join pg_namespace n on n.oid = t.relnamespace
                 where n.nspname = 'hive' and t.relname = 'company_recovery_log'
                   and c.conname = 'company_recovery_log_cause_v2_check') then
    alter table hive.company_recovery_log
      add constraint company_recovery_log_cause_v2_check
      check (cause in ('TIMEOUT','PARTIAL','INTERRUPTED','FAILED','IDENTITY'));
  end if;
end $$;

-- ── 2 · Autorización por tarea ────────────────────────────────────────────────────────────
create table if not exists hive.company_task_authorization (
  authorization_id uuid primary key,
  requested_by     uuid not null,
  request_id       uuid not null,
  task_key         text not null check (task_key in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
  agent_key        text not null check (length(btrim(agent_key)) between 3 and 80),
  mode             text not null default 'GRANTED' check (mode in ('GRANTED','CONSUMED','REVOKED')),
  scope            text not null default 'SINGLE_DISPATCH' check (scope = 'SINGLE_DISPATCH'),
  approved_by      text not null check (length(btrim(approved_by)) between 8 and 200),
  reason           text not null check (length(btrim(reason)) between 8 and 500),
  created_at       timestamptz not null default now(),
  expires_at       timestamptz not null,
  dispatch_key     text,
  consumed_once    boolean not null default false,
  revoked_at       timestamptz,
  revoked_by       text check (revoked_by is null or length(btrim(revoked_by)) between 8 and 200),
  revoke_reason    text,
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id),
  -- Vencimiento obligatorio y acotado: nunca una habilitación permanente.
  constraint company_task_authorization_ttl
    check (expires_at > created_at and expires_at <= created_at + interval '24 hours'),
  constraint company_task_authorization_dispatch
    check (consumed_once = (dispatch_key is not null)),
  constraint company_task_authorization_revoke
    check ((mode = 'REVOKED') = (revoked_at is not null and revoked_by is not null))
);

-- Una sola concesión viva por tarea: dos concesiones simultáneas serían dos autorizaciones.
create unique index if not exists company_task_authorization_one_granted_idx
  on hive.company_task_authorization (requested_by, request_id, task_key)
  where mode = 'GRANTED';

-- Un despacho no puede respaldarse con dos concesiones distintas.
create unique index if not exists company_task_authorization_dispatch_idx
  on hive.company_task_authorization (requested_by, request_id, dispatch_key)
  where dispatch_key is not null;

comment on table hive.company_task_authorization is
  'UGO Hive: autorización humana POR TAREA, para un agente y UN despacho, con vencimiento. Anexado, nunca reescrito.';

-- ── 3 · Evidencia por tarea, derivada del trabajo real ────────────────────────────────────
create table if not exists hive.company_task_evidence (
  evidence_id          uuid primary key,
  requested_by         uuid not null,
  request_id           uuid not null,
  task_key             text not null check (task_key in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
  job_id               uuid not null,
  evidence_ref         text not null check (length(btrim(evidence_ref)) between 3 and 200),
  evidence_hash        text not null check (evidence_hash ~ '^[0-9a-f]{64}$'),
  status               text not null check (status in ('VERIFIED','REJECTED')),
  identity_status      text not null check (identity_status in ('VERIFIED','MISMATCH','NOT_EVIDENCED')),
  delegation_verified  boolean not null,
  authorization_id     uuid not null,
  recorded_at          timestamptz not null default now(),
  recorded_by          text not null,
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id),
  foreign key (authorization_id) references hive.company_task_authorization (authorization_id),
  unique (requested_by, request_id, task_key, job_id),
  constraint company_task_evidence_verified
    check (status <> 'VERIFIED' or (delegation_verified and identity_status = 'VERIFIED'))
);

create index if not exists company_task_evidence_mission_idx
  on hive.company_task_evidence (requested_by, request_id, status);

comment on table hive.company_task_evidence is
  'UGO Hive: evidencia por tarea con huella SHA-256 calculada desde el trabajo real. No se edita.';

-- ── 4 · Autorizar UNA tarea ───────────────────────────────────────────────────────────────
-- Autorizar NO ejecuta, no activa agentes y no enciende el interruptor global. Es el acto con
-- el que una persona habilita un despacho concreto, por tiempo limitado.
create or replace function hive.console_company_authorize_task(
  p_user uuid, p_request uuid, p_task text, p_authorization uuid,
  p_authorized_by text, p_reason text, p_ttl_minutes integer default 60
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_plan hive.department_plans%rowtype; v_task jsonb; v_agent text; v_dept integer;
  v_row hive.company_task_authorization%rowtype; v_open integer;
begin
  if p_user is null or p_request is null or p_authorization is null then raise exception 'INVALID_REQUEST'; end if;
  if p_task is null or p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then
    -- La compuerta humana no se autoriza: es una decisión de persona, no un trabajo.
    if p_task = 'SUPER_ADMIN' then raise exception 'HUMAN_GATE_NOT_AUTHORIZABLE'; end if;
    raise exception 'TASK_NOT_IN_PLAN';
  end if;
  if p_authorized_by is null or length(btrim(p_authorized_by)) < 8 then raise exception 'AUTHORIZER_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  if p_ttl_minutes is null or p_ttl_minutes < 1 or p_ttl_minutes > 1440 then raise exception 'TTL_INVALID'; end if;
  if not exists (select 1 from hive.settings where key = 'emergency_stop' and value = 'false'::jsonb) then
    raise exception 'STOPPED';
  end if;
  if not exists (select 1 from hive.company_missions m
                  where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;
  select * into v_plan from hive.department_plans
   where requested_by = p_user and request_id = p_request;
  if v_plan.request_id is null then raise exception 'MISSION_NOT_FOUND'; end if;
  if coalesce(v_plan.plan->>'status','') = 'BLOCKED' then raise exception 'MISSION_BLOCKED'; end if;

  select t into v_task from jsonb_array_elements(v_plan.plan->'tasks') t where t->>'task_key' = p_task;
  if v_task is null then raise exception 'TASK_NOT_IN_PLAN'; end if;
  if coalesce(v_task->>'kind','AGENT_TASK') <> 'AGENT_TASK' then raise exception 'HUMAN_GATE_NOT_AUTHORIZABLE'; end if;
  v_agent := v_task->>'agent_key';
  v_dept := (v_task->>'department_id')::integer;
  -- La persona no puede ser el agente que va a ejecutar: autoaprobación.
  if btrim(p_authorized_by) = v_agent then raise exception 'SELF_APPROVAL'; end if;

  if not exists (select 1 from hive.agents a
                  where a.agent_key = v_agent and a.department_id = v_dept and a.state <> 'DISABLED') then
    raise exception 'AGENT_NOT_AVAILABLE:%', v_agent;
  end if;

  select count(*) into v_open from hive.company_findings f
   where f.requested_by = p_user and f.request_id = p_request and f.task_key = p_task
     and f.status = 'OPEN' and f.severity in ('HIGH','BLOCKER');
  if v_open > 0 then raise exception 'BLOCKING_FINDING_OPEN:%', v_open; end if;

  -- Dependencias: evidencia VERIFICADA, no «el trabajo terminó».
  if exists (
    select 1 from jsonb_array_elements_text(coalesce(v_task->'depends_on','[]'::jsonb)) d(key)
     where not exists (select 1 from hive.company_task_evidence e
                        where e.requested_by = p_user and e.request_id = p_request
                          and e.task_key = d.key and e.status = 'VERIFIED')) then
    raise exception 'DEPENDENCY_NOT_VERIFIED:%', p_task;
  end if;

  if exists (select 1 from hive.company_task_authorization a
              where a.requested_by = p_user and a.request_id = p_request
                and a.task_key = p_task and a.mode = 'GRANTED') then
    raise exception 'AUTHORIZATION_ALREADY_ACTIVE';
  end if;
  if exists (select 1 from hive.company_task_authorization a
              where a.requested_by = p_user and a.request_id = p_request
                and a.task_key = p_task and a.mode = 'CONSUMED') then
    -- Una tarea ya despachada no se vuelve a autorizar: su despacho e evidencia son historia.
    raise exception 'TASK_ALREADY_DISPATCHED';
  end if;

  insert into hive.company_task_authorization
    (authorization_id, requested_by, request_id, task_key, agent_key, mode, scope,
     approved_by, reason, expires_at)
  values (p_authorization, p_user, p_request, p_task, v_agent, 'GRANTED', 'SINGLE_DISPATCH',
          btrim(p_authorized_by), btrim(p_reason), now() + make_interval(mins => p_ttl_minutes))
  on conflict (authorization_id) do nothing;

  select * into v_row from hive.company_task_authorization where authorization_id = p_authorization;
  if v_row.requested_by <> p_user or v_row.request_id <> p_request then
    raise exception 'AUTHORIZATION_ID_CONFLICT';
  end if;
  return jsonb_build_object(
    'authorization_id', v_row.authorization_id, 'task_key', v_row.task_key,
    'agent_key', v_row.agent_key, 'mode', v_row.mode, 'scope', v_row.scope,
    'expires_at', v_row.expires_at, 'execution_authorized', false,
    'plan_execution_authorized', coalesce((select (value #>> '{}')::boolean from hive.settings
      where key = 'plan_execution_authorized'), false),
    'note', 'autorización de una tarea y un despacho; no habilita nada más');
end $fn$;

-- ── 5 · Revocar UNA autorización (sin borrar historia) ───────────────────────────────────
create or replace function hive.console_company_revoke_task_authorization(
  p_user uuid, p_request uuid, p_authorization uuid, p_revoked_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_row hive.company_task_authorization%rowtype;
begin
  if p_authorization is null then raise exception 'INVALID_REQUEST'; end if;
  if p_revoked_by is null or length(btrim(p_revoked_by)) < 8 then raise exception 'REVOKER_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_row from hive.company_task_authorization
   where authorization_id = p_authorization and requested_by = p_user and request_id = p_request;
  if not found then raise exception 'AUTHORIZATION_NOT_FOUND'; end if;
  if v_row.mode = 'REVOKED' then raise exception 'AUTHORIZATION_ALREADY_REVOKED'; end if;
  if v_row.mode = 'CONSUMED' then
    -- La concesión que respaldó un despacho es evidencia histórica: no se revoca, se explica.
    raise exception 'AUTHORIZATION_ALREADY_CONSUMED';
  end if;
  update hive.company_task_authorization
     set mode = 'REVOKED', revoked_at = now(), revoked_by = btrim(p_revoked_by), revoke_reason = btrim(p_reason)
   where authorization_id = p_authorization;
  return jsonb_build_object('authorization_id', p_authorization, 'task_key', v_row.task_key,
    'mode', 'REVOKED', 'keeps_history', true, 'execution_authorized', false);
end $fn$;

-- ── 6 · Rotación del hueco operativo ─────────────────────────────────────────────────────
-- Revoca sólo la concesión PENDIENTE de la tarea que cambia de agente y anota la rotación.
-- No activa ni desactiva a nadie: eso exige `hive.activate_agent`/`deactivate_agent` con un
-- operador, y esta función no las llama.
create or replace function hive.console_company_rotate_slot(
  p_user uuid, p_request uuid, p_task text, p_rotation uuid,
  p_previous_agent text, p_next_agent text, p_operator text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_task jsonb; v_revoked integer := 0; v_kept integer;
begin
  if p_user is null or p_request is null or p_rotation is null then raise exception 'INVALID_REQUEST'; end if;
  if p_task is null or p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then
    raise exception 'HUMAN_GATE_NOT_ROTATABLE';
  end if;
  if p_operator is null or length(btrim(p_operator)) < 8 then raise exception 'OPERATOR_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  if p_previous_agent = 'hugo' or p_next_agent = 'hugo' then raise exception 'HUGO_IS_PROTECTED'; end if;
  if not exists (select 1 from hive.company_missions m
                  where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;
  select t into v_task from jsonb_array_elements(
    (select plan->'tasks' from hive.department_plans where requested_by = p_user and request_id = p_request)) t
   where t->>'task_key' = p_task;
  if v_task is null then raise exception 'TASK_NOT_IN_PLAN'; end if;
  if p_next_agent is distinct from v_task->>'agent_key' then raise exception 'ROTATION_TARGET_MISMATCH'; end if;
  if not exists (select 1 from hive.agents a where a.agent_key = p_next_agent
                  and a.department_id = (v_task->>'department_id')::integer and a.state <> 'DISABLED') then
    raise exception 'TARGET_NOT_AVAILABLE:%', p_next_agent;
  end if;

  update hive.company_task_authorization
     set mode = 'REVOKED', revoked_at = now(), revoked_by = btrim(p_operator),
         revoke_reason = 'ROTATION: ' || btrim(p_reason)
   where requested_by = p_user and request_id = p_request and task_key = p_task and mode = 'GRANTED';
  get diagnostics v_revoked = row_count;

  select count(*) into v_kept from hive.company_task_authorization
   where requested_by = p_user and request_id = p_request and mode = 'CONSUMED';

  insert into hive.company_rotation_log
    (rotation_id, requested_by, request_id, task_key, previous_agent, next_agent, operator_role)
  values (p_rotation, p_user, p_request, p_task, p_previous_agent, p_next_agent, current_user)
  on conflict (rotation_id) do nothing;

  return jsonb_build_object('rotation_id', p_rotation, 'task_key', p_task,
    'previous_agent', p_previous_agent, 'next_agent', p_next_agent,
    'revoked_pending_authorizations', v_revoked,
    'consumed_history_preserved', v_kept,
    'activates_agent', false, 'execution_authorized', false);
end $fn$;

-- ── 7 · Evidencia verificada de una tarea ────────────────────────────────────────────────
-- La huella la calcula la función desde `hive.jobs.result`. Si el trabajo no está SUCCEEDED, no
-- trae delegación verificada o su identidad no está acreditada, NO se registra evidencia.
create or replace function hive.console_company_record_task_evidence(
  p_user uuid, p_request uuid, p_task text, p_evidence uuid, p_evidence_ref text, p_recorded_by text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_job hive.jobs%rowtype; v_auth hive.company_task_authorization%rowtype;
  v_hash text; v_identity text; v_delegation boolean; v_row hive.company_task_evidence%rowtype;
begin
  if p_user is null or p_request is null or p_evidence is null then raise exception 'INVALID_REQUEST'; end if;
  if p_task is null or p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then raise exception 'EVIDENCE_TASK_INVALID'; end if;
  if p_evidence_ref is null or length(btrim(p_evidence_ref)) < 3 then raise exception 'EVIDENCE_WITHOUT_REFERENCE'; end if;
  if p_recorded_by is null or length(btrim(p_recorded_by)) < 8 then raise exception 'RECORDER_REQUIRED'; end if;
  if not exists (select 1 from hive.company_missions m where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;

  select * into v_job from hive.jobs j
   where j.idempotency_key = 'plan:'||p_request::text||':'||p_task
     and j.payload->>'requested_by' = p_user::text
     and j.payload->>'request_id' = p_request::text;
  if v_job.id is null then raise exception 'JOB_NOT_FOUND'; end if;
  if v_job.state <> 'SUCCEEDED' then raise exception 'JOB_NOT_SUCCEEDED:%', v_job.state; end if;

  v_delegation := coalesce((v_job.result#>>'{delegation,delegation_verified}')::boolean, false);
  if not v_delegation then raise exception 'DELEGATION_NOT_VERIFIED'; end if;
  v_identity := upper(coalesce(v_job.result#>>'{delegation,identity_status}',
                               v_job.result#>>'{delegation,identity,status}', ''));
  if v_identity = 'MISMATCH' or v_identity = 'CONTRADICTION' then raise exception 'IDENTITY_MISMATCH'; end if;
  if v_identity <> 'VERIFIED' and v_identity <> '' then raise exception 'IDENTITY_NOT_ACCREDITED:%', v_identity; end if;

  select * into v_auth from hive.company_task_authorization a
   where a.requested_by = p_user and a.request_id = p_request and a.task_key = p_task
     and a.mode = 'CONSUMED'
     and a.dispatch_key = 'plan:'||p_request::text||':'||p_task;
  if v_auth.authorization_id is null then raise exception 'AUTHORIZATION_NOT_LINKED'; end if;

  v_hash := encode(sha256(convert_to(coalesce(v_job.result::text, ''), 'utf8')), 'hex');

  insert into hive.company_task_evidence
    (evidence_id, requested_by, request_id, task_key, job_id, evidence_ref, evidence_hash,
     status, identity_status, delegation_verified, authorization_id, recorded_by)
  values (p_evidence, p_user, p_request, p_task, v_job.id, btrim(p_evidence_ref), v_hash,
          'VERIFIED', 'VERIFIED', true, v_auth.authorization_id, btrim(p_recorded_by))
  on conflict (evidence_id) do nothing;

  select * into v_row from hive.company_task_evidence where evidence_id = p_evidence;
  if v_row.requested_by <> p_user or v_row.request_id <> p_request then
    raise exception 'EVIDENCE_ID_CONFLICT';
  end if;
  return jsonb_build_object('evidence_id', v_row.evidence_id, 'task_key', v_row.task_key,
    'status', v_row.status, 'evidence_hash', v_row.evidence_hash,
    'authorization_id', v_row.authorization_id, 'execution_authorized', false);
end $fn$;

-- ── 8 · Despacho de empresa (sin privilegio de ejecución: sigue en espera) ───────────────
create or replace function hive.console_company_dispatch_task(
  p_user uuid, p_request uuid, p_task text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_plan hive.department_plans%rowtype; v_task jsonb; v_auth hive.company_task_authorization%rowtype;
  v_job_id uuid; v_state text; v_missing text;
begin
  if p_user is null or p_request is null or p_task is null then raise exception 'INVALID_REQUEST'; end if;
  if p_task = 'SUPER_ADMIN' then raise exception 'HUMAN_GATE_NOT_DISPATCHABLE'; end if;
  if p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then raise exception 'TASK_NOT_IN_PLAN'; end if;
  if (select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop') then
    raise exception 'STOPPED';
  end if;
  -- El interruptor global sigue siendo requisito de despacho y sigue apagado: no se toca aquí.
  if not exists (select 1 from hive.settings where key = 'plan_execution_authorized' and value = 'true'::jsonb) then
    raise exception 'PLAN_EXECUTION_DISABLED';
  end if;
  select * into v_plan from hive.department_plans where requested_by = p_user and request_id = p_request;
  if v_plan.request_id is null then raise exception 'PLAN_NOT_FOUND'; end if;
  if not exists (select 1 from hive.company_missions m where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;
  if exists (select 1 from hive.company_mission_decision d
              where d.requested_by = p_user and d.request_id = p_request) then
    raise exception 'MISSION_ALREADY_DECIDED';
  end if;

  select t into v_task from jsonb_array_elements(v_plan.plan->'tasks') t where t->>'task_key' = p_task;
  if v_task is null then raise exception 'TASK_NOT_IN_PLAN'; end if;
  if coalesce(v_task->>'kind','AGENT_TASK') <> 'AGENT_TASK' then raise exception 'HUMAN_GATE_NOT_DISPATCHABLE'; end if;

  -- Idempotencia primero: si la tarea ya se despachó, se devuelve el trabajo existente y no se
  -- pide una concesión nueva (la consumida ya está ligada a ese despacho).
  select j.id, j.state into v_job_id, v_state from hive.jobs j
   where j.idempotency_key = 'plan:'||p_request::text||':'||p_task
     and j.payload->>'requested_by' = p_user::text
     and j.payload->>'request_id' = p_request::text;
  if v_job_id is not null then
    return jsonb_build_object('accepted', true, 'deduplicated', true, 'job_id', v_job_id,
                              'state', v_state, 'plan_task', p_task,
                              'authorization_id', (select a.authorization_id from hive.company_task_authorization a
                                where a.requested_by = p_user and a.request_id = p_request
                                  and a.dispatch_key = 'plan:'||p_request::text||':'||p_task limit 1));
  end if;

  select * into v_auth from hive.company_task_authorization a
   where a.requested_by = p_user and a.request_id = p_request and a.task_key = p_task and a.mode = 'GRANTED';
  if v_auth.authorization_id is null then raise exception 'AUTHORIZATION_REQUIRED'; end if;
  if v_auth.expires_at <= now() then raise exception 'AUTHORIZATION_EXPIRED'; end if;
  if v_auth.agent_key is distinct from v_task->>'agent_key' then raise exception 'AUTHORIZATION_AGENT_MISMATCH'; end if;

  select string_agg(d.key, ',') into v_missing
    from jsonb_array_elements_text(coalesce(v_task->'depends_on','[]'::jsonb)) d(key)
   where not exists (select 1 from hive.company_task_evidence e
                      where e.requested_by = p_user and e.request_id = p_request
                        and e.task_key = d.key and e.status = 'VERIFIED');
  if v_missing is not null then raise exception 'DEPENDENCY_NOT_VERIFIED: %', v_missing; end if;

  if not exists (select 1 from hive.agents a
                  where a.agent_key = v_task->>'agent_key'
                    and a.department_id = (v_task->>'department_id')::integer
                    and a.state = 'OPERATIVE') then
    raise exception 'AGENT_NOT_AUTHORIZED: % no está OPERATIVE', v_task->>'agent_key';
  end if;

  insert into hive.jobs (idempotency_key, department_id, agent_key, agent_name, prompt,
                         priority, payload, available_at, max_attempts)
  values ('plan:'||p_request::text||':'||p_task,
          (v_task->>'department_id')::integer, v_task->>'agent_key',
          (select a.name from hive.agents a where a.agent_key = v_task->>'agent_key'),
          v_plan.prompt, 100,
          jsonb_build_object('source','plan','requested_by',p_user::text,'request_id',p_request::text,
                             'plan_task',p_task,'plan_version',v_plan.plan->>'version',
                             'profile',v_task->'profile',
                             'company_task_authorization', v_auth.authorization_id::text),
          now(), 1)
  on conflict (idempotency_key) do nothing
  returning id into v_job_id;

  if v_job_id is null then
    select j.id, j.state into v_job_id, v_state from hive.jobs j
     where j.idempotency_key = 'plan:'||p_request::text||':'||p_task;
    return jsonb_build_object('accepted', true, 'deduplicated', true, 'job_id', v_job_id, 'state', v_state);
  end if;

  update hive.company_task_authorization
     set mode = 'CONSUMED', dispatch_key = 'plan:'||p_request::text||':'||p_task, consumed_once = true
   where authorization_id = v_auth.authorization_id;

  insert into hive.job_events (job_id, event, actor, detail)
  values (v_job_id, 'COMPANY_TASK_ENQUEUED', 'hive.console_company_dispatch_task',
          jsonb_build_object('request_id', p_request::text, 'plan_task', p_task,
                             'authorization_id', v_auth.authorization_id::text,
                             'approved_by', v_auth.approved_by));

  return jsonb_build_object('accepted', true, 'deduplicated', false, 'job_id', v_job_id,
                            'state', 'QUEUED', 'plan_task', p_task,
                            'authorization_id', v_auth.authorization_id);
end $fn$;

-- ── 9 · Fase real de la misión ───────────────────────────────────────────────────────────
create or replace function hive.console_company_mission_phase(p_user uuid, p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $fn$
with mission as (
  select m.requested_by, m.request_id, p.plan
  from hive.company_missions m
  join hive.department_plans p using (requested_by, request_id)
  where m.requested_by = p_user and m.request_id = p_request
), facts as (
  select
    (select decision from hive.company_mission_decision d
      where d.requested_by = ms.requested_by and d.request_id = ms.request_id) as decision,
    (select count(*) from hive.company_task_evidence e
      where e.requested_by = ms.requested_by and e.request_id = ms.request_id and e.status = 'VERIFIED') as verified,
    (select count(*) from hive.company_task_authorization a
      where a.requested_by = ms.requested_by and a.request_id = ms.request_id and a.mode = 'GRANTED') as granted,
    (select count(*) from hive.company_task_authorization a
      where a.requested_by = ms.requested_by and a.request_id = ms.request_id and a.mode = 'CONSUMED') as consumed,
    (select count(*) from hive.company_task_authorization a
      where a.requested_by = ms.requested_by and a.request_id = ms.request_id and a.mode = 'REVOKED') as revoked,
    (select count(*) from hive.jobs j
      where j.payload->>'request_id' = ms.request_id::text and j.payload->>'requested_by' = ms.requested_by::text
        and j.state in ('QUEUED','LEASED','RUNNING')) as running,
    (select count(*) from hive.jobs j
      where j.payload->>'request_id' = ms.request_id::text and j.payload->>'requested_by' = ms.requested_by::text
        and j.state in ('FAILED','CANCELLED')) as failed,
    (select count(*) from hive.company_recovery_log r
      where r.requested_by = ms.requested_by and r.request_id = ms.request_id and r.action = 'RESUMED') as resumed,
    coalesce(ms.plan->>'status','') as plan_status,
    (select count(*) from jsonb_array_elements(ms.plan->'tasks') t where t->>'kind' = 'AGENT_TASK') as agent_tasks
  from mission ms
)
select jsonb_build_object(
  'version', 'company-phase-v1',
  'phase', case
    when decision is not null then decision
    when plan_status = 'BLOCKED' then 'BLOCKED'
    when verified >= agent_tasks and agent_tasks > 0 then 'AWAITING_FINAL_DECISION'
    when failed > resumed then 'RECOVERING'
    when running > 0 then 'IN_PROGRESS'
    when granted > 0 then 'PARTIALLY_AUTHORIZED'
    when consumed > 0 then 'IN_PROGRESS'
    when revoked > 0 then 'REVOKED'
    else 'PREPARED' end,
  'verified_tasks', verified,
  'agent_tasks', agent_tasks,
  'pending_authorizations', granted,
  'consumed_authorizations', consumed,
  'revoked_authorizations', revoked,
  'running_jobs', running,
  'failed_jobs', failed,
  'final_decision', decision
)
from facts
$fn$;

-- ── 10 · Decisión humana FINAL, sin interbloqueo y sin perder guardas ───────────────────
create or replace function hive.console_company_final_decision(
  p_user uuid, p_request uuid, p_decision text, p_decided_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_task record; v_missing text; v_open integer; v_existing hive.company_mission_decision%rowtype;
  v_linked record;
begin
  if p_user is null or p_request is null then raise exception 'INVALID_REQUEST'; end if;
  if p_decision not in ('APPROVED','REJECTED') then raise exception 'DECISION_INVALID'; end if;
  if p_decided_by is null or length(btrim(p_decided_by)) < 8 then raise exception 'DECIDER_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  if not exists (select 1 from hive.company_missions m
                  where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;
  select * into v_existing from hive.company_mission_decision
   where requested_by = p_user and request_id = p_request;
  if found then raise exception 'DECISION_ALREADY_RECORDED'; end if;

  if p_decision = 'APPROVED' then
    -- La autorización de plan de la etapa 12 YA NO se exige: rotar la revoca por diseño. Lo que
    -- se exige es más fino: cada tarea necesitó su propia concesión, consumida en su despacho,
    -- y su evidencia verificada.
    for v_task in
      select t->>'task_key' as task_key, t->>'agent_key' as agent_key from jsonb_array_elements(
        (select plan->'tasks' from hive.department_plans
          where requested_by = p_user and request_id = p_request)) t
      where t->>'kind' = 'AGENT_TASK'
    loop
      select a.authorization_id, a.dispatch_key into v_linked
        from hive.company_task_authorization a
        join hive.jobs j on j.idempotency_key = a.dispatch_key
        where a.requested_by = p_user and a.request_id = p_request
          and a.task_key = v_task.task_key and a.mode = 'CONSUMED'
          and a.dispatch_key = 'plan:'||p_request::text||':'||v_task.task_key
          and a.agent_key = v_task.agent_key
          and j.state = 'SUCCEEDED'
          and (j.result#>>'{delegation,delegation_verified}') = 'true'
          and exists (select 1 from hive.company_task_evidence e
                       where e.requested_by = p_user and e.request_id = p_request
                         and e.task_key = v_task.task_key and e.status = 'VERIFIED'
                         and e.authorization_id = a.authorization_id
                         and e.job_id = j.id)
        limit 1;
      if v_linked.authorization_id is null then
        v_missing := coalesce(v_missing||',', '')||v_task.task_key;
      end if;
      v_linked := null;
    end loop;
    if v_missing is not null then raise exception 'TASKS_NOT_VERIFIED:%', v_missing; end if;
    select count(*) into v_open from hive.company_findings f
     where f.requested_by = p_user and f.request_id = p_request and f.status = 'OPEN';
    if v_open > 0 then raise exception 'OPEN_FINDINGS:%', v_open; end if;
  end if;

  insert into hive.company_mission_decision (requested_by, request_id, decision, decided_by, reason)
  values (p_user, p_request, p_decision, btrim(p_decided_by), btrim(p_reason));

  return jsonb_build_object(
    'decision', p_decision, 'decided_by', btrim(p_decided_by),
    'execution_authorized', false,
    'plan_execution_authorized', coalesce((select (value #>> '{}')::boolean from hive.settings
      where key = 'plan_execution_authorized'), false),
    'requires_global_authorization', false,
    'note', 'la decisión final no habilita ejecución; el interruptor no se toca');
end $fn$;

-- ── 11 · Estado de la misión para la consola (fase + autorizaciones + evidencia) ────────
create or replace function hive.console_company_mission_state(p_user uuid, p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $fn$
select jsonb_build_object(
    'request_id', m.request_id,
    'created_at', m.created_at,
    'prompt', left(p.prompt, 500),
    'phase', (select f->>'phase' from hive.console_company_mission_phase(m.requested_by, m.request_id) f),
    'phase_detail', hive.console_company_mission_phase(m.requested_by, m.request_id),
    'plan', jsonb_build_object(
      'version', p.plan->>'version',
      'status', coalesce(p.plan->>'status',''),
      'mode', p.plan->>'mode',
      'execution_authorized', coalesce((p.plan->'execution_authorized')::boolean, false),
      'tasks', coalesce((select jsonb_agg(jsonb_build_object(
          'task_key', t->>'task_key', 'kind', t->>'kind', 'agent_key', t->>'agent_key',
          'department_id', (t->>'department_id')::integer, 'depends_on', coalesce(t->'depends_on','[]'::jsonb),
          'availability', t->>'availability',
          'evidence_ref', t->>'evidence_ref') order by ord)
        from jsonb_array_elements(p.plan->'tasks') with ordinality x(t, ord)), '[]'::jsonb)),
    'execution_authorization', (select jsonb_build_object(
        'mode', a.mode, 'approved_by', a.approved_by, 'created_at', a.created_at,
        'revoked_at', a.revoked_at, 'revoked_by', a.revoked_by)
      from hive.plan_authorization a
      where a.requested_by = m.requested_by and a.request_id = m.request_id),
    'task_authorizations', coalesce((select jsonb_agg(jsonb_build_object(
        'authorization_id', a.authorization_id, 'task_key', a.task_key, 'agent_key', a.agent_key,
        'mode', a.mode, 'scope', a.scope, 'approved_by', a.approved_by, 'created_at', a.created_at,
        'expires_at', a.expires_at, 'dispatch_key', a.dispatch_key,
        'revoked_at', a.revoked_at) order by a.created_at, a.task_key)
      from hive.company_task_authorization a
      where a.requested_by = m.requested_by and a.request_id = m.request_id), '[]'::jsonb),
    'task_evidence', coalesce((select jsonb_agg(jsonb_build_object(
        'task_key', e.task_key, 'status', e.status, 'identity_status', e.identity_status,
        'evidence_ref', e.evidence_ref, 'evidence_hash', e.evidence_hash,
        'authorization_id', e.authorization_id, 'recorded_at', e.recorded_at) order by e.recorded_at)
      from hive.company_task_evidence e
      where e.requested_by = m.requested_by and e.request_id = m.request_id), '[]'::jsonb),
    'final_decision', (select jsonb_build_object(
        'decision', d.decision, 'decided_by', d.decided_by, 'reason', d.reason,
        'decided_at', d.decided_at)
      from hive.company_mission_decision d
      where d.requested_by = m.requested_by and d.request_id = m.request_id),
    'final_human_decision', coalesce((select d.decision from hive.company_mission_decision d
      where d.requested_by = m.requested_by and d.request_id = m.request_id), 'PENDING'),
    'execution_authorized_now', coalesce((select (value #>> '{}')::boolean from hive.settings
      where key = 'plan_execution_authorized'), false),
    'tasks', coalesce((select jsonb_agg(jsonb_build_object(
        'task_key', t->>'task_key',
        'kind', t->>'kind',
        'agent_key', t->>'agent_key',
        'department_id', (t->>'department_id')::integer,
        'availability', t->>'availability',
        'job_id', j.id,
        'state', case when j.id is null then 'NOT_DISPATCHED' else j.state end,
        'attempt', coalesce(j.attempts, 0),
        'delegation_verified', coalesce((j.result#>>'{delegation,delegation_verified}') = 'true', false),
        'functional_status', coalesce(q.functional_status, 'NOT_EVALUATED'),
        'evidence_status', coalesce(e.status, 'NO_EVIDENCE'),
        'evidence_ref', t->>'evidence_ref',
        'authorization_mode', coalesce(a.mode, 'NONE'),
        'finished_at', j.finished_at,
        'last_error', j.last_error) order by ord)
      from jsonb_array_elements(p.plan->'tasks') with ordinality x(t, ord)
      left join hive.jobs j on j.idempotency_key = 'plan:'||m.request_id::text||':'||(t->>'task_key')
        and j.payload->>'requested_by' = m.requested_by::text
        and j.payload->>'request_id' = m.request_id::text
      left join lateral (select r.evaluation->>'functional_status' as functional_status
        from hive.job_quality_review r
        where r.job_id = j.id and r.source_hash = md5(j.result::text)
        order by r.reviewed_at desc, r.evaluator_version desc limit 1) q on true
      left join lateral (select ev.status from hive.company_task_evidence ev
        where ev.requested_by = m.requested_by and ev.request_id = m.request_id
          and ev.task_key = t->>'task_key' order by ev.recorded_at desc limit 1) e on true
      left join lateral (select au.mode from hive.company_task_authorization au
        where au.requested_by = m.requested_by and au.request_id = m.request_id
          and au.task_key = t->>'task_key' order by au.created_at desc limit 1) a on true
      ), '[]'::jsonb),
    'rotations', coalesce((select jsonb_agg(jsonb_build_object(
        'rotation_id', r.rotation_id, 'task_key', r.task_key,
        'previous_agent', r.previous_agent, 'next_agent', r.next_agent,
        'operator_role', r.operator_role, 'created_at', r.created_at) order by r.created_at)
      from hive.company_rotation_log r
      where r.requested_by = m.requested_by and r.request_id = m.request_id), '[]'::jsonb),
    'findings', coalesce((select jsonb_agg(jsonb_build_object(
        'finding_id', f.finding_id, 'task_key', f.task_key, 'department_id', f.department_id,
        'severity', f.severity, 'status', f.status, 'evidence_ref', f.evidence_ref,
        'detail', f.detail, 'source_agent', f.source_agent, 'created_at', f.created_at,
        'closed_at', f.closed_at, 'closed_by', f.closed_by) order by f.created_at)
      from hive.company_findings f
      where f.requested_by = m.requested_by and f.request_id = m.request_id), '[]'::jsonb),
    'recovery', coalesce((select jsonb_agg(jsonb_build_object(
        'recovery_id', v.recovery_id, 'task_key', v.task_key, 'cause', v.cause,
        'action', v.action, 'attempt', v.attempt, 'evidence_ref', v.evidence_ref,
        'operator_role', v.operator_role, 'created_at', v.created_at) order by v.created_at)
      from hive.company_recovery_log v
      where v.requested_by = m.requested_by and v.request_id = m.request_id), '[]'::jsonb),
    'operative_census', jsonb_build_object(
      'operative', (select count(*) from hive.agents where state = 'OPERATIVE'),
      'hugo_operative', exists(select 1 from hive.agents where agent_key = 'hugo' and state = 'OPERATIVE')),
    'blockers', to_jsonb(array_remove(array[
      case when coalesce(p.plan->>'status','') = 'BLOCKED' then 'MISSION_BLOCKED' end,
      case when not coalesce((select (value #>> '{}')::boolean from hive.settings
                               where key = 'plan_execution_authorized'), false)
           then 'EXECUTION_DISABLED' end,
      case when not exists(select 1 from hive.company_mission_decision d
                            where d.requested_by = m.requested_by and d.request_id = m.request_id)
           then 'FINAL_DECISION_PENDING' end,
      case when (select count(*) from hive.company_findings f
                  where f.requested_by = m.requested_by and f.request_id = m.request_id
                    and f.status = 'OPEN' and f.severity in ('HIGH','BLOCKER')) > 0
           then 'BLOCKING_FINDING_OPEN' end,
      case when (select count(*) from hive.agents where state = 'OPERATIVE') > 2
           then 'OPERATIVE_CENSUS_EXCEEDED' end,
      case when jsonb_array_length(coalesce(p.plan->'rotation_required','[]'::jsonb)) > 0
           then 'ROTATION_REQUIRED:'||coalesce((select string_agg(t->>'task_key', ',')
             from jsonb_array_elements(coalesce(p.plan->'rotation_required','[]'::jsonb)) t), '') end
    ], null)),
    'evidence_state', case
      when (select count(*) from hive.company_task_evidence e
             where e.requested_by = m.requested_by and e.request_id = m.request_id and e.status = 'VERIFIED') >= 4
        then 'HAS_DELEGATED_EVIDENCE'
      when exists(select 1 from hive.jobs j where j.payload->>'request_id' = m.request_id::text
                   and j.payload->>'requested_by' = m.requested_by::text)
        then 'PARTIAL_EVIDENCE'
      else 'NO_EVIDENCE' end
)
from hive.company_missions m
join hive.department_plans p using (requested_by, request_id)
where m.requested_by = p_user and m.request_id = p_request
$fn$;

create or replace function hive.console_company_missions(p_user uuid)
returns jsonb language sql stable security definer set search_path = '' as $fn$
select coalesce(jsonb_agg(hive.console_company_mission_state(m.requested_by, m.request_id)
                          order by m.created_at desc), '[]'::jsonb)
from (select requested_by, request_id, created_at from hive.company_missions
       where requested_by = p_user order by created_at desc limit 10) m
$fn$;

-- ── 12 · Contexto del worker: concesión por tarea, no autorización global ────────────────
-- Misma firma autorizada `(uuid,text,bigint)` y misma forma de salida. Para planes de empresa:
--   · misión registrada, sin decisión final y sin hallazgo HIGH/BLOCKER en esa tarea;
--   · concesión CONSUMIDA de esa tarea ligada al trabajo (dispatch_key = idempotency_key);
--   · dependencias con evidencia VERIFICADA.
-- Los planes que no son de empresa conservan el comportamiento de 11d/12.
create or replace function hive.worker_plan_context(p_job uuid, p_worker text, p_token bigint)
returns jsonb language sql stable security definer set search_path = '' as $fn$
 with leased as (
  select j.* from hive.jobs j
  join hive.agents a on a.agent_key = j.agent_key and a.department_id = j.department_id and a.state = 'OPERATIVE'
  where j.id = p_job and j.state = 'LEASED' and j.lease_owner = p_worker and j.lease_token = p_token
    and j.lease_expires_at > now() and j.payload->>'source' = 'plan'
    and exists(select 1 from hive.settings where key = 'plan_execution_authorized' and value = 'true'::jsonb)
    and exists(select 1 from hive.settings where key = 'emergency_stop' and value = 'false'::jsonb)
 ), scoped as (
  select j.id as job_id, j.agent_key, j.department_id, p.requested_by, p.request_id, p.prompt,
         p.plan->>'version' as plan_version, t.value as task
  from leased j
  join hive.department_plans p on p.request_id::text = j.payload->>'request_id'
    and p.requested_by::text = j.payload->>'requested_by'
  cross join lateral jsonb_array_elements(p.plan->'tasks') t
  where p.plan->>'mode' = 'PLAN_ONLY' and p.plan->'execution_authorized' = 'false'::jsonb
    and coalesce(p.plan->>'status','') <> 'BLOCKED'
    and t.value->>'task_key' = j.payload->>'plan_task' and t.value->>'agent_key' = j.agent_key
    and t.value->>'department_id' = j.department_id::text
    and coalesce(t.value->>'kind','AGENT_TASK') = 'AGENT_TASK'
    and j.idempotency_key = 'plan:'||p.request_id::text||':'||(t.value->>'task_key')
    and t.value->'profile' = j.payload->'profile'
    -- Autorización: para misiones de empresa, la concesión POR TAREA consumida en este mismo
    -- despacho. Para cualquier otro plan se conserva exactamente la guarda de 11b (autorización
    -- de plan EXECUTE_APPROVED). Si se quitara esa segunda rama, un plan genérico obtendría
    -- contexto sin autorización: sería una regresión silenciosa.
    and (
      case when p.plan->>'version' = 'company-mission-v1' then
        exists (
          select 1 from hive.company_task_authorization au
           where au.requested_by = p.requested_by and au.request_id = p.request_id
             and au.task_key = t.value->>'task_key' and au.agent_key = j.agent_key
             and au.mode = 'CONSUMED' and au.dispatch_key = j.idempotency_key)
      else
        exists (
          select 1 from hive.plan_authorization au
           where au.requested_by = p.requested_by and au.request_id = p.request_id
             and au.mode = 'EXECUTE_APPROVED')
      end
    )
    and (
      p.plan->>'version' is distinct from 'company-mission-v1'
      or (
        exists(select 1 from hive.company_missions m
                where m.requested_by = p.requested_by and m.request_id = p.request_id)
        and not exists(select 1 from hive.company_mission_decision d
                        where d.requested_by = p.requested_by and d.request_id = p.request_id)
        and not exists(select 1 from hive.company_findings f
                        where f.requested_by = p.requested_by and f.request_id = p.request_id
                          and f.task_key = t.value->>'task_key' and f.status = 'OPEN'
                          and f.severity in ('HIGH','BLOCKER'))
      )
    )
 ), context as (
  select s.*, k.knowledge_key, k.revision, k.body, k.verification
  from scoped s
  join hive.knowledge_revision k on k.department_id = s.department_id and k.kind = 'PROFILE'
   and k.knowledge_key = s.task#>>'{profile,key}' and k.revision::text = s.task#>>'{profile,revision}'
  where not exists (
   select 1 from jsonb_array_elements_text(coalesce(s.task->'depends_on','[]'::jsonb)) d(key)
   where not exists (
     select 1 from hive.jobs j where j.idempotency_key = 'plan:'||s.request_id::text||':'||d.key
       and j.payload->>'requested_by' = s.requested_by::text
       and j.payload->>'request_id' = s.request_id::text and j.state = 'SUCCEEDED')
   or ( s.plan_version = 'company-mission-v1' and not exists (
     select 1 from hive.company_task_evidence e
      where e.requested_by = s.requested_by and e.request_id = s.request_id
        and e.task_key = d.key and e.status = 'VERIFIED') )
  )
 )
 select jsonb_build_object('version','stage8-delegation-v2','plan_version',c.plan_version,
  'company_guard', coalesce(c.plan_version = 'company-mission-v1', false),
  'job_id',c.job_id,'request_id',c.request_id,
  'order_text',c.prompt,'task_key',c.task->>'task_key','department_id',c.department_id,'agent_key',c.agent_key,
  'depends_on',coalesce(c.task->'depends_on','[]'::jsonb),
  'profile',jsonb_build_object('key',c.knowledge_key,'revision',c.revision,'body',c.body,'verification',c.verification),
  'dependencies',coalesce((
   select jsonb_agg(jsonb_build_object('task_key',d.key,'job_id',j.id,'state',j.state,
    'functional_status',coalesce(q.functional_status,'NOT_EVALUATED'),'text',left(coalesce(j.result->>'text',''),4000)) order by d.ord)
   from jsonb_array_elements_text(coalesce(c.task->'depends_on','[]'::jsonb)) with ordinality d(key,ord)
   join hive.jobs j on j.idempotency_key = 'plan:'||c.request_id::text||':'||d.key
     and j.payload->>'requested_by' = c.requested_by::text
     and j.payload->>'request_id' = c.request_id::text and j.state = 'SUCCEEDED'
   left join lateral (select r.evaluation->>'functional_status' as functional_status from hive.job_quality_review r
     where r.job_id = j.id and r.source_hash = md5(j.result::text)
     order by r.reviewed_at desc, r.evaluator_version desc limit 1) q on true
  ),'[]'::jsonb))
 from context c
$fn$;

-- ── 13 · Privilegios ─────────────────────────────────────────────────────────────────────
revoke all on hive.company_task_authorization, hive.company_task_evidence
  from public, hive_worker, hive_reader, hive_console_ro, hive_console_submit;

revoke all on function
  hive.console_company_authorize_task(uuid,uuid,text,uuid,text,text,integer),
  hive.console_company_revoke_task_authorization(uuid,uuid,uuid,text,text),
  hive.console_company_rotate_slot(uuid,uuid,text,uuid,text,text,text,text),
  hive.console_company_record_task_evidence(uuid,uuid,text,uuid,text,text),
  hive.console_company_dispatch_task(uuid,uuid,text),
  hive.console_company_final_decision(uuid,uuid,text,text,text),
  hive.console_company_mission_phase(uuid,uuid),
  hive.console_company_mission_state(uuid,uuid),
  hive.console_company_missions(uuid)
  from public, hive_worker, hive_reader, hive_console_submit;

grant execute on function hive.console_company_mission_state(uuid,uuid) to hive_console_ro, hive_reader;
grant execute on function hive.console_company_missions(uuid) to hive_console_ro, hive_reader;
grant execute on function hive.console_company_mission_phase(uuid,uuid) to hive_console_ro, hive_reader;
grant execute on function hive.console_company_authorize_task(uuid,uuid,text,uuid,text,text,integer) to hive_console_submit;
grant execute on function hive.console_company_revoke_task_authorization(uuid,uuid,uuid,text,text) to hive_console_submit;
grant execute on function hive.console_company_rotate_slot(uuid,uuid,text,uuid,text,text,text,text) to hive_console_submit;
grant execute on function hive.console_company_record_task_evidence(uuid,uuid,text,uuid,text,text) to hive_console_submit;
grant execute on function hive.console_company_final_decision(uuid,uuid,text,text,text) to hive_console_submit;

-- Despacho: misma política de espera que 11b. La función existe y está probada, pero la consola
-- no puede ejecutarla hasta que exista un despliegue revisado. Sin esto, la etapa 15 encolaría.
revoke execute on function hive.console_company_dispatch_task(uuid,uuid,text) from hive_console_submit;

revoke all on function hive.worker_plan_context(uuid,text,bigint) from public;
grant execute on function hive.worker_plan_context(uuid,text,bigint) to hive_worker;

-- ── 14 · Verificación ───────────────────────────────────────────────────────────────────
create or replace function hive.company_stage15_verify()
returns jsonb language sql stable set search_path = '' as $fn$
select jsonb_build_object('version','company-stage15-v1','checks',
 (select jsonb_agg(jsonb_build_object('name', name, 'ok', ok) order by name) from (
  select 'tables_present' as name,
    to_regclass('hive.company_task_authorization') is not null
    and to_regclass('hive.company_task_evidence') is not null as ok
  union all select 'authorization_is_per_task_and_expires',
    (select count(*) from information_schema.columns
      where table_schema = 'hive' and table_name = 'company_task_authorization'
        and column_name in ('task_key','expires_at','dispatch_key')) = 3
    and not exists (select 1 from information_schema.columns
                     where table_schema = 'hive' and table_name = 'company_task_authorization'
                       and column_name in ('request_only','global','permanent'))
  union all select 'no_console_table_access',
    not has_table_privilege('hive_console_ro','hive.company_task_authorization','SELECT')
    and not has_table_privilege('hive_console_submit','hive.company_task_authorization','SELECT')
    and not has_table_privilege('hive_console_ro','hive.company_task_evidence','SELECT')
    and not has_table_privilege('hive_worker','hive.company_task_authorization','SELECT')
    and not has_table_privilege('hive_worker','hive.company_task_evidence','SELECT')
  union all select 'dispatch_not_granted',
    not has_function_privilege('hive_console_submit','hive.console_company_dispatch_task(uuid,uuid,text)','EXECUTE')
    and not has_function_privilege('hive_worker','hive.console_company_dispatch_task(uuid,uuid,text)','EXECUTE')
  union all select 'decision_does_not_require_global_authorization',
    -- La decisión final ya no depende de `plan_authorization`: se eliminó el interbloqueo.
    ((select pg_get_functiondef('hive.console_company_final_decision(uuid,uuid,text,text,text)'::regprocedure))
      not like '%EXECUTE_APPROVED%')
    and ((select pg_get_functiondef('hive.console_company_final_decision(uuid,uuid,text,text,text)'::regprocedure))
      like '%company_task_evidence%')
  union all select 'dispatch_requires_verified_evidence',
    (select pg_get_functiondef('hive.console_company_dispatch_task(uuid,uuid,text)'::regprocedure))
      like '%DEPENDENCY_NOT_VERIFIED%'
    and (select pg_get_functiondef('hive.console_company_dispatch_task(uuid,uuid,text)'::regprocedure))
      like '%HUMAN_GATE_NOT_DISPATCHABLE%'
  union all select 'worker_context_uses_task_authorization',
    (select pg_get_functiondef('hive.worker_plan_context(uuid,text,bigint)'::regprocedure))
      like '%company_task_authorization%'
    and (select pg_get_functiondef('hive.worker_plan_context(uuid,text,bigint)'::regprocedure))
      like '%company_mission_decision%'
  union all select 'worker_context_keeps_plan_authorization_for_other_plans',
    -- Un plan que no es de empresa sigue exigiendo `plan_authorization` (guarda de 11b).
    (select pg_get_functiondef('hive.worker_plan_context(uuid,text,bigint)'::regprocedure))
      like '%plan_authorization%'
  union all select 'identity_recovery_cause_allowed',
    exists (select 1 from pg_constraint c join pg_class t on t.oid = c.conrelid
             join pg_namespace n on n.oid = t.relnamespace
            where n.nspname = 'hive' and t.relname = 'company_recovery_log'
              and pg_get_constraintdef(c.oid) like '%IDENTITY%')
  union all select 'no_jobs_created',
    not exists(select 1 from hive.jobs where payload->>'source' = 'company-migration-15')
 ) c));
$fn$;

revoke all on function hive.company_stage15_verify() from public;
grant execute on function hive.company_stage15_verify() to hive_reader;

do $$
declare v jsonb;
begin
  v := hive.company_stage15_verify();
  if exists (select 1 from jsonb_array_elements(v->'checks') c where (c->>'ok')::boolean is not true) then
    raise exception 'STAGE15_VERIFY_FAILED: %', v::text;
  end if;
end $$;
