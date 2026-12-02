#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
python3 - "$ROOT" <<'PY'
import pathlib,sys,shutil,tempfile,subprocess,os,hashlib
r=pathlib.Path.home()/'.ugo-hive/runtime-team/hive/worker'
n=pathlib.Path.home()/'.local/opt/node-v22.22.3/bin/node'
repo=pathlib.Path(sys.argv[1]); m='stage13-rotating-worker.mjs'; w='worker.mjs'
old=(r/w).read_bytes(); s=old.decode()
def rep(a,b):
    global s
    if s.count(a)!=1: raise RuntimeError('Incompatible anchor: '+a[:100])
    s=s.replace(a,b,1)
if (r/m).exists(): raise RuntimeError('Already installed or conflicting module')
if 'stage9-specialist-identity.mjs' not in s or 'identity_capture:result.identity_capture' not in s or 'source: null' not in s: raise RuntimeError('Stage9 runtime not present')
rep("import { verifySpecialistIdentity } from './stage9-specialist-identity.mjs'","import { verifySpecialistIdentity } from './stage9-specialist-identity.mjs'\nimport { bindRotatingWorker, companyTaskInstruction } from './stage13-rotating-worker.mjs'")
rep('const client = new PsqlClient({ databaseUrl: config.databaseUrl })','const client = new PsqlClient({ databaseUrl: config.databaseUrl })\n  bindRotatingWorker(config, client)')
rep("hive.reserve_job(:'worker', :'lease'::int, :'agent')","hive.company_reserve_rotating_slot(:'worker', :'lease'::int, :'agent')")
rep('enrichedPrompt = JSON.stringify({order:row.order_text, profile:row.profile, dependencies:row.dependencies})','const phase = companyTaskInstruction(row,job)\n        enrichedPrompt = JSON.stringify({order:row.order_text, profile:row.profile, dependencies:row.dependencies,...(phase?{company_task:phase}:{})})')
backup=pathlib.Path(tempfile.mkdtemp(prefix='stage13-rotation-',dir=str(pathlib.Path.home()/'.ugo-hive/backups')))
shutil.copy2(r/w,backup/w)
protected=['judge.mjs','providers.mjs','harness-provider.mjs','team-adapter.mjs','sentinel.mjs','config.mjs','db.mjs','stage9-progress-journal.mjs']
hashes={k:hashlib.sha256((r/k).read_bytes()).hexdigest() for k in protected}
(backup/'candidate-worker.mjs').write_text(s)
shutil.copy2(repo/'hive/runtime'/m,backup/m)
shutil.copy2(repo/'hive/runtime/stage13-rotation-fixtures.mjs',backup/'fixtures.mjs')
subprocess.run([str(n),'--check',str(backup/'candidate-worker.mjs')],check=True)
subprocess.run([str(n),'--check',str(backup/m)],check=True)
subprocess.run([str(n),str(backup/'fixtures.mjs')],check=True)
installed=[]
try:
    if (r/w).read_bytes()!=old or (r/m).exists(): raise RuntimeError('Concurrent modification')
    for k,src in [(m,backup/m),(w,backup/'candidate-worker.mjs')]:
        q=r/('.stage13-'+k);shutil.copy2(src,q);os.replace(q,r/k);installed.append(k)
    subprocess.run(['bash',str(pathlib.Path.home()/'.ugo-hive/run-worker-team.sh'),'--self-check'],check=True)
    if any(hashlib.sha256((r/k).read_bytes()).hexdigest()!=h for k,h in hashes.items()): raise RuntimeError('Protected file changed')
except BaseException:
    for k in reversed(installed):
        if k==w:
            q=r/'.stage13-rollback-worker.mjs';shutil.copy2(backup/w,q);os.replace(q,r/w)
        else: os.replace(r/m,backup/'rollback-module.mjs')
    raise
print('STAGE13_ROTATION_OK: selección real del slot; sin inferencia')
print('RESPALDO:',backup)
PY
