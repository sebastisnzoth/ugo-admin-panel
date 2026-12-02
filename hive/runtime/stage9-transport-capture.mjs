// Stage 9: capture only allowlisted structured tool-result metadata.
// No model prose, arguments, or requested profile may establish identity.
import {createHash} from 'node:crypto';
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const id=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x)?x:null;
const int=x=>Number.isInteger(x)&&x>0?x:null;
function parse(x){try{return typeof x==='string'?JSON.parse(x):x}catch{return null}}
export function captureIdentity(events){
 const calls=events.filter(e=>e.type==='tool_call'&&['spawn_teammate','wait_agent'].includes(e.tool));
 const results=events.filter(e=>e.type==='tool_result');
 const trace=calls.map(c=>{
   const matches=results.filter(r=>r.callId===c.callId);
   const r=matches.length===1?matches[0]:null;
   const p=parse(r?.result);
   // Deliberately conservative: only explicit top-level runtime metadata.
   // The runtime schema has not yet been validated against actual child events.
   const meta=p&&typeof p==='object'&&!Array.isArray(p)?p:null;
   return {tool:c.tool,call_id:id(c.callId),completed:r?.status==='completed',
     timed_out:typeof meta?.timedOut==='boolean'?meta.timedOut:null,
     observed:{teammate_id:id(meta?.teammateId??meta?.teammate_id),agent_run_id:id(meta?.agentRunId??meta?.agent_run_id),session_id:id(meta?.sessionId??meta?.session_id),agent_id:id(meta?.agentKey??meta?.agent_key),department_id:int(meta?.departmentId??meta?.department_id),profile_key:id(meta?.profile?.key),profile_revision:int(meta?.profile?.revision)},
     call_sha256:digest(c),result_sha256:r?digest(r):null};
 });
 const spawn=trace.filter(t=>t.tool==='spawn_teammate'),wait=trace.filter(t=>t.tool==='wait_agent');
 const a=spawn[0],b=wait[0];
 const child=t=>t?.observed?.teammate_id??t?.observed?.agent_run_id??null;
 const correlation=spawn.length!==1||wait.length!==1||!a?.completed||!b?.completed||b.timed_out!==false||!a.call_id||!b.call_id||a.call_id===b.call_id||!child(a)||!child(b)?'NOT_EVIDENCED':child(a)===child(b)?'MATCHED':'MISMATCH';
 // Until native result schema and provenance are independently validated, never
 // promote matching identifiers to VERIFIED department/profile identity.
 return {version:'stage9-transport-capture-v1',correlation,trace,identity_source:null};
}
