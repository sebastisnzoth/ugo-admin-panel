# UGO MCP · revisión local de acceso al RPC

Fecha: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Alcance: únicamente lectura de archivos locales y pruebas locales. No se consultaron recursos remotos, no se ejecutó SQL, no se instaló software y no se desplegó nada.

## Veredicto

**PARTIAL — la revisión local está completa, pero la invocabilidad efectiva mediante PostgREST no está demostrada.**

No es un `PASS`: la migración es una propuesta no ejecutada y la configuración local no declara qué esquema está expuesto por PostgREST. Tampoco se afirma que el RPC esté en `private` o que TEST esté inaccesible: esos hechos no están demostrados por los archivos revisados.

**NO hay `READY FOR TWO-ACCOUNT TEST`.** Este resultado no habilita el flujo OAuth ni una prueba remota de dos cuentas.

## 1. Esquema exacto del RPC

La migración `supabase/migrations/20261218000000_ugo_mcp_oauth_session_guard_v1.sql` declara:

```text
public.ugo_mcp_oauth_session_valid_v1()
```

Evidencia:

- El preflight busca el nombre en el esquema `public` (líneas 28-29 y 37-38).
- La declaración es `create function public.ugo_mcp_oauth_session_valid_v1()` (línea 60).
- La función no recibe argumentos y devuelve `boolean` (líneas 60-61).
- No hay una declaración de esta función en `private` ni en `auth`.

La Edge Function no califica el nombre: `security.mjs:7` define `ugo_mcp_oauth_session_valid_v1` y `security.mjs:177` ejecuta `supabase.rpc(UGO_MCP_SESSION_GUARD_RPC)`. El archivo `index.ts` no configura `db.schema` ni `supabaseOptions` para cambiar el esquema del cliente. Por tanto, el esquema declarado por el SQL es `public`, pero la resolución efectiva de la llamada sin calificar no se puede certificar sólo con estos archivos.

## 2. Esquema expuesto en la configuración local de PostgREST

**No hay ningún esquema configurado explícitamente como expuesto en la configuración local revisada.**

`supabase/config.toml` tiene sólo seis líneas: comentarios y el bloque `[functions.ugo-mcp]` con `verify_jwt = false` (líneas 4-5). No contiene `[api]`, `schemas`, `db.schemas`, `PGRST_DB_SCHEMAS` ni `extra_search_path`. La búsqueda local de configuración de Supabase tampoco encontró otra declaración de esquemas expuestos.

Esto debe distinguirse de dos hechos diferentes:

- `public` es el esquema donde la migración declara el RPC.
- `public` no está declarado como expuesto por la configuración local de PostgREST.

`verify_jwt = false` sólo describe la verificación JWT de la Edge Function; no expone un esquema ni concede permisos de PostgREST.

## 3. ¿Puede `ctx.supabase.rpc()` invocarlo sin exponer esquemas internos?

La ruta estática existe:

- `index.ts:140-146` pasa `context.supabase` a `authorizeUgoRequest`.
- `index.ts:194-199` configura `withSupabase({ auth: "user", ... })`.
- `security.mjs:177` invoca el RPC sin argumentos.
- El handler no usa `context.supabaseAdmin` ni `service_role`.

Como el objeto propuesto está en `public`, la declaración actual **no requiere exponer `private` ni `auth` para ese RPC**. No obstante, la invocabilidad real mediante PostgREST queda **NO VERIFICADA** porque:

1. la migración no se ejecutó;
2. la configuración local no identifica un esquema expuesto;
3. no se verificaron los privilegios efectivos de la base o de PostgREST;
4. no se hizo una llamada runtime con el SDK o Deno.

Si un RPC estuviera en `private`, no podría invocarse mediante PostgREST mientras `private` no esté expuesto. Esa condición no corresponde a la declaración actual, que está en `public`. En cualquier caso, no se debe exponer `private` ni `auth` para resolver este acceso.

## 4. Permisos SQL declarados en la propuesta

La propuesta contiene estas sentencias, pero todavía no son permisos efectivos de una base porque no se ejecutó:

| Objeto | Instrucción local | Efecto declarado |
|---|---|---|
| `public.ugo_mcp_oauth_session_policy_v1` | `REVOKE ALL ... FROM public, anon, authenticated, service_role` (líneas 57-58) | Retira permisos directos de la tabla a esos roles. |
| `public.ugo_mcp_oauth_session_valid_v1()` | `REVOKE ALL ... FROM public, anon, authenticated, service_role` (líneas 216-217) | Retira, entre otros, `EXECUTE` a `PUBLIC` y `anon`. |
| La misma función | `GRANT EXECUTE ... TO authenticated` (líneas 218-219) | Concede ejecución exclusivamente a `authenticated` en la propuesta. |

Aquí `public` en `FROM public` es el rol pseudo-rol `PUBLIC` de PostgreSQL; no es el esquema `public`.

La migración **no incluye un `GRANT USAGE ON SCHEMA public`**. Tampoco demuestra los permisos del owner del `SECURITY DEFINER` sobre `auth.users`, `auth.sessions`, `auth.oauth_clients`, `auth.oauth_consents` o la tabla de política. La función usa `security definer` y `set search_path = ''` (líneas 63-64), pero el owner y sus privilegios efectivos requieren revisión antes de aplicarla.

## 5. Identidad y controles del RPC

El RPC no acepta identidad como argumentos. Lee `auth.role()` y `auth.jwt()` y deriva el usuario de `sub`, además de `session_id` y `client_id` (líneas 67-99). El archivo no contiene `auth.uid()`.

El cuerpo propuesto comprueba, entre otros puntos:

- rol y claims del JWT;
- usuario existente y no baneado;
- cliente OAuth existente y no eliminado;
- sesión vinculada al mismo usuario y cliente;
- `not_after`, timebox e inactividad;
- consentimiento por usuario/cliente y `revoked_at`;
- errores, filas ausentes o respuestas inválidas mediante `EXCEPTION WHEN OTHERS THEN RETURN false`.

La política no tiene fila semilla. Sin una política válida, el `SELECT ... INTO STRICT` y el manejador de excepciones producen `false`; no se inventaron valores de TEST.

## 6. Fallo cerrado de la Edge Function

`security.mjs:165-192` implementa el rechazo antes de leer el perfil:

- cliente ausente o sin `rpc`/`from`: `session_guard_unavailable`;
- excepción al llamar el RPC: `session_guard_unavailable`;
- respuesta `null`, no objeto o con `error`: `session_guard_unavailable`;
- `data` que no sea booleano: `session_guard_unavailable`;
- `data` booleano distinto de `true` (es decir, `false`): `oauth_session_invalid`; los valores no booleanos ya se rechazan en el paso anterior.

Se ejecutó localmente, sin instalar dependencias:

```text
node --test tests/contracts/ugo-mcp-edge-security.test.mjs
15 tests, 15 pass, 0 fail
```

Las pruebas incluyen específicamente error RPC, excepción, `undefined`, `null`, `data: 'true'`, `data: 1`, objeto vacío y `false` (líneas 129-140 y 188-202 de la suite). Son pruebas sintéticas/locales; no prueban PostgREST, Auth ni el despliegue remoto.

## 7. Alternativa documentada, no implementada

Se documenta, sin crear SQL ni modificar la propuesta, la siguiente alternativa condicionada a que un operador identifique un **esquema API ya expuesto**:

- una única función booleana;
- sin argumentos;
- identidad derivada del JWT;
- `SECURITY DEFINER` sólo si es imprescindible;
- `search_path = ''`;
- referencias cualificadas;
- `EXECUTE` revocado a `PUBLIC` y `anon`;
- `EXECUTE` concedido exclusivamente a `authenticated`.

La configuración local actual no demuestra cuál es ese esquema API ya expuesto. No se debe exponer `private` ni `auth` para implementar esta alternativa. Tampoco se creó una función alternativa, una tabla, una política o una autenticación paralela.

## 8. Archivos y limitaciones

Archivo de esta entrega:

- `docs/UGO_MCP_RPC_ACCESS_REVIEW.md`.

Verificación utilizada sin modificarla en esta pasada:

- `tests/contracts/ugo-mcp-edge-security.test.mjs` — **15/15 PASS**.

No se modificaron la migración, `supabase/functions/ugo-mcp/index.ts`, `security.mjs` ni `supabase/config.toml`. No se ejecutaron migraciones, no se tocaron recursos remotos ni producción, no se modificó `main` y no hay commit ni push.
