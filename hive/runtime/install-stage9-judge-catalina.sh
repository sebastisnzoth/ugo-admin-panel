#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
python3 - "$ROOT" <<'PY'
import pathlib,sys,shutil,tempfile,subprocess,os
r=pathlib.Path.home()/'.ugo-hive/runtime-team/hive/worker'
n=pathlib.Path.home()/'.local/opt/node-v22.22.3/bin/node'
repo=pathlib.Path(sys.argv[1])
names=['judge.mjs','worker.mjs']
old={k:(r/k).read_bytes() for k in names}
def rep(s,a,b):
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:90])
    return s.replace(a,b,1)
j=old['judge.mjs'].decode()
w=old['worker.mjs'].decode()
if 'harness-team' not in j or '100000' not in j or 'assessQa' not in j or 'transport_trace' not in w: raise RuntimeError('Unexpected runtime')
j=rep(j,'export function verdict({ result, job, config, latencyMs, budget }) {','export function verdict({ result, job, config, latencyMs, budget, identity = null }) {')
j=rep(j,'  if (reasons.length > 0) {','  if (identity?.status === "MISMATCH") reject("IDENTITY_MISMATCH", identity.problems.join(","))\n  if (reasons.length > 0) {')
j=rep(j,'      delegation_verified: teamTest,','      delegation_verified: identity?.status === "VERIFIED",\n      technical: {status:"PASS"},\n      functional: {status:teamTest ? assessQa(job.prompt,text).functional_status : "NOT_EVALUATED"},\n      identity: identity?.evidence ?? {status:"NOT_APPLICABLE",problems:[]},')
j=rep(j,'judge_version: "2.0"','judge_version: "2.1"')
w=rep(w,"import { verdict as judgeVerdict } from './judge.mjs'","import { verdict as judgeVerdict } from './judge.mjs'\nimport { verifySpecialistIdentity } from './stage9-specialist-identity.mjs'")
w=rep(w,'    const judged = judgeVerdict({ result, job, config, latencyMs, budget: quota(config.provider) })','''    // Only canonical trusted transport evidence qualifies; old hashes and tool call IDs do not.
    const planTask = job.payload?.source === "plan" || String(job.idempotency_key ?? "").startsWith("plan:");
    const identity = verifySpecialistIdentity({
      job, task: planTask ? {agent_key:job.agent_key,department_id:job.department_id,profile:job.payload?.profile} : null,
      profile: planTask ? knowledgeEvidence?.records?.[0] : null,
      source: null
    });
    const judged = judgeVerdict({ result, job, config, latencyMs, budget: quota(config.provider), identity })''')
w=rep(w,'delegation_verified:false, verification_status:"SPECIALIST_IDENTITY_REVIEW_REQUIRED"','delegation_verified:identity.verified, verification_status:identity.status, identity:identity.evidence')
module='stage9-specialist-identity.mjs'
if (r/module).exists(): raise RuntimeError('Stage9 module already exists; no changes')
new={'judge.mjs':j,'worker.mjs':w,module:(repo/'hive/runtime/stage9-specialist-identity.mjs').read_text()}
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage9-judge-',dir=str(pathlib.Path.home()/'.ugo-hive/backups')))
for k in names: shutil.copy2(r/k,backup/k)
installed=[]
try:
    for k,v in new.items():
        p=backup/('candidate-'+k);p.write_text(v);subprocess.run([str(n),'--check',str(p)],check=True)
    subprocess.run([str(n),'--input-type=module','-e',"""import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';const {verifySpecialistIdentity:v}=await import(pathToFileURL(process.argv[1]));const job={agent_key:'executive-orchestrator',department_id:1,payload:{source:'plan'}};const task={...job,profile:{key:'department-executive',revision:1}};assert.equal(v({job,task}).status,'NOT_EVIDENCED');const incomplete={teammate_id:'child',status:'COMPLETED'};assert.equal(v({job,task,source:{spawn:incomplete,wait:incomplete}}).status,'NOT_EVIDENCED');const full={...incomplete,session_id:'session',agent_id:job.agent_key,department_id:1,profile:task.profile};assert.equal(v({job,task,source:{spawn:full,wait:full}}).status,'VERIFIED');assert.equal(v({job,task,source:{spawn:full,wait:{...full,teammate_id:'other'}}}).status,'MISMATCH');assert.equal(v({job:{}}).status,'NOT_APPLICABLE');console.log('IDENTITY_FIXTURES_OK 5/5');""",str(backup/('candidate-'+module))],check=True)
    for k in names:
        if (r/k).read_bytes()!=old[k]: raise RuntimeError('Concurrent modification: '+k)
    for k in [module]+names:
        tmp=r/('.stage9-'+k);shutil.copy2(backup/('candidate-'+k),tmp);os.replace(tmp,r/k);installed.append(k)
    subprocess.run(['bash',str(pathlib.Path.home()/'.ugo-hive/run-worker-team.sh'),'--self-check'],check=True)
except BaseException:
    for k in installed:
        if k in names: shutil.copy2(backup/k,r/k)
        else: os.replace(r/k,backup/('rollback-'+k))
    raise
print('STAGE9_JUDGE_OK: identidad fail-closed; transporte intacto; sin inferencia')
print('RESPALDO:',backup)
PY
