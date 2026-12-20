# ENTREGA C — Evaluación definitiva del desbloqueo de confirmación MCP distribuida

Fecha: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD inspeccionado: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Presupuesto: **US$0**  
Veredicto: **BLOCKED**

## 1. Veredicto ejecutivo

**No existe una solución demostrable que cumpla simultáneamente todas las restricciones actuales.** Por eso el resultado es **BLOCKED**, no `VIABLE` y no `PASS`.

La conclusión tiene tres partes:

1. El backend MCP actual firma y expira una confirmación, pero guarda el registro pendiente y su consumo en memoria local. No hay un consumo atómico compartible entre isolates de Vercel.
2. Las migraciones locales contienen primitivos atómicos específicos de otros dominios —aceptación de ofertas, reclamación de invitaciones, OAuth de Mercado Pago y cola Hive— pero no una interfaz genérica de confirmación MCP utilizable sin modificar backend, privilegios o lógica funcional. La definición local no equivale a verificación del backend remoto.
3. Existen almacenes externos gratuitos que podrían proporcionar una base atómica, pero todos implican crear almacenamiento externo nuevo, credenciales y cambios de código/configuración/despliegue. Ninguno está demostrado contra isolates reales de Vercel. Por tanto, ninguno es admisible bajo “no crear almacenamiento paralelo”, “no modificar código funcional”, “no modificar la configuración de Vercel” y “no deploy”.

**La mejor alternativa condicionada para una Vercel Function es Firebase Realtime Database mediante sus solicitudes REST condicionales con ETag/`If-Match`.** Es la opción más directa por HTTP y su plan Spark se documenta sin información de pago para comenzar. No es una solución vigente ni admisible ahora: requeriría una excepción explícita para crear un almacén externo TEST/preview, credenciales, reglas de seguridad, cambios de código y despliegue, además de una prueba cross-isolate. Cloudflare Durable Objects es la alternativa con la consistencia transaccional más explícitamente documentada, pero exige un despliegue Cloudflare nuevo. Upstash Redis con Lua es técnicamente posible, pero su consistencia eventual y sus condiciones de facturación lo hacen menos adecuado para este requisito de seguridad. [13](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) [14](https://firebase.google.com/docs/database/rest/save-data) [10](https://developers.cloudflare.com/durable-objects/platform/pricing/) [4](https://upstash.com/docs/redis/overall/billing) [6](https://upstash.com/docs/redis/features/consistency)

No se implementó ningún diseño, no se creó ninguna base, no se modificó Supabase o Neon, no se tocó producción y no se ejecutó ninguna integración live.

## 2. Restricciones y criterio de evidencia

Se evaluaron estas restricciones como límites duros:

- Presupuesto **US$0**, sin tarjeta, actualización de plan ni medio de pago.
- No tocar producción.
- No modificar Supabase ni Neon; no crear tablas, migraciones ni almacenamiento paralelo.
- No modificar `main`; no commit, push, merge, PR ni despliegue.
- No modificar código funcional ni la configuración de Vercel.
- No ejecutar suites que abran conexiones reales, pruebas live, integraciones live, escrituras o modificaciones de bases de datos.
- No alterar herramientas, matching, pagos ni lógica funcional; no usar memoria local como garantía de uso único distribuido; no implementar una omisión de seguridad.
- No presentar mocks, stubs, PGlite histórico o pruebas de managers como funcionamiento real entre isolates.

**Interpretación de alcance:** se entiende “no crear almacenamiento paralelo” como prohibición de un almacén externo nuevo. Incluso si se interpretara sólo como prohibir duplicar Supabase/Neon y se admitiera un único almacén externo de reemplazo, las demás restricciones —no modificar código funcional ni configuración de Vercel, no deploy y no pruebas live— seguirían impidiendo demostrar una solución. El veredicto no cambia bajo esa lectura alternativa.

“Demostrable” aquí significa algo más que una descripción de arquitectura o una prueba local: exige evidencia del primitivo atómico en el entorno distribuido real y del flujo completo, incluido cold start y replay concurrente. No se hizo esa prueba porque las restricciones no lo permiten. Los resultados históricos de Entrega B, incluida su prueba local **3/3 PASS**, no se repitieron ni se prezentan como prueba de esta entrega.

## 3. Evidencia del backend MCP actual

### 3.1 Confirmación actual

- `mcp/ugo-actions/src/confirmation.js`: `CONFIRMATION_TTL_SECONDS` es **300 s**. Por defecto genera una clave aleatoria y un `Map` por manager. `begin` guarda nonce, principal, herramienta, argumentos y expiración; `verify` comprueba HMAC/TTL y el registro; `consumeVerified` marca y elimina el registro localmente.
- `mcp/ugo-actions/src/http.js`: `sharedHttpConfirmations` sólo comparte el manager dentro del módulo/proceso de un isolate cálido. El comentario del propio código advierte que un cold start o un isolate distinto no comparte ese registro.
- `mcp/ugo-actions/src/server.js`: el consumo ocurre antes del callback de mutación. Esto evita ejecutar el callback después de un replay dentro del mismo manager, pero no crea una garantía distribuida.
- `mcp/ugo-actions/src/vercel.js`, `api/test.ts` y `vercel.json`: adaptan el manejador y la reescritura; no contienen un almacén distribuido de confirmaciones. En la configuración local inspeccionada no apareció una integración Upstash, Firebase, Durable Objects o equivalente.
- `@modelcontextprotocol/server` 2.1.0: `createRequestStateCodec` ofrece HMAC/TTL y vinculación; el propio SDK indica que el valor está firmado, no cifrado, y que la clave debe estar disponible en todas las instancias. No proporciona almacenamiento ni consumo atómico. El hook `requestState.verify` verifica integridad; no borra ni reclama el nonce.

### 3.2 Qué sí tienen los RPC locales

La inspección de `supabase/migrations/` y `hive/neon/migrations/` encontró mecanismos útiles para sus propios dominios, pero no uno genérico y seguro para esta confirmación:

| Mecanismo inspeccionado | Qué aporta | Por qué no resuelve la Entrega C |
|---|---|---|
| `private.aceptar_oferta_impl` | `FOR UPDATE` sobre servicio y oferta; serializa aceptaciones y permite un reintento idempotente del ganador. | Es la mutación de negocio de aceptación, no una confirmación MCP con nonce, principal, herramienta y argumentos. Usarlo directamente cambiaría el flujo de autorización. |
| `avanzar_servicio` y `aprobar_servicio` | Transiciones y guards de estado del ciclo de servicio. | No son un almacén genérico de consumo de tokens; requieren el RPC de dominio correspondiente. |
| `public.tomar_pedido_pendiente` | Bloquea el servicio, crea una oferta y la acepta de forma atómica. | Es una operación de negocio concreta; no acepta un token MCP ni una vinculación de principal/operación. |
| Índices únicos para `request_draft_id` y `clientMessageId` | Idempotencia específica para creación de solicitudes y mensajes de chat. | No hay evidencia de que proporcionen un almacén genérico de confirmaciones para todas las herramientas. |
| `public.mp_oauth_consume_state` | `SELECT ... FOR UPDATE`, valida estado no usado y no expirado, y marca `used_at`. Es un patrón real de consumo atómico. | Está acotado a `private.mp_oauth_states` de OAuth de Mercado Pago, devuelve datos de ese dominio y sólo se otorga a `service_role`. `api/test.ts` lo usa con un cliente de servicio; el runtime MCP inspeccionado rechaza `service_role` como credencial pública y no tiene un manager externo inyectado. Reutilizarlo mezclaría dominios y exigiría cambios de backend/privilegios/código. |
| `public.scout_claim_invitation` | Reclama una invitación con bloqueo y validaciones de proveedor. | Es una operación específica de reclutamiento/onboarding, no una confirmación MCP genérica. |
| `hive.reserve_job`, `hive.complete_job` y `hive.job_effects` | Leases, bloqueos y `effect_key` para idempotencia de efectos de cola. | Son definiciones locales de una cola con lease/worker/agent; no son una interfaz MCP disponible ni se verificó su aplicación remota. No se puede modificar Neon para convertirlos en el primitivo requerido. |

**Conclusión de backend:** no se identificó un primitivo genérico, accesible con el runtime actual y compatible con las restricciones, que permita crear y consumir una confirmación distribuida sin cambios. Esto no afirma que el backend remoto pueda ser inspeccionado en este trabajo: no se consultó remotamente por decisión expresa.

## 4. Alternativas sin almacenamiento compartido

### 4.1 HMAC, TTL, nonce y `requestState`

Una firma HMAC demuestra que el estado no fue alterado y que no expiró; no demuestra que ese estado todavía no haya sido consumido. Dos solicitudes idénticas pueden llegar a isolates distintos y cada una ve un token válido. Sin estado compartido o idempotencia atómica en el backend, el servidor no tiene información para distinguir la primera solicitud de un replay.

El SDK 2.1.0 lo deja explícito: el codec es firmado y no cifrado; no ofrece una base de datos de replay. Un nonce aleatorio, un timestamp o una caché del cliente no cambian ese hecho.

### 4.2 Streamable HTTP y MRTR

En la revisión MCP 2026-07-28, cada mensaje JSON-RPC del cliente es un POST HTTP independiente. Las solicitudes de elicitation/sampling/roots se incrustan como `InputRequiredResult` por MRTR y el cliente reintenta la llamada original; el servidor no envía solicitudes independientes del servidor en ese stream. Esto organiza la ida y vuelta, pero no proporciona consumo atómico ni protección contra replay sin estado persistente. [19](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)

### 4.3 OAuth authorization code con PKCE

Supabase documenta authorization code con PKCE como de vida corta, de uso único y vinculado al verifier. Es un patrón útil para OAuth, pero para reutilizarlo como confirmación MCP harían falta un cliente OAuth y un flujo de autorización/redirección configurados, y el canje sería otra operación HTTP. No hay evidencia de que el backend actual exponga ese contrato para las herramientas MCP sin modificar Supabase. No es una solución admisible. [20](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)

### 4.4 Un único POST HTTP

Si “una sola operación HTTP” significa que **todo el flujo** de emisión y consumo debe caber en un único POST, no hay solución sin estado demostrada: la primera solicitud y la repetición son bytes idénticos y no existe estado que las distinga.

Si se lee de forma más favorable como “una sola operación HTTP de consumo en la ronda confirmada”, una alternativa externa como Firebase Realtime Database podría hacer un `PUT` o `DELETE` condicional con `If-Match`, pero el alta previa del registro y el ETag todavía son necesarios. Además, la mutación de Supabase es otra operación. Por tanto, incluso esa lectura no elimina el almacén externo ni las restricciones de cambios/despliegue.

### 4.5 Opciones locales no suficientes

`Map`, `globalThis`, memoria de módulo, `/tmp`, sticky routing, Fluid compute o una supuesta única instancia no garantizan consumo distribuido. Vercel puede reutilizar, escalar y archivar instancias; `/tmp` es local a la instancia. Fluid compute reduce cold starts, pero no convierte dos rondas en una única instancia garantizada. [1](https://vercel.com/docs/functions) [2](https://vercel.com/docs/functions/runtimes)

## 5. Almacenes externos evaluados

### 5.1 Comparación general

| Opción | Primitivo atómico documentado | Gratuito/condiciones documentadas | Compatibilidad con el Vercel actual | Resultado bajo las restricciones |
|---|---|---|---|---|
| Firebase Realtime Database REST | Solicitudes condicionales: ETag + `If-Match` en `PUT`/`DELETE`; una gana y las demás fallan sin escribir. [14](https://firebase.google.com/docs/database/rest/save-data) | Spark: sin información de pago para empezar; 1 GB, 10 GB/mes de descargas y 100 conexiones simultáneas; aproximadamente 1000 escrituras/s para escrituras pequeñas. [13](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) [15](https://firebase.google.com/docs/database/usage/billing) [16](https://firebase.google.com/docs/database/faq-and-troubleshooting) | Posible con `fetch` HTTPS, pero requiere proyecto, credenciales, Security Rules, código y configuración. | **No admisible ahora**: almacén externo nuevo y cambios/despliegue; sin prueba cross-isolate. |
| Cloudflare Durable Objects SQLite | Almacenamiento transaccional y serializabilidad estricta por objeto; una instancia actual por ID. [11](https://developers.cloudflare.com/workers/platform/storage-options/) | Workers Free: DO SQLite; 100.000 solicitudes/día, 5M lecturas de filas/día, 100.000 escrituras de filas/día y 5 GB; los límites diarios se reinician a 00:00 UTC. [10](https://developers.cloudflare.com/durable-objects/platform/pricing/) | Requiere Worker, vínculo y despliegue Cloudflare; no es el runtime Vercel actual. | **No admisible ahora** y requiere cambio de plataforma. |
| Upstash Redis | `EVAL`/Lua como paso atómico y REST API. [5](https://upstash.com/docs/redis/commands/scripting/eval) [9](https://upstash.com/docs/redis/features/restapi) | Free: US$0, 1 base, 250 MB, 500K comandos/mes y 10 GB/mes; sin tarjeta. [4](https://upstash.com/docs/redis/overall/billing) | Integración Marketplace/credenciales y despliegue para recibir variables; Vercel KV ya no está disponible para proyectos nuevos. [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing) | **No admisible ahora**; además requiere resolver consistencia/conmutación por error. |
| Cloud Firestore | Transacciones atómicas; pueden reintentarse si hay edición concurrente. [18](https://firebase.google.com/docs/firestore/manage-data/transactions) | Spark/cuota gratuita: 1 GiB, 50.000 lecturas/día, 20.000 escrituras/día, 20.000 borrados/día y 10 GiB/mes; una sola base gratuita por proyecto. Los borrados TTL no incluyen cuota gratuita. [17](https://firebase.google.com/docs/firestore/pricing) | Requiere proyecto, credenciales/servicio y SDK o REST con autenticación; almacén nuevo. | **No admisible ahora**; más complejo de integrar que RTDB REST. |
| Supabase/Neon existentes | RPCs y efectos idempotentes específicos. | Sin costo adicional publicado en esta evaluación; no se consultó facturación remota. | Ya están en el backend, pero no hay interfaz genérica disponible para MCP sin cambios. | **No admisible sin modificar backend**, explícitamente prohibido. |
| HMAC/MRTR/sin estado | Integridad y expiración, no consumo único. | US$0, pero inseguro para el requisito. | Funciona localmente, no distribuido. | **Rechazada**. |
| Vercel KV | Ya no disponible para proyectos nuevos; los almacenes existentes migraron a Upstash Redis. [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing) | No aplica como opción nueva. | No se puede crear como Vercel KV nuevo. | **Rechazada**. |
| Deno Deploy/KV | Plan Free publicado, pero el changelog dice límites Free restringidos hasta vincular tarjeta; Deploy tiene cierre anunciado. [21](https://deno.com/deploy/pricing) [22](https://docs.deno.com/deploy/changelog/) [23](https://deno.com/blog/cloudflare) | No es una base robusta para US$0 sin tarjeta. | Requiere otra plataforma y despliegue. | **Rechazada por condiciones y ciclo de vida**. |

Las cifras son las publicadas por los proveedores consultados el 2026-12-18, no una cotización ni una verificación de activación en una cuenta real. No se creó ninguna cuenta ni base.

### 5.2 Firebase Realtime Database: mejor opción condicionada para Vercel

**Por qué es la opción más directa:** la API REST permite leer un ETag y después hacer un `PUT` o `DELETE` con `If-Match`. Si el valor cambió, la solicitud falla con `412 Precondition Failed` y no escribe. Eso ofrece una comparación e intercambio atómico por HTTP para un registro por nonce, sin depender de un `Map` de Vercel. [14](https://firebase.google.com/docs/database/rest/save-data)

**Flujo conceptual —no implementado—:**

1. En `begin`, se crearía un registro pendiente con nonce, etiqueta de principal, herramienta, hash canónico de argumentos y expiración; se obtendría su ETag.
2. El `requestState` firmado llevaría nonce, ETag, TTL y vinculaciones, sin secretos en el cuerpo del mensaje.
3. En la ronda confirmada, una operación condicional cambiaría el estado a consumido (o haría un borrado si se demuestra que invalida el ETag). Sólo la primera solicitud con el ETag esperado tendría éxito; un replay concurrente recibiría 412 y no ejecutaría el callback.
4. La mutación de negocio sólo se ejecutaría después del consumo atómico, con idempotencia y reconciliación para la ventana de fallo entre consumo y mutación.

La operación de consumo puede ser una sola llamada condicional si el ETag se propaga desde el alta previa. **El flujo completo no es un único POST**: requiere alta previa, consumo y mutación de backend. Esta distinción debe quedar explícita si se evalúa la restricción de una operación HTTP.

**Costos y límites:** Spark se documenta sin información de pago para comenzar y con cuota gratuita para productos de uso pagado; Realtime Database incluye 1 GB de almacenamiento y 10 GB/mes de descargas. Hay 100 conexiones simultáneas en Spark y un límite aproximado de 1000 escrituras/s por instancia para escrituras pequeñas. El tráfico incluye overhead de protocolo/TLS y las operaciones denegadas también pueden generar tráfico facturable en Blaze. Al superar cuota en Spark, el producto puede quedar deshabilitado hasta el ciclo siguiente; Blaze requiere cuenta de facturación. [13](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans) [15](https://firebase.google.com/docs/database/usage/billing) [16](https://firebase.google.com/docs/database/faq-and-troubleshooting)

**Condiciones no resueltas:** es almacenamiento paralelo nuevo; requiere proyecto Firebase, credenciales (normalmente cuenta de servicio), reglas en modo bloqueado y con permisos mínimos, variables de entorno, código y despliegue. No se verificó activación sin tarjeta en una cuenta real, consistencia en conmutación por error, limpieza/TTL ni comportamiento ante respuesta perdida.

### 5.3 Upstash Redis: posible, pero no preferido para esta garantía

Upstash ofrece REST y `EVAL`, cuyo script se ejecuta como un paso atómico. El plan Free se documenta con US$0, una base, 250 MB, 500.000 comandos/mes y 10 GB/mes, sin tarjeta. `EVAL`, `EVALSHA`, `EVAL_RO` y `EVALSHA_RO` se facturan como un comando más uno por cada `redis.call`/`pcall`; una transacción de N comandos se cobra como N+2. Agregar el primer medio de pago mueve los recursos Free de la cuenta al plan pagado. [4](https://upstash.com/docs/redis/overall/billing) [5](https://upstash.com/docs/redis/commands/scripting/eval) [9](https://upstash.com/docs/redis/features/restapi)

La documentación actual declara **consistencia eventual**, con escrituras primero en el primario y lecturas desde cualquier réplica; el modo de consistencia fuerte fue descontinuado. El token Read-Your-Writes ayuda a lecturas causales, pero no equivale a una garantía de uso único entre clientes o conmutación por error. Para un token de seguridad no se puede dar por resuelto ese riesgo sin prueba de concurrencia y conmutación por error. [6](https://upstash.com/docs/redis/features/consistency) [7](https://upstash.com/docs/redis/features/replication) [8](https://upstash.com/docs/redis/howto/readyourwrites)

Vercel KV ya no está disponible para proyectos nuevos; la integración Redis se hace mediante Marketplace/Upstash y un nuevo despliegue para obtener variables. Esto choca con las restricciones actuales. [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing)

### 5.4 Cloudflare Durable Objects: alternativa de consistencia, con otro despliegue

Cloudflare documenta almacenamiento privado, transaccional y **serializabilidad estricta** para Durable Objects; cada ID tiene una instancia actual y sólo esa instancia accede a su almacenamiento. El backend SQLite está disponible en Workers Free. Los límites publicados son 100.000 solicitudes/día, 5M lecturas de filas/día, 100.000 escrituras de filas/día, 5 GB y 13.000 GB-s/día de compute; los límites diarios se reinician a 00:00 UTC. El plan Workers Paid tiene un mínimo de US$5/mes y el backend KV requiere plan pagado. [10](https://developers.cloudflare.com/durable-objects/platform/pricing/) [11](https://developers.cloudflare.com/workers/platform/storage-options/) [12](https://developers.cloudflare.com/workers/platform/pricing/)

La página de Workers comercializa “Start building for free — no credit card required”, pero no se hizo una activación real de Durable Objects sin tarjeta. Una implementación requeriría un Worker nuevo, vínculo, migraciones de DO y despliegue; no es compatible con “no cambiar Vercel/no despliegue”. [24](https://www.cloudflare.com/products/workers/)

### 5.5 Cloud Firestore: atómico, pero con más fricción

Firestore ofrece transacciones atómicas y reintentos ante edición concurrente. La cuota gratuita de la edición Standard es 1 GiB, 50.000 lecturas/día, 20.000 escrituras/día, 20.000 borrados/día y 10 GiB/mes; sólo una base por proyecto recibe esa cuota. Los borrados TTL, PITR, copias de seguridad, restauración y clonación no incluyen uso gratuito. [17](https://firebase.google.com/docs/firestore/pricing) [18](https://firebase.google.com/docs/firestore/manage-data/transactions)

Para Vercel harían falta credenciales y una integración de SDK/REST con autenticación, además de un almacén nuevo. Es técnicamente evaluable, pero menos directo que la comparación e intercambio atómicos REST de Realtime Database y con restricciones adicionales de limpieza/TTL.

## 6. Riesgos que ninguna alternativa externa elimina por sí sola

1. **Condición de carrera de replay:** un `GET` seguido de un `DELETE`/`PUT` no atómico permite que dos isolates ganen. El primitivo debe ser comparación e intercambio atómicos, transacción o serializable, no dos llamadas independientes.
2. **Fallo entre consumo y mutación:** consumir el token antes del callback evita doble ejecución, pero puede perder la operación si el proceso muere después del consumo. Consumir después del callback permite replay. Se necesita una máquina de estados persistente y reconciliación, no sólo un borrado.
3. **Respuesta perdida:** si el consumo tuvo éxito pero el cliente no recibe la respuesta, un reintento puede parecer replay. Debe rechazarse ante error y existir recuperación/idempotencia; no se debe reejecutar ciegamente.
4. **Consistencia/conmutación por error:** la atomicidad local de un nodo no demuestra seguridad bajo conmutación por error o réplicas asincrónicas. Upstash lo deja explícito; Durable Objects y Firebase requieren prueba del comportamiento real del despliegue elegido.
5. **TTL y limpieza:** Firebase Realtime Database no resuelve por sí sola la retención de registros de consumo; Firestore no incluye borrados TTL en la cuota gratuita. Un borrado incorrecto puede permitir replay o acumular datos.
6. **Cuota y disponibilidad:** los planes gratuitos tienen límites duros/diarios/mensuales. Superarlos puede rechazar operaciones o deshabilitar el producto; no se debe asumir una actualización de plan automática ni facturación cero más allá de la cuota.
7. **Credenciales:** las claves de servicio deben quedar fuera de Git y con permisos mínimos. `service_role` no debe introducirse en MCP para reutilizar un RPC existente sin una autorización y diseño explícitos.
8. **Evidencia insuficiente:** mocks, PGlite histórico y managers locales no demuestran cold starts, routing real, concurrencia distribuida o conmutación por error.

## 7. Requisitos para reconsiderar `VIABLE`

No son instrucciones de implementación; son las condiciones que harían falta para una nueva autorización:

1. **Autorización de alcance:** permitir explícitamente un único almacén externo TEST/preview y las credenciales correspondientes, o autorización equivalente para modificar backend. La opción actual no cumple esa excepción.
2. **Cambios autorizados:** código funcional, variables de entorno, configuración Vercel y despliegue sólo si se aprueban por separado; nunca producción sin una autorización específica.
3. **Primitivo atómico:** comparación e intercambio atómicos, transacción o Durable Object con una sola operación de consumo; no `GET` + escritura sin atomicidad.
4. **Confirmación sin debilitamiento:** conservar HMAC con clave compartida de al menos 256 bits, TTL máximo de 300 s, vinculación a principal, herramienta y argumentos canónicos, y rechazo ante error de replay, principal distinto, argumentos modificados y estado expirado.
5. **Idempotencia de negocio:** una clave de operación persistente o RPC existente que realmente la admita, con reconciliación para fallo/timeout. No asumir que los RPC de dominio actuales son genéricos.
6. **Operaciones y costo:** limpieza/TTL, reglas de seguridad, rotación de credenciales, monitoreo de cuota y una política explícita de no actualización de plan/no medio de pago.
7. **Prueba real:** dos isolates Vercel reales, al menos un cold start, replay concurrente desde ambos, timeout después del consumo, fallo del backend, expiración y, si aplica, conmutación por error. Mocks no sustituyen esa evidencia.
8. **Definición de “una operación HTTP”:** si se exige que todo el flujo sea un único POST, hace falta un RPC/backend atómico existente o una excepción de backend; los almacenes externos con alta previa no cumplen esa lectura estricta.

Hasta que se cumplan esas condiciones y exista evidencia real, no hay base para cambiar el veredicto.

## 8. Estado de acciones y veredicto final

- Entrega B ya estaba cerrada con **BLOCKED**; no se repitió.
- En Entrega C se inspeccionaron código, migraciones locales, SDK y documentación oficial; no se ejecutaron pruebas nuevas, integraciones live, despliegue, SQL remoto ni escrituras.
- No se crearon tablas, migraciones, RLS, triggers ni datos; no se modificaron Supabase, Neon, herramientas, matching, pagos, producción o configuración de Vercel.
- No se hizo commit, push, merge, PR ni deploy; `main` no fue modificado.

**Veredicto final de Entrega C: BLOCKED.**

La mejor ruta condicionada, si en el futuro se autoriza un almacén externo TEST/preview, es Firebase Realtime Database con solicitudes REST condicionales ETag/`If-Match`, seguida de una prueba cross-isolate completa. Cloudflare Durable Objects es la alternativa con consistencia más explícita, pero requiere otro despliegue. Upstash Redis queda como opción posible con Lua/REST, condicionada por consistencia eventual, facturación y cambios de integración. Ninguna de estas rutas es admisible ni demostrada bajo las restricciones actuales.

## 9. Fuentes oficiales consultadas

Todas las fuentes siguientes fueron leídas como documentación pública el 2026-12-18; no equivalen a pruebas live ni a activación de cuentas.

1. Vercel Functions: [1](https://vercel.com/docs/functions)
2. Vercel runtimes y `/tmp`: [2](https://vercel.com/docs/functions/runtimes)
3. Redis on Vercel / retiro de Vercel KV: [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing)
4. Upstash pricing & billing: [4](https://upstash.com/docs/redis/overall/billing)
5. Upstash EVAL: [5](https://upstash.com/docs/redis/commands/scripting/eval)
6. Upstash consistency: [6](https://upstash.com/docs/redis/features/consistency)
7. Upstash replication: [7](https://upstash.com/docs/redis/features/replication)
8. Upstash Read Your Writes: [8](https://upstash.com/docs/redis/howto/readyourwrites)
9. Upstash REST API: [9](https://upstash.com/docs/redis/features/restapi)
10. Cloudflare Durable Objects pricing: [10](https://developers.cloudflare.com/durable-objects/platform/pricing/)
11. Cloudflare storage options: [11](https://developers.cloudflare.com/workers/platform/storage-options/)
12. Cloudflare Workers pricing: [12](https://developers.cloudflare.com/workers/platform/pricing/)
13. Firebase pricing plans: [13](https://firebase.google.com/docs/projects/billing/firebase-pricing-plans)
14. Firebase Realtime Database conditional REST requests: [14](https://firebase.google.com/docs/database/rest/save-data)
15. Firebase Realtime Database billing: [15](https://firebase.google.com/docs/database/usage/billing)
16. Firebase Realtime Database FAQ/limits: [16](https://firebase.google.com/docs/database/faq-and-troubleshooting)
17. Firestore pricing: [17](https://firebase.google.com/docs/firestore/pricing)
18. Firestore transactions: [18](https://firebase.google.com/docs/firestore/manage-data/transactions)
19. MCP Streamable HTTP 2026-07-28: [19](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
20. Supabase OAuth flows: [20](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)
21. Deno Deploy pricing: [21](https://deno.com/deploy/pricing)
22. Deno Deploy changelog: [22](https://docs.deno.com/deploy/changelog/)
23. Deno joining Cloudflare / Deploy shutdown: [23](https://deno.com/blog/cloudflare)
24. Cloudflare Workers product/page: [24](https://www.cloudflare.com/products/workers/)
