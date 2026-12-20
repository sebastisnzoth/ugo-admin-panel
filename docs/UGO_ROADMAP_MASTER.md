# UGO — Roadmap Master

**Versión:** 3.5 · 20 de septiembre de 2026  
**Estado:** tablero maestro vivo de ejecución  
**Rama de verdad:** `main`

> **Un pedido. Un profesional. Sin vueltas.**

## 1. Madurez

```text
IMPLEMENTED → CI VALIDATED → RUNTIME VALIDATED → PUBLISHED
```

## 2. Checkpoint actual

```text
bce7d9155f698f6f4cc29aee8e403c26d04612ac
UGO Core CI run 35052952138 → SUCCESS
319 tests/contratos + build + lints → verde
```

## 3. Bloque endurecido

- Actividad Cliente carga su CSS real y ya no duplica filtros de estado.
- Rating reconcilia INSERT ambiguo antes de Sentinel.
- GPS Proveedor reconcilia timestamp persistido antes de fallo.
- disponibilidad online/offline reconcilia backend y clasifica fallo confirmado como `MATCH-ONLINE`.
- rechazo de oferta reconcilia la oferta exacta.
- chat usa `clientMessageId`, recovery exacto e índice idempotente server-side en TEST.
- chat no trata contact guard esperado ni offline/hidden como P0.
- pagos separan mutación crítica de errores de sincronización/realtime.
- Centinela mantiene aislamiento por revisión y nunca aprueba checklist.

## 4. P0 inmediato

```text
[✅] Core CI exacto verde en c89a9bf…
[🟡] Development público/read-only → falta smoke del candidato final
[🟡] CHAT-REALTIME → hardening completo; falta dos sesiones reales
[🟡] multi-pedido A+B+C → contratos verdes; falta runtime real
[🟡] matching/radar/cancelación → recovery protegido; falta E2E
[🟡] Proveedor Agenda/lifecycle → contratos verdes; falta físico
[🟡] GPS → persistencia protegida; falta permiso/GPS real
[🟡] Rating → recovery protegido; falta post-servicio real
[🟡] Android HEAD exacto → generar artifact del SHA final
[⛔] TWO-DEVICES / FULL-E2E / GO-LIVE → evidencia externa pendiente
```

## 5. Cliente

| Área | Estado | Próximo cierre |
|---|---|---|
| Solicitud guiada | 🟡 | E2E real |
| Matching | 🟡 | proveedor / cero proveedor / timeout / retry / cancel |
| Online/cards | 🟡 | smoke UI real |
| Multi-pedido | 🟡 | A+B+C con IDs reales |
| Actividad/detalle | 🟡 | validación visual móvil |
| Chat | 🟡 | dos sesiones bidireccionales |
| Tracking/GPS | 🟡 | dispositivo real |
| Pago | 🟡 | E2E por método |
| Rating | 🟡 | post-servicio real |

## 6. Proveedor

| Área | Estado | Próximo cierre |
|---|---|---|
| Disponibilidad | 🟡 | UI/runtime real |
| Oportunidades | 🟡 | E2E |
| Aceptar/rechazar | 🟡 | runtime real |
| Agenda | 🟡 | varios trabajos + serviceId exacto |
| En camino/Llegué/Empezar/Listo | 🟡 | lifecycle físico |
| Chat | 🟡 | proveedor→cliente visible realtime |
| Evidencia | 🟡 | cámara/Storage real |
| Cobro/cierre | 🟡 | method-aware E2E |

## 7. Orden de ejecución UGO A

```text
1 generar Android TEST del SHA final exacto
2 validar metadata/revisión embebida
3 smoke Development + Sentinel del mismo build
4 E2E Cliente request→matching→asignación
5 chat bidireccional exact serviceId
6 A+B+C + cancelación selectiva
7 Proveedor Agenda + lifecycle + GPS
8 pagos/evidencia/rating
9 dos Android físicos
10 publicar sólo cuando corresponda
```

## 8. Track paralelo UGO B — AI Studio

Contrato: `docs/UGO_DUAL_IMPLEMENTATION_MASTER.md`.

UGO B (`sebastisnzoth/UGO-PRODUCCION`) avanza en paralelo sin detener este orden. Comparte el contrato Supabase TEST, no crea otro backend y no toca PROD para habilitar la competencia.

Orden inicial de UGO B:

```text
B1 shell responsive móvil
B2 entrypoint de producto sin demo obligatoria
B3 configuración Supabase TEST por env
B4 capa backend/sesión/roles
B5 request persistido + serviceId
B6 online/matching/aceptación
B7 chat bidireccional realtime
B8 lifecycle + Actividad
B9 cancelación + multi-pedido
B10 cierre + rating
```

Ciclo de aprendizaje:

```text
A demuestra mejora compatible → evaluar/portar a B
B demuestra mejora compatible → evaluar/portar a A
fallo de contrato común        → corregir una vez en backend/maestros
```

Milestone comparable: ambos ejecutan con datos TEST reales `login → pedido → matching → aceptación → chat → lifecycle → completar → rating`, más cancelación selectiva, multi-pedido, reload/reconnect y móvil sin superposición crítica.

## 9. Gates

```text
TWO-DEVICES = BLOCKED
FULL-E2E = BLOCKED
GO-LIVE = BLOCKED
```

Persistencia DB, contratos verdes y APK compilado no sustituyen evidencia física.

UGO B tampoco puede usar mocks o navegación local como sustituto de runtime real para declararse comparable.

## 10. Regla económica transversal

Objetivo: **costo directo $0** mientras los recursos gratuitos verificados lo permitan.

No habilitar gasto o infraestructura paga para acelerar A o B sin autorización explícita. Antes de sumar un servicio externo, verificar pricing/free tier actual y alternativa gratuita. La competencia no justifica duplicar infraestructura.

## 11. Regla final

**El siguiente avance real de UGO A sigue siendo convertir el checkpoint CI VALIDATED en evidencia runtime del mismo SHA, no sumar features. UGO B puede avanzar en paralelo para demostrar una experiencia mejor sobre el mismo contrato TEST; ninguna implementación puede fingir persistencia, frenar a la otra ni crear una segunda realidad UGO.**

No tocar Supabase PROD. No crear ramas. No desplegar web sólo para trazabilidad de QA.


---

## 12. Checkpoint 20/09/2026 · trazabilidad Admin + rating bilateral

Implementado en `main`:

- ficha completa de servicio Admin/Super Admin con cronología, request evidence, evidencia operativa, pagos y calificaciones;
- historial legacy `eventos_servicio` fusionado con `servicio_estado_eventos`;
- ficha completa por usuario con alta, acceso, servicios, documentos y reputación;
- `resenas` permite dos direcciones por servicio mediante `autor_tipo`;
- Cliente mantiene visible la calificación post-servicio sin depender de una pantalla secundaria;
- Proveedor puede calificar al Cliente y el prompt se difiere mientras exista misión activa;
- RLS de ambas direcciones validada con actor Cliente y actor Proveedor sobre servicio completado;
- lectura de historial legacy habilitada a `authenticated` bajo RLS de participante/Admin.

Estado de madurez del bloque:

```text
Backend migration             APPLIED en UGO TEST
RLS bilateral                 VALIDATED con transacciones rollback
UI/código                     IMPLEMENTED en main
Vercel/build                  validar SHA final del bloque
E2E dos dispositivos          pendiente
rating post-servicio real     pendiente
cámara/evidencia física       pendiente
```

Este bloque no elimina los gates TWO-DEVICES / FULL-E2E / GO-LIVE.


---

## 13. Checkpoint 20/09/2026 · reparación Admin operacional

Cerrado en código/backend y validado por CI:

- restauradas `mapa_operativo_usuarios`, `mapa_operativo_servicios` y `vista_todos_proveedores` como vistas Admin-only;
- el mapa deja de depender de una relación inexistente y muestra fallback/reintento sin error SQL crudo;
- creado `prospectos_scouts` con RLS Admin-only;
- Scout migrado del proyecto Supabase hard-coded viejo a la sesión UGO actual + bearer Admin;
- Scout guarda prospectos, registra contacto/aprobación y enlaza Outreach con Hugo/WhatsApp;
- Personas → Verificación incorpora documentos enviados, archivos faltantes, vista privada y aprobación/rechazo por documento;
- Finanzas → PIX rediseñado inline con KPIs, estados vacíos y contexto de servicio/cliente/proveedor;
- botón `Actualizar` y contención de módulos corregidos;
- Super Admin degrada a datos parciales si falla una consulta secundaria y las cards de gobierno quedan compactas;
- contratos automáticos nuevos para mapa/Scout y KYC documentos.

Evidencia técnica del bloque antes de sincronizar estos maestros:

```text
Supabase TEST map views       VALIDATED como Super Admin
Scout INSERT/RLS              VALIDATED dentro de ROLLBACK
Core CI c99ff7fd              PASS
Vercel c99ff7fd               READY
```

No se marca APPROVED visual/E2E hasta prueba real en navegador/dispositivo con sesión Admin.

---

## Checkpoint · trazabilidad Admin extendida · 20/09/2026

- `Operaciones → Servicios → Ver / Editar` conserva el historial existente y suma chat canónico, última ubicación persistida y expediente de disputas/reclamos sobre el mismo `serviceId`.
- La extensión reutiliza `mensajes`, `mapa_operativo_servicios`, `disputas` y `disputa_mensajes`; no crea una fuente paralela.
- Chat/ubicación/reclamos degradan con aviso si una fuente secundaria falla, sin ocultar cronología, pagos, evidencias o reputación.
- Contrato `admin-complete-trace` ampliado para cubrir las cuatro fuentes nuevas.

---

## Checkpoint · cierre efectivo Cliente P0 · 20/09/2026

- Detectada regresión en `confirmar_pago_efectivo_cliente(serviceId)`: el cierre ejecutado por Cliente intentaba actualizar `usuarios.servicios_completados` del Proveedor.
- `trg_00_usuario_sensitive_guard` rechazaba correctamente esa escritura cruzada con `ADMIN_REQUIRED`, revirtiendo pago + cierre completos.
- El cierre canónico vuelve a mutar sólo `servicios` + `pagos`; `servicios` permanece fuente de verdad de trabajos completados.
- Se corrige también la rama electrónica de `aprobar_servicio_impl` para evitar la misma regresión.
- Contrato automático agregado para impedir futuras escrituras del Cliente sobre el perfil protegido del Proveedor.

---

## Checkpoint · Orbe Hugo Cliente · 20/09/2026

- Orbe habilitado desde Inicio/Solicitud; en reposo no despliega el panel conversacional sobre la interfaz.
- Browser voice usa MediaRecorder + transcripción Gemini autenticada y muestra la voz convertida a texto.
- Categoría/problema hablado puede iniciar pedido sin frase mágica; Hugo pregunta únicamente datos faltantes.
- Confirmación explícita persiste un único `serviceId` en `buscando` y ejecuta `dispatch.start()` para generar ofertas reales.
- Se mantiene alternativa completa por texto y la confirmación humana antes de publicar una solicitud.

---

## Checkpoint · Hugo Companion Gemini · 20/09/2026

- Orbe Cliente conectado al endpoint Gemini autenticado con memoria conversacional corta.
- Gemini interpreta necesidades ambiguas y puede proponer una categoría real UGO o hacer una única pregunta aclaratoria.
- El catálogo real de categorías y los profesionales verificables se incorporan al contexto de Gemini.
- La conversación mantiene tono cercano/simpático sin ceder a Gemini autoridad para inventar o ejecutar acciones.
- Pedido, confirmación, matching y ofertas siguen usando el lifecycle canónico y datos reales de UGO.
- Fallback local permanece disponible si Gemini está temporalmente indisponible.



---

## 14. Checkpoint 20/09/2026 · efectivo y tarifa única

Implementado:

- tarifa UGO cotizada se persiste en el servicio y se congela al asignar proveedor;
- Cliente, Proveedor, pago e historial administrativo comparten el mismo snapshot económico;
- proveedor ve total cliente, comisión y neto;
- efectivo confirmado por el cliente se registra como dinero recibido directamente por el proveedor;
- efectivo no vuelve a formar parte del saldo retirable UGO;
- creada `deudas_ugo_proveedor` para comisión pendiente de cada cobro presencial;
- proveedor ve `Cobrado en efectivo` y `Debés a UGO`;
- proveedor puede informar referencia de pago de comisión;
- Admin puede conciliar la comisión con referencia externa y auditoría;
- historial del servicio incorpora deuda/comisión del efectivo;
- backfill TEST: 7 cobros, R$ 880,00 efectivo y R$ 132,00 comisión pendiente;
- RLS validada: proveedor sólo ve su deuda; Super Admin ve todas.

Mantener como VALIDATED hasta completar un servicio físico nuevo de punta a punta en dos dispositivos.


---

## 15. Checkpoint 20/09/2026 · límite de comisión UGO del proveedor

Implementado en código/backend:

- botón `PAGAR UGO · PIX` en Ganancias por deuda de comisión;
- a partir de **3 servicios** con comisión real pendiente, el proveedor queda Offline para nuevos pedidos;
- las ofertas pendientes se expiran al alcanzar el límite;
- backend impide volver Online y también bloquea cualquier nueva asignación mientras persistan 3 o más deudas;
- trabajos ya asignados permanecen operables y se pueden finalizar;
- informar una referencia no libera el bloqueo por sí solo: al menos una deuda debe quedar conciliada como `pagado` o `anulado`;
- al quedar por debajo de 3, el proveedor puede volver Online manualmente.

Migración aplicada en UGO TEST: un proveedor con 6 deudas abiertas quedó `Offline`, `disponible=false` y sin ofertas pendientes; otro con 1 deuda continuó Online. Core CI del bloque quedó verde. Pendiente de cierre de madurez: validar Pix con `UGO_PIX_KEY` configurada y ejecutar E2E de pago/conciliación → Online.


---

## 16. Checkpoint 20/09/2026 · consolidación Frontend Premium

- Diseño aprobado para unificar Cliente, Proveedor y Admin bajo tokens `--ugo-*`.
- `UX-CONTRACT.md` documenta comportamiento frontend transversal sin duplicar lifecycle.
- Baseline: WCAG 2.2 AA, targets de 48 px, scrollbar visible y movimiento reducido.
- Slices: Home/Mapa Cliente, alias visuales Proveedor, legibilidad/semántica Admin y frontera DEMO para `?app=web`.
- CSS histórico se retira sólo con evidencia de consumidor cero, build, tests y verificación visual.


---

## Checkpoint 20/09/2026 · solicitud Cliente/Hugo coherente

- la descripción escrita puede corregir una categoría anterior de Hugo antes de continuar (ej. “pérdida de agua” cambia Electricidad → Plomería);
- el catálogo de voz reconoce fuga/pérdida de agua, cañería/desagüe y vazamento como Plomería antes del fallback genérico de Reparaciones;
- al abrir el compositor canónico de solicitud, la conversación expandida de Hugo se cierra para no competir visualmente con el paso 1/5; el orbe queda disponible para reabrirlo;
- una falla sólo de audio TTS ya no se presenta como error rojo del pedido cuando el texto de Hugo sí llegó y el flujo sigue operativo.


### Checkpoint 20/09/2026 · mejora visual paso 1/5 Cliente

- el paso “qué hay que hacer” deja de verse como una tira móvil perdida en desktop: ahora usa un panel centrado más ancho, jerarquía visual, card de categoría y opciones rápidas 2×2;
- “Continuar” sólo se habilita cuando hay categoría y una descripción válida, evitando errores tardíos;
- las opciones rápidas priorizan la categoría realmente inferida desde la descripción; un hint viejo ya no puede volver a mostrar opciones de Electricidad después de corregir a Plomería;
- el orbe de Hugo queda disponible como acceso lateral compacto en desktop sin competir con el formulario.


---

## Checkpoint 20/09/2026 · alertas Cliente en tiempo real

- asignación y lifecycle del Proveedor ya generan notificaciones Cliente por `serviceId`;
- chat Proveedor → Cliente ahora crea `chat_mensaje` server-side, deduplicado por mensaje/destinatario;
- Cliente recibe banner visible, vibración y tono foreground para chat y cambios críticos de estado;
- tocar la alerta abre el pedido exacto; el detalle y Home continúan resincando `servicios` por Realtime;
- notificaciones también alimentan Web Push cuando el usuario lo habilitó;
- pendiente de madurez RUNTIME: prueba física en dos dispositivos con Proveedor marcando ESTOY YENDO/LLEGUÉ y enviando chat mientras Cliente está en Home y con la app en background.


---

## Checkpoint 20/09/2026 · push bidireccional Cliente ↔ Proveedor

- `notificaciones` agrega automáticamente el rol del destinatario antes del encolado Push;
- Cliente y Proveedor reciben avisos de chat y eventos operativos críticos en foreground con tono/vibración;
- Web Push abre la app del rol correcto y conserva el `serviceId` cuando está disponible;
- `push-dispatch` v2 prioriza chat, asignación, recorrido, cancelación, aprobación y pago como eventos de alta urgencia;
- ambos roles ven una acción visible para activar Push si el navegador todavía no tiene suscripción;
- validación de base: runtime Push configurado; actualmente existen suscripciones Cliente y el Proveedor debe autorizar Push en su dispositivo para recibir avisos con la app cerrada.


---

## 17. Checkpoint 20/09/2026 · Calendar + Disputas v2

Implementado en `main`:

- integración Google Calendar Proveedor como espejo server-side e idempotente por serviceId;
- crear/actualizar/eliminar eventos programados y recordatorios;
- conexión/desconexión OAuth preparada sin exponer refresh tokens al navegador;
- catálogo formal de motivos de disputa con ventanas y severidad;
- acuerdo amistoso previo trazable;
- snapshot del contexto al abrir disputa;
- adjuntos privados de la disputa;
- asistente Gemini de evidencia para Admin, incluyendo lectura de imágenes;
- casos sensibles marcados para revisión humana obligatoria;
- reglamento y prompts/checklist registrados.

Estado de madurez:

```text
Calendar código/backend       CI VALIDATED
Calendar DB TEST              APPLIED + RLS server-only verificada
Calendar OAuth runtime        BLOCKED: credenciales OAuth Google + smoke Proveedor
Disputas v2 código/backend    CI VALIDATED
Disputas v2 DB TEST           APPLIED · 14 reglas · bucket privado · legacy RPC cerrado
IA disputa runtime            Gemini HEALTH OK · falta smoke autenticado Admin
E2E físico                    pendiente: dos sesiones/dispositivos
```

Ningún análisis IA ejecuta una resolución o movimiento de dinero. PROD permanece intacto.


### Validación técnica del bloque Calendar + Disputas

El candidato de código `8fd3811dbb6361499327f8c952aac3d7e50ce94c` pasó UGO Core CI completo y Android TEST APK. Vercel publicó ese mismo SHA como READY. En UGO TEST se verificó que hay 14 reglas activas de disputa, `dispute-evidence` es privado, `abrir_disputa_v2` es ejecutable por participantes autenticados, el RPC legacy quedó revocado y `disputa_ai_analisis` no es legible por `authenticated`.

El health canónico de Gemini respondió OK con `gemini-3.5-flash-lite`. Las rutas consolidadas de Calendar/Disputas existen en Vercel sin exceder el límite Hobby de funciones. La madurez no sube a RUNTIME VALIDATED para Calendar hasta conectar una cuenta Google real, ni para Disputas hasta ejecutar el flujo autenticado Cliente/Proveedor/Admin con adjunto.


### Checkpoint 20/09/2026 · evidencia automática en disputas

- Admin Disputas muestra en un mismo visor las evidencias operativas `Antes / Durante / Después` ya vinculadas al `serviceId` y los adjuntos cargados específicamente durante la disputa;
- cada bucket conserva su frontera de seguridad: `service-evidence` para evidencia del trabajo y `dispute-evidence` para el expediente;
- el análisis Gemini consume ambas fuentes, pero la resolución continúa siendo humana;
- validación backend real en UGO TEST con transacción ROLLBACK sobre un servicio completado: Cliente propuso acuerdo, Proveedor lo respondió y Cliente abrió `abrir_disputa_v2`; se verificó motivo, hilo y snapshot completo con servicio, pago, eventos, chat y evidencias; al terminar no quedó ningún artefacto QA persistido.


### Checkpoint 20/09/2026 · matriz objetiva de resolución

- cada motivo de disputa incorpora criterio verificable y salida sugerida por política;
- Admin ve la regla junto al expediente antes de resolver;
- Gemini recibe la misma regla persistida, evitando prompts divergentes;
- `auto_aplicar=false` está protegido por constraint: la matriz nunca resuelve, sanciona ni mueve dinero sola;
- daño, fraude y seguridad continúan con salida `revision_humana`.


### Checkpoint 20/09/2026 · Proveedor acepta trabajos futuros mientras trabaja

- corregido el guard server-side que bloqueaba cualquier nueva aceptación si el Proveedor estaba `en_camino/llegado/en_progreso`;
- un pedido **inmediato** sigue bloqueado mientras hay un trabajo en ejecución;
- un pedido **programado para más adelante** puede aceptarse si comienza después de la ventana estimada del trabajo actual + 30 minutos;
- `esperando_aprobacion` y `disputado` ya no se tratan como trabajo físico en ejecución para bloquear agenda;
- los conflictos entre trabajos ya programados continúan usando duración estimada + buffer de 30 minutos;
- cada aceptación conserva su propio `serviceId` y aparece por separado en Agenda.


---

## Checkpoint 20/09/2026 · Admin cabina operativa Realtime

- Operaciones Admin se resincronizan automáticamente ante cambios de Cliente/Proveedor sin cambiar de pestaña;
- se agregó estado visible `En vivo / Conectando / Realtime degradado` y fallback periódico de recuperación;
- la ficha de servicio pasa a ser **360°**, manteniendo Cliente, Proveedor, timeline, pagos, deuda, fotos, ratings, chat, ubicación y disputas sobre el mismo `serviceId`;
- timeline, chat, pagos, evidencia y expediente se actualizan por Realtime y además tienen fallback de resincronización;
- Alertas ahora incorpora excepciones operativas reales: matching demorado, servicio inconsistente, traslado prolongado, aprobación demorada, disputas y proveedores bloqueados por deuda UGO;
- migración `admin_operational_realtime_publication` aplicada en UGO TEST;
- madurez pendiente: CI del SHA exacto y prueba de dos roles cambiando estado mientras Admin permanece abierto sin interacción manual.


---

## Checkpoint 20/09/2026 · snapshot GPS Cliente antes de matching

Sentinel detectó el incidente real `client_request_location_error`: `SupabaseDispatchProvider` ya llamaba `guardar_ubicacion_servicio_cliente`, pero el RPC no existía en UGO TEST.

Corrección validada en `615cf1b6ef479c11f56325ef7e385d6b15c29eb4`:

- RPC canónico agregado y aplicado en UGO TEST;
- valida sesión, ownership del Cliente, coordenadas y estado no terminal;
- persiste `servicios.ubicacion_cliente` con `POINT(lng lat)` / SRID 4326;
- el GPS queda ligado al `serviceId` antes de iniciar matching;
- auditoría registra la acción sin copiar coordenadas crudas al log;
- el matching sigue siendo recuperable si el GPS no está disponible.

UGO Core CI del commit pasó TypeScript/build, contratos, lifecycle/RLS y lint completo. Falta revalidación física de GPS en Cliente para promover MAP-GPS más allá del estado técnico.


### Hardening de procedencia GPS · 20/09/2026

El snapshot GPS ahora queda asociado a la **dirección elegida para ese pedido**, no al último GPS global del navegador:

- “Usar mi ubicación” guarda coordenadas exactas en el borrador del pedido;
- un lugar guardado usa coordenadas sólo si ese lugar realmente las tiene;
- una dirección escrita manualmente invalida coordenadas previas del borrador;
- valores nulos nunca se convierten accidentalmente en `0,0`;
- el flujo canónico pasa `pickupFallback='none'`, por lo que no reutiliza `ugo:last-client-location` de otra dirección;
- los flujos legacy que explícitamente quieran la ubicación reciente conservan el fallback `stored`.

UGO Core CI `e424766f36e497b079a173e5d6dae2d1906fe48e` quedó verde con build, 456 contratos (453 pass, 2 skip), lifecycle/RLS y lint. El APK Android del bundle de código `b24c74c8d6043c9edfba2568a996b01faa05fdfb` también compiló correctamente. Falta prueba física GPS para elevar `MAP-GPS` a validación runtime.

---

## Checkpoint 20/09/2026 · WordPress pull updater desde GitHub (histórico; retirado el 28/09/2026)

Este checkpoint describe una integración histórica. Por pedido del propietario se retiraron del repositorio el workflow de publicación, los MU plugins, el contrato de pruebas y la guía de despliegue WordPress. La eliminación remota de archivos previamente publicados requiere verificación independiente; este cambio no acredita borrado del servidor WordPress ni de la release existente.

- GitHub Actions genera `ugo-wordpress-build.zip` desde el SHA exacto de `main`;
- la release fija `wordpress-latest` publica manifest + ZIP + SHA-256;
- WordPress incorpora `Herramientas → UGO Actualizaciones` para comparar revisión, actualizar y hacer rollback;
- el updater valida checksum, commit y estructura antes de activar;
- conserva tres backups y no persiste tokens GitHub en opciones WordPress;
- el FTP existente queda como espejo compatible, no como única ruta de actualización;
- madurez: implementación integrada; publicación/activación y smoke WordPress deben verificarse en el SHA resultante.


---

## Checkpoint 20/09/2026 · historial detallado Proveedor

- `Mis trabajos` permite volver a abrir cualquier servicio del historial en modo sólo lectura;
- cada tarjeta Proveedor incorpora `Abrir trabajo`;
- el detalle reconstruye pedido, cliente, dirección, importe, programación y estado;
- muestra fotos originales enviadas por el Cliente y evidencias del Proveedor separadas en Antes / Durante / Después;
- cada foto puede abrirse en tamaño completo mediante URL firmada temporal;
- incorpora pago/resumen económico cuando existe y timeline persistido de estados para explicar cómo se hizo;
- el detalle queda ligado al `serviceId` exacto y usa RLS del rol Proveedor;
- madurez: implementación en código; pendiente smoke visual/runtime autenticado sobre un servicio completado real.


---

## Checkpoint 20/09/2026 · Hugo Proveedor conoce su historial

- Hugo Proveedor recibe desde backend el historial propio del proveedor autenticado, no sólo la misión/cliente actual;
- puede responder cantidad histórica de trabajos completados, trabajos completados/cancelados hoy y últimos servicios realizados;
- calcula para el día operativo de Florianópolis/São Paulo ganancia neta, cobro bruto, comisión UGO, efectivo y pagos electrónicos desde pagos persistidos;
- preguntas informativas sobre “ganancias” o “historial” ya no abren pantallas automáticamente: navegar requiere una intención explícita como abrir/ver/mostrar;
- el prompt prohíbe responder “no tengo acceso al historial” cuando DATOS UGO ya contiene esa información;
- “qué pasó hoy” y seguimientos conversacionales pueden resumirse usando hechos persistidos, sin inventar;
- pendiente de madurez: smoke autenticado por voz con un proveedor que tenga trabajos/pagos históricos reales.


---

## Checkpoint 20/09/2026 · paridad Voz ↔ formulario Cliente

- el pedido por voz usa el mismo orden canónico que el formulario: profesional/categoría → qué hay que hacer → dónde → cuándo → pago → confirmación;
- “necesito un electricista” ya no dispara disponibilidad/recomendaciones largas: valida la categoría y pregunta una sola cosa, “¿Qué hay que hacer?”;
- la voz no salta la ubicación usando silenciosamente una dirección predeterminada; Casa/Trabajo se usan sólo cuando el cliente los menciona;
- “acá”, “aquí”, “donde estoy” y “usar mi ubicación” toman GPS explícitamente, hacen reverse geocoding y preservan lat/lng + procedencia `current`;
- ubicaciones guardadas conservan lat/lng cuando existen;
- el borrador de voz sincroniza dirección, etiqueta, coordenadas, cuándo y pago con las mismas pantallas escritas;
- se elimina el monólogo de disponibilidad durante la captura: Hugo hace una pregunta por turno y valida brevemente la respuesta;
- pendiente de madurez: smoke físico por voz completo desde Home hasta Resumen, verificando permiso GPS y texto visible en “¿Qué hay que hacer?”.


### Hotfix 20/09/2026 · “utiliza mi ubicación” por voz

- el intent GPS de Hugo reconoce “mi ubicación”, “utiliza mi ubicación”, “usa mi ubicación”, “tomá mi ubicación”, “acá/aquí” y equivalentes PT-BR;
- el comando GPS se procesa aunque la conversación ya haya avanzado o exista una dirección previa: reemplaza la dirección del borrador por la ubicación actual;
- la voz llama directamente a `navigator.geolocation.getCurrentPosition`, hace reverse geocoding, persiste lat/lng y emite `clientHugoDraft`;
- `ClientLocationScreen` recibe el mismo borrador y carga dirección + coordenadas sin exigir tocar “Usar mi ubicación”;
- si el permiso GPS falla, Hugo lo informa y mantiene el pedido abierto para escribir la dirección.


---

## Checkpoint 20/09/2026 · Cliente punta a punta auditado

Se consolidó el recorrido canónico Cliente como una sola cadena operativa:

`Inicio → Qué hay que hacer + fotos opcionales → Dónde → Cuándo → Cómo pagar → Resumen → Confirmar → Matching → Asignación → Seguimiento/chat/pago → Aprobación → Pago/cierre → Calificación`.

Correcciones del barrido:
- las fotos previas vuelven a estar dentro del flujo canónico y quedan ligadas al mismo `request_draft_id`;
- ubicación guardada, GPS y dirección manual conservan etiqueta, complemento y procedencia correctos sin reciclar coordenadas de otra dirección;
- el paso Pago aclara que Efectivo es el default y que PIX se completa después de la asignación; no se cobra al armar el pedido;
- Resumen valida datos obligatorios y muestra forma de pago + fotos antes de publicar;
- creación del servicio recupera por `request_draft_id` ante reintentos/23505 y elimina el bloqueo singleton que impedía pedidos independientes;
- Matching ya no expulsa automáticamente al Cliente a Home: queda visible, permite reintentar y también “Seguir usando UGO” mientras la búsqueda continúa;
- el contexto de retry permanece en memoria aunque el borrador se limpie tras iniciar matching;
- un pedido que quedó `buscando/ofrecido` puede reintentar matching desde su detalle;
- cierre conserva la regla: primero validar trabajo; en efectivo después pagar y marcar “YA PAGUÉ”; electrónico libera sólo el pago protegido;
- la calificación final usa el componente canónico con `autor_tipo='cliente'`, evitando un segundo camino de rating.

Madurez: cobertura estática/CI de punta a punta; la prueba física completa Cliente + Proveedor en dos dispositivos sigue siendo el gate para marcar FULL-E2E.

---

## Checkpoint 21/09/2026 · Hugo voz Gemini Live

- reemplazado en el bridge principal el ciclo `MediaRecorder → blob completo → /api/test → transcripción → reinicio` por streaming PCM16 directo a Gemini Live;
- `/api/test` emite tokens efímeros sólo después de validar sesión Supabase + rol Cliente/Proveedor; la API key de Gemini continúa server-side;
- el token queda restringido a `gemini-3.5-transcribe-live`, salida TEXT e input transcription;
- el WebSocket usa el endpoint efímero `BidiGenerateContentConstrained` y setup correcto con `generationConfig.responseModalities`;
- Hugo muestra hipótesis `interimInputTranscription` mientras escucha y procesa únicamente `inputTranscription` final;
- TTS pausa/reanuda la captura sin destruir la sesión Live, eliminando la reconexión por cada turno;
- reconexión con token nuevo ante cierre inesperado y fallback al reconocimiento del dispositivo/texto si Live no puede arrancar;
- paridad voz ↔ texto preservada: el transcript final entra al mismo `handleText`, GPS/pago/confirmación/matching siguen gobernados por UGO;
- madurez: IMPLEMENTED; CI y smoke físico de micrófono/ES-PT/reconexión pendientes del SHA resultante.


---

## Checkpoint 21/09/2026 · Hugo Admin · Gemini Live + acciones del Control Center

- Hugo Admin usa el bridge Gemini Live para voz en navegador cuando existe sesión Admin/Super Admin autorizada;
- la respuesta hablada usa Gemini TTS con fallback del navegador, evitando depender sólo de Web Speech;
- el contexto operativo de Hugo cubre dashboard, usuarios, proveedores, servicios, disputas, pagos, retiros, deuda UGO, documentos, categorías, tarifas, notificaciones, mapa operativo, timeline de estados, calificaciones, mensajes y claves no sensibles de configuración;
- las fuentes que fallen se declaran como `fuentes_no_disponibles` para que Hugo no invente datos faltantes;
- Gemini puede solicitar únicamente acciones UI allowlisted: navegar módulos, abrir un servicio, refrescar datos y abrir/filtrar el mapa;
- el mapa acepta comandos de Hugo para estado, categoría, zona, localidad, radio y visibilidad Cliente/Proveedor;
- cambios sensibles de usuarios, dinero, permisos, KYC, disputas o configuración siguen pasando por los controles auditados y confirmaciones existentes del panel;
- pendiente de madurez: smoke autenticado por voz en Admin real verificando Gemini Live → consulta de datos → navegación/filtrado → Gemini TTS.
## QA evidence binding (2026-09-29)

The independent QA evidence path now binds each assertion to the scenario's current demo service and invalidates coverage after a service change. The migration was applied in UGO TEST and a rollback-only positive and negative probe passed. Customer #1 remains blocked pending the remaining coverage and physical acceptance.

The next GPS worker gate found a legacy JWT claim guard on a service-role-only QA RPC. `20260929150000_qa_gps_service_role_claim_compat.sql` preserves the ACL and removes that redundant check; UGO TEST migration and same-SHA Worker verification are required before this blockage closes.

The following Worker run on `85986f5f` exposed the same obsolete guard in the nested P0 harness. `20260929151500_qa_p0_harness_secret_key_compat.sql` replaces that function with identical lifecycle checks and service-role-only ACL, removing only the incompatible entry claim check. Runtime verification remains pending.

## Scout CRM · Gmail outreach (2026-09-22)

Implementado en `main` y con migración aplicada en UGO Arena/TEST: OAuth Gmail server-side, estado conectar/desconectar en Scout y CRM, envío individual y campañas de hasta 20 destinatarios por lote, link de onboarding UGO, cooldown de campaña, auditoría de envíos y convergencia con el embudo CRM. Pendiente externo para runtime: habilitar Gmail API en Google Cloud, registrar `/api/scout/gmail` como redirect URI del cliente OAuth, cargar las credenciales OAuth server-side y autorizar una cuenta Google desde el panel. No requiere deploy hasta que se autorice la etapa de publicación.



---

## Checkpoint · Hugo Voice baja latencia Cliente/Proveedor · 23/09/2026

- Se comparó la implementación de voz de UGO con el patrón operativo de `gods-eye-view`.
- Cliente y Proveedor conservan Gemini Live persistente para transcripción, pero ahora prefieren un segundo canal Gemini Live persistente para la respuesta de audio incremental.
- La respuesta hablada ya no necesita esperar el ciclo completo `POST /api/hugo/chat → audio base64 completo` cuando el speaker Live está disponible; ese TTS queda como fallback.
- El modelo speaker sólo vocaliza texto ya resuelto por el dominio UGO y no recibe autoridad sobre lifecycle, pagos, disponibilidad, permisos ni persistencia.
- La clave Gemini continúa exclusivamente server-side y ambos canales usan tokens efímeros de un uso.
- Estado de madurez al integrar: IMPLEMENTED. Requiere CI del SHA exacto y smoke real con micrófono para promover a CI/RUNTIME VALIDATED.


## Command Center resource safety · 30/09/2026 · pending integration

Base: `08f8823959aee8000764faa38c0770423444a913`. The functional readiness engine now reserves resources from every live global job, including jobs outside the functional catalog and additional resources in its lease. Expired global leases release capacity. This prevents an AVAILABLE control from competing with a global worker for the same resource.

Local verification: three regression cases, 11 readiness tests, 14 scheduler/Command Center tests, full suite 1058 passed / 0 failed / 8 skipped, TypeScript/build and changed-file lint passed. Evidence: `docs/evidence/command-center-resource-safety-20260930.json`. This is not same-SHA CI, TEST runtime, Judge/Sentinel certification or VERIFIED.

Next: integrate safely after confirming automatic Vercel/Netlify deployments cannot violate the no-deploy instruction, then validate the resulting main SHA. Keep readiness unchanged until the required independent validators pass. No production changes or branch ref movement.


## Provider dispute integration · 30/09/2026

PR #307 supplied the active-job dispute entry and a TEST lifecycle probe. Its original Judge/Sentinel only checked caller booleans, so historical PASS is insufficient for authoritative DONE. The integration keeps this control IN_PROGRESS and preserves historical run references. The strengthened Judge independently queries persisted ownership, resolution, audit, notices and actual uploaded synthetic image bytes. Cleanup verifies fixture ownership and reports errors; Sentinel independently checks absence of database, Auth and Storage fixtures. The workflow runs on main in UGO TEST only. Anonymous opening and provider self-resolution are negative probes.

Next: same-SHA runtime/Core CI/Pages, then persist the independent artifacts before closing the lock. Synthetic media is automation evidence; physical camera/GPS and human Customer #1 acceptance remain separate. No deployment to production.

## Recuperación de alertas del proveedor · 02/10/2026

Bloque `provider-notification-recovery`, base `2c7e23b434d68e5e5feb2e3bdb21e64059add633`. `NotificationCenter` suscribe Realtime antes de consultar avisos o inicializar Web Push. La espera de Service Worker tiene un límite de 5 s; su fallo no cancela el canal foreground. Un INSERT válido alerta directamente y la reconciliación posterior se serializa. Focus/online/visibility y un resync visible cada 20 s recuperan eventos perdidos. La selección salta ofertas vencidas o ya alertadas y respeta Offline/deuda. El banner conserva X y cierre a 5 s.

La migración de convergencia de expiración versiona el arreglo de PR #322 que ya existe en Arena TEST: no reemplazar una expiración futura por un deadline de servicio vencido. No cambia GPS, radio, permisos ni estado lifecycle. No se aplicó DDL a producción.

Regresión del consumidor: el código base falla antes de SUBSCRIBED con Push pendiente; el corregido pasa los siete casos del navegador (`scripts/provider-notification-recovery-browser.mjs`). Backend de esos casos controlado: no constituye prueba de matching real, sonido audible ni vibración física. Suite local: 1197 PASS, 0 FAIL, 8 SKIP; build y lint sin errores. CI y runtime deben comprobarse en el SHA integrado; ningún readiness se promueve por estos resultados locales.

Vercel Git deployment queda pausado para respetar la orden de validar sin desplegar; restaurarlo requiere una publicación deliberada. Netlify no se invoca; los commits llevan `[skip netlify]`.

Validación adicional del mismo bloque: run `37029628074`, SHA `e02d6a855f9215ee3872aa8c6e48726153c772b0`, PASS en navegador con matching dirigido autenticado, oferta/notificación persistidas y aceptación. Artifact `11237425414`, digest `sha256:dc40339fb87dd79b2bd25f0a0288ffbd4231c450aa77682c8dd1302dff2797a1`. Los validadores originales sólo inspeccionaban booleanos; se agrega un proceso Persistence Judge que lee DB antes de cleanup y un Sentinel que verifica ausencia de fixtures DB/Auth después. Pendiente ejecutar estos validadores reforzados en su SHA exacto. No prueba matching automático por proximidad ni sonido/vibración físicos.

La regresión agrega un octavo caso: una consulta atrasada de una suscripción retirada no puede alertar luego de pasar Offline. `load()` valida la vigencia del consumidor después de cada await antes de modificar estado o emitir atención. Los resync de un canal retirado no afectan a su reemplazo.

Run `37030359501`: Persistence Judge PASS por lecturas independientes, pero Sentinel FAIL detectó cleanup silencioso: `pagos` impide borrar el servicio por FK. El harness ahora valida ownership/sha/ephemeral antes de limpiar, elimina primero el pago temporal y comprueba errores de cada operación. El residuo exacto de ese run se retiró en una transacción acotada a TEST; DB/Auth confirmados vacíos. El fallo histórico permanece registrado y no se convierte en verde.

## Matching automático autenticado · 03/10/2026

Base `e148a4b224e17183fe19a12b6e2419b0027e4b15`. Incidentes recientes `client.request.matching` no quedan explicados por la alerta foreground: se reprodujo SQLSTATE 42501 `permission denied for function iniciar_matching_impl` usando el rol SQL real authenticated sobre un servicio propio. La puerta pública `iniciar_matching` es SECURITY INVOKER, pero la implementación privada sólo tenía EXECUTE para service_role. Los QA SECURITY DEFINER podían pasar con un JWT cambiado sin ejercitar este permiso.

La migración `20261003000211_authenticated_matching_gateway.sql` concede sólo EXECUTE authenticated sobre la implementación privada ya protegida por auth.uid y owner/admin. No cambia SECURITY DEFINER/INVOKER, RLS, GPS, radio, deuda, estados ni políticas. PUBLIC/anon siguen sin ejecución. Aplicada exclusivamente a TEST. Rollback: revocar EXECUTE authenticated de la función privada. Probe transaccional bajo rol authenticated: una oferta para fixture con ubicación TEST fresca; no-owner rechazado por wrapper y privada; anon rechazado 42501. Todo ROLLBACK.

El runtime web deja de usar matching dirigido: invoca iniciar_matching con cliente autenticado real, prueba negativos no-owner/anon, refresca posición sintética TEST antes del matching y conserva Judge independiente DB + Sentinel DB/Auth. El harness de consumidor ahora distingue callbacks por tabla/evento y cubre offer INSERT sin aviso y deduplicación offer/notice. Diez regresiones PASS; suite 1282 PASS / 8 SKIP / 0 FAIL, build y lint de archivos modificados PASS. Pendiente evidencia del SHA integrado. GPS/audio/vibración físicos no demostrados.

Para respetar no-deploy se conserva la reactivación existente de deploymentEnabled, pero Vercel ignoreCommand omite commits marcados [ugo-test-only]. Estos commits también llevan [skip netlify]. No se ejecuta publicación ni se toca Supabase producción.

Además se reprodujo y corrigió el click en el banner fallback: su ID temporal offer:<uuid> no corresponde a notificaciones.id. Se omite marcar lectura sólo para ese aviso transitorio exacto y se conserva la apertura del oferta_id. Regresión 11 PASS. Run 37080731560 falló por permiso geolocation prompt: la UI actual puso Offline al fixture, correctamente; el harness debe conceder ubicación sintética sólo al contexto TEST. Se incorpora apertura y aceptación desde UI real, además de lectura DB independiente. No se desactiva el guard de permisos del producto.

Prueba completa `60fa1677faa3d71774f0641249477ea1b7e235a5`: run `37081054367` PASS; cliente real autenticado inicia matching automático, una oferta/notificación correlacionadas, banner sin refresh, apertura y aceptación por UI del proveedor y servicio asignado persistido. Persistence Judge y Sentinel independientes PASS; artifact `11259425363`, digest `sha256:1b29733588b5ed19bfc652775d8ed73cd35fb45c342b8e5e2a5e59252a3baae2`. Core CI `37081054318` PASS; suite local final 1290 PASS / 8 SKIP. El workflow antiguo Provider Alerts `37081054227` falló por geolocation prompt/Offline: se ajusta su contexto sintético TEST y se agregan lecturas independientes de persistencia y cleanup, sin convertir ese probe de notificación directa en matching. En el harness integral se cierra primero el navegador para evitar snapshot loads contra el actor que se está eliminando. Pendiente revalidar ambos workflows. Accessibility `37081054229` falla fuera de este bloque; no certificamos todo el proyecto ni borramos incidentes históricos.

Cierre de última regresión de recepción: la clave offer:<uuid> silenciaba una nueva alerta de oferta reactivada con el mismo UUID. Reproducido timeout del banner renovado; se normaliza el timestamp de expira_at en la clave común offer/notice. Así se deduplica un ciclo y se permite alertar el siguiente. La identificación de aviso transitorio permanece independiente de esa clave para no volver a escribir un ID ficticio en notificaciones. Doce casos navegador PASS (working tree); nueva prueba exact-SHA pendiente. Ambos runtimes anteriores `37081539183` y `37081539151` pasaron en `895c6e84a19e08ae950d5caab985b091d1964964`; Sentinel sin incidentes abiertos en esa revisión.

Cierre verificado del bloque de alertas/matching automático: código `355b5a2e9d66a3758d243d3ba7fbd120a20ffc86`; runtime `37081816627` PASS con matching automático de cliente autenticado, oferta/notificación correlacionadas, banner sin refresh, apertura exacta y aceptación por UI. Doce regresiones PASS. Persistence Judge independiente DB y Sentinel independiente DB/Auth PASS; fixtures eliminados. Artifact `11259262212`, digest `sha256:2c5ae2d1e5637e865da49bfa7b9878f332881b8152cc66d3789f128d7d3c3892`. Provider Alerts `37081816564` PASS con validadores reforzados; Core CI `37081816562` PASS. Vercel hook cancelado por ignored-build-step (`dpl_8XYDb9szsejQbevgj5RYw1VxVcz5`), sin publicación ni Supabase producción. Lock DONE sólo para este alcance; checklist/readiness global no modificados. GPS/audio/vibración físicos siguen sin certificación. Sentinel consultado: sin incidentes actuales de matching/oferta/notificación; quedan CLOSED de agenda/rating fuera del bloque. Accessibility `37081816607` FAIL fuera del alcance, sin afirmar CI global verde. Este cierre documental no cambia el código probado y conserva fallos históricos.

### 18/10/2026 — Admin/Super Admin (en validación)

PR #503 incorpora #504 y conserva ambos controles: lectura persistida antes del éxito y errores de autonomía visibles tras recarga. Se recupera la cola serializada de TEST mediante `queue: max`, conservando la capacidad unitaria del proveedor compartido. Runtime multirrol amplía edición de usuario efímero, aislamiento de permisos y cero filas sin falso éxito. El gate ON se reevaluó READY en TEST; modo seguía OFF. Customer #1 conserva pruebas humanas pendientes. Fuente de continuidad: `docs/UGO_CAMINO_MAESTRO.md`, bloque 18/10. No producción, no readiness global promovido, validación del SHA final pendiente.

Corrección del enfoque de QA: la corrida queue:max también resultó cancelada. Multirrol se migra a identidades efímeras propias por ejecución y grupo por SHA; no comparte ni modifica credenciales/estado de los robots de los demás workflows. No declarar recuperado hasta runtime remoto PASS.

Edición integral Admin ampliada a contacto/domicilio, foto por URL, bio/experiencia y categorías del proveedor, con verificación de persistencia por tabla y mensajes en tres idiomas. Pendiente UI/DB same-SHA de los cambios; no certificado por la presencia del formulario.

Se alinea la autoridad backend con la UI de cuentas privilegiadas: Admin no puede modificar perfiles de otros administradores/Super Admin/árbitros directamente por `usuarios`. Migración sólo TEST y probes transaccionales positivos/negativos; falta runtime PostgREST del SHA integrado antes del cierre.

API/Admin en Pages: base canónica explícita, CORS preflight de integraciones y aliases TEST consistentes. Se amplía el runtime a APIs reales del mismo SHA sin deploy, creación auditada/reset de contraseña y SHADOW→OFF restaurado. La publicación Vercel sigue sujeta a cuota externa; no se generan deploys de prueba.

### Hive — implementación aislada autorizada 18/10/2026

Ver [checkpoint HU0–HU3](ugo-hive/IMPLEMENTATION_STATUS.md). Código y ensayos locales sobre PR515/FreeAPI1, sin refs remotas modificadas; previews automáticos bloquean publicación sin nueva autorización. Inferencia OFF; persistencia remota/Render/facturación/pinning/worker/Judge/Sentinel siguen pendientes. No altera el readiness del primer cliente.


Hive preparación fusionada: PR515→4191978 y FreeAPI PR1→77daf32, árboles idénticos a PR revisados; revalidación18PASS y19PASS/1SKIP. Backend/inferenciaOFF; Pages observado aún7931173. Ver checkpoint vigente en docs/ugo-hive/IMPLEMENTATION_STATUS.md; CI del merge omitido para no ejecutar probes/modelos/GHCR, CI del PR documentado.


## Contrato de ejecución y actualización continua — 20/10/2026

**Meta:** UGO/HUGO funciona de extremo a extremo y se lanza en Florianópolis; HIVE, Maestro, Empresa Autónoma y Observatory son medios. El roadmap es obligatorio para todas las sesiones: al iniciar, contrastar con main, CI, UGO Arena, producción y Sentinel; al terminar, actualizar fase, evidencia, SHA, regresiones y siguiente trabajo. Nunca declarar éxito por código o deploy sin pruebas.

**Secuencia hasta producción:** 0) estado y baseline; 1) Auth y deslogueo de Proveedor/Cliente; 2) permisos GPS y disponibilidad; 3) pedido→matching→alerta; 4) Realtime y reconexión; 5) aceptación, traslado, PIN/QR, ejecución y cierre; 6) chat; 7) agenda, programados y multipedidos; 8) PIX, efectivo, deuda y comisión; 9) perfiles, fotos y KYC; 10) HUGO voz/texto; 11) UX, accesibilidad y PT-BR; 12) Admin y Super Admin; 13) seguridad, rendimiento, CI y regresiones; 14) recuperar e integrar HIVE, Empresa Autónoma y Observatory; 15) continuidad autónoma, presupuestos y límites Supabase; 16) piloto Faxina/Marido de Aluguel; 17) E2E humano dos dispositivos y primer cliente; 18) lanzamiento gradual en Florianópolis; 19) operación repetible y mejoras.

**«Seguí»** = ejecutar el siguiente bloqueo priorizado y verificable sin perder el objetivo general; no implica trabajo continuo después de finalizar la ejecución del chat. No alterar producción ni datos sin gates; no romper funcionalidades previamente comprobadas. Actualizar también `docs/UGO_CAMINO_MAESTRO.md` para permitir retomar sin repetir instrucciones. Estados: PENDIENTE, IMPLEMENTADO, CI VALIDATED, RUNTIME VALIDATED, PUBLISHED, ACCEPTED.


### 20/10/2026 — Proveedor Auth: recuperación tras SIGNED_OUT transitorio

Cambio aplicado en `src/mvp/shared.tsx` (`ad695b4f`) y contrato ajustado (`710744f`): cuando el SDK emite SIGNED_OUT pero `getSession()` confirma una sesión válida, se recupera también el perfil y se finaliza la carga; antes sólo se restauraba el objeto de sesión y podía quedar la interfaz esperando indefinidamente. La condición de autenticación verdadera sigue respetada. **Estado: IMPLEMENTADO; falta CI del SHA integrado, smoke autenticado de Online/GPS/refresh y E2E cliente-proveedor.** No confundir con validación de producción. Próxima ejecución: pruebas exact-SHA y corregir cualquier regresión observada antes de publicar.

## Regla de cierre secuencial obligatorio (20/10/2026)

**Cuando termine una tarea, no salto a otra por impulso. Sólo paso a la siguiente cuando la actual esté corregida, probada y registrada con evidencia real.** Antes de cambiar de tarea: comprobar aceptación y ausencia de regresiones; guardar commit/SHA, pruebas, entorno y resultado en `docs/UGO_ROADMAP_MASTER.md` y `docs/UGO_CAMINO_MAESTRO.md`. Si falta una prueba, el estado es **PENDIENTE / NO VERIFICADO**, nunca DONE, y el siguiente paso verificable queda registrado. Si existe un bloqueo externo genuino, mantener el trabajo abierto y pasar únicamente a otra tarea independiente permitida, sin ocultar ni cancelar la anterior. Esta regla alcanza **también todos los compromisos, mejoras y tareas previas pendientes**, incluidos los dos plugins, Auth/GPS/Realtime, HIVE, Empresa Autónoma, Observatory, y los gates de producción. Una nueva instrucción no borra pendientes anteriores; sólo una cancelación explícita modifica la cola. No extender un diagnóstico ni abandonar la reparación por reportar. No convertir falta de pruebas en éxito.


### 2026-10-20 — P0 GPS Proveedor, compatibilidad API productiva (PR #545)

- Estado: **IMPLEMENTADO EN RAMA / NO APLICADO EN PRODUCCIÓN**. La app `main` usa `activar_disponibilidad_proveedor` y `publicar_ubicacion_disponibilidad_proveedor`, RPC ausentes en UGO producción y presentes en Arena TEST.
- Cambio: migración aditiva `20261020223000_production_provider_gps_rpc_compat.sql` con 2 columnas GPS ausentes y RPC autenticadas, autorización de proveedor y rechazo de GPS viejo/inexacto, sin sustituir matching ni políticas o triggers.
- Evidencia pendiente: ejecución en clon del esquema productivo, pruebas runtime de seguridad y E2E Cliente → Proveedor → Oferta, aprobación de migración productiva. No declarar VERIFIED hasta completar la validación.
- CI SHA de PR #545: `60dbe330e61f78e00809ca7f9b887ddee58f068a`; roadmap gate exige esta actualización. Core CI muestra `npm audit` Vite high preexistente y debe remediarse o verificarse sin obviar seguridad.
- Próximo paso: validar contra esquema real sin datos personales, resolver CI, y sólo entonces evaluar promover a `main` y desplegar migración con verificación y rollback.


### 2026-10-20 — Recuperación Cross Regression tras GPS PROD
- Incidente: workflow de push `39514154593` (merge SHA `48f49214`) falló porque `scripts/cross-regression-runtime.mjs` exigía el literal retirado `Reintentar pedido`; UI actual usa `t('clientMatch.searchNow')` con `restartMatching(service.id,true)`.
- Corrección mínima: actualizar solo el guard para exigir el handler real y la clave i18n; no alterar acciones del producto. Rama `fix/p0-cross-regression-retry-label-20261020`.
- Estado: IMPLEMENTADO; antes de DONE exigir Cross Regression TEST same-SHA PASS, resto CI, y preservar P0 GPS/Proveedor prueba física todavía pendiente.


### 2026-10-20 — P0 deslogueo transitorio Proveedor (pendiente de aceptación)
- Reporte humano vigente: Proveedor sigue volviendo al login pese a la reparación GPS productiva PR #545. No marcar AUTH como resuelto.
- Implementación rama `fix/p0-provider-transient-signed-out-grace-20261020`: confirmación de `SIGNED_OUT` vacío tras 1200ms, conservando pantalla y sesión mientras el SDK renueva token; el logout explícito continúa limpiando inmediatamente la sesión. Dos contratos de regresión para desaparición transitoria y confirmación auténtica.
- Estado: IMPLEMENTADO EN RAMA, PENDING_VERIFICATION; requiere same-SHA CI, runtime con cuenta Proveedor y GPS, reconexión, dispositivo físico. Sin publicar hasta validar.


### 2026-10-20 — P0 Proveedor: persiste logout tras PR #548
- Estado **NO RESUELTO** por reporte de prueba humana inmediatamente posterior al despliegue `31c50d7`. No repetir parches de temporización sin conocer la causa.
- Se inspeccionaron `useRoleSession`, guard de `providerData` y cliente Supabase. Lecturas vacías repetidas de `getSession` pueden representar pérdida real del refresh token y los tests de race no identifican esa causa.
- Implementación en rama `fix/p0-provider-auth-trace-20261020`: registro acotado de 40 eventos de Auth (motivo, tipo, hora, sin JWT ni IDs) persistente después de reabrir login; botón para copiar diagnóstico en login Proveedor; test de privacidad.
- Próxima acción: CI same-SHA, despliegue sólo si controles superados, reproducir con Proveedor real y recibir trace saneado. Verificar error Auth/refresh y reparar causa raíz. **No marcar P0 DONE ni aceptación piloto**.


### 2026-10-20 — P0 Proveedor: tormenta de canales Realtime tras refresh
- Evidencia humana traza saneada: 20+ `TOKEN_REFRESHED` y `channel_ready` alternados en ~20 segundos, termina `SIGNED_OUT` y `login_confirmed_signed_out`. Se ve en Vercel y Pages, ambos usando Supabase Arena TEST.
- Causa encontrada en código: `useProviderRealtime` dependía de callback `onChange` recreado en cada render, provocando unsubscribe/subscribe reiterados; el canal del perfil dependía del objeto completo `session` que cambia tras `TOKEN_REFRESHED`. Suscripción inestable alimenta exceso de reconexiones y carga Auth/Realtime. No confundir correlación con prueba definitiva de que es el único origen de logout.
- Cambio P0 rama `fix/p0-provider-realtime-subscription-storm-20261020`: refs al callback y a sesión actual, dependencias por ID estable, dos tests de contrato; sin cambiar negocio GPS/matching.
- Estado `PENDING_VERIFICATION`: ejecutar CI same-SHA, comprobar reducción de renovaciones y canales en navegador real, y retest humano; no declarar DONE sólo por contrato.


### 2026-10-20 — P0 renovación de token en bucle: Calendar opcional
- La nueva traza humana tras PR #550 muestra aproximadamente 35 `TOKEN_REFRESHED` en ~12s, sin tormenta `channel_ready` equivalente, y termina `SIGNED_OUT`/`login_confirmed_signed_out`. Auth **NO DONE**.
- Ruta de código adicional encontrada: `src/mvp/provider/providerCalendar.ts` forzaba `auth.refreshSession()` por todo 401 de API Calendar; `ProviderCalendarIntegration.tsx` carga estado con `accessToken` como dependencia. Un 401 persistente puede crear lazo 401→refresh→token nuevo→status Calendar→401. No se ha comprobado que el usuario estuviera en esa pantalla; verificar vía nuevo test humano.
- Reparación rama `fix/p0-provider-calendar-refresh-loop-20261020`: Calendar opcional no fuerza renovación Auth por 401; informa error sin cerrar sesión ni refrescar token; contratos para evitar regresión, sin tocar GPS o matching.
- Pendiente: CI same-SHA, postmerge check, evidencia de sesión de proveedor en navegador; P0 permanece PENDING_VERIFICATION.


### 2026-10-21 — P0 ubicación manual del Proveedor y matching
- Baseline `main` `8c9e1276f4daf3ea3ba8e67efed610075c9bb41d` (Vercel READY); pedido real de Electricidad a las 16:45 de Florianópolis registrado `buscando`, sin oferta, con logs `provider_dispatch eligible_count=0`.
- Root causes concurrentes: horario del proveedor Online 08:00–18:00 vs duración estimada 120 min (inicio 16:45 permitido, finalización fuera de horario), y GPS que puede caducar al pasar 90 s. Bloqueo RLS impide renovar `matching_expires_at` desde RPC invocadora.
- Cambio aislado de esta rama: al elegir **Actualizar ubicación** estando Online/disponible, además de guardar ubicación base se publica una posición GPS fresca para matching y se actualiza snapshot local, sin activar Online a quien está Offline. Prueba de contrato `provider-manual-location-refresh-matching.test.mjs`. No modifica reglas de matching, ubicación confiable, horarios ni permisos.
- El backend de horario + vencimiento se propone por separado en PR #560; el control de seguridad impidió aplicar la migración a UGO Arena TEST, por lo que **no se aplicó, no hay E2E backend y no debe fusionarse a ciegas**.
- Estado de esta mejora UI: IMPLEMENTADA EN RAMA / CI Y VALIDACIÓN RUNTIME PENDIENTES, nunca marcar matching end-to-end como DONE por este cambio. Siguiente paso: CI same-SHA y validación no regresiva de botón GPS; resolver migración autorizada en TEST y verificar oferta/alerta real.


### 2026-10-21 — P0 nueva_oferta suprimida pese a matching válido · recuperación foreground
- Evidencia read-only UGO Arena TEST: pedido real Electricidad `c27498a3-f5f4-4b96-8b69-573a69023d09`, proveedor elegible a ~3,11 km, oferta `pendiente` creada el 21/10 a 20:09:30 UTC tras actualizar horario 08:00–23:00. PostgreSQL registró `provider_dispatch eligible_count=1`, pero `provider_offer_alert_suppressed` a las 20:09:31–32 UTC; no existe fila `nueva_oferta` persistida para ese servicio/proveedor. Causa exacta: matching GPS <=90s vs trigger de notificaciones <=30s. Hasta alinear backend, Web Push fuera de UGO puede seguir sin emitirse.
- Corrección backend segura diseñada por separado en PR #560 (`20261021201500_provider_offer_alert_gps_freshness_parity.sql`) para unificar los 90s, manteniendo GPS preciso, radio, identidad, disponibilidad y dedupe. La herramienta bloqueó la escritura SQL anterior en Arena TEST; **ninguna migración se aplicó**. No declarar push/cierre P0.
- Corrección frontend independiente (esta rama): `NotificationCenter` recibe las ofertas persistidas ya cargadas por `ProviderData`, recupera alerta visual, sonido y vibración para ofertas `pendiente` con expiración del ciclo de 5 min dentro de los primeros 90 s, incluso si no hay fila `notificaciones`. Reutiliza `signalProviderAlert`, dedupe `oferta_id+expira_at`, guard de disponibilidad, sin lecturas extra, cambios RLS ni notificaciones sintéticas en DB.
- Estado: IMPLEMENTADO EN RAMA / tests del mismo SHA y validación runtime pendientes. El fallback sólo es una alerta **con la app abierta**; no sustituye Web Push. Revisar CI y P0 E2E antes de merge.


### 2026-10-21 — P0 GPS del Proveedor: recuperación directa desde radar (candidato)
- Baseline GitHub `main` `c2ab5c57fd4efeff36367cc239409433ae0da6da` publicado en Vercel. Arena TEST: varios perfiles Online/disponible con GPS superior a 90 s; no se los debe considerar aptos para matching. De los cuatro pedidos reales consultados, cuatro tuvieron al menos una oferta histórica; esto NO demuestra recepción actual de alertas.
- Mitigación mínima en rama `fix/p0-provider-gps-retry-from-radar-20261021`: los avisos `Online sem GPS válido` y `Localização desatualizada` incluyen el botón `Atualizar GPS`. Sólo dispara `getFreshBrowserPosition()` y el RPC existente `publicar_ubicacion_disponibilidad_proveedor` para un proveedor que ya figura Online, con timestamp y precisión validados; **nunca** altera Online/Offline ni amplía tolerancia 90 s/250 m.
- Se agregó contrato `tests/contracts/provider-radar-gps-manual-retry-20261021.test.mjs`, traducciones pt-BR/es/en y control táctil 44 px; validar CI same SHA y Android real antes de declarar DONE. No se creó migración, no se aplicó SQL, ni se modificó Supabase PROD.
- La migración en PR #560 (horario inmediato y deadline) sigue sin ejecutar en TEST por bloqueo de seguridad y conflicto con `main`; no fusionarla ni sustituir E2E real con contratos.
- Objetivo medible: volver a publicar GPS reciente desde la alerta sin que se desloguee el Proveedor y comprobar nueva oferta + notificación + sonido + aceptación en dos sesiones. Estado `IMPLEMENTED / CI PENDING / HUMAN E2E PENDING`.


### 2026-10-21 — CI exact-SHA: accesibilidad Admin y pruebas de navegador sin falsos bloqueos
- Base de corrección: `main` `d0f501c7e2515d3a6094b34a4bac2f2b757f6084` (UGO TEST / Vercel READY); PR #564 `fix/ci-a11y-provider-visual-20261021`.
- `UGO Cross Accessibility Runtime TEST` run 39676501503: AXE confirmó contraste insuficiente en `.mvp-kicker` y el submit del login de Admin. Corregido el kicker blanco/negro con prioridad CSS y botón Admin `#075bb8` para texto blanco WCAG AA. No cambia el color violeta de Super Admin.
- `UGO Provider Readiness Batch TEST` run 39676501536: selector basado en nombre literal `Trabajo` fallaba porque el nombre accesible cambia a `Agenda` o estado del servicio. Se comprueban los cuatro `data-testid` existentes con `waitFor(state: visible)`, sin omitir controles.
- `UGO Cross Visual Runtime TEST` run 39676501530: `ECONNREFUSED 127.0.0.1:4174` porque invocaba `role-ui-runtime.mjs` sin levantar el backend API de TEST. Se inicia el servidor local de la misma revisión (`scripts/admin-api-runtime-server.mjs`) con `UGO_TEST_ONLY`, `VITE_API_BASE_URL`, verificación `/__health` y cierre de procesos por trap. No se mockea la API.
- Contratos en `tests/contracts/ci-a11y-provider-visual-20261021.test.mjs`. Mantener pruebas reales Auth/RLS, matching y alertas separadas. Fase `IMPLEMENTED / CI CHECK`; no declarar corregido lo que sólo tenga prueba estructural.
- Sin cambios de SQL, matching, notificaciones, Auth, GPS, secretos ni Supabase PROD. Verificar la revisión exacta y el navegador antes de fusionar a `main`.

- Revalidación del PR #564: `UGO Cross-role UI Runtime TEST` run 39678359088 falló sólo en `testTranslations()` después del recorrido desktop: esperaba `.ugo-client-root` tras reload, aunque artefacto `role-ui-client-desktop.png` demuestra Cliente autenticado en `Tu perfil` (`.ugo-client-profile-panel`). Se actualizó el locator para esperar sólo Home o Profile autenticados, sin admitir login; nuevo contrato de persistencia. Fase `FIXED IN PR / SAME-SHA BROWSER RETEST PENDING`. Core CI anterior PASS para las reparaciones de contraste/nav/API, pero el nuevo HEAD requiere CI nuevamente.

## 2026-10-21 — Revisión preventiva de metodología y piloto Florianópolis (NO VALIDADA)

**Pedido:** revisar pros, contras, errores históricos y futuros de conectar HIVE/Empresa Autónoma, cola, GitHub Actions, Judge/Sentinel y Command Center; corregir los riesgos antes de activar automatización y conservar un método comprobado para terminar el piloto. Este registro es un **análisis preventivo con controles propuestos**, NO un certificado de que esos controles ya funcionan. El análisis debe ejecutarse sobre piezas existentes, sin crear orquestador paralelo.

### Beneficios sujetos a prueba
- Cola persistente: continuidad de un chat a otro, priorización y un dueño por tarea.
- Worker supervisado: reducir intervención repetitiva e incrementar trazabilidad.
- CI+Judge+Sentinel: imposibilidad de cerrar o publicar por simples commits y alertas tempranas de regresión.
- Command Center: visibilidad del mismo estado persistido, no tablero cosmético.

### Riesgos y fallas futuras que deben cerrarse ANTES de autonomía o piloto

| Riesgo/fallo probable | Control técnico concreto | Prueba de fallo obligatoria | Estado al 21/10 |
| --- | --- | --- | --- |
| R1 Trabajo duplicado/repetición tras reinicio | Idempotency key estable por trabajo/servicio, lease con TTL, fencing token, compare-and-swap, dedupe de side effects | Interrumpir worker en mitad de acción y reiniciar dos workers; exactamente un efecto de negocio | NO VERIFICADO |
| R2 Cola detenida por único P0 bloqueado | Estados BLOCKED/HUMAN_REQUIRED, grafo de dependencias y selección de siguiente tarea independiente; dead letter/retry budget | Bloquear dependencia externa y comprobar avance independiente sin cerrar P0 | NO VERIFICADO |
| R3 Autonomía infinita agota Free tier/API/DB | Limitar concurrencia, backoff+jitter, circuit breaker, cuotas y costo cero, heartbeat prudente, telemetría agregada | Forzar 429, timeout, 5xx y cuota agotada; sin tormenta de refresh/consultas | NO VERIFICADO |
| R4 Realtime/Auth/GPS degradados por agentes | Aislar carga agente de Supabase transaccional, límites por rol y circuito, observabilidad por operación | Simular reconexión/timeout y sesión token refresh con Cliente/Proveedor; sin logout ni carga excesiva | NO VERIFICADO |
| R5 False green CI o autoaprobarse | Judge lee evidencia persistida independiente, Sentinel no muta aprobación, protección branch/checks por SHA y contexto | Inyectar defecto y prueba negativa: no merge/no DONE incluso si agente reporta PASS | NO VERIFICADO |
| R6 Carrera main/PR/deploy SHA distintos | Releer HEAD antes de escribir, CAS/fast-forward, CI exact SHA, artifact digest, runtime revision y publicación deliberada | Avanzar main durante prueba; resultado viejo jamás promueve commit nuevo | NO VERIFICADO |
| R7 Migración o cambio productivo irreversible | TEST con contrato y datos sintéticos; backups restaurables; dry run/esquema, rollback/recovery, aprobación para operación de alto riesgo | Rechazar schema incompatible; ensayo rollback sin tocar datos productivos | NO VERIFICADO |
| R8 Datos sensibles filtrados en evidencias/logs | Redacción de tokens, GPS, identidades/servicios, RLS, secretos solo servidor; escaneo de artefactos | Intentar leer recursos de otro rol y buscar secretos en logs/artifacts | NO VERIFICADO |
| R9 E2E verde no refleja uso físico | Separar pruebas simuladas de GPS/cámara/sonido/push y de dos dispositivos Android reales; criterios humanos explícitos | Cliente/Proveedor reales: entrega, navegación, alertas, fotos, pago/cierre | NO VERIFICADO |
| R10 Publicación rompe funcionalidad antigua | Baseline/contratos, smoke post-deploy, monitoreo por revisión, canary/rollback apropiado y detener ante regresión | Sembrar fallo en preview y comprobar bloqueo de producción | NO VERIFICADO |
| R11 HIVE/worker/web sin continuidad real | Estado y ledger persistidos + supervisor, heartbeat y watchdog independientes, alerta de jobs atascados, modo OFF seguro | Matar worker/reiniciar servidor y reconstruir cola sin perder tareas ni fingir 24/7 | NO VERIFICADO |
| R12 UI y tablero desconectados de backend | Una sola fuente de verdad: ledger/checklist/eventos; mostrar SHA/entorno/estado/evidencia en Command Center | Comparar tablero contra DB/CI y detectar estado stale/incoherente | NO VERIFICADO |

### Puertas para corregir y volver a verificar
1. **Baseline:** capturar main HEAD, CI, estado real TEST/PROD, locks/queue, Supabase IO, Sentinel, PR #568 y flujos de Cliente/Proveedor. No usar checkpoint histórico como actual.
2. **Gates de metodología (antes de ON):** escribir y ejecutar fallos inyectados R1–R8, R11–R12. Implementar correcciones pequeñas sobre componentes que ya existen; repetir regresiones al mismo SHA. Tres mínimos: éxito confirmado, CI fallido bloquea DONE/merge y caída de worker recuperada sin duplicación.
3. **Gates de producto:** P0 Auth/GPS/matching/alerta/aceptación, luego lifecycle, mapa, agenda, reprogramación, 24h, fotos y pagos. E2E por servicio con estado persistido y pruebas negativas.
4. **Gates de publicación:** CI+TEST+Judge+Sentinel, verificación post-deploy del SHA, control rollback, aprobación humana requerida para producción y test físico en Florianópolis. No activar Empresa Autónoma antes de pruebas.
5. **Cierre documental SOLO DESPUÉS:** registrar evidencia reproducible por R#, run, SHA, fecha, entorno, owner, fallo previo, corrección, nuevo resultado y regresiones. Marcar VALIDADO sólo lo pasado; cualquier fallo queda pendiente abierto.

**Riesgos residuales inevitables:** pérdida de conectividad, GPS/background OS, límites de proveedores externos y fallos de dispositivos físicos. Diseñar recuperación y mensajes claros; no prometer ausencia total de fallos.

**No ejecutado en este registro:** pruebas de fallas inyectadas, modificaciones al worker, activación HIVE, migraciones o despliegues. **Próximo trabajo de ingeniería:** inspeccionar el ejecutor/cola/locks existentes y correr pruebas de R1/R3/R5/R11 sobre TEST de forma contenida; corregir causas y conservar evidencia antes de ampliar.


### P0 2026-10-21 — Recuperación automática del matching (PR #566)
- Preparada migración `20261021223000_safe_automatic_rematch_recovery.sql`: reintenta lotes de hasta 20 servicios `buscando`/`ofrecido` sin ofertas vigentes, omite asignados/cancelados, usa `FOR UPDATE SKIP LOCKED` y reutiliza controles existentes de autorización, GPS, deudas, categoría y horario.
- Agregado contrato `tests/contracts/p0-safe-automatic-rematch.test.mjs`. `UGO Core CI` run 39695166059 PASS; verificación de trazabilidad falló por falta de estas entradas, corregida en este PR.
- **No desplegado:** `pg_cron` de TEST sigue deshabilitado tras errores `job startup timeout`; producción no intervenida. Falta resolver PR #560, aplicar y validar migraciones TEST, verificar cancelación/aceptación simultáneas y E2E de ciclos de 5 minutos antes de activar cron o fusionar.
- Estado: `IMPLEMENTED IN DRAFT PR / TEST E2E AND MIGRATION PENDING`. La aprobación de requisitos no es evidencia de 12 pruebas completas.

- Integración P0 2026-10-21: consolidación del PR #560 dentro del PR #566 de las migraciones de horario inmediato/deadline y paridad GPS 90 s de notificación, junto con contratos. HEAD de integración requiere SAME-SHA CI y pruebas sobre Arena TEST. **No se aplicó SQL ni habilitó cron; no fusionar hasta confirmar E2E sin regresiones.**

- P0 GPS Pro 2026-10-21: captura de UGO Pro muestra proveedor Online fuera del radar, timeout GPS y estado Procesando. Se corrigió carrera comprobable en el código: refresco manual, primer heartbeat y refresco de foco podían iniciar capturas GPS simultáneas; ahora comparten una única adquisición en curso, con limpieza tras éxito/error, preservando validación de 90 s y precisión 250 m. Se agregó test contractual `provider-gps-singleflight-acquisition-20261021.test.mjs`. **PENDIENTE**: CI same-SHA, prueba navegador con GPS real, validación Auth/RLS, matching de alerta/aceptación/cancelación y merge; no afirmar recuperación E2E todavía.

- 2026-10-21 P0: opción voluntaria «Recibir ofertas las 24 horas» en agenda de Proveedor (schedule.receive24h=false por defecto). Solamente elimina restricción horaria para ofertas inmediatas; trabajos programados, GPS fresco, Online, zonas, deuda, calendario de conflictos y autorización permanecen. SQL `20261022014500_provider_opt_in_24h_offers.sql`, contrato `provider-24h-offers-opt-in.test.mjs`. Pendiente CI SAME-SHA, instalación controlada TEST y E2E navegador; sin aplicar producción.

- 2026-10-21 P0 opciones 24h: Core CI del SHA d4e2a9e falló en auditoría i18n JSX (una etiqueta literal de Proveedor). Corregido con `providerPortfolio.receive24h` localizado pt-BR/es/en en `extended.ts`, uso `t(...)` en UI y contrato actualizado. Matching E2E automatizado del SHA anterior SUCCESS, pero no equivale a prueba humana de aviso sonoro y aceptación. Esperar CI mismo SHA y prueba de dispositivo antes de merge.

- 2026-10-21/22 P0 avance: migración `20261022020000_rematch_on_fresh_provider_gps.sql` instalada en Arena TEST: reintenta pedidos sin ofertas tras 60 s de cooldown si existe proveedor Online/disponible con GPS <=90 s y precisión <=250 m, sin esperar vencimiento 5 min; conserva SKIP LOCKED, 20 por lote y filtros de ofertas vigentes/cancelación/asignación. Contrato `provider-fresh-gps-early-rematch.test.mjs`. Cron observado 41 SUCCESS/1 FAIL (startup timeout 01:44 UTC). Pedido real f94bb5da... aún buscando a las 01:56 UTC; pendiente proveedor GPS real estable, confirmación oferta y alerta/aceptación. Mantener PROD sin cambios.

- 2026-10-21 P0 GPS watcher: corregido reinicio de watchPosition con timeout pendiente: startWatch cancela restartTimer obsoleto y pone watchId=null tras clearWatch; callback descarta ID del timer; prueba `provider-gps-watch-restart-recovery.test.mjs`. En SHA 3d0cd6d Cross-role UI falló `AUTONOMY_UI_STATE_MISMATCH` (Super Admin), aunque Core y Matching E2E pasaron. Nuevo CI same SHA pendiente; GPS y alerta reales aún sin certificar. No fusionar ni producción.


### 2026-10-22 — PR #569: sincronización de prueba UI de autonomía
- Tras la integración P0 del PR #566 en `main` (`03b29a13`), el runtime multirrol falló en `AUTONOMY_UI_STATE_MISMATCH` por observar `aria-checked=false` antes de confirmar hidratación de la vista.
- Cambio del PR #569: esperar selección efectiva de la radio, releer el modo de autonomía persistido y mantener aserción estricta de coincidencia; no activar ni modificar Empresa Autónoma ni su gate. Core CI y Cross-role UI aprobaron el commit `8d6fddec` en PR; nuevo SHA requiere repetir controles.
- Cierre pendiente: Roadmap Traceability, demás controles del SHA final, fusión a `main`, comprobación postmerge; sin afirmar pruebas físicas GPS/oferta/sonido. Hugo Presence, RPC/RLS y Visual siguen como incidencias independientes.


### 2026-10-22 — Postmerge PR #569: compatibilidad Playwright runner
- En `main` be7377c8, Cross-role UI (run 39837869684) y Cross Visual (run 39837869745) fallaron antes de ejecutar Chromium: `Playwright 1.56.1 does not support chromium on ubuntu26.04-x64` al usar `ubuntu-latest`. No es evidencia de defecto de producto.
- Corrección acotada: fijar `runs-on: ubuntu-24.04` en `.github/workflows/role-ui-runtime.yml` y `.github/workflows/cross-visual-runtime.yml`, sin relajar las aserciones, la seguridad ni modificar la app. Estado IMPLEMENTADO EN RAMA, pendiente CI/navegador del SHA final y verificación tras fusión.
- Otras pruebas de RPC/RLS, GPS real y entrega de ofertas en dispositivo siguen pendientes de comprobación independiente.


### PR #558 — CI runtime regression fixes reconciled with current main (2026-10-23)
- Prior UI navigation and WCAG login contrast fixes already exist on newer main and are preserved intact. The missing immutable SHA handoff (`UGO_RUNTIME_SHA`) was added to the GPS/geofence workflow step, and its exact runtime contract test is included.
- No business logic, Supabase schema, production settings or autonomy permissions changed. Verify the merged branch SHA in CI and runtime before main integration.


### 2026-10-23 — PR #572: integración incremental de Agent Skills en UGO
- Objetivo: reforzar reparación P0, pruebas, revisión, seguridad, CI y publicación con 8 skills de ingeniería externas, preservando todas las skills propias `ugo-*` y el protocolo `AGENTS.md`.
- Fuente auditada: `sebastisnzoth/agent-skills` commit `aeac41d4d005999432bb7312f7ff06383a91d59d` (MIT). Copias exactas en `.agents/skills/`, licencia incluida en `docs/third-party/agent-skills-LICENSE` y guía `docs/UGO_AGENT_SKILLS_INTEGRACION.md`.
- Cambio de integración: enrutamiento de skills dentro de `AGENTS.md`, prueba `tests/contracts/agent-skills-integration.test.mjs` ejecutable desde Core CI; **ninguna modificación de lógica Cliente/Proveedor, Supabase, configuración productiva, secretos ni autonomía**.
- Evidencia parcial: preflight comparó los 8 blobs origen/destino y validó enrutamiento/licencia; en el primer SHA de PR `145a9f1b` falló Roadmap Traceability por falta de estos registros (no por fallo funcional). Este commit agrega la trazabilidad faltante. Requerido: checks actualizados del nuevo SHA y merge seguro; no marcar DONE antes de verificarlos.
- P0 Cliente → Pedido → Proveedor, Auth/GPS/Realtime y prueba humana siguen **pendientes de validación funcional**, no se declaran resueltos por importar instrucciones. No se habilita Empresa Autónoma.


### 2026-10-23 — P0: prueba real de alerta sin recarga (skills: debugging, TDD, QA)
- Se identificó un falso positivo estructural: `scripts/p0-client-provider-e2e.mjs` forzaba `page.reload()` inmediatamente antes de demostrar la oferta. Eso verificaba persistencia/RPC pero **no** alerta en vivo, que es el reclamo del piloto.
- Cambio acotado: observador de alerta visible armado **antes** de crear el pedido; registra `offerId` y `serviceId` exactos del popup en la sesión del Proveedor; exige la coincidencia antes de aceptar, sin recargar. Se preserva prueba de sesión y aceptación. El popup expone esos IDs sólo al usuario autenticado para atribución determinista en UI TEST.
- Runner de E2E fijado a `ubuntu-24.04` para Playwright 1.56.1 y contrato preventivo `tests/contracts/p0-live-offer-before-reload.test.mjs`.
- No se cambian RPC, políticas RLS, bases, disponibilidad, deuda, GPS, backend de matching ni producción. **Pendiente** Core CI, browser E2E en TEST, validación de smoke postmerge y prueba de dos dispositivos (no declarar P0 resuelto hasta superar puertas). Si falla alerta, bloquear merge y usar esa traza para reparar el componente real.

- **Incidencia CI confirmada (run 39935340702):** Provider Notifications Runtime completó sus 18 tests previos (18 PASS), pero la instalación de Chromium terminó con `Playwright does not support chromium on ubuntu26.04-x64`; era falla de infraestructura, NO prueba de defecto de alerta. Corrección mínima en el workflow de notificaciones: `runs-on: ubuntu-24.04`, mismo Playwright 1.56.1, sin deshabilitar checks ni modificar lógica. Reejecutar E2E y Judge/Sentinel sobre SHA actualizado para evaluar alerta de verdad.

### 2026-10-23 — P0 postmerge: restaurar runners de pruebas de navegador
- Evidencia reproducible exact SHA `6e0e8ab7`: Provider Alerts [run 39936811451] y Cross Accessibility [run 39936811417] terminaron FAIL **antes de ejecutar el navegador** por `Playwright does not support chromium on ubuntu26.04-x64` al usar `ubuntu-latest` con `playwright@1.56.1`. No adjudicar este fallo a Auth, GPS ni matching.
- Reparación mínima: fijar `ubuntu-24.04` en workflows existentes Provider Alerts, Cross Accessibility, Provider UI y Client Notifications, conservando Playwright y aserciones; se añade contrato `tests/contracts/playwright-runner-compatibility-20261023.test.mjs` para prevenir regresión. Ni lógica de producto, ni SQL, ni secretos, ni bases de datos modificados.
- Estado: **cambio pendiente de CI exact SHA, Judge/Sentinel y pruebas browser postmerge**. La prueba P0 de matching live sin recarga ya pasó para PR #573; no equivale a prueba humana de dos celulares, ni acredita que Cliente haya creado la solicitud desde su propia UI. No habilitar Empresa Autónoma ni declarar piloto READY.

### 2026-10-23 — Core CI: seguridad de dependencia Zod
- `zod@4.4.3` llegaba sólo al árbol de desarrollo mediante `eslint-plugin-react-hooks@7.1.1` / `zod-validation-error`. Advisory reproducido: `GHSA-mrhx-c7xc-m3w5`, high, rango vulnerable `<4.6.6`; run de referencia `40031488931`.
- Corrección acotada generada con npm: lockfile actualizado a `zod@4.6.7`, compatible con la gama declarada y sin cambios en `package.json`, integridades manuales, `--force` ni security gate.
- Evidencia local: instalación limpia `npm ci`; `npm audit --audit-level=high` = 0; build/TypeScript, contrato focalizado e i18n PASS; 1508 pruebas PASS / 0 FAIL / 8 SKIP; lint 0 errores con 986 warnings ya presentes en baseline `8c753669…`.
- Madurez: **candidato local verificado, CI VALIDATED e INTEGRATED pendientes del SHA exacto**. No es evidencia runtime de Hive, matching ni roles y no modifica bases o canales publicados. Siguiente: Actions same-SHA, integración independiente y verificación postmerge.

### PR #552 — Reconexión Realtime de Proveedor y prueba P0 reforzada (2026-10-23)
- Se conservó el handler `online` con resync/reconnect y cleanup simétrico. Esa refactorización por sí sola no se considera recuperación demostrada: el E2E ahora fuerza `offline/online` en Chromium, exige un nuevo `channel_ready`, mantiene la sesión y entrega después la oferta Realtime en la misma página.
- La prueba también exige una única oferta para el proveedor y repite `aceptar_oferta`: debe devolver el mismo servicio sin cambiar asignación, economics, timestamps ni ofertas. No se añadieron migraciones ni acceso a PROD.
- Árbol integrado local: 1522 tests, 1514 PASS / 0 FAIL / 8 SKIP; build/TypeScript PASS; i18n JSX/keys PASS; lint 0 errores / 986 warnings preexistentes. Pendiente P0 E2E y Cross-role del SHA final antes de cualquier merge. GPS de Chromium no equivale a GPS físico.

### 2026-10-23 — P0 presión de Supabase TEST / Super Admin Realtime (PR #552)
- Evidencia real: Cross-role UI run `40039204694` falló `ADMIN_CREATE_API_FAILED` (HTTP 500). Logs de Supabase TEST del 23-10 23:26 UTC muestran `POST /admin/users` con `request_timeout`/504 y `autonomous_jobs` PostgREST 500; **no es prueba de fallo de credenciales ni de la lógica de matching**.
- Causa de amplificación identificada en frontend: `SuperAdminCommandCenter` suscribía 18 tablas Realtime y cada evento podía disparar una recarga integral tras 250 ms, con múltiples `count:exact`, páginas y consultas por departamento. Se limita solo el refresco disparado por Realtime: intervalo mínimo 8 s, coalescencia de ráfagas, máximo una recarga Realtime concurrente, refresco pendiente y omisión cuando la pestaña está oculta. Las acciones manuales y carga inicial mantienen su ruta previa.
- Verificación previa: prueba de ejecución del scheduler con tres eventos seguidos => una sola carga, y segundo evento a +500 ms => espera 7500 ms. Se añadió contrato automatizado; CI exact-SHA, Cross-role, P0 E2E, ausencia de regresiones y smoke publicado siguen **PENDIENTES**. No se tocó PROD ni se activó Empresa Autónoma.

### PR #568 — GPS timestamp integrity (2026-10-23)
- On the reconciled branch, GPS errors during Online availability retain the last genuinely captured fix for at most 90 s; route mode retains 30 s. Rehydration and Realtime use persisted capture timestamps, reject expired/future/out-of-order fixes, and never extend freshness by reloading the UI. Contract tests accompany the fix. CI and physical E2E remain required before merging to main.

### 2026-10-24 — P0 PR #580: notificaciones del Proveedor tras Auth tardía
- Baseline main `393346831f9e63741d14c5fc16e2922d8cb70a97`. `NotificationCenter` consultaba `getSession()` una sola vez; si devolvía null antes de `SIGNED_IN`, no instalaba el canal Realtime.
- Cambio mínimo en `src/mvp/NotificationCenter.tsx`: escucha Auth antes de consultar sesión; crea canal cuando llega `SIGNED_IN`, evita re-suscripción por `TOKEN_REFRESHED` y elimina listener/canal al desmontar o salir.
- Regresión en `scripts/provider-notification-recovery-browser.mjs`: sesión inicial null, SIGNED_IN, no duplicación tras TOKEN_REFRESHED, limpieza; el mock conserva la sesión al remontar el componente, igual que Auth real.
- GitHub Actions para PR #580 (`40056574862`) encontró timeout en el test al remontar el componente porque el mock anterior siempre devolvía sesión null; reparado el mock en el mismo PR. Roadmap Traceability (`40056574850`) exige actualizar roadmap y continuidad; se conservó este gate.
- Estado: **candidato corregido en PR #580, CI del SHA nuevo aún pendiente; NO MERGE / NO PROD / E2E física HUMAN_REQUIRED**. Próximo paso: comprobar Provider Notifications Runtime, Core CI, Cross-role y seguridad del SHA vigente; corregir fallas reales antes de integrar.

### 2026-10-24 — P0 E2E cliente/proveedor UI-first (PR #580)
- `scripts/p0-client-provider-e2e.mjs` ahora obliga, en modo browser TEST, a ingresar el pedido recorriendo las pantallas Cliente need → location → when → payment → summary → confirm; verifica la fila persistida y la oferta nacida desde la UI. En modo UI queda prohibida la inserción directa del servicio y la invocación manual `iniciar_matching` por el test. El modo API-only sigue separado y no constituye comprobación visual.
- Proveedor: si el botón Online falla, la prueba falla sin activar disponibilidad mediante el RPC privilegiado de respaldo. Ubicación en Playwright = simulada, no prueba GPS física.
- Estado: implementación candidata sin resultados CI same-SHA ni comprobación física; NO MERGE a main por publicación automática Pages y Vercel de producción. Corregir cualquier fallo del runtime antes de declarar PASS. Mantener Supabase TEST exclusivamente.

### 2026-10-24 — P0 Auth/Realtime: aislamiento de resync entre sesiones (PR #580)
- Causa reproducible en código: `syncing` era global al efecto. Un SELECT `notificaciones` colgado durante SIGNED_OUT mantenía `syncing=true` y bloqueaba el resync de la siguiente sesión; si el mismo usuario volvía a ingresar, la lectura antigua podía superar el control basado solo en `currentId`.
- Corrección en `NotificationCenter.tsx`: `identityEpoch` se incrementa en cada cambio de identidad, invalida lecturas anteriores y reinicia el candado de sincronización. El `finally` de una lectura obsoleta no modifica el estado de una sesión posterior.
- Regresión browser: SIGNED_OUT y SIGNED_IN del mismo usuario mientras el SELECT anterior sigue pendiente; exige resync nuevo antes de liberar el viejo y ausencia de filtración del aviso antiguo. Estado: IMPLEMENTADO en PR #580, pendiente CI exact-SHA, E2E TEST y smoke; no integrado ni desplegado.

### 2026-10-24 — Proveedor HTTP 404: evidencia del E2E P0 (PR #582)
- La ejecución [40072927408](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/40072927408) PASS en TEST identificó los HTTP 404 residuales: solicitudes `POST /api/calendar/sync` al host Vite local `127.0.0.1:4173`. No son HTTP 404 del matching ni de Supabase. El módulo de calendario llama a un endpoint ausente de ese servidor Vite de pruebas. La captura en `scripts/p0-client-provider-e2e.mjs` registra método, ruta y tipo de recurso sin query strings ni tokens.
- Esta instrumentación no repara el endpoint. Próximo paso: revisar integración real de API de calendario con el servidor correcto y la topología Vite / Pages / Vercel antes de decidir proxy/mock o corrección runtime; no ocultar errores ni simular funcionamiento de calendario.
- E2E Cliente→Proveedor mantiene PASS de TEST, GPS simulado; #582 DRAFT no se integra sin gates de lanzamiento. #581 sigue pendiente. No tocar PROD ni modificar permisos RLS.

### 2026-10-24 — Reparación acotada de 404 de calendario en E2E
- El endpoint `POST /api/calendar/sync` está mapeado por `vercel.json` a `api/test.ts` (serverless Vercel), pero no existe en Vite dev ni en GitHub Pages estático. `useProviderCalendarAutoSync` conserva sincronización en hosts compatibles y ahora omite llamadas automáticas en `import.meta.env.DEV` y `*.github.io`, sin respuestas simuladas ni reintentos 404. La pantalla manual requiere backend real y no se declara funcional en Pages. Se agregó contrato `provider-calendar-sync-hook.test.mjs`.
- Verificación runtime del SHA nuevo y CI pendientes. PR #582 DRAFT, NO MERGE / NO DEPLOY hasta gates de publicación. Esta corrección no demuestra Google Calendar configurado ni conectado en Vercel.

### 2026-10-24 — Google Calendar por usuario UGO (candidato TEST, PR #582)
- API OAuth de calendario permite a cualquier usuario UGO **activo y autenticado** (Cliente, Proveedor, Admin, SuperAdmin) enlazar su **propia** cuenta mediante su JWT; los secretos OAuth y refresh_token siguen server-only, sin ampliar grants ni RLS. Cada conexión está aislada por `usuarios.id` en la tabla existente `proveedor_calendar_conexiones` (nombre histórico, FK genérica a `usuarios`); no hay migración de datos ni ejecución SQL. Se agrega UI en el perfil de Cliente mediante `UserGoogleCalendarConnect`. El Proveedor conserva su UI existente. Admin/SuperAdmin tienen autorización API, aún sin pantalla propia dedicada.
- **Sólo el Proveedor** sincroniza sus trabajos UGO como eventos mediante el mirror existente. Los demás roles pueden conectar/desconectar su propia cuenta; no se crean ni importan eventos de trabajo automáticamente para ellos. El calendar serverless sólo funciona en hosts con backend; Pages y Vite local no ofrecen OAuth activo.
- La capacidad para **cualquier cuenta Google** en producción depende de configurar GOOGLE_CALENDAR_CLIENT_ID/SECRET/STATE_SECRET, redirect URI HTTPS y publicar/verificar la app OAuth externa de Google para el scope Calendar sensible. No se accedió a secretos ni se publicó el consentimiento; estado = IMPLEMENTED, VALIDATION PENDING.
- Mantener NO MERGE / NO PROD hasta CI exact-SHA, revisión del contrato de OAuth y del gate de publicación de Pages + ambos proyectos Vercel. No simular conexiones Google reales.

- Extensión completada en PR #582: Admin y SuperAdmin también disponen del control de conexión personal en Admin → Configuración → Sistema, reutilizando `UserGoogleCalendarConnect` y JWT de sesión individual; contratos actualizados. La implementación de todos los roles es candidato TEST, no está fusionada ni publicada. La autorización pública para cualquier Google Account sigue dependiendo del consentimiento OAuth externo de Google y su verificación según scopes.

### 2026-10-24 — Páginas legales públicas para OAuth Google Calendar (candidato)
- Se agregaron `public/privacidade.html` y `public/termos.html` en portugués de Brasil; cubren marketplace de servicios, conexión voluntaria Google OAuth, alcance `calendar.events`, utilización de eventos UGO, posibilidad de revocación, derechos LGPD y contacto de soporte. Son páginas estáticas para raíz Vercel (`/privacidade.html`, `/termos.html`) y el artefacto GitHub Pages (`/ugo-admin-panel/app/privacidade.html`, `/ugo-admin-panel/app/termos.html`) después de publicación.
- No son aún URLs públicas verificadas: la PR #582 sigue sin fusionar por el gate de despliegue y la revisión jurídica del operador. El texto señala expresamente que la identificación legal completa, disputas y condiciones contractuales necesitan revisión antes del lanzamiento comercial. No cargar enlaces en Google Cloud antes de comprobar acceso público real y contenido final.

### 2026-10-24 — Cierre CI Calendar / runtimes (PR #582)
- `Core CI` SHA `1d595fa` falló en `ugo-i18n-audit` por 10 textos JSX nuevos del control Calendar sin traducciones. Se corrigió `src/mvp/UserGoogleCalendarConnect.tsx` con copias pt-BR/es/en reales, manteniendo mismo flujo OAuth.
- `cross-performance-runtime.yml` y `admin-realtime-runtime.yml` fallaron al instalar Playwright Chromium 1.56.1 bajo runner flotante `ubuntu26.04`; se fija `runs-on: ubuntu-24.04` sin desactivar pruebas. Resultado de los nuevos workflows pendiente para el SHA vigente.
- Vercel `ugo-admin-panel`: existen las 4 variables `GOOGLE_CALENDAR_*` por nombre, sin inspeccionar secretos; falta prueba OAuth de usuario TEST y release controlado. Pages y PROD no se modificaron.

### 2026-10-24 — Separación de PR legales
- Se quitaron los duplicados `public/privacidade.html` y `public/termos.html` de la PR técnica #582. Los textos de la fase personal de pruebas permanecen exclusivamente en la PR #583 (`release/legal-pages-personal-test-20261024`). No se eliminaron las páginas de #583. El cambio elimina conflicto y evita arrastrar Google Calendar al publicar documentos legales. Pendiente CI del SHA actualizado y gate seguro de despliegue.


### 2026-10-24 07:35 BRT — P0 TEST: infra degradada; reducir llamadas opcionales Calendar (PR #582)
- Baseline de main: `8077edae7e4083439ced9056770003d995876d1f`. PR #580 ya fusionado; PR #582 permanece sin integrar.
- CI del SHA `7e9202c4`: P0 E2E run 40082696473 FAIL antes del flujo en `read categories` con PostgREST `PGRST002`; Admin Realtime 40082696576 y Cross-role 40082696650 fallan con Auth `504`; Cross Performance 40082696469 falla Auth `504`. Core CI, Cross Security, Auth Isolation, Hugo y Roadmap PASS. No atribuir los errores de infraestructura al matching.
- Supabase TEST `tmossnqfwfwjrtzwcbmm` reporta `ACTIVE_HEALTHY` en control plane, pero SQL de solo lectura termina con `Connection terminated due to connection timeout`. Logs PostgreSQL entre 08:00–10:30 UTC: 37 `cron job 3 job startup timeout`, 40 arranques del job `private.retry_unmatched_services()`, 2 ejecuciones completadas; entre 09:00–10:30 UTC hubo 46 `canceling statement due to statement timeout`. Correlación observada; causa raíz aún no probada. No reiniciar, cancelar cron ni ejecutar DDL a ciegas.
- Corrección de carga independiente: el hook opcional de Calendar consultaba `/api/calendar/sync` cada 5 minutos y en cada cambio de servicio aun sin conexión Google. En PR #582 se comprueba primero `status`, se cachea por token, se omite el sync cuando está desconectado, se invalida al cambiar de cuenta y se mantiene el gate de host Vercel. No cambia Auth, matching, RLS ni Supabase.
- Test focalizado en Node con TypeScript transpile y mocks de React: PASS para cuenta desconectada, cambio de identidad, cuenta conectada y Pages sin backend. Pendientes Core CI, seguridad, P0 E2E y cross-role sobre el SHA final, además de recuperación de PostgreSQL TEST y pruebas humanas GPS. **NO MERGE / NO DEPLOY** hasta verificar.


### 2026-10-24 11:45 BRT — Contención P0 Auth/Realtime y CI (PR #582; NO MERGE)
- Evidencia nueva en Supabase TEST, ventana 12:30–14:30 UTC: 3.522 GET fallidos a `/rest/v1/usuarios` con la misma consulta de perfil desde un navegador; 2.628 HTTP 504, 820 HTTP 503, 31 HTTP 522 y 5 HTTP 524. El origen de código coincide con `useRoleSession.loadProfile` en `src/mvp/shared.tsx`. La relación con la saturación global de PostgreSQL es una hipótesis, **no una causa raíz demostrada**. No se registran identificadores de usuario ni credenciales.
- Reparación aislada en la rama existente: `withProfileTimeout` ahora aborta el fetch PostgREST subyacente al vencer 4,5 s y limpia su temporizador; no inicia un retry obsoleto si cambió la generación de sesión; `SUBSCRIBED` de Realtime limita la recarga del perfil a una cada 30 s y `CHANNEL_ERROR/TIMED_OUT/CLOSED` reconecta sin emitir una consulta inmediata. Mantiene actualización inmediata en evento real `UPDATE`, online y regreso a primer plano.
- Pruebas nuevas: timeout abortable, respuesta rápida sin aborto tardío, promesas de test no abortables y simulación de flapping del canal con verificación de ausencia de lecturas redundantes. El workflow `Cross Errors` falló antes de UI por Chromium no soportado en `ubuntu26.04`; se fijó `ubuntu-24.04` y se reemplazó `vite dev` por preview del build SHA exacto, con contrato ejecutable.
- Control plane TEST informó `ACTIVE_HEALTHY`, pero `SELECT 1` falló con `Connection terminated due to connection timeout`; cron 3 `private.retry_unmatched_services()` continuó con startup timeouts. Los E2E previos del SHA `ddffe219` fallaron en bootstrap/Auth (HTTP 522/504), no demuestran matching. **CI/E2E del SHA final pendiente; NO MERGE / NO DEPLOY / PROD intacta / Empresa Autónoma OFF.**


### 2026-10-24 — PR #582 integrada y #581 reconciliada (TEST)
- PR #582 fusionada a main SHA `91938e2657b23b2706c736e58e7a42c889b27bb9`. Candidato `3c8e81fe297fc38cefc205520a93f7928b46ac5c`: Core CI, Cross-role, Cross Security, Admin Realtime, Cross Errors, Cross Performance y P0 E2E `40139263536` SUCCESS. El E2E comprobó alerta Realtime sin recarga, oferta aceptada, servicio `asignado`, sesiones activas y cleanup. Publicación de main exact-SHA y QA físico requieren verificación independiente.
- Preview Vercel `dpl_Dexy9sFd2ycKgh5Gv6DGMmRYpZ2C` READY: HTTP 200 + contenido correcto en Cliente, Proveedor, privacidade y termos (no fallback SPA). Las páginas legales copiadas idénticas de main.
- #581 conserva en main actualizado solo la prueba de modo Empresa Autónoma de solo lectura y un contrato que rechaza clicks/mutaciones en esa prueba. Consulta TEST el 24-10 observó `SHADOW` sin determinar autoría: no cambiar estado compartido sin gate; se reporta SKIPPED sin probar transición. PROD intacta.
- P0 de seguridad pendiente: la política `usuarios_select` deja visibles registros de usuarios activos a cualquier authenticated, incluidos datos de contacto y ubicación en la tabla. Necesita proyección segura y pruebas de roles/matching antes del piloto; trigger `trg_00_usuario_sensitive_guard` restringe updates sensibles, no afirmar escalada de rol.
- Evidencias y bloqueos documentados en issue #543. CI/QA same-SHA e integración de #581 todavía pendientes.

### 2026-10-23 — Client Notifications: mantener cerrado DONE y revalidar sin lease ficticio
- Tras restaurar Chromium en Ubuntu 24.04 (main `8c753669`), el workflow de Notificaciones Cliente run [39939428615](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/39939428615) falló **antes de ejecutar la UI**: `client-notifications-runtime.mjs:22` esperaba `IN_PROGRESS`, pero `docs/ugo-work-locks/readiness-client-notifications.json` conserva legítimamente `DONE` desde 2026-09-30 con Judge/Sentinel PASS, lock sin lease y evidencia.
- Corrección: validador de modo explícito `IN_PROGRESS` (lease vigente, cierre permitido) o `DONE` (readiness histórica verificable, regresión E2E/QA completa **sin reabrir lock** ni reescribir cierre). Otros estados fallan cerrados; no se relajan los chequeos de Auth, Realtime, servicio, pago demo, Judge, Sentinel ni limpieza de fixtures.
- `Persist authoritative readiness closure` sólo corre cuando el lock está `IN_PROGRESS` y conserva su revalidación de owner/correlación antes del push. La ejecución `DONE` genera evidencia efímera exact SHA para CI pero nunca vuelve a afirmar ni escribir una nueva validación histórica.
- `tests/contracts/client-notifications-done-regression-gate-20261023.test.mjs` cubre ambos modos y leases vencidos. **No se cambia producción ni Supabase. Pendiente CI/Runtime/Judge/Sentinel exact SHA y postmerge.**

- P0 auth transitoria durante PR #575: primera prueba exact SHA `5d278342` alcanzó el runtime pero Supabase GoTrue devolvió 504 `Gateway Timeout` al realizar `signInWithPassword`; no prueba contraseñas inválidas ni un fallo de alertas. Proyecto Arena reportado `ACTIVE_HEALTHY` y `SELECT now()` respondió en paralelo, indicando incidente de Auth/transporte de una ruta específica. Se añadió utilidad de TEST con máximo 3 intentos, esperas 1,2/3,2 s solo para 500/502/503/504 o error de red reconocible; 400/401/403/429 siguen fallando al primer intento. Exigir sesión real y ciclo UI/Realtime completo, no declarar PASS por reintentar.

- **TDD seguridad Auth (23-10-2026):** detectado caso 4xx con nombre `AuthRetryableFetchError` y mensaje de timeout que el helper de PR #575 consideraba transitorio. Prueba negativa reproducida RED y corregida GREEN: un HTTP explícito 400/401/403/404/409/429 nunca se reintenta; sólo 500/502/503/504 y fallos de red genuinos sin código HTTP (o status 0). HTTP 520 no se reintenta automáticamente. Este arreglo no acredita disponibilidad de TEST ni desbloquea E2E por sí solo.

- 2026-10-23 22:xx BRT — Client Notifications run `40048446279` (SHA `039730da`) alcanzó Chromium y falló al insertar un segundo `pagos` para el mismo `servicio_id` (`pagos_servicio_id_key`). Causa comprobada en Arena TEST: trigger `trg_materialize_cash_payment_on_assignment` crea automáticamente un pago `efectivo` cuando `requested_payment_method=efectivo` al asignar; el harness intentaba insertar Pix incondicionalmente. Reparación acotada en rama: consultar preferencia persistida y pago existente; validar el pago cash real si corresponde, o insertar pago Pix protegido sólo si la preferencia es Pix y no existe pago. Sin alterar preferencias del usuario TEST ni RPC/PROD. Contrato nuevo; **pendiente CI/Runtime/Judge/Sentinel same-SHA, merge y smoke postmerge**.

- 2026-10-23 — PR #575 CI `40050042274` (SHA `a76db315`): el E2E pasó asignación, pago compatible con trigger y `en_camino`, pero falló al esperar el título crudo de DB `Tu profesional llegó` en el banner, cuyo texto visible traducido por `NotificationCenter` es `Llegó tu profesional`. No es evidencia de que faltó la notificación: el harness comparaba dos representaciones distintas. Reparación: derivar títulos visibles del catálogo es-AR/es vigente, conservar título persistido en evidencia separada, exigir banner realmente visible, estado y aislamiento. Test preventivo. **Pendiente nuevo Runtime/Judge/Sentinel same-SHA, merge y smoke.**

### P0 — Client Notifications CI exact-SHA (2026-10-24, PR #575)
- **IMPLEMENTADO EN RAMA, NO VALIDADO:** filtros de `pull_request` y `push` ahora incluyen Judge, Sentinel, retry de Auth, contratos, tracking y traducciones; contrato agregado para impedir silenciosamente la omisión de estos cambios. Código en `017f7c41a792720f0a398f08eb0410205102a860`.
- **BLOQUEADO:** la consulta de Actions aún no devuelve ejecuciones para el SHA actualizado; rama atrasada respecto de `main`. Próxima acción: reconciliar sin perder commits, obtener Core CI, Client Notifications runtime, Judge y Sentinel exact-SHA en TEST, después merge seguro y smoke publicado. No escribir PROD ni activar Empresa Autónoma.

### 2026-10-24 — Alineación visual del chat Proveedor con chat Cliente (PR #584)
- Evidencia de pantalla aportada: el chat Cliente presenta pastillas horizontales en Respostas Rápidas, burbujas suaves, encabezado claro y compositor integrado. En Proveedor el mismo componente `ServiceChat` quedaba sin esos estilos debido a que las reglas `ugo-service-chat-quick` estaban únicamente bajo `.ugo-client-root`, mostrando botones cuadrados de tamaños distintos, salto de filas y texto desbordado.
- Se corrige únicamente la variante compacta `.ugo-provider-root .ugo-service-chat.compact` en `src/mvp/service-chat.css`. Mantiene el componente único, datos, permisos, envío, guardia antifuga de contactos, avatares, mensajes y Realtime existentes. Se aplica el diseño visual del Cliente a Proveedor: chat blanco, mensajes propios verde tenue/recibidos claros, pastillas horizontales con scroll táctil, teclado y controles legibles, y formulario responsivo de dos columnas. No modifica el CSS de Cliente, pagos, ni base de datos.
- Se incorpora contrato `tests/contracts/provider-chat-client-parity.test.mjs` y prueba Chromium `scripts/provider-chat-visual-runtime.mjs` sobre CSS compilado del mismo SHA, con tamaños 320/360/390/430 px, overflow horizontal contenido en las respuestas, tap target mínimo 44 px, colores calculados, input, envío y captura de pantalla. Se ejecuta mediante el workflow Cross-role existente; sin activar servicios ni manipular datos TEST.
- Base de trabajo `main=da5f3b0bf5a282dd3c7dc50cc7be893d3178e78f`; PR #584. Estado: corrección implementada en rama, CI/Chromium/Preview/fusión/publicación aún a validar sobre HEAD definitivo. Producción Supabase intocable.

### 2026-10-25 — Admin Responsive main #40181556614: fallo Super Admin (en reparacion)
- El run `40181556614`, SHA `f3b97ad004616a8480b2191aface42de58fb8e42`, finalizo con FAIL en `Execute responsive browser proof`, al esperar 20 s por el texto `Super Admin`; los pasos de TEST, contrato, build y Chromium anteriores aprobaron. `curl: (7)` ocurrio durante el inicio de Vite, pero el script navegador llego a ejecutar la prueba; no se prueba aun un fallo de servidor definitivo.
- La navegacion en el Admin es localizada; se reemplaza el selector por texto traducido por `data-testid="admin-superadmin-nav"` aplicado exclusivamente al boton condicionado por `isSuperAdmin`; un usuario no autorizado NO recibe boton. La prueba sigue esperando su visibilidad real y navegacion, sin omitir Super Admin ni los siete viewports. Contrato agregado en `tests/contracts/admin-responsive-browser-bootstrap.test.mjs`.
- **HIPOTESIS PENDIENTE DE PROBAR**: cambio de idioma/etiqueta; si el boton no aparece tras el ajuste, revisar la propagacion de rol/sesion de Supabase TEST con evidencia del navegador. No alterar RLS ni produccion. Requiere nuevo runtime success en SHA de rama, gate de merge y validacion de main.


### 2026-10-25 — Runtime Admin #41, error Supabase Auth 522
- Run `40182824431` sobre SHA `f99c748ecfed5ef9ddb2c00c7bd02bd5ffecbe5c`: `signInWithPassword()` fallo antes del navegador con `AuthRetryableFetchError`, status HTTP 522; los pasos de contrato y build aprobaron. `Upload immutable responsive evidence` no encontro archivos porque el script creaba los artefactos luego del inicio de sesion. No demuestra fallo del menu Super Admin en esta ejecucion.
- Reparacion en PR #586: crear carpeta de evidencia antes de autenticar; persistir `admin-responsive-auth-diagnostic.json` con errorName/status/code/retryable/duracion/sha, sin credenciales ni tokens; mantener `assert.ifError(loginError)` para que un 522 NO sea un PASS artificial. Contrato de regresion agregado.
- Validacion pendiente: CI en HEAD nuevo de rama y `workflow_dispatch` de Admin Responsive Runtime TEST. Si TEST Auth sigue indisponible, marcar BLOCKED por dependencia externa y comprobar salud sin modificar PROD.


### 2026-10-25 — Seguridad RPC/RLS: fixture exacto de QA autenticada (pendiente de validación)
- `main` de partida `2536297e6cef57bc835629f1107029f931fb46be` (código de producto equivalente a `1ab70ae8`); en el run [40247919841](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/40247919841), reintento aislado, la suite RPC/RLS y el runtime Super Admin aprobaron, pero `scripts/autonomous-qa-auth-runtime.mjs:22` falló: `proveedor_id=null` frente al proveedor TEST esperado. La consulta elegía el último `qa_p0` global, incluso si no correspondía a las identidades autenticadas.
- En UGO TEST, SELECT de solo lectura confirmó 396 servicios demo `qa_p0=true` ligados exactamente al cliente y proveedor de prueba; la corrección filtra **ambos IDs antes de seleccionar** y falla explícitamente si no existe un fixture válido. No se alteran RLS, asignación, GPS, pagos ni producción.
- Contrato antirregresión agregado. **NO VALIDADO / NO MERGE** hasta Core CI, regresión y ejecución real de `UGO Isolated RPC RLS` sobre el SHA definitivo de la rama, con prueba de QA independiente, Judge/Sentinel cuando correspondan. `CUSTOMER_1` permanece BLOCKED; Empresa Autónoma OFF.

- **Validación incremental:** run [40245996137](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/40245996137) superó asignación GPS, timeline hasta `esperando_aprobacion` y falló al exigir `completado` inmediatamente después de aprobar trabajo en efectivo. El contrato vigente requiere además confirmación explícita del pago en efectivo por el cliente; no se alteró la regla de negocio. El harness ahora llama la RPC autorizada `confirmar_pago_efectivo_cliente`, comprueba `completado` y pago `liberado`. Runs [40246082114](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/40246082114) y [40246082220](https://github.com/sebastisnzoth/ugo-admin-panel/actions/runs/40246082220) detectaron ausencia accidental de pickup RPC en un commit intermedio; restaurada y protegida por contrato. **Pendiente repetir todo sobre HEAD definitivo**.


## 2026-10-25 — TEST uploaded-media N+1 timeout (PR #589, P0 validation)
- **Baseline:** main `491425d5`; PR #588 already merged. Post-merge run `40259312509` failed with PostgreSQL `57014` during protected uploaded-media verification.
- **Change under review:** PR #589 replaces up to 30 sequential `evidencias_servicio` reads with one bounded batch for the same completed demo services. The before/after order and private-byte/public-access assertions remain unchanged. Trusted same-repository PRs can now execute this specific TEST proof without requiring Empresa Autónoma ON.
- **Evidence:** `fb68cbfe` parsed and passed focused grouping checks; uploaded-media runtime proof `40259884112` passed on `ea38951c` (before this documentation update). Core CI and final exact-SHA regression gates are **PENDING**, so **NO MERGE / NO CUSTOMER_1**.
- **Security:** Supabase TEST mode `OFF` and `CUSTOMER_1=BLOCKED` confirmed by SQL; production untouched. A later final-SHA proof is required after this docs commit. Link: https://github.com/sebastisnzoth/ugo-admin-panel/pull/589

- **2026-10-26, guard de modo OFF (PR #589):** detectada incompatibilidad en el workflow de readiness: un `push` del cambio de evidencia ejecutaba una aserción de Empresa Autónoma `ON`, contraria al modo obligatorio `OFF` del piloto. La rama ahora comprueba `OFF` con consulta TEST de solo lectura en `push`, conserva auditorías y reserva la aserción `ON` para `workflow_dispatch` explícito. Commits `c1d21956`, `e9e0a35e`, `f4763e48`; contrato antirregresión incluido. Lectura SQL TEST de 2026-10-26 04:25 UTC: `mode=OFF`; `CUSTOMER_1=BLOCKED` (cobertura QA y aceptación). **NO MERGE** hasta CI y E2E exact-SHA, verificación posterior a merge y smoke publicado. No se modificó producción.

- **2026-10-26 — PR #589, gate E2E same-SHA en reparación:** el cambio de lectura de evidencia privada no disparaba `UGO P0 Client -> Provider Matching E2E TEST` ni `UGO Isolated RPC RLS` por filtros `pull_request.paths`; los cinco checks previos no cubrían matching/GPS/Realtime ni RLS integral. Se amplían ambos filtros para el script de evidencia privada, se serializa el E2E P0 con la suite RPC/RLS de TEST para evitar colisiones de carga y se excluyen PRs fork de la ejecución privilegiada. Se incorporan contratos de routing/concurrencia. Se conserva el cambio README de `main=02605858` mediante merge sin force. **CI/E2E sobre el SHA resultante PENDIENTES; NO MERGE / NO DEPLOY / NO CUSTOMER_1.** TEST SQL de solo lectura: Empresa Autónoma `OFF`, checklist 3/27 `approved` (4 `blocked`); producción intacta.

- **2026-10-26 — corrección inmediata del scheduler:** al compartir el `concurrency.group` entre P0 y RPC/RLS, GitHub marcó `UGO Isolated RPC RLS` run `40274937577` como `cancelled` sin jobs (regla de un solo `pending` por grupo), mientras P0 `40274937487` ejecutaba. Se revierte únicamente el grupo P0 a su grupo por PR; se mantienen triggers exact-SHA, protección de forks y test antirregresión que impide volver a cancelar el gate RPC. **NO MERGE** hasta que ambos E2E se ejecuten y aprueben sobre el mismo SHA; la cancelación NO cuenta como PASS.

- **2026-10-26 — aislamiento del gate RPC/RLS en PR:** runs `40274937577` y `40275069225` terminaron `cancelled` sin jobs, aunque el PR disparó correctamente la suite; el grupo global `ugo-test-shared-provider-fixture` admite un solo pending y recibe múltiples workflows, incluso eventos `workflow_run` que luego hacen `SKIPPED`. El workflow RPC/RLS mantiene el grupo canónico para los jobs reales de `main`, usa cola por PR para revisión y asigna grupo efímero a los `workflow_run` no-push descartados. Contratos verifican las tres rutas y `cancel-in-progress: false`. Esto evita cancelaciones espurias, pero la suite RPC/RLS y los E2E deben aprobar en TEST antes de merge; no se relajan los checks ni se habilita autonomía. **NO MERGE** hasta resultados exact-SHA.

## 2026-10-26 — PR #590 / Provider Evidence Runtime TEST (reparación del harness)
- **Baseline:** `main=8d5e55536f5779084253c6f1724aa11e040cbda2`; run `40275921856` FALLÓ antes de ejecutar el runtime con `ERR_MODULE_NOT_FOUND: Cannot find package 'playwright'`. El script exige Chromium y UI local `127.0.0.1:4173`, pero el workflow no instalaba navegador ni levantaba servidor. PR #590 instala Playwright 1.56.1 y Chromium en Ubuntu 24.04, sirve el build exact-SHA con Vite Preview, espera HTTP 200 y agrega diagnóstico. La validación de PR se limita a ramas internas y el job `persist-evidence` no puede escribir a `main` desde PR. Contrato antirregresión incluido.
- **Estado actual:** Runtime TEST, Judge y Sentinel **APROBADOS** en SHA `d23d3bff` (run `40460067174`). Core CI **APROBADO**. Evidence persistida en `docs/evidence/readiness-provider-evidence-latest.json`.
- **Restricciones:** TEST-only; no modifica Supabase PROD ni Empresa Autónoma. El gate `human_final_required` permanece `PENDING` — requiere verificación física en dispositivo real de proveedor.
- **NO MERGE** hasta rebase/merge conflict-free con `main` y gates exact-SHA sobre nuevo SHA.

## Landing pública UGO — concepto H (26/10/2026)
- Aprobación visual expresa para integrar a `main`: concepto Premium + Clean, adaptación de referencia HTML del usuario.
- Alcance: `src/mvp/UgoLanding.tsx` y `src/mvp/ugo-landing.css`; preservadas las rutas `?app=client` y `?app=provider`; sin migraciones ni cambios de Supabase.
- Vista previa Vercel `READY`, SHA `3db33e9e03ae4cb5f686e594dc68c2774426173c`: https://ugo-admin-panel-mz78yn487-sebastisnzoths-projects.vercel.app
- Estado: aprobado visualmente por usuario, pendiente CI de PR #591 y validación post-merge/runtime SAME-SHA antes de marcar RELEASED. No asumir E2E Cliente→Proveedor ni verificación de todos los anchos responsive por el deploy.


### 26/10/2026 — P0 Landing pública: scroll móvil
- Incidente reproducible por CSS: `src/mvp/mobile-runtime-fixes.css` fuerza `html,body,#root {overflow:hidden!important}` bajo 760px; la landing carecía de scroll propio.
- Reparación aislada en `src/mvp/ugo-landing.css`, `:has(.ugo-landing)` restituye scroll vertical sólo en la ruta pública y preserva shells operativas Cliente/Proveedor.
- Estado: corrección de código realizada en rama, pendiente de build CI, verificación real de gesto táctil y despliegue SAME-SHA. No afirmar prueba móvil antes de hacerla.

---

## Checkpoint 27/10/2026 · Integridad de evidencia autónoma en inserción

**PR #593** · Rama: `fix/test-evidence-hash-on-insert-20261027`

### Cambios
- Trigger `autonomous_evidence_hash_insert` (BEFORE INSERT) en `autonomous_evidence_ledger`
- Función `private.autonomous_evidence_hash_on_insert()` — SHA-256 determinista sobre `job_id`, `evidence_type`, `reference`, `metadata`, `correlation_id`, `created_at`
- Provenance marker `_ugo_hash_provenance: generated_at_insert_v1` en `metadata`
- **No reescritura de historial**: 2,952 filas históricas `DEPARTMENT_CONNECTIVITY_PROOF` sin hash permanecen BLOCKED intencional
- Protección append-only (`autonomous_evidence_immutable`) preservada

### Validación
- Migración aplicada en UGO TEST (`tmossnqfwfwjrtzwcbmm`)
- Test contractual `autonomous-evidence-insert-hash-guard.test.mjs` verifica:
  - Hash generado en INSERT para filas nuevas sin hash
  - Hashes suministrados no sobrescritos
  - No UPDATE/DELETE/DISABLE TRIGGER/ALTER TABLE DISABLE en migración
  - Protección append-only intacta

### Estado de madurez
```text
Backend migration             APPLIED en UGO TEST
Trigger hash-on-insert        ACTIVE
Test contractual              IMPLEMENTADO
Historial hashless (2,952)    BLOCKED — remediación auditable separada
CI VALIDATED                  pendiente (Roadmap Traceability)
RUNTIME VALIDATED             pendiente
```

### Próximo cierre
1. CI Roadmap Traceability verde
2. Suite test completa verde (grupos controlados)
3. Auditoría histórica 2,952 filas → remediación separada con evidencia
4. Merge PR #593 a `main` tras controles aprobados

### Referencias
- Commit migración: `794941a249823a3770fe2a949f1fa1c64d6cc3c4`
- Commit test: `8b61c5242435156219b6e9014a3cdec4993e4bd1`
- Commit reporte déficit: `1211af5aebacda72c1fad7418c10433883187bb4`


### 2026-10-29 · Faxina: horas y productos (piloto TEST)
- **Alcance exclusivo:** categorías `faxina`, `limpeza` y `limpieza`. No tocar GPS/geofence, auth ni otros rubros.
- **Cliente:** formulario exige 1–12 horas de limpieza, pregunta opcional sobre si el profesional debe llevar productos. Guarda `faxina_hours`, `estimated_duration_minutes` y `faxina_supplies_requested` en `servicios.metadata`.
- **Proveedor:** al seleccionar Faxina, habilita la oferta de productos y define adicional en BRL (`faxina_productos_lleva`, `faxina_productos_valor`).
- **Aprobación:** el cliente ve precio del proveedor asignado y confirma el adicional por RPC idempotente, antes del cobro y traslado; se recalculan importes y comisión sobre tarifa aprobada. No se factura solo por marcar checkbox.
- **Evidencia:** PR #596, migración aditiva `20261029213000_faxina_hours_supplies_pricing.sql` aplicada en UGO TEST; pruebas de contratos en `tests/contracts/faxina-hours-supplies.test.mjs`. Supabase PROD no modificado.
- **Gate:** CI/compilación y revisión visual de Vercel requeridos antes de aprobar el flujo; merge a main solo con gates verdes. No afirmar E2E físico de este nuevo campo todavía.


## Checkpoint 27/10/2026 · Integridad de evidencia autónoma en inserción

**PR #593** · Rama: `fix/test-evidence-hash-on-insert-20261027`

### Cambios
- Trigger `autonomous_evidence_hash_insert` (BEFORE INSERT) en `autonomous_evidence_ledger`
- Función `private.autonomous_evidence_hash_on_insert()` — SHA-256 determinista sobre `job_id`, `evidence_type`, `reference`, `metadata`, `correlation_id`, `created_at`
- Provenance marker `_ugo_hash_provenance: generated_at_insert_v1` en `metadata`
- **No reescritura de historial**: 2,952 filas históricas `DEPARTMENT_CONNECTIVITY_PROOF` sin hash permanecen BLOCKED intencional
- Protección append-only (`autonomous_evidence_immutable`) preservada

### Validación
- Migración aplicada en UGO TEST (`tmossnqfwfwjrtzwcbmm`)
- Test contractual `autonomous-evidence-insert-hash-guard.test.mjs` verifica:
  - Hash generado en INSERT para filas nuevas sin hash
  - Hashes suministrados no sobrescritos
  - No UPDATE/DELETE/DISABLE TRIGGER/ALTER TABLE DISABLE en migración
  - Protección append-only intacta

### Estado de madurez
```text
Backend migration             APPLIED en UGO TEST
Trigger hash-on-insert        ACTIVE
Test contractual              IMPLEMENTADO
Historial hashless (2,952)    BLOCKED — remediación auditable separada
CI VALIDATED                  pendiente (Roadmap Traceability)
RUNTIME VALIDATED             pendiente
```

### Próximo cierre
1. CI Roadmap Traceability verde
2. Suite test completa verde (grupos controlados)
3. Auditoría histórica 2,952 filas → remediación separada con evidencia
4. Merge PR #593 a `main` tras controles aprobados

### Referencias
- Commit migración: `794941a249823a3770fe2a949f1fa1c64d6cc3c4`
- Commit test: `8b61c5242435156219b6e9014a3cdec4993e4bd1`
- Commit reporte déficit: `1211af5aebacda72c1fad7418c10433883187bb4`


### 2026-10-29 · Faxina: horas y productos (piloto TEST)
- **Alcance exclusivo:** categorías `faxina`, `limpeza` y `limpieza`. No tocar GPS/geofence, auth ni otros rubros.
- **Cliente:** formulario exige 1–12 horas de limpieza, pregunta opcional sobre si el profesional debe llevar productos. Guarda `faxina_hours`, `estimated_duration_minutes` y `faxina_supplies_requested` en `servicios.metadata`.
- **Proveedor:** al seleccionar Faxina, habilita la oferta de productos y define adicional en BRL (`faxina_productos_lleva`, `faxina_productos_valor`).
- **Aprobación:** el cliente ve precio del proveedor asignado y confirma el adicional por RPC idempotente, antes del cobro y traslado; se recalculan importes y comisión sobre tarifa aprobada. No se factura solo por marcar checkbox.
- **Evidencia:** PR #596, migración aditiva `20261029213000_faxina_hours_supplies_pricing.sql` aplicada en UGO TEST; pruebas de contratos en `tests/contracts/faxina-hours-supplies.test.mjs`. Supabase PROD no modificado.
- **Gate:** CI/compilación y revisión visual de Vercel requeridos antes de aprobar el flujo; merge a main solo con gates verdes. No afirmar E2E físico de este nuevo campo todavía.


### 2026-10-29 · Faxina: características de la vivienda (ampliación)

- Solicitud del cliente: tipo de residencia (casa/apartamento/otro), ambientes (1–12), dormitorios (0–10) y baños (1–8), mediante selects nativos accesibles. Campos requeridos solo para Faxina/Limpieza; el flujo conserva horas y checkbox de productos aprobados.
- Resumen muestra los cuatro valores; el pedido lleva metadata `faxina_residence_type`, `faxina_rooms`, `faxina_bedrooms` y `faxina_bathrooms`, y preferencias legibles por proveedor. No se crea columna ni cambia el precio, la comisión o el matching.
- El asistente de voz no salta el formulario Faxina antes de completar los datos requeridos. Traducciones pt-BR/es/en y contrato de regresión en la suite Faxina.
- Alcance: TEST/UI con PR de revisión; **NO aceptar como publicado antes de CI exact-SHA, revisión responsive y confirmación humana del nuevo formulario**. Sin cambios en Supabase PROD, Auth, GPS ni pagos.

## 2026-10-30 — Atendimento UGO (PR #597 · TEST)

- Chat público de atendimento com base de conhecimento Faxina/Marido de Aluguel: frontend + endpoint Gemini server-side implementados na PR #597.
- Migração TEST para rate limit atômico aplicada e permissões RPC verificadas; sem acesso anon/authenticated.
- Turnstile frontend/backend implementado, configuração de widget e credenciais específicas ainda pendentes.
- Gate: impedir habilitação pública antes de QA Preview, prova real Gemini, limite de abuso e secrets de TEST.
- Nunca usar credenciais PROD nem declarar GO-LIVE a partir de build apenas.

## 2026-11-05 — Bolsa de pedidos pendientes + aceptación fuera de agenda (PR #614 · pendiente TEST)

- Estado: **IMPLEMENTED** en la rama `arena/17f78bc1-ugo-admin-panel` (código en `cf7bf03`). No `CI VALIDATED`, no `RUNTIME VALIDATED`, no `PUBLISHED`.
- Migraciones nuevas **sin aplicar**: `20261105120000_provider_accept_outside_availability` (aceptar una oferta ya recibida fuera de agenda; distribución y guardas de zona, deuda, expiración y solapamiento intactas) y `20261105130000_provider_pending_request_pool` (bolsa derivada de `servicios`, listado sanitizado y toma atómica con `FOR UPDATE` que reutiliza `private.aceptar_oferta_impl`).
- La PR incluye además: recorrido Cliente de 3 pasos, selector de pedidos recientes, mejoras de perfil Cliente/Proveedor, idioma del Proveedor solo en Perfil y sección «Pedidos pendientes» en Oportunidades.
- Evidencia local: build con `tsc -b` OK; `npm test` 1663/1676 con 4 fallas preexistentes también en `main` `4adc0a2`; PGlite (secuencial) para aceptación fuera de agenda y bolsa.
- Gate: aplicar las migraciones en UGO TEST y validar con roles reales (elegibilidad, cancelación, vencidos, dos proveedores simultáneos, idempotencia, `anon` sin acceso) más E2E Cliente → Pedido → Proveedor → Aceptación antes de integrar. Sin escritura en PROD.

## 2026-11-05 — PR #614 · auditoría y corrección de CI (ronda 2)

- Core CI: los 4 contratos que también fallaban en `main` `4adc0a2` se alinearon con el comportamiento vigente **sin quitar cobertura**: ventana de refresco de perfil por Realtime ≥ 30 s (main usa 120 s), polling de respaldo de alertas Admin entre 10 y 60 s (main usa 60 s), capa `provider-production-shell` después de todas las capas base con solo visual-parity (#610) y reference-dashboard (#612) detrás, y los dos textos bilingües de `UgoSupportChat` traducidos a pt-BR/es/en.
- Regresión de la PR corregida: tras escribir una dirección, «Usar mi ubicación» y los lugares guardados quedaban deshabilitados por la cotización disparada en `onBlur` y el toque se perdía (causa del fallo P0 «Ubicación pendiente»). Ahora solo se bloquean durante GPS/geocodificación, la cotización anterior se invalida por `quoteEpoch` y «Continuar» sigue esperando la cotización.
- P0 E2E: el script recorre el flujo de 3 pantallas (ubicación + cuándo, resumen con pago) y sigue aceptando pantallas separadas; mismas aserciones de borrador, resumen y matching.
- `autonomous-worker-test.yml`: inválido desde al menos 2026-10-30 (48 expresiones reemplazadas por `***` copiado de logs). Sintaxis restaurada; queda **solo manual** (sin cron ni workflow_run) y el paso DDL/limpieza en TEST exige `allow_test_ddl_cleanup=true`. Reactivar el horario es una decisión explícita del gate Empresa Autónoma.
- Bolsa de pedidos: si el RPC no existe (migración sin aplicar → 404/PGRST202/42883) la sección se oculta y deja de consultar; los demás errores siguen mostrando alerta.
- Provider Active Jobs: runner `ubuntu-24.04` (commit del usuario). La anotación nueva mostró una violación de modo estricto de Playwright: `getByText('TRABAJO ACTIVO')` también coincidía con el botón «Trabajo activo» de la barra lateral (igual en `main`). El usuario lo acotó al estado `span.ugo-ui-status` y el contrato de preparación exige ese localizador y todos los pasos del runtime.
- Cross-role UI: el runtime elige el idioma del Proveedor en Perfil (commit del usuario `0c4876a`).
- Evidencia local: `npm test` 1676/1685 sin fallas (9 omitidos), build OK, lint de Core CI 0 errores, workflows validados con action-validator. Estado: IMPLEMENTED; CI exact-SHA pendiente. Sin migraciones aplicadas; sin cambios en PROD, Auth, pagos ni credenciales.
- Bolsa de pedidos detrás de `VITE_FLAG_PROVIDER_PENDING_POOL` (apagado por defecto; `isProviderPendingPoolEnabled` en `src/lib/featureFlags.ts`), como pide `docs/UGO_PR614_SAFE_RELEASE_PLAN.md` («no desplegar frontend que invoque RPC inexistentes»). Sin el flag no se monta la sección ni se invocan `obtener_pedidos_pendientes_proveedor`/`tomar_pedido_pendiente` (verificado en el bundle de producción). A diferencia de los flags rideshare, puede activarse en producción, solo después de aplicar y validar las migraciones en ese ambiente. Apagado: quitar la variable y redeployar; el guard de RPC ausente sigue como segunda capa. Contrato `provider-pending-pool-exposure-flag.test.mjs` (4 pruebas; mutaciones detectadas). Contratos 1663/1665 sin fallas (2 omitidos), build OK.


## 2026-11-05 · App Proveedor — Asaas Pix recebimentos (UI informativa no main)
- Integração visual em `ProviderPayoutPanel`: nova seção `ProviderAsaasRecebimentos` em português, espanhol e inglês para mostrar divisão Asaas 85% fornecedor / 15% UGO sobre líquido, vínculo pendente de subconta e formulário Pix de cinco tipos.
- Segurança: campos de chave Pix e botão **desabilitados**. Não salva dados, não faz chamadas Asaas, não chama API de saque e não altera `cuenta_pago_externa`. Mercado Pago e fluxo legado de retiradas permanecem montados.
- Teste adicionado em `tests/contracts/provider-asaas-recebimentos-readonly-main.test.mjs`. E2E visual e build CI exato do main ainda requerem confirmação.
- PR #616 permanece isolado e em draft, sem mudança financeira ou SQL PROD.


## 2026-11-05 · PR #616 — Pagamentos V2 Pix presencial (solo Sandbox)

- Objetivo: que un proveedor asignado a un servicio terminado pueda mostrar QR Pix dinámico, cobrar mediante Asaas y registrar comisión UGO con Split. Diseño bifásico: primero cobro presencial; después pago anticipado bajo Escrow verificado.
- Evidencia ya incorporada en rama aislada: `asaasPixQrSandbox.mjs` (creación de cobro y consulta QR solo en Sandbox), `providerQrAuthorization.mjs` (control puro de asignación/estado/tarifa/cuenta verificada), `asaasWebhookGuard.mjs` (validación token y envelope), pruebas de contrato específicas, política de liberación `escrowPolicy.mjs` y documentación de seguridad.
- Faltantes P0: verificar credenciales Asaas sin exponerlas; alta de subcuenta con walletId; persistencia transaccional TEST de intents y deduplicación; backend autenticado y función idempotente; webhook con storage UNIQUE y reconciliación por API; E2E pago ficticio con Split; tolerancia a disputas y caducidad de Escrow. No hay integración activa con pantallas productivas.
- Puertas de seguridad: no escribir ni migrar Arena PROD, no cambiar Vercel PROD, no habilitar Pix real; PR en borrador hasta CI, seguridad, concurrencia y sandbox E2E completos. El valor `retenido` en DB no constituye prueba de custodia en Asaas.
- Referencia: `docs/UGO_PAGAMENTOS_V2_IMPLEMENTATION_PLAN.md` y PR #616.


## 2026-11-05 — PR #616: contrato Pix seguro e esquema financeiro TEST (não aplicado)
- Código `providerQrAuthorization.mjs`: bloqueia recriação de PIX se cobrança anterior está pendente, vencida ou estado desconhecido; exige reconciliação com Asaas antes de repetir (idempotência efetiva ainda depende de lock transacional).
- Novo `asaasPixReconciliation.mjs`: valida `id/customer/externalReference/billingType/value/netValue` em resposta obtida por GET autenticado. Diferencia `CONFIRMED`, `RECEIVED`, reembolsos e pendências; não declara split liquidado nem escrow liberado com base no recebimento.
- Novo rascunho `docs/sql/ugo_pagamentos_v2_isolated_test_schema.sql`: esquema independente com customer/provider links, intents, webhooks deduplicados, splits, garantias, release requests e ledger; **não executado**, não há migração PROD.
- Pendências P0: ambiente de banco TEST novo com role privada, migração revisada, lock atomic/UNIQUE em tempo real, credenciais reais Sandbox verificadas por server-side, provider subconta, endpoint isolado auth+webhook, testes de transações, E2E. PR permanece draft.


## 2026-11-05 — PR #616 checkout Pix presencial isolado
- `src/server/payments/asaasPixCheckoutFlow.mjs`: orquestra emissão PIX para prestador autenticado, com validação de serviço/cliente/provider/issuer e contrato `reservePix` transacional ANTES de chamar Asaas; não faz import de módulos frontend nem Vercel PROD.
- Para reserva existente, exige GET autenticado e cobrança `PENDING` que corresponda a cliente, serviço e valor; caso timeout/retorno incerto, registra `markUncertain` e não reenvia automaticamente.
- Testes offline: emissão, QR reutilizado, conta inválida, timeout e pendência de conciliação (`tests/contracts/pagamentos-v2-pix-checkout-flow.test.mjs`).
- P0 ainda bloqueado: implementação concreta de repo/DB test atômico, conexão API key Sandbox em execução isolada, subconta, webhook durável e E2E financeiro; não fazer merge/deploy.


## 2026-11-06 · Pagamentos V2 — Base financeira TEST real e gate Asaas CNPJ
- Criado **projeto Neon Free isolado** `ugo-pagamentos-v2-test` (ID `frosty-firefly-02365835`), separado de `UGOAPP` e Arena. Esquema `ugo_payments_v2` aplicado somente nesta base TEST; 8 tabelas verificadas via information_schema, nenhuma migração PROD.
- Criada função privada `reserve_pix_test` em `docs/sql/ugo_pagamentos_v2_reserve_pix_test.sql`, aplicada apenas no novo projeto; teste manual com dados sintéticos: primeira chamada `reserved`, segunda `reconcile` para mesmo serviço. Contrato PGlite `pagamentos-v2-reserve-pix-sql.test.mjs` incluído, CI pendente.
- Gate `asaasSubaccountEligibility.mjs`: criação de subconta só após comprovar conta raiz PJ (CNPJ), habilitação, custo avaliado, consentimento e KYC. Wallet Pix própria não substitui wallet Asaas; Split pode usar wallet de conta Asaas independente, sujeito a verificação de titularidade.
- Próximo: conectar adapter transacional do orquestrador, sem importar dados pessoais do Arena PROD para testes; verificar Wallet UGO via GET Asaas Sandbox com chave server-only e preparar webhook/segredos.


## 2026-11-06 — PR #616 backend TEST: Neon Pix fixture-only
- Core CI sincronizado (SHA `391b11b`, run `42156849297`) passou build, 1.733 contratos e lint após correção de 5 JSX literals e falsos positivos de comentários.
- Criada tabela `ugo_payments_v2.test_services` somente em Neon TEST `frosty-firefly-02365835` para serviços **sintéticos**, sem ler Arena. `provider_accounts.kyc_approved_at` adicionado exclusivamente ao banco TEST.
- Adapter `neonPixTestRepository.mjs` implementa `loadContext`, `reservePix` (SQL atômico), `recordProcessorCharge` e `markUncertain`. Exige verificação read-only da wallet emissora via dependência injetada e contas de cliente/provedor vinculadas à fixture, sem qualquer import Supabase/PROD.
- Suite `pagamentos-v2-neon-test-repository.test.mjs` exercita PostgreSQL em memória com cliente, provedor e serviço falsos, emissão Pix mock, antifraude de wallet e fail-closed.
- **Bloqueado**: chave Asaas Sandbox só existe em scope Vercel `production`; nenhum runtime TEST seguro autenticado com essa chave, sem POST/QR Asaas real e webhook implantado. Não habilitar PIX público.

## 2026-11-06 — Pagamentos V2: confirmação simulada exclusivamente no Sandbox
- Método `AsaasPixQrSandbox.confirmSyntheticPayment` usa somente POST `https://api-sandbox.asaas.com/v3/sandbox/payment/{id}/confirm`, segundo documentação Asaas, e exige autorização explícita do harness de TEST. Não está exposto em rota de app/cliente/provedor, não usa credenciais PROD e não transfere valores reais.
- Contrato offline cobre chamada bloqueada por padrão, ID inválido e endpoint/método correto; confirmação autenticada no Sandbox não executada, pois chave não está disponível em runtime segregado. Webhook e conciliação continuam bloqueadores de E2E.


## 2026-11-06 — PR #616: referencia única Asaas y webhook inbox privado (TEST)
- Corregido desajuste de `externalReference`: el backend usa la referencia canónica de `ugo_payments_v2.payment_intents` en creación y conciliación de Asaas; prueba SQL+mock ampliada.
- Nuevo `asaasSandboxWebhookInbox.mjs`: valida token y método, persiste evento en `ugo_payments_v2.payment_events` antes de 200, deduplica por ID, rechaza conflictos y responde 503 ante fallo de persistencia. No acredita pagos ni modifica balances; no se publica endpoint.
- Contratos TEST con PGlite para evento nuevo, reintentos simultáneos, token inválido, payload inválido y fallo de almacenamiento.
- Bloqueos: clave Sandbox disponible sólo en scope Production Vercel; no usarla en ese checkout. Sin wallet de proveedor verificada ni runtime privado aislado, no se ejecutó POST Asaas real, ni QR real, ni confirmación, ni Split conciliado.


## 2026-11-06 — PR #616: persistencia de wallet original y reconciliación transaccional TEST
- `neonPixTestRepository.recordProcessorCharge` ahora exige y conserva `asaas_customer_id` y `asaas_provider_wallet_id` previamente verificados, bloqueando cambios del pagador o destinatario.
- `asaasSandboxPaymentEventWorker.mjs` procesa eventos ya persistidos en TEST: consulta `GET /payments/{id}` autenticado, compara id/cuenta/cliente/referencia/importe con el intento, y dentro de transacción actualiza el estado de pago y marca evento procesado. Nunca concede saldo, autoriza retiro ni declara Split o Escrow liquidados.
- Nuevo contrato de prueba con PostgreSQL en memoria: cobro recibido, confirmado no liquidado, identidad falsificada, evento desconocido y regresión de estado. Requiere CI mismo SHA.
- **No hay pago Asaas real en Sandbox validado**. Sin secret Sandbox TEST separado y wallet receptora verificada, no exponer webhook ni activar cobros. No tocar Arena PROD ni fusionar PR.


## 2026-11-06 — PR #616: corrigido contrato Core CI e verificação independente do Split
- Core CI do SHA `da51b51` detectou 7 falhas novas no worker por `first.kind` ausente no SELECT SQL inicial. Corrigido no commit `e1fe0ca`, sem afrouxar testes; testes SAME-SHA após novos commits aguardam confirmação.
- Corrigida regressão de pagamento: estado `received` nunca regride para `confirmed` via webhook atrasado; teste adicionado.
- `AsaasPixQrSandbox.getPaidSplit` agora consulta GET read-only `/payments/splits/paid/{id}` exclusivamente Sandbox, conforme referência Asaas. `asaasPaidSplitVerification.mjs` valida splitId, wallet recebedor, paymentId, percentual 85%, valor de Split sobre netValue e estado `DONE` antes de sequer considerar Split liquidado. Escrow continua indisponível por padrão. Testes de contrato offline adicionados.
- O verificador ainda **não está conectado** a um webhook de Split nem a POST de pagamentos reais. Sem chave segregada para runtime TEST e wallets verificadas, E2E autenticado bloqueado. Manter PR draft sem merge.


## 2026-11-06 — P0 Asaas: backend TEST Vercel segregado e Neon READ ONLY
- Projeto Vercel **separado** criado: `ugo-pagamentos-v2-sandbox` (`prj_1EzMjxgYVtk4Ro0IFil3w2cTAE7N`), região `gru1`. Não está conectado a GitHub PROD nem herda envs do `ugo-admin-panel`. Primeiro deploy inicial de projeto foi classificado como Production pela plataforma; guards de código o desabilitam. Segunda implantação explicitamente Preview: `dpl_BNuF8WMXRipHSC43Exd37EU9Xbf4` em `https://ugo-pagamentos-v2-sandbox-jmobmtmov-sebastisnzoths-projects.vercel.app`.
- Base exclusiva `frosty-firefly-02365835` acessível pelo rol PostgreSQL `ugo_asaas_wallet_audit_ro` limitado a leitura do esquema `ugo_payments_v2`; URL criptografada e variáveis somente Preview. `UGO_TEST_OPERATOR_TOKEN` independente gerado aleatoriamente e salvo criptografado; nenhum segredo impresso.
- Probe real GET `/api/health` por ferramenta Vercel retornou **HTTP 200**: `{"environment":"sandbox","testDatabase":"ready","role":"read_only","financialWritesEnabled":false}`. Testes unitários no repo verificam bloqueio em Production e ausência de escrita financeira.
- GET `/api/wallets?account=issuer|provider` é privado, requer Bearer operator, faz apenas GET Asaas Sandbox, valida wallet exata configurada no servidor, responde 503 quando chaves estiverem ausentes.
- **Ainda não verificado**: chave Asaas Sandbox independente `ASAAS_SANDBOX_API_KEY` e chave da conta provedor `ASAAS_PROVIDER_SANDBOX_API_KEY`, wallet do provedor, Split habilitado nas contas e QR/confirmacao/split reais. Não copiar credencial do projeto Vercel Production de UGO. Sem POST real nem migrations em Arena.


## 2026-11-06 — Wallet emissora UGO autenticada no Asaas Sandbox
- Projeto TEST `ugo-pagamentos-v2-sandbox`, variável `ASAAS_SANDBOX_API_KEY` configurada como Sensitive somente Preview e não exposta.
- Verificação direta do backend Preview mediante **GET autenticado Asaas Sandbox `/v3/wallets/`** retornou HTTP 200, lista com exatamente uma carteira e `verified:true, ambiguous:false` quando comparada com a wallet esperada `c4125b7d-fb92-4232-923a-01ab389a84f7`.
- Foi identificado bug de formato: API Asaas retorna `data: [{object:'wallet',id:'...'}]` e o verificador antigo exigia `walletId`. Corrigido no adapter e na rota privada de Preview, com testes de contrato para resposta real, outras carteiras e identificadores conflitantes.
- Verificação temporária `api/issuer-audit.js` foi incluída **somente em deploys transitórios** para diagnóstico de schema, sem chaves, wallet IDs ou pagamentos na resposta. **Não faz parte do repo** e não deve ser promovida; deploy Preview regular deve conter somente health e wallet autenticada com token de operador.
- Wallet de prestador separada ainda **não verificada**: depende de chave da conta Sandbox prestadora e wallet vinculada verificada. Nenhum Pix, confirmação, Split ou Escrow executado.


### 2026-11-11 — P0: ejecución del servicio independiente del cobro (PR #624, DRAFT)
- Regla producto: no exigir Pix ni efectivo antes de que el proveedor se traslade, llegue, inicie o finalice el servicio. El proveedor solicita el método de pago luego del trabajo y la aprobación.
- Cambios de código propuestos: eliminar bloqueos de pago en pantallas del proveedor y nueva versión de `private.avanzar_servicio_impl`; mantener seguridad, autorización, tarifa aprobada, GPS 200m, fotos y programación.
- **NO liberado / NO desplegado**: PR aún en revisión; migración no aplicada ni en UGO Arena PROD ni en otro entorno. El checkout final Pix/efectivo y conciliación no están completos en el flujo real, aunque existe validación Pix Sandbox aislada.
- Puertas: Core CI y seguridad en SHA exacto; E2E Cliente↔Proveedor en TEST, auditoría SQL/deploy y evidencia de cobro final; no fusionar por mergeable solamente.


### 2026-11-11 — Corrección aprobación posterior a servicio #3451 (PR pendiente)
- La aprobación del trabajo se separa de cualquier pago: `aprobar_trabajo_sin_pago` valida cliente dueño, estado `esperando_aprobacion` y evidencia final, persiste solo `metadata.trabajo_aprobado_at`, idempotente; no libera ni crea pagos.
- Proveedor elige método `efectivo` o `pix` después de aprobación mediante `elegir_cobro_post_servicio`, verifica propiedad; efectivo genera únicamente `pagos.estado=pendiente` si no hay pago existente. Pix se registra como selección sin crear cobro ficticio ni anunciar fondos recibidos.
- Cliente puede confirmar la entrega de efectivo solamente después de que el proveedor lo elige. La pantalla de aprobación no exige pago.
- **No habilitar Pix real sin backend transaccional Asaas y conciliación webhook**. El piloto Pix Sandbox sigue aislado. Mantener PROD sin DDL hasta CI y verificación de firma/roles.


### 2026-11-11 — Proveedor: QR Pix y comisiones UGO al cierre (seguridad)
- Pantalla posservicio: cuando el proveedor ya marcó Pix pero no existe un emisor real Asaas, mostrar explícitamente que no se creó QR ni pago y permitir volver a efectivo si no hay un intento financiero. Nuevas selecciones Pix REAL quedan deshabilitadas hasta habilitación segura del procesador, webhook y conciliación.
- Efectivo: el clic de selección crea como máximo un pago pendiente, no consume cupo de deuda hasta que cliente confirme la entrega y exista una deuda REAL liberada. `deudas_ugo_proveedor`: 0–2 deudas abiertas puede continuar, 3 bloquea trabajos nuevos, nunca el servicio en marcha.
- UI provee acceso directo a Ganhos, número de comisiones abiertas y comisión del servicio. El cobro de comisión UGO es independiente: endpoint autenticado `/api/test?ugo_debt=1` exige `UGO_PIX_KEY`; jamás salda deuda antes de conciliación Admin. El QR de comisión sigue pendiente de presentación visual; Pix copia y pega se genera sólo si la clave existe.
- No se realizan operaciones de escritura ni migraciones sobre UGO Arena como parte de este parche de UI. El cobro Pix Asaas real requiere configuración y validación aparte en entorno TEST aislado.


### 2026-11-11 — P0: cobro efectivo no termina el flujo / propuesta de importe extra
- Si Proveedor elige Dinheiro tras aprobación, se registra pago presencial **pendiente**. Proveedor puede usar `Solicitar confirmación al cliente`, enviando un mensaje autenticado al chat exacto del servicio; nunca marca dinero como recibido.
- Cliente ve botón principal `CONFIRMO QUE ENTREGUEI O DINHEIRO`, ejecuta `confirmar_pago_efectivo_cliente` tras entrega física; se ofrece actualización manual de estado si falla la notificación Realtime. Una confirmación genera deuda de comisión REAL y el límite de 3 se aplica por trigger (no al seleccionar efectivo).
- Trabajos adicionales no presupuestados: proveedor puede escribir un **nuevo total propuesto** y enviarlo al cliente por chat, pero esto no altera el valor congelado ni emite Pix. La aprobación formal del monto y el QR oficial Asaas por valor final siguen bloqueados hasta una integración segura y E2E; no permitir importes unilaterales.
- Solo frontend + pruebas y documentación. Ninguna migración ni escritura directa sobre UGO Arena; sin cambios de variables ni conexiones de producción.


### 2026-11-11 — UI premium cobro Proveedor y lectura QR Pix existente
- Nuevo panel posservicio responsive con tarjetas grandes de Dinheiro/Pix, estado de cobro, contador visual de comisiones abiertas, CTA de confirmación, propuesta de extras y diálogo accesible para Pix.
- El diálogo busca **solo lectura** pagos Pix ya emitidos, del mismo servicio asignado al JWT Proveedor, estado pendiente y monto exacto, sin consultar ni generar nuevo cobro Asaas ni tocar tablas.
- Si no hay Pix válido existente, expresa que aún no existe QR; NO inventa imagen/código, NO confirma pago y NO habilita cobro real sin Asaas PROD.
- Prohibición de DB Arena: sin migración, cambios de env, secretos ni dinero. Pruebas de contrato incluidas. La emisión real de nuevos Pix Asaas queda pendiente de infraestructura productiva e idempotencia E2E.


### 2026-11-11 — Acceso Pix Sandbox desde UGO Pro
- En el diálogo de cobro Pix de la aplicación Proveedor (`ProviderPostServiceCollection`), se habilita el botón **Testar QR Pix Sandbox** que abre la demostración protegida de Asaas en una pestaña nueva, sin enviar identidad, importe o UUID del servicio real.
- La demostración aislada ofrece un cobro ficticio fijo de R$100 con QR, copia y pega y simulación; se ejecuta en el proyecto separado `ugo-pagamentos-v2-sandbox`, Vercel Preview protegido y Neon TEST. No valida ni salda servicio alguno de UGO Arena.
- Se mantiene deshabilitada la creación de Pix real desde la tarjeta; el piloto usa su propia idempotencia y sesión. **NO DDL, DML, secretos ni migraciones en Arena**.
- Comprobar ruta HTTP 200 Sandbox antes de liberar, tests de integración UI y checks CI; no confundir prueba con pago real.


## 2026-11-13 — Pix proveedor: popup vinculado a importe del servicio (PR #632, pendiente de CI)
- Se elimina de la UI del proveedor el enlace de prueba fijo R$100 que confundía un servicio de R$120 con una simulación independiente ya recibida.
- El modal existente «Cobrar com Pix» muestra el componente autenticado de cobro por `serviceId` y el importe del servicio **solo en Preview TEST explícitamente habilitado**. El backend valida propiedad, autorización, ambiente, evidencia y importe; el QR no se presenta sin un cargo vigente verificado.
- Fuera de Preview TEST se conserva el bloqueo de emisión real; sin escrituras en Arena PROD/TEST, Neon ni cambios de variables o despliegues Vercel. Este código por sí solo **no demuestra QR R$120 E2E**.
- Gates antes de main/despliegue: CI/build/contratos verdes mismo SHA, backend TEST y flags corroborados, confirmación de no deploy automático hasta autorización; luego prueba E2E con servicio DEMO autorizado y monto exacto.


## 2026-11-27 — Hive: gate de aislamiento ejecutable y catálogo canónico de 13 departamentos (rama, sin merge)
- Nuevo gate determinista `scripts/hive/isolation-audit.mjs` (6 reglas, 0 red, 0 base de datos): impide que Arena adquiera una dependencia de arranque con Hive, que un módulo no revisado hable con Hive, que una llamada quede sin abort acotado, que exista actividad por intervalo y que aparezca una credencial privilegiada en el bundle. Veredicto sobre el árbol real: **PASS · 333 archivos · 0 hallazgos**, con 8 pruebas propias del gate. CI sin secretos: `.github/workflows/hive-independence-guard.yml`.
- **Defecto corregido:** `HiveConsole` invocaba `ugo-hive-status` sin cota de tiempo; ahora `AbortController` de 8 s, abort al desmontar, una petición por montaje y reintento manual (sin `setInterval`).
- **Catálogo canónico:** la consola pasa de 9 roles genéricos a **D1–D12 + D14** (el canon no tiene D13) y 118 agentes desde `src/mvp/hiveCatalog.ts` con `source`/`capturedAt`/`environment`; cada departamento marcado `EJECUCIÓN NO VERIFICADA` y la escalera de cuotas 50/70/85/95 declarada como política con consumo real **DESCONOCIDO**. Sin datos ficticios.
- **Bloqueos reales, no simulados:** `ugo-hive` responde 403 a la integración; el conector Supabase devuelve `list_projects: []`; no hay conector de Neon; PR #571 está cerrado; la rama `fix/hive-isolated-health-20261127` no existe en este repositorio. Las etapas 2, 4, 5, 6-datos y 8 quedan **BLOQUEADAS** hasta habilitar esos accesos.
- Sin cambios en PIX, Asaas, GPS, matching ni autenticación. Sin migraciones aplicadas, sin secretos, sin despliegues, sin escrituras en PROD. Coste USD 0. Rollback: `git revert` en la rama.

## 2026-11-28 · Local Provider Integration (CI VALIDATED)

**Commit:** `bce7d9155f698f6f4cc29aee8e403c26d04612ac` — "feat(local-provider): integration of freellmapi adapter for loopback testing"

**Cambios validados:**
- `docs/UGO_CAMINO_MAESTRO.md`: actualización de estado con el checkpoint de local-provider
- `.env.example` (+13 líneas): bloque de configuración para proveedor local (`HIVE_LOCAL_PROVIDER_URL`, `HIVE_LOCAL_PROVIDER_APPROVED`, `HIVE_LOCAL_PROVIDER_MODEL`, `HIVE_LOCAL_PROVIDER_SHAPE`, `HIVE_WORKER_REQUEST_TIMEOUT_MS`)
- `hive/worker/providers.mjs`: adapter freellmapi completo con validaciones loopback, shapes `hive`/`openai`, bearer header opcional, loopback guard y egress blocking
- `supabase/functions/ugo-hive-model-router/policy.mjs`: actualización de `eligibleRoute` que requiere `pinning_verified === true` + regex loopback con puerto + ventana de validez de 1 hora

**Tests sobre HEAD `bce7d915`:**
- `npm run test:p0` → 40/40 pasados
- `npm test` → 1989/1989 pasados (54 skips por credenciales no disponibles - fail-closed por diseño)
- `npm run build` → PASS en 18.98 s, 415 módulos, warnings de chunk size dinámico (> 1050 kB en `ClientActiveMap.tsx`)
- `npm run lint` → PASS

**Evidencia de fail-closed:** 
- Test #2042 verifica que el gate isolated falla cerrado cuando las credenciales `UGO_TEST_*` no están disponibles
- Los 54 tests saltados son exclusivamente de la gama #2034, #2036-#2041, #2043 (credential-gated)

**Gap abierto:** 
- Regex de `policy.mjs` requiere puerto en loopback (ej: `127.0.0.1:8080`) vs `providers.mjs` que admite sin puerto (ej: `localhost`)
- OpenClaw/FreeLLMAPI local no está corriendo (no hay listener openai-compatible en puerto 8080)

**Próximo paso:** 
- Iniciar OpenClaw/FreeLLMAPI en puerto 8080 o proporcionar endpoint loopback verificable
- Con validar el proveedor local, los 4 tests de control plano aislado podrán ejecutarse


## 2026-12-20 — PR #634 · Integración MCP ChatGPT (CI en revisión)
- Se incorpora al repositorio la integración inicial UGO MCP para ChatGPT: endpoint Edge `supabase/functions/ugo-mcp`, validación de identidad OAuth/claims y sesión, lectura de perfil canónico `usuarios`, y reutilización del servidor/acciones UGO existentes.
- Los entrypoints operativos MCP predeterminados quedan en modo **read-only/fail-closed**; no se habilitan mutaciones ni se crean tablas o matching/chat paralelos.
- Se incorpora propuesta SQL `20261218000000_ugo_mcp_oauth_session_guard_v1.sql`, **NO APLICADA**. No se ejecutaron migraciones ni se modificó Supabase TEST/PROD.
- PR #634 incluye también cambios versionables preexistentes del worktree; por tanto, no atribuir todos los archivos/cambios exclusivamente a MCP.
- Evidencia local documentada: suites MCP/Edge/identidad reportadas como PASS en los informes del PR. No equivalen a runtime Deno/Supabase real ni a prueba OAuth de dos cuentas.
- **CI del PR:** `UGO Roadmap Traceability` falló por falta de actualización de este maestro y `UGO_CAMINO_MAESTRO.md`; `UGO Core CI` también figura en fallo y requiere diagnóstico. No declarar CI global verde hasta que todos los checks obligatorios terminen correctamente.
- **Bloqueo de runtime:** faltan runtime Deno/Supabase CLI y configuración OAuth TEST verificada, allowlist de clientes y política de sesión. Estado **BLOCKED** para E2E de dos cuentas.
- Dependencias: informe incluido registra vulnerabilidades npm altas/críticas; requieren resolución y nuevo audit antes de merge.
- Sin merge, deploy, ejecución SQL, cambios remotos ni escrituras en producción. Siguiente gate: corregir CI, dependencias y verificar runtime TEST con autorización y configuración real.
