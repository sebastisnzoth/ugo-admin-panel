# Etapa 9 · Bloque A · Evidencia (2026-12-01)

Rama `arena/2ba4dde9-ugo-admin-panel`, base `main@0b013ac6`. Todo lo de este documento se
midió en este árbol: no hay afirmaciones «debería». Donde no hay evidencia, dice
**DESCONOCIDO**, y no se presenta como hecho.

Restricciones respetadas: **producción intacta** (no se tocó Supabase PROD `trfsjuseqjxlhrxuvdsm`),
**sin fusión a `main`**, **cero inferencia** (`inference: 0` en la orden preparada), **cero trabajos
reales encolados**, **ningún agente nuevo activado**, **ninguna cuota ampliada**, **ninguna evidencia
borrada**, **ningún despliegue adicional al autorizado**.

---

## 1 · Resultado por parte

### Parte 1 · Interfaz (contraste, presentación, historial, i18n) — HECHO

Lo que se puede demostrar con números, no con capturas:

| Comprobación | Resultado |
| --- | --- |
| Contraste WCAG de 33 pares texto/fondo de la consola (tarjetas, órdenes, evaluaciones, badges de Judge, plan, autorización, Markdown, activación, transporte) | **33/33 ≥ 4.5:1** (3:1 en cabecera y pestaña activa, que son texto grande/etiqueta) |
| Texto de estado sin depender del color (`data-state`, `data-agent-state`, `aria-current`) | **presente y verificado** |
| Historial expandible (`showHistory` + etiquetas en 3 idiomas) | **presente** |
| Responsive: 4 bloques `@media(max-width:600px)`, sin anchos fijos | **verificado** |
| Paridad pt-BR / es / en (chat y planificación: mismas claves, sin vacíos ni marcadores) | **7/7** |
| Auditoría i18n (`npm run audit:i18n`): literales visibles sin traducir | **0** (antes 1: `· TIMEOUT`; ahora `chat.transportTimedOut` en los tres idiomas) |

Se añadió a la planificación una nota, en los tres idiomas, que separa las tres cosas que el
color no puede separar:

> «Identidad y calidad funcional se verifican por separado: "completado" no prueba calidad ni
> delegación verificada.»

**PENDIENTE (no bloqueante):** revisión visual humana en Safari de Catalina con la app desplegada.
El contraste está medido sobre el CSS real, pero la percepción final la firma una persona.

### Parte 2 · Clave de servicio (la advertencia) — HECHO, y no era una fuga

Investigación con evidencia, no con opinión:

1. **Variables reales del proyecto Vercel TEST** (`prj_rFKF8tKIGT8GnreikafN9TLuTPPO`): hay
   exactamente **tres** y ninguna es una clave de servicio —
   `VITE_SUPABASE_ANON_KEY` (cifrada), `VITE_SUPABASE_URL` y `VITE_HIVE_CONSOLE_API` (públicas).
   Las tres con `securityIssues: []`. **Una clave de servicio no existe en el proyecto Vercel**,
   así que no puede llegar al bundle desde ahí.
2. **Código de cliente** (`src/`, excluyendo `src/server/`): cero referencias a
   `SUPABASE_SERVICE_ROLE_KEY`, `SERVICE_KEY` o `service_role`; cero imports de `src/server/`;
   ninguna variable `VITE_*` con forma de secreto (las únicas claves son la anónima de Supabase y
   la *site key* de Turnstile, públicas por diseño).
3. **Rutas de API**: la clave se usa sólo en el servidor, y las tres apariciones dentro de una
   respuesta son **guardas de configuración** (`if (!SUPABASE_SERVICE_KEY) return res.status(503)`),
   no valores. `api/proxy.js:16` devuelve literalmente el texto «UGO TEST service key no
   configurada»: **esa frase es la advertencia** que se estaba viendo. Es un mensaje de estado,
   no una exposición.
4. **Repositorio**: ningún JWT commiteado con `role: service_role` (se decodifica el *payload* de
   todo `eyJ…` de los archivos de texto y se comprueba el rol). El único `eyJ…` de la
   documentación de diseño está truncado (`eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...`) y no
   decodifica: es un marcador.
5. **Aislamiento**: `.env.example` sólo contiene marcadores; el cliente no puede escribir el
   interruptor de despacho (sólo leerlo para mostrarlo).

**Consecuencia operativa (no P0, pero importante):** como no hay clave de servicio en Vercel TEST,
las rutas que la necesitan (pagos, integraciones, proxy) responden **503 «no configurado»**. Es el
estado más seguro posible y **no se cambia** en este bloque: configurarla sin necesidad ampliaría
superficie de ataque sin pedido explícito.

### Parte 3 · Identidad del especialista — HECHO en código, PENDIENTE en el runtime real

Contrato nuevo `verifySpecialistIdentity({job, task, profile, source})` → `VERIFIED | NOT_EVIDENCED |
MISMATCH | NOT_APPLICABLE`, correlacionando los identificadores **reales** de `spawn_teammate` y
`wait_agent` (spawn, wait, sesión, agente, departamento, perfil y revisión del perfil).

Regla que se cumple de punta a punta: **coincidir no es haber delegado**.

- Identificadores presentes y coherentes → `VERIFIED`.
- Ausencia de evidencia → `NOT_EVIDENCED`: el trabajo puede aceptarse técnicamente, pero
  `delegation_verified` queda en **false**. Nunca se declara verificado sin evidencia.
- Contradicción (spawn/wait distintos, sesión distinta, otro agente, otro departamento, otro
  perfil) → `MISMATCH` → el Judge rechaza con `IDENTITY_MISMATCH`.

Códigos de problema implementados y probados: `IDENTITY_EVIDENCE_MISSING`,
`SPAWN_TEAMMATE_MISSING`, `WAIT_AGENT_MISSING`, `SPAWN_ID_MISSING`, `WAIT_ID_MISSING`,
`SPAWN_WAIT_MISMATCH`, `SESSION_MISMATCH`, `WAIT_AGENT_MISMATCH`, `AGENT_MISMATCH`,
`DEPARTMENT_MISMATCH`, `PROFILE_MISMATCH`, `PROFILE_REVISION_MISMATCH`, `WAIT_NOT_COMPLETED`,
`WAIT_STATUS_MISSING`.

El Judge publica ahora tres dimensiones que **nunca se derivan una de otra**:

```json
{ "technical": { "status": "PASS" },
  "functional": { "status": "PENDING_INDEPENDENT_REVIEW" },
  "identity":   { "status": "NOT_EVIDENCED", "problems": ["IDENTITY_EVIDENCE_MISSING"],
                  "spawn_id": null, "wait_id": null, "session_id": null } }
```

**PENDIENTE (real, no cosmético):** el runtime local **todavía no emite** evidencia de
`spawn_teammate`/`wait_agent`; las pruebas la simulan. Mientras eso no cambie, en producción TEST
todo trabajo de plan quedará `NOT_EVIDENCED` y `delegation_verified=false` — que es exactamente lo
que debe mostrar la consola en ese caso. No se inventan identificadores.

### Parte 4 · Validación departamental D1 → D9 → D14 — HECHO (misión preparada, no ejecutada)

Perfiles y criterios de aceptación deterministas para los tres departamentos:

| Departamento | Agente | Perfil | Criterios |
| --- | --- | --- | --- |
| D1 | `executive-orchestrator` | `department-executive` rev 1 | 5 reglas (cobertura, priorización con motivo, consolidación explícita de D9/D14, riesgos escalados, sin afirmar ejecución) |
| D9 | `qa-director` | `department-qa` rev 1 | 5 reglas (afirmación↔evidencia, controles con prueba negativa, probado vs supuesto, señalar coincidencias de palabras clave, no auto-`VERIFIED`) |
| D14 | `internal-auditor` | `department-audit` rev 1 | 5 reglas (traza completa de identidad, autorización humana vigente, contraste de evidencias, hallazgos con gravedad, no audita lo que aprueba) |

La orden coordinada se **prepara**, no se ejecuta (`scripts/hive/prepare-stage9-mission.mjs`):

```json
{ "executed": false, "inference": 0, "jobs_enqueued": 0,
  "mission_version": "stage9-mission-v1",
  "audit": { "ok": true, "problems": [] },
  "blocking": [ { "task_key": "D9", "reason": "AGENT_NOT_OPERATIVE" },
                { "task_key": "D14", "reason": "AGENT_NOT_OPERATIVE" } ] }
```

Estado real del entorno TEST: **`BLOCKED`**, porque D9 y D14 están `REGISTERED` y sólo D1 está
`OPERATIVE`. La orden **no** se presenta como lista ni como ejecutada.

**PENDIENTE:** activar D9 y D14 es un cambio de política operativa y **no** se hace en este bloque.

### Parte 5 · Control de calidad — HECHO

| Verificación | Resultado |
| --- | --- |
| Suite Hive (`tests/hive/*.test.mjs`) | **296/296** |
| Suite completa (`npm test`) | **2164 pasan, 9 omitidas, 0 fallan** (2173 casos) |
| `npx tsc --noEmit` | **OK** |
| `npm run build` | **OK** (`✓ built in 985ms`; aviso de tamaño de chunk preexistente) |
| `npm run lint` | **0 errores**, 1014 avisos (los mismos de la Etapa 8, ninguno nuevo) |
| `npm run audit:i18n` | **0 literales accionables** |
| Contraste WCAG | **33/33 pares** por encima del mínimo |
| Clave de servicio | **8/8** comprobaciones estáticas |
| Identidad del especialista | **9/9** |
| Aceptación departamental | **5/5** |

Suites nuevas de este bloque: `specialist-identity`, `department-acceptance`,
`service-key-isolation`, `hive-console-contrast`, `hive-copy-parity`.

macOS Catalina: el proyecto compila con Node 22.22.3 y Vite, sin dependencias nativas nuevas; no
se añadió ningún binario. **DESCONOCIDO:** no hay aquí una máquina Catalina para ejecutar la app
en Safari; la compatibilidad se sostiene en el mismo *toolchain* ya usado en la Etapa 8 y en la
ausencia de dependencias nuevas, no en una ejecución en ese equipo.

---

## 2 · Correcciones reales encontradas durante la verificación (no cosméticas)

1. **`delegation_verified` se declaraba verdadero sin identidad.** Ahora exige identidad
   acreditada; un caso de prueba de delegación lo demuestra (`false` + `IDENTITY_EVIDENCE_MISSING`).
2. **El rechazo del Judge publicaba evidencia parcial.** Se restauró el contrato: un rechazo no
   publica evidencia de resultado; el motivo viaja en `reasons` (incluido `IDENTITY_MISMATCH`).
3. **Prueba de contrato desactualizada sobre el despacho.** El botón pasó a `disabled={true}`
   (retención) y el contrato seguía exigiendo la expresión anterior. Se fijó la invariante
   correcta y **más fuerte**: el despacho sólo puede estar deshabilitado, y el servidor responde
   409 `PLAN_DISPATCH_HELD`.
4. **Archivo duplicado `src/mvp/HiveMarkdown.tsx`** (copia sin seguimiento, 2192 bytes) del
   revisado `HiveMarkdownView.tsx`, que además rompía la prueba de markdown y la lista blanca de
   aislamiento. Eliminado; la lista blanca apunta al archivo real.
5. **README de Neon desactualizado**: faltaba la migración `11e` y decía «16 archivos». Ahora
   describe **17** (`00` … `11e`), incluida `hive.console_list_plans(uuid)` (lectura propia,
   `SECURITY DEFINER`, sin autorizar despacho). `apply.sh` ya la enumeraba.

---

## 3 · Estado: HECHO / PENDIENTE / DESCONOCIDO / P0

**HECHO**
- Identidad del especialista integrada en worker → Judge → evidencia de delegación, con 4 estados
  y 14 códigos de problema.
- Tres dimensiones del veredicto separadas (técnica, funcional, identidad).
- Misión D1 → D9 → D14 preparada y auditada, sin ejecutar, en estado real `BLOCKED`.
- Interfaz: contraste medido, historial expandible, responsive, tres idiomas sin literales sueltos.
- Advertencia de clave de servicio **explicada y probada**: no hay fuga y no hay clave en Vercel TEST.
- Correcciones 1–5 de la sección 2.

**PENDIENTE**
- Runtime real: emitir `spawn_teammate`/`wait_agent` (hoy simulado en pruebas).
- Activar D9 y D14 (requiere autorización explícita; hoy `REGISTERED`).
- Revisión visual humana en Catalina/Safari.
- Render HIVE TEST (`srv-dc699qajnfac73e37uj0`): **no verificado desde este entorno**.

**DESCONOCIDO**
- Comportamiento del worker real con identidad: el código lo soporta, la evidencia real no existe aún.
- Estado del servicio en Render: sin acceso verificable aquí (`ugo-hive-console-api.onrender.com`
  no responde desde el sandbox).

**P0**
- Ninguno abierto en este bloque. Riesgos que **no** se aceptan como «resueltos»: identidad sin
  evidencia real (arriba), y falta de verificación de Render.

---

## 4 · Despliegue

Un único despliegue por servicio TEST, **después** de las verificaciones de la sección 1 y del CI
en verde. **No** se despliega a PROD, **no** se fusiona `main` y **no** se cambia ninguna cuota.

| Dato | Valor |
| --- | --- |
| Commit desplegado | `5af3f0a2c645abe50de5c7d89f1bd4deec420856` |
| Despliegue Vercel TEST | `dpl_Zjskj4WGLQvUJL8szpz8LnmESyjJ` |
| Estado | **READY** (40.4 s, `buildSkipped: false`) |
| URL | `ugo-admin-panel-public-dev-test-jwtngnie6.vercel.app` |
| Alias asignado | `ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app` |
| Proyecto / equipo | `prj_rFKF8tKIGT8GnreikafN9TLuTPPO` / `team_4AqtaRDo0GkMfD6Y1cj7mYA0` |
| CI del mismo commit | **success** (run `46783467972`) |

Evidencia adicional de la parte 2: el entorno de construcción de ese despliegue sólo recibió
`VITE_HIVE_CONSOLE_API`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` y `SUPABASE_URL` /
`SUPABASE_ANON_KEY` — **ninguna clave de servicio**. No cambia la conclusión: la advertencia era
un mensaje de guarda, no una fuga.

**Render HIVE TEST (`srv-dc699qajnfac73e37uj0`): PENDIENTE / no verificado.** Desde este entorno
el servicio no responde (`HTTP:000`) y no hay credenciales de Render para comprobarlo por API; no
se declara desplegado ni sano.
