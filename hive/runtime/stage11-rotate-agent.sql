-- UGO Hive · etapa 11 · rotación real del titular (función autoritativa).
--
-- Este archivo NO crea tablas ni datos: sólo vuelve a declarar, de forma idempotente, la función
-- que ya existe en Neon TEST desde la etapa 11 y que es la ÚNICA que puede escribir en
-- `hive.company_rotation_log`. Se extrajo de `stage11-company-test.sql` (que no se puede volver a
-- aplicar porque la migración 12 ya creó esas tablas) para que la rotación sea reproducible en
-- una base nueva, en las pruebas y en el servidor local, sin repetir migraciones históricas.
--
-- Garantías que conserva, sin cambios: sólo el dueño; estado seguro (interruptor apagado, parada
-- de emergencia apagada, techo de dos operativos, sin trabajos activos, sin autorización global
-- viva); dependencias verificadas; `hugo` protegido; techo de dos operativos; registro con historia.
-- El refuerzo de la etapa 15 (`stage15-operator-and-identity.sql`) añade un disparador que además
-- exige que la rotación sea EFECTIVA y de un agente de la cadena.

create or replace function hive.company_rotate_agent(p_rotation uuid,p_user uuid,p_request uuid,p_task text)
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
END;
$$;
revoke all on function hive.company_rotate_agent(uuid,uuid,uuid,text) from public,hive_worker,hive_console_submit,hive_reader,hive_console_ro;
