# UGO MCP · preflight local para prueba E2E de dos cuentas

Fecha: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Alcance: revisión y pruebas exclusivamente locales. No se consultaron recursos remotos ni conectores, no se ejecutó SQL ni migraciones, no se crearon o modificaron usuarios, clientes OAuth, autorizaciones o consentimientos, no se modificó Auth/RLS, no se desplegó nada, no se instalaron dependencias y no se usó `service_role`.

## Veredicto

**BLOCKED — NO hay `READY FOR TWO-ACCOUNT TEST`.**

Los controles locales de empaquetado, sintaxis, contrato estático del RPC y lectura por defecto del Edge pasaron. No está demostrado el contrato OAuth efectivo del despliegue, la exposición/permisos de PostgREST, la configuración real de clientes y temporalidad, ni el entorno de ejecución Deno/SDK real. Además, el repositorio conserva adaptadores heredados con un opt-in condicional de escrituras; por eso no se puede certificar una garantía global de «sólo lectura» sin acotar el despliegue al Edge de solo lectura.

Este informe no habilita una prueba remota de dos cuentas. No se ejecutó ninguna matriz E2E con Cliente y Proveedor.

## Estado por bloqueo

| Bloqueo | Estado | Evidencia y límite |
|---|---|---|
| OAuth: claims y binding | **BLOCKED REMOTO** | El diseño Edge usa `sub`, `session_id` y `client_id`, no exige `user_id` y concentra el vínculo en el RPC propuesto. El adaptador HTTP heredado exige claims/autorizaciones no garantizados. No hay tokens ni versión efectiva de TEST verificados. |
| PostgREST: exposición de `public` | **BLOCKED** | La configuración versionada local no declara los esquemas expuestos. No se puede determinar inclusión ni exclusión remota. |
| RPC: firma/retorno/permisos | **ESTÁTICO PASS / EFECTIVO BLOCKED** | Firma sin argumentos, `returns boolean`, llamada sin argumentos y permisos declarados son coherentes. La migración no se ejecutó; propietario, RLS, USAGE/EXECUTE efectivos y dependencias Auth no están demostrados. |
| Allowlist OAuth | **FORMATO DOCUMENTADO / VALORES BLOCKED** | `.env.example` conserva la variable vacía. Faltan los UUID reales autorizados y la configuración del entorno Edge. |
| Política temporal | **BLOCKED** | La tabla es una propuesta sin fila semilla. Faltan valores reales de TEST y la identificación de quién debe registrarlos. |
| Deno y SDK MCP/Supabase real | **BLOCKED** | No hay Deno, Supabase CLI, `psql`, `pg_format`, `docker`, `tsc` ni `node_modules` locales. El loader es sintético. |
| Mutaciones en Edge | **PASS LOCAL LIMITADO** | `allowWrites:false`, control de registro y sonda sintética: 9 lecturas, 0 mutaciones, 0 llamadas de red. No es prueba del SDK real. |
| Ausencia de rutas alternativas de mutación | **BLOCKED PARA LA GARANTÍA GLOBAL** | Stdio y HTTP/Vercel tienen opt-in condicional de escrituras. El valor por defecto es de solo lectura/fallo cerrado, pero no se inspeccionó ni modificó el entorno desplegado. |
| Pruebas locales específicas | **PASS LOCAL LIMITADO** | Edge 15/15, identidad de solo lectura 1/1, sonda de solo lectura, vendor 9/0 y sintaxis 52 JS + 1 TS. Ninguna es E2E remota. |

## 1. OAuth, claims e identidad

### Fuentes locales revisadas

Se revisaron el código existente y la evidencia ya disponible en:

- `docs/UGO_TEST_OAUTH_RESOLUTION.md`: referencia `supabase/auth` `v2.200.0` y sus límites.
- `docs/UGO_TEST_OAUTH_OFFICIAL_CONTRACT.md`: esquema público de grants y rutas Auth.
- `supabase/functions/ugo-mcp/security.mjs` y `index.ts`: camino Edge.
- `mcp/ugo-actions/src/http.js`, `oauthBinding.js` y `jwtJwks.js`: adapter HTTP/stdio heredado.

No se usaron fuentes web ni conectores en esta pasada; la referencia se toma de documentos locales. La referencia `v2.200.0` es un contrato de referencia, **no prueba la versión desplegada en TEST**.

### Claims: qué está disponible y qué se puede validar

| Claim | Referencia local `v2.200.0` | Validación en el camino Edge | Conclusión |
|---|---|---|---|
| `sub` | UUID del usuario; identidad canónica. | Obligatorio como UUIDv4 por el regex actual; se usa como `userId`. | Validable estáticamente; falta token real y binding efectivo en la base. |
| `user_id` | No está declarado de forma consistente en `AccessTokenClaims`; no debe exigirse como requisito base. | Edge no lo exige ni lo usa. El adapter HTTP heredado sí lo exige. | No hay un binding Edge con este claim que pueda afirmarse; no se inventó ni se exigió para el Edge. |
| `session_id` | UUID de sesión para tokens de sesión/OAuth. | Obligatorio como UUIDv4; se compara con `auth.sessions.id` en la propuesta SQL. | Requiere token real, sesión existente y permisos efectivos. |
| `client_id` | UUID del cliente OAuth cuando corresponde al token OAuth. | Obligatorio como UUIDv4 y miembro exacto de la allowlist; se compara con `auth.sessions.oauth_client_id`. | Requiere client ID real, allowlist y binding efectivo en la base. |
| `role` | Rol del access token; el flujo espera `authenticated`. | Exige exactamente `authenticated`. | Validable con token real; no se asume por metadatos. |
| `iss`, `aud` | Emisor y audiencia del token. | Exige el emisor fijado a TEST y la audiencia `authenticated` (cadena o arreglo de un elemento). | Los valores efectivos del despliegue siguen pendientes. |
| `iat`, `exp` | Temporalidad emitida por Auth. | Exige enteros seguros, `exp > now`, `iat <= now + 60 s` y `iat < exp`. | Validación local sintética; no prueba `CheckValidity` del servidor. |
| `nbf` | Claim opcional admitido por el código. | Si está presente, exige entero seguro, no futuro más allá de 60 s y `nbf < exp`. | Su ausencia no se rellena ni se inventa. |
| `scope`/scopes OIDC | Permisos OIDC, no permisos SQL/RLS. | Edge no los usa como autoridad de rol o acceso a datos. | No sustituyen binding, consentimiento, perfil ni RLS. |
| `user_metadata`, `app_metadata` | Metadatos del usuario, no binding autoritativo. | No se usan para identidad o rol. | No son una vía para eludir el fallo cerrado. |

El regex de `security.mjs` acepta actualmente UUID **v4** para `sub`, `session_id` y `client_id`. La referencia no autoriza a suponer que todos los tokens o hooks personalizados del despliegue usen esa versión. Si un token real no cumple el formato exigido, el comportamiento es rechazo, no normalización ni inferencia.

### Binding estático del camino Edge

La cadena propuesta es:

1. `sub` se valida como identidad del usuario; no se exige `user_id`.
2. `session_id` y `client_id` se validan junto con rol, emisor, audiencia, temporalidad y allowlist.
3. `authorizeUgoRequest` llama `supabase.rpc("ugo_mcp_oauth_session_valid_v1")` **sin segundo argumento**.
4. La propuesta SQL lee `auth.jwt()` y deriva `sub`, `session_id` y `client_id`; no recibe identidad desde el llamante.
5. La propuesta compara `auth.sessions.user_id` con `sub` y `auth.sessions.oauth_client_id` con `client_id`, y revisa consentimiento por `user_id`/`client_id`.
6. El perfil `public.usuarios` debe tener `id = sub`, `activo = true` y `tipo` exactamente `cliente` o `proveedor`; ese perfil determina `client` o `provider`.
7. `bindUgoIdentity` rechaza argumentos `userId`/`role` que no coincidan con la identidad ya verificada.

**Resultado:** diseño coherente y de fallo cerrado a nivel estático/sintético. **No está demostrado el vínculo efectivo** porque el RPC no se aplicó, no se verificaron RLS/permisos y no se obtuvieron tokens reales. El claim `user_id` no forma parte de esta cadena Edge; si se requiere compararlo porque el despliegue lo emite, falta evidencia y una decisión autorizada, no se debe asumir.

### Bloqueo del adapter HTTP heredado

`mcp/ugo-actions/src/http.js:364-389` exige `claims.user_id`, compara `sub`, el usuario de Auth y `user_id`, y consulta `/auth/v1/user/oauth/grants`. `oauthBinding.js` además exige `grant.user_id` y `grant.session_id`.

La evidencia local del contrato oficial indica que la respuesta pública de grants contiene `client`, `scopes` y `granted_at`, no esos dos campos, y que la ruta está protegida con autenticación que no admite el token bearer de cliente OAuth en la referencia revisada. Por tanto:

- los fixtures heredados no son evidencia de Supabase real;
- el adapter HTTP heredado queda **BLOCKED por contrato** para esta E2E;
- no se sustituyó por `/user` o UserInfo como supuesto desbloqueo: la revisión previa muestra que esos controles, por sí solos, no demuestran el vínculo sesión/usuario/cliente/consentimiento.

No se modificó este adapter ni se habilitó una ruta alternativa.

## 2. PostgREST y RPC

### Configuración versionada: resultado exacto

La búsqueda local encontró:

- `supabase/config.toml`: sólo el bloque `[functions.ugo-mcp]` con `verify_jwt = false`; no contiene `[api]`, `schemas`, `db.schemas`, `PGRST_DB_SCHEMAS` ni `extra_search_path`.
- `hive/console-api/Dockerfile` y `supabase/functions/ugo-hive-backup-receiver/config.toml`: no declaran esquemas PostgREST para `ugo-mcp`.
- No se encontraron Docker Compose ni otro archivo de configuración PostgREST en el repositorio local.
- `.env.example` no declara esquemas expuestos.

**Conclusión: no es posible determinar mediante la configuración versionada disponible si `public` está incluido en los esquemas API.** La ausencia de una declaración no prueba exclusión; una migración que crea objetos en `public` tampoco prueba exposición. No se modificó configuración ni se afirmó exposición remota.

Comando de inventario reproducible:

```sh
find . -path './.git' -prune -o -path './node_modules' -prune -o \
  -type f \( -iname '*postgrest*' -o -iname 'docker-compose*.yml' \
  -o -iname 'docker-compose*.yaml' -o -iname 'compose*.yml' \
  -o -iname 'compose*.yaml' -o -name 'config.toml' -o -name 'Dockerfile' \) \
  -print | sort
grep -RIn --exclude-dir=.git --exclude-dir=node_modules --exclude-dir=vendor \
  -E 'PGRST_DB_SCHEMAS|db\.schemas|extra_search_path|\[api\]|schemas[[:space:]]*=' .
```

### Contrato declarado de la propuesta SQL

Archivo: `supabase/migrations/20261218000000_ugo_mcp_oauth_session_guard_v1.sql`.

| Aspecto | Declaración local | Estado |
|---|---|---|
| Firma | `public.ugo_mcp_oauth_session_valid_v1()` sin argumentos. | Coherente con la llamada Edge sin argumentos. |
| Retorno | `returns boolean`. | Coherente con el chequeo estricto de Edge; no ejecutado. |
| Identidad | Lee `auth.role()` y `auth.jwt()`; no acepta parámetros de identidad. | Diseño de fallo cerrado; requiere JWT/PostgREST efectivo. |
| Dependencias | `auth.users(id,banned_until)`, `auth.oauth_clients(id,deleted_at)`, `auth.sessions(id,user_id,oauth_client_id,not_after,created_at,refreshed_at)`, `auth.oauth_consents(user_id,client_id,revoked_at)` y la tabla de política. | Esquemas, versiones y privilegios efectivos pendientes. |
| Definer | `security definer`, `set search_path = ''`. | Propietario, privilegios y bypass/RLS no demostrados. |
| Permisos de tabla de política | `REVOKE ALL ... FROM public, anon, authenticated, service_role`. | Sólo declaración SQL; no efectiva. |
| Permisos de función | Mismo `REVOKE ALL`; luego `GRANT EXECUTE ... TO authenticated`. | Sólo declaración SQL; no efectiva. |
| USAGE | No incluye `GRANT USAGE ON SCHEMA public`. | No se puede asumir que exista o que falte en TEST. |

`public` en `FROM public` de un `REVOKE` es el rol especial `PUBLIC` de PostgreSQL, no el esquema `public`.

La propuesta no incluye una fila de política. Sin fila, con duplicados, valores desconocidos o errores de lectura/permisos, el manejador devuelve `false`. Edge rechaza `false` y también rechaza respuestas no booleanas, `null`, errores o excepciones. Esto es fallo cerrado en el código, no una prueba de la base.

### Requisitos externos de PostgREST/RPC

Un operador autorizado debe proporcionar evidencia de configuración/estado de TEST que demuestre:

1. `public` está en los esquemas realmente expuestos por PostgREST; no se debe exponer `private` ni `auth` para este flujo.
2. La migración revisada se aplica sólo con autorización separada y con propietario/privilegios apropiados.
3. `USAGE` sobre el esquema, `EXECUTE` sobre la función y lectura de las dependencias Auth son efectivos para el rol `authenticated` y el definer.
4. RLS/propiedad del definer y las tablas Auth permiten las comprobaciones sin conceder acceso directo a las filas Auth al llamante.
5. Una llamada real con tokens de usuario devuelve estrictamente `true`/`false` según el binding, sin argumentos proporcionados por el llamante.

Nada de esto se ejecutó o verificó en esta pasada.

## 3. Configuración: allowlist, clave y política temporal

### `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS`

- **Origen:** variable de entorno de la Edge Function leída con `Deno.env.get` en `index.ts:28-30,63-101`; `.env.example` es sólo documentación y no configura el despliegue.
- **Formato actual:** CSV de UUIDv4, con espacios recortados; la lista debe ser no vacía, no aceptar `*` y rechaza valores inválidos. El parser devuelve un `Set`, por lo que los duplicados se colapsan.
- **Quién proporciona los valores:** el operador autorizado de TEST que administra los clientes OAuth de Auth y la configuración de la Edge Function. Deben ser los IDs de cliente reales autorizados para las sesiones de prueba; no se presupone que Cliente y Proveedor usen dos clientes distintos.
- **Estado local:** `.env.example` contiene `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS=` vacío. No se agregaron IDs, clientes ni secretos.
- **Fallo cerrado:** lista vacía, comodín o UUID inválido impide konfigurarse; un `client_id` fuera de la allowlist se rechaza antes del RPC.

La clave publishable se toma de `UGO_MCP_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PUBLISHABLE_KEY` o `SUPABASE_PUBLISHABLE_KEYS` (clave predeterminada o una única clave nombrada). El código rechaza `sb_secret_`, referencias a `service_role` y JWT con rol `service_role`. La clave real y su validez contra TEST deben ser proporcionadas/verificadas por el operador autorizado; no se consultó ninguna clave remota.

### Política temporal

La propuesta define `public.ugo_mcp_oauth_session_policy_v1` con:

- `timebox_seconds`
- `inactivity_seconds`
- `allow_low_aal_seconds`

Convención declarada por la migración: `-1` = desconocido y fallo cerrado; `0` = deshabilitado explícitamente; valor positivo = segundos. v1 sólo admite `allow_low_aal_seconds = 0`; cualquier otro valor se rechaza. No hay sentencia `INSERT` semilla.

**Quién debe proporcionar los valores:** un operador autorizado de TEST con acceso de lectura a la configuración real de sesiones/Auth y autorización de base de datos para registrar exactamente una política. No son valores de `.env.example`, no los inventa el modelo y no se debe convertir low-AAL en `0` para forzar un PASS. Si TEST tiene low-AAL habilitado, v1 permanece bloqueado hasta una implementación y verificación autorizadas.

## 4. Runtime real: bloqueo exacto

Comando local, sin instalación ni red:

```sh
for x in node npm deno supabase psql pg_format docker tsc; do
  if command -v "$x" >/dev/null 2>&1; then
    printf '%s=%s\n' "$x" "$(command -v "$x")"
  else
    printf '%s=MISSING\n' "$x"
  fi
done
printf 'node='; node --version
printf 'npm='; npm --version
for d in node_modules mcp/ugo-actions/node_modules supabase/functions/ugo-mcp/node_modules; do
  test -d "$d" && echo "$d=PRESENT" || echo "$d=ABSENT"
done
```

Resultado observado:

```text
node=/usr/local/bin/node
npm=/usr/local/bin/npm
deno=MISSING
supabase=MISSING
psql=MISSING
pg_format=MISSING
docker=MISSING
tsc=MISSING
node=v22.22.3
npm=10.9.8
node_modules=ABSENT
mcp/ugo-actions/node_modules=ABSENT
supabase/functions/ugo-mcp/node_modules=ABSENT
```

Los módulos globales revisados sólo contienen `corepack` y `npm`. `deno.json` fija `@modelcontextprotocol/server@2.1.0`, `@supabase/server@1.10.0`, `@supabase/middleware@1.0.0`, `@supabase/supabase-js@2.108.1` y `zod@4.6.7`, pero un mapa de imports no instala ni valida esos paquetes.

**No es posible validar Deno/Edge Runtime ni el SDK MCP/Supabase real con lo disponible y sin instalar/descargar dependencias.** El loader `h-sdk-stub-loader.mjs` sustituye SDK/zod sintéticamente; `node --experimental-strip-types --check` sólo comprueba sintaxis TypeScript de Node. Ninguno demuestra compatibilidad con Deno, `context.jwtClaims`, `ctx.supabase`, el manejador MCP real o PostgREST/Auth.

Requisito externo: un entorno autorizado con Deno/Supabase CLI y las versiones fijadas ya disponibles, o una autorización separada para instalarlas. Hasta entonces el entorno de ejecución real queda **BLOCKED**.

## 5. Mutaciones y rutas alternativas

### Edge de solo lectura: PASS local limitado

- `supabase/functions/ugo-mcp/index.ts:153,163` fija `UGO_MCP_ALLOW_LOCAL: "false"` y `allowWrites: false`; no lee un opt-in de escrituras.
- `createUgoActionsServer` tiene `allowWrites = false` por defecto y `server.js:142` omite cualquier nombre de `mutatingTools` cuando no está habilitado.
- El conjunto mutante contiene 11 herramientas: crear solicitud, matching, aceptar trabajo, iniciar ruta, marcar llegada, iniciar/terminar trabajo, aprobar, confirmar pago, calificar y enviar mensaje.
- Las 9 herramientas registradas son sólo: `ugo_ping`, `ugo_get_current_job`, `ugo_get_service`, `ugo_get_provider_location`, `ugo_get_current_user`, `ugo_get_provider_offers`, `ugo_get_saved_places`, `ugo_get_job_history` y `ugo_get_service_messages`.
- La sonda sintética pasó un `allowedTools` que incluía mutaciones y comprobó que el control de registro sigue prevaleciendo: **9 registradas, 0 callbacks de mutación, 0 llamadas fetch**.

No se ejecutó ningún opt-in `allowWrites=true` en esta pasada.

### POST no equivale automáticamente a mutación

`ugo_get_provider_location` y `ugo_get_provider_offers` usan POST como transporte de los RPC `obtener_tracking_servicio_cliente` y `obtener_ofertas_proveedor`. Las últimas definiciones versionadas encontradas son `stable` y sólo devuelven datos; no se ejecutaron ni se verificó su versión efectiva en TEST. En cambio, el POST de `sendServiceMessage` pertenece a una mutación y esa herramienta no se registra con `allowWrites=false`.

### Adapters heredados: garantía global no demostrada

La búsqueda local encontró rutas MCP alternativas:

- `mcp/ugo-actions/src/index.js:4-6` (stdio) usa `UGO_MCP_ALLOW_WRITES === "true"`.
- `mcp/ugo-actions/src/http.js:514-562` habilita escrituras si el entorno lo exige y el cliente OAuth está en `UGO_MCP_WRITE_CLIENT_IDS`; pasa `allowWrites: canWrite`.
- `mcp/ugo-actions/src/vercel.js:77-111` permite inyectar un gestor de confirmaciones; la exportación por defecto no lo crea.
- `vercel.json:68-78` reescribe las rutas MCP a `/api/test?ugo_mcp=1`, que usa ese adapter.

Con `.env.example` en `UGO_MCP_ALLOW_WRITES=false` y sin gestor inyectado, el camino por defecto es de solo lectura y falla cerrado. Sin embargo, **existe un opt-in condicional en el código**, y no se inspeccionó la configuración efectiva de ningún despliegue. Por tanto no se puede afirmar que no existan rutas alternativas de mutación en todo el repositorio. No se cambiaron esos puntos de entrada porque la instrucción prohíbe modificar funciones existentes y no se quería romper comportamiento.

Requisito para acotar la E2E: desplegar/usar exclusivamente el Edge Function de solo lectura y comprobar que los adaptadores heredados con opt-in no forman parte del camino de prueba, o solicitar una autorización aparte para aislarlos. No se habilitó ninguna mutación.

## 6. Pruebas locales reproducibles

### Resultados de esta pasada

| Comando | Resultado | Tipo/limitación |
|---|---|---|
| `node --test tests/contracts/ugo-mcp-edge-security.test.mjs` | **15 pass, 0 fail** | Locales con `fakeSupabase`; no Auth/PostgREST real. |
| `cd mcp/ugo-actions && node --loader ./test/h-sdk-stub-loader.mjs --test --test-name-pattern='tools without identity fields retain their canonical behavior' test/identity-binding.test.mjs` | **1 pass, 0 fail** | Loader sintético; sólo caso sin opt-in de escrituras. |
| `cd mcp/ugo-actions && npm run check` | **exit 0** | Sólo `node --check`; no verificación de tipos ni runtime. |
| `node scripts/prepare-ugo-mcp-edge.mjs` | **Prepared 26 canonical modules** | Genera vendor local ignorado; no despliega. |
| Grafo estático desde `supabase/functions/ugo-mcp/index.ts` | **18 archivos, 0 imports relativos faltantes** | Estático; no resuelve paquetes npm. |
| Comparación canónica/vendor | **26/26 coincidencias exactas** después de los preludios previstos | Empaquetado local; no compatibilidad Deno. |
| Import del vendor con loader sintético | **`vendor_import=PASS registered_tools=9 mutations_registered=0`** | Sintético; no SDK real. |
| Sintaxis de `mcp/ugo-actions/src/*.js` y vendor | **52 JS + 1 TS correctos** | `node --check` / strip-types; no Deno. |

La sonda de solo lectura se ejecutó desde `mcp/ugo-actions` con este comando:

```sh
node --loader ./test/h-sdk-stub-loader.mjs --input-type=module - <<'EOF'
import assert from 'node:assert/strict'
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from './src/server.js'
const mutationNames = [
  'ugo_create_service_request', 'ugo_start_matching', 'ugo_accept_job',
  'ugo_start_route', 'ugo_mark_arrived', 'ugo_start_work', 'ugo_finish_work',
  'ugo_approve_work', 'ugo_confirm_cash_payment', 'ugo_rate_service',
  'ugo_send_service_message',
]
let fetchCalls = 0
const server = createUgoActionsServer({
  env: {
    UGO_MCP_SUPABASE_URL: 'https://tmossnqfwfwjrtzwcbmm.supabase.co',
    UGO_MCP_SUPABASE_PUBLISHABLE_KEY: 'synthetic-key',
    UGO_MCP_USER_ACCESS_TOKEN: 'synthetic-token',
    UGO_MCP_EXPECTED_PROJECT_REF: 'tmossnqfwfwjrtzwcbmm',
  },
  fetchImpl: async () => { fetchCalls += 1; throw new Error('network forbidden') },
  allowWrites: false,
  allowedTools: [...READ_ONLY_TOOL_NAMES, ...mutationNames],
})
try {
  const registered = Object.keys(server._registeredTools || {})
  assert.deepEqual(registered.sort(), [...READ_ONLY_TOOL_NAMES].sort())
  for (const name of mutationNames) assert.equal(server._registeredTools[name], undefined)
  const attempted = await server._registeredTools.ugo_create_service_request?.handler({}, { mcpReq: {} })
  assert.equal(attempted, undefined)
  const ping = await server._registeredTools.ugo_ping.handler({}, { mcpReq: {} })
  assert.equal(ping.isError, undefined)
  assert.equal(fetchCalls, 0)
  console.log(JSON.stringify({ registered_tools: registered.length, mutations_registered: 0, mutation_callback_available: false, fetch_calls: fetchCalls }))
} finally { await server.close() }
EOF
```

Resultado:

```json
{"registered_tools":9,"mutations_registered":0,"mutation_callback_available":false,"fetch_calls":0}
```

El comando de empaquetado y la comprobación de sintaxis son:

```sh
node scripts/prepare-ugo-mcp-edge.mjs
for f in mcp/ugo-actions/src/*.js supabase/functions/ugo-mcp/vendor/ugo-actions/src/*.js; do
  node --check "$f"
done
node --experimental-strip-types --check supabase/functions/ugo-mcp/index.ts
```

### Grafo y comparación vendor reproducibles

Este chequeo estático combina el recorrido de imports relativos desde el entrypoint Edge y la comparación de los 26 módulos vendor con el resultado esperado del empaquetador:

```sh
node --input-type=module - <<'EOF'
import { readFile, readdir, access } from 'node:fs/promises'
import { dirname, resolve, join } from 'node:path'
const source = 'mcp/ugo-actions/src'
const vendor = 'supabase/functions/ugo-mcp/vendor/ugo-actions/src'
const entries = (await readdir(source, { withFileTypes: true })).filter(e => e.isFile() && e.name.endsWith('.js')).map(e => e.name).sort()
const expected = input => {
  const prelude = []
  if (/\bprocess\s*\./.test(input) && !/^import\s+process\s+from\s+["']node:process["']/m.test(input)) prelude.push('import process from "node:process";')
  if (/\bBuffer\s*\./.test(input) && !/node:buffer/.test(input)) prelude.push('import { Buffer } from "node:buffer";')
  return prelude.length ? `${prelude.join('\n')}\n${input}` : input
}
let matches = 0
for (const name of entries) {
  const [canonical, generated] = await Promise.all([readFile(join(source, name), 'utf8'), readFile(join(vendor, name), 'utf8')])
  if (generated === expected(canonical)) matches += 1
}
const seen = new Set()
const missing = []
const exists = async path => { try { await access(path); return true } catch { return false } }
const resolveRelative = async (from, specifier) => {
  const base = resolve(dirname(from), specifier)
  for (const candidate of [base, `${base}.js`, `${base}.mjs`, `${base}.ts`, `${base}/index.js`]) if (await exists(candidate)) return candidate
  return null
}
const walk = async file => {
  if (seen.has(file)) return
  seen.add(file)
  const text = await readFile(file, 'utf8')
  for (const match of text.matchAll(/(?:\bfrom\s*|\bimport\s*)["']([^"']+)["']/g)) {
    const specifier = match[1]
    if (!specifier.startsWith('.')) continue
    const target = await resolveRelative(file, specifier)
    if (!target) missing.push({ from: file, specifier })
    else await walk(target)
  }
}
await walk(resolve('supabase/functions/ugo-mcp/index.ts'))
console.log(JSON.stringify({ edge_files: seen.size, missing_relative_imports: missing.length, canonical_modules: entries.length, exact_vendor_matches: matches }))
if (missing.length || matches !== entries.length) process.exitCode = 1
EOF
```

Resultado: `{"edge_files":18,"missing_relative_imports":0,"canonical_modules":26,"exact_vendor_matches":26}`. Este chequeo no resuelve dependencias npm ni ejecuta Deno.

El smoke del vendor generado se reproduce desde la raíz con:

```sh
node --loader ./mcp/ugo-actions/test/h-sdk-stub-loader.mjs --input-type=module -e '
import assert from "node:assert/strict";
import { createUgoActionsServer, READ_ONLY_TOOL_NAMES } from "./supabase/functions/ugo-mcp/vendor/ugo-actions/src/server.js";
const server = createUgoActionsServer({ allowWrites: false });
const names = Object.keys(server._registeredTools);
assert.deepEqual(names.sort(), [...READ_ONLY_TOOL_NAMES].sort());
console.log(`vendor_import=PASS registered_tools=${names.length} mutations_registered=0`);
await server.close();
'
```

Resultado: `vendor_import=PASS registered_tools=9 mutations_registered=0`. Es un smoke sintético, no una prueba del SDK real.

### Limitaciones de las pruebas

- La suite Edge y la sonda usan dobles/loader sintético; no prueban Deno, SDK MCP real, Supabase JS real, Auth, PostgREST ni RLS.
- No se ejecutó la suite HTTP completa ni suites stdio con opt-in de escrituras. El arnés HTTP previo tenía **37/41** y la suite OAuth previa no pudo cargar `typescript`; esos resultados no se ocultan ni se presentan como PASS actual.
- No se ejecutó SQL, una migración, una llamada remota ni una prueba E2E de dos cuentas.

## 7. Requisitos externos exactos aún pendientes

1. **Contrato Auth real de TEST:** versión desplegada, JWKS, emisor/audiencia y claims de access tokens de las dos cuentas; confirmar `sub`, `session_id`, `client_id`, rol y temporalidad sin exigir `user_id` no garantizado. Revisar hooks personalizados.
2. **Vínculo real:** evidencia de que sesión, usuario, cliente, consentimiento y perfil UGO coinciden para Cliente y Proveedor, incluidos cross-user/cross-client, revocación y expiración. No usar autorizaciones heredadas como sustituto.
3. **Allowlist real:** operador autorizado debe proporcionar los IDs de cliente OAuth reales y configurar `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS` en el entorno Edge; formato CSV UUIDv4 actual, sin comodín ni valores inventados.
4. **Clave publishable real:** operador autorizado debe proporcionar/verificar la clave publishable de TEST; nunca `service_role` ni secretos en el repositorio.
5. **Política temporal real:** operador autorizado de Auth/base de datos debe proporcionar `timebox_seconds`, `inactivity_seconds` y `allow_low_aal_seconds` desde la configuración efectiva de TEST y registrar exactamente una política sólo con autorización separada. Si low-AAL no es explícitamente deshabilitado, v1 no puede pasar.
6. **PostgREST real:** configuración/evidencia autorizada de que `public` está expuesto; sin exponer `private` ni `auth`.
7. **RPC y permisos efectivos:** aplicación autorizada y verificación de propietario/definer, `USAGE`, `EXECUTE`, dependencias Auth, RLS y respuesta booleana real. La migración actual sólo es una propuesta.
8. **Runtime real:** Deno/Supabase CLI y SDK MCP/Supabase fijados disponibles o autorización separada de instalación; validar import, manejador, `context.jwtClaims`, RPC sin argumentos y herramientas.
9. **Aislamiento de solo lectura:** comprobar que la E2E usa sólo el Edge con `allowWrites:false` y que los adaptadores heredados con opt-in no participan; o autorizar aparte un cambio acotado para aislarlos.
10. **E2E autorizada después:** matriz TEST con dos cuentas independientes para roles Cliente/Proveedor, cross-user/cross-client, revocación, expiración, timebox/inactividad, claims faltantes, perfiles inactivos/roles inválidos y fallos RPC/red. No se ejecutó ni se autoriza con este informe.

## 8. Inventario y alcance de cambios

- `docs/UGO_MCP_TWO_ACCOUNT_PREFLIGHT.md`: actualizado en esta revisión con estados, evidencia, comandos y requisitos pendientes.
- `supabase/functions/ugo-mcp/vendor/ugo-actions/src/`: regenerado por el empaquetador; **26 JS + `MANIFEST.txt`**, ignorado por `.gitignore:13`.
- `.env.example`: conserva el cambio preexistente de la variable allowlist vacía; esta revisión no agregó valores ni secretos.
- No se modificaron en esta revisión la migración SQL, `index.ts`, `security.mjs`, `supabase/config.toml`, el servidor canónico ni los adaptadores heredados. El working tree ya contenía otros cambios preexistentes.

Rama y HEAD permanecen `arena/55ad03ed-ugo-admin-panel` en `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`. No se hizo commit, push, merge, PR, deploy ni modificación de `main`.

**Veredicto final: `BLOCKED`. Falta demostrar todos los requisitos externos 1–10; no hay `READY FOR TWO-ACCOUNT TEST`.**
