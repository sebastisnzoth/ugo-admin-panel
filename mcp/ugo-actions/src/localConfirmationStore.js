import {
  NULL_ETAG,
  StorePreconditionError,
} from "./confirmationStore.js";

function cloneJson(value) {
  if (value === null || value === undefined) return value;
  return JSON.parse(JSON.stringify(value));
}

function jsonEqual(left, right) {
  if (left === right) return true;
  if (left === null || right === null || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length &&
      left.every((entry, index) => jsonEqual(entry, right[index]));
  }
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length &&
    leftKeys.every((key, index) => key === rightKeys[index] && jsonEqual(left[key], right[key]));
}

function assertKey(key) {
  if (typeof key !== "string" || !/^[A-Za-z0-9_-]+$/.test(key)) {
    throw new TypeError("invalid confirmation operationKey");
  }
}

function assertEtag(etag) {
  if (typeof etag !== "string" || !etag) throw new TypeError("invalid confirmation ETag");
}

/**
 * Adaptador local exclusivamente para pruebas. No realiza E/S ni red.
 *
 * Las hooks son puntos de inyeccion de fallos: beforeCompareAndPut puede
 * sincronizar dos consumos; afterCompareAndPut puede lanzarse despues de
 * escribir para simular una respuesta perdida. El estado persistido no se
 * revierte.
 */
export function createLocalConfirmationStore(options = {}) {
  const state = options.state || {
    records: options.records || new Map(),
    etagCounter: 0,
  };
  if (!(state.records instanceof Map)) throw new TypeError("invalid local store state");
  if (!Number.isSafeInteger(state.etagCounter) || state.etagCounter < 0) {
    state.etagCounter = 0;
  }
  const hooks = options.hooks || {};

  const snapshot = key => {
    const entry = state.records.get(key);
    return entry
      ? { value: cloneJson(entry.value), etag: entry.etag }
      : { value: null, etag: NULL_ETAG };
  };

  const runHook = async (name, payload) => {
    if (typeof hooks[name] === "function") await hooks[name](payload);
  };

  return {
    state,

    /** Test-only inspection without triggering fault hooks. */
    peek(key) {
      assertKey(key);
      return snapshot(key);
    },

    async get(key) {
      assertKey(key);
      await runHook("beforeGet", { key });
      const result = snapshot(key);
      await runHook("afterGet", { key, snapshot: result });
      return result;
    },

    async compareAndPut(key, expectedEtag, value) {
      assertKey(key);
      assertEtag(expectedEtag);
      if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw new TypeError("invalid confirmation record");
      }
      await runHook("beforeCompareAndPut", { key, expectedEtag });

      // No hay await entre la comparacion y la escritura: el Adaptador local
      // serializa el compare-and-swap dentro del proceso de prueba.
      const current = snapshot(key);
      if (current.etag !== expectedEtag) {
        throw new StorePreconditionError(current);
      }

      const nextValue = cloneJson(value);
      if (jsonEqual(current.value, nextValue)) {
        // A repeated identical CAS is a no-op: no ETag rotation and no revision
        // increment. This mirrors the dedicated SQL RPC's consumed replay rule.
        const result = { value: cloneJson(current.value), etag: current.etag };
        await runHook("afterCompareAndPut", { key, expectedEtag, snapshot: result, noop: true });
        return result;
      }
      state.etagCounter += 1;
      const etag = `etag-${state.etagCounter}`;
      state.records.set(key, { value: nextValue, etag });
      const result = { value: cloneJson(nextValue), etag };
      await runHook("afterCompareAndPut", { key, expectedEtag, snapshot: result, noop: false });
      return result;
    },

    async deleteIfMatch(key, expectedEtag) {
      assertKey(key);
      assertEtag(expectedEtag);
      await runHook("beforeDelete", { key, expectedEtag });
      const current = snapshot(key);
      if (current.etag !== expectedEtag) throw new StorePreconditionError(current);
      if (current.value !== null) state.records.delete(key);
      const result = { value: null, etag: NULL_ETAG };
      await runHook("afterDelete", { key, snapshot: result });
      return result;
    },
  };
}
