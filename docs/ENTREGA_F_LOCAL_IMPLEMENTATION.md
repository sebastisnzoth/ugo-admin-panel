# ENTREGA F — Implementación local del adaptador de confirmaciones MCP

**Fecha:** 2026-12-18  
**Rama:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD inspeccionado:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Alcance:** adaptador local, contrato asíncrono, manager con store inyectado y reconciliación de metadatos; sin Firebase, Supabase, Neon, Vercel ni producción.  
**Presupuesto y credenciales:** no se creó ni usó infraestructura, cuenta, proyecto, base, credencial real, tarjeta o facturación. Las claves de las pruebas son sintéticas.  
**Veredicto F:** **PASS LOCAL**, limitado al adaptador y manager probados con store y codec sintéticos en un proceso Node.  
**Validación distribuida:** **BLOCKED**. Vercel, Firebase RTDB real, isolates fríos, producción y exactly-once de la mutación de negocio no están resueltos.

## 1. Resultado ejecutivo

Se implementó localmente el contrato de almacenamiento asíncrono y un adaptador en memoria con compare-and-swap por ETag. El manager con store exige una clave HMAC explícitamente inyectada, valida la vinculación de principal, herramienta, argumentos canónicos, nonce y expiración, y no utiliza el `Map` legacy como alternativa cuando se inyecta un store.

La suite final ejecutada fue:

```bash
node --test mcp/ugo-actions/test/confirmation-local.test.mjs
```

Resultado final:

```text
# tests 17
# pass 17
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

También pasó `node --check` sobre los archivos fuente y de prueba modificados/creados. `git diff --check` no produjo salida para el diff tracked.

**PASS LOCAL no significa PASS distribuido.** Las pruebas usan un codec HMAC sintético inyectado porque `@modelcontextprotocol/server` no está instalado en el workspace (`ERR_MODULE_NOT_FOUND` al importar). No se instalaron dependencias ni se hicieron llamadas de red. Los managers son instancias independientes dentro del mismo proceso; no son isolates reales de Vercel.

## 2. Archivos

### Creados para F

| Archivo | Propósito |
|---|---|
| `mcp/ugo-actions/src/confirmationStore.js` | Contrato asíncrono `get`/`compareAndPut`, instantánea `{ value, etag }`, `NULL_ETAG = "null_etag"` y errores de store, conflicto, timeout e indisponibilidad. |
| `mcp/ugo-actions/src/localConfirmationStore.js` | Adaptador local exclusivamente de prueba: clones JSON, ETags monotónicos, `null_etag`, CAS atómico dentro del proceso y hooks de fallos sintéticos. No hace E/S ni red. |
| `mcp/ugo-actions/src/confirmationReconciliation.js` | Transiciones puras de metadatos y proyección de reconciliación. No recibe ni invoca callbacks de negocio. |
| `mcp/ugo-actions/test/confirmation-local.test.mjs` | 17 pruebas locales con codec sintético, store compartido, barreras de concurrencia y espías de mutación. |
| `docs/ENTREGA_F_LOCAL_IMPLEMENTATION.md` | Este reporte. |

### Modificados dentro del alcance justificado

| Archivo | Cambio |
|---|---|
| `mcp/ugo-actions/src/confirmation.js` | Conserva el manager legacy sin store; añade el modo opt-in con store, secreto explícito, validación estricta, consumo asíncrono y operaciones de reconciliación. El codec SDK se carga de forma perezosa para permitir inyección de test. |
| `mcp/ugo-actions/src/server.js` | Espera `consumeVerified`; si el manager ofrece reconciliación, aplica `claim → callback → complete`, `not_requested` para respuestas declinadas/inválidas y `unknown` ante una excepción ambigua. No modifica los callbacks de negocio. |

`confirmation.js` y `server.js` ya eran archivos untracked preexistentes; se conservaron y sólo se editaron en el alcance de F. No se tocó `http.js`: su opción existente `confirmationManager` ya permite inyección. No se creó `firebaseConfirmationStore.js`, `confirmationRuntime.js` ni una integración de variables de entorno.

## 3. Diseño

### 3.1 Contrato sustituible

El manager sólo depende de estos métodos asíncronos:

```js
await store.get(operationKey);
// => { value: object|null, etag: string }

await store.compareAndPut(operationKey, expectedEtag, value);
// => { value: object, etag: string }
```

Una ruta inexistente devuelve `{ value: null, etag: "null_etag" }`. `compareAndPut` equivale semánticamente a un `PUT` condicional con `If-Match: <etag>`: si el ETag actual no coincide, lanza `StorePreconditionError` con estado HTTP `412`; no realiza una escritura incondicional ni reintenta con el ETag nuevo. El adaptador local no implementa cabeceras HTTP porque F no realiza llamadas REST; la correspondencia con Firebase RTDB es contractual, no evidencia de un adaptador Firebase real.

El caso `manager is substitutable through only the async store contract` usa dos adaptadores envoltorio que exponen únicamente `get` y `compareAndPut`; el manager funciona sin acceder a `Map`, `state` o `peek` del adaptador local.

### 3.2 Vinculación y registro

Se conservan las funciones canónicas y las fórmulas del plan:

```text
principalTag = HMAC_SHA256(secret, "principal\0" + principalMaterialCanónico)
operationTag = HMAC_SHA256(secret, "operation\0" + tool + "\0" + canonicalJson(input))
operationKey = HMAC_SHA256(secret, "operation-key\0" + principalTag + "\0" + tool + "\0" + operationTag)
mutationKey  = HMAC_SHA256(secret, "mutation\0" + operationKey + "\0" + nonce)
```

El registro contiene versión, `operationKey`, `nonce`, etiquetas, herramienta, estado, marcas de tiempo y `mutation.key/state/updatedAt`. No guarda argumentos completos, token, `clientId`, `userId`, `sessionId` ni credenciales. El payload firmado conserva sólo versión, nonce, herramienta y etiquetas; el estado firmado no es cifrado.

La lectura valida campos permitidos y obligatorios, tipos, UUID, etiquetas, ruta/operationKey, herramienta, principal, operación, nonce, TTL, estados y transiciones. Un registro malformado o con campos inesperados produce rechazo cerrado.

### 3.3 Clave HMAC

En modo store:

- `secret` es obligatorio y debe tener al menos 32 bytes;
- la misma clave se usa para el codec y los tags;
- no se genera una clave aleatoria por instancia ni se usa fallback aleatorio;
- falta o una clave corta produce `confirmation_secret_required` o `confirmation_secret_invalid`;
- las claves de las pruebas son buffers sintéticos, nunca credenciales reales.

El manager legacy sin store conserva su comportamiento de compatibilidad, incluida su clave aleatoria por defecto. Ese camino no se presenta como modo distribuido.

### 3.4 Flujo y fallos cerrados

1. `begin`: carga el codec antes de escribir, calcula las vinculaciones, genera un nonce y hace alta o reemplazo condicional. Si existe un registro `consumed`, exige reconciliación; no lo reemplaza automáticamente.
2. `verify`: verifica codec/HMAC/TTL, principal actual, registro, nonce, operación y expiración. No consume.
3. `consumeVerified`: exige un payload que este manager haya verificado, hace una lectura fresca y realiza un único CAS `pending → consumed`. No invoca el callback.
4. `claimMutation`, `completeMutation`, `markNotRequested` y `markUnknown`: sólo transiciones de metadatos con ETag fresco; no ejecutan mutaciones de negocio.
5. `reconcile`: lectura de solo lectura del estado actual; no repite escrituras ni callbacks.

No hay bucles de reintento. Un `412`, timeout, respuesta inválida o error de escritura impide el callback. Después de un resultado ambiguo, el nonce y la `operationKey` quedan bloqueados para consumo, verify y nueva generación hasta reconciliación. El caché de ambigüedad es local y se comparte sólo entre managers que usan el mismo objeto store; no es persistencia entre procesos.

## 4. Máquina de reconciliación

| Estado | Significado local | Regla |
|---|---|---|
| `pending/not_started` | Confirmación vigente o expirada aún no consumida | `verify` y `consume` exigen no ambiguo y `expiresAt > now`; ningún callback antes del consumo. |
| `consumed/not_started` | Token consumido, mutación aún no reclamada | No hay replay. Se puede reclamar o marcar `not_requested`; si hubo una parada, requiere reconciliación antes de continuar. |
| `consumed/in_flight` | Claim de metadatos realizado; callback puede estar ejecutándose o su respuesta puede perderse | No reintentar automáticamente. Registrar un resultado observado o marcar `unknown` explícitamente. |
| `consumed/succeeded` | Resultado de metadatos `succeeded` | Rechaza replay; no demuestra por sí solo que la mutación de negocio sea exactamente una vez. |
| `consumed/failed` | Resultado de metadatos `failed` | No reintentar automáticamente; requiere nueva confirmación autorizada si corresponde. |
| `consumed/unknown` | Resultado ambiguo | Denegación segura y reconciliación externa; no se sobrescribe ciegamente un estado conocido. |
| `consumed/not_requested` | Respuesta declinada o inválida después del consumo | No invocar callback; rechazar replay. |

`markUnknown` exige `expectedState` (`not_started` o `in_flight`) y es una operación explícita. No verifica el backend ni convierte una ambigüedad en éxito. Las transiciones terminales no se reabren.

**Puerta de negocio:** ETag/CAS protege el registro de confirmación, no la mutación Supabase/Neon. La clasificación `succeeded`/`failed` del callback es sólo metadato; no sustituye idempotencia ni consulta de reconciliación del backend. Las mutaciones reales deben permanecer deshabilitadas hasta verificar esa interfaz por herramienta.

## 5. Resultados de las pruebas obligatorias

Todas las filas siguientes son **simulación local**, no evidencia remota.

| Caso | Prueba / resultado concreto | Estado observado |
|---|---|---|
| `null_etag` y ETag | `local store exposes null_etag and atomic ETag compare-and-put`: **PASS LOCAL** | Ruta inexistente → `null_etag`; primera escritura `etag-1`; condiciones obsoletas → `412`; siguiente escritura `etag-2`. |
| Dos managers, mismo store y clave | `two managers share a store with the same explicit HMAC key`: **PASS LOCAL** | Emisor A → verificación/consumo en B; registro `consumed`; replay en A → `invalid_confirmation_state`. |
| Sustitutibilidad del contrato | `manager is substitutable through only the async store contract`: **PASS LOCAL** | Dos wrappers sólo con `get`/`compareAndPut`; consumo `consumed`. No prueba un adaptador Firebase. |
| Dos claves HMAC diferentes | `different HMAC keys and unverified payloads fail closed without writes`: **PASS LOCAL** | B.verify → `invalid_confirmation_state`; payload no verificado en B → `confirmation_verification_required`; registro permanece `pending`. |
| Consumos concurrentes | `concurrent consumers have exactly one winner and one business spy call`: **PASS LOCAL** | Barrera con dos lecturas del mismo ETag: un consumo exitoso y uno `confirmation_etag_conflict` (412); un solo espía; registro `consumed`. |
| Replay y nonce antiguo | `replay and old nonce are rejected after consumption and replacement`: **PASS LOCAL** | Replay de consume/verify → `invalid_confirmation_state`; nonce antiguo tras reemplazo → rechazo; nuevo nonce consume correctamente. |
| Argumentos y herramienta modificados | `modified arguments and identity are rejected before consumption`: **PASS LOCAL** | Argumentos o herramienta cambiados → `confirmation_operation_mismatch`; registro `pending`; ningún consumo. |
| Identidad modificada | Misma prueba: **PASS LOCAL** | Principal distinto → `invalid_confirmation_state`; registro `pending`; posterior consumo válido sólo con identidad original. |
| Expiración | `expiration rejects consumption without renewal or mutation`: **PASS LOCAL** | En `expiresAt = 2000`, consume → `confirmation_expired`; verify posterior → `invalid_confirmation_state` por el codec sintético; registro `pending`, sin renovación. |
| Conflicto ETag | `stale ETag produces 412 and no business callback`: **PASS LOCAL** | Competidor cambia el ETag; consume → `confirmation_etag_conflict`; registro `pending`; `businessCalls = 0`. |
| Timeout después del consumo | `timeout after consumption is ambiguous and repeated confirmation cannot retry`: **PASS LOCAL** | Error → `confirmation_consumption_ambiguous`; registro `consumed/not_started`; una escritura; reconciliación lee el mismo estado; repetición → `confirmation_reconciliation_required`; no segundo PUT ni callback. |
| Timeout antes del consumo | `timeout before consumption cannot be retried blindly`: **PASS LOCAL** | Error ambiguo; registro `pending`; repetición → `confirmation_reconciliation_required`; una sola tentativa de escritura. |
| Ambigüedad entre managers | `ambiguity is shared by managers using the same store object`: **PASS LOCAL** | Primer manager ambiguo; segundo consume/verify y nuevo begin → `confirmation_reconciliation_required`; una sola tentativa; registro `pending`. |
| Reconciliación explícita a unknown | `explicit unknown reconciliation does not authorize a retry`: **PASS LOCAL** | `markUnknown(expectedState=not_started)` → `unknown`; reconcile lo confirma; repetición → `confirmation_reconciliation_required`. |
| Store no disponible | `store unavailability denies verification without a local fallback`: **PASS LOCAL** | `confirmation_store_unavailable`; registro `pending`; no fallback local ni callback. |
| Fallo entre consumo y mutación | `failure after consumption before mutation leaves consumed/not_started`: **PASS LOCAL** | Parada sintética antes del spy; estado `consumed/not_started`; `businessCalls = 0`; replay rechazado. |
| Claim/complete/not-requested | `claim/complete and not-requested transitions are metadata only`: **PASS LOCAL** | `in_flight → succeeded`; segunda finalización → `confirmation_reconciliation_required`; begin sobre consumed → reconciliación; respuesta declinada → `not_requested`. |
| Secreto explícito y ausencia de identidad en claro | `store mode requires an explicit secret and persists no raw identity`: **PASS LOCAL** | Secreto ausente → `confirmation_secret_required`; store y estado no contienen token/clientId/userId/sessionId sintéticos. |

## 6. Diferencia entre PASS local y validación distribuida

| Aspecto | Evidencia disponible | Estado |
|---|---|---|
| Contrato asíncrono y CAS local | 17 pruebas en un proceso Node | **PASS LOCAL** |
| Un ganador concurrente local | Barrera y dos managers con el mismo store | **PASS LOCAL, simulación** |
| Compatibilidad con codec SDK real | SDK no instalado; codec sintético inyectado | **NO VERIFICADO** |
| Integración MCP HTTP/server con SDK real | Sólo `node --check`; no se ejecutó la suite del servidor | **NO VERIFICADO** |
| Firebase RTDB REST, `null_etag` y `412` reales | Sólo contrato y simulación local | **BLOCKED / NO VERIFICADO** |
| Dos isolates Vercel, arranque en frío y enrutamiento | No hay despliegue ni isolates reales | **BLOCKED** |
| Timeout, failover, desfase de reloj, limpieza y cuota en servicio real | No hay evidencia remota | **BLOCKED** |
| Idempotencia y exactly-once de Supabase/Neon | No se modificó ni consultó el backend; no hay interfaz genérica verificada | **BLOCKED** |
| Producción | Fuera de alcance; no se tocó | **BLOCKED / NO APLICABLE** |

No se afirma que Vercel, Firebase, Supabase, Neon o producción estén resueltos. La histórica prueba local 3/3 de `confirmation-isolates` no se reutilizó como evidencia F.

## 7. Riesgos y trabajo pendiente

1. **Alcance del CAS:** el adaptador local serializa el compare-and-swap dentro de un proceso. No demuestra atomicidad entre máquinas, réplicas o conmutación por error.
2. **Ambigüedad distribuida:** el caché de nonces/operationKeys es un WeakMap local y fail-closed. Managers con objetos store distintos o procesos separados necesitan reconciliación persistente; no se limpia automáticamente.
3. **SDK real:** falta validar la forma devuelta por `createRequestStateCodec`, su TTL y la integración del hook `requestState.verify` con el servidor real.
4. **Negocio:** `ETag` no proporciona exactly-once de Supabase/Neon. Un callback puede aplicar el efecto y perder su respuesta; `markUnknown` y `reconcile` no consultan ese backend.
5. **Retención y operación:** no se implementó limpieza automática, retención de 24 horas, monitorización de cuota, rotación de claves ni política de desfase entre isolates.
6. **Firebase:** no se implementó ni activó el adaptador REST, OAuth2, cuenta de servicio, Security Rules o IAM. La sustituibilidad es de contrato, no una certificación de compatibilidad remota.
7. **Recuperación manual:** después de una ambigüedad no se limpia automáticamente el bloqueo; se requiere una intervención y reconciliación seguras, definidas fuera de esta entrega local.

## 8. Estado Git antes y después

### Antes de F

- Rama: `arena/55ad03ed-ugo-admin-panel`.
- HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- **45** archivos tracked modificados, todos preexistentes.
- **35** archivos untracked, equivalentes a **32** entradas `??`.
- **0** staged; **77** entradas porcelain en total.

### Después de F (medición de cierre)

- Rama y HEAD sin cambios: `arena/55ad03ed-ugo-admin-panel` / `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- **45** archivos tracked modificados preexistentes; el SHA-256 del diff tracked antes/después fue idéntico: `f6c85ba04fde4149e9fab488397310fb1ce697ce3a2bf3ab32d0658fca5eff07`.
- **40** archivos untracked, equivalentes a **37** entradas `??`.
- **0** staged; **82** entradas porcelain en total.
- Las cinco incorporaciones untracked de F son los cuatro archivos de código/prueba y este reporte. Los hashes de los archivos untracked preexistentes muestran sólo los dos cambios intencionados ya listados (`confirmation.js` y `server.js`); no falta ningún archivo preexistente.
- `git diff --check`: sin salida. No se hizo commit, push, merge, PR, rename ni deploy; `main` no fue modificado.

## 9. Confirmación de ausencia de conexiones y escrituras remotas

En F no se ejecutaron conexiones ni escrituras remotas a Firebase, Supabase, Neon, Vercel o producción. No se crearon proyectos, bases, reglas, credenciales, variables de entorno remotas ni recursos de cuenta; no se ejecutaron mutaciones de negocio ni se usaron apps conectadas. Las pruebas sólo usan memoria, criptografía local y espías sintéticos. No hubo commit, push, merge, PR ni deploy.

**Veredicto final: PASS LOCAL para el alcance sintético descrito; BLOCKED para validación distribuida, mutaciones reales y producción.**
