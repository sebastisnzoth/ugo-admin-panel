import { planDepartments } from './department-router.mjs';
// Planning never creates executable jobs. Explicit approval gates are external.
export function buildPlan(prompt,catalog,knowledge){
 const route=planDepartments(prompt,catalog);
 const tasks=route.tasks.map(t=>{
  const profile=knowledge.find(k=>Number(k.department_id)===t.department_id&&k.kind==='PROFILE');
  return {...t,task_key:'D'+t.department_id,depends_on:[],supervisor:'executive-orchestrator',profile:profile?{key:profile.knowledge_key,revision:profile.revision}:null,status:'PLANNED',functional_status:'NOT_EVALUATED',execution_authorized:false};
 });
 const byId=new Map(tasks.map(t=>[t.department_id,t]));
 // Only dependencies between selected departments; acyclic by construction.
 if(byId.has(9))byId.get(9).depends_on=tasks.filter(t=>![9,14,1].includes(t.department_id)).map(t=>t.task_key);
 if(byId.has(14))byId.get(14).depends_on=tasks.filter(t=>![14,1].includes(t.department_id)).map(t=>t.task_key);
 if(byId.has(1))byId.get(1).depends_on=tasks.filter(t=>t.department_id!==1).map(t=>t.task_key);
 return {...route,tasks,status:tasks.some(t=>!t.profile||!t.eligible_for_review)?'BLOCKED':route.status,execution_authorized:false};
}
export function assessDepartment(task,response){
 if(!task?.profile)return {functional_status:'NOT_EVALUATED',reason:'PROFILE_MISSING'};
 if(typeof response!=='string'||!response.trim())return {functional_status:'INCOMPLETE',reason:'EMPTY_RESPONSE'};
 return {functional_status:'REVIEW_REQUIRED',reason:'INDEPENDENT_EVIDENCE_REQUIRED',profile:task.profile};
}
