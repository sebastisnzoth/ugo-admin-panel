# Etapa 15 · corrección final UI/UX y conexión TEST (2026-12-01)

Rama `arena/2ba4dde9-ugo-admin-panel`, base `ae9db9b4`. Sin PROD, sin inferencias, sin trabajos
encolados, sin activar ni rotar agentes, sin tocar el Harness original. El paso 3 queda preparado,
no iniciado: `D1_INITIAL` no arranca y la identidad nativa sigue `NOT_EVIDENCED`.

## 1. Qué estaba roto (causa medida, no supuesta)

El defecto visual no estaba en `hive-console.css`: estaba en el **tema global del panel**, que
aplica reglas con `!important` a cualquier `section`, `article` y `h1/h2/h3` dentro de `.ugo-admin2`.
La consola vive dentro de `.ugo-admin2`, así que esas reglas ganaban por especificidad:

| Regla que ganaba | Archivo | Efecto en Hive |
|---|---|---|
| `.ugo-admin2-main h1,h2,h3{color:var(--ugo-color-on-surface)!important}` | `src/mvp/ugo-visual-refresh.css:341` | título `#18211d` sobre fondo `#0f192a` |
| `.ugo-admin2 section,.ugo-admin2 article{background:var(--ugo-color-surface-lowest)}` | `src/mvp/ugo-ux-polish.css:52` | paneles y tarjetas blancos (`#ffffff`) bajo texto claro |
| `.ugo-admin2 thead th{background:var(--ugo-color-surface-low)}` | `src/mvp/admin-phase2.css:114` | cabecera de tabla del markdown fuera de tema |

Los tokens del panel son **claros** (`--ugo-color-text:#18211d`) porque `ugo-visual-refresh.css`
redefine `:root` después de `ugo-dark-premium.css`. De ahí el título casi invisible y la mezcla de
textos claros sobre fondos blancos.

## 2. Qué se cambió

- `src/mvp/hive-console.css` — bloque **ISLA VISUAL DE HIVE**: superficies y tipografía declaradas
  con `.ugo-hive.ugo-hive` (0,2,0) + `!important`, que gana a `.ugo-admin2 section` (0,1,1) y a
  `.ugo-admin2-main h1` (0,1,1) sin tocar el tema de las demás pantallas ni depender del orden de
  carga o del tema del sistema. Incluye el panel nuevo `ugo-hive-identity` y un bloque de
  **distribución** (cabecera que envuelve, pestañas con scroll horizontal y objetivo táctil de
  44 px, tarjetas a una columna en 430 px).
- `scripts/hive/hive-cascade-audit.mjs` — verificador determinista: empaqueta el CSS realmente
  construido, parsea 3 996 reglas, resuelve especificidad + `!important` + herencia + variables
  encadenadas sobre un DOM real (jsdom), apila fondos con alfa y calcula contraste WCAG en 41
  objetivos. Modos `--json`, `--mobile` (390 px), `--theme=dark`, `--source`.
- `tests/hive/hive-console-isolation.test.mjs` — 6 pruebas: AA en tres escenarios, el título se
  lee y su color viene de Hive, **la prueba detecta el defecto si se quita el aislamiento**
  (mutante → 1.07:1), cobertura de todas las superficies, distribución sin desbordes y las cuatro
  pestañas + los tres idiomas intactos.

### Contraste medido (cascada real, 1280 px, tema claro)

| Objetivo | Antes | Después |
|---|---|---|
| Título «UGO Hive» | **1.07:1** | **16.83:1** |
| Texto dentro de panel | 1.78:1 | 9.47:1 |
| Enlace de panel | 1.80:1 | 9.37:1 |
| Identidad del operador | 1.11:1 | 15.68:1 |
| Markdown · tabla | 4.46:1 | 14.40:1 |
| Empresa · cadena / bloqueo / misión | 1.26 / 1.45 / 1.11 | 13.97 / 12.17 / 15.19 |
| Chat · aviso / área de texto | 1.46 / 1.10 | 11.56 / 13.36 |

41/41 objetivos ≥ AA en 1280 px y en 390 px, y también con `--theme=dark`. Mínimo global
8.13:1 (activación · detalle).

## 3. Titulares departamentales

`hive/console-api/snapshot.mjs` ya no elige «el primer agente por orden alfabético». Selecciona el
titular canónico desde `company-charter.mjs` (`jsonb_to_recordset` con el catálogo validado) y
separa **titular** / **efectivo** / **especialistas**, con evidencias distintas
(`succeeded_jobs` histórico del departamento vs `agent_succeeded_jobs` del agente). Los 13
titulares confirmados contra PostgreSQL real: D1 `executive-orchestrator`, D2 `operations-agent`,
D3 `client-support-agent`, D4 `provider-onboarding-agent`, D5 `growth-expansion-agent`,
D6 `fraud-detection-agent`, D7 `finance-agent`, D8 `software-engineering-agent`, D9 `qa-director`,
D10 `legal-intelligence-agent`, D11 `marketing-brand-agent`, D12 `product-manager-agent`,
D14 `internal-auditor`. Un agente `REGISTERED` nunca se declara operativo.

## 4. Aviso «UGO TEST service key no configurada.»

Origen real: **cascada de variables inconsistente**. `api/operations.ts` y
`api/admin/integrations-status.ts` aceptan las cuatro variables
(`UGO_TEST_SUPABASE_SERVICE_ROLE_KEY`, `UGO_TEST_SUPABASE_SERVICE_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SERVICE_KEY`), pero `api/proxy.js`,
`api/whatsapp/send.js` y `src/server/scoutGmail.js` leían sólo dos o tres. Con la canónica
presente en Vercel, esos tres respondían 503. Se sumaba que `AdminPanel` pedía
`/api/scout/gmail` en **cada montaje** (llamada privilegiada al entrar, sin abrir Scout) y que el
503 salía **antes** de mirar la sesión, así que un anónimo recibía un aviso sobre el entorno.

Cambios:

- `src/server/serviceKey.js` (nuevo): lista canónica única, `resolveServiceKey()` devuelve
  `{key, source}` (sólo el **nombre** de la variable, nunca el valor), error uniforme
  `{status:503, code:'SERVICE_KEY_NOT_CONFIGURED'}` con mensaje genérico y
  `logServiceKeyState()` que registra en servidor sin secretos.
- `api/proxy.js`: **identidad primero** — sin `Bearer` → 401; sólo después, si falta la clave,
  503 genérico con código. Se registra el nombre de la variable usada.
- `src/server/scoutGmail.js`: el token se valida con la clave **pública** (`/auth/v1/user`), así un
  anónimo recibe 401 sin necesitar la service key; la clave privilegiada se usa después, sólo para
  leer `usuarios`.
- `api/whatsapp/send.js`: misma cascada y mismo error.
- `src/components/AdminPanel.tsx`: el estado de Gmail se consulta únicamente cuando la sección
  Scout/CRM está montada; la navegación normal (incluida Hive) ya no toca el endpoint privilegiado.

`tests/hive/service-key-cascade.test.mjs` (8 pruebas) fija las tres invariantes: lista única,
identidad antes que configuración y ningún mensaje que describa la configuración al cliente.

## 5. Paso 3 preparado (sin iniciar)

`/api/hive/me` (capability `identity`, consola `stage15-console-v2`) devuelve
`operator{user_id, role, active, email}`, `verified_by:'SERVER_JWT'` y los holds; **nunca** el token
ni claves. 401 sin token, 403 inactivo/no superadmin. El panel `ugo-hive-identity` muestra el UUID
real con botón de copiar y la sentencia `select hive.register_console_operator('<uuid>'::uuid,
'<seu-nome>', 'SUPER_ADMIN');` como texto para que sólo el dueño de la base la ejecute. La misión
integral queda `PREPARED` con 0 jobs y el interruptor en `false`; `plan_dispatch` sigue en holds.

## 6. Pruebas y estado

| Puerta | Resultado |
|---|---|
| `node --test tests/hive/*.test.mjs` | **477/477** |
| `node --test tests/contracts/*.test.mjs` | **1878/1878** |
| `npx tsc -b` | limpio |
| `npm run build` | ✓ |
| `npm run lint` | 0 errores · 1014 warnings (línea base) |
| i18n accionable | 0 |
| Cascada AA (`hive-cascade-audit`) | 41/41 en 1280 px, 390 px y tema oscuro |

Pruebas nuevas: `hive-console-isolation` (6), `service-key-cascade` (8),
`department-titulars-db` (3, contra PostgreSQL real), `hive-cascade-audit` como herramienta.

## 7. Bloqueo honesto: verificación live

El sandbox del agente **no tiene egreso** hacia Vercel, Render ni Neon (sólo GitHub, npm y PyPI),
así que aquí no se puede afirmar que la conexión autenticada esté verde. Por eso el entregable
incluye el verificador que hace exactamente esa comprobación contra el despliegue real:

```bash
UGO_VERIFY_JWT='<access_token del Super Admin>' \
  node scripts/hive/verify-test-connection.mjs
```

Comprueba, contra `https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app` y
`https://ugo-hive-console-api.onrender.com`: Render vivo y con `stage15-console-v2`, 401 para
anónimos en `/api/hive/snapshot` y `/api/hive/me`, CORS del origen del panel permitido y de un
origen ajeno denegado, panel servido por Vercel, identidad del Super Admin sin fuga de token,
13 departamentos con los titulares canónicos, misión `PREPARED` con 0 jobs, holds y despacho
apagado, `ORIGIN_DENIED` / `QUERY_NOT_ALLOWED` en POST, y 403 para sesiones inactivas o sin rol
(con `UGO_VERIFY_JWT_INACTIVE` / `UGO_VERIFY_JWT_NONADMIN`). Sin token las pruebas autenticadas
quedan `PENDING` y el proceso sale con código 2: no se declara verde lo que no se verificó.

Resultado de la ejecución en este entorno (sin red): `2 PASS · 8 FAIL · 11 PENDING`, con los fallos
por `HTTP 0` (sin conexión), no por el producto. La corrida válida es la del operador.

## 8. Despliegue

### Vercel (panel) — hecho y verificado

El proyecto TEST no estaba desplegando el commit: la **producción** seguía apuntando a
`dpl_5CWfcJqF7BtrdQKeaNDWirZAQGNB` (sha `eb3e306b`, anterior al paso 2) y los push de la rama sólo
generaban *previews*. Se creó **un** despliegue de producción, TEST, con el commit de esta
corrección:

| Dato | Valor |
|---|---|
| Deployment | `dpl_3K1ai1jdH8b9GpDakDP1cRXofSmf` |
| Commit | `c38b8c94` (rama `arena/2ba4dde9-ugo-admin-panel`) |
| Estado | `READY` · `readySubstate: PROMOTED` · `target: production` |
| Alias asignado | `https://ugo-admin-panel-public-dev-test-sebastisnzoths-projects.vercel.app` |
| Build | `npm run build` → `dist`, 47 s, caché de rama reutilizada |
| CI | run `46923112688` · job *TypeScript · Build · Core Lint* → **success** |

El commit de documentación posterior no genera despliegue (el proyecto no auto-despliega en push),
así que la URL estable sirve exactamente el código `c38b8c94`.

### Render (`ugo-hive-console-api`) — pendiente, es del operador

`hive/console-api` cambió `CODE_VERSION` a `stage15-console-v2` y añadió `/api/hive/me`. El
servicio `srv-dc699qajnfac73e37uj0` **no admite despliegue desde este entorno** (sin credenciales
de Render y sin egreso), y sigue vinculado a una rama antigua: el panel nuevo mostrará el aviso de
identidad no disponible hasta que se redespliegue. Es un despliegue manual, uno solo:

```
Render Dashboard → ugo-hive-console-api (srv-dc699qajnfac73e37uj0)
  → Settings → Branch: arena/2ba4dde9-ugo-admin-panel   (o main tras la fusión)
  → Manual Deploy → Deploy latest commit                (una sola vez)
```

Después, `curl -s https://ugo-hive-console-api.onrender.com/healthz` debe devolver
`code_version: stage15-console-v2`, y recién entonces el script de la sección 7 puede quedar verde.

## 9. Bloqueos reales (sin maquillar)

1. **Render sin desplegar**: el backend sigue en la versión anterior; `/api/hive/me` no existe
   todavía en producción. Pendiente del despliegue manual de la sección 8.
2. **Sin service key en Vercel TEST**: el proyecto tiene exactamente tres variables
   (`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `VITE_HIVE_CONSOLE_API`) y **ninguna** es una
   clave de servicio. Consecuencia honesta: el aviso ya no aparece al navegar ni lo ve un anónimo,
   pero las funciones privilegiadas (crear usuario desde el panel, Gmail de Scout) seguirán
   respondiendo 503 con el código `SERVICE_KEY_NOT_CONFIGURED` hasta que el dueño configure
   `UGO_TEST_SUPABASE_SERVICE_ROLE_KEY` en Vercel TEST (preview + production). No se sustituye por
   una clave pública ni se inventa un valor: es una acción del dueño del proyecto.
3. **Verificación live**: el entorno del agente no tiene egreso a Vercel, Render ni Neon; la
   corrida válida es la del operador con `UGO_VERIFY_JWT` (sección 7). En este entorno el script
   informa `HTTP 0` (sin conexión), nunca un verde falso.
4. **Sin navegador**: no se pudo abrir Chromium (Playwright bloqueado, `@sparticuz/chromium` sin
   `libnspr4/libnss3`). El contraste se midió resolviendo la cascada real sobre el CSS construido
   (`hive-cascade-audit`), que es lo que el navegador aplica; la confirmación visual final es del
   operador, en 1280 px y 390 px.
5. **Cuota del Harness consumida** y `D1_INITIAL` sin arrancar, por instrucción: el paso 3 queda
   preparado, no iniciado.
