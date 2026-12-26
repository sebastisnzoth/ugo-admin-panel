# ENTREGA E — Plan de implementación MCP distribuido con Firebase Realtime Database

**Fecha:** 2026-12-18  
**Rama:** `arena/55ad03ed-ugo-admin-panel`  
**HEAD inspeccionado:** `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
**Presupuesto:** **US$0, sin tarjeta y sin vincular facturación**  
**Estado de este documento:** **PLAN LOCAL — NO IMPLEMENTADO**  
**Estado de la implementación:** **BLOCKED — requiere autorización**  
**Veredicto heredado de la Entrega D:** **BLOCKED**  
**Pruebas de Entrega E:** **NO EJECUTADAS**

## 1. Resumen y alcance

Este documento prepara la solución de confirmación MCP distribuida usando **Firebase Realtime Database (RTDB) en el plan Spark como candidato**. El objetivo es dejar definido un diseño que, solamente después de una autorización expresa, pueda habilitar posteriormente el circuito real **Cliente–UGO–Proveedor** en un entorno TEST/preview.

El plan define:

- el contrato de almacenamiento y sus campos;
- la transición atómica `pending → consumed` con `ETag`/`If-Match`;
- una clave HMAC común y segura entre isolates;
- la protección contra replay, concurrencia y cambio de argumentos o identidad;
- la reconciliación ante timeouts, respuestas perdidas y fallos entre consumo y mutación;
- la expiración, retención y limpieza;
- las pruebas, los archivos afectados, el orden de trabajo y los criterios de aceptación.

**No se implementa nada con este documento.** No se crea un proyecto Firebase, una base, credenciales, reglas o recursos de cuenta; no se modifica código o configuración; no se modifica Supabase, Neon o producción; no se despliega; no se habilitan mutaciones reales; no se abre una auditoría nueva y no se ejecutan pruebas. La Entrega D permanece `BLOCKED` y este plan no la aprueba ni la cambia.

La inspección local se limitó a los reportes base y a los puntos de integración necesarios para redactar el plan. No constituye evidencia de funcionamiento distribuido.

## 2. Estado actual y lógica que debe preservarse

La inspección local muestra lo siguiente:

- `mcp/ugo-actions/src/confirmation.js` genera por defecto una clave aleatoria de 32 bytes y guarda los pendientes en un `Map` local. `begin` y `verify` son asíncronos, pero `consumeVerified` es síncrono y elimina el registro local.
- `mcp/ugo-actions/src/http.js` puede compartir un gestor dentro de un módulo/isolate cálido mediante `sharedHttpConfirmations`; eso no comparte estado entre isolates ni después de un inicio en frío.
- `mcp/ugo-actions/src/server.js` consume la confirmación antes de validar la respuesta de elicitación y antes de invocar el callback de negocio. Una respuesta rechazada o inválida también consume el token y no ejecuta el callback.
- `mcp/ugo-actions/src/vercel.js`, `api/test.ts` y `vercel.json` adaptan el manejador HTTP, pero no contienen un almacén distribuido de confirmaciones.

El diseño propuesto debe conservar, sin cambios de comportamiento funcional:

1. `canonicalJson`, `principalMaterial`, los tags HMAC existentes y el codec `createRequestStateCodec` como fuentes canónicas de vinculaciones y firmas.
2. El TTL máximo de **300 segundos**, sin renovación deslizante.
3. La vinculación a principal, herramienta y JSON canónico exacto de los argumentos.
4. Los schemas de entrada, la allowlist de herramientas, la validación de respuestas y los callbacks canónicos de UGO.
5. La autenticación de Supabase Auth y los grants OAuth como autoridad de identidad y permisos de la sesión HTTP.
6. La separación de responsabilidades: Firebase sólo almacena metadatos de confirmación; Supabase continúa como autoridad de identidad, servicios, matching, mensajes y permisos; Neon permanece intacta.

No se duplicarán tablas ni lógica de negocio. No se permitirá acceso directo de clientes a Firebase. El comportamiento local no distribuido podrá conservarse sólo para desarrollo y pruebas sintéticas; nunca será un fallback para mutaciones HTTP distribuidas.

## 3. Contrato de almacenamiento propuesto

### 3.1 Una ruta determinista por operación

Se propone un registro actual por combinación de principal, herramienta y argumentos exactos. Esto evita consultas por un índice y evita que un reintento de alta cree registros duplicados sin posibilidad de reconciliación.

Definiciones conceptuales, usando las funciones canónicas existentes:

```text
principalTag = HMAC_SHA256(secret, "principal\0" + principalMaterialCanónico)
operationTag = HMAC_SHA256(secret, "operation\0" + tool + "\0" + canonicalJson(input))
operationKey = HMAC_SHA256(secret, "operation-key\0" + principalTag + "\0" + tool + "\0" + operationTag)
mutationKey  = HMAC_SHA256(secret, "mutation\0" + operationKey + "\0" + nonce)
```

`principalTag` y `operationTag` son los campos ya presentes en el payload firmado como `principal` y `operation`. `operationKey` se deriva de esos tags y de la herramienta, por lo que no hace falta guardar los argumentos en claro. Todos los valores usados como segmentos de ruta serán `base64url`, sin `/`, `.`, `#`, `$`, `[` ni `]`.

La ruta propuesta es:

```text
/ugo-confirmations/v1/<operationKey>.json
```

Hay un solo registro actual por `operationKey`. El campo `nonce` identifica la generación actual; un `begin` explícito puede sustituir un pendiente válido y ese cambio invalida los estados con nonces anteriores.

### 3.2 Registro

```json
{
  "version": 1,
  "operationKey": "<HMAC base64url>",
  "nonce": "<UUID de la generación actual>",
  "principalTag": "<HMAC base64url>",
  "tool": "ugo_send_service_message",
  "operationTag": "<HMAC base64url>",
  "status": "pending",
  "createdAt": 0,
  "expiresAt": 0,
  "consumedAt": null,
  "mutation": {
    "key": "<HMAC base64url>",
    "state": "not_started",
    "updatedAt": null
  }
}
```

Reglas del contrato:

- `version`: entero `1`; cualquier otra versión se rechaza hasta definir una migración explícita.
- `operationKey`: debe coincidir con el segmento de la ruta y con el valor derivado del payload.
- `nonce`: UUID aleatorio generado por el servidor. No se reutilizará un nonce después de limpieza o replay.
- `principalTag`: HMAC del principal canónico; no se guardarán token, `clientId`, `userId` o `sessionId` en claro.
- `tool` y `operationTag`: herramienta y HMAC del JSON canónico exacto de los argumentos.
- `status`: sólo `pending` o `consumed`. El consumo no se realiza borrando el registro.
- `createdAt` y `expiresAt`: marcas epoch en milisegundos generadas por el emisor; `expiresAt = createdAt + ttlSeconds * 1000`, con `ttlSeconds <= 300`. Ninguna fecha de expiración será aceptada del cliente.
- `consumedAt`: nulo mientras `status = pending`; se completa cuando el consumo condicional tiene éxito.
- `mutation.key`: clave interna de correlación por generación. No implica por sí sola idempotencia en Supabase/Neon.
- `mutation.state`: `not_started`, `in_flight`, `succeeded`, `failed`, `unknown` o `not_requested`.
- `mutation.updatedAt`: marca de la última transición de mutación.

El registro será validado estrictamente al leerlo: tipos, campos permitidos, ruta, `operationKey`, `nonce`, etiquetas, estados y marcas de tiempo. Un registro malformado o con campos inesperados produce rechazo con fallo cerrado.

No se guardarán en Firebase argumentos completos, tokens de usuario, credenciales de Supabase/Neon, direcciones, pagos ni datos de servicios. El estado firmado tampoco será cifrado: contendrá sólo nonces y tags con clave, nunca secretos.

### 3.3 Payload firmado

Se conservará el payload actual del codec:

```json
{
  "version": 1,
  "nonce": "<UUID>",
  "tool": "<herramienta>",
  "operation": "<operationTag>",
  "principal": "<principalTag>"
}
```

El `operationKey` se deriva de `principal`, `tool` y `operation` en cada extremo. No se agregará el ETag al payload: el ETag cambia con cada escritura y debe obtenerse con una lectura fresca en el consumo. Si en una etapa posterior se necesita un campo nuevo, se versionará el contrato y se probará la compatibilidad del codec; no se alterará silenciosamente el schema.

### 3.4 Creación y nueva generación

El alta será condicional, sin un `PUT` incondicional:

1. Validar herramienta, principal y argumentos con la lógica canónica; calcular los tags y `operationKey`; generar un `nonce` nuevo.
2. Hacer `GET` de la ruta con `X-Firebase-ETag: true`.
3. Si la ruta no existe, Firebase documenta el ETag `null_etag`. Crear el registro con `PUT` completo y `If-Match: null_etag`. Si la ruta existe, la condición falla y no se sobrescribe.
4. Si existe un registro `pending`, validar que pertenece a la misma operación y sustituirlo condicionalmente con el ETag fresco y el nuevo `nonce`. El estado anterior queda inválido.
5. Si la ruta está `consumed`, no reemplazarla automáticamente. Una nueva operación con los mismos argumentos sólo podrá emitirse cuando exista una identidad de nueva operación o una reconciliación/idempotencia verificada del backend. Mientras tanto se rechaza con `confirmation_reconciliation_required`.
6. Sólo después de una escritura condicional exitosa se firma y devuelve el estado.

Dos `begin` simultáneos con la misma `operationKey` leen el mismo ETag; sólo uno puede ganar la condición. El perdedor recibe `412` y no devuelve un estado válido propio. No se repetirá automáticamente el `PUT` con el ETag nuevo: eso podría invalidar una generación que el otro isolate acaba de emitir.

Si la respuesta del alta se pierde, no se repetirá ciegamente. El intento deberá conservar el `nonce` generado para comparar la lectura con ese intento. Si existe un registro `pending` con los mismos tags y ese nonce, se puede volver a firmar un estado para la misma generación. Si el proceso se perdió y no conserva ese nonce, o el registro está `consumed` o el resultado es ambiguo, no se emitirá un estado nuevo ni se ejecutará mutación; se requerirá reconciliación.

La restricción de no reemitir automáticamente sobre un `consumed` es una puerta deliberada de seguridad. El `begin` local actual permite una nueva llamada después de consumir; el comportamiento distribuido debe validarse con UGO antes de implementarse. Los argumentos diferentes cambian `operationKey` y siguen el flujo normal.

## 4. Verificación y transición atómica `pending → consumed`

### 4.1 `verify`

`verify(state, principal)` será asíncrono y hará:

1. Verificar HMAC, versión y TTL con el codec actual.
2. Validar la forma del payload y derivar `operationKey`.
3. Leer el registro por esa ruta con `X-Firebase-ETag: true`.
4. Comprobar ruta, `operationKey`, `nonce`, herramienta, `operationTag`, `principalTag` y el principal actual recalculado.
5. Exigir `status = pending`, `mutation.state = not_started`, registro presente y `expiresAt` vigente.

Esta operación es de solo lectura y **no consume** el token. El ETag obtenido sirve para validar la instantánea; el consumo hará una segunda lectura fresca para no usar una condición obsoleta.

### 4.2 `consumeVerified`

`consumeVerified(payload, { tool, input, principal })` será asíncrono, recibirá únicamente un payload devuelto por el hook `verify` —no aceptará una cadena cruda ni un objeto sin esa verificación— y hará:

1. Recalcular `principalTag` con el principal actual y `operationTag` con la herramienta y los argumentos exactos recibidos; compararlos en tiempo constante con el payload.
2. Derivar `operationKey` y leer de nuevo el registro completo con ETag.
3. Repetir todas las validaciones de identidad, operación, nonce, estado, expiración y `mutation.state = not_started`.
4. Construir el registro completo con `status = consumed`, `consumedAt` actual y `mutation.state` todavía `not_started`.
5. Enviar un `PUT` completo con `If-Match` igual al ETag leído. Usar `PUT`, no `PATCH`, para que la condición cubra el registro completo.
6. Considerar éxito sólo ante una respuesta exitosa del `PUT` condicional. Un `412`, un timeout, un error de red o una respuesta ambigua impide invocar el callback.

```text
GET <DATABASE_URL>/ugo-confirmations/v1/<operationKey>.json
X-Firebase-ETag: true
Authorization: Bearer <TOKEN_DE_SERVIDOR>

PUT <DATABASE_URL>/ugo-confirmations/v1/<operationKey>.json
If-Match: <ETAG_LEÍDO>
X-Firebase-ETag: true
Authorization: Bearer <TOKEN_DE_SERVIDOR>
Content-Type: application/json

<registro completo con status=consumed>
```

Dos isolates que lean el mismo ETag sólo podrán tener un ganador. El perdedor recibe `412 Precondition Failed` y no escribe. No se usará `DELETE` como consumo. `null_etag` se reserva para crear una ruta inexistente; no autoriza a consumir una ruta ausente.

Un `412` se usará para diagnosticar y reconciliar, no para reintentar automáticamente con el ETag devuelto. El consumo atómico es local al registro de RTDB y **no incluye la mutación de Supabase/Neon**.

## 5. Clave HMAC común y seguridad de Firebase

### 5.1 Clave compartida entre isolates

Se propone una variable sensible de entorno, por ejemplo `UGO_MCP_CONFIRMATION_HMAC_SECRET`, con estas condiciones:

- codificar **al menos 32 bytes aleatorios (256 bits)**, preferiblemente en `base64url`;
- decodificarla y validarla al inicio del gestor;
- ser idéntica en todas las Functions que emitan o verifiquen estados;
- no tener fallback aleatorio en modo distribuido;
- no aparecer en Git, código del navegador, `requestState`, registros Firebase, respuestas MCP o logs;
- usar sólo secretos sintéticos en pruebas locales, nunca credenciales reales.

La clave HMAC será independiente de la clave de cuenta de servicio de Firebase y de las credenciales de Supabase/Neon. La rotación con varias claves no se implementa en esta fase; si se requiere, deberá diseñarse aparte con `keyId`, verificación temporal controlada y pruebas de compatibilidad.

### 5.2 Credenciales y reglas

El adaptador REST usará OAuth2 con una cuenta de servicio de mínimo privilegio y los scopes documentados `https://www.googleapis.com/auth/userinfo.email` y `https://www.googleapis.com/auth/firebase.database`. El token se enviará en `Authorization: Bearer`, nunca en la query string.

Las Security Rules serán en modo bloqueado o sólo desde el servidor, y no en modo Test. Como una cuenta de servicio puede omitir las reglas RTDB, **IAM, protección de la clave privada y ausencia de credenciales en el cliente son controles indispensables**. La URL de la base y la configuración pública de la app no se confundirán con credenciales de administrador.

No se reutilizarán credenciales de Supabase o Neon. No se crearán reglas, cuenta de servicio ni variables reales en esta entrega.

## 6. Replay, concurrencia y vinculación

| Amenaza | Control propuesto | Resultado esperado |
|---|---|---|
| Replay después del consumo | Exigir `status = pending` y una transición condicional | Rechazo; ningún callback adicional |
| Dos isolates consumen el mismo estado | Lectura fresca y `PUT` con el mismo ETag | Un ganador; los demás `412` |
| Argumentos modificados | Recalcular `operationTag` con el JSON canónico exacto | Rechazo antes de consumir o mutar |
| Identidad incorrecta | Recalcular `principalTag` y compararla con el registro | Rechazo antes de consumir o mutar |
| Nuevo `begin` con la misma operación | Sustitución condicional del registro y cambio de `nonce` | El estado antiguo queda inválido |
| Dos `begin` simultáneos | Mismo path y comparación de ETag | Un ganador; el perdedor no emite estado |
| ETag obsoleto o `412` | Rechazo y reconciliación | Sin escritura ni callback automático |
| Acceso directo de cliente a Firebase | Reglas bloqueadas, IAM mínimo y sin credenciales en el cliente | Acceso denegado |
| Store no disponible | Timeout, error 503, cuota o fallo de red | Denegación segura; sin fallback local ni callback |

El callback sólo recibe, si es necesario, un contexto no sensible con `operationKey`, `nonce` y `mutation.key`. No se modificará el input canónico de las herramientas ni se agregarán credenciales al contexto.

## 7. Reconciliación y máquina de mutación

### 7.1 Secuencia propuesta

El consumo y la mutación son etapas distintas:

1. **Consumir:** la transición condicional deja `status = consumed` y `mutation.state = not_started`.
2. **Validar la respuesta:** se conserva el orden actual; declined o inválida no ejecuta el callback.
3. **Reclamar la mutación:** para una respuesta aceptada y válida, una segunda transición condicional cambia `consumed/not_started → consumed/in_flight` con un ETag fresco.
4. **Invocar el callback:** sólo después de que el reclamo tenga éxito.
5. **Registrar el resultado:** una transición condicional cambia `in_flight → succeeded` o `in_flight → failed` según el resultado definitivo.
6. **Declined o inválida:** se transita condicionalmente a `consumed/not_requested`; no se invoca el callback. Si esta transición no puede confirmarse, se reporta un error y se reconcilia, sin reintentar la mutación.

Si el proceso se detiene entre pasos, el registro puede quedar `consumed/not_started` o `consumed/in_flight`. No se reejecutará automáticamente la mutación. Una transición `unknown` se usará para estados ambiguos; no se sobrescribirá ciegamente un `in_flight` conocido.

### 7.2 Estados y recuperación

| Estado | Significado | Regla de recuperación |
|---|---|---|
| `pending` | El token no fue consumido | Puede verificarse; ningún callback |
| `consumed/not_started` | El token fue consumido, pero falta confirmar la respuesta o el reclamo | No afirmar que la mutación ocurrió; reconciliar antes de cualquier acción |
| `consumed/in_flight` | El callback puede estar ejecutándose o su respuesta se perdió | Consultar el backend por `mutation.key` o requerir intervención; nunca reintentar automáticamente |
| `consumed/succeeded` | La mutación terminó correctamente | Rechazar replay; recuperar el resultado sólo por una lectura idempotente |
| `consumed/failed` | Fallo definitivo de la mutación | No reintentar sin una nueva confirmación explícita y autorizada |
| `consumed/unknown` | Timeout, respuesta perdida o proceso detenido | Denegación segura y reconciliación manual o por backend idempotente |
| `consumed/not_requested` | La respuesta fue declined o inválida después del consumo | No invocar callback; rechazar replay |

### 7.3 Timeout después del consumo

Si se pierde la respuesta de un `PUT` de consumo:

1. Leer de nuevo el registro por `operationKey` y comprobar que el `nonce` y `mutation.key` correspondan.
2. Si está `consumed` con el mismo nonce, no repetir el `PUT` ni el callback; reconciliar el estado de mutación.
3. Si sigue `pending`, no se repetirá automáticamente el `PUT` ni se ejecutará el callback. Sólo una nueva confirmación explícita con un nonce nuevo podrá continuarse después de reconciliar que el registro sigue vigente; el reenvío del mismo estado queda bloqueado.
4. Si no se puede determinar el estado, se marca `unknown` cuando el almacén lo permita y se requiere reconciliación; no se declara éxito. Cualquier `412`, cambio de nonce o nueva ambigüedad detiene el proceso.

### 7.4 Fallo entre consumo y mutación o respuesta perdida

Si el proceso se detiene después de consumir y antes de reclamar o invocar el callback, el registro quedará `consumed/not_started`. Si se detiene durante o después del callback, puede quedar `in_flight`. En ambos casos se consultará el backend con `mutation.key` si existe una interfaz de idempotencia y reconciliación verificada.

Si la mutación terminó pero se perdió la respuesta, se consultará el backend con la misma clave. Si el backend no ofrece idempotencia o consulta confiable, la operación quedará `unknown` y no se declarará éxito.

**Puerta fundamental:** `ETag` protege el consumo del token, pero no demuestra exactamente una ejecución de la mutación de negocio. Si alguna herramienta no tiene una interfaz de idempotencia y reconciliación existente y verificada, su mutación real permanecerá deshabilitada. No se modificarán Supabase o Neon para resolverlo en este plan.

## 8. Expiración, limpieza y cuota

- El TTL máximo se mantiene en **300 segundos**, sin renovación deslizante. Se validará tanto por el codec como por `expiresAt` en cada lectura y antes del consumo.
- `createdAt` y `expiresAt` serán valores numéricos epoch en milisegundos generados por el emisor; no se aceptará una expiración enviada por el cliente. Se exigirá una política documentada de sincronización y desfase máximo entre isolates. Si el desfase no se puede acotar de forma conservadora, el modo distribuido fallará cerrado.
- Los registros `pending` expirados podrán limpiarse después de un período de gracia propuesto, con `DELETE` condicional y ETag fresco. Si el registro cambió, el borrado recibe `412` y no debe continuar.
- Los registros `consumed` se retendrán durante al menos **24 horas** después de un estado terminal (`succeeded`, `failed` o `not_requested`), como valor propuesto configurable. Los estados `not_started`, `in_flight` o `unknown` no se limpiarán sin reconciliación.
- La limpieza nunca borrará un registro cuyo estado de mutación sea ambiguo. Después de cualquier limpieza, un replay con el nonce anterior será rechazado por registro ausente o por `nonce` distinto; nunca se reutilizará ese nonce.
- RTDB no borra registros por TTL por sí solo. No se presupondrá Cloud Functions ni Cloud Scheduler en Spark; la limpieza será una operación administrativa condicional invocada por un proceso autorizado.
- Se monitorizarán almacenamiento, descargas, conexiones, tasa de escrituras y cuota Spark. Si se acerca un límite o no hay control suficiente, se detendrá la carga TEST y se fallará de forma segura. No se vinculará facturación ni se actualizará el plan.

Las cuotas documentadas no equivalen a una garantía de costo cero para cualquier carga. El presupuesto se mantiene en Spark, sin tarjeta y dentro de las cuotas; la activación real no fue verificada.

## 9. Archivos que se modificarían y archivos que permanecen intactos

### 9.1 Fuente, runtime y documentación

| Archivo | Acción propuesta | Propósito |
|---|---|---|
| `mcp/ugo-actions/src/confirmation.js` | Modificar | Inyectar un almacén, validar la clave común, hacer `begin`, `verify` y `consumeVerified` asíncronos y conservar la lógica canónica |
| `mcp/ugo-actions/src/confirmationStore.js` | Crear | Definir la interfaz de almacenamiento y un adaptador de pruebas local sin red |
| `mcp/ugo-actions/src/firebaseConfirmationStore.js` | Crear | Implementar REST, OAuth2, ETag/`If-Match`, `null_etag`, timeouts y errores |
| `mcp/ugo-actions/src/confirmationRuntime.js` | Crear | Validar configuración y crear el gestor compartido con fail-closed |
| `mcp/ugo-actions/src/confirmationReconciliation.js` | Crear | Definir las transiciones de mutación y la reconciliación sin mutaciones automáticas ambiguas |
| `mcp/ugo-actions/src/server.js` | Modificar | Esperar el consumo asíncrono, validar respuestas y realizar reclamo/resultado de mutación en el orden definido |
| `mcp/ugo-actions/src/http.js` | Modificar | Inyectar el gestor compartido y eliminar el fallback local inseguro cuando el modo distribuido esté configurado |
| `mcp/ugo-actions/src/index.js` | Modificar condicionalmente | Cablear el gestor en stdio si se habilitan mutaciones distribuidas; fallar cerrado si falta configuración |
| `mcp/ugo-actions/src/vercel.js` | Revisar; modificar sólo si hace falta inyección | Mantener el adaptador Vercel delgado; no contener credenciales Firebase |
| `api/test.ts` | Sin cambio esperado | Delegar al adaptador existente; no agregar Firebase ni credenciales al endpoint |
| `vercel.json` | Sin cambio en esta fase | Las variables sensibles se configurarán fuera del repositorio; cualquier cambio requiere autorización aparte |
| `mcp/ugo-actions/package.json` y lockfile correspondiente | Modificar condicionalmente | Sólo si se adopta una dependencia OAuth, por ejemplo `google-auth-library`; no instalar nada ahora |
| `.env.example` y `mcp/ugo-actions/README.md` | Modificar condicionalmente | Documentar nombres y valores vacíos, sin secretos reales |

No se modificarán los archivos de herramientas de negocio (`acceptJob.js`, `startRoute.js`, `startWork.js`, `finishWork.js`, `approveWork.js`, `confirmCashPayment.js`, `rateService.js`, `chat.js`, `matching.js` y similares) en esta fase. Tampoco se modificarán `supabase/migrations/**` ni `hive/neon/**`.

### 9.2 Pruebas propuestas

| Archivo | Acción propuesta | Alcance |
|---|---|---|
| `mcp/ugo-actions/test/confirmation-isolates.test.mjs` | Modificar | Pruebas locales con store compartido sintético; no se presentará como isolates Vercel reales |
| `mcp/ugo-actions/test/firebaseConfirmationStore.test.mjs` | Crear | Fetch inyectado o servidor HTTP local para ETag, `null_etag`, `412`, creación, timeouts y errores |
| `mcp/ugo-actions/test/confirmation-reconciliation.test.mjs` | Crear | Timeout después del consumo, fallo entre consumo y mutación, respuesta perdida y limpieza |
| `mcp/ugo-actions/test/server.test.mjs` | Modificar | Consumo asíncrono, orden de callback, declined, respuesta inválida y replay |
| `mcp/ugo-actions/test/http.test.mjs` | Modificar | Configuración compartida, fail-closed y ausencia de secretos en respuestas |
| `mcp/ugo-actions/test/vercel-live-confirmation.test.mjs` | Crear condicionalmente | Harness separado para TEST/preview autorizado; fuera del `npm test` habitual y sin mutaciones reales |

No se crearán estos archivos de prueba en esta entrega; sólo se definen aquí.

## 10. Orden de trabajo propuesto

1. **Autorización y puertas:** confirmar por escrito el proyecto/base Firebase TEST, Spark sin tarjeta, credenciales, cambios de código y despliegue preview. Sin autorización, detenerse.
2. **Contrato local:** implementar la interfaz de almacenamiento y las pruebas con adaptador sintético. Verificar que la lógica canónica y las pruebas existentes no se rompan.
3. **Adaptador REST local:** implementar ETag/`If-Match`, `null_etag`, reconciliación, timeouts y errores contra un servidor HTTP de prueba, sin Firebase real.
4. **Integración del gestor:** compartir la clave HMAC, hacer el consumo asíncrono y cablear `http.js`/`server.js` con fail-closed. Ejecutar sólo pruebas locales.
5. **Reconciliación de negocio:** definir el adaptador de idempotencia y verificar por herramienta si el backend existente lo admite. Si no lo admite, mantener la mutación real deshabilitada.
6. **Aprovisionamiento TEST autorizado:** crear únicamente el proyecto/base Firebase TEST en Spark, reglas bloqueadas, cuenta de servicio de mínimo privilegio y variables sensibles. No vincular facturación.
7. **Preview autorizado:** desplegar sólo una vista previa TEST con dos isolates reales y al menos un inicio en frío. No tocar `main` ni producción.
8. **Matriz real:** ejecutar todos los casos de la sección 11 contra Firebase y Vercel reales, con un espía de mutación TEST. Recopilar evidencia sin secretos.
9. **Revisión final:** sólo después de evidencia real completa y de una autorización específica se podrá considerar habilitar mutaciones reales, una herramienta a la vez. Producción permanece fuera de alcance.

## 11. Matriz de pruebas preparada

Ninguna prueba se ejecutó en esta entrega. `LOCAL` significa adaptación sintética o mocks; no equivale a isolates reales. `TEST_REAL` requiere autorización, Firebase TEST real y un despliegue preview.

| ID | Caso | Entorno | Resultado esperado |
|---|---|---|---|
| T01 | Dos isolates independientes con la misma clave y almacén | `TEST_REAL` | El estado emitido por un isolate se verifica y consume desde el otro; al menos un inicio en frío queda evidenciado |
| T02 | Dos confirmaciones simultáneas del mismo estado | `TEST_REAL` | Exactamente un `PUT` de consumo exitoso; los demás consumidores reciben `412`; un solo callback con espía |
| T03 | Replay después del consumo | `LOCAL` + `TEST_REAL` | Rechazo y cero callbacks adicionales |
| T04 | Cambio de argumentos | `LOCAL` + `TEST_REAL` | Rechazo por binding; token no consumido y ningún callback |
| T05 | Identidad incorrecta | `LOCAL` + `TEST_REAL` | Rechazo antes de consumo o mutación |
| T06 | Expiración | `LOCAL` + `TEST_REAL` | Rechazo al llegar al TTL; ninguna renovación automática |
| T07 | Timeout después del consumo | `TEST_REAL` | Reconciliar por registro; no repetir ciegamente ni duplicar mutación |
| T08 | Fallo entre consumo y mutación | `TEST_REAL` | Estado `not_started`, `in_flight` o `unknown`; sin reintento automático; reconciliación controlada |
| T09 | Indisponibilidad del store | `LOCAL` + `TEST_REAL` | `503`, timeout o cuota produce denegación segura, sin fallback local ni callback |
| T10 | ETag obsoleto o `412` | `LOCAL` + `TEST_REAL` | No escritura ni callback; reconciliación del estado actual |
| T11 | Dos `begin` simultáneos con la misma operación | `LOCAL` + `TEST_REAL` | Un ganador; el estado anterior queda inválido; no hay dos generaciones válidas |
| T12 | Nueva generación sobre un registro `consumed` | `TEST_REAL` | No se duplica mutación; se exige reconciliación o identidad de nueva operación |
| T13 | Limpieza y replay posterior | `LOCAL` + `TEST_REAL` | Borrado condicional sólo después de expiración/retención; replay sigue rechazado |
| T14 | Clave HMAC diferente, corta o ausente | `LOCAL` | Fallo de configuración o rechazo del estado; nunca fallback aleatorio en modo distribuido |
| T15 | Acceso directo de cliente a Firebase | `TEST_REAL` | Acceso denegado; ninguna credencial de servidor en el cliente |
| T16 | Respuesta declined o inválida | `LOCAL` + `TEST_REAL` | El token se consume según el comportamiento actual y ningún callback se ejecuta |
| T17 | Timeout o respuesta perdida de la mutación | `TEST_REAL` | `unknown`, `in_flight` o resultado reconciliado; no se declara éxito ni se repite sin idempotencia |
| T18 | Dos operaciones diferentes concurrentes | `TEST_REAL` | Registros independientes; ninguna interferencia |

Para T02, T07, T08 y T17 se usará un espía de mutación en TEST, no una mutación real de negocio. Para T02 se necesitará una barrera de TEST entre la lectura y la escritura en ambos isolates para garantizar que compitan con el mismo ETag; si no se puede demostrar el solapamiento, el caso quedará no verificado. Los mocks locales pueden ayudar a depurar, pero **no sustituyen** T01, T02, T07, T08 ni T09 en entorno real.

## 12. Criterios de aceptación

La implementación sólo podrá considerarse lista para una etapa posterior cuando se cumplan todos estos criterios:

1. **Contrato:** schema versionado, validación estricta de campos, paths permitidos y ausencia de argumentos, tokens o credenciales en claro.
2. **Atomicidad:** dos consumidores concurrentes con el mismo ETag producen un único ganador; los demás reciben `412` y no ejecutan callbacks.
3. **Alta segura:** `null_etag` y las condiciones de creación se verifican en Firebase TEST; no hay `PUT` incondicional que pueda sobrescribir un consumed.
4. **HMAC:** clave común de al menos 256 bits en todos los isolates; clave ausente, corta o diferente falla de forma segura; ningún secreto aparece en payload, store, cliente o logs.
5. **Vinculación:** principal, herramienta y argumentos canónicos exactos; cambios de argumentos, identidad incorrecta y nonces antiguos se rechazan.
6. **Replay:** después de `consumed`, cualquier replay se rechaza y no se ejecuta el callback; la limpieza no permite recrear el mismo estado.
7. **Reconciliación:** timeout después del consumo, fallo entre consumo y mutación y respuesta perdida tienen comportamiento definido; no hay reintentos ciegos ni duplicación.
8. **Idempotencia de negocio:** cada herramienta real tiene una interfaz de idempotencia y reconciliación verificada. Si no la tiene, permanece deshabilitada.
9. **Expiración:** TTL máximo de 300 segundos, sin renovación; expiración, desfase controlado y limpieza condicional verificados.
10. **Indisponibilidad:** almacén, red, timeout, cuota o error `503` producen denegación segura y ningún callback.
11. **Aislamiento:** Firebase contiene sólo metadatos de confirmación; Supabase conserva identidad, servicios, matching, mensajes y permisos; Neon queda intacta; no hay tablas ni lógica de negocio duplicada.
12. **Canonicalidad:** canonicalización JSON, HMAC, schemas, validación de respuestas, allowlist de escrituras y callbacks de negocio conservan su comportamiento; las regresiones locales no se rompen.
13. **Seguridad Firebase:** reglas bloqueadas, IAM mínimo, OAuth por header y ausencia de acceso directo del cliente; credenciales fuera de Git.
14. **Evidencia real:** T01, T02, T07, T08 y T09 se ejecutan con isolates Vercel reales, al menos un inicio en frío y Firebase TEST real. Mocks no se presentan como PASS distribuido.
15. **Presupuesto:** únicamente Spark, sin tarjeta ni cuenta de facturación; monitoreo de cuotas y parada segura si se aproximan los límites. No se afirma US$0 más allá de las cuotas documentadas.
16. **Alcance:** sólo preview TEST; `main` y producción intactos; sin commit, push, merge, PR o despliegue no autorizados.

## 13. Estado actual, autorización y referencias

En esta entrega se creó únicamente este plan. No se implementó el adaptador, no se crearon pruebas, no se ejecutó ninguna suite, no se accedió a una base Firebase real ni a Supabase, Neon o producción, y no se realizó ningún cambio remoto.

Para avanzar será necesaria una autorización explícita que cubra:

- proyecto y base Firebase **TEST**, en Spark y sin tarjeta;
- generación y protección de credenciales de servidor con permisos mínimos;
- cambios de código y configuración preview;
- despliegue preview con isolates reales;
- pruebas distribuidas con espía de mutación, sin mutaciones reales;
- cualquier posterior habilitación de mutaciones reales, que requerirá otra autorización específica.

**Resultado de Entrega E: plan local preparado; implementación `BLOCKED`, sin pruebas distribuidas y sin PASS.** Se espera autorización antes de cualquier paso posterior.

Referencias documentales usadas para el diseño; no equivalen a pruebas en vivo:

1. [Firebase Database REST API — ETag, `If-Match` y `null_etag`](https://firebase.google.com/docs/reference/rest/database)
2. [Firebase Realtime Database — Saving Data and Conditional Requests](https://firebase.google.com/docs/database/rest/save-data)
3. [Firebase Realtime Database — Authenticate REST Requests](https://firebase.google.com/docs/database/rest/auth)
4. [Firebase Realtime Database — Security Rules](https://firebase.google.com/docs/database/security)
5. [Firebase — Usage and Billing](https://firebase.google.com/docs/database/usage/billing)
6. [Firebase — Usage Limits](https://firebase.google.com/docs/database/usage/limits)
7. [Vercel — Functions Runtimes](https://vercel.com/docs/functions/runtimes)
8. [Vercel — Environment Variables](https://vercel.com/docs/environment-variables)
9. [Vercel — Functions Troubleshooting](https://vercel.com/docs/functions/troubleshooting)

Las referencias y los límites económicos detallados en `docs/ENTREGA_D_FIREBASE_DECISION.md` permanecen vigentes como contexto heredado; no se validó externamente cada URL en esta entrega.

## 14. Estado Git final de la entrega

Comprobación local al cerrar el plan:

- Rama: `arena/55ad03ed-ugo-admin-panel`.
- HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Archivos tracked modificados: **45**, todos preexistentes a esta entrega.
- Archivos untracked: **35**, equivalentes a **32 entradas `??`** en `git status --porcelain`; incluyen `docs/ENTREGA_E_MCP_IMPLEMENTATION_PLAN.md`.
- Entradas staged: **0**.
- `git diff --check`: sin salida.

No se hizo commit, push, merge, PR, rename, despliegue ni ninguna otra operación Git de escritura. El workspace contiene cambios preexistentes y no está limpio; el único archivo creado para esta entrega es el presente plan.
