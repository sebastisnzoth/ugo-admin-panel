# UGO · cierre de controles y validación de dos identidades

Fecha: 2026-12-20  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD auditado: `a26c26a9713b7cea2f8856c90033c44cd6f5fff3`  
PR: #634  
Alcance: revisión de GitHub Actions y código versionado. No se ejecutaron workflows, SQL, migraciones, despliegues ni operaciones contra Supabase TEST/producción.

## Veredicto

**BLOCKED — integración no terminada.** Los controles locales/CI exitosos no demuestran el flujo MCP/OAuth con dos identidades reales. No existe evidencia de que Cliente y Proveedor hayan autenticado desde ChatGPT con sesiones independientes ni de que hayan completado el ciclo funcional a través del endpoint MCP Edge.

## Evidencia de CI observada

En el HEAD auditado `a26c26a9713b7cea2f8856c90033c44cd6f5fff3` (PR #634, consultado el 2026-12-20):

- UGO Core CI (run `50673807307`): **PASS**.
- UGO Actions MCP CI (run `50673807321`): **PASS**.
- UGO TEST Auth Isolation (run `50673807335`): **PASS**.
- UGO Cross Security Runtime TEST (run `50673807545`): **PASS**.
- UGO Cross Errors Runtime (run `50673807334`): **PASS**.
- UGO Hive Independence Guard TEST (run `50673807310`): **PASS**.
- UGO Hugo Timeout Runtime TEST (run `50673807306`): **PASS**.
- UGO Roadmap Traceability (run `50673807337`): **PASS**.
- UGO P0 Client → Provider Matching E2E: **SKIPPED**.
- UGO Groq authenticated smoke (no writes): **SKIPPED**.
- UGO Cross Performance Runtime: **SKIPPED**.
- UGO Provider Profile Photo Runtime TEST: **SKIPPED**.
- UGO Provider Operating Zone Runtime TEST: **CANCELLED**.
- UGO Cross-role UI Runtime TEST: **CANCELLED**.
- UGO Client Navigation Runtime TEST: **CANCELLED**.
- UGO Client Notifications Runtime TEST: **CANCELLED**.
- UGO Provider Evidence Runtime TEST: **CANCELLED**.

Los runs de P0 y navegación condicionan su job a `workflow_dispatch` o a `vars.UGO_TEST_REMOTE_E2E_ENABLED == 'true'`. El interruptor global permanece desactivado; no se modificó. El workflow P0 admite `workflow_dispatch`, que debe iniciarse manualmente desde GitHub Actions.

Se consultó el endpoint de jobs para los cinco runs cancelados de zona operativa, Cross-role UI, navegación, notificaciones y evidencia de Proveedor. GitHub devolvió listas vacías para todos; no hay steps ni logs disponibles mediante esa API en esta consulta. Por tanto, la causa de cancelación permanece **desconocida** y no se clasifica como fallo funcional ni como PASS.

### Hallazgo de concurrencia (causa probable, no atribución individual confirmada)

Los cinco workflows cancelados (`provider-operating-zone-runtime.yml`, `role-ui-runtime.yml`, `client-navigation-runtime.yml`, `client-notifications-runtime.yml` y `provider-evidence-runtime.yml`) declaran el mismo grupo `ugo-supabase-test-remote-e2e-budget` y `cancel-in-progress: false`. El inventario de workflows encontró además otros participantes con el mismo grupo que declaran `cancel-in-progress: true` (entre ellos `auto-killswitch-runtime.yml` y `hugo-voice-gate.yml`).

La documentación oficial de GitHub explica que, con la cola predeterminada, sólo puede existir una ejecución pendiente por grupo; una nueva ejecución pendiente reemplaza/cancela la anterior. También explica que `cancel-in-progress: true` puede cancelar ejecuciones que ya están corriendo en el mismo grupo. Esto hace que la configuración compartida sea una explicación técnica consistente con las cancelaciones observadas, pero, al no existir jobs/logs para esos cinco runs, **no demuestra cuál evento canceló cada ejecución**. Referencia: https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax.

No se modificó ningún workflow. Para corregirlo sin habilitar concurrencia remota paralela, primero hay que inventariar todos los participantes del grupo y normalizarlos conjuntamente a una cola compartida (`queue: max`, `cancel-in-progress: false`), comprobando que el total esperado cabe en el límite documentado de 100 pendientes. No cambiar sólo uno o dos workflows: cualquier participante que conserve el comportamiento predeterminado o `cancel-in-progress: true` puede volver a cancelar ejecuciones de otros participantes.

Los resultados CI exitosos cubren controles automatizados del SHA, no la autenticación real OAuth desde ChatGPT ni el flujo completo con dos identidades.
## Riesgo/condición de la prueba P0 existente

`scripts/p0-client-provider-e2e.mjs` es una prueba de matching y UI contra Supabase TEST, no una prueba OAuth/MCP desde ChatGPT. Su código:

- exige `UGO_TEST_SUPABASE_SERVICE_ROLE_KEY`;
- crea dos usuarios Auth de prueba y perfiles Cliente/Proveedor;
- escribe perfiles, solicitudes/servicios y fixtures para ejercitar matching y aceptación;
- ejecuta limpieza que elimina registros relacionados y llama `auth.admin.deleteUser` para los usuarios creados.

Por tanto, habilitarla implica escrituras y borrado de datos/usuarios de TEST. No ejecutarla hasta contar con autorización específica, confirmar que las cuentas/IDs a borrar son exclusivamente fixtures creados por esa corrida y revisar el cleanup. No usar cuentas personales ni cuentas compartidas preexistentes como objetivos de borrado.

Además, el script usa login de aplicación con email/contraseña y geolocalización de Chromium; no demuestra autorización OAuth de ChatGPT ni GPS físico real. Su PASS sólo cubriría el ciclo UGO Cliente → matching → Proveedor, no la integración ChatGPT.

## Bloqueos MCP/OAuth que siguen abiertos

El preflight existente `docs/UGO_MCP_TWO_ACCOUNT_PREFLIGHT.md` declara BLOCKED, entre otros, por:

1. No hay tokens OAuth reales de TEST ni binding probado de `sub`, `session_id` y `client_id`.
2. No se verificaron la allowlist real `UGO_MCP_ALLOWED_OAUTH_CLIENT_IDS` ni la configuración efectiva de Edge.
3. No se comprobó la exposición PostgREST de `public`, los permisos efectivos del RPC ni sus dependencias Auth.
4. La migración `20261218000000_ugo_mcp_oauth_session_guard_v1.sql` es propuesta local y no está ejecutada.
5. No se validó el runtime real Deno/SDK desplegado.
6. El camino previsto es la Edge Function `/functions/v1/ugo-mcp`; no usar los adapters HTTP/stdio heredados como sustitutos.

El Edge MCP fija `allowWrites: false`. Mantenerlo read-only durante la primera validación OAuth; no exponer mutaciones MCP hasta que exista confirmación distribuida segura y autorización separada.

## Secuencia verificable para cerrar

### A. Controles no destructivos
- Esperar y registrar conclusión de Core CI en el HEAD exacto.
- Normalizar de forma coordinada el grupo de concurrencia TEST compartido antes de reintentar workflows cancelados; no activar gates remotos ni modificar variables/secrets para forzar ejecución.
- Ejecutar/confirmar únicamente contratos locales que no conecten a Supabase ni escriban datos.
- Validar en entorno controlado la importación y arranque real de Deno/SDK antes de declarar el Edge operativo.

### B. Preflight remoto de solo lectura (requiere operador TEST)
- Confirmar el proyecto TEST, versión efectiva de Auth/Edge y endpoint.
- Confirmar IDs de clientes OAuth reales y allowlist, sin publicar secretos.
- Verificar issuer, audience, JWKS, claims, sesión y consentimiento de cada cuenta.
- Verificar PostgREST/RPC y permisos efectivos con consultas/llamadas de solo lectura.
- Demostrar que una identidad Cliente no puede actuar como Proveedor y viceversa.

### C. Validación ChatGPT con dos cuentas (MCP read-only)
- Autorizar Cliente en ChatGPT mediante OAuth y verificar identidad UGO canónica.
- Autorizar Proveedor por separado en otra cuenta/sesión ChatGPT.
- Comprobar aislamiento, rol, recursos visibles y rechazo de acceso cruzado.
- Revocar consentimiento/sesión de cada identidad y comprobar que el token deja de autorizar.
- Guardar evidencia saneada: timestamps, IDs no sensibles, SHA, respuestas MCP y resultado de Judge/Sentinel; nunca access tokens ni secretos.

### D. E2E UGO con escrituras controladas
Sólo después de aprobación específica:
- Usar exclusivamente usuarios sintéticos nuevos o fixtures identificados de forma inequívoca.
- Crear pedido con Cliente, verificar matching canónico, recibir oferta con Proveedor y aceptar.
- Consultar estado desde Cliente y verificar persistencia de mensajes si el canal está dentro del alcance.
- Verificar cleanup por IDs creados por esa corrida y comprobar que no afecta datos preexistentes.
- Registrar por separado la evidencia de UGO E2E y la evidencia OAuth/MCP; ninguna sustituye a la otra.

## Límites vigentes

No tocar producción ni `main`; no merge/deploy; no ejecutar SQL/migraciones; no cambiar Auth/RLS/configuración remota; no habilitar secretos/variables; no ejecutar el P0 destructivo sin autorización específica. Mantener la integración como BLOCKED hasta completar las evidencias anteriores.
