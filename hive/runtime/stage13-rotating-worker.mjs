// Stage13: only the Catalina TEST team worker follows the explicit operator rotation.
const slots=Object.freeze({'executive-orchestrator':1,'qa-director':9,'internal-auditor':14});
const phases=Object.freeze({
 D1_INITIAL:['executive-orchestrator',1,'Planifica alcance, prioridades, responsables, riesgos y criterios de cierre. No consolides resultados todavía inexistentes.'],
 D9_QA:['qa-director',9,'Revisa el plan anterior; entrega controles numerados, pruebas negativas y criterios de aceptación. No declares pruebas ejecutadas.'],
 D14_AUDIT:['internal-auditor',14,'Audita independientemente las evidencias de D1 y D9; identifica fuente, gravedad y escalamiento. No inventes evidencia.'],
 D1_FINAL:['executive-orchestrator',1,'Consolida las evidencias de D1, D9 y D14, identifica faltantes y recomienda al Super Admin. No autorices ni ejecutes cambios.']
});
export function bindRotatingWorker(config,client){
 if(config.workerId!=='hive-team-test'||config.testMode!==true||config.provider!=='harness-team'||config.agent!=='executive-orchestrator'||config.maxJobs!==1||config.maxIterations!==1||config.leaseSeconds!==300) throw Error('ROTATING_WORKER_SCOPE');
 const slot=client.json('select hive.company_worker_slot()::text');
 if(slot?.ok!==true||slot.operative_count!==2||slot.hugo_preserved!==true||!Object.hasOwn(slots,slot.agent_key)||slots[slot.agent_key]!==slot.department_id)throw Error('ROTATING_CENSUS_INVALID');
 config.agent=slot.agent_key;
 return slot.agent_key;
}
export function companyTaskInstruction(row,job){
 const isCompany=row?.plan_version==='company-mission-v1'||job?.payload?.plan_version==='company-mission-v1';
 if(!isCompany)return null;
 const phase=phases[row?.task_key];
 if(row?.company_guard!==true||row.plan_version!=='company-mission-v1'||!phase||row.agent_key!==phase[0]||row.department_id!==phase[1]||job?.agent_key!==phase[0]||job?.department_id!==phase[1]||job?.payload?.plan_task!==row.task_key)throw Error('COMPANY_PHASE_MISMATCH');
 return {task_key:row.task_key,instruction:phase[2]};
}
