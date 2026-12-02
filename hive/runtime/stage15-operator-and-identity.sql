-- UGO Hive · etapa 15, paso 2 · identidad del operador, identidad nativa y rotación efectiva.
--
-- Se aplica DESPUÉS de `hive/runtime/stage15-test-hardening.sql` (que a su vez va después de
-- `15_stage15_task_authorization.sql`). Es aditivo: no redefine ninguna de las funciones del
-- refuerzo, no cambia cuotas, no enciende interruptores, no activa ni rota agentes, no encola
-- trabajos y no concede privilegios nuevos.
--
-- Qué defecto cierra cada bloque:
--
--   1. OPERADOR · Las funciones de mutación reciben `p_authorized_by`, `p_recorded_by`,
--      `p_decided_by` y `p_operator` como TEXTO LIBRE. Un texto libre no autentica a nadie: sirve
--      para escribir cualquier nombre en una autorización, una evidencia o una decisión. Aquí se
--      registra la identidad real del Super Admin (`hive.console_operator`, alta sólo del dueño)
--      y tres disparadores exigen que el texto coincida EXACTAMENTE con el nombre registrado del
--      usuario autenticado (`requested_by`) y que su rol alcance. Un nombre inventado ya no entra.
--
--   2. IDENTIDAD NATIVA · La evidencia no puede darse por VERIFICADA porque el nombre del agente
--      o el hash del prompt coincidan: eso no prueba quién ejecutó. `hive.company_identity_verdict`
--      exige captura nativa del transporte (`source = 'HARNESS_TRANSPORT'`), correlación
--      `MATCHED`, y que el perfil departamental declarado en el trabajo (`payload.profile`) sea el
--      mismo que el observado y exista como revisión de conocimiento real para ese departamento.
--      Ausente, vacía, incompleta o contradictoria ⇒ NUNCA `VERIFIED`.
--
--   3. ROTACIÓN EFECTIVA · Sólo un cambio real de titular deja registro. El disparador sobre
--      `hive.company_rotation_log` rechaza un registro con `previous_agent = next_agent`, con
--      agentes fuera de la cadena, con un `next_agent` que no es el agente de esa tarea en el
--      plan, o cuando la rotación no se consumó en el catálogo (el nuevo no quedó OPERATIVE o el
--      anterior sigue operativo). La función real sigue siendo `hive.company_rotate_agent`
--      (etapa 11, sólo dueño); `console_company_rotate_slot` sigue negándose a fabricar registros.
--
-- Autoventa: `select hive.company_stage15_hardening_verify();`

-- ── 1 · Identidad del operador ──────────────────────────────────────────────────────────────
create table if not exists hive.console_operator (
  user_id      uuid primary key,
  display_name text not null check (length(btrim(display_name)) between 3 and 80),
  role         text not null check (role in ('SUPER_ADMIN','OPERATOR')),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   text not null,
  constraint console_operator_display_name_unique unique (display_name)
);

comment on table hive.console_operator is
  'Identidad real del operador de consola (Super Admin). Alta sólo por el dueño. Ninguna función de negocio escribe aquí.';

-- Alta/actualización sólo por el dueño. No hay privilegios de tabla para la consola.
create or replace function hive.register_console_operator(
  p_user uuid, p_display_name text, p_role text, p_active boolean default true
) returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare v_row hive.console_operator%rowtype;
begin
  -- La puerta es el privilegio, no un nombre de rol: al final de este archivo el EXECUTE queda
  -- revocado para PUBLIC y para todos los roles de consola/worker, así que sólo el dueño (el rol
  -- que aplica las migraciones) puede dar de alta identidades. `created_by` guarda quién lo hizo.
  if p_user is null then raise exception 'INVALID_REQUEST'; end if;
  if p_display_name is null or length(btrim(p_display_name)) < 3 then raise exception 'OPERATOR_NAME_REQUIRED'; end if;
  if p_role is null or p_role not in ('SUPER_ADMIN','OPERATOR') then raise exception 'OPERATOR_ROLE_INVALID'; end if;
  -- Un agente de la cadena no puede ser el operador humano: sería autoaprobación permanente.
  if btrim(p_display_name) in ('hugo','executive-orchestrator','qa-director','internal-auditor') then
    raise exception 'OPERATOR_CANNOT_BE_AGENT';
  end if;

  insert into hive.console_operator (user_id, display_name, role, active, created_by)
  values (p_user, btrim(p_display_name), p_role, coalesce(p_active, true), session_user)
  on conflict (user_id) do update
    set display_name = excluded.display_name, role = excluded.role,
        active = excluded.active, created_by = excluded.created_by;

  select * into v_row from hive.console_operator where user_id = p_user;
  return jsonb_build_object('user_id', v_row.user_id, 'display_name', v_row.display_name,
                            'role', v_row.role, 'active', v_row.active);
end $fn$;

-- Guarda reutilizable: el texto del operador tiene que ser la identidad registrada del usuario.
create or replace function hive.assert_operator(p_user uuid, p_name text, p_role text)
returns hive.console_operator language plpgsql stable security definer set search_path = '' as $fn$
declare v_row hive.console_operator%rowtype;
begin
  if p_name is null or length(btrim(p_name)) = 0 then raise exception 'OPERATOR_NAME_REQUIRED'; end if;
  if p_user is null then raise exception 'INVALID_REQUEST'; end if;
  select * into v_row from hive.console_operator where user_id = p_user;
  if not found then raise exception 'OPERATOR_NOT_REGISTERED:%', p_user; end if;
  if v_row.active is not true then raise exception 'OPERATOR_INACTIVE:%', v_row.display_name; end if;
  if btrim(p_name) <> v_row.display_name then raise exception 'OPERATOR_NAME_MISMATCH:%', btrim(p_name); end if;
  if p_role = 'SUPER_ADMIN' and v_row.role <> 'SUPER_ADMIN' then
    raise exception 'OPERATOR_ROLE_REQUIRED:SUPER_ADMIN';
  end if;
  return v_row;
end $fn$;

-- 1a · Autorizaciones por tarea
create or replace function hive.company_task_authorization_operator_guard()
returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  perform hive.assert_operator(new.requested_by, new.approved_by, 'SUPER_ADMIN');
  if btrim(new.approved_by) in ('hugo','executive-orchestrator','qa-director','internal-auditor') then
    raise exception 'OPERATOR_CANNOT_BE_AGENT';
  end if;
  if new.agent_key is not null and btrim(new.approved_by) = new.agent_key then
    raise exception 'SELF_APPROVAL';
  end if;
  return new;
end $fn$;
drop trigger if exists company_task_authorization_operator_guard on hive.company_task_authorization;
create trigger company_task_authorization_operator_guard
  before insert or update of approved_by, requested_by, agent_key on hive.company_task_authorization
  for each row execute function hive.company_task_authorization_operator_guard();

-- 1b · Evidencia por tarea
create or replace function hive.company_task_evidence_operator_guard()
returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  perform hive.assert_operator(new.requested_by, new.recorded_by, 'SUPER_ADMIN');
  return new;
end $fn$;
drop trigger if exists company_task_evidence_operator_guard on hive.company_task_evidence;
create trigger company_task_evidence_operator_guard
  before insert or update of recorded_by, requested_by on hive.company_task_evidence
  for each row execute function hive.company_task_evidence_operator_guard();

-- 1c · Decisión humana final
create or replace function hive.company_mission_decision_operator_guard()
returns trigger language plpgsql security definer set search_path = '' as $fn$
begin
  perform hive.assert_operator(new.requested_by, new.decided_by, 'SUPER_ADMIN');
  if btrim(new.decided_by) in ('hugo','executive-orchestrator','qa-director','internal-auditor') then
    raise exception 'OPERATOR_CANNOT_BE_AGENT';
  end if;
  return new;
end $fn$;
drop trigger if exists company_mission_decision_operator_guard on hive.company_mission_decision;
create trigger company_mission_decision_operator_guard
  before insert or update of decided_by, requested_by on hive.company_mission_decision
  for each row execute function hive.company_mission_decision_operator_guard();

-- ── 2 · Identidad nativa ligada al perfil departamental real ────────────────────────────────
-- Devuelve un veredicto explícito. `VERIFIED` sólo si TODO coincide con la captura nativa.
create or replace function hive.company_identity_verdict(p_job uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $fn$
declare
  v_job hive.jobs%rowtype;
  v_deleg jsonb; v_identity jsonb; v_reasons text[] := '{}';
  v_status text; v_source text; v_correlation text; v_agent text; v_dept integer;
  v_profile_key text; v_profile_rev integer; v_payload_key text; v_payload_rev text;
  v_dept_txt text; v_rev_txt text;
  v_verified boolean := true; v_knowledge boolean := false;
begin
  if p_job is null then
    return jsonb_build_object('status','NOT_EVIDENCED','reasons',jsonb_build_array('JOB_REQUIRED'),'profile_bound',false);
  end if;
  select * into v_job from hive.jobs where id = p_job;
  if not found then
    return jsonb_build_object('status','NOT_EVIDENCED','reasons',jsonb_build_array('JOB_NOT_FOUND'),'profile_bound',false);
  end if;

  v_deleg := v_job.result -> 'delegation';
  v_payload_key := v_job.payload #>> '{profile,key}';
  v_payload_rev := v_job.payload #>> '{profile,revision}';

  if v_deleg is null or jsonb_typeof(v_deleg) <> 'object' then
    return jsonb_build_object('status','NOT_EVIDENCED','reasons',jsonb_build_array('DELEGATION_ABSENT'),
      'profile_bound',false,'job_id',v_job.id,'agent_key',v_job.agent_key,'department_id',v_job.department_id);
  end if;

  if coalesce(v_deleg -> 'delegation_verified', 'null'::jsonb) is distinct from 'true'::jsonb then
    v_reasons := array_append(v_reasons, 'DELEGATION_NOT_VERIFIED');
    v_verified := false;
  end if;
  if upper(btrim(coalesce(v_deleg ->> 'verification_status',''))) is distinct from 'VERIFIED' then
    v_reasons := array_append(v_reasons, 'VERIFICATION_STATUS_NOT_VERIFIED');
    v_verified := false;
  end if;

  v_identity := v_deleg -> 'identity';
  if v_identity is null or jsonb_typeof(v_identity) <> 'object' then
    return jsonb_build_object('status','NOT_EVIDENCED',
      'reasons', to_jsonb(array_append(v_reasons, 'IDENTITY_ABSENT'::text)),
      'profile_bound',false,'job_id',v_job.id,'agent_key',v_job.agent_key,'department_id',v_job.department_id);
  end if;

  v_status := upper(btrim(coalesce(v_identity ->> 'status','')));
  v_source := upper(btrim(coalesce(v_identity ->> 'source','')));
  v_correlation := upper(btrim(coalesce(v_identity ->> 'correlation','')));
  v_agent := btrim(coalesce(v_identity ->> 'agent_key',''));
  v_dept_txt := btrim(coalesce(v_identity ->> 'department_id',''));
  v_rev_txt := btrim(coalesce(v_identity #>> '{profile,revision}', v_identity ->> 'profile_revision',''));
  v_dept := case when v_dept_txt ~ '^[0-9]{1,6}$' then v_dept_txt::integer else null end;
  v_profile_key := btrim(coalesce(v_identity #>> '{profile,key}', v_identity ->> 'profile_key', ''));
  v_profile_rev := case when v_rev_txt ~ '^[0-9]{1,6}$' then v_rev_txt::integer else null end;

  -- Contradicción explícita: se informa como MISMATCH y no se sigue evaluando.
  if v_status in ('MISMATCH','CONTRADICTION') or v_correlation = 'MISMATCH' then
    return jsonb_build_object('status','MISMATCH',
      'reasons', to_jsonb(array_append(v_reasons, 'IDENTITY_CONTRADICTION'::text)),
      'profile_bound',false,'job_id',v_job.id,'agent_key',v_job.agent_key,'department_id',v_job.department_id,
      'identity_status',v_status,'correlation',v_correlation);
  end if;

  if v_status = '' then v_reasons := array_append(v_reasons, 'IDENTITY_STATUS_ABSENT'); v_verified := false;
  elsif v_status <> 'VERIFIED' then v_reasons := array_append(v_reasons, ('IDENTITY_STATUS_'||v_status)); v_verified := false;
  end if;

  -- El nombre del agente o el hash del prompt NO son fuente de identidad.
  if v_source = '' then v_reasons := array_append(v_reasons, 'IDENTITY_SOURCE_ABSENT'); v_verified := false;
  elsif v_source <> 'HARNESS_TRANSPORT' then
    v_reasons := array_append(v_reasons, ('IDENTITY_SOURCE_NOT_NATIVE:'||v_source)); v_verified := false;
  end if;

  if v_correlation = '' then v_reasons := array_append(v_reasons, 'IDENTITY_CORRELATION_ABSENT'); v_verified := false;
  elsif v_correlation <> 'MATCHED' then
    v_reasons := array_append(v_reasons, ('IDENTITY_CORRELATION_'||v_correlation)); v_verified := false;
  end if;

  if v_agent = '' then v_reasons := array_append(v_reasons, 'IDENTITY_AGENT_ABSENT'); v_verified := false;
  elsif v_agent <> v_job.agent_key then
    v_reasons := array_append(v_reasons, ('IDENTITY_AGENT_MISMATCH:'||v_agent)); v_verified := false;
  end if;

  if v_dept_txt <> '' and v_dept is null then v_reasons := array_append(v_reasons, ('IDENTITY_DEPARTMENT_INVALID:'||v_dept_txt)); v_verified := false;
  elsif v_dept is null then v_reasons := array_append(v_reasons, 'IDENTITY_DEPARTMENT_ABSENT'); v_verified := false;
  elsif v_dept <> v_job.department_id then
    v_reasons := array_append(v_reasons, ('IDENTITY_DEPARTMENT_MISMATCH:'||v_dept)); v_verified := false;
  end if;

  if v_payload_key is null or length(btrim(v_payload_key)) = 0 or v_payload_rev is null then
    v_reasons := array_append(v_reasons, 'JOB_PROFILE_ABSENT'); v_verified := false;
  elsif v_profile_key = '' then v_reasons := array_append(v_reasons, 'IDENTITY_PROFILE_ABSENT'); v_verified := false;
  elsif v_profile_key <> v_payload_key then
    v_reasons := array_append(v_reasons, ('IDENTITY_PROFILE_MISMATCH:'||v_profile_key)); v_verified := false;
  elsif v_profile_rev is null and v_rev_txt <> '' then v_reasons := array_append(v_reasons, ('IDENTITY_PROFILE_REVISION_INVALID:'||v_rev_txt)); v_verified := false;
  elsif v_profile_rev is null then v_reasons := array_append(v_reasons, 'IDENTITY_PROFILE_REVISION_ABSENT'); v_verified := false;
  elsif v_profile_rev <> v_payload_rev::integer then
    v_reasons := array_append(v_reasons, ('IDENTITY_PROFILE_REVISION_MISMATCH:'||v_profile_rev)); v_verified := false;
  else
    -- El perfil tiene que existir de verdad para ESE departamento, no ser un texto cualquiera.
    select exists (
      select 1 from hive.knowledge_revision k
       where k.department_id = v_job.department_id and k.kind = 'PROFILE'
         and k.knowledge_key = v_payload_key and k.revision = v_payload_rev::integer
    ) into v_knowledge;
    if not v_knowledge then v_reasons := array_append(v_reasons, 'PROFILE_REVISION_NOT_FOUND'); v_verified := false; end if;
  end if;

  return jsonb_build_object(
    'status', case when v_verified then 'VERIFIED' else 'NOT_EVIDENCED' end,
    'reasons', to_jsonb(v_reasons),
    'profile_bound', v_verified,
    'job_id', v_job.id,
    'agent_key', v_job.agent_key,
    'department_id', v_job.department_id,
    'profile_key', coalesce(v_profile_key, v_payload_key),
    'profile_revision', coalesce(v_profile_rev, case when coalesce(v_payload_rev,'') ~ '^[0-9]{1,6}$' then v_payload_rev::integer else null end),
    'identity_status', nullif(v_status,''),
    'source', nullif(v_source,''),
    'correlation', nullif(v_correlation,''));
end $fn$;

-- La evidencia VERIFICADA exige el veredicto VERIFIED sobre el trabajo real de esa tarea.
create or replace function hive.company_task_evidence_identity_guard()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare v_verdict jsonb; v_job_task text; v_job_request text;
begin
  if new.status <> 'VERIFIED' then return new; end if;
  select j.payload ->> 'plan_task', j.payload ->> 'request_id' into v_job_task, v_job_request
    from hive.jobs j where j.id = new.job_id;
  if v_job_task is distinct from new.task_key or v_job_request is distinct from new.request_id::text then
    raise exception 'EVIDENCE_JOB_MISMATCH:%', coalesce(v_job_task,'-');
  end if;
  v_verdict := hive.company_identity_verdict(new.job_id);
  if v_verdict ->> 'status' <> 'VERIFIED' or (v_verdict ->> 'profile_bound')::boolean is not true then
    raise exception 'IDENTITY_NOT_NATIVE:%', (select coalesce(string_agg(value, ','), '') from jsonb_array_elements_text(v_verdict -> 'reasons'));
  end if;
  if new.identity_status <> 'VERIFIED' then raise exception 'IDENTITY_STATUS_NOT_VERIFIED'; end if;
  return new;
end $fn$;
drop trigger if exists company_task_evidence_identity_guard on hive.company_task_evidence;
create trigger company_task_evidence_identity_guard
  before insert or update of status, identity_status, job_id on hive.company_task_evidence
  for each row execute function hive.company_task_evidence_identity_guard();

-- ── 3 · Sólo la rotación efectiva y protegida deja registro ─────────────────────────────────
create or replace function hive.company_rotation_log_guard()
returns trigger language plpgsql security definer set search_path = '' as $fn$
declare v_task_agent text; v_next_state text; v_prev_state text;
begin
  if coalesce(btrim(new.previous_agent),'') = '' or coalesce(btrim(new.next_agent),'') = '' then
    raise exception 'ROTATION_AGENTS_REQUIRED';
  end if;
  if new.previous_agent = new.next_agent then
    -- Un «registro de rotación» que no rota es una fabricación: la tabla es historia, no intención.
    raise exception 'ROTATION_NOT_EFFECTIVE';
  end if;
  if new.previous_agent not in ('executive-orchestrator','qa-director','internal-auditor')
     or new.next_agent not in ('executive-orchestrator','qa-director','internal-auditor') then
    raise exception 'ROTATION_AGENT_OUT_OF_CHAIN';
  end if;
  if new.previous_agent = 'hugo' or new.next_agent = 'hugo' then raise exception 'HUGO_IS_PROTECTED'; end if;
  if coalesce(btrim(new.operator_role),'') = '' then raise exception 'ROTATION_OPERATOR_REQUIRED'; end if;

  select t ->> 'agent_key' into v_task_agent
    from hive.department_plans p
    cross join lateral jsonb_array_elements(p.plan -> 'tasks') t
   where p.requested_by = new.requested_by and p.request_id = new.request_id
     and t ->> 'task_key' = new.task_key and t ->> 'kind' = 'AGENT_TASK';
  if v_task_agent is null then raise exception 'ROTATION_TASK_NOT_IN_PLAN'; end if;
  if v_task_agent <> new.next_agent then raise exception 'ROTATION_TARGET_MISMATCH:%;%', new.next_agent, v_task_agent; end if;

  -- Efectividad: la rotación ya se consumó en el catálogo cuando se escribe la historia.
  select a.state into v_next_state from hive.agents a where a.agent_key = new.next_agent;
  select a.state into v_prev_state from hive.agents a where a.agent_key = new.previous_agent;
  if v_next_state is distinct from 'OPERATIVE' then raise exception 'ROTATION_NOT_CONSUMMATED:next=%', coalesce(v_next_state,'-'); end if;
  if v_prev_state = 'OPERATIVE' then raise exception 'ROTATION_NOT_CONSUMMATED:previous=%', v_prev_state; end if;

  return new;
end $fn$;
drop trigger if exists company_rotation_log_guard on hive.company_rotation_log;
create trigger company_rotation_log_guard
  before insert on hive.company_rotation_log
  for each row execute function hive.company_rotation_log_guard();

-- ── 4 · Privilegios: nada nuevo para la consola, nada para el worker ────────────────────────
revoke all on hive.console_operator from public;
revoke all on function hive.register_console_operator(uuid,text,text,boolean) from public;
revoke all on function hive.assert_operator(uuid,text,text) from public;
revoke all on function hive.company_identity_verdict(uuid) from public;
do $$
declare r text;
begin
  foreach r in array array['hive_worker','hive_reader','hive_console_ro','hive_console_submit','hive_console_writer'] loop
    if exists (select 1 from pg_roles where rolname = r) then
      execute format('revoke all on hive.console_operator from %I', r);
      execute format('revoke all on function hive.register_console_operator(uuid,text,text,boolean) from %I', r);
      execute format('revoke all on function hive.assert_operator(uuid,text,text) from %I', r);
      execute format('revoke all on function hive.company_identity_verdict(uuid) from %I', r);
      execute format('revoke insert, update, delete on hive.company_task_authorization, hive.company_task_evidence, hive.company_mission_decision, hive.company_rotation_log from %I', r);
    end if;
  end loop;
end $$;

-- ── 5 · Autoverificación ────────────────────────────────────────────────────────────────────
create or replace function hive.company_stage15_hardening_verify()
returns jsonb language sql stable security definer set search_path = '' as $fn$
 select jsonb_build_object(
  'version','company-stage15-hardening-v1',
  'ok', bool_and(ok),
  'checks', jsonb_agg(jsonb_build_object('check',check_name,'ok',ok,'detail',detail) order by check_name)
 ) from (
  select 'operator_table' as check_name, to_regclass('hive.console_operator') is not null as ok,
         'hive.console_operator' as detail
  union all select 'authorization_guard',
    exists(select 1 from pg_trigger where tgname='company_task_authorization_operator_guard' and not tgisinternal), 'approved_by = operador registrado'
  union all select 'evidence_operator_guard',
    exists(select 1 from pg_trigger where tgname='company_task_evidence_operator_guard' and not tgisinternal), 'recorded_by = operador registrado'
  union all select 'decision_guard',
    exists(select 1 from pg_trigger where tgname='company_mission_decision_operator_guard' and not tgisinternal), 'decided_by = SUPER_ADMIN registrado'
  union all select 'identity_verdict',
    to_regprocedure('hive.company_identity_verdict(uuid)') is not null, 'veredicto de identidad nativa'
  union all select 'evidence_identity_guard',
    exists(select 1 from pg_trigger where tgname='company_task_evidence_identity_guard' and not tgisinternal), 'VERIFIED sólo con identidad nativa'
  union all select 'rotation_guard',
    exists(select 1 from pg_trigger where tgname='company_rotation_log_guard' and not tgisinternal), 'sólo rotación efectiva'
  union all select 'execution_switch_still_off',
    not exists(select 1 from hive.settings where key='plan_execution_authorized' and value='true'::jsonb), 'plan_execution_authorized = false'
  union all select 'console_cannot_write_tables',
    not exists(select 1 from information_schema.role_table_grants g
                where g.grantee = 'hive_console_writer' and g.table_schema = 'hive'
                  and g.table_name in ('company_task_authorization','company_task_evidence','company_mission_decision','company_rotation_log')
                  and g.privilege_type in ('INSERT','UPDATE','DELETE')),
    'la consola escribe sólo por función'
 ) t
$fn$;
revoke all on function hive.company_stage15_hardening_verify() from public;
