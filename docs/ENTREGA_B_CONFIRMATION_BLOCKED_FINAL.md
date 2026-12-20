# ENTREGA B — cierre del bloqueo de confirmación MCP entre isolates

Fecha: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
SHA: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Presupuesto utilizado: **US$0**  
Veredicto: **BLOCKED**

## 1. Resumen ejecutivo

No se encontró una solución segura que cumpla todas las restricciones para verificar una confirmación MCP una sola vez desde distintos isolates de Vercel, incluidos isolates fríos. El bloqueo no se resuelve con HMAC, memoria del módulo, `globalThis`, `/tmp` ni con la suposición de que una instancia permanecerá cálida.

La implementación actual tiene integridad HMAC, expiración, vinculación de identidad y argumentos, y consumo único **dentro de un mismo manager**. Sin embargo, la clave y el registro pendiente son locales a ese manager. Entre managers independientes, el estado válido no se puede verificar y no existe una operación atómica compartida para consumirlo.

El resultado es **BLOCKED**, no PASS: no se demostró el flujo válido entre isolates reales de Vercel y no se puede afirmar que el criterio de unicidad distribuida esté resuelto. No se implementó un bypass ni se habilitaron escrituras.

## 2. Arquitectura actual de confirmación MCP

El recorrido HTTP actual es:

```text
api/test.ts
  -> mcp/ugo-actions/src/vercel.js
  -> handleUgoMcpRequest (src/http.js)
  -> createUgoMcpHttpHandler
  -> createMcpHandler / createUgoActionsServer (src/server.js)
  -> createConfirmationManager (src/confirmation.js)
```

Flujo de una mutación:

1. `handleUgoMcpRequest` toma `options.confirmationManager` o usa `sharedHttpConfirmations`, un manager guardado en el módulo.
2. El primer llamado mutante no tiene `requestState`. `confirmations.begin` genera un nonce, firma el estado con el codec del SDK y guarda un registro en el `Map` local. Devuelve `input_required` con una elicitación.
3. El segundo llamado trae `requestState` y `inputResponses`. El hook `requestState.verify` del SDK llama a `confirmations.verify`.
4. `verify` comprueba HMAC/TTL y busca el nonce en el `Map` local. Comprueba también el principal, la herramienta y la operación firmada.
5. `consumeVerified` comprueba los argumentos exactos, marca el registro como usado y lo elimina antes de invocar el callback de la mutación.
6. El codec `@modelcontextprotocol/server` 2.1.0 firma el estado, pero no lo cifra ni proporciona almacenamiento de replay.

La arquitectura actual es, por tanto, un flujo de dos rondas con estado local al manager, no un mecanismo distribuido de consumo único.

## 3. Causa técnica del fallo entre isolates independientes

Hay dos dependencias que no están compartidas:

- **Clave HMAC:** `createConfirmationManager` usa `randomBytes(32)` por defecto. Dos managers crean claves diferentes; un estado emitido por uno no se verifica en el otro.
- **Registro pendiente y consumo:** `pending = new Map()` pertenece a cada manager. `recordFor` exige encontrar el nonce en ese Map y `consumeVerified` cambia/elimina solamente ese registro local. No hay compare-and-delete, transacción ni otra operación atómica entre procesos.

En consecuencia, un isolate nuevo o frío no hereda el manager ni el registro del isolate que emitió el estado. Incluso inyectando la misma clave HMAC, el segundo manager no encuentra el registro pendiente.

El comportamiento observado es fail-closed: el estado válido es rechazado en el manager independiente. Esto **no** demuestra un replay exitoso entre Vercel; demuestra que el flujo válido entre isolates no puede completarse y que la unicidad distribuida no está garantizada.

## 4. Resultados reproducibles de las pruebas 3/3

Archivo de prueba: `mcp/ugo-actions/test/confirmation-isolates.test.mjs`.

Comando ejecutado, sin red:

```bash
node --test mcp/ugo-actions/test/confirmation-isolates.test.mjs
```

Resultado obtenido:

```text
1..3
# tests 3
# suites 0
# pass 3
# fail 0
# cancelled 0
# skipped 0
# todo 0
```

`node --check mcp/ugo-actions/test/confirmation-isolates.test.mjs` también pasó.

| Prueba | Qué verifica localmente |
|---|---|
| Un solo manager | Rechaza principal distinto, argumentos modificados, estado expirado y replay después del consumo |
| Managers independientes con la misma clave | El estado válido emitido por el primero es rechazado por el segundo |
| Managers independientes con claves distintas | El estado también es rechazado |

El caso de expiración usa un TTL negativo deliberadamente como borde del test local; no es una configuración recomendada para deployment.

**Alcance de la evidencia:** son managers independientes simulados en Node, sin red y sin deployment. No son isolates reales de Vercel. No se observaron arranques en frío, enrutamiento entre instancias ni replay concurrente real en Vercel.

## 5. Limitaciones de Vercel Serverless

- Cada request puede iniciar una invocación nueva; Vercel puede reutilizar una instancia o crear otra y puede escalar a cero cuando no hay solicitudes. [1](https://vercel.com/docs/functions)
- Fluid compute puede compartir estado entre invocaciones de una misma instancia, pero no ofrece una instancia única garantizada para las dos rondas ni persistencia entre instancias frías. [1](https://vercel.com/docs/functions)
- `/tmp` pertenece a una única instancia de función; otras instancias no pueden leerlo y no persisten al detenerse la instancia. No sirve como almacén compartido atómico. [2](https://vercel.com/docs/functions/runtimes)
- Vercel KV ya no está disponible; la documentación actual indica Redis mediante integraciones del Marketplace para compartir datos entre Functions. [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing)

Estas son limitaciones documentadas de la plataforma. No se hizo una medición en un deployment porque el trabajo no autorizaba deploy ni integración live.

## 6. Alternativas de almacenamiento compartido y operación atómica

El presupuesto gastado fue **US$0**. No se contrató ningún servicio y no se verificó que Redis, Upstash u otro proveedor ofrezca un plan gratuito suficiente. No se afirma compatibilidad con US$0 sin esa verificación.

### Redis / Upstash / Marketplace

- **Operación necesaria:** registro compartido con TTL y consumo atómico, por ejemplo compare-and-delete o un script/Lua equivalente, según el proveedor.
- **Seguridad:** podría permitir un solo ganador entre instancias si la operación es realmente atómica y está vinculada a principal, herramienta y argumentos. HMAC y TTL seguirían verificándose en cada instancia.
- **Disponibilidad:** depende de un servicio externo, de la red, de las credenciales y de la disponibilidad del proveedor; habría que probar concurrencia y fallos.
- **Restricciones y presupuesto:** requiere integración, almacenamiento nuevo, credenciales y deploy. No se verificó un plan gratuito; Vercel KV no es una alternativa disponible. Queda fuera de las restricciones actuales.

### Supabase Postgres o una RPC existente

- **Operación necesaria:** una transacción o RPC con restricción única o compare-and-delete que consuma el nonce atómicamente.
- **Seguridad y disponibilidad:** una RPC adecuada podría aportar atomicidad, pero RLS, identidad, TTL y concurrencia todavía deberían probarse contra el backend real.
- **Restricciones:** no se identificó una RPC genérica autorizada para esto en el alcance revisado. Crear tabla, migración o RPC, o modificar Supabase, está prohibido. No se ejecutó ninguna conexión o escritura.

### Neon Postgres

- **Operación necesaria:** la misma transacción/RPC atómica, con la base y el rol correctos.
- **Seguridad y disponibilidad:** no se verificó ninguna conexión, RPC, rol o aislamiento real.
- **Restricciones:** modificar Neon, crear almacenamiento o ejecutar escrituras está prohibido. No es una alternativa admissible en esta entrega.

### Supabase Auth grants

- **Operación necesaria:** sería necesario un consumo atómico genérico vinculado a herramienta y argumentos.
- **Evaluación:** los grants OAuth son una frontera de identidad/autorización, no un almacén genérico de confirmaciones MCP. Reutilizarlos cambiaría el flujo funcional y requeriría modificar Supabase Auth.
- **Restricciones:** descartada por las condiciones del trabajo; no se intentó.

### Map, `globalThis`, módulo o `/tmp`

- **Operación atómica:** no hay una operación compartida entre isolates.
- **Seguridad y disponibilidad:** no sobrevive de forma garantizada a arranques en frío ni a enrutamiento entre instancias.
- **Presupuesto:** no cuesta servicios externos, pero no cumple el requisito central. Descartada.

### HMAC stateless solamente

- **Operación atómica:** no existe consumo de estado.
- **Seguridad:** aporta integridad y expiración, pero no impede replay entre isolates.
- **Restricciones:** no cumple el criterio de uso único. Descartada como solución completa.

### Conclusión sobre alternativas gratuitas

No se encontró una alternativa gratuita verificable que cumpla simultáneamente el consumo atómico distribuido y todas las restricciones. Redis/Upstash requiere integración y su costo no está verificado; Supabase y Neon no pueden modificarse ni se encontró una RPC genérica autorizada; las opciones locales no cuestan servicios externos, pero no garantizan unicidad entre isolates. Por eso no se presenta ninguna como solución gratuita disponible.

## 7. Qué hace falta para desbloquear

1. Autorizar explícitamente un primitivo compartido y atómico —un proveedor de almacenamiento o una RPC/backend existente— y verificar su costo real antes de afirmar presupuesto US$0.
2. Configurar una clave HMAC común y segura para todas las instancias, sin exponerla en el cliente ni en el repositorio.
3. Implementar un manager asíncrono con registro compartido, TTL y consumo atómico vinculado a principal, herramienta y hash canónico de argumentos.
4. Mantener el consumo antes de la mutación y definir el comportamiento ante fallos de red o de mutación sin alterar la lógica funcional existente.
5. Probar en un preview TEST autorizado con dos instancias realmente aisladas, arranques en frío y replay o falsificación concurrente. Producción queda fuera del alcance.
6. Sólo después de esa evidencia real se podría reconsiderar un veredicto PASS.

No se pidió autorización para escrituras ni se inició esa integración.

## 8. Archivos modificados y evidencia

Archivos creados para este cierre:

- `mcp/ugo-actions/test/confirmation-isolates.test.mjs`: pruebas locales 3/3.
- `docs/MCP_CONFIRMATION_ISOLATE_BLOCKED.md`: reporte preliminar de la investigación.
- `docs/ENTREGA_B_CONFIRMATION_BLOCKED_FINAL.md`: este reporte final.

Archivos inspeccionados, sin cambios funcionales en esta tarea:

- `mcp/ugo-actions/src/confirmation.js`
- `mcp/ugo-actions/src/http.js`
- `mcp/ugo-actions/src/server.js`
- `mcp/ugo-actions/src/vercel.js`
- `mcp/ugo-actions/test/http.test.mjs`
- `mcp/ugo-actions/test/server.test.mjs`
- Fuente local de `@modelcontextprotocol/server` 2.1.0 para el codec `requestState`.

El worktree ya contenía otros cambios de entregas anteriores. Esos cambios no forman parte de este cierre y no se alteraron para resolver el bloqueo.

## 9. Estado de Git y operaciones remotas

- Rama: `arena/55ad03ed-ugo-admin-panel`.
- HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`.
- Estado exacto verificado con `git status --short`: **45 archivos tracked modificados y 32 archivos untracked**, sin cambios preparados (staged). Los tres archivos creados para este cierre figuran como untracked.
- No se hizo commit, push, merge, PR ni deploy; `main` no fue modificado.
- No se modificó la configuración de Vercel ni se realizó ningún cambio en Supabase o Neon.
- El worktree conserva cambios tracked y archivos untracked de entregas anteriores, además de los archivos creados para este cierre.
- No se modificaron Supabase, Neon, producción, tablas, migraciones, RLS, triggers ni datos.
- No hubo operaciones remotas de escritura, conexiones a Supabase/Neon, despliegues ni operaciones Git remotas. Sí se consultaron páginas públicas de Vercel en modo lectura como referencia técnica; esas lecturas no modificaron ningún servicio.

## 10. Veredicto final

**BLOCKED.**

No se cumple el criterio de que una confirmación válida pueda verificarse una sola vez desde distintos isolates y que toda repetición o falsificación sea rechazada de forma demostrada en Vercel. La evidencia local es fail-closed y limitada a managers independientes simulados; no hay prueba real de isolates de Vercel ni una solución atómica compartida permitida por las restricciones actuales.
