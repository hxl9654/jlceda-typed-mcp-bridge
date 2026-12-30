import { isCapabilityId, type CapabilityOverrides } from "@jlceda-typed-mcp/core/browser";
import type { EdaLike } from "./dispatcher.js";
import { CONFIG_KEY, DEFAULT_CONFIG, FORBIDDEN_KEYS, type BridgeStoredConfig } from "./runtime.js";

// NOTE: Module-local serialization only; concurrent read-modify-write calls from separate
// extension contexts sharing sys_Storage are not cross-context locked.
let configWriteChain: Promise<unknown> = Promise.resolve();

export function sanitizeOverrides(raw: unknown): CapabilityOverrides | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: CapabilityOverrides = {};
  let hasAny = false;
  for (const [k, v] of Object.entries(raw)) {
    if (FORBIDDEN_KEYS.has(k) || !isCapabilityId(k) || typeof v !== "boolean") continue;
    out[k] = v;
    hasAny = true;
  }
  return hasAny ? out : undefined;
}

export function canonicalOverridesKey(overrides: CapabilityOverrides | undefined): string {
  if (!overrides) return "";
  const keys = Object.keys(overrides);
  if (keys.length === 0) return "";
  const sorted = keys
    .sort()
    .map((k) => [k, Boolean(overrides[k as keyof CapabilityOverrides])]);
  return JSON.stringify(sorted);
}

export function readConfig(edaObj: EdaLike): BridgeStoredConfig {
  try {
    const saved = edaObj.sys_Storage?.getExtensionUserConfig?.(CONFIG_KEY) as Partial<BridgeStoredConfig> | undefined;
    if (saved && typeof saved.bridgeUrl === "string") {
      const overrides = sanitizeOverrides(saved.overrides);
      const notifyOnDeny = typeof saved.notifyOnDeny === "boolean" ? saved.notifyOnDeny : true;
      return {
        bridgeUrl: saved.bridgeUrl,
        preset: saved.preset === "standard" || saved.preset === "strict" ? saved.preset : "review",
        notifyOnDeny,
        ...(overrides ? { overrides } : {}),
      };
    }
  } catch {
    // Fallback to default review config if storage is unavailable
  }
  return { ...DEFAULT_CONFIG };
}

export async function persistConfig(edaObj: EdaLike, next: BridgeStoredConfig): Promise<boolean> {
  const setFn = edaObj.sys_Storage?.setExtensionUserConfig;
  if (typeof setFn !== "function") return false;
  try {
    const res = await setFn.call(edaObj.sys_Storage, CONFIG_KEY, next);
    return res !== false;
  } catch {
    return false;
  }
}

export function runSerializedConfigWrite<T>(task: () => Promise<T>): Promise<T> {
  const result = configWriteChain.then(task, task);
  configWriteChain = result.catch(() => {});
  return result;
}

export function validateOverridesInput(
  raw: unknown,
  fallback: CapabilityOverrides | undefined,
): { ok: true; value: CapabilityOverrides | undefined } | { ok: false; error: string } {
  if (raw === undefined) return { ok: true, value: fallback };
  if (raw === null) return { ok: true, value: undefined };
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, error: "overrides 必须为普通对象或 null。" };
  }
  const proto = Object.getPrototypeOf(raw) as object | null;
  if (proto !== Object.prototype && proto !== null) {
    return { ok: false, error: "overrides 必须为普通对象或 null。" };
  }
  return { ok: true, value: sanitizeOverrides(raw) };
}
