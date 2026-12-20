# ENTREGA D — Decisión sobre Firebase Realtime Database como almacén MCP

**Fecha:** 2026-12-18  
**Rama:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD inspeccionado:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Presupuesto:** **US$0, sin tarjeta**  
**Veredicto:** **BLOCKED**

## 1. Resumen ejecutivo

Firebase Realtime Database (RTDB) es un candidato plausible para compartir el estado de confirmación entre Functions de Vercel. La documentación oficial verifica dos primitivos importantes:

1. Spark no exige información de pago para comenzar y Realtime Database tiene una cuota sin costo en Spark, dentro de sus límites.
2. Las solicitudes condicionales REST con `ETag` y `If-Match` son el equivalente REST a una transacción: si dos escrituras compiten con el mismo ETag, una puede escribir y la otra recibe `412 Precondition Failed` sin escribir.

Eso **no equivale a aprobar la solución completa de UGO**. La confirmación actual usa una clave HMAC aleatoria por gestor y un `Map` local; Firebase no distribuye esa clave ni convierte el consumo síncrono actual en una operación asíncrona. Además, el consumo atómico de un registro no es una transacción atómica con la mutación de negocio en Supabase/Neon.

La entrega no permitió crear un proyecto Firebase, una base, credenciales, reglas ni una integración de prueba. Por tanto, no se verificó la activación real de Spark sin tarjeta, la protección efectiva de las credenciales, el comportamiento entre isolates reales de Vercel ni la recuperación ante tiempos de espera y reintentos.

**Resultado: `BLOCKED`.** No se emite `APPROVED_FOR_TEST_IMPLEMENTATION` porque el criterio exige que todas las condiciones técnicas y económicas estén verificadas documentalmente, y varias condiciones fundamentales siguen sin evidencia suficiente. Firebase queda como una alternativa condicionada para una futura evaluación TEST autorizada, no como una solución aprobada ahora.

No se implementó nada. No se creó ni se accedió a un proyecto Firebase, una base de datos o una cuenta; no se generó ni solicitó ninguna credencial; no se modificó código, Supabase, Neon, producción ni Vercel, y no se realizaron operaciones de escritura en Git; no se ejecutó ninguna prueba en vivo.

## 2. Referencias, alcance y criterio de evidencia

Se tomaron como referencia:

- `docs/ENTREGA_B_CONFIRMATION_BLOCKED_FINAL.md`: la confirmación actual es local al gestor y las pruebas 3/3 son simulaciones con gestores en Node, no isolates reales de Vercel.
- `docs/ENTREGA_C_UNBLOCK_ARCHITECTURE.md`: Firebase RTDB REST con `ETag`/`If-Match` era la mejor alternativa condicionada, pero requería una excepción para crear un almacén externo TEST/vista previa, credenciales, reglas, cambios y despliegue.
- Inspección local de `mcp/ugo-actions/src/confirmation.js`, `http.js`, `server.js`, `vercel.js`, `api/test.ts` y `vercel.json`, sin modificarlos.

Se consultaron únicamente páginas públicas de documentación de Firebase y Vercel. No se consultó una cuenta real, consola, proyecto, base, servicio Supabase, Neon o producción. Las cifras son las publicadas en las páginas consultadas el 2026-12-18; pueden cambiar y no constituyen una cotización ni una activación real.

**Criterio aplicado:** `APPROVED_FOR_TEST_IMPLEMENTATION` requiere que las condiciones técnicas y económicas estén verificadas documentalmente. La descripción de un primitivo no basta para afirmar que la integración completa de UGO está verificada. Cuando falta configuración real, una garantía de extremo a extremo o evidencia de concurrencia y tiempos de espera, el resultado es `BLOCKED`.

## 3. Requisitos reales para crear y utilizar Spark

La documentación describe el siguiente conjunto de requisitos y decisiones:

| Requisito | Evidencia documental | Estado en esta entrega |
|---|---|---|
| Cuenta Google y acceso a Firebase Console | La guía de REST indica registrarse gratuitamente en Firebase Console; la guía de proyectos describe la creación de un proyecto Firebase y su proyecto Google Cloud subyacente. [3][4] | Documentado; no se creó ni accedió a una cuenta. |
| Proyecto Firebase con nombre, ID y configuración | Un proyecto Firebase es también un proyecto Google Cloud. Al registrar una app se obtiene configuración con proyecto, clave de API y, según el producto, `databaseURL`. [4] | Documentado; no se registró ninguna app. |
| Aceptación de términos y aprovisionamiento | La guía de Admin SDK describe iniciar sesión, crear el proyecto, revisar términos y crear los recursos iniciales. [11] | Documentado; no se aceptaron términos ni se aprovisionó nada. |
| Base RTDB con ubicación y modo de reglas | La guía de REST pide elegir ubicación y entre modo de pruebas y modo bloqueado; habilitar RTDB también habilita su API en Cloud API Manager. [3] | Documentado; no se creó la base. |
| Credenciales de servidor para una integración no Google | Admin SDK requiere un proyecto y una cuenta de servicio; en un entorno no Google describe una clave JSON de cuenta de servicio. [11] | No generadas ni solicitadas, por restricción expresa. |
| Configuración de Vercel | Las variables de entorno permiten guardar valores sensibles fuera del código, pero cambiarlas exige un nuevo despliegue para aplicarlas. [15][16] | No configuradas ni desplegadas. |

Spark tiene además una cuota de creación de proyectos por cuenta Google, publicada como un número pequeño, normalmente alrededor de 5–10. Esto no es una garantía de que una cuenta determinada tenga disponibilidad; es solamente un límite general documentado. [4]

### ¿Es posible operar sin tarjeta?

**Documentalmente sí, dentro del plan Spark y de sus cuotas.** La página de planes de Firebase presenta Spark como “No payment information needed to get started or to use only the no-cost Firebase products”. Realtime Database figura entre los productos con cuota sin costo, y la página específica de facturación de RTDB indica que, en Spark, no se factura por su uso y se incluyen 1 GB de almacenamiento y 10 GB/mes de descargas. [1][2]

Esto no significa que toda cuenta o toda carga quede automáticamente en US$0:

- Blaze requiere vincular una cuenta de facturación de Google Cloud, que requiere un método de pago. [1]
- Vincular una cuenta de facturación o usar ciertos servicios de Google Cloud puede actualizar automáticamente el proyecto a Blaze. [1]
- Al superar una cuota de Spark, el producto correspondiente puede quedar deshabilitado para el resto del mes; no se debe asumir que el sistema pasa automáticamente a facturación. [1][6]
- No se verificó la activación en una cuenta real porque estaba prohibido crear proyectos. La conclusión económica es documental y condicionada a permanecer en Spark, sin vincular facturación ni usar servicios pagados, y dentro de las cuotas.

## 4. Límites gratuitos aplicables al caso

| Límite publicado | Valor y alcance | Implicación para confirmaciones MCP |
|---|---|---|
| Almacenamiento | **1 GB** en Spark. [2] | Puede bastar para registros pequeños de TEST si se limita el volumen y se limpian; no garantiza una carga indefinida. |
| Descargas | **10 GB/mes** en Spark. [2] | Incluye datos y gastos generales de protocolo y cifrado. Lecturas y escrituras pueden generar tráfico de conexión; no basta contar solamente el JSON. [2][17] |
| Conexiones simultáneas | **100** en Spark y no ampliable en ese plan. [5][6] | La métrica de conexiones del panel no incluye solicitudes REST, pero las solicitudes REST siguen teniendo costo de red y límites de servicio. [2] |
| Tasa de escrituras | Aproximadamente **1.000 escrituras/s** por instancia para escrituras pequeñas; la página de límites señala que puede haber limitación de tasa. [5][6] | Un TEST de baja concurrencia puede permanecer por debajo; no se midió la carga de UGO. |
| Otras limitaciones generales | La documentación publica, entre otras, aproximadamente 100.000 respuestas/s, 64 MB/min de bytes escritos y tamaños máximos de solicitud y respuesta. [5] | No se espera alcanzarlos con registros pequeños, pero no deben ignorarse si se escala. |
| Cuota mensual | Si se supera una cuota de Spark, el producto puede quedar apagado hasta el siguiente ciclo o una actualización de plan. [1][6] | Un fallo de cuota puede dejar la confirmación indisponible; se requieren denegación segura y monitoreo. |
| Disponibilidad y escalado | RTDB es regional, con disponibilidad zonal dentro de la región; la comparación pública indica 99,95 % de disponibilidad típica y que el escalado requiere fragmentación. [12] | No se debe presuponer alta disponibilidad multi-región ni capacidad ilimitada con una sola instancia gratuita. |
| Instancias adicionales y copias de seguridad | La documentación de ubicaciones y fragmentación reserva las instancias adicionales a Blaze; las copias de seguridad automáticas también son una función de Blaze. [13][18] | No hay una estrategia gratuita de fragmentación o copias automáticas que debiera darse por resuelta. |

La página de facturación de RTDB no publica una cuota separada de lecturas o escrituras para Spark en el texto consultado. Esto **no** significa operaciones ilimitadas: almacenamiento, descargas, límites de tasa, conexiones y cierre por cuota siguen aplicándose. Para un TEST acotado, los registros pueden ser pequeños y el número de solicitudes limitado; para afirmar US$0 de forma definitiva para cualquier carga de UGO harían falta mediciones y una política de cuota.

## 5. Protección de credenciales y reglas de acceso

### 5.1 Qué es público y qué es sensible

La documentación de proyectos considera pública la configuración de la app Firebase, que incluye la clave de API, el ID de proyecto, el ID de aplicación y la URL de la base. Esa configuración no debe confundirse con una credencial de administrador. [4]

En cambio, una clave privada JSON de cuenta de servicio es una credencial de servidor. La guía de Admin SDK describe su generación y almacenamiento seguro; la guía REST de autenticación describe tokens OAuth2 obtenidos de una cuenta de servicio con los permisos `userinfo.email` y `firebase.database`. [8][11]

Recomendaciones aplicables, sin generar credenciales en esta entrega:

- No incluir la clave privada, el secreto heredado de la base, un token de servicio ni el secreto HMAC en Git, código del navegador, `requestState`, respuestas MCP o registros del sistema.
- Preferir `Authorization: Bearer <token>` para OAuth2 en lugar de tokens en la cadena de consulta; evitar credenciales heredadas de larga duración. [8]
- Usar variables de entorno sensibles de Vercel para la futura integración. Vercel documenta cifrado en reposo y valores privados de solo escritura después de guardarlos, pero exige un nuevo despliegue para aplicar cambios. [15][16]
- Rotar y revocar credenciales ante un compromiso y limitar los permisos de la cuenta de servicio. No reutilizar credenciales de Supabase o Neon para Firebase.

### 5.2 Reglas de RTDB

Las reglas de seguridad de RTDB controlan `.read`, `.write`, `.validate` e `.indexOn`; por defecto no permiten acceso. Las reglas `.read` y `.write` heredan desde el nodo padre y `.validate` no hereda. El modo bloqueado deniega lecturas y escrituras de clientes móvil/web, pero los servidores autenticados todavía pueden acceder. El modo de pruebas permite lectura y escritura abiertas y no es aceptable para este almacén. [3][9][10]

Existe una distinción fundamental para UGO:

- Una solicitud de usuario con un token de ID de Firebase puede quedar sujeta a las reglas de RTDB. [8][10]
- Un servidor con OAuth2 de cuenta de servicio puede acceder con privilegios completos y omitir las reglas de RTDB; Admin SDK también describe privilegios de administrador. [8][11]

Por tanto, **las reglas no sustituyen la protección de la credencial de servidor**. La futura configuración necesita acceso solo desde el servidor, IAM de mínimo privilegio, validación en el servidor y ausencia de acceso directo del cliente a la base. No se verificó esa configuración porque no se permitió crear reglas ni credenciales.

## 6. Operación atómica con ETag e If-Match

La guía oficial de guardado de datos describe este flujo: [7]

1. Hacer un `GET` con `X-Firebase-ETag: true` para obtener el ETag del valor actual.
2. Enviar un `PUT` o `DELETE` con `If-Match: <ETAG>`.
3. Si el valor no cambió, la solicitud puede escribir; si otro cliente cambió el valor, la solicitud falla sin escribir y devuelve `412 Precondition Failed` con el nuevo valor y ETag.
4. Solo se admite un ETag por solicitud. RTDB no reintenta automáticamente una solicitud condicional fallida.

Ejemplo conceptual, con placeholders y sin credenciales reales:

```text
GET <DATABASE_URL>/ugo-confirmations/NONCE.json
X-Firebase-ETag: true
Authorization: Bearer <TOKEN_DE_SERVIDOR>

PUT <DATABASE_URL>/ugo-confirmations/NONCE.json
If-Match: <ETAG_RECIBIDO>
Authorization: Bearer <TOKEN_DE_SERVIDOR>
Content-Type: application/json

{"status":"consumed","consumedAt":...}
```

La documentación indica que RTDB devuelve ETag con las solicitudes que incluyen `X-Firebase-ETag`; no debe darse por sentado que todas las respuestas de escritura entregarán un ETag nuevo sin esa verificación. No se debe asumir que el alta o el consumo siempre devolverán el valor necesario sin comprobar ese comportamiento.

### Registro y transición requeridos

Un diseño seguro conceptual tendría un registro por nonce con:

- `status`: `pending`, `claimed` o `consumed`, y estados de reconciliación si se necesitan;
- etiqueta de principal, herramienta y hash o etiqueta canónica de los argumentos;
- expiración y marcas de tiempo del servidor;
- un identificador de operación para idempotencia y reconciliación.

El consumo debe ser una transición condicional sobre la misma ruta, no un `GET` seguido de un `PUT` sin condición. `DELETE` condicional también está documentado, pero un borrado inmediato exige verificar qué sucede cuando la ruta ya no existe y cómo se evita un replay después de recrear el nonce. Una transición a `consumed` con un registro de consumo retenido es más clara para auditar el consumo.

**El consumo atómico es local al registro o subárbol de RTDB.** No incluye la posterior mutación de Supabase/Neon. Además, el flujo completo requiere alta previa, obtención y validación del estado, consumo condicional y mutación de negocio; no es un único POST HTTP.

## 7. Prevención de replay y consumo único entre isolates

### Lo que el primitivo sí permite documentalmente

Si dos isolates leen el mismo registro y ambos envían una escritura condicional con el mismo ETag, RTDB permite que una escriba y que la otra reciba 412 sin escribir. Esto proporciona la base para impedir que dos solicitudes concurrentes consuman el mismo registro. [7]

### Condiciones que no están resueltas

1. **Clave HMAC compartida:** `createConfirmationManager` usa `randomBytes(32)` como secreto por defecto. Dos gestores generan claves distintas. Un estado emitido por un isolate no se verifica en otro aunque Firebase tenga el registro. La futura integración necesita una clave HMAC común de al menos 256 bits, protegida como secreto y disponible en todas las Functions. Firebase no la distribuye por sí solo.
2. **Consumo asíncrono:** el `consumeVerified` actual es síncrono y opera sobre `Map`. Una implementación Firebase que requiera leer o escribir por REST debe adaptar el flujo y esperar la operación antes de invocar el mutador.
3. **Misma ruta y misma condición:** todos los isolates deben usar el mismo registro y una escritura condicional. Un `PUT` sin `If-Match`, una ruta distinta o una recreación del nonce puede reintroducir la condición de carrera.
4. **TTL y borrado:** el TTL actual es 300 s, pero RTDB no resuelve por sí solo la expiración o limpieza de registros. Hay que validar la expiración en cada acceso y definir la retención de registros de consumo y la limpieza sin permitir replay.
5. **Evidencia real:** no se ejecutó una prueba con dos isolates Vercel reales, inicio en frío y replay concurrente. La documentación del primitivo no sustituye esa prueba.

En consecuencia, el consumo único entre isolates **no queda demostrado de extremo a extremo**. El primitivo es necesario, pero no suficiente.

## 8. Compatibilidad con Vercel Functions

Vercel documenta Functions con runtime Node.js, APIs de Node.js, `fetch` y variables de entorno para valores dinámicos o sensibles. Un almacén HTTPS externo como RTDB es compatible a nivel de transporte. [14][15][16]

Las limitaciones de Vercel siguen siendo relevantes:

- Las Functions se aíslan y pueden escalar, archivarse e iniciar en frío; `/tmp` pertenece a una sola instancia y no es un almacén compartido. [14]
- Fluid compute puede reutilizar una instancia para varias invocaciones, pero no garantiza que las dos rondas de una confirmación ocurran en la misma instancia. [14]
- Después de cambiar variables de entorno hay que crear un nuevo despliegue; el despliegue actual no contiene una integración Firebase verificada. [15][16]
- La guía de resolución de problemas de Vercel recomienda tiempos de espera de salida y reintentar solamente solicitudes que sean seguras de repetir; un restablecimiento de conexión puede ocurrir después de que el servicio ya procesó la solicitud. [16]

Por tanto, hay compatibilidad HTTP documentada, pero **no compatibilidad de la integración actual**: el código y la configuración no fueron modificados y no se desplegó nada.

## 9. Riesgos de concurrencia, tiempos de espera y reintentos

| Escenario | Comportamiento esperado del primitivo | Riesgo residual y tratamiento requerido |
|---|---|---|
| Dos isolates consumen con el mismo ETag | Una escritura puede ganar; la otra recibe 412 sin escribir. [7] | Válido solo si todos usan el mismo registro y condición. No basta con leer y luego escribir sin condición. |
| ETag obsoleto o 412 | La solicitud condicional no escribe. [7] | Denegación segura. No reintentar automáticamente con el nuevo ETag como si fuera la misma confirmación; podría cambiar el estado autorizado. |
| Tiempo de espera o respuesta perdida después del consumo | El cliente no sabe si el consumo se aplicó. Vercel advierte que un restablecimiento de conexión puede llegar después del procesamiento. [16] | Consultar o reconciliar el estado; no repetir la llamada de retorno ciegamente. Aplicar tiempos de espera de salida y registrar un ID de operación correlativo. |
| Fallo entre consumo y mutación | El token puede quedar consumido aunque la mutación no ocurra. | Se necesita una máquina de estados persistente (`claimed`, `mutating`, `completed` o recuperación) y reconciliación. Firebase solo no hace atómica la mutación de negocio. |
| Mutación aplicada pero respuesta perdida | Un reintento de confirmación debe ser rechazado como replay, pero el cliente necesita recuperar el resultado sin repetir la mutación. | Requiere idempotencia persistente en el servidor y respuesta reconciliada; no hay una garantía genérica demostrada para todas las herramientas. |
| Expiración y limpieza | El estado HMAC caduca, pero el registro RTDB no se borra automáticamente por el TTL. | Validar expiración en servidor, retener el consumo suficiente tiempo y limpiar con una política controlada. |
| Fallo de región, zona o cuota | RTDB es regional y zonal y Spark tiene límites duros; la comparación pública no ofrece la misma escalabilidad que Firestore. [5][6][12] | Probar recuperación ante fallos y disponibilidad y denegar de forma segura ante 503 o cuota. No contar con fragmentación o copias automáticas en Spark. |
| Compromiso de credencial | Una cuenta de servicio o Admin SDK puede omitir reglas. [8][11] | IAM mínimo, secreto fuera de Git, cliente y registros, rotación y revocación. |
| Parámetro `timeout` de una lectura REST | Es un tiempo de espera del lado servidor para una lectura; no resuelve la ambigüedad de una escritura. [19] | No sustituye un tiempo de espera de cliente ni la reconciliación de escrituras. |

El punto central es que RTDB puede impedir **consumos duplicados del token**, pero no demuestra por sí solo que **toda la operación de negocio se ejecute exactamente una vez**. Para una solución definitiva se necesita idempotencia y reconciliación en el servidor, que la Entrega C no encontró como interfaz genérica autorizada.

## 10. Separación entre confirmaciones y Supabase/Neon

Una separación del **almacén** es arquitectónicamente posible:

- Proyecto Firebase y base RTDB dedicada para confirmaciones, sin tablas ni datos de Supabase/Neon.
- La ruta y las credenciales de Firebase son independientes de los destinos y credenciales de Supabase/Neon.
- En RTDB solo nonce, etiquetas o hash de principal, herramienta y operación, expiración y estados de confirmación; sin tokens de usuario, cuentas de servicio de Supabase, datos de servicios, pagos o Neon.
- Variables de entorno Firebase independientes y reglas en modo bloqueado o solo desde el servidor.

No obstante, la mutación de negocio y la identidad actual todavía dependen de Supabase/Neon. Separar los almacenes no elimina esas llamadas ni hace atómica la operación entre Firebase y PostgreSQL. Si “separación completa” significa que el flujo ya no dependa de Supabase/Neon en absoluto, la arquitectura actual no lo cumple.

No se conectó ni modificó Supabase o Neon; la separación descrita es una propuesta de arquitectura, no una verificación remota.

## 11. Matriz de decisión

| Condición solicitada | Evidencia obtenida | Estado para el veredicto |
|---|---|---|
| Requisitos reales de Spark | Cuenta, proyecto, términos, ubicación, reglas y API documentados. [1][3][4][11] | **Documentado; no aprovisionado.** |
| Operación sin tarjeta | Spark no pide información de pago para comenzar; RTDB tiene cuota sin costo en Spark. [1][2] | **Documentado para Spark dentro de cuotas; no verificado en cuenta real.** |
| Límites gratuitos | 1 GB, 10 GB/mes, 100 conexiones, límites de tasa y cierre por cuota documentados. [2][5][6] | **Documentado; carga de UGO no medida.** |
| Credenciales y reglas | Reglas, modo bloqueado, OAuth2 y variables sensibles documentados. [8][9][10][11][15] | **Mecanismos conocidos; configuración segura de UGO no verificada.** |
| ETag e If-Match | Solicitud condicional atómica y 412 sin escritura documentados. [7] | **Primitivo documentado.** |
| Replay y consumo único entre isolates | El primitivo puede dar un ganador, pero faltan clave HMAC compartida, adaptación asíncrona y prueba real. | **No demostrado de extremo a extremo.** |
| Compatibilidad con Vercel | HTTPS, `fetch` y variables de entorno documentados; aislamiento, inicios en frío y nuevo despliegue documentados. [14][15][16] | **Compatible en principio; integración actual no verificada.** |
| Concurrencia, tiempos de espera y reintentos | 412, no reintento automático y advertencias de restablecimiento de conexión documentadas. [7][16][19] | **Riesgos identificables; reconciliación no garantizada.** |
| Separación de Supabase/Neon | Es posible separar el almacén Firebase, pero la mutación actual sigue dependiendo de esos servicios. | **Arquitectura propuesta; no implementada ni verificada.** |

### Bloqueos fundamentales

1. No hay una configuración Firebase real verificada: proyecto, base, reglas, cuenta de servicio y variables de entorno fueron expresamente prohibidas.
2. Firebase no resuelve por sí solo la clave HMAC compartida ni el consumo asíncrono del gestor actual.
3. No existe evidencia de replay concurrente, inicio en frío, tiempo de espera, respuesta perdida o recuperación ante fallos entre isolates reales de Vercel.
4. El consumo atómico de RTDB no garantiza que la mutación de Supabase/Neon se ejecute exactamente una vez sin idempotencia y reconciliación específicas.
5. El costo US$0 está documentado solo para una operación Spark acotada a cuotas; no se verificó el volumen real ni la disponibilidad indefinida.

## 12. Condiciones para reconsiderar el veredicto

No son instrucciones de implementación. Para reconsiderar `APPROVED_FOR_TEST_IMPLEMENTATION` harían falta, como mínimo:

1. Autorización explícita para un único proyecto y base Firebase **TEST/vista previa**, en Spark, sin vincular una cuenta de facturación de Google Cloud ni usar servicios pagados.
2. Autorización para generar y proteger credenciales de servidor con IAM de mínimo privilegio, reglas en modo bloqueado o solo desde el servidor, y variables sensibles de Vercel, sin exponerlas en Git, cliente, `requestState` o registros.
3. Autorización para los cambios de código y configuración y el despliegue de vista previa necesarios para compartir la clave HMAC y adaptar el gestor a operaciones asíncronas.
4. Prueba real autorizada con dos isolates Vercel, al menos un inicio en frío y replay concurrente: un ganador y todos los demás rechazados con 412 o error de denegación segura.
5. Pruebas de ETag obsoleto, ruta inexistente, DELETE condicional, tiempo de espera después del consumo, respuesta perdida, fallo entre consumo y mutación, expiración, limpieza, cuota y recuperación ante fallos aplicable.
6. Idempotencia persistente y reconciliación de la mutación de negocio, sin modificar Supabase/Neon/producción salvo autorización específica.
7. Evidencia de separación de proyecto, ruta, credenciales y datos entre Firebase, Supabase y Neon.
8. Monitoreo de almacenamiento, descargas, conexiones, límites de tasa y plan, con una política explícita de permanecer en Spark sin tarjeta y denegación segura ante cuota o indisponibilidad.

Hasta que esas condiciones y evidencias existan, no hay base para cambiar `BLOCKED`.

## 13. Fuentes oficiales consultadas

Todas las fuentes fueron leídas como documentación pública el 2026-12-18. No equivalen a activación de cuentas, pruebas en vivo ni verificación de un proyecto real.

1. Planes y precios de Firebase: https://firebase.google.com/docs/projects/billing/firebase-pricing-plans
2. Facturación de Realtime Database: https://firebase.google.com/docs/database/usage/billing
3. Instalación y configuración de la API REST: https://firebase.google.com/docs/database/rest/start
4. Concepto y límites de proyectos Firebase: https://firebase.google.com/docs/projects/learn-more
5. Límites de Realtime Database: https://firebase.google.com/docs/database/usage/limits
6. Preguntas frecuentes y resolución de problemas de RTDB: https://firebase.google.com/docs/database/faq-and-troubleshooting
7. Guardado de datos y solicitudes condicionales: https://firebase.google.com/docs/database/rest/save-data
8. Autenticación de solicitudes REST: https://firebase.google.com/docs/database/rest/auth
9. Reglas de seguridad de Realtime Database: https://firebase.google.com/docs/database/security
10. Condiciones en las reglas de Realtime Database: https://firebase.google.com/docs/database/security/rules-conditions
11. Configuración del Admin SDK en el servidor: https://firebase.google.com/docs/admin/setup
12. Comparación entre Firestore y Realtime Database: https://firebase.google.com/docs/database/rtdb-vs-firestore
13. Ubicaciones y fragmentación de bases: https://firebase.google.com/docs/database/locations y https://firebase.google.com/docs/database/usage/sharding
14. Entornos de ejecución de Vercel Functions: https://vercel.com/docs/functions/runtimes
15. Variables de entorno de Vercel: https://vercel.com/docs/environment-variables
16. Resolución de problemas de Vercel Functions: https://vercel.com/docs/functions/troubleshooting
17. Monitoreo del uso de la base: https://firebase.google.com/docs/database/usage/monitor-usage
18. Copias de seguridad automáticas: https://firebase.google.com/docs/database/backups
19. Lectura de datos y tiempo de espera REST: https://firebase.google.com/docs/database/rest/retrieve-data

## 14. Veredicto final

**BLOCKED.**

Firebase Realtime Database documenta una cuota Spark sin información de pago para comenzar y un primitivo condicional `ETag`/`If-Match` útil para consumir un registro una sola vez entre clientes. Es compatible en principio con Functions de Vercel mediante HTTPS. Pero la integración completa de UGO no está verificada: faltan configuración segura real, clave HMAC compartida, adaptación del consumo, pruebas entre isolates, reconciliación ante tiempos de espera y garantía de idempotencia de negocio. Además, la cuota gratuita tiene límites y cierre por uso, y RTDB tiene limitaciones de disponibilidad y escalado.

Por tanto, no se aprueba `APPROVED_FOR_TEST_IMPLEMENTATION` bajo el criterio solicitado. No se implementó nada y se espera autorización antes de cualquier excepción o acción posterior.
