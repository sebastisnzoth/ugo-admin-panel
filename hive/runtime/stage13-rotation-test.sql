-- Stage13 TEST only: bind the team worker to the existing operative slot.
-- No activation, dispatch, quota changes, or inferred identity.
CREATE FUNCTION hive.company_worker_slot()
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path TO '' AS $$
 WITH active AS (SELECT agent_key,department_id FROM hive.agents WHERE state='OPERATIVE'),
 chosen AS (SELECT * FROM active WHERE agent_key<>'hugo')
 SELECT CASE WHEN (SELECT value FROM hive.settings WHERE key='max_operative_agents')='2'::jsonb
 AND (SELECT count(*) FROM active)=2 AND (SELECT count(*) FROM active WHERE agent_key='hugo')=1
 AND (SELECT count(*) FROM chosen WHERE (agent_key,department_id) IN
 (('executive-orchestrator',1),('qa-director',9),('internal-auditor',14)))=1
 THEN jsonb_build_object('ok',true,'agent_key',(SELECT agent_key FROM chosen),
 'department_id',(SELECT department_id FROM chosen),'operative_count',2,'hugo_preserved',true)
 ELSE jsonb_build_object('ok',false,'code','ROTATING_CENSUS_INVALID') END
$$;
CREATE FUNCTION hive.company_reserve_rotating_slot(p_worker text,p_lease integer,p_agent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO '' AS $$
DECLARE s jsonb; r jsonb; j hive.jobs%rowtype; ctx jsonb; is_company boolean;
BEGIN
 IF p_worker IS DISTINCT FROM 'hive-team-test' OR p_lease IS DISTINCT FROM 300
 OR p_agent IS NULL THEN RAISE EXCEPTION 'ROTATING_WORKER_SCOPE'; END IF;
 IF NOT pg_try_advisory_xact_lock(hashtext('ugo_hive_activate_agent'))
 OR NOT pg_try_advisory_xact_lock(hashtext('ugo_hive_reserve_job'))
 THEN RETURN jsonb_build_object('leased',false,'code','ROTATION_BUSY'); END IF;
 BEGIN
 LOCK TABLE hive.agents,hive.jobs,hive.settings,hive.plan_authorization IN SHARE ROW EXCLUSIVE MODE NOWAIT;
 EXCEPTION WHEN lock_not_available THEN RETURN jsonb_build_object('leased',false,'code','ROTATION_BUSY'); END;
 s:=hive.company_worker_slot();
 IF s->>'ok' IS DISTINCT FROM 'true' OR s->>'agent_key' IS DISTINCT FROM p_agent THEN
 RETURN jsonb_build_object('leased',false,'code','ROTATING_SLOT_CHANGED'); END IF;
 IF NOT EXISTS(SELECT 1 FROM hive.settings WHERE key='emergency_stop' AND value='false'::jsonb)
 THEN RETURN jsonb_build_object('leased',false,'code','EMERGENCY_STOP'); END IF;
 -- The existing reservation, fencing and concurrency contract remains authoritative.
 -- Any refusal after reservation rolls back the reservation and its event together.
 BEGIN
 r:=hive.reserve_job(p_worker,p_lease,p_agent);
 IF r->>'leased' IS DISTINCT FROM 'true' THEN RETURN r; END IF;
 SELECT * INTO STRICT j FROM hive.jobs WHERE id=(r#>>'{job,id}')::uuid;
 IF j.agent_key IS DISTINCT FROM p_agent OR j.department_id::text IS DISTINCT FROM s->>'department_id' THEN
 RAISE EXCEPTION USING ERRCODE='P1301',MESSAGE='ROTATING_SLOT_MISMATCH'; END IF;
 is_company:=coalesce(j.payload->>'plan_version'='company-mission-v1',false)
 OR EXISTS(SELECT 1 FROM hive.company_missions m WHERE m.request_id::text=j.payload->>'request_id'
 AND m.requested_by::text=j.payload->>'requested_by');
 IF NOT is_company THEN
 -- Preserve the existing executive-only path. QA/audit are restricted to company missions.
 IF p_agent<>'executive-orchestrator' THEN RAISE EXCEPTION USING ERRCODE='P1301',MESSAGE='COMPANY_JOB_REQUIRED'; END IF;
 RETURN r;
 END IF;
 ctx:=hive.worker_plan_context(j.id,p_worker,j.lease_token);
 IF ctx IS NULL OR ctx->>'company_guard' IS DISTINCT FROM 'true'
 OR ctx->>'plan_version' IS DISTINCT FROM 'company-mission-v1'
 OR j.max_attempts<>1 OR j.attempts<>1
 OR (p_agent,ctx->>'task_key') NOT IN (('executive-orchestrator','D1_INITIAL'),('qa-director','D9_QA'),('internal-auditor','D14_AUDIT'),('executive-orchestrator','D1_FINAL'))
 THEN RAISE EXCEPTION USING ERRCODE='P1301',MESSAGE='COMPANY_CONTEXT_REFUSED'; END IF;
 IF EXISTS(SELECT 1 FROM hive.company_findings f WHERE f.request_id::text=ctx->>'request_id'
 AND f.requested_by::text=j.payload->>'requested_by' AND f.status='OPEN' AND f.severity IN ('HIGH','BLOCKER'))
 OR EXISTS(SELECT 1 FROM jsonb_array_elements_text(ctx->'depends_on') d(key)
 WHERE NOT EXISTS(SELECT 1 FROM hive.jobs prev WHERE prev.idempotency_key='plan:'||(ctx->>'request_id')||':'||d.key
 AND prev.payload->>'requested_by'=j.payload->>'requested_by' AND prev.state='SUCCEEDED'
 AND prev.result#>>'{delegation,delegation_verified}'='true'
 AND prev.result#>>'{delegation,verification_status}'='VERIFIED'))
 THEN RAISE EXCEPTION USING ERRCODE='P1301',MESSAGE='COMPANY_DEPENDENCY_REFUSED'; END IF;
 RETURN r;
 EXCEPTION WHEN SQLSTATE 'P1301' THEN RETURN jsonb_build_object('leased',false,'code',SQLERRM); END;
END $$;
REVOKE ALL ON FUNCTION hive.company_worker_slot(),hive.company_reserve_rotating_slot(text,integer,text) FROM PUBLIC,hive_reader,hive_console_ro,hive_console_submit;
GRANT EXECUTE ON FUNCTION hive.company_worker_slot(),hive.company_reserve_rotating_slot(text,integer,text) TO hive_worker;
