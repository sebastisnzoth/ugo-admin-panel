// Stage 8 planning only. This module grants no execution or activation authority.
const profiles = [[1,"executive-orchestrator","dirección ejecutiva|direccion ejecutiva|direcao executiva|executive direction|estrategia corporativa|corporate strategy"],[2,"operations-agent","operaciones|operacoes|operations|matching|geofence|despacho|gps"],[3,"client-support-agent","clientes|customer support|client support|suporte ao cliente|atencion al cliente|reclamos de clientes"],[4,"provider-onboarding-agent","proveedores|prestadores|providers|provider onboarding|onboarding de prestadores"],[5,"growth-expansion-agent","crecimiento|crescimento|growth|expansion|adquisicion"],[6,"fraud-detection-agent","confianza|confianca|trust|fraude|fraud|disputas|disputes"],[7,"finance-agent","finanzas|financas|finance|financieros|financeiros|financial|pix|conciliacion|reconciliation|comisiones"],[8,"software-engineering-agent","tecnologia|technology|engenharia|engineering|infraestructura|infraestrutura|database|base de datos|integracion tecnica|controles tecnicos|technical controls|controles tecnicos"],[9,"qa-director","qa|idempotencia|idempotency|regresion|regressao|regression|testing|prueba negativa|pruebas negativas|test cases"],[10,"legal-intelligence-agent","legal|privacidad|privacidade|privacy|kyc|compliance"],[11,"marketing-brand-agent","marketing|marca|brand|campana|campanha|campaign"],[12,"product-manager-agent","producto|produto|product|ux|ui|accesibilidad|acessibilidade|accessibility"],[14,"internal-auditor","auditoria|audit|gobernanza|governanca|governance|control interno"]];
export const ROUTER_VERSION = 'stage8-plan-v2';
const normalize = value => String(value??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
export function planDepartments(prompt,catalog){
 const text=normalize(prompt);
 const matches=profiles.filter(([, , terms])=>new RegExp('(?:^|[^a-z0-9])(?:'+terms+')(?:$|[^a-z0-9])','i').test(text));
 // A Pix integration review explicitly requests a coordinated review, not payment execution.
 if (/\bpix\b/.test(text) && /integracion|integracao|integration/.test(text)) {
  for (const id of [1,7,8,9,14]) if (!matches.some(p=>p[0]===id)) matches.push(profiles.find(p=>p[0]===id));
 }
 const tasks=matches.map(([department_id,agent_key])=>{
  const agent=catalog.find(a=>a.agent_key===agent_key&&Number(a.department_id)===department_id);
  return {department_id,agent_key,catalog_state:agent?.state??'MISSING',eligible_for_review:!!agent&&['REGISTERED','OPERATIVE'].includes(agent.state),execution_authorized:false};
 });
 return {version:ROUTER_VERSION,mode:'PLAN_ONLY',status:tasks.length===0?'NEEDS_CLARIFICATION':tasks.some(t=>!t.eligible_for_review)?'BLOCKED':tasks.length>1?'REVIEW_MULTI_DEPARTMENT':'REVIEW_SINGLE_DEPARTMENT',tasks,execution_authorized:false,requires_gate:true};
}
