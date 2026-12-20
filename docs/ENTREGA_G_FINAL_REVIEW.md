# ENTREGA G — Revisión final estática y acotada de F

**Fecha:** 2026-12-18  
**Rama:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD inspeccionado:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Modo:** revisión estática, local y acotada; sin ejecución de pruebas en G  
**Documentos revisados:** `docs/ENTREGA_E_MCP_IMPLEMENTATION_PLAN.md` y `docs/ENTREGA_F_LOCAL_IMPLEMENTATION.md`  
**Código revisado:** `mcp/ugo-actions/src/confirmation.js`, `server.js`, `http.js` para compatibilidad e impactos, `mcp/ugo-actions/test/confirmation-local.test.mjs`, `confirmationStore.js`, `localConfirmationStore.js` y `confirmationReconciliation.js`.

## 1. Alcance y límites de la evidencia

Se revisó F contra el plan E sin modificar código, instalar dependencias, ejecutar suites, abrir conexiones remotas ni tocar Firebase, Supabase, Neon, Vercel o producción.

El resultado histórico de F fue **17/17 PASS local** con store y codec sintéticos en un proceso Node. Se conserva como antecedente de F, **no como nueva ejecución ni como validación de G**. En G no se ejecutó `node --test`, `node --check` ni ninguna prueba general. Según el reporte F, el SDK real `@modelcontextprotocol/server` no está instalado en el workspace; el codec sintético no valida su integración real.

Criterios de clasificación:

- **PASS**: el control está presente en el alcance estático o sintético indicado; no equivale a validación distribuida.
- **RISK**: hay una limitación o caso no resuelto que debe quedar explícito antes de avanzar.
- **BLOCKED**: falta un control requerido, no hay evidencia suficiente para certificarlo o existe un camino que impide autorizar la siguiente etapa.

Salvo indicación contraria, los archivos `confirmation.js`, `server.js`, `http.js`, `confirmationStore.js`, `localConfirmationStore.js` y `confirmationReconciliation.js` están en `mcp/ugo-actions/src/`; la suite está en `mcp/ugo-actions/test/`.

La ausencia de pruebas Firebase/Vercel es un límite esperado de G por la restricción de no realizar conexiones remotas. El veredicto no depende sólo de esa ausencia: también hay hallazgos estáticos sobre el manager legacy, el wrapper y la reconciliación.

## 2. Matriz de hallazgos

| ID | Verificación / hallazgo | Estado | Archivo y funciones concretas | Resultado acotado |
|---|---|---|---|---|
| G-01 | Selección del manager legacy sin store | **PASS** | `confirmation.js`: `createConfirmationManager`, `createLegacyConfirmationManager` | Sin propiedades propias `store` o `confirmationStore`, la fábrica conserva el manager legacy. Es compatibilidad estructural de selección; no certifica el codec SDK real ni el comportamiento concurrente (G-20/G-04). |
| G-02 | Activación opt-in del store y secreto explícito | **PASS** | `confirmation.js`: `createConfirmationManager`, `createStoreConfirmationManager`, `normalizeStoreSecret`; `confirmationStore.js`: `assertConfirmationStore` | La detección usa `hasOwnProperty`; una propiedad propia de store activa el modo asíncrono. El store debe implementar `get`/`compareAndPut` y el secreto debe tener al menos 32 bytes. Store o secreto inválidos fallan cerrado, sin fallback al `Map` legacy. |
| G-03 | Procedencia de payload arbitrario en legacy | **BLOCKED** | `confirmation.js`: `createLegacyConfirmationManager.recordFor`, `verify`, `consumeVerified` | El legacy no guarda un conjunto `verifiedPayloads` como el modo store. `consumeVerified` comprueba forma, tags HMAC, principal y registro pendiente no usado, pero no demuestra que el objeto haya pasado por `verify`. La garantía del hook SDK no está enforced por este manager ni verificada con SDK real. No se ejecutó un exploit; bloquea usar legacy como frontera de mutación distribuida. |
| G-04 | Concurrencia de `begin` en legacy | **BLOCKED** | `confirmation.js`: `createLegacyConfirmationManager.begin`, `pending`, `recordFor`; `http.js`: `sharedHttpConfirmations` | `begin` invalida registros previos antes de `await codec.mint` y hace `pending.set` después, sin mutex ni CAS. Un intercalado de dos llamadas puede dejar dos nonces pendientes con la misma clave; `recordFor` no impone un único nonce actual. Es una traza estática, no reproducida; impide certificar exactly-once en el fallback legacy concurrente. |
| G-05 | HMAC, identidad, herramienta, argumentos, nonce y expiración en store | **PASS** | `confirmation.js`: `canonicalJson`, `principalMaterial`, `principalTag`, `operationTag`, `operationKey`, `validatePayload`, `validateRecord`, `requireVerifiedPayload`, `verify`, `consumeVerified`; suite F | El modo store firma con secreto explícito, canonicaliza el input, vincula principal/herramienta/input/nonce, exige un payload verificado por el manager y rechaza replay, nonce antiguo y expiración según el estado. F cubrió esos casos con codec sintético. No valida SDK real, desfase ni isolates. |
| G-06 | TTL y frontera de expiración | **RISK** | `confirmation.js`: validación TTL de `createLegacyConfirmationManager` y `createStoreConfirmationManager`, `consumeVerified`; `confirmationReconciliation.js`: `consumeConfirmationRecord` | El store limita TTL a positivo y máximo 300 segundos; legacy sólo exige que sea finito y no aplica ese máximo ni el mínimo de secreto del store. En el consume store, `now()` se evalúa para comprobar expiración y otra vez para `consumedAt`, sin repetir la comprobación; si el reloj cruza el borde puede consumirse después del vencimiento. No hay prueba de ese interleaving ni política de desfase. |
| G-07 | Consumo concurrente local con CAS | **PASS** | `localConfirmationStore.js`: `compareAndPut`; `confirmation.js`: `consumeVerified`; `confirmation-local.test.mjs`: `concurrent consumers...` | El adaptador local serializa comparación y escritura dentro del proceso y el manager usa ETag fresco. La prueba obtiene un ganador CAS y un solo incremento del espía después de `consumeVerified`. No invoca `server.js` ni una mutación real; no prueba exactly-once de negocio ni isolates. |
| G-08 | Timeout ambiguo y ausencia de reintento local | **PASS** | `confirmation.js`: `markAmbiguous`, `mapStoreError`, `consumeVerified`, `transitionMutation`; `localConfirmationStore.js`: hooks; suite F: timeouts antes/después del PUT | En los casos sintéticos antes y después del PUT no hay bucle de reintento ni callback si el consumo falla. El bloqueo se comparte sólo entre managers con el mismo objeto store; no cubre procesos o adaptadores distintos, y el tratamiento de 412 queda en G-26. |
| G-09 | Alcance y cobertura de la ambigüedad | **BLOCKED** | `confirmation.js`: `ambiguityByStore`, `ambiguityStateFor`, `markAmbiguous`, `assertNotAmbiguous`, `begin`, `verify`, `consumeVerified` | El `WeakMap` es local y está claveado por identidad del objeto store; no se comparte entre procesos, isolates ni wrappers con objetos store distintos. Además, `begin` consulta `ambiguousOperations`, pero `verify` y `consumeVerified` sólo consultan el nonce. Si un intento ambiguo no reemplazó el registro y el nonce anterior sigue `pending`, ese nonce puede verificarse y consumirse pese a la operación marcada. F no cubre este caso. |
| G-10 | Errores de storage y fallo cerrado en store | **PASS** | `confirmationStore.js`: clases de error; `confirmation.js`: `getStoreSnapshot`, `mapStoreError`, `verify`, `consumeVerified`, `transitionMutation` | Las lecturas y escrituras se traducen a errores de dominio; un store inyectado no retrocede al `Map` legacy. Los timeouts de escritura se marcan ambiguos y no se repiten automáticamente. Las pruebas son sintéticas; no certifican Firebase REST, 412 real, red o cuota. |
| G-11 | Separación estática claim → callback → complete | **PASS** | `server.js`: `registerTool`; `confirmation.js`: `claimMutation`, `completeMutation`, `transitionMutation`; `confirmationReconciliation.js`: transiciones puras | Con un manager que implementa las cuatro operaciones de reconciliación, el wrapper consume, valida la respuesta, reclama antes del callback y completa después; los métodos del manager sólo cambian metadatos. Es una traza estática: F no ejecuta `server.js` y el camino sin interfaz completa queda en G-12. |
| G-12 | Manager sin reconciliación completa | **BLOCKED** | `server.js`: `reconciliationMethods`, `hasAnyReconciliation`, `hasReconciliation`, `registerTool` | Si no hay ninguno de `claimMutation`, `completeMutation`, `markNotRequested` o `markUnknown`, `hasReconciliation` es falso y, con una respuesta aceptada, el callback se ejecuta tras el consumo sin claim/complete; si hay una interfaz parcial, se rechaza después de consumir. `reconcile` no forma parte de la lista. Para un manager distribuido o inyectado esto no es fail-closed; el legacy local no se autoriza como fallback distribuido. |
| G-13 | Resultado del callback y evidencia de negocio | **BLOCKED** | `server.js`: manejo del resultado del callback y `completeMutation`; callbacks mutantes registrados en el mismo archivo | `result.isError === true` se registra como `failed` y cualquier otro resultado como `succeeded`; esos valores sólo son metadatos. Un callback que devuelve `isError` después de una escritura parcial puede quedar `failed` sin consultar el backend; un throw intenta `markUnknown` cuando hay reconciliación, pero tampoco verifica el backend. No hay una interfaz genérica de idempotencia/reconciliación de negocio en los archivos revisados. |
| G-14 | Fallo de `completeMutation` tras mutación y recuperación | **BLOCKED** | `server.js`: catch de `completeMutation` en `registerTool`; `confirmation.js`: `completeMutation`, `transitionMutation`, `verify`, `requireVerifiedPayload`; suite F | El catch impide repetir el callback en esa invocación y devuelve `confirmation_reconciliation_required` (control fail-closed), pero no llama `markUnknown` y no hay prueba del wrapper ni de un fallo real después de una mutación. `verifiedPayloads` es en memoria y `verify` exige `pending`; tras un reinicio no hay una ruta automática demostrada para reanudar claim/complete. No se afirma duplicación. |
| G-15 | Resolución efectiva de reconciliación | **BLOCKED** | `confirmationReconciliation.js`: `ALLOWED_TRANSITIONS`, `transitionConfirmationRecord`; `confirmation.js`: `markUnknown`, `reconcile` | `unknown` es terminal en la máquina local; `reconcile` sólo devuelve una vista de lectura y no consulta ni verifica el backend. No existe una transición explícita para resolver `unknown` ni una operación pública para limpiar las marcas locales tras reconciliar. El plan E exige una interfaz de backend idempotente y verificable, aún no implementada. |
| G-16 | Proveniencia del payload en `reconcile` | **RISK** | `confirmation.js`: `reconcile`, `readForOperation`, `requireVerifiedPayload` | `reconcile` no llama `requireVerifiedPayload`; valida forma y vinculaciones, pero no que este manager haya verificado el payload. Es sólo lectura y no invoca callback ni reintento, por lo que no se clasifica como bypass de mutación; debe documentarse y probarse antes de usarlo como base de recuperación. |
| G-17 | Errores de consumo colapsados en el wrapper | **RISK** | `server.js`: catch de `consumeVerified` en `registerTool` | El catch devuelve `confirmation_invalid` para todos los errores, incluidas ambigüedad de consumo y store unavailable. No invoca el callback si el consumo falla (control positivo), pero pierde la señal específica necesaria para dirigir la reconciliación; no se demostró una recuperación externa. |
| G-18 | Retroceso legacy en entradas HTTP/MCP | **BLOCKED** | `http.js`: `createUgoMcpHttpHandler`, `handleUgoMcpRequest`, `sharedHttpConfirmations`; `server.js`: `createUgoActionsServer` | Sin manager inyectado, HTTP crea o reutiliza `createConfirmationManager()` legacy y el server también tiene ese valor por defecto. `writeClientPolicy` habilita escrituras por allowlist pero no exige store ni reconciliación. El caché de un isolate cálido no es persistencia distribuida; el plan E prohíbe el fallback local para mutaciones HTTP distribuidas. |
| G-19 | Declaración de herramientas y política HTTP | **PASS** | `server.js`: `mutatingTools`, `READ_ONLY_TOOL_NAMES`, `registerTool`; `http.js`: `writeClientPolicy`, callback de `createMcpHandler` | Inspección estática: 20 nombres únicos, 11 mutantes y 9 lectura-only, sin intersección ni nombres sin clasificar. El registro efectivo depende de `allowWrites` y `allowedTools`. HTTP exige `UGO_MCP_ALLOW_WRITES=true` y coincidencia exacta de un clientId UUID en `UGO_MCP_WRITE_CLIENT_IDS`. No audita callbacks fuera del alcance ni el SDK real. |
| G-20 | Compatibilidad con SDK real y rutas MCP/HTTP | **BLOCKED** | `confirmation.js`: `createDefaultRequestStateCodec`; `server.js`: `McpServer`, `requestState.verify`; `http.js`: `createMcpHandler`; `test/confirmation-local.test.mjs`: `syntheticCodec` | F usa codec sintético e importa directamente manager/store; no ejercita `server.js`, `http.js`, el SDK real, `requestState` ni el enrutamiento HTTP. Según F, `@modelcontextprotocol/server` no está instalado; G no instaló nada ni ejecutó pruebas. La compatibilidad real no está verificada. |
| G-21 | Bypasses en puntos de entrada alternativos | **BLOCKED** | `server.js` y `http.js` como puntos revisados; plan E sección 9; suite F | El alcance G se limita a los archivos indicados; no se auditaron puntos de entrada alternativos señalados por E, como `index.js`, `vercel.js` o `api/test.ts`. Por tanto no se puede certificar la ausencia de bypasses alternativos. Es un bloqueo de cobertura, no una afirmación de que exista un bypass concreto. |
| G-22 | Aislamiento entre configuraciones HTTP | **RISK** | `http.js`: `sharedHttpConfirmations`, `handleUgoMcpRequest`; `server.js`: `confirmationContext`; `confirmation.js`: `operationKey` | Cuando no se inyecta manager, `handleUgoMcpRequest` reutiliza una instancia legacy a nivel de módulo, sin clave por entorno o destino. `operationKey` deriva de principal/herramienta/operación y el contexto no incluye el entorno. Si se reusaran principal, herramienta y argumentos entre configuraciones, podría reutilizarse estado; es un riesgo condicional estático, no un exploit ejecutado. |
| G-23 | Evidencia Firebase, Vercel y exactly-once de negocio | **BLOCKED** | Plan E secciones 7, 9, 11 y 12; reporte F sección 6; `firebaseConfirmationStore.js` y `confirmationRuntime.js` ausentes | No existen en el workspace las rutas `mcp/ugo-actions/src/firebaseConfirmationStore.js` ni `mcp/ugo-actions/src/confirmationRuntime.js`. No hay evidencia de Firebase TEST, isolates Vercel o de inicio en frío, reglas/IAM, timeouts reales ni interfaz genérica de idempotencia de Supabase/Neon. Los PASS sintéticos no resuelven exactly-once distribuido ni producción; G no hizo conexiones remotas. |
| G-24 | Limpieza, retención, desfase de reloj y cuota | **RISK** | Plan E sección 8; `confirmationStore.js`, `localConfirmationStore.js`, `confirmationReconciliation.js` | El adaptador local expone `deleteIfMatch`, pero no hay una política de limpieza invocada por el manager, retención de 24 horas, monitorización de cuota ni política de desfase en los módulos revisados. Son pendientes operativos del plan E, no un fallo local ejecutado en G; deben resolverse antes del diseño TEST distribuido. |
| G-25 | Puerta de idempotencia de negocio por herramienta | **BLOCKED** | `server.js`: `registerTool`, `loadRuntimeConfig`, `allowWrites`; plan E secciones 7.4 y 12 | `loadRuntimeConfig` y `allowWrites` controlan destino y habilitación, pero no verifican una interfaz de idempotencia/reconciliación por herramienta antes del callback. El ETag sólo protege la confirmación, no la mutación de Supabase/Neon. El plan E exige mantener deshabilitada cualquier mutación real que no tenga esa interfaz verificada; ese gate no está en el wrapper revisado. |
| G-26 | Conflicto ETag marcado ambiguo | **RISK** | `confirmation.js`: `consumeVerified`, `transitionMutation`, `begin`, `mapStoreError`, `markAmbiguous`; suite F: stale ETag | En los catches de `compareAndPut` de `consumeVerified`, `transitionMutation` y `begin`, `markAmbiguous` se ejecuta antes de `mapStoreError` para cualquier error, incluido `StorePreconditionError`/412, aunque éste se mapea a `confirmation_etag_conflict`. En un consumo concurrente con el mismo nonce, el perdedor 412 puede marcar el nonce del ganador y hacer que claim/complete falle; en `begin` puede bloquear una nueva generación. Es un riesgo de falsa ambigüedad y disponibilidad, no una prueba de callback duplicado. |

**Conteo de la matriz:** 8 PASS, 6 RISK y 12 BLOCKED; 26 hallazgos en total.

## 3. Bloqueos que impiden avanzar

1. **Frontera legacy no equivalente al modo store (G-03, G-04 y G-18).** El manager legacy no registra los payloads que `verify` aceptó, su `begin` concurrente no está serializado y HTTP/server pueden crearlo por defecto. La compatibilidad estructural de G-01 no basta para autorizar mutaciones distribuidas.
2. **Reconciliación opcional o incompleta en el wrapper (G-12, G-17 y G-26).** La ausencia de métodos de reconciliación no cierra la mutación; el callback puede ejecutarse sin claim/complete. La detección parcial, el colapso de errores y el marcado ambiguo ante conflictos ETag deben resolverse antes de inyectar managers alternativos.
3. **Resultado de negocio no verificado (G-13 y G-25).** `isError` no demuestra que una mutación no ocurrió, y `succeeded` no demuestra exactly-once. Se requiere una interfaz de backend idempotente y verificable, con una puerta que impida mutaciones reales sin ella.
4. **Recuperación después de consume/claim/complete (G-14, G-15 y G-16).** La lectura `reconcile` no resuelve `unknown`, y el registro local de payloads verificados no sobrevive a un reinicio. Falta una ruta explícita de recuperación y pruebas de fallo después de una mutación real de TEST con espía.
5. **Ambigüedad no distribuida (G-09).** El `WeakMap` por identidad de store y la comprobación de operación sólo en `begin` no proporcionan la exclusión entre adaptadores, procesos o isolates requerida por el plan E.
6. **Evidencia de ejecución y cobertura ausente (G-20, G-21 y G-23).** No hay validación del SDK real, HTTP/MCP, puntos de entrada alternativos, Firebase TEST, Vercel ni backend de negocio. Estos bloqueos no se compensan con los 17/17 históricos de F.

## 4. Controles que sí pueden conservarse

- La selección estructural del manager legacy y la activación opt-in del store con secreto explícito (G-01/G-02).
- Las vinculaciones HMAC de principal, herramienta, argumentos, nonce y expiración en el alcance sintético del manager store (G-05).
- El CAS local y la ausencia de reintento automático dentro de los casos sintéticos del mismo manager/store (G-07/G-08).
- Los errores de storage transformados a dominio sin retroceso al `Map` legacy cuando el store está inyectado (G-10).
- La separación estática de metadatos de `claim`, callback y `complete` cuando el manager implementa toda la interfaz (G-11).
- La clasificación estática de las herramientas declaradas y la política exacta de clientes HTTP (G-19).

Estos controles no eliminan los bloqueos anteriores ni autorizan integraciones remotas.

## 5. Estado Git inicial y final

### Inicial, registrado antes de crear este reporte

- Rama: `arena/55ad03ed-ugo-admin-panel`.
- HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Archivos tracked modificados: **45**, preexistentes.
- Archivos untracked: **40**, equivalentes a **37** entradas `??`.
- Entradas staged: **0**.
- Entradas `git status --porcelain=v1`: **82**.
- SHA-256 del diff tracked (`git diff --binary`): `f6c85ba04fde4149e9fab488397310fb1ce697ce3a2bf3ab32d0658fca5eff07`.

### Final, después de crear y corregir únicamente `docs/ENTREGA_G_FINAL_REVIEW.md`

- Rama y HEAD sin cambios: `arena/55ad03ed-ugo-admin-panel` / `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Archivos tracked modificados: **45**, sin cambios tracked adicionales.
- Archivos untracked: **41**, equivalentes a **38** entradas `??`; la incorporación respecto del inicio de G es únicamente este reporte.
- Entradas staged: **0**.
- Entradas `git status --porcelain=v1`: **83**.
- SHA-256 del diff tracked: `f6c85ba04fde4149e9fab488397310fb1ce697ce3a2bf3ab32d0658fca5eff07`, idéntico al inicial.
- El reporte queda untracked; no se hizo staging.

Integridad de los siete archivos de código/prueba revisados: sus SHA-256 individuales son idénticos a los medidos al inicio de G y no se editó código.

```text
confirmation.js                 4dcb9be89a8cdf328d973b68c6bcd6e4eb168c183dd074a4ca3781e343181c1d
server.js                       9f5a30f23ab8acb41463835c70dd0c7d25da9335f0f5cfc2a74681c3cb9aa7bf
http.js                         951bc966364c313ef93967865108f019717f23aed5d9c026781ba41078880db2
confirmation-local.test.mjs     8741c47ca250507aacf1dd0c2bdf2939610aae1924ab3fa4083cceaf9ddd553b
confirmationStore.js            7e6566544e8baf6efbbc04856adaa52a1033bfe47be79012fdb1956cb84177a7
localConfirmationStore.js       12dec12bbbf64f2598cd65a1ed5f789d517d0ae26b960104fd379b88ed10df11
confirmationReconciliation.js   6419710b6af61ba4cc2c02beca228b8a5c2d3c47568ef1b06a1f78f9f5baac11
```

No se ejecutó commit, push, merge, PR, deploy ni ninguna operación Git de escritura. `main` y producción no fueron modificados.

## 6. Veredicto

No se autoriza la integración Firebase ni se declara la confirmación distribuida resuelta.

**BLOCKED**
