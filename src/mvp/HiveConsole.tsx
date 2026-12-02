import React,{useEffect,useState} from 'react'
import{supabase}from'../lib/supabase'
import{useLocale}from'../i18n/locale'
import{HIVE_CATALOG,HIVE_QUOTA_POLICY}from'./hiveCatalog'
import{HIVE_CONSOLE_ENDPOINT,loadHiveSnapshot,loadHiveOperator,type HiveSnapshot,type HiveOperator}from'./hiveConsoleApi'
import{planCopy,planStatusLabel}from'./hivePlanCopy'
import{chatCopy,judgeStatusLabel,judgeSeverity,type ChatCopy}from'./hiveChatCopy'
import{buildCompanyView}from'./companyCharter'
import{companyCopy}from'./companyCopy'
import{loadCompanyMissions,type CompanyMissionView}from'./companyMissions'
import{SafeMarkdown}from'./HiveMarkdownView'
import'./hive-console.css'

const STATUS_TIMEOUT_MS=8000
// Sentencia de registro del operador. Es código, no copy: se arma fuera del árbol JSX para que no
// se confunda con texto visible por traducir y para no interpolar a mano en medio del markup.
const OPERATOR_REGISTRATION_SQL=(userId:string)=>`select hive.register_console_operator('${userId}'::uuid, '<seu-nome>', 'SUPER_ADMIN');`
const translations={
 'pt-BR':{
 brand:'U.GO · SUPER ADMIN', liveTitle:'Dados reais da fila',liveOff:'Endpoint de produção não configurado neste ambiente.',liveUnavailable:'API de Hive indisponível ou sem permissão para esta sessão.',liveWait:'Consultando a API autenticada…',liveQueued:'Na fila',liveLeased:'Em execução',liveDone:'Concluídas',liveFailed:'Falhas',liveAgentsLabel:'Agentes',liveOperative:'Operativos',liveEmergency:'Parada de emergência',liveEmergencyOn:'ATIVA',liveEmergencyOff:'inativa',liveMonthly:'Cota mensal',liveUpdated:'Atualizado', deptRealTitle:'Departamentos e agentes (estado real)',deptRealHint:'Contagem por estado lida da API autenticada; nenhum agente é declarado operativo por esta tela.',deptTotal:'total',deptUnassigned:'sem departamento',deptOperative:'operativos',deptConnected:'conectados',deptRegistered:'registrados',deptDisabled:'desabilitados',liveSchema:'esquema',statusUnavailable:'Status de TEST indisponível',backupLabel:'backup',navLabel:'Navegação Hive',overview:'Visão geral',chat:'Chat IA',departments:'Departamentos',company:'Empresa',heading:'Centro de inteligência',disabled:'INFERÊNCIA DESATIVADA',
 router:'Router Hive',prepared:'PREPARADO',routerInfo:'Código integrado; execução real ainda não verificada.',
 provider:'FreeLLMAPI / OpenRouter',unverified:'NÃO VERIFICADO',providerInfo:'Provedor, modelo, endpoint, pinning e custo pendentes de verificação.',
 remote:'Render / persistência',remoteInfo:'Disponibilidade remota não comprovada.',timeout:'SEM RESPOSTA EM 8 S',retry:'Tentar novamente',
 autonomy:'Empresa Autônoma',off:'NÃO ATIVADA',autonomyInfo:'Autonomy Gate permanece independente.',
 operational:'Estado operacional',notice:'Este painel é informativo. Não executa missões nem concede permissões. Métricas reais exigem API autenticada.',
 docs:'Consultar documentação técnica ↗',conversation:'Conversa com Hugo',gateway:'Gateway de inferência indisponível até verificação e autorização.',
 offline:'OFFLINE',slow:'RESPOSTA LENTA',remoteError:'ERRO DE CONEXÃO',nochat:'Chat não conectado',nochatInfo:'Não existem respostas simuladas. Histórico e streaming dependem de backend seguro.',
 message:'Mensagem',placeholder:'Indisponível enquanto a inferência está desativada',send:'Enviar · indisponível',
 departmentTitle:'Departamentos canônicos',departmentInfo:'Catálogo documentado; nenhum agente é declarado operacional.',agentsLabel:'agentes',disabledAgents:'desativado',executionUnverified:'EXECUÇÃO NÃO VERIFICADA',agentStates:'Estados de agente: registrado · conectado · operativo · desabilitado. Só a API de Hive declara qual se aplica.',sourceLabel:'Fonte',snapshotLabel:'Snapshot',
 quotaTitle:'Política de cotas',quotaUnknown:'Consumo real: DESCONHECIDO · aplicam-se limites conservadores',quotaNotUsed:'A escada abaixo é política declarada. Não é consumo medido.'
 },
 'es':{
 brand:'U.GO · SUPER ADMIN', liveTitle:'Datos reales de la cola',liveOff:'Endpoint de producción no configurado en este entorno.',liveUnavailable:'API de Hive no disponible o sin permiso para esta sesión.',liveWait:'Consultando la API autenticada…',liveQueued:'En cola',liveLeased:'En ejecución',liveDone:'Completadas',liveFailed:'Fallidas',liveAgentsLabel:'Agentes',liveOperative:'Operativos',liveEmergency:'Parada de emergencia',liveEmergencyOn:'ACTIVA',liveEmergencyOff:'inactiva',liveMonthly:'Cuota mensual',liveUpdated:'Actualizado', deptRealTitle:'Departamentos y agentes (estado real)',deptRealHint:'Conteo por estado leído de la API autenticada; esta pantalla no declara ningún agente operativo.',deptTotal:'total',deptUnassigned:'sin departamento',deptOperative:'operativos',deptConnected:'conectados',deptRegistered:'registrados',deptDisabled:'deshabilitados',liveSchema:'esquema',statusUnavailable:'Estado de TEST no disponible',backupLabel:'respaldo',navLabel:'Navegación Hive',overview:'Vista general',chat:'Chat IA',departments:'Departamentos',company:'Empresa',heading:'Centro de inteligencia',disabled:'INFERENCIA DESACTIVADA',
 router:'Router Hive',prepared:'PREPARADO',routerInfo:'Código integrado; ejecución real todavía no verificada.',
 provider:'FreeLLMAPI / OpenRouter',unverified:'NO VERIFICADO',providerInfo:'Proveedor, modelo, endpoint, pinning y costo pendientes de verificación.',
 remote:'Render / persistencia',remoteInfo:'Disponibilidad remota no comprobada.',timeout:'SIN RESPUESTA EN 8 S',retry:'Reintentar',
 autonomy:'Empresa Autónoma',off:'NO ACTIVADA',autonomyInfo:'Autonomy Gate continúa independiente.',
 operational:'Estado operativo',notice:'Este panel es informativo. No ejecuta misiones ni concede permisos. Las métricas reales requieren una API autenticada.',
 docs:'Consultar documentación técnica ↗',conversation:'Conversación con Hugo',gateway:'Gateway de inferencia no disponible hasta su verificación y autorización.',
 offline:'SIN CONEXIÓN',slow:'RESPUESTA LENTA',remoteError:'ERROR DE CONEXIÓN',nochat:'Chat no conectado',nochatInfo:'No hay respuestas simuladas. El historial y streaming requieren un backend seguro.',
 message:'Mensaje',placeholder:'No disponible mientras la inferencia esté desactivada',send:'Enviar · no disponible',
 departmentTitle:'Departamentos canónicos',departmentInfo:'Catálogo documentado; ningún agente está declarado operativo.',agentsLabel:'agentes',disabledAgents:'desactivado',executionUnverified:'EJECUCIÓN NO VERIFICADA',agentStates:'Estados de agente: registrado · conectado · operativo · deshabilitado. Sólo la API de Hive declara cuál aplica.',sourceLabel:'Fuente',snapshotLabel:'Snapshot',
 quotaTitle:'Política de cuotas',quotaUnknown:'Consumo real: DESCONOCIDO · se aplican límites conservadores',quotaNotUsed:'La escalera siguiente es política declarada. No es consumo medido.'
 },
 'en':{
 brand:'U.GO · SUPER ADMIN', liveTitle:'Real queue data',liveOff:'Production endpoint not configured in this environment.',liveUnavailable:'Hive API unavailable or not permitted for this session.',liveWait:'Querying the authenticated API…',liveQueued:'Queued',liveLeased:'Running',liveDone:'Completed',liveFailed:'Failed',liveAgentsLabel:'Agents',liveOperative:'Operative',liveEmergency:'Emergency stop',liveEmergencyOn:'ACTIVE',liveEmergencyOff:'inactive',liveMonthly:'Monthly quota',liveUpdated:'Updated', deptRealTitle:'Departments and agents (real state)',deptRealHint:'Counts by state read from the authenticated API; this screen never declares an agent operative.',deptTotal:'total',deptUnassigned:'unassigned',deptOperative:'operative',deptConnected:'connected',deptRegistered:'registered',deptDisabled:'disabled',liveSchema:'schema',statusUnavailable:'TEST status unavailable',backupLabel:'backup',navLabel:'Hive navigation',overview:'Overview',chat:'AI Chat',departments:'Departments',company:'Company',heading:'Intelligence center',disabled:'INFERENCE DISABLED',
 router:'Hive Router',prepared:'PREPARED',routerInfo:'Code integrated; real runtime not yet verified.',
 provider:'FreeLLMAPI / OpenRouter',unverified:'NOT VERIFIED',providerInfo:'Provider, model, endpoint, pinning and cost require verification.',
 remote:'Render / persistence',remoteInfo:'Remote availability unverified.',timeout:'NO RESPONSE IN 8 S',retry:'Retry',
 autonomy:'Autonomous Company',off:'NOT ENABLED',autonomyInfo:'Autonomy Gate remains independent.',
 operational:'Operational status',notice:'This is an informational panel. It cannot run missions or grant permissions. Real metrics require an authenticated API.',
 docs:'Technical documentation ↗',conversation:'Chat with Hugo',gateway:'Inference gateway unavailable until verified and authorized.',
 offline:'OFFLINE',slow:'SLOW RESPONSE',remoteError:'CONNECTION ERROR',nochat:'Chat not connected',nochatInfo:'No simulated answers. History and streaming require a secure backend.',
 message:'Message',placeholder:'Unavailable while inference is disabled',send:'Send · unavailable',
 departmentTitle:'Canonical departments',departmentInfo:'Documented catalog; no agent is claimed operational.',agentsLabel:'agents',disabledAgents:'disabled',executionUnverified:'EXECUTION UNVERIFIED',agentStates:'Agent states: registered · connected · operative · disabled. Only the Hive API declares which applies.',sourceLabel:'Source',snapshotLabel:'Snapshot',
 quotaTitle:'Quota policy',quotaUnknown:'Real consumption: UNKNOWN · conservative limits applied',quotaNotUsed:'The ladder below is declared policy. It is not measured consumption.'
 }
} as const
type HiveStatus={environment:string;backend:{reachable:boolean;state?:'ONLINE'|'TIMEOUT'|'HTTP_ERROR'|'NETWORK_ERROR';http_status?:number|null;checked_at:string;latency_ms:number};backup:{state:string;version?:string;bytes?:number;created_at?:string};inference:{state:string};autonomy:{state:string}}
type Tab='overview'|'chat'|'departments'|'company'
type OrderView={
 source?:'superadmin'|'plan';request_id?:string|null;plan_task?:string|null;department_id?:number|null;agent_key?:string|null;
 delegation?:{session?:string;transport_completed?:boolean;delegation_verified?:boolean;verification_status?:string;transport_trace?:{tool:string;completed:boolean;timed_out?:boolean|null}[]}|null
 id:string;state:string;prompt:string;response?:string|null;last_error?:string|null;created_at:string
 independent_review?:{evaluator_version:string;reviewed_at:string;evaluation:{functional_status:string;controls?:number;reasons?:string[];method?:string}}|null
 evaluation?:{
  functional_status?:string|null;judge_version?:string|null
  functional_review?:{profile?:string;controls?:number;reasons?:string[];contract_coverage?:boolean}|null
  context_records?:{key:string;revision:number}[]|null;specialist_tokens?:number|null
  acceptance_profile?:string|null
  quality_evidence?:{criteria_present?:boolean;numbered_controls?:number;requires_independent_review?:boolean}|null
  delegation_verified?:boolean|null;lead_tokens?:number|null;cache_read_tokens?:number|null
  accounting_status?:string|null;cost_policy?:string|null;cost_usd?:number|null;context_version?:string|null
 }|null
}
// Una orden se lee en cuatro bloques distintos (orden, respuesta, evaluación, reavaluación)
// para que no se confundan entre sí. Nada se pinta como "éxito" si Judge no lo dijo.
function OrderCard({order,chat}:{order:OrderView;chat:ChatCopy}){
 const evaluation=order.evaluation
 const controls=evaluation?.functional_review?.controls
 const fallbackControls=Math.min(3,new Set(Array.from((order.response||'').matchAll(/^\s*(?:#{1,6}\s*)?(?:\*\*)?CONTROL\s+([1-3])\b/gim),match=>match[1])).size)
 return <article className="ugo-hive-order" data-state={order.state}>
  <header className="ugo-hive-order-head"><span className="ugo-hive-order-state">{order.state}</span><time dateTime={order.created_at}>{order.created_at}</time></header>
  {order.source==='plan'?<div className="ugo-hive-plan-job-label">{order.plan_task??'—'} · {order.agent_key??'—'} · {order.id}</div>:null}
  <p className="ugo-hive-order-prompt">{order.prompt}</p>
  {order.response?<div className="ugo-hive-order-response"><SafeMarkdown text={order.response}/></div>:<p className="ugo-hive-order-pending">{chat.noResponseYet}</p>}
  {evaluation?<section className="ugo-hive-evaluation" aria-label={chat.executionEvidence}>
   <div className="ugo-hive-evaluation-head"><strong>{chat.functionalQuality}</strong><span className={'ugo-hive-badge ugo-hive-badge-'+judgeSeverity(evaluation.functional_status)}>{judgeStatusLabel(evaluation.functional_status,chat)}</span></div>
   {evaluation.judge_version?<div><span>{chat.judge}</span> {evaluation.judge_version}</div>:null}
   {evaluation.functional_review?.profile?<div><span>{chat.profile}</span> {evaluation.functional_review.profile}</div>:null}
   {evaluation.functional_review?.reasons?.length?<div><span>{chat.reviewReasons}</span><ul>{evaluation.functional_review.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul></div>:null}
   {evaluation.context_records?.length?<div><span>{chat.contextSources}</span> {evaluation.context_records.map(record=>record.key+'@'+record.revision).join(', ')}</div>:null}
   {evaluation.context_version?<div><span>{chat.contextVersion}</span> {evaluation.context_version}</div>:null}
   <div><span>{chat.specialistTokens}</span> {evaluation.specialist_tokens??chat.unknown}</div>
   {evaluation.delegation_verified===true?<div>{chat.delegationVerified}</div>:null}
    {order.source==='plan'&&order.delegation?<div className="ugo-hive-transport-evidence"><strong>{chat.executionEvidence}</strong><div>{order.delegation.delegation_verified===true?chat.delegationVerified:chat.specialistIdentityPending}</div>{order.delegation.transport_trace?.map((event,i)=><div key={i}>{event.tool} · {event.completed?chat.transportCompleted:chat.unknown}{event.timed_out===true?' · '+chat.transportTimedOut:''}</div>)}{order.delegation.session?<small>{order.delegation.session}</small>:null}</div>:null}
   {evaluation.quality_evidence?<div><span>{chat.qaControls}</span> {(controls??fallbackControls)}/3 · {chat.independentRequired}</div>:null}
   <div><span>{chat.leadTokens}</span> {evaluation.lead_tokens??'—'} · {chat.cache} {evaluation.cache_read_tokens??'—'}</div>
   <div><span>{chat.totalCost}</span> {evaluation.cost_usd==null?chat.unknown:'USD '+evaluation.cost_usd} · {evaluation.accounting_status??'—'}</div>
  </section>:null}
  {order.independent_review?<section className="ugo-hive-reassessment">
   <div className="ugo-hive-evaluation-head"><strong>{chat.independentReassessment}</strong><span className={'ugo-hive-badge ugo-hive-badge-'+judgeSeverity(order.independent_review.evaluation.functional_status)}>{judgeStatusLabel(order.independent_review.evaluation.functional_status,chat)}</span></div>
   <div><span>{chat.subsequentVerdict}</span> {order.independent_review.evaluation.functional_status}</div>
   <div>{chat.judge} {order.independent_review.evaluator_version} · {order.independent_review.reviewed_at}</div>
   {order.independent_review.evaluation.reasons?.length?<ul>{order.independent_review.evaluation.reasons.map(reason=><li key={reason}>{reason}</li>)}</ul>:null}
   <small>{chat.originalPreserved}</small>
  </section>:null}
  {order.last_error?<small className="ugo-hive-order-error">{order.last_error}</small>:null}
 </article>
}
export function HiveConsole(){
 const{locale}=useLocale()
 const tr=locale.startsWith('pt')?translations['pt-BR']:locale.startsWith('es')?translations.es:translations.en
 const copy=planCopy(locale)
 const chat=chatCopy(locale)
 const co=companyCopy(locale)
 const ui=locale.startsWith('pt')?{title:'Ordens TEST · Direção executiva',hint:'Análise textual experimental. Uma ordem por dia UTC. Custo e consumo total não verificados.',send:'Enviar ordem',refresh:'Atualizar ordens',empty:'Nenhuma ordem enviada.',wait:'Enviando…',error:'Não foi possível concluir',ready:'ORDENS TEST DISPONÍVEIS',unavailable:'ORDENS TEST INDISPONÍVEIS',placeholder:'Descreva a tarefa de análise'}:locale.startsWith('es')?{title:'Órdenes TEST · Dirección ejecutiva',hint:'Análisis textual experimental. Una orden por día UTC. Coste y consumo total no verificados.',send:'Enviar orden',refresh:'Actualizar órdenes',empty:'Sin órdenes enviadas.',wait:'Enviando…',error:'No se pudo completar',ready:'ÓRDENES TEST DISPONIBLES',unavailable:'ÓRDENES TEST NO DISPONIBLES',placeholder:'Describe la tarea de análisis'}:{title:'TEST orders · Executive direction',hint:'Experimental text analysis. One order per UTC day. Total cost and usage unverified.',send:'Send order',refresh:'Refresh orders',empty:'No submitted orders.',wait:'Sending…',error:'Request unsuccessful',ready:'TEST ORDERS AVAILABLE',unavailable:'TEST ORDERS UNAVAILABLE',placeholder:'Describe the analysis task'}
 type Order=OrderView
 type Plan={request_id:string;prompt:string;created_at:string;authorization?:{mode:string;approved_by?:string}|null;readiness?:{task_key:string;state:string}[]|null;plan:{version:string;mode:string;status:string;execution_authorized:false;tasks:{task_key:string;department_id:number;agent_key:string;catalog_state:string;depends_on:string[];profile?:{key:string;revision:number}|null;status:string}[]}}
 const[plans,setPlans]=useState<Plan[]>([])
 const[planBusy,setPlanBusy]=useState(false)
 const[planError,setPlanError]=useState('')
 const[planRequestId,setPlanRequestId]=useState('')
 const[orders,setOrders]=useState<Order[]>([])
 const[showHistory,setShowHistory]=useState(false)
 const[ordersReady,setOrdersReady]=useState(false)
 const[orderBusy,setOrderBusy]=useState(false)
 const[orderError,setOrderError]=useState('')
 const[message,setMessage]=useState('')
 const[requestId,setRequestId]=useState('')
 // Órdenes y planes son las DOS únicas rutas de la consola: se nombran explícitamente
 // para que ninguna ruta interpolada pueda apuntar a otro endpoint del backend.
 const PLAN_ROUTE='/api/hive/plans'
 const ORDERS_ROUTE='/api/hive/orders'
 const requestOrders=async(method:'GET'|'POST',body?:{request_id:string;prompt:string},route:'orders'|'plans'='orders')=>{
  const {data}=await supabase.auth.getSession()
  const token=data.session?.access_token
  if(!token||!HIVE_CONSOLE_ENDPOINT)throw new Error('AUTH_REQUIRED')
  const response=await fetch(HIVE_CONSOLE_ENDPOINT+(route==='plans'?PLAN_ROUTE:ORDERS_ROUTE),{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000),cache:'no-store',redirect:'error'})
  const result=await response.json()
  if(!response.ok)throw new Error(typeof result.code==='string'?result.code:'ORDER_UNAVAILABLE')
  return result
 }
 // Acción de plan (autorizar, revocar, despachar). El cuerpo NO lleva usuario —lo pone el
 // verificador del servidor— y el motivo es obligatorio porque una autorización sin motivo
 // no es una autorización. Cualquier código de estado del servidor se propaga tal cual.
 const requestPlanAction=async(path:string,body:{request_id:string;approved_by?:string;reason?:string;task_key?:string})=>{
  const {data}=await supabase.auth.getSession()
  const token=data.session?.access_token
  if(!token||!HIVE_CONSOLE_ENDPOINT)throw new Error('AUTH_REQUIRED')
  const response=await fetch(HIVE_CONSOLE_ENDPOINT+path,{method:'POST',headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(25000),cache:'no-store',redirect:'error'})
  const result=await response.json()
  if(!response.ok)throw new Error(typeof result.code==='string'?result.code:'ORDER_UNAVAILABLE')
  return result
 }
 const refreshPlans=async()=>{try{const result=await requestOrders('GET',undefined,'plans');if(result.environment!=='TEST'||!Array.isArray(result.plans))throw new Error('INVALID_PLAN');setPlans(result.plans);setPlanError('')}catch(e){setPlanError(e instanceof Error?e.message:'UNAVAILABLE')}}
 const submitPlan=async()=>{if(planBusy||!message.trim())return;setPlanBusy(true);setPlanError('');const id=planRequestId||crypto.randomUUID();setPlanRequestId(id);try{await requestOrders('POST',{request_id:id,prompt:message.trim()},'plans');setPlanRequestId('');await refreshPlans()}catch(e){setPlanError(e instanceof Error?e.message:'UNAVAILABLE')}finally{setPlanBusy(false)}}
 // ── Etapa 8 · autorización y despacho ────────────────────────────────────────────────────
 // `authorizations` viene de la propia lista de planes (el servidor ya la expone) y NUNCA se
 // infiere: si el servidor no dice que hay autorización, la consola muestra "autorización
 // necesaria" aunque el plan parezca listo.
 const[authorizer,setAuthorizer]=useState('')
 const[reason,setReason]=useState('')
 const[actionBusy,setActionBusy]=useState('')
 const[actionError,setActionError]=useState('')
 const[actionNote,setActionNote]=useState('')
 const runPlanAction=async(kind:'authorize'|'revoke'|'dispatch',request:{request_id:string;task_key?:string})=>{
  if(actionBusy)return
  setActionBusy(kind+':'+request.request_id+':'+(request.task_key??''))
  setActionError('');setActionNote('')
  try{
   const path=kind==='authorize'?'/api/hive/plans/authorize':kind==='revoke'?'/api/hive/plans/revoke':'/api/hive/plans/dispatch'
   await requestPlanAction(path,{request_id:request.request_id,approved_by:authorizer.trim(),reason:reason.trim(),task_key:request.task_key})
   setActionNote(kind==='authorize'?copy.authorizeDone:kind==='revoke'?copy.revokeDone:copy.dispatchDone)
   await refreshPlans()
  }catch(e){
   const code=e instanceof Error?e.message:'UNAVAILABLE'
   setActionError(code==='PLAN_EXECUTION_DISABLED'?copy.executionDisabled:code==='AUTHORIZATION_REQUIRED'?copy.authorizationRequired:code==='PLAN_DISPATCH_HELD'?copy.dispatchHeld:code)
  }finally{setActionBusy('')}
 }
 const refreshOrders=async()=>{try{const data=await requestOrders('GET');if(data.environment!=='TEST'||!Array.isArray(data.orders))throw new Error('INVALID');setOrders(data.orders);setOrdersReady(true);setOrderError('')}catch(e){setOrdersReady(false);setOrderError(e instanceof Error?e.message:'UNAVAILABLE')}}
 const submitOrder=async()=>{if(orderBusy||!ordersReady||!message.trim())return;setOrderBusy(true);setOrderError('');const id=requestId||crypto.randomUUID();setRequestId(id);try{await requestOrders('POST',{request_id:id,prompt:message.trim()});setMessage('');setRequestId('');await refreshOrders();setAttempt(n=>n+1)}catch(e){setOrderError(e instanceof Error?e.message:'UNAVAILABLE')}finally{setOrderBusy(false)}}
 const[tab,setTab]=useState<Tab>('overview')
 // ── Etapa 12 · misiones persistidas ────────────────────────────────────────────────────
 // Una sola lectura al abrir la pestaña Empresa, sin sondeo. Si la API falla, se declara y no
 // se muestra ninguna misión inventada.
 const[missions,setMissions]=useState<CompanyMissionView[]|null>(null)
 const[missionsState,setMissionsState]=useState<'IDLE'|'LOADING'|'READY'|'UNAVAILABLE'|'FORBIDDEN'>('IDLE')
 const[missionsAttempt,setMissionsAttempt]=useState(0)
 useEffect(()=>{
  if(tab!=='company')return
  let active=true
  const load=async()=>{
   setMissionsState('LOADING')
   try{
    const{data}=await supabase.auth.getSession()
    const token=data.session?.access_token
    if(!token){if(active)setMissionsState('FORBIDDEN');return}
    const list=await loadCompanyMissions({token})
    if(!active)return
    setMissions(list);setMissionsState('READY')
   }catch(error){
    if(!active)return
    const code=(error as{code?:string}).code
    setMissions(null);setMissionsState(code==='FORBIDDEN'||code==='AUTH_REQUIRED'?'FORBIDDEN':'UNAVAILABLE')
   }
  }
  void load()
  return()=>{active=false}
 },[tab,missionsAttempt])
 // Identidad del operador: la confirma el servidor con el token de la sesión. Sirve para
 // verificar el UUID legítimo que hay que registrar en Neon; no muestra ni guarda tokens.
 const[operator,setOperator]=useState<HiveOperator|null>(null)
 const[operatorState,setOperatorState]=useState<'IDLE'|'LOADING'|'READY'|'UNAVAILABLE'|'FORBIDDEN'>('IDLE')
 const[operatorCopied,setOperatorCopied]=useState(false)
 const[status,setStatus]=useState<HiveStatus|null>(null)
 const[statusError,setStatusError]=useState<''|'TIMEOUT'|'UNAVAILABLE'>('')
 const[attempt,setAttempt]=useState(0)
 const[live,setLive]=useState<HiveSnapshot|null>(null)
 const[liveState,setLiveState]=useState<'OFF'|'LOADING'|'READY'|'TIMEOUT'|'FORBIDDEN'|'ERROR'>(HIVE_CONSOLE_ENDPOINT?'LOADING':'OFF')
 useEffect(()=>{
  // One on-demand request per mount. No polling: Hive is event-driven, so an idle
  // console must stay idle. The abort keeps a stalled Hive from holding a socket.
  let active=true
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),STATUS_TIMEOUT_MS)
  const load=async()=>{try{const {data,error}=await supabase.functions.invoke<HiveStatus>('ugo-hive-status',{method:'GET',signal:controller.signal});if(!active)return;if(error||!data||data.environment!=='TEST')throw new Error('STATUS_UNAVAILABLE');setStatus(data);setStatusError('')}catch{if(!active)return;setStatus(null);setStatusError(controller.signal.aborted?'TIMEOUT':'UNAVAILABLE')}finally{clearTimeout(timer)}}
  void load()
  return()=>{active=false;clearTimeout(timer);controller.abort()}
 },[attempt])
 useEffect(()=>{
  if(!HIVE_CONSOLE_ENDPOINT)return
  let active=true
  const load=async()=>{
   setOperatorState('LOADING')
   try{
    const{data}=await supabase.auth.getSession()
    const token=data.session?.access_token
    if(!token){if(active)setOperatorState('FORBIDDEN');return}
    const identity=await loadHiveOperator({token})
    if(!active)return
    setOperator(identity);setOperatorState('READY')
   }catch(error){
    if(!active)return
    const code=(error as{code?:string}).code
    setOperator(null)
    setOperatorState(code==='FORBIDDEN'||code==='AUTH_REQUIRED'?'FORBIDDEN':'UNAVAILABLE')
   }
  }
  void load()
  return()=>{active=false}
 },[attempt])
 useEffect(()=>{
  // Datos reales por el endpoint autenticado: una sola lectura acotada, sin sondeo. Sin
  // endpoint configurado no se pide nada y la consola lo declara en vez de inventar cifras.
  if(!HIVE_CONSOLE_ENDPOINT)return
  let active=true
  const controller=new AbortController()
  const timer=setTimeout(()=>controller.abort(),STATUS_TIMEOUT_MS)
  const load=async()=>{
   try{
    const{data}=await supabase.auth.getSession()
    const token=data.session?.access_token
    if(!token){if(active)setLiveState('FORBIDDEN');return}
    const snapshot=await loadHiveSnapshot({token,signal:controller.signal})
    if(!active)return
    setLive(snapshot);setLiveState('READY')
   }catch(error){
    if(!active)return
    const code=(error as{code?:string}).code
    setLive(null)
    setLiveState(controller.signal.aborted?'TIMEOUT':code==='FORBIDDEN'||code==='AUTH_REQUIRED'?'FORBIDDEN':'ERROR')
   }finally{clearTimeout(timer)}
  }
  void load()
  return()=>{active=false;clearTimeout(timer);controller.abort()}
 },[attempt])
 const pendingOrderIds=orders.filter(o=>o.state==='QUEUED'||o.state==='LEASED').map(o=>o.id).sort().join(',')
 const[autoExpired,setAutoExpired]=useState(false)
 useEffect(()=>{if(tab==='chat'){void refreshOrders();void refreshPlans()}},[tab])
 useEffect(()=>{
  if(tab!=='chat'||!pendingOrderIds)return
  // Bounded serial reads only while an actual order is active; no idle traffic.
  let active=true
  let timer:ReturnType<typeof setTimeout>
  const deadline=Date.now()+5*60*1000
  setAutoExpired(false)
  const tick=async()=>{
   if(!active)return
   if(Date.now()>=deadline){setAutoExpired(true);return}
   try{
    const data=await requestOrders('GET')
    if(!active)return
    if(data.environment!=='TEST'||!Array.isArray(data.orders))throw new Error('INVALID')
    setOrders(data.orders);setOrdersReady(true);setOrderError('')
    if(!data.orders.some((o:Order)=>o.state==='QUEUED'||o.state==='LEASED'))return
   }catch(e){if(!active)return;setOrderError(e instanceof Error?e.message:'UNAVAILABLE')}
   if(active)timer=setTimeout(()=>void tick(),10000)
  }
  timer=setTimeout(()=>void tick(),3000)
  return()=>{active=false;clearTimeout(timer)}
 },[tab,pendingOrderIds])
 const remoteLabel=status?(status.backend.reachable?'ONLINE':status.backend.state==='TIMEOUT'?tr.slow:status.backend.state==='NETWORK_ERROR'?tr.remoteError:tr.offline):tr.unverified
 const statusText=statusError==='TIMEOUT'?tr.timeout:statusError==='UNAVAILABLE'?tr.statusUnavailable:status?.backup?.state==='RECORDED'?('TEST · '+tr.backupLabel+' '+status.backup.version+' · '+status.backup.bytes+' bytes'):tr.unverified
 return <div className="ugo-hive">
  <header className="ugo-hive-header"><div><small>{tr.brand}</small><h1>UGO Hive</h1><p>{tr.heading}</p></div><strong className="ugo-hive-state">{ordersReady?ui.ready:tr.disabled}</strong></header>
  <nav className="ugo-hive-tabs" aria-label={tr.navLabel}>
   <button type="button" aria-current={tab==='overview'?'page':undefined} onClick={()=>setTab('overview')}>{tr.overview}</button>
   <button type="button" aria-current={tab==='chat'?'page':undefined} onClick={()=>setTab('chat')}>{tr.chat}</button>
   <button type="button" aria-current={tab==='departments'?'page':undefined} onClick={()=>setTab('departments')}>{tr.departments}</button>
   <button type="button" aria-current={tab==='company'?'page':undefined} onClick={()=>setTab('company')}>{co.tab}</button>
  </nav>
  <section className="ugo-hive-identity" aria-label={copy.identityTitle}>
   <div><strong>{copy.identityTitle}</strong><small>{copy.identityHint}</small></div>
   {operatorState==='READY'&&operator?<div className="ugo-hive-identity-row">
    <span>{copy.identityUser}: <code>{operator.user_id}</code></span>
    {operator.email?<span className="ugo-hive-identity-mail">{operator.email}</span>:null}
    <button type="button" onClick={()=>{void navigator.clipboard?.writeText(operator.user_id).then(()=>{setOperatorCopied(true);setTimeout(()=>setOperatorCopied(false),2000)}).catch(()=>setOperatorCopied(false))}}>{operatorCopied?copy.identityCopied:copy.identityCopy}</button>
   </div>:null}
   {operatorState==='LOADING'?<small>{tr.liveWait}</small>:null}
   {operatorState==='UNAVAILABLE'||operatorState==='FORBIDDEN'||operatorState==='IDLE'?<small className="ugo-hive-identity-off">{copy.identityUnavailable}</small>:null}
   {operatorState==='READY'&&operator?<div className="ugo-hive-identity-sql"><small>{copy.identityRegister}</small>
    <code>{OPERATOR_REGISTRATION_SQL(operator.user_id)}</code>
   </div>:null}
  </section>
  {tab==='overview'&&<div className="ugo-hive-stack"><div className="ugo-hive-cards">
   <article><small>{tr.router}</small><strong>{tr.prepared}</strong><p>{tr.routerInfo}</p></article>
   <article><small>{tr.provider}</small><strong>{tr.unverified}</strong><p>{tr.providerInfo}</p></article>
   <article><small>{tr.remote}</small><strong>{remoteLabel}</strong><p>{status?('TEST · '+status.backend.checked_at+' · '+status.backend.latency_ms+' ms'+(status.backend.http_status?' · HTTP '+status.backend.http_status:'')):tr.remoteInfo}</p></article>
   <article><small>{tr.autonomy}</small><strong>{tr.off}</strong><p>{tr.autonomyInfo}</p></article>
  </div>
  <section className="ugo-hive-panel"><h2>{tr.operational}</h2><p>{tr.notice}</p><p role="status">{statusText}</p>
   {liveState==='OFF'?<p><small>{tr.liveOff}</small></p>:null}
   {liveState==='LOADING'?<p><small>{tr.liveWait}</small></p>:null}
   {liveState==='TIMEOUT'||liveState==='ERROR'||liveState==='FORBIDDEN'?<p><small>{tr.liveUnavailable}</small></p>:null}
   {liveState==='READY'&&live?<div className="ugo-hive-agents" data-source={live.source}>
    <article><small>{tr.liveQueued}</small><strong>{live.queue.queued}</strong></article>
    <article><small>{tr.liveLeased}</small><strong>{live.queue.leased}</strong></article>
    <article><small>{tr.liveDone}</small><strong>{live.queue.succeeded}</strong></article>
    <article><small>{tr.liveFailed}</small><strong>{live.queue.failed}</strong></article>
    <article><small>{tr.liveAgentsLabel}</small><strong>{live.census.total}</strong></article>
    <article><small>{tr.liveOperative}</small><strong>{live.census.operative} / {live.census.max_operative_agents}</strong></article>
    <article><small>{tr.liveEmergency}</small><strong>{live.emergency.stop?tr.liveEmergencyOn:tr.liveEmergencyOff}</strong></article>
    <article><small>{tr.liveMonthly}</small><strong>{live.quotas.openrouter.monthly_quota}</strong></article>
    <small>{tr.liveTitle} · {tr.liveUpdated}: {live.generated_at??'—'} · {tr.liveSchema} {live.schema_version}</small>
   </div>:null}
   {statusError?<button type="button" onClick={()=>setAttempt(value=>value+1)}>{tr.retry}</button>:null}
   <a href="https://github.com/sebastisnzoth/ugo-admin-panel/blob/main/docs/ugo-hive/HIVE_ISOLATION.md" target="_blank" rel="noopener noreferrer">{tr.docs}</a>
  </section>
  <section className="ugo-hive-panel"><h2>{tr.quotaTitle}</h2><p><strong>{tr.quotaUnknown}</strong> {tr.quotaNotUsed}</p>
   <div className="ugo-hive-agents">{HIVE_QUOTA_POLICY.map(step=><article key={step.at}><strong>{step.at}% · {step.action}</strong><span>{step.detail}</span></article>)}</div>
  </section></div>}
  {tab==='chat'&&<section className="ugo-hive-panel ugo-hive-chat">
   <div className="ugo-hive-chat-title"><div><h2>{ui.title}</h2><p>{ui.hint}</p></div><span>{ordersReady?ui.ready:ui.unavailable}</span></div>
   <div role="status" aria-live="polite">{orderError?ui.error+' · '+orderError:null}{pendingOrderIds?<p>{autoExpired?(locale.startsWith('pt')?'Atualização automática pausada. Consulte novamente.':locale.startsWith('es')?'Actualización automática pausada. Consultá nuevamente.':'Automatic refresh paused. Check again.'):(locale.startsWith('pt')?'Processando ordem… A resposta ou erro aparecerá automaticamente.':locale.startsWith('es')?'Procesando orden… La respuesta o el error aparecerá automáticamente.':'Processing order… Response or error will appear automatically.')}</p>:null}</div>
   <div className="ugo-hive-chat-empty">{orders.length===0?<p>{ui.empty}</p>:<>{(showHistory?orders:orders.slice(0,3)).map(order=><OrderCard key={order.id} order={order} chat={chat}/>)}{orders.length>3?<button type="button" onClick={()=>setShowHistory(value=>!value)}>{showHistory?chat.hideHistory:chat.showHistory} ({orders.length})</button>:null}</>}</div>
   <label htmlFor="ugo-hive-message">{tr.message}</label><textarea id="ugo-hive-message" placeholder={ui.placeholder} disabled={!ordersReady||orderBusy} rows={3} maxLength={2000} value={message} onChange={e=>{setMessage(e.target.value);setRequestId('');setPlanRequestId('')}}/>
   <button type="button" disabled={!ordersReady||orderBusy||!message.trim()||live?.emergency.stop===true} onClick={()=>void submitOrder()}>{orderBusy?ui.wait:ui.send}</button>
   <button type="button" disabled={orderBusy} onClick={()=>void refreshOrders()}>{ui.refresh}</button>
   <section className="ugo-hive-plan">
    <h3>{copy.title}</h3>
    <p>{copy.hint}</p>
    <p className="ugo-hive-plan-unknown">{copy.costsUnknown}</p>
    <div className="ugo-hive-plan-actions">
     <button type="button" disabled={planBusy||!message.trim()||!ordersReady} onClick={()=>void submitPlan()}>{planBusy?copy.busy:copy.generate}</button>
     <button type="button" disabled={planBusy} onClick={()=>void refreshPlans()}>{copy.refresh}</button>
    </div>
    {planError?<p role="alert">{copy.idempotencyConflict===planError?planError:planError}</p>:null}
    {plans.length===0?<p className="ugo-hive-plan-empty">{copy.empty}</p>:null}
    <div className="ugo-hive-plan-list">{plans.map(plan=><article key={plan.request_id} className="ugo-hive-plan-card">
      <header>
       <strong>{planStatusLabel(plan.plan.status,copy)}</strong>
       <span className="ugo-hive-plan-mode">{copy.mode} {plan.plan.mode}</span>
      </header>
      <p className="ugo-hive-plan-prompt">{plan.prompt}</p>
      <small>{copy.routerVersion} {plan.plan.version} · {plan.created_at}</small>
      <p className="ugo-hive-plan-gate">{copy.executionNotAuthorized}</p>
      <ol className="ugo-hive-plan-tasks">{plan.plan.tasks.map(task=><li key={task.task_key}>
        <strong>D{task.department_id} · {live?.departments.find(department=>department.id===task.department_id)?.name??task.agent_key}</strong>
        <div>{task.agent_key}</div>
        <div><span>{copy.agentState}</span> {task.catalog_state}</div>
        <div><span>{copy.dependencies}</span> {task.depends_on.join(', ')||'—'}</div>
        <div><span>{copy.profile}</span> {task.profile?task.profile.key+'@'+task.profile.revision:'—'}</div>
        <div><span>{copy.taskState}</span> {plan.readiness?.find(row=>row.task_key===task.task_key)?.state??task.status}</div>
       </li>)}</ol>
      <p className="ugo-hive-plan-identity-note">{copy.identityNote}</p>
      <section className="ugo-hive-plan-gate-box">
       <h4>{copy.authorizeTitle}</h4>
       <p>{copy.authorizeHint}</p>
       {plan.authorization?.mode==='EXECUTE_APPROVED'
        ?<p className="ugo-hive-plan-authorized">{copy.authorizeDone} · {plan.authorization.approved_by??'—'}</p>
        :<p className="ugo-hive-plan-unauthorized">{plan.authorization?.mode==='REVOKED'?copy.revokeDone:copy.authorizationRequired}</p>}
       <div className="ugo-hive-plan-gate-fields">
        <label htmlFor={'authorizer-'+plan.request_id}>{copy.authorizer}
         <input id={'authorizer-'+plan.request_id} type="text" value={authorizer} maxLength={200} onChange={event=>setAuthorizer(event.target.value)} autoComplete="off"/>
        </label>
        <label htmlFor={'reason-'+plan.request_id}>{copy.reason}
         <input id={'reason-'+plan.request_id} type="text" value={reason} maxLength={500} onChange={event=>setReason(event.target.value)} autoComplete="off"/>
        </label>
       </div>
       <div className="ugo-hive-plan-actions">
        <button type="button" disabled={live?.plan_execution_authorized!==true||Boolean(actionBusy)||authorizer.trim().length<8||reason.trim().length<8||plan.plan.status==='BLOCKED'} onClick={()=>void runPlanAction('authorize',{request_id:plan.request_id})}>{actionBusy==='authorize:'+plan.request_id+':'?copy.authorizing:copy.authorize}</button>
        <button type="button" disabled={Boolean(actionBusy)||plan.authorization?.mode!=='EXECUTE_APPROVED'} onClick={()=>void runPlanAction('revoke',{request_id:plan.request_id})}>{copy.revoke}</button>
       </div>
       <div className="ugo-hive-plan-readiness">
        {plan.plan.tasks.map(task=>{
          const ready=plan.readiness?.find(row=>row.task_key===task.task_key)?.state
          const label=ready==='READY'?copy.dispatchReady:ready==='WAITING_DEPENDENCY'?copy.dispatchWaiting:ready==='DISPATCHED'?copy.dispatched:ready==='COMPLETED'?copy.completed:ready==='FAILED'?chat.jobFailed:ready==='CANCELLED'?chat.jobCancelled:ready==='RUNNING'?chat.jobRunning:ready==='BLOCKED_BY_FAILURE'?copy.blockedByFailure:ready==='BLOCKED_AGENT_NOT_OPERATIVE'||ready==='BLOCKED_AGENT_MISSING'?copy.blockedAgent:copy.notExecutedYet
          return <div key={task.task_key} className="ugo-hive-plan-readiness-row" data-state={ready??'UNKNOWN'}>
           <span>{task.task_key} · {task.agent_key}</span>
           <small>{label}</small>
           {/* El despacho sigue RETENIDO por decisión de producto (`deployment_holds:['plan_dispatch',
               'company_mutations_owner_only']`).
               El botón existe para que el estado sea legible, pero no se puede pulsar: deshabilitarlo
               en el cliente es la segunda barrera, la primera es el 409 PLAN_DISPATCH_HELD del servidor. */}
           <button type="button" disabled={true} onClick={()=>void runPlanAction('dispatch',{request_id:plan.request_id,task_key:task.task_key})}>{copy.dispatch}</button>
          </div>
        })}
       </div>
       {actionNote?<p role="status" className="ugo-hive-plan-note">{actionNote}</p>:null}
       {actionError?<p role="alert" className="ugo-hive-plan-error">{actionError}</p>:null}
       <p className="ugo-hive-plan-gate">{copy.gateOff}</p>
      </section>
     </article>)}</div>
   </section>
  </section>}
  {tab==='departments'&&<section className="ugo-hive-panel"><h2>{tr.departmentTitle}</h2>
   <p>{tr.departmentInfo} <strong>{tr.executionUnverified}</strong></p>
   <p><small>{tr.agentStates}</small></p>
   {liveState==='READY'&&live?<div className="ugo-hive-agents" data-source="hive_reader">
    <p><strong>{tr.deptRealTitle}</strong> <small>{tr.deptRealHint}</small></p>
    {live.departments.map(department=><article key={department.id ?? department.key}>
     <strong>D{department.id ?? '—'} · {department.name}</strong>
     <span>{department.agents_total} {tr.agentsLabel} · {tr.deptTotal}</span>
     <small>{tr.deptOperative} {department.operative} · {tr.deptConnected} {department.connected} · {tr.deptRegistered} {department.registered} · {tr.deptDisabled} {department.disabled}</small>
    </article>)}
    <small>{tr.deptUnassigned}: {live.agents_unassigned} · {live.census.total} {tr.agentsLabel}</small>
   </div>:null}
   {liveState==='READY'&&live?<section className="ugo-hive-activation">
    <h3>{copy.activationTitle}</h3>
    <p>{copy.activationHint}</p>
    <p><strong>{copy.activationPlanGate}</strong> {live.plan_execution_authorized?copy.activationPlanGateOn:copy.activationPlanGateOff}</p>
    <div className="ugo-hive-activation-grid">{live.activation.map(row=><article key={row.department_id??row.name} data-agent-state={row.agent_state} data-titular={row.agent_key??'UNKNOWN'}>
     <strong>D{row.department_id??'—'} · {row.name}</strong>
     <span>{copy.activationTitular}: {row.agent_key?(row.agent_key+' · '+(row.agent_state==='OPERATIVE'?copy.activationOperative:row.agent_state==='REGISTERED'?copy.activationRegistered:row.agent_state==='MISSING'?copy.activationMissing:row.agent_state)):copy.activationTitularMissing}</span>
     <small>{copy.activationEffective}: {row.effective_agent_key?(row.effective_agent_key+' · '+(row.effective_agent_state??'—')):copy.activationNoEffective}</small>
     <small>{copy.activationSpecialists}: {row.specialists.length?row.specialists.map(entry=>entry.agent_key+' · '+entry.state).join('; '):copy.activationNoSpecialists}</small>
     <small>{copy.activationProfile}: {row.profile?row.profile.key+'@'+(row.profile.revision??'—'):copy.activationNoProfile}</small>
     <small>{copy.activationDeptEvidence}: {row.succeeded_jobs>0?row.succeeded_jobs:copy.activationNoEvidence} · {copy.activationAgentEvidence}: {row.agent_succeeded_jobs}</small>
    </article>)}</div>
   </section>:null}
   <p><small>{tr.sourceLabel}: {HIVE_CATALOG.source} · {tr.snapshotLabel}: {HIVE_CATALOG.capturedAt} · {HIVE_CATALOG.environment} · {HIVE_CATALOG.departments.length} · {HIVE_CATALOG.totalAgents} {tr.agentsLabel} · {HIVE_CATALOG.disabledAgents} {tr.disabledAgents}</small></p>
   <div className="ugo-hive-agents">{HIVE_CATALOG.departments.map(department=><article key={department.id}>
    <strong>D{department.id} · {department.name}</strong>
    <span>{department.agents} {tr.agentsLabel} · {tr.executionUnverified}</span>
    <small>{department.focus}</small>
   </article>)}</div>
  </section>}
  {tab==='company'&&(()=>{
   // Vista derivada de la instantánea real que ya se leyó; sin dato, todo queda UNKNOWN.
   const company=buildCompanyView({snapshot:live,pendingAuthorizations:plans.filter(plan=>(plan.authorization?.mode??'PENDING')!=='APPROVED').length})
   return <section className="ugo-hive-panel ugo-hive-company" data-source={company.source}>
   <h2>{co.title}</h2>
   <p>{co.hint}</p>
   <p className="ugo-hive-company-counts"><strong>{company.departmentsTotal}</strong> · <strong>{company.operative}</strong> · <strong>{company.withEvidence}</strong> <small>{co.counts}</small></p>
   <h3>{co.orgTitle}</h3>
   <p><small>{co.orgHint}</small></p>
   <div className="ugo-hive-company-root" data-agent-state="HUMAN">{co.rootLabel}</div>
   <h3>{co.departmentsTitle}</h3>
   <div className="ugo-hive-company-grid">{company.departments.map(department=><article key={department.id} data-agent-state={department.agentState}>
    <strong>D{department.id} · {department.name}</strong>
    {department.independent?<span className="ugo-hive-company-badge">{co.independent}</span>:null}
    <small>{department.agentKey}</small>
    <small>{department.agentState==='OPERATIVE'?co.stateOperative:department.agentState==='REGISTERED'?co.stateRegistered:department.agentState==='MISSING'?co.stateMissing:co.stateUnknown} · {co.stateSource}: {department.stateSource==='SNAPSHOT'?co.sourceSnapshot:co.sourceNoData}</small>
    <small>{co.profileLabel}: {department.profile?department.profile.key+'@'+(department.profile.revision??'—'):co.noProfile}</small>
    <small>{co.effectiveLabel}: {department.effectiveAgent??co.noEffective}</small>
    <small>{co.evidenceLabel}: {department.hasEvidence?String(department.succeededJobs):co.noEvidence} · {co.titularEvidenceLabel}: {department.agentSucceededJobs===null?co.stateUnknown:String(department.agentSucceededJobs)}</small>
   </article>)}</div>
   <h3>{co.chainTitle}</h3>
   <p><small>{co.chainHint}</small></p>
   <ol className="ugo-hive-company-chain">{company.steps.map(step=><li key={step.key} data-step-kind={step.kind}>
    <strong>{step.key}</strong> · {step.label}
    <small>{step.kind==='HUMAN_GATE'?co.stepHuman:co.stepAgent} · {step.dependsOn.length?step.dependsOn.join(' → '):'—'}</small>
    {step.kind==='HUMAN_GATE'?<small className="ugo-hive-company-awaiting">{co.awaitingHuman}</small>:null}
    {step.blockingReason?<small className="ugo-hive-company-blocked">{step.blockingReason}</small>:null}
   </li>)}</ol>
   <h3>{co.blockingTitle}</h3>
   {company.blocking.length?<ul className="ugo-hive-company-blockers">{company.blocking.map((item,index)=><li key={item.key+':'+item.reason+':'+index}>{item.key} · {item.reason}</li>)}</ul>:<p>{co.blockingNone}</p>}
   <h3>{co.authorizationsTitle}</h3>
   <p>{company.pendingAuthorizations>0?String(company.pendingAuthorizations):co.authorizationsNone}</p>
   <p><small>{co.mutationsHeld}</small></p>
   <h3>{co.missionsTitle}</h3>
   <p><small>{co.missionsHint}</small></p>
   <button type="button" onClick={()=>setMissionsAttempt(value=>value+1)} disabled={missionsState==='LOADING'}>{co.missionsRefresh}</button>
   {missionsState==='LOADING'?<p>{co.missionsLoading}</p>:null}
   {missionsState==='UNAVAILABLE'?<p className="ugo-hive-company-blocked">{co.missionsUnavailable}</p>:null}
   {missionsState==='FORBIDDEN'?<p className="ugo-hive-company-blocked">{co.missionsUnavailable}</p>:null}
   {missionsState==='READY'&&missions&&missions.length===0?<p>{co.missionsNone}</p>:null}
   {missionsState==='READY'&&missions&&missions.length>0?<>
    <p><strong>{missions.length}</strong> <small>{co.missionsCount}</small></p>
    <div className="ugo-hive-company-missions">{missions.map(item=><article key={item.request_id} data-evidence-state={item.evidence_state}>
     <strong>{item.request_id}</strong>
     <small>{item.created_at??co.stateUnknown} · {item.plan_status||co.stateUnknown} · {co.missionCensus}: {item.operative===null?co.missionCensusUnknown:String(item.operative)}{item.hugo_operative?'':(' · '+co.missionCensusUnknown)}</small>
     <small>{co.missionPhase}: {co.missionPhaseNames[item.phase]}</small>
     <small>{co.missionExecutionGate}: {item.gates.execution_authorized?co.missionGranted:item.gates.execution_revoked?co.missionRevoked:co.missionNotGranted}</small>
     <small>{co.missionTaskAuth}: {co.missionAuthGranted}: {item.authorizations.granted} · {co.missionAuthConsumed}: {item.authorizations.consumed} · {co.missionAuthRevoked}: {item.authorizations.revoked}</small>
     <small>{co.missionFinalGate}: {item.final_decision==='APPROVED'?co.missionFinalApproved:item.final_decision==='REJECTED'?co.missionFinalRejected:co.missionFinalPending}</small>
     <ul className="ugo-hive-company-mission-tasks">{item.tasks.map(task=><li key={task.task_key} data-task-state={task.state} data-authorization={task.authorization_mode} data-evidence={task.evidence_status}>
      {task.task_key} · {task.kind==='HUMAN_GATE'?co.stepHuman:task.agent_key} · {task.state}{task.delegation_verified?' · '+co.missionGranted:''}
      {' · '}{co.missionTaskAuthShort}: {co.missionAuthModes[task.authorization_mode]}{' · '}{co.missionTaskEvidenceShort}: {co.missionEvidenceStates[task.evidence_status]}
      {task.availability==='ROTATABLE'?' · '+co.missionRotatable:''}
     </li>)}</ul>
     <small>{co.missionTasks}: {item.tasks.filter(task=>task.state==='SUCCEEDED').length}/{item.tasks.filter(task=>task.kind==='AGENT_TASK').length} · {co.missionFindings}: {item.findings_open} · {co.missionRotations}: {item.rotations} · {co.missionRecovery}: {item.recoveries}</small>
     <small>{co.missionEvidence}: {item.evidence_state}</small>
     <small>{co.missionBlockers}: {item.blockers.length?item.blockers.join(', '):co.missionNoBlockers}</small>
    </article>)}</div>
   </>:null}
   <h3>{co.costsTitle}</h3>
   <p>{company.costs.state==='KNOWN'?co.costsKnown+': '+String(company.costs.spent)+' '+(company.costs.currency??''):company.costs.state==='PARTIAL'?co.costsPartial:co.costsUnknown}</p>
   <p><strong>{co.gateTitle}</strong> {company.planExecutionAuthorized?co.gateOn:co.gateOff}</p>
   <p><small>{co.summary}</small></p>
   </section>
  })()}
 </div>
}
