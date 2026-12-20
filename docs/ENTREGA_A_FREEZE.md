# UGO — ENTREGA A: freeze y preparación de validación live

Fecha: 2026-12-18
Estado: **PARTIAL / NO VERIFICADA LIVE**
Rama: `arena/55ad03ed-ugo-admin-panel`
HEAD y base: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`
`merge-base HEAD main`: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`

No se hizo push, merge, commit ni deploy. No se tocó `main` ni producción. Esta preparación no modificó código; este documento es el único artefacto documental añadido.

> **Nota de continuidad:** este freeze conserva el snapshot histórico y su inventario. Las pruebas locales, correcciones de HTTP/confirmación y las guardas Neon/Hive posteriores están registradas en `ENTREGA_B_STATUS.md`; no alteran este patch congelado ni convierten la entrega en una validación live.

## 1. Estado congelado del diff

### Verificación ejecutada anteriormente

- MCP: **261/261 pass, 0 fail**.
- Root: **1997 pass, 0 fail, 54 skipped**; los skips son pruebas aisladas sin credenciales TEST.
- Contracts OAuth: **8/8**.
- TypeScript: **PASS**.
- Build: **PASS**.
- `git diff --check HEAD`: limpio; whitespace de archivos no rastreados también limpio.

### Patch de código congelado

El patch completo de código, incluido el diff de tracked y los archivos no rastreados presentes al momento del freeze, fue capturado para verificación en `/tmp/ugo-entrega-a-complete.diff`.

- SHA-256: `f0b7479cc483879d6bdc6071847b005d6c9ea2497b3e49abb8ce7c7d2f2d087c`
- Tamaño: **202.593 bytes**, **4.132 líneas**.
- Diff tracked: **22 archivos**, **285 inserciones**, **508 eliminaciones**.
- Archivos no rastreados al freeze: **15**.
- Total de paths de código antes de añadir este reporte: **37**.

El hash corresponde al patch de código sin este reporte Markdown. El estado actual incluye además `docs/ENTREGA_A_FREEZE.md`.

### Archivos tracked modificados (22)

```text
.env.example
api/test.ts
docs/UGO_ENVIRONMENTS.md
mcp/ugo-actions/README.md
mcp/ugo-actions/package.json
mcp/ugo-actions/src/contextReads.js
mcp/ugo-actions/src/currentJob.js
mcp/ugo-actions/src/index.js
mcp/ugo-actions/src/serviceReads.js
mcp/ugo-actions/test/clientClosureBoundaryAudit.test.mjs
mcp/ugo-actions/test/contextReads.test.mjs
mcp/ugo-actions/test/currentJob.test.mjs
mcp/ugo-actions/test/serviceReads.test.mjs
package-lock.json
package.json
src/features/client/profile/ClientProfilePanel.tsx
src/i18n/locale.tsx
src/mvp/MvpApp.tsx
src/mvp/provider/ProviderProfile.tsx
src/mvp/shared.tsx
tests/contracts/locale-runtime-behavior.test.mjs
vercel.json
```

### Archivos no rastreados al freeze (15)

```text
mcp/ugo-actions/src/chat.js
mcp/ugo-actions/src/http.js
mcp/ugo-actions/src/server.js
mcp/ugo-actions/src/vercel.js
mcp/ugo-actions/test/chat.test.mjs
mcp/ugo-actions/test/http.test.mjs
mcp/ugo-actions/test/server.test.mjs
mcp/ugo-actions/test/vercel.test.mjs
src/i18n/translations/oauth.ts
src/lib/oauthGrants.ts
src/mvp/oauth/OAuthConsent.tsx
src/mvp/oauth/OAuthGrantPanel.tsx
src/mvp/oauth/oauth.css
src/mvp/oauth/redirect.ts
tests/contracts/ugo-mcp-oauth.test.mjs
```

## 2. Acceso mínimo necesario

### Lectura Supabase TEST

1. Acceso de gestión **sólo lectura** al proyecto TEST `tmossnqfwfwjrtzwcbmm`, suficiente para `get_project`, `get_auth_config` y `get_project_health`. No se requiere ni se admite `service_role` para esta validación.
2. URL runtime TEST: `https://tmossnqfwfwjrtzwcbmm.supabase.co` y su clave publishable/anon correspondiente, provista por configuración segura. No usar el ref PROD `trfsjuseqjxlhrxuvdsm`.
3. Cuentas sintéticas TEST para Cliente y Proveedor, con perfiles canónicos `usuarios` activos y roles correctos. Para cubrir negativa de ownership en ambos roles se necesitan dos clientes y dos proveedores sintéticos, o una matriz equivalente aprobada; no usar datos personales reales.
4. Un servicio sintético TEST con UUID exacto y ownership Cliente/Proveedor conocido. Crear o modificar fixtures es una mutación live y requiere autorización TEST explícita separada.
5. OAuth Server habilitado en Auth TEST, authorization path `/mcp/authorize`, Site URL y redirect URI exactos registrados. Cliente OAuth público con PKCE, UUID y redirect URI exactos; sin client secret.

### Lectura Vercel TEST

1. Acceso de lectura al proyecto Vercel TEST exacto y a un deployment **preview READY** del build congelado. No se necesita permiso de deploy para leer la URL; no usar target producción.
2. Para una consulta acotada hacen falta el project ID/name y team ID del proyecto TEST, o la URL preview exacta proporcionada por el usuario. No inventar IDs.
3. Configuración runtime del endpoint:
   - `UGO_MCP_SUPABASE_URL=https://tmossnqfwfwjrtzwcbmm.supabase.co`
   - `UGO_MCP_SUPABASE_PUBLISHABLE_KEY=<clave TEST publishable>`
   - `UGO_MCP_EXPECTED_PROJECT_REF=tmossnqfwfwjrtzwcbmm`
   - `UGO_MCP_RESOURCE_URL=https://<deployment-preview-TEST>.vercel.app/api/mcp`
   - `UGO_MCP_ALLOW_WRITES=false`
   - `UGO_MCP_ALLOWED_ORIGINS` sólo con orígenes exactos si se requieren calls browser.

### Autorización adicional para ejecutar el runbook completo

La lectura no basta para ejecutar consentimiento, emisión de tokens, revocación o fixtures. Esos pasos son mutaciones live y requieren **autorización TEST explícita, acotada y posterior**. El runbook queda preparado, pero no ejecutado.

## 3. URL de deployment Vercel TEST

La URL necesaria es la URL HTTPS exacta de un deployment **preview READY** del build TEST congelado; `UGO_MCP_RESOURCE_URL` debe ser `<esa URL>/api/mcp`.

**URL actual: NO CONFIRMADA.** `UGO_MCP_RESOURCE_URL` está vacío en `.env.example`. Las consultas `list_projects` de Vercel truncaron el payload y no se interpretaron ni usaron como autorizados. Una consulta preview sin filtro de proyecto devolvió un proyecto ajeno y tampoco se usó. No se usó producción como destino; los metadatos de producción visibles en un payload truncado no se interpretaron.

Para resolverla sin enumeraciones generales, el usuario debe proporcionar el project ID/name y team ID del proyecto TEST o la URL preview exacta. No se presentarán como TEST autorizados los IDs o URLs visibles en payloads truncados.

## 4. Procedure reproducible de validación live

**Todos los pasos siguientes están NO EJECUTADOS.** No marcar PASS sin respuesta real y evidencia redactada.

### 0. Fijar objetivo y evidencia

- Confirmar project ref TEST y deployment preview exacto; registrar deployment ID, commit/artifact SHA, fecha y hash del patch.
- Confirmar que el deployment contiene el código freeze; un deployment de otro commit no valida esta entrega.
- Mantener `UGO_MCP_ALLOW_WRITES=false` para las lecturas. No registrar tokens, secrets ni payloads sensibles.

### 1. Preflight Supabase TEST (sólo lectura)

- Leer project, auth config y health del ref TEST.
- Confirmar OAuth Server enabled, authorization path, Site URL y redirect URI exactos.
- Registrar response statuses y metadata; no ejecutar migrations ni mutaciones.

### 2. OAuth PKCE S256

1. Generar `code_verifier` aleatorio de 43–128 caracteres y `state` aleatorio; guardar verifier/state sólo en la sesión del cliente.
2. Calcular `code_challenge = BASE64URL(SHA256(code_verifier))`.
3. Solicitar `https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1/oauth/authorize` con `response_type=code`, `client_id`, `redirect_uri` exacto, scopes `openid profile email phone`, `state`, `code_challenge` y `code_challenge_method=S256`.
4. Verificar redirect al authorization path UGO con `authorization_id`; comprobar que no se exponen tokens en la URL.
5. Negativo: un verifier/challenge incorrecto debe ser rechazado.

### 3. Consentimiento

- Autenticar con la cuenta sintética correspondiente y verificar identidad y rol canónico antes de consentir.
- Llamar `getAuthorizationDetails`; validar `authorization_id`, cliente, usuario y scopes.
- Aprobar o denegar con `approveAuthorization`/`denyAuthorization` y `skipBrowserRedirect: true`.
- Validar `redirect_url` contra el redirect registrado y conservar `code`/`state` o el error OAuth.
- Repetir una autorización ya consentida para validar el caso `OAuthRedirect`; no hacer navegación ciega ni mostrar consentimiento incorrecto.

### 4. Intercambio de tokens

- POST a `https://tmossnqfwfwjrtzwcbmm.supabase.co/auth/v1/oauth/token` con `grant_type=authorization_code`, `code`, `client_id`, `redirect_uri` y el `code_verifier` original.
- Validar access token, refresh token, expiración, scope y `id_token` si se solicitó `openid`.
- Validar `sub`/`user_id`, `iss`, `aud`, `role`, `session_id` y `client_id`; no loggear valores de tokens.

### 5. Identidad Cliente y Proveedor

- Con cada token, llamar `/auth/v1/user` y las tools MCP `ugo_get_current_user`, `ugo_get_current_job` y `ugo_get_service` con IDs exactos.
- Verificar que el ID devuelto coincide con el token y que el rol es Cliente o Proveedor según el perfil canónico.
- Verificar que no se exponen email, teléfono, CPF, PIX, credenciales ni metadata arbitraria.

### 6. Revocación (requiere autorización TEST de escritura)

- Llamar `DELETE /auth/v1/user/oauth/grants?client_id=<client-uuid>` con el access token del usuario.
- Confirmar que el grant desaparece y que una siguiente request MCP con el token es rechazada antes de dispatch.
- Registrar el comportamiento real de sesiones y refresh tokens; no afirmar invalidación global instantánea de tokens ya emitidos.

### 7. RLS, ownership y PostgREST

- Usar access tokens OAuth de Cliente y Proveedor, nunca `service_role`.
- Leer `/rest/v1/servicios` con `id` exacto y el owner correspondiente; verificar filas autorizadas y ausencia de filas ajenas.
- Ejecutar negativos con los controles sintéticos de otro cliente/proveedor y otro `serviceId`.
- Probar RPC canónicos de tracking/ofertas y chat con ownership exacto; verificar redaction de dirección/contacto y respuestas sanitizadas.
- Registrar statuses reales: un resultado vacío o 403 también es evidencia, pero no se debe inventar el comportamento esperado.

### 8. Discovery

- GET `<deployment>/.well-known/oauth-protected-resource/api/mcp`: resource exacto y authorization server TEST.
- GET `<deployment>/.well-known/oauth-authorization-server`: issuer, endpoints authorize/token/userinfo, JWKS y PKCE S256.
- GET Supabase hosted `https://tmossnqfwfwjrtzwcbmm.supabase.co/.well-known/oauth-authorization-server/auth/v1`; no confundirla con la ruta local.
- Verificar alias `/api/mcp?metadata=1`, challenge de bearer sin token, Host/Origin hostiles y CORS exact-origin/preflight.

### 9. MCP remoto

- Configurar un cliente MCP con server URL `<deployment>/api/mcp`, issuer Supabase TEST y discovery del protected resource.
- Ejecutar `initialize`, `tools/list`, `tools/call ugo_ping`, `ugo_get_current_user` y `ugo_get_current_job` con IDs exactos.
- Confirmar los nueve tools read-only por defecto y la ausencia de mutaciones como `ugo_accept_job` y `ugo_send_service_message`.
- Sólo después de autorización explícita de escrituras TEST, probar un opt-in acotado; no habilitarlo para esta validación read-only.

### 10. Evidencia de cierre

Registrar para cada paso: URL, deployment ID/SHA, timestamp, request, status, resultado redactado y hash del patch. Tokens y secrets deben estar redactados. Marcar PASS sólo con evidencia real.

## 5. Diseño preparado de ENTREGA B (sin implementar)

Circuito solicitado: **Cliente ChatGPT → UGO → matching → Proveedor ChatGPT → mensaje persistente → Cliente ChatGPT**.

1. Cliente ChatGPT se autentica contra UGO con un cliente OAuth distinto y obtiene una sesión/grant de Cliente verificada.
2. UGO crea o carga el servicio exacto, aplica identidad, permisos, ownership y matching canónicos, y persiste los estados.
3. Proveedor ChatGPT se autentica con otro cliente OAuth y rol Proveedor; recibe la oferta/serviceId exacto desde UGO.
4. La aceptación y transiciones de estado se ejecutan sólo mediante UGO y con autorización TEST explícita cuando B habilite escrituras.
5. El mensaje del proveedor pasa por UGO al chat canónico `public.mensajes`, con serviceId exacto, guard de contacto e idempotencia `clientMessageId`.
6. Cliente ChatGPT lee los mismos mensajes mediante UGO, con grant, RLS y ownership; no accede directamente a la base ni a `mensajes_servicio`.

Invariantes: UGO sigue siendo autoridad de identidad, permisos, pedidos, mensajes y estados; se reutilizan OAuth/PKCE, discovery, tools y RPCs de A; no se crea un almacén paralelo de tokens ni se usa PROD o `service_role`.

Criterios de aceptación futuros de B: circuito E2E sintético TEST, mensaje persistente visible tras nueva sesión, idempotencia, negativas cross-user/cross-service y grant revocado, y evidencia live completa. B depende de que A pase primero la validación live y de un deployment preview TEST autorizado. **No se implementó B.**
