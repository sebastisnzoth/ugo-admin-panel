import React,{useEffect,useState} from 'react'
import{supabase}from'../lib/supabase'
import{useLocale}from'../i18n/locale'
import{HIVE_CATALOG,HIVE_QUOTA_POLICY}from'./hiveCatalog'
import{HIVE_CONSOLE_ENDPOINT,loadHiveSnapshot,type HiveSnapshot}from'./hiveConsoleApi'
import'./hive-console.css'

const STATUS_TIMEOUT_MS=8000
const translations={
 'pt-BR':{
 brand:'U.GO · SUPER ADMIN', liveTitle:'Dados reais da fila',liveOff:'Endpoint de produção não configurado neste ambiente.',liveUnavailable:'API de Hive indisponível ou sem permissão para esta sessão.',liveWait:'Consultando a API autenticada…',liveQueued:'Na fila',liveLeased:'Em execução',liveDone:'Concluídas',liveFailed:'Falhas',liveAgentsLabel:'Agentes',liveOperative:'Operativos',liveEmergency:'Parada de emergência',liveEmergencyOn:'ATIVA',liveEmergencyOff:'inativa',liveMonthly:'Cota mensal',liveUpdated:'Atualizado', deptRealTitle:'Departamentos e agentes (estado real)',deptRealHint:'Contagem por estado lida da API autenticada; nenhum agente é declarado operativo por esta tela.',deptTotal:'total',deptUnassigned:'sem departamento',deptOperative:'operativos',deptConnected:'conectados',deptRegistered:'registrados',deptDisabled:'desabilitados',liveSchema:'esquema',statusUnavailable:'Status de TEST indisponível',backupLabel:'backup',navLabel:'Navegação Hive',overview:'Visão geral',chat:'Chat IA',departments:'Departamentos',heading:'Centro de inteligência',disabled:'INFERÊNCIA DESATIVADA',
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
 brand:'U.GO · SUPER ADMIN', liveTitle:'Datos reales de la cola',liveOff:'Endpoint de producción no configurado en este entorno.',liveUnavailable:'API de Hive no disponible o sin permiso para esta sesión.',liveWait:'Consultando la API autenticada…',liveQueued:'En cola',liveLeased:'En ejecución',liveDone:'Completadas',liveFailed:'Fallidas',liveAgentsLabel:'Agentes',liveOperative:'Operativos',liveEmergency:'Parada de emergencia',liveEmergencyOn:'ACTIVA',liveEmergencyOff:'inactiva',liveMonthly:'Cuota mensual',liveUpdated:'Actualizado', deptRealTitle:'Departamentos y agentes (estado real)',deptRealHint:'Conteo por estado leído de la API autenticada; esta pantalla no declara ningún agente operativo.',deptTotal:'total',deptUnassigned:'sin departamento',deptOperative:'operativos',deptConnected:'conectados',deptRegistered:'registrados',deptDisabled:'deshabilitados',liveSchema:'esquema',statusUnavailable:'Estado de TEST no disponible',backupLabel:'respaldo',navLabel:'Navegación Hive',overview:'Vista general',chat:'Chat IA',departments:'Departamentos',heading:'Centro de inteligencia',disabled:'INFERENCIA DESACTIVADA',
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
 brand:'U.GO · SUPER ADMIN', liveTitle:'Real queue data',liveOff:'Production endpoint not configured in this environment.',liveUnavailable:'Hive API unavailable or not permitted for this session.',liveWait:'Querying the authenticated API…',liveQueued:'Queued',liveLeased:'Running',liveDone:'Completed',liveFailed:'Failed',liveAgentsLabel:'Agents',liveOperative:'Operative',liveEmergency:'Emergency stop',liveEmergencyOn:'ACTIVE',liveEmergencyOff:'inactive',liveMonthly:'Monthly quota',liveUpdated:'Updated', deptRealTitle:'Departments and agents (real state)',deptRealHint:'Counts by state read from the authenticated API; this screen never declares an agent operative.',deptTotal:'total',deptUnassigned:'unassigned',deptOperative:'operative',deptConnected:'connected',deptRegistered:'registered',deptDisabled:'disabled',liveSchema:'schema',statusUnavailable:'TEST status unavailable',backupLabel:'backup',navLabel:'Hive navigation',overview:'Overview',chat:'AI Chat',departments:'Departments',heading:'Intelligence center',disabled:'INFERENCE DISABLED',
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
type Tab='overview'|'chat'|'departments'
export function HiveConsole(){
 const{locale}=useLocale()
 const tr=locale.startsWith('pt')?translations['pt-BR']:locale.startsWith('es')?translations.es:translations.en
 const ui=locale.startsWith('pt')?{title:'Ordens TEST · Direção executiva',hint:'Análise textual experimental. Uma ordem por dia UTC. Custo e consumo total não verificados.',send:'Enviar ordem',refresh:'Atualizar ordens',empty:'Nenhuma ordem enviada.',wait:'Enviando…',error:'Não foi possível concluir',ready:'ORDENS TEST DISPONÍVEIS',unavailable:'ORDENS TEST INDISPONÍVEIS',placeholder:'Descreva a tarefa de análise'}:locale.startsWith('es')?{title:'Órdenes TEST · Dirección ejecutiva',hint:'Análisis textual experimental. Una orden por día UTC. Coste y consumo total no verificados.',send:'Enviar orden',refresh:'Actualizar órdenes',empty:'Sin órdenes enviadas.',wait:'Enviando…',error:'No se pudo completar',ready:'ÓRDENES TEST DISPONIBLES',unavailable:'ÓRDENES TEST NO DISPONIBLES',placeholder:'Describe la tarea de análisis'}:{title:'TEST orders · Executive direction',hint:'Experimental text analysis. One order per UTC day. Total cost and usage unverified.',send:'Send order',refresh:'Refresh orders',empty:'No submitted orders.',wait:'Sending…',error:'Request unsuccessful',ready:'TEST ORDERS AVAILABLE',unavailable:'TEST ORDERS UNAVAILABLE',placeholder:'Describe the analysis task'}
 type Order={id:string;state:string;prompt:string;response?:string|null;last_error?:string|null;created_at:string;independent_review?:{evaluator_version:string;reviewed_at:string;evaluation:{functional_status:string;controls?:number;reasons?:string[];method?:string}}|null;evaluation?:{functional_status?:string|null;judge_version?:string|null;functional_review?:{profile?:string;controls?:number;reasons?:string[];contract_coverage?:boolean}|null;context_records?:{key:string;revision:number}[]|null;specialist_tokens?:number|null;acceptance_profile?:string|null;quality_evidence?:{criteria_present?:boolean;numbered_controls?:number;requires_independent_review?:boolean}|null;delegation_verified?:boolean|null;lead_tokens?:number|null;cache_read_tokens?:number|null;accounting_status?:string|null;cost_policy?:string|null;cost_usd?:number|null;context_version?:string|null}|null}
 type Plan={request_id:string;prompt:string;created_at:string;plan:{version:string;mode:string;status:string;execution_authorized:false;tasks:{task_key:string;department_id:number;agent_key:string;catalog_state:string;depends_on:string[];profile?:{key:string;revision:number}|null;status:string}[]}}
 const[plans,setPlans]=useState<Plan[]>([])
 const[planBusy,setPlanBusy]=useState(false)
 const[planError,setPlanError]=useState('')
 const[planRequestId,setPlanRequestId]=useState('')
 const[orders,setOrders]=useState<Order[]>([])
 const[ordersReady,setOrdersReady]=useState(false)
 const[orderBusy,setOrderBusy]=useState(false)
 const[orderError,setOrderError]=useState('')
 const[message,setMessage]=useState('')
 const[requestId,setRequestId]=useState('')
 const requestOrders=async(method:'GET'|'POST',body?:{request_id:string;prompt:string},route:'orders'|'plans'='orders')=>{
  const {data}=await supabase.auth.getSession()
  const token=data.session?.access_token
  if(!token||!HIVE_CONSOLE_ENDPOINT)throw new Error('AUTH_REQUIRED')
  const response=await fetch(HIVE_CONSOLE_ENDPOINT+'/api/hive/'+route,{method,headers:{authorization:'Bearer '+token,'content-type':'application/json'},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(25000),cache:'no-store',redirect:'error'})
  const result=await response.json()
  if(!response.ok)throw new Error(typeof result.code==='string'?result.code:'ORDER_UNAVAILABLE')
  return result
 }
 const refreshPlans=async()=>{try{const result=await requestOrders('GET',undefined,'plans');if(result.environment!=='TEST'||!Array.isArray(result.plans))throw new Error('INVALID_PLAN');setPlans(result.plans);setPlanError('')}catch(e){setPlanError(e instanceof Error?e.message:'UNAVAILABLE')}}
 const submitPlan=async()=>{if(planBusy||!message.trim())return;setPlanBusy(true);setPlanError('');const id=planRequestId||crypto.randomUUID();setPlanRequestId(id);try{await requestOrders('POST',{request_id:id,prompt:message.trim()},'plans');setPlanRequestId('');await refreshPlans()}catch(e){setPlanError(e instanceof Error?e.message:'UNAVAILABLE')}finally{setPlanBusy(false)}}
 const refreshOrders=async()=>{try{const data=await requestOrders('GET');if(data.environment!=='TEST'||!Array.isArray(data.orders))throw new Error('INVALID');setOrders(data.orders);setOrdersReady(true);setOrderError('')}catch(e){setOrdersReady(false);setOrderError(e instanceof Error?e.message:'UNAVAILABLE')}}
 const submitOrder=async()=>{if(orderBusy||!ordersReady||!message.trim())return;setOrderBusy(true);setOrderError('');const id=requestId||crypto.randomUUID();setRequestId(id);try{await requestOrders('POST',{request_id:id,prompt:message.trim()});setMessage('');setRequestId('');await refreshOrders();setAttempt(n=>n+1)}catch(e){setOrderError(e instanceof Error?e.message:'UNAVAILABLE')}finally{setOrderBusy(false)}}
 const[tab,setTab]=useState<Tab>('overview')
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
  </nav>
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
   <div className="ugo-hive-chat-empty">{orders.length===0?<p>{ui.empty}</p>:orders.map(order=><article key={order.id}><strong>{order.state}</strong><p style={{whiteSpace:'pre-wrap'}}>{order.prompt}</p>{order.response?<p style={{whiteSpace:'pre-wrap'}}>{order.response}</p>:null}{order.evaluation&&<div style={{borderTop:'1px solid currentColor',paddingTop:8,marginTop:8,fontSize:13,lineHeight:1.6}}><div>{locale.startsWith('pt')?'Qualidade funcional':locale.startsWith('es')?'Calidad funcional':'Functional quality'}: <strong style={{display:'inline-block',padding:'2px 8px',borderRadius:6,border:'1px solid currentColor',background:order.evaluation.functional_status==='INCORRECT'?'#7f1d1d':order.evaluation.functional_status==='VERIFIED'?'#14532d':['INCOMPLETE','BLOCKED','REVIEW_REQUIRED'].includes(order.evaluation.functional_status||'')?'#713f12':'#334155',color:'#fff'}}>{order.evaluation.functional_status||'NOT_EVALUATED'}</strong></div>{order.evaluation.judge_version&&<div>Judge: {order.evaluation.judge_version}</div>}{order.evaluation.functional_review?.profile&&<div>{locale.startsWith('pt')?'Perfil':locale.startsWith('es')?'Perfil':'Profile'}: {order.evaluation.functional_review.profile}</div>}{order.evaluation.functional_review?.reasons?.length?<div><strong>{locale.startsWith('pt')?'Motivos da avaliação':locale.startsWith('es')?'Motivos de evaluación':'Review reasons'}:</strong><ul>{order.evaluation.functional_review.reasons.map((reason,i)=><li key={i}>{reason}</li>)}</ul></div>:null}{order.evaluation.context_records?.length?<div>{locale.startsWith('pt')?'Fontes de contexto':locale.startsWith('es')?'Fuentes de contexto':'Context sources'}: {order.evaluation.context_records.map(r=>r.key+'@'+r.revision).join(', ')}</div>:null}<div>{locale.startsWith('pt')?'Tokens do especialista':locale.startsWith('es')?'Tokens del especialista':'Specialist tokens'}: {order.evaluation.specialist_tokens??(locale.startsWith('pt')?'Desconhecido':locale.startsWith('es')?'Desconocido':'Unknown')}</div>{order.evaluation.context_version&&<div>Context: {order.evaluation.context_version}</div>}{order.evaluation.delegation_verified===true&&<div>{locale.startsWith('pt')?'Delegação verificada':locale.startsWith('es')?'Delegación verificada':'Delegation verified'}</div>}{order.evaluation.quality_evidence&&<div>QA: {order.evaluation.functional_review?.controls??Math.min(3,new Set(Array.from((order.response||'').matchAll(/^\s*(?:#{1,6}\s*)?(?:\*\*)?CONTROL\s+([1-3])\b/gim),m=>m[1])).size)}/3 · {locale.startsWith('pt')?'Revisão independente necessária':locale.startsWith('es')?'Revisión independiente necesaria':'Independent review required'}</div>}<div>{locale.startsWith('pt')?'Tokens do líder':locale.startsWith('es')?'Tokens del líder':'Lead tokens'}: {order.evaluation.lead_tokens??'—'} · Cache: {order.evaluation.cache_read_tokens??'—'}</div><div>{locale.startsWith('pt')?'Custo total':locale.startsWith('es')?'Coste total':'Total cost'}: {order.evaluation.cost_usd==null?(locale.startsWith('pt')?'Desconhecido':locale.startsWith('es')?'Desconocido':'Unknown'):`USD ${order.evaluation.cost_usd}`} · {order.evaluation.accounting_status||'—'}</div></div>}{order.independent_review&&<section style={{background:'#182337',color:'#f8fafc',padding:12,border:'1px solid #64748b',borderRadius:8,marginTop:12}}><strong>{locale.startsWith('pt')?'Reavaliação independente':locale.startsWith('es')?'Reevaluación independiente':'Independent reassessment'}</strong><div>{locale.startsWith('pt')?'Veredito posterior':locale.startsWith('es')?'Veredicto posterior':'Subsequent verdict'}: <strong style={{color:order.independent_review.evaluation.functional_status==='INCORRECT'?'#fca5a5':'#f8fafc'}}>{order.independent_review.evaluation.functional_status}</strong></div><div>Judge {order.independent_review.evaluator_version.split(':')[0]} · {order.independent_review.reviewed_at}</div>{order.independent_review.evaluation.controls!=null&&<div>QA: {order.independent_review.evaluation.controls}/3</div>}{order.independent_review.evaluation.reasons?.map((reason,i)=><div key={i}>{reason}</div>)}<small>{locale.startsWith('pt')?'Resultado original preservado':locale.startsWith('es')?'Resultado original preservado':'Original result preserved'}</small></section>}{order.last_error?<small>{order.last_error}</small>:null}</article>)}</div>
   <label htmlFor="ugo-hive-message">{tr.message}</label><textarea id="ugo-hive-message" placeholder={ui.placeholder} disabled={!ordersReady||orderBusy} rows={3} maxLength={2000} value={message} onChange={e=>{setMessage(e.target.value);setRequestId('');setPlanRequestId('')}}/>
   <button type="button" disabled={!ordersReady||orderBusy||!message.trim()||live?.emergency.stop===true} onClick={()=>void submitOrder()}>{orderBusy?ui.wait:ui.send}</button>
   <button type="button" disabled={orderBusy} onClick={()=>void refreshOrders()}>{ui.refresh}</button>
   <section style={{background:'#182337',color:'#f8fafc',padding:16,border:'1px solid #64748b',borderRadius:8,marginTop:12}}>
    <h3>{locale.startsWith('pt')?'Planejamento departamental':locale.startsWith('es')?'Planificación departamental':'Department planning'}</h3>
    <p>{locale.startsWith('pt')?'Somente planejamento. Nenhum agente será executado.':locale.startsWith('es')?'Solo planificación. No se ejecutará ningún agente.':'Planning only. No agents will execute.'}</p>
    <button type="button" disabled={planBusy||!message.trim()||!ordersReady} onClick={()=>void submitPlan()}>{planBusy?ui.wait:locale.startsWith('pt')?'Gerar plano':locale.startsWith('es')?'Generar plan':'Generate plan'}</button>
    <button type="button" disabled={planBusy} onClick={()=>void refreshPlans()}>{locale.startsWith('pt')?'Atualizar planos':locale.startsWith('es')?'Actualizar planes':'Refresh plans'}</button>
    {planError&&<p role="alert">{planError}</p>}
    {plans.map(p=><article key={p.request_id} style={{background:'#26354b',color:'#f8fafc',padding:12,marginTop:12,borderRadius:6}}><strong>{p.plan.status} · PLAN_ONLY</strong><p>{p.prompt}</p><small>{p.plan.version} · {p.created_at}</small><p>{locale.startsWith('pt')?'Execução não autorizada':locale.startsWith('es')?'Ejecución no autorizada':'Execution not authorized'}</p>{p.plan.tasks.map(t=><div key={t.task_key} style={{borderTop:'1px solid #64748b',padding:'8px 0'}}><strong>D{t.department_id} · {live?.departments.find(d=>d.id===t.department_id)?.name??t.task_key}</strong><div>{t.agent_key} · {t.catalog_state}</div><div>{locale.startsWith('pt')?'Dependências':locale.startsWith('es')?'Dependencias':'Dependencies'}: {t.depends_on.join(', ')||'—'}</div><small>{t.profile?t.profile.key+'@'+t.profile.revision:'—'} · {t.status}</small></div>)}</article>)}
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
   <p><small>{tr.sourceLabel}: {HIVE_CATALOG.source} · {tr.snapshotLabel}: {HIVE_CATALOG.capturedAt} · {HIVE_CATALOG.environment} · {HIVE_CATALOG.departments.length} · {HIVE_CATALOG.totalAgents} {tr.agentsLabel} · {HIVE_CATALOG.disabledAgents} {tr.disabledAgents}</small></p>
   <div className="ugo-hive-agents">{HIVE_CATALOG.departments.map(department=><article key={department.id}>
    <strong>D{department.id} · {department.name}</strong>
    <span>{department.agents} {tr.agentsLabel} · {tr.executionUnverified}</span>
    <small>{department.focus}</small>
   </article>)}</div>
  </section>}
 </div>
}
