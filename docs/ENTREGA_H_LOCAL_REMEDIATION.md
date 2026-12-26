# ENTREGA H — Corrección controlada de bloqueos locales

**Fecha:** 2026-12-18  
**Rama:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD inspeccionado:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Alcance:** correcciones locales fail-closed de confirmaciones MCP y pruebas específicas; sin infraestructura real.  
**Referencias obligatorias:** `docs/ENTREGA_G_FINAL_REVIEW.md`, `docs/ENTREGA_F_LOCAL_IMPLEMENTATION.md` y `docs/ENTREGA_E_MCP_IMPLEMENTATION_PLAN.md`.

## 1. Resultado y límites

H corrigió los caminos locales que podían permitir mutaciones sin una frontera de confirmación suficiente. No se instalaron dependencias, no se crearon credenciales ni recursos, no se conectó a Firebase, Supabase, Neon o Vercel y no se modificó producción.

Los cambios principales son:

- Las mutaciones MCP y HTTP ya no crean ni reutilizan un manager legacy por defecto. Sin un manager completo inyectado devuelven error antes de ejecutar el callback.
- El manager legacy registra los payloads aceptados por su propio `verify` y rechaza `begin` solapadas.
- El wrapper exige `begin`, `verify`, `consumeVerified`, `claimMutation`, `completeMutation`, `markNotRequested`, `markUnknown` y `reconcile` antes de consumir una confirmación.
- `claim → callback → complete` es obligatorio para un manager completo. Un callback ambiguo o un fallo de `complete` no provoca otro callback.
- Los errores de consumo conservan códigos de reconciliación y los conflictos ETag conocidos no se marcan falsamente como escrituras ambiguas.

Las pruebas H usan un loader sintético para los imports de SDK/zod y espías locales de fetch. **No validan el SDK MCP real, Firebase, Vercel, Supabase, Neon ni exactly-once de negocio.** Esos bloqueos permanecen documentados abajo.

## 2. Correcciones por prioridad

| Prioridad | Cambio concreto | Pruebas H |
|---|---|---|
| 1. Fallback legacy HTTP/MCP | `server.js` ya no crea `createConfirmationManager()` por defecto; `http.js` eliminó el fallback y el singleton `sharedHttpConfirmations`. Las mutaciones sin manager completo fallan antes del callback; las lecturas siguen disponibles. | H-06, H-07, H-14, H-15 |
| 2. Concurrencia legacy | `confirmation.js`: `beginInFlight` rechaza emisiones solapadas; `verifiedPayloads` y `payloadFingerprint` exigen procedencia por `verify`. | H-01, H-02 |
| 3. Manager store incompleto | `server.js`: `hasCompleteConfirmationManager` valida toda la interfaz antes de `consumeVerified` o `begin`. | H-05, H-07 |
| 4. Claim/callback/complete ambiguo | `server.js`: claim obligatorio, `markUnknownAfterCallback`, tratamiento fail-closed de `isError` y de fallos de `complete`; no hay reintento del callback. | H-08 a H-13 |
| 5. Errores de storage/reconciliación | `server.js`: `confirmationErrorCode` conserva señales de recuperación. `confirmation.js`: `markAmbiguousWrite` distingue 412 de timeouts y otras escrituras ambiguas. | H-04, H-08 a H-11 |
| 6. Separación MCP/negocio | Los métodos del manager siguen cambiando sólo metadatos; no se modificaron callbacks, schemas, RPC, RLS ni Auth. La idempotencia de backend no se simula ni se declara resuelta. | H-13 y suite F local |

## 3. Archivos modificados y creados

| Archivo | Cambios |
|---|---|
| `mcp/ugo-actions/src/confirmation.js` | Legacy: `beginInFlight`, `begin`, `verifiedPayloads`, `payloadFingerprint`, `verify`, `consumeVerified`, `close`. Store: `isWriteConflict`, `markAmbiguousWrite`, `assertNotAmbiguous`, `requireVerifiedPayload`, `verify`, y catches de `begin`, `consumeVerified` y `transitionMutation`. |
| `mcp/ugo-actions/src/server.js` | `CONFIRMATION_MANAGER_METHODS`, `hasCompleteConfirmationManager`, `confirmationErrorCode`, `createUgoActionsServer`, `requestState.verify`, `registerTool` y secuencia claim/callback/complete. |
| `mcp/ugo-actions/src/http.js` | `createUgoMcpHttpHandler` y `handleUgoMcpRequest`: eliminación del manager legacy implícito y del singleton; el cierre del handler ya no cierra un manager inyectado. |
| `mcp/ugo-actions/test/h-sdk-stub-loader.mjs` | Nuevo loader exclusivamente de prueba para SDK/zod sintéticos; no es un adaptador de producción. |
| `mcp/ugo-actions/test/confirmation-h.test.mjs` | Nuevo conjunto de pruebas locales con 15 pruebas específicas de H. |
| `docs/ENTREGA_H_LOCAL_REMEDIATION.md` | Este reporte. |

No se modificaron `confirmationStore.js`, `localConfirmationStore.js`, `confirmationReconciliation.js`, `confirmation-local.test.mjs`, callbacks de negocio ni configuración de bases/Auth.

## 4. Pruebas ejecutadas y resultados

No se ejecutó `npm test`, ninguna suite general ni ninguna prueba remota.

| Comando / alcance | Resultado |
|---|---|
| `node --check` sobre `confirmation.js`, `server.js`, `http.js`, `h-sdk-stub-loader.mjs` y `confirmation-h.test.mjs` | Exit 0, sin errores de sintaxis. |
| `node --test mcp/ugo-actions/test/confirmation-local.test.mjs` | **17/17 PASS**, 0 fallos. Suite local sintética del manager/store. |
| `node --no-warnings --experimental-loader ./mcp/ugo-actions/test/h-sdk-stub-loader.mjs --test ./mcp/ugo-actions/test/confirmation-h.test.mjs` | **15/15 PASS**, 0 fallos. Wrapper real con SDK/zod sintéticos y fetch spy. |

### Pruebas H específicas

| ID | Prueba | Resultado y evidencia local |
|---|---|---|
| H-01 | Concurrencia legacy | Una de dos emisiones solapadas es rechazada con `confirmation_begin_conflict`; el estado válido se consume una vez. **PASS LOCAL**. |
| H-02 | Procedencia legacy | Un payload decodificado sin pasar por `verify` recibe `confirmation_verification_required`; el payload verificado sí se consume. **PASS LOCAL**. |
| H-03 | Ambigüedad de operación store | Tras un timeout ambiguo de reemplazo, el nonce anterior ya no puede verificarse ni consumirse. **PASS LOCAL**. |
| H-04 | Conflicto ETag | Un 412 definido no escribe y no envenena la caché de ambigüedad; una verificación posterior sigue siendo posible. **PASS LOCAL**. |
| H-05 | Manager incompleto | Al faltar `reconcile`, el wrapper rechaza antes de consumir y el callback no ejecuta fetch. **PASS LOCAL**. |
| H-06 | MCP sin manager | La mutación devuelve `confirmation_manager_required` y no ejecuta backend. **PASS LOCAL**. |
| H-07 | Manager legacy en servidor | El manager legacy no autoriza una mutación del wrapper; recibe `confirmation_reconciliation_required`. **PASS LOCAL**. |
| H-08 | Fallo de claim | No hay callback; un replay no repite claim ni callback. **PASS LOCAL**. |
| H-09 | Callback ambiguo tras POST spy | El resultado ambiguo pasa a `unknown`; el replay no repite el POST spy. **PASS LOCAL**, sin afirmar mutación real. |
| H-10 | Fallo de complete | Después del callback, el fallo devuelve reconciliación y el replay no repite el callback. **PASS LOCAL**. |
| H-11 | Timeout ambiguo de consumo | Se conservan `confirmation_consumption_ambiguous` y `confirmation_reconciliation_required`; no hay claim ni callback. **PASS LOCAL**. |
| H-12 | Callback exitoso y replay | El callback se ejecuta una vez y el replay se rechaza. **PASS LOCAL**. |
| H-13 | Integración manager store local | El manager store con store local y codec sintético completa claim/callback/complete y rechaza replay. **PASS LOCAL**. |
| H-14 | HTTP sin manager | La mutación HTTP falla antes de llamadas backend. **PASS LOCAL**. |
| H-15 | HTTP lectura sin manager | `ugo_ping` sigue disponible sin manager de confirmación. **PASS LOCAL**. |

No se ejecutaron `server.test.mjs`, `http.test.mjs`, `confirmation-isolates.test.mjs` ni otras suites que dependen del SDK real o de la suite general. Las expectativas históricas de mutaciones legacy sin manager completo no se presentan como evidencia de H.

## 5. Tratamiento de cada hallazgo de G

Estados: **PASS LOCAL** = corregido o conservado y verificado en el alcance local indicado; **PARTIAL** = corrección local parcial; **NO RESUELTO** = bloqueo o riesgo que sigue abierto.

| G | Tratamiento H | Estado H | Evidencia / límite |
|---|---|---|---|
| G-01 | Selección legacy conservada en la fábrica, pero eliminada como fallback de mutaciones HTTP/MCP. | PASS LOCAL | H-06, H-07, H-14. |
| G-02 | Opt-in store y secreto explícito conservados. | PASS LOCAL | Suite F local 17/17. |
| G-03 | Legacy ahora exige payload fingerprint registrado por su propio `verify`. | PASS LOCAL | H-02. |
| G-04 | `begin` legacy rechaza solapamientos; no hay dos emisiones concurrentes instalando nonces. | PASS LOCAL | H-01; no es garantía distribuida. |
| G-05 | HMAC, identidad, herramienta, argumentos, nonce y expiración store conservados. | PASS LOCAL | Suite F local y H-13; SDK real no validado. |
| G-06 | TTL legacy y la doble lectura de `now()` en el borde de expiración no fueron modificados. | NO RESUELTO | Requiere otra corrección local y pruebas de borde. |
| G-07 | CAS local y un ganador de consumo conservados. | PASS LOCAL | Suite F local; H-13 no prueba isolates. |
| G-08 | No se introdujo reintento automático de PUT; timeouts locales conservan bloqueo. | PASS LOCAL | Suite F local y H-11. |
| G-09 | La operación ambigua ahora bloquea también verify/consume del nonce anterior en el mismo proceso. | PARTIAL | H-03; `WeakMap` sigue sin compartir estado entre procesos/isolates. |
| G-10 | Errores de storage siguen fallando cerrado sin fallback al `Map` legacy en modo store. | PASS LOCAL | Suite F local y H-11. |
| G-11 | Claim, callback y complete son obligatorios para managers completos. | PASS LOCAL | H-08 a H-13. |
| G-12 | La interfaz incompleta se rechaza antes del consumo; ya no hay callback sin claim/complete. | PASS LOCAL | H-05 y H-07. |
| G-13 | `isError` truthy se trata como ambiguo y pasa a `unknown`, sin reintento. | PARTIAL | H-09; la verificación del resultado real de negocio sigue abierta. |
| G-14 | Fallo de complete intenta `markUnknown` y nunca repite el callback. | PARTIAL | H-10; recuperación tras reinicio/backend sigue sin resolver. |
| G-15 | `unknown` sigue terminal y `reconcile` sigue siendo sólo lectura. | NO RESUELTO | Requiere interfaz de backend verificada; no se inventó una transición. |
| G-16 | Proveniencia de payload en `reconcile` no fue modificada. | NO RESUELTO | Riesgo de solo lectura documentado; no se usó para mutar. |
| G-17 | El wrapper ya no colapsa señales de ambigüedad/reconciliación en `confirmation_invalid`. | PASS LOCAL | H-11. |
| G-18 | Eliminados el fallback legacy HTTP y el singleton implícito; MCP también falla cerrado sin manager completo. | PASS LOCAL | H-06, H-07, H-14, H-15. |
| G-19 | Declaración de herramientas y allowlist HTTP conservadas. | PASS LOCAL | Inspección estática previa y H-14/H-15 local; SDK real no probado. |
| G-20 | Compatibilidad con SDK real no verificada. | NO RESUELTO | El loader H es sintético y no instala ni valida el SDK. |
| G-21 | Puntos de entrada alternativos fuera del alcance no auditados. | NO RESUELTO | No se afirmó ausencia de bypasses. |
| G-22 | Se eliminó el singleton legacy implícito; un manager inyectado compartido sigue siendo responsabilidad del caller. | PARTIAL | H-14/H-15; aislamiento entre configuraciones inyectadas no probado. |
| G-23 | Firebase, Vercel, isolates reales y exactly-once distribuido siguen sin evidencia. | NO RESUELTO | No se hicieron conexiones remotas. |
| G-24 | Limpieza, retención, desfase y cuota siguen pendientes. | NO RESUELTO | Pendientes operativos del plan E. |
| G-25 | No se añadió una puerta de idempotencia de negocio por herramienta. | NO RESUELTO | El guard de confirmación no sustituye idempotencia Supabase/Neon. |
| G-26 | Los conflictos ETag conocidos ya no marcan ambiguo la escritura. | PASS LOCAL | H-04; no certifica comportamiento Firebase REST real. |

## 6. Bloqueos y riesgos que permanecen

1. **Exactly-once de negocio:** las pruebas usan espías sintéticos. Un backend puede haber aplicado una mutación y perder la respuesta; `markUnknown` y `reconcile` sólo administran metadatos. Se requiere idempotencia y reconciliación verificadas por herramienta antes de mutaciones reales.
2. **Recuperación distribuida:** el caché de ambigüedad store es local. Processes, isolates y reinicios no comparten `verifiedPayloads` ni el `WeakMap`; G-09, G-14 y G-15 permanecen parciales o bloqueados.
3. **SDK y entry points:** no hay validación del SDK MCP real ni auditoría de los entry points alternativos fuera de los archivos permitidos. G-20 y G-21 siguen abiertos.
4. **TTL y operación:** G-06, G-16 y G-24 siguen abiertos; no se afirmó corrección de expiración, limpieza, retención, desfase o cuota.
5. **Infraestructura:** Firebase, Vercel, Supabase, Neon, credenciales, reglas, RPC, RLS y Auth no fueron tocados. Si se requieren para resolver los bloqueos restantes, se debe detener y solicitar autorización específica.
6. **Compatibilidad:** las mutaciones que dependían del fallback legacy ya no están habilitadas. Las lecturas y el manager legacy directo conservan compatibilidad limitada; no se declara compatibilidad distribuida.

## 7. Riesgo de ejecución duplicada

En los flujos locales probados, un replay, un fallo de claim, un callback ambiguo o un fallo de complete no ejecuta un segundo callback. No se introdujo un reintento automático del PUT ni un almacenamiento paralelo.

Esto **no demuestra exactly-once distribuido ni de negocio**. No se puede garantizar que un callback real no haya aplicado una mutación antes de un error de respuesta. La mitigación segura implementada es fallar cerrado y exigir reconciliación; no se simula una garantía que requiere backend real.

## 8. Estado Git inicial y final

### Inicial, registrado antes de editar H

- Rama: `arena/55ad03ed-ugo-admin-panel`.
- HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Archivos tracked modificados: **45**, preexistentes.
- Archivos untracked: **41**, equivalentes a **38** entradas `??`.
- Entradas staged: **0**.
- Entradas `git status --porcelain=v1`: **83**.
- SHA-256 del diff tracked: `f6c85ba04fde4149e9fab488397310fb1ce697ce3a2bf3ab32d0658fca5eff07`.

### Final, después de crear los archivos de H

- Rama y HEAD sin cambios: `arena/55ad03ed-ugo-admin-panel` / `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Archivos tracked modificados: **45**, sin cambios tracked adicionales.
- Archivos untracked: **44**, equivalentes a **41** entradas `??`.
- Entradas staged: **0**.
- Entradas `git status --porcelain=v1`: **86**.
- SHA-256 del diff tracked: `f6c85ba04fde4149e9fab488397310fb1ce697ce3a2bf3ab32d0658fca5eff07`, idéntico al inicial.
- Incorporaciones untracked de H: este reporte, `h-sdk-stub-loader.mjs` y `confirmation-h.test.mjs`.
- Archivos preexistentes untracked modificados intencionadamente: `confirmation.js`, `server.js` y `http.js`.

Hashes de los archivos modificados:

| Archivo | SHA-256 inicial H | SHA-256 final H |
|---|---|---|
| `confirmation.js` | `4dcb9be89a8cdf328d973b68c6bcd6e4eb168c183dd074a4ca3781e343181c1d` | `b28c5dbc587161777febef6c0a414ecad94f5a747120fa31a400f7c3e5ae6db8` |
| `server.js` | `9f5a30f23ab8acb41463835c70dd0c7d25da9335f0f5cfc2a74681c3cb9aa7bf` | `5d51b579681d72d7f942704a606dc266a54d2d55f8fb9c5f9fd16ece15d9c51b` |
| `http.js` | `951bc966364c313ef93967865108f019717f23aed5d9c026781ba41078880db2` | `a1bf367375a0ca48d76f3487ef944d2d3ee6adcbef5a5d6fc71289a22e360b0a` |

`confirmation-local.test.mjs`, `confirmationStore.js`, `localConfirmationStore.js` y `confirmationReconciliation.js` conservaron sus hashes de G. No se ejecutó commit, push, merge, PR, deploy, staging ni ninguna operación Git de escritura. `main` y producción no fueron modificados.

## 9. Veredicto

Las correcciones locales fail-closed están implementadas y verificadas con pruebas específicas. Los bloqueos de SDK real, infraestructura distribuida, idempotencia de backend y producción permanecen abiertos; este resultado no autoriza integraciones Firebase ni declaración de confirmación distribuida resuelta.

**PARTIAL**
