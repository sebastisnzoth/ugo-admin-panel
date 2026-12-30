-- PROPUESTA — NO APLICAR sin autorización explícita de Seba.
-- Movida desde supabase/migrations/ (donde un `db push` la aplicaría sola)
-- a supabase/proposals/ en el PR 2 del plugin de ChatGPT. Solo para TEST.

-- PROPUESTA LOCAL v1 — NO EJECUTAR SIN AUTORIZACION EXPRESA.
-- UGO MCP OAuth session/consent guard for Supabase Auth TEST.
-- This file is a proposal only. It has not been applied to any database.
--
-- The function has no arguments. All identity context comes from auth.jwt()
-- inside the database; callers cannot supply user_id/session_id/client_id.
-- It returns only a boolean and never exposes Auth rows to the client.
-- SECURITY DEFINER is required because authenticated PostgREST callers must
-- not receive SELECT grants on auth.sessions, auth.oauth_consents, or the
-- policy table. The migration owner must have the Auth read privileges needed
-- by the definer and must own/bypass RLS on those Auth tables.
--
-- No policy row is seeded. An authorized operator must read the actual TEST
-- Auth session configuration and insert exactly one policy row. A value of -1
-- means UNKNOWN and makes the guard return false; 0 means explicitly disabled;
-- a positive value is seconds. This avoids inventing TEST settings or treating
-- an unchecked session as valid. v1 supports low-AAL expiry only when it is
-- explicitly disabled (0); any other value fails closed.

begin;

do $preflight$
begin
  if exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname = 'ugo_mcp_oauth_session_valid_v1'
  ) then
    raise exception 'UGO_MCP_SESSION_GUARD_COLLISION' using errcode = '42P05';
  end if;
  if exists (
    select 1
    from pg_catalog.pg_class c
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public'
      and c.relname = 'ugo_mcp_oauth_session_policy_v1'
  ) then
    raise exception 'UGO_MCP_SESSION_POLICY_COLLISION' using errcode = '42P07';
  end if;
end;
$preflight$;

create table public.ugo_mcp_oauth_session_policy_v1 (
  singleton boolean primary key default true check (singleton),
  -- -1 = unknown (fail closed), 0 = disabled, >0 = seconds.
  timebox_seconds integer not null check (timebox_seconds >= -1),
  inactivity_seconds integer not null check (inactivity_seconds >= -1),
  allow_low_aal_seconds integer not null check (allow_low_aal_seconds >= -1),
  configured_at timestamptz not null default pg_catalog.clock_timestamp()
);

comment on table public.ugo_mcp_oauth_session_policy_v1 is
  'UGO_MCP_OAUTH_SESSION_POLICY_V1: operator-supplied TEST Auth validity policy; no seed values';

revoke all on table public.ugo_mcp_oauth_session_policy_v1
  from public, anon, authenticated, service_role;

create function public.ugo_mcp_oauth_session_valid_v1()
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_role text := auth.role();
  v_jwt jsonb := auth.jwt();
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_user_id uuid;
  v_session_id uuid;
  v_client_id uuid;
  v_exp double precision;
  v_iat double precision;
  v_nbf double precision;
  v_timebox_seconds integer;
  v_inactivity_seconds integer;
  v_allow_low_aal_seconds integer;
  v_session_user_id uuid;
  v_session_client_id uuid;
  v_not_after timestamptz;
  v_created_at timestamptz;
  v_last_refresh timestamptz;
  v_user_banned_until timestamptz;
  v_client_deleted_at timestamptz;
  v_consent_revoked_at timestamptz;
begin
  if v_role is distinct from 'authenticated' or v_jwt is null then
    return false;
  end if;
  if (v_jwt ->> 'role') is distinct from 'authenticated' then
    return false;
  end if;

  -- sub is canonical Auth identity. Do not require a user_id claim: Auth
  -- access tokens do not consistently declare that claim.
  v_user_id := nullif(v_jwt ->> 'sub', '')::uuid;
  v_session_id := nullif(v_jwt ->> 'session_id', '')::uuid;
  v_client_id := nullif(v_jwt ->> 'client_id', '')::uuid;
  if v_user_id is null or v_session_id is null or v_client_id is null then
    return false;
  end if;

  -- Defense in depth in addition to middleware/JWKS expiration checking.
  v_exp := nullif(v_jwt ->> 'exp', '')::double precision;
  if v_exp is null or pg_catalog.to_timestamp(v_exp) <= v_now then
    return false;
  end if;
  v_iat := nullif(v_jwt ->> 'iat', '')::double precision;
  if v_iat is null
     or pg_catalog.to_timestamp(v_iat) > v_now + interval '60 seconds'
     or v_iat >= v_exp then
    return false;
  end if;
  if v_jwt ? 'nbf' then
    v_nbf := nullif(v_jwt ->> 'nbf', '')::double precision;
    if v_nbf is null
       or pg_catalog.to_timestamp(v_nbf) > v_now + interval '60 seconds'
       or v_nbf >= v_exp then
      return false;
    end if;
  end if;

  -- Unknown policy is never equivalent to a disabled policy. No row, a
  -- duplicate row, or a -1 value all fail closed through STRICT/exception.
  select p.timebox_seconds, p.inactivity_seconds, p.allow_low_aal_seconds
  into strict v_timebox_seconds, v_inactivity_seconds, v_allow_low_aal_seconds
  from public.ugo_mcp_oauth_session_policy_v1 p
  where p.singleton;

  if v_timebox_seconds < 0
     or v_inactivity_seconds < 0
     or v_allow_low_aal_seconds < 0 then
    return false;
  end if;
  -- Computing highest possible AAL requires Auth factor state. v1 deliberately
  -- supports only an explicitly disabled low-AAL expiry policy.
  if v_allow_low_aal_seconds <> 0 then
    return false;
  end if;

  -- The user must still exist and must not currently be banned.
  select u.banned_until
  into strict v_user_banned_until
  from auth.users u
  where u.id = v_user_id;
  if v_user_banned_until is not null and v_user_banned_until > v_now then
    return false;
  end if;

  -- A soft-deleted OAuth client must not continue to authorize MCP requests.
  select c.deleted_at
  into strict v_client_deleted_at
  from auth.oauth_clients c
  where c.id = v_client_id;
  if v_client_deleted_at is not null then
    return false;
  end if;

  -- The session must exist and belong to both the JWT user and OAuth client.
  -- refreshed_at is timestamp without time zone in Auth; interpret it as UTC.
  select s.user_id, s.oauth_client_id, s.not_after, s.created_at,
         coalesce(s.refreshed_at at time zone 'UTC', s.created_at)
  into strict v_session_user_id, v_session_client_id, v_not_after,
              v_created_at, v_last_refresh
  from auth.sessions s
  where s.id = v_session_id;

  if v_session_user_id is distinct from v_user_id
     or v_session_client_id is distinct from v_client_id then
    return false;
  end if;
  if v_created_at is null or v_last_refresh is null then
    return false;
  end if;
  if v_not_after is not null and v_not_after <= v_now then
    return false;
  end if;

  -- Mirror the session checks that can be evaluated from the explicit policy.
  -- Auth CheckValidity uses strict now.After(expiry), so equality is also denied
  -- here as a conservative boundary.
  if v_timebox_seconds > 0
     and v_now > v_created_at + (v_timebox_seconds * interval '1 second') then
    return false;
  end if;
  if v_inactivity_seconds > 0
     and v_now > v_last_refresh + (v_inactivity_seconds * interval '1 second') then
    return false;
  end if;

  -- Auth defines a unique (user_id, client_id) consent row. STRICT also makes
  -- an unexpected duplicate/no-row schema fail closed instead of guessing.
  select c.revoked_at
  into strict v_consent_revoked_at
  from auth.oauth_consents c
  where c.user_id = v_user_id
    and c.client_id = v_client_id;

  if v_consent_revoked_at is not null then
    return false;
  end if;

  return true;
exception
  when others then
    -- Missing rows, malformed UUID/exp claims, duplicate rows, unsupported
    -- policy, permission errors and database errors all fail closed.
    return false;
end;
$function$;

comment on function public.ugo_mcp_oauth_session_valid_v1() is
  'UGO_MCP_OAUTH_SESSION_GUARD_V1: boolean only; JWT-derived session, client, user and consent validation';

revoke all on function public.ugo_mcp_oauth_session_valid_v1()
  from public, anon, authenticated, service_role;
grant execute on function public.ugo_mcp_oauth_session_valid_v1()
  to authenticated;

commit;
