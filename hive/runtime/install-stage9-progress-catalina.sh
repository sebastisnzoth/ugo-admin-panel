#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
python3 - "$ROOT" <<'PY'
import pathlib,sys,shutil,tempfile,subprocess,os
r=pathlib.Path.home()/'.ugo-hive/runtime-team/hive/worker'
n=pathlib.Path.home()/'.local/opt/node-v22.22.3/bin/node'
repo=pathlib.Path(sys.argv[1])
names=['team-adapter.mjs','harness-provider.mjs','providers.mjs','worker.mjs']
old={k:(r/k).read_bytes() for k in names}
def rep(s,a,b):
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:100])
    return s.replace(a,b,1)
a,h,p,w=[old[k].decode() for k in names]
m='stage9-progress-journal.mjs'
if (r/m).exists(): raise RuntimeError('Module already exists')
a=rep(a,"import { captureIdentity } from './stage9-transport-capture.mjs';","import { captureIdentity } from './stage9-transport-capture.mjs';\nimport { createJournal } from './stage9-progress-journal.mjs';")
a=rep(a,"const runner = join(homedir(), '.ugo-hive/harness/run-team.sh');","const runner = join(homedir(), '.ugo-hive/harness/run-team.sh');\nconst journal = createJournal(join(homedir(), '.ugo-hive', 'harness', 'evidence'), process.env.UGO_HIVE_JOB_ID);")
a=rep(a,'const timer = setTimeout(stop, 250000);','const timer = setTimeout(() => { journal.finish("ADAPTER_TIMEOUT"); stop(); }, 250000);')
a=rep(a,'  output += chunk;','  journal.feed(chunk);\n  output += chunk;')
a=rep(a,"}).finally(() => clearTimeout(timer));","}).catch(error => { journal.finish('PROCESS_ERROR'); throw error; }).finally(() => clearTimeout(timer));\njournal.finish(code === 0 ? 'PROCESS_EXIT_OK' : 'PROCESS_EXIT_NONZERO', code);")
h=rep(h,'export async function completeHarness(prompt, department = null) {','export async function completeHarness(prompt, department = null, jobId = null) {')
h=rep(h,"UGO_HIVE_DEPARTMENT: department ? JSON.stringify(department) : ''","UGO_HIVE_DEPARTMENT: department ? JSON.stringify(department) : '', UGO_HIVE_JOB_ID: jobId ?? ''")
p=rep(p,'complete: async ({prompt, department}) => completeHarness(prompt, department)','complete: async ({prompt, department, jobId}) => completeHarness(prompt, department, jobId)')
w=rep(w,'adapter.complete({ config, prompt: enrichedPrompt, department, fetchImpl })','adapter.complete({ config, prompt: enrichedPrompt, department, fetchImpl, jobId: job.id })')
new=dict(zip(names,[a,h,p,w]))
new[m]=(repo/'hive/runtime'/m).read_text()
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage9-progress-',dir=str(pathlib.Path.home()/'.ugo-hive/backups')))
for k in names: shutil.copy2(r/k,backup/k)
installed=[]
try:
    for k,v in new.items():
        q=backup/('candidate-'+k);q.write_text(v);subprocess.run([str(n),'--check',str(q)],check=True)
    shutil.copy2(r/'stage9-transport-capture.mjs',backup/'stage9-transport-capture.mjs')
    subprocess.run([str(n),'--input-type=module','-e',"""import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';import {readFileSync,mkdtempSync} from 'node:fs';import {tmpdir} from 'node:os';import {join} from 'node:path';const {createJournal}=await import(pathToFileURL(process.argv[1]));const root=mkdtempSync(join(tmpdir(),'hive-journal-test-'));const j=createJournal(root,'fixture');const file=join(j.dir,'events.jsonl');const feed=x=>j.feed(Buffer.from(JSON.stringify(x)+'\\n'));const s=JSON.stringify({type:'tool_call',tool:'spawn_teammate',callId:'s',arguments:{prompt:'SECRET_FIXTURE'}})+'\\n';j.feed(Buffer.from(s.slice(0,17)));j.feed(Buffer.from(s.slice(17)));assert.match(readFileSync(file,'utf8'),/tool_call/);feed({type:'tool_result',callId:'s',status:'completed',result:JSON.stringify({teammateId:'child',text:'SECRET_FIXTURE'})});assert.match(readFileSync(file,'utf8'),/child/);j.feed(Buffer.from('{"type":'));j.finish('ADAPTER_TIMEOUT');const out=readFileSync(file,'utf8');assert.match(out,/ADAPTER_TIMEOUT/);assert.match(out,/incomplete_line/);assert.ok(!out.includes('SECRET_FIXTURE'));console.log('PROGRESS_FIXTURES_OK 5/5');""",str(backup/('candidate-'+m))],check=True)
    for k in names:
        if (r/k).read_bytes()!=old[k]: raise RuntimeError('Concurrent modification '+k)
    for k in [m]+names:
        q=r/('.stage9-'+k);shutil.copy2(backup/('candidate-'+k),q);os.replace(q,r/k);installed.append(k)
    subprocess.run(['bash',str(pathlib.Path.home()/'.ugo-hive/run-worker-team.sh'),'--self-check'],check=True)
except BaseException:
    for k in installed:
        if k in names: shutil.copy2(backup/k,r/k)
        else: os.replace(r/k,backup/('rollback-'+k))
    raise
print('STAGE9_PROGRESS_OK: journal local incremental, sin inferencia')
print('RESPALDO:',backup)
PY
