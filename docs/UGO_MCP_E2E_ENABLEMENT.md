# UGO MCP · preparación de habilitación E2E con dos cuentas

> **Nota de extracción (PR #636, paso 2 solo lectura):** este documento se
> escribió sobre la rama completa del PR #634. En esta rama no están
> `src/http.js`, `src/vercel.js`, `src/confirmation.js` ni las rewrites de
> Vercel; las secciones que los describen son auditoría histórica, no
> código presente. La propuesta SQL del guard vive en
> `supabase/proposals/`, fuera de `supabase/migrations/`, y no se aplicó.


Fecha: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Documento base: `docs/UGO_MCP_TWO_ACCOUNT_PREFLIGHT.md`  
Alcance: implementación y verificación local del guard fail-closed de los entrypoints heredados. No se consultaron recursos remotos, no se ejecutaron SQL ni migraciones, no se desplegó nada, no se instalaron dependencias y no se modificó Auth, usuarios, grants, consentimientos, SQL, RPC, RLS o datos. Los cambios de código se limitan a los entrypoints y a las pruebas locales descritas al final de este documento.

## 1. Estado y decisión de endpoint

**Veredicto actual — validación local del runtime MCP y preparación OAuth TEST: BLOCKED.** `READY FOR TWO-ACCOUNT TEST` no está declarado.

La auditoría previa de bypass de factorías conserva su PASS histórico (sección 11), pero no demuestra el runtime real. La revalidación en el entorno de Arena confirma que `deno` y `supabase` no están disponibles y que las dependencias reales no están instaladas en las rutas locales revisadas; por ello no se ejecutaron importaciones, inicialización OAuth ni registro MCP real. La evidencia estática del SDK/middleware, las nueve lecturas y el contrato de claims, junto con los comandos reproducibles de esta comprobación, se detalla en la sección 12.

`READY` significará que las verificaciones técnicas previas y la matriz remota mínima de solo lectura de la sección 6 pasaron. No significa que la E2E completa de la sección 5 se haya ejecutado ni que se hayan autorizado escrituras.

El único endpoint MCP previsto para la integración es la Edge Function local:

```text
supabase/functions/ugo-mcp
/functions/v1/ugo-mcp
```

Quedan expresamente fuera del camino de esta E2E:

- `/api/mcp` y `/api/test?ugo_mcp=1` de Vercel.
- El adapter HTTP heredado `mcp/ugo-actions/src/http.js`.
- El adapter stdio `mcp/ugo-actions/src/index.js`.
- Cualquier broker, servidor OAuth paralelo o fallback local de confirmaciones.

No se reconstruirá OAuth ni se creará un broker. La autenticación debe seguir pasando por Supabase Auth y el middleware Edge existente.

## 2. Revisión del borde de solo lectura

### Edge previsto

`supabase/functions/ugo-mcp/index.ts` fija `allowWrites: false` y `UGO_MCP_ALLOW_LOCAL: "false"`. El factory canónico tiene `allowWrites = false` por defecto y omite las 11 herramientas mutantes. Las 9 herramientas disponibles son de lectura.

Esto es una garantía local del camino Edge, no una prueba del SDK real ni de un despliegue remoto.

### Adapters heredados (revisión previa al guard)

| Entrada | Comportamiento encontrado | Riesgo para esta integración |
|---|---|---|
| `mcp/ugo-actions/src/index.js` | Antes del guard, `allowWrites` dependía de `UGO_MCP_ALLOW_WRITES === "true"`. | Un entorno con opt-in podía registrar herramientas mutantes; el guard de la sección 3.2 elimina esa vía en el entrypoint stdio. |
| `mcp/ugo-actions/src/http.js` | `writeClientPolicy` habilita escrituras con `UGO_MCP_ALLOW_WRITES=true` y `UGO_MCP_WRITE_CLIENT_IDS`; luego pasa `allowWrites: canWrite`. | El opt-in de entorno y la allowlist de clientes pueden habilitar registro de mutaciones. |
| `mcp/ugo-actions/src/vercel.js` | La factoría admite inyectar un confirmation manager. | Con manager inyectado y opt-in, el adapter puede llegar a confirmar mutaciones. |
| `vercel.json` y `api/test.ts` | Las rutas MCP reescriben a `/api/test?ugo_mcp=1`. | Son rutas alternas que no deben formar parte de la E2E prevista. |

El export Vercel por defecto no crea un manager y `.env.example` conserva `UGO_MCP_ALLOW_WRITES=false`; sin embargo, eso no elimina el opt-in del código ni demuestra la configuración de un despliegue.

## 3. Solución local preparada

Se aplicaron dos capas locales, sin tocar producción ni las factorías canónicas compartidas:

### 3.1 Aislamiento operativo inmediato

1. Usar exclusivamente `supabase/functions/ugo-mcp` para la integración.
2. No publicar ni invocar las rewrites MCP de Vercel ni ejecutar stdio para esta E2E.
3. Mantener en cualquier entorno legado `UGO_MCP_ALLOW_WRITES=false` y `UGO_MCP_WRITE_CLIENT_IDS=` vacío.
4. No inyectar un confirmation manager en la ruta de E2E.
5. No usar `service_role`, claves secretas ni fallbacks locales.

Esta capa reduce la exposición, pero no sustituye un guard de código si los adapters heredados quedan accesibles.

### 3.2 Guard fail-closed implementado

El guard se aplicó sólo en los entrypoints de integración, sin cambiar `server.js`, `http.js`, OAuth, Auth, SQL, RPC, RLS ni el Edge previsto:

- **Stdio — `mcp/ugo-actions/src/index.js`:** el factory pasado a `serveStdio` ahora clona el entorno, fuerza `UGO_MCP_ALLOW_WRITES=false` y `UGO_MCP_WRITE_CLIENT_IDS=""`, y llama a `createUgoActionsServer` con `allowWrites: false`, `allowedTools: READ_ONLY_TOOL_NAMES` y `confirmationManager: null`. Por tanto, ni la variable de entorno ni la allowlist pueden registrar mutaciones.
- **HTTP/Vercel — `mcp/ugo-actions/src/vercel.js`:** se añadió `createReadOnlyVercelHandler`. En cada solicitud clona el entorno actual y fuerza los mismos valores read-only, y llama a la factoría existente con `confirmationManager: null`. El export por defecto usa esta factoría; `api/test.ts` importa ese export por defecto. No se inventó ningún código HTTP, error o formato de respuesta.
- **Factorías explícitas:** `createVercelHandler`, `createUgoMcpHttpHandler` y `handleUgoMcpRequest` se conservaron intactas para usos deliberados fuera de la integración. `api/test.ts` no importa esas factorías directamente; todas las rewrites MCP pasan por el export por defecto protegido. Si se requiere eliminar también su opt-in deliberado, será un cambio separado y autorizado.
- **Edge:** `supabase/functions/ugo-mcp/index.ts` no fue modificado y conserva `allowWrites: false`. El vendor local fue regenerado con `scripts/prepare-ugo-mcp-edge.mjs` durante esta auditoría; no se desplegó.

El alcance son los entrypoints operativos identificados. Las factorías explícitas conservan su comportamiento legacy para usos internos y pruebas; no son importadas directamente por los entrypoints operativos. Una futura ruta que las importe directamente requerirá una nueva revisión y un guard en ese límite.

## 4. Lista cerrada de datos y configuración del operador

La lista siguiente es cerrada para habilitar la E2E de solo lectura. No se aceptan valores inventados, placeholders como valores reales, tokens en Git ni datos de producción. Los campos entre `<...>` son etiquetas de evidencia, no valores que deban copiarse literalmente.

### 4.1 Configuración Edge requerida

| Dato | Origen y formato esperado | Responsable |
|---|---|---|
| Proyecto TEST y `SUPABASE_URL` | Variable obligatoria. Debe ser la URL raíz HTTPS del proyecto TEST, sin path; el código quita barras finales antes de comparar. El resultado debe coincidir exactamente con la constante `UGO_MCP_TEST_SUPABASE_URL`. `UGO_MCP_SUPABASE_URL` no sustituye esta variable en el Edge. | Operador de Supabase TEST. |
| Clave publishable | Una sola de `UGO_MCP_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PUBLISHABLE_KEY` o `SUPABASE_PUBLISHABLE_KEYS`. En este último, se acepta `default` o exactamente una clave nombrada con valor string; no se elige entre varias. Debe ser publishable, no `sb_secret_`, no `service_role`. | Operador de TEST; la clave se entrega por canal seguro y no se guarda en Git. |
| `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS` | CSV no vacío de UUIDv4 de clientes OAuth reales ya autorizados en TEST. Sin comodín, sin IDs inventados y sin asumir que Cliente y Proveedor requieren clients distintos. | Operador de Auth TEST y configuración Edge. |
| `SUPABASE_PUBLIC_URL` | Opcional. Si existe, debe ser exactamente la misma URL TEST de `SUPABASE_URL`. | Operador de TEST. |
| `SUPABASE_JWKS_URL` | Opcional. Si existe, debe ser exactamente `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`. | Operador de TEST. |
| Configuración de la función | Evidencia de que la función desplegada usa el middleware y no hereda claves secretas. `verify_jwt=false` no elimina la validación de `withSupabase`. | Operador de Edge TEST. |

### 4.2 Variables legadas que no forman parte del Edge

Estas variables no se usan para habilitar el Edge. Para el aislamiento deben quedar en su estado read-only:

- `UGO_MCP_ALLOW_WRITES=false`.
- `UGO_MCP_WRITE_CLIENT_IDS=` vacío.
- Ningún confirmation manager inyectado en la ruta de E2E.
- `UGO_MCP_ALLOW_LOCAL` no habilita un fallback local en el Edge; el Edge ya fija `UGO_MCP_ALLOW_LOCAL: "false"`.
- `UGO_MCP_RESOURCE_URL`, `UGO_MCP_ALLOWED_HOSTS` y `UGO_MCP_ALLOWED_ORIGINS` pertenecen al adapter HTTP heredado y no deben usarse para habilitar el endpoint Edge.
- `UGO_MCP_SUPABASE_URL` y `UGO_MCP_EXPECTED_PROJECT_REF` son variables del runtime de las herramientas; el Edge las deriva de su configuración TEST y no deben recibirse como sustitutos de `SUPABASE_URL` o de la constante de proyecto en la configuración del gateway.

### 4.3 Evidencia Auth, base y cuentas

| Dato | Qué debe aportar el operador |
|---|---|
| Versión de Auth TEST | Versión efectiva y evidencia de JWKS, issuer y audience. La referencia `v2.200.0` no basta. |
| Claims de las dos cuentas | Para cada access token OAuth existente de este flujo: `sub`, `session_id`, `client_id`, `role=authenticated`, emisor, audience y temporalidad. El regex actual exige UUIDv4 para los tres identificadores; si el token no cumple, se rechaza y no se inventa, normaliza ni exige `user_id`. No se publican tokens. |
| Cuentas y perfiles existentes | Dos identificadores ya existentes e independientes de TEST, sin crear usuarios. Cada fila `public.usuarios` debe cumplir `id = sub`, `activo = true` y `tipo = cliente` para Cliente o `tipo = proveedor` para Proveedor. |
| Datos de lectura de TEST | Si la matriz incluye servicio, tracking o chat, identificadores de servicios ya existentes y sus relaciones con las dos cuentas. Sólo lectura y sin crear datos; no se inventan IDs. Si faltan datos suficientes, esos casos no se declaran superados sin una decisión de alcance autorizada. |
| Binding sesión/cliente/consent | Evidencia de que la sesión corresponde a `sub`, `session_id` y `client_id`, y que el consentimiento del mismo usuario y cliente está activo. El grant por sí solo no identifica una sesión única. |
| PostgREST | Configuración o evidencia autorizada de que `public` está expuesto; `private` y `auth` no se exponen para este flujo. |
| RPC y permisos | Evidencia de firma sin argumentos, retorno booleano, `USAGE`, `EXECUTE`, owner/definer, dependencias Auth y RLS. Si la migración aún no está aplicada, este punto permanece bloqueado. |
| Política temporal | Valores reales de `timebox_seconds`, `inactivity_seconds` y `allow_low_aal_seconds` leídos de la configuración Auth TEST. v1 sólo admite low-AAL explícitamente deshabilitado (`0`). |
| Política persistida | Evidencia de exactamente una política válida ya existente en TEST. Sin fila o con valores desconocidos el guard debe fallar cerrado; no se ejecuta ni se autoriza una migración con esta lista. |

La convención de la propuesta es: `-1` = desconocido y fallo cerrado, `0` = deshabilitado explícitamente y valor positivo = segundos. No se debe sustituir `-1` por `0`. En v1, `allow_low_aal_seconds` sólo admite `0`; cualquier otro valor mantiene el bloqueo.

### 4.4 Runtime y autorización

- Entorno con Deno y Supabase CLI disponibles, o autorización separada para prepararlos.
- Dependencias disponibles con las versiones de `supabase/functions/ugo-mcp/deno.json`: MCP `2.1.0`, Supabase server `1.10.0`, middleware `1.0.0`, Supabase JS `2.108.1` y Zod `4.6.7`.
- Autorización escrita y específica para TEST que identifique proyecto, alcance de solo lectura y fecha. Producción queda excluida.
- Autorización separada para cualquier cambio de código, migración, despliegue, creación de clientes/usuarios/grants o prueba que modifique estado. No está incluida en este documento.

## 5. Matriz de la E2E completa posterior

Los identificadores `<cliente>` y `<proveedor>` son etiquetas, no valores. Ambas cuentas deben ser existentes, independientes y de TEST. Esta matriz es el plan de la E2E completa posterior; no se ejecutó en esta entrega.

| Requisito | Cliente | Proveedor | Evidencia objetivo |
|---|---|---|---|
| Perfil canónico | `public.usuarios.id = sub = <cliente>`, `tipo=cliente`, `activo=true`. | `public.usuarios.id = sub = <proveedor>`, `tipo=proveedor`, `activo=true`. | Lectura del perfil con el token del usuario; IDs distintos. |
| Claims JWT | `sub`, `session_id` y `client_id` válidos; rol, issuer, audience y temporalidad válidos. | Mismo contrato con sus propios valores. | Verificación real de claims; `user_id` no se requiere por defecto. |
| Allowlist | El `client_id` del token está en la allowlist. | El `client_id` del token está en la allowlist. | Configuración Edge y resultado de autorización; sin comodín. |
| RPC de sesión | Devuelve estrictamente `true` para la sesión y Consentimiento de Cliente. | Devuelve estrictamente `true` para la sesión y Consentimiento de Proveedor. | Respuesta booleana real, sin argumentos de identidad. |
| Rol de herramientas | El perfil determina `client`; metadatos no elevan rol. | El perfil determina `provider`; metadatos no elevan rol. | Identidad devuelta por `authorizeUgoRequest`. |
| Lecturas comunes | Acceso sólo a servicios/mensajes propios o asignados. | Acceso sólo a servicios/mensajes propios o asignados. | Llamadas de lectura con ownership y RLS. |
| Lectura específica | `ugo_get_saved_places` permitido; `ugo_get_provider_offers` debe rechazarse. | `ugo_get_provider_offers` permitido; `ugo_get_saved_places` debe rechazarse. | `tools/list` y llamadas de lectura, sin mutaciones. |
| Tracking y chat | Permitidos sólo para un servicio propio/asignado. | Permitidos sólo para un servicio propio/asignado. | RPC/lectura scoped; POST de transporte no se confunde con escritura. |
| Aislamiento de identidad | `userId` o `role` ajenos se rechazan antes del callback. | `userId` o `role` ajenos se rechazan antes del callback. | `identity_mismatch` y cero llamadas de backend en el caso negativo. |
| Borde de escritura | Ninguna herramienta mutante en `tools/list`; no se invoca ninguna. | Ninguna herramienta mutante en `tools/list`; no se invoca ninguna. | Inventario real de herramientas con SDK real. |

Si sólo existe un cliente OAuth autorizado, la prueba cross-client no se puede inventar ni se debe crear uno. El operador debe documentar si ese caso no aplica o proporcionar otro client ya existente y autorizado; mientras tanto no se declara esa verificación como superada.

## 6. Verificaciones remotas mínimas de solo lectura previas

No se ejecutaron en esta entrega. Requieren autorización específica para TEST y deben usar sólo el endpoint Edge. Esta lista constituye la matriz remota mínima de solo lectura exigida para `READY`; no sustituye la matriz completa de la sección 5. La invocación del RPC queda condicionada a que su definición revisada sea de solo lectura; si eso no está demostrado, no se ejecuta.

1. Confirmar proyecto TEST, URL, versión de Auth, JWKS, issuer y audience sin imprimir tokens ni claves.
2. Verificar la configuración Edge y que no hereda claves secretas ni `service_role`.
3. Verificar exposición de `public`, permisos del RPC y owner/definer/RLS mediante evidencia de solo lectura autorizada.
4. Verificar para Cliente y Proveedor los claims, el binding sesión/usuario/cliente/consent y el perfil activo.
5. Verificar que el RPC sin argumentos devuelve exclusivamente `true` o `false` y que errores, `null` o respuestas no booleanas fallan cerrado.
6. Verificar reads propios y rechazo cross-user/role con herramientas de lectura; no invocar herramientas mutantes.
7. Verificar con el SDK real que `tools/list` contiene exactamente las 9 herramientas de lectura y ninguna de las 11 mutantes.
8. Confirmar que las rutas HTTP/Vercel y stdio heredadas no participan en el camino de E2E.
9. Registrar fecha, alias de cuenta, endpoint, códigos HTTP, nombres de herramientas y errores; nunca tokens, claves ni datos personales.

Las pruebas de revocación, expiración forzada, timebox/inactividad, creación de clientes/usuarios/grants y escrituras de negocio no forman parte de esta lista de solo lectura. Requieren otra autorización expresa y no se ejecutarán como parte de esta preparación.

## 7. Validación mínima de Deno y SDK MCP real

**No se ejecutó ningún comando Deno ni se accedió a la red en esta entrega.** No hay Deno, Supabase CLI ni `node_modules` disponibles localmente. El procedimiento futuro, sin instalar ni descargar nada en esta ejecución, es:

1. En un entorno ya preparado, comprobar sólo `deno --version` y `supabase --version`. Revisar la ayuda de la versión instalada para conocer sus opciones offline; no usar una opción supuesta.
2. Comprobar que las versiones fijadas en `supabase/functions/ugo-mcp/deno.json` ya están disponibles en la caché local. El vendor generado cubre los módulos canónicos, pero **no resuelve los imports npm** del `deno.json`: si esos paquetes no están cacheados, no hay validación Deno posible sin red.
3. Sólo si la versión instalada documenta y admite un modo cached-only/offline, comprobar `supabase/functions/ugo-mcp/index.ts` con ese modo y el import map. No ejecutar `deno cache`, `deno install`, una descarga ni una resolución que requiera red como parte de esta preparación.
4. Si las dependencias reales ya están disponibles, ejecutar una comprobación local Deno que importe `createMcpHandler` y `createUgoActionsServer` y verifique el contrato de `context.jwtClaims`, `ctx.supabase` y del handler MCP. Comprobar también que el servidor read-only registra exactamente `READ_ONLY_TOOL_NAMES` y ninguna mutante.
5. Una prueba local con `fetch` inyectado o dobles de red es como máximo una prueba unitaria complementaria; no demuestra compatibilidad con Deno/Edge, Auth, PostgREST ni TEST y no cambia el veredicto. La validación remota de solo lectura de la sección 6 sigue siendo obligatoria.
6. Si Deno, CLI o cualquiera de las dependencias reales falta, detenerse con el bloqueo exacto. No usar Node, `h-sdk-stub-loader.mjs` ni `--experimental-strip-types` como sustitutos de Deno o del SDK real.

## 8. Procedimiento de habilitación y reversión

### Habilitación

1. Operador completa la lista cerrada de la sección 4 y proporciona autorización escrita para TEST de solo lectura.
2. Se confirma el aislamiento del endpoint Edge y que el guard local de la sección 3.2 está aplicado. No se desplegó; cualquier cambio adicional requiere autorización separada y no toca OAuth/SQL/Auth.
3. Se valida Deno y el SDK real según la sección 7.
4. Se ejecutan únicamente las verificaciones remotas de solo lectura de la sección 6.
5. Se revisan los criterios de la sección 9. `READY` exige que la matriz mínima de la sección 6 pasó con el SDK real y evidencia remota; no equivale a haber ejecutado la E2E completa ni a autorizar escrituras.
6. La ejecución completa de la matriz de la sección 5 requiere una autorización posterior y específica. Cualquier mutación de negocio, revocación, expiración forzada o cambio de clientes/usuarios/grants requiere otra autorización independiente.

### Reversión

No se ejecutó ninguna reversión remota en esta entrega. Cuando exista autorización, el operador debe:

1. Detener la E2E y retirar el acceso al endpoint Edge o deshabilitar la función/cliente MCP según el alcance autorizado.
2. Restaurar `UGO_MCP_ALLOW_WRITES=false` y `UGO_MCP_WRITE_CLIENT_IDS=` vacío en cualquier entorno legado y retirar managers inyectados.
3. Revertir únicamente el guard local si fue aplicado, preservando cambios preexistentes.
4. Verificar de solo lectura que el endpoint ya no está disponible o rechaza las solicitudes y que no se registraron herramientas mutantes.
5. Conservar la evidencia y no tocar producción, Auth, usuarios, grants, consentimientos, SQL, RPC, RLS ni datos salvo autorización separada explícita.

## 9. Criterios previos para `READY FOR TWO-ACCOUNT TEST` (no son el veredicto de la auditoría de factorías)

Todos deben estar demostrados y documentados:

- [ ] El endpoint es exclusivamente `supabase/functions/ugo-mcp`; las rutas HTTP/Vercel y stdio heredadas no participan en esta E2E.
- [ ] El guard fail-closed de HTTP/stdio por defecto está aplicado y verificado, o existe un wrapper read-only equivalente que impida cualquier opt-in de escrituras. La simple configuración de entorno no basta.
- [ ] La lista cerrada del operador está completa, con valores reales autorizados y sin secretos en Git.
- [ ] Auth TEST, JWKS, issuer, audience y claims de ambas cuentas están verificados; no se asume `user_id`.
- [ ] `sub`, `session_id`, `client_id`, consentimiento y perfil UGO están vinculados para Cliente y Proveedor.
- [ ] `public` está expuesto por PostgREST sin exponer `private` ni `auth`.
- [ ] El RPC sin argumentos, su retorno booleano, owner/definer, `USAGE`, `EXECUTE` y RLS están verificados efectivamente.
- [ ] Existe exactamente una política temporal válida y sus valores coinciden con Auth TEST; low-AAL cumple la restricción de v1.
- [ ] Deno y el SDK MCP/Supabase real pasaron la validación con las versiones fijadas; no se usó el loader sintético como prueba.
- [ ] La matriz mínima remota de solo lectura de Cliente y Proveedor de la sección 6 pasó con el SDK real, incluidos aislamiento cross-user/role y ausencia de herramientas mutantes. La matriz completa de la sección 5 no se presenta como ejecutada.
- [ ] No hubo cambios de Auth, usuarios, grants, consentimientos, SQL, RPC, RLS ni datos durante las verificaciones.
- [ ] Existe autorización escrita específica para TEST y producción quedó excluida.
- [ ] No queda ningún bloqueo `BLOCKED` abierto en el preflight.

**Estos criterios de readiness de E2E siguen sin demostrarse; no se declara `READY FOR TWO-ACCOUNT TEST`. Esto es independiente del PASS de la auditoría acotada de factorías de la sección 11.**

## 10. Registro histórico de implementación y verificación local (tarea previa)

### Archivos modificados en esta tarea

| Archivo | Cambio realizado |
|---|---|
| `mcp/ugo-actions/src/index.js` | Guard stdio: entorno sanitizado, `allowWrites:false`, `allowedTools:READ_ONLY_TOOL_NAMES` y ningún manager. El archivo ya tenía cambios locales preexistentes; no se hizo reset ni se revertieron otros cambios. |
| `mcp/ugo-actions/src/vercel.js` | Nueva `createReadOnlyVercelHandler` y export por defecto protegido. La factoría explícita `createVercelHandler` se conservó intacta. |
| `mcp/ugo-actions/test/h-sdk-stub-loader.mjs` | Sólo se añadió el doble local de `serveStdio` para ejecutar el entrypoint stdio en pruebas; no se modificó la lógica de producción. |
| `mcp/ugo-actions/test/read-only-entrypoints.test.mjs` | Suite nueva y acotada para HTTP, stdio, variables, allowlist, rutas alternativas, lecturas y vendor Edge. |
| `docs/UGO_MCP_E2E_ENABLEMENT.md` | Actualización de diseño, evidencia, limitaciones y reversión. |

No se modificó `api/test.ts`, `vercel.json`, `server.js`, `http.js`, los servicios canónicos de lectura/escritura ni `supabase/functions/ugo-mcp/index.ts` en esta tarea. `api/test.ts` ya importaba el export por defecto de `vercel.js`; las rewrites MCP ya apuntaban a `/api/test?ugo_mcp=1`.

### Comandos y resultados exactos

1. Suite nueva, desde `mcp/ugo-actions`:

   ```sh
   node --loader ./test/h-sdk-stub-loader.mjs --test --test-concurrency=1 test/read-only-entrypoints.test.mjs
   ```

   **Resultado: 5 tests, 5 pass, 0 fail.** Comprueba las 11 mutaciones en `/api/mcp` y `/api/test?ugo_mcp=1` con `UGO_MCP_ALLOW_WRITES=true` y allowlist exacta, stdio con entorno hostil, las nueve lecturas con dobles locales y el registro de nueve herramientas del vendor Edge. El loader es sintético; este resultado no es compatibilidad con el SDK MCP real.

2. Contrato Edge, desde la raíz:

   ```sh
   node --test tests/contracts/ugo-mcp-edge-security.test.mjs
   ```

   **Resultado: 15 pass, 0 fail.** Es una prueba local con dobles y comprobaciones estáticas; no ejecutó SQL ni validó TEST remoto.

3. Caso de lectura canónica directamente relacionado, desde `mcp/ugo-actions`:

   ```sh
   node --loader ./test/h-sdk-stub-loader.mjs --test --test-concurrency=1 --test-name-pattern='tools without identity fields retain their canonical behavior' test/identity-binding.test.mjs
   ```

   **Resultado: 1 pass, 0 fail.**

4. Selección legacy de Vercel que no ejecuta el caso con opt-in de escrituras:

   ```sh
   node --loader ./test/h-sdk-stub-loader.mjs --test --test-concurrency=1 --test-name-pattern='Vercel adapter converts forwarded URL|Vercel metadata route|Vercel serves both well-known|Vercel POST without bearer' test/vercel.test.mjs
   ```

   **Resultado: 4 tests, 3 pass, 1 fail.** Falló `Vercel serves both well-known discovery paths through the existing adapter` con `405 !== 200`. El loader sintético implementa `oauthMetadataResponse()` como `null`; un diagnóstico con la factoría explícita produjo el mismo `405` y `{"error":"method_not_allowed"}`, por lo que no se atribuyó al guard. Este caso queda como comportamiento no demostrado, no como PASS.

5. Sintaxis de los archivos JS afectados:

   ```sh
   cd mcp/ugo-actions && npm run check
   ```

   **Resultado: exit 0.** También pasaron `node --experimental-strip-types --check api/test.ts`, `node --check mcp/ugo-actions/test/read-only-entrypoints.test.mjs` y `node --check mcp/ugo-actions/test/h-sdk-stub-loader.mjs`.

6. Se verificaron los hashes antes y después de los cambios principales. `server.js`, `http.js` y el Edge `index.ts` permanecen sin alteración:

   ```text
   server.js       b8f4ef717f0431bbd0b413a848eda15dfdf83255aa9f6afaa734bc9e2ac52f75
   http.js         1aa444a71da07668f101a89f1f0aa4fb2adbd4a95cb4c83f239ea29a3398e435
   Edge index.ts   baddd65ae3847595a82bd36850934649688cc142861dd0a62f4d56b5be026c02
   ```

   Los demás servicios canónicos no fueron editados. `git diff --check` también terminó sin errores.

No se ejecutaron las suites completas `http.test.mjs` o `server.test.mjs`, porque incluyen casos que habilitan escrituras, ni ninguna prueba remota.

### Limitaciones de la tarea previa

- No hay `node_modules`, Deno ni Supabase CLI disponibles. Las pruebas usan el loader sintético y dobles locales; no demuestran Deno, Edge Runtime, SDK MCP/Supabase real, Auth, PostgREST, RLS ni configuración de TEST.
- La prueba legacy de discovery señalada no es válida con el loader actual y queda pendiente de una verificación con el SDK real. En la tarea previa esto impidió un PASS global de E2E; la sección 11 registra el veredicto acotado actual.
- Las factorías explícitas conservan su opt-in deliberado de escrituras y pueden habilitar mutaciones si se invocan directamente con opt-in y manager. No son importadas directamente por `api/test.ts`; una futura ruta que las use requerirá revisión y autorización aparte.
- En la tarea previa el vendor generado no se regeneró; durante esta auditoría sí se regeneró localmente, sin desplegarlo (sección 11).
- `READY FOR TWO-ACCOUNT TEST` sigue sin declararse.

### Reversión local

1. Conservar un diff revisado de los cambios y no usar `git checkout`, `git reset` ni restauración de archivos completos, porque el worktree contiene cambios preexistentes.
2. Revertir únicamente los hunks del guard en `src/index.js` y `src/vercel.js`, y, si se revierten también las pruebas, retirar el doble stdio añadido y la suite nueva. Conservar intactos todos los demás cambios locales.
3. Comprobar nuevamente branch, HEAD, status y hashes; ninguna prueba remota o reversión de producción forma parte de este procedimiento.

### Veredicto de la tarea previa y confirmación de alcance

**BLOCKED (tarea previa de E2E).** El guard local estaba implementado y las pruebas nuevas pasaron, pero las dependencias reales ausentes, la prueba de discovery no demostrada y la permanencia del opt-in en las factorías explícitas impedían un PASS global según los criterios de esa tarea. Este estado histórico no sustituye el veredicto de la auditoría acotada de la sección 11.

No se ejecutó SQL, migraciones, red, despliegues, commits, pushes, merges ni PR. No se usó `service_role` ni se tocó producción o `main`. La rama y el HEAD permanecen `arena/55ad03ed-ugo-admin-panel` en `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.

## 11. Auditoría previa de factorías — evidencia y veredicto histórico

### 11.1 Callsites y clasificación

La revisión local de imports, exports y callsites incluyó `supabase/functions/ugo-mcp/vendor`. No se encontró otro entrypoint operativo que importe directamente las factorías explícitas. La clasificación es:

| Referencia | Clasificación | ¿Puede alcanzar mutaciones desde una ruta operativa? |
|---|---|---|
| `api/test.ts:3,353-354` y las tres rewrites MCP de `vercel.json` | **Entrypoint operativo Vercel** y sus alias: `/api/mcp`, `/.well-known/oauth-protected-resource/api/mcp` y `/.well-known/oauth-authorization-server`, todos hacia `/api/test?ugo_mcp=1`. | **No.** Importa el export por defecto, no la factoría explícita; el wrapper fuerza writes=false, allowlist vacía y manager null. |
| `mcp/ugo-actions/src/index.js:4-13` y `package.json` script `start` | **Entrypoint operativo stdio**. | **No.** `allowWrites:false`, `allowedTools:READ_ONLY_TOOL_NAMES` y `confirmationManager:null`; el entorno hostil se sanitiza. |
| `supabase/functions/ugo-mcp/index.ts:156-172` | **Entrypoint operativo Edge**; usa `createMcpHandler` directamente y importa `vendor/.../server.js`. | **No.** Fija `allowWrites:false`; no depende de `UGO_MCP_ALLOW_WRITES`. El registro local mantiene nueve lecturas y cero mutaciones. |
| `createVercelHandler` en `mcp/ugo-actions/src/vercel.js:77-109` y su copia vendor | **Factoría explícita de uso interno/compartido y prueba** (`test/vercel.test.mjs`); no es importada directamente por `api/test.ts`. | **No desde la ruta operativa.** El wrapper la invoca con writes deshabilitados y manager null. Su opt-in deliberado para un caller interno no es un endpoint de integración. |
| `createReadOnlyVercelHandler` y export default en `src/vercel.js:111-137` (y copia vendor) | **Límite fail-closed y export operativo por defecto**. | **No.** Sanitiza las dos variables de escritura, fuerza manager null y no acepta `allowWrites`, `allowedTools` o manager como opciones efectivas. |
| `createUgoMcpHttpHandler` (`src/http.js:523-605`) y `handleUgoMcpRequest` (`src/http.js:610-617`), incluidas sus copias vendor | **Uso interno/compartido y pruebas** (`test/http.test.mjs`, `test/confirmation-h.test.mjs`); `handleUgoMcpRequest` se llama desde `createVercelHandler`. | **No desde una ruta operativa directa.** No hay un archivo `api` o Edge que los exponga; en la cadena Vercel reciben el entorno y manager ya sanitizados. |
| `createUgoActionsServer` en `src/server.js:75` y copia vendor | **Factoría compartida interna**; llamada por stdio, HTTP y Edge y por pruebas. | **No en los callsites operativos revisados.** Stdio y Edge fijan false; HTTP llega con `canWrite=false` mediante el wrapper. Las pruebas con escrituras no son entrypoints desplegables. |
| `supabase/functions/ugo-mcp/vendor/ugo-actions/src/index.js`, `vercel.js`, `http.js` y `server.js` | **Código generado e ignorado por Git**, no una ruta Vercel independiente; Edge sólo importa `vendor/server.js`. | **No hay ruta operativa alternativa.** El empaquetador regeneró 26 módulos; los stdio/Vercel vendor inheritaron los guards canónicos y las pruebas negativas pasaron. |
| `test/*.test.mjs`, `test/h-sdk-stub-loader.mjs` y `scripts/prepare-ugo-mcp-edge.mjs` | **Pruebas y herramienta de desarrollo**, no endpoints de integración. | No aplican como rutas operativas. No se ejecutaron suites amplias que habiliten escrituras. |

La cadena Vercel comprobada es:

```text
api/test.ts (export default)
  -> createReadOnlyVercelHandler
  -> createVercelHandler(env writes=false, allowlist="", manager=null)
  -> handleUgoMcpRequest
  -> createUgoMcpHttpHandler
  -> createUgoActionsServer(allowWrites=false, allowedTools=nine reads)
```

Stdio y Edge tienen sus propias llamadas directas a `createUgoActionsServer` con `allowWrites:false`. Las factorías explícitas permanecen disponibles para usos internos legítimos, pero no están conectadas a un entrypoint operativo independiente.

### 11.2 Evidencia local ejecutada

| Comando/alcance | Resultado real |
|---|---|
| `node scripts/prepare-ugo-mcp-edge.mjs` (raíz) | `Prepared 26 canonical modules`; vendor regenerado localmente y ignorado por Git. No se desplegó. |
| Desde `mcp/ugo-actions`: `node --loader ./test/h-sdk-stub-loader.mjs --test --test-concurrency=1 test/read-only-entrypoints.test.mjs` | **6 tests, 6 pass, 0 fail.** Cubre las 11 mutaciones en las cuatro rutas HTTP/rewrites con entorno hostil, allowlist, manager y opciones hostiles; stdio canónico; Edge; y stdio/Vercel vendor generado. |
| Desde la raíz: `node --test tests/contracts/ugo-mcp-edge-security.test.mjs` | **15 tests, 15 pass, 0 fail.** Contrato local Edge; no ejecuta SQL ni valida TEST remoto. |
| `node --check` de `src/index.js`, `src/vercel.js`, la suite y los dos entrypoints vendor; `git diff --check` | **exit 0**, sin errores de sintaxis ni whitespace. |

Las nueve lecturas verificadas son `ugo_ping`, `ugo_get_current_job`, `ugo_get_service`, `ugo_get_provider_location`, `ugo_get_current_user`, `ugo_get_provider_offers`, `ugo_get_saved_places`, `ugo_get_job_history` y `ugo_get_service_messages`. No se registró ninguna de las 11 herramientas mutantes en Edge, stdio canónico o vendor.

### 11.3 Archivos de esta auditoría

| Archivo | Cambio |
|---|---|
| `mcp/ugo-actions/test/read-only-entrypoints.test.mjs` | Amplía las pruebas negativas a las rewrites well-known y a los entrypoints stdio/Vercel vendor regenerados; conserva dobles locales. |
| `docs/UGO_MCP_E2E_ENABLEMENT.md` | Añade callsites, clasificación, evidencia, archivos, pruebas, limitaciones y veredicto acotado. |
| `supabase/functions/ugo-mcp/vendor/ugo-actions/src/*` | Regenerado por el script existente: 26 módulos + `MANIFEST.txt`; es código generado e ignorado, no un cambio canónico ni un despliegue. |

Los guards preexistentes de `mcp/ugo-actions/src/index.js` y `src/vercel.js` se conservaron. En esta auditoría no se modificaron `api/test.ts`, `vercel.json`, `server.js`, `http.js` ni `supabase/functions/ugo-mcp/index.ts`.

### 11.4 Limitaciones

- No hay Deno, Supabase CLI, `node_modules` ni SDK real disponible; las pruebas usan `h-sdk-stub-loader.mjs` y dobles locales. No demuestran Edge Runtime, Auth, PostgREST, RLS ni configuración remota de TEST.
- El resultado histórico de `test/vercel.test.mjs` (3 pass, 1 fail por discovery well-known con el loader sintético) sigue sin validarse con el SDK real. No se repitió esa suite ni se presenta como evidencia de mutación; queda como limitación separada.
- Las factorías explícitas conservan su opt-in de escrituras para usos internos y pruebas. No hay una ruta operativa directa hacia ellas en la revisión; cualquier importación futura como endpoint requiere revisión y guard adicionales.
- El vendor es generado e ignorado; debe regenerarse antes de cualquier despliegue local futuro. No se hizo ningún despliegue ni prueba remota.
- El PASS no habilita la E2E ni declara `READY FOR TWO-ACCOUNT TEST`; los criterios remotos de las secciones 5-9 permanecen pendientes.

### 11.5 Veredicto de la auditoría previa de factorías

**PASS.** Todos los entrypoints operativos identificados están protegidos, no se encontró una ruta operativa alternativa de mutación y las factorías internas no están expuestas como endpoint de integración. Las pruebas focalizadas pasaron. No se declararon escrituras habilitadas, SQL, despliegues ni `READY FOR TWO-ACCOUNT TEST`.

## 12. Validación local del runtime MCP y preparación OAuth TEST — solicitud actual

### 12.1 Evidencia de runtime real

La comprobación local se hizo sin instalar, descargar, conectar apps ni acceder a recursos remotos.

| Comprobación | Resultado exacto |
|---|---|
| `command -v deno` | No encontrado; no hay ejecutable Deno en `PATH`. |
| `command -v supabase` | No encontrado; no hay CLI Supabase en `PATH`. |
| `node_modules` y `mcp/ugo-actions/node_modules` | Ausentes. El `package-lock.json` existe, pero no equivale a dependencias instaladas. |
| `DENO_DIR`, `/home/user/.cache/deno` y `/home/user/.deno` | `DENO_DIR` no está configurado y las cachés revisadas no existen. |
| Imports reales de `index.ts` y registro MCP con SDK real | No ejecutados: faltan Deno y las dependencias reales; no se usó el loader sintético como sustituto. |

Por tanto, la condición para ejecutar la validación real no se cumple. No se instaló ni descargó nada y no se repitieron las pruebas de guards, entrypoints o suites ya aprobadas.

#### Revalidación en el entorno de ejecución de Arena

La comprobación posterior se ejecutó desde `/home/user/ugo-admin-panel`, sólo con herramientas locales y sin red. Comandos reproducibles:

```sh
for tool in deno supabase; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf '%s=%s\n' "$tool" "$(command -v "$tool")"
  else
    printf '%s=MISSING\n' "$tool"
  fi
done
for path in node_modules mcp/ugo-actions/node_modules "$HOME/.cache/deno" "$HOME/.deno"; do
  if [ -e "$path" ]; then printf 'present %s\n' "$path"; else printf 'missing %s\n' "$path"; fi
done
node -e "for (const p of ['@modelcontextprotocol/server','@supabase/supabase-js','zod']) { try { console.log(p + '=' + require.resolve(p + '/package.json')) } catch { console.log(p + '=UNRESOLVED') } }"
```

Resultado observado:

```text
deno=MISSING
supabase=MISSING
missing node_modules
missing mcp/ugo-actions/node_modules
missing /home/user/.cache/deno
missing /home/user/.deno
@modelcontextprotocol/server=UNRESOLVED
@supabase/supabase-js=UNRESOLVED
zod=UNRESOLVED
```

También estaban ausentes `/usr/local/bin/deno`, `/usr/bin/deno`, `/opt/deno/bin/deno`, `/home/user/.deno/bin/deno` y `/home/user/.local/bin/deno`. No se ejecutó `deno --version` porque el binario no existe. En consecuencia, no se intentó importar `index.ts`, inicializar el middleware OAuth, ejecutar MCP ni registrar herramientas; no se usó Node o el loader sintético como sustituto.

### 12.2 Revisión estática del SDK, middleware y herramientas

`supabase/functions/ugo-mcp/index.ts` utiliza los imports fijados en `deno.json` y el pipeline esperado:

- `pipeline` de `npm:@supabase/middleware@1.0.0`.
- `fromSupabaseUrl`, `withOAuthProtectedResource` y `withSupabase` de `npm:@supabase/server@1.10.0`.
- `createMcpHandler` de `npm:@modelcontextprotocol/server@2.1.0`.
- `deno.json` fija además Supabase JS `2.108.1` y Zod `4.6.7`.

La función importa `createUgoActionsServer` desde `vendor/ugo-actions/src/server.js` y fija `allowWrites:false`; no inyecta un confirmation manager. El filtro de `server.js` omite las herramientas mutantes cuando `allowWrites` es falso. Las nueve entradas de `READ_ONLY_TOOL_NAMES` son:

```text
ugo_ping
ugo_get_current_job
ugo_get_service
ugo_get_provider_location
ugo_get_current_user
ugo_get_provider_offers
ugo_get_saved_places
ugo_get_job_history
ugo_get_service_messages
```

Esto confirma estáticamente la configuración de nueve lecturas y cero mutaciones. No sustituye un `tools/list` ni un registro ejecutado con el SDK real, que siguen pendientes.

### 12.3 Compatibilidad MCP/OAuth 2.1 y contrato de claims

| Aspecto | Evidencia estática | Estado de validación |
|---|---|---|
| Discovery y middleware | `withOAuthProtectedResource` precede a `withSupabase`; resource server, issuer y JWKS están fijados al proyecto TEST. | Compatible con el diseño documentado; metadatos y comportamiento del SDK real pendientes. |
| JWT y claims | `withSupabase` recibe issuer/audience y JWKS pinned. `security.mjs` exige `sub`, `session_id` y `client_id` UUIDv4, `role=authenticated`, issuer exacto, `aud=authenticated`, temporalidad válida y client exacto en allowlist. | Contrato fail-closed documentado; tokens y JWKS reales de TEST no verificados. |
| Identidad y sesión | `authorizeUgoRequest` usa claims ya verificados, RPC de sesión sin argumentos y perfil canónico; no acepta rol desde metadatos del modelo. | La definición, permisos y binding efectivo del RPC siguen sin evidencia real. |
| OAuth 2.1 | El contrato documentado describe `authorization_code` + PKCE y `refresh_token`; el Edge consume un access token bearer. | No se verificaron discovery real, PKCE, emisión/renovación de tokens ni claims de dos cuentas. |
| Grants legacy | `docs/UGO_TEST_OAUTH_OFFICIAL_CONTRACT.md` señala que `/user/oauth/grants` no es una vía válida con bearer OAuth en la versión documentada. El Edge actual usa el RPC de sesión, no esa ruta directamente. | No se asume que el RPC resuelva el binding: debe verificarse su definición y permisos antes de invocarlo. |

No se modificó el guard ni se alteró Auth, RLS, usuarios, grants o consentimientos.

### 12.4 Matriz de configuración necesaria para Supabase TEST

Los valores entre `<...>` son campos de evidencia, no secretos ni identificadores inventados. No se publicarán tokens o claves.

| Clave o evidencia | Valor/condición requerida | Estado |
|---|---|---|
| `SUPABASE_URL` | Deben coincidir exactamente con `https://tmossnqfwfwjrtzwcbmm.supabase.co`, sin path. | Constante estática presente; configuración remota pendiente. |
| `SUPABASE_PUBLIC_URL` | Opcional; si existe, misma URL TEST de `SUPABASE_URL`. | Pendiente de evidencia de despliegue. |
| `SUPABASE_JWKS_URL` | Opcional; si existe, debe ser `<SUPABASE_URL>/auth/v1/.well-known/jwks.json`. | Pendiente de JWKS real y configuración. |
| Clave publishable | Una de `UGO_MCP_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_PUBLISHABLE_KEY` o `SUPABASE_PUBLISHABLE_KEYS` (`default` o exactamente una clave nombrada). Debe ser publishable TEST, nunca `sb_secret_` ni `service_role`. | Valor no proporcionado ni registrado; pendiente por canal seguro. |
| `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS` | CSV no vacío de UUIDv4 de clientes OAuth **ya existentes y autorizados** en TEST; sin comodín ni IDs inventados. | Pendiente de valores reales; no se crearán clients. |
| Middleware Edge | `url` fijado a TEST, `publishableKeys.default` con la clave publishable, `secretKeys:{}` y JWKS pinned; no heredar claves secretas. | Código estático presente; configuración desplegada pendiente. |
| Discovery y protección MCP | Evidencia de que discovery queda accesible según el diseño y de que `withSupabase` protege todas las solicitudes MCP. | Pendiente de evidencia remota; no se cambió `verify_jwt`. |
| Aislamiento de escrituras | `UGO_MCP_ALLOW_WRITES=false`, `UGO_MCP_WRITE_CLIENT_IDS=` vacío y ningún confirmation manager en la ruta; el Edge fija `UGO_MCP_ALLOW_LOCAL:"false"`. | Guarda estático conservado; no se habilitó escritura. |
| Versión Auth, JWKS, issuer y audience | Evidencia de la versión efectiva de TEST y de los valores usados por los tokens existentes. | Pendiente; no se infiere de la referencia `v2.200.0`. |
| Dos cuentas existentes | Dos usuarios TEST independientes, activos, con perfiles canónicos `cliente` y `proveedor`; tokens ya existentes y autorizados. | Pendiente; no se crearán usuarios ni grants. |
| Sesión, cliente, consentimiento y RPC | Binding `sub` ↔ `session_id` ↔ `client_id`, consentimiento activo, RPC sin argumentos, retorno booleano, permisos y RLS verificados por evidencia de solo lectura. | Pendiente; no se ejecutó SQL ni migración. |

### 12.5 Comprobaciones remotas mínimas que requieren autorización posterior

Todas requieren autorización escrita específica para TEST de solo lectura; producción queda excluida y no se ejecutaron en esta solicitud.

1. Leer configuración de Auth/Edge y metadatos: versión efectiva, JWKS, issuer, audience, discovery OAuth y variables de middleware, sin imprimir tokens ni claves.
2. Con tokens y cuentas ya existentes, ejecutar `tools/list` y las lecturas permitidas en Edge; comprobar exactamente nueve herramientas, cero mutaciones y aislamiento cross-user/role.
3. Verificar por evidencia de solo lectura la definición y permisos del RPC de sesión, el binding sesión/usuario/cliente/consent y los perfiles activos; no ejecutar SQL ni migraciones.
4. Si se desea validar emisión, renovación o un flujo authorization_code/PKCE que cree sesiones o grants, solicitar autorización específica adicional. No forma parte de la matriz mínima de solo lectura y no se ejecutó.
5. Revocación, expiración forzada, cambios de consentimientos/grants o escrituras de negocio requieren otra autorización independiente y no están incluidos.

### 12.6 Criterios para conectar las dos cuentas

- [ ] Deno, Supabase CLI y las versiones exactas de `deno.json` están disponibles en un entorno autorizado, sin descargas durante la validación; los imports y el registro MCP real pasan.
- [ ] El registro real contiene exactamente las nueve lecturas y ninguna mutación.
- [ ] Auth TEST, JWKS, issuer, audience y los tokens existentes de ambas cuentas cumplen el contrato de claims; los clients ya existen y están en la allowlist.
- [ ] El RPC de sesión y el binding usuario/sesión/cliente/consent, junto con los perfiles activos `cliente` y `proveedor`, están verificados por solo lectura.
- [ ] La compatibilidad discovery/OAuth 2.1 se demuestra con la configuración real; cualquier operación que cree sesiones o grants tiene autorización separada.
- [ ] La matriz remota mínima de solo lectura pasa, incluidos aislamiento cross-user/role y ausencia de mutaciones.
- [ ] Existe autorización escrita para TEST de solo lectura y producción queda excluida.

Mientras alguna casilla esté pendiente, no se conectan las dos cuentas ni se declara `READY FOR TWO-ACCOUNT TEST`.

### 12.7 Veredicto de esta solicitud

**BLOCKED.** La revalidación en Arena confirmó que faltan Deno, Supabase CLI y dependencias reales en las rutas locales revisadas. La revisión estática confirma los imports esperados, el middleware, `allowWrites:false`, las nueve lecturas y el contrato de claims, pero no se ejecutaron importaciones, inicialización OAuth ni registro MCP real; tampoco hay evidencia real de JWKS, tokens, RPC o configuración de TEST. Pendiente exacto: disponer de un runtime y dependencias ya autorizados, ejecutar esas validaciones locales y obtener las evidencias remotas de solo lectura autorizadas. No se instaló nada, no se ejecutó SQL, no se desplegó ni se realizaron operaciones remotas.
