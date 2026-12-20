# Resolución OAuth de Supabase TEST

Fecha: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD local: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Documento de resolución; no modifica el informe previo `UGO_TEST_OAUTH_OFFICIAL_CONTRACT.md`.

## Veredicto exacto y recomendación

**BLOCKED — SUPABASE OAUTH CONTRACT**

**No ejecutar la prueba real de dos cuentas ni declarar `READY FOR TWO-ACCOUNT TEST`.** El verifier actual sigue siendo incompatible con el contrato público de Supabase Auth revisado: exige `claims.user_id` y `grant.user_id`/`grant.session_id`, y consulta `/auth/v1/user/oauth/grants` con el bearer OAuth que está verificando. En `supabase/auth` v2.200.0, esa ruta rechaza las sesiones de clientes OAuth y la respuesta pública de grants no contiene esos dos campos.

La comparación de los modelos A y B tampoco permite aprobarlos como verifier autoritativo:

- **A** = verificación RS256/JWKS y claims + allowlist exacta de cliente + `GET /auth/v1/user`.
- **B** = A + `GET /auth/v1/oauth/userinfo`, comparando `sub` y las claims devueltas.

En el código oficial inspeccionado, el middleware carga el usuario por `sub` y la sesión por `session_id`, pero no compara `session.UserID` con `sub` ni `session.OAuthClientID` con `client_id`. Por tanto, **A y B no detectan por sí solos un cross-user/cross-client binding**; UserInfo tampoco consulta el consent ni ejecuta `CheckValidity` en cada solicitud. B puede ser una defensa adicional oficial compatible, pero no es una solución ni un desbloqueo.

## 1. Base oficial revisada

Se contrastó `supabase/auth` tag `v2.200.0`, commit `2732acc2ae3ded09b71f5964decc631b8a2fe6bb`, con las guías públicas de OAuth, sesiones, firma y sign-out. Esta versión es una referencia de código, **no** la versión desplegada en UGO TEST. No se obtuvo una respuesta remota real de JWKS, grants o UserInfo de TEST.

### 1.1 Access token: identidad y claims

En [`internal/tokens/service.go`](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go), `GenerateAccessToken`:

- exige una sesión para emitir el access token;
- pone el UUID del usuario en `sub`;
- pone el UUID de la sesión en `session_id`;
- pone el UUID del cliente OAuth en `client_id` cuando corresponde;
- emite `iss`, `aud`, `iat` y `exp`, además de rol, scopes y otros claims.

`AccessTokenClaims` no declara `user_id`, y el esquema `MinimumViableTokenSchema` tampoco lo incluye como propiedad requerida. Por tanto, **el verifier no debe exigir `user_id` para un access token OAuth base válido**. `sub` es la identidad canónica. Un custom access token hook puede alterar claims; eso es un riesgo a revisar, no una razón para inventar `user_id` como requisito general.

El access token y el ID token OIDC no son intercambiables: el ID token usa el `client_id` como audience y no contiene el mismo binding de sesión. Para el MCP se debe validar el **access token**.

Fuentes: [`GenerateAccessToken`](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go#L671), [`AccessTokenClaims`](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go#L79), [`MinimumViableTokenSchema`](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go#L1033), [OAuth Flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows).

### 1.2 RS256/JWKS y temporalidad

El primitivo local `mcp/ugo-actions/src/jwtJwks.js` ya verifica RS256 con una clave RSA de al menos 2048 bits, selecciona una clave por `kid`, comprueba firma, issuer, audience y temporalidad (`exp`, `iat` y `nbf`), y falla cerrado ante JWKS inválido o ambiguo.

Ese primitivo no demuestra identidad, sesión, grant ni revocación. Las pruebas sintéticas muestran que dos tokens RS256 sin `user_id` se verifican correctamente: el bloqueo de `user_id` está en el verifier HTTP actual, no en la criptografía JWT.

### 1.3 `/auth/v1/user`: compatible temporalmente, pero no prueba el binding

En v2.200.0, `GET /user` usa temporalmente `requireAuthenticationAllowOAuthClient`; por eso puede aceptar un access token OAuth. El middleware:

1. verifica el JWT;
2. carga el usuario mediante `sub`;
3. carga la sesión mediante `session_id`, si está presente;
4. exige una sesión cuando el token nombra `client_id`;
5. rechaza usuarios baneados.

La respuesta es el usuario cargado por `sub`. Comparar `user.id` con `claims.sub` comprueba una coincidencia, pero **no demuestra que la sesión cargada pertenezca a ese usuario**. En el código inspeccionado no hay una comparación explícita `session.UserID == sub` ni `session.OAuthClientID == client_id`, ni una consulta de consent activo. La ruta está marcada como temporal y debe revisarse al actualizar Auth.

Fuentes: [`authenticateBearerToken` y `maybeLoadUserOrSession`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go#L42), [`GET /user` y grants routes](https://github.com/supabase/auth/blob/v2.200.0/internal/api/api.go), [`UserGet`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/user.go#L64).

### 1.4 Grants: el esquema público no contiene el binding requerido

`GET /user/oauth/grants` usa `requireAuthentication`, que rechaza las sesiones de clientes OAuth con `no_authorization`. Por tanto, el bearer OAuth que el MCP actual envía a esa ruta no es una vía válida en v2.200.0.

`UserOAuthGrantResponse` y OpenAPI definen una respuesta con:

```json
{
  "client": { "id": "client-uuid" },
  "scopes": ["openid", "profile"],
  "granted_at": "2026-12-18T00:00:00Z"
}
```

No declaran `user_id`, `session_id`, `grant.id` ni `revoked_at`. El modelo interno `OAuthServerConsent` relaciona usuario y cliente, pero no contiene `SessionID`; `Session` es una entidad separada con `UserID` y `OAuthClientID`. Un grant usuario/cliente no identifica una única sesión y no permite reconstruir el binding de cuatro partes.

Fuentes: [`UserOAuthGrantResponse` y `UserListOAuthGrants`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go#L531), [`requireAuthentication`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go#L21), [OpenAPI v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/openapi.yaml), [`OAuthServerConsent`](https://github.com/supabase/auth/blob/v2.200.0/internal/models/oauth_consent.go#L14).

### 1.5 `/oauth/userinfo`: compatible, pero tampoco demuestra el binding

`GET /oauth/userinfo` sí usa `requireAuthenticationAllowOAuthClient` y está destinado a tokens OAuth. Devuelve `sub` y claims filtrados por scopes desde la sesión cargada. Es un candidato oficial para una comprobación adicional.

Sin embargo, la respuesta no incluye `session_id`, `client_id`, `grant.id` ni estado del consent. El middleware carga usuario y sesión por los claims por separado; el handler devuelve `sub` a partir del usuario cargado y scopes a partir de la sesión, pero no devuelve ni verifica las igualdades sesión/usuario/cliente. Una respuesta `200` con `sub == claims.sub` no prueba el binding completo ni que el consent siga activo.

Fuentes: [`OAuthUserInfo`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go#L658), [rutas OAuth](https://github.com/supabase/auth/blob/v2.200.0/internal/api/api.go).

## 2. Revocación, sesión y expiración

### 2.1 Revocación oficial del grant

`DELETE /user/oauth/grants?client_id=...` requiere autenticación de usuario que no sea un token de cliente OAuth. En v2.200.0, el handler:

1. busca el consent activo por usuario y cliente;
2. marca el consent como revocado;
3. ejecuta `RevokeOAuthSessions`, que elimina las sesiones cuyo `user_id` y `oauth_client_id` coinciden;
4. registra la acción en la misma transacción.

El borrado de esas sesiones invalida los refresh tokens asociados, según el contrato del handler y sus comentarios. Esto es un mecanismo oficial real para revocación de autorización y cierre de sesiones asociadas.

Fuentes: [`UserRevokeOAuthGrant`](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go#L588), [`RevokeOAuthSessions`](https://github.com/supabase/auth/blob/v2.200.0/internal/models/sessions.go#L379), [OpenAPI de grants](https://github.com/supabase/auth/blob/v2.200.0/openapi.yaml).

### 2.2 Qué detectan A y B

Si la revocación oficial elimina la sesión, tanto `/user` como `/oauth/userinfo` la cargan por `session_id` y pueden rechazar la solicitud porque el token nombra `client_id` y ya no existe esa sesión. Las pruebas sintéticas de revocación que borra la sesión muestran ese comportamiento en el harness.

Pero esto **no equivale a una garantía general de revocación**:

- el middleware inspeccionado no ejecuta `Session.CheckValidity` en cada solicitud;
- no consulta el consent activo;
- no compara las relaciones usuario/sesión/cliente;
- un access token ya emitido puede seguir siendo válido hasta `exp` en el modelo stateless;
- time-box, inactividad y AAL se comprueban en el flujo de refresh inspeccionado, no como introspección de cada access token.

Fuentes: [`RefreshTokenGrant`](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go#L194), [`CheckValidity`](https://github.com/supabase/auth/blob/v2.200.0/internal/models/sessions.go#L221), [User sessions](https://supabase.com/docs/guides/auth/sessions), [Signing out](https://supabase.com/docs/guides/auth/signout).

### 2.3 Expiración no es revocación

La guía de sign-out advierte que los access tokens de sesiones revocadas pueden permanecer válidos hasta `exp`. Por tanto:

- `exp` vencido => expiración local del JWT;
- sesión eliminada y Auth responde `session_not_found` => cierre/revocación de sesión detectable por una llamada Auth que carga esa sesión;
- consent revocado => revocación de autorización; el endpoint oficial también borra sesiones, pero no demuestra invalidación instantánea de todos los JWT ya emitidos;
- un `401`, `403`, timeout o `5xx` genérico no debe convertirse automáticamente en una causa concreta sin inspeccionar el error oficial.

### 2.4 Cierre por el cliente y códigos pendientes

En v2.200.0, `POST /logout` usa `requireAuthentication` y rechaza tokens de clientes OAuth. No apareció en las rutas/OpenAPI revisados un endpoint RFC 7009 `/oauth/revoke` ni un endpoint de introspección para el cliente OAuth. No se debe inventar uno.

Existe además un riesgo residual concreto: el handler `handleAuthorizationCodeGrant` inspeccionado comprueba expiración, cliente, redirect, PKCE y usuario, pero no comprueba en ese tramo que el consent esté activo. La revocación de grant borra sesiones, no los `oauth_authorizations` pendientes. La incidencia pública [#2942](https://github.com/supabase/auth/issues/2942), reportada sobre v2.198.0, describe códigos no intercambiados que aún pueden emitir tokens después de revocar. No se ejecutó esa prueba en UGO TEST; el reporte no es evidencia remota del despliegue. [#2998](https://github.com/supabase/auth/issues/2998) documenta la ausencia de un mecanismo de revocación para que el cliente cierre su propia sesión en las versiones reportadas.

## 3. Comparación A/B y verifier actual

Los candidatos A/B son diseños de prueba, no código de producción. El verifier actual es un tercer caso: conserva el selector legacy con `grant.user_id`/`grant.session_id`.

| Caso sintético / criterio | A: JWT + `/user` | B: A + UserInfo | Verifier actual |
|---|---|---|---|
| Dos identidades con sesión y cliente correctos | Acepta en el harness | Acepta en el harness | Acepta sólo con fixtures legacy |
| Access token sin `user_id` | Acepta | Acepta | Rechaza: `invalid_token` |
| Cross-user session en el middleware con forma oficial | **Hueco caracterizado: acepta** | **Hueco caracterizado: acepta** | Rechaza con el fixture legacy, pero esa ruta no es válida para OAuth |
| Cross-client session, con el cliente reclamado en allowlist | **Hueco caracterizado: acepta** | **Hueco caracterizado: acepta** | Rechaza con el fixture legacy |
| Sesión inexistente | Rechaza por Auth | Rechaza por Auth | Rechaza con el fixture simulado |
| Grant revocado que elimina la sesión | Rechaza por Auth en el harness | Rechaza por Auth en el harness | Rechaza con el fixture simulado |
| Consent revocado sólo, sin borrar sesión | **Hueco caracterizado: acepta** | **Hueco caracterizado: acepta** | No hay consulta oficial compatible que lo resuelva |
| Time-box/inactividad por solicitud | No comprobado por `/user` | No comprobado por UserInfo | No resuelto por grants |
| `exp` vencido o firma inválida | Rechaza localmente | Rechaza localmente | Rechaza localmente |
| Fallo JWKS/Auth HTTP/network | Fail-closed en el harness | Fail-closed en el harness | Fail-closed en los fixtures |
| Grant activo y binding autoritativo | No demostrados | No demostrados | Selector exige campos que el esquema público no expone |

En los casos cross-client, el cliente reclamado debe estar en la allowlist para que el filtro local no lo rechace antes; eso no corrige el hueco de binding. Los tests llamados `known-gap` pasan porque afirman que el hueco existe; **no son PASS de seguridad**. En particular, el harness con forma oficial reproduce sólo las ramas inspeccionadas y no ejecuta el servidor Go.

## 4. Cambios mínimos condicionados a una garantía adicional

No recomiendo sustituir el selector actual por A o B ahora: eso debilitaría el fail-closed y dejaría el cross-user/cross-client binding sin resolver.

Si en una fase futura se obtiene una garantía oficial o una evidencia autorizada del despliegue que cubra explícitamente el binding y la revocación, el menor conjunto de cambios sería:

1. En `mcp/ugo-actions/src/http.js`, dejar de exigir `claims.user_id`; usar `sub` como identidad canónica y comparar `user.id` con `sub`.
2. No seguir llamando `/auth/v1/user/oauth/grants` con el bearer OAuth. Evaluar `/auth/v1/oauth/userinfo` como control adicional oficial, conservando `/auth/v1/user`; UserInfo no debe presentarse como prueba de grant activo.
3. Si se adopta UserInfo, añadir únicamente la ruta exacta `/auth/v1/oauth/userinfo` al allowlist de `assertSupabaseRequestUrl` en `runtimeConfig.js`; hoy `backendFetch` la rechaza. Mantener el mismo proyecto TEST y no reenviar el bearer al JWKS.
4. Exigir en el access token `sub`, `session_id`, `client_id`, `role=authenticated`, issuer/audience y temporalidad válidos; aplicar una allowlist exacta de clientes y ownership/RLS. No usar scopes OIDC como permisos de base de datos.
5. Mantener fail-closed ante JWKS/Auth/network errors y distinguir expiración local de sesión no encontrada/revocación según el error oficial, sin mapear todos los fallos a una misma causa.
6. Mantener un TTL acotado y RLS con `auth.uid()` y `client_id`; no usar `service_role`, secretos administrativos, SQL/migraciones ni accesos privilegiados como alternativa.
7. Ejecutar primero la matriz sintética y después, sólo con autorización TEST explícita y destino/verificación de despliegue, la prueba real de dos cuentas. No marcar PASS sin respuestas remotas.

Para cerrar el requisito completo también se necesita una garantía verificable de que el despliegue comprueba `session.UserID == sub`, `session.OAuthClientID == client_id`, el consent activo y la validez de sesión. Si esa garantía no existe o no puede verificarse sin privilegios, **no hay un camino seguro y compatible dentro de las restricciones actuales**.

## 5. Pruebas locales sintéticas preparadas

Archivo nuevo: `mcp/ugo-actions/test/oauth-resolution-synthetic.test.mjs`.

Comando ejecutado desde `mcp/ugo-actions`:

```sh
node --loader ./test/h-sdk-stub-loader.mjs --test test/oauth-resolution-synthetic.test.mjs
```

Resultado de la nueva matriz: **16/16 PASS, exit 0**. La verificación final combinada con `jwtJwks.test.mjs` y `oauthBinding.test.mjs` dio **32/32 PASS, exit 0**; el subconjunto HTTP seleccionado con el mismo loader dio **9/9 PASS, exit 0**. `npm run check` también terminó con exit 0. El loader es sintético y no implica compatibilidad con el SDK MCP real.

La matriz cubre:

- dos identidades y tokens sin `user_id`, con los claims base de la versión oficial;
- aislamiento de dos fixtures legacy y cross-user/cross-client en el verifier actual;
- casos `known-gap` de cross-user, cross-client y consent-only revocation en A/B;
- sesión inexistente y revocación que elimina la sesión;
- expiración, firma inválida y fallos JWKS/Auth HTTP/network;
- esquema oficial de grants y rechazo de `/user/oauth/grants` con bearer OAuth;
- ausencia de `user_id` y sesiones/grants revocados simulados en el verifier actual.

Los fixtures legacy con `user_id`/`session_id` en grants se usan sólo para ejercer el código actual. **No se afirma que Supabase los exponga**. El harness `officialAuth` es una simulación de control flow, no una ejecución de Go ni evidencia de TEST. No se ejecutó una suite completa ni se instalaron dependencias.

## 6. Limitaciones y riesgos residuales

- No se obtuvo JWKS oficial ni una respuesta real de grants/UserInfo de UGO TEST; no se conoce desde esta revisión la versión efectiva del despliegue.
- `/user` es una excepción temporal en v2.200.0; su compatibilidad futura no está garantizada.
- `/user` y UserInfo cargan usuario y sesión por separado; la coincidencia `user.id == sub` no prueba la pertenencia de la sesión.
- UserInfo no devuelve el binding completo ni consulta el consent activo; tampoco ejecuta `CheckValidity` por solicitud en el código inspeccionado.
- La presencia de una sesión no prueba validez por time-box/inactividad; un access token puede seguir siendo válido hasta `exp` aunque la sesión se haya revocado.
- Pueden existir varias sesiones para un mismo usuario/cliente; un grant usuario/cliente no las distingue.
- Los custom access token hooks pueden alterar claims; no se debe usar `user_metadata` como binding autoritativo ni asumir una relación no demostrada.
- RLS/ownership debe verificarse por separado; los scopes `openid`, `profile`, `email` y `phone` no controlan acceso a tablas.
- El riesgo de códigos de autorización pendientes posterior a revocación queda abierto hasta evidencia del despliegue; no se ejecutó esa mutación.
- Los tests con loader sintético no validan el SDK real ni el comportamiento remoto.

## 7. Alcance y acciones

No se modificó código funcional. Se añadieron sólo este informe y el archivo de pruebas sintéticas indicado. No se ejecutó SQL/migraciones, no se crearon usuarios/grants/clientes OAuth, no se modificó Supabase, Neon, Vercel o Firebase, no se tocó producción o `main`, no se instalaron dependencias y no se hicieron commit, push, merge, PR o deploy. Los cambios preexistentes del working tree no se atribuyen a esta resolución.

## Fuentes principales

1. [supabase/auth v2.200.0 — access tokens](https://github.com/supabase/auth/blob/v2.200.0/internal/tokens/service.go)
2. [supabase/auth v2.200.0 — autenticación y sesiones](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go)
3. [supabase/auth v2.200.0 — rutas](https://github.com/supabase/auth/blob/v2.200.0/internal/api/api.go)
4. [supabase/auth v2.200.0 — handlers OAuth](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go)
5. [supabase/auth v2.200.0 — OpenAPI](https://github.com/supabase/auth/blob/v2.200.0/openapi.yaml)
6. [Supabase OAuth Flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)
7. [Supabase Token Security and RLS](https://supabase.com/docs/guides/auth/oauth-server/token-security)
8. [Supabase User sessions](https://supabase.com/docs/guides/auth/sessions)
9. [Supabase Signing out](https://supabase.com/docs/guides/auth/signout)
10. [IETF OAuth 2.1 draft-18](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-18)

## Veredicto final

**BLOCKED — SUPABASE OAUTH CONTRACT**
