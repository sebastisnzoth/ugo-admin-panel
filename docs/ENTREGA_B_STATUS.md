# ENTREGA B — estado real

Fecha: 2026-12-18  
Estado: **PARCIAL / NO VERIFICADA LIVE**  
Rama: `arena/55ad03ed-ugo-admin-panel`  
Referencia: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`

No se hizo commit, push, merge ni deploy. No se tocó `main` ni producción. Los patches originales de Entrega A no se modificaron ni regeneraron. La sección 5 de `ENTREGA_A_FREEZE.md` es la línea base histórica; este documento registra la posterior orden de ejecutar B.

## Resultado por fase

- **FASE 1 — revisar antes de editar:** rama/SHA, diff y estado tracked/untracked fueron confirmados. `serviceRequests.js`, `matching.js` y `server.js` son archivos untracked presentes sólo en el worktree.
- **FASE 2 — contratos locales:** se revisaron `servicios`, `ofertas_servicio`, `mensajes`, perfiles y las migraciones de RLS/RPC disponibles. No se puede demostrar el contrato remoto porque el conector Supabase no entrega acceso al proyecto TEST.
- **FASE 3 — OAuth, HTTP y Edge Functions:** se revisó el código local. No hay evidencia live de PKCE, tokens, revocación, discovery remoto, Host/Origin/CORS o aislamiento de clientes OAuth.
- **FASE 4 — capabilities locales:** están registradas las herramientas de solicitud, matching, ofertas, aceptación, servicio, transiciones y chat canónico. No se crearon tablas ni sistemas paralelos.
- **FASE 5 — E2E sintético TEST:** **BLOQUEADA**. No se crearon cuentas, fixtures, tokens ni evidencia live. Los mocks y las pruebas unitarias no sustituyen ese circuito. La preparación de la autorización, los destinos declarados, el manifiesto de operaciones y los gates de limpieza están en `docs/ENTREGA_B_LIVE_AUTHORIZATION_REQUEST.md`; todavía no son verificación remota ni autorización.

## Cambios realizados en esta pasada

- `mcp/ugo-actions/src/matching.js`: si se pierde la respuesta del RPC después de un commit, reconcilia sólo con asignación persistida u ofertas pendientes confirmadas. No afirma `offering` sin ofertas persistentes; al repetir matching reutiliza las ofertas ya guardadas.
- `mcp/ugo-actions/src/server.js`: todas las tools mutantes solicitan confirmación mediante MCP `elicitation/create`. La primera llamada devuelve `input_required`; sólo `confirm: true` permite entrar al callback existente. Rechazo, cancelación, confirmación inválida o cliente sin elicitación no llegan al backend.
- `mcp/ugo-actions/test/matching.test.mjs`, `server.test.mjs` y `http.test.mjs`: pruebas de reconciliación, confirmación y fail-closed HTTP. La prueba moderna también rechaza estado forjado y replay; el manager HTTP conserva el aislamiento por proceso/isolate warm y **no** es un almacén distribuido.
- **Confirmación HTTP entre isolates fríos — limitación no resuelta:** el estado y el manager sólo se comparten dentro de un isolate warm. Un request posterior puede llegar a otro isolate frío sin ese estado; no hay persistencia compartida ni garantía de single-use entre instancias. Esta limitación no se declara resuelta.
- `payments-sandbox/lib/neonTestDestination.js` y las rutas `health`, `pix`, `webhook`, `client-checkout` y `provider-checkout`: validan hostname Neon exacto, base, protocolo y TLS antes de construir `pg.Client`; usan la cadena validada y rechazan overrides/ambigüedades. No se conectaron a Neon.
- `hive/neon/validate-destination.mjs` y `hive/neon/apply.sh`: la misma puerta se ejecuta antes de `psql`; una URL hostil no invoca el cliente. `tests/contracts/pagamentos-v2-neon-route-guard.test.mjs` comprueba con stubs que las rutas no crean `Client`, no hacen fetch ni encolan reconciliación para un destino inválido.
- `.env.example`, `payments-sandbox/README.md`, `hive/neon/README.md` y `mcp/ugo-actions/README.md`: variables y limitaciones de configuración documentadas.
- No se cambiaron RPCs, RLS, tablas, permisos ni infraestructura.

## Capabilities y contratos locales

| Capability | Tool / contrato |
|---|---|
| Crear solicitud | `ugo_create_service_request`; INSERT directo a `public.servicios`, identidad del Cliente, `request_draft_id` e idempotencia |
| Iniciar matching | `ugo_start_matching`; `guardar_ubicacion_servicio_cliente`, `iniciar_matching` / `iniciar_matching_dirigido` |
| Consultar ofertas | `ugo_get_provider_offers`; RPC canónico `obtener_ofertas_proveedor` |
| Aceptar oferta | `ugo_accept_job`; RPC canónico `aceptar_oferta`, ownership y scope exactos |
| Consultar servicio | `ugo_get_service`; filtro explícito por propietario y RLS |
| Avanzar estado | `ugo_start_route`, `ugo_mark_arrived`, `ugo_start_work`, `ugo_finish_work`; RPCs canónicos de transición |
| Aprobar/cerrar sensible | `ugo_approve_work`, `ugo_confirm_cash_payment`; permanecen separados y confirmados por el backend |
| Mensaje bidireccional | `ugo_send_service_message`, `ugo_get_service_messages`; `public.mensajes`, emisor/rol derivados de la participación autenticada e idempotencia `clientMessageId` |

Las mutaciones quedan fuera de la superficie HTTP por defecto. El HTTP también exige opt-in del servidor y una allowlist exacta de clientes OAuth. La confirmación MCP es independiente de ese opt-in.

## Contratos y seguridad: qué está y qué no está demostrado

- El INSERT local fija `cliente_id`, `estado=buscando` y `metadata.demo=false`, y no acepta proveedor, pago, liquidación o transiciones arbitrarias. La migración `20260912203500_service_insert_integrity_guard.sql` permite ese formato bajo sus condiciones. Las migraciones locales también incluyen onboarding, triggers de ambiente, scheduling, preferencias de pago y guards de servicios activos que deben evaluarse contra el backend real.
- No se inventó una tarifa: la migración canónica de matching permite servicio sin tarifa y puede usar `perfiles_proveedor.tarifa_base`. La paridad completa del INSERT con todos los triggers remotos sigue pendiente.
- `public.mensajes` conserva las políticas de participante/emisor y el guard de datos de contacto. No se usa `mensajes_servicio`.
- OAuth local: Authorization Code + PKCE S256 anunciado, consentimiento vinculado a usuario/rol/redirect, verificación de `sub`, `user_id`, `iss`, `aud`, `role`, `session_id`, `client_id`, `iat`/`exp` y grant activo en cada solicitud. Revocación usa los endpoints de grants de Supabase Auth.
- **Gate de aislamiento aún abierto:** los tokens OAuth son tokens de usuario y pueden heredar los mismos privilegios PostgREST que una sesión web. Los filtros MCP no restringen llamadas directas a PostgREST. Antes de exponer un cliente OAuth live hay que verificar/aplicar restricciones específicas por `client_id` o una frontera equivalente en el servidor; no se afirma menor privilegio sin esa prueba.
- Edge Functions locales: `push-dispatch` exige un token opaco interno además de su backend; `hugo-runtime` verifica Bearer con `auth.getUser`, perfil activo y rol; HIVE router/status requieren JWT y superadmin activo; el backup receiver con `verify_jwt=false` usa un bearer opaco dedicado y gate de proyecto TEST. No se presume vulnerabilidad sólo por el flag. La configuración desplegada y sus respuestas reales no fueron inspeccionadas.

## Validación local ejecutada

| Categoría | Resultado | Alcance y límite |
|---|---|---|
| Local — MCP | **285/285 PASS, 0 fail** (`/tmp/ugo-mcp-validate-current.log`) | Contratos y mocks; incluye la prueba HTTP moderna de forja/aceptación/replay. No demuestra persistencia entre isolates. |
| Local — suite raíz | **2060 tests, 2006 pass, 0 fail, 54 skipped** (`/tmp/ugo-root-test-current.log`) | Ejecución sin credenciales remotas; los skips son pruebas aisladas sin credenciales TEST. |
| Mocks/stubs — guardas | **9/9 PASS, 0 fail** (`/tmp/ugo-neon-guards-current.log`) | Validador, guard Hive y rutas Payments con `pg.Client`/fetch simulados; no hay conexión real a Neon. |
| Builds locales | Raíz **PASS** (`/tmp/ugo-root-build-current.log`); Payments **PASS** (`/tmp/ugo-payments-build-current.log`) | Compilación/sintaxis local; no desplegado. |
| PGlite | Resultado histórico **21/21 PASS**, no repetido en esta pasada | En memoria; no es una base Neon real ni evidencia live. |
| Live | **No ejecutado / sin PASS live** | FASE 5 permanece bloqueada; no hay E2E real, SQL remoto ni despliegue verificado. |

`git diff --check` — **limpio para el diff tracked**. Los archivos untracked no están incluidos por ese comando de Git.

Estos resultados son locales, de contratos o de mocks según la categoría; no son PASS live ni E2E. El inventario local no encontró variables de base de datos configuradas, pero eso tampoco certifica los entornos desplegados.

## Bloqueos y próxima acción ejecutable

1. Supabase `list_projects` devolvió `items: []` y el `get_project` exacto para `tmossnqfwfwjrtzwcbmm` devolvió `Authentication failed (403)`. No se reintentó ciegamente ni se usó otro proyecto.
2. No hay un deployment Vercel verificado que contenga el SHA congelado; el preview `d2fe…` no se usa como evidencia.
3. Para desbloquear: reconectar/autorizar al conector Supabase con acceso de lectura al proyecto TEST exacto y proporcionar la URL preview TEST exacta del build a validar. Para crear datos sintéticos y ejecutar escrituras se necesita autorización TEST explícita y acotada, sin `service_role`.
4. Después se ejecutará el procedimiento real: OAuth PKCE/consentimiento/intercambio, dos identidades sintéticas, creación/matching/ofertas/aceptación, estado Cliente, chat bidireccional, denegación entre usuarios, revocación y discovery/MCP remoto. No se marcará PASS sin respuestas y evidencia real, sin credenciales en los artefactos.
