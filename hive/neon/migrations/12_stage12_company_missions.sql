-- UGO Hive · 12 · Misiones de empresa persistentes (etapa 12, TEST).
--
-- Qué añade sobre la etapa 11:
--   · lectura autenticada y acotada al Super Admin de `company_missions`,
--     `company_rotation_log`, `company_mission_readback` y de lo que la etapa 11 dejó como
--     texto fijo (`final_human_decision` era literalmente 'PENDING' para siempre);
--   · una DECISIÓN HUMANA FINAL persistida, distinta y separada de la autorización previa de
--     ejecución (`hive.plan_authorization`): ninguna de las dos se deduce de la otra;
--   · hallazgos de auditoría y eventos de recuperación persistidos con evidencia obligatoria;
--   · el contexto ligado al lease del worker se endurece para misiones de empresa: sin misión
--     registrada, con decisión final registrada o con un hallazgo BLOQUEANTE abierto en esa
--     tarea, el worker NO recibe contexto y por tanto no ejecuta.
--
-- Lo que esta migración NO hace: no enciende `plan_execution_authorized`, no toca
-- `max_operative_agents`, no activa ni desactiva agentes, no encola trabajos y no concede
-- permisos de tabla a la consola (sólo EXECUTE de funciones acotadas a un usuario concreto).
--
-- Idempotente: se puede aplicar sobre una base donde la etapa 11 ya corrió (no-op en las tablas
-- base) o sobre una base limpia (crea la base mínima). No reescribe historia.

-- ── 0 · Orden de migraciones ───────────────────────────────────────────────────────────────
do $$
begin
  if to_regclass('hive.department_plans') is null then
    raise exception 'MIGRATION_ORDER: hive.department_plans no existe; aplica 11_stage8_department_plans.sql antes de 12';
  end if;
  if to_regclass('hive.agents') is null or to_regclass('hive.knowledge_revision') is null then
    raise exception 'MIGRATION_ORDER: catálogo de agentes/perfiles ausente; aplica 02..10 antes de 12';
  end if;
end $$;

-- ── 1 · Base de la etapa 11 (no-op si ya está aplicada) ───────────────────────────────────
create table if not exists hive.company_missions (
  requested_by uuid not null,
  request_id   uuid not null,
  created_at   timestamptz not null default now(),
  primary key (requested_by, request_id),
  foreign key (requested_by, request_id) references hive.department_plans (requested_by, request_id)
);

create table if not exists hive.company_rotation_log (
  rotation_id   uuid primary key,
  requested_by  uuid not null,
  request_id    uuid not null,
  task_key      text not null check (task_key in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
  previous_agent text not null,
  next_agent     text not null,
  operator_role  text not null,
  created_at     timestamptz not null default now(),
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id)
);

comment on table hive.company_missions is
  'UGO Hive: misión de empresa registrada (PLAN_ONLY). Registrarla no autoriza nada.';
comment on table hive.company_rotation_log is
  'UGO Hive: bitácora de rotación del segundo agente operativo. No activa agentes por sí sola.';

-- ── 2 · Decisión humana final (separada de la autorización de ejecución) ──────────────────
create table if not exists hive.company_mission_decision (
  requested_by uuid not null,
  request_id   uuid not null,
  decision     text not null check (decision in ('APPROVED','REJECTED')),
  decided_by   text not null check (length(btrim(decided_by)) between 8 and 200),
  reason       text not null check (length(btrim(reason)) between 8 and 500),
  decided_at   timestamptz not null default now(),
  primary key (requested_by, request_id),
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id)
);

comment on table hive.company_mission_decision is
  'UGO Hive: aprobación/rechazo humano FINAL de una misión ya ejecutada. Nunca habilita ejecución.';

-- ── 3 · Hallazgos de auditoría ────────────────────────────────────────────────────────────
create table if not exists hive.company_findings (
  finding_id   uuid primary key,
  requested_by uuid not null,
  request_id   uuid not null,
  task_key     text not null check (task_key in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
  department_id integer not null check (department_id between 1 and 14 and department_id <> 13),
  severity     text not null check (severity in ('LOW','MEDIUM','HIGH','BLOCKER')),
  status       text not null default 'OPEN' check (status in ('OPEN','CLOSED')),
  evidence_ref text not null check (length(btrim(evidence_ref)) between 3 and 200),
  detail       text not null check (length(btrim(detail)) between 1 and 2000),
  source_agent text,
  created_at   timestamptz not null default now(),
  closed_at    timestamptz,
  closed_by    text check (closed_by is null or length(btrim(closed_by)) between 8 and 200),
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id),
  check ((status = 'CLOSED') = (closed_at is not null and closed_by is not null))
);

create index if not exists company_findings_mission_open_idx
  on hive.company_findings (requested_by, request_id, status, severity);

comment on table hive.company_findings is
  'UGO Hive: hallazgos con evidencia obligatoria. Un hallazgo sin evidencia no se registra.';

-- ── 4 · Bitácora de recuperación ─────────────────────────────────────────────────────────
create table if not exists hive.company_recovery_log (
  recovery_id  uuid primary key,
  requested_by uuid not null,
  request_id   uuid not null,
  task_key     text not null check (task_key in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
  cause        text not null check (cause in ('TIMEOUT','PARTIAL','INTERRUPTED','FAILED')),
  action       text not null check (action in ('RESUMED','ABORTED')),
  attempt      smallint not null check (attempt between 1 and 2),
  evidence_ref text not null check (length(btrim(evidence_ref)) between 3 and 200),
  operator_role text not null,
  created_at   timestamptz not null default now(),
  foreign key (requested_by, request_id) references hive.company_missions (requested_by, request_id)
);

create unique index if not exists company_recovery_once_per_attempt_idx
  on hive.company_recovery_log (requested_by, request_id, task_key, action, attempt);

comment on table hive.company_recovery_log is
  'UGO Hive: un único reintento autorizado por tarea. El segundo se rechaza en la función.';

-- ── 5 · Registro de misión desde la consola (PLAN_ONLY) ───────────────────────────────────
create or replace function hive.console_company_register_mission(
  p_user uuid, p_request uuid, p_prompt text, p_plan jsonb
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_task jsonb; v_key text; v_agent text; v_dept integer; v_profile text; v_deps jsonb;
  v_existing hive.department_plans%rowtype; i integer;
begin
  if p_user is null or p_request is null
     or length(btrim(coalesce(p_prompt,''))) not between 1 and 2000 or p_plan is null then
    raise exception 'INVALID_COMPANY_PLAN';
  end if;
  if p_plan->>'version' is distinct from 'company-mission-v1'
     or p_plan->>'request_id' is distinct from p_request::text
     or p_plan->>'mode' is distinct from 'PLAN_ONLY'
     or p_plan->'execution_authorized' is distinct from 'false'::jsonb
     or p_plan->'requires_gate' is distinct from 'true'::jsonb
     or p_plan->'inference' is distinct from '0'::jsonb
     or p_plan->'jobs_enqueued' is distinct from '0'::jsonb
     or p_plan#>>'{authorization,mode}' is distinct from 'PENDING'
     or p_plan#>>'{authorization,required_role}' is distinct from 'SUPER_ADMIN'
     or p_plan#>>'{authorization,decided_by}' is not null
     or p_plan#>>'{authorization,decided_at}' is not null
     or jsonb_typeof(p_plan->'tasks') is distinct from 'array' then
    raise exception 'INVALID_COMPANY_PLAN';
  end if;
  if jsonb_array_length(p_plan->'tasks') <> 5 then
    raise exception 'INVALID_TASK_COUNT';
  end if;

  for i in 0..4 loop
    v_task := p_plan->'tasks'->i;
    v_key := (array['D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL','SUPER_ADMIN'])[i+1];
    v_agent := (array['executive-orchestrator','qa-director','internal-auditor','executive-orchestrator',null])[i+1];
    v_dept := (array[1,9,14,1,null])[i+1];
    v_profile := (array['department-executive','department-qa','department-audit','department-executive',null])[i+1];
    v_deps := (array['[]','["D1_INITIAL"]','["D1_INITIAL","D9_QA"]',
                     '["D1_INITIAL","D9_QA","D14_AUDIT"]','["D1_FINAL"]'])[i+1]::jsonb;
    if v_task->>'task_key' is distinct from v_key
       or v_task->>'kind' is distinct from (case when i = 4 then 'HUMAN_GATE' else 'AGENT_TASK' end)
       or v_task->'depends_on' is distinct from v_deps
       or v_task->>'evidence_ref' is distinct from 'ev:'||p_request::text||':'||v_key
       or v_task->>'task_id' is null or v_task->>'task_id' !~ '^task-[0-9a-f]{24}$'
       or v_task->'execution_authorized' is distinct from 'false'::jsonb
       or v_task->>'status' is distinct from 'PLANNED'
       or v_task->'max_attempts' is distinct from '1'::jsonb
       or v_task->'attempts' is distinct from '0'::jsonb
       or v_task->>'approved_by' is not null then
      raise exception 'INVALID_TASK:%', v_key;
    end if;
    if i < 4 then
      if v_task->>'agent_key' is distinct from v_agent
         or v_task->>'department_id' is distinct from v_dept::text
         or v_task#>>'{profile,key}' is distinct from v_profile
         or not exists (select 1 from hive.knowledge_revision k
                         where k.department_id = v_dept and k.kind = 'PROFILE'
                           and k.knowledge_key = v_profile
                           and k.revision::text = v_task#>>'{profile,revision}') then
        raise exception 'PROFILE_OR_AGENT_MISSING:%', v_key;
      end if;
      if not exists (select 1 from hive.agents a
                      where a.agent_key = v_agent and a.department_id = v_dept and a.state <> 'DISABLED') then
        raise exception 'PROFILE_OR_AGENT_MISSING:%', v_key;
      end if;
    else
      -- `'null'::jsonb` NO es NULL en SQL: la compuerta humana trae las claves con null
      -- explícito, así que se compara contra el JSON nulo y no contra la ausencia de valor.
      if v_task->>'agent_key' is not null or v_task->>'department_id' is not null
         or (v_task->'profile' is not null and v_task->'profile' is distinct from 'null'::jsonb)
         or v_task->>'supervisor' is not null then
        raise exception 'INVALID_HUMAN_GATE';
      end if;
    end if;
  end loop;

  if (select count(distinct t->>'task_id') from jsonb_array_elements(p_plan->'tasks') t) <> 5 then
    raise exception 'DUPLICATE_TASK_ID';
  end if;

  -- El plan va al almacén de planes existente: una sola fuente de verdad y las mismas guardas.
  perform hive.console_save_plan(p_user, p_request, p_prompt, p_plan);

  select * into v_existing from hive.department_plans
   where requested_by = p_user and request_id = p_request;
  if v_existing.plan is distinct from p_plan then
    raise exception 'IDEMPOTENCY_CONFLICT';
  end if;

  insert into hive.company_missions (requested_by, request_id)
  values (p_user, p_request) on conflict do nothing;

  return jsonb_build_object('request_id', p_request, 'persisted', true,
    'execution_authorized', false, 'final_decision', null);
end $fn$;

-- ── 6 · Lectura autenticada y acotada al propietario ─────────────────────────────────────
create or replace function hive.console_company_mission_state(p_user uuid, p_request uuid)
returns jsonb language sql stable security definer set search_path = '' as $fn$
select jsonb_build_object(
    'request_id', m.request_id,
    'created_at', m.created_at,
    'prompt', left(p.prompt, 500),
    'plan', jsonb_build_object(
      'version', p.plan->>'version',
      'status', coalesce(p.plan->>'status',''),
      'mode', p.plan->>'mode',
      'execution_authorized', coalesce((p.plan->'execution_authorized')::boolean, false),
      'tasks', coalesce((select jsonb_agg(jsonb_build_object(
          'task_key', t->>'task_key', 'kind', t->>'kind', 'agent_key', t->>'agent_key',
          'department_id', (t->>'department_id')::integer, 'depends_on', coalesce(t->'depends_on','[]'::jsonb),
          'evidence_ref', t->>'evidence_ref') order by ord)
        from jsonb_array_elements(p.plan->'tasks') with ordinality x(t, ord)), '[]'::jsonb)),
    'execution_authorization', (select jsonb_build_object(
        'mode', a.mode, 'approved_by', a.approved_by, 'created_at', a.created_at,
        'revoked_at', a.revoked_at, 'revoked_by', a.revoked_by)
      from hive.plan_authorization a
      where a.requested_by = m.requested_by and a.request_id = m.request_id),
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
        'job_id', j.id,
        'state', case when j.id is null then 'NOT_DISPATCHED' else j.state end,
        'attempt', coalesce(j.attempts, 0),
        'delegation_verified', coalesce((j.result#>>'{delegation,delegation_verified}') = 'true', false),
        'functional_status', coalesce(q.functional_status, 'NOT_EVALUATED'),
        'evidence_ref', t->>'evidence_ref',
        'finished_at', j.finished_at,
        'last_error', j.last_error) order by ord)
      from jsonb_array_elements(p.plan->'tasks') with ordinality x(t, ord)
      left join hive.jobs j on j.idempotency_key = 'plan:'||m.request_id::text||':'||(t->>'task_key')
        and j.payload->>'requested_by' = m.requested_by::text
        and j.payload->>'request_id' = m.request_id::text
      left join lateral (select r.evaluation->>'functional_status' as functional_status
        from hive.job_quality_review r
        where r.job_id = j.id and r.source_hash = md5(j.result::text)
        order by r.reviewed_at desc, r.evaluator_version desc limit 1) q on true), '[]'::jsonb),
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
      case when (select a.mode from hive.plan_authorization a
                  where a.requested_by = m.requested_by and a.request_id = m.request_id) is null
           then 'EXECUTION_AUTHORIZATION_MISSING' end,
      case when (select a.mode from hive.plan_authorization a
                  where a.requested_by = m.requested_by and a.request_id = m.request_id) = 'REVOKED'
           then 'EXECUTION_AUTHORIZATION_REVOKED' end,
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
           then 'OPERATIVE_CENSUS_EXCEEDED' end
    ], null)),
    'evidence_state', case
      when exists(select 1 from hive.jobs j where j.payload->>'request_id' = m.request_id::text
                   and j.payload->>'requested_by' = m.requested_by::text
                   and j.state = 'SUCCEEDED' and (j.result#>>'{delegation,delegation_verified}') = 'true')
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

-- Vista de la etapa 11: se conserva, pero se cierra a la consola. La lectura pasa por las dos
-- funciones de arriba, que filtran por usuario; una vista global permitiría leer misiones de
-- otros usuarios con un rol de lectura compartido.
do $$
begin
  if to_regclass('hive.company_mission_readback') is not null then
    execute 'revoke all on hive.company_mission_readback from public, hive_reader, hive_console_ro, hive_console_submit, hive_worker';
  end if;
end $$;

-- ── 7 · Decisión humana FINAL (no habilita ejecución) ─────────────────────────────────────
create or replace function hive.console_company_final_decision(
  p_user uuid, p_request uuid, p_decision text, p_decided_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_task record; v_missing text; v_open integer; v_existing hive.company_mission_decision%rowtype;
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
    -- Aprobar exige que la ejecución previa exista, haya sido autorizada y esté evidenciada.
    if not exists (select 1 from hive.plan_authorization a
                    where a.requested_by = p_user and a.request_id = p_request
                      and a.mode = 'EXECUTE_APPROVED') then
      raise exception 'EXECUTION_AUTHORIZATION_MISSING';
    end if;
    for v_task in
      select t->>'task_key' as task_key from jsonb_array_elements(
        (select plan->'tasks' from hive.department_plans
          where requested_by = p_user and request_id = p_request)) t
      where t->>'kind' = 'AGENT_TASK'
    loop
      if not exists (select 1 from hive.jobs j
                      where j.idempotency_key = 'plan:'||p_request::text||':'||v_task.task_key
                        and j.payload->>'requested_by' = p_user::text
                        and j.payload->>'request_id' = p_request::text
                        and j.state = 'SUCCEEDED'
                        and (j.result#>>'{delegation,delegation_verified}') = 'true') then
        v_missing := coalesce(v_missing||',', '')||v_task.task_key;
      end if;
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
    'note', 'la decisión final no habilita ejecución; el interruptor no se toca');
end $fn$;

-- ── 8 · Hallazgos con evidencia obligatoria ──────────────────────────────────────────────
create or replace function hive.console_company_record_finding(
  p_user uuid, p_request uuid, p_finding uuid, p_task text, p_severity text,
  p_evidence_ref text, p_detail text, p_source_agent text default null
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  v_department integer; v_expected integer; v_row hive.company_findings%rowtype;
begin
  if p_user is null or p_request is null or p_finding is null then raise exception 'INVALID_FINDING'; end if;
  if p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then raise exception 'FINDING_TASK_INVALID'; end if;
  if p_severity not in ('LOW','MEDIUM','HIGH','BLOCKER') then raise exception 'FINDING_SEVERITY_INVALID'; end if;
  if p_evidence_ref is null or btrim(p_evidence_ref) = '' or length(btrim(p_evidence_ref)) > 200 then
    raise exception 'FINDING_WITHOUT_EVIDENCE';
  end if;
  if p_detail is null or length(btrim(p_detail)) not between 1 and 2000 then
    raise exception 'FINDING_DETAIL_INVALID';
  end if;
  if not exists (select 1 from hive.company_missions m
                  where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;
  select (t->>'department_id')::integer into v_expected
    from jsonb_array_elements((select plan->'tasks' from hive.department_plans
        where requested_by = p_user and request_id = p_request)) t
   where t->>'task_key' = p_task;
  if v_expected is null then raise exception 'FINDING_TASK_INVALID'; end if;
  v_department := v_expected;

  insert into hive.company_findings
    (finding_id, requested_by, request_id, task_key, department_id, severity, status,
     evidence_ref, detail, source_agent)
  values (p_finding, p_user, p_request, p_task, v_department, p_severity, 'OPEN',
          btrim(p_evidence_ref), btrim(p_detail), nullif(btrim(coalesce(p_source_agent,'')), ''))
  on conflict (finding_id) do nothing;

  select * into v_row from hive.company_findings where finding_id = p_finding;
  if v_row.requested_by <> p_user or v_row.request_id <> p_request then
    raise exception 'FINDING_ID_CONFLICT';
  end if;
  return jsonb_build_object('finding_id', v_row.finding_id, 'status', v_row.status,
    'severity', v_row.severity, 'task_key', v_row.task_key);
end $fn$;

create or replace function hive.console_company_close_finding(
  p_user uuid, p_request uuid, p_finding uuid, p_closed_by text, p_reason text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_row hive.company_findings%rowtype;
begin
  if p_closed_by is null or length(btrim(p_closed_by)) < 8 then raise exception 'CLOSER_REQUIRED'; end if;
  if p_reason is null or length(btrim(p_reason)) < 8 then raise exception 'REASON_REQUIRED'; end if;
  select * into v_row from hive.company_findings
   where finding_id = p_finding and requested_by = p_user and request_id = p_request;
  if not found then raise exception 'FINDING_NOT_FOUND'; end if;
  if v_row.status = 'CLOSED' then raise exception 'FINDING_ALREADY_CLOSED'; end if;
  update hive.company_findings
     set status = 'CLOSED', closed_at = now(), closed_by = btrim(p_closed_by)
   where finding_id = p_finding;
  return jsonb_build_object('finding_id', p_finding, 'status', 'CLOSED');
end $fn$;

-- ── 9 · Recuperación: un intento, con evidencia ──────────────────────────────────────────
create or replace function hive.console_company_record_recovery(
  p_user uuid, p_request uuid, p_recovery uuid, p_task text, p_cause text,
  p_action text, p_attempt integer, p_evidence_ref text
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_state text; v_existing integer; v_row hive.company_recovery_log%rowtype;
begin
  if p_user is null or p_request is null or p_recovery is null then raise exception 'INVALID_RECOVERY'; end if;
  if p_task not in ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL') then raise exception 'RECOVERY_TASK_INVALID'; end if;
  if p_cause not in ('TIMEOUT','PARTIAL','INTERRUPTED','FAILED') then raise exception 'RECOVERY_CAUSE_INVALID'; end if;
  if p_action not in ('RESUMED','ABORTED') then raise exception 'RECOVERY_ACTION_INVALID'; end if;
  if p_attempt is null or p_attempt not between 1 and 2 then raise exception 'RECOVERY_ATTEMPT_INVALID'; end if;
  if p_evidence_ref is null or btrim(p_evidence_ref) = '' or length(btrim(p_evidence_ref)) > 200 then
    raise exception 'RECOVERY_WITHOUT_EVIDENCE';
  end if;
  if not exists (select 1 from hive.company_missions m
                  where m.requested_by = p_user and m.request_id = p_request) then
    raise exception 'MISSION_NOT_FOUND';
  end if;

  select j.state into v_state from hive.jobs j
   where j.idempotency_key = 'plan:'||p_request::text||':'||p_task
     and j.payload->>'requested_by' = p_user::text
     and j.payload->>'request_id' = p_request::text;
  if v_state = 'SUCCEEDED' then raise exception 'TASK_ALREADY_SUCCEEDED'; end if;

  if p_action = 'RESUMED' then
    if exists (select 1 from hive.company_findings f
                where f.requested_by = p_user and f.request_id = p_request
                  and f.status = 'OPEN' and f.severity in ('HIGH','BLOCKER')) then
      raise exception 'BLOCKING_FINDING_OPEN';
    end if;
    select count(*) into v_existing from hive.company_recovery_log v
     where v.requested_by = p_user and v.request_id = p_request
       and v.task_key = p_task and v.action = 'RESUMED';
    if v_existing >= 1 then raise exception 'RETRY_LIMIT'; end if;
  end if;

  insert into hive.company_recovery_log
    (recovery_id, requested_by, request_id, task_key, cause, action, attempt, evidence_ref, operator_role)
  values (p_recovery, p_user, p_request, p_task, p_cause, p_action, p_attempt,
          btrim(p_evidence_ref), current_user)
  on conflict (recovery_id) do nothing;

  select * into v_row from hive.company_recovery_log where recovery_id = p_recovery;
  if v_row.requested_by <> p_user or v_row.request_id <> p_request then
    raise exception 'RECOVERY_ID_CONFLICT';
  end if;
  return jsonb_build_object('recovery_id', v_row.recovery_id, 'task_key', v_row.task_key,
    'action', v_row.action, 'attempt', v_row.attempt, 'execution_authorized', false);
end $fn$;

-- ── 10 · Contexto del worker endurecido para misiones de empresa ─────────────────────────
-- Se reemplaza la MISMA firma autorizada (uuid,text,bigint). Para planes de empresa añade tres
-- condiciones que el worker no puede saltarse porque el contexto simplemente no se devuelve:
--   · la misión tiene que estar registrada;
--   · no puede existir ya una decisión humana final (nada que ejecutar);
--   · no puede haber un hallazgo HIGH/BLOCKER abierto sobre esa tarea.
-- Los planes que no son de empresa (version distinta) conservan el comportamiento exacto de 11d.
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
  join hive.plan_authorization au on au.requested_by = p.requested_by
    and au.request_id = p.request_id and au.mode = 'EXECUTE_APPROVED'
  cross join lateral jsonb_array_elements(p.plan->'tasks') t
  where p.plan->>'mode' = 'PLAN_ONLY' and p.plan->'execution_authorized' = 'false'::jsonb
    and coalesce(p.plan->>'status','') <> 'BLOCKED'
    and t.value->>'task_key' = j.payload->>'plan_task' and t.value->>'agent_key' = j.agent_key
    and t.value->>'department_id' = j.department_id::text
    and coalesce(t.value->>'kind','AGENT_TASK') = 'AGENT_TASK'
    and j.idempotency_key = 'plan:'||p.request_id::text||':'||(t.value->>'task_key')
    and t.value->'profile' = j.payload->'profile'
    and ( p.plan->>'version' is distinct from 'company-mission-v1'
          or ( exists(select 1 from hive.company_missions m
                       where m.requested_by = p.requested_by and m.request_id = p.request_id)
               and not exists(select 1 from hive.company_mission_decision d
                               where d.requested_by = p.requested_by and d.request_id = p.request_id)
               and not exists(select 1 from hive.company_findings f
                               where f.requested_by = p.requested_by and f.request_id = p.request_id
                                 and f.task_key = t.value->>'task_key' and f.status = 'OPEN'
                                 and f.severity in ('HIGH','BLOCKER')) ) )
 ), context as (
  select s.*, k.knowledge_key, k.revision, k.body, k.verification
  from scoped s
  join hive.knowledge_revision k on k.department_id = s.department_id and k.kind = 'PROFILE'
   and k.knowledge_key = s.task#>>'{profile,key}' and k.revision::text = s.task#>>'{profile,revision}'
  where not exists (
   select 1 from jsonb_array_elements_text(coalesce(s.task->'depends_on','[]'::jsonb)) d(key)
   where not exists (select 1 from hive.jobs j where j.idempotency_key = 'plan:'||s.request_id::text||':'||d.key
       and j.payload->>'requested_by' = s.requested_by::text
       and j.payload->>'request_id' = s.request_id::text and j.state = 'SUCCEEDED')
  )
 )
 -- La versión del contrato NO cambia: la forma es la misma y el runtime local puede estarla
 -- verificando. Lo que se añade es `plan_version`, que dice si esta delegación pasó por las
 -- guardas de empresa de la etapa 12.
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

-- ── 11 · Privilegios ─────────────────────────────────────────────────────────────────────
revoke all on hive.company_missions, hive.company_rotation_log, hive.company_mission_decision,
  hive.company_findings, hive.company_recovery_log
  from public, hive_worker, hive_reader, hive_console_ro, hive_console_submit;

revoke all on function
  hive.console_company_register_mission(uuid,uuid,text,jsonb),
  hive.console_company_mission_state(uuid,uuid),
  hive.console_company_missions(uuid),
  hive.console_company_final_decision(uuid,uuid,text,text,text),
  hive.console_company_record_finding(uuid,uuid,uuid,text,text,text,text,text),
  hive.console_company_close_finding(uuid,uuid,uuid,text,text),
  hive.console_company_record_recovery(uuid,uuid,uuid,text,text,text,integer,text)
  from public, hive_worker, hive_reader, hive_console_submit;

-- La consola LEE con funciones acotadas a su usuario (nunca con SELECT de tabla).
grant execute on function hive.console_company_missions(uuid) to hive_console_ro, hive_reader;
grant execute on function hive.console_company_mission_state(uuid,uuid) to hive_console_ro, hive_reader;
grant execute on function hive.console_company_register_mission(uuid,uuid,text,jsonb) to hive_console_submit;
grant execute on function hive.console_company_final_decision(uuid,uuid,text,text,text) to hive_console_submit;
grant execute on function hive.console_company_record_finding(uuid,uuid,uuid,text,text,text,text,text) to hive_console_submit;
grant execute on function hive.console_company_close_finding(uuid,uuid,uuid,text,text) to hive_console_submit;
grant execute on function hive.console_company_record_recovery(uuid,uuid,uuid,text,text,text,integer,text) to hive_console_submit;

revoke all on function hive.worker_plan_context(uuid,text,bigint) from public;
grant execute on function hive.worker_plan_context(uuid,text,bigint) to hive_worker;

-- ── 12 · Verificación (falla la migración si algo quedó abierto) ──────────────────────────
create or replace function hive.company_stage12_verify()
returns jsonb language sql stable set search_path = '' as $fn$
select jsonb_build_object('version','company-stage12-v1','checks',
 (select jsonb_agg(jsonb_build_object('name', name, 'ok', ok) order by name) from (
  select 'tables_present' as name,
    to_regclass('hive.company_missions') is not null
    and to_regclass('hive.company_rotation_log') is not null
    and to_regclass('hive.company_mission_decision') is not null
    and to_regclass('hive.company_findings') is not null
    and to_regclass('hive.company_recovery_log') is not null as ok
  union all select 'reader_cannot_read_tables',
    not has_table_privilege('hive_reader','hive.company_missions','SELECT')
    and not has_table_privilege('hive_console_ro','hive.company_missions','SELECT')
    and not has_table_privilege('hive_reader','hive.company_rotation_log','SELECT')
    and case when to_regclass('hive.company_mission_readback') is null then true
             else not has_table_privilege('hive_console_ro','hive.company_mission_readback','SELECT') end
  union all select 'worker_has_no_company_table_access',
    not has_table_privilege('hive_worker','hive.company_missions','SELECT')
    and not has_table_privilege('hive_worker','hive.company_findings','SELECT')
    and not has_table_privilege('hive_worker','hive.company_rotation_log','SELECT')
    and not has_table_privilege('hive_worker','hive.company_mission_decision','SELECT')
  union all select 'worker_cannot_decide',
    not has_function_privilege('hive_worker','hive.console_company_final_decision(uuid,uuid,text,text,text)','EXECUTE')
    and not has_function_privilege('hive_worker','hive.console_company_register_mission(uuid,uuid,text,jsonb)','EXECUTE')
    and not has_function_privilege('hive_worker','hive.console_company_record_finding(uuid,uuid,uuid,text,text,text,text,text)','EXECUTE')
  union all select 'console_readers_are_read_only',
    has_function_privilege('hive_console_ro','hive.console_company_missions(uuid)','EXECUTE')
    and not has_function_privilege('hive_console_ro','hive.console_company_final_decision(uuid,uuid,text,text,text)','EXECUTE')
    and not has_function_privilege('hive_console_ro','hive.console_company_record_finding(uuid,uuid,uuid,text,text,text,text,text)','EXECUTE')
  -- Los interruptores (ejecución y parada de emergencia) son estado del OPERADOR, no una
  -- invariante de la migración: una base puede tener la parada activa porque alguien la apretó.
  -- Lo que se verifica es que la migración no los escribe (comprobación estática) y que la
  -- prueba de historia demuestra que un `emergency_stop=true` previo sigue activo después.
  union all select 'no_jobs_created',
    not exists(select 1 from hive.jobs where payload->>'source' = 'company-migration')
  union all select 'worker_context_is_company_aware',
    (select pg_get_functiondef('hive.worker_plan_context(uuid,text,bigint)'::regprocedure)
       like '%company_mission_decision%')
 ) c));
$fn$;

revoke all on function hive.company_stage12_verify() from public;
grant execute on function hive.company_stage12_verify() to hive_reader;

do $$
declare v jsonb;
begin
  v := hive.company_stage12_verify();
  if exists (select 1 from jsonb_array_elements(v->'checks') c where (c->>'ok')::boolean is not true) then
    raise exception 'STAGE12_VERIFY_FAILED: %', v::text;
  end if;
end $$;
