# Entrega I — verificación y handoff controlado

Fecha de la auditoría: 2026-12-18 (timezone UTC indicado por la sesión).  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Merge-base con `main`: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
`main`: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`

## Veredicto

- **PASS LOCAL demostrado:** las suites se repetieron con los comandos exactos y ambos terminaron con exit 0. Los resultados son **341/341** y **8/8**. Evidencia completa: `docs/ENTREGA_I_VERIFICACION_TEST.log`.
- **BLOCKED REMOTO:** no hay evidencia real de JWT TEST, owner/ACL, PostgREST/schema cache ni exactly-once distribuido. **No se declara `READY FOR TEST MIGRATION`.**
- Esta auditoría no ejecutó SQL, no consultó Supabase, Neon o Vercel, no modificó RLS/Auth/tablas/funciones/datos, no hizo commit/push/merge/PR/deploy y no instaló ni actualizó dependencias.

## 1. Git y diff exacto

Al inicio de esta auditoría se observaron **45 archivos trackeados modificados, 57 untracked y 0 staged**. Los seis artefactos de esta verificación son nuevos untracked; el inventario final y sus conteos están en `docs/ENTREGA_I_INVENTARIO_GIT.txt`.

- `git diff --cached --name-status`: vacío.
- Los 45 trackeados modificados ya existían en el trabajo previo; no se atribuyen todos a esta entrega.
- El diff tracked actual se puede reproducir con `git diff --binary HEAD`; su SHA-256 al generar el inventario está registrado ahí.
- Los archivos untracked no aparecen en `git diff`: se inventarian por ruta, bytes y SHA-256. Por eso el histórico `docs/ENTREGA_I_CORRECCION.diff` **no se usa como diff actual**: sólo contiene cuatro rutas y hashes anteriores.
- Cambios ajenos/preexistentes identificados por ruta: `hive/neon/**`, `payments-sandbox/**`, sus contratos relacionados, los cambios de OAuth/UI/`src/i18n`/`src/lib/oauthGrants.ts`, documentos `ENTREGA_A`–`ENTREGA_H` y otros handoffs. También hay cambios MCP de negocio/preexistentes que forman parte de la suite, pero no se presentan como creados en este cierre. No se revertieron ni editaron.

El anexo siguiente lista **todos** los paths modificados o nuevos actuales. El inventario con hashes es la fuente completa; el manifiesto incluye también los cambios ajenos para no ocultarlos.

## 2. Núcleos de Entrega I y artefactos de verificación

Núcleo de confirmación/adaptador/entry points:

- `mcp/ugo-actions/src/confirmation.js`
- `mcp/ugo-actions/src/confirmationStore.js`
- `mcp/ugo-actions/src/confirmationReconciliation.js`
- `mcp/ugo-actions/src/localConfirmationStore.js`
- `mcp/ugo-actions/src/supabaseConfirmationStore.js`
- `mcp/ugo-actions/src/chat.js`
- `mcp/ugo-actions/src/server.js`
- `mcp/ugo-actions/src/http.js`
- `mcp/ugo-actions/src/vercel.js`
- `mcp/ugo-actions/src/index.js`
- `mcp/ugo-actions/src/runtimeConfig.js`
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1.sql`
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback-revoke.sql`
- `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback.sql`
- `mcp/ugo-actions/test/supabase-confirmation-store.test.mjs`
- `mcp/ugo-actions/test/confirmation-local.test.mjs`
- `mcp/ugo-actions/test/confirmation-h.test.mjs`
- `mcp/ugo-actions/test/confirmation-isolates.test.mjs`
- `mcp/ugo-actions/test/chat.test.mjs`
- `mcp/ugo-actions/test/http.test.mjs`
- `mcp/ugo-actions/test/server.test.mjs`
- `mcp/ugo-actions/test/vercel.test.mjs`
- `api/test.ts`, `vercel.json` y `tests/contracts/ugo-mcp-oauth.test.mjs`

Evidencia nueva de esta auditoría:

- `docs/ENTREGA_I_VERIFICACION_TEST.log`
- `docs/ENTREGA_I_SQL_ESTATICO.log`
- `docs/ENTREGA_I_NPM_AUDIT_RESUMEN.json`
- `docs/ENTREGA_I_VERIFICACION_CIERRE.md`
- `docs/ENTREGA_I_INVENTARIO_GIT.txt`
- `docs/ENTREGA_I_MANIFIESTO_VERIFICADO_SHA256.txt`

Los hashes individuales de todos los archivos, incluidos los ajenos, están en el manifiesto. Los hashes históricos de `docs/ENTREGA_I_MANIFIESTO_SHA256.txt` no se sobrescriben.

## 3. SQL y rollbacks: control estático

`docs/ENTREGA_I_SQL_ESTATICO.log` termina en `RESULTADO=PASS FALLOS=0`. Verificó estáticamente:

- Adaptador y SQL usan `ugo_mcp_confirmation_get_v1` y `ugo_mcp_confirmation_compare_and_put_v1`.
- GET: `p_operation_key`, `p_principal_tag`, `p_user_id`, `p_session_id`, `p_client_id` (5 argumentos).
- CAS: los cinco anteriores más `p_expected_etag`, `p_value`, `p_write_proof` (8 argumentos).
- Los dos rollbacks usan las mismas firmas en guards, revoke y, en el rollback completo, drop.
- `write_proof` está en la tabla y no aparece como clave en los envelopes de respuesta.
- No hay `CREATE OR REPLACE FUNCTION` ni `IF NOT EXISTS` en la propuesta; `null_etag` se compara antes de `lower()`.

**Límite:** esto es inspección de texto local, no parsing ni ejecución PostgreSQL. En esta auditoría no se ejecutó ninguna sentencia SQL y no se consultó el backend. No puede certificar por sí sola que ningún SQL se ejecutara históricamente ni que los objetos remotos existen o están sincronizados; ese estado remoto permanece **NO VERIFICADO**.

## 4. npm: sólo identificación, sin fixes

El install previo informó `2 vulnerabilities (1 high, 1 critical)`, pero `npm audit --json` actual devolvió **13 entradas: 1 high, 2 critical y 10 moderate**. Por tanto el antecedente de dos no es reproducible como inventario exhaustivo. Se registraron las entradas high/critical para resolver la discrepancia, sin investigar las 10 moderate ni abrir otra auditoría general.

| Paquete | Severidad del audit | Dependencia | Versión lock / instalada | Evidencia |
| --- | --- | --- | --- | --- |
| `@modelcontextprotocol/server` | high | directa en `package.json` y `mcp/ugo-actions/package.json` | 2.1.0 / 2.1.0 | GHSA-jm63-cq47-j5jp, GHSA-46jr-4wx8-v453; el entry también incluye un advisory moderate |
| `vite` | critical | directa en `devDependencies` | 8.1.6 / 8.1.6 | GHSA-p4f5-76q4-ffq7 |
| `cross-spawn` | critical | transitiva de desarrollo: `eslint -> cross-spawn` | 7.0.6 / 7.1.2 | GHSA-ghv9-86vm-4v8m, GHSA-m6qr-m48x-3xhh, GHSA-w3gc-668g-rf8f |

Detalle legible por máquina: `docs/ENTREGA_I_NPM_AUDIT_RESUMEN.json`. El lockfile y `node_modules` no son idénticos para `cross-spawn`/`eslint`/`minimatch`; las versiones se separan para no ocultar esa diferencia. No se aplicó `npm audit fix`, no se instaló ni actualizó nada en esta auditoría.

## 5. Riesgos pendientes

1. JWT TEST real con `sub`/`user_id`, `session_id` y `client_id`; no hay prueba remota.
2. Owner de tabla/funciones, `SECURITY DEFINER`, owner/session/client ACL, RLS y grants efectivos de `authenticated`.
3. Exposición PostgREST de los dos RPC y refresco de schema cache.
4. Concurrencia real entre isolates, reinicios, pérdida de respuesta después de commit y reconciliación; las pruebas actuales son fakes locales.
5. Idempotencia de negocio por herramienta y chat con la misma `clientMessageId`; ETag de confirmación no sustituye exactly-once de Supabase/Neon.
6. Discrepancia npm y divergencia lock/installed; no resuelta por restricción expresa.
7. Evidencia histórica con conteos/hashes anteriores; no debe usarse para certificar este estado.

## 6. Condiciones exactas para una migración TEST segura

No pasar a ejecución hasta reunir **todas** estas condiciones y registrar una autorización específica:

1. Operador autorizado identifica por escrito el proyecto TEST `tmossnqfwfwjrtzwcbmm`, la función Vercel de destino y los hashes exactos del SQL/rollbacks; producción y `main` quedan excluidos.
2. Inventario remoto de solo lectura autorizado: owner, dependencias, colisiones, funciones, políticas, grants y schema cache; revisar que la propuesta y los rollbacks coincidan con el adaptador.
3. JWT TEST real y dos principals autorizados; verificar claims, `auth.uid()`, owner/session/client, RLS y permisos efectivos de `authenticated` sin exponer tokens.
4. Resumen de rollback y recuperación aprobados, con copia/exportación si se requiere y comprobación posterior de que no se tocaron objetos ajenos.
5. Sólo después de la autorización: aplicar la propuesta en transacción TEST, verificar resultado y permisos, y probar dos instancias/isolates con manager compartido y secreto HMAC externo a Git, sin fallback legacy.
6. Probar concurrencia, replay, expiración, pérdida de respuesta entre isolates y reconciliación; para chat, reusar exactamente la misma `clientMessageId` y verificar la unicidad/RLS canónica.
7. Verificar por separado idempotencia y reconciliación de cada mutación de negocio antes de habilitarla. Los PASS locales no cumplen estas condiciones.

## 7. Reproducibilidad

Desde la raíz del repositorio:

```bash
git branch --show-current
git rev-parse HEAD
git merge-base HEAD main
git diff --cached --name-status
git diff --binary HEAD | sha256sum
git ls-files --others --exclude-standard | sort
sha256sum -c docs/ENTREGA_I_MANIFIESTO_VERIFICADO_SHA256.txt
```

El manifiesto usa rutas relativas y excluye su propio hash para evitar auto-referencia. El inventario no incluye el hash de sí mismo ni del manifiesto; el manifiesto incluye el inventario y todos los demás paths, y sólo se excluye a sí mismo. Los comandos de pruebas exactos y sus exits están en `docs/ENTREGA_I_VERIFICACION_TEST.log`.

## Anexo — inventario completo de paths (estado al generar este reporte)

Total de paths listados: 108. M = modificado trackeado; A = nuevo/untracked.

- M `.env.example`
- M `api/test.ts`
- A `docs/ENTREGA_A_FREEZE.md`
- A `docs/ENTREGA_B_CONFIRMATION_BLOCKED_FINAL.md`
- A `docs/ENTREGA_B_LIVE_AUTHORIZATION_REQUEST.md`
- A `docs/ENTREGA_B_STATUS.md`
- A `docs/ENTREGA_C_UNBLOCK_ARCHITECTURE.md`
- A `docs/ENTREGA_D_FIREBASE_DECISION.md`
- A `docs/ENTREGA_E_MCP_IMPLEMENTATION_PLAN.md`
- A `docs/ENTREGA_F_LOCAL_IMPLEMENTATION.md`
- A `docs/ENTREGA_G_FINAL_REVIEW.md`
- A `docs/ENTREGA_H_LOCAL_REMEDIATION.md`
- A `docs/ENTREGA_I_CIERRE_LOCAL.md`
- A `docs/ENTREGA_I_CORRECCION.diff`
- A `docs/ENTREGA_I_INVENTARIO_GIT.txt`
- A `docs/ENTREGA_I_MANIFIESTO_SHA256.txt`
- A `docs/ENTREGA_I_MANIFIESTO_VERIFICADO_SHA256.txt`
- A `docs/ENTREGA_I_NPM_AUDIT_RESUMEN.json`
- A `docs/ENTREGA_I_REVISION_APLICACION.md`
- A `docs/ENTREGA_I_RLS_PROTECTION_PLAN.md`
- A `docs/ENTREGA_I_SQL_ESTATICO.log`
- A `docs/ENTREGA_I_SUPABASE_TEST_PREP.md`
- A `docs/ENTREGA_I_TEST_RESULTADO.log`
- A `docs/ENTREGA_I_VERIFICACION_CIERRE.md`
- A `docs/ENTREGA_I_VERIFICACION_TEST.log`
- A `docs/MCP_CONFIRMATION_ISOLATE_BLOCKED.md`
- M `docs/UGO_ENVIRONMENTS.md`
- A `docs/UGO_TEST_INTEGRATION_HANDOFF.md`
- M `hive/neon/README.md`
- M `hive/neon/apply.sh`
- A `hive/neon/validate-destination.mjs`
- M `mcp/ugo-actions/README.md`
- M `mcp/ugo-actions/package.json`
- A `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback-revoke.sql`
- A `mcp/ugo-actions/proposals/supabase-confirmation-store-v1-rollback.sql`
- A `mcp/ugo-actions/proposals/supabase-confirmation-store-v1.sql`
- M `mcp/ugo-actions/src/approveWork.js`
- A `mcp/ugo-actions/src/chat.js`
- M `mcp/ugo-actions/src/confirmCashPayment.js`
- A `mcp/ugo-actions/src/confirmation.js`
- A `mcp/ugo-actions/src/confirmationReconciliation.js`
- A `mcp/ugo-actions/src/confirmationStore.js`
- M `mcp/ugo-actions/src/contextReads.js`
- M `mcp/ugo-actions/src/currentJob.js`
- M `mcp/ugo-actions/src/finishWork.js`
- A `mcp/ugo-actions/src/http.js`
- M `mcp/ugo-actions/src/index.js`
- A `mcp/ugo-actions/src/localConfirmationStore.js`
- A `mcp/ugo-actions/src/matching.js`
- M `mcp/ugo-actions/src/rateService.js`
- A `mcp/ugo-actions/src/runtimeConfig.js`
- A `mcp/ugo-actions/src/server.js`
- M `mcp/ugo-actions/src/serviceReads.js`
- A `mcp/ugo-actions/src/serviceRequests.js`
- M `mcp/ugo-actions/src/startRoute.js`
- M `mcp/ugo-actions/src/startWork.js`
- A `mcp/ugo-actions/src/supabaseConfirmationStore.js`
- A `mcp/ugo-actions/src/vercel.js`
- M `mcp/ugo-actions/test/acceptJob.test.mjs`
- M `mcp/ugo-actions/test/approveWork.test.mjs`
- M `mcp/ugo-actions/test/arrival.test.mjs`
- A `mcp/ugo-actions/test/chat.test.mjs`
- M `mcp/ugo-actions/test/clientClosureBoundaryAudit.test.mjs`
- M `mcp/ugo-actions/test/confirmCashPayment.test.mjs`
- A `mcp/ugo-actions/test/confirmation-h.test.mjs`
- A `mcp/ugo-actions/test/confirmation-isolates.test.mjs`
- A `mcp/ugo-actions/test/confirmation-local.test.mjs`
- M `mcp/ugo-actions/test/contextReads.test.mjs`
- M `mcp/ugo-actions/test/currentJob.test.mjs`
- M `mcp/ugo-actions/test/finishWork.test.mjs`
- A `mcp/ugo-actions/test/h-sdk-stub-loader.mjs`
- A `mcp/ugo-actions/test/http.test.mjs`
- A `mcp/ugo-actions/test/matching.test.mjs`
- M `mcp/ugo-actions/test/rateService.test.mjs`
- A `mcp/ugo-actions/test/server.test.mjs`
- M `mcp/ugo-actions/test/serviceReads.test.mjs`
- A `mcp/ugo-actions/test/serviceRequests.test.mjs`
- M `mcp/ugo-actions/test/startRoute.test.mjs`
- M `mcp/ugo-actions/test/startWork.test.mjs`
- A `mcp/ugo-actions/test/supabase-confirmation-store.test.mjs`
- A `mcp/ugo-actions/test/vercel.test.mjs`
- M `package-lock.json`
- M `package.json`
- M `payments-sandbox/README.md`
- M `payments-sandbox/api/client-checkout.js`
- M `payments-sandbox/api/health.js`
- M `payments-sandbox/api/pix.js`
- M `payments-sandbox/api/provider-checkout.js`
- M `payments-sandbox/api/webhook.js`
- A `payments-sandbox/lib/neonTestDestination.js`
- M `payments-sandbox/package.json`
- M `src/features/client/profile/ClientProfilePanel.tsx`
- M `src/i18n/locale.tsx`
- A `src/i18n/translations/oauth.ts`
- A `src/lib/oauthGrants.ts`
- M `src/mvp/MvpApp.tsx`
- A `src/mvp/oauth/OAuthConsent.tsx`
- A `src/mvp/oauth/OAuthGrantPanel.tsx`
- A `src/mvp/oauth/oauth.css`
- A `src/mvp/oauth/redirect.ts`
- M `src/mvp/provider/ProviderProfile.tsx`
- M `src/mvp/shared.tsx`
- A `tests/contracts/hive-neon-apply-guard.test.mjs`
- M `tests/contracts/locale-runtime-behavior.test.mjs`
- A `tests/contracts/neon-test-destination.test.mjs`
- A `tests/contracts/pagamentos-v2-neon-route-guard.test.mjs`
- A `tests/contracts/ugo-mcp-oauth.test.mjs`
- M `vercel.json`
