# UGO Hive · etapa 8 · evidencia de lo verificado (2026-12-01)

Este documento separa tres cosas que suelen mezclarse: **lo probado en este repositorio con
pruebas deterministas**, **lo verificado en servicios reales** y **lo que no se pudo
comprobar**. Nada se declara operativo por existir en el código.

---

## 1  Planificación (PLAN_ONLY) · probado

| Qué | Cómo se comprueba | Estado |
|---|---|---|
| Orden Pix → Finanzas (D7) y Tecnología (D8) en paralelo, QA (D9) dependiente, Auditoría (D14) sobre evidencias, Dirección (D1) consolida | `tests/hive/department-planning.test.mjs`, `tests/hive/plan-dispatch.test.mjs` (16) | pasa |
| Plan persistente idempotente por `request_id` | `hive.console_save_plan` + prueba contra PostgreSQL real (`tests/hive/department-plans-db.test.mjs`) | pasa |
| Aislamiento entre usuarios (un usuario no ve ni despacha el plan de otro) | `tests/hive/plan-authorization-db.test.mjs` (`PLAN_NOT_FOUND` al despachar plan ajeno) | pasa |
| Un plan nunca autoriza ejecución por sí mismo (`execution_authorized=false`, `requires_gate=true`) | restricción `CHECK` en `hive.department_plans` + prueba de rechazo | pasa |
| Dependencias acíclicas y orden topológico | `department-plan.mjs` + pruebas de orden y de ciclo rechazado | pasa |
| API de planes acotada (`GET/POST /api/hive/plans`), sin escritura general de tablas | `tests/hive/console-api.test.mjs` (19), `tests/contracts/hive-superadmin-console.test.mjs` (6) | pasa |

**Caso Pix (PLAN_ONLY, sin ejecución ni inferencia):** D7 ∥ D8 → D9 → D14 → D1. Verificado en
pruebas deterministas. No se ejecutó ninguna tarea del plan.

## 2  Autorización y despacho · probado

- La ejecución exige una fila de autorización humana (`hive.plan_authorization`) con autor
  identificado y motivo; no existe auto-aprobación.
- El despacho por tarea devuelve códigos HTTP/DB explícitos: sin autorización,
  `PLAN_EXECUTION_DISABLED`; plan ajeno, `PLAN_NOT_FOUND`; agente no operativo,
  `AGENT_NOT_AUTHORIZED`; dependencia pendiente, `DEPENDENCY_PENDING`; dependencia fallida,
  `BLOCKED_BY_FAILURE`.
- **Parada de emergencia**: `console_dispatch_plan_task` la comprueba **antes** de evaluar el
  plan y las dependencias. Hallazgo corregido en esta sesión: la fila `emergency_stop` no
  existía en `hive.settings`, así que activar la parada afectaba a **cero filas** y no paraba
  nada. Ahora la migración la declara y la prueba lo verifica leyendo la fila.
- Idempotencia de despacho: clave `plan:<request>:D<depto>`; repetir no duplica trabajo.

## 3  Delegación departamental al runtime · probado contra PostgreSQL real

`hive/worker/delegation.mjs` + `hive.worker_plan_context()` (migración `11c`).

Verificado con el **rol de ejecución real** (`hive_app`, miembro de `hive_worker`) y proveedor
mock local (HTTP real, coste 0, **cero inferencia**) en `tests/hive/worker-runtime.test.mjs`:

1. El proveedor recibe el **prompt de delegación** (`Orden: …`, `Departamento D<n> · agente …`,
   `Perfil de conocimiento: …@<rev>`), no la orden cruda.
2. La evidencia persistida en el resultado del trabajo incluye
   `delegation.delegation_verified = true`, `job_id`, `department_id`, `agent_key` y
   `context_records` con la clave y revisión del perfil.
3. **Sin perfil departamental** el trabajo falla con `DELEGATION_REFUSED:PROFILE_MISSING` y
   **no se llama al proveedor** (la prueba compara el contador de peticiones del mock).
4. El mismo mecanismo sirve para Finanzas (D7), Tecnología (D8), QA (D9) y Auditoría (D14):
   no hay especialista privilegiado.
5. El rol de ejecución **no** tiene `SELECT` directo sobre `department_plans` ni escritura
   sobre las tablas de consola/auditoría: la lectura pasa por una función de sólo lectura, y
   el propio paquete de migraciones lo verifica.

## 4  Activación departamental · probado (cálculo), no ejecutado (activación)

`hive/worker/activation-plan.mjs` (13 pruebas): grupos A/B/C, `DEMOSTRADO` sólo con trabajo
`SUCCEEDED` **y** delegación verificada, `BLOCKED` si falta perfil o el agente está deshabilitado,
`RAISE_QUOTA_REQUIRED` cuando el cupo está agotado. **La cuota no se sube automáticamente**:
`max_operative_agents = 1` sigue vigente y la prueba verifica que la segunda activación se
rechaza con `OPERATIVE_LIMIT_REACHED`.

## 5  Migraciones · probado contra PostgreSQL real

`apply.sh` aplica ahora **las 16 migraciones** (`00`…`11d`) en una transacción, y contrasta la
lista contra el directorio antes de conectar. Antes aplicaba sólo hasta `08`: una instalación
nueva quedaba sin memoria departamental, sin revisión de calidad y sin planes.
Verificado: `tests/hive/apply-script.test.mjs` (aplicación desde cero, objetos presentes,
ambos interruptores como fila, segunda aplicación idempotente, y rechazo de una migración no
enumerada).

**Sobre base existente, que es el caso real de Neon TEST.** Una instalación desde cero sólo
demuestra que el paquete crea; no dice nada sobre una base con historia. `tests/hive/migrations-existing-base.test.mjs`
levanta PostgreSQL real, deja la base como estaba Neon TEST antes de esta etapa (paquete hasta
`11b`, un trabajo terminado con su efecto y evento, un agente `OPERATIVE`, conocimiento
versionado `department-finance@7`, una autorización `EXECUTE_APPROVED` ya registrada, la parada de
emergencia **activada** y el interruptor `plan_execution_authorized` **en `false`**), aplica el
paquete completo y comprueba que:

- huella de destino, trabajos, estados, resultados, efectos, eventos, agentes, conocimiento y
  autorizaciones quedan **idénticos** (comparación campo a campo antes/después);
- `emergency_stop` sigue en `true` y `plan_execution_authorized` sigue en `false`: migrar no
  reabre ejecución ni revoca autorizaciones, que son decisiones humanas;
- la autorización previa sigue `EXECUTE_APPROVED` y `max_operative_agents` sigue en `1`;
- lo nuevo aparece **una sola vez** (`worker_plan_context`, `plan_authorization`, fila única de
  `emergency_stop`) y sin plan no inventa contexto (`NULL`);
- los permisos no se amplían: `hive_worker` sigue sin `SELECT` sobre `department_plans`,
  `job_quality_review` ni `plan_authorization`, sin `UPDATE` sobre `jobs`, con `EXECUTE` sólo en
  `worker_plan_context` y `public` sin `EXECUTE`;
- una segunda aplicación sobre esa base viva no cambia nada.

Nada de esto toca Neon: corre en un PostgreSQL local desechable.

## 6  Lo verificado en servicios reales

| Servicio | Verificación | Resultado |
|---|---|---|
| GitHub Actions · `UGO Core CI` | run 46610545435 sobre `3bd24f52` (mismo árbol que el actual) | **verde** (tsc, build, lint, `npm audit --audit-level=high`) |
| Vercel TEST · `prj_rFKF8tKIGT8GnreikafN9TLuTPPO` | despliegue `dpl_B1ZkTo5jrJPpvULBvYoHHx4dSPdx` del commit `3707ed1e` | `READY`/`PROMOTED`, alias `ugo-admin-panel-public-dev-test.vercel.app` |
| GitHub Actions · `UGO Core CI` | run 46612722185 sobre `36f27940` | **verde** |

### Identificación del código desplegado (`GET /healthz`)

El servicio de Render está vinculado a una rama distinta de la de trabajo, así que «responde
200» no prueba que lo desplegado sea el commit probado. Ahora `/healthz` se autoidentifica:

```json
{"ok":true,"service":"ugo-hive-console-api","environment":"TEST",
 "code_version":"stage8-console-v4",
 "capabilities":["snapshot","orders","plans","plan_authorization"],
 "deployment_holds":["plan_dispatch"]}
```

Con eso la reconciliación es un solo `curl`, sin inferencias: si `code_version` no es el
esperado o falta una capacidad, lo desplegado está atrasado y hay que repuntar la rama y hacer
redeploy manual (`autoDeploy` está desactivado a propósito). Documentado en
`docs/ugo-hive/RENDER_DEPLOY.md` §3–§4.

## 7  Lo que NO está verificado (y no se declara)

- **Render HIVE TEST** (`srv-dc699qajnfac73e37uj0`): sin acceso desde el entorno de trabajo; el
  estado del servicio y la versión desplegada son **DESCONOCIDOS**.
- **Neon TEST** (`dry-heart-24391962`, base `hive`): no se aplicó `11c` desde aquí; la
  aplicación es el paso indicado en el comando único de macOS. Hasta entonces, el worker real
  no puede leer el contexto de delegación en TEST.
- **Inferencia real** (Harness + FreeLLMAPI): no se ejecutó ninguna. Todas las pruebas usan
  proveedor mock local. Un especialista temporal de Harness **no** equivale a un agente
  corporativo persistente, y nada aquí lo afirma.
- **Judge 2.0 sobre respuestas nuevas**: los estados y la reevaluación persistida se conservan
  (`REVIEW_REQUIRED` original + `INCORRECT` independiente del trabajo
  `25fbb647-e61d-4199-9d23-ed181d8a9474`), pero no se emitió ningún veredicto nuevo.
- **Departamentos verificados como operativos**: ninguno más que los dos ya operativos
  (Hugo y Executive Orchestrator). La activación progresiva queda calculada, no ejecutada.

## 8  Runtime local (macOS Catalina) · corregido al layout real

La primera versión del script escribía los `.mjs` en `~/.ugo-hive/runtime-team/` (plano). El
runtime real **no** es plano: worker, Judge, proveedores y configuración viven en
`$HOME/.ugo-hive/runtime-team/hive/worker/`; el lanzador de validación es
`$HOME/.ugo-hive/run-worker-team.sh --self-check`; el node del runtime es
`$HOME/.local/opt/node-v22.22.3/bin/node`; el proveedor es `harness-team`.

Corregido y probado **ejecutándolo** contra un `HOME` aislado con ese layout
(`tests/hive/runtime-update-script.test.mjs`, 6 casos): no escribe nada sin `--apply`; con
`--apply` actualiza los 10 archivos del worker, respalda en `~/.ugo-hive/backups/<fecha>/`
(incluidas las adaptaciones locales), verifica por **SHA-256** que `team-adapter.mjs` y
`harness-provider.mjs` sigan byte a byte iguales, invoca el self-check real, corre las pruebas
deterministas y **restaura el respaldo si cualquier validación falla** — también cuando el
fallo es explícito (`abort_apply`), no sólo por `set -e`. Se niega a escribir si el directorio
no es el worker real, que es el error que este script existía para no cometer.

La verificación en vivo con `harness-team` **no** se ejecuta sola: consume cuota y se imprime
como comando aparte.

## 9  Comando único (Catalina)

```bash
cd ~/ugo-hive-test && git pull --ff-only && bash hive/runtime/update-runtime-catalina.sh        # simulación
cd ~/ugo-hive-test && bash hive/runtime/update-runtime-catalina.sh --apply                      # aplica + valida
```

Salida esperada del `--apply`: `sintaxis: OK` (10 archivos), `intacto: team-adapter.mjs (<hash>)`,
`self-check: OK`, y `RESULTADO: runtime actualizado y validado`. Si algo falla:
`RESULTADO: actualización REVERTIDA` y el runtime queda exactamente como estaba.

## 10  Contexto de delegación ligado al trabajo real (11c + 11d)

El contrato vigente es `hive.worker_plan_context(uuid, text, bigint)`: **ID real del trabajo,
worker dueño del lease y fencing token**. La firma anterior de dos argumentos
(`request`, `tarea`) fue revocada porque permitía pedir el contexto de un plan ajeno con sólo
conocer dos identificadores.

Dos defectos reales se encontraron y se corrigieron en este turno:

1. **El worker seguía llamando la firma vieja.** `hive/worker/worker.mjs` invocaba
   `worker_plan_context(:'request', :'task')`, que ya no existe: la llamada fallaba, el puente
   se negaba y ningún trabajo de plan podía delegar. Ahora pasa el trabajo reservado, el worker
   y el token que devolvió `reserve_job`.
2. **El predicado del estado del plan era sensible a NULL.** 11c comparaba
   `p.plan->>'status' <> 'BLOCKED'`. El planificador de la consola siempre escribe `status`, así
   que ese camino funcionaba; pero `console_save_plan` acepta cualquier `jsonb` y hay planes
   guardados por scripts, pruebas y versiones anteriores sin esa clave. Sin la clave, la
   comparación da NULL y la función devuelve NULL: el worker se niega a delegar sobre un plan
   válido. 11c ya está aplicada en Neon TEST, así que el arreglo va en una migración nueva
   (`11d`), con la misma firma y los mismos permisos: el histórico no se reescribe.

El contexto devuelve el **contenido** del perfil (cuerpo, clave, revisión y verificación), no
sólo la clave. El prompt de delegación lo incluye entre marcas explícitas, y
`delegation_verified` exige que ese cuerpo exista: coincidir en identificadores ya no alcanza.

Matriz de seguridad probada contra PostgreSQL real (`tests/hive/delegation-lease-db.test.mjs`,
6 casos, 264/264 en la suite Hive):

| Caso | Resultado |
|---|---|
| Trabajo reservado por este worker, token vigente | contexto con perfil y contenido |
| Otro worker | `NULL` |
| Fencing token que no es el vigente | `NULL` |
| Lease vencido | `NULL` |
| Trabajo inexistente | `NULL` |
| Autorización revocada | `NULL` (y el despacho se niega) |
| `plan_execution_authorized = false` | `NULL` |
| `emergency_stop = true` | `NULL` (y el despacho responde `STOPPED`) |
| Perfil distinto al congelado en el plan | `NULL` |
| Dependencias sin `SUCCEEDED` | `NULL` (y el despacho responde `DEPENDENCY_PENDING`) |
| Firma vieja de dos argumentos | ya no existe |
| `hive_worker` sobre `department_plans` / `plan_authorization` | sin `SELECT` |
| `console_dispatch_plan_task` para roles de consola | **retenido** (`EXECUTE` revocado) |

## 11  Runtime local: integrar sin romper

La primera versión del script reemplazaba `worker.mjs`, `config.mjs`, `providers.mjs`,
`judge.mjs`, `sentinel.mjs` y `db.mjs` por las del repositorio. Eso dejó el runtime sin
`harness-team` y sin la evaluación funcional del Judge, y hubo que restaurar seis archivos desde
`~/.ugo-hive/backups/20261201-161454`.

Ahora el script (`hive/runtime/update-runtime-catalina.sh`) hace lo contrario:

- **sólo añade** los módulos nuevos de la etapa 8 (`delegation.mjs`, `plan-dispatch.mjs`,
  `department-plan.mjs`, `department-router.mjs`, `activation-plan.mjs`, `qa-acceptance.mjs`);
- **nunca copia** los seis archivos preservados ni las adaptaciones
  (`team-adapter.mjs`, `harness-provider.mjs`, `run-harness.sh`, `freellmapi.env`);
- verifica por **SHA-256** antes y después que ninguno de esos archivos cambió;
- se **niega a parchear `worker.mjs` a ciegas**: si no detecta el puente de delegación, pide una
  única recogida (`--collect`) que no incluye credenciales, en vez de adivinar;
- respalda, valida sintaxis de todos los `.mjs`, ejecuta el self-check real y las pruebas
  deterministas, y **restaura ante cualquier fallo**, también cuando el error es explícito.

Probado ejecutándolo contra un `HOME` aislado con el layout real: 7 casos, incluido «sin el
puente se niega» (código 3, sin dejar módulos a medias) y «self-check falla ⇒ restaura».
