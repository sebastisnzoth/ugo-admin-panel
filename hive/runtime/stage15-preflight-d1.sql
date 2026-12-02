-- UGO Hive · etapa 15, paso 2 · preflight de D1_INITIAL y cierre seguro del interruptor.
--
-- Dos funciones, ninguna de las cuales ejecuta nada:
--   · `hive.company_d1_preflight(user, request)` — SOLO LEE. Devuelve, check por check, si el
--     sistema está listo para que una persona conceda UNA autorización de UNA tarea y despache UN
--     trabajo con UN intento. Lo que no se puede verificar desde la base (cuota diaria de Harness)
--     se declara como requisito MANUAL: no se da por bueno.
--   · `hive.company_close_execution_hold(user, request, operator)` — sólo APAGA el interruptor de
--     ejecución y devuelve la prueba de que la evidencia y la historia de autorizaciones quedaron
--     intactas. No enciende nada, no borra nada y no toca `emergency_stop`.
--
-- Se aplica después de `stage15-operator-and-identity.sql`.

create or replace function hive.company_d1_preflight(p_user uuid, p_request uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_checks jsonb := '[]'::jsonb;
  v_task text := 'D1_INITIAL';
  v_phase text; v_switch boolean; v_stop boolean; v_cap integer;
  v_agent text; v_operative integer; v_hugo boolean;
  v_authorizations integer; v_grants integer; v_jobs integer; v_evidence integer;
  v_findings integer; v_operator hive.console_operator%rowtype; v_plan jsonb;
begin
  if p_user is null or p_request is null then raise exception 'INVALID_REQUEST'; end if;

  v_switch := coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'plan_execution_authorized'), false);
  v_stop := coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop'), false);
  v_cap := coalesce((select (value #>> '{}')::integer from hive.settings where key = 'max_operative_agents'), 0);

  select count(*) into v_operative from hive.agents where state = 'OPERATIVE';
  select exists(select 1 from hive.agents where agent_key = 'hugo' and state = 'OPERATIVE') into v_hugo;
  select count(*) into v_jobs from hive.jobs j
   where j.payload->>'requested_by' = p_user::text and j.payload->>'request_id' = p_request::text;
  select count(*) into v_evidence from hive.company_task_evidence e
   where e.requested_by = p_user and e.request_id = p_request;
  select count(*) into v_findings from hive.company_findings f
   where f.requested_by = p_user and f.request_id = p_request and f.status = 'OPEN'
     and f.severity in ('HIGH','BLOCKER');
  select count(*) into v_authorizations from hive.company_task_authorization a
   where a.requested_by = p_user and a.request_id = p_request;
  select count(*) into v_grants from hive.company_task_authorization a
   where a.requested_by = p_user and a.request_id = p_request and a.task_key = v_task and a.mode = 'GRANTED';
  select * into v_operator from hive.console_operator where user_id = p_user;
  select p.plan into v_plan from hive.department_plans p where p.requested_by = p_user and p.request_id = p_request;
  v_phase := hive.console_company_mission_phase(p_user, p_request) ->> 'phase';

  v_checks := v_checks || jsonb_build_array(
    jsonb_build_object('check','mission_registered','ok', v_plan is not null, 'detail', coalesce(v_phase,'sin misión')),
    jsonb_build_object('check','plan_is_plan_only','ok', coalesce(v_plan->>'mode','') = 'PLAN_ONLY' and coalesce(v_plan->>'execution_authorized','true') = 'false', 'detail','PLAN_ONLY y execution_authorized=false'),
    jsonb_build_object('check','phase_allows_d1','ok', v_phase in ('PREPARED','PARTIALLY_AUTHORIZED'), 'detail', coalesce(v_phase,'-')),
    jsonb_build_object('check','operator_registered_superadmin','ok', found and v_operator.active and v_operator.role = 'SUPER_ADMIN', 'detail', coalesce(v_operator.display_name,'sin operador')),
    jsonb_build_object('check','emergency_stop_off','ok', v_stop = false, 'detail', v_stop::text),
    jsonb_build_object('check','no_jobs_for_mission','ok', v_jobs = 0, 'detail', v_jobs::text),
    jsonb_build_object('check','no_evidence_yet','ok', v_evidence = 0, 'detail', v_evidence::text),
    jsonb_build_object('check','no_blocking_findings','ok', v_findings = 0, 'detail', v_findings::text),
    jsonb_build_object('check','operative_census_within_cap','ok', v_operative <= v_cap and v_operative > 0, 'detail', v_operative::text||'/'||v_cap::text),
    jsonb_build_object('check','hugo_operative','ok', v_hugo, 'detail', v_hugo::text),
    jsonb_build_object('check','single_authorization_at_most','ok', v_grants <= 1, 'detail', v_grants::text||' GRANTED de '||v_authorizations::text)
  );

  -- Estado del titular de D1: para despachar tiene que estar OPERATIVE. Se informa aparte porque
  -- puede requerir una rotación previa (decisión de una persona, no de esta función).
  select t->>'agent_key' into v_agent from jsonb_array_elements(coalesce(v_plan->'tasks','[]'::jsonb)) t
   where t->>'task_key' = v_task;
  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check','d1_agent_operative',
    'ok', exists(select 1 from hive.agents a where a.agent_key = v_agent and a.department_id = 1 and a.state = 'OPERATIVE'),
    'detail', coalesce(v_agent,'sin agente')));

  -- El interruptor tiene que estar APAGADO en reposo. Para despachar, una persona lo enciende de
  -- forma explícita en la ventana de ejecución y lo vuelve a apagar con `company_close_execution_hold`.
  v_checks := v_checks || jsonb_build_array(jsonb_build_object(
    'check','execution_switch_off_at_rest','ok', v_switch = false, 'detail', v_switch::text));

  return jsonb_build_object(
    'version','company-d1-preflight-v1',
    'task_key', v_task,
    'request_id', p_request,
    'phase', v_phase,
    'ok', not exists (select 1 from jsonb_array_elements(v_checks) c where (c->>'ok')::boolean is not true),
    'checks', v_checks,
    'manual', jsonb_build_array(
      jsonb_build_object('requirement','harness_daily_quota','detail','verificar con el CLI de Harness que la cuota diaria tiene lugar ANTES de despachar; la base no puede verla'),
      jsonb_build_object('requirement','single_attempt','detail','el despacho crea UN trabajo con max_attempts = 1; no se reintenta a mano'),
      jsonb_build_object('requirement','human_supervision','detail','el Super Admin autenticado concede la autorización; ningún agente puede firmarla')
    ),
    'observed', jsonb_build_object(
      'execution_switch', v_switch, 'emergency_stop', v_stop, 'operative_agents', v_operative,
      'hugo_operative', v_hugo, 'authorizations', v_authorizations, 'granted_for_task', v_grants,
      'jobs', v_jobs, 'evidence', v_evidence, 'blocking_findings', v_findings));
end $fn$;

create or replace function hive.company_close_execution_hold(p_user uuid, p_request uuid, p_operator text)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_evidence integer; v_consumed integer; v_jobs integer; v_phase text; v_operator hive.console_operator%rowtype;
begin
  if p_user is null or p_request is null then raise exception 'INVALID_REQUEST'; end if;
  v_operator := hive.assert_operator(p_user, p_operator, 'SUPER_ADMIN');

  -- Sólo APAGA. Nunca enciende, nunca borra, nunca toca `emergency_stop`.
  update hive.settings set value = 'false'::jsonb where key = 'plan_execution_authorized';

  select count(*) into v_evidence from hive.company_task_evidence e where e.requested_by = p_user and e.request_id = p_request and e.status = 'VERIFIED';
  select count(*) into v_consumed from hive.company_task_authorization a where a.requested_by = p_user and a.request_id = p_request and a.mode = 'CONSUMED';
  select count(*) into v_jobs from hive.jobs j where j.payload->>'requested_by' = p_user::text and j.payload->>'request_id' = p_request::text;
  v_phase := hive.console_company_mission_phase(p_user, p_request) ->> 'phase';

  return jsonb_build_object(
    'version','company-close-hold-v1',
    'execution_switch', coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'plan_execution_authorized'), false),
    'emergency_stop_untouched', coalesce((select (value #>> '{}')::boolean from hive.settings where key = 'emergency_stop'), false),
    'verified_evidence_preserved', v_evidence,
    'consumed_authorizations_preserved', v_consumed,
    'jobs_for_mission', v_jobs,
    'phase', v_phase,
    'closed_by', v_operator.display_name,
    'note','el cierre sólo apaga el interruptor; la evidencia, la historia y el censo quedan intactos');
end $fn$;

revoke all on function hive.company_d1_preflight(uuid,uuid) from public;
revoke all on function hive.company_close_execution_hold(uuid,uuid,text) from public;
do $$
declare r text;
begin
  foreach r in array array['hive_worker','hive_reader','hive_console_ro','hive_console_submit','hive_console_writer'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on function hive.company_d1_preflight(uuid,uuid) from %I', r);
      execute format('revoke all on function hive.company_close_execution_hold(uuid,uuid,text) from %I', r);
    end if;
  end loop;
end $$;
-- La consola SÍ puede leer el preflight: es el estado que muestra y no escribe nada.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'hive_console_ro') then
    grant execute on function hive.company_d1_preflight(uuid,uuid) to hive_console_ro;
  end if;
end $$;
