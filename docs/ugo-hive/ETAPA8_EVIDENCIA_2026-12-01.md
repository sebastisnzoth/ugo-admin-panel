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

`apply.sh` aplica ahora **las 14 migraciones** (`00`…`11c`) en una transacción, y contrasta la
lista contra el directorio antes de conectar. Antes aplicaba sólo hasta `08`: una instalación
nueva quedaba sin memoria departamental, sin revisión de calidad y sin planes.
Verificado: `tests/hive/apply-script.test.mjs` (aplicación desde cero, objetos presentes,
ambos interruptores como fila, segunda aplicación idempotente, y rechazo de una migración no
enumerada).

## 6  Lo verificado en servicios reales

| Servicio | Verificación | Resultado |
|---|---|---|
| GitHub Actions · `UGO Core CI` | run 46610545435 sobre `3bd24f52` (mismo árbol que el actual) | **verde** (tsc, build, lint, `npm audit --audit-level=high`) |
| Vercel TEST · `prj_rFKF8tKIGT8GnreikafN9TLuTPPO` | despliegue `dpl_B1ZkTo5jrJPpvULBvYoHHx4dSPdx` del commit `3707ed1e` | ver estado en el informe de la sesión |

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
