-- UGO Hive · etapa 8 · contexto de delegación para el worker.
--
-- El worker reserva un trabajo y necesita saber QUÉ delegar: la orden original, la tarea, el
-- perfil vigente del departamento y los resultados de sus dependencias. Hasta ahora no podía:
-- `hive.department_plans` y `hive.job_quality_review` no están concedidas al rol de ejecución
-- (y no deben estarlo: son tablas de la consola y de auditoría).
--
-- La alternativa sería ampliar GRANT SELECT al worker sobre esas tablas. Se prefiere esta
-- función: devuelve EXACTAMENTE lo necesario, ya recortado, y no abre ninguna tabla.
--   · sólo lectura (STABLE, sin INSERT/UPDATE/DELETE, sin DDL);
--   · `security definer` con `search_path` vacío, como el resto del paquete;
--   · sin EXECUTE para PUBLIC; sólo `hive_worker`;
--   · si el plan o la tarea no existen devuelve NULL: el worker debe negarse a ejecutar, no
--     improvisar un contexto.

create or replace function hive.worker_plan_context(p_request uuid, p_task text)
returns jsonb language sql stable security definer set search_path = '' as $$
  with plan_row as (
    select p.request_id, p.prompt, p.plan
      from hive.department_plans p
     where p.request_id = p_request
     order by p.created_at desc
     limit 1
  ), task_row as (
    select t.value as task
      from plan_row, jsonb_array_elements(plan_row.plan -> 'tasks') t
     where t.value ->> 'task_key' = p_task
     limit 1
  ), profile_row as (
    select k.knowledge_key, k.revision
      from hive.knowledge_revision k, task_row
     where k.department_id = (task_row.task ->> 'department_id')::int
       and k.kind = 'PROFILE'
     order by k.revision desc
     limit 1
  )
  select case when not exists (select 1 from plan_row) or not exists (select 1 from task_row)
    then null
    else jsonb_build_object(
      'version', 'stage8-delegation-v1',
      'request_id', (select request_id from plan_row),
      'order_text', left((select prompt from plan_row), 2000),
      'task_key', p_task,
      'department_id', (select (task ->> 'department_id')::int from task_row),
      'agent_key', (select task ->> 'agent_key' from task_row),
      'depends_on', coalesce((select task -> 'depends_on' from task_row), '[]'::jsonb),
      'profile', (select jsonb_build_object('key', knowledge_key, 'revision', revision) from profile_row),
      -- Resultados de las dependencias: sólo los trabajos que TERMINARON BIEN, y con el
      -- veredicto de calidad persistido si existe. Nunca se deduce del texto.
      'dependencies', coalesce((
        select jsonb_agg(jsonb_build_object(
                 'task_key', d.key,
                 'job_id', j.id,
                 'state', j.state,
                 'functional_status', coalesce(q.functional_status, 'NOT_EVALUATED'),
                 'text', left(coalesce(j.result ->> 'text', ''), 4000))
               order by d.ord)
          from jsonb_array_elements_text(coalesce((select task -> 'depends_on' from task_row), '[]'::jsonb))
               with ordinality as d(key, ord)
          left join hive.jobs j
                 on j.idempotency_key = 'plan:' || p_request::text || ':' || d.key
                and j.state = 'SUCCEEDED'
          left join lateral (
                 select r.evaluation ->> 'functional_status' as functional_status
                   from hive.job_quality_review r
                  where r.job_id = j.id
                  order by r.reviewed_at desc
                  limit 1) q on true), '[]'::jsonb)
    )
  end;
$$;

revoke all on function hive.worker_plan_context(uuid, text) from public;
grant execute on function hive.worker_plan_context(uuid, text) to hive_worker;

-- La función es de sólo lectura: se comprueba en el mismo paquete que no quedó ninguna
-- concesión de escritura colateral sobre las tablas que consulta.
do $$
declare v_bad text;
begin
  select string_agg(distinct c.relname, ', ') into v_bad
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'hive'
     and c.relname in ('department_plans', 'job_quality_review')
     and has_table_privilege('hive_worker', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE');
  if v_bad is not null then
    raise exception 'VERIFY_FAILED: hive_worker tendría escritura sobre %', v_bad;
  end if;
  if has_table_privilege('hive_worker', 'hive.department_plans', 'SELECT') then
    raise exception 'VERIFY_FAILED: hive_worker no necesita SELECT directo sobre department_plans (usar worker_plan_context)';
  end if;
end $$;
