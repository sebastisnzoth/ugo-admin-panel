# MCP — confirmación segura entre isolates de Vercel

Fecha: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
SHA: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Veredicto: **BLOCKED**  
Presupuesto utilizado: **US$0**

## Veredicto

No existe una solución segura que cumpla simultáneamente las restricciones actuales para garantizar que una confirmación válida se consume una sola vez desde distintos isolates de Vercel, incluidos isolates fríos. Por eso el criterio de finalización no se cumple y el estado es **BLOCKED**, no PASS.

No se implementó un bypass, no se habilitaron escrituras y no se inició integración live. No se solicitaron autorizaciones de escritura.

## Evidencia del código inspeccionado

- `mcp/ugo-actions/src/confirmation.js`: `createConfirmationManager` genera por defecto una clave aleatoria con `randomBytes(32)` y crea un `pending = new Map()` por manager. `begin` guarda el nonce, el principal, la herramienta, los argumentos y la expiración en ese Map. `consumeVerified` marca y elimina el registro localmente.
- `mcp/ugo-actions/src/http.js`: `sharedHttpConfirmations` sólo comparte el manager dentro del módulo/proceso de un isolate warm. Un isolate nuevo o frío crea otro manager, otra clave y otro Map.
- `mcp/ugo-actions/src/server.js`: el consumo ocurre antes del callback de mutación, pero esa protección sólo es única dentro del manager que contiene el registro.
- `@modelcontextprotocol/server` 2.1.0: `createRequestStateCodec` ofrece HMAC/TTL y firma, no cifrado ni almacenamiento de replay. La firma no demuestra que un nonce se consumió una sola vez.
- La prueba existente `mcp/ugo-actions/test/http.test.mjs` ejercita una misma instancia/manager; no demuestra funcionamiento entre isolates distintos.

## Prueba local reproducible

Comando ejecutado, sin red:

```bash
node --test mcp/ugo-actions/test/confirmation-isolates.test.mjs
```

Resultado: **3 tests, 3 pass, 0 fail**. Además, `node --check` del archivo pasó.

| Caso local | Resultado |
|---|---|
| Un mismo manager: verificación, consumo y replay | Verificación y consumo funcionan; replay se rechaza |
| Principal diferente y argumentos modificados | Se rechazan |
| Estado expirado | Se rechaza |
| Dos managers independientes con la misma clave HMAC | El estado válido del primero se rechaza en el segundo |
| Dos managers independientes con claves distintas | El estado se rechaza |

Estas pruebas son un **modelo local de managers independientes**, no una prueba de isolates reales de Vercel. La segunda y tercera prueban el fail-closed ante la falta de estado compartido; no convierten el bloqueo en PASS.

## Diseño que sí sería necesario — no implementado

Para cumplir el criterio haría falta un primitivo compartido y atómico, no sólo una firma:

1. Una clave HMAC común, segura y configurada para todas las instancias.
2. Un registro pendiente compartido con nonce, principal, herramienta, hash canónico de argumentos y expiración.
3. Una operación atómica de consumo que sólo permita un ganador entre solicitudes concurrentes, por ejemplo compare-and-delete o una transacción/Lua equivalente.
4. Ejecutar el callback de mutación sólo después de ese consumo atómico; cualquier replay o falsificación debe fallar antes del backend.
5. Una prueba con dos instancias realmente aisladas, incluido un cold start, y replay concurrente desde ambas.

El punto 3 requiere almacenamiento compartido o un RPC/backend atómico existente. No hay ningún primitivo permitido en el alcance actual.

## Opciones descartadas por las restricciones

- **`Map`, `globalThis` o memoria del módulo:** sólo funciona dentro de un proceso/isolate; no es garantía distribuida ni sobrevive a un cold start.
- **`/tmp` o filesystem local:** la documentación de Vercel indica que `/tmp` pertenece a una única instancia, otras instancias no pueden leerlo y no persiste al detenerse. [2](https://vercel.com/docs/functions/runtimes)
- **Fluid compute:** puede compartir estado entre invocaciones de una misma instancia, pero Vercel puede reutilizar o crear instancias y escalar a cero; no garantiza una instancia única para dos rounds. [1](https://vercel.com/docs/functions)
- **HMAC stateless solamente:** aporta integridad y expiración, pero no consumo único ni protección contra replay entre instancias.
- **Vercel KV/Redis:** Vercel KV ya no está disponible; Redis requiere una integración del Marketplace, credenciales y despliegue. Crear ese almacenamiento nuevo queda fuera de las restricciones y no se usó. [3](https://vercel.com/docs/storage/vercel-kv/usage-and-pricing)
- **Supabase o Neon como almacén:** reutilizarlos exigiría modificar esos servicios, crear una RPC/tabla o escribir datos; está explícitamente prohibido en este trabajo.

## Archivos

### Añadidos para esta entrega de cierre

- `mcp/ugo-actions/test/confirmation-isolates.test.mjs`: pruebas locales negativas y de modelo de aislamiento.
- `docs/MCP_CONFIRMATION_ISOLATE_BLOCKED.md`: este reporte.

### Inspeccionados, sin cambios funcionales

- `mcp/ugo-actions/src/confirmation.js`
- `mcp/ugo-actions/src/http.js`
- `mcp/ugo-actions/src/server.js`
- `mcp/ugo-actions/src/vercel.js`
- `mcp/ugo-actions/test/http.test.mjs`
- `mcp/ugo-actions/test/server.test.mjs`

No se modificaron herramientas, matching, pagos, Supabase, Neon, tablas, migraciones, RLS, triggers ni datos. No se hizo commit, push, merge, PR ni deploy; `main` no fue modificado.

## Limitación y cierre

La limitación no es sólo de implementación: con las restricciones dadas falta el primitivo compartido y atómico indispensable. La solución correcta quedaría bloqueada hasta que se autorice explícitamente un almacén atómico compatible o un RPC/backend equivalente, y luego se demuestre el flujo real entre isolates. Hasta entonces, las mutaciones HTTP no deben presentarse como confirmaciones distribuidas seguras.

**Veredicto final: BLOCKED.**
