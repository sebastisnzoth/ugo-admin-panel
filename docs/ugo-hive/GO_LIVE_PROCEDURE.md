# Puesta en marcha de UGO Hive — procedimiento único

**Este es el único documento a seguir.** Reúne todas las intervenciones humanas: 6 pasos, en
orden, cada uno con su comprobación. Coste **USD 0**. No se toca PROD, no se fusiona `main`,
no se borra ningún dato.

**Reparto definitivo:** worker **sólo** en la Mac del fundador · Render Free **sólo** el
endpoint de lectura · Neon TEST como infraestructura independiente.

---

## Comando único (hace los pasos 1–6 de la máquina local)

En la Mac del fundador, con el repositorio en la rama de trabajo:

```bash
sh scripts/hive/mac/go-live-local.sh
```

Pide **una sola vez** la URL del rol de migraciones de Neon (entrada oculta, no se imprime),
y a partir de ahí encadena: activación verificada y reversible → detección de OpenClaw y
FreeLLMAPI → verificación de inferencia real con coste declarado → arranque del worker →
**una tarea real con un agente** (Sentinel + Judge) → observación de 24 h. Se detiene en el
primer fallo y deja estado en `~/.ugo-hive/state/go-live.json` y log en `~/.ugo-hive/logs/`.

Opciones: `--check` (sólo diagnóstico), `--from 3`, `--steps "1,3,5"`, `--no-daemon`,
`--no-observe`, `--non-interactive` (todo por variables de entorno).

Los pasos de abajo quedan como referencia y para el despliegue del endpoint (Render), que
sigue siendo un clic con cuenta propia.

---

## Paso 0 · Comprobar el terreno (2 min, no cambia nada)

```bash
cd <repo>                                   # rama de trabajo actual (no la histórica 6f95c7c3)
sh scripts/hive/mac/install-local.sh --check
npm run hive:go-live                        # deja docs/ugo-hive/evidence/go-live-readiness.json
```

Esperado hoy: `install-local` avisa si falta Node o `psql`; `hive:go-live` da **`BLOCKED`** con
0 `FAIL`. Si aparece un `FAIL`, no sigas: el propio JSON dice qué está mal.

---

## Paso 1 · Activar los dos logins en Neon (una sola vez)

En el panel de Neon TEST, con el rol de migraciones (`hive_owner` o equivalente):

```bash
HIVE_MIGRATOR_DATABASE_URL='postgresql://…neon.tech/hive?sslmode=require' \
HIVE_CONFIRM_ACTIVATION=APLICAR \
  node scripts/hive/activate-logins.mjs --apply
```

Qué hace y qué garantiza:

| Garantía | Cómo |
|---|---|
| Comprueba el destino **antes** de tocar nada | base `hive`, proyecto `dry-heart-24391962` y esquema `2.2.0` leídos de `hive.meta`; un destino distinto (o Supabase) → `TARGET_NOT_AUTHORIZED` y no se modifica nada |
| No crea roles ni repite migraciones | si `hive_app`/`hive_console_ro` faltan → `ROLE_MISSING` |
| Los dos logins se activan **juntos** | `begin … commit` en una única transacción |
| Se puede deshacer | escribe `~/.ugo-hive/secrets/activation-rollback-<fecha>.json` (600) **antes** de aplicar |
| Si la verificación falla, restaura solo | `VERIFICATION_FAILED_RESTORED` y los roles vuelven a NOLOGIN |

Comprobación: sale `0`, `"ok": true` y las URLs quedan en `~/.ugo-hive/secrets/*.url` (600).
Reversión: `HIVE_CONFIRM_ROLLBACK=RESTAURAR node scripts/hive/activate-logins.mjs --rollback <plan>`.

> `--set-github-secrets` publica las dos URLs por stdin (para el workflow de preflight).
> Nunca las pegues en el chat ni en el repositorio.

---

## Paso 2 · Detectar el backend local (no instala nada)

```bash
node scripts/hive/mac/detect-local-ai.mjs --probe
```

Lista OpenClaw, FreeLLMAPI, Ollama, LM Studio… que **ya existan**: procesos, puertos de loopback
y si responden `/v1/models`. No lee sus configuraciones, no las modifica, no instala nada.

- Si aparece tu backend con `openai_compatible: true` y `probe.produced_text: true` → sigue al paso 3.
- Si no aparece ninguno, instalar uno es **tu** decisión (el script no lo hace). Cualquier
  servidor compatible con OpenAI en `127.0.0.1` sirve.

---

## Paso 3 · Verificar inferencia real y coste cero

```bash
export HIVE_LOCAL_PROVIDER_URL=http://127.0.0.1:<puerto>
export HIVE_LOCAL_PROVIDER_APPROVED=APROBADO
export HIVE_LOCAL_PROVIDER_SHAPE=openai          # o `hive` si expone /api/complete
export HIVE_LOCAL_PROVIDER_MODEL=<modelo>

node scripts/hive/local-provider-check.mjs --deep
```

`--deep` hace **dos preguntas distintas** y exige **dos respuestas distintas**: declarar
`cost: 0` no demuestra gratuidad ni que el backend infiera. Aprobado = `LOCAL_PROVIDER_VERIFIED`
con `distinct_outputs`, `both_zero_cost` y `no_external_egress`.

Si usás la forma `openai` y el backend no añade `cost`, el resultado será
`LOCAL_COST_NOT_VERIFIED`: añadí `cost: 0` en tu envoltorio local (no en el repo).

---

## Paso 4 · Arrancar el worker local

```bash
sh scripts/hive/mac/hive-worker.sh doctor     # identidad, permisos, proveedor, emergencia
sh scripts/hive/mac/hive-worker.sh start
sh scripts/hive/mac/hive-worker.sh status
```

- Un solo worker; se niega si ya hay uno o si el interruptor de emergencia está activo.
- Credenciales desde archivo 600 (`HIVE_WORKER_DATABASE_URL_FILE`), nunca por argv.
- Parada: `stop` (TERM y, si no cede, KILL). Emergencia: `emergency on` (nivel 1, sin base).
- Diagnóstico completo: `doctor`. Logs: `logs 100`.

---

## Paso 5 · Una tarea real, un agente

```bash
HIVE_CONFIRM_SINGLE_TASK=APLICAR node scripts/hive/run-single-task.mjs \
  --agent hugo-orchestrator --prompt "Informe breve del estado de la cola de UGO Hive." \
  --out docs/ugo-hive/evidence/single-task-real.json
```

Sin la confirmación sólo muestra el plan. Exige: agente **OPERATIVE** y exactamente uno,
cola vacía; después verifica `SUCCEEDED/DONE`, **1 efecto**, la secuencia de eventos y el
coste `VERIFIED_ZERO`. Si el Judge rechaza, la tarea no se marca DONE y `result` queda nulo.

---

## Paso 6 · Endpoint en Render Free y consola conectada

Sigue `docs/ugo-hive/RENDER_DEPLOY.md` (blueprint `render.yaml`, plan **free**, `autoDeploy`
desactivado). Al terminar:

```bash
HIVE_CONSOLE_API_URL=https://<servicio>.onrender.com npm run hive:go-live
VITE_HIVE_CONSOLE_API=https://<servicio>.onrender.com npm run build
```

Esperado: `/healthz` 200, anónimo 401, `no-store`, 13 departamentos y 127 agentes en el JSON.

---

## Paso 7 · Observación de 24 h

```bash
sh scripts/hive/mac/observe.sh --check      # exige ≥1 tarea real con provider=local
sh scripts/hive/mac/observe.sh --confirm    # lanza la vigilancia en segundo plano
sh scripts/hive/mac/observe.sh --stop
```

Escribe `docs/ugo-hive/evidence/hive-watch-24h.jsonl` (una muestra cada 5 min, sin cadenas de
conexión). Se niega a empezar si no hay ejecución real: observar lo que no ha corrido no
demuestra nada.

---

## Qué NO hace este procedimiento

- No despliega nada sin que lo pidas, no crea infraestructura, no cobra.
- No instala software en tu Mac ni modifica OpenClaw/FreeLLMAPI.
- No toca PROD, no fusiona `main`, no borra datos.
- No rellena datos simulados: sin tarea real no hay PASS ni observación.

## Si algo falla

| Síntoma | Qué hacer |
|---|---|
| `TARGET_NOT_AUTHORIZED` | estás apuntando a otra base/proyecto: revisá `HIVE_EXPECTED_PROJECT`/`HIVE_EXPECTED_DATABASE` |
| `VERIFICATION_FAILED_RESTORED` | los roles volvieron a NOLOGIN; leé el motivo y repetí el paso 1 |
| `LOCAL_COST_NOT_VERIFIED` / `LOCAL_PROVIDER_CANNED` | el backend no declara coste o devuelve siempre lo mismo: no es apto |
| `EMERGENCY_STOP` | retirá el interruptor: `hive-worker.sh emergency off` |
| `/healthz` no responde | Render dormido (~1 min): esperá y reintentá; si sigue, revisá variables del servicio |
