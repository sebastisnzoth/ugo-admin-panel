#!/usr/bin/env bash
set -euo pipefail
python3 - <<'PY'
import pathlib, os, json, shutil, subprocess, tempfile
home=pathlib.Path.home(); root=home/'.ugo-hive'
r=root/'runtime-team/hive/worker'; n=home/'.local/opt/node-v22.22.3/bin/node'
paths=[root/'harness/team-policy.json',root/'harness/run-team.sh',r/'team-adapter.mjs',r/'harness-provider.mjs',r/'worker.mjs']
old={p:p.read_bytes() for p in paths}
def rep(s,a,b):
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:100])
    return s.replace(a,b,1)
policy=json.loads(old[paths[0]])
assert policy['environment']=='TEST' and policy['allowProduction'] is False
assert policy['maxRuntimeSeconds']==120 and policy['maxAttempts']==1 and policy['maxConcurrentJobs']==1
policy['maxRuntimeSeconds']=240
runner=rep(old[paths[1]].decode(),'timeout=120','timeout=240')
adapter=rep(old[paths[2]].decode(),'setTimeout(stop, 130000)','setTimeout(stop, 250000)')
provider=rep(old[paths[3]].decode(),'UGO_STAGE8_D1_20261201_7:','UGO_STAGE8_D1_20261201_8:')
provider=rep(provider,'team-run-2026-12-01.7-d1.lock','team-run-2026-12-01.8-d1.lock')
worker=rep(old[paths[4]].decode(),'  const config = loadConfig(process.env, process.argv.slice(2))','  const config = loadConfig(process.env, process.argv.slice(2))\n  if (config.testMode && config.provider === "harness-team" && config.workerId === "hive-team-test") config.leaseSeconds = 300')
new=dict(zip(paths,[json.dumps(policy,indent=2)+'\n',runner,adapter,provider,worker]))
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage8-timeout-',dir=str(root/'backups')))
for p in paths: shutil.copy2(p,backup/p.name)
try:
    for p,s in new.items():
        q=backup/('candidate-'+p.name); q.write_text(s)
        if p.suffix=='.mjs': subprocess.run([str(n),'--check',str(q)],check=True)
        elif p.suffix=='.sh': subprocess.run(['bash','-n',str(q)],check=True)
        else: json.loads(q.read_text())
    for p in paths:
        if p.read_bytes()!=old[p]: raise RuntimeError('Concurrent modification')
    for p in paths:
        q=p.with_name('.stage8-timeout-'+p.name); shutil.copy2(backup/('candidate-'+p.name),q)
        os.chmod(q,p.stat().st_mode & 0o777); os.replace(q,p)
    result=subprocess.run(['bash',str(root/'run-worker-team.sh'),'--self-check'],check=True,capture_output=True,text=True)
    print(result.stdout)
    if 'SELF_CHECK_OK' not in result.stdout or '"lease_seconds":300' not in result.stdout: raise RuntimeError('Self-check or lease mismatch')
except BaseException:
    for p in paths: shutil.copy2(backup/p.name,p)
    print('PARCHE REVERTIDO')
    raise
print('TIMEOUT VALIDADO: 240/250/300 segundos; excepción 8 D1 preparada, sin inferencia')
print('RESPALDO:',backup)
PY
