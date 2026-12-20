-- PROPUESTA LOCAL DE ROLLBACK COMPLETO — NO EJECUTAR.
-- ATENCIÓN: DROP TABLE elimina los metadatos de confirmaciones de este schema
-- dedicado. No toca servicios, mensajes, matching ni tablas alertadas.
-- Para preservar datos, usar primero el rollback-revoke y exportar si se requiere.
-- No se usa CASCADE: cualquier dependencia desconocida aborta y revierte todo.

begin;

do $rollback_guard$
declare
  v_marker text;
begin
  select pg_catalog.obj_description(n.oid, 'pg_namespace') into v_marker
  from pg_catalog.pg_namespace n
  where n.nspname = 'ugo_mcp_confirmations_v1';
  if v_marker is distinct from 'UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I' then
    raise exception 'UGO_MCP_ROLLBACK_NOT_OWNED' using errcode = '42501';
  end if;
  if pg_catalog.to_regclass('ugo_mcp_confirmations_v1.records') is null then
    raise exception 'UGO_MCP_ROLLBACK_TABLE_MISSING' using errcode = '42501';
  end if;
  if pg_catalog.to_regprocedure('public.ugo_mcp_confirmation_get_v1(text,text,uuid,uuid,uuid)') is null
     or pg_catalog.to_regprocedure('public.ugo_mcp_confirmation_compare_and_put_v1(text,text,uuid,uuid,uuid,text,jsonb,text)') is null then
    raise exception 'UGO_MCP_ROLLBACK_FUNCTION_MISSING' using errcode = '42501';
  end if;
  if (select count(*) from pg_catalog.pg_policies
      where schemaname = 'ugo_mcp_confirmations_v1'
        and tablename = 'records'
        and policyname = 'ugo_mcp_confirmations_v1_owner_isolation') = 0 then
    raise exception 'UGO_MCP_ROLLBACK_POLICY_MISSING' using errcode = '42501';
  end if;
end;
$rollback_guard$;

revoke all on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)
  from public, anon, authenticated, service_role;

drop function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid);
drop function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text);
drop policy ugo_mcp_confirmations_v1_owner_isolation on ugo_mcp_confirmations_v1.records;
drop table ugo_mcp_confirmations_v1.records;
drop schema ugo_mcp_confirmations_v1;

commit;
