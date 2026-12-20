-- PROPUESTA LOCAL v1 ADITIVA — NO EJECUTAR SIN AUTORIZACION EXPRESA.
-- Namespace dedicado y versionado: ugo_mcp_confirmations_v1.
-- Cada CREATE es simple: cualquier colisión aborta la transacción.
-- El único ALTER TABLE habilita RLS sobre la tabla creada por esta misma
-- transacción; nunca se aplica a un objeto preexistente.
-- No se requiere service_role, ni secretos productivos, tarjeta o upgrade.

begin;

do $preflight$
begin
  if exists (
    select 1 from pg_catalog.pg_namespace
    where nspname = 'ugo_mcp_confirmations_v1'
  ) then
    raise exception 'UGO_MCP_SCHEMA_COLLISION' using errcode = '42P06';
  end if;

  if pg_catalog.to_regclass('ugo_mcp_confirmations_v1.records') is not null then
    raise exception 'UGO_MCP_TABLE_COLLISION' using errcode = '42P07';
  end if;

  if exists (
    select 1
    from pg_catalog.pg_proc p
    join pg_catalog.pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'ugo_mcp_confirmation_get_v1',
        'ugo_mcp_confirmation_compare_and_put_v1'
      )
  ) then
    raise exception 'UGO_MCP_FUNCTION_COLLISION' using errcode = '42P05';
  end if;

  if exists (
    select 1 from pg_catalog.pg_policies
    where schemaname = 'ugo_mcp_confirmations_v1'
      and tablename = 'records'
      and policyname = 'ugo_mcp_confirmations_v1_owner_isolation'
  ) then
    raise exception 'UGO_MCP_POLICY_COLLISION' using errcode = '42P05';
  end if;
end;
$preflight$;

create schema ugo_mcp_confirmations_v1;
comment on schema ugo_mcp_confirmations_v1 is 'UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I';
revoke all on schema ugo_mcp_confirmations_v1 from public, anon, authenticated, service_role;

create table ugo_mcp_confirmations_v1.records (
  operation_key text primary key,
  owner_id uuid not null,
  session_id uuid not null,
  client_id uuid not null,
  principal_tag text not null,
  -- HMAC-derived, operation-scoped write capability. This column is never
  -- returned by either RPC and never contains the manager's raw HMAC key.
  write_proof text not null,
  payload jsonb not null,
  etag text not null default gen_random_uuid()::text,
  revision bigint not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint ugo_mcp_confirmations_v1_key_format check (
    operation_key ~ '^[A-Za-z0-9_-]{43}$'
  ),
  constraint ugo_mcp_confirmations_v1_principal_format check (
    principal_tag ~ '^[A-Za-z0-9_-]{43}$'
  ),
  constraint ugo_mcp_confirmations_v1_write_proof_format check (
    write_proof ~ '^[A-Za-z0-9_-]{43}$'
  ),
  constraint ugo_mcp_confirmations_v1_etag_format check (
    etag ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
  ),
  constraint ugo_mcp_confirmations_v1_revision_positive check (revision > 0),
  constraint ugo_mcp_confirmations_v1_payload_object check (jsonb_typeof(payload) = 'object')
);

-- Solely the table created above in this transaction; no existing table is altered.
alter table ugo_mcp_confirmations_v1.records enable row level security;
revoke all on ugo_mcp_confirmations_v1.records from public, anon, authenticated, service_role;

create policy ugo_mcp_confirmations_v1_owner_isolation
on ugo_mcp_confirmations_v1.records
for all to authenticated
using (
  owner_id = auth.uid()
  and session_id = (nullif(auth.jwt() ->> 'session_id', ''))::uuid
  and client_id = (nullif(auth.jwt() ->> 'client_id', ''))::uuid
)
with check (
  owner_id = auth.uid()
  and session_id = (nullif(auth.jwt() ->> 'session_id', ''))::uuid
  and client_id = (nullif(auth.jwt() ->> 'client_id', ''))::uuid
);

create function public.ugo_mcp_confirmation_get_v1(
  p_operation_key text,
  p_principal_tag text,
  p_user_id uuid,
  p_session_id uuid,
  p_client_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_role text := auth.role();
  v_uid uuid := auth.uid();
  v_jwt jsonb := auth.jwt();
  v_session uuid;
  v_client uuid;
  v_row ugo_mcp_confirmations_v1.records%rowtype;
begin
  if v_role is distinct from 'authenticated' or v_uid is null then
    raise exception 'UGO_MCP_AUTHENTICATED_REQUIRED' using errcode = '42501';
  end if;
  v_session := (nullif(v_jwt ->> 'session_id', ''))::uuid;
  v_client := (nullif(v_jwt ->> 'client_id', ''))::uuid;
  if v_session is null or v_client is null then
    raise exception 'UGO_MCP_IDENTITY_CLAIMS_REQUIRED' using errcode = '42501';
  end if;
  if p_user_id is distinct from v_uid
     or p_session_id is distinct from v_session
     or p_client_id is distinct from v_client then
    raise exception 'UGO_MCP_IDENTITY_MISMATCH' using errcode = '42501';
  end if;
  if coalesce(p_operation_key, '') !~ '^[A-Za-z0-9_-]{43}$'
     or coalesce(p_principal_tag, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'UGO_MCP_INVALID_KEY' using errcode = '22023';
  end if;

  select c.* into v_row
  from ugo_mcp_confirmations_v1.records c
  where c.operation_key = p_operation_key;
  if not found then
    return jsonb_build_object('ok', true, 'value', null::jsonb, 'etag', 'null_etag');
  end if;
  if v_row.owner_id is distinct from v_uid
     or v_row.session_id is distinct from v_session
     or v_row.client_id is distinct from v_client
     or v_row.principal_tag is distinct from p_principal_tag then
    raise exception 'UGO_MCP_PERMISSION_DENIED' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'ok', true,
    'value', v_row.payload,
    'etag', 'v1:' || lower(v_row.etag)
  );
end;
$function$;

create function public.ugo_mcp_confirmation_compare_and_put_v1(
  p_operation_key text,
  p_principal_tag text,
  p_user_id uuid,
  p_session_id uuid,
  p_client_id uuid,
  p_expected_etag text,
  p_value jsonb,
  p_write_proof text
)
returns jsonb
language plpgsql
security definer
set search_path = pg_catalog
as $function$
declare
  v_role text := auth.role();
  v_uid uuid := auth.uid();
  v_jwt jsonb := auth.jwt();
  v_session uuid;
  v_client uuid;
  v_row ugo_mcp_confirmations_v1.records%rowtype;
  v_created_at bigint;
  v_expires_at bigint;
  v_consumed_at bigint;
  v_now_ms bigint;
  v_expected_etag text;
begin
  if v_role is distinct from 'authenticated' or v_uid is null then
    raise exception 'UGO_MCP_AUTHENTICATED_REQUIRED' using errcode = '42501';
  end if;
  v_session := (nullif(v_jwt ->> 'session_id', ''))::uuid;
  v_client := (nullif(v_jwt ->> 'client_id', ''))::uuid;
  if v_session is null or v_client is null then
    raise exception 'UGO_MCP_IDENTITY_CLAIMS_REQUIRED' using errcode = '42501';
  end if;
  if p_user_id is distinct from v_uid
     or p_session_id is distinct from v_session
     or p_client_id is distinct from v_client then
    raise exception 'UGO_MCP_IDENTITY_MISMATCH' using errcode = '42501';
  end if;
  if coalesce(p_operation_key, '') !~ '^[A-Za-z0-9_-]{43}$'
     or coalesce(p_principal_tag, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'UGO_MCP_INVALID_KEY' using errcode = '22023';
  end if;
  if coalesce(p_write_proof, '') !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'UGO_MCP_INVALID_WRITE_PROOF' using errcode = '22023';
  end if;
  -- Both adapter and SQL accept upper/mixed-case hex but compare only the
  -- canonical lower-case representation. null_etag remains case-sensitive.
  v_expected_etag := coalesce(p_expected_etag, '');
  if v_expected_etag <> 'null_etag' then
    v_expected_etag := lower(v_expected_etag);
    if v_expected_etag !~ '^v1:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
      raise exception 'UGO_MCP_INVALID_ETAG' using errcode = '22023';
    end if;
  end if;

  if p_value is null or coalesce(jsonb_typeof(p_value), '') <> 'object' then
    raise exception 'UGO_MCP_INVALID_RECORD' using errcode = '22023';
  end if;
  if (select count(*) from jsonb_object_keys(p_value)) <> 11
     or exists (
       select 1 from jsonb_object_keys(p_value) as k(key)
       where k.key not in (
         'version', 'operationKey', 'nonce', 'principalTag', 'tool',
         'operationTag', 'status', 'createdAt', 'expiresAt', 'consumedAt',
         'mutation'
       )
     ) then
    raise exception 'UGO_MCP_INVALID_RECORD_FIELDS' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_value -> 'mutation'), '') <> 'object'
     or (select count(*) from jsonb_object_keys(p_value -> 'mutation')) <> 3
     or exists (
       select 1 from jsonb_object_keys(p_value -> 'mutation') as k(key)
       where k.key not in ('key', 'state', 'updatedAt')
     ) then
    raise exception 'UGO_MCP_INVALID_MUTATION_FIELDS' using errcode = '22023';
  end if;
  if coalesce(p_value ->> 'version', '') <> '1'
     or p_value ->> 'operationKey' is distinct from p_operation_key
     or p_value ->> 'principalTag' is distinct from p_principal_tag
     or coalesce(p_value ->> 'nonce', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
     or coalesce(p_value ->> 'tool', '') !~ '^ugo_[a-z0-9_]{1,80}$'
     or coalesce(p_value ->> 'operationTag', '') !~ '^[A-Za-z0-9_-]{43}$'
     or coalesce(p_value ->> 'status', '') not in ('pending', 'consumed')
     or coalesce(p_value -> 'mutation' ->> 'key', '') !~ '^[A-Za-z0-9_-]{43}$'
     or coalesce(p_value -> 'mutation' ->> 'state', '') not in (
       'not_started', 'in_flight', 'succeeded', 'failed', 'unknown', 'not_requested'
     ) then
    raise exception 'UGO_MCP_INVALID_RECORD_VALUES' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_value -> 'createdAt'), '') <> 'number'
     or coalesce(jsonb_typeof(p_value -> 'expiresAt'), '') <> 'number' then
    raise exception 'UGO_MCP_INVALID_TIMESTAMPS' using errcode = '22023';
  end if;
  v_created_at := (p_value ->> 'createdAt')::bigint;
  v_expires_at := (p_value ->> 'expiresAt')::bigint;
  if v_created_at < 0 or v_expires_at <= v_created_at
     or v_expires_at - v_created_at > 300000
     or v_created_at > 9007199254740991
     or v_expires_at > 9007199254740991 then
    raise exception 'UGO_MCP_INVALID_EXPIRATION' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_value -> 'mutation' -> 'updatedAt'), '') = 'number'
     and (
       (p_value -> 'mutation' ->> 'updatedAt')::bigint < 0
       or (p_value -> 'mutation' ->> 'updatedAt')::bigint > 9007199254740991
     ) then
    raise exception 'UGO_MCP_INVALID_MUTATION_TIME' using errcode = '22023';
  end if;
  v_now_ms := floor(extract(epoch from clock_timestamp()) * 1000)::bigint;
  if p_value ->> 'status' = 'pending'
     and (v_created_at > v_now_ms or v_expires_at <= v_now_ms) then
    raise exception 'UGO_MCP_CONFIRMATION_EXPIRED' using errcode = '22023';
  end if;
  if p_value ->> 'status' = 'pending' then
    if p_value -> 'consumedAt' is distinct from 'null'::jsonb
       or p_value -> 'mutation' ->> 'state' is distinct from 'not_started'
       or p_value -> 'mutation' -> 'updatedAt' is distinct from 'null'::jsonb then
      raise exception 'UGO_MCP_INVALID_PENDING_RECORD' using errcode = '22023';
    end if;
  else
    if coalesce(jsonb_typeof(p_value -> 'consumedAt'), '') <> 'number'
       or (
         coalesce(jsonb_typeof(p_value -> 'mutation' -> 'updatedAt'), '') = 'number'
         and p_value -> 'mutation' ->> 'state' = 'not_started'
       ) then
      raise exception 'UGO_MCP_INVALID_CONSUMED_RECORD' using errcode = '22023';
    end if;
    v_consumed_at := (p_value ->> 'consumedAt')::bigint;
    if v_consumed_at < v_created_at
       or v_consumed_at > 9007199254740991 then
      raise exception 'UGO_MCP_INVALID_CONSUMED_AT' using errcode = '22023';
    end if;
    if p_value -> 'mutation' ->> 'state' = 'not_started'
       and p_value -> 'mutation' -> 'updatedAt' is distinct from 'null'::jsonb then
      raise exception 'UGO_MCP_INVALID_CONSUMED_RECORD' using errcode = '22023';
    end if;
    if p_value -> 'mutation' ->> 'state' <> 'not_started'
       and coalesce(jsonb_typeof(p_value -> 'mutation' -> 'updatedAt'), '') <> 'number' then
      raise exception 'UGO_MCP_INVALID_MUTATION_TIME' using errcode = '22023';
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('ugo_mcp_confirmations_v1:' || p_operation_key, 0)
  );
  select c.* into v_row
  from ugo_mcp_confirmations_v1.records c
  where c.operation_key = p_operation_key;

  if not found then
    if p_value ->> 'status' is distinct from 'pending' then
      raise exception 'UGO_MCP_INVALID_CREATION' using errcode = '22023';
    end if;
    if v_expected_etag <> 'null_etag' then
      return jsonb_build_object(
        'ok', false,
        'reason', 'precondition_failed',
        'current', jsonb_build_object('value', null::jsonb, 'etag', 'null_etag')
      );
    end if;
    insert into ugo_mcp_confirmations_v1.records (
      operation_key, owner_id, session_id, client_id, principal_tag,
      write_proof, payload, etag
    ) values (
      p_operation_key, v_uid, v_session, v_client, p_principal_tag,
      p_write_proof, p_value, gen_random_uuid()::text
    ) returning * into v_row;
  else
    if v_row.owner_id is distinct from v_uid
       or v_row.session_id is distinct from v_session
       or v_row.client_id is distinct from v_client
       or v_row.principal_tag is distinct from p_principal_tag then
      raise exception 'UGO_MCP_PERMISSION_DENIED' using errcode = '42501';
    end if;
    -- The capability is stable for the operation, including nonce replacement.
    -- It is a separate column and is never returned by get or CAS responses.
    if v_row.write_proof is distinct from p_write_proof then
      raise exception 'UGO_MCP_WRITE_PROOF_REQUIRED' using errcode = '42501';
    end if;
    if ('v1:' || lower(v_row.etag)) is distinct from v_expected_etag then
      return jsonb_build_object(
        'ok', false,
        'reason', 'precondition_failed',
        'current', jsonb_build_object('value', v_row.payload, 'etag', 'v1:' || lower(v_row.etag))
      );
    end if;

    -- An identical retry is a true no-op, including consumed records. It must
    -- preserve both the ETag and revision; stale ETags still fail above.
    if p_value = v_row.payload then
      return jsonb_build_object(
        'ok', true,
        'value', v_row.payload,
        'etag', 'v1:' || lower(v_row.etag)
      );
    end if;

    if v_row.payload ->> 'status' = 'pending' then
      if v_row.payload -> 'mutation' ->> 'state' is distinct from 'not_started'
         or v_row.payload -> 'mutation' -> 'updatedAt' is distinct from 'null'::jsonb then
        raise exception 'UGO_MCP_INVALID_EXISTING_RECORD' using errcode = '22023';
      end if;
      if p_value ->> 'status' = 'pending' then
        if p_value ->> 'nonce' = v_row.payload ->> 'nonce'
           or p_value ->> 'tool' is distinct from v_row.payload ->> 'tool'
           or p_value ->> 'operationTag' is distinct from v_row.payload ->> 'operationTag' then
          raise exception 'UGO_MCP_INVALID_REPLACEMENT' using errcode = '22023';
        end if;
      else
        if p_value ->> 'nonce' is distinct from v_row.payload ->> 'nonce'
           or p_value ->> 'tool' is distinct from v_row.payload ->> 'tool'
           or p_value ->> 'operationTag' is distinct from v_row.payload ->> 'operationTag'
           or p_value ->> 'createdAt' is distinct from v_row.payload ->> 'createdAt'
           or p_value ->> 'expiresAt' is distinct from v_row.payload ->> 'expiresAt'
           or p_value -> 'mutation' ->> 'key' is distinct from v_row.payload -> 'mutation' ->> 'key'
           or p_value -> 'mutation' ->> 'state' is distinct from 'not_started'
           or p_value -> 'mutation' -> 'updatedAt' is distinct from 'null'::jsonb then
          raise exception 'UGO_MCP_INVALID_CONSUMPTION' using errcode = '22023';
        end if;
        if v_created_at > v_now_ms or v_expires_at <= v_now_ms
           or v_consumed_at > v_now_ms then
          raise exception 'UGO_MCP_CONFIRMATION_EXPIRED' using errcode = '22023';
        end if;
      end if;
    elsif v_row.payload ->> 'status' = 'consumed' then
      if p_value ->> 'status' is distinct from 'consumed'
         or p_value ->> 'nonce' is distinct from v_row.payload ->> 'nonce'
         or p_value ->> 'tool' is distinct from v_row.payload ->> 'tool'
         or p_value ->> 'operationTag' is distinct from v_row.payload ->> 'operationTag'
         or p_value ->> 'createdAt' is distinct from v_row.payload ->> 'createdAt'
         or p_value ->> 'expiresAt' is distinct from v_row.payload ->> 'expiresAt'
         or p_value ->> 'consumedAt' is distinct from v_row.payload ->> 'consumedAt'
         or p_value -> 'mutation' ->> 'key' is distinct from v_row.payload -> 'mutation' ->> 'key' then
        raise exception 'UGO_MCP_INVALID_CONSUMED_TRANSITION' using errcode = '22023';
      end if;
      if p_value -> 'mutation' ->> 'state' = v_row.payload -> 'mutation' ->> 'state' then
        if p_value -> 'mutation' -> 'updatedAt' is distinct from
           v_row.payload -> 'mutation' -> 'updatedAt' then
          raise exception 'UGO_MCP_INVALID_MUTATION_NOOP' using errcode = '22023';
        end if;
      elsif not (
        (v_row.payload -> 'mutation' ->> 'state' = 'not_started'
         and p_value -> 'mutation' ->> 'state' in ('in_flight', 'not_requested', 'unknown'))
        or
        (v_row.payload -> 'mutation' ->> 'state' = 'in_flight'
         and p_value -> 'mutation' ->> 'state' in ('succeeded', 'failed', 'unknown'))
      ) then
        raise exception 'UGO_MCP_INVALID_MUTATION_TRANSITION' using errcode = '22023';
      end if;
      if coalesce(jsonb_typeof(v_row.payload -> 'mutation' -> 'updatedAt'), '') = 'number'
         and coalesce(jsonb_typeof(p_value -> 'mutation' -> 'updatedAt'), '') = 'number'
         and (p_value -> 'mutation' ->> 'updatedAt')::bigint
             < (v_row.payload -> 'mutation' ->> 'updatedAt')::bigint then
        raise exception 'UGO_MCP_MUTATION_TIME_REGRESSION' using errcode = '22023';
      end if;
    else
      raise exception 'UGO_MCP_INVALID_EXISTING_RECORD' using errcode = '22023';
    end if;

    update ugo_mcp_confirmations_v1.records c
    set payload = p_value,
        etag = gen_random_uuid()::text,
        revision = c.revision + 1,
        updated_at = now()
    where c.operation_key = p_operation_key
    returning * into v_row;
  end if;

  return jsonb_build_object(
    'ok', true,
    'value', v_row.payload,
    'etag', 'v1:' || lower(v_row.etag)
  );
end;
$function$;

-- Both functions and the table are created by this same migration owner.
-- Any owner or SECURITY DEFINER mismatch aborts the whole transaction.
do $verify_owners$
declare
  v_table_owner oid;
  v_get_owner oid;
  v_put_owner oid;
  v_get_definer boolean;
  v_put_definer boolean;
begin
  select c.relowner into strict v_table_owner
  from pg_catalog.pg_class c
  join pg_catalog.pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'ugo_mcp_confirmations_v1'
    and c.relname = 'records'
    and c.relkind = 'r';

  select p.proowner, p.prosecdef into strict v_get_owner, v_get_definer
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'ugo_mcp_confirmation_get_v1';

  select p.proowner, p.prosecdef into strict v_put_owner, v_put_definer
  from pg_catalog.pg_proc p
  join pg_catalog.pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
    and p.proname = 'ugo_mcp_confirmation_compare_and_put_v1';

  if v_table_owner is null
     or v_get_owner is distinct from v_table_owner
     or v_put_owner is distinct from v_table_owner
     or v_get_definer is distinct from true
     or v_put_definer is distinct from true then
    raise exception 'UGO_MCP_OWNER_MISMATCH' using errcode = '42501';
  end if;
end;
$verify_owners$;

revoke all on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)
  from public, anon, authenticated, service_role;
grant execute on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)
  to authenticated;
grant execute on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)
  to authenticated;

commit;
