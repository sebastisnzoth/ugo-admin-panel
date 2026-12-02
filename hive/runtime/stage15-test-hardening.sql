-- Stage15 TEST safety overlay. No runtime execution, agent activation or grants.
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
  if v_row.requested_by <> p_user or v_row.request_id <> p_request or v_row.task_key <> p_task or v_row.agent_key <> v_agent then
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
  -- A rotation request cannot masquerade as an executed rotation. The actual owner-only
  -- company_rotate_agent function is the only writer of the real rotation log.
  raise exception 'USE_OWNER_ROTATION_PROTOCOL';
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

  -- No synthetic rotation entries. See owner-only stage13 rotation protocol.

  return jsonb_build_object('rotation_id', p_rotation, 'task_key', p_task,
    'previous_agent', p_previous_agent, 'next_agent', p_next_agent,
    'revoked_pending_authorizations', v_revoked,
    'consumed_history_preserved', v_kept,
    'activates_agent', false, 'execution_authorized', false);
end $fn$;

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
  if v_identity is distinct from 'VERIFIED' or v_job.result#>>'{delegation,verification_status}' is distinct from 'VERIFIED' or v_job.result#>>'{delegation,identity,status}' is distinct from 'VERIFIED' then raise exception 'IDENTITY_NOT_ACCREDITED:%', v_identity; end if;

  select * into v_auth from hive.company_task_authorization a
   where a.requested_by = p_user and a.request_id = p_request and a.task_key = p_task
     and a.mode = 'CONSUMED'
     and a.dispatch_key = 'plan:'||p_request::text||':'||p_task
     and a.agent_key = v_job.agent_key and a.authorization_id::text = v_job.payload->>'company_task_authorization';
  if v_auth.authorization_id is null then raise exception 'AUTHORIZATION_NOT_LINKED'; end if;

  v_hash := encode(sha256(convert_to(coalesce(v_job.result::text, ''), 'utf8')), 'hex');

  insert into hive.company_task_evidence
    (evidence_id, requested_by, request_id, task_key, job_id, evidence_ref, evidence_hash,
     status, identity_status, delegation_verified, authorization_id, recorded_by)
  values (p_evidence, p_user, p_request, p_task, v_job.id, btrim(p_evidence_ref), v_hash,
          'VERIFIED', 'VERIFIED', true, v_auth.authorization_id, btrim(p_recorded_by))
  on conflict (evidence_id) do nothing;

  select * into v_row from hive.company_task_evidence where evidence_id = p_evidence;
  if v_row.requested_by <> p_user or v_row.request_id <> p_request or v_row.task_key <> p_task or v_row.job_id <> v_job.id or v_row.evidence_hash <> v_hash then
    raise exception 'EVIDENCE_ID_CONFLICT';
  end if;
  return jsonb_build_object('evidence_id', v_row.evidence_id, 'task_key', v_row.task_key,
    'status', v_row.status, 'evidence_hash', v_row.evidence_hash,
    'authorization_id', v_row.authorization_id, 'execution_authorized', false);
end $fn$;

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
   where a.requested_by = p_user and a.request_id = p_request and a.task_key = p_task and a.mode = 'GRANTED' for update;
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
          and j.state = 'SUCCEEDED' and j.agent_key = v_task.agent_key
          and j.payload->>'requested_by' = p_user::text and j.payload->>'request_id' = p_request::text
          and j.payload->>'company_task_authorization' = a.authorization_id::text
          and j.result#>>'{delegation,verification_status}' = 'VERIFIED'
          and j.result#>>'{delegation,identity,status}' = 'VERIFIED'
          and (j.result#>>'{delegation,delegation_verified}') = 'true'
          and exists (select 1 from hive.company_task_evidence e
                       where e.requested_by = p_user and e.request_id = p_request
                         and e.task_key = v_task.task_key and e.status = 'VERIFIED'
                         and e.authorization_id = a.authorization_id
                         and e.job_id = j.id and e.evidence_hash = encode(sha256(convert_to(j.result::text,'utf8')),'hex'))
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
             and au.mode = 'CONSUMED' and au.dispatch_key = j.idempotency_key
             and au.authorization_id::text = j.payload->>'company_task_authorization'
             and au.expires_at > now())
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
-- Keep mutation RPCs held until authenticated operator workflow is reviewed.
REVOKE EXECUTE ON FUNCTION hive.console_company_authorize_task(uuid,uuid,text,uuid,text,text,integer),hive.console_company_revoke_task_authorization(uuid,uuid,uuid,text,text),hive.console_company_rotate_slot(uuid,uuid,text,uuid,text,text,text,text),hive.console_company_record_task_evidence(uuid,uuid,text,uuid,text,text),hive.console_company_dispatch_task(uuid,uuid,text),hive.console_company_final_decision(uuid,uuid,text,text,text) FROM PUBLIC,hive_worker,hive_reader,hive_console_ro,hive_console_submit;
