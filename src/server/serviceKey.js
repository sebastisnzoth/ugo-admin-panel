// Cascada ÚNICA de la service key de UGO TEST.
//
// El aviso «UGO TEST service key no configurada.» aparecía porque cada módulo de servidor leía un
// subconjunto distinto de variables: `api/operations.ts` y `api/admin/integrations-status.ts`
// aceptaban las cuatro, mientras `api/proxy.js`, `api/whatsapp/send.js` y `src/server/scoutGmail.js`
// sólo dos o tres. Con la variable canónica (`UGO_TEST_SUPABASE_SERVICE_ROLE_KEY`) presente en
// Vercel, esos tres módulos respondían 503 aunque el resto del panel funcionara.
//
// Reglas de este módulo:
//   - Una sola lista y un solo orden; nadie más vuelve a declarar su propia cascada.
//   - Jamás se registra, devuelve ni serializa el valor: sólo el NOMBRE de la variable usada.
//   - Claves de PROD explícitamente fuera: UGO TEST es el único entorno autorizado en esta etapa.

export const SERVICE_KEY_ENV_NAMES = [
  'UGO_TEST_SUPABASE_SERVICE_ROLE_KEY',
  'UGO_TEST_SUPABASE_SERVICE_KEY',
  'SUPABASE_SERVICE_ROLE_KEY',
  'SUPABASE_SERVICE_KEY',
]

/**
 * Devuelve `{ key, source }`, donde `source` es el nombre de la variable que aportó la clave
 * (o `null`). `key` es cadena vacía cuando no hay ninguna configurada.
 */
export function resolveServiceKey(env = process.env) {
  for (const name of SERVICE_KEY_ENV_NAMES) {
    const value = String(env?.[name] ?? '').trim()
    if (value) return { key: value, source: name }
  }
  return { key: '', source: null }
}

/** Sólo la clave, o cadena vacía. */
export function serviceKey(env = process.env) {
  return resolveServiceKey(env).key
}

/** Error uniforme: genérico para el cliente, con código estable para la UI y los tests. */
export function serviceKeyMissingError() {
  return Object.assign(new Error('Servicio temporalmente no disponible.'), {
    status: 503,
    code: 'SERVICE_KEY_NOT_CONFIGURED',
  })
}

/** Registro server-side sin secretos: nombre de la variable, nunca su valor. */
export function logServiceKeyState(route, env = process.env) {
  const { source } = resolveServiceKey(env)
  if (!source) {
    console.error(`[ugo] ${route}: ninguna service key de UGO TEST configurada (${SERVICE_KEY_ENV_NAMES.join(' | ')})`)
  }
  return source
}
