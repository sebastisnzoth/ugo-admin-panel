import{LanguageSelector}from'../i18n/LanguageSelector'
import React,{useCallback,useEffect,useMemo,useRef,useState}from'react'
import{supabase}from'../lib/supabase'
import{useLocale,LocalizedText}from'../i18n/locale'
import{AdminHomeStitch}from'./AdminHomeStitch'
import{AdminUsersPanel}from'./AdminUsersPanel'
import{AdminProviderVerificationPanel}from'./AdminProviderVerificationPanel'
import{PixReconciliationPanel}from'./PixReconciliationPanel'
import{WhatsAppAdminInbox}from'./WhatsAppAdminInbox'
import{ServiceHistoryPanel}from'./ServiceHistoryPanel'
import{AdminServicesPro}from'./AdminServicesPro'
import{AdminAlertsDecisionCenter,AdminDisputesDecisionCenter}from'./AdminDecisionCenter'
import{AdminSystemSettings}from'./AdminSystemSettings'
import{AdminReportsCenter}from'./AdminReportsCenter'
import{AdminFinancePanel}from'./AdminFinancePanel'
import{SuperAdminCommandCenter}from'./SuperAdminCommandCenter'
import{HiveConsole}from'./HiveConsole'
import{
 AdminOverviewNative,AdminMapNative,AdminScoutNative,
 AdminDocumentsNative,AdminKycNative,AdminImportNative,AdminTariffsNative,
 AdminCategoriesNative,AdminNotificationsNative
}from'./AdminNativeModules'
import{UserGoogleCalendarConnect}from'./UserGoogleCalendarConnect'
import'./admin-phase2.css'
import'./admin-operations-menu.css'
import'./admin-uiux-final.css'
import'./admin-responsive-hardening.css'

type Section='home'|'operations'|'people'|'finance'|'settings'|'superadmin'|'hive'
type OperationView='overview'|'map'|'services'|'alerts'|'disputes'|'scout'|'history'|'messages'
type PeopleView='users'|'providers'|'verification'|'documents'|'kyc'|'import'
type FinanceView='pix'|'vault'|'tariffs'
type SettingsView='categories'|'analytics'|'notifications'|'reports'|'system'
type AdminRole='admin'|'superadmin'
type HugoUiAction={type:'navigate'|'open_service'|'refresh'|'map_filter';target?:string;service_id?:string;service_number?:number;status?:string;category?:string|null;zone?:string|null;place?:string|null;radius_m?:number|null;show_providers?:boolean|null;show_clients?:boolean|null}
type Metrics={active:number;online:number;users:number;pendingProviders:number;pendingPix:number;pendingDebtReconciliations:number;completedToday:number}
type GmailStatus={configured:boolean;connected:boolean;email:string|null;updatedAt:string|null}
const empty:Metrics={active:0,online:0,users:0,pendingProviders:0,pendingPix:0,pendingDebtReconciliations:0,completedToday:0}

function AdminGoogleCalendarSettings(){
 const[token,setToken]=useState('')
 useEffect(()=>{let active=true;void supabase.auth.getSession().then(({data})=>{if(active)setToken(data.session?.access_token||'')});const{data:{subscription}}=supabase.auth.onAuthStateChange((_event,session)=>{if(active)setToken(session?.access_token||'')});return()=>{active=false;subscription.unsubscribe()}},[])
 return token?<UserGoogleCalendarConnect accessToken={token}/>:null
}
export function AdminPhase2(){
 const{t,locale}=useLocale()
 const[logoutError,setLogoutError]=useState('')
 const initialParams=useMemo(()=>new URLSearchParams(window.location.search),[])
 const[section,setSection]=useState<Section>(()=>{const v=initialParams.get('section');return(['home','operations','people','finance','settings','superadmin','hive'] as Section[]).includes(v as Section)?v as Section:'home'})
 const[operationView,setOperationView]=useState<OperationView>(()=>{const v=initialParams.get('view');return(['overview','map','services','alerts','disputes','scout','history','messages'] as OperationView[]).includes(v as OperationView)?v as OperationView:'overview'})
 const[peopleView,setPeopleView]=useState<PeopleView>(()=>{const v=initialParams.get('view');return(['users','providers','verification','documents','kyc','import'] as PeopleView[]).includes(v as PeopleView)?v as PeopleView:'users'})
 const[financeView,setFinanceView]=useState<FinanceView>(()=>{const v=initialParams.get('view');return(['pix','vault','tariffs'] as FinanceView[]).includes(v as FinanceView)?v as FinanceView:'pix'})
 const[settingsView,setSettingsView]=useState<SettingsView>(()=>{const v=initialParams.get('view');return(['categories','analytics','notifications','reports','system'] as SettingsView[]).includes(v as SettingsView)?v as SettingsView:'categories'})
 const[selectedServiceId,setSelectedServiceId]=useState<string|null>(null)
 const[hugoVoiceActive]=useState(false)
 const[adminRole,setAdminRole]=useState<AdminRole|null>(null),[roleError,setRoleError]=useState('')
 const[metrics,setMetrics]=useState<Metrics>(empty),[loading,setLoading]=useState(true),[updated,setUpdated]=useState<Date|null>(null),[metricsError,setMetricsError]=useState(''),[liveStatus,setLiveStatus]=useState<'connecting'|'live'|'degraded'>('connecting'),[channelEpoch,setChannelEpoch]=useState(0)
 const metricsRequestGeneration=useRef(0)
 const[gmail,setGmail]=useState<GmailStatus>({configured:false,connected:false,email:null,updatedAt:null}),[gmailBusy,setGmailBusy]=useState(false),[gmailMessage,setGmailMessage]=useState('')
 const isSuperAdmin=adminRole==='superadmin'
 const goToSuperAdmin=useCallback(()=>{if(isSuperAdmin){setSection('superadmin');const url=new URL(window.location.href);url.searchParams.set('app','admin');url.searchParams.set('auth','1');url.searchParams.set('section','superadmin');url.searchParams.set('tab','autonomy');window.history.replaceState({},'',url.toString());return}const url=new URL(window.location.href);url.searchParams.set('app','admin');url.searchParams.set('auth','1');url.searchParams.set('section','superadmin');url.searchParams.set('tab','autonomy');window.location.assign(url.toString())},[isSuperAdmin])
 useEffect(()=>{let active=true;(async()=>{try{const{data:{session},error:sessionError}=await supabase.auth.getSession();const user=session?.user;if(sessionError||!user)throw sessionError||new Error('Sesión Admin requerida.');const adminDb=supabase as any;const{data,error}=await adminDb.from('usuarios').select('tipo,activo').eq('id',user.id).maybeSingle();if(error)throw error;const role=String(data?.tipo||'');if(!data?.activo||!['admin','superadmin'].includes(role))throw new Error('Acceso administrativo no autorizado.');if(active)setAdminRole(role as AdminRole)}catch(error){if(active){setAdminRole(null);setRoleError(error instanceof Error?error.message:'No pudimos validar el rol administrativo.')}}})();return()=>{active=false}},[])
 useEffect(()=>{if((section==='superadmin'||section==='hive')&&adminRole&&!isSuperAdmin)setSection('home')},[section,adminRole,isSuperAdmin])
 const load=useCallback(async(options?:{silent?:boolean})=>{
  const generation=++metricsRequestGeneration.current
  if(!options?.silent)setLoading(true)
  setMetricsError('')
  const db=supabase as any,today=new Date();today.setHours(0,0,0,0)
  const activeStates=['buscando','ofrecido','asignado','en_camino','llegado','en_progreso','esperando_aprobacion']
  try{
   const results=await Promise.all([
    db.from('servicios').select('id',{count:'exact',head:true}).eq('ambiente','real').in('estado',activeStates),
    db.from('perfiles_proveedor').select('usuario_id',{count:'exact',head:true}).eq('online',true).eq('disponible',true),
    db.from('usuarios').select('id',{count:'exact',head:true}).eq('activo',true),
    db.from('perfiles_proveedor').select('usuario_id',{count:'exact',head:true}).in('estado_verificacion',['registrado','pendiente']),
    db.from('pagos').select('id',{count:'exact',head:true}).eq('ambiente','real').eq('metodo','pix_direto').eq('estado','pendiente').not('pix_informado_at','is',null),
    db.from('deudas_ugo_proveedor').select('id',{count:'exact',head:true}).eq('ambiente','real').eq('estado','informado').gt('saldo_pendiente',0),
    db.from('servicios').select('id',{count:'exact',head:true}).eq('ambiente','real').eq('estado','completado').gte('completado_at',today.toISOString()),
   ])
   const failed=results.find(result=>result?.error)
   if(failed?.error)throw failed.error
   const[{count:active},{count:online},{count:users},{count:pendingProviders},{count:pendingPix},{count:pendingDebtReconciliations},{count:completedToday}]=results
   if(generation!==metricsRequestGeneration.current)return
   setMetrics({active:active??0,online:online??0,users:users??0,pendingProviders:pendingProviders??0,pendingPix:pendingPix??0,pendingDebtReconciliations:pendingDebtReconciliations??0,completedToday:completedToday??0})
   setUpdated(new Date())
  }catch(error){
   console.warn('UGO Admin metrics unavailable',error)
   if(generation===metricsRequestGeneration.current)
    setMetricsError('No pudimos actualizar los indicadores. Conservamos los últimos datos válidos para no mostrar ceros falsos.')
  }finally{if(!options?.silent)setLoading(false)}
 },[])
 useEffect(()=>{
  let alive=true
  // Collapse bursts of change events: avoid five overlapping seven-query
  // requests per event, which caused stale KPI writes and excess TEST load.
  let initialSyncTimer:number|undefined,trailingSyncTimer:number|undefined
  const sync=()=>{
   if(!alive)return
   if(initialSyncTimer!==undefined)window.clearTimeout(initialSyncTimer)
   if(trailingSyncTimer!==undefined)window.clearTimeout(trailingSyncTimer)
   initialSyncTimer=window.setTimeout(()=>{
    initialSyncTimer=undefined
    if(alive)void load({silent:true})
   },150)
   trailingSyncTimer=window.setTimeout(()=>{
    trailingSyncTimer=undefined
    if(alive)void load({silent:true})
   },2000)
  }
  const onOnline=()=>{setLiveStatus('connecting');sync()}
  const onVisibility=()=>{if(document.visibilityState==='visible')sync()}
  window.addEventListener('online',onOnline)
  document.addEventListener('visibilitychange',onVisibility)
  void load()
  const ch=supabase.channel(`ugo-admin-phase2-${channelEpoch}`)
   .on('postgres_changes',{event:'*',schema:'public',table:'servicios'},sync)
   .on('postgres_changes',{event:'*',schema:'public',table:'servicio_estado_eventos'},sync)
   .on('postgres_changes',{event:'*',schema:'public',table:'perfiles_proveedor'},sync)
   .on('postgres_changes',{event:'*',schema:'public',table:'pagos'},sync)
   .on('postgres_changes',{event:'*',schema:'public',table:'usuarios'},sync)
   .on('postgres_changes',{event:'*',schema:'public',table:'deudas_ugo_proveedor'},sync)
   .subscribe(status=>{
    if(!alive)return
    if(status==='SUBSCRIBED'){setLiveStatus('live');sync();return}
    if(status==='CHANNEL_ERROR'||status==='TIMED_OUT'||status==='CLOSED'){setLiveStatus('degraded');window.setTimeout(()=>{if(alive)setChannelEpoch(v=>v+1)},1500)}
   })
  const fallback=window.setInterval(()=>{if(document.visibilityState==='visible'&&alive)void load({silent:true})},10000)
  return()=>{alive=false;window.clearInterval(fallback);if(initialSyncTimer!==undefined)window.clearTimeout(initialSyncTimer);if(trailingSyncTimer!==undefined)window.clearTimeout(trailingSyncTimer);window.removeEventListener('online',onOnline);document.removeEventListener('visibilitychange',onVisibility);void supabase.removeChannel(ch)}
 },[channelEpoch,load])
 const adminToken=useCallback(async(force=false)=>{const result=force?await supabase.auth.refreshSession():await supabase.auth.getSession(),token=result.data.session?.access_token;if(result.error||!token)throw new Error('Sesión Admin vencida.');return token},[])
 const loadGmail=useCallback(async()=>{try{const request=(token:string)=>fetch('/api/scout/gmail',{headers:{Authorization:`Bearer ${token}`}});let r=await request(await adminToken());if(r.status===401)r=await request(await adminToken(true));const p=await r.json().catch(()=>({}));// Lectura de estado, no una acción: si el servicio privilegiado de Gmail no está disponible (503) esto NO debe pintar un aviso global en el panel. El error real se muestra cuando el operador pulsa conectar (abajo) y sólo en la pantalla de Scout.
if(!r.ok)return;setGmail({configured:Boolean(p.configured),connected:Boolean(p.connected),email:p.email||null,updatedAt:p.updatedAt||null});setGmailMessage(current=>current==='Gmail conectado correctamente.'?current:'')}catch{/* estado cosmético; la acción sí informa su error */}}, [adminToken])
 const gmailAction=useCallback(async(body:Record<string,unknown>)=>{const request=async(token:string)=>fetch('/api/scout/gmail',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${token}`},body:JSON.stringify(body)});let r=await request(await adminToken());if(r.status===401)r=await request(await adminToken(true));const p=await r.json().catch(()=>({}));if(!r.ok)throw new Error(p.error||`Gmail respondió HTTP ${r.status}`);return p},[adminToken])
 const connectGmail=useCallback(async()=>{if(gmailBusy)return;if(gmail.connected){setSection('operations');setOperationView('scout');return}setGmailBusy(true);setGmailMessage('');try{const p=await gmailAction({action:'start'});if(!p.url)throw new Error('Google no devolvió la URL de autorización.');window.location.assign(String(p.url))}catch(error){setGmailMessage(error instanceof Error?error.message:'No se pudo conectar Gmail.');setGmailBusy(false)}},[gmailBusy,gmail.connected,gmailAction])
 // El estado de Gmail pertenece a Scout: se consulta al entrar ahí, no al abrir el panel ni al
 // navegar Hive. Antes corría en cada montaje y, sin service key configurada, dejaba el aviso
 // «Servicio temporalmente no disponible» sobre todas las pantallas del Super Admin.
 useEffect(()=>{if(adminRole&&section==='operations'&&operationView==='scout')void loadGmail()},[adminRole,section,operationView,loadGmail])
 useEffect(()=>{const params=new URLSearchParams(window.location.search),result=params.get('scout_gmail');if(result==='connected'){setGmailMessage('Gmail conectado correctamente.');void loadGmail()}else if(result==='error')setGmailMessage('Google no pudo completar la conexión de Gmail.');if(result){params.delete('scout_gmail');const query=params.toString();window.history.replaceState({},'',`${window.location.pathname}${query?`?${query}`:''}${window.location.hash}`)}},[loadGmail])
 const title=useMemo(()=>({home:'Inicio',operations:'Operaciones',people:'Personas',finance:'Finanzas',settings:'Configuración',superadmin:'Super Admin'}[section]),[section])
 const pendingTotal=metrics.pendingProviders+metrics.pendingPix+metrics.pendingDebtReconciliations
 const sectionContext=section==='operations'?operationView:section==='people'?peopleView:section==='finance'?financeView:section==='settings'?settingsView:section
 useEffect(()=>{const url=new URL(window.location.href);const currentSection=(url.searchParams.get('section')||'home') as Section;const defaultView=currentSection==='operations'?'overview':currentSection==='people'?'users':currentSection==='finance'?'pix':currentSection==='settings'?'categories':'';const currentView=url.searchParams.get('view')||defaultView;const nested=['operations','people','finance','settings'].includes(section);if(currentSection===section&&(!nested||currentView===sectionContext))return;url.searchParams.set('app','admin');url.searchParams.set('auth','1');url.searchParams.set('section',section);if(nested)url.searchParams.set('view',sectionContext);else url.searchParams.delete('view');window.history.replaceState({},'',url.toString())},[section,sectionContext])
 const opMeta:Record<OperationView,{eyebrow:string;title:string}>={overview:{eyebrow:'RESUMEN OPERATIVO',title:'Estado general de la operación'},map:{eyebrow:'MAPA EN VIVO',title:'Proveedores y servicios sobre el territorio'},services:{eyebrow:'SERVICIOS',title:'Pedidos y trabajos activos'},alerts:{eyebrow:'ALERTAS',title:'Eventos que requieren atención'},disputes:{eyebrow:'DISPUTAS',title:'Conflictos y resoluciones'},scout:{eyebrow:'SCOUT UGO',title:'Prospección y detección de oportunidades'},history:{eyebrow:'HISTORIAL',title:'Trazabilidad completa de UGO'},messages:{eyebrow:'MENSAJES',title:'WhatsApp y atención operativa'}}
 const openPeople=(view:PeopleView)=>{setSection('people');setPeopleView(view)}
 const openFinance=(view:FinanceView)=>{setSection('finance');setFinanceView(view)}
 const openService=(serviceId:string)=>{setSelectedServiceId(serviceId);setSection('operations');setOperationView('services')}
 const applyHugoNavigation=useCallback((target:string)=>{
  if(target==='home'){setSection('home');return}
  if(target==='superadmin'){if(isSuperAdmin)setSection('superadmin');return}
  const[group,view]=target.split(':')
  if(group==='operations'&&['overview','map','services','alerts','disputes','scout','history','messages'].includes(view)){setSection('operations');setOperationView(view as OperationView);return}
  if(group==='people'&&['users','verification','documents','kyc','import'].includes(view)){setSection('people');setPeopleView(view as PeopleView);return}
  if(group==='finance'&&['pix','vault','tariffs'].includes(view)){setSection('finance');setFinanceView(view as FinanceView);return}
  if(group==='settings'&&['categories','analytics','notifications','reports','system'].includes(view)){setSection('settings');setSettingsView(view as SettingsView)}
 },[isSuperAdmin])
 const runHugoAction=useCallback(async(action:HugoUiAction)=>{
  if(action.type==='refresh'){await load();return}
  if(action.type==='navigate'){if(action.target)applyHugoNavigation(action.target);return}
  if(action.type==='open_service'){
   if(action.service_id){openService(action.service_id);return}
   const number=Number(action.service_number);if(!Number.isFinite(number))return
   const{data,error}=await(supabase as any).from('servicios').select('id,numero').eq('numero',number).order('created_at',{ascending:false}).limit(1).maybeSingle()
   if(!error&&data?.id)openService(String(data.id))
   return
  }
  if(action.type==='map_filter'){
   setSection('operations');setOperationView('map')
   window.setTimeout(()=>window.dispatchEvent(new CustomEvent('ugo:admin:map-command',{detail:action})),120)
  }
 },[applyHugoNavigation,load])
 useEffect(()=>{const handler=(event:Event)=>{const action=(event as CustomEvent<HugoUiAction>).detail;if(action?.type)void runHugoAction(action)};window.addEventListener('ugo:admin:hugo-action',handler as EventListener);return()=>window.removeEventListener('ugo:admin:hugo-action',handler as EventListener)},[runHugoAction])
 const nativeWrap=(node:React.ReactNode)=><div className="ugo-admin2-native-module">{node}</div>
 const current=(value:boolean):'page'|undefined=>value?'page':undefined
 return <div className={`ugo-admin2${section==='home'?' ugo-admin-stitch':''}`}>
  <aside className="ugo-admin2-sidebar"><div className="ugo-admin2-brand"><span>U.GO</span><small>{t('adminShell.controlCenter')}</small></div><nav aria-label={t('admin.navAdmin')}>
   <button aria-current={current(section==='home')} className={section==='home'?'active':''} onClick={()=>setSection('home')}><b>⌂</b><span >{t('admin.navHome')}</span></button>
   <button aria-current={current(section==='operations')} className={section==='operations'?'active':''} onClick={()=>setSection('operations')}><b>◎</b><span >{t('admin.navOperations')}</span>{metrics.active>0&&<em>{metrics.active}</em>}</button>
   <button aria-current={current(section==='people')} className={section==='people'?'active':''} onClick={()=>setSection('people')}><b>♙</b><span >{t('admin.navPeople')}</span>{metrics.pendingProviders>0&&<em>{metrics.pendingProviders}</em>}</button>
   <button aria-current={current(section==='finance')} className={section==='finance'?'active':''} onClick={()=>setSection('finance')}><b>◫</b><span >{t('admin.navFinance')}</span>{metrics.pendingPix+metrics.pendingDebtReconciliations>0&&<em>{metrics.pendingPix+metrics.pendingDebtReconciliations}</em>}</button>
   <button aria-label={t('admin.navSettings')} aria-current={current(section==='settings')} className={section==='settings'?'active':''} onClick={()=>setSection('settings')}><b>⚙</b><span >{t('admin.navSettings')}</span></button>
   {isSuperAdmin&&<button data-testid="admin-superadmin-nav" aria-current={current(section==='superadmin')} className={section==='superadmin'?'active':''} onClick={goToSuperAdmin}><b>◉</b><span><LocalizedText id="screen.admin_users.18"/></span></button>}
   {isSuperAdmin&&<button aria-current={current(section==='hive')} className={section==='hive'?'active':''} onClick={()=>{setSection('hive');const url=new URL(window.location.href);url.searchParams.set('app','admin');url.searchParams.set('auth','1');url.searchParams.set('section','hive');url.searchParams.delete('tab');window.history.replaceState({},'',url.toString())}}><b>◇</b><span>UGO Hive</span></button>}
  </nav><div className={`ugo-admin2-status${metricsError||roleError?' degraded':''}`}><i/>{roleError?t('adminPhase2.roleUnverified'):metricsError?t('adminPhase2.dataDegraded'):liveStatus==='live'?t('adminPhase2.live'):liveStatus==='connecting'?t('adminPhase2.connecting'):t('adminPhase2.degraded')}<small>{roleError?t('adminPhase2.roleUnverified'):metricsError?t('adminPhase2.retryRefresh'):updated?t('adminPhase2.synced',{time:updated.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}):t('adminPhase2.syncing')}</small></div></aside>
  <main className={`ugo-admin2-main${hugoVoiceActive?' hugo-voice-active':''}`}><header><div><small>UGO · {isSuperAdmin?t("admin.superAdmin"):'ADMIN'}</small><h1>{title}</h1></div><div className="ugo-admin2-head-actions">{logoutError&&<span role="alert">{logoutError}</span>}<LanguageSelector/><button type="button" onClick={async()=>{const {error}=await supabase.auth.signOut({scope:'local'});if(error){setLogoutError(error.message);return}window.location.replace(`${window.location.pathname}?app=admin&auth=1`)}} aria-label={t("ugoUserEdit.logout")} title={t("ugoUserEdit.logout")}>↪ {t("ugoUserEdit.logout")}</button><button type="button" className={`ugo-admin2-gmail${gmail.connected?' connected':''}`} onClick={()=>void connectGmail()} disabled={gmailBusy} title={gmail.connected?'Abrir Scout con Gmail conectado':gmail.configured?'Conectar cuenta Gmail para invitaciones Scout':'Configurar OAuth de Google para Gmail Scout'}><i/>{gmailBusy?t("admin.dashboard.connecting"):gmail.connected?`Gmail · ${gmail.email||'conectado'}`:t("uiCopy.expression2")}</button><button className="ugo-admin2-refresh" onClick={()=>void load()} disabled={loading}>{loading?t('admin.refreshing'):'↻ '+t('admin.refresh')}</button></div></header>
   <section className="ugo-admin2-contextbar" aria-label={t('adminShell.panelStatus')}>
    <div><span className={`ugo-admin2-live-status ${liveStatus}`}><i/>{liveStatus==='live'?t("uiCopy.expression101"):liveStatus==='connecting'?t("uiCopy.expression102"):t("uiCopy.expression103")}</span><small>{updated?`Última sincronización ${updated.toLocaleTimeString(locale,{hour:'2-digit',minute:'2-digit',second:'2-digit'})}`:t("uiCopy.expression104")}</small></div>
    <div className="ugo-admin2-context-kpis"><button type="button" onClick={()=>{setSection('operations');setOperationView('services')}}><strong>{metrics.active}</strong><span>{t('adminShell.active')}</span></button><button type="button" onClick={()=>openPeople('verification')} className={metrics.pendingProviders?'attention':''}><strong>{metrics.pendingProviders}</strong><span>KYC</span></button><button type="button" onClick={()=>openFinance('pix')} className={metrics.pendingPix?'attention':''}><strong>{metrics.pendingPix}</strong><span><LocalizedText id="screen.client_payment.6"/></span></button><button type="button" onClick={()=>openFinance('vault')} className={metrics.pendingDebtReconciliations?'attention':''}><strong>{metrics.pendingDebtReconciliations}</strong><span>{t('adminShell.commissions')}</span></button></div>
    <div className={`ugo-admin2-priority-signal ${pendingTotal?'attention':'ok'}`}><b>{pendingTotal}</b><span>{pendingTotal?t("uiCopy.expression105"):t("uiCopy.expression106")}</span></div>
   </section>
   {gmailMessage&&<div className={`ugo-admin2-gmail-message${gmail.connected?' ok':''}`} role="status"><span>{gmailMessage}</span><button type="button" onClick={()=>setGmailMessage('')}>×</button></div>}
   {metricsError&&<div className="ugo-admin2-metrics-error" role="alert"><div><strong>{t('adminShell.stale')}</strong><span>{metricsError}</span></div><button type="button" onClick={()=>void load()} disabled={loading}>{loading?t("clientOrder.retrying"):t("screen.admin_native.43")}</button></div>}
   {section==='home'&&<AdminHomeStitch metrics={metrics} loading={loading} onOpenServices={()=>{setSection('operations');setOperationView('services')}} onOpenService={openService} onOpenVerification={()=>openPeople('verification')} onOpenPix={()=>openFinance('pix')} onOpenDebtReconciliation={()=>openFinance('vault')}/>}
   {section==='operations'&&<section className="ugo-admin2-section"><div className="ugo-admin2-section-head"><div><small>{t('adminShell.operations')}</small><h2>{t('adminShell.operationsControl')}</h2></div><span>{metrics.active} {t('adminShell.realActive')}</span></div><div className="ugo-admin2-operations-menu" role="group" aria-label={t('adminShell.operationsMenu')}>
    <button aria-pressed={operationView==='overview'} className={operationView==='overview'?'active':''} onClick={()=>setOperationView('overview')}><b>◈</b><span>{t('adminShell.summary')}</span><small>{t('adminShell.generalStatus')}</small></button><button aria-pressed={operationView==='map'} className={operationView==='map'?'active':''} onClick={()=>setOperationView('map')}><b>🗺</b><span>{t('adminShell.map')}</span><small>{t('adminShell.liveOperations')}</small></button><button aria-pressed={operationView==='services'} className={operationView==='services'?'active':''} onClick={()=>setOperationView('services')}><b>⊞</b><span>{t('adminShell.services')}</span><small>{t('adminShell.activeOrders')}</small>{metrics.active>0&&<em>{metrics.active}</em>}</button><button aria-pressed={operationView==='alerts'} className={operationView==='alerts'?'active':''} onClick={()=>setOperationView('alerts')}><b>△</b><span>{t('adminShell.alerts')}</span><small>{t('adminShell.operationsAttention')}</small></button><button aria-pressed={operationView==='disputes'} className={operationView==='disputes'?'active':''} onClick={()=>setOperationView('disputes')}><b>⊘</b><span>{t('adminShell.disputes')}</span><small>{t('adminShell.openCases')}</small></button><button aria-pressed={operationView==='scout'} className={operationView==='scout'?'active':''} onClick={()=>setOperationView('scout')}><b>📡</b><span>{t('adminShell.scout')}</span><small>{t('adminShell.opportunities')}</small></button><button aria-pressed={operationView==='history'} className={operationView==='history'?'active':''} onClick={()=>setOperationView('history')}><b>▤</b><span>{t('adminShell.history')}</span><small>{t('adminShell.traceability')}</small></button><button aria-pressed={operationView==='messages'} className={operationView==='messages'?'active':''} onClick={()=>setOperationView('messages')}><b>◌</b><span>{t('adminShell.messages')}</span><small><LocalizedText id="screen.client_profile.14"/></small></button>
   </div><div className="ugo-admin2-operation-context"><small>{opMeta[operationView].eyebrow}</small><strong>{opMeta[operationView].title}</strong></div>
   {operationView==='overview'&&nativeWrap(<AdminOverviewNative/>)}{operationView==='map'&&nativeWrap(<AdminMapNative/>)}{operationView==='services'&&nativeWrap(<AdminServicesPro initialServiceId={selectedServiceId} onInitialServiceConsumed={()=>setSelectedServiceId(null)}/>)}{operationView==='alerts'&&nativeWrap(<AdminAlertsDecisionCenter onOpenService={openService}/>)}{operationView==='disputes'&&nativeWrap(<AdminDisputesDecisionCenter/>)}{operationView==='scout'&&nativeWrap(<AdminScoutNative/>)}{operationView==='history'&&<div className="ugo-admin2-history"><ServiceHistoryPanel role="admin" embedded/></div>}{operationView==='messages'&&<div className="ugo-admin2-inline-tool ugo-admin2-messages"><WhatsAppAdminInbox/></div>}</section>}
   {section==='people'&&<section className="ugo-admin2-section"><div className="ugo-admin2-section-head"><div><small>{t('adminShell.people')}</small><h2>{t('adminShell.customersProviders')}</h2></div><span>{metrics.pendingProviders} {t('adminShell.pendingVerifications')}</span></div><div className="ugo-admin2-submenu" role="group" aria-label={t('adminShell.peopleMenu')}><button aria-pressed={peopleView==='users'} className={peopleView==='users'?'active':''} onClick={()=>setPeopleView('users')}>{t('adminShell.users')}</button><button aria-pressed={peopleView==='verification'} className={peopleView==='verification'?'active':''} onClick={()=>setPeopleView('verification')}>{t('adminShell.verification')}{metrics.pendingProviders>0&&<em>{metrics.pendingProviders}</em>}</button><button aria-pressed={peopleView==='documents'} className={peopleView==='documents'?'active':''} onClick={()=>setPeopleView('documents')}>{t('adminShell.documents')}</button><button aria-pressed={peopleView==='kyc'} className={peopleView==='kyc'?'active':''} onClick={()=>setPeopleView('kyc')}>KYC</button><button aria-pressed={peopleView==='import'} className={peopleView==='import'?'active':''} onClick={()=>setPeopleView('import')}>{t('adminShell.import')}</button></div>{peopleView==='users'&&<div className="ugo-admin2-module-card"><AdminUsersPanel embedded canCreateOperator={isSuperAdmin}/></div>}{peopleView==='verification'&&<div className="ugo-admin2-module-card"><AdminProviderVerificationPanel/></div>}{peopleView==='documents'&&nativeWrap(<AdminDocumentsNative/>)}{peopleView==='kyc'&&nativeWrap(<AdminKycNative/>)}{peopleView==='import'&&nativeWrap(<AdminImportNative/>)}</section>}
   {section==='finance'&&<section className="ugo-admin2-section"><div className="ugo-admin2-section-head"><div><small>{t('adminShell.finance')}</small><h2>{t('adminShell.paymentsVaultRates')}</h2></div><span>{metrics.pendingPix} <LocalizedText id="screen.client_payment.6"/> {metrics.pendingDebtReconciliations} {t('adminShell.reconcileCommissions')}</span></div><div className="ugo-admin2-submenu" role="group" aria-label={t('adminShell.financeMenu')}><button aria-pressed={financeView==='pix'} className={financeView==='pix'?'active':''} onClick={()=>setFinanceView('pix')}><LocalizedText id="screen.client_payment.6"/>{metrics.pendingPix>0&&<em>{metrics.pendingPix}</em>}</button><button aria-pressed={financeView==='vault'} className={financeView==='vault'?'active':''} onClick={()=>setFinanceView('vault')}>{t('adminShell.vaultWithdrawals')}{metrics.pendingDebtReconciliations>0&&<em>{metrics.pendingDebtReconciliations}</em>}</button><button aria-pressed={financeView==='tariffs'} className={financeView==='tariffs'?'active':''} onClick={()=>setFinanceView('tariffs')}>{t('adminShell.rates')}</button></div>{financeView==='pix'&&<div className="ugo-admin2-module-card"><PixReconciliationPanel/></div>}{financeView==='vault'&&nativeWrap(<AdminFinancePanel embedded/>)}{financeView==='tariffs'&&nativeWrap(<AdminTariffsNative/>)}</section>}
   {section==='settings'&&<section className="ugo-admin2-section"><div className="ugo-admin2-section-head"><div><small>{t('adminShell.settings')}</small><h2>{t('adminShell.ugoSystem')}</h2></div></div><div className="ugo-admin2-submenu" role="group" aria-label={t('adminShell.settingsMenu')}><button aria-pressed={settingsView==='categories'} className={settingsView==='categories'?'active':''} onClick={()=>setSettingsView('categories')}>{t('adminShell.categories')}</button><button data-testid="admin-settings-analytics" aria-pressed={settingsView==='analytics'} className={settingsView==='analytics'?'active':''} onClick={()=>setSettingsView('analytics')}>{t('adminShell.analytics')}</button><button aria-pressed={settingsView==='notifications'} className={settingsView==='notifications'?'active':''} onClick={()=>setSettingsView('notifications')}>{t('adminShell.notifications')}</button><button aria-pressed={settingsView==='reports'} className={settingsView==='reports'?'active':''} onClick={()=>setSettingsView('reports')}>{t('adminShell.reports')}</button><button aria-pressed={settingsView==='system'} className={settingsView==='system'?'active':''} onClick={()=>setSettingsView('system')}>{t('adminShell.system')}</button></div>{settingsView==='categories'&&nativeWrap(<AdminCategoriesNative/>)}{settingsView==='analytics'&&nativeWrap(<AdminReportsCenter/>)}{settingsView==='notifications'&&nativeWrap(<AdminNotificationsNative/>)}{settingsView==='reports'&&nativeWrap(<AdminReportsCenter/>)}{settingsView==='system'&&nativeWrap(<><AdminSystemSettings/><AdminGoogleCalendarSettings/></>)}</section>}
   {section==='superadmin'&&isSuperAdmin&&<section className="ugo-admin2-section"><SuperAdminCommandCenter/></section>}
   {section==='hive'&&isSuperAdmin&&<section className="ugo-admin2-section"><HiveConsole/></section>}
  </main>
   
 </div>
}
