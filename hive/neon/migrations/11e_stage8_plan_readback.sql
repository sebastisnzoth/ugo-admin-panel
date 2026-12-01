-- Read-only, owner-scoped reconciliation of persisted plan states. No dispatch authorization.
CREATE OR REPLACE FUNCTION hive.console_list_plans(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $fn$
SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY created_at DESC),'[]'::jsonb)
FROM (
 SELECT p.request_id,p.prompt,p.plan,p.created_at,
 (SELECT jsonb_build_object('mode',a.mode,'approved_by',a.approved_by,'created_at',a.created_at,'revoked_at',a.revoked_at) FROM hive.plan_authorization a WHERE a.requested_by=p.requested_by AND a.request_id=p.request_id) authorization,
 (SELECT coalesce(jsonb_agg(jsonb_build_object('task_key',t.value->>'task_key','state',CASE j.state WHEN 'SUCCEEDED' THEN 'COMPLETED' WHEN 'FAILED' THEN 'FAILED' WHEN 'CANCELLED' THEN 'CANCELLED' WHEN 'LEASED' THEN 'RUNNING' WHEN 'QUEUED' THEN 'DISPATCHED' ELSE 'NOT_EXECUTED' END,'job_id',j.id) ORDER BY t.ord),'[]'::jsonb)
 FROM jsonb_array_elements(p.plan->'tasks') WITH ORDINALITY t(value,ord)
 LEFT JOIN hive.jobs j ON j.idempotency_key='plan:'||p.request_id::text||':'||(t.value->>'task_key')
 AND j.payload->>'source'='plan' AND j.payload->>'requested_by'=p.requested_by::text AND j.payload->>'request_id'=p.request_id::text AND j.payload->>'plan_task'=t.value->>'task_key'
 AND j.agent_key=t.value->>'agent_key' AND j.department_id::text=t.value->>'department_id') readiness
 FROM hive.department_plans p WHERE p.requested_by=p_user ORDER BY p.created_at DESC LIMIT 20
) s
$fn$;
REVOKE ALL ON FUNCTION hive.console_list_plans(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION hive.console_list_plans(uuid) TO hive_console_ro;
