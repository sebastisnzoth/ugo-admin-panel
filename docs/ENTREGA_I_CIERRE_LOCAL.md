# Entrega I — cierre local de confirmación MCP

Fecha: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
Alcance: correcciones locales de confirmación, replay, concurrencia y entry points. **No se aplicó SQL remoto, no se habilitó una mutación remota y no se desplegó nada.**

## Resultado local verificado

Ejecución realizada desde `mcp/ugo-actions`:

```bash
npm run check && npm test
```

Resultado: **341/341 PASS**, 0 fallos. Esto incluye pruebas unitarias y fakes sintéticos de ETag, capacidad de escritura, reemplazo de nonce, concurrencia entre managers, replay consumido, chat y respuestas ambiguas.

La suite no demuestra exactamente-once distribuido ni comportamiento de PostgreSQL/PostgREST. Las pruebas de negocio existentes también usan dobles sintéticos; sus PASS no son evidencia de ejecución remota.

## Correcciones locales

- `src/supabaseConfirmationStore.js`: ETag hex canónico, `null_etag` estricto, contexto principal verificado y `writeProof` obligatorio antes de E/S.
- `src/localConfirmationStore.js`: un CAS idéntico es no-op y conserva ETag/contador; el consumo exacto conserva la transición consumida.
- `src/confirmation.js`: `writeProof` derivable por operación, propagado al contexto de store y reconciliación que exige payload verificado, permitiendo estados ambigus sólo en lectura de reconciliación.
- `proposals/supabase-confirmation-store-v1.sql`: propuesta aditiva con columna `write_proof`, ETag normalizado y no-op exacto. La comparación de `NULL_ETAG` se corrigió estáticamente para no normalizarlo a minúsculas antes de compararlo; el comportamiento real del SQL sigue sin ejecutarse.
- `src/chat.js` y `src/server.js`: `clientMessageId` obligatorio, con formato seguro, sin fallback aleatorio en reintentos.
- `src/vercel.js`: `createVercelHandler` admite inyección explícita de manager, `fetchImpl` y `verifyToken`. El export por defecto de Vercel sigue read-only; Vercel y stdio fallan cerrados sin un manager completo, sin habilitar mutaciones efectivas.
- `test/supabase-confirmation-store.test.mjs` y `test/vercel.test.mjs`: casos adicionales de concurrencia, nonce, replay, inyección y fallo cerrado.

## Entry points revisados

- `vercel.json` reescribe `/api/mcp` y los well-known a `/api/test?ugo_mcp=1`.
- `api/test.ts` delega en el export por defecto de `src/vercel.js` cuando `ugo_mcp=1`; ese export no recibe un manager implicitamente.
- `src/index.js` conserva stdio sin manager inyectado; no se activaron mutaciones.
- `src/http.js` ya admite el manager inyectado. Ninguna de estas rutas se usó para llamar al backend remoto en este cierre.

## Requisitos remotos separados y bloqueados

Los siguientes no están cumplidos por las pruebas locales. Requieren acceso, credenciales y/o autorización operativa independiente; no deben presentarse como listos para migración:

| Requisito | Evidencia necesaria | Estado |
| --- | --- | --- |
| Proyecto TEST y destino | Confirmación operativa del proyecto `tmossnqfwfwjrtzwcbmm` y de la función Vercel de destino, sin usar producción | **BLOQUEADO / sin autorización ejecutada** |
| SQL propuesta | Ejecución transaccional en TEST por un operador autorizado, con rollback y revisión posterior | **NO EJECUTADO** |
| JWT TEST | Token de usuario TEST con `sub`/`user_id`, `session_id` y `client_id` válidos, sin exponerlo | **NO VERIFICADO** |
| Owner/session/client ACL | Verificación de `auth.uid()`, `auth.jwt()` y políticas/RLS para cada principal | **NO VERIFICADO** |
| PostgREST y schema cache | Exposición de los dos RPC v1, permisos efectivos `authenticated` y refresco/caché comprobados | **NO VERIFICADO** |
| `writeProof` remoto | Comparación real de la capacidad entre managers y reemplazo de nonce | **SÓLO PROPUESTA LOCAL** |
| Concurrencia entre isolates | Dos managers reales compartiendo el mismo store RPC; un solo consumo ganador | **SÓLO FAKE SINTÉTICO** |
| Fallo ambiguo distribuido | Pérdida de respuesta después de commit entre isolates, seguida de reconciliación sin reejecutar el negocio | **SÓLO SIMULACIÓN LOCAL** |
| Chat idempotencia remota | Misma `clientMessageId` en reintentos y unicidad/RLS del índice canónico | **NO VERIFICADO REMOTAMENTE** |

Acceso remoto previo estaba denegado (`403 Authentication failed` / `invalid_request`, `list_projects: []`). No se rodeó esa denegación ni se solicitaron credenciales en el chat.

## Evidencia histórica

`docs/ENTREGA_I_REVISION_APLICACION.md`, `docs/ENTREGA_I_TEST_RESULTADO.log` y `docs/ENTREGA_I_MANIFIESTO_SHA256.txt` son artefactos históricos. No sustituyen el resultado actual ni certifican un despliegue.
