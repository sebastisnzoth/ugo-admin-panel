CREATE TABLE IF NOT EXISTS hive.department_plans (requested_by uuid NOT NULL, request_id uuid NOT NULL, prompt text NOT NULL CHECK(length(prompt) BETWEEN 1 AND 2000), plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object' AND plan->>'mode'='PLAN_ONLY' AND plan->'execution_authorized'='false'::jsonb AND plan->'requires_gate'='true'::jsonb), created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(requested_by,request_id));

REVOKE ALL ON hive.department_plans FROM PUBLIC;

CREATE OR REPLACE FUNCTION hive.console_save_plan(p_user uuid,p_request uuid,p_prompt text,p_plan jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $fn$ DECLARE r hive.department_plans%rowtype; BEGIN IF p_user IS NULL OR p_request IS NULL OR length(btrim(coalesce(p_prompt,''))) NOT BETWEEN 1 AND 2000 OR p_plan IS NULL OR octet_length(p_plan::text)>24000 OR p_plan->>'mode' IS DISTINCT FROM 'PLAN_ONLY' OR p_plan->'execution_authorized' IS DISTINCT FROM 'false'::jsonb OR p_plan->'requires_gate' IS DISTINCT FROM 'true'::jsonb OR jsonb_typeof(p_plan->'tasks') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_PLAN'; END IF; IF jsonb_array_length(p_plan->'tasks')>13 OR EXISTS(SELECT 1 FROM jsonb_array_elements(p_plan->'tasks') t WHERE t->'execution_authorized' IS DISTINCT FROM 'false'::jsonb OR t->>'status' IS DISTINCT FROM 'PLANNED') THEN RAISE EXCEPTION 'INVALID_PLAN'; END IF; INSERT INTO hive.department_plans(requested_by,request_id,prompt,plan) VALUES(p_user,p_request,p_prompt,p_plan) ON CONFLICT DO NOTHING; SELECT * INTO STRICT r FROM hive.department_plans WHERE requested_by=p_user AND request_id=p_request; IF r.prompt<>p_prompt THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF; RETURN jsonb_build_object('request_id',r.request_id,'prompt',r.prompt,'plan',r.plan,'created_at',r.created_at); END $fn$;

CREATE OR REPLACE FUNCTION hive.console_list_plans(p_user uuid) RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO '' AS $fn$ SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY created_at DESC),'[]'::jsonb) FROM (SELECT request_id,prompt,plan,created_at FROM hive.department_plans WHERE requested_by=p_user ORDER BY created_at DESC LIMIT 20) s $fn$;

REVOKE ALL ON FUNCTION hive.console_save_plan(uuid,uuid,text,jsonb),hive.console_list_plans(uuid) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION hive.console_save_plan(uuid,uuid,text,jsonb) TO hive_console_submit;

GRANT EXECUTE ON FUNCTION hive.console_list_plans(uuid) TO hive_console_ro;
