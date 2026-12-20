/**
 * Contrato asíncrono de almacenamiento para confirmaciones MCP.
 *
 * Los adaptadores remotos (Supabase o un futuro RTDB) deben implementar estos
 * métodos sin cambiar la lógica del manager. `value` es un registro JSON y
 * `etag` es el validador actual; para una ruta inexistente se usa `null_etag`.
 *
 * @typedef {{ value: object|null, etag: string }} ConfirmationSnapshot
 *
 * The optional context is an in-memory authentication binding supplied by the
 * manager. It is never persisted by the manager. Adapters that expose a
 * shared remote store may require it so a token from one request cannot be
 * reused for another request. They must opt in with
 * `requiresPrincipalContext: true`; legacy adapters receive no principal
 * context and therefore cannot accidentally persist it.
 *
 * @interface ConfirmationStore
 * @property {boolean} [requiresPrincipalContext]
 * @property {(operationKey: string, context?: object) => Promise<ConfirmationSnapshot>} get
 * @property {(operationKey: string, expectedEtag: string, value: object, context?: object) => Promise<ConfirmationSnapshot>} compareAndPut
 * @property {(operationKey: string, expectedEtag: string, context?: object) => Promise<ConfirmationSnapshot>} [deleteIfMatch]
 */

export const NULL_ETAG = "null_etag";

export class ConfirmationStoreError extends Error {
  constructor(code, message, { ambiguous = false } = {}) {
    super(message);
    this.name = "ConfirmationStoreError";
    this.code = code;
    this.ambiguous = ambiguous;
  }
}

export class StorePreconditionError extends ConfirmationStoreError {
  constructor(current) {
    super("store_precondition_failed", "confirmation store ETag conflict");
    this.name = "StorePreconditionError";
    this.status = 412;
    this.current = current;
  }
}

export class StoreTimeoutError extends ConfirmationStoreError {
  constructor(message = "confirmation store operation timed out") {
    super("store_timeout", message, { ambiguous: true });
    this.name = "StoreTimeoutError";
  }
}

export class StoreUnavailableError extends ConfirmationStoreError {
  constructor(message = "confirmation store is unavailable", { ambiguous = false } = {}) {
    super("store_unavailable", message, { ambiguous });
    this.name = "StoreUnavailableError";
  }
}

/** Error de dominio del manager; no contiene secretos ni argumentos. */
export class ConfirmationError extends Error {
  constructor(code, message, { ambiguous = false } = {}) {
    super(message);
    this.name = "ConfirmationError";
    this.code = code;
    this.ambiguous = ambiguous;
  }
}

export function assertConfirmationStore(store) {
  if (!store || typeof store.get !== "function" || typeof store.compareAndPut !== "function") {
    throw new ConfirmationError(
      "confirmation_store_invalid",
      "a store with async get and compareAndPut methods is required"
    );
  }
  if (store.deleteIfMatch !== undefined && typeof store.deleteIfMatch !== "function") {
    throw new ConfirmationError(
      "confirmation_store_invalid",
      "deleteIfMatch must be async when provided"
    );
  }
}
