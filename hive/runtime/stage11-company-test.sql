-- Stage 11, Neon TEST. Installation does not dispatch or rotate agents.
CREATE TABLE hive.company_missions (
 requested_by uuid NOT NULL, request_id uuid NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(requested_by,request_id),
 FOREIGN KEY(requested_by,request_id) REFERENCES hive.department_plans(requested_by,request_id)
);
CREATE TABLE hive.company_rotation_log (
 rotation_id uuid PRIMARY KEY, requested_by uuid NOT NULL, request_id uuid NOT NULL,
 task_key text NOT NULL CHECK(task_key IN ('D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL')),
 previous_agent text NOT NULL, next_agent text NOT NULL,
 operator_role text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
 FOREIGN KEY(requested_by,request_id) REFERENCES hive.company_missions(requested_by,request_id)
);
CREATE VIEW hive.company_mission_readback AS
SELECT m.requested_by,m.request_id,m.created_at,p.plan,
 coalesce(a.mode,'PENDING') AS execution_authorization,
 'PENDING'::text AS final_human_decision,
 coalesce((SELECT jsonb_agg(jsonb_build_object('task_key',t->>'task_key','job_id',j.id,'state',coalesce(j.state,'NOT_DISPATCHED'),'finished_at',j.finished_at,'last_error',j.last_error,'result',j.result) ORDER BY ord)
 FROM jsonb_array_elements(p.plan->'tasks') WITH ORDINALITY AS x(t,ord)
 LEFT JOIN hive.jobs j ON j.idempotency_key='plan:'||m.request_id::text||':'||(t->>'task_key')
 AND j.payload->>'requested_by'=m.requested_by::text AND j.payload->>'request_id'=m.request_id::text
 WHERE t->>'kind'='AGENT_TASK'),'[]'::jsonb) AS tasks
FROM hive.company_missions m JOIN hive.department_plans p USING(requested_by,request_id)
LEFT JOIN hive.plan_authorization a USING(requested_by,request_id);
CREATE FUNCTION hive.company_register_mission(p_user uuid,p_request uuid,p_prompt text,p_plan jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE v_saved jsonb; v_task jsonb; v_key text; v_agent text; v_dept integer; v_profile text; v_deps jsonb; i integer;
BEGIN
 IF current_user <> 'hive_owner' THEN RAISE EXCEPTION 'OWNER_ONLY'; END IF;
 IF p_plan->>'version' IS DISTINCT FROM 'company-mission-v1' OR p_plan->>'request_id' IS DISTINCT FROM p_request::text
 OR p_plan->>'mode' IS DISTINCT FROM 'PLAN_ONLY' OR p_plan->'execution_authorized' IS DISTINCT FROM 'false'::jsonb
 OR p_plan->'requires_gate' IS DISTINCT FROM 'true'::jsonb OR p_plan->'prepared_only' IS DISTINCT FROM 'true'::jsonb
 OR p_plan->'inference' IS DISTINCT FROM '0'::jsonb OR p_plan->'jobs_enqueued' IS DISTINCT FROM '0'::jsonb
 OR p_plan#>>'{authorization,mode}' IS DISTINCT FROM 'PENDING'
 OR p_plan#>>'{authorization,required_role}' IS DISTINCT FROM 'SUPER_ADMIN'
 OR p_plan#>>'{authorization,decided_by}' IS NOT NULL OR p_plan#>>'{authorization,decided_at}' IS NOT NULL
 OR jsonb_typeof(p_plan->'tasks') IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'INVALID_COMPANY_PLAN'; END IF;
 IF jsonb_array_length(p_plan->'tasks')<>5 THEN RAISE EXCEPTION 'INVALID_TASK_COUNT'; END IF;
 FOR i IN 0..4 LOOP
 v_task:=p_plan->'tasks'->i;
 v_key:=(ARRAY['D1_INITIAL','D9_QA','D14_AUDIT','D1_FINAL','SUPER_ADMIN'])[i+1];
 v_agent:=(ARRAY['executive-orchestrator','qa-director','internal-auditor','executive-orchestrator',NULL])[i+1];
 v_dept:=(ARRAY[1,9,14,1,NULL])[i+1];
 v_profile:=(ARRAY['department-executive','department-qa','department-audit','department-executive',NULL])[i+1];
 v_deps:=(ARRAY['[]','["D1_INITIAL"]','["D1_INITIAL","D9_QA"]','["D1_INITIAL","D9_QA","D14_AUDIT"]','["D1_FINAL"]'])[i+1]::jsonb;
 IF v_task->>'task_key' IS DISTINCT FROM v_key OR v_task->>'agent_key' IS DISTINCT FROM v_agent
 OR v_task->>'department_id' IS DISTINCT FROM v_dept::text
 OR v_task->'execution_authorized' IS DISTINCT FROM 'false'::jsonb
 OR v_task->>'status' IS DISTINCT FROM 'PLANNED'
 OR v_task->>'evidence_ref' IS DISTINCT FROM 'ev:'||p_request::text||':'||v_key
 OR v_task->>'task_id' IS NULL OR v_task->>'task_id' !~ '^task-[0-9a-f]{24}$'
 OR v_task->'depends_on' IS DISTINCT FROM v_deps
 OR v_task->>'kind' IS DISTINCT FROM (CASE WHEN i=4 THEN 'HUMAN_GATE' ELSE 'AGENT_TASK' END)
 OR v_task->>'approved_by' IS NOT NULL OR v_task->'max_attempts' IS DISTINCT FROM '1'::jsonb OR v_task->'attempts' IS DISTINCT FROM '0'::jsonb THEN RAISE EXCEPTION 'INVALID_TASK:%',v_key; END IF;
 IF i<4 AND (v_task#>>'{profile,key}' IS DISTINCT FROM v_profile OR NOT EXISTS(
 SELECT 1 FROM hive.knowledge_revision k WHERE k.department_id=v_dept AND k.kind='PROFILE' AND k.knowledge_key=v_profile AND k.revision::text=v_task#>>'{profile,revision}'
 ) OR NOT EXISTS(SELECT 1 FROM hive.agents a WHERE a.agent_key=v_agent AND a.department_id=v_dept AND a.state<>'DISABLED')) THEN RAISE EXCEPTION 'PROFILE_OR_AGENT_MISSING:%',v_key; END IF;
 IF i=4 AND (v_task->>'supervisor' IS NOT NULL OR v_task->>'profile' IS NOT NULL) THEN RAISE EXCEPTION 'INVALID_HUMAN_GATE'; END IF;
 END LOOP;
 IF (SELECT count(DISTINCT t->>'task_id') FROM jsonb_array_elements(p_plan->'tasks') t)<>5 THEN RAISE EXCEPTION 'DUPLICATE_TASK_ID'; END IF;
 v_saved:=hive.console_save_plan(p_user,p_request,p_prompt,p_plan);
 IF v_saved->'plan' IS DISTINCT FROM p_plan THEN RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT'; END IF;
 INSERT INTO hive.company_missions(requested_by,request_id) VALUES(p_user,p_request) ON CONFLICT DO NOTHING;
 RETURN jsonb_build_object('request_id',p_request,'persisted',true,'execution_authorized',false);
END $$;
CREATE FUNCTION hive.company_rotate_agent(p_rotation uuid,p_user uuid,p_request uuid,p_task text)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path TO '' AS $$
DECLARE v_next text; v_prev text; v_plan jsonb; v_existing hive.company_rotation_log%rowtype;
BEGIN
 IF current_user<>'hive_owner' THEN RAISE EXCEPTION 'OWNER_ONLY'; END IF;
 IF p_rotation IS NULL OR p_user IS NULL OR p_request IS NULL OR p_task IS NULL THEN RAISE EXCEPTION 'INVALID_ROTATION'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('ugo_hive_activate_agent'));
 PERFORM pg_advisory_xact_lock(hashtext('ugo_hive_reserve_job'));
 LOCK TABLE hive.agents,hive.jobs,hive.settings,hive.plan_authorization IN SHARE ROW EXCLUSIVE MODE;
 SELECT * INTO v_existing FROM hive.company_rotation_log WHERE rotation_id=p_rotation;
 IF FOUND THEN
 IF v_existing.requested_by<>p_user OR v_existing.request_id<>p_request OR v_existing.task_key<>p_task THEN RAISE EXCEPTION 'ROTATION_ID_CONFLICT'; END IF;
 RETURN jsonb_build_object('deduplicated',true,'next_agent',v_existing.next_agent);
 END IF;
 IF NOT EXISTS(SELECT 1 FROM hive.settings WHERE key='plan_execution_authorized' AND value='false'::jsonb)
 OR NOT EXISTS(SELECT 1 FROM hive.settings WHERE key='emergency_stop' AND value='false'::jsonb)
 OR NOT EXISTS(SELECT 1 FROM hive.settings WHERE key='max_operative_agents' AND value='2'::jsonb)
 OR EXISTS(SELECT 1 FROM hive.jobs WHERE state IN ('QUEUED','LEASED'))
 OR EXISTS(SELECT 1 FROM hive.plan_authorization WHERE mode='EXECUTE_APPROVED')
 THEN RAISE EXCEPTION 'ROTATION_UNSAFE_STATE'; END IF;
 SELECT p.plan INTO v_plan FROM hive.company_missions m JOIN hive.department_plans p USING(requested_by,request_id)
 WHERE m.requested_by=p_user AND m.request_id=p_request;
 IF v_plan IS NULL THEN RAISE EXCEPTION 'MISSION_NOT_FOUND'; END IF;
 SELECT t->>'agent_key' INTO v_next FROM jsonb_array_elements(v_plan->'tasks') t WHERE t->>'task_key'=p_task AND t->>'kind'='AGENT_TASK';
 IF v_next IS NULL OR v_next NOT IN ('executive-orchestrator','qa-director','internal-auditor') THEN RAISE EXCEPTION 'INVALID_TARGET'; END IF;
 IF EXISTS(SELECT 1 FROM hive.jobs WHERE idempotency_key='plan:'||p_request::text||':'||p_task) THEN RAISE EXCEPTION 'TASK_ALREADY_DISPATCHED'; END IF;
 IF EXISTS(SELECT 1 FROM jsonb_array_elements(v_plan->'tasks') t CROSS JOIN LATERAL jsonb_array_elements_text(t->'depends_on') d(key)
 WHERE t->>'task_key'=p_task AND NOT EXISTS(SELECT 1 FROM hive.jobs j WHERE j.idempotency_key='plan:'||p_request::text||':'||d.key AND j.payload->>'requested_by'=p_user::text AND j.state='SUCCEEDED' AND j.result#>>'{delegation,verification_status}'='VERIFIED' AND j.result#>>'{delegation,delegation_verified}'='true'))
 THEN RAISE EXCEPTION 'DEPENDENCY_NOT_VERIFIED'; END IF;
 IF (SELECT count(*) FROM hive.agents WHERE state='OPERATIVE')<>2 OR NOT EXISTS(SELECT 1 FROM hive.agents WHERE agent_key='hugo' AND state='OPERATIVE') THEN RAISE EXCEPTION 'OPERATIVE_CENSUS_MISMATCH'; END IF;
 SELECT agent_key INTO STRICT v_prev FROM hive.agents WHERE state='OPERATIVE' AND agent_key<>'hugo';
 IF v_prev NOT IN ('executive-orchestrator','qa-director','internal-auditor') THEN RAISE EXCEPTION 'PROTECTED_AGENT'; END IF;
 IF v_prev<>v_next THEN
 IF (SELECT count(*) FROM hive.agents WHERE agent_key=v_next AND state='REGISTERED')<>1 THEN RAISE EXCEPTION 'TARGET_NOT_REGISTERED'; END IF;
 UPDATE hive.agents SET state='REGISTERED',updated_at=now() WHERE agent_key=v_prev;
 UPDATE hive.agents SET state='OPERATIVE',updated_at=now() WHERE agent_key=v_next;
 END IF;
 IF (SELECT count(*) FROM hive.agents WHERE state='OPERATIVE')<>2 THEN RAISE EXCEPTION 'OPERATIVE_LIMIT'; END IF;
 INSERT INTO hive.company_rotation_log(rotation_id,requested_by,request_id,task_key,previous_agent,next_agent,operator_role) VALUES(p_rotation,p_user,p_request,p_task,v_prev,v_next,current_user);
 RETURN jsonb_build_object('deduplicated',false,'previous_agent',v_prev,'next_agent',v_next,'operative_count',2,'execution_authorized',false);
END $$;
REVOKE ALL ON hive.company_missions,hive.company_rotation_log,hive.company_mission_readback FROM PUBLIC,hive_worker,hive_console_submit;
REVOKE ALL ON FUNCTION hive.company_register_mission(uuid,uuid,text,jsonb),hive.company_rotate_agent(uuid,uuid,uuid,text) FROM PUBLIC,hive_worker,hive_console_submit;
