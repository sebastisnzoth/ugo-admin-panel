#!/usr/bin/env bash
set -euo pipefail
R="$HOME/.ugo-hive/runtime-team/hive/worker"
N="$HOME/.local/opt/node-v22.22.3/bin/node"
python3 - "$R" "$N" <<'PY'
import sys, hashlib, os, shutil, subprocess, tempfile
from pathlib import Path
r=Path(sys.argv[1]); node=sys.argv[2]; p=r/'worker.mjs'
old=p.read_bytes()
expected='0a17d473fb512debda2b079d24015c355a01fab4765dce822f3b28b2545ce90e'
if hashlib.sha256(old).hexdigest()!=expected:
    raise SystemExit('STOP: unexpected worker hash; no changes')
s=old.decode()
anchor='      let enrichedPrompt = job.prompt\n'
assert s.count(anchor)==1
patch="""      let enrichedPrompt = job.prompt
      const isPlan = job.payload?.source === 'plan' ||
        String(job.idempotency_key || '').startsWith('plan:')
      if (isPlan) {
        const row = client.json(
          "select hive.worker_plan_context(:'job'::uuid, :'worker', :'token'::bigint)::text",
          {job:job.id, worker:config.workerId, token:String(token)})
        if (!row || !row.profile?.body ||
            row.job_id !== job.id ||
            Number(row.department_id) !== Number(job.department_id) ||
            row.agent_key !== job.agent_key) {
          throw new ProviderError('DELEGATION_REFUSED', 'PLAN_CONTEXT_INVALID')
        }
        throw new ProviderError('DELEGATION_REFUSED', 'HARNESS_DEPARTMENT_GATE_PENDING')
      }
"""
root=Path.home()/'.ugo-hive'/'backups'
root.mkdir(exist_ok=True)
backup=Path(tempfile.mkdtemp(prefix='stage8-guard-',dir=str(root)))/'worker.mjs'
shutil.copy2(p,backup)
tmp=None
try:
    fd,name=tempfile.mkstemp(prefix='.stage8-',suffix='.mjs',dir=str(r))
    tmp=Path(name)
    with os.fdopen(fd,'wb') as out:
        out.write(s.replace(anchor,patch,1).encode())
    os.chmod(tmp,p.stat().st_mode & 0o777)
    subprocess.run([node,'--check',str(tmp)],check=True)
    os.replace(tmp,p)
    subprocess.run(['bash',str(Path.home()/'.ugo-hive'/'run-worker-team.sh'),'--self-check'],check=True)
except BaseException:
    shutil.copy2(backup,p)
    print('PARCHE REVERTIDO')
    raise
finally:
    if tmp is not None and tmp.exists(): tmp.unlink()
print('PARCHE VALIDADO: contexto vinculado al lease; despacho sigue bloqueado.')
print('RESPALDO:',backup)
PY
