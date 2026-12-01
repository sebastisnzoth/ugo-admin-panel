-- TEST: corrige el predicado del estado del plan en el contexto ligado al lease.
--
-- 11c quedó aplicada en Neon TEST con una comparación sensible a NULL:
--
--   ... AND p.plan->>'status'<>'BLOCKED'
--
-- El planificador de la consola siempre escribe `status`, así que para ese camino la
-- comparación funcionaba. Pero `console_save_plan` acepta cualquier plan jsonb y hay filas
-- guardadas por scripts, pruebas y versiones anteriores que no traen la clave. Con la clave
-- ausente, `p.plan->>'status'` es NULL, `NULL <> 'BLOCKED'` es NULL y la fila desaparece del
-- WHERE: la función devolvía NULL y el worker se negaba a delegar (DELEGATION_REFUSED) sobre un
-- plan perfectamente válido.
--
-- Se corrige con `coalesce(..., '')`: "sin estado" significa "no bloqueado", que es lo que
-- corresponde, y el plan que sí declara BLOCKED sigue bloqueado. Misma firma, mismos permisos,
-- misma semántica de lease; sólo cambia el predicado. No se edita 11c: ya está aplicada y el
-- histórico de migraciones no se reescribe.
-- Plan dispatch stays disabled: this only fixes what a LEASED job may read.
CREATE OR REPLACE FUNCTION hive.worker_plan_context(p_job uuid, p_worker text, p_token bigint)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $fn$
 WITH leased AS (
  SELECT j.* FROM hive.jobs j
  JOIN hive.agents a ON a.agent_key=j.agent_key AND a.department_id=j.department_id AND a.state='OPERATIVE'
  WHERE j.id=p_job AND j.state='LEASED' AND j.lease_owner=p_worker AND j.lease_token=p_token
    AND j.lease_expires_at>now() AND j.payload->>'source'='plan'
    AND EXISTS(SELECT 1 FROM hive.settings WHERE key='plan_execution_authorized' AND value='true'::jsonb)
    AND EXISTS(SELECT 1 FROM hive.settings WHERE key='emergency_stop' AND value='false'::jsonb)
 ), scoped AS (
  SELECT j.id AS job_id,j.agent_key,j.department_id,p.requested_by,p.request_id,p.prompt,t.value AS task
  FROM leased j JOIN hive.department_plans p ON p.request_id::text=j.payload->>'request_id' AND p.requested_by::text=j.payload->>'requested_by'
  JOIN hive.plan_authorization au ON au.requested_by=p.requested_by AND au.request_id=p.request_id AND au.mode='EXECUTE_APPROVED'
  CROSS JOIN LATERAL jsonb_array_elements(p.plan->'tasks') t
  WHERE p.plan->>'mode'='PLAN_ONLY' AND p.plan->'execution_authorized'='false'::jsonb
    AND coalesce(p.plan->>'status','')<>'BLOCKED'
    AND t.value->>'task_key'=j.payload->>'plan_task' AND t.value->>'agent_key'=j.agent_key
    AND t.value->>'department_id'=j.department_id::text
    AND j.idempotency_key='plan:'||p.request_id::text||':'||(t.value->>'task_key')
    AND t.value->'profile'=j.payload->'profile'
 ), context AS (
  SELECT s.*,k.knowledge_key,k.revision,k.body,k.verification
  FROM scoped s JOIN hive.knowledge_revision k ON k.department_id=s.department_id AND k.kind='PROFILE'
   AND k.knowledge_key=s.task#>>'{profile,key}' AND k.revision::text=s.task#>>'{profile,revision}'
  WHERE NOT EXISTS (
   SELECT 1 FROM jsonb_array_elements_text(coalesce(s.task->'depends_on','[]'::jsonb)) d(key)
   WHERE NOT EXISTS (SELECT 1 FROM hive.jobs j WHERE j.idempotency_key='plan:'||s.request_id::text||':'||d.key
       AND j.payload->>'requested_by'=s.requested_by::text AND j.payload->>'request_id'=s.request_id::text AND j.state='SUCCEEDED')
  )
 )
 SELECT jsonb_build_object('version','stage8-delegation-v2','job_id',c.job_id,'request_id',c.request_id,
  'order_text',c.prompt,'task_key',c.task->>'task_key','department_id',c.department_id,'agent_key',c.agent_key,
  'depends_on',coalesce(c.task->'depends_on','[]'::jsonb),
  'profile',jsonb_build_object('key',c.knowledge_key,'revision',c.revision,'body',c.body,'verification',c.verification),
  'dependencies',coalesce((
   SELECT jsonb_agg(jsonb_build_object('task_key',d.key,'job_id',j.id,'state',j.state,
    'functional_status',coalesce(q.functional_status,'NOT_EVALUATED'),'text',left(coalesce(j.result->>'text',''),4000)) ORDER BY d.ord)
   FROM jsonb_array_elements_text(coalesce(c.task->'depends_on','[]'::jsonb)) WITH ORDINALITY d(key,ord)
   JOIN hive.jobs j ON j.idempotency_key='plan:'||c.request_id::text||':'||d.key
     AND j.payload->>'requested_by'=c.requested_by::text AND j.payload->>'request_id'=c.request_id::text AND j.state='SUCCEEDED'
   LEFT JOIN LATERAL (SELECT r.evaluation->>'functional_status' AS functional_status FROM hive.job_quality_review r
     WHERE r.job_id=j.id AND r.source_hash=md5(j.result::text) ORDER BY r.reviewed_at DESC,r.evaluator_version DESC LIMIT 1) q ON true
  ),'[]'::jsonb))
 FROM context c
 $fn$;

REVOKE ALL ON FUNCTION hive.worker_plan_context(uuid,text,bigint) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION hive.worker_plan_context(uuid,text,bigint) TO hive_worker;

DO $fn$ BEGIN
 IF to_regprocedure('hive.worker_plan_context(uuid,text)') IS NOT NULL THEN
   EXECUTE 'REVOKE ALL ON FUNCTION hive.worker_plan_context(uuid,text) FROM PUBLIC, hive_worker';
 END IF;
 IF has_table_privilege('hive_worker','hive.department_plans','SELECT') OR has_table_privilege('hive_worker','hive.department_plans','INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('hive_worker','hive.job_quality_review','INSERT,UPDATE,DELETE,TRUNCATE') OR has_table_privilege('hive_worker','hive.plan_authorization','INSERT,UPDATE,DELETE,TRUNCATE') THEN
  RAISE EXCEPTION 'VERIFY_FAILED: excessive worker privileges';
 END IF;
 END $fn$;
