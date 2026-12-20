# Corrección local OAuth TEST

Fecha de la revisión: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`

## Veredicto

**PASS LOCAL / BLOCKED REMOTO**

Este resultado **no cierra ni habilita el flujo OAuth real**. El PASS LOCAL está limitado a los tokens RSA/JWKS y a los grants sintéticos usados en las pruebas. Todavía no se obtuvo el JWKS oficial de TEST ni se demostró una fuente autoritativa de Supabase Auth para la relación `session_id ↔ user_id ↔ client_id ↔ grant`. Por eso el flujo remoto permanece **BLOCKED** y no se declara `READY`.

## Cambios locales

- `mcp/ugo-actions/src/jwtJwks.js`: verificación RS256 con JWKS, selección única por `kid`, clave RSA de al menos 2048 bits, firma criptográfica y validación de `iss`, `aud`, `exp`, `iat` y `nbf`. No hay fallback a decodificación sin firma ni a HMAC.
- `mcp/ugo-actions/src/http.js`: obtiene el JWKS desde la URL fijada por la configuración TEST, sin forwarding del bearer; verifica el JWT antes de aceptar sus claims; conserva `/auth/v1/user` como comprobación adicional y exige el binding del grant antes de retornar la autorización.
- `mcp/ugo-actions/src/oauthBinding.js`: exige explícitamente `grant.client.id`, `grant.user_id` y `grant.session_id`, coincidentes con los principals verificados. Rechaza grants ausentes, revocation indicators, respuestas ambiguas y falta de binding. No usa `user_metadata` ni infiere el binding de un UUID.
- `mcp/ugo-actions/src/runtimeConfig.js`: permite únicamente la ruta JWKS del mismo destino Supabase validado.
- `mcp/ugo-actions/test/jwtJwks.test.mjs` y `mcp/ugo-actions/test/oauthBinding.test.mjs`: pruebas sintéticas con claves RSA generadas en memoria.
- `mcp/ugo-actions/test/http.test.mjs`: fixtures firmados y grants sintéticos con el contrato requerido, además de comprobaciones de fail-closed y cross-user.

El token existente se utiliza sólo en variables en memoria para las llamadas Auth/backend ya necesarias. No se añadieron caches, archivos de tokens, logs de tokens ni almacén de secretos. Las claves privadas de las pruebas son sintéticas y efímeras.

## Requisito que sigue bloqueando lo remoto

Para desbloquear el flujo real se necesita una fuente documentada de Supabase Auth que exponga una relación unívoca y verificable:

- `client.id` del grant coincide con el `client_id` del JWT verificado.
- `user_id` del grant coincide con `user_id`/`sub` del JWT verificado y con `id` de `/auth/v1/user`.
- `session_id` del grant coincide con el `session_id` del JWT verificado.
- Existe exactamente un grant activo para esa combinación y no está revocado.

El selector actual es un contrato fail-closed para una respuesta que ya exponga esos campos; **no afirma que Supabase Auth los exponga actualmente**. Si la respuesta no los expone, debe devolver `503 oauth_binding_unavailable` y no autorizar la herramienta. Un grant encontrado sólo por `client.id`, un UUID aislado o datos de `user_metadata` no son suficientes.

## Pruebas ejecutadas localmente

1. Desde `mcp/ugo-actions`:

   ```sh
   node --test test/jwtJwks.test.mjs test/oauthBinding.test.mjs
   ```

   Resultado: **16/16 PASS**, exit 0. Incluye firma válida, firma incorrecta, payload alterado, `kid` desconocido, algoritmo no permitido, issuer/audience incorrectos, expiración/temporalidad, JWKS inválido, grants revocado, ausente o inconsistente, dos identidades y aislamiento cross-user.

2. Desde `mcp/ugo-actions`, con el loader sintético ya existente para no instalar dependencias:

   ```sh
   node --loader ./test/h-sdk-stub-loader.mjs --test --test-name-pattern='bearer verification|wrong JWT|unavailable JWKS|cross-user|revoked grant|OAuth tokens without|only Supabase standard|HTTP rejects a revoked grant|HTTP tools receive resolved TEST config' test/http.test.mjs
   ```

   Resultado: **9/9 PASS**, exit 0. Esta ejecución prueba el verificador HTTP y un flujo de herramienta con fixtures sintéticos; no es una prueba de compatibilidad con el SDK MCP real.

3. Desde `mcp/ugo-actions`:

   ```sh
   npm run check
   ```

   Resultado: **exit 0**. También pasaron `node --check` para `http.js`, `jwtJwks.js`, `oauthBinding.js`, `runtimeConfig.js` y los tres archivos de pruebas modificados.

No se ejecutó la suite completa `npm test`: `@modelcontextprotocol/server`, `zod` y `typescript` no están instalados en este workspace. No se instalaron dependencias ni se modificaron manifests como parte de esta corrección.

## Alcance de la revisión

No se ejecutó SQL, no se modificó Supabase Auth, no se crearon usuarios o grants, no se tocaron producción, Neon o Vercel, y no se realizaron llamadas remotas nuevas. No se hicieron commit, push, merge, PR ni deploy. Los fixtures sintéticos no prueban emisión, firma ni binding reales de Supabase TEST.

## Hashes

El manifiesto SHA256 de los archivos de código, pruebas y este informe está en `docs/UGO_TEST_OAUTH_LOCAL_SHA256.txt`.
