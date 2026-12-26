# UGO MCP — estado de OAuth Edge en TEST

Fecha de verificación: 2026-12-25 (UTC)  
Repositorio: `sebastisnzoth/ugo-admin-panel`  
PR: #634  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD auditado antes de esta nota: `7e83e10358e3d0c4659c2e2c32cf45e7c0f82d4b`

## Resultado

**BLOCKED — configuración operativa OAuth de TEST pendiente.**  
El endpoint previsto es la Edge Function `/functions/v1/ugo-mcp`. El código está diseñado para fallar cerrado y exponer sólo herramientas de lectura. La existencia de la función y de la migración no demuestra que una identidad OAuth pueda usarla.

## Evidencia remota de solo lectura

Consulta del proyecto Supabase TEST `tmossnqfwfwjrtzwcbmm`:

- Proyecto: `ACTIVE_HEALTHY`, región `sa-east-1`, PostgreSQL 17.12.
- Migración registrada: `ugo_mcp_oauth_session_guard_v1`, versión registrada `20261220234902`.
- Edge Function `ugo-mcp`: `ACTIVE`, versión `1`, `verify_jwt=false`, `import_map=true`.
- Deployment ID: `e4722312-de74-4c4c-b9be-ae03ecd9ea54`.
- SHA-256 del bundle desplegado: `b258a1f22421f771e62447c5627115e3622c9df2c829079c77c6b2eb5db75fb2`.

El código desplegado importa `authorizeUgoRequest` desde `security.mjs`, valida el JWT mediante el middleware Supabase fijado al proyecto TEST y llama al RPC `ugo_mcp_oauth_session_valid_v1` antes de registrar herramientas. La factoría se crea con `allowWrites: false`.

## Contrato de identidad

La implementación Edge valida:

- `sub`: UUID de usuario canónico.
- `session_id`: UUID de sesión.
- `client_id`: UUID del cliente OAuth, dentro de una allowlist exacta.
- `role=authenticated`, issuer, audience, `iat`, `exp` y `nbf` cuando está presente.
- RPC sin argumentos: la base deriva los claims desde `auth.jwt()`; no acepta IDs enviados por el llamante.
- El RPC compara la sesión real con `sub` y `client_id`, revisa el consentimiento OAuth y aplica la política temporal.
- El perfil `public.usuarios` debe corresponder a `sub`, estar activo y tener tipo Cliente o Proveedor. El rol UGO se deriva de ese perfil.

La documentación oficial actual de Supabase describe `sub`, `user_id`, `session_id` y `client_id` en los tokens OAuth, y documenta `auth.sessions.oauth_client_id` para relacionar sesiones con clientes. La implementación Edge usa `sub` como identidad canónica y valida el vínculo de sesión/cliente en el RPC; no depende de `user_id` para autorizar.

Referencias oficiales:
- https://supabase.com/docs/guides/auth/oauth-server/token-security
- https://supabase.com/docs/guides/auth/oauth-server/oauth-flows
- https://supabase.com/docs/guides/auth/sessions

## Bloqueos concretos

1. **Allowlist Edge:** el código carga `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS`; si la variable está ausente, la allowlist queda vacía y la validación de solicitudes autenticadas falla cerrada. No se verificó el valor efectivo de la variable ni se registró un UUID real de cliente en esta comprobación.
2. **Política de sesión:** la migración crea `public.ugo_mcp_oauth_session_policy_v1` sin insertar una fila inicial. El RPC usa una lectura estricta y devuelve `false` ante ausencia de fila o configuración desconocida. La consulta de solo lectura usada para esta nota no inspeccionó el contenido de esa tabla; por tanto, su estado efectivo queda **NO VERIFICADO**.
3. **Consentimiento y dos identidades:** no hay evidencia de tokens OAuth reales, consentimiento completado, aislamiento Cliente/Proveedor ni llamadas MCP autenticadas desde ChatGPT.
4. **Runtime:** la función está desplegada y activa, pero no se ejecutó aquí una sesión Deno/SDK autenticada real.

## Qué se necesita para continuar

Un operador autorizado de Supabase TEST debe confirmar, sin compartir secretos:

- que existe un cliente OAuth real y su UUID público;
- que el UUID debe autorizarse para UGO MCP y está configurado en la allowlist de TEST;
- los valores efectivos de time-box, inactivity timeout y política AAL de TEST;
- que la fila de política refleja esos valores;
- que el perfil Cliente y el perfil Proveedor de prueba son identidades distintas y están habilitados.

Después se puede ejecutar una prueba de solo lectura con ambas identidades, verificar rechazo cruzado y revocación, y guardar evidencia saneada. No se debe ejecutar el workflow P0 de matching como sustituto: crea y elimina usuarios y datos de TEST y no prueba OAuth/MCP.

## Límites respetados

En esta verificación no se ejecutaron SQL, migraciones ni escrituras; no se crearon clientes OAuth, usuarios, grants o consentimientos; no se modificaron secretos, variables, Auth, RLS, Edge Functions ni despliegues; no se tocó producción ni `main`; no se ejecutó P0; no se hizo merge.

**Veredicto:** infraestructura Edge/migración registradas; acceso OAuth autenticado de dos identidades **BLOCKED / NOT VERIFIED** hasta completar los puntos 1 y 2 y ejecutar la prueba real.
