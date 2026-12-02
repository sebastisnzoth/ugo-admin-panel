#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
python3 - "$ROOT" <<'PY'
import pathlib,sys,shutil,tempfile,subprocess,os
r=pathlib.Path.home()/'.ugo-hive/runtime-team/hive/worker'
n=pathlib.Path.home()/'.local/opt/node-v22.22.3/bin/node'
repo=pathlib.Path(sys.argv[1])
k='team-adapter.mjs'
m='stage9-transport-capture.mjs'
old=(r/k).read_bytes()
s=old.decode()
def rep(s,a,b):
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:80])
    return s.replace(a,b,1)
if (r/m).exists(): raise RuntimeError('Already installed or conflicting module')
s=rep(s,"import { createHash } from 'node:crypto';","import { createHash } from 'node:crypto';\nimport { captureIdentity } from './stage9-transport-capture.mjs';")
s=rep(s,'const measuredUsage = events','const identityCapture = captureIdentity(events);\nconst measuredUsage = events')
s=rep(s,'  transport_trace: evidenceCalls,','  transport_trace: evidenceCalls.map(({identifiers,...entry})=>entry),\n  identity_capture: identityCapture,')
w='worker.mjs'
ow=(r/w).read_bytes()
ws=rep(ow.decode(),'transport_trace:result.transport_trace ?? [],','transport_trace:result.transport_trace ?? [], identity_capture:result.identity_capture ?? null,')
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage9-transport-',dir=str(pathlib.Path.home()/'.ugo-hive/backups')))
for name in [k,w]: shutil.copy2(r/name,backup/name)
new={k:s,w:ws,m:(repo/'hive/runtime/stage9-transport-capture.mjs').read_text()}
installed=[]
try:
    for name,content in new.items():
        p=backup/('candidate-'+name);p.write_text(content);subprocess.run([str(n),'--check',str(p)],check=True)
    subprocess.run([str(n),'--input-type=module','-e',"""import assert from 'node:assert/strict';import {pathToFileURL} from 'node:url';const {captureIdentity:c}=await import(pathToFileURL(process.argv[1]));const pair=(a,b)=>[{type:'tool_call',tool:'spawn_teammate',callId:'s',arguments:{teammateId:'fake'}},{type:'tool_result',callId:'s',status:'completed',result:JSON.stringify(a)},{type:'tool_call',tool:'wait_agent',callId:'w'},{type:'tool_result',callId:'w',status:'completed',result:JSON.stringify(b)}];assert.equal(c(pair({}, {timedOut:false})).correlation,'NOT_EVIDENCED');assert.equal(c(pair({teammateId:'child'},{teammateId:'child',timedOut:false})).correlation,'MATCHED');assert.equal(c(pair({teammateId:'child'},{teammateId:'other',timedOut:false})).correlation,'MISMATCH');assert.equal(c(pair({teammateId:'child'},{teammateId:'child',timedOut:true})).correlation,'NOT_EVIDENCED');assert.equal(c(pair({teammateId:'child'},{teammateId:'child',timedOut:false})).identity_source,null);console.log('TRANSPORT_FIXTURES_OK 5/5');""",str(backup/('candidate-'+m))],check=True)
    if (r/k).read_bytes()!=old or (r/w).read_bytes()!=ow or (r/m).exists(): raise RuntimeError('Concurrent modification')
    for name in [m,k,w]:
        tmp=r/('.stage9-'+name);shutil.copy2(backup/('candidate-'+name),tmp);os.replace(tmp,r/name);installed.append(name)
    subprocess.run(['bash',str(pathlib.Path.home()/'.ugo-hive/run-worker-team.sh'),'--self-check'],check=True)
except BaseException:
    for name in installed:
        if name in [k,w]: shutil.copy2(backup/name,r/name)
        else: os.replace(r/name,backup/('rollback-'+name))
    raise
print('STAGE9_TRANSPORT_OK: captura estructurada; identidad no acreditada sin evidencia nativa')
print('RESPALDO:',backup)
PY
