# ENTREGA I — Corrección local de confirmaciones Supabase v1

## Veredicto de este turno

**ARCHIVOS CORREGIDOS Y VERIFICADOS ESTÁTICAMENTE; DETENIDO ANTES DE CUALQUIER aplicación remota.**

La propuesta ya no utiliza `CREATE OR REPLACE FUNCTION` ni `IF NOT EXISTS`. Usa `CREATE` simples para schema, tabla, política y funciones versionadas; cualquier colisión aborta la transacción. El único `ALTER TABLE` habilita RLS sobre `ugo_mcp_confirmations_v1.records`, creada en la misma transacción. No se modifican objetos de negocio ni las tablas alertadas.

No se ejecutó SQL remoto, no se aplicó migración, no se modificó Supabase/Neon/Vercel, no se tocaron RLS de `private.push_runtime_config` o `ugo_support_private.config`, y no se hicieron commits, push, merge, PR ni deploy.

**Límite exacto de aislamiento:** no hay `psql`, `pg_format`, `pgsql-ast-parser` ni motor PostgreSQL local, y el inventario remoto no está verificado. Por tanto esta entrega no certifica sintaxis/ejecución en PostgreSQL, ACLs remotas ni aislamiento contra colisiones remotas. No se aplicó nada para intentar rodear ese bloqueo.

## Revisión estática de seguridad

| Aspecto | Implementación en la propuesta | Evidencia y límite |
|---|---|---|
| Grants | Revoca `ALL` de las funciones desde `public`, `anon`, `authenticated` y `service_role`; concede `EXECUTE` únicamente a `authenticated`. Revoca schema y tabla de los mismos roles. | Control estático presente. No se probó un rol `anon` remoto. |
| RLS y ownership | Schema/tabla dedicados; RLS habilitado; política de ownership; columnas UUID `owner_id`, `session_id`, `client_id`; comprobaciones explícitas por fila y `principal_tag`. | La tabla no recibe grants directos. No se modificó RLS de objetos existentes. |
| `SECURITY DEFINER` y owner | Ambas funciones son `SECURITY DEFINER`; una verificación final exige que table y funciones tengan el mismo owner y que ambas funciones sean definer. | El owner migrador y permisos remotos deben verificarse antes de cualquier aplicación. |
| `search_path` | `SET search_path = pg_catalog`; referencias cualificadas a schema, tabla y funciones `auth`. | Reduce search_path hijacking; no sustituye prueba en PostgreSQL. |
| `auth.uid()` / `auth.jwt()` | Exige rol `authenticated`, `auth.uid()` no nulo y claims `session_id`/`client_id` no nulos; compara los parámetros con las claims. | Fail-closed ante identidad ausente o distinta. |
| CAS / ETag | `null_etag` para creación; ETag `v1:<UUID>`; comprobación del ETag después del bloqueo y antes de actualizar. | El adaptador no reintenta conflictos. |
| Concurrencia | Transacción y `pg_advisory_xact_lock` por operación antes de leer/check/write. | Serializa el RPC; no demuestra exactly-once de la mutación de negocio. |
| Expiración | Validación de campos/tiempos, TTL máximo de 300000 ms y `clock_timestamp()` para pending, reemplazo y consumo. | El manager conserva HMAC/TTL; no hay prueba remota de reloj o expiración. |
| Replay | Estado `consumed` terminal, prohibición `consumed -> pending`, guards de consumo y transiciones de mutación; HMAC y nonce en el manager. | El RPC no verifica HMAC. No se afirma exactly-once ni integración E2E. |
| Objetos ajenos | No referencia `private.push_runtime_config`, `ugo_support_private.config`, `public.servicios` o `public.mensajes`; no crea triggers. | Verificación estática local, no inventario remoto. |

## Rollbacks preparados, no ejecutados

- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback-revoke.sql`: revoca permisos de las dos funciones v1 y conserva tabla, RLS y datos.
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback.sql`: rollback completo protegido por el marker `UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I`; elimina únicamente funciones, política, tabla y schema v1. No usa `CASCADE`; una dependencia desconocida aborta y revierte la transacción.
- Ambos tienen guards de existencia/marker. Ninguno se ejecutó ni se validó contra un backend real.

## Pruebas locales conservadas

- Suite específica del adaptador/SQL: **11/11 PASS**.
- `npm run check` y `node --check` de `confirmation.js`, `confirmationStore.js` y `supabaseConfirmationStore.js`: **PASS**.
- Suite completa de `mcp/ugo-actions`: **331/331 PASS**, `EXIT_STATUS=0`.
- Registro completo: `docs/ENTREGA_I_TEST_RESULTADO.log`.
- Diff local contra las copias previas: `docs/ENTREGA_I_CORRECCION.diff`.
- Las pruebas con `fetch`/RPC sintético son unitarias; no son integración remota ni prueba de dos cuentas/E2E.

## Hashes SHA-256 de los artefactos de esta corrección

- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1.sql` — `c86059ee8e57040261c4c88d13061b913c4e91987dd7d04cc43aee3568389e36`
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback-revoke.sql` — `d1d9b60068f968c9cb2a010e8cd7d5b95369b44fa58f2cd0c322febb3104beb4`
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback.sql` — `b490cacdabb50ba9e4560a8b28f37cf2be13cdb7a100d2b2c7c62c6cc5fbaa20`
- `mcp/ugo-actions/src/supabaseConfirmationStore.js` — `6a9145a83eebefd4bbe186ff8987523c65aa649d025d7c6373224488c4d458bc`
- `mcp/ugo-actions/test/supabase-confirmation-store.test.mjs` — `05a31dbe2759fa11324498ba5f1d72abd3c08ba03223e93fc14df3f3e5543101`
- `docs/ENTREGA_I_CORRECCION.diff` — `c687026ae36330b4c68e61942468908efa60086f4899c271f306723ff93e8624`
- `docs/ENTREGA_I_TEST_RESULTADO.log` — `a5611534733d8c8d297e7480d14e28389d18a3f8abd017aad39a041da13448e7`
- `docs/ENTREGA_I_SUPABASE_TEST_PREP.md` — `8656112b639dbe1a2c52562fb39a38fb52c18c21740641a1887792947fde4715`

El manifiesto completo, incluyendo este documento, está en `docs/ENTREGA_I_MANIFIESTO_SHA256.txt`.

## SQL íntegro corregido

```sql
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
    'etag', 'v1:' || v_row.etag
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
  p_value jsonb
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
  if coalesce(p_expected_etag, '') <> 'null_etag'
     and coalesce(p_expected_etag, '') !~ '^v1:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$' then
    raise exception 'UGO_MCP_INVALID_ETAG' using errcode = '22023';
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
    if p_expected_etag <> 'null_etag' then
      return jsonb_build_object(
        'ok', false,
        'reason', 'precondition_failed',
        'current', jsonb_build_object('value', null::jsonb, 'etag', 'null_etag')
      );
    end if;
    insert into ugo_mcp_confirmations_v1.records (
      operation_key, owner_id, session_id, client_id, principal_tag, payload, etag
    ) values (
      p_operation_key, v_uid, v_session, v_client, p_principal_tag, p_value,
      gen_random_uuid()::text
    ) returning * into v_row;
  else
    if v_row.owner_id is distinct from v_uid
       or v_row.session_id is distinct from v_session
       or v_row.client_id is distinct from v_client
       or v_row.principal_tag is distinct from p_principal_tag then
      raise exception 'UGO_MCP_PERMISSION_DENIED' using errcode = '42501';
    end if;
    if ('v1:' || v_row.etag) is distinct from p_expected_etag then
      return jsonb_build_object(
        'ok', false,
        'reason', 'precondition_failed',
        'current', jsonb_build_object('value', v_row.payload, 'etag', 'v1:' || v_row.etag)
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
    'etag', 'v1:' || v_row.etag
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
revoke all on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)
  to authenticated;
grant execute on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb)
  to authenticated;

commit;
```

## Adaptador íntegro alineado con los RPC v1

```js
import {
  ConfirmationStoreError,
  NULL_ETAG,
  StorePreconditionError,
  StoreTimeoutError,
  StoreUnavailableError,
} from "./confirmationStore.js";
import {
  assertSupabaseRequestUrl,
  parseSupabaseDestination,
} from "./runtimeConfig.js";

// v1 uses HMAC-SHA256 base64url tags and opaque, random ETags. Keep these
// checks strict: a remote adapter must never accept an arbitrary path or key.
const TAG_RE = /^[A-Za-z0-9_-]{43}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ETAG_RE = /^v1:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_TOKEN_BYTES = 8_192;

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasOwn(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function assertOperationKey(key) {
  if (typeof key !== "string" || !TAG_RE.test(key)) {
    throw new TypeError("invalid Supabase confirmation operationKey");
  }
}

function assertEtag(etag) {
  if (etag !== NULL_ETAG && (typeof etag !== "string" || !ETAG_RE.test(etag))) {
    throw new TypeError("invalid Supabase confirmation ETag");
  }
}

function assertPublishableKey(value) {
  if (typeof value !== "string" || !value || /service_role/i.test(value) || /^sb_secret_/i.test(value)) {
    throw new TypeError("a non-privileged Supabase publishable key is required");
  }
  const parts = value.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload?.role === "service_role") {
        throw new TypeError("service_role is not allowed");
      }
    } catch (error) {
      if (error instanceof TypeError) throw error;
      // Opaque publishable keys are valid. Only a well-formed JWT is inspected.
    }
  }
  return value;
}

function assertAuthContext(context) {
  const principal = context?.principal;
  if (!isObject(principal) || principal.kind !== "http" ||
      typeof principal.token !== "string" || !principal.token ||
      principal.token.length > MAX_TOKEN_BYTES || /\s/.test(principal.token) ||
      typeof principal.userId !== "string" || !UUID_RE.test(principal.userId) ||
      typeof principal.sessionId !== "string" || !UUID_RE.test(principal.sessionId) ||
      typeof principal.clientId !== "string" || !UUID_RE.test(principal.clientId) ||
      typeof context?.principalTag !== "string" || !TAG_RE.test(context.principalTag)) {
    throw new ConfirmationStoreError(
      "confirmation_principal_required",
      "a verified HTTP principal and principalTag are required for Supabase confirmation storage"
    );
  }
  return { principal, principalTag: context.principalTag };
}

function invalidResponse(write) {
  return new StoreUnavailableError("invalid Supabase confirmation store response", {
    ambiguous: write,
  });
}

function snapshotFrom(payload) {
  if (!isObject(payload) || !hasOwn(payload, "value") ||
      typeof payload.etag !== "string" || !payload.etag ||
      (payload.etag !== NULL_ETAG && !ETAG_RE.test(payload.etag))) {
    throw invalidResponse(false);
  }
  const value = payload.value;
  if (value !== null && !isObject(value)) throw invalidResponse(false);
  if ((value === null) !== (payload.etag === NULL_ETAG)) {
    throw invalidResponse(false);
  }
  return { value, etag: payload.etag };
}

function successfulSnapshot(payload, write) {
  if (!isObject(payload) || payload.ok !== true ||
      Object.keys(payload).some(key => !["ok", "value", "etag"].includes(key))) {
    throw invalidResponse(write);
  }
  try {
    return snapshotFrom(payload);
  } catch (error) {
    if (error instanceof StoreUnavailableError) throw invalidResponse(write);
    throw error;
  }
}

function writeSnapshot(payload) {
  if (isObject(payload) && payload.ok === false) {
    if (payload.reason !== "precondition_failed" ||
        Object.keys(payload).some(key => !["ok", "reason", "current"].includes(key))) {
      throw invalidResponse(true);
    }
    let current;
    try {
      current = snapshotFrom(payload.current);
    } catch {
      throw invalidResponse(true);
    }
    throw new StorePreconditionError(current);
  }
  return successfulSnapshot(payload, true);
}

/**
 * Supabase TEST adapter for the async ConfirmationStore contract.
 *
 * It calls only the two dedicated RPCs in the proposed SQL. The user JWT is
 * used solely as the Authorization header; it is never put in the RPC body or
 * persisted. The SQL function derives auth.uid()/auth.jwt() again and checks
 * owner, session, client and principalTag before reading or writing.
 *
 * This adapter is intentionally not a fallback for local/stdio mutations.
 * Every operation needs a verified HTTP principal in the manager context.
 */
export function createSupabaseConfirmationStore({
  config,
  fetchImpl = globalThis.fetch,
  requestTimeoutMs = 10_000,
} = {}) {
  if (!isObject(config) || typeof fetchImpl !== "function" ||
      !Number.isFinite(requestTimeoutMs) || requestTimeoutMs <= 0) {
    throw new TypeError("valid Supabase config, fetch and timeout are required");
  }
  const destination = parseSupabaseDestination(
    config.supabaseUrl,
    config.expectedProjectRef || config.projectRef,
    { allowLocal: config.local === true }
  );
  const publishableKey = assertPublishableKey(config.publishableKey);
  const rpcUrl = name => {
    const url = new URL(`${destination.supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/${name}`);
    assertSupabaseRequestUrl(url.toString(), destination);
    return url;
  };

  async function rpc(name, body, context, { write = false } = {}) {
    const auth = assertAuthContext(context);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
    try {
      const response = await fetchImpl(rpcUrl(name), {
        method: "POST",
        redirect: "error",
        headers: {
          accept: "application/json",
          apikey: publishableKey,
          authorization: `Bearer ${auth.principal.token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          ...body,
          p_principal_tag: auth.principalTag,
          p_user_id: auth.principal.userId,
          p_session_id: auth.principal.sessionId,
          p_client_id: auth.principal.clientId,
        }),
        signal: controller.signal,
      });
      if (!response?.ok) {
        throw new StoreUnavailableError(
          `Supabase confirmation RPC returned HTTP ${Number(response?.status) || 502}`,
          { ambiguous: write }
        );
      }
      try {
        return await response.json();
      } catch {
        throw invalidResponse(write);
      }
    } catch (error) {
      if (error instanceof ConfirmationStoreError) throw error;
      if (controller.signal.aborted) {
        throw new StoreTimeoutError("Supabase confirmation store request timed out");
      }
      throw new StoreUnavailableError("Supabase confirmation store request failed", {
        ambiguous: write,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    requiresPrincipalContext: true,

    async get(operationKey, context) {
      assertOperationKey(operationKey);
      const payload = await rpc(
        "ugo_mcp_confirmation_get_v1",
        { p_operation_key: operationKey },
        context
      );
      return successfulSnapshot(payload, false);
    },

    async compareAndPut(operationKey, expectedEtag, value, context) {
      assertOperationKey(operationKey);
      assertEtag(expectedEtag);
      assertAuthContext(context);
      if (!isObject(value) || value.operationKey !== operationKey ||
          value.principalTag !== context?.principalTag) {
        throw new TypeError("invalid Supabase confirmation record binding");
      }
      // JSON.stringify also rejects cycles and non-JSON values before network I/O.
      JSON.stringify(value);
      const payload = await rpc(
        "ugo_mcp_confirmation_compare_and_put_v1",
        {
          p_operation_key: operationKey,
          p_expected_etag: expectedEtag,
          p_value: value,
        },
        context,
        { write: true }
      );
      return writeSnapshot(payload);
    },
  };
}
```
