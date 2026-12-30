/**
 * Browser-safe structural JSON safety validator with depth, breadth, total node budget,
 * finite-number, plain-object, accessor-free, and prototype-key checks.
 */

export const FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);

export interface SafeJsonLimits {
  readonly maxDepth?: number;
  readonly maxKeys?: number;
  readonly maxArrayLen?: number;
  readonly maxNodes?: number;
  readonly maxStringLen?: number;
}

export const DEFAULT_SAFE_JSON_LIMITS: Required<SafeJsonLimits> = Object.freeze({
  maxDepth: 16,
  maxKeys: 128,
  maxArrayLen: 1_000,
  maxNodes: 20_000,
  maxStringLen: 1_000_000,
});

export function hasForbiddenOwnKey(value: object): string | undefined {
  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      return key;
    }
  }
  return undefined;
}

export function isSafeJsonValue(
  root: unknown,
  limits: SafeJsonLimits = {},
): { ok: true } | { ok: false; message: string } {
  const maxDepth = limits.maxDepth ?? DEFAULT_SAFE_JSON_LIMITS.maxDepth;
  const maxKeys = limits.maxKeys ?? DEFAULT_SAFE_JSON_LIMITS.maxKeys;
  const maxArrayLen = limits.maxArrayLen ?? DEFAULT_SAFE_JSON_LIMITS.maxArrayLen;
  const maxNodes = limits.maxNodes ?? DEFAULT_SAFE_JSON_LIMITS.maxNodes;
  const maxStringLen = limits.maxStringLen ?? DEFAULT_SAFE_JSON_LIMITS.maxStringLen;

  let visited = 0;
  const stack: Array<{ value: unknown; depth: number }> = [{ value: root, depth: 0 }];

  while (stack.length > 0) {
    visited += 1;
    if (visited > maxNodes) {
      return { ok: false, message: `Value exceeds max node budget (${maxNodes})` };
    }
    const { value, depth } = stack.pop()!;
    if (depth > maxDepth) {
      return { ok: false, message: `Value nesting exceeds max depth ${maxDepth}` };
    }
    if (value === null || typeof value === "boolean") {
      continue;
    }
    if (typeof value === "string") {
      if (value.length > maxStringLen) {
        return { ok: false, message: `String length exceeds max ${maxStringLen}` };
      }
      continue;
    }
    if (typeof value === "number") {
      if (!Number.isFinite(value)) {
        return { ok: false, message: "Non-finite numbers are not allowed" };
      }
      continue;
    }
    if (typeof value === "object") {
      if (Array.isArray(value)) {
        if (value.length > maxArrayLen) {
          return { ok: false, message: `Array length exceeds max ${maxArrayLen}` };
        }
        for (let i = 0; i < value.length; i++) {
          const desc = Object.getOwnPropertyDescriptor(value, i);
          if (!desc) {
            stack.push({ value: undefined, depth: depth + 1 });
            continue;
          }
          if ("get" in desc || "set" in desc) {
            return { ok: false, message: "Accessor properties are not allowed" };
          }
          stack.push({ value: desc.value, depth: depth + 1 });
        }
        continue;
      }

      const proto = Object.getPrototypeOf(value) as object | null;
      if (proto !== Object.prototype && proto !== null) {
        return { ok: false, message: "Only plain JSON objects are allowed" };
      }

      const ownNames = Object.getOwnPropertyNames(value);
      if (ownNames.length > maxKeys) {
        return { ok: false, message: `Object key count exceeds max ${maxKeys}` };
      }
      for (const key of ownNames) {
        if (FORBIDDEN_JSON_KEYS.has(key)) {
          return { ok: false, message: `Forbidden object key: ${key}` };
        }
        const desc = Object.getOwnPropertyDescriptor(value, key);
        if (!desc || "get" in desc || "set" in desc) {
          return { ok: false, message: `Accessor or unreadable property is not allowed: ${key}` };
        }
        if (desc.enumerable) {
          stack.push({ value: desc.value, depth: depth + 1 });
        }
      }
      continue;
    }
    return { ok: false, message: `Unsupported parameter value type: ${typeof value}` };
  }

  return { ok: true };
}
