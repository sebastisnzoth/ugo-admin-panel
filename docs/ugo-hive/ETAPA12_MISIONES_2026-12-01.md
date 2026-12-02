# Etapa 12 · Misiones persistentes de la empresa · Evidencia (2026-12-01)

Rama `arena/2ba4dde9-ugo-admin-panel`, base `79e0ce12` (persistencia de la etapa 11).
Todo lo que sigue se ejecutó en este árbol. Lo que no tiene evidencia dice **UNKNOWN**; lo que
no se ejecutó dice **PENDIENTE** y nunca se presenta como hecho.

Restricciones respetadas: **TEST solamente**, PROD intacto, sin fusión a `main`, **cero
inferencia**, **cero trabajos encolados**, **ningún agente activado**, ninguna cuota ni timeout
ampliados, ningún servicio pagado, ninguna credencial expuesta y sin tocar los seis archivos
restaurados del runtime local.

---

## 1 · Persistencia conectada con la consola

La etapa 11 dejó las tablas y el registro de misión, pero la consola no las leía y la vista
`company_mission_readback` devolvía `final_human_decision = 'PENDING'` **en duro**: un valor que
nunca podría cambiar. La etapa 12 cierra eso:

| Antes | Ahora |
| --- | --- |
| La consola mostraba solo el plan en memoria (`company-state.mjs`) | Lee las misiones persistidas por el endpoint autenticado y las pinta en la pestaña «Empresa» |
| `final_human_decision` era un literal `'PENDING'` | Hay tabla de decisión (`hive.company_mission_decision`) y la vista/función la refleja |
| No había forma de registrar hallazgos ni recuperaciones | `company_findings` y `company_recovery_log`, con evidencia obligatoria |
| El worker podía recibir contexto de un plan de empresa sin misión registrada | `worker_plan_context` se niega (devuelve `NULL`) en tres casos nuevos |

Migración nueva: `hive/neon/migrations/12_stage12_company_missions.sql` (aplicada por el paquete
estándar; `apply.sh` ya la enumera).

## 2 · Lectura autenticada de las tres piezas

`hive.console_company_missions(p_user)` y `hive.console_company_mission_state(p_user, p_request)`
son `SECURITY DEFINER` **acotadas al usuario del token**: filtran por `requested_by = p_user`.
Cubren `company_missions`, `company_rotation_log` y el contenido que la etapa 11 exponía en
`company_mission_readback`; esa vista se **revoca** a todos los roles de consola y de worker,
porque una vista global con un rol de lectura compartido permitiría leer misiones ajenas.

API (Render TEST): `GET /api/hive/company/missions` y `POST /api/hive/company/mission`.
`GET /healthz` sólo anuncia la capacidad `company_missions` si la migración 12 existe en el
destino y el rol de lectura puede ejecutar la función; en caso contrario la anuncia ausente y la
ruta responde 404. **Esto todavía no está desplegado en Render**: ver bloqueos.

## 3 · Worker y departamento operativo

- El contrato de delegación **no cambia de firma ni de versión** (`hive.worker_plan_context(uuid,
  text, bigint)`, versión `stage8-delegation-v2`), porque el runtime local puede estar
  verificándolos. Añade dos campos: `plan_version` y `company_guard`.
- Para planes `company-mission-v1` el contexto exige además: **misión registrada**, **sin decisión
  final** y **sin hallazgo HIGH/BLOCKER abierto en esa tarea**. Sin eso devuelve `NULL`, y el
  worker ya trata `NULL` como negativa (`DELEGATION_REFUSED`).
- `company-routing.mjs` decide qué turno puede correr y qué rotación hace falta: no activa a
  nadie. Cuando el agente correcto está `REGISTERED`, la respuesta es `ROTATION_REQUIRED` con el
  par `previous → next`, nunca una activación silenciosa.

## 4 · Rotación que conserva a Hugo

`hive.company_rotate_agent` (etapa 11) sigue siendo la única vía real de rotación, y exige
`current_user = hive_owner`, `plan_execution_authorized = false`, `max_operative_agents = 2`,
`hugo` operativo, ausencia de trabajos en cola o autorizaciones vigentes y dependencias
`VERIFIED`. La etapa 12 añade el cálculo del lado del software: `applyRotation` es una simulación
pura con tres rechazos explícitos (`HUGO_IS_PROTECTED`, `TARGET_NOT_REGISTERED`,
`CENSUS_NOT_TWO`) y el techo de dos operativos se comprueba, no se asume.

**Nada de esto se ejecutó.** En TEST, `max_operative_agents` está en `1` según el paquete; subirlo
a `2` es una decisión de operador y aquí no se tomó.

## 5 · Autorización previa ≠ aprobación final

Dos hechos, dos tablas, dos funciones:

| Compuerta | Dónde vive | Quién la ejerce | Qué habilita |
| --- | --- | --- | --- |
| Autorización de ejecución | `hive.plan_authorization` (`EXECUTE_APPROVED`) | Super Admin, antes de ejecutar | Encolar tareas (con el interruptor encendido) |
| Decisión humana final | `hive.company_mission_decision` (`APPROVED`/`REJECTED`) | Super Admin, después de ejecutar | Nada: no enciende el interruptor ni encola |

Aprobar el resultado exige, en la base: autorización previa vigente, las cuatro tareas
`SUCCEEDED` con `delegation_verified = true` y **cero hallazgos abiertos**. La función devuelve
`execution_authorized: false` y no escribe `hive.settings`. La decisión es inmutable
(`DECISION_ALREADY_RECORDED`): corregirla exige una decisión nueva, no reescribir la anterior.

## 6 · Recuperación segura

`planRecovery` clasifica `TIMEOUT`, `PARTIAL`, `INTERRUPTED` y `FAILED`; propone **un** reintento
(`MAX_RETRIES = 1`) con el intento y la referencia de evidencia, y escala (`requires_human`)
cuando hay pérdida de evidencia, hallazgo bloqueante, fallo sin motivo o segundo intento. La base
lo refuerza: `RETRY_LIMIT`, `TASK_ALREADY_SUCCEEDED`, `BLOCKING_FINDING_OPEN`,
`RECOVERY_WITHOUT_EVIDENCE` y un índice único por `(misión, tarea, acción, intento)`.

## 7 · Pruebas

Con PostgreSQL real disponible en este entorno (`pgserver`), **ya no se omite ninguna prueba de
base**: las 57 que antes se saltaban ahora se ejecutan.

| Suite | Casos | Resultado |
| --- | --- | --- |
| `tests/hive/*.test.mjs` | **409** | **409 pasan · 0 fallan · 0 omitidas** |
| `tests/contracts/*.test.mjs` | **1880** | **1879 pasan · 2 omitidas · 0 fallan** |
| `npx tsc -b` | — | OK |
| `npm run build` | — | OK |
| `npm run lint` | — | **0 errores** (1014 avisos, los mismos de antes menos uno) |
| `npm run audit:i18n` | — | 0 literales accionables |

Nuevas suites de la etapa 12:

- `company-missions-db.test.mjs` — **PostgreSQL real**: la migración aplica y se autoverifica;
  registrar la misión real persiste sin autorizar; siete planes manipulados se rechazan por su
  código; otro Super Admin ve cero misiones; el rol de lectura no puede escribir ni decidir; el
  rol de worker no ve tablas ni decide; decisión final separada (con sus tres negativas); un solo
  reintento; y el contexto del worker devuelve `NULL` con decisión final, con hallazgo
  BLOQUEANTE abierto o sin misión registrada, y devuelve contexto cuando se cumplen las tres.
- `company-missions-sql.test.mjs` — invariantes del texto que se aplica (sin concesiones a
  `PUBLIC`, sin escritura de ajustes, sin activar agentes, sin encolar, lectura acotada).
- `company-routing.test.mjs` (9) — rotación con techo, hugo protegido, compuerta humana.
- `company-recovery.test.mjs` (7) — un reintento, evidencia conservada, escalamiento.
- `company-persistence.test.mjs` (6) — sin prompts ni secretos, evidencia obligatoria.
- `company-api.test.mjs` (7) — autenticación, origen, UUID, forma estricta, capacidad honesta.
- `hive-company-missions-console.test.mjs` (6) — el cliente **se compila y se ejecuta** contra
  `fetch` simulado: rutas, cuerpo, validación, errores y ausencia de sondeo.
- `stage12-installer.test.mjs` (6) — el instalador se ejecuta de verdad sobre un runtime falso.
- `company-stage12-report.test.mjs` (5) — el informe de los 13 departamentos y del ensayo final.

## 8 · Los 13 departamentos y sus capacidades

`node scripts/hive/company-stage12-report.mjs` los enumera con agente, perfil, capacidades y
responsabilidades, y calcula la rotación de la cadena con el censo **declarado** de TEST:

| D | Departamento | Agente | Capacidades |
| --- | --- | --- | --- |
| 1 | Dirección Ejecutiva | `executive-orchestrator` | PLANIFICAR · PRIORIZAR · CONSOLIDAR · ESCALAR |
| 2 | Operaciones | `operations-agent` | OPERAR · INFORMAR |
| 3 | Atención al Cliente | `client-support-agent` | ATENDER · CLASIFICAR · ESCALAR |
| 4 | Proveedores | `provider-onboarding-agent` | VERIFICAR · ONBOARDING · RECHAZAR |
| 5 | Crecimiento | `growth-expansion-agent` | PROPONER · MEDIR |
| 6 | Fraude y Confianza | `fraud-detection-agent` | INVESTIGAR · CLASIFICAR · ESCALAR |
| 7 | Finanzas | `finance-agent` | CONCILIAR · INFORMAR |
| 8 | Ingeniería de Software | `software-engineering-agent` | IMPLEMENTAR · PROBAR · DOCUMENTAR |
| 9 | Control de Calidad | `qa-director` | DEFINIR_ACEPTACION · REVISAR · RECHAZAR |
| 10 | Legal | `legal-intelligence-agent` | REVISAR · CITAR · ADVERTIR |
| 11 | Marketing | `marketing-brand-agent` | REDACTAR · LOCALIZAR |
| 12 | Producto | `product-manager-agent` | ESPECIFICAR · PRIORIZAR |
| 14 | Auditoría Interna | `internal-auditor` | AUDITAR · VERIFICAR · REPORTAR |

Carta válida (`ok: true`, cero problemas): 13 exactos, una sola raíz ejecutiva, D9 y D14
independientes y sin supervisar a nadie, sin ciclos.

## 9 · Ensayo integral final (preparado, no ejecutado)

`node scripts/hive/company-stage12-report.mjs --json` emite los 11 pasos con su modo:

- **OFFLINE** (5): carta, plan de misión, controles, rotación, recuperación.
- **POSTGRES_LOCAL** (3): esquema y persistencia, separación de compuertas, contexto del worker.
- **REQUIRES_NEON** (1): aplicar la migración 12 en Neon TEST.
- **REQUIRES_HARNESS** (1): ejecución real de la cadena con evidencia de identidad.

Los dos últimos **no se ejecutaron**. No hay ninguna prueba en este documento que afirme una
ejecución real, y las que simulan estados lo dicen en su nombre y en su comentario.

## 10 · Qué se entregó para el runtime local

Un único instalador: `hive/runtime/install-stage12-company-missions.sh`.

- Copia **sólo** `company-routing.mjs`, `company-recovery.mjs` y `company-persistence.mjs`.
- Lista negra explícita con los seis archivos restaurados y los adaptadores locales; si alguno
  apareciera en la lista de copia, se niega a ejecutar.
- Respaldo con manifiesto y huellas SHA-256 antes de copiar; `node --check` y humo real después;
  **rollback automático** si algo falla; `--rollback <stamp>` para deshacer.
- Modo seco por defecto. **No se ejecutó en el Mac**: aquí no existe ese runtime.

## 11 · Bloqueos reales

1. **Neon TEST no se tocó**: este entorno no tiene conexión a la base. La migración 12 está
   probada contra PostgreSQL real local con la réplica del esquema, pero **no está aplicada** en
   Neon. `applied_in_neon: UNKNOWN` lo declara.
2. **Render HIVE TEST no se redesplegó**: las rutas nuevas de la API sólo existirán allí cuando se
   despliegue ese servicio, y no hay credenciales de Render en este entorno. La consola lo dirá
   como «misiones no disponibles» en cuanto el servicio antiguo no conozca la ruta — que es
   exactamente lo que debe hacer: no inventar misiones.
3. **D9 y D14 siguen `REGISTERED`**: la cadena real no puede ejecutarse. Activarlos es decisión de
   política humana y no se tomó.
4. **`max_operative_agents` sigue en `1`** según el paquete; la rotación exige `2`. Subirlo es un
   acto de operador.
5. **Cero inferencia y cero ejecución real**: la cadena no se ejecutó ni una vez con Harness. Los
   estados de trabajo de las pruebas son sintéticos y están declarados como tales.

## 12 · Siguiente paso imprescindible

Aplicar la migración 12 en Neon TEST con el paquete estándar (`bash hive/neon/apply.sh apply`,
preflight incluido), ejecutar `select hive.company_stage12_verify()` y desplegar Render TEST para
que la consola deje de responder «misiones no disponibles». Después, la decisión humana sobre D9,
D14 y el techo de operativos: sin eso la empresa sigue **preparada**, no operando.

## 13 · Registro de entrega (auditable)

| Elemento | Valor |
| --- | --- |
| Commit de la etapa | `8b3a0f0a` (`arena/2ba4dde9-ugo-admin-panel`, sobre `0b013ac6`) |
| CI del commit | run **46797729135** — `completed / success` |
| Despliegue TEST | **`dpl_5qbNFmpCLPFJMM8ghth9pxst9YA1`** — estado `READY`, entorno `preview` aliasado como `staging`, commit `8b3a0f0a` |
| URL del despliegue | `https://ugo-admin-panel-public-dev-test-4lg6ep9yf.vercel.app` |
| Alias de rama | `https://ugo-admin-panel-public-dev-t-git-0ca00f-sebastisnzoths-projects.vercel.app` |
| Proyecto / equipo | `prj_rFKF8tKIGT8GnreikafN9TLuTPPO` · `team_4AqtaRDo0GkMfD6Y1cj7mYA0` |
| Despliegue previo (etapa 10) | `dpl_2xMi4pboYEMdFbuQ3re2zFKBdn81` — sigue intacto como candidato de rollback |

Un solo despliegue en toda la etapa, al final y con las suites en verde. No hubo despliegue a
producción, ni promoción de alias, ni cambio de variables de entorno.

**Lo que este despliegue sí verifica**: el commit se compila en Vercel con las variables que ya
existían (`VITE_HIVE_CONSOLE_API`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`) y queda `READY`.

**Lo que no verifica**: este entorno no tiene salida HTTPS hacia `*.vercel.app`, así que **no se
inspeccionó el sitio servido**; y como el API de Render HIVE TEST no se redesplegó ni la migración
12 está en Neon, la pestaña «Empresa» de ese despliegue debe mostrar el estado honesto
«misiones no disponibles». La comprobación visual humana sigue pendiente y no se declara hecha.
