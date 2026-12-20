# ENTREGA B — solicitud de autorización live

Fecha: 2026-12-18  
Rama: `arena/55ad03ed-ugo-admin-panel`  
Base: `0b013ac6c1b79e76bcb5a501d1be10f3ce084ea2`  
Estado: **BLOQUEADA / NO AUTORIZADA / NO EJECUTADA**

Este documento prepara la autorización; no la concede ni es una prueba live. En esta pasada no se conectó ni modificó Supabase o Neon, no se ejecutaron migraciones, RLS, triggers ni cambios de datos, y no se hizo ninguna prueba E2E real. No se hicieron commit, push, merge ni deploy.

## 1. Identidad de los destinos y evidencia necesaria

| Destino | Declaración local | Verificación actual | Evidencia que falta antes de cualquier prueba live |
|---|---|---|---|
| Supabase TEST | project ref `tmossnqfwfwjrtzwcbmm`; URL esperada `https://tmossnqfwfwjrtzwcbmm.supabase.co` | El conector previo devolvió `list_projects` vacío y `get_project` para ese ref devolvió 403. No se reintentó ciegamente. En el entorno local actual no hay variables Supabase/Neon configuradas. | Inventario remoto de solo lectura que confirme el ref, nombre, organización, región y URL API exactos; configuración OAuth sin secretos; proyecto Vercel TEST, URL y SHA desplegado. La declaración en código no basta. |
| Supabase producción | project ref `trfsjuseqjxlhrxuvdsm` | Es una referencia prohibida en el mapa local, no una conexión verificada. | Comprobar que el ref y cualquier host/credencial de producción están ausentes de los entornos local, CI, preview y producción que se usarían. No usar credenciales de producción. |
| Neon Payments TEST | Proyecto declarado `frosty-firefly-02365835`, base `neondb`, esquema `ugo_payments_v2` | Es una declaración local, no una conexión verificada. `UGO_NEON_TEST_EXPECTED_HOST` debe contener el hostname exacto de la URL autorizada; no se acepta wildcard ni otro proyecto Neon. | Preflight remoto de solo lectura con hostname exacto, base, proyecto, rol, SSL y aislamiento; inventario de datos existentes. La validación local de URL no prueba la identidad remota. |
| Neon Hive TEST | Proyecto declarado `dry-heart-24391962`, base `hive`, esquema `2.2.0` | Es un proyecto distinto del de Payments y no fue confundido con él. `HIVE_NEON_TEST_EXPECTED_HOST` debe contener el hostname exacto; no hay verificación remota actual ni credenciales de Neon en el entorno. | Preflight remoto de solo lectura con base, proyecto guardado en `hive.meta`, versión de esquema, huella del destino, host/SSL, rol y branch si aplica; inventario de datos existentes. |
| Neon producción | No hay un ID de producción verificado en la revisión local | La ausencia de una cadena en el repositorio no demuestra que ninguna conexión apunte a producción. | Inventario del proveedor que identifique el proyecto/branch de producción y confirme por separado que el destino de la prueba es el TEST exacto. |

El guard estático `scripts/assert-test-environment.mjs` pasó sobre 337 archivos runtime y rechaza el ref de Supabase producción, pero **no certifica** la configuración desplegada, Auth, PostgREST, Vercel o Neon. Por eso todavía no se puede presentar la confirmación requerida de que ninguna conexión apunta a producción.

## 2. Alcance exacto propuesto, sólo si se autoriza después de verificar los destinos

El alcance se limita al circuito Cliente → UGO/matching → Proveedor → mensajes persistentes → Cliente. Se usa matching **dirigido** al proveedor sintético; no se inicia matching automático contra el pool real. Pagos, transiciones adicionales, Hive, migraciones y sistemas paralelos quedan fuera.

| Etapa | Operación canónica | Detalle exacto |
|---|---|---|
| Identidad | `GET /auth/v1/user`; `GET /rest/v1/usuarios?id=eq.<userId>&select=id,tipo,activo` | Token de usuario y clave publishable; validar `sub`, rol y cuenta activa. Sin `service_role`. |
| Solicitud | `ugo_create_service_request`; `GET` y `POST /rest/v1/servicios` | El `POST` fija `cliente_id`, `categoria_id`, `estado=buscando`, `descripcion`, `direccion_cliente`, `programado_para`, `urgencia` y `metadata={source:"mcp",request_draft_id:<UUID>,demo:false}`. La lectura previa por `cliente_id` y `metadata->>request_draft_id` hace idempotente el reintento. |
| Ubicación y matching dirigido | `ugo_start_matching`; `POST /rest/v1/rpc/guardar_ubicacion_servicio_cliente` y `POST /rest/v1/rpc/iniciar_matching_dirigido` | Si falta ubicación: `{p_servicio_id,p_lat,p_lng}`. Matching: `{p_servicio_id,p_proveedor_id}`. No ejecutar `iniciar_matching` automático en esta autorización. |
| Oferta | `ugo_get_provider_offers`; `POST /rest/v1/rpc/obtener_ofertas_proveedor` con body `{}` | Leer sólo ofertas del proveedor autenticado. La oferta debe existir por el contrato canónico; no se inserta manualmente. |
| Aceptación | `ugo_accept_job`; `POST /rest/v1/rpc/aceptar_oferta` con `{p_oferta_id:<UUID>}` | Antes y después se leen la oferta y el servicio por IDs y propietario exactos. |
| Mensaje.Provider y Cliente | `ugo_send_service_message`; `POST /rest/v1/mensajes`; `ugo_get_service_messages`; `GET /rest/v1/mensajes?servicio_id=eq.<serviceId>` | Body del `POST`: `servicio_id`, `emisor_id`, `emisor_rol` (`cliente`/`proveedor`), `contenido` y `datos={source:"mcp",clientMessageId:<único>}`. La lectura conserva orden y límite. |
| Negativos | Lecturas con la otra identidad e intentos de escritura con IDs cruzados | Deben ser denegados por identidad/RLS. No se hará un write directo PostgREST como prueba de elusión; cualquier intento negativo de escritura requiere autorización separada. |
| OAuth, segunda puerta | PKCE S256, endpoints OAuth de Supabase Auth y grants | Requiere otra autorización después de verificar aislamiento por `client_id` o frontera server-only. Revocación: `DELETE /auth/v1/user/oauth/grants?client_id=<UUID>` sólo si se autorice expresamente. |

Toda mutación MCP conserva el gate de confirmación local. El HTTP exige opt-in del servidor y una allowlist exacta de clientes OAuth; ninguna de esas configuraciones se habilitará como efecto secundario de esta solicitud.

## 3. Datos sintéticos y aislamiento

- Se generará un `runId` único por ejecución y se guardará en un manifiesto local con los UUID de las dos identidades, categoría, `requestId`, serviceId, offerId, messageIds y clientId. No se reutilizarán IDs de datos existentes.
- Las identidades serán dos usuarios Auth TEST específicamente creados para la ejecución, con perfiles sintéticos; su creación y eliminación requieren autorización Auth explícita. Si no hay un mecanismo seguro de creación/limpieza, no se ejecutará el circuito.
- La categoría se leerá de TEST, sin crearla ni modificarla. No se usarán datos personales, teléfonos, correos reales, direcciones reales, pagos ni procesadores externos.
- Descripción, dirección y mensajes llevarán el prefijo `UGO SYNTHETIC <runId>`; las coordenadas serán valores de prueba explícitos dentro del radio TEST. No se enviarán datos de contacto por el chat.
- Antes de escribir se Guardará un snapshot/read-only de las tablas y Auth relevantes. Las operaciones sólo podrán tocar filas nuevas con predicates por `runId`/UUID; si alguna predicate puede alcanzar una fila preexistente, se abortará.
- No se modificarán usuarios existentes, perfiles, RLS, triggers, funciones, políticas, permisos ni configuración. No se aplicarán `INSERT`, `UPDATE`, `DELETE`, `TRUNCATE`, `ALTER`, `DROP` o migraciones fuera del manifiesto autorizado.
- No se escribirá en Neon para este circuito. El adaptador `NeonPixTestRepository` contiene SQL de pagos aislados, pero no se importó a una ruta de producción ni se ejecutó contra Neon.

## 4. Aislamiento y limpieza obligatorios

1. **Antes:** registrar el snapshot y los conteos baseline; verificar que los IDs sintéticos no existen y que el destino es exactamente el TEST verificado.
2. **Durante:** conservar el manifiesto de cada fila creada y las respuestas de las llamadas. No usar borrados por fecha, por contenido genérico o sin UUID/runId.
3. **Después, en éxito o fallo:** primero evaluar la cancelación canónica `cancelar_servicio` sólo si el estado y la autorización lo permiten. No borrar un servicio completado ni objetos de Storage como si fueran una limpieza automática: el harness histórico `tests/integration/client-provider-rpc-rls.test.mjs` los preserva deliberadamente.
4. Cualquier `DELETE` de mensajes, ofertas, notificaciones, eventos, pagos, servicio o perfiles requiere un manifiesto separado con tabla, columna, predicate exacto, fila esperada y autorización explícita. No se usarán `TRUNCATE`, borrados globales ni borrado en cascada no revisado.
5. La eliminación de usuarios Auth requiere un mecanismo administrativo separado y autorizado; no se asumirá que `service_role` esté disponible. Se verificará la ausencia de los usuarios sintéticos por una lectura autorizada.
6. Al finalizar se repetirá una lectura de solo lectura para comprobar cero filas de los fixtures y que el baseline no cambió. Si no se puede limpiar o verificar, se informará como fallo y no como E2E PASS.

## 5. Evidencia disponible hoy

| Nivel | Resultado | Interpretación |
|---|---|---|
| Local estático | `node scripts/assert-test-environment.mjs` PASS; 337 runtime files | Sólo referencias estáticas Supabase; no es verificación de destino remoto. |
| Local — MCP | **285/285 PASS** (`/tmp/ugo-mcp-validate-current.log`) | Contratos y mocks; no prueba Supabase/Neon ni persistencia entre isolates Vercel. |
| Local — suite raíz | **2060 tests, 2006 pass, 0 fail, 54 skipped** (`/tmp/ugo-root-test-current.log`) | Ejecución sin credenciales remotas; los skips no son pruebas live. |
| Mocks/stubs | Guardas Neon/Hive y rutas Payments: **9/9 PASS** (`/tmp/ugo-neon-guards-current.log`) | Stub de `pg.Client`/fetch: demuestra fail-closed local, no conectividad ni aislamiento real de Neon. |
| Builds locales | Raíz **PASS** (`/tmp/ugo-root-build-current.log`); Payments **PASS** (`/tmp/ugo-payments-build-current.log`) | Compilación local; no desplegado ni verificado en Vercel. |
| PGlite | Resultado histórico **21/21 PASS**, no repetido en esta pasada | En memoria; no es una base Neon real ni evidencia live. |
| Limitación pendiente | Confirmación HTTP entre isolates fríos: **no resuelta** | El manager/estado es proceso-local/isolate warm; no hay store distribuido ni garantía de single-use entre instancias. |
| Real | **Ninguna evidencia live PASS** | Supabase sigue sin acceso verificable; Neon no fue consultado; no hay E2E real ni confirmación de aislamiento de producción. |

## 6. Autorización requerida

La autorización deberá nombrar explícitamente: destino Supabase TEST verificado, destino Neon TEST verificado si se toca Neon — incluyendo el hostname exacto de `UGO_NEON_TEST_EXPECTED_HOST` o `HIVE_NEON_TEST_EXPECTED_HOST`, sin wildcard —, URL/SHA del deployment, operaciones del manifiesto, creación/eliminación de las identidades sintéticas, notificaciones/matchings dirigidos, cualquier revocación OAuth, cleanup exacto y la garantía de no alterar datos existentes. La validación local de la URL no sustituye esa verificación. Hasta que esas seis cosas estén verificadas y el usuario autorice por escrito, la respuesta operativa es **no ejecutar pruebas live**.
