# Stage 15 step 1 — TEST safety overlay
Apply 15_stage15_task_authorization.sql and hive/runtime/stage15-test-hardening.sql atomically to the already-migrated Neon TEST database. Do not rerun historical migration package over adapted runtime. The overlay rejects blank/missing identity, matches the authorization ID in the job payload, rechecks SHA-256 at final decision, refuses fabricated rotation entries and keeps mutation RPCs owner-only until operator authentication is reviewed. Real stage11 rotation remains authoritative; stage13 reservation and stage14 capture remain untouched. No global gate, quota, runtime provider or agent state is changed. The existing global execution hold remains active. No claim of live identity or mission completion.

## Step 2 additions (2026-12-02)

Two additive files are applied **after** this overlay, in this order:

1. `hive/runtime/stage15-operator-and-identity.sql` — registers the real Super Admin identity
   (`hive.console_operator`, owner-only) and makes `approved_by` / `recorded_by` / `decided_by`
   match that registered identity (free text alone no longer signs anything); adds
   `hive.company_identity_verdict` so `VERIFIED` requires a **native** Harness capture bound to the
   job's department profile; and a trigger on `hive.company_rotation_log` that only admits an
   effective, protected, already-consummated rotation.
2. `hive/runtime/stage15-preflight-d1.sql` — read-only `hive.company_d1_preflight(user, request)`
   and `hive.company_close_execution_hold(...)` (turns the switch **off** only).

`stage11-rotate-agent.sql` re-declares the authoritative rotation function so a fresh database and
the test suite can reproduce it without re-applying the stage 11 package.

Verify with `select hive.company_stage15_hardening_verify();` → `ok: true`, 9 checks.
Full procedure: `docs/ugo-hive/ETAPA15_PASO2_2026-12-02.md`.
