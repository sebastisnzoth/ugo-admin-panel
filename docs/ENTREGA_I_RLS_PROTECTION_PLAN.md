# Plan separado de protección RLS — UGO TEST

**ESTADO: PROPUESTA, NO APLICADA.** Este documento no es otra auditoría general: se limita a `private.push_runtime_config` y `ugo_support_private.config`, las dos tablas señaladas. No se leyeron valores de ninguna de ellas. No se cambió RLS, no se revocó ningún permiso remoto y no se usó `service_role`.

## Dependencias locales identificadas (sin leer secretos)

### `private.push_runtime_config`

- `supabase/migrations/20260913185000_secure_push_delivery_pipeline.sql` crea la tabla y revoca privilegios de `public`, `anon` y `authenticated`, pero no habilita RLS en esa migración.
- `public.push_backend_config()` es `security definer`, exige `auth.role() = 'service_role'` y devuelve la configuración privada. El MCP no debe utilizar esta función ni esa credencial.
- `private.enqueue_push_for_notification()` es un trigger que lee `dispatch_token` y `edge_url`. Habilitar RLS sin revisar el owner y los permisos de ese trigger puede romper la entrega de push.
- No se pudo comprobar el catálogo remoto porque el connector respondió 403; las dependencias remotas quedan por inventariar con acceso de solo lectura.

### `ugo_support_private.config`

- `supabase/migrations/20261030030000_ugo_support_signed_rate_limit_test.sql` crea la tabla y revoca privilegios directos, pero no habilita RLS.
- `public.ugo_support_check_limit_signed()` es `security definer` y lee `hmac_secret`. La misma migración concede `execute` a `anon`.
- `api/ugo-support.js` llama ese RPC con la clave publishable/anon. Revocar `anon` sin primero revisar y migrar ese flujo podría dejar el soporte sin protección compartida.
- El secreto de este limiter no se reutilizará para las confirmaciones MCP.

## Plan de protección ordenado

1. **Inventario remoto de solo lectura, con acceso autorizado.** Consultas sólo a catálogos: `pg_class.relrowsecurity`, `pg_policies`, `pg_proc.proacl/prosecdef`, dependencias de triggers/funciones y ACLs de tablas. No seleccionar filas de las tablas ni valores de configuración.
2. **Contención por etapas, sólo con autorización expresa.** Habilitar RLS en ambas tablas y mantener denegación directa a roles no autorizados. No usar una política pública ni grants amplios para "arreglar" errores.
3. **Preservar push con permisos mínimos.** Revisar el owner de `push_backend_config` y del trigger antes de habilitar RLS. Si el trigger necesita lectura privada, usar una función dedicada con owner controlado y `search_path` fijo; no conceder lectura general a `authenticated`.
4. **Resolver el limiter antes de revocar `anon`.** Inventariar `api/ugo-support.js` y sus clientes. Si el RPC anónimo es un requisito, diseñar una alternativa que no exponga el secreto privado (por ejemplo, un endpoint servidor con firma y un store de rate limit sin secretos) y probar rollback. No aplicar esa sustitución en esta entrega.
5. **Rotación separada si hay sospecha de exposición.** Inventariar dependencias primero, rotar mediante el mecanismo autorizado de secretos y verificar invalidación sin imprimir valores antiguos o nuevos.
6. **Verificación negativa y funcional en TEST.** Comprobar como `anon`, usuario A y usuario B que no hay lectura/escritura cruzada ni retorno de secretos; después probar push y support para detectar regresiones de sus triggers/RPC.

## Qué no se hará en esta iteración

- No ejecutar `ALTER TABLE`, `CREATE POLICY`, `REVOKE`, `GRANT`, migraciones o rotación.
- No leer `vapid_private`, `dispatch_token`, `hmac_secret` ni otros valores.
- No usar `service_role` para facilitar las pruebas ni para el adaptador MCP.
- No modificar las políticas existentes para hacer pasar las pruebas locales.
