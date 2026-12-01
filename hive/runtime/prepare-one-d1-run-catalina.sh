#!/usr/bin/env bash
set -euo pipefail
python3 - <<'PY'
import os, pathlib, shutil, subprocess, tempfile
r=pathlib.Path.home()/'.ugo-hive/runtime-team/hive/worker'
n=pathlib.Path.home()/'.local/opt/node-v22.22.3/bin/node'
names=['harness-provider.mjs','team-adapter.mjs','worker.mjs']
old={k:(r/k).read_bytes() for k in names}
def rep(s,a,b):
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:90])
    return s.replace(a,b,1)
h=old[names[0]].decode()
anchor='  let lock = join(homedir(), ".ugo-hive/harness", "team-run-"+day+".lock");'
h=rep(h,anchor,'''  let parsedOrder = null;
  try { parsedOrder = JSON.parse(prompt).order; } catch {}
  const oneTime = day === "2026-12-01" &&
    department?.id === 1 && department?.agent === "executive-orchestrator" &&
    parsedOrder === '''+repr("UGO_STAGE8_D1_20261201_7: Entregá un plan priorizado de tres acciones para validar Hive TEST. Para cada acción indicá responsable, riesgo y criterio de cierre. Identificá cuándo escalar a Super Admin. No ejecutes herramientas ni cambios externos.")+''' ;
  let lock;
  if (oneTime) {
    lock = join(homedir(), ".ugo-hive/harness", "team-run-2026-12-01.7-d1.lock");
  } else {
  lock = join(homedir(), ".ugo-hive/harness", "team-run-"+day+".lock");''')
h=rep(h,' fs.closeSync(fs.openSync(lock,"wx",0o600));','  }\n fs.closeSync(fs.openSync(lock,"wx",0o600));')
a=old[names[1]].decode()
a=rep(a,"import { spawn } from 'node:child_process';","import { spawn } from 'node:child_process';\nimport { createHash } from 'node:crypto';")
a=rep(a,'const measuredUsage = events', '''const evidenceCalls = calls.filter(c => ['spawn_teammate','wait_agent'].includes(c.tool)).map(c => {
  const r = results.find(x => x.callId === c.callId && x.status === 'completed');
  const digest = x => createHash('sha256').update(JSON.stringify(x)).digest('hex');
  let parsed = null;
  try { parsed = typeof r?.result === 'string' ? JSON.parse(r.result) : r?.result; } catch {}
  const identifiers = {};
  const scan = (x, depth=0) => {
    if (!x || typeof x !== 'object' || depth > 4) return;
    for (const [k,v] of Object.entries(x)) {
      if (/^(agentId|agent_id|teammateId|teammate_id|sessionId|session_id|agentName|agent_name)$/i.test(k) && typeof v === 'string' && /^[a-zA-Z0-9_. -]{1,100}$/.test(v)) identifiers[k]=v;
      else if (typeof v === 'object') scan(v, depth+1);
    }
  };
  scan(parsed);
  scan(c.arguments ?? c.args ?? c.input);
  return {tool:c.tool,call_id:String(c.callId ?? '').slice(0,100),completed:!!r,
    timed_out:typeof parsed?.timedOut==='boolean'?parsed.timedOut:null,
    identifiers,call_sha256:digest(c),result_sha256:r?digest(r):null};
});
const measuredUsage = events''')
a=rep(a,'  department_requested: department,','  department_requested: department,\n  transport_trace: evidenceCalls,')
w=old[names[2]].decode()
w=rep(w,'transport_completed:result.delegation_verified === true, delegation_verified:false','transport_completed:result.delegation_verified === true, transport_trace:result.transport_trace ?? [], accounting_status:result.accounting_status ?? "UNKNOWN", specialist_tokens:result.specialist_tokens ?? null, cost_usd:result.cost_usd ?? null, delegation_verified:false')
new=dict(zip(names,[h,a,w]))
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage8-one-run-',dir=str(pathlib.Path.home()/'.ugo-hive/backups')))
for k in names: shutil.copy2(r/k,backup/k)
try:
    for k,s in new.items():
        q=backup/('candidate-'+k); q.write_text(s)
        subprocess.run([str(n),'--check',str(q)],check=True)
    for k in names:
        if (r/k).read_bytes()!=old[k]: raise RuntimeError('Concurrent modification '+k)
    for k in names:
        q=r/('.one-run-'+k); shutil.copy2(backup/('candidate-'+k),q)
        os.chmod(q,(r/k).stat().st_mode & 0o777); os.replace(q,r/k)
    subprocess.run(['bash',str(pathlib.Path.home()/'.ugo-hive/run-worker-team.sh'),'--self-check'],check=True)
except BaseException:
    for k in names: shutil.copy2(backup/k,r/k)
    print('PARCHE REVERTIDO')
    raise
print('EXCEPCION UNICA PREPARADA; ninguna inferencia ejecutada')
print('RESPALDO:',backup)
PY
