# ENTREGA I — Supabase TEST: adaptación local y propuesta de confirmaciones

## Estado real

**IMPLEMENTADO Y PROBADO LOCALMENTE:** adaptador Supabase para el contrato async de confirmaciones, propagación del principal por operación y propuesta SQL dedicada para TEST.

**NO IMPLEMENTADO REMOTAMENTE:** no se creó ninguna tabla, función, política, secreto, proyecto, cuenta ni despliegue. No se aplicó el SQL. No se modificó RLS de las tablas alertadas. No hay E2E distribuido ni exactly-once demostrado.

## Acceso remoto observado en esta iteración

El ref `tmossnqfwfwjrtzwcbmm` fue confirmado por el fundador como UGO Arena TEST. Aun así, el conector actual devolvió `items: []` en `list_projects` y respondió **403 Authentication failed** tanto a `get_project` como a una consulta de metadatos de solo lectura mediante `execute_query`. Por tanto, no se inspeccionó el esquema remoto y no se afirmó que una primitiva remota no exista. No se intentó rodear la denegación.

## Archivos de este avance

- `mcp/ugo-actions/src/supabaseConfirmationStore.js`: adaptador REST para los dos RPC propuestos. Valida destino TEST, clave pública no privilegiada, principal HTTP completo, ETag, respuestas y timeouts. El token viaja sólo en `Authorization`; no se guarda en el cuerpo RPC ni en logs.
- `mcp/ugo-actions/src/confirmation.js`: el manager pasa el contexto de autenticación actual a `get` y `compareAndPut` sólo cuando el store declara `requiresPrincipalContext: true`; los adaptadores legacy no reciben principals en claro.
- `mcp/ugo-actions/src/confirmationStore.js`: contrato opcional de contexto con opt-in explícito y soporte para errores ambiguos. Los wrappers deben conservar esa marca si delegan al adaptador Supabase.
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1.sql`: propuesta aditiva versionada, fuera de `supabase/migrations`, para no aplicarse accidentalmente.
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback-revoke.sql`: rollback sin borrado de datos.
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback.sql`: rollback completo protegido para únicamente los objetos nuevos v1.
- `mcp/ugo-actions/test/supabase-confirmation-store.test.mjs`: pruebas unitarias y controles estáticos del contrato SQL.
- `docs/ENTREGA_I_RLS_PROTECTION_PLAN.md`: plan separado para las dos tablas alertadas; no aplicado.

## Diseño de la propuesta

- Tabla dedicada `ugo_mcp_confirmations_v1.records`; no se reutilizan `servicios`, mensajes, matching, ni tablas de configuración.
- RPC `ugo_mcp_confirmation_get_v1` y `ugo_mcp_confirmation_compare_and_put_v1`, ambos `security definer` con `search_path=pg_catalog`, rol JWT `authenticated` y comprobación de `auth.uid()`/`auth.jwt()`.
- Propiedad por `owner_id`, `session_id` y `client_id`; además se valida `principalTag` y se rechazan claims de sesión/cliente ausentes. Las columnas guardan UUIDs de autorización, no tokens ni claves HMAC.
- RLS habilitado, política de propiedad y ausencia de grants directos a la tabla para `public`, `anon`, `authenticated` y `service_role`. Los RPC se revocan de esos roles y sólo se concede `execute` a `authenticated`.
- CAS atómico con bloqueo transaccional por `operationKey` y ETag UUIDv4 `etag`. `null_etag` se reserva para crear un registro inexistente.
- Rollbacks limitados a schema/tabla/functions v1 nuevas, con marker `UGO_MCP_CONFIRMATIONS_V1_ENTREGA_I`; el rollback revoke no elimina datos. Ninguno fue ejecutado.
- Guardas SQL para impedir creación forjada de registros consumidos, reinicio `consumed -> pending`, cambios de generación durante consumo y transiciones de mutación hacia atrás.
- El JSON del registro conserva los campos existentes del manager: version, operationKey, nonce, principalTag, tool, operationTag, status, tiempos y mutation. No guarda argumentos canónicos, tokens ni secreto HMAC.
- HMAC, nonce, TTL y consumo single-use siguen en el manager; el RPC no realiza la mutación de negocio ni la idempotencia de `servicios`/mensajes.

## Pruebas locales

- `npm run check && npm test` en `mcp/ugo-actions`: **331/331 PASS** en la ejecución final. La suite específica del adaptador dio **11/11 PASS**, incluida la composición de dos managers/adaptadores independientes con SDK real sobre un backend RPC sintético de prueba unitaria.
- `node --check` de `confirmation.js`, `confirmationStore.js` y `supabaseConfirmationStore.js`: **PASS**.
- Las pruebas del adaptador usan `fetch` sintético: validan URL, headers, contexto por request, CAS/conflicto, errores ambiguos y timeout. **No son evidencia de integración remota.**
- El control estático del SQL verifica aislamiento aditivo, RLS, revocaciones, CAS y guards; **no ejecuta PostgreSQL ni valida el esquema remoto**.
- SDK MCP real 2.1.0 sigue presente en `mcp/ugo-actions/node_modules`; las suites H existentes incluyen sus pruebas con SDK real. OAuth/PKCE real y revocación entre dos cuentas siguen pendientes de una prueba remota.

## Pendiente de autorización y acceso

1. Reconectar el connector con una cuenta que tenga acceso al proyecto TEST y repetir sólo inventario de metadatos, esquema, funciones, políticas y dependencias.
2. Revisar y autorizar expresamente la aplicación del SQL a TEST. Mientras tanto el archivo permanece fuera del flujo de migraciones.
3. Provisionar una clave HMAC dedicada de al menos 32 bytes fuera de Git, logs y tablas de configuración, idéntica sólo en las instancias autorizadas.
4. Inyectar el adaptador en el handler HTTP sólo después de aplicar y verificar el SQL; no usar fallback legacy en mutaciones distribuidas.
5. Ejecutar dos instancias/cuentas independientes y pruebas reales de concurrencia, replay, expiración, revocación y reconciliación antes de declarar exactly-once o E2E.
