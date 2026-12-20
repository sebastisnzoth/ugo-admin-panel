# UGO — Handoff de integración TEST

**Fecha:** 2026-12-18  
**Rama de referencia:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD de referencia:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Estado:** documentación de transición; la integración real sigue **BLOCKED** hasta la autorización indicada al final.  
**Referencias congeladas:** `docs/ENTREGA_F_LOCAL_IMPLEMENTATION.md`, `docs/ENTREGA_G_FINAL_REVIEW.md` y `docs/ENTREGA_H_LOCAL_REMEDIATION.md`. El plan E se conserva como contexto, no como implementación.

Este documento no modifica código, no ejecuta pruebas y no concede acceso a Firebase, Supabase, Neon, Vercel ni producción.

## 1. Resultados registrados de F, G y H

| Entrega | Resultado congelado | Evidencia y límite |
|---|---|---|
| **F** | **PASS LOCAL** limitado; validación distribuida **BLOCKED** | 17/17 pruebas locales con store y codec sintéticos en un proceso Node. No validó SDK MCP real, Firebase RTDB REST, isolates reales ni exactly-once de negocio. |
| **G** | **BLOCKED** | Revisión estática y acotada: 26 hallazgos, **8 PASS / 6 RISK / 12 BLOCKED**. No ejecutó pruebas. Sus estados son la referencia histórica de G, no un PASS distribuido. |
| **H** | **PARTIAL** | Correcciones locales fail-closed; **15/15** pruebas H con SDK/zod sintéticos y **17/17** en la suite local del manager/store. No validó SDK real, infraestructura distribuida ni idempotencia de backend. |

Los resultados anteriores son registros documentales. No se reejecutaron en este handoff. F, G y H no se reabren ni se reescriben.

## 2. Bloqueos que requieren el SDK MCP real

- **G-20 sigue abierto:** `@modelcontextprotocol/server` no está instalado/verificado en el workspace. El loader de H sustituye SDK y zod sintéticamente; no demuestra compatibilidad con el SDK real.
- Cuando se autorice la integración, faltan validar con el SDK real el codec y su TTL, `requestState.verify`, `McpServer`, el enrutamiento MCP/HTTP y la elicitación de confirmación.
- **G-21 sigue abierto:** los entry points alternativos `index.js`, `vercel.js` y `api/test.ts` no fueron auditados para certificar ausencia de bypasses.
- Debe conservarse el comportamiento fail-closed de H: ninguna mutación puede usar el manager legacy como fallback ni ejecutar su callback sin un manager completo.

No se instaló ninguna dependencia ni se ejecutó esta validación durante el handoff.

## 3. Requisitos mínimos para Firebase RTDB TEST

Son requisitos para una futura integración autorizada, no recursos creados ni comprobaciones realizadas ahora.

| Área | Requisito mínimo |
|---|---|
| Entorno | Proyecto y base **Firebase RTDB TEST**, en Spark, sin tarjeta ni facturación, con proyecto/base/URL explícitos y separación respecto de producción. |
| Adaptador | Implementar el contrato existente `get`/`compareAndPut`; leer con ETag, escribir el registro completo con `If-Match`, verificar `null_etag` y recibir `412` sin PUT incondicional ni reintento ciego. |
| Seguridad | OAuth2 con cuenta de servicio de mínimo privilegio, token en `Authorization`, IAM y Security Rules bloqueadas o sólo servidor. Una cuenta de servicio puede omitir las reglas: IAM y protección de la clave privada son controles independientes. Ningún cliente puede acceder directamente. |
| HMAC | Secreto común de al menos **32 bytes/256 bits**, idéntico en las instancias, fuera de Git, logs, cliente, payload y Firebase; sin fallback aleatorio en modo distribuido. |
| Datos | Ruta versionada por `operationKey`, registro estricto y sólo metadatos de confirmación. No guardar argumentos completos, tokens, credenciales, direcciones, pagos ni datos de servicios. |
| TTL y operación | TTL máximo de **300 segundos**, sin renovación; desfase controlado. Limpieza condicional y retención documentada; no borrar estados ambiguos. Monitorizar cuota y detenerse de forma segura ante indisponibilidad o límite. |

El adaptador Firebase y el runtime correspondiente no están implementados ni validados por F, G o H.

## 4. Requisitos para dos instancias independientes

1. Dos procesos, isolates o despliegues realmente independientes, sin compartir memoria. Deben usar la misma base Firebase TEST, el mismo secreto HMAC y el mismo contrato versionado; ninguno puede usar un fallback local.
2. El estado emitido por una instancia debe poder verificarse y consumirse desde la otra, con al menos un **inicio en frío** evidenciado.
3. Con una barrera de TEST que fuerce la lectura del mismo ETag, sólo un consumidor debe ganar el CAS; los demás reciben `412` y no ejecutan callback. Dos `begin` simultáneos deben producir una sola generación válida.
4. La ambigüedad y la recuperación después de reinicio no pueden depender del `WeakMap` ni de `verifiedPayloads` locales. Un estado `unknown` no se reintenta ni se declara resuelto sin reconciliación externa segura.
5. La ejecución requiere el SDK real, Firebase TEST y un preview autorizado con dos instancias. Los callbacks de negocio se sustituyen por un **espía TEST**; no se ejecutan mutaciones reales.

## 5. Separación entre confirmación e idempotencia de negocio

| Coordinación de confirmaciones | Idempotencia de negocio UGO |
|---|---|
| Firebase RTDB guarda sólo metadatos: nonce, HMAC, TTL, ETag, `pending/consumed` y transiciones de `mutation.state`. | Supabase conserva la identidad, servicios, matching, mensajes, permisos y efectos de negocio; Neon permanece intacta. |
| ETag/CAS protege el token y sus metadatos entre instancias. | Cada herramienta necesita una interfaz verificada de idempotencia y reconciliación para consultar el efecto y decidir si un reintento es seguro. |
| `claim`, `complete`, `unknown` y `reconcile` administran metadatos; no prueban que el callback de negocio ocurrió. | `mutation.key` puede servir de correlación sólo si el backend la admite. No es por sí solo una garantía de exactly-once. |
| Un timeout o una respuesta perdida obliga a denegar y reconciliar, sin reintento ciego. | Un callback puede aplicar el efecto y perder la respuesta. La mutación real de esa herramienta permanece deshabilitada hasta verificar su contrato. |

La lógica idempotente presente en algún callback no equivale a una interfaz genérica verificada para todas las herramientas. No se duplican tablas ni lógica de negocio, y no se autorizan cambios de esquema, RPC, RLS o Auth.

## 6. Secuencia E2E preparada para Cliente y Proveedor

**No ejecutada.** Requiere las autorizaciones de la sección 7, dos identidades TEST aisladas, SDK real, Firebase TEST y espías de negocio. Los datos y pagos son sintéticos; no hay mutaciones reales.

| Paso | Actor y acción | Evidencia esperada |
|---|---|---|
| 0 | Configurar Cliente y Proveedor TEST y el espía; verificar lectura inicial. | Identidades, rol, `serviceId` y entorno TEST explícitos; cero escrituras de negocio reales. |
| 1 | Cliente ejecuta `ugo_create_service_request` y confirma. | Confirmación válida, una solicitud TEST y lectura consistente; replay rechazado. |
| 2 | Cliente ejecuta `ugo_start_matching` y confirma. | matching TEST y oferta visible para el Proveedor; ningún callback sin confirmación. |
| 3 | Proveedor ejecuta `ugo_accept_job` sobre su oferta y confirma. | Aceptación/asignación consistente para Cliente y Proveedor; replay no repite el efecto. |
| 4 | Proveedor ejecuta `ugo_start_route`, `ugo_mark_arrived`, `ugo_start_work` y `ugo_finish_work`, con confirmación en cada paso. | Transiciones observables `en_camino → llegado → en_progreso → esperando_aprobacion`; una sola ejecución por paso. |
| 5 | Cliente ejecuta `ugo_approve_work` y confirma. | Aprobación del trabajo y lectura consistente por ambas partes. |
| 6 | Cliente ejecuta `ugo_confirm_cash_payment` («YA PAGUÉ») y confirma. | Cierre/liberación TEST según el contrato; el Proveedor observa la confirmación. **El Proveedor no confirma el cobro.** Se usa espía, nunca un pago real. |
| 7 | Si el caso incluye chat y rating, Cliente y Proveedor ejecutan `ugo_send_service_message` y `ugo_rate_service` con confirmación. | Visibilidad bidireccional por `serviceId`, reconnect sin pérdida y una sola calificación; aislamiento entre servicios. |

Controles negativos de la misma secuencia, usando dos instancias y espía:

- Replay del mismo estado desde la otra instancia: rechazo y cero callbacks adicionales.
- Argumentos o identidad modificados, respuesta declined o inválida: no ejecutar el callback de negocio.
- Timeout después del consumo, fallo entre consumo y mutación, respuesta de callback perdida o fallo de `complete`: no reintentar ciegamente ni declarar éxito; conservar `unknown`/reconciliación.
- Store no disponible, timeout, `503` o cuota: denegación segura, sin fallback local ni callback.

## 7. Autorizaciones necesarias antes de cualquier operación remota

1. **Alcance TEST:** autorización escrita para el proyecto y la base Firebase RTDB TEST concretos, en Spark y sin tarjeta ni facturación.
2. **Credenciales y seguridad:** autorización para generar y usar cuenta de servicio/OAuth2, secreto HMAC, IAM, Security Rules y variables sensibles con permisos mínimos y fuera de Git.
3. **Código y preview:** autorización para los cambios de código/configuración y, si se requieren, dependencias del SDK real; despliegue de un preview TEST con dos instancias independientes y al menos un cold start.
4. **Pruebas distribuidas:** autorización para leer/escribir el Firebase TEST y ejecutar la matriz con espía de mutación, sin mutaciones reales de negocio.
5. **Backend UGO, sólo si se requiere:** autorización separada y específica para acceso a Supabase/Neon TEST para verificar idempotencia o ejecutar E2E real; sin cambios de esquema, RPC, RLS o Auth y sin producción.
6. **Mutaciones reales:** cualquier habilitación posterior requiere otra autorización específica, una herramienta a la vez. No está incluida en este handoff y producción queda excluida.

## 8. Autorización que falta para comenzar

**Falta la autorización escrita y expresa del propietario para realizar la primera etapa remota TEST que comprende: provisionar el Firebase RTDB TEST en Spark sin tarjeta; crear/usar credenciales de servidor y secreto HMAC con IAM y permisos mínimos; aplicar los cambios de código/configuración y despliegue preview con SDK MCP real y dos instancias; y ejecutar las pruebas distribuidas con espía, sin mutaciones reales.**

Esa autorización no consta en F, G, H ni en este documento. **Sin ella, la integración real debe permanecer detenida.** El acceso a Supabase/Neon TEST y cualquier mutación real de negocio requieren autorizaciones posteriores separadas; producción no está autorizada.
