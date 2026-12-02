# Etapa 10 · Empresa autónoma coordinada · Evidencia (2026-12-01)

Rama `arena/2ba4dde9-ugo-admin-panel`. Todo lo de este documento se ejecutó en este árbol.
Lo que no tiene evidencia dice **DESCONOCIDO**; lo que no se ejecutó dice **PENDIENTE**.

Restricciones respetadas: **TEST solamente**, PROD intacto, sin fusión a `main`, **cero
inferencia**, **cero trabajos encolados**, **ningún agente nuevo activado**, ninguna cuota ni
timeout ampliado, ningún servicio pagado, ninguna credencial expuesta, sin reemplazo del runtime
local y sin despliegues innecesarios.

---

## 1 · La contradicción de supervisión, corregida

**Antes:** una sola tarea de D1 al principio de la cadena, y esa misma tarea tenía que
«consolidar los resultados de D9 y D14» que todavía no existían. El plan se auditaba como válido
porque los criterios se comprobaban de forma estática, no por orden real.

**Ahora** (`hive/worker/company-mission.mjs` + `company-charter.mjs`):

| Paso | Quién | Qué produce | Depende de |
| --- | --- | --- | --- |
| `D1_INITIAL` | D1 `executive-orchestrator` | alcance, prioridades, responsables | — |
| `D9_QA` | D9 `qa-director` | criterios de aceptación, hallazgos, pruebas negativas | `D1_INITIAL` |
| `D14_AUDIT` | D14 `internal-auditor` | hallazgos con gravedad, contraste de evidencias | `D1_INITIAL`, `D9_QA` |
| `D1_FINAL` | D1 `executive-orchestrator` | consolidación de D9 y D14, recomendación | `D1_INITIAL`, `D9_QA`, `D14_AUDIT` |
| `SUPER_ADMIN` | **persona** | decisión y autorización | `D1_FINAL` |

Garantías verificadas por prueba:

- `D1_INITIAL` y `D1_FINAL` son **tareas distintas**: identificador determinista distinto,
  evidencia distinta (`ev:<request>:D1_INITIAL` ≠ `ev:<request>:D1_FINAL`), dependencias
  distintas y productos distintos. El mismo departamento, dos trabajos.
- `SUPER_ADMIN` es `kind: 'HUMAN_GATE'`, con `department_id: null`, `agent_key: null`,
  `supervisor: null`. No es un agente y no puede convertirse en uno: `auditCompanyMission`
  falla con `HUMAN_GATE_MUST_NOT_HAVE_AGENT`.
- **Nadie se autoriza a sí mismo.** Si `authorization.decided_by` es un `agent_key` de la
  misión, el plan se invalida (`SELF_APPROVAL:AGENT_DECIDED`); si aprueba sin nombre de
  persona (`GATE_APPROVED_WITHOUT_PERSON`) también.
- La orden topológica se calcula de verdad (`topologicalOrder`) y se compara con la secuencia:
  `TOPOLOGICAL_ORDER_MISMATCH`, `FINAL_BEFORE_INITIAL`, `AUDIT_BEFORE_QA` y
  `CONSOLIDATION_BEFORE_AUDIT` son problemas de auditoría, no advertencias.
- Si alguien pide construir la misión con `executionAuthorized: true`, se lanza
  `EXECUTION_AUTHORIZATION_NOT_ALLOWED`. No existe el camino «plan que se autoriza al construirse».

Estado real declarado de TEST (`scripts/hive/declared-test-state.mjs`): **D1 `OPERATIVE`**;
D9 y D14 `REGISTERED`; perfiles revisión 1. Consecuencia: la misión queda **`BLOCKED`** con
`D9_QA: AGENT_NOT_OPERATIVE` y `D14_AUDIT: AGENT_NOT_OPERATIVE`, y `readiness.ok = false`,
`awaiting_human_authorization = true`, `executable = false`. No se activó nada.

## 2 · Los 13 departamentos, integrados como dato verificable

`hive/worker/company-charter.mjs` declara D1–D12 y D14 (no existe D13 en el canon) con: agente
responsable, perfil revisionable, 3–4 responsabilidades escritas, capacidades, dependencias
declaradas, supervisión, independencia y vía de escalamiento.

`validateCharter()` comprueba: 13 departamentos exactos, sin duplicados, sin D13, con agente y
perfil, con carta mínima, dependencias que existen, sin auto-dependencia, sin
auto-supervisión, un **único** raíz ejecutivo (D1 supervisa a los otros 12), QA y Auditoría
independientes que **no** supervisan a nadie, y ausencia de ciclos en el grafo de dependencias.
Hoy devuelve `{ ok: true, problems: [] }`.

Organigrama derivado, no escrito a mano: 13 aristas de autoridad (Super Admin → cada
departamento) + 12 de supervisión (D1 → resto) = 25.

Colaboración preparada sin activar agentes (`company-collaboration.mjs`): plan multi-departamento
en `PLAN_ONLY` con dependencias recortadas a los participantes y orden topológico; traspasos
con tope por par (`MAX_HANDOFFS_PER_PAIR = 2`), prohibición de ciclo inmediato
(`HANDOFF_CYCLE`), hallazgos **con evidencia obligatoria**, mejoras **colgando de un hallazgo** y
escalamiento **sólo** por la vía de la carta hacia el Super Admin.

## 3 · Harness y FreeLLMAPI: seis dimensiones separadas

El runtime local **no** se tocó: ni `worker.mjs`, ni `config.mjs`, ni `providers.mjs`, ni
`judge.mjs`, ni `sentinel.mjs`, ni `db.mjs`, ni los instaladores de `hive/runtime/`. Lo que se
añadió son módulos nuevos de planificación/evidencia que no ejecutan nada.

`company-evidence.mjs` publica seis dimensiones con fuente propia:

| Dimensión | Fuente | Nunca se deriva de |
| --- | --- | --- |
| `transport` | traza `spawn_teammate`/`wait_agent` | el texto de la respuesta |
| `identity` | verificador de identidad de la etapa 9 | nombre solicitado, hashes o coincidencia textual |
| `technical` | veredicto del Judge | que el transporte se haya completado |
| `functional` | revisión independiente | el veredicto técnico |
| `audit` | hallazgos de D14 | la ausencia de hallazgos (sin auditoría es `NOT_AUDITED`) |
| `human_authorization` | decisión de una persona con nombre | el modo declarado sin responsable |

Reglas explícitas: `timeout` es evidencia **parcial** (`TIMEOUT`, `partial: true`), no éxito;
`delegation_verified` exige transporte `COMPLETED` **y** identidad `VERIFIED`;
`ready_for_human_decision` exige las seis condiciones y **nunca** concede autorización
(`grants_authorization: false`). `identityFromText()` existe para el caso contrario: texto
convincente → `NOT_EVIDENCED`.

## 4 · Controles de autonomía (diez, cada uno con caso negativo)

`company-controls.mjs`: dependencias circulares, tareas duplicadas, identificadores duplicados,
autoaprobación, ejecución sin autorización vigente, reintentos (uno, y nunca tras estado
terminal), pérdida o mutación de evidencia, identidad contradictoria, presupuesto (desconocido ≠
cero) y modificaciones de un plan ya autorizado (huella estable fuera del ruido de orden de
claves). `runControls()` agrega los diez y devuelve `grants_authorization: false`: **detecta, no
concede**.

## 5 · Consola Super Admin

Nueva pestaña **Empresa** (`src/mvp/HiveConsole.tsx`, `companyCharter.ts`, `companyCopy.ts`,
CSS propio):

- los 13 departamentos con su estado **real** leído de la instantánea, y `state_source`
  (`SNAPSHOT` / `NO_DATA`) junto a cada estado;
- organigrama con la raíz humana y los dos departamentos independientes marcados;
- cadena de supervisión completa, con `D1_INITIAL` y `D1_FINAL` como pasos separados y la
  compuerta humana marcada como «espera decisión humana»;
- bloqueos con su motivo (`AGENT_STATE_UNKNOWN`, `AGENT_REGISTERED`,
  `PLAN_EXECUTION_NOT_AUTHORIZED`…), autorizaciones pendientes y despacho retenido;
- coste: `UNKNOWN` cuando no hay fuente, `PARCIAL` cuando sólo hay límite, `KNOWN` cuando hay
  medición. Nunca 0 por omisión.

Sin instantánea, **todo** aparece `UNKNOWN`: la consola no rellena estados por parecido. El
contrato de la pestaña está fijado en `tests/contracts/hive-company-console.test.mjs` (7 casos) y
la paridad cliente↔worker en `tests/hive/company-client-parity.test.mjs`, que **compila** el
módulo del cliente y lo ejecuta.

## 6 · Pruebas

| Suite | Casos | Resultado |
| --- | --- | --- |
| `tests/hive/*.test.mjs` | 359 | **302 pasan, 57 omitidas, 0 fallan** |
| `tests/contracts/*.test.mjs` | 1874 | **1872 pasan, 2 omitidas, 0 fallan** |
| `npx tsc -b` | — | **OK** |
| `npm run build` | — | **OK** (959 ms–1.01 s) |
| `npm run lint` | — | **0 errores**, 1014 avisos (los mismos de antes) |
| `npm run audit:i18n` | — | **0 literales accionables** |

Nuevas suites: `company-charter` (7), `company-mission` (8), `company-controls` (11),
`company-state` (8), `company-collaboration` (8), `company-evidence` (9),
`company-client-parity` (3), `company-scenarios` (7), `hive-company-console` (7).
Las 57 omitidas son las que necesitan PostgreSQL real o la API de TEST, como antes.

Las pruebas sintéticas están marcadas: `company-state.test.mjs` usa un censo **SINTÉTICO**
declarado como tal y `company-scenarios.test.mjs` simula estados de trabajo. Ninguna se
presenta como ejecución real.

## 7 · Estado: HECHO / PENDIENTE / DESCONOCIDO / P0

**HECHO**
- Cadena de supervisión corregida y auditada (D1 dos veces, gate humano, sin autoaprobación).
- 13 departamentos en carta validada + colaboración con límites + escalamiento humano.
- Seis dimensiones de evidencia separadas con detección de derivación cruzada.
- Diez controles de autonomía con caso negativo cada uno.
- Pestaña «Empresa» en la consola con datos reales y `UNKNOWN` explícito, en pt-BR/es/en.
- Verificación estática completa en verde (359 casos hive y 1874 de contratos).

**PENDIENTE**
- Activar D9 y D14: decisión de política, requiere autorización humana explícita. Sin eso, la
  cadena queda `BLOCKED` y así se muestra.
- Emitir evidencia real de `spawn_teammate`/`wait_agent` desde el runtime: mientras no exista,
  `identity` será `NOT_EVIDENCED` y `delegation_verified` será `false` — correcto, pero no es
  una empresa operando de punta a punta.
- Persistir misiones y hallazgos en base (hoy viven en el plan y en los módulos; no hay
  migración nueva en esta etapa y no se aplicó ninguna).

**DESCONOCIDO**
- Comportamiento del worker real con la cadena nueva: el código lo soporta, no hay evidencia
  real de ejecución (no se ejecutó nada).
- Estado de Render HIVE TEST desde este entorno: sin verificación.

**P0**
- Ninguno. Riesgo abierto y declarado: sin D9/D14 operativos no hay supervisión real, sólo
  preparada. No se presenta como operativo.

## 8 · Qué NO se hizo (a propósito)

- No se activó ningún agente, no se ampliaron cuotas ni timeouts, no se ejecutó inferencia y no
  se encoló ningún trabajo.
- No se tocó PROD ni `main`.
- No se añadieron migraciones: no hacen falta para esta etapa y aplicarlas sin necesidad
  habría sido un riesgo gratuito.
- No se reemplazó el runtime local: los cambios viven en el repositorio y en módulos nuevos. Para
  llevarlos al Mac hay que usar el instalador con respaldo y rollback, no copiar archivos.
