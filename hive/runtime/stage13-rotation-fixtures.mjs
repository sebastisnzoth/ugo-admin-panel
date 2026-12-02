import assert from 'node:assert/strict';
import {bindRotatingWorker,companyTaskInstruction} from './stage13-rotating-worker.mjs';
const config=()=>({workerId:'hive-team-test',testMode:true,provider:'harness-team',agent:'executive-orchestrator',maxJobs:1,maxIterations:1,leaseSeconds:300});
const slot=(agent_key,department_id)=>({ok:true,agent_key,department_id,operative_count:2,hugo_preserved:true});
const client=x=>({json:sql=>{assert.equal(sql,'select hive.company_worker_slot()::text');return x}});
for(const [key,dept] of [['executive-orchestrator',1],['qa-director',9],['internal-auditor',14]]){const c=config();assert.equal(bindRotatingWorker(c,client(slot(key,dept))),key);assert.equal(c.agent,key)}
for(const x of [null,slot('hugo',1),slot('qa-director',1),{...slot('qa-director',9),operative_count:3},{...slot('qa-director',9),hugo_preserved:false}])assert.throws(()=>bindRotatingWorker(config(),client(x)),/ROTATING_CENSUS_INVALID/);
assert.throws(()=>bindRotatingWorker({...config(),testMode:false},client(slot('qa-director',9))),/ROTATING_WORKER_SCOPE/);
assert.throws(()=>bindRotatingWorker({...config(),maxJobs:2},client(slot('qa-director',9))),/ROTATING_WORKER_SCOPE/);
const row={plan_version:'company-mission-v1',company_guard:true,task_key:'D9_QA',agent_key:'qa-director',department_id:9};
const job={agent_key:'qa-director',department_id:9,payload:{plan_version:'company-mission-v1',plan_task:'D9_QA'}};
assert.equal(companyTaskInstruction(row,job).task_key,'D9_QA');
assert.equal(companyTaskInstruction({},{}),null);
assert.throws(()=>companyTaskInstruction({...row,company_guard:false},job),/COMPANY_PHASE_MISMATCH/);
assert.throws(()=>companyTaskInstruction(row,{...job,department_id:1}),/COMPANY_PHASE_MISMATCH/);
console.log('STAGE13_OFFLINE_OK 14/14');
