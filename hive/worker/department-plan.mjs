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
 // Orden de presentación estable y en orden topológico: quien no depende de nadie primero,
 // Hugo (D1) siempre al final. Así la interfaz no sugiere un paralelismo que no existe y el
 // plan es idéntico byte a byte para la misma entrada.
 const ordered=[...tasks].sort((a,b)=>{
  const rank=task=>task.department_id===1?2:task.depends_on.length===0?0:1;
  return rank(a)-rank(b)||a.department_id-b.department_id;
 });
 return {...route,tasks:ordered,status:ordered.some(t=>!t.profile||!t.eligible_for_review)?'BLOCKED':route.status,execution_authorized:false};
}
export function assessDepartment(task,response){
 if(!task?.profile)return {functional_status:'NOT_EVALUATED',reason:'PROFILE_MISSING'};
 if(typeof response!=='string'||!response.trim())return {functional_status:'INCOMPLETE',reason:'EMPTY_RESPONSE'};
 return {functional_status:'REVIEW_REQUIRED',reason:'INDEPENDENT_EVIDENCE_REQUIRED',profile:task.profile};
}

/**
 * Orden topológico del plan. `null` si hay un ciclo: un plan con ciclo no es ejecutable y no
 * debe presentarse como si lo fuera. El consumidor decide; aquí no se lanza una excepción
 * para que un plan corrupto guardado en base no tumbe la consola.
 */
export function topologicalOrder(tasks){
 const pending=new Map((tasks||[]).map(task=>[task.task_key,new Set(task.depends_on||[])]));
 for(const [,deps] of pending)for(const dep of deps)if(!pending.has(dep))deps.delete(dep);
 const out=[];
 while(pending.size){
  const ready=[...pending].filter(([,deps])=>deps.size===0).map(([key])=>key).sort();
  if(!ready.length)return null;
  for(const key of ready){out.push(key);pending.delete(key)}
  for(const [,deps] of pending)for(const key of ready)deps.delete(key);
 }
 return out;
}

// La misión de supervisión de la empresa (D1_INITIAL → D9_QA → D14_AUDIT → D1_FINAL →
// SUPER_ADMIN) vive en `company-mission.mjs`, con la carta de los 13 departamentos en
// `company-charter.mjs`. La cadena anterior D1 → D9 → D14 se retiró de este módulo porque
// hacía que D1 consolidara resultados que todavía no existían: una sola fuente de verdad.
