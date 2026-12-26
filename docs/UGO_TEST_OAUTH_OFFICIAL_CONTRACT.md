# Contrato oficial OAuth de Supabase Auth

Fecha de revisión: 2026-12-18 (UTC)  
Rama: `arena/55ad03ed-ugo-admin-panel`  
HEAD local: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`

## Veredicto

**BLOCKED — SUPABASE OAUTH CONTRACT**

No se demuestra una fuente autoritativa de Supabase Auth que exponga la relación unívoca `session_id ↔ user_id ↔ client_id ↔ OAuth grant`. Además, el endpoint de grants usado por el MCP actual no es una forma documentada de consultar grants con el access token OAuth que se está verificando. Los fixtures sintéticos no cambian esta conclusión.

## 1. Contrato oficial documentado

### Flujo y endpoints

Supabase Auth documenta un servidor OAuth 2.1 con `authorization_code` + PKCE y `refresh_token`. Los endpoints principales son:

- `GET /auth/v1/oauth/authorize`.
- `POST /auth/v1/oauth/token`.
- `GET /auth/v1/oauth/userinfo`.
- `GET /auth/v1/.well-known/jwks.json`.
- Discovery OAuth/OIDC en las rutas documentadas por Supabase.

La respuesta de `/oauth/token` contiene tokens (`access_token`, `token_type`, `expires_in`, `refresh_token` y, cuando corresponde, `id_token`); no es una respuesta de grant que exponga los cuatro identificadores. La guía de OAuth incluye en el access token `session_id` y `client_id`; la guía de seguridad OAuth también muestra `sub`, `user_id`, `session_id` y `client_id`. Las referencias generales de JWT documentan `sub` como user ID y `session_id` como identificador único de sesión. `user_id` no figura entre los claims generales requeridos y aparece en el ejemplo OAuth específico de Token Security, pero se omite en el ejemplo de OAuth Flows; no debe generalizarse sin un token real del proyecto. [OAuth Flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows), [Token Security](https://supabase.com/docs/guides/auth/oauth-server/token-security), [JWT Claims](https://supabase.com/docs/guides/auth/jwt-fields).

### Grants: el esquema público no contiene el binding completo

El OpenAPI versionado de `supabase/auth` define `GET /user/oauth/grants` y `DELETE /user/oauth/grants?client_id=...`. Cada elemento devuelto tiene esta forma:

```json
{
  "client": {
    "id": "client-uuid",
    "name": "Client name",
    "uri": "https://example.invalid",
    "logo_uri": "https://example.invalid/logo.png"
  },
  "scopes": ["email", "profile"],
  "granted_at": "2026-12-18T00:00:00Z"
}
```

El handler `UserOAuthGrantResponse` de la versión `v2.200.0` contiene exactamente `Client`, `Scopes` y `GrantedAt`. No declara `user_id`, `session_id`, `grant.id` ni `revoked_at` en esa respuesta. El handler consulta los consents activos por `user.ID` y construye la respuesta con `client.id`, scopes y fecha. [OpenAPI v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/openapi.yaml), [handlers v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go).

El modelo interno refuerza la distinción: `OAuthServerConsent` relaciona `UserID` y `ClientID`, pero no tiene `SessionID`; `Session` es una entidad separada con `ID`, `UserID` y `OAuthClientID`. Un grant user/client no debe equipararse automáticamente a una única sesión. La revocación del grant elimina las sesiones del usuario asociadas a ese cliente OAuth. [OAuth consent model](https://github.com/supabase/auth/blob/v2.200.0/internal/models/oauth_consent.go), [sessions model](https://github.com/supabase/auth/blob/v2.200.0/internal/models/sessions.go).

### Acceso con el bearer OAuth

En `v2.200.0`, las rutas están diferenciadas:

- `GET /auth/v1/user` usa `requireAuthenticationAllowOAuthClient` de forma temporal y puede aceptar tokens OAuth; `PUT /user` no los acepta. La respuesta es un usuario, no el binding session/grant.
- `GET /auth/v1/user/oauth/grants` está bajo `requireAuthentication`. Ese middleware rechaza las sesiones de clientes OAuth con `no_authorization`.
- `GET /auth/v1/oauth/userinfo` usa `requireAuthenticationAllowOAuthClient` y devuelve información filtrada por scopes; no devuelve el binding de grants.

Por tanto, el bearer OAuth que el MCP actual envía a `/user/oauth/grants` no es una vía oficial válida en esta versión. [Routes v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/internal/api/api.go), [authentication middleware v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/internal/api/auth.go).

### OAuth 2.1 no completa el esquema de Supabase

La versión activa consultada es `draft-ietf-oauth-v2-1-18`, publicada el 2026-12-11 y todavía Internet-Draft. Describe el access token como la autorización concedida al cliente y exige el binding del refresh token al cliente, pero no define el esquema propio `session_id + user_id + client.id + grant` de Supabase. No se usa para inventar esos campos. [IETF draft-18](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-18).

## 2. Correspondencia con el código actual

| Archivo | Correspondencia y límite |
| --- | --- |
| `mcp/ugo-actions/src/http.js` | La ruta JWKS y el hecho de no enviar el bearer al JWKS son coherentes con la guía. `/auth/v1/user` puede comprobar `user.id`, pero no prueba sesión/grant. La llamada a `/auth/v1/user/oauth/grants` usa el mismo bearer OAuth que se verifica y choca con la política de la ruta en `v2.200.0`. |
| `mcp/ugo-actions/src/oauthBinding.js` | `grant.client.id` sí coincide con el campo público. `grant.user_id` y `grant.session_id` no están en el esquema oficial del grant; cuando faltan esos campos, el selector debe devolver `oauth_binding_unavailable` en lugar de inventar el binding. |
| `src/lib/oauthGrants.ts` | Su tipo `{ client, scopes, granted_at }` sí se acerca al OpenAPI oficial. Sin embargo, el comentario indica que usa el token de sesión de rol actual, no demuestra el binding con un token OAuth delegado del MCP. |
| `mcp/ugo-actions/src/jwtJwks.js` | La verificación criptográfica RS256/`kid`/claims es independiente; no aporta una relación con un grant. No se modificó en esta revisión. |

La guía pública de OAuth Flows todavía muestra un ejemplo plano de grants y métodos distintos del OpenAPI/handler versionado. No se tomó ese ejemplo como schema autoritativo: las fuentes versionadas son más precisas y, precisamente, no exponen los campos faltantes.

## 3. Evidencia y limitaciones

- Resultados locales previos, no una prueba remota: **16/16 PASS** para `jwtJwks` + `oauthBinding`; **9/9 PASS** para el HTTP seleccionado con `test/h-sdk-stub-loader.mjs`; `npm run check` terminó con exit 0. El loader y los fixtures son sintéticos y no demuestran compatibilidad con el SDK real ni respuestas reales de Supabase.
- El manifiesto previo `docs/UGO_TEST_OAUTH_LOCAL_SHA256.txt` verificó ocho archivos con `OK`; no se alteró.
- No se obtuvo el JWKS oficial de TEST ni una respuesta real de grants. No se conoce desde esta revisión la versión o el despliegue exacto de Auth en TEST; esa falta de versión no prueba que el despliegue exponga otros campos.
- No se ejecutó una prueba real de dos cuentas, ni se crearon usuarios, clientes o grants. No se ejecutó SQL ni migraciones y no se modificaron Supabase, Neon, Vercel o Firebase.
- No se instalaron dependencias ni se crearon commits ni se hicieron push, merge, PR o deploy. Esta revisión sólo añadió este informe documental.

## 4. Qué evidencia falta para desbloquear

Se necesita una fuente oficial o una respuesta real autorizada de TEST que exponga explícitamente, para el mismo grant, la sesión, el usuario y el cliente, y que permita distinguir sesiones múltiples dentro de un mismo grant usuario/cliente. También hace falta confirmar la versión y las rutas aceptadas por ese despliegue. Encontrar un grant sólo por `client_id`, un UUID aislado o `user_metadata` no cumple ese requisito.

## Fuentes principales

1. [Supabase OAuth Flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)
2. [Supabase Token Security and RLS](https://supabase.com/docs/guides/auth/oauth-server/token-security)
3. [Supabase JWT Claims Reference](https://supabase.com/docs/guides/auth/jwt-fields)
4. [Supabase JWT/JWKS guide](https://supabase.com/docs/guides/auth/jwts)
5. [supabase/auth OpenAPI v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/openapi.yaml)
6. [supabase/auth handlers v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/internal/api/oauthserver/handlers.go)
7. [supabase/auth routes and authentication v2.200.0](https://github.com/supabase/auth/blob/v2.200.0/internal/api/api.go)
8. [IETF OAuth 2.1 draft-18](https://datatracker.ietf.org/doc/html/draft-ietf-oauth-v2-1-18)
