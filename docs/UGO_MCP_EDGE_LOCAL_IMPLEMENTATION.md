# UGO MCP · implementación local Edge/native OAuth

Fecha: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
Base: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Destino de diseño: Supabase TEST `tmossnqfwfwjrtzwcbmm`

## Estado y veredicto

Se crearon artefactos locales de una Edge Function y una propuesta SQL versionada.
**No se ejecutó SQL, no se aplicó la migración, no se desplegó la función, no se
crearon usuarios/clientes/grants y no se hizo ninguna mutación remota.**

El veredicto previo se mantiene:

**BLOCKED — SUPABASE OAUTH CONTRACT**  
**NO hay `READY FOR TWO-ACCOUNT TEST`.**

La presencia de las tablas Auth y de este código no demuestra la versión efectiva
del despliegue TEST, su JWKS, sus rutas OAuth ni su configuración de sesiones.
Las pruebas son sintéticas/locales; no son una prueba real de dos cuentas.

## Artefactos creados

- `supabase/functions/ugo-mcp/index.ts`: handler Edge con `pipeline`,
  `withOAuthProtectedResource`, `withSupabase({ auth: 'user' })` y
  `createMcpHandler`. Reutiliza el servidor MCP canónico empaquetado.
- `supabase/functions/ugo-mcp/security.mjs`: validación de claims, allowlist
  exacta de clientes, clave publishable, perfil canónico y binding de identidad.
- `supabase/functions/ugo-mcp/deno.json`: versiones fijas de MCP, Supabase y zod.
- `supabase/migrations/20261218000000_ugo_mcp_oauth_session_guard_v1.sql`:
  propuesta de RPC booleana sin argumentos y tabla de política sin semilla.
- `supabase/config.toml`: bloque exclusivo `[functions.ugo-mcp]` con
  `verify_jwt = false`; el middleware sigue siendo el portón de autenticación.
- `scripts/prepare-ugo-mcp-edge.mjs`: copia el código canónico a un vendor local
  generable antes de empaquetar la función, sin reescribir su lógica.
- `tests/contracts/ugo-mcp-edge-security.test.mjs` y
  `mcp/ugo-actions/test/identity-binding.test.mjs`: pruebas sintéticas nuevas.
- `.gitignore`: excluye `supabase/functions/ugo-mcp/vendor/`.

No se crearon un broker propio, un manager distribuido nuevo ni un fallback local
de confirmaciones. La entrega Edge queda **read-only** (`allowWrites: false`).
Las mutaciones requieren un manager remoto completo y su store autorizado; si no
existe, devuelven error y no ejecutan la operación.

## Flujo de autorización

1. La configuración se valida al iniciar la función. La URL, el issuer, el JWKS y
   el proyecto deben ser los de TEST; no se heredan claves secretas.
2. `withSupabase` verifica el access token contra el JWKS de TEST y construye
   `ctx.supabase` con el bearer del usuario y RLS. No se usa `ctx.supabaseAdmin`.
3. `authorizeUgoRequest` exige `sub`, `session_id`, `client_id`, rol
   `authenticated`, issuer/audience, temporalidad `iat`/`exp`/`nbf` válida y un
   cliente en la allowlist.
4. El RPC `ugo_mcp_oauth_session_valid_v1()` se invoca **sin argumentos**. El SQL
   lee `auth.jwt()` y comprueba, en la base de datos:
   - usuario existente y no baneado;
   - cliente OAuth existente y no eliminado;
   - sesión existente con `sessions.user_id = sub` y
     `sessions.oauth_client_id = client_id`;
   - `not_after`, timebox e inactividad según la política explícita;
   - consent activo por `user_id` y `client_id` (`revoked_at IS NULL`).
5. El perfil `public.usuarios` debe pertenecer a `sub`, estar activo y tener tipo
   canónico `cliente` o `proveedor`. Ese perfil determina `client` o `provider`;
   `user_metadata`, `app_metadata` y los argumentos del modelo no determinan rol.
6. El binder de `server.js` rechaza `userId`/`role` que no coincidan con la
   identidad ya verificada. Los callbacks canónicos conservan sus propias
   comprobaciones de `/auth/v1/user`, perfil y ownership/RLS.

## Política SQL: requisito obligatorio, sin valores inventados

La migración crea `public.ugo_mcp_oauth_session_policy_v1` pero **no inserta ninguna
fila**. Un administrador autorizado debe registrar la configuración real de TEST
después de leerla de Auth:

- `timebox_seconds`
- `inactivity_seconds`
- `allow_low_aal_seconds`

Convención: `-1` significa desconocido y produce `false`; `0` significa
deshabilitado explícitamente; un valor positivo son segundos. Si falta la fila,
hay duplicados, valores desconocidos, errores de permisos o errores de base de
datos, el RPC devuelve `false`.

La versión v1 sólo admite `allow_low_aal_seconds = 0`. Si TEST tiene low-AAL
habilitado, el guard se niega hasta que se implemente y verifique el cálculo de
AAL más alto del usuario; no se inventa ese valor.

La tabla no recibe permisos de `anon`, `authenticated`, `service_role` ni `PUBLIC`.
El definer necesita permisos de lectura de las tablas Auth y debe ejecutar con las
privilegios/RLS apropiados. Esta propuesta debe revisarse por un administrador de
base de datos antes de cualquier aplicación.

## Configuración Edge requerida

No se incluyen valores secretos ni IDs reales en el repositorio. La función exige:

- `SUPABASE_URL=https://tmossnqfwfwjrtzwcbmm.supabase.co`
- `SUPABASE_PUBLISHABLE_KEY` o `SUPABASE_PUBLISHABLE_KEYS` con una clave
  publishable; `UGO_MCP_SUPABASE_PUBLISHABLE_KEY` puede usarse como override.
- `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS`: lista CSV explícita de UUID de clientes
  OAuth autorizados. No se acepta `*`, una lista vacía ni valores inventados.
- Si se definen `SUPABASE_PUBLIC_URL` o `SUPABASE_JWKS_URL`, deben coincidir
  exactamente con TEST. El middleware recibe un JWKS URL fijo de TEST y
  `secretKeys: {}` para no heredar credenciales administrativas.

## Empaquetado del código canónico

El import fuera de `supabase/functions` no se deja como dependencia implícita del
CLI. Antes de cualquier despliegue local:

```sh
node scripts/prepare-ugo-mcp-edge.mjs
```

El script copia los 26 módulos de `mcp/ugo-actions/src` a
`supabase/functions/ugo-mcp/vendor/ugo-actions/src/` y añade imports explícitos de
`node:process`/`node:buffer` sólo donde Deno los necesita. El vendor está ignorado
por Git; el código fuente canónico no se duplica ni se modifica por este script.

## Verificación ejecutada

- `node --test tests/contracts/ugo-mcp-edge-security.test.mjs`: **14/14 PASS**.
- `node --loader ./test/h-sdk-stub-loader.mjs --test test/server.test.mjs test/identity-binding.test.mjs`
  desde `mcp/ugo-actions`: **6/6 PASS**.
- Import del vendor generado con el loader sintético: **OK**.
- `node --check` de los módulos JS y `--experimental-strip-types --check` del
  entrypoint TS: **exit 0**.

No hay Deno, Supabase CLI, `psql`, `pg_format` ni `tsc` disponibles en este
entorno; el type stripping de Node no equivale a typecheck de Deno ni valida SQL.

Una ejecución amplia adicional no se acepta como validación: la suite de OAuth
contract no pudo cargar `typescript`, y el harness HTTP sintético combinado
obtuvo **37/41**, con cuatro aserciones fallidas en rutas legacy/simuladas. No se
modificaron esas rutas para ocultar el resultado ni se presenta como PASS.

## Pendientes antes de una prueba remota autorizada

1. Revisar y aplicar la migración sólo con autorización expresa y con el owner
   correcto; registrar la política real de TEST.
2. Configurar la Edge Function con la clave publishable y la allowlist real,
   sin `service_role`, y empaquetar el vendor.
3. Verificar en TEST la versión de Auth, JWKS, issuer/audience, claims OAuth y
   comportamiento de `/user`/UserInfo; no asumir compatibilidad por la referencia
   v2.200.0.
4. Ejecutar primero las pruebas con el SDK/Deno real y después, sólo con permiso
   explícito, la matriz de dos cuentas, cross-user, cross-client, revocación,
   expiración, timebox/inactividad y fallos de red.

Hasta entonces permanecen **BLOCKED** y **NO READY FOR TWO-ACCOUNT TEST**.
