// Local metadata-only journal. Never persist raw events, prompts, or model output.
import {openSync,writeSync,fsyncSync,closeSync,mkdirSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {StringDecoder} from 'node:string_decoder';
import {createHash} from 'node:crypto';
import {captureIdentity} from './stage9-transport-capture.mjs';
const valid=x=>typeof x==='string'&&/^[A-Za-z0-9_.:-]{1,128}$/.test(x)?x:null;
export function createJournal(root,jobId){
 if(!valid(jobId))throw Error('INVALID_JOURNAL_JOB');
 mkdirSync(root,{recursive:true,mode:0o700});
 const dir=mkdtempSync(join(root,jobId+'-'));
 const fd=openSync(join(dir,'events.jsonl'),'wx',0o600);
 let closed=false, bytes=0, count=0, truncated=false, pending='', discarding=false;
 const decoder=new StringDecoder('utf8');
 const calls=new Map();
 function record(data){
  if(closed||truncated)return;
  const line=JSON.stringify({at:new Date().toISOString(),...data})+'\n';
  if(bytes+Buffer.byteLength(line)>240000||count>=500){
   const mark=JSON.stringify({kind:'capture_limit'})+'\n';writeSync(fd,mark);fsyncSync(fd);truncated=true;return;
  }
  writeSync(fd,line);fsyncSync(fd);bytes+=Buffer.byteLength(line);count++;
 }
 function line(raw){
  let e;try{e=JSON.parse(raw)}catch{record({kind:'invalid_json'});return}
  if(!e||typeof e!=='object')return;
  if(e.type==='tool_call'){
   const callId=valid(e.callId);
   const tool=['spawn_teammate','wait_agent'].includes(e.tool)?e.tool:'other';
   if(callId&&tool!=='other'&&calls.size<100) calls.set(callId,{type:'tool_call',tool,callId});
   record({kind:'tool_call',tool,call_id:callId});
  }else if(e.type==='tool_result'){
   const callId=valid(e.callId),call=calls.get(callId);
   const observed=call?captureIdentity([call,e]).trace[0]:null;
   record({kind:'tool_result',call_id:callId,tool:call?.tool??'unknown',status:['completed','failed','error'].includes(e.status)?e.status:'unknown',observed:observed?.observed??null,timed_out:observed?.timed_out??null,result_sha256:createHash('sha256').update(raw).digest('hex')});
  }else if(e.type==='session')record({kind:'session',session_id:valid(e.sessionId)});
  else if(e.type==='status')record({kind:'status',phase:['step_start','step_end'].includes(e.phase)?e.phase:'other'});
  else if(e.type==='final')record({kind:'final_received'});
 }
 function feed(chunk){
  const data=decoder.write(Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk));
  for(const ch of data){
   if(ch==='\n'){if(discarding)record({kind:'oversized_line'});else if(pending.trim())line(pending);pending='';discarding=false}
   else if(!discarding){pending+=ch;if(pending.length>262144){pending='';discarding=true}}
  }
 }
 function finish(outcome,code=null){
  if(closed)return;
  decoder.end();
  if(pending||discarding)record({kind:'incomplete_line'});
  // terminal marker is always appended, even when the evidence limit was reached.
  writeSync(fd,JSON.stringify({at:new Date().toISOString(),kind:'terminal',outcome,code:Number.isInteger(code)?code:null,truncated})+'\n');fsyncSync(fd);closeSync(fd);closed=true;
 }
 record({kind:'start',job_id:jobId,version:'stage9-journal-v1'});
 return {feed,finish,dir};
}
