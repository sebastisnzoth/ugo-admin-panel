-- PROPUESTA LOCAL DE ROLLBACK SIN BORRADO — NO EJECUTAR.
-- Revoca sólo los permisos de las dos funciones nuevas v1.
-- La tabla, RLS y todos los metadatos de confirmaciones permanecen intactos.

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
  if pg_catalog.to_regprocedure('public.ugo_mcp_confirmation_get_v1(text,text,uuid,uuid,uuid)') is null
     or pg_catalog.to_regprocedure('public.ugo_mcp_confirmation_compare_and_put_v1(text,text,uuid,uuid,uuid,text,jsonb,text)') is null then
    raise exception 'UGO_MCP_ROLLBACK_FUNCTION_MISSING' using errcode = '42501';
  end if;
end;
$rollback_guard$;

revoke all on function public.ugo_mcp_confirmation_get_v1(text, text, uuid, uuid, uuid)
  from public, anon, authenticated, service_role;
revoke all on function public.ugo_mcp_confirmation_compare_and_put_v1(text, text, uuid, uuid, uuid, text, jsonb, text)
  from public, anon, authenticated, service_role;

commit;
